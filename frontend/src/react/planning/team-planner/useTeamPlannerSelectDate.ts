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

import { useEffect } from 'react';
import { turboNavigation, visitSplitCreate } from '../query/useUrlState';
import type { NavigationPort } from '../query/useUrlState';

/**
 * The document event that opens the split create form for a calendar slot.
 *
 * A click on an empty slot of the resource timeline cannot be driven from Selenium, so the planner
 * listens for this event instead and the feature specs dispatch it.
 */
export const TEAM_PLANNER_SELECT_DATE_EVENT = 'teamPlannerSelectDate';

/**
 * What the event carries: the assignee the slot belongs to, and the dates of the clicked slot in
 * `YYYY-MM-DD`.
 *
 * The event may name the assignee either by its principals `href` or by handing over the principal
 * reference the planner's own lanes and assignee lists carry, so `assignee` is read from both and
 * held as the `href`.
 */
export interface TeamPlannerSelectDateDetail {
  /** The principals `href` of the lane the slot belongs to, and `''` when the event names none. */
  assignee:string;
  start:string;
  end:string;
}

export interface UseTeamPlannerSelectDateOptions {
  navigation?:NavigationPort;
  onSelect?:(detail:TeamPlannerSelectDateDetail) => void;
  target?:Document;
}

function isFilledString(value:unknown):value is string {
  return typeof value === 'string' && value !== '';
}

/**
 * The principals `href` an event's assignee names, and `''` when it names none.
 *
 * A dispatcher names the assignee in one of two ways: as the principals `href` itself, or as the
 * principal reference the planner's own lanes and assignee lists carry (`{ id, name, href }`). Both
 * address the same principal, so both are read; anything else is an event that names no assignee.
 */
function readAssigneeHref(assignee:unknown):string {
  if (isFilledString(assignee)) {
    return assignee;
  }

  if (typeof assignee !== 'object' || assignee === null) {
    return '';
  }

  const { href } = assignee as Record<string, unknown>;

  return isFilledString(href) ? href : '';
}

/**
 * The detail of the event, or `undefined` when the event did not come from the planner.
 *
 * Only the two dates decide that: without both of them there is nothing to plan, and navigating
 * would open a blank create form on a slot the user never picked.
 */
function readDetail(event:Event):TeamPlannerSelectDateDetail | undefined {
  const { detail } = event as CustomEvent<unknown>;

  if (typeof detail !== 'object' || detail === null) {
    return undefined;
  }

  const { start, end, assignee } = detail as Record<string, unknown>;

  if (!isFilledString(start) || !isFilledString(end)) {
    return undefined;
  }

  // An assignee that was not sent leaves the work package unassigned; the split create form reads
  // an empty `assignee_href` as "no prefill".
  return {
    assignee: readAssigneeHref(assignee),
    start,
    end,
  };
}

/**
 * Calls `handler` for every `teamPlannerSelectDate` the document receives, until the returned
 * unsubscriber is called. Returns the unsubscriber, which removes the very listener it added.
 */
export function subscribeToTeamPlannerSelectDate(
  handler:(detail:TeamPlannerSelectDateDetail) => void,
  options:Pick<UseTeamPlannerSelectDateOptions, 'navigation' | 'target'> = {},
):() => void {
  const target = options.target ?? document;
  const navigation = options.navigation ?? turboNavigation;

  const listener = (event:Event):void => {
    const detail = readDetail(event);

    if (detail === undefined) {
      return;
    }

    // The create form is a Rails-rendered page, so opening it is a navigation rather than a request
    // of the planner's own. `visitSplitCreate` owns the frame visit and keeps the query the planner
    // is rendering with; nothing here writes to the URL itself.
    visitSplitCreate({
      startDate: detail.start,
      dueDate: detail.end,
      assignee_href: detail.assignee,
    }, navigation);

    handler(detail);
  };

  target.addEventListener(TEAM_PLANNER_SELECT_DATE_EVENT, listener);

  return () => {
    target.removeEventListener(TEAM_PLANNER_SELECT_DATE_EVENT, listener);
  };
}

/**
 * Subscribes the calling component to `teamPlannerSelectDate` for as long as it is mounted.
 *
 * Pass stable references for `navigation` and `onSelect` (a module constant and a `useCallback`):
 * the subscription follows them, so a new reference on every render resubscribes on every render.
 */
export function useTeamPlannerSelectDate(options:UseTeamPlannerSelectDateOptions = {}):void {
  const { navigation, onSelect, target } = options;

  useEffect(() => {
    const unsubscribe = subscribeToTeamPlannerSelectDate(
      (detail) => {
        onSelect?.(detail);
      },
      { navigation, target },
    );

    // The same reference `subscribeToTeamPlannerSelectDate` added, so an unmounted view leaves no
    // listener behind to navigate a page it no longer renders.
    return unsubscribe;
  }, [navigation, onSelect, target]);
}
