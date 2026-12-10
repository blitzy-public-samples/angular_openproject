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
import { createPortal } from 'react-dom';
import { apiPatch, apiPost } from '../api/client';
import { buildQueryString, queryFormPath, sameOriginHref } from '../api/endpoints';
import { HalApiError, HalLinkError, messageFor } from '../api/errors';
import type { HalApiFieldError } from '../api/errors';
import { extractEmbedded, findLink } from '../api/hal';
import type { HalResourceShape } from '../api/hal';
import { queryParamsFromProps } from '../query/useQueryProps';
import type { QueryProps } from '../query/useQueryProps';
import { useMutation, useQueryClient } from '../state/QueryProvider';
import { queryKeys } from '../state/keys';
import { useI18n } from '../i18n/useI18n';
import { useToast } from '../components/Toast';
import { DIALOG_OVERLAY_CLASSES, useQueryDialogFocus } from './queryDialog';

/*
 * The one write path of a saved query, and the dialog that names a new one: the
 * settings menu, the toolbar's save button and the dialog all call `saveQuery`, so the
 * request sequence, the body and the failure handling exist once.
 *
 * A save is the two requests the replaced Angular list service makes: the query form,
 * at the address the query document publishes as its `update` link, carrying the view's
 * current settings as query parameters; then the write, at the form's `create_new` link
 * (or its `commit` link) for a new query and at the form's `commit` link (or the query's
 * `updateImmediately` link) for a saved one.
 *
 * The body of the write is the form's own `_embedded.payload` — a HAL document the API
 * produced, relations included — with the name and visibility written over it:
 *
 *   { ...payload,        // `_links.columns`, `_links.sortBy`, `_links.groupBy`,
 *                        // `filters`, `sums`, `showHierarchies`, `timelineVisible`, …
 *     name?: string,     // the name typed into the dialog, or the query's own
 *     public?: boolean } // the visibility the dialog was told to save with
 *
 * Nothing is recorded on this side: the journal the API writes inside its own
 * transaction is the only record a saved query has.
 */

/** The relation a query document names its form resource by. */
const FORM_REL = 'update';

/** The form's action for saving the projected query as a new one. */
const CREATE_REL = 'create_new';

/** The form's action for saving the projected query itself. */
const COMMIT_REL = 'commit';

/** The query document's own action for writing it, offered beside its form. */
const UPDATE_REL = 'updateImmediately';

/** The name the form is given when the caller has none, so that it offers its actions. */
const FORM_PLACEHOLDER_NAME = '!!!__O__O__!!!';

/** The status a form refusal is reported with: the API's own answer to invalid data. */
const VALIDATION_STATUS = 422;

export interface SaveQueryOptions {
  /** The query document the view holds: its form link and its relations are read from it. */
  query?:HalResourceShape;
  /** The settings the view's URL carries, which the form projects onto the query. */
  queryProps?:QueryProps;
  /** The name to save under. Supplying one saves a new query. */
  name?:string;
  /** Save a second query even when no name is supplied yet. */
  saveAs?:boolean;
  /** The visibility to save with. Absent leaves the query's own visibility in place. */
  publicQuery?:boolean;
  /** The caller's cancellation, forwarded to both requests. */
  signal?:AbortSignal;
}

/**
 * Save a query: create it under a name, or write the settings of the saved one.
 *
 * Resolves with the document the API answered the write with. Rejects with the typed
 * error of `../api/errors` when the form refuses the change, when a link is missing or
 * outside this origin, or when a request fails; a cancellation rejects untouched.
 */
export async function saveQuery(options:SaveQueryOptions):Promise<HalResourceShape> {
  const creating = createsNewQuery(options);
  const form = await loadForm(options);
  const target = writeTarget(form, options.query, creating);
  const body = saveBody(form, options, creating);

  return target.method === 'POST'
    ? apiPost<HalResourceShape>(target.href, body, { signal: options.signal })
    : apiPatch<HalResourceShape>(target.href, body, { signal: options.signal });
}

/**
 * Whether the save creates a query rather than writing the one the caller holds: a name
 * is what makes a save a creation, and the plain save of a saved query supplies none.
 */
function createsNewQuery(options:SaveQueryOptions):boolean {
  return options.saveAs === true || options.name !== undefined;
}

/**
 * Load the query form, refusing a payload it does not accept.
 *
 * The route answers `post` only, so the form is loaded by posting the payload it
 * validates. The view's settings travel as query parameters because that is the half of
 * the request the API applies before projecting: without them the form would describe a
 * default query and a new query would be saved with settings the view never showed.
 */
async function loadForm(options:SaveQueryOptions):Promise<HalResourceShape> {
  const form = await apiPost<HalResourceShape>(
    formRequestUrl(options),
    formRequestBody(options),
    { signal: options.signal },
  );

  refuseInvalidForm(form);

  return form;
}

/** The form's address, with the current view settings as its query parameters. */
function formRequestUrl(options:SaveQueryOptions):string {
  const target = formTarget(options.query);
  const parameters = buildQueryString(queryParamsFromProps(options.queryProps));

  if (parameters === '') {
    return target;
  }

  return `${target}${target.includes('?') ? '&' : '?'}${parameters.slice(1)}`;
}

/**
 * The form resource of the query the caller holds, or the create form when it holds none.
 * A link declaring another method is not a form and is passed over rather than followed.
 */
function formTarget(query?:HalResourceShape):string {
  const link = findLink(query, FORM_REL);
  const method = link?.method?.toLowerCase();

  if (link !== undefined && (method === undefined || method === 'post')) {
    return sameOriginHref(link.href, FORM_REL);
  }

  return queryFormPath();
}

/**
 * The payload the form is given: the name it is to project, and the project the query
 * belongs to so that its schema describes that project's columns and filters.
 */
function formRequestBody(options:SaveQueryOptions):Record<string, unknown> {
  const body:Record<string, unknown> = {
    name: options.name ?? nameOf(options.query) ?? FORM_PLACEHOLDER_NAME,
  };

  const projectHref = findLink(options.query, 'project')?.href;

  if (typeof projectHref === 'string' && projectHref.trim() !== '') {
    body._links = { project: { href: projectHref } };
  }

  return body;
}

/**
 * Refuse a form that reported validation errors.
 *
 * The form answers `200` with the errors embedded rather than failing the request, so a
 * name the API rejects arrives here as the message the user is to read, in its own words.
 */
function refuseInvalidForm(form:HalResourceShape):void {
  const validationErrors = form._embedded?.validationErrors;
  const errors:HalApiFieldError[] = [];

  if (isRecord(validationErrors)) {
    Object.entries(validationErrors).forEach(([attribute, error]) => {
      const message = isRecord(error) ? error.message : undefined;

      if (typeof message === 'string' && message.trim() !== '') {
        errors.push({ message, attribute });
      }
    });
  }

  if (errors.length === 0) {
    return;
  }

  const [first] = errors;

  throw new HalApiError(VALIDATION_STATUS, first.message, { errors });
}

/** Where a save is written, and with which method. */
interface WriteTarget {
  href:string;
  method:'POST'|'PATCH';
}

/** One action a save may travel to, and the method it has to declare to be that action. */
interface WriteCandidate {
  rel:string;
  source:HalResourceShape|undefined;
  method:'POST'|'PATCH';
}

/**
 * The write the form offers, as the form and the query document publish it.
 *
 * Creating prefers the form's own `create_new` action and falls back to its `commit`
 * action, which is the same `post` for a new query. Writing an existing query uses the
 * form's `commit` action and, when the form offers none, the document's
 * `updateImmediately`. An action the form withholds is a refusal the API decided, never
 * one taken here.
 */
function writeTarget(form:HalResourceShape, query:HalResourceShape|undefined, creating:boolean):WriteTarget {
  const candidates:WriteCandidate[] = creating
    ? [
      { rel: CREATE_REL, source: form, method: 'POST' },
      { rel: COMMIT_REL, source: form, method: 'POST' },
    ]
    : [
      { rel: COMMIT_REL, source: form, method: 'PATCH' },
      { rel: UPDATE_REL, source: query, method: 'PATCH' },
    ];

  for (const candidate of candidates) {
    const link = findLink(candidate.source, candidate.rel);
    const href = link?.href;
    const declared = link?.method?.toLowerCase();

    if (typeof href !== 'string' || href.trim() === '') {
      continue;
    }

    if (declared !== undefined && declared !== candidate.method.toLowerCase()) {
      continue;
    }

    return { href: sameOriginHref(href, candidate.rel), method: candidate.method };
  }

  throw new HalLinkError(`The query form offers no ${creating ? 'create' : 'update'} action`);
}

/**
 * The body of the write: the form's projected payload, with the name and the visibility the
 * dialog decides written over it. Everything else the payload carries is what the API
 * projected from the view's own settings, so a new query opens exactly as the view looked.
 */
function saveBody(form:HalResourceShape, options:SaveQueryOptions, creating:boolean):Record<string, unknown> {
  const payload = extractEmbedded<Record<string, unknown>>(form, 'payload');
  const body:Record<string, unknown> = { ...payload };
  const name = options.name ?? nameOf(payload);

  if (name !== undefined) {
    body.name = name;
  }

  // A creation opens private unless the caller says otherwise, the state the replaced dialog
  // showed when it was opened; a write to a saved query keeps the visibility it already has
  // rather than stating one the caller never chose, so a shared query cannot become private
  // by omission.
  const visibility = options.publicQuery
    ?? (creating ? false : booleanField(payload, 'public') ?? booleanField(options.query, 'public'));

  if (visibility !== undefined) {
    body.public = visibility;
  }

  return body;
}

export interface UseSaveQueryResult {
  // A function type rather than a method: it is destructured and called on its own, which the
  // repository's `unbound-method` lint rule rejects for method signatures.
  save:(options:SaveQueryOptions) => Promise<HalResourceShape>;
  isSaving:boolean;
}

/**
 * The save, wrapped in the view's own mutation so that a caller gets the running state and
 * the cache the save invalidates without composing either itself. Only the resources a save
 * makes stale are refetched: the query form, whose actions depend on the saved state, and
 * the saved query itself.
 */
export function useSaveQuery():UseSaveQueryResult {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: (options:SaveQueryOptions) => saveQuery(options),
    onSuccess: (saved:HalResourceShape) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.queryForm() });

      const id = documentId(saved);

      if (id !== undefined) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.query(id) });
      }
    },
  });

  return {
    save: (options:SaveQueryOptions) => mutation.mutateAsync(options),
    isSaving: mutation.isPending,
  };
}

/** The named fields of a document, read by key. */
function fieldOf(resource:unknown):Record<string, unknown> {
  return (resource ?? {}) as Record<string, unknown>;
}

/**
 * The name a document carries, when it carries that property at all — an emptied name included.
 *
 * The toolbar title writes the name it was left with, and clearing the field is a name the user chose
 * to store: the empty string therefore has to reach the form and the write, rather than being read as
 * an absence and replaced by the placeholder the form needs from a query that has no name yet.
 */
function nameOf(resource:unknown):string|undefined {
  const value = fieldOf(resource).name;

  return typeof value === 'string' ? value : undefined;
}

/** A boolean field of a document, or `undefined` when it carries none. */
function booleanField(resource:unknown, key:string):boolean|undefined {
  const value = fieldOf(resource)[key];

  return typeof value === 'boolean' ? value : undefined;
}

/** The identifier of a saved document as the cache key expects it, or `undefined` without one. */
function documentId(resource:unknown):string|undefined {
  const value = fieldOf(resource).id;

  if (typeof value === 'string' && value !== '') {
    return value;
  }

  return typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined;
}

// A document to read by key. An array is a list with no named fields, so it is not a
// record even though `typeof` reports it as an object.
function isRecord(value:unknown):value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a rejection is the caller cancelling the request it issued. */
function isAbortError(error:unknown):boolean {
  return (error as { name?:unknown }|null)?.name === 'AbortError';
}

/** The header's id, which is also what the dialog names itself by. */
const MODAL_TITLE_ID = 'spotModalTitle';

/** The name field, which the settings-menu page object fills in by that name. */
const NAME_INPUT_ID = 'save-query-name';

/** The name field's error slot, wired to the field by id. */
const NAME_ERROR_ID = 'save-query-name-error';

const TITLE_KEY = 'js.label_save_as';
const NAME_LABEL_KEY = 'js.modals.label_name';
const CANCEL_KEY = 'js.button_cancel';
const SAVE_KEY = 'js.modals.button_save';
const SAVED_KEY = 'js.notice_successful_create';
const FAILURE_KEY = 'js.hal.error.general';

export interface SaveQueryModalProps {
  open:boolean;
  /** The query the save is based on: its form link and settings are read from it. */
  query?:HalResourceShape;
  /** The settings the view's URL carries. */
  queryProps?:QueryProps;
  // A function type rather than a method: the prop is passed unbound, which the
  // repository's `unbound-method` lint rule rejects for method signatures.
  onClose:() => void;
  onSaved?:(query:HalResourceShape) => void;
}

/**
 * The "Save as" dialog: it asks for a name, saves the query under it and closes.
 *
 * The markup reproduces the Angular dialog class for class, because the settings-menu page
 * object opens the dialog through its `role="dialog"` and `aria-modal="true"` pair, fills in
 * the `save-query-name` field by that name, presses "Save" and then expects the dialog to be
 * gone. Whether the entry is offered at all is the settings menu's decision; this component
 * only renders the dialog it is told to open and performs that one save, whose name lives in
 * component state for the dialog's lifetime and reaches nothing but the API.
 */
export function SaveQueryModal({
  open, query, queryProps, onClose, onSaved,
}:SaveQueryModalProps):ReactElement | null {
  const { t } = useI18n();
  const toast = useToast();
  const { save, isSaving } = useSaveQuery();

  const [name, setName] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);

  /** The id of the save whose answer may still be applied; an older one is discarded. */
  const requestId = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  /** The name field, which takes focus as the dialog opens, as the replaced dialog's `onOpen` did. */
  const nameFieldRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useQueryDialogFocus({ open, initialFocusRef: nameFieldRef });

  // Closing ends the dialog's lifetime: nothing typed, reported or still in flight survives it.
  useEffect(() => {
    if (open) {
      return;
    }

    requestId.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setName('');
    setFieldError(null);
  }, [open]);

  // An unmount is the same boundary: the save is cancelled and its answer discarded.
  useEffect(() => () => {
    requestId.current += 1;
    abortRef.current?.abort();
  }, []);

  if (!open) {
    return null;
  }

  const submit = async():Promise<void> => {
    // A blank name is not a save, and a save already running is not a second one: the replaced dialog
    // refused both in its handler as well as on its button, so neither a stray press nor an implicit
    // form submission can reach the API.
    if (isSaving || name === '') {
      return;
    }

    const sequence = requestId.current + 1;
    requestId.current = sequence;
    abortRef.current?.abort();

    const controller = new AbortController();
    abortRef.current = controller;
    setFieldError(null);

    try {
      const saved = await save({
        query,
        queryProps,
        name,
        signal: controller.signal,
      });

      if (requestId.current !== sequence) {
        return;
      }

      // Reported in the words the API uses for a creation, then handed on before the
      // dialog closes so that the caller can already react to the new query.
      toast.showSuccess(t(SAVED_KEY));
      onSaved?.(saved);
      onClose();
    } catch (error) {
      if (requestId.current !== sequence || isAbortError(error)) {
        return;
      }

      // The API's message states the refusal; anything else — a missing link, an
      // unreadable answer — is reported with the translated fallback. The dialog stays
      // open with what was typed so that it can be corrected, and nothing navigates.
      const fallback = t(FAILURE_KEY);
      setFieldError(messageFor(error, fallback));
      toast.showApiError(error, fallback);
    }
  };

  const handleSubmit = (event:FormEvent<HTMLFormElement>):void => {
    event.preventDefault();
    void submit();
  };

  const handleKeyDown = (event:KeyboardEvent<HTMLFormElement>):void => {
    if (event.key === 'Escape' && !isSaving) {
      onClose();
    }
  };

  // The dialog is teleported into the page-wide overlay rather than rendered where the settings menu
  // sits: the replaced dialogs are portalled by `OpModalService` the same way, and the overlay — not
  // the toolbar item that opens the dialog — is what carries the backdrop, the centring and the
  // scroll containment, and keeps the dialog on screen where the toolbar item is hidden.
  return createPortal(
    <div className={DIALOG_OVERLAY_CLASSES}>
      <form
        ref={dialogRef}
        className="spot-modal loading-indicator--location"
        name="modalSaveForm"
        data-indicator-name="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={MODAL_TITLE_ID}
        aria-busy={isSaving}
        // The server owns the validation messages: the browser must not answer an empty
        // name with a bubble of its own before the API's own message can be shown.
        noValidate
        onSubmit={handleSubmit}
        onKeyDown={handleKeyDown}
      >
        <h1 id={MODAL_TITLE_ID} className="spot-modal--header">{t(TITLE_KEY)}</h1>

        <div className="spot-divider" />

        <div className="spot-modal--body spot-container">
          <div className="form--field -required">
            <label className="form--label -bold" htmlFor={NAME_INPUT_ID}>
              {t(NAME_LABEL_KEY)}
            </label>
            <div className="form--field-container">
              <div className="form--text-field-container">
                <input
                  ref={nameFieldRef}
                  id={NAME_INPUT_ID}
                  className="form--text-field"
                  type="text"
                  name={NAME_INPUT_ID}
                  value={name}
                  autoComplete="off"
                  autoFocus
                  aria-invalid={fieldError !== null}
                  aria-describedby={fieldError === null ? undefined : NAME_ERROR_ID}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
            </div>
            {fieldError === null
              ? null
              : (
                <div className="form--field-errors" id={NAME_ERROR_ID}>
                  <span className="form--validation-error">{fieldError}</span>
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
              {t(CANCEL_KEY)}
            </button>
            {/* Disabled on a blank name as well as while a save runs, as the replaced dialog was
                (`isBusy || !queryName`). A name the API refuses for another reason still reaches the
                server, so its own message is what the user reads. */}
            <button
              type="submit"
              className="button button_no-margin -primary -with-icon icon-save spot-action-bar--action"
              disabled={isSaving || name === ''}
            >
              {t(SAVE_KEY)}
            </button>
          </div>
        </div>
      </form>
    </div>,
    document.body,
  );
}
