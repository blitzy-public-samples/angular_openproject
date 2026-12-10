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
 *
 * Every request also carries a deadline of its own, so a request whose caller
 * forwards no abort signal still ends instead of staying pending for the
 * lifetime of the page.
 */

export type ApiMethod = 'GET'|'POST'|'PATCH'|'DELETE';

export interface ApiRequestOptions {
  method?:ApiMethod;
  body?:unknown;
  /**
   * The caller's cancellation. A read forwards the signal TanStack Query v5 hands
   * its query function — `({ signal }) => apiGet(url, { signal })` — because that
   * signal is what cancels the request when the view unmounts or the query is
   * superseded. A v5 mutation function is handed its variables and a context that
   * carries no signal, so a write's caller owns the controller — one aborted when
   * the component unmounts — and passes its signal in. A request that arrives
   * without one still cannot hang: the transport stops it at its own deadline.
   */
  signal?:AbortSignal;
}

const HAL_ACCEPT = 'application/hal+json';
const CSRF_TOKEN_SELECTOR = 'meta[name="csrf-token"]';
const NO_CONTENT = 204;
const RESET_CONTENT = 205;

/**
 * How long one request, body read included, may take before the transport stops
 * waiting for it. Generous on purpose: it bounds a hang, it does not police a
 * slow answer, and how often a failure is retried stays the query layer's
 * decision.
 */
const REQUEST_TIMEOUT_MS = 30_000;
const REQUEST_TIMEOUT_REASON = 'The request took too long.';
const REQUEST_TIMEOUT_MESSAGE = 'The request took too long and was stopped.';
const REQUEST_FAILURE_MESSAGE = 'The request could not be completed.';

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

  const deadline = startDeadline(options.signal);

  const init:RequestInit = {
    method: options.method ?? 'GET',
    credentials: 'same-origin',
    headers,
    signal: deadline.signal,
  };

  try {
    // Serialised inside the guarded block: a body that cannot be encoded fails
    // this request as a typed error rather than escaping as a raw `TypeError`,
    // and the deadline armed above is always released.
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }

    const response = await fetch(url, init);

    if (!response.ok) {
      throw halApiErrorFromResponse(response.status, await readFailureBody(response), url);
    }

    // Awaited inside the guarded block so the deadline covers the body read,
    // which can stall on its own after the response headers have arrived.
    return await readSuccessBody<T>(response);
  } catch (error) {
    // The status mapping and both body reads reject inside this block, so they
    // are classified with the transport's own failures instead of escaping raw.
    throw classifyFailure(error, deadline.expired());
  } finally {
    // No timer and no listener outlives the request that armed them.
    deadline.release();
  }
}

/**
 * Read a resource.
 *
 * Forward the signal TanStack Query hands the query function
 * (`({ signal }) => apiGet(url, { signal })`) so a superseded query or an
 * unmounted view cancels the request; without it the transport's own deadline
 * is what stops a stalled request.
 */
export function apiGet<T>(url:string, options?:{ signal?:AbortSignal }):Promise<T> {
  return apiFetch<T>(url, { method: 'GET', signal: options?.signal });
}

/**
 * Replace a resource. The body is sent as given: acceptance of the change is
 * the work package form endpoint's decision, taken before this is called, and
 * the client never re-validates or retries it.
 *
 * A write passes a signal its own caller owns —
 * `apiPatch(url, body, { signal })` — because TanStack Query v5 hands a mutation
 * function its variables and no signal: the caller aborts that signal when the
 * component unmounts. Without one the transport's own deadline is what stops a
 * stalled request.
 */
export function apiPatch<T>(url:string, body:unknown, options?:{ signal?:AbortSignal }):Promise<T> {
  return apiFetch<T>(url, { method: 'PATCH', body, signal: options?.signal });
}

/**
 * Create a resource.
 *
 * A write passes a signal its own caller owns —
 * `apiPost(url, body, { signal })` — because TanStack Query v5 hands a mutation
 * function its variables and no signal: the caller aborts that signal when the
 * component unmounts. Without one the transport's own deadline is what stops a
 * stalled request.
 */
export function apiPost<T>(url:string, body:unknown, options?:{ signal?:AbortSignal }):Promise<T> {
  return apiFetch<T>(url, { method: 'POST', body, signal: options?.signal });
}

/**
 * Read a server-rendered fragment: a Rails page's own answer rather than a HAL document.
 *
 * This is deliberately the client's only second read mode. Two reaches of the planning tree ask Rails
 * for markup it renders and hands to Turbo — the log time dialog a work package card opens, and the
 * conflict banner a write refused for a conflicting modification is reported through — and neither has
 * an API v3 resource behind it, so there is nothing for `apiFetch` to parse. Routing them through this
 * module anyway is what keeps the transport boundary real: the same CSRF token, the same deadline, the
 * same typed failures and the same single place a component can complain from.
 *
 * The one intentional difference from `apiFetch` is the Accept header, which the caller names because
 * the answer is a Rails-rendered fragment and only the caller knows which fragment type it asked for.
 * Everything else is shared: the token is read per call and never held, a stalled request is stopped at
 * the transport's own deadline, a non-ok answer rejects with the mapped `HalApiError`, any other failure
 * arrives as a `HalClientError`, and a cancellation the caller raised passes through named `AbortError`.
 *
 * Resolves with the fragment's body and the `Content-Type` the server named, which is empty when it
 * named none, so the caller can refuse an answer of the wrong kind.
 */
export async function apiGetFragment(
  url:string,
  options:{ accept:string; signal?:AbortSignal },
):Promise<{ body:string; contentType:string }> {
  const csrfToken = readCsrfToken();

  // Built per call and handed to no one else, so no header outlives its request.
  const headers:Record<string, string> = {
    Accept: options.accept,
    'X-CSRF-Token': csrfToken,
  };

  const deadline = startDeadline(options.signal);

  try {
    const response = await fetch(url, {
      method: 'GET',
      credentials: 'same-origin',
      headers,
      signal: deadline.signal,
    });

    if (!response.ok) {
      throw halApiErrorFromResponse(response.status, await readFailureBody(response), url);
    }

    // Awaited inside the guarded block so the deadline covers the body read, which can stall on its
    // own after the response headers have arrived.
    return {
      body: await response.text(),
      contentType: response.headers.get('Content-Type') ?? '',
    };
  } catch (error) {
    throw classifyFailure(error, deadline.expired());
  } finally {
    // No timer and no listener outlives the request that armed them.
    deadline.release();
  }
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
 * Give every rejection of a request one type, in one place.
 *
 * A request the caller cancelled is rethrown untouched, because TanStack Query
 * and the drag handlers tell cancellation from failure by that name alone. An
 * error a helper already typed — the status mapping's `HalApiError`, the body
 * reader's `HalClientError` — passes through as it is. Everything else, the
 * transport's own `TypeError` and a body stream that failed mid-read alike,
 * becomes a `HalClientError`, so no raw `TypeError` escapes this module.
 */
function classifyFailure(error:unknown, deadlineExpired:boolean):unknown {
  if (isAbortError(error) || error instanceof HalApiError || error instanceof HalClientError) {
    return error;
  }

  const message = deadlineExpired ? REQUEST_TIMEOUT_MESSAGE : REQUEST_FAILURE_MESSAGE;

  return new HalClientError(message, { cause: error });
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

/**
 * One request's cancellation and deadline, composed into a single signal.
 *
 * `fetch` is handed this signal rather than the caller's, so the transport can
 * stop a request its caller never cancels. The caller's cancellation is
 * forwarded onto it carrying the caller's own reason, so a cancellation still
 * arrives named `AbortError`.
 */
interface RequestDeadline {
  /** The signal handed to `fetch`. */
  signal:AbortSignal;
  /** Whether the deadline, rather than the caller, stopped the request. */
  expired:() => boolean;
  /** Drop the timer and the caller's listener: nothing outlives the request. */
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
    // The caller's reason travels with the abort; a signal aborted without one
    // supplies its own `AbortError` from `DOMException`.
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
