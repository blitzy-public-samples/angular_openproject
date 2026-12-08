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
  PLANNER_BACKGROUND_SOURCE_ID,
  addBackgroundEvents,
  buildBackgroundDays,
  plannerBackgroundEventSource,
  removeBackgroundEvents,
  type PlannerBackgroundDay,
  type PlannerCalendarHandle,
} from './backgroundEvents';

const isWeekend = (date:Date):boolean => date.getDay() === 0 || date.getDay() === 6;

interface FakeEvent {
  source?:{ id?:string } | null;
  remove:() => void;
}

interface FakeCalendar extends PlannerCalendarHandle {
  added:{ event:PlannerBackgroundDay; sourceId:string }[];
}

function fakeCalendar(activeStart:Date, activeEnd:Date, events:FakeEvent[] = []):FakeCalendar {
  const added:{ event:PlannerBackgroundDay; sourceId:string }[] = [];

  return {
    added,
    view: { activeStart, activeEnd },
    addEvent(event, sourceId) {
      added.push({ event: { ...event }, sourceId });
    },
    getEvents() {
      return events;
    },
  };
}

// Local-time constructors keep the expected day strings independent of the browser's time zone.
const march2024 = (day:number):Date => new Date(2024, 2, day);

describe('plannerBackgroundEventSource', () => {
  it('keeps the source descriptor of the Angular planner', () => {
    expect(PLANNER_BACKGROUND_SOURCE_ID).toBe('background');
    expect(plannerBackgroundEventSource).toEqual({
      events: [],
      id: 'background',
      color: 'red',
      textColor: 'white',
      display: 'background',
      editable: false,
    });
  });
});

describe('buildBackgroundDays', () => {
  it('returns no days for an empty window', () => {
    const start = march2024(1);

    expect(buildBackgroundDays({ start, end: start, isNonWorkingDay: isWeekend })).toEqual([]);
  });

  it('returns no days when every day of the window is a working day', () => {
    const days = buildBackgroundDays({
      start: march2024(4),
      end: march2024(9),
      isNonWorkingDay: () => false,
    });

    expect(days).toEqual([]);
  });

  it('returns one entry per non-working day, in ascending order', () => {
    const days = buildBackgroundDays({
      start: march2024(1),
      end: march2024(5),
      isNonWorkingDay: isWeekend,
    });

    expect(days).toEqual([
      { start: '2024-03-02', end: '2024-03-03' },
      { start: '2024-03-03', end: '2024-03-04' },
    ]);
  });

  it('formats days zero padded and steps over a month boundary', () => {
    const days = buildBackgroundDays({
      start: march2024(30),
      end: new Date(2024, 3, 2),
      isNonWorkingDay: isWeekend,
    });

    expect(days).toEqual([
      { start: '2024-03-30', end: '2024-03-31' },
      { start: '2024-03-31', end: '2024-04-01' },
    ]);
  });

  it('leaves the window it is given untouched', () => {
    const start = march2024(1);
    const end = march2024(5);
    const startTime = start.getTime();
    const endTime = end.getTime();

    buildBackgroundDays({ start, end, isNonWorkingDay: isWeekend });

    expect(start.getTime()).toBe(startTime);
    expect(end.getTime()).toBe(endTime);
  });
});

describe('addBackgroundEvents', () => {
  it('adds every non-working day of the visible window to the background source', () => {
    const calendar = fakeCalendar(march2024(1), march2024(5));

    addBackgroundEvents(calendar, isWeekend);

    expect(calendar.added).toEqual([
      { event: { start: '2024-03-02', end: '2024-03-03' }, sourceId: PLANNER_BACKGROUND_SOURCE_ID },
      { event: { start: '2024-03-03', end: '2024-03-04' }, sourceId: PLANNER_BACKGROUND_SOURCE_ID },
    ]);
  });

  it('adds nothing when the visible window holds no non-working day', () => {
    const calendar = fakeCalendar(march2024(4), march2024(9));

    addBackgroundEvents(calendar, isWeekend);

    expect(calendar.added).toEqual([]);
  });
});

describe('removeBackgroundEvents', () => {
  it('removes only the events of the background source', () => {
    const removed:string[] = [];
    const event = (source?:{ id?:string } | null) => ({
      source,
      remove: () => {
        removed.push(source?.id ?? 'no-source');
      },
    });

    const calendar = fakeCalendar(march2024(1), march2024(5), [
      event({ id: PLANNER_BACKGROUND_SOURCE_ID }),
      event({ id: 'work_packages' }),
      event({ id: PLANNER_BACKGROUND_SOURCE_ID }),
      event({ id: 'skeleton' }),
      event(null),
      event(),
    ]);

    removeBackgroundEvents(calendar);

    expect(removed).toEqual([PLANNER_BACKGROUND_SOURCE_ID, PLANNER_BACKGROUND_SOURCE_ID]);
  });

  it('does nothing when the calendar holds no events', () => {
    const calendar = fakeCalendar(march2024(1), march2024(5));

    expect(() => removeBackgroundEvents(calendar)).not.toThrow();
  });
});
