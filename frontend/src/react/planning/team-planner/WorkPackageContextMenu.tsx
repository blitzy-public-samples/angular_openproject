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

import { apiFetch } from '../api/client';
import { workPackagePath } from '../api/endpoints';
import { useToast } from '../components/Toast';
import { useI18n } from '../i18n/useI18n';
import { turboNavigation, visitSplitCreate, visitSplitView } from '../query/useUrlState';
import type { NavigationPort } from '../query/useUrlState';
import type { PlannerCalendarWorkPackage } from './Planner';

/*
 * The menu a right-click on a card opens, ported from the one the replaced card opened.
 *
 * The replaced card answered a right-click with `WorkPackageViewContextMenu`, whose items were the
 * work package's own links: the split view, the time entries, the move and copy pages, the delete
 * dialog, and the split create form a child is added through. Each item here performs the same work
 * from the same route, and the one that destroys something asks first.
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

/** The item that deletes the work package, once the user has confirmed it. */
export const DELETE_KEY = 'js.button_delete';

/** The item that opens the split create form of a child of the work package. */
export const CREATE_CHILD_KEY = 'js.relation_buttons.add_new_child';

/** What the confirmation the delete item asks with says. */
export const ARE_YOU_SURE_KEY = 'js.text_are_you_sure';

/** What the user is told after the delete went through. */
export const DELETED_KEY = 'js.notice_successful_delete';

/** What the confirmation's own dismissal says. */
export const CANCEL_KEY = 'js.button_cancel';

/** What a delete the server refused is reported with. */
export const DELETE_FAILED_KEY = 'js.error.internal';

/**
 * The route the log time dialog is rendered by, as `config/routes.rb` declares it.
 *
 * The replaced menu asked for exactly this address as a Turbo stream, which is the only way that
 * dialog is served: the work package has no time entry index page of its own.
 */
export const TIME_ENTRY_DIALOG_PATH = '/work_packages';

/** Where one work package's log time dialog lives. */
export function timeEntryDialogPath(workPackageId:string):string {
  return `${TIME_ENTRY_DIALOG_PATH}/${encodeURIComponent(workPackageId)}/time_entries/dialog`;
}

/** Where the page the work package is moved to another project from lives. */
export function moveToProjectPath(workPackageId:string):string {
  return `${workPackagesPathBase()}/${encodeURIComponent(workPackageId)}/move/new`;
}

/**
 * Where the page a copy of the work package is made on lives.
 *
 * The work package's project is known to the card by its API address alone, and the copy route the
 * replaced menu used is scoped by the project's *identifier*, which that address does not carry. The
 * unscoped route renders the same form and resolves the project from the work package itself.
 */
export function duplicatePath(workPackageId:string):string {
  return `${workPackagesPathBase()}/${encodeURIComponent(workPackageId)}/copy`;
}

function workPackagesPathBase():string {
  return `${window.appBasePath ?? ''}/work_packages`;
}

/**
 * Ask for the log time dialog and render it into the page.
 *
 * Resolves to whether the dialog is now on the page: the request failed, or answered something other
 * than a Turbo stream, and the caller then reports the failure its own way rather than leaving the
 * item silent.
 */
export async function openTimeEntryDialog(workPackageId:string):Promise<boolean> {
  const base = window.appBasePath ?? '';

  try {
    const response = await fetch(`${base}${timeEntryDialogPath(workPackageId)}`, {
      headers: { Accept: 'text/vnd.turbo-stream.html' },
      credentials: 'same-origin',
    });

    if (!response.ok || !response.headers.get('Content-Type')?.includes('text/vnd.turbo-stream.html')) {
      return false;
    }

    renderStreamMessage(await response.text());

    return true;
  } catch {
    return false;
  }
}

/** Where a right-click opened the menu, in the coordinates the pointer reports. */
export interface ContextMenuAnchor {
  x:number;
  y:number;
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
  /** Delete the work package over the API. */
  deleteWorkPackage:(workPackageId:string) => Promise<void>;
}

export const defaultContextMenuServices:ContextMenuServices = {
  visit: turboNavigation,
  assign: (location) => {
    window.location.href = location;
  },
  requestDialog: openTimeEntryDialog,
  deleteWorkPackage: async (workPackageId) => {
    await apiFetch<unknown>(workPackagePath(workPackageId), { method: 'DELETE' });
  },
};

export interface WorkPackageContextMenuProps {
  /** The work package the card the menu was opened on draws. */
  workPackage:PlannerCalendarWorkPackage;
  /** Where the pointer was when the menu opened. */
  anchor:ContextMenuAnchor;
  /** Closes the menu: the user picked an item, pressed Escape, or pressed outside it. */
  onClose:() => void;
  /** Called once the work package is deleted, so the view re-reads the window it draws. */
  onDeleted:(workPackageId:string) => void;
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
  /**
   * Whether the menu closes once the item has run.
   *
   * The delete item asks first, so the confirmation it opens takes the menu's place instead of the
   * menu disappearing under it.
   */
  closeAfterRun:boolean;
}

export function WorkPackageContextMenu({
  workPackage, anchor, onClose, onDeleted, services = defaultContextMenuServices,
}:WorkPackageContextMenuProps):ReactElement {
  const { t } = useI18n();
  const toast = useToast();
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(anchor);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const reportFailure = useCallback(():void => {
    toast.showError(t(DELETE_FAILED_KEY));
  }, [t, toast]);

  const runItem = useCallback((item:ContextMenuItem):void => {
    item.run();

    if (item.closeAfterRun) {
      onClose();
    }
  }, [onClose]);

  const deleteWorkPackage = useCallback(async ():Promise<void> => {
    setDeleting(true);

    try {
      await services.deleteWorkPackage(workPackage.id);
      toast.showSuccess(t(DELETED_KEY));
      onDeleted(workPackage.id);
      onClose();
    } catch (error) {
      toast.showApiError(error, t(DELETE_FAILED_KEY));
      setDeleting(false);
      setConfirming(false);
    }
  }, [onClose, onDeleted, services, t, toast, workPackage.id]);

  const items:ContextMenuItem[] = [
    {
      key: 'open-details',
      icon: 'icon-view-split',
      label: t(OPEN_DETAILS_KEY),
      run: () => visitSplitView(workPackage.id, undefined, services.visit),
      closeAfterRun: true,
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
      closeAfterRun: true,
    },
    {
      key: 'move-to-project',
      icon: 'icon-move',
      label: t(MOVE_TO_PROJECT_KEY),
      run: () => {
        services.assign(`${window.appBasePath ?? ''}${moveToProjectPath(workPackage.id)}`);
      },
      closeAfterRun: true,
    },
    {
      key: 'duplicate',
      icon: 'icon-duplicate',
      label: t(DUPLICATE_KEY),
      run: () => {
        services.assign(`${window.appBasePath ?? ''}${duplicatePath(workPackage.id)}`);
      },
      closeAfterRun: true,
    },
    {
      key: 'delete',
      icon: 'icon-delete',
      label: t(DELETE_KEY),
      run: () => {
        setConfirming(true);
      },
      closeAfterRun: false,
    },
    {
      key: 'create-child',
      icon: 'icon-add',
      label: t(CREATE_CHILD_KEY),
      run: () => {
        visitSplitCreate({ parent_id: workPackage.id }, services.visit);
      },
      closeAfterRun: true,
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
  }, [anchor.x, anchor.y, confirming]);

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
        {confirming
          ? (
            <div
              className="dropdown-menu"
              role="dialog"
              aria-modal="true"
              aria-label={t(DELETE_KEY)}
            >
              <div className="op-context-menu--confirm">
                <p>{t(ARE_YOU_SURE_KEY)}</p>
                <p className="op-context-menu--confirm-subject">{workPackage.subject}</p>
                <div className="op-context-menu--confirm-actions">
                  <button
                    type="button"
                    className="button -small"
                    onClick={() => setConfirming(false)}
                    disabled={deleting}
                  >
                    {t(CANCEL_KEY)}
                  </button>
                  <button
                    type="button"
                    className="button -small -danger"
                    onClick={() => { void deleteWorkPackage(); }}
                    disabled={deleting}
                  >
                    {t(DELETE_KEY)}
                  </button>
                </div>
              </div>
            </div>
          )
          : (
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
          )}
      </div>
    </div>
  );
}
