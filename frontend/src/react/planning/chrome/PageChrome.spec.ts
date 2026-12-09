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

// The page shell as the recorded Rails specs and their page objects meet it: the container and its
// partition modifier, the toolbar in the order the Angular template renders it, the filter area that
// starts closed, and a content column that carries the view. The right-hand column of the split view is
// Rails', so the shell must not render one.
//
// The shell is mounted inside the providers its composed controls need — the page context, the query
// client and the toast — because it composes them rather than replacing them. It reads no page context
// itself: every spec below runs against a document that carries no project, which is the global mode the
// planning pages support.

import {
  act, cleanup, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { createElement } from 'react';
import type { I18n } from 'i18n-js';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { PageChrome } from './PageChrome';
import type { PageChromeProps, ViewPartition } from './PageChrome';
import { ToastProvider } from '../components/Toast';
import { PageContextProvider } from '../context/pageContext';
import { QueryProvider } from '../state/QueryProvider';
import type { HalResourceShape } from '../api/hal';

/** The container the page and its partition modifier are rendered on. */
const CONTAINER_CLASS = 'work-packages-partitioned-query-space--container';
const TOOLBAR_CONTAINER_CLASS = 'toolbar-container -editable';
const FILTER_AREA_CLASS = 'work-packages-partitioned-query-space--filter-area';
const CONTENT_CONTAINER_CLASS = 'work-packages-partitioned-page--content-container';
const CONTENT_COLUMN_CLASS = 'work-packages-partitioned-page--content-left';
const BREADCRUMB_CLASS = 'op-breadcrumbs';

/** The ids and selectors the feature specs reach the controls by. */
const FORM_CONTENT_ID = 'query_form_content';
const FILTER_BUTTON_ID = 'work-packages-filter-toggle-button';
const ZEN_BUTTON_ID = 'work-packages-zen-mode-toggle-button';
const SETTINGS_BUTTON_ID = 'work-packages-settings-button';
const PROJECT_INCLUDE_SELECTOR = '[data-test-selector="project-include-button"]';

/** The title field's name, which is how the page objects fill it in and how this spec renames the view. */
const TITLE_INPUT_NAME = 'editable-toolbar-title';
const SAVE_BUTTON_SELECTOR = '.editable-toolbar-title--save';

/** The value the loading indicator of the content column watches. */
const INDICATOR_NAME = 'table';

/** The node the caller passes as the view, which the shell has to place in its content column. */
const SLOT_ID = 'slot';

/** The notices a save reports, as the keys this spec's translator echoes. */
const CREATE_NOTICE_KEY = 'js.notice_successful_create';
const UPDATE_NOTICE_KEY = 'js.notice_successful_update';
/** The label of the project include's Apply action, which is how the spec presses it. */
const APPLY_KEY = 'js.include_projects.apply';

const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';
/** A synthetic token: a spec never carries a real one, and only a string has to be there. */
const CSRF_TOKEN = 'test-csrf-token';

const QUERY_FORM_URL = '/api/v3/queries/form';
const QUERY_CREATE_URL = '/api/v3/queries';
const QUERY_UPDATE_URL = '/api/v3/queries/7';

/** A stored query: its name, the project it filters by and the form a save projects onto it. */
const SAVED_QUERY = {
  id: '7',
  name: 'My calendar',
  includeSubprojects: true,
  _links: { update: { href: QUERY_FORM_URL, method: 'post' } },
  _embedded: {
    filters: [
      {
        values: [{ href: '/api/v3/projects/1' }, { href: '/api/v3/projects/2' }],
        _links: { filter: { href: '/api/v3/queries/filters/project' } },
      },
      { values: ['t'], _links: { filter: { href: '/api/v3/queries/filters/status' } } },
    ],
  },
} as HalResourceShape;

/** A stored query holding no filter at all, which the panel opens without a row to read a schema for. */
const BARE_QUERY = { id: '7', name: 'My calendar' } as HalResourceShape;

/**
 * A stored query carrying two applied filters and no schema link of its own, so the panel renders a row
 * per filter and reads nothing: the planner hides one of these because it models assignees as lanes.
 */
const LANE_QUERY = {
  id: '7',
  name: 'My planner',
  _embedded: {
    filters: [
      { values: ['t'], _links: { filter: { href: '/api/v3/queries/filters/status' } } },
      { values: ['1'], _links: { filter: { href: '/api/v3/queries/filters/assignee' } } },
    ],
  },
} as HalResourceShape;

/** The query a planning page shows before it has been saved: no identifier, so only a name can save it. */
const UNSAVED_QUERY = { name: '' } as HalResourceShape;

const tMock = vi.fn();

/** Echoes a key back, so an assertion names the key that was read and still tells labels apart. */
function translationOf(key:string):string {
  return `i18n:${key}`;
}

function stubI18n():void {
  const stub:Partial<I18n> = { t: tMock, locale: 'en' };
  vi.stubGlobal('I18n', stub);
}

/** One request the chrome issued, with the body it carried. */
interface CapturedRequest {
  url:string;
  method:string;
  body:unknown;
}

let requests:CapturedRequest[] = [];

/** A HAL document, as API v3 answers a successful call. */
function jsonResponse(status:number, body:unknown):Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/hal+json' },
  });
}

/**
 * Answers the query form and the one write a save may issue, and rejects any other address instead of
 * letting it pass quietly: the chrome's endpoint set is closed.
 */
function stubSaveRequests(
  form:unknown,
  write:{ url:string; method:string; body:unknown },
):void {
  requests = [];
  const fetchMock = vi.fn((input:string, init?:RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body:unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;

    requests.push({ url, method, body });

    if (url.startsWith(QUERY_FORM_URL) && method === 'POST') {
      return Promise.resolve(jsonResponse(200, form));
    }

    if (url === write.url && method === write.method.toUpperCase()) {
      return Promise.resolve(jsonResponse(200, write.body));
    }

    return Promise.reject(new Error(`the chrome requested an address outside its endpoints: ${method} ${url}`));
  });

  vi.stubGlobal('fetch', fetchMock);
}

function queryForm(links:Record<string, unknown>, name:string):unknown {
  return {
    _embedded: { payload: { name, public: false } },
    _links: links,
  };
}

function mountChrome(overrides:Partial<PageChromeProps> = {}):HTMLElement {
  const props:PageChromeProps = {
    title: 'Unnamed calendar',
    titleEditable: false,
    breadcrumbItems: [{ href: '/projects/demo', text: 'Demo' }, 'Calendar'],
    canUpdateQuery: true,
    onFiltersChange: vi.fn(),
    ...overrides,
  };

  const { container } = render(createElement(
    PageContextProvider,
    null,
    createElement(
      QueryProvider,
      null,
      createElement(
        ToastProvider,
        null,
        createElement(PageChrome, props, createElement('div', { id: SLOT_ID }, 'the view')),
      ),
    ),
  ));

  return container;
}

/** The shell's root element, or a failure naming what the shell failed to render. */
function rootOf(container:HTMLElement):HTMLElement {
  const root = container.firstElementChild;

  if (!(root instanceof HTMLElement)) {
    throw new Error('the chrome rendered no root element');
  }

  return root;
}

function toolbarItemsOf(container:HTMLElement):HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('li.toolbar-item')];
}

function titleFieldOf(container:HTMLElement):HTMLInputElement {
  const field = container.querySelector<HTMLInputElement>(`[name="${TITLE_INPUT_NAME}"]`);

  if (field === null) {
    throw new Error('the chrome rendered no editable title field');
  }

  return field;
}

/**
 * The form content of the filter panel, looked up the way the Rails filter page object does: through
 * the panel it lives in, so a form content rendered anywhere else would not satisfy the lookup.
 */
function formContentOf(container:HTMLElement):HTMLElement | null {
  return container.querySelector<HTMLElement>(
    `.work-packages--filters-optional-container #${FORM_CONTENT_ID}`,
  );
}

/** Renames the view the way the page objects do: type into the field, then press Enter. */
function renameView(container:HTMLElement, name:string):void {
  const field = titleFieldOf(container);

  fireEvent.change(field, { target: { value: name } });
  fireEvent.keyDown(field, { key: 'Enter' });
}

describe('PageChrome', () => {
  const originalUrl = window.location.href;

  beforeEach(() => {
    tMock.mockReset();
    tMock.mockImplementation((key:string) => translationOf(key));
    stubI18n();

    document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());

    const csrfMeta = document.createElement('meta');

    csrfMeta.name = 'csrf-token';
    csrfMeta.content = CSRF_TOKEN;
    document.head.append(csrfMeta);

    window.history.replaceState(null, '', '/calendars/7');
  });

  afterEach(() => {
    cleanup();
    document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());
    window.history.replaceState(null, '', originalUrl);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders the partitioned container in the split view both planning pages open in', () => {
    const root = rootOf(mountChrome());

    expect(root.className).toBe(`${CONTAINER_CLASS} -split`);
  });

  it.each(['-left-only', '-right-only'] as ViewPartition[])(
    'renders the %s partition it is given instead of the split view',
    (partition) => {
      const root = rootOf(mountChrome({ partition }));

      expect(root.className).toBe(`${CONTAINER_CLASS} ${partition}`);
    },
  );

  it('renders a page that supplies no page context at all, as both planning pages may', () => {
    // The shell reads no page context of its own: the one consumer in its tree is the project include
    // control, which is why every case mounts inside the provider that control requires. What a page
    // may legitimately lack is a project, so this case mounts the shell over a document carrying no
    // `current_project` tag — the global, project-less mode the planning pages support — and asserts
    // the whole chrome stands up.
    expect(document.querySelector('meta[name="current_project"]')).toBeNull();

    const root = rootOf(mountChrome());

    expect(root.querySelector(PROJECT_INCLUDE_SELECTOR)).not.toBeNull();
    expect(root.querySelector(`#${FILTER_BUTTON_ID}`)).not.toBeNull();
    expect(root.querySelector(`.${CONTENT_CONTAINER_CLASS}`)).not.toBeNull();
  });

  it('renders the breadcrumb, the toolbar, the filter area and the content column in that order', () => {
    const root = rootOf(mountChrome());

    expect([...root.children].map((child) => child.className)).toEqual([
      BREADCRUMB_CLASS,
      TOOLBAR_CONTAINER_CLASS,
      FILTER_AREA_CLASS,
      CONTENT_CONTAINER_CLASS,
    ]);

    const toolbar = root.querySelector('.toolbar-container > .toolbar');

    expect([...(toolbar?.children ?? [])].map((child) => child.tagName)).toEqual(['H2', 'UL']);
    expect(toolbar?.querySelector('h2')?.className).toBe('toolbar-title--container');
    expect(toolbar?.querySelector('ul')?.className).toBe('toolbar-items hide-when-print');
  });

  it('renders the breadcrumb items it is given in order, the page the user is on last', () => {
    const container = mountChrome({ breadcrumbItems: ['Projects', 'Demo project', 'Calendar'] });
    const crumbs = [...container.querySelectorAll<HTMLElement>('li.op-breadcrumbs--item')];

    expect(crumbs.map((crumb) => crumb.textContent)).toEqual(['Projects', 'Demo project', 'Calendar']);
    // The last crumb names the page the user is on instead of leading back to it.
    expect(crumbs[crumbs.length - 1].querySelector('a.op-breadcrumbs--current')?.getAttribute('aria-current'))
      .toBe('page');
    expect(container.querySelectorAll('li.op-breadcrumbs--item a.op-breadcrumbs--current')).toHaveLength(1);
  });

  it('adds the caller\'s extra classes to the toolbar item list', () => {
    const root = rootOf(mountChrome({ toolbarItemsClass: 'hide-when-print-x' }));

    expect(root.querySelector('ul')?.className).toBe('toolbar-items hide-when-print hide-when-print-x');
  });

  it('renders the toolbar controls in the order the Angular template renders them', () => {
    const items = toolbarItemsOf(mountChrome());

    expect(items).toHaveLength(4);
    expect(items[0].querySelector(PROJECT_INCLUDE_SELECTOR)).not.toBeNull();
    expect(items[1].querySelector(`#${FILTER_BUTTON_ID}`)).not.toBeNull();
    expect(items[2].querySelector(`#${ZEN_BUTTON_ID}`)).not.toBeNull();
    // The settings button is the one item the tablet layout hides, as it is in the template.
    expect(items[3].className).toBe('toolbar-item hidden-for-tablet');
    expect(items[3].querySelector(`#${SETTINGS_BUTTON_ID}`)).not.toBeNull();
  });

  it('renders no settings item at all without the query update permission', () => {
    const container = mountChrome({ canUpdateQuery: false });
    const items = toolbarItemsOf(container);

    expect(items).toHaveLength(3);
    expect(container.querySelector(`#${SETTINGS_BUTTON_ID}`)).toBeNull();
  });

  it('lets the content column carry the view and renders no right-hand column', () => {
    const root = rootOf(mountChrome());
    const column = root.querySelector(`.${CONTENT_CONTAINER_CLASS} > div`);

    expect(column?.className).toBe(`${CONTENT_COLUMN_CLASS} loading-indicator--location`);
    expect(column?.getAttribute('data-indicator-name')).toBe(INDICATOR_NAME);
    // The view the caller passes is rendered inside the content column, and only there.
    expect(column?.querySelector(`#${SLOT_ID}`)?.textContent).toBe('the view');
    expect(root.querySelectorAll(`#${SLOT_ID}`)).toHaveLength(1);
    // Rails renders the split view's right column through `content_for :content_body_right`, outside
    // the element, so the shell must leave the partition's right-hand side to Rails and render none.
    expect(root.querySelector('.work-packages-partitioned-page--content-right')).toBeNull();
    expect(root.querySelector('#content-bodyRight')).toBeNull();
    expect(root.querySelector(`.${CONTENT_CONTAINER_CLASS}`)?.children).toHaveLength(1);
  });

  it('wraps the filter panel in the filter area the page positions it in', () => {
    const root = rootOf(mountChrome({ query: BARE_QUERY }));
    const areas = root.querySelectorAll<HTMLElement>(`.${FILTER_AREA_CLASS}`);

    expect(areas).toHaveLength(1);
    // The panel is the element the filter page object opens and closes, so it has to be the area's child.
    expect(areas[0].querySelectorAll(':scope > .work-packages--filters-optional-container')).toHaveLength(1);
    expect(areas[0].parentElement).toBe(root);
  });

  it('keeps the filter panel closed until the filter button is pressed, and closes it again', () => {
    const container = mountChrome({ query: BARE_QUERY });
    const button = container.querySelector<HTMLButtonElement>(`#${FILTER_BUTTON_ID}`)!;

    // The page object asserts that the form content is gone rather than hidden.
    expect(formContentOf(container)).toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(button);

    expect(formContentOf(container)).not.toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.className).toBe('button -active');

    fireEvent.click(button);

    expect(formContentOf(container)).toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });

  it('removes from the filter panel exactly the filters the view names as hidden', () => {
    const shown = mountChrome({ query: LANE_QUERY });

    fireEvent.click(shown.querySelector<HTMLButtonElement>(`#${FILTER_BUTTON_ID}`)!);

    expect(shown.querySelector('#filter_status')).not.toBeNull();
    expect(shown.querySelector('#filter_assignee')).not.toBeNull();
    // One row per applied filter: the base list of the panel removes neither of the two.
    expect(shown.querySelectorAll('li.op-query-filter')).toHaveLength(2);

    cleanup();

    const hidden = mountChrome({ query: LANE_QUERY, hiddenFilters: ['assignee'] });

    fireEvent.click(hidden.querySelector<HTMLButtonElement>(`#${FILTER_BUTTON_ID}`)!);

    // The list the view passes reaches the panel, which drops that one row and keeps the other.
    expect(hidden.querySelector('#filter_status')).not.toBeNull();
    expect(hidden.querySelector('#filter_assignee')).toBeNull();
    expect(hidden.querySelectorAll('li.op-query-filter')).toHaveLength(1);
  });

  const countCases:[string, Partial<PageChromeProps>, string][] = [
    ['the filters the query applies', { query: SAVED_QUERY }, '2'],
    ['the filters the query applies, less the ones the view never offers', { query: SAVED_QUERY, hiddenFilters: ['project'] }, '1'],
    [
      'the filters the view applies, less the date window and the search field the chrome owns',
      {
        query: SAVED_QUERY,
        queryProps: {
          f: [
            { n: 'status', o: '=', v: ['1'] },
            { n: 'datesInterval', o: '<>d', v: ['2026-01-01', '2026-01-31'] },
            { n: 'search', o: '**', v: ['bug'] },
          ],
        },
      },
      '1',
    ],
  ];

  it.each(countCases)('counts %s', (_description, props, expected) => {
    const container = mountChrome(props);

    expect(container.querySelector(`#${FILTER_BUTTON_ID} .badge`)?.textContent).toBe(expected);
  });

  it('titles the page with the stored query, falling back to the string the caller supplied', () => {
    const stored = mountChrome({ query: SAVED_QUERY });

    expect(stored.querySelector('.editable-toolbar-title--fixed')?.textContent).toBe('My calendar');

    cleanup();

    const unsaved = mountChrome({ query: UNSAVED_QUERY });

    expect(unsaved.querySelector('.editable-toolbar-title--fixed')?.textContent).toBe('Unnamed calendar');
  });

  it('renders the title as an editable field holding the caller\'s string when the view may be renamed', () => {
    const container = mountChrome({ title: 'Team calendar', titleEditable: true });
    const field = titleFieldOf(container);

    expect(field.classList.contains('editable-toolbar-title--input')).toBe(true);
    expect(field.value).toBe('Team calendar');
    // The field is the toolbar title's own, inside the heading the Angular template wraps it in.
    expect(container.querySelector('h2.toolbar-title--container > .editable-toolbar-title--container'))
      .not.toBeNull();
    expect(container.querySelector('.editable-toolbar-title--fixed')).toBeNull();
  });

  it('derives the save affordance from the URL rather than from a flag of its own', () => {
    const container = mountChrome({ query: SAVED_QUERY, titleEditable: true });

    expect(container.querySelector(SAVE_BUTTON_SELECTOR)).toBeNull();
    expect(titleFieldOf(container).className).not.toContain('-changed');

    window.history.replaceState(null, '', '/calendars/7?query_props=%7B%22f%22%3A%5B%5D%7D');

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(container.querySelector(SAVE_BUTTON_SELECTOR)).not.toBeNull();
    expect(titleFieldOf(container).className).toContain('-changed');
  });

  it('creates the query under the typed name and reports the document the API answered with', async () => {
    const onQuerySaved = vi.fn();
    const created = { id: '9', name: 'My calendar' };

    stubSaveRequests(
      queryForm({ create_new: { href: QUERY_CREATE_URL, method: 'post' } }, 'My calendar'),
      { url: QUERY_CREATE_URL, method: 'POST', body: created },
    );

    const container = mountChrome({ query: UNSAVED_QUERY, titleEditable: true, onQuerySaved });

    renameView(container, 'My calendar');

    await waitFor(() => expect(onQuerySaved).toHaveBeenCalledWith(created));

    // The form is asked first, carrying the name; the write then creates the query under it.
    expect(requests.map((request) => `${request.method} ${request.url}`)).toEqual([
      'POST /api/v3/queries/form',
      `POST ${QUERY_CREATE_URL}`,
    ]);
    expect(requests[0].body).toMatchObject({ name: 'My calendar' });
    expect(requests[1].body).toMatchObject({ name: 'My calendar', public: false });
    expect(document.body.textContent).toContain(translationOf(CREATE_NOTICE_KEY));
  });

  it('renames the stored query by writing the name it was given, and reports the update', async () => {
    const onQuerySaved = vi.fn();
    const renamed = { id: '7', name: 'My calendar (renamed)' };

    stubSaveRequests(
      queryForm({ commit: { href: QUERY_UPDATE_URL, method: 'patch' } }, renamed.name),
      { url: QUERY_UPDATE_URL, method: 'PATCH', body: renamed },
    );

    const container = mountChrome({ query: SAVED_QUERY, titleEditable: true, onQuerySaved });

    renameView(container, renamed.name);

    await waitFor(() => expect(onQuerySaved).toHaveBeenCalledWith(renamed));

    expect(requests.map((request) => `${request.method} ${request.url}`)).toEqual([
      'POST /api/v3/queries/form',
      `PATCH ${QUERY_UPDATE_URL}`,
    ]);
    // The name travels on the document the view holds, which is what keeps the write an update.
    expect(requests[0].body).toMatchObject({ name: renamed.name });
    expect(requests[1].body).toMatchObject({ name: renamed.name });
    expect(document.body.textContent).toContain(translationOf(UPDATE_NOTICE_KEY));
  });

  it('reports the API\'s own message when a save is refused, and keeps the toolbar usable', async () => {
    const onQuerySaved = vi.fn();

    requests = [];
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(jsonResponse(422, { message: 'Name is invalid.' }))));

    const container = mountChrome({ query: UNSAVED_QUERY, titleEditable: true, onQuerySaved });

    renameView(container, 'My calendar');

    await waitFor(() => expect(document.body.textContent).toContain('Name is invalid.'));

    expect(onQuerySaved).not.toHaveBeenCalled();
    await waitFor(() => expect(titleFieldOf(container).disabled).toBe(false));
    expect(container.querySelector(`#${FILTER_BUTTON_ID}`)).not.toBeNull();
  });

  it('issues no request of its own while it mounts', () => {
    const fetchMock = vi.fn(() => Promise.resolve(jsonResponse(200, {})));

    vi.stubGlobal('fetch', fetchMock);

    // The richest mount: a stored query, the settings of the view and every control that can reach the
    // API. None of them reads anything until the user acts, so nothing may be requested here — the
    // shell composes controls and owns no request of its own.
    mountChrome({
      query: SAVED_QUERY,
      queryProps: { f: [{ n: 'status', o: '=', v: ['1'] }] },
    });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports a project include selection as the settings the view should apply', async () => {
    const onFiltersChange = vi.fn();

    // The control loads its project list while the dropdown is open, and Apply waits for that list.
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(jsonResponse(200, {
      _type: 'Collection',
      _embedded: {
        elements: [
          {
            id: 1, name: 'Project one', identifier: 'p1', _links: { self: { href: '/api/v3/projects/1' }, ancestors: [] },
          },
          {
            id: 2, name: 'Project two', identifier: 'p2', _links: { self: { href: '/api/v3/projects/2' }, ancestors: [] },
          },
        ],
      },
    }))));

    const container = mountChrome({ query: SAVED_QUERY, onFiltersChange });

    const trigger = container.querySelector<HTMLButtonElement>(PROJECT_INCLUDE_SELECTOR)!;

    fireEvent.click(trigger);

    const apply = await screen.findByRole<HTMLButtonElement>('button', { name: translationOf(APPLY_KEY) });

    await waitFor(() => expect(apply.disabled).toBe(false));
    fireEvent.click(apply);

    expect(onFiltersChange).toHaveBeenCalledWith({
      is: true,
      f: [{ n: 'project', o: '=', v: ['1', '2'] }],
    });
  });
});
