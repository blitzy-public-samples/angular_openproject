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

import { useCallback, useEffect, useMemo, useRef } from 'react';

import { apiGet } from '../api/client';
import { capabilitiesPath, encodeFilters } from '../api/endpoints';
import { extractCollection, findLink } from '../api/hal';
import type { QueryProps } from '../query/useQueryProps';
import { useQuery, useQueryClient } from '../state/QueryProvider';
import { queryKeys } from '../state/keys';
import type { PlannerPrincipal } from './AddAssignee';
import type { PlannerProjectAssignables } from './backgroundEvents';

/*
 * Which principals a project lets its work packages be assigned to — the port of the replaced planner's
 * `assigneeCaps$`. The capabilities endpoint is asked for the assignment action, the lanes' principals and the projects
 * the query's `project` filter names, or the page's own project when it names none.
 *
 * The read starts as the lanes fill so a lane a card cannot be dropped on is shaded as the card is picked up, and its
 * answer is kept for the life of the mount. Nothing is asked while the timeline draws no lane or names no project, and a
 * refusal is reported once through `onReadFailure`, because the lanes then stay unmarked and nothing else would say why.
 */

export const ASSIGNABLE_ACTION = 'work_packages/assigned';

const PROJECT_FILTER_NAME = 'project';

// A short list per principal and action; a page cut short would mark assignable lanes unassignable.
const CAPABILITIES_PAGE_SIZE = -1;

// Nothing expires: the answer only changes with someone's permissions, and a refetch would make a drag wait on it.
const ASSIGNABLES_STALE_TIME_MS = Number.POSITIVE_INFINITY;

// The chrome writes a project's id as the last segment of its address; a saved query may carry the whole address.
function projectIdOf(value:unknown):string|undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }

  if (typeof value !== 'string') {
    return undefined;
  }

  const segments = value.trim().split('/').filter((segment) => segment !== '');

  return segments.length === 0 ? undefined : segments[segments.length - 1];
}

export function capabilityContexts(
  queryProps:QueryProps|undefined,
  projectId:string|undefined,
):string[] {
  const filter = queryProps?.f?.find((candidate) => candidate.n === PROJECT_FILTER_NAME);
  const values = Array.isArray(filter?.v) ? filter.v as unknown[] : [];
  const ids = [...new Set(values.map((value) => projectIdOf(value)).filter((id):id is string => id !== undefined))];

  if (ids.length > 0) {
    return ids.map((id) => `w${id}`);
  }

  return projectId === undefined || projectId === '' ? [] : [`w${projectId}`];
}

// A capability naming neither its context nor its principal says nothing about who may be assigned anything.
export function readProjectAssignables(collection:unknown):PlannerProjectAssignables {
  return extractCollection<unknown>(collection).reduce<PlannerProjectAssignables>((byProject, capability) => {
    const project = findLink(capability, 'context')?.href;
    const principal = findLink(capability, 'principal')?.href;

    if (typeof project !== 'string' || project === '' || typeof principal !== 'string' || principal === '') {
      return byProject;
    }

    byProject[project] = [...(byProject[project] ?? []), principal];

    return byProject;
  }, {});
}

export interface AssignablePrincipalsOptions {
  principals:PlannerPrincipal[];
  queryProps?:QueryProps;
  projectId?:string;
  onReadFailure?:(error:unknown) => void;
}

export interface AssignablesAnswer {
  // `false` says nothing is known yet — the read is in flight or it was refused — so no lane is marked on a guess.
  answered:boolean;
  assignable?:string[];
}

export interface AssignablePrincipalsResult {
  assignablesFor:(projectHref:string|undefined) => AssignablesAnswer;
}

function readAssignables(
  principalIds:string[],
  contexts:string[],
  signal:AbortSignal,
):Promise<PlannerProjectAssignables> {
  return apiGet<unknown>(capabilitiesPath({
    filters: encodeFilters([
      ['action', '=', [ASSIGNABLE_ACTION]],
      ['principal', '=', principalIds],
      ['context', '=', contexts],
    ]),
    pageSize: CAPABILITIES_PAGE_SIZE,
  }), { signal }).then(readProjectAssignables);
}

export function useAssignablePrincipals(options:AssignablePrincipalsOptions):AssignablePrincipalsResult {
  const queryClient = useQueryClient();
  const { onReadFailure } = options;
  const principalIds = options.principals.map((principal) => principal.id);
  const contexts = capabilityContexts(options.queryProps, options.projectId);

  // Read through a ref: the calendar keeps the callbacks it was built with, so a drag must see the latest filters.
  const filters = useRef({ principalIds, contexts });
  const principalKey = principalIds.join(',');
  const contextKey = contexts.join(',');
  const queryKey = queryKeys.capabilities(`${principalKey}|${contextKey}`);

  useEffect(() => {
    filters.current = { principalIds, contexts };
  });

  const { error } = useQuery({
    queryKey,
    queryFn: ({ signal }) => readAssignables(principalIds, contexts, signal),
    staleTime: ASSIGNABLES_STALE_TIME_MS,
    enabled: principalKey !== '' && contextKey !== '',
  });

  // Once per failure: a re-render cannot repeat it, while a read that fails for later lanes is a new one.
  const reportedReadFailure = useRef<unknown>(null);

  useEffect(() => {
    if (error === null || reportedReadFailure.current === error) {
      return;
    }

    reportedReadFailure.current = error;
    onReadFailure?.(error);
  }, [error, onReadFailure]);

  const assignablesFor = useCallback((projectHref:string|undefined):AssignablesAnswer => {
    const current = filters.current;

    // Nothing to ask about, so nothing is unknown: no lane to mark, no workspace to ask in, or no project.
    if (projectHref === undefined
      || current.principalIds.length === 0
      || current.contexts.length === 0) {
      return { answered: true };
    }

    const byProject = queryClient.getQueryData<PlannerProjectAssignables>(
      queryKeys.capabilities(`${current.principalIds.join(',')}|${current.contexts.join(',')}`),
    );

    return byProject === undefined
      ? { answered: false }
      : { answered: true, assignable: byProject[projectHref] };
  }, [queryClient]);

  return useMemo(() => ({ assignablesFor }), [assignablesFor]);
}
