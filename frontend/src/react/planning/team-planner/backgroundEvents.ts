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

/**
 * Shading of the planner timeline while a card is being dragged.
 *
 * Two sets share one source, so a drag's end takes both away at once: the days nobody works, and the
 * lanes of the principals a dragged work package cannot be moved to. The second set depends on the
 * assignable principals of the work package's project, which the planner component asks the API for
 * and hands to the helpers below.
 */

export const PLANNER_BACKGROUND_SOURCE_ID = 'background';

export interface PlannerBackgroundEventSource {
  id:'background';
  events:never[];
  color:'red';
  textColor:'white';
  display:'background';
  editable:false;
}

export const plannerBackgroundEventSource:PlannerBackgroundEventSource = {
  events: [],
  id: PLANNER_BACKGROUND_SOURCE_ID,
  color: 'red',
  textColor: 'white',
  display: 'background',
  editable: false,
};

export interface PlannerBackgroundDay {
  start:string;
  end:string;
}

/**
 * One lane's shading: a single background event placed on a resource, which is how a lane that the
 * dragged work package cannot be moved to is marked.
 *
 * Its ends are dates rather than day keys because it spans months either side of the gesture, and the
 * replaced planner handed FullCalendar date objects for exactly that reason.
 */
export interface PlannerLaneBackgroundEvent {
  start:Date;
  end:Date;
  resourceId:string;
}

/**
 * The slice of a FullCalendar `Calendar` these helpers drive. Structural on purpose: the planner
 * passes its real calendar instance, and specs pass a fake without pulling FullCalendar in.
 */
export interface PlannerCalendarHandle {
  view:{
    activeStart:Date;
    activeEnd:Date;
  };
  addEvent(event:PlannerBackgroundDay|PlannerLaneBackgroundEvent, sourceId:string):void;
  getEvents():{
    source?:{ id?:string } | null;
    remove():void;
  }[];
  /** The shading source as a live calendar reports it, which the gesture's cleanup removes as a unit. */
  getEventSourceById?(id:string):{ remove():void } | null;
  /** Registers an event source again, which the empty shading descriptor does. */
  addEventSource?(source:PlannerBackgroundEventSource):void;
}

function formatDay(date:Date):string {
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');

  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Copies the date and moves it by whole days through `setDate`, which keeps the local wall-clock
 * time across a DST change so consecutive days stay exactly one calendar day apart.
 */
function addDays(date:Date, days:number):Date {
  const copy = new Date(date.getTime());
  copy.setDate(copy.getDate() + days);

  return copy;
}

/**
 * One background event per non-working day in the half-open window `[start, end)`, in ascending
 * order. Each event covers a single day: FullCalendar reads `end` as exclusive, so it spans exactly
 * the day it shades.
 */
export function buildBackgroundDays(options:{
  start:Date;
  end:Date;
  isNonWorkingDay:(date:Date) => boolean;
}):PlannerBackgroundDay[] {
  const { start, end, isNonWorkingDay } = options;
  const endTime = end.getTime();
  const days:PlannerBackgroundDay[] = [];

  let cursor = new Date(start.getTime());

  while (cursor.getTime() < endTime) {
    if (isNonWorkingDay(cursor)) {
      days.push({ start: formatDay(cursor), end: formatDay(addDays(cursor, 1)) });
    }

    cursor = addDays(cursor, 1);
  }

  return days;
}

export function addBackgroundEvents(
  calendar:PlannerCalendarHandle,
  isNonWorkingDay:(date:Date) => boolean,
):void {
  buildBackgroundDays({
    start: calendar.view.activeStart,
    end: calendar.view.activeEnd,
    isNonWorkingDay,
  }).forEach((day) => {
    calendar.addEvent({ start: day.start, end: day.end }, PLANNER_BACKGROUND_SOURCE_ID);
  });
}

/**
 * Take the gesture's shading off the calendar.
 *
 * The shading is the whole content of its own source, so the source is taken off the calendar and the
 * empty descriptor registered again: a source is removed as a unit, which is the removal that cannot be
 * left half-done when a gesture ends while the timeline is rendering. Removing the single events is the
 * fallback for a calendar that does not name its sources, and for a source that is somehow absent.
 */
export function removeBackgroundEvents(calendar:PlannerCalendarHandle):void {
  const source = calendar.getEventSourceById?.(PLANNER_BACKGROUND_SOURCE_ID) ?? null;

  if (source !== null) {
    source.remove();
    calendar.addEventSource?.(plannerBackgroundEventSource);

    return;
  }

  calendar
    .getEvents()
    .filter((event) => event.source?.id === PLANNER_BACKGROUND_SOURCE_ID)
    .forEach((event) => {
      event.remove();
    });
}

/**
 * The principals a project lets its work packages be assigned to, keyed by the project's own API
 * address — the shape `GET /api/v3/capabilities` answers in once it is folded by
 * `readProjectAssignables`.
 */
export type PlannerProjectAssignables = Record<string, string[]>;

/** How far either side of the gesture a lane's shading reaches, in months. */
const LANE_SHADE_MONTHS = 1;

/**
 * A date moved by whole months, clamped to the last day of the month it lands in.
 *
 * The replaced planner shifted the range with `moment().subtract(1, 'month')` and
 * `moment().add(1, 'month')`, which clamps the same way: 31 March less a month is 28 or 29 February,
 * not 3 March, which is what `Date#setMonth` would produce.
 */
function shiftMonths(date:Date, months:number):Date {
  const shifted = new Date(date.getTime());
  const dayOfMonth = shifted.getDate();

  shifted.setDate(1);
  shifted.setMonth(shifted.getMonth() + months);

  const lastDayOfMonth = new Date(shifted.getFullYear(), shifted.getMonth() + 1, 0).getDate();

  shifted.setDate(Math.min(dayOfMonth, lastDayOfMonth));

  return shifted;
}

/**
 * The range one lane's shading spans: a month either side of the moment the drag started.
 *
 * A single wide event rather than one per visible day, which is what the replaced planner added: the
 * shading is a statement about the lane, and it must not depend on how far the timeline happens to
 * scroll while the card is under the pointer.
 */
export function unassignableLaneRange(now:Date = new Date()):{ start:Date; end:Date } {
  return {
    start: shiftMonths(now, -LANE_SHADE_MONTHS),
    end: shiftMonths(now, LANE_SHADE_MONTHS),
  };
}

/**
 * The lanes to shade for a dragged work package: those whose principal the project's assignable list
 * does not name.
 *
 * An absent list is read the way the replaced planner read it — nothing is known to be assignable, so
 * every lane is marked — while an empty one means the same thing for the same reason. A caller that
 * could reach no list at all says so by not calling this at all.
 */
export function unassignableLanePrincipalHrefs(options:{
  principalHrefs:string[];
  assignable?:string[];
}):string[] {
  const { principalHrefs, assignable } = options;

  return principalHrefs.filter((href) => assignable?.includes(href) !== true);
}

/**
 * Mark the lanes a dragged work package cannot be moved to, one background event per lane on the
 * shading source every other background event uses.
 */
export function addUnassignableLaneBackgrounds(
  calendar:PlannerCalendarHandle,
  options:{ principalHrefs:string[]; now?:Date },
):void {
  const { start, end } = unassignableLaneRange(options.now);

  options.principalHrefs.forEach((resourceId) => {
    calendar.addEvent({ start, end, resourceId }, PLANNER_BACKGROUND_SOURCE_ID);
  });
}
