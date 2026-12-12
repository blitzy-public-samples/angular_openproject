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

/*
 * The `teamPlannerSelectDate` event, which opens the create form for a timeline slot: Selenium cannot
 * click a slot, so the feature specs dispatch this event instead.
 */
export const TEAM_PLANNER_SELECT_DATE_EVENT = 'teamPlannerSelectDate';

/**
 * The clicked slot. `assignee` is the principal's `href`, which the create form prefills the assignee
 * from; empty leaves the work package unassigned.
 */
export interface TeamPlannerSelectDateDetail {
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

function readDetail(event:Event):TeamPlannerSelectDateDetail | undefined {
  const { detail } = event as CustomEvent<unknown>;

  if (typeof detail !== 'object' || detail === null) {
    return undefined;
  }

  const { start, end, assignee } = detail as Record<string, unknown>;

  if (!isFilledString(start) || !isFilledString(end)) {
    return undefined;
  }

  return {
    assignee: readAssigneeHref(assignee),
    start,
    end,
  };
}

/**
 * Removes the very listener that was added: a fresh reference would leave one navigating a page the
 * unmounted view no longer renders.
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

    // The create form is a Rails page at the planner's own `/details/new`, in the `content-bodyRight`
    // frame: a navigation that keeps the query the planner renders with, not a request of its own.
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

export function useTeamPlannerSelectDate(options:UseTeamPlannerSelectDateOptions = {}):void {
  const { navigation, onSelect, target } = options;

  useEffect(() => {
    const unsubscribe = subscribeToTeamPlannerSelectDate(
      (detail) => {
        onSelect?.(detail);
      },
      { navigation, target },
    );

    return unsubscribe;
  }, [navigation, onSelect, target]);
}
