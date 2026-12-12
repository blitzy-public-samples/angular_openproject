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

// The `op-react-calendar-view` host as the calendar page mounts it: the tag the Rails helper writes is
// registered, the id it wrote reaches the view and becomes the calendar the page reads, the body keeps the
// class the page-level styling hangs off for exactly as long as an element that asked for it is connected,
// and a disconnect releases the React tree and the query client the mount owned.
//
// The view is mounted for real rather than stood in for. The browser-mode runner this repository uses
// applies no module mocking, and the host's job is precisely to hand the real view the id it read, so the
// signals these cases read are the ones the view produces from it: the calendar address the view adopts the
// id into, and the query resource it then asks the API for. What the view draws from an answer, and every
// other request it makes, belong to CalendarView.spec.ts and FullCalendarView.spec.ts and are not asserted
// again here.
//
// Every request is met by a stub that never settles. That is deliberate: it keeps the page in its loading
// state for the whole case, so no case depends on the shape of a query payload and nothing rejects, while
// the address of each request is still recorded. The CSRF meta tag is written for the same reason the Rails
// layout renders it: the API client reads the token from the document on every request and refuses a page
// that carries none before it reaches the network, so a case without the tag would be asserting on a page
// whose data never left the browser.

import { fireEvent, screen, waitFor } from '@testing-library/react';
import { act } from 'react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { MockInstance } from 'vitest';
import { API_V3_BASE, defaultQueryPath, queryFormPath, queryPath, viewsPath } from '../react/planning/api/endpoints';
import { PAGE_CHROME_CSS, PAGE_CHROME_STYLE_ID } from '../react/planning/chrome/chromeStyles';
import { queryClientOf } from './react-element-base';
import './react-calendar-element';

// These cases mount custom elements themselves instead of going through Testing Library's `render`, so
// React has to be told that `act` is in charge. Every connect and disconnect below runs inside `act`,
// which is what flushes the commit and the effects the assertions then read.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?:boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TAG = 'op-react-calendar-view';
const QUERY_ID_ATTRIBUTE = 'data-query-id';
const BODY_CLASS = 'router--calendar';

const LOCALE = 'en';

// The calendar page as Rails routes it: the calendar list, whose URL names no query, which is the only
// state the element's attribute fills.
const CALENDAR_PATH = '/projects/demo/calendars';
// The query resource, whichever calendar of it a page reads.
const QUERY_API_PREFIX = '/api/v3/queries/';
// A placeholder the layout would fill from the session. The API client only checks that the tag exists.
const CSRF_TOKEN = 'test-csrf-token';

/** The hooks the settings menu and its save dialog are reached by, as the page objects select them. */
const SETTINGS_BUTTON_ID = 'work-packages-settings-button';
const SAVE_ENTRY_KEY = 'js.toolbar.settings.save';
const SAVE_MODAL_NAME_ID = 'save-query-name';

/** The calendar a save of the unsaved page creates, as the API answers the write. */
const SAVED_QUERY_ID = '5';
const SAVED_QUERY_NAME = 'Saved calendar';
/** The address the write the form names is posted to, which no builder of the page owns. */
const QUERY_CREATE_PATH = `${API_V3_BASE}/queries`;

let consoleErrorSpy:MockInstance<typeof console.error>;
let hrefBefore:string;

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

/** The pathname of an address, with its query string left to the code that built it. */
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

/**
 * Answers every request the mounted page issues by never answering it.
 *
 * The page is a real calendar, so mounting it issues its own requests — the working week, the non-working
 * days, the work packages and the meetings of the visible window, and the query the address names. A
 * response that never arrives keeps all of them in flight: the view stays in its loading state, no case
 * comes to depend on a payload's shape, and what is left to read is each request's address.
 */
function stubApi():{ urls:() => string[] } {
  const fetchMock = vi.fn((_input:unknown):Promise<Response> => new Promise<Response>(() => undefined));

  vi.stubGlobal('fetch', fetchMock);

  return { urls: () => (fetchMock.mock.calls as unknown[][]).map(([input]) => urlOf(input)) };
}

/** The pathnames of the query requests a page issued, so a case can name the calendar it read. */
function queryRequestPaths(urls:string[]):string[] {
  return urls.map(pathnameOf).filter((pathname) => pathname.startsWith(QUERY_API_PREFIX));
}

/**
 * Answers the three requests a save of the unsaved calendar makes, and the document the page then reads.
 *
 * Everything else the page issues — the working week, the window's work packages and meetings — is left in
 * flight, as it is in every other case of this file: nothing here depends on a payload's shape.
 */
function stubSaveApi():void {
  const defaultQuery = {
    filters: [],
    _links: {
      update: { href: queryFormPath(), method: 'post' },
      // The write the API publishes for a caller allowed to create the calendar, which is what offers Save.
      updateImmediately: { href: QUERY_CREATE_PATH, method: 'patch' },
    },
  };
  const createForm = {
    _embedded: { payload: { name: '' } },
    _links: { create_new: { href: QUERY_CREATE_PATH, method: 'post' } },
  };
  const savedQuery = { id: SAVED_QUERY_ID, name: SAVED_QUERY_NAME };
  const formPathname = pathnameOf(queryFormPath());
  const defaultQueryPathname = pathnameOf(defaultQueryPath({ pageSize: 0 }));
  const savedQueryPathname = pathnameOf(queryPath(SAVED_QUERY_ID, { pageSize: 0 }));
  const viewsPathname = pathnameOf(viewsPath('work_packages_calendar'));

  const fetchMock = vi.fn((input:unknown, init?:RequestInit):Promise<Response> => {
    const pathname = pathnameOf(urlOf(input));
    const method = (init?.method ?? 'GET').toUpperCase();

    if (method === 'GET' && pathname === defaultQueryPathname) {
      return Promise.resolve(jsonResponse(200, defaultQuery));
    }

    // The form the filter panel reads its schemas from and the save projects onto the query. The panel finds
    // no filter to offer in it, which is what a schema publishing none says.
    if (method === 'POST' && pathname === formPathname) {
      return Promise.resolve(jsonResponse(200, createForm));
    }

    if (method === 'POST' && pathname === QUERY_CREATE_PATH) {
      return Promise.resolve(jsonResponse(201, savedQuery));
    }

    if (method === 'POST' && pathname === viewsPathname) {
      return Promise.resolve(jsonResponse(201, { id: '1' }));
    }

    if (method === 'GET' && pathname === savedQueryPathname) {
      return Promise.resolve(jsonResponse(200, savedQuery));
    }

    return new Promise<Response>(() => undefined);
  });

  vi.stubGlobal('fetch', fetchMock);
}

/**
 * Write the CSRF meta tag the Rails layout renders on every page.
 *
 * The API client reads the token from the document on each request and fails a page that carries none
 * before it reaches the network, so a case without this tag would exercise the transport's refusal instead
 * of the request the host is being tested for.
 */
function writeCsrfMetaTag():void {
  const meta = document.createElement('meta');

  meta.setAttribute('name', 'csrf-token');
  meta.setAttribute('content', CSRF_TOKEN);
  document.head.append(meta);
}

/** Drop the tag, so no other spec file in the shared page inherits it. */
function removeCsrfMetaTag():void {
  document.head.querySelectorAll('meta[name="csrf-token"]').forEach((meta) => meta.remove());
}

/** A host element carrying the attributes the Rails helper writes, not yet connected. */
function createHost(attributeValues:Record<string, string> = {}):HTMLElement {
  const element = document.createElement(TAG);

  Object.entries(attributeValues).forEach(([name, value]) => element.setAttribute(name, value));

  return element;
}

function connect(...elements:HTMLElement[]):void {
  act(() => {
    document.body.append(...elements);
  });
}

function disconnect(...elements:HTMLElement[]):void {
  act(() => {
    elements.forEach((element) => element.remove());
  });
}

/** The node the host renders its React tree into, created on the first connect. */
function mountNodeOf(element:HTMLElement):HTMLDivElement {
  const mountNode = element.firstElementChild;

  if (!(mountNode instanceof HTMLDivElement)) {
    throw new Error('the element created no mount node');
  }

  return mountNode;
}

beforeEach(() => {
  // `document.body` is shared by every spec file in the page, and a class an earlier file left behind is
  // not the state this file starts from.
  document.body.className = '';
  // Every spec file also shares one browser location, so the case's own address is set from here and put
  // back in the teardown below.
  hrefBefore = window.location.href;
  window.history.replaceState({}, '', CALENDAR_PATH);

  consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('I18n', { locale: LOCALE, t: (key:string) => key });
  writeCsrfMetaTag();
});

afterEach(() => {
  act(() => {
    document.body.replaceChildren();
  });

  // A failed case can leave an element connected; the host removes its own body classes, this clears
  // anything it missed.
  document.body.className = '';
  window.history.replaceState({}, '', hrefBefore);
  removeCsrfMetaTag();

  consoleErrorSpy.mockRestore();
  vi.unstubAllGlobals();
});

describe('registering the tag', () => {
  it('registers op-react-calendar-view when the module is evaluated', () => {
    const registered = customElements.get(TAG);

    expect(registered).toBeDefined();
    // The Rails helper writes this tag, so the module's own import is what has to have upgraded it; an
    // element created before the registration would stay an unknown element forever.
    expect(document.createElement(TAG)).toBeInstanceOf(registered!);
  });
});

describe('mounting the view', () => {
  it('renders the calendar page into a node of its own and asks the API for its data', async () => {
    const api = stubApi();

    const element = createHost({ [QUERY_ID_ATTRIBUTE]: '"5"' });

    connect(element);

    const mountNode = mountNodeOf(element);

    // React 19 renders asynchronously, so the tree is waited for rather than read straight after the
    // connect.
    await waitFor(() => expect(mountNode.childElementCount).toBeGreaterThan(0));
    // A mounted calendar page reads its query and the calendar's own sources, which is what proves the
    // view was reached through the real element and not merely rendered.
    await waitFor(() => expect(api.urls().length).toBeGreaterThan(0));

    // One node, no shadow root: the page's sass, the Primer markup and FullCalendar's injected styles all
    // have to reach the view, and the class the Rails call site put on the element has to keep applying.
    expect(element.children).toHaveLength(1);
    expect(element.shadowRoot).toBeNull();
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });
});

describe('the query id the page is handed', () => {
  it('loads the saved calendar the JSON-encoded attribute names', async () => {
    const api = stubApi();

    const element = createHost({ [QUERY_ID_ATTRIBUTE]: '"5"' });

    connect(element);

    // The markup carries the quotes and the view must receive the id itself: a host that passed `"5"`
    // through, quotes and all, would address a calendar by an encoded name that does not exist.
    await waitFor(() => expect(window.location.pathname).toBe(`${CALENDAR_PATH}/5`));

    // …and that id is the calendar the page then reads, which is the whole purpose of the attribute.
    await waitFor(() => expect(queryRequestPaths(api.urls())).toHaveLength(1));

    const queryRequests = queryRequestPaths(api.urls());

    expect(queryRequests[0]).toBe(`${QUERY_API_PREFIX}5`);
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, string>]>([
    ['no data-query-id attribute at all', {}],
    ['a blank data-query-id attribute', { [QUERY_ID_ATTRIBUTE]: '   ' }],
    ['the empty JSON string a calendar that was never saved is written as', { [QUERY_ID_ATTRIBUTE]: '""' }],
  ])('leaves the page on its unsaved calendar when the element carries %s', async (_description, attributeValues) => {
    const api = stubApi();

    const element = createHost(attributeValues);

    connect(element);

    const mountNode = mountNodeOf(element);

    // All three mean "no saved calendar", and none of them is a reason to read nothing: an element that
    // carries no usable id leaves the page on its unsaved calendar — the address Rails gave it stays, it
    // is not moved to a saved calendar's path — and the view reads the project's default query, exactly
    // as the Angular page did for a URL that names no query. The id is the only thing the attribute can
    // take away, so the page still renders, and renders itself rather than a fallback.
    await waitFor(() => expect(mountNode.childElementCount).toBeGreaterThan(0));
    await waitFor(() => expect(queryRequestPaths(api.urls())).toHaveLength(1));

    // `queryRequestPaths` collects every request the page made to the query resource, so these two
    // assertions together say the whole of it: the one query read is the default one, and no request
    // addresses a saved query id — this page had no id to name one with.
    const queryRequests = queryRequestPaths(api.urls());

    expect(queryRequests).toHaveLength(1);
    expect(queryRequests[0]).toBe(`${QUERY_API_PREFIX}default`);
    expect(window.location.pathname).toBe(CALENDAR_PATH);
    expect(mountNode.querySelector('.op-planning-error')).toBeNull();
    expect(mountNode.querySelector('[role="alert"]')).toBeNull();
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it.each<[string, string]>([
    ['is not JSON', '{oops'],
    ['is a JSON object rather than a string', '{"id":5}'],
  ])('reports an attribute that %s once and treats it as absent', async (_description, attributeValue) => {
    const api = stubApi();

    const element = createHost({ [QUERY_ID_ATTRIBUTE]: attributeValue });

    connect(element);

    const mountNode = mountNodeOf(element);

    // The page still renders, and renders itself rather than a fallback: a bad attribute costs the id,
    // never the calendar.
    await waitFor(() => expect(mountNode.childElementCount).toBeGreaterThan(0));
    // The value is treated as absent, so the page behaves as one that was handed no id at all: it stays
    // on its unsaved calendar and reads the default query, and no request addresses a saved query id.
    await waitFor(() => expect(queryRequestPaths(api.urls())).toHaveLength(1));

    const queryRequests = queryRequestPaths(api.urls());

    expect(queryRequests).toHaveLength(1);
    expect(queryRequests[0]).toBe(`${QUERY_API_PREFIX}default`);
    expect(mountNode.querySelector('.op-planning-error')).toBeNull();
    expect(mountNode.querySelector('[role="alert"]')).toBeNull();
    expect(window.location.pathname).toBe(CALENDAR_PATH);

    // Reported once, naming the attribute, so a page carrying several of them says which one is wrong.
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
    expect(consoleErrorSpy.mock.calls[0][0]).toContain(QUERY_ID_ATTRIBUTE);
  });
});

describe('the identity a save adopts', () => {
  it('writes the created calendar\'s id back into the attribute the host read', async () => {
    stubSaveApi();

    // The markup a calendar that was never saved carries: the empty JSON string, which the host reads as
    // "no saved calendar" and the page starts from.
    const element = createHost({ [QUERY_ID_ATTRIBUTE]: '""' });

    connect(element);

    const mountNode = mountNodeOf(element);

    await waitFor(() => expect(mountNode.childElementCount).toBeGreaterThan(0));

    // The page offers to store the unsaved calendar under a name, which is the one write that gives this
    // element an identity it did not have.
    const settingsButton = await waitFor(() => {
      const button = element.querySelector<HTMLElement>(`#${SETTINGS_BUTTON_ID}`);

      if (button === null) {
        throw new Error('the page rendered no settings button');
      }

      return button;
    });

    fireEvent.click(settingsButton);
    fireEvent.click(await screen.findByText(SAVE_ENTRY_KEY));

    const nameField = await waitFor(() => {
      const field = document.getElementById(SAVE_MODAL_NAME_ID);

      if (!(field instanceof HTMLInputElement)) {
        throw new Error('the save dialog did not open');
      }

      return field;
    });

    expect(element.getAttribute(QUERY_ID_ATTRIBUTE)).toBe('""');

    fireEvent.change(nameField, { target: { value: SAVED_QUERY_NAME } });

    const submitButton = await waitFor(() => {
      const button = nameField.closest('form')?.querySelector('button[type="submit"]');

      if (!(button instanceof HTMLButtonElement)) {
        throw new Error('the save dialog rendered no submit button');
      }

      return button;
    });

    fireEvent.click(submitButton);

    // The element describes the calendar the page shows: the host read the attribute once, at mount, so
    // without this write the attribute would keep naming the empty calendar until a reload.
    await waitFor(
      () => expect(element.getAttribute(QUERY_ID_ATTRIBUTE)).toBe(JSON.stringify(SAVED_QUERY_ID)),
    );
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });
});

describe('the class the page hangs off', () => {
  it('adds router--calendar to the body while it is connected and removes it on disconnect', () => {
    stubApi();

    const element = createHost({ [QUERY_ID_ATTRIBUTE]: '"5"' });

    connect(element);

    expect(document.body).toHaveClass(BODY_CLASS);

    disconnect(element);

    // The Angular entry point added the class again when it was destroyed; removing it is what leaves the
    // next page free of the calendar's page-level styling.
    expect(document.body).not.toHaveClass(BODY_CLASS);
  });
});

describe('the chrome stylesheet the page needs', () => {
  // One sheet is installed per document and never removed, so a case reading the install starts from a
  // document without it: the cases above have mounted this element already.
  beforeEach(() => {
    document.querySelectorAll(`#${PAGE_CHROME_STYLE_ID}`).forEach((style) => style.remove());
  });

  it('installs it once, in the head, with the breadcrumb rules scoped to this element', () => {
    stubApi();

    const first = createHost({ [QUERY_ID_ATTRIBUTE]: '"5"' });
    const second = createHost({ [QUERY_ID_ATTRIBUTE]: '"6"' });

    connect(first);

    const installed = document.getElementById(PAGE_CHROME_STYLE_ID);

    expect(installed).toBeInstanceOf(HTMLStyleElement);
    expect(installed?.parentElement).toBe(document.head);
    expect(installed?.textContent).toBe(PAGE_CHROME_CSS);
    // The rules the Angular breadcrumb component's scoped stylesheet held and a React mount never
    // receives: without them the crumbs keep the user agent's markers and stack instead of running inline.
    expect(installed?.textContent).toContain(`${TAG} .op-breadcrumbs .op-breadcrumbs--item {`);
    expect(installed?.textContent).toContain(`${TAG} .op-breadcrumbs .op-breadcrumbs--item:after {`);

    connect(second);

    // A second calendar on the page finds the sheet already there and adds no other.
    expect(document.querySelectorAll(`#${PAGE_CHROME_STYLE_ID}`)).toHaveLength(1);

    disconnect(first, second);

    // The rules are page state rather than mount state, so a disconnect leaves them in place.
    expect(document.getElementById(PAGE_CHROME_STYLE_ID)).toBe(installed);
  });
});

describe('two calendars on one page', () => {
  it('gives each its own client and leaves the other untouched when one disconnects', async () => {
    stubApi();

    const first = createHost({ [QUERY_ID_ATTRIBUTE]: '"5"' });
    // The second is an unsaved calendar, so the two mounts do not read the same resource: a client shared
    // between them would be a cache one calendar could see the other's answer in.
    const second = createHost();

    connect(first, second);

    const firstMountNode = mountNodeOf(first);
    const secondMountNode = mountNodeOf(second);

    await waitFor(() => expect(firstMountNode.childElementCount).toBeGreaterThan(0));
    await waitFor(() => expect(secondMountNode.childElementCount).toBeGreaterThan(0));

    const firstClient = queryClientOf(first);
    const secondClient = queryClientOf(second);

    // Two mounts share neither a cache nor a view: the query space of one calendar is not the other's.
    expect(firstClient).toBeDefined();
    expect(secondClient).toBeDefined();
    expect(firstClient).not.toBe(secondClient);

    disconnect(first);

    expect(queryClientOf(first)).toBeUndefined();
    expect(firstMountNode.childElementCount).toBe(0);
    expect(queryClientOf(second)).toBe(secondClient);
    expect(secondMountNode.childElementCount).toBeGreaterThan(0);
    // The class belongs to the page rather than to one element, so it stays while a calendar that asked
    // for it is still connected.
    expect(document.body).toHaveClass(BODY_CLASS);

    disconnect(second);

    expect(document.body).not.toHaveClass(BODY_CLASS);
  });
});

describe('disconnecting', () => {
  it('unmounts the view and releases the client the mount owned', async () => {
    stubApi();

    const element = createHost({ [QUERY_ID_ATTRIBUTE]: '"5"' });

    connect(element);

    await waitFor(() => expect(mountNodeOf(element).childElementCount).toBeGreaterThan(0));

    const mountNode = mountNodeOf(element);

    expect(queryClientOf(element)).toBeDefined();

    disconnect(element);

    // The mount node stays for a reconnect, emptied of the tree that lived in it.
    expect(mountNode.childElementCount).toBe(0);
    expect(queryClientOf(element)).toBeUndefined();
  });

  it('mounts one fresh view with a client of its own when it connects again', async () => {
    stubApi();

    const element = createHost({ [QUERY_ID_ATTRIBUTE]: '"5"' });

    connect(element);

    await waitFor(() => expect(mountNodeOf(element).childElementCount).toBeGreaterThan(0));

    const firstClient = queryClientOf(element);

    expect(firstClient).toBeDefined();

    disconnect(element);
    connect(element);

    // One mount node and a client of its own: a second node would be a tree mounted twice, and the first
    // mount's client would be a cache outliving the view that filled it.
    expect(element.children).toHaveLength(1);
    expect(queryClientOf(element)).toBeDefined();
    expect(queryClientOf(element)).not.toBe(firstClient);
  });
});

describe('the browser state it leaves', () => {
  it('writes nothing into local or session storage while it is mounted', async () => {
    stubApi();
    // Spec files share one browser page, so the assertion is that one mount and its teardown add
    // nothing to either store, not that an earlier file left no entry behind.
    const localBefore = localStorage.length;
    const sessionBefore = sessionStorage.length;
    const element = createHost({ [QUERY_ID_ATTRIBUTE]: '"5"' });

    connect(element);

    await waitFor(() => expect(window.location.pathname).toBe(`${CALENDAR_PATH}/5`));

    disconnect(element);

    expect(localStorage.length).toBe(localBefore);
    expect(sessionStorage.length).toBe(sessionBefore);
  });
});
