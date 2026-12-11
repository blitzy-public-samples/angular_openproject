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
import { PageChrome, sectionKeyOf } from './PageChrome';
import type { PageChromeProps, ViewPartition } from './PageChrome';
import { ToastProvider } from '../components/Toast';
import { PageContextProvider } from '../context/pageContext';
import type { QueryProps } from '../query/useQueryProps';
import type { UrlState } from '../query/useUrlState';
import { QueryProvider } from '../state/QueryProvider';
import type { HalResourceShape } from '../api/hal';
import { API_V3_BASE } from '../api/endpoints';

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
/**
 * The locale keys the breadcrumb names the side menu's section by. They are the replaced page's own
 * keys: this work reads them and adds none.
 */
const DEFAULT_SECTION_KEY = 'js.label_default_queries';
const STARRED_SECTION_KEY = 'js.label_starred_queries';
const GLOBAL_SECTION_KEY = 'js.label_global_queries';
const CUSTOM_SECTION_KEY = 'js.label_custom_queries';
/** The label of the project include's Apply action, which is how the spec presses it. */
const APPLY_KEY = 'js.include_projects.apply';

const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';
/** A synthetic token: a spec never carries a real one, and only a string has to be there. */
const CSRF_TOKEN = 'test-csrf-token';

/**
 * The document title Rails renders, and the parts the layout joins it from: the view's own name first, then the
 * project, then the application. The layout writes that whole title into `meta[name="app_title"]`, and the chrome
 * names the view with every part of it behind the first — the tail it keeps — rather than with the application's
 * name alone.
 */
const APP_TITLE = 'OpenProject';
const TITLE_PARTS_SEPARATOR = ' | ';
const APP_TITLE_META_SELECTOR = 'meta[name="app_title"]';

/**
 * The Turbo frame Rails renders the split view into, and the event Turbo dispatches on a frame element once a
 * navigation's response has rendered there. Both are the page's own hooks, so this spec names them as it names
 * the classes it asserts on rather than reaching into the chrome's module for them.
 */
const SPLIT_VIEW_FRAME_ID = 'content-bodyRight';
const SPLIT_VIEW_FRAME_LOAD_EVENT = 'turbo:frame-load';

/** The work package subject a split pane puts in the first part of the title while it is open. */
const WORK_PACKAGE_TITLE = 'Milestone: Start of project (#1)';

const QUERY_FORM_URL = '/api/v3/queries/form';
const QUERY_CREATE_URL = '/api/v3/queries';
const QUERY_UPDATE_URL = '/api/v3/queries/7';
/** The record that files a query under the team planner's list of views. */
const TEAM_PLANNER_VIEWS_URL = '/api/v3/views/team_planner';

/**
 * A stored query: its name, the filters it applies and the form a save projects onto it.
 *
 * The filters are a top-level array of the document, as `QueryRepresenter#filters` renders them, and the
 * project filter publishes its values as links because it is a filter on records. Every applied filter
 * carries the operator link the filter instance representer publishes for it, which is the shape the
 * chrome converts to settings when the page's URL carries none of its own.
 */
const SAVED_QUERY = {
  id: '7',
  name: 'My calendar',
  includeSubprojects: true,
  filters: [
    {
      _links: {
        filter: { href: '/api/v3/queries/filters/project' },
        operator: { href: '/api/v3/queries/operators/%3D' },
        values: [{ href: '/api/v3/projects/1' }, { href: '/api/v3/projects/2' }],
      },
    },
    {
      values: [],
      _links: {
        filter: { href: '/api/v3/queries/filters/status' },
        operator: { href: '/api/v3/queries/operators/o' },
      },
    },
  ],
  _links: { update: { href: QUERY_FORM_URL, method: 'post' } },
} as HalResourceShape;

/** A stored query holding no filter at all, which the panel opens without a row to read a schema for. */
const BARE_QUERY = { id: '7', name: 'My calendar' } as HalResourceShape;

/** The same stored query, favourited: the side menu files it under the starred section. */
const STARRED_QUERY = { ...SAVED_QUERY, starred: true } as HalResourceShape;

/** The same stored query, shared: the side menu files it under the global section. */
const PUBLIC_QUERY = { ...SAVED_QUERY, public: true } as HalResourceShape;

/**
 * A stored query carrying two applied filters, so the panel renders a row per filter: the planner hides
 * one of these because it models assignees as lanes.
 */
const LANE_QUERY = {
  id: '7',
  name: 'My planner',
  filters: [
    { values: ['t'], _links: { filter: { href: '/api/v3/queries/filters/status' } } },
    { values: ['1'], _links: { filter: { href: '/api/v3/queries/filters/assignee' } } },
  ],
} as HalResourceShape;

/**
 * The query a calendar page opens with: the project it is scoped to, which that view hides, and the
 * status filter a query starts with. Every filter publishes the operator link the panel rebuilds a
 * payload entry from, which is what the API answers with.
 */
const CALENDAR_QUERY = {
  id: '7',
  name: 'My calendar',
  filters: [
    {
      _links: {
        filter: { href: '/api/v3/queries/filters/project' },
        operator: { href: '/api/v3/queries/operators/%3D' },
        values: [{ href: '/api/v3/projects/1' }],
      },
    },
    {
      values: [],
      _links: {
        filter: { href: '/api/v3/queries/filters/status' },
        operator: { href: '/api/v3/queries/operators/o' },
      },
    },
  ],
  _links: { update: { href: QUERY_FORM_URL, method: 'post' } },
} as HalResourceShape;

/** The operator a filter added from the add-filter row starts on, published percent-encoded as `=`. */
const IS_OPERATOR = '/api/v3/queries/operators/%3D';
/** The operator the status filter of a query starts with, which needs no value at all. */
const STATUS_OPERATOR = '/api/v3/queries/operators/o';

/** The filters the calendar view hides: the project its page is already scoped to. */
const CALENDAR_HIDDEN_FILTERS = ['project'];

/**
 * The schema a query form publishes for one filter: the filter's own link, the operators it allows and
 * the values each of those takes. It is the shape `POST /api/v3/queries/form` embeds under
 * `_embedded.schema._embedded.filtersSchemas._embedded.elements`.
 *
 * The API publishes a `values` schema only for the operators that demand a value, which is how the panel
 * tells an operator that needs one from an operator that takes none.
 */
function publishedFilterSchema(id:string, name:string, operators:string[], valued:string[]) {
  return {
    filter: {
      _links: { allowedValues: [{ href: `/api/v3/queries/filters/${id}`, title: name }] },
    },
    operator: {
      _links: { allowedValues: operators.map((href) => ({ href, title: href === IS_OPERATOR ? 'is' : 'open' })) },
    },
    _dependencies: [{
      dependencies: Object.fromEntries(valued.map((href) => [href, {
        values: {
          type: '[1]Type',
          _links: { allowedValues: [{ href: '/api/v3/types/1', title: 'Bug' }] },
        },
      }])),
    }],
  };
}

/** The query form publishing the two filters the calendar query carries and the one the case adds. */
const CALENDAR_FILTER_FORM = {
  _embedded: {
    schema: {
      _embedded: {
        filtersSchemas: {
          _embedded: {
            elements: [
              publishedFilterSchema('project', 'Project', [IS_OPERATOR], [IS_OPERATOR]),
              publishedFilterSchema('status', 'Status', [STATUS_OPERATOR, IS_OPERATOR], [IS_OPERATOR]),
              publishedFilterSchema('type', 'Type', [IS_OPERATOR], [IS_OPERATOR]),
            ],
          },
        },
      },
    },
  },
};

/** Answers the query form with the filter schemas of the calendar's own query, and nothing else. */
function stubCalendarFilterSchemas():void {
  vi.stubGlobal('fetch', vi.fn((input:string, init?:RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();

    if (url === QUERY_FORM_URL && method === 'POST') {
      return Promise.resolve(jsonResponse(200, CALENDAR_FILTER_FORM));
    }

    return Promise.reject(new Error(`the chrome requested an address outside its endpoints: ${method} ${url}`));
  }));
}

/**
 * Answers the two addresses the chrome reads while the project include is used — the query form the
 * filter panel loads its schemas from, and the project collection the control lists — and rejects every
 * other address, so a request outside the endpoint inventory fails the case instead of being answered.
 */
function stubProjectsAndSchemas(elements:unknown[]):void {
  vi.stubGlobal('fetch', vi.fn((input:string, init?:RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();

    if (url === QUERY_FORM_URL && method === 'POST') {
      return Promise.resolve(jsonResponse(200, CALENDAR_FILTER_FORM));
    }

    if (url.startsWith(`${API_V3_BASE}/projects`)) {
      return Promise.resolve(jsonResponse(200, { _type: 'Collection', _embedded: { elements } }));
    }

    return Promise.reject(new Error(`the chrome requested an address outside its endpoints: ${method} ${url}`));
  }));
}

/** The text the filter button's badge shows. */
function badgeTextOf(container:HTMLElement):string|undefined {
  return container.querySelector(`#${FILTER_BUTTON_ID} .badge`)?.textContent ?? undefined;
}

/** The filters an edit of the panel reported, which is the part of the settings every panel edit touches. */
function reportedFilters(onFiltersChange:ReturnType<typeof vi.fn>, call = 0):unknown {
  const [next] = onFiltersChange.mock.calls[call] as [QueryProps];

  return next.f;
}

/** The filters the add-filter row offers, as the element it hosts is fed them. */
function offeredFiltersOf(container:HTMLElement):{ id:string; name:string }[] {
  const element = container.querySelector('.advanced-filters--add-filter-value opce-autocompleter');

  return JSON.parse(element?.getAttribute('data-items') ?? '[]') as { id:string; name:string }[];
}

/** Reports a selection of the add-filter list, the way the hosted ng-select reports one. */
async function selectFilterToAdd(container:HTMLElement, id:string):Promise<void> {
  const element = container.querySelector('.advanced-filters--add-filter-value opce-autocompleter');

  if (element === null) {
    throw new Error('the filter panel rendered no add-filter element');
  }

  // The panel attaches its listener to the element in an effect, which runs one render after the row
  // mounts, so the selection is reported after that turn rather than in the render that inserted it.
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  act(() => {
    element.dispatchEvent(new CustomEvent('change', { detail: { id } }));
  });
}

/** Reports the values of a row, the way the hosted ng-select of that row reports them. */
function selectFilterValues(container:HTMLElement, id:string, values:{ id:string }[]):void {
  const element = container.querySelector(`#filter_${id} opce-autocompleter`);

  if (element === null) {
    throw new Error(`the filter panel rendered no value editor for ${id}`);
  }

  act(() => {
    element.dispatchEvent(new CustomEvent('change', { detail: values }));
  });
}

/**
 * The query a planning page shows before it has been saved: no identifier, so only a name can save it.
 */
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

    // A creation files the query under the module's list of views, which is what makes the list offer it.
    if (url === TEAM_PLANNER_VIEWS_URL && method === 'POST') {
      return Promise.resolve(jsonResponse(201, { id: '1' }));
    }

    return Promise.reject(new Error(`the chrome requested an address outside its endpoints: ${method} ${url}`));
  });

  vi.stubGlobal('fetch', fetchMock);
}

/**
 * The requests a save issued.
 *
 * A mount also reads the query form once for the filter schemas the panel offers, so a save case looks
 * past that first read instead of counting it among the requests it asserts on.
 */
function saveRequests():CapturedRequest[] {
  return requests.slice(1);
}

/**
 * Answers the query form the filter panel reads the schemas of the filters it offers from, and rejects
 * every other address: a case that drives the save path or the project list stubs its own fetch.
 */
function stubFilterSchemas():void {
  vi.stubGlobal('fetch', vi.fn((input:string, init?:RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();

    if (url === QUERY_FORM_URL && method === 'POST') {
      return Promise.resolve(jsonResponse(200, {
        _embedded: { schema: { _embedded: { filtersSchemas: { _embedded: { elements: [] } } } } },
      }));
    }

    return Promise.reject(new Error(`the chrome requested an address outside its endpoints: ${method} ${url}`));
  }));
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

/** The frames a case appended to the page, so each of them can be taken out of the document again. */
const addedFrames:HTMLElement[] = [];

/**
 * A `turbo-frame` in the document, under the id the case gives it, holding the children the case passes.
 *
 * It is appended to the document because that is where the frame's load has to travel for the chrome's listener
 * to hear it, and because Rails renders the pane beside the mounted view rather than inside it.
 */
function frameInDocument(id:string, children:HTMLElement[] = []):HTMLElement {
  const frame = document.createElement('turbo-frame');

  frame.id = id;
  children.forEach((child) => { frame.append(child); });
  document.body.appendChild(frame);
  addedFrames.push(frame);

  return frame;
}

/** The frame load Turbo dispatches on a frame element once its navigation has rendered, bubbling and composed. */
function loadFrame(target:EventTarget):void {
  target.dispatchEvent(new CustomEvent(SPLIT_VIEW_FRAME_LOAD_EVENT, { bubbles: true, composed: true }));
}

describe('PageChrome', () => {
  const originalUrl = window.location.href;
  // The chrome writes the document title, so the title the page came with is put back after every case.
  const originalDocumentTitle = document.title;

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

    // The filter panel reads the schemas of the filters it offers from the query's form, as the page it
    // replaces does, so every mount answers that one read. A case that stubs its own fetch replaces it.
    stubFilterSchemas();
  });

  afterEach(() => {
    cleanup();
    // The side menu two cases append to the page is swept here rather than in their own bodies, so a case
    // that fails before it reaches its removal cannot leak the node into the cases that follow.
    document.getElementById('team_planner_sidemenu')?.remove();
    // The split panes the title cases render beside the chrome are swept here for the same reason.
    addedFrames.splice(0).forEach((frame) => { frame.remove(); });
    document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());
    // Both belong to the shared page: the chrome writes the title, and a tag a case wrote would answer for
    // every case after it and for the next spec file.
    document.querySelectorAll(APP_TITLE_META_SELECTOR).forEach((meta) => meta.remove());
    document.title = originalDocumentTitle;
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

    // The current crumb carries the section the page belongs to in front of its title, which the cases
    // below read; the crumb's own label is the `<b>` the strip wraps it in.
    expect(crumbs.map((crumb) => crumb.querySelector('b')?.textContent ?? crumb.textContent))
      .toEqual(['Projects', 'Demo project', 'Calendar']);
    // The last crumb names the page the user is on instead of leading back to it.
    expect(crumbs[crumbs.length - 1].querySelector('a.op-breadcrumbs--current')?.getAttribute('aria-current'))
      .toBe('page');
    expect(container.querySelectorAll('li.op-breadcrumbs--item a.op-breadcrumbs--current')).toHaveLength(1);
  });

  const sectionCases:[string, Pick<UrlState, 'queryId'>, HalResourceShape|undefined, string][] = [
    // The mapping is the replaced pages' `currentMenuSectionHeader()`
    // (`frontend/src/app/features/work-packages/routing/partitioned-query-space-page/partitioned-query-space-page.component.ts:177-181`).
    ['a page whose address names no query', { queryId: undefined }, undefined, DEFAULT_SECTION_KEY],
    ['a query whose document has not loaded yet', { queryId: '7' }, undefined, DEFAULT_SECTION_KEY],
    ['a query the user favourited', { queryId: '7' }, STARRED_QUERY, STARRED_SECTION_KEY],
    ['a query its owner shared', { queryId: '7' }, PUBLIC_QUERY, GLOBAL_SECTION_KEY],
    ['a query of the user\'s own', { queryId: '7' }, SAVED_QUERY, CUSTOM_SECTION_KEY],
  ];

  it.each(sectionCases)('files %s under the section the replaced page named', (_description, address, query, expected) => {
    expect(sectionKeyOf(address, query)).toBe(expected);
  });

  const sectionRenderCases:[string, string, HalResourceShape|undefined, string][] = [
    ['a stored calendar the user owns', '/calendars/7', SAVED_QUERY, CUSTOM_SECTION_KEY],
    ['a stored calendar its owner shared', '/calendars/7', PUBLIC_QUERY, GLOBAL_SECTION_KEY],
    ['the default calendar of a page whose address names none', '/calendars', undefined, DEFAULT_SECTION_KEY],
  ];

  it.each(sectionRenderCases)(
    'names the section of %s in front of the page the user is on',
    (_description, path, query, key) => {
      window.history.replaceState(null, '', path);

      const container = mountChrome({ query });
      const current = container.querySelector('a.op-breadcrumbs--current');
      const section = current?.querySelector<HTMLElement>('.op-breadcrumbs--section');

      // One section, inside the crumb of the page the user is on, reading as the prefix the Angular
      // template renders in front of that page's title.
      expect(container.querySelectorAll('.op-breadcrumbs--section')).toHaveLength(1);
      expect(section?.textContent).toBe(`${translationOf(key)}: `);
      expect(current?.querySelector('b')?.textContent).toBe('Calendar');
    },
  );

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
      // `WorkPackageViewFiltersService#currentlyVisibleFilters` builds its invisible set from the
      // service's `hidden` list and then deletes `search` from it
      // (`frontend/src/app/features/work-packages/routing/wp-view-base/view-services/wp-view-filters.service.ts:279-284`),
      // so the quick filter the search row writes is counted and the date window the views decide
      // themselves is not.
      'the applied filters, the search filter counted and the date window left out',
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
      '2',
    ],
    [
      'the filters the settings carry together with the saved query\'s own filter',
      {
        query: CALENDAR_QUERY,
        hiddenFilters: CALENDAR_HIDDEN_FILTERS,
        queryProps: {
          f: [
            { n: 'status', o: 'o', v: [] },
            { n: 'type', o: '=', v: ['1'] },
          ],
        },
      },
      '2',
    ],
  ];

  it.each(countCases)('counts %s', (_description, props, expected) => {
    const container = mountChrome(props);

    expect(container.querySelector(`#${FILTER_BUTTON_ID} .badge`)?.textContent).toBe(expected);
  });

  it('counts a filter the panel holds before the query carries it, as the replaced button counted its own filters', async () => {
    // The page a user opens on a calendar: the query document carries the status filter every query
    // starts with, the URL carries no settings of its own, and the view hides the project filter.
    stubCalendarFilterSchemas();

    const onFiltersChange = vi.fn();
    const container = mountChrome({
      query: CALENDAR_QUERY,
      hiddenFilters: CALENDAR_HIDDEN_FILTERS,
      onFiltersChange,
    });

    expect(badgeTextOf(container)).toBe('1');

    fireEvent.click(container.querySelector<HTMLButtonElement>(`#${FILTER_BUTTON_ID}`)!);

    // The add-filter row offers the filters the query form publishes, and the hosted element reports a
    // selection through the `change` event the panel listens for.
    await waitFor(() => {
      expect(offeredFiltersOf(container).map((filter) => filter.id)).toContain('type');
    });

    await selectFilterToAdd(container, 'type');

    // The row shows at once, and the badge counts it: the filter the user just added is one of the
    // filters the toolbar button stands for, even though it holds no value yet and the API would refuse
    // a query carrying it, so nothing has been written.
    expect(container.querySelector('#filter_type')).not.toBeNull();
    expect(badgeTextOf(container)).toBe('2');
    expect(onFiltersChange).not.toHaveBeenCalled();

    selectFilterValues(container, 'type', [{ id: '1' }]);

    // With its value the panel reports the set, and the badge keeps counting the same two filters: the
    // badge and the panel's rows describe one set, whichever of the two sources the view has reached.
    expect(reportedFilters(onFiltersChange)).toEqual([
      { n: 'project', o: '=', v: ['1'] },
      { n: 'status', o: 'o', v: [] },
      { n: 'type', o: '=', v: ['1'] },
    ]);
    expect(badgeTextOf(container)).toBe('2');

    // The search field writes a filter of its own, and the badge counts it too: the replaced button
    // counted every filter of its service that the view does not hide, and `search` is not one of
    // those (`wp-view-filters.service.ts:279-284` deletes it from the invisible set).
    fireEvent.change(container.querySelector('#filter-by-text-input')!, { target: { value: 'bug' } });

    await waitFor(() => {
      expect(reportedFilters(onFiltersChange, onFiltersChange.mock.calls.length - 1)).toEqual([
        { n: 'project', o: '=', v: ['1'] },
        { n: 'status', o: 'o', v: [] },
        { n: 'type', o: '=', v: ['1'] },
        { n: 'search', o: '**', v: ['bug'] },
      ]);
    }, { timeout: 2000 });

    // Three: the status filter, the type filter the case added and the search filter the field wrote.
    // The project filter stays out of the count -- the view hides it -- and the set the panel holds is
    // the one counted.
    await waitFor(() => expect(badgeTextOf(container)).toBe('3'));
  });

  it('describes the settings the view applies, and reads the save affordance from the URL alone', () => {
    stubCalendarFilterSchemas();

    const appliedQueryProps:QueryProps = {
      f: [
        { n: 'status', o: 'o', v: [] },
        { n: 'type', o: '=', v: ['1'] },
        { n: 'search', o: '**', v: ['bug'] },
      ],
    };
    const container = mountChrome({
      query: CALENDAR_QUERY,
      appliedQueryProps,
      hiddenFilters: CALENDAR_HIDDEN_FILTERS,
      titleEditable: true,
    });

    // Three, from the settings the view applies. The document the path loaded names two filters and the
    // view hides one of them, so this page without them would count one.
    expect(badgeTextOf(container)).toBe('3');

    fireEvent.click(container.querySelector<HTMLButtonElement>(`#${FILTER_BUTTON_ID}`)!);

    // The panel describes the document, whose rows are the filters it was written with: the search
    // term lives in the settings the view applies, and a row for it appears once an edit writes it.
    expect(container.querySelector('#filter_status')).not.toBeNull();

    // The save affordance is derived from the URL alone, and this address carries no `query_props`: the
    // page names a query that is stored exactly as it stands, so nothing is offered to save
    // (AAP §0.14.3).
    expect(container.querySelector(SAVE_BUTTON_SELECTOR)).toBeNull();
    expect(titleFieldOf(container).className).not.toContain('-changed');
  });

  it('seeds the project include with the projects the query\'s project filter names as links', () => {
    // The `project` filter is a filter on records, so the API publishes its values as `_links.values`
    // rather than as a `values` array; the include control counts the hrefs it is handed.
    const container = mountChrome({ query: SAVED_QUERY });

    expect(container.querySelector(`${PROJECT_INCLUDE_SELECTOR} .badge`)?.textContent).toBe('2');
  });

  it('titles the page with the stored query, falling back to the string the caller supplied', () => {
    const stored = mountChrome({ query: SAVED_QUERY });

    expect(stored.querySelector('.editable-toolbar-title--fixed')?.textContent).toBe('My calendar');

    cleanup();

    const unsaved = mountChrome({ query: UNSAVED_QUERY });

    expect(unsaved.querySelector('.editable-toolbar-title--fixed')?.textContent).toBe('Unnamed calendar');
  });

  describe('the document title', () => {
    /**
     * Write the head tag the Rails layout renders. Its content is the whole title the layout rendered for the
     * page — the view's name, the project and the application — and not the application's name alone.
     */
    function writeAppTitle(content:string):HTMLMetaElement {
      const meta = document.createElement('meta');

      meta.name = 'app_title';
      meta.content = content;
      document.head.append(meta);

      return meta;
    }

    /** The title the layout rendered for a calendar page: the view's name, the project and the application. */
    function serverTitle(viewName:string):string {
      return [viewName, 'Demo project', APP_TITLE].join(TITLE_PARTS_SEPARATOR);
    }

    it('replaces the first part of the title the layout wrote and keeps the parts behind it', () => {
      writeAppTitle(serverTitle('Previous calendar'));
      // The title Rails rendered for a calendar page, which the head tag above carries in full.
      document.title = serverTitle('Previous calendar');

      mountChrome({ query: SAVED_QUERY });

      // The view's own name takes the first part, and the project and application parts the layout wrote are
      // kept exactly as they stood.
      expect(document.title).toBe(serverTitle('My calendar'));
    });

    it('writes the same title whatever the page carried before it', () => {
      writeAppTitle(serverTitle('Previous calendar'));
      // A title the layout did not write: the head tag, not the document, is what the write reads.
      document.title = 'Something the layout did not write';

      mountChrome({ query: SAVED_QUERY });

      expect(document.title).toBe(serverTitle('My calendar'));
    });

    it.each([
      { label: 'no head tag at all', content: null },
      { label: 'a head tag with no content', content: '' },
      { label: 'a head tag whose content carries no separator', content: APP_TITLE },
    ])('writes the view\'s title alone for $label', ({ content }) => {
      if (content !== null) {
        writeAppTitle(content);
      }
      document.title = serverTitle('Previous calendar');

      mountChrome({ query: SAVED_QUERY });

      // None of these has a part behind the tag's own first, so there is no project-or-application tail to
      // keep, and a separator with nothing behind it would name a page that is not there.
      expect(document.title).toBe('My calendar');
    });

    it('leaves the server\'s title alone until a query document has arrived', () => {
      writeAppTitle(serverTitle('Server rendered'));
      document.title = serverTitle('Server rendered');

      const container = mountChrome({ query: undefined });

      // A loading page has no name to put there, and the replaced page left the title the server wrote until
      // its query answered. The toolbar still shows the caller's string, so nothing is withheld from the page.
      expect(document.title).toBe(serverTitle('Server rendered'));
      expect(container.querySelector('.editable-toolbar-title--fixed')?.textContent).toBe('Unnamed calendar');

      cleanup();
      mountChrome({ query: SAVED_QUERY });

      // ... and once the document is there, the first part is the query's name.
      expect(document.title).toBe(serverTitle('My calendar'));
    });

    it('follows the unsaved title of a query the server has not stored', () => {
      writeAppTitle(serverTitle('Server rendered'));
      document.title = serverTitle('Server rendered');

      mountChrome({ query: UNSAVED_QUERY });

      expect(document.title).toBe(serverTitle('Unnamed calendar'));
    });

    /**
     * The title Rails rewrites when a work package opens in the split pane beside the page: the work package's
     * own subject takes the first part, and the view's name the server had put there stays behind it.
     */
    function titleWithWorkPackageOpen(titleText:string):string {
      return [WORK_PACKAGE_TITLE, titleText, 'Demo project', APP_TITLE].join(TITLE_PARTS_SEPARATOR);
    }

    it('restores the view\'s own title when the split pane beside the page is closed', () => {
      // The head tag the layout wrote for this page carries the view's own name first, with the project and the
      // application behind it, and it is the title the page loaded with.
      writeAppTitle(serverTitle('My calendar'));
      document.title = serverTitle('My calendar');

      mountChrome({ query: SAVED_QUERY });
      // Opening a work package in the pane Rails renders beside the view names the tab after it without touching
      // the query or the view's title, which are the only things the mount effect watches.
      document.title = titleWithWorkPackageOpen('My calendar');

      loadFrame(frameInDocument(SPLIT_VIEW_FRAME_ID));

      // The pane is empty and the tab names the view again: the work package's subject is replaced by the view's
      // name, and the parts behind it are the layout's own project and application.
      expect(document.title).toBe(serverTitle('My calendar'));
    });

    it('restores the view\'s own title on a second open and close of the split pane', () => {
      writeAppTitle(serverTitle('My calendar'));
      document.title = serverTitle('My calendar');

      mountChrome({ query: SAVED_QUERY });

      // The first open and the close that restores the title.
      document.title = titleWithWorkPackageOpen('My calendar');
      loadFrame(frameInDocument(SPLIT_VIEW_FRAME_ID));

      expect(document.title).toBe(serverTitle('My calendar'));

      // A second open of the same pane writes the work package's subject with no view name anywhere in the
      // title — the shape the first open does not have. The write reads its tail from the layout's head tag
      // rather than from what the pane left behind, so the view is named once and the tail is not repeated.
      document.title = [WORK_PACKAGE_TITLE, 'Demo project', APP_TITLE].join(TITLE_PARTS_SEPARATOR);
      loadFrame(frameInDocument(SPLIT_VIEW_FRAME_ID));

      expect(document.title).toBe('My calendar | Demo project | OpenProject');
    });

    it('leaves the work package naming the tab while the split pane still shows it', () => {
      writeAppTitle(serverTitle('My calendar'));
      document.title = serverTitle('My calendar');

      mountChrome({ query: SAVED_QUERY });

      const openTitle = titleWithWorkPackageOpen('My calendar');

      document.title = openTitle;
      // A pane that rendered a work package holds its elements; the reference page lets it name the tab until
      // the user closes it.
      loadFrame(frameInDocument(SPLIT_VIEW_FRAME_ID, [document.createElement('div')]));

      expect(document.title).toBe(openTitle);
    });

    it('ignores a frame load that names another frame, or no frame at all', () => {
      writeAppTitle(serverTitle('My calendar'));
      document.title = serverTitle('My calendar');

      mountChrome({ query: SAVED_QUERY });

      const openTitle = titleWithWorkPackageOpen('My calendar');

      document.title = openTitle;
      loadFrame(frameInDocument('another-frame'));

      // The module side menu and the calendar's own frames load on the same page, and none of them is the pane.
      expect(document.title).toBe(openTitle);

      // A frame disconnected before its response rendered loses the event's target, and Turbo dispatches on the
      // document element instead; nothing there names the pane that loaded.
      loadFrame(document.documentElement);

      expect(document.title).toBe(openTitle);
    });

    it('removes the frame listener it added, with the very function it added', () => {
      const addSpy = vi.spyOn(document, 'addEventListener');
      const removeSpy = vi.spyOn(document, 'removeEventListener');

      writeAppTitle(serverTitle('My calendar'));
      document.title = serverTitle('My calendar');

      mountChrome({ query: SAVED_QUERY });

      const pane = frameInDocument(SPLIT_VIEW_FRAME_ID);
      const openTitle = titleWithWorkPackageOpen('My calendar');

      document.title = openTitle;
      cleanup();

      const added = addSpy.mock.calls.find(([type]) => type === SPLIT_VIEW_FRAME_LOAD_EVENT);
      const removed = removeSpy.mock.calls.find(([type]) => type === SPLIT_VIEW_FRAME_LOAD_EVENT);

      expect(added).toBeDefined();
      expect(removed?.[1]).toBe(added?.[1]);

      // The listener goes with the component: a pane that closes after the view unmounted writes nothing.
      loadFrame(pane);

      expect(document.title).toBe(openTitle);
    });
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
    const save = saveRequests();

    expect(save.map((request) => `${request.method} ${request.url}`)).toEqual([
      'POST /api/v3/queries/form',
      `POST ${QUERY_CREATE_URL}`,
    ]);
    expect(save[0].body).toMatchObject({ name: 'My calendar' });
    expect(save[1].body).toMatchObject({ name: 'My calendar', public: false });
    expect(document.body.textContent).toContain(translationOf(CREATE_NOTICE_KEY));
  });

  it('files the query it created under the module\'s views and asks the side menu for it', async () => {
    const onQuerySaved = vi.fn();
    const created = { id: '9', name: 'My planner' };
    // A plain element carrying the frame's id, `src` and query parameter: these cases read the address the
    // reload writes, and a real `<turbo-frame>` would start a request of its own for it.
    const frame = document.createElement('div');

    // The list of the module's views is Rails-rendered into this frame and decides which entry is
    // selected from the query it is requested for; the replaced view re-read it after every save.
    frame.id = 'team_planner_sidemenu';
    frame.setAttribute('src', '/projects/demo/team_planners/menu');
    frame.setAttribute('data-query-param', 'id');
    document.body.append(frame);
    window.history.replaceState(null, '', '/projects/demo/team_planners/new');

    stubSaveRequests(
      queryForm({ create_new: { href: QUERY_CREATE_URL, method: 'post' } }, 'My planner'),
      { url: QUERY_CREATE_URL, method: 'POST', body: created },
    );

    const container = mountChrome({ query: UNSAVED_QUERY, titleEditable: true, onQuerySaved });

    renameView(container, 'My planner');

    await waitFor(() => {
      expect(frame.getAttribute('src')).toBe(`${window.location.origin}/projects/demo/team_planners/menu?id=${created.id}`);
    });

    // The list is built from those views, so the view that files the query is written before the list is
    // asked for it: the request sequence is the one the replaced page made.
    expect(saveRequests().map((request) => `${request.method} ${request.url}`)).toEqual([
      `POST ${QUERY_FORM_URL}`,
      `POST ${QUERY_CREATE_URL}`,
      `POST ${TEAM_PLANNER_VIEWS_URL}`,
    ]);

    window.history.replaceState(null, '', '/');
  });

  it('reloads the module side menu when the saved query is the one it already shows', async () => {
    const onQuerySaved = vi.fn();
    const renamed = { id: '7', name: 'My planner (renamed)' };
    const reload = vi.fn();
    const frame = Object.assign(document.createElement('div'), { reload });

    // Rails renders the frame's `src` as an absolute address carrying the query it shows, so a save that
    // keeps the id asks for the address the frame already holds, which is the case that reloads it.
    frame.id = 'team_planner_sidemenu';
    frame.setAttribute('src', `${window.location.origin}/projects/demo/team_planners/menu?id=${renamed.id}`);
    frame.setAttribute('data-query-param', 'id');
    document.body.append(frame);
    window.history.replaceState(null, '', '/projects/demo/team_planners/7');

    stubSaveRequests(
      queryForm({ commit: { href: QUERY_UPDATE_URL, method: 'patch' } }, renamed.name),
      { url: QUERY_UPDATE_URL, method: 'PATCH', body: renamed },
    );

    const container = mountChrome({ query: SAVED_QUERY, titleEditable: true, onQuerySaved });

    renameView(container, renamed.name);

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));

    expect(frame.getAttribute('src')).toBe(`${window.location.origin}/projects/demo/team_planners/menu?id=${renamed.id}`);

    window.history.replaceState(null, '', '/');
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

    const save = saveRequests();

    expect(save.map((request) => `${request.method} ${request.url}`)).toEqual([
      'POST /api/v3/queries/form',
      `PATCH ${QUERY_UPDATE_URL}`,
    ]);
    // The name travels on the document the view holds, which is what keeps the write an update.
    expect(save[0].body).toMatchObject({ name: renamed.name });
    expect(save[1].body).toMatchObject({ name: renamed.name });
    expect(document.body.textContent).toContain(translationOf(UPDATE_NOTICE_KEY));
  });

  it('stores the emptied name a cleared title is submitted with, as the replaced page did', async () => {
    const onQuerySaved = vi.fn();
    const cleared = { id: '7', name: '' };

    stubSaveRequests(
      queryForm({ commit: { href: QUERY_UPDATE_URL, method: 'patch' } }, ''),
      { url: QUERY_UPDATE_URL, method: 'PATCH', body: cleared },
    );

    const container = mountChrome({ query: SAVED_QUERY, titleEditable: true, onQuerySaved });

    // The replaced page binds the empty submit to `updateTitleName('')`, which writes the query with the
    // name it was left with; the field is emptied here the way a user leaves it before pressing Enter.
    renameView(container, '');

    await waitFor(() => expect(onQuerySaved).toHaveBeenCalledWith(cleared));

    const save = saveRequests();

    // The emptied name travels the rename's own path: the form first, then a write of the stored query.
    expect(save.map((request) => `${request.method} ${request.url}`)).toEqual([
      'POST /api/v3/queries/form',
      `PATCH ${QUERY_UPDATE_URL}`,
    ]);
    // It is asked of the form and written as the empty string, rather than being read as no name and
    // replaced by the placeholder a query without one needs.
    expect(save[0].body).toMatchObject({ name: '' });
    expect(save[1].body).toMatchObject({ name: '' });
    expect(document.body.textContent).toContain(translationOf(UPDATE_NOTICE_KEY));
  });

  it('reports the API\'s own message when a save is refused, and keeps the toolbar usable', async () => {
    const onQuerySaved = vi.fn();

    // Answers the two reads of the query form this case makes and rejects every other address: the mount
    // reads the form once for the schemas the filter panel offers, and the save's own read of it is the
    // request the API refuses.
    requests = [];
    vi.stubGlobal('fetch', vi.fn((input:string, init?:RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const body:unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;

      requests.push({ url, method, body });

      if (url === QUERY_FORM_URL && method === 'POST') {
        // The mount's read is the one `saveRequests()` looks past.
        if (saveRequests().length === 0) {
          return Promise.resolve(jsonResponse(200, {
            _embedded: { schema: { _embedded: { filtersSchemas: { _embedded: { elements: [] } } } } },
          }));
        }

        return Promise.resolve(jsonResponse(422, { message: 'Name is invalid.' }));
      }

      return Promise.reject(new Error(`the chrome requested an address outside its endpoints: ${method} ${url}`));
    }));

    const container = mountChrome({ query: UNSAVED_QUERY, titleEditable: true, onQuerySaved });

    renameView(container, 'My calendar');

    await waitFor(() => expect(document.body.textContent).toContain('Name is invalid.'));

    expect(onQuerySaved).not.toHaveBeenCalled();
    await waitFor(() => expect(titleFieldOf(container).disabled).toBe(false));
    expect(container.querySelector(`#${FILTER_BUTTON_ID}`)).not.toBeNull();

    // Every request the case made was a read of the query form, so the refusal stopped the save before a
    // query was written; an address outside that form would have been rejected instead of answered.
    expect(requests.map((request) => `${request.method} ${request.url}`))
      .toEqual([`POST ${QUERY_FORM_URL}`, `POST ${QUERY_FORM_URL}`]);
  });

  it('issues no request of its own while it mounts, beyond the form the filter panel reads', async () => {
    const calls:[string, RequestInit][] = [];
    const fetchMock = vi.fn((input:string, init?:RequestInit) => {
      calls.push([String(input), init ?? {}]);

      return Promise.resolve(jsonResponse(200, {}));
    });

    vi.stubGlobal('fetch', fetchMock);

    // The richest mount: a stored query, the settings of the view and every control that can reach the
    // API. The only read it issues is the filter panel's, of the form the API publishes the filter
    // schemas into — the shell composes its controls and requests nothing itself, and the toolbar, the
    // settings menu and the project include all wait for the user to act.
    mountChrome({
      query: SAVED_QUERY,
      queryProps: { f: [{ n: 'status', o: '=', v: ['1'] }] },
    });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const [address, init] = calls[0];

    expect(address).toBe(QUERY_FORM_URL);
    expect((init.method ?? 'GET').toUpperCase()).toBe('POST');
  });

  it('reports a project include selection as the settings the view should apply', async () => {
    const onFiltersChange = vi.fn();

    // The control loads its project list while the dropdown is open, and Apply waits for that list.
    stubProjectsAndSchemas([
      {
        id: 1, name: 'Project one', identifier: 'p1', _links: { self: { href: '/api/v3/projects/1' }, ancestors: [] },
      },
      {
        id: 2, name: 'Project two', identifier: 'p2', _links: { self: { href: '/api/v3/projects/2' }, ancestors: [] },
      },
    ]);

    const container = mountChrome({ query: SAVED_QUERY, onFiltersChange });

    const trigger = container.querySelector<HTMLButtonElement>(PROJECT_INCLUDE_SELECTOR)!;

    fireEvent.click(trigger);

    const apply = await screen.findByRole<HTMLButtonElement>('button', { name: translationOf(APPLY_KEY) });

    await waitFor(() => expect(apply.disabled).toBe(false));
    fireEvent.click(apply);

    // The selection is applied to the settings the page describes -- here the filters the loaded query
    // holds, because the URL carries none -- so the status filter the query applies survives the write
    // and the project filter carries the selection.
    expect(onFiltersChange).toHaveBeenCalledWith({
      is: true,
      f: [
        { n: 'status', o: 'o', v: [] },
        { n: 'project', o: '=', v: ['1', '2'] },
      ],
    });
  });

  it('keeps the filters the query applies when a project selection is reported on a page whose URL carries none', async () => {
    // The calendar page as it opens on a stored query: the address carries the query's id and no
    // settings, so the document's own filters are what the badge counts and what an edit builds on.
    const onFiltersChange = vi.fn();

    stubProjectsAndSchemas([
      {
        id: 1, name: 'Project one', identifier: 'p1', _links: { self: { href: '/api/v3/projects/1' }, ancestors: [] },
      },
    ]);

    const container = mountChrome({
      query: CALENDAR_QUERY,
      hiddenFilters: CALENDAR_HIDDEN_FILTERS,
      onFiltersChange,
    });

    expect(badgeTextOf(container)).toBe('1');

    fireEvent.click(container.querySelector<HTMLButtonElement>(PROJECT_INCLUDE_SELECTOR)!);

    const apply = await screen.findByRole<HTMLButtonElement>('button', { name: translationOf(APPLY_KEY) });

    await waitFor(() => expect(apply.disabled).toBe(false));
    fireEvent.click(apply);

    // The status filter the query applies is still one of the settings the view would write, so the
    // badge keeps describing the set it counts instead of dropping to nothing.
    expect(reportedFilters(onFiltersChange)).toEqual([
      { n: 'status', o: 'o', v: [] },
      { n: 'project', o: '=', v: ['1'] },
    ]);
    expect(badgeTextOf(container)).toBe('1');
  });
});
