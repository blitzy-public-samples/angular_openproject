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
  HalApiError,
  HalClientError,
  HalLinkError,
  halApiErrorFromResponse,
  isHalApiError,
  messageFor,
} from './errors';

const SUBJECT_MESSAGE = "Subject can't be blank";
const START_DATE_MESSAGE = 'Start date is invalid';
const MULTIPLE_ERRORS_IDENTIFIER = 'urn:openproject-org:api:v3:errors:MultipleErrors';
const PROPERTY_ERROR_IDENTIFIER = 'urn:openproject-org:api:v3:errors:PropertyConstraintViolation';
const GENERIC_FALLBACK = 'generic';

/** The HAL body a 422 sends when several fields of the submitted resource are invalid. */
const multipleErrorsBody = {
  _type: 'Error',
  message: 'Multiple fields are invalid.',
  errorIdentifier: MULTIPLE_ERRORS_IDENTIFIER,
  _embedded: {
    errors: [
      {
        _type: 'Error',
        message: SUBJECT_MESSAGE,
        _embedded: { details: { attribute: 'subject' } },
      },
      {
        _type: 'Error',
        message: START_DATE_MESSAGE,
        _embedded: { details: { attribute: 'startDate' } },
      },
    ],
  },
};

/** The HAL body a 422 sends when a single field is invalid. */
const singleErrorBody = {
  _type: 'Error',
  message: SUBJECT_MESSAGE,
  errorIdentifier: PROPERTY_ERROR_IDENTIFIER,
  _embedded: { details: { attribute: 'subject' } },
};

describe('errors', () => {
  describe('halApiErrorFromResponse', () => {
    it.each([
      { status: 401, message: 'Unauthorized.' },
      { status: 403, message: 'Forbidden.' },
      { status: 404, message: 'Not found.' },
      { status: 409, message: 'Conflict.' },
      { status: 500, message: 'Server error.' },
    ])('keeps the status and the message the API sent for $status', ({ status, message }) => {
      const error = halApiErrorFromResponse(status, { _type: 'Error', message });

      expect(error).toBeInstanceOf(HalApiError);
      expect(error.status).toBe(status);
      expect(error.message).toBe(message);
    });

    it.each([
      { status: 401, diagnostic: 'Unauthorized (401)' },
      { status: 403, diagnostic: 'Forbidden (403)' },
      { status: 404, diagnostic: 'Not found (404)' },
      { status: 409, diagnostic: 'Conflict (409)' },
      { status: 422, diagnostic: 'Validation failed (422)' },
      { status: 500, diagnostic: 'Server error (500)' },
      { status: 503, diagnostic: 'Server error (503)' },
    ])('names the status when the body carries no message ($status)', ({ status, diagnostic }) => {
      const error = halApiErrorFromResponse(status, {});

      expect(error.status).toBe(status);
      expect(error.message).toBe(diagnostic);
      expect(error.errors).toEqual([]);
    });

    it.each([
      { shape: 'null', body: null },
      { shape: 'undefined', body: undefined },
      { shape: 'a plain string', body: 'oops' },
      { shape: 'an empty array', body: [] as unknown[] },
      { shape: 'an object without error fields', body: { foo: 'bar' } },
    ])('falls back without throwing for $shape', ({ body }) => {
      const error = halApiErrorFromResponse(400, body);

      expect(error).toBeInstanceOf(HalApiError);
      expect(error.status).toBe(400);
      expect(error.errors).toEqual([]);
      expect(error.message).toBe('Request failed with status 400');
    });

    it('reports a malformed nested error list as no field messages', () => {
      const error = halApiErrorFromResponse(422, {
        _type: 'Error',
        _embedded: { errors: [[{ message: 'nested' }]] },
      });

      expect(error.status).toBe(422);
      expect(error.errors).toEqual([]);
      expect(error.message).toBe('Validation failed (422)');
    });

    it('does not read an array body as an error document', () => {
      const error = halApiErrorFromResponse(422, [{ message: 'not a document' }]);

      expect(error).toBeInstanceOf(HalApiError);
      expect(error.errors).toEqual([]);
      expect(error.message).toBe('Validation failed (422)');
    });

    it('exposes every field message of a multiple-error response, in order', () => {
      const error = halApiErrorFromResponse(422, multipleErrorsBody);

      expect(error.status).toBe(422);
      expect(error.errors).toEqual([
        { message: SUBJECT_MESSAGE, attribute: 'subject' },
        { message: START_DATE_MESSAGE, attribute: 'startDate' },
      ]);
      expect(error.message).toBe('Multiple fields are invalid.');
      expect(error.message).not.toContain(SUBJECT_MESSAGE);
      expect(error.message).not.toContain(START_DATE_MESSAGE);
    });

    it('keeps the field messages when a multiple-error body carries no message of its own', () => {
      const error = halApiErrorFromResponse(422, { _embedded: multipleErrorsBody._embedded });

      expect(error.message).toBe('Validation failed (422)');
      expect(error.errors).toEqual([
        { message: SUBJECT_MESSAGE, attribute: 'subject' },
        { message: START_DATE_MESSAGE, attribute: 'startDate' },
      ]);
    });

    it('maps the single-error shape to one field message naming its attribute', () => {
      const error = halApiErrorFromResponse(422, singleErrorBody);

      expect(error.message).toBe(SUBJECT_MESSAGE);
      expect(error.errors).toEqual([{ message: SUBJECT_MESSAGE, attribute: 'subject' }]);
      expect(error.errorIdentifier).toBe(PROPERTY_ERROR_IDENTIFIER);
    });

    it('maps a single-error shape without a details attribute to a field message without one', () => {
      const error = halApiErrorFromResponse(422, { _type: 'Error', message: SUBJECT_MESSAGE, _embedded: {} });

      expect(error.errors).toEqual([{ message: SUBJECT_MESSAGE }]);
      expect(error.errors[0].attribute).toBeUndefined();
    });

    it('carries the error identifier the API sent', () => {
      expect(halApiErrorFromResponse(422, singleErrorBody).errorIdentifier).toBe(PROPERTY_ERROR_IDENTIFIER);
      expect(halApiErrorFromResponse(422, multipleErrorsBody).errorIdentifier).toBe(MULTIPLE_ERRORS_IDENTIFIER);
    });

    it('leaves the error identifier undefined when the body carries none', () => {
      expect(halApiErrorFromResponse(409, { message: 'Conflict.' }).errorIdentifier).toBeUndefined();
    });

    it('keeps the requested URL for diagnostics', () => {
      expect(halApiErrorFromResponse(404, {}, '/api/v3/queries/7').url).toBe('/api/v3/queries/7');
      expect(halApiErrorFromResponse(404, {}).url).toBeUndefined();
    });
  });

  describe('HalApiError', () => {
    it('is an Error with a name, a status and an empty field list by default', () => {
      const error = new HalApiError(409, 'Conflict.');

      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(HalApiError);
      expect(error.name).toBe('HalApiError');
      expect(error.status).toBe(409);
      expect(error.message).toBe('Conflict.');
      expect(error.errors).toEqual([]);
      expect(error.errorIdentifier).toBeUndefined();
      expect(error.url).toBeUndefined();
      expect(error.cause).toBeUndefined();
    });

    it('keeps every option it is given, including the cause', () => {
      const cause = new Error('socket hang up');
      const error = new HalApiError(422, 'Validation failed.', {
        errors: [{ message: SUBJECT_MESSAGE, attribute: 'subject' }],
        errorIdentifier: PROPERTY_ERROR_IDENTIFIER,
        cause,
        url: '/api/v3/work_packages/42',
      });

      expect(error.errors).toEqual([{ message: SUBJECT_MESSAGE, attribute: 'subject' }]);
      expect(error.errorIdentifier).toBe(PROPERTY_ERROR_IDENTIFIER);
      expect(error.cause).toBe(cause);
      expect(error.url).toBe('/api/v3/work_packages/42');
    });

    it('copies the field errors instead of aliasing the array it is given', () => {
      const fieldErrors = [{ message: SUBJECT_MESSAGE }];
      const error = new HalApiError(422, 'Validation failed.', { errors: fieldErrors });

      fieldErrors.push({ message: START_DATE_MESSAGE });

      expect(error.errors).toEqual([{ message: SUBJECT_MESSAGE }]);
    });
  });

  describe('HalLinkError', () => {
    it('is an Error that keeps its name, message and cause', () => {
      const cause = new Error('the document carries no update link');
      const error = new HalLinkError('The HAL document has no update link.', { cause });

      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(HalLinkError);
      expect(error.name).toBe('HalLinkError');
      expect(error.message).toBe('The HAL document has no update link.');
      expect(error.cause).toBe(cause);
      expect(new HalLinkError('The HAL document has no update link.').cause).toBeUndefined();
    });
  });

  describe('HalClientError', () => {
    it('is an Error that keeps its name, message and cause', () => {
      const cause = new Error('fetch rejected');
      const error = new HalClientError('The request could not be sent.', { cause });

      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(HalClientError);
      expect(error.name).toBe('HalClientError');
      expect(error.message).toBe('The request could not be sent.');
      expect(error.cause).toBe(cause);
      expect(new HalClientError('The request could not be sent.').cause).toBeUndefined();
    });
  });

  describe('isHalApiError', () => {
    it('recognises a HalApiError, whether it was built directly or mapped from a response', () => {
      expect(isHalApiError(new HalApiError(409, 'Conflict.'))).toBe(true);
      expect(isHalApiError(halApiErrorFromResponse(404, {}))).toBe(true);
    });

    it.each([
      { name: 'a plain Error', value: new Error('x') },
      { name: 'a HalLinkError', value: new HalLinkError('x') },
      { name: 'a HalClientError', value: new HalClientError('x') },
      { name: 'a plain object', value: {} },
      { name: 'null', value: null },
      { name: 'undefined', value: undefined },
      { name: 'a string', value: 'x' },
    ])('rejects $name', ({ value }) => {
      expect(isHalApiError(value)).toBe(false);
    });
  });

  describe('messageFor', () => {
    it('returns the API message when the API sent one, even alongside field messages', () => {
      const error = new HalApiError(422, 'Validation failed.', { errors: [{ message: SUBJECT_MESSAGE }] });

      expect(messageFor(error, GENERIC_FALLBACK)).toBe('Validation failed.');
      expect(messageFor(halApiErrorFromResponse(409, { message: 'Conflict.' }), GENERIC_FALLBACK)).toBe('Conflict.');
    });

    it('joins the field messages when the API message is empty', () => {
      const error = new HalApiError(422, '', {
        errors: [
          { message: SUBJECT_MESSAGE, attribute: 'subject' },
          { message: START_DATE_MESSAGE, attribute: 'startDate' },
        ],
      });

      expect(messageFor(error, GENERIC_FALLBACK)).toBe(`${SUBJECT_MESSAGE}\n${START_DATE_MESSAGE}`);
    });

    it('ignores a message that is only whitespace', () => {
      const error = new HalApiError(422, '   ', { errors: [{ message: SUBJECT_MESSAGE }] });

      expect(messageFor(error, GENERIC_FALLBACK)).toBe(SUBJECT_MESSAGE);
    });

    it('skips field messages that are blank', () => {
      const error = new HalApiError(422, '', { errors: [{ message: '   ' }, { message: SUBJECT_MESSAGE }] });

      expect(messageFor(error, GENERIC_FALLBACK)).toBe(SUBJECT_MESSAGE);
    });

    it.each([
      { name: 'a HalLinkError', value: new HalLinkError('no update link') },
      { name: 'a HalClientError', value: new HalClientError('no csrf token') },
      { name: 'a plain Error', value: new Error('boom') },
      { name: 'null', value: null },
      { name: 'undefined', value: undefined },
      { name: 'a string', value: 'oops' },
      { name: 'a plain object', value: { message: 'not an error document' } },
    ])('returns the given fallback for $name', ({ value }) => {
      expect(messageFor(value, GENERIC_FALLBACK)).toBe(GENERIC_FALLBACK);
    });

    it('never throws and never returns an empty string', () => {
      const oddValues:unknown[] = [
        null,
        undefined,
        {},
        'oops',
        new Error('boom'),
        new HalLinkError('no update link'),
        new HalClientError('no csrf token'),
        new HalApiError(422, '', { errors: [{ message: '   ' }] }),
      ];

      oddValues.forEach((value) => {
        expect(() => messageFor(value, GENERIC_FALLBACK)).not.toThrow();
        expect(messageFor(value, GENERIC_FALLBACK)).not.toBe('');
      });
    });

    it('falls back to its own last-resort message when the caller passes an empty fallback', () => {
      expect(messageFor(new Error('boom'), '')).toBe('Unknown error');
      expect(messageFor(null, '   ')).toBe('Unknown error');
    });
  });
});
