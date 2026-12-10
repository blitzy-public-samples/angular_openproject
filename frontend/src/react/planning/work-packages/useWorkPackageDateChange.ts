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

import { useCallback, useState } from 'react';
import { apiPatch, apiPost } from '../api/client';
import { HalClientError, isHalApiError, messageFor } from '../api/errors';
import type { HalApiError, HalApiFieldError, HalLinkError } from '../api/errors';
import { extractEmbedded } from '../api/hal';
import type { HalResourceShape } from '../api/hal';
import { workPackageFormPath, workPackagePath } from '../api/endpoints';
import { useMutation, useQueryClient } from '../state/QueryProvider';
import { queryKeys } from '../state/keys';
import { useI18n } from '../i18n/useI18n';
import { buildWorkPackagePayload, readValidationErrors } from './useWorkPackageForm';
import type { WorkPackageChangeValues } from './useWorkPackageForm';

/*
 * The write half of the one optimistic path the calendar and the team planner
 * share: a drag, a resize, a drop from the add-existing pane and an assignee
 * change all arrive here and nowhere else.
 *
 * A change is written in an order that is the guarantee. The work package form
 * endpoint projects it first, because that projection is the only place the API
 * states whether the change is acceptable; a refused projection ends the call with
 * nothing written, and an accepted one is patched with the payload the form itself
 * projected, which is what keeps a relation a relation and a date an attribute. A
 * PATCH is therefore never issued for a change the API has already rejected.
 *
 * The cache is the view's model of the work package, so the change is applied to
 * it before the server answers and the document it replaced is held until the
 * answer arrives: a failure puts exactly that document back, and the message the
 * API sent travels to the caller, which is what shows it. Nothing is painted and
 * nothing is recorded here — the journal and the version bump the API writes in
 * its own transaction remain the only record a change has.
 *
 * No token, cookie or stored value is read: requests travel through
 * `../api/client`, which reads the page's CSRF token per request, and the only two
 * addresses used are the form and the patch builders of `../api/endpoints`.
 */

/**
 * A change the work package form refused.
 *
 * The form answers `200` even when it will not accept a change and reports why per
 * attribute, so a refusal is a decided outcome rather than a transport failure and
 * travels as its own error, carrying the messages it reported. The PATCH that
 * would have followed is never sent.
 */
export class WorkPackageValidationError extends Error {
  readonly name = 'WorkPackageValidationError';

  readonly errors:HalApiFieldError[];

  constructor(errors:HalApiFieldError[]) {
    super(refusalDiagnosticOf(errors));
    this.errors = [...errors];
    // Keeps `instanceof` working once the class is transpiled to a plain function.
    Object.setPrototypeOf(this, WorkPackageValidationError.prototype);
  }
}

/** Every failure this path reports to its caller. */
type DateChangeFailure = HalApiError|HalClientError|HalLinkError|WorkPackageValidationError;

/** One date change, as the view that handled the interaction computed it. */
export interface WorkPackageDateChangeInput {
  /** The work package the change belongs to. */
  workPackageId:string|number;
  /**
   * The values the view changed: dates, duration and the assignee.
   *
   * They are the view's own reading of what the user did, never re-derived here
   * from the DOM or from the event the calendar library reported.
   */
  changes:WorkPackageChangeValues;
  /**
   * The values to return to when the work package is not in the cache.
   *
   * The view already holds what it rendered, so a rollback never depends on the
   * API having answered a read these views do not perform. This hook reports the
   * absence of a cached document through `revertedTo` and leaves the restore to
   * the caller that has these values.
   */
  previous?:WorkPackageChangeValues;
  /** The version the change is based on. Read from the cache when absent. */
  lockVersion?:unknown;
}

export interface UseWorkPackageDateChangeOptions {
  /**
   * The project the view renders in.
   *
   * Both addresses this path uses name the work package by its own id, so the
   * project selects nothing on the wire today; it is carried because the views
   * hold it and because a project-scoped form address would belong here rather
   * than in each view.
   */
  projectId?:string|number|null;
  /** Called once a change failed, with the typed failure and the message to show. */
  onError?:(error:DateChangeFailure, message:string) => void;
  /** Called once a change succeeded, with the work package the API answered with. */
  onSuccess?:(workPackage:HalResourceShape) => void;
}

export interface UseWorkPackageDateChangeResult {
  /**
   * Validate the change and, only if the form accepts it, patch it.
   *
   * The cache has already been restored when the returned promise rejects, so a
   * caller may put its own rendering back and show the message; the rejection is
   * never swallowed here, because only the caller knows what it has to undo.
   */
  changeDates(input:WorkPackageDateChangeInput):Promise<HalResourceShape>;
  isPending:boolean;
  error:DateChangeFailure|null;
  /** The message to show for `error`, or `null` before anything failed. */
  errorMessage:string|null;
  /** The field messages the API or the form reported for the failure. */
  fieldErrors:HalApiFieldError[];
  /** The document the cache held before the optimistic write, or `null`. */
  revertedTo:HalResourceShape|null;
  reset():void;
}

/** What putting the cache back needs, once the view has already shown the change. */
interface DateChangeContext {
  key:readonly unknown[];
  snapshot:WorkPackageDocument|undefined;
}

/** A work package as the cache holds it: its relations plus the version it is at. */
interface WorkPackageDocument extends HalResourceShape {
  lockVersion?:unknown;
}

/** A failure held as one value, so one reset clears all of it. */
interface DateChangeFailureState {
  error:DateChangeFailure|null;
  fieldErrors:HalApiFieldError[];
  errorMessage:string|null;
  revertedTo:HalResourceShape|null;
}

const EMPTY_FAILURE:DateChangeFailureState = {
  error: null,
  fieldErrors: [],
  errorMessage: null,
  revertedTo: null,
};

/**
 * The work packages collection family, taken from the key factory so that its
 * kind token is spelled in one place only.
 *
 * A single collection key carries its parameters in the later segments, and keys
 * match by prefix, so the first two segments are what identify the family
 * whatever a view asked for.
 */
/**
 * The work package collections this path keeps in step with the document it wrote: every key under the
 * first two segments of `queryKeys.workPackages()`, whatever parameters a list was read with. Exported
 * because a page whose list has neither issued the write nor been re-mounted still has to re-read it.
 */
export const WORK_PACKAGES_FAMILY_KEY = queryKeys.workPackages().slice(0, 2);

/**
 * The optimistic write path of the planning views.
 *
 * Everything it needs to know travels in the input, so the caller keeps ownership
 * of the interaction it handled and of what to show when the change fails: this
 * hook writes, restores and reports, and paints nothing.
 */
export function useWorkPackageDateChange(
  options:UseWorkPackageDateChangeOptions = {},
):UseWorkPackageDateChangeResult {
  const queryClient = useQueryClient();
  const { t } = useI18n();
  const [failure, setFailure] = useState<DateChangeFailureState>(EMPTY_FAILURE);

  const mutationFn = useCallback(async (input:WorkPackageDateChangeInput):Promise<HalResourceShape> => {
    const cached = readableDocument(queryClient.getQueryData(queryKeys.workPackage(input.workPackageId)));

    /*
     * The version the change is based on: the caller's value first, the cached
     * document's second. A change whose version is unknown still travels, with the
     * key left absent, because the API is the one that decides whether a change can
     * be applied and no single work package read belongs to these views' endpoint
     * set — so nothing is fetched to find a version here either.
     */
    const lockVersion = input.lockVersion ?? cached?.lockVersion;

    // The form projects the change against the document the cache holds, which is
    // what tells the payload builder whether a value travels as a relation.
    const formBody = buildWorkPackagePayload({ lockVersion, reference: cached, values: input.changes });
    const form = readableDocument(
      await apiPost<HalResourceShape>(workPackageFormPath(input.workPackageId), formBody),
    );

    // A form answer that is not a document is a failure of this path, not a
    // refused change: it is reported as a typed error instead of being read for
    // relations that cannot be there.
    if (form === undefined) {
      throw new HalClientError('The work package form answered with no document.');
    }

    // A refused change stops here. Nothing has been written, and the patch below is
    // never reached — the guarantee this path exists for.
    const validationErrors = readValidationErrors(form);

    if (validationErrors.length > 0) {
      throw new WorkPackageValidationError(validationErrors);
    }

    // Patch what the form projected rather than what the cache held, the way the
    // Angular changeset patches the form's own payload: the projection is the
    // document the API has just accepted, so the body carries the values it
    // validated and nothing else.
    const projection = extractEmbedded<HalResourceShape>(form, 'payload');
    const patchBody = buildWorkPackagePayload({ lockVersion, reference: projection, values: input.changes });

    return apiPatch<HalResourceShape>(workPackagePath(input.workPackageId), patchBody);
  }, [queryClient]);

  const onMutate = useCallback(async (input:WorkPackageDateChangeInput):Promise<DateChangeContext> => {
    const key = queryKeys.workPackage(input.workPackageId);

    // Cancelled first: a read already in flight would otherwise settle after the
    // optimistic write and put the old dates back before the answer arrives.
    await queryClient.cancelQueries({ queryKey: key });

    const snapshot = readableDocument(queryClient.getQueryData(key));

    // The event can render where the user put it while the server decides. A
    // document that is not cached is not invented here; the answer fills it in.
    if (snapshot !== undefined) {
      queryClient.setQueryData(key, { ...snapshot, ...definedEntries(input.changes) });
    }

    return { key, snapshot };
  }, [queryClient]);

  const mutation = useMutation<
    HalResourceShape,
    DateChangeFailure,
    WorkPackageDateChangeInput,
    DateChangeContext
  >({
    mutationFn,
    onMutate,
    onSuccess: (saved, input) => {
      queryClient.setQueryData(queryKeys.workPackage(input.workPackageId), saved);
      options.onSuccess?.(saved);
    },
    onError: (error, _input, context) => {
      // Exactly the document the optimistic write replaced is put back. When the
      // cache held none, `revertedTo` stays null and the caller restores the values
      // it rendered, which it still holds in the input's `previous`.
      if (context?.snapshot !== undefined) {
        queryClient.setQueryData(context.key, context.snapshot);
      }

      const fieldErrors = fieldErrorsOf(error);
      const message = failureMessage(error, t('js.error.internal'));

      setFailure({
        error,
        fieldErrors,
        errorMessage: message,
        revertedTo: context?.snapshot ?? null,
      });
      options.onError?.(error, message);
    },
    onSettled: (_saved, _error, input) => {
      // The work package the change belongs to, and the collection family a
      // calendar or planner list renders from, both describe the work package this
      // path has just written.
      void queryClient.invalidateQueries({ queryKey: queryKeys.workPackage(input.workPackageId) });
      void queryClient.invalidateQueries({ queryKey: WORK_PACKAGES_FAMILY_KEY });
    },
    // Explicit, even though the per-mount client already defaults to it: a refused
    // or failed write is reported to the caller, never repeated behind its back.
    retry: false,
  });

  const { mutateAsync, isPending, reset: resetMutation } = mutation;

  /**
   * Write one change.
   *
   * Resolves with the work package the API saved. Rejects with the typed failure
   * once the cache has already been restored, so a caller may `catch`, put its own
   * rendering back and show the message; this hook never swallows that rejection.
   */
  const changeDates = useCallback(async (input:WorkPackageDateChangeInput):Promise<HalResourceShape> => {
    setFailure(EMPTY_FAILURE);

    const saved = await mutateAsync(input);

    return saved;
  }, [mutateAsync]);

  /** Forget the last failure, on both sides of the mutation. */
  const reset = useCallback(():void => {
    setFailure(EMPTY_FAILURE);
    resetMutation();
  }, [resetMutation]);

  return {
    changeDates,
    isPending,
    error: failure.error,
    errorMessage: failure.errorMessage,
    fieldErrors: failure.fieldErrors,
    revertedTo: failure.revertedTo,
    reset,
  };
}

/**
 * The document the cache holds at a key, when there is one to read.
 *
 * The cache is untyped at runtime, so a value that is not an object — a primitive
 * or a list seeded by mistake — reads as absent rather than being read field by
 * field.
 */
function readableDocument(value:unknown):WorkPackageDocument|undefined {
  return isRecord(value) ? value : undefined;
}

/**
 * The values that were actually changed.
 *
 * `undefined` means "not changed", so it is dropped rather than spread over the
 * cached document, where it would erase a value the view still renders. An explicit
 * `null` is a change that clears a field and is kept.
 */
function definedEntries(values:WorkPackageChangeValues):Record<string, unknown> {
  const entries:[string, unknown][] = [
    ['startDate', values.startDate],
    ['dueDate', values.dueDate],
    ['duration', values.duration],
    ['date', values.date],
    ['assignee', values.assignee],
  ];
  const defined:Record<string, unknown> = {};

  entries.forEach(([key, value]) => {
    if (value !== undefined) {
      defined[key] = value;
    }
  });

  return defined;
}

/** The field messages a failure carries: the API's own, or the form's refusal. */
function fieldErrorsOf(error:DateChangeFailure):HalApiFieldError[] {
  if (error instanceof WorkPackageValidationError || isHalApiError(error)) {
    return [...error.errors];
  }

  return [];
}

/**
 * The message to show for a failure.
 *
 * An API failure carries the API's own text. A refusal carries no single message,
 * so the field messages the form reported stand in for one. Anything else falls
 * back to the same internal-error key the Angular notification service uses, so no
 * English text is written into this module and no translation key is added.
 */
function failureMessage(error:DateChangeFailure, fallback:string):string {
  if (error instanceof WorkPackageValidationError) {
    const messages = refusalMessagesOf(error.errors);

    if (messages.length > 0) {
      return messages.join('\n');
    }
  }

  return messageFor(error, fallback);
}

/** The diagnostic a refusal carries: the messages the form reported. */
function refusalDiagnosticOf(errors:HalApiFieldError[]):string {
  const messages = refusalMessagesOf(errors);

  return messages.length > 0 ? messages.join('\n') : 'The work package form refused the change.';
}

/** The messages of a refusal that carry text, in the order the form wrote them. */
function refusalMessagesOf(errors:HalApiFieldError[]):string[] {
  return errors
    .map((fieldError) => fieldError.message)
    .filter((message) => message.trim() !== '');
}

// A document to read by key. A list has no named fields, so it is not a record even
// though `typeof` reports it as an object.
function isRecord(value:unknown):value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
