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
 * What is stubbed is the network. The endpoint builders in `../api/endpoints` are the whole of this
 * view's reach — the four collections it read before a change and the form and patch a gesture writes
 * through — and a request to any other address is recorded and fails the case that made it, so the
 * closure the React tree promises (AAP 0.10.2) is checked rather than asserted in a comment. Everything
 * else — the query client, the page context, the toast provider — is the injected real thing.
 *
 * The drag and the resize themselves are not driven from here: a pointer gesture the browser has to
 * translate into FullCalendar's own hit testing is not reproducible reliably in this runner, and a
 * synthesised one would prove nothing about the write path. The callbacks the calendar registers are
 * driven here instead, in `the gesture write path`; the write underneath them is held by
 * `frontend/src/react/planning/work-packages/useWorkPackageDateChange.spec.ts` (form before PATCH, the
 * golden payload, rollback) and the same sequence through the real page by the Rails end-to-end spec
 * under `modules/calendar/spec/features/`. What this file proves is the wiring that makes that path
 * reachable: the per-event `editable` and `durationEditable` flags reach FullCalendar, so a changeable
 * event is draggable and carries both resizer handles while a read-only one carries neither.
 *
 * No case asserts a sentence from a locale file, and no address is spelled out: the URLs are built with
 * the endpoint builders and the two page URLs the view is mounted on are stated as the page. A message
 * is compared with the string the stub answered with, never with a translation.
 */

import { Calendar } from '@fullcalendar/core';
import {
  act, cleanup, fireEvent, render, waitFor,
} from '@testing-library/react';
import { createElement } from 'react';
import type { Mock } from 'vitest';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  meetingsPath, nonWorkingDaysPath, weekDaysPath, workPackageFormPath, workPackagePath, workPackagesPath,
} from '../api/endpoints';
import { ToastProvider } from '../components/Toast';
import { PageContextProvider } from '../context/pageContext';
import type { PageContext } from '../context/pageContext';
import { defaultQueryProps, queryParamsFromProps, replaceDatesInterval } from '../query/useQueryProps';
import type { QueryProps } from '../query/useQueryProps';
import type { DocumentNavigationPort } from '../query/useUrlState';
import { QueryProvider, createQueryClient } from '../state/QueryProvider';
import type { QueryClient } from '../state/QueryProvider';
import { NON_WORKING_DAY_CLASS } from './calendarOptions';
import { FullCalendarView, pageTimeZone } from './FullCalendarView';
import type { FullCalendarViewProps } from './FullCalendarView';
import type { CalendarEventProps, MeetingLike, WorkPackageLike } from './useCalendarEvents';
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
 * week start it uses is the locale's own, Sunday for this file's `en` page, because a page that
 * configures no week start leaves FullCalendar on its locale pack. A fixture placed in this week is
 * therefore inside the visible range whatever day the suite runs on.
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
 * The props one mount is given beyond the page's own.
 *
 * A case that clicks an event it opens a document for injects its own recording port here, and a case that
 * right-clicks an event injects the handler the page would pass; every other case passes nothing and the
 * view runs on the port production uses.
 */
interface MountOverrides extends Partial<FullCalendarViewProps> {
  documentNavigation?:DocumentNavigationPort;
  onContextMenu?:(input:{ workPackage:WorkPackageLike; event:MouseEvent }) => void;
}

/**
 * Mounts the calendar area inside the three providers the element host of `op-react-calendar-view`
 * composes around it.
 *
 * The props the page hands the area are the defaults every case runs with — the project and the settings
 * the URL resolved — overridden by what a case is about, so a state the page reaches (a query it could not
 * read) is mounted as the page mounts it rather than by reaching into the view.
 */
function mountView(overrides?:MountOverrides):ReturnType<typeof render> {
  return render(createElement(QueryProvider, {
    client: queryClient,
    children: createElement(PageContextProvider, {
      value: PAGE_CONTEXT,
      children: createElement(ToastProvider, {
        children: createElement(FullCalendarView, {
          projectId: PROJECT_ID,
          queryProps: FIXTURE_QUERY_PROPS,
          ...overrides,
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
 * The addresses the builders produce for one window.
 *
 * This is the closure the case compares the requests against, so an address the view invents fails it.
 * The rows are the ones `useCalendarEvents` composes: the working week, the non-working days of the
 * window's years, and the work packages of the query restricted to the window — plus the meetings in it
 * for a host that asks to see them, which the calendar page does not.
 */
function expectedAddresses(window:{ from:string; to:string }, options?:{ meetings?:boolean }):string[] {
  const props = replaceDatesInterval(FIXTURE_QUERY_PROPS, window.from, window.to);
  const firstYear = window.from.slice(0, 4);
  const lastYear = window.to.slice(0, 4);
  const addresses = [
    weekDaysPath(),
    nonWorkingDaysPath({ from: `${firstYear}-01-01`, to: `${lastYear}-12-31` }),
    workPackagesPath(queryParamsFromProps(props), PROJECT_ID),
  ];

  if (options?.meetings === true) {
    addresses.push(meetingsPath({ datesInterval: [window.from, window.to], projectId: PROJECT_ID, pageSize: -1 }));
  }

  return addresses;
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

      // Reach is closed: the three addresses of the rendered window, and nothing else (AAP 0.10.2).
      await waitUntil(() => new Set(api.urls()).size >= 3, 'all three endpoint addresses');
      expect([...new Set(api.urls())].sort()).toEqual(expectedAddresses(visibleWindow(container)).sort());
    });

    it('reads no meeting and draws none, as the calendar page the view replaces', async () => {
      const api = stubApi();
      const { container } = mountView();

      await workPackageEvent(container);
      await waitUntil(() => shadedDays(container, 'fc-day-sat').length > 0, 'the shaded Saturdays');

      // The replaced page mounted the calendar without its `showMeetings` input, which defaulted to false, so
      // it neither asked the API for a meeting nor drew one (`wp-calendar.component.ts:130,187-189`). The
      // page passes nothing to this view either, which is what this mounting is.
      expect(api.urls().filter((url) => pathnameOf(url) === MEETINGS_REQUEST_PATH)).toEqual([]);
      expect(container.querySelectorAll('.op-wp-calendar--meeting-resource')).toHaveLength(0);
      expect(container.querySelectorAll('.fc-event').length).toBeGreaterThan(0);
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

      // The gestures themselves are driven in `the gesture write path` below, which calls the
      // `eventDrop` and `eventResize` callbacks the calendar was built with and asserts the
      // form-before-PATCH write, its rollback and its non-working-day guard. The write underneath them
      // is held by `frontend/src/react/planning/work-packages/useWorkPackageDateChange.spec.ts`, and the
      // same sequence through the real page by the Rails end-to-end spec under
      // `modules/calendar/spec/features/`.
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
      const { container } = mountView({ showMeetings: true });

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
      const { container } = mountView({ showMeetings: true });

      const workPackage = await workPackageEvent(container);
      expect(workPackage.textContent).toContain(HOSTILE_TEXT);

      const meeting = await meetingEvent(container);
      expect(meeting.textContent).toContain(HOSTILE_TEXT);
      expect(meeting.textContent).toContain(`${HOSTILE_TEXT}: ${HOSTILE_TEXT}`);

      // Nothing was inserted as markup: no element was created from the text, and no handler in it ran.
      expect(container.querySelectorAll('.fc-event img')).toHaveLength(0);
      expect(windowPwned()).toBeUndefined();
    });

    it('draws the query events of the window it opens on when the page hands over no settings', async () => {
      // The ordinary saved calendar: its URL carries no `query_props`, so the page has no settings to hand
      // over, and the calendar builds the default window the replaced service built for that same case.
      const api = stubApi();
      const { container } = mountView({ queryProps: undefined });

      const event = await workPackageEvent(container);

      await waitUntil(() => new Set(api.urls()).size >= 3, 'all three endpoint addresses');

      expect(event.textContent?.trim()).toBe(WORK_PACKAGE_SUBJECT);
      expect(container.querySelectorAll('.fc-event').length).toBeGreaterThan(0);

      const drawn = visibleWindow(container);
      const defaultProps = defaultQueryProps(drawn.from, drawn.to);
      const requests = api.urls();

      // The collection is read for the window the grid drew, carrying the default filters a request without
      // settings starts from: without those filters the calendar would list a different set of work packages,
      // and with no request at all it would draw the empty frame only a failed load may show.
      expect([...new Set(requests.filter((url) => pathnameOf(url) === WORK_PACKAGES_REQUEST_PATH))])
        .toEqual([workPackagesPath(queryParamsFromProps(defaultProps), PROJECT_ID)]);
      // No meeting is asked for: the page passes no `showMeetings`, and the page the calendar replaces drew
      // none either.
      expect(requests.filter((url) => pathnameOf(url) === MEETINGS_REQUEST_PATH)).toEqual([]);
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
      await waitUntil(() => new Set(api.urls()).size >= 3, 'all three endpoint addresses');

      await waitUntil(() => shadedDays(container, 'fc-day-sat').length > 0, 'the shaded Saturdays');
      expect(container.querySelectorAll('.fc-event')).toHaveLength(0);
      expect(container.querySelector('.blank')).toBeNull();
      expect(container.querySelector('[class*=blankslate]')).toBeNull();
      // No loading state outlives the answers the calendar has already been given.
      expect(container.querySelectorAll('.SkeletonBox')).toHaveLength(0);
    });

    it('reads no collection at all for a query the page could not load', async () => {
      const api = stubApi();
      // The page hands the area no settings when the query load failed, and tells it so: the settings that
      // decide which work packages and meetings belong on the grid are the ones that are missing.
      const { container } = mountView({ queryProps: undefined, loadFailed: true });

      await waitUntil(() => container.querySelectorAll('.fc-day').length > 0, 'the day cells');
      await waitUntil(() => shadedDays(container, 'fc-day-sat').length > 0, 'the shaded Saturdays');

      // Nothing is drawn, and nothing was asked for in the place of the query that failed: the default
      // window the calendar builds without settings is not requested at all (AAP 0.12.1, failed load).
      expect(container.querySelectorAll('.fc-event')).toHaveLength(0);
      expect(api.urls().filter((url) => pathnameOf(url) === WORK_PACKAGES_REQUEST_PATH)).toEqual([]);
      expect(api.urls().filter((url) => pathnameOf(url) === MEETINGS_REQUEST_PATH)).toEqual([]);

      // The frame is a calendar and not a blank page: the working week and the non-working days of the
      // window are still read, and the shading they produce is on the grid.
      expect(api.urls().filter((url) => pathnameOf(url) === WEEK_DAYS_REQUEST_PATH)).not.toEqual([]);
      expect(api.urls().filter((url) => pathnameOf(url) === NON_WORKING_DAYS_REQUEST_PATH)).not.toEqual([]);
      expect(shadedDays(container, 'fc-day-sun').length).toBeGreaterThan(0);
      expect(shadedDays(container, 'fc-day-mon')).toHaveLength(0);

      // The navigation stays: paging the empty calendar redraws the grid without reaching for a collection.
      await clickNext(container);

      expect(container.querySelectorAll('.fc-event')).toHaveLength(0);
      expect(api.urls().filter((url) => pathnameOf(url) === WORK_PACKAGES_REQUEST_PATH)).toEqual([]);
      expect(api.urls().filter((url) => pathnameOf(url) === MEETINGS_REQUEST_PATH)).toEqual([]);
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

  /*
   * The click navigation, held to the two mechanisms the replaced Angular calendar used: a work
   * package opens in the split view through a Turbo visit into the right-hand frame and carries its
   * semantic id, while a meeting and a work package page outside the calendar open as whole-document
   * loads. Turbo announces every visit it starts with `turbo:before-visit` and abandons the visit
   * when that event is cancelled, which is both how a visit is observed here and what keeps the
   * runner's page where the case put it.
   */
  describe('the event click navigation', () => {
    // The id the fixture work package is known by in the API, distinct from the numeric one so a
    // path carrying the wrong one cannot pass.
    const DISPLAY_ID = 'DEMO-42';
    const MEETING_ID = '5';

    const turboVisits:string[] = [];
    const cancelVisit = (event:Event):void => {
      turboVisits.push((event as CustomEvent<{ url:string }>).detail.url);
      event.preventDefault();
    };

    let appBasePathBefore:string;

    beforeEach(() => {
      turboVisits.length = 0;
      appBasePathBefore = window.appBasePath;
      window.appBasePath = '';
      document.addEventListener('turbo:before-visit', cancelVisit);
    });

    afterEach(() => {
      document.removeEventListener('turbo:before-visit', cancelVisit);
      window.appBasePath = appBasePathBefore;
    });

    /** The fixture work package carrying the semantic id a URL must show, or none when absent. */
    function workPackageWithDisplayId(displayId?:string):WorkPackageLike {
      return { ...workPackageFixture(), displayId };
    }

    /** A document-navigation port that records the addresses instead of loading them. */
    function recordingPort():{ port:DocumentNavigationPort; assigned:string[] } {
      const assigned:string[] = [];

      return {
        port: {
          assign: (location:string) => {
            assigned.push(location);
          },
        },
        assigned,
      };
    }

    it('opens a work package in the split view under its display id, not its numeric one', async () => {
      stubApi({ workPackages: collection([workPackageWithDisplayId(DISPLAY_ID)]) });
      const { port, assigned } = recordingPort();
      const { container } = mountView({ documentNavigation: port });

      fireEvent.click(await workPackageEvent(container));

      expect(turboVisits).toHaveLength(1);
      const details = new URL(turboVisits[0]);
      // The path the Angular calendar wrote: it resolved the id to `displayId ?? id` first.
      expect(details.pathname).toBe(`${CALENDAR_PATH}/details/${DISPLAY_ID}`);
      expect(details.pathname).not.toBe(`${CALENDAR_PATH}/details/${WORK_PACKAGE_ID}`);
      // The split view is the framed Turbo visit, so this click loads no document.
      expect(assigned).toEqual([]);
    });

    it('falls back to the numeric id when a work package carries no display id', async () => {
      stubApi({ workPackages: collection([workPackageWithDisplayId(undefined)]) });
      const { container } = mountView();

      fireEvent.click(await workPackageEvent(container));

      expect(turboVisits).toHaveLength(1);
      expect(new URL(turboVisits[0]).pathname).toBe(`${CALENDAR_PATH}/details/${WORK_PACKAGE_ID}`);
    });

    it('opens a meeting as a whole-document navigation, without a Turbo visit', async () => {
      stubApi({ meetings: collection([{ ...meetingFixture(), id: MEETING_ID }]) });
      const { port, assigned } = recordingPort();
      const { container } = mountView({ documentNavigation: port, showMeetings: true });

      fireEvent.click(await meetingEvent(container));

      expect(assigned).toEqual([`/meetings/${MEETING_ID}`]);
      // `window.location.href` in the Angular calendar, which starts no visit: Turbo announces a
      // visit with the event above, and none was announced.
      expect(turboVisits).toEqual([]);
    });

    it('opens a work package page as a whole-document navigation off the calendar page', async () => {
      // The dashboard and My Page widgets render this same area and hold no split view, so a work
      // package click there opens the work package's own page.
      window.history.replaceState({}, '', '/my/page');
      stubApi({ workPackages: collection([workPackageWithDisplayId(DISPLAY_ID)]) });
      const { port, assigned } = recordingPort();
      const { container } = mountView({ documentNavigation: port });

      fireEvent.click(await workPackageEvent(container));

      expect(assigned).toEqual([`/work_packages/${DISPLAY_ID}`]);
      expect(turboVisits).toEqual([]);
    });
  });

  /*
   * The two settings the calendar reads off the page itself rather than over the API: the week start
   * Rails writes into the initializer meta tag, and the user's own time zone from the `current_user`
   * meta tag.
   */
  describe('the page settings the calendar reads', () => {
    const INITIALIZER_META_SELECTOR = 'meta[name="openproject_initializer"]';
    const CURRENT_USER_META_SELECTOR = 'meta[name="current_user"]';

    // The zone the page names in these cases. Any IANA name will do: the case reads the option the view
    // passes on, never a rendered clock.
    const NAMED_ZONE = 'Europe/Berlin';

    beforeEach(() => {
      // Both tags are page-global, so one left behind would decide these cases for them.
      removePageSettings();
    });

    afterEach(() => {
      removePageSettings();
    });

    function removePageSettings():void {
      document.querySelectorAll(`${INITIALIZER_META_SELECTOR}, ${CURRENT_USER_META_SELECTOR}`)
        .forEach((meta) => meta.remove());
    }

    /** The initializer meta tag Rails writes, carrying the week settings it computed. */
    function appendInitializer(attributes:Record<string, string>):void {
      const meta = document.createElement('meta');
      meta.setAttribute('name', 'openproject_initializer');
      Object.entries(attributes).forEach(([name, value]) => meta.setAttribute(name, value));
      document.head.append(meta);
    }

    /** The `current_user` meta tag Rails writes, carrying the user's own zone among its attributes. */
    function appendCurrentUserTimeZone(zone:string):void {
      const meta = document.createElement('meta');
      meta.setAttribute('name', 'current_user');
      meta.setAttribute('data-time-zone', zone);
      document.head.append(meta);
    }

    /** The weekday a `YYYY-MM-DD` key falls on, 0 for Sunday. */
    function weekdayOf(dayKey:string):number {
      return new Date(`${dayKey}T00:00:00`).getDay();
    }

    // Rails answers a blank week start for an unset `Setting.start_of_week` to mean "use the language
    // default", so a default instance carries no weekday at all. The replaced calendar stayed on
    // FullCalendar's locale's own first day there — Sunday for `en` — and every column of the grid
    // moved when the view guessed Monday instead.
    it.each<[string, string|undefined, number]>([
      ['a blank week start', undefined, 0],
      ['a Monday week start', '1', 1],
      ['a Saturday week start', '6', 6],
    ])('starts the month grid on the day a page with %s renders', async (_label, attribute, weekday) => {
      if (attribute !== undefined) {
        appendInitializer({ 'data-firstdayofweek': attribute });
      }

      stubApi();
      const { container } = mountView();

      await waitUntil(() => container.querySelector('.fc-day[data-date]') !== null, 'the first day cell');
      const firstCell = requireElement(
        container.querySelector<HTMLElement>('.fc-day[data-date]'),
        'the first day cell',
      );

      expect(weekdayOf(firstCell.dataset.date ?? '')).toBe(weekday);
    });

    /*
     * The user's own time zone, which the page head carries so that no request has to fetch it.
     *
     * Read off the page's own reader rather than off a rendered clock: `@fullcalendar/core` formats a
     * named zone it carries no implementation for exactly as it formats `local`, so a grid rendered
     * under either would look the same and assert nothing.
     */
    it('reads the zone the page names, and names none when the page carries no zone', () => {
      expect(pageTimeZone()).toBeUndefined();

      appendCurrentUserTimeZone(NAMED_ZONE);

      // The attribute Rails writes into `meta[name="current_user"]`, which is the same IANA zone the
      // Angular calendar took from the configuration endpoint.
      expect(pageTimeZone()).toBe(NAMED_ZONE);
    });
  });

  /*
   * The channels the calendar reports on beside the calendar itself: the notice it raises when the query
   * matched more than the grid drew, and the console error that accompanies a failed load.
   *
   * The two are held to the replaced Angular calendar and to the failure state the record describes for
   * this view: the truncation went through the toaster's notice channel, which is the `-info` toast, and a
   * malformed or failed load surfaces as the failed-load state with one console error.
   */
  describe('the reporting channels', () => {
    // The key the truncation notice reads, as `useCalendarEvents` names it. The translator echoes keys, so
    // the assertion names the key rather than a shipped sentence.
    const TOO_MANY_RESULTS_KEY = 'js.calendar.too_many';

    // What the query matched, kept above the elements one page holds so the calendar reports a truncation.
    const TRUNCATED_TOTAL = 12;

    /** A collection that reports more matches than it holds, which `collection()` cannot express. */
    function truncatedCollection(elements:unknown[], total:number):unknown {
      return { count: elements.length, total, _embedded: { elements } };
    }

    it('raises the truncation message as a notice rather than as an error', async () => {
      stubApi({ workPackages: truncatedCollection([workPackageFixture()], TRUNCATED_TOTAL) });
      const { container } = mountView();

      await waitUntil(() => container.querySelector('.op-toast.-info') !== null, 'the truncation notice');

      const notice = requireElement(
        container.querySelector<HTMLElement>('.op-toast.-info'),
        'truncation notice',
      );

      expect(notice.textContent).toContain(TOO_MANY_RESULTS_KEY);
      // The message reports what was left out, from the same key with the same two values.
      expect(tMock).toHaveBeenCalledWith(
        TOO_MANY_RESULTS_KEY,
        expect.objectContaining({ count: TRUNCATED_TOTAL }),
      );
      // Nothing failed, so nothing may be announced as one.
      expect(container.querySelector('.op-toast.-error')).toBeNull();
    });

    /*
     * The three providers the element host composes around the calendar area, built as one tree so a case
     * can render the same view a second time: `mountView` renders once and hands back no builder.
     */
    function calendarTree() {
      return createElement(QueryProvider, {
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
      });
    }

    /** Lets the effects a render schedules, and any request they could start, reach the browser. */
    async function settle():Promise<void> {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    }

    it('accompanies a failed load with exactly one console error', async () => {
      // The report is what the case asserts, not something the runner's output needs.
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {
        // Intentionally empty: the report is counted below.
      });
      stubApi({ workPackagesStatus: 500, workPackages: { message: API_ERROR_MESSAGE } });
      const { container } = mountView();

      await waitUntil(() => container.querySelector('.op-toast.-error') !== null, 'the error toast');
      await waitUntil(() => consoleError.mock.calls.length > 0, 'the console error');

      // The failed-load state is one toast for the user and one diagnostic for the console.
      expect(container.querySelectorAll('.op-toast.-error')).toHaveLength(1);
      expect(consoleError).toHaveBeenCalledTimes(1);

      // Nothing secret reaches the log: the sentence is the view's own and only the failure follows it.
      const logged = consoleError.mock.calls.flat().map((value) => String(value)).join(' ');

      expect(logged).not.toContain(CSRF_TOKEN);
    });

    it('does not report the same failure again when the view renders once more', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {
        // Intentionally empty: the report is counted below.
      });
      stubApi({ workPackagesStatus: 500, workPackages: { message: API_ERROR_MESSAGE } });
      const view = mountView();
      const { container } = view;

      await waitUntil(() => container.querySelector('.op-toast.-error') !== null, 'the error toast');
      await waitUntil(() => consoleError.mock.calls.length > 0, 'the console error');

      // The same view, rendered again: the failure it holds is the one already reported.
      view.rerender(calendarTree());
      await settle();

      expect(consoleError).toHaveBeenCalledTimes(1);
      expect(container.querySelectorAll('.op-toast.-error')).toHaveLength(1);
    });
  });

  /*
   * The gesture write path: everything a drag and a resize do once FullCalendar has decided the user
   * moved an event.
   *
   * A pointer gesture is not reproducible in this runner, so each case calls the callback the calendar
   * was built with — the entry point the library's own hit testing reaches — and asserts what the
   * gesture then sends, request by request: the work package form first, the patch only if the form
   * accepted the change, and the event put back when the write fails. That is the calendar-level proof
   * of the plan's "drag/resize validates then PATCHes, rejection rolls back and toasts", one layer above
   * `work-packages/useWorkPackageDateChange.spec.ts`, which pins the write itself.
   */
  describe('the gesture write path', () => {
    // The keys of the messages a case expects. A case compares a key, never a shipped sentence.
    const INTERNAL_ERROR_KEY = 'js.error.internal';
    const NON_WORKING_DAY_KEY = 'js.team_planner.cannot_drag_to_non_working_day';

    // The version the fixture work package carries, and the length a drag keeps. Both are what
    // `dateChangesFor` reads off the document, so a case tells the drag branch from the resize one.
    const LOCK_VERSION = 3;
    const DURATION = 'P2D';

    // The messages the stubbed API answers with. They are fixtures, not translations.
    const VALIDATION_MESSAGE = 'Start date must not be after the due date';
    const CONFLICT_MESSAGE = 'The work package was changed by someone else in the meantime.';
    const TRANSPORT_FAILURE = 'the network is down';

    // The days the gestures are fabricated with, fixed so the body a case asserts cannot move with the
    // day the suite runs on. `RESIZED_END` is FullCalendar's exclusive end, which is why the due date
    // the write carries is the day before it. The Saturday is the configured non-working one.
    const RESIZED_START = '2024-06-11';
    const RESIZED_END = '2024-06-14';
    const RESIZED_DUE = '2024-06-13';
    const DRAGGED_START = '2024-06-17';
    const DRAGGED_END = '2024-06-19';
    const SATURDAY = '2024-06-08';
    const SATURDAY_END = '2024-06-10';

    // The two write addresses, from the builders that own them.
    const FORM_PATH = pathnameOf(workPackageFormPath(WORK_PACKAGE_ID));
    const PATCH_PATH = pathnameOf(workPackagePath(WORK_PACKAGE_ID));

    /** One request as the stub saw it: the address, the method and the parsed body. */
    interface RecordedWrite {
      url:string;
      method:string;
      body:unknown;
    }

    /** The answer one write address gives. A rejected promise fails the transport. */
    type WriteRoute = (request:RecordedWrite) => Response|Promise<Response>;

    /**
     * A `fetch` as this wrapper calls it: with whatever the client handed over, which is narrower at the
     * platform's own signature than the open value the stub is called with here.
     */
    type ReadTransport = (input:unknown, init?:RequestInit) => Promise<Response>;

    /** Every request that reached one of the two write addresses, in the order it was made. */
    let writes:RecordedWrite[] = [];

    /**
     * The form answer the write path reads: the document it projected and, for a change the API will not
     * accept, the field messages it reported. The projection carries the values the request asked for, as
     * the API's own projection does; the patch follows an accepted projection either way, and the document
     * the patch answers with is what says whether the change was applied.
     */
    function formAnswer(
      payload:Record<string, unknown>,
      options:{ validationErrors?:Record<string, unknown> } = {},
    ):Record<string, unknown> {
      const embedded:Record<string, unknown> = {
        schema: { _type: 'Schema', startDate: { writable: true } },
        payload,
      };

      if (options.validationErrors !== undefined) {
        embedded.validationErrors = options.validationErrors;
      }

      return { _type: 'Form', _embedded: embedded };
    }

    /**
     * The work package a form's projection or a patch answers with: the document the request asked for,
     * with the values it named applied. The write path compares the answer with the change it sent, so an
     * answer that dropped one of those values would be read as a change the API did not apply.
     */
    function appliedWorkPackage(body:unknown):Record<string, unknown> {
      const asked = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
      const applied:Record<string, unknown> = {
        _type: 'WorkPackage', id: WORK_PACKAGE_ID, subject: WORK_PACKAGE_SUBJECT, _links: {},
      };

      ['startDate', 'dueDate', 'duration', 'date'].forEach((name) => {
        if (asked[name] !== undefined) {
          applied[name] = asked[name];
        }
      });

      return applied;
    }

    /**
     * The fixture work package as these cases need it: with the version a write names and the duration a
     * drag keeps, neither of which the drawing cases below this block read.
     */
    function gestureWorkPackage():unknown {
      return { ...workPackageFixture(), duration: DURATION, lockVersion: LOCK_VERSION };
    }

    /**
     * Answers the four read addresses through the file's own stub, and adds the two write addresses —
     * the whole of this view's reach. Any other address still reaches the read stub's rejection, so the
     * closure check of AAP 0.10.2 stays in force for a case that writes.
     */
    function stubWriteApi(routes:{ form?:WriteRoute; patch?:WriteRoute } = {}):void {
      stubApi({ workPackages: collection([gestureWorkPackage()]) });
      const readFetch:unknown = globalThis.fetch;

      const fetchMock = vi.fn((input:unknown, init:RequestInit = {}) => {
        const url = urlOf(input);
        const path = pathnameOf(url);

        if (path !== FORM_PATH && path !== PATCH_PATH) {
          return (readFetch as ReadTransport)(input, init);
        }

        const request:RecordedWrite = {
          url,
          method: init.method ?? 'GET',
          body: typeof init.body === 'string' ? JSON.parse(init.body) as unknown : undefined,
        };

        writes.push(request);

        if (path === FORM_PATH) {
          return Promise.resolve(
            routes.form !== undefined
              ? routes.form(request)
              : jsonResponse(200, formAnswer(appliedWorkPackage(request.body))),
          );
        }

        return Promise.resolve(
          routes.patch !== undefined
            ? routes.patch(request)
            : jsonResponse(200, appliedWorkPackage(request.body)),
        );
      });

      vi.stubGlobal('fetch', fetchMock);
    }

    /*
     * A calendar keeps its instance to itself, so the one moment it hands the instance over is its own
     * render. The spy records it and runs the library's render unchanged; the reference is taken here,
     * before any case installs a spy, so that the spy cannot call itself.
     */
    // The reference is only ever applied with `call`, on the instance the spy was invoked on, so the
    // `this` the rule warns about is exactly what is preserved here.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const fullCalendarRender = Calendar.prototype.render;

    /** Every calendar the library built in one case, in the order it was built. */
    let instances:Calendar[] = [];

    beforeEach(() => {
      writes = [];
      instances = [];

      vi.spyOn(Calendar.prototype, 'render').mockImplementation(function capture(this:Calendar) {
        instances.push(this);
        fullCalendarRender.call(this);
      });
    });

    /** The live calendar, or a failure naming that nothing was built. */
    function currentCalendar():Calendar {
      const instance = instances[instances.length - 1];

      if (instance === undefined) {
        throw new Error('The calendar built no instance.');
      }

      return instance;
    }

    /**
     * The value one option was registered with.
     *
     * FullCalendar keeps the option object it was handed, so this returns the very callback the library
     * calls when the user moves an event, rather than a copy of it.
     */
    function optionOf<T>(calendar:Calendar, name:string):T|undefined {
      return (calendar as unknown as { getOption(option:string):T|undefined }).getOption(name);
    }

    /** The work package behind the event the calendar drew for the fixture. */
    function drawnWorkPackage(calendar:Calendar):WorkPackageLike {
      const event = calendar.getEvents().find((candidate) => (
        (candidate.extendedProps as CalendarEventProps).workPackage?.id === WORK_PACKAGE_ID
      ));
      const workPackage = (event?.extendedProps as CalendarEventProps|undefined)?.workPackage;

      if (workPackage === undefined) {
        throw new Error('The calendar drew no event for the fixture work package.');
      }

      return workPackage;
    }

    /** A drag or a resize as the calendar reports one: the event it moved, and what undoes it. */
    interface Gesture {
      event:{ extendedProps:{ workPackage:WorkPackageLike }; startStr:string; endStr:string };
      revert:Mock;
    }

    /**
     * A gesture on the fixture's event, covering the given days.
     *
     * `end` is FullCalendar's exclusive end, exactly as the library reports it: a resize that leaves the
     * event ending on the 13th arrives with `endStr` on the 14th.
     */
    function gestureFor(workPackage:WorkPackageLike, dates:{ start:string; end:string }):Gesture {
      return {
        event: { extendedProps: { workPackage }, startStr: dates.start, endStr: dates.end },
        revert: vi.fn(),
      };
    }

    /**
     * Runs one gesture through the callback the calendar was built with.
     *
     * `act` wraps the call because the handler reports through the toast provider, and the request
     * sequence it starts continues afterwards — the case that asserts on it waits for that.
     */
    async function runGesture(calendar:Calendar, name:'eventDrop'|'eventResize', gesture:Gesture):Promise<void> {
      const callback = optionOf<(arg:Gesture) => void>(calendar, name);

      if (callback === undefined) {
        throw new Error(`The calendar registered no ${name} callback.`);
      }

      await act(async () => {
        callback(gesture);
        await Promise.resolve();
      });
    }

    /** The message one toast channel holds, joined where more than one is standing. */
    function toastText(container:HTMLElement, type:'success'|'error'):string {
      return Array.from(container.querySelectorAll<HTMLElement>(`.op-toast.-${type}`))
        .map((toast) => toast.textContent ?? '')
        .join('\n');
    }

    /** Lets one round of a case's own asynchronous work reach the browser, without asserting. */
    async function settle():Promise<void> {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    }

    /** The addresses the write requests were made to, in the order they were made. */
    function writeAddresses():string[] {
      return writes.map((request) => pathnameOf(request.url));
    }

    /**
     * The view a case needs before it can drive a gesture: the event drawn, and the working week
     * answered. Both handlers judge the days a gesture names against that week, so a case must not hand
     * one over before it has arrived.
     */
    async function waitForGesture(container:HTMLElement):Promise<Calendar> {
      await workPackageEvent(container);
      await waitUntil(() => shadedDays(container, 'fc-day-sat').length > 0, 'the shaded Saturdays');

      return currentCalendar();
    }

    it('validates a resize through the form before patching it, and reports the success the view reports', async () => {
      stubWriteApi();
      const { container } = mountView();
      const calendar = await waitForGesture(container);
      const gesture = gestureFor(drawnWorkPackage(calendar), { start: RESIZED_START, end: RESIZED_END });

      await runGesture(calendar, 'eventResize', gesture);

      await waitUntil(() => writes.length === 2, 'the patch');

      // The order is the guarantee: the form projected the change, and only then was it patched.
      expect(writeAddresses()).toEqual([FORM_PATH, PATCH_PATH]);
      expect(writes[0].method).toBe('POST');
      expect(writes[1].method).toBe('PATCH');

      // The body the form validated, and the body the patch repeats: the version the event carried, no
      // relation, and the two days the resize produced, its exclusive end read back to the due date.
      const expectedBody = {
        lockVersion: LOCK_VERSION, _links: {}, startDate: RESIZED_START, dueDate: RESIZED_DUE,
      };

      expect(writes[0].body).toEqual(expectedBody);
      expect(writes[1].body).toEqual(expectedBody);
      // The API accepted the change, so the event stays where the user put it.
      expect(gesture.revert).not.toHaveBeenCalled();

      // The replaced calendar reported nothing for a write it accepted: the event stays where the user put
      // it and no toast is raised, on either channel.
      expect(container.querySelector('.op-toast')).toBeNull();
      expect(toastText(container, 'success')).toBe('');
      expect(toastText(container, 'error')).toBe('');
    });

    it('writes a drag as the length the work package has, moved to the day it was dropped on', async () => {
      stubWriteApi();
      const { container } = mountView();
      const calendar = await waitForGesture(container);
      const gesture = gestureFor(drawnWorkPackage(calendar), { start: DRAGGED_START, end: DRAGGED_END });

      await runGesture(calendar, 'eventDrop', gesture);

      await waitUntil(() => writes.length === 2, 'the patch');

      expect(writeAddresses()).toEqual([FORM_PATH, PATCH_PATH]);

      // `dateChangesFor`'s drag branch: the length the work package has, plus the start it was moved to.
      const expectedBody = {
        lockVersion: LOCK_VERSION, _links: {}, duration: DURATION, startDate: DRAGGED_START,
      };

      expect(writes[0].body).toEqual(expectedBody);
      expect(writes[1].body).toEqual(expectedBody);
      expect(gesture.revert).not.toHaveBeenCalled();

      // A write the API accepted is reported through the grid alone, as the replaced calendar did.
      expect(container.querySelector('.op-toast')).toBeNull();
    });

    it('sends no patch when the form refuses the change, puts the event back and reports the field message', async () => {
      stubWriteApi({
        form: (request) => jsonResponse(200, formAnswer(appliedWorkPackage(request.body), {
          validationErrors: { startDate: { message: VALIDATION_MESSAGE } },
        })),
      });
      const { container } = mountView();
      const calendar = await waitForGesture(container);
      const gesture = gestureFor(drawnWorkPackage(calendar), { start: RESIZED_START, end: RESIZED_END });

      await runGesture(calendar, 'eventResize', gesture);

      await waitUntil(() => toastText(container, 'error') !== '', 'the refusal toast');

      // A form answers 200 and refuses in its body, so the patch is what the refusal has to prevent.
      expect(writeAddresses()).toEqual([FORM_PATH]);
      expect(toastText(container, 'error')).toContain(VALIDATION_MESSAGE);
      // The gesture is put back, because the API did not accept where it moved the event.
      expect(gesture.revert).toHaveBeenCalledTimes(1);
    });

    /*
     * A failed write is reported by the write hook the calendar hands its dates to: the message the API
     * answered with, or the generic one when no answer arrived. What the view owns, and what these cases
     * assert, is the gesture — put back exactly once, with nothing written a second time.
     */
    const FAILURES:[string, WriteRoute, string][] = [
      ['a conflict', () => jsonResponse(409, { message: CONFLICT_MESSAGE }), CONFLICT_MESSAGE],
      ['a transport failure', () => Promise.reject(new Error(TRANSPORT_FAILURE)), INTERNAL_ERROR_KEY],
    ];

    it.each(FAILURES)('puts the event back and reports %s without writing again', async (_label, route, message) => {
      stubWriteApi({ patch: route });
      const { container } = mountView();
      const calendar = await waitForGesture(container);
      const gesture = gestureFor(drawnWorkPackage(calendar), { start: RESIZED_START, end: RESIZED_END });

      await runGesture(calendar, 'eventResize', gesture);

      await waitUntil(() => toastText(container, 'error') !== '', 'the error toast');

      expect(toastText(container, 'error')).toContain(message);
      expect(gesture.revert).toHaveBeenCalledTimes(1);
      // One form and one patch, and nothing after them: a failed write is never repeated.
      expect(writeAddresses()).toEqual([FORM_PATH, PATCH_PATH]);
      expect(writes).toHaveLength(2);
    });

    it('refuses a drop onto a day nobody works and sends nothing at all', async () => {
      stubWriteApi();
      const { container } = mountView();
      const calendar = await waitForGesture(container);
      const gesture = gestureFor(drawnWorkPackage(calendar), { start: SATURDAY, end: SATURDAY_END });

      await runGesture(calendar, 'eventDrop', gesture);

      await waitUntil(() => toastText(container, 'error') !== '', 'the non-working day message');

      // One report for one refused gesture, and it is the guard's own key.
      expect(container.querySelectorAll('.op-toast.-error')).toHaveLength(1);
      expect(tMock.mock.calls.filter(([key]) => key === NON_WORKING_DAY_KEY)).toHaveLength(1);
      expect(toastText(container, 'error')).toContain(NON_WORKING_DAY_KEY);
      // The event goes back to the day it was on.
      expect(gesture.revert).toHaveBeenCalledTimes(1);

      // The guard stands in front of the whole write path, not just the patch: nothing is asked of the
      // API at all, and no success is reported for a change that never travelled.
      await settle();
      expect(writes).toHaveLength(0);
      expect(container.querySelector('.op-toast.-success')).toBeNull();
    });
  });

  /*
   * The container resize, and the release of everything that watches it.
   *
   * The Angular calendar whose place this view takes watched the box it drew the grid in —
   * `OpCalendarService#resizeObserver` fed `resize$`, and `WpCalendarComponent` debounced that by
   * 50 ms into `updateSize()` — because FullCalendar re-measures on a window resize only. Opening the
   * split pane beside the calendar and the zen-mode toggle change the box, not the window, so the
   * cases below move the wrapper.
   *
   * The re-measure is read off the library's own `updateSize()` and the grid's box off the layout, so
   * a view that installed an observer and measured nothing would fail rather than pass.
   */
  describe('the container resize', () => {
    // The pause the replaced Angular calendar debounced the observer by, `debounceTime(50)` in
    // `WpCalendarComponent`. A case names it to pick the timer the view scheduled out of every timer the
    // page around it sets.
    const RESIZE_DEBOUNCE_MS = 50;

    // Two debounce intervals, so a case reads the count it starts from once the measurement the mount
    // itself causes has drained. It bounds a drain; no case asserts how long anything took.
    const SETTLE_MS = 120;

    // The frames a case gives the browser to deliver the resize, before it reports that none arrived.
    const FRAMES_PER_RESIZE = 30;

    /** The wrapper the view renders and observes. */
    function wrapperOf(container:HTMLElement):HTMLElement {
      return requireElement(
        container.querySelector<HTMLElement>('.op-wp-calendar'),
        'calendar wrapper',
      );
    }

    /** The box the grid occupies, as the browser laid it out. */
    function gridWidth(container:HTMLElement):number {
      return requireElement(container.querySelector<HTMLElement>('.fc'), 'calendar grid')
        .getBoundingClientRect().width;
    }

    /** The width the wrapper occupies, with no rounding to hide a box that did not move. */
    function wrapperWidth(container:HTMLElement):number {
      return wrapperOf(container).getBoundingClientRect().width;
    }

    /** Gives the wrapper the width the page's layout gives it once the split pane opens. */
    function narrowWrapper(container:HTMLElement, width:number):void {
      wrapperOf(container).style.width = `${width}px`;
    }

    /**
     * The width a case narrows the wrapper to: half the box the page left it, which is the change
     * opening the split pane beside the calendar makes to it.
     */
    function narrowWidthOf(container:HTMLElement):number {
      return Math.round(wrapperWidth(container) / 2);
    }

    /** Lets the browser lay the box out again and the pause the view debounces by run out. */
    async function settle():Promise<void> {
      await new Promise((resolve) => {
        window.setTimeout(resolve, SETTLE_MS);
      });
    }

    /** One animation frame, which is how often the browser can report a size change. */
    async function nextFrame():Promise<void> {
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => {
          resolve();
        });
      });
    }

    /**
     * The ids of the timers the view set with the debounce's own delay.
     *
     * `vi.spyOn` keeps one result per call, so the id a call returned is read back from the result at
     * the same index as the call. Picking by delay is what tells this timer from the ones the providers
     * around the view set.
     */
    function debounceTimerIds(timer:Mock):number[] {
      return timer.mock.calls
        .map((call, index) => ({ delay: call[1], id: timer.mock.results[index]?.value as number }))
        .filter(({ delay }) => delay === RESIZE_DEBOUNCE_MS)
        .map(({ id }) => id);
    }

    /**
     * The debounce the resize schedules, taken while it is still pending.
     *
     * The observer answers on the frame after the box changes, so the frame is awaited rather than the
     * pause measured: a case that slept first could find the timer already fired and its id gone. Timers
     * set before the resize are counted by the caller and left out, because the polling providers around
     * the view set timers of their own behind every wait.
     */
    async function pendingDebounce(timer:Mock, alreadyScheduled:number):Promise<number> {
      for (let frame = 0; frame < FRAMES_PER_RESIZE; frame += 1) {
        await nextFrame();

        const ids = debounceTimerIds(timer);

        if (ids.length > alreadyScheduled) {
          return ids[ids.length - 1];
        }
      }

      throw new Error('The view scheduled no debounce for the resize it was given.');
    }

    it('re-measures the grid when the wrapper it is drawn in changes size', async () => {
      const updateSize = vi.spyOn(Calendar.prototype, 'updateSize');
      stubApi();
      const { container } = mountView();

      await workPackageEvent(container);
      await settle();

      const wide = gridWidth(container);
      const narrow = narrowWidthOf(container);
      const measuredBefore = updateSize.mock.calls.length;

      expect(wide).toBeGreaterThan(narrow);

      narrowWrapper(container, narrow);

      expect(wrapperWidth(container)).toBeLessThanOrEqual(narrow);

      // The grid follows the box it is drawn in, and the library re-measured to make it do so: the
      // measurement is not the one the mount took, it is one the resize caused.
      await waitUntil(() => gridWidth(container) <= narrow, 'the grid at the narrower width');
      await waitUntil(
        () => updateSize.mock.calls.length > measuredBefore,
        'the re-measure the resize causes',
      );
    });

    it('releases the observer, its pending debounce and the instance when the view unmounts', async () => {
      const disconnect = vi.spyOn(ResizeObserver.prototype, 'disconnect');
      const updateSize = vi.spyOn(Calendar.prototype, 'updateSize');
      const cleared = vi.spyOn(window, 'clearTimeout');
      const scheduled = vi.spyOn(window, 'setTimeout');
      const destroy = vi.spyOn(Calendar.prototype, 'destroy');
      stubApi();
      const { container, unmount } = mountView();

      await workPackageEvent(container);
      const alreadyScheduled = debounceTimerIds(scheduled).length;
      narrowWrapper(container, narrowWidthOf(container));
      const pending = await pendingDebounce(scheduled, alreadyScheduled);
      const measured = updateSize.mock.calls.length;

      unmount();

      // The box is no longer watched: one observer was connected for this mount, and it is released.
      expect(disconnect).toHaveBeenCalledTimes(1);
      // The pause the resize scheduled is cancelled with the id it was given, not left to fire into a
      // view that is gone.
      expect(cleared).toHaveBeenCalledWith(pending);
      // The instance the calendar rendered is destroyed by the view, on top of the destroy the
      // library's own wrapper performs on unmount: two calls, on the same instance.
      expect(destroy).toHaveBeenCalledTimes(2);
      expect(destroy.mock.instances[0]).toBe(destroy.mock.instances[1]);
      // Nothing the calendar built outlives the mount (AAP 0.12.3).
      expect(container.querySelectorAll('[class*="fc-"]')).toHaveLength(0);

      // The pause would have run out by now: the measurement it was going to take never reached the
      // view, so nothing was re-measured after the mount.
      await settle();
      expect(updateSize.mock.calls.length).toBe(measured);
    });
  });

  /*
   * The seam the work package menu is opened through: a right-click on an event hands over the document
   * that event draws, and a right-click that lands elsewhere is left to the browser.
   *
   * The replaced Angular calendar suppressed the browser's own menu exactly when it had one of its own to
   * show, and allowed it everywhere else — that is the contract this prop carries. The document, not the
   * id, is what the caller receives: the menu names the work package it acts on and confirms a delete with
   * its subject.
   *
   * The collection endpoint answers `id` as the HAL payload's number — `{"id":2,"idType":"number",
   * "displayId":"DP-2"}` — while the event node carries it as DOM text, so both shapes are exercised: the
   * number is the shape production draws, and the text is the shape `WorkPackageLike` declares.
   */
  describe('the work package context menu', () => {
    type ContextMenuHandler = (input:{ workPackage:WorkPackageLike; event:MouseEvent }) => void;

    // The id the collection endpoint answers with, in the shape it answers with it. `WORK_PACKAGE_ID`, the
    // fixture's own id, is the same id as text.
    const DELIVERED_ID = Number(WORK_PACKAGE_ID);

    /** A context-menu event the case dispatches, so it can read what the handler did to the event. */
    function contextMenuEvent():MouseEvent {
      return new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: 120, clientY: 240,
      });
    }

    /**
     * The fixture work package as the collection endpoint serves it: with its id as a number.
     *
     * `WorkPackageLike` declares `id` as the string the calendar's route builders take, which is the shape
     * that hid this defect from a case comparing two strings; the document is therefore stated here in the
     * wire shape the API serves rather than in the shape that type promises.
     */
    function deliveredWorkPackage():unknown {
      return { ...workPackageFixture(), id: DELIVERED_ID };
    }

    it('raises the work package document of the right-clicked event once, and suppresses the browser menu', async () => {
      const handler = vi.fn<ContextMenuHandler>();
      stubApi({ workPackages: collection([deliveredWorkPackage()]) });
      const { container } = mountView({ onContextMenu: handler });

      const event = await workPackageEvent(container);
      // The node carries the id the payload holds as a number in its DOM text form.
      expect(event.dataset.workPackageId).toBe(String(DELIVERED_ID));

      const dispatched = contextMenuEvent();
      event.dispatchEvent(dispatched);

      expect(handler).toHaveBeenCalledTimes(1);

      const [input] = handler.mock.calls[0];

      expect(input.workPackage.id).toBe(DELIVERED_ID);
      expect(input.workPackage.subject).toBe(WORK_PACKAGE_SUBJECT);
      // The document reaches the menu whole: the semantic id it carries is what the split view's path
      // is written with, so a hand-over that narrowed it to the id alone would lose it.
      expect(input.workPackage.displayId).toBe(WORK_PACKAGE_ID);
      // The very event the browser raised, so the menu can be anchored where the pointer was.
      expect(input.event).toBe(dispatched);
      // The browser's own menu gives way only because one is raised in its place.
      expect(dispatched.defaultPrevented).toBe(true);
    });

    it('raises that document when the event carries its id as the text the node holds', async () => {
      const handler = vi.fn<ContextMenuHandler>();
      stubApi();
      const { container } = mountView({ onContextMenu: handler });

      const event = await workPackageEvent(container);

      expect(event.dataset.workPackageId).toBe(WORK_PACKAGE_ID);

      const dispatched = contextMenuEvent();
      event.dispatchEvent(dispatched);

      expect(handler).toHaveBeenCalledTimes(1);

      const [input] = handler.mock.calls[0];

      expect(input.workPackage.id).toBe(WORK_PACKAGE_ID);
      expect(dispatched.defaultPrevented).toBe(true);
    });

    it('leaves a right-click on the grid itself to the browser', async () => {
      const handler = vi.fn<ContextMenuHandler>();
      stubApi();
      const { container } = mountView({ onContextMenu: handler });

      await waitUntil(() => container.querySelector('.fc-day[data-date]') !== null, 'the day grid');

      const dispatched = contextMenuEvent();

      requireElement(container.querySelector<HTMLElement>('.fc-day[data-date]'), 'day cell')
        .dispatchEvent(dispatched);

      expect(handler).not.toHaveBeenCalled();
      expect(dispatched.defaultPrevented).toBe(false);
    });
  });
});
