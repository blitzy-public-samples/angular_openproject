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
 */

import {
  cleanup, fireEvent, render, waitFor,
} from '@testing-library/react';
import { createElement } from 'react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { encodeFilters } from '../api/endpoints';
import { PageContextProvider } from '../context/pageContext';
import type { PageContext } from '../context/pageContext';
import { parseQueryProps } from '../query/useQueryProps';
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

// The two assignees the saved planner names, and the addressing a lane identifies them by.
const ASSIGNEE_IDS = ['7', '8'];
const ASSIGNEE_NAMES = ['Bernd', 'Devs'];
const ASSIGNEE_HREFS = ASSIGNEE_IDS.map((id) => `/api/v3/users/${id}`);

/*
 * The width the planner's own mobile branch is decided by, as `DeviceService#isMobile` counted it: the
 * side controls are dropped below 544px. The runner's page is 414px wide, so each desktop case states
 * the desktop width it describes.
 */
const DESKTOP_WIDTH = 1280;
const MOBILE_WIDTH = 414;

// The selectors the planner's page object drives.
const TITLE_INPUT_SELECTOR = '.editable-toolbar-title--input';
const SETTINGS_TRIGGER_SELECTOR = '#work-packages-settings-button';
const FILTER_TOGGLE_SELECTOR = '#work-packages-filter-toggle-button';
const SEARCH_INPUT_SELECTOR = '#filter-by-text-input';
const ADD_EXISTING_TOGGLE = '[data-test-selector="op-team-planner--add-existing-toggle"]';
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

// The keys the page reads, compared as keys because the translator answers with them.
const UNSAVED_TITLE_KEY = 'js.team_planner.unsaved_title';
const TEAM_PLANNERS_LABEL_KEY = 'js.team_planner.label_team_planner_plural';

// The headline a refused request answers with. The toast has to carry this very string, because the
// views report what the API said and never compose a sentence of their own.
const API_ERROR_MESSAGE = 'The principals could not be loaded.';

// The term typed into the filter panel's search field, which is the one edit this page offers without
// a filter schema.
const SEARCH_TERM = 'Fix';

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
 * One embedded filter of a query document: its name, its operator and — for a filter whose values are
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
    _embedded: { filters: [assigneeQueryFilter()] },
  };
}

/** A saved query without filters, which is the state a filter edit is made from. */
function unfilteredQueryDocument():unknown {
  return { ...(savedQueryDocument() as Record<string, unknown>), _embedded: { filters: [] } };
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

interface ApiStub {
  /** Every request the view issued, in order, duplicates included. */
  urls():string[];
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
}):ApiStub {
  const queryBody = options?.query ?? savedQueryDocument();
  const queryStatus = options?.queryStatus ?? 200;
  const principalsBody = options?.principals ?? principalsDocument();
  const principalsStatus = options?.principalsStatus ?? 200;

  const fetchMock = vi.fn((input:unknown):Promise<Response> => {
    const url = urlOf(input);
    const path = pathnameOf(url);

    if (path === '/api/v3/days/week') {
      return Promise.resolve(jsonResponse(200, collection(WEEKDAYS)));
    }

    if (path === '/api/v3/days/non_working') {
      return Promise.resolve(jsonResponse(200, collection([])));
    }

    if (path === '/api/v3/principals') {
      return Promise.resolve(jsonResponse(principalsStatus, principalsBody));
    }

    if (path.startsWith('/api/v3/queries/')) {
      return Promise.resolve(jsonResponse(queryStatus, queryBody));
    }

    if (path === `/api/v3/projects/${PROJECT_ID}/work_packages` || path === '/api/v3/work_packages') {
      return Promise.resolve(jsonResponse(200, collection([])));
    }

    unexpectedRequests.push(url);

    return Promise.reject(new Error(`Unexpected request: ${url}`));
  });

  vi.stubGlobal('fetch', fetchMock);

  return {
    urls: () => (fetchMock.mock.calls as unknown[][]).map(([input]) => urlOf(input)),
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
 * Mounts the page inside the two providers the `op-react-team-planner-view` host composes above it.
 *
 * The view brings its own boundary and toast provider, so this is exactly the tree the element builds.
 */
function mountView():ReturnType<typeof render> {
  return render(createElement(QueryProvider, {
    client: queryClient,
    children: createElement(PageContextProvider, {
      value: PAGE_CONTEXT,
      children: createElement(TeamPlannerView),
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

/** The text of every element matching a selector, as one string. */
function textOfAll(root:ParentNode, selector:string):string {
  return [...root.querySelectorAll(selector)].map((element) => element.textContent ?? '').join(' | ');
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
        () => ASSIGNEE_NAMES.every((name) => textOfAll(container, '.fc-resource').includes(name)),
        'both lane headers',
      );

      const laneIds = [...container.querySelectorAll(LANE_SELECTOR)]
        .map((lane) => lane.getAttribute('data-resource-id'))
        .sort();
      expect(laneIds).toEqual([...ASSIGNEE_HREFS].sort());

      // The lookup narrowed by the ids the filter carries, through the endpoint that owns it.
      const principalRequest = api.urls().find((url) => pathnameOf(url) === '/api/v3/principals');
      const filters = new URL(principalRequest ?? '', window.location.origin).searchParams.get('filters');

      expect(JSON.parse(filters ?? 'null')).toEqual(
        JSON.parse(encodeFilters([['id', '=', ASSIGNEE_IDS]])) as unknown,
      );
    });
  });

  describe('the unsaved planner', () => {
    it('shows the unsaved title and toggles the add-existing pane without loading a query', async () => {
      window.history.replaceState({}, '', UNSAVED_PLANNER_PATH);

      const api = stubApi();
      const { container } = mountView();

      // Neither a query id nor settings are in the URL, so nothing has told the view whether the user
      // may act on it: the recorded `expect_title` example reads this very field on this very page.
      await waitUntil(
        () => container.querySelector<HTMLInputElement>(TITLE_INPUT_SELECTOR) !== null,
        'the editable title field',
      );
      expect(container.querySelector<HTMLInputElement>(TITLE_INPUT_SELECTOR)?.value).toBe(UNSAVED_TITLE_KEY);

      // A planner the API was never asked about is not a planner whose query was invented.
      expect(api.urls().some((url) => pathnameOf(url).startsWith('/api/v3/queries/'))).toBe(false);

      // Nothing is placed yet, so the page says so and offers the one way in.
      await waitUntil(() => container.querySelector(EMPTY_STATE) !== null, 'the empty state');

      const toggle = requireElement(container.querySelector<HTMLElement>(ADD_EXISTING_TOGGLE), 'add-existing toggle');
      expect(toggle.getAttribute('data-tour-selector')).toBe('op-team-planner--add-existing-toggle');
      expect(container.querySelector(VIEW_SELECT_TRIGGER)).not.toBeNull();

      fireEvent.click(toggle);

      await waitUntil(() => container.querySelector(ADD_EXISTING_PANE) !== null, 'the add-existing pane');
      expect(requireElement(container.querySelector(PLANNER_GRID), 'planner grid')
        .classList.contains(PLANNER_GRID_WITH_PANE)).toBe(true);

      fireEvent.click(toggle);

      await waitUntil(() => container.querySelector(ADD_EXISTING_PANE) === null, 'the pane to close again');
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

      expect(props?.f).toEqual([{ n:'assignee', o:'=', v:[ASSIGNEE_IDS[0]] }]);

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
    it('writes the resulting settings to query_props', async () => {
      window.history.replaceState({}, '', SAVED_PLANNER_PATH);

      stubApi({ query: unfilteredQueryDocument() });
      const { container } = mountView();

      await waitUntil(() => container.querySelector(SETTINGS_TRIGGER_SELECTOR) !== null, 'the chrome');

      fireEvent.click(requireElement(container.querySelector(FILTER_TOGGLE_SELECTOR), 'filter toggle'));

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

      const props = parseQueryProps(new URLSearchParams(window.location.search).get('query_props'));

      expect(props?.f).toEqual([{ n:'search', o:'**', v:[SEARCH_TERM] }]);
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
