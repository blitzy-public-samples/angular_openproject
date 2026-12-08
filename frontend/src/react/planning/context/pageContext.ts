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
 * What the server rendered about the page a view is mounted on: the project it belongs to, the user it
 * was rendered for, the locale and week settings it runs with, and whether it runs without a project.
 *
 * A description of the page, not of anyone's rights. Permissions, enterprise gating and scoping stay
 * Rails' work, so nothing held here may be used to decide whether something may be seen or changed.
 */
export interface PageContext {
  /**
   * The project the page was rendered for, or `undefined` in global, project-less mode.
   */
  project?:ProjectIdentity;

  /**
   * Display details of the user the page was rendered for.
   */
  currentUser:CurrentUser;

  /**
   * The locale and week-start settings the page runs with.
   */
  locale:LocaleInfo;

  /**
   * Whether the page runs without a project.
   *
   * Derived from `project` when the value is read, never supplied by a caller: a value that claimed a
   * project while also claiming global mode is not representable, so consumers branch on this single
   * field instead of testing `project` themselves and disagreeing about whether to scope a request.
   */
  globalMode:boolean;
}

/**
 * Props of {@link PageContextProvider}.
 */
export interface PageContextProviderProps {
  /**
   * A value the caller already read.
   *
   * For a host that reads the page once and renders more than one tree beneath it, and for a spec that
   * injects a fixture without writing meta tags into the document. Used as given on every render.
   */
  value?:PageContext;

  children?:ReactNode;
}

/**
 * Read the page context of the document the view is mounted in.
 *
 * All three sources are server-rendered DOM — the `current_project` and `current_user` meta tags, and the
 * settings Rails writes into the page head — so one read describes the page the view now lives on, and
 * nothing is fetched, stored or remembered. This is the only supported way for an element host to build
 * the value it hands to {@link PageContextProvider}, and it is meant to run once per mount: a Turbo visit
 * or a reconnected element is a fresh mount, and therefore a fresh read.
 *
 * A page that supplies no project yields `globalMode: true` rather than an error, and a page without a
 * user tag yields an anonymous user, because those are legitimate page states these views render in.
 * Contrast {@link usePageContext}, which throws: a view mounted outside its provider is a wiring bug, not
 * a state of the page.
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

/**
 * The context itself, deliberately not exported: {@link usePageContext} is the only sanctioned way to
 * read it, so the missing-provider check below cannot be bypassed by reading an `undefined` default.
 */
const PageContextStore = createContext<PageContext|undefined>(undefined);

/**
 * Provide the page context to one mounted view.
 *
 * The document is read once, in a lazy state initialiser, and never in the render body: `readPageContext`
 * builds a new object on every call, and a new context identity on every render re-renders every consumer
 * and re-runs any effect keyed on the context. A fresh mount — a Turbo visit, an element reconnecting —
 * reads the page again, which is what keeps the value following the page it lives on.
 *
 * A value passed through props wins on every render, so a host that read the page itself, or a spec that
 * swaps a fixture between renders, keeps control of what consumers see.
 *
 * Nothing besides the context is composed here on purpose: the query client, the toast and the error
 * boundary are separate shared components, and folding one in would tie identity to state management.
 */
export function PageContextProvider(props:PageContextProviderProps):ReactElement {
  const [mountedValue] = useState<PageContext>(() => props.value ?? readPageContext());
  const value = props.value ?? mountedValue;

  return createElement(PageContextStore.Provider, { value }, props.children);
}

/**
 * Read the page context of the view the calling component renders in.
 *
 * Throws when no provider stands above the caller, because that is a wiring bug rather than a page state:
 * a page that simply has no project is modelled by `globalMode` instead. The message is developer-facing
 * and never rendered, so it is not translated.
 */
export function usePageContext():PageContext {
  const context = useContext(PageContextStore);

  if (context === undefined) {
    throw new Error('usePageContext must be used within a PageContextProvider');
  }

  return context;
}
