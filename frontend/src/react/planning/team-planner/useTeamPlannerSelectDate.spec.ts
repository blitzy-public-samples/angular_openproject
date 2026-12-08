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

import { act, renderHook } from '@testing-library/react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import {
  TEAM_PLANNER_SELECT_DATE_EVENT,
  subscribeToTeamPlannerSelectDate,
  useTeamPlannerSelectDate,
} from './useTeamPlannerSelectDate';
import type { Mock } from 'vitest';
import type { NavigationPort, TurboVisitOptions } from '../query/useUrlState';
import type { TeamPlannerSelectDateDetail } from './useTeamPlannerSelectDate';

const PLANNER_PATH = '/projects/demo/team_planners/7';
const ASSIGNEE = '/api/v3/users/3';
const DETAIL:TeamPlannerSelectDateDetail = {
  assignee: ASSIGNEE,
  start: '2026-01-05',
  end: '2026-01-09',
};

function goTo(location:string):void {
  window.history.replaceState({}, '', location);
}

function dispatchSelectDate(target:EventTarget, detail?:unknown):void {
  target.dispatchEvent(new CustomEvent(TEAM_PLANNER_SELECT_DATE_EVENT, { detail }));
}

/** The split create URL and Turbo options the event must produce. */
function expectedVisit(parameters:Record<string, string>):[string, TurboVisitOptions] {
  const params = new URLSearchParams(window.location.search);
  Object.entries(parameters).forEach(([key, value]) => {
    params.set(key, value);
  });

  return [
    `${PLANNER_PATH}/details/new?${params.toString()}`,
    { frame: 'content-bodyRight', action: 'advance' },
  ];
}

const MALFORMED_DETAILS:[string, unknown][] = [
  ['no detail at all', undefined],
  ['a null detail', null],
  ['a detail that is not an object', 'not-a-detail'],
  ['no start', { assignee: ASSIGNEE, end: '2026-01-09' }],
  ['no end', { assignee: ASSIGNEE, start: '2026-01-05' }],
  ['an empty start', { assignee: ASSIGNEE, start: '', end: '2026-01-09' }],
  ['dates that are not strings', { assignee: ASSIGNEE, start: 1, end: 2 }],
];

describe('teamPlannerSelectDate', () => {
  let visitSpy:Mock<NavigationPort['visit']>;
  let navigateSpy:Mock<NavigationPort['navigate']>;
  let navigation:NavigationPort;

  beforeEach(() => {
    goTo(PLANNER_PATH);
    visitSpy = vi.fn<NavigationPort['visit']>();
    navigateSpy = vi.fn<NavigationPort['navigate']>();
    navigation = { visit: visitSpy, navigate: navigateSpy };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    goTo('/');
  });

  describe('subscribeToTeamPlannerSelectDate', () => {
    it('opens the split create form for the assignee and dates of the event', () => {
      const unsubscribe = subscribeToTeamPlannerSelectDate(vi.fn(), { navigation });

      dispatchSelectDate(document, DETAIL);
      unsubscribe();

      expect(visitSpy).toHaveBeenCalledTimes(1);
      expect(visitSpy).toHaveBeenCalledWith(
        ...expectedVisit({
          startDate: DETAIL.start,
          dueDate: DETAIL.end,
          assignee_href: DETAIL.assignee,
          ignoreNonWorkingDays: 'true',
        }),
      );
      expect(navigateSpy).not.toHaveBeenCalled();
    });

    it('keeps the query the planner is rendering with', () => {
      goTo(`${PLANNER_PATH}?query_props=abc`);
      const unsubscribe = subscribeToTeamPlannerSelectDate(vi.fn(), { navigation });

      dispatchSelectDate(document, DETAIL);
      unsubscribe();

      expect(visitSpy).toHaveBeenCalledWith(
        ...expectedVisit({
          query_props: 'abc',
          startDate: DETAIL.start,
          dueDate: DETAIL.end,
          assignee_href: DETAIL.assignee,
          ignoreNonWorkingDays: 'true',
        }),
      );
    });

    it('prefills nothing when the event carries no assignee', () => {
      const unsubscribe = subscribeToTeamPlannerSelectDate(vi.fn(), { navigation });

      dispatchSelectDate(document, { start: DETAIL.start, end: DETAIL.end });
      unsubscribe();

      expect(visitSpy).toHaveBeenCalledWith(
        ...expectedVisit({
          startDate: DETAIL.start,
          dueDate: DETAIL.end,
          assignee_href: '',
          ignoreNonWorkingDays: 'true',
        }),
      );
    });

    it.each(MALFORMED_DETAILS)('ignores an event with %s', (_label, detail) => {
      const handler = vi.fn();
      const unsubscribe = subscribeToTeamPlannerSelectDate(handler, { navigation });

      dispatchSelectDate(document, detail);
      unsubscribe();

      expect(visitSpy).not.toHaveBeenCalled();
      expect(handler).not.toHaveBeenCalled();
    });

    it('reports the detail after navigating', () => {
      const handler = vi.fn<(_detail:TeamPlannerSelectDateDetail) => void>();
      const unsubscribe = subscribeToTeamPlannerSelectDate(handler, { navigation });

      dispatchSelectDate(document, DETAIL);
      unsubscribe();

      expect(handler).toHaveBeenCalledWith(DETAIL);
      expect(visitSpy.mock.invocationCallOrder[0]).toBeLessThan(handler.mock.invocationCallOrder[0]);
    });

    it('removes the very listener it added', () => {
      const addSpy = vi.spyOn(document, 'addEventListener');
      const removeSpy = vi.spyOn(document, 'removeEventListener');

      const unsubscribe = subscribeToTeamPlannerSelectDate(vi.fn(), { navigation });
      unsubscribe();

      const added = addSpy.mock.calls.find(([type]) => type === TEAM_PLANNER_SELECT_DATE_EVENT);
      const removed = removeSpy.mock.calls.find(([type]) => type === TEAM_PLANNER_SELECT_DATE_EVENT);

      expect(added).toBeDefined();
      expect(removed?.[1]).toBe(added?.[1]);
    });

    it('stops navigating once unsubscribed', () => {
      const unsubscribe = subscribeToTeamPlannerSelectDate(vi.fn(), { navigation });

      dispatchSelectDate(document, DETAIL);
      unsubscribe();
      dispatchSelectDate(document, DETAIL);

      expect(visitSpy).toHaveBeenCalledTimes(1);
    });

    it('listens on the document it is given', () => {
      const detached = document.implementation.createHTMLDocument('detached');
      const unsubscribe = subscribeToTeamPlannerSelectDate(vi.fn(), { navigation, target: detached });

      dispatchSelectDate(document, DETAIL);
      dispatchSelectDate(detached, DETAIL);
      unsubscribe();

      expect(visitSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('useTeamPlannerSelectDate', () => {
    it('opens the split create form while the view is mounted', () => {
      const { unmount } = renderHook(() => useTeamPlannerSelectDate({ navigation }));

      act(() => {
        dispatchSelectDate(document, DETAIL);
      });
      unmount();

      expect(visitSpy).toHaveBeenCalledTimes(1);
    });

    it('does nothing after unmount', () => {
      const { unmount } = renderHook(() => useTeamPlannerSelectDate({ navigation }));

      unmount();
      dispatchSelectDate(document, DETAIL);

      expect(visitSpy).not.toHaveBeenCalled();
    });

    it('reports the detail to onSelect', () => {
      const onSelect = vi.fn();
      const { unmount } = renderHook(() => useTeamPlannerSelectDate({ navigation, onSelect }));

      act(() => {
        dispatchSelectDate(document, DETAIL);
      });
      unmount();

      expect(onSelect).toHaveBeenCalledWith(DETAIL);
    });

    it('subscribes once while the options keep their references', () => {
      const addSpy = vi.spyOn(document, 'addEventListener');
      const removeSpy = vi.spyOn(document, 'removeEventListener');
      const onSelect = vi.fn();
      const { rerender, unmount } = renderHook(() => useTeamPlannerSelectDate({ navigation, onSelect }));

      rerender();
      rerender();
      expect(addSpy.mock.calls.filter(([type]) => type === TEAM_PLANNER_SELECT_DATE_EVENT)).toHaveLength(1);

      unmount();
      expect(removeSpy.mock.calls.filter(([type]) => type === TEAM_PLANNER_SELECT_DATE_EVENT)).toHaveLength(1);
    });
  });
});
