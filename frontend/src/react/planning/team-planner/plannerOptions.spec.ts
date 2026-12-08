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
import allLocales from '@fullcalendar/core/locales-all';
import interactionPlugin from '@fullcalendar/interaction';
import resourceTimelinePlugin from '@fullcalendar/resource-timeline';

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

function buildInput(overrides:Partial<PlannerOptionsInput> = {}):PlannerOptionsInput {
  return {
    views: createPlannerViewOptions(recordingTranslator().t, toFullCalendarHiddenDays(SATURDAY_AND_SUNDAY_OFF)),
    locale: 'en',
    locales: allLocales,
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

    it('translates through the application translator when none is supplied', () => {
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
      expect(options.plugins).toEqual([resourceTimelinePlugin, interactionPlugin]);
      expect(options.locales).toBe(allLocales);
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

    it('sets no option the configuration endpoint would supply', () => {
      const options = createPlannerCalendarOptions(buildInput());

      expect(options).not.toHaveProperty('timeZone');
      expect(options).not.toHaveProperty('firstDay');
      expect(options).not.toHaveProperty('dayHeaderContent');
    });
  });
});
