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

import { vi } from 'vitest';

import { OPToastEvent } from 'core-app/shared/components/toaster/toast-event';

import { loadElementModule } from './load-element-module';

/**
 * A request whose completion the case controls, so a call arriving while the first request is still in
 * flight can be made before the first one answers.
 */
function deferred():{ request:Promise<unknown>; answer:(value:unknown) => void } {
  let answer!:(value:unknown) => void;
  const request = new Promise<unknown>((resolve) => {
    answer = resolve;
  });

  return { request, answer };
}

// The helper remembers requested tags in module state for the life of the page, which outlives a case and
// cannot be reset from outside the module. Each case therefore uses tags of its own, so nothing a previous
// case requested can be mistaken for something this one did.
describe('loadElementModule', () => {
  it('requests one tag once, including a call that arrives while the first request is in flight', async () => {
    const tag = 'op-test-element-once';
    const pending = deferred();
    const request = vi.fn(() => pending.request);

    loadElementModule(tag, request);
    expect(request).toHaveBeenCalledOnce();

    // The chunk has not arrived yet. The tag was remembered before the request went out, so this second call
    // asks for nothing rather than starting a request of its own.
    loadElementModule(tag, request);
    expect(request).toHaveBeenCalledOnce();

    pending.answer(undefined);
    await expect(pending.request).resolves.toBeUndefined();

    // Resolving the request leaves the tag remembered: a further call still asks for nothing.
    loadElementModule(tag, request);
    expect(request).toHaveBeenCalledOnce();
  });

  it('requests each of two different tags, once each', () => {
    const firstTag = 'op-test-element-two-tags-first';
    const secondTag = 'op-test-element-two-tags-second';
    const firstRequest = vi.fn(() => Promise.resolve(undefined));
    const secondRequest = vi.fn(() => Promise.resolve(undefined));

    loadElementModule(firstTag, firstRequest);
    loadElementModule(secondTag, secondRequest);
    loadElementModule(firstTag, firstRequest);
    loadElementModule(secondTag, secondRequest);

    expect(firstRequest).toHaveBeenCalledOnce();
    expect(secondRequest).toHaveBeenCalledOnce();
  });

  it('reports a rejected request once, forgets its tag and asks again on the next call', async () => {
    const tag = 'op-test-element-retry';
    const failure = new Error('the element chunk could not be fetched');
    const request = vi.fn()
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce(undefined);

    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // The translator answers with a message of this spec's own, so the assertion names the stub and never a
    // shipped string.
    const translate = vi.spyOn(I18n, 't').mockReturnValue('the internal error message');
    const toasts:CustomEvent[] = [];
    const collectToast = (event:Event) => toasts.push(event as CustomEvent);
    const rejections:unknown[] = [];
    const collectRejection = (event:PromiseRejectionEvent) => rejections.push(event.reason);
    window.addEventListener(OPToastEvent, collectToast);
    window.addEventListener('unhandledrejection', collectRejection);

    try {
      loadElementModule(tag, request);
      await vi.waitFor(() => expect(consoleError)
        .toHaveBeenCalledExactlyOnceWith('Failed to load the %s element module: %O', tag, failure));

      // The failure reaches the page as well as the console: one toast, saying only that the page failed.
      expect(translate).toHaveBeenCalledWith('js.error.internal');
      expect(toasts).toHaveLength(1);
      expect(toasts[0].detail).toEqual({ message: 'the internal error message', type: 'error' });

      // The tag was forgotten along with the failed request, so the next call asks again instead of leaving
      // the element unregistered for the rest of the page's life.
      loadElementModule(tag, request);
      await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));

      // One report for one failure: the retry succeeded, so it logs nothing further and toasts nothing.
      expect(consoleError).toHaveBeenCalledOnce();
      expect(toasts).toHaveLength(1);

      // The retry is remembered like any other request, so a third call asks for nothing.
      loadElementModule(tag, request);
      expect(request).toHaveBeenCalledTimes(2);

      // The failure was reported here rather than thrown at the page as an unhandled rejection.
      expect(rejections).toEqual([]);
    } finally {
      window.removeEventListener(OPToastEvent, collectToast);
      window.removeEventListener('unhandledrejection', collectRejection);
      translate.mockRestore();
      consoleError.mockRestore();
    }
  });

  it('does not ask again for a tag whose request has already resolved', async () => {
    const tag = 'op-test-element-resolved';
    const pending = deferred();
    const request = vi.fn(() => pending.request);

    loadElementModule(tag, request);
    expect(request).toHaveBeenCalledOnce();

    pending.answer(undefined);
    await expect(pending.request).resolves.toBeUndefined();

    loadElementModule(tag, request);
    expect(request).toHaveBeenCalledOnce();
  });
});
