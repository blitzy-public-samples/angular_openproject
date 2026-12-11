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

import type { Calendar } from '@fullcalendar/core';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactNode } from 'react';
import type { I18n } from 'i18n-js';
import type { Mock } from 'vitest';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { meetingsPath, nonWorkingDaysPath, weekDaysPath, workPackagesPath } from '../api/endpoints';
import { HalApiError } from '../api/errors';
import { queryParamsFromProps } from '../query/useQueryProps';
import type { QueryProps } from '../query/useQueryProps';
import { QueryProvider, createQueryClient, QUERY_STALE_TIME_MS } from '../state/QueryProvider';
import type { QueryClient } from '../state/QueryProvider';
import { BACKGROUND_EVENT_SOURCE, isNonWorkingDayDate } from './calendarOptions';
import {
  MEETING_EVENT_CLASS,
  addNonWorkingDayBackgroundEvents,
  isMilestoneWorkPackage,
  isNonWorkingDayLocalDate,
  mapMeetingToEvent,
  mapWorkPackageToEvent,
  removeBackgroundEvents,
  useCalendarEvents,
  useNonWorkingDays,
  useWeekdays,
  workPackageDateEditable,
  workPackageDurationEditable,
} from './useCalendarEvents';
import type { MeetingLike, WorkPackageLike } from './useCalendarEvents';

// Every value below is synthetic. The token only has to be a string the page's
// meta tag can hold, and no fixture carries a real one.
const CSRF_TOKEN = 'test-csrf-token';
const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';
const HAL_ACCEPT = 'application/hal+json';

// The project the calendar is scoped to. The hook takes the id, because that is
// what a meeting's own project is compared against.
const PROJECT_ID = 7;

// A local window, because the calendar reports its range as local dates: building
// it from local fields keeps the expected keys the same on every machine. The keys
// are the local day the hook formats — the day `moment(...).format('YYYY-MM-DD')`
// produced — so a UTC-derived key would name a different day on a machine east of
// Greenwich.
const WINDOW_START = new Date(2024, 5, 10);
const WINDOW_END = new Date(2024, 6, 1);
const WINDOW_START_KEY = '2024-06-10';
const WINDOW_END_KEY = '2024-07-01';
const WINDOW_YEAR_START = `${WINDOW_START_KEY.slice(0, 4)}-01-01`;
const WINDOW_YEAR_END = `${WINDOW_START_KEY.slice(0, 4)}-12-31`;

/*
 * The four addresses this module is allowed to reach, each produced by the endpoint
 * builder that owns it rather than spelled out here: a builder that moves its address
 * moves these with it, and an address this tree invents has nowhere to hide, because
 * the stub below answers only these and fails on everything else.
 */
const WEEK_DAYS_URL = weekDaysPath();
const NON_WORKING_DAYS_URL = nonWorkingDaysPath({ from: WINDOW_YEAR_START, to: WINDOW_YEAR_END });
const MEETINGS_URL = meetingsPath({
  datesInterval: [WINDOW_START_KEY, WINDOW_END_KEY],
  projectId: PROJECT_ID,
  pageSize: -1,
});
const WORK_PACKAGES_BASE = workPackagesPath(undefined, PROJECT_ID);

/** Whether an address is a work package collection of the project the page shows. */
function isWorkPackagesUrl(url:string):boolean {
  return url === WORK_PACKAGES_BASE || url.startsWith(`${WORK_PACKAGES_BASE}?`);
}

/** The address every meetings request shares, whichever interval it asks about. */
const MEETINGS_BASE_PATH = meetingsPath({ datesInterval: ['2000-01-01', '2000-01-02'] }).split('?')[0];

/** How many of the requests went to the meetings collection, whatever window they named. */
function meetingsRequests(urls:string[]):number {
  return urls.filter((url) => url === MEETINGS_BASE_PATH || url.startsWith(`${MEETINGS_BASE_PATH}?`)).length;
}

/**
 * The work package request a given set of props is expected to produce.
 *
 * The props themselves are written out in the case that asserts them — the user's own
 * filters in their order, the window's fresh `datesInterval` last, pagination pinned to
 * the first page of the largest collection — and only their encoding into a query
 * string comes from the builders, so a change in how the hook composes that request
 * still shows up in the case pinning it.
 */
function expectedWorkPackagesUrl(props:QueryProps):string {
  return workPackagesPath(queryParamsFromProps(props), PROJECT_ID);
}

const TOO_MANY_TEXT = 'too-many-results';
const TOO_MANY_KEY = 'js.calendar.too_many';

/** The weeks the calendar shades: Saturday and Sunday, as the API reports them. */
const WEEKDAYS = [
  { day: 6, working: false },
  { day: 7, working: false },
];

/** One configured non-working day, a Wednesday, so it cannot be a weekend. */
const NON_WORKING_DAYS = [{ date: '2024-06-12' }];

/**
 * A work package the user may change, over the dates the calendar draws.
 *
 * It states its leaf-ness the way a document does — by naming no child — and leaves
 * `scheduleManually` unset, so it is the automatic-scheduling leaf the calendar must keep
 * draggable. A parent is written by giving the fixture a `_links.children` relation.
 */
function workPackage(overrides:Partial<WorkPackageLike> = {}):WorkPackageLike {
  return {
    id: '42',
    displayId: '42',
    subject: 'Fix the fence',
    startDate: '2024-06-10',
    dueDate: '2024-06-12',
    _links: {
      type: { href: '/api/v3/types/3' },
      update: { href: '/api/v3/work_packages/42' },
    },
    ...overrides,
  };
}

function meeting(overrides:Partial<MeetingLike> = {}):MeetingLike {
  return {
    id: '5',
    title: 'Daily',
    startTime: '2024-06-11T09:00:00.000Z',
    endTime: '2024-06-11T09:15:00.000Z',
    project: { id: PROJECT_ID, name: 'Demo project' },
    ...overrides,
  };
}

/**
 * The address a `fetch` call was made to.
 *
 * `fetch` accepts a string, a `URL` or a `Request`, and only the first is what this
 * tree passes; the other two are read so a call made differently still lands on its
 * endpoint instead of stringifying to "[object Object]".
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

function jsonResponse(status:number, body:unknown):Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': HAL_ACCEPT },
  });
}

/** A HAL collection document, with the counts the "too many results" notice reads. */
function collection(elements:unknown[], counts?:{ count:number; total:number }):unknown {
  return {
    ...(counts ?? { count: elements.length, total: elements.length }),
    _embedded: { elements },
  };
}

interface ApiStub {
  fetchMock:Mock;
  /** Every request the hook tree issued, in order. */
  urls():string[];
  /** How many of them addressed the work package collection. */
  workPackageRequests():number;
  /** How many went to the one exact address. */
  countOf(url:string):number;
}

/**
 * The addresses the stub was asked for that no builder produces.
 *
 * The transport classifies a throw out of `fetch` into a typed error state, so a stray
 * request would otherwise read as an ordinary failure the case may not inspect. It is
 * recorded here as well, and the surrounding `afterEach` fails any case that left one
 * behind.
 */
const unexpectedRequests:string[] = [];

/**
 * Answers the four addresses the module may reach, and fails on anything else.
 *
 * The failure is the point: a request outside those addresses is a behaviour change
 * this tree must not make (AAP 0.10.2), so it is recorded and thrown rather than
 * answered with a plausible-looking empty document.
 */
function stubApi(options?:{
  workPackages?:unknown;
  meetings?:unknown;
  nonWorkingDays?:unknown;
  workPackagesStatus?:number;
}):ApiStub {
  const workPackagesBody = options?.workPackages ?? collection([workPackage()]);
  const meetingsBody = options?.meetings ?? collection([meeting()]);
  const nonWorkingDaysBody = options?.nonWorkingDays ?? collection(NON_WORKING_DAYS);
  const workPackagesStatus = options?.workPackagesStatus ?? 200;

  const fetchMock = vi.fn((input:unknown):Promise<Response> => {
    const url = urlOf(input);

    if (url === WEEK_DAYS_URL) {
      return Promise.resolve(jsonResponse(200, collection(WEEKDAYS)));
    }

    if (url === NON_WORKING_DAYS_URL) {
      return Promise.resolve(jsonResponse(200, nonWorkingDaysBody));
    }

    if (url === MEETINGS_URL || url.startsWith(`${MEETINGS_BASE_PATH}?`)) {
      return Promise.resolve(jsonResponse(200, meetingsBody));
    }

    if (isWorkPackagesUrl(url)) {
      return Promise.resolve(jsonResponse(workPackagesStatus, workPackagesBody));
    }

    unexpectedRequests.push(url);

    throw new Error(`Unexpected request: ${url}`);
  });

  vi.stubGlobal('fetch', fetchMock);

  const urls = ():string[] => fetchMock.mock.calls.map(([input]) => urlOf(input));

  return {
    fetchMock,
    urls,
    workPackageRequests: () => urls().filter(isWorkPackagesUrl).length,
    countOf: (url) => urls().filter((issued) => issued === url).length,
  };
}

/*
 * The provider every hook under test is mounted in, over a client this file owns.
 *
 * The client is injected rather than created by the provider so that each case starts
 * from a cold cache — a cache shared between cases would let one answer another's
 * request and would make a `refetch` count meaningless — and so that `afterEach` can
 * clear what it left behind. The hook is mounted through `renderHook`, so the tree
 * around it is built with `createElement`.
 */
let queryClient:QueryClient;

function Wrapper({ children }:{ children?:ReactNode }) {
  return createElement(QueryProvider, { client: queryClient }, children);
}

/** The `filters` parameter of one request, as the API raw payload it encodes. */
function filtersOf(url:string):unknown {
  return JSON.parse(new URL(url, window.location.origin).searchParams.get('filters') ?? '[]') as unknown;
}

describe('mapWorkPackageToEvent', () => {
  it('maps a work package to an all-day event ending the day after its due date', () => {
    const workPackageDocument = workPackage();

    const event = mapWorkPackageToEvent(workPackageDocument);

    expect(event).toEqual({
      title: 'Fix the fence',
      start: '2024-06-10',
      // FullCalendar reads the end as exclusive, so the event covers the 10th to the 12th.
      end: '2024-06-13',
      allDay: true,
      editable: true,
      durationEditable: true,
      className: 'fc-event-clickable __hl_background __hl_type_3',
      extendedProps: { workPackage: workPackageDocument },
    });
    // The document travels with the event, so a drop or a click has it to hand.
    expect(event.extendedProps.workPackage).toBe(workPackageDocument);
    expect(event.extendedProps.meeting).toBeUndefined();
  });

  it('starts a work package without a start date on its due date', () => {
    const event = mapWorkPackageToEvent(workPackage({ startDate: null }));

    expect(event.start).toBe('2024-06-12');
    expect(event.end).toBe('2024-06-13');
  });

  it('leaves a work package without a due date open-ended', () => {
    const event = mapWorkPackageToEvent(workPackage({ dueDate: null }));

    expect(event.start).toBe('2024-06-10');
    expect(event.end).toBeUndefined();
  });

  it('takes both ends of a milestone from its single date', () => {
    const milestone = workPackage({ date: '2024-06-15', startDate: null, dueDate: null });

    const event = mapWorkPackageToEvent(milestone);

    expect(isMilestoneWorkPackage(milestone)).toBe(true);
    expect(event.start).toBe('2024-06-15');
    expect(event.end).toBe('2024-06-16');
    expect(event.editable).toBe(true);
    // A milestone carries one date, not an interval, so its length cannot be dragged.
    expect(event.durationEditable).toBe(false);
  });

  it('maps a work package the user may not change as not editable', () => {
    const readOnly = workPackage({ _links: { type: { href: '/api/v3/types/3' } } });

    const event = mapWorkPackageToEvent(readOnly);

    expect(workPackageDateEditable(readOnly)).toBe(false);
    expect(event.editable).toBe(false);
    expect(event.durationEditable).toBe(false);
    // The highlight classes come from the type, not from the permission.
    expect(event.className).toBe('fc-event-clickable __hl_background __hl_type_3');
  });

  it('keeps a leaf work package in automatic scheduling editable', () => {
    // The document names no child, so the work package owns its dates, and automatic
    // scheduling is the default: the calendar must still offer the drag and the resize.
    const leaf = workPackage({ scheduleManually: false });

    expect(leaf._links?.children).toBeUndefined();
    expect(workPackageDateEditable(leaf)).toBe(true);
    expect(mapWorkPackageToEvent(leaf)).toMatchObject({ editable: true, durationEditable: true });
  });

  it('maps a work package that schedules itself as editable', () => {
    const scheduled = workPackage({
      scheduleManually: true,
      _links: {
        updateImmediately: { href: '/api/v3/work_packages/42' },
        children: [{ href: '/api/v3/work_packages/43' }],
      },
    });

    expect(workPackageDateEditable(scheduled)).toBe(true);
    expect(mapWorkPackageToEvent(scheduled).editable).toBe(true);
  });

  it('maps a work package with children and no manual scheduling as not editable', () => {
    // The update link is present, so only the child relation can make this one immovable:
    // a parent takes its dates from its children and is moved through those.
    const container = workPackage({
      _links: {
        type: { href: '/api/v3/types/3' },
        update: { href: '/api/v3/work_packages/42' },
        children: [{ href: '/api/v3/work_packages/43' }],
      },
    });

    expect(workPackageDateEditable(container)).toBe(false);
    expect(workPackageDurationEditable(container)).toBe(false);
    expect(mapWorkPackageToEvent(container)).toMatchObject({ editable: false, durationEditable: false });
  });

  it('falls back to the plain clickable class without a type href', () => {
    const untyped = workPackage({ _links: { update: { href: '/api/v3/work_packages/42' } } });

    expect(mapWorkPackageToEvent(untyped).className).toBe('fc-event-clickable');
    expect(mapWorkPackageToEvent(workPackage({ _links: { type: { href: '/' } } })).className)
      .toBe('fc-event-clickable');
  });

  it('hands a work package with no dates over without a start', () => {
    const event = mapWorkPackageToEvent(workPackage({ startDate: null, dueDate: null }));

    expect(event.start).toBeUndefined();
    expect(event.end).toBeUndefined();
    expect(event.allDay).toBe(true);
  });

  it('hands a subject containing markup over as the plain string it is', () => {
    const subject = '<img src=x onerror=alert(1)> and <b>bold</b>';

    const event = mapWorkPackageToEvent(workPackage({ subject }));

    // The subject is a string, never markup: the mapping neither escapes it nor
    // builds anything from it, leaving FullCalendar to render it as text.
    expect(event.title).toBe(subject);
    expect(typeof event.title).toBe('string');

    // Written as a text node it creates no element, so no handler in it can run —
    // which is what a renderer does with a title it receives as text.
    const host = document.createElement('div');
    host.textContent = event.title!;
    expect(host.childElementCount).toBe(0);
    expect(host.textContent).toBe(subject);
  });

  it('crosses a year boundary when the due date is the last day of the year', () => {
    const event = mapWorkPackageToEvent(workPackage({ startDate: '2024-12-30', dueDate: '2024-12-31' }));

    expect(event.end).toBe('2025-01-01');
  });
});

describe('mapMeetingToEvent', () => {
  it('maps a meeting of the current project without prefixing its title', () => {
    const meetingDocument = meeting();
    const event = mapMeetingToEvent(meetingDocument, PROJECT_ID);

    expect(event).toMatchObject({
      title: 'Daily',
      start: '2024-06-11T09:00:00.000Z',
      end: '2024-06-11T09:15:00.000Z',
      allDay: false,
      editable: false,
      durationEditable: false,
      className: MEETING_EVENT_CLASS,
    });
    // The two classes in this exact order: the first makes the event open the
    // meeting, the second is the sass hook that draws it as one.
    expect(event.className).toBe('fc-event-clickable op-wp-calendar--meeting-resource');
    expect(event.extendedProps.meeting).toBe(meetingDocument);
    expect(event.extendedProps.workPackage).toBeUndefined();
  });

  it('prefixes the title of a meeting of another project with that project', () => {
    const event = mapMeetingToEvent(meeting({ project: { id: 8, name: 'Other project' } }), PROJECT_ID);

    expect(event.title).toBe('Other project: Daily');
  });

  it('prefixes the project on a project-less page, where no id matches', () => {
    const event = mapMeetingToEvent(meeting(), undefined);

    // Global mode has no current project, so every meeting is somebody else's.
    expect(event.title).toBe('Demo project: Daily');
  });

  it('compares the project ids as strings, so a numeric and a string id agree', () => {
    const event = mapMeetingToEvent(meeting({ project: { id: 7, name: 'Demo project' } }), '7');

    expect(event.title).toBe('Daily');
  });

  it('prefixes nothing when the document carries no project name', () => {
    const event = mapMeetingToEvent(meeting({ project: { id: 8 } }), PROJECT_ID);

    // Never "undefined: Daily" — a missing name contributes no prefix.
    expect(event.title).toBe('Daily');
  });
});

describe('isNonWorkingDayLocalDate', () => {
  /*
   * Every date here is built from local fields, so the day it names is the same on every
   * machine: the predicate reads the viewer's own zone, and its answer must not depend on
   * where the spec runs. The configured day is a Wednesday and the control day a Thursday,
   * so neither can be a weekend.
   */
  const WEDNESDAY = new Date(2024, 5, 12);
  const THURSDAY = new Date(2024, 5, 13);

  it('reads a configured non-working day by the local day key', () => {
    expect(isNonWorkingDayLocalDate(WEDNESDAY, [], NON_WORKING_DAYS)).toBe(true);
    expect(isNonWorkingDayLocalDate(THURSDAY, [], NON_WORKING_DAYS)).toBe(false);
  });

  it.each<[string, Date]>([
    ['a Saturday', new Date(2024, 5, 15)],
    ['a Sunday', new Date(2024, 5, 16)],
  ])('reads %s from the configured weekdays', (_label, date) => {
    expect(isNonWorkingDayLocalDate(date, WEEKDAYS, [])).toBe(true);
  });

  it('numbers a Sunday as ISO weekday 7, which is how the week is configured', () => {
    const sunday = new Date(2024, 5, 16);

    expect(isNonWorkingDayLocalDate(sunday, [{ day: 7, working: false }], [])).toBe(true);
    expect(isNonWorkingDayLocalDate(sunday, [{ day: 6, working: false }], [])).toBe(false);
  });

  it('reads every day as worked while both day lists are empty', () => {
    // Nothing loaded yet is no non-working day at all, and reading it does not throw.
    const week = [10, 11, 12, 13, 14, 15, 16].map((day) => new Date(2024, 5, day));

    expect(week.map((day) => isNonWorkingDayLocalDate(day, [], [])))
      .toEqual([false, false, false, false, false, false, false]);
  });

  it('rejects a configured day keyed to the previous local day', () => {
    // A local midnight on the 12th, with the only configured day keyed to the 11th: the
    // band keys a day by the local date it shows, so that entry says nothing about the 12th.
    expect(isNonWorkingDayLocalDate(WEDNESDAY, [], [{ date: '2024-06-11' }])).toBe(false);

    // East of Greenwich the UTC read the day cells keep would key this same local midnight to
    // the 11th and shade the wrong day, while at or west of it the two reads agree. Asserted as
    // that relationship rather than as one zone's outcome, so the case states the difference it
    // exists for without depending on where it runs.
    const eastOfUtc = WEDNESDAY.getTimezoneOffset() < 0;
    expect(isNonWorkingDayDate(WEDNESDAY, [], [{ date: '2024-06-11' }])).toBe(eastOfUtc);
  });

  it('matches nothing for a date that is not a real date', () => {
    expect(isNonWorkingDayLocalDate(new Date(Number.NaN), WEEKDAYS, NON_WORKING_DAYS)).toBe(false);
  });
});

describe('calendar event hooks', () => {
  const tMock = vi.fn();
  let csrfMeta:HTMLMetaElement;

  beforeEach(() => {
    // Every spec file shares one browser page, so a meta tag that outlived its case
    // would sign the next case's requests.
    document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());

    csrfMeta = document.createElement('meta');
    csrfMeta.name = 'csrf-token';
    csrfMeta.content = CSRF_TOKEN;
    document.head.append(csrfMeta);

    tMock.mockReset();
    tMock.mockReturnValue(TOO_MANY_TEXT);

    const i18nStub:Partial<I18n> = { t: tMock, locale: 'en' };
    vi.stubGlobal('I18n', i18nStub);

    // A client per case, so nothing a case loads is answered out of another case's
    // cache and the `refetch` counts below are the requests the case made itself.
    queryClient = createQueryClient();
    unexpectedRequests.length = 0;
  });

  afterEach(() => {
    const stray = unexpectedRequests.join(', ');
    unexpectedRequests.length = 0;

    queryClient.clear();
    csrfMeta.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();

    // Reported by hand rather than with `expect`, which the lint rules keep inside a
    // case: a request to an address no builder produces fails the case that made it,
    // even where the transport turned the stub's throw into an error state the case
    // did not read.
    if (stray !== '') {
      throw new Error(`A request reached an address no endpoint builder produces: ${stray}`);
    }
  });

  /** The props the page arrives with: one filter of the user's, and a stale window. */
  const CALLER_PROPS:QueryProps = {
    c: ['id'],
    f: [
      { n: 'status', o: '*', v: [] },
      { n: 'datesInterval', o: '<>d', v: ['2020-01-01', '2020-12-31'] },
    ],
    pp: 20,
    pa: 3,
  };

  /**
   * The same props as the window's request is expected to carry them: the user's own
   * filters untouched and in order, a fresh `datesInterval` for the visible window in
   * place of the stale one, and the pagination pinned to one page of the largest size.
   */
  const WINDOW_PROPS:QueryProps = {
    c: ['id'],
    f: [
      { n: 'status', o: '*', v: [] },
      { n: 'datesInterval', o: '<>d', v: [WINDOW_START_KEY, WINDOW_END_KEY] },
    ],
    pp: 500,
    pa: 1,
  };

  /**
   * The props of the saved calendar whose only filter is the query's own bookkeeping.
   *
   * The API answers a plain collection request that carries `manualSort` with `total: 0`: the filter is
   * evaluated against the ordered work packages of the query it was saved in, which a collection request has
   * no context for. Such a calendar must still draw the query's window.
   */
  const MANUAL_SORT_PROPS:QueryProps = {
    c: ['id'],
    f: [{ n: 'manualSort', o: 'ow', v: [] }],
    pp: 500,
    pa: 1,
  };

  /**
   * A work package as the API serves it: no `isLeaf` member at all, and a `children`
   * relation only on the work packages that have children. The replaced
   * `WorkPackageResource#isLeaf` was derived on the client from that same relation, so
   * the reader has to derive it here too.
   */
  const API_WORK_PACKAGE_DOCUMENT = {
    id: '44',
    displayId: '44',
    subject: 'Automatically scheduled leaf',
    startDate: '2024-06-10',
    dueDate: '2024-06-12',
    scheduleManually: false,
    _links: {
      type: { href: '/api/v3/types/3' },
      update: { href: '/api/v3/work_packages/44' },
    },
  };

  it('fetches the work packages and the meetings of the window, and the two day lists', async () => {
    const api = stubApi();

    const { result } = renderHook(() => useCalendarEvents({
      projectId: PROJECT_ID,
      queryProps: CALLER_PROPS,
      startDate: WINDOW_START,
      endDate: WINDOW_END,
      showMeetings: true,
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.events).toHaveLength(2));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const urls = api.urls();

    // Nothing outside the four addresses was reached.
    expect(urls.filter((url) => !isWorkPackagesUrl(url)
      && url !== WEEK_DAYS_URL
      && url !== NON_WORKING_DAYS_URL
      && url !== MEETINGS_URL)).toEqual([]);

    const workPackageUrls = urls.filter(isWorkPackagesUrl);
    // One request, and exactly the one those props build.
    expect(workPackageUrls).toEqual([expectedWorkPackagesUrl(WINDOW_PROPS)]);

    const workPackages = new URL(workPackageUrls[0], window.location.origin);
    // The page's other filters survive; only the window is replaced, and the
    // pagination is pinned to the first page of the largest collection.
    expect(filtersOf(workPackageUrls[0])).toEqual([
      { status: { operator: '*', values: [] } },
      { datesInterval: { operator: '<>d', values: [WINDOW_START_KEY, WINDOW_END_KEY] } },
    ]);
    expect(workPackages.searchParams.get('pageSize')).toBe('500');
    expect(workPackages.searchParams.get('offset')).toBe('1');
    expect(workPackages.searchParams.get('groupBy')).toBe('');
    expect(workPackages.searchParams.get('timelineVisible')).toBeNull();

    expect(urls.filter((url) => url === MEETINGS_URL)).toHaveLength(1);
    expect(new URL(MEETINGS_URL, window.location.origin).searchParams.get('pageSize')).toBe('-1');
    expect(filtersOf(MEETINGS_URL)).toEqual([
      { datesInterval: { operator: '<>d', values: [WINDOW_START_KEY, WINDOW_END_KEY] } },
      { project: { operator: '=', values: [PROJECT_ID] } },
    ]);

    expect(urls.filter((url) => url === NON_WORKING_DAYS_URL)).toHaveLength(1);
    // The whole years of the window, which is what the Angular day service asked for.
    expect(filtersOf(NON_WORKING_DAYS_URL)).toEqual([
      { date: { operator: '<>d', values: [WINDOW_YEAR_START, WINDOW_YEAR_END] } },
    ]);
    expect(api.countOf(WEEK_DAYS_URL)).toBe(1);
  });

  it('draws the work package events before the meeting events', async () => {
    stubApi({
      meetings: collection([
        meeting(),
        meeting({ id: '6', title: 'Retro', project: { id: 8, name: 'Other project' } }),
      ]),
    });

    const { result } = renderHook(() => useCalendarEvents({
      projectId: PROJECT_ID,
      startDate: WINDOW_START,
      endDate: WINDOW_END,
      showMeetings: true,
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.events).toHaveLength(3));

    expect(result.current.events.map((event) => event.title))
      .toEqual(['Fix the fence', 'Daily', 'Other project: Retro']);
    expect(result.current.events[0].className).toBe('fc-event-clickable __hl_background __hl_type_3');
    expect(result.current.events[1].className).toBe(MEETING_EVENT_CLASS);
    expect(result.current.workPackages).toHaveLength(1);
  });

  it('asks for no meeting and draws none unless the host shows them, as the calendar page does', async () => {
    const api = stubApi();

    const { result } = renderHook(() => useCalendarEvents({
      projectId: PROJECT_ID,
      queryProps: CALLER_PROPS,
      startDate: WINDOW_START,
      endDate: WINDOW_END,
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await waitFor(() => expect(result.current.events).toHaveLength(1));

    // The replaced page read no meeting at all: `showMeetings` defaulted to false and its meeting
    // callback answered an empty list without contacting the API (`wp-calendar.component.ts:130,187-189`).
    expect(api.countOf(MEETINGS_URL)).toBe(0);
    expect(api.urls()).not.toContain(MEETINGS_URL);
    expect(result.current.events.map((event) => event.extendedProps.meeting)).toEqual([undefined]);
    expect(result.current.events[0].className).toBe('fc-event-clickable __hl_background __hl_type_3');
  });

  it('maps a work package without children to a draggable, resizable event', async () => {
    stubApi({ workPackages: collection([API_WORK_PACKAGE_DOCUMENT]), meetings: collection([]) });

    const { result } = renderHook(() => useCalendarEvents({
      projectId: PROJECT_ID,
      startDate: WINDOW_START,
      endDate: WINDOW_END,
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.events).toHaveLength(1));

    // The document names no children, so it is a leaf: its dates may be changed even
    // though it schedules itself, which is what the Angular calendar allowed.
    expect(result.current.events[0].editable).toBe(true);
    expect(result.current.events[0].durationEditable).toBe(true);
  });

  it('maps a work package that names children to an event of fixed dates', async () => {
    stubApi({
      workPackages: collection([{
        ...API_WORK_PACKAGE_DOCUMENT,
        _links: {
          ...API_WORK_PACKAGE_DOCUMENT._links,
          // The relation the API publishes instead of `isLeaf`, for a parent.
          children: [{ href: '/api/v3/work_packages/46' }],
        },
      }]),
      meetings: collection([]),
    });

    const { result } = renderHook(() => useCalendarEvents({
      projectId: PROJECT_ID,
      startDate: WINDOW_START,
      endDate: WINDOW_END,
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.events).toHaveLength(1));

    // A parent takes its dates from its children, so the update link it carries is not
    // enough to let a drag or a resize change them.
    expect(result.current.events[0].editable).toBe(false);
    expect(result.current.events[0].durationEditable).toBe(false);
  });

  it('leaves the query bookkeeping filter out of the window request and keeps the rest', async () => {
    const api = stubApi();

    const { result } = renderHook(() => useCalendarEvents({
      projectId: PROJECT_ID,
      queryProps: MANUAL_SORT_PROPS,
      startDate: WINDOW_START,
      endDate: WINDOW_END,
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const workPackageUrls = api.urls().filter(isWorkPackagesUrl);

    expect(workPackageUrls).toHaveLength(1);
    // The window is the filter the collection is decided by, and it is there; the bookkeeping filter, which
    // the API answers with `total: 0` on a plain collection request, is not.
    expect(filtersOf(workPackageUrls[0])).toEqual([
      { datesInterval: { operator: '<>d', values: [WINDOW_START_KEY, WINDOW_END_KEY] } },
    ]);
    expect(workPackageUrls[0]).not.toContain('manualSort');
    // The props themselves keep it, so a query saved from this view does not lose its order.
    expect(MANUAL_SORT_PROPS.f).toEqual([{ n: 'manualSort', o: 'ow', v: [] }]);
    // The window it was asked for is still drawn.
    expect(result.current.workPackages).toHaveLength(1);
  });

  it('reuses a window it has already read when the user comes back to it', async () => {
    const api = stubApi();
    // A second window of the same year, so the non-working-day list it shares is not re-read either.
    const otherWindow = { start: new Date(2024, 6, 1), end: new Date(2024, 7, 1) };

    const { rerender } = renderHook(
      (window:{ start:Date; end:Date }) => useCalendarEvents({
        projectId: PROJECT_ID,
        startDate: window.start,
        endDate: window.end,
        showMeetings: true,
      }),
      { wrapper: Wrapper, initialProps: { start: WINDOW_START, end: WINDOW_END } },
    );

    await waitFor(() => expect(api.workPackageRequests()).toBe(1));
    await waitFor(() => expect(meetingsRequests(api.urls())).toBe(1));
    await waitFor(() => expect(api.countOf(NON_WORKING_DAYS_URL)).toBe(1));

    /*
     * The clock is moved past the 30 s every other query of the planning views treats a resource as fresh
     * for. A calendar window is not one of those: it is the collection the grid draws, and the round trip a
     * user makes between two view modes must not download it again.
     */
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + (QUERY_STALE_TIME_MS + 1_000));

    try {
      rerender(otherWindow);
      await waitFor(() => expect(api.workPackageRequests()).toBe(2));
      await waitFor(() => expect(meetingsRequests(api.urls())).toBe(2));

      rerender({ start: WINDOW_START, end: WINDOW_END });
      // One tick of real time, in which a re-read the calendar decided to make would have reached the
      // transport: the decision and the call it makes are synchronous with the re-observation.
      await act(async () => {
        await new Promise((resolve) => { setTimeout(resolve, 50); });
      });

      expect(api.workPackageRequests()).toBe(2);
      expect(meetingsRequests(api.urls())).toBe(2);
      // The year's non-working days are held with the window, so the second window asked for no day list.
      expect(api.countOf(NON_WORKING_DAYS_URL)).toBe(1);
    } finally {
      clock.mockRestore();
    }
  });

  it('keeps the year of non-working days it has read for the life of the mount', async () => {
    const api = stubApi();

    const first = renderHook(() => useNonWorkingDays(WINDOW_START, WINDOW_END), { wrapper: Wrapper });

    await waitFor(() => expect(first.result.current.nonWorkingDays).toHaveLength(1));

    // The same year, read again by a second mount of the hook once the default staleness has passed: the
    // whole year is what the calendar shades by, and paging inside it must not ask for it twice.
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + (QUERY_STALE_TIME_MS + 1_000));

    try {
      first.unmount();

      const second = renderHook(
        () => useNonWorkingDays(new Date(2024, 6, 1), new Date(2024, 7, 1)),
        { wrapper: Wrapper },
      );

      await act(async () => {
        await new Promise((resolve) => { setTimeout(resolve, 50); });
      });

      expect(second.result.current.nonWorkingDays).toHaveLength(1);
      expect(api.countOf(NON_WORKING_DAYS_URL)).toBe(1);
    } finally {
      clock.mockRestore();
    }
  });

  it('requests no event source before the calendar reports a window', async () => {
    const api = stubApi();

    const { result } = renderHook(() => useCalendarEvents({ projectId: PROJECT_ID }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // The weekdays describe the calendar itself and are read once; everything that
    // depends on the visible range waits for one.
    expect(api.urls()).toEqual([WEEK_DAYS_URL]);
    expect(result.current.events).toEqual([]);
    expect(result.current.workPackages).toEqual([]);
    expect(result.current.nonWorkingDays).toEqual([]);
    expect(result.current.tooManyResultsText).toBeUndefined();
  });

  it('asks for no window while the page is still reading the settings it draws with', async () => {
    const api = stubApi();

    const { result, rerender } = renderHook(
      (options:{ pending:boolean; props?:QueryProps }) => useCalendarEvents({
        projectId: PROJECT_ID,
        queryProps: options.props,
        startDate: WINDOW_START,
        endDate: WINDOW_END,
        queryPropsPending: options.pending,
      }),
      { wrapper: Wrapper, initialProps: { pending: true } },
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // The window the page would draw without the query's settings is not asked for: it is the default one, and
    // the settings supersede it over the whole collection as soon as they arrive.
    expect(api.workPackageRequests()).toBe(0);
    expect(result.current.workPackages).toEqual([]);

    rerender({ pending: false, props: CALLER_PROPS });

    await waitFor(() => expect(api.workPackageRequests()).toBe(1));

    // The one request the hook made carries the settings it was given, not a default window.
    expect(api.urls().filter(isWorkPackagesUrl)).toEqual([expectedWorkPackagesUrl(WINDOW_PROPS)]);
    await waitFor(() => expect(result.current.workPackages).toHaveLength(1));
  });

  it('treats an invalid window date as no window', async () => {
    const api = stubApi();

    const { result } = renderHook(() => useCalendarEvents({
      projectId: PROJECT_ID,
      startDate: new Date('not a date'),
      endDate: WINDOW_END,
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(api.urls()).toEqual([WEEK_DAYS_URL]);
  });

  it('reads a non-working day from the weekdays and from the day resource alike', async () => {
    stubApi();

    const { result } = renderHook(() => useCalendarEvents({
      projectId: PROJECT_ID,
      startDate: WINDOW_START,
      endDate: WINDOW_END,
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.nonWorkingDays).toHaveLength(1));
    await waitFor(() => expect(result.current.weekdays).toHaveLength(2));

    // A Saturday and a Sunday, from the weekday list, read in UTC so the assertion
    // does not depend on the machine's zone.
    expect(result.current.isNonWorkingDay(new Date(Date.UTC(2024, 5, 15)))).toBe(true);
    expect(result.current.isNonWorkingDay(new Date(Date.UTC(2024, 5, 16)))).toBe(true);
    // The configured day resource, which is a Wednesday.
    expect(result.current.isNonWorkingDay('2024-06-12')).toBe(true);
    expect(result.current.isNonWorkingDay('2024-06-13')).toBe(false);
  });

  it('exposes the band predicate beside the day-cell one', async () => {
    stubApi();

    const { result } = renderHook(() => useCalendarEvents({
      projectId: PROJECT_ID,
      startDate: WINDOW_START,
      endDate: WINDOW_END,
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.weekdays).toHaveLength(2));
    await waitFor(() => expect(result.current.nonWorkingDays).toHaveLength(1));

    // Built from local fields, so each names the same day in every zone: the configured
    // Wednesday, a Saturday from the weekday list, and a Thursday that is neither.
    expect(result.current.isNonWorkingDayLocal(new Date(2024, 5, 12))).toBe(true);
    expect(result.current.isNonWorkingDayLocal(new Date(2024, 5, 15))).toBe(true);
    expect(result.current.isNonWorkingDayLocal(new Date(2024, 5, 13))).toBe(false);
  });

  it('does not shade a day the reported days key to the day before it', async () => {
    stubApi({ nonWorkingDays: collection([{ date: '2024-06-11' }]) });

    const { result } = renderHook(() => useCalendarEvents({
      projectId: PROJECT_ID,
      startDate: WINDOW_START,
      endDate: WINDOW_END,
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.nonWorkingDays).toHaveLength(1));

    // The band keys the 12th by the local date it shows, so a day keyed to the 11th shades
    // the 11th and leaves the 12th worked — the read a UTC key gets wrong east of Greenwich,
    // where this local midnight keys to the 11th as well.
    expect(result.current.isNonWorkingDayLocal(new Date(2024, 5, 12))).toBe(false);
    expect(result.current.isNonWorkingDayLocal(new Date(2024, 5, 11))).toBe(true);
  });

  it('reports how many results the calendar did not show', async () => {
    stubApi({ workPackages: collection([workPackage()], { count: 1, total: 12 }) });

    const { result } = renderHook(() => useCalendarEvents({
      projectId: PROJECT_ID,
      startDate: WINDOW_START,
      endDate: WINDOW_END,
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.tooManyResultsText).toBe(TOO_MANY_TEXT));

    // The total is what the notice announces, not the elements that arrived.
    expect(tMock).toHaveBeenCalledWith(TOO_MANY_KEY, { count: 12, max: 500 });
    expect(result.current.events).toHaveLength(1);
  });

  it('reports nothing when the query returned every match', async () => {
    stubApi({ workPackages: collection([workPackage()], { count: 1, total: 1 }) });

    const { result } = renderHook(() => useCalendarEvents({
      projectId: PROJECT_ID,
      startDate: WINDOW_START,
      endDate: WINDOW_END,
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.tooManyResultsText).toBeUndefined();
    expect(tMock).not.toHaveBeenCalled();
  });

  it('reloads only the two event collections', async () => {
    const api = stubApi();

    const { result } = renderHook(() => useCalendarEvents({
      projectId: PROJECT_ID,
      startDate: WINDOW_START,
      endDate: WINDOW_END,
      showMeetings: true,
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.events).toHaveLength(2));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(api.workPackageRequests()).toBe(1);
    expect(api.countOf(MEETINGS_URL)).toBe(1);
    expect(api.countOf(NON_WORKING_DAYS_URL)).toBe(1);
    expect(api.countOf(WEEK_DAYS_URL)).toBe(1);
    expect(api.urls()).toHaveLength(4);

    act(() => {
      result.current.refetch();
    });

    await waitFor(() => expect(api.workPackageRequests()).toBe(2));
    await waitFor(() => expect(api.countOf(MEETINGS_URL)).toBe(2));
    // The day lists describe the calendar, not the events, so a reload of the events
    // leaves them alone — and the two collections are the only thing asked for twice.
    expect(api.countOf(NON_WORKING_DAYS_URL)).toBe(1);
    expect(api.countOf(WEEK_DAYS_URL)).toBe(1);
    expect(api.urls()).toHaveLength(6);
  });

  it('surfaces a failed collection as an error without losing the other source', async () => {
    stubApi({ workPackagesStatus: 500 });

    const { result } = renderHook(() => useCalendarEvents({
      projectId: PROJECT_ID,
      startDate: WINDOW_START,
      endDate: WINDOW_END,
      showMeetings: true,
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.error).toBeDefined());

    // The transport's typed failure, not a raw throw: the status travels with it, so
    // a caller can tell a refused read from a broken one.
    expect(result.current.error).toBeInstanceOf(HalApiError);
    const error = result.current.error as HalApiError;
    expect(error.name).toBe('HalApiError');
    expect(error.status).toBe(500);
    // The meeting still renders, and the hook itself never threw.
    expect(result.current.events).toHaveLength(1);
    expect(result.current.events[0].className).toBe(MEETING_EVENT_CLASS);
    expect(result.current.workPackages).toEqual([]);
  });

  it('keeps the csrf token and the session out of web storage and cookies', async () => {
    stubApi();
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const cookieReadSpy = vi.spyOn(Document.prototype, 'cookie', 'get');
    const cookieWriteSpy = vi.spyOn(Document.prototype, 'cookie', 'set');

    const { result } = renderHook(() => useCalendarEvents({
      projectId: PROJECT_ID,
      startDate: WINDOW_START,
      endDate: WINDOW_END,
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.events).toHaveLength(1));

    expect(setItemSpy).not.toHaveBeenCalled();
    expect(cookieReadSpy).not.toHaveBeenCalled();
    expect(cookieWriteSpy).not.toHaveBeenCalled();
  });

  it('exposes the two day hooks on their own', async () => {
    stubApi();

    const { result } = renderHook(() => ({
      weekdays: useWeekdays(),
      nonWorkingDays: useNonWorkingDays(WINDOW_START, WINDOW_END),
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.weekdays.weekdays).toHaveLength(2));
    await waitFor(() => expect(result.current.nonWorkingDays.nonWorkingDays).toHaveLength(1));

    expect(result.current.weekdays.error).toBeUndefined();
    expect(result.current.nonWorkingDays.error).toBeUndefined();
    // The Team Planner derives the days it hides from the same weekday list.
    expect(result.current.weekdays.weekdays.filter((weekday) => !weekday.working).map((weekday) => weekday.day))
      .toEqual([6, 7]);
  });

  it('refuses an address no endpoint builder produces', () => {
    const api = stubApi();

    /*
     * The guard works two ways, and both are needed. The stub's default branch throws,
     * which is what this case asserts; and it records the address, which the `afterEach`
     * above turns into a failure. The record is what makes the guard hold inside a case
     * too: `apiFetch` classifies a throw out of `fetch` into a typed error, so a stray
     * request would otherwise look like an ordinary rejected query.
     */
    expect(() => api.fetchMock('/api/v3/principals')).toThrow('Unexpected request');
    expect(unexpectedRequests).toEqual(['/api/v3/principals']);

    // Taken back, so this deliberate call is not reported as the case's own stray.
    unexpectedRequests.length = 0;
  });
});

describe('calendar background events', () => {
  interface AddedEvent {
    event:{ start?:unknown; end?:unknown };
    sourceId:string;
  }

  /**
   * The slice of a `Calendar` these helpers drive.
   *
   * The cast is deliberate: FullCalendar's `Calendar` has no constructor a spec can
   * call without a DOM container, and the helpers read a view and two methods.
   */
  function fakeCalendar(activeStart:Date, activeEnd:Date) {
    const added:AddedEvent[] = [];
    const removed:string[] = [];

    const calendar = {
      view: { activeStart, activeEnd },
      addEvent: (event:{ start?:unknown; end?:unknown }, sourceId:string) => {
        added.push({ event, sourceId });
      },
      getEvents: () => [
        { source: { id: BACKGROUND_EVENT_SOURCE.id }, remove: () => removed.push(BACKGROUND_EVENT_SOURCE.id) },
        { source: { id: 'work_packages' }, remove: () => removed.push('work_packages') },
        { source: null, remove: () => removed.push('none') },
      ],
    };

    return { calendar: calendar as unknown as Calendar, added, removed };
  }

  it('shades every non-working day of the active range, one day at a time', () => {
    // Friday to Tuesday, so the range starts and ends on a working day.
    const friday = new Date(2024, 5, 14);
    const tuesday = new Date(2024, 5, 18);
    const { calendar, added } = fakeCalendar(friday, tuesday);

    addNonWorkingDayBackgroundEvents(calendar, (day) => day.getDay() === 0 || day.getDay() === 6);

    expect(added).toEqual([
      { event: { start: '2024-06-15', end: '2024-06-16' }, sourceId: BACKGROUND_EVENT_SOURCE.id },
      { event: { start: '2024-06-16', end: '2024-06-17' }, sourceId: BACKGROUND_EVENT_SOURCE.id },
    ]);
  });

  it('shades one non-working day in the middle of a worked range', () => {
    const monday = new Date(2024, 5, 10);
    const thursday = new Date(2024, 5, 13);
    const { calendar, added } = fakeCalendar(monday, thursday);

    // Wednesday the 12th is the configured non-working day; the other two are worked.
    addNonWorkingDayBackgroundEvents(calendar, (day) => day.getDate() === 12);

    // One band, from the day itself to the day after — FullCalendar's exclusive end.
    expect(added).toEqual([
      { event: { start: '2024-06-12', end: '2024-06-13' }, sourceId: BACKGROUND_EVENT_SOURCE.id },
    ]);
  });

  it('adds nothing when every day of the range is worked', () => {
    const monday = new Date(2024, 5, 10);
    const thursday = new Date(2024, 5, 13);
    const { calendar, added } = fakeCalendar(monday, thursday);

    addNonWorkingDayBackgroundEvents(calendar, () => false);

    expect(added).toEqual([]);
  });

  it('survives a calendar that has not rendered a view yet', () => {
    const added:AddedEvent[] = [];
    const calendar = {
      view: undefined,
      addEvent: (event:{ start?:unknown; end?:unknown }, sourceId:string) => {
        added.push({ event, sourceId });
      },
      getEvents: () => [],
    } as unknown as Calendar;

    expect(() => addNonWorkingDayBackgroundEvents(calendar, () => true)).not.toThrow();
    expect(added).toEqual([]);
  });

  it('removes the background events and leaves the others in place', () => {
    const { calendar, removed } = fakeCalendar(new Date(2024, 5, 10), new Date(2024, 5, 11));

    removeBackgroundEvents(calendar);

    expect(removed).toEqual([BACKGROUND_EVENT_SOURCE.id]);
  });
});
