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

import { HalApiError, HalClientError, halApiErrorFromResponse } from './errors';

/*
 * The single HTTP entry point of the React planning tree: the only module under `react/planning` that touches
 * `fetch`. The CSRF token is read from the page on every request and never held — not cached, stored or logged
 * — so a Turbo visit that re-renders the meta tag cannot leave a stale token behind. Every request carries a
 * deadline of its own, so one whose caller forwards no abort signal still ends rather than staying pending.
 * URLs come from `./endpoints`, failures are typed by `./errors`, and retry, caching and cancellation policy
 * stay with the query layer that calls in.
 */

export type ApiMethod = 'GET'|'POST'|'PATCH'|'DELETE';

export interface ApiRequestOptions {
  method?:ApiMethod;
  body?:unknown;
  /**
   * The caller's cancellation. A read forwards the signal TanStack Query v5 hands its query function —
   * `({ signal }) => apiGet(url, { signal })` — because that signal cancels the request when the view unmounts
   * or the query is superseded. A v5 mutation function is handed its variables and a context that carries no
   * signal, so a write's caller owns the controller and passes its signal in.
   */
  signal?:AbortSignal;
}

const HAL_ACCEPT = 'application/hal+json';
const CSRF_TOKEN_SELECTOR = 'meta[name="csrf-token"]';
/** Warden's session strategy authenticates a non-GET session request by this header when the page is served over plain HTTP. */
const XMLHTTP_REQUEST = 'XMLHttpRequest';
const NO_CONTENT = 204;
const RESET_CONTENT = 205;

/** How long one request, body read included, may take; generous on purpose, since it bounds a hang rather than policing a slow answer. */
const REQUEST_TIMEOUT_MS = 30_000;
const REQUEST_TIMEOUT_REASON = 'The request took too long.';
const REQUEST_TIMEOUT_MESSAGE = 'The request took too long and was stopped.';
const REQUEST_FAILURE_MESSAGE = 'The request could not be completed.';
const OFF_ORIGIN_MESSAGE = 'Refusing a request to an address that is not on this page\'s origin.';

/** Issue one API v3 request and resolve with its parsed body; the address is checked and the token read before anything is sent, so a foreign destination and a page missing the meta tag both fail visibly. */
export async function apiFetch<T>(url:string, options:ApiRequestOptions = {}):Promise<T> {
  const target = sameOriginAddress(url);
  const csrfToken = readCsrfToken();

  const headers:Record<string, string> = {
    Accept: HAL_ACCEPT,
    'X-CSRF-Token': csrfToken,
    'X-Requested-With': XMLHTTP_REQUEST,
  };

  const deadline = startDeadline(options.signal);

  const init:RequestInit = {
    method: options.method ?? 'GET',
    credentials: 'same-origin',
    headers,
    signal: deadline.signal,
  };

  try {
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }

    const response = await fetch(target, init);

    if (!response.ok) {
      throw halApiErrorFromResponse(response.status, await readFailureBody(response), url);
    }

    return await readSuccessBody<T>(response);
  } catch (error) {
    throw classifyFailure(error, deadline.expired());
  } finally {
    deadline.release();
  }
}

/** Read a resource. */
export function apiGet<T>(url:string, options?:{ signal?:AbortSignal }):Promise<T> {
  return apiFetch<T>(url, { method: 'GET', signal: options?.signal });
}

/**
 * Replace a resource. The body is sent as given: acceptance of the change is the form endpoint's decision,
 * taken before this is called, and the client never re-validates or retries it.
 */
export function apiPatch<T>(url:string, body:unknown, options?:{ signal?:AbortSignal }):Promise<T> {
  return apiFetch<T>(url, { method: 'PATCH', body, signal: options?.signal });
}

/** Create a resource. */
export function apiPost<T>(url:string, body:unknown, options?:{ signal?:AbortSignal }):Promise<T> {
  return apiFetch<T>(url, { method: 'POST', body, signal: options?.signal });
}

/**
 * Read a server-rendered fragment: a Rails page's own answer rather than a HAL document. This is the client's
 * only second read mode, and it exists for the two Rails routes that answer markup for Turbo — the log time
 * dialog and the conflict banner — neither of which has an API v3 resource for `apiFetch` to parse. Sharing
 * the transport keeps the same token, the same deadline and the same typed failures in one place; the caller
 * names the Accept header because it alone knows which fragment type it asked for. Resolves with the body and
 * the `Content-Type` the server named, empty when it named none, so the caller can refuse the wrong answer.
 */
export async function apiGetFragment(
  url:string,
  options:{ accept:string; signal?:AbortSignal },
):Promise<{ body:string; contentType:string }> {
  const target = sameOriginAddress(url);
  const csrfToken = readCsrfToken();

  const headers:Record<string, string> = {
    Accept: options.accept,
    'X-CSRF-Token': csrfToken,
    'X-Requested-With': XMLHTTP_REQUEST,
  };

  const deadline = startDeadline(options.signal);

  try {
    const response = await fetch(target, {
      method: 'GET',
      credentials: 'same-origin',
      headers,
      signal: deadline.signal,
    });

    if (!response.ok) {
      throw halApiErrorFromResponse(response.status, await readFailureBody(response), url);
    }

    // Awaited inside the guarded block so that the deadline covers the body read.
    return {
      body: await response.text(),
      contentType: response.headers.get('Content-Type') ?? '',
    };
  } catch (error) {
    throw classifyFailure(error, deadline.expired());
  } finally {
    deadline.release();
  }
}

/**
 * The request address, once it is known to resolve inside this page's origin: the CSRF token is attached here,
 * so this module rather than its callers is what refuses a foreign destination, and it does so before the token
 * is read. A same-origin address travels exactly as the caller wrote it, relative or absolute.
 */
function sameOriginAddress(url:string):string {
  let resolved:URL;

  try {
    resolved = new URL(url, window.location.href);
  } catch (error) {
    throw new HalClientError(OFF_ORIGIN_MESSAGE, { cause: error });
  }

  if (resolved.origin !== window.location.origin) {
    throw new HalClientError(OFF_ORIGIN_MESSAGE);
  }

  return url;
}

/** The token Rails rendered into this page, read at call time and never memoised: a Turbo visit re-renders the meta tag. */
function readCsrfToken():string {
  const token = document.querySelector<HTMLMetaElement>(CSRF_TOKEN_SELECTOR)?.content ?? '';

  if (token === '') {
    throw new HalClientError('Missing csrf-token meta tag; refusing to send an unsafe request.');
  }

  return token;
}

/**
 * Give every rejection one type, in one place. A request the caller cancelled is rethrown untouched, because
 * the name is how cancellation is told from failure. An error a helper already typed passes through as it is;
 * everything else, the transport's own `TypeError` included, becomes a `HalClientError`, so no raw `TypeError`
 * escapes this module.
 */
function classifyFailure(error:unknown, deadlineExpired:boolean):unknown {
  if (isAbortError(error) || error instanceof HalApiError || error instanceof HalClientError) {
    return error;
  }

  const message = deadlineExpired ? REQUEST_TIMEOUT_MESSAGE : REQUEST_FAILURE_MESSAGE;

  return new HalClientError(message, { cause: error });
}

/** The failure body, parsed when it is JSON and passed through as text when it is not, so the mapper can fall back to its status diagnostic. */
async function readFailureBody(response:Response):Promise<unknown> {
  const text = await response.text();

  try {
    return JSON.parse(text) as unknown;
  } catch {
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

/** `204`, `205` and a body-less success resolve to `undefined`, so a caller must treat the result as possibly absent. */
function absentBody<T>():T {
  return undefined as unknown as T;
}

/**
 * One request's cancellation and deadline, composed into a single signal. `fetch` is handed this signal rather
 * than the caller's, so the transport can stop a request its caller never cancels; the caller's cancellation
 * is forwarded with the caller's own reason, so it still arrives named `AbortError`.
 */
interface RequestDeadline {
  signal:AbortSignal;
  /** Whether the deadline, rather than the caller, stopped the request. */
  expired:() => boolean;
  release:() => void;
}

function startDeadline(callerSignal?:AbortSignal):RequestDeadline {
  const controller = new AbortController();
  let expired = false;

  const timer = window.setTimeout(() => {
    expired = true;
    controller.abort(new DOMException(REQUEST_TIMEOUT_REASON, 'TimeoutError'));
  }, REQUEST_TIMEOUT_MS);

  const forwardCancellation = () => {
    // The caller's reason travels with the abort; a signal aborted without one supplies its own `AbortError`.
    controller.abort(callerSignal?.reason as unknown);
  };

  if (callerSignal?.aborted === true) {
    // A signal aborted before it arrived has no later event to wait for.
    forwardCancellation();
  } else {
    callerSignal?.addEventListener('abort', forwardCancellation, { once: true });
  }

  return {
    signal: controller.signal,
    expired: () => expired,
    release: () => {
      window.clearTimeout(timer);
      callerSignal?.removeEventListener('abort', forwardCancellation);
    },
  };
}

function isAbortError(error:unknown):boolean {
  // `AbortError` is the name `DOMException` and `AbortSignal` cancellation both
  // report, and the name survives the rejection crossing a promise boundary.
  const name = (error as { name?:unknown }|null)?.name;

  return name === 'AbortError';
}
