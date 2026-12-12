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

export interface CalendarNavigationState {
  /** `cdate` verbatim: a `YYYY-MM-DD` day that exists, absent when the URL carries none, carries another shape or names a day no month has. */
  date?:string;
  /** `cview` narrowed to a view this calendar registers, absent when the URL names one it does not. */
  view?:CalendarViewName;
}

/** The `DatesSetArg` slice this module reads, declared structurally so a spec can pass a plain object and `DatesSetArg` stays assignable without a cast. */
export interface CalendarDateSetLike {
  view:{
    type:string;
    calendar:{
      getDate():Date;
    };
  };
}

export interface CalendarNavigation {
  /** The mount window's `cdate`, handed to FullCalendar untouched as a `YYYY-MM-DD` day. */
  initialDate?:string;
  /** The mount window's `cview`, a view this calendar registers. */
  initialView?:CalendarViewName;
  /** The window a browser history navigation restored, or `undefined` until a `popstate` reports one. */
  restored?:CalendarNavigationState;
  handleDatesSet(arg:CalendarDateSetLike):void;
}

/** A `Date` as the `YYYY-MM-DD` day it falls on in the viewer's time zone; `toISOString()` would record the UTC day, the day before for an evening local time. */
export function formatCalendarDate(date:Date):string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

const CALENDAR_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The length of each month of a common year, January first; February's 29th is the leap year's. */
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const FEBRUARY = 2;

/** The Gregorian rule, read from the year's own number because `Date.UTC` maps a year 0-99 onto the 19xx years. */
function isLeapYear(year:number):boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function daysInMonth(year:number, month:number):number {
  return month === FEBRUARY && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month - 1];
}

/**
 * `cdate` verbatim when it names a day that exists, and "no day" otherwise.
 *
 * The value reaches FullCalendar as `initialDate`, which it parses inside its own constructor and,
 * rather than refusing an impossible day, rolls it forward: `2024-02-31` becomes 2 March. That roll
 * can also carry the date out of the four-digit range the library's own ISO formatting reads back —
 * `9999-99-99` becomes the year 10007, whose expanded `+010007-06-07` form matches no `YYYY-MM`, so
 * its month formatter throws and the error boundary's message takes the whole grid's place. The
 * shape is therefore checked first and the day's existence second, and a day that no year, month and
 * leap-year rule produces is treated as absent, exactly as a value of another shape is.
 */
export function calendarDateOrUndefined(value?:string|null):string|undefined {
  if (value === null || value === undefined) {
    return undefined;
  }

  const parts = CALENDAR_DATE_PATTERN.exec(value);

  if (parts === null) {
    return undefined;
  }

  const year = Number(parts[1]);
  const month = Number(parts[2]);
  const day = Number(parts[3]);

  if (month < 1 || month > 12) {
    return undefined;
  }

  return day >= 1 && day <= daysInMonth(year, month) ? value : undefined;
}

/**
 * The calendar's window as the URL carries it. A `cdate` that names no existing `YYYY-MM-DD` day is
 * dropped, because FullCalendar parses `initialDate` inside its constructor and rolls an impossible
 * date forward, which can leave the four-digit range its own ISO formatting reads back and throw,
 * replacing the whole grid with the error boundary's message; a `cview` this calendar does not
 * register is dropped for the same throw, its plugin belonging to the Team Planner, which writes its
 * own view names into the parameter.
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

function isSameWindow(a:CalendarNavigationState, b:CalendarNavigationState):boolean {
  return a.date === b.date && a.view === b.view;
}

/**
 * The calendar's initial window, read once per mount because FullCalendar reads `initialDate` and `initialView`
 * only when it is created; the window a history navigation restored; and the writer that mirrors every later
 * window into the URL, so a reload or a shared link opens the same one.
 */
export function useCalendarNavigation():CalendarNavigation {
  const initial = useMemo<CalendarNavigationState>(() => readCalendarNavigation(), []);
  const [restored, setRestored] = useState<CalendarNavigationState|undefined>(undefined);

  // The unsubscriber removes the very listener the subscription added, so no handler outlives the view.
  useEffect(() => subscribeToPopState(() => {
    const next = readCalendarNavigation();

    // Compared only against the restore already reported: browser-back onto the mount window is a navigation
    // the calendar must follow like any other, while a repeat report keeps the previous object — React renders
    // no update for it — so the consumer's memoised options survive a navigation nobody sees.
    setRestored((current) => (current !== undefined && isSameWindow(current, next) ? current : next));
  }), []);

  const handleDatesSet = useCallback((arg:CalendarDateSetLike):void => {
    // `setViewState` is the only writer of these parameters and already holds both rules a guard here would
    // have to agree with: it records nothing while a split view is open, because the details URL already
    // carries `cdate`/`cview` and pushing would add an entry browser-back restores with the split view still
    // visible (`OpWorkPackagesCalendarService#updateDateParam`), and records nothing when the pair is unchanged.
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
