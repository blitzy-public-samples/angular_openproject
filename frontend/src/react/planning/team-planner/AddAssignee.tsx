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
 * `team-planner.component.html` and the lane's remove button, and it exposes three pieces the planner
 * composes, because the planner decides where each one sits:
 *
 *   AddAssigneeButton       the footer link and the empty state's primary button.
 *   AssigneeAutocompleter   the search field shown while an assignee is being added: it reads the
 *                           candidates from `/api/v3/principals` and hosts the registered Angular
 *                           element, whose ng-select markup is what the feature specs drive.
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
 * The search leaves out the principals the planner already holds in the API rather than in the client:
 * this view does its own searching, so the exclusion travels as an `id !` filter and the answer arrives
 * already narrowed — see `assigneeSearchFilters`.
 *
 * The one write is a query save through `../chrome/SaveQueryModal`, which follows the form's own
 * actions, so no address is built here. No name is sent with it: a name supplied to that save is what
 * turns it into a creation, and a filter change on an unsaved planner would then add a planner to the
 * database. The change reaches the view through `onChange` before the server answers and is taken back
 * if it refuses; whether the query may be written at all is the caller's `canUpdateQuery`.
 *
 * The assignee filter holds principals while `query_props` carries them as ids: a value is recognised
 * as a principal by its id, its href, or the id the href ends with, and a new one is added as its id.
 */

export const ASSIGNEE_FILTER_NAME = 'assignee';

export interface PlannerPrincipal {
  id:string;
  name:string;
  href:string;
}

const ASSIGNEE_OPERATOR:FilterOperator = '=';

const EXCLUDE_OPERATOR:FilterOperator = '!';

const MEMBER_FILTER_NAME = 'member';

const ID_FILTER_NAME = 'id';

const ADD_LABEL_KEY = 'js.team_planner.add_assignee';

const REMOVE_LABEL_KEY = 'js.team_planner.remove_assignee';

const SUCCESS_KEY = 'js.notice_successful_update';

const FAILURE_KEY = 'js.hal.error.general';

const ADD_BUTTON_CLASSES = 'spot-link';

const EMPTY_STATE_BUTTON_CLASSES = 'op-team-planner--empty-state-button button -primary';

const ADD_BUTTON_SELECTOR = 'tp-assignee-add-button';

const EMPTY_STATE_BUTTON_SELECTOR = 'op-team-planner--empty-state-button';

const ADD_ICON_CLASSES = 'icon-add button--icon';

const BUTTON_TEXT_CLASSES = 'button--text';

const REMOVE_BUTTON_CLASSES = 'tp-assignee--remove';

const REMOVE_ICON_CLASSES = 'icon-remove';

const AUTOCOMPLETER_SELECTOR = 'tp-add-assignee';

/** The options come from `/api/v3/principals`: `/api/v3/users` is admin-only and answered 403, which is
 * why the replaced component searched principals itself. */
const AUTOCOMPLETER_RESOURCE = 'principals';

const AUTOCOMPLETER_BIND_LABEL = 'name';

/** The API's "whole collection" size, capped by the server at the instance's maximum page size, so the rest
 * are read by offset — see {@link readCandidates}. */
const CANDIDATE_PAGE_SIZE = -1;

const FIRST_CANDIDATE_PAGE = 1;

/** The element's own `debounceTimeMs`: this read stands in for the source it does not have. */
const CANDIDATE_SEARCH_DEBOUNCE_MS = 250;

const TYPEAHEAD_FILTER_NAME = 'typeahead';

const TYPEAHEAD_OPERATOR:FilterOperator = '**';

const CHANGE_EVENT = 'change';

const SEARCH_EVENT = 'search';

/** The values of a filter as strings: a payload another version of the view wrote may hold a bare value
 * where a list is expected, so both are read here. */
function filterValues(filter:QueryPropsFilter|undefined):string[] {
  const values = filter?.v;

  if (values === undefined || values === null) {
    return [];
  }

  const list = Array.isArray(values) ? values as unknown[] : [values];

  return list.map((value) => (typeof value === 'string' ? value : String(value)));
}

function idFromHref(href:string):string {
  const withoutFragment = href.replace(/[?#].*$/, '').replace(/\/+$/, '');

  return withoutFragment.slice(withoutFragment.lastIndexOf('/') + 1);
}

function namesPrincipal(value:string, id:string, href:string):boolean {
  if (value === href) {
    return true;
  }

  if (id === '') {
    return false;
  }

  return value === id || value.endsWith(`/${id}`);
}

function withFilterAt(props:QueryProps, filters:QueryPropsFilter[], index:number, filter:QueryPropsFilter):QueryProps {
  return {
    ...props,
    f: filters.map((existing, position) => (position === index ? filter : existing)),
  };
}

/** The props that hold the principal as an assignee, or `props` itself when they already name it: the caller
 * compares the object it holds with the one returned here to decide whether anything changed. */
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

/** The props without the principal as an assignee: the last one takes the whole filter with it, since an
 * `assignee` filter with no values would ask for work packages assigned to nobody. */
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

export interface AddAssigneeButtonProps {
  label?:string;
  variant?:'link'|'primary';
  disabled?:boolean;
  onActivate:() => void;
}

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

export interface AssigneeAutocompleterProps {
  projectId?:string;
  /**
   * The project the query document belongs to, which the search is limited to when the page names none.
   * An `assignee` filter is validated against the principals of the project its query names, so a query
   * that names a project rejects every principal outside it; the planner page itself is global, so the
   * field is over the query's project, not over the page's. With no project at all, every visible
   * principal is accepted.
   */
  queryProjectId?:string;
  alreadySelectedIds:string[];
  onSelect:(principal:PlannerPrincipal) => void;
  /**
   * Reports a candidate read the API refused. The field is a React tree of its own, mounted over the lane
   * header FullCalendar draws, so it has no toast host and the page that mounts it owns the channel.
   */
  onReadFailure?:(error:unknown) => void;
}

/**
 * The candidate request's filters: the project's `member` filter, the typed term as a `typeahead **`
 * filter, and the placed assignees as an `id !` filter.
 *
 * The replaced component dropped the principals it already held from the answer it received, which only
 * works while the view does the searching. This view does too, so the exclusion is expressed where the API
 * can apply it and the answer arrives already narrowed. The `member` filter keeps the search inside the
 * project the planner runs in, as the Angular component's own filter did, and the term is left out while
 * nothing has been typed: a `typeahead` with no value would offer nothing.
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

function asRecord(value:unknown):Record<string, unknown>|undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function jsonAttribute(value:unknown):string {
  return JSON.stringify(value) ?? 'null';
}

function readString(record:Record<string, unknown>, key:string):string {
  const value = record[key];

  return typeof value === 'string' ? value : '';
}

interface AssigneeCandidate {
  id:string;
  name:string;
  href:string;
}

function selfHrefOf(record:Record<string, unknown>):string {
  const self = asRecord(asRecord(record._links)?.self);

  return self === undefined ? '' : readString(self, 'href');
}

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

function candidatesOf(collection:unknown):AssigneeCandidate[] {
  return extractCollection<unknown>(collection)
    .map((document) => candidateOf(document))
    .filter((candidate):candidate is AssigneeCandidate => candidate !== undefined);
}

interface CollectionPaging {
  total:number;
  count:number;
  pageSize:number;
}

function countField(record:Record<string, unknown>|undefined, key:string):number|undefined {
  const value = record?.[key];

  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** The counters the answer states, or `undefined` when it states fewer than all three. */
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
 * Every candidate the filters select, across the pages the API splits the collection into: the answer's
 * own `pageSize` is what the remaining offsets are read with, because it is the size the server actually
 * served — a member beyond the instance's page-size bound could never be found otherwise.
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

  return [first, ...rest].flatMap((page) => candidatesOf(page));
}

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

function termOf(detail:unknown):string {
  const record = asRecord(detail);

  return record === undefined ? '' : readString(record, 'term');
}

function acceptEveryCandidate():boolean {
  return true;
}

interface CustomElementBinding<T extends HTMLElement> {
  ref:RefCallback<T>;
  element:T|null;
}

/**
 * The inputs of the hosted `opce-autocompleter` this file assigns on the element in the document: the
 * element reads its `data-*` attributes once, when it is constructed, then treats the same names as
 * `@Input`s, so assigning one runs its own change handling.
 */
interface HostedAutocompleter extends HTMLElement {
  items?:AssigneeCandidate[];
  searchFn?:(term:string, item:unknown) => boolean;
}

/**
 * Calls `handler` with the `detail` of one custom event the hosted element dispatches, kept in a ref so
 * that a caller's fresh closure does not re-attach the listener on every render.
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
 * Binds the element React rendered and listens for one of the custom events it dispatches; an element
 * that is replaced takes its listener with it and leaves nothing on the page.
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
 * The search field the planner shows while an assignee is being added: the registered
 * `opce-autocompleter`, whose ng-select markup the feature specs drive.
 *
 * It is given no source of its own — neither `url`, `getOptionsFn` nor `defaultData` — so its own search
 * answers `[]` and the read happens here: the project's members before anything is typed, because the
 * recorded `expect_user_selectable` examples open this field and expect them offered, then each term's
 * answer.
 *
 * The member list is the element's `key` as well as its first input, so a changed list reaches it as a new
 * element rather than being silently ignored, which is why the field is created only once that list
 * arrives. A searched answer instead goes to the `items` of the element in the document, because the field
 * being typed into must not be replaced — as `../chrome/FilterValue` does.
 */
export function AssigneeAutocompleter({
  projectId, queryProjectId, alreadySelectedIds, onSelect, onReadFailure,
}:AssigneeAutocompleterProps):ReactElement|null {
  const { project } = usePageContext();
  const scope = projectId ?? project?.id ?? queryProjectId ?? '';
  const excludedIds = alreadySelectedIds.filter((id) => id !== '');
  const candidatesRequest = JSON.stringify(assigneeSearchFilters(scope, excludedIds, ''));
  const [candidates, setCandidates] = useState<AssigneeCandidate[]|null>(null);
  /*
   * The list the field offers: held apart from `candidates` so that a searched answer does not change the
   * element's `key`, which would replace the field it was typed into.
   */
  const [offered, setOffered] = useState<AssigneeCandidate[]|null>(null);

  /*
   * The read in flight and the term waiting out the debounce; a term typed past is abandoned rather than
   * awaited, so its answer cannot replace the newer term's list.
   */
  const searchRead = useRef<AbortController|null>(null);
  const searchTimer = useRef<number|null>(null);

  /*
   * What a searched read needs, kept current for the listener: it is attached to the element once, so it
   * reads the latest scope and exclusion through this ref rather than through its own closure.
   */
  const searchInputs = useRef({ excludedIds, onReadFailure, scope });

  useEffect(() => {
    searchInputs.current = { excludedIds, onReadFailure, scope };
  });

  /** Abandons the term being read and the one waiting to be, so neither reaches the field. */
  const abandonSearch = useCallback(():void => {
    searchRead.current?.abort();
    searchRead.current = null;

    if (searchTimer.current !== null) {
      window.clearTimeout(searchTimer.current);
      searchTimer.current = null;
    }
  }, []);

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
        setOffered([]);
      },
    );
  }, []);

  /*
   * The candidate list is read per field, the way a filter row reads the values it offers: its own
   * `AbortController` cancels the read when the field closes, and a failed read leaves the field in place
   * with nothing to offer, reported through the page's toast and the console because an empty list alone
   * would read as nobody being assignable.
   */
  useEffect(() => {
    const controller = new AbortController();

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

  /* A term waiting out the debounce and an answer still on its way are both dropped when the field goes,
   * so a closed lane leaves no request behind. */
  useEffect(() => () => abandonSearch(), [abandonSearch]);

  const { ref, element } = useCustomElementEvent<HTMLElement>(CHANGE_EVENT, (detail) => {
    const principal = principalFromDetail(detail);

    if (principal !== undefined) {
      onSelect(principal);
    }
  });

  /*
   * Every term the user types is searched by the API: the element publishes its search on itself and has no
   * source of its own, so this is where the term arrives. It waits out the element's own debounce, and the
   * read it replaces is abandoned first, so only the newest term writes the list.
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
   * `items` is one of the element's own inputs: assigning it hands the list to the ng-select it renders,
   * without the element being replaced.
   */
  useEffect(() => {
    if (element === null) {
      return;
    }

    (element as HostedAutocompleter).items = offered ?? undefined;
  }, [element, offered]);

  /*
   * The predicate the element filters its list by, which lets every candidate through: ng-select filters by
   * `bindLabel` (`name`) whenever no source of its own is configured, and the API matched the term against
   * the login and the mail address as well, so filtering again by name would drop what the server found.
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


  // Compared as a string, so a rebuilt array holding the same candidates does not remount the element.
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

export interface AssigneeRemoveButtonProps {
  principal:PlannerPrincipal;
  onRemove:(href:string) => void;
  /**
   * Renders the control unusable. The planner does not set it, and deliberately: the replaced page's remove
   * button carried no disabled state either, and a refused write is reported through the toast.
   */
  disabled?:boolean;
}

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

export interface UseAssigneeFilterSaveOptions {
  query:HalResourceShape|undefined;
  queryProps:QueryProps;
  /**
   * The name the view shows for the query. The write takes it from the query document, because a name
   * supplied to the save is what turns it into a creation.
   */
  queryName:string;
  canUpdateQuery:boolean;
  /**
   * Applies the props to the view and puts the previous ones back when the write fails: the optimistic
   * channel, since the caller owns the props and the URL they live in.
   */
  onChange?:(props:QueryProps) => void;
  /**
   * Reports the document a stored write answered with, once the API has accepted it, which is what lets
   * the caller stop describing the settings as an unsaved change. Never called for a query that was never
   * saved, and never for one the API refused.
   */
  onSaved?:(saved:HalResourceShape) => void;
  saveImpl?:typeof saveQuery;
}

export interface UseAssigneeFilterSaveResult {
  addAssignee:(principal:PlannerPrincipal) => Promise<void>;
  removeAssignee:(href:string) => Promise<void>;
  isPending:boolean;
  error:unknown;
}

function persistedQueryId(query:HalResourceShape|undefined):string|undefined {
  const value = (query as { id?:unknown }|undefined)?.id;

  if (typeof value === 'string' && value !== '') {
    return value;
  }

  return typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined;
}

/**
 * The optimistic write path of the planner's assignee filter: an add and a remove are the same write with a
 * different helper. The new props reach the view at once, a refusal puts exactly those back and reports the
 * API's own message, and a write that went through reports the success the replaced page reported.
 */
export function useAssigneeFilterSave(options:UseAssigneeFilterSaveOptions):UseAssigneeFilterSaveResult {
  const {
    query, queryProps, canUpdateQuery, onChange, onSaved, saveImpl = saveQuery,
  } = options;
  const { t } = useI18n();
  const toast = useToast();
  const [inFlight, setInFlight] = useState(0);
  const [error, setError] = useState<unknown>(null);

  // The props the next change builds on: a second change made before the first answer arrives has to build
  // on the first rather than on the render both were made from.
  const latestProps = useRef<QueryProps>(queryProps);

  useEffect(() => {
    latestProps.current = queryProps;
  }, [queryProps]);

  const write = useCallback(async (next:QueryProps, previous:QueryProps):Promise<void> => {
    setError(null);
    setInFlight((count) => count + 1);

    try {
      // No visibility is stated: a write to a saved query keeps the one the query already stores, and a
      // visibility supplied here would be a decision this caller never made — a shared planner must not
      // become private by way of a filter change.
      const saved = await saveImpl({ query, queryProps: next, saveAs: false });
      toast.showSuccess(t(SUCCESS_KEY));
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

    // A stored query the caller may not write is left as it is, and the withheld change is reported rather
    // than dropped: the props are not touched, so the filter and the lane keep the assignee they held, and
    // the user is told why in the banner a refused save shows.
    if (stored && !canUpdateQuery) {
      toast.showError(t(FAILURE_KEY));

      return Promise.resolve();
    }

    // A planner that was never saved stores nothing — its settings live in the URL and in the query the
    // view reads from it — so applying the change writes no query and needs no permission to write one.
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

