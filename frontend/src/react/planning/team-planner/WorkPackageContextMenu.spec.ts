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
  act, cleanup, fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import { createElement } from 'react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { Mock } from 'vitest';

import { ToastProvider } from '../components/Toast';
import {
  duplicatePath, moveToProjectPath, timeEntryDialogPath, workPackagesBulkDeleteDialogPath,
} from '../api/endpoints';
import type { PlannerCalendarWorkPackage } from './Planner';
import {
  CONTEXT_MENU_LABEL_KEY,
  CREATE_CHILD_KEY,
  DELETE_FAILED_KEY,
  DELETE_KEY,
  DUPLICATE_KEY,
  LOG_TIME_KEY,
  MOVE_TO_PROJECT_KEY,
  OPEN_DETAILS_KEY,
  WorkPackageContextMenu,
  openDeleteDialog,
  openTimeEntryDialog,
} from './WorkPackageContextMenu';
import type { ContextMenuServices, ContextMenuWorkPackage } from './WorkPackageContextMenu';
import type { TurboVisitOptions } from '../query/useUrlState';

const WORK_PACKAGE_ID = '42';
const WORK_PACKAGE_SUBJECT = 'Fix the login flow';
const CSRF_TOKEN = 'test-csrf-token';
const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';
const TURBO_STREAM = 'text/vnd.turbo-stream.html';
const DELETE_DIALOG_TEXT = 'Delete work package';
const DIALOG_TARGET_ID = 'primerized-dialog-container';

/**
 * Sign this case's requests the way the page does.
 *
 * The menu's dialog read travels through the api client, which refuses to send a request while the
 * page holds no token, so a case that drives the real reach needs the meta tag Rails renders.
 */
function addCsrfMeta():void {
  const meta = document.createElement('meta');
  meta.name = 'csrf-token';
  meta.content = CSRF_TOKEN;
  document.head.append(meta);
}

/**
 * A Turbo stream response, as `WorkPackages::BulkController#delete_dialog` answers: the dialog the
 * deletion is confirmed in, appended to the page by Turbo.
 */
function deleteDialogResponse():Response {
  const stream = `<turbo-stream action="append" target="${DIALOG_TARGET_ID}">`
    + `<template><dialog>${DELETE_DIALOG_TEXT}</dialog></template>`
    + '</turbo-stream>';

  return new Response(stream, { status: 200, headers: { 'Content-Type': TURBO_STREAM } });
}

const WORK_PACKAGE:PlannerCalendarWorkPackage = {
  id: WORK_PACKAGE_ID,
  href: `/api/v3/work_packages/${WORK_PACKAGE_ID}`,
  subject: WORK_PACKAGE_SUBJECT,
  displayId: '42',
  startDate: '2026-01-06',
  dueDate: '2026-01-08',
  duration: 'P3D',
  project: { name: 'Demo', href: '/api/v3/projects/1' },
};

/**
 * A work package as the calendar's document carries it: the numeric id every API call and work package
 * route is addressed by, and the semantic id apart from it.
 *
 * The fixture above could not expose the two, because its two ids happen to be the same text.
 */
const CALENDAR_WORK_PACKAGE_ID = '6';
const CALENDAR_WORK_PACKAGE_DISPLAY_ID = 'DP-6';

const CALENDAR_WORK_PACKAGE:ContextMenuWorkPackage = {
  id: CALENDAR_WORK_PACKAGE_ID,
  displayId: CALENDAR_WORK_PACKAGE_DISPLAY_ID,
  subject: WORK_PACKAGE_SUBJECT,
};

/** The calendar page a split view is opened over, as its Rails route writes it. */
const CALENDAR_PATH = '/projects/demo/calendars/31';

/*
 * The translator every component of the page reads, answering with the key it was asked for.
 *
 * The menu is labelled and listed by translation keys, which is what the page object looks it up by
 * (`I18n.t('js.label_work_package_context_menu')`), so a case compares keys and never a sentence.
 */
function translate(key:string):string {
  return key;
}

type VisitStub = Mock<(location:string, options?:TurboVisitOptions) => void>;

interface StubServices extends ContextMenuServices {
  /** The Turbo visits the menu made, through the port it reaches them by. */
  visits:VisitStub;
  assign:Mock<(location:string) => void>;
  requestDialog:Mock<(workPackageId:string) => Promise<boolean>>;
  requestDeleteDialog:Mock<(workPackageId:string, backUrl:string) => Promise<boolean>>;
}

function stubServices():StubServices {
  const visits:VisitStub = vi.fn();

  return {
    visit: { visit: visits },
    visits,
    assign: vi.fn(),
    requestDialog: vi.fn(() => Promise.resolve(true)),
    requestDeleteDialog: vi.fn(() => Promise.resolve(true)),
  };
}

interface MountOptions {
  services?:StubServices;
  onClose?:Mock<() => void>;
  anchor?:{ x:number; y:number };
  /** The document the menu acts on. The planner-shaped fixture applies when absent. */
  workPackage?:ContextMenuWorkPackage;
}

function mountMenu(options:MountOptions = {}):{ services:StubServices; onClose:Mock<() => void> } {
  const services = options.services ?? stubServices();
  const onClose = options.onClose ?? vi.fn();

  render(createElement(
    ToastProvider,
    null,
    createElement(WorkPackageContextMenu, {
      workPackage: options.workPackage ?? WORK_PACKAGE,
      anchor: options.anchor ?? { x: 10, y: 20 },
      onClose,
      services,
    }),
  ));

  return { services, onClose };
}

/** The item the menu lists under one translated label. */
function item(label:string):HTMLElement {
  return screen.getByRole('menuitem', { name: label });
}

let hrefBefore:string;
let appBaseBefore:string|undefined;

beforeEach(() => {
  vi.stubGlobal('I18n', { locale: 'en', t:translate });
  hrefBefore = window.location.href;
  appBaseBefore = window.appBasePath;
  window.appBasePath = '';
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  // A case that armed fake timers must not hand them to the next one, and a meta tag one case added
  // must not sign the next case's requests.
  vi.useRealTimers();
  document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());
  window.history.replaceState({}, '', hrefBefore);

  if (appBaseBefore === undefined) {
    delete (window as { appBasePath?:string }).appBasePath;
  } else {
    window.appBasePath = appBaseBefore;
  }
});

describe('the work package context menu', () => {
  it('is the menu the page object finds, listed in the order the replaced menu listed it', () => {
    mountMenu();

    const menu = screen.getByRole('menu', { name: translate(CONTEXT_MENU_LABEL_KEY) });

    expect(within(menu).getAllByRole('menuitem').map((node) => (node.textContent ?? '').trim())).toEqual([
      translate(OPEN_DETAILS_KEY),
      translate(LOG_TIME_KEY),
      translate(MOVE_TO_PROJECT_KEY),
      translate(DUPLICATE_KEY),
      translate(DELETE_KEY),
      translate(CREATE_CHILD_KEY),
    ]);
  });

  it('opens the work package in the split view of the list the planner renders', () => {
    window.history.replaceState({}, '', '/projects/demo/team_planners/new?query_props=%7B%7D');

    const { services, onClose } = mountMenu();

    fireEvent.click(item(translate(OPEN_DETAILS_KEY)));

    expect(services.visits).toHaveBeenCalledWith(
      `/projects/demo/team_planners/new/details/${WORK_PACKAGE_ID}?query_props=%7B%7D`,
      { frame: 'content-bodyRight', action: 'advance' },
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  /*
   * The split view's path carries the work package's semantic id, which is the form the replaced menu
   * wrote (`wp-view-context-menu.directive.ts:255`, `${basePathWithoutDetails()}/details/${displayId}`)
   * and the form the calendar's own event click writes. The two cases below are that pair: a document
   * carrying a semantic id gets it, and one carrying none falls back to the numeric id its API calls
   * are addressed by.
   */
  it('writes the split view with the semantic id the document carries', () => {
    window.history.replaceState({}, '', `${CALENDAR_PATH}?query_props=%7B%7D`);

    const { services, onClose } = mountMenu({ workPackage: CALENDAR_WORK_PACKAGE });

    fireEvent.click(item(translate(OPEN_DETAILS_KEY)));

    expect(services.visits).toHaveBeenCalledWith(
      `${CALENDAR_PATH}/details/${CALENDAR_WORK_PACKAGE_DISPLAY_ID}?query_props=%7B%7D`,
      { frame: 'content-bodyRight', action: 'advance' },
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('falls back to the numeric id for the split view of a document that carries no semantic id', () => {
    window.history.replaceState({}, '', `${CALENDAR_PATH}?query_props=%7B%7D`);

    const { services } = mountMenu({
      workPackage: { id: CALENDAR_WORK_PACKAGE_ID, subject: WORK_PACKAGE_SUBJECT },
    });

    fireEvent.click(item(translate(OPEN_DETAILS_KEY)));

    expect(services.visits).toHaveBeenCalledWith(
      `${CALENDAR_PATH}/details/${CALENDAR_WORK_PACKAGE_ID}?query_props=%7B%7D`,
      { frame: 'content-bodyRight', action: 'advance' },
    );
  });

  /*
   * The semantic id is the details path's alone. Every other item addresses an API resource or a work
   * package route, both of which the numeric id names, so a document carrying both must not have its
   * display id leak into them. A row states the one address its item reaches, which is then asserted
   * once, when the menu has run it.
   */
  it.each<[string, (services:StubServices) => void]>([
    [LOG_TIME_KEY, (services) => {
      expect(services.requestDialog).toHaveBeenCalledWith(CALENDAR_WORK_PACKAGE_ID);
    }],
    [MOVE_TO_PROJECT_KEY, (services) => {
      expect(services.assign).toHaveBeenCalledWith(moveToProjectPath(CALENDAR_WORK_PACKAGE_ID));
    }],
    [DUPLICATE_KEY, (services) => {
      expect(services.assign).toHaveBeenCalledWith(duplicatePath(CALENDAR_WORK_PACKAGE_ID));
    }],
    [CREATE_CHILD_KEY, (services) => {
      expect(services.visits).toHaveBeenCalledWith(
        `${CALENDAR_PATH}/details/new?query_props=%7B%7D&parent_id=${CALENDAR_WORK_PACKAGE_ID}`,
        { frame: 'content-bodyRight', action: 'advance' },
      );
    }],
    [DELETE_KEY, (services) => {
      // The delete is Rails' dialog and Rails' write; the client only asks for it, by the numeric id.
      expect(services.requestDeleteDialog).toHaveBeenCalledWith(
        CALENDAR_WORK_PACKAGE_ID,
        expect.any(String),
      );
    }],
  ])('addresses the work package by its numeric id for %s', async (key, addressed) => {
    window.history.replaceState({}, '', `${CALENDAR_PATH}?query_props=%7B%7D`);

    const { services } = mountMenu({ workPackage: CALENDAR_WORK_PACKAGE });

    fireEvent.click(item(translate(key)));

    await waitFor(() => {
      addressed(services);
    });
  });

  it('asks for the work package its own log time dialog', () => {
    const { services, onClose } = mountMenu();

    fireEvent.click(item(translate(LOG_TIME_KEY)));

    expect(services.requestDialog).toHaveBeenCalledWith(WORK_PACKAGE_ID);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('reports a log time dialog that could not be opened, and keeps the planner on screen', async () => {
    const services = stubServices();

    services.requestDialog.mockImplementation(() => Promise.resolve(false));

    mountMenu({ services });

    fireEvent.click(item(translate(LOG_TIME_KEY)));

    // The failure is a message rather than a page that navigates away from the planner.
    await waitFor(() => {
      expect(screen.getByText(translate(DELETE_FAILED_KEY))).not.toBeNull();
    });
  });

  it('reports a log time dialog whose request never answers, once the client stops waiting for it', async () => {
    addCsrfMeta();
    vi.useFakeTimers();
    // A server that answers nothing of its own and rejects only when the client's deadline aborts
    // the request it handed to fetch.
    vi.stubGlobal('fetch', (_url:string, init:RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error));
    }));

    const services = stubServices();

    // The reach the page ships, so the deadline that makes the item report itself is the real one.
    services.requestDialog.mockImplementation(openTimeEntryDialog);

    mountMenu({ services });

    fireEvent.click(item(translate(LOG_TIME_KEY)));

    // Step past the client's own deadline without restating what it is: the transport has exactly one
    // timer armed for it, so advancing until none is left means that deadline has fired.
    await act(async () => {
      for (let step = 0; step < 600 && vi.getTimerCount() > 0; step += 1) {
        await vi.advanceTimersByTimeAsync(1_000);
      }
    });

    // Without the deadline the item would do nothing visible at all; the menu's own reporting seam is
    // what tells the user the dialog did not open.
    expect(screen.getByText(translate(DELETE_FAILED_KEY))).not.toBeNull();
  });

  it('opens the page the work package is moved to another project from', () => {
    const { services } = mountMenu();

    fireEvent.click(item(translate(MOVE_TO_PROJECT_KEY)));

    expect(services.assign).toHaveBeenCalledWith(moveToProjectPath(WORK_PACKAGE_ID));
    expect(moveToProjectPath(WORK_PACKAGE_ID)).toBe('/work_packages/42/move/new');
  });

  it('opens the page a copy of the work package is made on', () => {
    const { services } = mountMenu();

    fireEvent.click(item(translate(DUPLICATE_KEY)));

    expect(services.assign).toHaveBeenCalledWith(duplicatePath(WORK_PACKAGE_ID));
    expect(duplicatePath(WORK_PACKAGE_ID)).toBe('/work_packages/42/copy');
  });

  it.each([
    [MOVE_TO_PROJECT_KEY, '/openproject/work_packages/42/move/new'],
    [DUPLICATE_KEY, '/openproject/work_packages/42/copy'],
  ])('reaches %s under the deployment\'s base path exactly once', (label, expected) => {
    // An installation served under a sub-path prefixes every page address with it, and the address the
    // item follows is built from that same value: the menu must not add it a second time.
    window.appBasePath = '/openproject';

    const { services } = mountMenu();

    fireEvent.click(item(translate(label)));

    expect(services.assign).toHaveBeenCalledWith(expected);
  });

  it('opens the split create form of a child, with the work package as its parent', () => {
    window.history.replaceState({}, '', '/projects/demo/team_planners/new');

    const { services, onClose } = mountMenu();

    fireEvent.click(item(translate(CREATE_CHILD_KEY)));

    expect(services.visits).toHaveBeenCalledWith(
      '/projects/demo/team_planners/new/details/new?parent_id=42',
      { frame: 'content-bodyRight', action: 'advance' },
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('opens the dialog Rails renders for the work package, and writes nothing itself', () => {
    window.history.replaceState({}, '', '/projects/demo/team_planners/new?query_props=%7B%7D');

    const fetchMock = vi.fn();

    vi.stubGlobal('fetch', fetchMock);

    const { services, onClose } = mountMenu();

    fireEvent.click(item(translate(DELETE_KEY)));

    // The item hands the work package to the page the dialog is rendered from, with the list it is
    // dismissed back to, and the menu makes no request of its own.
    expect(services.requestDeleteDialog).toHaveBeenCalledWith(
      WORK_PACKAGE_ID,
      '/projects/demo/team_planners/new?query_props=%7B%7D',
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    // The confirmation is Rails' dialog rather than one the menu draws over itself.
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    ['the planner\'s own URL', '/projects/demo/team_planners/new', '/projects/demo/team_planners/new'],
    [
      'the open split view beside the planner',
      '/projects/demo/team_planners/new/details/42?query_props=%7B%7D',
      '/projects/demo/team_planners/new?query_props=%7B%7D',
    ],
    ['a full work package view', '/work_packages/42/details/overview', '/work_packages'],
  ])('asks for the dialog to return to the list behind %s', (_label, path, expected) => {
    window.history.replaceState({}, '', path);

    const { services } = mountMenu();

    fireEvent.click(item(translate(DELETE_KEY)));

    expect(services.requestDeleteDialog).toHaveBeenCalledWith(WORK_PACKAGE_ID, expected);
  });

  it('reports a delete dialog that could not be opened, and leaves the planner on screen', async () => {
    const services = stubServices();

    services.requestDeleteDialog.mockImplementation(() => Promise.resolve(false));

    mountMenu({ services });

    fireEvent.click(item(translate(DELETE_KEY)));

    await waitFor(() => {
      expect(screen.getByText(translate(DELETE_FAILED_KEY))).not.toBeNull();
    });
  });

  it('asks for the dialog as a GET through the client, and never as a DELETE', async () => {
    addCsrfMeta();
    window.history.replaceState({}, '', '/projects/demo/team_planners/new');

    const target = document.createElement('div');

    target.id = DIALOG_TARGET_ID;
    document.body.append(target);

    const fetchMock:Mock<(url:string, init:RequestInit) => Promise<Response>> = vi.fn(() => Promise.resolve(deleteDialogResponse()));

    vi.stubGlobal('fetch', fetchMock);

    const services = stubServices();

    // The reach the page ships, so the request recorded here is the one the menu makes.
    services.requestDeleteDialog.mockImplementation(openDeleteDialog);

    mountMenu({ services });

    fireEvent.click(item(translate(DELETE_KEY)));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledOnce();
    });

    const [url, init] = fetchMock.mock.calls[0];

    expect(url).toBe(workPackagesBulkDeleteDialogPath([WORK_PACKAGE_ID], '/projects/demo/team_planners/new'));
    expect(init).toMatchObject({
      method: 'GET',
      headers: { Accept: TURBO_STREAM, 'X-CSRF-Token': CSRF_TOKEN },
    });
    // Asking for the dialog is the whole of what the menu does: nothing it sends is a write.
    expect(fetchMock.mock.calls.some(([, sent]) => sent.method === 'DELETE')).toBe(false);
    // Turbo performs the stream it was handed, so the dialog is on the page once it has.
    await waitFor(() => {
      expect(target.textContent).toContain(DELETE_DIALOG_TEXT);
    });

    target.remove();
  });

  it('closes on Escape', () => {
    const { onClose } = mountMenu();

    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on a press outside it, and stays open for a press inside it', () => {
    const { onClose } = mountMenu();

    act(() => {
      fireEvent.pointerDown(screen.getByRole('menu', { name: translate(CONTEXT_MENU_LABEL_KEY) }));
    });

    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      fireEvent.pointerDown(document.body);
    });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('moves a menu opened at the edge of the window back inside it', () => {
    const anchor = { x: window.innerWidth - 4, y: window.innerHeight - 4 };

    mountMenu({ anchor });

    const box = screen.getByRole('menu', { name: translate(CONTEXT_MENU_LABEL_KEY) }).getBoundingClientRect();

    // The menu is drawn from inside the window, at coordinates no further out than the pointer's. A
    // menu wider than a narrow window is pinned to its edge and scrolled by the page, which is what the
    // item padding and the nowrap labels leave to the browser.
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.left).toBeLessThanOrEqual(anchor.x);
    expect(box.top).toBeLessThanOrEqual(anchor.y);
  });

  it('names the dialog route of a work package the same way the route table does', () => {
    expect(timeEntryDialogPath(WORK_PACKAGE_ID)).toBe('/work_packages/42/time_entries/dialog');
  });
});
