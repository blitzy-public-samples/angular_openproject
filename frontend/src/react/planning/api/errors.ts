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

/**
 * One field-level message returned by the API, optionally naming the attribute
 * the message belongs to. Filled from `_embedded.details.attribute` for a single
 * error and from `_embedded.errors[]` for a multiple error.
 */
export interface HalApiFieldError {
  message:string;
  attribute?:string;
}

export interface HalApiErrorOptions {
  errors?:HalApiFieldError[];
  errorIdentifier?:string;
  cause?:unknown;
  url?:string;
}

/** Last-resort message, so that no caller can end up rendering an empty string. */
const UNKNOWN_ERROR_MESSAGE = 'Unknown error';

/**
 * A failure the API reported through a HAL error document, carrying the HTTP
 * status, the API's own message, the error identifier and every field message.
 */
export class HalApiError extends Error {
  readonly name = 'HalApiError';

  readonly status:number;

  readonly errors:HalApiFieldError[];

  readonly errorIdentifier?:string;

  /** The requested URL, kept for diagnostics. It is never rendered to the user. */
  readonly url?:string;

  constructor(status:number, message:string, options:HalApiErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.status = status;
    this.errors = options.errors === undefined ? [] : [...options.errors];
    this.errorIdentifier = options.errorIdentifier;
    this.url = options.url;
    // Keeps `instanceof` working once the class is transpiled to a plain function.
    Object.setPrototypeOf(this, HalApiError.prototype);
  }
}

/**
 * A HAL document did not carry what the caller required: an absent relation, an
 * empty or missing href, a relation of the wrong shape, a templated href that
 * cannot be expanded, or an href pointing outside the page's origin.
 */
export class HalLinkError extends Error {
  readonly name = 'HalLinkError';

  constructor(message:string, options:{ cause?:unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    Object.setPrototypeOf(this, HalLinkError.prototype);
  }
}

/**
 * The request could not be issued or completed: the `csrf-token` meta tag is
 * missing, `fetch` rejected, or a successful response body could not be parsed.
 */
export class HalClientError extends Error {
  readonly name = 'HalClientError';

  constructor(message:string, options:{ cause?:unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    Object.setPrototypeOf(this, HalClientError.prototype);
  }
}

export function isHalApiError(error:unknown):error is HalApiError {
  return error instanceof HalApiError;
}

/**
 * The single message helper: an API message when there is one, the field
 * messages when the API only reported those, and the caller's fallback for
 * every other failure. It never throws and never returns an empty string.
 */
export function messageFor(error:unknown, fallback:string):string {
  if (isHalApiError(error)) {
    if (isNonEmptyString(error.message)) {
      return error.message;
    }

    const fieldMessages = error.errors
      .map((fieldError) => fieldError.message)
      .filter(isNonEmptyString);

    if (fieldMessages.length > 0) {
      return fieldMessages.join('\n');
    }
  }

  return isNonEmptyString(fallback) ? fallback : UNKNOWN_ERROR_MESSAGE;
}

/**
 * Maps a failed response onto a typed error. The HAL body is parsed defensively:
 * anything that is not a document with usable fields falls back to a fixed
 * diagnostic derived from the status, so no body, header or token is ever
 * formatted into a user-facing message.
 */
export function halApiErrorFromResponse(status:number, body:unknown, url?:string):HalApiError {
  const parsed = parseHalErrorBody(body);

  return new HalApiError(status, parsed.message ?? diagnosticForStatus(status), {
    errors: parsed.errors,
    errorIdentifier: parsed.errorIdentifier,
    url,
  });
}

interface ParsedHalErrorBody {
  message?:string;
  errorIdentifier?:string;
  errors:HalApiFieldError[];
}

function parseHalErrorBody(body:unknown):ParsedHalErrorBody {
  if (!isRecord(body)) {
    return { errors: [] };
  }

  return {
    message: nonEmptyStringOrUndefined(body.message),
    errorIdentifier: nonEmptyStringOrUndefined(body.errorIdentifier),
    errors: collectFieldErrors(body),
  };
}

function collectFieldErrors(body:Record<string, unknown>):HalApiFieldError[] {
  const embedded = body._embedded;

  if (!isRecord(embedded)) {
    return [];
  }

  const nestedErrors = embedded.errors;
  if (isRecordArray(nestedErrors)) {
    return nestedErrors
      .map(fieldErrorFrom)
      .filter((fieldError):fieldError is HalApiFieldError => fieldError !== undefined);
  }

  // A single error names the offending attribute on its details object. It is
  // only reported as a field message when no per-field list was sent, so the
  // same text is never reported twice.
  const message = nonEmptyStringOrUndefined(body.message);
  if (message === undefined) {
    return [];
  }

  const details = embedded.details;
  const attribute = isRecord(details) ? nonEmptyStringOrUndefined(details.attribute) : undefined;

  return [attribute === undefined ? { message } : { message, attribute }];
}

function fieldErrorFrom(record:Record<string, unknown>):HalApiFieldError | undefined {
  const message = nonEmptyStringOrUndefined(record.message);

  if (message === undefined) {
    return undefined;
  }

  const embedded = record._embedded;
  const details = isRecord(embedded) ? embedded.details : undefined;
  const attribute = isRecord(details) ? nonEmptyStringOrUndefined(details.attribute) : undefined;

  return attribute === undefined ? { message } : { message, attribute };
}

function diagnosticForStatus(status:number):string {
  switch (status) {
    case 401:
      return 'Unauthorized (401)';
    case 403:
      return 'Forbidden (403)';
    case 404:
      return 'Not found (404)';
    case 409:
      return 'Conflict (409)';
    case 422:
      return 'Validation failed (422)';
    default:
      break;
  }

  if (status >= 500) {
    return `Server error (${status})`;
  }

  return `Request failed with status ${status}`;
}

// A body to read by key. An array is a list of values with no named fields, so
// it is not a record even though `typeof` reports it as an object.
function isRecord(value:unknown):value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRecordArray(value:unknown):value is Record<string, unknown>[] {
  return Array.isArray(value) && value.every(isRecord);
}

function isNonEmptyString(value:unknown):value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function nonEmptyStringOrUndefined(value:unknown):string | undefined {
  return isNonEmptyString(value) ? value : undefined;
}
