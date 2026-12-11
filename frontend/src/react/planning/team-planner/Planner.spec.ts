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
 * The Team Planner body, held against the contract the planner's page object and the view's own write
 * guarantees describe.
 *
 * Every rendering case mounts the real `Planner` with the real FullCalendar instance inside it: the
 * runner is a real Chromium, so `.fc-timeline-lane`, `.fc-resource`, `.fc-event` and the resizer
 * markers are the library's own DOM rather than a stand-in for it, and the lane headers and the event
 * cards are the React trees the component renders into it. That is what lets the selectors
 * `modules/team_planner/spec/support/pages/team_planner.rb` drives be asserted one layer below the
 * feature specs that drive them through a browser.
 *
 * The gestures are invoked on the callbacks the calendar was built with, which is the entry point a
 * pointer drag reaches: a synthesised pointer gesture is not reproducible in this runner, and a real
 * one would prove nothing extra about the write path. What each gesture then sends is asserted request
 * by request, which is where the guarantee lives — the work package form first, the patch only if the
 * form accepted the change, and the event put back when it did not.
 *
 * Only the network is stubbed; the query client, the page context and the toast provider are the
 * injected real ones. The stub answers the addresses the endpoint builders produce and rejects every
 * other one, so a request outside the closed set fails the case that made it. Every
 * fixture value is synthetic, every message compared is one the stub answered with, and no case
 * asserts a shipped sentence: the translator echoes the key it was asked for.
 */

import { Calendar } from '@fullcalendar/core';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { Mock } from 'vitest';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import {
  capabilitiesPath, encodeFilters, nonWorkingDaysPath, principalsPath, statusesPath, weekDaysPath,
  workPackageFormPath, workPackagePath, workPackagesPath,
} from '../api/endpoints';
import { ToastProvider } from '../components/Toast';
import { PageContextProvider } from '../context/pageContext';
import type { PageContext } from '../context/pageContext';
import { queryParamsFromProps, replaceDatesInterval } from '../query/useQueryProps';
import type { QueryProps } from '../query/useQueryProps';
import { QueryProvider, createQueryClient } from '../state/QueryProvider';
import type { QueryClient } from '../state/QueryProvider';
import { buildPlannerDropValues } from './AddExistingPane';
import {
  CONTEXT_MENU_LABEL_KEY,
  CREATE_CHILD_KEY,
  DELETE_KEY as CONTEXT_MENU_DELETE_KEY,
  DUPLICATE_KEY as CONTEXT_MENU_DUPLICATE_KEY,
  LOG_TIME_KEY,
  MOVE_TO_PROJECT_KEY,
  OPEN_DETAILS_KEY,
} from './WorkPackageContextMenu';
import type { PlannerWorkPackage } from './AddExistingPane';
import {
  Planner, WORK_PACKAGES_SOURCE_ID, buildDateChangeValues, createSkeletonEventNodes, mapWorkPackageToEvent,
} from './Planner';
import type { PlannerCalendarWorkPackage, PlannerProps } from './Planner';

// The page the view is rendered on, and the token the write path signs its requests with. Both are
// plain test literals: no fixture in this file carries a real credential.
const LOCALE = 'en';
const CSRF_TOKEN = 'test-csrf-token';
const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';
const HAL_ACCEPT = 'application/hal+json';

const PROJECT_ID = '1';
const PROJECT_IDENTIFIER = 'demo';
const PROJECT_NAME = 'Demo project';
const PLANNER_PATH = `/projects/${PROJECT_IDENTIFIER}/team_planners/7`;

const WORK_PACKAGE_ID = 42;
const READ_ONLY_WORK_PACKAGE_ID = 43;
const UNASSIGNED_WORK_PACKAGE_ID = 44;
const DROPPED_WORK_PACKAGE_ID = 91;
const LOCK_VERSION = 3;

const WORK_PACKAGE_SUBJECT = 'Fix the login flow';
const READ_ONLY_SUBJECT = 'Closed design review';
const DROPPED_SUBJECT = 'Dropped from the pane';

// The type the fixture work packages are of. The card paints its colour from the relation's id.
const DEFAULT_TYPE_HREF = '/api/v3/types/7';
const TYPE_ID = '7';

// The statuses the fixture work packages are in: one that closes a work package and one that does not.
const OPEN_STATUS_HREF = '/api/v3/statuses/1';
const CLOSED_STATUS_HREF = '/api/v3/statuses/5';

// The id the card's status pill paints from, read off the status relation's address as the card reads it.
const OPEN_STATUS_ID = '1';

// The statuses the two classes the cards carry are spelled with.
const CARD_CLOSED_CLASS = 'op-wp-single-card_closed';
const CARD_GHOSTED_CLASS = 'op-wp-single-card_ghosted';

// The class of the box a lane header shows while it has no principal to draw. The layout sheet sizes
// it to the height the settled `.tp-assignee` takes, so the row keeps that height through the read.
const LANE_PLACEHOLDER_CLASS = 'op-team-planner--assignee-loading-skeleton';

// The two lanes. A principal's own address is what a lane, an event and the filter all identify it by.
const ADA = '/api/v3/users/7';
const GRACE = '/api/v3/users/8';
const PRINCIPALS = [
  { id: '7', name: 'Ada', href: ADA },
  { id: '8', name: 'Grace', href: GRACE },
];

// The keys of the messages the planner shows. A case compares a key, never a sentence.
const NO_DATA_KEY = 'js.team_planner.no_data';
const SUCCESS_KEY = 'js.notice_successful_update';
const NON_WORKING_DAY_KEY = 'js.team_planner.cannot_drag_to_non_working_day';
const INTERNAL_ERROR_KEY = 'js.error.internal';
// What a status list that could not be read reports when the failure carries no message of its own.
const STATUSES_FAILURE_KEY = 'js.hal.error.general';

// The messages the stubbed API answers with. They are fixtures, not translations.
const API_ERROR_MESSAGE = 'The work packages could not be loaded.';
const VALIDATION_MESSAGE = 'Start date must not be after the due date';
const CONFLICT_MESSAGE = 'The work package was changed by someone else in the meantime.';
const CONSTRAINT_MESSAGE = 'The work package could not be saved.';

// A subject that would create an element and run a handler if any layer put it into the DOM as
// markup. The flag it would set is named once, so payload and assertion cannot drift.
const PWNED_FLAG = '__pwned';
const HOSTILE_TEXT = `<img src=x onerror=window.${PWNED_FLAG}=true>`;

// The settings the page resolved from `query_props`: one column, one filter, one sort.
const FIXTURE_QUERY_PROPS:QueryProps = {
  c: ['id'],
  f: [{ n: 'status', o: '*', v: [] }],
  t: 'id:asc',
};

// The working week the planner hides days by, as `GET /api/v3/days/week` reports it: Monday to
// Friday are worked, Saturday and Sunday are not.
const WEEKDAYS = [
  { day: 1, working: true },
  { day: 2, working: true },
  { day: 3, working: true },
  { day: 4, working: true },
  { day: 5, working: true },
  { day: 6, working: false },
  { day: 7, working: false },
];

// A calendar that has to be built, laid out and filled from three answers, in a browser, on a host
// that runs many suites at once. Generous on purpose: it bounds a hang, it does not police a slow
// answer.
const WAIT_TIMEOUT_MS = 15_000;

// The dates a gesture is fabricated with. They are fixed so that the payload a case asserts cannot
// move with the day the suite runs on; the fixtures themselves sit in the week the timeline draws.
const RESIZED_START = '2024-06-11';
const RESIZED_END = '2024-06-13';
const DROPPED_START = '2024-06-11';
const DROPPED_END = '2024-06-12';
const SATURDAY = '2024-06-08';
const SUNDAY_END = '2024-06-11';

/** A day in milliseconds, so a lane-wide shading is told from the one-day shading of a weekend. */
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/** A date moved by whole days, keeping the local wall-clock time across a daylight-saving change. */
function addDays(date:Date, days:number):Date {
  const moved = new Date(date.getTime());
  moved.setDate(moved.getDate() + days);

  return moved;
}

/**
 * The `YYYY-MM-DD` day a date falls on in the viewer's own time zone.
 *
 * The local fields are deliberate: it is the day the timeline draws and the day the API is asked
 * about, and `toISOString()` would name the day before for any evening east of Greenwich.
 */
function dayKeyOf(date:Date):string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

/**
 * The date of one ISO weekday in the week the page opens on.
 *
 * The work-week view draws the week the current day falls in with the weekend hidden, so a fixture
 * placed on a Monday to a Friday of this week is inside the rendered range whatever day the suite
 * runs on.
 */
function dateOfIsoWeekday(isoWeekday:number):Date {
  const today = new Date();
  const todayIso = today.getDay() === 0 ? 7 : today.getDay();

  return addDays(today, isoWeekday - todayIso);
}

/**
 * The page the view is injected with.
 *
 * The element host reads the same description from the page's meta tags; injecting it keeps this spec
 * from depending on a layout it is not testing.
 */
const PAGE_CONTEXT:PageContext = {
  project: { id: PROJECT_ID, identifier: PROJECT_IDENTIFIER, name: PROJECT_NAME },
  currentUser: {
    id: '1', name: 'Dev', loggedIn: true, timeZone: 'UTC',
  },
  locale: { locale: LOCALE, firstDayOfWeek: 1, firstWeekOfYear: 1 },
  globalMode: false,
};

/**
 * The same page without a project, which is the global planner.
 *
 * `/team_planners/…` is not a project page, so the field that searches for an assignee has no project
 * of the page's to search in: a query that belongs to one states it itself.
 */
const GLOBAL_PAGE_CONTEXT:PageContext = { ...PAGE_CONTEXT, project: undefined, globalMode: true };

/** A HAL collection document holding the given elements. */
function collection(elements:unknown[]):unknown {
  return { count: elements.length, total: elements.length, _embedded: { elements } };
}

/** One response body, as the API serves it. */
function jsonResponse(status:number, body:unknown):Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': HAL_ACCEPT },
  });
}

/**
 * The address a `fetch` call was made to.
 *
 * `fetch` accepts a string, a `URL` or a `Request`, and only the first is what this tree passes; the
 * other two are read so a call made differently still lands on its endpoint.
 */
function urlOf(input:unknown):string {
  if (typeof input === 'string') {
    return input;
  }

  if (input instanceof URL) {
    return input.href;
  }

  if (input instanceof Request) {
    return input.url;
  }

  throw new Error('The request carried no address.');
}

/** The pathname of an address, with the query string left to the case that derives it. */
function pathnameOf(url:string):string {
  return new URL(url, window.location.origin).pathname;
}

/**
 * The five addresses the planner may reach, each produced by the builder that owns it.
 *
 * The write addresses name the fixture work package, and the collection address is the project-scoped
 * one the view asks for; what a case derives on top of them is the query string of the window it
 * rendered.
 */
const WEEK_DAYS_PATH = pathnameOf(weekDaysPath());
const NON_WORKING_DAYS_PATH = pathnameOf(nonWorkingDaysPath({ from: '2000-01-01', to: '2000-12-31' }));
const WORK_PACKAGES_PATH = pathnameOf(workPackagesPath(undefined, PROJECT_ID));

/** The same collection for a planner that runs on no project, which is the global page's own address. */
const GLOBAL_WORK_PACKAGES_PATH = pathnameOf(workPackagesPath(undefined, null));
const CAPABILITIES_PATH = pathnameOf(capabilitiesPath());
const STATUSES_PATH = pathnameOf(statusesPath());
const PRINCIPALS_PATH = pathnameOf(principalsPath());
const FORM_PATH = pathnameOf(workPackageFormPath(WORK_PACKAGE_ID));
const PATCH_PATH = pathnameOf(workPackagePath(WORK_PACKAGE_ID));
const DROPPED_FORM_PATH = pathnameOf(workPackageFormPath(DROPPED_WORK_PACKAGE_ID));
const DROPPED_PATCH_PATH = pathnameOf(workPackagePath(DROPPED_WORK_PACKAGE_ID));

/**
 * Which half of the write a work package address names, for every id the pane may drop.
 *
 * The stub answers the whole family rather than the one fixture id, because a card dragged out of the
 * add-existing pane carries the work package the search found, which is a different record. Nothing
 * outside the family is answered: a stray write still fails the case that made it.
 */
function writeKindOf(path:string):'form' | 'patch' | undefined {
  const match = /^\/api\/v3\/work_packages\/\d+(\/form)?$/.exec(path);

  if (match === null) {
    return undefined;
  }

  return match[1] === '/form' ? 'form' : 'patch';
}

/** One work package as the planner's own request describes it, with the links it decides by. */
function workPackageDocument(options:{
  id?:number;
  subject?:string;
  assignee?:string;
  update?:boolean;
  /** The type the document names. `null` leaves the relation out, as a document without one has it. */
  typeHref?:string|null;
  /** The status the document is in. `null` leaves the relation out, as a document without one has it. */
  statusHref?:string|null;
} = {}):Record<string, unknown> {
  const links:Record<string, unknown> = {
    self: { href: `/api/v3/work_packages/${options.id ?? WORK_PACKAGE_ID}` },
    project: { href: `/api/v3/projects/${PROJECT_ID}`, title: PROJECT_NAME },
  };

  if (options.statusHref !== null) {
    links.status = { href: options.statusHref ?? OPEN_STATUS_HREF, title: 'New' };
  }

  if (options.typeHref !== null) {
    links.type = { href: options.typeHref ?? DEFAULT_TYPE_HREF, title: 'Task' };
  }

  if (options.assignee !== undefined) {
    links.assignee = { href: options.assignee, title: 'Assignee' };
  }

  if (options.update !== false) {
    links.update = { href: `/api/v3/work_packages/${options.id ?? WORK_PACKAGE_ID}`, method: 'post' };
  }

  return {
    _type: 'WorkPackage',
    id: options.id ?? WORK_PACKAGE_ID,
    displayId: String(options.id ?? WORK_PACKAGE_ID),
    subject: options.subject ?? WORK_PACKAGE_SUBJECT,
    startDate: dayKeyOf(dateOfIsoWeekday(1)),
    dueDate: dayKeyOf(dateOfIsoWeekday(2)),
    isLeaf: true,
    lockVersion: LOCK_VERSION,
    _links: links,
  };
}

/**
 * The three work packages the query answers with: one changeable, one the API publishes no update
 * link for — in a status that closes it — and one nobody is assigned to, which has no lane and
 * therefore no event.
 */
function workPackagesFixture():unknown[] {
  return [
    workPackageDocument({ id: WORK_PACKAGE_ID, subject: WORK_PACKAGE_SUBJECT, assignee: ADA }),
    workPackageDocument({
      id: READ_ONLY_WORK_PACKAGE_ID,
      subject: READ_ONLY_SUBJECT,
      assignee: GRACE,
      update: false,
      statusHref: CLOSED_STATUS_HREF,
    }),
    workPackageDocument({ id: UNASSIGNED_WORK_PACKAGE_ID, subject: 'Nobody owns me' }),
  ];
}

/**
 * The status list the planner reads: the status the changeable fixture work package is in, which is
 * open, and the one that closes the read-only work package.
 */
function statusesFixture():unknown[] {
  return [
    { _type: 'Status', id: '1', name: 'New', isClosed: false, _links: { self: { href: OPEN_STATUS_HREF } } },
    { _type: 'Status', id: '5', name: 'Closed', isClosed: true, _links: { self: { href: CLOSED_STATUS_HREF } } },
  ];
}

/**
 * A form answer in the shape the write path reads: the document it projected and, for a change the
 * API will not accept, the field messages it reported.
 *
 * The projection names the `assignee` relation, which is what keeps a dropped assignee a link rather
 * than an attribute in the patch that follows. A case that expects the change to be patched answers
 * with the projection the request asked for, through {@link appliedWorkPackage}.
 */
function formAnswer(options:{
  validationErrors?:Record<string, unknown>;
  payload?:Record<string, unknown>;
} = {}):Record<string, unknown> {
  const embedded:Record<string, unknown> = {
    schema: { _type: 'Schema', startDate: { writable: true } },
    payload: options.payload ?? { ...workPackageDocument({ assignee: ADA }), _links: { assignee: { href: null } } },
  };

  if (options.validationErrors !== undefined) {
    embedded.validationErrors = options.validationErrors;
  }

  return { _type: 'Form', _embedded: embedded };
}

/** The id a work package address names, so an answer describes the record the request is about. */
function workPackageIdOf(url:string):number {
  const match = /\/work_packages\/(\d+)/.exec(pathnameOf(url));

  return match === null ? WORK_PACKAGE_ID : Number(match[1]);
}

/**
 * The work package a write answers with: the fixture document carrying the change the request asked
 * for.
 *
 * A server that applied a write reports the values it now holds, so the stub folds the request's body
 * onto the fixture document — its attributes at the top level and its relations into `_links` — rather
 * than answering the dates the work package had before the gesture. An assignee the request sent as a
 * top-level attribute, which is what a write about a document the view held none of looks like, comes
 * back as the relation the API publishes.
 */
function appliedWorkPackage(request:RecordedRequest):Record<string, unknown> {
  const body = (request.body ?? {}) as Record<string, unknown>;
  const { _links:bodyLinks, assignee, ...attributes } = body;
  const document = workPackageDocument({ id:workPackageIdOf(request.url), assignee:ADA });
  const relations = {
    ...document._links as Record<string, unknown>,
    ...bodyLinks as Record<string, unknown>|undefined,
  };

  if (assignee !== undefined) {
    relations.assignee = assignee;
  }

  return { ...document, ...attributes, _links: relations };
}

/**
 * One capability as the API answers it: the assignment action of one principal in one project.
 *
 * The planner reads nothing else from the collection, so the fixture states nothing else — except the
 * two relations the answer is folded by.
 */
function capabilityDocument(principal:string, project:string):unknown {
  return {
    _type: 'Capability',
    id: `work_packages/assigned/${principal}`,
    _links: {
      action: { href: '/api/v3/actions/work_packages/assigned' },
      context: { href: project, title: PROJECT_NAME },
      principal: { href: principal, title: 'Assignee' },
    },
  };
}

/** The address of the project the fixture work packages belong to, as a capability names it. */
const PROJECT_CAPABILITIES_HREF = `/api/v3/projects/${PROJECT_ID}`;

/**
 * A work package as the planner reads one out of a collection, for the cases that hold a mapping or a
 * computed value rather than a request.
 *
 * It states an update relation and a leaf work package, which is what makes it changeable; a case that
 * needs another shape overrides the field it cares about.
 */
function plannerWorkPackage(overrides:Partial<PlannerCalendarWorkPackage> = {}):PlannerCalendarWorkPackage {
  return {
    id: String(WORK_PACKAGE_ID),
    href: `/api/v3/work_packages/${WORK_PACKAGE_ID}`,
    subject: WORK_PACKAGE_SUBJECT,
    displayId: String(WORK_PACKAGE_ID),
    startDate: '2024-06-10',
    dueDate: '2024-06-12',
    duration: null,
    assignee: { href: ADA },
    isLeaf: true,
    _links: { update: { href: `/api/v3/work_packages/${WORK_PACKAGE_ID}` } },
    ...overrides,
  };
}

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

/** Every request the view issued, in order, duplicates included. */
let requests:RecordedRequest[] = [];

/**
 * The addresses the stub was asked for that no builder produces.
 *
 * The transport classifies a throw out of `fetch` into a typed error the case may not inspect, so a
 * stray request is recorded here as well and the surrounding `afterEach` fails the case that left one
 * behind. That record is the closure check.
 */
const unexpectedRequests:string[] = [];

/** What a case may replace: the fixtures one address answers with, or the route itself. */
interface StubOptions {
  workPackages?:unknown;
  workPackagesStatus?:number;
  workPackagesRoute?:Route;
  /** The address the work packages are read from, for a view that runs on no project. */
  workPackagesPath?:string;
  formRoute?:Route;
  patchRoute?:Route;
  weekDays?:unknown;
  weekDaysRoute?:Route;
  nonWorkingDays?:unknown;
  capabilities?:unknown;
  capabilitiesRoute?:Route;
  statuses?:unknown;
  statusesRoute?:Route;
  principals?:unknown;
  principalsRoute?:Route;
}

/** How many requests the stub has not answered yet. */
let inFlight = 0;

/**
 * Answers the addresses the planner may reach, and fails on anything else.
 *
 * The failure is the point: a request outside those addresses is a behaviour change this tree must
 * not make, so it is recorded and rejected rather than answered with a plausible-looking document.
 */
function stubApi(options:StubOptions = {}):void {
  const weekDaysBody = options.weekDays ?? WEEKDAYS;
  const nonWorkingDaysBody = options.nonWorkingDays ?? [];
  const workPackagesBody = options.workPackages ?? collection(workPackagesFixture());
  const workPackagesAddress = options.workPackagesPath ?? WORK_PACKAGES_PATH;
  const capabilitiesBody = options.capabilities ?? collection([]);
  const statusesBody = options.statuses ?? collection(statusesFixture());
  const principalsBody = options.principals ?? collection([]);

  /**
   * Counts one request as outstanding until its answer has arrived.
   *
   * The view asks again whenever the window it draws changes, so "nothing is outstanding" is the only
   * honest reading of "the view has settled": counting the requests made would call it idle in the
   * moment between an answer and the question that answer provokes.
   */
  const tracked = (answer:Promise<Response>):Promise<Response> => {
    inFlight += 1;

    return answer.finally(() => {
      inFlight -= 1;
    });
  };

  const fetchMock = vi.fn((input:unknown, init:RequestInit = {}) => {
    const request = requestOf(urlOf(input), init);
    const path = pathnameOf(request.url);

    requests.push(request);

    if (path === WEEK_DAYS_PATH) {
      return tracked(Promise.resolve(options.weekDaysRoute !== undefined
        ? options.weekDaysRoute(request)
        : jsonResponse(200, collection(weekDaysBody as unknown[]))));
    }

    if (path === NON_WORKING_DAYS_PATH) {
      return tracked(Promise.resolve(jsonResponse(200, collection(nonWorkingDaysBody as unknown[]))));
    }

    if (path === WORK_PACKAGES_PATH || path === workPackagesAddress) {
      return tracked(Promise.resolve(options.workPackagesRoute !== undefined
        ? options.workPackagesRoute(request)
        : jsonResponse(options.workPackagesStatus ?? 200, workPackagesBody)));
    }

    if (path === PRINCIPALS_PATH) {
      return tracked(Promise.resolve(options.principalsRoute !== undefined
        ? options.principalsRoute(request)
        : jsonResponse(200, principalsBody)));
    }

    if (path === STATUSES_PATH) {
      return tracked(Promise.resolve(options.statusesRoute !== undefined
        ? options.statusesRoute(request)
        : jsonResponse(200, statusesBody)));
    }

    if (path === CAPABILITIES_PATH) {
      return tracked(Promise.resolve(options.capabilitiesRoute !== undefined
        ? options.capabilitiesRoute(request)
        : jsonResponse(200, capabilitiesBody)));
    }

    const writeKind = writeKindOf(path);

    if (writeKind === 'form') {
      return tracked(Promise.resolve(options.formRoute !== undefined
        ? options.formRoute(request)
        : jsonResponse(200, formAnswer({ payload: appliedWorkPackage(request) }))));
    }

    if (writeKind === 'patch') {
      return tracked(Promise.resolve(options.patchRoute !== undefined
        ? options.patchRoute(request)
        : jsonResponse(200, appliedWorkPackage(request))));
    }

    unexpectedRequests.push(request.url);
    return tracked(Promise.reject(new Error(`Unexpected request: ${request.url}`)));
  });

  vi.stubGlobal('fetch', fetchMock);
}

/** Every request whose address is one of the two the write path uses, in the order they were made. */
function writeRequests():RecordedRequest[] {
  return requests.filter((request) => writeKindOf(pathnameOf(request.url)) !== undefined);
}

/** The requests that reached one pathname, in the order they were made. */
function requestsTo(path:string):RecordedRequest[] {
  return requests.filter((request) => pathnameOf(request.url) === path);
}

/** The filters one recorded request carried, decoded from the `filters` parameter it sent. */
function filtersOfRequest(request:RecordedRequest|undefined):unknown {
  const filters = new URL(request?.url ?? window.location.href, window.location.origin).searchParams.get('filters');

  return JSON.parse(filters ?? 'null') as unknown;
}

/** The last request that reached one pathname, or `undefined` when none did. */
function lastRequestTo(path:string):RecordedRequest|undefined {
  return requestsTo(path).pop();
}

/** An element the case requires to be there, or a failure naming what is missing. */
function requireElement<T extends Element>(element:T|null, description:string):T {
  if (element === null) {
    throw new Error(`The planner rendered no ${description}.`);
  }

  return element;
}

/**
 * Waits until a condition holds, without asserting.
 *
 * A case keeps every `expect` it makes, so a failure names the value it saw; this only waits for the
 * DOM the calendar builds asynchronously, and reports the condition it was waiting for when it does
 * not arrive.
 */
async function waitUntil(condition:() => boolean, description:string):Promise<void> {
  await waitFor(() => {
    if (!condition()) {
      throw new Error(`Timed out waiting for ${description}.`);
    }
  }, { timeout: WAIT_TIMEOUT_MS });
}

/** The four callbacks the planner is handed, so a case can assert what a control asked for. */
interface PlannerHandlers {
  onShowAddAssignee:Mock;
  onAddAssignee:Mock;
  onRemoveAssignee:Mock;
  onOpenWorkPackage:Mock;
}

let handlers:PlannerHandlers;

/** The client one mount reads from, unless the case lets the provider own one. */
let queryClient:QueryClient;

/**
 * Every calendar the library built, in the order it was built.
 *
 * The planner builds its instance once per mount and applies what arrives later to it, so a case that
 * finds more than one entry has found a rebuild — which takes every lane header's React root, every
 * card and the scroll position down with it. The last entry is the instance the view is showing.
 */
const instances:Calendar[] = [];

/**
 * The library's own `render`, taken once at module load.
 *
 * A calendar keeps its instance to itself, so the one moment it hands the instance to the page is its
 * own render; the spy installed per case calls this reference with the instance it was invoked on, and
 * taking it here rather than through the prototype keeps the spy from calling itself.
 */
// The reference is only ever applied with `call`, on the instance the spy was invoked on, so the
// `this` the rule warns about is exactly what is preserved here.
// eslint-disable-next-line @typescript-eslint/unbound-method
const fullCalendarRender = Calendar.prototype.render;

/** The hidden days the work-week view of one instance is built with. */
/** How many days the view the calendar is showing covers. */
function visibleDayCount(calendar:Calendar):number {
  return Math.round((calendar.view.activeEnd.getTime() - calendar.view.activeStart.getTime()) / 86400000);
}

/** The live calendar, or a failure naming that nothing was built. */
function currentCalendar():Calendar {
  const instance = instances[instances.length - 1];

  if (instance === undefined) {
    throw new Error('The planner built no calendar.');
  }

  return instance;
}

/** What a case may say about the mount it wants. */
interface MountOptions {
  /** The props to override, merged over the defaults. */
  props?:Partial<PlannerProps>;
  /** The page to inject, for a case about the global planner the default project page is not. */
  context?:PageContext;
  /** Let the provider own the client, so unmounting tears the client down. */
  ownClient?:boolean;
}

/**
 * Mounts the planner body inside the three providers the element host composes around it.
 *
 * The context is the injected one rather than read from meta tags, and the toasts are the real
 * provider's, because both are what the feature specs see on the page.
 */
function mountView(options:MountOptions = {}):ReturnType<typeof render> {
  const planner = createElement(Planner, {
    query: undefined,
    queryProps: FIXTURE_QUERY_PROPS,
    projectId: PROJECT_ID,
    principals: PRINCIPALS,
    currentView: 'resourceTimelineWorkWeek',
    showAddAssigneeLane: false,
    onShowAddAssignee: handlers.onShowAddAssignee,
    onAddAssignee: handlers.onAddAssignee,
    onRemoveAssignee: handlers.onRemoveAssignee,
    onOpenWorkPackage: handlers.onOpenWorkPackage,
    ...options.props,
  });

  const providers = createElement(PageContextProvider, {
    value: options.context ?? PAGE_CONTEXT,
    children: createElement(ToastProvider, { children: planner }),
  });

  return render(options.ownClient === true
    ? createElement(QueryProvider, { children: providers })
    : createElement(QueryProvider, { client: queryClient, children: providers }));
}

/**
 * Waits until the view has stopped asking for anything.
 *
 * The answers arrive one after another and each can re-ask the query — the working week arrives after
 * the first window and the hidden days it brings change that window. A state read before the last
 * answer has settled is the state of the window the next render replaces, so every case reads the DOM
 * after this point rather than during it.
 */
async function waitForIdle():Promise<void> {
  let seen = -1;

  await waitUntil(() => {
    if (inFlight !== 0 || requests.length !== seen) {
      seen = requests.length;

      return false;
    }

    return true;
  }, 'the view to finish what it asked for');
}

/** Waits until the placeholder rows are gone, which is what "loaded" means to the page object. */
async function waitForLoaded(container:HTMLElement):Promise<void> {
  await waitUntil(
    () => container.querySelector('.op-team-planner--wp-loading-skeleton') === null
      && container.querySelector('.fc-timeline-lane[data-resource-id]') !== null,
    'the lanes and the end of the loading state',
  );

  await waitForIdle();
}

/** Waits until an event carrying the given subject is drawn, and returns it. */
async function waitForEvent(container:HTMLElement, subject:string):Promise<HTMLElement> {
  let found:HTMLElement|null = null;

  await waitUntil(() => {
    found = Array.from(container.querySelectorAll<HTMLElement>('.fc-event'))
      .find((event) => (event.textContent ?? '').includes(subject)) ?? null;

    return found !== null;
  }, `the event for "${subject}"`);

  return requireElement<HTMLElement>(found, `event for "${subject}"`);
}

/** The principal one lane header was handed, read back from the serialised input it parses. */
function laneHeaderPrincipal(element:Element):Record<string, unknown> {
  return JSON.parse(element.getAttribute('data-principal') ?? '{}') as Record<string, unknown>;
}

/** Every principal the lane headers were handed, in the order the lanes are drawn. */
function laneHeaderPrincipals(root:ParentNode):Record<string, unknown>[] {
  return [...root.querySelectorAll('[data-principal]')].map((element) => laneHeaderPrincipal(element));
}

/** The card of one fixture work package, once the timeline has drawn its event. */
async function cardOf(container:HTMLElement, subject:string = WORK_PACKAGE_SUBJECT):Promise<HTMLElement> {
  return requireElement(
    (await waitForEvent(container, subject)).querySelector<HTMLElement>('.op-wp-single-card'),
    "the event's card",
  );
}

/** A gesture as the calendar's callbacks receive one: the event, and what to undo it with. */
interface FabricatedGesture {
  event:Record<string, unknown>;
  revert:Mock;
}

/** The work package the fixture event carries, read off the event the calendar drew. */
function workPackageOf(calendar:Calendar, id:number = WORK_PACKAGE_ID):PlannerCalendarWorkPackage {
  const event = calendar.getEvents().find((candidate) => (
    (candidate.extendedProps as { workPackage?:PlannerCalendarWorkPackage }).workPackage?.id === String(id)
  ));
  const workPackage = (event?.extendedProps as { workPackage?:PlannerCalendarWorkPackage }|undefined)?.workPackage;

  if (workPackage === undefined) {
    throw new Error(`The calendar drew no event for work package ${id}.`);
  }

  return workPackage;
}

/**
 * A resize or a drag of an existing event, as FullCalendar reports one.
 *
 * `extra` carries what only a drag reports — the lane it landed on, as `newResource` — which the
 * library hands over beside the event rather than in it.
 */
function movedGesture(
  workPackage:PlannerCalendarWorkPackage,
  dates:{ start:string; end:string },
  extra:{ newResource?:{ id:string } } = {},
):FabricatedGesture {
  return {
    event: {
      extendedProps: { workPackage },
      startStr: dates.start,
      endStr: dates.end,
    },
    ...extra,
    revert: vi.fn(),
  };
}

/** A card dropped out of the add-existing pane, which the calendar names `external-<id>`. */
function droppedGesture(assignee:string, dates:{ start:string; end:string }):FabricatedGesture {
  return {
    event: {
      id: `external-${DROPPED_WORK_PACKAGE_ID}`,
      title: DROPPED_SUBJECT,
      extendedProps: {},
      start: null,
      end: null,
      startStr: dates.start,
      endStr: dates.end,
      getResources: () => [{ id: assignee }],
    },
    revert: vi.fn(),
  };
}

/**
 * A drag being picked up, as FullCalendar reports one.
 *
 * The library hands over the event and the element under the pointer, which is what the planner
 * writes its pointer-events against for the length of the gesture.
 */
function dragStartGesture(workPackage:PlannerCalendarWorkPackage):{
  event:{ source:{ id:string }; extendedProps:{ workPackage:PlannerCalendarWorkPackage } };
  el:HTMLElement;
} {
  return {
    event: { source: { id: WORK_PACKAGES_SOURCE_ID }, extendedProps: { workPackage } },
    el: document.createElement('div'),
  };
}

/**
 * The value of one option the calendar was built with.
 *
 * FullCalendar keeps the option object it was handed, so this returns the very value the component
 * registered — which is why a gesture can be driven through the library's own entry point rather than
 * through a copy of the callback.
 */
function optionOf<T>(calendar:Calendar, name:string):T|undefined {
  return (calendar as unknown as { getOption(option:string):T|undefined }).getOption(name);
}

/**
 * Runs one gesture through the callback the calendar was built with.
 *
 * `act` wraps the call because the callback sets state before it starts writing; the request sequence
 * it starts continues afterwards, and the case that asserts on it waits for that.
 */
async function runGesture(
  calendar:Calendar,
  name:'eventResize'|'eventDrop'|'eventReceive'|'eventDragStart'|'eventDragStop',
  gesture:FabricatedGesture|ReturnType<typeof dragStartGesture>,
):Promise<void> {
  const callback = optionOf<(arg:FabricatedGesture|ReturnType<typeof dragStartGesture>) => void>(calendar, name);

  if (callback === undefined) {
    throw new Error(`The calendar registered no ${name} callback.`);
  }

  await act(async () => {
    callback(gesture);
    await Promise.resolve();
  });
}

/** The message one toast carries, by its modifier. */
function toastText(container:HTMLElement, type:'success'|'error'):string {
  return Array.from(container.querySelectorAll<HTMLElement>(`.op-toast.-${type}`))
    .map((toast) => toast.textContent ?? '')
    .join('\n');
}

/**
 * The flag the hostile text would set if any layer put it into the DOM as markup.
 *
 * Read through a dictionary type rather than by property name, so the identifier the payload names is
 * written once, in `HOSTILE_TEXT`.
 */
function windowPwned():boolean|undefined {
  return (window as unknown as Record<string, unknown>)[PWNED_FLAG] as boolean|undefined;
}

/** Clears the flag a case would have set, so it cannot colour the next case's result. */
function clearPwned():void {
  delete (window as unknown as Record<string, unknown>)[PWNED_FLAG];
}


describe('Planner', () => {
  let csrfMeta:HTMLMetaElement;
  let hrefBefore:string;

  beforeEach(() => {
    // Every spec file shares one browser page, so a meta tag that outlived its case would sign the
    // next case's requests.
    document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());

    csrfMeta = document.createElement('meta');
    csrfMeta.name = 'csrf-token';
    csrfMeta.content = CSRF_TOKEN;
    document.head.append(csrfMeta);

    // The translator every case runs against: it answers with the key it was asked for, which is what
    // the empty `I18n` instance of the global setup does, so nothing here depends on a shipped
    // sentence.
    vi.stubGlobal('I18n', { locale: LOCALE, t: (key:string) => key });
    // The asset root the empty state's illustration is resolved against.
    vi.stubGlobal('publicAssetPath', '/assets/');

    // The page the element is rendered on. Every case drives the real location, and all spec files
    // share one browser page.
    hrefBefore = window.location.href;
    window.history.replaceState({}, '', PLANNER_PATH);

    handlers = {
      onShowAddAssignee: vi.fn(),
      onAddAssignee: vi.fn(),
      onRemoveAssignee: vi.fn(),
      onOpenWorkPackage: vi.fn(),
    };

    queryClient = createQueryClient();
    requests = [];
    inFlight = 0;
    unexpectedRequests.length = 0;
    instances.length = 0;

    // The calendar keeps its instance to itself, so the one moment it hands the instance to the page is
    // its own render. The spy records it and runs the library's render unchanged.
    vi.spyOn(Calendar.prototype, 'render').mockImplementation(function capture(this:Calendar) {
      instances.push(this);
      fullCalendarRender.call(this);
    });
  });

  afterEach(() => {
    cleanup();

    const stray = unexpectedRequests.join(', ');
    unexpectedRequests.length = 0;

    queryClient.clear();
    csrfMeta.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.history.replaceState({}, '', hrefBefore);
    clearPwned();

    // Reported by hand rather than with `expect`, which the lint rules keep inside a case: a request to
    // an address no builder produces fails the case that made it, even where the transport turned the
    // stub's rejection into an error state the case did not read.
    if (stray !== '') {
      throw new Error(`A request reached an address no endpoint builder produces: ${stray}`);
    }
  });

  describe('the planner frame', () => {
    it('renders the pane the page object waits on, with the timeline inside its full-calendar host', async () => {
      stubApi();
      const { container } = mountView();

      await waitForLoaded(container);

      const pane = requireElement(
        container.querySelector<HTMLElement>('[data-test-selector="op-team-planner--calendar-pane"]'),
        'calendar pane',
      );

      // `Pages::TeamPlanner#wait_for_loaded` waits for exactly these two: the pane, and a literal
      // `full-calendar` node inside it.
      const host = requireElement(pane.querySelector('full-calendar'), 'the full-calendar host');

      expect(pane.querySelector('.fc')).not.toBeNull();
      // The host's own classes are the replaced template's, and a planner drawing lanes carries no
      // empty modifier.
      expect(host.className).toBe('op-team-planner--calendar fc-scroller');
      expect(container.querySelector('[data-test-selector="op-team-planner-footer"]')).not.toBeNull();
      expect(currentCalendar().view.type).toBe('resourceTimelineWorkWeek');
    });

    it('reaches exactly the five addresses the endpoint builders produce, for the window it draws', async () => {
      stubApi();
      const { container } = mountView();

      await waitForLoaded(container);
      await waitUntil(() => requestsTo(CAPABILITIES_PATH).length === 1, 'the capabilities read');

      const { activeStart, activeEnd } = currentCalendar().view;
      const from = dayKeyOf(activeStart);
      const to = dayKeyOf(activeEnd);
      const props = replaceDatesInterval(FIXTURE_QUERY_PROPS, from, to);

      expect(lastRequestTo(NON_WORKING_DAYS_PATH)?.url)
        .toBe(nonWorkingDaysPath({ from: `${from.slice(0, 4)}-01-01`, to: `${to.slice(0, 4)}-12-31` }));
      expect(lastRequestTo(WORK_PACKAGES_PATH)?.url)
        .toBe(workPackagesPath(queryParamsFromProps(props), PROJECT_ID));
      expect(lastRequestTo(WEEK_DAYS_PATH)?.url).toBe(weekDaysPath());

      // The lanes' assignability, asked once the lanes and the projects are known, as the replaced
      // planner's `assigneeCaps$` asked it: the capabilities of the assignment action, for the lanes'
      // own ids, in the project the query names.
      expect(lastRequestTo(CAPABILITIES_PATH)?.url).toBe(capabilitiesPath({
        filters: encodeFilters([
          ['action', '=', ['work_packages/assigned']],
          ['principal', '=', PRINCIPALS.map((principal) => principal.id)],
          ['context', '=', [`w${PROJECT_ID}`]],
        ]),
        pageSize: -1,
      }));

      // The inventory of the addresses this tree's endpoint builders produce: one builder per address,
      // and nothing reached that no builder produces. A builder-level closed set rather than a list of
      // whichever requests one case happens to make: the capabilities address is the one member no
      // work-package card asks for, named here so the set stays complete rather than silently diverging,
      // and the status list is a member because the cards read their closed treatment from it.
      expect(new Set(requests.map((request) => pathnameOf(request.url))))
        .toEqual(new Set([
          WEEK_DAYS_PATH, NON_WORKING_DAYS_PATH, WORK_PACKAGES_PATH, CAPABILITIES_PATH, STATUSES_PATH,
        ]));
    });
  });

  describe('the loading state', () => {
    it('draws the placeholder rows until the query answers, and takes them out once it has', async () => {
      const answer = deferred<Response>();

      stubApi({ workPackagesRoute: () => answer.promise });

      const { container } = mountView();

      await waitUntil(
        () => container.querySelector('.op-team-planner--wp-loading-skeleton') !== null,
        'the loading skeleton',
      );

      answer.resolve(jsonResponse(200, collection(workPackagesFixture())));

      // `wait_for_loaded` asserts the same absence, so the placeholder has to disappear on its own.
      await waitForLoaded(container);

      expect(container.querySelectorAll('.op-team-planner--wp-loading-skeleton')).toHaveLength(0);
      expect(container.querySelectorAll('.fc-timeline-lane[data-resource-id]')).toHaveLength(PRINCIPALS.length);
    });
  });

  describe('the instance', () => {
    it('builds one calendar per mount, even though the working week answers after the first paint', async () => {
      const answer = deferred<Response>();

      stubApi({ weekDaysRoute: () => answer.promise });

      const { container } = mountView();

      await waitUntil(() => container.querySelector('.fc') !== null, 'the first render of the timeline');

      // The grid it drew while the working week was still unknown is the one it keeps: a second instance
      // would take the lane headers, the cards and the scroll position down with it.
      expect(instances).toHaveLength(1);

      // The week is not known yet, so the work week draws every day of it.
      expect(visibleDayCount(currentCalendar())).toBe(7);

      answer.resolve(jsonResponse(200, collection(WEEKDAYS)));

      // The working week hides the weekend on the instance that was already there, which is what the
      // view the page object counts its columns off shows: five days, not seven.
      await waitUntil(
        () => visibleDayCount(currentCalendar()) === 5,
        'the working week to reach the instance',
      );

      expect(instances).toHaveLength(1);
      expect(currentCalendar()).toBe(instances[0]);
    });
  });

  describe('the loading placeholder', () => {
    it('draws the content-loader frame the skeleton payload shapes, with the bars the replaced view drew', () => {
      const [placeholder] = createSkeletonEventNodes('0 0 1200 80') as HTMLElement[];

      // The classes the stylesheet sizes and the replaced component's own box, in that order.
      expect(placeholder.className).toBe('op-team-planner--wp-loading-skeleton');

      const frame = requireElement(
        placeholder.querySelector<SVGSVGElement>('.op-wp-loading-skeleton svg'),
        "the placeholder's frame",
      );

      // Shaped by the `viewBox` the skeleton payload carries rather than by a fixed height, and stretched
      // with the event it stands in for.
      expect(frame.getAttribute('viewBox')).toBe('0 0 1200 80');
      expect(frame.getAttribute('preserveAspectRatio')).toBe('none');
      expect(frame.getAttribute('aria-hidden')).toBe('true');

      const bars = [...frame.querySelectorAll('rect')];

      expect(bars.map((bar) => [bar.getAttribute('x'), bar.getAttribute('y'), bar.getAttribute('width'), bar.getAttribute('height')]))
        .toEqual([['0', '0', '20%', '35%'], ['0', '40%', '100%', '35%']]);
      expect(bars.map((bar) => bar.getAttribute('rx'))).toEqual(['3', '3']);
    });
  });

  describe('the lanes', () => {
    it('draws one lane per assignee, hosting the principal element, with the control that removes it', async () => {
      stubApi();
      const { container } = mountView();

      await waitForLoaded(container);

      const ada = requireElement(
        container.querySelector<HTMLElement>(`.fc-timeline-lane[data-resource-id="${ADA}"]`),
        "Ada's lane",
      );
      const grace = requireElement(
        container.querySelector<HTMLElement>(`.fc-timeline-lane[data-resource-id="${GRACE}"]`),
        "Grace's lane",
      );

      // `Pages::TeamPlanner#within_lane` scopes a case to one assignee's row, and `#event` finds the
      // card inside it, so each row carries exactly its own work package.
      expect(ada.querySelectorAll('.fc-event')).toHaveLength(1);
      expect(grace.querySelectorAll('.fc-event')).toHaveLength(1);

      // `#expect_assignee` reads the name off a `.fc-resource`, which is where a lane header's React
      // tree is mounted. The header hosts the registered principal element, which is what draws the
      // avatar and the name in the page; what this tree hands it is asserted here, because the element
      // is not upgraded in this runner.
      await waitUntil(
        () => PRINCIPALS.every((principal) => (
          laneHeaderPrincipals(container).some((handed) => handed.name === principal.name)
        )),
        'a lane header naming each assignee',
      );

      // The header sits in the resource area rather than in the lane row, so it is found by the principal
      // it was handed rather than by a cell class this file does not own.
      const adaHeader = requireElement(
        [...container.querySelectorAll<HTMLElement>('.fc-resource .tp-assignee opce-principal')]
          .find((header) => laneHeaderPrincipal(header).name === 'Ada') ?? null,
        "Ada's lane header",
      );

      // The classes the replaced template put on the element itself, and the inputs it read from the
      // dataset: the principal, and the name left in because the screen is wide.
      expect(adaHeader.className).toBe('tp-assignee--principal op-principal_wrapped');
      expect(laneHeaderPrincipal(adaHeader)).toEqual({
        id: '7', name: 'Ada', href: ADA, type: 'User',
      });
      expect(adaHeader.getAttribute('data-hide-name')).toBe('false');

      await waitUntil(
        () => container.querySelectorAll('[data-qa-remove-assignee]').length === PRINCIPALS.length,
        'a remove control on both lanes',
      );

      fireEvent.click(requireElement(
        container.querySelector<HTMLElement>('[data-qa-remove-assignee="7"]'),
        "Ada's remove control",
      ));

      expect(handlers.onRemoveAssignee).toHaveBeenCalledWith(ADA);
    });

    it('keeps the header box in the node FullCalendar measures, and stands a placeholder in for a principal that has not arrived', async () => {
      stubApi();
      const { container } = mountView();

      await waitForLoaded(container);

      const labelContent = optionOf<(arg:{ resource:{ id:string } }) => { domNodes:Node[] }>(
        currentCalendar(),
        'resourceLabelContent',
      );

      if (labelContent === undefined) {
        throw new Error('The calendar registered no resourceLabelContent callback.');
      }

      // A lane the principals have not answered for yet: the query names the address, and no name has
      // arrived to draw in it.
      const unread = '/api/v3/users/99';
      let headerNode:HTMLElement|null = null;
      let childrenAtReturn = -1;
      let placeholderAtReturn = false;

      act(() => {
        const [node] = labelContent({ resource: { id: unread } }).domNodes as HTMLElement[];

        // Read at the moment the node is handed over, because that is when FullCalendar appends it and
        // measures the row it sits in: a node that is empty here is a row measured empty, which is the
        // height the row then keeps while the lane beside it keeps its own.
        headerNode = node;
        childrenAtReturn = node.childNodes.length;
        placeholderAtReturn = node.querySelector(`.${LANE_PLACEHOLDER_CLASS}`) !== null;
      });

      expect(childrenAtReturn).toBe(1);
      expect(placeholderAtReturn).toBe(true);

      // What the cell holds once React has drawn the lane's tree: the busy placeholder the replaced
      // template showed for a lane without a principal, in the box that was reserved for it.
      const placeholder = requireElement(
        requireElement(headerNode, 'the lane header node').querySelector<HTMLElement>(`.${LANE_PLACEHOLDER_CLASS}`),
        'the placeholder a lane without a principal shows',
      );

      await waitUntil(() => placeholder.getAttribute('aria-busy') === 'true', 'the placeholder the lane draws');
    });

    it('leaves the principal name out of the lane header on a narrow screen, and names a group as one', async () => {
      stubApi();
      const narrow = mountView({ props: { isMobile: true } });

      await waitForLoaded(narrow.container);
      await waitUntil(() => narrow.container.querySelector('opce-principal') !== null, 'a lane header');

      // The resource column is 60px wide on a narrow screen, which fits the avatar and not the name; the
      // replaced template bound `hideName` to the same flag.
      narrow.container.querySelectorAll('opce-principal').forEach((header) => {
        expect(header.getAttribute('data-hide-name')).toBe('true');
      });

      narrow.unmount();

      const group = mountView({
        props: { principals: [{ id: '3', name: 'Design', href: '/api/v3/groups/3' }] },
      });

      await waitForLoaded(group.container);
      await waitUntil(() => group.container.querySelector('opce-principal') !== null, "the group's lane header");

      // The principal's type follows the collection its address names, which is how the element reads it.
      expect(laneHeaderPrincipal(
        requireElement(group.container.querySelector('opce-principal'), "the group's lane header"),
      )).toEqual({ id: '3', name: 'Design', href: '/api/v3/groups/3', type: 'Group' });
    });

    it('re-measures the timeline when a lane cannot show the cards it holds', async () => {
      const measured:Calendar[] = [];
      // The library's own `updateSize`, taken before the spy replaces it and applied the way the spy was
      // invoked, so the measurement itself still runs.
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const fullCalendarUpdateSize = Calendar.prototype.updateSize;

      vi.spyOn(Calendar.prototype, 'updateSize').mockImplementation(function record(this:Calendar) {
        measured.push(this);
        fullCalendarUpdateSize.call(this);
      });
      stubApi();
      const { container } = mountView();

      await waitForLoaded(container);

      // The row a lane was measured with before its cards were drawn: the timeline clips the lane to it,
      // so only the cards that fit stay readable. `Pages::TeamPlanner#within_lane` reads a subject off a
      // lane's visible text, and this is the state in which it cannot find one.
      const row = requireElement(
        requireElement(
          container.querySelector<HTMLElement>(`.fc-timeline-lane[data-resource-id="${ADA}"]`),
          "Ada's lane",
        ).querySelector<HTMLElement>('.fc-timeline-lane-frame'),
        "Ada's row",
      );

      row.style.height = '10px';

      await waitUntil(() => measured.length > 0, 'the timeline to be re-measured');

      // The instance on screen, which is the grid whose lanes the cards were drawn into.
      expect(measured).toContain(currentCalendar());
    });

    it('marks a changeable event draggable and resizable, and leaves a closed one unmarked', async () => {
      stubApi();
      const { container } = mountView();

      const changeable = await waitForEvent(container, WORK_PACKAGE_SUBJECT);
      const closed = await waitForEvent(container, READ_ONLY_SUBJECT);

      expect(changeable.matches('.fc-event-draggable')).toBe(true);
      expect(changeable.matches('.fc-event-resizable')).toBe(true);
      // `expect_wp_not_resizable` and `expect_wp_not_draggable` of the page object.
      expect(closed.matches('.fc-event:not(.fc-event-resizable)')).toBe(true);
      expect(closed.matches('.fc-event:not(.fc-event-draggable)')).toBe(true);

      // A work package nobody is assigned to has no lane, so it is not drawn at all.
      expect(container.querySelectorAll('.fc-event')).toHaveLength(2);
      expect(container.textContent).not.toContain('Nobody owns me');

      // The hooks the split-view specs click and read on a card.
      const card = requireElement(
        changeable.querySelector<HTMLElement>('.op-wp-single-card'),
        "the event's card",
      );

      expect(card.getAttribute('data-work-package-id')).toBe(String(WORK_PACKAGE_ID));
      expect(requireElement(
        card.querySelector<HTMLElement>('[data-test-selector="op-wp-single-card--content-subject"]'),
        "the card's subject",
      ).textContent).toBe(WORK_PACKAGE_SUBJECT);

      fireEvent.click(requireElement(
        card.querySelector<HTMLElement>('[data-test-selector="op-wp-single-card--details-button"]'),
        "the card's details control",
      ));

      expect(handlers.onOpenWorkPackage).toHaveBeenCalledWith(String(WORK_PACKAGE_ID), 'split');
    });

    it('opens the work package menu on a right-click on the card, and leaves the grid its own', async () => {
      stubApi();
      const { container } = mountView();

      await waitForLoaded(container);

      const card = requireElement(
        (await waitForEvent(container, WORK_PACKAGE_SUBJECT)).querySelector<HTMLElement>('.op-wp-single-card'),
        "the event's card",
      );

      // The grid keeps the browser's menu: only the card answers a right-click with its own.
      const onGrid = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });

      container.querySelector('.fc-timeline-lane')!.dispatchEvent(onGrid);
      expect(onGrid.defaultPrevented).toBe(false);

      // The id anchor is a link, and the replaced card deliberately kept the browser's own menu on
      // hrefs: nothing is taken from the node the browser would offer it for.
      const onLink = new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: 10, clientY: 20,
      });

      requireElement(card.querySelector<HTMLAnchorElement>('.__ui-state-link'), "the card's id link")
        .dispatchEvent(onLink);

      expect(onLink.defaultPrevented).toBe(false);
      expect(container.querySelector('[role="menu"]')).toBeNull();

      const onCard = new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: 120, clientY: 240,
      });

      card.dispatchEvent(onCard);

      expect(onCard.defaultPrevented).toBe(true);

      await waitUntil(() => container.querySelector('[role="menu"]') !== null, 'the work package menu');

      const menu = requireElement(container.querySelector<HTMLElement>('[role="menu"]'), 'the work package menu');

      // The translator the page hands the view answers with the key, so the keys are what it renders.
      expect(menu.getAttribute('aria-label')).toBe(CONTEXT_MENU_LABEL_KEY);
      expect([...menu.querySelectorAll('[role="menuitem"]')]
        .map((item) => (item.textContent ?? '').trim()))
        .toEqual([
          OPEN_DETAILS_KEY,
          LOG_TIME_KEY,
          MOVE_TO_PROJECT_KEY,
          CONTEXT_MENU_DUPLICATE_KEY,
          CONTEXT_MENU_DELETE_KEY,
          CREATE_CHILD_KEY,
        ]);
    });
  });

  describe('the add-assignee field', () => {
    it('searches the project the query document belongs to, on a page that names none', async () => {
      const queryProjectId = '5';

      stubApi({
        workPackagesPath: GLOBAL_WORK_PACKAGES_PATH,
        principals: collection([]),
      });

      const { container } = mountView({
        context: GLOBAL_PAGE_CONTEXT,
        props: {
          projectId: undefined,
          query: { _links: { project: { href: `/api/v3/projects/${queryProjectId}` } } },
          principals: [],
          showAddAssigneeLane: true,
        },
      });

      // The field the page object drives is mounted over the lane header the add-assignee control
      // opened, once its candidates have arrived.
      await waitUntil(
        () => container.querySelector('[data-test-selector="tp-add-assignee"]') !== null,
        'the add-assignee field',
      );

      // The page is global, so the field has no project of the page's to search in; the query's own
      // project is what its `assignee` values are validated against, and that is what it searched.
      expect(filtersOfRequest(lastRequestTo(PRINCIPALS_PATH))).toEqual([
        { member: { operator: '=', values: [queryProjectId] } },
      ]);
    });
  });

  describe('the empty state', () => {
    it('shows the blankslate and opens the add row from its button when no assignee is left', async () => {
      stubApi({ workPackages: collection([]) });
      const { container } = mountView({ props: { principals: [] } });

      await waitForIdle();
      await waitUntil(
        () => container.querySelector('.op-team-planner--no-data') !== null,
        'the empty state',
      );

      const emptyState = requireElement(
        container.querySelector<HTMLElement>('.op-team-planner--no-data'),
        'empty state',
      );

      expect(emptyState.textContent).toContain(NO_DATA_KEY);
      expect(container.querySelector('.op-team-planner--wp-loading-skeleton')).toBeNull();

      // The modifier the replaced template bound to the host, which is what hides the empty scrollgrid
      // body behind the blankslate; the base classes stay, `fc-scroller` included.
      expect(requireElement(container.querySelector('full-calendar'), 'the full-calendar host').className)
        .toBe('op-team-planner--calendar fc-scroller op-team-planner--calendar_empty');

      fireEvent.click(requireElement(
        container.querySelector<HTMLElement>('[data-test-selector="op-team-planner--empty-state-button"]'),
        'the empty state button',
      ));

      expect(handlers.onShowAddAssignee).toHaveBeenCalledTimes(1);
    });
  });

  describe('the card', () => {
    it('paints the type-colour band of a card, and leaves the band of an untyped one unpainted', async () => {
      stubApi({
        workPackages: collection([
          workPackageDocument({ id: WORK_PACKAGE_ID, subject: WORK_PACKAGE_SUBJECT, assignee: ADA }),
          workPackageDocument({
            id: READ_ONLY_WORK_PACKAGE_ID, subject: READ_ONLY_SUBJECT, assignee: GRACE, update: false, typeHref: null,
          }),
        ]),
      });
      const { container } = mountView();

      const typed = requireElement(
        (await waitForEvent(container, WORK_PACKAGE_SUBJECT)).querySelector<HTMLElement>('.op-wp-single-card'),
        "the typed work package's card",
      );
      const band = requireElement(typed.firstElementChild as HTMLElement|null, "the card's highlight band");

      // The pair `Highlighting.backgroundClass('type', id)` produced, on the card's first child where
      // the replaced card kept it; the stylesheets turn it into the type colour.
      expect(band.className).toBe(`op-wp-single-card--highlighting __hl_background __hl_type_${TYPE_ID}`);

      const untyped = requireElement(
        (await waitForEvent(container, READ_ONLY_SUBJECT)).querySelector<HTMLElement>('.op-wp-single-card'),
        "the untyped work package's card",
      );

      // A document that names no type still draws the band; it is simply not painted.
      expect(untyped.firstElementChild?.className).toBe('op-wp-single-card--highlighting');
    });

    it('draws the status pill in the card grid, and draws only its wrapper when no status is named', async () => {
      stubApi({
        workPackages: collection([
          workPackageDocument({ id: WORK_PACKAGE_ID, subject: WORK_PACKAGE_SUBJECT, assignee: ADA }),
          workPackageDocument({
            id: READ_ONLY_WORK_PACKAGE_ID, subject: READ_ONLY_SUBJECT, assignee: GRACE, statusHref: null,
          }),
        ]),
      });
      const { container } = mountView();

      const card = await cardOf(container, WORK_PACKAGE_SUBJECT);
      const content = requireElement(
        card.querySelector<HTMLElement>('.op-wp-single-card--content'),
        "the card's content",
      );
      const baseline = requireElement(
        content.firstElementChild as HTMLElement|null,
        "the card's status baseline",
      );

      // The wrapper holds the grid's first area, before the id and the project's name, where the
      // replaced card kept it.
      expect(baseline.className).toBe('op-wp-single-card--content-status-baseline');

      const pill = requireElement(
        baseline.querySelector<HTMLElement>('[data-test-selector="op-wp-status-button"]'),
        "the card's status pill",
      );
      const button = requireElement(pill.querySelector<HTMLElement>('button'), "the pill's button");

      // The pair the stylesheets turn into the status colour, plus the two classes the button sheet
      // styles: this is what makes a lane's New, In progress and Scheduled cards tell each other apart
      // on screen instead of only in the card's title.
      expect(button.className).toBe(
        `op-wp-status-button--button button __hl_background __hl_status_${OPEN_STATUS_ID}`,
      );
      expect(button.getAttribute('title')).toBe('New');
      // The key, not a shipped sentence: the translator echoes the key it was asked for.
      expect(button.getAttribute('aria-label')).toBe('js.label_edit_status');
      expect(requireElement(
        button.querySelector<HTMLElement>('.op-wp-status-button--text'),
        "the pill's label",
      ).textContent).toBe('New');
      expect(button.querySelector('.icon-pulldown')).not.toBeNull();

      // A press on the pill asks for the split view the details button asks for — the surface that
      // carries the status field — and stops there, so the card's own handler does not also run.
      let pressesSeenByCard = 0;
      const countPress = ():void => { pressesSeenByCard += 1; };

      card.addEventListener('click', countPress);
      button.dispatchEvent(new MouseEvent('click', { bubbles:true, cancelable:true }));
      card.removeEventListener('click', countPress);

      expect(handlers.onOpenWorkPackage).toHaveBeenCalledWith(String(WORK_PACKAGE_ID), 'split');
      expect(pressesSeenByCard).toBe(0);

      const unstated = await cardOf(container, READ_ONLY_SUBJECT);
      const unstatedContent = requireElement(
        unstated.querySelector<HTMLElement>('.op-wp-single-card--content'),
        'the content of the card without a status',
      );
      const unstatedBaseline = requireElement(
        unstatedContent.firstElementChild as HTMLElement|null,
        'the status baseline of the card without a status',
      );

      // The wrapper is drawn either way, as the replaced card always drew it; only the pill is missing.
      expect(unstatedBaseline.className).toBe('op-wp-single-card--content-status-baseline');
      expect(unstatedBaseline.querySelector('[data-test-selector="op-wp-status-button"]')).toBeNull();
      expect(unstatedBaseline.querySelector('button')).toBeNull();
    });

    it('marks the card of a work package a closed status closes, and leaves an open one alone', async () => {
      stubApi();
      const { container } = mountView();

      await waitForLoaded(container);

      const closed = await cardOf(container, READ_ONLY_SUBJECT);
      const open = await cardOf(container, WORK_PACKAGE_SUBJECT);

      await waitUntil(
        () => closed.classList.contains(CARD_CLOSED_CLASS),
        'the closed treatment of the work package in a closed status',
      );

      // The status list decides it, not the card's own document: the replaced card read `isClosed` off
      // the same collection.
      expect(open.classList.contains(CARD_CLOSED_CLASS)).toBe(false);
    });

    it('marks the cards already drawn when the status list answers after them', async () => {
      const answer = deferred<Response>();

      stubApi({ statusesRoute: () => answer.promise });

      const { container } = mountView();

      // The cards are read off the DOM rather than through the loading state, which waits for every
      // request to answer — and this one deliberately has not.
      await cardOf(container, READ_ONLY_SUBJECT);

      // The two requests are independent: the cards are on screen while the list is still on its way.
      expect(container.querySelectorAll(`.${CARD_CLOSED_CLASS}`)).toHaveLength(0);

      answer.resolve(jsonResponse(200, collection(statusesFixture())));

      // Read off the card the timeline is drawing now: a window that changes redraws the events, so the
      // node read before the answer is not necessarily the one carrying the class afterwards.
      await waitUntil(
        () => (container.querySelector(`.${CARD_CLOSED_CLASS}`)?.textContent ?? '').includes(READ_ONLY_SUBJECT),
        'the closed treatment to arrive',
      );
    });

    it('reports a status list it could not read, and leaves every card un-closed', async () => {
      stubApi({ statusesRoute: () => Promise.reject(new Error('the statuses are unavailable')) });

      const { container } = mountView();

      await waitForLoaded(container);
      await waitUntil(() => toastText(container, 'error') !== '', 'the failure toast');

      // A read that failed reports itself and costs the timeline nothing: the grid, the lanes and the
      // cards are still there, simply without the closed treatment.
      expect(toastText(container, 'error')).toContain(STATUSES_FAILURE_KEY);
      expect(container.querySelector('full-calendar .fc')).not.toBeNull();
      expect(container.querySelectorAll(`.${CARD_CLOSED_CLASS}`)).toHaveLength(0);
    });

    it('ghosts every card a drag is not moving, and clears them when the gesture ends', async () => {
      stubApi();
      const { container } = mountView();

      await waitForLoaded(container);

      const calendar = currentCalendar();
      const dragged = await cardOf(container, WORK_PACKAGE_SUBJECT);
      const other = await cardOf(container, READ_ONLY_SUBJECT);

      await runGesture(calendar, 'eventDragStart', dragStartGesture(workPackageOf(calendar)));

      expect(dragged.classList.contains(CARD_GHOSTED_CLASS)).toBe(false);
      expect(other.classList.contains(CARD_GHOSTED_CLASS)).toBe(true);

      await runGesture(calendar, 'eventDragStop', dragStartGesture(workPackageOf(calendar)));

      expect(container.querySelectorAll(`.${CARD_GHOSTED_CLASS}`)).toHaveLength(0);
    });
  });

  describe('the click on a card', () => {
    it('opens nothing while no split view is open, which is the rule the replaced planner followed', async () => {
      stubApi();
      const { container } = mountView();

      await waitForLoaded(container);

      const card = await cardOf(container);

      fireEvent.click(requireElement(
        card.querySelector<HTMLElement>('[data-test-selector="op-wp-single-card--content-subject"]'),
        "the card's subject",
      ));

      // Without a split view the card is a list entry the info button opens, not a link away from the
      // planner; the baseline split-view spec asserts exactly that.
      expect(handlers.onOpenWorkPackage).not.toHaveBeenCalled();
    });

    it('opens the work package from its details control, which is what a frame visit follows', async () => {
      stubApi();
      const { container } = mountView();

      await waitForLoaded(container);

      const card = await cardOf(container);

      fireEvent.click(requireElement(
        card.querySelector<HTMLElement>('[data-test-selector="op-wp-single-card--details-button"]'),
        "the card's details control",
      ));

      // The page turns this into the Turbo frame visit of `details/<id>`; the card asks for the same
      // split view the drop, the select-create and the info button ask for.
      expect(handlers.onOpenWorkPackage).toHaveBeenCalledWith(String(WORK_PACKAGE_ID), 'split');
    });

    it('follows a click on the card into the split view that is already open', async () => {
      window.history.replaceState({}, '', `${PLANNER_PATH}/details/${WORK_PACKAGE_ID}`);
      stubApi();
      const { container } = mountView();

      await waitForLoaded(container);

      const card = await cardOf(container);

      fireEvent.click(requireElement(
        card.querySelector<HTMLElement>('[data-test-selector="op-wp-single-card--content-subject"]'),
        "the card's subject",
      ));

      expect(handlers.onOpenWorkPackage).toHaveBeenCalledWith(String(WORK_PACKAGE_ID), 'split');
    });

    it('leaves a modified click to the browser, opening nothing of its own', async () => {
      window.history.replaceState({}, '', `${PLANNER_PATH}/details/${WORK_PACKAGE_ID}`);
      stubApi();
      const { container } = mountView();

      await waitForLoaded(container);

      const card = await cardOf(container);
      const subject = requireElement(
        card.querySelector<HTMLElement>('[data-test-selector="op-wp-single-card--content-subject"]'),
        "the card's subject",
      );

      // A ctrl-, shift- or meta-click on the card's id link opens a new tab; the replaced planner
      // returned early on every one of them, so the split view is not opened as well.
      [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }].forEach((modifier) => {
        fireEvent.click(subject, modifier);
      });
      fireEvent.click(subject, { button: 1 });

      expect(handlers.onOpenWorkPackage).not.toHaveBeenCalled();

      // The double click is refused the same way, which is the other entry point the replaced planner
      // guarded.
      fireEvent.doubleClick(card, { ctrlKey: true });

      expect(handlers.onOpenWorkPackage).not.toHaveBeenCalled();
    });
  });

  describe('the truncation notice', () => {
    it('is there under the timeline with nothing in it while everything the query matched is drawn', async () => {
      stubApi();
      const { container } = mountView();

      await waitForLoaded(container);

      const notice = requireElement(
        container.querySelector<HTMLElement>('.op-wp-calendar--notification'),
        'the notification element',
      );

      // The replaced template rendered the element unconditionally; its text is empty unless the
      // answer reported more results than were sent.
      expect(notice.textContent).toBe('');
    });

    it('carries the truncation message when the answer reports more results than it sent', async () => {
      stubApi({
        workPackages: {
          count: 2,
          total: 600,
          _embedded: { elements: workPackagesFixture() },
        },
      });
      const { container } = mountView();

      await waitForLoaded(container);

      await waitUntil(
        () => (container.querySelector('.op-wp-calendar--notification')?.textContent ?? '') !== '',
        'the truncation message',
      );

      // The translator answers with the key it was asked for, so the key is what the notice carries;
      // the count and the cap are the message's options, which the calendar's notice passes as well.
      expect(container.querySelector('.op-wp-calendar--notification')?.textContent)
        .toContain('js.calendar.too_many');
    });
  });

  describe('the mapping from a work package to an event', () => {
    it('skips a work package nobody is assigned to', () => {
      expect(mapWorkPackageToEvent(plannerWorkPackage({ assignee: null }))).toBeUndefined();
      expect(mapWorkPackageToEvent(plannerWorkPackage({ assignee: { href: '' } }))).toBeUndefined();
    });

    it('pins a work package whose dates may not change to the days it covers', () => {
      // A parent derives its dates from its children: the replaced planner's `eventConstraints` fixed
      // its start and end, so it could be handed to another assignee but not dragged in time.
      const parent = plannerWorkPackage({ isLeaf: false, scheduleManually: false });

      expect(parent.isLeaf).toBe(false);
      expect(mapWorkPackageToEvent(parent)?.constraint).toEqual({ start: '2024-06-10', end: '2024-06-13' });

      // A changeable work package carries no constraint, and neither does a milestone: its single date
      // is both ends of an event the library would not let stretch anyway.
      expect(mapWorkPackageToEvent(plannerWorkPackage())?.constraint).toBeUndefined();
      expect(mapWorkPackageToEvent(plannerWorkPackage({
        startDate: null, dueDate: null, date: '2024-06-10', isLeaf: false, scheduleManually: false,
      }))?.constraint).toBeUndefined();
    });

    it('draws an assigned work package as an all-day event ending the day after its due date', () => {
      const workPackage = plannerWorkPackage();
      const event = mapWorkPackageToEvent(workPackage);

      // The event id names the pair, so one work package assigned to two people is two events.
      expect(event?.id).toBe(`${workPackage.href}-${ADA}`);
      expect(event?.resourceId).toBe(ADA);
      expect(event?.title).toBe(WORK_PACKAGE_SUBJECT);
      expect(event?.start).toBe('2024-06-10');
      expect(event?.end).toBe('2024-06-13');
      expect(event?.allDay).toBe(true);
      expect(event?.extendedProps.workPackage).toBe(workPackage);
      expect(event?.durationEditable).toBe(true);
    });

    it('reads the single date of a milestone as both ends of its event', () => {
      const milestone = plannerWorkPackage({
        startDate: null, dueDate: null, date: '2024-06-10',
      });
      const event = mapWorkPackageToEvent(milestone);

      expect(event?.start).toBe('2024-06-10');
      expect(event?.end).toBe('2024-06-11');
      // One date cannot be stretched, which is what `durationEditable` is read for.
      expect(event?.durationEditable).toBe(false);
    });
  });

  describe('the values a gesture sends', () => {
    it('turns a resize into both ends, its exclusive end read back to the due date', () => {
      expect(buildDateChangeValues('resize', plannerWorkPackage(), { start: RESIZED_START, end: RESIZED_END }))
        .toEqual({ startDate: RESIZED_START, dueDate: '2024-06-12' });
    });

    it('moves a work package without changing its length, in the shape the work package has', () => {
      // A duration keeps the work identical across non-working days, which is why it travels.
      expect(buildDateChangeValues(
        'move',
        plannerWorkPackage({ duration: 'P3D' }),
        { start: RESIZED_START, end: RESIZED_END },
      )).toEqual({ duration: 'P3D', startDate: RESIZED_START });

      // A work package with a due date alone keeps that shape: only the end it holds is written.
      expect(buildDateChangeValues(
        'move',
        plannerWorkPackage({ startDate: null, duration: 'P1D' }),
        { start: RESIZED_START, end: RESIZED_END },
      )).toEqual({ duration: 'P1D', dueDate: '2024-06-12' });
    });

    it('carries the assignee of the lane a gesture lands on, and nothing for the lane it came from', () => {
      expect(buildDateChangeValues(
        'move',
        plannerWorkPackage(),
        { start: RESIZED_START, end: RESIZED_END },
        GRACE,
      )).toEqual({ startDate: RESIZED_START, assignee: { href: GRACE } });

      expect(buildDateChangeValues(
        'move',
        plannerWorkPackage(),
        { start: RESIZED_START, end: RESIZED_END },
        ADA,
      )).toEqual({ startDate: RESIZED_START });
    });

    it('composes a drop from the pane with its lane and a one-day duration by default', () => {
      const dropped:PlannerWorkPackage = {
        id: String(DROPPED_WORK_PACKAGE_ID),
        href: '',
        subject: DROPPED_SUBJECT,
        displayId: String(DROPPED_WORK_PACKAGE_ID),
        startDate: null,
        dueDate: null,
        duration: null,
      };

      expect(buildPlannerDropValues(dropped, DROPPED_START, GRACE))
        .toEqual({ startDate: DROPPED_START, duration: 'P1D', assignee: { href: GRACE } });
      // A work package that has a duration keeps it, so a drop never changes the length of the work.
      expect(buildPlannerDropValues({ ...dropped, duration: 'P4D' }, DROPPED_START, GRACE).duration).toBe('P4D');
      // The composition the `receive` gesture sends is the same one.
      expect(buildDateChangeValues('receive', dropped, { start: DROPPED_START, end: DROPPED_END }, GRACE))
        .toEqual({ startDate: DROPPED_START, duration: 'P1D', assignee: { href: GRACE } });
    });

    it('never mutates the work package it reads', () => {
      const workPackage = plannerWorkPackage({ duration: 'P3D' });
      const snapshot = structuredClone(workPackage);

      buildDateChangeValues('resize', workPackage, { start: RESIZED_START, end: RESIZED_END }, GRACE);
      buildDateChangeValues('move', workPackage, { start: RESIZED_START, end: RESIZED_END });
      buildDateChangeValues('receive', workPackage, { start: RESIZED_START, end: RESIZED_END }, GRACE);

      expect(workPackage).toEqual(snapshot);
    });
  });

  describe('the views', () => {
    it('hides the configured non-working weekdays of the work-week view, and draws them in the longer ones', async () => {
      stubApi();

      const workWeek = mountView();

      await waitForLoaded(workWeek.container);

      // The answer `GET /api/v3/days/week` gave decides the columns: five days, the weekend hidden.
      expect(visibleDayCount(currentCalendar())).toBe(5);

      workWeek.unmount();
      stubApi();

      mountView({ props: { currentView: 'resourceTimelineWeek' } });

      await waitForIdle();

      // The four longer views keep every day of the week, and mark the days nobody works instead.
      expect(visibleDayCount(currentCalendar())).toBe(7);
    });
  });

  describe('the write path', () => {
    it('validates a resize through the form before patching it, and reports the success the view reports', async () => {
      stubApi();
      const { container } = mountView();

      await waitForLoaded(container);

      const calendar = currentCalendar();
      const gesture = movedGesture(workPackageOf(calendar), { start: RESIZED_START, end: RESIZED_END });

      await runGesture(calendar, 'eventResize', gesture);

      await waitUntil(() => requestsTo(PATCH_PATH).length === 1, 'the patch');

      // The order is the guarantee: the form projected the change, and only then was it patched.
      expect(writeRequests().map((request) => pathnameOf(request.url))).toEqual([FORM_PATH, PATCH_PATH]);
      // The token the page rendered signs the write, read per request rather than held.
      expect(requestsTo(FORM_PATH)[0].headers['X-CSRF-Token']).toBe(CSRF_TOKEN);
      expect(requestsTo(FORM_PATH)[0].body).toEqual({
        lockVersion: LOCK_VERSION,
        _links: {},
        startDate: RESIZED_START,
        dueDate: '2024-06-12',
      });
      expect(requestsTo(PATCH_PATH)[0].body).toEqual({
        lockVersion: LOCK_VERSION,
        _links: {},
        startDate: RESIZED_START,
        dueDate: '2024-06-12',
      });
      expect(gesture.revert).not.toHaveBeenCalled();

      await waitUntil(() => toastText(container, 'success') !== '', 'the success toast');
      expect(toastText(container, 'success')).toContain(SUCCESS_KEY);
    });

    it('sends no patch at all when the form refuses the change, and reports the message it gave', async () => {
      stubApi({
        formRoute: () => Promise.resolve(jsonResponse(200, formAnswer({
          validationErrors: { startDate: { message: VALIDATION_MESSAGE } },
        }))),
      });
      const { container } = mountView();

      await waitForLoaded(container);

      const calendar = currentCalendar();
      const gesture = movedGesture(workPackageOf(calendar), { start: RESIZED_START, end: RESIZED_END });

      await runGesture(calendar, 'eventResize', gesture);

      await waitUntil(() => toastText(container, 'error') !== '', 'the refusal toast');

      // A form answers 200 and refuses in its body, so the patch is what the refusal has to prevent.
      expect(requestsTo(PATCH_PATH)).toHaveLength(0);
      expect(writeRequests().map((request) => pathnameOf(request.url))).toEqual([FORM_PATH]);
      expect(toastText(container, 'error')).toContain(VALIDATION_MESSAGE);
      // The gesture is put back, because the API did not accept where it moved the event.
      expect(gesture.revert).toHaveBeenCalledTimes(1);
    });

    const FAILURES:[string, Route, string][] = [
      ['a conflict', () => Promise.resolve(jsonResponse(409, { message: CONFLICT_MESSAGE })), CONFLICT_MESSAGE],
      ['a rejected attribute', () => Promise.resolve(jsonResponse(422, { message: CONSTRAINT_MESSAGE })), CONSTRAINT_MESSAGE],
      ['a transport failure', () => Promise.reject(new Error('the network is down')), INTERNAL_ERROR_KEY],
    ];

    it.each(FAILURES)('puts the event back and reports %s without retrying', async (_label, route, message) => {
      stubApi({ patchRoute: route });
      const { container } = mountView();

      await waitForLoaded(container);

      const calendar = currentCalendar();
      const gesture = movedGesture(workPackageOf(calendar), { start: RESIZED_START, end: RESIZED_END });

      await runGesture(calendar, 'eventResize', gesture);

      await waitUntil(() => toastText(container, 'error') !== '', 'the error toast');

      expect(toastText(container, 'error')).toContain(message);
      expect(gesture.revert).toHaveBeenCalledTimes(1);
      // One form and one patch, and nothing after them: a failed write is never repeated behind the
      // user's back.
      expect(writeRequests().map((request) => pathnameOf(request.url))).toEqual([FORM_PATH, PATCH_PATH]);
    });

    it('writes a card dropped out of the add-existing pane through the same form-then-patch sequence', async () => {
      stubApi();
      const { container } = mountView();

      await waitForLoaded(container);

      const calendar = currentCalendar();
      const gesture = droppedGesture(GRACE, { start: DROPPED_START, end: DROPPED_END });

      await runGesture(calendar, 'eventReceive', gesture);

      await waitUntil(() => requestsTo(DROPPED_PATCH_PATH).length === 1, 'the patch');

      expect(writeRequests().map((request) => pathnameOf(request.url)))
        .toEqual([DROPPED_FORM_PATH, DROPPED_PATCH_PATH]);

      const body = requestsTo(DROPPED_PATCH_PATH)[0].body as Record<string, unknown>;

      expect(body.startDate).toBe(DROPPED_START);
      // One day, because the drag covered one day and the work package has no duration of its own.
      expect(body.duration).toBe('P1D');
      // The lane it was dropped on travels as the relation it is.
      expect(body._links).toEqual({ assignee: { href: GRACE } });
      // A work package that was never on the timeline has no version to send.
      expect(body.lockVersion).toBeUndefined();
      expect(gesture.revert).not.toHaveBeenCalled();
    });

    it('writes a drag onto another lane as the same change, assigned to the lane it landed on', async () => {
      stubApi();
      const { container } = mountView();

      await waitForLoaded(container);

      const calendar = currentCalendar();
      const gesture = movedGesture(
        workPackageOf(calendar),
        { start: RESIZED_START, end: RESIZED_END },
        { newResource: { id: GRACE } },
      );

      await runGesture(calendar, 'eventDrop', gesture);

      await waitUntil(() => requestsTo(PATCH_PATH).length === 1, 'the patch');

      expect(writeRequests().map((request) => pathnameOf(request.url))).toEqual([FORM_PATH, PATCH_PATH]);
      // A move keeps the shape the work package has and takes the lane it was dropped on, which is a
      // relation: the projection named it, so it travels in `_links`.
      expect(requestsTo(PATCH_PATH)[0].body).toEqual({
        lockVersion: LOCK_VERSION,
        _links: { assignee: { href: GRACE } },
        startDate: RESIZED_START,
      });
      expect(gesture.revert).not.toHaveBeenCalled();
    });

    it('refuses a gesture that lands on a day nobody works, and sends nothing', async () => {
      stubApi();
      const { container } = mountView();

      await waitForLoaded(container);

      const calendar = currentCalendar();
      const resize = movedGesture(workPackageOf(calendar), { start: SATURDAY, end: SUNDAY_END });

      await runGesture(calendar, 'eventResize', resize);

      await waitUntil(() => toastText(container, 'error') !== '', 'the non-working day message');

      expect(toastText(container, 'error')).toContain(NON_WORKING_DAY_KEY);
      expect(resize.revert).toHaveBeenCalledTimes(1);

      const drop = droppedGesture(GRACE, { start: SATURDAY, end: SUNDAY_END });

      await runGesture(calendar, 'eventReceive', drop);

      expect(drop.revert).toHaveBeenCalledTimes(1);
      expect(writeRequests()).toHaveLength(0);
    });
  });

  describe('the lanes a drag marks', () => {
    /** The lane-wide shading events the calendar holds for one lane. */
    function laneShades(calendar:Calendar, laneId:string):number {
      return calendar.getEvents()
        .filter((event) => event.source?.id === 'background')
        .filter((event) => (event.getResources()[0]?.id ?? '') === laneId)
        .filter((event) => (event.end?.getTime() ?? 0) - (event.start?.getTime() ?? 0) > 7 * ONE_DAY_MS)
        .length;
    }

    it('marks a lane whose principal the project cannot assign, and takes the mark away on release', async () => {
      // Only Ada may be assigned a work package of the project, so the card's drag marks Grace's lane.
      stubApi({ capabilities: collection([capabilityDocument(ADA, PROJECT_CAPABILITIES_HREF)]) });
      const { container } = mountView();

      await waitForLoaded(container);

      const calendar = currentCalendar();
      const gesture = dragStartGesture(workPackageOf(calendar));

      await runGesture(calendar, 'eventDragStart', gesture);

      await waitUntil(() => requestsTo(CAPABILITIES_PATH).length === 1, 'the capabilities read');
      await waitUntil(() => laneShades(calendar, GRACE) === 1, 'the shading of the lane Grace cannot take');

      // The lane Ada may take stays unmarked, and the shading is the one the release removes.
      expect(laneShades(calendar, ADA)).toBe(0);
      expect(container.querySelector(`.fc-timeline-lane[data-resource-id="${GRACE}"] .fc-bg-event`)).not.toBeNull();

      await runGesture(calendar, 'eventDragStop', gesture);

      await waitUntil(() => laneShades(calendar, GRACE) === 0, 'the shading to be taken away');
      expect(container.querySelector(`.fc-timeline-lane[data-resource-id="${GRACE}"] .fc-bg-event`)).toBeNull();
    });

    it('asks which lanes are assignable as the timeline fills, and never again for a later gesture', async () => {
      // The shading has to be there the instant a card is picked up, so the answer is asked for while
      // the lanes are drawn — the moment the replaced planner's live `assigneeCaps$` asked.
      stubApi({ capabilities: collection([capabilityDocument(ADA, PROJECT_CAPABILITIES_HREF)]) });
      const { container } = mountView();

      await waitForLoaded(container);
      await waitUntil(() => requestsTo(CAPABILITIES_PATH).length === 1, 'the capabilities read');

      const calendar = currentCalendar();
      const gesture = dragStartGesture(workPackageOf(calendar));

      await runGesture(calendar, 'eventDragStart', gesture);
      await waitUntil(() => laneShades(calendar, GRACE) === 1, 'the shading of the lane Grace cannot take');
      await runGesture(calendar, 'eventDragStop', gesture);

      await runGesture(calendar, 'eventDragStart', gesture);
      await waitUntil(() => laneShades(calendar, GRACE) === 1, 'the shading of a second gesture');

      // The answer is kept for the life of the page, so the second gesture's shading is not late.
      expect(requestsTo(CAPABILITIES_PATH)).toHaveLength(1);

      await runGesture(calendar, 'eventDragStop', gesture);
    });

    it('marks every lane when the project lists nobody as assignable', async () => {
      stubApi({ capabilities: collection([]) });
      const { container } = mountView();

      await waitForLoaded(container);

      const calendar = currentCalendar();

      await runGesture(calendar, 'eventDragStart', dragStartGesture(workPackageOf(calendar)));
      await waitUntil(() => laneShades(calendar, ADA) === 1 && laneShades(calendar, GRACE) === 1, 'both lanes marked');

      // A project that lists nobody as assignable leaves no lane the card could be dropped on.
      [ADA, GRACE].forEach((lane) => {
        expect(container.querySelector(`.fc-timeline-lane[data-resource-id="${lane}"] .fc-bg-event`)).not.toBeNull();
      });

      await runGesture(calendar, 'eventDragStop', dragStartGesture(workPackageOf(calendar)));
    });

    it('marks no lane when the read fails, and leaves the drag itself working', async () => {
      stubApi({ capabilitiesRoute: () => jsonResponse(500, { message: API_ERROR_MESSAGE }) });
      const { container } = mountView();

      await waitForLoaded(container);

      const calendar = currentCalendar();

      await runGesture(calendar, 'eventDragStart', dragStartGesture(workPackageOf(calendar)));
      await waitUntil(() => requestsTo(CAPABILITIES_PATH).length >= 1, 'the capabilities read');
      await waitUntil(() => toastText(container, 'error') !== '', 'the report of the failed read');

      // The failed read is reported once, in the API's own words: a lane stays unmarked because nothing is
      // known about it, not because it was ruled out, and only the message says which of the two it was.
      expect(container.querySelectorAll('.op-toast.-error')).toHaveLength(1);
      expect(toastText(container, 'error')).toContain(API_ERROR_MESSAGE);

      expect(laneShades(calendar, ADA)).toBe(0);
      expect(laneShades(calendar, GRACE)).toBe(0);

      const drop = movedGesture(
        workPackageOf(calendar),
        { start: RESIZED_START, end: RESIZED_END },
        { newResource: { id: GRACE } },
      );

      // The gesture that found no shading continues to its drop all the same.
      await runGesture(calendar, 'eventDrop', drop);
      await waitUntil(() => requestsTo(PATCH_PATH).length === 1, 'the patch');
    });
  });

  describe('the failure states', () => {
    it('reports a failed query in a toast and keeps the pane usable', async () => {
      stubApi({ workPackagesStatus: 500, workPackages: { message: API_ERROR_MESSAGE } });
      const { container } = mountView();

      await waitUntil(() => toastText(container, 'error') !== '', 'the error toast');

      expect(toastText(container, 'error')).toContain(API_ERROR_MESSAGE);
      // The failure is reported, not rendered in place of the page: the pane, the timeline and the
      // footer are still there, so the grid keeps working.
      expect(container.querySelector('[data-test-selector="op-team-planner--calendar-pane"]')).not.toBeNull();
      expect(container.querySelector('full-calendar .fc')).not.toBeNull();
      expect(container.querySelector('[data-test-selector="op-team-planner-footer"]')).not.toBeNull();

      await waitUntil(
        () => container.querySelector('.op-team-planner--wp-loading-skeleton') === null,
        'the loading state to end',
      );

      expect(toastText(container, 'success')).toBe('');
    });
  });

  describe('the teardown', () => {
    it('destroys the calendar and leaves no node behind when the view unmounts', async () => {
      stubApi();
      const destroy = vi.spyOn(Calendar.prototype, 'destroy');
      const { container, unmount } = mountView();

      await waitForLoaded(container);

      const calendar = currentCalendar();

      unmount();

      expect(destroy.mock.instances).toContain(calendar);
      expect(container.querySelectorAll('[class*="fc-"]')).toHaveLength(0);
    });

    it('cancels the request still in flight rather than writing into a detached tree', async () => {
      const answer = deferred<Response>();

      stubApi({ workPackagesRoute: () => answer.promise });

      // The provider owns this mount's client, which is the composition the element host builds, so
      // unmounting is what cancels the work the view left behind.
      const { unmount } = mountView({ ownClient: true });

      await waitUntil(() => requestsTo(WORK_PACKAGES_PATH).length > 0, 'the work packages request');

      const pending = requestsTo(WORK_PACKAGES_PATH);

      unmount();

      await waitUntil(
        () => pending.every((request) => request.signal?.aborted === true),
        'the request to be cancelled',
      );

      const issued = requests.length;

      // The answer arrives after the view is gone, and nothing is written from it.
      answer.resolve(jsonResponse(200, collection(workPackagesFixture())));
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });

      expect(requests).toHaveLength(issued);
      expect(document.querySelector('.op-toast')).toBeNull();
    });
  });

  describe('the content safety', () => {
    it('renders a hostile subject as literal text', async () => {
      stubApi({
        workPackages: collection([
          workPackageDocument({ id: WORK_PACKAGE_ID, subject: HOSTILE_TEXT, assignee: ADA }),
        ]),
      });
      const { container } = mountView();

      const event = await waitForEvent(container, HOSTILE_TEXT);

      expect(event.textContent).toContain(HOSTILE_TEXT);
      // Nothing was inserted as markup: no element was created from the text, and no handler in it ran.
      expect(container.querySelectorAll('.fc-event img')).toHaveLength(0);
      expect(windowPwned()).toBeUndefined();
    });
  });

  describe('the storage', () => {
    it('writes nothing to web storage or to a cookie, not even the token it signs a write with', async () => {
      stubApi();
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      const cookieBefore = document.cookie;
      const { container } = mountView();

      await waitForLoaded(container);

      const calendar = currentCalendar();

      await runGesture(calendar, 'eventResize', movedGesture(
        workPackageOf(calendar),
        { start: RESIZED_START, end: RESIZED_END },
      ));

      await waitUntil(() => requestsTo(PATCH_PATH).length === 1, 'the patch');
      await waitUntil(() => toastText(container, 'success') !== '', 'the success toast');

      expect(setItem).not.toHaveBeenCalled();
      expect(document.cookie).toBe(cookieBefore);
    });
  });
});

