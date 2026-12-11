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
 * The URL state the planning views render from, as the Rails page left it: `queryId` by path, the other three in
 * the query string, an absent value `undefined` — never `null`, never an empty string.
 */
export interface UrlState {
  queryId?:string;
  queryProps?:string;
  cdate?:string;
  cview?:string;
}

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
 * Every Turbo visit the planning views issue goes through this port: the split view, the split create, and the
 * full view a work package opens in from a view with no split view of its own. A spec asserts on the visit
 * through a stub port instead of mocking a module: the browser-mode runner does not apply `vi.mock()`, and
 * `@hotwired/turbo` is a frozen ESM namespace whose `visit` cannot be redefined.
 */
export const turboNavigation:NavigationPort = {
  visit: (location, options) => {
    Turbo.visit(location, options);
  },
};

export interface DocumentNavigationPort {
  assign(location:string):void;
}

/*
 * The document navigations the planning views issue go through this port, which assigns the address the browser
 * loads as its own page, outside any Turbo frame and outside Turbo's visit pipeline — a load a `NavigationPort`
 * visit cannot express, the two being told apart by the mechanism rather than by an option. It is a port for the
 * reason `turboNavigation` is one: `window.location` cannot be redefined the way a module's export can.
 */
export const documentNavigation:DocumentNavigationPort = {
  assign: (location) => {
    window.location.href = location;
  },
};

/**
 * The current path without an open details pane, a create pane, or a work package's or gantt chart's own id
 * suffix, so a create path still resolves from a full work package view.
 */
export function basePathWithoutDetails(pathname:string = window.location.pathname):string {
  return pathname
    .replace(/\/details\/.*$/, '')
    .replace(/\/create_new$/, '')
    .replace(/\/(work_packages|gantt)\/[^/]+(\/[^/]+)?$/, '/$1');
}

/** Reads the URL state freshly on every call: nothing is cached, so no value carries over from an earlier page. */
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

export function setViewState({ date, view }:ViewStateUpdate):void {
  const url = new URL(window.location.href);

  // A split view is open and already carries these parameters in its details URL; pushing here would add a
  // spurious entry that browser-back restores with the split view still visible.
  if (url.pathname.includes('/details/')) {
    return;
  }

  if (url.searchParams.get('cdate') === date && url.searchParams.get('cview') === view) {
    return;
  }

  url.searchParams.set('cdate', date);
  url.searchParams.set('cview', view);

  // The `turbo` state key is what makes browser-back trigger Turbo's restoration visit, which reloads the page
  // and resets an open split view frame; a plain state (`null`, `{}`) would change that history behaviour.
  window.history.pushState({ turbo: { restorationIdentifier: crypto.randomUUID() } }, '', url);
}

function visitDetails(
  id:string,
  extraParams:Record<string, string>|undefined,
  navigation:NavigationPort,
):void {
  // Keep the query the list is rendering with, then let the caller override or extend it: passing the parameters
  // through untouched is what keeps the opened pane showing the same work packages.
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

/** Opens a work package in the split view of the list currently rendered, keeping its query parameters. */
export function visitSplitView(
  id:string,
  extraParams?:Record<string, string>,
  navigation:NavigationPort = turboNavigation,
):void {
  visitDetails(id, extraParams, navigation);
}

/** Opens the split create form of the list rendered, carrying the caller's parameters (the planner's dates). */
export function visitSplitCreate(
  extraParams?:Record<string, string>,
  navigation:NavigationPort = turboNavigation,
):void {
  visitDetails('new', extraParams, navigation);
}

/**
 * Opens a work package in the full view, which Rails renders as its own page: a frameless Turbo visit, so
 * `turbo:before-visit` hooks and the snapshot cache behave as on any other visit, where a plain
 * `window.location.href` assignment would reload the document and bypass that pipeline.
 */
export function openFullView(id:string|number, navigation:NavigationPort = turboNavigation):void {
  navigation.visit(workPackageFullPath(id));
}

function workPackageFullPath(id:string|number):string {
  // Identical to `pathHelper.workPackagePath`, which does not encode the id either.
  return `${window.appBasePath ?? ''}/work_packages/${id}`;
}

/** A meeting's own page; its id is encoded so one carrying a separator cannot add a segment to the path. */
export function meetingDocumentPath(id:string|number):string {
  return `${window.appBasePath ?? ''}/meetings/${encodeURIComponent(String(id))}`;
}

/** Opens a meeting's own page as a whole-document navigation, which is how a meeting click reaches that page. */
export function openMeetingDocument(
  id:string|number,
  navigation:DocumentNavigationPort = documentNavigation,
):void {
  navigation.assign(meetingDocumentPath(id));
}

/** Opens a work package's full page as a whole-document navigation; the id passed is the one the URL carries. */
export function openWorkPackageDocument(
  id:string|number,
  navigation:DocumentNavigationPort = documentNavigation,
):void {
  navigation.assign(workPackageFullPath(id));
}

/** Re-reads the URL state on every back/forward navigation; returns the unsubscriber that removes its listener. */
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
 * The URL state a view renders from, re-read on every history navigation, together with the writers it needs.
 * The returned object keeps its identity until the URL state changes, so it can be used in a dependency array.
 *
 * A write this hook issued is not read back: feeding it back would make a view that drives its calendar from
 * `cdate` fight the calendar that reported the change, so it re-reads only on `popstate`.
 */
export function useUrlState():UseUrlStateResult {
  const [state, setState] = useState<UrlState>(() => readUrlState());

  // Removed on unmount through the returned unsubscriber, so no `popstate` handler outlives the view.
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
