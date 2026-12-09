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
// registered, the id it wrote reaches the view, the body keeps the class the page-level styling hangs off
// for exactly as long as the element is connected, and a disconnect releases the React tree and the query
// client the mount owned.
//
// The view is mounted for real rather than stood in for. The browser-mode runner this repository uses
// does not apply `vi.mock()`, and the host's job is precisely to hand the real view the id it read, so the
// signal these cases read is the one the view produces from it: a calendar whose URL names no query has
// the element's id written into its own address before the query is loaded. What the view then draws, and
// what it requests, belongs to CalendarView.spec.ts and FullCalendarView.spec.ts and is not asserted again
// here. The network is stubbed so that mounting a page issues no real request.

import { waitFor } from '@testing-library/react';
import { act } from 'react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { MockInstance } from 'vitest';
import { weekDaysPath } from '../react/planning/api/endpoints';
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
const HAL_ACCEPT = 'application/hal+json';

// The calendar page as Rails routes it: the calendar list, whose URL names no query, which is the only
// state the element's attribute fills.
const CALENDAR_PATH = '/projects/demo/calendars';
const QUERY_API_PREFIX = '/api/v3/queries/';
const WEEK_DAYS_REQUEST_PATH = new URL(weekDaysPath(), window.location.origin).pathname;

// The working week the calendar shades by, as `GET /api/v3/days/week` reports it.
const WEEKDAYS = [
  { day: 1, working: true },
  { day: 2, working: true },
  { day: 3, working: true },
  { day: 4, working: true },
  { day: 5, working: true },
  { day: 6, working: false },
  { day: 7, working: false },
];

let consoleErrorSpy:MockInstance<typeof console.error>;
let hrefBefore:string;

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

/** A saved query document, carrying an id and a name and nothing else the view depends on. */
function queryDocument(id:string):unknown {
  return {
    _type: 'Query',
    id,
    name: 'Calendar',
    _embedded: { elements: [], filters: [] },
    _links: {},
  };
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

/** The pathname of an address, with its query string left to the code that built it. */
function pathnameOf(url:string):string {
  return new URL(url, window.location.origin).pathname;
}

/**
 * Answers every request the mounted page issues, so that mounting it reaches no real server.
 *
 * A query is answered as the calendar's own document, a working week as the fixture above, and every
 * collection the page asks for (meetings, work packages, non-working days) as empty: none of them is what
 * these cases are about, and an answer that is not an error keeps the page out of its failed-load state.
 */
function stubApi():{ urls:() => string[] } {
  const fetchMock = vi.fn((input:unknown):Promise<Response> => {
    const url = urlOf(input);
    const pathname = pathnameOf(url);

    if (pathname === WEEK_DAYS_REQUEST_PATH) {
      return Promise.resolve(jsonResponse(200, collection(WEEKDAYS)));
    }

    if (pathname.startsWith(QUERY_API_PREFIX)) {
      return Promise.resolve(jsonResponse(200, queryDocument(pathname.slice(QUERY_API_PREFIX.length))));
    }

    return Promise.resolve(jsonResponse(200, collection([])));
  });

  vi.stubGlobal('fetch', fetchMock);

  return { urls: () => (fetchMock.mock.calls as unknown[][]).map(([input]) => urlOf(input)) };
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

/**
 * The diagnostics that name the element's own attribute.
 *
 * Filtered rather than counted wholesale: React reports its own warnings through the same channel, and a
 * case about the attribute must not pass or fail on one of those.
 */
function attributeReports():string[] {
  return consoleErrorSpy.mock.calls
    .map((call) => String(call[0]))
    .filter((message) => message.includes(QUERY_ID_ATTRIBUTE));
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
});

afterEach(() => {
  act(() => {
    document.body.replaceChildren();
  });

  // A failed case can leave an element connected; the host removes its own body classes, this clears
  // anything it missed.
  document.body.className = '';
  window.history.replaceState({}, '', hrefBefore);
  localStorage.clear();
  sessionStorage.clear();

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

describe('the query id the page is handed', () => {
  it('adopts the JSON-encoded id the Rails helper wrote into the calendar address', async () => {
    stubApi();

    const element = createHost({ [QUERY_ID_ATTRIBUTE]: '"5"' });

    connect(element);

    // The markup carries the quotes and the view must receive the id itself: a host that passed `"5"`
    // through, quotes and all, would address a calendar by an encoded name that does not exist.
    await waitFor(() => expect(window.location.pathname).toBe(`${CALENDAR_PATH}/5`));
    expect(attributeReports()).toHaveLength(0);
  });

  it.each<[string, Record<string, string>]>([
    ['no data-query-id attribute at all', {}],
    ['a blank data-query-id attribute', { [QUERY_ID_ATTRIBUTE]: '   ' }],
    ['the empty JSON string a calendar that was never saved is written as', { [QUERY_ID_ATTRIBUTE]: '""' }],
  ])('leaves the calendar address alone when the element carries %s', (_description, attributeValues) => {
    const api = stubApi();

    const element = createHost(attributeValues);

    connect(element);

    // All three mean "no saved calendar": the view has to receive no id, so no id is written into the
    // address and the page keeps the calendar list it was routed to.
    expect(window.location.pathname).toBe(CALENDAR_PATH);
    expect(api.urls().filter((url) => url.startsWith(QUERY_API_PREFIX))).toHaveLength(0);
    expect(attributeReports()).toHaveLength(0);
  });

  it.each<[string, string]>([
    ['is not JSON', '{oops'],
    ['is a JSON object rather than a string', '{"id":5}'],
  ])('reports an attribute that %s once and treats it as absent', (_description, attributeValue) => {
    stubApi();

    const element = createHost({ [QUERY_ID_ATTRIBUTE]: attributeValue });

    connect(element);

    // The page still renders: a bad attribute costs the id, never the calendar.
    expect(window.location.pathname).toBe(CALENDAR_PATH);
    // Reported once, naming the attribute, so a page carrying several of them says which one is wrong.
    expect(attributeReports()).toHaveLength(1);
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

  it('keeps the class while another calendar on the page is still connected', () => {
    stubApi();

    const first = createHost();
    const second = createHost();

    connect(first, second);

    disconnect(first);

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
    // Spec files share one browser page, so the stores are emptied before the mount: the claim is that
    // this element writes nothing, not that nothing was left in them by an earlier file.
    localStorage.clear();
    sessionStorage.clear();

    const element = createHost({ [QUERY_ID_ATTRIBUTE]: '"5"' });

    connect(element);

    await waitFor(() => expect(window.location.pathname).toBe(`${CALENDAR_PATH}/5`));

    disconnect(element);

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
});
