//-- copyright
// OpenProject is an open source project management software.
// Copyright (C) the OpenProject GmbH
//
// This program is free software; you can redistribute it and/or
// modify it under the terms of the GNU General Public License version 3.
//
// OpenProject is a fork of ChiliProject, which is a fork of Redmine. The copyright follows:
// Copyright (C) 2006-2013 Jean-Philippe Lang
// Copyright (C) 2010-2013 the ChiliProject Team
//
// This program is free software; you can redistribute it and/or
// modify it under the terms of the GNU General Public License
// as published by the Free Software Foundation; either version 2
// of the License, or (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program. If not, see <https://www.gnu.org/licenses/>.
//
// See COPYRIGHT and LICENSE files for more details.
//++

import { parseTemplate } from 'url-template';
import { HalLinkError } from './errors';
import type { HalLink } from './hal';

/*
 * The only URL producer of the React planning views: every address a request
 * travels to is built here, and the endpoint list this module covers is closed.
 * A resource with no builder below is not reachable from that tree.
 *
 * The list is the one recorded in section 4 (assumption B5) of
 * `docs/development/react-planning-migration-run-report.md`, one row per builder with
 * the method the caller uses, the address and the Angular origin, so the closure can be
 * checked against a record rather than against this file alone.
 */

export const API_V3_BASE = '/api/v3';

/** The operators the API accepts inside a filter. */
export type FilterOperator = '='|'!*'|'!'|'~'|'o'|'>t-'|'<>d'|'**'|'ow';

/** One value of a filter, in the form the API understands it. */
export type FilterValue = string|number|boolean;

/**
 * One filter of a request: its name, its operator and either its values or the
 * boolean shorthand the API reads as `true` -> `t` and `false` -> `f`.
 */
export type FilterTuple = [name:string, operator:FilterOperator, values:FilterValue[]|boolean];

/**
 * The query parameters any builder accepts. `null` and `undefined` mean "not
 * sent", which is not the same as `0`, `false` or `''`: those are sent.
 */
export type QueryParams = Record<string, string|number|boolean|null|undefined|readonly (string|number)[]>;

/** One filter in the wire shape the `filters` parameter carries, keyed by name. */
export type EncodedFilter = Record<string, {
  operator:FilterOperator;
  values:(string|number|boolean)[];
}>;

/**
 * A parameter value the encoder has already found to be present.
 *
 * Declared so that the encoder narrows once, on the union it actually receives,
 * rather than casting at each use.
 */
type PresentParamValue = string|number|boolean|readonly (string|number)[];

/**
 * The `filters` parameter of a request, as the API reads it: an array of
 * single-key objects, one per filter, in the order the caller listed them.
 *
 * The input is copied rather than mutated, so a caller can hold one filter list
 * and hand it to several requests.
 */
export function encodeFilters(filters:FilterTuple[]):string {
  const encoded:EncodedFilter[] = filters.map(([name, operator, values]) => ({
    [name]: {
      operator,
      values: filterValues(values),
    },
  }));

  return JSON.stringify(encoded);
}

/**
 * The query string of a request, or `''` when there is nothing to send.
 *
 * Built by hand rather than with `URLSearchParams`, because the API client this
 * replaces encodes with `encodeURIComponent` throughout: `URLSearchParams` would
 * send a space as `+` and every such request would differ from the one the
 * Angular views send today. An array value is emitted as repeated keys in order,
 * which is the form `HttpParams` produces.
 *
 * Key order is the insertion order of `params`, so the same input always gives
 * the same string.
 */
export function buildQueryString(params?:QueryParams):string {
  if (params === undefined) {
    return '';
  }

  const pairs:string[] = [];

  Object.entries(params).forEach(([key, value]) => {
    if (isPresent(value)) {
      appendPairs(pairs, key, value);
    }
  });

  return pairs.length === 0 ? '' : `?${pairs.join('&')}`;
}

/**
 * `GET /api/v3/queries/:id` — one saved query.
 *
 * The calendar reads it with `{ pageSize: 0 }`, the same parameter the Angular
 * service sends to keep the embedded collection out of the response.
 */
export function queryPath(queryId:string|number, params?:QueryParams):string {
  return buildPath(`${API_V3_BASE}/queries/${encodeURIComponent(String(queryId))}`, params);
}

/**
 * `GET /api/v3/queries/default`, or the project-scoped
 * `/api/v3/projects/:identifier/queries/default` when a project is named.
 *
 * The project value is used as given: resolving or looking it up is the
 * caller's decision, not this module's.
 */
export function defaultQueryPath(params?:QueryParams, projectId?:string|number|null):string {
  const base = isPresent(projectId)
    ? projectScopePath(projectId, 'queries/default')
    : `${API_V3_BASE}/queries/default`;

  return buildPath(base, params);
}

/**
 * `POST /api/v3/queries/form` — the form the save-query actions are built from.
 *
 * The route answers `post` only, so the save-query action posts its form payload
 * here; this builder stays a pure path function and leaves the method and the
 * body to the caller.
 */
export function queryFormPath():string {
  return `${API_V3_BASE}/queries/form`;
}

/**
 * `GET /api/v3/queries/filters/:id` — one query filter instance.
 *
 * Those addresses are the API's own: each filter instance a query carries names itself in `_links.filter`, and
 * the query form renders one schema per filter with the same href
 * (`_embedded.schema._embedded.filtersSchemas[]._links.filter`), which is what the replaced filter panel followed
 * through `QueryFilterInstanceResource`. The React filter row builds the same address for a filter the query does
 * not carry yet, so that row renders before the reload that hands it a document of its own.
 *
 * Only this per-id form exists: the API publishes no collection of filter instances, so no address below the one
 * instance is produced by this module. The filter name is passed raw — `status`, `assigned_to_id` — and encoded
 * here as one segment, so a caller never encodes an id that this function encodes again.
 */
export function queryFiltersPath(filterId:string):string {
  return `${API_V3_BASE}/queries/filters/${encodeURIComponent(filterId)}`;
}

/**
 * `GET /api/v3/queries/operators/:operator` — one filter operator, keyed by the operator itself, so an operator
 * such as `<>d` is one encoded segment.
 *
 * The addresses come from the same documents as the filter instances: a filter instance names its current operator
 * in `_links.operator`, and the filter instance schema keys its operator dependencies by these hrefs
 * (`/api/v3/queries/operators/=`), which is what the replaced filter panel selected an operator from.
 *
 * Only this per-id form exists: the API publishes no collection of operators, so no address across the operators is
 * produced by this module. The operator is passed raw and encoded here, as {@link queryFiltersPath} encodes a filter
 * name.
 */
export function queryOperatorsPath(operator:string):string {
  return `${API_V3_BASE}/queries/operators/${encodeURIComponent(operator)}`;
}

/**
 * `POST /api/v3/views/:type` — the record that files a saved query under one module's list of views.
 *
 * A query is only listed by a module's side menu once a view of that module's type points at it
 * (`Submenu#base_query` joins them and filters on the type), so creating a calendar or a team planner
 * query is two writes: the query, and the view that files it. The type is the one the page's own module
 * registers — `work_packages_calendar`, `team_planner` — and the body names the query by its `self` href.
 */
export function viewsPath(viewType:string):string {
  return `${API_V3_BASE}/views/${encodeURIComponent(viewType)}`;
}

/**
 * `GET /api/v3/projects` — the project collection the "Include projects" control lists.
 *
 * Traced from the Angular control this tree replaces: `SearchableProjectListService#fetchProjects` reads
 * `this.apiV3Service.projects.path` plus a list parameter string
 * (`frontend/src/app/shared/components/searchable-project-list/searchable-project-list.service.ts`), and
 * `ApiV3Service#projects` is `apiV3CollectionEndpoint('projects')`
 * (`frontend/src/app/core/apiv3/api-v3.service.ts`). The caller supplies the parameters the Angular request
 * carries: the `active` filter, the `select` fields the list renders from, `sortBy` and the page size
 * (`SearchableProjectListService#preferredPageSize`).
 */
export function projectsPath(params?:QueryParams):string {
  return buildPath(`${API_V3_BASE}/projects`, params);
}

/**
 * An address the API itself returned, checked and handed back unchanged.
 *
 * Hrefs arrive in HAL documents and are the API's to decide, so they are
 * validated rather than rebuilt: a caller that reconstructed one would risk
 * sending a request to a different address than the API published. The check is
 * that the href resolves inside this page's origin, which is also what rejects a
 * `javascript:` or `data:` URL — both resolve to the origin `null`.
 *
 * Relative stays relative: the value is returned exactly as it arrived, so the
 * request matches the document it came from.
 *
 * Throws `HalLinkError` naming the relation when the href is absent, empty or
 * not a URL. The message is a developer diagnostic and carries no header, token
 * or body content.
 */
export function sameOriginHref(href:string|null|undefined, rel:string):string {
  if (typeof href !== 'string' || href.trim() === '') {
    throw new HalLinkError(`HAL link "${rel}" has no href`);
  }

  let resolved:URL;

  try {
    resolved = new URL(href, window.location.href);
  } catch (error) {
    // A value `URL` refuses is not an address at all.
    throw new HalLinkError(`HAL link "${rel}" is not a usable URL`, { cause: error });
  }

  if (resolved.origin !== window.location.origin) {
    throw new HalLinkError(`HAL link "${rel}" points outside this origin`);
  }

  return href;
}

/**
 * `GET /api/v3/work_packages`, or the project-scoped
 * `/api/v3/projects/:id/work_packages` when a project is named.
 *
 * The add-existing pane searches it as
 * `workPackagesPath({ filters: encodeFilters([['typeahead', '**', [term]]]), pageSize: -1 }, projectId)`.
 */
export function workPackagesPath(params?:QueryParams, projectId?:string|number|null):string {
  const base = isPresent(projectId)
    ? projectScopePath(projectId, 'work_packages')
    : `${API_V3_BASE}/work_packages`;

  return buildPath(base, params);
}

/**
 * `POST /api/v3/work_packages/:id/form` — the validation call every date change
 * makes before its `PATCH`.
 *
 * The route answers `post` only, and the work package form payload is the body it
 * reads. Every drag, resize and drop posts the change here and patches only once
 * this call has accepted it, so a `get` would break the write path; this builder
 * stays a pure path function and leaves the method and the body to the caller.
 */
export function workPackageFormPath(workPackageId:string|number):string {
  return `${workPackagePath(workPackageId)}/form`;
}

/** `PATCH /api/v3/work_packages/:id` — the write a date change performs. */
export function workPackagePath(workPackageId:string|number):string {
  return `${API_V3_BASE}/work_packages/${encodeURIComponent(String(workPackageId))}`;
}

/**
 * `GET /api/v3/work_packages/schemas/:id`.
 *
 * The id is a compound segment such as `9-1`; encoding it leaves the hyphen
 * alone, so it addresses the same schema the Angular client addresses.
 */
export function workPackageSchemaPath(schemaId:string|number):string {
  return `${API_V3_BASE}/work_packages/schemas/${encodeURIComponent(String(schemaId))}`;
}

/** `GET /api/v3/days/week` — the working week the views shade by. */
export function weekDaysPath(params?:QueryParams):string {
  return buildPath(`${API_V3_BASE}/days/week`, params);
}

/**
 * `GET /api/v3/days/non_working` over one date range.
 *
 * Both bounds are required `YYYY-MM-DD` strings and neither is defaulted: a
 * range the caller did not choose must not be widened into one this module
 * invented.
 */
export function nonWorkingDaysPath({ from, to }:{ from:string; to:string }):string {
  const filters = encodeFilters([['date', '<>d', [from, to]]]);

  return `${API_V3_BASE}/days/non_working?filters=${encodeURIComponent(filters)}`;
}

/**
 * `GET /api/v3/capabilities` — the actions a principal may take in a workspace.
 *
 * The planner asks it one question: which principals may be assigned a work package of the projects its
 * `project` filter names, so that it can shade the lanes of the ones who may not. The Angular planner
 * reads the same resource through `CapabilitiesResourceService#fetchCapabilities` with an `action`, a
 * `principal` and a `context` filter, and this builder carries that request's address.
 */
export function capabilitiesPath(params?:QueryParams):string {
  return buildPath(`${API_V3_BASE}/capabilities`, params);
}

/** `GET /api/v3/principals` — the principal autocomplete's results. */
export function principalsPath(params?:QueryParams):string {
  return buildPath(`${API_V3_BASE}/principals`, params);
}

/**
 * `GET /api/v3/statuses` — the status list, which is where a card reads whether it is closed.
 *
 * The work package a planner draws names its status by address alone (`…/statuses/1`), and the embedded
 * document does not say whether that status closes the package: `isClosed` belongs to the status, not to
 * the work package. The replaced planner therefore read the collection once
 * (`team-planner.component.ts:475-484`, `apiV3Service.statuses.get()` with `take(1)`) and looked each
 * package's status up in it (`:742-746`), which is the read this builder carries and row 12 of section
 * 4 records.
 */
export function statusesPath():string {
  return `${API_V3_BASE}/statuses`;
}

/** The interval and scope of one meetings request. */
export interface MeetingsPathOptions {
  datesInterval:[string, string];
  projectId?:string|number|null;
  pageSize?:number|string;
}

/**
 * `GET /api/v3/meetings` over one date interval.
 *
 * The project filter is added only when a project is named, so a page without
 * one asks for the meetings of every project the user may see, exactly as the
 * calendar does today.
 */
export function meetingsPath(options:MeetingsPathOptions):string {
  const filters:FilterTuple[] = [['datesInterval', '<>d', options.datesInterval]];

  if (isPresent(options.projectId)) {
    filters.push(['project', '=', [options.projectId]]);
  }

  return buildPath(`${API_V3_BASE}/meetings`, {
    filters: encodeFilters(filters),
    pageSize: options.pageSize ?? -1,
  });
}

/**
 * A request to a query's iCal sharing action: the address it travels to, the
 * method it uses and the token name it carries.
 */
export interface IcalUrlRequest {
  path:string;
  method:'post';
  body:{ token_name:string };
}

/**
 * The request that creates a query's iCal sharing token.
 *
 * The API publishes this action as an untemplated `post` link and requires the
 * token name in the request body, so `token_name` travels in `body` and never in
 * the URL: the Angular implementation this module replaces sends the same body
 * through the link's `$fetch`. A templated href is expanded only when one
 * actually arrives, which is when the link declares `templated: true` or its href
 * holds a `{…}` expression, and expansion happens only after every variable the
 * template names has been supplied — `url-template` drops an unsupplied variable
 * without raising, which would send the request to a different address than the
 * one the API published.
 *
 * The href is validated as the API's own address rather than rebuilt, so it must
 * stay on this page's origin. Every message names the relation and carries no
 * token name or other parameter value.
 *
 * Throws `HalLinkError` when the link has no href, when a templated href is
 * malformed or names a variable `params` does not supply, or when the href
 * leaves this origin.
 */
export function icalUrlRequest(
  link:HalLink|string|null|undefined,
  params:{ token_name:string },
):IcalUrlRequest {
  const href = typeof link === 'string' ? link : link?.href;

  if (typeof href !== 'string' || href.trim() === '') {
    throw new HalLinkError('HAL link "icalUrl" has no href');
  }

  const templated = (typeof link === 'string' ? false : link?.templated === true)
    || href.includes('{')
    || href.includes('}');

  let path:string;

  if (templated) {
    requireTemplateParameters(href, params);
    path = sameOriginHref(parseTemplate(href).expand(params), 'icalUrl');
  } else {
    path = sameOriginHref(href, 'icalUrl');
  }

  return { path, method: 'post', body: { token_name: params.token_name } };
}

/*
 * The five addresses below are not API v3: they are the Rails page routes the replaced tree reached,
 * served either as a Turbo stream or as a full page load -- the log time dialog a work package card
 * opens, the delete dialog the same card's menu opens, the pages a work package is moved to another
 * project from and copied on, and the conflict banner a refused write is reported through. They sit
 * here beside the API builders because this module is the only producer of the addresses these views
 * send a request to. Each carries the page's base path, which the call sites used to prepend
 * themselves: the builders above address `/api/v3`, which Rails mounts at the application root, while
 * these are ordinary application routes and so move with a deployment mounted under a relative root.
 * A caller hands the address on as it stands, because prefixing it again would ask for
 * `/<base>/<base>/work_packages/...`.
 */

/** The Rails work package page route every app-relative address below is built on. */
const WORK_PACKAGES_PAGE = '/work_packages';

/**
 * `GET /work_packages/:id/time_entries/dialog` -- the Rails route that renders one work package's log
 * time dialog as a Turbo stream.
 *
 * The replaced planner opened the same route, which `modules/costs/config/routes.rb` declares on the
 * work package scope and the Angular page reached through
 * `PathHelperService#timeEntryWorkPackageDialog`. It is not an API v3 endpoint: the dialog has no
 * resource of its own and exists only as the fragment this route renders.
 */
export function timeEntryDialogPath(workPackageId:string|number):string {
  return `${railsBasePath()}${WORK_PACKAGES_PAGE}/${encodeURIComponent(String(workPackageId))}/time_entries/dialog`;
}

/**
 * `GET /work_packages/bulk/delete_dialog?ids[]=...&back_url=...` -- the Rails route that renders the
 * dialog a work package is deleted through as a Turbo stream.
 *
 * `WorkPackages::BulkController#delete_dialog` (`app/controllers/work_packages/bulk_controller.rb`)
 * answers it with `WorkPackages::DeleteDialogComponent` for one id and the bulk component for several,
 * and the dialog posts the deletion back to Rails, which performs it: nothing is deleted by asking for
 * this address. The replaced card's context menu opened the same route from its delete item, through
 * `PathHelperService#workPackagesBulkDeleteDialogPath`. It is a Rails page route rather than an API v3
 * endpoint: the dialog has no resource of its own and exists only as the fragment this route renders.
 *
 * One `ids[]` parameter is sent per id, and `back_url` only when the caller names one, which is the
 * shape the Angular path helper builds.
 */
export function workPackagesBulkDeleteDialogPath(ids:string[], backUrl?:string):string {
  const params = ids.map((id) => `ids[]=${encodeURIComponent(id)}`).join('&');
  const backParam = backUrl ? `&back_url=${encodeURIComponent(backUrl)}` : '';

  return `${railsBasePath()}${WORK_PACKAGES_PAGE}/bulk/delete_dialog?${params}${backParam}`;
}

/**
 * `GET /work_packages/:id/move/new` -- the page a work package is moved to another project from.
 *
 * A Rails route (`config/routes.rb`, the member `resource :move` under `resources :work_packages`),
 * reached as a full page load by the replaced `WorkPackageViewContextMenu`.
 */
export function moveToProjectPath(workPackageId:string|number):string {
  return `${railsBasePath()}${WORK_PACKAGES_PAGE}/${encodeURIComponent(String(workPackageId))}/move/new`;
}

/**
 * `GET /work_packages/:id/copy` -- the page a copy of the work package is made on.
 *
 * A Rails route (`config/routes.rb`, `"/copy"` on a member of `resources :work_packages`), reached as a
 * full page load by the replaced `WorkPackageViewContextMenu`. The card knows its work package's project
 * by API address alone, and the project-scoped copy route is keyed by the project's *identifier*, which
 * that address does not carry; this unscoped route renders the same form and resolves the project from
 * the work package itself.
 */
export function duplicatePath(workPackageId:string|number):string {
  return `${railsBasePath()}${WORK_PACKAGES_PAGE}/${encodeURIComponent(String(workPackageId))}/copy`;
}

/**
 * `GET /work_packages/show_conflict_flash_message?scheme=...` -- the Rails action that renders the
 * banner a write refused for a conflicting modification is reported through, as a Turbo stream.
 *
 * `config/routes.rb` declares it a collection route of the work package resources, and
 * `WorkPackagesController#show_conflict_flash_message` answers it with the conflict component in the
 * scheme named here. It is not an API v3 endpoint, and it addresses no single work package, which is
 * why it sits on the collection rather than under one id. The replaced work package notification
 * service asked for exactly this address as a Turbo stream
 * (`work-package-notification.service.ts`).
 *
 * The scheme defaults to the `danger` banner a refused write asks for, and is encoded so the value the
 * caller names travels as one parameter.
 */
export function conflictFlashPath(scheme = 'danger'):string {
  return `${railsBasePath()}${WORK_PACKAGES_PAGE}/show_conflict_flash_message?scheme=${encodeURIComponent(scheme)}`;
}

/**
 * A base path plus its query string, the shape every collection builder returns.
 */
function buildPath(base:string, params?:QueryParams):string {
  return `${base}${buildQueryString(params)}`;
}

/**
 * The prefix a Rails route carries in the deployment the page is served from.
 *
 * Read per call rather than held, like every other value the page supplies, and `''` when the
 * application is mounted at the root.
 */
function railsBasePath():string {
  return window.appBasePath ?? '';
}

/**
 * A path inside one project, with the project value encoded as a single segment.
 */
function projectScopePath(projectId:string|number, suffix:string):string {
  return `${API_V3_BASE}/projects/${encodeURIComponent(String(projectId))}/${suffix}`;
}

/**
 * The values of one filter, with the boolean shorthand the API understands.
 *
 * A copied array, so the caller's list is never altered by encoding it.
 */
function filterValues(values:FilterValue[]|boolean):(string|number|boolean)[] {
  if (values === true) {
    return ['t'];
  }

  if (values === false) {
    return ['f'];
  }

  return [...values];
}

/**
 * Append one parameter, repeating its key once per array entry.
 *
 * Both key and value go through `encodeURIComponent`, the encoding every request
 * of the replaced client uses.
 */
function appendPairs(pairs:string[], key:string, value:PresentParamValue):void {
  const encodedKey = encodeURIComponent(key);

  if (typeof value === 'object') {
    value.forEach((item) => {
      pairs.push(`${encodedKey}=${encodeURIComponent(String(item))}`);
    });
    return;
  }

  pairs.push(`${encodedKey}=${encodeURIComponent(String(value))}`);
}

/**
 * Whether a parameter was supplied.
 *
 * `0`, `false` and `''` are values a caller means to send, so only the two empty
 * forms are treated as absent.
 */
function isPresent<T>(value:T|null|undefined):value is T {
  return value !== null && value !== undefined;
}

/** The operators RFC 6570 lets open a `{…}` expression. */
const TEMPLATE_OPERATORS = '+#./;?&=,!@|';

/** The message every refusal of an unreadable iCal template carries. */
const TEMPLATE_REFUSED = 'HAL link "icalUrl" is not a usable URL template';

/**
 * Refuse a template that names a variable the caller did not supply.
 *
 * `url-template` answers a variable it was not given by leaving it out of the
 * result — `{?token_name}` with no `token_name` expands as if the expression were
 * not there — so a missing value would turn into a request to an address the API
 * never published, with nothing raised anywhere. Checking the names first is what
 * turns that silence into a refusal.
 *
 * The message names the relation and the variable, never a value the caller
 * passed.
 */
function requireTemplateParameters(href:string, params:Record<string, unknown>):void {
  templateVariables(href).forEach((name) => {
    if (!isPresent(params[name])) {
      throw new HalLinkError(`HAL link "icalUrl" needs a value for "${name}"`);
    }
  });
}

/**
 * The variable names a template's expressions name, in the order they appear.
 *
 * Read by hand because `url-template` offers no way to ask a template what it
 * needs, and without that list a missing value cannot be told apart from an href
 * that never carried a placeholder. An unbalanced brace, a brace inside an
 * expression or an expression naming no variable is refused here rather than
 * handed to the parser, which would expand around it.
 */
function templateVariables(href:string):string[] {
  const names:string[] = [];
  let index = 0;

  while (index < href.length) {
    const char = href.charAt(index);

    if (char === '}') {
      throw new HalLinkError(TEMPLATE_REFUSED);
    }

    if (char !== '{') {
      index += 1;
      continue;
    }

    const closing = href.indexOf('}', index + 1);

    if (closing === -1) {
      throw new HalLinkError(TEMPLATE_REFUSED);
    }

    const expression = href.slice(index + 1, closing);

    if (expression.includes('{')) {
      throw new HalLinkError(TEMPLATE_REFUSED);
    }

    names.push(...expressionVariables(expression));
    index = closing + 1;
  }

  return names;
}

/**
 * The variable names of one `{…}` expression, with its operator stripped.
 *
 * An expression with no variable at all is refused: `{}` and a bare `{+}` name
 * nothing to expand, and leaving them in the href would send the request with the
 * braces still in it.
 */
function expressionVariables(expression:string):string[] {
  const body = stripOperator(expression);

  if (body === '') {
    throw new HalLinkError(TEMPLATE_REFUSED);
  }

  const names = body.split(',').map(variableName);

  if (names.some((name) => name === '')) {
    throw new HalLinkError(TEMPLATE_REFUSED);
  }

  return names;
}

/**
 * An expression without the operator that may open it.
 *
 * An empty expression has none, and stays empty so that the caller refuses it.
 */
function stripOperator(expression:string):string {
  if (expression === '') {
    return '';
  }

  return TEMPLATE_OPERATORS.includes(expression.charAt(0)) ? expression.slice(1) : expression;
}

/** One varspec's name, without its `:length` prefix or `*` explode modifier. */
function variableName(varspec:string):string {
  const [name] = varspec.split(/[:*]/, 1);

  return name.trim();
}
