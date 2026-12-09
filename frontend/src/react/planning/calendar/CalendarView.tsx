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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType, ReactElement } from 'react';
import { findLink } from '../api/hal';
import type { HalResourceShape } from '../api/hal';
import type { BreadcrumbItem } from '../chrome/Breadcrumb';
import { PageChrome } from '../chrome/PageChrome';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { LoadingSkeleton } from '../components/LoadingSkeleton';
import { ToastProvider, useToast } from '../components/Toast';
import { usePageContext } from '../context/pageContext';
import { useI18n } from '../i18n/useI18n';
import { serializeQueryProps } from '../query/useQueryProps';
import type { QueryProps } from '../query/useQueryProps';
import { useQueryResource } from '../query/useQueryResource';
import { readUrlState } from '../query/useUrlState';
import { FullCalendarView } from './FullCalendarView';

/*
 * The calendar page: the chrome both planning views share, wrapped around the calendar itself.
 *
 * This is the composition root of the calendar folder. The page chrome, the query load and the query
 * settings are wired here; the calendar area below it owns the grid, the events and the write path, and
 * every rule either of them applies lives in the module beside it, tested there.
 *
 * What the page does not own, it does not render. Rails renders the project page, the calendars index,
 * the new-calendar form and the split view's right-hand column (`content_for :content_body_right`), so
 * nothing here takes over the page container, the partition classes or the details pane, and the
 * controls the project and calendar pages own — `[data-test-selector="project_id"]`,
 * `add-calendar-button`, `calendar-remove-<id>` — are not rebuilt.
 *
 * The controls inside the chrome stay Angular: the project include and the filter rows are the
 * registered `opce-project-autocompleter`, `opce-autocompleter`, `opce-range-date-picker` and
 * `opce-basic-single-date-picker` elements rendered by `PageChrome`. Nothing under this folder imports
 * an Angular module, and the ng-select markup those elements produce is never hand-built here.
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
 * What the calendar area of this page is handed: the project the page belongs to and the query settings
 * the user currently sees.
 *
 * It is the shape `FullCalendarView` takes, so the page composes with that area in production and with a
 * stand-in wherever the chrome is what a test is about.
 */
export interface CalendarAreaProps {
  /** The project the page was rendered for, absent on a global, project-less page. */
  projectId?:number | string;

  /** The settings the query runs with: the URL's own, or the ones a filter edit produced. */
  queryProps?:QueryProps;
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
   * The calendar area to render inside the chrome. Defaults to `FullCalendarView`, which is the only
   * value production uses: the knob exists so the chrome composition can be tested without a second
   * real calendar.
   */
  calendar?:ComponentType<CalendarAreaProps>;
}

/** The title the calendar page shows, and the one `Pages::Calendar#expect_title` defaults to. */
const TITLE_KEY = 'js.calendar.unsaved_title';

/** The calendar list the breadcrumb leads back to, as the replaced page's breadcrumb named it. */
const CALENDAR_LIST_KEY = 'js.calendar.label_calendar_plural';

/** What a failed load reports when the API's own wording could not be read. */
const GENERIC_ERROR_KEY = 'js.error.internal';

/** The URL parameter the query settings travel in, shared with the Angular views these replace. */
const QUERY_PROPS_PARAM = 'query_props';

/**
 * The path segment a split view opens under. A write issued from inside one must not add a history
 * entry: the pane's own URL already carries the view state, and an extra entry would come back with the
 * pane still open.
 */
const DETAILS_SEGMENT = '/details/';

/**
 * The one filter the calendar never offers: the page is already scoped to its project. The replaced
 * page pushes `project` onto its hidden filters, the way the planner hides the seven filters it models
 * as lanes.
 */
const HIDDEN_FILTERS:string[] = ['project'];

/** The partition both planning pages open in, as the Angular `ViewPartitionState` names it. */
const SPLIT_PARTITION = '-split';

/** The relations the query document publishes for the actions the settings menu offers. */
const UPDATE_REL = 'update';
const DELETE_REL = 'delete';
const ICAL_REL = 'icalUrl';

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
  calendar: CalendarArea = FullCalendarView,
}:CalendarViewProps):ReactElement {
  const { t } = useI18n();
  const { project } = usePageContext();
  const toast = useToast();

  // The attribute Rails rendered is adopted into the URL only when the URL names no query at all. The
  // load reads the URL and nothing else, so it waits for that one repair rather than issuing a request
  // for a calendar the attribute does not describe.
  const [identitySettled, setIdentitySettled] = useState<boolean>(() => !attributeQueryIdPending(queryId));

  useEffect(() => {
    if (identitySettled) {
      return;
    }

    if (queryId !== undefined) {
      adoptAttributeQueryId(queryId);
    }

    setIdentitySettled(true);
  }, [identitySettled, queryId]);

  const { query, queryProps, isLoading, error, refetch } = useQueryResource({ enabled: identitySettled });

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
  useEffect(() => {
    if (error === undefined || reportedError.current === error) {
      return;
    }

    reportedError.current = error;
    toast.showApiError(error, t(GENERIC_ERROR_KEY));
  }, [error, t, toast]);

  const handleFiltersChange = useCallback((next:QueryProps):void => {
    setAppliedProps(next);
    applyQueryProps(next);
    // The URL write alone would leave the events the filter excluded on screen: a `pushState` does not
    // re-trigger the load, so the reload is asked for here.
    refetch();
  }, [refetch]);

  const title = t(TITLE_KEY);
  const breadcrumbItems = useMemo<BreadcrumbItem[]>(
    () => calendarBreadcrumbItems(title, t(CALENDAR_LIST_KEY), project),
    [project, t, title],
  );

  // Every decision below is read off the document the API answered with; none of them is evaluated here.
  // The query's `update` form is published for every query the server renders a form for, so an absent
  // document — a load still running or one that failed — does not withhold the settings menu, and a save
  // attempted from it reports its own failure through the toast.
  const canUpdateQuery = publishedAction(query, UPDATE_REL) ?? true;
  const canDeleteQuery = publishedAction(query, DELETE_REL);
  const canShareCalendar = publishedAction(query, ICAL_REL);

  return (
    <PageChrome
      title={title}
      titleEditable={false}
      breadcrumbItems={breadcrumbItems}
      query={query}
      queryProps={appliedProps}
      hiddenFilters={HIDDEN_FILTERS}
      canUpdateQuery={canUpdateQuery}
      canDeleteQuery={canDeleteQuery}
      showCalendarSharing
      canShareCalendar={canShareCalendar}
      partition={SPLIT_PARTITION}
      onFiltersChange={handleFiltersChange}
      onQuerySaved={refetch}
      onQueryDeleted={refetch}
    >
      <LoadingSkeleton loading={isLoading} />
      <CalendarArea projectId={project?.id} queryProps={appliedProps} />
    </PageChrome>
  );
}

/**
 * The calendar page as the Rails view mounts it.
 *
 * It renders the page's left content column only, and it provides what the page's own reporting needs:
 * the toast that carries the API's message and the boundary that contains a render-time exception to this
 * view. It requires an ancestor `QueryProvider` and `PageContextProvider` — the query client of this mount
 * and the page Rails rendered — which the element host of `op-react-calendar-view` supplies around it,
 * together with the `router--calendar` body class the Angular entry point used to add.
 */
export function CalendarView(props:CalendarViewProps):ReactElement {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <CalendarPage {...props} />
      </ToastProvider>
    </ErrorBoundary>
  );
}

