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
 * The calendar's event sources: the work packages of the visible window, the meetings that fall into it
 * for a host that asks to see them, and the shading of the days that are not worked.
 *
 * This ports the two callbacks `wp-calendar.component.ts` hands FullCalendar
 * (`calendarEventsFunction`, `calendarMeetingsFunction`), the mapping it applies
 * to their results (`mapToCalendarEvents`) and the background-event helpers of
 * `team-planner/planner/background-events.ts`. What the user sees — which events
 * exist, on which days, with which classes and titles — is exactly what those
 * produce; only the way the two collections are fetched differs, because the
 * query space and the list service behind the Angular component do not exist in
 * this tree.
 *
 * Reach is closed: the four endpoint families below are the whole of it, no
 * address is spelled in this module, and nothing is read from a store, a cookie
 * or web storage. Subjects, meeting titles and project names are plain strings
 * handed to FullCalendar, which renders them as text.
 */

/**
 * A work package as the calendar reads it.
 *
 * Structural on purpose: the document the API returns is read through these
 * fields only, so no Angular resource class is imported and a test can pass a
 * plain object. `date` is the single date a milestone carries, and the type id
 * the event's highlight classes need comes from `_links.type.href`.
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
    /**
     * The child relation, published for a work package that has visible children and
     * omitted for one that has none — which is how the document says it is a leaf.
     */
    children?:unknown;
  };
}

/** A meeting as the meetings endpoint reports it. */
export interface MeetingLike {
  id:string;
  title:string;
  startTime:string;
  endTime:string;
  project?:{ id?:number | string; name?:string };
}

/**
 * What an event carries for the calendar's own handlers: the work package or the
 * meeting behind it, so a click, a drop or a resize has the document it acts on
 * without looking anything up again.
 */
export interface CalendarEventProps {
  workPackage?:WorkPackageLike;
  meeting?:MeetingLike;
}

/** One FullCalendar event, with the props the calendar's handlers read off it. */
export interface CalendarEventInput extends EventInput {
  extendedProps:CalendarEventProps;
}

/**
 * The classes of a meeting's event, in this order.
 *
 * `fc-event-clickable` is what makes the event open the meeting, and
 * `op-wp-calendar--meeting-resource` is the sass hook that draws it as a meeting
 * rather than as a work package. Copied verbatim from the Angular callback, where
 * the calendar's styles and its feature specs both depend on them.
 */
export const MEETING_EVENT_CLASS = 'fc-event-clickable op-wp-calendar--meeting-resource';

/** A work package collection as one window's request describes it. */
interface WorkPackageCollection {
  workPackages:WorkPackageLike[];
  /** The elements in this answer. */
  count:number;
  /** How many the query matched, which may be more than were sent. */
  total:number;
}

// Empty lists with one identity each, so a mount that has loaded nothing hands its
// consumers the same array on every render instead of a new one.
const NO_WEEKDAYS:WeekdayLike[] = [];
const NO_NON_WORKING_DAYS:NonWorkingDayLike[] = [];
const NO_WORK_PACKAGES:WorkPackageLike[] = [];
const NO_MEETINGS:MeetingLike[] = [];
const EMPTY_COLLECTION:WorkPackageCollection = { workPackages: NO_WORK_PACKAGES, count: 0, total: 0 };

/*
 * The two cache families `refetch()` sweeps, taken from `state/keys` instead of
 * written out here: the first two segments of a key are the root the module gives
 * every family, so deriving them keeps this file from holding a second copy of a
 * token the key module owns.
 */
const WORK_PACKAGES_FAMILY = queryKeys.workPackages().slice(0, 2);
const MEETINGS_FAMILY = queryKeys.meetings({ from: '', to: '' }).slice(0, 2);

/**
 * How long a window this mount has already read stays fresh: for as long as the mount lives.
 *
 * The default every query of the planning views runs on is the 30 s of `state/QueryProvider`, which suits a
 * resource a navigation elsewhere may have changed. A window of the calendar is not one of those: switching
 * from the month to the week and back re-reads the very month the user left, and that month is the largest
 * request these views make. Held for the life of the mount, the way back is a cache hit.
 *
 * Nothing is kept beyond the mount, and nothing is kept fresh against a change: `invalidateQueries` — the
 * hook's own `refetch`, the split-view refresh, and the write path's `onSettled` after a drag — marks a
 * window invalidated, and an invalidated query is stale whatever this value says, so it is re-read at once
 * while it is active and on its next use while it is not. The query client itself is cleared when the view
 * unmounts (`teardownQueryClient`), so a later visit reads the windows again.
 */
const FRESH_FOR_THE_MOUNT = Number.POSITIVE_INFINITY;

/**
 * Whether a work package is a milestone, whose single `date` is both ends of its
 * event.
 *
 * The Angular code asked the schema cache (`schema.isMilestone`), which the React
 * layer cannot reach: it would cost one schema request per work package. The
 * attribute decides it instead — a milestone is the only work package the API
 * gives a `date`, and the Angular `eventDate()` already read that same attribute
 * once the schema had said so.
 */
export function isMilestoneWorkPackage(workPackage:WorkPackageLike):boolean {
  return Boolean(workPackage.date);
}

/**
 * Whether a work package is a parent, read from the `children` relation the document
 * carries.
 *
 * The API publishes no leaf flag: the representer emits `children` for the work packages
 * that have visible children and omits it for the rest, so the relation's presence is the
 * only statement of leaf-ness a document makes. A parent derives its own dates from its
 * children, which is why it must not be dragged or resized on the calendar.
 */
function hasChildren(workPackage:WorkPackageLike):boolean {
  const children = workPackage._links?.children;

  return Array.isArray(children) && children.length > 0;
}

/**
 * Whether a drag or a resize may change this work package's dates, which is the port of
 * `OpWorkPackagesCalendarService#dateEditable`.
 *
 * The predicate is `(isLeaf || scheduleManually)`: a work package that owns its own dates
 * may be moved, while a parent derives them from its children and is moved through those
 * instead — unless it schedules its own dates despite having children. Leaf-ness is read
 * from the document, never from a member the API does not publish.
 *
 * The Angular code asked the schema whether `startDate` and `dueDate` were writable. That
 * per-attribute decision is not reachable from a document either, so the presence of an
 * `update` link stands in for it: the API publishes that relation exactly when the user may
 * change the work package, which is the case the calendar's "without permission to edit"
 * spec pins down. The trade-off is that a schema which refuses only one of the two
 * attributes is not detected until the form endpoint answers — that endpoint still
 * validates every change before the patch, so the write is refused and rolled back rather
 * than lost.
 */
export function workPackageDateEditable(workPackage:WorkPackageLike):boolean {
  const updateLink = workPackage._links?.update ?? workPackage._links?.updateImmediately;

  return Boolean(updateLink) && (!hasChildren(workPackage) || workPackage.scheduleManually === true);
}

/**
 * Whether the length of the event may be changed, which a milestone's may not:
 * it carries one date, not an interval.
 */
export function workPackageDurationEditable(workPackage:WorkPackageLike):boolean {
  return workPackageDateEditable(workPackage) && !isMilestoneWorkPackage(workPackage);
}

/**
 * The calendar event of a work package — the port of `mapToCalendarEvents`.
 *
 * FullCalendar reads an event's `end` as exclusive, so a work package due on the
 * 12th ends on the 13th and covers the 12th alone. A work package with only one of
 * the two dates is still drawn, from whichever date it has; one with neither has no
 * day to occupy and is handed over without a start, which FullCalendar drops.
 *
 * The title is the raw subject. It is a plain string and FullCalendar renders it as
 * text, so a subject containing markup stays text.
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
 * The calendar event of a meeting — the port of `calendarMeetingsFunction`'s mapping.
 *
 * A meeting of another project is titled with its project, so two meetings with the
 * same name in different projects can be told apart on the calendar. The two times
 * travel through as the ISO 8601 strings the API serves, which is the same instant
 * the Angular code formatted from them. Neither end nor the length is editable: a
 * meeting is changed in its own form, not by dragging it here.
 */
export function mapMeetingToEvent(
  meeting:MeetingLike,
  currentProjectId?:number | string,
):CalendarEventInput {
  const projectName = meeting.project?.name;
  const sameProject = String(meeting.project?.id) === String(currentProjectId);
  // A document without a project name prefixes nothing rather than writing
  // "undefined: " in front of the title.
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

/** What {@link useWeekdays} reports. */
export interface WeekdaysResult {
  /** The configured weekdays, empty until the request has answered. */
  weekdays:WeekdayLike[];
  isLoading:boolean;
  error?:unknown;
}

/**
 * The configured working week, which the calendar shades its days by and the Team
 * Planner derives the days it hides from. One request for the life of the mount,
 * cached under the shared key so no second view asks for it again.
 */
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

/** What {@link useNonWorkingDays} reports. */
export interface NonWorkingDaysResult {
  /** The non-working days of the years the window touches, empty until loaded. */
  nonWorkingDays:NonWorkingDayLike[];
  isLoading:boolean;
  error?:unknown;
}

/**
 * The non-working days the window's years contain.
 *
 * The whole year is asked for, not the window: the Angular
 * `DayResourceService#requireNonWorkingYears$` requested `startOf('year')` to
 * `endOf('year')` so that paging through a month never refetches the year it is
 * already in, and the calendar shades and guards against that one list. Nothing is
 * requested until the calendar has reported a window.
 */
export function useNonWorkingDays(startDate?:Date, endDate?:Date):NonWorkingDaysResult {
  const range = nonWorkingYearRange(startDate, endDate);

  const query = useQuery({
    queryKey: nonWorkingDaysKey(range),
    enabled: range !== null,
    // The years of the window, kept for the life of the mount: paging from one month into the next asks for
    // the year it already holds, and the Angular day service asked for the whole year for that same reason.
    staleTime: FRESH_FOR_THE_MOUNT,
    queryFn: async ({ signal }):Promise<NonWorkingDayLike[]> => {
      // `enabled` keeps this unreachable without a range; the guard keeps the
      // function total rather than asserting a value its type does not carry.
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

/** The window the calendar reports, and the query the view renders it for. */
export interface CalendarEventsOptions {
  /**
   * The project the page shows, scoping both collections. Absent on a project-less
   * page, where the calendar lists the work packages and the meetings of every
   * project the user may see.
   *
   * The id, not the identifier: a meeting's own project is compared against this
   * value to decide whether its title needs the project's name in front of it.
   */
  projectId?:number | string;
  /**
   * The props the view resolved from its query. Absent while the page has none to hand over: a query that
   * is still loading and one the API refused both leave the calendar without settings.
   */
  queryProps?:QueryProps;
  /** The first day of FullCalendar's visible range. Nothing is fetched without it. */
  startDate?:Date;
  /** The day after the visible range's last day, as FullCalendar reports it. */
  endDate?:Date;
  /**
   * Whether the query the page shows could not be read.
   *
   * Neither collection is then requested and both sources are empty, so the calendar draws an empty frame.
   * A window of its own built in the place of the settings the failed read never produced would draw work
   * packages the query never selected, which is exactly the frame a query that could not be read must not
   * show (AAP 0.12.1). The frame itself keeps its grid, its non-working-day shading and its navigation: only
   * the two event sources go quiet. Defaults to `false`, and absent props are not this state: a page whose
   * URL carries no settings keeps the default window below.
   */
  loadFailed?:boolean;
  /**
   * Whether the calendar draws the meetings that fall into its window.
   *
   * The replaced component's `showMeetings` switch, and off by default exactly as that switch was
   * (`wp-calendar.component.ts:130`): the calendar page it hosted under `/calendars/:id` never set the input,
   * so on that page a meeting request was not made and no meeting was drawn — the empty list at
   * `:187-189` is the whole of what it drew. Only the grids calendar widget turned the switch on, and that
   * widget keeps the Angular calendar.
   *
   * A caller that sets it keeps the rest of the meeting behaviour — the mapping, the source id and the
   * project-prefixed title — exactly as this module and `./FullCalendarView` implement it, which is what
   * AAP 0.9.2 test 12 and the endpoint row 13 of 0.14.2 keep in the component's contract.
   */
  showMeetings?:boolean;
  /**
   * Whether the settings that decide which work packages belong in the window are still being read.
   *
   * A page that names a saved query has no settings to hand over until that query's document arrives, and a
   * window drawn before them is the default one: a request for a collection the query never selected, which
   * the settings then supersede over the whole window. Nothing is requested for the window while this is
   * true, so the first window request such a page makes is the one carrying the query's own settings. The
   * grid and its shading are drawn meanwhile, under the loading state the page already shows
   * (AAP 0.12.1), and a page that names no query is never in this state: it has no settings to wait for and
   * draws the default window at once, which is what `calendarPropsFor` builds for it.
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
  /**
   * Whether a day is not worked, read in the viewer's own time zone — the predicate the
   * background band shades by, because the band is what the user sees under the dates
   * they drag.
   */
  isNonWorkingDayLocal(date:Date):boolean;
  /** The "too many results" notice, present only while the whole query did not fit. */
  tooManyResultsText?:string;
  /** Reloads the two event collections. The weekdays and the days are left alone. */
  refetch():void;
}

/**
 * The calendar's events for the window FullCalendar reports.
 *
 * The work packages are fetched for the visible window, which is why nothing is
 * requested before the calendar has reported one; the meetings are fetched for that same
 * window only when the caller asks to see them, and nothing is requested for them otherwise.
 * The work package request keeps every filter the user set, leaves out the query's own
 * bookkeeping filter and replaces only `datesInterval`, so the calendar shows the same work
 * packages the list view of that query shows, limited to the days on screen and capped at the
 * one page the calendar draws.
 *
 * A failed request surfaces as `error` and leaves the other sources usable; the
 * caller reports it and renders an empty frame. Nothing is retried automatically —
 * an automatic retry of a write is not a thing these views do, and one policy for
 * both keeps them predictable.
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
    // Nothing is asked for while the settings that decide the collection are still being read: the window
    // drawn without them is the default one, which the settings would supersede as soon as they arrive.
    enabled: !loadFailed && !queryPropsPending && props !== null,
    // A window this mount has read stays fresh until something invalidates it, so switching to another
    // window and back costs no request; `refetch()` and the write path invalidate rather than wait for
    // staleness, and they still do (see `FRESH_FOR_THE_MOUNT`).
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

  /*
   * Meetings are drawn only for a host that asks for them, which is the replaced component's own
   * `showMeetings` switch rather than a rule of the calendar: `calendarMeetingsFunction` answered an empty
   * list without contacting the API while the switch was off, and the page that hosted it under
   * `/calendars/:id` never turned it on (`wp-calendar.component.ts:130,187-189`). So the switch is off
   * unless the caller sets it, and the calendar page sets nothing: on that page no meeting request is made
   * and no meeting event is drawn, which is what the replaced page did (AAP 0.4.1, 0.10.1#1).
   */
  const meetingsQuery = useQuery({
    queryKey: meetingsKey(meetingWindow),
    enabled: showMeetings && !loadFailed && meetingWindow !== null,
    // Kept for the life of the mount with the window it belongs to, so the switch between two windows of the
    // same query re-reads neither of them.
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

  // A failed query load draws nothing: the two sources are reported empty rather than left to the
  // documents a previous window may have left in the cache, and a truncation notice the request that
  // was never made cannot have produced is withdrawn with them.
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
 * Whether a date is not worked, with both the weekday and the day key read in the
 * viewer's own time zone.
 *
 * This is the predicate the background band shades by, and it is the local read on
 * purpose: the band marks the days the user sees under the dates they drag, and the
 * replaced band decided it locally — `moment(date).isoWeekday()` over the configured week
 * and `moment(date).format('YYYY-MM-DD')` over the fetched days. A `Date` at local
 * midnight therefore keys to the day the viewer's calendar shows, where the UTC read of
 * {@link isNonWorkingDayDate} keys it to the previous day east of Greenwich. That UTC read
 * is not replaced by this one — it is what the day-cell class names reproduce — and the
 * two agree except east of Greenwich, which is the case this predicate is for.
 *
 * Empty lists mean nothing is known yet and never throw, and a date that is not a real
 * date matches nothing.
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
 * Shade every non-working day of the calendar's visible range.
 *
 * Added when a drag or a resize starts and taken away when it stops, so the band
 * belongs to the gesture and never to the fetched events: it is added to the
 * calendar's own background source, and {@link removeBackgroundEvents} takes back
 * exactly that source. The range is the view's `activeStart`..`activeEnd`, which
 * includes the leading and trailing days of a month grid — the days the calendar
 * draws and the user can drop onto.
 *
 * Both the band's keys and its shading decision are read in the viewer's own time zone,
 * because that is what the replaced band did: `moment(...).format('YYYY-MM-DD')` wrote
 * each boundary and the weekday service plus the day-resource lookup decided each day,
 * all three local. So the predicate handed in is
 * {@link isNonWorkingDayLocalDate} rather than the UTC-keyed read: with
 * `toISOString()` or a UTC weekday, a local midnight would move to the previous day east
 * of Greenwich and the band would be laid on the wrong day. The day cells keep the UTC
 * read on purpose, since their class names reproduce `applyNonWorkingDay` as it is.
 */
export function addNonWorkingDayBackgroundEvents(
  calendar:Calendar,
  isNonWorkingDay:(date:Date) => boolean,
):void {
  const { view } = calendar;

  // FullCalendar reports no view before it has rendered, and a range that is not
  // there cannot be walked.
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
 * Take away every background event, leaving the work package and meeting events in
 * place.
 *
 * The source id is the only thing that tells the shading apart from an event the
 * user cares about, so it is the only thing filtered on.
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
 * The cache key of one window's work package request.
 *
 * The shared family key is extended rather than replaced: the extra segment keeps
 * the family's identity (so a sweep over `work-packages` still reaches this entry)
 * while separating two windows of the same query, which the family key alone would
 * not — paging the calendar to another month has to fetch that month, not read the
 * events of the previous one out of the cache. A disabled request keeps a stable
 * `null` in that position.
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

/**
 * The cache key of one window's meetings request.
 *
 * The shared key already carries the interval, so it is used as it is; an absent
 * window maps to empty bounds, which no real interval can equal.
 */
function meetingsKey(window:DateWindow | null):readonly string[] {
  return queryKeys.meetings({ from: window?.from ?? '', to: window?.to ?? '' });
}

/**
 * The cache key of one non-working-days request.
 *
 * The shared key names the family and nothing else, while the request covers the
 * years of the window it was made for: two mounts in different years must not read
 * each other's answer, so the years are appended to the family key.
 */
function nonWorkingDaysKey(range:YearRange | null):readonly (string | null)[] {
  return [...queryKeys.nonWorkingDays(), range?.from ?? null, range?.to ?? null];
}

/** Whether a cache key belongs to the family whose key segments are given. */
function isInFamily(queryKey:readonly unknown[], family:readonly unknown[]):boolean {
  return family.every((segment, index) => queryKey[index] === segment);
}

/** A half-open window of days, as FullCalendar reports one. */
interface DateWindow {
  /** The first visible day, `YYYY-MM-DD`. */
  from:string;
  /** The day after the last visible day, `YYYY-MM-DD`. */
  to:string;
}

/** A closed range of years, `YYYY-MM-DD` at both ends. */
interface YearRange {
  from:string;
  to:string;
}

/**
 * The window's two day keys, or `null` while the calendar has not reported one.
 *
 * A `Date` that is not a valid date is treated as no window: asking the API for the
 * days of an invalid date would send a filter neither side can read.
 */
function calendarWindow(startDate?:Date, endDate?:Date):DateWindow | null {
  const from = dayKeyOf(startDate);
  const to = dayKeyOf(endDate);

  return from === null || to === null ? null : { from, to };
}

/**
 * The props a window's work package request carries.
 *
 * The window is the one setting the calendar decides for itself, so an existing
 * `datesInterval` is replaced and every other filter the user set survives, with
 * pagination pinned to the first page of the largest collection the calendar draws. The one
 * filter the request itself leaves out is the query's bookkeeping, which the collection cannot
 * evaluate; `collectionQueryProps` removes it on the way into the address.
 * When the URL carried no props at all, the default set is the one the Angular
 * service built for that same case rather than an empty one: a request without the
 * default status filter would list a different set of work packages. An ordinary
 * saved calendar reaches this path, because the page has no settings of its own to
 * hand over until a filter is edited; only a query the page could not read is
 * emptied instead, by `loadFailed` above.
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
 * The `count` and `total` a collection document reports.
 *
 * `count` is what this answer holds, `total` what the query matched, and the pair
 * decides the "too many results" notice. A document that reports neither is read as
 * holding exactly the elements it embeds, so a missing total never claims results
 * were left out.
 */
function collectionCounts(payload:unknown, elements:number):{ count:number; total:number } {
  const counts = recordOf(payload);
  const count = numberOr(counts?.count, elements);

  return { count, total: numberOr(counts?.total, count) };
}

/**
 * How many results the calendar did not show, or `null` when it showed all of them.
 *
 * The condition is `count < total`, not "the page is full": a query that matched
 * exactly the cap has nothing left out and must not be reported as truncated.
 */
function tooManyResultsCount(collection:WorkPackageCollection | undefined):number | null {
  if (collection === undefined || collection.total <= collection.count) {
    return null;
  }

  return collection.total;
}

/**
 * The non-working days request's range: the first day of the window's first year to
 * the last day of its last year, which is what the Angular service asked for so a
 * month-to-month navigation stays inside one request.
 */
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

/**
 * A date attribute with its empty form read as absent.
 *
 * The API writes `null` for a date that is not set and never an empty string, but a
 * payload this module did not build could carry one; either way the work package has
 * no such date, and a `''` reaching FullCalendar would be parsed as a date.
 */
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

/**
 * A local `YYYY-MM-DD` day key.
 *
 * The local fields are deliberate: it is the day the user sees, and it is the form
 * `moment(...).format('YYYY-MM-DD')` produced at every call site this ports.
 */
function localDayKey(date:Date):string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${yearOf(date)}-${month}-${day}`;
}

/**
 * ISO weekday in the viewer's own time zone (1-7, Sunday as 7) — `moment(date).isoWeekday()`,
 * which is what the weekday service read when the band chose its days. `getDay()` counts from
 * Sunday as 0, the one difference between the two conventions.
 */
function localIsoWeekday(date:Date):number {
  const day = date.getDay();

  return day === 0 ? 7 : day;
}

function yearOf(date:Date):string {
  return String(date.getFullYear()).padStart(4, '0');
}

/**
 * The day after a `YYYY-MM-DD` key, which is the exclusive end FullCalendar wants
 * for a one-day event.
 *
 * It is the inverse of `datesFromCalendarEvent` in `./calendarOptions`, which turns
 * an exclusive end back into the last day an event covers; the two are not
 * interchangeable, and this is the direction the mapping needs. Both ends are read
 * and written in UTC, so the key does not move with the viewer's zone. A key that
 * cannot be parsed is handed back as it arrived rather than replaced by a date this
 * module invented.
 */
function dayAfter(dayKey:string):string {
  const date = new Date(`${dayKey.slice(0, 10)}T00:00:00Z`);

  if (Number.isNaN(date.getTime())) {
    return dayKey;
  }

  date.setUTCDate(date.getUTCDate() + 1);

  return date.toISOString().slice(0, 10);
}

/**
 * A new date moved by whole days.
 *
 * `setDate` keeps the local wall-clock time across a daylight-saving change, so
 * consecutive days stay exactly one calendar day apart.
 */
function addDays(date:Date, days:number):Date {
  const moved = new Date(date.getTime());
  moved.setDate(moved.getDate() + days);

  return moved;
}

/**
 * The id in a relation's href — the trailing path segment.
 *
 * A type's `…/types/3` answers `3`. An absent or empty href answers `undefined`, which
 * is what makes `eventClassName` fall back to the plain clickable class instead of
 * emitting a class ending in an underscore.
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

