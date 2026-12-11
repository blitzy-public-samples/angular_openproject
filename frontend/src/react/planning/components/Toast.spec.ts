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

import { act, fireEvent, render } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { MockInstance } from 'vitest';
import { ToastProvider, useToast } from './Toast';
import type { ToastApi, ToastType } from './Toast';
import { halApiErrorFromResponse, messageFor } from '../api/errors';

const CLOSE_LABEL_KEY = 'js.close_popup_title';
const CLOSE_LABEL = `t:${CLOSE_LABEL_KEY}`;

const SUCCESS_MESSAGE = 'Successful update.';
const OTHER_SUCCESS_MESSAGE = 'Successful creation.';
const ERROR_MESSAGE = 'Unable to save';
const FIELD_MESSAGES = ['Start date is invalid', 'Due date is invalid'];
const NOTICE_MESSAGE = 'Only the first 500 results are shown.';
const OTHER_NOTICE_MESSAGE = 'Only the first 100 results are shown.';

/**
 * The delay the Angular toaster gives a success before dismissing it, which the provider stands in
 * for while the `autoHidePopups` preference is unreadable here.
 */
const AUTO_DISMISS_MS = 5000;

/** A hostile string a work package subject or a meeting title could carry (AAP 0.11.4). */
const HOSTILE_MESSAGE = '<img src=x onerror="window.__pwned = true">';

const PWNED_FLAG = '__pwned';

interface ToastApiHandle {
  api?:ToastApi;
}

/**
 * Reports the provider's API out to the spec, because a toast is only ever raised by a
 * view calling the hook and never by marking up the provider directly.
 */
function ApiCapture({ handle }:{ handle:ToastApiHandle }):ReactElement | null {
  handle.api = useToast();
  return null;
}

/**
 * Mounts a provider with a view inside it and hands back the API that view uses, so the
 * specs raise toasts exactly the way a planning view does.
 */
function mountToasts() {
  const handle:ToastApiHandle = {};
  const view = render(createElement(ToastProvider, null, createElement(ApiCapture, { handle })));

  if (handle.api === undefined) {
    throw new Error('the provider exposed no toast API');
  }

  return { ...view, api: handle.api };
}

/** Calls the hook with no provider above it, which is the mistake the provider reports. */
function OrphanConsumer():ReactElement {
  useToast();
  return createElement('div');
}

describe('Toast', () => {
  const tMock = vi.fn((key:string) => `t:${key}`);
  let consoleErrorSpy:MockInstance<typeof console.error> | undefined;

  beforeEach(() => {
    tMock.mockClear();
    // The hook delegates to the global translator, which `src/test-setup.ts` installs once
    // for the whole browser session, so the stub is applied per spec and removed afterwards.
    vi.stubGlobal('I18n', { t: tMock, locale: 'en' });
  });

  afterEach(() => {
    vi.useRealTimers();
    consoleErrorSpy?.mockRestore();
    consoleErrorSpy = undefined;
    vi.unstubAllGlobals();
  });

  it('renders a success message in the success toast the feature specs select', () => {
    const { api, container } = mountToasts();

    act(() => { api.showSuccess(SUCCESS_MESSAGE); });

    const toast = container.querySelector('.op-toast.-success');

    expect(toast).not.toBeNull();
    expect(toast).toHaveTextContent(SUCCESS_MESSAGE);
    expect(container.querySelector('.op-toast.-error')).toBeNull();
  });

  it.each<[ToastType, string]>([['success', SUCCESS_MESSAGE], ['error', ERROR_MESSAGE]])(
    'shows the %s toast carrying its message through the published show(message, type)',
    (type, message) => {
      const { api, container } = mountToasts();
      const otherType:ToastType = type === 'success' ? 'error' : 'success';

      act(() => { api.show(message, type); });

      const toast = container.querySelector(`.op-toast.-${type}`);

      expect(toast).not.toBeNull();
      expect(toast).toHaveTextContent(message);
      expect(container.querySelector(`.op-toast.-${otherType}`)).toBeNull();
    },
  );

  it('renders an error message inside the alert region of the error toast', () => {
    const { api, container } = mountToasts();

    act(() => { api.showError(ERROR_MESSAGE); });

    const toast = container.querySelector('.op-toast.-error');

    expect(toast).not.toBeNull();
    expect(toast).toHaveTextContent(ERROR_MESSAGE);
    expect(container.querySelector('.op-toast.-success')).toBeNull();

    const content = toast?.querySelector('.op-toast--content');

    expect(content).toHaveAttribute('role', 'alert');
    expect(content).toHaveAttribute('aria-atomic', 'true');
  });

  it('lists the field messages of a refusal and shows none under a success', () => {
    const success = mountToasts();

    act(() => { success.api.showSuccess(SUCCESS_MESSAGE); });

    expect(success.container.querySelector('.op-toast--errors')).toBeNull();
    success.unmount();

    const error = mountToasts();

    act(() => { error.api.showError(ERROR_MESSAGE, FIELD_MESSAGES); });

    expect(error.container.querySelector('ul.op-toast--errors')).not.toBeNull();

    const items = Array.from(error.container.querySelectorAll('.op-toast--errors > li'));

    expect(items).toHaveLength(2);
    expect(items.map((item) => item.textContent)).toEqual(FIELD_MESSAGES);
    expect(items[0]).toHaveTextContent(FIELD_MESSAGES[0]);
    expect(items[1]).toHaveTextContent(FIELD_MESSAGES[1]);
  });

  it('shows the message an API error carries, as the errors module maps it', () => {
    const { api, container } = mountToasts();
    const error = halApiErrorFromResponse(422, { message: 'Start date is invalid' });

    act(() => { api.showApiError(error, ''); });

    expect(container.querySelector('.op-toast.-error')).toHaveTextContent(messageFor(error, ''));
    // A single-error body names its message once and carries no per-field list, so nothing
    // is repeated underneath the headline.
    expect(container.querySelector('.op-toast--errors')).toBeNull();
  });

  it('lists the field messages a validation refusal returns, each distinct one once', () => {
    const { api, container } = mountToasts();
    const error = halApiErrorFromResponse(422, {
      message: ERROR_MESSAGE,
      _embedded: {
        errors: [
          { message: FIELD_MESSAGES[0] },
          { message: FIELD_MESSAGES[1] },
          { message: ERROR_MESSAGE },
        ],
      },
    });

    act(() => { api.showApiError(error); });

    const items = Array.from(container.querySelectorAll('.op-toast--errors > li'));

    expect(items.map((item) => item.textContent)).toEqual(FIELD_MESSAGES);
    expect(container.querySelector('.op-toast.-error')).toHaveTextContent(ERROR_MESSAGE);
  });

  it('dismisses through the close control the specs reach by class and by accessible name', () => {
    const { api, container } = mountToasts();

    act(() => { api.showSuccess(SUCCESS_MESSAGE); });

    const close = container.querySelector<HTMLButtonElement>('.op-toast--close');

    expect(close).not.toBeNull();
    expect(close?.tagName).toBe('BUTTON');
    expect(close).toHaveClass('spot-link');
    expect(close).toHaveClass('op-toast--close');
    // The Rails helpers dismiss either through `.op-toast--close` or through
    // `I18n.t('js.close_popup_title')` as the button's name, so both attributes carry it.
    expect(close).toHaveAttribute('title', CLOSE_LABEL);
    expect(close).toHaveAttribute('aria-label', CLOSE_LABEL);
    expect(tMock).toHaveBeenCalledWith(CLOSE_LABEL_KEY, {});

    fireEvent.click(close!);

    expect(container.querySelector('.op-toast.-success')).toBeNull();
    expect(container.querySelector('.op-toast--wrapper')).toBeNull();
  });

  it('replaces a standing toast of the same type', () => {
    const { api, container } = mountToasts();

    act(() => { api.showSuccess(OTHER_SUCCESS_MESSAGE); });
    act(() => { api.showSuccess(SUCCESS_MESSAGE); });

    const successes = Array.from(container.querySelectorAll('.op-toast.-success'));

    expect(successes).toHaveLength(1);
    expect(successes[0]).toHaveTextContent(SUCCESS_MESSAGE);
    expect(successes[0]).not.toHaveTextContent(OTHER_SUCCESS_MESSAGE);
  });

  it('drops the standing error when the success that resolved it is reported', () => {
    const { api, container } = mountToasts();

    act(() => { api.showError(ERROR_MESSAGE); });
    act(() => { api.showSuccess(SUCCESS_MESSAGE); });

    const toasts = Array.from(container.querySelectorAll('.op-toast'));

    // A resolved failure does not sit under the banner that resolved it, so exactly the newest
    // outcome is on the page.
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toHaveClass('-success');
    expect(toasts[0]).toHaveTextContent(SUCCESS_MESSAGE);
  });

  it('drops the standing success when a later refusal is reported', () => {
    const { api, container } = mountToasts();

    act(() => { api.showSuccess(SUCCESS_MESSAGE); });
    act(() => { api.showError(ERROR_MESSAGE); });

    const toasts = Array.from(container.querySelectorAll('.op-toast'));

    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toHaveClass('-error');
    expect(toasts[0]).toHaveTextContent(ERROR_MESSAGE);
  });

  it('renders a hostile message as literal text without creating markup from it', () => {
    const { api, container, getByText } = mountToasts();

    act(() => { api.showError(HOSTILE_MESSAGE); });

    expect(getByText(HOSTILE_MESSAGE)).toHaveTextContent(HOSTILE_MESSAGE);
    expect(container.textContent).toContain(HOSTILE_MESSAGE);
    expect(container.querySelector('img')).toBeNull();
    expect((window as unknown as Record<string, unknown>)[PWNED_FLAG]).toBeUndefined();
  });

  it('throws when the hook is called outside a provider', () => {
    // React reports the same throw a second time through its own error logging, which is
    // silenced here so the spec output stays readable.
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      // Intentionally empty: the report is not what this spec asserts.
    });

    expect(() => render(createElement(OrphanConsumer))).toThrow(/ToastProvider/);
  });

  it('dismisses a success toast by itself once the auto-hide delay has passed', () => {
    // The fake clock is installed before the provider mounts, so the dismiss the provider schedules
    // while the toast is raised lands in it and fires on the advance below.
    vi.useFakeTimers();

    const { api, container } = mountToasts();

    act(() => { api.showSuccess(SUCCESS_MESSAGE); });

    act(() => { vi.advanceTimersByTime(AUTO_DISMISS_MS - 1); });

    // The banner stands for the whole delay: it is read, not flashed away under the user.
    expect(container.querySelector('.op-toast.-success')).toHaveTextContent(SUCCESS_MESSAGE);

    act(() => { vi.advanceTimersByTime(1); });

    expect(container.querySelector('.op-toast.-success')).toBeNull();
    expect(container.querySelector('.op-toast--wrapper')).toBeNull();
  });

  it('leaves a notice standing past the auto-hide delay', () => {
    vi.useFakeTimers();

    const { api, container } = mountToasts();

    act(() => { api.showNotice(NOTICE_MESSAGE); });

    act(() => { vi.advanceTimersByTime(AUTO_DISMISS_MS * 4); });

    // Only a success is transient: a notice reports a condition the user still has to read, exactly
    // as the Angular toaster keeps every type but success until it is closed.
    expect(container.querySelector('.op-toast.-info')).toHaveTextContent(NOTICE_MESSAGE);
  });

  it('clears the pending auto-dismiss when the user closes the toast', () => {
    vi.useFakeTimers();
    consoleErrorSpy = vi.spyOn(console, 'error');

    const { api, container } = mountToasts();
    const pendingOnMount = vi.getTimerCount();

    act(() => { api.showSuccess(SUCCESS_MESSAGE); });

    expect(vi.getTimerCount()).toBe(pendingOnMount + 1);

    fireEvent.click(container.querySelector<HTMLButtonElement>('.op-toast--close')!);

    // The close control ends the toast, and the timer that would have ended it too goes with it, so
    // nothing is left to fire into the provider afterwards.
    expect(vi.getTimerCount()).toBe(pendingOnMount);

    act(() => { vi.advanceTimersByTime(AUTO_DISMISS_MS * 2); });

    expect(container.querySelector('.op-toast')).toBeNull();
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it('leaves no pending auto-dismiss behind when the provider unmounts', () => {
    vi.useFakeTimers();
    consoleErrorSpy = vi.spyOn(console, 'error');

    const { api, unmount } = mountToasts();
    const pendingOnMount = vi.getTimerCount();

    act(() => { api.showSuccess(SUCCESS_MESSAGE); });

    expect(vi.getTimerCount()).toBe(pendingOnMount + 1);

    unmount();

    // The mount releases the timer it scheduled, so a view that disconnects while a success is
    // standing leaves no timer to fire into the unmounted tree.
    expect(vi.getTimerCount()).toBe(pendingOnMount);

    act(() => { vi.advanceTimersByTime(AUTO_DISMISS_MS * 2); });

    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it('renders a notice in the info toast the Angular toaster renders for one', () => {
    const { api, container } = mountToasts();

    act(() => { api.showNotice(NOTICE_MESSAGE); });

    const toast = container.querySelector('.op-toast.-info');

    expect(toast).not.toBeNull();
    expect(toast).toHaveTextContent(NOTICE_MESSAGE);
    // A notice is not a failure: it carries neither the error modifier nor a field-message list.
    expect(container.querySelector('.op-toast.-error')).toBeNull();
    expect(container.querySelector('.op-toast--errors')).toBeNull();

    // The alert region is the one every toast type carries, which is what announces the message.
    const content = toast?.querySelector('.op-toast--content');

    expect(content).toHaveAttribute('role', 'alert');
    expect(content).toHaveAttribute('aria-atomic', 'true');
  });

  it('keeps a notice and an error standing together, one toast of each type', () => {
    const { api, container } = mountToasts();

    act(() => { api.showNotice(NOTICE_MESSAGE); });
    act(() => { api.showError(ERROR_MESSAGE); });

    expect(container.querySelectorAll('.op-toast.-info')).toHaveLength(1);
    expect(container.querySelectorAll('.op-toast.-error')).toHaveLength(1);
    expect(container.querySelector('.op-toast.-info')).toHaveTextContent(NOTICE_MESSAGE);
  });

  it('stacks a notice beside the standing one, the newest first', () => {
    const { api, container } = mountToasts();

    act(() => { api.showNotice(OTHER_NOTICE_MESSAGE); });
    act(() => { api.showNotice(NOTICE_MESSAGE); });

    const notices = Array.from(container.querySelectorAll('.op-toast.-info'));

    // A notice is not an outcome that supersedes the last one, so the Angular toaster keeps both
    // and the newest reads first, where the user's eye arrives.
    expect(notices).toHaveLength(2);
    expect(notices[0]).toHaveTextContent(NOTICE_MESSAGE);
    expect(notices[1]).toHaveTextContent(OTHER_NOTICE_MESSAGE);
  });
});
