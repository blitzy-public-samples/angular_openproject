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

import { HalLinkError } from './errors';

/*
 * A reader for the relations of a document the caller already holds: no class
 * hierarchy, no caching, no writes, so a reader and not a resource layer.
 */

/** The HTTP methods the API declares on a link. */
export type HalMethod = 'get'|'post'|'put'|'patch'|'delete';

/**
 * One entry of a document's `_links`, field for field the shape the Angular
 * `HalLinkInterface` carries, so both layers read the same payload.
 *
 * `href` is nullable because the API writes `null` for an action that exists but
 * cannot be followed in the caller's context, and `templated` marks the hrefs
 * that still carry `{placeholder}` segments.
 */
export interface HalLink {
  href:string|null;
  /**
   * Kept wider than `HalMethod` on purpose: the API declares those five methods
   * on its links, but a link naming one this client does not know is still read
   * rather than discarded.
   */
  method?:string;
  title?:string;
  templated?:boolean;
  payload?:unknown;
  type?:string;
  identifier?:string;
  displayId?:string;
}

/**
 * The shape this reader accepts: the narrowed view of an API document once its
 * `_links` and `_embedded` maps are known to be objects. Callers pass an API
 * response as `unknown` and read it through the functions below.
 */
export interface HalResourceShape {
  _links?:Record<string, HalLink|undefined>;
  _embedded?:Record<string, unknown>;
}

/**
 * The object view of a value whose shape is not known yet, for reading a
 * document by key.
 *
 * `null`, an array and a primitive are each `undefined`: none of them carries
 * fields to read by name.
 */
export function asRecord(value:unknown):Record<string, unknown>|undefined {
  return isRecord(value) ? value : undefined;
}

/**
 * A string field of a document, or `undefined` when it carries anything else
 * there, a missing key and a document the caller does not hold included.
 */
export function readField(record:Record<string, unknown>|undefined, key:string):string|undefined {
  const value = record?.[key];

  return typeof value === 'string' ? value : undefined;
}

/**
 * The link named by `rel`, or `undefined` when the document carries no such
 * relation or carries something other than an object there.
 *
 * Never throws, for a document that is not an object, a primitive, an array or
 * a missing `_links` all read as "no such link". Use `extractLink` where the
 * relation is required.
 */
export function findLink(resource:unknown, rel:string):HalLink | undefined {
  const link = linksOf(resource)?.[rel];

  return isLinkObject(link) ? link : undefined;
}

/**
 * The link named by `rel`, for callers that cannot proceed without it.
 *
 * Throws `HalLinkError` naming the relation when it is absent, when it is not an
 * object, or when its `href` is not a non-empty string. The message is a
 * developer diagnostic and carries no header, token or body content; the text a
 * user sees comes from the caller.
 */
export function extractLink(resource:unknown, rel:string):HalLink {
  const link = findLink(resource, rel);

  if (link === undefined) {
    throw new HalLinkError(`Missing HAL link "${rel}"`);
  }

  if (typeof link.href !== 'string' || link.href.trim() === '') {
    throw new HalLinkError(`HAL link "${rel}" has no href`);
  }

  return link;
}

/**
 * The elements of the collection embedded under `rel`, which defaults to
 * `elements` because that is the relation every API collection embeds.
 *
 * Returns a new array, so a caller that sorts or appends cannot alter the parsed
 * document, and `[]` when the relation is absent. Throws `HalLinkError` when the
 * relation is present but is not an array. The element type is the caller's
 * declaration: this reader cannot verify it.
 */
export function extractCollection<T>(resource:unknown, rel = 'elements'):T[] {
  const collection = embeddedOf(resource)?.[rel];

  if (collection === undefined) {
    return [];
  }

  if (!isUnknownArray(collection)) {
    throw new HalLinkError(`HAL relation "${rel}" is not a collection`);
  }

  return [...collection] as T[];
}

/**
 * The single resource embedded under `rel`, such as a work package's `schema`.
 *
 * Throws `HalLinkError` when the relation is absent or holds anything but an
 * object to read by key: a primitive, `null` and an array each fail here instead
 * of being handed back for the caller to read fields off. There is no default
 * relation because callers name what they need. The shape is the caller's
 * declaration: this reader cannot verify it.
 */
export function extractEmbedded<T>(resource:unknown, rel:string):T {
  const embedded = embeddedOf(resource);

  if (embedded === undefined) {
    throw new HalLinkError(`Missing HAL embedded relation "${rel}"`);
  }

  const value = embedded[rel];

  if (value === undefined) {
    throw new HalLinkError(`Missing HAL embedded relation "${rel}"`);
  }

  if (!isRecord(value)) {
    throw new HalLinkError(`HAL embedded relation "${rel}" is not an object to read by key`);
  }

  return value as T;
}

/**
 * Whether the API already stores the query a view shows.
 *
 * The test the replaced pages apply: a document without an identifier, or with
 * the `'new'` placeholder one carries before it is created, has nothing to write
 * to and can only be saved under a name. An identifier written as a number names
 * a stored query once it is finite, because that is an id the API can address.
 */
export function isPersistedQuery(resource:unknown):boolean {
  const id = asRecord(resource)?.id;

  if (typeof id === 'string') {
    return id !== '' && id !== 'new';
  }

  return typeof id === 'number' && Number.isFinite(id);
}

/**
 * A document's `_links` map, or `undefined` when the document is not an object
 * or carries no map there.
 */
function linksOf(resource:unknown):Record<string, unknown>|undefined {
  const links = isRecord(resource) ? resource._links : undefined;

  return isRecord(links) ? links : undefined;
}

/**
 * A document's `_embedded` map, or `undefined` when the document is not an
 * object or carries no map there.
 */
function embeddedOf(resource:unknown):Record<string, unknown>|undefined {
  const embedded = isRecord(resource) ? resource._embedded : undefined;

  return isRecord(embedded) ? embedded : undefined;
}

/** Whether a `_links` entry is a link object rather than a primitive or an array. */
function isLinkObject(value:unknown):value is HalLink {
  return isRecord(value);
}

function isRecord(value:unknown):value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUnknownArray(value:unknown):value is unknown[] {
  return Array.isArray(value);
}
