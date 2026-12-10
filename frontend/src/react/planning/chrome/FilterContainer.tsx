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
import { useI18n } from '../i18n/useI18n';
import type { QueryProps, QueryPropsFilter } from '../query/useQueryProps';
import { FilterValue, operatorNeedsValues } from './FilterValue';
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
 * - The add-filter row, which offers the filters the query form publishes and the query does not
 *   use yet. Its list is an `<opce-autocompleter>`: the specs select from ng-select markup, so the
 *   element that produces it is hosted rather than reproduced. The element reads its attributes once,
 *   when Angular creates the component behind it, so the list it offers is afterwards written back as
 *   a property — the same input through the API a custom element exposes — and never by replacing the
 *   element: a replacement closes the dropdown the user is in the middle of selecting from.
 *
 * The container never decides which filters a view hides, never writes a URL and never counts the
 * filters: the view passes the hidden list, owns navigation, and shows the count. It reports a
 * change as the next `QueryProps` and lets the view persist it, which is also what makes a refused
 * write roll back in one place. A change is reported once every filter it leaves behind can be
 * written: a filter that was just added demands a value it does not hold yet, and the API refuses a
 * query over one such filter, so the row of that filter is shown while the set is held — and the
 * names it holds are reported on their own, so the view counts the filters its toolbar button
 * stands for rather than only the ones that have been written.
 *
 * The applied filters come from the query document's top-level `filters` array. The schemas of the
 * filters — which can be added, the operators each allows and where its values come from — come from
 * the query's form, which is the one document the API renders them into: both schema endpoints answer
 * with `form_embedded: false` and so publish no allowed values at all. The form is read here, once per
 * query, with its own `AbortController` rather than through a cache key, and each row is handed the
 * schema the form published for it. A failed read is not an error state of the panel — the applied
 * filters still render and the add-filter row is offered empty — because the messaging belongs to the
 * view's toast, not to a container.
 *
 * The container carries the `-loaded` modifier once the filters are known: the query document has
 * arrived and the form that publishes their schemas has answered, or failed — a filter whose operators
 * and value sources are not readable yet is not a known filter. The modifier says nothing about the
 * panel being open, exactly as the replaced directive marks itself loaded while the panel is closed and
 * rendering nothing; a spec that needs the rendered rows waits on `#query_form_content` or
 * `.advanced-filters--add-filter-value`.
 */

/** The container the filter page object selects the panel by. */
const CONTAINER_CLASS = 'work-packages--filters-optional-container';
/**
 * Marks the panel's filters as known: the query document has arrived, and the form that publishes their
 * schemas has answered or failed.
 *
 * It says nothing about the panel being open, and never has: the replaced directive marks itself loaded
 * once the filters are known whether the panel is visible or not, and a closed panel renders no rows at
 * all. A spec that needs the rows waits on `#query_form_content` or `.advanced-filters--add-filter-value`
 * instead.
 */
const LOADED_MODIFIER = '-loaded';
/** The id the filter page object asserts the absence of while the panel is closed. */
const FORM_CONTENT_ID = 'query_form_content';
/** The id of the search field, which the page object sets by id. */
const SEARCH_INPUT_ID = 'filter-by-text-input';
/**
 * The filter the search field writes, as the query payload names it.
 *
 * Exported because the chrome counts it: the replaced button counted every filter the view applies
 * except the ones the view never offers, and `search` is not one of those.
 */
export const SEARCH_FILTER = 'search';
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
/** The relation the query document names its form by, which is the document the filter schemas come from. */
const FORM_REL = 'update';
/** The relation the query form embeds its schema under. */
const FORM_SCHEMA_RELATION = 'schema';
/**
 * The name the form is given when the query carries none of its own, so the API answers a document it
 * considers valid. It is the placeholder the replaced implementation and the save path both send.
 */
const FORM_PLACEHOLDER_NAME = '!!!__O__O__!!!';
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
 *
 * Exported because the chrome's badge counts with this same list, as the replaced button did: the
 * count and the panel's rows have to describe one set of filters.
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
  /**
   * Reports the filters the panel holds while they differ from the ones the view has been told
   * about, and `null` once it follows the view again.
   *
   * The panel holds an edit back until every filter it leaves behind can be written, so a filter the
   * user has just added is shown as a row before the view knows it. The chrome counts the filters the
   * panel holds, which is what keeps the badge and the rows describing one set.
   */
  onHeldFiltersChange?:(names:string[]|null) => void;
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

/** One entry of the list the add-filter row's picker offers, as the hosted element carries it. */
interface PickerItem {
  id:string;
  name:string;
}

/**
 * The hosted add-filter picker, as a custom element exposes its inputs as properties.
 *
 * `items` is the list it offers and `model` the entry it currently shows as selected. Writing them
 * after the element has been created is the documented way to change an input of a custom element, and
 * it is the one the replaced ng-select used, where the list and the selection were plain bindings.
 */
interface HostedPicker extends HTMLElement {
  /** The filters the picker offers. */
  items?:PickerItem[];
  /** The filter the picker shows as selected, or `null` for none. */
  model?:PickerItem|null;
}

/** The filters the query form publishes: the ones that can be added, and each one's schema. */
interface FilterSchemas {
  /** The filters that can be added, ordered the way the list shows them. */
  candidates:CandidateFilter[];
  /** The schema document of each filter, by the id the query payload names it by. */
  byFilter:Map<string, HalResourceShape>;
  /**
   * Whether the read of the form has settled, however it ended: `false` from the moment a read starts
   * until that read answers or fails.
   *
   * The container marks itself loaded on it, because a filter's operators and the source of its values
   * are only knowable once the form that publishes them has been read: the query document names the
   * filters the query applies, and carries none of what a row offers.
   */
  settled:boolean;
}

/** One filter the form publishes: the entry the list offers, and the schema a row reads it from. */
interface PublishedFilter {
  candidate:CandidateFilter;
  document:HalResourceShape;
}

/**
 * The schemas of a form that publishes none, or of a read that could not be answered. Both are the
 * result of a read that ended, so both are settled: no filter schema is known, and the filters are.
 */
function emptyFilterSchemas():FilterSchemas {
  return { candidates: [], byFilter: new Map(), settled: true };
}

/**
 * The schemas the panel holds before, and while, a read of the form is outstanding: no filter schema is
 * known yet, and the container does not claim that the filters are.
 */
function unknownFilterSchemas():FilterSchemas {
  return { candidates: [], byFilter: new Map(), settled: false };
}

/**
 * One applied filter: its payload name, and the document that carries the row's own links.
 *
 * Exported with the two readers below because the chrome describes a page whose URL carries no
 * settings from the query document, and it has to name the filters the way the panel's rows do.
 */
export interface AppliedFilter {
  /** The id the query payload names the filter by. */
  id:string;
  /** The filter instance document, handed to the row unchanged. */
  document:HalResourceShape;
}

/**
 * The filter instance document the panel writes for a filter the query does not carry yet.
 *
 * Its members are the ones a row reads off an instance: the name it shows, the values it edits, and the
 * links naming the filter and its operator. It names no schema, because it has none: the schema a row
 * renders from is the one the query form published for the filter.
 */
interface StandInFilter extends HalResourceShape {
  name:string;
  values:unknown[];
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
  // filters the query document was loaded with. Both are needed, because a saved query opens with
  // its filters in the document and an edited one carries them in the URL.
  const baseline = useMemo(
    () => queryProps?.f ?? filtersOf(applied),
    [applied, queryProps],
  );

  // The filters the panel shows, which is that list plus the edits the view has not been told about.
  // An edit that leaves a filter unfilled — a filter that was just added demands a value it does not
  // hold yet — stays here: the API refuses a query as a whole over one such filter, so writing it
  // would drop the rows the user is working on and report the refusal instead. Holding the set back
  // is the guard the replaced panel puts on the same edit (`WpTableFiltersService#replaceIfComplete`),
  // and the row of the filter being filled in shows at once, as it does there.
  const [draft, setDraft] = useState<QueryPropsFilter[]|null>(null);

  /**
   * The filters the query document carried when the panel's own edit was made, as one comparable key.
   *
   * A document arrives either because the edit was taken up — its filters are then the ones the edit
   * produced — or because the view put the set the edit replaced back, which is what it does when the read
   * of the edit was refused. Only the first answers the edit: the second carries the very filters the edit
   * was made against, so it does not replace the rows the panel holds and the row of the filter that failed
   * stays visible, as AAP 0.12.2 asks the container to keep showing.
   */
  const draftBase = useRef<string>('');

  const current = draft ?? baseline;

  // A document that arrives is the set of filters the query holds now, and the panel follows it from
  // then on: the draft was written to the view by then, or the view was asked for another query and
  // the panel shows that one rather than the edits made for the query before.
  useEffect(() => {
    if (query !== undefined && filtersKeyOf(filtersOf(applied)) !== draftBase.current) {
      setDraft(null);
    }
  }, [applied, query]);

  // The names of the filters an edit of the panel holds, which is the set its rows describe while the
  // view has not been told about them yet. The chrome counts them, because the badge counts what the
  // panel holds: the replaced button counted the filters of the filter service, and a filter added
  // there is counted before it carries a value.
  const held = useMemo(() => (draft === null ? null : draft.map((filter) => filter.n)), [draft]);

  useEffect(() => {
    onHeldFiltersChange?.(held);
  }, [held, onHeldFiltersChange]);

  /** The label of each filter the form publishes, which is the name a stand-in row shows. */
  const labels = useMemo(
    () => new Map(candidates.map((candidate) => [candidate.id, candidate.name])),
    [candidates],
  );

  const documentRows = useMemo(
    () => applied.filter((entry) => rowVisible(entry.id, hidden, published)
      && !isTemplated(entry.document)),
    [applied, hidden, published],
  );

  // While the panel holds edits of its own, its rows follow those: a filter the edit added has no row
  // of the query yet, and one the edit removed keeps none.
  const rows = useMemo<AppliedFilter[]>(() => {
    if (draft === null) {
      return documentRows;
    }

    const held = new Set(draft.map((filter) => filter.n));
    const documented = new Set(applied.map((entry) => entry.id));

    return [
      ...documentRows.filter((row) => held.has(row.id)),
      // A filter the query does not carry yet renders from the set the panel holds, until the query
      // that carries it arrives and describes it — the filter that was just added, and, while a reload
      // is in flight, every row the panel shows, so that the row a user is typing in is not torn down
      // under the keystrokes. Its own schema is the one the form published for it, so the row needs no
      // request of its own.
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

  // The row that was just added takes the focus, as the Angular component focuses the filter it
  // instantiates. It stays marked until another filter is added, which is what lets the row's own
  // editor decide when to move the focus.
  const [focused, setFocused] = useState<string|null>(null);

  const emit = useCallback((filters:QueryPropsFilter[]) => {
    onFiltersChange({ ...queryProps, f: filters });
  }, [onFiltersChange, queryProps]);

  /**
   * Applies an edit of the panel: the row shows at once, and the view is told once every filter of the
   * set can be written. A set that still holds an unfilled filter stays in the draft, because the API
   * refuses such a query as a whole and the view could only report that refusal over the rows.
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

    // The picker keeps the filter it just reported as its own value; the replaced ng-select cleared it
    // as soon as the filter was added, so the next one is added from an empty field here as well.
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

  // The list the picker offers, in the shape its entries carry: the filter's payload name and the label
  // the user reads and the specs search for. It is the same list the row rendered from `remaining`.
  const offered = useMemo(
    () => remaining.map((candidate):PickerItem => ({ id: candidate.id, name: candidate.name })),
    [remaining],
  );

  // A filter that was added is offered no longer, and the element is told so through its `items` input
  // rather than by being replaced: replacing it would destroy the dropdown a selection is made in.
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

  // The second separator appears between the applied filters and the add-filter row only while the
  // search filter is in force, which is the condition the Angular component computes.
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

  // The panel's filters are known once the query document is here and the form that publishes their
  // schemas has answered, or failed: until then a row has no operators and no source of values to offer.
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

              {/* Each row is handed the schema the query form published for its filter: that is the
                  document that carries the operators the filter allows and the source of its values. */}
              {rows.map((entry) => (
                <FilterValue
                  key={entry.id}
                  filter={entry.document}
                  schema={byFilter.get(entry.id)}
                  shouldFocus={focused === entry.id}
                  onChange={(change:FilterValueChange) => changeFilter(entry.id, change)}
                  onRemove={() => removeFilter(entry.id)}
                />
              ))}

              {separated ? <li className="advanced-filters--spacer" /> : null}

              <li className="advanced-filters--add-filter">
                {/* A caption, not a label: what it captions is the ng-select the hosted
                    autocompleter renders, which is a `div[role="combobox"]`, and a `for` may only
                    point at a labelable element. It is a `<span>` for that reason, and it stays
                    hidden from assistive technology as it was, because the picker announces the
                    name it carries itself. */}
                <span
                  className="advanced-filters--add-filter-label"
                  aria-hidden="true"
                >
                  <span className="advanced-filters--add-filter-label-icon" aria-hidden="true" />
                  {`${t('js.work_packages.label_filter_add')}:`}
                </span>
                <div className="advanced-filters--add-filter-value">
                  {/* One element for the life of the row. Its list is written back as the `items`
                      input whenever a filter is added, which is what the ng-select it wraps changed
                      through a binding; replacing the element instead would close the dropdown a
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
 * The schemas of the filters the query form publishes, read once per query document.
 *
 * The form is the only document that carries them usefully. The API inlines the operators a filter
 * allows and the source of its values only while it renders a schema for a form (`SchemaRepresenter`
 * sets `allowed_values` and `allowed_values_href` under `form_embedded`, and both schema endpoints
 * answer with `form_embedded: false`), which is why the replaced implementation reads the form as well
 * (`ApiV3QueryForm#load` -> `QueryFiltersService#setSchemas`).
 *
 * The address is the form the query document links to, so no URL is built here, and a document that
 * links to none is read at the create form. A request in flight when the document changes is aborted
 * instead of resolving into a panel that no longer shows that query.
 *
 * The result also states whether that read has settled, which is what the container marks itself loaded
 * on: the flag goes down when a read starts and up in both of its outcomes, so a form that cannot be read
 * still leaves the panel's filters known. It is not latched, because a new query starts a new read, and a
 * document that names no form settles nothing, because nothing is requested for it.
 */
function useFilterSchemas(query?:HalResourceShape):FilterSchemas {
  const [schemas, setSchemas] = useState<FilterSchemas>(unknownFilterSchemas);
  const address = formAddressOf(query);
  const projectHref = findLink(query, 'project')?.href ?? null;
  const queryName = readField(asRecord(query), 'name');
  // A query with no name of its own is asked about under the placeholder, so the API answers a document
  // it considers valid rather than one it reports a missing name for.
  const name = queryName === undefined || queryName === '' ? FORM_PLACEHOLDER_NAME : queryName;

  useEffect(() => {
    if (address === null) {
      // A document that is momentarily gone is a reload in flight, not another form: the schemas of the
      // form the last document named still describe the filters the panel shows, and dropping them
      // would take the value editors off the rows the user is editing, mid-edit.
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
          setSchemas(readFilterSchemas(document));
        }
      })
      .catch(() => {
        // A form that cannot be read leaves the add-filter row empty and every row on the schema its
        // own relation names, rather than taking the panel down: the applied filters are what the view
        // was opened for, and the messaging is the view's toast, not a container's. The read ended, so
        // the filters it could not describe are still known.
        if (active) {
          setSchemas(emptyFilterSchemas());
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [address, name, projectHref]);

  return schemas;
}

/** The address of the form the query document links to, or `null` while there is no document. */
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

/** Reads the filters a query form publishes: the ones that can be added, and each one's schema. */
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

/** One filter the form publishes: the entry the add-filter list offers, and the schema behind it. */
function readPublishedFilter(entry:unknown):PublishedFilter|undefined {
  const candidate = readCandidate(entry);

  return candidate === undefined ? undefined : { candidate, document: entry as HalResourceShape };
}

/**
 * Reads one filter instance schema as a filter that can be added.
 *
 * The filter the schema describes is published as the single allowed value of its own `filter`
 * property — `filter._links.allowedValues[0]`, carrying the filter's link and its human name — so
 * neither the element's own `_links` nor a `name` property names it.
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

/** The link of the one filter a filter instance schema describes. */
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

/**
 * The operator a filter that is added starts with — the first its schema allows, which is the one
 * the Angular service instantiates it with.
 */
function firstAllowedOperator(schema:Record<string, unknown>|undefined):string {
  const allowed = asRecord(asRecord(schema?.operator)?._links)?.allowedValues;
  const first = Array.isArray(allowed) ? asRecord(allowed[0]) : undefined;

  return decodeSegment(lastSegment(readField(first, 'href')));
}

/** Orders the filters by their label, comparing them the way the Angular `sortBy` does. */
function byName(left:CandidateFilter, right:CandidateFilter):number {
  if (left.name === right.name) {
    return 0;
  }

  return left.name < right.name ? -1 : 1;
}

/**
 * The filters the query document carries, in the order the query lists them.
 *
 * They are a top-level array of the document (`QueryRepresenter#filters`), not an embedded
 * collection, so a reader that looked under `_embedded` would find no applied filter at all.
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

/** The query payload entries of the applied filters, for a panel that has no URL settings to write from. */
export function filtersOf(applied:AppliedFilter[]):QueryPropsFilter[] {
  return applied
    .map((entry) => propsOfFilter(entry.id, entry.document))
    .filter((filter):filter is QueryPropsFilter => filter !== undefined);
}

/**
 * One filter set as a single comparable key.
 *
 * Two documents whose filters read the same are one set of rows, however many times the API has answered
 * the request that carries them — which is what tells the document the panel's edit was made against from
 * the one that answers the edit.
 */
function filtersKeyOf(filters:QueryPropsFilter[]):string {
  return JSON.stringify(filters);
}

/** One applied filter as the query payload carries it: its name, its operator and its values. */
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
 * The values a filter document holds, in whichever shape the API renders them: a plain `values`
 * array for a filter on primitives, and `_links.values` for a filter on records such as a project
 * or an assignee. Both are read, so a filter that is written back keeps the values it arrived with.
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

  const id = readField(asRecord(value), 'id');

  if (id !== undefined) {
    return id;
  }

  const href = readField(asRecord(value), 'href');

  return href === undefined ? '' : lastSegment(href);
}

/**
 * Whether a filter of the query gets a row: not one the view hides, and none the schema no longer
 * publishes. The second half only holds once the schema has arrived — while it is loading, or after
 * its read failed, the applied filters still render.
 */
function rowVisible(id:string, hidden:Set<string>, published:Set<string>):boolean {
  return !hidden.has(id) && (published.size === 0 || published.has(id));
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

  return values.some((value) => (readField(asRecord(value), 'href') ?? '').includes('{id}'));
}

/**
 * The document a row renders for a filter the query does not carry yet.
 *
 * A row reads the filter's name, its operator and its values off the filter instance, and a filter that
 * was just added has no instance until the query is reloaded with it. The stand-in names those the way
 * the API names them, so the row renders from it unchanged, and it is handed the filter's own document as
 * soon as the query carries one.
 *
 * It publishes no `schema` relation, because it has no schema document of its own. The route that would
 * be the obvious candidate, `/api/v3/queries/filters/<name>`, answers a `QueryFilterRepresenter` — an id
 * and a name, no operators and no allowed values — so naming it as the `schema` relation made a row read
 * the wrong document and take both from it. A stand-in row is only built for a filter the query form
 * published a schema for (`byFilter.has(name)`), and the panel hands that document to the row as its
 * `schema` prop, so the row needs no relation at all.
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
 * Whether every filter of a set can be written.
 *
 * This is the question the replaced panel asks before it hands a set to the view
 * (`WpTableFiltersService#replaceIfComplete` over `QueryFilterInstanceResource#isCompletelyDefined`),
 * and it is asked here for the same reason: the API refuses a query as a whole over a single filter
 * that demands a value and holds none, so writing such a set would lose the rows it describes.
 */
function isComplete(filters:QueryPropsFilter[], byFilter:Map<string, HalResourceShape>):boolean {
  return filters.every((filter) => filterValues(filter).length > 0
    || !operatorNeedsValues(byFilter.get(filter.n), filter.o));
}

/** The values a filter of the payload holds, as a list however they were written. */
function filterValues(filter:QueryPropsFilter):unknown[] {
  if (Array.isArray(filter.v)) {
    return filter.v;
  }

  return filter.v === undefined || filter.v === null ? [] : [filter.v];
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
  const id = readField(entry, 'id');

  if (id !== undefined) {
    return id;
  }

  const href = readField(entry, 'href');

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
