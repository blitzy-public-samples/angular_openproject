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

// The `op-react-team-planner-view` host as the Team Planner's Rails view mounts it: the bare tag that
// view writes is registered, the element carries no input at all, the page-level body class the Angular
// entry point used to add follows the element's connection, and a disconnect releases the React tree
// together with the query client the mount owned.
//
// The views are mounted for real rather than stood in for. The browser-mode runner this repository uses
// applies no module mocks, and the host's contract is only observable around the real tree: the request
// the mounted planner issues is what shows the element reached the view, and what the planner then draws
// belongs to TeamPlannerView.spec.ts and Planner.spec.ts rather than being asserted again.
//
// The transport is stubbed with a request that never settles, so the planner stays in the loading state
// it opens in: no case depends on an answer, no rejection can fire, and every address the view reaches
// is still recorded, which is the closed set the cases and the teardown read.

import { waitFor } from '@testing-library/react';
import { act } from 'react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { MockInstance } from 'vitest';
import { PAGE_CHROME_CSS, PAGE_CHROME_STYLE_ID } from '../react/planning/chrome/chromeStyles';
import { queryClientOf } from './react-element-base';
import './react-team-planner-element';

// These cases mount custom elements themselves instead of going through Testing Library's `render`, so
// React has to be told that `act` is in charge. Every connect and disconnect below runs inside `act`,
// which is what flushes the commit and the effects the assertions then read.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?:boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TAG = 'op-react-team-planner-view';
const BODY_CLASS = 'router--team-planner';

// The planner's own grid, which only the real view renders while its query is still on its way.
const PLANNER_GRID_SELECTOR = '.op-team-planner';

const LOCALE = 'en';

// A literal test value. The API client refuses to send anything without a token on the page, and no real
// token belongs in a fixture.
const CSRF_TOKEN = 'test-csrf-token';
const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';

// The page as Rails routes it: a stored planner, which is the only state in which the mounted view reads
// anything at all. The element carries no input, so this address — not an attribute — is what the view's
// first request is derived from.
const PLANNER_PATH = '/projects/demo/team_planners/7';
const SAVED_QUERY_PATH = '/api/v3/queries/7';
const SAVED_QUERY_REQUEST = `${SAVED_QUERY_PATH}?pageSize=0`;
const WEEK_DAYS_REQUEST = '/api/v3/days/week';

/**
 * The families of address the mounted planner reaches: its query and the query forms, the working week
 * and the non-working days, the work packages of its window, the principals its lanes are, the statuses
 * its cards show and the project-scoped forms of those. An address outside these families is a request no
 * endpoint builder of the React tree produces, and the teardown fails the case that made it.
 */
const PERMITTED_REQUEST_PREFIXES = [
  '/api/v3/queries/',
  '/api/v3/days/',
  '/api/v3/work_packages',
  '/api/v3/principals',
  '/api/v3/users',
  '/api/v3/statuses',
  '/api/v3/projects/',
] as const;

/**
 * Every address the mounted view asked the stubbed transport for, in order.
 *
 * Shared by the cases and read once more in the teardown, which is where a request outside the permitted
 * families fails its case: the transport hangs, so a stray request would otherwise leave no trace a case
 * could read.
 */
const requested:string[] = [];

let consoleErrorSpy:MockInstance<typeof console.error>;
let csrfMeta:HTMLMetaElement;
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

/**
 * Stub the transport with one request that never settles.
 *
 * The planner keeps the loading state it opens in, which is what makes a case independent of any answer
 * it would have to describe, and the promise never rejecting is what keeps the run free of an unhandled
 * failure. What the view asked for is recorded either way.
 */
function stubNetwork():void {
  vi.stubGlobal('fetch', vi.fn((input:unknown):Promise<Response> => {
    requested.push(urlOf(input));

    return new Promise<Response>(() => undefined);
  }));
}

/** The requests the saved planner's own document was read with, in the order they were issued. */
function savedQueryRequests():string[] {
  return requested.filter((url) => url.startsWith(SAVED_QUERY_PATH));
}

/** A host element carrying the attributes a Rails call site would write, not yet connected. */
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

/**
 * Let the work a teardown queues run inside the surrounding `act` scope.
 *
 * The planner unmounts the roots it rendered into FullCalendar's lane headers in a microtask, because
 * React refuses to unmount a nested root from inside the commit that still holds it. Awaiting a task
 * inside `act` is what lets those unmounts happen under the same scope as the disconnect that queued
 * them, instead of landing afterwards as updates no `act` covers.
 */
function settleTeardown():Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(() => resolve(), 0);
  });
}

async function disconnect(...elements:HTMLElement[]):Promise<void> {
  await act(async () => {
    elements.forEach((element) => element.remove());
    await settleTeardown();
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

/**
 * Wait until the host has rendered the view.
 *
 * React 19 renders asynchronously, so every case waits for the commit rather than reading the DOM the
 * connect returned into; the condition is the mount node holding a tree, not the node existing.
 */
async function waitForMount(element:HTMLElement):Promise<void> {
  await waitFor(() => expect(mountNodeOf(element).childElementCount).toBeGreaterThan(0));
}

beforeEach(() => {
  requested.length = 0;

  // `document.body` and the browser location are shared by every spec file in the page, so the state a
  // case starts from is written here rather than inherited, and both are put back in the teardown.
  document.body.className = '';
  hrefBefore = window.location.href;
  window.history.replaceState({}, '', PLANNER_PATH);

  document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());

  csrfMeta = document.createElement('meta');
  csrfMeta.name = 'csrf-token';
  csrfMeta.content = CSRF_TOKEN;
  document.head.append(csrfMeta);

  // The translator answers with the key, so no case depends on a shipped string. The setup file installs
  // an i18n instance with no translations loaded, whose lookups answer with missing-translation markers
  // rather than the keys.
  vi.stubGlobal('I18n', { locale: LOCALE, t: (key:string) => key });

  consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  await act(async () => {
    document.body.replaceChildren();
    await settleTeardown();
  });

  // A failed case can leave an element connected; the host removes its own body classes, this clears
  // anything it missed.
  document.body.className = '';
  window.history.replaceState({}, '', hrefBefore);
  csrfMeta.remove();

  consoleErrorSpy.mockRestore();
  vi.unstubAllGlobals();

  const stray = requested.filter((url) => !PERMITTED_REQUEST_PREFIXES.some((prefix) => url.startsWith(prefix)));

  requested.length = 0;

  // Reported by hand rather than with `expect`, which the lint rules keep inside a case: a request to an
  // address no endpoint builder produces fails the case that made it, even where the hanging transport
  // left the case itself nothing to read.
  if (stray.length > 0) {
    throw new Error(`The view requested an address no endpoint builder produces: ${stray.join(', ')}`);
  }
});

describe('registering the tag', () => {
  it('registers op-react-team-planner-view when the module is evaluated', () => {
    const registered = customElements.get(TAG);

    expect(registered).toBeDefined();
    // The Rails view writes this tag, so the module's own import is what has to have upgraded it; an
    // element created before the registration would stay an unknown element forever.
    expect(document.createElement(TAG)).toBeInstanceOf(registered!);
  });
});

describe('mounting the view', () => {
  it('mounts a React tree into a light-DOM node and reads the planner the address names', async () => {
    stubNetwork();

    const element = createHost();

    connect(element);

    await waitForMount(element);

    // The tree lives in the element's light DOM: the existing sass classes, the Primer markup and
    // FullCalendar's injected styles have to reach it, and a shadow root would close all of them out.
    expect(element.shadowRoot).toBeNull();
    expect(element.querySelector(PLANNER_GRID_SELECTOR)).not.toBeNull();

    // The view is the real one rather than a stand-in: it read the saved planner its address names and the
    // working week its timeline shades by, and neither came through an attribute of the element.
    expect(requested).toContain(SAVED_QUERY_REQUEST);
    expect(requested).toContain(WEEK_DAYS_REQUEST);
    // A page that mounted and loaded reports nothing.
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it('carries no input of its own, before or after it connects', async () => {
    stubNetwork();

    const element = createHost();

    // The Rails view renders the bare tag, so there is nothing for the host to read and nothing for it to
    // write back onto the element.
    expect(element.getAttributeNames()).toEqual([]);

    connect(element);

    await waitForMount(element);

    expect(element.getAttributeNames()).toEqual([]);
  });

  it('lets a data attribute the Rails view never writes change nothing it asks for', async () => {
    stubNetwork();

    const plain = createHost();

    connect(plain);

    await waitForMount(plain);

    const requestsOfThePlainPage = savedQueryRequests();

    expect(requestsOfThePlainPage).toEqual([SAVED_QUERY_REQUEST]);

    await disconnect(plain);

    requested.length = 0;

    const stray = createHost({ 'data-query-id': '"99"' });

    connect(stray);

    await waitForMount(stray);

    // The planner reads the page's own address, so an element carrying an id asks for the very same
    // document: a host that had picked the attribute up would address a different planner.
    expect(savedQueryRequests()).toEqual(requestsOfThePlainPage);
    expect(requested.filter((url) => url.includes('99'))).toEqual([]);
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });
});

describe('the class the page hangs off', () => {
  it('adds router--team-planner while it is connected and removes it on disconnect', async () => {
    stubNetwork();

    const element = createHost();

    connect(element);

    expect(document.body).toHaveClass(BODY_CLASS);

    await disconnect(element);

    // The Angular entry point added the class and took it away with itself; leaving it behind would hand
    // the next page the planner's page-level layout.
    expect(document.body).not.toHaveClass(BODY_CLASS);
  });

  it('keeps the class while another planner on the page is still connected', async () => {
    stubNetwork();

    const first = createHost();
    const second = createHost();

    connect(first, second);

    await disconnect(first);

    expect(document.body).toHaveClass(BODY_CLASS);

    await disconnect(second);

    expect(document.body).not.toHaveClass(BODY_CLASS);
  });
});

describe('the chrome stylesheet the page needs', () => {
  // One sheet is installed per document and never removed, so a case reading the install starts from a
  // document without it: the cases above have mounted this element already.
  beforeEach(() => {
    document.querySelectorAll(`#${PAGE_CHROME_STYLE_ID}`).forEach((style) => style.remove());
  });

  it('installs it once, in the head, with the breadcrumb rules scoped to this element', async () => {
    stubNetwork();

    const first = createHost();
    const second = createHost();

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

    // A second planner on the page finds the sheet already there and adds no other.
    expect(document.querySelectorAll(`#${PAGE_CHROME_STYLE_ID}`)).toHaveLength(1);

    await disconnect(first, second);

    // The rules are page state rather than mount state, so a disconnect leaves them in place.
    expect(document.getElementById(PAGE_CHROME_STYLE_ID)).toBe(installed);
  });
});

describe('disconnecting', () => {
  it('unmounts the view and releases the client the mount owned', async () => {
    stubNetwork();

    const element = createHost();

    connect(element);

    await waitForMount(element);

    const mountNode = mountNodeOf(element);

    expect(queryClientOf(element)).toBeDefined();

    await disconnect(element);

    // The mount node stays for a reconnect, emptied of the tree that lived in it, and the client the mount
    // created is gone with it.
    expect(mountNode.childElementCount).toBe(0);
    expect(queryClientOf(element)).toBeUndefined();
  });

  it('mounts one fresh view with a client of its own when it connects again', async () => {
    stubNetwork();

    const element = createHost();

    connect(element);

    await waitForMount(element);

    const firstClient = queryClientOf(element);

    expect(firstClient).toBeDefined();

    await disconnect(element);
    connect(element);

    await waitForMount(element);

    // One mount node and a client of its own: a second node would be a tree mounted twice, and the first
    // mount's client would be a cache outliving the view that filled it.
    expect(element.children).toHaveLength(1);
    expect(document.body).toHaveClass(BODY_CLASS);
    expect(queryClientOf(element)).toBeDefined();
    expect(queryClientOf(element)).not.toBe(firstClient);
  });
});

describe('two planners on one page', () => {
  it('gives each element its own client and keeps them apart on disconnect', async () => {
    stubNetwork();

    const first = createHost();
    const second = createHost();

    connect(first, second);

    await waitForMount(first);
    await waitForMount(second);

    const firstClient = queryClientOf(first);
    const secondClient = queryClientOf(second);

    expect(firstClient).toBeDefined();
    expect(secondClient).toBeDefined();
    expect(firstClient).not.toBe(secondClient);

    firstClient?.setQueryData(['op-test-planner-mount'], 'first mount only');

    expect(secondClient?.getQueryData(['op-test-planner-mount'])).toBeUndefined();

    await disconnect(first);

    // The surviving planner keeps its own view and its own cache: the departed one took neither with it.
    expect(queryClientOf(first)).toBeUndefined();
    expect(queryClientOf(second)).toBe(secondClient);
    expect(mountNodeOf(second).childElementCount).toBeGreaterThan(0);
    expect(secondClient?.getQueryData(['op-test-planner-mount'])).toBeUndefined();
    expect(requested).toContain(SAVED_QUERY_REQUEST);
  });
});

describe('the browser state it leaves', () => {
  it('writes nothing into local or session storage', async () => {
    stubNetwork();
    // Spec files share one browser page, so the assertion is that one mount and its teardown add
    // nothing to either store, not that an earlier file left no entry behind.
    const localBefore = localStorage.length;
    const sessionBefore = sessionStorage.length;
    const element = createHost();

    connect(element);

    await waitForMount(element);

    await disconnect(element);

    // Neither store gains a credential, a cached resource or a page state: what the view needs it reads
    // from the page and from the API, freshly, on every mount.
    expect(localStorage.length).toBe(localBefore);
    expect(sessionStorage.length).toBe(sessionBefore);
  });
});

