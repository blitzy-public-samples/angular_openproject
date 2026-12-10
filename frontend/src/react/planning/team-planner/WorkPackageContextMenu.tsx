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

import { renderStreamMessage } from '@hotwired/turbo';
import {
  useCallback, useEffect, useLayoutEffect, useRef, useState,
} from 'react';
import type { ReactElement } from 'react';

import { apiGetFragment } from '../api/client';
import {
  duplicatePath, moveToProjectPath, timeEntryDialogPath, workPackagesBulkDeleteDialogPath,
} from '../api/endpoints';
import { useToast } from '../components/Toast';
import { useI18n } from '../i18n/useI18n';
import { turboNavigation, visitSplitCreate, visitSplitView } from '../query/useUrlState';
import type { NavigationPort } from '../query/useUrlState';

/*
 * The menu a right-click on a card of the planner, or on a work package event of the calendar, opens,
 * ported from the one the replaced card opened.
 *
 * The replaced card answered a right-click with `WorkPackageViewContextMenu`, whose items were the
 * work package's own links: the split view, the time entries, the move and copy pages, the delete
 * dialog, and the split create form a child is added through. Each item here performs the same work
 * from the same route, and the one that destroys something hands the dialog Rails renders for it.
 *
 * Every item but one addresses the work package by the numeric id its API call or its route takes. The
 * exception is the split view: its path carries the semantic id, as the replaced menu's split-view link
 * and the calendar's own event click both wrote it, so that item reads `displayId` and falls back to
 * the id.
 */

/** The label the menu carries, which is what the page object finds it by. */
export const CONTEXT_MENU_LABEL_KEY = 'js.label_work_package_context_menu';

/** The item that opens the work package in the split view of the list the planner renders. */
export const OPEN_DETAILS_KEY = 'js.button_open_details';

/** The item that opens the log time dialog of the work package. */
export const LOG_TIME_KEY = 'js.button_log_time';

/** The item that opens the page the work package is moved to another project from. */
export const MOVE_TO_PROJECT_KEY = 'js.button_change_project';

/** The item that opens the page the work package is copied from. */
export const DUPLICATE_KEY = 'js.button_duplicate';

/** The item that opens the dialog the work package is deleted through. */
export const DELETE_KEY = 'js.button_delete';

/** The item that opens the split create form of a child of the work package. */
export const CREATE_CHILD_KEY = 'js.relation_buttons.add_new_child';

/** What a dialog the server did not render is reported with. */
export const DELETE_FAILED_KEY = 'js.error.internal';

/**
 * Ask for the log time dialog and render it into the page.
 *
 * The dialog is a Rails page rendered as a Turbo stream -- the work package has no time entry index of
 * its own, so there is nothing to build it from -- and it is handed to Turbo as it arrives rather than
 * assembled here. The menu's recorded spec lists the entry, so the reach stays; what changed is that it
 * now travels through the single client, which is what gives it a deadline: a server that never answers
 * is stopped at that deadline and this resolves `false`, so the item reports the failure instead of
 * looking like it did nothing.
 *
 * Resolves to whether the dialog is now on the page: the request failed, or answered something other
 * than a Turbo stream, and the caller then reports the failure its own way rather than leaving the
 * item silent.
 */
export async function openTimeEntryDialog(workPackageId:string):Promise<boolean> {
  try {
    const { body, contentType } = await apiGetFragment(timeEntryDialogPath(workPackageId), {
      accept: 'text/vnd.turbo-stream.html',
    });

    if (!contentType.includes('text/vnd.turbo-stream.html')) {
      return false;
    }

    renderStreamMessage(body);

    return true;
  } catch {
    return false;
  }
}

/**
 * Ask for the delete dialog and render it into the page.
 *
 * The dialog is Rails' own, rendered as a Turbo stream, and it is asked for exactly as the log time
 * dialog above is: the replaced card's menu opened the same route from its delete item, and the deletion
 * is performed by Rails when the user submits the dialog, so nothing is deleted here. Traveling through
 * the single client is what gives the reach a deadline and a typed failure.
 *
 * Resolves to whether the dialog is now on the page: the request failed, or answered something other
 * than a Turbo stream, and the caller then reports the failure its own way rather than leaving the item
 * silent.
 */
export async function openDeleteDialog(workPackageId:string, backUrl:string):Promise<boolean> {
  try {
    const { body, contentType } = await apiGetFragment(
      workPackagesBulkDeleteDialogPath([workPackageId], backUrl),
      { accept: 'text/vnd.turbo-stream.html' },
    );

    if (!contentType.includes('text/vnd.turbo-stream.html')) {
      return false;
    }

    renderStreamMessage(body);

    return true;
  } catch {
    return false;
  }
}

/**
 * The page the delete dialog returns to once it is dismissed, in the shape the replaced card used.
 *
 * The rule is `UrlParamsService#basePathWithoutDetails`: the open work package's split view, the create
 * form a child is added through, and a full work package or gantt view's own id segment come off the
 * path, so the dialog returns to the list behind whichever of them is open. The planner's own URL carries
 * none of them, but its split view can be open beside it, which is when this matters. The query string is
 * kept, so the list is returned to with the filters and dates it was showing.
 */
function deleteDialogBackUrl():string {
  const path = window.location.pathname
    .replace(/\/details\/.*$/, '')
    .replace(/\/create_new$/, '')
    .replace(/\/(work_packages|gantt)\/[^/]+(\/[^/]+)?$/, '/$1');

  return `${path}${window.location.search}`;
}

/** Where a right-click opened the menu, in the coordinates the pointer reports. */
export interface ContextMenuAnchor {
  x:number;
  y:number;
}

/**
 * The work package the menu acts on, as the menu reads it.
 *
 * Structural on purpose: the menu names the work package in its items and in its confirmation, and
 * reads no field the members below do not declare. Both planning views hold a document that carries
 * these fields, so the calendar's work package is as good an input as the planner's and neither view's
 * own type has to be named here.
 *
 * The two ids are not interchangeable. `id` is the work package's own number, which is what every API
 * call the menu makes is addressed by. `displayId` is the semantic id the split view's path is written
 * with — the form the replaced menu wrote it in and the calendar's own event click writes it — and a
 * document that carries none falls back to the number.
 */
export interface ContextMenuWorkPackage {
  /** The id the API calls the menu makes are addressed by. */
  id:string;
  /** The semantic id the split view's path is written with, when the document carries one. */
  displayId?:string;
  subject:string;
}

/**
 * What the menu's items reach the page through.
 *
 * The replaced menu performed each item through a service of its own, and this is that seam: the
 * default reaches the routes described above, and a spec drives the items through a stub instead of
 * navigating the page it is running in.
 */
export interface ContextMenuServices {
  /** A Turbo visit, which is how a split view or a create form is opened. */
  visit:NavigationPort;
  /** A full page load, which is how the move and copy pages are opened. */
  assign:(location:string) => void;
  /** Ask for the log time dialog and render it, resolving to whether it is on the page. */
  requestDialog:(workPackageId:string) => Promise<boolean>;
  /** Ask for the delete dialog and render it, resolving to whether it is on the page. */
  requestDeleteDialog:(workPackageId:string, backUrl:string) => Promise<boolean>;
}

export const defaultContextMenuServices:ContextMenuServices = {
  visit: turboNavigation,
  assign: (location) => {
    window.location.href = location;
  },
  requestDialog: openTimeEntryDialog,
  // The dialog the delete item opens is Rails', and so is the deletion: the route renders the form and
  // Rails performs the write when the user submits it, so the client writes nothing of its own.
  requestDeleteDialog: openDeleteDialog,
};

export interface WorkPackageContextMenuProps {
  /** The work package the card, or the event, the menu was opened on draws. */
  workPackage:ContextMenuWorkPackage;
  /** Where the pointer was when the menu opened. */
  anchor:ContextMenuAnchor;
  /** Closes the menu: the user picked an item, pressed Escape, or pressed outside it. */
  onClose:() => void;
  /** The page the items act on. The real one applies when the caller passes none. */
  services?:ContextMenuServices;
}

/**
 * One entry of the menu, in the order the replaced menu listed them.
 *
 * `run` performs the work the entry names, and the menu closes itself once it has run.
 */
interface ContextMenuItem {
  key:string;
  /** The icon the replaced menu drew for the item. */
  icon:string;
  label:string;
  /** Performs the item's work. */
  run:() => void;
}

export function WorkPackageContextMenu({
  workPackage, anchor, onClose, services = defaultContextMenuServices,
}:WorkPackageContextMenuProps):ReactElement {
  const { t } = useI18n();
  const toast = useToast();
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(anchor);

  const reportFailure = useCallback(():void => {
    toast.showError(t(DELETE_FAILED_KEY));
  }, [t, toast]);

  const runItem = useCallback((item:ContextMenuItem):void => {
    item.run();
    onClose();
  }, [onClose]);

  const items:ContextMenuItem[] = [
    {
      key: 'open-details',
      icon: 'icon-view-split',
      label: t(OPEN_DETAILS_KEY),
      // The one item whose address is a page rather than an API resource: the split view's path carries
      // the work package's semantic id, as the replaced menu's and the calendar's own event click do.
      run: () => visitSplitView(workPackage.displayId ?? workPackage.id, undefined, services.visit),
    },
    {
      key: 'log-time',
      icon: 'icon-timer',
      label: t(LOG_TIME_KEY),
      run: () => {
        void services.requestDialog(workPackage.id).then((opened) => {
          if (!opened) {
            reportFailure();
          }
        });
      },
    },
    {
      key: 'move-to-project',
      icon: 'icon-move',
      label: t(MOVE_TO_PROJECT_KEY),
      run: () => {
        services.assign(moveToProjectPath(workPackage.id));
      },
    },
    {
      key: 'duplicate',
      icon: 'icon-duplicate',
      label: t(DUPLICATE_KEY),
      run: () => {
        services.assign(duplicatePath(workPackage.id));
      },
    },
    {
      key: 'delete',
      icon: 'icon-delete',
      label: t(DELETE_KEY),
      // The dialog is the one Rails renders for this work package, and the deletion is Rails' to perform
      // when the user submits it. Nothing is deleted by opening it, and the client writes nothing.
      run: () => {
        void services.requestDeleteDialog(workPackage.id, deleteDialogBackUrl()).then((opened) => {
          if (!opened) {
            reportFailure();
          }
        });
      },
    },
    {
      key: 'create-child',
      icon: 'icon-add',
      label: t(CREATE_CHILD_KEY),
      run: () => {
        visitSplitCreate({ parent_id: workPackage.id }, services.visit);
      },
    },
  ];

  // A menu opened near the edge of the window is moved back inside it, so no item is unreachable.
  useLayoutEffect(() => {
    const menu = menuRef.current;

    if (menu === null) {
      return;
    }

    const box = menu.getBoundingClientRect();
    const fits = anchor.x + box.width <= window.innerWidth && anchor.y + box.height <= window.innerHeight;

    setPosition({
      x: fits ? anchor.x : Math.max(0, window.innerWidth - box.width),
      y: fits ? anchor.y : Math.max(0, window.innerHeight - box.height),
    });
  }, [anchor.x, anchor.y]);

  // Escape closes the menu, and a press anywhere outside it closes it too, which is what the menu the
  // replaced card opened did. Both listeners go with the menu they were added for.
  useEffect(() => {
    const onKeyDown = (event:KeyboardEvent):void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    const onPointerDown = (event:PointerEvent):void => {
      const menu = menuRef.current;

      if (menu !== null && event.target instanceof Node && menu.contains(event.target)) {
        return;
      }

      onClose();
    };

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);

    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [onClose]);

  // The menu takes the focus when it opens, so its items answer the keyboard straight away.
  useEffect(() => {
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, []);

  /*
   * The box is anchored where the pointer asked for it, and the dropdown classes both implementations
   * share draw the menu inside it. `.dropdown` is `visibility: hidden` in the stylesheet until the
   * Angular context-menu service has positioned a menu and switched it visible, so a menu React renders
   * states its visibility itself; its own `position: absolute` then resolves inside this fixed box.
   */
  return (
    <div
      ref={menuRef}
      style={{
        position: 'fixed', top: position.y, left: position.x, zIndex: 1000,
      }}
    >
      <div className="dropdown-relative dropdown" style={{ visibility: 'visible' }}>
        <ul className="dropdown-menu" role="menu" aria-label={t(CONTEXT_MENU_LABEL_KEY)}>
          {items.map((item) => (
            <li key={item.key} role="none">
              <button
                type="button"
                className="menu-item"
                role="menuitem"
                onClick={() => runItem(item)}
              >
                <span className={`icon-action-menu ${item.icon}`} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
