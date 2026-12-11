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
import type { ReactElement, ReactNode } from 'react';
import type { FrameElement } from '@hotwired/turbo';
import { apiPost } from '../api/client';
import { queryPath, viewsPath } from '../api/endpoints';
import type { HalResourceShape } from '../api/hal';
import { asRecord, findLink, isPersistedQuery, readField } from '../api/hal';
import { useToast } from '../components/Toast';
import { useI18n } from '../i18n/useI18n';
import { useSaveButtonVisible } from '../query/useQueryProps';
import type { QueryProps } from '../query/useQueryProps';
import { readUrlState } from '../query/useUrlState';
import type { UrlState } from '../query/useUrlState';
import { Breadcrumb } from './Breadcrumb';
import type { BreadcrumbItem } from './Breadcrumb';
import { FilterButton } from './FilterButton';
import { appliedFilters, BASE_HIDDEN_FILTERS, FilterContainer, filtersOf, SEARCH_FILTER } from './FilterContainer';
import { ProjectInclude } from './ProjectInclude';
import type { ProjectIncludeSelection } from './ProjectInclude';
import { saveQuery } from './SaveQueryModal';
import { SettingsMenu } from './SettingsMenu';
import { ToolbarTitle } from './ToolbarTitle';
import { ZenModeToggle } from './ZenModeToggle';

/**
 * The partition the page renders in, named as the Angular `ViewPartitionState` names it: the split view
 * both planning pages open in, and the single-column states a page uses when one side is expanded.
 */
export type ViewPartition = '-split' | '-left-only' | '-right-only';

/**
 * What a planning view hands its chrome.
 *
 * The chrome decides none of it. Permissions arrive as the caller's decision and are never evaluated
 * here, the query arrives as the document the API answered, and the settings arrive as the object the
 * view read from the URL and writes back to it.
 */
export interface PageChromeProps {
  /** The view's title, shown as it stands until the stored query carries a name of its own. */
  title:string;
  /** Whether the user may rename the view. Decided upstream, never evaluated here. */
  titleEditable:boolean;
  /** The crumbs of the page, resolved by the view, ending with the page the user is on. */
  breadcrumbItems:BreadcrumbItem[];
  /** The query document; absent while it loads and when its load failed. */
  query?:HalResourceShape;
  /** The settings the view's URL carries, which a save projects onto the query. */
  queryProps?:QueryProps;
  /**
   * The settings the view actually renders and writes, when they differ from the ones the URL carries:
   * the badge, the filter panel and every edit build on these, while the save affordance stays derived
   * from the URL's own settings.
   */
  appliedQueryProps?:QueryProps;
  /** Filters this view never offers, such as the assignees the Team Planner models as lanes. */
  hiddenFilters?:string[];
  /** Whether the user may change the query. Without it the settings button is not rendered. */
  canUpdateQuery:boolean;
  /** Decided upstream. Absent means the caller has not withheld the action. */
  canDeleteQuery?:boolean;
  /** Whether this view offers calendar sharing at all; the calendar does, the planner does not. */
  showCalendarSharing?:boolean;
  /** Decided upstream. Absent means the caller has not withheld the action. */
  canShareCalendar?:boolean;
  /** The partition class the page renders with. Defaults to the split view both pages open in. */
  partition?:ViewPartition;
  /** Extra classes for the toolbar's item list, for a view placing controls of its own. */
  toolbarItemsClass?:string;
  // Function types rather than method signatures: these props are passed on unbound, which the
  // repository's `unbound-method` lint rule rejects for methods.
  /** Reports the settings a filter edit, the search field or the project include produced. */
  onFiltersChange:(next:QueryProps) => void;
  /** Reports the document a save of the view answered with. */
  onQuerySaved?:(query:HalResourceShape) => void;
  /** Reports that the view's query was destroyed. */
  onQueryDeleted?:() => void;
  /** The view itself — the calendar or the planner — rendered inside the content column. */
  children?:ReactNode;
}

/** The container the partition classes and the sass of the page are written against. */
const CONTAINER_CLASSES = 'work-packages-partitioned-query-space--container';
const DEFAULT_PARTITION:ViewPartition = '-split';
const TOOLBAR_CONTAINER_CLASSES = 'toolbar-container -editable';
const TOOLBAR_CLASSES = 'toolbar';
const TOOLBAR_TITLE_CLASSES = 'toolbar-title--container';
const TOOLBAR_ITEMS_CLASSES = 'toolbar-items hide-when-print';
const TOOLBAR_ITEM_CLASSES = 'toolbar-item';
/** The settings item is the one the Angular template marks as hidden on a tablet. */
const SETTINGS_ITEM_CLASSES = 'toolbar-item hidden-for-tablet';
const FILTER_AREA_CLASSES = 'work-packages-partitioned-query-space--filter-area';
const CONTENT_CONTAINER_CLASSES = 'work-packages-partitioned-page--content-container';
const CONTENT_COLUMN_CLASSES = 'work-packages-partitioned-page--content-left loading-indicator--location';
/** The loading indicator the content column watches, as the Angular template names it. */
const CONTENT_INDICATOR_NAME = 'table';

/** The notices a save of the view reports, in the API's own words. */
const CREATE_NOTICE_KEY = 'js.notice_successful_create';
const UPDATE_NOTICE_KEY = 'js.notice_successful_update';
const FAILURE_KEY = 'js.hal.error.general';

/**
 * Where the side menu files the query the page shows, as the breadcrumb names the section in front of
 * the page's own title. The four sections are the menu's, and every key exists already.
 */
const DEFAULT_SECTION_KEY = 'js.label_default_queries';
const STARRED_SECTION_KEY = 'js.label_starred_queries';
const GLOBAL_SECTION_KEY = 'js.label_global_queries';
const CUSTOM_SECTION_KEY = 'js.label_custom_queries';

/** The filter the project include writes, and the operator it carries when the props name none. */
const PROJECT_FILTER = 'project';
const PROJECT_OPERATOR = '=';

/**
 * The filters the badge leaves out: the ones the view never offers, as the replaced button counted them.
 *
 * It is the model of `WorkPackageViewFiltersService#currentlyVisibleFilters`
 * (`frontend/src/app/features/work-packages/routing/wp-view-base/view-services/wp-view-filters.service.ts:279-284`):
 * the invisible set starts as the service's `hidden` list — the panel's own base list plus the
 * filters the view adds — and `search` is deleted from it again, so the quick filter the search row
 * writes is counted while the date window the views decide themselves and the relation filters they
 * set on the user's behalf are not.
 */
function invisibleFilters(hiddenFilters:string[]):Set<string> {
  const hidden = new Set([...BASE_HIDDEN_FILTERS, ...hiddenFilters]);

  hidden.delete(SEARCH_FILTER);

  return hidden;
}

/**
 * The Turbo frame each planning module renders the list of its views into, keyed by the path segment
 * the module is served under, as the replaced page's `SubmenuService` keys it.
 */
const SIDE_MENU_FRAMES:[string, string][] = [
  ['/team_planners', 'team_planner_sidemenu'],
  ['/calendars', 'calendar_sidemenu'],
];

/** The parameter a side menu marks its selected entry by, when the frame names none. */
const SIDE_MENU_QUERY_PARAM = 'query_id';

/**
 * The view type a page files a query it created under, keyed by the same path segment.
 *
 * A module's list of views is built from the queries a view of that module's type points at, so a
 * planner created on this page is stored and yet unlisted until that record exists. Only the team
 * planner is named here: the calendar page files its own query from its save handler, and a second
 * write from here would list every calendar twice.
 */
const CREATED_VIEW_TYPES:[string, string][] = [
  ['/team_planners', 'team_planner'],
];

/** The relation a saved document names itself by. */
const SELF_REL = 'self';

/**
 * The separator the Rails layout joins the document title's parts with, and the head tag that carries the
 * whole title it rendered for the page (`app/views/layouts/_common_head.html.erb` writes both).
 *
 * The replaced page read them through `OpTitleService`, which replaced the first part of the title Rails
 * rendered and left the project and application parts where the server put them.
 */
const TITLE_PARTS_SEPARATOR = ' | ';
const APP_TITLE_META_SELECTOR = 'meta[name="app_title"]';

/**
 * The Turbo frame Rails renders the split view and the split create form into, and the event it dispatches
 * on that frame once a navigation has rendered there.
 *
 * Both are named here rather than taken from the calendar's own split-pane refresh, because the chrome is the
 * shell both planning views mount and may not depend on either view's folder. The frame is the one the page
 * already hands Turbo when it opens a work package beside the view.
 */
const SPLIT_VIEW_FRAME_ID = 'content-bodyRight';
const SPLIT_VIEW_FRAME_LOAD_EVENT = 'turbo:frame-load';

/** The key the save path reports a failure the user has to read a message for with. */
const SAVE_FAILURE_KEY = 'js.hal.error.general';

/**
 * Re-read the Turbo frame the page's module renders its list of views into, for `queryId`.
 *
 * The list is server-rendered and decides which entry is selected from the query id it is requested
 * with, so a view the React tree created, saved or renamed reaches it only by asking the frame for it
 * again. This is the reload the replaced page's `SubmenuService` performs: rewriting the frame's `src`
 * makes Turbo fetch it, and a frame that already shows the address it is asked for is reloaded
 * instead — which is what a rename, whose id does not change, needs to pick up its new name. A page
 * that renders no such frame is left alone rather than given one of its own.
 */
export function reloadSideMenu(queryId:string, location:Pick<Location, 'pathname'> = window.location):void {
  const frameId = SIDE_MENU_FRAMES.find(([segment]) => location.pathname.includes(segment))?.[1];
  const frame = frameId === undefined
    ? null
    : document.getElementById(frameId) as FrameElement | null;
  const source = frame?.getAttribute('src');

  if (frame === null || source === null || source === undefined) {
    return;
  }

  const address = new URL(source, window.location.origin);
  const queryParam = frame.getAttribute('data-query-param') ?? SIDE_MENU_QUERY_PARAM;

  address.search = `?${queryParam}=${encodeURIComponent(queryId)}`;

  if (source === address.href) {
    // A frame Turbo has not upgraded yet has no `reload`; the address it already shows is the one asked for.
    if (typeof frame.reload === 'function') {
      void frame.reload();
    }

    return;
  }

  const loaded = frame.hasAttribute('complete');

  frame.setAttribute('src', address.href);

  if (!loaded) {
    // A frame that has never loaded ignores the address just written: Turbo fetches a lazy frame only
    // once it has appeared in the viewport, and a module list that is off-canvas until the user opens it
    // never has. Asking for it eagerly is what issues the request writing the address already makes on a
    // frame that has loaded, so the list is re-read either way.
    frame.setAttribute('loading', 'eager');
  }
}

/**
 * File a query a save created under the page's module's list of views.
 *
 * The module's list is server-rendered from those records, so it answers with the created query only
 * once the record exists. This is the write the replaced list service made between creating the query
 * and re-reading the list, and a page whose module is not named in `CREATED_VIEW_TYPES` needs none.
 */
async function fileUnderModuleList(
  location:Pick<Location, 'pathname'>,
  saved:HalResourceShape,
  queryId:string,
):Promise<void> {
  const viewType = CREATED_VIEW_TYPES.find(([segment]) => location.pathname.includes(segment))?.[1];

  if (viewType === undefined) {
    return;
  }

  const self = findLink(saved, SELF_REL)?.href;
  const href = typeof self === 'string' && self.trim() !== '' ? self : queryPath(queryId);

  await apiPost(viewsPath(viewType), { _links: { query: { href } } });
}

/** A document read by key, whether or not its shape is known. */
function fieldOf(resource:unknown):Record<string, unknown> {
  return asRecord(resource) ?? {};
}

/** A non-empty string field of a document, or `undefined` when it carries none. */
function textField(resource:unknown, key:string):string|undefined {
  const value = fieldOf(resource)[key];

  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** A boolean field of a document, or `undefined` when it carries anything else there. */
function booleanField(resource:unknown, key:string):boolean|undefined {
  const value = fieldOf(resource)[key];

  return typeof value === 'boolean' ? value : undefined;
}

/** The identifier of a stored document, or `undefined` when it carries none. */
function documentId(resource:unknown):string|undefined {
  const value = fieldOf(resource).id;

  if (typeof value === 'string' && value !== '') {
    return value;
  }

  return typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined;
}

/** The last path segment of an href, which is how the payload names a resource a filter holds. */
function lastSegment(href:string|undefined):string {
  if (href === undefined) {
    return '';
  }

  const segments = href.split('?')[0].split('#')[0].split('/').filter((segment) => segment !== '');

  return segments.length === 0 ? '' : segments[segments.length - 1];
}

/**
 * The values a filter document holds, in whichever shape the API renders them: a plain `values`
 * array for a filter on primitives, and `_links.values` for a filter on records such as projects.
 */
function filterValues(document:unknown):unknown[] {
  const record = fieldOf(document);
  const values = record.values;

  if (Array.isArray(values)) {
    return values;
  }

  const linked = asRecord(record._links)?.values;

  return Array.isArray(linked) ? linked : [];
}

/** The hrefs a filter document holds as values, which is how the project include reads a selection. */
function filterHrefs(document:unknown):string[] {
  return filterValues(document)
    .map((value) => (typeof value === 'string' ? value : readField(asRecord(value), 'href') ?? ''))
    .filter((href) => href !== '');
}

/** The name a filter document names itself by: the last segment of its `filter` link. */
function filterNameOf(document:unknown):string {
  const links = asRecord(fieldOf(document)._links);

  return lastSegment(readField(asRecord(links?.filter), 'href'));
}

/**
 * The title a planning page shows for the query it holds: the stored query's own name, or the view's
 * unsaved title until a document names it.
 *
 * This is the replaced page's `queryTitle()`, and it is the one resolution of that fact: the toolbar, the
 * last breadcrumb and the document title all read it, so no two of them can name the view differently.
 * The caller's string is the fallback rather than the answer because a view the server has not stored yet
 * has no name to show — `js.calendar.unsaved_title` is what `Pages::Calendar#expect_title` defaults to.
 */
export function queryTitle(query:HalResourceShape|undefined, fallbackTitle:string):string {
  return isPersistedQuery(query) ? (textField(query, 'name') ?? fallbackTitle) : fallbackTitle;
}

/**
 * Make the document title name the view, keeping the project and application parts of the layout's own title.
 *
 * The replaced page's `OpTitleService#setFirstPart` (`frontend/src/app/core/html/op-title.service.ts`) replaced
 * the first part of whatever title the document carried, and it kept the parts behind it. It could, because
 * the server was the only writer: the title Rails rendered has the view's name first, then the project and the
 * application, and only that first part changed as the user saved.
 *
 * Here the split pane beside the page writes the title as well, putting the work package's subject in the
 * first part and not always keeping the view's name behind it, so the title a write meets says nothing
 * reliable about which parts are the view's and which are the tail. The head tag does: the layout
 * (`app/views/layouts/_common_head.html.erb`) writes the whole title it rendered for the page into
 * `meta[name="app_title"]` — `page_title(*html_title_parts)` joins the view's name, the project and the
 * application — and a frame load never rewrites a head tag. So the tail is every part of that content behind
 * its own first, and the view's title goes in front of it. Reading the tail from the tag rather than from the
 * current title is what makes the write the same in every state: a guard on what the document happens to
 * carry lands on the tag's whole content as the tail once a pane has taken the view's name out of the title,
 * which names the view twice on the next write.
 *
 * A page that carries no tag, an empty one, and one whose content holds no separator all have no tail to keep:
 * the view's title stands alone rather than before a separator with nothing behind it.
 */
function writeDocumentTitle(titleText:string):void {
  const appTitle = document.querySelector<HTMLMetaElement>(APP_TITLE_META_SELECTOR)?.content ?? '';
  const tail = appTitle.split(TITLE_PARTS_SEPARATOR).slice(1);

  document.title = [titleText, ...tail].join(TITLE_PARTS_SEPARATOR);
}

/**
 * The locale key of the section the breadcrumb names in front of the page's own title.
 *
 * The mapping is the replaced pages' `PartitionedQuerySpacePageComponent#currentMenuSectionHeader`
 * (`frontend/src/app/features/work-packages/routing/partitioned-query-space-page/partitioned-query-space-page.component.ts:177-181`),
 * which the calendar and the planner inherit: a page that shows no stored query shows the default one,
 * a favourited query is the starred section, a query its owner shared is the global one, and every
 * other stored query is the owner's own. The address decides whether a query is named at all, so the
 * settings a page carries in `query_props` alone — the parameters a filter edit writes while the page
 * stays on the query its path names — leave the section where it was.
 */
export function sectionKeyOf(
  address:Pick<UrlState, 'queryId'>,
  query:HalResourceShape|undefined,
):string {
  if (address.queryId === undefined || !isPersistedQuery(query)) {
    return DEFAULT_SECTION_KEY;
  }

  if (booleanField(query, 'starred') === true) {
    return STARRED_SECTION_KEY;
  }

  return booleanField(query, 'public') === true ? GLOBAL_SECTION_KEY : CUSTOM_SECTION_KEY;
}

/** A query document carrying the name a save is to write, which is what makes the write a rename. */
interface TitledQuery extends HalResourceShape {
  name?:string;
}

/**
 * The query document with `name` on it.
 *
 * The name travels on the document rather than as an option because a save that names its query creates
 * one: a document that already carries the name keeps the write an update of the query the view shows.
 */
function namedQuery(query:HalResourceShape|undefined, name:string):TitledQuery {
  return { ...(query ?? {}), name };
}

/**
 * The filter documents a query carries, or none while the query has not loaded.
 *
 * The API renders them as a top-level `filters` array (`QueryRepresenter#filters` derives it from
 * the query's own filters), so a reader that looked for an embedded relation instead would find no
 * filter on any query the server answers.
 */
function queryFilters(query:HalResourceShape|undefined):unknown[] {
  const filters = fieldOf(query).filters;

  return Array.isArray(filters) ? filters : [];
}

/** The projects the query filters by, as the hrefs the include control compares its list against. */
function selectedProjectHrefs(query:HalResourceShape|undefined):string[] {
  const projectFilter = queryFilters(query)
    .find((document) => filterNameOf(document) === PROJECT_FILTER);

  return projectFilter === undefined ? [] : filterHrefs(projectFilter);
}

/**
 * The settings the query document describes, for a page whose URL carries none of its own.
 *
 * A saved view opens with its filters in the document and no `query_props` beside its id, so the
 * chrome reads them from there. The conversion is the filter panel's own, so the badge, the panel and
 * the edit a project selection builds on all name the filters by the same entries the rows show.
 */
function settingsFromQuery(query:HalResourceShape|undefined):QueryProps|undefined {
  if (query === undefined) {
    return undefined;
  }

  return { f: filtersOf(appliedFilters(query)) };
}

/**
 * How many filters the badge counts: the ones the view applies, less the ones it never offers. It is
 * the count the replaced button read from its filter service —
 * `WorkPackageViewFiltersService#currentlyVisibleFilters`
 * (`frontend/src/app/features/work-packages/routing/wp-view-base/view-services/wp-view-filters.service.ts:279-284`)
 * — which counted the filters the panel held, so a set the panel reports as its own is counted as it
 * stands, and the badge and the panel's rows describe one set of filters rather than two.
 */
function appliedFilterCount(
  props:QueryProps|undefined,
  hiddenFilters:string[],
  heldFilters:string[]|null,
):number {
  const hidden = invisibleFilters(hiddenFilters);

  // The panel holds a set of its own while an edit of it cannot be written yet: the filter the user
  // has just added is one of its rows before the query carries it, and the badge counts what the
  // toolbar button stands for rather than only what the last write described.
  if (heldFilters !== null) {
    return heldFilters.filter((name) => !hidden.has(name)).length;
  }

  return (props?.f ?? []).filter((filter) => !hidden.has(filter.n)).length;
}

/** The view's settings with the `project` filter carrying the selection the toolbar reported. */
function withProjectSelection(props:QueryProps|undefined, selection:ProjectIncludeSelection):QueryProps {
  const current = props ?? {};
  const filters = current.f ?? [];
  const existing = filters.find((filter) => filter.n === PROJECT_FILTER);
  const others = filters.filter((filter) => filter.n !== PROJECT_FILTER);
  const values = selection.projectHrefs
    .map((href) => lastSegment(href))
    .filter((id) => id !== '');
  const next:QueryProps = { ...current, is: selection.includeSubprojects };

  // A selection holding no project is the absence of a project constraint rather than a filter with
  // nothing in it, so the filter is dropped instead of being written empty.
  return values.length === 0
    ? { ...next, f: others }
    : { ...next, f: [...others, { n: PROJECT_FILTER, o: existing?.o ?? PROJECT_OPERATOR, v: values }] };
}

/**
 * The page shell both planning views mount inside: the breadcrumb, the toolbar of the view's controls,
 * the filter area and the content column holding the view itself.
 *
 * It reproduces `primerized-partitioned-query-space-page.component.html` class for class, because the
 * recorded feature specs and their page objects select on that markup: the container and its partition
 * modifier, `#work-packages-filter-toggle-button`, `#work-packages-zen-mode-toggle-button`, the settings
 * button with its `#settingsDropdown`, `.work-packages--filters-optional-container`, and a content
 * column naming the `table` loading indicator.
 *
 * The right-hand column of the split view is not rendered here: Rails renders it through
 * `content_for :content_body_right`, outside the element, so this component fills the left column only.
 *
 * Whatever the query's load did, the chrome stays usable: the title falls back to the caller's string,
 * the filter area starts closed, and the settings menu opens regardless of the view's data.
 */
export function PageChrome({
  title,
  titleEditable,
  breadcrumbItems,
  query,
  queryProps,
  appliedQueryProps,
  hiddenFilters,
  canUpdateQuery,
  canDeleteQuery,
  showCalendarSharing,
  canShareCalendar,
  partition,
  toolbarItemsClass,
  onFiltersChange,
  onQuerySaved,
  onQueryDeleted,
  children,
}:PageChromeProps):ReactElement {
  const { t } = useI18n();
  const toast = useToast();

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  // The filters the panel holds as its own set, or `null` while it follows the settings it is given.
  const [heldFilters, setHeldFilters] = useState<string[]|null>(null);
  const mounted = useRef(true);

  // A save outlives the click that started it, so a view torn down meanwhile must not be written to.
  useEffect(() => () => {
    mounted.current = false;
  }, []);

  const showSaveButton = useSaveButtonVisible(queryProps);
  const persisted = isPersistedQuery(query);
  // The stored query's own name is the title; the caller's string is the view's unsaved one.
  const titleText = queryTitle(query, title);
  /*
   * The settings the chrome describes. A view whose rendered settings differ from the ones its URL
   * carries reports them (`appliedQueryProps`); otherwise the URL's own settings are the ones it
   * renders, and a page whose URL carries none describes the query it loaded. The badge, the filter
   * panel, the project include and every edit build on these -- while the save affordance stays derived
   * from the URL alone, because a page whose address carries no `query_props` names a query that is
   * stored exactly as it stands.
   */
  const appliedProps = appliedQueryProps
    ?? queryProps
    ?? settingsFromQuery(query);
  const projectHrefs = useMemo(() => selectedProjectHrefs(query), [query]);
  const includeSubprojects = booleanField(query, 'includeSubprojects') ?? appliedProps?.is;
  const filterCount = useMemo(
    () => appliedFilterCount(appliedProps, hiddenFilters ?? [], heldFilters),
    [appliedProps, heldFilters, hiddenFilters],
  );
  const loading = query === undefined;
  // The section the side menu files the page's query under, which the breadcrumb names in front of the
  // page's own title as the replaced shell did. It is derived here rather than passed in, so a view
  // renders it without telling the chrome anything the chrome cannot read for itself.
  const sectionKey = sectionKeyOf(readUrlState(), query);
  // The name the document title is to carry, or nothing while the page has no query document to name it by.
  const assertedTitle = query === undefined ? null : titleText;

  /**
   * Make the document title name the view, in the one place the layout wrote it.
   *
   * This is the job of the replaced page's `OpTitleService#setFirstPart`, which `writeDocumentTitle` performs.
   * Nothing happens before the query has answered: a loading page has no name to show, and the replaced page
   * left the server's title in place until its query arrived. The effect is what keeps the title in step with a
   * save, which the server-rendered title alone never did (QAF-10).
   *
   * The split pane beside the page is why the title is asserted a second time, on the frame's own load. Rails
   * renders that pane into the `content-bodyRight` frame, and the work package it shows names itself in the
   * first part of the title, so opening one renames the browser tab without touching either the query or the
   * view's title — the two things the effect above watches. Closing the pane empties the frame and writes
   * nothing back, so without the handler the tab keeps naming a work package the page no longer shows, which
   * the replaced page avoided by re-asserting its own name when its query reloaded. A pane that still holds a
   * work package is left alone: the tab names it until the user closes it, exactly as the reference page does.
   */
  useEffect(() => {
    if (assertedTitle === null) {
      return;
    }

    writeDocumentTitle(assertedTitle);
  }, [assertedTitle]);

  useEffect(() => {
    const handleFrameLoad = (event:Event):void => {
      const frame = event.target;

      // Turbo dispatches on the document element when a frame was disconnected before its response rendered,
      // which names no pane at all, and every other frame on the page is Rails' business rather than the title's.
      if (!(frame instanceof HTMLElement) || frame.id !== SPLIT_VIEW_FRAME_ID) {
        return;
      }

      // A frame that carries elements is a pane showing a work package, and an unanswered query has no name to
      // assert yet: only the empty render that closes the pane restores the view's own title.
      if (frame.childElementCount !== 0 || assertedTitle === null) {
        return;
      }

      writeDocumentTitle(assertedTitle);
    };

    document.addEventListener(SPLIT_VIEW_FRAME_LOAD_EVENT, handleFrameLoad);

    return () => {
      document.removeEventListener(SPLIT_VIEW_FRAME_LOAD_EVENT, handleFrameLoad);
    };
  }, [assertedTitle]);

  const reportHeldFilters = useCallback((names:string[]|null):void => {
    setHeldFilters(names);
  }, []);

  const toggleFilters = useCallback(():void => {
    setFiltersOpen((open) => !open);
  }, []);

  const closeFilters = useCallback(():void => {
    setFiltersOpen(false);
  }, []);

  const applyProjectSelection = useCallback((selection:ProjectIncludeSelection):void => {
    onFiltersChange(withProjectSelection(appliedProps, selection));
  }, [appliedProps, onFiltersChange]);

  /**
   * Report a stored query to the view, and re-read the module's side menu for it.
   *
   * The list of the module's views is Rails-rendered into a Turbo frame of its own, and it decides
   * which entry is selected from the query it was requested for, so a view created, saved or renamed
   * in the React tree reaches the list only by asking the frame for it again. That is the reload the
   * replaced page performed after every save, through its `SubmenuService`; without it the list keeps
   * the entries it was rendered with and marks none of them, until the page is visited again.
   */
  const reportSavedQuery = useCallback((saved:HalResourceShape):void => {
    const id = documentId(saved);
    // A save that created a query leaves this page's own document behind, and a query the module does
    // not list yet is what it is: the list is asked for it only once the view that files it exists.
    const created = id !== undefined && id !== documentId(query);
    const filed = created
      ? fileUnderModuleList(window.location, saved, id).catch((error:unknown) => {
        // The query is stored either way, so the failed filing is reported in the API's own words rather
        // than the save being reported as unsuccessful.
        toast.showApiError(error, t(SAVE_FAILURE_KEY));
      })
      : Promise.resolve();

    void filed.then(() => {
      if (id !== undefined) {
        reloadSideMenu(id);
      }
    });

    onQuerySaved?.(saved);
  }, [onQuerySaved, query, t, toast]);

  const saveTitle = useCallback((name:string):void => {
    setSaving(true);

    const write = persisted
      ? saveQuery({ query: namedQuery(query, name), queryProps })
      : saveQuery({ query, queryProps, name });

    void write
      .then((saved) => {
        if (!mounted.current) {
          return;
        }

        toast.showSuccess(t(persisted ? UPDATE_NOTICE_KEY : CREATE_NOTICE_KEY));
        reportSavedQuery(saved);
      })
      .catch((error:unknown) => {
        if (!mounted.current) {
          return;
        }

        // The API's own wording, with its field messages. Nothing written here is repeated.
        toast.showApiError(error, t(FAILURE_KEY));
      })
      .finally(() => {
        if (mounted.current) {
          setSaving(false);
        }
      });
  }, [persisted, query, queryProps, reportSavedQuery, t, toast]);

  /**
   * Store the name the title field was emptied of.
   *
   * The replaced page binds `(onEmptySubmit)="updateTitleName('')"`
   * (`primerized-partitioned-query-space-page.component.html`), which writes the query with the name
   * it was left with: clearing the title is a change the user made, so it travels the save path a
   * rename uses rather than stopping at the error the field paints. A refusal is reported by that path.
   */
  const clearTitle = useCallback(():void => {
    saveTitle('');
  }, [saveTitle]);

  const toolbarItemsClasses = toolbarItemsClass === undefined
    ? TOOLBAR_ITEMS_CLASSES
    : `${TOOLBAR_ITEMS_CLASSES} ${toolbarItemsClass}`;

  return (
    <div className={`${CONTAINER_CLASSES} ${partition ?? DEFAULT_PARTITION}`}>
      <Breadcrumb items={breadcrumbItems} lastItemSection={t(sectionKey)} />

      <div className={TOOLBAR_CONTAINER_CLASSES}>
        <div className={TOOLBAR_CLASSES}>
          <h2 className={TOOLBAR_TITLE_CLASSES}>
            <ToolbarTitle
              title={titleText}
              editable={titleEditable}
              showSaveButton={showSaveButton}
              inFlight={saving}
              onSave={saveTitle}
              onEmptySubmit={clearTitle}
            />
          </h2>

          <ul className={toolbarItemsClasses}>
            <li className={TOOLBAR_ITEM_CLASSES}>
              <ProjectInclude
                selectedProjectHrefs={projectHrefs}
                includeSubprojects={includeSubprojects}
                loading={loading}
                onApply={applyProjectSelection}
              />
            </li>
            <li className={TOOLBAR_ITEM_CLASSES}>
              <FilterButton count={filterCount} active={filtersOpen} onClick={toggleFilters} />
            </li>
            <li className={TOOLBAR_ITEM_CLASSES}>
              <ZenModeToggle />
            </li>
            {canUpdateQuery
              ? (
                <li className={SETTINGS_ITEM_CLASSES}>
                  <SettingsMenu
                    query={query}
                    queryProps={queryProps}
                    canUpdateQuery={canUpdateQuery}
                    canDeleteQuery={canDeleteQuery}
                    showCalendarSharing={showCalendarSharing}
                    canShareCalendar={canShareCalendar}
                    onQuerySaved={reportSavedQuery}
                    onQueryDeleted={onQueryDeleted}
                  />
                </li>
              )
              : null}
          </ul>
        </div>
      </div>

      <div className={FILTER_AREA_CLASSES}>
        {/*
          The panel keeps the URL's own settings rather than the applied ones: its rows come from the
          query document, and its edits build on the settings that document was written with. A page
          whose URL carries none therefore starts from the document's filters, which are the filters
          the view draws for any stored query -- while the badge above counts the set the view renders.
        */}
        <FilterContainer
          query={query}
          queryProps={queryProps}
          visible={filtersOpen}
          hiddenFilters={hiddenFilters}
          loading={loading}
          onFiltersChange={onFiltersChange}
          onHeldFiltersChange={reportHeldFilters}
          onCloseRequest={closeFilters}
        />
      </div>

      <div className={CONTENT_CONTAINER_CLASSES}>
        <div className={CONTENT_COLUMN_CLASSES} data-indicator-name={CONTENT_INDICATOR_NAME}>
          {children}
        </div>
      </div>
    </div>
  );
}
