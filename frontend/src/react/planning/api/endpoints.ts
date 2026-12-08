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

/** `GET /api/v3/queries/form` — the form the save-query actions are built from. */
export function queryFormPath():string {
  return `${API_V3_BASE}/queries/form`;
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

/** `GET /api/v3/work_packages/:id/form` — read before every date change. */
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

/** `GET /api/v3/principals` — the principal autocomplete's results. */
export function principalsPath(params?:QueryParams):string {
  return buildPath(`${API_V3_BASE}/principals`, params);
}

/** `GET /api/v3/users` — the user autocomplete's results. */
export function usersPath(params?:QueryParams):string {
  return buildPath(`${API_V3_BASE}/users`, params);
}

/** `GET /api/v3/statuses` — the status list the planner lanes and cards show. */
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
 * The address of a query's iCal sharing action, with the token name applied.
 *
 * The relation is a HAL action taken from the query document, so it is expanded
 * and then validated rather than rebuilt. The API publishes this href without
 * placeholders today, which leaves it unchanged; a templated href expands
 * through the same call.
 */
export function icalUrlPath(link:HalLink|string|null|undefined, params:{ token_name:string }):string {
  const href = typeof link === 'string' ? link : link?.href;

  if (typeof href !== 'string' || href.trim() === '') {
    throw new HalLinkError('HAL link "icalUrl" has no href');
  }

  let expanded:string;

  try {
    expanded = parseTemplate(href).expand(params);
  } catch (error) {
    throw new HalLinkError('HAL link "icalUrl" could not be expanded', { cause: error });
  }

  return sameOriginHref(expanded, 'icalUrl');
}

/**
 * A base path plus its query string, the shape every collection builder returns.
 */
function buildPath(base:string, params?:QueryParams):string {
  return `${base}${buildQueryString(params)}`;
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
