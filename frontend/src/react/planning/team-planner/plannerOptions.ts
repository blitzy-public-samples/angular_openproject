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
  DatesSetArg,
  LocaleInput,
} from '@fullcalendar/core';
import interactionPlugin from '@fullcalendar/interaction';
import resourceTimelinePlugin from '@fullcalendar/resource-timeline';

import {
  NonWorkingDayLike,
  WeekdayLike,
  nonWorkingDayClassNames,
} from '../calendar/calendarOptions';
import { translate } from '../i18n/useI18n';

export type PlannerTranslator = (key:string) => string;

export type TeamPlannerViewKey =
  | 'resourceTimelineWorkWeek'
  | 'resourceTimelineWeek'
  | 'resourceTimelineTwoWeeks'
  | 'resourceTimelineFourWeeks'
  | 'resourceTimelineEightWeeks';

export const PLANNER_VIEW_KEYS:TeamPlannerViewKey[] = [
  'resourceTimelineWorkWeek',
  'resourceTimelineWeek',
  'resourceTimelineTwoWeeks',
  'resourceTimelineFourWeeks',
  'resourceTimelineEightWeeks',
];

/*
 * The premium resource-timeline plugin's `schedulerLicenseKey`: the published GPL string the Angular
 * planner passes, so it records a licence's provenance and is not a secret to swap for a project key.
 */
export const PLANNER_LICENSE_KEY = 'GPL-My-Project-Is-Open-Source';

export const DEFAULT_PLANNER_VIEW:TeamPlannerViewKey = 'resourceTimelineWorkWeek';

export interface PlannerResourceAreaColumn {
  field:string;
  headerContent:{ domNodes:Node[] };
}

export interface PlannerViewDefinition {
  key:TeamPlannerViewKey;
  buttonText:string;
  duration:{ weeks:number };
  dateIncrement?:{ weeks:number };
  slotLabelFormat:{ weekday:'long'|'short'; day:'2-digit' }[];
  type:'resourceTimeline';
  slotDuration:{ days:1 };
  hiddenDays?:number[];
  resourceAreaColumns:PlannerResourceAreaColumn[];
}

export interface PlannerOptionsInput {
  views:Record<TeamPlannerViewKey, PlannerViewDefinition>;
  initialView?:TeamPlannerViewKey;
  initialDate?:string;
  datesSet?:(arg:DatesSetArg) => void;
  locale:string;
  locales:unknown[];
  nonWorkingDays:number[];
  nonWorkingDayDates?:NonWorkingDayLike[];
  isMobile?:boolean;
  timeZone?:string;
  firstDay?:number;
}

const VIEW_LABEL_KEYS:Record<TeamPlannerViewKey, string> = {
  resourceTimelineWorkWeek: 'js.team_planner.work_week',
  resourceTimelineWeek: 'js.team_planner.one_week',
  resourceTimelineTwoWeeks: 'js.team_planner.two_weeks',
  resourceTimelineFourWeeks: 'js.team_planner.four_weeks',
  resourceTimelineEightWeeks: 'js.team_planner.eight_weeks',
};

// `js.team_planner.*` carries no key for the assignee column's header, so it reads `js.label_assignee`.
const ASSIGNEE_LABEL_KEY = 'js.label_assignee';

// Inlined rather than imported: the icon data is published by the Angular octicons package, which no
// module of the React tree may reach. This is the `d` of the person icon's 16px glyph.
const PERSON_ICON_PATH = 'M10.561 8.073a6 6 0 0 1 3.432 5.142.75.75 0 1 1-1.498.07 4.5 4.5 0 0 0-8.99 0 .75.75 0 0 1-1.498-.07 6 6 0 0 1 3.431-5.142 3.999 3.999 0 1 1 5.123 0M10.5 5a2.5 2.5 0 1 0-5 0 2.5 2.5 0 0 0 5 0';

const ASSIGNEE_ICON_CLASS = 'op-team-planner--add-existing-icon';

const ASSIGNEE_ICON_SIZE = 16;

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

interface PlannerViewGeometry {
  duration:{ weeks:number };
  dateIncrement?:{ weeks:number };
  slotLabelFormat:{ weekday:'long'|'short'; day:'2-digit' }[];
}

/**
 * Each planner view is a `views` entry on FullCalendar's `resourceTimeline` type: `resourceTimelineWeek`
 * replaces the library's built-in view of that name, and the other four are this planner's own.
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
 * OpenProject numbers weekdays 1 (Monday) to 7 and FullCalendar 0 (Sunday) to 6, so a day moves by its
 * modulo 7; walking the list keeps the API's order and collapses a repeated day.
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

export function plannerViewLabel(t:PlannerTranslator, key:TeamPlannerViewKey):string {
  return t(VIEW_LABEL_KEYS[key]);
}

function createAssigneeHeaderContent(label:string):{ domNodes:Node[] } {
  const wrapper = document.createElement('span');
  wrapper.className = 'spot-link spot-link_inactive';

  const icon = document.createElementNS(SVG_NAMESPACE, 'svg');
  icon.setAttribute('viewBox', `0 0 ${ASSIGNEE_ICON_SIZE} ${ASSIGNEE_ICON_SIZE}`);
  icon.style.height = `${ASSIGNEE_ICON_SIZE}px`;
  icon.style.width = `${ASSIGNEE_ICON_SIZE}px`;
  icon.setAttribute('aria-hidden', 'true');
  icon.classList.add(ASSIGNEE_ICON_CLASS);

  const glyph = document.createElementNS(SVG_NAMESPACE, 'path');
  glyph.setAttribute('d', PERSON_ICON_PATH);
  icon.append(glyph);

  const text = document.createElement('span');
  text.className = 'hidden-for-mobile';
  // Set as text, never parsed as markup: the label is a translation, not HTML.
  text.textContent = label;

  wrapper.append(icon, text);

  return { domNodes: [wrapper] };
}

function createResourceAreaColumns(t:PlannerTranslator):PlannerResourceAreaColumn[] {
  return [{
    field: 'title',
    headerContent: createAssigneeHeaderContent(t(ASSIGNEE_LABEL_KEY)),
  }];
}

function createViewDefinition(
  key:TeamPlannerViewKey,
  t:PlannerTranslator,
  resourceAreaColumns:PlannerResourceAreaColumn[],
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
    resourceAreaColumns,
  };

  if (geometry.dateIncrement) {
    definition.dateIncrement = { ...geometry.dateIncrement };
  }

  if (hiddenDays) {
    definition.hiddenDays = [...hiddenDays];
  }

  return definition;
}

export function createPlannerViewOptions(
  t:PlannerTranslator = translate,
  hiddenDays?:number[],
):Record<TeamPlannerViewKey, PlannerViewDefinition> {
  const resourceAreaColumns = createResourceAreaColumns(t);

  return {
    resourceTimelineWorkWeek: createViewDefinition('resourceTimelineWorkWeek', t, resourceAreaColumns, hiddenDays),
    resourceTimelineWeek: createViewDefinition('resourceTimelineWeek', t, resourceAreaColumns),
    resourceTimelineTwoWeeks: createViewDefinition('resourceTimelineTwoWeeks', t, resourceAreaColumns),
    resourceTimelineFourWeeks: createViewDefinition('resourceTimelineFourWeeks', t, resourceAreaColumns),
    resourceTimelineEightWeeks: createViewDefinition('resourceTimelineEightWeeks', t, resourceAreaColumns),
  };
}

// FullCalendar types every `views` entry as an open dictionary, which the named definition cannot satisfy.
type FullCalendarViewOptions = NonNullable<CalendarOptions['views']>[string];

function asFullCalendarView(definition:PlannerViewDefinition):FullCalendarViewOptions {
  // `key` is this module's label; FullCalendar warns "Unknown option 'key'" on a view that carries it.
  const { key:_key, ...viewOptions } = definition;

  return viewOptions;
}

/**
 * The Angular planner's initial option set, without the event sources, resources and drag listeners
 * that belong to the mounted planner. `timeZone` and `firstDay` come from the caller, never from the
 * application configuration, which this front end does not read, and `dayHeaderContent` has no
 * counterpart because a timeline labels its days from `slotLabelFormat`.
 */
export function createPlannerCalendarOptions(input:PlannerOptionsInput):CalendarOptions {
  const initialView = input.initialView ?? DEFAULT_PLANNER_VIEW;
  const weekdays:WeekdayLike[] = input.nonWorkingDays.map((day) => ({ day, working: false }));
  const nonWorkingDayDates = input.nonWorkingDayDates ?? [];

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

  const options:CalendarOptions = {
    schedulerLicenseKey: PLANNER_LICENSE_KEY,
    plugins: [resourceTimelinePlugin, interactionPlugin],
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
    dayCellClassNames: (arg) => nonWorkingDayClassNames(arg, weekdays, nonWorkingDayDates),
    dayHeaderClassNames: (arg) => nonWorkingDayClassNames(arg, weekdays, nonWorkingDayDates),
    slotLaneClassNames: (arg) => nonWorkingDayClassNames(arg, weekdays, nonWorkingDayDates),
    slotLabelClassNames: (arg) => nonWorkingDayClassNames(arg, weekdays, nonWorkingDayDates),
    progressiveEventRendering: true,
    resourceOrder: 'title',
    resourceAreaWidth: input.isMobile ? '60px' : '180px',
    editable: true,
    droppable: true,
    slotDuration: { days: 1 },
    // Lanes are as tall as their cards and the page scrolls the planner; FullCalendar's default instead
    // scrolls inside the calendar.
    height: 'auto',
  };

  // Presence, not truthiness: `firstDay: 0` is Sunday, and an omitted key is the only form FullCalendar
  // reads as its own default.
  if (input.timeZone !== undefined) {
    options.timeZone = input.timeZone;
  }

  if (input.firstDay !== undefined) {
    options.firstDay = input.firstDay;
  }

  if (input.initialDate) {
    options.initialDate = input.initialDate;
  }

  if (input.datesSet) {
    options.datesSet = input.datesSet;
  }

  return options;
}
