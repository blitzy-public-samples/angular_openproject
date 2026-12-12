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
 * The calendar page: the planning chrome both views share, wrapped around the calendar itself, and the
 * composition root of this folder. Rails renders the page container, the calendars index and the split view, so
 * nothing here rebuilds them, and the filter controls in the chrome stay the registered Angular elements.
 *
 * There is no router, and identity and authorisation stay the server's: Rails owns every URL, the page only
 * reads and writes the query parameters the calendar has always carried, no token is held, nothing is stored,
 * and every permission is read from the query document rather than evaluated here.
 */

export interface CalendarAreaProps {
  projectId?:number | string;

  queryProps?:QueryProps;

  /** Whether the query could not be read: the area draws an empty frame and requests neither collection, so a default window never stands in for the settings the API refused. */
  loadFailed?:boolean;

  /** Whether the settings are still being read: set only for a page naming a saved query, whose document carries them, and the area waits so the first window request carries them. */
  queryPropsPending?:boolean;

  onContextMenu?:(input:{ workPackage:ContextMenuWorkPackage; event:MouseEvent }) => void;
}

export interface CalendarViewProps {
  /** The query id `react_component_tag` wrote into `data-query-id`: the fallback identity, used only when the URL names no query. Where the two disagree the URL wins, because a reload of it has to show the same calendar. */
  queryId?:string;

  /** The element the view is mounted in, when Rails mounted it: its `data-query-id` is read once per mount and written back on a save, so it keeps describing the calendar shown. Absent when the view renders outside an element, as the chrome's own tests mount it. */
  hostElement?:HTMLElement;

  calendar?:ComponentType<CalendarAreaProps>;

  navigation?:NavigationPort;
}

const TITLE_KEY = 'js.calendar.unsaved_title';

const CALENDAR_LIST_KEY = 'js.calendar.label_calendar_plural';

const GENERIC_ERROR_KEY = 'js.error.internal';

const QUERY_PROPS_PARAM = 'query_props';

const QUERY_ID_PARAM = 'query_id';

const UNSAVED_QUERY_SEGMENT = 'new';

/** The path segment the page's query id sits behind: `…/calendars/<id>`, with anything after it kept. */
const CALENDAR_QUERY_SEGMENT = /(\/calendars\/)[^/?]+/;

const QUERY_ID_ATTRIBUTE = 'data-query-id';

const SIDE_MENU_FRAME_ID = 'calendar_sidemenu';
const SIDE_MENU_QUERY_PARAM = 'id';

/** The path segment a split view opens under: a write issued inside one must not add a history entry, because the pane's URL already carries the view state and an extra entry would come back with the pane open. */
const DETAILS_SEGMENT = '/details/';

const SPLIT_PARTITION = '-split';

const UPDATE_REL = 'update';
const DELETE_REL = 'delete';

/** The relation the API publishes only to a caller allowed to write the query, which is what makes the title a field: `PartitionedQuerySpacePageComponent` reads the same action for the title it paints. */
const IMMEDIATE_UPDATE_REL = 'updateImmediately';
const ICAL_REL = 'icalUrl';

const SELF_REL = 'self';

/** The view type the calendar module registers and builds its own list from (`add_view :WorkPackagesCalendar`). */
const CALENDAR_VIEW_TYPE = 'work_packages_calendar';

const SAVE_FAILURE_KEY = 'js.hal.error.general';

/** Where `readUrlState` looks for a calendar's query id: the path segment after `calendars`; a path ending in that segment names no query, which is the only state the element's attribute fills. */
const CALENDAR_QUERY_POSITION = /(?:^|\/)calendars\/?$/;

/** Write a filter edit's settings into the URL as a new history entry: `turbo` in the state makes browser-back run Turbo's restoration visit, and inside a split view, or for an edit that changes nothing, the URL is left untouched. */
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

/** Whether the document publishes `rel` as a followable action, or `undefined` before one arrives: API v3 omits a relation the caller may not act on, and this reads what the server returned rather than evaluating a permission. */
function publishedAction(query:HalResourceShape|undefined, rel:string):boolean|undefined {
  if (query === undefined) {
    return undefined;
  }

  const link = findLink(query, rel);

  return link !== undefined && typeof link.href === 'string' && link.href.trim() !== '';
}

/** Whether the caller may change the query, read from the document alone: `updateImmediately` is published only to a caller allowed to write it, no role is read here, and a document that has not arrived answers `false`, which is the fixed label. */
function canUpdateQueryImmediately(query:HalResourceShape|undefined):boolean {
  return publishedAction(query, IMMEDIATE_UPDATE_REL) === true;
}

function attributeQueryIdPending(attributeQueryId:string|undefined):boolean {
  return attributeQueryId !== undefined
    && readUrlState().queryId === undefined
    && CALENDAR_QUERY_POSITION.test(window.location.pathname);
}

/** Write the attribute's query id into the position `readUrlState` reads, because the load reads the URL and nothing else; `replaceState`, since a repair of the entry is not a step in the user's history. */
function adoptAttributeQueryId(queryId:string):void {
  const url = new URL(window.location.href);

  url.pathname = `${url.pathname.replace(/\/+$/, '')}/${encodeURIComponent(queryId)}`;
  window.history.replaceState(window.history.state, '', url);
}

/** File a saved query under the calendar module's list of views, which is built from the queries a view of its own type points at: without it a calendar created here is stored and yet unlisted. */
async function fileQueryUnderCalendarList(
  saved:HalResourceShape|undefined,
  queryId:string,
):Promise<void> {
  const self = findLink(saved, SELF_REL)?.href;
  const queryHref = typeof self === 'string' && self.trim() !== '' ? self : queryPath(queryId);

  await apiPost(viewsPath(CALENDAR_VIEW_TYPE), { _links: { query: { href: queryHref } } });
}

function documentIdOf(resource:HalResourceShape|undefined):string|undefined {
  const value = (resource as Record<string, unknown>|undefined)?.id;

  if (typeof value === 'string' && value !== '') {
    return value;
  }

  return typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined;
}

/** Take the page to the query a save wrote: the id replaces the path segment, and the settings and the query
 * parameter leave the URL because the document now carries them. A `pushState` rather than a visit, so the
 * notice the save reports survives and browser-back restores the page as Turbo expects. */
export function adoptSavedQuery(queryId:string, location:Location = window.location):void {
  const url = new URL(location.href);

  url.pathname = url.pathname.replace(CALENDAR_QUERY_SEGMENT, `$1${encodeURIComponent(queryId)}`);
  url.searchParams.delete(QUERY_ID_PARAM);
  url.searchParams.delete(QUERY_PROPS_PARAM);

  // A write that leaves the page where it already is — a rename of the stored calendar — adds no entry.
  if (url.href === location.href) {
    return;
  }

  window.history.pushState({ turbo: { restorationIdentifier: crypto.randomUUID() } }, '', url);
}

/** Re-read the Turbo frame Rails renders the calendar list into: it decides its selected entry from the `id` it
 * was requested with, so a calendar created or renamed here reaches the list only by asking the frame again. */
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

export function unsavedQueryUrl(location:Location = window.location):string {
  const url = new URL(location.href);

  url.pathname = url.pathname.replace(CALENDAR_QUERY_SEGMENT, `$1${UNSAVED_QUERY_SEGMENT}`);
  url.search = '';

  return url.href;
}

/** The breadcrumb: project, calendar list, page — or the page alone on a global page. Both links are built on `window.appBasePath`, which is empty on a root deployment. */
function calendarBreadcrumbItems(
  title:string,
  listLabel:string,
  project:{ identifier:string; name:string }|undefined,
):BreadcrumbItem[] {
  const basePath = window.appBasePath ?? '';
  const items:BreadcrumbItem[] = [];

  if (project !== undefined) {
    // The identifier is one path segment and is encoded as such, the way every builder in `api/endpoints.ts`
    // and the planner's own project link encode theirs: a segment never carries a reserved character out of it.
    const projectPath = `${basePath}/projects/${encodeURIComponent(project.identifier)}`;

    items.push({ href: projectPath, text: project.name });
    items.push({ href: `${projectPath}/calendars`, text: listLabel });
  }

  items.push(title);

  return items;
}

/** The box the calendar area and its placeholder share. The placeholder is drawn over the grid rather than above it, so the calendar keeps its place from the first paint and nothing jumps when the node leaves the DOM; `height: 100%` passes the content column's height on unchanged, which is what `op-wp-calendar` sizes itself against. */
const CALENDAR_BODY_STYLE:CSSProperties = { position: 'relative', height: '100%' };

const LOADING_OVERLAY_STYLE:CSSProperties = { position: 'absolute', inset: 0, pointerEvents: 'none' };

/** The calendar page inside its providers. Not exported: `useToast` may only be called beneath the provider `CalendarView` renders, so a failed load is reported one level inside it. */
function CalendarPage({
  queryId,
  hostElement,
  calendar: CalendarArea = FullCalendarView,
  navigation = turboNavigation,
}:CalendarViewProps):ReactElement {
  const { t } = useI18n();
  const { project } = usePageContext();
  const toast = useToast();

  // The address the page was served at, kept for the repair of the element's attribute: a query the API does not
  // have must not become the address the user is left on.
  const servedHref = useRef<string|undefined>(undefined);

  // Whether the page has stopped reading the query it was pointed at: a repair the API answers with no query takes
  // the address back to the served one, so the frame stays empty until something else asks for a query.
  const [loadEnded, setLoadEnded] = useState<boolean>(false);

  // Whether the URL names the query to load: the attribute's id is written into it first.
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
  // and the page names the query it now shows instead of the one the save replaced.
  const [adoptedQueryId, setAdoptedQueryId] = useState<string|undefined>(undefined);

  // A save writes the adopted identity back into the element's attribute, as a JSON string, because the host read
  // it once at mount.
  useEffect(() => {
    if (hostElement !== undefined && adoptedQueryId !== undefined) {
      hostElement.setAttribute(QUERY_ID_ATTRIBUTE, JSON.stringify(adoptedQueryId));
    }
  }, [adoptedQueryId, hostElement]);

  const { query, queryProps, isLoading, error, refetch } = useQueryResource({
    enabled: identitySettled && !loadEnded,
    queryId: adoptedQueryId,
  });

  // The settings the page renders with: the URL's own, and from the moment a filter is edited, that edit's result.
  const [appliedProps, setAppliedProps] = useState<QueryProps|undefined>(queryProps);

  useEffect(() => {
    if (queryProps !== undefined) {
      setAppliedProps(queryProps);
    }
  }, [queryProps]);

  const reportedError = useRef<Error|undefined>(undefined);

  // One report per failure, in the API's own words: the reference keeps a re-render from repeating it, and only the
  // failure is logged, so no request address, token or response body reaches the log.
  useEffect(() => {
    if (error === undefined || reportedError.current === error) {
      return;
    }

    reportedError.current = error;
    console.error('The calendar could not load its query', error);
    toast.showApiError(error, t(GENERIC_ERROR_KEY));
  }, [error, t, toast]);

  // A query that could not be read takes the provisional repair back with it: `replaceState` restores the served
  // address, so the browser keeps its single entry, and the load stops, which keeps the frame empty.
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

  // A document that arrives is the query the page shows, so a page that stopped reading resumes from it.
  useEffect(() => {
    if (query !== undefined) {
      setLoadEnded(false);
    }
  }, [query]);

  const pendingFilterEdit = useRef<{ props:QueryProps|undefined; href:string }|undefined>(undefined);

  const handleFiltersChange = useCallback((next:QueryProps):void => {
    // The edit is applied at once, so what it replaces and the address it was shown at are recorded first.
    pendingFilterEdit.current = { props: appliedProps, href: window.location.href };

    // An edit is the user asking for a calendar, which is the something else a page that stopped reading resumes from.
    setLoadEnded(false);

    setAppliedProps(next);
    applyQueryProps(next);
    // The URL write alone would leave the events the filter excluded on screen: a `pushState` does not
    // re-trigger the load, so the reload is asked for here.
    refetch();
  }, [appliedProps, refetch]);

  // A document answered the read of the edit's settings, so there is nothing left of the edit to take back.
  useEffect(() => {
    if (query !== undefined) {
      pendingFilterEdit.current = undefined;
    }
  }, [query]);

  // A filter edit the API refused is taken back through `replaceState`, so no history entry is added; the filter panel keeps the filter that failed.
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

  /** Follow the query a save wrote: the page adopts it and the list is re-read for it. From here the document is
   * rendered rather than the applied settings, which is what withdraws the save button that belongs to them. */
  const handleQuerySaved = useCallback((saved?:HalResourceShape):void => {
    const savedQueryId = documentIdOf(saved);
    const shownQueryId = documentIdOf(query);
    const created = savedQueryId !== undefined && savedQueryId !== shownQueryId;
    const filed = created
      ? fileQueryUnderCalendarList(saved, savedQueryId).catch((error:unknown) => {
        // The calendar is stored either way, so the failed filing is reported rather than the save.
        toast.showApiError(error, t(SAVE_FAILURE_KEY));
      })
      : Promise.resolve();

    void filed.then(() => {
      if (savedQueryId !== undefined) {
        adoptSavedQuery(savedQueryId);
        reloadSideMenu(savedQueryId);
      }

      setAppliedProps(undefined);
      setAdoptedQueryId(savedQueryId);
      // The write gives the page a query it has not read yet, so a page that had stopped reading resumes.
      setLoadEnded(false);

      // A rename leaves the identity where it was, so the new document is asked for here; an identity the page did
      // not have is followed by the load itself, which builds its request from the adopted id.
      if (savedQueryId === undefined || savedQueryId === shownQueryId) {
        refetch();
      }
    });
  }, [query, refetch, t, toast]);

  /** Follow the deletion of the query the page showed: the module's unsaved calendar, which Rails renders as its own document, is what the page returns to. */
  const handleQueryDeleted = useCallback(():void => {
    navigation.visit(unsavedQueryUrl());
  }, [navigation]);

  // The work package menu a right-click opens, held here so it closes with the page instead of outliving the grid.
  const [contextMenu, setContextMenu] = useState<{
    workPackage:ContextMenuWorkPackage;
    anchor:ContextMenuAnchor;
  }|undefined>(undefined);

  /** Open the work package menu on the document the right-clicked event draws. */
  const handleContextMenu = useCallback((input:{
    workPackage:ContextMenuWorkPackage;
    event:MouseEvent;
  }):void => {
    setContextMenu({
      workPackage: input.workPackage,
      anchor: { x: input.event.clientX, y: input.event.clientY },
    });
  }, []);

  const closeContextMenu = useCallback(():void => {
    setContextMenu(undefined);
  }, []);

  const title = t(TITLE_KEY);
  // The crumb names the view the toolbar names, from the one `queryTitle` resolution the chrome applies to
  // both, so the crumb and the toolbar cannot name the page differently.
  const pageTitle = queryTitle(query, title);
  const breadcrumbItems = useMemo<BreadcrumbItem[]>(
    () => calendarBreadcrumbItems(pageTitle, t(CALENDAR_LIST_KEY), project),
    [pageTitle, project, t],
  );

  // Every decision below is read off the document the API answered with; none is evaluated here. The `update`
  // form is published for every query the server renders a form for, so an absent document withholds nothing.
  const canUpdateQuery = publishedAction(query, UPDATE_REL) ?? true;
  const canDeleteQuery = publishedAction(query, DELETE_REL);
  const canShareCalendar = publishedAction(query, ICAL_REL);

  // Offered once the document that decides it has arrived: `icalUrl` is published only for the queries the API
  // will mint a token for, so a menu opened during the load could only offer the entry as closed.
  const shareCalendarOffered = query !== undefined;

  // Whether the calendar has nothing to draw because the query could not be read: the area keeps its grid and
  // requests neither collection.
  const loadFailed = loadEnded || (error !== undefined && query === undefined);

  // The settings the area draws with: the state holds an edit's result, and the load's own value is read until it
  // catches up, so no render draws a window with no settings.
  const shownProps = appliedProps ?? queryProps;

  // Whether the settings are still being read: a page naming a query has none until its document arrives, so the
  // area waits and the first window request the page makes is the one carrying them. A page naming no query, or
  // one already holding settings, waits for nothing.
  const namesAQuery = readUrlState().queryId !== undefined || queryId !== undefined;
  const queryPropsPending = shownProps === undefined && namesAQuery;

  return (
    <PageChrome
      title={title}
      // The calendar's title is a field only for a caller the query's own `updateImmediately` action is published
      // to, and a fixed label for everyone else: the permission `PartitionedQuerySpacePageComponent` reads for the
      // title it paints. The `update` form gates the settings menu and decides nothing here; until a document has
      // arrived the label stays fixed.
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
        The placeholder leaves the DOM rather than hiding, which is what the calendar's and the planner's specs
        wait for, and the hook class stays on the node that carries it.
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
          // The same component the planner's cards open, which keeps one menu for both views; its delete item opens
          // the dialog Rails renders, so nothing here refetches.
          <WorkPackageContextMenu
            workPackage={contextMenu.workPackage}
            anchor={contextMenu.anchor}
            onClose={closeContextMenu}
          />
        )}
    </PageChrome>
  );
}

/** The calendar page as the Rails view mounts it: the left content column only, with the toast its own reporting
 * needs. The error boundary belongs to the element host, which supplies the providers this view requires as
 * ancestors and adds the `router--calendar` body class the page's calendar styling hangs off. */
export function CalendarView(props:CalendarViewProps):ReactElement {
  return (
    <ToastProvider>
      <CalendarPage {...props} />
    </ToastProvider>
  );
}

