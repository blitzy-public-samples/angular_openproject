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

/*
 * Cache identity for the React planning views: this module builds no address, performs no request and does
 * no I/O. The addresses these keys label come from the `endpoints` module of the sibling `api` folder, since
 * a key carrying a host, base path or serialised query string would hash one resource differently in two
 * mounts; every consumer reads its key here and never builds one inline.
 *
 * Each key is a readonly array of primitives rooted at `planningQueryKeyRoot`: one stable structural hash,
 * one shape for an absent parameter, one root prefix for whole-tree cancellation.
 */

export const planningQueryKeyRoot = 'planning';

export interface DefaultQueryParams {
  queryId?:string | null;
  queryProps?:string | null;
}

export interface WorkPackagesKeyParams {
  projectId?:string | null;
  queryId?:string | null;
  search?:string | null;
  pageSize?:number | null;
}

export interface MeetingsInterval {
  from:string;
  to:string;
}

/* A number and its textual form reach one cache entry. */
function idToKeyString(id:string | number):string {
  return String(id);
}

/**
 * The cache key of every resource the planning views read or write. Each family carries its own kind token
 * in the second segment: matching is element-wise, so families stay disjoint exactly when their tokens
 * differ and an invalidation of one never sweeps up another. Absent parameters are normalised to `null`
 * with `??`, never `||`: a missing parameter and an empty one stay distinct identities.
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
   * The actions a principal may take in one workspace. The planner shades the lanes a dragged work package
   * cannot move to, which needs this resource; the scope string is that whole question, so two filter sets
   * never share an entry, and its builder sits in the `endpoints` module like every other family's.
   */
  capabilities: (scope:string) => [planningQueryKeyRoot, 'capabilities', scope] as const,

  meetings: (interval:MeetingsInterval) => [
    planningQueryKeyRoot,
    'meetings',
    interval.from,
    interval.to,
  ] as const,
};
