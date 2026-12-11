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
const RAW_THROWN_TEXT = 'render failed';

/**
 * The key the default fallback reads, and whatever the translator answers it. The assertions compare
 * against the stub's answer rather than against a translation, which no spec asserts.
 */
const ERROR_MESSAGE_KEY = 'js.error.internal';
const TRANSLATED_MESSAGE = 'translated-placeholder';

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

  const translateMock = vi.fn();

  const boundaryLogCalls = () => consoleErrorSpy.mock.calls
    .filter(([first]) => first === BOUNDARY_LOG_LABEL);

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      // React 19 reports a caught render error through the root's default
      // `onCaughtError` as well. Silencing keeps the spec output readable; the
      // assertions below count only the entries the boundary itself writes.
    });

    // The fallback reads its message through the global translator, as every
    // view does, so the expected text comes from the stub rather than from a
    // translation this spec would have to spell out.
    translateMock.mockReset();
    translateMock.mockReturnValue(TRANSLATED_MESSAGE);
    vi.stubGlobal('I18n', { t: translateMock, locale: 'en' });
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

  it('replaces the view with the plain default fallback and logs once when a child throws during render', () => {
    const { container, queryByText } = mountBoundary(
      createElement(ChildView, { shouldThrow: true, message: RAW_THROWN_TEXT }),
    );

    const fallback = container.querySelector('[role="alert"]');

    expect(fallback).toHaveClass('op-planning-error');
    expect(fallback).toHaveTextContent(TRANSLATED_MESSAGE);
    expect(translateMock).toHaveBeenCalledWith(ERROR_MESSAGE_KEY, {});
    // The exception's own text is for the log: the user is shown a plain message.
    expect(container).not.toHaveTextContent(RAW_THROWN_TEXT);
    expect(queryByText(CHILD_TEXT)).toBeNull();

    const boundaryLogs = boundaryLogCalls();

    expect(boundaryLogs).toHaveLength(1);
    expect(boundaryLogs[0][1]).toBeInstanceOf(Error);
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

  it('keeps a thrown markup message out of the view instead of rendering it as text', () => {
    const { container } = mountBoundary(
      createElement(ChildView, { shouldThrow: true, message: '<b>bold</b>' }),
    );

    expect(container.querySelector('.op-planning-error')).toHaveTextContent(TRANSLATED_MESSAGE);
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

  it('never shows a hostile thrown message, so it can create no markup', () => {
    const { container, queryByText } = mountBoundary(
      createElement(ChildView, { shouldThrow: true, message: HOSTILE_MESSAGE }),
    );

    expect(container.querySelector('.op-planning-error')).toHaveTextContent(TRANSLATED_MESSAGE);
    expect(queryByText(HOSTILE_MESSAGE)).toBeNull();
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
   * A component can throw any value, `null` included, and the boundary must
   * contain every one of them. The thrown value is logged once and never read
   * for the message, so each of these renders the same plain one.
   */
  it.each<[string, unknown]>([
    ['a thrown string', 'boom'],
    ['a thrown null', null],
    ['a thrown undefined', undefined],
    ['a thrown number', 42],
    ['a thrown plain object with a message property', { message: 'not an error' }],
  ])('contains %s and renders the plain default fallback', (_thrownKind, thrownValue) => {
    const ThrowingView = ():ReactNode => {
      throw thrownValue;
    };

    const { container, queryByText } = mountBoundary(createElement(ThrowingView));

    const fallback = container.querySelector('[role="alert"]');

    expect(fallback).toHaveClass('op-planning-error');
    expect(fallback).toHaveTextContent(TRANSLATED_MESSAGE);
    expect(queryByText(CHILD_TEXT)).toBeNull();

    const boundaryLogs = boundaryLogCalls();

    expect(boundaryLogs).toHaveLength(1);
    expect(boundaryLogs[0][1]).toBe(thrownValue);
  });
});
