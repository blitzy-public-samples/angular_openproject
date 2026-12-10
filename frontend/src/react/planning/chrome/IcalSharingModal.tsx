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

import { useEffect, useRef, useState } from 'react';
import type {
  ChangeEvent, FormEvent, KeyboardEvent, ReactElement,
} from 'react';
import { createPortal } from 'react-dom';
import { apiPost } from '../api/client';
import { icalUrlRequest } from '../api/endpoints';
import { findLink } from '../api/hal';
import type { HalResourceShape } from '../api/hal';
import { isHalApiError, messageFor } from '../api/errors';
import { useI18n } from '../i18n/useI18n';
import { useToast } from '../components/Toast';
import { DIALOG_OVERLAY_CLASSES, useQueryDialogFocus } from './queryDialog';

/** The header's id, which is also what the dialog names itself by. */
const MODAL_TITLE_ID = 'spotModalTitle';

/**
 * The relation the query publishes the sharing action under, and the relation the action answers the minted
 * address under: API v3 nests both in `_links`, which is the only place this dialog reads either from.
 */
const ICAL_URL_REL = 'icalUrl';

/** The token-name field, its description and its error slot, wired together by id. */
const TOKEN_NAME_INPUT_ID = 'ical-sharing-token-name';
const TOKEN_NAME_DESCRIPTION_ID = 'ical-sharing-token-name-description';
const TOKEN_NAME_ERROR_ID = 'ical-sharing-token-name-error';

/**
 * The description's anchor markup. The locale source wraps "access tokens" in an `<a>`, and the
 * replaced modal injected that markup as HTML. Nothing here injects markup, so the tag is
 * stripped and the sentence renders as a text child; the href's `%{myAccessTokensUrl}`
 * placeholder sits inside the tag, so it leaves with it and needs no value.
 */
const MARKUP_TAG = /<[^>]*>/g;

export interface IcalSharingModalProps {
  open:boolean;
  query?:HalResourceShape;
  // A function type rather than a method: the prop is passed unbound, which the repository's
  // `unbound-method` lint rule rejects for method signatures.
  onClose:() => void;
}

/**
 * The calendar's "Subscribe to calendar" modal: it asks for a name, has the query's `icalUrl`
 * action mint a sharing token, copies the returned address and closes.
 *
 * Whether the action is offered at all is Rails' and the settings menu's decision; this component
 * only renders the dialog it is told to open and performs that single write. The token name and
 * the sharing URL live in component state for the dialog's lifetime and are dropped when it
 * closes: neither reaches storage, a cookie, a module variable or a log.
 */
export function IcalSharingModal({ open, query, onClose }:IcalSharingModalProps):ReactElement | null {
  const { t } = useI18n();
  const toast = useToast();

  const [tokenName, setTokenName] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(false);

  /** The id of the request whose answer may still be applied; older ones are discarded. */
  const requestId = useRef(0);
  const inFlight = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  /** The token-name field, which takes focus as the dialog opens. */
  const tokenNameFieldRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useQueryDialogFocus({ open, initialFocusRef: tokenNameFieldRef });

  // Closing ends the dialog's lifetime: nothing typed, reported or still in flight survives it.
  useEffect(() => {
    if (open) {
      return;
    }

    requestId.current += 1;
    inFlight.current = false;
    abortRef.current?.abort();
    abortRef.current = null;
    setTokenName('');
    setFieldError(null);
    setFocused(false);
    setBusy(false);
  }, [open]);

  // An unmount is the same boundary: the request is cancelled and its answer discarded.
  useEffect(() => () => {
    requestId.current += 1;
    abortRef.current?.abort();
  }, []);

  // A dialog opened without the query it acts on could only fail on submit, so it reports that
  // instead of presenting a form whose button cannot work.
  useEffect(() => {
    if (open && query === undefined) {
      toast.showError(t('js.ical_sharing_modal.inital_setup_error_message'));
    }
  }, [open, query, toast, t]);

  if (!open || query === undefined) {
    return null;
  }

  // Narrowed once: `query` is a parameter, so the closures below cannot rely on the guard above.
  const queryResource:HalResourceShape = query;

  const generationErrorText = ():string => t('js.ical_sharing_modal.ical_generation_error_text');

  // An error the API wrote is shown in its own words; anything else, a missing link or an
  // unreadable answer included, is reported with the translated fallback rather than a raw body.
  const fieldMessage = (error:unknown):string => (
    isHalApiError(error) ? messageFor(error, generationErrorText()) : generationErrorText()
  );

  /**
   * Hand the address the API minted to the browser's clipboard, and report which answer it gave.
   *
   * The clipboard is the browser's own, through `navigator.clipboard` — the call the replaced dialog and the
   * rest of this tree make. One `try` with an `await` inside covers every way it can refuse: a browser
   * publishing no clipboard at all, one whose `writeText` throws before it returns a promise, and one whose
   * write rejects. A refused copy is reported with the address itself, the fallback the replaced
   * implementation showed, so the subscription can still be completed by hand — and it is never a reason to
   * keep the dialog open, because the token it names exists either way.
   */
  const copyToClipboard = async(href:string, name:string):Promise<void> => {
    try {
      await navigator.clipboard.writeText(href);
      toast.showSuccess(t('js.ical_sharing_modal.success_message', { name }));
    } catch {
      toast.showError(t('js.clipboard.browser_error', { content: href }));
    }
  };

  /**
   * Copy the address the API minted, then close.
   *
   * The copy is issued and the dialog closed at once, as the replaced dialog did: the clipboard's answer
   * arrives afterwards and is only reported, so nothing about the copy can leave the dialog standing on a
   * subscription the API has already created.
   */
  const copyUrlAndClose = (href:string, name:string):void => {
    void copyToClipboard(href, name);

    onClose();
  };

  const generateAndCopy = async():Promise<void> => {
    if (inFlight.current) {
      return;
    }

    // The name this submission asks the token to be minted under, read once: the message the user is
    // shown afterwards has to name the token that was actually created, whatever is typed meanwhile.
    const submittedName = tokenName;

    const sequence = requestId.current + 1;
    requestId.current = sequence;
    inFlight.current = true;
    setBusy(true);
    setFieldError(null);

    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;

    try {
      const request = icalUrlRequest(findLink(queryResource, ICAL_URL_REL), { token_name: submittedName });
      const response = await apiPost<HalResourceShape>(request.path, request.body, { signal: controller.signal });

      if (requestId.current !== sequence) {
        return;
      }

      copyUrlAndClose(sharingHref(response), submittedName);
    } catch (error) {
      if (requestId.current !== sequence) {
        return;
      }

      // A refusal keeps the dialog open so the name can be corrected without losing it.
      setFieldError(fieldMessage(error));
    } finally {
      if (requestId.current === sequence) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  };

  const handleSubmit = (event:FormEvent<HTMLFormElement>):void => {
    event.preventDefault();
    void generateAndCopy();
  };

  const handleKeyDown = (event:KeyboardEvent<HTMLFormElement>):void => {
    if (event.key === 'Escape' && !busy) {
      onClose();
    }
  };

  /**
   * A message about the name the user is changing cannot outlive that change: the replaced dialog bound
   * this field to a form control whose validators re-ran on every keystroke, which cleared the API's
   * refusal with the first edit. Nothing is validated here — an empty name still reaches the server —
   * so only the message about the value that was just edited is dropped.
   */
  const handleTokenNameChange = (event:ChangeEvent<HTMLInputElement>):void => {
    setTokenName(event.target.value);
    setFieldError(null);
  };

  const describedBy = fieldError === null
    ? TOKEN_NAME_DESCRIPTION_ID
    : `${TOKEN_NAME_DESCRIPTION_ID} ${TOKEN_NAME_ERROR_ID}`;

  // The dialog is teleported into the page-wide overlay rather than rendered where the settings menu
  // sits: the replaced dialog is portalled by `OpModalService` the same way, and the overlay — not the
  // toolbar item that opens the dialog — is what carries the backdrop, the centring and the scroll
  // containment, and keeps the dialog on screen where the toolbar item is hidden.
  return createPortal(
    <div className={DIALOG_OVERLAY_CLASSES}>
      <form
        ref={dialogRef}
        className="spot-modal loading-indicator--location op-query-get-ical-url"
        role="dialog"
        aria-modal="true"
        aria-labelledby={MODAL_TITLE_ID}
        aria-busy={busy}
        // The server owns the validation messages: the browser must not answer an empty name with a
        // bubble of its own before the API's "Name is mandatory" can be shown.
        noValidate
        onSubmit={handleSubmit}
        onKeyDown={handleKeyDown}
      >
        <div id={MODAL_TITLE_ID} className="spot-modal--header">
          {t('js.ical_sharing_modal.title')}
        </div>

        <div className="spot-divider" />

        <div className="spot-modal--body spot-container">
          <div className="op-toast -warning" tabIndex={0}>
            <div className="op-toast--content" role="alert" aria-atomic="true">
              <p>
                <span>{t('js.ical_sharing_modal.warning')}</span>
              </p>
            </div>
          </div>

          <p>{t('js.ical_sharing_modal.description')}</p>

          <div className="spot-form-field">
            <label className="spot-form-field--label" htmlFor={TOKEN_NAME_INPUT_ID}>
              {t('js.ical_sharing_modal.token_name_label')}
            </label>
            <div className={`spot-text-field${focused ? ' spot-text-field_focused' : ''}`}>
              <input
                ref={tokenNameFieldRef}
                id={TOKEN_NAME_INPUT_ID}
                className="spot-text-field--input"
                type="text"
                name="name"
                value={tokenName}
                placeholder={t('js.ical_sharing_modal.token_name_placeholder')}
                autoComplete="off"
                autoFocus
                aria-invalid={fieldError !== null}
                aria-describedby={describedBy}
                onChange={handleTokenNameChange}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
              />
            </div>
            <div className="spot-form-field--description" id={TOKEN_NAME_DESCRIPTION_ID}>
              {stripMarkup(t('js.ical_sharing_modal.token_name_description_text'))}
            </div>
            {fieldError === null
              ? null
              : (
                <div className="spot-form-field--errors" id={TOKEN_NAME_ERROR_ID}>
                  <div className="spot-form-field--error">{fieldError}</div>
                </div>
              )}
          </div>
        </div>

        <div className="spot-action-bar">
          <div className="spot-action-bar--right">
            <button
              type="button"
              className="button button_no-margin spot-modal--cancel-button spot-action-bar--action"
              onClick={onClose}
            >
              {t('js.button_cancel')}
            </button>
            {/* Disabled only while a request is in flight: an empty name must reach the server so
                that its own "Name is mandatory" is what the user reads. */}
            <button
              type="submit"
              className="button button_no-margin -primary -with-icon icon-copy spot-action-bar--action"
              disabled={busy}
            >
              {t('js.ical_sharing_modal.copy_url_label')}
            </button>
          </div>
        </div>
      </form>
    </div>,
    document.body,
  );
}

/**
 * The sharing address the API minted, read from the relation it answers it under.
 *
 * The `icalUrl` action answers a HAL document whose `_links.icalUrl.href` is the tokenized address, the same
 * place the replaced implementation read it and the same place every other relation of this tree lives. It is
 * passed on verbatim once read — a relative href is the address the API published, so it is not rebuilt here —
 * and a document without that relation is a failure the caller reports as a field message rather than an empty
 * clipboard entry.
 */
function sharingHref(response:HalResourceShape | undefined):string {
  const href = findLink(response, ICAL_URL_REL)?.href;

  if (typeof href !== 'string' || href.trim() === '') {
    throw new Error('The API returned no iCal sharing URL.');
  }

  return href;
}

/** The translated description without the anchor markup the locale source wraps around it. */
function stripMarkup(text:string):string {
  return text.replace(MARKUP_TAG, '');
}
