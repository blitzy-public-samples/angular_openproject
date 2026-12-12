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

import { act, cleanup, renderHook } from '@testing-library/react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import {
  formatCalendarDate,
  readCalendarNavigation,
  useCalendarNavigation,
} from './useCalendarNavigation';
import type {
  CalendarDateSetLike, CalendarNavigation, CalendarNavigationState,
} from './useCalendarNavigation';

const CALENDAR_PATH = '/projects/demo/calendars/7';
const MONTH_START = new Date(2024, 6, 1);

function goTo(location:string):void {
  window.history.replaceState({}, '', location);
}

/**
 * A `datesSet` argument shaped the way FullCalendar hands one over, built from a local date.
 *
 * It is typed against the module's own structural interface rather than cast, which is what proves
 * FullCalendar's real `DatesSetArg` stays assignable to it.
 */
function datesSet(type:string, date:Date):CalendarDateSetLike {
  return { view: { type, calendar: { getDate: () => date } } };
}

/**
 * A `pushState` spy that still pushes.
 *
 * Replacing the implementation would leave the URL untouched and make every assertion about it
 * vacuous, so the spy wraps the real one and the page's location changes exactly as it does in
 * production.
 */
function spyOnPushState() {
  const pushState = window.history.pushState.bind(window.history);

  return vi.spyOn(window.history, 'pushState')
    .mockImplementation((data, unused, url) => {
      pushState(data, unused, url);
    });
}

describe('calendar navigation', () => {
  let hrefBefore:string;

  beforeEach(() => {
    // Every case drives the real location, and all spec files share one browser page.
    hrefBefore = window.location.href;
  });

  afterEach(() => {
    // Every mount registers a `popstate` listener on the shared page, so it is released between
    // cases rather than left for the browser to keep.
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    // A `cdate` a case wrote must not leak into the next case or the next spec file.
    window.history.pushState({}, '', hrefBefore);
  });

  describe('readCalendarNavigation', () => {
    it('reads the date and the view out of the search string', () => {
      expect(readCalendarNavigation('?cdate=2024-06-10&cview=dayGridWeek')).toEqual({
        date: '2024-06-10',
        view: 'dayGridWeek',
      });
    });

    it('drops a view this calendar does not register', () => {
      // `resourceTimelineWorkWeek` is the Team Planner's. FullCalendar throws for a view whose
      // plugin is not loaded, so the guard turns it into "no view" and keeps the date.
      expect(readCalendarNavigation('?cdate=2024-06-10&cview=resourceTimelineWorkWeek')).toEqual({
        date: '2024-06-10',
        view: undefined,
      });
    });

    /*
     * What `cdate` may be worth once the reader has had it: a day that exists, or nothing at all.
     *
     * FullCalendar parses `initialDate` inside its own constructor and, rather than refusing an
     * impossible date, rolls it forward. The roll can carry the date out of the four-digit range the
     * library's own ISO formatting reads back — `9999-99-99` becomes the year 10007, whose expanded
     * `+010007-06-07` form matches no `YYYY-MM`, so its month formatter throws and the error
     * boundary's message takes the whole grid's place. A day no year, month and leap-year rule
     * produces is therefore treated as absent, exactly as a value of another shape is, while a day
     * that exists is passed through untouched.
     */
    const CDATE_READINGS:[string, string|undefined][] = [
      ['2024-06-10', '2024-06-10'],
      ['2024-02-29', '2024-02-29'],
      ['0024-02-29', '0024-02-29'],
      ['2000-02-29', '2000-02-29'],
      ['2023-02-29', undefined],
      ['1900-02-29', undefined],
      ['2024-02-30', undefined],
      ['2024-02-31', undefined],
      ['2024-04-31', undefined],
      ['2024-00-10', undefined],
      ['2024-13-01', undefined],
      ['9999-99-99', undefined],
      ['NONSENSE', undefined],
      ['2024-6-10', undefined],
      ['2024-06-10T10:00:00', undefined],
      ['', undefined],
    ];

    it.each(CDATE_READINGS)('reads cdate %s as the date %s', (cdate, expected) => {
      expect(readCalendarNavigation(`?cdate=${cdate}`)).toEqual({ date: expected, view: undefined });
    });

    it('reads an empty search as no date and no view', () => {
      expect(() => readCalendarNavigation('')).not.toThrow();
      expect(readCalendarNavigation('')).toEqual({ date: undefined, view: undefined });
    });

    it('exposes the date and the view and nothing else', () => {
      const navigation = readCalendarNavigation('?query_props=%7B%22c%22%3A%5B%22id%22%5D%7D&cdate=2024-06-10&cview=dayGridWeek&foo=bar');

      // `query_props` and unrelated parameters belong to the query, not to this hook.
      expect(Object.keys(navigation).sort()).toEqual(['date', 'view']);
      expect(navigation).toEqual({ date: '2024-06-10', view: 'dayGridWeek' });
    });

    it('reads through the shared URL state reader', () => {
      goTo(`${CALENDAR_PATH}?cdate=2024-06-10&cview=dayGridWeek`);

      // The pathname is handed on to `readUrlState`, which is what resolves the query id from it.
      // Reading the same window both ways has to agree, and it only does while this module
      // delegates the parsing instead of repeating it.
      expect(readCalendarNavigation('?cdate=2024-06-10&cview=dayGridWeek', CALENDAR_PATH))
        .toEqual(readCalendarNavigation());
    });
  });

  describe('formatCalendarDate', () => {
    const padded:[string, Date, string][] = [
      ['a single-digit month and day', new Date(2024, 0, 5), '2024-01-05'],
      ['the last day of the year', new Date(2024, 11, 31), '2024-12-31'],
    ];

    it.each(padded)('zero-pads %s', (_case, date, expected) => {
      expect(formatCalendarDate(date)).toBe(expected);
    });

    it('reads the local day rather than the UTC one', () => {
      // Both dates are built from local fields, and each one falls on a different UTC day in one
      // half of the world: local midnight is the previous UTC day east of Greenwich, local late
      // evening the next one west of it. `toISOString().slice(0, 10)` would get one of them wrong
      // on this machine and the other one on the next; the local fields get both right everywhere.
      expect(formatCalendarDate(new Date(2024, 5, 10, 0, 0, 0))).toBe('2024-06-10');
      expect(formatCalendarDate(new Date(2024, 5, 10, 23, 59, 59))).toBe('2024-06-10');
    });
  });

  describe('useCalendarNavigation', () => {
    it('reads the initial window from the URL at mount', () => {
      goTo(`${CALENDAR_PATH}?cdate=2024-06-10&cview=dayGridWeek`);

      const { result } = renderHook(() => useCalendarNavigation());

      expect(result.current.initialDate).toBe('2024-06-10');
      expect(result.current.initialView).toBe('dayGridWeek');
    });

    it('reports no initial view when the URL names the planner one', () => {
      goTo(`${CALENDAR_PATH}?cdate=2024-06-10&cview=resourceTimelineWorkWeek`);

      const { result } = renderHook(() => useCalendarNavigation());

      expect(result.current.initialView).toBeUndefined();
      expect(result.current.initialDate).toBe('2024-06-10');
    });

    it('opens on the default window when the URL carries a date FullCalendar cannot parse', () => {
      goTo(`${CALENDAR_PATH}?cdate=NONSENSE&cview=dayGridWeek`);

      const { result } = renderHook(() => useCalendarNavigation());

      // The value never reaches FullCalendar, which parses `initialDate` while it is being
      // constructed and throws for one it cannot read. The view the URL names is still honoured.
      expect(result.current.initialDate).toBeUndefined();
      expect(result.current.initialView).toBe('dayGridWeek');
    });

    it('writes the window the user navigated to as one Turbo-ready history entry', () => {
      goTo(`${CALENDAR_PATH}?query_props=abc&cdate=2024-06-10&cview=dayGridWeek`);
      const pushSpy = spyOnPushState();

      const { result } = renderHook(() => useCalendarNavigation());
      result.current.handleDatesSet(datesSet('dayGridMonth', MONTH_START));

      expect(pushSpy).toHaveBeenCalledTimes(1);

      const [state, , pushedLocation] = pushSpy.mock.calls[0];

      // The `turbo` state key is what makes browser-back trigger Turbo's restoration visit, which
      // reloads the page and re-mounts this view to read `cdate` and `cview` again. A plain state
      // (`null`, `{}`) would change that history behaviour silently, so the shape is asserted and
      // not merely "some state object".
      const { turbo } = state as { turbo?:{ restorationIdentifier?:string } };
      expect(typeof turbo?.restorationIdentifier).toBe('string');
      expect(turbo?.restorationIdentifier).not.toBe('');

      const pushed = new URL(String(pushedLocation), window.location.origin);
      expect(pushed.pathname).toBe(CALENDAR_PATH);
      expect(pushed.searchParams.get('cdate')).toBe('2024-07-01');
      expect(pushed.searchParams.get('cview')).toBe('dayGridMonth');
      // The query the calendar is rendering with survives the write.
      expect(pushed.searchParams.get('query_props')).toBe('abc');

      // The write reached the page's own URL as well, not only the history call.
      const current = new URL(window.location.href);
      expect(current.searchParams.get('cdate')).toBe('2024-07-01');
      expect(current.searchParams.get('cview')).toBe('dayGridMonth');
    });

    it('records nothing while a split view is open', () => {
      goTo(`${CALENDAR_PATH}/details/42?query_props=abc`);
      const pushSpy = spyOnPushState();

      const { result } = renderHook(() => useCalendarNavigation());
      result.current.handleDatesSet(datesSet('dayGridMonth', MONTH_START));

      // The details URL already carries the parameters, and an entry pushed here would be restored
      // by browser-back with the split view still visible — the rule
      // `op-work-packages-calendar.service.ts:465-467` established, kept in `setViewState`.
      expect(pushSpy).not.toHaveBeenCalled();
      expect(new URL(window.location.href).searchParams.get('cdate')).toBeNull();
      expect(new URL(window.location.href).searchParams.get('cview')).toBeNull();
    });

    it('records the same window only once', () => {
      goTo(`${CALENDAR_PATH}?cdate=2024-06-10&cview=dayGridWeek`);
      const pushSpy = spyOnPushState();

      const { result } = renderHook(() => useCalendarNavigation());
      // FullCalendar reports the window again whenever it refreshes its event sources, and the
      // unchanged-value guard in `setViewState` is what keeps that from stacking history entries.
      result.current.handleDatesSet(datesSet('dayGridMonth', MONTH_START));
      result.current.handleDatesSet(datesSet('dayGridMonth', MONTH_START));

      expect(pushSpy).toHaveBeenCalledTimes(1);
    });

    it('reads the initial window once per mount', () => {
      goTo(`${CALENDAR_PATH}?cdate=2024-06-10&cview=dayGridWeek`);
      const { result, rerender } = renderHook(() => useCalendarNavigation());
      const first:CalendarNavigation = result.current;

      goTo(`${CALENDAR_PATH}?cdate=2024-02-05&cview=dayGridMonth`);
      rerender();

      // A mount-time snapshot by design: FullCalendar reads `initialDate` and `initialView` once,
      // when it is created, so a second read here would describe a window the calendar is not
      // showing. A browser history navigation reaches the view through `restored` instead.
      expect(result.current).toBe(first);
      expect(result.current.initialDate).toBe('2024-06-10');
      expect(result.current.initialView).toBe('dayGridWeek');
    });

    it('reaches no network, storage or cookie while mounting and navigating', () => {
      goTo(`${CALENDAR_PATH}?cdate=2024-06-10&cview=dayGridWeek`);
      const fetchSpy = vi.fn();
      // Spies on the prototype write paths cover every web storage instance without either being
      // named in this tree, and the two cookie accessors do the same for the cookie jar.
      const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
      const cookieReadSpy = vi.spyOn(Document.prototype, 'cookie', 'get');
      const cookieWriteSpy = vi.spyOn(Document.prototype, 'cookie', 'set');

      vi.stubGlobal('fetch', fetchSpy);
      // The stub has to be in place while the hook runs, otherwise the assertion below would hold
      // for the trivial reason that nothing was watching.
      expect(globalThis.fetch).toBe(fetchSpy);

      const { result } = renderHook(() => useCalendarNavigation());
      result.current.handleDatesSet(datesSet('dayGridMonth', MONTH_START));

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(setItemSpy).not.toHaveBeenCalled();
      expect(cookieReadSpy).not.toHaveBeenCalled();
      expect(cookieWriteSpy).not.toHaveBeenCalled();
    });

    describe('popstate', () => {
      /*
       * The window a history navigation restored, as the hook reports it. The Team Planner's view
       * name is the second case: the narrowing `readCalendarNavigation` applies at mount has to run
       * on the post-mount read as well, so a view this calendar does not register comes back as
       * "no view" while the date still arrives. The third is the same rule for the date: a
       * `cdate` FullCalendar could not parse is dropped here too, so browser-back onto a bad
       * parameter opens the default window instead of throwing out of the calendar.
       */
      const RESTORED_WINDOWS:[string, CalendarNavigationState][] = [
        ['?cdate=2024-02-05&cview=dayGridMonth', { date: '2024-02-05', view: 'dayGridMonth' }],
        ['?cdate=2024-02-05&cview=resourceTimelineWorkWeek', { date: '2024-02-05', view: undefined }],
        ['?cdate=NONSENSE&cview=dayGridMonth', { date: undefined, view: 'dayGridMonth' }],
      ];

      it.each(RESTORED_WINDOWS)('reports the window a popstate restored from %s', (search, expected) => {
        goTo(`${CALENDAR_PATH}?cdate=2024-06-10&cview=dayGridWeek`);
        const { result } = renderHook(() => useCalendarNavigation());
        expect(result.current.restored).toBeUndefined();

        goTo(`${CALENDAR_PATH}${search}`);
        act(() => {
          window.dispatchEvent(new PopStateEvent('popstate'));
        });

        expect(result.current.restored).toEqual(expected);
        // The mount-time pair is not rewritten: FullCalendar read it when it was created, and the
        // restored window is what a consumer moves the calendar with.
        expect(result.current.initialDate).toBe('2024-06-10');
        expect(result.current.initialView).toBe('dayGridWeek');
      });

      it('keeps the reported object when a popstate restores the window already reported', () => {
        goTo(`${CALENDAR_PATH}?cdate=2024-06-10&cview=dayGridWeek`);
        const { result } = renderHook(() => useCalendarNavigation());

        goTo(`${CALENDAR_PATH}?cdate=2024-02-05&cview=dayGridMonth`);
        act(() => {
          window.dispatchEvent(new PopStateEvent('popstate'));
        });
        const reported:CalendarNavigation = result.current;
        expect(reported.restored).toEqual({ date: '2024-02-05', view: 'dayGridMonth' });

        act(() => {
          window.dispatchEvent(new PopStateEvent('popstate'));
        });

        // The consumer memoises FullCalendar's options against this object, so re-reporting the
        // same window would rebuild them for a navigation that moved nothing.
        expect(result.current).toBe(reported);
      });

      it('reports a popstate that restores the window the view mounted on', () => {
        goTo(`${CALENDAR_PATH}?cdate=2024-06-10&cview=dayGridWeek`);
        const { result } = renderHook(() => useCalendarNavigation());

        // The calendar paged away on its own `handleDatesSet`, and the user then pressed Back onto the
        // window this view mounted on. That is a navigation the grid has to follow, so it is reported
        // like any other restore rather than dropped for matching the mount pair.
        result.current.handleDatesSet(datesSet('dayGridMonth', MONTH_START));
        goTo(`${CALENDAR_PATH}?cdate=2024-06-10&cview=dayGridWeek`);
        act(() => {
          window.dispatchEvent(new PopStateEvent('popstate'));
        });

        expect(result.current.restored).toEqual({ date: '2024-06-10', view: 'dayGridWeek' });
        // The pair FullCalendar was created with is still the pair it was created with.
        expect(result.current.initialDate).toBe('2024-06-10');
        expect(result.current.initialView).toBe('dayGridWeek');
      });

      it('removes the popstate listener it added when the view unmounts', () => {
        goTo(`${CALENDAR_PATH}?cdate=2024-06-10&cview=dayGridWeek`);
        const addSpy = vi.spyOn(window, 'addEventListener');
        const removeSpy = vi.spyOn(window, 'removeEventListener');

        const { unmount } = renderHook(() => useCalendarNavigation());
        unmount();

        const added = addSpy.mock.calls.find(([type]) => type === 'popstate');
        const removed = removeSpy.mock.calls.find(([type]) => type === 'popstate');
        expect(added).toBeDefined();
        // The very function that was added is the one taken off, so the browser keeps nothing of
        // this view's handler once the view is gone.
        expect(removed?.[1]).toBe(added?.[1]);
      });

      it('writes nothing to history, storage, cookies or the network while handling a popstate', () => {
        goTo(`${CALENDAR_PATH}?cdate=2024-06-10&cview=dayGridWeek`);
        const { result } = renderHook(() => useCalendarNavigation());

        goTo(`${CALENDAR_PATH}?cdate=2024-02-05&cview=dayGridMonth`);
        const hrefBeforePopstate = window.location.href;
        const pushSpy = vi.spyOn(window.history, 'pushState');
        const replaceSpy = vi.spyOn(window.history, 'replaceState');
        const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
        const cookieWriteSpy = vi.spyOn(Document.prototype, 'cookie', 'set');
        const fetchSpy = vi.fn();
        vi.stubGlobal('fetch', fetchSpy);

        act(() => {
          window.dispatchEvent(new PopStateEvent('popstate'));
        });

        // The window was read …
        expect(result.current.restored).toEqual({ date: '2024-02-05', view: 'dayGridMonth' });
        // … and only read: a restored window is the browser's navigation, so the hook records no
        // entry of its own for it. Turbo does restamp the current entry with its restoration index
        // through `replaceState` on any popstate, which is the framework's own bookkeeping — every
        // history write here therefore left the URL the navigation restored.
        expect(pushSpy).not.toHaveBeenCalled();
        replaceSpy.mock.calls.forEach(([, , url]) => {
          expect(String(url)).toBe(hrefBeforePopstate);
        });
        expect(setItemSpy).not.toHaveBeenCalled();
        expect(cookieWriteSpy).not.toHaveBeenCalled();
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(window.location.href).toBe(hrefBeforePopstate);
      });
    });
  });
});
