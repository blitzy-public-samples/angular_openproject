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

import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';

/**
 * The page-wide overlay a query dialog is teleported into.
 *
 * The replaced dialogs are portalled by `OpModalService` into the single `<opce-modal-overlay>` the
 * application layout carries (`app/views/layouts/base.html.erb:62`), whose markup is a
 * `.spot-modal-overlay` div carrying `_active` while a dialog is open
 * (`modal-overlay.component.html:1-6`). That wrapper is what supplies a dialog's backdrop, its
 * centring and its scroll containment, and it sits outside the toolbar item that opens the dialog,
 * which the stylesheet hides below the tablet breakpoint (`_base_mobile.sass:98-100`).
 *
 * These are the global classes and nothing here adds a style of its own: `.spot-modal` keeps its own
 * `position: relative; width: 40rem` and the overlay supplies the rest (`modal-overlay.sass`).
 */
export const DIALOG_OVERLAY_CLASSES = 'spot-modal-overlay spot-modal-overlay_active';

/**
 * The settings trigger the replaced dialogs handed focus back to
 * (`SaveQueryModalComponent.afterFocusOn`), and the fallback a close uses when the element that opened
 * the dialog has left the page.
 */
const SETTINGS_TRIGGER_ID = 'work-packages-settings-button';

/** The controls a dialog's Tab cycle walks, in the order the browser visits them. */
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export interface QueryDialogFocusOptions {
  /** Whether the dialog is on screen: the opener is captured as it opens and handed focus as it closes. */
  open:boolean;
  /**
   * The control that takes focus as the dialog opens — the field the markup already marks `autoFocus`.
   * The dialog's own first focusable control is the fallback when none is named.
   */
  initialFocusRef?:RefObject<HTMLElement | null>;
}

/**
 * Hold focus inside a query dialog for as long as it is open, which is the contract the replaced dialogs
 * got from the overlay's `cdkTrapFocus` surface and the modal component's `afterFocusOn`.
 *
 * Three things happen, once each: the element that opened the dialog is captured, focus moves into the
 * dialog, and every close — Cancel, Escape, a completed save, an unmount — hands focus back to that
 * opener, or to the settings trigger when the opener has left the page. While the dialog is open, Tab
 * from its last control returns to the first and Shift+Tab from the first goes to the last, so the
 * keyboard cannot walk into the page behind it.
 *
 * The returned ref belongs on the dialog's root element, the `<form>` carrying `role="dialog"`.
 */
export function useQueryDialogFocus({
  open, initialFocusRef,
}:QueryDialogFocusOptions):RefObject<HTMLFormElement | null> {
  const dialogRef = useRef<HTMLFormElement | null>(null);

  // A layout effect, so focus has moved before the dialog is painted and the listener is installed
  // before a first key press can reach it.
  useLayoutEffect(() => {
    if (!open) {
      return undefined;
    }

    const opener = openerElement();
    const root = dialogRef.current;

    if (root === null) {
      return () => restoreFocus(opener);
    }

    const initial = initialFocusRef?.current ?? focusableWithin(root)[0];

    initial?.focus();

    const onKeyDown = (event:KeyboardEvent):void => trapTab(event, root);

    root.addEventListener('keydown', onKeyDown);

    return () => {
      root.removeEventListener('keydown', onKeyDown);
      restoreFocus(opener);
    };
  }, [open, initialFocusRef]);

  return dialogRef;
}

/**
 * The element that opened the dialog, which a close hands focus back to. The page body is not an opener:
 * it is what `document.activeElement` reads when nothing else held focus, and focusing it back would
 * leave the keyboard nowhere.
 */
function openerElement():HTMLElement | null {
  const active = document.activeElement;

  return active instanceof HTMLElement && active !== document.body ? active : null;
}

/** Hand focus back to the opener, or to the settings trigger when the opener has left the page. */
function restoreFocus(opener:HTMLElement | null):void {
  const target = opener?.isConnected
    ? opener
    : document.getElementById(SETTINGS_TRIGGER_ID);

  target?.focus();
}

/** The dialog's focusable controls, in the order Tab visits them. */
function focusableWithin(root:HTMLElement):HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
    .filter(isReachable);
}

/**
 * Whether a control is one the user can reach. A control the page does not render cannot take focus —
 * the Cancel action is `display: none` below the dialog's full-screen breakpoint — so the Tab cycle
 * has to skip it rather than stop on it.
 */
function isReachable(element:HTMLElement):boolean {
  if (element.getAttribute('aria-hidden') === 'true' || element.closest('[hidden]') !== null) {
    return false;
  }

  return element.getClientRects().length > 0;
}

/**
 * Keep Tab inside the dialog: Tab on the last control returns to the first and Shift+Tab on the first
 * goes to the last. A Tab whose focus is already outside the dialog is pulled back to the control the
 * key would enter by, so a focus that escaped elsewhere rejoins the cycle rather than continuing out.
 */
function trapTab(event:KeyboardEvent, root:HTMLElement):void {
  if (event.key !== 'Tab') {
    return;
  }

  const focusable = focusableWithin(root);

  if (focusable.length === 0) {
    event.preventDefault();

    return;
  }

  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;
  const focusOutside = !root.contains(active);

  if (!event.shiftKey && (active === last || focusOutside)) {
    event.preventDefault();
    first.focus();
  } else if (event.shiftKey && (active === first || focusOutside)) {
    event.preventDefault();
    last.focus();
  }
}
