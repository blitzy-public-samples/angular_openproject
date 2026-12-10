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

import type { HalApiFieldError } from '../api/errors';
import type { HalResourceShape } from '../api/hal';

/*
 * The form-validation primitives of the one write path the calendar and the team
 * planner share: the payload the work package form endpoint validates and the
 * field messages it answers a refusal with.
 *
 * A change to a work package is accepted only once that endpoint has projected it,
 * so every drag, resize and drop carries this module's payload into the form call
 * that precedes the write; the write itself, its rollback and the toasts belong to
 * `useWorkPackageDateChange`, the module's only consumer. The builder ports the
 * Angular changeset's `minimalPayload` / `applyChanges` for the closed set of
 * values these views change, so the body the API receives is the body the Angular
 * views sent, and the reader passes the API's own refusal messages on untouched.
 *
 * Nothing here issues a request, keeps state or reads a token, and nothing is
 * recorded: the journal and version bump the API writes inside its own transaction
 * are the only audit trail a change needs.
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

// A document to read by key. An array is a list with no named fields, so it is not
// a record even though `typeof` reports it as an object.
function isRecord(value:unknown):value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
