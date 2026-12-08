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

/*
 * The one optimistic write path the calendar and the team planner share, pinned to the guarantees the
 * plan states for it: a drag or a resize asks the work package form endpoint first and patches only
 * once that form has accepted the change; the body it patches with is the payload the Angular views
 * sent, `lockVersion` included and `_meta` absent; a form that refuses a change produces no PATCH at
 * all; and a `409`, a `422` and a transport failure each put the previous dates back, report the
 * message the API sent or the generic one, and never retry.
 *
 * The cache is seeded and read directly, so "the event went back to its previous dates" is asserted
 * where the view reads it rather than through a rendered calendar.
 *
 * Every address a request may travel to is produced by `../api/endpoints`: the stub answers the two
 * URLs built there and rejects any other one, so a request that reached an address outside the
 * endpoint inventory fails the case that made it instead of passing quietly.
 *
 * Every value below is synthetic — ids, dates, messages and the page token belong to no record — and
 * nothing asserts translated text: the translator is stubbed to echo the key it was asked for.
 */

import { act, renderHook } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactNode } from 'react';
import type { I18n } from 'i18n-js';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { API_V3_BASE, workPackageFormPath, workPackagePath, workPackageSchemaPath } from '../api/endpoints';
import { HalApiError, HalClientError } from '../api/errors';
import type { HalResourceShape } from '../api/hal';
import { QueryProvider, createQueryClient } from '../state/QueryProvider';
import type { QueryClient } from '../state/QueryProvider';
import { queryKeys } from '../state/keys';
import { WorkPackageValidationError, useWorkPackageDateChange } from './useWorkPackageDateChange';
import type {
  UseWorkPackageDateChangeOptions,
  WorkPackageDateChangeInput,
} from './useWorkPackageDateChange';
import type { WorkPackageChangeValues } from './useWorkPackageForm';
import goldenPatch from './workPackageDateChangePatch.golden.json';

const WORK_PACKAGE_ID = 42;

/** The version the change is based on, which the golden payload carries. */
const LOCK_VERSION = 3;

/** The two addresses the write path may reach, built by the endpoint module rather than written here. */
const FORM_URL = workPackageFormPath(WORK_PACKAGE_ID);
const PATCH_URL = workPackagePath(WORK_PACKAGE_ID);

const ASSIGNEE_HREF = `${API_V3_BASE}/users/7`;
const PLANNER_ASSIGNEE_HREF = `${API_V3_BASE}/users/9`;
const SCHEMA_HREF = workPackageSchemaPath('1-2');

// A page token that is plainly a test literal, and the page element it is read from.
const CSRF_TOKEN = 'test-csrf-token';
const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';
const HAL_ACCEPT = 'application/hal+json';

const SEEDED_START_DATE = '2024-06-03';
const SEEDED_DUE_DATE = '2024-06-07';
const SEEDED_DURATION = 'P5D';
const SEEDED_SUBJECT = 'Fixture work package';
const DRAGGED_START_DATE = '2024-06-10';

/** The key the write path falls back to when the failure carries no message of its own. */
const GENERIC_ERROR_KEY = 'js.error.internal';

// The messages the stubbed API answers with. They are fixtures, not translations.
const VALIDATION_MESSAGE = 'Start date must not be after the due date';
const CONFLICT_MESSAGE = 'The work package was changed by someone else in the meantime.';
const CONSTRAINT_MESSAGE = 'The work package could not be saved.';
const FIELD_CONSTRAINT_MESSAGE = 'Start date is not a valid date';

/** What a drag of the fixture event sends: the start date moves, the duration is kept. */
const DRAG_CHANGES:WorkPackageChangeValues = {
  duration: SEEDED_DURATION,
  startDate: DRAGGED_START_DATE,
};

/** One request as the stub saw it: the only record of what went over the wire. */
interface RecordedRequest {
  url:string;
  method:string;
  body:unknown;
  headers:Record<string, string>;
}

/** The answer one stubbed address gives. A route returns a rejected promise to fail the transport. */
type Route = (request:RecordedRequest) => Response|Promise<Response>;

/** A value that arrives only when the case says so, which is what an in-flight request is. */
interface Deferred<T> {
  promise:Promise<T>;
  resolve:(value:T) => void;
}

/** A work package document as the query cache holds it. */
interface WorkPackageDocument extends HalResourceShape {
  _type?:string;
  id?:number;
  lockVersion?:unknown;
  startDate?:string|null;
  dueDate?:string|null;
  duration?:string|null;
  subject?:string;
}

interface FormAnswerOptions {
  /** The work package as the form projects it. Defaults to the fixture with the dragged start date. */
  payload?:WorkPackageDocument;
  /** The field messages of a change the form will not accept. */
  validationErrors?:Record<string, unknown>;
}

let requests:RecordedRequest[] = [];

const tMock = vi.fn();

/**
 * Echoes the key back instead of translating it, so every assertion names a key and none names a
 * sentence a locale supplies.
 */
function translationOf(key:string):string {
  return `<<${key}>>`;
}

/** `window.I18n` is one page global shared with every other spec file, so the stub is per case. */
function stubI18n():void {
  const stub:Partial<I18n> = { t: tMock, locale: 'en' };
  vi.stubGlobal('I18n', stub);
}

/** A HAL document, as API v3 answers a call. */
function halDocument(body:unknown, status = 200):Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': HAL_ACCEPT },
  });
}

function deferred<T>():Deferred<T> {
  let resolveFn:(value:T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    resolveFn = resolve;
  });

  return { promise, resolve: resolveFn };
}

/** One request in the form the assertions read it in. */
function requestOf(url:string, init:RequestInit):RecordedRequest {
  return {
    url,
    method: init.method ?? 'GET',
    body: typeof init.body === 'string' ? JSON.parse(init.body) as unknown : undefined,
    headers: (init.headers ?? {}) as Record<string, string>,
  };
}

/**
 * Replaces `fetch` with a stub that records each request and answers it from `routes`.
 *
 * An address with no route is rejected rather than answered, so a request to something
 * `../api/endpoints` does not produce fails the case that made it.
 */
function installFetch(routes:Record<string, Route>):void {
  vi.stubGlobal('fetch', vi.fn((url:string, init:RequestInit = {}) => {
    const request = requestOf(url, init);
    requests.push(request);

    const route = routes[url];

    if (route === undefined) {
      return Promise.reject(new Error(`Unexpected request: ${request.method} ${url}`));
    }

    return Promise.resolve(route(request));
  }));
}

/** Every address a request travelled to, in the order the requests were made. */
function requestUrls():string[] {
  return requests.map((request) => request.url);
}

/** The body one recorded request carried, read as the payload object it was serialised from. */
function bodyOf(request:RecordedRequest):Record<string, unknown> {
  return request.body as Record<string, unknown>;
}

/** The work package the view renders before anything is dragged: five days over the fixture window. */
function seededWorkPackage():WorkPackageDocument {
  return {
    _type: 'WorkPackage',
    id: WORK_PACKAGE_ID,
    lockVersion: LOCK_VERSION,
    startDate: SEEDED_START_DATE,
    dueDate: SEEDED_DUE_DATE,
    duration: SEEDED_DURATION,
    subject: SEEDED_SUBJECT,
    _links: {
      assignee: { href: ASSIGNEE_HREF },
      schema: { href: SCHEMA_HREF },
      update: { href: FORM_URL, method: 'post' },
    },
  };
}

/** The work package as a form answers it: the document with the change already applied. */
function projectedWorkPackage(changes:WorkPackageDocument = {}):WorkPackageDocument {
  return { ...seededWorkPackage(), ...changes };
}

/** A projection that names an assignee relation, which is what keeps the assignee a link. */
function projectedWithAssignee(href:string|null, changes:WorkPackageDocument = {}):WorkPackageDocument {
  const projected = projectedWorkPackage(changes);

  return { ...projected, _links: { ...projected._links, assignee: { href } } };
}

/**
 * A form answer in the shape the write path reads: the schema, the payload it projects and, for a
 * change the API will not accept, the field messages it reported.
 */
function formAnswer(options:FormAnswerOptions = {}):Record<string, unknown> {
  const embedded:Record<string, unknown> = {
    schema: { _type: 'Schema', startDate: { writable: true } },
    payload: options.payload ?? projectedWorkPackage({ startDate: DRAGGED_START_DATE }),
  };

  if (options.validationErrors !== undefined) {
    embedded.validationErrors = options.validationErrors;
  }

  return {
    _type: 'Form',
    _links: { commit: { href: PATCH_URL, method: 'patch' } },
    _embedded: embedded,
  };
}

/**
 * Puts a work package document into the cache the hook reads its version and its snapshot from.
 *
 * A case that asserts what a failure returns to seeds the document it also holds, so the cache can be
 * compared against exactly that value.
 */
function seedWorkPackage(client:QueryClient, document:WorkPackageDocument = seededWorkPackage()):void {
  client.setQueryData(queryKeys.workPackage(WORK_PACKAGE_ID), document);
}

/**
 * Mounts the hook inside the query client of one view.
 *
 * The client is passed rather than built by the provider so that a case can seed the work package the
 * hook reads and can read the optimistic write back out of the same cache.
 */
function mountDateChange(client:QueryClient, options:UseWorkPackageDateChangeOptions = {}) {
  const wrapper = ({ children }:{ children?:ReactNode }) => createElement(QueryProvider, { client }, children);

  return renderHook(() => useWorkPackageDateChange(options), { wrapper });
}

type MountedDateChange = ReturnType<typeof mountDateChange>;

/** One change as the views hand it over: the work package, and the values the interaction produced. */
function dateChange(changes:WorkPackageChangeValues):WorkPackageDateChangeInput {
  return { workPackageId: WORK_PACKAGE_ID, changes };
}

/**
 * Runs one change and resolves with the work package the API saved.
 *
 * `act` flushes the state the hook sets while the requests are in flight and hands back what the
 * callback resolved to, so the assertions read a settled hook.
 */
async function changeDates(
  view:MountedDateChange,
  input:WorkPackageDateChangeInput,
):Promise<HalResourceShape> {
  return act(() => view.result.current.changeDates(input));
}

/**
 * Runs one change the API must not save and resolves with the rejection.
 *
 * A change that resolved at all fails the case: the hook reports every failure by rejecting once the
 * cache has been restored, and a case that expects one has to see it rather than an accepted change.
 */
async function rejectChange(view:MountedDateChange, input:WorkPackageDateChangeInput):Promise<Error> {
  const rejection = await act(async () => {
    try {
      await view.result.current.changeDates(input);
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

describe('useWorkPackageDateChange', () => {
  let csrfMeta:HTMLMetaElement;

  beforeEach(() => {
    // Every spec file shares one browser page, so a meta tag or a route left behind by an earlier
    // case would sign or answer this one's requests.
    document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());

    csrfMeta = document.createElement('meta');
    csrfMeta.name = 'csrf-token';
    csrfMeta.content = CSRF_TOKEN;
    document.head.append(csrfMeta);

    requests = [];
    tMock.mockReset();
    tMock.mockImplementation((key:string) => translationOf(key));
    stubI18n();
  });

  afterEach(() => {
    csrfMeta.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('the order of the write', () => {
    it('asks the form endpoint before it patches anything', async () => {
      const client = createQueryClient();
      seedWorkPackage(client);
      installFetch({
        [FORM_URL]: () => halDocument(formAnswer()),
        [PATCH_URL]: () => halDocument(projectedWorkPackage({ lockVersion: LOCK_VERSION + 1 })),
      });

      const view = mountDateChange(client);
      await changeDates(view, dateChange(DRAG_CHANGES));

      expect(requestUrls()).toEqual([FORM_URL, PATCH_URL]);
      expect(requests.map((request) => request.method)).toEqual(['POST', 'PATCH']);
      // The form call carries the change it is asked to project...
      expect(bodyOf(requests[0])).toEqual({
        lockVersion: LOCK_VERSION,
        _links: {},
        startDate: DRAGGED_START_DATE,
        duration: SEEDED_DURATION,
      });
      expect(requests[0].headers.Accept).toBe(HAL_ACCEPT);
      expect(requests[0].headers['X-CSRF-Token']).toBe(CSRF_TOKEN);
    });

    it('cancels the reads of the work package before it asks the form', async () => {
      const client = createQueryClient();
      seedWorkPackage(client);
      const cancelQueries = client.cancelQueries.bind(client);
      const sequence:string[] = [];

      vi.spyOn(client, 'cancelQueries').mockImplementation((...args:any[]) => {
        sequence.push('cancel');
        return cancelQueries(...args);
      });
      installFetch({
        [FORM_URL]: () => {
          sequence.push('form');
          return halDocument(formAnswer());
        },
        [PATCH_URL]: () => {
          sequence.push('patch');
          return halDocument(projectedWorkPackage({ lockVersion: LOCK_VERSION + 1 }));
        },
      });

      const view = mountDateChange(client);
      await changeDates(view, dateChange(DRAG_CHANGES));

      // A read settling after the optimistic write would otherwise put the old dates back.
      expect(sequence).toEqual(['cancel', 'form', 'patch']);
    });
  });

  describe('the payload it writes', () => {
    it('patches with the golden payload, field for field', async () => {
      const client = createQueryClient();
      seedWorkPackage(client);
      installFetch({
        [FORM_URL]: () => halDocument(formAnswer()),
        [PATCH_URL]: () => halDocument(projectedWorkPackage({ lockVersion: LOCK_VERSION + 1 })),
      });

      const view = mountDateChange(client);
      await changeDates(view, dateChange(DRAG_CHANGES));

      const patchBody = bodyOf(requests[1]);

      // Equality rather than a subset match: an added or a dropped key is a changed request.
      expect(patchBody).toEqual(goldenPatch);
      expect(patchBody.lockVersion).toBe(LOCK_VERSION);
      expect(patchBody).not.toHaveProperty('_meta');
    });

    it('keeps an assignee a relation when it moves a work package between lanes', async () => {
      const client = createQueryClient();
      seedWorkPackage(client);
      installFetch({
        [FORM_URL]: () => halDocument(formAnswer({ payload: projectedWithAssignee(PLANNER_ASSIGNEE_HREF) })),
        [PATCH_URL]: () => halDocument(projectedWithAssignee(PLANNER_ASSIGNEE_HREF)),
      });

      const view = mountDateChange(client);

      await changeDates(view, dateChange({
        startDate: DRAGGED_START_DATE,
        assignee: { href: PLANNER_ASSIGNEE_HREF },
      }));

      const patchBody = bodyOf(requests[1]);

      expect(patchBody._links).toEqual({ assignee: { href: PLANNER_ASSIGNEE_HREF } });
      expect(patchBody).not.toHaveProperty('assignee');
      expect(patchBody.startDate).toBe(DRAGGED_START_DATE);
      // The form was asked the same relation, which is what the API accepted before the PATCH.
      expect(bodyOf(requests[0])._links).toEqual({ assignee: { href: PLANNER_ASSIGNEE_HREF } });
    });

    it('sends a cleared assignee as an empty href', async () => {
      const client = createQueryClient();
      seedWorkPackage(client);
      installFetch({
        [FORM_URL]: () => halDocument(formAnswer({
          payload: projectedWithAssignee(null, { startDate: null, dueDate: null, duration: null }),
        })),
        [PATCH_URL]: () => halDocument(projectedWithAssignee(null)),
      });

      const view = mountDateChange(client);
      await changeDates(view, dateChange({ assignee: null }));

      const patchBody = bodyOf(requests[1]);

      // A relation cannot travel as a bare `null`, which is why clearing one is an empty href.
      expect(patchBody._links).toEqual({ assignee: { href: null } });
      expect(patchBody).not.toHaveProperty('assignee');
    });
  });

  describe('a change the form refuses', () => {
    it('issues no PATCH when the form reports a validation error', async () => {
      const client = createQueryClient();
      seedWorkPackage(client);
      installFetch({
        [FORM_URL]: () => halDocument(formAnswer({
          validationErrors: { startDate: { _type: 'Error', message: VALIDATION_MESSAGE } },
        })),
      });

      const view = mountDateChange(client);
      const rejection = await rejectChange(view, dateChange(DRAG_CHANGES));

      // The refusal ends the write: the form was asked once and the patch was never sent.
      expect(requests).toHaveLength(1);
      expect(requests[0].url).toBe(FORM_URL);
      expect(rejection).toBeInstanceOf(WorkPackageValidationError);
      expect((rejection as WorkPackageValidationError).errors).toEqual([
        { message: VALIDATION_MESSAGE, attribute: 'startDate' },
      ]);
      expect(view.result.current.error).toBe(rejection);
      expect(view.result.current.fieldErrors).toEqual([
        { message: VALIDATION_MESSAGE, attribute: 'startDate' },
      ]);
      expect(view.result.current.errorMessage).toBe(VALIDATION_MESSAGE);
    });
  });

  describe('the event before the server answers', () => {
    it('moves the dates in the cache while the PATCH is still open', async () => {
      const client = createQueryClient();
      seedWorkPackage(client);

      const answer = deferred<Response>();
      const patchReached = deferred<void>();

      installFetch({
        [FORM_URL]: () => halDocument(formAnswer()),
        [PATCH_URL]: () => {
          patchReached.resolve(undefined);
          return answer.promise;
        },
      });

      const view = mountDateChange(client);
      let submitted = Promise.resolve<HalResourceShape>({});

      await act(async () => {
        submitted = view.result.current.changeDates(dateChange(DRAG_CHANGES));
        await patchReached.promise;
      });

      // The view renders what the user did without waiting for the API to agree...
      expect(client.getQueryData(queryKeys.workPackage(WORK_PACKAGE_ID)))
        .toMatchObject({ startDate: DRAGGED_START_DATE });
      expect(view.result.current.isPending).toBe(true);

      await act(async () => {
        answer.resolve(halDocument(projectedWorkPackage({ lockVersion: LOCK_VERSION + 1 })));
        await submitted;
      });

      expect(view.result.current.isPending).toBe(false);
    });
  });

  describe('a change the API refuses', () => {
    it('puts the previous dates back on a conflict', async () => {
      const client = createQueryClient();
      const seeded = seededWorkPackage();
      seedWorkPackage(client, seeded);
      installFetch({
        [FORM_URL]: () => halDocument(formAnswer()),
        [PATCH_URL]: () => halDocument({ _type: 'Error', message: CONFLICT_MESSAGE }, 409),
      });

      const view = mountDateChange(client);
      const rejection = await rejectChange(view, dateChange(DRAG_CHANGES));

      expect(rejection).toBeInstanceOf(HalApiError);
      expect((rejection as HalApiError).status).toBe(409);
      // The event is back where it started, in the cache the view renders from.
      expect(client.getQueryData(queryKeys.workPackage(WORK_PACKAGE_ID))).toEqual(seeded);
      expect(view.result.current.revertedTo).toEqual(seeded);
      expect(view.result.current.errorMessage).toBe(CONFLICT_MESSAGE);
      // No retry: the change travelled once per endpoint and was not repeated.
      expect(requestUrls()).toEqual([FORM_URL, PATCH_URL]);
    });

    it('puts the previous dates back on a constraint violation, with its field messages', async () => {
      const client = createQueryClient();
      const seeded = seededWorkPackage();
      seedWorkPackage(client, seeded);
      installFetch({
        [FORM_URL]: () => halDocument(formAnswer()),
        [PATCH_URL]: () => halDocument({
          _type: 'Error',
          message: CONSTRAINT_MESSAGE,
          errorIdentifier: 'urn:openproject-org:api:v3:errors:PropertyConstraintViolation',
          _embedded: {
            errors: [{
              _type: 'Error',
              message: FIELD_CONSTRAINT_MESSAGE,
              _embedded: { details: { attribute: 'startDate' } },
            }],
          },
        }, 422),
      });

      const view = mountDateChange(client);
      const rejection = await rejectChange(view, dateChange(DRAG_CHANGES));

      expect(rejection).toBeInstanceOf(HalApiError);
      expect((rejection as HalApiError).status).toBe(422);
      expect(client.getQueryData(queryKeys.workPackage(WORK_PACKAGE_ID))).toEqual(seeded);
      expect(view.result.current.revertedTo).toEqual(seeded);
      expect(view.result.current.errorMessage).toBe(CONSTRAINT_MESSAGE);
      expect(view.result.current.fieldErrors).toEqual([
        { message: FIELD_CONSTRAINT_MESSAGE, attribute: 'startDate' },
      ]);
      expect(requests).toHaveLength(2);
    });

    it('puts the previous dates back when the transport fails, and reports the generic message', async () => {
      const client = createQueryClient();
      const seeded = seededWorkPackage();
      seedWorkPackage(client, seeded);
      installFetch({
        [FORM_URL]: () => halDocument(formAnswer()),
        [PATCH_URL]: () => Promise.reject(new TypeError('Failed to fetch')),
      });

      const view = mountDateChange(client);
      const rejection = await rejectChange(view, dateChange(DRAG_CHANGES));

      expect(rejection).toBeInstanceOf(HalClientError);
      expect(client.getQueryData(queryKeys.workPackage(WORK_PACKAGE_ID))).toEqual(seeded);
      expect(view.result.current.revertedTo).toEqual(seeded);
      expect(view.result.current.errorMessage).toBe(translationOf(GENERIC_ERROR_KEY));
      // The hook asked for the key rather than writing a sentence of its own, and never retried.
      expect(tMock).toHaveBeenCalledWith(GENERIC_ERROR_KEY, {});
      expect(requests).toHaveLength(2);
    });
  });

  describe('once the write settled', () => {
    it('invalidates what it wrote and keeps the saved work package', async () => {
      const client = createQueryClient();
      seedWorkPackage(client);
      const saved = projectedWorkPackage({ lockVersion: LOCK_VERSION + 1, startDate: DRAGGED_START_DATE });
      installFetch({
        [FORM_URL]: () => halDocument(formAnswer()),
        [PATCH_URL]: () => halDocument(saved),
      });
      const invalidateQueries = vi.spyOn(client, 'invalidateQueries');

      const view = mountDateChange(client);
      await changeDates(view, dateChange(DRAG_CHANGES));

      const invalidatedKeys = invalidateQueries.mock.calls
        .map(([filters]) => (filters as { queryKey:readonly unknown[] }).queryKey);

      expect(invalidatedKeys[0]).toEqual([...queryKeys.workPackage(WORK_PACKAGE_ID)]);
      expect(invalidatedKeys).toContainEqual([...queryKeys.workPackages().slice(0, 2)]);
      expect(client.getQueryData(queryKeys.workPackage(WORK_PACKAGE_ID))).toEqual(saved);
    });
  });

  describe('what it never does', () => {
    it('stores no credential while it saves and while it fails', async () => {
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      const cookiesBefore = document.cookie;

      const client = createQueryClient();
      seedWorkPackage(client);
      installFetch({
        [FORM_URL]: () => halDocument(formAnswer()),
        [PATCH_URL]: () => halDocument(projectedWorkPackage({ lockVersion: LOCK_VERSION + 1 })),
      });
      await changeDates(mountDateChange(client), dateChange(DRAG_CHANGES));

      const failingClient = createQueryClient();
      seedWorkPackage(failingClient);
      installFetch({
        [FORM_URL]: () => halDocument(formAnswer()),
        [PATCH_URL]: () => halDocument({ _type: 'Error', message: CONFLICT_MESSAGE }, 409),
      });
      await rejectChange(mountDateChange(failingClient), dateChange(DRAG_CHANGES));

      expect(setItem).not.toHaveBeenCalled();
      expect(document.cookie).toBe(cookiesBefore);
      expect(requests).toHaveLength(4);
    });

    it('reaches only the addresses the endpoint module produces', async () => {
      const allowedUrls = [FORM_URL, PATCH_URL];

      const client = createQueryClient();
      seedWorkPackage(client);
      installFetch({
        [FORM_URL]: () => halDocument(formAnswer()),
        [PATCH_URL]: () => halDocument(projectedWorkPackage({ lockVersion: LOCK_VERSION + 1 })),
      });
      await changeDates(mountDateChange(client), dateChange(DRAG_CHANGES));

      const failingClient = createQueryClient();
      seedWorkPackage(failingClient);
      installFetch({
        [FORM_URL]: () => halDocument(formAnswer({ payload: projectedWithAssignee(null) })),
        [PATCH_URL]: () => halDocument({ _type: 'Error', message: CONSTRAINT_MESSAGE }, 422),
      });
      await rejectChange(mountDateChange(failingClient), dateChange({ assignee: null }));

      expect(requests).toHaveLength(4);
      // Every request went to one of the two addresses built above, and both of them were used.
      expect(requestUrls().filter((url) => !allowedUrls.includes(url))).toEqual([]);
      expect(new Set(requestUrls())).toEqual(new Set(allowedUrls));
    });
  });
});

