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

import { useCallback, useEffect, useMemo, useState } from 'react';
import { readUrlState, setViewState, subscribeToPopState } from '../query/useUrlState';
import { CalendarViewName, calendarViewOrUndefined } from './calendarOptions';

/**
 * The calendar's window as the URL carries it.
 *
 * `date` is the `cdate` parameter verbatim — a `YYYY-MM-DD` day, never a datetime — and is
 * `undefined` when the URL carries none or carries something that is not a day, which leaves
 * FullCalendar on today. `view` is `cview` narrowed to a view this calendar registers, and is
 * `undefined` when the URL names one it does not, which leaves FullCalendar on its own default
 * (`dayGridMonth`, the calendar's first button).
 */
export interface CalendarNavigationState {
  date?:string;
  view?:CalendarViewName;
}

/**
 * The slice of FullCalendar's `DatesSetArg` this module reads: the view's name and the calendar's
 * current date.
 *
 * It is declared structurally so the module can be tested without a calendar instance — a spec
 * passes a plain object — and `DatesSetArg` remains assignable to it, so `handleDatesSet` is handed
 * to FullCalendar's `datesSet` option without a cast.
 */
export interface CalendarDateSetLike {
  view:{
    type:string;
    calendar:{
      getDate():Date;
    };
  };
}

/** What the calendar reads at mount, the window a history navigation restored, and the writer it reports later navigation through. */
export interface CalendarNavigation {
  /** `cdate` as a `YYYY-MM-DD` day, handed to FullCalendar untouched as `initialDate`, or absent when the URL carries none or carries another shape. */
  initialDate?:string;
  /** `cview` as a registered view, or absent when the URL names another one. */
  initialView?:CalendarViewName;
  /**
   * The window a browser history navigation restored, in the shape `initialDate`/`initialView`
   * carry, or `undefined` until a `popstate` reports a window other than the one already reported.
   *
   * A consumer moves the calendar to `restored.date`/`restored.view`; the mount-time pair stays as
   * it was, because FullCalendar reads those only when it is created. A `popstate` that lands on
   * the window the hook already reported re-reports nothing, so this member — and the object
   * carrying it — keeps its identity and a consumer's memoised options are not rebuilt.
   */
  restored?:CalendarNavigationState;
  /** Records the window the user navigated to in the URL. */
  handleDatesSet(arg:CalendarDateSetLike):void;
}

/**
 * A `Date` as the `YYYY-MM-DD` day it falls on in the viewer's own time zone.
 *
 * This is `TimezoneService#formattedISODate` without the moment wrapper. The local fields are
 * deliberate: moving the calendar one week forward has to record the day the user sees, whereas
 * `toISOString()` records the UTC day, which is the day before for any evening local time.
 */
export function formatCalendarDate(date:Date):string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

/** The one shape `cdate` carries: a four-digit year, two-digit month and two-digit day, zero-padded. */
const CALENDAR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A URL-supplied day this calendar may hand FullCalendar, or `undefined` when the value is not one.
 *
 * Only the shape is checked. `2024-02-31` is passed on unchanged because that is what a well-formed
 * `cdate` has always done with it — FullCalendar rolls the impossible day over into the next month —
 * and only a value the calendar cannot parse at all is turned into "no day".
 */
export function calendarDateOrUndefined(value?:string|null):string|undefined {
  return value !== null && value !== undefined && CALENDAR_DATE_PATTERN.test(value)
    ? value
    : undefined;
}

/**
 * The calendar's window as the current URL — or the one passed in — carries it.
 *
 * `cdate` is returned verbatim once it is a `YYYY-MM-DD` day, because FullCalendar accepts that form
 * as an `initialDate` and re-parsing it here could only move the day it lands on. A value of any
 * other shape is dropped rather than passed on: FullCalendar parses `initialDate` while it is being
 * constructed, and a value it cannot parse throws out of that constructor — before a single event
 * renders, so the error boundary shows the raw message in place of the whole grid. The parameter is
 * a URL a truncated link or a hand-edited address can carry anything in, and a calendar that opens on
 * its default window is the failure state the view promises for malformed URL state; the same guard
 * therefore runs on the mount read and on the `popstate` re-read.
 *
 * `cview` is shared with the Team Planner, which writes its own view names into it
 * (`resourceTimelineWorkWeek`, `resourceTimelineWeek`, `resourceTimelineTwoWeeks`). A view this
 * calendar does not register is dropped rather than passed on: FullCalendar throws for a view whose
 * plugin is not loaded, and that plugin belongs to the planner.
 */
export function readCalendarNavigation(
  search?:string,
  pathname?:string,
):CalendarNavigationState {
  const state = readUrlState(pathname, search);

  return {
    date: calendarDateOrUndefined(state.cdate),
    view: calendarViewOrUndefined(state.cview),
  };
}

/**
 * Whether two reported windows describe the same place.
 *
 * A `popstate` that restores the window this hook last reported as restored moves nothing, and
 * reporting it again would rebuild every memo a consumer keyed on the returned object for a
 * navigation the user cannot see.
 */
function isSameWindow(a:CalendarNavigationState, b:CalendarNavigationState):boolean {
  return a.date === b.date && a.view === b.view;
}

/**
 * The calendar's initial window, read from the URL once per mount, the window a browser history
 * navigation restores, and the writer that mirrors every window the user navigates to back into it.
 *
 * Nothing here routes: Rails owns the URL, and this hook only keeps `cdate` and `cview` current so a
 * reload or a shared link opens the same window. The initial pair is read once, deliberately:
 * FullCalendar reads `initialDate` and `initialView` when it is created, so re-reading them would
 * describe a window the calendar is not showing. The write in `handleDatesSet` carries a
 * `turbo.restorationIdentifier`, so browser-back also triggers a restoration visit that re-mounts
 * this view — and the `popstate` the same navigation fires is re-read through the shared
 * subscription and reported as `restored`, so a consumer can follow the URL without a reload.
 *
 * The returned object keeps its identity unless the mount window or `restored` changes, so a
 * consumer can memoise against it.
 */
export function useCalendarNavigation():CalendarNavigation {
  const initial = useMemo<CalendarNavigationState>(() => readCalendarNavigation(), []);
  const [restored, setRestored] = useState<CalendarNavigationState|undefined>(undefined);

  // The unsubscriber removes the very listener the shared subscription added, so no `popstate`
  // handler outlives the view.
  useEffect(() => subscribeToPopState(() => {
    const next = readCalendarNavigation();

    // Only the restore this hook already reported is compared against: browser-back that returns to
    // the window the view mounted on is a navigation the calendar has to follow like any other, and
    // skipping it here would leave the grid on the window the user navigated away from. Reporting
    // the same restore twice would churn the consumer for nothing, so then the previous state object
    // is kept and React renders no update for it.
    setRestored((current) => (current !== undefined && isSameWindow(current, next) ? current : next));
  }), []);

  const handleDatesSet = useCallback((arg:CalendarDateSetLike):void => {
    // `setViewState` is the only writer of these parameters, and it already holds both rules a
    // second guard here would have to agree with. It records nothing while a split view is open:
    // the details URL carries the parameters already, and pushing would add an entry that
    // browser-back restores with the split view still visible — the rule
    // `op-work-packages-calendar.service.ts:465-467` established. And it records nothing when the
    // date and view pair is unchanged. Re-checking either here could only let the two disagree.
    setViewState({
      date: formatCalendarDate(arg.view.calendar.getDate()),
      view: arg.view.type,
    });
  }, []);

  return useMemo<CalendarNavigation>(() => ({
    initialDate: initial.date,
    initialView: initial.view,
    restored,
    handleDatesSet,
  }), [initial, restored, handleDatesSet]);
}
