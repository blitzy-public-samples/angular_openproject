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

import {
  CalendarOptions,
  DateSelectArg,
  DatesSetArg,
  DayHeaderContentArg,
  EventClickArg,
  EventDropArg,
  EventInput,
  EventMountArg,
  EventSourceInput,
} from '@fullcalendar/core';
import dayGridPlugin from '@fullcalendar/daygrid';
import interactionPlugin, {
  EventDragStartArg,
  EventDragStopArg,
  EventResizeDoneArg,
  EventResizeStartArg,
  EventResizeStopArg,
} from '@fullcalendar/interaction';

import { FULL_CALENDAR_LOCALES } from '../i18n/fullCalendarLocales';

/** A weekday as `GET /api/v3/days/week` returns it, mirroring `IWeekday`. */
export interface WeekdayLike {
  /** ISO weekday: 1 (Monday) to 7 (Sunday). */
  day:number;
  working:boolean;
}

/** A non-working day as `GET /api/v3/days/non_working` returns it, mirroring `IDay`. */
export interface NonWorkingDayLike {
  /** `YYYY-MM-DD`. */
  date:string;
}

/** The only views this calendar offers — the two buttons of its header toolbar. */
export const CALENDAR_VIEW_NAMES = ['dayGridMonth', 'dayGridWeek'] as const;

export type CalendarViewName = (typeof CALENDAR_VIEW_NAMES)[number];

export const DEFAULT_CALENDAR_VIEW:CalendarViewName = 'dayGridMonth';

/** Set by `Calendar#dayCellClassNames`; the calendar feature specs assert it on `.fc-day-sat`. */
export const NON_WORKING_DAY_CLASS = 'fc-non-working-day';

// `as const` keeps the literal members `Intl.DateTimeFormatOptions` expects. The values are the
// ones the Angular calendar passes today.
export const EVENT_TIME_FORMAT = {
  hour: 'numeric',
  minute: '2-digit',
  meridiem: 'short',
} as const;

export const CALENDAR_HEADER_TOOLBAR = {
  left: 'prev,next today',
  center: 'title',
  right: 'dayGridMonth,dayGridWeek',
};

// The two plugins the Angular calendar registers. No time-grid plugin is added: this calendar's
// toolbar offers only the `CALENDAR_VIEW_NAMES` views and `calendarViewOrUndefined` refuses every
// other `cview` value, so no reachable view renders a time grid.
export const CALENDAR_PLUGINS = [dayGridPlugin, interactionPlugin];

/** The result cap the Angular calendar applies to a query before warning about truncated results. */
export const MAX_DISPLAYED = 500;

// Carried over verbatim from the Angular calendar's background event source: a background band
// takes FullCalendar's named colours, so these are the library's own values rather than a theme
// value the calendar could resolve through a CSS custom property.
export const BACKGROUND_EVENT_SOURCE = {
  id: 'background',
  color: 'red',
  background: 'red',
  textColor: 'white',
  display: 'background',
  editable: false,
  events: [] as EventInput[],
};

/**
 * The `YYYY-MM-DD` key of a date, read in UTC.
 *
 * This reproduces `moment(date).utc().format('YYYY-MM-DD')` from `OpCalendarService#applyNonWorkingDay`,
 * including its zone behaviour: a `Date` is converted through UTC, so east of UTC a local midnight
 * can key to the previous day. Correcting that would move the non-working-day shading relative to
 * today's calendar, so it is kept as it is.
 */
export function utcDayKey(date:Date|string):string {
  const parsed = new Date(date);
  // `toISOString` throws on an Invalid Date. A date that cannot be parsed matches no non-working
  // day, so the empty key keeps every caller total.
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString().slice(0, 10);
}

/** ISO weekday in UTC (1-7, Sunday as 7) — `moment(date).utc().isoWeekday()`. */
export function utcIsoWeekday(date:Date|string):number {
  const day = new Date(date).getUTCDay();
  return day === 0 ? 7 : day;
}

/**
 * Whether a date is not worked, from the configured weekdays and the fetched non-working days.
 * Empty lists mean nothing is known yet and never throw.
 */
export function isNonWorkingDayDate(
  date:Date|string,
  weekdays:WeekdayLike[],
  nonWorkingDays:NonWorkingDayLike[],
):boolean {
  const weekday = utcIsoWeekday(date);
  if (weekdays.some((entry) => entry.day === weekday && !entry.working)) {
    return true;
  }

  const dayKey = utcDayKey(date);
  return nonWorkingDays.some((entry) => entry.date === dayKey);
}

/**
 * The class names a FullCalendar day cell, day header, slot lane or slot label receives for a
 * non-working day. The literal port of `OpCalendarService#applyNonWorkingDay`.
 */
export function nonWorkingDayClassNames(
  arg:{ date?:Date },
  weekdays:WeekdayLike[],
  nonWorkingDays:NonWorkingDayLike[],
):string[] {
  if (!arg.date) {
    return [];
  }

  return isNonWorkingDayDate(arg.date, weekdays, nonWorkingDays) ? [NON_WORKING_DAY_CLASS] : [];
}

/**
 * The class names of a work package event: clickable, plus the type highlight pair
 * `Highlighting.backgroundClass('type', id)` produces. `app/views/highlighting/styles.css.erb` and
 * `global_styles/layout/_colors.sass` turn that pair into the type colour, so no colour belongs here.
 */
export function eventClassName(typeId?:string|number|null):string {
  if (typeId === undefined || typeId === null) {
    return 'fc-event-clickable';
  }

  return `fc-event-clickable __hl_background __hl_type_${typeId}`;
}

/**
 * The dates a drag, a resize or a drop writes back. FullCalendar's end is exclusive, so the end
 * date is the day before `endStr`; without an end the event covers its start date only.
 */
export function datesFromCalendarEvent(
  event:{ startStr:string; endStr:string|null },
):{ startDate:string; endDate:string } {
  const startDate = utcDatePart(event.startStr);

  if (!event.endStr) {
    return { startDate, endDate:startDate };
  }

  return { startDate, endDate:previousDayKey(utcDatePart(event.endStr)) };
}

/**
 * The shared guard behind `eventDrop` and `eventResize`: a move onto a non-working day is rejected
 * unless the work package is set to ignore non-working days. Callers pass the composed predicate
 * over both the configured weekdays and the fetched non-working days.
 *
 * `end` is the event's inclusive last day — the `endDate` of `datesFromCalendarEvent`, which is
 * FullCalendar's exclusive `endStr` minus one day. A resize whose first or last day is not worked
 * is rejected, so `eventResize` passes both ends; `eventDrop` moves the event without changing its
 * length and passes `start` alone. That is the pair of tests the Angular handlers run.
 */
export function isDropRejectedOnNonWorkingDay(input:{
  start:Date|string;
  end?:Date|string;
  ignoreNonWorkingDays?:boolean;
  isNonWorkingDay:(date:Date|string) => boolean;
}):boolean {
  if (input.ignoreNonWorkingDays) {
    return false;
  }

  if (input.isNonWorkingDay(input.start)) {
    return true;
  }

  return input.end !== undefined && input.isNonWorkingDay(input.end);
}

/**
 * The `cview` parameter as a view this calendar registers, or `undefined`.
 *
 * The URL parameter is shared with the Team Planner, so it can name a view such as
 * `resourceTimelineWorkWeek` whose plugin this calendar does not load; handing that to FullCalendar
 * throws, and `buildCalendarOptions` therefore omits `initialView` when this returns `undefined`.
 */
export function calendarViewOrUndefined(value?:string|null):CalendarViewName|undefined {
  return CALENDAR_VIEW_NAMES.find((name) => name === value);
}

/**
 * The listeners the calendar supplies. Their bodies belong to the calendar view and its event
 * hooks; this module only places them on the option object.
 */
export interface CalendarHandlers {
  datesSet?:(arg:DatesSetArg) => void;
  select?:(arg:DateSelectArg) => void;
  eventDidMount?:(arg:EventMountArg) => void;
  eventDrop?:(arg:EventDropArg) => void;
  eventResize?:(arg:EventResizeDoneArg) => void;
  eventDragStart?:(arg:EventDragStartArg) => void;
  eventDragStop?:(arg:EventDragStopArg) => void;
  eventResizeStart?:(arg:EventResizeStartArg) => void;
  eventResizeStop?:(arg:EventResizeStopArg) => void;
  eventClick?:(arg:EventClickArg) => void;
}

export interface BuildCalendarOptionsInput {
  /** The `cdate` URL parameter, read at mount. */
  initialDate?:string;
  /** The `cview` URL parameter, read at mount. */
  initialView?:string;
  /** `window.I18n.locale`. */
  locale:string;
  /**
   * The first day of the week, in `@fullcalendar/core`'s `firstDay` convention: 0 is Sunday
   * through 6 is Saturday. `context/locale.ts` supplies that numbering from the
   * `openproject_initializer` meta tag, where `locale_first_day_of_week` has already converted
   * `Setting.start_of_week` to it.
   *
   * Absent — and then left off the option object entirely — when the page supplied no weekday: Rails
   * emits a blank week start for an unset `Setting.start_of_week` to mean "use the language
   * default", so FullCalendar's own locale pack decides — Sunday for `en` — exactly as the Angular
   * calendar rendered, whose `ConfigurationService#startOfWeek()` fell back to the locale's first
   * day for the same setting. Supplying a weekday here would move every grid column off it.
   *
   * The Angular calendar fed the same-named option from `ConfigurationService#startOfWeek()`,
   * which is `Setting.start_of_week` unconverted: 1 (Monday) through 7 (Sunday), Sunday as 7. A
   * value from that numbering has to be converted before it arrives here, so `buildCalendarOptions`
   * rejects anything outside 0..6 rather than omit the option and let FullCalendar's own default
   * hide the mistake.
   */
  firstDayOfWeek?:number;
  /**
   * The user's time zone, as `meta[name="current_user"]` reports it. Left out, FullCalendar renders
   * in its own `local` zone, which is what the Angular calendar does when no time zone is configured.
   */
  timeZone?:string;
  /**
   * The renderer of a day header's text, built from a date format. Left out, FullCalendar renders
   * its own header text, as the Angular calendar does when no date format is configured — which is
   * the case here: the configured date format is published only by an endpoint this front end does
   * not call, so no caller supplies this and the option stays off the option object.
   */
  dayHeaderContent?:(arg:DayHeaderContentArg) => string;
  weekdays:WeekdayLike[];
  nonWorkingDays:NonWorkingDayLike[];
  eventSources:EventSourceInput[];
  handlers:CalendarHandlers;
}

/**
 * The calendar's FullCalendar options: the Angular calendar's `defaultOptions()` plus the options
 * its `wp-calendar` component added on top.
 *
 * `timeZone` is the user's own zone, which the calendar view reads off the page's
 * `current_user` meta tag; `dayHeaderContent` has no source this front end can reach, because the
 * configured date format is published only by an endpoint outside the closed set of addresses the
 * tree calls. Each is placed on the option object only when the caller supplies it, so a calendar
 * without a configured time zone or date format keeps FullCalendar's own zone and header text —
 * which is what the Angular calendar renders in that case.
 */
export function buildCalendarOptions(input:BuildCalendarOptionsInput):CalendarOptions {
  const initialView = calendarViewOrUndefined(input.initialView);

  const options:CalendarOptions & CalendarHandlers = {
    plugins: CALENDAR_PLUGINS,
    locales: FULL_CALENDAR_LOCALES,
    locale: input.locale,
    height: '100%',
    headerToolbar: CALENDAR_HEADER_TOOLBAR,
    fixedWeekCount: false,
    editable: true,
    selectable: true,
    eventResizableFromStart: true,
    displayEventTime: true,
    displayEventEnd: true,
    eventTimeFormat: EVENT_TIME_FORMAT,
    dayCellClassNames: (arg) => nonWorkingDayClassNames(arg, input.weekdays, input.nonWorkingDays),
    dayHeaderClassNames: (arg) => nonWorkingDayClassNames(arg, input.weekdays, input.nonWorkingDays),
    slotLaneClassNames: (arg) => nonWorkingDayClassNames(arg, input.weekdays, input.nonWorkingDays),
    slotLabelClassNames: (arg) => nonWorkingDayClassNames(arg, input.weekdays, input.nonWorkingDays),
    eventSources: input.eventSources,
    datesSet: input.handlers.datesSet,
    select: input.handlers.select,
    eventDidMount: input.handlers.eventDidMount,
    eventDrop: input.handlers.eventDrop,
    eventResize: input.handlers.eventResize,
    eventDragStart: input.handlers.eventDragStart,
    eventDragStop: input.handlers.eventDragStop,
    eventResizeStart: input.handlers.eventResizeStart,
    eventResizeStop: input.handlers.eventResizeStop,
    eventClick: input.handlers.eventClick,
  };

  // Kept off the option object entirely when unknown, rather than set to `undefined`: FullCalendar
  // must fall back to its own defaults, not receive a date or a view this calendar cannot render.
  if (input.initialDate) {
    options.initialDate = input.initialDate;
  }

  if (initialView) {
    options.initialView = initialView;
  }

  // A page that supplies no week start keeps the locale pack's own first day, so the option is left
  // off rather than filled with a weekday the page never configured.
  if (input.firstDayOfWeek !== undefined) {
    options.firstDay = firstDayOfWeekOrThrow(input.firstDayOfWeek);
  }

  // Only the values the caller supplied reach the option object, so FullCalendar falls back to its
  // own defaults rather than receiving a zone or a renderer this page never configured.
  if (input.timeZone !== undefined) {
    options.timeZone = input.timeZone;
  }

  if (input.dayHeaderContent !== undefined) {
    options.dayHeaderContent = input.dayHeaderContent;
  }

  return options;
}

function firstDayOfWeekOrThrow(value:number):number {
  if (!Number.isInteger(value) || value < 0 || value > 6) {
    throw new RangeError(
      `firstDayOfWeek must be an integer from 0 (Sunday) to 6 (Saturday), the @fullcalendar/core firstDay convention; received ${String(value)}. OpenProject's start-of-week numbering runs 1 (Monday) to 7 (Sunday), where 7 is Sunday, so convert it to 0..6 before passing it here.`,
    );
  }

  return value;
}

function utcDatePart(value:string):string {
  return value.slice(0, 10);
}

function previousDayKey(dayKey:string):string {
  const date = new Date(`${dayKey}T00:00:00Z`);

  if (Number.isNaN(date.getTime())) {
    return dayKey;
  }

  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}
