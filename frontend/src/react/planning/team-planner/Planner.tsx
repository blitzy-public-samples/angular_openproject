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
 * The Team Planner body: one FullCalendar resource timeline with a lane per assignee and an event
 * per assigned work package, the drag, resize and drop writes that move those events, and the frame
 * around them — the loading skeleton, the empty state and the footer with its add-assignee link and
 * remove dropzone.
 *
 * This file replaces `team-planner/planner/team-planner.component.{ts,html}`. The option set lives in
 * `./plannerOptions`, the non-working-day shading in `./backgroundEvents`, the skeleton data in
 * `./loadingSkeletonData`, the lane controls in `./AddAssignee` and the drop payload in
 * `./AddExistingPane`, so this file is the wiring: the calendar instance, the three event sources,
 * the lanes, the rendered card and lane header, and the nine FullCalendar callbacks.
 *
 * DOM contract. The team planner's page object drives exactly these hooks, and the Rails feature
 * specs may not be edited, so they are as much the file's public surface as its exports:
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
 * Writes. Every date change goes through `useWorkPackageDateChange`, which projects the change
 * through the work package's form endpoint before it patches anything and puts the document back if
 * the API refuses it. A refused gesture is undone on screen with `info.revert()` while the message
 * the API sent is shown; nothing is retried, and nothing is recorded here — the journal the API
 * writes inside its own transaction stays the only record a change has.
 *
 * Reach. The only requests are the four below, all through `../api/client`, which reads the page's
 * CSRF token per call: the query's work packages, the configured working week, the non-working days
 * of the visible window, and — through the write hook — the work package's form and patch. No store
 * is read, nothing is written to storage or a cookie, and no permission is evaluated here: the
 * assignee list, the visible view and whether the query may be written all arrive as props.
 *
 * Content safety. Work package subjects, ids and assignee names reach the DOM as text nodes or as
 * attribute values, never as markup: the card and the lane header are built node by node, and no
 * component of this tree hands a string to the DOM to be parsed.
 */

/** What the planner body is handed by the page that renders it. */
export interface PlannerProps {
  /**
   * The query document the page loaded.
   *
   * The body draws from the settings `queryProps` carries and from the work packages those settings
   * select, so the document itself is not read here: it travels with the rest of what the page resolved
   * so a body that one day needs the query's own relations has them, and reading it today would only
   * repeat the page's request.
   */
  query:HalResourceShape | undefined;

  /** The query settings the page resolved from `query_props`. */
  queryProps:QueryProps | undefined;

  /** The project the planner runs in. Absent on a planner that spans every project. */
  projectId?:string;

  /** The assignees the query holds, in the order the lanes are drawn. */
  principals:PlannerPrincipal[];

  /** The view to show. Changing it switches the calendar's view. */
  currentView:TeamPlannerViewKey;

  /** Whether the lane that searches for one more assignee is open. */
  showAddAssigneeLane:boolean;

  /** Whether the resource area is narrowed for a small screen. */
  isMobile?:boolean;

  /** Opens the lane that searches for one more assignee. */
  onShowAddAssignee:() => void;

  /** Adds the principal the user picked to the planner's assignees. */
  onAddAssignee:(principal:PlannerPrincipal) => void;

  /** Removes one assignee, given the principal's address. */
  onRemoveAssignee:(href:string) => void;

  /** Opens one work package, in the split view or as its own page. */
  onOpenWorkPackage:(workPackageId:string, mode:'split' | 'full') => void;

  /**
   * Reports the work packages the timeline draws, whenever that set changes.
   *
   * The "add existing" pane offers the work packages that are not on the planner yet, which is the
   * one fact only the body knows: the replaced pane subtracted the ids the query space had rendered
   * from its own search results, and the page passes the set straight back down to the pane.
   */
  onRenderedWorkPackagesChange?:(workPackageIds:string[]) => void;
}

/**
 * A work package as the planner's own requests describe it: the collection's fields plus the three
 * the calendar reads to decide what a lane may do with the event.
 *
 * Every addition is optional, so a caller holding a plain `PlannerWorkPackage` — the pane's shape, a
 * spec's fixture — is read as a work package whose editability is simply not stated, which the
 * predicates below treat as "no `update` link published".
 */
export interface PlannerCalendarWorkPackage extends PlannerWorkPackage {
  /** The single date a milestone carries, which is both ends of its event. */
  date?:string|null;
  /**
   * The type the work package is of, which is the colour its card carries.
   *
   * The replaced planner passed `[highlightingMode]="'type'"`, so every card drew
   * `Highlighting.backgroundClass('type', type.id)`; the relation is read here the way `status` is,
   * which is what lets the card paint the same band.
   */
  type?:{ name?:string; href?:string }|null;
  /** Whether the work package may start or finish on a day nobody works. */
  ignoreNonWorkingDays?:boolean;
  /** Whether the work package has no children, read from its `children` relation. */
  isLeaf?:boolean;
  scheduleManually?:boolean;
  /**
   * Whether the status the work package is in makes it read-only.
   *
   * The API states this itself: a work package in a read-only status is answered with `readonly: true`
   * (`WorkPackageRepresenter`'s `readonly` property, published while read-only work packages are
   * enabled), which is the per-attribute schema answer the Angular planner read for every card it drew
   * through `WorkPackageSchemaProxy#isAttributeEditable`.
   */
  readOnly?:boolean;
  /** The version a change is based on, which the API checks the write against. */
  lockVersion?:unknown;
  /** The relations that decide whether the work package may be changed at all. */
  _links?:{
    update?:unknown;
    updateImmediately?:unknown;
  };
}

/** What an event carries for the planner's own handlers: the document it draws. */
export interface PlannerEventProps {
  workPackage?:PlannerCalendarWorkPackage;
}

/** One FullCalendar event, with the document its handlers read off it. */
export interface PlannerEventInput extends EventInput {
  extendedProps:PlannerEventProps;
}

/** The window a page of work packages is requested for, and the query that selects them. */
export interface PlannerWorkPackagesOptions {
  /** The query settings the page resolved from the URL. The default set applies when absent. */
  queryProps?:QueryProps;

  /** The project the request is scoped to. Absent on a planner that spans every project. */
  projectId?:string;

  /** The first day the timeline draws, as FullCalendar reports it. Nothing is fetched without it. */
  startDate?:Date;

  /** The day after the last day the timeline draws. */
  endDate?:Date;
}

/** What a window's work package request reports. */
export interface PlannerWorkPackagesResult {
  /** The assigned work packages the query matched inside the window. */
  workPackages:PlannerCalendarWorkPackage[];

  /** Whether the window's first request is still running. */
  isLoading:boolean;

  /** The failure of that request, or `undefined`. A rejection never escapes the hook. */
  error?:unknown;

  /**
   * What to tell the user when the query matched more work packages than the timeline drew, or
   * `undefined` when it drew all of them.
   */
  tooManyResultsText?:string;
}

/** The event source id of the work package events, as the replaced planner declared it. */
export const WORK_PACKAGES_SOURCE_ID = 'work_packages';

/** The id of the lane that searches for one more assignee. */
export const NEW_ASSIGNEE_LANE_ID = 'NEW';

/** The prefix FullCalendar's own drag engine gives a card dragged out of the add-existing pane. */
const EXTERNAL_EVENT_ID_PREFIX = 'external-';

/** One day in milliseconds, for measuring the span a dropped event covers. */
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** The namespace an SVG node is created in, since it is not an HTML element. */
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/** The frame the replaced loading skeleton drew in when its payload named none. */
const DEFAULT_SKELETON_VIEW_BOX = '0 0 800 80';

/**
 * The white of an event's body and frame.
 *
 * Structural, carried over verbatim from the replaced planner: the card is drawn on the event
 * surface and the card's own stylesheet paints the type colour on top, so this is not a theme value
 * a custom property could republish.
 */
const EVENT_WHITE = '#FFFFFF';

/** The illustration the untouched planner shows, below `frontend/src/assets/images`. */
const EMPTY_STATE_IMAGE = 'team-planner/empty-state.svg';

/** The lane header's classes, as the replaced template spelled them. */
const LANE_CLASSES = 'tp-assignee';
const LANE_PRINCIPAL_CLASSES = 'tp-assignee--principal op-principal_wrapped';

/**
 * The class of the box a lane header shows while it has no principal to draw.
 *
 * Named after the placeholder the lane draws its work packages with, and sized by the layout sheet to
 * the height the settled header occupies, so a lane's cell holds its height from the first frame it
 * is in the document. The replaced template drew `op-principal-loading-skeleton` for the same reason.
 */
const LANE_PLACEHOLDER_CLASSES = 'op-team-planner--assignee-loading-skeleton';

/** The card's classes. The id suffix is what the page object finds one card by. */
const CARD_CLASSES = 'op-wp-single-card';
const CARD_CONTENT_CLASSES = 'op-wp-single-card--content';
const CARD_HIGHLIGHT_CLASSES = 'op-wp-single-card--highlighting';
/** The muted treatment of a work package whose status closes it, and of the cards a drag is not moving. */
const CARD_CLOSED_CLASS = 'op-wp-single-card_closed';
const CARD_GHOSTED_CLASS = 'op-wp-single-card_ghosted';
const CARD_PROJECT_CLASSES = 'op-wp-single-card--content-project-name op-wp-single-card--content-project-name_hideable';
/**
 * The class of the card's id link, which is what makes it a link the browser itself follows.
 *
 * The replaced card published it as `uiStateLinkClass`, and its right-click handler let the browser's
 * own menu through for exactly this class.
 */
const CARD_STATE_LINK_CLASS = '__ui-state-link';
const CARD_ID_CLASSES = `${CARD_STATE_LINK_CLASS} op-wp-single-card--content-id`;
const CARD_SUBJECT_LINE_CLASSES = 'op-wp-single-card--content-subject-line';
const CARD_SUBJECT_CLASSES = 'op-wp-single-card--content-subject';
const CARD_ACTIONS_CLASSES = 'op-wp-single-card--card-actions';
const CARD_INLINE_BUTTONS_CLASSES = 'op-wp-single-card--inline-buttons hidden-for-mobile';
const CARD_DETAILS_CLASSES = 'spot-link op-wp-single-card--details-button op-wp-single-card--card-action';
const CARD_DETAILS_ICON_CLASSES = 'icon3 icon-info2';
/**
 * The card's status pill: the wrapper that holds it in the `status` area of the card's grid.
 *
 * The planner's own `wp-single-card` leaves `showStatusButton` at its default of `true`, so every card
 * this view drew showed the work package's status as a button. Without it a card states its status
 * only in its title attribute, which no user reads on screen, so a lane's New, In progress and
 * Scheduled cards look alike.
 */
const CARD_STATUS_BASELINE_CLASSES = 'op-wp-single-card--content-status-baseline';
/**
 * The pill's block, carrying the classes the replaced `wp-status-button` was given and drew itself.
 *
 * `op-wp-single-card--content-status` is what the card put on the `wp-status-button` element and
 * `op-wp-status-button_small` is the modifier its `[small]="true"` input added; the port builds nodes
 * rather than components, so both sit on the one element here.
 */
const CARD_STATUS_CLASSES = 'op-wp-single-card--content-status op-wp-status-button op-wp-status-button_small';
/** The pill's button: the two classes its sheet styles, plus the status colour the card adds below. */
const CARD_STATUS_BUTTON_CLASSES = 'op-wp-status-button--button button';
/** The pill's label, which the sheet shortens so a long status name cannot widen the pill. */
const CARD_STATUS_TEXT_CLASSES = 'op-wp-status-button--text button--text';
/** The pill's pulldown, drawn as the card's details icon is: a classed span no reader is told about. */
const CARD_STATUS_ICON_CLASSES = 'button--icon icon-small icon-pulldown';

/** The test selector the page object clicks to open a work package from its card. */
const CARD_DETAILS_SELECTOR = 'op-wp-single-card--details-button';

/** The test selector of the card's subject, which the split-view spec clicks. */
const CARD_SUBJECT_SELECTOR = 'op-wp-single-card--content-subject';

/** The test selector the replaced status button published, which the card keeps on the same node. */
const CARD_STATUS_SELECTOR = 'op-wp-status-button';

/**
 * The work package whose split view the page's address holds open, or `undefined`.
 *
 * Read from the address rather than from any selection the page keeps: closing the pane changes the
 * address without clearing a selection, so the address is the only statement of what is open. The
 * details segment carries the work package's routing id, which is its id here and its display id on a
 * page that routes by it.
 */
export function selectedWorkPackageId(pathname:string = window.location.pathname):string|undefined {
  const match = /\/details\/([^/?#]+)/.exec(pathname);

  if (match === null) {
    return undefined;
  }

  const routingId = decodeURIComponent(match[1]);

  return routingId === 'new' ? undefined : routingId;
}

/** Whether the card of this work package is the one the open split view shows. */
function isCardSelected(workPackage:{ id:string; displayId?:string }):boolean {
  const routingId = selectedWorkPackageId();

  return routingId !== undefined && (routingId === workPackage.id || routingId === workPackage.displayId);
}

/**
 * Mark the card of the work package whose split view is open, and clear the mark from every other.
 *
 * The replaced card subscribed to the selection service and to `turbo:frame-load` for exactly this:
 * a frame navigation changes the address without re-rendering the events, so the mark is applied to
 * the cards already on the page.
 */
function applyCardSelection(card:HTMLElement, workPackage:{ id:string; displayId?:string }):void {
  const selected = isCardSelected(workPackage);

  card.classList.toggle(`${CARD_CLASSES}_selected`, selected);

  if (selected) {
    card.dataset.qaSelected = 'true';
  } else {
    delete card.dataset.qaSelected;
  }
}
/**
 * Mark the card of a work package that its status closes, and clear the mark from every other.
 *
 * The replaced card carried `op-wp-single-card_closed` for an `isClosed` status, which is the muted
 * treatment a closed work package gets. It is applied where the card is built and again to the cards
 * already drawn, because the status list answers on a request of its own.
 */
function applyCardClosed(card:HTMLElement, workPackageId:string, closedWorkPackageIds:ReadonlySet<string>):void {
  card.classList.toggle(CARD_CLOSED_CLASS, closedWorkPackageIds.has(workPackageId));
}

/**
 * Show every card of the timeline but the one being dragged as a ghost, and the dragged one plainly.
 *
 * `draggedWorkPackageId` names the work package the gesture picked up; `undefined` clears the
 * treatment, which is what releasing does. The class is toggled on the cards already rendered rather
 * than handed to the card when it is built, because the card's own content is rebuilt by FullCalendar
 * whenever the event changes and a rebuild would drop a class the gesture had set.
 */
function applyGhostedCards(calendar:Calendar|null, draggedWorkPackageId:string|undefined):void {
  calendar?.el
    .querySelectorAll<HTMLElement>(`.${CARD_CLASSES}[data-work-package-id]`)
    .forEach((card) => {
      const ghosted = draggedWorkPackageId !== undefined
        && card.dataset.workPackageId !== draggedWorkPackageId;

      card.classList.toggle(CARD_GHOSTED_CLASS, ghosted);
    });
}

/** Whether the status the work package is in is one the status list reports as closed. */
function isStatusClosed(
  workPackage:PlannerCalendarWorkPackage,
  closedStatusIds:ReadonlySet<string>,
):boolean {
  const statusId = lastPathSegment(workPackage.status?.href);

  return statusId !== undefined && closedStatusIds.has(statusId);
}

/** The footer, its add control and the dropzone, class for class as the replaced template drew them. */
const FOOTER_CLASSES = 'op-team-planner--footer';
const ADD_ASSIGNEE_ROW_CLASSES = 'op-team-planner--add-assignee';
const DROPZONE_CLASSES = 'op-team-planner--remove-dropzone';
const DROPZONE_ACTIVE_CLASS = 'op-team-planner--remove-dropzone_active';
const DROPZONE_FORBIDDEN_CLASS = 'op-team-planner--remove-dropzone_forbidden';
const DROPZONE_LABEL_CLASSES = 'op-team-planner--dropzone-label';
const EMPTY_STATE_CLASSES = 'op-team-planner--no-data';
const EMPTY_STATE_IMAGE_CLASSES = 'op-team-planner--empty-state-image';

/** The calendar host's classes: the tag keeps the name the replaced Angular host element had. */
const CALENDAR_HOST_CLASSES = 'op-team-planner--calendar fc-scroller';

/**
 * The modifier the host carries while the planner draws no lane.
 *
 * `_team_planner.sass` hides the scrollgrid's body and footer for it, which is what keeps an empty
 * planner from drawing its empty grid behind the blankslate standing in the same place.
 */
const CALENDAR_EMPTY_CLASS = 'op-team-planner--calendar_empty';

/**
 * The notice the replaced template always rendered under the timeline.
 *
 * It carries the one message that is not about a lane or a card: that the query matched more work
 * packages than the timeline draws, which the calendar shows in the same element.
 */
const CALENDAR_NOTIFICATION_CLASSES = 'op-wp-calendar--notification';

/**
 * The tag of the timeline host.
 *
 * The page object waits for a literal `full-calendar` node inside the calendar pane, because that is
 * the element the Angular `@fullcalendar/angular` component rendered, so the React host keeps the tag
 * name. It is created through `createElement` rather than as a JSX tag because React's typings
 * enumerate the HTML tags and this one is not among them; declaring it project-wide would put a
 * second copy of that declaration beside the one the chrome hosts.
 */
const CALENDAR_HOST_TAG = 'full-calendar';

/** The view that hides the days nobody works, which is the one the configuration's week defines. */
const WORK_WEEK_VIEW_TYPE = 'resourceTimelineWorkWeek';

/** The page's own hooks on the calendar pane. */
const CALENDAR_PANE_CLASSES = 'op-team-planner--calendar-pane';
const CALENDAR_PANE_SELECTOR = 'op-team-planner--calendar-pane';

/** The keys of the messages this file shows. No key is added by this work. */
const NO_DATA_KEY = 'js.team_planner.no_data';
const DRAG_HERE_KEY = 'js.team_planner.drag_here_to_remove';
const CANNOT_DRAG_HERE_KEY = 'js.team_planner.cannot_drag_here';
const NON_WORKING_DAY_KEY = 'js.team_planner.cannot_drag_to_non_working_day';
const SUCCESS_KEY = 'js.notice_successful_update';
const DETAILS_KEY = 'js.button_open_details';
/**
 * What the card's status pill tells a reader it does.
 *
 * The replaced `wp-status-button` carried this key on the button and left its visible text hidden
 * from the reader, because the status name alone states neither the action nor the field it changes.
 */
const EDIT_STATUS_KEY = 'js.label_edit_status';
const INTERNAL_ERROR_KEY = 'js.error.internal';
/** What a failed read of the status list reports when the failure carries no message of its own. */
const STATUSES_FAILURE_KEY = 'js.hal.error.general';
/** What the notice says when the query matched more work packages than the timeline draws. */
const TOO_MANY_RESULTS_KEY = 'js.calendar.too_many';

/** The path a work package is opened at in the full view, built as the Angular path helper built it. */
function workPackageFullPath(id:string):string {
  return `${window.appBasePath ?? ''}/work_packages/${id}`;
}

/** The asset path of an image, as the Angular `imagePath` helper builds it. */

/** The object view of a value whose shape is not known yet. */
function recordOf(value:unknown):Record<string, unknown>|undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** A field of an API document, with its absent and its empty form both read as "not sent". */
function textOf(value:unknown):string|undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** An id in the string form the card, the lane and the write path compare. */
function idOf(value:unknown):string|undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }

  return textOf(value);
}

/** The title and the address of a related resource, as a card and a lane read them. */
function linkedSummary(resource:unknown, rel:string):{ name?:string; href?:string }|undefined {
  const link = findLink(resource, rel);

  if (link === undefined) {
    return undefined;
  }

  const name = textOf(link.title);
  const href = textOf(link.href);

  return name === undefined && href === undefined ? undefined : { name, href };
}

/**
 * The last segment of an address, which is the id a relation's `href` ends with.
 *
 * The API names a related resource by its address alone — `…/statuses/1` — so the id a card compares
 * is read off the address, the way the calendar lane reads the type id of its events. An absent or
 * empty address states no id.
 */
function lastPathSegment(href:string|undefined):string|undefined {
  const segments = textOf(href)?.split('/').filter((segment) => segment !== '') ?? [];

  return segments.length === 0 ? undefined : segments[segments.length - 1];
}

/**
 * Whether a work package carries a single date instead of an interval.
 *
 * The Angular planner asked the schema cache, which the React layer cannot reach without one schema
 * request per work package. `date` is the attribute only a milestone has, and the replaced
 * `eventDate()` read the same attribute once the schema had said so.
 */
export function isMilestoneWorkPackage(workPackage:PlannerCalendarWorkPackage):boolean {
  return textOf(workPackage.date) !== undefined;
}

/**
 * Whether the API lets this work package's dates be changed — the port of
 * `OpWorkPackagesCalendarService#dateEditable`.
 *
 * A work package is changed only when the API publishes an update relation for it, it schedules
 * itself and its status is not read-only: a parent derives its dates from its children, so neither
 * dragging nor resizing it means anything, and a read-only status refuses every attribute change even
 * though the update relation is published for the permission the user holds. The per-attribute schema
 * check the Angular service performed is not reachable from a document, so those three facts stand in
 * for it — and a change the schema would refuse still meets the form endpoint before anything is
 * written, which refuses it and rolls it back.
 */
export function workPackageDateEditable(workPackage:PlannerCalendarWorkPackage):boolean {
  const updatable = workPackage._links?.update ?? workPackage._links?.updateImmediately;
  const schedulesItself = workPackage.isLeaf === true || workPackage.scheduleManually === true;

  return workPackage.readOnly !== true && Boolean(updatable) && schedulesItself;
}

/** Whether the length of the event may be changed, which a milestone's one date cannot be. */
export function workPackageDurationEditable(workPackage:PlannerCalendarWorkPackage):boolean {
  return workPackageDateEditable(workPackage) && !isMilestoneWorkPackage(workPackage);
}

/**
 * Whether the event may be dropped on another lane — the port of the Angular planner's
 * `eventResourceEditable`, which asked the schema whether `assignee` was writable.
 *
 * That is not readable from a document, so the update relation decides it, and only that: a change of
 * assignee is not a change of dates. A parent whose dates are derived from its children may still be
 * handed to somebody else — the replaced planner allowed exactly that, and refused only a drop on a
 * work package the user may not update at all, or one whose status is read-only.
 */
export function workPackageResourceEditable(workPackage:PlannerCalendarWorkPackage):boolean {
  const updatable = workPackage._links?.update ?? workPackage._links?.updateImmediately;

  return workPackage.readOnly !== true && Boolean(updatable);
}

/** The address of the principal the work package is assigned to, if it is assigned at all. */
function assigneeHrefOf(workPackage:PlannerWorkPackage):string|undefined {
  const href = workPackage.assignee?.href;

  return textOf(href);
}

/**
 * The calendar event of one assigned work package — the port of `mapToCalendarEvents`.
 *
 * A work package without an assignee has no lane to be drawn in and is skipped, which is the whole
 * of what the planner lists: a work package is on the timeline because somebody is assigned to it.
 * FullCalendar reads an event's `end` as exclusive, so a work package due on the 12th ends on the 13th
 * and covers the 12th alone. The event id names the pair, as it did before, so the same work package
 * assigned to two people is two events rather than one.
 *
 * The title is the raw subject: FullCalendar renders it as text, so a subject that looks like markup
 * stays literal.
 */
export function mapWorkPackageToEvent(workPackage:PlannerCalendarWorkPackage):PlannerEventInput|undefined {
  const assigneeHref = assigneeHrefOf(workPackage);

  if (assigneeHref === undefined) {
    return undefined;
  }

  const milestone = isMilestoneWorkPackage(workPackage);
  // A milestone's single date is both ends; otherwise the due date is the fallback for a work package
  // that carries no start. A work package with neither has no day to occupy and no event to draw.
  const start = milestone ? textOf(workPackage.date) : (textOf(workPackage.startDate) ?? textOf(workPackage.dueDate));
  const due = milestone ? textOf(workPackage.date) : (textOf(workPackage.dueDate) ?? textOf(workPackage.startDate));

  if (start === undefined || due === undefined) {
    return undefined;
  }

  const durationEditable = workPackageDurationEditable(workPackage);
  const resourceEditable = workPackageResourceEditable(workPackage);
  /*
   * The days a work package whose dates may not change is pinned to.
   *
   * The replaced planner's `eventConstraints` did exactly this: a work package whose duration is not
   * editable and that is no milestone keeps the dates it has, so FullCalendar refuses to move it in
   * time while still letting it be handed to another assignee — a parent derives its dates from its
   * children, so dragging one only led to a form that refused the change. The resource half of that
   * constraint needs nothing here: `resourceEditable` already states it.
   */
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

/**
 * The values a gesture asks the work package to take — the port of
 * `OpWorkPackagesCalendarService#updateDates`.
 *
 * `dates` are the event's two ends as FullCalendar reports them, so `end` is exclusive and the due
 * date is the day before it. The three kinds are the three the replaced service distinguished:
 *
 * - a resize sets both ends, because the user dragged one of them;
 * - a move keeps the length the work package has — the duration when it has one, so a package can be
 *   moved across non-working days without its work changing — and writes only the end it holds, so a
 *   work package with a due date but no start date keeps that shape;
 * - a drop from the add-existing pane sets the start date and the duration, which is all a work
 *   package that was never on the timeline has to say.
 *
 * A milestone is always written as the pair, since its single date is both ends. The assignee travels
 * with the change whenever the lane it was dropped on differs from the one it came from.
 */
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

/** The dates a move inside the timeline writes, in the shape the work package already has. */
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

/** The assignee change a drop on another lane carries, or `undefined` when the lane is unchanged. */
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

/**
 * The elements of a work package collection, each read as the planner draws it.
 *
 * An element this file cannot draw a card for is left out rather than half-read: a work package
 * without an id could not be written to and one without a subject could not be told from the next.
 * A collection that is not a collection throws, and the caller reports it.
 */
export function readWorkPackages(collection:unknown):PlannerCalendarWorkPackage[] {
  return extractCollection<unknown>(collection).reduce<PlannerCalendarWorkPackage[]>((workPackages, element) => {
    const workPackage = readWorkPackage(element);

    if (workPackage !== undefined) {
      workPackages.push(workPackage);
    }

    return workPackages;
  }, []);
}

/**
 * Whether the work package is a parent, read from the `children` relation the API publishes.
 *
 * The document carries no `isLeaf` member: the replaced resource computed it as "no child the
 * relation names" (`WorkPackageResource#isLeaf`), and the API publishes `children` exactly for the
 * work packages that have some. A parent derives its dates from its children, which is why the
 * planner must not let one be dragged or resized.
 */
function hasChildren(element:unknown):boolean {
  const links = recordOf(recordOf(element)?._links);
  const children = links?.children;

  return Array.isArray(children) && children.length > 0;
}

/** One work package of a collection, or `undefined` when it cannot be drawn. */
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

/**
 * The work package behind a card dropped out of the add-existing pane.
 *
 * FullCalendar's drag engine names the mirror after the card (`external-<id>`) and carries the
 * subject and the length of the drag, not the document, because the pane holds the document. The
 * drop therefore reads back what the gesture published: the id, the subject and the duration in days,
 * which is what a drop writes. An event that is not an external drag names no work package.
 */
function workPackageFromDroppedEvent(event:EventApi):PlannerCalendarWorkPackage|undefined {
  if (!event.id.startsWith(EXTERNAL_EVENT_ID_PREFIX)) {
    return undefined;
  }

  const id = event.id.slice(EXTERNAL_EVENT_ID_PREFIX.length);

  if (id === '') {
    return undefined;
  }

  // The drag carries the document the pane drew, which is the one the write is based on: its version
  // is what the API checks the change against. A drag from elsewhere carries none, and the id and the
  // title the mirror shows are then all the drop has to work with.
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

/** The days a dropped event covers, never less than one. */
function droppedDayCount(event:EventApi):number {
  const { start, end } = event;

  if (start === null || end === null) {
    return 1;
  }

  const days = Math.round((end.getTime() - start.getTime()) / MS_PER_DAY);

  return days > 0 ? days : 1;
}

/**
 * Whether a gesture would land on a day nobody works, which the planner refuses.
 *
 * A work package set to ignore non-working days may be placed on one, as it may in the Angular
 * planner; everything else is rejected at the gesture and never sent. `end` is the event's inclusive
 * last day, so a resize that ends on a day nobody works is refused as well as one that starts there.
 */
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

/**
 * Whether a click asks the browser for something other than navigation in this page.
 *
 * A ctrl-, shift- or meta-click and the middle button all mean "somewhere else": a new tab, a new
 * window, or the browser's own handling. The replaced planner refused every one of them before it
 * opened anything (`isClickedWithModifier`), so a card behaves the same way here.
 */
function isClickedWithModifier(event:MouseEvent):boolean {
  return event.ctrlKey || event.shiftKey || event.metaKey || event.button === 1;
}

/**
 * Whether the page has a split view open.
 *
 * A click on a card opens a work package only while one is open, which is the rule the replaced
 * planner applied (`openSplitView(id, onlyWhenOpen)`): without a split view the card is a list entry
 * the info button opens, not a link that navigates away from the planner.
 */
function splitViewOpen():boolean {
  return window.location.pathname.includes('/details/');
}

/** A `YYYY-MM-DD` day in the viewer's own time zone, which is the day the user sees. */
function localDayKey(date:Date):string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${String(date.getFullYear()).padStart(4, '0')}-${month}-${day}`;
}

/**
 * A `YYYY-MM-DD` key moved by whole days, in UTC so the key does not move with the viewer's zone.
 *
 * A key that cannot be parsed is handed back as it arrived rather than replaced by an invented date.
 */
function shiftDayKey(dayKey:string, days:number):string {
  const date = new Date(`${dayKey.slice(0, 10)}T00:00:00Z`);

  if (Number.isNaN(date.getTime())) {
    return dayKey;
  }

  date.setUTCDate(date.getUTCDate() + days);

  return date.toISOString().slice(0, 10);
}

/** The day after a key, which is the exclusive end an all-day event of one day carries. */
function dayAfter(dayKey:string):string {
  return shiftDayKey(dayKey, 1);
}

// Empty lists with one identity each, so a mount that has loaded nothing hands its consumers the same
// array on every render instead of a new one.
const NO_WEEKDAYS:WeekdayLike[] = [];
const NO_NON_WORKING_DAYS:NonWorkingDayLike[] = [];
const NO_WORK_PACKAGES:PlannerCalendarWorkPackage[] = [];
const NO_CLOSED_STATUSES:ReadonlySet<string> = new Set();
const EMPTY_WORK_PACKAGE_COLLECTION:PlannerWorkPackageCollection = {
  workPackages: NO_WORK_PACKAGES, count: 0, total: 0,
};

/** What the configured working week reads as. */
export interface PlannerWeekdaysResult {
  /** The configured weekdays, empty until the request has answered. */
  weekdays:WeekdayLike[];
  isLoading:boolean;
  error?:unknown;
}

/**
 * The configured working week, which decides the days the work-week view hides and shades.
 *
 * One request for the life of the mount, cached under the shared key so a second view on the page
 * asks for it again only after it has gone stale. The request carries nothing of the page: it is the
 * same list for every user.
 */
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

/** What the status list reads as: the ids of the statuses that close a work package. */
export interface PlannerStatusesResult {
  /** The statuses the API reports as closed, empty until the request has answered. */
  closedStatusIds:ReadonlySet<string>;
  isLoading:boolean;
  error?:unknown;
}

/**
 * The statuses that close a work package, which is what makes a card read as closed.
 *
 * One request for the life of the mount, cached under the shared key, exactly as the replaced planner
 * read the collection once and looked a card's status up in it (`isStatusClosed`). Nothing about the
 * answer belongs to the page: the list is the same for every user. A failed read leaves every card
 * un-closed; the caller reports it.
 */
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

/**
 * The ids of the statuses a collection reports as closed.
 *
 * The id a card compares is taken from the document's own id and from the last segment of its self
 * address, so a payload that states either alone is understood; a status the API does not mark closed
 * contributes nothing.
 */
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

/** What the non-working days of the visible window read as. */
export interface PlannerNonWorkingDaysResult {
  nonWorkingDays:NonWorkingDayLike[];
  isLoading:boolean;
  error?:unknown;
}

/**
 * The non-working days of the years the visible window touches.
 *
 * The whole year is asked for rather than the window, which is what the Angular day service did, so
 * paging the timeline from one week to the next stays inside one answer instead of re-asking for every
 * adjacent week. Nothing is requested until the calendar has reported a window.
 */
export function usePlannerNonWorkingDays(startDate?:Date, endDate?:Date):PlannerNonWorkingDaysResult {
  const range = nonWorkingYearRange(startDate, endDate);

  const query = useQuery({
    queryKey: [...queryKeys.nonWorkingDays(), range?.from ?? null, range?.to ?? null],
    enabled: range !== null,
    queryFn: async ({ signal }):Promise<NonWorkingDayLike[]> => {
      // `enabled` keeps this unreachable without a range; the guard keeps the function total.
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

/**
 * The work packages of the window the timeline draws, for the query the page resolved.
 *
 * The request keeps every filter the user set and replaces only `datesInterval`, so the planner shows
 * the same work packages the list view of that query shows, limited to the days on screen and capped
 * at the one page the timeline draws — which is the request the replaced service sent. Nothing is
 * fetched before the calendar has reported a window, and a failed request surfaces as `error` while
 * the calendar keeps its grid, its navigation and its empty state.
 */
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
    /*
     * The window the timeline draws changes when the working week arrives, and every window is a request
     * of its own. Keeping the answer already drawn while the next one is on its way is what stops the
     * cards leaving the timeline in between: a lane that emptied and filled again on every window change
     * would be a flash of nothing where the user's work packages were, and the page object would be
     * reading a grid that has no events in it.
     */
    placeholderData: (previous:PlannerWorkPackageCollection|undefined) => previous,
    queryFn: async ({ signal }):Promise<PlannerWorkPackageCollection> => {
      // `enabled` keeps this unreachable without a window; the guard keeps the function total.
      if (props === null) {
        return EMPTY_WORK_PACKAGE_COLLECTION;
      }

      const payload = await apiGet<unknown>(
        // The query's own bookkeeping filter is left out of the collection request, exactly as the calendar
        // leaves it out: the API evaluates `manualSort` against that query's ordered work packages, which a
        // plain collection request carries no context for, so the whole window would answer `total: 0` and
        // the planner would draw no card for a query that lists work packages everywhere else.
        workPackagesPath(queryParamsFromProps(collectionQueryProps(props)), projectId ?? null),
        { signal },
      );
      const workPackages = readWorkPackages(payload);

      // The counts travel with the elements because the answer may be capped, and a capped answer is
      // what the truncation notice warns about; the replaced service read the same two members.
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

/** One window's answer: the work packages drawn from it, and how many the query matched. */
interface PlannerWorkPackageCollection {
  workPackages:PlannerCalendarWorkPackage[];
  /** The elements in this answer. */
  count:number;
  /** How many the query matched, which may be more than were sent. */
  total:number;
}

/** The counts of an answer, read the way the calendar reads them: an unstated one is the element count. */
function collectionCounts(payload:unknown, elements:number):{ count:number; total:number } {
  const counts = recordOf(payload);
  const count = countOf(counts?.count) ?? elements;

  return { count, total: countOf(counts?.total) ?? count };
}

/** A number a collection states, or `undefined` when it states none. */
function countOf(value:unknown):number|undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * How many results the timeline did not draw, or `null` when it drew all of them.
 *
 * The condition is `count < total`, not "the page is full": a query that matched exactly the cap has
 * nothing left out and must not be reported as truncated. The calendar's lane reads its own answer the
 * same way, and the notice both views show is the same message.
 */
function hiddenResultCount(collection:PlannerWorkPackageCollection|undefined):number|null {
  if (collection === undefined || collection.total <= collection.count) {
    return null;
  }

  return collection.total;
}

/** A half-open window of days, as the timeline reports one. */
interface PlannerDayWindow {
  /** The first visible day, `YYYY-MM-DD`. */
  from:string;
  /** The day after the last visible day. */
  to:string;
}

/** A closed range of years, `YYYY-MM-DD` at both ends. */
interface PlannerYearRange {
  from:string;
  to:string;
}

/** The window's two day keys, or `null` while the timeline has reported none. */
function plannerWindow(startDate?:Date, endDate?:Date):PlannerDayWindow | null {
  const from = realDate(startDate);
  const to = realDate(endDate);

  if (from === null || to === null) {
    return null;
  }

  return { from: localDayKey(from), to: localDayKey(to) };
}

/** The non-working days request's range: the window's first year to its last. */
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

/** The date itself when it is a real one, `null` for a missing or invalid date. */
function realDate(date?:Date):Date | null {
  if (date === undefined || Number.isNaN(date.getTime())) {
    return null;
  }

  return date;
}

/**
 * The header of one assignee's lane: the principal's avatar and name, and the control that removes them.
 *
 * It is rendered as its own React tree rather than as markup FullCalendar parses, because the remove
 * control is the peer component that knows how to address itself, and the lane header is the only
 * place the planner shows a name it does not control.
 */
interface PrincipalLaneHeaderProps {
  principal:PlannerPrincipal;
  /** Whether the name is left out, which is what keeps the header inside the narrow mobile column. */
  hideName:boolean;
  onRemove:(href:string) => void;
}

/** The tag of the principal element the Angular app registers; it renders the avatar and the name. */
const PRINCIPAL_TAG = 'opce-principal';

/**
 * The type a principal's address names, in the form the principal element reads.
 *
 * The relation's collection segment decides it — `/api/v3/users/6` is a user, `/api/v3/groups/3` a
 * group — which is the same reading the element's own `typeFromHref` performs. An address naming a
 * collection this does not know states no type, and the element reads the rest from the name.
 */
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

/**
 * The inputs the principal element reads, serialised the way it reads them.
 *
 * The element parses its declared inputs from `data-*` attributes as JSON, once, when it is created —
 * `populateInputsFromDataset` — which is the convention the planner's own autocompleter is hosted by.
 * The serialised principal therefore doubles as the element's React key: inputs that change reach it as
 * a new element rather than being ignored.
 */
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
        // The element is created through `createElement` rather than as a JSX tag because React's
        // typings enumerate the elements the chrome declares, and this one is the planner's.
        createElement(PRINCIPAL_TAG, {
          ...principalElementProps(principal, hideName),
          className: LANE_PRINCIPAL_CLASSES,
        })
      }
      <AssigneeRemoveButton principal={principal} onRemove={onRemove} />
    </div>
  );
}

/** What a card's controls do, read from the mounted planner at the moment a card is rendered. */
interface CardActions {
  /** The localised name of the action that opens the work package. */
  detailsLabel:string;
  /**
   * The localised name of the action that edits the work package's status.
   *
   * Read here rather than in the card so the card's builder stays a builder: every message it writes
   * comes from the mounted planner, exactly as `detailsLabel` does.
   */
  editStatusLabel:string;
  open(workPackageId:string, mode:'split' | 'full'):void;
  /**
   * Opens the work package's context menu where the pointer asked for it.
   *
   * The replaced card answered a right-click with `WorkPackageViewContextMenu`; the grid around it
   * kept the browser's own menu, and so does this card's host.
   */
  openContextMenu(workPackage:PlannerCalendarWorkPackage, anchor:ContextMenuAnchor):void;
  /**
   * The work packages whose status closes them, which the card reads to mark itself closed.
   *
   * The status list arrives on a request of its own, so the card is handed the answer current at the
   * moment it is built rather than reading a list the planner may not have loaded yet.
   */
  closedWorkPackageIds:ReadonlySet<string>;
}

/**
 * The band across the card's top that carries the type colour.
 *
 * The replaced planner highlighted its cards by type, and the pair `__hl_background __hl_type_<id>` is
 * what `app/views/highlighting/styles.css.erb` and `global_styles/layout/_colors.sass` turn into that
 * colour — the same pair `Highlighting.backgroundClass('type', id)` produced. A work package whose
 * document names no type id leaves the band unpainted rather than ending its class in an underscore.
 */
function createTypeHighlightNode(workPackage:PlannerCalendarWorkPackage):HTMLElement {
  const band = document.createElement('div');
  const typeId = lastPathSegment(workPackage.type?.href);

  band.className = typeId === undefined
    ? CARD_HIGHLIGHT_CLASSES
    : `${CARD_HIGHLIGHT_CLASSES} __hl_background __hl_type_${typeId}`;

  return band;
}

/**
 * The card's status pill, in the wrapper the replaced card always drew.
 *
 * The replaced card drew the baseline wrapper on every card and put the `wp-status-button` inside it
 * only while the work package had a status, so the wrapper is drawn either way and the pill alone is
 * conditional. The button carries the pair `__hl_background __hl_status_<id>`, which
 * `app/views/highlighting/styles.css.erb` and `global_styles/layout/_colors.sass` turn into the status
 * colour — the same pair the band carries for the type, and what lets a lane's New, In progress and
 * Scheduled cards be told apart without reading a tooltip. A document that names no status id leaves
 * the pill the sheet's own colour rather than ending its class in an underscore.
 *
 * A press on the pill opens the work package's split view. The replaced pill opened the status editor
 * where it stands, which belongs to the work package's own editing surface; this view keeps no inline
 * editor, so the pill asks for the split view that carries the status field, the same request its
 * details button makes (AAP 0.13 B8). Stopping the press here keeps one press from opening it twice.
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
  // The button says what it does; the name inside it is decoration on top of that statement.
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

/**
 * The nodes of one event's card — the port of the `wp-single-card` the replaced template rendered.
 *
 * FullCalendar's content generators take DOM nodes rather than React elements, so the card is built
 * node by node. Every value the API supplied — the subject, the id, the project's name, the status's
 * name — is assigned as text, so nothing a user typed is ever parsed as markup.
 *
 * A click on the card opens the work package only while a split view is already open; the info button
 * always opens it, which is the pair of gestures the replaced planner distinguished. A double click
 * opens the work package's own page.
 */
function createEventCardNodes(workPackage:PlannerCalendarWorkPackage, actions:CardActions):Node[] {
  const card = document.createElement('div');

  // The classes the replaced card carried in the planner: the planner draws inline cards, and an
  // inline card of this view lies horizontally in its lane. `_draggable` is deliberately not one of
  // them: the replaced planner never set wp-single-card's `draggable` input, so producing it would be
  // a visual difference rather than a restoration. `_closed` and `_ghosted` follow below, because both
  // describe state the card learns after it is drawn.
  card.className = [
    CARD_CLASSES,
    `${CARD_CLASSES}-${workPackage.id}`,
    `${CARD_CLASSES}_inline`,
    `${CARD_CLASSES}_horizontal`,
  ].join(' ');
  card.dataset.workPackageId = workPackage.id;
  // Both selectors the replaced card published: the specs find a card by the first, the onboarding
  // tour walks to it by the second.
  card.dataset.testSelector = CARD_CLASSES;
  card.dataset.tourSelector = CARD_CLASSES;
  card.setAttribute('role', 'button');
  card.tabIndex = 0;
  card.title = `${workPackage.subject} (${workPackage.status?.name ?? ''})`;
  applyCardSelection(card, workPackage);
  applyCardClosed(card, workPackage.id, actions.closedWorkPackageIds);

  card.addEventListener('click', (event:MouseEvent) => {
    // A modified click follows the id anchor into a new tab, as it did in the replaced planner, where
    // both card entry points returned early on one; opening the split view as well would take the page
    // the user is reading with it.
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

    // The id anchor is a link, and the replaced card kept the browser's own menu on hrefs; every other
    // node of the card answers with the work package's menu instead.
    if (event.target instanceof Element && event.target.closest(`.${CARD_STATE_LINK_CLASS}`) !== null) {
      return;
    }

    // Only the card takes the browser's menu away: a right-click on the grid itself still opens it.
    event.preventDefault();
    actions.openContextMenu(workPackage, { x:event.clientX, y:event.clientY });
  });
  card.addEventListener('keydown', (event:KeyboardEvent) => {
    // A card is a button: the two keys a button answers open the work package the way a click does.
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
    // The card underneath would open the same work package; one press must not open it twice.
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
  // The pill holds the grid's first area, which is empty without it: the id and the project's name
  // follow it on the same row, as they did on the replaced card.
  content.append(createStatusPillNode(workPackage, actions), projectName, idLink, subjectLine);
  // The band is the card's first child, which is where the replaced card kept it.
  card.append(createTypeHighlightNode(workPackage), actionsRow, content);

  return [card];
}

/**
 * The nodes of an event that carries no document: the drag mirror of a card dragged out of the
 * add-existing pane.
 *
 * The mirror follows the pointer, so what it shows is what the user is about to drop; the subject is
 * what keeps the gesture readable.
 */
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

/**
 * The nodes of one skeleton event, which the loading state draws in place of a card.
 *
 * The replaced view rendered `op-wp-loading-skeleton`, whose own template is a content-loader SVG: two
 * bars inside a box, shaped by the `viewBox` the skeleton payload carries. Drawing that shape here is
 * what keeps the placeholder as tall, as rounded and as empty-looking as it was — the sass rule that
 * sizes the placeholder's `svg` has nothing to apply to otherwise. The frame is stated in the same
 * percentages as the replaced template, so it stretches with the event it fills.
 */
export function createSkeletonEventNodes(viewBox:string|undefined):Node[] {
  const placeholder = document.createElement('div');

  placeholder.className = 'op-team-planner--wp-loading-skeleton';

  const box = document.createElement('div');

  box.className = 'op-wp-loading-skeleton';

  const frame = document.createElementNS(SVG_NAMESPACE, 'svg');

  frame.setAttribute('viewBox', viewBox ?? DEFAULT_SKELETON_VIEW_BOX);
  // The bars fill the event rather than keeping the frame's proportions, which is what a placeholder
  // that stretches with the timeline needs.
  frame.setAttribute('preserveAspectRatio', 'none');
  frame.setAttribute('aria-hidden', 'true');
  frame.append(createSkeletonBar('20%', '0'), createSkeletonBar('100%', '40%'));
  box.append(frame);
  placeholder.append(box);

  return [placeholder];
}

/** One bar of the loading placeholder: a rounded rect of the frame's width at a given height. */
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

/** The weekdays the configuration does not work, as the planner's options take them (1 = Monday). */
function nonWorkingWeekdays(weekdays:WeekdayLike[]):number[] {
  return weekdays.filter((weekday) => !weekday.working).map((weekday) => weekday.day);
}

/**
 * The days a view hides, which only the work-week view hides at all.
 *
 * The replaced planner overrode `hiddenDays` on the work-week view alone: that is what makes it a work
 * week, while the longer views draw the weekend too and mark it as days nobody works. The view name the
 * calendar is showing decides it, and the page object switches between those same names.
 */
function hiddenDaysForView(view:string, weekdays:WeekdayLike[]):number[] {
  return view === WORK_WEEK_VIEW_TYPE
    ? toFullCalendarHiddenDays(nonWorkingWeekdays(weekdays))
    : [];
}

/**
 * The lanes the timeline draws: one per assignee, in the order the query lists them, plus the lane that
 * searches for one more while it is open.
 *
 * A lane's id is the principal's own address, which is what the events pointing at it use and what the
 * feature specs address a lane by.
 */
function laneResources(principals:PlannerPrincipal[], showAddAssigneeLane:boolean):ResourceInput[] {
  const lanes:ResourceInput[] = principals.map((principal) => ({ id:principal.href, title:principal.name }));

  if (showAddAssigneeLane) {
    lanes.push({ id:NEW_ASSIGNEE_LANE_ID, title:'' });
  }

  return lanes;
}

/**
 * How long the planner waits before asking the grid again to make room for a lane's cards.
 *
 * A size update is what makes the grid re-measure its rows, and the grid ignores the ones it is asked
 * for in a burst — it allows ten of them per half second, which a page load fills by itself before the
 * cards are even drawn. A moment's wait outlives that burst and is short enough not to be seen.
 */
const LANE_MEASURE_INTERVAL_MS = 120;

/** How many of those asks a lane that still cannot show its cards is worth — about a second of them. */
const LANE_MEASURE_ATTEMPTS = 8;

/**
 * Whether a lane holds more card than the row the timeline drew for it.
 *
 * The timeline clips a lane to its row, and a card that does not fit is not just hidden: its text is
 * outside the lane's visible area, which is what a reader — and the feature specs, which read a
 * subject off a lane's own text — then cannot find. The cards live in the lane's
 * `.fc-timeline-events` box and the row is the `.fc-timeline-lane-frame` around it, so the two heights
 * are all this asks.
 */
function laneCannotShowItsCards(host:HTMLElement):boolean {
  return Array.from(host.querySelectorAll<HTMLElement>('.fc-timeline-lane')).some((lane) => {
    const row = lane.querySelector<HTMLElement>('.fc-timeline-lane-frame');
    const cards = lane.querySelector<HTMLElement>('.fc-timeline-events');

    return row !== null && cards !== null && cards.offsetHeight > row.offsetHeight;
  });
}

/**
 * Take out the events FullCalendar created from a card dropped out of the add-existing pane.
 *
 * A drop creates an event of its own, and the work package the server returns afterwards is drawn from
 * the source the query fills; leaving the created one behind would show the same work package twice.
 */
function removeDroppedEvents(calendar:Calendar):void {
  calendar.getEvents().forEach((event) => {
    if (event.id.startsWith(EXTERNAL_EVENT_ID_PREFIX)) {
      event.remove();
    }
  });
}

/**
 * The calendar instance as the background-event helpers beside this file declare it.
 *
 * Those helpers call three members of the library's `Calendar` and take the structural handle they
 * declare; passing the instance as it is keeps the conversion in one place instead of at each call.
 */
function asPlannerCalendar(calendar:Calendar):PlannerCalendarHandle {
  return calendar;
}

/** The window the timeline last reported, which is the range its events are fetched for. */
interface PlannerVisibleWindow {
  /** The first day the view draws. */
  start?:Date;
  /** The day after the last day the view draws, as FullCalendar reports it. */
  end?:Date;
}

/** No window is known before the timeline has rendered, so nothing is fetched until then. */
const NO_VISIBLE_WINDOW:PlannerVisibleWindow = {};

/** One work package a drag is moving, with what the dropzone may do with it. */
interface DraggingWorkPackage {
  /** The event the gesture picked up. */
  event:EventApi;
  /** The document behind it. */
  workPackage:PlannerCalendarWorkPackage;
  /** Whether the dropzone may remove it, which the API's own links decide. */
  canDrop:boolean;
}

/** One React tree mounted over a lane header FullCalendar asked for. */
interface LaneHeaderRoot {
  host:HTMLElement;
  root:Root;
}

/** Everything the callbacks registered on the calendar read, kept current by a render effect. */
interface PlannerRuntime {
  pageContext:PageContext;
  projectId?:string;
  /** The project the query document belongs to, which the add-assignee field searches in. */
  queryProjectId?:string;
  principals:PlannerPrincipal[];
  showAddAssigneeLane:boolean;
  /** Whether the screen is narrow, which the lane header leaves the principal's name out for. */
  isMobile:boolean;
  weekdays:WeekdayLike[];
  nonWorkingDays:NonWorkingDayLike[];
  /** The work packages whose status closes them, which a card reads when it is built. */
  closedWorkPackageIds:ReadonlySet<string>;
  detailsLabel:string;
  /** The localised name of the action the card's status pill performs. */
  editStatusLabel:string;
  isNonWorkingDay:(date:Date|string) => boolean;
  onAddAssignee:(principal:PlannerPrincipal) => void;
  onRemoveAssignee:(href:string) => void;
  onOpenWorkPackage:(workPackageId:string, mode:'split' | 'full') => void;
  /** Opens the context menu of the work package a card was right-clicked on. */
  onOpenContextMenu:(workPackage:PlannerCalendarWorkPackage, anchor:ContextMenuAnchor) => void;
  /** The principals one project lists as assignable, which a drag marks the other lanes by. */
  assignablesFor:(projectHref:string|undefined) => AssignablesAnswer;
  /** Reports a candidate read the add-assignee field's search was refused, through the page's toast. */
  reportAssigneeReadFailure:(error:unknown) => void;
}

/** The menu a card opened, and where the pointer was when it did. */
interface ContextMenuState {
  workPackage:PlannerCalendarWorkPackage;
  anchor:ContextMenuAnchor;
}

/** What one gesture asks the write path to send, and what to undo when it is refused. */
interface GestureWrite {
  workPackage:PlannerCalendarWorkPackage;
  changes:WorkPackageChangeValues;
  /** Puts the event back where the gesture found it. */
  revert:() => void;
}

/**
 * The Team Planner body: the resource timeline and the frame around it.
 *
 * The calendar is built once with `new Calendar(...)` and kept for the life of the mount, because every
 * gesture the page object drives — a drag, a resize, a drop from the pane, a release over the dropzone —
 * is held by the instance FullCalendar built. What changes afterwards is applied to that instance: the
 * work package source is replaced when the query answers, the lanes are replaced when the assignees do,
 * and the day-class hooks are reinstalled when the working week or the non-working days arrive. Each
 * callback reads the current props through {@link PlannerRuntime}, so re-registering options is never
 * needed to keep a handler up to date.
 */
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
   * The project the query document belongs to, which is the set its `assignee` values are validated
   * against.
   *
   * A planner page is not a project page, so the page context names no project for the add-assignee
   * field to search in; the query's own `project` link is what says which one its assignee filter
   * accepts. It is a separate value from `projectId`, which is what the work package request is scoped
   * by and is read from the page: this one only decides the candidate search.
   */
  const queryProjectId = lastPathSegment(findLink(query, 'project')?.href ?? undefined);

  // The date the URL asked for, read once: it is the view's starting point, not a value to follow. A
  // value that is not a `YYYY-MM-DD` day is dropped exactly as an unregistered `cview` is, because
  // FullCalendar parses `initialDate` while it is being constructed and a value it cannot parse throws
  // out of that constructor, leaving the boundary's raw message where the planner should be.
  const [initialDate] = useState(() => calendarDateOrUndefined(readUrlState().cdate));
  const [visibleWindow, setVisibleWindow] = useState<PlannerVisibleWindow>(NO_VISIBLE_WINDOW);
  const [dragging, setDragging] = useState<DraggingWorkPackage|null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState|null>(null);
  const [dropzoneHovered, setDropzoneHovered] = useState(false);
  const [calendar, setCalendar] = useState<Calendar|null>(null);

  const hostRef = useRef<HTMLDivElement|null>(null);
  const calendarRef = useRef<Calendar|null>(null);
  /*
   * The non-working weekdays the instance's `views` option was last built from.
   *
   * The working week answers after the first paint, and the instance is not rebuilt for it, so this is
   * what tells the effect below that the days it would hide have actually changed.
   */
  const appliedHiddenDays = useRef<string|null>(null);
  const laneHeaders = useRef(new Map<string, LaneHeaderRoot>());
  const reportedError = useRef<unknown>(undefined);
  /*
   * Whether a drag is under way right now.
   *
   * The lanes a drag marks are decided by an answer that arrives after it started, and that answer
   * outlives the gesture when the pointer is released first: the flag is what keeps a finished drag
   * from drawing shading nothing would then take away.
   */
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

  /*
   * The work packages the status list closes, by id.
   *
   * A card carries the closed treatment from this set, and the set is what the cards already drawn are
   * marked from when the list answers: the two requests are independent, so either can arrive first.
   */
  const { closedStatusIds } = statusesResult;
  const closedWorkPackageIds = useMemo(
    () => new Set(
      workPackages
        .filter((workPackage) => isStatusClosed(workPackage, closedStatusIds))
        .map((workPackage) => workPackage.id),
    ),
    [workPackages, closedStatusIds],
  );

  /*
   * The work packages the timeline draws, reported once per change of that set rather than once per
   * render: the page holds them in state and hands them to the pane, so an unstable report would
   * restart the pane's search on every render of the planner.
   */
  const renderedWorkPackageIds = useMemo(
    () => workPackages.map((workPackage) => workPackage.id),
    [workPackages],
  );
  const renderedWorkPackageKey = renderedWorkPackageIds.join(',');

  useEffect(() => {
    onRenderedWorkPackagesChange?.(renderedWorkPackageKey === '' ? [] : renderedWorkPackageKey.split(','));
  }, [onRenderedWorkPackagesChange, renderedWorkPackageKey]);
  // The placeholder rows stay until the timeline has a window and the first answer for it, which is what
  // "loaded" means to the page object: a full calendar and no placeholder left.
  const isLoading = visibleWindow.start === undefined
    || weekdaysResult.isLoading
    || nonWorkingDaysResult.isLoading
    || workPackagesResult.isLoading;

  const isNonWorkingDay = useCallback(
    (date:Date | string):boolean => isNonWorkingDayDate(date, weekdays, nonWorkingDays),
    [weekdays, nonWorkingDays],
  );

  // The assignability read a drag marks the lanes by. It asks the API only when a gesture needs the
  // answer, and the view's own query client keeps it for the gestures that follow.
  const { assignablesFor } = useAssignablePrincipals({ principals, queryProps, projectId });

  const detailsLabel = t(DETAILS_KEY);

  const editStatusLabel = t(EDIT_STATUS_KEY);

  /*
   * A failed request is reported once and the planner stays: the grid, its navigation and its empty
   * state remain usable, so a query the API refused is a message rather than a blank area.
   */
  useEffect(() => {
    const error = weekdaysResult.error ?? nonWorkingDaysResult.error ?? workPackagesResult.error;

    if (error === undefined || reportedError.current === error) {
      return;
    }

    reportedError.current = error;
    toast.showApiError(error, t(INTERNAL_ERROR_KEY));
  }, [weekdaysResult.error, nonWorkingDaysResult.error, workPackagesResult.error, t, toast]);

  /*
   * A status list that could not be read is reported once, and the cards stay un-closed: the timeline
   * itself has nothing to do with that request, so a failure there must not cost the view its grid.
   */
  const reportedStatusesError = useRef<unknown>(undefined);

  useEffect(() => {
    const error = statusesResult.error;

    if (error === undefined || reportedStatusesError.current === error) {
      return;
    }

    reportedStatusesError.current = error;
    toast.showApiError(error, t(STATUSES_FAILURE_KEY));
  }, [statusesResult.error, t, toast]);

  /*
   * A candidate read the field's own search was refused is reported from here, through the page's toast
   * host: the field is a React tree of its own over the lane header, and a toast host of its own would
   * draw the message inside that header rather than where the page's other messages appear.
   */
  const reportAssigneeReadFailure = useCallback((error:unknown):void => {
    toast.showApiError(error, t(INTERNAL_ERROR_KEY));
  }, [t, toast]);

  // The write path every gesture shares: form first, patch only if the form accepted it, and the cached
  // document restored when it did not. The event itself is put back by the caller, which owns it.
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const { changeDates } = useWorkPackageDateChange({
    projectId,
    onSuccess:() => toast.showSuccess(t(SUCCESS_KEY)),
    onError:(error, message) => {
      // A conflicting modification is reported through the server's own banner, the way the replaced
      // planner reported it: the banner is where the reload the message asks for is offered. Anything
      // else, and a banner that could not be rendered, is reported as the API worded it.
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
      // What the event was drawn at, so a failure reports the values the work package is back at even
      // though this view holds no per-work-package cache entry.
      previous:changeValuesOf(gesture.workPackage),
      lockVersion:gesture.workPackage.lockVersion,
    }).catch((error:unknown) => {
      // The message belongs to the write hook, which has already raised it; undoing the gesture is all
      // that is left, and only the caller knows what it moved. A cancelled write is left alone: nothing
      // failed, and the view that showed the gesture is going away.
      if (!isCancellation(error)) {
        gesture.revert();
      }
    });
  }, [changeDates]);

  /** Open the work package's context menu where the card was right-clicked. */
  const onOpenContextMenu = useCallback(
    (workPackage:PlannerCalendarWorkPackage, anchor:ContextMenuAnchor):void => {
      setContextMenu({ workPackage, anchor });
    },
    [],
  );

  const closeContextMenu = useCallback(():void => {
    setContextMenu(null);
  }, []);

  /*
   * The current props, in one place the callbacks registered on the calendar read through.
   *
   * The calendar keeps the callbacks it was built with, so a callback that closed over the props of its
   * mount would drag and write with stale assignees. Declared before every effect that renders into the
   * calendar, so the fields are current by the time a lane header or a card is built.
   */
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
   * A lane's id names its principal, so a lane that is not the add row, not one of the principals the
   * query names and not one of the placeholder rows is one the principals have not arrived for yet.
   * That lane used to render nothing at all, which left its cell empty for as long as the read took —
   * and a cell with no content is a cell FullCalendar measures as empty, so the row the header sits in
   * collapsed onto it and cut the label off when it did arrive. It draws the placeholder box instead,
   * at the height the settled header takes, so the row keeps its height through the wait.
   */
  const laneHeaderElement = useCallback((laneId:string):ReactElement|null => {
    const current = runtime.current;

    if (laneId === NEW_ASSIGNEE_LANE_ID) {
      // The lane's row outlives the search it was opened for: the diff that takes the row out waits for
      // the view's data, and a field left behind over that wait would answer the "add assignee" control
      // and the field's own lookups while the planner already holds the assignee it reported. The
      // header follows the flag instead, so the field is gone the moment the search is over.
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

    // The lane the principals have not arrived for: the placeholder the replaced template drew, so the
    // cell holds the settled header's height instead of collapsing.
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
   * Render one lane header's React tree into the node FullCalendar holds for it.
   *
   * The node and the root are created once per lane and kept, so a calendar re-render — which asks for
   * the header's nodes again — appends the node it already has instead of replacing it. Replacing it
   * would tear down whatever the user was doing inside the lane, a search term included.
   *
   * The render is scheduled, not flushed: React commits it on its own task, and it cannot be made
   * synchronous from here — every render of this tree starts inside the planner's own effects, and a
   * `flushSync` called there does not flush, it only reports that React is already rendering. The node
   * `laneHeaderHost` hands over therefore carries a placeholder box of the settled header's height
   * until that commit replaces it, which is what keeps FullCalendar's measurement of the row honest.
   */
  const renderLaneHeader = useCallback((laneId:string):void => {
    const entry = laneHeaders.current.get(laneId);

    if (entry !== undefined) {
      entry.root.render(laneHeaderElement(laneId));
    }
  }, [laneHeaderElement]);

  /**
   * Take one lane's header root down with the lane it belonged to.
   *
   * A lane that leaves the timeline leaves nothing behind: without this, the root would keep rendering
   * into a node FullCalendar has taken out of the document, and the controls inside that node — the
   * assignee search field above all — would answer a lookup while being invisible and detached from the
   * page they belong to. The unmount is deferred past the commit for the same reason the calendar's own
   * teardown defers it: React refuses to unmount a nested root while the tree that holds it renders.
   */
  const dropLaneHeader = useCallback((laneId:string):void => {
    const entry = laneHeaders.current.get(laneId);

    if (entry === undefined) {
      return;
    }

    laneHeaders.current.delete(laneId);

    // The node leaves the document with the lane: a field inside it must not answer a lookup for as
    // long as FullCalendar takes to drop the row it was drawn in.
    entry.host.remove();
    queueMicrotask(() => entry.root.unmount());
  }, []);

  /** The node FullCalendar appends for one lane's header, with its React root mounted over it. */
  const laneHeaderHost = useCallback((laneId:string):HTMLElement => {
    const existing = laneHeaders.current.get(laneId);

    if (existing !== undefined) {
      return existing.host;
    }

    const host = document.createElement('div');
    // The box the lane shows until the root's first commit draws the header over it. FullCalendar
    // measures the row as soon as it holds this node, and React's commit is a task away, so without
    // something in the node the cell would be measured empty and the row would settle at that empty
    // height while the lane kept its own — the disagreement the layout sheet's two height floors exist
    // to rule out. The first commit clears the node, so the box leaves with it and nothing has to time
    // its removal.
    const reservation = document.createElement('div');
    reservation.className = LANE_PLACEHOLDER_CLASSES;
    reservation.setAttribute('aria-hidden', 'true');
    host.append(reservation);

    const root = createRoot(host);

    laneHeaders.current.set(laneId, { host, root });
    // Rendered straight away rather than on the next commit: FullCalendar appends this node as soon as
    // it gets it, so an empty host would show as an empty lane until something else re-rendered.
    renderLaneHeader(laneId);

    return host;
  }, [renderLaneHeader]);

  const handleDatesSet = useCallback((arg:DatesSetArg):void => {
    const start = arg.view.activeStart;
    const end = arg.view.activeEnd;

    // The same window is reported again after an option change; keeping the object already in state
    // leaves the request keyed on the range that was already fetched.
    setVisibleWindow((current) => (
      current.start?.getTime() === start.getTime() && current.end?.getTime() === end.getTime()
        ? current
        : { start, end }
    ));

    /*
     * The date and the view the timeline shows are recorded in the URL, the way the replaced service
     * recorded them from its own `datesSet` handler: a reload, a shared link and browser-back all read
     * `cdate` and `cview` from there, and the page object asserts both. The writer skips the write when
     * the pair is already in the URL, and skips it entirely while a split view is open.
     */
    setViewState({ date: formatCalendarDate(arg.view.calendar.getDate()), view: arg.view.type });
  }, []);

  /** Open the split create form for the days the user selected on a lane. */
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

  /** Shade the days nobody works while a gesture is under way, so the user can see where not to drop. */
  const shadeNonWorkingDays = useCallback((workPackage:PlannerCalendarWorkPackage):void => {
    const instance = calendarRef.current;

    if (instance !== null && workPackage.ignoreNonWorkingDays !== true) {
      addBackgroundEvents(asPlannerCalendar(instance), runtime.current.isNonWorkingDay);
    }
  }, []);

  /**
   * Take the shading a gesture laid down back off the calendar.
   *
   * The events go through the calendar, and the grid is then read back: a shading node the calendar no
   * longer holds an event for is drawn by nothing and no later render will touch it again, which is
   * what a release landing inside FullCalendar's own end-of-gesture render leaves behind. Taking that
   * node out here is what keeps a lane from staying shaded for the rest of the page's life.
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
   * Mark the lanes the dragged work package cannot be moved to.
   *
   * The assignable principals of the work package's own project decide it: every lane whose principal
   * that project does not list gets a background event over the whole timeline, which is the visual aid
   * the replaced planner drew. The answer is asked for as the lanes fill, so the gesture marks them in
   * the same tick it picks the card up; an answer that has not arrived, or one the read failed to give,
   * leaves every lane unmarked rather than marking them on a guess.
   */
  const shadeUnassignableLanes = useCallback((workPackage:PlannerCalendarWorkPackage):void => {
    const instance = calendarRef.current;

    if (instance === null) {
      return;
    }

    // The answer is asked for as the lanes fill, so the gesture reads it here instead of waiting for it:
    // a shading that had to wait could be drawn for lanes the card has already been dragged past. An
    // answer that is not there yet marks nothing, which is the same restraint a failed read gets.
    const answer = runtime.current.assignablesFor(workPackage.project?.href);

    if (!answer.answered) {
      return;
    }

    const principalHrefs = runtime.current.principals.map((principal) => principal.href);
    const hrefs = unassignableLanePrincipalHrefs({ principalHrefs, assignable: answer.assignable });

    addUnassignableLaneBackgrounds(asPlannerCalendar(instance), { principalHrefs: hrefs });
  }, []);

  /** Shade the days nobody works as soon as a resize starts, which is when the user needs to see them. */
  const handleResizeStart = useCallback((arg:EventResizeStartArg):void => {
    const workPackage = (arg.event.extendedProps as PlannerEventProps).workPackage;

    if (workPackage !== undefined) {
      shadeNonWorkingDays(workPackage);
    }
  }, [shadeNonWorkingDays]);

  /** Record the work package a drag picked up, which the footer and the dropzone are drawn from. */
  const handleDragStart = useCallback((arg:EventDragStartArg):void => {
    if (arg.event.source?.id === PLANNER_SKELETON_SOURCE_ID) {
      return;
    }

    const workPackage = (arg.event.extendedProps as PlannerEventProps).workPackage;

    if (workPackage === undefined) {
      return;
    }

    // Without this the pointer keeps selecting the text under the mirror for the length of the drag.
    arg.el.style.pointerEvents = 'none';
    dragUnderWay.current = true;
    setDragging({
      event:arg.event,
      workPackage,
      canDrop:workPackageDateEditable(workPackage) && workPackageResourceEditable(workPackage),
    });
    // Everything the gesture is not moving reads as a ghost while it lasts, as the replaced planner's
    // `showAsGhost` did; the card it picked up stays as it was.
    applyGhostedCards(calendarRef.current, workPackage.id);
    shadeNonWorkingDays(workPackage);
    shadeUnassignableLanes(workPackage);
  }, [shadeNonWorkingDays, shadeUnassignableLanes]);

  /** Release the gesture's shading and the pointer-events FullCalendar set for the drag. */
  const handleDragStop = useCallback((arg:EventDragStopArg):void => {
    arg.el.style.removeProperty('pointer-events');
    dragUnderWay.current = false;
    setDragging(null);
    setDropzoneHovered(false);
    // Clearing the ghosts is unconditional: a release ends the gesture whatever the drop did with it.
    applyGhostedCards(calendarRef.current, undefined);
    clearShading();
  }, [clearShading]);

  /** Write the dates a resize produced, unless an end landed on a day nobody works. */
  const handleEventResize = useCallback((arg:EventResizeDoneArg):void => {
    const workPackage = (arg.event.extendedProps as PlannerEventProps).workPackage;

    if (workPackage === undefined) {
      return;
    }

    const dates = { start:arg.event.startStr, end:arg.event.endStr ?? arg.event.startStr };
    const dueDate = shiftDayKey(dates.end, -1);

    // A resize changes both ends, so both are checked: the one the user dragged and the one that stayed.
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

  /** Write the dates a drag moved an event to, unless it landed on a day nobody works. */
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

  /** Write the work package a card dropped out of the add-existing pane asks for, assigned to its lane. */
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

  /** The nodes FullCalendar draws for one event: a card, a drag mirror or a loading placeholder. */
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

  /** The node FullCalendar draws for one lane's header. */
  const handleResourceLabelContent = useCallback(
    (arg:ResourceLabelContentArg):{ domNodes:Node[] } => ({ domNodes:[laneHeaderHost(arg.resource.id)] }),
    [laneHeaderHost],
  );

  /*
   * Settle the lanes' heights on the cards the timeline draws in them.
   *
   * FullCalendar sizes each row to the tallest of the cell heights it measures, but it applies a
   * measurement only while every row it has marked unstable has reported itself stable again. A lane
   * that is replaced while its own measurement is in flight — the placeholder rows this planner swaps
   * for the assignees' own are exactly that — leaves its row in that set, and the measurements that
   * follow are then dropped: the rows keep the height of their assignee cell while the cards stacked in
   * a lane need far more, so a lane shows only its first card and the timeline's own scroller clips the
   * rest away. A forced size update recomputes the rows from the content in the DOM whatever that set
   * holds, which is what a window resize does to the same grid.
   *
   * One is asked for from every style and child change in the grid's tree, because the cards are drawn,
   * measured and laid out again over several of its own renders: a measurement taken with any but the
   * last of them still sees the lane as the previous one filled it. The check reads the lanes' heights,
   * so a change that left them fitting costs nothing, and one that did not is asked about again a
   * moment later, since a page load keeps the grid busy measuring long after its cards are drawn.
   */
  const laneMeasureFrame = useRef<number|null>(null);
  const laneMeasureTimer = useRef<number|null>(null);

  /** Stop whatever measurement the planner still has queued, for a planner that is going away. */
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

  /** Ask the grid for room for a lane's cards, and again a moment later while it has not made any. */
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

  /** Queue one check for the frame after a change to the grid's layout, never several at once. */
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
   * The calendar itself, built once per mount.
   *
   * Everything the instance is handed here is either fixed for the life of the mount — the initial view
   * and date the URL named, the callbacks, the sources — or applied to it afterwards by the effects
   * below: the query's events, the lanes, the day classes, the view, and the options the working week,
   * the device and the locale decide. Nothing rebuilds it, because a rebuild tears down the grid, every
   * lane header's React root and every event on it, and a rebuild after the user has navigated re-seeds
   * the view and the date from what the URL said at mount.
   */
  useEffect(() => {
    const host = hostRef.current;

    if (host === null) {
      return undefined;
    }

    const instance = new Calendar(host, {
      ...createPlannerCalendarOptions({
        // The work-week view hides the weekdays nobody works, which is what makes it a work week: the
        // replaced planner passed the same set of days, counted from Sunday the way FullCalendar counts
        // them, while the API numbers its weekdays from Monday. The working week may not have answered
        // yet, in which case the effect below hands the same option to the instance when it does.
        views:createPlannerViewOptions(t),
        initialView:currentView,
        initialDate,
        datesSet:handleDatesSet,
        locale:locale.locale,
        locales:FULL_CALENDAR_LOCALES,
        // The week starts on Sunday, as it did in the replaced planner: that planner passed
        // `ConfigurationService#startOfWeek()`, which reads a `startOfWeek` the configuration payload
        // never carries and so hands FullCalendar `undefined`, leaving FullCalendar's own Sunday. The
        // dates a drag lands on, the created work package's own day and every column the specs read
        // are all taken off that Sunday-first grid, so passing the page's week setting here would move
        // them by a day.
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

    // Every style and child change in the grid's tree is what candidates the check that keeps a lane
    // tall enough for its cards; `scheduleLaneMeasure` does the deciding.
    const laneLayout = new MutationObserver(scheduleLaneMeasure);

    laneLayout.observe(instance.el, {
      attributes: true,
      attributeFilter: ['style'],
      childList: true,
      subtree: true,
    });

    /*
     * Keep the day columns measured against the width the grid has now.
     *
     * FullCalendar sizes its columns from the width of the container it found while rendering, and it
     * does not measure that container again on its own: this planner is rendered inside a grid whose
     * "add existing" column takes a share of the page, so the width the timeline drew at is not the
     * width it sits in a moment later, and every column stays as wide as the wider page made it. A
     * gesture that lands on a day would then be counted against columns that no longer reach where the
     * header says they do.
     *
     * A size update is what re-measures the grid, and it is asked for on a width change alone: the rows
     * have their own measurement above, and a drag owns the grid until it is over.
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
      // The lane headers live in the calendar's own DOM, so their roots go with it. They are torn down
      // after this commit rather than inside it: React refuses to unmount a nested root synchronously
      // while the tree that holds it is still rendering.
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
    // Every callback is stable for the life of the mount and reads the current props through the runtime
    // ref, so the instance is built once and the options that arrive later are applied to it.
  }, [scheduleLaneMeasure]);

  /*
   * Keep the card of the open work package marked.
   *
   * Opening or closing the split view is a Turbo frame navigation: the address changes and the events
   * are not re-rendered, so the mark the card is created with would describe the page as it was when
   * the events arrived. The replaced card answered the same frame navigation, and so does this one.
   */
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
   * The work package events, replaced whenever the query's answer changes.
   *
   * The source is removed and added again rather than refetched: its events are an array the query
   * already holds, so there is nothing for FullCalendar to fetch. Events FullCalendar itself created
   * from a drop are taken out first, so the work package the server then returns is not drawn twice.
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
   * The lanes: the placeholder rows while the page loads, one row per assignee afterwards.
   *
   * Only the lanes that changed are touched. Removing every resource and adding them all back would
   * take each lane's header node out of the document and put it back, which is what made a search field
   * that was open at the time disappear from the page it belonged to; a lane that stays keeps the node
   * and the root it already has, and a lane that goes takes its root with it. The skeleton source goes
   * with the lanes, which is what takes the loading placeholder out of the DOM once the timeline has
   * something to show — the page object waits for exactly that absence.
   *
   * A read that is still running keeps the placeholder rows, because the assignees it answers with are
   * not known yet; it does not hold back the lanes the view already knows, and it never keeps a row the
   * view has closed. The add row closes the moment the search is over, and the lane it leaves behind is
   * the row the page object counts as an assignee.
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
   * The work week the configuration says, applied to the running instance when it arrives.
   *
   * The working week answers after the first paint, and the instance is not rebuilt for it: a rebuild
   * would tear down every lane header's React root, every event and the scroll position, and it would
   * re-seed the view and the date from what the URL said at mount. The days instead reach the calendar
   * through the one view option that hides them — the calendar refines `hiddenDays` into the date
   * profile of the view it builds, so the view it is showing is built once more from them, with no date
   * of its own, which is what keeps the user on the day they had navigated to. Only the work-week view
   * hides them: the longer views draw the days nobody works, marked rather than removed, as the
   * replaced planner's own view definitions did.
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

    // A view the page has not switched to yet is built by the effect below, from the option just set;
    // the view already showing has to be built again to take the new days.
    if (calendar.view.type === currentView) {
      calendar.changeView(currentView);
    }
  }, [calendar, currentView, weekdays]);

  /* The locale the page is in and the width the resource area takes, applied as they change. */
  useEffect(() => {
    if (calendar === null) {
      return;
    }

    calendar.setOption('locale', locale.locale);
    calendar.setOption('resourceAreaWidth', isMobile === true ? '60px' : '180px');
  }, [calendar, isMobile, locale.locale]);

  /* The day shading follows the working week and the non-working days as they arrive. */
  useEffect(() => {
    if (calendar === null) {
      return;
    }

    calendar.setOption('dayCellClassNames', (arg) => nonWorkingDayClassNames(arg, weekdays, nonWorkingDays));
    calendar.setOption('dayHeaderClassNames', (arg) => nonWorkingDayClassNames(arg, weekdays, nonWorkingDays));
    calendar.setOption('slotLaneClassNames', (arg) => nonWorkingDayClassNames(arg, weekdays, nonWorkingDays));
    calendar.setOption('slotLabelClassNames', (arg) => nonWorkingDayClassNames(arg, weekdays, nonWorkingDays));
  }, [calendar, weekdays, nonWorkingDays]);

  /*
   * The closed treatment follows the status list onto the cards already drawn.
   *
   * The list arrives on a request of its own, which may answer after the events are on screen; the
   * cards FullCalendar draws afterwards are marked as they are built. Toggling the one class leaves the
   * selection mark — including the one a later frame navigation re-applies — untouched.
   */
  useEffect(() => {
    calendar?.el
      .querySelectorAll<HTMLElement>(`.${CARD_CLASSES}[data-work-package-id]`)
      .forEach((card) => applyCardClosed(card, card.dataset.workPackageId ?? '', closedWorkPackageIds));
  }, [calendar, closedWorkPackageIds]);

  /* The lane headers follow the assignees and the add lane, without rebuilding the calendar. */
  useEffect(() => {
    laneHeaders.current.forEach((_entry, laneId) => renderLaneHeader(laneId));
  }, [
    principals, showAddAssigneeLane, isMobile, pageContext, projectId, queryProjectId, onAddAssignee,
    onRemoveAssignee, detailsLabel,
  ]);

  /* The view the page select chose, applied to the running instance. */
  useEffect(() => {
    if (calendar === null || calendar.view.type === currentView) {
      return;
    }

    calendar.changeView(currentView);
  }, [calendar, currentView]);

  // The document event the feature specs dispatch to open the create form, subscribed once per mount and
  // removed with it.
  useTeamPlannerSelectDate();

  // Nothing is empty until the page has finished loading: an empty state shown while the query is still
  // on its way would flicker past before the lanes it is standing in for arrive.
  const isEmpty = !isLoading && principals.length === 0 && !showAddAssigneeLane;
  const canRemoveDragged = dragging?.canDrop ?? false;
  const calendarHostClasses = isEmpty
    ? `${CALENDAR_HOST_CLASSES} ${CALENDAR_EMPTY_CLASS}`
    : CALENDAR_HOST_CLASSES;

  /** Remove the dragged work package from the planner: no assignee, no dates, so it leaves the timeline. */
  const handleDropzonePointerUp = ():void => {
    if (dragging?.canDrop !== true) {
      return;
    }

    // The event leaves the timeline straight away; a refused write brings the work package back with the
    // query it re-reads, so there is nothing to put back on screen here.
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
            // A drop target rather than a control: it exists only while a pointer drag is under way, and
            // the same removal is available to the keyboard from the lane's own remove button.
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
