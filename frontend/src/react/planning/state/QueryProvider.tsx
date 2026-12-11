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

/*
 * One query client per mounted view, created lazily on first render and torn down on unmount, so two views
 * share no cache and no in-flight request. Nothing retries: a refused write is reported, never repeated
 * silently. This module is the only importer of `@tanstack/react-query`, and its hooks are re-exported below so
 * every consumer shares one version contract and one set of defaults.
 */

/* A short, deliberate window: navigation reuses what was just loaded, and a drag never waits on a refetch. */
export const QUERY_STALE_TIME_MS = 30_000;

export interface QueryProviderProps {
  client?:QueryClient;
  children?:ReactNode;
}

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

/** Cancel first so no rollback lands on a tree that is gone; unmount must not throw. */
export async function teardownQueryClient(client:QueryClient):Promise<void> {
  await client.cancelQueries().catch(() => undefined);
  client.clear();
}

/**
 * The lazy state initialiser gives a second element on the page its own client and keeps re-renders from
 * replacing it; a client passed through props is read once, at mount, and left for its owner to tear down.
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
