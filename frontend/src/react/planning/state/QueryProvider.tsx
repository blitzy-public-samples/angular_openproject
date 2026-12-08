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

import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactElement, ReactNode } from 'react';
import { useEffect, useState } from 'react';

/**
 * Server-state composition root of a single planning view.
 *
 * Every mounted view owns exactly one query client, created lazily on its first render and torn down when
 * it unmounts, so two views rendered on one page share no cache and no in-flight request. Queries and
 * mutations both run without retries: a write the API refused has to return to its previous value and be
 * reported, never be repeated silently.
 *
 * This module is the only place that imports `@tanstack/react-query`. The hooks below are re-exported so
 * that every consumer shares one version contract and one set of defaults.
 */

/**
 * How long a loaded resource stays fresh.
 *
 * A short, deliberate window: navigation inside one planning session reuses what was just loaded instead
 * of refetching every resource, while a drag in progress never waits behind a background refetch.
 */
export const QUERY_STALE_TIME_MS = 30_000;

export interface QueryProviderProps {
  /**
   * A client the caller already owns and stays responsible for tearing down.
   *
   * Read once, at mount: the element host supplies it before the first render, so changing it afterwards
   * is out of contract and has no effect.
   */
  client?:QueryClient;
  children?:ReactNode;
}

/**
 * Build a client with the defaults every planning view runs on.
 */
export function createQueryClient():QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: 0,
        refetchOnWindowFocus: false,
        staleTime: QUERY_STALE_TIME_MS,
      },
      mutations: {
        retry: 0,
      },
    },
  });
}

/**
 * Release everything a mounted view holds on the server state.
 *
 * Cancels every query first, so in-flight requests abort and a rollback is never applied to a tree that
 * is already gone, then clears the cache so the client keeps no query behind. Cancelling a query that
 * already settled is not a failure, and unmounting must never throw, hence the swallowed rejection;
 * clearing runs either way. Calling this on an already emptied client is a no-op.
 */
export async function teardownQueryClient(client:QueryClient):Promise<void> {
  await client.cancelQueries().catch(() => undefined);
  client.clear();
}

/**
 * Provide the query client that belongs to one mounted view.
 *
 * The client is created through a lazy state initialiser, which gives a second element on the page its
 * own instance and keeps re-renders from replacing it. A client passed through props is used as given and
 * is left for its owner to tear down.
 */
export function QueryProvider({ client, children }:QueryProviderProps):ReactElement {
  const [ownedClient] = useState(() => client ?? createQueryClient());
  const ownsClient = client === undefined;

  useEffect(() => {
    return () => {
      if (ownsClient) {
        void teardownQueryClient(ownedClient);
      }
    };
  }, [ownsClient, ownedClient]);

  return <QueryClientProvider client={ownedClient}>{children}</QueryClientProvider>;
}

export { useMutation, useQuery, useQueryClient };
export type { QueryClient };
