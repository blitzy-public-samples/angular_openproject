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
 * The write half of the one optimistic path the calendar and the team planner share: a drag, a resize, a drop and an
 * assignee change all arrive here and nowhere else. The order is the guarantee: the form endpoint projects the change
 * first, a refusal ends the call with nothing written, and an accepted projection is the document that decides whether
 * a value travels as a relation. Whether the change happened is read off the patch answer.
 */

/** Every attribute a change can name; the order is the order a failure lists them in. */
const CHANGE_ATTRIBUTES = ['startDate', 'dueDate', 'duration', 'date', 'assignee'] as const;

/** The attributes an automatically scheduled work package derives, which an answer may therefore state differently. */
const SCHEDULE_ATTRIBUTES:readonly ChangeAttribute[] = ['startDate', 'dueDate', 'duration', 'date'];

type ChangeAttribute = typeof CHANGE_ATTRIBUTES[number];

/**
 * The header a change the API answered without applying is reported under, with the values the answer did not carry:
 * `js.error.cannot_save_changes_with_message` would wrap a message such an answer does not carry.
 */
const NOT_APPLIED_KEY = 'js.label_validation_error';

/**
 * A change the work package form refused: the form answers `200` even when it will not accept a change, so a refusal
 * carries its messages as its own error, and the PATCH that would have followed is never sent.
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
 * A change both answers accepted without applying: saving can move a work package again, an automatically scheduled
 * one being rescheduled and a constraint pulling a date back. The values the change altered are read out of the
 * answer, and one it does not carry makes the change a failure so the event returns where the user found it.
 */
export class WorkPackageChangeNotAppliedError extends Error {
  readonly name = 'WorkPackageChangeNotAppliedError';

  readonly attributes:string[];

  constructor(attributes:string[]) {
    super(notAppliedDiagnosticOf(attributes));
    this.attributes = [...attributes];
    // Keeps `instanceof` working once the class is transpiled to a plain function.
    Object.setPrototypeOf(this, WorkPackageChangeNotAppliedError.prototype);
  }
}

type DateChangeFailure =
  |HalApiError
  |HalClientError
  |HalLinkError
  |WorkPackageValidationError
  |WorkPackageChangeNotAppliedError;

export interface WorkPackageDateChangeInput {
  workPackageId:string|number;
  /** The values the view changed, as the view read them — never re-derived here from the DOM or the event. */
  changes:WorkPackageChangeValues;
  /**
   * The values the work package had before the change, as the view read them off the document it rendered. They are
   * also the applied-change rule's baseline: an attribute absent here states no baseline, so the change's value has to
   * come back as it was asked for, while a value the change left as it was may be re-derived.
   */
  previous?:WorkPackageChangeValues;
  lockVersion?:unknown;
}

export interface UseWorkPackageDateChangeOptions {
  /** The project the view renders in. No address carries it: both builders name the work package by its own id, and a
   * project-scoped form address would belong here rather than in each view. */
  projectId?:string|number|null;
  onError?:(error:DateChangeFailure, message:string) => void;
  onSuccess?:(workPackage:HalResourceShape) => void;
}

export interface UseWorkPackageDateChangeResult {
  /**
   * Validate the change and, only if the form accepts it and the answer carries it, report it saved. The rejection is
   * never swallowed here: the cache is restored first, and only the caller knows what it has to undo.
   */
  changeDates(input:WorkPackageDateChangeInput):Promise<HalResourceShape>;
  isPending:boolean;
  error:DateChangeFailure|null;
  errorMessage:string|null;
  fieldErrors:HalApiFieldError[];
  /** The values the work package is back at after a failure: the restored document when the cache held one, the
   * input's `previous` when it held none, `null` before any failure. */
  revertedValues:WorkPackageChangeValues|null;
  reset():void;
}

interface DateChangeContext {
  key:readonly unknown[];
  snapshot:WorkPackageDocument|undefined;
  previous:WorkPackageChangeValues|undefined;
}

interface WorkPackageDocument extends HalResourceShape {
  lockVersion?:unknown;
}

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
 * The work package collections this path keeps in step: every key under the first two segments of
 * `queryKeys.workPackages()`, since a collection key carries its parameters later and keys match by prefix. Derived
 * because the key factory publishes no bare family member; exported because a list that neither issued the write nor
 * was re-mounted still has to re-read it.
 */
export const WORK_PACKAGES_FAMILY_KEY = queryKeys.workPackages().slice(0, 2);

/** The optimistic write path of the planning views: it writes, restores and reports, painting nothing. */
export function useWorkPackageDateChange(
  options:UseWorkPackageDateChangeOptions = {},
):UseWorkPackageDateChangeResult {
  const queryClient = useQueryClient();
  const { t } = useI18n();
  const [failure, setFailure] = useState<DateChangeFailureState>(EMPTY_FAILURE);

  /* The one controller this mount's writes are cancelled by: a write outlives the render that started it, and a
   * mutation function is handed no signal, so the controller is the hook's own and aborts in its cleanup. */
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

    // A change whose version is unknown still travels with the key absent, because the API is the one that decides
    // whether it can be applied. Nothing is fetched to find one: no single work package read belongs to these views.
    const lockVersion = input.lockVersion ?? cached?.lockVersion;

    // The form projects the change against the document the cache holds, which is
    // what tells the payload builder whether a value travels as a relation.
    const formBody = buildWorkPackagePayload({ lockVersion, reference: cached, values: input.changes });
    const form = readableDocument(
      await apiPost<HalResourceShape>(workPackageFormPath(input.workPackageId), formBody, { signal }),
    );

    // A form answer that is not a document is a failure of this path, not a refused change: a typed error, rather than
    // a raw crash reading relations that cannot be there.
    if (form === undefined) {
      throw new HalClientError('The work package form answered with no document.');
    }

    // A refused change stops here: nothing has been written, and the patch below is never reached.
    const validationErrors = readValidationErrors(form);

    if (validationErrors.length > 0) {
      throw new WorkPackageValidationError(validationErrors);
    }

    // The patch carries the change and nothing else, with the projection as the reference that decides whether a value
    // travels as a relation. The projection does not say whether the change happened — it may state a schedule the
    // server derived, or none of its own for a work package whose children hold its dates; the answer to this does.
    const projection = extractEmbedded<HalResourceShape>(form, 'payload');

    const patchBody = buildWorkPackagePayload({ lockVersion, reference: projection, values: input.changes });
    const saved = await apiPatch<HalResourceShape>(workPackagePath(input.workPackageId), patchBody, { signal });

    // A save reschedules an automatically scheduled work package, so the answer may hold dates other than those asked
    // for; `throwUnlessApplied` reads which values the change altered actually came back.
    throwUnlessApplied(saved, input.changes, input.previous);

    return saved;
  }, [queryClient]);

  const onMutate = useCallback(async (input:WorkPackageDateChangeInput):Promise<DateChangeContext> => {
    const key = queryKeys.workPackage(input.workPackageId);

    // Cancelled first, or a read already in flight settles after the optimistic write and puts the old dates back.
    await queryClient.cancelQueries({ queryKey: key });

    const snapshot = readableDocument(queryClient.getQueryData(key));

    // The event renders where the user put it while the server decides; a document that is not cached is not invented
    // here, and the answer fills it in.
    if (snapshot !== undefined) {
      queryClient.setQueryData(key, optimisticallyChanged(snapshot, input.changes));
    }

    // The values the caller rendered travel with the write, so a failure the cache held no document for still reports
    // what the work package is back at.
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
      // Exactly the document the optimistic write replaced is put back; a view rendering from its collection list had
      // none cached, which is why the values it is back at are reported as well — undoing the gesture is the caller's.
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
      void queryClient.invalidateQueries({ queryKey: queryKeys.workPackage(input.workPackageId) });
      void queryClient.invalidateQueries({ queryKey: WORK_PACKAGES_FAMILY_KEY });
    },
    // Explicit even though the per-mount client already defaults to it: a refused or failed write — 409, 422, network —
    // is reported to the caller, never repeated behind its back.
    retry: false,
  });

  const { mutateAsync, isPending, reset: resetMutation } = mutation;

  /**
   * Write one change, rejecting with the typed failure once the cache has been restored. A write the view's disconnect
   * cancelled rejects with the transport's `AbortError` and reports nothing, which `isCancellation` tells apart.
   */
  const changeDates = useCallback(async (input:WorkPackageDateChangeInput):Promise<HalResourceShape> => {
    setFailure(EMPTY_FAILURE);

    const saved = await mutateAsync(input);

    return saved;
  }, [mutateAsync]);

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

/** The document the cache holds at a key, when there is one: the cache is untyped at runtime, so a value that is not
 * an object — a primitive or a list seeded by mistake — reads as absent rather than being read field by field. */
function readableDocument(value:unknown):WorkPackageDocument|undefined {
  return isRecord(value) ? value : undefined;
}

/**
 * Whether a rejection is a cancellation: the transport rethrows a cancelled request untouched, so `AbortError` tells a
 * write the view no longer wants from one the API refused.
 */
export function isCancellation(error:unknown):boolean {
  return (error as { name?:unknown }|null)?.name === 'AbortError';
}

/**
 * The values a change can make, read off a document: the dates, the duration and the milestone date are its own
 * attributes and the assignee the href it publishes. Only what the document states is returned, so a caller can pass
 * the result back as `previous`.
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

/** The values the work package is back at: the restored document where the cache held one, the caller's `previous`
 * where it held none, `null` when neither exists. */
function revertedValuesOf(context:DateChangeContext|undefined):WorkPackageChangeValues|null {
  if (context?.snapshot !== undefined) {
    return changeValuesOf(context.snapshot);
  }

  return context?.previous ?? null;
}

/**
 * The document with a change applied where a work package carries it. The assignee is a relation, written into
 * `_links` beside those the document publishes and never at the top level, where a work package has none; `undefined`
 * is "not changed" and `null` clears the field.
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

/** The attribute values that were actually changed: `undefined` is dropped rather than spread over the cached document,
 * where it would erase a value the view still renders, and an explicit `null` is kept as the change that clears. */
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

function fieldErrorsOf(error:DateChangeFailure):HalApiFieldError[] {
  if (error instanceof WorkPackageValidationError || isHalApiError(error)) {
    return [...error.errors];
  }

  return [];
}

/** The two translated messages a failure can fall back to, neither written here. */
interface FailureMessages {
  generic:string;
  notApplied:string;
}

/**
 * The message to show for a failure: the API's own text where it worded one, else the field messages a refusal
 * reported, else the save-path header for a change the API answered without applying, the internal-error key last.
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
 * The header a change the API answered without applying is shown under, followed by the values the answer did not
 * carry; the header alone when none was left out.
 */
function notAppliedMessageOf(error:WorkPackageChangeNotAppliedError, header:string):string {
  return error.attributes.length > 0 ? `${header}\n${error.attributes.join(', ')}` : header;
}

function refusalDiagnosticOf(errors:HalApiFieldError[]):string {
  const messages = refusalMessagesOf(errors);

  return messages.length > 0 ? messages.join('\n') : 'The work package form refused the change.';
}

function notAppliedDiagnosticOf(attributes:string[]):string {
  return attributes.length > 0
    ? `The work package did not carry the change to ${attributes.join(', ')}.`
    : 'The work package did not carry the change.';
}

/**
 * The values a change altered that a document does not carry, by the rule both answers of the write are read by: what
 * the change asked for is compared, and `previous` tells an altered value from one the server may re-derive.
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
 * Fail the change when the work package the API saved does not carry the values it altered, read off the patch answer
 * and nowhere earlier: a form projection states no more than the payload encoding the patch needs.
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

function carriesValue(
  document:Record<string, unknown>,
  attribute:ChangeAttribute,
  changes:WorkPackageChangeValues,
  previous:WorkPackageChangeValues|undefined,
):boolean {
  // A value the change did not alter is the server's to re-derive; an altered one has to come back as it was asked
  // for, unless it is a schedule the server derives.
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

  // A cleared field is carried by an answer stating `null` or saying nothing; a requested value only by itself.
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

  // A schedule the answer states as neither the value asked for nor the value the work package held is the server's
  // own derivation of it, so the change travelled; it is the previous value coming back that says the answer left the
  // change where it was, and an answer stating no schedule at all carries none.
  const baseline = previous?.[attribute];

  return SCHEDULE_ATTRIBUTES.includes(attribute)
    && baseline !== undefined
    && baseline !== null
    && published !== undefined
    && published !== baseline;
}

/**
 * Whether a value the change names is the one the caller already had, and so not a change at all: a gesture names what
 * it drew rather than only what it moved, and the server schedules a work package by its relations and its duration, so
 * the end that stayed put can come back on another date. What an answer must carry is the change, not the request.
 * Two absences are the same state, and a `previous` absent for an attribute states no baseline, so the value is required.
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
 * Whether a document carries the assignee a change asked for: a requested `null` by no relation or one with no href, a
 * requested href by the published one, which the API may write absolute where the request carried the relative one.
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
 * The assignee a document publishes, as an href: the `assignee` relation of a work package, else the top-level object a
 * collection element carries. `null` is a cleared assignment, `undefined` that it says nothing.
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
 * Whether two hrefs name the same resource: the API answers an absolute address where the request carried the relative
 * one, or the other way round, and an origin says where an API is served, never which resource an href names.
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

function textOf(value:unknown):string|null|undefined {
  return typeof value === 'string' || value === null ? value : undefined;
}

function refusalMessagesOf(errors:HalApiFieldError[]):string[] {
  return errors
    .map((fieldError) => fieldError.message)
    .filter((message) => message.trim() !== '');
}

// A document to read by key: a list has no named fields, so it is not a record even though `typeof` says it is an object.
function isRecord(value:unknown):value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
