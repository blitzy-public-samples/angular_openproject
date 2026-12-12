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
  act, cleanup, fireEvent, render, waitFor,
} from '@testing-library/react';
import { createElement } from 'react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { FilterContainer } from './FilterContainer';
import type { FilterContainerProps } from './FilterContainer';
import { ToastProvider } from '../components/Toast';
import type { QueryProps } from '../query/useQueryProps';

/*
 * The panel is mounted with its own rows, not with stubs: the row reports the operator and the
 * values it edits, and what this spec has to prove is that the panel hands the row the filter the
 * query carries and reports what comes back. The filter schemas come from the query form the
 * document links to, and a row the form published none for reads its own `schema` relation, so both
 * reads are answered from the fixtures below; the view's toast provider wraps the panel because a
 * row reports a failed read through it.
 */

/** The container the filter page object selects the panel by. */
const CONTAINER = '.work-packages--filters-optional-container';
const LOADED_CLASS = '-loaded';
const FORM_CONTENT = '#query_form_content';
const SEARCH_ROW = '#filter_search';
const ADD_FILTER_VALUE = '.advanced-filters--add-filter-value';
/** The elements a `<label for>` may point at, as the HTML standard lists them. */
const LABELABLE_ELEMENTS = 'button, input, meter, output, progress, select, textarea';
const AUTOCOMPLETER = 'opce-autocompleter';
const CSRF_SELECTOR = 'meta[name="csrf-token"]';

/**
 * The filters the Team Planner hides, exactly as its page passes them: the assignees it models as
 * lanes, the date window it owns and the role filters it sets on the user's behalf. The feature spec
 * asserts the same seven are not offered, so the panel is mounted here with that list as a prop.
 */
const TEAM_PLANNER_HIDDEN_FILTERS = [
  'assignee',
  'startDate',
  'dueDate',
  'memberOfGroup',
  'assignedToRole',
  'assigneeOrGroup',
  'project',
];

/** A filter name a user or an API could carry, holding markup nobody should build. */
const HOSTILE_FILTER_NAME = '<img src=x onerror="window.__filterContainerPwned = true">';
const PWNED_FLAG = '__filterContainerPwned';

/** The form the query document links to: the one document the API publishes filter schemas into. */
const FORM_HREF = '/api/v3/queries/form';
/** The schema of one applied filter, which a row reads when the form published none for it. */
const INSTANCE_SCHEMA_PREFIX = '/api/v3/queries/filter_instance_schemas/';
/** The first operator a filter allows, spelled as the API publishes it. */
const STATUS_OPERATOR = '/api/v3/queries/operators/o';
/** The second operator, published percent-encoded as `=`. */
const IS_OPERATOR = '/api/v3/queries/operators/%3D';

interface FilterEntry {
  id:string;
  /** The name the document carries, which is the text the row shows; it defaults to the id. */
  name?:string;
  /** The operator the applied filter holds. */
  operator?:string;
  /** Its values, in the shape the filter instance document carries them. */
  values?:unknown[];
}

interface CandidateEntry {
  id:string;
  /** The label the add-filter list shows. */
  name:string;
  /** The href of the first operator the filter allows: the one a filter added from the list starts on. */
  operator:string;
  /** The operator whose values the row offers an editor for; absent leaves the row's value cell empty. */
  valuesFor?:string;
  /** The `values.type` those values carry, which is the editor the row renders for them. */
  valueType?:string;
}

function filterLink(id:string, title:string) {
  return { href: `/api/v3/queries/filters/${id}`, title };
}

/** The label an operator link carries, which is the human name the API publishes for it. */
function operatorTitle(href:string):string {
  return href === IS_OPERATOR ? 'is' : 'open';
}

/**
 * A query document carrying the given applied filters, as the API renders them: `filters` is a
 * top-level array of the document, not an embedded collection, and the form it names is the document
 * the filter schemas come from.
 */
function queryOf(entries:FilterEntry[], formHref:string|null = FORM_HREF) {
  return {
    _links: formHref === null ? {} : { update: { href: formHref, method: 'post' } },
    filters: entries.map((entry) => ({
      name: entry.name ?? entry.id,
      _links: {
        filter: filterLink(entry.id, entry.name ?? entry.id),
        operator: { href: entry.operator ?? STATUS_OPERATOR },
        schema: { href: `${INSTANCE_SCHEMA_PREFIX}${entry.id}` },
      },
      values: entry.values ?? [],
    })),
  };
}

/** The per-operator schemas of a filter: the values schema of the operator a row offers them for. */
function valuesDependency(valuesFor:string|undefined, valueType = '[1]Status'):Record<string, unknown> {
  if (valuesFor === undefined) {
    return {};
  }

  return {
    [valuesFor]: {
      values: {
        type: valueType,
        _links: { allowedValues: [{ href: '/api/v3/statuses/1', title: 'New' }] },
      },
    },
  };
}

interface InstanceSchemaOptions {
  /** The operator href whose values the row should offer an editor for. */
  valuesFor?:string;
  /** The `values.type` those values carry. */
  valueType?:string;
}

/**
 * The schema of one applied filter, in the form-embedded shape that carries its allowed operators and
 * the values they take. It answers the read a row issues when the query form published none for it.
 */
function instanceSchemaOf({ valuesFor, valueType }:InstanceSchemaOptions = {}) {
  return {
    operator: {
      _links: {
        allowedValues: [
          { href: STATUS_OPERATOR, title: operatorTitle(STATUS_OPERATOR) },
          { href: IS_OPERATOR, title: operatorTitle(IS_OPERATOR) },
        ],
      },
    },
    _dependencies: [{ dependencies: valuesDependency(valuesFor, valueType) }],
  };
}

/**
 * One filter schema as a query form publishes it.
 *
 * The filter the schema describes is the single allowed value of its own `filter` property, and the
 * operators it allows are the allowed values of `operator`; the values of each operator live under a
 * dependency keyed by the operator's href. This is the shape `POST /api/v3/queries/:id/form` answers
 * with under `_embedded.schema._embedded.filtersSchemas._embedded.elements`.
 */
function publishedSchemaOf(entry:CandidateEntry) {
  const other = entry.operator === IS_OPERATOR ? STATUS_OPERATOR : IS_OPERATOR;

  return {
    _type: 'QueryFilterInstanceSchema',
    name: { type: 'String', name: 'Name', required: true, hasDefault: true, writable: false },
    filter: {
      type: 'QueryFilter',
      name: 'Filter',
      required: true,
      hasDefault: false,
      writable: true,
      location: '_links',
      _links: { allowedValues: [filterLink(entry.id, entry.name)] },
    },
    operator: {
      type: 'QueryOperator',
      name: 'Operator',
      location: '_links',
      _links: {
        allowedValues: [
          { href: entry.operator, title: operatorTitle(entry.operator) },
          { href: other, title: operatorTitle(other) },
        ],
      },
    },
    _dependencies: [{
      _type: 'SchemaDependency',
      on: 'operator',
      dependencies: valuesDependency(entry.valuesFor, entry.valueType),
    }],
    _links: { self: { href: `${INSTANCE_SCHEMA_PREFIX}${entry.id}` } },
  };
}

/** A query form publishing the given filter schemas, as the API embeds them. */
function formOf(entries:CandidateEntry[]) {
  return {
    _type: 'QueryForm',
    _embedded: {
      schema: {
        _type: 'Schema',
        _embedded: {
          filtersSchemas: {
            _type: 'Collection',
            _embedded: { elements: entries.map(publishedSchemaOf) },
          },
        },
      },
    },
  };
}

interface Responses {
  /** The query form the add-filter row and every row read their schemas from. */
  schema?:unknown;
  /** The per-filter schema a row reads when the form published none for it. */
  row?:unknown;
  /** Whether the reads the panel makes should fail instead of being answered. */
  failing?:boolean;
  /**
   * Whether the form POST alone should fail while the rows' own schema reads are still answered: the case
   * where the panel's read is the one that failed, so a banner on the page is the panel's own report.
   */
  formFails?:boolean;
  /**
   * The form's answer, held back until the case settles it, so the panel can be read between the query
   * document arriving and the schemas it publishes settling.
   */
  formHeldUntil?:Promise<void>;
  /**
   * The row schemas' answer, held back the same way, so a case can read a row that the panel's own re-read
   * has taken the schema of, before that row reads the one its own relation names.
   */
  rowHeldUntil?:Promise<void>;
}

/**
 * Whether an address is one the panel and its rows legitimately read: the form the query document
 * links to, asked for the way the replaced implementation asks for it, and the schema one applied
 * filter publishes as its own `schema` relation. Those two are the whole inventory, so anything
 * further is a stray request rather than a read a case intended.
 */
function onInventory(url:string, method:string):boolean {
  return (url.startsWith(FORM_HREF) && method === 'POST') || url.startsWith(INSTANCE_SCHEMA_PREFIX);
}

/** A HAL document as the API answers one, so the double is a real `Response` the client reads. */
function halResponse(document:unknown):Response {
  return new Response(JSON.stringify(document), {
    status: 200,
    headers: { 'Content-Type': 'application/hal+json' },
  });
}

/** The addresses a case reached outside the inventory, reported by `afterEach` below. */
const outsideInventory:string[] = [];

/** Answers the API reads the panel and its rows make, and fails them when asked to. */
function respondWith({
  schema = formOf([]),
  row = instanceSchemaOf(),
  failing = false,
  formFails = false,
  formHeldUntil,
  rowHeldUntil,
}:Responses = {}) {
  const mock = vi.fn((url:string, init?:RequestInit):Promise<Response> => {
    const method = (init?.method ?? 'GET').toUpperCase();

    if (!onInventory(url, method)) {
      // Rejected rather than answered: a request to an address the panel does not read must never be
      // mistaken for the read a case asked to fail, so the two carry their own message and the case
      // that made this one is failed below.
      outsideInventory.push(`${method} ${url}`);

      return Promise.reject(new Error(`the chrome requested an address outside its endpoints: ${method} ${url}`));
    }

    if (failing) {
      // The failure a case asks for, on an address the panel does read: the read itself rejects, as a
      // read that cannot be completed does, instead of answering a status this endpoint never sends.
      return Promise.reject(new Error('the read failed'));
    }

    if (formFails && url.startsWith(FORM_HREF) && method === 'POST') {
      // The form alone fails, so the rows keep the schemas they read for themselves and the only failure
      // on the page is the panel's own read.
      return Promise.reject(new Error('the form read failed'));
    }

    if (formHeldUntil !== undefined && url.startsWith(FORM_HREF)) {
      return formHeldUntil.then(() => halResponse(schema));
    }

    if (rowHeldUntil !== undefined && !url.startsWith(FORM_HREF)) {
      return rowHeldUntil.then(() => halResponse(row));
    }

    return Promise.resolve(halResponse(url.startsWith(FORM_HREF) ? schema : row));
  });

  vi.stubGlobal('fetch', mock);

  return mock;
}

/**
 * One answer a case holds back until it says so, so it can read the panel in the state a request in
 * flight leaves it in.
 */
function heldAnswer():{ answer:Promise<void>; release:() => void } {
  let release = ():void => undefined;
  const answer = new Promise<void>((resolve) => {
    release = () => {
      resolve();
    };
  });

  return { answer, release };
}

/** Rails renders the token the API client signs its requests with; the specs render it too. */
function installCsrfToken():void {
  const meta = document.createElement('meta');
  meta.name = 'csrf-token';
  meta.content = 'test-csrf-token';
  document.head.append(meta);
}

/**
 * Settles the reads the panel and its rows start on mount, so no assertion runs against a panel
 * that is still waiting for them. Each `await` is one turn of the microtask queue a request passes
 * through: the request itself, the response body, and the state update that follows both.
 */
async function settle():Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** What a mount takes: the component's props plus the reads it should answer. */
type MountOptions = Partial<FilterContainerProps> & Responses;

interface MountedContainer {
  container:HTMLElement;
  /** The node the panel and the toast region of its provider are rendered into. */
  root:HTMLElement;
  onFiltersChange:ReturnType<typeof vi.fn>;
  rerender:(props:Partial<FilterContainerProps>) => Promise<void>;
}

async function mountContainer({
  schema, row, failing, formFails, formHeldUntil, ...props
}:MountOptions = {}):Promise<MountedContainer> {
  respondWith({
    schema, row, failing, formFails, formHeldUntil,
  });

  const onFiltersChange = vi.fn();
  const tree = (next:Partial<FilterContainerProps>) => createElement(
    ToastProvider,
    null,
    createElement(FilterContainer, {
      visible: true,
      ...next,
      onFiltersChange,
    } as FilterContainerProps),
  );

  const view = render(tree(props));
  const container = view.container.querySelector<HTMLElement>(CONTAINER);

  if (container === null) {
    throw new Error(`the panel did not render ${CONTAINER}`);
  }

  await settle();

  const rerender = async (next:Partial<FilterContainerProps>):Promise<void> => {
    act(() => {
      view.rerender(tree({ ...props, ...next }));
    });

    await settle();
  };

  return {
    container, root: view.container, onFiltersChange, rerender,
  };
}

/** The filters an edit reported, which is the part of the settings every panel edit touches. */
function reportedFilters(onFiltersChange:ReturnType<typeof vi.fn>, call = 0):unknown {
  const [next] = onFiltersChange.mock.calls[call] as [QueryProps];

  return next.f;
}

/** The list the add-filter row offers, as the element is fed it. */
function offeredFilters(container:HTMLElement):{ id:string; name:string }[] {
  const element = container.querySelector(AUTOCOMPLETER);

  if (element === null) {
    throw new Error('the add-filter row rendered no autocompleter');
  }

  return JSON.parse(element.getAttribute('data-items') ?? '[]') as { id:string; name:string }[];
}

/** The last set of held filter names the panel reported, which is `null` while it follows the view. */
function lastHeld(onHeldFiltersChange:ReturnType<typeof vi.fn>):unknown {
  return onHeldFiltersChange.mock.calls.at(-1)?.[0];
}

/** Reports a selection of the add-filter list, the way the hosted element reports one. */
function selectOfferedFilter(container:HTMLElement, id:string):void {
  const element = container.querySelector(AUTOCOMPLETER);

  if (element === null) {
    throw new Error('the add-filter row rendered no autocompleter');
  }

  act(() => {
    element.dispatchEvent(new CustomEvent('change', { detail: { id } }));
  });
}

describe('FilterContainer', () => {
  const tMock = vi.fn((key:string) => `t:${key}`);

  beforeEach(() => {
    tMock.mockClear();
    vi.stubGlobal('I18n', { t: tMock, locale: 'en' });
    installCsrfToken();
    outsideInventory.length = 0;
  });

  afterEach(() => {
    const stray = outsideInventory.join(', ');
    outsideInventory.length = 0;

    // Every case shares one browser page, so the trees it mounted and the meta tag it rendered are
    // removed here rather than left for the next case to count.
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete (window as unknown as Record<string, unknown>)[PWNED_FLAG];
    document.querySelectorAll(CSRF_SELECTOR).forEach((node) => node.remove());

    // Thrown rather than asserted, which the lint rules keep inside a case: a request to an address
    // outside the panel's endpoints fails the case that made it, even where the panel turned the
    // rejection into the toast it shows for a read it cannot complete.
    if (stray !== '') {
      throw new Error(`The panel requested an address outside its endpoints: ${stray}`);
    }
  });

  it('renders the container alone while the panel is closed', async () => {
    const { container } = await mountContainer({ visible: false, query: queryOf([{ id: 'status' }]) });

    expect(container.classList.contains('work-packages--filters-optional-container')).toBe(true);
    // The page object asserts that the form content is gone, not that it is hidden.
    expect(container.querySelector(FORM_CONTENT)).toBeNull();
    expect(container.querySelector('fieldset#filters')).toBeNull();
  });

  it('marks the container as loaded only once the query has arrived', async () => {
    const closed = await mountContainer({ visible: false });
    expect(closed.container.classList.contains(LOADED_CLASS)).toBe(false);

    const loading = await mountContainer({ visible: false, query: queryOf([]), loading: true });
    expect(loading.container.classList.contains(LOADED_CLASS)).toBe(false);

    const loaded = await mountContainer({ visible: false, query: queryOf([]) });

    // The query has arrived and the form that publishes its filter schemas has answered, which is what
    // the modifier waits for: those schemas are the filters' operators and the source of their values.
    await waitFor(() => {
      expect(loaded.container.classList.contains(LOADED_CLASS)).toBe(true);
    });
  });

  it('withholds the loaded modifier while the form that publishes the filter schemas is still in flight', async () => {
    const form = heldAnswer();
    const { container } = await mountContainer({
      visible: false,
      query: queryOf([]),
      formHeldUntil: form.answer,
    });

    // The query document is here, but the filters are not known yet: their operators and the source of
    // their values are only knowable once the form that publishes them has answered, which is the read a
    // spec waiting on this modifier would otherwise walk straight into.
    expect(container.classList.contains(LOADED_CLASS)).toBe(false);
    expect(container.children.length).toBe(0);

    await act(async () => {
      form.release();
      await form.answer;
    });

    await waitFor(() => {
      expect(container.classList.contains(LOADED_CLASS)).toBe(true);
    });

    // Marked while still closed and still rendering nothing: the modifier states that the filters are
    // known, never that the rows are rendered, so a spec that needs the rows waits on the form content
    // or on the add-filter row.
    expect(container.querySelector(FORM_CONTENT)).toBeNull();
    expect(container.children.length).toBe(0);
  });

  it('marks the container as loaded when the form that publishes the filter schemas cannot be read', async () => {
    const { container } = await mountContainer({ visible: false, query: queryOf([]), failing: true });

    // A read that ends, however it ends, leaves the filters known: the query names them, and the rows
    // fall back to the schemas they hold while the add-filter row is offered empty.
    await waitFor(() => {
      expect(container.classList.contains(LOADED_CLASS)).toBe(true);
    });
    expect(container.querySelector(FORM_CONTENT)).toBeNull();
  });

  it('offers the add-filter row while the query is still loading', async () => {
    const { container } = await mountContainer({ query: queryOf([]), loading: true });

    // The filter page object opens the panel by waiting for this row and only then asserts what is
    // absent, so the row cannot depend on the query having arrived.
    expect(container.querySelector('#query_form_content')).not.toBeNull();
    expect(container.querySelector('li.advanced-filters--add-filter')).not.toBeNull();
    expect(container.querySelector(ADD_FILTER_VALUE)).not.toBeNull();
    // Still unmarked as loaded, which is how the page knows the filters are not final yet.
    expect(container.classList.contains(LOADED_CLASS)).toBe(false);
  });

  it('renders the form content, the filter fieldset and the selected-filters legend when it is open', async () => {
    const { container } = await mountContainer({ query: queryOf([]) });

    const formContent = container.querySelector<HTMLElement>(FORM_CONTENT);
    expect(formContent).not.toBeNull();
    expect(formContent?.classList.contains('hide-when-print')).toBe(true);

    const fieldset = container.querySelector<HTMLFieldSetElement>('#filters');
    expect(fieldset?.classList.contains('advanced-filters--container')).toBe(true);
    expect(fieldset?.querySelector('legend')?.textContent).toBe('t:js.label_selected_filter_list');
    expect(fieldset?.querySelector('ul.advanced-filters--filters')).not.toBeNull();
  });

  it('renders the search row with the field the page object sets by id', async () => {
    const { container } = await mountContainer({ query: queryOf([]) });

    const row = container.querySelector(`${SEARCH_ROW}.advanced-filters--filter.--without-operator`);
    expect(row).not.toBeNull();

    const label = row?.querySelector('label[for="filter-by-text-input"]');
    expect(label?.classList.contains('advanced-filters--filter-name')).toBe(true);
    expect(label?.textContent).toBe('t:js.work_packages.label_filter_by_text');

    const input = row?.querySelector<HTMLInputElement>('.advanced-filters--filter-value input#filter-by-text-input');
    expect(input?.getAttribute('type')).toBe('text');
    expect(input?.classList.contains('advanced-filters--text-field')).toBe(true);
    expect(input?.getAttribute('placeholder')).toBe('t:js.work_packages.placeholder_filter_by_text');
  });

  it('writes the search filter once the typing has settled', async () => {
    vi.useFakeTimers();
    const { container, onFiltersChange } = await mountContainer({ queryProps: { c: ['id'] } });
    const input = container.querySelector<HTMLInputElement>('#filter-by-text-input');

    fireEvent.change(input!, { target: { value: 'roadmap' } });
    // Nothing is written while the user is still typing.
    expect(onFiltersChange).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(reportedFilters(onFiltersChange)).toEqual([{ n: 'search', o: '**', v: ['roadmap'] }]);
    const [next] = onFiltersChange.mock.calls[0] as [QueryProps];
    expect(next.c).toEqual(['id']);
  });

  it('removes the search filter when the term empties', async () => {
    vi.useFakeTimers();
    const { container, onFiltersChange } = await mountContainer({
      queryProps: { c: ['id'], f: [{ n: 'search', o: '**', v: ['roadmap'] }, { n: 'status', o: 'o', v: [] }] },
    });
    const input = container.querySelector<HTMLInputElement>('#filter-by-text-input');

    expect(input?.value).toBe('roadmap');

    fireEvent.change(input!, { target: { value: '' } });

    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(reportedFilters(onFiltersChange)).toEqual([{ n: 'status', o: 'o', v: [] }]);
  });

  it('renders one row per applied filter and none for the filters the panel never shows', async () => {
    const { container } = await mountContainer({
      query: queryOf([
        { id: 'status' },
        { id: 'author', operator: IS_OPERATOR },
        { id: 'datesInterval', operator: IS_OPERATOR },
        { id: 'search', operator: IS_OPERATOR },
      ]),
    });

    expect(container.querySelector('#filter_status')).not.toBeNull();
    expect(container.querySelector('#filter_author')).not.toBeNull();
    expect(container.querySelector('#filter_datesInterval')).toBeNull();
    // The applied search filter has no row of its own: the search field above the rows edits it.
    expect(container.querySelectorAll('li.op-query-filter')).toHaveLength(2);
  });

  it('hides exactly the filters the view names and keeps every other row', async () => {
    const { container } = await mountContainer({
      query: queryOf([
        { id: 'status' },
        { id: 'author' },
        ...TEAM_PLANNER_HIDDEN_FILTERS.map((id) => ({ id })),
      ]),
      hiddenFilters: TEAM_PLANNER_HIDDEN_FILTERS,
    });

    TEAM_PLANNER_HIDDEN_FILTERS.forEach((id) => {
      expect(container.querySelector(`#filter_${id}`)).toBeNull();
    });

    // The list removes what it was given and nothing else, so the two filters it was not told about
    // keep their rows.
    expect(container.querySelector('#filter_status')).not.toBeNull();
    expect(container.querySelector('#filter_author')).not.toBeNull();
    expect(container.querySelectorAll('li.op-query-filter')).toHaveLength(2);
  });

  it('skips a filter that still holds an unfilled template', async () => {
    const { container } = await mountContainer({
      query: queryOf([{ id: 'status' }, { id: 'parent', values: [{ href: '/api/v3/work_packages/{id}' }] }]),
    });

    expect(container.querySelector('#filter_status')).not.toBeNull();
    expect(container.querySelector('#filter_parent')).toBeNull();
  });

  it('renders a filter name that looks like markup as text and builds nothing from it', async () => {
    const { container } = await mountContainer({
      query: queryOf([{ id: 'status', name: HOSTILE_FILTER_NAME }]),
    });

    const name = container.querySelector('#filter_status .advanced-filters--filter-name span');

    // The name reaches the row as a text child and as an attribute value, never as markup.
    expect(name?.textContent).toBe(HOSTILE_FILTER_NAME);
    expect(name?.getAttribute('title')).toBe(HOSTILE_FILTER_NAME);
    expect(container.querySelector('img')).toBeNull();
    // With no element built from the value, its handler had nothing to run on.
    expect((window as unknown as Record<string, unknown>)[PWNED_FLAG]).toBeUndefined();
  });

  it('drops a filter the query schema no longer publishes, once the schema has arrived', async () => {
    const { container } = await mountContainer({
      query: queryOf([{ id: 'status' }, { id: 'ghost' }]),
      schema: formOf([{ id: 'status', name: 'Status', operator: STATUS_OPERATOR }]),
    });

    await waitFor(() => {
      expect(container.querySelector('#filter_ghost')).toBeNull();
    });
    expect(container.querySelector('#filter_status')).not.toBeNull();
  });

  it('offers the remaining filters in name order, without the hidden and the applied ones', async () => {
    const { container } = await mountContainer({
      query: queryOf([{ id: 'status' }]),
      hiddenFilters: ['startDate', 'assignee'],
      schema: formOf([
        { id: 'status', name: 'Status', operator: STATUS_OPERATOR },
        { id: 'subject', name: 'Subject', operator: IS_OPERATOR },
        { id: 'author', name: 'Author', operator: IS_OPERATOR },
        { id: 'startDate', name: 'Start date', operator: IS_OPERATOR },
        { id: 'assignee', name: 'Assignee', operator: IS_OPERATOR },
      ]),
    });

    await waitFor(() => {
      expect(offeredFilters(container)).toEqual([
        { id: 'author', name: 'Author' },
        { id: 'subject', name: 'Subject' },
      ]);
    });
  });

  it('feeds the add-filter element the id and the bindings the filter list needs', async () => {
    const { container } = await mountContainer({ query: queryOf([]) });

    const row = container.querySelector('li.advanced-filters--add-filter');
    const value = row?.querySelector(ADD_FILTER_VALUE);
    expect(value).not.toBeNull();

    // The caption of the row, which names nothing: the picker is not a labelable element.
    expect(row?.querySelector('span.advanced-filters--add-filter-label[aria-hidden="true"]')).not.toBeNull();

    const element = value?.querySelector(AUTOCOMPLETER);
    expect(element?.getAttribute('data-id')).toBe('"add_filter_select"');
    expect(element?.getAttribute('data-bind-label')).toBe('"name"');
    expect(element?.getAttribute('data-multiple')).toBe('false');
    // Opening the panel must not take the focus away from the page.
    expect(element?.getAttribute('data-focus-directly')).toBe('false');
  });

  it('names the add-filter picker with its own aria label rather than a `for` pointing at it', async () => {
    const { container } = await mountContainer({ query: queryOf([]) });

    const row = container.querySelector('li.advanced-filters--add-filter');
    expect(row).not.toBeNull();

    // A `for` may only point at a labelable element, and the picker renders a `div[role="combobox"]`:
    // the row carries no label at all, and every label the panel keeps still names a field.
    expect(row?.querySelector('label')).toBeNull();

    const dangling = Array.from(container.querySelectorAll('label[for]')).filter((label) => {
      const target = container.ownerDocument.getElementById(label.getAttribute('for') ?? '');

      return target?.matches(LABELABLE_ELEMENTS) !== true;
    });
    expect(dangling).toEqual([]);

    // The name the picker is announced by is the one it carries itself, and the id the filter specs
    // select it by is kept.
    const element = row?.querySelector(AUTOCOMPLETER);
    expect(element?.getAttribute('data-aria-label')).toBe('"t:js.work_packages.label_filter_add"');
    expect(element?.getAttribute('data-id')).toBe('"add_filter_select"');
  });

  it('reads the filters it can add from the query form, which is the document that publishes them', async () => {
    await mountContainer({
      query: queryOf([]),
      schema: formOf([{ id: 'author', name: 'Author', operator: IS_OPERATOR }]),
    });

    const fetchMock = vi.mocked(globalThis.fetch);
    const [address, init] = fetchMock.mock.calls[0] as [string, RequestInit];

    // The form the query links to, asked for the way the replaced implementation asks for it: a POST
    // naming the query, so the schemas it answers describe the same project and filters.
    expect(address).toBe(FORM_HREF);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ name: '!!!__O__O__!!!' });
  });

  it('adds the selected filter with the operator its schema lists first', async () => {
    const { container, onFiltersChange } = await mountContainer({
      query: queryOf([]),
      queryProps: { c: ['id'] },
      schema: formOf([{ id: 'author', name: 'Author', operator: IS_OPERATOR }]),
    });

    await waitFor(() => {
      expect(offeredFilters(container)).toHaveLength(1);
    });

    selectOfferedFilter(container, 'author');

    // The operator is published percent-encoded and written decoded, as the query payload spells it.
    expect(reportedFilters(onFiltersChange)).toEqual([{ n: 'author', o: '=', v: [] }]);
  });

  it('keeps the picker element and updates its inputs when a filter is added', async () => {
    const { container, onFiltersChange, rerender } = await mountContainer({
      query: queryOf([]),
      queryProps: { c: ['id'] },
      schema: formOf([
        { id: 'author', name: 'Author', operator: IS_OPERATOR },
        { id: 'subject', name: 'Subject', operator: IS_OPERATOR },
      ]),
    });

    await waitFor(() => {
      expect(offeredFilters(container)).toHaveLength(2);
    });

    /** The element as its inputs reach it: as properties, which is what a custom element exposes. */
    type Picker = HTMLElement & { items?:unknown; model?:unknown };
    const element = container.querySelector<Picker>(AUTOCOMPLETER)!;

    act(() => {
      element.dispatchEvent(new CustomEvent('change', { detail: { id: 'author' } }));
    });
    await settle();

    // The very node that was selected from keeps rendering the row. Replacing it would tear down the
    // ng-select dropdown the filter page object clicks an option in, mid-click.
    expect(container.querySelector(AUTOCOMPLETER)).toBe(element);
    expect(reportedFilters(onFiltersChange)).toEqual([{ n: 'author', o: '=', v: [] }]);
    // The entry it showed as selected is cleared, the way the ng-select of the replaced component
    // cleared it, so the next filter is added from an empty field.
    expect(element.model).toBeNull();

    // The view writes the settings the edit produced back to the panel. The list loses the filter that
    // was added, and the element is told so through its own `items` input rather than by a replacement.
    await rerender({ queryProps: { c: ['id'], f: [{ n: 'author', o: '=', v: [] }] } });

    expect(container.querySelector(AUTOCOMPLETER)).toBe(element);
    expect(offeredFilters(container)).toEqual([{ id: 'subject', name: 'Subject' }]);
    expect(element.items).toEqual([{ id: 'subject', name: 'Subject' }]);
  });

  it('shows a filter that still needs a value and reports the set only once it has one', async () => {
    const { container, onFiltersChange } = await mountContainer({
      query: queryOf([{ id: 'status' }]),
      queryProps: { c: ['id'], f: [{ n: 'status', o: 'o', v: [] }] },
      schema: formOf([
        { id: 'status', name: 'Status', operator: STATUS_OPERATOR },
        {
          id: 'type', name: 'Type', operator: IS_OPERATOR, valuesFor: IS_OPERATOR,
        },
      ]),
    });

    await waitFor(() => {
      expect(offeredFilters(container)).toHaveLength(1);
    });
    selectOfferedFilter(container, 'type');

    // The row of the filter just added shows at once, so the page object finds it before the query that
    // carries it has been loaded, and the list it was picked from offers it no longer.
    expect(container.querySelector('#filter_type')).not.toBeNull();
    expect(offeredFilters(container.querySelector<HTMLElement>(ADD_FILTER_VALUE)!)).toEqual([]);
    // Its operator demands a value and it has none yet. The API refuses a query over such a filter and
    // would drop every row with it, so nothing is reported until the filter is filled in.
    expect(onFiltersChange).not.toHaveBeenCalled();

    const editor = container.querySelector('#filter_type opce-autocompleter');

    act(() => {
      editor!.dispatchEvent(new CustomEvent('change', { detail: [{ id: '1' }] }));
    });

    expect(reportedFilters(onFiltersChange)).toEqual([
      { n: 'status', o: 'o', v: [] },
      { n: 'type', o: '=', v: ['1'] },
    ]);
  });

  it('renders the row of a filter the query does not carry yet from the form schema, reading no schema relation', async () => {
    const { container } = await mountContainer({
      query: queryOf([]),
      queryProps: { c: ['id'] },
      schema: formOf([{
        id: 'type', name: 'Type', operator: IS_OPERATOR, valuesFor: IS_OPERATOR,
      }]),
    });

    await waitFor(() => {
      expect(offeredFilters(container)).toEqual([{ id: 'type', name: 'Type' }]);
    });
    selectOfferedFilter(container, 'type');

    // The row of the filter just added is built from the panel's stand-in, and it offers the operators the
    // form published for that filter.
    const operator = await waitFor(() => {
      const select = container.querySelector<HTMLSelectElement>('#operators-type');

      if (select === null || select.options.length < 2) {
        throw new Error('the stand-in row has not rendered its operators yet');
      }

      return select;
    });

    expect(Array.from(operator.options).map((option) => option.value)).toEqual(['=', 'o']);

    // The stand-in names no schema of its own, and this is the observable form of that: nothing read a
    // filter-instance document. The fixture models the relation the API publishes today, the filter's
    // `schema` link answered as a QueryFilterInstanceSchema, so a row that follows the
    // `/api/v3/queries/filters/<name>` address instead fails this case: that document is a QueryFilter,
    // which carries an id and a name and no operators and no allowed values.
    const addresses = vi.mocked(globalThis.fetch).mock.calls
      .map((call) => (call as [string, RequestInit])[0]);

    expect(addresses.filter((address) => address.includes('/queries/filters/'))).toEqual([]);
  });

  it('keeps the add-filter row when the schema cannot be read', async () => {
    const { container, root, onFiltersChange } = await mountContainer({
      query: queryOf([{ id: 'status' }]),
      formFails: true,
    });

    await waitFor(() => {
      expect(container.querySelector(ADD_FILTER_VALUE)).not.toBeNull();
    });
    expect(container.querySelector('#filter_status')).not.toBeNull();
    expect(offeredFilters(container)).toEqual([]);
    expect(onFiltersChange).not.toHaveBeenCalled();

    // The form is the only read that failed here — the row's own schema read was answered — so the one
    // banner on the page is the panel's report of its own failed read, raised once for it.
    await waitFor(() => {
      expect(root.querySelectorAll('.op-toast.-error')).toHaveLength(1);
    });
  });

  it('reports the operator a row was switched to', async () => {
    const { container, onFiltersChange } = await mountContainer({
      query: queryOf([{ id: 'status', values: ['1'] }]),
      queryProps: { f: [{ n: 'status', o: 'o', v: ['1'] }] },
      // The row's operators are the ones the query form publishes for its filter.
      schema: formOf([{
        id: 'status', name: 'Status', operator: STATUS_OPERATOR, valuesFor: STATUS_OPERATOR,
      }]),
    });

    const operator = await waitFor(() => {
      const select = container.querySelector<HTMLSelectElement>('#operators-status');

      if (select === null || select.options.length < 2) {
        throw new Error('the row has not rendered its operators yet');
      }

      return select;
    });

    act(() => {
      fireEvent.change(operator, { target: { value: '=' } });
    });

    expect(reportedFilters(onFiltersChange)).toEqual([{ n: 'status', o: '=', v: ['1'] }]);
  });

  it('reports a removed filter, keeping the other settings untouched', async () => {
    const { container, onFiltersChange } = await mountContainer({
      query: queryOf([{ id: 'status' }, { id: 'author', operator: IS_OPERATOR }]),
      queryProps: { c: ['id'], f: [{ n: 'status', o: 'o', v: [] }, { n: 'author', o: '=', v: ['3'] }] },
    });

    act(() => {
      fireEvent.click(container.querySelector('#filter_status .advanced-filters--remove-filter-icon')!);
    });

    const [next] = onFiltersChange.mock.calls[0] as [QueryProps];
    expect(next.c).toEqual(['id']);
    expect(next.f).toEqual([{ n: 'author', o: '=', v: ['3'] }]);
  });

  it('reports the filters it holds while an edit cannot be written, and clears the report once it follows the view', async () => {
    const onHeldFiltersChange = vi.fn();
    const status = { id: 'status' };
    const { container, rerender } = await mountContainer({
      query: queryOf([status]),
      queryProps: { c: ['id'], f: [{ n: 'status', o: 'o', v: [] }] },
      onHeldFiltersChange,
      schema: formOf([
        { id: 'status', name: 'Status', operator: STATUS_OPERATOR },
        {
          id: 'type', name: 'Type', operator: IS_OPERATOR, valuesFor: IS_OPERATOR,
        },
      ]),
    });

    await waitFor(() => {
      expect(offeredFilters(container)).toHaveLength(1);
    });

    // While the panel only renders the set the view holds, it has none of its own to report.
    expect(lastHeld(onHeldFiltersChange)).toBeNull();

    selectOfferedFilter(container, 'type');

    // The filter that was just added is one of the panel's rows before the query carries it, so it is
    // one of the filters the panel reports as its own — the toolbar counts what the button stands for.
    expect(lastHeld(onHeldFiltersChange)).toEqual(['status', 'type']);
    expect(container.querySelector('#filter_type')).not.toBeNull();

    // The view answers with the settings that carry both filters, and the panel follows them again.
    await rerender({
      query: queryOf([status, { id: 'type', operator: IS_OPERATOR }]),
      queryProps: { c: ['id'], f: [{ n: 'status', o: 'o', v: [] }, { n: 'type', o: '=', v: [] }] },
    });

    expect(lastHeld(onHeldFiltersChange)).toBeNull();
  });

  it('separates the applied rows from the add-filter row only while a search filter is in force', async () => {
    const withoutSearch = await mountContainer({ query: queryOf([{ id: 'status' }]) });
    expect(withoutSearch.container.querySelectorAll('li.advanced-filters--spacer')).toHaveLength(1);

    const withSearch = await mountContainer({
      query: queryOf([{ id: 'status' }, { id: 'search', operator: IS_OPERATOR }]),
    });
    expect(withSearch.container.querySelectorAll('li.advanced-filters--spacer')).toHaveLength(2);
  });

  it('asks the row of the filter just added for the focus', async () => {
    const { container, rerender } = await mountContainer({
      query: queryOf([{ id: 'status' }]),
      // The form publishes both filters, and only the one being added takes values: the row that was
      // already there hosts no editor whose focus could be asked for.
      schema: formOf([
        { id: 'status', name: 'Status', operator: STATUS_OPERATOR },
        {
          id: 'author', name: 'Author', operator: IS_OPERATOR, valuesFor: IS_OPERATOR,
        },
      ]),
    });

    await waitFor(() => {
      expect(offeredFilters(container)).toHaveLength(1);
    });
    selectOfferedFilter(container, 'author');

    // The view loads the query the edit produced, which is what brings the new row in.
    await rerender({ query: queryOf([{ id: 'status' }, { id: 'author', operator: IS_OPERATOR }]) });

    await waitFor(() => {
      // The row hands the flag to the editor it hosts, which reads it as its focus input.
      expect(container.querySelector('#filter_author opce-autocompleter')?.getAttribute('data-focus-directly'))
        .toBe('true');
    });
    expect(container.querySelector('#filter_status opce-autocompleter')).toBeNull();
  });

  it('takes the focus for the row just added, and leaves it where the user has it when that row renders again', async () => {
    const { container, rerender } = await mountContainer({
      query: queryOf([{ id: 'status' }]),
      // The form publishes the filter the case adds, and its value is a whole number, so the row it renders
      // after the selection is the one the recorded flow adds: a number field the user types into.
      schema: formOf([
        { id: 'status', name: 'Status', operator: STATUS_OPERATOR },
        {
          id: 'percentageDone',
          name: '% Complete',
          operator: IS_OPERATOR,
          valuesFor: IS_OPERATOR,
          valueType: '[1]Integer',
        },
      ]),
    });

    await waitFor(() => {
      expect(offeredFilters(container)).toHaveLength(1);
    });
    selectOfferedFilter(container, 'percentageDone');

    const numberField = await waitFor(() => {
      const field = container.querySelector<HTMLInputElement>('input#values-percentageDone');

      if (field === null) {
        throw new Error('the row of the added filter has rendered no value editor yet');
      }

      return field;
    });

    // The filter just added is ready to type in: that focus is the whole point of the request the panel makes.
    expect(document.activeElement).toBe(numberField);

    // The view answers with the query carrying the filter, and the user moves on to the toolbar to rename the
    // view, leaving the keyboard in the toolbar's field.
    await rerender({
      query: queryOf([{ id: 'status' }, { id: 'percentageDone', operator: IS_OPERATOR, values: ['25'] }]),
    });
    const toolbarField = document.createElement('input');
    document.body.append(toolbarField);
    toolbarField.focus();
    expect(document.activeElement).toBe(toolbarField);

    // Saving the view replaces the query document the panel reads, so the panel asks the form the new document
    // names for its schemas again: it drops the ones it holds, which takes every row's value editor off the page,
    // and the editors come back when the form answers. That second mount is what moved the keyboard out of the
    // toolbar's field and dropped the characters typed into it.
    const form = heldAnswer();
    const row = heldAnswer();
    respondWith({
      schema: formOf([
        { id: 'status', name: 'Status', operator: STATUS_OPERATOR },
        {
          id: 'percentageDone',
          name: '% Complete',
          operator: IS_OPERATOR,
          valuesFor: IS_OPERATOR,
          valueType: '[1]Integer',
        },
      ]),
      row: instanceSchemaOf({ valuesFor: IS_OPERATOR, valueType: '[1]Integer' }),
      formHeldUntil: form.answer,
      rowHeldUntil: row.answer,
    });
    await rerender({
      query: queryOf(
        [{ id: 'status' }, { id: 'percentageDone', operator: IS_OPERATOR, values: ['25'] }],
        `${FORM_HREF}?afterSavingTheView=true`,
      ),
    });

    await waitFor(() => {
      expect(container.querySelector('input#values-percentageDone')).toBeNull();
    });

    await act(async () => {
      row.release();
      await row.answer;
    });

    // The editor is back on the row — this mount is the one that used to take the keyboard — and the focus
    // stayed exactly where the user left it.
    await waitFor(() => {
      expect(container.querySelector('input#values-percentageDone')).not.toBeNull();
    });
    expect(document.activeElement).toBe(toolbarField);

    await act(async () => {
      form.release();
      await form.answer;
    });

    // The form's own answer replaces the schema the row read for itself without remounting the editor, so the
    // keyboard is still the user's.
    expect(container.querySelector('input#values-percentageDone')).not.toBeNull();
    expect(document.activeElement).toBe(toolbarField);

    toolbarField.remove();
  });

  it('keeps the value editor the user is typing in when the query reloads under it', async () => {
    const { container, rerender } = await mountContainer({
      query: queryOf([{ id: 'status' }]),
      // The form publishes the filter the case adds, with the value the recorded flow types into it: the
      // `% Complete` filter's whole number.
      schema: formOf([
        { id: 'status', name: 'Status', operator: STATUS_OPERATOR },
        {
          id: 'percentageDone',
          name: '% Complete',
          operator: IS_OPERATOR,
          valuesFor: IS_OPERATOR,
          valueType: '[1]Integer',
        },
      ]),
    });

    await waitFor(() => {
      expect(offeredFilters(container)).toHaveLength(1);
    });
    selectOfferedFilter(container, 'percentageDone');

    const numberField = await waitFor(() => {
      const field = container.querySelector<HTMLInputElement>('input#values-percentageDone');

      if (field === null) {
        throw new Error('the row of the added filter has rendered no value editor yet');
      }

      return field;
    });

    act(() => {
      numberField.focus();
      fireEvent.change(numberField, { target: { value: '2' } });
    });

    /** The number of times the panel asked the query form for the filter schemas. */
    const formReads = ():number => vi.mocked(globalThis.fetch).mock.calls
      .filter((call) => {
        const [address, init] = call as [string, RequestInit];

        return address.startsWith(FORM_HREF) && (init?.method ?? 'GET').toUpperCase() === 'POST';
      }).length;

    const readsBeforeTyping = formReads();

    // The view reloads the query the edit produced, which is what every keystroke does: the document is gone
    // for the length of the read, and the one that answers it names the same form under the same name.
    await rerender({ query: undefined });
    await rerender({
      query: queryOf([{ id: 'status' }, { id: 'percentageDone', operator: IS_OPERATOR, values: ['2'] }]),
    });

    // The field the user is typing in is the field the row still shows, holding the character they typed:
    // the schemas the panel holds describe the form the reloaded query names, so nothing had to read them
    // again, and no editor went away with the answer.
    expect(container.querySelector('input#values-percentageDone')).toBe(numberField);
    expect(numberField.isConnected).toBe(true);
    expect(numberField.value).toBe('2');
    expect(document.activeElement).toBe(numberField);

    // The reload asked the form nothing: the schemas it would have answered are the ones the panel already had.
    expect(formReads()).toBe(readsBeforeTyping);
  });

  it('offers no close control unless the view can close the panel', async () => {
    const withoutClose = await mountContainer({ query: queryOf([]) });
    expect(withoutClose.container.querySelector('.advanced-filters--close')).toBeNull();

    const onCloseRequest = vi.fn();
    const withClose = await mountContainer({ query: queryOf([]), onCloseRequest });
    const close = withClose.container.querySelector<HTMLButtonElement>('.advanced-filters--close');

    expect(close?.getAttribute('aria-label')).toBe('t:js.close_form_title');

    act(() => {
      fireEvent.click(close!);
    });

    expect(onCloseRequest).toHaveBeenCalledTimes(1);
  });
});
