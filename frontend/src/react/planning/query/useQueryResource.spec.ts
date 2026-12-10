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

import {
  act, cleanup, renderHook, waitFor,
} from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { Mock } from 'vitest';
import { defaultQueryPath, queryPath } from '../api/endpoints';
import type { HalResourceShape } from '../api/hal';
import { PageContextProvider } from '../context/pageContext';
import { QueryProvider } from '../state/QueryProvider';
import { MAX_DISPLAYED, queryParamsFromProps } from './useQueryProps';
import { deriveQueryPropsFromQuery, useQueryResource } from './useQueryResource';
import type { QueryResourceOptions } from './useQueryResource';

const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';
// Every value below is synthetic: a spec never carries a real token or a real site key.
const CSRF_TOKEN = 'test-csrf-token';
const SAVED_CALENDAR_PATH = '/projects/demo/calendars/7';
const NEW_CALENDAR_PATH = '/projects/demo/calendars/new';
/** The identifier the page's project meta tag carries, which is also the project the paths name. */
const PROJECT_IDENTIFIER = 'demo';
const WINDOW_START = '2026-01-05';
const WINDOW_END = '2026-02-01';
const OPERATOR_BETWEEN = '%3C%3Ed';

/**
 * The fixtures are HAL bodies as the API sends them, and the hook's parameter is the narrowed view of one:
 * `_links` holds arrays of links there just as it holds single links, which the narrowed type does not spell.
 */
function halDocument(body:unknown):HalResourceShape {
  return body as HalResourceShape;
}

/** The query the calendar's own page loads: two columns, a sort, and three filters, one of them a window. */
const SAVED_QUERY = halDocument({
  _type: 'Query',
  id: 7,
  name: 'Calendar',
  showHierarchies: false,
  includeSubprojects: false,
  sums: false,
  timelineVisible: false,
  displayRepresentation: 'cards',
  highlightingMode: 'inline',
  timestamps: ['P1D'],
  filters: [
    {
      _type: 'StatusQueryFilter',
      name: 'Status',
      _links: {
        filter: { href: '/api/v3/queries/filters/status', title: 'Status' },
        operator: { href: '/api/v3/queries/operators/*', title: 'is (OR)' },
        values: [],
      },
    },
    {
      _type: 'DatesIntervalQueryFilter',
      name: 'Dates',
      // A window is not a filter on records, so the API renders each bound as a plain string in the filter's
      // own `values` array and publishes no `_links.values` for it.
      values: ['2025-12-01', '2025-12-31'],
      _links: {
        filter: { href: '/api/v3/queries/filters/datesInterval', title: 'Dates' },
        operator: { href: `/api/v3/queries/operators/${OPERATOR_BETWEEN}`, title: 'between' },
      },
    },
    {
      _type: 'AssigneeQueryFilter',
      name: 'Assignee',
      _links: {
        filter: { href: '/api/v3/queries/filters/assignee', title: 'Assignee' },
        operator: { href: '/api/v3/queries/operators/%3D', title: 'is' },
        values: [{ href: '/api/v3/users/3', title: 'Jane Doe' }],
      },
    },
  ],
  _links: {
    self: { href: '/api/v3/queries/7' },
    columns: [
      { href: '/api/v3/queries/columns/id', title: 'ID' },
      { href: '/api/v3/queries/columns/subject', title: 'Subject' },
    ],
    sortBy: [{ href: '/api/v3/queries/sort_bys/id-asc', title: 'ID (Ascending)' }],
    groupBy: { href: null, title: null },
    results: { href: '/api/v3/work_packages' },
  },
});

/**
 * The default query of a project, as `GET /api/v3/projects/:identifier/queries/default` answers it: an
 * unsaved document carrying the one filter `Query#add_default_filter` gives every query.
 */
const DEFAULT_QUERY = halDocument({
  _type: 'Query',
  id: null,
  name: '',
  showHierarchies: true,
  includeSubprojects: false,
  sums: false,
  timelineVisible: false,
  displayRepresentation: 'table',
  filters: [
    {
      _type: 'StatusQueryFilter',
      name: 'Status',
      _links: {
        filter: { href: '/api/v3/queries/filters/status', title: 'Status' },
        operator: { href: '/api/v3/queries/operators/o', title: 'open' },
        values: [],
      },
    },
  ],
  _links: {
    self: { href: '/api/v3/projects/3/queries/default' },
    schema: { href: '/api/v3/projects/3/queries/schema' },
    update: { href: '/api/v3/queries/form', method: 'post' },
  },
});

/** A query that shows sums, a timeline, a group-by, a sort and non-default highlighting. */
const TIMELINE_QUERY = halDocument({
  sums: true,
  includeSubprojects: true,
  showHierarchies: true,
  timelineVisible: true,
  timelineLabels: { left: 'startDate', right: 'dueDate' },
  timelineZoomLevel: 'day',
  timestamps: ['P1D', 'P1W'],
  displayRepresentation: 'table',
  highlightingMode: 'block',
  _embedded: {
    groupBy: { id: 'status', _links: { self: { href: '/api/v3/queries/group_bys/status' } } },
  },
  _links: {
    columns: [{ href: '/api/v3/queries/columns/subject', title: 'Subject' }],
    sortBy: [{ href: '/api/v3/queries/sort_bys/subject-desc', title: 'Subject (Descending)' }],
  },
});

/**
 * A query highlighting attributes in the mode the API defaults to, in the draft the API renders for a request
 * that names no saved query: it carries no id, so it is not a persisted query.
 */
const INLINE_QUERY = halDocument({
  highlightingMode: 'inline',
  _embedded: {
    highlightedAttributes: [
      { id: 'status', _links: { self: { href: '/api/v3/queries/columns/status' } } },
      { _links: { self: { href: '/api/v3/queries/columns/priority' } } },
    ],
  },
});

/** The same highlighting on a query the server stored, which is what `GET /api/v3/queries/:id` answers. */
const PERSISTED_INLINE_QUERY = halDocument({
  _type: 'Query',
  id: 11,
  name: 'Inline',
  highlightingMode: 'inline',
  _embedded: {
    highlightedAttributes: [
      { id: 'status', _links: { self: { href: '/api/v3/queries/columns/status' } } },
      { _links: { self: { href: '/api/v3/queries/columns/priority' } } },
    ],
  },
});

/** A stored query whose inline mode highlights no attribute at all. */
const PERSISTED_INLINE_QUERY_WITHOUT_ATTRIBUTES = halDocument({
  _type: 'Query',
  id: 12,
  name: 'Inline without attributes',
  highlightingMode: 'inline',
});

/** A query whose filters carry a boolean value and a window, neither of them a filter on records. */
const SHORTHAND_FILTER_QUERY = halDocument({
  filters: [
    {
      // A boolean list is not a filter on records, so its values are the filter's own top-level array.
      values: [true],
      _links: {
        filter: { href: '/api/v3/queries/filters/manualSortOrder' },
        operator: { href: '/api/v3/queries/operators/%3D' },
      },
    },
    {
      // A date is not a resource either: each bound travels as a plain string in that same array.
      values: ['2025-12-01', '2025-12-31'],
      _links: {
        filter: { href: '/api/v3/queries/filters/createdAt' },
        operator: { href: `/api/v3/queries/operators/${OPERATOR_BETWEEN}` },
      },
    },
  ],
});

/**
 * A saved query holding the three filter shapes a calendar meets, each as the API renders it: a text filter
 * with a value, the window the query was saved with, and a filter on a record.
 *
 * The first two carry their values in the filter's own `values` array and publish no resource links; the
 * third publishes `_links.values` of resource links and no top-level array. Both shapes have to reach the
 * request, or a saved query's filters narrow nothing.
 */
const TEXT_AND_RECORD_FILTER_QUERY = halDocument({
  _type: 'Query',
  id: 9,
  filters: [
    {
      _type: 'SubjectQueryFilter',
      name: 'Subject',
      values: ['zzz-no-such-subject'],
      _links: {
        filter: { href: '/api/v3/queries/filters/subject', title: 'Subject' },
        operator: { href: '/api/v3/queries/operators/~', title: 'contains' },
      },
    },
    {
      _type: 'DatesIntervalQueryFilter',
      name: 'Dates',
      values: ['2025-12-01', '2025-12-31'],
      _links: {
        filter: { href: '/api/v3/queries/filters/datesInterval', title: 'Dates' },
        operator: { href: `/api/v3/queries/operators/${OPERATOR_BETWEEN}`, title: 'between' },
      },
    },
    {
      _type: 'AssigneeQueryFilter',
      name: 'Assignee',
      _links: {
        filter: { href: '/api/v3/queries/filters/assignee', title: 'Assignee' },
        operator: { href: '/api/v3/queries/operators/%3D', title: 'is' },
        values: [{ href: '/api/v3/users/3', title: 'Jane Doe' }],
      },
    },
  ],
});

/** Mounts one planning view, so the hook runs on the query client the view would own. */
function wrapper({ children }:{ children:ReactNode }):ReactElement {
  return createElement(
    PageContextProvider,
    null,
    createElement(QueryProvider, null, children),
  );
}

/**
 * The project the page was rendered for, as Rails writes it into the page head. A case that removes the
 * tag drives the global, project-less mode.
 */
function installProjectMeta(identifier = PROJECT_IDENTIFIER):HTMLMetaElement {
  const meta = document.createElement('meta');

  meta.name = 'current_project';
  meta.dataset.projectId = '3';
  meta.dataset.projectIdentifier = identifier;
  meta.dataset.projectName = 'Demo project';
  document.head.append(meta);

  return meta;
}

/** A HAL document, as API v3 answers a successful read. */
function jsonResponse(status:number, body:unknown):Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/hal+json' },
  });
}

function goTo(location:string):void {
  window.history.replaceState({}, '', location);
}

/** A response a case holds back, so the loading state is observable before the answer arrives. */
function deferredResponse():{ promise:Promise<Response>; resolve:(response:Response) => void } {
  let resolve!:(response:Response) => void;
  const promise = new Promise<Response>((settle) => {
    resolve = settle;
  });

  return { promise, resolve };
}

/**
 * The HTTP status the API client types a failure with.
 *
 * Read structurally so that the spec asserts the contract the hook publishes — an `Error` carrying the status
 * and the API's message — without reaching for the error module the client implements it with.
 */
function statusOf(error:Error|undefined):unknown {
  return (error as { status?:unknown }|undefined)?.status;
}

describe('useQueryResource', () => {
  let hrefBefore:string;
  let csrfMeta:HTMLMetaElement;
  let projectMeta:HTMLMetaElement;
  let fetchMock:Mock<typeof fetch>;

  beforeEach(() => {
    // Every case drives the real location, and all specs share one browser page.
    hrefBefore = window.location.href;

    document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());
    csrfMeta = document.createElement('meta');
    csrfMeta.name = 'csrf-token';
    csrfMeta.content = CSRF_TOKEN;
    document.head.append(csrfMeta);

    projectMeta = installProjectMeta();

    fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(jsonResponse(200, SAVED_QUERY)));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    csrfMeta.remove();
    projectMeta.remove();
    // A query id or a window a case wrote must not leak into the next case or the next spec file.
    window.history.replaceState({}, '', hrefBefore);
  });

  /** The address of the `index`th request the hook issued. */
  function requestUrlAt(index:number):string {
    const call = fetchMock.mock.calls[index];

    if (call === undefined) {
      throw new Error(`The hook issued no request at index ${index}.`);
    }

    const [address] = call;

    if (typeof address !== 'string') {
      throw new Error('The api client issued a request that is not an address string.');
    }

    return address;
  }

  describe('deriveQueryPropsFromQuery', () => {
    it('derives nothing but the window from a document that describes nothing', () => {
      expect(deriveQueryPropsFromQuery({}, WINDOW_START, WINDOW_END)).toEqual({
        c: [],
        hi: false,
        g: '',
        tv: false,
        f: [{ n: 'datesInterval', o: '<>d', v: [WINDOW_START, WINDOW_END] }],
        pp: MAX_DISPLAYED,
        pa: 1,
      });
    });

    it('maps the settings a timeline query carries', () => {
      const props = deriveQueryPropsFromQuery(TIMELINE_QUERY, WINDOW_START, WINDOW_END);

      expect(props).toMatchObject({
        c: ['subject'],
        hi: true,
        g: 'status',
        dr: 'table',
        is: true,
        s: true,
        tv: true,
        tll: JSON.stringify({ left: 'startDate', right: 'dueDate' }),
        tzl: 'day',
        hl: 'block',
        t: 'subject:desc',
        ts: 'P1D,P1W',
        pp: MAX_DISPLAYED,
        pa: 1,
      });
    });

    it('leaves the inline mode of a document that is not a stored query out and carries the attributes it highlights', () => {
      // INLINE_QUERY carries no id: it is the draft the API renders for a request that names no saved query,
      // and the encoder omits the inline mode for a document that is not persisted, as Angular does.
      const props = deriveQueryPropsFromQuery(INLINE_QUERY, WINDOW_START, WINDOW_END);

      expect(props.hl).toBeUndefined();
      expect(props.hla).toEqual(['status', 'priority']);
    });

    // A stored query states its mode whether or not that mode is the API's default. Leaving `hl` out does not
    // mean `inline` to the server: without the parameter the request renders the query in the instance's
    // configured default highlighting mode, so a saved `inline` query would draw in another mode.
    it.each([
      ['with the attributes it highlights', PERSISTED_INLINE_QUERY, { hl: 'inline', hla: ['status', 'priority'] }],
      ['with none highlighted', PERSISTED_INLINE_QUERY_WITHOUT_ATTRIBUTES, { hl: 'inline' }],
    ])('writes the inline mode of a stored query back %s', (_case, query, expected) => {
      const props = deriveQueryPropsFromQuery(query, WINDOW_START, WINDOW_END);

      expect({ hl: props.hl, hla: props.hla }).toEqual(expected);
      // Pinned at the request: this is the parameter the server reads the mode from.
      expect(queryParamsFromProps(props).highlightingMode).toBe('inline');
    });

    it('reads a boolean filter value as the shorthand the parameter carries', () => {
      const props = deriveQueryPropsFromQuery(SHORTHAND_FILTER_QUERY, WINDOW_START, WINDOW_END);

      expect(props.f).toEqual([
        { n: 'manualSortOrder', o: '=', v: ['t'] },
        { n: 'createdAt', o: '<>d', v: ['2025-12-01', '2025-12-31'] },
        { n: 'datesInterval', o: '<>d', v: [WINDOW_START, WINDOW_END] },
      ]);
    });

    it('reads a filter\'s values from whichever of the two arrays the API renders them in', () => {
      const props = deriveQueryPropsFromQuery(TEXT_AND_RECORD_FILTER_QUERY);

      // A text filter and a window carry their values in the filter's own `values` array, a filter on a
      // record publishes them as resource links under `_links.values`, and the API renders one shape or the
      // other per filter — never both. The expected filters are spelled out here by hand: computing them
      // with the mapping under test would let one defect satisfy both sides of the assertion.
      expect(props.f).toEqual([
        { n: 'subject', o: '~', v: ['zzz-no-such-subject'] },
        { n: 'datesInterval', o: '<>d', v: ['2025-12-01', '2025-12-31'] },
        { n: 'assignee', o: '=', v: ['3'] },
      ]);
    });
  });

  describe('the request the URL state calls for', () => {
    it('reads a saved query without settings and renders the settings it stores', async () => {
      goTo(SAVED_CALENDAR_PATH);

      const answer = deferredResponse();
      fetchMock.mockImplementation(() => answer.promise);

      const { result } = renderHook(() => useQueryResource(), { wrapper });

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      // The view is loading until the answer arrives, and it has nothing to render yet.
      expect(result.current.isLoading).toBe(true);
      expect(result.current.query).toBeUndefined();

      answer.resolve(jsonResponse(200, SAVED_QUERY));

      await waitFor(() => expect(result.current.query).toBeDefined());

      // The address is the builder's own, and it names this query and no embedded collection.
      expect(requestUrlAt(0)).toBe(queryPath('7', { pageSize: 0 }));
      expect(requestUrlAt(0)).toContain('/api/v3/queries/7');
      expect(requestUrlAt(0)).toContain('pageSize=0');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      // No settings were sent, so the document arrived as it was persisted.
      expect(result.current.query).toEqual(SAVED_QUERY);
      // And the settings the view renders are the ones that document stores, spelled out here by hand from
      // the fixture: its two columns, its sort, its three filters in the order it lists them — the stored
      // window among them, because this case passes no window for the view to put in its place — its
      // timestamps, and the highlighting mode it stores, which a stored query writes back as `hl` even in the
      // API's default inline mode. The pagination is the view's own, so the hook pins none of it.
      expect(result.current.queryProps).toEqual({
        c: ['id', 'subject'],
        hi: false,
        g: '',
        dr: 'cards',
        is: false,
        tv: false,
        hl: 'inline',
        t: 'id:asc',
        f: [
          { n: 'status', o: '*', v: [] },
          { n: 'datesInterval', o: '<>d', v: ['2025-12-01', '2025-12-31'] },
          { n: 'assignee', o: '=', v: ['3'] },
        ],
        ts: 'P1D',
      });
      expect(result.current.queryProps).not.toHaveProperty('pp');
      expect(result.current.queryProps).not.toHaveProperty('pa');
      expect(result.current.isLoading).toBe(false);
      expect(result.current.error).toBeUndefined();
    });

    it('reads the default query with the settings the URL carries', async () => {
      const props = { c: ['id'], f: [{ n: 'status', o: '*', v: [] }], pp: 20, pa: 2 };
      goTo(`${NEW_CALENDAR_PATH}?query_props=${encodeURIComponent(JSON.stringify(props))}`);

      const { result } = renderHook(
        () => useQueryResource({ startDate: WINDOW_START, endDate: WINDOW_END }),
        { wrapper },
      );

      await waitFor(() => expect(result.current.query).toBeDefined());

      const url = requestUrlAt(0);
      expect(url).toContain('/queries/default?');
      expect(url).toContain('columns%5B%5D=id');
      expect(url).toContain(`pageSize=${MAX_DISPLAYED}`);
      expect(url).toContain('offset=1');
      // This literal is the whole address, taken from the request the hook made and then read parameter by
      // parameter against the mapping table of `queryParamsFromProps`: `columns[]` from `c`, `groupBy` set to
      // the empty string because the mapped settings group by nothing, `filters` as the JSON pair the payload
      // became with the window it carried replaced, and `offset`/`pageSize` from `pa`/`pp`. Spelling the whole
      // address out is what makes a defect in that mapping fail this line, where computing it with the mapping
      // under test would let one defect satisfy both sides. `timelineVisible` is absent because the payload
      // carries no `tv` and the builder drops a parameter whose value is `undefined`.
      expect(url).toBe(
        '/api/v3/projects/demo/queries/default?columns%5B%5D=id&groupBy=&filters=%5B%7B%22status%22%3A%7B'
        + '%22operator%22%3A%22*%22%2C%22values%22%3A%5B%5D%7D%7D%2C%7B%22datesInterval%22%3A%7B%22operator'
        + '%22%3A%22%3C%3Ed%22%2C%22values%22%3A%5B%222026-01-05%22%2C%222026-02-01%22%5D%7D%7D%5D'
        + '&offset=1&pageSize=500',
      );
      expect(url).toContain(`/projects/${PROJECT_IDENTIFIER}/queries/default`);
      expect(url).not.toContain('query_props');
      expect(result.current.queryProps).toEqual({
        c: ['id'],
        f: [
          { n: 'status', o: '*', v: [] },
          { n: 'datesInterval', o: '<>d', v: [WINDOW_START, WINDOW_END] },
        ],
        pp: MAX_DISPLAYED,
        pa: 1,
      });
    });

    it('reads the default query when the URL names neither a query nor settings', async () => {
      // The calendar's unsaved page: `/calendars/new` names no query id, and its URL carries no settings,
      // yet the chrome counts the filters the query applies and offers the ones it does not.
      goTo(NEW_CALENDAR_PATH);
      fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(200, DEFAULT_QUERY)));

      const { result } = renderHook(() => useQueryResource(), { wrapper });

      await waitFor(() => expect(result.current.query).toBeDefined());

      expect(fetchMock).toHaveBeenCalledTimes(1);
      // `pageSize: 0` keeps the collection out: the chrome reads the document's own filters.
      expect(requestUrlAt(0)).toBe(defaultQueryPath({ pageSize: 0 }, PROJECT_IDENTIFIER));
      expect(result.current.query).toEqual(DEFAULT_QUERY);
      // The page's default query states no settings the views render with: it is the work package table's
      // own default, so the calendar and the planner keep the defaults they open such a page on.
      expect(result.current.queryProps).toBeUndefined();
      expect(result.current.error).toBeUndefined();
    });

    it('reads the default query of the whole instance on a page that belongs to no project', async () => {
      projectMeta.remove();
      goTo(NEW_CALENDAR_PATH);
      fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(200, DEFAULT_QUERY)));

      const { result } = renderHook(() => useQueryResource(), { wrapper });

      await waitFor(() => expect(result.current.query).toBeDefined());

      expect(requestUrlAt(0)).toBe(defaultQueryPath({ pageSize: 0 }));
    });

    // Which of the three URL states a page can be in renders the settings its document stores: a
    // stored query does, a page carrying its own settings does, and a page naming neither reads the
    // work package table's default query, whose filters neither planning view has ever applied.
    const settingsCases:[string, string, boolean][] = [
      ['a stored query', SAVED_CALENDAR_PATH, true],
      [
        'settings of its own',
        `${SAVED_CALENDAR_PATH}?query_props=${encodeURIComponent(JSON.stringify({ c:['subject'] }))}`,
        true,
      ],
      ['neither', NEW_CALENDAR_PATH, false],
    ];

    it.each(settingsCases)('reports the settings a URL naming %s renders with', async (_case, location, describes) => {
      goTo(location);

      const { result } = renderHook(() => useQueryResource(), { wrapper });

      await waitFor(() => expect(result.current.query).toBeDefined());

      expect(result.current.queryProps !== undefined).toBe(describes);
    });

    it('lets the URL settings win over a saved query the URL also names', async () => {
      const props = { c: ['subject'] };
      goTo(`${SAVED_CALENDAR_PATH}?query_props=${encodeURIComponent(JSON.stringify(props))}`);

      const { result } = renderHook(
        () => useQueryResource({ startDate: WINDOW_START, endDate: WINDOW_END }),
        { wrapper },
      );

      await waitFor(() => expect(result.current.query).toBeDefined());

      const url = requestUrlAt(0);
      expect(url).toContain('/api/v3/queries/7?');
      expect(url).toContain('columns%5B%5D=subject');
      expect(url).toContain('filters=');
      expect(result.current.queryProps?.c).toEqual(['subject']);
    });

    it('follows the query a save adopted rather than the one the URL names', async () => {
      goTo(SAVED_CALENDAR_PATH);
      // The copy a save of the stored calendar creates: another id, another name, its own document.
      const savedCopy = halDocument({ ...SAVED_QUERY, id: 9, name: 'Calendar copy' });

      fetchMock.mockImplementation((input) => {
        const address = typeof input === 'string'
          ? input
          : input instanceof URL ? input.href : input.url;

        return Promise.resolve(jsonResponse(200, address.includes('/queries/9') ? savedCopy : SAVED_QUERY));
      });

      const { result, rerender } = renderHook(
        ({ queryId }:{ queryId?:string }) => useQueryResource({ queryId }),
        { wrapper, initialProps: { queryId: undefined } },
      );

      await waitFor(() => expect(result.current.query).toBeDefined());
      expect(requestUrlAt(0)).toBe(queryPath('7', { pageSize: 0 }));

      // The address a save writes is not a navigation, so nothing re-reads it and the adopted id is what
      // the load follows: its own request is issued, which means its own cache entry was read rather than
      // the one the save replaced.
      rerender({ queryId: '9' });

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

      expect(requestUrlAt(1)).toBe(queryPath('9', { pageSize: 0 }));
      // The document the page holds from here on is the adopted query's, not the one the URL still names.
      await waitFor(() => expect(result.current.query).toEqual(savedCopy));
      expect(result.current.query).not.toEqual(SAVED_QUERY);
    });

    it('derives the settings of a saved query from the document it loaded', async () => {
      goTo(SAVED_CALENDAR_PATH);

      const { result } = renderHook(
        () => useQueryResource({ startDate: WINDOW_START, endDate: WINDOW_END }),
        { wrapper },
      );

      await waitFor(() => expect(result.current.queryProps).toBeDefined());

      expect(result.current.queryProps).toEqual({
        c: ['id', 'subject'],
        hi: false,
        g: '',
        dr: 'cards',
        is: false,
        tv: false,
        hl: 'inline',
        t: 'id:asc',
        f: [
          { n: 'status', o: '*', v: [] },
          { n: 'assignee', o: '=', v: ['3'] },
          { n: 'datesInterval', o: '<>d', v: [WINDOW_START, WINDOW_END] },
        ],
        ts: 'P1D',
        pp: MAX_DISPLAYED,
        pa: 1,
      });

      // The window the query stored was replaced, not appended to.
      const windows = result.current.queryProps?.f?.filter((filter) => filter.n === 'datesInterval');
      expect(windows).toHaveLength(1);
    });

    it('reports a refused read with the API message and issues no retry', async () => {
      goTo(SAVED_CALENDAR_PATH);
      fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(500, {
        _type: 'Error',
        message: 'Query not found',
        errorIdentifier: 'urn:openproject-org:api:v3:errors:InternalServerError',
      })));

      const { result } = renderHook(() => useQueryResource(), { wrapper });

      await waitFor(() => expect(result.current.error).toBeDefined());
      expect(result.current.error).toBeInstanceOf(Error);
      expect(result.current.error?.name).toBe('HalApiError');
      expect(statusOf(result.current.error)).toBe(500);
      expect(result.current.error?.message).toBe('Query not found');
      expect(result.current.query).toBeUndefined();
      // The hook is configured without a retry, so the failure stays a single request.
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('surfaces a forbidden read instead of falling back to a default query', async () => {
      goTo(SAVED_CALENDAR_PATH);
      fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(403, {
        _type: 'Error',
        message: 'You are not authorized to access this query.',
        errorIdentifier: 'urn:openproject-org:api:v3:errors:Unauthorized',
      })));

      const { result } = renderHook(
        () => useQueryResource({ startDate: WINDOW_START, endDate: WINDOW_END }),
        { wrapper },
      );

      await waitFor(() => expect(result.current.error).toBeDefined());
      expect(result.current.error?.name).toBe('HalApiError');
      expect(statusOf(result.current.error)).toBe(403);
      expect(result.current.error?.message).toBe('You are not authorized to access this query.');
      // Nothing was rendered from a query this call never received, and nothing retried.
      expect(result.current.query).toBeUndefined();
      expect(result.current.queryProps).toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(requestUrlAt(0)).toBe(queryPath('7', { pageSize: 0 }));
    });

    // A URL naming neither a query nor settings is not a case here: it reads the page's default query, which
    // the case above pins. What still issues nothing is a caller that disabled the hook.
    const noRequestCases:[string, string, QueryResourceOptions][] = [
      ['the caller disabled the hook', SAVED_CALENDAR_PATH, { enabled: false }],
    ];

    it.each(noRequestCases)('issues no request when %s', async (_case, location, options) => {
      goTo(location);

      const { result } = renderHook(() => useQueryResource(options), { wrapper });

      // The mount and its effects have run, and still nothing has asked the network.
      await act(async () => {
        await Promise.resolve();
      });

      await waitFor(() => expect(fetchMock).not.toHaveBeenCalled());
      expect(result.current.query).toBeUndefined();
      expect(result.current.queryProps).toBeUndefined();
      expect(result.current.isLoading).toBe(false);
      expect(result.current.error).toBeUndefined();
    });
  });

  it('exposes a refetch that reads the query again', async () => {
    goTo(SAVED_CALENDAR_PATH);

    const { result } = renderHook(() => useQueryResource(), { wrapper });

    await waitFor(() => expect(result.current.query).toBeDefined());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.refetch();
    });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(requestUrlAt(1)).toBe(requestUrlAt(0));
  });
});
