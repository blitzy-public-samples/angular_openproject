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

import { HalClientError, halApiErrorFromResponse } from './errors';

/**
 * The single HTTP entry point of the React planning tree: this is the only
 * module under `react/planning` that touches `fetch`. URLs come from
 * `./endpoints`, failures are typed by `./errors`, and retry, caching and
 * cancellation policy stay with the query layer that calls in.
 *
 * The CSRF token is read from the page on every request and never held: it is
 * not cached, stored or logged, so a Turbo visit that re-renders the meta tag
 * cannot leave a stale token behind for the next write, and no token value ever
 * outlives the request it belongs to.
 */

export type ApiMethod = 'GET'|'POST'|'PATCH'|'DELETE';

export interface ApiRequestOptions {
  method?:ApiMethod;
  body?:unknown;
  signal?:AbortSignal;
}

const HAL_ACCEPT = 'application/hal+json';
const CSRF_TOKEN_SELECTOR = 'meta[name="csrf-token"]';
const NO_CONTENT = 204;
const RESET_CONTENT = 205;

/**
 * Issue one API v3 request and resolve with its parsed body.
 *
 * The request is only built once the CSRF token has been read, so a page that
 * failed to render the meta tag fails visibly instead of sending an
 * unauthenticated write.
 */
export async function apiFetch<T>(url:string, options:ApiRequestOptions = {}):Promise<T> {
  const csrfToken = readCsrfToken();

  // Built per call and handed to no one else, so no header outlives its request.
  const headers:Record<string, string> = {
    Accept: HAL_ACCEPT,
    'X-CSRF-Token': csrfToken,
  };

  const init:RequestInit = {
    method: options.method ?? 'GET',
    credentials: 'same-origin',
    headers,
    signal: options.signal,
  };

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }

  const response = await send(url, init);

  if (!response.ok) {
    throw halApiErrorFromResponse(response.status, await readFailureBody(response), url);
  }

  return readSuccessBody<T>(response);
}

/** Read a resource. */
export function apiGet<T>(url:string, options?:{ signal?:AbortSignal }):Promise<T> {
  return apiFetch<T>(url, { method: 'GET', signal: options?.signal });
}

/**
 * Replace a resource. The body is sent as given: acceptance of the change is
 * the work package form endpoint's decision, taken before this is called, and
 * the client never re-validates or retries it.
 */
export function apiPatch<T>(url:string, body:unknown, options?:{ signal?:AbortSignal }):Promise<T> {
  return apiFetch<T>(url, { method: 'PATCH', body, signal: options?.signal });
}

/** Create a resource. */
export function apiPost<T>(url:string, body:unknown, options?:{ signal?:AbortSignal }):Promise<T> {
  return apiFetch<T>(url, { method: 'POST', body, signal: options?.signal });
}

/**
 * The token Rails rendered into this page, read at call time.
 *
 * Never memoised: a Turbo visit re-renders the meta tag, so a value held from an
 * earlier page would sign requests with a token the server no longer accepts.
 */
function readCsrfToken():string {
  const token = document.querySelector<HTMLMetaElement>(CSRF_TOKEN_SELECTOR)?.content ?? '';

  if (token === '') {
    throw new HalClientError('Missing csrf-token meta tag; refusing to send an unsafe request.');
  }

  return token;
}

/**
 * Issue the request, keeping cancellation recognisable.
 *
 * A cancelled request is rethrown untouched, because TanStack Query and the
 * drag handlers tell cancellation from failure by that name alone; every other
 * rejection becomes a `HalClientError`, so no raw `TypeError` escapes here.
 */
async function send(url:string, init:RequestInit):Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }

    throw new HalClientError('The request could not be completed.', { cause: error });
  }
}

/**
 * The failure body, parsed when it is JSON and passed through as raw text when
 * it is not, so the error mapper can still fall back to its status diagnostic.
 */
async function readFailureBody(response:Response):Promise<unknown> {
  const text = await response.text();

  try {
    return JSON.parse(text) as unknown;
  } catch {
    // A plain-text or empty error body travels as it arrived.
    return text;
  }
}

/** The body of a successful response, which may legitimately be absent. */
async function readSuccessBody<T>(response:Response):Promise<T> {
  if (response.status === NO_CONTENT || response.status === RESET_CONTENT) {
    return absentBody<T>();
  }

  const text = await response.text();

  if (text === '') {
    return absentBody<T>();
  }

  try {
    return JSON.parse(text) as T;
  } catch (error) {
    throw new HalClientError('The server returned an unreadable response.', { cause: error });
  }
}

/**
 * `204`, `205` and a body-less success resolve to `undefined`.
 *
 * This cast is the one conversion in the module, and it is why a caller must
 * treat the result as possibly absent when it addresses an endpoint that
 * answers with no content.
 */
function absentBody<T>():T {
  return undefined as unknown as T;
}

function isAbortError(error:unknown):boolean {
  // `AbortError` is the name `DOMException` and `AbortSignal` cancellation both
  // report, and the name survives the rejection crossing a promise boundary.
  const name = (error as { name?:unknown }|null)?.name;

  return name === 'AbortError';
}
