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

import {
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import type { ReactElement } from 'react';

import { apiGet } from '../api/client';
import { encodeFilters, principalsPath } from '../api/endpoints';
import { extractCollection, findLink } from '../api/hal';
import type { HalResourceShape } from '../api/hal';
import type { BreadcrumbItem } from '../chrome/Breadcrumb';
import { PageChrome } from '../chrome/PageChrome';
import type { ViewPartition } from '../chrome/PageChrome';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { ToastProvider, useToast } from '../components/Toast';
import { usePageContext } from '../context/pageContext';
import type { PageContext } from '../context/pageContext';
import { translate, useI18n } from '../i18n/useI18n';
import { useQueryResource } from '../query/useQueryResource';
import { serializeQueryProps } from '../query/useQueryProps';
import type { QueryProps } from '../query/useQueryProps';
import { openFullView, useUrlState, visitSplitView } from '../query/useUrlState';
import { useQuery, useQueryClient } from '../state/QueryProvider';
import { queryKeys } from '../state/keys';
import { WORK_PACKAGES_FAMILY_KEY } from '../work-packages/useWorkPackageDateChange';
import { ASSIGNEE_FILTER_NAME, useAssigneeFilterSave } from './AddAssignee';
import type { PlannerPrincipal } from './AddAssignee';
import { useSplitViewRefresh } from '../calendar/useSplitViewRefresh';
import { AddExistingPane } from './AddExistingPane';
import { Planner } from './Planner';
import { ViewSelectMenu } from './ViewSelectMenu';
import { DEFAULT_PLANNER_VIEW, PLANNER_VIEW_KEYS, createPlannerViewOptions } from './plannerOptions';
import type { TeamPlannerViewKey } from './plannerOptions';

/*
 * The Team Planner page: the composition root the element host renders.
 *
 * It replaces `team-planner/page/team-planner-page.component.ts` — the chrome configuration — and the
 * outer grid of `team-planner/planner/team-planner.component.html`, which is where the add-existing
 * toggle, the add-existing pane and the view select sit beside the calendar. The body of the planner
 * (the resource timeline, its lanes, its drag, resize and drop writes) belongs to `./Planner`; this
 * file owns what stands around it.
 *
 * DOM contract. The team planner's page object drives these hooks, and the recorded Rails feature
 * specs may not be edited, so they are as much the file's public surface as its exports:
 *
 *   .op-team-planner[.op-team-planner_with_left_side_pane]        the grid the calendar sits in
 *   [data-test-selector="op-team-planner--add-existing-toggle"]   the pane's toggle button
 *   [data-test-selector="op-team-planner--view-select-dropdown"]  the view select trigger
 *   .editable-toolbar-title--input, #work-packages-settings-button,
 *   #settingsDropdown, .work-packages--filters-optional-container  the chrome's own, from `PageChrome`
 *
 * Reach. Everything is read through `../api/client`, which takes the page's CSRF token per request:
 * the query and its form (endpoints 1-4, through `useQueryResource` and the chrome) and the
 * principals the `assignee` filter names (endpoint 11), which are resolved into lanes here. The
 * working week, the non-working days and the work packages of a window belong to `./Planner`.
 *
 * Identity. Nothing is read from a store and nothing is written to one: the project and the locale
 * come from the page context Rails rendered, permissions arrive as the query document's own links,
 * and this file evaluates none of them.
 *
 * Content safety. Every string — the query name, a principal's name, an API message — reaches the
 * DOM as a JSX child or as an attribute React escapes. Nothing here builds markup.
 */

/**
 * The filters the planner models as lanes or derives itself, so its filter panel never offers them.
 *
 * The list is the one the Angular page pushed into the filter service's hidden set; the panel adds
 * its own fixed entries to it and cannot remove one.
 */
export const TEAM_PLANNER_HIDDEN_FILTERS = [
  'assignee',
  'startDate',
  'dueDate',
  'memberOfGroup',
  'assignedToRole',
  'assigneeOrGroup',
  'project',
] as const;

/** The hidden list as the chrome's props declare it, built once so its identity never changes. */
const HIDDEN_FILTERS:string[] = [...TEAM_PLANNER_HIDDEN_FILTERS];

/** The planner always opens in the split view its pages are laid out for. */
const PARTITION:ViewPartition = '-split';

/** The width below which the planner drops its side controls, as `DeviceService#isMobile` counts it. */
const MOBILE_WIDTH_THRESHOLD = 544;

/** The planner's grid, and the modifier the open add-existing pane adds to it. */
const CONTAINER_CLASSES = 'op-team-planner';
const CONTAINER_WITH_PANE_CLASS = 'op-team-planner_with_left_side_pane';

/** The toggle of the add-existing pane, and the modifier it carries while the pane is open. */
const ADD_EXISTING_TOGGLE_CLASSES = 'button op-team-planner--add-existing-toggle';
const ADD_EXISTING_TOGGLE_ACTIVE_CLASS = '-active';
const ADD_EXISTING_ICON_CLASSES = 'icon-add button--icon';
const ADD_EXISTING_TEXT_CLASSES = 'button--text';
const ADD_EXISTING_SELECTOR = 'op-team-planner--add-existing-toggle';

/** The URL parameters the planner reads and writes, spelled as the Rails routes do. */
const QUERY_PROPS_PARAM = 'query_props';
const QUERY_ID_PARAM = 'query_id';
const PROJECTS_SEGMENT = 'projects';
const TEAM_PLANNERS_SEGMENT = 'team_planners';
/** The placeholder path segment a planner that was never saved is addressed by. */
const UNSAVED_QUERY_SEGMENT = 'new';

/** The `id` filter the principal lookup narrows with, and the page size that keeps it to one page. */
const ID_FILTER_NAME = 'id';
const PRINCIPAL_FILTER_OPERATOR = '=';
const PRINCIPAL_PAGE_SIZE = -1;

/** The strings this page renders: the planner's own keys, and the API's failure fallback. */
const UNSAVED_TITLE_KEY = 'js.team_planner.unsaved_title';
const TEAM_PLANNERS_LABEL_KEY = 'js.team_planner.label_team_planner_plural';
const ADD_EXISTING_KEY = 'js.team_planner.add_existing';
const ADD_EXISTING_TITLE_KEY = 'js.team_planner.add_existing_title';
const FAILURE_KEY = 'js.hal.error.general';

/**
 * The settings the planner renders with while its URL carries none, which is the state every planner
 * page opens in: its own query id, or the unsaved placeholder, and no settings beside it.
 *
 * They are the replaced planner's defaults (`OpWorkPackagesCalendarService#defaultQueryProps`): every
 * status, so the closed work packages a team planner shows stay on the timeline, and the collection the
 * timeline reads in id order. The window is not among them, because the view decides it from the
 * timeline and replaces it on the one request it sends.
 *
 * The page's `default` query is not these settings. That document is the table's, and it filters to open
 * work packages, which no team planner has ever applied; reading the badge and the writes from it hid a
 * closed card the replaced page drew and counted a filter the timeline did not use.
 */
const PLANNER_DEFAULT_PROPS:QueryProps = {
  c: ['id'],
  t: 'id:asc',
  f: [{ n: 'status', o: '*', v: [] }],
  dr: 'cards',
  hi: false,
};

/**
 * Whether the query the view shows may be changed by the user, read from the document alone.
 *
 * The API publishes `updateImmediately` only to a caller allowed to create or update the query, and
 * omits it otherwise, so the link's presence is the whole answer. Nothing here reads a role, asks an
 * authorisation service or infers a permission from anything else.
 */
export function canUpdateQueryFrom(query:HalResourceShape|undefined):boolean {
  return findLink(query, 'updateImmediately') !== undefined;
}

/** The path prefix the application is mounted under, which every link on the page carries. */
function appBasePath():string {
  return window.appBasePath ?? '';
}

/** The project the page belongs to, as the identity the page context carries. */
type ProjectIdentity = NonNullable<PageContext['project']>;

/** The project's own page. */
function projectHrefOf(project:ProjectIdentity):string {
  return `${appBasePath()}/${PROJECTS_SEGMENT}/${encodeURIComponent(project.identifier)}`;
}

/** The project's team planner index, which is the list this planner was opened from. */
function plannerIndexHrefOf(project:ProjectIdentity):string {
  return `${projectHrefOf(project)}/${TEAM_PLANNERS_SEGMENT}`;
}

/**
 * The page's crumbs: the project, the team planners of that project, and the planner itself.
 *
 * The two hrefs are derived from the project identity the server rendered — never spelled as a path
 * of this module's own — and `path` overrides the index link for a caller that already knows it. A
 * planner outside any project has no project crumb to point at and no index it was opened from, so
 * its crumb list starts, and ends, at the page itself rather than linking somewhere invented.
 *
 * The last crumb is the bare title, which `Breadcrumb` renders as the page the user is on: not a
 * link, marked `aria-current="page"`.
 */
export function breadcrumbItemsFor(context:PageContext, title:string, path?:string):BreadcrumbItem[] {
  const { project } = context;

  if (project === undefined) {
    return [title];
  }

  const projectName = project.name !== '' ? project.name : project.identifier;

  return [
    { href: projectHrefOf(project), text: projectName },
    { href: path ?? plannerIndexHrefOf(project), text: translate(TEAM_PLANNERS_LABEL_KEY) },
    title,
  ];
}

/** The object view of a value, for reading a document whose shape is not known yet. */
function asRecord(value:unknown):Record<string, unknown>|undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** A non-empty string field of a document, or `undefined` when it carries anything else there. */
function textOf(document:unknown, key:string):string|undefined {
  const value = asRecord(document)?.[key];

  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** The identifier of a stored document, or `undefined` when it carries none. */
function documentIdOf(document:unknown):string|undefined {
  const value = asRecord(document)?.id;

  if (typeof value === 'string' && value !== '') {
    return value;
  }

  return typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined;
}

/** The last path segment of an href, which is how a payload names a resource a filter holds. */
function lastSegmentOf(href:string):string {
  const segments = href.split('?')[0].split('#')[0].split('/').filter((segment) => segment !== '');
  const segment = segments.length === 0 ? '' : segments[segments.length - 1];

  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * The identifier one value of an `assignee` filter names.
 *
 * The same list reaches the view in three shapes depending on where it was read: the ids
 * `query_props` carries, the link objects a HAL document publishes for a principal filter, and bare
 * hrefs. All three name the same principal, so all three are read here rather than at each call site.
 */
function valueIdOf(value:unknown):string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }

  if (typeof value !== 'string') {
    const href = textOf(value, 'href');

    if (href !== undefined) {
      return lastSegmentOf(href);
    }

    return documentIdOf(value) ?? '';
  }

  return value.includes('/') ? lastSegmentOf(value) : value;
}

/** The distinct identifiers a filter's values name, in the order they were written. */
function distinctIdsOf(raw:unknown):string[] {
  const values = Array.isArray(raw) ? raw : [];
  const ids = values.map((value) => valueIdOf(value)).filter((id) => id !== '');

  return [...new Set(ids)];
}

/**
 * The filter documents a query document carries, or none while the query has not loaded.
 *
 * The filters are a top-level array of the document (`QueryRepresenter#filters`), not an embedded
 * collection, so a reader that looked under `_embedded` would find none of them.
 */
function queryFiltersOf(query:HalResourceShape|undefined):unknown[] {
  const filters = asRecord(query)?.filters;

  return Array.isArray(filters) ? filters : [];
}

/**
 * The filter a filter document stands for, named the way the API names it.
 *
 * That is the last segment of its `filter` link (`/api/v3/queries/filters/assigned_to_id` ->
 * `assigned_to_id`); its `name` member is the label the filter is shown under, translated per locale,
 * and is only a fallback for a document that carries no link.
 */
function filterNameOf(document:unknown):string {
  const href = textOf(asRecord(asRecord(document)?._links)?.filter, 'href');

  if (href !== undefined) {
    return lastSegmentOf(href);
  }

  return textOf(document, 'name') ?? '';
}

/**
 * The values of the named filter of the query document.
 *
 * A filter whose values are resources — the `assignee` filter among them — publishes them as links
 * rather than as a `values` property, so both places are read and the caller never has to know which
 * kind of filter it asked for.
 */
function documentFilterValuesOf(query:HalResourceShape|undefined, name:string):unknown[] {
  const document = queryFiltersOf(query).find((filter) => filterNameOf(filter) === name);
  const record = asRecord(document);
  const values = record?.values;

  if (Array.isArray(values)) {
    return values;
  }

  const linked = asRecord(record?._links)?.values;

  return Array.isArray(linked) ? linked : [];
}

/**
 * The names the planner's lane filter is stored under: the one this view writes, and the one a query
 * saved before the rename carries.
 */
const ASSIGNEE_FILTER_NAMES:string[] = [ASSIGNEE_FILTER_NAME, 'assigned_to_id'];

/**
 * The principals the planner draws lanes for: the ids its `assignee` filter names.
 *
 * The filter is read from the settings the URL carries when it carries them, and from the query
 * document otherwise, because a saved planner opened without `query_props` names its assignees only
 * in the document. A stored query names the filter `assignee`, and older queries name the same filter
 * `assigned_to_id`; the replaced planner read both through its filter model, so both are read here.
 */
function assigneeIdsOf(props:QueryProps|undefined, query:HalResourceShape|undefined):string[] {
  const filter = props?.f?.find((candidate) => ASSIGNEE_FILTER_NAMES.includes(candidate.n));

  if (filter !== undefined) {
    return distinctIdsOf(filter.v);
  }

  const stored = ASSIGNEE_FILTER_NAMES
    .map((name) => documentFilterValuesOf(query, name))
    .find((values) => values.length > 0);

  return distinctIdsOf(stored ?? []);
}

/** One principal in the three fields a lane needs, or `undefined` when the answer names none. */
function principalOf(document:unknown):PlannerPrincipal|undefined {
  const record = asRecord(document);
  const id = documentIdOf(record);
  const href = textOf(asRecord(record?._links)?.self, 'href');

  if (id === undefined || href === undefined) {
    return undefined;
  }

  return { id, href, name: textOf(record, 'name') ?? '' };
}

/** The principals a `/api/v3/principals` answer carries, in the order the API wrote them. */
function readPrincipals(collection:unknown):PlannerPrincipal[] {
  return extractCollection<unknown>(collection)
    .map((document) => principalOf(document))
    .filter((principal):principal is PlannerPrincipal => principal !== undefined);
}

/**
 * Whether the API already stores the query the view shows.
 *
 * The test the replaced page applies: a document without an identifier, or with the placeholder one a
 * query carries before it is created, has nothing to write to and can only be saved under a name.
 */
function isPersistedQuery(query:HalResourceShape|undefined):boolean {
  const id = documentIdOf(query);

  return id !== undefined && id !== UNSAVED_QUERY_SEGMENT;
}

/** The title the chrome shows: the stored query's name, or the unsaved planner's own. */
function titleOf(query:HalResourceShape|undefined, unsavedTitle:string):string {
  if (!isPersistedQuery(query)) {
    return unsavedTitle;
  }

  return textOf(query, 'name') ?? unsavedTitle;
}

/** The `cview` the URL names, narrowed to a view this planner registers. */
function plannerViewOf(raw:string|undefined):TeamPlannerViewKey {
  const match = PLANNER_VIEW_KEYS.find((key) => key === raw);

  return match ?? DEFAULT_PLANNER_VIEW;
}

/**
 * Whether the page is narrow enough for the planner to drop its side controls.
 *
 * `window.innerWidth < 544` is the test `DeviceService#isMobile` applied; the listener exists so a
 * window that is resized follows it, and it is removed with the view that added it.
 */
function useIsMobile():boolean {
  const [isMobile, setIsMobile] = useState(() => window.innerWidth < MOBILE_WIDTH_THRESHOLD);

  useEffect(() => {
    const handleResize = ():void => {
      setIsMobile(window.innerWidth < MOBILE_WIDTH_THRESHOLD);
    };

    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  return isMobile;
}

/**
 * Record a URL the view navigated to as a history entry.
 *
 * The `turbo` state key is the shape `setViewState` writes for `cdate` and `cview`: it is what makes
 * browser-back trigger Turbo's restoration visit, which reloads the page and re-mounts the element to
 * read the URL again. A plain state would change that history behaviour silently.
 */
function pushUrl(url:URL):void {
  window.history.pushState({ turbo: { restorationIdentifier: crypto.randomUUID() } }, '', url);
}

/** The current address with the given parameters removed, ready to be written. */
function urlWithout(url:URL, ...params:string[]):URL {
  params.forEach((param) => url.searchParams.delete(param));

  return url;
}

/** The current address with its last path segment replaced. */
function urlWithLastSegment(url:URL, segment:string):URL {
  url.pathname = url.pathname.replace(/\/[^/]+$/, `/${encodeURIComponent(segment)}`);

  return url;
}

/**
 * Report a failure once, and once only per failing value.
 *
 * A rejected request is not a render failure: the view reports the API's own wording and keeps
 * rendering, so a query the API refused is a toast rather than a blank planner.
 */
function useReportedFailure(error:unknown, report:(failure:unknown) => void):void {
  const reported = useRef<unknown>(undefined);

  useEffect(() => {
    if (error === undefined || error === null || reported.current === error) {
      return;
    }

    reported.current = error;
    report(error);
  }, [error, report]);
}

/**
 * The Team Planner, mounted by the `op-react-team-planner-view` element host.
 *
 * It takes no props: the element carries none, and everything the page renders is read from the URL,
 * the page context Rails rendered and the API. The boundary and the toast provider stand outermost so
 * that this view is a complete page on its own — a render-time exception is contained to the view and
 * a message has somewhere to go — and the host composes the query client and the page context above
 * them.
 */
export function TeamPlannerView():ReactElement {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <TeamPlannerScreen />
      </ToastProvider>
    </ErrorBoundary>
  );
}

/** The planner itself, rendered inside the providers `TeamPlannerView` installs. */
function TeamPlannerScreen():ReactElement {
  const { t } = useI18n();
  const toast = useToast();
  const pageContext = usePageContext();
  const { project } = pageContext;

  // The value is never read: writing it re-renders the view, which is how `useQueryResource` sees a
  // URL this page wrote itself. Its own state follows `popstate` only.
  const [, setUrlRevision] = useState(0);
  const [showAddExisting, setShowAddExisting] = useState(false);
  const [showAddAssigneeLane, setShowAddAssigneeLane] = useState(false);
  const isMobile = useIsMobile();
  const { cview } = useUrlState();
  const [currentView, setCurrentView] = useState<TeamPlannerViewKey>(() => plannerViewOf(cview));
  /*
   * The work packages the timeline draws, as the planner reports them. The "add existing" pane offers
   * what is not on the planner yet, and only the body knows what that is: the replaced pane subtracted
   * the ids the query space had rendered from its own search results.
   */
  const [renderedWorkPackageIds, setRenderedWorkPackageIds] = useState<string[]>([]);

  const {
    query, queryProps, isLoading, error, refetch,
  } = useQueryResource();

  /*
   * Re-read the work packages the timeline draws whenever the split pane beside the planner loads.
   *
   * Creating a work package from a dragged day range, or closing one after an edit, changes that set
   * while the planner has neither issued a request nor been re-mounted -- the pane is a Turbo frame,
   * and the request behind the list belongs to the timeline, so nothing about the frame reaches it.
   * Without this the work package the user just created never appears; the replaced page answered the
   * same situation by re-reading on every query refresh.
   */
  const queryClient = useQueryClient();
  const refreshWorkPackages = useCallback(():void => {
    void queryClient.invalidateQueries({ queryKey: WORK_PACKAGES_FAMILY_KEY });
  }, [queryClient]);

  useSplitViewRefresh(refreshWorkPackages);

  const projectId = project?.id;
  const unsavedTitle = t(UNSAVED_TITLE_KEY);
  const title = titleOf(query, unsavedTitle);

  /*
   * Whether the view may be changed.
   *
   * The query document's `updateImmediately` link is the only source, and until a document has loaded
   * nothing has stated the permission either way: the unsaved planner (`/team_planners/new`) reads the
   * project's default query, which publishes that link for a user who may create one, and it is the
   * page its title field and "Add assignee" controls are recorded against. Those controls are
   * therefore offered until a document withholds the link, and a write the API refuses is reported in
   * its own words and rolled back by the write path. No role is read and no permission is evaluated
   * here.
   */
  // A read still in flight is not a document that withheld the link: the unsaved planner's own read
  // states the permission a moment after it is issued, and the field it is recorded against would
  // flicker in and out of editability on every reload. The write path does not depend on this flag --
  // it reports the change the page shows and lets the API answer -- so the controls follow the last
  // document that arrived.
  const canUpdateQuery = canUpdateQueryFrom(query) || (query === undefined && !isLoading);
  /*
   * The settings the view renders, the toolbar counts and every write builds on. A URL that carries
   * `query_props` states them itself; one that carries only a query id does not, and the planner then
   * renders with its own defaults -- the settings the replaced page opened the same URL with -- so the
   * badge, the filter panel and the assignee write all describe the set the timeline is drawing.
   */
  const effectiveQueryProps = queryProps ?? PLANNER_DEFAULT_PROPS;

  const breadcrumbItems = useMemo(
    () => breadcrumbItemsFor(pageContext, title),
    [pageContext, title],
  );

  // The five view definitions the select menu labels its trigger and its entries with. Built once per
  // locale, so the menu and the calendar cannot disagree about a view's text.
  const views = useMemo(() => createPlannerViewOptions(t), [t]);

  /* The `assignee` filter resolved into the lanes the planner draws. */
  const assigneeIds = useMemo(() => assigneeIdsOf(queryProps, query), [queryProps, query]);
  const principalsRequest = useQuery({
    queryKey: queryKeys.principals(assigneeIds.join(',')),
    queryFn: ({ signal }) => apiGet<unknown>(
      principalsPath({
        filters: encodeFilters([[ID_FILTER_NAME, PRINCIPAL_FILTER_OPERATOR, assigneeIds]]),
        pageSize: PRINCIPAL_PAGE_SIZE,
      }),
      { signal },
    ),
    enabled: assigneeIds.length > 0,
    retry: false,
  });
  const principals = useMemo(() => readPrincipals(principalsRequest.data), [principalsRequest.data]);

  /*
   * Record a URL this page navigated to, then re-read what the address now names.
   *
   * Re-rendering is what makes the query hook read the URL again, which is the whole of the write for
   * the settings a filter edit, the project include or a search produces. A write that left the
   * address exactly as it was — a save that changed nothing but what the API stores — re-reads the
   * query it already holds instead, so the view shows the document the write answered with.
   */
  const navigateTo = useCallback((url:URL):void => {
    const addressBefore = window.location.href;

    pushUrl(url);
    setUrlRevision((revision) => revision + 1);

    if (window.location.href === addressBefore) {
      refetch();
    }
  }, [refetch]);

  /*
   * The one URL write outside `useUrlState`, which owns `cdate` and `cview` alone: a filter edit,
   * a project include or a search changes the settings the view renders, and those travel in
   * `query_props`.
   */
  const writeQueryProps = useCallback((next:QueryProps):void => {
    const url = new URL(window.location.href);
    url.searchParams.set(QUERY_PROPS_PARAM, serializeQueryProps(next));
    navigateTo(url);
  }, [navigateTo]);

  /*
   * Follow a query the API stored, the way the replaced page followed one: to the saved query itself,
   * with the settings it was just saved with no longer in the URL.
   */
  const followSavedQuery = useCallback((saved:HalResourceShape):void => {
    const id = documentIdOf(saved);

    // A document with no identifier addresses nothing, and the write path has already reported what
    // the save answered with; there is no view to follow it to.
    if (id === undefined) {
      return;
    }

    const url = urlWithout(urlWithLastSegment(new URL(window.location.href), id), QUERY_PROPS_PARAM, QUERY_ID_PARAM);

    navigateTo(url);
  }, [navigateTo]);

  /* A destroyed query leaves the module's default planner, which is the unsaved one the page opened on. */
  const followDefaultPlanner = useCallback(():void => {
    const url = urlWithout(
      urlWithLastSegment(new URL(window.location.href), UNSAVED_QUERY_SEGMENT),
      QUERY_PROPS_PARAM,
      QUERY_ID_PARAM,
    );

    navigateTo(url);
  }, [navigateTo]);

  /* The assignee write path: optimistic, saved through the query form, reverted with the API's message. */
  const { addAssignee, removeAssignee } = useAssigneeFilterSave({
    query,
    queryProps:effectiveQueryProps,
    queryName:title,
    canUpdateQuery,
    onChange:writeQueryProps,
  });

  /*
   * The assignee changes need no read of their own: the write path applies the new settings before the
   * server answers — and puts the previous ones back when it refuses — which is the URL write that
   * re-reads the query.
   */
  const handleAddAssignee = useCallback((principal:PlannerPrincipal):void => {
    // The lane that searched for an assignee closes with the principal it reported, as the replaced
    // planner closed it, so the planner is left showing the lanes it now holds.
    setShowAddAssigneeLane(false);
    void addAssignee(principal);
  }, [addAssignee]);

  const handleRemoveAssignee = useCallback((href:string):void => {
    void removeAssignee(href);
  }, [removeAssignee]);

  const openWorkPackage = useCallback((workPackageId:string, mode:'split' | 'full'):void => {
    if (mode === 'full') {
      openFullView(workPackageId);

      return;
    }

    visitSplitView(workPackageId);
  }, []);

  const openWorkPackageInSplitView = useCallback((workPackageId:string):void => {
    visitSplitView(workPackageId);
  }, []);

  const showAddAssignee = useCallback(():void => {
    setShowAddAssigneeLane(true);
  }, []);

  const toggleAddExisting = useCallback(():void => {
    setShowAddExisting((open) => !open);
  }, []);

  const reportQueryFailure = useCallback((failure:unknown):void => {
    toast.showApiError(failure, t(FAILURE_KEY));
  }, [t, toast]);

  useReportedFailure(error, reportQueryFailure);
  useReportedFailure(principalsRequest.error, reportQueryFailure);

  /*
   * The URL is the view state: a back or forward navigation restores the view the page was left in,
   * which is what the `cview` this hook re-reads on `popstate` carries. The calendar reports its own
   * view changes back through `setViewState`, which writes nothing while the pair already matches.
   */
  useEffect(() => {
    setCurrentView(plannerViewOf(cview));
  }, [cview]);

  const containerClasses = showAddExisting
    ? `${CONTAINER_CLASSES} ${CONTAINER_WITH_PANE_CLASS}`
    : CONTAINER_CLASSES;
  const toggleClasses = showAddExisting
    ? `${ADD_EXISTING_TOGGLE_CLASSES} ${ADD_EXISTING_TOGGLE_ACTIVE_CLASS}`
    : ADD_EXISTING_TOGGLE_CLASSES;

  return (
    <PageChrome
      title={title}
      titleEditable={canUpdateQuery}
      breadcrumbItems={breadcrumbItems}
      query={query}
      queryProps={queryProps}
      hiddenFilters={HIDDEN_FILTERS}
      canUpdateQuery={canUpdateQuery}
      canDeleteQuery={false}
      showCalendarSharing={false}
      canShareCalendar={false}
      partition={PARTITION}
      onFiltersChange={writeQueryProps}
      onQuerySaved={followSavedQuery}
      onQueryDeleted={followDefaultPlanner}
    >
      <div className={containerClasses}>
        {/*
          The side controls belong to the desktop layout: the replaced template rendered them only while
          the device was not mobile, and a narrow screen keeps the timeline alone.
        */}
        {isMobile
          ? null
          : (
            <>
              <button
                type="button"
                className={toggleClasses}
                title={t(ADD_EXISTING_TITLE_KEY)}
                data-test-selector={ADD_EXISTING_SELECTOR}
                data-tour-selector={ADD_EXISTING_SELECTOR}
                onClick={toggleAddExisting}
              >
                {/* Decorative: the button is named by its title and its own text. */}
                <span className={ADD_EXISTING_ICON_CLASSES} aria-hidden="true" />
                <span className={ADD_EXISTING_TEXT_CLASSES}>{t(ADD_EXISTING_KEY)}</span>
              </button>

              {showAddExisting
                ? (
                  <AddExistingPane
                    query={query}
                    queryProps={effectiveQueryProps}
                    projectId={projectId}
                    excludedWorkPackageIds={renderedWorkPackageIds}
                    onOpenWorkPackage={openWorkPackageInSplitView}
                  />
                )
                : null}

              <ViewSelectMenu views={views} currentView={currentView} onViewChange={setCurrentView} />
            </>
          )}

        <Planner
          query={query}
          queryProps={queryProps}
          projectId={projectId}
          principals={principals}
          currentView={currentView}
          showAddAssigneeLane={showAddAssigneeLane}
          isMobile={isMobile}
          onShowAddAssignee={showAddAssignee}
          onAddAssignee={handleAddAssignee}
          onRemoveAssignee={handleRemoveAssignee}
          onOpenWorkPackage={openWorkPackage}
          onRenderedWorkPackagesChange={setRenderedWorkPackageIds}
        />
      </div>
    </PageChrome>
  );
}

