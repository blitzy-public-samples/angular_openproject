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

import * as Turbo from '@hotwired/turbo';
import { useEffect, useMemo, useState } from 'react';

/**
 * The URL state the planning views render from, as the Rails page left it.
 *
 * `queryId` is routed by path (`/calendars/:id`, `/team_planners/:id`), the
 * other three travel in the query string. A value that is not present is
 * `undefined`, never `null` and never an empty string.
 */
export interface UrlState {
  queryId?:string;
  queryProps?:string;
  cdate?:string;
  cview?:string;
}

/** A date or view change, as the calendar and the planner report it. */
export interface ViewStateUpdate {
  date:string;
  view:string;
}

export interface TurboVisitOptions {
  frame?:string;
  action?:'advance'|'replace'|'restore';
}

export interface NavigationPort {
  visit(location:string, options?:TurboVisitOptions):void;
}

export type PopStateListener = (state:UrlState) => void;

/*
 * Every Turbo visit the planning views issue goes through this port: the split view, the split
 * create, and the full view a work package opens in from the views that have no split view of their
 * own — which the Angular service opens with a frameless `Turbo.visit` as well. A page the Angular
 * views opened as a whole document goes through `documentNavigation` below instead.
 *
 * It exists so a spec can assert on the visit without mocking a module. The
 * browser-mode runner this repository uses does not apply `vi.mock()`, and
 * `@hotwired/turbo` is a frozen ESM namespace whose `visit` cannot be redefined
 * by `vi.spyOn`. The default port delegates to the real Turbo; a spec passes a
 * stub port instead, except the one case that drives this default port and
 * catches its `turbo:before-visit` event. `turbo-angular-wrapper.ts` injects
 * `visit` for the same reason.
 */
export const turboNavigation:NavigationPort = {
  visit: (location, options) => {
    Turbo.visit(location, options);
  },
};

/**
 * A whole-document navigation: the browser loads the address as its own page, outside any Turbo
 * frame and outside Turbo's visit pipeline.
 *
 * It cannot be expressed through `NavigationPort`, because a document load and a Turbo visit are
 * told apart by the mechanism itself and not by an option a caller passes.
 */
export interface DocumentNavigationPort {
  assign(location:string):void;
}

/*
 * The document navigations the planning views issue go through this port, which performs the
 * `window.location.href` assignment the replaced Angular views performed.
 *
 * It is a port for the same reason `turboNavigation` is one: a spec asserts on the navigation
 * without mocking a module, and `window.location` cannot be redefined the way a module's export
 * can. The default port assigns the location; a spec passes a recording port instead.
 */
export const documentNavigation:DocumentNavigationPort = {
  assign: (location) => {
    window.location.href = location;
  },
};

/**
 * The current path stripped of an open details pane (and of a create pane), so a
 * link can be built relative to the list that is rendering right now.
 *
 * A work package's or gantt chart's own id suffix is stripped too, so the create
 * path still resolves from a full work package view.
 */
export function basePathWithoutDetails(pathname:string = window.location.pathname):string {
  return pathname
    .replace(/\/details\/.*$/, '')
    .replace(/\/create_new$/, '')
    .replace(/\/(work_packages|gantt)\/[^/]+(\/[^/]+)?$/, '/$1');
}

/**
 * Reads the planning views' URL state, freshly on every call. Nothing is cached,
 * so no value is ever carried over from an earlier page.
 */
export function readUrlState(
  pathname:string = window.location.pathname,
  search:string = window.location.search,
):UrlState {
  // The literal segment `new` is the unsaved-query placeholder and carries no id.
  const rawId = /\/(?:calendars|team_planners)\/([^/]+)/.exec(pathname)?.[1];
  const params = new URLSearchParams(search);

  return {
    queryId: rawId === undefined || rawId === 'new' ? undefined : rawId,
    queryProps: params.get('query_props') ?? undefined,
    cdate: params.get('cdate') ?? undefined,
    cview: params.get('cview') ?? undefined,
  };
}

/**
 * Writes the date and view the user navigated to into the URL as a new history
 * entry, leaving the current URL untouched when there is nothing to record.
 */
export function setViewState({ date, view }:ViewStateUpdate):void {
  const url = new URL(window.location.href);

  // A split view is open and already carries these parameters in its details URL.
  // Pushing here would add a spurious entry that browser-back restores with the
  // split view still visible.
  if (url.pathname.includes('/details/')) {
    return;
  }

  if (url.searchParams.get('cdate') === date && url.searchParams.get('cview') === view) {
    return;
  }

  url.searchParams.set('cdate', date);
  url.searchParams.set('cview', view);

  // The `turbo` state key is what makes browser-back trigger Turbo's restoration
  // visit, which reloads the page and resets an open split view frame. A plain
  // state (`null`, `{}`) would change that history behaviour silently.
  window.history.pushState({ turbo: { restorationIdentifier: crypto.randomUUID() } }, '', url);
}

function visitDetails(
  id:string,
  extraParams:Record<string, string>|undefined,
  navigation:NavigationPort,
):void {
  // Keep the query the list is rendering with, then let the caller override or
  // extend it. Passing the parameters through untouched is what keeps the
  // opened pane showing the same work packages.
  const params = new URLSearchParams(window.location.search);

  if (extraParams) {
    Object.entries(extraParams).forEach(([key, value]) => {
      params.set(key, value);
    });
  }

  navigation.visit(`${basePathWithoutDetails()}/details/${id}?${params.toString()}`, {
    frame: 'content-bodyRight',
    action: 'advance',
  });
}

/**
 * Opens a work package in the split view of the list currently rendered, keeping
 * the current query parameters.
 */
export function visitSplitView(
  id:string,
  extraParams?:Record<string, string>,
  navigation:NavigationPort = turboNavigation,
):void {
  visitDetails(id, extraParams, navigation);
}

/**
 * Opens the split create form of the list currently rendered, carrying the
 * parameters the caller composed (the planner sends the dates and the assignee).
 */
export function visitSplitCreate(
  extraParams?:Record<string, string>,
  navigation:NavigationPort = turboNavigation,
):void {
  visitDetails('new', extraParams, navigation);
}

/**
 * Opens a work package in the full view, which Rails renders as its own page.
 *
 * Frameless, like `WorkPackagesCalendarService.openFullView`: Turbo replaces the
 * whole document body through its visit pipeline, so the `turbo:before-visit`
 * hooks and the snapshot cache behave exactly as they do on any other visit. A
 * plain `window.location.href` assignment would reload the document instead and
 * bypass that pipeline.
 */
export function openFullView(id:string|number, navigation:NavigationPort = turboNavigation):void {
  navigation.visit(workPackageFullPath(id));
}

function workPackageFullPath(id:string|number):string {
  // Identical to `pathHelper.workPackagePath`, which does not encode the id either.
  return `${window.appBasePath ?? ''}/work_packages/${id}`;
}

/**
 * The page of a meeting, as `PathHelperService#meetingPath` builds it, with its id encoded so an id
 * carrying a separator cannot add a segment to the path.
 */
export function meetingDocumentPath(id:string|number):string {
  return `${window.appBasePath ?? ''}/meetings/${encodeURIComponent(String(id))}`;
}

/**
 * Opens a meeting's own page as a whole-document navigation.
 *
 * The Angular calendar this tree replaces assigned `window.location.href` for a meeting click
 * (`wp-calendar.component.ts`), so the target is reached with a document load. `openFullView` is
 * left as the frameless Turbo visit its other callers use; this is the mechanism those clicks had.
 */
export function openMeetingDocument(
  id:string|number,
  navigation:DocumentNavigationPort = documentNavigation,
):void {
  navigation.assign(meetingDocumentPath(id));
}

/**
 * Opens a work package's full page as a whole-document navigation, which is what the Angular
 * calendar did for a work package click outside the calendar page's split view
 * (`wp-calendar.component.ts`: `window.location.href = pathHelper.workPackagePath(wp.displayId)`).
 *
 * The id passed is the one the URL should carry, so a semantic `displayId` reaches the path as it
 * did there, and `workPackageFullPath` supplies the same shape `pathHelper.workPackagePath` did.
 */
export function openWorkPackageDocument(
  id:string|number,
  navigation:DocumentNavigationPort = documentNavigation,
):void {
  navigation.assign(workPackageFullPath(id));
}

/**
 * Re-reads the URL state on every back/forward navigation. Returns the
 * unsubscriber, which removes the very listener it added.
 */
export function subscribeToPopState(
  listener:PopStateListener,
  target:Window = window,
):() => void {
  const handler = ():void => {
    listener(readUrlState());
  };

  target.addEventListener('popstate', handler);

  return () => {
    target.removeEventListener('popstate', handler);
  };
}

export interface UseUrlStateResult extends UrlState {
  setViewState:(update:ViewStateUpdate) => void;
  subscribeToPopState:(listener:PopStateListener) => () => void;
}

/**
 * The current URL state, re-read whenever the browser navigates through its
 * history, together with the writers a view needs. The returned object keeps its
 * identity until the URL state changes, so it can be used in a dependency array.
 *
 * A write this hook issued is not read back: `setViewState` records a navigation
 * the view initiated, and feeding it back would make a view that drives its
 * calendar from `cdate` fight the calendar that reported the change.
 */
export function useUrlState():UseUrlStateResult {
  const [state, setState] = useState<UrlState>(() => readUrlState());

  // The listener is removed on unmount through the returned unsubscriber, so no
  // `popstate` handler outlives the view that registered it.
  useEffect(() => subscribeToPopState(setState), []);

  return useMemo(() => ({
    queryId: state.queryId,
    queryProps: state.queryProps,
    cdate: state.cdate,
    cview: state.cview,
    setViewState,
    subscribeToPopState,
  }), [state]);
}
