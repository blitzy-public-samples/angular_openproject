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

describe('conflict flash', () => {
  let fetchMock:Mock;
  let basePathBefore:string;

  beforeEach(() => {
    document.body.innerHTML = `<div id="${FLASH_CONTAINER_ID}"></div>`;
    basePathBefore = window.appBasePath;
    window.appBasePath = '';
    fetchMock = vi.fn(() => Promise.resolve(streamResponse()));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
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

    expect(url).toBe(`${conflictFlashPath()}?scheme=danger`);
    expect(init.headers).toEqual({ Accept: TURBO_STREAM });
    // Turbo performs the stream it was handed; the banner is in the region once it has.
    await vi.waitFor(() => {
      expect(document.getElementById(FLASH_CONTAINER_ID)!.textContent).toContain(BANNER_TEXT);
    });
  });

  it('builds the address from the deployment\'s base path', async () => {
    window.appBasePath = '/openproject';

    await showConflictFlash();

    expect(fetchMock).toHaveBeenCalledWith(`/openproject${conflictFlashPath()}?scheme=danger`, expect.anything());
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
