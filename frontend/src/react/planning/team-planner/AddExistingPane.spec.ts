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
  act, cleanup, fireEvent, render, waitFor,
} from '@testing-library/react';
import {
  Fragment, createElement,
} from 'react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { Draggable } from '@fullcalendar/interaction';
import {
  ADD_EXISTING_SEARCH_DEBOUNCE_MS,
  AddExistingPane,
  buildDropZoneFilterParams,
  buildPlannerDropValues,
  searchFilters,
} from './AddExistingPane';
import type { PlannerWorkPackage } from './AddExistingPane';
import { ToastProvider, useToast } from '../components/Toast';
import type { ToastApi } from '../components/Toast';
import type { QueryProps } from '../query/useQueryProps';

const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';

// Every value below is synthetic: a spec never carries a real token, and the token itself only has
// to be a string the page's meta tag can hold.
const CSRF_TOKEN = 'test-csrf-token';
const ASSET_HOST = '/assets/';
const SEARCH_TERM = 'Task';
const SECOND_TERM = 'Review';
const PROJECT_ID = '42';
const EXCLUDED_ID = '1';
const INCLUDED_ID = '2';
const OTHER_ID = '3';
const PANE_SELECTOR = "[data-test-selector='add-existing-pane']";
const SEARCH_INPUT_SELECTOR = "[data-test-selector='op-add-existing-pane--search-input'] input";
const EMPTY_STATE_SELECTOR = "[data-test-selector='op-add-existing-pane--empty-state']";
const IMAGE_SELECTOR = '.op-add-existing-pane--empty-state-image';

/**
 * The only addresses a search may travel to: the work package collection, global and
 * project-scoped, which is what `workPackagesPath` builds. Every other address is a stray request
 * and fails the case that made it.
 */
const SEARCH_PATHS = ['/api/v3/work_packages', `/api/v3/projects/${PROJECT_ID}/work_packages`];

/**
 * A string shaped like markup, carried by a subject and by a project name. It renders as text and
 * its handler never runs.
 */
const HOSTILE_TEXT = '<img src=x onerror="window.pwnedByAddExistingPane = true">';

// A search waits for the debounce, and the host this suite runs on is shared: the wait is the
// debounce plus a generous margin for the request that follows it.
const SETTLE_TIMEOUT = ADD_EXISTING_SEARCH_DEBOUNCE_MS * 8;

const DEFAULT_PROPS:QueryProps = {
  f: [
    { n: 'status', o: 'o', v: [] },
    { n: 'datesInterval', o: '<>d', v: ['2026-01-01', '2026-01-31'] },
    { n: 'assignee', o: '=', v: ['7'] },
  ],
};

/** A HAL collection, as API v3 answers a work package search. */
function collectionOf(documents:unknown[]):Response {
  return jsonResponse({ _type: 'Collection', _embedded: { elements: documents } });
}

function jsonResponse(body:unknown, status = 200):Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/hal+json' },
  });
}

/** An error the API reported, in the HAL error document the client maps to a typed error. */
function errorResponse(status:number, message:string):Response {
  return jsonResponse({ _type: 'Error', message }, status);
}

/** One work package as the API renders it, with the links a card reads. */
function workPackageDocument(id:number, subject:string, projectName = 'Demo project'):Record<string, unknown> {
  return {
    _type: 'WorkPackage',
    id,
    displayId: `${id}`,
    subject,
    startDate: '2026-01-05',
    dueDate: '2026-01-07',
    duration: 'P3D',
    _links: {
      self: { href: `/api/v3/work_packages/${id}` },
      project: { href: '/api/v3/projects/42', title: projectName },
      status: { href: '/api/v3/statuses/1', title: 'In progress' },
      assignee: { href: '/api/v3/users/7', title: 'Bernd' },
    },
  };
}

/** The path of an address a request was issued to. */
function pathOf(input:unknown):string {
  return new URL(String(input), window.location.origin).pathname;
}

/** The turns a request's answer takes to reach the pane's state, which no assertion may precede. */
async function flushMicrotasks():Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function plannerWorkPackage(overrides:Partial<PlannerWorkPackage> = {}):PlannerWorkPackage {
  return {
    id: INCLUDED_ID,
    href: `/api/v3/work_packages/${INCLUDED_ID}`,
    subject: 'Task 2',
    displayId: INCLUDED_ID,
    startDate: '2026-01-05',
    dueDate: '2026-01-07',
    duration: 'P3D',
    project: { name: 'Demo project' },
    status: { name: 'In progress' },
    assignee: { href: '/api/v3/users/7' },
    ...overrides,
  };
}

interface PaneOptions {
  queryProps?:QueryProps;
  projectId?:string;
  excludedWorkPackageIds?:string[];
  /**
   * Set to mount a probe beside the pane that reports the toast interface the pane uses, which is
   * the only way to observe that a report was made: a message is raised by a view calling the hook,
   * never by marking up the provider.
   */
  toastHandle?:ToastApiHandle;
}

interface ToastApiHandle {
  api?:ToastApi;
}

/** Reports the provider's toast interface out to the spec. */
function ToastApiCapture({ handle }:{ handle:ToastApiHandle }):ReactElement | null {
  handle.api = useToast();
  return null;
}

interface RenderedPane {
  container:HTMLElement;
  unmount:() => void;
  rerender:(changes:PaneOptions) => void;
  onOpenWorkPackage:Mock<(workPackageId:string) => void>;
  /** Types a term into the pane's search field, as the page object does. */
  search:(term:string) => void;
}

describe('AddExistingPane', () => {
  let csrfMeta:HTMLMetaElement;
  let fetchMock:Mock;
  /** What the stubbed API answers the next search with, which a case replaces as it needs. */
  let respond:() => Response | Promise<Response>;

  /** The element the pane is mounted from, with the spy the caller already created. */
  function paneElement(
    options:PaneOptions,
    onOpenWorkPackage:Mock<(workPackageId:string) => void>,
  ):ReactElement {
    const props = {
      queryProps: options.queryProps ?? DEFAULT_PROPS,
      projectId: options.projectId,
      excludedWorkPackageIds: options.excludedWorkPackageIds,
      onOpenWorkPackage,
    };

    const pane = createElement(AddExistingPane, props);

    return createElement(
      ToastProvider,
      null,
      options.toastHandle === undefined
        ? pane
        : createElement(Fragment, null, pane, createElement(ToastApiCapture, { handle: options.toastHandle })),
    );
  }

  function renderPane(options:PaneOptions = {}):RenderedPane {
    const onOpenWorkPackage = vi.fn<(workPackageId:string) => void>();
    const { container, unmount, rerender } = render(paneElement(options, onOpenWorkPackage));

    return {
      container,
      unmount,
      onOpenWorkPackage,
      rerender: (changes:PaneOptions):void => {
        rerender(paneElement({ ...options, ...changes }, onOpenWorkPackage));
      },
      search: (term:string):void => {
        fireEvent.change(elementOf(container, SEARCH_INPUT_SELECTOR), { target: { value: term } });
      },
    };
  }

  /** The one element a selector must match, so a missing card fails on the lookup itself. */
  function elementOf(container:HTMLElement, selector:string):HTMLElement {
    const element = container.querySelector<HTMLElement>(selector);

    if (element === null) {
      throw new Error(`The pane rendered no "${selector}".`);
    }

    return element;
  }

  /** The URL of the `index`th request the pane issued. */
  function requestUrlAt(index:number):string {
    const call = fetchMock.mock.calls[index] as [string, RequestInit | undefined] | undefined;

    if (call === undefined) {
      throw new Error(`The pane issued no request at index ${index}.`);
    }

    return call[0];
  }

  /** The init the pane issued the `index`th request with. */
  function requestInitAt(index:number):RequestInit {
    const init = (fetchMock.mock.calls[index] as [string, RequestInit | undefined] | undefined)?.[1];

    if (init === undefined) {
      throw new Error(`The pane issued no request with an init at index ${index}.`);
    }

    return init;
  }

  /** The `filters` parameter of a request URL, decoded. */
  function filtersOf(url:string):Record<string, { operator:string; values:unknown[] }>[] {
    const encoded = new URL(url, window.location.origin).searchParams.get('filters');

    return JSON.parse(encoded ?? '[]') as Record<string, { operator:string; values:unknown[] }>[];
  }

  beforeEach(() => {
    // The browser page is shared by every spec file, so a meta tag or a stub that outlived its case
    // would sign the next case's requests.
    document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());

    csrfMeta = document.createElement('meta');
    csrfMeta.name = 'csrf-token';
    csrfMeta.content = CSRF_TOKEN;
    document.head.append(csrfMeta);

    // The translator every view reads its labels from is installed once for the browser session;
    // here it answers with the key it was asked for, which keeps the assertions free of copy.
    vi.stubGlobal('I18n', { t: (key:string) => `t:${key}`, locale: 'en' });
    // `imagePath` reads the asset host the entry point publishes on the global object.
    vi.stubGlobal('publicAssetPath', ASSET_HOST);

    // The stub answers the work package collection only: an address the endpoint module does not
    // produce is a stray request and fails the case that made it.
    respond = () => collectionOf([workPackageDocument(Number(INCLUDED_ID), 'Task 2')]);

    fetchMock = vi.fn((input:RequestInfo | URL) => {
      const path = pathOf(input);

      if (!SEARCH_PATHS.includes(path)) {
        throw new Error(`The pane requested "${path}", which is not a work package search.`);
      }

      return Promise.resolve(respond());
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    // The tree goes with the case that made it, rather than with whatever the runner cleans up for it.
    cleanup();

    // Nothing this pane needs may be fetched from anywhere the endpoint module does not produce.
    const stray = fetchMock.mock.calls
      .map((call) => pathOf(call[0]))
      .filter((path) => !SEARCH_PATHS.includes(path));

    if (stray.length > 0) {
      throw new Error(`The pane requested ${stray.join(', ')}, which is not a work package search.`);
    }

    csrfMeta.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('before a search', () => {
    it('renders the pane, its search field and the illustration without asking the API', () => {
      const { container } = renderPane();

      const pane = container.querySelector(PANE_SELECTOR);
      expect(pane).not.toBeNull();
      expect(pane).toHaveClass('op-add-existing-pane', 'op-team-planner--add-existing-pane');

      const input = container.querySelector(SEARCH_INPUT_SELECTOR);
      expect(input).toHaveAttribute('type', 'search');
      // The field carries no `<label>`, so its id and name are what name it for assistive technology;
      // the id sits on the input rather than on the wrapper the selector finds.
      expect(input).toHaveAttribute('id', 'op-add-existing-pane--search');
      expect(input).toHaveAttribute('name', 'op-add-existing-pane--search');
      expect(input).toHaveAttribute('placeholder', 't:js.team_planner.quick_add.search_placeholder');
      expect(input).toHaveAttribute('aria-label', 't:js.team_planner.quick_add.search_placeholder');
      expect(container.querySelector('.icon-search')).not.toBeNull();

      const emptyState = container.querySelector(EMPTY_STATE_SELECTOR);
      expect(emptyState).not.toBeNull();
      expect(emptyState?.querySelector('.op-add-existing-pane--empty-state-text'))
        .toHaveTextContent('t:js.team_planner.quick_add.empty_state');

      const image = emptyState?.querySelector(IMAGE_SELECTOR);
      expect(image).toHaveAttribute('src', `${ASSET_HOST}assets/images/team-planner/add-existing-pane--empty-state.gif`);
      expect(image).toHaveAttribute('alt', '');

      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('the search', () => {
    it('issues one request for a settled term, with the typeahead filter and no page limit', async () => {
      const pane = renderPane({ projectId: PROJECT_ID });

      pane.search(SEARCH_TERM);

      await waitFor(() => { expect(fetchMock).toHaveBeenCalledTimes(1); }, { timeout: SETTLE_TIMEOUT });

      const url = requestUrlAt(0);
      expect(url.startsWith(`/api/v3/projects/${PROJECT_ID}/work_packages?`)).toBe(true);
      expect(requestInitAt(0).method).toBe('GET');

      const request = new URL(url, window.location.origin);
      expect(request.searchParams.get('pageSize')).toBe('-1');
      expect(filtersOf(url)).toEqual([
        { status: { operator: 'o', values: [] } },
        { typeahead: { operator: '**', values: [SEARCH_TERM] } },
      ]);
    });

    describe('the debounce', () => {
      /** Types a term and lets `ms` of the debounce window pass, as a keyboard does. */
      async function typeAndWait(pane:RenderedPane, term:string, ms:number):Promise<void> {
        await act(async () => {
          pane.search(term);
          await vi.advanceTimersByTimeAsync(ms);
        });
      }

      /** Lets the settled term reach the API and its answer reach the pane. */
      async function settleSearch():Promise<void> {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(ADD_EXISTING_SEARCH_DEBOUNCE_MS);
          await flushMicrotasks();
        });
      }

      it('keeps the window the Angular pane waited with', () => {
        // The pane it replaces searched on `debounceTime(500)`; the timing is part of the behaviour
        // the feature specs watch for, so it is pinned rather than merely read.
        expect(ADD_EXISTING_SEARCH_DEBOUNCE_MS).toBe(500);
      });

      it('sends one request for a burst of keystrokes and one more for the next settled term', async () => {
        vi.useFakeTimers();
        const pane = renderPane();

        // Three keystrokes, each arriving midway through the window the previous one opened, so no
        // term ever stands for a whole window and only the last one settles.
        await typeAndWait(pane, 'T', ADD_EXISTING_SEARCH_DEBOUNCE_MS / 2);
        await typeAndWait(pane, 'Ta', ADD_EXISTING_SEARCH_DEBOUNCE_MS / 2);
        await typeAndWait(pane, SEARCH_TERM, 0);

        expect(fetchMock).not.toHaveBeenCalled();

        await settleSearch();

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(filtersOf(requestUrlAt(0))).toEqual([
          { status: { operator: 'o', values: [] } },
          { typeahead: { operator: '**', values: [SEARCH_TERM] } },
        ]);

        // A search that has been answered once is asked again for the next settled term.
        await typeAndWait(pane, SECOND_TERM, ADD_EXISTING_SEARCH_DEBOUNCE_MS);
        await settleSearch();

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(filtersOf(requestUrlAt(1))).toEqual([
          { status: { operator: 'o', values: [] } },
          { typeahead: { operator: '**', values: [SECOND_TERM] } },
        ]);
      });
    });

    it('never sends a blank term, showing the illustration again when the field is cleared', async () => {
      const pane = renderPane();

      pane.search(SEARCH_TERM);
      await waitFor(() => { expect(fetchMock).toHaveBeenCalledTimes(1); }, { timeout: SETTLE_TIMEOUT });

      await act(async () => {
        pane.search('');
        await Promise.resolve();
      });

      expect(pane.container.querySelector(EMPTY_STATE_SELECTOR)).not.toBeNull();
      expect(pane.container.querySelector(IMAGE_SELECTOR)).not.toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('renders a card per result, with the selectors, the text and the drag attributes', async () => {
      const pane = renderPane();

      pane.search(SEARCH_TERM);

      const card = await waitFor(() => {
        const found = pane.container.querySelector(`[data-test-selector='op-add-existing-pane--wp-${INCLUDED_ID}']`);

        if (found === null) {
          throw new Error('The pane rendered no card for the work package the API returned.');
        }

        return found as HTMLElement;
      }, { timeout: SETTLE_TIMEOUT });

      expect(card).toHaveClass('op-wp-single-card', `op-wp-single-card-${INCLUDED_ID}`, 'op-add-existing-pane--wp');
      expect(card).toHaveAttribute('data-work-package-id', INCLUDED_ID);
      // The three days the representation describes, which FullCalendar draws the drag mirror with.
      expect(card).toHaveAttribute('data-duration', '3');
      expect(card).toHaveAttribute('role', 'button');
      expect(card).toHaveAttribute('tabindex', '0');
      expect(card).toHaveAttribute('title', 'Task 2 (In progress)');
      expect(card).not.toHaveAttribute('draggable', 'true');

      expect(card.querySelector('[data-test-selector="op-wp-single-card--content-subject"]'))
        .toHaveTextContent('Task 2');
      expect(card.querySelector('.op-wp-single-card--content-project-name'))
        .toHaveTextContent('- Demo project');
      expect(card.querySelector('.__ui-state-link.op-wp-single-card--content-id'))
        .toHaveAttribute('href', expect.stringContaining(`/work_packages/${INCLUDED_ID}`));
      expect(card.querySelector("[data-test-selector='op-wp-single-card--details-button']")).not.toBeNull();
      expect(pane.container.querySelector(EMPTY_STATE_SELECTOR)).toBeNull();
    });

    it.each<[string, string]>([
      [INCLUDED_ID, `/openproject/work_packages/${INCLUDED_ID}`],
      ['a/b', '/openproject/work_packages/a%2Fb'],
    ])('links a card to the one path segment its id names: %s', async (workPackageId, expectedHref) => {
      // The base path a subdirectory deployment publishes, so the address is read whole rather than
      // from its trailing segment.
      vi.stubGlobal('appBasePath', '/openproject');
      respond = () => collectionOf([{ ...workPackageDocument(Number(INCLUDED_ID), 'Task 2'), id: workPackageId }]);

      const pane = renderPane();
      pane.search(SEARCH_TERM);

      const anchor = await waitFor(() => {
        const found = pane.container.querySelector('.__ui-state-link.op-wp-single-card--content-id');

        if (found === null) {
          throw new Error('The pane rendered no work package link for the result the API returned.');
        }

        return found as HTMLElement;
      }, { timeout: SETTLE_TIMEOUT });

      expect(anchor).toHaveAttribute('href', expectedHref);
    });

    it('renders a card for every work package the search returned', async () => {
      respond = () => collectionOf([
        workPackageDocument(Number(INCLUDED_ID), 'Task 2'),
        workPackageDocument(Number(OTHER_ID), 'Task 3'),
      ]);

      const pane = renderPane();

      pane.search(SEARCH_TERM);

      await waitFor(() => {
        expect(pane.container.querySelectorAll("[data-test-selector^='op-add-existing-pane--wp-']")).toHaveLength(2);
      }, { timeout: SETTLE_TIMEOUT });

      const ids = Array.from(pane.container.querySelectorAll<HTMLElement>('.op-add-existing-pane--wp'))
        .map((card) => card.dataset.workPackageId);

      expect(ids).toEqual([INCLUDED_ID, OTHER_ID]);
      expect(pane.container.querySelector(`[data-test-selector='op-add-existing-pane--wp-${OTHER_ID}']`))
        .toHaveClass('op-wp-single-card', `op-wp-single-card-${OTHER_ID}`, 'op-add-existing-pane--wp');
      expect(pane.container.querySelector(`[data-test-selector='op-add-existing-pane--wp-${OTHER_ID}']`))
        .toHaveTextContent('Task 3');
    });

    it('leaves out the work packages the planner already shows', async () => {
      respond = () => collectionOf([
        workPackageDocument(Number(EXCLUDED_ID), 'Task 1'),
        workPackageDocument(Number(INCLUDED_ID), 'Task 2'),
      ]);

      const pane = renderPane({ excludedWorkPackageIds: [EXCLUDED_ID] });

      pane.search(SEARCH_TERM);

      await waitFor(() => {
        expect(pane.container.querySelector(`[data-test-selector='op-add-existing-pane--wp-${INCLUDED_ID}']`)).not.toBeNull();
      }, { timeout: SETTLE_TIMEOUT });

      expect(pane.container.querySelector(`[data-test-selector='op-add-existing-pane--wp-${EXCLUDED_ID}']`)).toBeNull();
    });

    it('says so in words, without the illustration, when the search found nothing', async () => {
      respond = () => collectionOf([]);

      const pane = renderPane();

      pane.search(SEARCH_TERM);

      await waitFor(() => {
        expect(pane.container.querySelector(EMPTY_STATE_SELECTOR)).not.toBeNull();
      }, { timeout: SETTLE_TIMEOUT });

      const emptyState = pane.container.querySelector(EMPTY_STATE_SELECTOR);
      expect(emptyState?.querySelector('.op-add-existing-pane--empty-state-text'))
        .toHaveTextContent('t:js.autocompleter.notFoundText');
      expect(emptyState?.querySelector(IMAGE_SELECTOR)).toBeNull();
    });

    it('asks again when the page filters change, and never with the assignee or the date window', async () => {
      const pane = renderPane();

      pane.search(SEARCH_TERM);
      await waitFor(() => { expect(fetchMock).toHaveBeenCalledTimes(1); }, { timeout: SETTLE_TIMEOUT });

      await act(async () => {
        pane.rerender({ queryProps: { f: [{ n: 'status', o: '=', v: ['1'] }] } });
        await Promise.resolve();
      });

      await waitFor(() => { expect(fetchMock).toHaveBeenCalledTimes(2); }, { timeout: SETTLE_TIMEOUT });

      expect(filtersOf(requestUrlAt(1))).toEqual([
        { status: { operator: '=', values: ['1'] } },
        { typeahead: { operator: '**', values: [SEARCH_TERM] } },
      ]);
    });

    it('reports a failed search through the toast and keeps the pane usable', async () => {
      respond = () => errorResponse(500, 'Search failed');

      const toastHandle:ToastApiHandle = {};
      const pane = renderPane({ toastHandle });
      const api = toastHandle.api;

      if (api === undefined) {
        throw new Error('The probe reported no toast interface.');
      }

      const showApiError = vi.spyOn(api, 'showApiError');

      pane.search(SEARCH_TERM);

      await waitFor(() => {
        expect(showApiError).toHaveBeenCalledTimes(1);
      }, { timeout: SETTLE_TIMEOUT });

      const [error, fallback] = showApiError.mock.calls[0] as [unknown, string];

      expect(error).toMatchObject({ status: 500, message: 'Search failed' });
      // The key the view names, carried back by the stubbed translator: the assertion targets the
      // key that was asked for, never the copy a real translation would return.
      expect(fallback).toBe('t:js.hal.error.general');

      expect(pane.container.querySelector(PANE_SELECTOR)).not.toBeNull();
      expect(pane.container.querySelector('[data-test-selector^="op-add-existing-pane--wp-"]')).toBeNull();
      expect(pane.container.querySelector(EMPTY_STATE_SELECTOR)).not.toBeNull();
    });

    it('renders a hostile subject and project name as text and creates no markup from them', async () => {
      respond = () => collectionOf([
        workPackageDocument(Number(INCLUDED_ID), HOSTILE_TEXT, HOSTILE_TEXT),
      ]);

      const pane = renderPane();

      pane.search(SEARCH_TERM);

      await waitFor(() => {
        expect(pane.container.querySelector(`.op-wp-single-card-${INCLUDED_ID}`)).not.toBeNull();
      }, { timeout: SETTLE_TIMEOUT });

      const card = pane.container.querySelector(`.op-wp-single-card-${INCLUDED_ID}`);

      expect(card?.querySelector('[data-test-selector="op-wp-single-card--content-subject"]'))
        .toHaveTextContent(HOSTILE_TEXT);
      expect(card?.querySelector('.op-wp-single-card--content-project-name'))
        .toHaveTextContent(HOSTILE_TEXT);
      expect(card?.querySelectorAll('img')).toHaveLength(0);
      expect(pane.container.querySelectorAll('img')).toHaveLength(0);
      expect((window as unknown as Record<string, unknown>).pwnedByAddExistingPane).toBeUndefined();
    });
  });

  describe('opening a result', () => {
    async function renderWithResult():Promise<RenderedPane> {
      const pane = renderPane();

      pane.search(SEARCH_TERM);

      await waitFor(() => {
        expect(pane.container.querySelector(`.op-wp-single-card-${INCLUDED_ID}`)).not.toBeNull();
      }, { timeout: SETTLE_TIMEOUT });

      return pane;
    }

    it('opens the work package when the card is clicked', async () => {
      const pane = await renderWithResult();

      fireEvent.click(elementOf(pane.container, `.op-wp-single-card-${INCLUDED_ID}`));

      expect(pane.onOpenWorkPackage).toHaveBeenCalledTimes(1);
      expect(pane.onOpenWorkPackage).toHaveBeenCalledWith(INCLUDED_ID);
    });

    it('opens the work package from the info button, once', async () => {
      const pane = await renderWithResult();

      fireEvent.click(elementOf(pane.container, "[data-test-selector='op-wp-single-card--details-button']"));

      expect(pane.onOpenWorkPackage).toHaveBeenCalledTimes(1);
      expect(pane.onOpenWorkPackage).toHaveBeenCalledWith(INCLUDED_ID);
    });

    it('opens the work package from the keyboard', async () => {
      const pane = await renderWithResult();
      const card = elementOf(pane.container, `.op-wp-single-card-${INCLUDED_ID}`);

      fireEvent.keyDown(card, { key: 'Enter' });
      fireEvent.keyDown(card, { key: ' ' });

      expect(pane.onOpenWorkPackage).toHaveBeenCalledTimes(2);
    });
  });

  describe('dragging', () => {
    it('registers the drag on the result list and releases it when the pane unmounts', async () => {
      const destroy = vi.spyOn(Draggable.prototype, 'destroy');

      const pane = renderPane();
      pane.search(SEARCH_TERM);

      await waitFor(() => {
        expect(pane.container.querySelector(`.op-wp-single-card-${INCLUDED_ID}`)).not.toBeNull();
      }, { timeout: SETTLE_TIMEOUT });

      // Registered while the results stand, and not yet released.
      expect(destroy).not.toHaveBeenCalled();

      pane.unmount();

      expect(destroy).toHaveBeenCalledTimes(1);
    });

    it('keeps the registration when the page reports the work packages it now draws', async () => {
      const destroy = vi.spyOn(Draggable.prototype, 'destroy');
      respond = () => collectionOf([
        workPackageDocument(Number(INCLUDED_ID), 'Task 2'),
        workPackageDocument(Number(OTHER_ID), 'Task 3'),
      ]);

      const pane = renderPane();
      pane.search(SEARCH_TERM);

      await waitFor(() => {
        expect(pane.container.querySelector(`.op-wp-single-card-${OTHER_ID}`)).not.toBeNull();
      }, { timeout: SETTLE_TIMEOUT });

      // The planner reports the ids its timeline draws as its query is answered, and this pane leaves
      // out the cards they name: a registration replaced for that change would end a gesture already
      // under the pointer, and the drop would reach no lane.
      pane.rerender({ excludedWorkPackageIds: [OTHER_ID] });

      await waitFor(() => {
        expect(pane.container.querySelector(`.op-wp-single-card-${OTHER_ID}`)).toBeNull();
      }, { timeout: SETTLE_TIMEOUT });

      expect(pane.container.querySelector(`.op-wp-single-card-${INCLUDED_ID}`)).not.toBeNull();
      expect(destroy).not.toHaveBeenCalled();
    });
  });

  describe('teardown', () => {
    it('clears the debounce, so a term typed and abandoned is never sent', async () => {
      vi.useFakeTimers();
      respond = () => new Promise<Response>(() => {
        // A request the API never answers: the pane may not wait for it either.
      });

      const pane = renderPane();
      pane.search(SEARCH_TERM);
      pane.unmount();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(ADD_EXISTING_SEARCH_DEBOUNCE_MS);
        await flushMicrotasks();
      });

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('writes a late answer nowhere and warns about nothing', async () => {
      vi.useFakeTimers();
      const consoleError = vi.spyOn(console, 'error');
      const pending:((response:Response) => void)[] = [];

      respond = () => new Promise<Response>((resolve) => {
        pending.push(resolve);
      });

      const pane = renderPane();
      pane.search(SEARCH_TERM);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(ADD_EXISTING_SEARCH_DEBOUNCE_MS);
        await flushMicrotasks();
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);

      pane.unmount();

      await act(async () => {
        pending.forEach((resolve) => resolve(collectionOf([
          workPackageDocument(Number(INCLUDED_ID), 'Task 2'),
        ])));
        await flushMicrotasks();
      });

      expect(consoleError).not.toHaveBeenCalled();
      expect(pane.container.childElementCount).toBe(0);
    });
  });

  describe('what it writes', () => {
    it('leaves storage and the cookie jar untouched', async () => {
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      const cookies = document.cookie;

      const pane = renderPane();
      pane.search(SEARCH_TERM);

      await waitFor(() => {
        expect(pane.container.querySelector(`.op-wp-single-card-${INCLUDED_ID}`)).not.toBeNull();
      }, { timeout: SETTLE_TIMEOUT });

      expect(setItem).not.toHaveBeenCalled();
      expect(document.cookie).toBe(cookies);
    });
  });
});

describe('the drop zone request', () => {
  it('reuses the page filters but the assignee and the date window, and adds the term last', () => {
    const params = buildDropZoneFilterParams({
      queryProps: DEFAULT_PROPS,
      projectId: PROJECT_ID,
      search: SEARCH_TERM,
    });

    expect(params.pageSize).toBe('-1');

    const filters = JSON.parse(String(params.filters)) as Record<string, { operator:string; values:unknown[] }>[];

    expect(filters).toEqual([
      { status: { operator: 'o', values: [] } },
      { typeahead: { operator: '**', values: [SEARCH_TERM] } },
    ]);
  });

  it('leaves the settings it read untouched', () => {
    const queryProps:QueryProps = {
      f: [
        { n: 'assignee', o: '=', v: ['7'] },
        { n: 'datesInterval', o: '<>d', v: ['2026-01-01', '2026-01-31'] },
        { n: 'status', o: 'o', v: [] },
      ],
    };
    const snapshot = structuredClone(queryProps);

    buildDropZoneFilterParams({ queryProps, projectId: PROJECT_ID, search: SEARCH_TERM });

    expect(queryProps).toEqual(snapshot);
  });

  it('carries the boolean shorthand and drops a value it cannot send', () => {
    expect(searchFilters({
      f: [
        { n: 'subproject', o: '=', v: true },
        { n: 'version', o: '=', v: [null, '12'] },
      ],
    }, SEARCH_TERM)).toEqual([
      ['subproject', '=', true],
      ['version', '=', ['12']],
      ['typeahead', '**', [SEARCH_TERM]],
    ]);
  });
});

describe('the values a drop asks for', () => {
  const DROP_DATE = '2024-06-11';
  const ASSIGNEE_HREF = '/api/v3/users/7';

  it.each<[string | null, string]>([
    ['P5D', 'P5D'],
    ['P3D', 'P3D'],
    [null, 'P1D'],
  ])('asks for the duration it found, or a single day when there is none: %s', (duration, expected) => {
    expect(buildPlannerDropValues(plannerWorkPackage({ duration }), DROP_DATE, ASSIGNEE_HREF)).toEqual({
      startDate: DROP_DATE,
      duration: expected,
      assignee: { href: ASSIGNEE_HREF },
    });
  });

  it('leaves the work package it read untouched', () => {
    const workPackage = plannerWorkPackage({ duration: null });
    const snapshot = structuredClone(workPackage);

    buildPlannerDropValues(workPackage, DROP_DATE, ASSIGNEE_HREF);

    expect(workPackage).toEqual(snapshot);
  });
});
