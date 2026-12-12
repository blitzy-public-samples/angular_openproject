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

import type { DayHeaderContentArg } from '@fullcalendar/core';
import dayGridPlugin from '@fullcalendar/daygrid';
import interactionPlugin from '@fullcalendar/interaction';

import { FULL_CALENDAR_LOCALES } from '../i18n/fullCalendarLocales';
import {
  BACKGROUND_EVENT_SOURCE,
  CALENDAR_HEADER_TOOLBAR,
  CALENDAR_PLUGINS,
  CALENDAR_VIEW_NAMES,
  DEFAULT_CALENDAR_VIEW,
  EVENT_TIME_FORMAT,
  MAX_DISPLAYED,
  NON_WORKING_DAY_CLASS,
  buildCalendarOptions,
  calendarViewOrUndefined,
  datesFromCalendarEvent,
  eventClassName,
  isDropRejectedOnNonWorkingDay,
  isNonWorkingDayDate,
  nonWorkingDayClassNames,
  utcDayKey,
  utcIsoWeekday,
} from './calendarOptions';

type CalendarOptionsInput = Parameters<typeof buildCalendarOptions>[0];

/** The fields FullCalendar reads off a locale pack; `LocaleInput` itself declares only `code`. */
interface LocalePack {
  code:string;
  week?:{ dow:number; doy:number };
}

interface ClassNameArg {
  date?:Date;
}

// 2024-01-01 is a Monday, 2024-01-06 a Saturday and 2024-01-07 a Sunday.
const MONDAY = '2024-01-01';
const TUESDAY = '2024-01-02';
const SATURDAY = '2024-01-06';
const SUNDAY = '2024-01-07';

const SATURDAY_AND_SUNDAY_OFF = [
  { day: 6, working: false },
  { day: 7, working: false },
];

function buildInput(overrides:Partial<CalendarOptionsInput> = {}):CalendarOptionsInput {
  return {
    locale: 'en',
    weekdays: [],
    nonWorkingDays: [],
    eventSources: [],
    handlers: {},
    ...overrides,
  };
}

describe('calendarOptions', () => {
  describe('constants', () => {
    it('keeps the values other modules and the feature specs rely on', () => {
      expect(NON_WORKING_DAY_CLASS).toBe('fc-non-working-day');
      expect(DEFAULT_CALENDAR_VIEW).toBe('dayGridMonth');
      expect(MAX_DISPLAYED).toBe(500);
      expect([...CALENDAR_VIEW_NAMES]).toEqual(['dayGridMonth', 'dayGridWeek']);
      expect(CALENDAR_HEADER_TOOLBAR).toEqual({
        left: 'prev,next today',
        center: 'title',
        right: 'dayGridMonth,dayGridWeek',
      });
      // Only the plugins the Angular calendar registers: no reachable view renders a time grid.
      expect(CALENDAR_PLUGINS).toEqual([dayGridPlugin, interactionPlugin]);
      expect(EVENT_TIME_FORMAT).toEqual({ hour: 'numeric', minute: '2-digit', meridiem: 'short' });
    });

    it('ports the background event source unchanged', () => {
      expect(BACKGROUND_EVENT_SOURCE).toEqual({
        id: 'background',
        color: 'red',
        background: 'red',
        textColor: 'white',
        display: 'background',
        editable: false,
        events: [],
      });
    });
  });

  describe('utcDayKey', () => {
    it('keys a date string and a Date by their UTC day', () => {
      expect(utcDayKey(SUNDAY)).toBe('2024-01-07');
      expect(utcDayKey(new Date('2024-01-07T23:30:00Z'))).toBe('2024-01-07');
      expect(utcDayKey(new Date('2024-01-07T00:00:00+02:00'))).toBe('2024-01-06');
    });

    it('formats a Date as a zero-padded UTC day', () => {
      expect(utcDayKey(new Date(Date.UTC(2024, 0, 5, 12)))).toBe('2024-01-05');
    });

    it('accepts an ISO string and returns the day it names', () => {
      expect(utcDayKey('2024-01-05')).toBe('2024-01-05');
      expect(utcDayKey('2024-01-05T12:00:00Z')).toBe('2024-01-05');
    });

    it('returns an empty key for a value that cannot be parsed', () => {
      expect(utcDayKey('not-a-date')).toBe('');
    });
  });

  describe('utcIsoWeekday', () => {
    it.each<[string|Date, number]>([
      [MONDAY, 1],
      [SATURDAY, 6],
      [SUNDAY, 7],
      [new Date('2024-01-07T00:00:00Z'), 7],
    ])('maps %s to ISO weekday %i', (date, expected) => {
      expect(utcIsoWeekday(date)).toBe(expected);
    });

    it('agrees with the day key of a date at UTC midnight', () => {
      const midnight = new Date('2024-01-05T00:00:00Z');

      expect(utcDayKey(midnight)).toBe('2024-01-05');
      expect(utcIsoWeekday(midnight)).toBe(5);
    });
  });

  describe('isNonWorkingDayDate', () => {
    it('is true for a weekday configured as non-working', () => {
      expect(isNonWorkingDayDate(SATURDAY, SATURDAY_AND_SUNDAY_OFF, [])).toBe(true);
    });

    it('is true for a date listed as a non-working day', () => {
      expect(isNonWorkingDayDate(TUESDAY, [{ day: 2, working: true }], [{ date: TUESDAY }])).toBe(true);
    });

    it('is false for a weekday configured as working', () => {
      expect(isNonWorkingDayDate(SATURDAY, [{ day: 6, working: true }], [])).toBe(false);
    });

    it('is false when neither the weekday nor the date is non-working', () => {
      expect(isNonWorkingDayDate(MONDAY, SATURDAY_AND_SUNDAY_OFF, [{ date: TUESDAY }])).toBe(false);
    });

    it('treats empty lists as nothing known', () => {
      expect(() => isNonWorkingDayDate(MONDAY, [], [])).not.toThrow();
      expect(isNonWorkingDayDate(MONDAY, [], [])).toBe(false);
    });
  });

  describe('nonWorkingDayClassNames', () => {
    const weekdays = [{ day: 6, working: false }];

    it('returns the non-working class for a non-working day', () => {
      const classNames = nonWorkingDayClassNames({ date: new Date(`${SATURDAY}T00:00:00Z`) }, weekdays, []);

      expect(classNames).toEqual([NON_WORKING_DAY_CLASS]);
      // FullCalendar appends this list to the cell's existing classes, so exactly one entry.
      expect(classNames).toHaveLength(1);
    });

    it('returns no class for a working day', () => {
      expect(nonWorkingDayClassNames({ date: new Date(`${MONDAY}T00:00:00Z`) }, weekdays, [])).toEqual([]);
    });

    it('returns no class when the argument carries no date', () => {
      expect(() => nonWorkingDayClassNames({ date: undefined }, weekdays, [])).not.toThrow();
      expect(nonWorkingDayClassNames({ date: undefined }, weekdays, [])).toEqual([]);
      expect(nonWorkingDayClassNames({}, weekdays, [])).toEqual([]);
    });
  });

  describe('eventClassName', () => {
    it('adds the type highlight pair when a type id is present', () => {
      expect(eventClassName(5)).toBe('fc-event-clickable __hl_background __hl_type_5');
      expect(eventClassName('7')).toBe('fc-event-clickable __hl_background __hl_type_7');
    });

    it('returns only the clickable class without a type id', () => {
      expect(eventClassName()).toBe('fc-event-clickable');
      expect(eventClassName(undefined)).toBe('fc-event-clickable');
      expect(eventClassName(null)).toBe('fc-event-clickable');
    });

    it('carries no colour, leaving the type colour to the theme', () => {
      const className = eventClassName(5);

      expect(className).not.toMatch(/#[0-9a-f]{3}/i);
      expect(className).not.toContain('rgb(');
    });
  });

  describe('datesFromCalendarEvent', () => {
    it('subtracts one day from the exclusive end', () => {
      expect(datesFromCalendarEvent({ startStr: '2024-01-01', endStr: '2024-01-04' })).toEqual({
        startDate: '2024-01-01',
        endDate: '2024-01-03',
      });
    });

    it('keeps the start date as the end when there is no end', () => {
      expect(datesFromCalendarEvent({ startStr: '2024-01-01', endStr: null })).toEqual({
        startDate: '2024-01-01',
        endDate: '2024-01-01',
      });
    });

    it('ignores a time or offset component', () => {
      expect(datesFromCalendarEvent({
        startStr: '2024-01-01T00:00:00+02:00',
        endStr: '2024-01-02T00:00:00+02:00',
      })).toEqual({ startDate: '2024-01-01', endDate: '2024-01-01' });
    });

    it('crosses a month and a leap-day boundary', () => {
      expect(datesFromCalendarEvent({ startStr: '2024-02-01', endStr: '2024-03-01' })).toEqual({
        startDate: '2024-02-01',
        endDate: '2024-02-29',
      });
    });

    it('crosses a month boundary whose last day is the 30th', () => {
      expect(datesFromCalendarEvent({ startStr: '2024-06-30', endStr: '2024-07-01' })).toEqual({
        startDate: '2024-06-30',
        endDate: '2024-06-30',
      });
    });

    it('crosses a year boundary', () => {
      expect(datesFromCalendarEvent({ startStr: '2024-12-31', endStr: '2025-01-01' })).toEqual({
        startDate: '2024-12-31',
        endDate: '2024-12-31',
      });
    });
  });

  describe('isDropRejectedOnNonWorkingDay', () => {
    const isWeekend = (date:Date|string) => utcIsoWeekday(date) >= 6;

    it('does not consult the predicate for a work package ignoring non-working days', () => {
      let called = 0;
      const isNonWorkingDay = () => {
        called += 1;
        return true;
      };

      expect(isDropRejectedOnNonWorkingDay({ start: SATURDAY, ignoreNonWorkingDays: true, isNonWorkingDay })).toBe(false);
      expect(isDropRejectedOnNonWorkingDay({
        start: SATURDAY,
        end: TUESDAY,
        ignoreNonWorkingDays: true,
        isNonWorkingDay,
      })).toBe(false);
      expect(called).toBe(0);
    });

    // 2024-01-08 is the Monday after the weekend the constants name and 2024-01-12 the Friday
    // before the next one, so the pair brackets a non-working weekend.
    it.each<[string, { start:string; end?:string }, boolean]>([
      ['a drop whose start is a non-working day', { start: SATURDAY }, true],
      ['a drop whose start is a working day', { start: '2024-01-08' }, false],
      ['a resize starting on a non-working day', { start: SATURDAY, end: '2024-01-08' }, true],
      ['a resize ending on a non-working day', { start: '2024-01-08', end: SUNDAY }, true],
      ['a resize whose ends are both working days', { start: '2024-01-08', end: '2024-01-12' }, false],
      ['a one-day resize on a non-working day', { start: SATURDAY, end: SATURDAY }, true],
    ])('decides %s by both of its ends', (_label, ends, expected) => {
      expect(isDropRejectedOnNonWorkingDay({ ...ends, isNonWorkingDay: isWeekend })).toBe(expected);
    });

    it('consults the predicate for the start alone when no end is given', () => {
      const consulted:string[] = [];
      const isNonWorkingDay = (date:Date|string) => {
        consulted.push(utcDayKey(date));
        return false;
      };

      expect(isDropRejectedOnNonWorkingDay({ start: '2024-01-08', isNonWorkingDay })).toBe(false);
      expect(consulted).toEqual(['2024-01-08']);
    });

    it('consults the predicate for both ends when an end is given', () => {
      const consulted:string[] = [];
      const isNonWorkingDay = (date:Date|string) => {
        consulted.push(utcDayKey(date));
        return false;
      };

      expect(isDropRejectedOnNonWorkingDay({ start: '2024-01-08', end: '2024-01-12', isNonWorkingDay })).toBe(false);
      expect(consulted).toEqual(['2024-01-08', '2024-01-12']);
    });
  });

  describe('calendarViewOrUndefined', () => {
    it('rejects a view this calendar does not register', () => {
      expect(calendarViewOrUndefined('resourceTimelineWorkWeek')).toBeUndefined();
      expect(calendarViewOrUndefined('timeGridWeek')).toBeUndefined();
      expect(calendarViewOrUndefined('')).toBeUndefined();
      expect(calendarViewOrUndefined(null)).toBeUndefined();
      expect(calendarViewOrUndefined()).toBeUndefined();
    });

    it('accepts the two registered views', () => {
      expect(calendarViewOrUndefined('dayGridMonth')).toBe('dayGridMonth');
      expect(calendarViewOrUndefined('dayGridWeek')).toBe('dayGridWeek');
    });
  });

  describe('buildCalendarOptions', () => {
    const handlers = {
      datesSet: vi.fn(),
      select: vi.fn(),
      eventDidMount: vi.fn(),
      eventDrop: vi.fn(),
      eventResize: vi.fn(),
      eventDragStart: vi.fn(),
      eventDragStop: vi.fn(),
      eventResizeStart: vi.fn(),
      eventResizeStop: vi.fn(),
      eventClick: vi.fn(),
    };
    const eventSources = [{ id: 'work_packages', events: [] }];

    // The packs arrive one module at a time from `@fullcalendar/core/locales`, so what FullCalendar
    // reads off them — the `code` the `locale` option selects and the `week` its lookup merges — is
    // asserted here rather than trusted to the import list alone.
    it('hands FullCalendar the per-locale packs, not the aggregate entry point', () => {
      const locales = buildCalendarOptions(buildInput()).locales as LocalePack[];

      expect(locales).toBe(FULL_CALENDAR_LOCALES);
      expect(Array.isArray(locales)).toBe(true);
      expect(locales.length).toBeGreaterThan(0);
      expect(locales.slice(0, 3).map((locale) => locale.code)).toEqual(['af', 'ar', 'az']);
      locales.slice(0, 3).forEach((locale) => {
        expect(locale.week?.dow).toEqual(expect.any(Number));
        expect(locale.week?.doy).toEqual(expect.any(Number));
      });
    });

    it('reproduces the options the Angular calendar builds', () => {
      const options = buildCalendarOptions(buildInput({
        initialDate: '2024-01-15',
        initialView: 'dayGridWeek',
        locale: 'de',
        firstDayOfWeek: 1,
        eventSources,
        handlers,
      }));

      expect(options.plugins).toBe(CALENDAR_PLUGINS);
      expect(options.plugins).toEqual([dayGridPlugin, interactionPlugin]);
      expect(options.locales).toBe(FULL_CALENDAR_LOCALES);
      expect(options.locale).toBe('de');
      expect(options.height).toBe('100%');
      expect(options.headerToolbar).toBe(CALENDAR_HEADER_TOOLBAR);
      expect(options.headerToolbar).toEqual({
        left: 'prev,next today',
        center: 'title',
        right: 'dayGridMonth,dayGridWeek',
      });
      expect(options.initialDate).toBe('2024-01-15');
      expect(options.initialView).toBe('dayGridWeek');
      expect(options.firstDay).toBe(1);
      expect(options.fixedWeekCount).toBe(false);
      expect(options.editable).toBe(true);
      expect(options.selectable).toBe(true);
      expect(options.eventResizableFromStart).toBe(true);
      expect(options.displayEventTime).toBe(true);
      expect(options.displayEventEnd).toBe(true);
      expect(options.eventTimeFormat).toBe(EVENT_TIME_FORMAT);
      expect(options.eventSources).toBe(eventSources);
    });

    it.each<[number, number]>([
      [0, 0],
      [6, 6],
    ])('passes a first day of week of %i through as firstDay %i', (firstDayOfWeek, expected) => {
      expect(buildCalendarOptions(buildInput({ firstDayOfWeek })).firstDay).toBe(expected);
    });

    // Rails answers a blank week start for an unset `Setting.start_of_week`, which the replaced
    // calendar rendered as the locale's own first day. Leaving the option off is what gets FullCalendar
    // to do the same; a value here would move every column off Sunday on a default `en` instance.
    it('omits the first day of week when the page supplied none', () => {
      // `context/locale.ts` reports `undefined` for such a page and the view hands that value on
      // unchanged, so both an absent and an explicit `undefined` input are covered here.
      expect('firstDay' in buildCalendarOptions(buildInput())).toBe(false);
      expect('firstDay' in buildCalendarOptions(buildInput({ firstDayOfWeek: undefined }))).toBe(false);
    });

    // 7 is Sunday in OpenProject's own start-of-week numbering and lies outside FullCalendar's
    // 0..6, where the same option would silently shift the week instead of failing.
    it.each<[string, number]>([
      ["OpenProject's Sunday, numbered 7", 7],
      ['one below the range', -1],
      ['a non-integer', 2.5],
      ['not a number at all', Number.NaN],
    ])('rejects a first day of week that is %s', (_label, firstDayOfWeek) => {
      expect(() => buildCalendarOptions(buildInput({ firstDayOfWeek }))).toThrow(RangeError);
    });

    it('names the accepted range and both week-start conventions when it rejects a value', () => {
      expect(() => buildCalendarOptions(buildInput({ firstDayOfWeek: 7 })))
        .toThrow(/0 \(Sunday\) to 6 \(Saturday\)[\s\S]*1 \(Monday\) to 7 \(Sunday\)/);
    });

    it('places every handler on the option object unchanged', () => {
      const options = buildCalendarOptions(buildInput({ handlers }));

      expect(options.datesSet).toBe(handlers.datesSet);
      expect(options.select).toBe(handlers.select);
      expect(options.eventDidMount).toBe(handlers.eventDidMount);
      expect(options.eventDrop).toBe(handlers.eventDrop);
      expect(options.eventResize).toBe(handlers.eventResize);
      expect(options.eventDragStart).toBe(handlers.eventDragStart);
      expect(options.eventDragStop).toBe(handlers.eventDragStop);
      expect(options.eventResizeStart).toBe(handlers.eventResizeStart);
      expect(options.eventResizeStop).toBe(handlers.eventResizeStop);
      expect(options.eventClick).toBe(handlers.eventClick);
    });

    it('omits the initial date and view when they are unknown', () => {
      const options = buildCalendarOptions(buildInput());

      expect('initialDate' in options).toBe(false);
      expect('initialView' in options).toBe(false);
    });

    it('omits the initial view when the URL names an unregistered one', () => {
      const options = buildCalendarOptions(buildInput({ initialDate: '2024-01-15', initialView: 'resourceTimelineWorkWeek' }));

      expect(options.initialDate).toBe('2024-01-15');
      expect('initialView' in options).toBe(false);
    });

    // The configured time zone and the configured date format have no source this front end can
    // reach: the configuration resource is not one of the addresses the tree calls, so a date format
    // is never available and the day header renderer stays off. Each option still reaches FullCalendar
    // only when a caller supplies it.
    it('omits the time zone and the day header content when no caller supplies them', () => {
      const options = buildCalendarOptions(buildInput());

      expect('timeZone' in options).toBe(false);
      expect('dayHeaderContent' in options).toBe(false);
    });

    it('carries the time zone and day header renderer it is given unchanged', () => {
      const dayHeader = (arg:DayHeaderContentArg) => `header:${arg.text}`;
      const options = buildCalendarOptions(buildInput({ timeZone: 'Europe/Berlin', dayHeaderContent: dayHeader }));
      const renderer = options.dayHeaderContent as (arg:DayHeaderContentArg) => string;

      expect(options.timeZone).toBe('Europe/Berlin');
      expect(options.dayHeaderContent).toBe(dayHeader);
      expect(renderer({ text: 'Mon 01/01' } as DayHeaderContentArg)).toBe('header:Mon 01/01');
    });

    it('marks day cells, headers and slots of non-working days', () => {
      const options = buildCalendarOptions(buildInput({
        weekdays: SATURDAY_AND_SUNDAY_OFF,
        nonWorkingDays: [{ date: TUESDAY }],
      }));
      const saturday:ClassNameArg = { date: new Date(`${SATURDAY}T00:00:00Z`) };
      const tuesday:ClassNameArg = { date: new Date(`${TUESDAY}T00:00:00Z`) };
      const monday:ClassNameArg = { date: new Date(`${MONDAY}T00:00:00Z`) };
      const classNames = [
        'dayCellClassNames',
        'dayHeaderClassNames',
        'slotLaneClassNames',
        'slotLabelClassNames',
      ] as const;

      for (const name of classNames) {
        const generator = options[name] as unknown as (arg:ClassNameArg) => string[];

        expect(typeof options[name]).toBe('function');
        expect(generator(saturday)).toEqual([NON_WORKING_DAY_CLASS]);
        expect(generator(tuesday)).toEqual([NON_WORKING_DAY_CLASS]);
        expect(generator(monday)).toEqual([]);
        expect(generator({})).toEqual([]);
      }
    });
  });

  describe('purity', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    // The module is imported into a page holding a CSRF token, and it reaches no endpoint of its
    // own, so building the options must neither call the network nor persist anything.
    it('calls no endpoint and writes nothing to storage', () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      // `setItem` on the prototype is the one write path every web storage instance shares, so
      // spying there covers both of them without either being named in this tree.
      const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');

      const options = buildCalendarOptions(buildInput({
        initialDate: MONDAY,
        initialView: 'dayGridMonth',
        weekdays: SATURDAY_AND_SUNDAY_OFF,
        nonWorkingDays: [{ date: TUESDAY }],
      }));

      expect(options.locale).toBe('en');
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(setItemSpy).not.toHaveBeenCalled();
    });
  });
});
