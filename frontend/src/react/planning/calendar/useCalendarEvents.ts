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

import type { Calendar, EventInput } from '@fullcalendar/core';
import { useCallback, useMemo } from 'react';
import { apiGet } from '../api/client';
import {
  meetingsPath,
  nonWorkingDaysPath,
  weekDaysPath,
  workPackagesPath,
} from '../api/endpoints';
import { extractCollection } from '../api/hal';
import { useI18n } from '../i18n/useI18n';
import {
  collectionQueryProps,
  defaultQueryProps,
  queryParamsFromProps,
  queryPropsChecksum,
  replaceDatesInterval,
} from '../query/useQueryProps';
import type { QueryProps } from '../query/useQueryProps';
import { useQuery, useQueryClient } from '../state/QueryProvider';
import { queryKeys } from '../state/keys';
import {
  BACKGROUND_EVENT_SOURCE,
  MAX_DISPLAYED,
  eventClassName,
  isNonWorkingDayDate,
} from './calendarOptions';
import type { NonWorkingDayLike, WeekdayLike } from './calendarOptions';

/*
 * The calendar's event sources: the work packages of the visible window, the meetings that fall into it for
 * a host that asks to see them, and the shading of the days that are not worked. The four endpoint families
 * below are the whole of what this module reaches; nothing is read from a store, a cookie or web storage.
 */

/**
 * A work package as the calendar reads it, structural so no Angular resource class is imported. `date` is
 * the single date a milestone carries, and the type id comes from `_links.type.href`.
 */
export interface WorkPackageLike {
  id:string;
  displayId?:string;
  subject:string;
  startDate?:string | null;
  dueDate?:string | null;
  date?:string | null;
  duration?:string | null;
  scheduleManually?:boolean;
  ignoreNonWorkingDays?:boolean;
  _links?:{
    type?:{ href?:string | null };
    update?:unknown;
    updateImmediately?:unknown;
    children?:unknown;
  };
}

export interface MeetingLike {
  id:string;
  title:string;
  startTime:string;
  endTime:string;
  project?:{ id?:number | string; name?:string };
}

/** The document behind an event, so a click, a drop or a resize need not look it up again. */
export interface CalendarEventProps {
  workPackage?:WorkPackageLike;
  meeting?:MeetingLike;
}

export interface CalendarEventInput extends EventInput {
  extendedProps:CalendarEventProps;
}

/**
 * `fc-event-clickable` opens the meeting and `op-wp-calendar--meeting-resource` is the sass hook that draws
 * it as a meeting: the calendar's styles and its feature specs depend on both.
 */
export const MEETING_EVENT_CLASS = 'fc-event-clickable op-wp-calendar--meeting-resource';

interface WorkPackageCollection {
  workPackages:WorkPackageLike[];
  count:number;
  total:number;
}

// Empty lists with one identity each, so a mount that loaded nothing hands its consumers the same array.
const NO_WEEKDAYS:WeekdayLike[] = [];
const NO_NON_WORKING_DAYS:NonWorkingDayLike[] = [];
const NO_WORK_PACKAGES:WorkPackageLike[] = [];
const NO_MEETINGS:MeetingLike[] = [];
const EMPTY_COLLECTION:WorkPackageCollection = { workPackages: NO_WORK_PACKAGES, count: 0, total: 0 };

// The two cache families `refetch()` sweeps, derived from `state/keys` so this file holds no copy of its roots.
const WORK_PACKAGES_FAMILY = queryKeys.workPackages().slice(0, 2);
const MEETINGS_FAMILY = queryKeys.meetings({ from: '', to: '' }).slice(0, 2);

/**
 * How long a window this mount has read stays fresh: for as long as the mount lives, because switching from the
 * month to the week and back re-reads the very month the user left, the largest request these views make. An
 * invalidated window — `refetch`, the split-view refresh, a write after a drag — is stale whatever this says.
 */
const FRESH_FOR_THE_MOUNT = Number.POSITIVE_INFINITY;

/**
 * Whether a work package is a milestone, whose single `date` is both ends of its event. The Angular code asked
 * the schema cache for it, which would cost a request per work package here.
 */
export function isMilestoneWorkPackage(workPackage:WorkPackageLike):boolean {
  return Boolean(workPackage.date);
}

/**
 * Whether a work package is a parent, read from the `children` relation: the representer emits it only for
 * the work packages that have visible children, so its presence is the only statement of leaf-ness a
 * document makes. A parent derives its dates from its children and must not be dragged here.
 */
function hasChildren(workPackage:WorkPackageLike):boolean {
  const children = workPackage._links?.children;

  return Array.isArray(children) && children.length > 0;
}

/**
 * Whether a drag or a resize may change this work package's dates, the port of
 * `OpWorkPackagesCalendarService#dateEditable`: a leaf may be moved and a parent is moved through its
 * children, unless it schedules its own dates despite having them. The schema's per-attribute writability is
 * not reachable from a document, so the `update` link stands in for it, and a schema that refuses one of the
 * two dates goes undetected until the patch arrives, which is refused and rolled back rather than lost.
 */
export function workPackageDateEditable(workPackage:WorkPackageLike):boolean {
  const updateLink = workPackage._links?.update ?? workPackage._links?.updateImmediately;

  return Boolean(updateLink) && (!hasChildren(workPackage) || workPackage.scheduleManually === true);
}

/** Whether the length of the event may be changed, which a milestone's may not: it carries one date. */
export function workPackageDurationEditable(workPackage:WorkPackageLike):boolean {
  return workPackageDateEditable(workPackage) && !isMilestoneWorkPackage(workPackage);
}

/**
 * The calendar event of a work package — the port of `mapToCalendarEvents`. FullCalendar reads `end` as
 * exclusive, so a work package due on the 12th ends on the 13th; one with only one of the two dates is drawn
 * from it, and one with neither is handed over without a start, which FullCalendar drops. The title is the raw
 * subject, which FullCalendar renders as text.
 */
export function mapWorkPackageToEvent(workPackage:WorkPackageLike):CalendarEventInput {
  const milestone = isMilestoneWorkPackage(workPackage);
  const startDate = milestone ? workPackage.date : workPackage.startDate;
  const endDate = milestone ? workPackage.date : workPackage.dueDate;
  // An empty date is no date: the due date then decides where the event starts.
  const start = dateOrNothing(startDate) ?? dateOrNothing(endDate);

  return {
    title: workPackage.subject,
    start,
    end: endDate ? dayAfter(endDate) : undefined,
    allDay: true,
    editable: workPackageDateEditable(workPackage),
    durationEditable: workPackageDurationEditable(workPackage),
    className: eventClassName(typeIdFromHref(workPackage._links?.type?.href)),
    extendedProps: { workPackage },
  };
}

/**
 * The calendar event of a meeting: one of another project is titled with its project, so two of the same name
 * in different projects can be told apart, and the times travel through as the ISO 8601 strings the API
 * serves. Neither end nor the length is editable, since a meeting is changed in its own form.
 */
export function mapMeetingToEvent(
  meeting:MeetingLike,
  currentProjectId?:number | string,
):CalendarEventInput {
  const projectName = meeting.project?.name;
  const sameProject = String(meeting.project?.id) === String(currentProjectId);
  // A document without a project name prefixes nothing rather than writing "undefined: " in the title.
  const titled = sameProject || projectName === undefined || projectName === ''
    ? meeting.title
    : `${projectName}: ${meeting.title}`;

  return {
    title: titled,
    start: meeting.startTime,
    end: meeting.endTime,
    allDay: false,
    editable: false,
    durationEditable: false,
    className: MEETING_EVENT_CLASS,
    extendedProps: { meeting },
  };
}

export interface WeekdaysResult {
  /** The configured weekdays, empty until the request has answered. */
  weekdays:WeekdayLike[];
  isLoading:boolean;
  error?:unknown;
}

/** The configured working week, one request for the life of the mount under the shared key. */
export function useWeekdays():WeekdaysResult {
  const query = useQuery({
    queryKey: queryKeys.weekDays(),
    queryFn: async ({ signal }):Promise<WeekdayLike[]> => (
      extractCollection<WeekdayLike>(await apiGet<unknown>(weekDaysPath(), { signal }))
    ),
  });

  return {
    weekdays: query.data ?? NO_WEEKDAYS,
    isLoading: query.isLoading,
    error: query.error ?? undefined,
  };
}

export interface NonWorkingDaysResult {
  /** The non-working days of the years the window touches, empty until loaded. */
  nonWorkingDays:NonWorkingDayLike[];
  isLoading:boolean;
  error?:unknown;
}

/**
 * The non-working days the window's years contain: the whole year is asked for, so paging through a month
 * never refetches the year it is already in. Nothing is requested until the calendar has reported a window.
 */
export function useNonWorkingDays(startDate?:Date, endDate?:Date):NonWorkingDaysResult {
  const range = nonWorkingYearRange(startDate, endDate);

  const query = useQuery({
    queryKey: nonWorkingDaysKey(range),
    enabled: range !== null,
    staleTime: FRESH_FOR_THE_MOUNT,
    queryFn: async ({ signal }):Promise<NonWorkingDayLike[]> => {
      // `enabled` keeps this unreachable; the guard keeps the function total rather than asserting.
      if (range === null) {
        return NO_NON_WORKING_DAYS;
      }

      return extractCollection<NonWorkingDayLike>(
        await apiGet<unknown>(nonWorkingDaysPath(range), { signal }),
      );
    },
  });

  return {
    nonWorkingDays: query.data ?? NO_NON_WORKING_DAYS,
    isLoading: query.isLoading,
    error: query.error ?? undefined,
  };
}

export interface CalendarEventsOptions {
  /**
   * The project the page shows, absent on a project-less page. The id, not the identifier: a meeting's own
   * project is compared against it to decide whether its title needs the project's name in front of it.
   */
  projectId?:number | string;
  /** The props the view resolved from its query, absent while loading and after a read the API refused. */
  queryProps?:QueryProps;
  /** The first day of FullCalendar's visible range. Nothing is fetched without it. */
  startDate?:Date;
  /** The day after the visible range's last day, as FullCalendar reports it. */
  endDate?:Date;
  /**
   * Whether the query the page shows could not be read: neither collection is then requested and both
   * sources are empty, so the calendar draws an empty frame rather than one built from settings the failed
   * read never produced. Absent props are not this state: a page whose URL carries no settings keeps the
   * default window below.
   */
  loadFailed?:boolean;
  /**
   * Whether the calendar draws the meetings that fall into its window.
   *
   * The replaced component's `showMeetings` input, off by default as that input was: with the switch off
   * `calendarMeetingsFunction` answered an empty list without contacting the API, and the page that hosted
   * the component under `/calendars/:id` never set it, so no meeting request was made and none was drawn.
   * Only the grids calendar widget turned it on, and that widget keeps the Angular calendar. A caller that
   * sets it keeps the rest of the meeting behaviour — the mapping, the source id and the project-prefixed
   * title — which is the meeting contract this module and `./FullCalendarView` keep.
   */
  showMeetings?:boolean;
  /**
   * Whether the settings that decide which work packages belong in the window are still being read: a page
   * that names a saved query has none until its document arrives, and a window drawn before them is the
   * default one. Nothing is requested while this is true, so the first window request such a page makes
   * carries the query's own settings, with the grid and its shading drawn meanwhile under the loading state.
   */
  queryPropsPending?:boolean;
}

/** Everything the calendar needs to draw its events, its shading and its notices. */
export interface CalendarEventsResult {
  /** The work package events followed by the meeting events. */
  events:CalendarEventInput[];
  weekdays:WeekdayLike[];
  nonWorkingDays:NonWorkingDayLike[];
  /** The work packages behind the events, for callers that need the documents. */
  workPackages:WorkPackageLike[];
  isLoading:boolean;
  /** The first failure of the four requests; a rejection never escapes the hook. */
  error?:unknown;
  /** Whether a day is not worked, over both the weekdays and the fetched days. */
  isNonWorkingDay(date:Date | string):boolean;
  /** Whether a day is not worked, read in the viewer's own time zone: what the background band shades by. */
  isNonWorkingDayLocal(date:Date):boolean;
  /** The "too many results" notice, present only while the whole query did not fit. */
  tooManyResultsText?:string;
  /** Reloads the two event collections. The weekdays and the days are left alone. */
  refetch():void;
}

/**
 * The calendar's events for the window FullCalendar reports: the work packages for that window, which is why
 * nothing is requested before the calendar reports one, and the meetings only when the caller asks for them.
 * The work package request keeps every filter the user set, leaves out the query's bookkeeping filter and
 * replaces only `datesInterval`, so the calendar shows what that query's list view shows, limited to the days
 * on screen and capped at the one page the calendar draws. A failure surfaces as `error` and leaves the other
 * sources usable; nothing is retried automatically.
 */
export function useCalendarEvents(options:CalendarEventsOptions):CalendarEventsResult {
  const {
    projectId, queryProps, startDate, endDate, loadFailed = false, showMeetings = false,
    queryPropsPending = false,
  } = options;
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const weekdaysResult = useWeekdays();
  const nonWorkingDaysResult = useNonWorkingDays(startDate, endDate);

  const meetingWindow = calendarWindow(startDate, endDate);
  const props = meetingWindow === null
    ? null
    : calendarPropsFor(queryProps, meetingWindow.from, meetingWindow.to);
  const projectKey = projectId === undefined || projectId === null ? null : String(projectId);

  const workPackagesQuery = useQuery({
    queryKey: workPackagesKey(projectKey, props),
    enabled: !loadFailed && !queryPropsPending && props !== null,
    staleTime: FRESH_FOR_THE_MOUNT,
    queryFn: async ({ signal }):Promise<WorkPackageCollection> => {
      if (props === null) {
        return EMPTY_COLLECTION;
      }

      const payload = await apiGet<unknown>(
        // The query's own bookkeeping filter is left out of the collection request: the API evaluates
        // `manualSort` against the query's ordered work packages, which a plain collection request has no
        // context for, so the whole window would answer `total: 0` (see `collectionQueryProps`).
        workPackagesPath(queryParamsFromProps(collectionQueryProps(props)), projectId ?? null),
        { signal },
      );
      const workPackages = extractCollection<WorkPackageLike>(payload);

      return { workPackages, ...collectionCounts(payload, workPackages.length) };
    },
  });

  // Meetings are drawn only for a host that asks for them: with the replaced component's switch off,
  // `calendarMeetingsFunction` answered an empty list without contacting the API, and the page kept it off.
  const meetingsQuery = useQuery({
    queryKey: meetingsKey(meetingWindow),
    enabled: showMeetings && !loadFailed && meetingWindow !== null,
    staleTime: FRESH_FOR_THE_MOUNT,
    queryFn: async ({ signal }):Promise<MeetingLike[]> => {
      if (meetingWindow === null) {
        return NO_MEETINGS;
      }

      const payload = await apiGet<unknown>(
        meetingsPath({
          datesInterval: [meetingWindow.from, meetingWindow.to],
          projectId: projectId ?? null,
          // `-1` is "every meeting in the interval". The cap the calendar applies to
          // work packages is not applied to meetings.
          pageSize: -1,
        }),
        { signal },
      );

      return extractCollection<MeetingLike>(payload);
    },
  });

  // A failed load draws nothing: both sources are reported empty rather than left to documents a previous
  // window left in the cache, and the truncation notice the request never made produced is withdrawn.
  const workPackages = loadFailed
    ? NO_WORK_PACKAGES
    : workPackagesQuery.data?.workPackages ?? NO_WORK_PACKAGES;
  const meetings = loadFailed ? NO_MEETINGS : meetingsQuery.data ?? NO_MEETINGS;

  const { weekdays } = weekdaysResult;
  const { nonWorkingDays } = nonWorkingDaysResult;

  const events = useMemo<CalendarEventInput[]>(() => [
    ...workPackages.map((workPackage) => mapWorkPackageToEvent(workPackage)),
    ...meetings.map((meeting) => mapMeetingToEvent(meeting, projectId)),
  ], [workPackages, meetings, projectId]);

  const isNonWorkingDay = useCallback(
    (date:Date | string):boolean => isNonWorkingDayDate(date, weekdays, nonWorkingDays),
    [weekdays, nonWorkingDays],
  );

  const isNonWorkingDayLocal = useCallback(
    (date:Date):boolean => isNonWorkingDayLocalDate(date, weekdays, nonWorkingDays),
    [weekdays, nonWorkingDays],
  );

  const hiddenCount = tooManyResultsCount(loadFailed ? undefined : workPackagesQuery.data);
  const tooManyResultsText = hiddenCount === null
    ? undefined
    : t('js.calendar.too_many', { count: hiddenCount, max: MAX_DISPLAYED });

  const refetch = useCallback(():void => {
    void queryClient.invalidateQueries({
      predicate: ({ queryKey }) => isInFamily(queryKey, WORK_PACKAGES_FAMILY)
        || isInFamily(queryKey, MEETINGS_FAMILY),
    });
  }, [queryClient]);

  return {
    events,
    weekdays,
    nonWorkingDays,
    workPackages,
    isLoading: weekdaysResult.isLoading
      || nonWorkingDaysResult.isLoading
      || workPackagesQuery.isLoading
      || meetingsQuery.isLoading,
    error: weekdaysResult.error
      ?? nonWorkingDaysResult.error
      ?? workPackagesQuery.error
      ?? meetingsQuery.error
      ?? undefined,
    isNonWorkingDay,
    isNonWorkingDayLocal,
    tooManyResultsText,
    refetch,
  };
}

/**
 * Whether a date is not worked, with the weekday and the day key both read in the viewer's own time zone:
 * the predicate the background band shades by, where the day cells keep the UTC read of
 * {@link isNonWorkingDayDate} that their class names reproduce. A local midnight would key to the previous
 * day east of Greenwich, which is the case this is for. Empty lists mean nothing is known and never throw.
 */
export function isNonWorkingDayLocalDate(
  date:Date,
  weekdays:WeekdayLike[],
  nonWorkingDays:NonWorkingDayLike[],
):boolean {
  if (Number.isNaN(date.getTime())) {
    return false;
  }

  const weekday = localIsoWeekday(date);
  if (weekdays.some((entry) => entry.day === weekday && !entry.working)) {
    return true;
  }

  const dayKey = localDayKey(date);
  return nonWorkingDays.some((entry) => entry.date === dayKey);
}

/**
 * Shade every non-working day of the calendar's visible range: added when a drag or a resize starts and taken
 * away when it stops, so the band belongs to the gesture. It goes on the calendar's own background source,
 * which {@link removeBackgroundEvents} takes back, and covers the view's `activeStart`..`activeEnd` — the
 * leading and trailing days included, since those are the days the user can drop onto. Its keys and its
 * decision are local, as the replaced band's were.
 */
export function addNonWorkingDayBackgroundEvents(
  calendar:Calendar,
  isNonWorkingDay:(date:Date) => boolean,
):void {
  const { view } = calendar;

  // FullCalendar reports no view before it has rendered, and a range that is not there cannot be walked.
  if (!view) {
    return;
  }

  const end = view.activeEnd.getTime();

  for (let day = new Date(view.activeStart.getTime()); day.getTime() < end; day = addDays(day, 1)) {
    if (isNonWorkingDay(day)) {
      calendar.addEvent(
        { start: localDayKey(day), end: localDayKey(addDays(day, 1)) },
        BACKGROUND_EVENT_SOURCE.id,
      );
    }
  }
}

/**
 * Take away every background event, leaving the others in place: the background source's id is what tells
 * the shading apart from an event the user cares about.
 */
export function removeBackgroundEvents(calendar:Calendar):void {
  calendar
    .getEvents()
    .filter((event) => event.source?.id === BACKGROUND_EVENT_SOURCE.id)
    .forEach((event) => {
      event.remove();
    });
}

/**
 * The cache key of one window's work package request: the shared family key extended rather than replaced, so a
 * sweep still reaches this entry while two windows of the same query stay apart, and a disabled request keeps a
 * stable `null` in that position.
 */
function workPackagesKey(
  projectKey:string | null,
  props:QueryProps | null,
):readonly (string | number | null)[] {
  return [
    ...queryKeys.workPackages({ projectId: projectKey, pageSize: MAX_DISPLAYED }),
    props === null ? null : queryPropsChecksum(props),
  ];
}

/** The cache key of one window's meetings request; an absent window maps to bounds no interval can equal. */
function meetingsKey(window:DateWindow | null):readonly string[] {
  return queryKeys.meetings({ from: window?.from ?? '', to: window?.to ?? '' });
}

/**
 * The cache key of one non-working-days request: the family key names no year, so the window's years are
 * appended and two mounts in different years never read each other's answer.
 */
function nonWorkingDaysKey(range:YearRange | null):readonly (string | null)[] {
  return [...queryKeys.nonWorkingDays(), range?.from ?? null, range?.to ?? null];
}

/** Whether a cache key belongs to the family whose key segments are given. */
function isInFamily(queryKey:readonly unknown[], family:readonly unknown[]):boolean {
  return family.every((segment, index) => queryKey[index] === segment);
}

/** A half-open window of days, `YYYY-MM-DD` at both ends, as FullCalendar reports one. */
interface DateWindow {
  from:string;
  to:string;
}

/** A closed range of years, `YYYY-MM-DD` at both ends. */
interface YearRange {
  from:string;
  to:string;
}

/** The window's two day keys, or `null` when either date is missing or invalid: a filter neither side reads. */
function calendarWindow(startDate?:Date, endDate?:Date):DateWindow | null {
  const from = dayKeyOf(startDate);
  const to = dayKeyOf(endDate);

  return from === null || to === null ? null : { from, to };
}

/**
 * The props a window's work package request carries: the window is the one setting the calendar decides for
 * itself, so an existing `datesInterval` is replaced and every other filter survives, with pagination pinned
 * to the first page of the largest collection the calendar draws. Without props the default set is the Angular
 * service's, a request without the default status filter listing different work packages.
 */
function calendarPropsFor(
  queryProps:QueryProps | undefined,
  startKey:string,
  endKey:string,
):QueryProps {
  return queryProps === undefined
    ? defaultQueryProps(startKey, endKey)
    : replaceDatesInterval(queryProps, startKey, endKey);
}

/**
 * The `count` and `total` a collection document reports, the pair the "too many results" notice is decided by.
 * A document that reports neither is read as holding exactly the elements it embeds.
 */
function collectionCounts(payload:unknown, elements:number):{ count:number; total:number } {
  const counts = recordOf(payload);
  const count = numberOr(counts?.count, elements);

  return { count, total: numberOr(counts?.total, count) };
}

/** How many results the calendar did not show, or `null` when it showed all of them; `count < total` decides. */
function tooManyResultsCount(collection:WorkPackageCollection | undefined):number | null {
  if (collection === undefined || collection.total <= collection.count) {
    return null;
  }

  return collection.total;
}

/** The first day of the window's first year to the last day of its last year, one request per year. */
function nonWorkingYearRange(startDate?:Date, endDate?:Date):YearRange | null {
  const from = validDate(startDate);
  const to = validDate(endDate);

  if (from === null || to === null) {
    return null;
  }

  return {
    from: `${yearOf(from)}-01-01`,
    to: `${yearOf(to)}-12-31`,
  };
}

/** The `YYYY-MM-DD` day a date falls on in the viewer's own time zone, or `null`. */
function dayKeyOf(date?:Date):string | null {
  const valid = validDate(date);

  return valid === null ? null : localDayKey(valid);
}

/** A date attribute with its empty form read as absent: a `''` reaching FullCalendar would parse as a date. */
function dateOrNothing(value?:string | null):string | undefined {
  return value === undefined || value === null || value === '' ? undefined : value;
}

/** The date itself when it is a real one, `null` for a missing or invalid date. */
function validDate(date?:Date):Date | null {
  if (date === undefined || Number.isNaN(date.getTime())) {
    return null;
  }

  return date;
}

/** A local `YYYY-MM-DD` day key, the day the user sees and the form `moment(...).format('YYYY-MM-DD')` gave. */
function localDayKey(date:Date):string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${yearOf(date)}-${month}-${day}`;
}

/** ISO weekday in the viewer's own time zone (1-7, Sunday as 7), the convention `moment().isoWeekday()` used. */
function localIsoWeekday(date:Date):number {
  const day = date.getDay();

  return day === 0 ? 7 : day;
}

function yearOf(date:Date):string {
  return String(date.getFullYear()).padStart(4, '0');
}

/**
 * The day after a `YYYY-MM-DD` key: the exclusive end FullCalendar wants for a one-day event, the inverse of
 * `datesFromCalendarEvent` in `./calendarOptions`. Both ends are UTC, so the key does not move with the
 * viewer's zone, and a key that cannot be parsed is handed back as it arrived.
 */
function dayAfter(dayKey:string):string {
  const date = new Date(`${dayKey.slice(0, 10)}T00:00:00Z`);

  if (Number.isNaN(date.getTime())) {
    return dayKey;
  }

  date.setUTCDate(date.getUTCDate() + 1);

  return date.toISOString().slice(0, 10);
}

/** A new date moved by whole days: `setDate` keeps the wall-clock time across a daylight-saving change. */
function addDays(date:Date, days:number):Date {
  const moved = new Date(date.getTime());
  moved.setDate(moved.getDate() + days);

  return moved;
}

/**
 * The trailing path segment of a relation's href, `…/types/3` answering `3`; absent answers `undefined`,
 * which is what makes `eventClassName` fall back instead of emitting a class ending in an underscore.
 */
function typeIdFromHref(href?:string | null):string | undefined {
  if (typeof href !== 'string') {
    return undefined;
  }

  const segments = href.split('/').filter((segment) => segment !== '');

  return segments.length === 0 ? undefined : segments[segments.length - 1];
}

function recordOf(value:unknown):Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function numberOr(value:unknown, fallback:number):number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

