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

import { useCallback, useRef, useState } from 'react';
import { apiGet, apiPost } from '../api/client';
import { workPackageFormPath, workPackageSchemaPath } from '../api/endpoints';
import { HalApiError, HalClientError, HalLinkError } from '../api/errors';
import type { HalApiFieldError } from '../api/errors';
import { extractEmbedded } from '../api/hal';
import type { HalResourceShape } from '../api/hal';
import { useQueryClient } from '../state/QueryProvider';
import { queryKeys } from '../state/keys';

/*
 * The validated half of the one optimistic write path the calendar and the team
 * planner share.
 *
 * A change to a work package is accepted only once the work package form endpoint
 * has projected it, so every drag, resize and drop asks this module for a
 * validated payload before anything is written; the write itself and its rollback
 * belong to `useWorkPackageDateChange`. The payload builder ports the Angular
 * changeset's `minimalPayload` / `applyChanges` for the closed set of values these
 * views change, so the body the API receives is the body the Angular views sent.
 *
 * Requests travel through `../api/client`, which reads the page's CSRF token on
 * every call, so no token, session value or cache of either is held here. Nothing
 * is recorded either: the journal and version bump the API writes inside its own
 * transaction are the only audit trail a change needs.
 */

/**
 * The values a planning view changes on a work package.
 *
 * Dates, duration and the milestone date are plain attributes; the assignee is a
 * relation, which `null` clears. The set is closed on purpose — a property outside
 * it is not a change these views make, so none is ever sent.
 */
export interface WorkPackageChangeValues {
  startDate?:string|null;
  dueDate?:string|null;
  duration?:string|null;
  date?:string|null;
  assignee?:{ href:string|null }|null;
}

export interface WorkPackagePayloadOptions {
  /**
   * The version the change is based on, forwarded exactly as received so that a
   * conflicting edit is detected by the API instead of overwriting another user's.
   */
  lockVersion?:unknown;
  /**
   * The document that decides whether a changed value travels as a relation or as
   * an attribute: the API's own description of the work package, taken from the
   * last form response or from the query cache.
   */
  reference?:HalResourceShape|null;
  values:WorkPackageChangeValues;
}

/** The changed values, in the order every payload carries them. */
const CHANGE_KEYS = ['startDate', 'dueDate', 'duration', 'date', 'assignee'] as const;

type ChangeKey = typeof CHANGE_KEYS[number];

type ChangeValue = WorkPackageChangeValues[ChangeKey];

/**
 * The body the form endpoint validates and the patch that follows it sends.
 *
 * `lockVersion` is preserved as given — `0` stays `0` and is never coerced — while
 * an absent one keeps the key here with an `undefined` value, which serialisation
 * leaves out of the request: a change made without a known version still reaches
 * the API, and a test can tell that apart from a version of `0`.
 *
 * A value is written into `_links` when the reference document declares that
 * relation and as an attribute otherwise, which is what keeps the assignee a
 * relation. An explicit `null` is a change that clears the field, so only
 * `undefined` — "not changed" — is skipped. The inputs are read, never written:
 * the payload is assembled from fresh objects.
 */
export function buildWorkPackagePayload(options:WorkPackagePayloadOptions):Record<string, unknown> {
  const links:Record<string, { href:string|null }> = {};
  const payload:Record<string, unknown> = { lockVersion: options.lockVersion, _links: links };

  CHANGE_KEYS.forEach((key) => {
    const value = options.values[key];

    if (value === undefined) {
      return;
    }

    if (declaresRelation(options.reference, key)) {
      links[key] = linkedValueFor(value);
      return;
    }

    payload[key] = value;
  });

  return payload;
}

/**
 * The field messages a form response carries, in the order the API wrote them.
 *
 * A form answers `200` even when it refuses the change, reporting the refusal in
 * `_embedded.validationErrors`; a document without that relation, or with one that
 * is not a map of errors, has nothing to report. Each entry is keyed by the
 * attribute the message belongs to, and the message itself is passed on as the API
 * wrote it — none is invented, translated or logged. An entry carrying nothing
 * readable contributes no message rather than an empty one.
 */
export function readValidationErrors(form:HalResourceShape):HalApiFieldError[] {
  const validationErrors = form._embedded?.validationErrors;

  if (!isRecord(validationErrors)) {
    return [];
  }

  const errors:HalApiFieldError[] = [];

  Object.entries(validationErrors).forEach(([attribute, error]) => {
    const message = messageOf(error);

    if (message === undefined) {
      return;
    }

    errors.push({ message, attribute });
  });

  return errors;
}

export interface WorkPackageFormResult {
  /**
   * Whether the form accepted the change. `false` means it must not be patched,
   * and `validationErrors` carries the reasons.
   */
  valid:boolean;
  /** The work package as the form projected it, which is what a patch sends. */
  payload:HalResourceShape;
  schema:HalResourceShape;
  validationErrors:HalApiFieldError[];
}

export interface UseWorkPackageFormOptions {
  workPackageId:string|number;
  /**
   * The project the view renders in. Callers hold it and pass it on, but both
   * endpoints this hook reaches address the work package by its own id, so it
   * selects nothing on the wire.
   */
  projectId?:string|number|null;
  /** The version the change is based on. Read from the query cache when absent. */
  lockVersion?:unknown;
}

export interface UseWorkPackageFormResult {
  validate(values:WorkPackageChangeValues):Promise<WorkPackageFormResult>;
  loadSchema(schemaId?:string|number):Promise<HalResourceShape>;
  reset():void;
  isSubmitting:boolean;
  error:HalApiError|HalClientError|HalLinkError|null;
  /** The last form response this hook accepted, or `null` before the first one. */
  form:HalResourceShape|null;
}

/**
 * A work package document as the query cache holds it: the relations every HAL
 * document carries plus the version a change is based on.
 */
interface WorkPackageDocument extends HalResourceShape {
  lockVersion?:unknown;
}

/**
 * Validates work package changes against the form endpoint and keeps the last form
 * it accepted.
 *
 * The lock version is the option's when the caller supplies one and the cached
 * work package's otherwise. It is the version the change is based on, and no single
 * work package read belongs to these views' endpoint set, so nothing is fetched to
 * find it.
 *
 * `validate` resolves with the projected payload, the schema and the field
 * messages. A refused change is a resolved result with `valid: false`, so the
 * caller branches on the value instead of on a thrown error; only a request that
 * failed or a document that could not be read rejects, and a cancellation rejects
 * untouched because telling it from a failure is the caller's job.
 */
export function useWorkPackageForm(options:UseWorkPackageFormOptions):UseWorkPackageFormResult {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<HalResourceShape|null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<HalApiError|HalClientError|HalLinkError|null>(null);

  /*
   * The projected payload of the last accepted form: the reference the next request
   * is built against, the way the Angular changeset reads `form$.value.payload`.
   * Held in a ref so that `validate` keeps one identity while still seeing the
   * latest document. Only its relation names are ever read, so a change that was
   * never patched cannot carry a stale date into a later request.
   */
  const lastProjectedPayload = useRef<HalResourceShape|null>(null);

  const { workPackageId, lockVersion } = options;

  const resolveLockVersion = useCallback(():unknown => {
    if (lockVersion !== undefined) {
      return lockVersion;
    }

    const cached = queryClient.getQueryData<WorkPackageDocument>(queryKeys.workPackage(workPackageId));

    return cached?.lockVersion;
  }, [lockVersion, queryClient, workPackageId]);

  const resolveReference = useCallback(():HalResourceShape|null => (
    lastProjectedPayload.current
    ?? queryClient.getQueryData<WorkPackageDocument>(queryKeys.workPackage(workPackageId))
    ?? null
  ), [queryClient, workPackageId]);

  const validate = useCallback(async (values:WorkPackageChangeValues):Promise<WorkPackageFormResult> => {
    setIsSubmitting(true);
    setError(null);

    try {
      const payload = buildWorkPackagePayload({
        lockVersion: resolveLockVersion(),
        reference: resolveReference(),
        values,
      });

      const response = await apiPost<HalResourceShape>(workPackageFormPath(workPackageId), payload);

      // A form document holds both of these. Without either there is nothing to
      // patch, so the relation is demanded rather than read defensively: the typed
      // error this raises is how a malformed answer surfaces.
      const schema = extractEmbedded<HalResourceShape>(response, 'schema');
      const projectedPayload = extractEmbedded<HalResourceShape>(response, 'payload');
      const validationErrors = readValidationErrors(response);

      lastProjectedPayload.current = projectedPayload;
      setForm(response);

      return {
        valid: validationErrors.length === 0,
        payload: projectedPayload,
        schema,
        validationErrors,
      };
    } catch (caught) {
      // A cancellation is the caller's decision, not a refused change: it is
      // rethrown untouched and leaves no error behind.
      if (isAbortError(caught)) {
        throw caught;
      }

      if (isTypedError(caught)) {
        setError(caught);
      }

      throw caught;
    } finally {
      setIsSubmitting(false);
    }
  }, [resolveLockVersion, resolveReference, workPackageId]);

  /**
   * The schema of one work package in one project, read once and handed back.
   *
   * It is a loader and nothing more: no state of this hook changes and no cache
   * entry is written, because where a schema belongs is the caller's decision. A
   * caller that does not name a schema id gets the work package's own, which is the
   * compound id the API expects.
   */
  const loadSchema = useCallback((schemaId?:string|number):Promise<HalResourceShape> => (
    apiGet<HalResourceShape>(workPackageSchemaPath(schemaId ?? workPackageId))
  ), [workPackageId]);

  /** Forget the last form and the reference it supplied, and clear the failure. */
  const reset = useCallback(():void => {
    lastProjectedPayload.current = null;
    setForm(null);
    setIsSubmitting(false);
    setError(null);
  }, []);

  return { validate, loadSchema, reset, isSubmitting, error, form };
}

/**
 * Whether the reference document describes this key as a relation.
 *
 * The API names a document's relations in `_links`, and the Angular changeset
 * decides the same way — by the presence of a link rather than by a declared field
 * type — which is why the reference travels into the builder.
 */
function declaresRelation(reference:HalResourceShape|null|undefined, key:ChangeKey):boolean {
  return isRecord(reference?._links?.[key]);
}

/**
 * A changed value in the shape the API reads a relation as.
 *
 * A cleared relation is `{ href: null }`, because a relation cannot be sent as a
 * bare `null`; a value carrying no href is sent the same way, since this module
 * forwards an address rather than constructing one. An absent value is skipped by
 * the builder before it arrives here.
 */
function linkedValueFor(value:ChangeValue):{ href:string|null } {
  if (value === null || value === undefined || typeof value === 'string') {
    return { href: null };
  }

  return { href: value.href };
}

/** The message of one validation error, or `undefined` when it carries none. */
function messageOf(error:unknown):string|undefined {
  if (!isRecord(error)) {
    return undefined;
  }

  const message = error.message;

  return typeof message === 'string' && message.trim() !== '' ? message : undefined;
}

/** Whether a rejection is the caller cancelling the request it issued. */
function isAbortError(error:unknown):boolean {
  return (error as { name?:unknown }|null)?.name === 'AbortError';
}

/** Whether a rejection is one of the failures this module reports as its own. */
function isTypedError(error:unknown):error is HalApiError|HalClientError|HalLinkError {
  return error instanceof HalApiError
    || error instanceof HalClientError
    || error instanceof HalLinkError;
}

// A document to read by key. An array is a list with no named fields, so it is not
// a record even though `typeof` reports it as an object.
function isRecord(value:unknown):value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
