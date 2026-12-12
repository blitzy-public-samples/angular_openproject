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
import { apiPost } from '../api/client';
import {
  queryFiltersPath, queryFormPath, queryOperatorsPath, sameOriginHref,
} from '../api/endpoints';
import {
  asRecord, extractCollection, extractEmbedded, findLink, readField,
} from '../api/hal';
import type { HalResourceShape } from '../api/hal';
import { useToast } from '../components/Toast';
import { useI18n } from '../i18n/useI18n';
import type { QueryProps, QueryPropsFilter } from '../query/useQueryProps';
import { FilterValue, operatorNeedsValues } from './FilterValue';
import type { FilterValueChange } from './FilterValue';

/*
 * The advanced filter panel of the planning views: the `.work-packages--filters-optional-container`
 * the toolbar's filter button shows and hides. It reproduces the DOM the feature specs' filter page
 * object drives: the container class, the `#query_form_content` its absence is asserted on,
 * `#filter_search` with the filter-by-text field, one `#filter_<id>` row per applied filter, and the
 * always-present add-filter row whose ng-select input the specs type into.
 *
 * The panel holds three kinds of row and owns the markup of none of their editors: the search row, one
 * `FilterValue` row per applied filter, and the add-filter row, whose `<opce-autocompleter>` is hosted
 * rather than reproduced because the specs select from its ng-select markup.
 *
 * The container decides nothing about filters: the view passes the list it hides, owns navigation and
 * shows the count, and the panel reports an edit as the next `QueryProps` once every filter it leaves
 * behind can be written.
 */

/** The container the filter page object selects the panel by. */
const CONTAINER_CLASS = 'work-packages--filters-optional-container';
/**
 * Marks the panel's filters as known: the query document has arrived and the form that publishes their
 * schemas has answered or failed. It says nothing about the panel being open.
 */
const LOADED_MODIFIER = '-loaded';
/** The id the filter page object asserts the absence of while the panel is closed. */
const FORM_CONTENT_ID = 'query_form_content';
/** The id of the search field, which the page object sets by id. */
const SEARCH_INPUT_ID = 'filter-by-text-input';
/**
 * The filter the search field writes, as the query payload names it. Exported because the chrome counts it:
 * the badge omits the filters the view never offers, and `search` is not one of those.
 */
export const SEARCH_FILTER = 'search';
const SEARCH_OPERATOR = '**';
/** How long the search field waits for the typing to settle before it writes. */
const SEARCH_DEBOUNCE_MS = 500;
/** The id the add-filter row's label points at and the ng-select carries. */
const ADD_FILTER_ID = 'add_filter_select';
const ADD_FILTER_CLASS = 'add_filter_select';
const FILTER_SCHEMAS_RELATION = 'filtersSchemas';
/** The relation the query document names its form by, which is the document the filter schemas come from. */
const FORM_REL = 'update';
const FORM_SCHEMA_RELATION = 'schema';
/**
 * The name the form is posted with when the query carries none of its own, so the API answers a document
 * it considers valid rather than reporting a missing name.
 */
const FORM_PLACEHOLDER_NAME = '!!!__O__O__!!!';

const CLOSE_ICON_PATH = 'M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.749.749 0 0 1 1.275.326.75.75 0 0 1-.215.734L9.06 8l3.22 3.22a.749.749 0 0 1-.326 1.275.75.75 0 0 1-.734-.215L8 9.06l-3.22 3.22a.75.75 0 0 1-1.042-.018.75.75 0 0 1-.018-1.042L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06';

/**
 * The filters that can never be edited as a row: the fixed part of the hidden list, which a view adds to
 * through `hiddenFilters` but cannot remove from. Exported because the chrome's badge counts with this same
 * list, so its count and the panel's rows describe one set of filters.
 */
export const BASE_HIDDEN_FILTERS:string[] = [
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
  /** The query document as the API returned it; its `filters` array names the applied rows. */
  query?:HalResourceShape;
  /** The query settings the view holds; a change is reported as the next object of this shape. */
  queryProps?:QueryProps;
  /** Whether the panel shows its rows; closed, the container renders empty. */
  visible:boolean;
  /**
   * Filters this view never offers, such as the assignees the Team Planner models as lanes. The view
   * decides the list; the container only applies it.
   */
  hiddenFilters?:string[];
  /** Whether the view is still loading the query, which keeps the container from marking itself loaded. */
  loading?:boolean;
  // Function types rather than method signatures: the props are passed on unbound, which the
  // repository's `unbound-method` lint rule rejects for methods.
  /** Reports the query settings that result from an edit of the panel. */
  onFiltersChange:(next:QueryProps) => void;
  /**
   * Reports the filters the panel holds while they differ from the ones the view has been told about, and
   * `null` once it follows the view again: a filter the user has just added is a row before the view knows it.
   */
  onHeldFiltersChange?:(names:string[]|null) => void;
  /** Closes the panel; without it the panel offers no close control. */
  onCloseRequest?:() => void;
}

interface CandidateFilter {
  /** The id the query payload names the filter by, such as `status` or `startDate`. */
  id:string;
  /** The translated name the list shows and the specs search for. */
  name:string;
  operator:string;
}

interface PickerItem {
  id:string;
  name:string;
}

/**
 * The hosted add-filter picker: `items` is the list it offers and `model` the entry it shows as selected,
 * written as properties because the element reads its attributes only when Angular creates it.
 */
interface HostedPicker extends HTMLElement {
  items?:PickerItem[];
  model?:PickerItem|null;
}

/** The filters the query form publishes: the ones that can be added, and each one's schema. */
interface FilterSchemas {
  candidates:CandidateFilter[];
  byFilter:Map<string, HalResourceShape>;
  /** Whether the read of the form has settled, however it ended: the container marks itself loaded on it. */
  settled:boolean;
}

interface PublishedFilter {
  candidate:CandidateFilter;
  document:HalResourceShape;
}

/**
 * The schemas of a form that publishes none, or of a read that could not be answered. Both are the result
 * of a read that ended, so both are settled: the filters are known and no filter schema is.
 */
function emptyFilterSchemas():FilterSchemas {
  return { candidates: [], byFilter: new Map(), settled: true };
}

function unknownFilterSchemas():FilterSchemas {
  return { candidates: [], byFilter: new Map(), settled: false };
}

/**
 * One applied filter: its payload name, and the document that carries the row's own links. Exported with the
 * readers below because the chrome describes a page whose URL carries no settings from the query document.
 */
export interface AppliedFilter {
  id:string;
  document:HalResourceShape;
}

/**
 * The filter instance document the panel writes for a filter the query does not carry yet: the name it shows,
 * the values it edits, and the links naming the filter and its operator. It names no schema, because it has
 * none.
 */
interface StandInFilter extends HalResourceShape {
  name:string;
  values:unknown[];
}

/**
 * The advanced filter panel of the planning views. Closed, it renders the container alone: the page object
 * asserts that the form content is gone rather than hidden.
 */
export function FilterContainer({
  query,
  queryProps,
  visible,
  hiddenFilters,
  loading = false,
  onFiltersChange,
  onHeldFiltersChange,
  onCloseRequest,
}:FilterContainerProps):ReactElement {
  const { t } = useI18n();

  const hidden = useMemo(
    () => new Set([...BASE_HIDDEN_FILTERS, ...(hiddenFilters ?? [])]),
    [hiddenFilters],
  );

  const applied = useMemo(() => appliedFilters(query), [query]);
  const { candidates, byFilter, settled } = useFilterSchemas(query);
  const published = useMemo(() => new Set(candidates.map((candidate) => candidate.id)), [candidates]);
  // The list an edit writes from: the settings the view holds, or, while the URL carries none, the
  // filters the query document was loaded with — a saved query opens with them in the document.
  const baseline = useMemo(
    () => queryProps?.f ?? filtersOf(applied),
    [applied, queryProps],
  );

  // The filters the panel shows, which is that list plus the edits the view has not been told about. An
  // edit that leaves a filter unfilled stays here, because the API refuses a query as a whole over one
  // such filter: writing it would drop the rows the user is working on and report the refusal instead.
  // The row of the filter being filled in still shows at once.
  const [draft, setDraft] = useState<QueryPropsFilter[]|null>(null);

  /**
   * The filters the query document carried when the panel's own edit was made, as one comparable key: a
   * document that arrives with the set the edit replaced does not answer the edit, so the row of the filter
   * that failed stays visible.
   */
  const draftBase = useRef<string>('');

  const current = draft ?? baseline;

  useEffect(() => {
    if (query !== undefined && filtersKeyOf(filtersOf(applied)) !== draftBase.current) {
      setDraft(null);
    }
  }, [applied, query]);

  // The names of the filters an edit of the panel holds. The chrome counts them, because the badge counts
  // what the panel holds: a filter added there is counted before it carries a value.
  const held = useMemo(() => (draft === null ? null : draft.map((filter) => filter.n)), [draft]);

  useEffect(() => {
    onHeldFiltersChange?.(held);
  }, [held, onHeldFiltersChange]);

  const labels = useMemo(
    () => new Map(candidates.map((candidate) => [candidate.id, candidate.name])),
    [candidates],
  );

  const documentRows = useMemo(
    () => applied.filter((entry) => rowVisible(entry.id, hidden, published)
      && !isTemplated(entry.document)),
    [applied, hidden, published],
  );

  const rows = useMemo<AppliedFilter[]>(() => {
    if (draft === null) {
      return documentRows;
    }

    const held = new Set(draft.map((filter) => filter.n));
    const documented = new Set(applied.map((entry) => entry.id));

    return [
      ...documentRows.filter((row) => held.has(row.id)),
      // A filter the query does not carry yet renders from the set the panel holds until the query that
      // carries it arrives: the filter just added, and, while a reload is in flight, every row the panel
      // shows, so the row a user is typing in is not torn down under the keystrokes.
      ...draft
        .filter((filter) => !documented.has(filter.n) && byFilter.has(filter.n)
          && rowVisible(filter.n, hidden, published))
        .map((filter) => ({ id: filter.n, document: standInFilter(filter, labels.get(filter.n)) })),
    ];
  }, [applied, byFilter, documentRows, draft, hidden, labels, published]);

  const used = useMemo(
    () => new Set([
      ...applied.map((entry) => entry.id),
      ...current.map((filter) => filter.n),
    ]),
    [applied, current],
  );

  const remaining = useMemo(
    () => candidates.filter((candidate) => !hidden.has(candidate.id) && !used.has(candidate.id)),
    [candidates, hidden, used],
  );

  // The row that was just added takes the focus once. The request is spent the moment that row holds the
  // keyboard, so a row rendered again later — the query save round trip, a view switch, the panel re-reading
  // the query form a reloaded query names — leaves the keyboard where the user has it, rather than pulling it
  // out of a field of the toolbar the user is typing in.
  const [focused, setFocused] = useState<string|null>(null);

  const spendFocus = useCallback((id:string) => {
    setFocused((current) => (current === id ? null : current));
  }, []);

  const emit = useCallback((filters:QueryPropsFilter[]) => {
    onFiltersChange({ ...queryProps, f: filters });
  }, [onFiltersChange, queryProps]);

  /**
   * Applies an edit of the panel: the row shows at once, and the view is told once every filter of the set can
   * be written.
   */
  const commit = useCallback((filters:QueryPropsFilter[]) => {
    draftBase.current = filtersKeyOf(filtersOf(applied));
    setDraft(filters);

    if (isComplete(filters, byFilter)) {
      emit(filters);
    }
  }, [applied, byFilter, emit]);

  const changeFilter = useCallback((name:string, change:FilterValueChange) => {
    commit(upsertFilter(current, name, change));
  }, [commit, current]);

  const removeFilter = useCallback((name:string) => {
    commit(current.filter((filter) => filter.n !== name));
  }, [commit, current]);

  const addFilter = useCallback((candidate:CandidateFilter) => {
    if (candidate.operator === '') {
      // A filter whose schema published no operator cannot be written: the query payload drops an
      // entry without one, so adding it would show a row the next load has lost.
      return;
    }

    setFocused(candidate.id);
    commit(upsertFilter(current, candidate.id, { operator: candidate.operator, values: [] }));
  }, [commit, current]);

  // The element the add-filter row hosts, held so the list it offers can be written back to it.
  const pickerRef = useRef<HostedPicker|null>(null);

  const selectCandidate = useCallback((detail:unknown) => {
    const id = idOf(detail);
    const candidate = remaining.find((entry) => entry.id === id);

    if (candidate === undefined) {
      return;
    }

    addFilter(candidate);

    // The picker keeps the filter it just reported as its own value, so the next one is added from an
    // empty field.
    const picker = pickerRef.current;

    if (picker !== null) {
      picker.model = null;
    }
  }, [addFilter, remaining]);

  const completer = useCustomElementEvent<HostedPicker>('change', selectCandidate);

  const attachPicker = useCallback((node:HostedPicker|null) => {
    pickerRef.current = node;
    completer.ref(node);
  }, [completer.ref]);

  // The list the picker offers: each filter's payload name and the label the specs search for.
  const offered = useMemo(
    () => remaining.map((candidate):PickerItem => ({ id: candidate.id, name: candidate.name })),
    [remaining],
  );

  // Written back as the `items` input rather than by replacing the element, which would close a dropdown
  // a selection is being made in.
  useEffect(() => {
    const picker = pickerRef.current;

    if (picker !== null) {
      picker.items = offered;
    }
  }, [offered]);

  const searchTerm = useMemo(() => searchValueOf(current), [current]);

  const changeSearchTerm = useCallback((term:string) => {
    if (term === searchValueOf(current)) {
      return;
    }

    commit(term === ''
      ? current.filter((filter) => filter.n !== SEARCH_FILTER)
      : upsertFilter(current, SEARCH_FILTER, { operator: SEARCH_OPERATOR, values: [term] }));
  }, [commit, current]);

  // The second separator shows between the applied filters and the add-filter row only while the search
  // filter is in force.
  const separated = rows.length > 0 && current.some((filter) => filter.n === SEARCH_FILTER);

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

  const loaded = query !== undefined && !loading && settled;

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
                  schema={byFilter.get(entry.id)}
                  shouldFocus={focused === entry.id}
                  onFocusTaken={spendFocus}
                  onChange={(change:FilterValueChange) => changeFilter(entry.id, change)}
                  onRemove={() => removeFilter(entry.id)}
                />
              ))}

              {separated ? <li className="advanced-filters--spacer" /> : null}

              <li className="advanced-filters--add-filter">
                {/* A caption, not a label: what it captions is the ng-select the hosted autocompleter
                    renders, which is a `div[role="combobox"]`, and a `for` may only point at a labelable
                    element. A picker announces the name it carries itself, so this stays hidden from
                    assistive technology. */}
                <span
                  className="advanced-filters--add-filter-label"
                  aria-hidden="true"
                >
                  <span className="advanced-filters--add-filter-label-icon" aria-hidden="true" />
                  {`${t('js.work_packages.label_filter_add')}:`}
                </span>
                <div className="advanced-filters--add-filter-value">
                  {/* One element for the life of the row: replacing it would close the dropdown a
                      selection is being made in. */}
                  <opce-autocompleter
                    ref={attachPicker}
                    data-id={jsonAttribute(ADD_FILTER_ID)}
                    data-classes={jsonAttribute(ADD_FILTER_CLASS)}
                    data-items={jsonAttribute(offered)}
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
  value:string;
  placeholder:string;
  onTerm:(term:string) => void;
}

/**
 * The filter-by-text field of the search row. It writes on a delay rather than on every keystroke: each write
 * reloads the query, and the specs that read the term back out of the URL need the same pause. The field keeps
 * its own draft so typing never waits for the round trip.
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
 * Listens for one custom event of a hosted Angular element: Angular elements publish their outputs as
 * `CustomEvent`s on the element itself, so the listener is attached and detached here rather than through a
 * React handler name.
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
 * The schemas of the filters the query form publishes, read once per form the query names.
 *
 * The form is the only document that carries them usefully: the API inlines the operators a filter allows and
 * the source of its values only while it renders a form's schema — `SchemaRepresenter` sets `allowed_values`
 * and `allowed_values_href` under `form_embedded`, while both schema endpoints answer `form_embedded: false`.
 * The address is the form the query document links to, and a request in flight when the document changes is
 * aborted rather than resolving into a panel that no longer shows that query. The schemas held are the answer
 * read for one form, name and project, and a query document that names the same three — a reload of the query
 * an edit of the panel caused — keeps them rather than reading them again. A failed read is reported once
 * through the view's toast, and only while it is the current one.
 */
function useFilterSchemas(query?:HalResourceShape):FilterSchemas {
  const { t } = useI18n();
  const toast = useToast();
  const [schemas, setSchemas] = useState<FilterSchemas>(unknownFilterSchemas);
  const address = formAddressOf(query);
  const projectHref = findLink(query, 'project')?.href ?? null;
  const queryName = readField(asRecord(query), 'name');
  // A query with no name of its own is asked about under the placeholder, so the API answers a document
  // it considers valid rather than one it reports a missing name for.
  const name = queryName === undefined || queryName === '' ? FORM_PLACEHOLDER_NAME : queryName;
  /**
   * The form the schemas held were read for, as the address, name and project the read asked about. Those
   * three are the whole of what the request says, so a later read of the same three can only answer the
   * schemas the panel already holds.
   */
  const readOf = useRef<string|null>(null);

  useEffect(() => {
    if (address === null) {
      // A document that is momentarily gone is a reload in flight, not another form: the schemas of the
      // last form still describe the rows the panel shows, and dropping them would take the value editors
      // off the rows the user is editing.
      return undefined;
    }

    const read = JSON.stringify([address, name, projectHref]);

    if (readOf.current === read) {
      // The same form, under the same name, for the same project, asked again because the view reloaded the
      // query: the answer is the one the panel holds. Asking anyway would take the schemas away for the
      // length of the request, and a row is a value editor only while they are there — every edit reloads
      // the query, so a field the user is typing in would lose its input under the keystrokes.
      return undefined;
    }

    setSchemas(unknownFilterSchemas());

    let target:string;

    try {
      target = sameOriginHref(address, FORM_REL);
    } catch {
      return undefined;
    }

    const controller = new AbortController();
    let active = true;

    apiPost<unknown>(target, formBody(name, projectHref), { signal: controller.signal })
      .then((document) => {
        if (active) {
          readOf.current = read;
          setSchemas(readFilterSchemas(document));
        }
      })
      .catch((error:unknown) => {
        // A form that cannot be read leaves the add-filter row empty and every row on the schema its own
        // relation names, rather than taking the panel down: the applied filters are what the view was
        // opened for. The read ended, so the filters it could not describe are still known.
        if (active) {
          setSchemas(emptyFilterSchemas());
          toast.showApiError(error, t('js.error.internal'));
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [address, name, projectHref]);

  return schemas;
}

function formAddressOf(query?:HalResourceShape):string|null {
  if (query === undefined) {
    return null;
  }

  const link = findLink(query, FORM_REL);
  const method = link?.method?.toLowerCase();

  // A relation declaring another method is not the form that answers with a schema, and a query that
  // publishes no form is read at the create form the save path posts to.
  if (link !== undefined && typeof link.href === 'string' && (method === undefined || method === 'post')) {
    return link.href;
  }

  return queryFormPath();
}

/** The payload the form is posted with: the name it is to project, and the query's project. */
function formBody(name:string, projectHref:string|null):Record<string, unknown> {
  const body:Record<string, unknown> = { name };

  if (projectHref !== null && projectHref !== '') {
    body._links = { project: { href: projectHref } };
  }

  return body;
}

function readFilterSchemas(form:unknown):FilterSchemas {
  let entries:unknown[];

  try {
    entries = extractCollection<unknown>(extractEmbedded<unknown>(
      extractEmbedded<unknown>(form, FORM_SCHEMA_RELATION),
      FILTER_SCHEMAS_RELATION,
    ));
  } catch {
    return emptyFilterSchemas();
  }

  const published = entries
    .map(readPublishedFilter)
    .filter((entry):entry is PublishedFilter => entry !== undefined);

  return {
    candidates: published.map((entry) => entry.candidate).sort(byName),
    byFilter: new Map(published.map((entry) => [entry.candidate.id, entry.document])),
    settled: true,
  };
}

function readPublishedFilter(entry:unknown):PublishedFilter|undefined {
  const candidate = readCandidate(entry);

  return candidate === undefined ? undefined : { candidate, document: entry as HalResourceShape };
}

/**
 * Reads one filter instance schema as a filter that can be added. The filter is published as the single allowed
 * value of its own `filter` property, so neither the element's own `_links` nor a `name` property names it.
 */
function readCandidate(entry:unknown):CandidateFilter|undefined {
  const schema = asRecord(entry);
  const filterLink = allowedFilterLink(schema);
  const id = lastSegment(readField(filterLink, 'href'));

  if (id === '') {
    return undefined;
  }

  const name = readField(filterLink, 'title') ?? id;

  return {
    id,
    name: name === '' ? id : name,
    operator: firstAllowedOperator(schema),
  };
}

function allowedFilterLink(schema:Record<string, unknown>|undefined):Record<string, unknown>|undefined {
  const filter = asRecord(schema?.filter);
  const allowed = asRecord(filter?._links)?.allowedValues;

  if (Array.isArray(allowed) && allowed.length > 0) {
    const first = asRecord(allowed[0]);

    if (first !== undefined) {
      return first;
    }
  }

  // The API also embeds the filter resource beside that link, and its own `self` link names the same
  // filter; the reader accepts either spelling of the one filter.
  const embedded = asRecord(filter?._embedded)?.allowedValues;

  return Array.isArray(embedded) ? asRecord(asRecord(asRecord(embedded[0])?._links)?.self) : undefined;
}

function firstAllowedOperator(schema:Record<string, unknown>|undefined):string {
  const allowed = asRecord(asRecord(schema?.operator)?._links)?.allowedValues;
  const first = Array.isArray(allowed) ? asRecord(allowed[0]) : undefined;

  return decodeSegment(lastSegment(readField(first, 'href')));
}

function byName(left:CandidateFilter, right:CandidateFilter):number {
  if (left.name === right.name) {
    return 0;
  }

  return left.name < right.name ? -1 : 1;
}

/**
 * The filters the query document carries, in the order the query lists them: a top-level `filters` array, not an
 * embedded collection, so a reader that looked under `_embedded` would find no applied filter at all.
 */
export function appliedFilters(query?:HalResourceShape):AppliedFilter[] {
  const filters = asRecord(query)?.filters;

  if (!Array.isArray(filters)) {
    return [];
  }

  return filters
    .map((element) => {
      const id = lastSegment(readField(asRecord(asRecord(asRecord(element)?._links)?.filter), 'href'));

      return id === '' ? undefined : { id, document: element as HalResourceShape };
    })
    .filter((entry):entry is AppliedFilter => entry !== undefined);
}

export function filtersOf(applied:AppliedFilter[]):QueryPropsFilter[] {
  return applied
    .map((entry) => propsOfFilter(entry.id, entry.document))
    .filter((filter):filter is QueryPropsFilter => filter !== undefined);
}

/**
 * One filter set as a single comparable key: two documents whose filters read the same are one set of rows,
 * which is what tells the document the panel's edit was made against from the one that answers the edit.
 */
function filtersKeyOf(filters:QueryPropsFilter[]):string {
  return JSON.stringify(filters);
}

function propsOfFilter(id:string, document:HalResourceShape):QueryPropsFilter|undefined {
  const operator = decodeSegment(lastSegment(
    readField(asRecord(asRecord(asRecord(document)?._links)?.operator), 'href'),
  ));

  if (operator === '') {
    return undefined;
  }

  return {
    n: id,
    o: operator,
    v: valuesOfFilter(document).map(valueParam),
  };
}

/**
 * The values a filter document holds, in whichever shape the API renders them: a plain `values` array for a filter
 * on primitives, `_links.values` for one on records. Both are read, so a written filter keeps the values it had.
 */
function valuesOfFilter(document:HalResourceShape):unknown[] {
  const record = asRecord(document);
  const values = record?.values;

  if (Array.isArray(values)) {
    return values;
  }

  const linked = asRecord(record?._links)?.values;

  return Array.isArray(linked) ? linked : [];
}

/**
 * A filter value as the query payload carries it: a flag as `t` or `f`, a resource by its id or by the last
 * segment of its link, anything else as it stands.
 */
function valueParam(value:unknown):string {
  if (typeof value === 'boolean') {
    return value ? 't' : 'f';
  }

  if (typeof value === 'string' || typeof value === 'number') {
    return String(value);
  }

  const id = readField(asRecord(value), 'id');

  if (id !== undefined) {
    return id;
  }

  const href = readField(asRecord(value), 'href');

  return href === undefined ? '' : lastSegment(href);
}

/**
 * Whether a filter of the query gets a row: not one the view hides, and none the schema no longer publishes —
 * the second half only holds once the schema has arrived, so a failed read leaves the applied filters shown.
 */
function rowVisible(id:string, hidden:Set<string>, published:Set<string>):boolean {
  return !hidden.has(id) && (published.size === 0 || published.has(id));
}

/**
 * Whether a filter still holds an unfilled template, such as a relation filter whose value is `{id}`. Such a
 * filter has no row, because there is nothing to edit yet.
 */
function isTemplated(document:HalResourceShape):boolean {
  const values = asRecord(document)?.values;

  if (!Array.isArray(values)) {
    return false;
  }

  return values.some((value) => (readField(asRecord(value), 'href') ?? '').includes('{id}'));
}

/**
 * The document a row renders for a filter the query does not carry yet, named the way the API names a filter. It
 * publishes no `schema` relation: the filter-instance route answers an id and a name with no operators and no
 * allowed values, so a row reading it would take both from the wrong document.
 */
function standInFilter(filter:QueryPropsFilter, name:string|undefined):StandInFilter {
  return {
    name: name ?? filter.n,
    values: filterValues(filter),
    _links: {
      filter: { href: queryFiltersPath(filter.n) },
      operator: { href: queryOperatorsPath(filter.o) },
    },
  };
}

/**
 * Whether every filter of a set can be written. The API refuses a query as a whole over a single filter that
 * demands a value and holds none, so writing such a set would lose the rows it describes.
 */
function isComplete(filters:QueryPropsFilter[], byFilter:Map<string, HalResourceShape>):boolean {
  return filters.every((filter) => filterValues(filter).length > 0
    || !operatorNeedsValues(byFilter.get(filter.n), filter.o));
}

function filterValues(filter:QueryPropsFilter):unknown[] {
  if (Array.isArray(filter.v)) {
    return filter.v;
  }

  return filter.v === undefined || filter.v === null ? [] : [filter.v];
}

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
  const id = readField(entry, 'id');

  if (id !== undefined) {
    return id;
  }

  const href = readField(entry, 'href');

  return href === undefined ? '' : lastSegment(href);
}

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

function jsonAttribute(value:unknown):string {
  return JSON.stringify(value) ?? 'null';
}
