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

import type { FrameElement } from '@hotwired/turbo';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType, CSSProperties, ReactElement } from 'react';
import { apiPost } from '../api/client';
import { queryPath, viewsPath } from '../api/endpoints';
import { findLink } from '../api/hal';
import type { HalResourceShape } from '../api/hal';
import type { BreadcrumbItem } from '../chrome/Breadcrumb';
import { PageChrome, queryTitle } from '../chrome/PageChrome';
import { LoadingSkeleton } from '../components/LoadingSkeleton';
import { ToastProvider, useToast } from '../components/Toast';
import { usePageContext } from '../context/pageContext';
import { useI18n } from '../i18n/useI18n';
import { serializeQueryProps } from '../query/useQueryProps';
import type { QueryProps } from '../query/useQueryProps';
import { useQueryResource } from '../query/useQueryResource';
import { readUrlState, turboNavigation } from '../query/useUrlState';
import type { NavigationPort } from '../query/useUrlState';
import { WorkPackageContextMenu } from '../team-planner/WorkPackageContextMenu';
import type { ContextMenuAnchor, ContextMenuWorkPackage } from '../team-planner/WorkPackageContextMenu';
import { FullCalendarView } from './FullCalendarView';

/*
 * The calendar page: the chrome both planning views share, wrapped around the calendar itself.
 *
 * This is the composition root of the calendar folder. The page chrome, the query load and the query
 * settings are wired here; the calendar area below it owns the grid, the events and the write path, and
 * every rule either of them applies lives in the module beside it, tested there. The work package menu a
 * right-click opens is the page's own too: the area raises the document the event draws, and the page
 * renders the menu the planner's cards open over it.
 *
 * What the page does not own, it does not render. Rails renders the project page, the calendars index,
 * the new-calendar form and the split view's right-hand column (`content_for :content_body_right`), so
 * nothing here takes over the page container, the partition classes or the details pane, and the
 * controls the project and calendar pages own — `[data-test-selector="project_id"]`,
 * `add-calendar-button`, `calendar-remove-<id>` — are not rebuilt.
 *
 * The filter controls inside the chrome stay Angular: the autocompleter and the three date pickers the
 * filter rows render are the registered `opce-autocompleter`, `opce-range-date-picker`,
 * `opce-basic-single-date-picker` and `opce-basic-single-datetime-picker` elements rendered by
 * `PageChrome`, while the project include is composed in React by `chrome/ProjectInclude.tsx`. Nothing
 * under this folder imports an Angular module, and the ng-select markup those elements produce is never
 * hand-built here.
 *
 * There is no router in this tree either. Rails owns every URL, and this page only reads and writes the
 * query parameters the calendar has always carried: the settings in `query_props`, and the date and view
 * `useUrlState` and `useCalendarNavigation` write as `cdate` and `cview`.
 *
 * Identity and authorisation stay the server's. The view reads the page Rails rendered (the project, the
 * user, the locale) through `usePageContext`, holds no token and stores nothing, and takes every
 * permission from the query document the API answered with rather than evaluating one itself.
 */

/**
 * What the calendar area of this page is handed: the project the page belongs to, the query settings the
 * user currently sees, and the work package a right-click landed on.
 *
 * It is the shape `FullCalendarView` takes, so the page composes with that area in production and with a
 * stand-in wherever the chrome is what a test is about.
 */
export interface CalendarAreaProps {
  /** The project the page was rendered for, absent on a global, project-less page. */
  projectId?:number | string;

  /** The settings the query runs with: the URL's own, or the ones a filter edit produced. */
  queryProps?:QueryProps;

  /**
   * Whether the query the page shows could not be read.
   *
   * The area then draws an empty frame and requests neither collection: the settings that decide which
   * work packages and meetings belong on the calendar are the ones the API refused, and a default window
   * read in their place would draw a calendar the user never asked for (AAP 0.12.1, failed load).
   */
  loadFailed?:boolean;

  /**
   * Whether the settings the area draws with are still being read.
   *
   * Set only for a page that names a saved query: its settings arrive with that query's document, so the
   * window requested before them is the default one and is superseded as soon as they do. The area waits
   * for them under the page's loading state instead, which keeps the first window request the page makes
   * the one that carries them. A page that names no query has no settings to wait for and is never in this
   * state.
   */
  queryPropsPending?:boolean;

  /**
   * Raised when the user right-clicks a work package of the calendar, carrying the document the event
   * draws and the browser event behind it. The page opens the work package menu over it.
   */
  onContextMenu?:(input:{ workPackage:ContextMenuWorkPackage; event:MouseEvent }) => void;
}

/**
 * What the Rails view hands the mounted element, and what this page hands on.
 */
export interface CalendarViewProps {
  /**
   * The query id `react_component_tag` wrote into the element's `data-query-id` attribute, read by the
   * element host.
   *
   * The URL is the primary source of the query identity: the calendar page is routed by path
   * (`/projects/:project/calendars/:id`) and `readUrlState` reads the id from there. This value is the
   * fallback Rails already resolved, used only when the URL names no query at all; when the two
   * disagree the URL wins, because the URL is what the browser's own navigation state describes and a
   * reload of it has to keep showing the same calendar.
   */
  queryId?:string;

  /**
   * The element the view is mounted in, when Rails mounted it.
   *
   * Its `data-query-id` attribute is where the element host read the identity above, and it is read once
   * per mount: a save the page performs writes the query it adopted back into that attribute, so the
   * element keeps describing the calendar the page shows rather than the one it replaced. Absent when the
   * view is rendered outside an element, which is how the chrome's own tests mount it.
   */
  hostElement?:HTMLElement;

  /**
   * The calendar area to render inside the chrome. Defaults to `FullCalendarView`, which is the only
   * value production uses: the knob exists so the chrome composition can be tested without a second
   * real calendar.
   */
  calendar?:ComponentType<CalendarAreaProps>;

  /**
   * The navigation the page leaves itself with. Defaults to a Turbo visit of the full document, which is
   * the one place this page leaves its own address: deleting the calendar it shows. The knob exists so that
   * departure can be observed without a spec navigating the document it runs in, the way the query hooks
   * take the same port.
   */
  navigation?:NavigationPort;
}

/** The title the calendar page shows until its query carries a name of its own, and the one `Pages::Calendar#expect_title` defaults to. */
const TITLE_KEY = 'js.calendar.unsaved_title';

/** The calendar list the breadcrumb leads back to, as the replaced page's breadcrumb named it. */
const CALENDAR_LIST_KEY = 'js.calendar.label_calendar_plural';

/** What a failed load reports when the API's own wording could not be read. */
const GENERIC_ERROR_KEY = 'js.error.internal';

/** The URL parameter the query settings travel in, shared with the Angular views these replace. */
const QUERY_PROPS_PARAM = 'query_props';

/**
 * The query identifier the list-based pages of the Angular views carry in the query string. A view page
 * names its query in its path instead, so a save removes this parameter rather than writing it.
 */
const QUERY_ID_PARAM = 'query_id';

/** The literal path segment the module's unsaved view is served under, as `readUrlState` knows it. */
const UNSAVED_QUERY_SEGMENT = 'new';

/** The path segment the page's query id sits behind: `…/calendars/<id>`, with anything after it kept. */
const CALENDAR_QUERY_SEGMENT = /(\/calendars\/)[^/?]+/;

/** The attribute the Rails helper writes the query id into, and the element host reads it from once. */
const QUERY_ID_ATTRIBUTE = 'data-query-id';

/** The Turbo frame Rails renders the calendar list into, and the parameter it marks its entry by. */
const SIDE_MENU_FRAME_ID = 'calendar_sidemenu';
const SIDE_MENU_QUERY_PARAM = 'id';

/**
 * The path segment a split view opens under. A write issued from inside one must not add a history
 * entry: the pane's own URL already carries the view state, and an extra entry would come back with the
 * pane still open.
 */
const DETAILS_SEGMENT = '/details/';

/** The partition both planning pages open in, as the Angular `ViewPartitionState` names it. */
const SPLIT_PARTITION = '-split';

/** The relations the query document publishes for the actions the settings menu offers. */
const UPDATE_REL = 'update';
const DELETE_REL = 'delete';

/**
 * The relation the API publishes only to a caller allowed to write the query, which is what makes the
 * title a field: it replaces the replaced page's `can('query', 'updateImmediately')` permission check.
 */
const IMMEDIATE_UPDATE_REL = 'updateImmediately';
const ICAL_REL = 'icalUrl';

/** The relation a document names its own address by, which the view that files a query points back at. */
const SELF_REL = 'self';

/**
 * The view type the calendar module registers and its own list is built from
 * (`add_view :WorkPackagesCalendar`). A query is listed by the module once a view of this type points at it.
 */
const CALENDAR_VIEW_TYPE = 'work_packages_calendar';

/** What a write the page could not complete reports when the API's own wording is unavailable. */
const SAVE_FAILURE_KEY = 'js.hal.error.general';

/**
 * Where `readUrlState` looks for a calendar's query id: the path segment after `calendars`. A path that
 * ends in that segment names no query, which is the only state the element's attribute fills.
 */
const CALENDAR_QUERY_POSITION = /(?:^|\/)calendars\/?$/;

/**
 * Write the settings a filter edit produced into the URL, as a new history entry.
 *
 * The parameter and the history state are the ones the calendar's own view-state writer uses
 * (`useUrlState.setViewState`): the `turbo` key is what makes browser-back trigger Turbo's restoration
 * visit rather than restoring a stale snapshot, so a plain state would change that behaviour silently.
 *
 * Two cases leave the URL untouched, both taken from the replaced service. Inside an open split view the
 * URL already carries the view state and a push would add a spurious entry, and an edit that changes
 * nothing would add an entry the user cannot tell apart from the one before it.
 */
export function applyQueryProps(props:QueryProps, location:Location = window.location):void {
  const url = new URL(location.href);

  if (url.pathname.includes(DETAILS_SEGMENT)) {
    return;
  }

  const serialized = serializeQueryProps(props);

  if (url.searchParams.get(QUERY_PROPS_PARAM) === serialized) {
    return;
  }

  url.searchParams.set(QUERY_PROPS_PARAM, serialized);
  window.history.pushState({ turbo: { restorationIdentifier: crypto.randomUUID() } }, '', url);
}

/**
 * Whether the document publishes `rel` as an action that can be followed, or `undefined` while there is
 * no document to read yet.
 *
 * The query document decides this: API v3 omits `delete` and `icalUrl` for a caller it does not allow
 * the action for, and publishes `update` for every query it can render a form for. Nothing here
 * evaluates a permission — it reads the relations the server returned — and a document that has not
 * arrived has withheld nothing, which is why it answers `undefined` rather than `false`.
 */
function publishedAction(query:HalResourceShape|undefined, rel:string):boolean|undefined {
  if (query === undefined) {
    return undefined;
  }

  const link = findLink(query, rel);

  return link !== undefined && typeof link.href === 'string' && link.href.trim() !== '';
}

/**
 * Whether the caller may change the query the page shows, read from the document alone.
 *
 * The API publishes `updateImmediately` to a caller allowed to create or update the query and omits it
 * for one who is not (`lib/api/v3/queries/query_representer.rb:99`), so the link's presence is the whole
 * answer — the same reading the Team Planner makes of it for its own toolbar. This is the permission the
 * replaced page asked its authorisation service for; no role is read and no permission is evaluated
 * here, and a document that has not arrived yet answers `false` because the label the replaced page
 * painted first was the fixed one.
 */
function canUpdateQueryImmediately(query:HalResourceShape|undefined):boolean {
  return publishedAction(query, IMMEDIATE_UPDATE_REL) === true;
}

/**
 * Whether the element's attribute is the only thing naming the query: the URL names none, and carries
 * the position an id can be written into.
 */
function attributeQueryIdPending(attributeQueryId:string|undefined):boolean {
  return attributeQueryId !== undefined
    && readUrlState().queryId === undefined
    && CALENDAR_QUERY_POSITION.test(window.location.pathname);
}

/**
 * Write the attribute's query id into the position `readUrlState` reads.
 *
 * The query load reads the URL and nothing else, so the fallback identity the element carries is only
 * usable once the URL says it too. `replaceState` rather than `pushState`: the entry the browser already
 * has describes the same page, and a repair of it must not become a step in the user's history.
 */
function adoptAttributeQueryId(queryId:string):void {
  const url = new URL(window.location.href);

  url.pathname = `${url.pathname.replace(/\/+$/, '')}/${encodeURIComponent(queryId)}`;
  window.history.replaceState(window.history.state, '', url);
}

/**
 * File a saved query under the calendar module's list of views.
 *
 * The module's list is built from the queries a view of its own type points at (`Calendar::Menu#base_query`
 * joins them and filters on the type), so a calendar created from this page is stored and yet unlisted until
 * that record exists. The replaced page made the same write, right after creating the query and before it
 * re-read the list, which is why this is a request of its own rather than part of the save.
 */
async function fileQueryUnderCalendarList(
  saved:HalResourceShape|undefined,
  queryId:string,
):Promise<void> {
  const self = findLink(saved, SELF_REL)?.href;
  const queryHref = typeof self === 'string' && self.trim() !== '' ? self : queryPath(queryId);

  await apiPost(viewsPath(CALENDAR_VIEW_TYPE), { _links: { query: { href: queryHref } } });
}

/** The identifier of a stored document, or `undefined` when it carries none. */
function documentIdOf(resource:HalResourceShape|undefined):string|undefined {
  const value = (resource as Record<string, unknown>|undefined)?.id;

  if (typeof value === 'string' && value !== '') {
    return value;
  }

  return typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined;
}

/**
 * Take the page to the query a save has just written, the way the replaced list service does.
 *
 * A calendar page names its query in its path, so the query that was just created or written becomes the
 * address the page shows: the id replaces the segment the query sits behind, and the settings and the query
 * parameter leave it, because the document now carries them itself. Anything after that segment — an open
 * split view — and the date and the view the calendar wrote are kept, so the user stays where they were.
 *
 * A `pushState` with Turbo's restoration identifier rather than a visit: the page already shows the query it
 * has just written, so re-rendering the document would only throw away the notice the save reports, and
 * browser-back has to restore the page as Turbo expects.
 */
export function adoptSavedQuery(queryId:string, location:Location = window.location):void {
  const url = new URL(location.href);

  url.pathname = url.pathname.replace(CALENDAR_QUERY_SEGMENT, `$1${encodeURIComponent(queryId)}`);
  url.searchParams.delete(QUERY_ID_PARAM);
  url.searchParams.delete(QUERY_PROPS_PARAM);

  // A write that leaves the page where it already is — a rename of the stored calendar — adds no entry the
  // user cannot tell apart from the one before it.
  if (url.href === location.href) {
    return;
  }

  window.history.pushState({ turbo: { restorationIdentifier: crypto.randomUUID() } }, '', url);
}

/**
 * Re-read the Turbo frame Rails renders the calendar list into, asked for the query that is now selected.
 *
 * The list is server-rendered into `#calendar_sidemenu` and decides which entry is selected from the `id`
 * the frame was requested with (`Calendar::Menu#selected?`), so a calendar created or renamed in the view
 * reaches the list only by asking the frame for it again. This is the reload the replaced page's
 * `SubmenuService` performs: rewriting the frame's `src` makes Turbo fetch it, and a frame that already
 * shows the address it is asked for is reloaded instead.
 *
 * A page that renders no such frame — a global calendar, or a build without the module menu — is left
 * alone rather than given a frame of its own.
 */
export function reloadSideMenu(queryId:string):void {
  const frame = document.getElementById(SIDE_MENU_FRAME_ID) as FrameElement|null;
  const source = frame?.getAttribute('src');

  if (frame === null || source === null || source === undefined) {
    return;
  }

  const wanted = `${new URL(source, window.location.origin).pathname}`
    + `?${SIDE_MENU_QUERY_PARAM}=${encodeURIComponent(queryId)}`;

  if (source === wanted) {
    void frame.reload();

    return;
  }

  frame.setAttribute('src', wanted);
}

/**
 * The address of the module's unsaved calendar: the same page with its query segment replaced by `new` and
 * none of the settings, which is the page the replaced view returned to once the query it showed was gone.
 */
export function unsavedQueryUrl(location:Location = window.location):string {
  const url = new URL(location.href);

  url.pathname = url.pathname.replace(CALENDAR_QUERY_SEGMENT, `$1${UNSAVED_QUERY_SEGMENT}`);
  url.search = '';

  return url.href;
}

/**
 * The breadcrumb of the calendar page: the project, the calendar list and the page itself, or the page
 * alone on a global, project-less page.
 *
 * The two links are the values of `pathHelperService.projectPath` and `projectCalendarPath`, written
 * against `window.appBasePath` because this tree reaches no Angular helper. A root deployment leaves
 * `appBasePath` empty, so both are built from the empty string rather than from `undefined`.
 */
function calendarBreadcrumbItems(
  title:string,
  listLabel:string,
  project:{ identifier:string; name:string }|undefined,
):BreadcrumbItem[] {
  const basePath = window.appBasePath ?? '';
  const items:BreadcrumbItem[] = [];

  if (project !== undefined) {
    const projectPath = `${basePath}/projects/${project.identifier}`;

    items.push({ href: projectPath, text: project.name });
    items.push({ href: `${projectPath}/calendars`, text: listLabel });
  }

  items.push(title);

  return items;
}

/**
 * The box the calendar area and its loading placeholder share.
 *
 * The placeholder is an overlay rather than a row above the grid: rendered out of the flow, it takes no
 * space the calendar would take back once the load ends. A placeholder in the flow pushed the calendar
 * down by its own two rows while the query loaded and let it jump back to the top when the node left the
 * DOM, which is a layout shift in the first seconds of the page (QA7-F6, AAP 0.12.1).
 *
 * `height: 100%` is the height the area was handed before this box existed: `op-wp-calendar` sizes itself
 * at 100 percent of its containing block, so the box has to pass the content column's height on unchanged
 * rather than resolving the grid's own height against an auto-height box.
 */
const CALENDAR_BODY_STYLE:CSSProperties = { position: 'relative', height: '100%' };

/**
 * Where the placeholder is drawn: over the calendar area, covering it, and transparent to the pointer so
 * the grid underneath stays usable while a filter edit reloads the query behind it.
 */
const LOADING_OVERLAY_STYLE:CSSProperties = { position: 'absolute', inset: 0, pointerEvents: 'none' };

/**
 * The calendar page inside its providers: the query, the chrome and the calendar area.
 *
 * Not exported. It exists as a component of its own because `useToast` may only be called beneath the
 * provider `CalendarView` renders, so the reporting of a failed load has to happen one level inside it.
 *
 * Whatever the load did, the chrome renders: the title, the toolbar and the settings menu do not wait
 * for the query, the filter area starts closed, and a refused load is reported once through the toast
 * while the calendar keeps its frame. Nothing here blanks the page.
 */
function CalendarPage({
  queryId,
  hostElement,
  calendar: CalendarArea = FullCalendarView,
  navigation = turboNavigation,
}:CalendarViewProps):ReactElement {
  const { t } = useI18n();
  const { project } = usePageContext();
  const toast = useToast();

  // The address the page was served at, kept for the one repair the element's attribute makes: the id
  // Rails resolved is written into the URL provisionally, because a query the API does not have must not
  // become the address the user is left on.
  const servedHref = useRef<string|undefined>(undefined);

  // Whether the page has stopped reading the query it was pointed at. A repair the API answers with no
  // query takes the address back to the page Rails served, and the settings that address carries are not
  // the ones the page was asked for: reading the default query in their place would draw a calendar the
  // user never asked for. The frame therefore stays empty, with the failure reported, until something
  // else asks the page for a query — a reload, a navigation, or an edit of the user's own.
  const [loadEnded, setLoadEnded] = useState<boolean>(false);

  // The attribute Rails rendered is adopted into the URL only when the URL names no query at all. The
  // load reads the URL and nothing else, so it waits for that one repair rather than issuing a request
  // for a calendar the attribute does not describe.
  const [identitySettled, setIdentitySettled] = useState<boolean>(() => !attributeQueryIdPending(queryId));

  useEffect(() => {
    if (identitySettled) {
      return;
    }

    if (queryId !== undefined) {
      servedHref.current = window.location.href;
      adoptAttributeQueryId(queryId);
    }

    setIdentitySettled(true);
  }, [identitySettled, queryId]);

  // The query a save of this page adopted. A save rewrites the address with the History API rather than
  // navigating, so nothing else would re-read the URL it wrote: the id is held here, the load follows it,
  // and the page names the query it now shows instead of the one the save replaced (QA-08, QAF-10).
  const [adoptedQueryId, setAdoptedQueryId] = useState<string|undefined>(undefined);

  // The element describes the query the page shows: the host read the attribute once, when it mounted, so a
  // save has to write the identity it adopted back into it. Written the way the Rails helper writes it, a
  // JSON string, because that is what the host parses.
  useEffect(() => {
    if (hostElement !== undefined && adoptedQueryId !== undefined) {
      hostElement.setAttribute(QUERY_ID_ATTRIBUTE, JSON.stringify(adoptedQueryId));
    }
  }, [adoptedQueryId, hostElement]);

  const { query, queryProps, isLoading, error, refetch } = useQueryResource({
    enabled: identitySettled && !loadEnded,
    queryId: adoptedQueryId,
  });

  // The settings the page renders with: the URL's own, and from the moment a filter is edited, that
  // edit's result. The calendar area draws from these, so an edit reaches it immediately instead of
  // waiting for the query to be re-read.
  const [appliedProps, setAppliedProps] = useState<QueryProps|undefined>(queryProps);

  useEffect(() => {
    if (queryProps !== undefined) {
      setAppliedProps(queryProps);
    }
  }, [queryProps]);

  const reportedError = useRef<Error|undefined>(undefined);

  // One report per failure, in the API's own words. The reference is what keeps a re-render from
  // repeating the message the user has already been shown.
  //
  // The toast is the user's report and the console error is the diagnostic a failed or malformed
  // response leaves behind; both are raised under that one reference. The sentence is this page's own
  // and only the failure follows it, so no request address, token or response body reaches the log.
  useEffect(() => {
    if (error === undefined || reportedError.current === error) {
      return;
    }

    reportedError.current = error;
    console.error('The calendar could not load its query', error);
    toast.showApiError(error, t(GENERIC_ERROR_KEY));
  }, [error, t, toast]);

  /*
   * A query the page was pointed at and could not read takes the provisional repair of the address back
   * with it.
   *
   * The id the element's attribute named was written into the URL before it was known to exist, and an
   * address naming a query the API does not have is not an address this page keeps: `replaceState` puts
   * the served one back, so the browser keeps the single entry it had and nothing navigates behind the
   * user's back. The load then stops, which is what keeps the frame empty instead of reading the default
   * query in the place of the one that failed.
   */
  useEffect(() => {
    if (error === undefined || query !== undefined) {
      return;
    }

    const served = servedHref.current;

    if (served === undefined) {
      return;
    }

    servedHref.current = undefined;

    if (window.location.href !== served) {
      window.history.replaceState(window.history.state, '', served);
    }

    setLoadEnded(true);
  }, [error, query]);

  // A document that does arrive is the query the page shows, so a page that had stopped reading starts
  // again from it rather than keeping the frame empty.
  useEffect(() => {
    if (query !== undefined) {
      setLoadEnded(false);
    }
  }, [query]);

  /**
   * The filter edit whose settings are being read: the settings the page applied before it and the
   * address they were shown at, kept until the read of the edited settings has answered.
   */
  const pendingFilterEdit = useRef<{ props:QueryProps|undefined; href:string }|undefined>(undefined);

  const handleFiltersChange = useCallback((next:QueryProps):void => {
    // The edit is applied and reported at once — the filter chip appears and the view reloads — so both
    // the settings it replaces and the address it is written to are recorded before either is touched.
    pendingFilterEdit.current = { props: appliedProps, href: window.location.href };

    // An edit is the user asking for a calendar, which is the something-else a page that stopped reading
    // a load that ended without a document resumes from: the frame it keeps empty is the one the failed
    // query would have filled, not one the user has just asked to see.
    setLoadEnded(false);

    setAppliedProps(next);
    applyQueryProps(next);
    // The URL write alone would leave the events the filter excluded on screen: a `pushState` does not
    // re-trigger the load, so the reload is asked for here.
    refetch();
  }, [appliedProps, refetch]);

  /*
   * A document answered the read of an edit's settings: the page follows it, and there is nothing left
   * of the edit to take back.
   */
  useEffect(() => {
    if (query !== undefined) {
      pendingFilterEdit.current = undefined;
    }
  }, [query]);

  /*
   * A filter edit the API refused is taken back: the settings the page applied before it and the address
   * they were shown at, restored through `replaceState` so no history entry is added and nothing
   * navigates. The refusal reaches the user once, in the API's own words, through the report above; the
   * filter panel keeps the row of the filter that failed, because it holds the edit it reported until a
   * document the edit was not made against replaces it (AAP 0.12.2, "Changing a filter").
   */
  useEffect(() => {
    const pending = pendingFilterEdit.current;

    if (pending === undefined || error === undefined) {
      return;
    }

    pendingFilterEdit.current = undefined;

    if (window.location.href !== pending.href) {
      window.history.replaceState(window.history.state, '', pending.href);
    }

    setAppliedProps(pending.props);
  }, [error]);

  /**
   * Follow the query a save wrote: the page adopts it, and the calendar list is re-read for it.
   *
   * A save that created the query is filed under the module's list of views first, because the list is
   * built from those views and would otherwise answer without the calendar the user just created.
   *
   * The settings the URL carried have become the stored query's own — a save projects them onto the form and
   * the document that answers carries them — so the page renders the document from here on rather than the
   * settings it had applied, which is also what withdraws the save button: that button belongs to settings
   * the URL carries, and the URL carries none once the query has been written.
   *
   * The re-read asks for the document the API answered the write with, which is what brings the stored
   * name into the title, the stored query's relations into the settings menu, and the events the calendar
   * draws in step with the query that was just saved.
   */
  const handleQuerySaved = useCallback((saved?:HalResourceShape):void => {
    const savedQueryId = documentIdOf(saved);
    const shownQueryId = documentIdOf(query);
    // A save that created a query leaves this page's own document behind: the write answered with an
    // identifier the page was not showing, and a calendar the module does not list yet is what it is.
    const created = savedQueryId !== undefined && savedQueryId !== shownQueryId;
    const filed = created
      ? fileQueryUnderCalendarList(saved, savedQueryId).catch((error:unknown) => {
        // The calendar is stored either way, so the failed filing is reported in the API's own words rather
        // than the save being reported as unsuccessful.
        toast.showApiError(error, t(SAVE_FAILURE_KEY));
      })
      : Promise.resolve();

    // The list is re-read once the query is filed, because it is built from the views: asking for it first
    // would answer without the calendar that was just created.
    void filed.then(() => {
      if (savedQueryId !== undefined) {
        adoptSavedQuery(savedQueryId);
        reloadSideMenu(savedQueryId);
      }

      setAppliedProps(undefined);
      setAdoptedQueryId(savedQueryId);
      // The write gives the page a query it has not tried to read yet, so a page that had stopped reading a
      // load that ended without a document reads this one: the save is the something-else that asks for it.
      setLoadEnded(false);

      // A save that wrote the query the page already shows — a rename — leaves the identity where it was, so
      // the new document is asked for here. A save that gave the page an identity it did not have is followed
      // by the load itself: the adopted id is what the request is built from, and a page whose settings were
      // already absent would otherwise render no further and keep the query it replaced.
      if (savedQueryId === undefined || savedQueryId === shownQueryId) {
        refetch();
      }
    });
  }, [query, refetch, t, toast]);

  /**
   * Follow the deletion of the query the page showed.
   *
   * The calendar that was deleted is the page's own address, so there is nothing here left to show: the
   * module's unsaved calendar is, and Rails renders it as its own document. That is the page the replaced
   * view returned to, and it is where the list of calendars is re-read without the deleted entry.
   */
  const handleQueryDeleted = useCallback(():void => {
    navigation.visit(unsavedQueryUrl());
  }, [navigation]);

  // The work package menu a right-click on the calendar opens, held here rather than in the calendar area:
  // the menu belongs to the page, and holding it in this component's state is what makes it close with the
  // page instead of outliving the grid it was opened over.
  const [contextMenu, setContextMenu] = useState<{
    workPackage:ContextMenuWorkPackage;
    anchor:ContextMenuAnchor;
  }|undefined>(undefined);

  /**
   * Open the work package menu where the pointer asked for it.
   *
   * The calendar area hands over the document the right-clicked event draws, so the menu acts on the work
   * package the user sees rather than on one looked up again.
   */
  const handleContextMenu = useCallback((input:{
    workPackage:ContextMenuWorkPackage;
    event:MouseEvent;
  }):void => {
    setContextMenu({
      workPackage: input.workPackage,
      anchor: { x: input.event.clientX, y: input.event.clientY },
    });
  }, []);

  /** Close the work package menu: an item ran, Escape was pressed, or the user pressed outside it. */
  const closeContextMenu = useCallback(():void => {
    setContextMenu(undefined);
  }, []);

  const title = t(TITLE_KEY);
  // The crumb names the view the toolbar names, from the one resolution the chrome applies to both: the
  // stored query's own name once its document has arrived, and the unsaved title until then. The replaced
  // page built its last crumb from `selectedTitle` for this reason (QAF-11, QA-07). `queryTitle` is that
  // one resolution, exported by the chrome that derives the toolbar's own text from it, so the crumb and
  // the toolbar cannot name the page differently.
  const pageTitle = queryTitle(query, title);
  const breadcrumbItems = useMemo<BreadcrumbItem[]>(
    () => calendarBreadcrumbItems(pageTitle, t(CALENDAR_LIST_KEY), project),
    [pageTitle, project, t],
  );

  // Every decision below is read off the document the API answered with; none of them is evaluated here.
  // The query's `update` form is published for every query the server renders a form for, so an absent
  // document — a load still running or one that failed — does not withhold the settings menu, and a save
  // attempted from it reports its own failure through the toast.
  const canUpdateQuery = publishedAction(query, UPDATE_REL) ?? true;
  const canDeleteQuery = publishedAction(query, DELETE_REL);
  const canShareCalendar = publishedAction(query, ICAL_REL);

  // Sharing is offered once the document that decides it has arrived. API v3 answers the query's `icalUrl`
  // relation for the queries it will mint a token for and says nothing before then, so a menu opened
  // during the load could only offer the entry as closed: the replaced page built its entries after the
  // query had loaded, and the press that opens the sharing dialog never fell in that window. Offering the
  // entry from the moment the document exists keeps that order without changing what the document says.
  const shareCalendarOffered = query !== undefined;

  // Whether the calendar has nothing to draw because the query could not be read. The area is told, so it
  // requests neither collection and keeps its grid: an empty calendar frame with the shading and the
  // navigation of a real one, rather than the default window drawn in the place of the query that failed.
  const loadFailed = loadEnded || (error !== undefined && query === undefined);

  /*
   * The settings the area draws with.
   *
   * The page's own state holds the settings an edit produced, and the effect above hands it the ones the query
   * load reports. That state lags the load by the render in which the document arrives, so the load's own
   * value is read here until the state catches up: without it the area would draw one window with no settings
   * at all in that render, which is the request this page must not make.
   */
  const shownProps = appliedProps ?? queryProps;

  /*
   * Whether the settings the area draws with are still being read.
   *
   * A page that names a query — in its path, in the address the element's attribute was written into, or in
   * the id a save adopted — has no settings to hand over until that query's document arrives. The window it
   * would draw without them is the default one, and the settings supersede it the moment they do: the page
   * would read the whole collection twice, the first read superseded before it finished. So the area is told
   * to wait, which it does under the loading state the page already shows, and the first window request the
   * page makes is the one carrying the query's own settings.
   *
   * A page naming no query waits for nothing: it has no settings to wait for, and the default window is what
   * it draws. Neither does a page that already holds settings — an edit of the user's own, or the ones a save
   * left on screen — because those are what the area must keep drawing while a re-read of the query runs.
   */
  const namesAQuery = readUrlState().queryId !== undefined || queryId !== undefined;
  const queryPropsPending = shownProps === undefined && namesAQuery;

  return (
    <PageChrome
      title={title}
      // The calendar's title is a field only for a caller the query's own `updateImmediately` action is
      // published to, and a fixed label for everyone else — the permission the replaced page asked its
      // authorisation service for (`can('query', 'updateImmediately')`, `partitioned-query-space-page.
      // component.ts:237`), which a plain project member is not given. The query's `update` form, which
      // the API publishes to every caller that may render one, gates the settings menu below and decides
      // nothing about the title. Until a document has arrived nothing has stated the permission, so the
      // label stays fixed: that is where the replaced page started as well (`titleEditingEnabled = false`,
      // `wp-calendar-page.component.ts:95`).
      titleEditable={canUpdateQueryImmediately(query)}
      breadcrumbItems={breadcrumbItems}
      query={query}
      queryProps={appliedProps}
      canUpdateQuery={canUpdateQuery}
      canDeleteQuery={canDeleteQuery}
      showCalendarSharing={shareCalendarOffered}
      canShareCalendar={canShareCalendar}
      partition={SPLIT_PARTITION}
      onFiltersChange={handleFiltersChange}
      onQuerySaved={handleQuerySaved}
      onQueryDeleted={handleQueryDeleted}
    >
      {/*
        The placeholder is drawn over the calendar, in the box the two share, rather than above it: the
        grid keeps its place from the first paint, so the placeholder leaving the DOM when the query
        arrives moves nothing (QA7-F6). It still leaves the DOM rather than hiding, which is what the
        calendar's and the planner's specs wait for, and the hook class stays on the node that carries it.
      */}
      <div style={CALENDAR_BODY_STYLE}>
        <CalendarArea
          projectId={project?.id}
          queryProps={shownProps}
          loadFailed={loadFailed}
          queryPropsPending={queryPropsPending}
          onContextMenu={handleContextMenu}
        />
        <div style={LOADING_OVERLAY_STYLE}>
          <LoadingSkeleton loading={isLoading} />
        </div>
      </div>
      {contextMenu === undefined
        ? null
        : (
          // The menu the replaced Angular calendar opened on a right-click, over the document the event
          // draws. It is the same component the planner's cards open, which is what keeps one menu for
          // both planning views: its delete item opens the dialog Rails renders, and Rails performs the
          // write when the user submits it, so the page reloads itself and nothing here refetches.
          <WorkPackageContextMenu
            workPackage={contextMenu.workPackage}
            anchor={contextMenu.anchor}
            onClose={closeContextMenu}
          />
        )}
    </PageChrome>
  );
}

/**
 * The calendar page as the Rails view mounts it.
 *
 * It renders the page's left content column only, and it provides the toast that carries the API's message,
 * which is what the page's own reporting needs. The error boundary that contains a render-time exception to
 * this view belongs to the element host: `op-react-calendar-view` wraps the view in it, supplies the mount's
 * `QueryProvider` and the `PageContextProvider` holding the page Rails rendered — both of which this view
 * requires as ancestors — and adds the `router--calendar` body class the Angular entry point used to add.
 */
export function CalendarView(props:CalendarViewProps):ReactElement {
  return (
    <ToastProvider>
      <CalendarPage {...props} />
    </ToastProvider>
  );
}

