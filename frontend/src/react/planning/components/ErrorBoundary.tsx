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

export interface ErrorBoundaryProps {
  children:ReactNode;

  /**
   * Rendered verbatim in place of `children` once an exception has been caught.
   */
  fallback?:ReactNode;
}

interface ErrorBoundaryState {
  error:unknown;
  hasError:boolean;
}

/**
 * Contains a render-time exception to the view it happened in, so the surrounding
 * server-rendered page keeps its header, toolbar and split view.
 *
 * A rejected request is not its concern: failures of the API are reported by the
 * view's toast and empty states, so a network problem never blanks the view.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state:ErrorBoundaryState = { error: null, hasError: false };

  static getDerivedStateFromError(error:Error):ErrorBoundaryState {
    // A component can throw any value, `null` included, so the state records
    // that something was thrown beside the value itself: the value alone cannot
    // tell a thrown `null` from nothing having been thrown at all.
    return { error, hasError: true };
  }

  componentDidCatch(error:Error, _errorInfo:ErrorInfo):void {
    // The one entry a caught exception produces: the host creates the element's React root with an
    // `onCaughtError` that writes nothing, so React's own report of the same exception is dropped and
    // this line is the only one the console receives. A root that supplies no such option — a spec's
    // own, or a view mounted outside this element — adds React's entry beside this one.
    //
    // The second argument is deliberately unused, so no prop value, payload or component stack
    // reaches the log.
    console.error('React planning view failed to render', error);
  }

  render():ReactNode {
    const { error, hasError } = this.state;

    if (hasError) {
      return this.props.fallback ?? this.renderDefaultFallback(error);
    }

    return this.props.children;
  }

  private renderDefaultFallback(error:unknown):ReactNode {
    // A component can throw any value, so the message is read only when the
    // caught value really carries a non-empty string one.
    const rawMessage:unknown = error instanceof Error ? error.message : '';
    const message = typeof rawMessage === 'string' ? rawMessage.trim() : '';

    return (
      <div className={'op-planning-error'} role="alert">
        {message || null}
      </div>
    );
  }
}
