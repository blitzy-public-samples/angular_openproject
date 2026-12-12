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
  afterEach, describe, expect, it, vi,
} from 'vitest';
import type { Mock } from 'vitest';
import {
  PLANNER_BACKGROUND_SOURCE_ID,
  addBackgroundEvents,
  addUnassignableLaneBackgrounds,
  buildBackgroundDays,
  plannerBackgroundEventSource,
  removeBackgroundEvents,
  unassignableLanePrincipalHrefs,
  unassignableLaneRange,
  type PlannerBackgroundDay,
  type PlannerBackgroundEventSource,
  type PlannerCalendarHandle,
  type PlannerLaneBackgroundEvent,
} from './backgroundEvents';

const isWeekend = (date:Date):boolean => date.getDay() === 0 || date.getDay() === 6;

interface FakeEvent {
  source?:{ id?:string } | null;
  remove:() => void;
}

type FakeAddEvent = (event:PlannerBackgroundDay|PlannerLaneBackgroundEvent, sourceId:string) => void;

interface FakeCalendar extends PlannerCalendarHandle {
  addEvent:Mock<FakeAddEvent>;
}

function fakeCalendar(activeStart:Date, activeEnd:Date, events:FakeEvent[] = []):FakeCalendar {
  return {
    view: { activeStart, activeEnd },
    addEvent: vi.fn<FakeAddEvent>(),
    getEvents: () => events,
  };
}

interface SeededEvent extends FakeEvent {
  remove:Mock<() => void>;
}

/**
 * FullCalendar drops a removed event from the list `getEvents()` returns, so each seeded event
 * takes itself out of the shared list. That keeps "nothing is left behind" a real assertion
 * instead of one the fake would satisfy for free.
 */
function seededEvent(source:{ id?:string } | null | undefined, events:SeededEvent[]):SeededEvent {
  const event:SeededEvent = { source, remove: vi.fn<() => void>() };

  event.remove.mockImplementation(() => {
    const index = events.indexOf(event);

    if (index !== -1) {
      events.splice(index, 1);
    }
  });

  return event;
}

function seededCalendar(
  activeStart:Date,
  activeEnd:Date,
  sources:({ id?:string } | null | undefined)[],
):{ calendar:FakeCalendar; events:SeededEvent[] } {
  const events:SeededEvent[] = [];

  sources.forEach((source) => {
    events.push(seededEvent(source, events));
  });

  return { calendar: fakeCalendar(activeStart, activeEnd, events), events };
}

// Local-time constructors keep the expected day strings independent of the browser's time zone.
const march2024 = (day:number):Date => new Date(2024, 2, day);
const june2024 = (day:number):Date => new Date(2024, 5, day);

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

  it('shades only the weekend of a full planner week', () => {
    const days = buildBackgroundDays({
      start: june2024(10),
      end: june2024(17),
      isNonWorkingDay: isWeekend,
    });

    expect(days).toEqual([
      { start: '2024-06-15', end: '2024-06-16' },
      { start: '2024-06-16', end: '2024-06-17' },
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
  it('adds one event per non-working day to the background source', () => {
    const calendar = fakeCalendar(march2024(1), march2024(5));

    addBackgroundEvents(calendar, isWeekend);

    expect(calendar.addEvent).toHaveBeenCalledTimes(2);
    expect(calendar.addEvent.mock.calls).toEqual([
      [{ start: '2024-03-02', end: '2024-03-03' }, 'background'],
      [{ start: '2024-03-03', end: '2024-03-04' }, 'background'],
    ]);
  });

  it('passes the days buildBackgroundDays produces, as a fresh object per day', () => {
    const start = march2024(1);
    const end = march2024(5);
    const calendar = fakeCalendar(start, end);

    addBackgroundEvents(calendar, isWeekend);

    const [firstCall, secondCall] = calendar.addEvent.mock.calls;

    expect([firstCall[0], secondCall[0]]).toEqual(buildBackgroundDays({ start, end, isNonWorkingDay: isWeekend }));
    expect(firstCall[0]).not.toBe(secondCall[0]);
  });

  it('adds nothing when the visible window holds no non-working day', () => {
    const calendar = fakeCalendar(march2024(4), march2024(9));

    addBackgroundEvents(calendar, isWeekend);

    expect(calendar.addEvent).not.toHaveBeenCalled();
  });
});

describe('removeBackgroundEvents', () => {
  it('removes only the events of the background source', () => {
    const { calendar, events } = seededCalendar(march2024(1), march2024(5), [
      { id: PLANNER_BACKGROUND_SOURCE_ID },
      { id: 'work_packages' },
      { id: PLANNER_BACKGROUND_SOURCE_ID },
    ]);
    const [firstBackground, workPackage, secondBackground] = events;

    removeBackgroundEvents(calendar);

    expect(firstBackground.remove).toHaveBeenCalledTimes(1);
    expect(secondBackground.remove).toHaveBeenCalledTimes(1);
    expect(workPackage.remove).not.toHaveBeenCalled();
    expect(events).toHaveLength(1);
    expect(events[0]).toBe(workPackage);
  });

  it('leaves nothing behind when every event belongs to the background source', () => {
    const { calendar, events } = seededCalendar(march2024(1), march2024(5), [
      { id: PLANNER_BACKGROUND_SOURCE_ID },
      { id: PLANNER_BACKGROUND_SOURCE_ID },
    ]);

    removeBackgroundEvents(calendar);

    expect(events).toEqual([]);
  });

  it('takes the shading source off the calendar as a unit when the calendar names its sources', () => {
    const sourceRemove = vi.fn<() => void>();
    const addEventSource = vi.fn<(source:PlannerBackgroundEventSource) => void>();
    const calendar:PlannerCalendarHandle = {
      view: { activeStart: march2024(1), activeEnd: march2024(5) },
      addEvent: vi.fn(),
      getEvents: () => [],
      getEventSourceById: () => ({ remove: sourceRemove }),
      addEventSource,
    };

    removeBackgroundEvents(calendar);

    // A gesture's shading is the whole content of that source, so the source is what the release takes
    // off the calendar, and the empty descriptor is registered again for the next gesture.
    expect(sourceRemove).toHaveBeenCalledTimes(1);
    expect(addEventSource).toHaveBeenCalledWith(plannerBackgroundEventSource);
  });

  it('asks for the source every background event is added to, by its id', () => {
    const requested:string[] = [];
    const calendar:PlannerCalendarHandle = {
      view: { activeStart: march2024(1), activeEnd: march2024(5) },
      addEvent: vi.fn(),
      getEvents: () => [],
      getEventSourceById: (id:string) => {
        requested.push(id);

        return null;
      },
    };

    removeBackgroundEvents(calendar);

    expect(requested).toEqual([PLANNER_BACKGROUND_SOURCE_ID]);
  });

  it('tolerates events without a source and without a source id', () => {    const { calendar, events } = seededCalendar(march2024(1), march2024(5), [null, {}, undefined]);

    expect(() => removeBackgroundEvents(calendar)).not.toThrow();

    expect(events).toHaveLength(3);
    events.forEach((event) => {
      expect(event.remove).not.toHaveBeenCalled();
    });
  });

  it('does nothing when the calendar holds no events', () => {
    const { calendar, events } = seededCalendar(march2024(1), march2024(5), []);

    expect(() => removeBackgroundEvents(calendar)).not.toThrow();
    expect(events).toEqual([]);
  });
});

describe('unassignableLaneRange', () => {
  it('spans a month either side of the gesture', () => {
    const range = unassignableLaneRange(new Date(2024, 5, 15, 10, 30));

    expect(range.start).toEqual(new Date(2024, 4, 15, 10, 30));
    expect(range.end).toEqual(new Date(2024, 6, 15, 10, 30));
  });

  it('clamps to the last day of the month it lands in, as the replaced planner did', () => {
    const range = unassignableLaneRange(new Date(2024, 2, 31, 9, 0));

    expect(range.start).toEqual(new Date(2024, 1, 29, 9, 0));
    expect(range.end).toEqual(new Date(2024, 3, 30, 9, 0));
  });

  it('crosses the year boundary in both directions', () => {
    const range = unassignableLaneRange(new Date(2024, 0, 10, 8, 0));

    expect(range.start).toEqual(new Date(2023, 11, 10, 8, 0));
    expect(range.end).toEqual(new Date(2024, 1, 10, 8, 0));
  });

  it('leaves the moment it was given untouched', () => {
    const now = new Date(2024, 5, 15, 10, 30);
    const before = now.getTime();

    unassignableLaneRange(now);

    expect(now.getTime()).toBe(before);
  });
});

describe('unassignableLanePrincipalHrefs', () => {
  const ADA = '/api/v3/users/7';
  const GRACE = '/api/v3/users/8';

  it('names every lane whose principal the project does not list as assignable', () => {
    expect(unassignableLanePrincipalHrefs({
      principalHrefs: [ADA, GRACE],
      assignable: [ADA],
    })).toEqual([GRACE]);
  });

  it('names no lane when every principal may be assigned', () => {
    expect(unassignableLanePrincipalHrefs({
      principalHrefs: [ADA, GRACE],
      assignable: [GRACE, ADA],
    })).toEqual([]);
  });

  it('names every lane when the project lists nobody as assignable', () => {
    expect(unassignableLanePrincipalHrefs({
      principalHrefs: [ADA, GRACE],
      assignable: [],
    })).toEqual([ADA, GRACE]);
  });

  it('names every lane when no list was stated for the project', () => {
    expect(unassignableLanePrincipalHrefs({ principalHrefs: [ADA, GRACE] })).toEqual([ADA, GRACE]);
  });

  it('keeps the order of the lanes it was given', () => {
    expect(unassignableLanePrincipalHrefs({
      principalHrefs: [GRACE, ADA],
      assignable: [],
    })).toEqual([GRACE, ADA]);
  });
});

describe('addUnassignableLaneBackgrounds', () => {
  it('adds one lane-wide event per lane, on the source every other background event uses', () => {
    const calendar = fakeCalendar(march2024(1), march2024(5));
    const now = new Date(2024, 5, 15, 10, 30);

    addUnassignableLaneBackgrounds(calendar, {
      principalHrefs: ['/api/v3/users/7', '/api/v3/users/8'],
      now,
    });

    expect(calendar.addEvent.mock.calls).toEqual([
      [{ start: new Date(2024, 4, 15, 10, 30), end: new Date(2024, 6, 15, 10, 30), resourceId: '/api/v3/users/7' }, 'background'],
      [{ start: new Date(2024, 4, 15, 10, 30), end: new Date(2024, 6, 15, 10, 30), resourceId: '/api/v3/users/8' }, 'background'],
    ]);
  });

  it('adds nothing when every lane may take the dragged work package', () => {
    const calendar = fakeCalendar(march2024(1), march2024(5));

    addUnassignableLaneBackgrounds(calendar, { principalHrefs: [], now: new Date(2024, 5, 15) });

    expect(calendar.addEvent).not.toHaveBeenCalled();
  });

  it('adds lane events on the source the release empties', () => {
    const events:SeededEvent[] = [];
    const calendar:FakeCalendar = {
      view: { activeStart: march2024(1), activeEnd: march2024(5) },
      addEvent: vi.fn<FakeAddEvent>((_event, sourceId) => {
        events.push(seededEvent({ id: sourceId }, events));
      }),
      getEvents: () => events,
    };

    addUnassignableLaneBackgrounds(calendar, {
      principalHrefs: ['/api/v3/users/7'],
      now: new Date(2024, 5, 15),
    });

    expect(events).toHaveLength(1);

    // The release removes every event of the shading source, which is what takes these away too.
    removeBackgroundEvents(calendar);

    expect(events).toEqual([]);
  });
});

describe('planner background events side effects', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('neither reaches the network, writes storage nor touches the document', () => {
    const fetchSpy = vi.fn();
    // Spies on the prototype write paths cover every web storage instance without either being
    // named in this tree, and both cookie accessors cover the cookie jar the same way.
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const removeItemSpy = vi.spyOn(Storage.prototype, 'removeItem');
    const clearSpy = vi.spyOn(Storage.prototype, 'clear');
    const cookieReadSpy = vi.spyOn(Document.prototype, 'cookie', 'get');
    const cookieWriteSpy = vi.spyOn(Document.prototype, 'cookie', 'set');
    const childElementCountBefore = document.body.childElementCount;
    const { calendar, events } = seededCalendar(march2024(1), march2024(5), [
      { id: PLANNER_BACKGROUND_SOURCE_ID },
      { id: 'work_packages' },
    ]);

    vi.stubGlobal('fetch', fetchSpy);

    addBackgroundEvents(calendar, isWeekend);
    removeBackgroundEvents(calendar);

    // Without this the assertions below would hold for helpers that did nothing at all.
    expect(calendar.addEvent).toHaveBeenCalled();
    expect(events).toHaveLength(1);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(setItemSpy).not.toHaveBeenCalled();
    expect(removeItemSpy).not.toHaveBeenCalled();
    expect(clearSpy).not.toHaveBeenCalled();
    expect(cookieReadSpy).not.toHaveBeenCalled();
    expect(cookieWriteSpy).not.toHaveBeenCalled();
    expect(document.body.childElementCount).toBe(childElementCountBefore);
  });
});

describe('background events module surface', () => {
  it('exposes exactly the documented runtime names', async () => {
    const backgroundEventsModule = await import('./backgroundEvents');

    expect(Object.keys(backgroundEventsModule).sort()).toEqual([
      'PLANNER_BACKGROUND_SOURCE_ID',
      'addBackgroundEvents',
      'addUnassignableLaneBackgrounds',
      'buildBackgroundDays',
      'plannerBackgroundEventSource',
      'removeBackgroundEvents',
      'unassignableLanePrincipalHrefs',
      'unassignableLaneRange',
    ]);
  });
});
