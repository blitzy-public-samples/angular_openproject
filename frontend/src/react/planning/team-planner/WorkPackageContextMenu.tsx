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
 * The menu a right-click on a planner card, or on a calendar event, opens: the links the replaced card's
 * menu offered, from the same routes. Every item addresses the work package by the numeric id its route
 * takes, except the split view, whose path carries the semantic id. */

// The keys the menu reads; `CONTEXT_MENU_LABEL_KEY` is the name the page object finds the menu by.
export const CONTEXT_MENU_LABEL_KEY = 'js.label_work_package_context_menu';
export const OPEN_DETAILS_KEY = 'js.button_open_details';
export const LOG_TIME_KEY = 'js.button_log_time';
export const MOVE_TO_PROJECT_KEY = 'js.button_change_project';
export const DUPLICATE_KEY = 'js.button_duplicate';
export const DELETE_KEY = 'js.button_delete';
export const CREATE_CHILD_KEY = 'js.relation_buttons.add_new_child';
export const DELETE_FAILED_KEY = 'js.error.internal';

/* Ask for the log time dialog -- a Rails page delivered as a Turbo stream, the work package having no
 * time entry index to build one from -- resolving to whether it is on the page for the item to report. */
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

/* Ask for the delete dialog, Rails' own and delivered as a Turbo stream too. Opening it deletes
 * nothing: Rails performs the deletion when the user submits the form. Resolves to whether it is on
 * the page. */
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

/* The page the delete dialog returns to, as `UrlParamsService#basePathWithoutDetails` builds it: the
 * split view, create form or work package segment comes off the path, and the query is kept. */
function deleteDialogBackUrl():string {
  const path = window.location.pathname
    .replace(/\/details\/.*$/, '')
    .replace(/\/create_new$/, '')
    .replace(/\/(work_packages|gantt)\/[^/]+(\/[^/]+)?$/, '/$1');

  return `${path}${window.location.search}`;
}

export interface ContextMenuAnchor {
  x:number;
  y:number;
}

/* The work package the menu acts on, declared structurally so either planning view's document fits it.
 * `id` is what every API call is addressed by; `displayId` is the semantic id the split view's path is
 * written with, and a document that carries none falls back to `id`. */
export interface ContextMenuWorkPackage {
  id:string;
  displayId?:string;
  subject:string;
}

// What the items reach the page through; a spec drives them through a stub instead of navigating.
export interface ContextMenuServices {
  visit:NavigationPort;
  assign:(location:string) => void;
  requestDialog:(workPackageId:string) => Promise<boolean>;
  requestDeleteDialog:(workPackageId:string, backUrl:string) => Promise<boolean>;
}

export const defaultContextMenuServices:ContextMenuServices = {
  visit: turboNavigation,
  assign: (location) => {
    window.location.href = location;
  },
  requestDialog: openTimeEntryDialog,
  requestDeleteDialog: openDeleteDialog,
};

export interface WorkPackageContextMenuProps {
  workPackage:ContextMenuWorkPackage;
  anchor:ContextMenuAnchor;
  onClose:() => void;
  services?:ContextMenuServices;
}

/* One entry of the menu, in the order the replaced menu listed them. */
interface ContextMenuItem {
  key:string;
  icon:string;
  label:string;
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
      // A page, not an API resource: the split view's path takes the semantic id.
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

  // Escape and a press outside the menu both close it, as the menu the replaced card opened did.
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

  /* Drawn inline rather than by the Angular context-menu service, which normally positions a `.dropdown`
   * and switches it visible: the fixed box below anchors it, and the menu states its own visibility. */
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
