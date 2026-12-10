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
 * The calendar area of the calendar page, held against the contract the Calendar feature specs
 * describe at the page level.
 *
 * Every case drives the real FullCalendar instance the view builds: the runner is a real Chromium, so
 * `.fc-day`, `.fc-daygrid-day-frame`, the resizer handles and the toolbar buttons are the library's own
 * DOM rather than a stand-in for it. That is what lets the selectors
 * `modules/calendar/spec/support/pages/calendar.rb` uses be asserted here, one layer below the feature
 * specs that drive them through a browser.
 *
 * What is stubbed is the network. The four endpoint builders in `../api/endpoints` are the whole of this
 * view's reach, and a request to any other address is recorded and fails the case that made it, so the
 * closure the React tree promises (AAP 0.10.2) is checked rather than asserted in a comment. Everything
 * else — the query client, the page context, the toast provider — is the injected real thing.
 *
 * The drag and the resize themselves are not driven from here. A pointer gesture the browser has to
 * translate into FullCalendar's own hit testing is not reproducible reliably in this runner, and a
 * synthesised one would prove nothing about the write path. That proof lives in
 * `frontend/src/react/planning/work-packages/useWorkPackageDateChange.spec.ts` (form before PATCH, the
 * golden payload, rollback) and in the Rails end-to-end spec under `modules/calendar/spec/features/`.
 * What this file proves is the wiring that makes that path reachable: the per-event `editable` and
 * `durationEditable` flags reach FullCalendar, so a changeable event is draggable and carries both
 * resizer handles while a read-only one carries neither.
 *
 * No case asserts a sentence from a locale file, and no address is spelled out: the URLs are built with
 * the endpoint builders and the two page URLs the view is mounted on are stated as the page. A message
 * is compared with the string the stub answered with, never with a translation.
 */

import {
  act, cleanup, fireEvent, render, waitFor,
} from '@testing-library/react';
import { createElement } from 'react';
import type { Mock } from 'vitest';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { userEvent } from 'vitest/browser';
import { meetingsPath, nonWorkingDaysPath, weekDaysPath, workPackagesPath } from '../api/endpoints';
import { ToastProvider } from '../components/Toast';
import { PageContextProvider } from '../context/pageContext';
import type { PageContext } from '../context/pageContext';
import { queryParamsFromProps, replaceDatesInterval } from '../query/useQueryProps';
import type { QueryProps } from '../query/useQueryProps';
import { QueryProvider, createQueryClient } from '../state/QueryProvider';
import type { QueryClient } from '../state/QueryProvider';
import { NON_WORKING_DAY_CLASS } from './calendarOptions';
import { FullCalendarView } from './FullCalendarView';
import type { MeetingLike, WorkPackageLike } from './useCalendarEvents';
import { formatCalendarDate } from './useCalendarNavigation';

// Every value below is synthetic. The token only has to be a string the page's meta tag can hold, and
// no fixture carries a real one.
const LOCALE = 'en';
const CSRF_TOKEN = 'test-csrf-token';
const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';
const HAL_ACCEPT = 'application/hal+json';

// The page the view is mounted on: the project the requests are scoped to, and the calendar the URL
// addresses. Neither is an API address; both describe the page the Rails view renders the element on.
const PROJECT_ID = 1;
const PROJECT_IDENTIFIER = 'demo';
const PROJECT_NAME = 'Demo project';
const CALENDAR_PATH = `/projects/${PROJECT_IDENTIFIER}/calendars/7`;

// The project the fixture meeting belongs to. It differs from the page's, which is what prefixes the
// meeting's title with that project's name.
const OTHER_PROJECT_ID = 8;

// The two views the calendar's toolbar offers.
const MONTH_VIEW = 'dayGridMonth';
const WEEK_VIEW = 'dayGridWeek';

const WORK_PACKAGE_ID = '42';
const WORK_PACKAGE_SUBJECT = 'Fix the login flow';
const MEETING_TITLE = 'Daily';

// A subject, a meeting title and a project name that would create an element and run a handler if any
// layer put them into the DOM as markup (AAP 0.11.4). The flag they would set is named once, so the
// payload and the assertion that it never ran cannot drift apart.
const PWNED_FLAG = '__pwned';
const HOSTILE_TEXT = `<img src=x onerror=window.${PWNED_FLAG}=true>`;

// The headline a failed request answers with. The toast has to carry this very string, because the
// views report what the API said and never compose a sentence of their own.
const API_ERROR_MESSAGE = 'The work packages could not be loaded.';

// The working week the calendar shades by, as `GET /api/v3/days/week` reports it: Monday to Friday are
// worked, Saturday and Sunday are not.
const WEEKDAYS = [
  { day: 1, working: true },
  { day: 2, working: true },
  { day: 3, working: true },
  { day: 4, working: true },
  { day: 5, working: true },
  { day: 6, working: false },
  { day: 7, working: false },
];

// No configured non-working day of its own: the shading then follows from the working week alone.
const NO_NON_WORKING_DAYS:unknown[] = [];

// The settings the page resolved from `query_props`: one filter, one column, one sort.
const FIXTURE_QUERY_PROPS:QueryProps = {
  c: ['id'],
  f: [{ n: 'status', o: '*', v: [] }],
  t: 'id:asc',
};

// A calendar that has to be built, laid out and filled from four answers, in a browser, on a host that
// runs many suites at once. Generous on purpose: it bounds a hang, it does not police a slow answer.
const WAIT_TIMEOUT_MS = 15_000;

// The translator every case runs against. It answers with the key, which is what the empty `I18n`
// instance of the global setup does, so nothing here depends on a shipped sentence.
const tMock = vi.fn((key:string) => key);

/** One response body, as the API serves it. */
function jsonResponse(status:number, body:unknown):Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': HAL_ACCEPT },
  });
}

/** A HAL collection document holding the given elements. */
function collection(elements:unknown[]):unknown {
  return { count: elements.length, total: elements.length, _embedded: { elements } };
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
 * The `YYYY-MM-DD` day a date falls on in the viewer's own time zone.
 *
 * The local fields are deliberate: it is the day FullCalendar draws and the day the API is asked
 * about, and `toISOString()` would name the day before for any evening east of Greenwich.
 */
function dayKeyOf(date:Date):string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

/**
 * The day after a `YYYY-MM-DD` key, which is how FullCalendar's exclusive window end is read back as
 * the last day the grid draws plus one.
 */
function dayAfterKey(key:string):string {
  const date = new Date(`${key}T00:00:00Z`);

  if (Number.isNaN(date.getTime())) {
    return key;
  }

  date.setUTCDate(date.getUTCDate() + 1);

  return date.toISOString().slice(0, 10);
}

/**
 * A date moved by whole days.
 *
 * `setDate` keeps the local wall-clock time across a daylight-saving change, so consecutive days stay
 * exactly one calendar day apart.
 */
function addDays(date:Date, days:number):Date {
  const moved = new Date(date.getTime());
  moved.setDate(moved.getDate() + days);

  return moved;
}

/**
 * The date of one ISO weekday in the week the page opens on.
 *
 * The month grid is week-aligned, so it always draws the whole week the current day falls in — the
 * week start it uses is Monday, which `context/locale.ts` reads as `firstDayOfWeek` 1. A fixture placed
 * in this week is therefore inside the visible range whatever day the suite runs on.
 */
function dateOfIsoWeekday(isoWeekday:number):Date {
  const today = new Date();
  const todayIso = today.getDay() === 0 ? 7 : today.getDay();

  return addDays(today, isoWeekday - todayIso);
}

/**
 * The address families the stub answers by, each produced by the builder that owns it.
 *
 * The query string is not taken here: a working week has none, and the other three are derived from
 * the window the rendered grid reports. What this does fix is the set of addresses the view may reach
 * at all, so an address no builder produces cannot be answered.
 */
const WEEK_DAYS_REQUEST_PATH = pathnameOf(weekDaysPath());
const NON_WORKING_DAYS_REQUEST_PATH = pathnameOf(nonWorkingDaysPath({ from: '2000-01-01', to: '2000-12-31' }));
const MEETINGS_REQUEST_PATH = pathnameOf(meetingsPath({ datesInterval: ['2000-01-01', '2000-01-02'] }));
const WORK_PACKAGES_REQUEST_PATH = pathnameOf(workPackagesPath(undefined, PROJECT_ID));

/**
 * A work package on the Monday and the Tuesday of the week the page opens on.
 *
 * `_links.type` decides the event's highlight classes and `_links.update` decides whether the event may
 * be dragged or resized, so both are part of the fixture rather than incidental detail.
 */
function workPackageFixture(options?:{
  update?:boolean;
  subject?:string;
  id?:string;
  parent?:boolean;
}):WorkPackageLike {
  const id = options?.id ?? WORK_PACKAGE_ID;
  const links:NonNullable<WorkPackageLike['_links']> = { type: { href: '/api/v3/types/1' } };

  if (options?.update !== false) {
    links.update = { href: `/api/v3/work_packages/${id}` };
  }

  // A parent is written the way a document says it: by naming a child. `isLeaf` is not a member the API
  // publishes, so the fixture must not carry one either.
  if (options?.parent === true) {
    links.children = [{ href: `/api/v3/work_packages/${id}0` }];
  }

  return {
    id,
    displayId: id,
    subject: options?.subject ?? WORK_PACKAGE_SUBJECT,
    startDate: dayKeyOf(dateOfIsoWeekday(1)),
    dueDate: dayKeyOf(dateOfIsoWeekday(2)),
    _links: links,
  };
}

/**
 * A meeting inside the visible week, belonging to another project — which is what makes the calendar
 * prefix its title with that project's name, so two meetings of the same name can be told apart.
 */
function meetingFixture(options?:{ title?:string; projectName?:string }):MeetingLike {
  const start = dateOfIsoWeekday(4);
  start.setHours(9, 0, 0, 0);
  const end = new Date(start.getTime());
  end.setHours(9, 15, 0, 0);

  return {
    id: '5',
    title: options?.title ?? MEETING_TITLE,
    startTime: start.toISOString(),
    endTime: end.toISOString(),
    project: { id: OTHER_PROJECT_ID, name: options?.projectName ?? PROJECT_NAME },
  };
}

/**
 * The page the view is mounted on, injected rather than written into the document.
 *
 * The element host reads the same description from the page's meta tags; injecting it keeps this spec
 * from depending on a layout it is not testing.
 */
const PAGE_CONTEXT:PageContext = {
  project: { id: String(PROJECT_ID), identifier: PROJECT_IDENTIFIER, name: PROJECT_NAME },
  currentUser: {
    id: '1', name: 'Dev', loggedIn: true, timeZone: 'UTC',
  },
  locale: { locale: LOCALE, firstDayOfWeek: 1, firstWeekOfYear: 1 },
  globalMode: false,
};

/**
 * The addresses the stub was asked for that no builder produces.
 *
 * The transport classifies a throw out of `fetch` into a typed error the case may not inspect, so a
 * stray request is recorded here as well and the surrounding `afterEach` fails the case that left one
 * behind. That record is the closure check of AAP 0.10.2.
 */
const unexpectedRequests:string[] = [];

interface ApiStub {
  /** Every request the view issued, in order, duplicates included. */
  urls():string[];
}

/**
 * Answers the four addresses the view may reach, and fails on anything else.
 *
 * The failure is the point: a request outside those addresses is a behaviour change this tree must not
 * make, so it is recorded and rejected rather than answered with a plausible-looking empty document.
 */
function stubApi(options?:{
  workPackages?:unknown;
  meetings?:unknown;
  workPackagesStatus?:number;
}):ApiStub {
  const workPackagesBody = options?.workPackages ?? collection([workPackageFixture()]);
  const meetingsBody = options?.meetings ?? collection([meetingFixture()]);
  const workPackagesStatus = options?.workPackagesStatus ?? 200;

  const fetchMock = vi.fn((input:unknown):Promise<Response> => {
    const url = urlOf(input);

    switch (pathnameOf(url)) {
      case WEEK_DAYS_REQUEST_PATH:
        return Promise.resolve(jsonResponse(200, collection(WEEKDAYS)));
      case NON_WORKING_DAYS_REQUEST_PATH:
        return Promise.resolve(jsonResponse(200, collection(NO_NON_WORKING_DAYS)));
      case MEETINGS_REQUEST_PATH:
        return Promise.resolve(jsonResponse(200, meetingsBody));
      case WORK_PACKAGES_REQUEST_PATH:
        return Promise.resolve(jsonResponse(workPackagesStatus, workPackagesBody));
      default:
        unexpectedRequests.push(url);
        return Promise.reject(new Error(`Unexpected request: ${url}`));
    }
  });

  vi.stubGlobal('fetch', fetchMock);

  return {
    urls: () => (fetchMock.mock.calls as unknown[][]).map(([input]) => urlOf(input)),
  };
}

/**
 * The client one mount owns.
 *
 * Injected rather than created by the provider so that every case starts from a cold cache and the
 * teardown can clear what its case left behind: a cache shared between cases would let one answer
 * another's request.
 */
let queryClient:QueryClient;

/**
 * Mounts the calendar area inside the three providers the element host of `op-react-calendar-view`
 * composes around it.
 */
function mountView():ReturnType<typeof render> {
  return render(createElement(QueryProvider, {
    client: queryClient,
    children: createElement(PageContextProvider, {
      value: PAGE_CONTEXT,
      children: createElement(ToastProvider, {
        children: createElement(FullCalendarView, {
          projectId: PROJECT_ID,
          queryProps: FIXTURE_QUERY_PROPS,
        }),
      }),
    }),
  }));
}

/**
 * The height the page's layout gives the wrapper.
 *
 * `wp-calendar.sass` sizes `.op-wp-calendar` inside the page's flex layout so FullCalendar has
 * something to measure. No stylesheet is loaded in this runner, and the calendar's `height: '100%'`
 * resolves against its parent's computed height — which a `min-height` alone does not set — so without
 * the rule below the grid's view harness measures zero, the rows collapse onto each other, and the
 * resizer handles measure zero with them. The rule pins the height the page supplies.
 */
function installLayoutStyle():HTMLStyleElement {
  const style = document.createElement('style');
  style.textContent = '.op-wp-calendar { height: 700px; }';
  document.head.append(style);

  return style;
}

/** An element the case requires to be there, or a failure naming what is missing. */
function requireElement<T extends Element>(element:T|null, description:string):T {
  if (element === null) {
    throw new Error(`The calendar rendered no ${description}.`);
  }

  return element;
}

/**
 * Waits until a condition holds, without asserting.
 *
 * A case keeps every `expect` it makes, so a failure names the value it saw; this only waits for the
 * DOM the calendar builds asynchronously, and reports the condition it was waiting for when it does not
 * arrive.
 */
async function waitUntil(condition:() => boolean, description:string):Promise<void> {
  await waitFor(() => {
    if (!condition()) {
      throw new Error(`Timed out waiting for ${description}.`);
    }
  }, { timeout: WAIT_TIMEOUT_MS });
}

/**
 * The distinct days the rendered grid draws, in order.
 *
 * FullCalendar marks both the column header and the body cell of a day with `fc-day[data-date]`, so a
 * week view answers fourteen cells for seven days. The day keys, deduplicated, are the window itself.
 */
function drawnDays(container:HTMLElement):string[] {
  const keys = Array.from(container.querySelectorAll<HTMLElement>('.fc-day[data-date]'))
    .map((cell) => cell.dataset.date ?? '')
    .filter((date) => date !== '');

  return [...new Set(keys)].sort();
}

/** The first event whose text or attributes satisfy the predicate. */
async function waitForEvent(
  container:HTMLElement,
  predicate:(event:HTMLElement) => boolean,
  description:string,
):Promise<HTMLElement> {
  let found:HTMLElement|null = null;

  await waitUntil(() => {
    found = Array.from(container.querySelectorAll<HTMLElement>('.fc-event')).find(predicate) ?? null;

    return found !== null;
  }, description);

  // The generic is stated because the assignment happens inside the closure above, where the
  // compiler's flow analysis does not see it.
  return requireElement<HTMLElement>(found, description);
}

/** The event the calendar tagged with the fixture work package's id. */
async function workPackageEvent(container:HTMLElement):Promise<HTMLElement> {
  return waitForEvent(
    container,
    (event) => event.dataset.workPackageId === WORK_PACKAGE_ID,
    'the work package event',
  );
}

/** The event the calendar drew for the fixture meeting. */
async function meetingEvent(container:HTMLElement):Promise<HTMLElement> {
  return waitForEvent(
    container,
    (event) => event.classList.contains('op-wp-calendar--meeting-resource'),
    'the meeting event',
  );
}

/** The day cells of one weekday that carry the non-working-day class. */
function shadedDays(container:HTMLElement, weekdayClass:string):HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(`.${weekdayClass}.${NON_WORKING_DAY_CLASS}`),
  );
}

/** The toolbar's title, which is what a case reads to tell that the calendar moved. */
function toolbarTitle(container:HTMLElement):string {
  return requireElement(container.querySelector<HTMLElement>('.fc-toolbar-title'), 'toolbar title')
    .textContent ?? '';
}

/** Pages the calendar to the next month, and waits for the grid to be the next month's. */
async function clickNext(container:HTMLElement):Promise<void> {
  const before = toolbarTitle(container);

  fireEvent.click(requireElement(container.querySelector<HTMLElement>('.fc-next-button'), 'next button'));

  await waitUntil(() => toolbarTitle(container) !== before, 'the next month');
}

/**
 * The window the rendered grid covers, as the API is asked about it: the first day the grid draws, and
 * the day after the last one, which is FullCalendar's exclusive end.
 */
function visibleWindow(container:HTMLElement):{ from:string; to:string } {
  const days = Array.from(container.querySelectorAll<HTMLElement>('.fc-day[data-date]'))
    .map((cell) => cell.dataset.date ?? '')
    .filter((date) => date !== '')
    .sort();

  if (days.length === 0) {
    throw new Error('The calendar rendered no day cells.');
  }

  return { from: days[0], to: dayAfterKey(days[days.length - 1]) };
}

/**
 * The addresses the four builders produce for one window.
 *
 * This is the closure the case compares the requests against, so an address the view invents fails it.
 * The rows are the ones `useCalendarEvents` composes: the working week, the non-working days of the
 * window's years, the work packages of the query restricted to the window, and the meetings in it.
 */
function expectedAddresses(window:{ from:string; to:string }):string[] {
  const props = replaceDatesInterval(FIXTURE_QUERY_PROPS, window.from, window.to);
  const firstYear = window.from.slice(0, 4);
  const lastYear = window.to.slice(0, 4);

  return [
    weekDaysPath(),
    nonWorkingDaysPath({ from: `${firstYear}-01-01`, to: `${lastYear}-12-31` }),
    workPackagesPath(queryParamsFromProps(props), PROJECT_ID),
    meetingsPath({ datesInterval: [window.from, window.to], projectId: PROJECT_ID, pageSize: -1 }),
  ];
}

/**
 * A `pushState` spy that still pushes.
 *
 * Replacing the implementation would leave the address untouched and make every assertion about it
 * vacuous, so the spy wraps the real one and the page's location changes exactly as it does in
 * production.
 */
function spyOnPushState():Mock {
  const pushState = window.history.pushState.bind(window.history);

  return vi.spyOn(window.history, 'pushState')
    .mockImplementation((data, unused, url) => {
      pushState(data, unused, url);
    });
}

/**
 * The flag the hostile text would set if any layer put it into the DOM as markup.
 *
 * Read through a dictionary type rather than by property name, so the identifier the payload names is
 * written once, in `HOSTILE_TEXT`, and no dangling-underscore lint disable is needed to read it back.
 */
function windowPwned():boolean|undefined {
  return (window as unknown as Record<string, unknown>)[PWNED_FLAG] as boolean|undefined;
}

/** Clears the flag a case would have set, so it cannot colour the next case's result. */
function clearPwned():void {
  delete (window as unknown as Record<string, unknown>)[PWNED_FLAG];
}

describe('FullCalendarView', () => {
  let csrfMeta:HTMLMetaElement;
  let layoutStyle:HTMLStyleElement;
  let hrefBefore:string;

  beforeEach(() => {
    // Every spec file shares one browser page, so a meta tag that outlived its case would sign the
    // next case's requests.
    document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());

    csrfMeta = document.createElement('meta');
    csrfMeta.name = 'csrf-token';
    csrfMeta.content = CSRF_TOKEN;
    document.head.append(csrfMeta);

    tMock.mockClear();
    vi.stubGlobal('I18n', { locale: LOCALE, t: tMock });

    layoutStyle = installLayoutStyle();

    // The page the element is rendered on, carrying the window the calendar is expected to open on.
    // Every case drives the real location, and all spec files share one browser page.
    hrefBefore = window.location.href;
    window.history.replaceState({}, '', `${CALENDAR_PATH}?cdate=${dayKeyOf(new Date())}&cview=${MONTH_VIEW}`);

    queryClient = createQueryClient();
    unexpectedRequests.length = 0;
  });

  afterEach(() => {
    cleanup();

    const stray = unexpectedRequests.join(', ');
    unexpectedRequests.length = 0;

    queryClient.clear();
    csrfMeta.remove();
    layoutStyle.remove();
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

  describe('the calendar frame', () => {
    it('renders the wrapper the feature specs select on, and the month grid inside it', async () => {
      const api = stubApi();
      const { container } = mountView();

      await waitUntil(() => container.querySelector('.fc') !== null, 'the calendar grid');

      const wrappers = container.querySelectorAll('.op-wp-calendar');
      expect(wrappers).toHaveLength(1);
      expect(wrappers[0].getAttribute('data-test-selector')).toBe('op-wp-calendar');
      expect(wrappers[0].getAttribute('data-indicator-name')).toBe('table');

      // The cell `Pages::Calendar#date_container` drags and resizes onto.
      const today = dayKeyOf(new Date());
      expect(container.querySelector(`.fc-day[data-date="${today}"] .fc-daygrid-day-frame`)).not.toBeNull();
      // The two buttons the specs page the calendar with.
      expect(container.querySelector('.fc-next-button')).not.toBeNull();
      expect(container.querySelector('.fc-prev-button')).not.toBeNull();

      // Reach is closed: the four addresses of the rendered window, and nothing else (AAP 0.10.2).
      await waitUntil(() => new Set(api.urls()).size >= 4, 'all four endpoint addresses');
      expect([...new Set(api.urls())].sort()).toEqual(expectedAddresses(visibleWindow(container)).sort());
    });

    it('shades the configured weekends and keeps them shaded on the next month', async () => {
      stubApi();
      const { container } = mountView();

      await waitUntil(() => shadedDays(container, 'fc-day-sat').length > 0, 'the shaded Saturdays');

      expect(shadedDays(container, 'fc-day-sun').length).toBeGreaterThan(0);
      // No weekday is shaded, which is what proves the shading follows the working week rather than
      // being painted onto every cell.
      expect(shadedDays(container, 'fc-day-mon')).toHaveLength(0);

      await clickNext(container);

      // `calendar_dates_spec.rb` asserts the same thing after paging: the shading is the calendar's,
      // not the month's.
      await waitUntil(
        () => shadedDays(container, 'fc-day-sat').length > 0,
        'the shaded Saturdays of the next month',
      );
      expect(shadedDays(container, 'fc-day-sun').length).toBeGreaterThan(0);
      expect(shadedDays(container, 'fc-day-mon')).toHaveLength(0);
    });
  });

  describe('the events', () => {
    it('draws a work package as one event, with the id and the type highlight it is read by', async () => {
      stubApi();
      const { container } = mountView();

      const event = await workPackageEvent(container);

      expect(event.textContent?.trim()).toBe(WORK_PACKAGE_SUBJECT);
      expect(event.classList.contains('fc-event-clickable')).toBe(true);
      // `Highlighting.backgroundClass('type', id)` — the pair the highlighting stylesheet turns into the
      // type's colour.
      expect(event.classList.contains('__hl_background')).toBe(true);
      expect(event.classList.contains('__hl_type_1')).toBe(true);
      // What the wrapper's context menu reads back off the node the user right-clicked.
      expect(event.dataset.workPackageId).toBe(WORK_PACKAGE_ID);
    });

    it('leaves a work package the user may not change neither draggable nor resizable', async () => {
      stubApi({ workPackages: collection([workPackageFixture({ update: false })]) });
      const { container } = mountView();

      const event = await workPackageEvent(container);

      // The two selectors `Pages::Calendar#expect_wp_not_resizable` and `#expect_wp_not_draggable` use.
      expect(event.matches('.fc-event:not(.fc-event-resizable)')).toBe(true);
      expect(event.matches('.fc-event:not(.fc-event-draggable)')).toBe(true);
      expect(event.querySelector('.fc-event-resizer-start')).toBeNull();
      expect(event.querySelector('.fc-event-resizer-end')).toBeNull();
    });

    it('makes a changeable work package draggable, with both resizer handles grabbable', async () => {
      stubApi();
      const { container } = mountView();

      const event = await workPackageEvent(container);

      expect(event.matches('.fc-event-draggable')).toBe(true);

      // The handles are shown only while the pointer is on the event, which is why
      // `Pages::Calendar#resize_date` moves the mouse onto the event before it takes hold of one.
      await userEvent.hover(event);

      const start = requireElement(
        event.querySelector<HTMLElement>('.fc-event-resizer-start'),
        'start resizer',
      );
      const end = requireElement(
        event.querySelector<HTMLElement>('.fc-event-resizer-end'),
        'end resizer',
      );

      // `Pages::Calendar#resize_date` refuses a handle whose rect is zero wide, and takes hold of this
      // one: the width is read from the layout rather than from the attribute the library sets.
      expect(start.getBoundingClientRect().width).toBeGreaterThan(0);
      expect(end.getBoundingClientRect().width).toBeGreaterThan(0);

      // The gesture itself is proved elsewhere, and not re-enacted here: the form-before-PATCH write,
      // its golden payload and its rollback are held by
      // `frontend/src/react/planning/work-packages/useWorkPackageDateChange.spec.ts`, and the same
      // sequence through the real page by the Rails end-to-end spec under `modules/calendar/spec/features/`.
    });

    it('offers the drag to a leaf work package in automatic scheduling, and withholds it from a parent', async () => {
      // Neither document carries a leaf flag: one names no child, the other names one, and neither
      // schedules its own dates. The leaf owns its dates, so it may be moved; the parent takes them from
      // its child, so it may not — the pair `OpWorkPackagesCalendarService#dateEditable` decided.
      stubApi({
        workPackages: collection([
          workPackageFixture({ id: '42', subject: 'Leaf in automatic scheduling' }),
          workPackageFixture({ id: '43', subject: 'Parent with a child', parent: true }),
        ]),
      });
      const { container } = mountView();

      const leaf = await waitForEvent(
        container,
        (event) => event.dataset.workPackageId === '42',
        'the leaf work package event',
      );
      const parent = await waitForEvent(
        container,
        (event) => event.dataset.workPackageId === '43',
        'the parent work package event',
      );

      expect(leaf.matches('.fc-event-draggable')).toBe(true);
      await userEvent.hover(leaf);
      expect(leaf.querySelector('.fc-event-resizer-end')).not.toBeNull();

      // The two selectors `Pages::Calendar#expect_wp_not_draggable` and `#expect_wp_not_resizable` use.
      expect(parent.matches('.fc-event:not(.fc-event-draggable)')).toBe(true);
      expect(parent.querySelector('.fc-event-resizer-end')).toBeNull();
    });

    it('draws a meeting as its own event, titled with the project it belongs to', async () => {
      stubApi();
      const { container } = mountView();

      const event = await meetingEvent(container);

      expect(event.classList.contains('fc-event-clickable')).toBe(true);
      expect(event.classList.contains('op-wp-calendar--meeting-resource')).toBe(true);
      // The title is prefixed with the project's name because the meeting is another project's; the
      // time the calendar draws beside it is the library's, so the prefix is asserted inside the text.
      expect(event.textContent).toContain(`${PROJECT_NAME}: ${MEETING_TITLE}`);
      // A meeting opens its own page, so it carries no work package id for the context menu to read.
      expect(event.dataset.workPackageId).toBeUndefined();
    });

    it('renders a hostile subject, meeting title and project name as text', async () => {
      stubApi({
        workPackages: collection([workPackageFixture({ subject: HOSTILE_TEXT })]),
        meetings: collection([meetingFixture({ title: HOSTILE_TEXT, projectName: HOSTILE_TEXT })]),
      });
      const { container } = mountView();

      const workPackage = await workPackageEvent(container);
      expect(workPackage.textContent).toContain(HOSTILE_TEXT);

      const meeting = await meetingEvent(container);
      expect(meeting.textContent).toContain(HOSTILE_TEXT);
      expect(meeting.textContent).toContain(`${HOSTILE_TEXT}: ${HOSTILE_TEXT}`);

      // Nothing was inserted as markup: no element was created from the text, and no handler in it ran.
      expect(container.querySelectorAll('.fc-event img')).toHaveLength(0);
      expect(windowPwned()).toBeUndefined();
    });
  });

  describe('the URL state', () => {
    it('mirrors the window the user navigates to into cdate and cview, as one history entry', async () => {
      stubApi();
      const pushed = spyOnPushState();
      const { container } = mountView();

      await workPackageEvent(container);

      // The URL already carried the window the calendar opened on, so mounting records no entry: which
      // is the guard that keeps a reload from growing the history by one entry per visit.
      expect(pushed).not.toHaveBeenCalled();
      const opened = new URLSearchParams(window.location.search);
      expect(opened.get('cdate')).toBe(formatCalendarDate(new Date()));
      expect(opened.get('cview')).toBe(MONTH_VIEW);

      fireEvent.click(requireElement(
        container.querySelector<HTMLElement>('.fc-dayGridWeek-button'),
        'week view button',
      ));

      await waitUntil(() => pushed.mock.calls.length > 0, 'the view change recorded in the URL');

      expect(pushed).toHaveBeenCalledTimes(1);

      const [state] = pushed.mock.calls[0];
      // A Turbo restoration entry, which is what makes browser-back reload the page and re-mount the
      // view on the window it recorded.
      expect((state as { turbo?:{ restorationIdentifier?:string } }).turbo?.restorationIdentifier)
        .toBeTruthy();

      // The spy wrapped the real `pushState`, so the address the page now carries is the one it wrote.
      const written = new URL(window.location.href);
      expect(written.pathname).toBe(CALENDAR_PATH);
      expect(written.searchParams.get('cdate')).toBe(formatCalendarDate(new Date()));
      expect(written.searchParams.get('cview')).toBe(WEEK_VIEW);
    });

    it('follows the window a popstate restored, re-reading cdate and cview from the address', async () => {
      stubApi();
      const { container } = mountView();

      // The month grid draws more than one week, which is what tells it apart from the restored one.
      await waitUntil(() => drawnDays(container).length > 7, 'the month grid');

      // A day two months out, so the restored window cannot be mistaken for the month already drawn.
      const restoredDate = formatCalendarDate(new Date(Date.now() + (60 * 24 * 60 * 60 * 1000)));

      // Browser-back lands on an entry the calendar pushed: the address changes and the navigation is
      // announced as `popstate`, which is where the view re-reads `cdate` and `cview` from. Dispatched
      // inside `act` because the re-read is a React state update, which nothing else would flush here.
      act(() => {
        window.history.replaceState({}, '', `${CALENDAR_PATH}?cdate=${restoredDate}&cview=${WEEK_VIEW}`);
        window.dispatchEvent(new PopStateEvent('popstate'));
      });

      // The restored view is applied to the live calendar, not only reported: the grid becomes the one
      // week that holds the restored day, which a month grid is not.
      await waitUntil(() => drawnDays(container).length === 7, 'the week grid of the restored window');

      // Exactly the one week that holds the restored day.
      expect(drawnDays(container)).toHaveLength(7);
      const shown = visibleWindow(container);
      expect(restoredDate >= shown.from).toBe(true);
      expect(restoredDate < shown.to).toBe(true);

      // `cview` names the restored view in the address the browser is on, and the window it landed on is
      // what the calendar recorded there.
      const restored = new URL(window.location.href);
      expect(restored.pathname).toBe(CALENDAR_PATH);
      expect(restored.searchParams.get('cview')).toBe(WEEK_VIEW);
      expect(restored.searchParams.get('cdate')).toBe(shown.from);
    });
  });

  describe('the failure states', () => {
    it('reports a failed load in a toast and keeps the grid usable', async () => {
      stubApi({ workPackagesStatus: 500, workPackages: { message: API_ERROR_MESSAGE } });
      const { container } = mountView();

      await waitUntil(() => container.querySelector('.op-toast.-error') !== null, 'the error toast');

      const toast = requireElement(container.querySelector<HTMLElement>('.op-toast.-error'), 'error toast');
      expect(toast.textContent).toContain(API_ERROR_MESSAGE);

      // The failure is reported, not rendered in place of the page: the grid, its navigation and its
      // shading are still there, so the toolbar and the calendar stay usable.
      expect(container.querySelector('.fc')).not.toBeNull();
      expect(container.querySelector('.fc-next-button')).not.toBeNull();
      await waitUntil(() => shadedDays(container, 'fc-day-sat').length > 0, 'the shaded Saturdays');
    });

    it('renders an empty query as a real empty grid rather than a blankslate', async () => {
      const api = stubApi({ workPackages: collection([]), meetings: collection([]) });
      const { container } = mountView();

      await waitUntil(() => container.querySelectorAll('.fc-day').length > 0, 'the day cells');
      await waitUntil(() => new Set(api.urls()).size >= 4, 'all four endpoint addresses');

      await waitUntil(() => shadedDays(container, 'fc-day-sat').length > 0, 'the shaded Saturdays');
      expect(container.querySelectorAll('.fc-event')).toHaveLength(0);
      expect(container.querySelector('.blank')).toBeNull();
      expect(container.querySelector('[class*="blankslate"]')).toBeNull();
      // No loading state outlives the answers the calendar has already been given.
      expect(container.querySelectorAll('.SkeletonBox')).toHaveLength(0);
    });
  });

  describe('the teardown', () => {
    it('removes every calendar node when the view unmounts', async () => {
      stubApi();
      const { container, unmount } = mountView();

      await workPackageEvent(container);

      unmount();

      expect(container.querySelectorAll('[class*="fc-"]')).toHaveLength(0);
      expect(document.querySelector('.fc-event')).toBeNull();
    });

    it('writes nothing to web storage or to a cookie', async () => {
      stubApi();
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      const cookieBefore = document.cookie;
      const { container } = mountView();

      await workPackageEvent(container);
      // Paging the calendar writes the URL, which is the one place this view records a navigation.
      await clickNext(container);

      expect(setItem).not.toHaveBeenCalled();
      expect(document.cookie).toBe(cookieBefore);
    });
  });
});
