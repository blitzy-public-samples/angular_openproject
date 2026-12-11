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
 * Shading of the planner timeline during a drag. Two sets share the one background source, so the
 * gesture's end takes both away at once: the days nobody works, and the lanes of the principals the
 * dragged work package cannot be moved to. The helpers below hold no state of their own.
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

export interface PlannerLaneBackgroundEvent {
  start:Date;
  end:Date;
  resourceId:string;
}

/** The slice of a FullCalendar `Calendar` these helpers drive: structural, so a spec can pass a fake. */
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
  getEventSourceById?(id:string):{ remove():void } | null;
  addEventSource?(source:PlannerBackgroundEventSource):void;
}

function formatDay(date:Date):string {
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');

  return `${date.getFullYear()}-${month}-${day}`;
}

// `setDate` keeps the local wall-clock time across a DST change, so consecutive days stay a day apart.
function addDays(date:Date, days:number):Date {
  const copy = new Date(date.getTime());
  copy.setDate(copy.getDate() + days);

  return copy;
}

// FullCalendar reads `end` as exclusive, so each event spans exactly the one day it shades.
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

// The shading is the source's whole content, so the source goes as a unit and the empty descriptor is
// registered again; removing the single events is the fallback for a calendar that names no sources.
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

export type PlannerProjectAssignables = Record<string, string[]>;

const LANE_SHADE_MONTHS = 1;

// `setMonth` alone overflows the end of a short month — 31 March less a month becomes 3 March — so the
// day is clamped to the last day of the month the shift lands in.
function shiftMonths(date:Date, months:number):Date {
  const shifted = new Date(date.getTime());
  const dayOfMonth = shifted.getDate();

  shifted.setDate(1);
  shifted.setMonth(shifted.getMonth() + months);

  const lastDayOfMonth = new Date(shifted.getFullYear(), shifted.getMonth() + 1, 0).getDate();

  shifted.setDate(Math.min(dayOfMonth, lastDayOfMonth));

  return shifted;
}

// One wide event per lane, not one per visible day, so the shading does not depend on the timeline's scroll.
export function unassignableLaneRange(now:Date = new Date()):{ start:Date; end:Date } {
  return {
    start: shiftMonths(now, -LANE_SHADE_MONTHS),
    end: shiftMonths(now, LANE_SHADE_MONTHS),
  };
}

// An absent list means nothing is known to be assignable, so every lane is marked.
export function unassignableLanePrincipalHrefs(options:{
  principalHrefs:string[];
  assignable?:string[];
}):string[] {
  const { principalHrefs, assignable } = options;

  return principalHrefs.filter((href) => assignable?.includes(href) !== true);
}

export function addUnassignableLaneBackgrounds(
  calendar:PlannerCalendarHandle,
  options:{ principalHrefs:string[]; now?:Date },
):void {
  const { start, end } = unassignableLaneRange(options.now);

  options.principalHrefs.forEach((resourceId) => {
    calendar.addEvent({ start, end, resourceId }, PLANNER_BACKGROUND_SOURCE_ID);
  });
}
