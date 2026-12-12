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

import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { translate } from '../i18n/useI18n';

// The existing key the reader is given in place of a view that could not render. The engine's own words
// belong in the log beside it, where they name the exception for whoever reads the console.
const INTERNAL_ERROR_KEY = 'js.error.internal';

export interface ErrorBoundaryProps {
  children:ReactNode;

  /** Rendered verbatim in place of `children` once an exception has been caught. */
  fallback?:ReactNode;

  /**
   * Tells the boundary that the view it wraps is now drawn from another input, e.g. the payload of an
   * element whose attribute changed. A latched error is cleared when this value changes, so the view is
   * given a render of the new input rather than the fallback for the life of the mount. Absent, the
   * boundary holds the error it caught, which is what keeps it from re-rendering an exception on its own.
   */
  resetKey?:unknown;
}

interface ErrorBoundaryState {
  // The state records that something was thrown, not what: the fallback speaks the locale's sentence and
  // the thrown value is named once, in the boundary's own log entry.
  hasError:boolean;
  resetKey:unknown;
}

/**
 * The plain sentence the fallback shows instead of the exception's own message, which carries the engine's
 * wording and its minified identifiers. The read is guarded on both sides because the boundary is the last
 * line of defence: a page whose `window.I18n` has not been initialised, or whose `t` is not the function
 * this seam calls, gets an empty message rather than a fallback that throws as well.
 */
function internalErrorMessage():string {
  const i18n = window.I18n as { t?:unknown }|undefined;

  if (typeof i18n?.t !== 'function') {
    return '';
  }

  try {
    const translated:unknown = translate(INTERNAL_ERROR_KEY);

    return typeof translated === 'string' ? translated.trim() : '';
  } catch {
    return '';
  }
}

/**
 * Contains a render-time exception to the view it happened in, so the server-rendered page around it keeps
 * its header, toolbar and split view. A rejected request is not its concern: the view's own toast and empty
 * states report it, so a network failure never blanks the view.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state:ErrorBoundaryState = { hasError: false, resetKey: undefined };

  static getDerivedStateFromError():Partial<ErrorBoundaryState> {
    // A component can throw `null`, so `hasError` records that something was thrown: the value alone
    // cannot tell a thrown `null` from nothing having been thrown.
    return { hasError: true };
  }

  static getDerivedStateFromProps(
    props:ErrorBoundaryProps,
    state:ErrorBoundaryState,
  ):Partial<ErrorBoundaryState>|null {
    // `Object.is` treats an absent key and an `undefined` one as the same, so a boundary given no
    // `resetKey` never clears itself.
    if (Object.is(props.resetKey, state.resetKey)) {
      return null;
    }

    return { hasError: false, resetKey: props.resetKey };
  }

  componentDidCatch(error:Error, _errorInfo:ErrorInfo):void {
    // The fixed label tells this entry apart from React's own report of the same exception, which a root
    // without an `onCaughtError` writes as well. `errorInfo` stays unused, so no payload or component
    // stack reaches the log.
    console.error('React planning view failed to render', error);
  }

  render():ReactNode {
    const { hasError } = this.state;

    if (hasError) {
      return this.props.fallback ?? this.renderDefaultFallback();
    }

    return this.props.children;
  }

  private renderDefaultFallback():ReactNode {
    const message = internalErrorMessage();

    return (
      <div className={'op-planning-error'} role="alert">
        {message || null}
      </div>
    );
  }
}
