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
 * One column of the planner's resource area, as FullCalendar's `resourceAreaColumns` takes it.
 *
 * The header is handed over as DOM nodes rather than as markup, so the translated label reaches
 * the DOM as text and no string is ever parsed as HTML.
 */
export interface PlannerResourceAreaColumn {
  /** The field of the resource the column shows. The Angular planner has the one: the title. */
  field:string;
  /** What the column header renders — appended by FullCalendar's custom-content renderer. */
  headerContent:{ domNodes:Node[] };
}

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
  /** The assignee column every view carries — one spec, shared by the five definitions. */
  resourceAreaColumns:PlannerResourceAreaColumn[];
}

/** Everything the planner's calendar options are built from. */
export interface PlannerOptionsInput {
  /** The five view definitions, as `createPlannerViewOptions` returns them. */
  views:Record<TeamPlannerViewKey, PlannerViewDefinition>;
  /** The view to open in. Falls back to `DEFAULT_PLANNER_VIEW`. */
  initialView?:TeamPlannerViewKey;
  /**
   * The `cdate` URL parameter as the planner read it at mount, in the `YYYY-MM-DD` form the URL
   * carries. Left off the option object when absent or empty, so FullCalendar stays on today.
   */
  initialDate?:string;
  /**
   * The write-back of the window the user navigated to, handed to FullCalendar as `datesSet` by
   * reference. The body belongs to the mounted planner: the history rules it follows — no entry
   * under a `details/` path, no entry for an unchanged `cdate`/`cview` pair — are the ones
   * `setViewState` in `query/useUrlState.ts` already holds, and it is the only writer of them.
   */
  datesSet?:(arg:DatesSetArg) => void;
  /** `window.I18n.locale`, matched against the locale packs. */
  locale:string;
  /**
   * The FullCalendar locale packs, one module per locale from `@fullcalendar/core/locales` —
   * `FULL_CALENDAR_LOCALES` in `i18n/fullCalendarLocales.ts`.
   */
  locales:unknown[];
  /** Non-working weekdays as `GET /api/v3/days/week` reports them: 1 (Monday) to 7 (Sunday). */
  nonWorkingDays:number[];
  /**
   * The individual non-working days `GET /api/v3/days/non_working` reports, `YYYY-MM-DD` each.
   * Absent or empty means nothing beyond the configured weekdays is known yet.
   */
  nonWorkingDayDates?:NonWorkingDayLike[];
  /** Whether to narrow the resource area for a small screen. */
  isMobile?:boolean;
  /**
   * The user's time zone, as the page's `current_user` meta tag names it. Left out, FullCalendar
   * renders in its own `local` zone, which is what the Angular planner does when no time zone is
   * configured.
   */
  timeZone?:string;
  /**
   * The week start, handed to FullCalendar as it is. `0` is Sunday, so a supplied value is recognised
   * by its presence and never by its truthiness.
   */
  firstDay?:number;
}

/** The label each view's button carries. */
const VIEW_LABEL_KEYS:Record<TeamPlannerViewKey, string> = {
  resourceTimelineWorkWeek: 'js.team_planner.work_week',
  resourceTimelineWeek: 'js.team_planner.one_week',
  resourceTimelineTwoWeeks: 'js.team_planner.two_weeks',
  resourceTimelineFourWeeks: 'js.team_planner.four_weeks',
  resourceTimelineEightWeeks: 'js.team_planner.eight_weeks',
};

// The header label of the resource area's assignee column — the key the Angular planner reads for
// it (`team-planner.component.ts`'s `text.assignee`). `js.team_planner.*` carries no such key.
const ASSIGNEE_LABEL_KEY = 'js.label_assignee';

// Inlined rather than imported: the icon data is published by the Angular
// octicons package, which no module of the React tree may reach. This is the
// `d` of the `person` icon's 16px glyph, drawn below at 16px square.
const PERSON_ICON_PATH = 'M10.561 8.073a6 6 0 0 1 3.432 5.142.75.75 0 1 1-1.498.07 4.5 4.5 0 0 0-8.99 0 .75.75 0 0 1-1.498-.07 6 6 0 0 1 3.431-5.142 3.999 3.999 0 1 1 5.123 0M10.5 5a2.5 2.5 0 1 0-5 0 2.5 2.5 0 0 0 5 0';

/** The class the planner's stylesheet sizes the add-existing icon by. */
const ASSIGNEE_ICON_CLASS = 'op-team-planner--add-existing-icon';

/** The icon size the Angular planner asks for — its `small`, 16 pixels square. */
const ASSIGNEE_ICON_SIZE = 16;

/** The namespace the header icon is created in, since an SVG element is not an HTML one. */
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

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

/**
 * The header of the assignee column: the `spot-link` holding the person icon and the translated
 * label, built as DOM nodes so FullCalendar appends them and the label reaches the DOM as text.
 */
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

/**
 * The resource-area columns the Angular planner gave every view through its shared
 * `viewOptionDefaults`: the one assignee column, headed by the person icon and the label.
 *
 * Built once per `createPlannerViewOptions` call and handed to all five definitions, exactly as the
 * Angular planner spreads its one default set, so the label is translated once rather than per view.
 */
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

/**
 * The five view definitions behind the planner's `views` option.
 *
 * `hiddenDays` reaches the work-week view alone, as in the Angular planner, which overrode only
 * that entry: the four longer views keep every day of the week in the grid. Every definition
 * carries the same assignee `resourceAreaColumns`, the way the Angular planner spreads its one
 * `viewOptionDefaults` into all five.
 */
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

/**
 * A view entry of FullCalendar's `views` option. The library types every entry as an open
 * dictionary of option refinements, which a named interface cannot satisfy structurally, so the
 * definitions are handed over here rather than being spelled again as a dictionary.
 *
 * The assignee column rides along this seam unchanged: FullCalendar's `headerContent` takes the
 * `domNodes` the definition carries as they are, so no cast is needed for it.
 */
type FullCalendarViewOptions = NonNullable<CalendarOptions['views']>[string];

function asFullCalendarView(definition:PlannerViewDefinition):FullCalendarViewOptions {
  // `key` is this module's own label for the definition: FullCalendar refines no view option of
  // that name and warns "Unknown option 'key'" on render, so it stays behind at the boundary.
  const { key:_key, ...viewOptions } = definition;

  return viewOptions;
}

/**
 * The planner's FullCalendar options: the option set the Angular planner handed to
 * `calendarOptions()` when it initialised, without the event sources, resources and drag-and-drop
 * listeners that belong to the mounted planner.
 *
 * It carries the planner's `cdate`/`cview` contract: `initialDate` from `cdate`, `initialView` from
 * `cview`, and the `datesSet` write-back, which is placed on the option object by reference while
 * the history rules its body follows stay with the mounted planner. It carries the four
 * non-working-day class hooks — `dayCellClassNames`, `dayHeaderClassNames`, `slotLaneClassNames` and
 * `slotLabelClassNames` — which mark a cell `fc-non-working-day` from the configured weekdays and
 * the days `GET /api/v3/days/non_working` reports. Each of the five view definitions carries the
 * assignee `resourceAreaColumns` that heads the resource area.
 *
 * `timeZone` and `firstDay` are inputs of the caller's, not values read from the application
 * configuration: that resource is not an address this front end calls, so neither is fetched. Each is
 * placed on the option object only when the caller supplies it, so a planner mounted without them
 * keeps FullCalendar's own zone and the locale pack's first day — which is what the Angular planner
 * renders in those cases. `dayHeaderContent` has no counterpart here: this grid renders timeline
 * views, whose labels come from each view's `slotLabelFormat`, so the day-header renderer the calendar
 * hands over draws nothing in it.
 */
export function createPlannerCalendarOptions(input:PlannerOptionsInput):CalendarOptions {
  const initialView = input.initialView ?? DEFAULT_PLANNER_VIEW;
  // The weekday service's own view of the same list: a non-working weekday is one that is not
  // worked, which is all the shared predicate needs to know about it.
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
    // Marks the cells, headers, lanes and slot labels of the days that are not worked, through the
    // same predicate the calendar's day cells use.
    dayCellClassNames: (arg) => nonWorkingDayClassNames(arg, weekdays, nonWorkingDayDates),
    dayHeaderClassNames: (arg) => nonWorkingDayClassNames(arg, weekdays, nonWorkingDayDates),
    slotLaneClassNames: (arg) => nonWorkingDayClassNames(arg, weekdays, nonWorkingDayDates),
    slotLabelClassNames: (arg) => nonWorkingDayClassNames(arg, weekdays, nonWorkingDayDates),
    // Paints the skeleton events first, so the planner shows placeholder rows from the start.
    progressiveEventRendering: true,
    resourceOrder: 'title',
    resourceAreaWidth: input.isMobile ? '60px' : '180px',
    editable: true,
    droppable: true,
    slotDuration: { days: 1 },
    // The lanes are as tall as their cards, and the page scrolls the whole planner instead of the
    // timeline scrolling inside it -- `content/modules/_team_planner.sass` makes the toolbar sticky for
    // exactly that. Left to FullCalendar's own default the calendar fills the box it measured when it
    // mounted, which draws every lane to that height and then scrolls the calendar on top of it.
    height: 'auto',
  };

  // Presence, not truthiness, decides whether a configuration value reaches the option object: a key
  // left off the object is the only form FullCalendar reads as "use your own default", and
  // `firstDay: 0` is Sunday, a week start the configuration can set and the planner must render.
  if (input.timeZone !== undefined) {
    options.timeZone = input.timeZone;
  }

  if (input.firstDay !== undefined) {
    options.firstDay = input.firstDay;
  }

  // Kept off the option object entirely when the URL carried none, rather than set to `undefined`:
  // FullCalendar must fall back to today, not receive a date it cannot parse.
  if (input.initialDate) {
    options.initialDate = input.initialDate;
  }

  if (input.datesSet) {
    options.datesSet = input.datesSet;
  }

  return options;
}
