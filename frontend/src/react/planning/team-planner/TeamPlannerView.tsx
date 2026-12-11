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
import { isHalApiError, messageFor } from '../api/errors';
import { encodeFilters, principalsPath } from '../api/endpoints';
import { extractCollection, findLink } from '../api/hal';
import type { HalResourceShape } from '../api/hal';
import type { BreadcrumbItem } from '../chrome/Breadcrumb';
import { PageChrome } from '../chrome/PageChrome';
import type { ViewPartition } from '../chrome/PageChrome';
import { ToastProvider, useToast } from '../components/Toast';
import { usePageContext } from '../context/pageContext';
import type { PageContext } from '../context/pageContext';
import { translate, useI18n } from '../i18n/useI18n';
import { useQueryResource } from '../query/useQueryResource';
import { serializeQueryProps } from '../query/useQueryProps';
import type { QueryProps, QueryPropsFilter } from '../query/useQueryProps';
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
 * The Team Planner page: the composition root the `op-react-team-planner-view` element host renders. It replaces
 * the chrome configuration of `team-planner-page.component.ts` and the outer grid of `team-planner.component.html`;
 * the timeline, its lanes and its writes belong to `./Planner`, and the element host composes the query client and
 * page context and contains failures, so `ToastProvider` is the only provider added here. DOM contract: the team
 * planner page object drives `.op-team-planner[.op-team-planner_with_left_side_pane]`,
 * `[data-test-selector="op-team-planner--add-existing-toggle"]` and
 * `[data-test-selector="op-team-planner--view-select-dropdown"]`, and the chrome's own
 * `.editable-toolbar-title--input`, `#work-packages-settings-button`, `#settingsDropdown` and
 * `.work-packages--filters-optional-container` come from `PageChrome`; the recorded Rails feature specs may not be
 * edited, so these hooks are the file's public surface. The address is the view state: a filter edit, a project
 * include, a search and a followed save or delete rewrite it, and the re-render that follows makes the query hook
 * read it again. An assignee change is applied by its own hook, so nothing here reads the query again for it, and
 * `updateImmediately` reaches a caller allowed to change the query only — a read still in flight states nothing.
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

const HIDDEN_FILTERS:string[] = [...TEAM_PLANNER_HIDDEN_FILTERS];

const PARTITION:ViewPartition = '-split';

/* The width below which the planner drops its side controls, as `DeviceService#isMobile` counts it. */
const MOBILE_WIDTH_THRESHOLD = 544;

const CONTAINER_CLASSES = 'op-team-planner';
const CONTAINER_WITH_PANE_CLASS = 'op-team-planner_with_left_side_pane';

const ADD_EXISTING_TOGGLE_CLASSES = 'button op-team-planner--add-existing-toggle';
const ADD_EXISTING_TOGGLE_ACTIVE_CLASS = '-active';
const ADD_EXISTING_ICON_CLASSES = 'icon-add button--icon';
const ADD_EXISTING_TEXT_CLASSES = 'button--text';
const ADD_EXISTING_SELECTOR = 'op-team-planner--add-existing-toggle';

const QUERY_PROPS_PARAM = 'query_props';
const QUERY_ID_PARAM = 'query_id';
const PROJECTS_SEGMENT = 'projects';
const TEAM_PLANNERS_SEGMENT = 'team_planners';
const UNSAVED_QUERY_SEGMENT = 'new';

/* `pageSize: -1` is the API's unpaged size, so the lookup answers in one page. */
const ID_FILTER_NAME = 'id';
const PRINCIPAL_FILTER_OPERATOR = '=';
const PRINCIPAL_PAGE_SIZE = -1;

const UNSAVED_TITLE_KEY = 'js.team_planner.unsaved_title';
const TEAM_PLANNERS_LABEL_KEY = 'js.team_planner.label_team_planner_plural';
const ADD_EXISTING_KEY = 'js.team_planner.add_existing';
const ADD_EXISTING_TITLE_KEY = 'js.team_planner.add_existing_title';
const FAILURE_KEY = 'js.hal.error.general';

const QUERY_READ_FAILURE_MESSAGE = 'The query response could not be read.';

/* A planner opens with every status, so closed cards stay; the page's `default` query is the table's, not these. */
const PLANNER_DEFAULT_PROPS:QueryProps = {
  c: ['id'],
  t: 'id:asc',
  f: [{ n: 'status', o: '*', v: [] }],
  dr: 'cards',
  hi: false,
};

export function canUpdateQueryFrom(query:HalResourceShape|undefined):boolean {
  return findLink(query, 'updateImmediately') !== undefined;
}

function appBasePath():string {
  return window.appBasePath ?? '';
}

type ProjectIdentity = NonNullable<PageContext['project']>;

function projectHrefOf(project:ProjectIdentity):string {
  return `${appBasePath()}/${PROJECTS_SEGMENT}/${encodeURIComponent(project.identifier)}`;
}

function plannerIndexHrefOf(project:ProjectIdentity):string {
  return `${projectHrefOf(project)}/${TEAM_PLANNERS_SEGMENT}`;
}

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

function asRecord(value:unknown):Record<string, unknown>|undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function textOf(document:unknown, key:string):string|undefined {
  const value = asRecord(document)?.[key];

  return typeof value === 'string' && value !== '' ? value : undefined;
}

function documentIdOf(document:unknown):string|undefined {
  const value = asRecord(document)?.id;

  if (typeof value === 'string' && value !== '') {
    return value;
  }

  return typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined;
}

function lastSegmentOf(href:string):string {
  const segments = href.split('?')[0].split('#')[0].split('/').filter((segment) => segment !== '');
  const segment = segments.length === 0 ? '' : segments[segments.length - 1];

  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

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

function distinctIdsOf(raw:unknown):string[] {
  const values = Array.isArray(raw) ? raw : [];
  const ids = values.map((value) => valueIdOf(value)).filter((id) => id !== '');

  return [...new Set(ids)];
}

/* A query's filters are a top-level array of the document, not an `_embedded` collection. */
function queryFiltersOf(query:HalResourceShape|undefined):unknown[] {
  const filters = asRecord(query)?.filters;

  return Array.isArray(filters) ? filters : [];
}

function filterNameOf(document:unknown):string {
  const href = textOf(asRecord(asRecord(document)?._links)?.filter, 'href');

  if (href !== undefined) {
    return lastSegmentOf(href);
  }

  return textOf(document, 'name') ?? '';
}

function documentFilterValuesOf(query:HalResourceShape|undefined, name:string):unknown[] {
  return filterValuesOf(queryFiltersOf(query).find((filter) => filterNameOf(filter) === name));
}

/* Primitives publish `values`; a filter on records — `assignee` among them — publishes `_links.values`. */
function filterValuesOf(document:unknown):unknown[] {
  const record = asRecord(document);
  const values = record?.values;

  if (Array.isArray(values)) {
    return values;
  }

  const linked = asRecord(record?._links)?.values;

  return Array.isArray(linked) ? linked : [];
}

interface PendingFilterChange {
  raw:string|null;
  names:string[];
}

function filterKeyOf(filter:QueryPropsFilter):string {
  return JSON.stringify([filter.o, filter.v ?? null]);
}

function changedFilterNames(previous:QueryProps|undefined, next:QueryProps):string[] {
  const carried = new Map((previous?.f ?? []).map((filter) => [filter.n, filterKeyOf(filter)]));
  const carriedNow = new Set((next.f ?? []).map((filter) => filter.n));

  const rewritten = (next.f ?? [])
    .filter((filter) => carried.get(filter.n) !== filterKeyOf(filter))
    .map((filter) => filter.n);

  const dropped = [...carried.keys()].filter((name) => !carriedNow.has(name));

  return [...new Set([...rewritten, ...dropped])];
}

function failureFallbackOf(base:string, failedFilterNames:string[]):string {
  return failedFilterNames.length === 0 ? base : `${base} ${failedFilterNames.join(', ')}`;
}

/* The name this view writes, and the one a query saved before the rename carries. */
const ASSIGNEE_FILTER_NAMES:string[] = [ASSIGNEE_FILTER_NAME, 'assigned_to_id'];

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

function principalOf(document:unknown):PlannerPrincipal|undefined {
  const record = asRecord(document);
  const id = documentIdOf(record);
  const href = textOf(asRecord(record?._links)?.self, 'href');

  if (id === undefined || href === undefined) {
    return undefined;
  }

  return { id, href, name: textOf(record, 'name') ?? '' };
}

function readPrincipals(collection:unknown):PlannerPrincipal[] {
  return extractCollection<unknown>(collection)
    .map((document) => principalOf(document))
    .filter((principal):principal is PlannerPrincipal => principal !== undefined);
}

function isPersistedQuery(query:HalResourceShape|undefined):boolean {
  const id = documentIdOf(query);

  return id !== undefined && id !== UNSAVED_QUERY_SEGMENT;
}

function titleOf(query:HalResourceShape|undefined, unsavedTitle:string):string {
  if (!isPersistedQuery(query)) {
    return unsavedTitle;
  }

  return textOf(query, 'name') ?? unsavedTitle;
}

function plannerViewOf(raw:string|undefined):TeamPlannerViewKey {
  const match = PLANNER_VIEW_KEYS.find((key) => key === raw);

  return match ?? DEFAULT_PLANNER_VIEW;
}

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

function pushUrl(url:URL):void {
  window.history.pushState({ turbo: { restorationIdentifier: crypto.randomUUID() } }, '', url);
}

function urlWithout(url:URL, ...params:string[]):URL {
  params.forEach((param) => url.searchParams.delete(param));

  return url;
}

function urlWithLastSegment(url:URL, segment:string):URL {
  url.pathname = url.pathname.replace(/\/[^/]+$/, `/${encodeURIComponent(segment)}`);

  return url;
}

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

export function TeamPlannerView():ReactElement {
  return (
    <ToastProvider>
      <TeamPlannerScreen />
    </ToastProvider>
  );
}

function TeamPlannerScreen():ReactElement {
  const { t } = useI18n();
  const toast = useToast();
  const pageContext = usePageContext();
  const { project } = pageContext;

  // The value is never read: writing it re-renders the view, which is how `useQueryResource` sees a URL this page wrote.
  const [, setUrlRevision] = useState(0);
  const [showAddExisting, setShowAddExisting] = useState(false);
  const [showAddAssigneeLane, setShowAddAssigneeLane] = useState(false);
  const isMobile = useIsMobile();
  const { cview } = useUrlState();
  const [currentView, setCurrentView] = useState<TeamPlannerViewKey>(() => plannerViewOf(cview));
  const [renderedWorkPackageIds, setRenderedWorkPackageIds] = useState<string[]>([]);

  const {
    query, queryProps, isLoading, error, refetch,
  } = useQueryResource();

  /* The first answer, not a read in flight: `isLoading` would unmount the open add-existing pane and lose its search. */
  const sideControlsReady = useRef(false);

  if (query !== undefined || (error !== undefined && !isLoading)) {
    sideControlsReady.current = true;
  }

  const queryClient = useQueryClient();
  const refreshWorkPackages = useCallback(():void => {
    void queryClient.invalidateQueries({ queryKey: WORK_PACKAGES_FAMILY_KEY });
  }, [queryClient]);

  useSplitViewRefresh(refreshWorkPackages);

  const projectId = project?.id;
  const unsavedTitle = t(UNSAVED_TITLE_KEY);
  const title = titleOf(query, unsavedTitle);

  /* `updateImmediately` is the only source; a read in flight states nothing, and the unsaved planner's own read does. */
  const canUpdateQuery = canUpdateQueryFrom(query) || (query === undefined && !isLoading);
  const effectiveQueryProps = useMemo(
    () => queryProps ?? PLANNER_DEFAULT_PROPS,
    [queryProps],
  );

  const breadcrumbItems = useMemo(
    () => breadcrumbItemsFor(pageContext, title),
    [pageContext, title],
  );

  const views = useMemo(() => createPlannerViewOptions(t), [t]);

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

  const navigateTo = useCallback((url:URL):void => {
    const addressBefore = window.location.href;

    pushUrl(url);
    setUrlRevision((revision) => revision + 1);

    if (window.location.href === addressBefore) {
      refetch();
    }
  }, [refetch]);

  const writeQueryProps = useCallback((next:QueryProps):void => {
    const url = new URL(window.location.href);
    url.searchParams.set(QUERY_PROPS_PARAM, serializeQueryProps(next));
    navigateTo(url);
  }, [navigateTo]);

  const filterChange = useRef<PendingFilterChange|undefined>(undefined);

  const restoreQueryProps = useCallback((raw:string|null):void => {
    const url = new URL(window.location.href);

    if (raw === null) {
      url.searchParams.delete(QUERY_PROPS_PARAM);
    } else {
      url.searchParams.set(QUERY_PROPS_PARAM, raw);
    }

    navigateTo(url);
  }, [navigateTo]);

  const handleFiltersChange = useCallback((next:QueryProps):void => {
    filterChange.current = {
      raw: new URL(window.location.href).searchParams.get(QUERY_PROPS_PARAM),
      names: changedFilterNames(effectiveQueryProps, next),
    };

    writeQueryProps(next);
  }, [effectiveQueryProps, writeQueryProps]);

  useEffect(() => {
    if (error === undefined && !isLoading) {
      filterChange.current = undefined;
    }
  }, [error, isLoading]);

  const followSavedQuery = useCallback((saved:HalResourceShape):void => {
    const id = documentIdOf(saved);

    if (id === undefined) {
      return;
    }

    const url = urlWithout(urlWithLastSegment(new URL(window.location.href), id), QUERY_PROPS_PARAM, QUERY_ID_PARAM);

    navigateTo(url);
  }, [navigateTo]);

  const followDefaultPlanner = useCallback(():void => {
    const url = urlWithout(
      urlWithLastSegment(new URL(window.location.href), UNSAVED_QUERY_SEGMENT),
      QUERY_PROPS_PARAM,
      QUERY_ID_PARAM,
    );

    navigateTo(url);
  }, [navigateTo]);

  /* The stored query describes itself again, so the URL, not a flag of this view's, decides the save affordance. */
  const followStoredAssignees = useCallback(():void => {
    navigateTo(urlWithout(new URL(window.location.href), QUERY_PROPS_PARAM));
  }, [navigateTo]);

  const { addAssignee, removeAssignee } = useAssigneeFilterSave({
    query,
    queryProps:effectiveQueryProps,
    queryName:title,
    canUpdateQuery,
    onChange:writeQueryProps,
    onSaved:followStoredAssignees,
  });

  /* No read of their own: the write path applies the settings before the server answers, and that write is the read. */
  const handleAddAssignee = useCallback((principal:PlannerPrincipal):void => {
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

  /* The toast prefers the API's message, so the filters the change could not apply are appended to it here. */
  const reportRefusedFilterChange = useCallback((failure:unknown, names:string[]):void => {
    const headline = messageFor(failure, t(FAILURE_KEY));

    toast.showError(
      failureFallbackOf(headline, names),
      isHalApiError(failure)
        ? failure.errors
          .map((fieldError) => fieldError.message)
          .filter((text) => text !== '' && text !== headline)
        : [],
    );
  }, [t, toast]);

  const reportQueryReadFailure = useCallback((failure:unknown):void => {
    const refused = filterChange.current;

    filterChange.current = undefined;

    console.error(QUERY_READ_FAILURE_MESSAGE, failure);

    if (refused === undefined) {
      toast.showApiError(failure, t(FAILURE_KEY));

      return;
    }

    reportRefusedFilterChange(failure, refused.names);
    restoreQueryProps(refused.raw);
  }, [reportRefusedFilterChange, restoreQueryProps, t, toast]);

  useReportedFailure(error, reportQueryReadFailure);
  // The principals lookup names the lanes, not the query response, so it reports through the toast alone.
  useReportedFailure(principalsRequest.error, reportQueryFailure);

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
      appliedQueryProps={effectiveQueryProps}
      hiddenFilters={HIDDEN_FILTERS}
      canUpdateQuery={canUpdateQuery}
      canDeleteQuery={false}
      showCalendarSharing={false}
      canShareCalendar={false}
      partition={PARTITION}
      onFiltersChange={handleFiltersChange}
      onQuerySaved={followSavedQuery}
      onQueryDeleted={followDefaultPlanner}
    >
      <div className={containerClasses}>
        {isMobile || !sideControlsReady.current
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

