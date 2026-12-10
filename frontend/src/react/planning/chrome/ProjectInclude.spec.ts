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
 * The contract of the toolbar's "Include projects" control, held to the hooks the Rails page
 * object drives it by: the trigger and its badge, the drop-modal body the page object scopes its
 * lookups to, the search field it fills in through `name`, the row attribute the checkbox is
 * found and asserted through, the include-sub-projects switch, the two display-mode options and
 * the Apply control that reports the selection.
 *
 * Every request the control may issue is stubbed here and every other address is rejected, so a
 * request the control is not allowed to make fails a case instead of passing quietly. The
 * translated strings are never asserted: the translator is stubbed to echo the key, so a case
 * names the key it expects and a locale change cannot break it.
 */

import {
  cleanup, fireEvent, render, waitFor,
} from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { Mock } from 'vitest';
import { ToastProvider } from '../components/Toast';
import { PageContextProvider } from '../context/pageContext';
import type { PageContext } from '../context/pageContext';
import { ProjectInclude, projectsByIdsUrl, projectsCollectionUrl } from './ProjectInclude';
import type {
  ProjectIncludeProps, ProjectIncludeSelection, ProjectResource,
} from './ProjectInclude';

/* -------------------------------------------------------------------------- */
/* The hooks the Rails page object drives the control by                       */
/* -------------------------------------------------------------------------- */

const TRIGGER_SELECTOR = '[data-test-selector="project-include-button"]';
const BADGE_SELECTOR = `${TRIGGER_SELECTOR} .badge`;
const PORTAL_SELECTOR = '.spot-drop-modal-portal';
const BODY_SELECTOR = `${PORTAL_SELECTOR} .spot-drop-modal--body`;
const LIST_SELECTOR = '[data-test-selector="project-include-list"]';
const SEARCH_SELECTOR = '[data-test-selector="project-include-search"]';
const SEARCH_INPUT_SELECTOR = 'input[name="project-include-search"]';
const ROW_SELECTOR = '[data-qa-project-include-id]';
const ALL_SUBPROJECTS_SELECTOR = '[data-qa-project-include-all-subprojects]';
const MODE_OPTION_SELECTOR = '[data-test-selector="spot-toggle--option"]';
const LOADING_SELECTOR = '[data-test-selector="op-project-include--loading"]';
const NO_RESULTS_SELECTOR = '.op-project-list-modal--no-results';
const ERROR_TOAST_SELECTOR = '.op-toast.-error';
const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';

/* -------------------------------------------------------------------------- */
/* The translation keys the control asks for                                   */
/* -------------------------------------------------------------------------- */

const MODE_ALL_KEY = 'js.include_projects.selected_filter.all';
const MODE_SELECTED_KEY = 'js.include_projects.selected_filter.selected';
const APPLY_KEY = 'js.include_projects.apply';
const CLEAR_KEY = 'js.include_projects.clear_selection';
const NO_RESULTS_KEY = 'js.include_projects.no_results';
const TOGGLE_TITLE_KEY = 'js.include_projects.toggle_title';
const CURRENT_PROJECT_HINT_KEY = 'js.include_projects.tooltip.current_project';

/* -------------------------------------------------------------------------- */
/* Timing and transport fixtures                                              */
/* -------------------------------------------------------------------------- */

/**
 * A request's budget: the control's 400 ms search debounce plus a round trip in the browser page
 * these specs run in.
 */
const REQUEST_TIMEOUT_MS = 5_000;

/** A literal test string, never a real token: it only has to be non-empty. */
const CSRF_TOKEN = 'test-csrf-token';

const LOAD_FAILURE_MESSAGE = 'The project list could not be loaded.';

const CURRENT_PROJECT_ID = '42';
const CURRENT_PROJECT_HREF = '/api/v3/projects/42';
const BETA_ID = '7';
const BETA_HREF = '/api/v3/projects/7';
const ALPHA_ID = '8';
const HOSTILE_ID = '9';

/** A project name shaped like markup, as a user could name one (AAP 0.11.4). */
const HOSTILE_NAME = '<img src=x onerror="window.__pwned = true">';
const PWNED_FLAG = '__pwned';

/**
 * A parent and its child, as a `typeahead` search answers them: the child alone carries the link to the
 * project above it, which the answer of that search leaves out.
 */
const PARENT_ID = '43';
const PARENT_HREF = `/api/v3/projects/${PARENT_ID}`;
const GAMMA_ID = '44';
const GAMMA_HREF = `/api/v3/projects/${GAMMA_ID}`;
const PARENT_PROJECT:ProjectResource = {
  id: PARENT_ID,
  name: 'Parent',
  identifier: 'parent',
  _type: 'Project',
  _links: { self: { href: PARENT_HREF } },
};
const GAMMA_PROJECT:ProjectResource = {
  id: GAMMA_ID,
  name: 'Gamma',
  identifier: 'gamma',
  _type: 'Project',
  _links: { self: { href: GAMMA_HREF }, ancestors: [{ href: PARENT_HREF }] },
};

/** One element of the HAL project collection, shaped as the endpoint answers it. */
function project(id:string, name:string, identifier:string):ProjectResource {
  return {
    id,
    name,
    identifier,
    _type: 'Project',
    _links: { self: { href: `/api/v3/projects/${id}` } },
  };
}

const CURRENT_PROJECT = project(CURRENT_PROJECT_ID, 'Current project', 'current-project');
const BETA_PROJECT = project(BETA_ID, 'Beta', 'beta');
const ALPHA_PROJECT = project(ALPHA_ID, 'Alpha', 'alpha-core');
const HOSTILE_PROJECT = project(HOSTILE_ID, HOSTILE_NAME, 'hostile-project');

/** The list every case starts from, in the order the control sorts it: by name. */
const PROJECTS = [CURRENT_PROJECT, BETA_PROJECT, ALPHA_PROJECT];
const PROJECT_IDS_BY_NAME = [ALPHA_ID, BETA_ID, CURRENT_PROJECT_ID];

// Module-level arrays, so a rerender the case does not intend to change the selection keeps the
// prop identity and cannot make the control's own effect fire.
const NO_SELECTION:string[] = [];
const ONLY_CURRENT_PROJECT = [CURRENT_PROJECT_HREF];
const CURRENT_AND_BETA = [CURRENT_PROJECT_HREF, BETA_HREF];

/** The page the control is mounted on: a project page, rendered for a logged-in user. */
const PAGE_CONTEXT:PageContext = {
  project: { id: CURRENT_PROJECT_ID, identifier: 'current-project', name: 'Current project' },
  currentUser: {
    id: '1', name: 'Jane Doe', loggedIn: true, timeZone: 'UTC',
  },
  locale: { locale: 'en', firstDayOfWeek: 1, firstWeekOfYear: 1 },
  globalMode: false,
};

/* -------------------------------------------------------------------------- */
/* Translator, transport and page fixtures                                     */
/* -------------------------------------------------------------------------- */

/**
 * Echoes the key back instead of translating it, so every case can name a key and still tell the
 * translated strings apart.
 */
function echoKey(key:string):string {
  return `i18n:${key}`;
}

const tMock = vi.fn();

function stubI18n():void {
  vi.stubGlobal('I18n', { t: tMock, locale: 'en' });
}

function requestedKeys():unknown[] {
  return tMock.mock.calls.map(([key]) => key as unknown);
}

interface RecordedRequest {
  url:string;
  init?:RequestInit;
}

interface ProjectCollectionStub {
  mock:Mock<typeof fetch>;
  requests:RecordedRequest[];

  /** The addresses the control actually asked for, in order. */
  urls:() => string[];
}

function requestUrl(input:RequestInfo | URL):string {
  if (typeof input === 'string') {
    return input;
  }

  return input instanceof URL ? input.href : input.url;
}

/** A HAL response, so the control parses the same media type the API serves. */
function halResponse(body:unknown, status = 200):Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/hal+json' },
  });
}

/**
 * Stubs the only endpoint this control may reach and rejects every other address.
 *
 * The allow-list is the address `projectsCollectionUrl` builds for the terms the case types, so
 * a request to anything else — another endpoint, a differently encoded URL — rejects inside the
 * control and shows up both in `urls()` and in the case's own assertion.
 */
function stubProjectCollection(
  allowedUrls:string[],
  respond:(url:string) => Response,
):ProjectCollectionStub {
  const requests:RecordedRequest[] = [];

  const mock = vi.fn<typeof fetch>((input:RequestInfo | URL, init?:RequestInit):Promise<Response> => {
    const url = requestUrl(input);
    requests.push({ url, init });

    if (!allowedUrls.includes(url)) {
      return Promise.reject(new Error(`unexpected request to ${url}`));
    }

    return Promise.resolve(respond(url));
  });

  vi.stubGlobal('fetch', mock);

  return { mock, requests, urls: () => requests.map((request) => request.url) };
}

// The token meta tag the transport reads per request. A case that lets the control load its own
// list installs it and the teardown removes exactly the tag the case created.
let csrfMeta:HTMLMetaElement | undefined;

function installCsrfMeta():void {
  const meta = document.createElement('meta');
  meta.name = 'csrf-token';
  meta.content = CSRF_TOKEN;
  document.head.append(meta);
  csrfMeta = meta;
}

function removeCsrfMeta():void {
  csrfMeta?.remove();
  csrfMeta = undefined;
}

/* -------------------------------------------------------------------------- */
/* Mounting the control the way a planning view does                           */
/* -------------------------------------------------------------------------- */

type IncludeProps = Partial<Omit<ProjectIncludeProps, 'onApply'>>;

interface RenderedInclude {
  container:HTMLElement;
  onApply:Mock<(selection:ProjectIncludeSelection) => void>;
  rerender:(changes:IncludeProps) => void;
  unmount:() => void;
}

function includeElement(props:ProjectIncludeProps):ReactElement {
  return createElement(
    PageContextProvider,
    { value: PAGE_CONTEXT },
    createElement(ToastProvider, null, createElement(ProjectInclude, props)),
  );
}

/**
 * Mounts the control inside the two providers it requires: the page context that names the
 * project the page belongs to and the toast provider its failures are reported through.
 */
function renderInclude(overrides:IncludeProps = {}):RenderedInclude {
  const onApply = vi.fn<(selection:ProjectIncludeSelection) => void>();
  const props:ProjectIncludeProps = {
    selectedProjectHrefs: NO_SELECTION,
    ...overrides,
    onApply,
  };
  const view = render(includeElement(props));

  return {
    container: view.container,
    onApply,
    unmount: view.unmount,
    rerender: (changes:IncludeProps):void => {
      view.rerender(includeElement({ ...props, ...changes, onApply }));
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Reaching the hooks                                                          */
/* -------------------------------------------------------------------------- */

function queryOrFail<T extends Element>(root:ParentNode, selector:string):T {
  const element = root.querySelector<T>(selector);

  if (element === null) {
    throw new Error(`Expected an element matching "${selector}"`);
  }

  return element;
}

function triggerOf(container:HTMLElement):HTMLButtonElement {
  return queryOrFail<HTMLButtonElement>(container, TRIGGER_SELECTOR);
}

function badgeOf(container:HTMLElement):HTMLElement {
  return queryOrFail<HTMLElement>(container, BADGE_SELECTOR);
}

function dropdownBodyOf(container:HTMLElement):HTMLElement | null {
  return container.querySelector<HTMLElement>(BODY_SELECTOR);
}

function listOf(container:HTMLElement):HTMLElement | null {
  return container.querySelector<HTMLElement>(LIST_SELECTOR);
}

/** Opens the dropdown and hands back the body the Rails page object scopes its lookups to. */
function openDropdown(container:HTMLElement):HTMLElement {
  fireEvent.click(triggerOf(container));

  return queryOrFail<HTMLElement>(container, BODY_SELECTOR);
}

function rowsOf(container:HTMLElement):HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(ROW_SELECTOR));
}

function rowIdsOf(container:HTMLElement):string[] {
  return rowsOf(container).map((row) => row.getAttribute('data-qa-project-include-id') ?? '');
}

function rowOf(container:HTMLElement, id:string):HTMLElement {
  return queryOrFail<HTMLElement>(container, `[data-qa-project-include-id="${id}"]`);
}

/** The checkbox of a row: the control inside the box the row is driven by. */
function checkboxOf(row:HTMLElement):HTMLInputElement {
  return queryOrFail<HTMLInputElement>(row, 'input.spot-checkbox--input');
}

/** The marker the Rails page object finds a row by: `0` unchecked, `1` checked. */
function checkedMarkerOf(row:HTMLElement):string | null {
  return row.getAttribute('data-qa-project-include-checked');
}

function labelOf(row:HTMLElement):HTMLLabelElement {
  const label = row.closest('label');

  if (label === null) {
    throw new Error('Expected the project row to sit inside its label');
  }

  return label;
}

function searchWrapperOf(container:HTMLElement):HTMLElement {
  return queryOrFail<HTMLElement>(container, SEARCH_SELECTOR);
}

function searchInputOf(container:HTMLElement):HTMLInputElement {
  return queryOrFail<HTMLInputElement>(container, SEARCH_INPUT_SELECTOR);
}

function allSubprojectsOf(container:HTMLElement):HTMLElement {
  return queryOrFail<HTMLInputElement>(container, ALL_SUBPROJECTS_SELECTOR);
}

function modeOptionsOf(container:HTMLElement):HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(MODE_OPTION_SELECTOR));
}

function modeRadioOf(container:HTMLElement, index:number):HTMLInputElement {
  return queryOrFail<HTMLInputElement>(modeOptionsOf(container)[index], 'input[type="radio"]');
}

function buttonLabelled(root:ParentNode, label:string):HTMLButtonElement {
  const button = Array.from(root.querySelectorAll<HTMLButtonElement>('button'))
    .find((candidate) => candidate.textContent === label);

  if (button === undefined) {
    throw new Error(`Expected a button labelled "${label}"`);
  }

  return button;
}

/** Apply lives in the dropdown's action bar, inside the body the page object scopes to. */
function applyButtonOf(container:HTMLElement):HTMLButtonElement {
  return buttonLabelled(queryOrFail<HTMLElement>(container, BODY_SELECTOR), echoKey(APPLY_KEY));
}

/** Clear selection sits beside Apply, in the same action bar. */
function clearButtonOf(container:HTMLElement):HTMLButtonElement {
  return buttonLabelled(queryOrFail<HTMLElement>(container, BODY_SELECTOR), echoKey(CLEAR_KEY));
}

function typeSearch(container:HTMLElement, term:string):void {
  fireEvent.change(searchInputOf(container), { target: { value: term } });
}

/**
 * Records the elements the control focuses, in order.
 *
 * `document.activeElement` cannot carry this assertion: the browser page these specs run in is
 * not focused, so it reads `body` even where `focus()` was called on an element.
 */
function recordFocus():Element[] {
  const focused:Element[] = [];

  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function focus(this:HTMLElement):void {
    focused.push(this);
  });

  return focused;
}


describe('ProjectInclude', () => {
  let collectionStub:ProjectCollectionStub;

  beforeEach(() => {
    tMock.mockReset();
    tMock.mockImplementation((key:string) => echoKey(key));
    stubI18n();
    // Every case starts from a stub that answers nothing and rejects everything, so an
    // unexpected request fails the case instead of reaching the network.
    collectionStub = stubProjectCollection([], () => halResponse({}));
  });

  afterEach(() => {
    cleanup();
    removeCsrfMeta();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('the trigger', () => {
    it('always renders the button the page object clicks and keeps the dropdown closed', () => {
      const { container } = renderInclude({ projects: PROJECTS });
      const trigger = triggerOf(container);

      expect(trigger.tagName).toBe('BUTTON');
      expect(trigger.getAttribute('type')).toBe('button');
      expect(trigger.classList.contains('button')).toBe(true);
      // A dialog, not a menu: the dropdown is a body with a heading and a form in it.
      expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(trigger.getAttribute('title')).toBe(echoKey(TOGGLE_TITLE_KEY));
      expect(queryOrFail<HTMLElement>(trigger, '.button--text').contains(badgeOf(container))).toBe(true);
      expect(dropdownBodyOf(container)).toBeNull();
      expect(listOf(container)).toBeNull();
      expect(collectionStub.mock).not.toHaveBeenCalled();
    });

    it.each<[string, string[], string]>([
      ['one', ONLY_CURRENT_PROJECT, '1'],
      ['two', CURRENT_AND_BETA, '2'],
    ])('counts the %s selected projects in the badge the page object reads', (_label, selectedProjectHrefs, expected) => {
      const { container } = renderInclude({ projects: PROJECTS, selectedProjectHrefs });

      expect(badgeOf(container).tagName).toBe('SPAN');
      expect(badgeOf(container).classList.contains('badge')).toBe(true);
      expect(badgeOf(container).textContent).toBe(expected);
      expect(container.querySelectorAll('.badge')).toHaveLength(1);
    });
  });

  describe('the dropdown', () => {
    it('renders the project list inside the drop-modal body only once the trigger is clicked, and closes on a second click', () => {
      const { container } = renderInclude({ projects: PROJECTS });

      expect(listOf(container)).toBeNull();

      const body = openDropdown(container);
      const list = listOf(container);

      expect(container.querySelector(PORTAL_SELECTOR)).not.toBeNull();
      expect(body.getAttribute('role')).toBe('dialog');
      expect(list).not.toBeNull();
      expect(body.contains(list)).toBe(true);
      expect(triggerOf(container).getAttribute('aria-expanded')).toBe('true');
      // One row per project, in the order the control sorts them: by name.
      expect(rowIdsOf(container)).toEqual(PROJECT_IDS_BY_NAME);

      fireEvent.click(triggerOf(container));

      expect(listOf(container)).toBeNull();
      expect(dropdownBodyOf(container)).toBeNull();
      expect(triggerOf(container).getAttribute('aria-expanded')).toBe('false');
    });

    it('exposes each project row by the box of its checkbox, which carries the id and the checked marker', () => {
      const { container } = renderInclude({ projects: PROJECTS, selectedProjectHrefs: CURRENT_AND_BETA });

      openDropdown(container);

      rowsOf(container).forEach((row) => {
        // The row is driven by the box that is drawn for the checkbox, as the replaced Angular host was:
        // a press at its centre lands on the box the user sees and toggles the row through its label.
        expect(row.classList.contains('spot-checkbox')).toBe(true);
        expect(checkboxOf(row).getAttribute('type')).toBe('checkbox');
        expect(checkedMarkerOf(row)).toMatch(/^[01]$/);
      });

      expect(checkedMarkerOf(rowOf(container, BETA_ID))).toBe('1');
      expect(checkedMarkerOf(rowOf(container, ALPHA_ID))).toBe('0');
    });

    it('closes on Escape and hands focus back to the trigger', () => {
      const focused = recordFocus();
      const { container } = renderInclude({ projects: PROJECTS });

      openDropdown(container);
      fireEvent.keyDown(document, { key: 'Escape' });

      expect(listOf(container)).toBeNull();
      expect(focused[focused.length - 1]).toBe(triggerOf(container));
    });
  });

  describe('the selection', () => {
    it('flips a row to checked in the DOM when its checkbox is clicked and back when it is clicked again', () => {
      const { container, onApply } = renderInclude({ projects: PROJECTS });

      openDropdown(container);

      expect(checkboxOf(rowOf(container, BETA_ID)).checked).toBe(false);
      expect(checkedMarkerOf(rowOf(container, BETA_ID))).toBe('0');

      fireEvent.click(checkboxOf(rowOf(container, BETA_ID)));

      expect(checkboxOf(rowOf(container, BETA_ID)).checked).toBe(true);
      expect(checkedMarkerOf(rowOf(container, BETA_ID))).toBe('1');
      // The other rows are untouched: ticking one project is not a selection of all of them.
      expect(checkedMarkerOf(rowOf(container, ALPHA_ID))).toBe('0');
      // Only Apply reports the selection outwards.
      expect(onApply).not.toHaveBeenCalled();

      fireEvent.click(checkboxOf(rowOf(container, BETA_ID)));

      expect(checkboxOf(rowOf(container, BETA_ID)).checked).toBe(false);
      expect(checkedMarkerOf(rowOf(container, BETA_ID))).toBe('0');
    });

    it('shows the page own project checked and disabled whichever selection the query carries', () => {
      const { container } = renderInclude({ projects: PROJECTS, selectedProjectHrefs: NO_SELECTION });

      openDropdown(container);

      const row = rowOf(container, CURRENT_PROJECT_ID);

      expect(checkboxOf(row).checked).toBe(true);
      expect(checkboxOf(row).disabled).toBe(true);
      expect(checkedMarkerOf(row)).toBe('1');
      expect(labelOf(row).getAttribute('title')).toBe(echoKey(CURRENT_PROJECT_HINT_KEY));
      expect(tMock).toHaveBeenCalledWith(CURRENT_PROJECT_HINT_KEY, {});
    });

    it('toggles the include-sub-projects switch and reports it with the applied selection', () => {
      const { container, onApply } = renderInclude({
        projects: PROJECTS,
        selectedProjectHrefs: ONLY_CURRENT_PROJECT,
      });

      openDropdown(container);

      expect(checkboxOf(allSubprojectsOf(container)).checked).toBe(true);

      fireEvent.click(checkboxOf(allSubprojectsOf(container)));

      expect(checkboxOf(allSubprojectsOf(container)).checked).toBe(false);

      fireEvent.click(applyButtonOf(container));

      expect(onApply).toHaveBeenCalledTimes(1);
      expect(onApply).toHaveBeenCalledWith({
        projectHrefs: ONLY_CURRENT_PROJECT,
        includeSubprojects: false,
      });
    });

    it('returns the selection to the page own project when Clear selection is chosen', () => {
      const { container, onApply } = renderInclude({
        projects: PROJECTS,
        selectedProjectHrefs: CURRENT_AND_BETA,
      });

      openDropdown(container);

      expect(checkedMarkerOf(rowOf(container, BETA_ID))).toBe('1');
      expect(clearButtonOf(container).disabled).toBe(false);

      fireEvent.click(clearButtonOf(container));

      // Every other project is dropped; the page's own project stays checked and disabled.
      expect(checkedMarkerOf(rowOf(container, BETA_ID))).toBe('0');
      expect(checkedMarkerOf(rowOf(container, CURRENT_PROJECT_ID))).toBe('1');
      expect(labelOf(rowOf(container, CURRENT_PROJECT_ID)).getAttribute('data-list-disabled')).toBe('true');

      fireEvent.click(applyButtonOf(container));

      expect(onApply).toHaveBeenCalledTimes(1);
      expect(onApply).toHaveBeenCalledWith({
        projectHrefs: [CURRENT_PROJECT_HREF],
        includeSubprojects: true,
      });
    });

    it('clears a selection the query named nothing of back to the page own project', () => {
      // The seeded selection is the page's own project alone, so clearing it changes no row and the
      // control still reports that project: an empty filter would leave the page's own scope.
      const { container, onApply } = renderInclude({ projects: PROJECTS });

      openDropdown(container);
      fireEvent.click(checkboxOf(rowOf(container, BETA_ID)));

      expect(checkedMarkerOf(rowOf(container, BETA_ID))).toBe('1');
      expect(badgeOf(container).textContent).toBe('2');

      fireEvent.click(clearButtonOf(container));

      expect(checkedMarkerOf(rowOf(container, BETA_ID))).toBe('0');
      expect(checkedMarkerOf(rowOf(container, CURRENT_PROJECT_ID))).toBe('1');
      expect(badgeOf(container).textContent).toBe('1');

      fireEvent.click(applyButtonOf(container));

      expect(onApply).toHaveBeenCalledWith({
        projectHrefs: [CURRENT_PROJECT_HREF],
        includeSubprojects: true,
      });
    });
  });

  describe('the search', () => {
    it('filters the rendered rows on the name and on the identifier as the user types', () => {
      const { container } = renderInclude({ projects: PROJECTS });

      openDropdown(container);

      // The Rails page object finds the field by this name inside this wrapper.
      expect(searchWrapperOf(container).contains(searchInputOf(container))).toBe(true);
      expect(searchInputOf(container).getAttribute('name')).toBe('project-include-search');
      expect(rowIdsOf(container)).toEqual(PROJECT_IDS_BY_NAME);

      typeSearch(container, 'bet');

      expect(searchInputOf(container).value).toBe('bet');
      expect(rowIdsOf(container)).toEqual([BETA_ID]);

      // `core` matches no name: the row survives on its identifier alone.
      typeSearch(container, 'core');

      expect(rowIdsOf(container)).toEqual([ALPHA_ID]);

      typeSearch(container, '');

      expect(rowIdsOf(container)).toEqual(PROJECT_IDS_BY_NAME);
      // A list the view supplies is filtered locally, so no request is needed for any of it.
      expect(collectionStub.mock).not.toHaveBeenCalled();
    });

    it('shows the no-results state, and no loading indicator, when nothing matches', () => {
      const { container } = renderInclude({ projects: PROJECTS });

      openDropdown(container);
      typeSearch(container, 'Nonexistent');

      expect(rowIdsOf(container)).toEqual([]);
      expect(listOf(container)).toBeNull();
      // Regression #42908: an empty result must not leave the list waiting on its skeleton.
      expect(container.querySelector(LOADING_SELECTOR)).toBeNull();
      expect(queryOrFail<HTMLElement>(container, NO_RESULTS_SELECTOR).textContent).toBe(echoKey(NO_RESULTS_KEY));
    });

    it('nests a search result under the project above it, which the answer leaves out', async () => {
      // A `typeahead` search answers with the projects the term matches and nothing else, so the project
      // a match belongs under is missing and its row would be drawn at the top level. The Angular list
      // service asks for those projects by id from the same collection, and so does the control: the
      // Rails page object reads the checked state of rows below a project that no answer carried.
      installCsrfMeta();
      const stub = stubProjectCollection(
        [projectsCollectionUrl('Gamma'), projectsByIdsUrl([PARENT_ID])],
        (url) => halResponse({
          _embedded: { elements: url === projectsCollectionUrl('Gamma') ? [GAMMA_PROJECT] : [PARENT_PROJECT] },
        }),
      );
      const { container } = renderInclude();

      openDropdown(container);
      typeSearch(container, 'Gamma');

      await waitFor(
        () => { expect(rowIdsOf(container)).toEqual([PARENT_ID, GAMMA_ID]); },
        { timeout: REQUEST_TIMEOUT_MS },
      );

      // The project above the match is there to nest it, so it says why it cannot be picked.
      expect(labelOf(rowOf(container, PARENT_ID)).getAttribute('data-list-disabled')).toBe('true');
      expect(checkedMarkerOf(rowOf(container, GAMMA_ID))).toBe('0');
      expect(stub.urls()).toEqual([projectsCollectionUrl('Gamma'), projectsByIdsUrl([PARENT_ID])]);
    });

    it('keeps the rows of the answered term until a cleared search is answered', async () => {
      // The rows on screen are the rows of the last answer, not of what the field holds: the Angular
      // control renders from its debounced search stream, so clearing the field leaves the previous
      // answer's rows standing — which is what the Rails page object reads between a search and its
      // answer — and the next answer replaces them.
      installCsrfMeta();
      const stub = stubProjectCollection(
        [projectsCollectionUrl('Beta'), projectsCollectionUrl('')],
        (url) => halResponse({
          _embedded: { elements: url === projectsCollectionUrl('Beta') ? [BETA_PROJECT] : PROJECTS },
        }),
      );
      const { container } = renderInclude();

      openDropdown(container);
      typeSearch(container, 'Beta');

      await waitFor(
        () => { expect(rowIdsOf(container)).toEqual([BETA_ID]); },
        { timeout: REQUEST_TIMEOUT_MS },
      );

      typeSearch(container, '');

      expect(searchInputOf(container).value).toBe('');
      expect(rowIdsOf(container)).toEqual([BETA_ID]);
      expect(stub.urls()).toEqual([projectsCollectionUrl('Beta')]);

      await waitFor(
        () => { expect(rowIdsOf(container)).toEqual(PROJECT_IDS_BY_NAME); },
        { timeout: REQUEST_TIMEOUT_MS },
      );
    });
  });

  describe('the display mode', () => {
    it('renders the two options under the translation keys, the first one active', () => {
      const { container } = renderInclude({ projects: PROJECTS });

      openDropdown(container);

      const options = modeOptionsOf(container);

      expect(options).toHaveLength(2);
      expect(options.map((option) => option.textContent)).toEqual([
        echoKey(MODE_ALL_KEY),
        echoKey(MODE_SELECTED_KEY),
      ]);
      expect(requestedKeys()).toEqual(expect.arrayContaining([MODE_ALL_KEY, MODE_SELECTED_KEY]));

      expect(options[0].getAttribute('data-qa-active-toggle')).toBe('true');
      expect(options[0].classList.contains('-active')).toBe(true);
      expect(options[1].getAttribute('data-qa-active-toggle')).toBe('false');
      expect(modeRadioOf(container, 0).checked).toBe(true);
      expect(modeRadioOf(container, 1).checked).toBe(false);
    });

    it('narrows the list to the selected projects once the selected option is chosen', () => {
      const { container } = renderInclude({ projects: PROJECTS, selectedProjectHrefs: CURRENT_AND_BETA });

      openDropdown(container);

      expect(rowIdsOf(container)).toEqual(PROJECT_IDS_BY_NAME);

      fireEvent.click(modeRadioOf(container, 1));

      expect(modeOptionsOf(container)[1].getAttribute('data-qa-active-toggle')).toBe('true');
      // The two projects the query filters by, the page's own project included.
      expect(rowIdsOf(container)).toEqual([BETA_ID, CURRENT_PROJECT_ID]);
    });
  });

  describe('applying the selection', () => {
    it('reports the selection once and closes the dropdown', () => {
      const { container, onApply } = renderInclude({
        projects: PROJECTS,
        selectedProjectHrefs: ONLY_CURRENT_PROJECT,
      });

      openDropdown(container);
      fireEvent.click(checkboxOf(rowOf(container, BETA_ID)));
      fireEvent.click(applyButtonOf(container));

      expect(onApply).toHaveBeenCalledTimes(1);
      expect(onApply).toHaveBeenCalledWith({
        projectHrefs: [CURRENT_PROJECT_HREF, BETA_HREF],
        includeSubprojects: true,
      });
      expect(dropdownBodyOf(container)).toBeNull();
      expect(listOf(container)).toBeNull();
    });

    it('reports the page own project with the project the user added even when the query names none', () => {
      // The calendar page's shape: its URL names no query, so the query document carries no project
      // filter and `selectedProjectHrefs` is empty. The page's own project still belongs to the
      // selection the view writes, as `projectsInFilter$` keeps it in the Angular control's.
      const { container, onApply } = renderInclude({ projects: PROJECTS });

      expect(badgeOf(container).textContent).toBe('1');

      openDropdown(container);
      fireEvent.click(checkboxOf(rowOf(container, BETA_ID)));

      expect(badgeOf(container).textContent).toBe('2');

      fireEvent.click(applyButtonOf(container));

      expect(onApply).toHaveBeenCalledTimes(1);
      expect(onApply).toHaveBeenCalledWith({
        projectHrefs: [BETA_HREF, CURRENT_PROJECT_HREF],
        includeSubprojects: true,
      });
    });

    it('keeps the page own project in the applied selection after a search that hides its row', () => {
      const { container, onApply } = renderInclude({ projects: PROJECTS });

      openDropdown(container);
      typeSearch(container, 'Beta');

      // The row survives the term only as the match itself: the page's project is not on screen.
      expect(rowIdsOf(container)).toEqual([BETA_ID]);
      expect(badgeOf(container).textContent).toBe('1');

      fireEvent.click(checkboxOf(rowOf(container, BETA_ID)));
      fireEvent.click(applyButtonOf(container));

      expect(onApply).toHaveBeenCalledWith({
        projectHrefs: [BETA_HREF, CURRENT_PROJECT_HREF],
        includeSubprojects: true,
      });
    });

    it('reports the same selection again without duplicating a project when the view hands it back', () => {
      const { container, onApply, rerender } = renderInclude({ projects: PROJECTS });

      openDropdown(container);
      fireEvent.click(checkboxOf(rowOf(container, BETA_ID)));
      fireEvent.click(applyButtonOf(container));

      const applied = onApply.mock.calls[0][0];

      expect(applied.projectHrefs).toEqual([BETA_HREF, CURRENT_PROJECT_HREF]);

      // The view writes what it was told into the query and hands it back as the selection.
      rerender({ selectedProjectHrefs: applied.projectHrefs });

      openDropdown(container);
      fireEvent.click(applyButtonOf(container));

      expect(onApply).toHaveBeenCalledTimes(2);
      expect(onApply.mock.calls[1][0]).toEqual({
        projectHrefs: [BETA_HREF, CURRENT_PROJECT_HREF],
        includeSubprojects: true,
      });
      expect(onApply.mock.calls[1][0].projectHrefs).toHaveLength(2);
    });
  });

  describe('loading the project list', () => {
    it('shows the loading indicator while the view loads and drops it when the view is done', () => {
      const { container, rerender } = renderInclude({ projects: PROJECTS, loading: true });

      openDropdown(container);

      const loading = queryOrFail<HTMLElement>(container, LOADING_SELECTOR);

      expect(loading.getAttribute('aria-busy')).toBe('true');
      expect(listOf(container)).toBeNull();
      expect(applyButtonOf(container).disabled).toBe(true);

      rerender({ loading: false });

      expect(container.querySelector(LOADING_SELECTOR)).toBeNull();
      expect(listOf(container)).not.toBeNull();
      expect(applyButtonOf(container).disabled).toBe(false);
      // The list came from the view, so nothing was requested.
      expect(collectionStub.mock).not.toHaveBeenCalled();
    });

    it('draws the replaced loader: nine 12px bars indented in a 200 by 140 box', () => {
      const { container } = renderInclude({ projects: PROJECTS, loading: true });

      openDropdown(container);

      const loading = queryOrFail<HTMLElement>(container, LOADING_SELECTOR);
      const svg = queryOrFail<SVGSVGElement>(loading, 'svg');
      const bars = Array.from(svg.querySelectorAll('rect'));

      expect(svg.getAttribute('viewBox')).toBe('0 0 200 140');
      expect(bars).toHaveLength(9);
      // The offsets the replaced loader indents its bars by, in the order it draws them: the
      // first bar spans the row, the next two sit one level in, and so on down the tree.
      expect(bars.map((bar) => bar.getAttribute('x'))).toEqual(['0', '10', '10', '20', '20', '0', '10', '10', '0']);
      expect(bars.map((bar) => bar.getAttribute('y'))).toEqual(['0', '16', '32', '48', '64', '80', '96', '112', '128']);
      expect(bars.map((bar) => bar.getAttribute('height'))).toEqual(Array(9).fill('12'));
      expect(bars.map((bar) => bar.getAttribute('width'))).toEqual(Array(9).fill('100%'));
      // The one colour the loader was given, as the CSS custom property it resolves through.
      expect(bars.map((bar) => bar.getAttribute('fill'))).toEqual(Array(9).fill('var(--bgColor-neutral-muted)'));
    });

    it('renders its own list while the page keeps reporting that the view is loading', async () => {
      installCsrfMeta();
      const stub = stubProjectCollection(
        [projectsCollectionUrl('')],
        () => halResponse({ _embedded: { elements: PROJECTS } }),
      );
      // The calendar page's shape: its URL names no query, so no query document ever arrives and
      // the chrome reports the view as loading for as long as it is open. That is not this
      // control's loading, and it must not hold the list, its rows or its actions back.
      const { container } = renderInclude({ loading: true });

      openDropdown(container);

      await waitFor(
        () => { expect(rowIdsOf(container)).toEqual(PROJECT_IDS_BY_NAME); },
        { timeout: REQUEST_TIMEOUT_MS },
      );

      expect(container.querySelector(LOADING_SELECTOR)).toBeNull();
      expect(listOf(container)).not.toBeNull();
      expect(clearButtonOf(container).disabled).toBe(false);
      expect(applyButtonOf(container).disabled).toBe(false);
      expect(stub.urls()).toEqual([projectsCollectionUrl('')]);
    });

    it('loads the project collection itself when neither a list nor a loader is supplied', async () => {
      installCsrfMeta();
      const stub = stubProjectCollection(
        [projectsCollectionUrl('')],
        () => halResponse({ _embedded: { elements: PROJECTS } }),
      );
      const { container } = renderInclude();

      openDropdown(container);

      // The request is debounced, so nothing is asked for the moment the dropdown opens.
      expect(stub.urls()).toEqual([]);
      expect(container.querySelector(LOADING_SELECTOR)).not.toBeNull();

      await waitFor(
        () => { expect(rowIdsOf(container)).toEqual(PROJECT_IDS_BY_NAME); },
        { timeout: REQUEST_TIMEOUT_MS },
      );

      expect(container.querySelector(LOADING_SELECTOR)).toBeNull();
      expect(stub.urls()).toEqual([projectsCollectionUrl('')]);
      // The transport's own headers, read from the token the page rendered.
      expect(stub.requests[0].init?.headers).toMatchObject({
        Accept: 'application/hal+json',
        'X-CSRF-Token': CSRF_TOKEN,
      });
      expect(document.querySelectorAll(CSRF_META_SELECTOR)).toHaveLength(1);
    });

    it('reports a rejected load once and leaves the trigger working', async () => {
      installCsrfMeta();
      const stub = stubProjectCollection(
        [projectsCollectionUrl('')],
        () => halResponse({ message: LOAD_FAILURE_MESSAGE }, 500),
      );
      const { container } = renderInclude();

      openDropdown(container);

      await waitFor(
        () => { expect(container.querySelector(ERROR_TOAST_SELECTOR)).not.toBeNull(); },
        { timeout: REQUEST_TIMEOUT_MS },
      );

      const toasts = Array.from(container.querySelectorAll(ERROR_TOAST_SELECTOR));

      expect(toasts).toHaveLength(1);
      expect(toasts[0]).toHaveTextContent(LOAD_FAILURE_MESSAGE);
      expect(container.querySelector(LOADING_SELECTOR)).toBeNull();
      expect(stub.urls()).toEqual([projectsCollectionUrl('')]);
      // The list failed, not the toolbar: the dropdown is still open and the trigger still works.
      expect(dropdownBodyOf(container)).not.toBeNull();

      fireEvent.click(triggerOf(container));

      expect(dropdownBodyOf(container)).toBeNull();

      fireEvent.click(triggerOf(container));

      expect(dropdownBodyOf(container)).not.toBeNull();
      expect(triggerOf(container).getAttribute('aria-expanded')).toBe('true');
    });
  });

  describe('markup safety', () => {
    it('renders a hostile project name as literal text and creates no element from it', () => {
      const { container } = renderInclude({ projects: [CURRENT_PROJECT, HOSTILE_PROJECT] });

      openDropdown(container);

      const row = rowOf(container, HOSTILE_ID);

      expect(rowIdsOf(container)).toContain(HOSTILE_ID);
      expect(labelOf(row).textContent).toContain(HOSTILE_NAME);
      expect(container.textContent).toContain(HOSTILE_NAME);
      expect(container.querySelector('img')).toBeNull();
      expect((window as unknown as Record<string, unknown>)[PWNED_FLAG]).toBeUndefined();
    });
  });

  describe('side effects', () => {
    it('writes no storage, reads no cookie and requests nothing while a selection is applied', () => {
      // Prototype spies cover every web storage instance and both cookie accessors without this
      // tree naming either.
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
      const clear = vi.spyOn(Storage.prototype, 'clear');
      const cookieRead = vi.spyOn(Document.prototype, 'cookie', 'get');
      const cookieWrite = vi.spyOn(Document.prototype, 'cookie', 'set');

      const { container, onApply } = renderInclude({
        projects: PROJECTS,
        selectedProjectHrefs: ONLY_CURRENT_PROJECT,
      });

      openDropdown(container);
      fireEvent.click(checkboxOf(rowOf(container, BETA_ID)));
      fireEvent.click(applyButtonOf(container));

      // Without this the assertions below would hold for a control that did nothing at all.
      expect(onApply).toHaveBeenCalledWith({
        projectHrefs: [CURRENT_PROJECT_HREF, BETA_HREF],
        includeSubprojects: true,
      });
      expect(collectionStub.mock).not.toHaveBeenCalled();
      expect(setItem).not.toHaveBeenCalled();
      expect(removeItem).not.toHaveBeenCalled();
      expect(clear).not.toHaveBeenCalled();
      expect(cookieRead).not.toHaveBeenCalled();
      expect(cookieWrite).not.toHaveBeenCalled();
    });
  });
});

