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

// The "Save as" dialog as the settings-menu page object drives it — `fill_in "save-query-name"`,
// `click_button "Save"`, the toast dismissed, the dialog gone — together with the `saveQuery`
// helper the settings menu and the toolbar's save button call.
//
// What is pinned here, beyond the markup:
//  - the two requests a save is: the query form, asked with the view's own settings as query
//    parameters, then the write the form publishes as its `create_new` or `commit` action;
//  - the closed endpoint set: the fetch stub answers those two addresses and reports any other,
//    so a save that reached further would fail this spec rather than pass quietly;
//  - the refusal path: the API's message is reported once, as the single error toast the replaced
//    dialog raised, and appears nowhere else on the page; the dialog stays open with the typed name,
//    and nothing closes or navigates;
//  - the negative storage claim: neither the CSRF token nor the typed name reaches web storage or
//    a cookie.
//
// Every assertion names a translation key or a fixture the stub answers with, never a sentence a
// locale supplies, so a translation change cannot fail this spec while a dropped key still does.

import {
  cleanup, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { createElement, useState } from 'react';
import type { ReactElement } from 'react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { Mock } from 'vitest';
import { page } from 'vitest/browser';
import type { I18n } from 'i18n-js';
import { SaveQueryModal, saveQuery } from './SaveQueryModal';
import type { SaveQueryModalProps } from './SaveQueryModal';
import { ToastProvider } from '../components/Toast';
import { QueryProvider } from '../state/QueryProvider';
import { HalApiError } from '../api/errors';

// Every value below is synthetic: a spec never carries a real token, and the csrf value only has
// to be a string the page's meta tag can hold.
const CSRF_TOKEN = 'test-csrf-token';
const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';
const HAL_ACCEPT = 'application/hal+json';

/** The headers every request of the save has to carry. */
const HAL_HEADERS = {
  Accept: HAL_ACCEPT,
  'X-CSRF-Token': CSRF_TOKEN,
  'Content-Type': 'application/json',
};

/** The form of the saved query, which its `update` link publishes. */
const FORM_URL = '/api/v3/queries/7/form';
/** The form's `create_new` action: where a new query is written. */
const CREATE_URL = '/api/v3/queries';
/** The form's `commit` action, and the query's own `updateImmediately` action. */
const UPDATE_URL = '/api/v3/queries/7';
/** The address a save falls back to when the caller holds no query at all. */
const NEW_QUERY_FORM_URL = '/api/v3/queries/form';
/** The project the query belongs to, which the form request has to name. */
const PROJECT_HREF = '/api/v3/projects/1';

const QUERY_NAME = 'My sprint';
const SAVED_QUERY_NAME = 'Calendar';
/** The wordings the API refuses with: fixtures of the stub, not translations. */
const API_REFUSAL = 'Name has already been taken';
const NAME_BLANK = 'Name is blank';

/** The id the dialog names itself by, which the modal's page object relies on. */
const MODAL_TITLE_ID = 'spotModalTitle';
/** The name field, which the settings-menu page object fills in by that name. */
const NAME_INPUT_ID = 'save-query-name';
/**
 * The settings trigger the dialog hands focus back to, which the page renders in its toolbar. The
 * replaced dialog named the same element in its `afterFocusOn`.
 */
const SETTINGS_TRIGGER_ID = 'work-packages-settings-button';

/**
 * The keys the dialog asks the global translator for. The spec asserts these instead of the
 * strings behind them, so a locale change cannot make it fail while a renamed key still does.
 */
const TITLE_KEY = 'js.label_save_as';
const NAME_LABEL_KEY = 'js.modals.label_name';
const CANCEL_KEY = 'js.button_cancel';
const SAVE_KEY = 'js.modals.button_save';
const SAVED_KEY = 'js.notice_successful_create';
const FAILURE_KEY = 'js.hal.error.general';

/**
 * The query document type, taken from the component's own props rather than imported a second
 * time: the spec fixtures have to be exactly what the dialog is handed.
 */
type QueryDocument = NonNullable<SaveQueryModalProps['query']>;

/**
 * A HAL body as the API sends it. The component reads only `_links` and `_embedded`, so a fixture
 * wider than the narrowed shape is cast once here instead of being narrowed by hand.
 */
function halDocument(body:unknown):QueryDocument {
  return body as QueryDocument;
}

/**
 * The payload the form projects from the view's settings. The write sends it back with the name
 * and the visibility written over it, so everything else here has to survive the save untouched.
 */
const PAYLOAD = {
  name: SAVED_QUERY_NAME,
  public: false,
  filters: [{ name: 'status', operator: '=', values: ['1'] }],
  sums: false,
  showHierarchies: false,
  timelineVisible: false,
  _links: {
    columns: [{ href: '/api/v3/queries/columns/id', title: 'ID' }],
    sortBy: [],
    groupBy: null,
  },
};

/** The saved query the calendar's page holds: its form, its own write action and its project. */
const SAVED_QUERY = halDocument({
  id: 7,
  name: SAVED_QUERY_NAME,
  public: false,
  _links: {
    update: { href: FORM_URL, method: 'post' },
    updateImmediately: { href: UPDATE_URL, method: 'patch' },
    project: { href: PROJECT_HREF, title: 'Demo project' },
  },
});

/** The form document, with the two actions a save travels to. */
const FORM_DOCUMENT = {
  _type: 'Form',
  _links: {
    self: { href: FORM_URL, method: 'post' },
    validate: { href: FORM_URL, method: 'post' },
    commit: { href: UPDATE_URL, method: 'patch' },
    create_new: { href: CREATE_URL, method: 'post' },
  },
  _embedded: { payload: PAYLOAD, validationErrors: {} },
};

/** The document the API answers a creation with. */
const CREATED_QUERY = { _type: 'Query', id: 9, name: QUERY_NAME };
/** The document the API answers a write of the saved query with. */
const UPDATED_QUERY = { _type: 'Query', id: 7, name: SAVED_QUERY_NAME };

const tMock = vi.fn();

/** Echoes the key back instead of translating it, so an assertion can name a key and still tell keys apart. */
function translationOf(key:string):string {
  return `i18n:${key}`;
}

function stubI18n():void {
  // `window.I18n` is one page-global shared with every other spec file, so the stub is applied per
  // spec and `unstubAllGlobals` puts the real translator back.
  const stub:Partial<I18n> = { t: tMock, locale: 'en' };
  vi.stubGlobal('I18n', stub);
}

function requestedKeys():unknown[] {
  return tMock.mock.calls.map(([key]) => key);
}

/** A HAL document, as API v3 answers a successful call. */
function jsonResponse(status:number, body:unknown):Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': HAL_ACCEPT },
  });
}

interface Deferred<T> {
  promise:Promise<T>;
  resolve:(value:T) => void;
}

/** A response that arrives only when the spec says so, which is what an in-flight request is. */
function deferred<T>():Deferred<T> {
  let resolveFn:(value:T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    resolveFn = resolve;
  });

  return { promise, resolve: resolveFn };
}

/** One request the save may issue, and the answer the stub gives it. */
interface Route {
  /** The method the request has to declare to match this route. */
  method:string;
  /** The address without its query string, so a form request carrying the settings still matches. */
  path:string;
  respond:() => Promise<Response>;
}

/** The address a request travels to, without the query string the form request may carry. */
function pathOf(url:string):string {
  return url.split('?')[0];
}

let fetchMock:Mock;

/**
 * Answers the routes the save may reach, and reports any other address as a defect rather than
 * letting it pass quietly: the save's endpoint set is closed.
 */
function stubFetch(routes:Route[]):void {
  fetchMock = vi.fn((input:string, init:RequestInit = {}) => {
    const method = (init.method ?? 'GET').toUpperCase();
    const path = pathOf(input);
    const route = routes.find((candidate) => candidate.method === method && candidate.path === path);

    if (route === undefined) {
      return Promise.reject(new Error(`the save requested ${method} ${input}, which no route answers`));
    }

    return route.respond();
  });
  vi.stubGlobal('fetch', fetchMock);
}

interface IssuedRequest {
  url:string;
  init:RequestInit;
}

/**
 * The request the save issued at `index`, so header, method and body assertions read it rather
 * than the modules' internals, which stay private.
 */
function requestAt(index:number):IssuedRequest {
  const call = fetchMock.mock.calls[index] as [string, RequestInit | undefined] | undefined;

  if (call === undefined) {
    throw new Error(`the save issued no request at index ${index}`);
  }

  return { url: call[0], init: call[1] ?? {} };
}

function headersAt(index:number):Record<string, string> {
  return requestAt(index).init.headers as Record<string, string>;
}

/** The JSON document a request carried, so a case asserts the body rather than its serialisation. */
function bodyAt(index:number):unknown {
  const { body } = requestAt(index).init;

  if (typeof body !== 'string') {
    throw new Error(`the request at index ${index} carried no JSON body`);
  }

  return JSON.parse(body) as unknown;
}

/** Every address the save issued, in order and without query strings. */
function requestPaths():string[] {
  return fetchMock.mock.calls.map((call) => pathOf((call as [string])[0]));
}

/** The error a save rejected with, so a case can assert on the instance itself. */
async function rejectionOf(request:Promise<unknown>):Promise<Error> {
  try {
    await request;
  } catch (error) {
    return error as Error;
  }

  throw new Error('the save was expected to be rejected');
}

interface MountOptions {
  /** Whether the dialog is told to be open; `false` is the page that has not opened it. */
  open?:boolean;
  query?:QueryDocument;
  queryProps?:SaveQueryModalProps['queryProps'];
}

interface MountedModal {
  /**
   * The render container, which is what the closed state is asserted on: the open dialog is portalled
   * into the page-wide overlay in `document.body`, so its own nodes are queried from there.
   */
  container:HTMLElement;
  onClose:Mock;
  onSaved:Mock;
}

interface ModalHostProps {
  initialOpen:boolean;
  query:QueryDocument | undefined;
  queryProps:SaveQueryModalProps['queryProps'];
  onClose:() => void;
  onSaved:(query:QueryDocument) => void;
}

/**
 * Holds the `open` flag the real chrome holds, so a close is observable: the dialog reports it and
 * its owner takes it down, exactly as the settings menu does on the page.
 */
function ModalHost({
  initialOpen, query, queryProps, onClose, onSaved,
}:ModalHostProps):ReactElement {
  const [open, setOpen] = useState(initialOpen);

  return createElement(SaveQueryModal, {
    open,
    query,
    queryProps,
    onClose: () => {
      onClose();
      setOpen(false);
    },
    onSaved,
  });
}

/** Mounts the dialog the way a planning view does: inside one query client and one toast host. */
function mountModal({ open = true, query = SAVED_QUERY, queryProps }:MountOptions = {}):MountedModal {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  const { container } = render(createElement(
    QueryProvider,
    null,
    createElement(
      ToastProvider,
      null,
      createElement(ModalHost, {
        initialOpen: open, query, queryProps, onClose, onSaved,
      }),
    ),
  ));

  return { container, onClose, onSaved };
}

/** The dialog as the browser exposes it to a reader: the form the component renders. */
function dialog():HTMLElement {
  return screen.getByRole('dialog');
}

/** The name field, reached the way the page object fills it in: through its label. */
function nameInput():HTMLInputElement {
  return screen.getByLabelText<HTMLInputElement>(translationOf(NAME_LABEL_KEY));
}

function saveButton():HTMLButtonElement {
  return screen.getByRole<HTMLButtonElement>('button', { name: translationOf(SAVE_KEY) });
}

function cancelButton():HTMLButtonElement {
  return screen.getByRole<HTMLButtonElement>('button', { name: translationOf(CANCEL_KEY) });
}

function enterName(name:string):void {
  fireEvent.change(nameInput(), { target: { value: name } });
}

/** Submits the way the page object does: by pressing the button, not by dispatching an event. */
function submitDialog():void {
  fireEvent.click(saveButton());
}

/** The element `selector` names, or a failure naming what the dialog failed to render. */
function requireElement<T extends Element>(root:ParentNode, selector:string):T {
  const element = root.querySelector<T>(selector);

  if (element === null) {
    throw new Error(`the dialog rendered no ${selector}`);
  }

  return element;
}

/**
 * How many times `message` appears in the text the page renders. A count rather than a presence, so a
 * refusal that reached the reader twice — an inline error beside the toast — fails instead of passing.
 */
function timesRendered(message:string):number {
  return (document.body.textContent ?? '').split(message).length - 1;
}

/**
 * Records the elements the dialog focuses, in order.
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
 * Puts the settings trigger on the page, which is what a close hands focus back to when this spec's
 * toolbar — the component's owner — does not render one. The element is removed after every case.
 */
function appendSettingsTrigger():HTMLButtonElement {
  const trigger = document.createElement('button');

  trigger.type = 'button';
  trigger.id = SETTINGS_TRIGGER_ID;
  document.body.append(trigger);

  return trigger;
}

/** The two routes a creation travels to, answered the way the API answers them. */
function creationRoutes(form:unknown = FORM_DOCUMENT, created:unknown = CREATED_QUERY):Route[] {
  return [
    { method: 'POST', path: FORM_URL, respond: () => Promise.resolve(jsonResponse(200, form)) },
    { method: 'POST', path: CREATE_URL, respond: () => Promise.resolve(jsonResponse(200, created)) },
  ];
}

let csrfMeta:HTMLMetaElement;

beforeEach(async () => {
  // The dialog's stylesheet hides `spot-modal--cancel-button` below its full-screen breakpoint, and
  // the recorded page object opens this dialog on a desktop page: at the default spec viewport,
  // which is a phone, the cancel action never reaches the accessibility tree.
  await page.viewport(1280, 900);

  tMock.mockReset();
  tMock.mockImplementation((key:string) => translationOf(key));
  stubI18n();

  // Every spec file shares one browser page, so a meta tag or a stub that outlived its case would
  // sign the next case's request.
  document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());

  csrfMeta = document.createElement('meta');
  csrfMeta.name = 'csrf-token';
  csrfMeta.content = CSRF_TOKEN;
  document.head.append(csrfMeta);

  stubFetch(creationRoutes());
});

afterEach(() => {
  // The rendered tree, the page-globals, the spies and the meta tag all belong to a single case.
  cleanup();
  csrfMeta.remove();
  document.querySelectorAll(`#${SETTINGS_TRIGGER_ID}`).forEach((trigger) => trigger.remove());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('saveQuery', () => {
  it('creates a new query through the form and the action it publishes', async () => {
    const saved = await saveQuery({ query: SAVED_QUERY, name: QUERY_NAME });

    expect(saved).toEqual(CREATED_QUERY);
    expect(requestPaths()).toEqual([FORM_URL, CREATE_URL]);
    expect(requestAt(0).init.method).toBe('POST');
    // The form is asked for the name the dialog collected and the project the query belongs to.
    expect(bodyAt(0)).toEqual({ name: QUERY_NAME, _links: { project: { href: PROJECT_HREF } } });
    expect(requestAt(1).init.method).toBe('POST');
    // Everything the API projected from the view's settings travels back, the name written over it.
    expect(bodyAt(1)).toEqual({ ...PAYLOAD, name: QUERY_NAME, public: false });
    expect(headersAt(0)).toMatchObject(HAL_HEADERS);
    expect(headersAt(1)).toMatchObject(HAL_HEADERS);
  });

  it('writes a saved query through the commit action the form publishes', async () => {
    stubFetch([
      { method: 'POST', path: FORM_URL, respond: () => Promise.resolve(jsonResponse(200, FORM_DOCUMENT)) },
      { method: 'PATCH', path: UPDATE_URL, respond: () => Promise.resolve(jsonResponse(200, UPDATED_QUERY)) },
    ]);

    const saved = await saveQuery({ query: SAVED_QUERY, saveAs: false });

    expect(saved).toEqual(UPDATED_QUERY);
    expect(requestPaths()).toEqual([FORM_URL, UPDATE_URL]);
    // Nothing is typed for a plain save, so the form is projected onto the query's own name.
    expect(bodyAt(0)).toEqual({ name: SAVED_QUERY_NAME, _links: { project: { href: PROJECT_HREF } } });
    expect(requestAt(1).init.method).toBe('PATCH');
    // A write keeps the visibility the query already has rather than stating one nobody chose.
    expect(bodyAt(1)).toEqual({ ...PAYLOAD, public: false });
    expect(headersAt(1)).toMatchObject(HAL_HEADERS);
  });

  it('falls back to the update action of the query document when the form offers no commit', async () => {
    const formOfferingOnlyCreate = {
      ...FORM_DOCUMENT,
      _links: { create_new: { href: CREATE_URL, method: 'post' } },
    };

    stubFetch([
      { method: 'POST', path: FORM_URL, respond: () => Promise.resolve(jsonResponse(200, formOfferingOnlyCreate)) },
      { method: 'PATCH', path: UPDATE_URL, respond: () => Promise.resolve(jsonResponse(200, UPDATED_QUERY)) },
    ]);

    await saveQuery({ query: SAVED_QUERY, saveAs: false });

    // The form withholds the action, so the write goes to the one the document publishes itself.
    expect(requestPaths()).toEqual([FORM_URL, UPDATE_URL]);
    expect(requestAt(1).init.method).toBe('PATCH');
  });

  it('projects the view settings onto the form request', async () => {
    await saveQuery({
      query: SAVED_QUERY,
      name: QUERY_NAME,
      queryProps: { c: ['id', 'subject'], tv: false, g: '' },
    });

    const { url } = requestAt(0);

    expect(pathOf(url)).toBe(FORM_URL);

    // The settings travel as query parameters, because that is the half of the request the API
    // applies before projecting: without them the form would describe a default query.
    const params = new URL(url, window.location.href).searchParams;

    expect(params.getAll('columns[]')).toEqual(['id', 'subject']);
    expect(params.get('timelineVisible')).toBe('false');
    // An empty group-by is a setting the view holds, not an absent one.
    expect(params.get('groupBy')).toBe('');
  });

  it('asks for the default form when the caller holds no query at all', async () => {
    stubFetch([
      { method: 'POST', path: NEW_QUERY_FORM_URL, respond: () => Promise.resolve(jsonResponse(200, FORM_DOCUMENT)) },
      { method: 'POST', path: CREATE_URL, respond: () => Promise.resolve(jsonResponse(200, CREATED_QUERY)) },
    ]);

    await saveQuery({ name: QUERY_NAME });

    expect(requestPaths()).toEqual([NEW_QUERY_FORM_URL, CREATE_URL]);
    // Without a document there is no project link to name, so the body carries the name alone.
    expect(bodyAt(0)).toEqual({ name: QUERY_NAME });
  });

  const REFUSED_STATUSES = [409, 422, 500];

  it.each(REFUSED_STATUSES)('rejects with the status the API refused the write with (%i)', async (status) => {
    stubFetch([
      { method: 'POST', path: FORM_URL, respond: () => Promise.resolve(jsonResponse(200, FORM_DOCUMENT)) },
      { method: 'POST', path: CREATE_URL, respond: () => Promise.resolve(jsonResponse(status, { message: API_REFUSAL })) },
    ]);

    const error = await rejectionOf(saveQuery({ query: SAVED_QUERY, name: QUERY_NAME }));

    expect(error).toBeInstanceOf(HalApiError);
    expect((error as HalApiError).status).toBe(status);
    expect(error.message).toBe(API_REFUSAL);
  });

  it('refuses a form that reported validation errors instead of writing', async () => {
    const refusedForm = {
      ...FORM_DOCUMENT,
      _embedded: { payload: PAYLOAD, validationErrors: { name: { message: NAME_BLANK } } },
    };

    stubFetch([
      { method: 'POST', path: FORM_URL, respond: () => Promise.resolve(jsonResponse(200, refusedForm)) },
      { method: 'POST', path: CREATE_URL, respond: () => Promise.resolve(jsonResponse(200, CREATED_QUERY)) },
    ]);

    const error = await rejectionOf(saveQuery({ query: SAVED_QUERY, name: '' }));

    // The form answers `200` with the errors embedded, so the refusal is the message the user reads.
    expect(error).toBeInstanceOf(HalApiError);
    expect((error as HalApiError).status).toBe(422);
    expect(error.message).toBe(NAME_BLANK);
    expect((error as HalApiError).errors).toEqual([{ message: NAME_BLANK, attribute: 'name' }]);
    // The name was refused, so the write was never issued.
    expect(requestPaths()).toEqual([FORM_URL]);
  });
});

describe('SaveQueryModal', () => {
  it('renders nothing while the dialog is closed', () => {
    const { container } = mountModal({ open: false });

    expect(container.innerHTML).toBe('');
    expect(document.body.querySelector('.spot-modal-overlay')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('renders the dialog with the name field and its two actions', () => {
    mountModal();
    const form = dialog();

    // The dialog is teleported into the page-wide overlay, which is what gives it the backdrop, the
    // centring and the scroll containment, and what keeps it out of the toolbar item the stylesheet
    // hides below the tablet breakpoint.
    const overlay = form.parentElement;

    expect(overlay?.className).toBe('spot-modal-overlay spot-modal-overlay_active');
    expect(overlay?.parentElement).toBe(document.body);

    expect(form.tagName).toBe('FORM');
    expect(form).toHaveClass('spot-modal');
    expect(form.getAttribute('role')).toBe('dialog');
    expect(form.getAttribute('aria-modal')).toBe('true');
    expect(form.getAttribute('aria-labelledby')).toBe(MODAL_TITLE_ID);
    expect(form.getAttribute('aria-busy')).toBe('false');
    // The server owns the validation messages: without this the browser would answer an empty name
    // with a bubble of its own before the API's own message could be shown.
    expect(form.hasAttribute('novalidate')).toBe(true);

    const header = requireElement<HTMLElement>(document.body, `#${MODAL_TITLE_ID}`);

    expect(header.tagName).toBe('H1');
    expect(header).toHaveClass('spot-modal--header');
    expect(header).toHaveTextContent(translationOf(TITLE_KEY));

    const input = nameInput();

    expect(input.tagName).toBe('INPUT');
    expect(input.getAttribute('id')).toBe(NAME_INPUT_ID);
    // The page object fills the field in by this name, which is also the id the label points at.
    expect(input.getAttribute('name')).toBe(NAME_INPUT_ID);
    expect(input.getAttribute('type')).toBe('text');
    expect(input.value).toBe('');
    // The field carries no error wiring of its own: a refusal is the toaster's message, as it was in
    // the dialog this one replaces, and nothing is reported inline beside the field.
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(input.hasAttribute('aria-describedby')).toBe(false);

    const actionBar = requireElement<HTMLElement>(document.body, '.spot-action-bar');
    const cancel = cancelButton();
    const save = saveButton();

    expect(actionBar.contains(cancel)).toBe(true);
    expect(actionBar.contains(save)).toBe(true);
    expect(cancel.getAttribute('type')).toBe('button');
    expect(save.getAttribute('type')).toBe('submit');
    expect(save).toHaveClass('-primary');
    // No name is typed yet, and the replaced dialog disabled Save until one was: the field is empty in
    // the markup it renders, so the action starts closed.
    expect(save).toBeDisabled();
    expect(requestedKeys()).toEqual(expect.arrayContaining([TITLE_KEY, NAME_LABEL_KEY, CANCEL_KEY, SAVE_KEY]));
  });

  it('keeps Save closed until a name is typed, and issues nothing for a blank one', () => {
    const { onClose, onSaved } = mountModal();

    // A blank name is what the replaced dialog refused on its button (`isBusy || !queryName`), so the
    // press cannot become a form POST and a write.
    expect(saveButton()).toBeDisabled();

    fireEvent.click(saveButton());
    // Enter in the empty field is the same refusal: an implicit submission reaches the handler too.
    fireEvent.submit(dialog());

    expect(fetchMock).not.toHaveBeenCalled();
    expect(document.body.querySelector('.form--field-errors')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();

    enterName(QUERY_NAME);

    expect(saveButton()).toBeEnabled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('closes when the user cancels', () => {
    const { onClose } = mountModal();

    fireEvent.click(cancelButton());

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('moves focus onto the name field as it opens', () => {
    const focused = recordFocus();

    mountModal();

    // The replaced dialog focused the name field in `onOpen`, and a dialog the keyboard cannot tab out
    // of has to start inside itself.
    expect(focused[0]).toBe(nameInput());
    expect(dialog().contains(focused[0])).toBe(true);
  });

  it('wraps Tab around the dialog instead of letting it leave', () => {
    mountModal();

    // A typed name keeps both actions enabled, so the dialog's last control is its Save button.
    enterName(QUERY_NAME);

    const focused = recordFocus();
    const first = nameInput();
    const last = saveButton();
    // The runner's page holds no focus of its own, so the control Tab starts from is stated here
    // rather than read from `document.activeElement`.
    const activeElement = vi.spyOn(document, 'activeElement', 'get');

    activeElement.mockReturnValue(last);
    fireEvent.keyDown(last, { key: 'Tab' });
    activeElement.mockReturnValue(first);
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });

    // Save is the last control and the name field the first, so each direction returns to the other
    // end of the dialog.
    expect(focused).toEqual([first, last]);
  });

  it.each<{ situation:string; close:() => void }>([
    { situation: 'the user cancels', close: () => fireEvent.click(cancelButton()) },
    { situation: 'the user presses Escape', close: () => fireEvent.keyDown(dialog(), { key: 'Escape' }) },
  ])('hands focus back to the settings trigger when $situation', ({ close }) => {
    const trigger = appendSettingsTrigger();
    const focused = recordFocus();

    mountModal();
    close();

    // The trigger is what opened the dialog on the page, and the element the replaced dialog's
    // `afterFocusOn` handed focus back to on every close path.
    expect(focused[focused.length - 1]).toBe(trigger);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each<{ situation:string; detach:boolean }>([
    { situation: 'is still on the page', detach: false },
    { situation: 'has left the page', detach: true },
  ])('hands focus back to the element that opened it while it $situation', ({ detach }) => {
    const trigger = appendSettingsTrigger();
    const opener = document.createElement('button');
    const activeElement = vi.spyOn(document, 'activeElement', 'get');

    document.body.append(opener);
    activeElement.mockReturnValue(opener);

    const focused = recordFocus();

    mountModal();

    if (detach) {
      opener.remove();
    }

    activeElement.mockReturnValue(document.body);
    fireEvent.click(cancelButton());

    // The opener keeps the focus while it is on the page; once it is gone the settings trigger takes
    // it, which is the element the replaced dialog always named.
    expect(focused[focused.length - 1]).toBe(detach ? trigger : opener);

    opener.remove();
  });

  it('saves the typed name as a new query, hands it on and closes', async () => {
    const { onClose, onSaved } = mountModal();

    enterName(QUERY_NAME);
    submitDialog();

    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });

    // The form first, then the write the form's `create_new` action offers.
    expect(requestPaths()).toEqual([FORM_URL, CREATE_URL]);
    expect(requestAt(0).init.method).toBe('POST');
    expect(bodyAt(0)).toEqual({ name: QUERY_NAME, _links: { project: { href: PROJECT_HREF } } });
    expect(requestAt(1).init.method).toBe('POST');
    expect(bodyAt(1)).toEqual({ ...PAYLOAD, name: QUERY_NAME, public: false });
    expect(headersAt(0)).toMatchObject(HAL_HEADERS);
    expect(headersAt(1)).toMatchObject(HAL_HEADERS);

    // The caller learns about the new query before the dialog goes away.
    expect(onSaved).toHaveBeenCalledWith(CREATED_QUERY);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(requestedKeys()).toContain(SAVED_KEY);

    const toast = requireElement<HTMLElement>(document.body, '.op-toast.-success');

    expect(toast).toHaveTextContent(translationOf(SAVED_KEY));
  });

  it('keeps the dialog open with the API message when the write is refused', async () => {
    const pending = deferred<Response>();

    stubFetch([
      { method: 'POST', path: FORM_URL, respond: () => Promise.resolve(jsonResponse(200, FORM_DOCUMENT)) },
      { method: 'POST', path: CREATE_URL, respond: () => pending.promise },
    ]);

    const { onClose, onSaved } = mountModal();

    enterName(QUERY_NAME);
    submitDialog();

    // While the write is unanswered the dialog reports itself busy and offers no second save.
    await waitFor(() => { expect(saveButton()).toBeDisabled(); });

    expect(dialog().getAttribute('aria-busy')).toBe('true');

    const openDialog = dialog();

    pending.resolve(jsonResponse(422, { message: API_REFUSAL }));

    await waitFor(() => { expect(saveButton()).toBeEnabled(); });

    // The replaced Angular dialog reported a refused save once, through the toaster its
    // `halNotification.handleRawError` raised, and carried no field-error markup at all: one refusal
    // reaches the reader as one toast and as nothing anywhere else.
    const errorToasts = document.body.querySelectorAll('.op-toast.-error');

    expect(errorToasts).toHaveLength(1);
    expect(errorToasts[0]).toHaveTextContent(API_REFUSAL);
    expect(document.body.querySelector('.form--field-errors')).toBeNull();
    expect(document.body.querySelector('.form--validation-error')).toBeNull();
    expect(timesRendered(API_REFUSAL)).toBe(1);

    // The API's message is a text child of the toast, so a refusal shaped like markup stays literal.
    const reported = requireElement<HTMLElement>(errorToasts[0], '.op-toast--content p span');

    expect(reported.textContent).toBe(API_REFUSAL);
    expect(reported.childElementCount).toBe(0);

    // The same dialog is still mounted, no longer busy, and still holds what was typed so that the
    // name can be corrected.
    expect(screen.getByRole('dialog')).toBe(openDialog);
    expect(openDialog.getAttribute('aria-busy')).toBe('false');

    const input = nameInput();

    expect(input.value).toBe(QUERY_NAME);
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(input.hasAttribute('aria-describedby')).toBe(false);

    // Nothing closed, nothing navigated, and the refused write is the last request the dialog issued.
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(requestPaths()).toEqual([FORM_URL, CREATE_URL]);
    expect(requestedKeys()).toContain(FAILURE_KEY);
  });

  it('keeps the token and the name out of storage and cookies', async () => {
    // Spying on the prototype write paths covers every web storage instance without either being
    // named in this tree, and both cookie accessors cover the cookie jar the same way.
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const removeItemSpy = vi.spyOn(Storage.prototype, 'removeItem');
    const clearSpy = vi.spyOn(Storage.prototype, 'clear');
    const cookieReadSpy = vi.spyOn(Document.prototype, 'cookie', 'get');
    const cookieWriteSpy = vi.spyOn(Document.prototype, 'cookie', 'set');

    const localBefore = { ...window.localStorage };
    const sessionBefore = { ...window.sessionStorage };
    const { onClose } = mountModal();

    enterName(QUERY_NAME);
    submitDialog();

    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });

    // Without this the assertions below would hold for a dialog that never saved anything.
    expect(bodyAt(1)).toEqual({ ...PAYLOAD, name: QUERY_NAME, public: false });

    expect(setItemSpy).not.toHaveBeenCalled();
    expect(removeItemSpy).not.toHaveBeenCalled();
    expect(clearSpy).not.toHaveBeenCalled();
    expect(cookieWriteSpy).not.toHaveBeenCalled();
    expect(cookieReadSpy).not.toHaveBeenCalled();

    // The token is read from the meta tag per request and the name lives in the dialog's own state,
    // so neither outlives the save that used it.
    expect({ ...window.localStorage }).toEqual(localBefore);
    expect({ ...window.sessionStorage }).toEqual(sessionBefore);

    const stored = JSON.stringify({
      local: { ...window.localStorage },
      session: { ...window.sessionStorage },
    });

    expect(stored).not.toContain(CSRF_TOKEN);
    expect(stored).not.toContain(QUERY_NAME);
    expect(document.cookie).not.toContain(CSRF_TOKEN);
    expect(document.cookie).not.toContain(QUERY_NAME);
  });
});

