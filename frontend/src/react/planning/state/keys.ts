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

/**
 * Cache identity for the React planning views.
 *
 * This module holds cache identity and nothing else: it builds no address,
 * performs no request and does no I/O. The addresses these keys label are
 * produced by the `endpoints` module of the sibling `api` folder. Keeping the
 * two apart is deliberate — a key carrying a host, a base path or a serialised
 * query string would hash the same resource differently in two mounts. Every
 * hook under `query/`, `work-packages/`, `calendar/`, `team-planner/` and
 * `chrome/` reads its key from here and never builds one inline.
 *
 * Each key is a readonly array of primitives rooted at
 * `planningQueryKeyRoot`, so TanStack Query's structural hash is stable across
 * calls, an absent parameter is always the same shape, and a whole-tree
 * cancellation stays a single root prefix match.
 *
 * Endpoint audit trail — the row numbers are the endpoint inventory of the
 * plan, the only resources these views may reach:
 *
 * - `query(id)` — row 1, the saved query entity; also the family to
 *   invalidate after the save/create of row 4.
 * - `defaultQuery({ queryId, queryProps })` — row 2, the default query
 *   resource, distinct for each URL parameter variant.
 * - `queryForm()` — row 3, the query form resource, and the saved-query write
 *   of row 4.
 * - `workPackage(id)` — rows 6 and 7, the work package entity a mutation
 *   writes, and the family it invalidates afterwards.
 * - `workPackageForm(id)` — row 6, the work package form read before every
 *   patch.
 * - `workPackageSchema(id)` — row 8, the work package schema.
 * - `workPackages(params)` — row 5, the work package collection the
 *   add-existing pane searches.
 * - `weekDays()` — row 9, the working week.
 * - `nonWorkingDays()` — row 10, the non-working days.
 * - `principals(term)` — row 11, the principal results for an autocomplete
 *   term.
 * - `users(term)` — row 11's user variant, the user-autocomplete results for
 *   a term; kept apart from `principals(term)` because the two autocomplete
 *   endpoints must never share one cache entry.
 * - `statuses()` — row 12, the status list.
 * - `capabilities(scope)` — the actions a principal may take in a workspace, which the
 *   planner reads to shade the lanes a dragged work package cannot move to. The Angular
 *   planner reaches the same resource through `CapabilitiesResourceService#fetchCapabilities`;
 *   the endpoint inventory was traced before that shading was ported, so this family has no
 *   row of its own, and its builder was added to the `endpoints` module beside the rest.
 * - `meetings(interval)` — row 13, the meetings of a date interval.
 * - Row 14, creating an iCal sharing token, gets no key of its own: it is an
 *   action on the query resource, so `query(id)` and `queryForm()` cover it.
 */

/**
 * Root segment of every key in the planning views.
 *
 * It exists so that the whole tree can be cancelled or invalidated at once
 * without naming an individual resource family.
 */
export const planningQueryKeyRoot = 'planning';

/**
 * Identity of one URL-parameter variant of the default query resource.
 */
export interface DefaultQueryParams {
  queryId?:string | null;
  queryProps?:string | null;
}

/**
 * Identity of one work package collection request.
 */
export interface WorkPackagesKeyParams {
  projectId?:string | null;
  queryId?:string | null;
  search?:string | null;
  pageSize?:number | null;
}

/**
 * The date interval a meetings request covers.
 */
export interface MeetingsInterval {
  from:string;
  to:string;
}

/**
 * Ids reach the cache as strings whichever form the caller holds, so a
 * resource reached with a number and with its string form is one entity.
 */
function idToKeyString(id:string | number):string {
  return String(id);
}

/**
 * The cache key of every resource the planning views read or write.
 *
 * Each family carries its own kind token in the second segment. Matching in
 * TanStack Query is element-wise, so two families stay disjoint exactly when
 * their tokens differ: `'work-package'` is not `'work-packages'`, `'query'` is
 * neither `'query-default'` nor `'query-form'`, and `'week-days'` is not
 * `'non-working-days'`. A partial-match invalidation of one family therefore
 * can never sweep up another.
 *
 * Absent parameters are normalised to `null` with `??`, never `||`, so an
 * empty search term stays a distinct identity from a missing one, and `{}`
 * hashes the same as `{ queryId: undefined }`.
 */
export const queryKeys = {
  all: () => [planningQueryKeyRoot] as const,

  query: (id:string | number) => [planningQueryKeyRoot, 'query', idToKeyString(id)] as const,

  defaultQuery: (params:DefaultQueryParams = {}) => [
    planningQueryKeyRoot,
    'query-default',
    params.queryId ?? null,
    params.queryProps ?? null,
  ] as const,

  queryForm: () => [planningQueryKeyRoot, 'query-form'] as const,

  workPackage: (id:string | number) => [
    planningQueryKeyRoot,
    'work-package',
    idToKeyString(id),
  ] as const,

  workPackageForm: (id:string | number) => [
    planningQueryKeyRoot,
    'work-package-form',
    idToKeyString(id),
  ] as const,

  workPackageSchema: (id:string | number) => [
    planningQueryKeyRoot,
    'work-package-schema',
    idToKeyString(id),
  ] as const,

  workPackages: (params:WorkPackagesKeyParams = {}) => [
    planningQueryKeyRoot,
    'work-packages',
    params.projectId ?? null,
    params.queryId ?? null,
    params.search ?? null,
    params.pageSize ?? null,
  ] as const,

  weekDays: () => [planningQueryKeyRoot, 'week-days'] as const,

  nonWorkingDays: () => [planningQueryKeyRoot, 'non-working-days'] as const,

  principals: (term:string) => [planningQueryKeyRoot, 'principals', term] as const,

  users: (term:string) => [planningQueryKeyRoot, 'users', term] as const,

  statuses: () => [planningQueryKeyRoot, 'statuses'] as const,

  /**
   * The capabilities of one scope: the principals one request asked about, in the workspaces it named.
   *
   * The planner reads it to learn which principals may be assigned a work package of a project, which is
   * what it shades the lanes of the others for. The scope string is that whole question, so two filter
   * sets never share one entry.
   */
  capabilities: (scope:string) => [planningQueryKeyRoot, 'capabilities', scope] as const,

  meetings: (interval:MeetingsInterval) => [
    planningQueryKeyRoot,
    'meetings',
    interval.from,
    interval.to,
  ] as const,
};
