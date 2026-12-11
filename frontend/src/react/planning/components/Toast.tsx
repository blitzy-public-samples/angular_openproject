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
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
} from 'react';
import type { CSSProperties, ReactElement, ReactNode } from 'react';
import { useI18n } from '../i18n/useI18n';
import { isHalApiError, messageFor } from '../api/errors';

export type ToastType = 'success' | 'error' | 'info';

export interface ToastMessage {
  id:number;
  type:ToastType;
  message:string;
  fieldErrors?:string[];
}

/**
 * The reporting interface a planning view uses. Message text is always the API's own wording: a view reports
 * what a request returned and never composes a sentence of its own.
 */
export interface ToastApi {
  show(message:string, type:ToastType):void;
  showSuccess(message:string):void;

  /** A refusal, with the field messages the API returned alongside its headline. */
  showError(message:string, fieldErrors?:string[]):void;

  /** A notice: a message the user has to read although nothing failed. */
  showNotice(message:string):void;

  showApiError(error:unknown, fallback?:string):void;
  dismiss(id:number):void;
}

export interface ToastProviderProps {
  children:ReactNode;
}

/** The close glyph, copied from `@openproject/octicons-angular`'s `xIconData` rather than imported from it. */
const CLOSE_ICON_VIEW_BOX = '0 0 16 16';
const CLOSE_ICON_PATH = 'M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.749.749 0 0 1 1.275.326.75.75 0 0 1-.215.734L9.06 8l3.22 3.22a.749.749 0 0 1-.326 1.275.75.75 0 0 1-.734-.215L8 9.06l-3.22 3.22a.75.75 0 0 1-1.042-.018.75.75 0 0 1-.018-1.042L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06';

/** The size and alignment the Angular icon carries at `size="small"` (16px), applied through CSS. */
const CLOSE_ICON_STYLE:CSSProperties = {
  display: 'inline-block',
  verticalAlign: 'text-bottom',
  overflow: 'visible',
  width: '16px',
  height: '16px',
};

/**
 * How long a success toast stands before it takes itself off the page: the delay the Angular toaster's `add`
 * passes to its own timer. That timer runs only while the `autoHidePopups` user preference is on, and the
 * preference is served by `GET /api/v3/configuration`, an endpoint the planning views do not call, so this
 * constant stands in for the preference's on-by-default value. A user who turned the preference off still
 * sees a success dismiss itself here, which is the one accepted difference from the Angular toaster.
 */
const AUTO_DISMISS_MS = 5000;

/**
 * The toast types a new toast takes off the page: the Angular toaster's `removeOnAdd` list, without
 * `loading`, which that toaster raises while a request runs and this provider never raises. An `info` notice
 * stacks instead of being replaced, since it reports a standing condition, not the outcome of one action.
 */
const REPLACED_ON_ADD:readonly ToastType[] = ['success', 'error'];

const ToastContext = createContext<ToastApi | null>(null);

/**
 * Holds the toasts of one mounted planning view in state only — nothing is persisted or logged and no message
 * outlives the view — and reports them through the markup the server-rendered pages carry, so a feature spec
 * finds a message where it always has.
 */
export function ToastProvider({ children }:ToastProviderProps):ReactElement {
  const { t } = useI18n();
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const nextId = useRef(0);
  // The pending auto-dismiss of each success toast, keyed by the id of the toast it removes, so the timer,
  // the close control and a later push all clear the same timer.
  const dismissTimers = useRef(new Map<number, number>());

  // Releases every timer this mount scheduled, so a view that goes away leaves nothing to fire into a tree
  // that is no longer mounted.
  useEffect(() => {
    const timers = dismissTimers.current;

    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const cancelAutoDismiss = useCallback((id:number):void => {
    const timer = dismissTimers.current.get(id);

    if (timer !== undefined) {
      window.clearTimeout(timer);
      dismissTimers.current.delete(id);
    }
  }, []);

  const dismiss = useCallback((id:number):void => {
    cancelAutoDismiss(id);
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, [cancelAutoDismiss]);

  const push = useCallback((message:string, type:ToastType, fieldErrors?:string[]):void => {
    nextId.current += 1;
    const toast:ToastMessage = fieldErrors === undefined
      ? { id: nextId.current, type, message }
      : {
        id: nextId.current, type, message, fieldErrors,
      };

    // A new toast replaces the standing ones of the categories the toaster clears, so a success reports the
    // action that resolved a failure instead of leaving the failure beneath it. Only a success is ever
    // scheduled and every push removes the standing successes, so every pending timer belongs to a toast this
    // push removes: they are all cancelled before the next list is set.
    dismissTimers.current.forEach((timer) => window.clearTimeout(timer));
    dismissTimers.current.clear();

    setToasts((current) => [toast, ...current.filter((existing) => !REPLACED_ON_ADD.includes(existing.type))]);

    if (type === 'success') {
      dismissTimers.current.set(toast.id, window.setTimeout(() => {
        dismiss(toast.id);
      }, AUTO_DISMISS_MS));
    }
  }, [dismiss]);

  const show = useCallback((message:string, type:ToastType):void => {
    push(message, type);
  }, [push]);

  const showSuccess = useCallback((message:string):void => {
    push(message, 'success');
  }, [push]);

  const showError = useCallback((message:string, fieldErrors?:string[]):void => {
    push(message, 'error', fieldErrors);
  }, [push]);

  const showNotice = useCallback((message:string):void => {
    push(message, 'info');
  }, [push]);

  const showApiError = useCallback((error:unknown, fallback = ''):void => {
    const message = messageFor(error, fallback);

    // A single HAL error's field message is the headline itself — only the attribute comes from its `details`
    // relation — and the page must print that message once, so the entries repeating it are dropped.
    const fieldErrors = isHalApiError(error)
      ? error.errors
        .map((fieldError) => fieldError.message)
        .filter((value) => value.trim() !== '' && value !== message)
      : [];

    push(message, 'error', fieldErrors.length > 0 ? fieldErrors : undefined);
  }, [push]);

  // Every member is a stable callback, so a consumer of the hook is not re-rendered by the
  // provider's own state change and can safely list `useToast()`'s result in a dependency array.
  const api = useMemo<ToastApi>(
    () => ({
      show, showSuccess, showError, showNotice, showApiError, dismiss,
    }),
    [show, showSuccess, showError, showNotice, showApiError, dismiss],
  );

  return (
    <ToastContext.Provider value={api}>
      {/* The wrapper carries the stylesheet's page-level positioning, so it is rendered only
          once there is a toast to show rather than as an empty overlay above the view. */}
      {toasts.length > 0
        ? (
          <div className="op-toast--wrapper">
            <div className="op-toast--casing">
              {toasts.map((toast) => (
                <ToastItem
                  key={toast.id}
                  toast={toast}
                  closeLabel={t('js.close_popup_title')}
                  onDismiss={dismiss}
                />
              ))}
            </div>
          </div>
        )
        : null}
      {children}
    </ToastContext.Provider>
  );
}

/**
 * Called outside a {@link ToastProvider} it throws rather than swallowing the message, which a no-op would
 * hide behind a missing provider.
 */
export function useToast():ToastApi {
  const api = useContext(ToastContext);

  if (api === null) {
    throw new Error('useToast must be called inside a ToastProvider');
  }

  return api;
}

interface ToastItemProps {
  toast:ToastMessage;
  closeLabel:string;
  onDismiss:(id:number) => void;
}

/**
 * One toast, in the markup the Rails feature specs select on: `.op-toast` with its `-success`, `-error` or
 * `-info` modifier, the content region that announces the message, the field messages of a refusal and a
 * close control that removes the node rather than hiding it. Message and field messages render as text
 * children, so a value that looks like markup stays literal.
 */
function ToastItem({ toast, closeLabel, onDismiss }:ToastItemProps):ReactElement {
  const fieldErrors = toast.type === 'error' ? toast.fieldErrors ?? [] : [];

  return (
    <div className={`op-toast -${toast.type}`} tabIndex={0}>
      <div className="op-toast--content" role="alert" aria-atomic="true">
        <p>
          <span>{toast.message}</span>
        </p>
        <div>
          {fieldErrors.length > 0
            ? (
              <ul className="op-toast--errors">
                {fieldErrors.map((fieldError, index) => <li key={index}>{fieldError}</li>)}
              </ul>
            )
            : null}
        </div>
        {/* `title` and `aria-label` both carry the label: the specs close a toast through either. */}
        <button
          type="button"
          className="spot-link op-toast--close"
          title={closeLabel}
          aria-label={closeLabel}
          onClick={() => onDismiss(toast.id)}
        >
          <svg
            viewBox={CLOSE_ICON_VIEW_BOX}
            style={CLOSE_ICON_STYLE}
            fill="currentColor"
            aria-hidden="true"
            focusable="false"
          >
            <path d={CLOSE_ICON_PATH} />
          </svg>
        </button>
      </div>
    </div>
  );
}
