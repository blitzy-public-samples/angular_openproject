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
  useCallback, useEffect, useRef, useState,
} from 'react';
import type { ReactElement, RefCallback } from 'react';

import { apiGet } from '../api/client';
import { encodeFilters, principalsPath } from '../api/endpoints';
import type { FilterOperator, FilterTuple } from '../api/endpoints';
import { extractCollection } from '../api/hal';
import type { HalResourceShape } from '../api/hal';
import { saveQuery } from '../chrome/SaveQueryModal';
import { useToast } from '../components/Toast';
import { usePageContext } from '../context/pageContext';
import { useI18n } from '../i18n/useI18n';
import type { QueryProps, QueryPropsFilter } from '../query/useQueryProps';

/*
 * The Team Planner's assignee controls, and the write that puts a changed assignee list on the query.
 *
 * The file replaces `team-planner/assignee/add-assignee.component.{ts,html}`, both add affordances of
 * `team-planner.component.html` and the lane's remove button, and it exposes them as three pieces the
 * planner composes, because the planner decides where each one sits:
 *
 *   AddAssigneeButton       the footer link and the empty state's primary button. Both open the add
 *                           row, so both are the same control told which shape to render.
 *   AssigneeAutocompleter   the search field shown while an assignee is being added. It reads the
 *                           principals the field offers from `/api/v3/principals` and hosts the
 *                           registered Angular element, which renders the ng-select markup the
 *                           feature specs drive and filters the list locally as the user types.
 *   AssigneeRemoveButton    the remove control of one lane, addressed by the principal's id.
 *
 * DOM contract. The planner's page object drives exactly these hooks, so they are the file's public
 * surface as much as its exports are:
 *
 *   [data-test-selector="tp-assignee-add-button"]          footer "Assignee" link (also a tour selector)
 *   [data-test-selector="op-team-planner--empty-state-button"]  empty state's primary button
 *   [data-test-selector="tp-add-assignee"] input           the search field, a descendant of the host
 *   [data-qa-remove-assignee="<principal id>"]             the lane's remove button
 *
 * The write path. `useAssigneeFilterSave` owns the one write these controls perform, and it is a
 * query save through `../chrome/SaveQueryModal`: the query form projects the settings the view would
 * send, and the write follows the form's own actions, so no address is built here. No endpoint
 * beyond the principal search that fills the add row and that save is reached, and no permission is
 * evaluated: whether the query may be written is the `canUpdateQuery` the caller derived from the
 * query's own links.
 *
 * Two things about the write are worth stating, because they are decisions rather than details:
 *
 * 1. A filter change is applied to the caller's props before the server answers and taken back if it
 *    refuses, which is the optimistic behaviour the planner needs; the caller applies and reverts the
 *    props through `onChange`, because it is the caller that owns the URL those props live in.
 * 2. A query that has not been saved yet is not written. `saveQuery` treats a supplied name as a
 *    request to create a query, so saving a filter change on the `/team_planners/new` page would add
 *    a planner to the database as a side effect of adding an assignee — a change in what the user
 *    ends up with. On that page the filter is applied through `onChange` alone, which is where the
 *    unsaved planner keeps its settings, and the same success is reported.
 *
 * The assignee filter holds principals, and `query_props` carries them as ids: the helper below adds
 * the principal's id and recognises an existing value by its id, its href or the id the href ends
 * with, so a list written by either side is read the same way.
 */

/** The filter whose values are the planner's assignees, spelled as the API names it. */
export const ASSIGNEE_FILTER_NAME = 'assignee';

/** The one principal a control of this file is about. */
export interface PlannerPrincipal {
  /** The principal's id, which is the value an `assignee` filter carries. */
  id:string;
  /** The principal's display name, rendered as text wherever it is shown. */
  name:string;
  /** The principal's own API address, which is what a lane identifies it by. */
  href:string;
}

/** The operator a filter this file creates writes, the one the API reads as "equals". */
const ASSIGNEE_OPERATOR:FilterOperator = '=';

/** The operator that excludes the listed values, used to leave out the assignees already shown. */
const EXCLUDE_OPERATOR:FilterOperator = '!';

/** The filter that limits a principal search to one project's members. */
const MEMBER_FILTER_NAME = 'member';

/** The filter that keeps named principals out of a search's answer. */
const ID_FILTER_NAME = 'id';

/** The label of the footer control and of the empty state's button, as the Angular view read it. */
const ADD_LABEL_KEY = 'js.team_planner.add_assignee';

/** The accessible name of a lane's remove control. */
const REMOVE_LABEL_KEY = 'js.team_planner.remove_assignee';

/** What a successful filter change reports, the message the replaced view showed on a reload. */
const SUCCESS_KEY = 'js.notice_successful_update';

/** What a failed filter change reports when the failure carries no message of its own. */
const FAILURE_KEY = 'js.hal.error.general';

/** The footer control's classes: a link, as the Angular footer rendered it. */
const ADD_BUTTON_CLASSES = 'spot-link';

/** The empty state's button, class for class as the Angular template rendered it. */
const EMPTY_STATE_BUTTON_CLASSES = 'op-team-planner--empty-state-button button -primary';

/** The footer control's test selector, which the page object also uses as its tour selector. */
const ADD_BUTTON_SELECTOR = 'tp-assignee-add-button';

/** The empty state's test selector. The Angular button carried no tour selector and this one does not. */
const EMPTY_STATE_BUTTON_SELECTOR = 'op-team-planner--empty-state-button';

/** The add glyph both add controls show. */
const ADD_ICON_CLASSES = 'icon-add button--icon';

/** The text span of both add controls, which is what carries the label. */
const BUTTON_TEXT_CLASSES = 'button--text';

/** The lane's remove control. */
const REMOVE_BUTTON_CLASSES = 'tp-assignee--remove';

/** The remove glyph, an element rather than markup built from data. */
const REMOVE_ICON_CLASSES = 'icon-remove';

/** The selector the search field is found by, and the only element of this file carrying it. */
const AUTOCOMPLETER_SELECTOR = 'tp-add-assignee';

/**
 * The resource the hosted element renders its options as.
 *
 * The `assignee` filter holds principals, and `opce-autocompleter` draws the principal markup —
 * avatar and name — for this resource, which is the markup the replaced component's field showed.
 *
 * The element does not search it. Its own search answers `[]` without asking the API as long as no
 * term has been typed, and the recorded `expect_user_selectable` examples open this field and expect
 * every member of the project to be offered before anything is typed, so the candidate list is read
 * here and handed to the element as its `items`, which the element then filters locally as the user
 * types. `users` is the wrong collection for the same read twice over: `/api/v3/users` is
 * admin-only, so a project member's search answered 403 and the dropdown stayed empty, and the
 * replaced component searched `apiV3Service.principals` itself.
 */
const AUTOCOMPLETER_RESOURCE = 'principals';

/** The field of a candidate the element labels it by, and the one it filters the list on. */
const AUTOCOMPLETER_BIND_LABEL = 'name';

/** `pageSize=-1` is the API's "whole collection" value, which the replaced search sent as well. */
const CANDIDATE_PAGE_SIZE = -1;

/** The change the element reports when a principal is picked, as Angular surfaces its outputs. */
const CHANGE_EVENT = 'change';

/**
 * The values of a filter as strings.
 *
 * A parsed `query_props` payload has already put a bare value into list form; a payload written by
 * another version of the view may not have, so both forms are read here rather than in every caller.
 */
function filterValues(filter:QueryPropsFilter|undefined):string[] {
  const values = filter?.v;

  if (values === undefined || values === null) {
    return [];
  }

  const list = Array.isArray(values) ? values as unknown[] : [values];

  return list.map((value) => (typeof value === 'string' ? value : String(value)));
}

/** The last path segment of an address: the id a principal link ends with. */
function idFromHref(href:string):string {
  const withoutFragment = href.replace(/[?#].*$/, '').replace(/\/+$/, '');

  return withoutFragment.slice(withoutFragment.lastIndexOf('/') + 1);
}

/**
 * Whether a filter value names the given principal.
 *
 * `query_props` carries an assignee as an id, while a lane carries the principal's own address, so a
 * value is matched against both and against the id the address ends with. Anything else — a value
 * of another shape an older payload wrote — is not the principal.
 */
function namesPrincipal(value:string, id:string, href:string):boolean {
  if (value === href) {
    return true;
  }

  if (id === '') {
    return false;
  }

  return value === id || value.endsWith(`/${id}`);
}

/** The props with the filter at `index` replaced, keeping every other filter and its own position. */
function withFilterAt(props:QueryProps, filters:QueryPropsFilter[], index:number, filter:QueryPropsFilter):QueryProps {
  return {
    ...props,
    f: filters.map((existing, position) => (position === index ? filter : existing)),
  };
}

/**
 * The props that hold the principal as an assignee.
 *
 * The filter is created when the query has none and extended when it has one, and the principal is
 * only added once: a query that already names it is handed back untouched, so an add that would
 * change nothing also writes nothing. The props are never mutated, because the caller compares the
 * object it holds with the one returned here to decide whether anything changed.
 */
export function addAssigneeToQueryProps(props:QueryProps, principal:PlannerPrincipal):QueryProps {
  const filters = props.f ?? [];
  const index = filters.findIndex((filter) => filter.n === ASSIGNEE_FILTER_NAME);
  const values = filterValues(index === -1 ? undefined : filters[index]);

  if (values.some((value) => namesPrincipal(value, principal.id, principal.href))) {
    return props;
  }

  const nextValues = [...values, principal.id];

  if (index === -1) {
    return {
      ...props,
      f: [...filters, { n: ASSIGNEE_FILTER_NAME, o: ASSIGNEE_OPERATOR, v: nextValues }],
    };
  }

  return withFilterAt(props, filters, index, { ...filters[index], v: nextValues });
}

/**
 * The props without the principal as an assignee.
 *
 * The last assignee takes the whole filter with it, as the replaced view removed it: a query that
 * carries an `assignee` filter with no values would ask the API for work packages assigned to
 * nobody, which is not what removing the final lane means. A principal the filter does not name is
 * handed back untouched, for the same reason an add of a known principal is.
 */
export function removeAssigneeFromQueryProps(props:QueryProps, href:string):QueryProps {
  const filters = props.f ?? [];
  const index = filters.findIndex((filter) => filter.n === ASSIGNEE_FILTER_NAME);

  if (index === -1) {
    return props;
  }

  const id = idFromHref(href);
  const values = filterValues(filters[index]);
  const remaining = values.filter((value) => !namesPrincipal(value, id, href));

  if (remaining.length === values.length) {
    return props;
  }

  if (remaining.length === 0) {
    return { ...props, f: filters.filter((_filter, position) => position !== index) };
  }

  return withFilterAt(props, filters, index, { ...filters[index], v: remaining });
}

/**
 * The two shapes of the "add assignee" affordance.
 *
 * The footer shows a link and the empty state shows a primary button, exactly as the replaced view
 * rendered them, so one control renders both and the caller says which it needs where.
 */
export interface AddAssigneeButtonProps {
  /** The text of the control. Defaults to the translated label both affordances carried. */
  label?:string;
  /** `link` for the footer, `primary` for the empty state's button. */
  variant?:'link'|'primary';
  /** Renders the control unusable, e.g. while the query behind it may not be written. */
  disabled?:boolean;
  /** Opens the row where a principal is searched for. */
  onActivate:() => void;
}

/**
 * The control that opens the add row.
 *
 * It writes nothing and fetches nothing: it is the affordance, and the planner decides where each
 * of its shapes belongs. The footer keeps the tour selector the Angular footer carried, and the
 * empty state keeps the selector of its own button, because the page object accepts either when it
 * looks for a way in.
 */
export function AddAssigneeButton({
  label, variant = 'link', disabled = false, onActivate,
}:AddAssigneeButtonProps):ReactElement {
  const { t } = useI18n();
  const primary = variant === 'primary';
  const text = label ?? t(ADD_LABEL_KEY);

  return (
    <button
      type="button"
      className={primary ? EMPTY_STATE_BUTTON_CLASSES : ADD_BUTTON_CLASSES}
      data-test-selector={primary ? EMPTY_STATE_BUTTON_SELECTOR : ADD_BUTTON_SELECTOR}
      data-tour-selector={primary ? undefined : ADD_BUTTON_SELECTOR}
      disabled={disabled}
      onClick={onActivate}
    >
      <span className={ADD_ICON_CLASSES} aria-hidden="true" />
      {/* The label is a text child, so a caller's wording is never parsed as markup. */}
      <span className={BUTTON_TEXT_CLASSES}>{text}</span>
    </button>
  );
}

/** Props of {@link AssigneeAutocompleter}: the project to search in and what is already placed. */
export interface AssigneeAutocompleterProps {
  /** The project the search is limited to. The page's own project when absent. */
  projectId?:string;
  /** The principals the planner already holds, which the search leaves out of its answer. */
  alreadySelectedIds:string[];
  /** Reports the principal the user picked. */
  onSelect:(principal:PlannerPrincipal) => void;
  /**
   * Reports a candidate read the API refused.
   *
   * The field is a React tree of its own, mounted over the lane header FullCalendar draws, so it has
   * no toast host of its own to report through: the page that mounts it owns the channel, and the
   * message reaches the user from there.
   */
  onReadFailure?:(error:unknown) => void;
}

/**
 * The filters the candidate request carries: the project's members, less the principals already placed.
 *
 * The replaced Angular component dropped the principals it already held from the answer it received,
 * which is only possible while the view does the searching. This view does the searching, so the same
 * exclusion is expressed where the API can apply it — as an `id !` filter — and the answer arrives
 * already narrowed. The `member` filter keeps the search inside the project the planner runs in, as
 * the Angular component's own filter did; a planner without a project searches every principal.
 */
function assigneeSearchFilters(projectId:string, alreadySelectedIds:string[]):FilterTuple[] {
  const filters:FilterTuple[] = [];

  if (projectId !== '') {
    filters.push([MEMBER_FILTER_NAME, ASSIGNEE_OPERATOR, [projectId]]);
  }

  const excluded = alreadySelectedIds.filter((id) => id !== '');

  if (excluded.length > 0) {
    filters.push([ID_FILTER_NAME, EXCLUDE_OPERATOR, excluded]);
  }

  return filters;
}

/** The object view of a value, for reading a payload whose shape is not known yet. */
function asRecord(value:unknown):Record<string, unknown>|undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** A `data-*` attribute value: the element parses each of its inputs as JSON. */
function jsonAttribute(value:unknown):string {
  return JSON.stringify(value) ?? 'null';
}

/** A string field of a payload, or `''` when it carries anything else there. */
function readString(record:Record<string, unknown>, key:string):string {
  const value = record[key];

  return typeof value === 'string' ? value : '';
}

/**
 * One principal the search offers, in the shape the hosted element labels it by and reports it back.
 *
 * It is the same three fields a lane needs of a principal, which is why the element's `change` event
 * needs no separate reading: the object it hands back is the object it was given.
 */
interface AssigneeCandidate {
  /** The principal's id, which is what an `assignee` filter carries. */
  id:string;
  /** The principal's display name, which is the label the element filters the list on. */
  name:string;
  /** The principal's own API address, which is what a lane identifies it by. */
  href:string;
}

/** The address a principal document carries in its `self` link, or `''` when it carries none. */
function selfHrefOf(record:Record<string, unknown>):string {
  const self = asRecord(asRecord(record._links)?.self);

  return self === undefined ? '' : readString(self, 'href');
}

/**
 * The candidate one principal document describes.
 *
 * A document without an id, or without an address to remove the principal by later, names nothing
 * that could be filtered on or taken away again, so it is left out rather than turned into a
 * half-known candidate.
 */
function candidateOf(document:unknown):AssigneeCandidate|undefined {
  const record = asRecord(document);

  if (record === undefined) {
    return undefined;
  }

  const rawId = record.id;
  const id = typeof rawId === 'number' ? String(rawId) : readString(record, 'id');
  const href = selfHrefOf(record);

  if (id === '' || href === '') {
    return undefined;
  }

  return { id, href, name: readString(record, 'name') };
}

/** The candidates a `/api/v3/principals` answer carries, in the order the API wrote them. */
function candidatesOf(collection:unknown):AssigneeCandidate[] {
  return extractCollection<unknown>(collection)
    .map((document) => candidateOf(document))
    .filter((candidate):candidate is AssigneeCandidate => candidate !== undefined);
}

/**
 * The principal a change reports, or `undefined` when the value names none.
 *
 * The element reports the resource it selected, whose `id`, `name` and `href` are the three things a
 * lane needs. A value without an id, or without an address to remove it by later, names nothing that
 * could be filtered on or taken away again, so it is ignored rather than turned into a half-known
 * principal.
 */
function principalFromDetail(detail:unknown):PlannerPrincipal|undefined {
  const record = asRecord(detail);

  if (record === undefined) {
    return undefined;
  }

  const rawId = record.id;
  const id = typeof rawId === 'number' ? String(rawId) : readString(record, 'id');
  const href = readString(record, 'href');

  if (id === '' || href === '') {
    return undefined;
  }

  return { id, href, name: readString(record, 'name') };
}

/** What listening to a hosted element needs: the reference to bind, and the element once it exists. */
interface CustomElementBinding<T extends HTMLElement> {
  ref:RefCallback<T>;
  element:T|null;
}

/**
 * Calls `handler` with the `detail` of a custom event the hosted element dispatches.
 *
 * The listener is attached to the element React rendered and removed by the very reference that
 * added it, so an element that is replaced — which is how a changed input reaches one, since these
 * elements read their attributes once — takes its listener with it and leaves nothing on the page.
 * The handler is kept in a ref so that a caller's fresh closure does not re-attach the listener.
 */
function useCustomElementEvent<T extends HTMLElement>(
  eventName:string,
  handler:(detail:unknown) => void,
):CustomElementBinding<T> {
  const [element, setElement] = useState<T|null>(null);
  const handlerRef = useRef(handler);

  useEffect(() => {
    handlerRef.current = handler;
  }, [handler]);

  useEffect(() => {
    if (element === null) {
      return undefined;
    }

    const listener = (event:Event):void => {
      handlerRef.current((event as CustomEvent<unknown>).detail);
    };

    element.addEventListener(eventName, listener);

    return () => {
      element.removeEventListener(eventName, listener);
    };
  }, [element, eventName]);

  const ref = useCallback((node:T|null) => {
    setElement(node);
  }, []);

  return { ref, element };
}

/**
 * The search field the planner shows while an assignee is being added.
 *
 * The field itself is the registered `opce-autocompleter` element: it renders the ng-select markup the
 * feature specs drive, so the field is not reimplemented here. What the element is not given is the
 * search itself: it answers `[]` without asking the API while no term has been typed, and the recorded
 * `expect_user_selectable` examples open this field and expect the project's members to be offered
 * before anything is typed. The candidates are therefore read here, from the endpoint the replaced
 * component searched — `/api/v3/principals`, narrowed by the filters above — and handed to the element
 * as its `items`, which it filters locally by name as the user types.
 *
 * The element reads its inputs once, when it is created, which is why the candidate list is its `key`
 * as well: a list that changes — because another assignee was added from elsewhere, or the project
 * changed — reaches the element as new inputs, i.e. as a new element, instead of being silently
 * ignored. It is also why the field is created once that list has arrived rather than before: an
 * element created with no candidates could not be given them afterwards without losing what had been
 * typed into it.
 */
export function AssigneeAutocompleter({
  projectId, alreadySelectedIds, onSelect, onReadFailure,
}:AssigneeAutocompleterProps):ReactElement|null {
  const { project } = usePageContext();
  const scope = projectId ?? project?.id ?? '';
  const excludedIds = alreadySelectedIds.filter((id) => id !== '');
  const candidatesRequest = JSON.stringify(assigneeSearchFilters(scope, excludedIds));
  const [candidates, setCandidates] = useState<AssigneeCandidate[]|null>(null);

  /*
   * The candidate list is read per field, the way a filter row reads the values it offers: the read
   * belongs to the row rather than to the view's server state, and its own `AbortController` cancels
   * it when the row closes. A failed read leaves the field in place with nothing to offer — the row
   * the user opened must not disappear under them — and it reports itself twice over: the page that
   * mounted the field is asked to report the failure, which is what puts the API's message in front of
   * the user, and the console keeps the failure object for diagnosis. An empty list on its own would
   * read as nobody being assignable.
   */
  useEffect(() => {
    const controller = new AbortController();

    setCandidates(null);

    apiGet<unknown>(
      principalsPath({
        filters: encodeFilters(assigneeSearchFilters(scope, excludedIds)),
        pageSize: CANDIDATE_PAGE_SIZE,
      }),
      { signal: controller.signal },
    ).then(
      (collection) => {
        if (!controller.signal.aborted) {
          setCandidates(candidatesOf(collection));
        }
      },
      (error:unknown) => {
        if (!controller.signal.aborted) {
          console.error('The assignees could not be loaded.', error);
          onReadFailure?.(error);
          setCandidates([]);
        }
      },
    );

    return () => controller.abort();
  }, [candidatesRequest, onReadFailure]);

  const { ref } = useCustomElementEvent<HTMLElement>(CHANGE_EVENT, (detail) => {
    const principal = principalFromDetail(detail);

    if (principal !== undefined) {
      onSelect(principal);
    }
  });

  if (candidates === null) {
    return null;
  }


  // Compared as a string, so an array the caller rebuilt on this render does not remount the element
  // while the candidates it holds are the same.
  const items = JSON.stringify(candidates);

  return (
    <opce-autocompleter
      ref={ref}
      key={items}
      data-test-selector={AUTOCOMPLETER_SELECTOR}
      data-resource={jsonAttribute(AUTOCOMPLETER_RESOURCE)}
      data-bind-label={jsonAttribute(AUTOCOMPLETER_BIND_LABEL)}
      data-items={items}
    />
  );
}

/** Props of {@link AssigneeRemoveButton}. */
export interface AssigneeRemoveButtonProps {
  /** The principal whose lane this control removes. */
  principal:PlannerPrincipal;
  /** Removes the principal from the assignee filter, given its address. */
  onRemove:(href:string) => void;
  /**
   * Renders the control unusable, e.g. while the query behind it may not be written.
   *
   * The planner does not set it, and that is deliberate: the replaced page's remove button carried
   * no disabled state either, and the write a press under a query that may not be written is
   * refused is reported through the toast instead of being prevented at the control. The prop stays
   * as the primitive's own API.
   */
  disabled?:boolean;
}

/**
 * The remove control of one lane.
 *
 * It is addressed by the principal's id, which is what the planner's page object clicks, and named
 * for assistive technology by the translated label the lane's button has always carried. The
 * principal's own name is the lane header's to render, not this control's.
 */
export function AssigneeRemoveButton({
  principal, onRemove, disabled = false,
}:AssigneeRemoveButtonProps):ReactElement {
  const { t } = useI18n();

  return (
    <button
      type="button"
      className={REMOVE_BUTTON_CLASSES}
      data-qa-remove-assignee={principal.id}
      aria-label={t(REMOVE_LABEL_KEY)}
      disabled={disabled}
      onClick={() => onRemove(principal.href)}
    >
      <span className={REMOVE_ICON_CLASSES} aria-hidden="true" />
    </button>
  );
}

/**
 * What the write path is given: the query the change belongs to, and the rights the caller read.
 */
export interface UseAssigneeFilterSaveOptions {
  /** The query document the view holds. The save follows its own links, so nothing is built here. */
  query:HalResourceShape|undefined;
  /** The settings the view's URL carries, which the change is applied to and written from. */
  queryProps:QueryProps;
  /**
   * The name the view shows for the query.
   *
   * The write takes the name from the query document rather than from here, because a name supplied
   * to the save is what turns it into a creation: a change to a saved query must not carry one.
   */
  queryName:string;
  /** Whether the query may be written, as the caller read it from the query's own links. */
  canUpdateQuery:boolean;
  /**
   * Applies the props to the view, and puts the previous ones back when the write fails.
   *
   * This is the optimistic channel: the caller owns the props and the URL they live in, so it is the
   * only one that can show a new assignee before the server answers and take it back after a
   * refusal. Without it the change is still written, but nothing on screen moves until the caller
   * reads the query again.
   */
  onChange?:(props:QueryProps) => void;
  /**
   * Reports the document a stored write answered with, once the API has accepted it.
   *
   * The caller owns the URL the settings live in, and a write that went through leaves the settings
   * stored on the query: reporting the answer is what lets the caller stop describing them as an
   * unsaved change. It is never called for a query that was never saved -- that write stores nothing
   * and the settings stay in the URL -- and never for one the API refused, which `onChange` already
   * rolled back and the toast reported.
   */
  onSaved?:(saved:HalResourceShape) => void;
  /** The save to perform. `saveQuery` unless a spec hands in its own. */
  saveImpl?:typeof saveQuery;
}

/** What the write path reports back. */
export interface UseAssigneeFilterSaveResult {
  /** Adds the principal to the assignee filter and writes the result. */
  addAssignee:(principal:PlannerPrincipal) => Promise<void>;
  /** Removes the principal, and the whole filter along with the last one. */
  removeAssignee:(href:string) => Promise<void>;
  /** Whether a write is in flight. */
  isPending:boolean;
  /** What the last write failed with, or `null` when it has not failed. */
  error:unknown;
}

/** The id of a saved document, or `undefined` when it was never saved. */
function persistedQueryId(query:HalResourceShape|undefined):string|undefined {
  const value = (query as { id?:unknown }|undefined)?.id;

  if (typeof value === 'string' && value !== '') {
    return value;
  }

  return typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined;
}

/**
 * The optimistic write path of the planner's assignee filter.
 *
 * An add and a remove are the same write with a different helper: the new props are applied to the
 * view at once, the previous ones are held until the answer arrives, a refusal puts exactly those
 * back and reports the API's own message, and a save that went through reports the success the
 * replaced view reported after its reload. Nothing else is recorded on this side — the query the API
 * writes is its own record.
 *
 * Three cases write nothing:
 *
 * - The settings are already what was asked for, e.g. a principal that is already an assignee. The
 *   helpers hand back the very object they were given, which is what is compared here.
 * - The query has never been saved. `saveQuery` reads a supplied name as a request to create a
 *   query, so writing a filter change on the `/team_planners/new` page would add a planner to the
 *   database as a side effect of adding an assignee; the unpersisted planner keeps its settings in
 *   the URL, which is where `onChange` puts them. The success is reported because the filter did
 *   change, which is the whole of what the user sees.
 * - A saved query the caller may not write. Nothing is written and the props are untouched, so the
 *   view keeps what it showed, and the withheld change is reported through the toast a refused save
 *   reports through, rather than passing for a change that happened.
 */
export function useAssigneeFilterSave(options:UseAssigneeFilterSaveOptions):UseAssigneeFilterSaveResult {
  const {
    query, queryProps, canUpdateQuery, onChange, onSaved, saveImpl = saveQuery,
  } = options;
  const { t } = useI18n();
  const toast = useToast();
  const [inFlight, setInFlight] = useState(0);
  const [error, setError] = useState<unknown>(null);

  // The props the next change builds on. A change is applied to the caller's props as soon as it is
  // made, so a second change made before the first answer arrives has to build on the first rather
  // than on the render both were made from.
  const latestProps = useRef<QueryProps>(queryProps);

  useEffect(() => {
    latestProps.current = queryProps;
  }, [queryProps]);

  const write = useCallback(async (next:QueryProps, previous:QueryProps):Promise<void> => {
    setError(null);
    setInFlight((count) => count + 1);

    try {
      // No visibility is stated: a write to a saved query keeps the one the query already stores, and
      // a visibility supplied here would be a decision this caller never made — it made a filter
      // change, not a visibility change, and a shared planner must not become private by way of it.
      const saved = await saveImpl({ query, queryProps: next, saveAs: false });
      toast.showSuccess(t(SUCCESS_KEY));
      // The settings the change wrote are stored on the query now, so the caller is told what the API
      // answered with and can stop describing them as a change of the URL's own.
      onSaved?.(saved);
    } catch (failure) {
      latestProps.current = previous;
      onChange?.(previous);
      setError(failure);
      toast.showApiError(failure, t(FAILURE_KEY));
    } finally {
      setInFlight((count) => count - 1);
    }
  }, [saveImpl, query, onChange, onSaved, toast, t]);

  const apply = useCallback((change:(props:QueryProps) => QueryProps):Promise<void> => {
    const previous = latestProps.current;
    const next = change(previous);

    if (next === previous) {
      return Promise.resolve();
    }

    const stored = persistedQueryId(query) !== undefined;

    // A stored query the caller may not write is left exactly as it is, and the withheld change is
    // reported rather than dropped: nothing is written, the props are not touched, so the filter and
    // the lane keep the assignee they held, and the user is told why in the banner a refused save
    // shows. Whether the query may be written is the caller's decision, read from the query's own
    // links, and nothing here re-derives it. The control that asked stays live, as the replaced
    // page's remove button was -- it bound no disabled state -- so the press is answered instead of
    // prevented.
    if (stored && !canUpdateQuery) {
      toast.showError(t(FAILURE_KEY));

      return Promise.resolve();
    }

    // A planner that was never saved stores nothing -- its settings live in the URL and in the query
    // the view reads from it -- so applying the change writes no query and needs no permission to
    // write one. It is reported the way a written change is, which is what the replaced page did on
    // the same page.
    latestProps.current = next;
    onChange?.(next);

    if (!stored) {
      toast.showSuccess(t(SUCCESS_KEY));

      return Promise.resolve();
    }

    return write(next, previous);
  }, [canUpdateQuery, onChange, query, toast, t, write]);

  const addAssignee = useCallback(
    (principal:PlannerPrincipal):Promise<void> => apply(
      (props) => addAssigneeToQueryProps(props, principal),
    ),
    [apply],
  );

  const removeAssignee = useCallback(
    (href:string):Promise<void> => apply((props) => removeAssigneeFromQueryProps(props, href)),
    [apply],
  );

  return {
    addAssignee,
    removeAssignee,
    isPending: inFlight > 0,
    error,
  };
}

