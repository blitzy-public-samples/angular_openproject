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

import { conflictFlashPath } from '../api/endpoints';
import { HalApiError } from '../api/errors';
import {
  UPDATE_CONFLICT_IDENTIFIER,
  isUpdateConflict,
  showConflictFlash,
} from './conflictFlash';
import type { Mock } from 'vitest';

const TURBO_STREAM = 'text/vnd.turbo-stream.html';
const FLASH_CONTAINER_ID = 'primerized-flash-messages';
const BANNER_TEXT = 'Could not save your changes because of conflicting modifications';
const CSRF_TOKEN = 'test-csrf-token';
const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';

/**
 * A Turbo stream response, as `WorkPackagesController#show_conflict_flash_message` answers, in the
 * `append` form Turbo performs without the application's own stream actions.
 */
function streamResponse():Response {
  const stream = '<turbo-stream action="append" target="primerized-flash-messages">'
    + `<template><div class="Banner">${BANNER_TEXT}</div></template>`
    + '</turbo-stream>';

  return new Response(stream, { status: 200, headers: { 'Content-Type': TURBO_STREAM } });
}

/**
 * A server that answers nothing of its own and rejects only when the signal the client handed it
 * aborts: the shape of a request that never comes back.
 */
function stallUntilAborted() {
  return (_url:string, init:RequestInit) => new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error));
  });
}

describe('conflict flash', () => {
  let csrfMeta:HTMLMetaElement;
  let fetchMock:Mock;
  let basePathBefore:string;

  beforeEach(() => {
    // The request travels through the api client, which signs it with the token this page holds; a
    // meta tag left over from another case would sign this one with a value it never rendered.
    document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());

    csrfMeta = document.createElement('meta');
    csrfMeta.name = 'csrf-token';
    csrfMeta.content = CSRF_TOKEN;
    document.head.append(csrfMeta);

    document.body.innerHTML = `<div id="${FLASH_CONTAINER_ID}"></div>`;
    basePathBefore = window.appBasePath;
    window.appBasePath = '';
    fetchMock = vi.fn(() => Promise.resolve(streamResponse()));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(async () => {
    // A case that arms fake timers must not hand them to the next one, nor to the wait below.
    vi.useRealTimers();

    // A stream a case handed Turbo but did not wait for performs a frame later, after it has left the
    // case that caused it. It lives under the document element and appends into whichever flash region
    // exists when it performs, so no case may end before its stream has performed.
    await vi.waitUntil(() => document.querySelectorAll('turbo-stream').length === 0);

    csrfMeta.remove();
    document.body.innerHTML = '';
    window.appBasePath = basePathBefore;

    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('recognises only the API identifier for a conflicting modification', () => {
    const conflict = new HalApiError(409, 'conflict', { errorIdentifier: UPDATE_CONFLICT_IDENTIFIER });

    expect(isUpdateConflict(conflict)).toBe(true);
    expect(isUpdateConflict(new HalApiError(422, 'invalid', { errorIdentifier: 'urn:other' }))).toBe(false);
    expect(isUpdateConflict(new Error('conflict'))).toBe(false);
    expect(isUpdateConflict(undefined)).toBe(false);
  });

  it('asks for the banner and renders the stream the server answers with', async () => {
    await expect(showConflictFlash()).resolves.toBe(true);

    expect(fetchMock).toHaveBeenCalledOnce();

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];

    // The address is the endpoint module's, and the request is the client's: the fragment type it
    // asks for travels with the token the page holds, as every other request of this tree does.
    expect(url).toBe(conflictFlashPath('danger'));
    expect(init.headers).toMatchObject({ Accept: TURBO_STREAM, 'X-CSRF-Token': CSRF_TOKEN });
    // Turbo performs the stream it was handed; the banner is in the region once it has.
    await vi.waitFor(() => {
      expect(document.getElementById(FLASH_CONTAINER_ID)!.textContent).toContain(BANNER_TEXT);
    });
  });

  it('builds the address from the deployment\'s base path', async () => {
    window.appBasePath = '/openproject';

    await expect(showConflictFlash()).resolves.toBe(true);

    expect(fetchMock).toHaveBeenCalledWith(
      '/openproject/work_packages/show_conflict_flash_message?scheme=danger',
      expect.anything(),
    );

    // Turbo performs the stream a frame after it is handed to it; leaving that render in flight would
    // land the banner in the region of whichever case runs next.
    await vi.waitFor(() => {
      expect(document.getElementById(FLASH_CONTAINER_ID)!.textContent).toContain(BANNER_TEXT);
    });
  });

  it('reports a request that never answers, once the client stops waiting for it', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(stallUntilAborted());

    const shown = showConflictFlash();

    // Step past the client's own deadline without restating what it is: the transport has exactly one
    // timer armed for it, so advancing until none is left means that deadline has fired.
    for (let step = 0; step < 600 && vi.getTimerCount() > 0; step += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
    }

    // The caller's toast fallback is what reports a refused write, so a stalled request has to resolve
    // rather than stay pending for the lifetime of the page.
    await expect(shown).resolves.toBe(false);
    expect(document.getElementById(FLASH_CONTAINER_ID)!.textContent).toBe('');
  });

  it('reports a failed request without rendering anything', async () => {
    fetchMock.mockReturnValue(Promise.resolve(new Response('', { status: 500 })));

    await expect(showConflictFlash()).resolves.toBe(false);
    expect(document.getElementById(FLASH_CONTAINER_ID)!.textContent).toBe('');
  });

  it('reports an answer that is not a Turbo stream', async () => {
    fetchMock.mockReturnValue(Promise.resolve(new Response('<html></html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html' },
    })));

    await expect(showConflictFlash()).resolves.toBe(false);
    expect(document.getElementById(FLASH_CONTAINER_ID)!.textContent).toBe('');
  });

  it('reports a page that carries no flash region', async () => {
    document.body.innerHTML = '';

    await expect(showConflictFlash()).resolves.toBe(false);
  });
});
