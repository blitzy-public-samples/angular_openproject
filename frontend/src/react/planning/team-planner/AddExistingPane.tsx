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
  useEffect, useMemo, useRef, useState,
} from 'react';
import type {
  CSSProperties, KeyboardEvent, ReactElement, RefObject,
} from 'react';
import { Draggable } from '@fullcalendar/interaction';
import type { EventInput } from '@fullcalendar/core';
import { apiGet } from '../api/client';
import { encodeFilters, workPackagesPath } from '../api/endpoints';
import type {
  FilterOperator, FilterTuple, FilterValue, QueryParams,
} from '../api/endpoints';
import { extractCollection, findLink } from '../api/hal';
import type { HalResourceShape } from '../api/hal';
import { LoadingSkeleton } from '../components/LoadingSkeleton';
import { useToast } from '../components/Toast';
import { useI18n } from '../i18n/useI18n';
import type { QueryProps } from '../query/useQueryProps';

/*
 * The Team Planner's "Add existing" pane.
 *
 * A debounced search over the work packages that are not on the planner yet, rendered as cards that
 * FullCalendar's own drag engine picks up and drops onto a lane. The pane is mounted by the planner
 * while its toggle is open and replaces `add-work-packages/add-existing-pane.component.*`, so every
 * hook the team planner's feature specs select on keeps its class, attribute and test selector.
 *
 * Props (the outward contract of this file):
 *
 *   query?:HalResourceShape         the loaded query resource. It is read for its own address only:
 *                                   that tells the pane which saved query the search belongs to, so a
 *                                   query swap re-issues the search even before the URL's props catch
 *                                   up. The filters the search reuses come from `queryProps`, which is
 *                                   where the page stores the query's own filter list.
 *   queryProps:QueryProps           the query settings the URL carries, filter list included.
 *   projectId?:string               the project the planner runs in, if any. It scopes the request's
 *                                   path, exactly as `withOptionalProject` scoped the Angular one.
 *   excludedWorkPackageIds?:string[] the work packages the planner already renders. Subtracting them
 *                                   keeps the search clear of what is already on the timeline.
 *   onOpenWorkPackage(id)           opens a result. The pane never navigates or opens the split view
 *                                   itself: the planner owns that, as the Angular pane left it to the
 *                                   calendar service.
 *
 * The write a drop performs is not this file's: the card only has to be draggable and to carry the
 * work package it stands for. The planner's `eventReceive` reads `data-work-package-id` off the card
 * and builds the change with `buildPlannerDropValues`, which is exported here so the values a drop
 * sends have one definition.
 */

/** How long the search waits after the last keystroke before it asks the API. */
export const ADD_EXISTING_SEARCH_DEBOUNCE_MS = 500;

/**
 * The filters no search reuses. The planner's lanes decide the assignee and its own view decides the
 * date window, so a work package outside the visible window has to be found all the same; every other
 * filter the page applies narrows the search, which is what keeps a closed or filtered-out work
 * package out of the results.
 */
const OMITTED_FILTERS = ['assignee', 'datesInterval'];

/** The filter the search adds for its term. */
const TYPEAHEAD_FILTER = 'typeahead';

/** The operator that turns a term into a substring search, as the API spells it. */
const TYPEAHEAD_OPERATOR:FilterOperator = '**';

/** The API's "no page limit" size, in the form the Angular pane sent it. */
const ALL_RESULTS_PAGE_SIZE = '-1';

/** The root's classes: the pane's own, and the one the planner lays it out by. */
const PANE_CLASSES = 'op-add-existing-pane op-team-planner--add-existing-pane';

/** The one class FullCalendar's `Draggable` recognises the pane's items by. */
const RESULT_ITEM_CLASS = 'op-add-existing-pane--wp';

/** The class a card carries while it is the source of a drag, as the Angular pane spelled it. */
const DRAGGED_ITEM_CLASS = 'op-add-existing-pane--wp_dragging';

/** Where a dragged card's title is read from. */
const SUBJECT_SELECTOR = '.op-wp-single-card--content-subject';

/**
 * The identity of the search field: the `id` it is addressed by and the `name` that travels with it.
 *
 * The field has no `<label>`, so its placeholder is its accessible name and both attributes exist
 * only to give it an identity of its own — a form field that carries neither is what the
 * accessibility audit the migrated pages are held to reports. The Angular `spot-text-field` this
 * pane replaces gave the input it rendered a generated `name` for the same reason. The id belongs
 * to the input, not to the wrapper that carries the test selector: the wrapper is what the page
 * object finds, and an id on it would name the field twice in one document.
 */
const SEARCH_INPUT_ID = 'op-add-existing-pane--search';

/** The illustration the untouched pane shows, below `frontend/src/assets/images`. */
const EMPTY_STATE_IMAGE = 'team-planner/add-existing-pane--empty-state.gif';

/** The duration a work package without one is dropped with: a single day. */
const DEFAULT_DURATION = 'P1D';

/** A day-granular ISO 8601 duration, the form the API renders a work package's duration in. */
const ISO_DAY_DURATION = /^P(\d+)D$/;

/** One day in milliseconds, for measuring the span of two dates. */
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/*
 * The declarations the pane's own stylesheet carried.
 *
 * `add-existing-pane.component.sass` styles the Angular host element and is scoped to that component,
 * so its rules reach an element Angular rendered and nothing else. A React tree has no such
 * stylesheet to draw on, and leaving them out would cost the pane the two-row grid, the muted
 * background and the frame that separate the search from the results inside the planner's column.
 * The declarations are therefore stated here as they are, with every colour taken from the same CSS
 * custom property the stylesheet used rather than restated as a literal. They travel as style objects
 * because this work adds no stylesheet, and the class names stay the contract the feature specs read.
 */
const PANE_STYLE:CSSProperties = {
  display: 'grid',
  gridTemplateRows: '32px 1fr',
  rowGap: '10px',
  background: 'var(--data-gray-color-muted)',
  padding: '8px',
  border: '1px solid var(--borderColor-default)',
};

const RESULTS_STYLE:CSSProperties = { overflow: 'auto' };
const EMPTY_STATE_STYLE:CSSProperties = { display: 'grid', gridTemplateRows: 'auto 1fr' };
const EMPTY_STATE_IMAGE_STYLE:CSSProperties = { width: '160px', margin: '0 auto' };
const EMPTY_STATE_TEXT_STYLE:CSSProperties = {
  margin: '0 24px',
  textAlign: 'center',
  lineHeight: 1.25,
};

/** One work package as the pane renders it, read from the API's representation. */
export interface PlannerWorkPackage {
  id:string;
  href:string;
  subject:string;
  displayId:string;
  startDate:string|null;
  dueDate:string|null;
  duration:string|null;
  project?:{ name?:string; href?:string }|null;
  status?:{ name?:string; href?:string }|null;
  assignee?:{ href?:string }|null;
  /**
   * The version the document was read at, which the API checks a change against.
   *
   * A drop writes the work package it dragged, so the drag has to carry the version the card was
   * rendered with: without it the form endpoint answers the write with a conflict.
   */
  lockVersion?:unknown;
}

/** The values a card dropped onto a lane sends, in the shape the work package's form takes them. */
export interface PlannerDropValues {
  startDate:string;
  duration:string;
  assignee:{ href:string };
}

/** The options of {@link buildDropZoneFilterParams}. */
export interface DropZoneFilterOptions {
  queryProps:QueryProps;
  /**
   * The project the request is scoped to. The scope travels in the request's path
   * (`workPackagesPath(params, projectId)`), never in the query string, which is why the value is
   * part of the description of a search without appearing in the parameters it produces.
   */
  projectId?:string;
  search:string;
}

/**
 * The parameters of one drop zone search.
 *
 * The search asks for the work packages the page's own filters select, with the term added as a
 * substring match, and it asks for all of them at once. That is the request the Angular pane built:
 * its visible filters, then its own `typeahead` filter, then the query's filters bar the assignee and
 * the date window, at `pageSize=-1`.
 */
export function buildDropZoneFilterParams(options:DropZoneFilterOptions):QueryParams {
  return {
    filters: encodeFilters(searchFilters(options.queryProps, options.search)),
    pageSize: ALL_RESULTS_PAGE_SIZE,
  };
}

/**
 * The filter list of one search, in the form the `filters` parameter carries.
 *
 * The query's own filters are reused in the order the props list them, so the request orders them the
 * way the page's own query does; the term is appended last, as the Angular pane appended it.
 */
export function searchFilters(queryProps:QueryProps, search:string):FilterTuple[] {
  const reused = (queryProps.f ?? [])
    .filter((filter) => !OMITTED_FILTERS.includes(filter.n))
    .map((filter):FilterTuple => [filter.n, filterOperator(filter.o), filterValues(filter.v)]);

  return [...reused, [TYPEAHEAD_FILTER, TYPEAHEAD_OPERATOR, [search]]];
}

/**
 * The values a card dropped onto a lane asks the work package to take.
 *
 * A drop sets the start date and keeps the work package's own duration, so the planner can move a
 * package across non-working days without the length of the work changing; one that has no duration
 * becomes a single day. The assignee is the lane the card was dropped on. Pure on purpose: the write
 * path validates these values through the work package's form before anything is sent, so what a drop
 * means is decided here, once, and read by the code that performs it.
 */
export function buildPlannerDropValues(
  workPackage:PlannerWorkPackage,
  dropStartDate:string,
  assigneeHref:string,
):PlannerDropValues {
  return {
    startDate: dropStartDate,
    duration: workPackage.duration ?? DEFAULT_DURATION,
    assignee: { href: assigneeHref },
  };
}

/**
 * The operator as the API reads it.
 *
 * `query_props` carries the API's own operator ids verbatim, and a payload written by a newer or an
 * older version may name one this union does not enumerate. The value is forwarded as written rather
 * than dropped, which keeps the request identical to the one the Angular pane sent.
 */
function filterOperator(operator:string):FilterOperator {
  return operator as FilterOperator;
}

/** The values of one reused filter, in the form the `filters` parameter carries them. */
function filterValues(value:unknown):FilterValue[]|boolean {
  // A filter whose values are the boolean shorthand travels as the API reads it, `t` or `f`.
  if (typeof value === 'boolean') {
    return value;
  }

  if (value === undefined) {
    return [];
  }

  const entries = Array.isArray(value) ? value as unknown[] : [value];

  return entries
    .map(filterValue)
    .filter((entry):entry is FilterValue => entry !== undefined);
}

/** One filter value, or `undefined` for a form the API cannot be sent: an object, a null. */
function filterValue(value:unknown):FilterValue|undefined {
  if (typeof value === 'string' || typeof value === 'number') {
    return value;
  }

  if (typeof value === 'boolean') {
    return value ? 't' : 'f';
  }

  return undefined;
}

export interface AddExistingDraggableOptions {
  /**
   * Whether the result list is on the page. The registration follows it, so a list that appears after
   * a search — or comes back after the loading placeholder — is registered on the element that is
   * rendered now rather than the one that has already been replaced.
   */
  enabled?:boolean;

  /**
   * The documents the cards stand for, in the order the pane draws them.
   *
   * A drop writes one of them, so the drag carries the document itself rather than the id and the
   * subject a mirror needs: the version the API checks the write against and the dates the drop is
   * measured from are the ones the card was rendered with. They are read when a gesture starts, so a
   * list the page reports anew is carried by the next drag without the registration changing.
   */
  documents?:PlannerWorkPackage[];
}

/**
 * The part of a FullCalendar drag event this hook reads.
 *
 * The drag engine behind `Draggable` is public but undocumented in FullCalendar 6, so only the field
 * the pane needs is named here rather than the engine's whole payload shape.
 */
interface DragSubjectEvent {
  /** The element the gesture started on, which for this pane is the card being dragged. */
  subjectEl?:HTMLElement|null;
}

/**
 * Makes the cards inside `containerRef` draggable through FullCalendar's own drag engine.
 *
 * That engine is what the planner's calendar already listens to: `droppable` and `eventReceive` on
 * the calendar side complete the gesture once the card is over a lane. The card the gesture started on
 * carries `op-add-existing-pane--wp_dragging` for the length of the drag, which is the state the
 * Angular pane showed its source card in. `destroy()` on teardown leaves no pointer listener behind
 * on a pane that has been unmounted, and the registration runs again only when the result list appears
 * or goes — never for a list the page reports anew, because a registration replaced under a pointer
 * that is already dragging ends the gesture, and the drop then reaches no lane.
 */
export function useAddExistingDraggable(
  containerRef:RefObject<HTMLElement|null>,
  options:AddExistingDraggableOptions = {},
):void {
  const { enabled = true, documents = [] } = options;

  /*
   * The documents a gesture is read from, kept current without touching the registration.
   *
   * The page reports the work packages the planner draws as its query is answered, and that report
   * shrinks this pane's list while the pane is on screen. A drag carries the document its card was
   * drawn for, so it has to be the one in force when the gesture starts — the version the API checks
   * the write against — and reading it from here rather than from the registration's own copy is what
   * lets that list change without taking a gesture with it.
   */
  const documentsRef = useRef(documents);

  useEffect(() => {
    documentsRef.current = documents;
  });

  useEffect(() => {
    const container = containerRef.current;

    if (!enabled || container === null) {
      return undefined;
    }

    const draggable = new Draggable(container, {
      itemSelector: `.${RESULT_ITEM_CLASS}`,
      eventData: (card:HTMLElement):EventInput => dragMetaFor(card, documentsById(documentsRef.current)),
    });

    // `dragging` is typed public but undocumented: FullCalendar treats the pointer-drag engine as
    // internal, so an upgrade may move or rename it.
    const { emitter } = draggable.dragging;

    // A mid-drag `destroy()` delivers a `dragend` without a subject, so the card is tracked here
    // rather than read off that event.
    let draggedCard:HTMLElement|null = null;

    const clearDragged = ():void => {
      draggedCard?.classList.remove(DRAGGED_ITEM_CLASS);
      draggedCard = null;
    };

    const markDragged = (event:DragSubjectEvent):void => {
      clearDragged();
      draggedCard = event.subjectEl ?? null;
      draggedCard?.classList.add(DRAGGED_ITEM_CLASS);
    };

    emitter.on('dragstart', markDragged);
    emitter.on('dragend', clearDragged);

    return () => {
      emitter.off('dragstart', markDragged);
      emitter.off('dragend', clearDragged);
      clearDragged();
      draggable.destroy();
    };
    // The list itself is read when a gesture starts, so only the element it is registered on decides
    // when the registration is replaced.
  }, [containerRef, enabled]);
}

/** The documents a gesture can carry, keyed by the id its card names. */
function documentsById(documents:PlannerWorkPackage[]):Map<string, PlannerWorkPackage> {
  return new Map(documents.map((document) => [document.id, document]));
}

/**
 * What FullCalendar floats under the pointer while a card is dragged.
 *
 * The id names the card rather than the work package, so the mirror the calendar draws can never be
 * mistaken for an event the planner already holds; the drop reads the work package id off the card
 * itself. The span is the one the card publishes, so the mirror is as long as the work package is.
 */
function dragMetaFor(
  card:HTMLElement,
  documents:Map<string, PlannerWorkPackage>,
):EventInput {
  const workPackageId = card.dataset.workPackageId ?? '';
  const workPackage = documents.get(workPackageId);
  const meta:EventInput = {
    id: `external-${workPackageId}`,
    title: card.querySelector(SUBJECT_SELECTOR)?.textContent ?? '',
    duration: { days: dragDayCount(card) },
  };

  if (workPackage !== undefined) {
    meta.extendedProps = { workPackage };
  }

  return meta;
}

/** The number of days a dragged card covers, never less than one. */
function dragDayCount(card:HTMLElement):number {
  const days = Number(card.dataset.duration);

  return Number.isFinite(days) && days > 0 ? Math.round(days) : 1;
}

/**
 * The days a card stands for: the work package's own duration, or the span its two dates describe.
 *
 * The duration is what the calendar needs to draw the mirror across non-working days; the dates are
 * the fallback for a work package the API rendered without one, which is the order the Angular drag
 * service read them in.
 */
function dragDays(workPackage:PlannerWorkPackage):number {
  const fromDuration = daysFromDuration(workPackage.duration);

  if (fromDuration > 0) {
    return fromDuration;
  }

  const span = dateSpanInDays(workPackage.startDate, workPackage.dueDate);

  return span > 0 ? span : 1;
}

/** The days of a day-granular ISO 8601 duration, or `0` for a value this pane cannot read. */
function daysFromDuration(duration:string|null):number {
  const match = ISO_DAY_DURATION.exec(duration ?? '');

  return match === null ? 0 : Number(match[1]);
}

/** The number of calendar days two `YYYY-MM-DD` dates span, both ends included. */
function dateSpanInDays(startDate:string|null, dueDate:string|null):number {
  if (startDate === null || dueDate === null) {
    return 0;
  }

  const start = Date.parse(startDate);
  const due = Date.parse(dueDate);

  if (Number.isNaN(start) || Number.isNaN(due) || due < start) {
    return 0;
  }

  return Math.round((due - start) / MS_PER_DAY) + 1;
}

/**
 * The work packages of a collection response, each one readable as a card.
 *
 * An element this pane cannot stand a card for is left out rather than rendered half-read: a work
 * package without an id could not be dragged and one without a subject could not be told from the
 * next. A collection that is not a collection throws, and the caller reports it.
 */
function readWorkPackages(collection:unknown):PlannerWorkPackage[] {
  return extractCollection<unknown>(collection).reduce<PlannerWorkPackage[]>((workPackages, element) => {
    const workPackage = readWorkPackage(element);

    if (workPackage !== undefined) {
      workPackages.push(workPackage);
    }

    return workPackages;
  }, []);
}

/** One work package of a collection response, or `undefined` when it cannot be rendered. */
function readWorkPackage(element:unknown):PlannerWorkPackage|undefined {
  const document = asRecord(element);

  if (document === undefined) {
    return undefined;
  }

  const id = resourceId(document.id);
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
    duration: textOf(document.duration) ?? null,
    project: linkedSummary(element, 'project'),
    status: linkedSummary(element, 'status'),
    assignee: linkedSummary(element, 'assignee'),
    lockVersion: document.lockVersion,
  };
}

/** An id in the string form the card, the drop and the exclusion list compare. */
function resourceId(value:unknown):string|undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }

  return textOf(value);
}

/** A field of the representation, with its absent and its empty form both read as "not sent". */
function textOf(value:unknown):string|undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** The title and the address of a related resource, as a card reads them. */
function linkedSummary(resource:unknown, rel:string):{ name?:string; href?:string }|undefined {
  const link = findLink(resource, rel);

  if (link === undefined) {
    return undefined;
  }

  const name = textOf(link.title);
  const href = textOf(link.href);

  return name === undefined && href === undefined ? undefined : { name, href };
}

/** The object view of a value whose shape is not known yet. */
function asRecord(value:unknown):Record<string, unknown>|undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** Whether a rejection is the pane's own cancellation rather than a failure to report. */
function isCancellation(error:unknown):boolean {
  return asRecord(error)?.name === 'AbortError';
}

/**
 * The asset path of an image, as the Angular `imagePath` helper builds it.
 *
 * Reproduced here because the helper lives in the Angular tree, which this file may not import. The
 * asset host and the application's base path are published on the global object by the frontend entry
 * point, so the expression is the same two terms the helper uses.
 */
function imagePath(image:string):string {
  return `${globalThis.publicAssetPath}assets/images/${image}`;
}

/** The work package's own page, built as `pathHelper.workPackagePath` builds it. */
function workPackageLink(workPackage:PlannerWorkPackage):string {
  // The id is not encoded, which is what the Angular path helper does as well.
  return `${window.appBasePath ?? ''}/work_packages/${workPackage.id}`;
}

interface WorkPackageCardProps {
  workPackage:PlannerWorkPackage;
  /** The localised name of the action that opens the work package in the split view. */
  detailsLabel:string;
  onOpen:(workPackageId:string) => void;
}

/**
 * One result, in the markup of the card the team planner's feature specs select on.
 *
 * The card answers the pointer and the keyboard alike — Enter and Space open the work package, as they
 * did on the Angular card, and Space is swallowed so the pane behind it cannot scroll — and it carries
 * the work package's id where the drop reads it. Its project, id and subject are text children, so a
 * subject that looks like markup stays literal.
 */
function WorkPackageCard({ workPackage, detailsLabel, onOpen }:WorkPackageCardProps):ReactElement {
  const projectName = workPackage.project?.name ?? '';
  const statusName = workPackage.status?.name ?? '';
  const title = statusName === '' ? workPackage.subject : `${workPackage.subject} (${statusName})`;

  const open = ():void => {
    onOpen(workPackage.id);
  };

  const onKeyDown = (event:KeyboardEvent<HTMLDivElement>):void => {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return;
    }

    event.preventDefault();
    open();
  };

  return (
    <div
      className={`op-wp-single-card op-wp-single-card-${workPackage.id} ${RESULT_ITEM_CLASS}`}
      data-test-selector={`op-add-existing-pane--wp-${workPackage.id}`}
      data-work-package-id={workPackage.id}
      data-duration={`${dragDays(workPackage)}`}
      role="button"
      tabIndex={0}
      title={title}
      // A native drag stays off: the gesture that moves a card onto a lane belongs to FullCalendar's
      // pointer drag, and an HTML drag would compete with it for the same movement.
      draggable={undefined}
      onClick={open}
      onKeyDown={onKeyDown}
    >
      <div className="op-wp-single-card--card-actions">
        <div
          className="op-wp-single-card--inline-buttons hidden-for-mobile"
          data-test-selector="op-wp-single-card--inline-buttons"
        >
          <button
            type="button"
            className="spot-link op-wp-single-card--details-button op-wp-single-card--card-action"
            data-test-selector="op-wp-single-card--details-button"
            title={detailsLabel}
            onClick={(event) => {
              // The card under the button opens the same work package; one press must not open it twice.
              event.stopPropagation();
              open();
            }}
          >
            <span className="icon3 icon-info2" aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="op-wp-single-card--content">
        <span className="op-wp-single-card--content-project-name op-wp-single-card--content-project-name_hideable">
          {projectName === '' ? null : `- ${projectName}`}
        </span>
        <a
          className="__ui-state-link op-wp-single-card--content-id"
          href={workPackageLink(workPackage)}
          onClick={(event) => {
            // A modified click is a request to follow the link in a new tab, not to open the split view.
            if (event.metaKey || event.ctrlKey || event.shiftKey) {
              return;
            }

            event.preventDefault();
            event.stopPropagation();
            open();
          }}
        >
          {workPackage.displayId}
        </a>
        <span className="op-wp-single-card--content-subject-line">
          <span
            className="op-wp-single-card--content-subject"
            data-test-selector="op-wp-single-card--content-subject"
          >
            {workPackage.subject}
          </span>
        </span>
      </div>
    </div>
  );
}


export interface AddExistingPaneProps {
  /**
   * The loaded query. Read for its own address only, which is what tells the pane which saved query
   * its search belongs to; the filters the search reuses come from `queryProps`, where the page keeps
   * the query's own filter list. Optional, so a view that has not loaded one yet mounts the pane
   * without it.
   */
  query?:HalResourceShape;
  queryProps:QueryProps;
  /** The project the planner runs in, if any; the request's path is scoped to it. */
  projectId?:string;
  /** The work packages the planner already shows, which the search must not offer again. */
  excludedWorkPackageIds?:string[];
  /** Opens one result. The planner owns how, so the pane never navigates on its own. */
  onOpenWorkPackage:(workPackageId:string) => void;
}

/**
 * The "Add existing" pane: a search field, the results it found, and the states in between.
 *
 * The search keeps the Angular pane's timing — a term is settled once typing pauses, and a blank one
 * is never sent — and everything else that decides what the search finds re-issues it, so a filter
 * the user changes elsewhere on the page narrows the pane in the same breath. A request in flight is
 * abandoned when the term changes or the pane unmounts, and a rejected one is reported through the
 * toast the planner renders, leaving an empty list rather than a pane that fails to render.
 */
export function AddExistingPane({
  query, queryProps, projectId, excludedWorkPackageIds, onOpenWorkPackage,
}:AddExistingPaneProps):ReactElement {
  const { t } = useI18n();
  const toast = useToast();

  const [search, setSearch] = useState('');
  const [settledSearch, setSettledSearch] = useState('');
  const [results, setResults] = useState<PlannerWorkPackage[]>([]);
  const [loading, setLoading] = useState(false);

  const resultsRef = useRef<HTMLDivElement|null>(null);

  // The saved query the search belongs to, as an identity that changes only when the query does. A
  // different saved query is a different filter set even before the URL's props catch up with it, so
  // the search is re-issued when this changes.
  const queryIdentity = findLink(query, 'self')?.href ?? '';

  // The filters the search reuses, as one comparable signature. The request follows the signature and
  // not the props object, so a parent that hands down an equal but newly built object does not make
  // the pane repeat a request it has already answered.
  const filtersSignature = useMemo(
    () => JSON.stringify(searchFilters(queryProps, settledSearch)),
    [queryProps, settledSearch],
  );

  const excludedIds = useMemo(
    () => new Set(excludedWorkPackageIds ?? []),
    [excludedWorkPackageIds],
  );

  // A cleared field settles at once: waiting for the debounce to show the pane's empty state again
  // would make clearing the search look broken.
  useEffect(() => {
    if (search.length === 0) {
      setSettledSearch('');

      return undefined;
    }

    const timer = setTimeout(() => {
      setSettledSearch(search);
    }, ADD_EXISTING_SEARCH_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [search]);

  useEffect(() => {
    // A blank term is answered here rather than by the API, which would search for nothing and charge
    // a request for it.
    if (settledSearch.length === 0) {
      setResults([]);
      setLoading(false);

      return undefined;
    }

    const controller = new AbortController();
    let active = true;

    setLoading(true);

    apiGet<unknown>(
      workPackagesPath(buildDropZoneFilterParams({ queryProps, projectId, search: settledSearch }), projectId),
      { signal: controller.signal },
    )
      .then((collection) => {
        if (!active) {
          return;
        }

        setResults(readWorkPackages(collection));
        setLoading(false);
      })
      .catch((error:unknown) => {
        // A superseded or abandoned request is not a failure of the pane's, and its answer arrives
        // for a search the user has already replaced.
        if (!active || isCancellation(error)) {
          return;
        }

        setResults([]);
        setLoading(false);
        toast.showApiError(error, t('js.hal.error.general'));
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [filtersSignature, queryIdentity, settledSearch, projectId, t, toast]);

  const visibleResults = useMemo(
    () => results.filter((workPackage) => !excludedIds.has(workPackage.id)),
    [results, excludedIds],
  );

  useAddExistingDraggable(resultsRef, {
    enabled: !loading && visibleResults.length > 0,
    documents: visibleResults,
  });

  const blankSearch = search.length === 0;
  const emptyStateText = blankSearch
    ? t('js.team_planner.quick_add.empty_state')
    : t('js.autocompleter.notFoundText');

  function renderContent():ReactElement {
    if (loading) {
      // Three lines rather than the component's default blocks: the pane reserves the height of the
      // few rows it looked like while the Angular loader drew them.
      return <LoadingSkeleton loading rows={3} variant="line" className="op-add-existing-pane--loading" />;
    }

    if (visibleResults.length > 0) {
      return (
        <div ref={resultsRef} className="op-add-existing-pane--results" style={RESULTS_STYLE}>
          {visibleResults.map((workPackage) => (
            <WorkPackageCard
              key={workPackage.id}
              workPackage={workPackage}
              detailsLabel={t('js.button_open_details')}
              onOpen={onOpenWorkPackage}
            />
          ))}
        </div>
      );
    }

    return (
      <div
        className="op-add-existing-pane--empty-state"
        style={EMPTY_STATE_STYLE}
        data-test-selector="op-add-existing-pane--empty-state"
      >
        {/* The illustration explains what the pane is for; once a search found nothing there is
            nothing left to explain, and the pane says so in words instead. */}
        {blankSearch
          ? (
            <img
              src={imagePath(EMPTY_STATE_IMAGE)}
              className="op-add-existing-pane--empty-state-image"
              style={EMPTY_STATE_IMAGE_STYLE}
              alt=""
            />
          )
          : null}
        <span className="op-add-existing-pane--empty-state-text" style={EMPTY_STATE_TEXT_STYLE}>
          {emptyStateText}
        </span>
      </div>
    );
  }

  return (
    <div className={PANE_CLASSES} style={PANE_STYLE} data-test-selector="add-existing-pane">
      {/* The wrapper carries the test selector the planner's page object finds the field by, and the
          input inside it is the node it types into. */}
      <div className="spot-text-field" data-test-selector="op-add-existing-pane--search-input">
        <span className="icon-search" aria-hidden="true" />
        <input
          id={SEARCH_INPUT_ID}
          name={SEARCH_INPUT_ID}
          type="search"
          className="spot-text-field--input"
          value={search}
          placeholder={t('js.team_planner.quick_add.search_placeholder')}
          aria-label={t('js.team_planner.quick_add.search_placeholder')}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {renderContent()}
    </div>
  );
}

