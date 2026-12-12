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
 * The Team Planner's "Add existing" pane: a debounced search over the work packages that are not on the
 * planner yet, rendered as cards FullCalendar's own drag engine picks up and drops onto a lane. Every
 * class, attribute and test selector here is a hook the team planner's feature specs and page objects
 * select on.
 *
 * The write a drop performs is not this file's: the card only has to be draggable and to carry the work
 * package it stands for. The planner's `eventReceive` reads `data-work-package-id` off the card and
 * builds the change with `buildPlannerDropValues`, which is exported here so the values a drop sends
 * have one definition.
 */

export const ADD_EXISTING_SEARCH_DEBOUNCE_MS = 500;

/**
 * The filters no search reuses: the planner's lanes decide the assignee and its view the date window,
 * so a work package outside that window still has to be found. Every other filter narrows the search.
 */
const OMITTED_FILTERS = ['assignee', 'datesInterval'];

const TYPEAHEAD_FILTER = 'typeahead';

/** The operator the API reads as a substring match. */
const TYPEAHEAD_OPERATOR:FilterOperator = '**';

/** The page size that asks for every result. */
const ALL_RESULTS_PAGE_SIZE = '-1';

const PANE_CLASSES = 'op-add-existing-pane op-team-planner--add-existing-pane';

const RESULT_ITEM_CLASS = 'op-add-existing-pane--wp';

const DRAGGED_ITEM_CLASS = 'op-add-existing-pane--wp_dragging';

const SUBJECT_SELECTOR = '.op-wp-single-card--content-subject';

/**
 * The search field's own identity.
 *
 * The field carries no `<label>`, so its id and name are what name it for assistive technology. The
 * id belongs to the input, not to the wrapper that carries the test selector: the wrapper is what the
 * page object finds, and an id on it would name the field twice in one document.
 */
const SEARCH_INPUT_ID = 'op-add-existing-pane--search';

const EMPTY_STATE_IMAGE = 'team-planner/add-existing-pane--empty-state.gif';

/** The duration a work package without one is dropped with. */
const DEFAULT_DURATION = 'P1D';

/** A day-granular ISO 8601 duration, the form the API renders a work package's duration in. */
const ISO_DAY_DURATION = /^P(\d+)D$/;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * The declarations the pane's own stylesheet carried.
 *
 * That stylesheet is scoped to the Angular component it styles, so a React tree cannot draw on it, and
 * this work adds no stylesheet of its own: the declarations travel as style objects instead. Every
 * colour comes from the CSS custom property the stylesheet used, not from a literal.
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
   * The version the document was read at: a drop writes the work package it dragged, and the form
   * endpoint answers a write without that version with a conflict.
   */
  lockVersion?:unknown;
}

/** The values a card dropped onto a lane sends, in the shape the work package's form takes them. */
export interface PlannerDropValues {
  startDate:string;
  duration:string;
  assignee:{ href:string };
}

export interface DropZoneFilterOptions {
  queryProps:QueryProps;
  /**
   * The project the request is scoped to. The scope travels in the request's path, never in the query
   * string, which is why it describes a search without appearing in the parameters it produces.
   */
  projectId?:string;
  search:string;
}

export function buildDropZoneFilterParams(options:DropZoneFilterOptions):QueryParams {
  return {
    filters: encodeFilters(searchFilters(options.queryProps, options.search)),
    pageSize: ALL_RESULTS_PAGE_SIZE,
  };
}

export function searchFilters(queryProps:QueryProps, search:string):FilterTuple[] {
  const reused = (queryProps.f ?? [])
    .filter((filter) => !OMITTED_FILTERS.includes(filter.n))
    .map((filter):FilterTuple => [filter.n, filterOperator(filter.o), filterValues(filter.v)]);

  return [...reused, [TYPEAHEAD_FILTER, TYPEAHEAD_OPERATOR, [search]]];
}

/**
 * The values a card dropped onto a lane asks the work package to take.
 *
 * A drop keeps the work package's own duration, so moving it onto a lane across non-working days does
 * not change how long the work is; one without a duration becomes a single day. The assignee is the
 * lane the card was dropped on.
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
 * The operator as the API reads it: `query_props` carries operator ids verbatim, so one this union does
 * not enumerate is forwarded as written rather than dropped.
 */
function filterOperator(operator:string):FilterOperator {
  return operator as FilterOperator;
}

function filterValues(value:unknown):FilterValue[]|boolean {
  // The boolean shorthand travels as the API reads it; anything else becomes a list of values.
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
   * Whether the result list is on the page. A list that appears after a search, or comes back after the
   * loading placeholder, is a new element, so the registration has to follow this.
   */
  enabled?:boolean;

  /**
   * The documents the cards stand for. A drop writes one of them, so the drag carries the document the
   * card was rendered with rather than the id and subject a mirror needs: the version the API checks
   * the write against travels with it. They are read when a gesture starts, so a list the page reports
   * anew is carried by the next drag without the registration changing.
   */
  documents?:PlannerWorkPackage[];
}

/**
 * The part of a FullCalendar drag event this hook reads: the engine behind `Draggable` is public but
 * undocumented in FullCalendar 6, so only the field the pane needs is named.
 */
interface DragSubjectEvent {
  subjectEl?:HTMLElement|null;
}

/**
 * Makes the cards inside `containerRef` draggable through FullCalendar's own drag engine, which is the
 * one the planner's calendar listens to.
 *
 * The registration is replaced only when the result list appears or goes, never for a list the page
 * reports anew: a registration replaced under a pointer that is already dragging ends the gesture, and
 * the drop then reaches no lane.
 */
export function useAddExistingDraggable(
  containerRef:RefObject<HTMLElement|null>,
  options:AddExistingDraggableOptions = {},
):void {
  const { enabled = true, documents = [] } = options;

  // The documents a gesture is read from, kept current without touching the registration: the pane's list
  // shrinks as the planner reports the work packages it draws.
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
    // Only the element the list is registered on, and whether there is one, replace the registration:
    // the documents it reads are taken at each gesture.
  }, [containerRef, enabled]);
}

function documentsById(documents:PlannerWorkPackage[]):Map<string, PlannerWorkPackage> {
  return new Map(documents.map((document) => [document.id, document]));
}

/**
 * What FullCalendar floats under the pointer while a card is dragged: the id names the card rather than
 * the work package, so the mirror can never be mistaken for an event the planner already holds.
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

function dragDayCount(card:HTMLElement):number {
  const days = Number(card.dataset.duration);

  return Number.isFinite(days) && days > 0 ? Math.round(days) : 1;
}

/**
 * The days a card stands for: the work package's own duration, which is what the calendar needs to draw
 * the mirror across non-working days, or the span its two dates describe.
 */
function dragDays(workPackage:PlannerWorkPackage):number {
  const fromDuration = daysFromDuration(workPackage.duration);

  if (fromDuration > 0) {
    return fromDuration;
  }

  const span = dateSpanInDays(workPackage.startDate, workPackage.dueDate);

  return span > 0 ? span : 1;
}

function daysFromDuration(duration:string|null):number {
  const match = ISO_DAY_DURATION.exec(duration ?? '');

  return match === null ? 0 : Number(match[1]);
}

/** The calendar days two `YYYY-MM-DD` dates span, both ends included. */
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
 * The work packages of a collection response. An element the pane cannot stand a card for is left out:
 * one without an id could not be dragged and one without a subject could not be told from the next.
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

function linkedSummary(resource:unknown, rel:string):{ name?:string; href?:string }|undefined {
  const link = findLink(resource, rel);

  if (link === undefined) {
    return undefined;
  }

  const name = textOf(link.title);
  const href = textOf(link.href);

  return name === undefined && href === undefined ? undefined : { name, href };
}

function asRecord(value:unknown):Record<string, unknown>|undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function isCancellation(error:unknown):boolean {
  return asRecord(error)?.name === 'AbortError';
}

/**
 * The asset path of an image: the Angular `imagePath` helper lives in the Angular tree, which this file
 * may not import, so the expression is repeated here from the globals the frontend entry point publishes.
 */
function imagePath(image:string):string {
  return `${globalThis.publicAssetPath}assets/images/${image}`;
}

function workPackageLink(workPackage:PlannerWorkPackage):string {
  return `${window.appBasePath ?? ''}/work_packages/${encodeURIComponent(workPackage.id)}`;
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
 * Enter and Space open the work package, and Space is swallowed so the pane behind the card cannot
 * scroll. Project, id and subject are text children, so a subject that looks like markup stays literal.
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
  query?:HalResourceShape;
  queryProps:QueryProps;
  projectId?:string;
  excludedWorkPackageIds?:string[];
  /** Opens one result. The planner owns how, so the pane never navigates on its own. */
  onOpenWorkPackage:(workPackageId:string) => void;
}

/**
 * The "Add existing" pane: a search field, the results it found and the states in between. A request in
 * flight is abandoned when the term changes or the pane unmounts, and a rejected one is reported through
 * the planner's toast, leaving an empty list rather than a pane that fails to render.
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

  // The saved query the search belongs to, as an identity that changes only when the query does: a
  // different saved query is a different filter set even before the URL's props catch up with it.
  const queryIdentity = findLink(query, 'self')?.href ?? '';

  // The request follows this signature rather than the props object, so a parent handing down an equal
  // but newly built object does not make the pane repeat the request it has already answered.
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
    // A blank term is answered here rather than by the API, which would search for nothing.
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

  // Left out here rather than narrowed on the request: the planner reports the work packages it draws as
  // its query is answered, and a card it now shows has to leave this list without a new search.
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
      // Three line rows rather than the component's default blocks: they stand in for the card rows the
      // results will draw, so the reserved height keeps the pane from jumping when they arrive.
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

