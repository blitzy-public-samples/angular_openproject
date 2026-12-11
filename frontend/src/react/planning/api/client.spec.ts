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

import { apiFetch, apiGet, apiGetFragment, apiPatch, apiPost } from './client';
import { HalApiError, HalClientError } from './errors';
import type { Mock } from 'vitest';

// Every value below is synthetic. A spec never carries a real token, and the
// token itself only has to be a string the page's meta tag can hold.
const CSRF_TOKEN = 'test-csrf-token';
const ROTATED_CSRF_TOKEN = 'rotated-test-csrf-token';
const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';
const HAL_ACCEPT = 'application/hal+json';
const XMLHTTP_REQUEST = 'XMLHttpRequest';
const WORK_PACKAGE_URL = '/api/v3/work_packages/42';
const PATCH_BODY = { dueDate: '2026-01-01' };
// A fragment address and type: the log time dialog is a Rails page answered as a
// Turbo stream, not a HAL resource.
const TIME_ENTRY_DIALOG_URL = '/work_packages/42/time_entries/dialog';
const TURBO_STREAM_ACCEPT = 'text/vnd.turbo-stream.html';
const STREAM_FRAGMENT = '<turbo-stream action="append" target="primerized-flash-messages"><template></template></turbo-stream>';

/** A Turbo stream, as a Rails page answers one. */
function streamResponse():Response {
  return new Response(STREAM_FRAGMENT, {
    status: 200,
    headers: { 'Content-Type': TURBO_STREAM_ACCEPT },
  });
}

/** A HAL document, as API v3 answers a successful call. */
function jsonResponse(status:number, body:unknown):Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': HAL_ACCEPT },
  });
}

/** An error page a proxy sends in place of a HAL error document. */
function htmlResponse(status:number):Response {
  return new Response('<!DOCTYPE html><html><body><h1>Bad gateway</h1></body></html>', {
    status,
    headers: { 'Content-Type': 'text/html' },
  });
}

describe('planning api client', () => {
  let csrfMeta:HTMLMetaElement;
  let fetchMock:Mock;

  beforeEach(() => {
    // Every spec file shares one browser page, so a meta tag or a stub that
    // outlived its case would sign the next case's requests.
    document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());

    csrfMeta = document.createElement('meta');
    csrfMeta.name = 'csrf-token';
    csrfMeta.content = CSRF_TOKEN;
    document.head.append(csrfMeta);

    fetchMock = vi.fn(() => Promise.resolve(jsonResponse(200, { _type: 'WorkPackage', id: 42 })));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    csrfMeta.remove();
    // A case that arms fake timers must not hand them to the next one.
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /**
   * A stub that answers nothing of its own and rejects only when the signal the
   * client handed it aborts: the shape of a request that never comes back.
   */
  function stallUntilAborted() {
    return (_url:string, init:RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error));
    });
  }

  /**
   * The init of the `index`th request. Header, method and body assertions read it
   * rather than the module's internals, which stay private.
   */
  function requestInitAt(index:number):RequestInit {
    const call = fetchMock.mock.calls[index] as [string, RequestInit | undefined] | undefined;

    if (call === undefined) {
      throw new Error(`The client issued no request at index ${index}.`);
    }

    return call[1] ?? {};
  }

  function requestUrlAt(index:number):string {
    const call = fetchMock.mock.calls[index] as [string, RequestInit | undefined] | undefined;

    if (call === undefined) {
      throw new Error(`The client issued no request at index ${index}.`);
    }

    return call[0];
  }

  function requestHeadersAt(index:number):Record<string, string> {
    return requestInitAt(index).headers as Record<string, string>;
  }

  /** The error a request rejected with, so a case can assert on the instance itself. */
  async function rejectionOf(request:Promise<unknown>):Promise<Error> {
    try {
      await request;
    } catch (error) {
      return error as Error;
    }

    throw new Error('The request was expected to be rejected.');
  }

  describe('transport', () => {
    it('sends the HAL Accept header and the csrf token the page holds', async () => {
      await apiPatch(WORK_PACKAGE_URL, PATCH_BODY);

      const headers = requestHeadersAt(0);

      expect(headers.Accept).toBe('application/hal+json');
      expect(headers['X-CSRF-Token']).toBe(CSRF_TOKEN);
    });

    it('reads the csrf token afresh for every request instead of caching it', async () => {
      await apiGet(WORK_PACKAGE_URL);
      csrfMeta.content = ROTATED_CSRF_TOKEN;
      await apiPatch(WORK_PACKAGE_URL, PATCH_BODY);

      expect(requestHeadersAt(0)['X-CSRF-Token']).toBe(CSRF_TOKEN);
      expect(requestHeadersAt(1)['X-CSRF-Token']).toBe(ROTATED_CSRF_TOKEN);
    });

    it('sends same-origin credentials on a read and on a write alike', async () => {
      await apiGet(WORK_PACKAGE_URL);
      await apiPatch(WORK_PACKAGE_URL, PATCH_BODY);

      expect(requestInitAt(0).credentials).toBe('same-origin');
      expect(requestInitAt(1).credentials).toBe('same-origin');
    });

    it('marks a read and a write as XMLHttpRequest requests', async () => {
      await apiGet(WORK_PACKAGE_URL);
      await apiPatch(WORK_PACKAGE_URL, PATCH_BODY);

      // Warden's session strategy authenticates a non-GET request by this header on
      // a plain-HTTP instance, where the browser sends no Sec-Fetch-Site.
      expect(requestHeadersAt(0)['X-Requested-With']).toBe(XMLHTTP_REQUEST);
      expect(requestHeadersAt(1)['X-Requested-With']).toBe(XMLHTTP_REQUEST);
    });

    it('marks a fragment read as an XMLHttpRequest request', async () => {
      await apiGetFragment(TIME_ENTRY_DIALOG_URL, { accept: TURBO_STREAM_ACCEPT });

      expect(requestHeadersAt(0)['X-Requested-With']).toBe(XMLHTTP_REQUEST);
    });

    it('passes the request URL through unchanged', async () => {
      await apiGet('/api/v3/work_packages/42?notify=false&pageSize=1');

      expect(requestUrlAt(0)).toBe('/api/v3/work_packages/42?notify=false&pageSize=1');
    });

    it('stops the request when the caller cancels it', async () => {
      const controller = new AbortController();
      fetchMock.mockImplementation(stallUntilAborted());

      const request = rejectionOf(apiGet(WORK_PACKAGE_URL, { signal: controller.signal }));
      controller.abort();

      const error = await request;

      // The cancellation reaches the request the client issued, and it stays the
      // cancellation the caller raised rather than a failure of the transport.
      expect(requestInitAt(0).signal?.aborted).toBe(true);
      expect(error.name).toBe('AbortError');
      expect(error).not.toBeInstanceOf(HalClientError);
    });

    it('stops a stalled request at the deadline, with no caller signal', async () => {
      vi.useFakeTimers();
      fetchMock.mockImplementation(stallUntilAborted());

      const request = rejectionOf(apiGet(WORK_PACKAGE_URL));

      // Far beyond any plausible deadline, so the case does not restate its value.
      await vi.advanceTimersByTimeAsync(300_000);
      const error = await request as HalClientError;

      expect(error).toBeInstanceOf(HalClientError);
      expect((error.cause as Error).name).toBe('TimeoutError');
      expect(error.message).toMatch(/took too long/);
    });

    it('stops a body read that stalls after the headers, at the deadline', async () => {
      vi.useFakeTimers();
      // A response whose body never arrives on its own: it ends only when the
      // signal the client handed to fetch aborts.
      fetchMock.mockImplementation((_url:string, init:RequestInit) => Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              init.signal?.addEventListener('abort', () => controller.error(init.signal?.reason));
            },
          }),
          { status: 200, headers: { 'Content-Type': HAL_ACCEPT } },
        ),
      ));

      const request = rejectionOf(apiGet(WORK_PACKAGE_URL));

      await vi.advanceTimersByTimeAsync(300_000);
      const error = await request as HalClientError;

      // The deadline covers the body, not just the headers, and it is reported
      // as the deadline rather than as an unreadable response.
      expect(error).toBeInstanceOf(HalClientError);
      expect(error.message).toMatch(/took too long/);
      expect(error.cause).toBeDefined();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('leaves no timer pending once a request has settled', async () => {
      vi.useFakeTimers();

      await apiGet(WORK_PACKAGE_URL);

      // The deadline the transport armed for the request is gone with it, so a
      // page issuing requests does not accumulate timers that fire on nothing.
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('request address', () => {
    it.each<[string, string, string, boolean]>([
      ['a foreign origin', 'https://example.invalid/api/v3/work_packages/42', 'example.invalid', false],
      ['an address the URL parser rejects', 'http://[::1/api/v3/work_packages/42', '[::1', true],
    ])('refuses %s before the csrf token is read', async (
      _situation:string,
      address:string,
      withheld:string,
      carriesCause:boolean,
    ) => {
      // The page carries no token here, so a rejection naming the token would be the
      // missing-token refusal rather than the address refusal.
      document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());

      const error = await rejectionOf(apiGet(address)) as HalClientError;

      expect(error).toBeInstanceOf(HalClientError);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(error.message).not.toContain(withheld);
      expect(error.message).not.toMatch(/csrf/i);
      expect(error.cause instanceof TypeError).toBe(carriesCause);
    });

    it.each<[string, string, (url:string) => Promise<unknown>]>([
      ['a HAL read', WORK_PACKAGE_URL, (url:string) => apiGet(url)],
      ['a fragment read', TIME_ENTRY_DIALOG_URL, (url:string) => apiGetFragment(url, { accept: TURBO_STREAM_ACCEPT })],
    ])('sends an absolute address on this page\'s origin through unchanged on %s', async (
      _read:string,
      path:string,
      read:(url:string) => Promise<unknown>,
    ) => {
      const absolute = `${window.location.origin}${path}`;

      await read(absolute);

      // The address is judged against the page, not rewritten: fetch sees the string
      // the caller passed, absolute as it was.
      expect(requestUrlAt(0)).toBe(absolute);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('request body', () => {
    it('sends a PATCH as a JSON body with an explicit Content-Type', async () => {
      await apiPatch(WORK_PACKAGE_URL, PATCH_BODY);

      expect(requestInitAt(0).method).toBe('PATCH');
      expect(requestInitAt(0).body).toBe('{"dueDate":"2026-01-01"}');
      expect(requestHeadersAt(0)['Content-Type']).toBe('application/json');
    });

    it('sends a GET without a body and without a Content-Type', async () => {
      await apiGet(WORK_PACKAGE_URL);

      expect(requestInitAt(0).method).toBe('GET');
      expect(requestInitAt(0).body).toBeUndefined();
      expect(requestHeadersAt(0)['Content-Type']).toBeUndefined();
    });

    it('sends a POST with its JSON body', async () => {
      await apiPost('/api/v3/queries/form', { name: 'Sprint 1' });

      expect(requestInitAt(0).method).toBe('POST');
      expect(requestInitAt(0).body).toBe('{"name":"Sprint 1"}');
      expect(requestHeadersAt(0)['Content-Type']).toBe('application/json');
    });

    it('sends a DELETE without a body', async () => {
      await apiFetch('/api/v3/queries/7', { method: 'DELETE' });

      expect(requestInitAt(0).method).toBe('DELETE');
      expect(requestInitAt(0).body).toBeUndefined();
      expect(requestHeadersAt(0)['Content-Type']).toBeUndefined();
    });

    it('wraps a body that cannot be serialised, sending nothing and leaving no timer behind', async () => {
      vi.useFakeTimers();
      const unserialisable:Record<string, unknown> = {};
      unserialisable.self = unserialisable;

      const error = await rejectionOf(apiPatch(WORK_PACKAGE_URL, unserialisable)) as HalClientError;

      // Encoding the body is part of issuing the request, so its failure is a
      // typed failure of this request and the deadline is released with it.
      expect(error).toBeInstanceOf(HalClientError);
      expect(error.cause).toBeInstanceOf(TypeError);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    });

    it.each([204, 205])('resolves a %i success with no body as undefined', async (status:number) => {
      fetchMock.mockResolvedValue(new Response(null, { status }));

      await expect(apiGet(WORK_PACKAGE_URL)).resolves.toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('resolves the parsed hal document a 200 success carries', async () => {
      fetchMock.mockResolvedValue(jsonResponse(200, { _type: 'WorkPackage', id: 42 }));

      await expect(apiGet(WORK_PACKAGE_URL)).resolves.toEqual({ _type: 'WorkPackage', id: 42 });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('error mapping', () => {
    it.each([401, 403, 404, 409, 422, 500])(
      'maps a %i response to a HalApiError carrying that status',
      async (status:number) => {
        fetchMock.mockResolvedValue(jsonResponse(status, { _type: 'Error', message: `Rejected with ${status}.` }));

        const error = await rejectionOf(apiPatch(WORK_PACKAGE_URL, PATCH_BODY));

        expect(error).toBeInstanceOf(HalApiError);
        expect((error as HalApiError).status).toBe(status);
      },
    );

    it('exposes every field message the API reported for a rejected change', async () => {
      fetchMock.mockResolvedValue(jsonResponse(422, {
        _type: 'Error',
        message: 'Multiple fields are invalid.',
        errorIdentifier: 'urn:openproject-org:api:v3:errors:MultipleErrors',
        _embedded: {
          errors: [
            { _type: 'Error', message: 'Start date is invalid.' },
            { _type: 'Error', message: 'Due date is invalid.' },
          ],
        },
      }));

      const error = await rejectionOf(apiPatch(WORK_PACKAGE_URL, PATCH_BODY)) as HalApiError;

      expect(error).toBeInstanceOf(HalApiError);
      expect(error.status).toBe(422);
      expect(error.errors.map((fieldError) => fieldError.message)).toEqual([
        'Start date is invalid.',
        'Due date is invalid.',
      ]);
    });

    it('maps an error body that is not JSON instead of failing to parse it', async () => {
      fetchMock.mockResolvedValue(htmlResponse(502));

      const error = await rejectionOf(apiGet(WORK_PACKAGE_URL)) as HalApiError;

      expect(error).toBeInstanceOf(HalApiError);
      expect(error.status).toBe(502);
      expect(error.errors).toEqual([]);
    });

    it.each<[string, () => void]>([
      ['no csrf token', () => csrfMeta.remove()],
      ['an empty csrf token', () => { csrfMeta.content = ''; }],
    ])('refuses the request, without calling fetch, when the page carries %s', async (
      _situation:string,
      makeUnusable:() => void,
    ) => {
      makeUnusable();

      const error = await rejectionOf(apiPatch(WORK_PACKAGE_URL, PATCH_BODY));

      expect(error).toBeInstanceOf(HalClientError);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('wraps a transport failure in a HalClientError that keeps the cause', async () => {
      const transportFailure = new TypeError('Failed to fetch');
      fetchMock.mockRejectedValue(transportFailure);

      const error = await rejectionOf(apiGet(WORK_PACKAGE_URL)) as HalClientError;

      expect(error).toBeInstanceOf(HalClientError);
      expect(error.cause).toBe(transportFailure);
    });

    it('lets a cancellation through untouched, so it stays distinguishable from a failure', async () => {
      const abortError = new DOMException('The operation was aborted.', 'AbortError');
      fetchMock.mockRejectedValue(abortError);

      const error = await rejectionOf(apiGet(WORK_PACKAGE_URL, { signal: new AbortController().signal }));

      expect(error).toBe(abortError);
      expect(error.name).toBe('AbortError');
      expect(error).not.toBeInstanceOf(HalClientError);
    });

    it('rejects a successful response whose body is not JSON', async () => {
      fetchMock.mockResolvedValue(new Response('not json{', { status: 200, headers: { 'Content-Type': HAL_ACCEPT } }));

      const error = await rejectionOf(apiGet(WORK_PACKAGE_URL));

      expect(error).toBeInstanceOf(HalClientError);
    });

    it.each([200, 500])(
      'wraps a body read that fails mid-stream on a %i response',
      async (status:number) => {
        const bodyFailure = new TypeError('The body stream was closed.');
        // Chromium rewrites the error of a response body stream into its own
        // `TypeError: Failed to fetch`, so the failed read is raised on a real
        // response object: which error it was is what this case asserts.
        const response = new Response(null, { status });
        vi.spyOn(response, 'text').mockRejectedValue(bodyFailure);
        fetchMock.mockResolvedValue(response);

        const error = await rejectionOf(apiGet(WORK_PACKAGE_URL)) as HalClientError;

        // The read happens inside the request's guarded block, so the body's own
        // TypeError arrives as a typed failure carrying it rather than escaping raw.
        expect(error).toBeInstanceOf(HalClientError);
        expect(error.cause).toBe(bodyFailure);
      },
    );

    it('wraps a real response body that fails mid-stream', async () => {
      // Chromium reports a failed body stream as its own `TypeError: Failed to
      // fetch` rather than the error the stream was closed with, so this case
      // pins the guarantee and not the identity: the raw TypeError no longer
      // reaches the caller.
      const stream = new ReadableStream<Uint8Array>({
        start(controller) { controller.error(new TypeError('The body stream was closed.')); },
      });
      fetchMock.mockResolvedValue(new Response(stream, { status: 200 }));

      const error = await rejectionOf(apiGet(WORK_PACKAGE_URL)) as HalClientError;

      expect(error).toBeInstanceOf(HalClientError);
      expect(error.cause).toBeInstanceOf(TypeError);
    });
  });

  describe('fragment reads', () => {
    it('resolves the body and the type of a Turbo stream answer', async () => {
      fetchMock.mockResolvedValue(streamResponse());

      // The caller hands the fragment to Turbo as it arrives, so the body travels
      // unparsed and the type travels with it for the caller's own guard.
      await expect(apiGetFragment(TIME_ENTRY_DIALOG_URL, { accept: TURBO_STREAM_ACCEPT }))
        .resolves
        .toEqual({ body: STREAM_FRAGMENT, contentType: TURBO_STREAM_ACCEPT });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('names the fragment type the caller asked for, and signs the request with the page\'s token', async () => {
      await apiGetFragment(TIME_ENTRY_DIALOG_URL, { accept: TURBO_STREAM_ACCEPT });

      const headers = requestHeadersAt(0);

      // The one difference from the HAL reads: the caller names the type, because
      // a fragment is not a HAL document. Everything else is the same request.
      expect(headers.Accept).toBe(TURBO_STREAM_ACCEPT);
      expect(headers['X-CSRF-Token']).toBe(CSRF_TOKEN);
      expect(requestUrlAt(0)).toBe(TIME_ENTRY_DIALOG_URL);
      expect(requestInitAt(0).method).toBe('GET');
      expect(requestInitAt(0).credentials).toBe('same-origin');
    });

    it.each([401, 403, 404, 500])(
      'maps a %i answer to a HalApiError carrying that status',
      async (status:number) => {
        fetchMock.mockResolvedValue(jsonResponse(status, { _type: 'Error', message: `Rejected with ${status}.` }));

        const error = await rejectionOf(apiGetFragment(TIME_ENTRY_DIALOG_URL, { accept: TURBO_STREAM_ACCEPT }));

        expect(error).toBeInstanceOf(HalApiError);
        expect((error as HalApiError).status).toBe(status);
      },
    );

    it('stops a fragment read that never answers at the deadline', async () => {
      vi.useFakeTimers();
      fetchMock.mockImplementation(stallUntilAborted());

      const request = rejectionOf(apiGetFragment(TIME_ENTRY_DIALOG_URL, { accept: TURBO_STREAM_ACCEPT }));

      // Far beyond any plausible deadline, so the case does not restate its value.
      await vi.advanceTimersByTimeAsync(300_000);
      const error = await request as HalClientError;

      expect(error).toBeInstanceOf(HalClientError);
      expect((error.cause as Error).name).toBe('TimeoutError');
      expect(error.message).toMatch(/took too long/);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('lets a cancellation of a fragment read through untouched', async () => {
      const controller = new AbortController();
      fetchMock.mockImplementation(stallUntilAborted());

      const request = rejectionOf(apiGetFragment(TIME_ENTRY_DIALOG_URL, {
        accept: TURBO_STREAM_ACCEPT,
        signal: controller.signal,
      }));
      controller.abort();

      const error = await request;

      expect(error.name).toBe('AbortError');
      expect(error).not.toBeInstanceOf(HalClientError);
    });
  });

  describe('credential storage', () => {
    it('keeps the csrf token out of storage, cookies and the URL', async () => {
      // The spies sit on the storage and cookie prototypes rather than on one concrete object, so a write
      // is observed wherever it is attempted.
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
      const clear = vi.spyOn(Storage.prototype, 'clear');
      const cookieRead = vi.spyOn(Document.prototype, 'cookie', 'get');
      const cookieWrite = vi.spyOn(Document.prototype, 'cookie', 'set');

      await apiGet(WORK_PACKAGE_URL);
      await apiPatch(WORK_PACKAGE_URL, PATCH_BODY);

      expect(setItem).not.toHaveBeenCalled();
      expect(removeItem).not.toHaveBeenCalled();
      expect(clear).not.toHaveBeenCalled();
      expect(cookieRead).not.toHaveBeenCalled();
      expect(cookieWrite).not.toHaveBeenCalled();
      expect(requestUrlAt(1)).toBe(WORK_PACKAGE_URL);
    });
  });
});
