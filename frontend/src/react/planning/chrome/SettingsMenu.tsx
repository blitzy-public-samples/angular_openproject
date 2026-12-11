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
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactElement } from 'react';
import { apiFetch } from '../api/client';
import { queryPath } from '../api/endpoints';
import { findLink, isPersistedQuery } from '../api/hal';
import type { HalResourceShape } from '../api/hal';
import type { QueryProps } from '../query/useQueryProps';
import { useI18n } from '../i18n/useI18n';
import { useToast } from '../components/Toast';
import { SaveQueryModal, saveQuery } from './SaveQueryModal';
import { IcalSharingModal } from './IcalSharingModal';

/*
 * The toolbar's settings button and the menu it opens: the one place the views save, rename and delete
 * the query they show, plus the calendar's sharing action.
 *
 * The entry set is the one both views keep, because the entries the Angular menu hides for a table are
 * hidden for the calendar and the planner as well: Save, Save as, Rename view, Delete, and Subscribe to
 * calendar on the calendar only. Whether a user may act on the query arrives as a prop — nothing here
 * reads a role, asks an authorisation service or infers a permission from the server — and an entry the
 * caller withholds is rendered `inactive` and does nothing when pressed, which is what the recorded specs
 * click to prove the action is closed to that user. Where the caller decides nothing, the query document's
 * own relations answer: the server publishes `updateImmediately`, `delete` and `icalUrl` only for the actions
 * it will carry out for this caller, so an absent relation is the closed state and not a missing opinion.
 */

/** The trigger's id, which is how the settings-menu page object opens the menu. */
const TRIGGER_ID = 'work-packages-settings-button';

/** The menu's id: the page object's `dropdown_menu` and the sharing spec's `within` both select it. */
const MENU_ID = 'settingsDropdown';

const TRIGGER_CLASSES = 'button last work-packages-settings-button toolbar-icon';

/** The decorative glyph the Angular trigger renders (`op-icon icon-classes="button--icon icon-show-more"`). */
const TRIGGER_ICON_CLASSES = 'button--icon icon-show-more';

const MENU_CLASSES = 'dropdown-relative dropdown -overflow-in-view';
const MENU_LIST_CLASSES = 'dropdown-menu';
const MENU_ITEM_CLASSES = 'menu-item';
const MENU_ITEM_INACTIVE_CLASSES = 'menu-item inactive';
const MENU_ITEM_ICON_CLASSES = 'icon-action-menu';

/**
 * The one property the Angular context-menu service sets that the stylesheet does not.
 *
 * `.dropdown` is `visibility: hidden` until that service has positioned the menu and switched it
 * visible, so a menu React renders states its visibility itself. Everything else — the overlay box, its
 * shadow and radius, the item padding and the muted colour of an `inactive` entry — comes from the shared
 * dropdown classes both implementations use, which is why this needs no stylesheet of its own.
 */
const MENU_STYLE:CSSProperties = { visibility: 'visible' };

/**
 * The title field's `name` and the event that opens it for editing.
 *
 * Both are the names the Angular title component and the React toolbar title share
 * (`selectableTitleIdentifier`, `triggerEditingEvent`), so "Rename view" drives either one. The field is
 * reached through the document rather than imported because that is the only contract between a menu
 * entry and a title that a page may have rendered in Angular.
 */
const TITLE_FIELD_SELECTOR = '[name="editable-toolbar-title"]';
const TRIGGER_EDITING_EVENT = 'op:selectableTitle:trigger';

const MORE_ACTIONS_KEY = 'js.button_more_actions';
const SAVE_KEY = 'js.toolbar.settings.save';
const SAVE_AS_KEY = 'js.toolbar.settings.save_as';
const RENAME_KEY = 'js.toolbar.settings.page_settings';
const DELETE_KEY = 'js.toolbar.settings.delete';

/** The relation a stored query publishes when the caller may delete it. */
const DELETE_REL = 'delete';

/**
 * The relation the query publishes only for the caller whose write of it the server will accept.
 *
 * API v3 writes `updateImmediately` into the document of a query this caller may create or update, and leaves it
 * out of one whose write it would refuse, so an absent relation is the closed state — the same reading `DELETE_REL`
 * gets. `update` is published to every caller the server renders a form for, so it cannot answer this question.
 */
const UPDATE_IMMEDIATELY_REL = 'updateImmediately';

const SHARE_CALENDAR_KEY = 'js.toolbar.settings.share_calendar';

/** The query relation the calendar's sharing action is published under; the dialog's one write follows it. */
const ICAL_REL = 'icalUrl';

const SAVED_NOTICE_KEY = 'js.notice_successful_update';
const DELETED_NOTICE_KEY = 'js.notice_successful_delete';
const CONFIRM_DELETE_KEY = 'js.text_query_destroy_confirmation';
const FAILURE_KEY = 'js.hal.error.general';

export interface SettingsMenuProps {
  /** The query the view shows: its identifier decides what Save does, its `update` link where it writes. */
  query?:HalResourceShape;
  /** The settings the view's URL carries, which a save projects onto the query. */
  queryProps?:QueryProps;
  /** Whether the user may change the query at all. When false the button itself is not rendered. */
  canUpdateQuery:boolean;
  /** Decided by the caller. Absent means the caller has not withheld the action. */
  canDeleteQuery?:boolean;
  /** Whether this view offers calendar sharing at all; the calendar does, the planner does not. */
  showCalendarSharing?:boolean;
  /**
   * Decided by the caller. When the caller decides nothing, the query document's own `icalUrl` relation answers:
   * a query that publishes none cannot be shared.
   */
  canShareCalendar?:boolean;
  onQuerySaved?:(query:HalResourceShape) => void;
  onQueryDeleted?:() => void;
}

/** One rendered entry: its label, the glyph beside it, whether it is closed to this user, and its action. */
interface MenuEntry {
  key:string;
  label:string;
  icon:string;
  inactive:boolean;
  activate:() => void;
}

/** The fields of a document, read by key. */
function fieldsOf(resource:HalResourceShape|undefined):Record<string, unknown> {
  return (resource ?? {}) as Record<string, unknown>;
}

/** The identifier of a stored document, or `undefined` when it carries none. */
function documentId(resource:HalResourceShape|undefined):string|undefined {
  const value = fieldsOf(resource).id;

  if (typeof value === 'string' && value !== '') {
    return value;
  }

  return typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined;
}

/**
 * Whether the query document publishes `rel` as an action that can be followed.
 *
 * API v3 omits `icalUrl` for every query it will not mint a sharing token for — one it has not stored yet, one
 * the caller may not share, a server with sharing switched off — so an absent relation is the closed state, and
 * a document that has not arrived publishes nothing either. Reading the relation is not evaluating a permission:
 * the server took that decision and wrote its result into the document, which is the input the chrome is given.
 */
function publishesAction(query:HalResourceShape|undefined, rel:string):boolean {
  const link = findLink(query, rel);

  return link !== undefined && typeof link.href === 'string' && link.href.trim() !== '';
}

/**
 * The settings button and its menu.
 *
 * Presentational about permissions and about the query: the view hands it the query document, the
 * settings its URL carries and the decisions the Rails page already took, and it renders those. The only
 * state it owns is whether the menu and its two dialogs are open, plus the single write in flight.
 */
export function SettingsMenu({
  query,
  queryProps,
  canUpdateQuery,
  canDeleteQuery = true,
  showCalendarSharing = false,
  canShareCalendar,
  onQuerySaved,
  onQueryDeleted,
}:SettingsMenuProps):ReactElement | null {
  const { t } = useI18n();
  const toast = useToast();

  const [open, setOpen] = useState(false);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [sharingDialogOpen, setSharingDialogOpen] = useState(false);

  /** The entry the keyboard is on: the one carrying `tabIndex` 0, and the one an arrow key moves from. */
  const [activeIndex, setActiveIndex] = useState(0);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const entryRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  /** Whether a write this menu started is still running, so a second press cannot start another one. */
  const writing = useRef(false);

  // An unmount is the end of the menu's lifetime: a write still in flight is cancelled with it.
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const closeMenu = useCallback((returnFocusToTrigger = false):void => {
    setOpen(false);

    // The entries leave with the menu, so focus would otherwise be left on a node that no longer exists.
    if (returnFocusToTrigger) {
      triggerRef.current?.focus();
    }
  }, []);

  /**
   * Move the keyboard to the entry at `index`, wrapping at either end of the menu.
   *
   * The roving `tabIndex` below is read from the same index, so the entry the keyboard landed on is the
   * only one the menu keeps in the page's tab order, and the one Tab reaches next time the menu opens.
   */
  const focusEntry = useCallback((index:number, count:number):void => {
    const next = (index + count) % count;

    setActiveIndex(next);
    entryRefs.current[next]?.focus();
  }, []);

  // Opening the menu moves focus onto its first entry, so a keyboard user lands on the actions instead of
  // having to tab through a list they cannot see. Escape then hands focus back to the trigger.
  useEffect(() => {
    if (!open) {
      return;
    }

    setActiveIndex(0);
    entryRefs.current[0]?.focus();
  }, [open]);

  // A menu closes on a press outside it and on Escape, and Escape hands focus back to the trigger.
  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const handlePointerDown = (event:MouseEvent):void => {
      const { target } = event;

      if (!(target instanceof Node)) {
        return;
      }

      // A press on the trigger is the toggle's own press: closing here would shut the menu on the way to
      // the click that reopens it, and a press on an entry is the action itself.
      if (menuRef.current?.contains(target) === true || triggerRef.current?.contains(target) === true) {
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

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);

    // The very functions that were added, so an unmounted menu leaves no listener behind to close one.
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, closeMenu]);

  /** Claim the one write slot, or report that another write already holds it. */
  const beginWrite = ():AbortController|undefined => {
    if (writing.current) {
      return undefined;
    }

    writing.current = true;

    const controller = new AbortController();
    abortRef.current = controller;

    return controller;
  };

  /** Save the settings of a query the API already stores: the one request a plain Save performs. */
  const saveStoredQuery = async(storedQuery:HalResourceShape):Promise<void> => {
    const controller = beginWrite();

    if (controller === undefined) {
      return;
    }

    try {
      const saved = await saveQuery({ query: storedQuery, queryProps, signal: controller.signal });

      if (controller.signal.aborted) {
        return;
      }

      toast.showSuccess(t(SAVED_NOTICE_KEY));
      onQuerySaved?.(saved);
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }

      // A refused save reports the API's own message and leaves the view exactly as it was: nothing is
      // navigated and nothing the user was looking at is replaced.
      toast.showApiError(error, t(FAILURE_KEY));
    } finally {
      writing.current = false;
    }
  };

  /** Delete the stored query: the one write this menu performs that removes a resource. */
  const deleteStoredQuery = async(id:string):Promise<void> => {
    const controller = beginWrite();

    if (controller === undefined) {
      return;
    }

    try {
      await apiFetch<void>(queryPath(id), { method: 'DELETE', signal: controller.signal });

      if (controller.signal.aborted) {
        return;
      }

      toast.showSuccess(t(DELETED_NOTICE_KEY));
      onQueryDeleted?.();
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }

      // The query is still there, so the view stays where it is and the API's message states the refusal.
      toast.showApiError(error, t(FAILURE_KEY));
    } finally {
      writing.current = false;
    }
  };

  const openSaveDialog = ():void => {
    closeMenu();
    setSaveDialogOpen(true);
  };

  const save = ():void => {
    closeMenu();

    // A query the API does not store yet has nothing to write to, so Save asks for its name first; a
    // stored one is saved in place, which is the distinction the replaced menu draws too.
    if (query === undefined || !isPersistedQuery(query)) {
      setSaveDialogOpen(true);

      return;
    }

    void saveStoredQuery(query);
  };

  const rename = ():void => {
    closeMenu();

    // Dispatched on the title field and bubbling to the component that listens on its container, so the
    // one event name opens the title for editing whichever implementation rendered it.
    document.querySelector<HTMLElement>(TITLE_FIELD_SELECTOR)
      ?.dispatchEvent(new CustomEvent(TRIGGER_EDITING_EVENT, { bubbles: true }));
  };

  const remove = ():void => {
    closeMenu();

    const id = documentId(query);

    // The confirmation the replaced entry asks for. A declined confirmation ends the entry: nothing is
    // requested and nothing the menu shows changes.
    if (id === undefined || !window.confirm(t(CONFIRM_DELETE_KEY))) {
      return;
    }

    void deleteStoredQuery(id);
  };

  /**
   * Whether the sharing entry may be used: the caller's decision where it made one, the query document's own
   * answer where it did not.
   *
   * The calendar's unsaved page is the case that needs the second half. It holds no query document at all, so
   * its caller passes no decision, and reading that silence as consent offered an action the server never
   * published — an active entry on the page whose calendar cannot be shared yet.
   */
  const sharingAllowed = canShareCalendar ?? publishesAction(query, ICAL_REL);

  const share = ():void => {
    closeMenu();

    if (!sharingAllowed) {
      return;
    }

    setSharingDialogOpen(true);
  };

  /**
   * Press an entry: the one action a click and the key that presses it share.
   *
   * An entry closed to this user is still pressable, and pressing it reports that the action is closed
   * rather than removing the entry or disabling the press: the recorded spec clicks the `inactive` entry
   * and expects no dialog afterwards.
   */
  const press = (entry:MenuEntry):void => {
    if (entry.inactive) {
      return;
    }

    entry.activate();
  };

  /**
   * The keyboard the menu's roles promise: the arrows walk the entries and wrap at either end, Home and End
   * jump to the ends, and Tab closes the menu so the tab order continues on the page it was opened from.
   *
   * These keys belong to the open menu, so the view behind it must not react to the same press — the reason
   * Escape is stopped in the document listener below. Escape itself is left to that listener, which closes
   * the menu and hands focus back to the trigger.
   */
  const handleMenuKeyDown = (event:ReactKeyboardEvent<HTMLUListElement>, count:number):void => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        event.stopPropagation();
        focusEntry(activeIndex + 1, count);
        break;
      case 'ArrowUp':
        event.preventDefault();
        event.stopPropagation();
        focusEntry(activeIndex - 1, count);
        break;
      case 'Home':
        event.preventDefault();
        event.stopPropagation();
        focusEntry(0, count);
        break;
      case 'End':
        event.preventDefault();
        event.stopPropagation();
        focusEntry(count - 1, count);
        break;
      case 'Tab':
        closeMenu();
        break;
      default:
        break;
    }
  };

  /**
   * Press the focused entry with the keys a button answers.
   *
   * A button raises a click of its own on Enter and Space, so the press is answered here and the event's
   * default prevented: the entry is activated exactly once and through the same guard a click runs, which
   * is what lets a keyboard user land on an `inactive` entry and have nothing happen.
   */
  const handleEntryKeyDown = (event:ReactKeyboardEvent<HTMLButtonElement>, entry:MenuEntry):void => {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    press(entry);
  };

  // Nothing at all for a user who may not change the view: the planner shows no settings button without
  // the update permission, and a placeholder would put a dead control on the page instead.
  if (!canUpdateQuery) {
    return null;
  }

  /**
   * Whether the delete entry may be used.
   *
   * The caller's decision, and where it withholds one for a query the API publishes the action for, the
   * API's own answer: the replaced entry was disabled by the permission test
   * `authorisationService.cannot('query', 'delete')`, and the server writes that same answer into the
   * document, leaving the relation out of a query the caller may not delete rather than publishing one a
   * request would refuse. A document the page has not stored yet is not deletable whatever it publishes.
   */
  const deleteAllowed = canDeleteQuery
    || (isPersistedQuery(query) && publishesAction(query, DELETE_REL));

  /**
   * Whether Save, Save as and Rename view may be used.
   *
   * The query document publishes `updateImmediately` exactly when the server will accept a write of that query from
   * this caller, so a document that has arrived and withholds the relation is stating that the write is closed to
   * the user looking at it, and the entries whose only effect is that write go inactive. A page holding no document
   * at all withholds nothing: a view that has not stored its query yet, and a load still in flight, keep the write
   * usable and report a failure of their own through the toast, rather than going dead while the query loads.
   */
  const writeAllowed = query === undefined || publishesAction(query, UPDATE_IMMEDIATELY_REL);

  const entries:MenuEntry[] = [
    {
      key: 'save', label: t(SAVE_KEY), icon: 'icon-save', inactive: !writeAllowed, activate: save,
    },
    {
      key: 'save-as', label: t(SAVE_AS_KEY), icon: 'icon-save', inactive: !writeAllowed, activate: openSaveDialog,
    },
    {
      // Renaming writes the new name to the stored query, so the entry is closed without one — the state the
      // replaced menu's own `!query.id` test produced — and closed again for a caller whose write the document
      // does not publish, which is the other half of the permission test the replaced menu applied.
      key: 'rename', label: t(RENAME_KEY), icon: 'icon-edit', inactive: !isPersistedQuery(query) || !writeAllowed, activate: rename,
    },
    {
      key: 'delete', label: t(DELETE_KEY), icon: 'icon-delete', inactive: !deleteAllowed, activate: remove,
    },
  ];

  if (showCalendarSharing) {
    entries.push({
      key: 'share-calendar',
      label: t(SHARE_CALENDAR_KEY),
      icon: 'icon-link',
      inactive: !sharingAllowed,
      activate: share,
    });
  }

  // Exactly one entry is in the page's tab order: the one the keyboard is on, or the first entry while the
  // index the menu remembers is past the end of a list that has since grown shorter.
  const rovingIndex = activeIndex < entries.length ? activeIndex : 0;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        id={TRIGGER_ID}
        className={TRIGGER_CLASSES}
        title={t(MORE_ACTIONS_KEY)}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {/* The Angular trigger renders nothing but this glyph and names the button through its title. */}
        <span className={TRIGGER_ICON_CLASSES} aria-hidden="true" />
      </button>

      {open && (
        <div ref={menuRef} id={MENU_ID} className={MENU_CLASSES} style={MENU_STYLE}>
          <ul
            className={MENU_LIST_CLASSES}
            role="menu"
            aria-label={t(MORE_ACTIONS_KEY)}
            onKeyDown={(event) => handleMenuKeyDown(event, entries.length)}
          >
            {/* An entry is the element the replaced context menu renders for an item with no address — a
                `button` — which is what `op-context-menu.html` produces whenever an item carries no `href`
                and what the sharing spec presses (`click_button "Subscribe to calendar"`). The `.menu-item`
                class the settings-menu page object's `choose` reads, the dropdown classes both
                implementations share and the menu's own keyboard contract are unchanged. */}
            {entries.map((entry, index) => (
              <li key={entry.key} role="none">
                <button
                  ref={(node) => { entryRefs.current[index] = node; }}
                  type="button"
                  role="menuitem"
                  className={entry.inactive ? MENU_ITEM_INACTIVE_CLASSES : MENU_ITEM_CLASSES}
                  aria-disabled={entry.inactive}
                  tabIndex={index === rovingIndex ? 0 : -1}
                  onClick={() => press(entry)}
                  onFocus={() => setActiveIndex(index)}
                  onKeyDown={(event) => handleEntryKeyDown(event, entry)}
                >
                  <span className={`${MENU_ITEM_ICON_CLASSES} ${entry.icon}`} aria-hidden="true" />
                  {/* The label is a text child, so a translated title is never parsed as markup. */}
                  <span>{entry.label}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* The dialogs belong to the menu that opens them and unmount with it, so nothing typed into one
          outlives the view. */}
      <SaveQueryModal
        open={saveDialogOpen}
        query={query}
        queryProps={queryProps}
        onClose={() => setSaveDialogOpen(false)}
        onSaved={onQuerySaved}
      />

      {showCalendarSharing
        ? (
          <IcalSharingModal
            open={sharingDialogOpen}
            query={query}
            onClose={() => setSharingDialogOpen(false)}
          />
        )
        : null}
    </>
  );
}

