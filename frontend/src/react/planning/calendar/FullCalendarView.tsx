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

import type {
  Calendar,
  CalendarApi,
  DateSelectArg,
  DatesSetArg,
  EventApi,
  EventClickArg,
  EventDropArg,
  EventMountArg,
  EventSourceInput,
} from '@fullcalendar/core';
import type {
  EventDragStartArg,
  EventDragStopArg,
  EventResizeDoneArg,
  EventResizeStartArg,
} from '@fullcalendar/interaction';
import FullCalendar from '@fullcalendar/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactElement } from 'react';

import { useToast } from '../components/Toast';
import { readCurrentUser } from '../context/currentUser';
import { readLocale } from '../context/locale';
import { useI18n } from '../i18n/useI18n';
import type { QueryProps } from '../query/useQueryProps';
import {
  documentNavigation, openMeetingDocument, openWorkPackageDocument, visitSplitCreate, visitSplitView,
} from '../query/useUrlState';
import type { DocumentNavigationPort } from '../query/useUrlState';
import { changeValuesOf, isCancellation, useWorkPackageDateChange } from '../work-packages/useWorkPackageDateChange';
import type { UseWorkPackageDateChangeResult } from '../work-packages/useWorkPackageDateChange';
import {
  BACKGROUND_EVENT_SOURCE,
  buildCalendarOptions,
  datesFromCalendarEvent,
  isDropRejectedOnNonWorkingDay,
} from './calendarOptions';
import {
  addNonWorkingDayBackgroundEvents,
  isMilestoneWorkPackage,
  removeBackgroundEvents,
  useCalendarEvents,
} from './useCalendarEvents';
import type { CalendarEventInput, CalendarEventProps, WorkPackageLike } from './useCalendarEvents';
import { useCalendarNavigation } from './useCalendarNavigation';
import { useSplitViewRefresh } from './useSplitViewRefresh';

/*
 * The calendar area of the calendar page: one FullCalendar instance over the work packages of the query
 * the page resolved from the URL, over the meetings of that window when a host asks to see them, and over
 * the shading of the days nobody works.
 *
 * This file is the wiring only. Every rule it applies — which options the calendar runs with,
 * which class marks a day nobody works, what a drag writes back — lives in `./calendarOptions`
 * and `./useCalendarEvents` beside it, where it is tested without a browser drag, and this
 * file carries the wrapper element the feature specs select on and the ten listeners
 * FullCalendar calls back into.
 *
 * It issues no request of its own: the events arrive from `useCalendarEvents` and the two
 * writes from `useWorkPackageDateChange`, both reaching the API through `../api/client`,
 * which reads the page's CSRF token on every call. Nothing is stored, nothing is logged, and
 * no message is composed from markup: a subject or a meeting title travels to FullCalendar as
 * a plain string and FullCalendar renders it as text.
 *
 * It expects an ancestor `QueryProvider` — the query client of this mount — a
 * `PageContextProvider` and a `ToastProvider`, all three supplied by the element host of
 * `op-react-calendar-view` around the view.
 */

/** The props the calendar area receives from the page chrome of the calendar view. */
export interface FullCalendarViewProps {
  /**
   * The project the page shows, as `meta[name="current_project"]` reports it.
   *
   * Absent on a page without a project, where the calendar lists the work packages and the
   * meetings of every project the user may see.
   */
  projectId?:number | string;

  /** The query settings the page resolved from `query_props`. */
  queryProps?:QueryProps;

  /**
   * Whether the query the page shows could not be read.
   *
   * The calendar then draws an empty frame: no work package and no meeting is requested, because the
   * settings that decide which of them belong on the grid are the ones that are missing. The grid, the
   * non-working-day shading and the navigation stay, so the area is a calendar with nothing on it rather
   * than a blank page (AAP 0.12.1).
   */
  loadFailed?:boolean;

  /**
   * Whether the calendar draws the meetings that fall into its window.
   *
   * Off unless a caller sets it, which is the replaced component's own `showMeetings` switch: the calendar
   * page never turned it on, so on `/calendars/:id` no meeting is requested and none is drawn, exactly as
   * the page the calendar replaces behaved (`wp-calendar.component.ts:130,187-189`). Only the grids calendar
   * widget hosted the same component with the switch on, and that widget keeps the Angular calendar, so the
   * page passes nothing here; the knob stays for a host that does draw them, and the meeting source, its
   * classes and its project-prefixed title stay in place for it (AAP 0.9.2 test 12, 0.14.2 row 13).
   */
  showMeetings?:boolean;

  /**
   * Whether the settings that decide which work packages belong on the grid are still being read.
   *
   * A page that names a saved query has none to hand over until that query's document arrives. The area then
   * draws the grid, its shading and its navigation, and requests no window: the window it would draw without
   * the settings is the default one, which they supersede the moment they arrive, so waiting keeps the first
   * request the page makes the one that carries them. A page that names no query is never in this state — it
   * has no settings to wait for.
   */
  queryPropsPending?:boolean;

  /**
   * Raised when the user right-clicks a work package event, carrying the document the event draws
   * and the browser event behind it.
   *
   * The menu itself is not built here: the page that owns the calendar area renders the one the
   * replaced Angular calendar opened, and this layer hands it everything that menu reads. The
   * browser's own menu is suppressed exactly when that menu is raised in its place, which is what
   * `WorkPackageViewContextMenu` did through its service; a right-click on the grid itself is not
   * raised at all, so the browser's own menu keeps working there.
   */
  onContextMenu?:(input:{ workPackage:WorkPackageLike; event:MouseEvent }) => void;

  /**
   * The port a meeting click and a whole work package page are opened through.
   *
   * Defaults to the production port, which assigns `window.location.href` as the Angular calendar
   * did. It is a prop only so a spec can inject a recording port: production passes nothing, and a
   * document load would take the browser away from the spec's page.
   */
  documentNavigation?:DocumentNavigationPort;
}

/** The window the calendar last reported, which is the range its events are fetched for. */
interface VisibleRange {
  /** The first day the view draws, including the leading days of a month grid. */
  start?:Date;

  /** The day after the last day the view draws, as FullCalendar reports it. */
  end?:Date;
}

/** One date change a gesture asked for, and what to undo when the API refuses it. */
interface DateChangeRequest {
  /** The work package the event draws. */
  workPackage:WorkPackageLike;

  /** The day the event starts on after the gesture. */
  startDate:string;

  /** The day the event ends on after the gesture, inclusive. */
  endDate:string;

  /** Whether the user moved the event, as opposed to changing one of its ends. */
  dragged:boolean;

  /** Puts the event back where it was. */
  revert:() => void;
}

/**
 * The values the write path accepts, taken from the hook that declares them so this module
 * never spells that contract out a second time.
 */
type DateChangeValues = Parameters<UseWorkPackageDateChangeResult['changeDates']>[0]['changes'];

/** The source id of the work package events, as the Angular calendar declared it. */
const WORK_PACKAGES_SOURCE_ID = 'work_packages';

/** The source id of the meeting events, which are drawn as blocks rather than as list entries. */
const MEETINGS_SOURCE_ID = 'meetings';

/** No window is known before the calendar has rendered, so nothing is fetched until then. */
const NO_RANGE:VisibleRange = {};

/**
 * The answer a source gives before the first request has returned.
 *
 * One empty array for every mount, so a source that has no events yet hands FullCalendar the same
 * value on every read instead of a new one.
 */
const NO_EVENTS:CalendarEventInput[] = [];

/**
 * The pause the replaced Angular calendar put between a container resize and its re-measure.
 *
 * `WpCalendarComponent` debounced the observer's `resize$` by 50 ms before calling `updateSize()`, so
 * a split-pane drag or a zen-mode transition re-measures once rather than once per frame.
 */
const RESIZE_DEBOUNCE_MS = 50;

/**
 * The calendar area: a FullCalendar month or week grid over the query's work packages and
 * meetings, draggable and resizable where the API lets the work package be changed.
 *
 * A re-render of the page above this component does not build a second calendar: the options
 * object is memoised against its real inputs, so FullCalendar receives the same option object
 * it already runs with and leaves the grid, its scroll position and an open drag untouched.
 */
export function FullCalendarView(props:FullCalendarViewProps):ReactElement {
  const {
    projectId, queryProps, loadFailed, showMeetings, queryPropsPending, onContextMenu,
  } = props;
  // The document-navigation seam: a spec injects its own recording port, production passes nothing
  // and gets the `window.location.href` assignment the Angular calendar performed.
  const documentNavigator = props.documentNavigation ?? documentNavigation;

  const navigation = useCalendarNavigation();
  const [visibleRange, setVisibleRange] = useState<VisibleRange>(NO_RANGE);
  // The failed load is the one state that empties the frame: the settings that decide which work packages
  // and meetings belong on the grid are the ones that were not read, so neither collection is requested and
  // the grid draws nothing (AAP 0.12.1). A page whose URL carries no settings is not that state — the
  // ordinary saved calendar has none to hand over, and it draws the window the replaced service built for
  // itself, which is why the fallback for absent props lives in `useCalendarEvents` rather than here.
  const nothingToDraw = loadFailed === true;
  const eventsState = useCalendarEvents({
    projectId,
    queryProps,
    startDate: visibleRange.start,
    endDate: visibleRange.end,
    loadFailed: nothingToDraw,
    // No window is requested while the page is still reading the settings that decide its collection, so the
    // first window request a saved calendar makes is the one carrying them.
    queryPropsPending,
    // The page passes nothing: a meeting is drawn only for a host that asks for one, as the replaced
    // component's `showMeetings` switch decided it.
    showMeetings,
  });
  // Declared before the write path below, which reports both of its outcomes through them: a
  // refusal has to reach the user as the message the API sent, and an accepted change as the
  // same success notice the Angular calendar showed.
  const toast = useToast();
  const { t, locale } = useI18n();
  const localeInfo = useMemo(() => readLocale(), []);
  // The user's own zone, read off the page head rather than fetched: see `pageTimeZone` below.
  const userTimeZone = useMemo(() => pageTimeZone(), []);
  // The write hook declares `changeDates` as a method of its result, and taking it out of the
  // result is what this view wants: the callable closes over the hook's own state and reads no
  // `this`. The rule is silenced at the two destructuring sites rather than the signatures of
  // two modules this file does not own being changed for it.
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const { changeDates } = useWorkPackageDateChange({
    projectId,
    onSuccess: () => toast.showSuccess(t('js.notice_successful_update')),
    onError: (_error, message) => toast.showError(message),
  });
  const calendarRef = useRef<FullCalendar>(null);

  /*
   * The box the calendar is drawn in, which the resize observer below watches, and the instance the
   * teardown destroys.
   *
   * The instance is held here rather than read off `calendarRef` when the view goes away: React
   * detaches a component ref in the mutation phase and runs the passive cleanups afterwards, so
   * `calendarRef.current` is already `null` by then, on a deleted tree as well as on an unmount.
   */
  const wrapperRef = useRef<HTMLDivElement>(null);
  const instanceRef = useRef<Calendar | null>(null);

  // What has already been reported, so a failure or a truncation notice is raised once per
  // value rather than once per render, and a toast the user dismissed is not put back.
  const reportedRef = useRef<{ error?:unknown; notice?:string }>({});

  const {
    events,
    weekdays,
    nonWorkingDays,
    // eslint-disable-next-line @typescript-eslint/unbound-method
    isNonWorkingDay,
    // eslint-disable-next-line @typescript-eslint/unbound-method
    isNonWorkingDayLocal,
    error: loadError,
    tooManyResultsText,
    // eslint-disable-next-line @typescript-eslint/unbound-method
    refetch: refetchEvents,
  } = eventsState;

  // The work packages the calendar draws can change without the calendar doing anything: a work
  // package is created from a dragged day range, or one is edited and closed, in the split pane
  // Rails renders beside it. Re-reading when that pane finishes loading is what makes the grid
  // agree with the server, which is the refresh the replaced Angular page performed on every
  // navigation.
  useSplitViewRefresh(refetchEvents);

  /** The calendar instance, or `null` before it has rendered. */
  const calendarApi = useCallback(():CalendarApi | null => calendarRef.current?.getApi() ?? null, []);

  /** Take the shading a drag laid down back off the calendar. */
  const clearBackgroundEvents = useCallback(():void => {
    const api = calendarApi();

    if (api !== null) {
      removeBackgroundEvents(asCalendar(api));
    }
  }, [calendarApi]);

  /**
   * Write one date change and put the event back when the API refuses it.
   *
   * The write hook validates through the work package form before it patches anything, restores
   * the cached document on failure and reports the message through `onError`, so all that is
   * left here is undoing the gesture on screen.
   */
  const submitDateChange = useCallback(async (input:DateChangeRequest):Promise<void> => {
    try {
      await changeDates({
        workPackageId: input.workPackage.id,
        changes: dateChangesFor(input.workPackage, input, input.dragged),
        // What the event was drawn at, so a failure reports the dates it is back at even though this
        // view holds no per-work-package cache entry.
        previous: changeValuesOf(input.workPackage),
        lockVersion: lockVersionOf(input.workPackage),
      });
    } catch (error) {
      // Nothing is shown here: the message belongs to the write hook, which already raised it. A write
      // the unmount cancelled is not a failure, so the gesture is left exactly where it is — there is
      // no view left to put it back for, and only a real failure calls `revert()`.
      if (!isCancellation(error)) {
        input.revert();
      }
    }
  }, [changeDates]);

  /**
   * Record the window the calendar reports and mirror it into `cdate` and `cview`.
   *
   * This is also what lets the first request happen: the events are fetched for a window, and
   * none exists until FullCalendar has reported one.
   */
  const handleDatesSet = useCallback((arg:DatesSetArg):void => {
    // The instance is reached while it is still rendered, which is the only moment it is reachable:
    // the view carries the very object `destroy()` belongs to.
    instanceRef.current ??= asCalendar(arg.view.calendar);

    const start = arg.view.activeStart;
    const end = arg.view.activeEnd;

    // The same window is reported again after an option change. Keeping the object already in
    // state then leaves the events hook with the range it has fetched instead of re-keying it.
    setVisibleRange((current) => (
      current.start?.getTime() === start.getTime() && current.end?.getTime() === end.getTime()
        ? current
        : { start, end }
    ));

    navigation.handleDatesSet(arg);
  }, [navigation]);

  /**
   * Tag a work package event with the id of the work package it draws, which is what the
   * wrapper's context menu reads back off the node the user right-clicked.
   *
   * The node carries that id as DOM text, whether the document holds it as the number the collection sends
   * or as the same id in text, so it is written in its string form rather than left to the attribute's own
   * conversion.
   *
   * A meeting's event is left alone: it carries its own id and opens its own page.
   */
  const handleEventDidMount = useCallback((arg:EventMountArg):void => {
    const workPackage = workPackageOf(arg.event);

    if (workPackage !== undefined) {
      arg.el.dataset.workPackageId = String(workPackage.id);
    }
  }, []);

  /**
   * Open the split create form for the days the user dragged across.
   *
   * Only the calendar page is a partitioned query space that can hold a split view; the
   * dashboard and My Page widgets share this area and create nothing.
   */
  const handleSelect = useCallback((arg:DateSelectArg):void => {
    if (!onCalendarPage()) {
      return;
    }

    const { startDate, endDate } = datesFromCalendarEvent(arg);
    // A range that starts or ends on a day nobody works would be refused when the work package
    // is saved, so the form is opened with the flag that lets it keep those dates.
    const spansNonWorkingDay = isNonWorkingDay(startDate) || isNonWorkingDay(endDate);

    visitSplitCreate({
      startDate,
      dueDate: endDate,
      ...(spansNonWorkingDay ? { ignoreNonWorkingDays: 'true' } : {}),
    });
  }, [isNonWorkingDay]);

  /**
   * Open the document behind a clicked event: the meeting's page, or the work package.
   *
   * Two of the three targets are whole-document loads, which is how the Angular calendar opened
   * them — `window.location.href = pathHelper.meetingPath(meeting.id)` and the work package path
   * with the work package's `displayId` outside the calendar page. Only the split view is a Turbo
   * visit into the right-hand frame, and it carries the semantic id: the origin resolved the numeric
   * id to `displayId ?? id` before writing the details path, so both branches now agree on it.
   */
  const handleEventClick = useCallback((arg:EventClickArg):void => {
    const { meeting, workPackage } = arg.event.extendedProps as CalendarEventProps;

    if (meeting !== undefined) {
      // A meeting belongs to no query space, so it opens as its own page, loaded as a whole document.
      openMeetingDocument(meeting.id, documentNavigator);
      return;
    }

    if (workPackage === undefined) {
      return;
    }

    if (onCalendarPage()) {
      // Rails renders the split view into the right-hand column; nothing is fetched here.
      visitSplitView(workPackage.displayId ?? workPackage.id);
      return;
    }

    // The dashboard and My Page widgets are no partitioned query space: the work package opens as
    // its own page, loaded as a whole document.
    openWorkPackageDocument(workPackage.displayId ?? workPackage.id, documentNavigator);
  }, [documentNavigator]);

  /** Write the dates a drag moved the event to, unless it landed on a day nobody works. */
  const handleEventDrop = useCallback((arg:EventDropArg):void => {
    const workPackage = workPackageOf(arg.event);

    if (workPackage === undefined) {
      return;
    }

    if (isDropRejectedOnNonWorkingDay({
      start: arg.event.startStr,
      ignoreNonWorkingDays: workPackage.ignoreNonWorkingDays,
      isNonWorkingDay,
    })) {
      toast.showError(t('js.team_planner.cannot_drag_to_non_working_day'));
      arg.revert();
      return;
    }

    const { startDate, endDate } = datesFromCalendarEvent(arg.event);

    void submitDateChange({
      workPackage, startDate, endDate, dragged: true, revert: () => arg.revert(),
    });
  }, [isNonWorkingDay, submitDateChange, t, toast]);

  /** Write the dates a resize produced, unless an end landed on a day nobody works. */
  const handleEventResize = useCallback((arg:EventResizeDoneArg):void => {
    const workPackage = workPackageOf(arg.event);

    if (workPackage === undefined) {
      return;
    }

    const { startDate, endDate } = datesFromCalendarEvent(arg.event);

    // A resize changes both ends, so both are checked: the one the user dragged and the one
    // that stayed where it was.
    if (isDropRejectedOnNonWorkingDay({
      start: arg.event.startStr,
      end: endDate,
      ignoreNonWorkingDays: workPackage.ignoreNonWorkingDays,
      isNonWorkingDay,
    })) {
      toast.showError(t('js.team_planner.cannot_drag_to_non_working_day'));
      arg.revert();
      return;
    }

    void submitDateChange({
      workPackage, startDate, endDate, dragged: false, revert: () => arg.revert(),
    });
  }, [isNonWorkingDay, submitDateChange, t, toast]);

  /**
   * Shade the non-working days of the visible range while a drag or a resize is under way, so
   * the user can see where the event may not be dropped.
   */
  const handleInteractionStart = useCallback((arg:EventDragStartArg | EventResizeStartArg):void => {
    const workPackage = workPackageOf(arg.event);
    const api = calendarApi();

    // A work package that may start or finish on a day nobody works has nothing to shade. The band
    // decides each day in the viewer's own time zone, as the replaced band did; the day-cell class
    // names keep the calendar's UTC read, so the two predicates are not interchangeable.
    if (workPackage?.ignoreNonWorkingDays !== true && api !== null) {
      addNonWorkingDayBackgroundEvents(asCalendar(api), isNonWorkingDayLocal);
    }
  }, [calendarApi, isNonWorkingDayLocal]);

  /**
   * Release the gesture's shading and the pointer-events FullCalendar set for the drag.
   *
   * Without the second half the calendar stays unclickable once the first drag has happened.
   */
  const handleEventDragStop = useCallback((arg:EventDragStopArg):void => {
    arg.el.style.removeProperty('pointer-events');
    clearBackgroundEvents();
  }, [clearBackgroundEvents]);

  /** Release the gesture's shading, which a resize has no pointer-events override to undo. */
  const handleEventResizeStop = useCallback(():void => {
    clearBackgroundEvents();
  }, [clearBackgroundEvents]);

  const workPackageEvents = useMemo<CalendarEventInput[]>(
    () => events.filter((event) => event.extendedProps.workPackage !== undefined),
    [events],
  );

  const meetingEvents = useMemo<CalendarEventInput[]>(
    () => events.filter((event) => event.extendedProps.meeting !== undefined),
    [events],
  );

  /**
   * Raise the work package document a right-click landed on, and leave every other right-click alone.
   *
   * The event node carries only the id it was mounted with, as DOM text, while the document behind the
   * event carries the id the API serves — a number, in the collection this view reads. The document is
   * looked up among the work package events, which is what the menu needs to name the work package it acts
   * on, and `workPackageWithId` reconciles the two id shapes.
   *
   * The browser's own menu gives way only when a menu is raised in its place: a caller that supplies no
   * handler, and a right-click on the grid itself, keep the menu the browser would show.
   */
  const handleContextMenu = useCallback((event:ReactMouseEvent<HTMLDivElement>):void => {
    const container = (event.target as HTMLElement | null)?.closest('.fc-event');
    const workPackageId = container instanceof HTMLElement ? container.dataset.workPackageId : undefined;

    if (workPackageId === undefined || workPackageId === '') {
      return;
    }

    const workPackage = workPackageWithId(workPackageEvents, workPackageId);

    if (workPackage === undefined || onContextMenu === undefined) {
      return;
    }

    event.preventDefault();
    onContextMenu({ workPackage, event: event.nativeEvent });
  }, [onContextMenu, workPackageEvents]);

  /*
   * The events the two sources answer with, as of the latest render.
   *
   * The sources read this rather than being handed their events. FullCalendar keeps a source for the
   * definition it was given, and a definition it did not have before replaces that source: it drops
   * the old one and adds the new one, which rebuilds every event it held. A gesture already begun on
   * one of those events is lost with them, which is what made a second drag made straight after a
   * change reach nothing at all.
   */
  const suppliedEvents = useRef<{ workPackages:CalendarEventInput[]; meetings:CalendarEventInput[] }>({
    workPackages: NO_EVENTS,
    meetings: NO_EVENTS,
  });

  /*
   * The three event sources, declared once and never redefined. The two beside the module's own
   * background source answer through a function, so a change is read into the calendar by asking
   * that source to re-read itself — the refresh the Angular calendar performed with
   * `refetchEvents()`, which leaves the calendar's other sources and a gesture in progress alone.
   */
  const eventSources = useMemo<EventSourceInput[]>(() => [
    {
      id: WORK_PACKAGES_SOURCE_ID,
      events: (_fetchInfo, successCallback) => { successCallback(suppliedEvents.current.workPackages); },
    },
    {
      id: MEETINGS_SOURCE_ID,
      eventDisplay: 'block',
      events: (_fetchInfo, successCallback) => { successCallback(suppliedEvents.current.meetings); },
    },
    BACKGROUND_EVENT_SOURCE,
  ], []);

  /*
   * Hand the sources the events this render produced and ask the calendar to re-read them. This is
   * the only path a change takes to the grid, so nothing else about the calendar is rebuilt with it.
   */
  useEffect(() => {
    suppliedEvents.current = { workPackages: workPackageEvents, meetings: meetingEvents };

    const api = calendarApi();
    api?.getEventSourceById(WORK_PACKAGES_SOURCE_ID)?.refetch();
    api?.getEventSourceById(MEETINGS_SOURCE_ID)?.refetch();
  }, [workPackageEvents, meetingEvents, calendarApi]);

  const options = useMemo(() => buildCalendarOptions({
    initialDate: navigation.initialDate,
    initialView: navigation.initialView,
    locale,
    firstDayOfWeek: localeInfo.firstDayOfWeek,
    // The page's own zone, left off entirely when the head names none so FullCalendar stays on
    // `local`, which is what the Angular calendar passed in that case.
    timeZone: userTimeZone,
    weekdays,
    nonWorkingDays,
    eventSources,
    handlers: {
      datesSet: handleDatesSet,
      select: handleSelect,
      eventDidMount: handleEventDidMount,
      eventDrop: handleEventDrop,
      eventResize: handleEventResize,
      eventDragStart: handleInteractionStart,
      eventDragStop: handleEventDragStop,
      eventResizeStart: handleInteractionStart,
      eventResizeStop: handleEventResizeStop,
      eventClick: handleEventClick,
    },
  }), [
    navigation.initialDate,
    navigation.initialView,
    locale,
    localeInfo.firstDayOfWeek,
    userTimeZone,
    weekdays,
    nonWorkingDays,
    eventSources,
    handleDatesSet,
    handleSelect,
    handleEventDidMount,
    handleEventDrop,
    handleEventResize,
    handleInteractionStart,
    handleEventDragStop,
    handleEventResizeStop,
    handleEventClick,
  ]);

  /*
   * Follow a window the browser's history restored.
   *
   * `cdate` and `cview` are re-read on `popstate`, and the grid moves to the window that read
   * produced: back and forward then show the days the URL names instead of the month the calendar
   * happened to be on. A window the calendar already shows is left alone, so a `popstate` that
   * restores the current one costs nothing. The events follow from the `datesSet` that the move
   * fires, which is the same path a click on the header toolbar takes.
   */
  useEffect(() => {
    const restored = navigation.restored;
    const api = calendarApi();

    if (restored === undefined || api === null) {
      return;
    }

    if (restored.view !== undefined && api.view.type !== restored.view) {
      // One call moves both: `changeView` takes the date the view should open on.
      api.changeView(restored.view, restored.date);
      return;
    }

    if (restored.date !== undefined) {
      api.gotoDate(restored.date);
    }
  }, [calendarApi, navigation.restored]);

  /*
   * A failed request is reported and the calendar stays: the grid, its shading, its navigation
   * and the toolbar above it remain usable, and an empty query renders a real empty grid rather
   * than a blank area or a skeleton nobody removes.
   *
   * The toast is the user's report and the console error is the diagnostic a failed or malformed
   * response leaves behind; both are raised once per failure, under the same reference. The sentence
   * is this view's own and only the failure follows it, so no request address, token or response body
   * reaches the log.
   */
  useEffect(() => {
    if (loadError === undefined || reportedRef.current.error === loadError) {
      return;
    }

    reportedRef.current.error = loadError;
    console.error('The calendar could not load its events', loadError);
    toast.showApiError(loadError, t('js.error.internal'));
  }, [loadError, t, toast]);

  /*
   * The truncation notice is raised once per message, on the notice channel: the Angular calendar
   * sent it through the toaster's `addNotice`, which renders the `-info` toast rather than an error.
   */
  useEffect(() => {
    if (tooManyResultsText === undefined) {
      reportedRef.current.notice = undefined;
      return;
    }

    if (reportedRef.current.notice === tooManyResultsText) {
      return;
    }

    reportedRef.current.notice = tooManyResultsText;
    toast.showNotice(tooManyResultsText);
  }, [tooManyResultsText, toast]);

  /*
   * Re-measure the grid when the box it is drawn in changes size, which is what the replaced Angular
   * calendar did: `OpCalendarService#resizeObserver` fed `resize$` and `WpCalendarComponent` debounced
   * it by 50 ms into `this.ucCalendar.getApi().updateSize()`. FullCalendar 6 re-measures on a window
   * resize only, so without this, opening or closing the split pane beside the calendar or toggling zen
   * mode would leave the grid at its previous measurement.
   *
   * The observer and the timer it schedules are created and released by this one effect, so nothing
   * outlives the mount that watched the box.
   */
  useEffect(() => {
    const wrapper = wrapperRef.current;

    // A document without the observer keeps the measurement the calendar made when it rendered.
    if (wrapper === null || typeof ResizeObserver === 'undefined') {
      return undefined;
    }

    let timer:number | undefined;
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = undefined;
        calendarApi()?.updateSize();
      }, RESIZE_DEBOUNCE_MS);
    });

    observer.observe(wrapper);

    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [calendarApi]);

  /*
   * Tear the calendar down with the view, so no `.fc-` node outlives the mount. The instance is the one
   * `handleDatesSet` took while the calendar was rendered, because the ref it is normally reached
   * through is already detached here. The library's own React wrapper destroys the instance it built on
   * unmount as well, and `destroy()` on an instance that no longer renders is a no-op, so the second
   * call is harmless.
   */
  useEffect(() => {
    return () => {
      instanceRef.current?.destroy();
    };
  }, []);

  return (
    <div
      ref={wrapperRef}
      className="op-wp-calendar"
      data-test-selector="op-wp-calendar"
      data-indicator-name="table"
      onContextMenu={handleContextMenu}
    >
      <FullCalendar ref={calendarRef} {...options} />
    </div>
  );
}

/**
 * The work package an event draws, or `undefined` for a meeting.
 *
 * `useCalendarEvents` puts the document behind each event on `extendedProps`, which FullCalendar
 * types as an open dictionary; the calendar's own shape is asserted once here rather than in
 * every handler that needs the document.
 */
function workPackageOf(event:EventApi):WorkPackageLike | undefined {
  return (event.extendedProps as CalendarEventProps).workPackage;
}

/**
 * The work package document one event draws, found among the work package events by its id.
 *
 * A right-click arrives on the event's own node, which carries the id alone — as DOM text, because that is
 * what the attribute holds — while the event's document carries the id the API serves, a number in the
 * collection this view reads. The two are compared in their string form, the same reconciliation
 * `useCalendarEvents` makes for a meeting's project id, so an event whose payload id is `2` is still the
 * one the node tagged `2` names. An event that carries no work package stays out of the comparison rather
 * than matching through the text `String(undefined)` would produce; a meeting's event carries none, so it
 * never matches and never opens a work package menu.
 */
function workPackageWithId(
  events:CalendarEventInput[],
  workPackageId:string,
):WorkPackageLike | undefined {
  const match = events.find((event) => {
    const id = event.extendedProps.workPackage?.id;

    return id !== undefined && String(id) === workPackageId;
  });

  return match?.extendedProps.workPackage;
}

/**
 * The user's own time zone, as the page's head names it, or `undefined` when it names none.
 *
 * `meta[name="current_user"]`'s `data-time-zone` is `User.current.time_zone.tzinfo.name`, which is
 * `UserPreference#time_zone` resolved — the preference, else `Setting.user_default_timezone`, else
 * `Etc/UTC`. The Angular calendar passed that same IANA name, which it took from
 * `configuration.userPreferences.timeZone` in a request of its own; the meta tag carries it with no
 * request at all, and the application configuration resource is not an address this front end calls.
 *
 * Named for what it decides rather than for the reader it wraps, because the grid cannot show which
 * of the two values it holds: `@fullcalendar/core` formats a named zone it has no implementation for
 * exactly as it formats `local`, and neither this build nor the Angular one registers one.
 */
export function pageTimeZone():string | undefined {
  const { timeZone } = readCurrentUser();

  return timeZone.length > 0 ? timeZone : undefined;
}

/**
 * Whether the page this view lives on is the calendar page, which is the only page whose query
 * space holds a split view. The dashboard and My Page widgets render this same area.
 */
function onCalendarPage():boolean {
  return window.location.pathname.includes('/calendars/');
}

/**
 * The version the change is based on, read off the work package document.
 *
 * The work package collection sends it with every element, and the API refuses a change that does
 * not name the version it was made against. The write hook forwards whatever it is handed and
 * falls back to the cache only for a document it holds, which these views never populate.
 */
function lockVersionOf(workPackage:WorkPackageLike):unknown {
  return (workPackage as { lockVersion?:unknown }).lockVersion;
}

/**
 * The calendar instance as the background-event helpers beside this view declare it.
 *
 * `@fullcalendar/react` hands its instance back as the public `CalendarApi`, while those helpers
 * take the `Calendar` the library declares for the object it builds; at runtime it is that very
 * instance. The narrowing is recorded here once rather than at each call site.
 */
function asCalendar(api:CalendarApi):Calendar {
  return api as Calendar;
}

/**
 * The values a gesture writes, ported from `OpWorkPackagesCalendarService#updateDates`.
 *
 * A resize sets both ends: the user dragged one of them. A drag keeps the length the work package
 * has, so it sends the duration together with the start date the event was dropped on — or the due
 * date alone for a work package without a start date, which is the only way to keep the one date
 * such a document carries the one the user moved. A milestone carries a single date and is always
 * written as the pair.
 *
 * The dates arrive as `YYYY-MM-DD` days already reduced from FullCalendar's exclusive end, so
 * nothing is recomputed here that the caller has settled.
 */
export function dateChangesFor(
  workPackage:WorkPackageLike,
  dates:{ startDate:string; endDate:string },
  dragged:boolean,
):DateChangeValues {
  if (!dragged || isMilestoneWorkPackage(workPackage)) {
    return { startDate: dates.startDate, dueDate: dates.endDate };
  }

  const changes:DateChangeValues = {};

  if (workPackage.duration) {
    changes.duration = workPackage.duration;
  }

  if (workPackage.startDate) {
    changes.startDate = dates.startDate;
  } else {
    changes.dueDate = dates.endDate;
  }

  return changes;
}
