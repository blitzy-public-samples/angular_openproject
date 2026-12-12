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

import * as loadingSkeletonModule from './loadingSkeletonData';
import {
  PLANNER_SKELETON_SOURCE_ID,
  createSkeletonEvents,
  isSkeletonEventId,
  isSkeletonResourceId,
  skeletonResources,
} from './loadingSkeletonData';

const ISO_CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Expected day strings derived with plain `Date` arithmetic rather than the module's own helper,
 * so a defect in that helper cannot hide behind an identical call. The local-time constructor
 * keeps the expected calendar day independent of the browser's time zone.
 */
function localCalendarDay(base:Date, offsetInDays:number):string {
  const shifted = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offsetInDays);

  return [
    String(shifted.getFullYear()).padStart(4, '0'),
    String(shifted.getMonth() + 1).padStart(2, '0'),
    String(shifted.getDate()).padStart(2, '0'),
  ].join('-');
}

describe('Team planner loading skeleton data', () => {
  describe('placeholder resources', () => {
    it('provides three resources with an empty title and a self referencing href', () => {
      expect(skeletonResources).toHaveLength(3);
      expect(skeletonResources.map((resource) => resource.id)).toEqual([
        'skeleton-resource-1',
        'skeleton-resource-2',
        'skeleton-resource-3',
      ]);
      expect(skeletonResources.map((resource) => resource.title)).toEqual(['', '', '']);
      expect(skeletonResources.map((resource) => resource.href)).toEqual(skeletonResources.map((resource) => resource.id));
    });

    it('names the placeholder event source the planner removes once loaded', () => {
      expect(PLANNER_SKELETON_SOURCE_ID).toBe('skeleton');
    });
  });

  describe('createSkeletonEvents', () => {
    const now = new Date(2025, 0, 15, 13, 45);

    it('spans the three placeholder events around the passed day', () => {
      const events = createSkeletonEvents(now).map(({ id, resourceId, start, end, extendedProps }) => ({
        id,
        resourceId,
        start,
        end,
        viewBox: extendedProps.viewBox,
      }));

      expect(events).toEqual([
        {
          id: 'skeleton-1',
          resourceId: 'skeleton-resource-1',
          start: '2025-01-14',
          end: '2025-01-16',
          viewBox: '0 0 800 80',
        },
        {
          id: 'skeleton-2',
          resourceId: 'skeleton-resource-2',
          start: '2025-01-12',
          end: '2025-01-15',
          viewBox: '0 0 1200 80',
        },
        {
          id: 'skeleton-3',
          resourceId: 'skeleton-resource-3',
          start: '2025-01-15',
          end: '2025-01-18',
          viewBox: '0 0 1200 80',
        },
      ]);
    });

    it('carries the ported placeholder styling and fixed interaction flags', () => {
      const events = createSkeletonEvents(new Date('2024-06-12T12:00:00Z'));

      expect(events.map((event) => event.id)).toEqual(['skeleton-1', 'skeleton-2', 'skeleton-3']);
      events.forEach((event) => {
        expect(event).toMatchObject({
          title: '',
          allDay: true,
          editable: false,
          eventStartEditable: false,
          eventDurationEditable: false,
          backgroundColor: '#FFFFFF',
          borderColor: '#FFFFFF',
        });
      });
    });

    it('anchors each placeholder to calendar days around the given instant', () => {
      const fixedInstant = new Date('2024-06-12T12:00:00Z');
      const [first, second, third] = createSkeletonEvents(fixedInstant);

      expect([first.start, first.end]).toEqual([localCalendarDay(fixedInstant, -1), localCalendarDay(fixedInstant, 1)]);
      expect([second.start, second.end]).toEqual([localCalendarDay(fixedInstant, -3), localCalendarDay(fixedInstant, 0)]);
      expect([third.start, third.end]).toEqual([localCalendarDay(fixedInstant, 0), localCalendarDay(fixedInstant, 3)]);
    });

    it('formats every boundary as a plain YYYY-MM-DD calendar day', () => {
      createSkeletonEvents(new Date(2024, 5, 12, 12, 0, 0)).forEach(({ start, end }) => {
        expect(start).toMatch(ISO_CALENDAR_DAY);
        expect(end).toMatch(ISO_CALENDAR_DAY);
      });
    });

    it.each<{ label:string; now:Date; oneDayBefore:string; threeDaysBefore:string; threeDaysAfter:string }>([
      {
        label: 'a month rollover',
        now: new Date(2025, 2, 1, 8, 0),
        oneDayBefore: '2025-02-28',
        threeDaysBefore: '2025-02-26',
        threeDaysAfter: '2025-03-04',
      },
      {
        label: 'a year rollover',
        now: new Date(2026, 0, 1, 8, 0),
        oneDayBefore: '2025-12-31',
        threeDaysBefore: '2025-12-29',
        threeDaysAfter: '2026-01-04',
      },
      {
        label: 'a leap day',
        now: new Date(2024, 1, 29, 23, 59),
        oneDayBefore: '2024-02-28',
        threeDaysBefore: '2024-02-26',
        threeDaysAfter: '2024-03-03',
      },
    ])('counts whole calendar days across $label', ({ now: fixedNow, oneDayBefore, threeDaysBefore, threeDaysAfter }) => {
      const [first, second, third] = createSkeletonEvents(fixedNow);

      expect(first.start).toBe(oneDayBefore);
      expect(second.start).toBe(threeDaysBefore);
      expect(third.end).toBe(threeDaysAfter);
    });

    it('ignores the time of day of the passed moment', () => {
      const startOfDay = createSkeletonEvents(new Date(2025, 0, 15, 0, 0, 0));
      const endOfDay = createSkeletonEvents(new Date(2025, 0, 15, 23, 59, 59));

      expect(endOfDay).toEqual(startOfDay);
    });

    it('does not mutate the passed date', () => {
      const fixedNow = new Date(2025, 0, 15, 13, 45);
      const snapshot = fixedNow.getTime();

      createSkeletonEvents(fixedNow);

      expect(fixedNow.getTime()).toBe(snapshot);
    });

    it('builds a fresh, deep equal array on every call', () => {
      const fixedNow = new Date(2025, 0, 15, 13, 45);
      const snapshot = fixedNow.getTime();

      const first = createSkeletonEvents(fixedNow);
      const second = createSkeletonEvents(fixedNow);

      expect(second).toEqual(first);
      expect(second).not.toBe(first);
      expect(second[0]).not.toBe(first[0]);
      expect(second[2]).not.toBe(first[2]);
      expect(fixedNow.getTime()).toBe(snapshot);
    });

    it('rejects an invalid date rather than building an unrenderable placeholder', () => {
      expect(() => createSkeletonEvents(new Date(Number.NaN))).toThrow(RangeError);
    });
  });

  describe('skeleton id predicates', () => {
    it.each<{ id:string|undefined|null; expected:boolean }>([
      { id: 'skeleton-1', expected: true },
      { id: 'skeleton-2', expected: true },
      { id: 'skeleton-3', expected: true },
      { id: 'skeleton-42', expected: true },
      { id: 'skeleton-resource-2', expected: true },
      { id: 'skeleton', expected: false },
      { id: 'work-package-1', expected: false },
      { id: 'work-42', expected: false },
      { id: '', expected: false },
      { id: undefined, expected: false },
      { id: null, expected: false },
    ])('isSkeletonEventId($id) is $expected', ({ id, expected }) => {
      expect(isSkeletonEventId(id)).toBe(expected);
    });

    it.each<{ id:string|undefined|null; expected:boolean }>([
      { id: 'skeleton-resource-1', expected: true },
      { id: 'skeleton-resource-2', expected: true },
      { id: 'skeleton-resource-3', expected: true },
      { id: 'skeleton-1', expected: true },
      { id: 'skeleton', expected: true },
      { id: 'skeleton-anything', expected: true },
      { id: 'principal-7', expected: false },
      { id: 'work-42', expected: false },
      { id: '', expected: false },
      { id: undefined, expected: false },
      { id: null, expected: false },
    ])('isSkeletonResourceId($id) is $expected', ({ id, expected }) => {
      expect(isSkeletonResourceId(id)).toBe(expected);
    });

    it('recognises every event and resource it creates', () => {
      createSkeletonEvents(new Date(2025, 0, 15)).forEach((event) => {
        expect(isSkeletonEventId(event.id)).toBe(true);
        expect(isSkeletonResourceId(event.resourceId)).toBe(true);
      });
    });
  });

  describe('module boundary', () => {
    afterEach(() => {
      // Spec files share one browser page, so a stub must never outlive this block.
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it('reaches no network, storage or cookie while producing the placeholder', () => {
      const fetchSpy = vi.fn();
      // Spies on the prototype write paths cover every web storage instance without either being
      // named in this tree, and both cookie accessors cover the cookie jar the same way.
      const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
      const removeItemSpy = vi.spyOn(Storage.prototype, 'removeItem');
      const clearSpy = vi.spyOn(Storage.prototype, 'clear');
      const cookieReadSpy = vi.spyOn(Document.prototype, 'cookie', 'get');
      const cookieWriteSpy = vi.spyOn(Document.prototype, 'cookie', 'set');

      vi.stubGlobal('fetch', fetchSpy);

      const events = createSkeletonEvents(new Date(2024, 5, 12, 12, 0, 0));

      expect(events.every((event) => isSkeletonEventId(event.id) && isSkeletonResourceId(event.resourceId))).toBe(true);
      expect(skeletonResources.every((resource) => isSkeletonResourceId(resource.id))).toBe(true);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(setItemSpy).not.toHaveBeenCalled();
      expect(removeItemSpy).not.toHaveBeenCalled();
      expect(clearSpy).not.toHaveBeenCalled();
      expect(cookieReadSpy).not.toHaveBeenCalled();
      expect(cookieWriteSpy).not.toHaveBeenCalled();
    });

    it('exposes exactly the documented runtime surface', () => {
      expect(Object.keys(loadingSkeletonModule).sort()).toEqual([
        'PLANNER_SKELETON_SOURCE_ID',
        'createSkeletonEvents',
        'isSkeletonEventId',
        'isSkeletonResourceId',
        'skeletonResources',
      ]);
    });
  });
});
