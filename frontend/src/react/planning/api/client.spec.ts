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

import { apiFetch, apiGet, apiPatch, apiPost } from './client';
import { HalApiError, HalClientError } from './errors';
import type { Mock } from 'vitest';

// Every value below is synthetic. A spec never carries a real token, and the
// token itself only has to be a string the page's meta tag can hold.
const CSRF_TOKEN = 'test-csrf-token';
const ROTATED_CSRF_TOKEN = 'rotated-test-csrf-token';
const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';
const HAL_ACCEPT = 'application/hal+json';
const WORK_PACKAGE_URL = '/api/v3/work_packages/42';
const PATCH_BODY = { dueDate: '2026-01-01' };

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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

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

    it('passes the request URL through unchanged', async () => {
      await apiGet('/api/v3/work_packages/42?notify=false&pageSize=1');

      expect(requestUrlAt(0)).toBe('/api/v3/work_packages/42?notify=false&pageSize=1');
    });

    it('carries the abort signal the caller supplies', async () => {
      const controller = new AbortController();

      await apiGet(WORK_PACKAGE_URL, { signal: controller.signal });

      expect(requestInitAt(0).signal).toBe(controller.signal);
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

    it('resolves a body-less success with undefined', async () => {
      fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

      await expect(apiGet(WORK_PACKAGE_URL)).resolves.toBeUndefined();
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

    it('refuses the request, without calling fetch, when the page carries no csrf token', async () => {
      csrfMeta.remove();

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
  });

  describe('credential storage', () => {
    it('keeps the csrf token out of storage, cookies and the URL', async () => {
      // `localStorage.length === 0` would be flaky on a page the other spec files
      // share, so a spy on every storage and cookie write plus the cookie
      // comparison are the guard: they hold whatever another spec left behind.
      // Naming the storage API is the point of this case — these assertions, not a
      // grep that a spec also matches, are what prove the client stores no credential.
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      const cookieSetter = vi.spyOn(Document.prototype, 'cookie', 'set');
      const cookieBefore = document.cookie;

      await apiGet(WORK_PACKAGE_URL);
      await apiPatch(WORK_PACKAGE_URL, PATCH_BODY);

      expect(setItem).not.toHaveBeenCalled();
      expect(cookieSetter).not.toHaveBeenCalled();
      expect(document.cookie).toBe(cookieBefore);
      expect(requestUrlAt(1)).toBe(WORK_PACKAGE_URL);
    });
  });
});
