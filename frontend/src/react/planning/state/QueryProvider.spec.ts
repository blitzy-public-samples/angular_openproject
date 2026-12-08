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

import { render, waitFor } from '@testing-library/react';
import { createElement, useEffect } from 'react';
import type { ReactNode } from 'react';
import {
  QUERY_STALE_TIME_MS,
  QueryProvider,
  createQueryClient,
  teardownQueryClient,
  useQuery,
  useQueryClient,
} from './QueryProvider';
import type { QueryClient } from './QueryProvider';
import { queryKeys } from './keys';

/**
 * What a probe does with the client of the provider it is mounted in.
 */
type ClientRecorder = (client:QueryClient) => void;

const SEEDED_STATUSES = ['seeded'];

/**
 * Records the client of the provider it is mounted in.
 *
 * The client is recorded while rendering, not in an effect, so that a spec can
 * assert on it as soon as `render` returns.
 */
function ClientProbe({ record }:{ record:ClientRecorder }):null {
  const client = useQueryClient();
  record(client);
  return null;
}

/**
 * Records the client of its provider and seeds one entry into that client's cache.
 *
 * The write runs in an effect so the probe stays a pure render and the seed lands
 * only once the provider has provided the client.
 */
function SeedProbe({ record, statuses }:{ record:ClientRecorder; statuses:string[] }):null {
  const client = useQueryClient();
  record(client);

  useEffect(() => {
    client.setQueryData(queryKeys.statuses(), statuses);
  }, [client, statuses]);

  return null;
}

/**
 * Records the client of its provider and starts a request that never settles.
 *
 * The abort signal the query function receives is kept so that a spec can assert
 * that an in-flight request does not outlive the view that started it.
 */
function PendingQueryProbe({ record, signals }:{ record:ClientRecorder; signals:AbortSignal[] }):null {
  const client = useQueryClient();
  record(client);

  useQuery({
    queryKey: queryKeys.nonWorkingDays(),
    queryFn: ({ signal }) => {
      signals.push(signal);
      return new Promise<never>(() => undefined);
    },
  });

  return null;
}

/**
 * Mounts one planning view: a provider, optionally over a client the caller owns,
 * around the given children.
 */
function mountView(children:ReactNode, client?:QueryClient) {
  return render(createElement(QueryProvider, client === undefined ? {} : { client }, children));
}

describe('QueryProvider', () => {
  it('gives every mounted view its own client', () => {
    const firstClients:QueryClient[] = [];
    const secondClients:QueryClient[] = [];

    mountView(createElement(ClientProbe, {
      record: (client) => {
        firstClients.push(client);
      },
    }));
    mountView(createElement(ClientProbe, {
      record: (client) => {
        secondClients.push(client);
      },
    }));

    expect(firstClients).toHaveLength(1);
    expect(secondClients).toHaveLength(1);
    expect(firstClients[0]).not.toBe(secondClients[0]);
  });

  it('keeps one view from reading the cache of another', async () => {
    const seededClients:QueryClient[] = [];
    const otherClients:QueryClient[] = [];

    mountView(createElement(SeedProbe, {
      record: (client) => {
        seededClients.push(client);
      },
      statuses: SEEDED_STATUSES,
    }));
    mountView(createElement(ClientProbe, {
      record: (client) => {
        otherClients.push(client);
      },
    }));

    await waitFor(() => expect(seededClients[0].getQueryData(queryKeys.statuses())).toEqual(SEEDED_STATUSES));

    expect(otherClients).toHaveLength(1);
    expect(otherClients[0]).not.toBe(seededClients[0]);
    expect(otherClients[0].getQueryData(queryKeys.statuses())).toBeUndefined();
  });

  it('runs without retries, without refetching on focus and with a short stale window', () => {
    const clients:QueryClient[] = [];

    mountView(createElement(ClientProbe, {
      record: (client) => {
        clients.push(client);
      },
    }));

    expect(clients).toHaveLength(1);

    const { queries, mutations } = clients[0].getDefaultOptions();
    expect(queries?.retry).toBe(0);
    expect(queries?.refetchOnWindowFocus).toBe(false);
    expect(queries?.staleTime).toBe(QUERY_STALE_TIME_MS);
    expect(typeof queries?.staleTime).toBe('number');
    expect(mutations?.retry).toBe(0);

    const factoryDefaults = createQueryClient().getDefaultOptions();
    expect(factoryDefaults.queries?.retry).toBe(0);
    expect(factoryDefaults.queries?.refetchOnWindowFocus).toBe(false);
    expect(factoryDefaults.queries?.staleTime).toBe(QUERY_STALE_TIME_MS);
    expect(factoryDefaults.mutations?.retry).toBe(0);

    expect(QUERY_STALE_TIME_MS).toBeGreaterThan(0);
  });

  it('cancels in-flight work and empties the cache when the view unmounts', async () => {
    const clients:QueryClient[] = [];
    const signals:AbortSignal[] = [];

    const { unmount } = mountView(createElement(PendingQueryProbe, {
      record: (client) => {
        clients.push(client);
      },
      signals,
    }));

    await waitFor(() => expect(signals).toHaveLength(1));

    const client = clients[0];

    unmount();

    await waitFor(() => expect(signals[0].aborted).toBe(true));
    await waitFor(() => expect(client.getQueryCache().getAll()).toHaveLength(0));
  });

  it('uses an injected client as given and leaves its cache to its owner', async () => {
    const injected = createQueryClient();
    injected.setQueryData(queryKeys.statuses(), SEEDED_STATUSES);

    const clients:QueryClient[] = [];
    const signals:AbortSignal[] = [];
    const { unmount } = mountView(createElement(PendingQueryProbe, {
      record: (client) => {
        clients.push(client);
      },
      signals,
    }), injected);

    expect(clients).toHaveLength(1);
    expect(clients[0]).toBe(injected);

    await waitFor(() => expect(signals).toHaveLength(1));

    unmount();

    // Ownership is proved on the cache, not on the abort signal: TanStack Query
    // cancels a query itself once its last observer is removed, so only a
    // teardown that ran would have emptied the cache.
    expect(injected.getQueryData(queryKeys.statuses())).toEqual(SEEDED_STATUSES);
    expect(injected.getQueryCache().find({ queryKey: queryKeys.nonWorkingDays() })).toBeDefined();
  });

  it('tears an empty client down twice without throwing and leaves it empty', async () => {
    const client = createQueryClient();

    await teardownQueryClient(client);
    await teardownQueryClient(client);

    expect(client.getQueryCache().getAll()).toHaveLength(0);
  });

  it('renders its children', () => {
    const { container } = mountView(createElement('span', {}, 'planning view'));

    expect(container.textContent).toBe('planning view');
  });
});
