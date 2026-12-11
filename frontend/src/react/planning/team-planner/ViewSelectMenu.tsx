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
  useCallback, useEffect, useRef, useState,
} from 'react';
import type { ReactElement } from 'react';
import { readUrlState, setViewState } from '../query/useUrlState';
import { PLANNER_VIEW_KEYS } from './plannerOptions';
import type { PlannerViewDefinition, TeamPlannerViewKey } from './plannerOptions';

export interface ViewSelectMenuProps {
  views:Record<TeamPlannerViewKey, PlannerViewDefinition>;
  currentView:TeamPlannerViewKey;
  onViewChange:(view:TeamPlannerViewKey) => void;
  onUrlChange?:(view:TeamPlannerViewKey) => void;
  disabled?:boolean;
}

const TRIGGER_CLASSES = 'button op-team-planner--view-select-dropdown';
const TRIGGER_TEXT_CLASSES = 'button--text ellipsis';
const TRIGGER_ICON_CLASSES = 'button--icon icon-small icon-pulldown hidden-for-mobile';
const MENU_CLASSES = 'dropdown-relative dropdown -overflow-in-view';
const MENU_LIST_CLASSES = 'dropdown-menu';
const MENU_ITEM_CLASSES = 'menu-item';
const MENU_ITEM_TITLE_CLASSES = 'op-submenu--item-title';
const SELECTED_ITEM_SELECTOR = `.${MENU_ITEM_CLASSES}[aria-checked="true"]`;

/* One string is the trigger's test selector, the menu's id and the sass selector: the page object reads
 * the trigger by the selector and the menu by the id, and `_team_planner.sass` styles it by the id. */
const VIEW_SELECT_ID = 'op-team-planner--view-select-dropdown';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A view's label as `plannerOptions` built it, so the menu and FullCalendar's own button agree. */
function viewLabel(
  views:Record<TeamPlannerViewKey, PlannerViewDefinition>,
  key:TeamPlannerViewKey,
):string {
  // An absent definition must not render the text `undefined`.
  const definition:PlannerViewDefinition | undefined = views[key];

  return definition?.buttonText ?? '';
}

function localIsoDay(date:Date):string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

/* The date a view switch is recorded against: the `cdate` the URL already carries, so the calendar
 * stays on the day it shows, and the viewer's today when there is none, the day it also falls back to. */
function currentCalendarDate():string {
  const { cdate } = readUrlState();

  if (cdate !== undefined && ISO_DAY.test(cdate)) {
    return cdate;
  }

  return localIsoDay(new Date());
}

/* The trigger, labelled with the current view, and the menu of one entry per planner view. Nothing here
 * fetches or evaluates a permission, so it renders while its query is unloadable; it owns only `cview`. */
export function ViewSelectMenu({
  views, currentView, onViewChange, onUrlChange, disabled = false,
}:ViewSelectMenuProps):ReactElement {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const label = viewLabel(views, currentView);

  const closeMenu = useCallback((returnFocusToTrigger:boolean):void => {
    setOpen(false);

    // The entries leave with the menu, so focus would be left on a node that no longer exists.
    if (returnFocusToTrigger) {
      triggerRef.current?.focus();
    }
  }, []);

  // Focus lands on the current entry, so a keyboard user starts on the choices.
  useEffect(() => {
    if (!open) {
      return;
    }

    const selected = menuRef.current?.querySelector<HTMLButtonElement>(SELECTED_ITEM_SELECTOR);
    const first = menuRef.current?.querySelector<HTMLButtonElement>(`.${MENU_ITEM_CLASSES}`);

    (selected ?? first)?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const handlePointerDown = (event:PointerEvent):void => {
      const target = event.target as Node | null;

      // A press inside the control must not close the menu on the way to the toggle or the selection.
      if (target !== null && (triggerRef.current?.contains(target) || menuRef.current?.contains(target))) {
        return;
      }

      setOpen(false);
    };

    const handleKeyDown = (event:KeyboardEvent):void => {
      if (event.key !== 'Escape') {
        return;
      }

      // Escape belongs to the open menu; the view behind it must not react to the same key.
      event.stopPropagation();
      closeMenu(true);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, closeMenu]);

  const toggle = ():void => {
    setOpen(!open);
  };

  const selectView = (view:TeamPlannerViewKey):void => {
    // The URL first, then the calendar the parent owns: the calendar reports the window it lands on
    // back through `setViewState`, which records nothing while this pair is already in the URL.
    setViewState({ date: currentCalendarDate(), view });
    onViewChange(view);
    onUrlChange?.(view);
    closeMenu(true);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={TRIGGER_CLASSES}
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={toggle}
        data-test-selector={VIEW_SELECT_ID}
        data-tour-selector={VIEW_SELECT_ID}
      >
        {/* `aria-hidden`, so the `aria-label` above is what names the button. */}
        <span className={TRIGGER_TEXT_CLASSES} aria-hidden="true">{label}</span>
        <span className={TRIGGER_ICON_CLASSES} aria-hidden="true" />
      </button>
      {open && (
        <div ref={menuRef} id={VIEW_SELECT_ID} className={MENU_CLASSES}>
          <ul className={MENU_LIST_CLASSES} role="menu" aria-label={label}>
            {PLANNER_VIEW_KEYS.map((key) => (
              <li key={key} role="none">
                <button
                  type="button"
                  className={MENU_ITEM_CLASSES}
                  role="menuitemradio"
                  aria-checked={key === currentView}
                  onClick={() => selectView(key)}
                >
                  {/* The label is a text child, so a view name is never parsed as markup. */}
                  <span className={MENU_ITEM_TITLE_CLASSES}>{viewLabel(views, key)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
