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
 * query carries and reports what comes back. The rows read the schema the API publishes for them,
 * so both reads are answered from fixtures below, and the view's toast provider wraps the panel
 * because a row reports a failed read through it.
 */

/** The container the filter page object selects the panel by. */
const CONTAINER = '.work-packages--filters-optional-container';
const LOADED_CLASS = '-loaded';
const FORM_CONTENT = '#query_form_content';
const SEARCH_ROW = '#filter_search';
const ADD_FILTER_VALUE = '.advanced-filters--add-filter-value';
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

/** A filter name a user or an API could carry, holding markup nobody should build (AAP 0.11.4). */
const HOSTILE_FILTER_NAME = '<img src=x onerror="window.__filterContainerPwned = true">';
const PWNED_FLAG = '__filterContainerPwned';

/** The query schema the panel reads the filters it can add from. */
const SCHEMA_HREF = '/api/v3/queries/schema';
/** The schema of one applied filter, which each row reads for its operators. */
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
  /** The href of the first operator the filter allows. */
  operator:string;
}

function filterLink(id:string, title:string) {
  return { href: `/api/v3/queries/filters/${id}`, title };
}

/** A query document carrying the given applied filters, as the API embeds them. */
function queryOf(entries:FilterEntry[], schemaHref:string|null = SCHEMA_HREF) {
  return {
    _links: schemaHref === null ? {} : { schema: { href: schemaHref } },
    _embedded: {
      filters: entries.map((entry) => ({
        name: entry.name ?? entry.id,
        _links: {
          filter: filterLink(entry.id, entry.name ?? entry.id),
          operator: { href: entry.operator ?? STATUS_OPERATOR },
          schema: { href: `${INSTANCE_SCHEMA_PREFIX}${entry.id}` },
        },
        values: entry.values ?? [],
      })),
    },
  };
}

/** A query schema document publishing the given filters, as the API embeds them. */
function schemaOf(entries:CandidateEntry[]) {
  return {
    _type: 'Schema',
    _embedded: {
      filtersSchemas: {
        _type: 'Collection',
        _embedded: {
          elements: entries.map((entry) => ({
            name: entry.id,
            _links: { filter: filterLink(entry.id, entry.name) },
            operator: { _links: { allowedValues: [{ href: entry.operator }] } },
          })),
        },
      },
    },
  };
}

interface InstanceSchemaOptions {
  /** The operator href whose values the row should offer an editor for. */
  valuesFor?:string;
}

/** The schema of one applied filter: the operators it allows and, optionally, their values. */
function instanceSchemaOf({ valuesFor }:InstanceSchemaOptions = {}) {
  const dependencies:Record<string, unknown> = {};

  if (valuesFor !== undefined) {
    dependencies[valuesFor] = {
      values: {
        type: '[1]Status',
        _links: { allowedValues: [{ href: '/api/v3/statuses/1', title: 'New' }] },
      },
    };
  }

  return {
    operator: {
      _links: {
        allowedValues: [
          { href: STATUS_OPERATOR, title: 'Open' },
          { href: IS_OPERATOR, title: 'is' },
        ],
      },
    },
    _dependencies: [{ dependencies }],
  };
}

interface Responses {
  /** The query schema the add-filter row offers. */
  schema?:unknown;
  /** The per-filter schema every row reads. */
  row?:unknown;
  /** Whether every read should fail instead of being answered. */
  failing?:boolean;
}

/** Answers the API reads the panel and its rows make, and fails them when asked to. */
function respondWith({ schema = schemaOf([]), row = instanceSchemaOf(), failing = false }:Responses = {}) {
  const mock = vi.fn((url:string) => {
    if (failing) {
      return Promise.reject(new Error('the read failed'));
    }

    const document = url === SCHEMA_HREF
      ? schema
      : (url.startsWith(INSTANCE_SCHEMA_PREFIX) ? row : undefined);

    if (document === undefined) {
      return Promise.resolve({
        ok: false,
        status: 404,
        text: () => Promise.resolve(''),
      } as unknown as Response);
    }

    return Promise.resolve({
      ok: true,
      status: 200,
      text: () => Promise.resolve(JSON.stringify(document)),
    } as unknown as Response);
  });

  vi.stubGlobal('fetch', mock);

  return mock;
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
  schema, row, failing, ...props
}:MountOptions = {}):Promise<MountedContainer> {
  respondWith({ schema, row, failing });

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
  });

  afterEach(() => {
    // Every case shares one browser page, so the trees it mounted and the meta tag it rendered are
    // removed here rather than left for the next case to count.
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete (window as unknown as Record<string, unknown>)[PWNED_FLAG];
    document.querySelectorAll(CSRF_SELECTOR).forEach((node) => node.remove());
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
    expect(loaded.container.classList.contains(LOADED_CLASS)).toBe(true);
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
      schema: schemaOf([{ id: 'status', name: 'Status', operator: STATUS_OPERATOR }]),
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
      schema: schemaOf([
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

    // The label the specs and assistive technology address the select by.
    expect(row?.querySelector('label[for="add_filter_select"].advanced-filters--add-filter-label')).not.toBeNull();
    expect(row?.querySelector('label[for="add_filter_select"].sr-only')).not.toBeNull();

    const element = value?.querySelector(AUTOCOMPLETER);
    expect(element?.getAttribute('data-id')).toBe('"add_filter_select"');
    expect(element?.getAttribute('data-bind-label')).toBe('"name"');
    expect(element?.getAttribute('data-multiple')).toBe('false');
    // Opening the panel must not take the focus away from the page.
    expect(element?.getAttribute('data-focus-directly')).toBe('false');
  });

  it('adds the selected filter with the operator its schema lists first', async () => {
    const { container, onFiltersChange } = await mountContainer({
      query: queryOf([]),
      queryProps: { c: ['id'] },
      schema: schemaOf([{ id: 'author', name: 'Author', operator: IS_OPERATOR }]),
    });

    await waitFor(() => {
      expect(offeredFilters(container)).toHaveLength(1);
    });

    selectOfferedFilter(container, 'author');

    // The operator is published percent-encoded and written decoded, as the query payload spells it.
    expect(reportedFilters(onFiltersChange)).toEqual([{ n: 'author', o: '=', v: [] }]);
  });

  it('keeps the add-filter row when the schema cannot be read', async () => {
    const { container, root, onFiltersChange } = await mountContainer({
      query: queryOf([{ id: 'status' }]),
      failing: true,
    });

    await waitFor(() => {
      expect(container.querySelector(ADD_FILTER_VALUE)).not.toBeNull();
    });
    expect(container.querySelector('#filter_status')).not.toBeNull();
    expect(offeredFilters(container)).toEqual([]);
    expect(onFiltersChange).not.toHaveBeenCalled();

    // The panel reports nothing of its own — the messaging belongs to the view's toast — so the one
    // banner on the page is the row's failed read, reported once for the one row.
    await waitFor(() => {
      expect(root.querySelectorAll('.op-toast.-error')).toHaveLength(1);
    });
  });

  it('reports the operator a row was switched to', async () => {
    const { container, onFiltersChange } = await mountContainer({
      query: queryOf([{ id: 'status', values: ['1'] }]),
      queryProps: { f: [{ n: 'status', o: 'o', v: ['1'] }] },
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
      row: instanceSchemaOf({ valuesFor: IS_OPERATOR }),
      schema: schemaOf([{ id: 'author', name: 'Author', operator: IS_OPERATOR }]),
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
