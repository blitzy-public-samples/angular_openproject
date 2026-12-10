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

import type { CalendarOptions } from '@fullcalendar/core';
import interactionPlugin from '@fullcalendar/interaction';
import resourceTimelinePlugin from '@fullcalendar/resource-timeline';

import { NON_WORKING_DAY_CLASS } from '../calendar/calendarOptions';
import { FULL_CALENDAR_LOCALES } from '../i18n/fullCalendarLocales';
import * as plannerOptionsModule from './plannerOptions';
import {
  DEFAULT_PLANNER_VIEW,
  PLANNER_LICENSE_KEY,
  PLANNER_VIEW_KEYS,
  createPlannerCalendarOptions,
  createPlannerViewOptions,
  plannerViewLabel,
  toFullCalendarHiddenDays,
  type PlannerOptionsInput,
  type PlannerTranslator,
  type PlannerViewDefinition,
  type TeamPlannerViewKey,
} from './plannerOptions';

interface RecordedTranslator {
  t:PlannerTranslator;
  keys:string[];
}

function recordingTranslator():RecordedTranslator {
  const keys:string[] = [];
  const t:PlannerTranslator = (key) => {
    keys.push(key);
    return `translated:${key}`;
  };

  return { t, keys };
}

interface ExpectedView {
  key:TeamPlannerViewKey;
  labelKey:string;
  duration:{ weeks:number };
  dateIncrement?:{ weeks:number };
  slotLabelFormat:{ weekday:'long'|'short'; day:'2-digit' }[];
}

const EXPECTED_VIEWS:ExpectedView[] = [
  {
    key: 'resourceTimelineWorkWeek',
    labelKey: 'js.team_planner.work_week',
    duration: { weeks: 1 },
    slotLabelFormat: [{ weekday: 'long', day: '2-digit' }],
  },
  {
    key: 'resourceTimelineWeek',
    labelKey: 'js.team_planner.one_week',
    duration: { weeks: 1 },
    slotLabelFormat: [{ weekday: 'long', day: '2-digit' }],
  },
  {
    key: 'resourceTimelineTwoWeeks',
    labelKey: 'js.team_planner.two_weeks',
    duration: { weeks: 2 },
    dateIncrement: { weeks: 1 },
    slotLabelFormat: [{ weekday: 'short', day: '2-digit' }],
  },
  {
    key: 'resourceTimelineFourWeeks',
    labelKey: 'js.team_planner.four_weeks',
    duration: { weeks: 4 },
    dateIncrement: { weeks: 2 },
    slotLabelFormat: [{ weekday: 'short', day: '2-digit' }],
  },
  {
    key: 'resourceTimelineEightWeeks',
    labelKey: 'js.team_planner.eight_weeks',
    duration: { weeks: 8 },
    dateIncrement: { weeks: 4 },
    slotLabelFormat: [{ weekday: 'short', day: '2-digit' }],
  },
];

const SATURDAY_AND_SUNDAY_OFF = [6, 7];

// 2024-01-15 is a Monday, 2024-01-16 a Tuesday and 2024-01-20 a Saturday.
const MONDAY = '2024-01-15';
const TUESDAY = '2024-01-16';
const SATURDAY = '2024-01-20';

/** The key the assignee column's header label is read through. */
const ASSIGNEE_LABEL_KEY = 'js.label_assignee';

const CLASS_NAME_HOOKS = [
  'dayCellClassNames',
  'dayHeaderClassNames',
  'slotLaneClassNames',
  'slotLabelClassNames',
] as const;

type ClassNameHookName = (typeof CLASS_NAME_HOOKS)[number];

interface ClassNameArg {
  date?:Date;
}

function buildInput(overrides:Partial<PlannerOptionsInput> = {}):PlannerOptionsInput {
  return {
    views: createPlannerViewOptions(recordingTranslator().t, toFullCalendarHiddenDays(SATURDAY_AND_SUNDAY_OFF)),
    locale: 'en',
    locales: FULL_CALENDAR_LOCALES,
    nonWorkingDays: SATURDAY_AND_SUNDAY_OFF,
    ...overrides,
  };
}

function viewsOf(options:CalendarOptions):NonNullable<CalendarOptions['views']> {
  const views = options.views;

  if (!views) {
    throw new Error('createPlannerCalendarOptions returned no views');
  }

  return views;
}

/**
 * One of the four class-name generators, which the library types as a generator or a fixed set of
 * class names. This spec only builds, so every one of them is the generator here.
 */
function classNamesOf(options:CalendarOptions, name:ClassNameHookName):(arg:ClassNameArg) => string[] {
  const generator = options[name];

  if (typeof generator !== 'function') {
    throw new Error(`${name} is not a class-name generator`);
  }

  return generator as unknown as (arg:ClassNameArg) => string[];
}

/** The wrapper the assignee column's header content carries. */
function headerOf(columns:PlannerViewDefinition['resourceAreaColumns']):HTMLElement {
  const [wrapper] = columns[0].headerContent.domNodes;

  if (!(wrapper instanceof HTMLElement)) {
    throw new Error('the assignee column header is not an element');
  }

  return wrapper;
}

describe('plannerOptions', () => {
  describe('constants', () => {
    it('lists the five views in the order the view-select menu shows them', () => {
      expect(PLANNER_VIEW_KEYS).toEqual([
        'resourceTimelineWorkWeek',
        'resourceTimelineWeek',
        'resourceTimelineTwoWeeks',
        'resourceTimelineFourWeeks',
        'resourceTimelineEightWeeks',
      ]);
    });

    it('carries the licence the resource-timeline plugin requires', () => {
      expect(PLANNER_LICENSE_KEY).toBe('GPL-My-Project-Is-Open-Source');
      expect(DEFAULT_PLANNER_VIEW).toBe('resourceTimelineWorkWeek');
    });
  });

  describe('toFullCalendarHiddenDays', () => {
    it('maps the one-based weekday API onto the zero-based calendar week', () => {
      expect(toFullCalendarHiddenDays([6, 7])).toEqual([6, 0]);
      expect(toFullCalendarHiddenDays([1, 2, 3, 4, 5])).toEqual([1, 2, 3, 4, 5]);
    });

    it('keeps the reported order and drops a repeated day', () => {
      expect(toFullCalendarHiddenDays([7, 6])).toEqual([0, 6]);
      expect(toFullCalendarHiddenDays([7, 7, 6, 6])).toEqual([0, 6]);
    });

    it('maps a mixed week onto the zero-based days, a repeat collapsing in place', () => {
      expect(toFullCalendarHiddenDays([1, 7, 6, 7])).toEqual([1, 0, 6]);
    });

    it('leaves the weekdays it was given untouched', () => {
      const reported = [6, 7];

      toFullCalendarHiddenDays(reported);

      expect(reported).toEqual([6, 7]);
    });

    it('returns nothing for no non-working weekday', () => {
      expect(toFullCalendarHiddenDays([])).toEqual([]);
    });
  });

  describe('plannerViewLabel', () => {
    it.each(EXPECTED_VIEWS)('translates the $key label key', ({ key, labelKey }) => {
      const { t, keys } = recordingTranslator();

      expect(plannerViewLabel(t, key)).toBe(`translated:${labelKey}`);
      expect(keys).toEqual([labelKey]);
    });

    it('labels a view exactly as its view definition labels it', () => {
      const { t } = recordingTranslator();
      const views = createPlannerViewOptions(t);

      PLANNER_VIEW_KEYS.forEach((key) => {
        expect(plannerViewLabel(t, key)).toBe(views[key].buttonText);
      });
    });
  });

  describe('createPlannerViewOptions', () => {
    it.each(EXPECTED_VIEWS)('defines $key as a one-day resource timeline', (expected) => {
      const { t, keys } = recordingTranslator();
      const view = createPlannerViewOptions(t)[expected.key];

      expect(view.key).toBe(expected.key);
      expect(view.type).toBe('resourceTimeline');
      expect(view.slotDuration).toEqual({ days: 1 });
      expect(view.duration).toEqual(expected.duration);
      expect(view.dateIncrement).toEqual(expected.dateIncrement);
      expect(view.slotLabelFormat).toEqual(expected.slotLabelFormat);
      expect(view.buttonText).toBe(`translated:${expected.labelKey}`);
      expect(keys).toContain(expected.labelKey);
    });

    it('asks for the assignee label once, then the five view labels in the view order, and for no other key', () => {
      const t = vi.fn((key:string) => key);

      createPlannerViewOptions(t);

      expect(t.mock.calls.map(([key]) => key)).toEqual([
        ASSIGNEE_LABEL_KEY,
        'js.team_planner.work_week',
        'js.team_planner.one_week',
        'js.team_planner.two_weeks',
        'js.team_planner.four_weeks',
        'js.team_planner.eight_weeks',
      ]);
      // No key outside the documented set is read: the assignee column header is a `js.` key of
      // its own, and every other key is one of the five `js.team_planner.*` view labels.
      t.mock.calls.forEach(([key]) => {
        expect(key === ASSIGNEE_LABEL_KEY || key.startsWith('js.team_planner.')).toBe(true);
      });
    });

    it('advances only the multi-week views by less than their span', () => {
      const views = createPlannerViewOptions(recordingTranslator().t);

      expect(views.resourceTimelineWorkWeek).not.toHaveProperty('dateIncrement');
      expect(views.resourceTimelineWeek).not.toHaveProperty('dateIncrement');
    });

    it('hides the given days on the work-week view alone', () => {
      const views = createPlannerViewOptions(recordingTranslator().t, [6, 0]);

      expect(views.resourceTimelineWorkWeek.hiddenDays).toEqual([6, 0]);
      expect(views.resourceTimelineWeek).not.toHaveProperty('hiddenDays');
      expect(views.resourceTimelineTwoWeeks).not.toHaveProperty('hiddenDays');
      expect(views.resourceTimelineFourWeeks).not.toHaveProperty('hiddenDays');
      expect(views.resourceTimelineEightWeeks).not.toHaveProperty('hiddenDays');
    });

    it('leaves hidden days off every view when none are given', () => {
      const views = createPlannerViewOptions(recordingTranslator().t);

      PLANNER_VIEW_KEYS.forEach((key) => {
        expect(views[key]).not.toHaveProperty('hiddenDays');
      });
    });

    it.each(PLANNER_VIEW_KEYS)('gives %s the one assignee column of the Angular planner', (key) => {
      const { t } = recordingTranslator();
      const columns = createPlannerViewOptions(t)[key].resourceAreaColumns;

      expect(columns).toHaveLength(1);
      expect(columns[0].field).toBe('title');

      const header = headerOf(columns);
      expect(header.classList.contains('spot-link')).toBe(true);
      expect(header.classList.contains('spot-link_inactive')).toBe(true);

      const icon = header.querySelector('svg');
      expect(icon).toBeInstanceOf(SVGElement);
      expect(icon?.getAttribute('viewBox')).toBe('0 0 16 16');
      expect(icon?.getAttribute('style')).toContain('height: 16px');
      expect(icon?.getAttribute('style')).toContain('width: 16px');
      expect(icon?.getAttribute('aria-hidden')).toBe('true');
      expect(icon?.classList.contains('op-team-planner--add-existing-icon')).toBe(true);
      expect(icon?.querySelector('path')?.getAttribute('d')).toBeTruthy();

      const label = header.querySelector('.hidden-for-mobile');
      expect(label?.textContent).toBe(`translated:${ASSIGNEE_LABEL_KEY}`);
    });

    it('builds one column spec per call and shares it with the five views', () => {
      const views = createPlannerViewOptions(recordingTranslator().t);
      const shared = views.resourceTimelineWorkWeek.resourceAreaColumns;

      PLANNER_VIEW_KEYS.forEach((key) => {
        expect(views[key].resourceAreaColumns).toBe(shared);
      });
    });

    it('puts the assignee label in as text, so a hostile translation creates no element', () => {
      const views = createPlannerViewOptions(() => '<b>bold</b>');
      const label = headerOf(views.resourceTimelineWeek.resourceAreaColumns).querySelector('.hidden-for-mobile');

      expect(label?.textContent).toBe('<b>bold</b>');
      expect(label?.querySelector('b')).toBeNull();
    });

    it('translates through the application translator when none is supplied', () => {
      const translations = window.I18n.translations;

      try {
        window.I18n.store({
          en: {
            js: {
              team_planner: {
                work_week: 'Work week',
                one_week: '1-week',
                two_weeks: '2-week',
                four_weeks: '4-week',
                eight_weeks: '8-week',
              },
            },
          },
        });

        const views = createPlannerViewOptions();

        expect(views.resourceTimelineWorkWeek.buttonText).toBe(window.I18n.t('js.team_planner.work_week'));
        expect(views.resourceTimelineEightWeeks.buttonText).toBe(window.I18n.t('js.team_planner.eight_weeks'));
      } finally {
        // Spec files share one browser page, so the dictionary goes back to what it was.
        window.I18n.translations = translations;
      }
    });

    it('returns definitions no caller can share through the module tables', () => {
      const first = createPlannerViewOptions(recordingTranslator().t);

      first.resourceTimelineFourWeeks.slotLabelFormat[0].weekday = 'long';
      first.resourceTimelineFourWeeks.duration.weeks = 99;
      first.resourceTimelineFourWeeks.dateIncrement = { weeks: 99 };

      const second = createPlannerViewOptions(recordingTranslator().t);

      expect(second.resourceTimelineFourWeeks.slotLabelFormat).toEqual([{ weekday: 'short', day: '2-digit' }]);
      expect(second.resourceTimelineFourWeeks.duration).toEqual({ weeks: 4 });
      expect(second.resourceTimelineFourWeeks.dateIncrement).toEqual({ weeks: 2 });
    });
  });

  describe('createPlannerCalendarOptions', () => {
    it('returns the option set the Angular planner initialises with', () => {
      const options = createPlannerCalendarOptions(buildInput({ initialView: 'resourceTimelineTwoWeeks' }));

      expect(options.schedulerLicenseKey).toBe(PLANNER_LICENSE_KEY);
      expect(Array.isArray(options.plugins)).toBe(true);
      expect(options.plugins).toHaveLength(2);
      expect(options.plugins).toEqual([resourceTimelinePlugin, interactionPlugin]);
      expect(options.locales).toBe(FULL_CALENDAR_LOCALES);
      expect(options.locale).toBe('en');
      expect(options.selectable).toBe(true);
      expect(options.headerToolbar).toEqual({ left: '', center: 'title', right: 'prev,next today' });
      expect(options.titleFormat).toEqual({ year: 'numeric', month: 'long', day: 'numeric' });
      expect(options.initialView).toBe('resourceTimelineTwoWeeks');
      expect(options.progressiveEventRendering).toBe(true);
      expect(options.resourceOrder).toBe('title');
      expect(options.resourceAreaWidth).toBe('180px');
      expect(options.editable).toBe(true);
      expect(options.droppable).toBe(true);
      expect(options.slotDuration).toEqual({ days: 1 });
    });

    it('opens in the work week when no initial view is given', () => {
      expect(createPlannerCalendarOptions(buildInput()).initialView).toBe(DEFAULT_PLANNER_VIEW);
    });

    it('starts on the cdate the planner mounted with', () => {
      const options = createPlannerCalendarOptions(buildInput({ initialDate: MONDAY }));

      expect(options.initialDate).toBe(MONDAY);
    });

    it('leaves the calendar on today when the URL carried no cdate', () => {
      const absent = createPlannerCalendarOptions(buildInput());
      const empty = createPlannerCalendarOptions(buildInput({ initialDate: '' }));

      expect('initialDate' in absent).toBe(false);
      expect('initialDate' in empty).toBe(false);
    });

    it('places the datesSet write-back on the option object by reference', () => {
      const datesSet = vi.fn();
      const options = createPlannerCalendarOptions(buildInput({ datesSet }));

      expect(options.datesSet).toBe(datesSet);
      expect(datesSet).not.toHaveBeenCalled();
    });

    it('places no write-back when the planner supplies none', () => {
      expect('datesSet' in createPlannerCalendarOptions(buildInput())).toBe(false);
    });

    it.each(CLASS_NAME_HOOKS)('marks the non-working days and only them through %s', (name) => {
      const options = createPlannerCalendarOptions(buildInput({ nonWorkingDayDates: [{ date: TUESDAY }] }));
      const classNames = classNamesOf(options, name);

      expect(classNames({ date: new Date(`${SATURDAY}T00:00:00Z`) })).toEqual([NON_WORKING_DAY_CLASS]);
      expect(classNames({ date: new Date(`${TUESDAY}T00:00:00Z`) })).toEqual([NON_WORKING_DAY_CLASS]);
      expect(classNames({ date: new Date(`${MONDAY}T00:00:00Z`) })).toEqual([]);
      expect(classNames({})).toEqual([]);
    });

    it('marks nothing beyond the weekdays when no non-working day is known yet', () => {
      const classNames = classNamesOf(createPlannerCalendarOptions(buildInput()), 'dayCellClassNames');

      expect(classNames({ date: new Date(`${TUESDAY}T00:00:00Z`) })).toEqual([]);
      expect(classNames({ date: new Date(`${SATURDAY}T00:00:00Z`) })).toEqual([NON_WORKING_DAY_CLASS]);
    });

    it('narrows the resource area on a small screen', () => {
      expect(createPlannerCalendarOptions(buildInput({ isMobile: true })).resourceAreaWidth).toBe('60px');
    });

    it('registers the five views with their geometry', () => {
      const views = viewsOf(createPlannerCalendarOptions(buildInput()));

      expect(Object.keys(views)).toEqual(PLANNER_VIEW_KEYS);
      EXPECTED_VIEWS.forEach((expected) => {
        expect(views[expected.key]).toMatchObject({
          type: 'resourceTimeline',
          slotDuration: { days: 1 },
          duration: expected.duration,
          slotLabelFormat: expected.slotLabelFormat,
        });
      });
    });

    it('hands every view the assignee column', () => {
      const views = viewsOf(createPlannerCalendarOptions(buildInput()));

      PLANNER_VIEW_KEYS.forEach((key) => {
        expect(views[key]).toMatchObject({ resourceAreaColumns: [{ field: 'title' }] });
      });
    });

    // `key` is this module's own label for a definition and no FullCalendar view option; letting it
    // through makes the library warn "Unknown option 'key'" on render.
    it('hands FullCalendar view options without this module label', () => {
      const views = viewsOf(createPlannerCalendarOptions(buildInput()));

      PLANNER_VIEW_KEYS.forEach((key) => {
        expect(views[key]).not.toHaveProperty('key');
        expect(views[key]).toMatchObject({ type: 'resourceTimeline' });
      });
    });

    it('hides the non-working days on the work-week view only', () => {
      const views = viewsOf(createPlannerCalendarOptions(buildInput()));

      expect(views.resourceTimelineWorkWeek).toMatchObject({ hiddenDays: [6, 0] });
      expect(views.resourceTimelineWeek).not.toHaveProperty('hiddenDays');
      expect(views.resourceTimelineEightWeeks).not.toHaveProperty('hiddenDays');
    });

    it('derives the hidden days from the weekdays it is given', () => {
      const views = createPlannerViewOptions(recordingTranslator().t, [6, 0]);
      const saturdayAndSunday = viewsOf(createPlannerCalendarOptions(buildInput({ views })));
      const monday = viewsOf(createPlannerCalendarOptions(buildInput({ views, nonWorkingDays: [1] })));

      expect(saturdayAndSunday.resourceTimelineWorkWeek).toMatchObject({ hiddenDays: [6, 0] });
      expect(monday.resourceTimelineWorkWeek).toMatchObject({ hiddenDays: [1] });
    });

    it('leaves the views it was given unmodified', () => {
      const views = createPlannerViewOptions(recordingTranslator().t);

      createPlannerCalendarOptions(buildInput({ views }));

      expect(views.resourceTimelineWorkWeek).not.toHaveProperty('hiddenDays');
    });

    it('omits the time zone and the week start when the configuration supplies neither', () => {
      const options = createPlannerCalendarOptions(buildInput());

      expect(options).not.toHaveProperty('timeZone');
      expect(options).not.toHaveProperty('firstDay');
      expect(options).not.toHaveProperty('dayHeaderContent');
    });

    // `0` is Sunday: a week start the configuration can set, and the value a truthiness check would
    // drop from the option object.
    it('carries the configured time zone and week start', () => {
      const options = createPlannerCalendarOptions(buildInput({ timeZone: 'Europe/Berlin', firstDay: 0 }));

      expect(options.timeZone).toBe('Europe/Berlin');
      expect(options.firstDay).toBe(0);
    });
  });

  describe('module boundary', () => {
    afterEach(() => {
      // Spec files share one browser page, so a spy must never outlive this block.
      vi.restoreAllMocks();
    });

    it('reaches no network, storage or cookie while it builds the planner options', () => {
      // Spies on the prototype write paths cover every web storage instance without either being
      // named in this tree, and both cookie accessors cover the cookie jar the same way.
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
      const clear = vi.spyOn(Storage.prototype, 'clear');
      const cookieRead = vi.spyOn(Document.prototype, 'cookie', 'get');
      const cookieWrite = vi.spyOn(Document.prototype, 'cookie', 'set');
      // A spy rather than a stub: the real fetch stays installed, so this only observes it.
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      const bodyChildrenBefore = document.body.childElementCount;
      const t = vi.fn((key:string) => key);
      const datesSet = vi.fn();

      const views = createPlannerViewOptions(t, toFullCalendarHiddenDays(SATURDAY_AND_SUNDAY_OFF));
      const options = createPlannerCalendarOptions({
        views,
        initialView: 'resourceTimelineWeek',
        initialDate: MONDAY,
        datesSet,
        locale: 'en',
        locales: [],
        nonWorkingDays: SATURDAY_AND_SUNDAY_OFF,
        nonWorkingDayDates: [{ date: TUESDAY }],
      });
      plannerViewLabel(t, 'resourceTimelineTwoWeeks');

      // Without these the assertions below would also hold for functions that did nothing at all.
      expect(Object.keys(views)).toHaveLength(PLANNER_VIEW_KEYS.length);
      expect(options.schedulerLicenseKey).toBe(PLANNER_LICENSE_KEY);
      expect(options.initialDate).toBe(MONDAY);
      // The five view labels and the assignee label, then the one the menu asks for.
      expect(t).toHaveBeenCalledTimes(PLANNER_VIEW_KEYS.length + 2);

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(setItem).not.toHaveBeenCalled();
      expect(removeItem).not.toHaveBeenCalled();
      expect(clear).not.toHaveBeenCalled();
      expect(cookieRead).not.toHaveBeenCalled();
      expect(cookieWrite).not.toHaveBeenCalled();
      expect(document.body.childElementCount).toBe(bodyChildrenBefore);
      // The one column header it builds is handed to FullCalendar unmounted, never attached here.
      expect(headerOf(views.resourceTimelineWorkWeek.resourceAreaColumns).isConnected).toBe(false);
    });

    it('exposes exactly the documented runtime surface', () => {
      expect(Object.keys(plannerOptionsModule).sort()).toEqual([
        'DEFAULT_PLANNER_VIEW',
        'PLANNER_LICENSE_KEY',
        'PLANNER_VIEW_KEYS',
        'createPlannerCalendarOptions',
        'createPlannerViewOptions',
        'plannerViewLabel',
        'toFullCalendarHiddenDays',
      ]);
      expect('default' in plannerOptionsModule).toBe(false);
    });
  });
});
