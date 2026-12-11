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
 * The one optimistic write path the calendar and the team planner share, pinned to the guarantees that
 * hold for it: a drag or a resize asks the work package form endpoint first and patches only
 * once that form has accepted the change; the body it patches with is the payload the Angular views
 * sent, `lockVersion` included and `_meta` absent; a form that refuses a change produces no PATCH at
 * all; and a `409`, a `422` and a transport failure each put the previous dates back, report the
 * message the API sent or the generic one, and never retry.
 *
 * A form answer that projects its own dates is the schedule the API accepted the change under, not a
 * refusal, so those cases assert that the patch was sent and that the answer to it decides: a save that
 * kept the dates it held reports the values that were not applied, and rolls the event back.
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
import { WorkPackageChangeNotAppliedError, WorkPackageValidationError, useWorkPackageDateChange } from './useWorkPackageDateChange';
import type {
  UseWorkPackageDateChangeOptions,
  WorkPackageDateChangeInput,
} from './useWorkPackageDateChange';
import type { WorkPackageChangeValues } from './useWorkPackageForm';

/*
 * The request body the replaced Angular view sends for one fixed five-day drag, and where each of its members
 * comes from: `ResourceChangeset#minimalPayload` supplies `lockVersion` and the empty `_links`, `#applyChanges`
 * adds the changed values as attributes unless the reference document declares the property as a relation, and
 * `OpWorkPackagesCalendarService#moveToDates` sets the work package's `duration` and the dragged start date and
 * leaves the due date to be recomputed server-side, which is why the body carries no `dueDate` and no `_meta`.
 *
 * This fixture is the authority for the assertion that reads it: a change to `buildWorkPackagePayload` is
 * justified against it rather than the fixture regenerated to match.
 */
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

/** The end a resize of the fixture event asks for, a week after the seeded one. */
const RESIZED_DUE_DATE = '2024-06-14';

/** The date a milestone holds, which is the one value both of its ends are. */
const MILESTONE_DATE = '2024-06-12';

/** The end the server derives for an automatically scheduled work package, a week past the one asked for. */
const DERIVED_DUE_DATE = '2024-06-21';

/** Where the server schedules the start of an automatically scheduled work package by its own rules. */
const SCHEDULED_START_DATE = '2024-06-10';

/** The key the write path falls back to when the failure carries no message of its own. */
const GENERIC_ERROR_KEY = 'js.error.internal';

/**
 * The header a change the API answered without applying is reported under, as the save path names it.
 *
 * It is the work package save failure header and not a permissions sentence: a date the server derives
 * from the schedule is a constraint of its own, and the message is followed by the values it kept.
 */
const NOT_APPLIED_KEY = 'js.label_validation_error';

/** The name a cancelled request rejects with, which is how a cancellation is told from a failure. */
const ABORT_ERROR = 'AbortError';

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
  signal:AbortSignal|undefined;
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
  /** The single date a milestone holds, which both of its ends are. */
  date?:string|null;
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

/**
 * The message a change the API answered without applying is reported with: the save-path header the
 * translator echoed, and the values the answer did not carry under it.
 */
function notAppliedMessage(...attributes:string[]):string {
  return `${translationOf(NOT_APPLIED_KEY)}\n${attributes.join(', ')}`;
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
    signal: init.signal ?? undefined,
  };
}

/** The rejection a cancelled request produces, which is what the transport stops it with. */
function cancellation():DOMException {
  return new DOMException('The request was cancelled.', ABORT_ERROR);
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

/**
 * The values the seeded work package is back at, which is what a restored cache document reports.
 *
 * Written out rather than derived from the document, so the assertion names the dates the fixture holds.
 */
function seededValues():WorkPackageChangeValues {
  return {
    startDate: SEEDED_START_DATE,
    dueDate: SEEDED_DUE_DATE,
    duration: SEEDED_DURATION,
    assignee: { href: ASSIGNEE_HREF },
  };
}

/** A projection that names an assignee relation, which is what keeps the assignee a link. */
function projectedWithAssignee(href:string|null, changes:WorkPackageDocument = {}):WorkPackageDocument {
  const projected = projectedWorkPackage(changes);

  return { ...projected, _links: { ...projected._links, assignee: { href } } };
}

/**
 * The work package as the server answers a write it applied: the requested dates, one version on.
 *
 * A `200` is not on its own a saved change — the document the API answers with is the work package it
 * now holds — so a case that expects a success answers with the values that were asked for.
 */
function savedWorkPackage(changes:WorkPackageDocument = {}):WorkPackageDocument {
  return projectedWorkPackage({ startDate: DRAGGED_START_DATE, lockVersion: LOCK_VERSION + 1, ...changes });
}

/**
 * The work package as the server projects it for a resize of the fixture event's end.
 *
 * The end the gesture asked for is the one it carried, and the start is the server's own scheduling:
 * an automatically scheduled work package keeps its duration, so the end that did not move comes back on
 * another date.
 */
function rescheduledWorkPackage(changes:WorkPackageDocument = {}):WorkPackageDocument {
  return projectedWorkPackage({ startDate: SCHEDULED_START_DATE, dueDate: RESIZED_DUE_DATE, ...changes });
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
 * A resize of the fixture event's end, as the calendar hands it over.
 *
 * The gesture names both ends because both are what it drew on screen, and only the end moved: the
 * start travels at the value the work package already had, which is what `previous` states.
 */
function resizeChange():WorkPackageDateChangeInput {
  return {
    ...dateChange({ startDate: SEEDED_START_DATE, dueDate: RESIZED_DUE_DATE }),
    previous: { startDate: SEEDED_START_DATE, dueDate: SEEDED_DUE_DATE },
  };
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
        [PATCH_URL]: () => halDocument(savedWorkPackage()),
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
          return halDocument(savedWorkPackage());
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
        [PATCH_URL]: () => halDocument(savedWorkPackage()),
      });

      const view = mountDateChange(client);
      await changeDates(view, dateChange(DRAG_CHANGES));

      const patchBody = bodyOf(requests[1]);

      // Equality rather than a subset match: the body contract fixed at the fixture's import is what the write
      // path must keep, so an added, dropped or altered key is a changed request and not a fixture to update.
      expect(patchBody).toEqual(goldenPatch);
      expect(patchBody.lockVersion).toBe(LOCK_VERSION);
      expect(patchBody).not.toHaveProperty('_meta');
    });

    it('keeps an assignee a relation when it moves a work package between lanes', async () => {
      const client = createQueryClient();
      seedWorkPackage(client);
      installFetch({
        [FORM_URL]: () => halDocument(formAnswer({
          payload: projectedWithAssignee(PLANNER_ASSIGNEE_HREF, { startDate: DRAGGED_START_DATE }),
        })),
        [PATCH_URL]: () => halDocument(projectedWithAssignee(PLANNER_ASSIGNEE_HREF, { startDate: DRAGGED_START_DATE })),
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

  describe('a change the API applied around a value it did not alter', () => {
    it('saves a resize whose answer re-derived the end the gesture did not move', async () => {
      const client = createQueryClient();
      seedWorkPackage(client);
      const onSuccess = vi.fn();
      installFetch({
        // The projection carries the end the change asked for and a start of the server's own, which
        // is what an automatically scheduled work package gets: the change is applied all the same.
        [FORM_URL]: () => halDocument(formAnswer({ payload: rescheduledWorkPackage() })),
        [PATCH_URL]: () => halDocument(rescheduledWorkPackage({ lockVersion: LOCK_VERSION + 1 })),
      });

      const view = mountDateChange(client, { onSuccess });
      await changeDates(view, resizeChange());

      // The start the change left alone was re-derived, and the change still travelled and was saved.
      expect(requestUrls()).toEqual([FORM_URL, PATCH_URL]);
      expect(onSuccess).toHaveBeenCalledTimes(1);
      expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({
        startDate: SCHEDULED_START_DATE,
        dueDate: RESIZED_DUE_DATE,
      }));
      expect(view.result.current.error).toBeNull();
      expect(view.result.current.errorMessage).toBeNull();
    });

    it('saves a milestone written as its two ends, which the API holds as one date', async () => {
      const client = createQueryClient();
      seedWorkPackage(client);
      const onSuccess = vi.fn();
      // A milestone is dragged as the pair of ends its one date is; the form projects it as that single
      // `date`, which is the answer carrying both ends of the change.
      const milestone = projectedWorkPackage({
        startDate: undefined,
        dueDate: undefined,
        duration: undefined,
        date: MILESTONE_DATE,
        lockVersion: LOCK_VERSION + 1,
      });
      installFetch({
        [FORM_URL]: () => halDocument(formAnswer({ payload: milestone })),
        [PATCH_URL]: () => halDocument(milestone),
      });

      const view = mountDateChange(client, { onSuccess });
      await changeDates(view, {
        ...dateChange({ startDate: MILESTONE_DATE, dueDate: MILESTONE_DATE }),
        previous: { ...seededValues(), startDate: null, dueDate: null, duration: null, date: MILESTONE_DATE },
      });

      expect(requestUrls()).toEqual([FORM_URL, PATCH_URL]);
      expect(onSuccess).toHaveBeenCalledTimes(1);
      expect(view.result.current.error).toBeNull();
      expect(view.result.current.errorMessage).toBeNull();
    });

    it('saves a change whose form scheduled the dates it asked for as the server can hold them', async () => {
      const client = createQueryClient();
      seedWorkPackage(client);
      const onSuccess = vi.fn();
      // The work package is scheduled automatically, so the form derives both ends from its own rules:
      // neither the due date the resize asked for nor the one the work package held comes back. That is
      // the change applied rather than one the API left where it was, which is what the values the work
      // package held before tell apart.
      const derived = projectedWorkPackage({
        startDate: SCHEDULED_START_DATE,
        dueDate: DERIVED_DUE_DATE,
        lockVersion: LOCK_VERSION + 1,
      });
      installFetch({
        [FORM_URL]: () => halDocument(formAnswer({ payload: derived })),
        [PATCH_URL]: () => halDocument(derived),
      });

      const view = mountDateChange(client, { onSuccess });
      await changeDates(view, resizeChange());

      expect(requestUrls()).toEqual([FORM_URL, PATCH_URL]);
      expect(onSuccess).toHaveBeenCalledTimes(1);
      expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({
        startDate: SCHEDULED_START_DATE,
        dueDate: DERIVED_DUE_DATE,
      }));
      expect(view.result.current.error).toBeNull();
      expect(view.result.current.errorMessage).toBeNull();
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

  describe('a change the API answered without applying', () => {
    /**
     * Two projections a form answers a change it accepted with, neither of which carries the change: a
     * date the server scheduled by its own rules (the automatically scheduled work package that follows
     * another), and no date at all (the summary task whose children hold its dates).
     */
    const PROJECTIONS = [
      { projected: 'the dates it already had', payload: projectedWorkPackage() },
      {
        projected: 'no dates at all',
        payload: projectedWorkPackage({ startDate: null, dueDate: null, duration: null }),
      },
    ];

    it.each(PROJECTIONS)(
      'patches a change the form projected around $projected, and reports what the answer kept',
      async ({ payload }) => {
        const client = createQueryClient();
        const seeded = seededWorkPackage();
        seedWorkPackage(client, seeded);
        const onSuccess = vi.fn();
        installFetch({
          // The form answers `200` with nothing under `validationErrors` and projects the work package
          // around the change, which is a change it accepted: the projection says which of the values
          // travel as relations, never whether the change happened.
          [FORM_URL]: () => halDocument(formAnswer({ payload })),
          // The save kept the dates the work package held, which is where a change the server did not
          // apply shows.
          [PATCH_URL]: () => halDocument(projectedWorkPackage({ lockVersion: LOCK_VERSION + 1 })),
        });

        const view = mountDateChange(client, { onSuccess });
        const rejection = await rejectChange(view, { ...dateChange(DRAG_CHANGES), previous: seededValues() });

        // The form accepted the change, so it travelled to the patch — once, and with the payload the
        // change describes rather than the dates the projection kept.
        expect(requestUrls()).toEqual([FORM_URL, PATCH_URL]);
        expect(requests.map((request) => request.method)).toEqual(['POST', 'PATCH']);
        expect(bodyOf(requests[1])).toEqual({
          lockVersion: LOCK_VERSION,
          _links: {},
          duration: SEEDED_DURATION,
          startDate: DRAGGED_START_DATE,
        });
        expect(rejection).toBeInstanceOf(WorkPackageChangeNotAppliedError);
        // The start date is the value the change altered, and the answer kept the one it had.
        expect((rejection as WorkPackageChangeNotAppliedError).attributes).toEqual(['startDate']);
        // The event is back where it started, in the cache the view renders from, and nothing reported
        // the change as saved.
        expect(client.getQueryData(queryKeys.workPackage(WORK_PACKAGE_ID))).toEqual(seeded);
        expect(onSuccess).not.toHaveBeenCalled();
        // The save-path header and the value that was not applied — never a permissions sentence, and
        // no field message, because a change the server did not apply carries none of its own.
        expect(view.result.current.errorMessage).toBe(notAppliedMessage('startDate'));
        expect(tMock).toHaveBeenCalledWith(NOT_APPLIED_KEY, {});
        expect(tMock).not.toHaveBeenCalledWith('js.team_planner.cannot_drag_here', {});
        expect(view.result.current.fieldErrors).toEqual([]);
      },
    );

    it('fails a saved document that kept its previous dates, and reports it the same way', async () => {
      const client = createQueryClient();
      const seeded = seededWorkPackage();
      seedWorkPackage(client, seeded);
      const onSuccess = vi.fn();
      installFetch({
        [FORM_URL]: () => halDocument(formAnswer()),
        // The save rescheduled the work package by its predecessors: the answer is the record it
        // kept, one version on, and the dates the user dropped it at are not in it.
        [PATCH_URL]: () => halDocument(projectedWorkPackage({ lockVersion: LOCK_VERSION + 1 })),
      });

      const view = mountDateChange(client, { onSuccess });
      const rejection = await rejectChange(view, { ...dateChange(DRAG_CHANGES), previous: seededValues() });

      // The form accepted the change, so it was patched — and the answer is what failed it.
      expect(requestUrls()).toEqual([FORM_URL, PATCH_URL]);
      expect(rejection).toBeInstanceOf(WorkPackageChangeNotAppliedError);
      expect((rejection as WorkPackageChangeNotAppliedError).attributes).toEqual(['startDate']);
      // Nothing reported the change as saved, and the event went back to its previous dates.
      expect(onSuccess).not.toHaveBeenCalled();
      expect(client.getQueryData(queryKeys.workPackage(WORK_PACKAGE_ID))).toEqual(seeded);
      expect(view.result.current.errorMessage).toBe(notAppliedMessage('startDate'));
      expect(tMock).toHaveBeenCalledWith(NOT_APPLIED_KEY, {});
      // A change the server did not apply carries no field message of its own.
      expect(view.result.current.fieldErrors).toEqual([]);
    });

    it('fails a saved document that re-derived the end the change altered', async () => {
      const client = createQueryClient();
      const seeded = seededWorkPackage();
      seedWorkPackage(client, seeded);
      const onSuccess = vi.fn();
      installFetch({
        [FORM_URL]: () => halDocument(formAnswer({ payload: rescheduledWorkPackage() })),
        // The save kept the end the change moved and scheduled around it, which is the change not
        // applied: relaxing the rule for a value the change left alone must not accept this one.
        [PATCH_URL]: () => halDocument(projectedWorkPackage({
          startDate: SCHEDULED_START_DATE,
          lockVersion: LOCK_VERSION + 1,
        })),
      });

      const view = mountDateChange(client, { onSuccess });
      const rejection = await rejectChange(view, resizeChange());

      expect(requestUrls()).toEqual([FORM_URL, PATCH_URL]);
      expect(rejection).toBeInstanceOf(WorkPackageChangeNotAppliedError);
      // The end the change altered is the one the answer did not carry; the start it left alone is
      // re-derived and is no failure.
      expect((rejection as WorkPackageChangeNotAppliedError).attributes).toEqual(['dueDate']);
      expect(onSuccess).not.toHaveBeenCalled();
      expect(client.getQueryData(queryKeys.workPackage(WORK_PACKAGE_ID))).toEqual(seeded);
      expect(view.result.current.errorMessage).toBe(notAppliedMessage('dueDate'));
      expect(view.result.current.fieldErrors).toEqual([]);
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
        answer.resolve(halDocument(savedWorkPackage()));
        await submitted;
      });

      expect(view.result.current.isPending).toBe(false);
    });
  });

  describe('a view that goes away mid-write', () => {
    it('cancels the write in flight and writes nothing into the tree that is leaving', async () => {
      const client = createQueryClient();
      const seeded = seededWorkPackage();
      seedWorkPackage(client, seeded);
      const formReached = deferred<void>();
      const onError = vi.fn();
      const rejections:Error[] = [];

      installFetch({
        // The stub answers only once the request is cancelled, which is what a write in flight is: it
        // has been sent and its answer has not arrived.
        [FORM_URL]: (request) => new Promise<Response>((_resolve, reject) => {
          formReached.resolve(undefined);
          request.signal?.addEventListener('abort', () => reject(cancellation()));
        }),
      });

      const view = mountDateChange(client, { onError });
      let submitted:Promise<unknown> = Promise.resolve();

      await act(async () => {
        submitted = view.result.current.changeDates(dateChange(DRAG_CHANGES))
          .catch((error:unknown) => {
            rejections.push(error as Error);
          });
        await formReached.promise;
      });

      act(() => {
        view.unmount();
      });
      await act(async () => {
        await submitted;
      });

      // The one request the mount made was stopped rather than left to run on.
      expect(requests).toHaveLength(1);
      expect(requests[0].url).toBe(FORM_URL);
      expect(requests[0].signal?.aborted).toBe(true);
      // The caller learns it was cancelled, and nothing is reported as a failure: no error state, no
      // field messages, no message, and no callback — a disconnecting view is not shown anything.
      expect(rejections).toHaveLength(1);
      expect(rejections[0].name).toBe(ABORT_ERROR);
      expect(onError).not.toHaveBeenCalled();
      expect(view.result.current.error).toBeNull();
      expect(view.result.current.errorMessage).toBeNull();
      expect(view.result.current.fieldErrors).toEqual([]);
      // The document the optimistic write replaced is put back, so a client that outlives the unmount
      // still renders the dates the work package actually has.
      expect(client.getQueryData(queryKeys.workPackage(WORK_PACKAGE_ID))).toEqual(seeded);
    });
  });

  describe('the values a failure leaves behind', () => {
    it('reports the values the caller rendered when the cache held no document', async () => {
      const client = createQueryClient();
      const onError = vi.fn();
      const previous:WorkPackageChangeValues = {
        startDate: SEEDED_START_DATE,
        dueDate: SEEDED_DUE_DATE,
        duration: SEEDED_DURATION,
      };
      installFetch({
        [FORM_URL]: () => halDocument(formAnswer({
          validationErrors: { startDate: { message: VALIDATION_MESSAGE } },
        })),
      });

      // A calendar or a planner draws the work package from its collection list, so the cache holds no
      // per-work-package document to restore — the values the caller rendered are all there is.
      const view = mountDateChange(client, { onError });
      const rejection = await rejectChange(view, { ...dateChange(DRAG_CHANGES), previous });

      expect(rejection).toBeInstanceOf(WorkPackageValidationError);
      expect(client.getQueryData(queryKeys.workPackage(WORK_PACKAGE_ID))).toBeUndefined();
      expect(view.result.current.revertedValues).toEqual({
        startDate: SEEDED_START_DATE,
        dueDate: SEEDED_DUE_DATE,
        duration: SEEDED_DURATION,
      });
      // The caller is told, exactly as for any other failure.
      expect(onError).toHaveBeenCalledTimes(1);
    });

    it('writes a changed assignee into the document relations and never at its top level', async () => {
      const client = createQueryClient();
      seedWorkPackage(client);
      const answer = deferred<Response>();
      const patchReached = deferred<void>();

      installFetch({
        [FORM_URL]: () => halDocument(formAnswer({
          payload: projectedWithAssignee(PLANNER_ASSIGNEE_HREF, { startDate: DRAGGED_START_DATE }),
        })),
        [PATCH_URL]: () => {
          patchReached.resolve(undefined);
          return answer.promise;
        },
      });

      const view = mountDateChange(client);
      let submitted:Promise<unknown> = Promise.resolve();

      await act(async () => {
        submitted = view.result.current.changeDates(dateChange({
          startDate: DRAGGED_START_DATE,
          assignee: { href: PLANNER_ASSIGNEE_HREF },
        }));
        await patchReached.promise;
      });

      const optimistic = client.getQueryData<WorkPackageDocument>(queryKeys.workPackage(WORK_PACKAGE_ID));

      // The assignee is a relation, so the optimistic write puts it where a work package carries one...
      expect(optimistic?._links?.assignee).toEqual({ href: PLANNER_ASSIGNEE_HREF });
      // ...the relations the document already published are still there...
      expect(optimistic?._links?.schema).toEqual({ href: SCHEMA_HREF });
      // ...and nothing is invented at the top level, where a work package carries no assignee.
      expect(optimistic).not.toHaveProperty('assignee');
      expect(optimistic?.startDate).toBe(DRAGGED_START_DATE);

      await act(async () => {
        answer.resolve(halDocument(projectedWithAssignee(PLANNER_ASSIGNEE_HREF, {
          startDate: DRAGGED_START_DATE,
          lockVersion: LOCK_VERSION + 1,
        })));
        await submitted;
      });

      expect(view.result.current.error).toBeNull();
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
      expect(view.result.current.revertedValues).toEqual(seededValues());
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
      expect(view.result.current.revertedValues).toEqual(seededValues());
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
      expect(view.result.current.revertedValues).toEqual(seededValues());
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
        [PATCH_URL]: () => halDocument(savedWorkPackage()),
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
        [PATCH_URL]: () => halDocument(savedWorkPackage()),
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

