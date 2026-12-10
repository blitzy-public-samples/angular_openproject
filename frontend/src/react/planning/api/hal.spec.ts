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
  asRecord, extractCollection, extractEmbedded, extractLink, findLink, isPersistedQuery, readField,
} from './hal';
import { HalLinkError } from './errors';

/*
 * The reader is the single place the planning views read a HAL document, so these
 * specs pin what it answers for each shape a document can arrive in: a relation
 * the client may follow, a relation the API left unfollowable, a relation that is
 * absent or malformed, a field that is not the string a caller reads, and the
 * identifier that decides whether the query on screen is one the API stores.
 */

const SELF_REL = 'self';
const ICAL_REL = 'icalUrl';
const SELF_HREF = '/api/v3/queries/1';
const TEMPLATED_HREF = '/projects/demo/queries/1/ical/{?token_name}';
const TOKEN_PLACEHOLDER = '{?token_name}';

/** One element of a collection response, as its callers declare it. */
interface QueryElement {
  id:string;
}

/** The single resource a work package embeds under `schema`. */
interface SchemaResource {
  id:string;
}

/** A query response carrying a followable `self` and a templated `icalUrl`. */
const queryDocument = {
  _type: 'Query',
  id: '1',
  _links: {
    self: { href: SELF_HREF, method: 'get' },
    icalUrl: { href: TEMPLATED_HREF, method: 'post', templated: true },
  },
};

/** A collection response, the shape every API index embeds under `elements`. */
const collectionDocument = {
  _embedded: {
    elements: [{ id: '1' }, { id: '2' }],
  },
};

const schemaDocument = {
  _embedded: {
    schema: { id: '9-1' },
  },
};

/** Documents that carry no relation at all, which is not an error to look up. */
const absentRelations:{ shape:string; resource:unknown }[] = [
  { shape: 'a null document', resource: null },
  { shape: 'an undefined document', resource: undefined },
  { shape: 'a primitive document', resource: 'string' },
  { shape: 'a document without links', resource: {} },
  { shape: 'a null links map', resource: { _links: null } },
  { shape: 'a null relation', resource: { _links: { self: null } } },
];

/** Documents whose relation exists but carries no href the client may follow. */
const unusableHrefs:{ shape:string; resource:unknown }[] = [
  { shape: 'a null href', resource: { _links: { self: { href: null } } } },
  { shape: 'an empty href', resource: { _links: { self: { href: '' } } } },
  { shape: 'a blank href', resource: { _links: { self: { href: '   ' } } } },
];

/** Documents whose collection relation is present but is not an array. */
const notCollections:{ shape:string; resource:unknown }[] = [
  { shape: 'an object', resource: { _embedded: { elements: { id: '1' } } } },
  { shape: 'a string', resource: { _embedded: { elements: 'nope' } } },
];

/** Documents whose embedded relation holds no resource. */
const notResources:{ shape:string; resource:unknown }[] = [
  { shape: 'a document without embedded relations', resource: {} },
  { shape: 'an empty embedded map', resource: { _embedded: {} } },
  { shape: 'a string', resource: { _embedded: { schema: 'nope' } } },
  { shape: 'a number', resource: { _embedded: { schema: 9 } } },
  // An array carries no fields to read by name, so it is not a resource however
  // many entries it holds.
  { shape: 'an array', resource: { _embedded: { schema: [] } } },
];

/** Values that carry no fields to read by name. */
const notRecords:{ shape:string; value:unknown }[] = [
  { shape: 'null', value: null },
  { shape: 'undefined', value: undefined },
  { shape: 'an array', value: [] },
  { shape: 'a string', value: 'text' },
  { shape: 'a number', value: 9 },
];

/** Fields holding something other than the string a caller reads. */
const nonStringFields:{ shape:string; record:Record<string, unknown> }[] = [
  { shape: 'a number', record: { name: 9 } },
  { shape: 'a boolean', record: { name: true } },
  { shape: 'null', record: { name: null } },
  { shape: 'an object', record: { name: { href: SELF_HREF } } },
  { shape: 'an array', record: { name: ['a'] } },
];

/** Documents naming a query the API stores, so the view has something to write to. */
const storedQueries:{ shape:string; resource:unknown }[] = [
  { shape: 'a string id', resource: { id: '1' } },
  { shape: 'a numeric id', resource: { id: 7 } },
  { shape: 'a zero id', resource: { id: 0 } },
];

/** Documents naming no stored query, so the view can only be saved under a new name. */
const unstoredQueries:{ shape:string; resource:unknown }[] = [
  { shape: 'a document without an id', resource: {} },
  { shape: 'the placeholder id', resource: { id: 'new' } },
  { shape: 'an empty id', resource: { id: '' } },
  { shape: 'an infinite id', resource: { id: Number.POSITIVE_INFINITY } },
  { shape: 'a NaN id', resource: { id: Number.NaN } },
  { shape: 'a boolean id', resource: { id: true } },
  { shape: 'a null id', resource: { id: null } },
  { shape: 'no document at all', resource: undefined },
];

/** The Error a throwing call raised, so a spec can assert on its class and message. */
function thrownBy(run:() => unknown):Error {
  try {
    run();
  } catch (error) {
    if (error instanceof Error) {
      return error;
    }

    throw error;
  }

  throw new Error('Expected the call to throw, but it returned.');
}

describe('hal', () => {
  describe('asRecord', () => {
    it('returns the document itself, for reading by key', () => {
      const document = { id: '1', name: 'Query' };

      expect(asRecord(document)).toBe(document);
    });

    it.each(notRecords)('returns undefined for $shape', ({ value }) => {
      expect(asRecord(value)).toBeUndefined();
    });
  });

  describe('readField', () => {
    it('returns the string the document carries under the key', () => {
      expect(readField({ name: 'Query' }, 'name')).toBe('Query');
    });

    // An absent key and a field holding something else are the same answer: the
    // caller has no string to render, and neither shape is an error to read.
    it('returns undefined for a key the document does not carry', () => {
      expect(readField({ name: 'Query' }, 'title')).toBeUndefined();
    });

    it.each(nonStringFields)('returns undefined for $shape', ({ record }) => {
      expect(readField(record, 'name')).toBeUndefined();
    });

    it('returns undefined for a document it was not given', () => {
      expect(readField(undefined, 'name')).toBeUndefined();
    });
  });

  describe('findLink', () => {
    it('returns the relation the document carries', () => {
      const link = findLink(queryDocument, SELF_REL);

      expect(link).toBe(queryDocument._links.self);
      expect(link?.href).toBe(SELF_HREF);
      expect(link?.method).toBe('get');
    });

    it('returns a templated relation as the API sent it, placeholders and all', () => {
      const link = findLink(queryDocument, ICAL_REL);

      expect(link?.href).toBe(TEMPLATED_HREF);
      expect(link?.templated).toBe(true);
      expect(link?.method).toBe('post');
    });

    it.each(absentRelations)('returns undefined for $shape', ({ resource }) => {
      expect(findLink(resource, SELF_REL)).toBeUndefined();
    });

    // findLink answers "does the API declare this relation". Whether the client
    // may follow it is extractLink's question, so an entry the API left without
    // an href is still reported here rather than silently dropped.
    it.each(unusableHrefs)('returns the declared relation holding $shape', ({ resource }) => {
      expect(findLink(resource, SELF_REL)).toBeDefined();
    });
  });

  describe('extractLink', () => {
    it('returns the very relation the document carries', () => {
      expect(extractLink(queryDocument, SELF_REL)).toBe(queryDocument._links.self);
      expect(extractLink(queryDocument, SELF_REL).href).toBe(SELF_HREF);
    });

    // Expansion is the caller's work: endpoints.ts substitutes template values
    // into the href, so the reader must hand the placeholder over untouched.
    it('leaves a templated href unexpanded', () => {
      const link = extractLink(queryDocument, ICAL_REL);

      expect(link.href).toBe(TEMPLATED_HREF);
      expect(link.href).toContain(TOKEN_PLACEHOLDER);
      expect(link.templated).toBe(true);
    });

    it.each(absentRelations)('throws for $shape', ({ resource }) => {
      expect(() => extractLink(resource, SELF_REL)).toThrow(HalLinkError);
    });

    it.each(unusableHrefs)('throws for $shape', ({ resource }) => {
      expect(() => extractLink(resource, SELF_REL)).toThrow(HalLinkError);
    });

    it('raises a HalLinkError naming the relation it could not find', () => {
      const error = thrownBy(() => extractLink({}, ICAL_REL));

      expect(error).toBeInstanceOf(HalLinkError);
      expect(error).toBeInstanceOf(Error);
      expect(error.name).toBe('HalLinkError');
      expect(error.message).toContain(ICAL_REL);
    });

    it('raises a HalLinkError, never a bare Error, when the href is unusable', () => {
      const error = thrownBy(() => extractLink({ _links: { self: { href: null } } }, SELF_REL));

      expect(error).toBeInstanceOf(HalLinkError);
      expect(error.message).toContain(SELF_REL);
    });

    it('keeps credentials and request headers out of its diagnostic', () => {
      const error = thrownBy(() => extractLink({}, ICAL_REL));

      expect(error.message).not.toMatch(/csrf|authorization|bearer|cookie/i);
    });
  });

  describe('extractCollection', () => {
    it('returns the elements of the default relation, in document order', () => {
      const elements = extractCollection<QueryElement>(collectionDocument);

      expect(elements.map((element) => element.id)).toEqual(['1', '2']);
    });

    it('returns a distinct array, so a caller cannot mutate the parsed document', () => {
      const elements = extractCollection<QueryElement>(collectionDocument);

      expect(elements).not.toBe(collectionDocument._embedded.elements);
      expect(elements).toEqual(collectionDocument._embedded.elements);

      elements.length = 0;

      expect(collectionDocument._embedded.elements).toHaveLength(2);
    });

    it.each([
      { shape: 'a document without embedded relations', resource: {} },
      { shape: 'an empty embedded map', resource: { _embedded: {} } },
    ])('returns no elements for $shape', ({ resource }) => {
      expect(extractCollection<QueryElement>(resource)).toEqual([]);
    });

    it.each(notCollections)('throws when the collection is $shape', ({ resource }) => {
      expect(() => extractCollection(resource)).toThrow(HalLinkError);
    });

    it('throws when the collection is null rather than reporting an empty one', () => {
      expect(() => extractCollection({ _embedded: { elements: null } })).toThrow(HalLinkError);
    });

    it('reads the relation the caller names instead of the default', () => {
      const document = {
        _embedded: {
          elements: [{ id: '1' }],
          results: [{ id: '7' }, { id: '8' }],
        },
      };

      expect(extractCollection<QueryElement>(document, 'results').map((element) => element.id)).toEqual(['7', '8']);
    });
  });

  describe('extractEmbedded', () => {
    it('returns the embedded resource itself, read as the type its caller declares', () => {
      const schema = extractEmbedded<SchemaResource>(schemaDocument, 'schema');

      expect(schema).toBe(schemaDocument._embedded.schema);
      expect(schema.id).toBe('9-1');
    });

    it.each(notResources)('throws for $shape', ({ resource }) => {
      expect(() => extractEmbedded(resource, 'schema')).toThrow(HalLinkError);
    });

    it('throws rather than returning null when the relation holds null', () => {
      const error = thrownBy(() => extractEmbedded({ _embedded: { schema: null } }, 'schema'));

      expect(error).toBeInstanceOf(HalLinkError);
    });

    it('raises a HalLinkError naming the relation it could not find', () => {
      const error = thrownBy(() => extractEmbedded({ _embedded: {} }, 'schema'));

      expect(error).toBeInstanceOf(HalLinkError);
      expect(error.message).toContain('schema');
    });
  });

  describe('isPersistedQuery', () => {
    it.each(storedQueries)('returns true for $shape', ({ resource }) => {
      expect(isPersistedQuery(resource)).toBe(true);
    });

    // The pending-creation test the replaced pages apply: without an addressable
    // id there is nothing to write to, so the chrome offers a save under a new
    // name instead of an update of the query on screen.
    it.each(unstoredQueries)('returns false for $shape', ({ resource }) => {
      expect(isPersistedQuery(resource)).toBe(false);
    });
  });
});

