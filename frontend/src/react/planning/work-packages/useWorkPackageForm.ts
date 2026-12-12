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
 * Nothing here issues a request, keeps state or reads a token; nothing is recorded either, the journal and version
 * bump the API writes being the audit trail. A change is accepted only once the work package form endpoint has
 * projected it, so every drag, resize and drop carries this module's payload into the form call preceding the
 * write, whose own handling, rollback and toasts belong to `useWorkPackageDateChange`.
 */

/** The values a planning view changes on a work package: a closed set, so a property outside it is never sent. */
export interface WorkPackageChangeValues {
  startDate?:string|null;
  dueDate?:string|null;
  duration?:string|null;
  date?:string|null;
  assignee?:{ href:string|null }|null;
}

export interface WorkPackagePayloadOptions {
  /** Forwarded exactly as received, so the API detects a concurrent edit instead of overwriting it. */
  lockVersion?:unknown;
  /** The document that decides relation against attribute per changed key, from the last form response or the cache. */
  reference?:HalResourceShape|null;
  values:WorkPackageChangeValues;
}

const CHANGE_KEYS = ['startDate', 'dueDate', 'duration', 'date', 'assignee'] as const;

type ChangeKey = typeof CHANGE_KEYS[number];

type ChangeValue = WorkPackageChangeValues[ChangeKey];

/**
 * The body the form endpoint validates and the patch that follows it sends. `lockVersion` is preserved as given —
 * `0` stays `0` — and an absent one keeps the key with an `undefined` value that serialisation leaves out of the
 * request, so a change without a known version still reaches the API. A value goes into `_links` where the
 * reference document declares that relation and as an attribute otherwise, which keeps the assignee a relation; an
 * explicit `null` clears the field, only `undefined` — "not changed" — is skipped; inputs are read, not written.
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
 * The field messages a form response carries. A form answers `200` even when it refuses, reporting the refusal in
 * `_embedded.validationErrors`; each message passes on as the API wrote it, and one carrying none contributes nothing.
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

// The Angular changeset decides the same way: by a link's presence in the reference, not by a declared field type.
function declaresRelation(reference:HalResourceShape|null|undefined, key:ChangeKey):boolean {
  return isRecord(reference?._links?.[key]);
}

// A relation cannot travel as a bare `null`, so a cleared one is `{ href: null }`, as is a value with no href.
function linkedValueFor(value:ChangeValue):{ href:string|null } {
  if (value === null || value === undefined || typeof value === 'string') {
    return { href: null };
  }

  return { href: value.href };
}

function messageOf(error:unknown):string|undefined {
  if (!isRecord(error)) {
    return undefined;
  }

  const message = error.message;

  return typeof message === 'string' && message.trim() !== '' ? message : undefined;
}

// A document to read by key: an array is a list with no named fields, not a record, though `typeof` says object.
function isRecord(value:unknown):value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
