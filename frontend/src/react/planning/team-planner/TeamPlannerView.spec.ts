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
 * The Team Planner page, held against the contract the planner's feature specs describe.
 *
 * The page is mounted as the element host mounts it — inside the query client and the page context —
 * and the real `Planner` renders underneath, in the real Chromium this runner uses. So the lanes the
 * cases read are FullCalendar's own `.fc-timeline-lane` nodes, and the chrome they assert beside them
 * is the markup `Pages::TeamPlanner` selects on.
 *
 * What is stubbed is the network, and it is stubbed closed: every address the stub answers belongs to
 * one of the endpoint builders the React tree may reach, and a request to any other address is
 * recorded and fails the case that made it (AAP 0.10.2). Nothing is mocked at the module level, which
 * this browser runner does not support.
 *
 * The viewport is set by the case rather than inherited. The runner's own page is mobile-sized, and
 * the planner drops its side controls below 544px, so the desktop cases state the width they describe
 * and one case states the narrow one.
 *
 * No case asserts a sentence from a locale file: the translator answers with the key, so a title is
 * compared with the key the planner reads rather than with a shipped string.
 *
 * The chrome configuration the page hands the shell is the subject of the rest: the seven filters the
 * planner models itself are never offered as filter rows, the title carries either the stored query's
 * name or the unsaved placeholder, the settings menu holds the query actions and no calendar or table
 * option, the save affordance follows `query_props` in the URL, and a refused query is a toast beside a
 * toolbar that keeps working rather than a page that does not render.
 */

import {
  act, cleanup, fireEvent, render, waitFor,
} from '@testing-library/react';
import { createElement } from 'react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import {
  defaultQueryPath, queryFormPath, queryPath,
} from '../api/endpoints';
import { ToastProvider } from '../components/Toast';
import { PageContextProvider } from '../context/pageContext';
import type { PageContext } from '../context/pageContext';
import { parseQueryProps, serializeQueryProps } from '../query/useQueryProps';
import { QueryProvider, createQueryClient } from '../state/QueryProvider';
import type { QueryClient } from '../state/QueryProvider';
import { TEAM_PLANNER_HIDDEN_FILTERS, TeamPlannerView, breadcrumbItemsFor, canUpdateQueryFrom } from './TeamPlannerView';

// Every value below is synthetic. The token only has to be a string the page's meta tag can hold.
const LOCALE = 'en';
const CSRF_TOKEN = 'test-csrf-token';
const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';
const HAL_ACCEPT = 'application/hal+json';

// The page the view is mounted on. Neither the paths nor the project are API addresses: both describe
// the Rails page the element is rendered into.
const PROJECT_ID = '42';
const PROJECT_IDENTIFIER = 'demo';
const PROJECT_NAME = 'Demo project';
const SAVED_PLANNER_PATH = `/projects/${PROJECT_IDENTIFIER}/team_planners/7`;
const UNSAVED_PLANNER_PATH = `/projects/${PROJECT_IDENTIFIER}/team_planners/new`;
const PROJECT_HREF = `/projects/${PROJECT_IDENTIFIER}`;
const PLANNER_INDEX_HREF = `${PROJECT_HREF}/team_planners`;
const PROJECT_API_HREF = `/api/v3/projects/${PROJECT_ID}`;

const QUERY_ID = 7;
const QUERY_NAME = 'My team planner';

/**
 * The addresses the page reads a query from besides the stored one.
 *
 * A page whose path names no query loads the project's default query, which is the document the
 * unsaved planner is built on; the form it then reads its filter schemas from is the create form the
 * stored planner's own `update` link would name for a new record.
 */
const DEFAULT_QUERY_PATH = pathnameOf(defaultQueryPath(undefined, PROJECT_IDENTIFIER));
const QUERY_FORM_PATH = queryFormPath();

// The two assignees the saved planner names, and the addressing a lane identifies them by.
const ASSIGNEE_IDS = ['7', '8'];
const ASSIGNEE_NAMES = ['Bernd', 'Devs'];
const ASSIGNEE_HREFS = ASSIGNEE_IDS.map((id) => `/api/v3/users/${id}`);

// The principal an assignee change adds, and the one its removal takes away again.
const NEW_ASSIGNEE_ID = '24';
const NEW_ASSIGNEE_NAME = 'Tessa';
const NEW_ASSIGNEE_HREF = `/api/v3/users/${NEW_ASSIGNEE_ID}`;

/*
 * The width the planner's own mobile branch is decided by, as `DeviceService#isMobile` counted it: the
 * side controls are dropped below 544px. The runner's page is 414px wide, so each desktop case states
 * the desktop width it describes.
 */
const DESKTOP_WIDTH = 1280;
const MOBILE_WIDTH = 414;

// The window the planner is opened on, as the URL carries it: the date and the view the view state owns.
const WINDOW_DATE = '2026-01-05';
const WINDOW_VIEW = 'resourceTimelineWeek';

// The selectors the planner's page object drives.
const TITLE_INPUT_SELECTOR = '.editable-toolbar-title--input';
const SETTINGS_TRIGGER_SELECTOR = '#work-packages-settings-button';
const FILTER_TOGGLE_SELECTOR = '#work-packages-filter-toggle-button';
const SEARCH_INPUT_SELECTOR = '#filter-by-text-input';
const ADD_EXISTING_TOGGLE = '[data-test-selector="op-team-planner--add-existing-toggle"]';
const ADD_EXISTING_TOGGLE_CLASS = '.op-team-planner--add-existing-toggle';
const ADD_EXISTING_PANE = '[data-test-selector="add-existing-pane"]';
const VIEW_SELECT_TRIGGER = '[data-test-selector="op-team-planner--view-select-dropdown"]';
const PLANNER_GRID = '.op-team-planner';
const PLANNER_GRID_WITH_PANE = 'op-team-planner_with_left_side_pane';
const PLANNER_FOOTER = '[data-test-selector="op-team-planner-footer"]';
const FOOTER_ADD_ASSIGNEE = '[data-test-selector="tp-assignee-add-button"]';
const PLANNER_CALENDAR_PANE = '[data-test-selector="op-team-planner--calendar-pane"]';
const EMPTY_STATE = '.op-team-planner--no-data';
const CONTAINER_SELECTOR = '.work-packages-partitioned-query-space--container';
const LANE_SELECTOR = '.fc-timeline-lane[data-resource-id]';
const TITLE_FIXED_SELECTOR = '.editable-toolbar-title--fixed';
const SAVE_AFFORDANCE_SELECTOR = '.editable-toolbar-title--save';
const SETTINGS_MENU_SELECTOR = '#settingsDropdown';
const MENU_ITEM_SELECTOR = '#settingsDropdown .menu-item';
const CONTENT_COLUMN_SELECTOR = '.work-packages-partitioned-page--content-left';
const CONTENT_RIGHT_SELECTOR = '.work-packages-partitioned-page--content-right';
const BREADCRUMB_ITEM_SELECTOR = '.op-breadcrumbs--items > li';
const BREADCRUMB_CURRENT_SELECTOR = '.op-breadcrumbs--current';
const FILTER_FORM_CONTENT_SELECTOR = '#query_form_content';
const APPLIED_FILTER_ROW_SELECTOR = 'li.op-query-filter';
// The panel's container, marked once the query it describes has answered: the modifier the view drops
// while a read is in flight, so a case can wait for the read a change caused to have settled.
const FILTER_CONTAINER_LOADED_SELECTOR = '.work-packages--filters-optional-container.-loaded';
// The select the add-filter row renders is a hosted Angular element, whose `data-id` carries the JSON
// encoding the template gives every option, so the row itself is the way to name it.
const ADD_FILTER_SELECTOR = 'li.advanced-filters--add-filter opce-autocompleter';
const ERROR_BOUNDARY_SELECTOR = '.op-planning-error';

// The keys the page reads, compared as keys because the translator answers with them.
const UNSAVED_TITLE_KEY = 'js.team_planner.unsaved_title';
const TEAM_PLANNERS_LABEL_KEY = 'js.team_planner.label_team_planner_plural';
const ADD_EXISTING_TITLE_KEY = 'js.team_planner.add_existing_title';

/*
 * The entries of the settings menu, as keys: the planner offers the query actions and, unlike the
 * calendar, neither the sharing entry nor the table configuration the work package list keeps.
 */
const SAVE_KEY = 'js.toolbar.settings.save';
const SAVE_AS_KEY = 'js.toolbar.settings.save_as';
const SHARE_CALENDAR_KEY = 'js.toolbar.settings.share_calendar';
const CONFIGURE_VIEW_KEY = 'js.toolbar.settings.configure_view';

// The filter whose values are plain text, kept apart from the seven the planner models itself.
const PLAIN_FILTER_ID = 'subject';

// A query name carrying markup and a handler. Nothing in these views may put it into the DOM as HTML.
const PWNED_FLAG = '__pwned';
const HOSTILE_TEXT = `<img src=x onerror=window.${PWNED_FLAG}=true><b>bold</b>`;

// The headline a refused request answers with. The toast has to carry this very string, because the
// views report what the API said and never compose a sentence of their own.
const API_ERROR_MESSAGE = 'The request could not be answered.';

// The key a refused read falls back on when the API states no message of its own, read as a key
// because the translator answers with it.
const FAILURE_KEY = 'js.hal.error.general';

/*
 * The settings the page is opened with, pinned as the payload the address carries rather than built
 * with the serializer: a refused change has to put this very value back, and a value the case derived
 * from the code under test could agree with a defective restore.
 */
const PREVIOUS_PROPS_JSON = '{"f":[{"n":"subject","o":"**","v":["Body"]}]}';

// The term typed into the filter panel's search field, which is the one edit this page offers without
// a filter schema.
const SEARCH_TERM = 'Fix';
// The filter that field writes, as the query payload names it.
const SEARCH_FILTER_NAME = 'search';
// The control that drops a filter row from the panel, which is the edit the removal case makes.
const FILTER_REMOVE_SELECTOR = '.advanced-filters--remove-filter button';
// The message a refusal the API states reaches the toast with, reported beside that filter's name.
const REFUSAL_MESSAGE = 'The filter could not be applied.';

// A planner has to be built, laid out and filled from four answers, in a browser, on a host that runs
// many suites at once. Generous on purpose: it bounds a hang, it does not police a slow answer.
const WAIT_TIMEOUT_MS = 20_000;

// The translator every case runs against, answering with the key so nothing depends on a shipped string.
const tMock = vi.fn((key:string) => key);

/** One response body, as the API serves it. */
function jsonResponse(status:number, body:unknown):Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': HAL_ACCEPT },
  });
}

/** A HAL collection document holding the given elements. */
function collection(elements:unknown[]):unknown {
  return { count: elements.length, total: elements.length, _embedded: { elements } };
}

/** The address a `fetch` call was made to. */
function urlOf(input:unknown):string {
  if (typeof input === 'string') {
    return input;
  }

  if (input instanceof URL) {
    return input.href;
  }

  if (input instanceof Request) {
    return input.url;
  }

  throw new Error('The request carried no address.');
}

/** The pathname of an address, with the query string left to the case that derives it. */
function pathnameOf(url:string):string {
  return new URL(url, window.location.origin).pathname;
}

/**
 * One filter of a query document: its name, its operator and — for a filter whose values are
 * resources — the links the API publishes those values as.
 */
function assigneeQueryFilter():unknown {
  return {
    _type: 'AssigneeQueryFilter',
    name: 'assignee',
    _links: {
      filter: { href: '/api/v3/queries/filters/assignee', title: 'Assignee' },
      operator: { href: '/api/v3/queries/operators/%3D', title: 'is' },
      values: ASSIGNEE_IDS.map((id, index) => ({ href: ASSIGNEE_HREFS[index], title: ASSIGNEE_NAMES[index] })),
    },
  };
}

/** The saved query the planner page shows, with the assignees it draws lanes for. */
function savedQueryDocument():unknown {
  return {
    _type: 'Query',
    id: QUERY_ID,
    name: QUERY_NAME,
    _links: {
      self: { href: `/api/v3/queries/${QUERY_ID}` },
      updateImmediately: { href: `/api/v3/queries/${QUERY_ID}`, method: 'patch' },
      project: { href: PROJECT_API_HREF, title: PROJECT_NAME },
    },
    filters: [assigneeQueryFilter()],
  };
}

/** A saved query without filters, which is the state a filter edit is made from. */
function unfilteredQueryDocument():unknown {
  return { ...(savedQueryDocument() as Record<string, unknown>), filters: [] };
}

/**
 * The default query a page that names no stored one is built on, as the project-scoped endpoint
 * answers it: a query the API has not stored, carrying no filter and no name of its own.
 *
 * The `updateImmediately` link is what the API publishes on such a document for a user who may create
 * a query — its address names the record a save would create, which is why it ends where it does.
 */
function defaultQueryDocument():unknown {
  return {
    _type: 'Query',
    id: null,
    name: null,
    _links: {
      self: { href: defaultQueryPath({ pageSize: 0 }, PROJECT_IDENTIFIER) },
      project: { href: PROJECT_API_HREF, title: PROJECT_NAME },
      update: { href: QUERY_FORM_PATH, method: 'post' },
      updateImmediately: { href: queryPath(''), method: 'patch' },
    },
    filters: [],
  };
}

/** One filter a query applies: its name in the filter link, its operator, and one text value. */
function filterDocument(id:string):unknown {
  return {
    values: ['x'],
    _links: {
      filter: { href: `/api/v3/queries/filters/${id}`, title: `Filter ${id}` },
      operator: { href: '/api/v3/queries/operators/%3D', title: 'is' },
    },
  };
}

/**
 * The `status` filter a planner stores: every status, published as a plain `values` list because the
 * filter is on a primitive rather than on records.
 */
function statusQueryFilter():unknown {
  return {
    _type: 'StatusQueryFilter',
    name: 'Status',
    values: [],
    _links: {
      filter: { href: '/api/v3/queries/filters/status', title: 'Status' },
      operator: { href: '/api/v3/queries/operators/%2A', title: 'all' },
    },
  };
}

/**
 * The query a saved planner shows when a case is about a write: the visibility the query stores and
 * the two filters it applies, in the shape the API renders them.
 *
 * A page whose URL carries no `query_props` renders this document, so it is also the only statement
 * of the filter set a change made there has to amend.
 */
function assigneeWriteQueryDocument():unknown {
  return {
    _type: 'Query',
    id: QUERY_ID,
    name: QUERY_NAME,
    public: true,
    _links: {
      self: { href: `/api/v3/queries/${QUERY_ID}` },
      updateImmediately: { href: `/api/v3/queries/${QUERY_ID}`, method: 'patch' },
      project: { href: PROJECT_API_HREF, title: PROJECT_NAME },
      update: { href: `${queryPath(QUERY_ID)}/form`, method: 'post' },
    },
    filters: [statusQueryFilter(), assigneeQueryFilter()],
  };
}

/**
 * One filter a query form publishes, in the shape the form carries it.
 *
 * Neither the element nor a `name` property names the filter it describes: the filter is the single
 * allowed value of the element's own `filter` property, carrying its link and its human name. The
 * operators the filter accepts are the allowed values of `operator`, and the values each operator
 * takes are described under the dependency keyed by that operator's href.
 */
function filterSchema(id:string):unknown {
  const operatorHref = '/api/v3/queries/operators/%3D';

  return {
    filter: {
      _links: { allowedValues: [{ href: `/api/v3/queries/filters/${id}`, title: `Filter ${id}` }] },
    },
    operator: { _links: { allowedValues: [{ href: operatorHref, title: 'is' }] } },
    _dependencies: [{ on: 'operator', dependencies: { [operatorHref]: { values: { type: 'String' } } } }],
  };
}

/**
 * The filters the query form publishes: every filter the planner hides as a row, plus the one plain
 * filter the panel does offer.
 *
 * Publishing the hidden ones too is what makes the panel cases about the view's hidden list rather than
 * about a form that happened to omit them.
 */
const PUBLISHED_FILTER_IDS:string[] = [...TEAM_PLANNER_HIDDEN_FILTERS, PLAIN_FILTER_ID];

/**
 * The answer `POST /api/v3/queries/:id/form` gives.
 *
 * The embedded schema is what the panel reads the filters it may add from; the payload and the
 * `commit` action are what a save reads, the payload being the settings the API projected from the
 * ones the request carried.
 */
function filterFormDocument():unknown {
  return {
    _type: 'Query',
    _embedded: {
      schema: {
        _embedded: {
          filtersSchemas: {
            _embedded: { elements: PUBLISHED_FILTER_IDS.map((id) => filterSchema(id)) },
          },
        },
      },
      payload: { name: QUERY_NAME },
    },
    _links: { commit: { href: queryPath(QUERY_ID), method: 'patch' } },
  };
}

/** A stored query applying the given filters, in the shape the API renders them. */
function filteredQueryDocument(applied:string[]):unknown {
  return {
    _type: 'Query',
    id: QUERY_ID,
    name: QUERY_NAME,
    _links: {
      self: { href: `/api/v3/queries/${QUERY_ID}` },
      updateImmediately: { href: `/api/v3/queries/${QUERY_ID}`, method: 'patch' },
      project: { href: PROJECT_API_HREF, title: PROJECT_NAME },
      update: { href: `${queryPath(QUERY_ID)}/form`, method: 'post' },
    },
    filters: applied.map((id) => filterDocument(id)),
  };
}

/**
 * A stored query the API publishes no update action for.
 *
 * The link's absence is the whole of the permission answer, so the page has to fall back to the plain
 * title branch and withhold the settings button.
 */
function readOnlyQueryDocument():unknown {
  return {
    _type: 'Query',
    id: QUERY_ID,
    name: QUERY_NAME,
    _links: { self: { href: `/api/v3/queries/${QUERY_ID}` } },
  };
}

/** The query whose name carries markup, which every place showing it has to render as text. */
function hostileQueryDocument():unknown {
  return {
    _type: 'Query',
    id: QUERY_ID,
    name: HOSTILE_TEXT,
    _links: {
      self: { href: `/api/v3/queries/${QUERY_ID}` },
      updateImmediately: { href: `/api/v3/queries/${QUERY_ID}`, method: 'patch' },
    },
  };
}

/** The principals document a lookup by id answers with. */
function principalsDocument():unknown {
  return collection(ASSIGNEE_IDS.map((id, index) => ({
    _type: 'User',
    id: Number(id),
    name: ASSIGNEE_NAMES[index],
    _links: { self: { href: ASSIGNEE_HREFS[index], title: ASSIGNEE_NAMES[index] } },
  })));
}

/** The working week the planner shades by, as `GET /api/v3/days/week` reports it. */
const WEEKDAYS = [
  { day: 1, working: true },
  { day: 2, working: true },
  { day: 3, working: true },
  { day: 4, working: true },
  { day: 5, working: true },
  { day: 6, working: false },
  { day: 7, working: false },
];

/**
 * The page the view is mounted on, injected rather than written into the document: the element host
 * reads the same description from the page's meta tags, and injecting it keeps this spec from
 * depending on a layout it is not testing.
 */
const PAGE_CONTEXT:PageContext = {
  project: { id: PROJECT_ID, identifier: PROJECT_IDENTIFIER, name: PROJECT_NAME },
  currentUser: {
    id: '1', name: 'Dev', loggedIn: true, timeZone: 'UTC',
  },
  locale: { locale: LOCALE, firstDayOfWeek: 1, firstWeekOfYear: 1 },
  globalMode: false,
};

/**
 * The addresses the stub was asked for that no builder produces.
 *
 * A throw out of `fetch` is classified into a typed error the case may not inspect, so a stray
 * request is recorded here as well and the surrounding `afterEach` fails the case that left one
 * behind. That record is the closure check of AAP 0.10.2.
 */
const unexpectedRequests:string[] = [];

/** One request the view issued, with the method and the body it carried. */
interface ApiRequest {
  url:string;
  method:string;
  body:unknown;
}

interface ApiStub {
  /** Every request the view issued, in order, duplicates included. */
  urls():string[];
  /** The same requests, with the method and the body each of them carried. */
  requests():ApiRequest[];
  /**
   * Answer the next query read the page issues with a body it cannot read.
   *
   * The case of a change the server rejects: every read before it was answered, and the one the change
   * caused is not, after which the page reads the settings it puts back as usual.
   */
  refuseNextQueryRead():void;
  /**
   * Answer the next query read with a refusal the API put a message on.
   *
   * The other shape a rejected change takes: the server states why, so the toast has a message of its
   * own and the view still has to say which filter the change was about.
   */
  refuseNextQueryReadWithMessage(message:string):void;
}

/** The body a request carried, decoded, or `undefined` when it carried none. */
function requestBodyOf(body:unknown):unknown {
  if (typeof body !== 'string') {
    return body;
  }

  return JSON.parse(body) as unknown;
}

/**
 * Answers the address families the page may reach and rejects anything else.
 *
 * The families are matched by path prefix rather than by a spelled-out URL: a query carries the window
 * and the settings the case derives, so pinning a whole address here would only repeat the builder
 * under test. What the prefixes do fix is the set of addresses the view may reach at all.
 */
function stubApi(options?:{
  query?:unknown;
  queryStatus?:number;
  principals?:unknown;
  principalsStatus?:number;
  filterForm?:unknown;
  /**
   * The query document held back until the case settles it.
   *
   * The query is the answer the page draws its timeline from, so holding it is the only way to read the
   * page between its first paint and the document arriving. Every other family answers as it stands.
   */
  queryHeldUntil?:Promise<void>;
}):ApiStub {
  const queryBody = options?.query ?? savedQueryDocument();
  const queryStatus = options?.queryStatus ?? 200;
  const principalsBody = options?.principals ?? principalsDocument();
  const principalsStatus = options?.principalsStatus ?? 200;
  // How many query reads a case has asked to see refused; every other read is answered as stubbed.
  let queryReadsToRefuse = 0;
  // The message a refused read answers with, when the case wants the API to have said something.
  let queryRefusalMessage:string|undefined;

  const fetchMock = vi.fn((input:unknown, init?:RequestInit):Promise<Response> => {
    const url = urlOf(input);
    const path = pathnameOf(url);
    const method = (init?.method ?? 'GET').toUpperCase();

    if (path === '/api/v3/days/week') {
      return Promise.resolve(jsonResponse(200, collection(WEEKDAYS)));
    }

    if (path === '/api/v3/days/non_working') {
      return Promise.resolve(jsonResponse(200, collection([])));
    }

    if (path === '/api/v3/principals') {
      return Promise.resolve(jsonResponse(principalsStatus, principalsBody));
    }

    // The status list the cards read their closed treatment from. Nothing here is closed, so every card
    // keeps the treatment of an open work package.
    if (path === '/api/v3/statuses') {
      return Promise.resolve(jsonResponse(200, collection([])));
    }

    // The lanes' assignability, asked as the timeline fills. No case here drags a card, so the answer
    // can name nobody: no lane is marked, and the request itself is the only thing the view makes of it.
    if (path === '/api/v3/capabilities') {
      return Promise.resolve(jsonResponse(200, collection([])));
    }

    // A page whose path names no stored query loads the project's default one. The path is matched
    // without its query string: the settings the URL carries are the case's to derive, and pinning a
    // whole address here would only repeat the builder under test.
    if (path === DEFAULT_QUERY_PATH) {
      return Promise.resolve(jsonResponse(200, defaultQueryDocument()));
    }

    // Read before the query family below, whose prefix it also matches: the panel asks for the form
    // the query document links to, which the route answers with `post` alone.
    if (method === 'POST' && path.endsWith('/form')) {
      return Promise.resolve(jsonResponse(200, options?.filterForm ?? filterFormDocument()));
    }

    if (path.startsWith('/api/v3/queries/')) {
      // A case that asked for a refusal gets it on the next read, once, and it is the malformed answer
      // the failed-load state exists for: the read the change caused is the one the page cannot read,
      // and the settings it puts back are read again as usual.
      if (method === 'GET' && queryReadsToRefuse > 0) {
        queryReadsToRefuse -= 1;

        if (queryRefusalMessage !== undefined) {
          return Promise.resolve(jsonResponse(500, {
            _type: 'Error',
            message: queryRefusalMessage,
          }));
        }

        return Promise.resolve(new Response('{not json', {
          status: 200,
          headers: { 'Content-Type': HAL_ACCEPT },
        }));
      }

      return (options?.queryHeldUntil ?? Promise.resolve()).then(() => jsonResponse(queryStatus, queryBody));
    }

    if (path === `/api/v3/projects/${PROJECT_ID}/work_packages` || path === '/api/v3/work_packages') {
      return Promise.resolve(jsonResponse(200, collection([])));
    }

    unexpectedRequests.push(url);

    return Promise.reject(new Error(`Unexpected request: ${url}`));
  });

  vi.stubGlobal('fetch', fetchMock);

  const calls = ():[unknown, RequestInit|undefined][] => fetchMock.mock.calls as [unknown, RequestInit|undefined][];

  return {
    urls: () => calls().map(([input]) => urlOf(input)),
    requests: () => calls().map(([input, init]) => ({
      url: urlOf(input),
      method: (init?.method ?? 'GET').toUpperCase(),
      body: requestBodyOf(init?.body),
    })),
    refuseNextQueryRead: () => {
      queryReadsToRefuse += 1;
    },
    refuseNextQueryReadWithMessage: (message:string) => {
      queryReadsToRefuse += 1;
      queryRefusalMessage = message;
    },
  };
}

/**
 * The height the page's layout gives the planner.
 *
 * No stylesheet is loaded in this runner and the grid sizes itself against its parent, so without a
 * height FullCalendar's timeline measures zero and never reports the window it draws — which is what
 * the lane and work package requests wait for. The rules pin the height the page supplies.
 */
function installLayoutStyle():HTMLStyleElement {
  const style = document.createElement('style');
  style.textContent = [
    '.op-team-planner { height: 700px; }',
    '.op-team-planner--calendar-pane { display: flex; flex-direction: column; height: 700px; }',
    'full-calendar.op-team-planner--calendar { height: 700px; overflow: auto; }',
  ].join('\n');
  document.head.append(style);

  return style;
}

/**
 * The width the planner reads.
 *
 * `window.innerWidth` is the only source of the mobile branch and a real browser page cannot be
 * resized from a case, so the property is replaced for the life of one case and restored afterwards.
 */
function setViewportWidth(width:number):void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
}

/** The descriptor `innerWidth` had before the cases replaced it, restored by the teardown. */
let innerWidthDescriptor:PropertyDescriptor|undefined;

/** The client one mount owns. */
let queryClient:QueryClient;

/**
 * Mounts the page inside the providers a host composes above it: the query client it owns, the page
 * context it read from the document, and a toast provider.
 *
 * The view composes a boundary and a toast provider of its own, so the page is rendered inside both
 * layers — which is what the element host builds — and the messages it reports are the markup the
 * feature specs select on.
 */
function mountView():ReturnType<typeof render> {
  return render(createElement(QueryProvider, {
    client: queryClient,
    children: createElement(PageContextProvider, {
      value: PAGE_CONTEXT,
      children: createElement(ToastProvider, {
        children: createElement(TeamPlannerView),
      }),
    }),
  }));
}

/** An element the case requires to be there, or a failure naming what is missing. */
function requireElement<T extends Element>(element:T|null, description:string):T {
  if (element === null) {
    throw new Error(`The page rendered no ${description}.`);
  }

  return element;
}

/** A promise the case settles itself, which is how one answer is held back until the page is read. */
function deferred():{ promise:Promise<void>; resolve:() => void } {
  let settle:() => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    settle = resolve;
  });

  return { promise, resolve: settle };
}

/**
 * Waits until a condition holds, without asserting.
 *
 * A case keeps every `expect` it makes, so a failure names the value it saw; this only waits for the
 * DOM the planner builds asynchronously and reports the condition it was waiting for.
 */
async function waitUntil(condition:() => boolean, description:string):Promise<void> {
  await waitFor(() => {
    if (!condition()) {
      throw new Error(`Timed out waiting for ${description}.`);
    }
  }, { timeout:WAIT_TIMEOUT_MS });
}

/** The principals the lane headers were handed, read back from the input they serialise. */
function laneHeaderPrincipals(root:ParentNode):string[] {
  return [...root.querySelectorAll('.fc-resource [data-principal]')]
    .map((element) => (JSON.parse(element.getAttribute('data-principal') ?? '{}') as { name?:string }).name ?? '');
}

/** The message the page reported through the toast of one type. */
function toastText(container:HTMLElement, type:'success'|'error'):string {
  return [...container.querySelectorAll<HTMLElement>(`.op-toast.-${type}`)]
    .map((toast) => toast.textContent ?? '')
    .join('\n');
}

/** Opens the filter panel the way the filter page object does, and returns it. */
function openFilterPanel(container:HTMLElement):HTMLElement {
  fireEvent.click(requireElement(container.querySelector<HTMLElement>(FILTER_TOGGLE_SELECTOR), 'filter toggle'));

  return requireElement(container.querySelector<HTMLElement>(FILTER_FORM_CONTENT_SELECTOR), 'filter panel');
}

/** The ids of the filters the panel's add row offers, read off the element that renders the list. */
function addFilterIdsOf(container:HTMLElement):string[] {
  const element = container.querySelector<HTMLElement>(ADD_FILTER_SELECTOR);

  if (element === null) {
    return [];
  }

  const items:unknown = JSON.parse(element.getAttribute('data-items') ?? 'null');

  return Array.isArray(items) ? items.map((item) => String((item as { id?:unknown }).id)) : [];
}

/** The labels of the entries the settings menu lists, in the order it lists them. */
function menuLabelsOf(container:HTMLElement):string[] {
  return [...container.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR)]
    .map((item) => (item.textContent ?? '').trim());
}

/**
 * The first recorded request `select` accepts, or a failure naming what the case was waiting for: a
 * write that never happened then fails on the lookup instead of on an unrelated assertion downstream.
 */
function firstRequest(api:ApiStub, select:(request:ApiRequest) => boolean, description:string):ApiRequest {
  const request = api.requests().find(select);

  if (request === undefined) {
    throw new Error(`The page issued no ${description}.`);
  }

  return request;
}

/** The filter document one request carried, as the `filters` parameter of the settings it stated. */
function filtersOf(request:ApiRequest):unknown {
  const filters = new URL(request.url, window.location.origin).searchParams.get('filters');

  return JSON.parse(filters ?? 'null') as unknown;
}

/**
 * Whether a request stated the settings of the view, which is what the form request of a write carries
 * and what the panel's own form read does not: the panel reads the schemas, so it states none.
 */
function statesTheSettings(request:ApiRequest):boolean {
  return new URL(request.url, window.location.origin).searchParams.has('filters');
}

/** The selector a lane's remove control is addressed by: the id of the principal it removes. */
function removeAssigneeSelector(id:string):string {
  return `[data-qa-remove-assignee="${id}"]`;
}

/**
 * The flag the hostile name would set if any layer put it into the DOM as markup.
 *
 * Read through a dictionary type rather than by property name, so the identifier the payload names is
 * written once, in `HOSTILE_TEXT`.
 */
function windowPwned():boolean|undefined {
  return (window as unknown as Record<string, unknown>)[PWNED_FLAG] as boolean|undefined;
}

/** Clears the flag a case would have set, so it cannot colour the next case's result. */
function clearPwned():void {
  delete (window as unknown as Record<string, unknown>)[PWNED_FLAG];
}

beforeEach(() => {
  // The translator every component of the page reads, including the ones rendered by the cases that
  // assert on a pure function outside the mounted view.
  tMock.mockClear();
  vi.stubGlobal('I18n', { locale:LOCALE, t:tMock });

  innerWidthDescriptor = Object.getOwnPropertyDescriptor(window, 'innerWidth');
  setViewportWidth(DESKTOP_WIDTH);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();

  if (innerWidthDescriptor === undefined) {
    delete (window as unknown as Record<string, unknown>).innerWidth;

    return;
  }

  Object.defineProperty(window, 'innerWidth', innerWidthDescriptor);
});

describe('TeamPlannerView', () => {
  let csrfMeta:HTMLMetaElement;
  let layoutStyle:HTMLStyleElement;
  let hrefBefore:string;

  beforeEach(() => {
    // Every spec file shares one browser page, so a meta tag that outlived its case would sign the
    // next case's requests.
    document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());

    csrfMeta = document.createElement('meta');
    csrfMeta.name = 'csrf-token';
    csrfMeta.content = CSRF_TOKEN;
    document.head.append(csrfMeta);

    layoutStyle = installLayoutStyle();

    // Every case drives the real location, and all spec files share one browser page.
    hrefBefore = window.location.href;

    queryClient = createQueryClient();
    unexpectedRequests.length = 0;
  });

  afterEach(() => {
    cleanup();

    const stray = unexpectedRequests.join(', ');
    unexpectedRequests.length = 0;

    queryClient.clear();
    csrfMeta.remove();
    layoutStyle.remove();
    window.history.replaceState({}, '', hrefBefore);
    clearPwned();

    // Reported by hand rather than with `expect`, which the lint rules keep inside a case: a request
    // to an address no builder produces fails the case that made it, even where the transport turned
    // the stub's rejection into an error state the case did not read.
    if (stray !== '') {
      throw new Error(`A request reached an address no endpoint builder produces: ${stray}`);
    }
  });

  describe('the saved planner', () => {
    it('renders the chrome of the view and one lane per assignee the query names', async () => {
      window.history.replaceState({}, '', SAVED_PLANNER_PATH);

      const api = stubApi();
      const { container } = mountView();

      // The page shell: the split partition the planner is laid out for, and the planner's grid in it.
      const shell = requireElement(container.querySelector(CONTAINER_SELECTOR), 'page shell');
      expect(shell.classList.contains('-split')).toBe(true);
      expect(container.querySelector(PLANNER_GRID)).not.toBeNull();

      // The stored query names the view and the user may change it, so the title is the editable field
      // `Pages::TeamPlanner#expect_title` reads, and the settings menu is offered.
      await waitUntil(
        () => (container.querySelector<HTMLInputElement>(TITLE_INPUT_SELECTOR)?.value ?? '') === QUERY_NAME,
        'the toolbar title to carry the query name',
      );
      expect(container.querySelector(SETTINGS_TRIGGER_SELECTOR)).not.toBeNull();

      // The crumbs point at the project and the planner index the page was opened from; the page
      // itself is the last crumb and links nowhere.
      const crumbHrefs = [...container.querySelectorAll('.op-breadcrumbs a')]
        .map((anchor) => anchor.getAttribute('href'));
      expect(crumbHrefs).toContain(PROJECT_HREF);
      expect(crumbHrefs).toContain(PLANNER_INDEX_HREF);

      // The assignees the query's filter names, resolved to principals and drawn as one lane each. The
      // lane's row and its header are rendered by two different passes, so both are waited for.
      await waitUntil(
        () => ASSIGNEE_NAMES.every((name) => laneHeaderPrincipals(container).includes(name)),
        'both lane headers',
      );

      const laneIds = [...container.querySelectorAll(LANE_SELECTOR)]
        .map((lane) => lane.getAttribute('data-resource-id'))
        .sort();
      expect(laneIds).toEqual([...ASSIGNEE_HREFS].sort());

      // The lookup narrowed by the ids the filter carries, through the endpoint that owns it, and
      // issued once for the page rather than once per lane.
      const principalRequests = api.urls().filter((url) => pathnameOf(url) === '/api/v3/principals');

      expect(principalRequests).toHaveLength(1);

      const filters = new URL(principalRequests[0], window.location.origin).searchParams.get('filters');

      // The document is pinned as the literal the encoder must produce rather than re-encoded with the
      // same helper the view uses, so a defect in `encodeFilters` fails this case instead of cancelling
      // itself out.
      expect(JSON.parse(filters ?? 'null')).toEqual([{ id: { operator: '=', values: ['7', '8'] } }]);
    });
  });

  describe('the unsaved planner', () => {
    it('shows the unsaved title and toggles the add-existing pane without reading a stored query', async () => {
      window.history.replaceState({}, '', UNSAVED_PLANNER_PATH);

      const api = stubApi();
      const { container } = mountView();

      // Neither a query id nor settings are in the URL, so the page is built on the project's default
      // query, whose own update action is what lets the title be edited: the recorded `expect_title`
      // example reads this very field on this very page.
      await waitUntil(
        () => container.querySelector<HTMLInputElement>(TITLE_INPUT_SELECTOR) !== null,
        'the editable title field',
      );
      expect(container.querySelector<HTMLInputElement>(TITLE_INPUT_SELECTOR)?.value).toBe(UNSAVED_TITLE_KEY);

      // The page read the project's default query and no stored one: a planner the API was never asked
      // about is not a planner whose query was invented. The filter panel's form is the one address
      // under the query family the page reaches, and reading a form stores nothing.
      expect(api.urls().filter((url) => pathnameOf(url) === DEFAULT_QUERY_PATH)).not.toHaveLength(0);
      expect(api.urls().filter((url) => pathnameOf(url).startsWith('/api/v3/queries/'))).toEqual([QUERY_FORM_PATH]);

      // Nothing is placed yet, so the page says so and offers the one way in.
      await waitUntil(() => container.querySelector(EMPTY_STATE) !== null, 'the empty state');

      const toggle = requireElement(container.querySelector<HTMLElement>(ADD_EXISTING_TOGGLE), 'add-existing toggle');
      expect(toggle.getAttribute('data-tour-selector')).toBe('op-team-planner--add-existing-toggle');
      // The control is named by its title, which is the label the replaced template carried.
      expect(toggle.getAttribute('title')).toBe(ADD_EXISTING_TITLE_KEY);
      expect(toggle.classList.contains('-active')).toBe(false);
      expect(container.querySelector(VIEW_SELECT_TRIGGER)).not.toBeNull();

      fireEvent.click(toggle);

      await waitUntil(() => container.querySelector(ADD_EXISTING_PANE) !== null, 'the add-existing pane');
      expect(toggle.classList.contains('-active')).toBe(true);
      expect(requireElement(container.querySelector(PLANNER_GRID), 'planner grid')
        .classList.contains(PLANNER_GRID_WITH_PANE)).toBe(true);

      fireEvent.click(toggle);

      await waitUntil(() => container.querySelector(ADD_EXISTING_PANE) === null, 'the pane to close again');
      expect(toggle.classList.contains('-active')).toBe(false);
      expect(requireElement(container.querySelector(PLANNER_GRID), 'planner grid')
        .classList.contains(PLANNER_GRID_WITH_PANE)).toBe(false);
    });

    it('adds an assignee through the lane autocompleter and writes it to the URL', async () => {
      window.history.replaceState({}, '', UNSAVED_PLANNER_PATH);

      stubApi();
      const { container } = mountView();

      await waitUntil(() => container.querySelector(EMPTY_STATE) !== null, 'the empty state');

      fireEvent.click(requireElement(container.querySelector(FOOTER_ADD_ASSIGNEE), 'footer add-assignee control'));

      const completer = await waitFor(
        () => requireElement(container.querySelector<HTMLElement>('opce-autocompleter'), 'assignee search'),
        { timeout:WAIT_TIMEOUT_MS },
      );

      // The hosted element reports the principal it selected; the page turns it into the query's own
      // `assignee` filter, which is where a lane comes from on the next read.
      completer.dispatchEvent(new CustomEvent('change', {
        detail: { id:ASSIGNEE_IDS[0], name:ASSIGNEE_NAMES[0], href:ASSIGNEE_HREFS[0] },
      }));

      await waitUntil(
        () => new URLSearchParams(window.location.search).get('query_props') !== null,
        'the assignee to reach the URL',
      );

      const props = parseQueryProps(new URLSearchParams(window.location.search).get('query_props'));

      // The planner's own defaults are the settings a change is added to, which is what keeps the
      // planner's "every status" filter on the settings it writes: the replaced page encoded the
      // settings the view rendered with, not the table's default query. The visible window is not one
      // of them -- the view adds it to the one request it sends.
      expect(props?.f).toEqual([
        { n:'status', o:'*', v:[] },
        { n:'assignee', o:'=', v:[ASSIGNEE_IDS[0]] },
      ]);

      // The lane that searched closes with the principal it reported: its control goes with it.
      await waitUntil(() => container.querySelector('opce-autocompleter') === null, 'the search lane to close');
    });

    it('drops the side controls on a narrow screen and keeps the planner itself', async () => {
      setViewportWidth(MOBILE_WIDTH);

      window.history.replaceState({}, '', UNSAVED_PLANNER_PATH);
      stubApi();
      const { container } = mountView();

      await waitUntil(() => container.querySelector(EMPTY_STATE) !== null, 'the empty state');

      // The layouts the replaced template rendered only above the threshold.
      expect(container.querySelector(ADD_EXISTING_TOGGLE)).toBeNull();
      expect(container.querySelector(VIEW_SELECT_TRIGGER)).toBeNull();

      // The timeline and its own controls are what a narrow screen keeps.
      expect(container.querySelector(PLANNER_CALENDAR_PANE)).not.toBeNull();
      expect(container.querySelector(PLANNER_FOOTER)).not.toBeNull();
    });
  });

  describe('the side controls beside the timeline', () => {
    it('withholds them until the document the timeline draws has arrived', async () => {
      window.history.replaceState({}, '', SAVED_PLANNER_PATH);

      const heldQuery = deferred();
      stubApi({ queryHeldUntil:heldQuery.promise });

      const { container } = mountView();

      // The query is still in flight, so there is no timeline for the group to sit beside. The planner
      // itself is already painted, which is what makes the absence the gate's rather than the page's:
      // the toggle, the selector its page object drives and the view select are all withheld.
      expect(container.querySelector(PLANNER_CALENDAR_PANE)).not.toBeNull();
      expect(container.querySelector(ADD_EXISTING_TOGGLE_CLASS)).toBeNull();
      expect(container.querySelector(ADD_EXISTING_TOGGLE)).toBeNull();
      expect(container.querySelector(VIEW_SELECT_TRIGGER)).toBeNull();

      await act(async () => {
        heldQuery.resolve();
        await heldQuery.promise;
      });

      // The document has arrived, so the timeline is there and the side controls come with it.
      await waitUntil(
        () => container.querySelector(ADD_EXISTING_TOGGLE) !== null,
        'the add-existing toggle beside the loaded timeline',
      );

      const toggle = requireElement(container.querySelector<HTMLElement>(ADD_EXISTING_TOGGLE), 'add-existing toggle');

      expect(toggle.getAttribute('title')).toBe(ADD_EXISTING_TITLE_KEY);
      expect(container.querySelector(VIEW_SELECT_TRIGGER)).not.toBeNull();
    });
  });

  describe('a refused principal lookup', () => {
    it('reports the API message and keeps the planner usable', async () => {
      window.history.replaceState({}, '', SAVED_PLANNER_PATH);

      stubApi({
        principalsStatus: 500,
        principals: { _type: 'Error', message: API_ERROR_MESSAGE },
      });
      const { container } = mountView();

      await waitUntil(
        () => (container.querySelector('.op-toast--wrapper')?.textContent ?? '').includes(API_ERROR_MESSAGE),
        'the reported failure',
      );

      // The planner is still there: its frame and its own empty state survive a lane that could not be
      // resolved, which is the failed-load state the view promises.
      expect(container.querySelector(PLANNER_FOOTER)).not.toBeNull();
      expect(container.querySelector(EMPTY_STATE)).not.toBeNull();
    });
  });

  describe('a filter edit', () => {
    it('writes the resulting settings to query_props as a history entry, leaving the view state alone', async () => {
      // The page keeps the window it was opened on: the filter write must add its own parameter and
      // leave the two the calendar view state owns exactly as they were.
      window.history.replaceState({}, '', `${SAVED_PLANNER_PATH}?cdate=${WINDOW_DATE}&cview=${WINDOW_VIEW}`);

      stubApi({ query: unfilteredQueryDocument() });
      const { container } = mountView();

      await waitUntil(() => container.querySelector(SETTINGS_TRIGGER_SELECTOR) !== null, 'the chrome');

      const paramsBefore = new URLSearchParams(window.location.search);

      openFilterPanel(container);

      const search = await waitFor(
        () => requireElement(container.querySelector<HTMLInputElement>(SEARCH_INPUT_SELECTOR), 'search field'),
        { timeout:WAIT_TIMEOUT_MS },
      );

      fireEvent.change(search, { target: { value: SEARCH_TERM } });

      // The field settles the term before it writes, and the write reaches the URL this view renders
      // from: the settings live in `query_props`, which is also what shows the save affordance.
      await waitUntil(
        () => new URLSearchParams(window.location.search).get('query_props') !== null,
        'the settings to reach the URL',
      );

      const paramsAfter = new URLSearchParams(window.location.search);

      expect(parseQueryProps(paramsAfter.get('query_props'))?.f)
        .toEqual([{ n:'search', o:'**', v:[SEARCH_TERM] }]);

      // The entry is written in the shape `setViewState` writes, which is what makes browser-back a
      // Turbo restoration visit rather than a silently different history.
      expect(window.history.state).toEqual({ turbo: { restorationIdentifier: expect.any(String) } });
      expect(paramsAfter.get('cdate')).toBe(paramsBefore.get('cdate'));
      expect(paramsAfter.get('cview')).toBe(paramsBefore.get('cview'));
    });

    it('puts the settings it replaced back when the read the change caused is refused', async () => {
      // The page opens on a filter set of its own, which is the set a refused change has to leave behind.
      window.history.replaceState(
        {},
        '',
        `${SAVED_PLANNER_PATH}?query_props=${encodeURIComponent(PREVIOUS_PROPS_JSON)}`,
      );

      const api = stubApi();
      const { container } = mountView();

      await waitUntil(
        () => container.querySelector(FILTER_CONTAINER_LOADED_SELECTOR) !== null,
        'the query the address names to load',
      );

      openFilterPanel(container);

      const search = await waitFor(
        () => requireElement(container.querySelector<HTMLInputElement>(SEARCH_INPUT_SELECTOR), 'search field'),
        { timeout:WAIT_TIMEOUT_MS },
      );

      // The read the search writes is the one the server refuses, and the reads after it are answered:
      // the refusal belongs to the change, not to the page.
      api.refuseNextQueryRead();

      fireEvent.change(search, { target: { value: SEARCH_TERM } });

      // The change really was written first: the query was read with the filter it added.
      await waitUntil(
        () => api.requests().some((request) => JSON.stringify(filtersOf(request)).includes(SEARCH_TERM)),
        'the changed settings to reach the query',
      );

      // Restored: the address carries the settings it carried before the change, as they were written.
      await waitUntil(
        () => new URLSearchParams(window.location.search).get('query_props') === PREVIOUS_PROPS_JSON,
        'the previous settings to be restored',
      );

      // The toast reports the failure the API answered with and names the filter the change rewrote,
      // which is what the user has to act on now that the set it was applied to is back as it was.
      await waitUntil(() => toastText(container, 'error').includes(FAILURE_KEY), 'the refusal to be reported');

      expect(toastText(container, 'error')).toContain(SEARCH_FILTER_NAME);
    });

    it('names the filter it could not apply beside the message the API refused with', async () => {
      window.history.replaceState(
        {},
        '',
        `${SAVED_PLANNER_PATH}?query_props=${encodeURIComponent(PREVIOUS_PROPS_JSON)}`,
      );

      const api = stubApi();
      const { container } = mountView();

      await waitUntil(
        () => container.querySelector(FILTER_CONTAINER_LOADED_SELECTOR) !== null,
        'the query the address names to load',
      );

      openFilterPanel(container);

      const search = await waitFor(
        () => requireElement(container.querySelector<HTMLInputElement>(SEARCH_INPUT_SELECTOR), 'search field'),
        { timeout:WAIT_TIMEOUT_MS },
      );

      // This refusal carries a message of its own, which is the shape every HTTP answer the API refuses
      // takes: the toast prefers it, and the filter the change was about still has to be named.
      api.refuseNextQueryReadWithMessage(REFUSAL_MESSAGE);

      fireEvent.change(search, { target: { value: SEARCH_TERM } });

      await waitUntil(
        () => toastText(container, 'error').includes(SEARCH_FILTER_NAME),
        'the refused filter to be named',
      );

      expect(toastText(container, 'error')).toContain(REFUSAL_MESSAGE);
      expect(toastText(container, 'error')).toContain(SEARCH_FILTER_NAME);
    });

    it('names a filter the change dropped when the read it caused is refused', async () => {
      window.history.replaceState({}, '', SAVED_PLANNER_PATH);

      // The stored query applies the plain filter the panel renders a row for, which is the row this
      // case removes.
      const api = stubApi({ query: filteredQueryDocument([PLAIN_FILTER_ID]) });
      const { container } = mountView();

      await waitUntil(
        () => container.querySelector(FILTER_CONTAINER_LOADED_SELECTOR) !== null,
        'the query the address names to load',
      );

      const panel = openFilterPanel(container);

      const remove = await waitFor(
        () => requireElement(panel.querySelector<HTMLButtonElement>(FILTER_REMOVE_SELECTOR), 'filter remove button'),
        { timeout:WAIT_TIMEOUT_MS },
      );

      // The read the removal writes is the one the server refuses, the way it refuses any change.
      api.refuseNextQueryRead();

      fireEvent.click(remove);

      // The set the change replaced is put back, and the filter it dropped is named: the row it
      // belonged to is back with the restore, so its name is what tells the user what was refused.
      await waitUntil(
        () => toastText(container, 'error').includes(PLAIN_FILTER_ID),
        'the dropped filter to be named',
      );

      expect(new URLSearchParams(window.location.search).get('query_props')).toBeNull();
    });

    it('keeps the settings the change wrote when the read answers, restoring nothing', async () => {
      window.history.replaceState(
        {},
        '',
        `${SAVED_PLANNER_PATH}?query_props=${encodeURIComponent(PREVIOUS_PROPS_JSON)}`,
      );

      const api = stubApi();
      const { container } = mountView();

      await waitUntil(
        () => container.querySelector(FILTER_CONTAINER_LOADED_SELECTOR) !== null,
        'the query the address names to load',
      );

      openFilterPanel(container);

      const search = await waitFor(
        () => requireElement(container.querySelector<HTMLInputElement>(SEARCH_INPUT_SELECTOR), 'search field'),
        { timeout:WAIT_TIMEOUT_MS },
      );

      fireEvent.change(search, { target: { value: SEARCH_TERM } });

      await waitUntil(
        () => api.requests().some((request) => JSON.stringify(filtersOf(request)).includes(SEARCH_TERM)),
        'the changed settings to reach the query',
      );

      // Nothing the page asked for is still in flight, so the read the change caused has answered: the
      // moment a refused one would have been restored at.
      await waitUntil(
        () => queryClient.getQueryCache().findAll().every((query) => query.state.fetchStatus !== 'fetching'),
        'the read the change caused to answer',
      );

      // The set the change wrote is the set the address still names, with the filter it added beside the
      // one the page was opened with, and nothing was reported.
      expect(new URLSearchParams(window.location.search).get('query_props')).not.toBe(PREVIOUS_PROPS_JSON);
      expect(parseQueryProps(new URLSearchParams(window.location.search).get('query_props'))?.f).toEqual([
        { n:PLAIN_FILTER_ID, o:'**', v:['Body'] },
        { n:SEARCH_FILTER_NAME, o:'**', v:[SEARCH_TERM] },
      ]);
      expect(toastText(container, 'error')).toBe('');
    });
  });

  describe('an assignee change on a saved planner', () => {
    it('adds the new principal to the filter set the query stores and keeps its visibility', async () => {
      // A saved planner's address carries no `query_props`: the query document is the only statement of
      // the filters the view shows, so it is the set the change has to be added to.
      window.history.replaceState({}, '', SAVED_PLANNER_PATH);

      const api = stubApi({ query: assigneeWriteQueryDocument() });
      const { container } = mountView();

      await waitUntil(
        () => ASSIGNEE_NAMES.every((name) => laneHeaderPrincipals(container).includes(name)),
        'both lane headers',
      );

      fireEvent.click(requireElement(container.querySelector(FOOTER_ADD_ASSIGNEE), 'footer add-assignee control'));

      const completer = await waitFor(
        () => requireElement(container.querySelector<HTMLElement>('opce-autocompleter'), 'assignee search'),
        { timeout:WAIT_TIMEOUT_MS },
      );

      completer.dispatchEvent(new CustomEvent('change', {
        detail: { id:NEW_ASSIGNEE_ID, name:NEW_ASSIGNEE_NAME, href:NEW_ASSIGNEE_HREF },
      }));

      await waitUntil(
        () => api.requests().some((request) => request.method === 'PATCH'),
        'the write to reach the query',
      );

      // The settings the write states are the stored filters with the principal added to the assignee
      // filter's own values: the lanes the query already had stay, and the new principal joins them.
      const formRequest = firstRequest(
        api,
        (request) => request.method === 'POST' && statesTheSettings(request),
        'form request carrying the settings of the change',
      );

      expect(filtersOf(formRequest)).toEqual([
        { status: { operator: '*', values: [] } },
        { assignee: { operator: '=', values: [...ASSIGNEE_IDS, NEW_ASSIGNEE_ID] } },
      ]);

      // The write carries the visibility the document stores and states none of its own: the query is
      // public, so the body says so, and an assignee change can never turn a shared planner private.
      const write = firstRequest(api, (request) => request.method === 'PATCH', 'write to the query');

      expect(pathnameOf(write.url)).toBe(queryPath(QUERY_ID));
      expect((write.body as { public?:unknown }).public).toBe(true);
    });

    it('takes only the removed principal off the filter and leaves the others in place', async () => {
      window.history.replaceState({}, '', SAVED_PLANNER_PATH);

      const api = stubApi({ query: assigneeWriteQueryDocument() });
      const { container } = mountView();

      const removeControl = removeAssigneeSelector(ASSIGNEE_IDS[0]);

      await waitUntil(
        () => container.querySelector(removeControl) !== null,
        'the remove control of the first lane',
      );

      fireEvent.click(requireElement(container.querySelector<HTMLElement>(removeControl), 'remove control'));

      await waitUntil(
        () => api.requests().some((request) => request.method === 'PATCH'),
        'the write to reach the query',
      );

      // The removed principal is dropped from the filter's values and the filter itself stays, holding
      // the other assignee beside the filter the change never touched.
      const formRequest = firstRequest(
        api,
        (request) => request.method === 'POST' && statesTheSettings(request),
        'form request carrying the settings of the change',
      );

      expect(filtersOf(formRequest)).toEqual([
        { status: { operator: '*', values: [] } },
        { assignee: { operator: '=', values: [ASSIGNEE_IDS[1]] } },
      ]);
    });
  });

  describe('the page shell', () => {
    it('partitions the page for the split view and leaves the right-hand column to Rails', () => {
      window.history.replaceState({}, '', SAVED_PLANNER_PATH);

      stubApi();
      const { container } = mountView();

      const shell = requireElement(container.querySelector<HTMLElement>(CONTAINER_SELECTOR), 'page shell');

      expect(shell.classList.contains('-split')).toBe(true);
      expect(container.querySelector(CONTENT_COLUMN_SELECTOR)).not.toBeNull();
      // The split view is `content_for :content_body_right`, rendered by Rails outside the element, so
      // the page must not fill that column itself.
      expect(container.querySelector(CONTENT_RIGHT_SELECTOR)).toBeNull();
    });

    it('names the project, the planner index and the query, and links the first two only', async () => {
      window.history.replaceState({}, '', SAVED_PLANNER_PATH);

      stubApi();
      const { container } = mountView();

      await waitUntil(
        () => (container.querySelector<HTMLInputElement>(TITLE_INPUT_SELECTOR)?.value ?? '') === QUERY_NAME,
        'the stored query to load',
      );

      const crumbs = [...container.querySelectorAll<HTMLElement>(BREADCRUMB_ITEM_SELECTOR)];

      // The crumb of the page the user is on puts the section the side menu files the query under in
      // front of its name, so each crumb's own label is its bold child where it has one.
      expect(crumbs.map((crumb) => crumb.querySelector('b')?.textContent ?? crumb.textContent)).toEqual([
        PROJECT_NAME,
        TEAM_PLANNERS_LABEL_KEY,
        QUERY_NAME,
      ]);

      const hrefs = crumbs.map((crumb) => crumb.querySelector('a')?.getAttribute('href'));

      expect(hrefs.slice(0, 2)).toEqual([PROJECT_HREF, PLANNER_INDEX_HREF]);

      // The page the user is on is marked as such and leads nowhere.
      const current = requireElement(
        container.querySelector<HTMLElement>(BREADCRUMB_CURRENT_SELECTOR),
        'current crumb',
      );

      expect(current.getAttribute('aria-current')).toBe('page');
      expect(hrefs[2]).toBe('#');
      expect(crumbs[2].contains(current)).toBe(true);
    });
  });

  describe('a query the user may not change', () => {
    it('renders the fixed title branch and withholds the settings menu', async () => {
      window.history.replaceState({}, '', SAVED_PLANNER_PATH);

      stubApi({ query: readOnlyQueryDocument() });
      const { container } = mountView();

      // The branch is rendered from the first paint — no query has stated a permission yet — so the case
      // waits for the name the loaded document carries rather than for the node.
      await waitUntil(
        () => (container.querySelector<HTMLElement>(TITLE_FIXED_SELECTOR)?.textContent ?? '') === QUERY_NAME,
        'the fixed title to carry the stored name',
      );

      // `Pages::TeamPlanner#expect_title` reads the editable field on a planner its user may change; a
      // user who may not gets the plain label the replaced template rendered instead.
      expect(container.querySelector(TITLE_INPUT_SELECTOR)).toBeNull();
      expect(container.querySelector(SETTINGS_TRIGGER_SELECTOR)).toBeNull();
      expect(container.querySelector(SETTINGS_MENU_SELECTOR)).toBeNull();
    });
  });

  describe('the settings menu', () => {
    it('offers the query actions and neither the sharing entry nor the table options', async () => {
      window.history.replaceState({}, '', SAVED_PLANNER_PATH);

      stubApi();
      const { container } = mountView();

      await waitUntil(() => container.querySelector(SETTINGS_TRIGGER_SELECTOR) !== null, 'the settings button');

      fireEvent.click(requireElement(
        container.querySelector<HTMLElement>(SETTINGS_TRIGGER_SELECTOR),
        'settings button',
      ));

      expect(container.querySelector(SETTINGS_MENU_SELECTOR)).not.toBeNull();

      const labels = menuLabelsOf(container);

      expect(labels).toContain(SAVE_KEY);
      expect(labels).toContain(SAVE_AS_KEY);
      // The replaced page hid the table options for the planner and offered no calendar to share.
      expect(labels).not.toContain(CONFIGURE_VIEW_KEY);
      expect(labels).not.toContain(SHARE_CALENDAR_KEY);
    });
  });

  describe('the save affordance', () => {
    it('follows query_props in the URL, including across a history navigation', async () => {
      const props = serializeQueryProps({ f: [{ n:'search', o:'**', v:[SEARCH_TERM] }] });

      window.history.replaceState({}, '', `${SAVED_PLANNER_PATH}?query_props=${encodeURIComponent(props)}`);
      stubApi();
      const { container } = mountView();

      await waitUntil(() => container.querySelector(SAVE_AFFORDANCE_SELECTOR) !== null, 'the save affordance');

      // The same page without the parameter names a query stored exactly as it stands, so the
      // affordance belongs to the parameter and not to a flag the view would have to keep in step.
      act(() => {
        window.history.pushState({}, '', SAVED_PLANNER_PATH);
        window.dispatchEvent(new PopStateEvent('popstate'));
      });

      await waitUntil(() => container.querySelector(SAVE_AFFORDANCE_SELECTOR) === null, 'the affordance to go');

      // The field itself stays, and re-reads the stored query's name from the document the new address
      // names: the entry that was dropped is the save affordance and nothing else.
      await waitUntil(
        () => (container.querySelector<HTMLInputElement>(TITLE_INPUT_SELECTOR)?.value ?? '') === QUERY_NAME,
        'the stored query to be read again',
      );

      expect(new URLSearchParams(window.location.search).get('query_props')).toBeNull();
      expect(container.querySelector<HTMLInputElement>(TITLE_INPUT_SELECTOR)?.value).toBe(QUERY_NAME);
    });
  });

  describe('the filter panel', () => {
    it('renders no row for the filters the planner models itself, and keeps the plain one', async () => {
      window.history.replaceState({}, '', SAVED_PLANNER_PATH);

      stubApi({ query: filteredQueryDocument(PUBLISHED_FILTER_IDS) });
      const { container } = mountView();

      await waitUntil(() => container.querySelector(SETTINGS_TRIGGER_SELECTOR) !== null, 'the chrome');

      const panel = openFilterPanel(container);

      await waitUntil(() => panel.querySelector(`#filter_${PLAIN_FILTER_ID}`) !== null, 'the applied row');

      TEAM_PLANNER_HIDDEN_FILTERS.forEach((id) => {
        expect(panel.querySelector(`#filter_${id}`)).toBeNull();
      });

      // One row for the eight filters the query applies: the seven hidden ones are dropped and nothing
      // else is.
      expect(panel.querySelectorAll(APPLIED_FILTER_ROW_SELECTOR)).toHaveLength(1);
    });

    it('offers to add only the filters the planner does not model itself', async () => {
      window.history.replaceState({}, '', SAVED_PLANNER_PATH);

      stubApi({ query: filteredQueryDocument([]) });
      const { container } = mountView();

      await waitUntil(() => container.querySelector(SETTINGS_TRIGGER_SELECTOR) !== null, 'the chrome');

      openFilterPanel(container);

      await waitUntil(() => addFilterIdsOf(container).length > 0, 'the list of filters to add');

      // The schema publishes all eight; the view's hidden list leaves the one the planner does not model.
      expect(addFilterIdsOf(container)).toEqual([PLAIN_FILTER_ID]);
    });
  });

  describe('a refused query', () => {
    it('reports the API message and keeps the toolbar usable', async () => {
      window.history.replaceState({}, '', SAVED_PLANNER_PATH);

      stubApi({ queryStatus: 500, query: { _type: 'Error', message: API_ERROR_MESSAGE } });
      const { container } = mountView();

      await waitUntil(() => toastText(container, 'error').includes(API_ERROR_MESSAGE), 'the reported failure');

      // The refusal is reported beside the page, not in place of it: the toolbar renders, its controls
      // work, and the boundary never took the view over.
      expect(container.querySelector(FILTER_TOGGLE_SELECTOR)).not.toBeNull();

      await waitUntil(() => container.querySelector(SETTINGS_TRIGGER_SELECTOR) !== null, 'the settings button');

      expect(container.querySelector(ERROR_BOUNDARY_SELECTOR)).toBeNull();
      expect(container.querySelector<HTMLInputElement>(TITLE_INPUT_SELECTOR)?.value).toBe(UNSAVED_TITLE_KEY);
    });

    it('logs one diagnostic for the response it could not read, beside the toast', async () => {
      window.history.replaceState({}, '', SAVED_PLANNER_PATH);

      stubApi({ queryStatus: 500, query: { _type: 'Error', message: API_ERROR_MESSAGE } });

      const consoleErrorSpy = vi.spyOn(console, 'error');
      const { container } = mountView();

      await waitUntil(() => toastText(container, 'error').includes(API_ERROR_MESSAGE), 'the reported failure');

      // The failed-load state owes one console diagnostic beside the toast. The calls are told apart by
      // the failure they carry, so whatever the framework itself logs cannot colour the count, and the
      // reporting hook's own deduplication is what keeps a re-render from adding a second one.
      const diagnostics = (consoleErrorSpy.mock.calls as unknown[][])
        .filter((call) => String((call[1] as { message?:unknown }|undefined)?.message) === API_ERROR_MESSAGE);

      expect(diagnostics).toHaveLength(1);
      expect(typeof diagnostics[0][0]).toBe('string');
    });

    it('treats a malformed query_props as absent rather than failing the page', async () => {
      window.history.replaceState(
        {},
        '',
        `${SAVED_PLANNER_PATH}?query_props=${encodeURIComponent('{not json')}`,
      );

      const api = stubApi();
      const { container } = mountView();

      await waitUntil(
        () => (container.querySelector<HTMLInputElement>(TITLE_INPUT_SELECTOR)?.value ?? '') === QUERY_NAME,
        'the stored query to load',
      );

      // The parameter describes no settings, so the page reads the query its path names, for the page
      // size the settings would have pinned.
      expect(api.urls()).toContain(queryPath(QUERY_ID, { pageSize: 0 }));
      expect(container.querySelector(ERROR_BOUNDARY_SELECTOR)).toBeNull();
    });
  });

  describe('the content safety', () => {
    it('renders a hostile query name as literal text', async () => {
      window.history.replaceState({}, '', SAVED_PLANNER_PATH);

      stubApi({ query: hostileQueryDocument() });
      const { container } = mountView();

      await waitUntil(
        () => (container.querySelector<HTMLInputElement>(TITLE_INPUT_SELECTOR)?.value ?? '') === HOSTILE_TEXT,
        'the title to carry the name',
      );

      // The name reaches the field as a value and the crumb as a text child of the bold element that
      // sits behind the section prefix, so no element was built from it and the handler it carries
      // never ran.
      expect(requireElement(
        container.querySelector<HTMLElement>(BREADCRUMB_CURRENT_SELECTOR),
        'current crumb',
      ).querySelector('b')?.textContent).toBe(HOSTILE_TEXT);

      const titleContainer = requireElement(
        container.querySelector<HTMLElement>('.editable-toolbar-title--container'),
        'title container',
      );

      expect(titleContainer.querySelector('img')).toBeNull();
      expect(requireElement(
        container.querySelector<HTMLElement>('.op-breadcrumbs'),
        'breadcrumbs',
      ).querySelector('img')).toBeNull();
      expect(windowPwned()).toBeUndefined();
    });
  });

  describe('the storage', () => {
    it('writes nothing to web storage and touches no cookie while the page loads', async () => {
      window.history.replaceState({}, '', SAVED_PLANNER_PATH);

      stubApi();

      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      const cookieBefore = document.cookie;
      const { container } = mountView();

      await waitUntil(
        () => ASSIGNEE_NAMES.every((name) => laneHeaderPrincipals(container).includes(name)),
        'the planner to be drawn',
      );

      // The token the page signs its requests with travels per request and is held nowhere: no storage
      // entry, no cookie. Reach stayed closed as well, which the teardown enforces for every case.
      expect(setItem).not.toHaveBeenCalled();
      expect(document.cookie).toBe(cookieBefore);
    });
  });
});

describe('TEAM_PLANNER_HIDDEN_FILTERS', () => {
  it('names the filters the planner models itself', () => {
    expect([...TEAM_PLANNER_HIDDEN_FILTERS]).toEqual([
      'assignee',
      'startDate',
      'dueDate',
      'memberOfGroup',
      'assignedToRole',
      'assigneeOrGroup',
      'project',
    ]);
  });
});

describe('canUpdateQueryFrom', () => {
  it.each<[string, unknown, boolean]>([
    ['a query the user may change', savedQueryDocument(), true],
    ['no document at all', undefined, false],
    [
      'a query that publishes no update action',
      { _type:'Query', id:'7', _links:{ self:{ href:'/api/v3/queries/7' } } },
      false,
    ],
  ])('reports the update permission of %s', (_description, document, expected) => {
    expect(canUpdateQueryFrom(document as never)).toBe(expected);
  });
});

describe('breadcrumbItemsFor', () => {
  it.each<[string, string|undefined, string]>([
    ['derives the planner index from the project', undefined, PLANNER_INDEX_HREF],
    ['uses the index link the caller states', '/team_planners', '/team_planners'],
  ])('%s', (_description, path, expectedIndexHref) => {
    expect(breadcrumbItemsFor(PAGE_CONTEXT, QUERY_NAME, path)).toEqual([
      { href:PROJECT_HREF, text:PROJECT_NAME },
      { href:expectedIndexHref, text:TEAM_PLANNERS_LABEL_KEY },
      QUERY_NAME,
    ]);
  });

  it('links nothing on a planner that belongs to no project', () => {
    expect(breadcrumbItemsFor({ ...PAGE_CONTEXT, project:undefined, globalMode:true }, QUERY_NAME))
      .toEqual([QUERY_NAME]);
  });
});
