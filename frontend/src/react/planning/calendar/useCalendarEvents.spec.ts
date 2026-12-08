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
import { QueryProvider } from '../state/QueryProvider';
import {
  MEETING_EVENT_CLASS,
  addNonWorkingDayBackgroundEvents,
  isMilestoneWorkPackage,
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
const PROJECT_PATH = '/api/v3/projects/7';

const WEEK_DAYS_PATH = '/api/v3/days/week';
const NON_WORKING_DAYS_PATH = '/api/v3/days/non_working';
const MEETINGS_PATH = '/api/v3/meetings';
const WORK_PACKAGES_PATH = `${PROJECT_PATH}/work_packages`;

// A local window, because the calendar reports its range as local dates: building
// it from local fields keeps the expected keys the same on every machine.
const WINDOW_START = new Date(2024, 5, 10);
const WINDOW_END = new Date(2024, 6, 1);
const WINDOW_START_KEY = '2024-06-10';
const WINDOW_END_KEY = '2024-07-01';

const TOO_MANY_TEXT = 'too-many-results';
const TOO_MANY_KEY = 'js.calendar.too_many';

/** The weeks the calendar shades: Saturday and Sunday, as the API reports them. */
const WEEKDAYS = [
  { day: 6, working: false },
  { day: 7, working: false },
];

/** One configured non-working day, a Wednesday, so it cannot be a weekend. */
const NON_WORKING_DAYS = [{ date: '2024-06-12' }];

function workPackage(overrides:Partial<WorkPackageLike> = {}):WorkPackageLike {
  return {
    id: '42',
    displayId: '42',
    subject: 'Fix the fence',
    startDate: '2024-06-10',
    dueDate: '2024-06-12',
    isLeaf: true,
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
}

/**
 * Answers the four endpoint families and fails on anything else.
 *
 * The failure is the point: a request outside those families is a behaviour change
 * this tree must not make, so an unexpected address breaks the case instead of
 * passing quietly.
 */
function stubApi(options?:{
  workPackages?:unknown;
  meetings?:unknown;
  workPackagesStatus?:number;
}):ApiStub {
  const workPackagesBody = options?.workPackages ?? collection([workPackage()]);
  const meetingsBody = options?.meetings ?? collection([meeting()]);
  const workPackagesStatus = options?.workPackagesStatus ?? 200;

  const fetchMock = vi.fn((input:unknown):Promise<Response> => {
    const url = urlOf(input);

    if (url === WEEK_DAYS_PATH) {
      return Promise.resolve(jsonResponse(200, collection(WEEKDAYS)));
    }

    if (url.startsWith(NON_WORKING_DAYS_PATH)) {
      return Promise.resolve(jsonResponse(200, collection(NON_WORKING_DAYS)));
    }

    if (url.startsWith(MEETINGS_PATH)) {
      return Promise.resolve(jsonResponse(200, meetingsBody));
    }

    if (url.startsWith(WORK_PACKAGES_PATH)) {
      return Promise.resolve(jsonResponse(workPackagesStatus, workPackagesBody));
    }

    throw new Error(`Unexpected request: ${url}`);
  });

  vi.stubGlobal('fetch', fetchMock);

  return {
    fetchMock,
    urls: () => fetchMock.mock.calls.map(([input]) => urlOf(input)),
  };
}

/** The provider every hook under test is mounted in, one client per mount. */
function Wrapper({ children }:{ children?:ReactNode }) {
  return createElement(QueryProvider, {}, children);
}

/** The `filters` parameter of one request, as the API raw payload it encodes. */
function filtersOf(url:string):unknown {
  return JSON.parse(new URL(url, window.location.origin).searchParams.get('filters') ?? '[]') as unknown;
}

function countOf(urls:string[], prefix:string):number {
  return urls.filter((url) => url.startsWith(prefix)).length;
}

describe('mapWorkPackageToEvent', () => {
  it('maps a work package to an all-day event ending the day after its due date', () => {
    const workPackageDocument = workPackage();

    const event = mapWorkPackageToEvent(workPackageDocument);

    expect(event).toMatchObject({
      title: 'Fix the fence',
      start: '2024-06-10',
      // FullCalendar reads the end as exclusive, so the event covers the 10th to the 12th.
      end: '2024-06-13',
      allDay: true,
      editable: true,
      durationEditable: true,
      className: 'fc-event-clickable __hl_background __hl_type_3',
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

  it('maps a work package that schedules itself as editable', () => {
    const scheduled = workPackage({
      isLeaf: false,
      scheduleManually: true,
      _links: { updateImmediately: { href: '/api/v3/work_packages/42' } },
    });

    expect(workPackageDateEditable(scheduled)).toBe(true);
    expect(mapWorkPackageToEvent(scheduled).editable).toBe(true);
  });

  it('maps a non-leaf work package without manual scheduling as not editable', () => {
    const container = workPackage({ isLeaf: false });

    expect(workPackageDateEditable(container)).toBe(false);
    expect(workPackageDurationEditable(container)).toBe(false);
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
  });

  afterEach(() => {
    csrfMeta.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('fetches the work packages and the meetings of the window, and the two day lists', async () => {
    const api = stubApi();

    const { result } = renderHook(() => useCalendarEvents({
      projectId: PROJECT_ID,
      queryProps: {
        c: ['id'],
        f: [
          { n: 'status', o: '*', v: [] },
          { n: 'datesInterval', o: '<>d', v: ['2020-01-01', '2020-12-31'] },
        ],
        pp: 20,
        pa: 3,
      },
      startDate: WINDOW_START,
      endDate: WINDOW_END,
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.events).toHaveLength(2));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const urls = api.urls();

    // Nothing outside the four endpoint families was reached.
    expect(urls.filter((url) => !url.startsWith(PROJECT_PATH)
      && !url.startsWith(WEEK_DAYS_PATH)
      && !url.startsWith(NON_WORKING_DAYS_PATH)
      && !url.startsWith(MEETINGS_PATH))).toEqual([]);

    const workPackageUrls = urls.filter((url) => url.startsWith(WORK_PACKAGES_PATH));
    expect(workPackageUrls).toHaveLength(1);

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

    const meetingUrls = urls.filter((url) => url.startsWith(MEETINGS_PATH));
    expect(meetingUrls).toHaveLength(1);
    expect(new URL(meetingUrls[0], window.location.origin).searchParams.get('pageSize')).toBe('-1');
    expect(filtersOf(meetingUrls[0])).toEqual([
      { datesInterval: { operator: '<>d', values: [WINDOW_START_KEY, WINDOW_END_KEY] } },
      { project: { operator: '=', values: [PROJECT_ID] } },
    ]);

    const dayUrls = urls.filter((url) => url.startsWith(NON_WORKING_DAYS_PATH));
    expect(dayUrls).toHaveLength(1);
    // The whole years of the window, which is what the Angular day service asked for.
    expect(filtersOf(dayUrls[0])).toEqual([
      { date: { operator: '<>d', values: ['2024-01-01', '2024-12-31'] } },
    ]);
    expect(countOf(urls, WEEK_DAYS_PATH)).toBe(1);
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
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.events).toHaveLength(3));

    expect(result.current.events.map((event) => event.title))
      .toEqual(['Fix the fence', 'Daily', 'Other project: Retro']);
    expect(result.current.events[0].className).toBe('fc-event-clickable __hl_background __hl_type_3');
    expect(result.current.events[1].className).toBe(MEETING_EVENT_CLASS);
    expect(result.current.workPackages).toHaveLength(1);
  });

  it('requests no event source before the calendar reports a window', async () => {
    const api = stubApi();

    const { result } = renderHook(() => useCalendarEvents({ projectId: PROJECT_ID }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // The weekdays describe the calendar itself and are read once; everything that
    // depends on the visible range waits for one.
    expect(api.urls()).toEqual([WEEK_DAYS_PATH]);
    expect(result.current.events).toEqual([]);
    expect(result.current.workPackages).toEqual([]);
    expect(result.current.nonWorkingDays).toEqual([]);
    expect(result.current.tooManyResultsText).toBeUndefined();
  });

  it('treats an invalid window date as no window', async () => {
    const api = stubApi();

    const { result } = renderHook(() => useCalendarEvents({
      projectId: PROJECT_ID,
      startDate: new Date('not a date'),
      endDate: WINDOW_END,
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(api.urls()).toEqual([WEEK_DAYS_PATH]);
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
    expect(result.current.events).toHaveLength(2);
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
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.events).toHaveLength(2));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(countOf(api.urls(), WORK_PACKAGES_PATH)).toBe(1);
    expect(countOf(api.urls(), MEETINGS_PATH)).toBe(1);
    expect(countOf(api.urls(), NON_WORKING_DAYS_PATH)).toBe(1);
    expect(countOf(api.urls(), WEEK_DAYS_PATH)).toBe(1);

    act(() => {
      result.current.refetch();
    });

    await waitFor(() => expect(countOf(api.urls(), WORK_PACKAGES_PATH)).toBe(2));
    await waitFor(() => expect(countOf(api.urls(), MEETINGS_PATH)).toBe(2));
    // The day lists describe the calendar, not the events, so a reload of the events
    // leaves them alone.
    expect(countOf(api.urls(), NON_WORKING_DAYS_PATH)).toBe(1);
    expect(countOf(api.urls(), WEEK_DAYS_PATH)).toBe(1);
  });

  it('surfaces a failed collection as an error without losing the other source', async () => {
    stubApi({ workPackagesStatus: 500 });

    const { result } = renderHook(() => useCalendarEvents({
      projectId: PROJECT_ID,
      startDate: WINDOW_START,
      endDate: WINDOW_END,
    }), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.error).toBeDefined());

    expect(result.current.error).toBeInstanceOf(Error);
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

    await waitFor(() => expect(result.current.events).toHaveLength(2));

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
        { source: { id: 'background' }, remove: () => removed.push('background') },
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
      { event: { start: '2024-06-15', end: '2024-06-16' }, sourceId: 'background' },
      { event: { start: '2024-06-16', end: '2024-06-17' }, sourceId: 'background' },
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

    expect(removed).toEqual(['background']);
  });
});
