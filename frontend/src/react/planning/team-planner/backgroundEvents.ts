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
 * Shading of non-working days in the Team Planner timeline.
 *
 * The days are added to FullCalendar as all-day background events on a dedicated source, so that a
 * drag or a resize can reveal them and take them away again without touching any other event. Only
 * this set lives here: the second background set, which marks the lanes a dragged work package
 * cannot move to, depends on the assignable principals of each project and is built by the planner
 * component instead.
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
 * The slice of a FullCalendar `Calendar` these helpers drive. Structural on purpose: the planner
 * passes its real calendar instance, and specs pass a fake without pulling FullCalendar in.
 */
export interface PlannerCalendarHandle {
  view:{
    activeStart:Date;
    activeEnd:Date;
  };
  addEvent(event:PlannerBackgroundDay, sourceId:string):void;
  getEvents():{
    source?:{ id?:string } | null;
    remove():void;
  }[];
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

export function removeBackgroundEvents(calendar:PlannerCalendarHandle):void {
  calendar
    .getEvents()
    .filter((event) => event.source?.id === PLANNER_BACKGROUND_SOURCE_ID)
    .forEach((event) => {
      event.remove();
    });
}
