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
 * The only URL producer of the React planning views: every address a request travels to is built
 * here, and the endpoint list this module covers is closed — a resource with no builder below is
 * not reachable from that tree.
 */

export const API_V3_BASE = '/api/v3';

/** The operators the API accepts inside a filter. */
export type FilterOperator = '='|'!*'|'!'|'~'|'o'|'>t-'|'<>d'|'**'|'ow';

/** One value of a filter, in the form the API understands it. */
export type FilterValue = string|number|boolean;

/** One filter: its name, its operator, and either its values or the boolean shorthand the API reads as `t`/`f`. */
export type FilterTuple = [name:string, operator:FilterOperator, values:FilterValue[]|boolean];

/** The query parameters any builder accepts; `null` and `undefined` mean "not sent", while `0`, `false` and `''` are sent. */
export type QueryParams = Record<string, string|number|boolean|null|undefined|readonly (string|number)[]>;

/** One filter in the wire shape the `filters` parameter carries, keyed by name. */
export type EncodedFilter = Record<string, {
  operator:FilterOperator;
  values:(string|number|boolean)[];
}>;

/** A parameter value the encoder has already found present, declared so it narrows once rather than casting at each use. */
type PresentParamValue = string|number|boolean|readonly (string|number)[];

/** The `filters` parameter as the API reads it: one single-key object per filter, in the caller's order; the input is copied. */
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
 * The query string of a request, or `''` when there is nothing to send. Built with `encodeURIComponent`
 * throughout rather than `URLSearchParams`, which sends a space as `+`; an array value becomes repeated
 * keys in the caller's order, and the keys keep the insertion order of `params`.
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

/** `GET /api/v3/queries/:id` — one saved query; a caller that needs only the query sends `{ pageSize: 0 }`. */
export function queryPath(queryId:string|number, params?:QueryParams):string {
  return buildPath(`${API_V3_BASE}/queries/${encodeURIComponent(String(queryId))}`, params);
}

/** `GET /api/v3/queries/default`, or the project-scoped `/api/v3/projects/:identifier/queries/default`; the value is used as given. */
export function defaultQueryPath(params?:QueryParams, projectId?:string|number|null):string {
  const base = isPresent(projectId)
    ? projectScopePath(projectId, 'queries/default')
    : `${API_V3_BASE}/queries/default`;

  return buildPath(base, params);
}

/** `POST /api/v3/queries/form` — the form the save-query actions are built from; the method and the body stay the caller's. */
export function queryFormPath():string {
  return `${API_V3_BASE}/queries/form`;
}

/**
 * `GET /api/v3/queries/filters/:id` — one query filter instance, the address a query names in `_links.filter`;
 * only this per-id form exists. A row for a filter the query does not carry yet builds the same address, and
 * the name is passed raw and encoded here as one segment.
 */
export function queryFiltersPath(filterId:string):string {
  return `${API_V3_BASE}/queries/filters/${encodeURIComponent(filterId)}`;
}

/** `GET /api/v3/queries/operators/:operator` — one filter operator, encoded here as one segment; the API publishes no collection. */
export function queryOperatorsPath(operator:string):string {
  return `${API_V3_BASE}/queries/operators/${encodeURIComponent(operator)}`;
}

/**
 * `POST /api/v3/views/:type` — the record that files a saved query under one module's list of views, so
 * creating a calendar or planner query is two writes. The body names the query by its `self` href, and the
 * type is the one the page's module registers — `work_packages_calendar`, `team_planner`.
 */
export function viewsPath(viewType:string):string {
  return `${API_V3_BASE}/views/${encodeURIComponent(viewType)}`;
}

/** `GET /api/v3/projects` — the project collection the "Include projects" control lists; the caller supplies filter, `select`, sort and page size. */
export function projectsPath(params?:QueryParams):string {
  return buildPath(`${API_V3_BASE}/projects`, params);
}

/**
 * An address the API itself returned, validated rather than rebuilt and handed back unchanged, because a
 * reconstructed href could address something the API never published. It must resolve inside this page's
 * origin, which is what rejects a `javascript:` or `data:` URL — both resolve to the origin `null`. Relative
 * stays relative, so the request matches the document it came from. A missing, empty or unparseable href
 * throws `HalLinkError` naming the relation, with a message that carries no header, token or body content.
 */
export function sameOriginHref(href:string|null|undefined, rel:string):string {
  if (typeof href !== 'string' || href.trim() === '') {
    throw new HalLinkError(`HAL link "${rel}" has no href`);
  }

  let resolved:URL;

  try {
    resolved = new URL(href, window.location.href);
  } catch (error) {
    throw new HalLinkError(`HAL link "${rel}" is not a usable URL`, { cause: error });
  }

  if (resolved.origin !== window.location.origin) {
    throw new HalLinkError(`HAL link "${rel}" points outside this origin`);
  }

  return href;
}

/**
 * `GET /api/v3/work_packages`, or the project-scoped `/api/v3/projects/:id/work_packages`. The add-existing
 * pane searches it with a `typeahead` filter and `pageSize: -1`.
 */
export function workPackagesPath(params?:QueryParams, projectId?:string|number|null):string {
  const base = isPresent(projectId)
    ? projectScopePath(projectId, 'work_packages')
    : `${API_V3_BASE}/work_packages`;

  return buildPath(base, params);
}

/** `POST /api/v3/work_packages/:id/form` — the call every drag, resize and drop makes before its `PATCH`; the method and payload stay the caller's. */
export function workPackageFormPath(workPackageId:string|number):string {
  return `${workPackagePath(workPackageId)}/form`;
}

/** `PATCH /api/v3/work_packages/:id` — the write a date change performs. */
export function workPackagePath(workPackageId:string|number):string {
  return `${API_V3_BASE}/work_packages/${encodeURIComponent(String(workPackageId))}`;
}

/** `GET /api/v3/work_packages/schemas/:id`; the id is a compound segment such as `9-1`, and encoding it leaves the hyphen alone. */
export function workPackageSchemaPath(schemaId:string|number):string {
  return `${API_V3_BASE}/work_packages/schemas/${encodeURIComponent(String(schemaId))}`;
}

/** `GET /api/v3/days/week` — the working week the views shade by. */
export function weekDaysPath(params?:QueryParams):string {
  return buildPath(`${API_V3_BASE}/days/week`, params);
}

/** `GET /api/v3/days/non_working` over one date range; both bounds are required and never defaulted, so a range the caller did not choose is not widened. */
export function nonWorkingDaysPath({ from, to }:{ from:string; to:string }):string {
  const filters = encodeFilters([['date', '<>d', [from, to]]]);

  return `${API_V3_BASE}/days/non_working?filters=${encodeURIComponent(filters)}`;
}

/**
 * `GET /api/v3/capabilities` — the actions a principal may take in a workspace. The planner asks one
 * question: which principals may be assigned a work package of the projects its `project` filter names, so
 * that it can shade the lanes of the ones who may not; the `action`, `principal` and `context` filters are
 * its own.
 */
export function capabilitiesPath(params?:QueryParams):string {
  return buildPath(`${API_V3_BASE}/capabilities`, params);
}

/** `GET /api/v3/principals` — the principal autocomplete's results. */
export function principalsPath(params?:QueryParams):string {
  return buildPath(`${API_V3_BASE}/principals`, params);
}

/** `GET /api/v3/statuses` — where a card reads whether its package is closed: a package names its status by address alone and carries no `isClosed`. */
export function statusesPath():string {
  return `${API_V3_BASE}/statuses`;
}

/** The interval and scope of one meetings request. */
export interface MeetingsPathOptions {
  datesInterval:[string, string];
  projectId?:string|number|null;
  pageSize?:number|string;
}

/** `GET /api/v3/meetings` over one date interval; the project filter is added only when a project is named, so a page without one asks for every project's meetings. */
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

/** A request to a query's iCal sharing action: the address it travels to, the method it uses and the token name it carries. */
export interface IcalUrlRequest {
  path:string;
  method:'post';
  body:{ token_name:string };
}

/**
 * The request that creates a query's iCal sharing token. The action is published as an untemplated `post` link
 * and requires `token_name` in the body, never in the URL. A templated href is expanded only after every
 * variable it names is supplied, because `url-template` drops an unsupplied variable without raising.
 * `HalLinkError` covers a missing href, a malformed template, an unsupplied variable and an off-origin href.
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
 * The five addresses below are Rails application routes rather than `/api/v3`, served either as a Turbo
 * stream or as a full page load: the log time dialog, the delete dialog, the pages a work package is moved
 * to another project from and copied on, and the conflict banner a refused write is reported through. Each
 * carries the page's base path, so a caller passes the builder's result to the client unchanged — prefixing
 * it again would duplicate the base.
 */

/** The Rails work package page route every app-relative address below is built on. */
const WORK_PACKAGES_PAGE = '/work_packages';

/** `GET /work_packages/:id/time_entries/dialog` -- the route that renders one work package's log time dialog as a Turbo stream. */
export function timeEntryDialogPath(workPackageId:string|number):string {
  return `${railsBasePath()}${WORK_PACKAGES_PAGE}/${encodeURIComponent(String(workPackageId))}/time_entries/dialog`;
}

/**
 * `GET /work_packages/bulk/delete_dialog?ids[]=...&back_url=...` -- the route that renders the dialog a work
 * package is deleted through as a Turbo stream. Asking for this address deletes nothing: the dialog posts the
 * deletion back to Rails. One `ids[]` parameter is sent per id, and `back_url` only when the caller names one.
 */
export function workPackagesBulkDeleteDialogPath(ids:string[], backUrl?:string):string {
  const params = ids.map((id) => `ids[]=${encodeURIComponent(id)}`).join('&');
  const backParam = backUrl ? `&back_url=${encodeURIComponent(backUrl)}` : '';

  return `${railsBasePath()}${WORK_PACKAGES_PAGE}/bulk/delete_dialog?${params}${backParam}`;
}

/** `GET /work_packages/:id/move/new` -- the page a work package is moved to another project from, reached as a full page load. */
export function moveToProjectPath(workPackageId:string|number):string {
  return `${railsBasePath()}${WORK_PACKAGES_PAGE}/${encodeURIComponent(String(workPackageId))}/move/new`;
}

/**
 * `GET /work_packages/:id/copy` -- the page a copy of the work package is made on. It is the unscoped route
 * because a card knows its work package's project by API address alone, and the project-scoped copy route is
 * keyed by the project's identifier.
 */
export function duplicatePath(workPackageId:string|number):string {
  return `${railsBasePath()}${WORK_PACKAGES_PAGE}/${encodeURIComponent(String(workPackageId))}/copy`;
}

/** `GET /work_packages/show_conflict_flash_message?scheme=...` -- the collection route that renders the conflict banner as a Turbo stream; `scheme` defaults to `danger`. */
export function conflictFlashPath(scheme = 'danger'):string {
  return `${railsBasePath()}${WORK_PACKAGES_PAGE}/show_conflict_flash_message?scheme=${encodeURIComponent(scheme)}`;
}

/** A base path plus its query string, the shape every collection builder returns. */
function buildPath(base:string, params?:QueryParams):string {
  return `${base}${buildQueryString(params)}`;
}

/** The prefix a Rails route carries in the deployment the page is served from, `''` at the root; read per call, never held. */
function railsBasePath():string {
  return window.appBasePath ?? '';
}

/** A path inside one project, with the project value encoded as a single segment. */
function projectScopePath(projectId:string|number, suffix:string):string {
  return `${API_V3_BASE}/projects/${encodeURIComponent(String(projectId))}/${suffix}`;
}

/** The values of one filter, with the boolean shorthand the API understands, copied so encoding never alters the caller's list. */
function filterValues(values:FilterValue[]|boolean):(string|number|boolean)[] {
  if (values === true) {
    return ['t'];
  }

  if (values === false) {
    return ['f'];
  }

  return [...values];
}

/** Append one parameter, repeating its key once per array entry, with key and value both encoded. */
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

/** Whether a parameter was supplied: `0`, `false` and `''` are values a caller means to send, so only `null` and `undefined` are absent. */
function isPresent<T>(value:T|null|undefined):value is T {
  return value !== null && value !== undefined;
}

/** The operators RFC 6570 lets open a `{…}` expression. */
const TEMPLATE_OPERATORS = '+#./;?&=,!@|';

/** The message every refusal of an unreadable iCal template carries. */
const TEMPLATE_REFUSED = 'HAL link "icalUrl" is not a usable URL template';

/**
 * Refuse a template that names a variable the caller did not supply: `url-template` answers a missing
 * variable by leaving it out, so the request would travel to an address the API never published with nothing
 * raised. Checking the names first turns that silence into a refusal naming the relation and the variable.
 */
function requireTemplateParameters(href:string, params:Record<string, unknown>):void {
  templateVariables(href).forEach((name) => {
    if (!isPresent(params[name])) {
      throw new HalLinkError(`HAL link "icalUrl" needs a value for "${name}"`);
    }
  });
}

/**
 * The variable names a template's expressions name, read by hand because `url-template` offers no way to ask
 * a template what it needs, and without that list a missing value cannot be told from an href that never
 * carried a placeholder. An unbalanced brace, a brace inside an expression or an expression naming nothing is
 * refused here rather than handed to the parser.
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

/** The variable names of one `{…}` expression, its operator stripped; `{}` and a bare `{+}` name nothing and are refused. */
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

/** An expression without the operator that may open it; an empty expression stays empty so that the caller refuses it. */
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
