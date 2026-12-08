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

import { act, renderHook } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactNode } from 'react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { API_V3_BASE, workPackageFormPath, workPackageSchemaPath } from '../api/endpoints';
import { HalApiError, HalLinkError } from '../api/errors';
import type { HalResourceShape } from '../api/hal';
import { QueryProvider, createQueryClient } from '../state/QueryProvider';
import type { QueryClient } from '../state/QueryProvider';
import { queryKeys } from '../state/keys';
import { buildWorkPackagePayload, readValidationErrors, useWorkPackageForm } from './useWorkPackageForm';
import type {
  UseWorkPackageFormOptions,
  WorkPackageChangeValues,
  WorkPackageFormResult,
} from './useWorkPackageForm';

/*
 * The form half of the one write path the calendar and the team planner share: a
 * drag, a resize or a drop posts its change to the work package form endpoint
 * before anything is written. These cases pin the body that call carries, the
 * value a refused change resolves to, the typed failures a broken answer rejects
 * with, and what the hook keeps and lets go of.
 *
 * Every address below is produced by `../api/endpoints`: the stub answers the
 * URLs built here and rejects every other one, so a request that reached an
 * address the endpoint module does not produce fails the case that made it
 * instead of passing quietly.
 */

const WORK_PACKAGE_ID = 42;
const NAMED_SCHEMA_ID = '9-1';
const FORM_URL = workPackageFormPath(WORK_PACKAGE_ID);
const SCHEMA_URL = workPackageSchemaPath(WORK_PACKAGE_ID);
const NAMED_SCHEMA_URL = workPackageSchemaPath(NAMED_SCHEMA_ID);

// Synthetic throughout: a page token that is plainly a test literal, and ids and
// dates that belong to no record.
const CSRF_TOKEN = 'test-csrf-token';
const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';
const HAL_ACCEPT = 'application/hal+json';
const ASSIGNEE_HREF = `${API_V3_BASE}/users/7`;
const START_DATE = '2024-06-10';
const DUE_DATE = '2024-06-14';
const VALIDATION_MESSAGE = 'must be after the parent start date';

/** One request as the stub saw it: the only record of what went over the wire. */
interface RecordedRequest {
  url:string;
  method:string;
  body:unknown;
  headers:Record<string, string>;
}

/** The answer one stubbed address gives. */
type Route = () => Response;

/** A work package document as the query cache holds it. */
interface CachedWorkPackage extends HalResourceShape {
  lockVersion?:unknown;
}

interface FormDocumentOptions {
  /** `false` answers like a form that carries no projected payload at all. */
  withPayload?:boolean;
  validationErrors?:Record<string, unknown>;
}

let requests:RecordedRequest[] = [];

/** A HAL document, as API v3 answers a call. */
function halDocument(body:unknown, status = 200):Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': HAL_ACCEPT },
  });
}

/** The work package every case builds its payload against. */
function cachedWorkPackage(lockVersion:unknown = 3):CachedWorkPackage {
  return {
    lockVersion,
    _links: { self: { href: `${API_V3_BASE}/work_packages/${WORK_PACKAGE_ID}` } },
  };
}

/** The schema embedded in a form answer. */
const SCHEMA_DOCUMENT:HalResourceShape = {
  _links: { self: { href: SCHEMA_URL } },
};

/** The work package as the form projects it, which is what a patch sends. */
const PROJECTED_PAYLOAD:HalResourceShape = {
  _links: { self: { href: `${API_V3_BASE}/work_packages/${WORK_PACKAGE_ID}` } },
};

/**
 * A form answer in the shape the hook reads: the schema and the projected
 * payload, plus the field messages of a change the API refused.
 */
function formDocument(options:FormDocumentOptions = {}):unknown {
  const embedded:Record<string, unknown> = { schema: SCHEMA_DOCUMENT };

  if (options.withPayload !== false) {
    embedded.payload = PROJECTED_PAYLOAD;
  }

  if (options.validationErrors !== undefined) {
    embedded.validationErrors = options.validationErrors;
  }

  return { _type: 'Form', _embedded: embedded };
}

/**
 * Replaces `fetch` with a stub that records each request and answers it from
 * `routes`.
 *
 * An address with no route is rejected rather than answered, so a request to
 * something `../api/endpoints` does not produce fails the case that made it.
 */
function installFetch(routes:Record<string, Route>):void {
  vi.stubGlobal('fetch', vi.fn((url:string, init:RequestInit = {}) => {
    requests.push({
      url,
      method: init.method ?? 'GET',
      body: typeof init.body === 'string' ? JSON.parse(init.body) as unknown : undefined,
      headers: (init.headers ?? {}) as Record<string, string>,
    });

    const route = routes[url];

    if (route === undefined) {
      return Promise.reject(new Error(`Unexpected request: ${init.method ?? 'GET'} ${url}`));
    }

    return Promise.resolve(route());
  }));
}

/** The only request issued, asserted to be the method and the address expected. */
function onlyRequest(method:string, url:string):RecordedRequest {
  expect(requests).toHaveLength(1);

  const [request] = requests;

  expect(request.method).toBe(method);
  expect(request.url).toBe(url);

  return request;
}

/** Puts a work package document into the cache the hook reads its version from. */
function seedWorkPackage(client:QueryClient, document:CachedWorkPackage):void {
  client.setQueryData(queryKeys.workPackage(WORK_PACKAGE_ID), document);
}

/**
 * Mounts the hook inside the query client of one view.
 *
 * A caller that seeds the cache passes the client it seeded: the hook reads the
 * work package's version and its relations from it.
 */
function mountForm(options:UseWorkPackageFormOptions, client:QueryClient = createQueryClient()) {
  const wrapper = ({ children }:{ children?:ReactNode }) => createElement(QueryProvider, { client }, children);

  return renderHook(() => useWorkPackageForm(options), { wrapper });
}

type MountedForm = ReturnType<typeof mountForm>;

/**
 * Runs one change and resolves with the answer the form gave it.
 *
 * `act` flushes the state the hook sets while the request is in flight and hands
 * back what the callback resolved to, so the assertions read a settled hook.
 */
async function validateChange(
  view:MountedForm,
  values:WorkPackageChangeValues,
):Promise<WorkPackageFormResult> {
  return act(() => view.result.current.validate(values));
}

/**
 * Runs one change the form must not accept and resolves with the rejection.
 *
 * A change that resolved at all fails the case: only a request that failed or a
 * document that could not be read may reject, and a case that expects one has to
 * see it rather than a quietly accepted change.
 */
async function rejectChange(view:MountedForm, values:WorkPackageChangeValues):Promise<Error> {
  const rejection = await act(async () => {
    try {
      await view.result.current.validate(values);
    } catch (error) {
      return error as Error;
    }

    return null;
  });

  if (rejection === null) {
    throw new Error('The change was expected to be rejected, and it was not.');
  }

  return rejection;
}

describe('useWorkPackageForm', () => {
  let csrfMeta:HTMLMetaElement;

  beforeEach(() => {
    // Every spec file shares one browser page, so a meta tag or a route left
    // behind by an earlier case would sign or answer this one's requests.
    document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());

    csrfMeta = document.createElement('meta');
    csrfMeta.name = 'csrf-token';
    csrfMeta.content = CSRF_TOKEN;
    document.head.append(csrfMeta);

    requests = [];
  });

  afterEach(() => {
    csrfMeta.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('buildWorkPackagePayload', () => {
    it('carries a plain attribute at the top level and adds nothing else', () => {
      const payload = buildWorkPackagePayload({
        lockVersion: 3,
        reference: cachedWorkPackage(),
        values: { startDate: START_DATE, dueDate: DUE_DATE },
      });

      expect(payload).toEqual({
        lockVersion: 3,
        _links: {},
        startDate: START_DATE,
        dueDate: DUE_DATE,
      });
      // No `_meta`, no field the change never touched: the key set is the contract.
      expect(Object.keys(payload)).toEqual(['lockVersion', '_links', 'startDate', 'dueDate']);
    });

    it('writes a relation its reference declares into the links', () => {
      const payload = buildWorkPackagePayload({
        lockVersion: 3,
        reference: { _links: { assignee: { href: ASSIGNEE_HREF } } },
        values: { assignee: { href: ASSIGNEE_HREF } },
      });

      expect(payload._links).toEqual({ assignee: { href: ASSIGNEE_HREF } });
      expect(payload).not.toHaveProperty('assignee');
      expect(Object.keys(payload)).toEqual(['lockVersion', '_links']);
    });

    it('sends a cleared relation as an empty href', () => {
      const payload = buildWorkPackagePayload({
        lockVersion: 3,
        reference: { _links: { assignee: { href: ASSIGNEE_HREF } } },
        values: { assignee: null },
      });

      expect(payload._links).toEqual({ assignee: { href: null } });
    });

    it('skips an unchanged value and leaves both of its inputs as they were', () => {
      const values:WorkPackageChangeValues = { startDate: START_DATE, dueDate: undefined };
      const reference:HalResourceShape = { _links: { assignee: { href: ASSIGNEE_HREF } } };
      const valuesBefore = structuredClone(values);
      const referenceBefore = structuredClone(reference);

      const payload = buildWorkPackagePayload({ lockVersion: 0, reference, values });

      // A version of `0` is a version and not an absence, so it travels as given.
      expect(payload.lockVersion).toBe(0);
      // The value that was given travels; the one left `undefined` never appears.
      expect(Object.keys(payload)).toEqual(['lockVersion', '_links', 'startDate']);
      expect(payload).not.toHaveProperty('dueDate');
      expect(values).toEqual(valuesBefore);
      expect(Object.keys(values)).toEqual(['startDate', 'dueDate']);
      expect(reference).toEqual(referenceBefore);
    });
  });

  describe('readValidationErrors', () => {
    it('reports the field messages a form carried and skips an entry without one', () => {
      const errors = readValidationErrors({
        _embedded: {
          validationErrors: {
            startDate: { _type: 'Error', message: VALIDATION_MESSAGE },
            dueDate: { _type: 'Error' },
          },
        },
      });

      expect(errors).toEqual([{ message: VALIDATION_MESSAGE, attribute: 'startDate' }]);
    });
  });

  describe('validate', () => {
    it('posts the change to the form endpoint once, with the payload the builder produces', async () => {
      const client = createQueryClient();
      const document = cachedWorkPackage(3);
      seedWorkPackage(client, document);
      installFetch({ [FORM_URL]: () => halDocument(formDocument()) });

      const values:WorkPackageChangeValues = { startDate: START_DATE, dueDate: DUE_DATE };
      const view = mountForm({ workPackageId: WORK_PACKAGE_ID }, client);

      await validateChange(view, values);

      const request = onlyRequest('POST', FORM_URL);

      expect(request.body).toEqual(buildWorkPackagePayload({
        lockVersion: 3,
        reference: document,
        values,
      }));
      expect(request.headers.Accept).toBe(HAL_ACCEPT);
      expect(request.headers['X-CSRF-Token']).toBe(CSRF_TOKEN);
      expect(request.headers['Content-Type']).toBe('application/json');
    });

    it('resolves a refusal as a value rather than as an HTTP error', async () => {
      const answer = formDocument({
        validationErrors: { startDate: { _type: 'Error', message: VALIDATION_MESSAGE } },
      });
      installFetch({ [FORM_URL]: () => halDocument(answer) });

      const view = mountForm({ workPackageId: WORK_PACKAGE_ID });
      const outcome = await validateChange(view, { startDate: START_DATE });

      expect(outcome.valid).toBe(false);
      expect(outcome.validationErrors).toEqual([{ message: VALIDATION_MESSAGE, attribute: 'startDate' }]);
      // A refused change is still an answer: the form is kept and no failure recorded.
      expect(view.result.current.form).toEqual(answer);
      expect(view.result.current.error).toBeNull();
    });

    it('resolves an accepted form with its projected payload and its schema', async () => {
      installFetch({ [FORM_URL]: () => halDocument(formDocument()) });

      const view = mountForm({ workPackageId: WORK_PACKAGE_ID });
      const outcome = await validateChange(view, { startDate: START_DATE });

      expect(outcome.valid).toBe(true);
      expect(outcome.validationErrors).toEqual([]);
      expect(outcome.payload).toEqual(PROJECTED_PAYLOAD);
      expect(outcome.schema).toEqual(SCHEMA_DOCUMENT);
    });

    it('rejects a form with no projected payload with the typed HAL error', async () => {
      installFetch({ [FORM_URL]: () => halDocument(formDocument({ withPayload: false })) });

      const view = mountForm({ workPackageId: WORK_PACKAGE_ID });
      const rejection = await rejectChange(view, { startDate: START_DATE });

      expect(rejection).toBeInstanceOf(HalLinkError);
      expect(rejection).not.toBeInstanceOf(HalApiError);
      // The failure the hook reports is that instance, not a copy of it.
      expect(view.result.current.error).toBe(rejection);
    });

    it.each([403, 422])('rejects a %i answer with a typed API error carrying the status', async (status) => {
      installFetch({
        [FORM_URL]: () => halDocument({ _type: 'Error', message: 'The change was refused.' }, status),
      });

      const view = mountForm({ workPackageId: WORK_PACKAGE_ID });
      const rejection = await rejectChange(view, { startDate: START_DATE });

      expect(rejection).toBeInstanceOf(HalApiError);
      expect((rejection as HalApiError).status).toBe(status);
      expect(view.result.current.error).toBe(rejection);
    });

    describe('lock version', () => {
      it('carries the version the cached work package holds', async () => {
        const client = createQueryClient();
        const document = cachedWorkPackage(7);
        seedWorkPackage(client, document);
        installFetch({ [FORM_URL]: () => halDocument(formDocument()) });

        const values:WorkPackageChangeValues = { startDate: START_DATE };
        const view = mountForm({ workPackageId: WORK_PACKAGE_ID }, client);

        await validateChange(view, values);

        expect(onlyRequest('POST', FORM_URL).body).toEqual(buildWorkPackagePayload({
          lockVersion: 7,
          reference: document,
          values,
        }));
      });

      it('prefers the version the caller supplies to the cached one', async () => {
        const client = createQueryClient();
        seedWorkPackage(client, cachedWorkPackage(7));
        installFetch({ [FORM_URL]: () => halDocument(formDocument()) });

        const view = mountForm({ workPackageId: WORK_PACKAGE_ID, lockVersion: 0 }, client);

        await validateChange(view, { startDate: START_DATE });

        const request = onlyRequest('POST', FORM_URL);

        // `0` is a version the caller named and not an absence, so it wins as given.
        expect(request.body).toMatchObject({ lockVersion: 0 });
        expect(request.body).not.toMatchObject({ lockVersion: 7 });
      });
    });

    it('stores no credential while it validates', async () => {
      const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
      const cookiesBefore = document.cookie;
      installFetch({ [FORM_URL]: () => halDocument(formDocument()) });

      const view = mountForm({ workPackageId: WORK_PACKAGE_ID });

      await validateChange(view, { startDate: START_DATE });

      expect(setItemSpy).not.toHaveBeenCalled();
      expect(document.cookie).toBe(cookiesBefore);
    });
  });

  describe('loadSchema', () => {
    it('reads the work package schema once', async () => {
      const answer:HalResourceShape = { _links: { self: { href: SCHEMA_URL } } };
      installFetch({ [SCHEMA_URL]: () => halDocument(answer) });

      const view = mountForm({ workPackageId: WORK_PACKAGE_ID });
      const schema = await act(() => view.result.current.loadSchema());

      expect(schema).toEqual(answer);
      expect(onlyRequest('GET', SCHEMA_URL).body).toBeUndefined();
      // A loader and nothing more: what it reads never becomes state of the hook.
      expect(view.result.current.form).toBeNull();
    });

    it('reads the schema whose id the caller names', async () => {
      const answer:HalResourceShape = { _links: { self: { href: NAMED_SCHEMA_URL } } };
      installFetch({ [NAMED_SCHEMA_URL]: () => halDocument(answer) });

      const view = mountForm({ workPackageId: WORK_PACKAGE_ID });
      const schema = await act(() => view.result.current.loadSchema(NAMED_SCHEMA_ID));

      expect(schema).toEqual(answer);
      expect(onlyRequest('GET', NAMED_SCHEMA_URL).url).toBe(NAMED_SCHEMA_URL);
    });
  });

  describe('reset', () => {
    it('forgets the last form, the failure and the submitting flag', async () => {
      const answers:Response[] = [
        halDocument(formDocument()),
        halDocument({ _type: 'Error', message: 'The change was refused.' }, 422),
      ];
      installFetch({ [FORM_URL]: () => answers.shift() ?? halDocument(formDocument()) });

      const view = mountForm({ workPackageId: WORK_PACKAGE_ID });

      await validateChange(view, { startDate: START_DATE });
      expect(view.result.current.form).not.toBeNull();

      const rejection = await rejectChange(view, { dueDate: DUE_DATE });
      expect(rejection).toBeInstanceOf(HalApiError);
      expect(view.result.current.error).toBe(rejection);

      act(() => {
        view.result.current.reset();
      });

      expect(view.result.current.form).toBeNull();
      expect(view.result.current.error).toBeNull();
      expect(view.result.current.isSubmitting).toBe(false);
      expect(requests).toHaveLength(2);
    });
  });

  describe('module surface', () => {
    it('exposes exactly the payload builder, the validation reader and the hook', async () => {
      const module = await import('./useWorkPackageForm');

      expect(Object.keys(module).sort()).toEqual([
        'buildWorkPackagePayload',
        'readValidationErrors',
        'useWorkPackageForm',
      ]);
    });
  });
});

