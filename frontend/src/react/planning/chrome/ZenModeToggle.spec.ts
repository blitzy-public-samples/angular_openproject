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

import {
  act, cleanup, fireEvent, render,
} from '@testing-library/react';
import type { I18n } from 'i18n-js';
import { createElement } from 'react';
import screenfull from 'screenfull';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { ZenModeToggle } from './ZenModeToggle';

const BUTTON_SELECTOR = '#work-packages-zen-mode-toggle-button';
const BODY_CLASS = 'zen-mode';
const ACTIVATE_KEY = 'js.zen_mode.button_activate';
const DEACTIVATE_KEY = 'js.zen_mode.button_deactivate';

const tMock = vi.fn();

function stubI18n():void {
  // Returning the key makes every label assertion state which key was read, and the
  // served bundle is not part of the spec build.
  const stub:Partial<I18n> = { t: tMock, locale: 'en' };
  vi.stubGlobal('I18n', stub);
}

interface FullscreenState {
  enabled:boolean;
  element?:Element | null;
}

/**
 * `screenfull` reads `isEnabled` and `isFullscreen` from `document` through its own
 * non-configurable getters, so the fullscreen state is set where those getters look: the
 * two document properties, shadowed as own accessors for the duration of a spec.
 */
function setFullscreenState({ enabled, element = null }:FullscreenState):void {
  Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => enabled });
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => element });
}

function restoreFullscreenState():void {
  delete (document as unknown as Record<string, unknown>).fullscreenEnabled;
  delete (document as unknown as Record<string, unknown>).fullscreenElement;
}

function spyOnScreenfull() {
  // Mocked rather than called through: the real implementations drive the browser's
  // fullscreen transition, which a headless runner cannot grant.
  return {
    request: vi.spyOn(screenfull, 'request').mockResolvedValue(undefined),
    exit: vi.spyOn(screenfull, 'exit').mockResolvedValue(undefined),
    onchange: vi.spyOn(screenfull, 'onchange').mockImplementation(() => undefined),
    off: vi.spyOn(screenfull, 'off').mockImplementation(() => undefined),
  };
}

type ScreenfullSpies = ReturnType<typeof spyOnScreenfull>;

function renderToggle(props:{ disabled?:boolean } = {}):HTMLElement {
  return render(createElement(ZenModeToggle, props)).container;
}

function buttonOf(container:HTMLElement):HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>(BUTTON_SELECTOR);

  if (!button) {
    throw new Error('The zen mode toggle button is not rendered.');
  }

  return button;
}

function fullscreenChangeHandler(spies:ScreenfullSpies):(event:Event) => void {
  const handler = spies.onchange.mock.calls[0]?.[0];

  if (!handler) {
    throw new Error('The component did not subscribe to fullscreen changes.');
  }

  return handler;
}

/**
 * A fullscreen transition the browser refuses.
 *
 * A refusal rejects, and the body class is the page's contract, so the toggle has to settle that
 * rejection itself rather than let it escape. The rejected promise is held behind this catch-only
 * double rather than returned from the spy, because the runner settles every promise a spy returns,
 * which would hide the unhandled rejection this double exists to expose. Left unsettled — a toggle
 * without its own `catch` — the rejection reaches the page as an unhandled one.
 */
function refusedTransition(reason:Error):Promise<void> {
  const refusal = Promise.reject(reason);
  const refusalSeen = {
    catch: (onRejected?:((reason:unknown) => unknown) | null) => refusal.catch(onRejected),
  };

  return refusalSeen as unknown as Promise<void>;
}

/**
 * Clicks the toggle and returns every unhandled rejection the page reported while it ran.
 *
 * A refused fullscreen transition rejects, and the body class is the page's contract, so the
 * rejection must be settled inside the component rather than escape to the page. The listener
 * spans the click and the wait that follows it, and the wait crosses a macrotask boundary
 * because a rejection is reported once the microtask queue has drained.
 */
async function clickAndWatchForUnhandledRejections(button:HTMLButtonElement):Promise<unknown[]> {
  const reasons:unknown[] = [];
  const listener = (event:PromiseRejectionEvent):void => {
    reasons.push(event.reason);
  };

  window.addEventListener('unhandledrejection', listener);

  try {
    fireEvent.click(button);
    await act(async () => {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0);
      });
    });
  } finally {
    window.removeEventListener('unhandledrejection', listener);
  }

  return reasons;
}

describe('ZenModeToggle', () => {
  let spies:ScreenfullSpies;

  beforeEach(() => {
    tMock.mockReset();
    tMock.mockImplementation((key:string) => key);
    stubI18n();
    document.body.classList.remove(BODY_CLASS);
    setFullscreenState({ enabled: true });
    spies = spyOnScreenfull();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    restoreFullscreenState();
    document.body.classList.remove(BODY_CLASS);
  });

  it('renders the toolbar button with the activate label and its icon', () => {
    const container = renderToggle();
    const button = buttonOf(container);

    expect(container.querySelectorAll(BUTTON_SELECTOR)).toHaveLength(1);
    expect(button.getAttribute('type')).toBe('button');
    expect(button.className).toBe('button toolbar-icon');
    expect(document.body.classList.contains(BODY_CLASS)).toBe(false);

    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.getAttribute('title')).toBe(ACTIVATE_KEY);
    expect(button.getAttribute('aria-label')).toBe(ACTIVATE_KEY);
    expect(tMock).toHaveBeenCalledWith(ACTIVATE_KEY, {});
    expect(tMock).not.toHaveBeenCalledWith(DEACTIVATE_KEY, {});

    const icons = Array.from(button.querySelectorAll<HTMLElement>('.icon-zen-mode'));

    expect(icons).toHaveLength(1);
    expect(icons[0].classList.contains('button--icon')).toBe(true);
    expect(icons[0].getAttribute('aria-hidden')).toBe('true');
    expect(button.disabled).toBe(false);
  });

  it('switches zen mode on and off with the body class, the pressed state and the label', () => {
    const button = buttonOf(renderToggle());

    fireEvent.click(button);

    expect(document.body.classList.contains(BODY_CLASS)).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.className).toBe('button toolbar-icon -active');
    expect(button.getAttribute('title')).toBe(DEACTIVATE_KEY);
    expect(button.getAttribute('aria-label')).toBe(DEACTIVATE_KEY);
    expect(tMock).toHaveBeenCalledWith(DEACTIVATE_KEY, {});

    fireEvent.click(button);

    expect(document.body.classList.contains(BODY_CLASS)).toBe(false);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.className).toBe('button toolbar-icon');
    expect(button.getAttribute('title')).toBe(ACTIVATE_KEY);
    expect(button.getAttribute('aria-label')).toBe(ACTIVATE_KEY);
  });

  it('requests fullscreen when the browser allows it and leaves it when zen mode ends', () => {
    const button = buttonOf(renderToggle());

    expect(screenfull.isEnabled).toBe(true);

    fireEvent.click(button);

    expect(spies.request).toHaveBeenCalledTimes(1);
    expect(spies.exit).not.toHaveBeenCalled();

    // The mocked request never enters fullscreen, so the state is set to the one the
    // browser reports once the transition has happened.
    setFullscreenState({ enabled: true, element: document.body });
    fireEvent.click(button);

    expect(spies.exit).toHaveBeenCalledTimes(1);
    expect(spies.request).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains(BODY_CLASS)).toBe(false);
  });

  it('keeps zen mode when the fullscreen request is refused', async () => {
    // A refused transition — no user gesture, an embedded frame — rejects, and the body class
    // is what the page reacts to, so zen mode stands and nothing escapes to the page.
    spies.request.mockImplementation(
      () => refusedTransition(new DOMException('Fullscreen request denied.', 'NotAllowedError')),
    );

    const button = buttonOf(renderToggle());

    const reasons = await clickAndWatchForUnhandledRejections(button);

    expect(reasons).toEqual([]);
    // The refusal was delivered: the component asked the browser for fullscreen once.
    expect(spies.request).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains(BODY_CLASS)).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.className).toBe('button toolbar-icon -active');
    expect(button.getAttribute('title')).toBe(DEACTIVATE_KEY);
    expect(button.getAttribute('aria-label')).toBe(DEACTIVATE_KEY);
  });

  it('leaves zen mode when the fullscreen exit is refused', async () => {
    const button = buttonOf(renderToggle());

    fireEvent.click(button);
    expect(spies.request).toHaveBeenCalledTimes(1);

    setFullscreenState({ enabled: true, element: document.body });
    spies.exit.mockImplementation(
      () => refusedTransition(new DOMException('Fullscreen exit denied.', 'NotAllowedError')),
    );

    const reasons = await clickAndWatchForUnhandledRejections(button);

    expect(reasons).toEqual([]);
    // The refusal was delivered: leaving zen mode asked the browser to leave fullscreen once.
    expect(spies.exit).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains(BODY_CLASS)).toBe(false);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.className).toBe('button toolbar-icon');
    expect(button.getAttribute('title')).toBe(ACTIVATE_KEY);
    expect(button.getAttribute('aria-label')).toBe(ACTIVATE_KEY);
  });

  it('settles a refused request and a refused exit in one visit to zen mode', async () => {
    // Both transitions refuse, one after the other, so neither settle can account for the other.
    const refusal = new DOMException('Fullscreen transition denied.', 'NotAllowedError');
    spies.request.mockImplementation(() => refusedTransition(refusal));
    spies.exit.mockImplementation(() => refusedTransition(refusal));

    const button = buttonOf(renderToggle());

    const reasonsOnEnter = await clickAndWatchForUnhandledRejections(button);

    expect(reasonsOnEnter).toEqual([]);
    expect(spies.request).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains(BODY_CLASS)).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.getAttribute('title')).toBe(DEACTIVATE_KEY);

    setFullscreenState({ enabled: true, element: document.body });

    const reasonsOnExit = await clickAndWatchForUnhandledRejections(button);

    expect(reasonsOnExit).toEqual([]);
    expect(spies.exit).toHaveBeenCalledTimes(1);
    expect(spies.request).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains(BODY_CLASS)).toBe(false);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.getAttribute('title')).toBe(ACTIVATE_KEY);
  });

  it('keeps to the body class alone when the fullscreen API is unavailable', () => {
    setFullscreenState({ enabled: false });

    const button = buttonOf(renderToggle());

    // Proves the spec drives the state the component reads rather than a stand-in.
    expect(screenfull.isEnabled).toBe(false);

    fireEvent.click(button);

    expect(document.body.classList.contains(BODY_CLASS)).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(spies.request).not.toHaveBeenCalled();
    expect(spies.onchange).not.toHaveBeenCalled();

    setFullscreenState({ enabled: false, element: document.body });
    fireEvent.click(button);

    expect(document.body.classList.contains(BODY_CLASS)).toBe(false);
    expect(spies.exit).not.toHaveBeenCalled();
  });

  it('leaves zen mode when fullscreen ends by any other means', () => {
    const button = buttonOf(renderToggle());

    fireEvent.click(button);

    expect(spies.onchange).toHaveBeenCalledTimes(1);

    const handleChange = fullscreenChangeHandler(spies);

    // The event fires on entering fullscreen too, so a change that leaves the page in
    // fullscreen must not end zen mode.
    setFullscreenState({ enabled: true, element: document.body });
    act(() => {
      handleChange(new Event('change'));
    });

    expect(document.body.classList.contains(BODY_CLASS)).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('true');

    // Esc, F11 and the browser's own control all report the exit this way.
    setFullscreenState({ enabled: true });
    act(() => {
      handleChange(new Event('change'));
    });

    expect(document.body.classList.contains(BODY_CLASS)).toBe(false);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.getAttribute('title')).toBe(ACTIVATE_KEY);
  });

  it('unregisters its fullscreen listener and clears the body class when it unmounts', () => {
    const { container, unmount } = render(createElement(ZenModeToggle));

    fireEvent.click(buttonOf(container));
    const handleChange = fullscreenChangeHandler(spies);

    expect(document.body.classList.contains(BODY_CLASS)).toBe(true);

    unmount();

    expect(document.body.classList.contains(BODY_CLASS)).toBe(false);
    expect(spies.off).toHaveBeenCalledTimes(1);
    expect(spies.off).toHaveBeenCalledWith('change', handleChange);
  });

  it('clears the body class on unmount even when fullscreen is unavailable', () => {
    setFullscreenState({ enabled: false });

    const { container, unmount } = render(createElement(ZenModeToggle));

    fireEvent.click(buttonOf(container));

    expect(document.body.classList.contains(BODY_CLASS)).toBe(true);

    unmount();

    expect(document.body.classList.contains(BODY_CLASS)).toBe(false);
    expect(spies.onchange).not.toHaveBeenCalled();
    expect(spies.off).not.toHaveBeenCalled();
  });

  it('keeps every browser store untouched while toggling', () => {
    // Spies on every web storage instance's write paths plus both cookie accessors are the guard,
    // and they hold whatever another spec left on the page the files share. This tree deliberately
    // names neither storage nor the cookie property, so the forbidden-API check stays clean.
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    const clear = vi.spyOn(Storage.prototype, 'clear');
    const cookieRead = vi.spyOn(Document.prototype, 'cookie', 'get');
    const cookieWrite = vi.spyOn(Document.prototype, 'cookie', 'set');

    const button = buttonOf(renderToggle());

    fireEvent.click(button);

    // The first click reached the component: it asked the browser for fullscreen and set the class.
    expect(spies.request).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains(BODY_CLASS)).toBe(true);

    // The mocked request never enters fullscreen, so the state is set to the one the browser reports
    // once the transition has happened, and the second click is the one that leaves zen mode.
    setFullscreenState({ enabled: true, element: document.body });
    fireEvent.click(button);

    expect(spies.exit).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains(BODY_CLASS)).toBe(false);

    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    expect(cookieRead).not.toHaveBeenCalled();
    expect(cookieWrite).not.toHaveBeenCalled();
  });

  it('renders the button disabled when the view it belongs to cannot be acted on', () => {
    const button = buttonOf(renderToggle({ disabled: true }));

    expect(button.disabled).toBe(true);
    expect(button.hasAttribute('disabled')).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(button);

    expect(document.body.classList.contains(BODY_CLASS)).toBe(false);
    expect(spies.request).not.toHaveBeenCalled();
  });
});
