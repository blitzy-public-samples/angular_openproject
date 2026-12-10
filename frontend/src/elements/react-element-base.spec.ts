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

import { act, createElement, useEffect } from 'react';
import type { ReactElement } from 'react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { MockInstance } from 'vitest';
import { usePageContext } from '../react/planning/context/pageContext';
import type { PageContext } from '../react/planning/context/pageContext';
import { useQuery, useQueryClient } from '../react/planning/state/QueryProvider';
import type { QueryClient } from '../react/planning/state/QueryProvider';
import {
  defineReactElement, parseJsonAttribute, queryClientOf, readJsonStringAttribute,
} from './react-element-base';
import type { ReactElementHostContext } from './react-element-base';

// These specs mount custom elements themselves instead of going through Testing Library's
// `render`, so React has to be told that `act` is in charge. Every mount, unmount and page reset
// below runs inside `act`, which is what flushes the commits the assertions then read.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?:boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PROBE_QUERY_KEY = ['op-test-react-element-base-probe'];

const HOST_TAG = 'op-test-planning-view';
const BODY_CLASS_TAG = 'op-test-planning-body-class-view';
const THROWING_TAG = 'op-test-planning-throwing-view';
const GUARD_TAG = 'op-test-planning-guarded-view';
const QUERY_TAG = 'op-test-planning-query-view';
const STYLE_SHEET_TAG = 'op-test-planning-stylesheet-view';

const STYLE_SHEET_ID = 'op-test-planning-stylesheet';
const STYLE_SHEET_CSS = 'op-test-planning-stylesheet-view { display: block; height: 100%; }';

const PENDING_QUERY_KEY = ['op-test-react-element-base-pending-query'];

interface ProbeProps {
  readonly label:string;
  readonly queryId:string|undefined;
}

interface MountRecord {
  readonly props:ProbeProps;
  readonly context:ReactElementHostContext;
}

interface ProvidedContext {
  readonly pageContext:PageContext;
  readonly queryClient:QueryClient;
}

/**
 * What each mount of {@link HOST_TAG} and {@link BODY_CLASS_TAG} was built with. Recorded in the
 * definition's `render`, which the host calls exactly once per mount, so the count is the number of
 * trees mounted rather than the number of React renders.
 */
const mounts:MountRecord[] = [];
const bodyClassMounts:MountRecord[] = [];

/**
 * What the mounted view itself read from its providers, and how often a view was torn down.
 */
const providedContexts:ProvidedContext[] = [];
const viewCleanups:number[] = [];

/**
 * The abort signal of every request the query probe started, in order.
 *
 * The query never settles, so its signal is the only trace an in-flight request leaves: a mount that is
 * torn down has to abort it, and a request still running is work outliving the view that started it.
 */
const startedSignals:AbortSignal[] = [];

function ProbeView({ props }:{ props:ProbeProps }):ReactElement {
  const pageContext = usePageContext();
  const queryClient = useQueryClient();

  useEffect(() => {
    providedContexts.push({ pageContext, queryClient });

    return () => {
      viewCleanups.push(1);
    };
  }, [pageContext, queryClient]);

  return createElement(
    'p',
    { className: 'op-test-probe-label' },
    `${props.label} ${pageContext.project?.id ?? 'global'}`,
  );
}

function ThrowingView():ReactElement {
  throw new Error('view exploded');
}

/**
 * Starts one request through the mount's own query client and never lets it finish.
 *
 * The query is read through {@link useQuery} re-exported by the planning provider module, which is the only
 * module allowed to reach the query cache library, so the probe sees the same client, defaults and abort
 * behaviour every ported view sees.
 */
function PendingQueryView():ReactElement {
  useQuery({
    queryKey: PENDING_QUERY_KEY,
    queryFn: ({ signal }) => {
      startedSignals.push(signal);

      return new Promise<never>(() => undefined);
    },
  });

  return createElement('p', { className: 'op-test-probe-pending' }, 'request in flight');
}

defineReactElement<ProbeProps>({
  tag: HOST_TAG,
  readProps: (element) => ({
    label: element.getAttribute('data-label') ?? 'no label',
    queryId: readJsonStringAttribute(element, 'data-query-id'),
  }),
  render: (props, context) => {
    mounts.push({ props, context });

    return createElement(ProbeView, { props });
  },
});

defineReactElement<ProbeProps>({
  tag: BODY_CLASS_TAG,
  bodyClasses: ['router--calendar'],
  readProps: (element) => ({
    label: element.getAttribute('data-label') ?? 'no label',
    queryId: undefined,
  }),
  render: (props, context) => {
    bodyClassMounts.push({ props, context });

    return createElement(ProbeView, { props });
  },
});

defineReactElement<void>({
  tag: THROWING_TAG,
  readProps: () => undefined,
  render: () => createElement(ThrowingView),
});

defineReactElement<void>({
  tag: GUARD_TAG,
  readProps: () => undefined,
  render: () => createElement('p', { className: 'op-test-first-definition' }, 'first definition'),
});

defineReactElement<void>({
  tag: QUERY_TAG,
  readProps: () => undefined,
  render: () => createElement(PendingQueryView),
});

defineReactElement<void>({
  tag: STYLE_SHEET_TAG,
  styleSheets: [{ id: STYLE_SHEET_ID, css: STYLE_SHEET_CSS }],
  readProps: () => undefined,
  render: () => createElement('p', { className: 'op-test-probe-label' }, 'styled view'),
});

// Defining the same tag a second time must change nothing: the guard returns before
// `customElements.define` is reached, so neither of these functions can ever run.
defineReactElement<void>({
  tag: GUARD_TAG,
  readProps: () => {
    throw new Error('the second definition must not be registered');
  },
  render: () => createElement('p', { className: 'op-test-second-definition' }, 'second definition'),
});

function appendMetaTag(attributes:Record<string, string>):void {
  const meta = document.createElement('meta');

  Object.entries(attributes).forEach(([name, value]) => meta.setAttribute(name, value));
  document.head.appendChild(meta);
}

function writePageMetaTags(projectId = '42'):void {
  appendMetaTag({
    name: 'current_project',
    'data-project-id': projectId,
    'data-project-identifier': 'demo-project',
    'data-project-name': 'Demo project',
  });
  appendMetaTag({
    name: 'current_user',
    'data-id': '7',
    'data-name': 'Jane Doe',
    'data-logged-in': 'true',
    'data-time-zone': 'Europe/Berlin',
  });
}

function removeMetaTags():void {
  document.head
    .querySelectorAll('meta[name="current_project"], meta[name="current_user"]')
    .forEach((meta) => meta.remove());
}

function createHost(tag:string, attributeValues:Record<string, string> = {}):HTMLElement {
  const element = document.createElement(tag);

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

describe('react element host', () => {
  let consoleErrorSpy:MockInstance<typeof console.error>;

  beforeEach(() => {
    // React reports a caught render error through the root as well, and the
    // malformed-attribute cases log one entry each. Silencing keeps the output
    // readable; the assertions below count the entries they care about.
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    mounts.length = 0;
    bodyClassMounts.length = 0;
    providedContexts.length = 0;
    viewCleanups.length = 0;
    startedSignals.length = 0;
  });

  afterEach(() => {
    act(() => {
      document.body.replaceChildren();
    });

    // A failed case can leave an element connected, and `document.body` is shared by every spec
    // in this file; the base releases its own class on disconnect, this clears anything it missed.
    document.body.className = '';

    // A sheet belongs to the document rather than to the elements that installed it, so it outlives
    // this file's disconnects; removing it here keeps the sheet one case installs from reaching the next.
    document.getElementById(STYLE_SHEET_ID)?.remove();

    removeMetaTags();
    consoleErrorSpy.mockRestore();
  });

  describe('mounting', () => {
    it('registers the element and mounts one React tree into a light-DOM node of its own', () => {
      writePageMetaTags();

      const element = createHost(HOST_TAG, { 'data-label': 'Sprint 12' });

      connect(element);

      expect(customElements.get(HOST_TAG)).toBeDefined();
      expect(element).toHaveTextContent('Sprint 12 42');
      expect(element.shadowRoot).toBeNull();

      const mountNode = element.firstElementChild;

      expect(mountNode).toBeInstanceOf(HTMLDivElement);
      expect(mountNode?.className).toBe('');
      expect(mountNode?.firstElementChild).toHaveClass('op-test-probe-label');
      expect(mounts).toHaveLength(1);
    });

    it('parses the attributes into props once per mount', () => {
      const element = createHost(HOST_TAG, { 'data-label': 'Sprint 12', 'data-query-id': '"31"' });

      connect(element);

      expect(mounts).toHaveLength(1);
      expect(mounts[0].props).toEqual({ label: 'Sprint 12', queryId: '31' });
      expect(element).toHaveTextContent('Sprint 12');
    });

    it.each<[string, Record<string, string>]>([
      ['no attribute at all', {}],
      ['a blank attribute', { 'data-query-id': '   ' }],
      ['an empty JSON string, the value Rails emits for no saved view', { 'data-query-id': '""' }],
    ])('mounts the view without the input when the element carries %s', (_description, attributeValues) => {
      const element = createHost(HOST_TAG, { 'data-label': 'Sprint 12', ...attributeValues });

      connect(element);

      expect(mounts).toHaveLength(1);
      expect(mounts[0].props.queryId).toBeUndefined();
      expect(element).toHaveTextContent('Sprint 12');
      expect(consoleErrorSpy).not.toHaveBeenCalled();
    });

    it('mounts the view without the input and reports a malformed attribute once', () => {
      const element = createHost(HOST_TAG, { 'data-label': 'Sprint 12', 'data-query-id': '{not json' });

      connect(element);

      // One broken attribute degrades the view that reads it; it never throws out of the connect.
      expect(mounts).toHaveLength(1);
      expect(mounts[0].props.queryId).toBeUndefined();
      expect(element).toHaveTextContent('Sprint 12');
      expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
      expect(consoleErrorSpy.mock.calls[0][0]).toBe('Failed to parse the "data-query-id" attribute:');
    });

    it('reports no client for an element that has never connected', () => {
      const element = createHost(HOST_TAG, { 'data-label': 'Sprint 12' });

      expect(queryClientOf(element)).toBeUndefined();

      connect(element);

      expect(queryClientOf(element)).toBeDefined();
      expect(element).toHaveTextContent('Sprint 12');
    });

    it('reads the page context from the document, once per mount', () => {
      writePageMetaTags();

      const element = createHost(HOST_TAG, { 'data-label': 'Calendar' });

      connect(element);

      const { pageContext } = mounts[0].context;

      expect(pageContext.project).toEqual({ id: '42', identifier: 'demo-project', name: 'Demo project' });
      expect(pageContext.currentUser).toEqual({
        id: '7',
        name: 'Jane Doe',
        loggedIn: true,
        timeZone: 'Europe/Berlin',
      });
      expect(pageContext.globalMode).toBe(false);

      // A meta tag rewritten after the mount does not reach the mounted view …
      document.head.querySelector('meta[name="current_project"]')?.setAttribute('data-project-id', '99');

      expect(mounts[0].context.pageContext.project?.id).toBe('42');
      expect(element).toHaveTextContent('Calendar 42');

      // … while a fresh mount reads the page it now lives on.
      disconnect(element);
      connect(element);

      expect(mounts).toHaveLength(2);
      expect(mounts[1].context.pageContext.project?.id).toBe('99');
      expect(element).toHaveTextContent('Calendar 99');
    });

    it('runs in global mode when the page carries no project', () => {
      appendMetaTag({ name: 'current_user', 'data-id': '', 'data-name': '', 'data-logged-in': 'false' });

      const element = createHost(HOST_TAG, { 'data-label': 'Charts' });

      connect(element);

      expect(mounts[0].context.pageContext.project).toBeUndefined();
      expect(mounts[0].context.pageContext.globalMode).toBe(true);
      expect(mounts[0].context.pageContext.currentUser.loggedIn).toBe(false);
      expect(element).toHaveTextContent('Charts global');
    });

    it('hands the view the mount own query client and the same page context', () => {
      writePageMetaTags();

      const element = createHost(HOST_TAG, { 'data-label': 'Planner' });

      connect(element);

      expect(providedContexts).toHaveLength(1);
      expect(providedContexts[0].queryClient).toBe(mounts[0].context.queryClient);
      expect(providedContexts[0].pageContext).toBe(mounts[0].context.pageContext);
      expect(queryClientOf(element)).toBe(mounts[0].context.queryClient);
      expect(element).toHaveTextContent('Planner 42');
    });
  });

  describe('teardown', () => {
    it('unmounts the view, releases the client and empties the mount node of its own accord', async () => {
      const element = createHost(HOST_TAG, { 'data-label': 'Sprint 12' });

      connect(element);

      const { queryClient } = mounts[0].context;
      const mountNode = element.firstElementChild;

      queryClient.setQueryData(PROBE_QUERY_KEY, 'cached');

      disconnect(element);

      expect(viewCleanups).toHaveLength(1);
      expect(mountNode?.childElementCount).toBe(0);
      expect(queryClientOf(element)).toBeUndefined();
      await vi.waitFor(() => expect(queryClient.getQueryCache().getAll()).toHaveLength(0));

      // The empty mount node stays, so a reconnect renders into it again.
      expect(element.firstElementChild).toBe(mountNode);
    });

    it('removes the body classes it added and leaves the classes the page set alone', () => {
      const element = createHost(BODY_CLASS_TAG, { 'data-label': 'Charts' });
      element.classList.add('d-block');

      connect(element);

      expect(bodyClassMounts).toHaveLength(1);
      expect(document.body).toHaveClass('router--calendar');
      expect(element).toHaveClass('d-block');

      disconnect(element);

      expect(document.body).not.toHaveClass('router--calendar');
      expect(element).toHaveClass('d-block');
    });

    it('aborts a request that is still in flight when the element disconnects', async () => {
      const element = createHost(QUERY_TAG);

      connect(element);

      await vi.waitFor(() => expect(startedSignals).toHaveLength(1));
      expect(startedSignals[0].aborted).toBe(false);

      disconnect(element);

      // Cancelling comes after the unmount, so a view being torn down never sees an emptied cache.
      await vi.waitFor(() => expect(startedSignals[0].aborted).toBe(true));
      expect(queryClientOf(element)).toBeUndefined();
      expect(element.firstElementChild?.childElementCount).toBe(0);
    });

    it('writes nothing into local or session storage while a view is mounted', async () => {
      // Spec files share one browser page, so the assertion is that one mount and its teardown add
      // nothing to either store, not that an earlier spec left no entry behind.
      const localBefore = localStorage.length;
      const sessionBefore = sessionStorage.length;
      const element = createHost(HOST_TAG, { 'data-label': 'Sprint 12' });

      connect(element);

      await vi.waitFor(() => expect(element).toHaveTextContent('Sprint 12'));

      disconnect(element);

      expect(localStorage.length).toBe(localBefore);
      expect(sessionStorage.length).toBe(sessionBefore);
    });
  });

  describe('reconnecting', () => {
    it('does not mount a second tree when it connects again without disconnecting', () => {
      const element = createHost(HOST_TAG, { 'data-label': 'Sprint 12' });

      connect(element);

      const firstClient = queryClientOf(element);

      act(() => {
        (element as HTMLElement & { connectedCallback():void }).connectedCallback();
      });

      expect(mounts).toHaveLength(1);
      expect(queryClientOf(element)).toBe(firstClient);
      expect(element).toHaveTextContent('Sprint 12');
    });

    it('mounts a fresh tree with a new client after a disconnect', async () => {
      const element = createHost(BODY_CLASS_TAG, { 'data-label': 'Charts' });

      connect(element);

      const firstClient = queryClientOf(element);
      const firstContext = providedContexts[0];

      firstClient?.setQueryData(PROBE_QUERY_KEY, 'first mount only');

      disconnect(element);
      connect(element);

      expect(bodyClassMounts).toHaveLength(2);
      expect(providedContexts).toHaveLength(2);
      expect(queryClientOf(element)).not.toBe(firstClient);
      expect(queryClientOf(element)).toBe(providedContexts[1].queryClient);
      expect(providedContexts[1].pageContext).not.toBe(firstContext.pageContext);
      expect(document.body).toHaveClass('router--calendar');
      await vi.waitFor(() => expect(firstClient?.getQueryCache().getAll()).toHaveLength(0));
    });
  });

  describe('two elements on one page', () => {
    it('gives each element its own client and keeps their caches apart', async () => {
      const first = createHost(HOST_TAG, { 'data-label': 'First' });
      const second = createHost(HOST_TAG, { 'data-label': 'Second' });

      connect(first, second);

      const [firstMount, secondMount] = mounts;

      expect(firstMount.context.queryClient).not.toBe(secondMount.context.queryClient);
      expect(queryClientOf(first)).toBe(firstMount.context.queryClient);
      expect(queryClientOf(second)).toBe(secondMount.context.queryClient);
      expect(first).toHaveTextContent('First');
      expect(second).toHaveTextContent('Second');

      firstMount.context.queryClient.setQueryData(PROBE_QUERY_KEY, 'first only');

      expect(secondMount.context.queryClient.getQueryData(PROBE_QUERY_KEY)).toBeUndefined();

      disconnect(first);

      expect(queryClientOf(first)).toBeUndefined();
      expect(queryClientOf(second)).toBe(secondMount.context.queryClient);
      expect(second).toHaveTextContent('Second');
      await vi.waitFor(() => expect(firstMount.context.queryClient.getQueryCache().getAll()).toHaveLength(0));
      expect(secondMount.context.queryClient.getQueryData(PROBE_QUERY_KEY)).toBeUndefined();
    });

    it('keeps a body class until the last element holding it disconnects', () => {
      const first = createHost(BODY_CLASS_TAG, { 'data-label': 'First' });
      const second = createHost(BODY_CLASS_TAG, { 'data-label': 'Second' });

      connect(first, second);

      expect(document.body).toHaveClass('router--calendar');

      disconnect(first);

      expect(document.body).toHaveClass('router--calendar');
      expect(second).toHaveTextContent('Second');

      disconnect(second);

      expect(document.body).not.toHaveClass('router--calendar');
    });
  });

  describe('stylesheets', () => {
    it('installs the sheet its definition declares once per document and keeps it after a disconnect', () => {
      const first = createHost(STYLE_SHEET_TAG);
      const second = createHost(STYLE_SHEET_TAG);

      connect(first);

      const installed = document.getElementById(STYLE_SHEET_ID);

      expect(installed).toBeInstanceOf(HTMLStyleElement);
      expect(installed?.parentElement).toBe(document.head);
      expect(installed?.textContent).toBe(STYLE_SHEET_CSS);
      expect(first).toHaveTextContent('styled view');

      connect(second);

      // A second element of the same tag finds the sheet already in the document and adds no other.
      expect(document.querySelectorAll(`#${STYLE_SHEET_ID}`)).toHaveLength(1);
      expect(second).toHaveTextContent('styled view');

      disconnect(first, second);

      // The rules are page state rather than mount state, so a disconnect leaves them in place.
      expect(document.getElementById(STYLE_SHEET_ID)).toBe(installed);
    });

    it('installs no sheet for a definition that declares none', () => {
      const sheetsBefore = document.head.querySelectorAll('style').length;
      const element = createHost(HOST_TAG, { 'data-label': 'No sheet' });

      connect(element);

      expect(element).toHaveTextContent('No sheet');
      expect(document.head.querySelectorAll('style')).toHaveLength(sheetsBefore);
      expect(document.getElementById(STYLE_SHEET_ID)).toBeNull();
    });
  });

  describe('failure containment', () => {
    it('shows the fallback inside the element when a view throws while rendering', () => {
      const element = createHost(THROWING_TAG);
      const sibling = createHost(HOST_TAG, { 'data-label': 'Sibling' });

      connect(element, sibling);

      expect(element.querySelector('.op-planning-error')).toHaveTextContent('view exploded');
      expect(sibling).toHaveTextContent('Sibling');
      expect(queryClientOf(sibling)).toBeDefined();
    });

    it('keeps the first definition when the same tag is defined again', () => {
      const registered = customElements.get(GUARD_TAG);
      const element = createHost(GUARD_TAG);

      // A third definition of a registered tag is a no-op rather than the `NotSupportedError`
      // `customElements.define` throws, so the constructor the page already upgraded against stays.
      expect(() => defineReactElement<void>({
        tag: GUARD_TAG,
        readProps: () => undefined,
        render: () => createElement('p', { className: 'op-test-third-definition' }, 'third definition'),
      })).not.toThrow();

      expect(customElements.get(GUARD_TAG)).toBe(registered);
      expect(registered).toBeDefined();

      connect(element);

      expect(element.querySelector('.op-test-first-definition')).not.toBeNull();
      expect(element.querySelector('.op-test-second-definition')).toBeNull();
      expect(element.querySelector('.op-test-third-definition')).toBeNull();
      expect(element).not.toHaveTextContent('second definition');
    });
  });
});

describe('parseJsonAttribute', () => {
  let consoleErrorSpy:MockInstance<typeof console.error>;

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  it('returns the parsed value of a valid JSON attribute', () => {
    const element = createHost('div', { 'data-chart-data': '{"series":[1,2]}' });

    expect(parseJsonAttribute(element, 'data-chart-data')).toEqual({ series: [1, 2] });
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it('keeps JSON null distinct from an absent attribute', () => {
    const element = createHost('div', { 'data-chart-data': 'null' });

    expect(parseJsonAttribute(element, 'data-chart-data')).toBeNull();
  });

  it('reports a malformed attribute once and returns undefined instead of throwing', () => {
    const element = createHost('div', { 'data-chart-data': '{not json' });

    expect(parseJsonAttribute(element, 'data-chart-data')).toBeUndefined();
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
    expect(consoleErrorSpy.mock.calls[0][0]).toBe('Failed to parse the "data-chart-data" attribute:');
    expect(consoleErrorSpy.mock.calls[0][1]).toBeInstanceOf(Error);
  });

  it.each<[string, Record<string, string>]>([
    ['an absent attribute', {}],
    ['a blank attribute', { 'data-chart-data': '   ' }],
  ])('treats %s as not supplied', (_description, attributeValues) => {
    const element = createHost('div', attributeValues);

    expect(parseJsonAttribute(element, 'data-chart-data')).toBeUndefined();
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });
});

describe('readJsonStringAttribute', () => {
  let consoleErrorSpy:MockInstance<typeof console.error>;

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  it.each([
    ['a JSON-encoded string', '"31"', '31'],
    ['a JSON number', '31', '31'],
  ])('reads %s', (_description, attributeValue, expected) => {
    const element = createHost('div', { 'data-query-id': attributeValue });

    expect(readJsonStringAttribute(element, 'data-query-id')).toBe(expected);
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, string>]>([
    ['an absent attribute', {}],
    ['an empty string', { 'data-query-id': '""' }],
    ['JSON null', { 'data-query-id': 'null' }],
  ])('treats %s as not supplied', (_description, attributeValues) => {
    const element = createHost('div', attributeValues);

    expect(readJsonStringAttribute(element, 'data-query-id')).toBeUndefined();
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['an object', '{"id":"31"}'],
    ['an array', '[31]'],
    ['a boolean', 'true'],
  ])('reports %s once and treats the attribute as absent', (_description, attributeValue) => {
    const element = createHost('div', { 'data-query-id': attributeValue });

    expect(readJsonStringAttribute(element, 'data-query-id')).toBeUndefined();
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
    expect(consoleErrorSpy.mock.calls[0][0]).toContain('"data-query-id"');
  });

  it('reports a malformed attribute once in total', () => {
    const element = createHost('div', { 'data-query-id': '{not json' });

    expect(readJsonStringAttribute(element, 'data-query-id')).toBeUndefined();
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
    expect(consoleErrorSpy.mock.calls[0][0]).toBe('Failed to parse the "data-query-id" attribute:');
  });
});
