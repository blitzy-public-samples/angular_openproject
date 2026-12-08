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
  act, fireEvent, render, waitFor,
} from '@testing-library/react';
import { createElement } from 'react';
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
import { ToastProvider } from '../components/Toast';
import type { QueryProps } from '../query/useQueryProps';

const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';

// Every value below is synthetic: a spec never carries a real token, and the token itself only has
// to be a string the page's meta tag can hold.
const CSRF_TOKEN = 'test-csrf-token';
const ASSET_HOST = '/assets/';
const SEARCH_TERM = 'Task';
const PROJECT_ID = '42';
const EXCLUDED_ID = '1';
const INCLUDED_ID = '2';
const PANE_SELECTOR = "[data-test-selector='add-existing-pane']";
const SEARCH_INPUT_SELECTOR = "[data-test-selector='op-add-existing-pane--search-input'] input";
const EMPTY_STATE_SELECTOR = "[data-test-selector='op-add-existing-pane--empty-state']";
const IMAGE_SELECTOR = '.op-add-existing-pane--empty-state-image';
const TOAST_ERROR_SELECTOR = '.op-toast.-error';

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
function workPackageDocument(id:number, subject:string):Record<string, unknown> {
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
      project: { href: '/api/v3/projects/42', title: 'Demo project' },
      status: { href: '/api/v3/statuses/1', title: 'In progress' },
      assignee: { href: '/api/v3/users/7', title: 'Bernd' },
    },
  };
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

    return createElement(ToastProvider, null, createElement(AddExistingPane, props));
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

    fetchMock = vi.fn(() => Promise.resolve(collectionOf([
      workPackageDocument(Number(INCLUDED_ID), 'Task 2'),
    ])));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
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

      const request = new URL(url, window.location.origin);
      expect(request.searchParams.get('pageSize')).toBe('-1');
      expect(filtersOf(url)).toEqual([
        { status: { operator: 'o', values: [] } },
        { typeahead: { operator: '**', values: [SEARCH_TERM] } },
      ]);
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

    it('leaves out the work packages the planner already shows', async () => {
      fetchMock.mockImplementation(() => Promise.resolve(collectionOf([
        workPackageDocument(Number(EXCLUDED_ID), 'Task 1'),
        workPackageDocument(Number(INCLUDED_ID), 'Task 2'),
      ])));

      const pane = renderPane({ excludedWorkPackageIds: [EXCLUDED_ID] });

      pane.search(SEARCH_TERM);

      await waitFor(() => {
        expect(pane.container.querySelector(`[data-test-selector='op-add-existing-pane--wp-${INCLUDED_ID}']`)).not.toBeNull();
      }, { timeout: SETTLE_TIMEOUT });

      expect(pane.container.querySelector(`[data-test-selector='op-add-existing-pane--wp-${EXCLUDED_ID}']`)).toBeNull();
    });

    it('says so in words, without the illustration, when the search found nothing', async () => {
      fetchMock.mockImplementation(() => Promise.resolve(collectionOf([])));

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
      fetchMock.mockImplementation(() => Promise.resolve(errorResponse(422, 'Search failed')));

      const pane = renderPane();

      pane.search(SEARCH_TERM);

      await waitFor(() => {
        expect(pane.container.querySelector(TOAST_ERROR_SELECTOR)).not.toBeNull();
      }, { timeout: SETTLE_TIMEOUT });

      expect(pane.container.querySelector(TOAST_ERROR_SELECTOR)).toHaveTextContent('Search failed');
      expect(pane.container.querySelector('[data-test-selector^="op-add-existing-pane--wp-"]')).toBeNull();
      expect(pane.container.querySelector(EMPTY_STATE_SELECTOR)).not.toBeNull();
    });

    it('renders a hostile subject as text and creates no markup from it', async () => {
      const hostile = '<img src=x onerror="window.pwnedBySubject = true">';
      fetchMock.mockImplementation(() => Promise.resolve(collectionOf([
        workPackageDocument(Number(INCLUDED_ID), hostile),
      ])));

      const pane = renderPane();

      pane.search(SEARCH_TERM);

      await waitFor(() => {
        expect(pane.container.querySelector(`.op-wp-single-card-${INCLUDED_ID}`)).not.toBeNull();
      }, { timeout: SETTLE_TIMEOUT });

      const card = pane.container.querySelector(`.op-wp-single-card-${INCLUDED_ID}`);
      expect(card?.querySelector('[data-test-selector="op-wp-single-card--content-subject"]'))
        .toHaveTextContent(hostile);
      expect(card?.querySelectorAll('img')).toHaveLength(0);
      expect((window as unknown as Record<string, unknown>).pwnedBySubject).toBeUndefined();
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
  it('keeps the duration the work package has', () => {
    expect(buildPlannerDropValues(plannerWorkPackage(), '2026-02-02', '/api/v3/users/7')).toEqual({
      startDate: '2026-02-02',
      duration: 'P3D',
      assignee: { href: '/api/v3/users/7' },
    });
  });

  it('drops a work package without a duration as a single day', () => {
    expect(buildPlannerDropValues(plannerWorkPackage({ duration: null }), '2026-02-02', '/api/v3/users/7'))
      .toEqual({
        startDate: '2026-02-02',
        duration: 'P1D',
        assignee: { href: '/api/v3/users/7' },
      });
  });
});
