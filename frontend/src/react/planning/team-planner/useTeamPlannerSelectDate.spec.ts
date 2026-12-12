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

/** The frame visit the Rails split create form is opened with. */
const SPLIT_CREATE_OPTIONS:TurboVisitOptions = { frame: 'content-bodyRight', action: 'advance' };

/**
 * The parameters the planner's slot selection sends on: the dates of the slot and the assignee it
 * belongs to, and nothing else — the Angular handler it replaces receives no further input.
 */
function selectDateParameters(detail:TeamPlannerSelectDateDetail):Record<string, string> {
  return {
    startDate: detail.start,
    dueDate: detail.end,
    assignee_href: detail.assignee,
  };
}

function goTo(location:string):void {
  window.history.replaceState({}, '', location);
}

/**
 * Dispatches the event the way the Rails feature spec does
 * (`modules/team_planner/spec/support/pages/team_planner.rb#add_item`).
 */
function dispatchSelectDate(
  target:EventTarget,
  detail?:unknown,
  eventName:string = TEAM_PLANNER_SELECT_DATE_EVENT,
):void {
  target.dispatchEvent(new CustomEvent(eventName, { detail }));
}

/** Dispatches on the document, inside `act`, for the cases that drive a mounted hook. */
function dispatchOnDocument(detail?:unknown):void {
  act(() => {
    dispatchSelectDate(document, detail);
  });
}

interface SplitCreateVisit {
  url:URL;
  options:TurboVisitOptions | undefined;
}

/**
 * The `navigation.visit` call at `callIndex`, parsed.
 *
 * The parameters are read through `URLSearchParams` rather than compared as a URL string, so a
 * parameter order the spec did not anticipate cannot decide the assertion.
 */
function splitCreateVisit(visitSpy:Mock<NavigationPort['visit']>, callIndex = 0):SplitCreateVisit {
  const call = visitSpy.mock.calls[callIndex];

  // Without this the destructuring below would throw a TypeError instead of naming the failure.
  expect(call).toBeDefined();

  const [location, options] = call;

  return { url: new URL(location, window.location.origin), options };
}

/** Asserts a visit opens the split create form of the planner the page is rendering. */
function expectSplitCreateVisit(
  visitSpy:Mock<NavigationPort['visit']>,
  parameters:Record<string, string>,
  callIndex = 0,
):void {
  const { url, options } = splitCreateVisit(visitSpy, callIndex);

  expect(url.pathname).toBe(`${PLANNER_PATH}/details/new`);
  expect(url.pathname.endsWith('/details/new')).toBe(true);
  expect(options).toEqual(SPLIT_CREATE_OPTIONS);

  Object.entries(parameters).forEach(([key, value]) => {
    expect(url.searchParams.get(key)).toBe(value);
  });
}

const MALFORMED_DETAILS:[string, unknown][] = [
  ['no detail at all', undefined],
  ['a null detail', null],
  ['an empty detail', {}],
  ['a detail that is not an object', 'not-a-detail'],
  ['no start', { assignee: ASSIGNEE, end: '2026-01-09' }],
  ['no end', { assignee: ASSIGNEE, start: '2026-01-05' }],
  ['an empty start', { assignee: ASSIGNEE, start: '', end: '2026-01-09' }],
  ['an empty end', { assignee: ASSIGNEE, start: '2026-01-05', end: '' }],
  ['dates that are not strings', { assignee: ASSIGNEE, start: 1, end: 2 }],
];

/**
 * Assignees that name no principal: neither a principals `href` nor a principal reference carrying
 * one, so the split create form has nothing to prefill.
 */
const UNREADABLE_ASSIGNEES:[string, unknown][] = [
  ['a number', 7],
  ['an object without an href', {}],
  ['a reference whose href is empty', { href: '' }],
  ['a reference whose href is not a string', { href: 7 }],
];

describe('teamPlannerSelectDate', () => {
  let visitSpy:Mock<NavigationPort['visit']>;
  let navigation:NavigationPort;

  beforeEach(() => {
    goTo(PLANNER_PATH);
    visitSpy = vi.fn<NavigationPort['visit']>();
    navigation = { visit: visitSpy };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    goTo('/');
  });

  describe('subscribeToTeamPlannerSelectDate', () => {
    it('opens the split create form for the assignee and dates of the event', () => {
      const unsubscribe = subscribeToTeamPlannerSelectDate(vi.fn(), { navigation });

      dispatchSelectDate(document, DETAIL);
      unsubscribe();

      expect(visitSpy).toHaveBeenCalledTimes(1);
      expectSplitCreateVisit(visitSpy, selectDateParameters(DETAIL));
      // Nothing besides the three slot parameters is added to the URL.
      expect(Object.fromEntries(splitCreateVisit(visitSpy).url.searchParams))
        .toEqual(selectDateParameters(DETAIL));
    });

    it('keeps the query the planner is rendering with', () => {
      goTo(`${PLANNER_PATH}?query_props=abc`);
      const unsubscribe = subscribeToTeamPlannerSelectDate(vi.fn(), { navigation });

      dispatchSelectDate(document, DETAIL);
      unsubscribe();

      expect(visitSpy).toHaveBeenCalledTimes(1);
      expectSplitCreateVisit(visitSpy, {
        query_props: 'abc',
        ...selectDateParameters(DETAIL),
      });
    });

    it('prefills nothing when the event carries no assignee', () => {
      const unsubscribe = subscribeToTeamPlannerSelectDate(vi.fn(), { navigation });

      dispatchSelectDate(document, { start: DETAIL.start, end: DETAIL.end });
      unsubscribe();

      expect(visitSpy).toHaveBeenCalledTimes(1);
      expectSplitCreateVisit(visitSpy, selectDateParameters({
        assignee: '',
        start: DETAIL.start,
        end: DETAIL.end,
      }));
    });

    it('prefills the principal a reference in the detail names', () => {
      const unsubscribe = subscribeToTeamPlannerSelectDate(vi.fn(), { navigation });

      // A principal reference, the shape the planner's own lane resources and assignee lists carry,
      // rather than the bare href the Rails page object's `add_item` passes.
      dispatchSelectDate(document, {
        assignee: { href: '/api/v3/users/7' },
        start: DETAIL.start,
        end: DETAIL.end,
      });
      unsubscribe();

      expect(visitSpy).toHaveBeenCalledTimes(1);
      expectSplitCreateVisit(visitSpy, {
        startDate: DETAIL.start,
        dueDate: DETAIL.end,
        assignee_href: '/api/v3/users/7',
      });
    });

    it.each(UNREADABLE_ASSIGNEES)('prefills nothing when the assignee is %s', (_label, assignee) => {
      const unsubscribe = subscribeToTeamPlannerSelectDate(vi.fn(), { navigation });

      dispatchSelectDate(document, { assignee, start: DETAIL.start, end: DETAIL.end });
      unsubscribe();

      expect(visitSpy).toHaveBeenCalledTimes(1);
      expectSplitCreateVisit(visitSpy, selectDateParameters({
        assignee: '',
        start: DETAIL.start,
        end: DETAIL.end,
      }));
    });

    it.each(MALFORMED_DETAILS)('ignores an event with %s', (_label, detail) => {
      const handler = vi.fn();
      const unsubscribe = subscribeToTeamPlannerSelectDate(handler, { navigation });

      // A listener that throws is reported as an uncaught error rather than propagated here, so the
      // two assertions below are what proves no navigation and no handler call were attempted.
      expect(() => dispatchSelectDate(document, detail)).not.toThrow();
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

    it('removes only the subscription that was cleaned up', () => {
      const firstHandler = vi.fn();
      const secondHandler = vi.fn();
      const unsubscribeFirst = subscribeToTeamPlannerSelectDate(firstHandler, { navigation });
      const unsubscribeSecond = subscribeToTeamPlannerSelectDate(secondHandler, { navigation });

      unsubscribeFirst();
      dispatchSelectDate(document, DETAIL);

      expect(firstHandler).not.toHaveBeenCalled();
      expect(secondHandler).toHaveBeenCalledWith(DETAIL);
      expect(visitSpy).toHaveBeenCalledTimes(1);

      unsubscribeSecond();
      dispatchSelectDate(document, DETAIL);

      expect(secondHandler).toHaveBeenCalledTimes(1);
      expect(visitSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('useTeamPlannerSelectDate', () => {
    it('opens the split create form for the slot the event names', () => {
      const { unmount } = renderHook(() => useTeamPlannerSelectDate({ navigation }));

      act(() => {
        // The literal event name and detail the Rails feature spec dispatches, so renaming the
        // exported constant without renaming the event cannot make this pass.
        dispatchSelectDate(document, {
          assignee: '/api/v3/users/7',
          start: '2024-06-11',
          end: '2024-06-13',
        }, 'teamPlannerSelectDate');
      });
      unmount();

      expect(visitSpy).toHaveBeenCalledTimes(1);
      expectSplitCreateVisit(visitSpy, {
        startDate: '2024-06-11',
        dueDate: '2024-06-13',
        assignee_href: '/api/v3/users/7',
      });
      // Nothing but the three slot parameters travels along.
      expect(Object.fromEntries(splitCreateVisit(visitSpy).url.searchParams)).toEqual({
        startDate: '2024-06-11',
        dueDate: '2024-06-13',
        assignee_href: '/api/v3/users/7',
      });
    });

    it('does nothing after unmount', () => {
      // Recorded before mounting, because the listener is added in the mount effect.
      const addSpy = vi.spyOn(document, 'addEventListener');
      const removeSpy = vi.spyOn(document, 'removeEventListener');
      const { unmount } = renderHook(() => useTeamPlannerSelectDate({ navigation }));

      unmount();

      const added = addSpy.mock.calls.find(([type]) => type === TEAM_PLANNER_SELECT_DATE_EVENT);
      const removed = removeSpy.mock.calls.find(([type]) => type === TEAM_PLANNER_SELECT_DATE_EVENT);
      expect(added).toBeDefined();
      // The very reference the effect added, so an unmounted view leaves no listener behind for a
      // later dispatch to call.
      expect(removed?.[1]).toBe(added?.[1]);

      dispatchSelectDate(document, DETAIL);

      expect(visitSpy).not.toHaveBeenCalled();
    });

    it('reports each selection to onSelect once', () => {
      const onSelect = vi.fn();
      const { unmount } = renderHook(() => useTeamPlannerSelectDate({ navigation, onSelect }));

      dispatchOnDocument(DETAIL);
      dispatchOnDocument(DETAIL);

      expect(onSelect).toHaveBeenCalledTimes(2);
      expect(onSelect).toHaveBeenNthCalledWith(1, DETAIL);
      expect(onSelect).toHaveBeenNthCalledWith(2, DETAIL);
      // One visit per dispatch as well, so a hook that reported without navigating would fail here.
      expect(visitSpy).toHaveBeenCalledTimes(2);

      unmount();
      dispatchSelectDate(document, DETAIL);

      expect(onSelect).toHaveBeenCalledTimes(2);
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

    it('lets two mounted hooks react once each and remove only their own listener', () => {
      const addSpy = vi.spyOn(document, 'addEventListener');
      const removeSpy = vi.spyOn(document, 'removeEventListener');
      const first = renderHook(() => useTeamPlannerSelectDate({ navigation }));
      const second = renderHook(() => useTeamPlannerSelectDate({ navigation }));

      dispatchOnDocument(DETAIL);
      expect(visitSpy).toHaveBeenCalledTimes(2);

      first.unmount();
      dispatchOnDocument(DETAIL);
      // The surviving hook still reacts, so unmounting one view does not silence the other.
      expect(visitSpy).toHaveBeenCalledTimes(3);

      second.unmount();
      dispatchOnDocument(DETAIL);
      expect(visitSpy).toHaveBeenCalledTimes(3);

      const added = addSpy.mock.calls.filter(([type]) => type === TEAM_PLANNER_SELECT_DATE_EVENT);
      const removed = removeSpy.mock.calls.filter(([type]) => type === TEAM_PLANNER_SELECT_DATE_EVENT);

      expect(added).toHaveLength(2);
      expect(added[0][1]).not.toBe(added[1][1]);
      expect(removed.map(([, listener]) => listener)).toEqual([added[0][1], added[1][1]]);
    });
  });
});

describe('teamPlannerSelectDate side effects', () => {
  let visitSpy:Mock<NavigationPort['visit']>;
  let navigation:NavigationPort;

  beforeEach(() => {
    goTo(PLANNER_PATH);
    visitSpy = vi.fn<NavigationPort['visit']>();
    navigation = { visit: visitSpy };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    goTo('/');
  });

  it('neither reaches the network nor writes storage', () => {
    const fetchSpy = vi.fn<typeof fetch>();
    // Spies on the prototype write paths cover every web storage instance without either being
    // named in this tree, and both cookie accessors cover the cookie jar the same way.
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const removeItemSpy = vi.spyOn(Storage.prototype, 'removeItem');
    const clearSpy = vi.spyOn(Storage.prototype, 'clear');
    const cookieReadSpy = vi.spyOn(Document.prototype, 'cookie', 'get');
    const cookieWriteSpy = vi.spyOn(Document.prototype, 'cookie', 'set');

    vi.stubGlobal('fetch', fetchSpy);

    const { unmount } = renderHook(() => useTeamPlannerSelectDate({ navigation }));
    const unsubscribe = subscribeToTeamPlannerSelectDate(vi.fn(), { navigation });

    dispatchOnDocument(DETAIL);

    unsubscribe();
    unmount();

    // Without this every assertion below would hold for a hook that did nothing at all.
    expect(visitSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(setItemSpy).not.toHaveBeenCalled();
    expect(removeItemSpy).not.toHaveBeenCalled();
    expect(clearSpy).not.toHaveBeenCalled();
    expect(cookieReadSpy).not.toHaveBeenCalled();
    expect(cookieWriteSpy).not.toHaveBeenCalled();
  });
});

describe('teamPlannerSelectDate module surface', () => {
  it('names the document event the Rails feature spec dispatches', () => {
    expect(TEAM_PLANNER_SELECT_DATE_EVENT).toBe('teamPlannerSelectDate');
  });

  it('exposes exactly the documented runtime names', async () => {
    const selectDateModule = await import('./useTeamPlannerSelectDate');

    expect(Object.keys(selectDateModule).sort()).toEqual([
      'TEAM_PLANNER_SELECT_DATE_EVENT',
      'subscribeToTeamPlannerSelectDate',
      'useTeamPlannerSelectDate',
    ]);
  });
});
