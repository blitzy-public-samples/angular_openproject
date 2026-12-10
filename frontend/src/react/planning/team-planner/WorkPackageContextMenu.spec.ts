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
import { duplicatePath, moveToProjectPath, timeEntryDialogPath } from '../api/endpoints';
import type { PlannerCalendarWorkPackage } from './Planner';
import {
  ARE_YOU_SURE_KEY,
  CANCEL_KEY,
  CONTEXT_MENU_LABEL_KEY,
  CREATE_CHILD_KEY,
  DELETE_FAILED_KEY,
  DELETE_KEY,
  DELETED_KEY,
  DUPLICATE_KEY,
  LOG_TIME_KEY,
  MOVE_TO_PROJECT_KEY,
  OPEN_DETAILS_KEY,
  WorkPackageContextMenu,
} from './WorkPackageContextMenu';
import type { ContextMenuServices } from './WorkPackageContextMenu';
import type { TurboVisitOptions } from '../query/useUrlState';

const WORK_PACKAGE_ID = '42';
const WORK_PACKAGE_SUBJECT = 'Fix the login flow';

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
  deleteWorkPackage:Mock<(workPackageId:string) => Promise<void>>;
}

function stubServices():StubServices {
  const visits:VisitStub = vi.fn();

  return {
    visit: { visit: visits },
    visits,
    assign: vi.fn(),
    requestDialog: vi.fn(() => Promise.resolve(true)),
    deleteWorkPackage: vi.fn(() => Promise.resolve()),
  };
}

interface MountOptions {
  services?:StubServices;
  onClose?:Mock<() => void>;
  onDeleted?:Mock<(workPackageId:string) => void>;
  anchor?:{ x:number; y:number };
}

function mountMenu(options:MountOptions = {}):{ services:StubServices; onClose:Mock<() => void>; onDeleted:Mock<(workPackageId:string) => void> } {
  const services = options.services ?? stubServices();
  const onClose = options.onClose ?? vi.fn();
  const onDeleted = options.onDeleted ?? vi.fn();

  render(createElement(
    ToastProvider,
    null,
    createElement(WorkPackageContextMenu, {
      workPackage: WORK_PACKAGE,
      anchor: options.anchor ?? { x: 10, y: 20 },
      onClose,
      onDeleted,
      services,
    }),
  ));

  return { services, onClose, onDeleted };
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

  it('asks before it deletes, and deletes nothing until the user confirms', () => {
    const { services, onDeleted } = mountMenu();

    fireEvent.click(item(translate(DELETE_KEY)));

    const dialog = screen.getByRole('dialog', { name: translate(DELETE_KEY) });

    expect(within(dialog).getByText(ARE_YOU_SURE_KEY)).not.toBeNull();
    expect(within(dialog).getByText(WORK_PACKAGE_SUBJECT)).not.toBeNull();
    expect(services.deleteWorkPackage).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: translate(CANCEL_KEY) }));

    expect(services.deleteWorkPackage).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
    expect(screen.getByRole('menu', { name: translate(CONTEXT_MENU_LABEL_KEY) })).not.toBeNull();
  });

  it('deletes the work package once it is confirmed, and takes the menu away', async () => {
    const { services, onClose, onDeleted } = mountMenu();

    fireEvent.click(item(translate(DELETE_KEY)));
    fireEvent.click(screen.getByRole('button', { name: translate(DELETE_KEY) }));

    expect(services.deleteWorkPackage).toHaveBeenCalledWith(WORK_PACKAGE_ID);

    await waitFor(() => {
      expect(onDeleted).toHaveBeenCalledWith(WORK_PACKAGE_ID);
    });
    expect(onClose).toHaveBeenCalled();
    // The confirmation tells the user it went through.
    expect(screen.getByText(translate(DELETED_KEY))).not.toBeNull();
  });

  it('reports a delete the server refused, and leaves the planner on screen', async () => {
    const services = stubServices();

    services.deleteWorkPackage.mockImplementation(() => Promise.reject(new Error('refused')));

    mountMenu({ services });

    fireEvent.click(item(translate(DELETE_KEY)));
    fireEvent.click(screen.getByRole('button', { name: translate(DELETE_KEY) }));

    await waitFor(() => {
      expect(screen.getByText(translate(DELETE_FAILED_KEY))).not.toBeNull();
    });

    // Nothing claims the work package is gone.
    expect(screen.queryByText(translate(DELETED_KEY))).toBeNull();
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
