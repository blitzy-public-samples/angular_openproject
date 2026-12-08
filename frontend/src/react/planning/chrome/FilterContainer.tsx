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
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import type { ChangeEvent, ReactElement } from 'react';
import { apiGet } from '../api/client';
import { sameOriginHref } from '../api/endpoints';
import { extractCollection, extractEmbedded, findLink } from '../api/hal';
import type { HalResourceShape } from '../api/hal';
import { useI18n } from '../i18n/useI18n';
import type { QueryProps, QueryPropsFilter } from '../query/useQueryProps';
import { FilterValue } from './FilterValue';
import type { FilterValueChange } from './FilterValue';

/*
 * The advanced filter panel of the planning views: the `.work-packages--filters-optional-container`
 * the toolbar's filter button shows and hides. It replaces the Angular filter container directive and
 * the query-filters component it renders, and reproduces the DOM those two produce, because the
 * filter page object of the recorded feature specs drives that DOM: the container class, the
 * `#query_form_content` its absence is asserted on, `#filter_search` with the filter-by-text field,
 * one `#filter_<id>` row per applied filter, and the always-present add-filter row whose ng-select
 * input the specs type into.
 *
 * The panel holds three kinds of row and owns the markup of none of their editors:
 *
 * - The search row writes the `search` filter of the query payload, debounced as the Angular
 *   component debounces it, and removes the filter when the term empties.
 * - One `FilterValue` row per applied filter, which renders the row and its editors itself.
 * - The add-filter row, which offers the filters the query schema publishes and the query does not
 *   use yet. Its list is an `<opce-autocompleter>`: the specs select from ng-select markup, so the
 *   element that produces it is hosted rather than reproduced. Angular elements read their inputs
 *   once, when they are created, so the element is remounted whenever the list it offers changes.
 *
 * The container never decides which filters a view hides, never writes a URL and never counts the
 * filters: the view passes the hidden list, owns navigation, and shows the count. It reports a
 * change as the next `QueryProps` and lets the view persist it, which is also what makes a refused
 * write roll back in one place.
 *
 * The applied filters come from the query document's `_embedded.filters`; the filters that can still
 * be added come from the query schema the document links to. That document is read here, once per
 * query, with its own `AbortController` rather than through a cache key: no other component wants a
 * filter schema, and the same shape of read happens per row inside `FilterValue`. A failed read is
 * not an error state of the panel — the applied filters still render and the add-filter row is
 * offered empty — because the messaging belongs to the view's toast, not to a container.
 */

/** The container the filter page object selects the panel by. */
const CONTAINER_CLASS = 'work-packages--filters-optional-container';
/** Marks the container as loaded, as the Angular directive does once the filters are known. */
const LOADED_MODIFIER = '-loaded';
/** The id the filter page object asserts the absence of while the panel is closed. */
const FORM_CONTENT_ID = 'query_form_content';
/** The id of the search field, which the page object sets by id. */
const SEARCH_INPUT_ID = 'filter-by-text-input';
/** The filter the search field writes, as the query payload names it. */
const SEARCH_FILTER = 'search';
/** The operator the search field writes, as the Angular component sets it. */
const SEARCH_OPERATOR = '**';
/** How long the search field waits for the typing to settle before it writes. */
const SEARCH_DEBOUNCE_MS = 500;
/** The id the add-filter row's label points at and the ng-select carries. */
const ADD_FILTER_ID = 'add_filter_select';
/** The class the ng-select of the add-filter row carries. */
const ADD_FILTER_CLASS = 'add_filter_select';
/** The relation the query schema embeds its per-filter schemas under. */
const FILTER_SCHEMAS_RELATION = 'filtersSchemas';
/** The octicon glyph of the close control of the panel. */
const CLOSE_ICON_PATH = 'M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.749.749 0 0 1 1.275.326.75.75 0 0 1-.215.734L9.06 8l3.22 3.22a.749.749 0 0 1-.326 1.275.75.75 0 0 1-.734-.215L8 9.06l-3.22 3.22a.75.75 0 0 1-1.042-.018.75.75 0 0 1-.018-1.042L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06';

/**
 * The filters that can never be edited as a row, whichever view renders the panel.
 *
 * The list is the fixed part of `WorkPackageViewFiltersService.hidden`: the filter the search row
 * writes, the date window the calendar and the planner decide themselves, the relation filters the
 * views set on the user's behalf, and the filters the work package list writes internally. A view
 * adds to it through `hiddenFilters`; it cannot remove an entry, which is why the base list lives
 * here rather than in the view.
 */
const BASE_HIDDEN_FILTERS:string[] = [
  'datesInterval',
  'precedes',
  'follows',
  'relates',
  'duplicates',
  'duplicated',
  'blocks',
  'blocked',
  'partof',
  'includes',
  'requires',
  'required',
  SEARCH_FILTER,
  // The filter is named subjectOrId but the API only ever names it subjectOr.
  'subjectOrId',
  'subjectOr',
  'manualSort',
  'typeahead',
];

export interface FilterContainerProps {
  /** The query document as the API returned it; its embedded filters are the applied rows. */
  query?:HalResourceShape;
  /** The query settings the view holds; a change is reported as the next object of this shape. */
  queryProps?:QueryProps;
  /** Whether the panel shows its rows; closed, the container renders empty. */
  visible:boolean;
  /**
   * Filters this view never offers, such as the assignees the Team Planner models as lanes. The
   * view decides the list; the container only applies it.
   */
  hiddenFilters?:string[];
  /** Whether the view is still loading the query, which keeps the container from marking itself loaded. */
  loading?:boolean;
  // Function types rather than method signatures: the props are passed on unbound, which the
  // repository's `unbound-method` lint rule rejects for methods.
  /** Reports the query settings that result from an edit of the panel. */
  onFiltersChange:(next:QueryProps) => void;
  /** Closes the panel; without it the panel offers no close control. */
  onCloseRequest?:() => void;
}

/** One filter the add-filter row offers: its query payload name, its label and its first operator. */
interface CandidateFilter {
  /** The id the query payload names the filter by, such as `status` or `startDate`. */
  id:string;
  /** The translated name the list shows and the specs search for. */
  name:string;
  /** The operator a filter that is added starts with, as its schema lists it first. */
  operator:string;
}

/** One applied filter: its payload name, and the document that carries the row's own links. */
interface AppliedFilter {
  /** The id the query payload names the filter by. */
  id:string;
  /** The filter instance document, handed to the row unchanged. */
  document:HalResourceShape;
}

/**
 * The advanced filter panel of the planning views.
 *
 * Closed, it renders the container alone, because the page object asserts that the form content is
 * gone rather than hidden. Open, it renders the search row, the applied rows and the add-filter row,
 * in the order and with the separators the Angular templates use.
 */
export function FilterContainer({
  query,
  queryProps,
  visible,
  hiddenFilters,
  loading = false,
  onFiltersChange,
  onCloseRequest,
}:FilterContainerProps):ReactElement {
  const { t } = useI18n();

  const hidden = useMemo(
    () => new Set([...BASE_HIDDEN_FILTERS, ...(hiddenFilters ?? [])]),
    [hiddenFilters],
  );

  const applied = useMemo(() => appliedFilters(query), [query]);
  const candidates = useCandidateFilters(query);
  const published = useMemo(() => new Set(candidates.map((candidate) => candidate.id)), [candidates]);

  // The list an edit writes from: the settings the view holds, or, while the URL carries none, the
  // filters the query document was loaded with. Both are needed, because a saved query opens with
  // its filters in the document and an edited one carries them in the URL.
  const baseline = useMemo(
    () => queryProps?.f ?? filtersOf(applied),
    [applied, queryProps],
  );

  const rows = useMemo(
    () => applied.filter((entry) => !hidden.has(entry.id)
      && !isTemplated(entry.document)
      // A filter the schema no longer publishes is dropped once the schema has arrived. While the
      // schema is loading, or after its read failed, the applied filters still render.
      && (published.size === 0 || published.has(entry.id))),
    [applied, hidden, published],
  );

  const used = useMemo(
    () => new Set([
      ...applied.map((entry) => entry.id),
      ...(queryProps?.f ?? []).map((filter) => filter.n),
    ]),
    [applied, queryProps],
  );

  const remaining = useMemo(
    () => candidates.filter((candidate) => !hidden.has(candidate.id) && !used.has(candidate.id)),
    [candidates, hidden, used],
  );

  // The row that was just added takes the focus, as the Angular component focuses the filter it
  // instantiates. It stays marked until another filter is added, which is what lets the row's own
  // editor decide when to move the focus.
  const [focused, setFocused] = useState<string|null>(null);

  const emit = useCallback((filters:QueryPropsFilter[]) => {
    onFiltersChange({ ...queryProps, f: filters });
  }, [onFiltersChange, queryProps]);

  const changeFilter = useCallback((name:string, change:FilterValueChange) => {
    emit(upsertFilter(baseline, name, change));
  }, [baseline, emit]);

  const removeFilter = useCallback((name:string) => {
    emit(baseline.filter((filter) => filter.n !== name));
  }, [baseline, emit]);

  const addFilter = useCallback((candidate:CandidateFilter) => {
    if (candidate.operator === '') {
      // A filter whose schema published no operator cannot be written: the query payload drops an
      // entry without one, so adding it would show a row the next load has lost.
      return;
    }

    setFocused(candidate.id);
    emit(upsertFilter(baseline, candidate.id, { operator: candidate.operator, values: [] }));
  }, [baseline, emit]);

  const selectCandidate = useCallback((detail:unknown) => {
    const id = idOf(detail);
    const candidate = remaining.find((entry) => entry.id === id);

    if (candidate !== undefined) {
      addFilter(candidate);
    }
  }, [addFilter, remaining]);

  const completer = useCustomElementEvent<HTMLElement>('change', selectCandidate);

  const searchTerm = useMemo(() => searchValueOf(baseline), [baseline]);

  const changeSearchTerm = useCallback((term:string) => {
    if (term === searchValueOf(baseline)) {
      return;
    }

    emit(term === ''
      ? baseline.filter((filter) => filter.n !== SEARCH_FILTER)
      : upsertFilter(baseline, SEARCH_FILTER, { operator: SEARCH_OPERATOR, values: [term] }));
  }, [baseline, emit]);

  // The second separator appears between the applied filters and the add-filter row only while the
  // search filter is in force, which is the condition the Angular component computes.
  const separated = rows.length > 0 && applied.some((entry) => entry.id === SEARCH_FILTER);

  const closeControl = onCloseRequest === undefined ? null : (
    <button
      type="button"
      className="Button Button--iconOnly Button--invisible Button--medium advanced-filters--close"
      aria-label={t('js.close_form_title')}
      onClick={onCloseRequest}
    >
      <svg
        className="octicon Button-visual"
        viewBox="0 0 16 16"
        width="16"
        height="16"
        fill="currentColor"
        aria-hidden="true"
        focusable="false"
      >
        <path d={CLOSE_ICON_PATH} />
      </svg>
    </button>
  );

  const loaded = query !== undefined && !loading;

  return (
    <div className={loaded ? `${CONTAINER_CLASS} ${LOADED_MODIFIER}` : CONTAINER_CLASS}>
      {visible ? (
        <div id={FORM_CONTENT_ID} className="hide-when-print">
          <fieldset id="filters" className="advanced-filters--container">
            <legend>{t('js.label_selected_filter_list')}</legend>
            {closeControl}

            <ul className="advanced-filters--filters">
              <li id="filter_search" className="advanced-filters--filter --without-operator">
                <label
                  htmlFor={SEARCH_INPUT_ID}
                  className="advanced-filters--filter-name"
                  title={t('js.work_packages.label_filter_by_text')}
                >
                  {t('js.work_packages.label_filter_by_text')}
                </label>
                <div className="advanced-filters--filter-value">
                  <SearchInput
                    value={searchTerm}
                    placeholder={t('js.work_packages.placeholder_filter_by_text')}
                    onTerm={changeSearchTerm}
                  />
                </div>
              </li>

              <li className="advanced-filters--spacer" />

              {rows.map((entry) => (
                <FilterValue
                  key={entry.id}
                  filter={entry.document}
                  shouldFocus={focused === entry.id}
                  onChange={(change:FilterValueChange) => changeFilter(entry.id, change)}
                  onRemove={() => removeFilter(entry.id)}
                />
              ))}

              {separated ? <li className="advanced-filters--spacer" /> : null}

              <li className="advanced-filters--add-filter">
                <label
                  htmlFor={ADD_FILTER_ID}
                  className="advanced-filters--add-filter-label"
                  aria-hidden="true"
                >
                  <span className="advanced-filters--add-filter-label-icon" aria-hidden="true" />
                  {`${t('js.work_packages.label_filter_add')}:`}
                </label>
                {/* The visible label above is a caption; this one is the accessible name of the
                    select, which is what the Angular template splits it into. */}
                <label htmlFor={ADD_FILTER_ID} className="sr-only">
                  {`${t('js.work_packages.label_filter_add')} ${t('js.filter.description.text_open_filter')} ${t('js.filter.description.text_close_filter')}`}
                </label>
                <div className="advanced-filters--add-filter-value">
                  {/* Keyed by the list it offers: a hosted element reads its inputs once, so a new
                      list — and the reset a selection needs — is a new element. */}
                  <opce-autocompleter
                    key={remaining.map((candidate) => candidate.id).join(',')}
                    ref={completer.ref}
                    data-id={jsonAttribute(ADD_FILTER_ID)}
                    data-classes={jsonAttribute(ADD_FILTER_CLASS)}
                    data-items={jsonAttribute(remaining.map((candidate) => ({ id: candidate.id, name: candidate.name })))}
                    data-bind-label={jsonAttribute('name')}
                    data-multiple="false"
                    data-clearable="true"
                    data-clear-on-backspace="true"
                    data-close-on-select="true"
                    data-virtual-scroll="true"
                    data-default-data="false"
                    // The element focuses its select as it renders; the add-filter row never took the
                    // focus in the Angular template, so it does not start doing so here.
                    data-focus-directly="false"
                    data-placeholder={jsonAttribute(t('js.placeholders.selection'))}
                    data-aria-label={jsonAttribute(t('js.work_packages.label_filter_add'))}
                  />
                </div>
              </li>
            </ul>
          </fieldset>
        </div>
      ) : null}
    </div>
  );
}

interface SearchInputProps {
  /** The term the query holds, which the field shows until the user types another one. */
  value:string;
  placeholder:string;
  /** Reports the term once the typing has settled. */
  onTerm:(term:string) => void;
}

/**
 * The filter-by-text field of the search row.
 *
 * It writes on a delay rather than on every keystroke: each write reloads the query, so the Angular
 * component debounces it, and the specs that read the term back out of the URL need the same pause.
 * The field keeps its own draft so typing never waits for the round trip, and adopts a term that
 * changed for a reason other than this field — a query restored from the URL, a removed filter.
 */
function SearchInput({ value, placeholder, onTerm }:SearchInputProps):ReactElement {
  const [draft, setDraft] = useState(value);
  const timer = useRef<number|null>(null);
  const commit = useRef(onTerm);

  useEffect(() => {
    commit.current = onTerm;
  }, [onTerm]);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  // A pending write belongs to the field: leaving the page must not fire it against a query the
  // view no longer shows.
  useEffect(() => () => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
    }
  }, []);

  const change = (event:ChangeEvent<HTMLInputElement>):void => {
    const term = event.target.value;
    setDraft(term);

    if (timer.current !== null) {
      window.clearTimeout(timer.current);
    }

    timer.current = window.setTimeout(() => {
      timer.current = null;
      commit.current(term);
    }, SEARCH_DEBOUNCE_MS);
  };

  return (
    <input
      id={SEARCH_INPUT_ID}
      className="advanced-filters--text-field"
      type="text"
      placeholder={placeholder}
      value={draft}
      onChange={change}
    />
  );
}

interface CustomElementBinding<T extends HTMLElement> {
  ref:(node:T|null) => void;
}

/**
 * Listens for one custom event of a hosted Angular element.
 *
 * Angular elements publish their outputs as `CustomEvent`s on the element itself, so the listener is
 * attached and detached here rather than through a React handler name. The handler is held in a ref
 * so a listener attached once keeps calling the current render's handler, and it is removed with the
 * same reference it was added with once the element or the event name changes.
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

  return {
    ref: useCallback((node:T|null) => {
      setElement(node);
    }, []),
  };
}

/**
 * The filters the query schema publishes, read once per query document.
 *
 * The address is the one the query document links to, so no URL is built here, and a query that
 * links to no schema simply offers no filter. A request in flight when the document changes is
 * aborted instead of resolving into a panel that no longer shows that query.
 */
function useCandidateFilters(query?:HalResourceShape):CandidateFilter[] {
  const href = findLink(query, 'schema')?.href ?? null;
  const [candidates, setCandidates] = useState<CandidateFilter[]>([]);

  useEffect(() => {
    setCandidates([]);

    if (href === null) {
      return undefined;
    }

    let target:string;

    try {
      target = sameOriginHref(href, 'schema');
    } catch {
      return undefined;
    }

    const controller = new AbortController();
    let active = true;

    apiGet<unknown>(target, { signal: controller.signal })
      .then((document) => {
        if (active) {
          setCandidates(readCandidates(document));
        }
      })
      .catch(() => {
        // A schema that cannot be read leaves the add-filter row empty rather than taking the panel
        // down: the applied filters are what the view was opened for, and the messaging is the
        // view's toast, not a container's.
        if (active) {
          setCandidates([]);
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [href]);

  return candidates;
}

/** Reads the filters a query schema document publishes, sorted the way the list shows them. */
function readCandidates(document:unknown):CandidateFilter[] {
  let schemas:unknown[];

  try {
    schemas = extractCollection<unknown>(extractEmbedded<unknown>(document, FILTER_SCHEMAS_RELATION));
  } catch {
    return [];
  }

  return schemas
    .map(readCandidate)
    .filter((candidate):candidate is CandidateFilter => candidate !== undefined)
    .sort(byName);
}

/** Reads one filter instance schema as a filter that can be added. */
function readCandidate(entry:unknown):CandidateFilter|undefined {
  const schema = asRecord(entry);
  const filterLink = asRecord(asRecord(schema?._links)?.filter);
  const id = lastSegment(readString(filterLink, 'href'));

  if (id === '') {
    return undefined;
  }

  const name = readString(filterLink, 'title') ?? readString(schema, 'name') ?? id;

  return {
    id,
    name: name === '' ? id : name,
    operator: firstAllowedOperator(schema),
  };
}

/**
 * The operator a filter that is added starts with — the first its schema allows, which is the one
 * the Angular service instantiates it with.
 */
function firstAllowedOperator(schema:Record<string, unknown>|undefined):string {
  const allowed = asRecord(asRecord(schema?.operator)?._links)?.allowedValues;
  const first = Array.isArray(allowed) ? asRecord(allowed[0]) : undefined;

  return decodeSegment(lastSegment(readString(first, 'href')));
}

/** Orders the filters by their label, comparing them the way the Angular `sortBy` does. */
function byName(left:CandidateFilter, right:CandidateFilter):number {
  if (left.name === right.name) {
    return 0;
  }

  return left.name < right.name ? -1 : 1;
}

/** The filters the query document carries, in the order the query lists them. */
function appliedFilters(query?:HalResourceShape):AppliedFilter[] {
  if (query === undefined) {
    return [];
  }

  let elements:unknown[];

  try {
    elements = extractCollection<unknown>(query, 'filters');
  } catch {
    // A query whose filters cannot be read shows no row; the panel itself still opens.
    return [];
  }

  return elements
    .map((element) => {
      const id = lastSegment(readString(asRecord(asRecord(asRecord(element)?._links)?.filter), 'href'));

      return id === '' ? undefined : { id, document: element as HalResourceShape };
    })
    .filter((entry):entry is AppliedFilter => entry !== undefined);
}

/** The query payload entries of the applied filters, for a panel that has no URL settings to write from. */
function filtersOf(applied:AppliedFilter[]):QueryPropsFilter[] {
  return applied
    .map((entry) => propsOfFilter(entry.id, entry.document))
    .filter((filter):filter is QueryPropsFilter => filter !== undefined);
}

/** One applied filter as the query payload carries it: its name, its operator and its values. */
function propsOfFilter(id:string, document:HalResourceShape):QueryPropsFilter|undefined {
  const operator = decodeSegment(lastSegment(
    readString(asRecord(asRecord(asRecord(document)?._links)?.operator), 'href'),
  ));

  if (operator === '') {
    return undefined;
  }

  const values = asRecord(document)?.values;

  return {
    n: id,
    o: operator,
    v: Array.isArray(values) ? values.map(valueParam) : [],
  };
}

/**
 * A filter value as the query payload carries it, the way the Angular parameter helper converts one:
 * a flag as `t` or `f`, a resource by its id or by the last segment of its link, anything else as it
 * stands.
 */
function valueParam(value:unknown):string {
  if (typeof value === 'boolean') {
    return value ? 't' : 'f';
  }

  if (typeof value === 'string' || typeof value === 'number') {
    return String(value);
  }

  const id = readString(asRecord(value), 'id');

  if (id !== undefined) {
    return id;
  }

  const href = readString(asRecord(value), 'href');

  return href === undefined ? '' : lastSegment(href);
}

/**
 * Whether a filter still holds an unfilled template, such as a relation filter whose value is
 * `{id}`. Such a filter has no row, because there is nothing to edit yet; the Angular component
 * hides it for the same reason.
 */
function isTemplated(document:HalResourceShape):boolean {
  const values = asRecord(document)?.values;

  if (!Array.isArray(values)) {
    return false;
  }

  return values.some((value) => (readString(asRecord(value), 'href') ?? '').includes('{id}'));
}

/** The filter list with one filter added or updated, the other entries left as they are. */
function upsertFilter(
  filters:QueryPropsFilter[],
  name:string,
  change:FilterValueChange,
):QueryPropsFilter[] {
  const existing = filters.find((filter) => filter.n === name);
  const next:QueryPropsFilter = {
    ...existing,
    n: name,
    o: change.operator ?? existing?.o ?? '',
    v: change.values ?? existing?.v ?? [],
  };

  return existing === undefined
    ? [...filters, next]
    : filters.map((filter) => (filter.n === name ? next : filter));
}

/** The term the search filter carries, or the empty string while the query has no such filter. */
function searchValueOf(filters:QueryPropsFilter[]):string {
  const values = filters.find((filter) => filter.n === SEARCH_FILTER)?.v;

  if (typeof values === 'string') {
    return values;
  }

  const first:unknown = Array.isArray(values) ? (values as unknown[])[0] : undefined;

  return typeof first === 'string' ? first : '';
}

/** The id of the entry a hosted element reported, which is the item's id or the last segment of its link. */
function idOf(detail:unknown):string {
  const entry = asRecord(Array.isArray(detail) ? detail[0] : detail);
  const id = readString(entry, 'id');

  if (id !== undefined) {
    return id;
  }

  const href = readString(entry, 'href');

  return href === undefined ? '' : lastSegment(href);
}

/** The last path segment of an href, without a query string or a fragment. */
function lastSegment(href:string|undefined|null):string {
  if (typeof href !== 'string' || href.trim() === '') {
    return '';
  }

  const segments = href.split('?')[0].split('#')[0].split('/').filter((segment) => segment !== '');

  return segments.length === 0 ? '' : segments[segments.length - 1];
}

/** A path segment as the value it addresses, which is how an operator is spelled in the payload. */
function decodeSegment(segment:string):string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** An attribute value a hosted element parses as JSON. */
function jsonAttribute(value:unknown):string {
  return JSON.stringify(value) ?? 'null';
}

/** The object view of a value, for reading a document whose shape is not known yet. */
function asRecord(value:unknown):Record<string, unknown>|undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** A string field of a document, or `undefined` when it carries anything else there. */
function readString(record:Record<string, unknown>|undefined, key:string):string|undefined {
  const value = record?.[key];

  return typeof value === 'string' ? value : undefined;
}
