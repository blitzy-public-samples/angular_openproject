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

import { Calendar } from '@fullcalendar/core';
import type {
  DateSelectArg,
  DatesSetArg,
  EventApi,
  EventContentArg,
  EventDropArg,
  EventInput,
} from '@fullcalendar/core';
import type {
  EventDragStartArg,
  EventDragStopArg,
  EventReceiveArg,
  EventResizeDoneArg,
  EventResizeStartArg,
} from '@fullcalendar/interaction';
import type { ResourceInput, ResourceLabelContentArg } from '@fullcalendar/resource';
import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';

import { apiGet } from '../api/client';
import {
  nonWorkingDaysPath, statusesPath, weekDaysPath, workPackagesPath,
} from '../api/endpoints';
import { extractCollection, findLink } from '../api/hal';
import type { HalResourceShape } from '../api/hal';
import { isNonWorkingDayDate, nonWorkingDayClassNames } from '../calendar/calendarOptions';
import type { NonWorkingDayLike, WeekdayLike } from '../calendar/calendarOptions';
import { LoadingSkeleton } from '../components/LoadingSkeleton';
import { useToast } from '../components/Toast';
import { PageContextProvider, usePageContext } from '../context/pageContext';
import type { PageContext } from '../context/pageContext';
import { calendarDateOrUndefined, formatCalendarDate } from '../calendar/useCalendarNavigation';
import { FULL_CALENDAR_LOCALES } from '../i18n/fullCalendarLocales';
import { useI18n } from '../i18n/useI18n';
import { WorkPackageContextMenu } from './WorkPackageContextMenu';
import type { ContextMenuAnchor } from './WorkPackageContextMenu';
import {
  MAX_DISPLAYED, collectionQueryProps, defaultQueryProps, queryParamsFromProps, queryPropsChecksum,
  replaceDatesInterval,
} from '../query/useQueryProps';
import type { QueryProps } from '../query/useQueryProps';
import { readUrlState, setViewState, visitSplitCreate } from '../query/useUrlState';
import { useQuery } from '../state/QueryProvider';
import { queryKeys } from '../state/keys';
import { isUpdateConflict, showConflictFlash } from '../work-packages/conflictFlash';
import { changeValuesOf, isCancellation, useWorkPackageDateChange } from '../work-packages/useWorkPackageDateChange';
import type { WorkPackageChangeValues } from '../work-packages/useWorkPackageForm';
import { AddAssigneeButton, AssigneeAutocompleter, AssigneeRemoveButton } from './AddAssignee';
import type { PlannerPrincipal } from './AddAssignee';
import { buildPlannerDropValues } from './AddExistingPane';
import type { PlannerWorkPackage } from './AddExistingPane';
import { addBackgroundEvents, addUnassignableLaneBackgrounds, plannerBackgroundEventSource, removeBackgroundEvents, unassignableLanePrincipalHrefs } from './backgroundEvents';
import type { PlannerCalendarHandle } from './backgroundEvents';
import {
  PLANNER_SKELETON_SOURCE_ID, createSkeletonEvents, isSkeletonResourceId, skeletonResources,
} from './loadingSkeletonData';
import {
  createPlannerCalendarOptions, createPlannerViewOptions, toFullCalendarHiddenDays,
} from './plannerOptions';
import type { TeamPlannerViewKey } from './plannerOptions';
import { useAssignablePrincipals } from './useAssignablePrincipals';
import type { AssignablesAnswer } from './useAssignablePrincipals';
import { useTeamPlannerSelectDate } from './useTeamPlannerSelectDate';

/*
 * The Team Planner body: one FullCalendar resource timeline with a lane per assignee and an event per assigned work
 * package, the drag, resize and drop writes that move those events, and the frame around them — the wiring that
 * replaces `team-planner/planner/team-planner.component.{ts,html}`, with the option set, shading, skeleton data, lane
 * controls and drop payload in the modules beside it.
 *
 * DOM contract. The team planner's page object drives exactly these hooks, and the Rails feature specs may not be
 * edited, so they are as much the file's public surface as its exports:
 *
 *   [data-test-selector="op-team-planner--calendar-pane"] > full-calendar   the mounted timeline
 *   .op-team-planner--wp-loading-skeleton    present while loading, absent once the events render
 *   .fc-timeline-lane[data-resource-id="<principal href>"]                  one lane per assignee
 *   .fc-event, .fc-event-resizable, .fc-event-resizer-start|end              FullCalendar's own
 *   [data-qa-remove-assignee="<principal id>"]                              the lane's remove control
 *   [data-test-selector="op-wp-single-card--content-subject"],
 *   [data-test-selector="op-wp-single-card--details-button"]                the event's card
 *   [data-test-selector="op-team-planner-footer"],
 *   [data-test-selector="op-team-planner-dropzone"]                         the footer and dropzone
 *   .op-team-planner--no-data, [data-test-selector="op-team-planner--empty-state-button"]
 *
 * Writes. Every date change goes through `useWorkPackageDateChange`, which projects it through the work package's form
 * endpoint before patching anything and puts the document back if the API refuses it; a refused gesture is reverted on
 * screen while the API's message is shown, and nothing is retried.
 *
 * Reach. The only requests, all through `../api/client`, which reads the page's CSRF token per call: the query's work
 * packages, the configured working week, the non-working days of the visible window, and — through the write hook — the
 * work package's form and patch. No store, cookie or permission is read here: the assignees, the visible view and
 * whether the query may be written all arrive as props.
 *
 * Content safety. Subjects, ids and assignee names reach the DOM as text nodes or attribute values, never as markup.
 */

export interface PlannerProps {
  /** Not read here: the body draws from `queryProps` and from the work packages those settings select. */
  query:HalResourceShape | undefined;

  queryProps:QueryProps | undefined;

  projectId?:string;

  principals:PlannerPrincipal[];

  currentView:TeamPlannerViewKey;

  showAddAssigneeLane:boolean;

  isMobile?:boolean;

  onShowAddAssignee:() => void;

  onAddAssignee:(principal:PlannerPrincipal) => void;

  onRemoveAssignee:(href:string) => void;

  onOpenWorkPackage:(workPackageId:string, mode:'split' | 'full') => void;

  onRenderedWorkPackagesChange?:(workPackageIds:string[]) => void;
}

export interface PlannerCalendarWorkPackage extends PlannerWorkPackage {
  date?:string|null;
  type?:{ name?:string; href?:string }|null;
  ignoreNonWorkingDays?:boolean;
  isLeaf?:boolean;
  scheduleManually?:boolean;
  readOnly?:boolean;
  lockVersion?:unknown;
  _links?:{
    update?:unknown;
    updateImmediately?:unknown;
  };
}

export interface PlannerEventProps {
  workPackage?:PlannerCalendarWorkPackage;
}

export interface PlannerEventInput extends EventInput {
  extendedProps:PlannerEventProps;
}

export interface PlannerWorkPackagesOptions {
  queryProps?:QueryProps;

  projectId?:string;

  startDate?:Date;

  endDate?:Date;
}

export interface PlannerWorkPackagesResult {
  workPackages:PlannerCalendarWorkPackage[];

  isLoading:boolean;

  error?:unknown;

  tooManyResultsText?:string;
}

export const WORK_PACKAGES_SOURCE_ID = 'work_packages';

export const NEW_ASSIGNEE_LANE_ID = 'NEW';

/** The prefix FullCalendar's own drag engine gives a card dragged out of the add-existing pane. */
const EXTERNAL_EVENT_ID_PREFIX = 'external-';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

const DEFAULT_SKELETON_VIEW_BOX = '0 0 800 80';

/** The white of an event's body and frame: structural, not a theme value, because the card paints its own type colour. */
const EVENT_WHITE = '#FFFFFF';

const EMPTY_STATE_IMAGE = 'team-planner/empty-state.svg';

const LANE_CLASSES = 'tp-assignee';
const LANE_PRINCIPAL_CLASSES = 'tp-assignee--principal op-principal_wrapped';

/** The lane's placeholder box, sized by the layout sheet to the settled header's height, so a cell holds that height. */
const LANE_PLACEHOLDER_CLASSES = 'op-team-planner--assignee-loading-skeleton';

/** The card's classes. The id suffix is what the page object finds one card by. */
const CARD_CLASSES = 'op-wp-single-card';
const CARD_CONTENT_CLASSES = 'op-wp-single-card--content';
const CARD_HIGHLIGHT_CLASSES = 'op-wp-single-card--highlighting';
const CARD_CLOSED_CLASS = 'op-wp-single-card_closed';
const CARD_GHOSTED_CLASS = 'op-wp-single-card_ghosted';
const CARD_PROJECT_CLASSES = 'op-wp-single-card--content-project-name op-wp-single-card--content-project-name_hideable';
/** The card's id link class, which makes it a link the browser follows; the context menu lets the browser's one through. */
const CARD_STATE_LINK_CLASS = '__ui-state-link';
const CARD_ID_CLASSES = `${CARD_STATE_LINK_CLASS} op-wp-single-card--content-id`;
const CARD_SUBJECT_LINE_CLASSES = 'op-wp-single-card--content-subject-line';
const CARD_SUBJECT_CLASSES = 'op-wp-single-card--content-subject';
const CARD_ACTIONS_CLASSES = 'op-wp-single-card--card-actions';
const CARD_INLINE_BUTTONS_CLASSES = 'op-wp-single-card--inline-buttons hidden-for-mobile';
const CARD_DETAILS_CLASSES = 'spot-link op-wp-single-card--details-button op-wp-single-card--card-action';
const CARD_DETAILS_ICON_CLASSES = 'icon3 icon-info2';
/** The status pill's wrapper, drawn on every card: without the pill a card states its status only in its title attribute. */
const CARD_STATUS_BASELINE_CLASSES = 'op-wp-single-card--content-status-baseline';
const CARD_STATUS_CLASSES = 'op-wp-single-card--content-status op-wp-status-button op-wp-status-button_small';
const CARD_STATUS_BUTTON_CLASSES = 'op-wp-status-button--button button';
const CARD_STATUS_TEXT_CLASSES = 'op-wp-status-button--text button--text';
const CARD_STATUS_ICON_CLASSES = 'button--icon icon-small icon-pulldown';

const CARD_DETAILS_SELECTOR = 'op-wp-single-card--details-button';

const CARD_SUBJECT_SELECTOR = 'op-wp-single-card--content-subject';

const CARD_STATUS_SELECTOR = 'op-wp-status-button';

/** The work package whose split view the address holds open: read from the address, which is the only statement of it. */
export function selectedWorkPackageId(pathname:string = window.location.pathname):string|undefined {
  const match = /\/details\/([^/?#]+)/.exec(pathname);

  if (match === null) {
    return undefined;
  }

  const routingId = decodeURIComponent(match[1]);

  return routingId === 'new' ? undefined : routingId;
}

function isCardSelected(workPackage:{ id:string; displayId?:string }):boolean {
  const routingId = selectedWorkPackageId();

  return routingId !== undefined && (routingId === workPackage.id || routingId === workPackage.displayId);
}

function applyCardSelection(card:HTMLElement, workPackage:{ id:string; displayId?:string }):void {
  const selected = isCardSelected(workPackage);

  card.classList.toggle(`${CARD_CLASSES}_selected`, selected);

  if (selected) {
    card.dataset.qaSelected = 'true';
  } else {
    delete card.dataset.qaSelected;
  }
}
function applyCardClosed(card:HTMLElement, workPackageId:string, closedWorkPackageIds:ReadonlySet<string>):void {
  card.classList.toggle(CARD_CLOSED_CLASS, closedWorkPackageIds.has(workPackageId));
}

/** Ghost every card but the one dragged: toggled on the rendered cards, because a content rebuild drops a class set at build. */
function applyGhostedCards(calendar:Calendar|null, draggedWorkPackageId:string|undefined):void {
  calendar?.el
    .querySelectorAll<HTMLElement>(`.${CARD_CLASSES}[data-work-package-id]`)
    .forEach((card) => {
      const ghosted = draggedWorkPackageId !== undefined
        && card.dataset.workPackageId !== draggedWorkPackageId;

      card.classList.toggle(CARD_GHOSTED_CLASS, ghosted);
    });
}

function isStatusClosed(
  workPackage:PlannerCalendarWorkPackage,
  closedStatusIds:ReadonlySet<string>,
):boolean {
  const statusId = lastPathSegment(workPackage.status?.href);

  return statusId !== undefined && closedStatusIds.has(statusId);
}

const FOOTER_CLASSES = 'op-team-planner--footer';
const ADD_ASSIGNEE_ROW_CLASSES = 'op-team-planner--add-assignee';
const DROPZONE_CLASSES = 'op-team-planner--remove-dropzone';
const DROPZONE_ACTIVE_CLASS = 'op-team-planner--remove-dropzone_active';
const DROPZONE_FORBIDDEN_CLASS = 'op-team-planner--remove-dropzone_forbidden';
const DROPZONE_LABEL_CLASSES = 'op-team-planner--dropzone-label';
const EMPTY_STATE_CLASSES = 'op-team-planner--no-data';
const EMPTY_STATE_IMAGE_CLASSES = 'op-team-planner--empty-state-image';

const CALENDAR_HOST_CLASSES = 'op-team-planner--calendar fc-scroller';

/** The modifier the host carries while no lane is drawn: `_team_planner.sass` hides the scrollgrid's body and footer. */
const CALENDAR_EMPTY_CLASS = 'op-team-planner--calendar_empty';

/** The notice under the timeline, always rendered: it carries the truncation message when there is one. */
const CALENDAR_NOTIFICATION_CLASSES = 'op-wp-calendar--notification';

/** The timeline host's tag, which the page object waits for by that literal name; `createElement` for React's typings. */
const CALENDAR_HOST_TAG = 'full-calendar';

const WORK_WEEK_VIEW_TYPE = 'resourceTimelineWorkWeek';

const CALENDAR_PANE_CLASSES = 'op-team-planner--calendar-pane';
const CALENDAR_PANE_SELECTOR = 'op-team-planner--calendar-pane';

const NO_DATA_KEY = 'js.team_planner.no_data';
const DRAG_HERE_KEY = 'js.team_planner.drag_here_to_remove';
const CANNOT_DRAG_HERE_KEY = 'js.team_planner.cannot_drag_here';
const NON_WORKING_DAY_KEY = 'js.team_planner.cannot_drag_to_non_working_day';
const SUCCESS_KEY = 'js.notice_successful_update';
const DETAILS_KEY = 'js.button_open_details';
const EDIT_STATUS_KEY = 'js.label_edit_status';
const INTERNAL_ERROR_KEY = 'js.error.internal';
const STATUSES_FAILURE_KEY = 'js.hal.error.general';
const TOO_MANY_RESULTS_KEY = 'js.calendar.too_many';

function workPackageFullPath(id:string):string {
  return `${window.appBasePath ?? ''}/work_packages/${id}`;
}

function recordOf(value:unknown):Record<string, unknown>|undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function textOf(value:unknown):string|undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function idOf(value:unknown):string|undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }

  return textOf(value);
}

function linkedSummary(resource:unknown, rel:string):{ name?:string; href?:string }|undefined {
  const link = findLink(resource, rel);

  if (link === undefined) {
    return undefined;
  }

  const name = textOf(link.title);
  const href = textOf(link.href);

  return name === undefined && href === undefined ? undefined : { name, href };
}

function lastPathSegment(href:string|undefined):string|undefined {
  const segments = textOf(href)?.split('/').filter((segment) => segment !== '') ?? [];

  return segments.length === 0 ? undefined : segments[segments.length - 1];
}

export function isMilestoneWorkPackage(workPackage:PlannerCalendarWorkPackage):boolean {
  return textOf(workPackage.date) !== undefined;
}

/**
 * Whether the API lets this work package's dates be changed — the port of `OpWorkPackagesCalendarService#dateEditable`:
 * an update relation, a work package that schedules itself and a status that is not read-only stand in for the
 * per-attribute schema check the Angular service performed.
 */
export function workPackageDateEditable(workPackage:PlannerCalendarWorkPackage):boolean {
  const updatable = workPackage._links?.update ?? workPackage._links?.updateImmediately;
  const schedulesItself = workPackage.isLeaf === true || workPackage.scheduleManually === true;

  return workPackage.readOnly !== true && Boolean(updatable) && schedulesItself;
}

export function workPackageDurationEditable(workPackage:PlannerCalendarWorkPackage):boolean {
  return workPackageDateEditable(workPackage) && !isMilestoneWorkPackage(workPackage);
}

/** Whether the event may be dropped on another lane: the update relation alone decides, and a parent may still be handed on. */
export function workPackageResourceEditable(workPackage:PlannerCalendarWorkPackage):boolean {
  const updatable = workPackage._links?.update ?? workPackage._links?.updateImmediately;

  return workPackage.readOnly !== true && Boolean(updatable);
}

function assigneeHrefOf(workPackage:PlannerWorkPackage):string|undefined {
  const href = workPackage.assignee?.href;

  return textOf(href);
}

/** The calendar event of one assigned work package: `end` is exclusive, the id names the pair, the title is the raw subject. */
export function mapWorkPackageToEvent(workPackage:PlannerCalendarWorkPackage):PlannerEventInput|undefined {
  const assigneeHref = assigneeHrefOf(workPackage);

  if (assigneeHref === undefined) {
    return undefined;
  }

  const milestone = isMilestoneWorkPackage(workPackage);
  const start = milestone ? textOf(workPackage.date) : (textOf(workPackage.startDate) ?? textOf(workPackage.dueDate));
  const due = milestone ? textOf(workPackage.date) : (textOf(workPackage.dueDate) ?? textOf(workPackage.startDate));

  if (start === undefined || due === undefined) {
    return undefined;
  }

  const durationEditable = workPackageDurationEditable(workPackage);
  const resourceEditable = workPackageResourceEditable(workPackage);
  /* A work package whose duration may not change keeps the dates it has, as the replaced `eventConstraints` did. */
  const constraint = durationEditable || milestone
    ? undefined
    : { start, end: dayAfter(due) };

  return {
    id: `${workPackage.href}-${assigneeHref}`,
    resourceId: assigneeHref,
    title: workPackage.subject,
    start,
    end: dayAfter(due),
    allDay: true,
    editable: durationEditable || resourceEditable,
    durationEditable,
    resourceEditable,
    ...(constraint === undefined ? {} : { constraint }),
    backgroundColor: EVENT_WHITE,
    borderColor: EVENT_WHITE,
    extendedProps: { workPackage },
  };
}

/** The values a gesture asks the work package to take: `end` is exclusive, so the due date is the day before it. */
export function buildDateChangeValues(
  kind:'resize' | 'move' | 'receive',
  workPackage:PlannerCalendarWorkPackage,
  dates:{ start:string; end:string },
  assigneeHref?:string,
):WorkPackageChangeValues {
  const startDate = dates.start.slice(0, 10);
  const dueDate = shiftDayKey(dates.end, -1);

  if (kind === 'receive') {
    const drop = buildPlannerDropValues(workPackage, startDate, assigneeHref ?? assigneeHrefOf(workPackage) ?? '');
    const dropped:WorkPackageChangeValues = { startDate: drop.startDate, duration: drop.duration };

    if (drop.assignee.href !== '') {
      dropped.assignee = { href: drop.assignee.href };
    }

    return dropped;
  }

  const changes = kind === 'resize' || isMilestoneWorkPackage(workPackage)
    ? { startDate, dueDate }
    : movedValues(workPackage, startDate, dueDate);
  const assignee = assignmentFor(workPackage, assigneeHref);

  return assignee === undefined ? changes : { ...changes, assignee };
}

function movedValues(
  workPackage:PlannerCalendarWorkPackage,
  startDate:string,
  dueDate:string,
):WorkPackageChangeValues {
  const changes:WorkPackageChangeValues = {};

  if (textOf(workPackage.duration) !== undefined) {
    changes.duration = workPackage.duration;
  }

  if (textOf(workPackage.startDate) !== undefined) {
    changes.startDate = startDate;
  } else {
    changes.dueDate = dueDate;
  }

  return changes;
}

function assignmentFor(
  workPackage:PlannerCalendarWorkPackage,
  assigneeHref?:string,
):{ href:string }|undefined {
  const target = textOf(assigneeHref);

  if (target === undefined || target === assigneeHrefOf(workPackage)) {
    return undefined;
  }

  return { href: target };
}

export function readWorkPackages(collection:unknown):PlannerCalendarWorkPackage[] {
  return extractCollection<unknown>(collection).reduce<PlannerCalendarWorkPackage[]>((workPackages, element) => {
    const workPackage = readWorkPackage(element);

    if (workPackage !== undefined) {
      workPackages.push(workPackage);
    }

    return workPackages;
  }, []);
}

/** Whether the work package is a parent: the `children` relation states it, and a parent derives its dates from them. */
function hasChildren(element:unknown):boolean {
  const links = recordOf(recordOf(element)?._links);
  const children = links?.children;

  return Array.isArray(children) && children.length > 0;
}

function readWorkPackage(element:unknown):PlannerCalendarWorkPackage|undefined {
  const document = recordOf(element);

  if (document === undefined) {
    return undefined;
  }

  const id = idOf(document.id);
  const subject = textOf(document.subject);

  if (id === undefined || subject === undefined) {
    return undefined;
  }

  return {
    id,
    href: findLink(element, 'self')?.href ?? '',
    subject,
    displayId: textOf(document.displayId) ?? id,
    startDate: textOf(document.startDate) ?? null,
    dueDate: textOf(document.dueDate) ?? null,
    date: textOf(document.date) ?? null,
    duration: textOf(document.duration) ?? null,
    project: linkedSummary(element, 'project'),
    status: linkedSummary(element, 'status'),
    type: linkedSummary(element, 'type'),
    assignee: linkedSummary(element, 'assignee'),
    ignoreNonWorkingDays: document.ignoreNonWorkingDays === true,
    isLeaf: !hasChildren(element),
    scheduleManually: document.scheduleManually === true,
    readOnly: document.readonly === true,
    lockVersion: document.lockVersion,
    _links: {
      update: findLink(element, 'update'),
      updateImmediately: findLink(element, 'updateImmediately'),
    },
  };
}

/** The work package behind a card dropped out of the add-existing pane: the drag engine names the mirror `external-<id>`. */
function workPackageFromDroppedEvent(event:EventApi):PlannerCalendarWorkPackage|undefined {
  if (!event.id.startsWith(EXTERNAL_EVENT_ID_PREFIX)) {
    return undefined;
  }

  const id = event.id.slice(EXTERNAL_EVENT_ID_PREFIX.length);

  if (id === '') {
    return undefined;
  }

  // The drag carries the document the pane drew, whose version the API checks the change against.
  const { workPackage: dragged } = event.extendedProps as PlannerEventProps;

  if (dragged !== undefined && textOf(dragged.id) !== undefined) {
    return { ...dragged, duration: textOf(dragged.duration) ?? `P${droppedDayCount(event)}D` };
  }

  return {
    id,
    href: '',
    subject: event.title,
    displayId: id,
    startDate: null,
    dueDate: null,
    duration: `P${droppedDayCount(event)}D`,
  };
}

function droppedDayCount(event:EventApi):number {
  const { start, end } = event;

  if (start === null || end === null) {
    return 1;
  }

  const days = Math.round((end.getTime() - start.getTime()) / MS_PER_DAY);

  return days > 0 ? days : 1;
}

/** Whether a gesture would land on a day nobody works: `end` is the event's inclusive last day. */
function landsOnNonWorkingDay(
  workPackage:PlannerCalendarWorkPackage,
  dates:{ start:string; end?:string },
  isNonWorkingDay:(date:Date|string) => boolean,
):boolean {
  if (workPackage.ignoreNonWorkingDays === true) {
    return false;
  }

  if (isNonWorkingDay(dates.start)) {
    return true;
  }

  return dates.end !== undefined && isNonWorkingDay(dates.end);
}

function imagePath(image:string):string {
  return `${globalThis.publicAssetPath}assets/images/${image}`;
}

function isClickedWithModifier(event:MouseEvent):boolean {
  return event.ctrlKey || event.shiftKey || event.metaKey || event.button === 1;
}

function splitViewOpen():boolean {
  return window.location.pathname.includes('/details/');
}

function localDayKey(date:Date):string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${String(date.getFullYear()).padStart(4, '0')}-${month}-${day}`;
}

/** A `YYYY-MM-DD` key moved by whole days in UTC, so the key does not move with the viewer's zone. */
function shiftDayKey(dayKey:string, days:number):string {
  const date = new Date(`${dayKey.slice(0, 10)}T00:00:00Z`);

  if (Number.isNaN(date.getTime())) {
    return dayKey;
  }

  date.setUTCDate(date.getUTCDate() + days);

  return date.toISOString().slice(0, 10);
}

function dayAfter(dayKey:string):string {
  return shiftDayKey(dayKey, 1);
}

// Empty lists with one identity each, so a mount that has loaded nothing hands its consumers the same array.
const NO_WEEKDAYS:WeekdayLike[] = [];
const NO_NON_WORKING_DAYS:NonWorkingDayLike[] = [];
const NO_WORK_PACKAGES:PlannerCalendarWorkPackage[] = [];
const NO_CLOSED_STATUSES:ReadonlySet<string> = new Set();
const EMPTY_WORK_PACKAGE_COLLECTION:PlannerWorkPackageCollection = {
  workPackages: NO_WORK_PACKAGES, count: 0, total: 0,
};

export interface PlannerWeekdaysResult {
  weekdays:WeekdayLike[];
  isLoading:boolean;
  error?:unknown;
}

export function usePlannerWeekdays():PlannerWeekdaysResult {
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

export interface PlannerStatusesResult {
  closedStatusIds:ReadonlySet<string>;
  isLoading:boolean;
  error?:unknown;
}

export function usePlannerStatuses():PlannerStatusesResult {
  const query = useQuery({
    queryKey: queryKeys.statuses(),
    queryFn: async ({ signal }):Promise<ReadonlySet<string>> => (
      readClosedStatusIds(await apiGet<unknown>(statusesPath(), { signal }))
    ),
  });

  return {
    closedStatusIds: query.data ?? NO_CLOSED_STATUSES,
    isLoading: query.isLoading,
    error: query.error ?? undefined,
  };
}

export function readClosedStatusIds(collection:unknown):Set<string> {
  return extractCollection<unknown>(collection).reduce<Set<string>>((closed, element) => {
    if (recordOf(element)?.isClosed !== true) {
      return closed;
    }

    const id = idOf(recordOf(element)?.id);
    const hrefId = lastPathSegment(textOf(findLink(element, 'self')?.href));

    if (id !== undefined) {
      closed.add(id);
    }

    if (hrefId !== undefined) {
      closed.add(hrefId);
    }

    return closed;
  }, new Set<string>());
}

export interface PlannerNonWorkingDaysResult {
  nonWorkingDays:NonWorkingDayLike[];
  isLoading:boolean;
  error?:unknown;
}

/** The non-working days of the years the window touches: the whole year, as the Angular day service asked. */
export function usePlannerNonWorkingDays(startDate?:Date, endDate?:Date):PlannerNonWorkingDaysResult {
  const range = nonWorkingYearRange(startDate, endDate);

  const query = useQuery({
    queryKey: [...queryKeys.nonWorkingDays(), range?.from ?? null, range?.to ?? null],
    enabled: range !== null,
    queryFn: async ({ signal }):Promise<NonWorkingDayLike[]> => {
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

/** The work packages of the window: every filter kept, only `datesInterval` replaced, capped at the one page drawn. */
export function useWorkPackagesForWindow(options:PlannerWorkPackagesOptions):PlannerWorkPackagesResult {
  const {
    queryProps, projectId, startDate, endDate,
  } = options;
  const { t } = useI18n();
  const visibleWindow = plannerWindow(startDate, endDate);
  const props = visibleWindow === null
    ? null
    : queryProps === undefined
      ? defaultQueryProps(visibleWindow.from, visibleWindow.to)
      : replaceDatesInterval(queryProps, visibleWindow.from, visibleWindow.to);

  const query = useQuery<PlannerWorkPackageCollection>({
    queryKey: [
      ...queryKeys.workPackages({
        projectId: projectId ?? null,
        pageSize: MAX_DISPLAYED,
      }),
      props === null ? null : queryPropsChecksum(props),
    ],
    enabled: props !== null,
    /* The answer already drawn is kept while the next window is on its way: a lane that emptied and filled again
     * would flash nothing, and the page object would read a grid with no events in it. */
    placeholderData: (previous:PlannerWorkPackageCollection|undefined) => previous,
    queryFn: async ({ signal }):Promise<PlannerWorkPackageCollection> => {
      if (props === null) {
        return EMPTY_WORK_PACKAGE_COLLECTION;
      }

      const payload = await apiGet<unknown>(
        // The query's own bookkeeping filter is left out of the collection request, as the calendar leaves it out: the
        // API evaluates `manualSort` against that query's ordered work packages, which a plain collection request
        // carries no context for, so the whole window would answer `total: 0`.
        workPackagesPath(queryParamsFromProps(collectionQueryProps(props)), projectId ?? null),
        { signal },
      );
      const workPackages = readWorkPackages(payload);

      return { workPackages, ...collectionCounts(payload, workPackages.length) };
    },
  });

  const hiddenCount = hiddenResultCount(query.data);

  return {
    workPackages: query.data?.workPackages ?? NO_WORK_PACKAGES,
    isLoading: query.isLoading,
    error: query.error ?? undefined,
    tooManyResultsText: hiddenCount === null
      ? undefined
      : t(TOO_MANY_RESULTS_KEY, { count: hiddenCount, max: MAX_DISPLAYED }),
  };
}

interface PlannerWorkPackageCollection {
  workPackages:PlannerCalendarWorkPackage[];
  count:number;
  total:number;
}

function collectionCounts(payload:unknown, elements:number):{ count:number; total:number } {
  const counts = recordOf(payload);
  const count = countOf(counts?.count) ?? elements;

  return { count, total: countOf(counts?.total) ?? count };
}

function countOf(value:unknown):number|undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** How many results the timeline did not draw: `count < total`, not "the page is full". */
function hiddenResultCount(collection:PlannerWorkPackageCollection|undefined):number|null {
  if (collection === undefined || collection.total <= collection.count) {
    return null;
  }

  return collection.total;
}

interface PlannerDayWindow {
  from:string;
  to:string;
}

interface PlannerYearRange {
  from:string;
  to:string;
}

function plannerWindow(startDate?:Date, endDate?:Date):PlannerDayWindow | null {
  const from = realDate(startDate);
  const to = realDate(endDate);

  if (from === null || to === null) {
    return null;
  }

  return { from: localDayKey(from), to: localDayKey(to) };
}

function nonWorkingYearRange(startDate?:Date, endDate?:Date):PlannerYearRange | null {
  const from = realDate(startDate);
  const to = realDate(endDate);

  if (from === null || to === null) {
    return null;
  }

  return {
    from: `${from.getFullYear()}-01-01`,
    to: `${to.getFullYear()}-12-31`,
  };
}

function realDate(date?:Date):Date | null {
  if (date === undefined || Number.isNaN(date.getTime())) {
    return null;
  }

  return date;
}

interface PrincipalLaneHeaderProps {
  principal:PlannerPrincipal;
  hideName:boolean;
  onRemove:(href:string) => void;
}

const PRINCIPAL_TAG = 'opce-principal';

/** The type a principal's address names, in the form the principal element reads: its collection segment decides it. */
function principalTypeOf(href:string):string|undefined {
  const segments = href.split('/').filter((segment) => segment !== '');

  switch (segments[segments.length - 2]) {
    case 'users':
      return 'User';
    case 'groups':
      return 'Group';
    case 'placeholder_users':
      return 'PlaceholderUser';
    default:
      return undefined;
  }
}

/** The inputs the principal element reads, serialised as JSON in `data-*`, which is also the element's React key. */
function principalElementProps(principal:PlannerPrincipal, hideName:boolean):{
  key:string;
  'data-principal':string;
  'data-hide-name':string;
} {
  const serialised = JSON.stringify({
    id: principal.id,
    name: principal.name,
    href: principal.href,
    type: principalTypeOf(principal.href),
  });

  return {
    key: `${serialised}|${String(hideName)}`,
    'data-principal': serialised,
    'data-hide-name': JSON.stringify(hideName),
  };
}

function PrincipalLaneHeader({ principal, hideName, onRemove }:PrincipalLaneHeaderProps):ReactElement {
  return (
    <div className={LANE_CLASSES}>
      {
        createElement(PRINCIPAL_TAG, {
          ...principalElementProps(principal, hideName),
          className: LANE_PRINCIPAL_CLASSES,
        })
      }
      <AssigneeRemoveButton principal={principal} onRemove={onRemove} />
    </div>
  );
}

interface CardActions {
  detailsLabel:string;
  editStatusLabel:string;
  open(workPackageId:string, mode:'split' | 'full'):void;
  openContextMenu(workPackage:PlannerCalendarWorkPackage, anchor:ContextMenuAnchor):void;
  closedWorkPackageIds:ReadonlySet<string>;
}

/** The band across the card's top: the highlighting stylesheets turn `__hl_background __hl_type_<id>` into the type colour. */
function createTypeHighlightNode(workPackage:PlannerCalendarWorkPackage):HTMLElement {
  const band = document.createElement('div');
  const typeId = lastPathSegment(workPackage.type?.href);

  band.className = typeId === undefined
    ? CARD_HIGHLIGHT_CLASSES
    : `${CARD_HIGHLIGHT_CLASSES} __hl_background __hl_type_${typeId}`;

  return band;
}

/**
 * The card's status pill, in the wrapper the replaced card always drew: the button carries `__hl_background
 * __hl_status_<id>`, which the highlighting stylesheets turn into the status colour, so a lane's New, In progress and
 * Scheduled cards are told apart without a tooltip.
 *
 * A press on the pill opens the work package's split view. The replaced pill opened the status editor where it stands,
 * which belongs to the work package's own editing surface; this view keeps no inline editor, so the pill asks for the
 * split view that carries the status field, the same request its details button makes. Stopping the press here keeps
 * one press from opening it twice.
 */
function createStatusPillNode(workPackage:PlannerCalendarWorkPackage, actions:CardActions):HTMLElement {
  const baseline = document.createElement('div');

  baseline.className = CARD_STATUS_BASELINE_CLASSES;

  const statusName = textOf(workPackage.status?.name);

  if (statusName === undefined) {
    return baseline;
  }

  const block = document.createElement('div');

  block.className = CARD_STATUS_CLASSES;
  block.dataset.testSelector = CARD_STATUS_SELECTOR;

  const statusId = lastPathSegment(workPackage.status?.href);
  const button = document.createElement('button');

  button.type = 'button';
  button.className = statusId === undefined
    ? CARD_STATUS_BUTTON_CLASSES
    : `${CARD_STATUS_BUTTON_CLASSES} __hl_background __hl_status_${statusId}`;
  button.title = statusName;
  button.setAttribute('aria-label', actions.editStatusLabel);
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    actions.open(workPackage.id, 'split');
  });

  const label = document.createElement('span');

  label.className = CARD_STATUS_TEXT_CLASSES;
  label.setAttribute('aria-hidden', 'true');
  label.textContent = statusName;

  const icon = document.createElement('span');

  icon.className = CARD_STATUS_ICON_CLASSES;
  icon.setAttribute('aria-hidden', 'true');

  button.append(label, icon);
  block.append(button);
  baseline.append(block);

  return baseline;
}

/** The nodes of one event's card: built node by node, every API value assigned as text, so nothing is parsed as markup. */
function createEventCardNodes(workPackage:PlannerCalendarWorkPackage, actions:CardActions):Node[] {
  const card = document.createElement('div');

  // The classes the replaced card carried: an inline card of this view lies horizontally in its lane, and `_draggable`
  // is deliberately absent, because the replaced planner never set `wp-single-card`'s one.
  card.className = [
    CARD_CLASSES,
    `${CARD_CLASSES}-${workPackage.id}`,
    `${CARD_CLASSES}_inline`,
    `${CARD_CLASSES}_horizontal`,
  ].join(' ');
  card.dataset.workPackageId = workPackage.id;
  card.dataset.testSelector = CARD_CLASSES;
  card.dataset.tourSelector = CARD_CLASSES;
  card.setAttribute('role', 'button');
  card.tabIndex = 0;
  card.title = `${workPackage.subject} (${workPackage.status?.name ?? ''})`;
  applyCardSelection(card, workPackage);
  applyCardClosed(card, workPackage.id, actions.closedWorkPackageIds);

  card.addEventListener('click', (event:MouseEvent) => {
    if (isClickedWithModifier(event)) {
      return;
    }

    if (splitViewOpen()) {
      actions.open(workPackage.id, 'split');
    }
  });
  card.addEventListener('dblclick', (event:MouseEvent) => {
    if (isClickedWithModifier(event)) {
      return;
    }

    actions.open(workPackage.id, 'full');
  });
  card.addEventListener('contextmenu', (event:MouseEvent) => {
    if (isClickedWithModifier(event)) {
      return;
    }

    // The id anchor is a link, and the replaced card kept the browser's own menu on hrefs.
    if (event.target instanceof Element && event.target.closest(`.${CARD_STATE_LINK_CLASS}`) !== null) {
      return;
    }

    event.preventDefault();
    actions.openContextMenu(workPackage, { x:event.clientX, y:event.clientY });
  });
  card.addEventListener('keydown', (event:KeyboardEvent) => {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return;
    }

    event.preventDefault();
    actions.open(workPackage.id, 'split');
  });

  const actionsRow = document.createElement('div');

  actionsRow.className = CARD_ACTIONS_CLASSES;

  const inlineButtons = document.createElement('div');

  inlineButtons.className = CARD_INLINE_BUTTONS_CLASSES;

  const detailsButton = document.createElement('button');

  detailsButton.type = 'button';
  detailsButton.className = CARD_DETAILS_CLASSES;
  detailsButton.dataset.testSelector = CARD_DETAILS_SELECTOR;
  detailsButton.title = actions.detailsLabel;
  detailsButton.addEventListener('click', (event) => {
    event.stopPropagation();
    actions.open(workPackage.id, 'split');
  });

  const detailsIcon = document.createElement('span');

  detailsIcon.className = CARD_DETAILS_ICON_CLASSES;
  detailsIcon.setAttribute('aria-hidden', 'true');
  detailsButton.append(detailsIcon);
  inlineButtons.append(detailsButton);
  actionsRow.append(inlineButtons);

  const content = document.createElement('div');

  content.className = CARD_CONTENT_CLASSES;

  const projectName = document.createElement('span');

  projectName.className = CARD_PROJECT_CLASSES;
  projectName.textContent = workPackage.project?.name ? `- ${workPackage.project.name}` : '';

  const idLink = document.createElement('a');

  idLink.className = CARD_ID_CLASSES;
  idLink.href = workPackageFullPath(workPackage.id);
  idLink.textContent = workPackage.displayId;

  const subjectLine = document.createElement('span');

  subjectLine.className = CARD_SUBJECT_LINE_CLASSES;

  const subject = document.createElement('span');

  subject.className = CARD_SUBJECT_CLASSES;
  subject.dataset.testSelector = CARD_SUBJECT_SELECTOR;
  subject.textContent = workPackage.subject;

  subjectLine.append(subject);
  content.append(createStatusPillNode(workPackage, actions), projectName, idLink, subjectLine);
  card.append(createTypeHighlightNode(workPackage), actionsRow, content);

  return [card];
}

function createEventMirrorNodes(title:string):Node[] {
  const card = document.createElement('div');

  card.className = CARD_CLASSES;

  const content = document.createElement('div');

  content.className = CARD_CONTENT_CLASSES;

  const subject = document.createElement('span');

  subject.className = CARD_SUBJECT_CLASSES;
  subject.textContent = title;
  content.append(subject);
  card.append(content);

  return [card];
}

/** The nodes of one skeleton event: the content-loader SVG the replaced placeholder drew, in the same percentages. */
export function createSkeletonEventNodes(viewBox:string|undefined):Node[] {
  const placeholder = document.createElement('div');

  placeholder.className = 'op-team-planner--wp-loading-skeleton';

  const box = document.createElement('div');

  box.className = 'op-wp-loading-skeleton';

  const frame = document.createElementNS(SVG_NAMESPACE, 'svg');

  frame.setAttribute('viewBox', viewBox ?? DEFAULT_SKELETON_VIEW_BOX);
  frame.setAttribute('preserveAspectRatio', 'none');
  frame.setAttribute('aria-hidden', 'true');
  frame.append(createSkeletonBar('20%', '0'), createSkeletonBar('100%', '40%'));
  box.append(frame);
  placeholder.append(box);

  return [placeholder];
}

function createSkeletonBar(width:string, y:string):SVGRectElement {
  const bar = document.createElementNS(SVG_NAMESPACE, 'rect');

  bar.setAttribute('x', '0');
  bar.setAttribute('y', y);
  bar.setAttribute('rx', '3');
  bar.setAttribute('ry', '3');
  bar.setAttribute('width', width);
  bar.setAttribute('height', '35%');

  return bar;
}

function nonWorkingWeekdays(weekdays:WeekdayLike[]):number[] {
  return weekdays.filter((weekday) => !weekday.working).map((weekday) => weekday.day);
}

function hiddenDaysForView(view:string, weekdays:WeekdayLike[]):number[] {
  return view === WORK_WEEK_VIEW_TYPE
    ? toFullCalendarHiddenDays(nonWorkingWeekdays(weekdays))
    : [];
}

function laneResources(principals:PlannerPrincipal[], showAddAssigneeLane:boolean):ResourceInput[] {
  const lanes:ResourceInput[] = principals.map((principal) => ({ id:principal.href, title:principal.name }));

  if (showAddAssigneeLane) {
    lanes.push({ id:NEW_ASSIGNEE_LANE_ID, title:'' });
  }

  return lanes;
}

/** How long the planner waits before asking the grid again for room: the grid allows ten size updates per half second. */
const LANE_MEASURE_INTERVAL_MS = 120;

const LANE_MEASURE_ATTEMPTS = 8;

/** Whether a lane holds more cards than its row: the timeline clips it, so a card's text lies outside the lane's visible area. */
function laneCannotShowItsCards(host:HTMLElement):boolean {
  return Array.from(host.querySelectorAll<HTMLElement>('.fc-timeline-lane')).some((lane) => {
    const row = lane.querySelector<HTMLElement>('.fc-timeline-lane-frame');
    const cards = lane.querySelector<HTMLElement>('.fc-timeline-events');

    return row !== null && cards !== null && cards.offsetHeight > row.offsetHeight;
  });
}

function removeDroppedEvents(calendar:Calendar):void {
  calendar.getEvents().forEach((event) => {
    if (event.id.startsWith(EXTERNAL_EVENT_ID_PREFIX)) {
      event.remove();
    }
  });
}

function asPlannerCalendar(calendar:Calendar):PlannerCalendarHandle {
  return calendar;
}

interface PlannerVisibleWindow {
  start?:Date;
  end?:Date;
}

const NO_VISIBLE_WINDOW:PlannerVisibleWindow = {};

interface DraggingWorkPackage {
  event:EventApi;
  workPackage:PlannerCalendarWorkPackage;
  canDrop:boolean;
}

interface LaneHeaderRoot {
  host:HTMLElement;
  root:Root;
}

interface PlannerRuntime {
  pageContext:PageContext;
  projectId?:string;
  queryProjectId?:string;
  principals:PlannerPrincipal[];
  showAddAssigneeLane:boolean;
  isMobile:boolean;
  weekdays:WeekdayLike[];
  nonWorkingDays:NonWorkingDayLike[];
  closedWorkPackageIds:ReadonlySet<string>;
  detailsLabel:string;
  editStatusLabel:string;
  isNonWorkingDay:(date:Date|string) => boolean;
  onAddAssignee:(principal:PlannerPrincipal) => void;
  onRemoveAssignee:(href:string) => void;
  onOpenWorkPackage:(workPackageId:string, mode:'split' | 'full') => void;
  onOpenContextMenu:(workPackage:PlannerCalendarWorkPackage, anchor:ContextMenuAnchor) => void;
  assignablesFor:(projectHref:string|undefined) => AssignablesAnswer;
  reportAssigneeReadFailure:(error:unknown) => void;
}

interface ContextMenuState {
  workPackage:PlannerCalendarWorkPackage;
  anchor:ContextMenuAnchor;
}

interface GestureWrite {
  workPackage:PlannerCalendarWorkPackage;
  changes:WorkPackageChangeValues;
  revert:() => void;
}

/** The Team Planner body: the resource timeline and the frame around it, its calendar built once for the life of the mount. */
export function Planner(props:PlannerProps):ReactElement {
  const {
    query, queryProps, projectId, principals, currentView, showAddAssigneeLane, isMobile,
    onShowAddAssignee, onAddAssignee, onRemoveAssignee, onOpenWorkPackage, onRenderedWorkPackagesChange,
  } = props;

  const pageContext = usePageContext();
  const { t } = useI18n();
  const toast = useToast();
  const { locale } = pageContext;

  /*
   * The project the query document belongs to, which its `assignee` values are validated against, kept apart from
   * `projectId`, which scopes the work package request: a planner page is not a project page, so the page context names
   * none, and the query's own `project` link is what decides the candidate search.
   */
  const queryProjectId = lastPathSegment(findLink(query, 'project')?.href ?? undefined);

  // The date the URL asked for, read once: a value FullCalendar cannot parse throws out of its constructor.
  const [initialDate] = useState(() => calendarDateOrUndefined(readUrlState().cdate));
  const [visibleWindow, setVisibleWindow] = useState<PlannerVisibleWindow>(NO_VISIBLE_WINDOW);
  const [dragging, setDragging] = useState<DraggingWorkPackage|null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState|null>(null);
  const [dropzoneHovered, setDropzoneHovered] = useState(false);
  const [calendar, setCalendar] = useState<Calendar|null>(null);

  const hostRef = useRef<HTMLDivElement|null>(null);
  const calendarRef = useRef<Calendar|null>(null);
  /* The non-working weekdays the instance's `views` option was last built from: the instance is not rebuilt for the
   * working week, which answers after the first paint. */
  const appliedHiddenDays = useRef<string|null>(null);
  const laneHeaders = useRef(new Map<string, LaneHeaderRoot>());
  const reportedError = useRef<unknown>(undefined);
  /* Whether a drag is under way: the lanes it marks are decided by an answer that arrives after it started and
   * outlives the gesture, so this keeps a finished drag from drawing shading nothing would then take away. */
  const dragUnderWay = useRef(false);

  const weekdaysResult = usePlannerWeekdays();
  const statusesResult = usePlannerStatuses();
  const nonWorkingDaysResult = usePlannerNonWorkingDays(visibleWindow.start, visibleWindow.end);
  const workPackagesResult = useWorkPackagesForWindow({
    queryProps,
    projectId,
    startDate:visibleWindow.start,
    endDate:visibleWindow.end,
  });

  const { weekdays } = weekdaysResult;
  const { nonWorkingDays } = nonWorkingDaysResult;
  const { workPackages, tooManyResultsText } = workPackagesResult;

  const { closedStatusIds } = statusesResult;
  const closedWorkPackageIds = useMemo(
    () => new Set(
      workPackages
        .filter((workPackage) => isStatusClosed(workPackage, closedStatusIds))
        .map((workPackage) => workPackage.id),
    ),
    [workPackages, closedStatusIds],
  );

  // Reported once per change of the set rather than once per render, which would restart the pane's search.
  const renderedWorkPackageIds = useMemo(
    () => workPackages.map((workPackage) => workPackage.id),
    [workPackages],
  );
  const renderedWorkPackageKey = renderedWorkPackageIds.join(',');

  useEffect(() => {
    onRenderedWorkPackagesChange?.(renderedWorkPackageKey === '' ? [] : renderedWorkPackageKey.split(','));
  }, [onRenderedWorkPackagesChange, renderedWorkPackageKey]);
  // The placeholder rows stay until the timeline has a window and the first answer for it, which is what
  // "loaded" means to the page object.
  const isLoading = visibleWindow.start === undefined
    || weekdaysResult.isLoading
    || nonWorkingDaysResult.isLoading
    || workPackagesResult.isLoading;

  const isNonWorkingDay = useCallback(
    (date:Date | string):boolean => isNonWorkingDayDate(date, weekdays, nonWorkingDays),
    [weekdays, nonWorkingDays],
  );

  // A refused assignee or candidate read is reported through the page's toast host: the field is a React tree of its
  // own over the lane header, and a toast host of its own would draw the message inside that header.
  const reportAssigneeReadFailure = useCallback((error:unknown):void => {
    toast.showApiError(error, t(INTERNAL_ERROR_KEY));
  }, [t, toast]);

  const { assignablesFor } = useAssignablePrincipals({
    principals, queryProps, projectId, onReadFailure:reportAssigneeReadFailure,
  });

  const detailsLabel = t(DETAILS_KEY);

  const editStatusLabel = t(EDIT_STATUS_KEY);

  // A failed request is reported once and the planner stays, with its grid, navigation and empty state usable.
  useEffect(() => {
    const error = weekdaysResult.error ?? nonWorkingDaysResult.error ?? workPackagesResult.error;

    if (error === undefined || reportedError.current === error) {
      return;
    }

    reportedError.current = error;
    toast.showApiError(error, t(INTERNAL_ERROR_KEY));
  }, [weekdaysResult.error, nonWorkingDaysResult.error, workPackagesResult.error, t, toast]);

  const reportedStatusesError = useRef<unknown>(undefined);

  useEffect(() => {
    const error = statusesResult.error;

    if (error === undefined || reportedStatusesError.current === error) {
      return;
    }

    reportedStatusesError.current = error;
    toast.showApiError(error, t(STATUSES_FAILURE_KEY));
  }, [statusesResult.error, t, toast]);

  // The write path every gesture shares: form first, patch only if the form accepted it, and the cached document
  // restored when it did not. The event itself is put back by the caller, which owns it.
  // `changeDates` is declared as a method of the hook's result, and the callable closes over the hook's own state and
  // reads no `this`, so binding it to a local is exactly what this component needs.
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const { changeDates } = useWorkPackageDateChange({
    projectId,
    onSuccess:() => toast.showSuccess(t(SUCCESS_KEY)),
    onError:(error, message) => {
      // A conflicting modification is reported through the server's own banner, where the reload the message asks
      // for is offered; anything else is reported as the API worded it.
      if (!isUpdateConflict(error)) {
        toast.showError(message);

        return;
      }

      void showConflictFlash().then((shown) => {
        if (!shown) {
          toast.showError(message);
        }
      });
    },
  });

  const writeGesture = useCallback((gesture:GestureWrite):void => {
    void changeDates({
      workPackageId:gesture.workPackage.id,
      changes:gesture.changes,
      previous:changeValuesOf(gesture.workPackage),
      lockVersion:gesture.workPackage.lockVersion,
    }).catch((error:unknown) => {
      // The message belongs to the write hook; undoing the gesture is all that is left, and a cancelled write failed
      // at nothing, so it is left alone.
      if (!isCancellation(error)) {
        gesture.revert();
      }
    });
  }, [changeDates]);

  const onOpenContextMenu = useCallback(
    (workPackage:PlannerCalendarWorkPackage, anchor:ContextMenuAnchor):void => {
      setContextMenu({ workPackage, anchor });
    },
    [],
  );

  const closeContextMenu = useCallback(():void => {
    setContextMenu(null);
  }, []);

  /* The current props, which the calendar's callbacks read through: one closing over its mount's props would drag
   * and write with stale assignees. */
  const runtime = useRef<PlannerRuntime>({
    pageContext,
    projectId,
    queryProjectId,
    principals,
    showAddAssigneeLane,
    isMobile:isMobile === true,
    weekdays,
    nonWorkingDays,
    closedWorkPackageIds,
    detailsLabel,
    editStatusLabel,
    isNonWorkingDay,
    onAddAssignee,
    onRemoveAssignee,
    onOpenWorkPackage,
    onOpenContextMenu,
    assignablesFor,
    reportAssigneeReadFailure,
  });

  useEffect(() => {
    runtime.current = {
      pageContext,
      projectId,
      queryProjectId,
      principals,
      showAddAssigneeLane,
      isMobile:isMobile === true,
      weekdays,
      nonWorkingDays,
      closedWorkPackageIds,
      detailsLabel,
      editStatusLabel,
      isNonWorkingDay,
      onAddAssignee,
      onRemoveAssignee,
      onOpenWorkPackage,
      onOpenContextMenu,
      assignablesFor,
      reportAssigneeReadFailure,
    };
  });

  /**
   * The React tree of one lane header, from the lane's id.
   *
   * The lane draws its placeholder until its cards arrive, so its cell is never empty while the read is in flight: an
   * empty cell is one FullCalendar measures as empty, so the row collapsed onto it and cut the label off.
   */
  const laneHeaderElement = useCallback((laneId:string):ReactElement|null => {
    const current = runtime.current;

    if (laneId === NEW_ASSIGNEE_LANE_ID) {
      if (!current.showAddAssigneeLane) {
        return null;
      }

      return (
        <PageContextProvider value={current.pageContext}>
          <AssigneeAutocompleter
            projectId={current.projectId}
            queryProjectId={current.queryProjectId}
            alreadySelectedIds={current.principals.map((principal) => principal.id)}
            onSelect={current.onAddAssignee}
            onReadFailure={current.reportAssigneeReadFailure}
          />
        </PageContextProvider>
      );
    }

    const principal = current.principals.find((candidate) => candidate.href === laneId);

    if (principal !== undefined) {
      return (
        <PageContextProvider value={current.pageContext}>
          <PrincipalLaneHeader
            principal={principal}
            hideName={current.isMobile}
            onRemove={current.onRemoveAssignee}
          />
        </PageContextProvider>
      );
    }

    if (isSkeletonResourceId(laneId)) {
      return (
        <LoadingSkeleton
          loading
          rows={1}
          variant="line"
          className="op-team-planner--wp-loading-skeleton"
        />
      );
    }

    return (
      <LoadingSkeleton
        loading
        rows={1}
        variant="line"
        className={LANE_PLACEHOLDER_CLASSES}
      />
    );
  }, []);

  /**
   * Render one lane header's tree into the node FullCalendar holds for it: node and root are created once per lane and
   * kept, so a re-render appends the one it has instead of tearing down what the user was doing there.
   */
  const renderLaneHeader = useCallback((laneId:string):void => {
    const entry = laneHeaders.current.get(laneId);

    if (entry !== undefined) {
      entry.root.render(laneHeaderElement(laneId));
    }
  }, [laneHeaderElement]);

/** Take one lane's root down with the lane: it would otherwise render into a detached node whose controls answer lookups. */
  const dropLaneHeader = useCallback((laneId:string):void => {
    const entry = laneHeaders.current.get(laneId);

    if (entry === undefined) {
      return;
    }

    laneHeaders.current.delete(laneId);

    entry.host.remove();
    queueMicrotask(() => entry.root.unmount());
  }, []);

  const laneHeaderHost = useCallback((laneId:string):HTMLElement => {
    const existing = laneHeaders.current.get(laneId);

    if (existing !== undefined) {
      return existing.host;
    }

    const host = document.createElement('div');
    // The box the lane shows until the root's first commit: FullCalendar measures the row as soon as it holds the node.
    const reservation = document.createElement('div');
    reservation.className = LANE_PLACEHOLDER_CLASSES;
    reservation.setAttribute('aria-hidden', 'true');
    host.append(reservation);

    const root = createRoot(host);

    laneHeaders.current.set(laneId, { host, root });
    renderLaneHeader(laneId);

    return host;
  }, [renderLaneHeader]);

  const handleDatesSet = useCallback((arg:DatesSetArg):void => {
    const start = arg.view.activeStart;
    const end = arg.view.activeEnd;

    setVisibleWindow((current) => (
      current.start?.getTime() === start.getTime() && current.end?.getTime() === end.getTime()
        ? current
        : { start, end }
    ));

    // The date and the view are recorded in the URL, which a reload, a shared link, browser-back and the page object read.
    setViewState({ date: formatCalendarDate(arg.view.calendar.getDate()), view: arg.view.type });
  }, []);

  const handleSelect = useCallback((arg:DateSelectArg):void => {
    const startDate = arg.startStr.slice(0, 10);
    const endDate = shiftDayKey(arg.endStr, -1);
    const assigneeHref = textOf(arg.resource?.id) ?? '';
    const spansNonWorkingDay = runtime.current.isNonWorkingDay(startDate)
      || runtime.current.isNonWorkingDay(endDate);

    visitSplitCreate({
      startDate,
      dueDate:endDate,
      ...(assigneeHref === '' ? {} : { assignee_href:assigneeHref }),
      ...(spansNonWorkingDay ? { ignoreNonWorkingDays:'true' } : {}),
    });
  }, []);

  const shadeNonWorkingDays = useCallback((workPackage:PlannerCalendarWorkPackage):void => {
    const instance = calendarRef.current;

    if (instance !== null && workPackage.ignoreNonWorkingDays !== true) {
      addBackgroundEvents(asPlannerCalendar(instance), runtime.current.isNonWorkingDay);
    }
  }, []);

  /**
   * Take the shading back off, and the grid with it: a release inside FullCalendar's own end-of-gesture render leaves a
   * shading node no event stands for, which no later render would touch.
   */
  const clearShading = useCallback(():void => {
    const instance = calendarRef.current;

    if (instance === null) {
      return;
    }

    removeBackgroundEvents(asPlannerCalendar(instance));

    instance.el.querySelectorAll<HTMLElement>('.fc-bg-event').forEach((node) => {
      node.remove();
    });
  }, []);

  /**
   * Mark the lanes the work package's project does not list as assignable; an answer not yet arrived, or one the read
   * failed to give, marks nothing rather than marking on a guess.
   */
  const shadeUnassignableLanes = useCallback((workPackage:PlannerCalendarWorkPackage):void => {
    const instance = calendarRef.current;

    if (instance === null) {
      return;
    }

    const answer = runtime.current.assignablesFor(workPackage.project?.href);

    if (!answer.answered) {
      return;
    }

    const principalHrefs = runtime.current.principals.map((principal) => principal.href);
    const hrefs = unassignableLanePrincipalHrefs({ principalHrefs, assignable: answer.assignable });

    addUnassignableLaneBackgrounds(asPlannerCalendar(instance), { principalHrefs: hrefs });
  }, []);

  const handleResizeStart = useCallback((arg:EventResizeStartArg):void => {
    const workPackage = (arg.event.extendedProps as PlannerEventProps).workPackage;

    if (workPackage !== undefined) {
      shadeNonWorkingDays(workPackage);
    }
  }, [shadeNonWorkingDays]);

  const handleDragStart = useCallback((arg:EventDragStartArg):void => {
    if (arg.event.source?.id === PLANNER_SKELETON_SOURCE_ID) {
      return;
    }

    const workPackage = (arg.event.extendedProps as PlannerEventProps).workPackage;

    if (workPackage === undefined) {
      return;
    }

    arg.el.style.pointerEvents = 'none';
    dragUnderWay.current = true;
    setDragging({
      event:arg.event,
      workPackage,
      canDrop:workPackageDateEditable(workPackage) && workPackageResourceEditable(workPackage),
    });
    applyGhostedCards(calendarRef.current, workPackage.id);
    shadeNonWorkingDays(workPackage);
    shadeUnassignableLanes(workPackage);
  }, [shadeNonWorkingDays, shadeUnassignableLanes]);

  const handleDragStop = useCallback((arg:EventDragStopArg):void => {
    arg.el.style.removeProperty('pointer-events');
    dragUnderWay.current = false;
    setDragging(null);
    setDropzoneHovered(false);
    applyGhostedCards(calendarRef.current, undefined);
    clearShading();
  }, [clearShading]);

  const handleEventResize = useCallback((arg:EventResizeDoneArg):void => {
    const workPackage = (arg.event.extendedProps as PlannerEventProps).workPackage;

    if (workPackage === undefined) {
      return;
    }

    const dates = { start:arg.event.startStr, end:arg.event.endStr ?? arg.event.startStr };
    const dueDate = shiftDayKey(dates.end, -1);

    if (landsOnNonWorkingDay(workPackage, { start:dates.start, end:dueDate }, runtime.current.isNonWorkingDay)) {
      toast.showError(t(NON_WORKING_DAY_KEY));
      arg.revert();
      return;
    }

    writeGesture({
      workPackage,
      changes:buildDateChangeValues('resize', workPackage, dates),
      revert:() => arg.revert(),
    });
  }, [t, toast, writeGesture]);

  const handleEventDrop = useCallback((arg:EventDropArg):void => {
    const workPackage = (arg.event.extendedProps as PlannerEventProps).workPackage;

    if (workPackage === undefined) {
      return;
    }

    const dates = { start:arg.event.startStr, end:arg.event.endStr ?? arg.event.startStr };

    if (landsOnNonWorkingDay(workPackage, { start:dates.start }, runtime.current.isNonWorkingDay)) {
      toast.showError(t(NON_WORKING_DAY_KEY));
      arg.revert();
      return;
    }

    writeGesture({
      workPackage,
      changes:buildDateChangeValues('move', workPackage, dates, textOf(arg.newResource?.id)),
      revert:() => arg.revert(),
    });
  }, [t, toast, writeGesture]);

  const handleEventReceive = useCallback((arg:EventReceiveArg):void => {
    const workPackage = workPackageFromDroppedEvent(arg.event);
    const assigneeHref = textOf(arg.event.getResources()[0]?.id);

    if (workPackage === undefined || assigneeHref === undefined) {
      arg.revert();
      return;
    }

    const dates = { start:arg.event.startStr, end:arg.event.endStr ?? arg.event.startStr };

    if (landsOnNonWorkingDay(workPackage, { start:dates.start }, runtime.current.isNonWorkingDay)) {
      toast.showError(t(NON_WORKING_DAY_KEY));
      arg.revert();
      return;
    }

    writeGesture({
      workPackage,
      changes:buildDateChangeValues('receive', workPackage, dates, assigneeHref),
      revert:() => arg.revert(),
    });
  }, [t, toast, writeGesture]);

  const handleEventContent = useCallback((arg:EventContentArg):{ domNodes:Node[] } => {
    if (arg.event.source?.id === PLANNER_SKELETON_SOURCE_ID) {
      return { domNodes:createSkeletonEventNodes(textOf((arg.event.extendedProps as { viewBox?:unknown }).viewBox)) };
    }

    const workPackage = (arg.event.extendedProps as PlannerEventProps).workPackage;

    if (workPackage === undefined) {
      return { domNodes:createEventMirrorNodes(arg.event.title) };
    }

    return {
      domNodes:createEventCardNodes(workPackage, {
        detailsLabel:runtime.current.detailsLabel,
        editStatusLabel:runtime.current.editStatusLabel,
        open:(workPackageId, mode) => runtime.current.onOpenWorkPackage(workPackageId, mode),
        openContextMenu:(target, anchor) => runtime.current.onOpenContextMenu(target, anchor),
        closedWorkPackageIds:runtime.current.closedWorkPackageIds,
      }),
    };
  }, []);

  const handleResourceLabelContent = useCallback(
    (arg:ResourceLabelContentArg):{ domNodes:Node[] } => ({ domNodes:[laneHeaderHost(arg.resource.id)] }),
    [laneHeaderHost],
  );

  /*
   * Settle the lanes' heights on the cards drawn in them: FullCalendar applies a measurement only while every row it
   * marked unstable has reported itself stable again, and a lane replaced while its own measurement is in flight — the
   * placeholder rows this planner swaps for the assignees' own — leaves its row in that set. A forced size update
   * recomputes the rows from the DOM whatever that set holds, so a lane shows the cards it holds.
   */
  const laneMeasureFrame = useRef<number|null>(null);
  const laneMeasureTimer = useRef<number|null>(null);

  const stopLaneMeasure = useCallback(():void => {
    if (laneMeasureFrame.current !== null) {
      cancelAnimationFrame(laneMeasureFrame.current);
      laneMeasureFrame.current = null;
    }

    if (laneMeasureTimer.current !== null) {
      clearTimeout(laneMeasureTimer.current);
      laneMeasureTimer.current = null;
    }
  }, []);

  const measureLanes = useCallback((attemptsLeft:number):void => {
    const calendar = calendarRef.current;

    // The pointer owns the grid for the length of a drag: a measurement taken then moves the lanes under
    // the card being dragged. The layout the drop leaves queues one for when the gesture is over.
    if (dragUnderWay.current || calendar === null || !laneCannotShowItsCards(calendar.el)) {
      return;
    }

    calendar.updateSize();

    if (attemptsLeft <= 1) {
      return;
    }

    laneMeasureTimer.current = window.setTimeout(() => {
      laneMeasureTimer.current = null;
      laneMeasureFrame.current = requestAnimationFrame(() => {
        laneMeasureFrame.current = null;
        measureLanes(attemptsLeft - 1);
      });
    }, LANE_MEASURE_INTERVAL_MS);
  }, []);

  const scheduleLaneMeasure = useCallback(():void => {
    if (laneMeasureFrame.current !== null || laneMeasureTimer.current !== null) {
      return;
    }

    laneMeasureFrame.current = requestAnimationFrame(() => {
      laneMeasureFrame.current = null;
      measureLanes(LANE_MEASURE_ATTEMPTS);
    });
  }, [measureLanes]);

  useEffect(() => stopLaneMeasure, [stopLaneMeasure]);

  /*
   * The calendar itself, built once per mount: a rebuild would tear down the grid, every lane header's root and every
   * event, and re-seed the view and the date from the URL.
   */
  useEffect(() => {
    const host = hostRef.current;

    if (host === null) {
      return undefined;
    }

    const instance = new Calendar(host, {
      ...createPlannerCalendarOptions({
        views:createPlannerViewOptions(t),
        initialView:currentView,
        initialDate,
        datesSet:handleDatesSet,
        locale:locale.locale,
        locales:FULL_CALENDAR_LOCALES,
        // The week starts on Sunday, as it did in the replaced planner: `ConfigurationService#startOfWeek()` read a
        // `startOfWeek` the configuration payload never carries and so handed FullCalendar `undefined`, leaving its own
        // Sunday. Every date a drag lands on, the created work package's day and every column the specs read are taken
        // off that Sunday-first grid.
        nonWorkingDays:nonWorkingWeekdays(weekdays),
        nonWorkingDayDates:nonWorkingDays,
        isMobile,
      }),
      eventSources:[
        { id:PLANNER_SKELETON_SOURCE_ID, events:createSkeletonEvents(new Date()), editable:false },
        { id:WORK_PACKAGES_SOURCE_ID, events:[] },
        plannerBackgroundEventSource,
      ],
      resources:skeletonResources.map((resource) => ({ id:resource.id, title:resource.title })),
      select:handleSelect,
      eventContent:handleEventContent,
      resourceLabelContent:handleResourceLabelContent,
      eventDragStart:handleDragStart,
      eventDragStop:handleDragStop,
      eventResizeStart:handleResizeStart,
      eventResizeStop:clearShading,
      eventDrop:handleEventDrop,
      eventResize:handleEventResize,
      eventReceive:handleEventReceive,
    });

    instance.render();
    calendarRef.current = instance;
    appliedHiddenDays.current = `${currentView}|${hiddenDaysForView(currentView, weekdays).join(',')}`;
    setCalendar(instance);

    const laneLayout = new MutationObserver(scheduleLaneMeasure);

    laneLayout.observe(instance.el, {
      attributes: true,
      attributeFilter: ['style'],
      childList: true,
      subtree: true,
    });

    /*
     * Keep the day columns measured against the width the grid has now: FullCalendar sizes them once and never measures
     * again, and this planner sits in a grid whose "add existing" column takes a share of the page, so a gesture on a day
     * would be counted against stale columns.
     */
    let measuredWidth = instance.el.clientWidth;
    let widthFrame:number|null = null;

    const reMeasureWidth = ():void => {
      widthFrame = null;

      const width = instance.el.clientWidth;

      if (width === measuredWidth) {
        return;
      }

      measuredWidth = width;

      if (!dragUnderWay.current) {
        instance.updateSize();
      }
    };

    const widthWatch = new ResizeObserver(() => {
      widthFrame ??= requestAnimationFrame(reMeasureWidth);
    });

    widthWatch.observe(instance.el);

    return () => {
      // The lane headers live in the calendar's own DOM, so their roots go with it, after this commit.
      const laneRoots = [...laneHeaders.current.values()];

      if (widthFrame !== null) {
        cancelAnimationFrame(widthFrame);
      }

      widthWatch.disconnect();
      laneLayout.disconnect();
      laneHeaders.current.clear();
      instance.destroy();
      calendarRef.current = null;
      queueMicrotask(() => {
        laneRoots.forEach((entry) => entry.root.unmount());
      });
    };
  }, [scheduleLaneMeasure]);

  /* Keep the card of the open work package marked: a Turbo frame navigation changes the address, not the events. */
  useEffect(() => {
    const update = ():void => {
      const routingId = selectedWorkPackageId();

      calendarRef.current?.el
        .querySelectorAll<HTMLElement>(`.${CARD_CLASSES}`)
        .forEach((card) => {
          const selected = routingId !== undefined && card.dataset.workPackageId === routingId;

          card.classList.toggle(`${CARD_CLASSES}_selected`, selected);

          if (selected) {
            card.dataset.qaSelected = 'true';
          } else {
            delete card.dataset.qaSelected;
          }
        });
    };

    document.addEventListener('turbo:frame-load', update);
    window.addEventListener('popstate', update);

    return () => {
      document.removeEventListener('turbo:frame-load', update);
      window.removeEventListener('popstate', update);
    };
  }, []);

  /*
   * The events, replaced whenever the query's answer changes: the source is removed and added again rather than
   * refetched, and the events a drop created go first so the returned work package is not drawn twice.
   */
  useEffect(() => {
    if (calendar === null) {
      return;
    }

    removeDroppedEvents(calendar);
    calendar.getEventSourceById(WORK_PACKAGES_SOURCE_ID)?.remove();
    calendar.addEventSource({
      id:WORK_PACKAGES_SOURCE_ID,
      events:workPackages
        .map((workPackage) => mapWorkPackageToEvent(workPackage))
        .filter((event):event is PlannerEventInput => event !== undefined),
    });
  }, [calendar, workPackages]);

  /*
   * The lanes: the placeholder rows while loading, one row per assignee afterwards. Only the lanes that changed are
   * touched, because re-adding them takes each header node out of the document, which made an open search field
   * disappear; the skeleton source goes with them, and the page object waits for that absence.
   */
  useEffect(() => {
    if (calendar === null) {
      return;
    }

    const wanted = laneResources(principals, showAddAssigneeLane);
    const wantedIds = new Set(wanted.map((resource) => String(resource.id)));
    const keptIds = new Set<string>();

    calendar.getResources().forEach((resource) => {
      if (wantedIds.has(resource.id) || (isLoading && isSkeletonResourceId(resource.id))) {
        keptIds.add(resource.id);

        return;
      }

      resource.remove();
      dropLaneHeader(resource.id);
    });

    calendar.getEventSourceById(PLANNER_SKELETON_SOURCE_ID)?.remove();

    wanted.forEach((resource) => {
      if (!keptIds.has(String(resource.id))) {
        calendar.addResource(resource);
      }
    });

  }, [calendar, isLoading, principals, showAddAssigneeLane, dropLaneHeader]);

  /*
   * The work week the configuration says, applied to the running instance: a rebuild would tear down every lane
   * header's root, every event and the scroll position, and re-seed the view and the date from the URL. The days reach it
   * through `hiddenDays`, which it refines into the view's date profile; only the work-week view hides them, the longer
   * ones mark them.
   */
  useEffect(() => {
    if (calendar === null) {
      return;
    }

    const hiddenDays = hiddenDaysForView(currentView, weekdays);
    const applied = `${currentView}|${hiddenDays.join(',')}`;

    if (appliedHiddenDays.current === applied) {
      return;
    }

    appliedHiddenDays.current = applied;
    calendar.setOption('hiddenDays', hiddenDays);

    if (calendar.view.type === currentView) {
      calendar.changeView(currentView);
    }
  }, [calendar, currentView, weekdays]);

  useEffect(() => {
    if (calendar === null) {
      return;
    }

    calendar.setOption('locale', locale.locale);
    calendar.setOption('resourceAreaWidth', isMobile === true ? '60px' : '180px');
  }, [calendar, isMobile, locale.locale]);

  useEffect(() => {
    if (calendar === null) {
      return;
    }

    calendar.setOption('dayCellClassNames', (arg) => nonWorkingDayClassNames(arg, weekdays, nonWorkingDays));
    calendar.setOption('dayHeaderClassNames', (arg) => nonWorkingDayClassNames(arg, weekdays, nonWorkingDays));
    calendar.setOption('slotLaneClassNames', (arg) => nonWorkingDayClassNames(arg, weekdays, nonWorkingDays));
    calendar.setOption('slotLabelClassNames', (arg) => nonWorkingDayClassNames(arg, weekdays, nonWorkingDays));
  }, [calendar, weekdays, nonWorkingDays]);

  useEffect(() => {
    calendar?.el
      .querySelectorAll<HTMLElement>(`.${CARD_CLASSES}[data-work-package-id]`)
      .forEach((card) => applyCardClosed(card, card.dataset.workPackageId ?? '', closedWorkPackageIds));
  }, [calendar, closedWorkPackageIds]);

  useEffect(() => {
    laneHeaders.current.forEach((_entry, laneId) => renderLaneHeader(laneId));
  }, [
    principals, showAddAssigneeLane, isMobile, pageContext, projectId, queryProjectId, onAddAssignee,
    onRemoveAssignee, detailsLabel,
  ]);

  useEffect(() => {
    if (calendar === null || calendar.view.type === currentView) {
      return;
    }

    calendar.changeView(currentView);
  }, [calendar, currentView]);

  useTeamPlannerSelectDate();

  // Nothing is empty until the page has finished loading, which an empty state shown earlier would flicker past.
  const isEmpty = !isLoading && principals.length === 0 && !showAddAssigneeLane;
  const canRemoveDragged = dragging?.canDrop ?? false;
  const calendarHostClasses = isEmpty
    ? `${CALENDAR_HOST_CLASSES} ${CALENDAR_EMPTY_CLASS}`
    : CALENDAR_HOST_CLASSES;

  const handleDropzonePointerUp = ():void => {
    if (dragging?.canDrop !== true) {
      return;
    }

    // The event leaves the timeline straight away; a refused write brings it back with the query it re-reads.
    dragging.event.remove();
    setDragging(null);
    setDropzoneHovered(false);
    writeGesture({
      workPackage:dragging.workPackage,
      changes:{ assignee:{ href:null }, startDate:null, dueDate:null },
      revert:() => undefined,
    });
  };

  const dropzoneClasses = [
    DROPZONE_CLASSES,
    dropzoneHovered && canRemoveDragged ? DROPZONE_ACTIVE_CLASS : '',
    canRemoveDragged ? '' : DROPZONE_FORBIDDEN_CLASS,
  ].filter((className) => className !== '').join(' ');

  return (
    <div
      className={CALENDAR_PANE_CLASSES}
      data-test-selector={CALENDAR_PANE_SELECTOR}
      data-tour-selector={CALENDAR_PANE_SELECTOR}
    >
      {createElement(CALENDAR_HOST_TAG, { className:calendarHostClasses }, <div ref={hostRef} />)}

      {/* Always present, as it always was: the notice carries the truncation message when there is one. */}
      <div className={CALENDAR_NOTIFICATION_CLASSES}>{tooManyResultsText}</div>

      {isEmpty
        ? (
          <div className={EMPTY_STATE_CLASSES}>
            {/* The illustration explains what the planner is for; the text beside it says the same. */}
            <img src={imagePath(EMPTY_STATE_IMAGE)} className={EMPTY_STATE_IMAGE_CLASSES} alt="" />
            <span>{t(NO_DATA_KEY)}</span>
            <AddAssigneeButton variant="primary" onActivate={onShowAddAssignee} />
          </div>
        )
        : null}

      {contextMenu === null
        ? null
        : (
          <WorkPackageContextMenu
            workPackage={contextMenu.workPackage}
            anchor={contextMenu.anchor}
            onClose={closeContextMenu}
          />
        )}

      <div className={FOOTER_CLASSES} data-test-selector="op-team-planner-footer">
        {showAddAssigneeLane || dragging !== null
          ? null
          : (
            <div className={ADD_ASSIGNEE_ROW_CLASSES}>
              <AddAssigneeButton onActivate={onShowAddAssignee} />
            </div>
          )}

        {dragging === null
          ? null
          : (
            // A drop target rather than a control: it exists only during a pointer drag, and the keyboard removes an
            // assignee from the lane's own button.
            <div
              className={dropzoneClasses}
              data-test-selector="op-team-planner-dropzone"
              onPointerEnter={() => setDropzoneHovered(true)}
              onPointerLeave={() => setDropzoneHovered(false)}
              onPointerUp={handleDropzonePointerUp}
            >
              <span className={DROPZONE_LABEL_CLASSES}>
                {canRemoveDragged ? t(DRAG_HERE_KEY) : t(CANNOT_DRAG_HERE_KEY)}
              </span>
            </div>
          )}
      </div>
    </div>
  );
}
