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

import { render } from '@testing-library/react';
import {
  createElement, useEffect, useState,
} from 'react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { ErrorBoundary } from './ErrorBoundary';
import type { ErrorBoundaryProps } from './ErrorBoundary';
import type { MockInstance } from 'vitest';
import type { ReactNode } from 'react';

// `.ts`, not `.tsx`: `tsconfig.spec.json` includes `src/**/*.spec.ts` only, so a `.tsx` spec would
// fall outside the program `typecheck:spec` compiles. This spec builds its elements with
// `createElement` rather than JSX, so the `.ts` form costs it nothing.

/**
 * The fixed first argument `ErrorBoundary#componentDidCatch` passes to
 * `console.error`. React 19 reports a caught render error by itself as well, so
 * counting only the entries carrying this label isolates the boundary's own log
 * from React's report of the same exception.
 */
const BOUNDARY_LOG_LABEL = 'React planning view failed to render';

const CHILD_TEXT = 'child content';
const HANDLED_FAILURE_TEXT = 'The query could not be loaded.';
const HOSTILE_MESSAGE = '<img src=x onerror="window.pwned = true">';

/**
 * The existing key the default fallback shows in place of the exception's own message. The locale is
 * stubbed to echo the key it is handed, so what is asserted here is the key the boundary read rather than
 * a sentence a locale file happens to hold.
 */
const INTERNAL_ERROR_KEY = 'js.error.internal';

type BoundaryOptions = Omit<ErrorBoundaryProps, 'children'>;

interface ChildViewProps {
  shouldThrow?:boolean;
  message?:string;
}

const ChildView = ({ shouldThrow = false, message = 'boom' }:ChildViewProps) => {
  if (shouldThrow) {
    throw new Error(message);
  }

  return createElement('span', null, CHILD_TEXT);
};

/**
 * Stands in for a view that requests data, has the request rejected and reports
 * the failure itself. Nothing is rethrown, which is exactly what the boundary
 * must leave alone: a rejected request belongs to the view's toast and empty
 * states, so it never reaches the fallback.
 */
const SelfHandlingView = () => {
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    void Promise.reject(new Error('request failed')).catch(() => {
      if (!cancelled) {
        setFailure(HANDLED_FAILURE_TEXT);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  if (failure !== null) {
    return createElement('p', { role: 'status' }, failure);
  }

  return createElement('span', null, 'loading');
};

function mountBoundary(children:ReactNode, options:BoundaryOptions = {}) {
  return render(createElement(ErrorBoundary, { ...options, children }));
}

describe('ErrorBoundary', () => {
  let consoleErrorSpy:MockInstance<typeof console.error>;

  const boundaryLogCalls = () => consoleErrorSpy.mock.calls
    .filter(([first]) => first === BOUNDARY_LOG_LABEL);

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      // React 19 reports a caught render error through the root's default
      // `onCaughtError` as well. Silencing keeps the spec output readable; the
      // assertions below count only the entries the boundary itself writes.
    });
    // The boundary reads its message through the i18n seam, whose `t` is the page's: echoing the key is what
    // makes a case prove the key was read rather than which words the locale happens to hold for it.
    vi.stubGlobal('I18n', { locale: 'en', t: (key:string) => key });
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  it('renders its children while nothing throws', () => {
    const { container, getByText } = mountBoundary(createElement(ChildView));

    expect(getByText(CHILD_TEXT)).toBeInTheDocument();
    expect(container.querySelector('.op-planning-error')).toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(boundaryLogCalls()).toHaveLength(0);
  });

  it('replaces the view with the default fallback and logs once when a child throws during render', () => {
    const { container, queryByText } = mountBoundary(
      createElement(ChildView, { shouldThrow: true, message: 'render failed' }),
    );

    const fallback = container.querySelector('[role="alert"]');

    expect(fallback).toHaveClass('op-planning-error');
    // The reader is given the locale's plain sentence; the exception's own message carries the engine's
    // wording and the build's identifiers, and belongs in the boundary's log alone.
    expect(fallback).toHaveTextContent(INTERNAL_ERROR_KEY);
    expect(fallback).not.toHaveTextContent('render failed');
    expect(queryByText(CHILD_TEXT)).toBeNull();

    const boundaryLogs = boundaryLogCalls();

    expect(boundaryLogs).toHaveLength(1);
    expect(boundaryLogs[0][1]).toBeInstanceOf(Error);
    expect(boundaryLogs[0][1]).toHaveProperty('message', 'render failed');
  });

  it('renders a supplied fallback verbatim instead of the default one', () => {
    const { container } = mountBoundary(
      createElement(ChildView, { shouldThrow: true }),
      { fallback: createElement('p', { className: 'custom-fallback' }, 'Custom fallback') },
    );

    const fallback = container.querySelector('p.custom-fallback');

    expect(fallback).toHaveTextContent('Custom fallback');
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container).not.toHaveTextContent(CHILD_TEXT);
  });

  it('shows the plain message rather than the markup the caught message carries', () => {
    const { container } = mountBoundary(
      createElement(ChildView, { shouldThrow: true, message: '<b>bold</b>' }),
    );

    expect(container.querySelector('.op-planning-error')).toHaveTextContent(INTERNAL_ERROR_KEY);
    expect(container).not.toHaveTextContent('<b>bold</b>');
    expect(container.querySelector('b')).toBeNull();
  });

  it('does not blank a view that handled its own rejected request', async () => {
    const { container, findByRole } = mountBoundary(createElement(SelfHandlingView));

    const failureMessage = await findByRole('status');

    expect(failureMessage).toHaveTextContent(HANDLED_FAILURE_TEXT);
    expect(container.querySelector('.op-planning-error')).toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(boundaryLogCalls()).toHaveLength(0);
  });

  it('renders the plain message rather than a hostile one, creating no markup from it', () => {
    const { container, getByText } = mountBoundary(
      createElement(ChildView, { shouldThrow: true, message: HOSTILE_MESSAGE }),
    );

    expect(getByText(INTERNAL_ERROR_KEY)).toHaveTextContent(INTERNAL_ERROR_KEY);
    expect(container).not.toHaveTextContent(HOSTILE_MESSAGE);
    expect(container.querySelector('img')).toBeNull();
    expect((window as unknown as Record<string, unknown>).pwned).toBeUndefined();
  });

  it('renders a healthy child normally in a mount that follows a caught error', () => {
    const failing = mountBoundary(createElement(ChildView, { shouldThrow: true }));

    expect(failing.container.querySelector('.op-planning-error')).not.toBeNull();

    failing.unmount();

    const healthy = mountBoundary(createElement(ChildView));

    expect(healthy.getByText(CHILD_TEXT)).toBeInTheDocument();
    expect(healthy.container.querySelector('.op-planning-error')).toBeNull();
    expect(boundaryLogCalls()).toHaveLength(1);
  });

  /**
   * A component can throw any value, `null` included, and the boundary must contain every one of them. The
   * object case carries a `message` property without being an `Error`, which the fallback would have shown
   * had it still been reading the thrown value rather than the locale's own sentence.
   */
  it.each<[string, unknown]>([
    ['a thrown string', 'boom'],
    ['a thrown null', null],
    ['a thrown undefined', undefined],
    ['a thrown number', 42],
    ['a thrown plain object with a message property', { message: 'not an error' }],
  ])('contains %s and shows the plain message', (_thrownKind, thrownValue) => {
    const ThrowingView = ():ReactNode => {
      throw thrownValue;
    };

    const { container, queryByText } = mountBoundary(createElement(ThrowingView));

    const fallback = container.querySelector('[role="alert"]');

    expect(fallback).toHaveClass('op-planning-error');
    expect(fallback?.textContent).toBe(INTERNAL_ERROR_KEY);
    expect(queryByText(CHILD_TEXT)).toBeNull();

    const boundaryLogs = boundaryLogCalls();

    expect(boundaryLogs).toHaveLength(1);
    expect(boundaryLogs[0][1]).toBe(thrownValue);
  });

  /**
   * The boundary is the page's last line of defence, so its own fallback cannot depend on the locale having
   * been initialised: a page whose `window.I18n` is missing, or whose `t` is not a function or throws, is
   * shown an empty message rather than a second exception raised from inside the fallback.
   */
  it.each<[string, () => void]>([
    ['the page carries no window.I18n at all', () => vi.stubGlobal('I18n', undefined)],
    ['window.I18n carries no t at all', () => vi.stubGlobal('I18n', { locale: 'en' })],
    ['window.I18n carries a t that is not a function', () => vi.stubGlobal('I18n', { locale: 'en', t: 'no function' })],
    ['window.I18n carries a t that throws', () => vi.stubGlobal('I18n', {
      locale: 'en',
      t: () => {
        throw new Error('no locale loaded');
      },
    })],
  ])('shows an empty message rather than throwing when %s', (_name, breakI18n) => {
    breakI18n();

    const { container } = mountBoundary(createElement(ChildView, { shouldThrow: true }));

    const fallback = container.querySelector('[role="alert"]');

    expect(fallback).toHaveClass('op-planning-error');
    expect(fallback?.textContent).toBe('');
    expect(boundaryLogCalls()).toHaveLength(1);
  });

  /**
   * The boundary holds the error it caught for the life of the mount unless it is told the view is drawn
   * from something else, which is what `resetKey` says: a payload written after a failed render is a new
   * input, and the view it builds deserves its own render.
   */
  it('clears the error it latched and renders the view again when its resetKey changes', () => {
    const { container, getByText, rerender } = mountBoundary(
      createElement(ChildView, { shouldThrow: true }),
      { resetKey: 'first payload' },
    );

    expect(container.querySelector('.op-planning-error')).not.toBeNull();
    expect(boundaryLogCalls()).toHaveLength(1);

    rerender(createElement(
      ErrorBoundary,
      { resetKey: 'second payload', children: createElement(ChildView) },
    ));

    expect(getByText(CHILD_TEXT)).toBeInTheDocument();
    expect(container.querySelector('.op-planning-error')).toBeNull();
    // The view that replaced the failed one threw nothing, so there is nothing more to report.
    expect(boundaryLogCalls()).toHaveLength(1);
  });

  it('reports the exception again when the view drawn for the new resetKey throws as well', () => {
    const { container, rerender } = mountBoundary(
      createElement(ChildView, { shouldThrow: true, message: 'first payload' }),
      { resetKey: 'first payload' },
    );

    rerender(createElement(
      ErrorBoundary,
      {
        resetKey: 'second payload',
        children: createElement(ChildView, { shouldThrow: true, message: 'second payload' }),
      },
    ));

    expect(container.querySelector('[role="alert"]')).toHaveTextContent(INTERNAL_ERROR_KEY);

    const boundaryLogs = boundaryLogCalls();

    // One entry per exception: a view that throws again is a new failure rather than the one already told.
    expect(boundaryLogs).toHaveLength(2);
    expect(boundaryLogs[1][1]).toHaveProperty('message', 'second payload');
  });

  /**
   * Without a key the boundary behaves as it always has: one latch for the life of the mount, and no render
   * of the children it replaced. A key that is handed over unchanged says the same thing about the input.
   */
  it.each<[string, BoundaryOptions, BoundaryOptions]>([
    ['the boundary is given no resetKey at all', {}, {}],
    ['the resetKey it is given does not change', { resetKey: 'same payload' }, { resetKey: 'same payload' }],
  ])('keeps the error it latched when %s', (_name, firstMount, secondMount) => {
    const { container, rerender } = mountBoundary(createElement(ChildView, { shouldThrow: true }), firstMount);

    rerender(createElement(ErrorBoundary, { ...secondMount, children: createElement(ChildView) }));

    expect(container.querySelector('[role="alert"]')).toHaveClass('op-planning-error');
    expect(container).not.toHaveTextContent(CHILD_TEXT);
    expect(boundaryLogCalls()).toHaveLength(1);
  });
});
