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

/*
 * The toolbar's "Include projects" control: the trigger with its badge, and the
 * dropdown listing the projects the view may filter by.
 *
 * This control composes no URL — `projectsPath()` in the api module owns the address —
 * and writes nothing itself: `onApply` hands the view the hrefs it applied plus the
 * include-sub-projects switch, and the view writes the query's `project` filter.
 *
 * A search answers with the projects the term matches and nothing else, so the projects
 * above them are fetched by id from the same collection: one extra request, made only
 * when the answer left an ancestor out.
 *
 * Departures from the Angular control, each with its reason:
 *  - Row hints are native `title` attributes rather than an Angular tooltip layer.
 *  - "Clear selection" clears rather than selecting the page's own project when that
 *    project's href is not known, so no empty href reaches the filter.
 *  - The dropdown renders in place under `.spot-drop-modal-portal` rather than
 *    teleported and positioned by floating-ui.
 *  - The badge shows the selection the user applied until the view reports one back.
 *
 * The page's own project is read through `usePageContext()` and failures are reported
 * through `useToast()`, so a view mounts this inside `PageContextProvider` and
 * `ToastProvider`.
 */

import {
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import type {
  ChangeEvent, CSSProperties, FormEvent, ReactElement,
} from 'react';
import { apiGet } from '../api/client';
import { encodeFilters, projectsPath } from '../api/endpoints';
import type { FilterTuple } from '../api/endpoints';
import { extractCollection } from '../api/hal';
import { useToast } from '../components/Toast';
import { usePageContext } from '../context/pageContext';
import { useI18n } from '../i18n/useI18n';

/**
 * One element of the HAL project collection, narrowed to what this control reads. Declared here rather than taken
 * from `api/hal`, whose {@link HalResourceShape} does not model `ancestors` as a list of links.
 */
export interface ProjectResource {
  id?:string | number;
  name?:string;
  identifier?:string;
  _type?:string;
  _links?:{
    self?:{ href?:string | null };
    ancestors?:readonly { href?:string | null }[];
  };
}

export interface ProjectIncludeSelection {
  /** Hrefs of the projects the view's `project` filter should carry. */
  projectHrefs:string[];

  /** Whether the query should include the sub-projects of those projects. */
  includeSubprojects:boolean;
}

export interface ProjectIncludeProps {
  /** hrefs the query's `project` filter carries right now, the current project included. */
  selectedProjectHrefs:string[];

  /** Whether the query includes sub-projects. Defaults to true, as the Angular control does. */
  includeSubprojects?:boolean;

  /** The project list, when the view already holds it. Supplied, no request is made. */
  projects?:ProjectResource[];

  /**
   * Whether the view is still loading the list it supplies. It says nothing about the page's own query, so a page
   * whose query document never arrives still opens its dropdown on the projects.
   */
  loading?:boolean;

  /**
   * The single outward signal: the selection the user applied. A function type, because the prop is passed unbound
   * and the repository's `unbound-method` lint rule rejects method signatures there.
   */
  onApply:(selection:ProjectIncludeSelection) => void;

  /** Asked once per opening, to load the list the view will pass in. */
  onLoadProjects?:() => void;
}

type DisplayMode = 'all' | 'selected';

/**
 * The answer this control loaded itself, with the term it answered: the rows on screen are the rows of that answer,
 * so clearing the search field shows them until the answer for the cleared term arrives.
 */
interface LoadedListing {
  term:string;
  projects:ProjectResource[];
}

interface ProjectNode {
  href:string;
  id:string;
  name:string;
  identifier:string;
  type:string;
  ancestors:string[];
  children:ProjectNode[];
  disabled:boolean;
}

interface RowContext {
  selected:ReadonlySet<string>;
  includeSubprojects:boolean;
  currentProjectId:string;
  toggle:(href:string) => void;
}

/* The project list request */

/** The six fields the list renders from, as `SearchableProjectListService#params` selects them. */
const PROJECTS_SELECT = [
  'elements/id',
  'elements/name',
  'elements/identifier',
  'elements/self',
  'elements/ancestors',
  'elements/_type',
].join(',');

/** `SearchableProjectListService#preferredPageSize`, without a configuration round trip. */
const PROJECTS_PAGE_SIZE = 300;

/** The debounce of `SearchableProjectListService#queriedSearchText$`. */
const SEARCH_DEBOUNCE_MS = 400;

/**
 * The href the API writes for an ancestor the user may not see: a URN, so it can never be followed and must not nest
 * a project.
 */
const UNDISCLOSED_ANCESTOR_HREF = 'urn:openproject-org:api:v3:undisclosed';

/**
 * The address of the project collection for one search term: an `active` filter always, and a `typeahead` filter while
 * the user searches. Both go through the shared encoder, so a phrase with a space or an accent is escaped as every
 * other request of this tree escapes it.
 */
export function projectsCollectionUrl(search:string):string {
  const filters:FilterTuple[] = [['active', '=', ['t']]];
  const term = search.trim();

  if (term !== '') {
    filters.push(['typeahead', '**', [term]]);
  }

  return projectsUrl(filters);
}

/** The address of the ancestors an answer still needs, by id, over the same filters, fields and order as the search. */
export function projectsByIdsUrl(ids:string[]):string {
  return projectsUrl([['id', '=', ids], ['active', '=', ['t']]]);
}

/** One address of the project collection, over the filters a caller adds to the active ones. */
function projectsUrl(filters:FilterTuple[]):string {
  return projectsPath({
    filters: encodeFilters(filters),
    select: PROJECTS_SELECT,
    sortBy: JSON.stringify([['lft', 'asc']]),
    pageSize: PROJECTS_PAGE_SIZE,
  });
}

/**
 * The project list for one search term, completed with the ancestors its rows nest under: a tree drawn without the
 * projects above it is not the list the user asked for, so a failure of either request rejects and the caller
 * reports it once.
 */
function loadProjects(search:string, signal:AbortSignal):Promise<ProjectResource[]> {
  return apiGet<unknown>(projectsCollectionUrl(search), { signal })
    .then((document) => {
      const projects = extractCollection<ProjectResource>(document);
      const missing = missingAncestorIds(projects);

      if (missing.length === 0) {
        return projects;
      }

      return apiGet<unknown>(projectsByIdsUrl(missing), { signal })
        .then((ancestors) => mergeProjects(projects, extractCollection<ProjectResource>(ancestors)));
    });
}

/* Reading a project document */

/** The project's own href, or `''` when the document carries none. */
function selfHref(project:ProjectResource):string {
  const href = project._links?.self?.href;

  return typeof href === 'string' ? href : '';
}

/**
 * The hrefs of the project's ancestors, root first, as the API orders them. An undisclosed ancestor and one the
 * response does not carry are dropped: neither can be nested under.
 */
function ancestorHrefs(project:ProjectResource):string[] {
  const ancestors = project._links?.ancestors;

  if (!isLinkList(ancestors)) {
    return [];
  }

  return ancestors
    .map((ancestor) => (typeof ancestor?.href === 'string' ? ancestor.href : ''))
    .filter((href) => href !== '');
}

function isLinkList(value:unknown):value is readonly { href?:string | null }[] {
  return Array.isArray(value);
}

/**
 * The identifier an href ends with, which is how the API names a resource a link points at: the query string and the
 * fragment are dropped first, so a link carrying a parameter still yields the resource's own id.
 */
function hrefId(href:string):string {
  const segments = href.split('?')[0].split('#')[0].split('/').filter((segment) => segment !== '');

  return segments.length === 0 ? '' : segments[segments.length - 1];
}

/**
 * The ids of the projects an answer's rows nest under that the answer does not carry, skipping the undisclosed
 * ancestor a user may not see and every ancestor the answer already holds.
 */
function missingAncestorIds(projects:ProjectResource[]):string[] {
  const known = new Set(projects.map((project) => selfHref(project)));
  const missing = new Set<string>();

  projects.forEach((project) => {
    ancestorHrefs(project).forEach((href) => {
      if (href === UNDISCLOSED_ANCESTOR_HREF || known.has(href)) {
        return;
      }

      const id = hrefId(href);

      if (id !== '') {
        missing.add(id);
      }
    });
  });

  return [...missing];
}

/** Two answers of the collection as one list, each project once and in the order it first arrived. */
function mergeProjects(primary:ProjectResource[], extra:ProjectResource[]):ProjectResource[] {
  const merged = [...primary];
  const known = new Set(primary.map((project) => selfHref(project)));

  extra.forEach((project) => {
    const href = selfHref(project);

    if (href === '' || known.has(href)) {
      return;
    }

    known.add(href);
    merged.push(project);
  });

  return merged;
}

/** One project of the fetched collection as a tree node, before it is nested. */
function toNode(project:ProjectResource):ProjectNode {
  return {
    href: selfHref(project),
    id: project.id === undefined ? '' : String(project.id),
    name: typeof project.name === 'string' ? project.name : '',
    identifier: typeof project.identifier === 'string' ? project.identifier : '',
    type: typeof project._type === 'string' ? project._type : '',
    ancestors: ancestorHrefs(project),
    children: [],
    disabled: false,
  };
}

/* Building the tree the dropdown renders */

interface TreeInputs {
  projects:ProjectResource[];
  selectedHrefs:readonly string[];
  currentProjectId:string;
  displayMode:DisplayMode;
  includeSubprojects:boolean;
  search:string;
}

/**
 * The projects the dropdown renders, nested, sorted and marked, for one state of the control. The whole tree is built
 * first, so a project can nest under an ancestor that is present but filtered out, and the rows that neither match
 * nor lead to a match are dropped before each level is sorted by name.
 */
export function buildVisibleTree(inputs:TreeInputs):ProjectNode[] {
  const nodesByHref = new Map<string, ProjectNode>();

  inputs.projects.forEach((project) => {
    const node = toNode(project);

    if (node.href !== '') {
      nodesByHref.set(node.href, node);
    }
  });

  const selected = resolveSelection(inputs.projects, inputs.selectedHrefs, inputs.currentProjectId);
  const roots = nestProjects(nodesByHref);
  const visible = prune(roots, matcher(inputs, selected));
  const sorted = sortByName(visible);

  return applyAvailability(sorted, false, inputs, selected);
}

/**
 * The hrefs the control treats as selected: the ones the query carries, plus the href of the page's own project, so
 * the badge, the rows and the filter it writes all agree whichever of the two the view reports first.
 */
export function resolveSelection(
  projects:ProjectResource[],
  selectedHrefs:readonly string[],
  currentProjectId:string,
):ReadonlySet<string> {
  const selected = new Set<string>(selectedHrefs);
  const currentProject = projects.find((project) => isCurrentProject(project, currentProjectId));

  if (currentProject !== undefined) {
    const href = selfHref(currentProject);

    if (href !== '') {
      selected.add(href);
    }
  }

  return selected;
}

/** Every fetched project, attached under the nearest ancestor the response carries. */
function nestProjects(nodesByHref:Map<string, ProjectNode>):ProjectNode[] {
  const roots:ProjectNode[] = [];

  nodesByHref.forEach((node) => {
    const parentHref = nearestKnownAncestor(node.ancestors, nodesByHref);

    if (parentHref === '') {
      roots.push(node);
      return;
    }

    nodesByHref.get(parentHref)?.children.push(node);
  });

  return roots;
}

/** The href of the closest ancestor the response carries, or `''` at the top level. */
function nearestKnownAncestor(ancestors:string[], nodesByHref:Map<string, ProjectNode>):string {
  // The API orders ancestors root first, so the closest one is the last usable entry.
  for (let index = ancestors.length - 1; index >= 0; index -= 1) {
    const href = ancestors[index];

    if (href !== UNDISCLOSED_ANCESTOR_HREF && nodesByHref.has(href)) {
      return href;
    }
  }

  return '';
}

/**
 * Whether a project survives the current search term and display mode: the term narrows on the name and the
 * identifier, because the server's `typeahead` filter matches both. `selected` mode keeps the selected projects and,
 * while sub-projects are included, their descendants.
 */
function matcher(inputs:TreeInputs, selected:ReadonlySet<string>):(node:ProjectNode) => boolean {
  const term = inputs.search.trim().toLowerCase();

  return (node) => {
    const matchesSearch = term === ''
      || node.name.toLowerCase().includes(term)
      || node.identifier.toLowerCase().includes(term);

    if (!matchesSearch) {
      return false;
    }

    if (inputs.displayMode !== 'selected' || selected.has(node.href)) {
      return true;
    }

    return inputs.includeSubprojects && node.ancestors.some((href) => selected.has(href));
  };
}

/**
 * Keep the matching projects and the ancestors that lead to them. A project kept only to reach a match below it is
 * disabled, which marks it as unreachable: it is there to explain where a deeper row lives.
 */
function prune(list:ProjectNode[], matches:(node:ProjectNode) => boolean):ProjectNode[] {
  const kept:ProjectNode[] = [];

  list.forEach((node) => {
    const matchesItself = matches(node);
    const children = prune(node.children, matches);

    if (matchesItself || children.length > 0) {
      kept.push({ ...node, children, disabled: node.disabled || !matchesItself });
    }
  });

  return kept;
}

/** Each level sorted by name, as `recursiveSort` orders the Angular list. */
function sortByName(list:ProjectNode[]):ProjectNode[] {
  return [...list]
    .map((node) => ({ ...node, children: sortByName(node.children) }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

/**
 * Each row's disabled state, top down: unclickable when it survived only as an ancestor, when it is the page's own
 * project, or when a selected ancestor already includes it while sub-projects are included.
 */
function applyAvailability(
  list:ProjectNode[],
  parentChecked:boolean,
  inputs:TreeInputs,
  selected:ReadonlySet<string>,
):ProjectNode[] {
  return list.map((node) => {
    const isCurrentProject = isCurrentProjectNode(node, inputs);

    return {
      ...node,
      disabled: node.disabled || isCurrentProject || (inputs.includeSubprojects && parentChecked),
      children: applyAvailability(node.children, parentChecked || selected.has(node.href), inputs, selected),
    };
  });
}

/** Whether two selections hold the same hrefs in the same order. */
function sameHrefs(left:readonly string[], right:readonly string[]):boolean {
  return left.length === right.length && left.every((href, index) => href === right[index]);
}

function isCurrentProject(project:ProjectResource, currentProjectId:string):boolean {
  return currentProjectId !== '' && String(project.id ?? '') === currentProjectId;
}

function isCurrentProjectNode(node:ProjectNode, inputs:TreeInputs):boolean {
  return inputs.currentProjectId !== '' && node.id === inputs.currentProjectId;
}

/* The glyphs the control renders */

/**
 * The size and alignment the replaced icon components carry at `size="small"` (16px), set through CSS rather than
 * through width and height attributes so the rendering matches the markup these views replace.
 */
const ICON_STYLE:CSSProperties = {
  display: 'inline-block',
  verticalAlign: 'text-bottom',
  overflow: 'visible',
  width: '16px',
  height: '16px',
};

/** `opIncludeProjectsIconData` of the installed octicons package: a frame with a plus. */
const INCLUDE_PROJECTS_ICON_PATHS = [
  'M0 1.75C0 .784.784 0 1.75 0h12.5C15.217 0 16 .784 16 1.75v7.5a.75.75 0 0 1-1.5 0v-7.5a.25.25 0 0 0-.25-.25H1.75a.25.25 0 0 0-.25.25v12.5c0 .138.112.25.25.25h7.5a.75.75 0 0 1 0 1.5h-7.5A1.75 1.75 0 0 1 0 14.25Z',
  'M13 10c.452 0 .818.366.818.818v1.364h1.364c.446 0 .808.356.818.8v.036a.82.82 0 0 1-.818.8h-1.364v1.364a.82.82 0 0 1-.8.818h-.036a.82.82 0 0 1-.8-.818v-1.364h-1.364a.818.818 0 1 1 0-1.636h1.364v-1.364c0-.452.366-.818.818-.818m-2-6.25a.75.75 0 0 1 1.5 0v4.5a.75.75 0 0 1-1.5 0ZM4.25 3a.75.75 0 0 1 .75.75v5.5a.75.75 0 0 1-1.5 0v-5.5A.75.75 0 0 1 4.25 3m3 .75a.75.75 0 0 1 1.5 0v3.5a.75.75 0 0 1-1.5 0Z',
];

/** The octicon that marks the trigger as opening a dropdown. */
const TRIANGLE_DOWN_ICON_PATH = 'm4.427 7.427 3.396 3.396a.25.25 0 0 0 .354 0l3.396-3.396A.25.25 0 0 0 11.396 7H4.604a.25.25 0 0 0-.177.427';

const SEARCH_ICON_PATH = 'M10.68 11.74a6 6 0 0 1-7.922-8.982 6 6 0 0 1 8.982 7.922l3.04 3.04a.749.749 0 0 1-.326 1.275.75.75 0 0 1-.734-.215ZM11.5 7a4.499 4.499 0 1 0-8.997 0A4.499 4.499 0 0 0 11.5 7';

/** The glyph the list marks a portfolio's row with. */
const BRIEFCASE_ICON_PATH = 'M6.75 0h2.5C10.216 0 11 .784 11 1.75V3h3.25c.966 0 1.75.784 1.75 1.75v8.5A1.75 1.75 0 0 1 14.25 15H1.75A1.75 1.75 0 0 1 0 13.25v-8.5C0 3.784.784 3 1.75 3H5V1.75C5 .784 5.784 0 6.75 0M3.5 9.5a3.5 3.5 0 0 1-2-.627v4.377c0 .138.112.25.25.25h12.5a.25.25 0 0 0 .25-.25V8.873a3.5 3.5 0 0 1-2 .627Zm-1.75-5a.25.25 0 0 0-.25.25V6a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V4.75a.25.25 0 0 0-.25-.25ZM9.5 3V1.75a.25.25 0 0 0-.25-.25h-2.5a.25.25 0 0 0-.25.25V3Z';

/** The glyph the list marks a program's row with. */
const VERSIONS_ICON_PATH = 'M7.75 14A1.75 1.75 0 0 1 6 12.25v-8.5C6 2.784 6.784 2 7.75 2h6.5c.966 0 1.75.784 1.75 1.75v8.5A1.75 1.75 0 0 1 14.25 14Zm-.25-1.75c0 .138.112.25.25.25h6.5a.25.25 0 0 0 .25-.25v-8.5a.25.25 0 0 0-.25-.25h-6.5a.25.25 0 0 0-.25.25ZM4.9 3.508a.75.75 0 0 1-.274 1.025.25.25 0 0 0-.126.217v6.5c0 .09.048.173.126.217a.75.75 0 0 1-.752 1.298A1.75 1.75 0 0 1 3 11.25v-6.5c0-.649.353-1.214.874-1.516a.75.75 0 0 1 1.025.274ZM1.625 5.533a.25.25 0 0 0-.126.217v4.5c0 .09.048.173.126.217a.75.75 0 0 1-.752 1.298A1.75 1.75 0 0 1 0 10.25v-4.5a1.75 1.75 0 0 1 .873-1.516.75.75 0 1 1 .752 1.299';

/** One decorative glyph, hidden from the accessibility tree. */
function Octicon({ paths }:{ paths:string[] }):ReactElement {
  return (
    <svg
      viewBox="0 0 16 16"
      style={ICON_STYLE}
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      {paths.map((path) => <path key={path} d={path} />)}
    </svg>
  );
}

/* The dropdown */

const DISPLAY_MODES:{ value:DisplayMode; titleKey:string }[] = [
  { value: 'all', titleKey: 'js.include_projects.selected_filter.all' },
  { value: 'selected', titleKey: 'js.include_projects.selected_filter.selected' },
];

/** The workspace kinds the list labels, keyed by the API's `_type`. */
const WORKSPACE_TYPES = new Map<string, { titleKey:string; paths:string[] }>([
  ['Portfolio', { titleKey: 'js.include_workspaces.types.portfolio', paths: [BRIEFCASE_ICON_PATH] }],
  ['Program', { titleKey: 'js.include_workspaces.types.program', paths: [VERSIONS_ICON_PATH] }],
]);

/**
 * The bars of the loading placeholder: nine rows in a 200x140 box, indented by 10 and 20 units so the bars read as a
 * project tree, as the replaced placeholder drew them.
 */
const LOADING_BARS:{ x:number; y:number }[] = [
  { x: 0, y: 0 },
  { x: 10, y: 16 },
  { x: 10, y: 32 },
  { x: 20, y: 48 },
  { x: 20, y: 64 },
  { x: 0, y: 80 },
  { x: 10, y: 96 },
  { x: 10, y: 112 },
  { x: 0, y: 128 },
];

/** The colour the replaced loader paints its bars with: the foreground colour it was given. */
const LOADING_BAR_FILL = 'var(--bgColor-neutral-muted)';

interface ProjectListProps {
  nodes:ProjectNode[];
  parentChecked:boolean;
  context:RowContext;
  root?:boolean;
  active?:boolean;
}

/**
 * One level of the project tree. The root carries the selector the Rails page object opens the dropdown by and the
 * class that scrolls; every nested level is a plain list inside its parent's item.
 */
function ProjectList({
  nodes, parentChecked, context, root = false, active = false,
}:ProjectListProps):ReactElement {
  const classes = ['spot-list', 'op-project-include-list'];

  if (root) {
    classes.push('op-project-include-list--root', 'op-project-include--list');
  }

  if (root && active) {
    classes.push('spot-list_active');
  }

  return (
    <ul
      className={classes.join(' ')}
      data-test-selector={root ? 'project-include-list' : undefined}
      data-list-root={root ? 'true' : undefined}
    >
      {nodes.map((node) => (
        <ProjectRow key={node.href} node={node} parentChecked={parentChecked} context={context} />
      ))}
    </ul>
  );
}

interface ProjectRowProps {
  node:ProjectNode;
  parentChecked:boolean;
  context:RowContext;
}

/**
 * One project: its checkbox, its name and, for a portfolio or a program, the kind of workspace it is.
 *
 * The two attributes the feature specs drive the row by sit on the box drawn for the checkbox, as the replaced page
 * put them, so a press at that box's centre lands on the box the user sees and toggles the row through its label,
 * and a row whose input is disabled is pressed without effect rather than refused.
 */
function ProjectRow({ node, parentChecked, context }:ProjectRowProps):ReactElement {
  const { t } = useI18n();
  const checkedByAncestor = context.includeSubprojects && parentChecked;
  const checked = context.selected.has(node.href) || checkedByAncestor;
  const isCurrentProject = context.currentProjectId !== '' && node.id === context.currentProjectId;
  const actionClasses = ['spot-list--item-action', 'op-project-include-list--item-action'];

  if (node.disabled) {
    actionClasses.push('spot-list--item-action_disabled');
  }

  return (
    <li className="spot-list--item op-project-include-list--item" data-test-selector="op-project-include-list--item">
      <label
        className={actionClasses.join(' ')}
        title={rowHint(node, isCurrentProject, checkedByAncestor, t)}
        data-list-disabled={node.disabled ? 'true' : undefined}
      >
        <span
          className="spot-checkbox"
          data-qa-project-include-id={node.id}
          data-qa-project-include-checked={checked ? '1' : '0'}
        >
          <input
            type="checkbox"
            className="spot-checkbox--input"
            checked={checked}
            disabled={node.disabled}
            onChange={() => context.toggle(node.href)}
          />
          <span className="spot-checkbox--fake" aria-hidden="true" />
        </span>
        <div
          className="spot-list--item-title spot-list--item-title_ellipse-text"
          data-test-selector="op-project-include-list--item-title"
        >
          <span>{node.name}</span>
          <WorkspaceTypeDescription type={node.type} />
        </div>
      </label>
      {node.children.length > 0
        ? (
          <ProjectList
            nodes={node.children}
            parentChecked={parentChecked || context.selected.has(node.href)}
            context={context}
          />
        )
        : null}
    </li>
  );
}

/** The label that says whether a row is a portfolio or a program. */
function WorkspaceTypeDescription({ type }:{ type:string }):ReactElement|null {
  const { t } = useI18n();
  const workspaceType = WORKSPACE_TYPES.get(type);

  if (workspaceType === undefined) {
    return null;
  }

  return (
    <span className="description">
      <Octicon paths={workspaceType.paths} />
      {t(workspaceType.titleKey)}
    </span>
  );
}

/**
 * Why a row cannot be clicked: a row the user cannot reach says which of the three reasons applies, and every other
 * row has no hint to show.
 */
function rowHint(
  node:ProjectNode,
  isCurrentProject:boolean,
  checkedByAncestor:boolean,
  t:(key:string) => string,
):string|undefined {
  if (isCurrentProject) {
    return t('js.include_projects.tooltip.current_project');
  }

  if (node.disabled && checkedByAncestor) {
    return t('js.include_projects.tooltip.include_all_selected');
  }

  if (node.disabled) {
    return t('js.include_projects.tooltip.does_not_match_search');
  }

  return undefined;
}

/* The control */

/**
 * The toolbar control that decides which projects the view filters by. The selection is the control's own while the
 * dropdown is open: closing without Apply discards it, and applying it reports it to the view and keeps it on screen
 * until the view reports one back, so the badge shows what the user chose before the query has been reloaded.
 */
export function ProjectInclude({
  projects: projectsProp,
  includeSubprojects: includeSubprojectsProp = true,
  selectedProjectHrefs,
  loading: viewLoading = false,
  onApply,
  onLoadProjects,
}:ProjectIncludeProps):ReactElement {
  const { t } = useI18n();
  const toast = useToast();
  const { project: pageProject } = usePageContext();
  const currentProjectId = pageProject?.id ?? '';

  const [opened, setOpened] = useState(false);
  const [selection, setSelection] = useState<string[]>(() => [...selectedProjectHrefs]);
  const [displayMode, setDisplayMode] = useState<DisplayMode>('all');
  const [includeSubprojects, setIncludeSubprojects] = useState(includeSubprojectsProp);
  const [search, setSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [listing, setListing] = useState<LoadedListing>();
  const [fetching, setFetching] = useState(false);
  const [pageProjectHref, setPageProjectHref] = useState('');

  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const loadAsked = useRef(false);
  const appliedSelection = useRef<string[]|undefined>(undefined);

  // The view supplies the list, or asked to load it itself; either way this control requests nothing.
  const selfLoading = projectsProp === undefined && onLoadProjects === undefined;

  const allProjects = useMemo<ProjectResource[]>(
    () => projectsProp ?? listing?.projects ?? [],
    [projectsProp, listing],
  );

  // The term the rows on screen are filtered by: a list this control loaded is filtered by the term it was loaded
  // for, so clearing the field shows the last answer's rows until the next one arrives -- the page object reads
  // them between a search and its answer -- while a list the view supplies is filtered as the user types.
  const listedSearch = projectsProp !== undefined ? search : (listing?.term ?? search);

  // A dropdown closed without Apply forgets the selection it was working on: only what the user applied reaches the
  // view.
  const closeDropdown = useCallback(():void => {
    setSelection([...selectedProjectHrefs]);
    setOpened(false);
  }, [selectedProjectHrefs]);

  // Follow the query, except while a selection the user has just applied is still what
  // the badge shows: the view persists that selection on its own write path, and until
  // it reports one back the control keeps the selection the user chose rather than
  // falling back to the filter the view has not updated yet.
  useEffect(() => {
    const applied = appliedSelection.current;

    if (applied !== undefined) {
      appliedSelection.current = undefined;

      if (sameHrefs(applied, selectedProjectHrefs)) {
        return;
      }
    }

    setSelection((current) => (sameHrefs(current, selectedProjectHrefs) ? current : [...selectedProjectHrefs]));
  }, [selectedProjectHrefs]);

  useEffect(() => {
    setIncludeSubprojects(includeSubprojectsProp);
  }, [includeSubprojectsProp]);

  useEffect(() => {
    if (!opened) {
      return undefined;
    }

    if (!selfLoading) {
      if (!loadAsked.current) {
        loadAsked.current = true;
        onLoadProjects?.();
      }

      return undefined;
    }

    // One request per term, debounced as the Angular service debounces its search
    // stream; the cleanup cancels both the wait and a request already in flight.
    const controller = new AbortController();

    const timer = window.setTimeout(() => {
      // The list reports itself as loading from the moment its request is issued, which is after the debounce:
      // reporting it from the keystroke would hide the previous term's rows, which are what the page object reads
      // between a search and its answer.
      setFetching(true);

      loadProjects(search, controller.signal)
        .then((projects) => {
          if (!controller.signal.aborted) {
            setListing({ term: search, projects });
          }
        })
        .catch((error:unknown) => {
          if (controller.signal.aborted) {
            return;
          }

          // The list failed, not the toolbar: the trigger and the badge keep working
          // and the failure is reported once, in the API's own words.
          setListing({ term: search, projects: [] });
          toast.showApiError(error, t('js.hal.error.general'));
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setFetching(false);
          }
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [opened, search, selfLoading, onLoadProjects, toast, t]);

  useEffect(() => {
    if (opened) {
      searchRef.current?.focus();
    }
  }, [opened]);

  // A dropdown closes on a click outside it and on Escape, and Escape hands focus
  // back to the trigger so the keyboard user stays where they were.
  useEffect(() => {
    if (!opened) {
      return undefined;
    }

    const onPointerDown = (event:MouseEvent):void => {
      const { target } = event;

      if (!(target instanceof Node)) {
        return;
      }

      if (modalRef.current?.contains(target) === true || triggerRef.current?.contains(target) === true) {
        return;
      }

      closeDropdown();
    };

    const onKeyDown = (event:KeyboardEvent):void => {
      if (event.key !== 'Escape') {
        return;
      }

      closeDropdown();
      triggerRef.current?.focus();
    };

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [opened, closeDropdown]);

  const toggleProject = useCallback((href:string):void => {
    setSelection((current) => (current.includes(href)
      ? current.filter((selected) => selected !== href)
      : [...current, href]));
  }, []);

  // The href the fetched collection names the page's own project by. It is remembered in `pageProjectHref`
  // because a search narrows the collection to its matches and the page's project is usually not one of
  // them.
  const listedPageProjectHref = useMemo(() => {
    const pageProject = allProjects.find((project) => isCurrentProject(project, currentProjectId));

    return pageProject === undefined ? '' : selfHref(pageProject);
  }, [allProjects, currentProjectId]);

  useEffect(() => {
    if (listedPageProjectHref !== '') {
      setPageProjectHref(listedPageProjectHref);
    }
  }, [listedPageProjectHref]);

  /**
   * The selection the control counts, draws checked and applies. The page's own project belongs in it whether or not
   * the user ticked it and whether or not the collection carries its row, which is what keeps a narrowed search from
   * writing a filter that leaves the page's project out. A href already in the selection is kept in place, so the two
   * cannot be counted twice and the order the user chose survives.
   */
  const appliedHrefs = useMemo(() => {
    const pageId = hrefId(pageProjectHref);

    if (pageId === '' || selection.some((href) => hrefId(href) === pageId)) {
      return [...selection];
    }

    return [...selection, pageProjectHref];
  }, [selection, pageProjectHref]);

  const selectionSet = useMemo(
    () => resolveSelection(allProjects, appliedHrefs, currentProjectId),
    [allProjects, appliedHrefs, currentProjectId],
  );

  const rowContext = useMemo<RowContext>(() => ({
    selected: selectionSet,
    includeSubprojects,
    currentProjectId,
    toggle: toggleProject,
  }), [selectionSet, includeSubprojects, currentProjectId, toggleProject]);

  const visibleProjects = useMemo(() => buildVisibleTree({
    projects: allProjects,
    selectedHrefs: appliedHrefs,
    currentProjectId,
    displayMode,
    includeSubprojects,
    search: listedSearch,
  }), [allProjects, appliedHrefs, currentProjectId, displayMode, includeSubprojects, listedSearch]);

  const toggleOpen = useCallback(():void => {
    if (opened) {
      closeDropdown();
      return;
    }

    // Opening re-reads the query and starts from the unfiltered list, as the Angular
    // control does, so a selection the view rejected is never shown as applied.
    appliedSelection.current = undefined;
    loadAsked.current = false;
    setSelection([...selectedProjectHrefs]);
    setDisplayMode('all');

    // The list is needed the moment the dropdown opens, so its skeleton stands in for it from the first
    // paint: the Angular `toggleOpen` reports loading before its own request is made, and a control that
    // loads the collection itself is the only one that has a request to report.
    if (selfLoading) {
      setFetching(true);
    }

    setOpened(true);
  }, [opened, closeDropdown, selectedProjectHrefs, selfLoading]);

  const applySelection = useCallback(():void => {
    // The selection the badge counts is the one applied: the user's own projects plus the page's
    // project, which the view writes into the query's filter alongside them.
    const applied = [...selectionSet];

    appliedSelection.current = applied;
    onApply({ projectHrefs: applied, includeSubprojects });
    setOpened(false);
  }, [onApply, selectionSet, includeSubprojects]);

  const clearSelection = useCallback(():void => {
    setSelection(pageProjectHref === '' ? [] : [pageProjectHref]);
  }, [pageProjectHref]);

  const onSubmit = (event:FormEvent<HTMLFormElement>):void => {
    event.preventDefault();
    applySelection();
  };

  // Only the list's own loading hides it, never the page's query: the calendar page names no query in its URL, so a
  // query document never arrives there, and treating it as loading left the dropdown on its skeleton for as long as
  // the page was open.
  const isLoading = opened && (selfLoading ? fetching : viewLoading);

  return (
    <div className="op-project-include">
      <button
        ref={triggerRef}
        type="button"
        className="button button_flex op-project-include--button"
        data-test-selector="project-include-button"
        title={t('js.include_projects.toggle_title')}
        aria-haspopup="dialog"
        aria-expanded={opened}
        onClick={toggleOpen}
      >
        <Octicon paths={INCLUDE_PROJECTS_ICON_PATHS} />
        <span className="button--text">
          {t('js.include_projects.toggle_title')}
          <span className="badge">{selectionSet.size || 1}</span>
        </span>
        <Octicon paths={[TRIANGLE_DOWN_ICON_PATH]} />
      </button>

      {opened
        ? (
          <div className="spot-drop-modal spot-drop-modal_opened spot-drop-modal-portal">
            <div
              ref={modalRef}
              className="spot-drop-modal--body spot-container"
              role="dialog"
              aria-label={t('js.include_projects.title')}
              tabIndex={-1}
            >
              <div className="op-project-list-modal--header op-project-include--header">
                {/* A dropdown heading, below the page's own, so the outline keeps its order. */}
                <h2 className="op-project-list-modal--title">{t('js.include_projects.title')}</h2>
                <div
                  className="spot-toggle form--field-inline-buttons-container"
                  role="group"
                  aria-label={t('js.include_projects.title')}
                >
                  {DISPLAY_MODES.map((mode) => (
                    <label
                      key={mode.value}
                      className={displayMode === mode.value
                        ? 'button form--field-inline-button spot-toggle--button -active'
                        : 'button form--field-inline-button spot-toggle--button'}
                      data-test-selector="spot-toggle--option"
                      data-qa-active-toggle={displayMode === mode.value}
                    >
                      <input
                        type="radio"
                        className="spot-toggle--option-input"
                        name="project-include-display-mode"
                        value={mode.value}
                        checked={displayMode === mode.value}
                        onChange={() => setDisplayMode(mode.value)}
                      />
                      {t(mode.titleKey)}
                    </label>
                  ))}
                </div>
              </div>

              <form
                className="spot-container op-project-list-modal--body"
                data-searchable-list-parent="true"
                onSubmit={onSubmit}
              >
                <div className="spot-text-field" data-test-selector="project-include-search">
                  <Octicon paths={[SEARCH_ICON_PATH]} />
                  <input
                    ref={searchRef}
                    type="text"
                    className="spot-text-field--input"
                    name="project-include-search"
                    placeholder={t('js.include_projects.search_placeholder')}
                    value={search}
                    onChange={(event:ChangeEvent<HTMLInputElement>) => setSearch(event.target.value)}
                    onFocus={() => setSearchFocused(true)}
                    onBlur={() => setSearchFocused(false)}
                  />
                </div>

                {isLoading
                  ? (
                    <div
                      className="op-project-list-modal--loading"
                      data-test-selector="op-project-include--loading"
                      aria-busy="true"
                    >
                      <svg viewBox="0 0 200 140" aria-hidden="true">
                        {LOADING_BARS.map((bar) => (
                          <rect
                            key={`${bar.x}-${bar.y}`}
                            x={bar.x}
                            y={bar.y}
                            width="100%"
                            height="12"
                            rx="1"
                            fill={LOADING_BAR_FILL}
                          />
                        ))}
                      </svg>
                    </div>
                  )
                  : null}

                {!isLoading && visibleProjects.length > 0
                  ? (
                    <ProjectList
                      nodes={visibleProjects}
                      parentChecked={false}
                      context={rowContext}
                      root
                      active={searchFocused}
                    />
                  )
                  : null}

                {!isLoading && visibleProjects.length === 0
                  ? <span className="op-project-list-modal--no-results">{t('js.include_projects.no_results')}</span>
                  : null}

                <div className="spot-action-bar">
                  <div className="spot-action-bar--left">
                    <label className="op-project-include--include-all spot-action-bar--action">
                      {/* The switch's own box carries the hook the page object presses, as the
                          replaced `spot-checkbox` host did; the input inside it is the control. */}
                      <span className="spot-checkbox" data-qa-project-include-all-subprojects="1">
                        <input
                          type="checkbox"
                          className="spot-checkbox--input"
                          checked={includeSubprojects}
                          onChange={() => setIncludeSubprojects((current) => !current)}
                        />
                        <span className="spot-checkbox--fake" aria-hidden="true" />
                      </span>
                      <span className="op-project-include--include-all-text">
                        {t('js.include_projects.include_subprojects')}
                      </span>
                    </label>
                  </div>
                  <div className="spot-action-bar--right">
                    <button
                      type="button"
                      className="button spot-action-bar--action"
                      disabled={isLoading}
                      onClick={clearSelection}
                    >
                      {t('js.include_projects.clear_selection')}
                    </button>
                    <button
                      type="button"
                      className="button -primary spot-action-bar--action"
                      disabled={isLoading}
                      onClick={applySelection}
                    >
                      {t('js.include_projects.apply')}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        )
        : null}
    </div>
  );
}

