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
import type { FormEvent, KeyboardEvent, ReactElement } from 'react';
import copyTextToClipboard from 'copy-text-to-clipboard';
import { apiPost } from '../api/client';
import { icalUrlRequest } from '../api/endpoints';
import { findLink } from '../api/hal';
import type { HalResourceShape } from '../api/hal';
import { isHalApiError, messageFor } from '../api/errors';
import { useI18n } from '../i18n/useI18n';
import { useToast } from '../components/Toast';

/** The header's id, which is also what the dialog names itself by. */
const MODAL_TITLE_ID = 'spotModalTitle';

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

/** What the API answers once it has minted the sharing token. */
interface IcalUrlResponse {
  icalUrl?:{ href?:unknown };
}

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
  const formRef = useRef<HTMLFormElement | null>(null);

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

  const copyUrlAndClose = (href:string):void => {
    // The temporary textarea is appended inside the dialog rather than to the document body, so
    // the copy stays within the modal's focus trap.
    const copied = copyTextToClipboard(href, { target: formRef.current ?? undefined });

    if (copied) {
      toast.showSuccess(t('js.ical_sharing_modal.success_message', { name: tokenName }));
    } else {
      // The browser refused the clipboard write. The message carries the address itself, the
      // fallback the replaced implementation showed, so the subscription can still be completed.
      toast.showError(t('js.clipboard.browser_error', { content: href }));
    }

    onClose();
  };

  const generateAndCopy = async():Promise<void> => {
    if (inFlight.current) {
      return;
    }

    const sequence = requestId.current + 1;
    requestId.current = sequence;
    inFlight.current = true;
    setBusy(true);
    setFieldError(null);

    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;

    try {
      const request = icalUrlRequest(findLink(queryResource, 'icalUrl'), { token_name: tokenName });
      const response = await apiPost<IcalUrlResponse>(request.path, request.body, { signal: controller.signal });

      if (requestId.current !== sequence) {
        return;
      }

      copyUrlAndClose(sharingHref(response));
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

  const describedBy = fieldError === null
    ? TOKEN_NAME_DESCRIPTION_ID
    : `${TOKEN_NAME_DESCRIPTION_ID} ${TOKEN_NAME_ERROR_ID}`;

  return (
    <form
      ref={formRef}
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
              onChange={(event) => setTokenName(event.target.value)}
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
  );
}

/**
 * The sharing address the API minted.
 *
 * Read as a string and passed on verbatim, exactly as the replaced implementation copied it — a
 * relative href is the address the API published, so it is not rebuilt here. A body without one
 * is a failure the caller reports rather than an empty clipboard entry.
 */
function sharingHref(response:IcalUrlResponse | undefined):string {
  const href = response?.icalUrl?.href;

  if (typeof href !== 'string' || href.trim() === '') {
    throw new Error('The API returned no iCal sharing URL.');
  }

  return href;
}

/** The translated description without the anchor markup the locale source wraps around it. */
function stripMarkup(text:string):string {
  return text.replace(MARKUP_TAG, '');
}
