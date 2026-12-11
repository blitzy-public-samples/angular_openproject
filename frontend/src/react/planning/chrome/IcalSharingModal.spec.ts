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

// The calendar's "Subscribe to calendar" dialog as the Rails feature spec drives it: the markup its
// page object selects, the single write it performs against the query's `icalUrl` action, the address
// it copies, the address a copy the browser refused leaves inside the dialog, the API's own refusals
// kept in the field, and the promise that neither the subscription address nor the token name reaches
// storage or a cookie.
//
// Every assertion names a translation key or a fixture the stub answers with, never a sentence a
// locale supplies, so a translation change cannot fail this spec while a dropped key still does.

import {
  cleanup, fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import { createElement, useState } from 'react';
import type { ReactElement } from 'react';
import { page } from 'vitest/browser';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { Mock } from 'vitest';
import type { I18n } from 'i18n-js';
import { IcalSharingModal } from './IcalSharingModal';
import { ToastProvider } from '../components/Toast';
import type { HalResourceShape } from '../api/hal';

// Every value below is synthetic: a spec never carries a real token, and the csrf value only has to
// be a string the page's meta tag can hold.
const CSRF_TOKEN = 'test-csrf-token';
const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';
const HAL_ACCEPT = 'application/hal+json';

/** The action the saved query publishes for minting a sharing token. */
const ICAL_URL = '/api/v3/queries/7/ical_url';
/** The address the API answers that action with. */
const SHARING_ADDRESS = '/projects/1/calendars/7/ical?ical_token=synthetic-token';
const TOKEN_NAME = 'A subscription for my calendar';

/** The id the dialog names itself by, which the feature spec's page object also relies on. */
const MODAL_TITLE_ID = 'spotModalTitle';
/**
 * The settings trigger the dialog hands focus back to, which the page renders in its toolbar: the
 * element the replaced dialog's `afterFocusOn` named.
 */
const SETTINGS_TRIGGER_ID = 'work-packages-settings-button';

/**
 * The keys the dialog asks the global translator for. The spec asserts these instead of the strings
 * behind them, so a locale change cannot make it fail while a renamed or dropped key still does.
 */
const TITLE_KEY = 'js.ical_sharing_modal.title';
const WARNING_KEY = 'js.ical_sharing_modal.warning';
const TOKEN_NAME_LABEL_KEY = 'js.ical_sharing_modal.token_name_label';
const TOKEN_NAME_PLACEHOLDER_KEY = 'js.ical_sharing_modal.token_name_placeholder';
const COPY_LABEL_KEY = 'js.ical_sharing_modal.copy_url_label';
const CANCEL_KEY = 'js.button_cancel';
const SUCCESS_KEY = 'js.ical_sharing_modal.success_message';
const CLIPBOARD_ERROR_KEY = 'js.clipboard.browser_error';
const GENERATION_ERROR_KEY = 'js.ical_sharing_modal.ical_generation_error_text';
const SETUP_ERROR_KEY = 'js.ical_sharing_modal.inital_setup_error_message';

/** The label of the spec's own re-open control, which only exists to open the dialog a second time. */
const REOPEN_LABEL = 'open the sharing dialog again';

// The messages the API writes when it refuses the name. These are the stub's fixtures rather than
// translations, which is why they are asserted as the strings the stub returned.
const NAME_MANDATORY = 'Name is mandatory';
const NAME_IN_USE = 'Name is already in use';
/** A refusal shaped like markup, to prove the field renders an API message as text. */
const MARKUP_MESSAGE = '<img src=x onerror="window.pwned = true">';

/** A saved calendar query, as the API answers it: the `icalUrl` action and nothing else. */
const SAVED_QUERY:HalResourceShape = {
  _links: { icalUrl: { href: ICAL_URL, method: 'post' } },
};

const tMock = vi.fn();

/**
 * Echoes the key back instead of translating it, so every assertion can name a key and still tell
 * the translations apart.
 */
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

/**
 * The document the `icalUrl` action answers with once it has minted a token: the address in the relation the
 * representer publishes it under (`lib/api/v3/queries/ical_url/query_ical_url_representer.rb`).
 */
function mintedBody(href = SHARING_ADDRESS):unknown {
  return {
    _type: 'QueryICalUrl',
    _links: { icalUrl: { href, method: 'get', type: 'text/calendar' } },
  };
}

let fetchMock:Mock;

/**
 * Answers the one address the dialog may reach, and reports any other as a defect rather than
 * letting it pass quietly: the modal's endpoint set is closed.
 */
function stubFetch(respond:(url:string) => Promise<Response>):void {
  fetchMock = vi.fn((url:string) => {
    if (url !== ICAL_URL) {
      return Promise.reject(new Error(`the dialog requested an address outside the icalUrl action: ${url}`));
    }

    return respond(url);
  });
  vi.stubGlobal('fetch', fetchMock);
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

interface ClipboardStub {
  /** The texts handed to the browser's clipboard, in the order they were copied. */
  copied:string[];
}

/** A clipboard whose answer a spec can change between attempts, which is how a refused copy is retried. */
interface SwitchableClipboard extends ClipboardStub {
  /** How the browser answers the following writes; omitted means it accepts them. */
  refuse:(refusal?:ClipboardRefusal) => void;
}

/**
 * How a browser refuses a copy: with a rejected write, which is the answer a denied permission produces, or by
 * throwing before it returns a promise at all.
 */
type ClipboardRefusal = 'rejects' | 'throws';

/**
 * Takes the seam the dialog's copy goes through.
 *
 * `navigator.clipboard.writeText` is the call the dialog makes — the same one the replaced implementation and
 * the rest of this tree make — so the spec records the text it is handed and answers it the way the browser
 * would: a resolved write is a copy it accepted, and `refusal` names how it refuses one. `refusal` omitted
 * means accepted.
 */
function stubClipboard(refusal?:ClipboardRefusal):SwitchableClipboard {
  const copied:string[] = [];
  let current = refusal;

  vi.spyOn(navigator.clipboard, 'writeText').mockImplementation((text:string) => {
    copied.push(text);

    if (current === 'throws') {
      throw new Error('the browser refused the copy before answering');
    }

    return current === 'rejects'
      ? Promise.reject(new Error('the browser refused the copy'))
      : Promise.resolve();
  });

  return {
    copied,
    refuse: (next?:ClipboardRefusal):void => { current = next; },
  };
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
 * owner — the settings menu — does not render one. The element is removed after every case.
 */
function appendSettingsTrigger():HTMLButtonElement {
  const trigger = document.createElement('button');

  trigger.type = 'button';
  trigger.id = SETTINGS_TRIGGER_ID;
  document.body.append(trigger);

  return trigger;
}

interface MountOptions {
  /** Whether the dialog is told to be open; `false` is the page that has not opened it. */
  open?:boolean;
  /**
   * `null` mounts the dialog the way a page holding no query resource hands it over. It is spelled
   * out rather than left absent because an absent option would fall back to the saved query.
   */
  query?:HalResourceShape | null;
}

interface MountedModal {
  /**
   * The render container, which is what the closed state is asserted on: the open dialog is portalled
   * into the page-wide overlay in `document.body`, so its own nodes are queried from there.
   */
  container:HTMLElement;
  onClose:Mock;
}

interface ModalHostProps {
  initialOpen:boolean;
  query:HalResourceShape | undefined;
  onClose:() => void;
}

/**
 * Holds the `open` flag the real chrome holds, so closing the dialog is observable: the component
 * reports the close and its owner takes it down, exactly as the settings menu does on the page.
 */
function ModalHost({ initialOpen, query, onClose }:ModalHostProps):ReactElement {
  const [open, setOpen] = useState(initialOpen);

  return createElement(IcalSharingModal, {
    open,
    query,
    onClose: () => {
      onClose();
      setOpen(false);
    },
  });
}

function mountModal({ open = true, query = SAVED_QUERY }:MountOptions = {}):MountedModal {
  const onClose = vi.fn();
  const { container } = render(createElement(
    ToastProvider,
    null,
    createElement(ModalHost, {
      initialOpen: open,
      query: query ?? undefined,
      onClose,
    }),
  ));

  return { container, onClose };
}

/**
 * A dialog its owner can open again after it closed, which is what the settings menu does between the two
 * submissions the recorded uniqueness example makes: share the calendar, then share it under the same name.
 */
function ReopeningHost({ query }:{ query:HalResourceShape }):ReactElement {
  const [open, setOpen] = useState(true);

  return createElement(
    'div',
    null,
    createElement('button', { type: 'button', onClick: () => setOpen(true) }, REOPEN_LABEL),
    createElement(IcalSharingModal, {
      open,
      query,
      onClose: () => setOpen(false),
    }),
  );
}

/** The dialog as the browser exposes it to a reader: the form the component renders. */
function sharingDialog():HTMLElement {
  return screen.getByRole('dialog');
}

/** The token-name field, reached the way the feature spec fills it in: through its label. */
function tokenNameInput():HTMLInputElement {
  return screen.getByLabelText<HTMLInputElement>(translationOf(TOKEN_NAME_LABEL_KEY));
}

function copyButton():HTMLButtonElement {
  return screen.getByRole<HTMLButtonElement>('button', { name: translationOf(COPY_LABEL_KEY) });
}

function cancelButton():HTMLButtonElement {
  return screen.getByRole<HTMLButtonElement>('button', { name: translationOf(CANCEL_KEY) });
}

function enterTokenName(name:string):void {
  fireEvent.change(tokenNameInput(), { target: { value: name } });
}

/**
 * The field the dialog shows the address it minted in, reached the way a user finds it: by the label it
 * carries, which is the existing "copy" key the action bar also reads.
 */
function addressField():HTMLInputElement {
  return screen.getByLabelText<HTMLInputElement>(translationOf(COPY_LABEL_KEY));
}

/** Every toast on the page, wherever it was raised from. */
function toasts():HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>('.op-toast'));
}

/** The toasts whose text carries `text`, which is how a message that outlives the dialog shows up. */
function toastsCarrying(text:string):HTMLElement[] {
  return toasts().filter((toast) => toast.textContent?.includes(text) === true);
}

/** Submits the way the feature spec does: by clicking the button, not by dispatching an event. */
function submitDialog():void {
  fireEvent.click(copyButton());
}

interface IssuedRequest {
  url:string;
  init:RequestInit;
}

/**
 * The request the dialog issued at `index`, so header, method and body assertions read it rather
 * than the modules' internals, which stay private.
 */
function requestAt(index:number):IssuedRequest {
  const call = fetchMock.mock.calls[index] as [string, RequestInit | undefined] | undefined;

  if (call === undefined) {
    throw new Error(`the dialog issued no request at index ${index}`);
  }

  return { url: call[0], init: call[1] ?? {} };
}

function requestHeadersAt(index:number):Record<string, string> {
  return requestAt(index).init.headers as Record<string, string>;
}

interface Refusal {
  /** The situation the API refused the name in, as the example's name spells it. */
  situation:string;
  /** The name the user typed; an empty string is the empty field the server still receives. */
  typed:string;
  /** The message the API answers with, which is what the field has to show. */
  message:string;
}

const REFUSALS:Refusal[] = [
  { situation: 'the name is empty', typed: '', message: NAME_MANDATORY },
  { situation: 'the name is already taken', typed: TOKEN_NAME, message: NAME_IN_USE },
  { situation: 'the message is shaped like markup', typed: TOKEN_NAME, message: MARKUP_MESSAGE },
];

describe('IcalSharingModal', () => {
  let csrfMeta:HTMLMetaElement;

  beforeEach(async () => {
    // The modal's stylesheet hides `spot-modal--cancel-button` below its full-screen breakpoint, and
    // the recorded feature spec opens this dialog on a desktop page: the default spec viewport is a
    // phone, where the cancel action never reaches the accessibility tree.
    await page.viewport(1280, 900);

    tMock.mockReset();
    tMock.mockImplementation((key:string) => translationOf(key));
    stubI18n();

    // Every spec file shares one browser page, so a meta tag or a stub that outlived its case
    // would sign the next case's request.
    document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());

    csrfMeta = document.createElement('meta');
    csrfMeta.name = 'csrf-token';
    csrfMeta.content = CSRF_TOKEN;
    document.head.append(csrfMeta);

    stubFetch(() => Promise.resolve(jsonResponse(201, mintedBody())));
    stubClipboard();
  });

  afterEach(() => {
    // The rendered tree, the page-globals, the clipboard and cookie spies and the meta tag all belong
    // to a single case and leave with it.
    cleanup();
    csrfMeta.remove();
    document.querySelectorAll(`#${SETTINGS_TRIGGER_ID}`).forEach((trigger) => trigger.remove());
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders nothing while the dialog is closed', () => {
    const { container } = mountModal({ open: false });

    expect(container.innerHTML).toBe('');
    expect(document.body.querySelector('.spot-modal-overlay')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('renders the dialog with the header, the warning, the token-name field and its two actions', () => {
    mountModal();
    const form = sharingDialog();

    // The dialog is teleported into the page-wide overlay, which is what gives it the backdrop, the
    // centring and the scroll containment, and what keeps it out of the toolbar item the stylesheet
    // hides below the tablet breakpoint.
    const overlay = form.parentElement;

    expect(overlay?.className).toBe('spot-modal-overlay spot-modal-overlay_active');
    expect(overlay?.parentElement).toBe(document.body);

    expect(form.tagName).toBe('FORM');
    expect(form.getAttribute('aria-modal')).toBe('true');
    expect(form.getAttribute('aria-labelledby')).toBe(MODAL_TITLE_ID);
    expect(form.getAttribute('aria-busy')).toBe('false');
    // The server owns the validation messages: without this the browser would answer an empty name
    // with a bubble of its own before the API's "Name is mandatory" could be shown.
    expect(form.hasAttribute('novalidate')).toBe(true);

    const header = requireElement<HTMLElement>(document.body, `#${MODAL_TITLE_ID}`);

    expect(header).toHaveClass('spot-modal--header');
    expect(header).toHaveTextContent(translationOf(TITLE_KEY));

    const alert = requireElement<HTMLElement>(document.body, '.op-toast.-warning .op-toast--content');

    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.getAttribute('aria-atomic')).toBe('true');
    expect(alert).toHaveTextContent(translationOf(WARNING_KEY));

    // The feature spec fills the field in by its label, so the label has to name the input.
    const input = tokenNameInput();

    expect(input.tagName).toBe('INPUT');
    expect(input.getAttribute('type')).toBe('text');
    expect(input.value).toBe('');
    expect(input.getAttribute('placeholder')).toBe(translationOf(TOKEN_NAME_PLACEHOLDER_KEY));
    expect(input.getAttribute('aria-invalid')).toBe('false');

    const actionBar = requireElement<HTMLElement>(document.body, '.spot-action-bar');
    const cancel = cancelButton();
    const copy = copyButton();

    expect(actionBar.contains(cancel)).toBe(true);
    expect(actionBar.contains(copy)).toBe(true);
    expect(cancel.getAttribute('type')).toBe('button');
    expect(copy.getAttribute('type')).toBe('submit');
    expect(copy).toBeEnabled();
  });

  it('closes when the user cancels', () => {
    const { onClose } = mountModal();

    fireEvent.click(cancelButton());

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('moves focus onto the token-name field as it opens', () => {
    const focused = recordFocus();

    mountModal();

    // The field the dialog asks for is where the keyboard starts, and it is inside the dialog the
    // keyboard cannot leave.
    expect(focused[0]).toBe(tokenNameInput());
    expect(sharingDialog().contains(focused[0])).toBe(true);
  });

  it('wraps Tab around the dialog instead of letting it leave', () => {
    mountModal();

    const focused = recordFocus();
    // The warning the replaced dialog made focusable is the dialog's first stop, the copy action its last.
    const first = requireElement<HTMLElement>(document.body, '.op-toast.-warning');
    const last = copyButton();
    // The runner's page holds no focus of its own, so the control Tab starts from is stated here
    // rather than read from `document.activeElement`.
    const activeElement = vi.spyOn(document, 'activeElement', 'get');

    activeElement.mockReturnValue(last);
    fireEvent.keyDown(last, { key: 'Tab' });
    activeElement.mockReturnValue(first);
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });

    expect(focused).toEqual([first, last]);
  });

  it.each<{ situation:string; close:() => void }>([
    { situation: 'the user cancels', close: () => fireEvent.click(cancelButton()) },
    { situation: 'the user presses Escape', close: () => fireEvent.keyDown(sharingDialog(), { key: 'Escape' }) },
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

  it('asks the icalUrl action to mint a token under the typed name', () => {
    mountModal();

    enterTokenName(TOKEN_NAME);
    submitDialog();

    const { url, init } = requestAt(0);

    expect(url).toBe(ICAL_URL);
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ token_name: TOKEN_NAME }));
    expect(requestHeadersAt(0)).toMatchObject({
      Accept: HAL_ACCEPT,
      'X-CSRF-Token': CSRF_TOKEN,
      'Content-Type': 'application/json',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('copies the address the API minted, reports the name and closes the dialog', async () => {
    const clipboard = stubClipboard();
    const { onClose } = mountModal();

    enterTokenName(TOKEN_NAME);
    submitDialog();

    // The dialog closes on the clipboard's answer, so the report is what proves the copy was applied.
    const toast = await screen.findByText(translationOf(SUCCESS_KEY));

    expect(onClose).toHaveBeenCalledTimes(1);
    // The href the API published is what reaches the clipboard, unchanged.
    expect(clipboard.copied).toEqual([SHARING_ADDRESS]);
    expect(tMock).toHaveBeenCalledWith(SUCCESS_KEY, { name: TOKEN_NAME });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(toast.closest('.op-toast')?.classList.contains('-success')).toBe(true);
  });

  // The browser refuses a copy in one of these two ways. The address is a bearer credential for the
  // query's calendar feed, so a refusal keeps it in the dialog that minted it: the dialog stays open,
  // shows the address for the user to copy by hand, and reports the failure beside that address rather
  // than in a notification that outlives the dialog.
  it.each<{ situation:string; refusal:ClipboardRefusal }>([
    { situation: 'rejects the write', refusal: 'rejects' },
    { situation: 'throws instead of answering', refusal: 'throws' },
  ])('keeps the address in the dialog when the clipboard $situation', async ({ refusal }) => {
    const clipboard = stubClipboard(refusal);
    const { onClose } = mountModal();

    enterTokenName(TOKEN_NAME);
    submitDialog();

    const failure = await screen.findByText(translationOf(CLIPBOARD_ERROR_KEY));
    const dialog = sharingDialog();

    // The dialog that minted the address is still the one holding it.
    expect(onClose).not.toHaveBeenCalled();
    expect(dialog.contains(failure)).toBe(true);

    // What the API answered is what the dialog shows, unchanged, in a field the user can select.
    const address = addressField();

    expect(address.value).toBe(SHARING_ADDRESS);
    expect(address.readOnly).toBe(true);
    expect(dialog.contains(address)).toBe(true);

    // The failure is the existing clipboard key interpolated with that same address, reported beside it
    // in the modal's own error slot rather than as a toast, and it reports the attempt once.
    expect(failure.closest('.spot-form-field--error')).not.toBeNull();
    expect(address.getAttribute('aria-describedby')).toBe(failure.closest('.spot-form-field--errors')?.id);
    expect(tMock).toHaveBeenCalledWith(CLIPBOARD_ERROR_KEY, { content: SHARING_ADDRESS });
    expect(screen.getAllByText(translationOf(CLIPBOARD_ERROR_KEY))).toHaveLength(1);
    expect(tMock).not.toHaveBeenCalledWith(SUCCESS_KEY, expect.anything());

    // Nothing outside the dialog carries the address or the failure, so nothing outlives the dialog.
    expect(toastsCarrying(SHARING_ADDRESS)).toEqual([]);
    expect(toastsCarrying(translationOf(CLIPBOARD_ERROR_KEY))).toEqual([]);
    expect(document.body.textContent).not.toContain(SHARING_ADDRESS);

    // One attempt, one token: a copy the browser refused asks the API for nothing.
    expect(clipboard.copied).toEqual([SHARING_ADDRESS]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('copies the address it kept when the user asks again, without minting a second token', async () => {
    const clipboard = stubClipboard('rejects');
    const { onClose } = mountModal();

    enterTokenName(TOKEN_NAME);
    submitDialog();

    await screen.findByText(translationOf(CLIPBOARD_ERROR_KEY));

    // The browser accepts the second attempt.
    clipboard.refuse();
    submitDialog();

    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });

    // The same address, twice, and nothing new asked of the API: the retry copies what the dialog holds.
    expect(clipboard.copied).toEqual([SHARING_ADDRESS, SHARING_ADDRESS]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(tMock).toHaveBeenCalledWith(SUCCESS_KEY, { name: TOKEN_NAME });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the dialog open on the address when the second attempt is refused too', async () => {
    const clipboard = stubClipboard('rejects');
    const { onClose } = mountModal();

    enterTokenName(TOKEN_NAME);
    submitDialog();
    await screen.findByText(translationOf(CLIPBOARD_ERROR_KEY));

    // The action coming back is what proves the first attempt was answered rather than still running.
    await waitFor(() => { expect(copyButton()).toBeEnabled(); });
    submitDialog();

    await waitFor(() => { expect(clipboard.copied).toEqual([SHARING_ADDRESS, SHARING_ADDRESS]); });

    expect(onClose).not.toHaveBeenCalled();
    expect(addressField().value).toBe(SHARING_ADDRESS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('forgets the address it kept when the user cancels and opens the dialog again', async () => {
    stubClipboard('rejects');

    render(createElement(ToastProvider, null, createElement(ReopeningHost, { query: SAVED_QUERY })));

    enterTokenName(TOKEN_NAME);
    submitDialog();

    await screen.findByText(translationOf(CLIPBOARD_ERROR_KEY));
    expect(addressField().value).toBe(SHARING_ADDRESS);

    fireEvent.click(cancelButton());

    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: REOPEN_LABEL }));

    // The reopened dialog holds nothing of the address or of the failure, and its action asks the API for
    // a token instead of copying one it kept.
    expect(screen.queryByLabelText(translationOf(COPY_LABEL_KEY))).toBeNull();
    expect(screen.queryByText(translationOf(CLIPBOARD_ERROR_KEY))).toBeNull();
    expect(sharingDialog().textContent).not.toContain(SHARING_ADDRESS);
    expect(tokenNameInput().value).toBe('');

    submitDialog();

    await waitFor(() => { expect(fetchMock).toHaveBeenCalledTimes(2); });

    expect(requestAt(1).init.method).toBe('POST');
    expect(requestAt(1).init.body).toBe(JSON.stringify({ token_name: '' }));
  });

  it.each<Refusal>(REFUSALS)(
    'keeps the dialog open with the API message in the field when $situation',
    async ({ typed, message }) => {
      stubFetch(() => Promise.resolve(jsonResponse(422, { message })));
      mountModal();

      enterTokenName(typed);
      submitDialog();

      await waitFor(() => {
        expect(document.body.querySelector('.spot-form-field--error')).not.toBeNull();
      });

      // The name still reaches the server, the empty one included: the API's own "Name is
      // mandatory" is what the user has to read, so the field is never blocked before the request.
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(requestAt(0).init.body).toBe(JSON.stringify({ token_name: typed }));

      // A refusal keeps the dialog open so the name can be corrected without losing it.
      expect(screen.queryByRole('dialog')).not.toBeNull();
      expect(tokenNameInput().value).toBe(typed);
      expect(tokenNameInput().getAttribute('aria-invalid')).toBe('true');
      expect(tokenNameInput().getAttribute('aria-describedby')).toContain('ical-sharing-token-name-error');

      const error = requireElement<HTMLElement>(document.body, '.spot-form-field--error');

      // Rendered as a text child, so a refusal shaped like markup stays literal.
      expect(error.textContent).toBe(message);
      expect(error.childElementCount).toBe(0);
    },
  );

  // The refusal is about the name the user has just replaced, so it cannot outlive the edit that
  // replaces it: the replaced dialog re-ran its validators on every keystroke, which cleared the
  // message with the first one.
  it('clears the API refusal from the field as soon as the name is corrected', async () => {
    let answer:(url:string) => Promise<Response> = () => Promise.resolve(
      jsonResponse(422, { message: NAME_MANDATORY }),
    );

    stubFetch((url) => answer(url));

    const clipboard = stubClipboard();
    const { onClose } = mountModal();

    // The empty field, as pressing "Copy URL" without typing leaves it.
    submitDialog();

    await waitFor(() => {
      expect(document.body.querySelector('.spot-form-field--error')).not.toBeNull();
    });

    expect(tokenNameInput().getAttribute('aria-invalid')).toBe('true');
    expect(tokenNameInput().getAttribute('aria-describedby')).toContain('ical-sharing-token-name-error');

    // The corrected name is what the next submission asks for, and the API mints the token for it.
    answer = () => Promise.resolve(jsonResponse(201, mintedBody()));
    enterTokenName(TOKEN_NAME);

    expect(document.body.querySelector('.spot-form-field--error')).toBeNull();
    expect(tokenNameInput().getAttribute('aria-invalid')).toBe('false');
    expect(tokenNameInput().getAttribute('aria-describedby')).not.toContain('ical-sharing-token-name-error');

    submitDialog();

    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestAt(1).init.body).toBe(JSON.stringify({ token_name: TOKEN_NAME }));
    expect(clipboard.copied).toEqual([SHARING_ADDRESS]);
  });

  it('refuses a second submission while the first is still in flight', async () => {
    const pending = deferred<Response>();
    stubFetch(() => pending.promise);
    mountModal();

    enterTokenName(TOKEN_NAME);
    const form = sharingDialog();

    fireEvent.submit(form);
    fireEvent.submit(form);

    // One request for two submissions, and the button refuses a third while the first is unanswered.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(form.getAttribute('aria-busy')).toBe('true');
    expect(copyButton()).toBeDisabled();

    // The refusal arrives asynchronously: waiting for the button to come back is what proves the
    // dialog handled it and released its in-flight guard.
    pending.resolve(jsonResponse(422, { message: NAME_IN_USE }));

    await waitFor(() => { expect(copyButton()).toBeEnabled(); });

    // The refusal reopened nothing: the dialog is still there with the name to correct.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeNull();
    expect(tokenNameInput().value).toBe(TOKEN_NAME);
  });

  it('keeps the address and the token name out of storage and cookies', async () => {
    const clipboard = stubClipboard();
    // Spies on the prototype write paths cover every web storage instance without either being named
    // in this tree, and both cookie accessors cover the cookie jar the same way.
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const removeItemSpy = vi.spyOn(Storage.prototype, 'removeItem');
    const clearSpy = vi.spyOn(Storage.prototype, 'clear');
    const cookieReadSpy = vi.spyOn(Document.prototype, 'cookie', 'get');
    const cookieWriteSpy = vi.spyOn(Document.prototype, 'cookie', 'set');

    const localBefore = { ...window.localStorage };
    const sessionBefore = { ...window.sessionStorage };
    const { onClose } = mountModal();

    enterTokenName(TOKEN_NAME);
    submitDialog();

    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });

    // Without this the assertions below would hold for a dialog that never copied anything.
    expect(clipboard.copied).toEqual([SHARING_ADDRESS]);

    expect(setItemSpy).not.toHaveBeenCalled();
    expect(removeItemSpy).not.toHaveBeenCalled();
    expect(clearSpy).not.toHaveBeenCalled();
    expect(cookieWriteSpy).not.toHaveBeenCalled();
    expect(cookieReadSpy).not.toHaveBeenCalled();

    // Both values live in component state for the dialog's lifetime and nowhere else.
    expect({ ...window.localStorage }).toEqual(localBefore);
    expect({ ...window.sessionStorage }).toEqual(sessionBefore);

    const stored = JSON.stringify({
      local: { ...window.localStorage },
      session: { ...window.sessionStorage },
    });

    expect(stored).not.toContain(SHARING_ADDRESS);
    expect(stored).not.toContain(TOKEN_NAME);
    expect(document.cookie).not.toContain(SHARING_ADDRESS);
    expect(document.cookie).not.toContain(TOKEN_NAME);
  });

  it('reports an answer carrying no icalUrl relation instead of closing on an address it never read', async () => {
    // The address outside `_links` is not the document the action answers with, so it is not a success: the
    // dialog stays open with its failure rather than closing on an address it could not read.
    stubFetch(() => Promise.resolve(jsonResponse(201, { icalUrl: { href: SHARING_ADDRESS } })));
    const clipboard = stubClipboard();
    const { onClose } = mountModal();

    enterTokenName(TOKEN_NAME);
    submitDialog();

    await waitFor(() => {
      expect(document.body.querySelector('.spot-form-field--error')).not.toBeNull();
    });

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeNull();
    expect(clipboard.copied).toEqual([]);
    expect(requireElement<HTMLElement>(document.body, '.spot-form-field--error').textContent)
      .toBe(translationOf(GENERATION_ERROR_KEY));
  });

  it('keeps a second submission of the same name open with the API refusal, after the first closed the dialog', async () => {
    let answer:(url:string) => Promise<Response> = () => Promise.resolve(jsonResponse(201, mintedBody()));
    stubFetch((url) => answer(url));
    const clipboard = stubClipboard();

    render(createElement(
      ToastProvider,
      null,
      createElement(ReopeningHost, { query: SAVED_QUERY }),
    ));

    enterTokenName(TOKEN_NAME);
    submitDialog();

    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull(); });
    expect(clipboard.copied).toEqual([SHARING_ADDRESS]);

    // The same name for the same user and the same query is a refusal, and the reopened dialog has to report it.
    answer = () => Promise.resolve(jsonResponse(422, { message: NAME_IN_USE }));
    fireEvent.click(screen.getByRole('button', { name: REOPEN_LABEL }));

    enterTokenName(TOKEN_NAME);
    submitDialog();

    await waitFor(() => {
      expect(document.body.querySelector('.spot-form-field--error')).not.toBeNull();
    });

    expect(screen.queryByRole('dialog')).not.toBeNull();
    expect(requireElement<HTMLElement>(document.body, '.spot-form-field--error').textContent).toBe(NAME_IN_USE);
    // The refused attempt copied nothing: only the address the API minted ever reached the clipboard.
    expect(clipboard.copied).toEqual([SHARING_ADDRESS]);
  });

  it('reports a dialog opened without a query instead of issuing a request', () => {
    mountModal({ query: null });

    expect(requestedKeys()).toContain(SETUP_ERROR_KEY);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();

    const toast = requireElement<HTMLElement>(document.body, '.op-toast.-error');

    expect(toast).toHaveTextContent(translationOf(SETUP_ERROR_KEY));
  });
});

