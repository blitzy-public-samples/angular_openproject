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
 * The calendar area of the calendar page: one FullCalendar instance over the query's work packages, over the
 * meetings of its window when a host asks to see them, and over the shading of the days nobody works. Every
 * rule it applies lives in `./calendarOptions` and `./useCalendarEvents`; this file is the wiring, the
 * `op-wp-calendar` wrapper the feature specs select on and the listeners FullCalendar calls back into. It
 * issues no request of its own, the events arriving from `useCalendarEvents` and the two writes from
 * `useWorkPackageDateChange` through `../api/client`, and it renders every subject and meeting title as plain
 * text. It expects an ancestor `QueryProvider`, `PageContextProvider` and `ToastProvider`, supplied by the host
 * of `op-react-calendar-view`.
 */

/** The props the calendar area receives from the page chrome of the calendar view. */
export interface FullCalendarViewProps {
  /** The project the page shows, as `meta[name="current_project"]` reports it; absent on a global page, where the work packages and meetings of every project the user may see are listed. */
  projectId?:number | string;

  /** The query settings the page resolved from `query_props`. */
  queryProps?:QueryProps;

  /**
   * Whether the query the page shows could not be read: the calendar then draws an empty frame, no work package and no meeting being requested, because the settings that decide which of them belong on the grid are the ones that are missing. The grid, the non-working-day shading and the navigation stay, so the area is a calendar with nothing on it rather than a blank page.
   */
  loadFailed?:boolean;

  /**
   * Whether the calendar draws the meetings that fall into its window.
   *
   * Off unless a caller sets it: the replaced component's `showMeetings` input defaulted to off and the calendar page never set it, so on `/calendars/:id` no meeting was requested and none was drawn. Only the grids calendar widget turned it on, and that widget keeps the Angular calendar, so the page passes nothing here; the knob, the meeting source, its classes and its project-prefixed title stay for a host that does draw them.
   */
  showMeetings?:boolean;

  /**
   * Whether the settings that decide which work packages belong on the grid are still being read: a saved query hands none over until its document arrives, and the window the area would request without them is the default one they supersede, so it draws its grid, its shading and its navigation and waits. A page naming no query is never in this state.
   */
  queryPropsPending?:boolean;

  /**
   * Raised when the user right-clicks a work package event, carrying the document the event draws and the browser event behind it. The menu itself is not built here: the page that owns the calendar area renders it and this layer hands it everything it reads. The browser's own menu is suppressed exactly when that menu is raised in its place, so a right-click on the grid itself keeps the menu the browser would show.
   */
  onContextMenu?:(input:{ workPackage:WorkPackageLike; event:MouseEvent }) => void;

  /** The port a meeting click and a whole work package page are opened through; a prop so a spec can inject a recording port in place of the production `window.location.href` assignment. */
  documentNavigation?:DocumentNavigationPort;
}

/** The window the calendar last reported, which is the range its events are fetched for. */
interface VisibleRange {
  /** The first day the view draws, including the leading days of a month grid. */
  start?:Date;

  /** The day after the last day drawn, as FullCalendar reports it. */
  end?:Date;
}

/** One date change a gesture asked for, and what to undo when the API refuses it. */
interface DateChangeRequest {
  workPackage:WorkPackageLike;

  startDate:string;

  endDate:string;

  /** Whether the user moved the event, as opposed to changing one of its ends. */
  dragged:boolean;

  revert:() => void;
}

/** The values the write path accepts, taken from the hook that declares them rather than spelled out a second time here. */
type DateChangeValues = Parameters<UseWorkPackageDateChangeResult['changeDates']>[0]['changes'];

/** The source id of the work package events, as the Angular calendar declared it. */
const WORK_PACKAGES_SOURCE_ID = 'work_packages';

/** The source id of the meeting events, which are drawn as blocks rather than as list entries. */
const MEETINGS_SOURCE_ID = 'meetings';

/** No window is known before the calendar has rendered, so nothing is fetched until then. */
const NO_RANGE:VisibleRange = {};

/** The answer a source gives before the first request has returned: one array for every mount, so a source with no events hands FullCalendar the same value on every read. */
const NO_EVENTS:CalendarEventInput[] = [];

/** The pause between a container resize and its re-measure, so a split-pane drag or a zen-mode transition re-measures once rather than once per frame. */
const RESIZE_DEBOUNCE_MS = 50;

/**
 * The calendar area: a FullCalendar month or week grid over the query's work packages and meetings, draggable and resizable where the API lets the work package be changed. A re-render of the page above does not build a second calendar: the options are memoised against their real inputs, so FullCalendar keeps its grid, its scroll position and an open drag.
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
  // The failed load is the one state that empties the frame: the settings that decide which work packages and meetings
  // belong on the grid are the ones that were not read. A page whose URL carries no settings is not that state —
  // it draws the window the replaced service built for itself, whose fallback for absent props lives in `useCalendarEvents`.
  const nothingToDraw = loadFailed === true;
  const eventsState = useCalendarEvents({
    projectId,
    queryProps,
    startDate: visibleRange.start,
    endDate: visibleRange.end,
    loadFailed: nothingToDraw,
    // No window is requested while the settings that decide the collection are still being read, so the input's own default window never becomes the first request of a saved calendar.
    queryPropsPending,
    // The page passes nothing: a meeting is drawn only for a host that asks for one.
    showMeetings,
  });
  // Declared before the write path below, which reports both of its outcomes through it.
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
   * The box the calendar is drawn in, which the resize observer below watches, and the instance the teardown destroys. The instance is held here rather than read off `calendarRef` when the view goes away: React detaches a component ref in the mutation phase and runs the passive cleanups afterwards, so `calendarRef.current` is already `null` by then, on a deleted tree as well as on an unmount.
   */
  const wrapperRef = useRef<HTMLDivElement>(null);
  const instanceRef = useRef<Calendar | null>(null);

  // What has already been reported, so a failure or a truncation notice is raised once per value rather than once per render, and a toast the user dismissed is not put back.
  const reportedRef = useRef<{ error?:unknown; notice?:string }>({});

  const {
    events,
    weekdays,
    nonWorkingDays,
    // These three suppressions share one reason: the events hook declares them as methods of its result, taking
    // them out of it is what this view wants, and each callable closes over the hook's own state and reads no `this`.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    isNonWorkingDay,
    // eslint-disable-next-line @typescript-eslint/unbound-method
    isNonWorkingDayLocal,
    error: loadError,
    tooManyResultsText,
    // eslint-disable-next-line @typescript-eslint/unbound-method
    refetch: refetchEvents,
  } = eventsState;

  // The work packages the calendar draws change without the calendar doing anything: a work package is created from a
  // dragged day range, or one is edited and closed, in the split pane Rails renders beside it — so re-reading when that
  // pane finishes loading is what makes the grid agree with the server.
  useSplitViewRefresh(refetchEvents);

  const calendarApi = useCallback(():CalendarApi | null => calendarRef.current?.getApi() ?? null, []);

  const clearBackgroundEvents = useCallback(():void => {
    const api = calendarApi();

    if (api !== null) {
      removeBackgroundEvents(asCalendar(api));
    }
  }, [calendarApi]);

  /**
   * Write one date change and put the event back when the API refuses it. The write hook validates through the work package form before it patches anything, restores the cached document on failure and reports the message through `onError`, so all that is left here is undoing the gesture on screen.
   */
  const submitDateChange = useCallback(async (input:DateChangeRequest):Promise<void> => {
    try {
      await changeDates({
        workPackageId: input.workPackage.id,
        changes: dateChangesFor(input.workPackage, input, input.dragged),
        // What the event was drawn at, so a failure reports the dates it is back at.
        previous: changeValuesOf(input.workPackage),
        lockVersion: lockVersionOf(input.workPackage),
      });
    } catch (error) {
      // Nothing is shown here: the message belongs to the write hook. A write the unmount cancelled is not a failure, so the gesture stays where it is and only a real failure calls `revert()`.
      if (!isCancellation(error)) {
        input.revert();
      }
    }
  }, [changeDates]);

  /**
   * Record the window the calendar reports and mirror it into `cdate` and `cview`. This is also what lets the first request happen: the events are fetched for a window, and none exists until FullCalendar has reported one.
   */
  const handleDatesSet = useCallback((arg:DatesSetArg):void => {
    // Reached while the calendar is still rendered, which is the only moment the instance is reachable.
    instanceRef.current ??= asCalendar(arg.view.calendar);

    const start = arg.view.activeStart;
    const end = arg.view.activeEnd;

    // The same window is reported again after an option change; keeping the object already in state leaves the events hook on the range it has fetched.
    setVisibleRange((current) => (
      current.start?.getTime() === start.getTime() && current.end?.getTime() === end.getTime()
        ? current
        : { start, end }
    ));

    navigation.handleDatesSet(arg);
  }, [navigation]);

  /**
   * Tag a work package event with the id of the work package it draws, which is what the wrapper's context menu reads back off the node the user right-clicked, in its string form because the node carries the id as DOM text whichever shape the collection sends. A meeting's event is left alone: it carries its own id and opens its own page.
   */
  const handleEventDidMount = useCallback((arg:EventMountArg):void => {
    const workPackage = workPackageOf(arg.event);

    if (workPackage !== undefined) {
      arg.el.dataset.workPackageId = String(workPackage.id);
    }
  }, []);

  /**
   * Open the split create form for the days the user dragged across. Only the calendar page is a partitioned query space that can hold a split view; the dashboard and My Page widgets share this area and create nothing.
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
   * Open the document behind a clicked event: the meeting's page, or the work package. Two of the three targets are whole-document loads; only the split view is a Turbo visit into the right-hand frame, and it carries the semantic id — the origin resolved the numeric id to `displayId ?? id` before writing the details path, so both branches write the same id into the details path.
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

    // The dashboard and My Page widgets are no partitioned query space: the work package opens as its own page.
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

    // A resize changes both ends, so both are checked: the one the user dragged and the one that stayed.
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
   * Shade the non-working days of the visible range while a drag or a resize is under way, so the user can see where the event may not be dropped.
   */
  const handleInteractionStart = useCallback((arg:EventDragStartArg | EventResizeStartArg):void => {
    const workPackage = workPackageOf(arg.event);
    const api = calendarApi();

    // A work package that may start or finish on a day nobody works has nothing to shade. The band decides each
    // day in the viewer's own time zone while the day-cell class names keep the calendar's UTC read, so the two
    // predicates are not interchangeable.
    if (workPackage?.ignoreNonWorkingDays !== true && api !== null) {
      addNonWorkingDayBackgroundEvents(asCalendar(api), isNonWorkingDayLocal);
    }
  }, [calendarApi, isNonWorkingDayLocal]);

  /**
   * Release the gesture's shading and the pointer-events FullCalendar set for the drag; without the second half the calendar stays unclickable once the first drag has happened.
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
   * Raise the work package document a right-click landed on, and leave every other right-click alone. The event node carries only the id it was mounted with, as DOM text, while the document behind the event carries the id the API serves; `workPackageWithId` reconciles the two. The browser's own menu gives way only when a menu is raised in its place.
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
   * The events the two sources answer with, as of the latest render. The sources read this rather than being handed their events: FullCalendar keeps a source for the definition it was given and replaces one whose definition changed, dropping every event it held — so a gesture already begun on one of those events is lost with them.
   */
  const suppliedEvents = useRef<{ workPackages:CalendarEventInput[]; meetings:CalendarEventInput[] }>({
    workPackages: NO_EVENTS,
    meetings: NO_EVENTS,
  });

  /*
   * The three event sources, declared once and never redefined. The two beside the module's own background source answer through a function, so a change is read into the calendar by asking that source to re-read itself, which leaves the calendar's other sources and a gesture in progress alone.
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

  // Hand the sources the events this render produced and ask the calendar to re-read them: the only path a change takes to the grid, so nothing else about the calendar is rebuilt with it.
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
    // The page's own zone, or left off entirely so FullCalendar stays on `local` when the head names none.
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
   * Follow a window the browser's history restored: `cdate` and `cview` are re-read on `popstate`, so back and forward show the days the URL names instead of the month the calendar happened to be on. A window the calendar already shows is left alone, and the events follow from the `datesSet` the move fires.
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
   * A failed request is reported and the calendar stays: the grid, its shading, its navigation and the toolbar above it remain usable, and an empty query renders a real empty grid rather than a blank area or a skeleton nobody removes. The toast is the user's report and the console error the diagnostic a failed or malformed response leaves behind; both are raised once per failure, under the same reference, and only the failure follows this view's own sentence, so no request address, token or response body reaches the log.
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
   * The truncation notice is raised once per message, on the notice channel, which renders the `-info` toast rather than an error.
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
   * Re-measure the grid when the box it is drawn in changes size: FullCalendar 6 re-measures on a window resize only, so without this, opening or closing the split pane beside the calendar or toggling zen mode would leave the grid at its previous measurement. The observer and the timer it schedules are created and released by this one effect, so nothing outlives the mount that watched the box.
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
   * Tear the calendar down with the view, so no `.fc-` node outlives the mount, through the instance `handleDatesSet` took while the calendar was rendered — the ref it is normally reached through is already detached here. The library's own React wrapper destroys the instance it built on unmount as well, and `destroy()` on an instance that no longer renders is a no-op.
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
 * The work package an event draws, or `undefined` for a meeting. `useCalendarEvents` puts the document behind each event on `extendedProps`, which FullCalendar types as an open dictionary; the calendar's own shape is asserted once here rather than in every handler that needs the document.
 */
function workPackageOf(event:EventApi):WorkPackageLike | undefined {
  return (event.extendedProps as CalendarEventProps).workPackage;
}

/**
 * The work package document one event draws, found among the work package events by its id. The node's id is the DOM text the attribute holds while the document's is the number the API serves, so the two are compared in their string form; an event carrying no work package never matches, so a meeting never opens a work package menu.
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
 * The user's own time zone, as the page's head names it, or `undefined` when it names none. `meta[name="current_user"]`'s `data-time-zone` is `UserPreference#time_zone` resolved — the preference, else `Setting.user_default_timezone`, else `Etc/UTC` — and it costs no request. Named for what it decides rather than for the reader it wraps, because the grid cannot show which of the two values it holds: `@fullcalendar/core` formats a named zone it has no implementation for exactly as it formats `local`.
 */
export function pageTimeZone():string | undefined {
  const { timeZone } = readCurrentUser();

  return timeZone.length > 0 ? timeZone : undefined;
}

/**
 * Whether the page this view lives on is the calendar page, the only page whose query space holds a split view; the dashboard and My Page widgets render this same area.
 */
function onCalendarPage():boolean {
  return window.location.pathname.includes('/calendars/');
}

/**
 * The version the change is based on, read off the work package document: the collection sends it with every element, and the API refuses a change that does not name the version it was made against. The write hook falls back to the cache only for a document these views never populate.
 */
function lockVersionOf(workPackage:WorkPackageLike):unknown {
  return (workPackage as { lockVersion?:unknown }).lockVersion;
}

/**
 * The calendar instance as the background-event helpers beside this view declare it: `@fullcalendar/react` hands its instance back as the public `CalendarApi`, while those helpers take the `Calendar` the library declares for the object it builds, which at runtime is that very instance.
 */
function asCalendar(api:CalendarApi):Calendar {
  return api as Calendar;
}

/**
 * The values a gesture writes, ported from `OpWorkPackagesCalendarService#updateDates`.
 *
 * A resize sets both ends: the user dragged one of them. A drag keeps the length the work package has, sending the duration with the start date the event was dropped on — or the due date alone for a work package without a start date. A milestone carries a single date and is always written as the pair. The dates arrive as `YYYY-MM-DD` days already reduced from FullCalendar's exclusive end, so nothing is recomputed here that the caller has settled.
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
