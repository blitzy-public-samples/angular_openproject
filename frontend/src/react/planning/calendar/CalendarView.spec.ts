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

/*
 * The calendar page, held against the contract the calendar feature specs describe at the page level.
 *
 * Four things are asserted here that the calendar area's own spec cannot show: that the chrome renders
 * the hooks `Pages::Calendar` selects on (a fixed, non-editable title, the breadcrumb, the four toolbar
 * controls and the filter container), that a filter edit both writes itself into the URL and reloads the
 * events, that a load the API refused leaves the page usable with the failure reported in the API's own
 * words, and that the page keeps nothing of its own — no storage, no cookie, no markup built from data.
 *
 * The network is stubbed at the transport, so the address families the page may reach are the closed set
 * the endpoint builders produce: a request to any other address fails the case that made it (AAP 0.10.2).
 * Everything else — the query client, the page context, the toast provider — is the real thing.
 *
 * The calendar area is replaced by a stand-in wherever the chrome is what is being read, and the real
 * `FullCalendarView` is rendered once, so the default is proven rather than assumed. No case asserts a
 * sentence from a locale file: the translator echoes the key, and no fixture carries a real token.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { I18n } from 'i18n-js';
import type { Mock } from 'vitest';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import {
  API_V3_BASE, defaultQueryPath, meetingsPath, nonWorkingDaysPath, queryFormPath, queryPath, weekDaysPath,
  workPackagesPath,
} from '../api/endpoints';
import type { HalResourceShape } from '../api/hal';
import { PageContextProvider } from '../context/pageContext';
import type { PageContext } from '../context/pageContext';
import { parseQueryProps, serializeQueryProps } from '../query/useQueryProps';
import type { QueryProps } from '../query/useQueryProps';
import type { NavigationPort } from '../query/useUrlState';
import { QueryProvider, createQueryClient } from '../state/QueryProvider';
import type { QueryClient } from '../state/QueryProvider';
import {
  adoptSavedQuery, applyQueryProps, CalendarView, reloadSideMenu, unsavedQueryUrl,
} from './CalendarView';
import type { CalendarAreaProps, CalendarViewProps } from './CalendarView';

const LOCALE = 'en';
const CSRF_TOKEN = 'test-csrf-token';
const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';

/** The page the calendar is rendered on, as the Rails route writes it. */
const PROJECT_ID = '1';
const PROJECT_IDENTIFIER = 'demo';
const PROJECT_NAME = 'Demo project';
const PROJECT_PATH = `/projects/${PROJECT_IDENTIFIER}`;
const CALENDAR_LIST_PATH = `${PROJECT_PATH}/calendars`;
const QUERY_ID = '7';
/** The name the stored query carries: the title once its document arrives, and never before that. */
const QUERY_NAME = 'My calendar';
const CALENDAR_PATH = `${CALENDAR_LIST_PATH}/${QUERY_ID}`;
/** The calendar path that names no query, which is the one state the element's attribute fills. */
const CALENDAR_PATH_WITHOUT_QUERY = CALENDAR_LIST_PATH;
/** The page of the module's unsaved calendar, which is where a creation starts and a delete ends. */
const UNSAVED_CALENDAR_PATH = `${CALENDAR_LIST_PATH}/new`;
/** The path a split view opens under, where a URL write would add a spurious history entry. */
const DETAILS_PATH = `${CALENDAR_PATH}/details/42`;

/** The id of the Turbo frame Rails renders the calendar list into, and the address it is served at. */
const SIDE_MENU_FRAME_ID = 'calendar_sidemenu';
const SIDE_MENU_SRC = `${CALENDAR_LIST_PATH}/menu?id=${QUERY_ID}`;

/** The date and view the calendar area writes, which a settings edit has to leave in place. */
const CALENDAR_DATE = '2024-06-10';
const CALENDAR_VIEW = 'dayGridMonth';

/**
 * The address families this page may reach, each produced by the builder that owns it.
 *
 * No address in this file is written as a literal: a builder that moved would move the stub with it,
 * and an address the page invented would fail the stub instead of passing quietly (AAP 0.10.2).
 */
const QUERY_REQUEST_PREFIX = queryPath(QUERY_ID);
const QUERIES_REQUEST_PREFIX = `${API_V3_BASE}/queries`;
const DEFAULT_QUERY_REQUEST_PREFIX = defaultQueryPath(undefined, PROJECT_IDENTIFIER);
const VIEWS_REQUEST_PREFIX = `${API_V3_BASE}/views`;
const PROJECTS_REQUEST_PREFIX = `${API_V3_BASE}/projects`;
const QUERY_FORM_PATH = queryFormPath();
const QUERY_ICAL_HREF = `${queryPath(QUERY_ID)}/ical_url`;

const WEEK_DAYS_PATH = pathnameOf(weekDaysPath());
const NON_WORKING_DAYS_PATH = pathnameOf(nonWorkingDaysPath({ from: '2000-01-01', to: '2000-12-31' }));
const MEETINGS_PATH = pathnameOf(meetingsPath({ datesInterval: ['2000-01-01', '2000-01-02'] }));
const WORK_PACKAGES_PATH = pathnameOf(workPackagesPath(undefined, PROJECT_ID));

/** The two applied filters: the project the page is scoped to, and the status filter a query starts with. */
const PROJECT_FILTER = { n: 'project', o: '=', v: ['1'] };
const STATUS_FILTER = { n: 'status', o: '*', v: [] };
const QUERY_PROPS:QueryProps = { c: ['id'], f: [PROJECT_FILTER, STATUS_FILTER] };
/** What the badge counts once the calendar hides the `project` filter: the status filter alone. */
const COUNTED_FILTERS = '1';

/** The keys the translator echoes, so an assertion names what was read and still tells labels apart. */
const TITLE_KEY = 'js.calendar.unsaved_title';
const CALENDAR_LIST_KEY = 'js.calendar.label_calendar_plural';
const APPLY_KEY = 'js.include_projects.apply';

/** The hooks the calendar page object selects on. */
const FIXED_TITLE_SELECTOR = '.editable-toolbar-title--fixed';
const INPUT_TITLE_SELECTOR = '.editable-toolbar-title--input';
const BREADCRUMB_ITEM_SELECTOR = '.op-breadcrumbs--item a';
const FILTER_BADGE_SELECTOR = '#work-packages-filter-toggle-button .badge';
const FILTER_CONTAINER_SELECTOR = '.work-packages--filters-optional-container';
const PROJECT_INCLUDE_SELECTOR = '[data-test-selector="project-include-button"]';
const ZEN_BUTTON_ID = 'work-packages-zen-mode-toggle-button';
const SETTINGS_BUTTON_ID = 'work-packages-settings-button';
const CONTENT_COLUMN_SELECTOR = '.work-packages-partitioned-page--content-left';
const SPLIT_PARTITION_SELECTOR = '.work-packages-partitioned-query-space--container.-split';

/** The hooks this page owns: the calendar area, the placeholder and the reporting of a failure. */
const CALENDAR_FRAME_SELECTOR = '.op-wp-calendar';
const STUB_AREA_SELECTOR = '[data-test-selector="calendar-area-stub"]';
const SKELETON_SELECTOR = '.op-planning-loading-skeleton';
const TOAST_SELECTOR = '.op-toast.-error';

/** The headline a refused load answers with. The toast has to carry this very string. */
const API_FAILURE_MESSAGE = 'The query could not be loaded.';

/** The entries of the settings menu the calendar page reaches, and the notice a save reports. */
const SAVE_ENTRY_KEY = 'js.toolbar.settings.save';
const DELETE_ENTRY_KEY = 'js.toolbar.settings.delete';
const SHARE_CALENDAR_KEY = 'js.toolbar.settings.share_calendar';
const SAVED_NOTICE_KEY = 'js.notice_successful_update';

/** The name field of the "Save as" dialog, which the settings-menu page object fills in by that name. */
const SAVE_MODAL_NAME_ID = 'save-query-name';

/** The filter panel's toggle, its one row per applied filter, and the row that adds another. */
const FILTER_TOGGLE_ID = 'work-packages-filter-toggle-button';
const PROJECT_FILTER_ROW_SELECTOR = '#filter_project';
const STATUS_FILTER_ROW_SELECTOR = '#filter_status';
const ADD_FILTER_ROW_SELECTOR = '.advanced-filters--add-filter';

/** The rows of the loading placeholder, which is how AAP 0.12.1's loading state is read. */
const SKELETON_BOX_SELECTOR = '.SkeletonBox';

/** The fallback a render-time exception would show in place of the view. A refusal must never produce it. */
const ERROR_FALLBACK_SELECTOR = '.op-planning-error';

/** Settings that do not parse, which the page has to treat as absent rather than throw on (AAP 0.12.1). */
const MALFORMED_QUERY_PROPS = '%7Bnot-json';

/**
 * Markup arriving as data: a project name as the API may carry one. It has to stay text, so the `img` it
 * describes is never created and the handler it names never runs (AAP 0.11.4, 0.9.2 test 20).
 */
const HOSTILE_TEXT = '<img src=x onerror=window.__pwned=true>';

/** The global that markup's handler would set, named as the payload names it and read by that name. */
const PWNED_FLAG = '__pwned';

/** The save a stored query answers: the form the settings menu projects onto it, and the write it makes. */
const QUERY_FORM_DOCUMENT = {
  _embedded: { payload: { name: QUERY_NAME } },
  _links: { commit: { href: queryPath(QUERY_ID), method: 'patch' } },
};

/**
 * The answer the form route gives a query the cases are not about: a schema that publishes no filter,
 * which is the panel with nothing left to offer. The filter panel reads the same route for the filters
 * it may add, so every case that renders the chrome reaches it.
 */
const EMPTY_FILTER_FORM = {
  _embedded: { schema: { _embedded: { filtersSchemas: { _embedded: { elements: [] } } } } },
};

/** A stored query as the API answers it, carrying the three actions the settings menu offers. */
const QUERY_DOCUMENT = {
  id: QUERY_ID,
  name: QUERY_NAME,
  _links: {
    update: { href: QUERY_FORM_PATH, method: 'post' },
    delete: { href: QUERY_REQUEST_PREFIX, method: 'delete' },
    icalUrl: { href: QUERY_ICAL_HREF, method: 'post' },
  },
} as HalResourceShape;

/** The same query for a caller the API withholds every action from. */
const QUERY_WITHOUT_ACTIONS = { id: QUERY_ID, name: QUERY_NAME } as HalResourceShape;

/**
 * The same stored query carrying no name of its own: a calendar that was saved without one, which the
 * API answers with an empty `name`. It is the state `Pages::Calendar#expect_title` and the calendar
 * feature specs read "Unnamed calendar" in.
 */
const UNNAMED_QUERY_DOCUMENT = {
  id: QUERY_ID,
  name: null,
  _links: { update: { href: QUERY_FORM_PATH, method: 'post' } },
} as HalResourceShape;

/**
 * The document the API answers an unsaved calendar with: no identifier, no name, and the form that can
 * create one. It is the state `Pages::Calendar#expect_title` defaults to — "Unnamed calendar" — before any
 * save has named the view.
 */
const UNSAVED_QUERY_DOCUMENT = {
  filters: [],
  _links: { update: { href: QUERY_FORM_PATH, method: 'post' } },
} as HalResourceShape;

/** The form the API answers a creation with: the action the created query is posted to. */
const CREATE_FORM_DOCUMENT = {
  _embedded: { payload: { name: QUERY_NAME } },
  _links: { create_new: { href: QUERIES_REQUEST_PREFIX, method: 'post' } },
};

/**
 * A stored query carrying the two filters the page applies, so the filter panel renders one row per
 * filter: the project row is the one the page tells the chrome to hide.
 *
 * The filters are the top-level array the API renders (`QueryRepresenter#filters`), not an embedded
 * collection.
 */
const QUERY_WITH_FILTER_ROWS = {
  id: QUERY_ID,
  name: QUERY_NAME,
  filters: [
    {
      values: [{ href: `${API_V3_BASE}/projects/${PROJECT_ID}` }],
      _links: { filter: { href: `${API_V3_BASE}/queries/filters/project` } },
    },
    { values: [], _links: { filter: { href: `${API_V3_BASE}/queries/filters/status` } } },
  ],
} as HalResourceShape;

/** The page context of a calendar inside a project, injected rather than written into the document. */
const PROJECT_CONTEXT:PageContext = {
  project: { id: PROJECT_ID, identifier: PROJECT_IDENTIFIER, name: PROJECT_NAME },
  currentUser: {
    id: '1', name: 'Dev', loggedIn: true, timeZone: 'UTC',
  },
  locale: { locale: LOCALE, firstDayOfWeek: 1, firstWeekOfYear: 1 },
  globalMode: false,
};

/** The page context of a global calendar, which Rails renders without a project meta tag. */
const GLOBAL_CONTEXT:PageContext = {
  currentUser: {
    id: '1', name: 'Dev', loggedIn: true, timeZone: 'UTC',
  },
  locale: { locale: LOCALE, firstDayOfWeek: 1, firstWeekOfYear: 1 },
  globalMode: true,
};

/** The project page of a project whose name is markup the API supplied. The page may not build anything of it. */
const HOSTILE_CONTEXT:PageContext = {
  ...PROJECT_CONTEXT,
  project: { id: PROJECT_ID, identifier: PROJECT_IDENTIFIER, name: HOSTILE_TEXT },
};

/** The working week `GET /api/v3/days/week` reports, which the calendar shades by. */
const WEEKDAYS = [
  { day: 1, working: true },
  { day: 2, working: true },
  { day: 3, working: true },
  { day: 4, working: true },
  { day: 5, working: true },
  { day: 6, working: false },
  { day: 7, working: false },
];

/** The addresses the stub was asked for that no builder produces, reported at the end of the case. */
const unexpectedRequests:string[] = [];

/** Every request the stub answered, in order. */
let requests:string[] = [];

/** The query loads the stub has answered, which is how a reload is told from the first load. */
let queryLoads = 0;

const tMock = vi.fn();

/** Echoes a key back, so an assertion names the key that was read. */
function translationOf(key:string):string {
  return `i18n:${key}`;
}

/** The address of a request the transport was handed. */
function urlOf(input:unknown):string {
  return typeof input === 'string' ? input : String(input);
}

/** The path of an address, which is what the closed set of builders is compared against. */
function pathnameOf(url:string):string {
  return new URL(url, window.location.origin).pathname;
}

/** A HAL document, as API v3 answers a successful call. */
function jsonResponse(status:number, body:unknown):Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/hal+json' },
  });
}

/** A collection document, in the envelope every API v3 collection carries. */
function collection(elements:unknown[]):unknown {
  return {
    _embedded: { elements }, total: elements.length, count: elements.length,
  };
}

/** Drives the real location, which every case restores afterwards. */
function goTo(location:string):void {
  window.history.replaceState({}, '', location);
}

/** The calendar path with the query settings in the URL, as the page writes them. */
function calendarUrlWithProps(props:QueryProps = QUERY_PROPS):string {
  const url = new URL(CALENDAR_PATH, window.location.origin);

  url.searchParams.set('query_props', serializeQueryProps(props));

  return `${url.pathname}${url.search}`;
}

/**
 * The properties the stand-in calendar area was last rendered with.
 *
 * Recorded rather than asserted from inside the stand-in: a `expect` has to belong to the case that
 * makes it, so the component only keeps what it was handed.
 */
let areaProps:CalendarAreaProps|undefined;

/** Stands in for the calendar area wherever the chrome is what a case reads. */
function StubCalendarArea(props:CalendarAreaProps) {
  areaProps = props;

  return createElement('div', { 'data-test-selector': 'calendar-area-stub' });
}

/**
 * Answers the query load, the form the filter panel reads its schemas from and the projects collection the
 * project include reads — and, when a case supplies them, the two requests a save makes — and rejects any
 * other address instead of letting it pass quietly: the page's endpoint set is closed (AAP 0.10.2).
 */
function stubApi(options?:{
  queryDocument?:unknown;
  queryStatus?:number;
  queryResponder?:() => Promise<Response>;
  defaultQueryDocument?:unknown;
  projects?:unknown;
  saveForm?:unknown;
  saveWrite?:unknown;
}):void {
  requests = [];
  queryLoads = 0;

  const document = options?.queryDocument ?? QUERY_DOCUMENT;
  const defaultDocument = options?.defaultQueryDocument ?? UNSAVED_QUERY_DOCUMENT;
  const status = options?.queryStatus ?? 200;
  const projects = options?.projects ?? collection([]);

  const fetchMock = vi.fn((input:unknown, init?:RequestInit):Promise<Response> => {
    const url = urlOf(input);
    const method = (init?.method ?? 'GET').toUpperCase();

    requests.push(url);

    if (method === 'GET' && url.startsWith(QUERY_REQUEST_PREFIX)) {
      queryLoads += 1;

      return options?.queryResponder?.() ?? Promise.resolve(jsonResponse(status, document));
    }

    // The default query a page with no query id shows, which is the state a creation starts from. It is
    // asked for here rather than by the projects route below, because both are project-scoped addresses.
    if (method === 'GET' && url.startsWith(DEFAULT_QUERY_REQUEST_PREFIX)) {
      queryLoads += 1;

      return Promise.resolve(jsonResponse(status, defaultDocument));
    }

    // The one save the settings menu performs on a stored query: the form it projects onto the query,
    // addressed at the builder that owns it, then the write the form's own commit link names. The
    // filter panel reads the same form for the filters it may add, so a case that supplies no save is
    // answered with a schema publishing none of them.
    if (method === 'POST' && url.startsWith(QUERY_FORM_PATH)) {
      return Promise.resolve(jsonResponse(200, options?.saveForm ?? EMPTY_FILTER_FORM));
    }

    // The view that files a created query under the calendar module's list.
    if (method === 'POST' && url.startsWith(VIEWS_REQUEST_PREFIX)) {
      return Promise.resolve(jsonResponse(200, { id: 1, type: 'work_packages_calendar' }));
    }

    if (method !== 'GET' && url.startsWith(QUERY_REQUEST_PREFIX) && options?.saveWrite !== undefined) {
      return Promise.resolve(jsonResponse(200, options.saveWrite));
    }

    // The write a creation travels to, which the form names and no builder of the page owns.
    if (method === 'POST' && url.startsWith(QUERIES_REQUEST_PREFIX) && options?.saveWrite !== undefined) {
      return Promise.resolve(jsonResponse(200, options.saveWrite));
    }

    if (url.startsWith(PROJECTS_REQUEST_PREFIX)) {
      return Promise.resolve(jsonResponse(200, projects));
    }

    unexpectedRequests.push(url);

    return Promise.reject(new Error(`Unexpected request: ${url}`));
  });

  vi.stubGlobal('fetch', fetchMock);
}

/**
 * Answers everything the real calendar area reads, so the default composition can be rendered: the
 * query, the working week, the non-working days of the window, the work packages in it and the meetings.
 *
 * Empty collections throughout: this case is about the page reaching the area, not about what the area
 * draws, which its own spec covers.
 */
function stubCalendarApi():void {
  requests = [];
  queryLoads = 0;

  const fetchMock = vi.fn((input:unknown):Promise<Response> => {
    const url = urlOf(input);

    requests.push(url);

    switch (pathnameOf(url)) {
      case WEEK_DAYS_PATH:
        return Promise.resolve(jsonResponse(200, collection(WEEKDAYS)));
      case NON_WORKING_DAYS_PATH:
        return Promise.resolve(jsonResponse(200, collection([])));
      case MEETINGS_PATH:
        return Promise.resolve(jsonResponse(200, collection([])));
      case WORK_PACKAGES_PATH:
        return Promise.resolve(jsonResponse(200, collection([])));
      case QUERY_REQUEST_PREFIX:
        return Promise.resolve(jsonResponse(200, QUERY_DOCUMENT));
      // The form the filter panel reads the filters it may add from. The chrome mounts on every case, so
      // this one is reached even where the panel is not opened.
      case QUERY_FORM_PATH:
        return Promise.resolve(jsonResponse(200, EMPTY_FILTER_FORM));
      default:
        unexpectedRequests.push(url);

        return Promise.reject(new Error(`Unexpected request: ${url}`));
    }
  });

  vi.stubGlobal('fetch', fetchMock);
}

/** The number of query loads the stub has answered, which is how a reload is observed. */
function queryLoadCount():number {
  return queryLoads;
}

/** An element the case requires to be there, or a failure naming what is missing. */
function requireElement<T extends Element>(element:T|null, description:string):T {
  if (element === null) {
    throw new Error(`The calendar page rendered no ${description}.`);
  }

  return element;
}

/**
 * The Turbo frame Rails renders the calendar list into.
 *
 * A plain element carrying the frame's id and `src`: these cases read the attribute the reload writes, and a
 * real `<turbo-frame>` would start a request of its own for the address it is given.
 */
function addSideMenuFrame(src:string):HTMLElement {
  const frame = document.createElement('div');

  frame.id = SIDE_MENU_FRAME_ID;
  frame.setAttribute('src', src);
  document.body.append(frame);

  return frame;
}

/**
 * The title the page shows: the value of the field a rename is made in, or the fixed label the page renders
 * for a query the API publishes no update action for. Both hooks are the ones the page objects select on.
 */
function titleOf(container:HTMLElement):string|undefined {
  const fixed = container.querySelector<HTMLElement>(FIXED_TITLE_SELECTOR);

  if (fixed !== null) {
    return fixed.textContent ?? undefined;
  }

  return container.querySelector<HTMLInputElement>(INPUT_TITLE_SELECTOR)?.value;
}

/** Waits until a condition holds, without asserting, so a failure names what never arrived. */
async function waitUntil(condition:() => boolean, description:string):Promise<void> {
  await waitFor(() => {
    if (!condition()) {
      throw new Error(`Timed out waiting for ${description}.`);
    }
  });
}

/**
 * A response a case releases by hand, so it can read the page in the state that precedes the answer.
 */
function deferred():{ promise:Promise<Response>; release:(response:Response) => void } {
  let settle:((response:Response) => void)|undefined;
  const promise = new Promise<Response>((resolve) => {
    settle = resolve;
  });

  return {
    promise,
    release: (response:Response):void => {
      settle?.(response);
    },
  };
}

/**
 * A `pushState` spy that still pushes.
 *
 * Replacing the implementation would leave the address untouched and make every assertion about it
 * vacuous, so the spy wraps the real one and the page's location changes exactly as it does in
 * production.
 */
function spyOnPushState():Mock {
  const pushState = window.history.pushState.bind(window.history);

  return vi.spyOn(window.history, 'pushState')
    .mockImplementation((data, unused, url) => {
      pushState(data, unused, url);
    });
}

describe('CalendarView', () => {
  let csrfMeta:HTMLMetaElement;
  let hrefBefore:string;
  let appBasePathBefore:string;
  let queryClient:QueryClient;
  let i18nStub:Partial<I18n>;

  beforeEach(() => {
    // Every spec file shares one browser page, so a meta tag that outlived its case would sign the next
    // case's requests.
    document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());

    csrfMeta = document.createElement('meta');
    csrfMeta.name = 'csrf-token';
    csrfMeta.content = CSRF_TOKEN;
    document.head.append(csrfMeta);

    tMock.mockReset();
    tMock.mockImplementation(translationOf);
    i18nStub = { locale: LOCALE, t: tMock };
    vi.stubGlobal('I18n', i18nStub);

    appBasePathBefore = window.appBasePath;
    window.appBasePath = '';
    hrefBefore = window.location.href;
    goTo(CALENDAR_PATH);

    areaProps = undefined;
    requests = [];
    unexpectedRequests.length = 0;
    queryClient = createQueryClient();
  });

  afterEach(() => {
    cleanup();

    const stray = unexpectedRequests.join(', ');

    unexpectedRequests.length = 0;

    queryClient.clear();
    csrfMeta.remove();
    document.getElementById(SIDE_MENU_FRAME_ID)?.remove();
    window.appBasePath = appBasePathBefore;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.history.replaceState({}, '', hrefBefore);

    // Reported by hand rather than with `expect`, which the lint rules keep inside a case: a request to
    // an address no builder produces fails the case that made it, even where the transport turned the
    // stub's rejection into an error the case did not read.
    if (stray !== '') {
      throw new Error(`A request reached an address no endpoint builder produces: ${stray}`);
    }
  });

  /**
   * Mounts the page inside the providers the element host composes around it.
   *
   * `CalendarView` requires an ancestor `QueryProvider` (the query client of this mount) and a
   * `PageContextProvider` (the page Rails rendered); both are supplied here exactly as
   * `frontend/src/elements/react-calendar-element.ts` supplies them in production, which is the only
   * place that builds them for this view. Nothing here mounts the view without them: a view outside its
   * providers is a wiring bug, not a page state, and `usePageContext` throws on it by design.
   */
  function renderCalendar(
    props:CalendarViewProps = {},
    context:PageContext = PROJECT_CONTEXT,
  ):HTMLElement {
    const { container } = render(createElement(QueryProvider, {
      client: queryClient,
      children: createElement(PageContextProvider, {
        value: context,
        children: createElement(CalendarView, props),
      }),
    }));

    return container;
  }

  /** The crumbs of the page, in the order the breadcrumb renders them. */
  function breadcrumbs(container:HTMLElement):HTMLAnchorElement[] {
    return Array.from(container.querySelectorAll<HTMLAnchorElement>(BREADCRUMB_ITEM_SELECTOR));
  }

  /** The text of the crumb naming the page the user is on. */
  function currentCrumb(container:HTMLElement):string {
    const crumbs = breadcrumbs(container);

    return crumbs.length === 0 ? '' : (crumbs[crumbs.length - 1].textContent ?? '');
  }

  /** Every address the page rendered, which none of them may carry an unresolved value in. */
  function renderedHrefs(container:HTMLElement):string[] {
    return Array.from(container.querySelectorAll('[href]'))
      .map((node) => node.getAttribute('href') ?? '');
  }

  describe('the page chrome', () => {
    it('titles the page with the calendar title until the stored query answers', async () => {
      const query = deferred();
      stubApi({ queryResponder: () => query.promise });

      const container = renderCalendar({ calendar: StubCalendarArea });
      const title = requireElement(container.querySelector<HTMLInputElement>(INPUT_TITLE_SELECTOR), 'page title');

      // The key the page reads its title from, so a rename of the constant cannot pass silently.
      expect(tMock).toHaveBeenCalledWith(TITLE_KEY, expect.anything());
      // The view carries its own name until the stored query arrives: `Pages::Calendar#expect_title` defaults
      // to exactly this string, and the query's name is not the title before its document has arrived.
      expect(title.value).toBe(`i18n:${TITLE_KEY}`);
      expect(title.value).not.toContain(QUERY_NAME);
      // Renaming the view is what the query's own `update` relation allows, so the title is the field a
      // rename is made in and not the fixed label the same page object reads for a caller it withholds it from.
      expect(container.querySelector(FIXED_TITLE_SELECTOR)).toBeNull();

      query.release(jsonResponse(200, QUERY_DOCUMENT));

      // The transition the replaced `queryTitle()` makes once the document is there: a persisted query
      // titles the page with its own name, and only an unsaved one keeps `staticQueryName`.
      await waitUntil(() => titleOf(container) === QUERY_NAME, 'the stored query to title the page');
      expect(container.querySelector(FIXED_TITLE_SELECTOR)).toBeNull();
    });

    it('renders the fixed title for a query the API withholds the update action from', async () => {
      // `Components::WorkPackages::QueryTitle` drives `.editable-toolbar-title--input`, `--save` and the
      // `-changed` modifier, and `Pages::Calendar#expect_title` reads `.editable-toolbar-title--fixed`: the
      // two branches are the editability decision, so both have to be pinned against the same document.
      stubApi({ queryDocument: QUERY_WITHOUT_ACTIONS });

      const container = renderCalendar({ calendar: StubCalendarArea });

      await waitUntil(() => titleOf(container) === QUERY_NAME, 'the stored query to title the page');

      expect(container.querySelector(INPUT_TITLE_SELECTOR)).toBeNull();
      expect(container.querySelector(FIXED_TITLE_SELECTOR)?.textContent).toBe(QUERY_NAME);
    });

    it('renders the toolbar controls the calendar page object selects on', () => {
      stubApi();

      const container = renderCalendar({ calendar: StubCalendarArea });

      // The four toolbar controls, in the order the replaced page listed them.
      expect(container.querySelector(PROJECT_INCLUDE_SELECTOR)).not.toBeNull();
      expect(container.querySelector(`#${FILTER_TOGGLE_ID}`)).not.toBeNull();
      expect(container.querySelector(`#${ZEN_BUTTON_ID}`)).not.toBeNull();
      expect(container.querySelector(`#${SETTINGS_BUTTON_ID}`)).not.toBeNull();

      // The shell and the content column the view renders into, with Rails owning the right column.
      expect(container.querySelector(SPLIT_PARTITION_SELECTOR)).not.toBeNull();
      expect(container.querySelector(CONTENT_COLUMN_SELECTOR)).not.toBeNull();
      expect(container.querySelector(FILTER_CONTAINER_SELECTOR)).not.toBeNull();
    });

    it('links the project, the calendar list and the page itself in the breadcrumb', () => {
      stubApi();

      const container = renderCalendar({ calendar: StubCalendarArea });
      const crumbs = breadcrumbs(container);

      expect(crumbs.map((crumb) => crumb.getAttribute('href')))
        .toEqual([PROJECT_PATH, CALENDAR_LIST_PATH, '#']);
      expect(crumbs[0].textContent).toBe(PROJECT_NAME);
      expect(crumbs[1].textContent).toBe(`i18n:${CALENDAR_LIST_KEY}`);
      // The page the user is on is named, not linked elsewhere.
      expect(crumbs[2].getAttribute('aria-current')).toBe('page');
      expect(crumbs[2].textContent).toBe(`i18n:${TITLE_KEY}`);

      // A root deployment leaves `window.appBasePath` empty, so every address is built from that empty
      // string: an unresolved one would read `/undefined/projects/demo`, which this rejects.
      expect(renderedHrefs(container).filter((href) => href.includes('undefined'))).toEqual([]);
    });

    // The crumb naming the page and the toolbar title are one value, as they were on the replaced page:
    // `selectedTitle` fed both, and only a query with no name of its own fell back to the unsaved title.
    // A case reading `query.name` without that fallback renders an empty crumb and empty title, which
    // neither row below accepts.
    it.each<[string, unknown, string]>([
      ['the name the stored query carries', QUERY_DOCUMENT, QUERY_NAME],
      ['the unsaved title, for a stored query that carries no name', UNNAMED_QUERY_DOCUMENT, `i18n:${TITLE_KEY}`],
    ])('names the current crumb and the page after %s', async (_description, document, expected) => {
      stubApi({ queryDocument: document });

      const container = renderCalendar({ calendar: StubCalendarArea });

      await waitUntil(() => queryLoadCount() > 0, 'the query load');
      await waitUntil(() => titleOf(container) === expected, `the page to be titled ${expected}`);
      await waitUntil(() => currentCrumb(container) === expected, `the current crumb to read ${expected}`);

      expect(currentCrumb(container)).toBe(titleOf(container));
      expect(currentCrumb(container)).not.toBe('');
    });

    it('keeps only the page itself on a global, project-less page', () => {
      stubApi();
      goTo(`/calendars/${QUERY_ID}`);

      const container = renderCalendar({ calendar: StubCalendarArea }, GLOBAL_CONTEXT);
      const crumbs = breadcrumbs(container);

      expect(crumbs).toHaveLength(1);
      expect(crumbs[0].getAttribute('href')).toBe('#');
      expect(crumbs[0].getAttribute('aria-current')).toBe('page');
      expect(crumbs[0].textContent).toBe(`i18n:${TITLE_KEY}`);

      // Without a project there is no project address to build, and none is invented from nothing.
      expect(renderedHrefs(container).filter((href) => href.includes('undefined'))).toEqual([]);
    });

    it('hides the project filter from the count the badge shows', () => {
      stubApi();
      goTo(calendarUrlWithProps());

      const container = renderCalendar({ calendar: StubCalendarArea });
      const badge = requireElement(container.querySelector<HTMLElement>(FILTER_BADGE_SELECTOR), 'filter badge');

      // Two filters are applied and only the status one is counted. This case takes the prop route: the
      // badge is the count `PageChrome` derives from the `hiddenFilters` list the page hands it. The case
      // below takes the DOM route and reads the same list where a feature spec meets it.
      expect(badge.textContent).toBe(COUNTED_FILTERS);
    });

    it('offers no project filter row in the filter panel, and keeps the others reachable', async () => {
      stubApi({ queryDocument: QUERY_WITH_FILTER_ROWS });
      goTo(calendarUrlWithProps());

      const container = renderCalendar({ calendar: StubCalendarArea });

      await waitUntil(() => queryLoadCount() > 0, 'the query load');

      fireEvent.click(requireElement(
        container.querySelector<HTMLElement>(`#${FILTER_TOGGLE_ID}`),
        'filter toggle',
      ));

      await waitUntil(
        () => container.querySelector(STATUS_FILTER_ROW_SELECTOR) !== null,
        'the status filter row',
      );

      // The calendar never offers the project filter: the page is already scoped to its project, which is
      // the list the replaced page pushed onto its own hidden filters.
      expect(container.querySelector(PROJECT_FILTER_ROW_SELECTOR)).toBeNull();
      // Hiding one filter does not empty the panel: the add-filter row is still there for the rest.
      expect(container.querySelector(ADD_FILTER_ROW_SELECTOR)).not.toBeNull();
    });

    it('withholds the settings menu from a query the API published no update action for', async () => {
      stubApi({ queryDocument: QUERY_WITHOUT_ACTIONS });

      const container = renderCalendar({ calendar: StubCalendarArea });

      // While the query loads nothing has been withheld, so the menu renders from the first paint and
      // the case below cannot pass by never having rendered it.
      expect(container.querySelector(`#${SETTINGS_BUTTON_ID}`)).not.toBeNull();

      await waitUntil(() => queryLoadCount() > 0, 'the query load');
      await waitUntil(
        () => container.querySelector(`#${SETTINGS_BUTTON_ID}`) === null,
        'the settings button to be withheld',
      );

      // The rest of the toolbar stays usable: withholding one action does not empty the page.
      expect(container.querySelector(`#${FILTER_TOGGLE_ID}`)).not.toBeNull();
      expect(container.querySelector(`#${ZEN_BUTTON_ID}`)).not.toBeNull();
      expect(container.querySelector(STUB_AREA_SELECTOR)).not.toBeNull();
    });
  });

  describe('the calendar area', () => {
    it('hands the area the project and the settings the page applied', async () => {
      stubApi();
      goTo(calendarUrlWithProps());

      const container = renderCalendar({ calendar: StubCalendarArea });

      await waitUntil(() => areaProps?.queryProps !== undefined, 'the applied settings');

      expect(areaProps?.projectId).toBe(PROJECT_ID);
      expect(areaProps?.queryProps).toEqual(QUERY_PROPS);
      expect(container.querySelector(STUB_AREA_SELECTOR)).not.toBeNull();
      // The stand-in renders instead of the calendar the page ships with.
      expect(container.querySelector(CALENDAR_FRAME_SELECTOR)).toBeNull();
    });

    it('renders the calendar the page ships with when no area is supplied', async () => {
      goTo(calendarUrlWithProps());
      stubCalendarApi();

      const container = renderCalendar();

      await waitUntil(
        () => container.querySelector(CALENDAR_FRAME_SELECTOR) !== null,
        'the calendar frame',
      );

      expect(container.querySelector(STUB_AREA_SELECTOR)).toBeNull();
    });

    it('nests the calendar frame in the layout the calendar page stylesheet sizes', async () => {
      goTo(calendarUrlWithProps());
      stubCalendarApi();

      const container = renderCalendar();

      await waitUntil(
        () => container.querySelector(CALENDAR_FRAME_SELECTOR) !== null,
        'the calendar frame',
      );

      // The sheet this view's element host installs, `calendar/calendarLayoutStyles.ts`, gives the
      // calendar its height through this chain alone: the
      // partition container and the content column size the frame, and `.op-wp-calendar` fills them. A
      // frame that left the chain would keep its node and lose its box -- the state the calendar's
      // feature specs saw as an invisible grid and an invisible event -- which no assertion on the
      // class name by itself can tell apart.
      const frame = requireElement(
        container.querySelector(CALENDAR_FRAME_SELECTOR),
        'calendar frame',
      );
      const partition = frame.closest(SPLIT_PARTITION_SELECTOR);

      expect(partition).not.toBeNull();
      expect(partition?.querySelector(CONTENT_COLUMN_SELECTOR)?.contains(frame)).toBe(true);
    });
  });

  describe('a filter edit', () => {
    it('writes the edit into the URL and reloads the events for it', async () => {
      goTo(calendarUrlWithProps());
      stubApi();
      const pushSpy = spyOnPushState();

      const container = renderCalendar({ calendar: StubCalendarArea });

      await waitUntil(() => areaProps?.queryProps !== undefined, 'the applied settings');

      const loadsBefore = queryLoadCount();

      fireEvent.click(requireElement(
        container.querySelector<HTMLElement>(PROJECT_INCLUDE_SELECTOR),
        'project include',
      ));

      const apply = await screen.findByText(`i18n:${APPLY_KEY}`);

      await waitFor(() => {
        expect(apply.closest('button')?.hasAttribute('disabled')).toBe(false);
      });
      fireEvent.click(apply);

      await waitUntil(() => pushSpy.mock.calls.length > 0, 'the URL write');
      expect(pushSpy).toHaveBeenCalledTimes(1);

      const [state, title, written] = pushSpy.mock.calls[0] as [unknown, string, URL];
      const turboState = state as { turbo?:{ restorationIdentifier?:string } };

      // The history state the calendar's own view-state writer uses, so browser-back triggers Turbo's
      // restoration visit instead of restoring a stale snapshot.
      expect(title).toBe('');
      expect(typeof turboState.turbo?.restorationIdentifier).toBe('string');

      const writtenUrl = new URL(String(written));

      expect(writtenUrl.pathname).toBe(CALENDAR_PATH);

      // The edit is written as the settings object, with the project filter the include cleared gone.
      expect(parseQueryProps(writtenUrl.searchParams.get('query_props'))?.f).toEqual([STATUS_FILTER]);

      // The spy wrapped the real `pushState` rather than replacing it, so the browser's own address now
      // carries the edit and not only the call the spy recorded.
      expect(parseQueryProps(new URLSearchParams(window.location.search).get('query_props'))?.f)
        .toEqual([STATUS_FILTER]);

      // The events the edit excluded have to leave the calendar, which the URL write alone does not do.
      expect(queryLoadCount()).toBeGreaterThan(loadsBefore);
      expect(areaProps?.queryProps?.f).toEqual([STATUS_FILTER]);
    });
  });

  describe('a save', () => {
    it('takes the page to the query it wrote, files it under the module and re-reads the calendar list', async () => {
      goTo(UNSAVED_CALENDAR_PATH);
      stubApi({
        defaultQueryDocument: UNSAVED_QUERY_DOCUMENT,
        saveForm: CREATE_FORM_DOCUMENT,
        saveWrite: QUERY_DOCUMENT,
      });
      addSideMenuFrame(`${CALENDAR_LIST_PATH}/menu?id=new`);

      const container = renderCalendar({ calendar: StubCalendarArea });

      // The unsaved calendar keeps the localised title, and the settings menu is what saves it under a name.
      await waitUntil(() => titleOf(container) === `i18n:${TITLE_KEY}`, 'the unsaved title');

      fireEvent.click(requireElement(
        container.querySelector<HTMLElement>(`#${SETTINGS_BUTTON_ID}`),
        'settings button',
      ));
      fireEvent.click(screen.getByText(`i18n:${SAVE_ENTRY_KEY}`));

      // "Save" on a query the API does not store yet asks for its name first, in the dialog the settings-menu
      // page object opens and fills in. The dialog is reached by the field's id rather than by its role: the
      // toolbar item that holds it is hidden at the spec viewport, and both hooks are the ones the page
      // object drives anyway.
      await waitUntil(
        () => document.getElementById(SAVE_MODAL_NAME_ID) !== null,
        'the save dialog',
      );

      const nameField = requireElement(
        document.getElementById(SAVE_MODAL_NAME_ID) as HTMLInputElement|null,
        'name field',
      );

      fireEvent.change(nameField, { target: { value: QUERY_NAME } });
      fireEvent.click(requireElement(
        nameField.closest('form')?.querySelector<HTMLButtonElement>('button[type="submit"]') ?? null,
        'save button',
      ));

      // The created query is filed under the calendar module's view type, which is what its list joins on:
      // without that record the calendar is stored and never listed.
      await waitUntil(
        () => requests.some((url) => url.startsWith(`${API_V3_BASE}/views/work_packages_calendar`)),
        'the view that files the created query',
      );

      // The page adopts the query it wrote: the id is the address now, and the settings have left it.
      await waitUntil(() => window.location.pathname === CALENDAR_PATH, 'the written query in the URL');
      expect(new URLSearchParams(window.location.search).get('query_props')).toBeNull();

      // The calendar list is re-read for the query that is now selected, which is how its entry, marked
      // selected, appears in the side menu.
      expect(document.getElementById(SIDE_MENU_FRAME_ID)?.getAttribute('src')).toBe(SIDE_MENU_SRC);
    });
  });

  describe('a deleted query', () => {
    it('returns the page to the module\'s unsaved calendar', async () => {
      stubApi({ saveWrite: QUERY_DOCUMENT });
      vi.spyOn(window, 'confirm').mockReturnValue(true);

      // The page leaves its own address only here, so what it navigates to is observed through the port it
      // is given rather than by letting a spec navigate the document it runs in.
      const visited = vi.fn();
      const navigation:NavigationPort = { visit: visited };

      const container = renderCalendar({ calendar: StubCalendarArea, navigation });

      await waitUntil(() => titleOf(container) === QUERY_NAME, 'the stored query');

      fireEvent.click(requireElement(
        container.querySelector<HTMLElement>(`#${SETTINGS_BUTTON_ID}`),
        'settings button',
      ));
      fireEvent.click(screen.getByText(`i18n:${DELETE_ENTRY_KEY}`));

      // The deleted calendar was the page's own address, so the module's unsaved calendar is loaded in its
      // place — the page the replaced view returned to, and the one Rails renders without the entry.
      await waitUntil(() => visited.mock.calls.length > 0, 'the navigation to the unsaved calendar');
      expect(visited).toHaveBeenCalledWith(unsavedQueryUrl());
      expect(unsavedQueryUrl()).toBe(`${window.location.origin}${UNSAVED_CALENDAR_PATH}`);
    });
  });

  describe('adoptSavedQuery', () => {
    it('puts the query into the path and drops the settings and the query parameter', () => {
      goTo(`${UNSAVED_CALENDAR_PATH}?query_props=${serializeQueryProps(QUERY_PROPS)}`
        + `&query_id=99&cdate=${CALENDAR_DATE}&cview=${CALENDAR_VIEW}`);
      const pushSpy = spyOnPushState();

      adoptSavedQuery(QUERY_ID);

      expect(pushSpy).toHaveBeenCalledTimes(1);

      const [state, title, written] = pushSpy.mock.calls[0] as [unknown, string, URL];
      const turboState = state as { turbo?:{ restorationIdentifier?:string } };
      const url = new URL(String(written));

      // The history state the calendar's own view-state writer uses, so browser-back triggers Turbo's
      // restoration visit instead of restoring a stale snapshot.
      expect(title).toBe('');
      expect(typeof turboState.turbo?.restorationIdentifier).toBe('string');

      expect(url.pathname).toBe(CALENDAR_PATH);
      expect(url.searchParams.get('query_props')).toBeNull();
      expect(url.searchParams.get('query_id')).toBeNull();
      // The date and the view are the calendar's own state, so the save leaves the user on that window.
      expect(url.searchParams.get('cdate')).toBe(CALENDAR_DATE);
      expect(url.searchParams.get('cview')).toBe(CALENDAR_VIEW);

      // The spy wrapped the real `pushState`, so the browser's address carries the save as well.
      expect(window.location.pathname).toBe(CALENDAR_PATH);
    });

    it('leaves the history alone when the write leaves the page where it already is', () => {
      goTo(CALENDAR_PATH);
      const pushSpy = spyOnPushState();

      adoptSavedQuery(QUERY_ID);

      // A rename of the stored calendar changes no address, and an entry the user cannot tell apart from the
      // one before it is not a step their back button should have to take.
      expect(pushSpy).not.toHaveBeenCalled();
    });
  });

  describe('unsavedQueryUrl', () => {
    it('names the module\'s unsaved calendar with none of the settings', () => {
      goTo(`${CALENDAR_PATH}?query_props=${serializeQueryProps(QUERY_PROPS)}&cdate=${CALENDAR_DATE}`);

      expect(unsavedQueryUrl()).toBe(`${window.location.origin}${UNSAVED_CALENDAR_PATH}`);
    });
  });

  describe('reloadSideMenu', () => {
    it('asks a frame that shows another query for the one that was written', () => {
      const frame = addSideMenuFrame(`${CALENDAR_LIST_PATH}/menu?id=new`);

      reloadSideMenu(QUERY_ID);

      expect(frame.getAttribute('src')).toBe(SIDE_MENU_SRC);
    });

    it('reloads a frame that already shows the query it is asked for', () => {
      const frame = addSideMenuFrame(SIDE_MENU_SRC);
      const reload = vi.fn();

      Object.assign(frame, { reload });

      reloadSideMenu(QUERY_ID);

      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('leaves a page that renders no such frame alone', () => {
      expect(() => reloadSideMenu(QUERY_ID)).not.toThrow();
    });
  });

  describe('applyQueryProps', () => {
    it('writes the settings into the URL as one history entry carrying a Turbo identifier', () => {
      const pushSpy = vi.spyOn(window.history, 'pushState').mockImplementation(() => {});

      applyQueryProps(QUERY_PROPS, window.location);

      expect(pushSpy).toHaveBeenCalledTimes(1);

      const [state, title, written] = pushSpy.mock.calls[0] as [unknown, string, URL];
      const turboState = state as { turbo?:{ restorationIdentifier?:string } };
      const writtenUrl = new URL(String(written));

      expect(title).toBe('');
      expect(typeof turboState.turbo?.restorationIdentifier).toBe('string');
      expect(turboState.turbo?.restorationIdentifier).not.toBe('');
      expect(writtenUrl.pathname).toBe(CALENDAR_PATH);
      expect(parseQueryProps(writtenUrl.searchParams.get('query_props'))).toEqual(QUERY_PROPS);
    });

    it('leaves the URL untouched inside an open split view', () => {
      goTo(DETAILS_PATH);
      const pushSpy = vi.spyOn(window.history, 'pushState').mockImplementation(() => {});

      applyQueryProps(QUERY_PROPS, window.location);

      expect(pushSpy).not.toHaveBeenCalled();
      expect(window.location.pathname).toBe(DETAILS_PATH);
    });

    it('leaves the URL untouched when it already carries the same settings', () => {
      goTo(calendarUrlWithProps());
      const pushSpy = vi.spyOn(window.history, 'pushState').mockImplementation(() => {});

      applyQueryProps(QUERY_PROPS, window.location);

      expect(pushSpy).not.toHaveBeenCalled();
    });

    it('keeps the date and the view the calendar area wrote into the URL', () => {
      goTo(`${CALENDAR_PATH}?cdate=${CALENDAR_DATE}&cview=${CALENDAR_VIEW}`);

      applyQueryProps(QUERY_PROPS, window.location);

      const written = new URL(window.location.href);

      // The date and the view are the calendar area's own state, not the settings: a filter edit carries
      // them through untouched, so the user stays on the window they were looking at.
      expect(written.searchParams.get('cdate')).toBe(CALENDAR_DATE);
      expect(written.searchParams.get('cview')).toBe(CALENDAR_VIEW);
      expect(parseQueryProps(written.searchParams.get('query_props'))).toEqual(QUERY_PROPS);
    });
  });

  describe('the query identity', () => {
    it('takes the query from the URL when the attribute names another', async () => {
      goTo(CALENDAR_PATH);
      stubApi();

      renderCalendar({ queryId: '99', calendar: StubCalendarArea });

      await waitUntil(() => queryLoadCount() > 0, 'the query load');

      // The URL wins, and a request for the attribute's id would have been reported as a stray one.
      expect(requests.some((url) => url.startsWith(QUERY_REQUEST_PREFIX))).toBe(true);
      expect(window.location.pathname).toBe(CALENDAR_PATH);
    });

    it('adopts the attribute id when the URL names no query', async () => {
      goTo(CALENDAR_PATH_WITHOUT_QUERY);
      stubApi();

      renderCalendar({ queryId: QUERY_ID, calendar: StubCalendarArea });

      await waitUntil(() => queryLoadCount() > 0, 'the query load');

      // The repair is a replacement of the entry the browser already has, never a new step in history.
      expect(window.location.pathname).toBe(CALENDAR_PATH);
      expect(requests.some((url) => url.startsWith(QUERY_REQUEST_PREFIX))).toBe(true);
    });
  });

  describe('a refused load', () => {
    it('reports the message the API sent and keeps the page usable', async () => {
      stubApi({ queryStatus: 500, queryDocument: { message: API_FAILURE_MESSAGE } });

      const container = renderCalendar({ calendar: StubCalendarArea });

      const message = await screen.findByText(API_FAILURE_MESSAGE);

      expect(message.closest(TOAST_SELECTOR)).not.toBeNull();
      // The toolbar stays usable and the calendar keeps its frame: nothing blanks the page.
      expect(container.querySelector(FILTER_BADGE_SELECTOR)).not.toBeNull();
      expect(container.querySelector(`#${ZEN_BUTTON_ID}`)).not.toBeNull();
      expect(container.querySelector(STUB_AREA_SELECTOR)).not.toBeNull();
      expect(container.querySelector(CALENDAR_FRAME_SELECTOR)).toBeNull();

      // The breadcrumb and the title are the page's, not the query's, so a refused load leaves both.
      expect(renderedHrefs(container)).toContain(PROJECT_PATH);
      expect(titleOf(container)).toBe(`i18n:${TITLE_KEY}`);

      // A refusal is the toast's business: the boundary only catches a render-time exception (AAP 0.12.4).
      expect(container.querySelector(ERROR_FALLBACK_SELECTOR)).toBeNull();
    });
  });

  describe('the loading placeholder', () => {
    it('shows the placeholder until the query arrives, then removes it', async () => {
      const query = deferred();

      stubApi({ queryResponder: () => query.promise });

      const container = renderCalendar({ calendar: StubCalendarArea });

      expect(container.querySelector(SKELETON_SELECTOR)).not.toBeNull();
      // The rows are what the page is seen to be busy with; an empty wrapper would announce nothing.
      expect(container.querySelectorAll(SKELETON_BOX_SELECTOR).length).toBeGreaterThan(0);

      query.release(jsonResponse(200, QUERY_DOCUMENT));

      // The placeholder leaves the DOM rather than hiding: its absence is what a feature spec waits for.
      await waitUntil(
        () => container.querySelector(SKELETON_SELECTOR) === null,
        'the placeholder to leave',
      );
      expect(container.querySelectorAll(SKELETON_BOX_SELECTOR)).toHaveLength(0);
    });
  });

  describe('settings that do not parse', () => {
    it('treats a malformed query_props as absent instead of failing the page', async () => {
      stubApi();
      goTo(`${CALENDAR_PATH}?query_props=${MALFORMED_QUERY_PROPS}`);

      const container = renderCalendar({ calendar: StubCalendarArea });

      await waitUntil(() => queryLoadCount() > 0, 'the query load');

      // Unreadable settings are treated as absent, so the stored query is read as it was persisted.
      expect(requests).toContain(queryPath(QUERY_ID, { pageSize: 0 }));
      // The chrome and the calendar frame are both rendered: a bad parameter is a page state, not a crash.
      expect(container.querySelector(INPUT_TITLE_SELECTOR)).not.toBeNull();
      expect(container.querySelector(STUB_AREA_SELECTOR)).not.toBeNull();
      // Neither a render-time exception nor a reported failure: the settings were absent, not refused.
      expect(container.querySelector(ERROR_FALLBACK_SELECTOR)).toBeNull();
      expect(container.querySelector(TOAST_SELECTOR)).toBeNull();
    });
  });

  describe('the settings menu', () => {
    it('offers the calendar sharing entry, which is the calendar page alone', async () => {
      stubApi();

      const container = renderCalendar({ calendar: StubCalendarArea });

      // The entry's state is read off the query document, so the document has to have arrived first.
      await waitUntil(() => titleOf(container) === QUERY_NAME, 'the stored query');

      fireEvent.click(requireElement(
        container.querySelector<HTMLElement>(`#${SETTINGS_BUTTON_ID}`),
        'settings button',
      ));

      // `showCalendarSharing` reaches the menu. The modal it opens is `../chrome/IcalSharingModal.spec.ts`'s
      // subject, so this file proves only that the entry is rendered and reachable, and that the query's own
      // `icalUrl` relation is what leaves it enabled.
      const entry = screen.getByText(`i18n:${SHARE_CALENDAR_KEY}`);

      // The entry is the button the sharing spec presses (`click_button "Subscribe to calendar"`).
      expect(entry.closest('button')?.getAttribute('aria-disabled')).toBe('false');
      // The rest of the menu the calendar page offers is there too, so the sharing entry is one of a set.
      expect(screen.getByText(`i18n:${SAVE_ENTRY_KEY}`)).toBeInTheDocument();
    });

    it('writes nothing to storage and nothing to a cookie across a mount, a filter edit and a save', async () => {
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      const cookiesBefore = document.cookie;

      stubApi({ saveForm: QUERY_FORM_DOCUMENT, saveWrite: QUERY_DOCUMENT });
      goTo(calendarUrlWithProps());

      const container = renderCalendar({ calendar: StubCalendarArea });

      await waitUntil(() => areaProps?.queryProps !== undefined, 'the applied settings');

      // A filter edit: it writes the URL and asks for the events the edit affects.
      fireEvent.click(requireElement(
        container.querySelector<HTMLElement>(PROJECT_INCLUDE_SELECTOR),
        'project include',
      ));

      const apply = await screen.findByText(`i18n:${APPLY_KEY}`);

      await waitFor(() => {
        expect(apply.closest('button')?.hasAttribute('disabled')).toBe(false);
      });
      fireEvent.click(apply);

      await waitUntil(() => queryLoadCount() > 1, 'the reload the edit asked for');
      // The document the edit's reload answers with has to be the one the save projects onto: the title it
      // carries is the observable proof that the query the menu holds is the stored one again.
      await waitUntil(() => titleOf(container) === QUERY_NAME, 'the stored query the edit reloaded');

      // A save of the stored query, which is the page's one write: the form, then the query itself.
      fireEvent.click(requireElement(
        container.querySelector<HTMLElement>(`#${SETTINGS_BUTTON_ID}`),
        'settings button',
      ));
      fireEvent.click(screen.getByText(`i18n:${SAVE_ENTRY_KEY}`));

      await screen.findByText(`i18n:${SAVED_NOTICE_KEY}`);

      // The token the client reads belongs to the request it makes and to nowhere else, and no identity of
      // the page's own is kept either (AAP 0.10.1 constraint 10).
      expect(setItem).not.toHaveBeenCalled();
      expect(document.cookie).toBe(cookiesBefore);
    });
  });

  describe('text the API supplies', () => {
    it('renders a project name and a query name as text, never as markup', async () => {
      stubApi({ queryDocument: { ...QUERY_DOCUMENT, name: HOSTILE_TEXT } });

      const container = renderCalendar({ calendar: StubCalendarArea }, HOSTILE_CONTEXT);

      // The project name arrives in the breadcrumb exactly as the API spelled it.
      expect(breadcrumbs(container)[0].textContent).toBe(HOSTILE_TEXT);

      await waitUntil(() => titleOf(container) === HOSTILE_TEXT, 'the stored query to title the page');

      // Nothing is built from it: the element the text describes never exists and its handler never runs.
      expect(container.querySelector('img')).toBeNull();

      const globals = window as unknown as Record<string, unknown>;

      expect(globals[PWNED_FLAG]).toBeUndefined();
    });
  });
});

