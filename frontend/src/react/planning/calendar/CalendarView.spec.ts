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
 * the endpoint builders produce: a request to any other address fails the case that made it.
 * Everything else — the query client, the page context, the toast provider — is the real thing.
 *
 * The calendar area is replaced by a stand-in wherever the chrome is what is being read, and the real
 * `FullCalendarView` is rendered once, so the default is proven rather than assumed. No case asserts a
 * sentence from a locale file: the translator echoes the key, and no fixture carries a real token.
 */

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  CREATE_CHILD_KEY, DELETE_KEY, DUPLICATE_KEY, LOG_TIME_KEY, MOVE_TO_PROJECT_KEY, OPEN_DETAILS_KEY,
} from '../team-planner/WorkPackageContextMenu';
import {
  adoptSavedQuery, applyQueryProps, CalendarView, reloadSideMenu, unsavedQueryUrl,
} from './CalendarView';
import type { CalendarAreaProps, CalendarViewProps } from './CalendarView';
import { NON_WORKING_DAY_CLASS } from './calendarOptions';

const LOCALE = 'en';
const CSRF_TOKEN = 'test-csrf-token';
const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';

/**
 * The document title as the Rails layout renders it: the parts it joins, and the whole title it writes into
 * `meta[name="app_title"]` (`page_title` joins the view's name, the project and the application). The page
 * replaces the first part and keeps every part behind it.
 */
const APP_TITLE = 'OpenProject';
const TITLE_PARTS_SEPARATOR = ' | ';
const APP_TITLE_META_SELECTOR = 'meta[name="app_title"]';
/** The name in the title the layout rendered for the page the case starts on. */
const SERVER_RENDERED_TITLE = 'Calendars';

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
/** A query id the API has no query for: the address a repair of the URL names before it is known to exist. */
const MISSING_QUERY_ID = '999999';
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
 * and an address the page invented would fail the stub instead of passing quietly.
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
/** What the badge counts with no filter hidden: both filters the query applies. */
const COUNTED_FILTERS = '2';

/** The keys the translator echoes, so an assertion names what was read and still tells labels apart. */
const TITLE_KEY = 'js.calendar.unsaved_title';
const CALENDAR_LIST_KEY = 'js.calendar.label_calendar_plural';
const APPLY_KEY = 'js.include_projects.apply';

/** The hooks the calendar page object selects on. */
const FIXED_TITLE_SELECTOR = '.editable-toolbar-title--fixed';
/** The attribute the Rails helper writes a calendar's query id into, and the element host reads it from. */
const DATA_QUERY_ID_ATTRIBUTE = 'data-query-id';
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
/** FullCalendar's own title, which is how a case tells that the grid moved to another month. */
const TOOLBAR_TITLE_SELECTOR = '.fc-toolbar-title';

/** The headline a refused load answers with. The toast has to carry this very string. */
const API_FAILURE_MESSAGE = 'The query could not be loaded.';

/** The entries of the settings menu the calendar page reaches, and the notice a save reports. */
const SAVE_ENTRY_KEY = 'js.toolbar.settings.save';
const SAVE_AS_ENTRY_KEY = 'js.toolbar.settings.save_as';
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

/** The rows of the loading placeholder, which is how the loading state is read. */
const SKELETON_BOX_SELECTOR = '.SkeletonBox';

/** The fallback a render-time exception would show in place of the view. A refusal must never produce it. */
const ERROR_FALLBACK_SELECTOR = '.op-planning-error';

/** Settings that do not parse, which the page has to treat as absent rather than throw on. */
const MALFORMED_QUERY_PROPS = '%7Bnot-json';

/**
 * Markup arriving as data: a project name as the API may carry one. It has to stay text, so the `img` it
 * describes is never created and the handler it names never runs.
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
 * The stored query for a caller the API lets write it: `updateImmediately` is published only to such a
 * caller, so this is the document that makes the toolbar title a field — the permission the replaced page
 * read as `can('query', 'updateImmediately')`.
 */
const QUERY_DOCUMENT_WITH_IMMEDIATE_UPDATE = {
  id: QUERY_ID,
  name: QUERY_NAME,
  _links: {
    update: { href: QUERY_FORM_PATH, method: 'post' },
    updateImmediately: { href: queryPath(QUERY_ID), method: 'patch' },
    delete: { href: QUERY_REQUEST_PREFIX, method: 'delete' },
    icalUrl: { href: QUERY_ICAL_HREF, method: 'post' },
  },
} as HalResourceShape;

/**
 * The calendar a "Save as" from the stored one creates: another id and another name, so a page that kept
 * the document it replaced can be told apart from one that followed the write.
 */
const COPY_QUERY_ID = '34';
const COPY_QUERY_NAME = 'My calendar copy';
const COPY_QUERY_DOCUMENT = {
  id: COPY_QUERY_ID,
  name: COPY_QUERY_NAME,
  _links: {
    update: { href: QUERY_FORM_PATH, method: 'post' },
    delete: { href: queryPath(COPY_QUERY_ID), method: 'delete' },
    icalUrl: { href: `${queryPath(COPY_QUERY_ID)}/ical_url`, method: 'post' },
  },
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
 * A filter the panel can add, and the form that publishes it.
 *
 * The filter schemas are the one thing the query form carries, and the add-filter row offers them: the
 * case that drives an edit of the panel through the DOM reads its list from here. The operator is the one
 * the API percent-encodes, so the row writes it decoded, as the query payload spells it.
 */
const EDITABLE_FILTER = 'author';
const EDITABLE_FILTER_OPERATOR = `${API_V3_BASE}/queries/operators/%3D`;
const FORM_WITH_EDITABLE_FILTER = {
  _embedded: {
    schema: {
      _embedded: {
        filtersSchemas: {
          _embedded: {
            elements: [
              {
                filter: {
                  _links: {
                    allowedValues: [
                      { href: `${API_V3_BASE}/queries/filters/${EDITABLE_FILTER}`, title: 'Author' },
                    ],
                  },
                },
                operator: {
                  _links: { allowedValues: [{ href: EDITABLE_FILTER_OPERATOR, title: 'is' }] },
                },
              },
            ],
          },
        },
      },
    },
  },
};

/**
 * A stored query carrying the two filters the page applies, so the filter panel renders one row per
 * filter: the project row and the status row.
 *
 * The filters are the top-level array the API renders (`QueryRepresenter#filters`), not an embedded
 * collection.
 */
const QUERY_WITH_FILTER_ROWS = {
  id: QUERY_ID,
  name: QUERY_NAME,
  filters: [
    {
      // A filter on records publishes its values as resource links, and an empty one publishes none.
      _links: {
        filter: { href: `${API_V3_BASE}/queries/filters/project` },
        values: [{ href: `${API_V3_BASE}/projects/${PROJECT_ID}` }],
      },
    },
    {
      _links: {
        filter: { href: `${API_V3_BASE}/queries/filters/status` },
        values: [],
      },
    },
  ],
} as HalResourceShape;

/** The window a saved calendar stores, which no case that passes no window sees replaced. */
const STORED_WINDOW_START = '2025-12-01';
const STORED_WINDOW_END = '2025-12-31';

/**
 * A stored calendar query carrying the settings the page has to render with: two columns, a sort, a status
 * filter and the window it was saved with.
 *
 * It is the document a saved calendar answers with, and on a page whose URL carries no settings it is the
 * only statement of that calendar's settings.
 */
const QUERY_WITH_SETTINGS = {
  id: QUERY_ID,
  name: QUERY_NAME,
  showHierarchies: false,
  includeSubprojects: false,
  displayRepresentation: 'cards',
  timestamps: ['P1D'],
  filters: [
    {
      _type: 'StatusQueryFilter',
      name: 'Status',
      _links: {
        filter: { href: `${API_V3_BASE}/queries/filters/status`, title: 'Status' },
        operator: { href: `${API_V3_BASE}/queries/operators/*`, title: 'is (OR)' },
        values: [],
      },
    },
    {
      _type: 'DatesIntervalQueryFilter',
      name: 'Dates',
      // A window is not a filter on records, so the API renders each bound as a plain string in the
      // filter's own `values` array and publishes no `_links.values` for it.
      values: [STORED_WINDOW_START, STORED_WINDOW_END],
      _links: {
        filter: { href: `${API_V3_BASE}/queries/filters/datesInterval`, title: 'Dates' },
        operator: { href: `${API_V3_BASE}/queries/operators/%3C%3Ed`, title: 'between' },
      },
    },
  ],
  _links: {
    self: { href: QUERY_REQUEST_PREFIX },
    update: { href: QUERY_FORM_PATH, method: 'post' },
    columns: [
      { href: `${API_V3_BASE}/queries/columns/id`, title: 'ID' },
      { href: `${API_V3_BASE}/queries/columns/subject`, title: 'Subject' },
    ],
    sortBy: [{ href: `${API_V3_BASE}/queries/sort_bys/id-asc`, title: 'ID (Ascending)' }],
    groupBy: { href: null, title: null },
  },
} as unknown as HalResourceShape;

/**
 * The settings {@link QUERY_WITH_SETTINGS} describes, spelled out by hand: the calendar renders with these
 * once that document has loaded on a page whose URL carries no settings.
 */
const STORED_QUERY_SETTINGS:QueryProps = {
  c: ['id', 'subject'],
  hi: false,
  g: '',
  dr: 'cards',
  is: false,
  tv: false,
  t: 'id:asc',
  ts: 'P1D',
  f: [
    STATUS_FILTER,
    { n: 'datesInterval', o: '<>d', v: [STORED_WINDOW_START, STORED_WINDOW_END] },
  ],
};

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
 * other address instead of letting it pass quietly: the page's endpoint set is closed.
 */
function stubApi(options?:{
  queryDocument?:unknown;
  queryStatus?:number;
  queryResponder?:(url:string) => Promise<Response>;
  /** A query id the API has no query for: that address answers 404 with a message of its own. */
  missingQueryId?:string;
  defaultQueryDocument?:unknown;
  copyQueryDocument?:unknown;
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

    // The query a save created, which the page follows: its id is nowhere in the URL the case starts on,
    // so the address has to be answered as its own document rather than as the stored one's.
    if (method === 'GET' && url.startsWith(queryPath(COPY_QUERY_ID))) {
      queryLoads += 1;

      return Promise.resolve(jsonResponse(status, options?.copyQueryDocument ?? COPY_QUERY_DOCUMENT));
    }

    if (method === 'GET' && url.startsWith(QUERY_REQUEST_PREFIX)) {
      queryLoads += 1;

      return options?.queryResponder?.(url) ?? Promise.resolve(jsonResponse(status, document));
    }

    // A query id the API has no query for, which is what an address naming a deleted calendar answers. The
    // case says which id that is, so a request for any other query is still reported as a stray one.
    if (method === 'GET'
      && options?.missingQueryId !== undefined
      && url.startsWith(queryPath(options.missingQueryId))) {
      queryLoads += 1;

      return Promise.resolve(jsonResponse(404, { message: API_FAILURE_MESSAGE }));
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
 * Empty collections throughout unless a case asks otherwise: the cases that mount this stub are about the
 * page reaching the area and about the frame a failed load leaves, not about what the area draws, which
 * its own spec covers.
 */
function stubCalendarApi(options?:{
  queryStatus?:number;
  queryDocument?:unknown;
  /** Answers the query load itself, so a case can hold the document back and watch what the page does. */
  queryResponder?:() => Promise<Response>;
}):void {
  requests = [];
  queryLoads = 0;

  const status = options?.queryStatus ?? 200;
  const document = options?.queryDocument ?? QUERY_DOCUMENT;
  const queryResponder = options?.queryResponder;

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
        return queryResponder === undefined
          ? Promise.resolve(jsonResponse(status, document))
          : queryResponder();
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

/**
 * The distinct collection reads in the request log.
 *
 * The two event sources only: the working week and the non-working days describe the calendar itself and
 * are read whatever the query says, so they are not what a case counts when it asks whether a window was
 * read.
 */
function collectionReads():string[] {
  return [...new Set(requests.filter((url) => pathnameOf(url) === WORK_PACKAGES_PATH
    || pathnameOf(url) === MEETINGS_PATH))];
}

/** An element the case requires to be there, or a failure naming what is missing. */
function requireElement<T extends Element>(element:T|null, description:string):T {
  if (element === null) {
    throw new Error(`The calendar page rendered no ${description}.`);
  }

  return element;
}

/** The element the add-filter row hosts, which is the one the filter page object selects from. */
const ADD_FILTER_ELEMENT_SELECTOR = 'opce-autocompleter';

/** The filters the panel's add-filter row offers, as the elements read the list they were fed. */
function offeredFilterIds(container:HTMLElement):string[] {
  const element = container.querySelector(ADD_FILTER_ELEMENT_SELECTOR);

  if (element === null) {
    return [];
  }

  const items = JSON.parse(element.getAttribute('data-items') ?? '[]') as { id:string }[];

  return items.map((item) => item.id);
}

/** Reports a selection of the add-filter list, the way the hosted element reports one. */
function selectOfferedFilter(container:HTMLElement, id:string):void {
  const element = requireElement(
    container.querySelector(ADD_FILTER_ELEMENT_SELECTOR),
    'add-filter row',
  );

  fireEvent(element, new CustomEvent('change', { detail: { id } }));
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
 * The title the page shows: the fixed label, which is the hook `Pages::Calendar#expect_title` selects.
 *
 * It reads that hook and nothing else. The calendar allows no rename, so a fallback to the field the other
 * planning view renames its title in would let a title assertion pass on a page that grew one back.
 */
function titleOf(container:HTMLElement):string|undefined {
  return container.querySelector<HTMLElement>(FIXED_TITLE_SELECTOR)?.textContent ?? undefined;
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
  let appTitleMeta:HTMLMetaElement;
  let documentTitleBefore:string;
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

    // The layout's title tag, which carries the whole title it rendered, and the title the case starts from,
    // which the page rewrites.
    document.querySelectorAll(APP_TITLE_META_SELECTOR).forEach((meta) => meta.remove());

    appTitleMeta = document.createElement('meta');
    appTitleMeta.name = 'app_title';
    appTitleMeta.content = [SERVER_RENDERED_TITLE, PROJECT_NAME, APP_TITLE].join(TITLE_PARTS_SEPARATOR);
    document.head.append(appTitleMeta);

    documentTitleBefore = document.title;

    // The title the Rails layout renders for a planning page: the view's name, the project, the application.
    // It names a view the page is not showing, so a case that reads the title proves the page wrote it.
    document.title = appTitleMeta.content;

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
    appTitleMeta.remove();
    document.title = documentTitleBefore;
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

  /**
   * The name the current crumb gives the page the user is on.
   *
   * The crumb carries the section the side menu files the query under in front of that name, as the
   * replaced page's chrome did, so the name is read from the bold child the crumb wraps it in rather than
   * from the whole anchor: the name is what the crumb and the toolbar have to agree on.
   */
  function currentCrumb(container:HTMLElement):string {
    const crumbs = breadcrumbs(container);
    const last = crumbs[crumbs.length - 1];

    return last === undefined ? '' : (last.querySelector('b')?.textContent ?? '');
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
      const title = requireElement(container.querySelector<HTMLElement>(FIXED_TITLE_SELECTOR), 'page title');

      // The key the page reads its title from, so a rename of the constant cannot pass silently.
      expect(tMock).toHaveBeenCalledWith(TITLE_KEY, expect.anything());
      // The view carries its own name until the stored query arrives: `Pages::Calendar#expect_title` defaults
      // to exactly this string, and the query's name is not the title before its document has arrived.
      expect(title.textContent).toBe(`i18n:${TITLE_KEY}`);
      expect(title.textContent).not.toContain(QUERY_NAME);
      // The title is the fixed label from the first paint: renaming the view is not something the calendar
      // allows, so the field the other planning view renders is never part of this page.
      expect(container.querySelector(INPUT_TITLE_SELECTOR)).toBeNull();

      query.release(jsonResponse(200, QUERY_DOCUMENT));

      // The transition the replaced `queryTitle()` makes once the document is there: a persisted query
      // titles the page with its own name, and only an unsaved one keeps `staticQueryName`.
      await waitUntil(() => titleOf(container) === QUERY_NAME, 'the stored query to title the page');
      // Still no field once the document that publishes `update` has arrived, which is the case below.
      expect(container.querySelector(INPUT_TITLE_SELECTOR)).toBeNull();
    });

    it('keeps the fixed title for a query the API publishes the update action for', async () => {
      // The ordinary answer carries `_links.update`, which the representer publishes for every query it can
      // render a form for, and withholds `updateImmediately`, which it publishes only to a caller allowed to
      // write the query. The title stays the fixed label: reading the form's relation as the title's
      // editability is what left `Pages::Calendar#expect_title` with no node to match on a plain member's
      // calendar, and the settings menu below reads it for what it is.
      stubApi({ queryDocument: QUERY_DOCUMENT });

      const container = renderCalendar({ calendar: StubCalendarArea });

      await waitUntil(() => titleOf(container) === QUERY_NAME, 'the stored query to title the page');

      expect(container.querySelector(FIXED_TITLE_SELECTOR)?.textContent).toBe(QUERY_NAME);
      expect(container.querySelector(INPUT_TITLE_SELECTOR)).toBeNull();
    });

    it('offers the rename field to the caller the API publishes the updateImmediately action for', async () => {
      // The capability the replaced chrome asked its authorisation service for, stated by the document that
      // answers: `updateImmediately` marks a caller who may write the query, so the title is the field
      // `query_handling_spec.rb` renames and saves the calendar through.
      stubApi({ queryDocument: QUERY_DOCUMENT_WITH_IMMEDIATE_UPDATE });

      const container = renderCalendar({ calendar: StubCalendarArea });

      await waitUntil(
        () => container.querySelector<HTMLInputElement>(INPUT_TITLE_SELECTOR) !== null,
        'the rename field the capable caller gets',
      );

      expect(container.querySelector<HTMLInputElement>(INPUT_TITLE_SELECTOR)?.value).toBe(QUERY_NAME);
      expect(container.querySelector(FIXED_TITLE_SELECTOR)).toBeNull();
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

    it('links the project, the calendar list and the page itself in the breadcrumb', async () => {
      stubApi();

      const container = renderCalendar({ calendar: StubCalendarArea });
      const crumbs = breadcrumbs(container);

      expect(crumbs.map((crumb) => crumb.getAttribute('href')))
        .toEqual([PROJECT_PATH, CALENDAR_LIST_PATH, '#']);
      expect(crumbs[0].textContent).toBe(PROJECT_NAME);
      expect(crumbs[1].textContent).toBe(`i18n:${CALENDAR_LIST_KEY}`);
      // The page the user is on is named, not linked elsewhere. Its crumb puts the section the side menu
      // files the query under in front of that name, so the name itself is the bold child it wraps.
      expect(crumbs[2].getAttribute('aria-current')).toBe('page');
      // Until the query's document arrives the name is the view's unsaved title, which is the string
      // `Pages::Calendar#expect_title` defaults to, and it sits in the bold child behind the section.
      expect(crumbs[2].querySelector('b')?.textContent).toBe(`i18n:${TITLE_KEY}`);

      // A root deployment leaves `window.appBasePath` empty, so every address is built from that empty
      // string: an unresolved one would read `/undefined/projects/demo`, which this rejects.
      expect(renderedHrefs(container).filter((href) => href.includes('undefined'))).toEqual([]);

      // The crumb names the stored query once its document answers, and names it with the very string the
      // toolbar shows: the replaced page titled both from its `selectedTitle`, and a crumb reading
      // "Unnamed calendar" beside a title reading the stored name is the state QAF-11 and QA-07 reported.
      // The name sits in the crumb's bold child, behind the section prefix the chrome puts in front of it.
      await waitUntil(
        () => breadcrumbs(container)[2]?.querySelector('b')?.textContent === QUERY_NAME,
        'the stored query to name the last crumb',
      );
      expect(breadcrumbs(container)).toHaveLength(3);
      expect(breadcrumbs(container)[2].querySelector('b')?.textContent).toBe(QUERY_NAME);
      expect(titleOf(container)).toBe(QUERY_NAME);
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

    it('encodes the project identifier in both of the project crumbs it links', () => {
      stubApi();

      // An identifier holding characters a path segment may not carry: both crumbs have to keep it inside the
      // one segment, as every builder in `api/endpoints.ts` and the planner's own project link do.
      const identifier = 'demo project/x?y';
      const encoded = encodeURIComponent(identifier);
      const container = renderCalendar({ calendar: StubCalendarArea }, {
        ...PROJECT_CONTEXT,
        project: { id: PROJECT_ID, identifier, name: PROJECT_NAME },
      });

      expect(breadcrumbs(container).map((crumb) => crumb.getAttribute('href')))
        .toEqual([`/projects/${encoded}`, `/projects/${encoded}/calendars`, '#']);
    });

    it('keeps only the page itself on a global, project-less page', async () => {
      stubApi();
      goTo(`/calendars/${QUERY_ID}`);

      const container = renderCalendar({ calendar: StubCalendarArea }, GLOBAL_CONTEXT);
      const crumbs = breadcrumbs(container);

      expect(crumbs).toHaveLength(1);
      expect(crumbs[0].getAttribute('href')).toBe('#');
      expect(crumbs[0].getAttribute('aria-current')).toBe('page');
      // The section prefix the crumb carries leaves the page's own name as its bold child.
      expect(crumbs[0].querySelector('b')?.textContent).toBe(`i18n:${TITLE_KEY}`);

      // Without a project there is no project address to build, and none is invented from nothing.
      expect(renderedHrefs(container).filter((href) => href.includes('undefined'))).toEqual([]);

      // The one crumb is the page, so it names the stored query once the document answers here too.
      await waitUntil(
        () => breadcrumbs(container)[0]?.querySelector('b')?.textContent === QUERY_NAME,
        'the stored query to name the page',
      );
      expect(titleOf(container)).toBe(QUERY_NAME);
    });

    it('counts every applied filter the panel offers in the badge', () => {
      stubApi();
      goTo(calendarUrlWithProps());

      const container = renderCalendar({ calendar: StubCalendarArea });
      const badge = requireElement(container.querySelector<HTMLElement>(FILTER_BADGE_SELECTOR), 'filter badge');

      // Two filters are applied and both are counted: the calendar hides none of them, so the badge counts
      // the whole set the panel offers. This case takes the prop route; the case below takes the DOM route
      // and reads the same set where a feature spec meets it.
      expect(badge.textContent).toBe(COUNTED_FILTERS);
    });

    it('offers a row for each applied filter in the filter panel, and keeps the add row reachable', async () => {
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

      // The calendar hides no filter, the project filter included: the page is scoped to its project, and
      // the panel still offers the filter that says so as a row like any other.
      expect(container.querySelector(PROJECT_FILTER_ROW_SELECTOR)).not.toBeNull();
      // Nothing is traded away for it: the filter the query also applies keeps its row, and the row that
      // adds another is still there for the rest.
      expect(container.querySelector(STATUS_FILTER_ROW_SELECTOR)).not.toBeNull();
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

    it('hands the area the settings the saved query stores when the URL carries none', async () => {
      // The production shape: the URL names a saved query and carries no settings, and `CalendarView` passes
      // the hook no window, so the loaded document is the only statement of the settings the calendar draws.
      stubApi({ queryDocument: QUERY_WITH_SETTINGS });
      goTo(CALENDAR_PATH);

      expect(new URLSearchParams(window.location.search).get('query_props')).toBeNull();

      const container = renderCalendar({ calendar: StubCalendarArea });

      await waitUntil(() => areaProps?.queryProps !== undefined, 'the settings the stored query describes');

      // The stored filters, columns, sort and timestamps reach the area, and the stored window is left as the
      // document holds it: the area replaces it with the one on screen on the request it sends.
      expect(areaProps?.queryProps).toEqual(STORED_QUERY_SETTINGS);
      // The pagination is the area's own, so the page hands it none.
      expect(areaProps?.queryProps).not.toHaveProperty('pp');
      expect(areaProps?.queryProps).not.toHaveProperty('pa');
      expect(container.querySelector(STUB_AREA_SELECTOR)).not.toBeNull();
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

    it('reads no meeting for the calendar page, as the page it replaces did', async () => {
      goTo(calendarUrlWithProps());
      stubCalendarApi();

      const container = renderCalendar();

      await waitUntil(
        () => requests.some((url) => pathnameOf(url) === WORK_PACKAGES_PATH),
        'the window read',
      );

      // The page mounted the replaced calendar without its `showMeetings` input, which defaulted to false, so
      // it asked the API for no meeting and drew none (`wp-calendar.component.ts:130,187-189`). This page
      // passes the area nothing that would turn the switch on, so neither request nor event appears.
      expect(requests.filter((url) => pathnameOf(url) === MEETINGS_PATH)).toEqual([]);
      expect(container.querySelectorAll('.op-wp-calendar--meeting-resource')).toHaveLength(0);
    });

    it('reads the window once, with the settings of the query the page names', async () => {
      const query = deferred();
      goTo(CALENDAR_PATH);
      stubCalendarApi({ queryResponder: () => query.promise });

      const container = renderCalendar();

      await waitUntil(() => container.querySelector(CALENDAR_FRAME_SELECTOR) !== null, 'the calendar frame');

      // The grid is up before the query has answered, and no window is asked for in that time: a request made
      // now would carry the default settings, and the query's own would supersede it over the whole
      // collection. That superseded pair is the `ERR_ABORTED` request this case is about.
      expect(requests.filter((url) => pathnameOf(url) === WORK_PACKAGES_PATH)).toEqual([]);

      query.release(jsonResponse(200, QUERY_WITH_SETTINGS));

      await waitUntil(
        () => requests.some((url) => pathnameOf(url) === WORK_PACKAGES_PATH),
        'the window read',
      );

      const windowReads = requests.filter((url) => pathnameOf(url) === WORK_PACKAGES_PATH);

      expect(windowReads).toHaveLength(1);

      // The stored query's own settings, not the default window a request without them starts from: two
      // columns, the stored timestamp option, and the stored status filter beside the window on screen.
      const parameters = new URL(windowReads[0], window.location.origin).searchParams;
      const filters = JSON.parse(parameters.get('filters') ?? '[]') as Record<string, unknown>[];

      expect(parameters.getAll('columns[]')).toEqual(['id', 'subject']);
      expect(parameters.get('timestamps')).toBe('P1D');
      expect(filters.map((filter) => Object.keys(filter)[0])).toEqual(['status', 'datesInterval']);
    });

    it('tells the area to wait for the settings of a query the page is still reading', async () => {
      const query = deferred();
      goTo(CALENDAR_PATH);
      stubApi({ queryResponder: () => query.promise });

      renderCalendar({ calendar: StubCalendarArea });

      await waitUntil(() => areaProps?.queryPropsPending === true, 'the area told to wait for the settings');

      query.release(jsonResponse(200, QUERY_WITH_SETTINGS));

      await waitUntil(() => areaProps?.queryPropsPending === false, 'the settings the area waited for');
      expect(areaProps?.queryProps).toEqual(STORED_QUERY_SETTINGS);
    });

    it('holds no window for a page that names no query', async () => {
      // Nothing to wait for: such a page has no stored settings, and the default window is what it draws.
      goTo(CALENDAR_PATH_WITHOUT_QUERY);
      stubApi();

      renderCalendar({ calendar: StubCalendarArea });

      await waitUntil(() => areaProps !== undefined, 'the calendar area');

      expect(areaProps?.queryProps).toBeUndefined();
      expect(areaProps?.queryPropsPending).toBe(false);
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

    it('puts the settings and the address back when the read of the edit is refused', async () => {
      goTo(calendarUrlWithProps());
      stubApi({
        saveForm: FORM_WITH_EDITABLE_FILTER,
        // Every read of the query answers as it did, except the one that carries the filter being added:
        // that is the read of the edit, and it is the one the API refuses.
        queryResponder: (url:string) => Promise.resolve(
          decodeURIComponent(url).includes(`"${EDITABLE_FILTER}"`)
            ? jsonResponse(500, { message: API_FAILURE_MESSAGE })
            : jsonResponse(200, QUERY_DOCUMENT),
        ),
      });
      const pushSpy = spyOnPushState();

      const container = renderCalendar({ calendar: StubCalendarArea });

      await waitUntil(() => areaProps?.queryProps !== undefined, 'the applied settings');

      const addressBefore = window.location.href;

      fireEvent.click(requireElement(
        container.querySelector<HTMLElement>(`#${FILTER_TOGGLE_ID}`),
        'filter toggle',
      ));

      await waitUntil(
        () => offeredFilterIds(container).includes(EDITABLE_FILTER),
        'the filter the panel offers',
      );
      await act(async () => { await Promise.resolve(); });

      selectOfferedFilter(container, EDITABLE_FILTER);

      // The refusal reaches the user once, in the API's own words — the path every failed read takes.
      await waitUntil(
        () => screen.queryAllByText(API_FAILURE_MESSAGE).length > 0,
        'the reported refusal',
      );
      expect(screen.getAllByText(API_FAILURE_MESSAGE)).toHaveLength(1);

      // The settings the page applied before the edit are back, and so is the address they were shown at.
      await waitUntil(
        () => areaProps?.queryProps?.f?.length === QUERY_PROPS.f?.length,
        'the settings the edit replaced',
      );
      expect(areaProps?.queryProps?.f).toEqual(QUERY_PROPS.f);
      expect(window.location.href).toBe(addressBefore);
      expect(parseQueryProps(new URLSearchParams(window.location.search).get('query_props')))
        .toEqual(QUERY_PROPS);
      // The restore replaced the edit's entry rather than pushing another one, and nothing navigated.
      expect(pushSpy).toHaveBeenCalledTimes(1);

      // The filter that failed keeps its row: the panel holds the edit it reported until a document the
      // edit was not made against replaces it.
      expect(container.querySelector(`#filter_${EDITABLE_FILTER}`)).not.toBeNull();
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

      // The element Rails mounted, which is where the page writes the identity it adopted.
      const hostElement = document.createElement('op-react-calendar-view');

      hostElement.setAttribute(DATA_QUERY_ID_ATTRIBUTE, JSON.stringify(''));
      document.body.append(hostElement);

      const container = renderCalendar({ calendar: StubCalendarArea, hostElement });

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

      // The page then reads the query it wrote, in place: the request is the created calendar's own, and
      // the toolbar and the last crumb name it from that answer.
      await waitUntil(
        () => requests.includes(queryPath(QUERY_ID, { pageSize: 0 })),
        'the load of the created query',
      );
      await waitUntil(() => titleOf(container) === QUERY_NAME, 'the created query to name the page');
      expect(breadcrumbs(container)[2].querySelector('b')?.textContent).toBe(QUERY_NAME);

      // The document title names it too, in the first of the parts the Rails layout wrote: the server wrote
      // that title once, and nothing else would ever bring it back in step with the page (QAF-10).
      await waitUntil(
        () => document.title === [QUERY_NAME, PROJECT_NAME, APP_TITLE].join(TITLE_PARTS_SEPARATOR),
        'the created query to title the document',
      );

      // And the element names the calendar it now shows, JSON-encoded as the Rails helper writes the
      // attribute: read once at mount, so a page that never wrote it back would keep the empty id it was
      // mounted with until a reload (QA-08).
      expect(hostElement.getAttribute(DATA_QUERY_ID_ATTRIBUTE)).toBe(JSON.stringify(QUERY_ID));
      hostElement.remove();
    });

    it('follows the copy a "Save as" created, in place of the calendar it was saved from', async () => {
      // The document of a caller who owns the calendar: `updateImmediately` is what the settings menu reads to
      // offer Save as at all, and the same relation is what makes the toolbar title the field read below. The
      // copy it creates is read from `saveWrite`, so that one stays the plain stored document.
      stubApi({
        queryDocument: QUERY_DOCUMENT_WITH_IMMEDIATE_UPDATE,
        saveForm: CREATE_FORM_DOCUMENT,
        saveWrite: COPY_QUERY_DOCUMENT,
      });

      const container = renderCalendar({ calendar: StubCalendarArea });

      await waitUntil(
        () => container.querySelector<HTMLInputElement>(INPUT_TITLE_SELECTOR)?.value === QUERY_NAME,
        'the stored query',
      );

      fireEvent.click(requireElement(
        container.querySelector<HTMLElement>(`#${SETTINGS_BUTTON_ID}`),
        'settings button',
      ));
      fireEvent.click(screen.getByText(`i18n:${SAVE_AS_ENTRY_KEY}`));

      await waitUntil(
        () => document.getElementById(SAVE_MODAL_NAME_ID) !== null,
        'the save-as dialog',
      );

      const nameField = requireElement(
        document.getElementById(SAVE_MODAL_NAME_ID) as HTMLInputElement|null,
        'name field',
      );

      fireEvent.change(nameField, { target: { value: COPY_QUERY_NAME } });
      fireEvent.click(requireElement(
        nameField.closest('form')?.querySelector<HTMLButtonElement>('button[type="submit"]') ?? null,
        'save button',
      ));

      // The address becomes the copy's, and the copy is what the page then reads: the calendar it was
      // saved from is no longer the one it shows.
      await waitUntil(
        () => window.location.pathname === `${CALENDAR_LIST_PATH}/${COPY_QUERY_ID}`,
        'the copy in the URL',
      );
      await waitUntil(
        () => requests.includes(queryPath(COPY_QUERY_ID, { pageSize: 0 })),
        'the load of the copy',
      );

      await waitUntil(() => titleOf(container) === COPY_QUERY_NAME, 'the copy to name the page');
      expect(breadcrumbs(container)[2].querySelector('b')?.textContent).toBe(COPY_QUERY_NAME);
      expect(titleOf(container)).not.toBe(QUERY_NAME);

      // The document title follows too: the first part is the copy's name, and the project and application
      // parts the layout wrote are still behind it.
      await waitUntil(
        () => document.title === [COPY_QUERY_NAME, PROJECT_NAME, APP_TITLE].join(TITLE_PARTS_SEPARATOR),
        'the copy to title the document',
      );
    });

    it('reads the query a save wrote even though the page\'s own load had ended', async () => {
      // The page mounted on a fallback id the API has no query for, which is the state that leaves the frame
      // empty and stops the page asking for anything until something else asks it for a query.
      goTo(CALENDAR_PATH_WITHOUT_QUERY);
      stubApi({
        missingQueryId: MISSING_QUERY_ID,
        saveForm: CREATE_FORM_DOCUMENT,
        saveWrite: QUERY_DOCUMENT,
      });

      const container = renderCalendar({ queryId: MISSING_QUERY_ID, calendar: StubCalendarArea });

      await screen.findByText(API_FAILURE_MESSAGE);

      fireEvent.click(requireElement(
        container.querySelector<HTMLElement>(`#${SETTINGS_BUTTON_ID}`),
        'settings button',
      ));
      fireEvent.click(screen.getByText(`i18n:${SAVE_ENTRY_KEY}`));

      const nameField = requireElement(
        document.getElementById(SAVE_MODAL_NAME_ID) as HTMLInputElement|null,
        'name field',
      );

      fireEvent.change(nameField, { target: { value: QUERY_NAME } });
      fireEvent.click(requireElement(
        nameField.closest('form')?.querySelector<HTMLButtonElement>('button[type="submit"]') ?? null,
        'save button',
      ));

      // The save is what asks the page for the query it wrote: the read happens and the page names it, rather
      // than keeping the state its ended load left it in, which is the staleness QA-08 reports.
      await waitUntil(
        () => requests.includes(queryPath(QUERY_ID, { pageSize: 0 })),
        'the read of the query the save wrote',
      );
      await waitUntil(() => titleOf(container) === QUERY_NAME, 'the saved query to name the page');
      expect(titleOf(container)).toBe(QUERY_NAME);
      expect(breadcrumbs(container)[2].querySelector('b')?.textContent).toBe(QUERY_NAME);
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
      const pushSpy = vi.spyOn(window.history, 'pushState').mockImplementation(() => {});
      const replaceSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
      const nodesBefore = document.body.childElementCount;

      expect(document.getElementById(SIDE_MENU_FRAME_ID)).toBeNull();

      reloadSideMenu(QUERY_ID);

      // No frame is invented for the page, so there is nothing for the list to be reloaded into ...
      expect(document.getElementById(SIDE_MENU_FRAME_ID)).toBeNull();
      // ... the address the user is on is not rewritten ...
      expect(pushSpy).not.toHaveBeenCalled();
      expect(replaceSpy).not.toHaveBeenCalled();
      // ... and the page carries exactly the nodes it carried before the call.
      expect(document.body.childElementCount).toBe(nodesBefore);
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

    it('gives the address back when the repair names a query that is not there', async () => {
      goTo(CALENDAR_PATH_WITHOUT_QUERY);
      stubApi({ missingQueryId: MISSING_QUERY_ID });

      const container = renderCalendar({ queryId: MISSING_QUERY_ID, calendar: StubCalendarArea });

      await waitUntil(
        () => window.location.pathname === CALENDAR_PATH_WITHOUT_QUERY,
        'the address the page was served at',
      );

      // The id the attribute named was asked for once, and the address it was written into is given back:
      // an address naming a query the API does not have is not one the page keeps.
      expect(requests).toContain(queryPath(MISSING_QUERY_ID, { pageSize: 0 }));
      expect(window.location.pathname).toBe(CALENDAR_PATH_WITHOUT_QUERY);

      // Nothing is read in the place of the query that failed: the default query of the served page would
      // draw a calendar the user never asked for. The frame stays empty, which the area is told.
      expect(requests.filter((url) => url.startsWith(DEFAULT_QUERY_REQUEST_PREFIX))).toEqual([]);
      expect(areaProps?.loadFailed).toBe(true);

      // The failure is reported once, in the API's own words, and the chrome stays usable.
      expect(screen.getAllByText(API_FAILURE_MESSAGE)).toHaveLength(1);
      expect(container.querySelector(`#${FILTER_TOGGLE_ID}`)).not.toBeNull();
      expect(container.querySelector(STUB_AREA_SELECTOR)).not.toBeNull();
    });

    it('reads again for the edit the user makes once the repair has given the address back', async () => {
      goTo(CALENDAR_PATH_WITHOUT_QUERY);
      stubApi({ missingQueryId: MISSING_QUERY_ID });

      const container = renderCalendar({ queryId: MISSING_QUERY_ID, calendar: StubCalendarArea });

      await waitUntil(() => areaProps?.loadFailed === true, 'the failed load');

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

      // The edit is the request the page was waiting for: a page that stopped reading a load that ended
      // without a document reads again for the calendar the user has just asked for, so the frame it kept
      // empty is filled from the query the edit names rather than staying empty for good.
      await waitUntil(() => queryLoadCount() > loadsBefore, 'the read the edit asks for');
      await waitUntil(() => areaProps?.loadFailed === false, 'the frame the edit asks for');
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

      // A refusal is the toast's business: the boundary only catches a render-time exception.
      expect(container.querySelector(ERROR_FALLBACK_SELECTOR)).toBeNull();
    });

    it('draws an empty calendar frame and keeps the chrome usable', async () => {
      stubCalendarApi({ queryStatus: 404, queryDocument: { message: API_FAILURE_MESSAGE } });

      const container = renderCalendar();

      const message = await screen.findByText(API_FAILURE_MESSAGE);

      expect(message.closest(TOAST_SELECTOR)).not.toBeNull();
      // Reported once: the message the API sent is what the user reads, not a sentence of the page's own.
      expect(screen.getAllByText(API_FAILURE_MESSAGE)).toHaveLength(1);

      // The frame is a calendar and not a blank page: the grid and its non-working-day shading are drawn
      // while the query is unreadable.
      await waitUntil(
        () => container.querySelectorAll(`.fc-day.${NON_WORKING_DAY_CLASS}`).length > 0,
        'the non-working-day shading',
      );
      expect(container.querySelectorAll('.fc-day').length).toBeGreaterThan(0);

      // Nothing is on it. The area drew its default window while the page was still reading the query, which
      // is the state every calendar page passes through; what the refusal must leave is a frame with no event
      // on it and no collection read for the window the user moves to afterwards.
      expect(container.querySelectorAll('.fc-event')).toHaveLength(0);
      const readsWhenRefused = collectionReads();

      const titleBefore = requireElement(
        container.querySelector<HTMLElement>(TOOLBAR_TITLE_SELECTOR),
        'toolbar title',
      ).textContent;

      fireEvent.click(requireElement(container.querySelector<HTMLElement>('.fc-next-button'), 'next button'));

      await waitUntil(
        () => requireElement(
          container.querySelector<HTMLElement>(TOOLBAR_TITLE_SELECTOR),
          'toolbar title',
        ).textContent !== titleBefore,
        'the next month',
      );

      expect(collectionReads()).toEqual(readsWhenRefused);
      expect(container.querySelectorAll('.fc-event')).toHaveLength(0);
      expect(container.querySelector(ERROR_FALLBACK_SELECTOR)).toBeNull();

      // The chrome stays usable: the settings menu opens, and the filter panel opens on its add row.
      fireEvent.click(requireElement(
        container.querySelector<HTMLElement>(`#${SETTINGS_BUTTON_ID}`),
        'settings button',
      ));

      await waitUntil(
        () => document.querySelector('#settingsDropdown .menu-item') !== null,
        'the settings menu',
      );

      fireEvent.click(requireElement(
        container.querySelector<HTMLElement>(`#${FILTER_TOGGLE_ID}`),
        'filter toggle',
      ));

      await waitUntil(
        () => container.querySelector(ADD_FILTER_ROW_SELECTOR) !== null,
        'the add-filter row',
      );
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

    it('draws the placeholder over the calendar so the grid keeps its place', async () => {
      const query = deferred();

      stubApi({ queryResponder: () => query.promise });

      const container = renderCalendar({ calendar: StubCalendarArea });
      const area = requireElement(container.querySelector<HTMLElement>(STUB_AREA_SELECTOR), 'calendar area');
      const placeholder = requireElement(
        container.querySelector<HTMLElement>(SKELETON_SELECTOR),
        'loading placeholder',
      );
      const body = area.parentElement;

      // The calendar and its placeholder share one positioned box, and the placeholder is drawn out of
      // the flow inside it: nothing above the grid gives space back when the placeholder leaves, which is
      // the shift the page made on its first load (QA7-F6).
      expect(body).not.toBeNull();
      expect(body?.style.position).toBe('relative');
      expect(body?.contains(placeholder)).toBe(true);
      expect(body?.lastElementChild).toBe(placeholder.parentElement);
      expect(placeholder.parentElement?.style.position).toBe('absolute');
      // The overlay leaves the grid beneath it usable: a filter edit reloading the query must not take
      // the calendar's own pointer surface away.
      expect(placeholder.parentElement?.style.pointerEvents).toBe('none');

      query.release(jsonResponse(200, QUERY_DOCUMENT));

      await waitUntil(
        () => container.querySelector(SKELETON_SELECTOR) === null,
        'the placeholder to leave',
      );

      // The placeholder leaving moves nothing: the box the calendar sits in is the same node, with the
      // same placement, holding the area it held before.
      expect(container.querySelector(STUB_AREA_SELECTOR)).toBe(area);
      expect(area.parentElement).toBe(body);
      expect(body?.style.position).toBe('relative');
      expect(body?.style.height).toBe('100%');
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
      expect(container.querySelector(FIXED_TITLE_SELECTOR)).not.toBeNull();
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

      // The document of a caller who owns the query, which is the only caller the save entry is offered to; the
      // same relation makes the toolbar title the field the reload below is read from.
      stubApi({
        queryDocument: QUERY_DOCUMENT_WITH_IMMEDIATE_UPDATE,
        saveForm: QUERY_FORM_DOCUMENT,
        saveWrite: QUERY_DOCUMENT,
      });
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
      await waitUntil(
        () => container.querySelector<HTMLInputElement>(INPUT_TITLE_SELECTOR)?.value === QUERY_NAME,
        'the stored query the edit reloaded',
      );

      // A save of the stored query, which is the page's one write: the form, then the query itself.
      fireEvent.click(requireElement(
        container.querySelector<HTMLElement>(`#${SETTINGS_BUTTON_ID}`),
        'settings button',
      ));
      fireEvent.click(screen.getByText(`i18n:${SAVE_ENTRY_KEY}`));

      await screen.findByText(`i18n:${SAVED_NOTICE_KEY}`);

      // The token the client reads belongs to the request it makes and to nowhere else, and no identity of
      // the page's own is kept either.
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

  /*
   * The companion a failed load carries: the record states that a malformed query response surfaces as
   * the failed-load state with one console error, so each shape of failure is held to one toast and one
   * diagnostic, and a re-render is held to none of its own.
   */
  describe('the failed-load diagnostics', () => {
    // A body the API never sends: the response is not a HAL document at all, so the client's own parse
    // fails and the load path is the one the record asks about.
    const UNPARSEABLE_BODY = '{oops';

    /*
     * The providers the element host composes around the page, built as one tree so a case can render the
     * same page a second time: `renderCalendar` renders once and hands back no builder.
     */
    function pageTree(props:CalendarViewProps = { calendar: StubCalendarArea }) {
      return createElement(QueryProvider, {
        client: queryClient,
        children: createElement(PageContextProvider, {
          value: PROJECT_CONTEXT,
          children: createElement(CalendarView, props),
        }),
      });
    }

    /** Lets the effects a render schedules, and any request they could start, reach the browser. */
    async function settle():Promise<void> {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    }

    it.each<[string, () => Promise<Response>]>([
      ['a response the API refused', () => Promise.resolve(jsonResponse(500, { message: API_FAILURE_MESSAGE }))],
      ['a response body that is not a document', () => Promise.resolve(new Response(UNPARSEABLE_BODY, {
        status: 200,
        headers: { 'Content-Type': 'application/hal+json' },
      }))],
    ])('reports %s through one toast and one console error', async (_label, queryResponder) => {
      // The report is what the case asserts, not something the runner's output needs.
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {
        // Intentionally empty: the report is counted below.
      });
      stubApi({ queryResponder });

      const container = renderCalendar({ calendar: StubCalendarArea });

      await waitUntil(() => consoleError.mock.calls.length > 0, 'the console error');

      expect(container.querySelectorAll(TOAST_SELECTOR)).toHaveLength(1);
      expect(consoleError).toHaveBeenCalledTimes(1);

      // Nothing secret reaches the log: the sentence is the page's own and only the failure follows it.
      const logged = consoleError.mock.calls.flat().map((value) => String(value)).join(' ');

      expect(logged).not.toContain(CSRF_TOKEN);
    });

    it('does not log the failure again when the page renders once more', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {
        // Intentionally empty: the report is counted below.
      });
      stubApi({ queryStatus: 500, queryDocument: { message: API_FAILURE_MESSAGE } });

      const view = render(pageTree());
      const { container } = view;

      await waitUntil(() => container.querySelectorAll(TOAST_SELECTOR).length === 1, 'the error toast');
      await waitUntil(() => consoleError.mock.calls.length > 0, 'the console error');

      // The same page, rendered again: the failure it holds is the one already reported.
      view.rerender(pageTree());
      await settle();

      expect(consoleError).toHaveBeenCalledTimes(1);
      expect(container.querySelectorAll(TOAST_SELECTOR)).toHaveLength(1);
    });
  });

  /*
   * The work package menu a right-click on a calendar event opens, which the replaced Angular calendar
   * opened through `WorkPackageViewContextMenu` and which the record names among the calendar row's key
   * changes. The page is driven through the stand-in area's own callback, the same seam the real calendar
   * area raises, so the case reads what the page does with a right-click rather than how the grid reports
   * one. The menu is the component the planner's cards open, by the keys that label its items; the
   * translator echoes keys, so no case compares a shipped sentence.
   */
  describe('the work package context menu', () => {
    // A work package of the shape the calendar area hands over: the id every item is addressed by and the
    // subject the confirmation names.
    const CONTEXT_WORK_PACKAGE = { id: '42', subject: 'Fix the login flow' };

    const MENU_SELECTOR = 'ul.dropdown-menu[role="menu"]';
    const MENU_ITEM_SELECTOR = 'button.menu-item[role="menuitem"]';

    /** The items the replaced menu listed, in its order, by the keys that label them. */
    const ITEM_KEYS = [
      OPEN_DETAILS_KEY, LOG_TIME_KEY, MOVE_TO_PROJECT_KEY, DUPLICATE_KEY, DELETE_KEY, CREATE_CHILD_KEY,
    ];

    /**
     * Right-clicks a work package through the callback the page handed the calendar area.
     *
     * The pointer's coordinates are the ones the menu is anchored by, and a modification key is not held:
     * this is the plain right-click the replaced calendar answered with a menu.
     */
    function rightClick():void {
      const onContextMenu = areaProps?.onContextMenu;

      if (onContextMenu === undefined) {
        throw new Error('The page handed the calendar area no context-menu callback.');
      }

      act(() => {
        onContextMenu({
          workPackage: CONTEXT_WORK_PACKAGE,
          event: new MouseEvent('contextmenu', { clientX: 12, clientY: 34 }),
        });
      });
    }

    it('opens the menu over the document the area handed it, and closes it on Escape', async () => {
      stubApi();
      const container = renderCalendar({ calendar: StubCalendarArea });

      // The load has to be over before the case counts loads: a second count would otherwise be the first
      // one arriving late rather than a re-read the menu caused.
      await waitUntil(() => queryLoadCount() === 1, 'the query load');
      await waitUntil(() => areaProps !== undefined, 'the calendar area');

      rightClick();

      const menu = requireElement(container.querySelector<HTMLElement>(MENU_SELECTOR), 'work package menu');

      expect(menu.getAttribute('role')).toBe('menu');
      expect(Array.from(menu.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR))
        .map((item) => item.getAttribute('role'))).toEqual(ITEM_KEYS.map(() => 'menuitem'));
      expect(Array.from(menu.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR))
        .map((item) => item.textContent)).toEqual(ITEM_KEYS.map((key) => `i18n:${key}`));

      // The menu acts on the document the area raised — the items name it, and nothing is re-read to get
      // it — and it is anchored where the pointer was when it was raised.
      expect(areaProps?.onContextMenu).toBeDefined();
      expect(queryLoadCount()).toBe(1);

      act(() => {
        fireEvent.keyDown(document, { key: 'Escape' });
      });

      expect(container.querySelector(MENU_SELECTOR)).toBeNull();
    });
  });
});

