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
 * The read the planner shades unassignable lanes from.
 *
 * Only the network is stubbed: the query client is a real one, so a case that runs two gestures sees
 * the cache the second one is served from. The stub answers the capabilities address the endpoint
 * builder produces and rejects every other one, which is the closure check.
 */

import { renderHook, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactNode } from 'react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';

import { capabilitiesPath, encodeFilters } from '../api/endpoints';
import type { QueryProps } from '../query/useQueryProps';
import { QueryProvider, createQueryClient } from '../state/QueryProvider';
import type { QueryClient } from '../state/QueryProvider';
import {
  ASSIGNABLE_ACTION,
  capabilityContexts,
  readProjectAssignables,
  useAssignablePrincipals,
} from './useAssignablePrincipals';

const HAL_ACCEPT = 'application/hal+json';
const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';

const PROJECT_ID = '1';
const OTHER_PROJECT_HREF = '/api/v3/projects/2';
const PROJECT_HREF = `/api/v3/projects/${PROJECT_ID}`;

const ADA = '/api/v3/users/7';
const GRACE = '/api/v3/users/8';

const PRINCIPALS = [
  { id: '7', name: 'Ada', href: ADA },
  { id: '8', name: 'Grace', href: GRACE },
];

/** The address a request was made to. */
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

/** One capability document, as the API answers it. */
function capability(principal:string, project:string):unknown {
  return {
    _type: 'Capability',
    id: `${ASSIGNABLE_ACTION}/${principal}`,
    _links: {
      action: { href: '/api/v3/actions/work_packages/assigned' },
      context: { href: project, title: 'A project' },
      principal: { href: principal, title: 'A principal' },
    },
  };
}

function collection(elements:unknown[]):unknown {
  return { count: elements.length, total: elements.length, _embedded: { elements } };
}

function jsonResponse(status:number, body:unknown):Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': HAL_ACCEPT },
  });
}

interface RecordedRequest {
  url:string;
  headers:Record<string, string>;
}

let requests:RecordedRequest[] = [];
let client:QueryClient;

/** Answers the capabilities address, and records everything that reached it. */
function stubCapabilities(elements:unknown[] = [capability(ADA, PROJECT_HREF)]):void {
  vi.stubGlobal('fetch', vi.fn((input:unknown, init:RequestInit = {}) => {
    const url = urlOf(input);
    const pathname = new URL(url, window.location.origin).pathname;

    requests.push({ url, headers: (init.headers ?? {}) as Record<string, string> });

    if (pathname !== '/api/v3/capabilities') {
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    }

    return Promise.resolve(jsonResponse(200, collection(elements)));
  }));
}

/** Mounts the hook inside the client the view's own provider installs. */
function mountHook(options:{
  principals?:{ id:string; name:string; href:string }[];
  queryProps?:QueryProps;
  projectId?:string;
  onReadFailure?:(error:unknown) => void;
} = {}) {
  const wrapper = ({ children }:{ children:ReactNode }) => createElement(
    QueryProvider,
    { client },
    children,
  );

  return renderHook(
    () => useAssignablePrincipals({
      principals: options.principals ?? PRINCIPALS,
      queryProps: options.queryProps,
      projectId: options.projectId ?? PROJECT_ID,
      onReadFailure: options.onReadFailure,
    }),
    { wrapper },
  );
}

/** The filters one recorded request carried, parsed back into the array the API reads. */
function filtersOf(request:RecordedRequest):unknown[] {
  const filters = new URL(request.url, window.location.origin).searchParams.get('filters');

  if (filters === null) {
    throw new Error('The request carried no filters');
  }

  return JSON.parse(filters) as unknown[];
}

describe('capabilityContexts', () => {
  it('names the projects the query filter holds, as the API spells a workspace', () => {
    const props:QueryProps = { f: [{ n: 'project', o: '=', v: ['1', '2'] }] };

    expect(capabilityContexts(props, PROJECT_ID)).toEqual(['w1', 'w2']);
  });

  it('reads the id of every project address the filter carries', () => {
    const props:QueryProps = {
      f: [{ n: 'project', o: '=', v: [PROJECT_HREF, OTHER_PROJECT_HREF] }],
    };

    expect(capabilityContexts(props, PROJECT_ID)).toEqual(['w1', 'w2']);
  });

  it('counts one project once, however often the filter names it', () => {
    const props:QueryProps = { f: [{ n: 'project', o: '=', v: ['2', '2'] }] };

    expect(capabilityContexts(props, PROJECT_ID)).toEqual(['w2']);
  });

  it('falls back to the page project when the query names none', () => {
    expect(capabilityContexts({ f: [{ n: 'status', o: '*', v: [] }] }, PROJECT_ID)).toEqual(['w1']);
    expect(capabilityContexts(undefined, PROJECT_ID)).toEqual(['w1']);
  });

  it('names nothing when the query names none and the page runs without a project', () => {
    expect(capabilityContexts(undefined, undefined)).toEqual([]);
    expect(capabilityContexts({ f: [] }, '')).toEqual([]);
  });

  it('ignores filter values that are not project ids', () => {
    const props:QueryProps = { f: [{ n: 'project', o: '=', v: [null, '', 3] }] };

    expect(capabilityContexts(props, PROJECT_ID)).toEqual(['w3']);
  });
});

describe('readProjectAssignables', () => {
  it('folds the principals of each project into one list per project', () => {
    const folded = readProjectAssignables(collection([
      capability(ADA, PROJECT_HREF),
      capability(GRACE, PROJECT_HREF),
      capability(ADA, OTHER_PROJECT_HREF),
    ]));

    expect(folded).toEqual({
      [PROJECT_HREF]: [ADA, GRACE],
      [OTHER_PROJECT_HREF]: [ADA],
    });
  });

  it('leaves out a capability that names no context or no principal', () => {
    const folded = readProjectAssignables(collection([
      { _type: 'Capability', _links: { principal: { href: ADA } } },
      { _type: 'Capability', _links: { context: { href: PROJECT_HREF } } },
      capability(ADA, PROJECT_HREF),
    ]));

    expect(folded).toEqual({ [PROJECT_HREF]: [ADA] });
  });

  it('folds an empty collection into nothing', () => {
    expect(readProjectAssignables(collection([]))).toEqual({});
  });
});

describe('useAssignablePrincipals', () => {
  beforeEach(() => {
    requests = [];
    client = createQueryClient();

    document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());

    const meta = document.createElement('meta');

    meta.name = 'csrf-token';
    meta.content = 'test-csrf-token';
    document.head.append(meta);
  });

  afterEach(() => {
    client.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('answers with the assignment-capability principals of the lanes, asked as they fill', async () => {
    stubCapabilities();
    const { result } = mountHook({ queryProps: { f: [{ n: 'project', o: '=', v: ['1', '2'] }] } });

    await waitFor(() => {
      expect(result.current.assignablesFor(PROJECT_HREF)).toEqual({ answered: true, assignable: [ADA] });
    });

    expect(requests).toHaveLength(1);
    expect(filtersOf(requests[0])).toEqual([
      { action: { operator: '=', values: [ASSIGNABLE_ACTION] } },
      { principal: { operator: '=', values: ['7', '8'] } },
      { context: { operator: '=', values: ['w1', 'w2'] } },
    ]);
    expect(new URL(requests[0].url, window.location.origin).searchParams.get('pageSize')).toBe('-1');
    expect(requests[0].url).toBe(capabilitiesPath({
      filters: encodeFilters([
        ['action', '=', [ASSIGNABLE_ACTION]],
        ['principal', '=', ['7', '8']],
        ['context', '=', ['w1', 'w2']],
      ]),
      pageSize: -1,
    }));
  });

  it('answers that nothing is known while the read is still on its way', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
    const { result } = mountHook();

    // A card picked up before the answer arrives marks no lane: the shading is never drawn on a guess.
    expect(result.current.assignablesFor(PROJECT_HREF)).toEqual({ answered: false });
  });

  it('answers with no list for a project the answer never mentioned', async () => {
    stubCapabilities([capability(ADA, PROJECT_HREF)]);
    const { result } = mountHook();

    await waitFor(() => {
      expect(result.current.assignablesFor(OTHER_PROJECT_HREF)).toEqual({ answered: true });
    });
  });

  it('asks nothing when the timeline draws no lane', () => {
    stubCapabilities();
    const { result } = mountHook({ principals: [] });

    expect(result.current.assignablesFor(PROJECT_HREF)).toEqual({ answered: true });
    expect(requests).toHaveLength(0);
  });

  it('asks nothing when neither the query nor the page names a project', () => {
    stubCapabilities();
    const { result } = mountHook({ queryProps: { f: [] }, projectId: '' });

    expect(result.current.assignablesFor(PROJECT_HREF)).toEqual({ answered: true });
    expect(requests).toHaveLength(0);
  });

  it('asks as the lanes fill, so the answer is there before a card is picked up', async () => {
    stubCapabilities([capability(ADA, PROJECT_HREF)]);

    mountHook();

    // No gesture is made: the shading a drag needs cannot be late for the drag that needs it.
    await waitFor(() => {
      expect(requests).toHaveLength(1);
    });
  });

  it('answers that nothing is known about a work package with no project', async () => {
    stubCapabilities();
    const { result } = mountHook();

    expect(result.current.assignablesFor(undefined)).toEqual({ answered: true });

    // The lanes' answer was asked for as they filled, and this gesture asked for nothing more.
    await waitFor(() => {
      expect(requests).toHaveLength(1);
    });
  });

  it('answers two gestures from the one read it made', async () => {
    stubCapabilities([capability(ADA, PROJECT_HREF)]);
    const { result } = mountHook();

    await waitFor(() => {
      expect(result.current.assignablesFor(PROJECT_HREF)).toEqual({ answered: true, assignable: [ADA] });
    });

    expect(result.current.assignablesFor(PROJECT_HREF)).toEqual({ answered: true, assignable: [ADA] });
    expect(requests).toHaveLength(1);
  });

  it('answers that nothing is known when the read failed, and reports the failure once', async () => {
    const message = 'The capabilities could not be read.';
    const fetchMock = vi.fn(() => Promise.resolve(
      jsonResponse(500, { _type: 'Error', message }),
    ));

    vi.stubGlobal('fetch', fetchMock);

    const onReadFailure = vi.fn<(error:unknown) => void>();
    const { result } = mountHook({ onReadFailure });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    // The failed read leaves no answer behind: the gesture marks nothing rather than marking every lane.
    await waitFor(() => {
      expect(result.current.assignablesFor(PROJECT_HREF)).toEqual({ answered: false });
    });
    expect(result.current.assignablesFor(PROJECT_HREF)).toEqual({ answered: false });

    // A failure nothing surfaces is a lane that stays unmarked with no reason given, so it reaches the
    // caller once, carrying the failure the request produced.
    await waitFor(() => {
      expect(onReadFailure).toHaveBeenCalledTimes(1);
    });
    expect((onReadFailure.mock.calls[0][0] as Error).message).toBe(message);
  });

  it('reports a failure once however often it renders, and a later failure again', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(
      jsonResponse(500, { _type: 'Error', message: 'The capabilities could not be read.' }),
    ));

    vi.stubGlobal('fetch', fetchMock);

    const onReadFailure = vi.fn<(error:unknown) => void>();
    const wrapper = ({ children }:{ children:ReactNode }) => createElement(
      QueryProvider,
      { client },
      children,
    );
    // The reporter is a fresh function on every render, so only the hook's memory of the failure it last
    // reported keeps a re-render from raising the same failure a second time.
    const { rerender } = renderHook(
      (props:{ principals:{ id:string; name:string; href:string }[] }) => useAssignablePrincipals({
        principals: props.principals,
        projectId: PROJECT_ID,
        onReadFailure: (error:unknown) => onReadFailure(error),
      }),
      { wrapper, initialProps: { principals: PRINCIPALS } },
    );

    await waitFor(() => {
      expect(onReadFailure).toHaveBeenCalledTimes(1);
    });

    rerender({ principals: PRINCIPALS });
    expect(onReadFailure).toHaveBeenCalledTimes(1);

    // A read that fails for the lanes of a later render is a new failure, so it is reported again.
    rerender({ principals: PRINCIPALS.slice(0, 1) });
    await waitFor(() => {
      expect(onReadFailure).toHaveBeenCalledTimes(2);
    });
  });

  it('reports nothing when the read succeeds', async () => {
    stubCapabilities([capability(ADA, PROJECT_HREF)]);
    const onReadFailure = vi.fn();
    const { result } = mountHook({ onReadFailure });

    await waitFor(() => {
      expect(result.current.assignablesFor(PROJECT_HREF)).toEqual({ answered: true, assignable: [ADA] });
    });

    expect(onReadFailure).not.toHaveBeenCalled();
  });

  it('answers from the read of the latest render, not the one it was mounted with', async () => {
    stubCapabilities([capability(ADA, PROJECT_HREF)]);
    const wrapper = ({ children }:{ children:ReactNode }) => createElement(
      QueryProvider,
      { client },
      children,
    );
    const { result, rerender } = renderHook(
      (props:{ principals:{ id:string; name:string; href:string }[] }) => useAssignablePrincipals({
        principals: props.principals,
        queryProps: { f: [] },
        projectId: PROJECT_ID,
      }),
      { wrapper, initialProps: { principals: PRINCIPALS } },
    );

    // The calendar keeps the callbacks it was built with, so the answer a gesture reads has to be the
    // one for the lanes the latest render draws rather than the ones the mount happened to hold.
    rerender({ principals: PRINCIPALS.slice(0, 1) });

    await waitFor(() => {
      expect(requests).toHaveLength(2);
    });
    await waitFor(() => {
      expect(result.current.assignablesFor(PROJECT_HREF)).toEqual({ answered: true, assignable: [ADA] });
    });

    expect(filtersOf(requests[1])).toEqual([
      { action: { operator: '=', values: [ASSIGNABLE_ACTION] } },
      { principal: { operator: '=', values: ['7'] } },
      { context: { operator: '=', values: ['w1'] } },
    ]);
  });
});
