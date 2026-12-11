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

import { useCallback, useEffect, useRef, useState } from 'react';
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
 * nothing written, and an accepted one is patched with the payload the change itself
 * describes, the projection being the document that decides whether a value travels
 * as a relation — which is what keeps a relation a relation and a date an attribute.
 * A PATCH is therefore never issued for a change the API has already rejected. A
 * projection that states a date other than the one asked for is the schedule the API
 * accepted the change under, not a refusal of it: whether the change happened is read
 * off the answer to the patch, which is the work package the server now holds.
 *
 * The cache entry this path owns is written before the server answers and the document it replaced is
 * held until the answer arrives: a failure puts exactly that document back and reports the values the
 * work package is back at. The views render the work package from their collection lists, though, and
 * no per-work-package entry exists until this path writes one — so the rollback a user sees is the
 * caller's own `revert()` of the gesture it drew, plus the values reported here, and a cached document
 * is restored whenever there is one. Nothing is painted and nothing is recorded here — the journal and
 * the version bump the API writes in its own transaction remain the only record a change has.
 *
 * No token, cookie or stored value is read: requests travel through
 * `../api/client`, which reads the page's CSRF token per request, and the only two
 * addresses used are the form and the patch builders of `../api/endpoints`.
 */

/** Every value a change may ask for, in the order a payload carries them. */
const CHANGE_ATTRIBUTES = ['startDate', 'dueDate', 'duration', 'date', 'assignee'] as const;

/**
 * The attributes the server schedules for itself.
 *
 * A work package that is scheduled automatically derives these from its predecessors, its children and
 * the calendar's own working days, so an answer may state a date the change asked for as the schedule
 * that work package can actually hold. That is the change applied, and the view then draws the dates the
 * server chose; it is not a change the API left where it was.
 */
const SCHEDULE_ATTRIBUTES:readonly ChangeAttribute[] = ['startDate', 'dueDate', 'duration', 'date'];

type ChangeAttribute = typeof CHANGE_ATTRIBUTES[number];

/**
 * The header a change the API answered without applying is reported under.
 *
 * The save path already has a header for "this work package did not save, and here is what": the
 * values the answer did not carry follow it, so the report names what the server kept instead of what
 * the user asked for, and says nothing about permissions — a schedule the server derives is a
 * constraint of its own, never a restriction on the user. The other key this could read,
 * `js.error.cannot_save_changes_with_message`, wraps a sentence the API sent in that very answer, and a
 * save the server recorded around a date it derives carries no message of its own; filling its
 * placeholder would put text of this module's own into a sentence a locale supplies. Both keys are in
 * the global bundle, so no key is added by this module.
 */
const NOT_APPLIED_KEY = 'js.label_validation_error';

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

/**
 * A change the API answered without applying.
 *
 * The form answers `200` and the patch that follows it answers `200` as well, and the document that
 * comes back describes the work package as the server holds it now. Saving it can therefore move it
 * again: a work package whose predecessors schedule it is rescheduled on save, and a date a constraint
 * pulls back comes back at the older value. The values the change altered are read out of that document,
 * and one it does not carry makes the change a failure — so the event returns to where the user found it
 * instead of staying where it was dropped while the server kept the earlier dates. A value the change did
 * not alter is the server's to re-derive, and an answer that rescheduled it is still the change applied.
 */
export class WorkPackageChangeNotAppliedError extends Error {
  readonly name = 'WorkPackageChangeNotAppliedError';

  /** The values the change altered that the answer did not carry, named as the change names them. */
  readonly attributes:string[];

  constructor(attributes:string[]) {
    super(notAppliedDiagnosticOf(attributes));
    this.attributes = [...attributes];
    // Keeps `instanceof` working once the class is transpiled to a plain function.
    Object.setPrototypeOf(this, WorkPackageChangeNotAppliedError.prototype);
  }
}

/** Every failure this path reports to its caller. */
type DateChangeFailure =
  |HalApiError
  |HalClientError
  |HalLinkError
  |WorkPackageValidationError
  |WorkPackageChangeNotAppliedError;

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
   * The values the work package had before the change, as the view read them off the document it
   * rendered.
   *
   * The views draw the work package from their collection lists, so there is usually no
   * per-work-package cache entry to restore and the rollback a user sees is the caller's own
   * `revert()` of the gesture. These are the values such a failure reports through `revertedValues`
   * when there was no cached document to read them from, so a caller that has to put a cell back does
   * not have to keep a second copy of what it rendered. `changeValuesOf` reads them off the document.
   *
   * They are also the baseline the applied-change rule compares the change against: a value here that
   * the change asks for unchanged may be re-derived by the server, because a gesture names the values it
   * drew rather than only the one it moved. A value left out here states no baseline, and then the
   * change's value has to come back as it was asked for.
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
   * Validate the change and, only if the form accepts it and the answer carries it, report it saved.
   *
   * The cache has already been restored when the returned promise rejects, so a
   * caller may put its own rendering back and show the message; the rejection is
   * never swallowed here, because only the caller knows what it has to undo. An
   * answer that kept a value the change altered rejects the same way as a refusal: the
   * change did not happen, whatever the status code said.
   */
  changeDates(input:WorkPackageDateChangeInput):Promise<HalResourceShape>;
  isPending:boolean;
  error:DateChangeFailure|null;
  /** The message to show for `error`, or `null` before anything failed. */
  errorMessage:string|null;
  /** The field messages the API or the form reported for the failure. */
  fieldErrors:HalApiFieldError[];
  /**
   * The values the work package is back at after a failure, or `null` before anything failed.
   *
   * Read from the cache document the failure restored when the cache held one, and from the input's
   * `previous` when it held none. The visible rollback is the caller's, which owns the gesture it drew;
   * these are the values it puts back when it keeps no copy of its own.
   */
  revertedValues:WorkPackageChangeValues|null;
  reset():void;
}

/** What putting the cache back needs, once the view has already shown the change. */
interface DateChangeContext {
  key:readonly unknown[];
  snapshot:WorkPackageDocument|undefined;
  /** The values the caller rendered, for a failure the cache held no document to restore. */
  previous:WorkPackageChangeValues|undefined;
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
  revertedValues:WorkPackageChangeValues|null;
}

const EMPTY_FAILURE:DateChangeFailureState = {
  error: null,
  fieldErrors: [],
  errorMessage: null,
  revertedValues: null,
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

  /*
   * The one controller this mount's writes are cancelled by.
   *
   * A write outlives the render that started it, so it is not the mutation function's to own: the
   * controller is created with the mount and aborted in the cleanup that runs when the view goes
   * away, so a form or a patch still in flight is stopped instead of resolving into a tree that is
   * being unmounted. TanStack Query supplies no signal to a mutation function, which is why the
   * signal is the hook's own.
   */
  const inFlight = useRef<AbortController|null>(null);

  useEffect(() => {
    const controller = new AbortController();
    inFlight.current = controller;

    return () => {
      inFlight.current = null;
      controller.abort();
    };
  }, []);

  const mutationFn = useCallback(async (input:WorkPackageDateChangeInput):Promise<HalResourceShape> => {
    // Read per write rather than closed over: the controller belongs to the mount, and a write that
    // travels after the view has gone finds nothing to travel with.
    const signal = inFlight.current?.signal;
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
      await apiPost<HalResourceShape>(workPackageFormPath(input.workPackageId), formBody, { signal }),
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

    // Patch the values the change asked for, in the body the Angular changeset sent: the form's
    // projection is the reference that decides whether a value travels as a relation, so the body
    // carries the change the user made and nothing else. The projection is not the thing that says
    // whether the change happened — it may state a schedule the server derived, or none of its own for
    // a work package whose children hold its dates — and the answer to this patch is.
    const projection = extractEmbedded<HalResourceShape>(form, 'payload');

    const patchBody = buildWorkPackagePayload({ lockVersion, reference: projection, values: input.changes });
    const saved = await apiPatch<HalResourceShape>(workPackagePath(input.workPackageId), patchBody, { signal });

    // The answer is the work package as the server holds it now, which is not always
    // the work package that was asked for: a save reschedules a work package by its
    // predecessors and a constraint can pull a date back. A value the change altered
    // that the answer does not carry did not happen, whatever the status code said; a
    // value the change left alone may come back on the date the server derived instead.
    throwUnlessApplied(saved, input.changes, input.previous);

    return saved;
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
      queryClient.setQueryData(key, optimisticallyChanged(snapshot, input.changes));
    }

    // The values the caller rendered travel with the write, so a failure the cache held no document for
    // can still report what the work package is back at.
    return { key, snapshot, previous: input.previous };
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
      // Exactly the document the optimistic write replaced is put back. A view that renders the work
      // package from its collection list had none cached, which is why the values the work package is
      // back at are reported as well: the gesture itself is the caller's to undo.
      if (context?.snapshot !== undefined) {
        queryClient.setQueryData(context.key, context.snapshot);
      }

      // A write this mount cancelled on its way out is not a failure: the tree that showed it is
      // going away, so nothing is written into it — no state, no message, no callback. The restore
      // above stays, because a client that outlives the unmount renders from it.
      if (isCancellation(error)) {
        return;
      }

      const fieldErrors = fieldErrorsOf(error);
      const message = failureMessage(error, {
        generic: t('js.error.internal'),
        notApplied: t(NOT_APPLIED_KEY),
      });

      setFailure({
        error,
        fieldErrors,
        errorMessage: message,
        revertedValues: revertedValuesOf(context),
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
   * A write the view's disconnect cancelled rejects with the transport's `AbortError`
   * and reports nothing, which `isCancellation` is there to tell apart.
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
    revertedValues: failure.revertedValues,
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
 * Whether a rejection is a cancellation rather than a failure.
 *
 * The transport rethrows a cancelled request untouched, so `AbortError` is the one name that tells a
 * write the view no longer wants apart from one the API refused. A caller reads it to leave a gesture
 * exactly where it is: nothing failed, the view that showed it is going away.
 */
export function isCancellation(error:unknown):boolean {
  return (error as { name?:unknown }|null)?.name === 'AbortError';
}

/**
 * The values a change can make, read off a document.
 *
 * The dates, the duration and the milestone date are the document's own attributes, and the assignee is
 * the href it publishes — the `assignee` relation of a work package, or the object a collection element
 * carries at its top level. Only what the document states is returned: a value it says nothing about is
 * absent, and a cleared one stays `null`. Nothing is invented, so a caller can hand this document it
 * rendered and pass the result back as `previous`.
 */
export function changeValuesOf(document:unknown):WorkPackageChangeValues {
  if (!isRecord(document)) {
    return {};
  }

  const values:WorkPackageChangeValues = {};

  CHANGE_ATTRIBUTES.forEach((attribute) => {
    if (attribute === 'assignee') {
      const assignee = assigneeHrefOf(document);

      if (assignee !== undefined) {
        values.assignee = assignee === null ? null : { href: assignee };
      }

      return;
    }

    const value = textOf(document[attribute]);

    if (value !== undefined) {
      values[attribute] = value;
    }
  });

  return values;
}

/**
 * The values the work package is back at after a failure.
 *
 * The restored document is the truth when the cache held one. When it held none there is nothing to
 * read, and the values the caller passed as `previous` — what it rendered before the gesture — are what
 * the work package is back at. `null` when neither exists.
 */
function revertedValuesOf(context:DateChangeContext|undefined):WorkPackageChangeValues|null {
  if (context?.snapshot !== undefined) {
    return changeValuesOf(context.snapshot);
  }

  return context?.previous ?? null;
}

/**
 * The document with a change applied where a work package carries it.
 *
 * The dates, the duration and the milestone date are the document's own attributes. The assignee is a
 * relation, so it is written into `_links` beside the relations the document already publishes and never
 * at the top level, where a work package does not carry one. `undefined` is "not changed" and leaves the
 * document as it is; an explicit `null` clears the field it names.
 */
function optimisticallyChanged(
  document:WorkPackageDocument,
  changes:WorkPackageChangeValues,
):WorkPackageDocument {
  const changed:WorkPackageDocument = { ...document, ...changedAttributesOf(changes) };

  if (changes.assignee !== undefined) {
    changed._links = {
      ...document._links,
      assignee: { href: changes.assignee === null ? null : changes.assignee.href },
    };
  }

  return changed;
}

/**
 * The attribute values that were actually changed.
 *
 * `undefined` means "not changed", so it is dropped rather than spread over the cached document, where
 * it would erase a value the view still renders. An explicit `null` is a change that clears a field and
 * is kept. The assignee is not an attribute of a work package: it is written into the document's
 * relations instead.
 */
function changedAttributesOf(values:WorkPackageChangeValues):Record<string, unknown> {
  const attributes:Record<string, unknown> = {};

  CHANGE_ATTRIBUTES.forEach((attribute) => {
    const value = values[attribute];

    if (attribute !== 'assignee' && value !== undefined) {
      attributes[attribute] = value;
    }
  });

  return attributes;
}

/** The field messages a failure carries: the API's own, or the form's refusal. */
function fieldErrorsOf(error:DateChangeFailure):HalApiFieldError[] {
  if (error instanceof WorkPackageValidationError || isHalApiError(error)) {
    return [...error.errors];
  }

  return [];
}

/**
 * The two messages a failure can fall back to, translated by the caller.
 *
 * Neither is written here: a failure the API worded carries its own message, and these stand in for
 * the ones it did not word — the generic internal-error key the Angular notification service uses, and
 * the header a change the API answered without applying is reported under.
 */
interface FailureMessages {
  generic:string;
  notApplied:string;
}

/**
 * The message to show for a failure.
 *
 * An API failure carries the API's own text. A refusal carries no single message, so the field
 * messages the form reported stand in for one. A change the API answered without applying is reported
 * under the save-path header with the values the answer did not carry, because the field messages of a
 * save that kept the old dates are empty and a permissions restriction is not what happened.
 * Anything else falls back to the same internal-error key the Angular notification service uses, so no
 * English text is written into this module and no translation key is added.
 */
function failureMessage(error:DateChangeFailure, messages:FailureMessages):string {
  if (error instanceof WorkPackageChangeNotAppliedError) {
    return notAppliedMessageOf(error, messages.notApplied);
  }

  if (error instanceof WorkPackageValidationError) {
    const refusalMessages = refusalMessagesOf(error.errors);

    if (refusalMessages.length > 0) {
      return refusalMessages.join('\n');
    }
  }

  return messageFor(error, messages.generic);
}

/**
 * The header a change the API answered without applying is shown under, and what was not applied.
 *
 * The values are the ones the answer did not carry, in the order a payload names them: the user is told
 * which of the fields they changed the server kept as they were. A change no value of which was left
 * out is reported under the header alone, so the message is never a colon with nothing after it.
 */
function notAppliedMessageOf(error:WorkPackageChangeNotAppliedError, header:string):string {
  return error.attributes.length > 0 ? `${header}\n${error.attributes.join(', ')}` : header;
}

/** The diagnostic a refusal carries: the messages the form reported. */
function refusalDiagnosticOf(errors:HalApiFieldError[]):string {
  const messages = refusalMessagesOf(errors);

  return messages.length > 0 ? messages.join('\n') : 'The work package form refused the change.';
}

/** The diagnostic a change the API did not apply carries: the values it left as they were. */
function notAppliedDiagnosticOf(attributes:string[]):string {
  return attributes.length > 0
    ? `The work package did not carry the change to ${attributes.join(', ')}.`
    : 'The work package did not carry the change.';
}

/**
 * The values a change altered that a document does not carry.
 *
 * This is the one rule both answers of the write are read by. Only what the change asked for is
 * compared — an attribute the change left out is not one the document has to carry, and none is
 * invented for it. A value the change did not alter is the server's to re-derive, so an answer may
 * state it differently or say nothing about it; `previous` is what tells the two apart, and without it
 * every value the change names is required back. Dates, the duration and the milestone date compare as
 * the strings the API publishes, where `null` is a field the change cleared and is carried by an answer
 * that states `null` or says nothing about it, and where a schedule the answer derived is the change
 * applied as long as it is not the one the work package held before — an automatically scheduled work
 * package is rescheduled by its predecessors and can hold no other date than the one it answers with.
 * An assignee compares as the href it names, read from the
 * `assignee` relation when the document publishes one and from the assignee object a collection
 * element carries at its top level otherwise; a cleared one is a relation that is absent or has a
 * `null` href.
 */
export function unappliedAttributesOf(
  document:unknown,
  changes:WorkPackageChangeValues,
  previous?:WorkPackageChangeValues,
):string[] {
  const resource = isRecord(document) ? document : {};

  return CHANGE_ATTRIBUTES
    .filter((attribute) => changes[attribute] !== undefined)
    .filter((attribute) => !carriesValue(resource, attribute, changes, previous));
}

/**
 * Fail the change when the work package the API saved does not carry the values it altered.
 *
 * It is read off the answer to the patch and nowhere earlier: a form projection is the change accepted
 * under the schedule the server derives, so it states no more than the payload encoding the patch needs.
 * `previous` is the baseline the rule compares against: the values the caller rendered before the
 * gesture, so a value the gesture left where it was may come back re-derived.
 */
function throwUnlessApplied(
  document:unknown,
  changes:WorkPackageChangeValues,
  previous:WorkPackageChangeValues|undefined,
):void {
  const unapplied = unappliedAttributesOf(document, changes, previous);

  if (unapplied.length > 0) {
    throw new WorkPackageChangeNotAppliedError(unapplied);
  }
}

/** Whether a document carries the value a change asked for under one attribute. */
function carriesValue(
  document:Record<string, unknown>,
  attribute:ChangeAttribute,
  changes:WorkPackageChangeValues,
  previous:WorkPackageChangeValues|undefined,
):boolean {
  // A value the change did not alter is not one the answer has to carry: the server may re-derive it.
  // A value the change did alter has to come back as it was asked for, unless it is a schedule the
  // server derives — see below.
  if (isUnchanged(attribute, changes, previous)) {
    return true;
  }

  if (attribute === 'assignee') {
    return carriesAssignee(document, changes.assignee);
  }

  const requested = changes[attribute];

  if (requested === undefined) {
    return true;
  }

  const published = textOf(document[attribute]);

  // A cleared field is carried by an answer that states `null` and equally by one that
  // says nothing about it; a requested value is carried only by that same value.
  if (requested === null) {
    return published === null || published === undefined;
  }

  if (published === requested) {
    return true;
  }

  // A milestone is written as the pair of ends it has — its one date is both — while the API holds it as
  // that single `date`, so an answer stating the date carries both ends of the change.
  if ((attribute === 'startDate' || attribute === 'dueDate')
    && changes.startDate !== undefined
    && changes.startDate === changes.dueDate
    && textOf(document.date) === requested) {
    return true;
  }

  // A schedule the answer states as neither the value the change asked for nor the value the work package
  // held is the server's own derivation of it — the dates an automatically scheduled work package can
  // hold — so the change travelled: it is the previous value coming back that says the answer left the
  // change where it was. An answer that states no schedule at all carries none.
  const baseline = previous?.[attribute];

  return SCHEDULE_ATTRIBUTES.includes(attribute)
    && baseline !== undefined
    && baseline !== null
    && published !== undefined
    && published !== baseline;
}

/**
 * Whether a value the change names is the one the caller already had, and so is not a change at all.
 *
 * A gesture names what it drew rather than only what it moved — resizing one end of an event names both
 * ends — and the server schedules a work package by its relations and its duration, so the end that
 * stayed put can come back on another date. What an answer must carry is the change, not the request.
 *
 * The comparison is the rule's own: two absences are the same state and an absence is never a date, and
 * an assignee is the resource its href names, an absolute and a relative address included. `previous`
 * states no baseline for an attribute when it is absent, when it has no such field, or when that field
 * is `undefined` — and then the requested value is required back, as it always was.
 */
function isUnchanged(
  attribute:ChangeAttribute,
  changes:WorkPackageChangeValues,
  previous:WorkPackageChangeValues|undefined,
):boolean {
  if (previous === undefined || changes[attribute] === undefined) {
    return false;
  }

  if (attribute === 'assignee') {
    const requested = changes.assignee;
    const baseline = previous.assignee;

    return requested !== undefined && baseline !== undefined && sameAssignee(requested, baseline);
  }

  const baseline = previous[attribute];

  return baseline !== undefined && baseline === changes[attribute];
}

/** Whether two requested assignees name the same resource; `null` is the cleared assignment. */
function sameAssignee(
  requested:{ href:string|null }|null,
  previous:{ href:string|null }|null,
):boolean {
  const requestedHref = requested?.href ?? null;
  const previousHref = previous?.href ?? null;

  if (requestedHref === null || previousHref === null) {
    return requestedHref === previousHref;
  }

  return sameResourcePath(requestedHref, previousHref);
}

/**
 * Whether a document carries the assignee a change asked for.
 *
 * A requested `null` is a cleared assignment, which an answer carries by publishing no relation or a
 * relation with no href. A requested href is compared with the one the document publishes, which the
 * API may write as an absolute address where the request carried the relative one its own links use.
 */
function carriesAssignee(
  document:Record<string, unknown>,
  requested:{ href:string|null }|null|undefined,
):boolean {
  if (requested === undefined) {
    return true;
  }

  const published = assigneeHrefOf(document);
  const requestedHref = requested?.href ?? null;

  if (requestedHref === null) {
    return published === null || published === undefined;
  }

  return published !== null && published !== undefined && sameResourcePath(requestedHref, published);
}

/**
 * The assignee a document publishes, as an href.
 *
 * A work package carries the assignment as the `assignee` relation; a collection element carries the
 * same assignment as a top-level object, so that is read when no relation is published. `null` is an
 * assignee the document states has been cleared, `undefined` that it says nothing about one.
 */
function assigneeHrefOf(document:Record<string, unknown>):string|null|undefined {
  const relation = isRecord(document._links) ? document._links.assignee : undefined;

  if (isRecord(relation)) {
    const href = textOf(relation.href);

    if (href !== undefined) {
      return href;
    }
  }

  const assignee = document.assignee;

  if (isRecord(assignee)) {
    return textOf(assignee.href);
  }

  return assignee === null ? null : undefined;
}

/**
 * Whether two hrefs name the same resource.
 *
 * The API answers an absolute address where the request carried the relative one its own links
 * publish, or the other way round, so the comparison is between the paths the addresses end in: an
 * origin says where an API is served, never which resource an href names.
 */
function sameResourcePath(requested:string, published:string):boolean {
  const left = pathOf(requested);
  const right = pathOf(published);

  return left === right || left.endsWith(right) || right.endsWith(left);
}

/** An href without the origin in front of it: the part that names the resource. */
function pathOf(href:string):string {
  return href.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '');
}

/** A value a document publishes for one attribute: the string the API wrote, `null`, or absent. */
function textOf(value:unknown):string|null|undefined {
  return typeof value === 'string' || value === null ? value : undefined;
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
