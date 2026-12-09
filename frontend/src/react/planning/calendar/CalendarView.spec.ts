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
 * Three things are asserted here that the calendar area's own spec cannot show: that the chrome renders
 * the hooks `Pages::Calendar` selects on (a fixed, non-editable title, the breadcrumb, the four toolbar
 * controls and the filter container), that a filter edit both writes itself into the URL and reloads the
 * events, and that a load the API refused leaves the page usable with the failure reported in the API's
 * own words.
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
import { meetingsPath, nonWorkingDaysPath, weekDaysPath, workPackagesPath } from '../api/endpoints';
import type { HalResourceShape } from '../api/hal';
import { PageContextProvider } from '../context/pageContext';
import type { PageContext } from '../context/pageContext';
import { parseQueryProps, serializeQueryProps } from '../query/useQueryProps';
import type { QueryProps } from '../query/useQueryProps';
import { QueryProvider, createQueryClient } from '../state/QueryProvider';
import type { QueryClient } from '../state/QueryProvider';
import { applyQueryProps, CalendarView } from './CalendarView';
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
const CALENDAR_PATH = `${CALENDAR_LIST_PATH}/${QUERY_ID}`;
/** The calendar path that names no query, which is the one state the element's attribute fills. */
const CALENDAR_PATH_WITHOUT_QUERY = CALENDAR_LIST_PATH;
/** The path a split view opens under, where a URL write would add a spurious history entry. */
const DETAILS_PATH = `${CALENDAR_PATH}/details/42`;

/** The address families this page may reach, each produced by the builder that owns it. */
const QUERY_REQUEST_PREFIX = `/api/v3/queries/${QUERY_ID}`;
const PROJECTS_REQUEST_PREFIX = '/api/v3/projects';
const QUERY_FORM_PATH = '/api/v3/queries/form';
const QUERY_ICAL_HREF = `${QUERY_REQUEST_PREFIX}/ical_url`;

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

/** A stored query as the API answers it, carrying the three actions the settings menu offers. */
const QUERY_DOCUMENT = {
  id: QUERY_ID,
  name: 'My calendar',
  _links: {
    update: { href: QUERY_FORM_PATH, method: 'post' },
    delete: { href: QUERY_REQUEST_PREFIX, method: 'delete' },
    icalUrl: { href: QUERY_ICAL_HREF, method: 'post' },
  },
} as HalResourceShape;

/** The same query for a caller the API withholds every action from. */
const QUERY_WITHOUT_ACTIONS = { id: QUERY_ID, name: 'My calendar' } as HalResourceShape;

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
 * Answers the query load and the projects collection the project include reads, and rejects any other
 * address instead of letting it pass quietly: the page's endpoint set is closed.
 */
function stubApi(options?:{
  queryDocument?:unknown;
  queryStatus?:number;
  queryResponder?:() => Promise<Response>;
  projects?:unknown;
}):void {
  requests = [];

  const document = options?.queryDocument ?? QUERY_DOCUMENT;
  const status = options?.queryStatus ?? 200;
  const projects = options?.projects ?? collection([]);

  const fetchMock = vi.fn((input:unknown):Promise<Response> => {
    const url = urlOf(input);

    requests.push(url);

    if (url.startsWith(QUERY_REQUEST_PREFIX)) {
      return options?.queryResponder?.() ?? Promise.resolve(jsonResponse(status, document));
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
      default:
        unexpectedRequests.push(url);

        return Promise.reject(new Error(`Unexpected request: ${url}`));
    }
  });

  vi.stubGlobal('fetch', fetchMock);
}

/** The number of query loads the stub has answered, which is how a reload is observed. */
function queryLoadCount():number {
  return requests.filter((url) => url.startsWith(QUERY_REQUEST_PREFIX)).length;
}

/** An element the case requires to be there, or a failure naming what is missing. */
function requireElement<T extends Element>(element:T|null, description:string):T {
  if (element === null) {
    throw new Error(`The calendar page rendered no ${description}.`);
  }

  return element;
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

  /** Mounts the page inside the providers the element host composes around it. */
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

  describe('the page chrome', () => {
    it('renders the fixed title and the toolbar controls the calendar page object selects on', () => {
      stubApi();

      const container = renderCalendar({ calendar: StubCalendarArea });
      const title = requireElement(container.querySelector<HTMLElement>(FIXED_TITLE_SELECTOR), 'page title');

      // The title never derives from the query: the replaced page returns the unsaved name as a
      // constant, and `Pages::Calendar#expect_title` defaults to it.
      expect(title.textContent).toBe(`i18n:${TITLE_KEY}`);
      // `Pages::Calendar#expect_title` asserts the fixed branch, so the editable field must not render.
      expect(container.querySelector(INPUT_TITLE_SELECTOR)).toBeNull();

      // The four toolbar controls, in the order the replaced page listed them.
      expect(container.querySelector(PROJECT_INCLUDE_SELECTOR)).not.toBeNull();
      expect(container.querySelector('#work-packages-filter-toggle-button')).not.toBeNull();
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
    });

    it('hides the project filter from the count the badge shows', () => {
      stubApi();
      goTo(calendarUrlWithProps());

      const container = renderCalendar({ calendar: StubCalendarArea });
      const badge = requireElement(container.querySelector<HTMLElement>(FILTER_BADGE_SELECTOR), 'filter badge');

      // Two filters are applied and only the status one is counted, which is the port of the replaced
      // page pushing `project` onto its hidden filters.
      expect(badge.textContent).toBe(COUNTED_FILTERS);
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
      expect(container.querySelector('#work-packages-filter-toggle-button')).not.toBeNull();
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

      // The events the edit excluded have to leave the calendar, which the URL write alone does not do.
      expect(queryLoadCount()).toBeGreaterThan(loadsBefore);
      expect(areaProps?.queryProps?.f).toEqual([STATUS_FILTER]);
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
    });
  });

  describe('the loading placeholder', () => {
    it('shows the placeholder until the query arrives, then removes it', async () => {
      let release:((response:Response) => void)|undefined;
      const pending = new Promise<Response>((resolve) => {
        release = resolve;
      });

      stubApi({ queryResponder: () => pending });

      const container = renderCalendar({ calendar: StubCalendarArea });

      expect(container.querySelector(SKELETON_SELECTOR)).not.toBeNull();

      release?.(jsonResponse(200, QUERY_DOCUMENT));

      // The placeholder leaves the DOM rather than hiding: its absence is what a feature spec waits for.
      await waitUntil(
        () => container.querySelector(SKELETON_SELECTOR) === null,
        'the placeholder to leave',
      );
    });
  });
});

