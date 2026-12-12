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

import { createContext, createElement, useContext, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { readCurrentUser } from './currentUser';
import type { CurrentUser } from './currentUser';
import { readLocale } from './locale';
import type { LocaleInfo } from './locale';
import { readProject } from './project';
import type { ProjectIdentity } from './project';

/**
 * What the server rendered about the page a view is mounted on. Describes the page, not anyone's rights:
 * permissions, enterprise gating and scoping stay Rails' work.
 */
export interface PageContext {
  project?:ProjectIdentity;

  currentUser:CurrentUser;

  locale:LocaleInfo;

  globalMode:boolean;
}

export interface PageContextProviderProps {
  value?:PageContext;

  children?:ReactNode;
}

/**
 * Read the page context of the document the view is mounted in: server-rendered DOM only, nothing fetched,
 * stored or remembered, so a fresh mount — a Turbo visit, a reconnected element — describes the page it now
 * lives on. No project yields `globalMode: true`; no user tag yields an anonymous user; both are page states.
 */
export function readPageContext():PageContext {
  const project = readProject();

  return {
    project,
    currentUser: readCurrentUser(),
    locale: readLocale(),
    globalMode: project === undefined,
  };
}

const PageContextStore = createContext<PageContext|undefined>(undefined);

/**
 * Read the document once per mount, in a lazy initialiser rather than the render body: a value rebuilt per
 * render is a new context identity and re-renders every consumer. A `value` prop wins on every render.
 */
export function PageContextProvider(props:PageContextProviderProps):ReactElement {
  const [mountedValue] = useState<PageContext>(() => props.value ?? readPageContext());
  const value = props.value ?? mountedValue;

  return createElement(PageContextStore.Provider, { value }, props.children);
}

/** Throws when no provider stands above the caller: a wiring bug, not a state of the page. */
export function usePageContext():PageContext {
  const context = useContext(PageContextStore);

  if (context === undefined) {
    throw new Error('usePageContext must be used within a PageContextProvider');
  }

  return context;
}
