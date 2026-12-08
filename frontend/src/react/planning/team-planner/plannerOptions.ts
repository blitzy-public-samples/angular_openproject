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

import {
  CalendarOptions,
  LocaleInput,
} from '@fullcalendar/core';
import interactionPlugin from '@fullcalendar/interaction';
import resourceTimelinePlugin from '@fullcalendar/resource-timeline';

import { translate } from '../i18n/useI18n';

/** A translator as `useI18n` exposes it: the key in, the translated string out. */
export type PlannerTranslator = (key:string) => string;

/** The five views of the planner, keyed the way FullCalendar's `views` option keys them. */
export type TeamPlannerViewKey =
  | 'resourceTimelineWorkWeek'
  | 'resourceTimelineWeek'
  | 'resourceTimelineTwoWeeks'
  | 'resourceTimelineFourWeeks'
  | 'resourceTimelineEightWeeks';

/** The views in the order the view-select menu lists them, as the Angular planner declares them. */
export const PLANNER_VIEW_KEYS:TeamPlannerViewKey[] = [
  'resourceTimelineWorkWeek',
  'resourceTimelineWeek',
  'resourceTimelineTwoWeeks',
  'resourceTimelineFourWeeks',
  'resourceTimelineEightWeeks',
];

/**
 * The licence the premium resource-timeline plugin requires. It is the published GPL string the
 * Angular planner passes today, so it is one constant here rather than an option each caller has
 * to repeat.
 */
export const PLANNER_LICENSE_KEY = 'GPL-My-Project-Is-Open-Source';

/**
 * The view a planner opens in when the `cview` URL parameter names none — the fallback the Angular
 * planner applies to its own initial view.
 */
export const DEFAULT_PLANNER_VIEW:TeamPlannerViewKey = 'resourceTimelineWorkWeek';

/**
 * One entry of FullCalendar's `views` option: a resource timeline spanning a fixed number of weeks,
 * with the slot-header format and the button label the Angular planner gave that view.
 */
export interface PlannerViewDefinition {
  key:TeamPlannerViewKey;
  buttonText:string;
  duration:{ weeks:number };
  dateIncrement?:{ weeks:number };
  slotLabelFormat:{ weekday:'long'|'short'; day:'2-digit' }[];
  type:'resourceTimeline';
  slotDuration:{ days:1 };
  /** Days FullCalendar leaves out of the grid, counted from 0 (Sunday). The work-week view has it. */
  hiddenDays?:number[];
}

/** Everything the planner's calendar options are built from. */
export interface PlannerOptionsInput {
  /** The five view definitions, as `createPlannerViewOptions` returns them. */
  views:Record<TeamPlannerViewKey, PlannerViewDefinition>;
  /** The view to open in. Falls back to `DEFAULT_PLANNER_VIEW`. */
  initialView?:TeamPlannerViewKey;
  /** `window.I18n.locale`, matched against the locale packs. */
  locale:string;
  /** FullCalendar locale packs, e.g. the default export of `@fullcalendar/core/locales-all`. */
  locales:unknown[];
  /** Non-working weekdays as `GET /api/v3/days/week` reports them: 1 (Monday) to 7 (Sunday). */
  nonWorkingDays:number[];
  /** Whether to narrow the resource area for a small screen. */
  isMobile?:boolean;
}

/** The label each view's button carries — the only translation keys this module reads. */
const VIEW_LABEL_KEYS:Record<TeamPlannerViewKey, string> = {
  resourceTimelineWorkWeek: 'js.team_planner.work_week',
  resourceTimelineWeek: 'js.team_planner.one_week',
  resourceTimelineTwoWeeks: 'js.team_planner.two_weeks',
  resourceTimelineFourWeeks: 'js.team_planner.four_weeks',
  resourceTimelineEightWeeks: 'js.team_planner.eight_weeks',
};

interface PlannerViewGeometry {
  duration:{ weeks:number };
  dateIncrement?:{ weeks:number };
  slotLabelFormat:{ weekday:'long'|'short'; day:'2-digit' }[];
}

/**
 * The geometry of the five views, carried over from the Angular planner's `viewOptions`: the
 * work-week and one-week views label every day by its long weekday name, the longer views shorten
 * it, and only the longer views advance by less than their span so two consecutive weeks overlap.
 */
const VIEW_GEOMETRY:Record<TeamPlannerViewKey, PlannerViewGeometry> = {
  resourceTimelineWorkWeek: {
    duration: { weeks: 1 },
    slotLabelFormat: [{ weekday: 'long', day: '2-digit' }],
  },
  resourceTimelineWeek: {
    duration: { weeks: 1 },
    slotLabelFormat: [{ weekday: 'long', day: '2-digit' }],
  },
  resourceTimelineTwoWeeks: {
    duration: { weeks: 2 },
    dateIncrement: { weeks: 1 },
    slotLabelFormat: [{ weekday: 'short', day: '2-digit' }],
  },
  resourceTimelineFourWeeks: {
    duration: { weeks: 4 },
    dateIncrement: { weeks: 2 },
    slotLabelFormat: [{ weekday: 'short', day: '2-digit' }],
  },
  resourceTimelineEightWeeks: {
    duration: { weeks: 8 },
    dateIncrement: { weeks: 4 },
    slotLabelFormat: [{ weekday: 'short', day: '2-digit' }],
  },
};

/**
 * The `hiddenDays` option for a set of OpenProject weekdays.
 *
 * OpenProject numbers days from 1 (Monday) to 7 (Sunday); FullCalendar from 0 (Sunday) to 6, so a
 * day is converted by its modulo 7 — the Angular planner's own conversion. Days are converted one
 * at a time rather than through a `Set` so the result keeps the order the weekday API reported, and
 * a repeated day collapses, since hiding the same column twice would show it hidden either way.
 */
export function toFullCalendarHiddenDays(nonWorkingDays:number[]):number[] {
  const hiddenDays:number[] = [];

  nonWorkingDays.forEach((weekday) => {
    const fullCalendarWeekday = weekday % 7;

    if (!hiddenDays.includes(fullCalendarWeekday)) {
      hiddenDays.push(fullCalendarWeekday);
    }
  });

  return hiddenDays;
}

/**
 * The label of a view for the view-select menu, read from the same table
 * `createPlannerViewOptions` uses so the menu and the planner cannot disagree.
 */
export function plannerViewLabel(t:PlannerTranslator, key:TeamPlannerViewKey):string {
  return t(VIEW_LABEL_KEYS[key]);
}

function createViewDefinition(
  key:TeamPlannerViewKey,
  t:PlannerTranslator,
  hiddenDays?:number[],
):PlannerViewDefinition {
  const geometry = VIEW_GEOMETRY[key];
  const definition:PlannerViewDefinition = {
    key,
    type: 'resourceTimeline',
    slotDuration: { days: 1 },
    duration: { ...geometry.duration },
    slotLabelFormat: geometry.slotLabelFormat.map((entry) => ({ ...entry })),
    buttonText: plannerViewLabel(t, key),
  };

  if (geometry.dateIncrement) {
    definition.dateIncrement = { ...geometry.dateIncrement };
  }

  if (hiddenDays) {
    definition.hiddenDays = [...hiddenDays];
  }

  return definition;
}

/**
 * The five view definitions behind the planner's `views` option.
 *
 * `hiddenDays` reaches the work-week view alone, as in the Angular planner, which overrode only
 * that entry: the four longer views keep every day of the week in the grid.
 */
export function createPlannerViewOptions(
  t:PlannerTranslator = translate,
  hiddenDays?:number[],
):Record<TeamPlannerViewKey, PlannerViewDefinition> {
  return {
    resourceTimelineWorkWeek: createViewDefinition('resourceTimelineWorkWeek', t, hiddenDays),
    resourceTimelineWeek: createViewDefinition('resourceTimelineWeek', t),
    resourceTimelineTwoWeeks: createViewDefinition('resourceTimelineTwoWeeks', t),
    resourceTimelineFourWeeks: createViewDefinition('resourceTimelineFourWeeks', t),
    resourceTimelineEightWeeks: createViewDefinition('resourceTimelineEightWeeks', t),
  };
}

/**
 * A view entry of FullCalendar's `views` option. The library types every entry as an open
 * dictionary of option refinements, which a named interface cannot satisfy structurally, so the
 * definitions are handed over here rather than being spelled again as a dictionary.
 */
type FullCalendarViewOptions = NonNullable<CalendarOptions['views']>[string];

function asFullCalendarView(definition:PlannerViewDefinition):FullCalendarViewOptions {
  return { ...definition };
}

/**
 * The planner's FullCalendar options: the option set the Angular planner handed to
 * `calendarOptions()` when it initialised, without the event sources, resources and drag-and-drop
 * listeners that belong to the mounted planner.
 *
 * Two options the Angular calendar reads from `GET /api/v3/configuration` are deliberately absent —
 * `timeZone` and `firstDay`. That endpoint is not one these views may call, so the time zone stays
 * the browser's and the week start comes from the locale pack, which is what the Angular planner
 * renders when the configuration sets neither.
 */
export function createPlannerCalendarOptions(input:PlannerOptionsInput):CalendarOptions {
  const initialView = input.initialView ?? DEFAULT_PLANNER_VIEW;

  const views:NonNullable<CalendarOptions['views']> = {
    resourceTimelineWorkWeek: asFullCalendarView({
      ...input.views.resourceTimelineWorkWeek,
      hiddenDays: toFullCalendarHiddenDays(input.nonWorkingDays),
    }),
    resourceTimelineWeek: asFullCalendarView(input.views.resourceTimelineWeek),
    resourceTimelineTwoWeeks: asFullCalendarView(input.views.resourceTimelineTwoWeeks),
    resourceTimelineFourWeeks: asFullCalendarView(input.views.resourceTimelineFourWeeks),
    resourceTimelineEightWeeks: asFullCalendarView(input.views.resourceTimelineEightWeeks),
  };

  return {
    schedulerLicenseKey: PLANNER_LICENSE_KEY,
    plugins: [resourceTimelinePlugin, interactionPlugin],
    // The caller owns which locale packs it imported, so the input stays a plain array and this
    // module keeps FullCalendar's locale type off its surface.
    locales: input.locales as LocaleInput[],
    locale: input.locale,
    selectable: true,
    headerToolbar: {
      left: '',
      center: 'title',
      right: 'prev,next today',
    },
    titleFormat: { year: 'numeric', month: 'long', day: 'numeric' },
    initialView,
    views,
    // Paints the skeleton events first, so the planner shows placeholder rows from the start.
    progressiveEventRendering: true,
    resourceOrder: 'title',
    resourceAreaWidth: input.isMobile ? '60px' : '180px',
    editable: true,
    droppable: true,
    slotDuration: { days: 1 },
  };
}
