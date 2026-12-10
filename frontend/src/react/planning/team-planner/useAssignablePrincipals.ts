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
import { useQueryClient } from '../state/QueryProvider';
import { queryKeys } from '../state/keys';
import type { PlannerPrincipal } from './AddAssignee';
import type { PlannerProjectAssignables } from './backgroundEvents';

/**
 * Which principals a project lets its work packages be assigned to — the port of the replaced
 * planner's `assigneeCaps$`.
 *
 * The question is asked of the capabilities endpoint with the filters the replaced planner sent: the
 * assignment action, the principals the timeline draws lanes for, and the projects the query's
 * `project` filter names (or the page's own project when it names none). The answer is read as one
 * list of principal addresses per project, keyed by the project's API address, which is what a work
 * package's `project` relation points at.
 *
 * The question is asked as soon as the lanes and their projects are known, and its answer is kept for
 * the life of the page: the lanes a card cannot be dropped on have to be shaded the instant it is
 * picked up, so the read cannot start with the gesture. Nothing is asked while the timeline draws no
 * lane or names no project, because there is nothing to mark.
 */

/** The action a work package's assignee needs, as `Capability::ACTIONS` names it. */
export const ASSIGNABLE_ACTION = 'work_packages/assigned';

/** The filter name the planner's projects travel in. */
const PROJECT_FILTER_NAME = 'project';

/**
 * The page size that asks for everything: the capabilities of one action are a short list per
 * principal, and a page that cut it short would mark assignable lanes as unassignable.
 */
const CAPABILITIES_PAGE_SIZE = -1;

/**
 * How long the answer is trusted.
 *
 * The replaced planner took the first answer it got and kept it for the life of the page, and the
 * answer only changes when someone's permissions change, so nothing here expires: an expiring answer
 * would make a drag wait on a refetch, which is the one moment the shading cannot be late for.
 */
const ASSIGNABLES_STALE_TIME_MS = Number.POSITIVE_INFINITY;

/**
 * The id one `project` filter value names.
 *
 * The filter carries ids — the chrome writes the last segment of each project's API address — while a
 * query saved by the Angular view may carry the addresses themselves, so the last segment is read in
 * both cases rather than the value being trusted as an id.
 */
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

/**
 * The workspaces the capabilities are asked about, as the API's `context` filter spells them: `w` and
 * the project's id.
 *
 * The query's `project` filter decides, and the page's own project stands in when it names none —
 * exactly the two cases the replaced planner distinguished.
 */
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

/**
 * The principal addresses one capability holds, folded per project — the reduction the replaced
 * planner applied to the same collection.
 *
 * A capability that names neither its context nor its principal states nothing about who may be
 * assigned anything, so it is left out rather than counted as an empty project.
 */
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
  /** The principals the timeline draws a lane for. */
  principals:PlannerPrincipal[];
  /** The settings the view renders, whose `project` filter names the workspaces to ask about. */
  queryProps?:QueryProps;
  /** The page's own project, used when the query's filter names none. */
  projectId?:string;
}

/**
 * The answer about one project's assignable principals, as a gesture reads it.
 */
export interface AssignablesAnswer {
  /**
   * Whether the read has answered at all.
   *
   * `false` says nothing is known yet — the request is in flight or it failed — and the caller marks no
   * lane rather than marking every lane on an answer it does not have.
   */
  answered:boolean;
  /** The principals the project lists, `undefined` when it lists nobody. */
  assignable?:string[];
}

export interface AssignablePrincipalsResult {
  /**
   * The principals the given project lists as assignable, read from the answer the page already holds.
   *
   * The read is asked for as the lanes fill, so a gesture finds the answer here without waiting for
   * anything: a shading that started with the gesture would otherwise be drawn for the lanes the
   * gesture has already left.
   */
  assignablesFor:(projectHref:string|undefined) => AssignablesAnswer;
}

/**
 * One capabilities read, from the filters a caller holds to the assignable principals per project.
 */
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
  const principalIds = options.principals.map((principal) => principal.id);
  const contexts = capabilityContexts(options.queryProps, options.projectId);

  /*
   * The filters the next gesture asks with.
   *
   * A gesture is handled by the calendar, which keeps the callbacks it was built with, so the reader
   * below must not close over the assignees or the projects of the render that created it: the lanes
   * an assignee gains are the lanes a later drag has to mark. The latest filters are therefore kept
   * in one place the reader reads when it is called.
   */
  const filters = useRef({ principalIds, contexts });
  const principalKey = principalIds.join(',');
  const contextKey = contexts.join(',');
  const queryKey = queryKeys.capabilities(`${principalKey}|${contextKey}`);

  useEffect(() => {
    filters.current = { principalIds, contexts };
  });

  /*
   * Ask as soon as the lanes and their projects are known, which is when the replaced planner's
   * `assigneeCaps$` asked: its answer fed the events it drew, so it was subscribed while the timeline
   * was filling rather than when a card was picked up.
   *
   * The answer is kept for the life of the mount, as the replaced planner's `shareReplay(1)` kept it:
   * a drag then marks its lanes immediately instead of waiting for a read that started with the
   * gesture, and a second gesture is never turned away by a staleness window. Nothing is asked while
   * the timeline draws no lane or names no project, because there is nothing to mark.
   */
  useEffect(() => {
    if (principalKey === '' || contextKey === '') {
      return;
    }

    const current = filters.current;

    void queryClient.prefetchQuery({
      queryKey,
      queryFn: ({ signal }) => readAssignables(current.principalIds, current.contexts, signal),
      staleTime: ASSIGNABLES_STALE_TIME_MS,
    }).catch(() => undefined);
  }, [contextKey, principalKey, queryClient, queryKey]);

  const assignablesFor = useCallback((projectHref:string|undefined):AssignablesAnswer => {
    const current = filters.current;

    // Nothing to ask about: no lane to mark, no workspace to ask in, or no project to ask for.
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
