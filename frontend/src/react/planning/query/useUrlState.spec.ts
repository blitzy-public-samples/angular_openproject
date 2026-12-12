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

import { act, renderHook, waitFor } from '@testing-library/react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import {
  basePathWithoutDetails,
  documentNavigation,
  meetingDocumentPath,
  openFullView,
  openMeetingDocument,
  openWorkPackageDocument,
  readUrlState,
  setViewState,
  subscribeToPopState,
  useUrlState,
  visitSplitCreate,
  visitSplitView,
} from './useUrlState';
import type { Mock } from 'vitest';
import type { DocumentNavigationPort, NavigationPort } from './useUrlState';

const CALENDAR_PATH = '/projects/demo/calendars/7';
const PLANNER_PATH = '/projects/demo/team_planners/7';

/** A pass-through to the browser's own listener registration, recorded below. */
type PassThroughListener = (
  type:string,
  listener:EventListenerOrEventListenerObject | null,
  options?:boolean | AddEventListenerOptions,
) => void;

function goTo(location:string) {
  window.history.replaceState({}, '', location);
}

describe('planning URL state', () => {
  let hrefBefore:string;
  let appBasePathBefore:string;
  let visitSpy:Mock<NavigationPort['visit']>;
  let navigation:NavigationPort;

  beforeEach(() => {
    // Every case drives the real location, and all specs share one page.
    hrefBefore = window.location.href;
    appBasePathBefore = window.appBasePath;
    window.appBasePath = '';
    visitSpy = vi.fn<NavigationPort['visit']>();
    navigation = { visit: visitSpy };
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
    it('visits the work package full view without a Turbo frame', () => {
      openFullView(7, navigation);

      // The arguments are compared whole: a frameless visit passes no options, so
      // a frame or action option here would turn it into a split-view visit.
      expect(visitSpy.mock.calls[0]).toEqual(['/work_packages/7']);
    });

    it('prefixes the application base path', () => {
      window.appBasePath = '/demo';

      openFullView(7, navigation);

      expect(visitSpy.mock.calls[0]).toEqual(['/demo/work_packages/7']);
    });
  });

  describe('meetingDocumentPath', () => {
    it('builds the page of a meeting', () => {
      expect(meetingDocumentPath('5')).toBe('/meetings/5');
    });

    it('prefixes the application base path', () => {
      window.appBasePath = '/demo';

      expect(meetingDocumentPath(5)).toBe('/demo/meetings/5');
    });

    it('encodes an id that would otherwise change the path', () => {
      window.appBasePath = '/demo';

      // `PathHelperService#meetingPath` interpolated the id, so an id carrying a separator added a
      // segment to the path; the builders beside this one encode what they interpolate.
      expect(meetingDocumentPath('a/b?c#d')).toBe('/demo/meetings/a%2Fb%3Fc%23d');
    });
  });

  describe('openMeetingDocument', () => {
    it('opens the meeting page as a whole-document navigation', () => {
      const assignSpy = vi.fn<DocumentNavigationPort['assign']>();

      openMeetingDocument('5', { assign: assignSpy });

      expect(assignSpy).toHaveBeenCalledTimes(1);
      expect(assignSpy).toHaveBeenCalledWith('/meetings/5');
      // A document load and a Turbo visit are two different pipelines, so the other port stays
      // untouched.
      expect(visitSpy).not.toHaveBeenCalled();
    });
  });

  describe('openWorkPackageDocument', () => {
    it('opens the work package page as a whole-document navigation', () => {
      const assignSpy = vi.fn<DocumentNavigationPort['assign']>();

      openWorkPackageDocument('DEMO-7', { assign: assignSpy });

      expect(assignSpy).toHaveBeenCalledTimes(1);
      expect(assignSpy).toHaveBeenCalledWith('/work_packages/DEMO-7');
      expect(visitSpy).not.toHaveBeenCalled();
    });

    it('prefixes the application base path', () => {
      window.appBasePath = '/demo';
      const assignSpy = vi.fn<DocumentNavigationPort['assign']>();

      openWorkPackageDocument(7, { assign: assignSpy });

      expect(assignSpy).toHaveBeenCalledWith('/demo/work_packages/7');
    });
  });

  describe('documentNavigation', () => {
    it('assigns window.location, the whole-document navigation it stands for', async () => {
      const reached:string[] = [];
      const record = ():void => {
        reached.push(window.location.hash);
      };

      window.addEventListener('hashchange', record);
      try {
        // A fragment is the one address that reaches `window.location` without leaving the page, so
        // the assignment itself is what this case observes.
        documentNavigation.assign('#document-navigation-port');

        expect(window.location.hash).toBe('#document-navigation-port');
        // A write through the History API leaves the same fragment behind without announcing a
        // navigation; the location assignment does announce one.
        await waitFor(() => expect(reached).toHaveLength(1));
      } finally {
        window.removeEventListener('hashchange', record);
      }
    });
  });

  describe('turboNavigation', () => {
    /*
     * The default port is the production wiring, so these cases drive the real
     * Turbo rather than a stub. A visit is observed the way Turbo announces it:
     * `Turbo.visit` dispatches a cancelable `turbo:before-visit` on the document
     * and abandons the visit when the event is cancelled. Cancelling it here is
     * what keeps the spec page in place — without that, the visit would navigate
     * the browser away from the runner.
     */
    const FULL_VIEW_VISITS:[appBasePath:string, expectedPath:string][] = [
      ['', '/work_packages/7'],
      ['/demo', '/demo/work_packages/7'],
    ];

    it.each(FULL_VIEW_VISITS)('visits the full view under the base path %j', (appBasePath, expectedPath) => {
      window.appBasePath = appBasePath;
      const visited:string[] = [];
      const cancelVisit = (event:Event):void => {
        visited.push((event as CustomEvent<{ url:string }>).detail.url);
        event.preventDefault();
      };
      const hrefBefore = window.location.href;
      const pathnameBefore = window.location.pathname;

      document.addEventListener('turbo:before-visit', cancelVisit);
      try {
        openFullView(7);
      } finally {
        document.removeEventListener('turbo:before-visit', cancelVisit);
      }

      expect(visited).toEqual([`${window.location.origin}${expectedPath}`]);
      expect(window.location.href).toBe(hrefBefore);
      expect(window.location.pathname).toBe(pathnameBefore);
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

      /*
       * The hook's listener is wrapped as it is added, so the dispatch below records
       * whether the unmount really detached it. React 19 reports nothing for a state
       * update on an unmounted component, so a bare dispatch would pass either way.
       */
      const wrappers = new Map<EventListenerOrEventListenerObject, EventListener>();
      const invocations:PopStateEvent[] = [];
      const detached:EventListenerOrEventListenerObject[] = [];
      const addEventListener = window.addEventListener.bind(window) as PassThroughListener;
      const removeEventListener = window.removeEventListener.bind(window) as PassThroughListener;

      const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
        if (type !== 'popstate' || !listener) {
          addEventListener(type, listener, options);
          return;
        }

        const wrapper:EventListener = (event) => {
          invocations.push(event as PopStateEvent);

          if (typeof listener === 'function') {
            listener.call(window, event);
          } else {
            listener.handleEvent(event);
          }
        };

        wrappers.set(listener, wrapper);
        addEventListener(type, wrapper, options);
      });
      const removeSpy = vi.spyOn(window, 'removeEventListener').mockImplementation((type, listener, options) => {
        if (!listener) {
          return;
        }

        // The hook removes the listener it added; the browser holds the wrapper.
        const attached = wrappers.get(listener) ?? listener;

        if (type === 'popstate') {
          detached.push(attached);
        }

        removeEventListener(type, attached, options);
      });

      const { unmount } = renderHook(() => useUrlState());
      unmount();

      window.dispatchEvent(new PopStateEvent('popstate'));

      const added = addSpy.mock.calls.filter(([type]) => type === 'popstate');
      const removed = removeSpy.mock.calls.filter(([type]) => type === 'popstate');
      expect(added).toHaveLength(1);
      expect(removed).toHaveLength(1);
      // The wrapper that was attached is the one the unmount detached …
      expect(detached).toEqual([wrappers.get(added[0][1])]);
      // … so the browser has nothing left of the hook's listener to call.
      expect(invocations).toHaveLength(0);
    });
  });
});
