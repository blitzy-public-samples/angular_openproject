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
  basePathWithoutDetails,
  openFullView,
  readUrlState,
  setViewState,
  subscribeToPopState,
  useUrlState,
  visitSplitCreate,
  visitSplitView,
} from './useUrlState';
import type { Mock } from 'vitest';
import type { NavigationPort } from './useUrlState';

const CALENDAR_PATH = '/projects/demo/calendars/7';
const PLANNER_PATH = '/projects/demo/team_planners/7';

function goTo(location:string) {
  window.history.replaceState({}, '', location);
}

describe('planning URL state', () => {
  let hrefBefore:string;
  let appBasePathBefore:string;
  let visitSpy:Mock<NavigationPort['visit']>;
  let navigateSpy:Mock<NavigationPort['navigate']>;
  let navigation:NavigationPort;

  beforeEach(() => {
    // Every case drives the real location, and all specs share one page.
    hrefBefore = window.location.href;
    appBasePathBefore = window.appBasePath;
    window.appBasePath = '';
    visitSpy = vi.fn<NavigationPort['visit']>();
    navigateSpy = vi.fn<NavigationPort['navigate']>();
    navigation = { visit: visitSpy, navigate: navigateSpy };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.appBasePath = appBasePathBefore;
    window.history.replaceState(null, '', hrefBefore);
  });

  describe('readUrlState', () => {
    it('reads the query id from a calendar path', () => {
      expect(readUrlState(CALENDAR_PATH, '')).toEqual({
        queryId: '7',
        queryProps: undefined,
        cdate: undefined,
        cview: undefined,
      });
    });

    it('reads the query id from a team planner path', () => {
      expect(readUrlState(PLANNER_PATH, '').queryId).toBe('7');
    });

    it('treats the new placeholder as no query', () => {
      expect(readUrlState('/projects/demo/calendars/new', '').queryId).toBeUndefined();
    });

    it('reads query_props, cdate and cview from the search string', () => {
      const search = '?query_props=abc&cdate=2026-01-05&cview=resourceTimelineWeek';

      expect(readUrlState(PLANNER_PATH, search)).toEqual({
        queryId: '7',
        queryProps: 'abc',
        cdate: '2026-01-05',
        cview: 'resourceTimelineWeek',
      });
    });

    it('decodes a percent-encoded query_props payload', () => {
      const search = '?query_props=%7B%22c%22%3A%5B%22id%22%5D%7D&cdate=2025-03-04&cview=resourceTimelineWeek';

      expect(readUrlState(PLANNER_PATH, search)).toEqual({
        queryId: '7',
        queryProps: '{"c":["id"]}',
        cdate: '2025-03-04',
        cview: 'resourceTimelineWeek',
      });
    });

    it('reads a path outside the planning views as having no query id', () => {
      expect(readUrlState('/projects/demo/work_packages', '')).toEqual({
        queryId: undefined,
        queryProps: undefined,
        cdate: undefined,
        cview: undefined,
      });
    });

    it('defaults to the current location and reads it freshly on each call', () => {
      goTo(`${CALENDAR_PATH}?cdate=2026-01-05&cview=dayGridMonth`);
      expect(readUrlState()).toEqual({
        queryId: '7',
        queryProps: undefined,
        cdate: '2026-01-05',
        cview: 'dayGridMonth',
      });

      goTo(`${PLANNER_PATH}?cdate=2026-02-02&cview=dayGridWeek`);
      expect(readUrlState()).toEqual({
        queryId: '7',
        queryProps: undefined,
        cdate: '2026-02-02',
        cview: 'dayGridWeek',
      });
    });
  });

  describe('basePathWithoutDetails', () => {
    it('strips an open details pane', () => {
      expect(basePathWithoutDetails(`${CALENDAR_PATH}/details/42`)).toBe(CALENDAR_PATH);
    });

    it('strips a details pane with a tab', () => {
      expect(basePathWithoutDetails(`${CALENDAR_PATH}/details/42/activity`)).toBe(CALENDAR_PATH);
    });

    it('keeps a list path that carries neither suffix', () => {
      expect(basePathWithoutDetails(CALENDAR_PATH)).toBe(CALENDAR_PATH);
    });

    it('strips a create pane', () => {
      expect(basePathWithoutDetails('/projects/demo/work_packages/create_new')).toBe('/projects/demo/work_packages');
    });

    it('strips a work package full view own id and tab', () => {
      expect(basePathWithoutDetails('/projects/demo/work_packages/42/activity')).toBe('/projects/demo/work_packages');
      expect(basePathWithoutDetails('/projects/demo/gantt/42')).toBe('/projects/demo/gantt');
    });

    it('defaults to the current pathname', () => {
      goTo(`${PLANNER_PATH}/details/new`);

      expect(basePathWithoutDetails()).toBe(PLANNER_PATH);
    });
  });

  describe('setViewState', () => {
    it('pushes a history entry carrying the date, the view and a Turbo restoration identifier', () => {
      goTo(`${CALENDAR_PATH}?query_props=abc`);
      const pushSpy = vi.spyOn(window.history, 'pushState').mockImplementation(() => {});

      setViewState({ date: '2026-02-02', view: 'resourceTimelineWeek' });

      expect(pushSpy).toHaveBeenCalledTimes(1);

      const [state, , pushedLocation] = pushSpy.mock.calls[0] as unknown[];
      const turboState = state as { turbo?:{ restorationIdentifier?:string } };
      expect(typeof turboState.turbo?.restorationIdentifier).toBe('string');
      expect(turboState.turbo?.restorationIdentifier).not.toBe('');

      const url = new URL(String(pushedLocation), window.location.origin);
      expect(url.pathname).toBe(CALENDAR_PATH);
      expect(url.searchParams.get('cdate')).toBe('2026-02-02');
      expect(url.searchParams.get('cview')).toBe('resourceTimelineWeek');
      // The query the list renders with survives the write.
      expect(url.searchParams.get('query_props')).toBe('abc');
    });

    it('does not touch history while a split view is open', () => {
      goTo(`${CALENDAR_PATH}/details/42`);
      const pushSpy = vi.spyOn(window.history, 'pushState').mockImplementation(() => {});

      setViewState({ date: '2026-02-02', view: 'dayGridMonth' });

      expect(pushSpy).not.toHaveBeenCalled();
    });

    it('does not touch history when the URL already carries that date and view', () => {
      goTo(`${CALENDAR_PATH}?cdate=2026-02-02&cview=dayGridMonth`);
      const pushSpy = vi.spyOn(window.history, 'pushState').mockImplementation(() => {});

      setViewState({ date: '2026-02-02', view: 'dayGridMonth' });

      expect(pushSpy).not.toHaveBeenCalled();
    });
  });

  describe('visitSplitView', () => {
    it('visits the details frame with the current query and the given parameters', () => {
      goTo(`${CALENDAR_PATH}?query_props=abc`);

      visitSplitView('42', { cview: 'month' }, navigation);

      expect(visitSpy).toHaveBeenCalledWith(
        `${CALENDAR_PATH}/details/42?query_props=abc&cview=month`,
        { frame: 'content-bodyRight', action: 'advance' },
      );
    });

    it('builds the link relative to the list when a split view is already open', () => {
      goTo(`${CALENDAR_PATH}/details/42?query_props=abc`);

      visitSplitView('43', undefined, navigation);

      expect(visitSpy).toHaveBeenCalledWith(
        `${CALENDAR_PATH}/details/43?query_props=abc`,
        { frame: 'content-bodyRight', action: 'advance' },
      );
    });
  });

  describe('visitSplitCreate', () => {
    it('merges its parameters over the current search', () => {
      goTo(`${PLANNER_PATH}?query_props=abc`);

      visitSplitCreate({
        startDate: '2026-01-05',
        dueDate: '2026-01-09',
        assignee_href: '/api/v3/users/3',
        ignoreNonWorkingDays: 'true',
      }, navigation);

      const expected = new URLSearchParams({
        query_props: 'abc',
        startDate: '2026-01-05',
        dueDate: '2026-01-09',
        assignee_href: '/api/v3/users/3',
        ignoreNonWorkingDays: 'true',
      });

      expect(visitSpy).toHaveBeenCalledWith(
        `${PLANNER_PATH}/details/new?${expected.toString()}`,
        { frame: 'content-bodyRight', action: 'advance' },
      );
    });

    it('adds nothing of its own when no parameters are given', () => {
      goTo(PLANNER_PATH);

      visitSplitCreate(undefined, navigation);

      expect(visitSpy).toHaveBeenCalledWith(
        `${PLANNER_PATH}/details/new?`,
        { frame: 'content-bodyRight', action: 'advance' },
      );
    });
  });

  describe('openFullView', () => {
    it('navigates to the work package full view without a Turbo frame visit', () => {
      openFullView(7, navigation);

      expect(navigateSpy).toHaveBeenCalledWith('/work_packages/7');
      expect(visitSpy).not.toHaveBeenCalled();
    });

    it('prefixes the application base path', () => {
      window.appBasePath = '/demo';

      openFullView(7, navigation);

      expect(navigateSpy).toHaveBeenCalledWith('/demo/work_packages/7');
    });
  });

  describe('subscribeToPopState', () => {
    it('re-reads the URL state on each popstate', () => {
      goTo(`${CALENDAR_PATH}?cdate=2026-01-05`);
      const listener = vi.fn();
      const unsubscribe = subscribeToPopState(listener);

      goTo('/projects/demo/team_planners/9?cdate=2026-02-02');
      window.dispatchEvent(new PopStateEvent('popstate'));

      expect(listener).toHaveBeenCalledWith({
        queryId: '9',
        queryProps: undefined,
        cdate: '2026-02-02',
        cview: undefined,
      });

      unsubscribe();
    });

    it('removes the very listener it added', () => {
      const addSpy = vi.spyOn(window, 'addEventListener');
      const removeSpy = vi.spyOn(window, 'removeEventListener');

      const unsubscribe = subscribeToPopState(vi.fn());
      unsubscribe();

      const added = addSpy.mock.calls.find(([type]) => type === 'popstate');
      const removed = removeSpy.mock.calls.find(([type]) => type === 'popstate');
      expect(added).toBeDefined();
      expect(removed?.[1]).toBe(added?.[1]);
    });

    it('subscribes and unsubscribes on the target it is given', () => {
      const target = new EventTarget();
      const listener = vi.fn();
      const unsubscribe = subscribeToPopState(listener, target as unknown as Window);

      target.dispatchEvent(new PopStateEvent('popstate'));
      expect(listener).toHaveBeenCalledTimes(1);

      unsubscribe();

      target.dispatchEvent(new PopStateEvent('popstate'));
      expect(listener).toHaveBeenCalledTimes(1);
    });
  });

  describe('useUrlState', () => {
    it('returns the state of the current URL', () => {
      goTo(`${CALENDAR_PATH}?query_props=abc&cdate=2026-01-05&cview=dayGridMonth`);

      const { result } = renderHook(() => useUrlState());

      expect(result.current.queryId).toBe('7');
      expect(result.current.queryProps).toBe('abc');
      expect(result.current.cdate).toBe('2026-01-05');
      expect(result.current.cview).toBe('dayGridMonth');
    });

    it('re-reads the state when the browser navigates through its history', () => {
      goTo(`${CALENDAR_PATH}?cdate=2026-01-05`);
      const { result } = renderHook(() => useUrlState());

      goTo('/projects/demo/team_planners/9?cdate=2026-02-02&cview=resourceTimelineWeek');
      act(() => {
        window.dispatchEvent(new PopStateEvent('popstate'));
      });

      expect(result.current.queryId).toBe('9');
      expect(result.current.cdate).toBe('2026-02-02');
      expect(result.current.cview).toBe('resourceTimelineWeek');
    });

    it('keeps the returned object stable while the URL state is unchanged', () => {
      goTo(CALENDAR_PATH);
      const { result, rerender } = renderHook(() => useUrlState());
      const first = result.current;

      rerender();

      expect(result.current).toBe(first);
    });

    it('stops listening after unmount', () => {
      goTo(`${CALENDAR_PATH}?cdate=2026-01-05`);
      const addSpy = vi.spyOn(window, 'addEventListener');
      const removeSpy = vi.spyOn(window, 'removeEventListener');

      const { unmount } = renderHook(() => useUrlState());
      unmount();

      const added = addSpy.mock.calls.find(([type]) => type === 'popstate');
      const removed = removeSpy.mock.calls.find(([type]) => type === 'popstate');
      expect(added).toBeDefined();
      expect(removed?.[1]).toBe(added?.[1]);
    });

    it('does nothing when the browser navigates after unmount', () => {
      goTo(`${CALENDAR_PATH}?cdate=2026-01-05`);
      const consoleError = vi.spyOn(console, 'error');
      const { unmount } = renderHook(() => useUrlState());

      unmount();

      goTo('/projects/demo/team_planners/9?cdate=2026-02-02');
      expect(() => window.dispatchEvent(new PopStateEvent('popstate'))).not.toThrow();
      // A state update on the unmounted hook would be reported here.
      expect(consoleError).not.toHaveBeenCalled();
    });
  });
});
