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
 *                           feature specs drive.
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
 * The element does not search it. It is created without a source of its own, so its own search
 * answers `[]`, while the recorded `expect_user_selectable` examples open this field and expect every
 * member of the project to be offered before anything is typed. The candidates are therefore read
 * here, across every page the collection is split into — the project's members first, then the answer
 * to each term the user types — and handed to the element as its `items`. `users` is the wrong
 * collection for the same read twice over: `/api/v3/users` is admin-only, so a project member's search
 * answered 403 and the dropdown stayed empty, and the replaced component searched
 * `apiV3Service.principals` itself.
 */
const AUTOCOMPLETER_RESOURCE = 'principals';

/** The field of a candidate the element labels it by. */
const AUTOCOMPLETER_BIND_LABEL = 'name';

/**
 * `pageSize=-1` is the API's "whole collection" request, which the replaced search sent as well.
 *
 * The server resolves it to the instance's maximum page size rather than to every document, so the
 * answer is one page of the collection and the rest are read by offset — see {@link readCandidates}.
 */
const CANDIDATE_PAGE_SIZE = -1;

/** The offset the API numbers the first page of a collection with. */
const FIRST_CANDIDATE_PAGE = 1;

/**
 * How long a typed term is left to settle before it is searched.
 *
 * The element debounces a term by `debounceTimeMs` before it asks a source of its own, and this read
 * stands in for that source, so it waits the same moment rather than one of its own. A term the user
 * has typed past in the meantime never reaches the API.
 */
const CANDIDATE_SEARCH_DEBOUNCE_MS = 250;

/** The filter that searches a principal's names, which is the one the replaced field searched with. */
const TYPEAHEAD_FILTER_NAME = 'typeahead';

/** The operator that matches the term anywhere in those names. */
const TYPEAHEAD_OPERATOR:FilterOperator = '**';

/** The change the element reports when a principal is picked, as Angular surfaces its outputs. */
const CHANGE_EVENT = 'change';

/**
 * The search the element reports as the user types, as Angular surfaces its outputs.
 *
 * The element has no source of its own in this field, so that event is the only word on the term the
 * user is searching by.
 */
const SEARCH_EVENT = 'search';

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
  /**
   * The project the query document belongs to, which the search is limited to when the page names none.
   *
   * An `assignee` filter is validated against the principals of the project its query belongs to
   * (`Queries::WorkPackages::Filter::PrincipalLoader` reads `project.principals`), so a query that
   * names a project rejects every principal outside it. The planner reads the project off the query
   * document's own `project` link and passes it here, because the planner page itself is global: the
   * field is over the query's project, not over the page's. A field left without any project, which
   * is a query that spans every project, searches every visible principal — the set that query's own
   * filter accepts.
   */
  queryProjectId?:string;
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
 * The filters the candidate request carries: the project's members, the term typed, what is placed.
 *
 * The replaced Angular component dropped the principals it already held from the answer it received,
 * which is only possible while the view does the searching. This view does the searching, so the same
 * exclusion is expressed where the API can apply it — as an `id !` filter — and the answer arrives
 * already narrowed. The `member` filter keeps the search inside the project the planner runs in, as
 * the Angular component's own filter did; only a field with no project to scope it to — one over a
 * query that belongs to no project, on a page that names none — searches every principal.
 *
 * The term is the `typeahead **` filter the replaced field's per-keystroke search carried, and it is
 * left out while nothing has been typed, so the field opens on the project's members. An empty term
 * is what the field had before the user touched it, and a `typeahead` with no value would search for
 * nothing and offer nothing.
 */
function assigneeSearchFilters(
  projectId:string,
  alreadySelectedIds:string[],
  term:string,
):FilterTuple[] {
  const filters:FilterTuple[] = [];

  if (projectId !== '') {
    filters.push([MEMBER_FILTER_NAME, ASSIGNEE_OPERATOR, [projectId]]);
  }

  if (term !== '') {
    filters.push([TYPEAHEAD_FILTER_NAME, TYPEAHEAD_OPERATOR, [term]]);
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
 * The counters one page of a collection answers with.
 *
 * A HAL collection carries them as top-level numbers next to its `_embedded` elements, and they say
 * whether the page received is the whole collection.
 */
interface CollectionPaging {
  /** How many documents the collection holds in all. */
  total:number;
  /** How many of them this page carries. */
  count:number;
  /** The page size the server actually served, which is what the remaining offsets are read with. */
  pageSize:number;
}

/** A count field of a payload, or `undefined` when it carries anything but a count there. */
function countField(record:Record<string, unknown>|undefined, key:string):number|undefined {
  const value = record?.[key];

  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * The counters a collection answer states, or `undefined` when it states fewer than all three.
 *
 * All three are needed to tell whether there is more to read, so a document that omits one of them is
 * read as a collection with nothing beyond the page in hand rather than guessed at.
 */
function pagingOf(collection:unknown):CollectionPaging|undefined {
  const record = asRecord(collection);
  const total = countField(record, 'total');
  const count = countField(record, 'count');
  const pageSize = countField(record, 'pageSize');

  if (total === undefined || count === undefined || pageSize === undefined) {
    return undefined;
  }

  return { count, pageSize, total };
}

/**
 * Every candidate one filter list selects, across every page the API splits the collection into.
 *
 * The first page is asked for as the whole collection — `pageSize=-1`, from the first offset — and the
 * answer's own `pageSize` is what the remaining offsets are read with, because that is the size the
 * server actually served. This is the walk the replaced field's `getPaginatedResults()` performed, and
 * it is the reason the field cannot be read with one request: a member beyond the instance's page-size
 * bound would never be offered and could never be found. The remaining pages are read together and the
 * answers concatenated in page order, so the list the field offers is in the order the API wrote it.
 */
async function readCandidates(filters:FilterTuple[], signal:AbortSignal):Promise<AssigneeCandidate[]> {
  const filtersParam = encodeFilters(filters);
  const first = await apiGet<unknown>(
    principalsPath({ filters:filtersParam, pageSize:CANDIDATE_PAGE_SIZE, offset:FIRST_CANDIDATE_PAGE }),
    { signal },
  );
  const paging = pagingOf(first);

  if (paging === undefined || paging.pageSize === 0 || paging.total <= paging.count) {
    return candidatesOf(first);
  }

  const pagesRemaining = Math.ceil((paging.total - paging.count) / paging.pageSize);
  const rest = await Promise.all(
    Array.from({ length:pagesRemaining }, (_unread, index) => apiGet<unknown>(
      principalsPath({ filters:filtersParam, pageSize:paging.pageSize, offset:index + 2 }),
      { signal },
    )),
  );

  // Concatenated in page order: the first answer, then the ones read for the offsets after it.
  return [first, ...rest].flatMap((page) => candidatesOf(page));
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

/** The term of the search the element reported, or `''` when the report carries none. */
function termOf(detail:unknown):string {
  const record = asRecord(detail);

  return record === undefined ? '' : readString(record, 'term');
}

/**
 * Accepts every candidate of the list the field holds.
 *
 * The predicate the element's own filtering is given, so that the answer a searched read produced is
 * offered as it arrived — see the assignment in {@link AssigneeAutocompleter} for why.
 */
function acceptEveryCandidate():boolean {
  return true;
}

/** What listening to a hosted element needs: the reference to bind, and the element once it exists. */
interface CustomElementBinding<T extends HTMLElement> {
  ref:RefCallback<T>;
  element:T|null;
}

/**
 * The inputs of the hosted `opce-autocompleter` this file assigns on the element in the document.
 *
 * The element reads its `data-*` attributes once, when it is constructed, and treats the same names as
 * `@Input`s afterwards: assigning one runs the component's own change handling, which is how a value
 * that arrives after the element was painted reaches the ng-select it renders.
 */
interface HostedAutocompleter extends HTMLElement {
  /** The candidates the field offers, which the element hands to the ng-select it renders. */
  items?:AssigneeCandidate[];
  /** The predicate that element filters the list it holds by on every keystroke. */
  searchFn?:(term:string, item:unknown) => boolean;
}

/**
 * Calls `handler` with the `detail` of one custom event the given hosted element dispatches.
 *
 * Angular elements publish their outputs as `CustomEvent`s on the element itself, so the listener is
 * attached and detached here by the very reference that added it. The handler is kept in a ref so that
 * a caller's fresh closure does not re-attach the listener on every render.
 */
function useElementEvent(
  element:HTMLElement|null,
  eventName:string,
  handler:(detail:unknown) => void,
):void {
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
}

/**
 * Binds the element React rendered and listens for one of the custom events it dispatches.
 *
 * An element that is replaced — which is how a changed input reaches one, since these elements read
 * their attributes once — takes its listener with it and leaves nothing on the page.
 */
function useCustomElementEvent<T extends HTMLElement>(
  eventName:string,
  handler:(detail:unknown) => void,
):CustomElementBinding<T> {
  const [element, setElement] = useState<T|null>(null);

  useElementEvent(element, eventName, handler);

  const ref = useCallback((node:T|null) => {
    setElement(node);
  }, []);

  return { ref, element };
}

/**
 * The search field the planner shows while an assignee is being added.
 *
 * The field itself is the registered `opce-autocompleter` element: it renders the ng-select markup the
 * feature specs drive, so the field is not reimplemented here. What the element is not given is a
 * source of its own: it is created with neither `url`, `getOptionsFn` nor `defaultData`, so its own
 * search answers `[]`. The search is therefore read here, from the endpoint the replaced component
 * searched — `/api/v3/principals`, narrowed by the filters above — exactly as that component did it:
 * the project's members before anything is typed, because the recorded `expect_user_selectable`
 * examples open this field and expect them offered, and then the answer to each term the user types.
 *
 * The list of members is what the element is created with, which is why it is its `key` as well: that
 * list changing — another assignee added from elsewhere, or another project — reaches the element as
 * new inputs, i.e. as a new element, instead of being silently ignored. It is also why the field is
 * created once that list has arrived rather than before: an element created with no candidates could
 * not be given them afterwards without losing what had been typed into it.
 *
 * An answer to a term takes the other route, because the element the user is typing into must not be
 * replaced: it is assigned to the `items` of the element already in the document, which is the way
 * `../chrome/FilterValue` hands a hosted autocompleter a list as well.
 */
export function AssigneeAutocompleter({
  projectId, queryProjectId, alreadySelectedIds, onSelect, onReadFailure,
}:AssigneeAutocompleterProps):ReactElement|null {
  const { project } = usePageContext();
  /*
   * The project the candidates are read from: the caller's, the page's, or the one the query belongs
   * to. The last is what keeps the field offering principals that can be assigned — a query whose
   * `assignee` values are validated against one project's members rejects every other principal, so a
   * pick the field offered but the query refuses is a pick that cannot succeed. Only a query that
   * belongs to no project, and a page that names none either, is searched across every principal.
   */
  const scope = projectId ?? project?.id ?? queryProjectId ?? '';
  const excludedIds = alreadySelectedIds.filter((id) => id !== '');
  const candidatesRequest = JSON.stringify(assigneeSearchFilters(scope, excludedIds, ''));
  const [candidates, setCandidates] = useState<AssigneeCandidate[]|null>(null);
  /*
   * The candidates the field offers now.
   *
   * It follows {@link candidates} until the user types, and each searched answer replaces it. The two
   * are held apart so that a searched answer does not change the element's `key`: the field it was
   * typed into would be replaced along with it, taking the term and the open dropdown away.
   */
  const [offered, setOffered] = useState<AssigneeCandidate[]|null>(null);

  /*
   * The read in flight for a term, and the term waiting out the debounce.
   *
   * A term the user has typed past is abandoned rather than awaited: its answer would otherwise
   * replace the list the newer term asked for, so a fast typist would see the results of a half-typed
   * word. Both belong to the field and neither outlives it.
   */
  const searchRead = useRef<AbortController|null>(null);
  const searchTimer = useRef<number|null>(null);

  /*
   * What a searched read needs, kept current for the listener.
   *
   * The listener is attached to the element once, so it reads the state of the render it fires in
   * through this rather than through the closure it was attached with: the scope and the exclusion
   * change while the field is open, when another assignee is added.
   */
  const searchInputs = useRef({ excludedIds, onReadFailure, scope });

  useEffect(() => {
    searchInputs.current = { excludedIds, onReadFailure, scope };
  });

  /**
   * Abandons the term being read and the one waiting to be, so neither reaches the field.
   *
   * Called when a newer term arrives, when the field is built anew, and when it goes away.
   */
  const abandonSearch = useCallback(():void => {
    searchRead.current?.abort();
    searchRead.current = null;

    if (searchTimer.current !== null) {
      window.clearTimeout(searchTimer.current);
      searchTimer.current = null;
    }
  }, []);

  /** Read the candidates one term selects, across every page, and offer them. */
  const searchFor = useCallback((term:string):void => {
    const controller = new AbortController();
    const { excludedIds:excluded, onReadFailure:reportFailure, scope:searchScope } = searchInputs.current;

    searchRead.current = controller;

    void readCandidates(
      assigneeSearchFilters(searchScope, excluded, term),
      controller.signal,
    ).then(
      (list) => {
        if (!controller.signal.aborted) {
          setOffered(list);
        }
      },
      (error:unknown) => {
        // A term the field has moved past has not failed: the answer it was waiting for is simply no
        // longer the one being shown.
        if (controller.signal.aborted) {
          return;
        }

        console.error('The assignees could not be searched.', error);
        reportFailure?.(error);
        // The list of a previous term is not what this term selects, and leaving it up would offer
        // candidates the user's term does not name.
        setOffered([]);
      },
    );
  }, []);

  /*
   * The candidate list is read per field, the way a filter row reads the values it offers: the read
   * belongs to the row rather than to the view's server state, and its own `AbortController` cancels
   * it when the row closes. It is read across every page the collection is split into, so a project
   * with more members than one page holds still offers all of them. A failed read leaves the field in
   * place with nothing to offer — the row the user opened must not disappear under them — and it
   * reports itself twice over: the page that mounted the field is asked to report the failure, which is
   * what puts the API's message in front of the user, and the console keeps the failure object for
   * diagnosis. An empty list on its own would read as nobody being assignable.
   */
  useEffect(() => {
    const controller = new AbortController();

    // A term read for the list this read replaces is abandoned with it: its answer would land on the
    // field that is about to be built, which holds no such term.
    abandonSearch();
    setCandidates(null);

    void readCandidates(
      assigneeSearchFilters(scope, excludedIds, ''),
      controller.signal,
    ).then(
      (list) => {
        if (!controller.signal.aborted) {
          setCandidates(list);
          setOffered(list);
        }
      },
      (error:unknown) => {
        if (!controller.signal.aborted) {
          console.error('The assignees could not be loaded.', error);
          onReadFailure?.(error);
          setCandidates([]);
          setOffered([]);
        }
      },
    );

    return () => controller.abort();
  }, [abandonSearch, candidatesRequest, onReadFailure]);

  /*
   * Nothing the field queued outlives it: a term waiting out the debounce and an answer still on its
   * way are both dropped, so a lane that closes leaves no request behind to write into it.
   */
  useEffect(() => () => abandonSearch(), [abandonSearch]);

  const { ref, element } = useCustomElementEvent<HTMLElement>(CHANGE_EVENT, (detail) => {
    const principal = principalFromDetail(detail);

    if (principal !== undefined) {
      onSelect(principal);
    }
  });

  /*
   * Every term the user types is searched by the API, as the replaced field searched it.
   *
   * The element publishes its search on itself and has no source of its own, so this is where the term
   * arrives. It waits out the element's own debounce and then reads the field, and the read it
   * replaces is abandoned first: only the newest term may write the list the field offers.
   */
  useElementEvent(element, SEARCH_EVENT, (detail) => {
    const term = termOf(detail);

    abandonSearch();
    searchTimer.current = window.setTimeout(() => {
      searchTimer.current = null;
      searchFor(term);
    }, CANDIDATE_SEARCH_DEBOUNCE_MS);
  });

  /*
   * The list the field offers, applied to the element already in the document.
   *
   * `items` is one of the element's Angular inputs: assigning it hands the list to the ng-select the
   * element renders, so a searched answer reaches the field without the element being replaced. It is
   * applied when the list itself changes, not on every render, where the field may hold a fresh array
   * of the same candidates.
   */
  useEffect(() => {
    if (element === null) {
      return;
    }

    (element as HostedAutocompleter).items = offered ?? undefined;
  }, [element, offered]);

  /*
   * The predicate the element filters its list by, which lets every candidate through.
   *
   * ng-select filters the items it holds by `bindLabel` (`name`) on each keystroke whenever no source
   * of its own is configured, which is this field's case. The list it holds after a search is already
   * the API's answer to the term, and the API matched that term against the login and the mail address
   * as well as the name, so filtering it a second time by name would drop principals the server did
   * find — a member found by their mail address would never be offered.
   */
  useEffect(() => {
    if (element === null) {
      return;
    }

    (element as HostedAutocompleter).searchFn = acceptEveryCandidate;
  }, [element]);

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

