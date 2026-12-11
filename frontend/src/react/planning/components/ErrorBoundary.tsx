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

/** The plain message the default fallback shows: an existing key, read through the view's translator. */
const INTERNAL_ERROR_KEY = 'js.error.internal';

export interface ErrorBoundaryProps {
  children:ReactNode;

  /** Rendered verbatim in place of `children` once an exception has been caught. */
  fallback?:ReactNode;
}

interface ErrorBoundaryState {
  error:unknown;
  hasError:boolean;
}

/**
 * Contains a render-time exception to the view it happened in, so the server-rendered page around it keeps
 * its header, toolbar and split view. The message it shows is a plain one, because an exception's own text is
 * written for a developer and tells the user nothing: `componentDidCatch` writes the thrown value to the log,
 * which is where the exception belongs. A rejected request is not its concern: the view's own toast and empty
 * states report it, so a network failure never blanks the view.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state:ErrorBoundaryState = { error: null, hasError: false };

  static getDerivedStateFromError(error:Error):ErrorBoundaryState {
    // A component can throw `null`, so `hasError` records that something was thrown: the value alone
    // cannot tell a thrown `null` from nothing having been thrown.
    return { error, hasError: true };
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
    return (
      <div className={'op-planning-error'} role="alert">
        {translate(INTERNAL_ERROR_KEY)}
      </div>
    );
  }
}
