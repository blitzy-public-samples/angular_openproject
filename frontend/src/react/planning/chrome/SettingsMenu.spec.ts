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

// The toolbar settings menu as the recorded Rails specs drive it: the trigger they open it by, the
// `#settingsDropdown` they scope to, the entry labels they choose, the write a delete performs and the
// `inactive` entry the calendar sharing spec clicks while expecting nothing to happen.
//
// Every assertion names a translation key or a fixture, never a sentence a locale supplies, so a
// translation change cannot fail this spec while a renamed or dropped key still does.

import {
  cleanup, fireEvent, render, screen,
} from '@testing-library/react';
import { createElement } from 'react';
import { page } from 'vitest/browser';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { Mock } from 'vitest';
import type { I18n } from 'i18n-js';
import { SettingsMenu } from './SettingsMenu';
import type { SettingsMenuProps } from './SettingsMenu';
import { ToastProvider } from '../components/Toast';
import { QueryProvider } from '../state/QueryProvider';
import type { HalResourceShape } from '../api/hal';

// Every value below is synthetic: a spec never carries a real token, and the csrf value only has to be a
// string the page's meta tag can hold.
const CSRF_TOKEN = 'test-csrf-token';
const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';

/** The id the settings-menu page object opens the menu by. */
const TRIGGER_ID = 'work-packages-settings-button';
/** The id the page object's `dropdown_menu` and the sharing spec's `within` select. */
const MENU_ID = 'settingsDropdown';

const MORE_ACTIONS_KEY = 'js.button_more_actions';
const SAVE_KEY = 'js.toolbar.settings.save';
const SAVE_AS_KEY = 'js.toolbar.settings.save_as';
const RENAME_KEY = 'js.toolbar.settings.page_settings';
const DELETE_KEY = 'js.toolbar.settings.delete';
const SHARE_KEY = 'js.toolbar.settings.share_calendar';
const DELETED_NOTICE_KEY = 'js.notice_successful_delete';
const UPDATE_NOTICE_KEY = 'js.notice_successful_update';
const SHARING_TITLE_KEY = 'js.ical_sharing_modal.title';

/** The query's own form action and the write the form offers, as the API publishes them. */
const QUERY_FORM_URL = '/api/v3/queries/7/form';
const QUERY_WRITE_URL = '/api/v3/queries/7';
/** The sharing action the query publishes once the server will mint a token for it. */
const ICAL_URL = '/api/v3/queries/7/ical_url';

/** The name field the save dialog asks for, which the page object fills in by that name. */
const SAVE_NAME_FIELD = 'save-query-name';

/** The field the "Rename view" entry opens, and the event it dispatches on it. */
const TITLE_FIELD_NAME = 'editable-toolbar-title';
const TRIGGER_EDITING_EVENT = 'op:selectableTitle:trigger';

/**
 * A saved query as the API publishes it to a caller whose write of it the server accepts: the identifier Save
 * reads, the form action a save posts to, and the write itself.
 *
 * `updateImmediately` is what marks that caller — the API writes the relation into the document of a query this
 * caller may create or update and leaves it out of one whose write it would refuse — so a fixture describing a
 * writable query carries it.
 *
 * Asserted onto the reader's shape rather than annotated with it: the fields below are what the API
 * document carries and what the menu reads by key, and only `_links` and `_embedded` are enumerated.
 */
const SAVED_QUERY = {
  id: '7',
  name: 'My calendar',
  public: false,
  _links: {
    update: { href: QUERY_FORM_URL, method: 'post' },
    updateImmediately: { href: QUERY_WRITE_URL, method: 'patch' },
  },
} as HalResourceShape;

/**
 * The query a view shows before it has been saved: no identifier, so Save can only ask for a name, and the write the
 * API publishes for a caller allowed to create it.
 */
const UNSAVED_QUERY = {
  name: '',
  _links: { updateImmediately: { href: QUERY_WRITE_URL, method: 'patch' } },
} as HalResourceShape;

/**
 * The saved query as the API publishes it to a caller who may delete it: the relation the delete entry follows
 * where the page hands the menu no decision of its own — the planner's page does not.
 */
const DELETABLE_QUERY = {
  id: '7',
  name: 'My planner',
  public: false,
  _links: {
    update: { href: QUERY_FORM_URL, method: 'post' },
    updateImmediately: { href: QUERY_WRITE_URL, method: 'patch' },
    delete: { href: QUERY_WRITE_URL, method: 'delete' },
  },
} as HalResourceShape;

/**
 * The same saved query once the server will mint a sharing token for it: the relation is what makes the sharing
 * entry pressable, and a query that publishes none — an unsaved one, one the caller may not share — cannot be.
 */
const SHAREABLE_QUERY = {
  id: '7',
  name: 'My calendar',
  public: false,
  _links: {
    update: { href: QUERY_FORM_URL, method: 'post' },
    updateImmediately: { href: QUERY_WRITE_URL, method: 'patch' },
    icalUrl: { href: ICAL_URL, method: 'post' },
  },
} as HalResourceShape;

/**
 * The same saved query as it reaches a caller who may not write it — a Reader on a public view.
 *
 * The API publishes `update` to every caller it renders a form for, so such a document still carries the form
 * action; the relation it withholds is `updateImmediately`, and that absence is what states the write is closed.
 */
const READ_ONLY_QUERY = {
  id: '7',
  name: 'Public calendar',
  public: true,
  _links: { update: { href: QUERY_FORM_URL, method: 'post' } },
} as HalResourceShape;

/** The form the API projects for a save, carrying the write its `commit` action offers. */
const QUERY_FORM:HalResourceShape = {
  _embedded: { payload: { name: 'My calendar', public: false } },
  _links: { commit: { href: QUERY_WRITE_URL, method: 'patch' } },
};

const tMock = vi.fn();

/**
 * Echoes the key back instead of translating it, so every assertion can name a key and still tell the
 * translations apart.
 */
function translationOf(key:string):string {
  return `i18n:${key}`;
}

function stubI18n():void {
  // `window.I18n` is one page-global shared with every other spec file, so the stub is applied per spec
  // and `unstubAllGlobals` puts the real translator back.
  const stub:Partial<I18n> = { t: tMock, locale: 'en' };
  vi.stubGlobal('I18n', stub);
}

/** A HAL document, as API v3 answers a successful call. */
function jsonResponse(status:number, body:unknown):Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/hal+json' },
  });
}

/** A successful answer that carries no body, which is what a `DELETE` replies with. */
function noContentResponse():Response {
  return new Response(null, { status: 204 });
}

let fetchMock:Mock;
let csrfMeta:HTMLMetaElement;

/**
 * Answers the query form and the write it offers, and reports any other address as a defect rather than
 * letting it pass quietly: the menu's endpoint set is closed.
 */
function stubSaveRequests():void {
  fetchMock = vi.fn((url:string, init?:RequestInit) => {
    if (url === QUERY_FORM_URL && init?.method === 'POST') {
      return Promise.resolve(jsonResponse(200, QUERY_FORM));
    }

    if (url === QUERY_WRITE_URL && init?.method === 'PATCH') {
      return Promise.resolve(jsonResponse(200, { id: '7', name: 'My calendar' }));
    }

    return Promise.reject(new Error(`the menu requested an address outside its endpoints: ${url}`));
  });
  vi.stubGlobal('fetch', fetchMock);
}

/** Answers the one delete the menu may issue, and nothing else. */
function stubDeleteRequest(status = 204):void {
  fetchMock = vi.fn((url:string, init?:RequestInit) => {
    if (url === QUERY_WRITE_URL && init?.method === 'DELETE') {
      return Promise.resolve(status === 204 ? noContentResponse() : jsonResponse(status, { message: 'Denied.' }));
    }

    return Promise.reject(new Error(`the menu requested an address outside its endpoints: ${url}`));
  });
  vi.stubGlobal('fetch', fetchMock);
}

/** The element `selector` names, or a failure naming what the menu failed to render. */
function requireElement<T extends Element>(root:ParentNode, selector:string):T {
  const element = root.querySelector<T>(selector);

  if (element === null) {
    throw new Error(`the menu rendered no ${selector}`);
  }

  return element;
}

function trigger():HTMLButtonElement {
  return requireElement<HTMLButtonElement>(document.body, `#${TRIGGER_ID}`);
}

function menu():HTMLElement | null {
  return document.querySelector<HTMLElement>(`#${MENU_ID}`);
}

/** The entry carrying `label`, reached the way a reader meets it: by its accessible name. */
function entry(label:string):HTMLButtonElement {
  return screen.getByRole<HTMLButtonElement>('menuitem', { name: label });
}

/** Opens the menu as the page object does and hands back the dropdown. */
function openMenu():HTMLElement {
  fireEvent.click(trigger());

  return requireElement<HTMLElement>(document.body, `#${MENU_ID}`);
}

function mountMenu(props:Partial<SettingsMenuProps> = {}):HTMLElement {
  const { container } = render(createElement(
    ToastProvider,
    null,
    createElement(
      QueryProvider,
      null,
      createElement(SettingsMenu, { canUpdateQuery: true, ...props }),
    ),
  ));

  return container;
}

/**
 * Records the elements the menu focuses, in order.
 *
 * `document.activeElement` cannot carry this assertion: the browser page these specs run in is not
 * focused, so it reads `body` even where `focus()` was called on an element.
 */
function recordFocus():Element[] {
  const focused:Element[] = [];

  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function focus(this:HTMLElement):void {
    focused.push(this);
  });

  return focused;
}

/**
 * The index of the one entry carrying the roving `tabIndex` 0 — the entry Tab reaches.
 *
 * Asserting the count here rather than in every case keeps the invariant the pattern rests on: two stops
 * would give the menu two places in the page's tab order, none would drop the menu out of it.
 */
function tabStop(items:HTMLButtonElement[]):number {
  const stops = items.filter((item) => item.getAttribute('tabindex') === '0');

  expect(stops).toHaveLength(1);

  return items.indexOf(stops[0]);
}

describe('SettingsMenu', () => {
  let confirmSpy:Mock;

  beforeEach(async () => {
    // The save dialog hides its cancel action below the full-screen breakpoint and the recorded feature
    // spec opens the menu on a desktop page, while the default spec viewport is a phone.
    await page.viewport(1280, 900);

    tMock.mockReset();
    tMock.mockImplementation((key:string) => translationOf(key));
    stubI18n();

    // Every spec file shares one browser page, so a meta tag or a stub that outlived its case would sign
    // the next case's request.
    document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());

    csrfMeta = document.createElement('meta');
    csrfMeta.name = 'csrf-token';
    csrfMeta.content = CSRF_TOKEN;
    document.head.append(csrfMeta);

    stubSaveRequests();
    // A real confirmation dialog would block the page the specs share.
    confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
  });

  afterEach(() => {
    cleanup();
    csrfMeta.remove();
    document.querySelectorAll(`[name="${TITLE_FIELD_NAME}"]`).forEach((field) => field.remove());
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders nothing without the query update permission, so the page carries no settings button at all', () => {
    const container = mountMenu({ canUpdateQuery: false });

    expect(container.innerHTML).toBe('');
    expect(document.querySelector(`#${TRIGGER_ID}`)).toBeNull();
    expect(menu()).toBeNull();
  });

  it('renders the trigger under the id the page object clicks, closed and without a dropdown', () => {
    mountMenu();

    const button = trigger();

    expect(button.getAttribute('type')).toBe('button');
    expect(button.className).toBe('button last work-packages-settings-button toolbar-icon');
    expect(button.getAttribute('title')).toBe(translationOf(MORE_ACTIONS_KEY));
    expect(button.getAttribute('aria-haspopup')).toBe('true');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.querySelector('.button--icon.icon-show-more')?.getAttribute('aria-hidden')).toBe('true');
    expect(menu()).toBeNull();
  });

  it('opens the dropdown under the id the page object and the sharing spec select, and closes it again', () => {
    mountMenu();

    const dropdown = openMenu();

    expect(dropdown.className).toContain('dropdown');
    expect(dropdown.querySelector('ul.dropdown-menu')?.getAttribute('role')).toBe('menu');
    // `.dropdown` is hidden until the context-menu service positions it, so a rendered menu states its
    // own visibility rather than inheriting the stylesheet's initial `hidden`.
    expect(dropdown.style.visibility).toBe('visible');
    expect(trigger().getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(trigger());

    expect(menu()).toBeNull();
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
  });

  // The planner's menu: it offers sharing nowhere, so the four entries below are all it ever has.
  it('offers Save, Save as, Rename view and Delete, and no sharing entry, each entered as a pressable menu item', () => {
    mountMenu({ query: SAVED_QUERY, showCalendarSharing: false });
    openMenu();

    const items = screen.getAllByRole<HTMLButtonElement>('menuitem');

    expect(items.map((item) => item.textContent)).toEqual([
      translationOf(SAVE_KEY),
      translationOf(SAVE_AS_KEY),
      translationOf(RENAME_KEY),
      translationOf(DELETE_KEY),
    ]);

    items.forEach((item) => {
      // The replaced context menu's shape for an action with no address (`op-context-menu.html`), and the
      // element the sharing spec presses: `click_button "Subscribe to calendar"`.
      expect(item.tagName).toBe('BUTTON');
      expect(item.getAttribute('type')).toBe('button');
      expect(item.classList.contains('menu-item')).toBe(true);
      expect(item.classList.contains('inactive')).toBe(false);
      expect(item.hasAttribute('disabled')).toBe(false);
      expect(item.getAttribute('aria-disabled')).toBe('false');
      expect(item.querySelector('.icon-action-menu')?.getAttribute('aria-hidden')).toBe('true');
    });
  });

  // The shape the settings-menu page object reads: `choose` finds the entry by `.menu-item` inside the
  // dropdown it scopes to, and the sharing spec presses the entry as a button (`settings_menu.rb`).
  it('renders one button per entry inside the dropdown the page object scopes to', () => {
    mountMenu({ query: SAVED_QUERY, showCalendarSharing: true });
    const dropdown = openMenu();

    const buttons = [...dropdown.querySelectorAll<HTMLButtonElement>(`#${MENU_ID} button`)];

    expect(buttons).toHaveLength(5);
    expect(buttons.map((button) => button.getAttribute('role'))).toEqual(Array(5).fill('menuitem'));
    expect(buttons.every((button) => button.classList.contains('menu-item'))).toBe(true);
    expect(buttons.map((button) => (button.textContent ?? '').trim())).toEqual([
      translationOf(SAVE_KEY),
      translationOf(SAVE_AS_KEY),
      translationOf(RENAME_KEY),
      translationOf(DELETE_KEY),
      translationOf(SHARE_KEY),
    ]);
    // Every entry acts inside the page it is rendered on, so none of them is a submit button.
    expect(buttons.every((button) => button.getAttribute('type') === 'button')).toBe(true);
  });

  it('adds the calendar sharing entry last, and only when the view offers sharing', () => {
    mountMenu({ query: SAVED_QUERY, showCalendarSharing: true });
    openMenu();

    expect(screen.getAllByRole<HTMLButtonElement>('menuitem').map((item) => item.textContent)).toEqual([
      translationOf(SAVE_KEY),
      translationOf(SAVE_AS_KEY),
      translationOf(RENAME_KEY),
      translationOf(DELETE_KEY),
      translationOf(SHARE_KEY),
    ]);
  });

  // Save is the entry that writes the query, and only the document states whether the server will accept that
  // write: a page holding no document at all and a page holding a query it has not stored yet, whose document
  // publishes the write, have both withheld nothing — so Save stays usable and asks for the name its write needs.
  it.each<{ situation:string; query?:HalResourceShape }>([
    { situation: 'the page holds no query document at all' },
    { situation: 'the query has not been saved yet and its document publishes the write', query: UNSAVED_QUERY },
  ])('keeps Save and Save as active when $situation, and Save asks for a name', ({ query }) => {
    mountMenu({ query });
    openMenu();

    const saveEntry = entry(translationOf(SAVE_KEY));
    const saveAsEntry = entry(translationOf(SAVE_AS_KEY));

    expect(saveEntry.classList.contains('menu-item')).toBe(true);
    expect(saveEntry.classList.contains('inactive')).toBe(false);
    expect(saveEntry.getAttribute('aria-disabled')).toBe('false');
    expect(saveAsEntry.classList.contains('inactive')).toBe(false);
    expect(saveAsEntry.getAttribute('aria-disabled')).toBe('false');

    fireEvent.click(saveEntry);

    expect(menu()).toBeNull();
    expect(requireElement(document.body, '[role="dialog"]')).not.toBeNull();
    expect(document.getElementById(SAVE_NAME_FIELD)).not.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // The reader's document, as the API answers it to a Reader on a public view: the form action every caller gets
  // is there, the write only a permitted caller gets is not. Each entry that exists to write the query is closed,
  // and pressing it reaches neither the action nor the API — the two presses a button answers included.
  it.each<{ entryName:string; key:string }>([
    { entryName: 'Save', key: SAVE_KEY },
    { entryName: 'Save as', key: SAVE_AS_KEY },
    { entryName: 'Rename view', key: RENAME_KEY },
  ])(
    'renders $entryName inactive for a query document that withholds the write, and pressing it by click and by Enter does nothing',
    ({ key }) => {
      const titleField = document.createElement('input');
      titleField.name = TITLE_FIELD_NAME;
      document.body.append(titleField);

      const listener = vi.fn();
      titleField.addEventListener(TRIGGER_EDITING_EVENT, listener);

      mountMenu({ query: READ_ONLY_QUERY, showCalendarSharing: true });
      openMenu();

      const closedEntry = entry(translationOf(key));

      expect(closedEntry.classList.contains('menu-item')).toBe(true);
      expect(closedEntry.classList.contains('inactive')).toBe(true);
      expect(closedEntry.getAttribute('aria-disabled')).toBe('true');
      // Not the native attribute: the recorded spec presses the entry, which a disabled button would refuse.
      expect(closedEntry.hasAttribute('disabled')).toBe(false);

      fireEvent.click(closedEntry);
      fireEvent.keyDown(closedEntry, { key: 'Enter' });

      expect(fetchMock).not.toHaveBeenCalled();
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(listener).not.toHaveBeenCalled();
      // A closed entry leaves the menu where it is, as the sharing spec asserts inside its own `within` block.
      expect(menu()).not.toBeNull();
    },
  );

  it('saves a stored query through its form and its write, then reports the update and hands the result on', async () => {
    const onQuerySaved = vi.fn();
    // Whatever the page already holds must not grow: a save writes to the API and to nothing else.
    const localStorageBefore = window.localStorage.length;
    const sessionStorageBefore = window.sessionStorage.length;
    const cookieBefore = document.cookie;

    mountMenu({ query: SAVED_QUERY, onQuerySaved });
    openMenu();
    fireEvent.click(entry(translationOf(SAVE_KEY)));

    await screen.findByText(translationOf(UPDATE_NOTICE_KEY));

    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [formUrl, formInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(formUrl).toBe(QUERY_FORM_URL);
    expect(formInit.method).toBe('POST');

    const [writeUrl, writeInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(writeUrl).toBe(QUERY_WRITE_URL);
    expect(writeInit.method).toBe('PATCH');
    expect(JSON.parse(writeInit.body as string)).toEqual({ name: 'My calendar', public: false });

    expect(onQuerySaved).toHaveBeenCalledTimes(1);
    expect(onQuerySaved).toHaveBeenCalledWith({ id: '7', name: 'My calendar' });
    expect(window.localStorage.length).toBe(localStorageBefore);
    expect(window.sessionStorage.length).toBe(sessionStorageBefore);
    expect(document.cookie).toBe(cookieBefore);
  });

  it('always asks for a name on Save as, even for a query that is already stored', () => {
    mountMenu({ query: SAVED_QUERY });
    openMenu();

    fireEvent.click(entry(translationOf(SAVE_AS_KEY)));

    expect(requireElement(document.body, '[role="dialog"]')).not.toBeNull();
    expect(document.getElementById(SAVE_NAME_FIELD)).not.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('opens the title for editing by dispatching the title event on the field it names, and closes the menu', () => {
    const titleField = document.createElement('input');
    titleField.name = TITLE_FIELD_NAME;
    document.body.append(titleField);

    const listener = vi.fn();
    titleField.addEventListener(TRIGGER_EDITING_EVENT, listener);

    mountMenu({ query: SAVED_QUERY });
    openMenu();
    fireEvent.click(entry(translationOf(RENAME_KEY)));

    expect(listener).toHaveBeenCalledTimes(1);
    // Bubbling, because the title component listens on the container around the field rather than on it.
    expect((listener.mock.calls[0][0] as CustomEvent).bubbles).toBe(true);
    expect(menu()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // The replaced menu closed "Rename view" for a query the page has not stored: there is nothing to write a
  // new name to, so the entry could only open a title that cannot be saved.
  it.each<{ situation:string; query:HalResourceShape }>([
    { situation: 'the query carries no identifier', query: UNSAVED_QUERY },
    { situation: 'the query carries the placeholder identifier of an uncreated document', query: { id: 'new', name: 'Untitled' } as HalResourceShape },
  ])('renders Rename view inactive when $situation, and pressing it opens the title for nobody', ({ query }) => {
    const titleField = document.createElement('input');
    titleField.name = TITLE_FIELD_NAME;
    document.body.append(titleField);

    const listener = vi.fn();
    titleField.addEventListener(TRIGGER_EDITING_EVENT, listener);

    mountMenu({ query });
    openMenu();

    const renameEntry = entry(translationOf(RENAME_KEY));

    expect(renameEntry.classList.contains('menu-item')).toBe(true);
    expect(renameEntry.classList.contains('inactive')).toBe(true);
    expect(renameEntry.getAttribute('aria-disabled')).toBe('true');
    // Not the native attribute: the recorded spec clicks the entry, which a disabled control would refuse.
    expect(renameEntry.hasAttribute('disabled')).toBe(false);

    fireEvent.click(renameEntry);

    expect(listener).not.toHaveBeenCalled();
    expect(menu()).not.toBeNull();
  });

  it('offers Rename view on a query the API already stores', () => {
    mountMenu({ query: SAVED_QUERY });
    openMenu();

    const renameEntry = entry(translationOf(RENAME_KEY));

    expect(renameEntry.classList.contains('menu-item')).toBe(true);
    expect(renameEntry.classList.contains('inactive')).toBe(false);
    expect(renameEntry.getAttribute('aria-disabled')).toBe('false');
  });

  it('deletes the stored query once the confirmation is accepted, then reports the deletion', async () => {
    stubDeleteRequest();
    const onQueryDeleted = vi.fn();

    mountMenu({ query: SAVED_QUERY, onQueryDeleted });
    openMenu();
    fireEvent.click(entry(translationOf(DELETE_KEY)));

    await screen.findByText(translationOf(DELETED_NOTICE_KEY));

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(QUERY_WRITE_URL);
    expect(init.method).toBe('DELETE');
    expect(onQueryDeleted).toHaveBeenCalledTimes(1);
  });

  it('deletes nothing when the confirmation is declined', () => {
    stubDeleteRequest();
    confirmSpy.mockReturnValue(false);
    const onQueryDeleted = vi.fn();

    mountMenu({ query: SAVED_QUERY, onQueryDeleted });
    openMenu();
    fireEvent.click(entry(translationOf(DELETE_KEY)));

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onQueryDeleted).not.toHaveBeenCalled();
    expect(menu()).toBeNull();
  });

  it('offers delete for a query the API publishes the action for, when the caller passes no permission', async () => {
    stubDeleteRequest();
    const onQueryDeleted = vi.fn();

    // The planner's page hands the menu no permission of its own, and the replaced menu's entry was decided
    // by the permission test the server answers in the document rather than by the page.
    mountMenu({ query: DELETABLE_QUERY, canDeleteQuery: false, onQueryDeleted });
    openMenu();

    const deleteEntry = entry(translationOf(DELETE_KEY));

    expect(deleteEntry.classList.contains('inactive')).toBe(false);
    expect(deleteEntry.getAttribute('aria-disabled')).toBe('false');

    fireEvent.click(deleteEntry);

    await screen.findByText(translationOf(DELETED_NOTICE_KEY));

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(onQueryDeleted).toHaveBeenCalledTimes(1);
  });

  it('keeps the view in place and reports the API message when the delete is refused', async () => {
    stubDeleteRequest(403);
    const onQueryDeleted = vi.fn();

    mountMenu({ query: SAVED_QUERY, onQueryDeleted });
    openMenu();
    fireEvent.click(entry(translationOf(DELETE_KEY)));

    const message = await screen.findByText('Denied.');

    expect(message.closest('.op-toast')?.classList.contains('-error')).toBe(true);
    expect(onQueryDeleted).not.toHaveBeenCalled();
  });

  it('renders the delete entry inactive when the caller withholds the permission, and pressing it does nothing', () => {
    stubDeleteRequest();
    const onQueryDeleted = vi.fn();

    mountMenu({ query: SAVED_QUERY, canDeleteQuery: false, onQueryDeleted });
    openMenu();

    const deleteEntry = entry(translationOf(DELETE_KEY));

    expect(deleteEntry.classList.contains('menu-item')).toBe(true);
    expect(deleteEntry.classList.contains('inactive')).toBe(true);
    expect(deleteEntry.getAttribute('aria-disabled')).toBe('true');
    // Not the native attribute: the recorded spec clicks the entry, which a disabled button would refuse.
    expect(deleteEntry.hasAttribute('disabled')).toBe(false);

    fireEvent.click(deleteEntry);

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onQueryDeleted).not.toHaveBeenCalled();
    // The menu stays open, which is what the sharing spec asserts inside its own `within` block.
    expect(menu()).not.toBeNull();
  });

  it('opens the sharing dialog from the sharing entry when the user may share the calendar', () => {
    mountMenu({ query: SAVED_QUERY, showCalendarSharing: true, canShareCalendar: true });
    openMenu();

    fireEvent.click(entry(translationOf(SHARE_KEY)));

    expect(requireElement(document.body, '[role="dialog"]')).not.toBeNull();
    expect(screen.getByText(translationOf(SHARING_TITLE_KEY))).toBeDefined();
    expect(menu()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('renders the sharing entry inactive when the user may not share, and pressing it opens no dialog and asks for nothing', () => {
    mountMenu({ query: SAVED_QUERY, showCalendarSharing: true, canShareCalendar: false });
    openMenu();

    const shareEntry = entry(translationOf(SHARE_KEY));

    expect(shareEntry.classList.contains('menu-item')).toBe(true);
    expect(shareEntry.classList.contains('inactive')).toBe(true);
    expect(shareEntry.hasAttribute('disabled')).toBe(false);

    fireEvent.click(shareEntry);

    // Nothing is opened and nothing is asked of the API: a disabled entry reports the closed action.
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(menu()).not.toBeNull();
  });

  // The calendar's unsaved page holds no query document at all, so its caller passes no decision on sharing; the
  // recorded sharing spec opens the menu there and expects the entry to be closed (calendar_sharing_spec.rb:139).
  it.each<{ situation:string; query?:HalResourceShape }>([
    { situation: 'the query publishes no sharing action', query: SAVED_QUERY },
    { situation: 'the page holds no query at all' },
  ])(
    'renders the sharing entry inactive when $situation and the caller decided nothing, and pressing it opens no dialog',
    ({ query }) => {
      mountMenu({ query, showCalendarSharing: true });
      openMenu();

      const shareEntry = entry(translationOf(SHARE_KEY));

      expect(shareEntry.classList.contains('menu-item')).toBe(true);
      expect(shareEntry.classList.contains('inactive')).toBe(true);
      expect(shareEntry.getAttribute('aria-disabled')).toBe('true');
      // Not the native attribute: the recorded spec clicks the entry, which a disabled button would refuse.
      expect(shareEntry.hasAttribute('disabled')).toBe(false);

      fireEvent.click(shareEntry);

      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(menu()).not.toBeNull();
    },
  );

  it('offers the sharing entry the query publishes as an active entry when the caller decides nothing', () => {
    mountMenu({ query: SHAREABLE_QUERY, showCalendarSharing: true });
    openMenu();

    const shareEntry = entry(translationOf(SHARE_KEY));

    expect(shareEntry.classList.contains('menu-item')).toBe(true);
    expect(shareEntry.classList.contains('inactive')).toBe(false);
    expect(shareEntry.getAttribute('aria-disabled')).toBe('false');

    fireEvent.click(shareEntry);

    // The relation the server published is what lets the dialog open, and opening it writes nothing.
    expect(requireElement(document.body, '[role="dialog"]')).not.toBeNull();
    expect(screen.getByText(translationOf(SHARING_TITLE_KEY))).toBeDefined();
    expect(menu()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('closes the menu on a press outside it and keeps it open for a press inside it', () => {
    mountMenu();
    openMenu();

    fireEvent.mouseDown(entry(translationOf(SAVE_AS_KEY)));
    expect(menu()).not.toBeNull();

    fireEvent.mouseDown(document.body);
    expect(menu()).toBeNull();
  });

  // The menu declares `role="menu"`, so it owes the keyboard that role promises: focus enters it when it
  // opens, the arrows walk it with wraparound, Home and End jump to its ends, and Tab leaves it.
  it('moves focus onto the first entry when the menu opens, and keeps one entry in the tab order', () => {
    const focused = recordFocus();

    mountMenu({ query: SAVED_QUERY });
    openMenu();

    const items = screen.getAllByRole<HTMLButtonElement>('menuitem');

    expect(focused).toHaveLength(1);
    expect(focused[0]).toBe(items[0]);
    expect(tabStop(items)).toBe(0);
  });

  it('walks the entries with the arrow keys and wraps at either end', () => {
    const focused = recordFocus();

    mountMenu({ query: SAVED_QUERY, showCalendarSharing: true });
    openMenu();

    const items = screen.getAllByRole<HTMLButtonElement>('menuitem');
    const last = items.length - 1;

    // Up from the first entry wraps to the last, and down from the last wraps back to the first.
    fireEvent.keyDown(items[0], { key: 'ArrowUp' });
    expect(focused.at(-1)).toBe(items[last]);
    expect(tabStop(items)).toBe(last);

    fireEvent.keyDown(items[last], { key: 'ArrowDown' });
    expect(focused.at(-1)).toBe(items[0]);
    expect(tabStop(items)).toBe(0);

    fireEvent.keyDown(items[0], { key: 'ArrowDown' });
    expect(focused.at(-1)).toBe(items[1]);
    expect(tabStop(items)).toBe(1);
  });

  it('jumps to the first and last entry with Home and End', () => {
    const focused = recordFocus();

    mountMenu({ query: SAVED_QUERY, showCalendarSharing: true });
    openMenu();

    const items = screen.getAllByRole<HTMLButtonElement>('menuitem');
    const last = items.length - 1;

    fireEvent.keyDown(items[0], { key: 'End' });
    expect(focused.at(-1)).toBe(items[last]);
    expect(tabStop(items)).toBe(last);

    fireEvent.keyDown(items[last], { key: 'Home' });
    expect(focused.at(-1)).toBe(items[0]);
    expect(tabStop(items)).toBe(0);
  });

  it('closes the menu on Tab and leaves focus to move on to the page', () => {
    const focused = recordFocus();

    mountMenu({ query: SAVED_QUERY });
    openMenu();

    fireEvent.keyDown(entry(translationOf(SAVE_KEY)), { key: 'Tab' });

    expect(menu()).toBeNull();
    // Escape hands focus back to the trigger; Tab does not, because the tab order continues on the page.
    expect(focused).not.toContain(trigger());
  });

  it.each(['Enter', ' '])('presses the focused entry with the %s key', (key) => {
    mountMenu({ query: SAVED_QUERY });
    openMenu();

    fireEvent.keyDown(entry(translationOf(SAVE_AS_KEY)), { key });

    expect(requireElement(document.body, '[role="dialog"]')).not.toBeNull();
    expect(menu()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reaches an inactive entry with the keyboard, and pressing it runs nothing', () => {
    stubDeleteRequest();
    const onQueryDeleted = vi.fn();

    mountMenu({ query: SAVED_QUERY, canDeleteQuery: false, onQueryDeleted });
    openMenu();

    const items = screen.getAllByRole<HTMLButtonElement>('menuitem');

    // A closed entry is announced as disabled rather than skipped, so the keyboard may land on it.
    fireEvent.keyDown(items[0], { key: 'End' });
    expect(tabStop(items)).toBe(items.length - 1);

    fireEvent.keyDown(items[items.length - 1], { key: 'Enter' });

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onQueryDeleted).not.toHaveBeenCalled();
    expect(menu()).not.toBeNull();
  });

  it('closes the menu on Escape and hands focus back to the trigger', () => {
    // Focus is observed through the `focus()` call the trigger receives, the technique every spec in this
    // boundary records focus with: the page these specs run in is not focused, so `document.activeElement`
    // reads `body` even after `focus()` was called.
    const focused = recordFocus();

    mountMenu();
    openMenu();

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(menu()).toBeNull();
    expect(focused.at(-1)).toBe(trigger());
  });
});

