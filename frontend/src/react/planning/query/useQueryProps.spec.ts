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

import { act, renderHook } from '@testing-library/react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import {
  MAX_DISPLAYED,
  collectionQueryProps,
  dateFilter,
  defaultQueryProps,
  parseQueryProps,
  queryParamsFromProps,
  queryPropsChecksum,
  replaceDatesInterval,
  saveButtonVisible,
  serializeQueryProps,
  useSaveButtonVisible,
} from './useQueryProps';
import type { QueryProps, QueryPropsFilter } from './useQueryProps';

const CALENDAR_PATH = '/projects/demo/calendars/7';

/** A payload as a saved query writes it: columns, sort, two filters, pagination. */
const SAVED_PROPS = '{"c":["id","subject"],"t":"id:asc","f":[{"n":"status","o":"*","v":[]},{"n":"datesInterval","o":"<>d","v":["2026-01-05","2026-01-11"]}],"dr":"cards","hi":false,"pp":500,"pa":1}';

/** A payload the format wrote before the filter list moved into `f`. */
const LEGACY_PROPS = '[{"n":"search","o":"**","v":["roadmap"]},{"n":"status","o":"o","v":["1"]}]';

function goTo(location:string):void {
  window.history.replaceState({}, '', location);
}

describe('useQueryProps', () => {
  let hrefBefore:string;

  beforeEach(() => {
    // Every case of the hook drives the real location, and all specs share one page.
    hrefBefore = window.location.href;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, '', hrefBefore);
  });

  describe('parseQueryProps', () => {
    it('reads the object form with its keys in the order the payload wrote them', () => {
      const props = parseQueryProps(SAVED_PROPS);

      expect(props).toEqual({
        c: ['id', 'subject'],
        t: 'id:asc',
        f: [
          { n: 'status', o: '*', v: [] },
          { n: 'datesInterval', o: '<>d', v: ['2026-01-05', '2026-01-11'] },
        ],
        dr: 'cards',
        hi: false,
        pp: 500,
        pa: 1,
      });
      expect(Object.keys(props!)).toEqual(['c', 't', 'f', 'dr', 'hi', 'pp', 'pa']);
    });

    it('keeps a key this version does not know about', () => {
      const props = parseQueryProps('{"c":["id"],"futureSetting":{"nested":true},"f":[]}');

      expect(props).toEqual({ c: ['id'], futureSetting: { nested: true }, f: [] });
      expect(Object.keys(props!)).toEqual(['c', 'futureSetting', 'f']);
    });

    it('reads a bare array as the legacy filter list', () => {
      expect(parseQueryProps(LEGACY_PROPS)).toEqual({
        f: [
          { n: 'search', o: '**', v: ['roadmap'] },
          { n: 'status', o: 'o', v: ['1'] },
        ],
      });
    });

    it('wraps a scalar filter value into a list', () => {
      expect(parseQueryProps('{"f":[{"n":"status","o":"*","v":"1"}]}')).toEqual({
        f: [{ n: 'status', o: '*', v: ['1'] }],
      });
    });

    it('keeps a filter that carries no values without them', () => {
      const props = parseQueryProps('{"f":[{"n":"status","o":"!*"}]}');

      expect(props?.f?.[0].v).toBeUndefined();
      expect(serializeQueryProps(props!)).toBe('{"f":[{"n":"status","o":"!*"}]}');
    });

    it('parses a percent-encoded payload exactly like the decoded one', () => {
      const encoded = encodeURIComponent(SAVED_PROPS);

      expect(parseQueryProps(encoded)).toEqual(parseQueryProps(SAVED_PROPS));
    });

    it('accepts leading and trailing whitespace', () => {
      expect(parseQueryProps(`  ${SAVED_PROPS}\n`)).toEqual(parseQueryProps(SAVED_PROPS));
    });

    it('treats an absent payload as no props', () => {
      expect(parseQueryProps(undefined)).toBeUndefined();
      expect(parseQueryProps(null)).toBeUndefined();
      expect(parseQueryProps('')).toBeUndefined();
      expect(parseQueryProps('   ')).toBeUndefined();
    });

    it.each([
      ['a truncated object', '{'],
      ['the JSON null', 'null'],
      ['a JSON string', '"str"'],
      ['a list of numbers', '[1,2]'],
      ['a broken escape', '\\u0024'],
      ['an object without a filter list', '{"f":"status"}'],
      ['a filter without a name', '{"f":[{"o":"*","v":[]}]}'],
      ['a filter without an operator', '{"f":[{"n":"status","v":[]}]}'],
      ['columns that are not a list', '{"c":"id"}'],
      ['highlighted attributes that are not a list', '{"hla":7}'],
    ])('treats %s as absent instead of throwing', (_label, raw) => {
      expect(parseQueryProps(raw)).toBeUndefined();
    });
  });

  describe('serializeQueryProps', () => {
    it('gives a byte-identical payload back', () => {
      expect(serializeQueryProps(parseQueryProps(SAVED_PROPS)!)).toBe(SAVED_PROPS);
    });

    it('writes the legacy filter list in the object form', () => {
      expect(serializeQueryProps(parseQueryProps(LEGACY_PROPS)!))
        .toBe('{"f":[{"n":"search","o":"**","v":["roadmap"]},{"n":"status","o":"o","v":["1"]}]}');
    });

    it('hands back the keys of a newer version, in their order, untouched', () => {
      const payload = '{"c":["id"],"futureSetting":{"nested":true},"f":[{"n":"status","o":"*","v":[],"extra":7}]}';

      expect(serializeQueryProps(parseQueryProps(payload)!)).toBe(payload);
    });
  });

  describe('dateFilter', () => {
    it('builds the window filter the calendar writes', () => {
      expect(dateFilter('2026-01-05', '2026-01-11')).toEqual({
        n: 'datesInterval',
        o: '<>d',
        v: ['2026-01-05', '2026-01-11'],
      });
    });

    it('builds a filter with its own value list on every call', () => {
      const first = dateFilter('2026-01-05', '2026-01-11');
      const second = dateFilter('2026-01-05', '2026-01-11');

      expect(first).not.toBe(second);
      expect(first.v).not.toBe(second.v);
      expect(first).toEqual(second);
    });
  });

  describe('replaceDatesInterval', () => {
    it('drops every window filter and appends the new one', () => {
      const props = parseQueryProps(
        '{"c":["id"],"f":[{"n":"datesInterval","o":"<>d","v":["2026-01-05","2026-01-11"]},{"n":"status","o":"*","v":[]},{"n":"datesInterval","o":"=d","v":["2026-03-02"]},{"n":"datesInterval","o":"<>d","v":["2026-01-06","2026-01-12"]}],"pp":20,"pa":7}',
      )!;

      const replaced = replaceDatesInterval(props, '2026-02-02', '2026-02-08');

      expect(replaced.f).toEqual([
        { n: 'status', o: '*', v: [] },
        { n: 'datesInterval', o: '<>d', v: ['2026-02-02', '2026-02-08'] },
      ]);
      expect(replaced.pp).toBe(MAX_DISPLAYED);
      expect(replaced.pa).toBe(1);
    });

    it('adds the window to props that carry no filters at all', () => {
      const replaced = replaceDatesInterval({ c: ['id'] }, '2026-02-02', '2026-02-08');

      expect(replaced).toEqual({
        c: ['id'],
        pp: MAX_DISPLAYED,
        pa: 1,
        f: [{ n: 'datesInterval', o: '<>d', v: ['2026-02-02', '2026-02-08'] }],
      });
    });

    it('returns a copy and leaves the given props and filter list untouched', () => {
      const filters:QueryPropsFilter[] = [
        { n: 'status', o: '*', v: [] },
        { n: 'datesInterval', o: '<>d', v: ['2026-01-05', '2026-01-11'] },
      ];
      const props:QueryProps = { c: ['id'], f: filters };
      const before = JSON.stringify(props);

      const replaced = replaceDatesInterval(props, '2026-02-02', '2026-02-08');

      expect(replaced).not.toBe(props);
      expect(replaced.f).not.toBe(filters);
      expect(props.f).toBe(filters);
      expect(JSON.stringify(props)).toBe(before);
    });
  });

  describe('defaultQueryProps', () => {
    it('is the query the view starts from, in the order the format writes it', () => {
      const props = defaultQueryProps('2026-01-05', '2026-01-11');

      expect(props).toEqual({
        c: ['id'],
        t: 'id:asc',
        f: [
          { n: 'status', o: '*', v: [] },
          { n: 'datesInterval', o: '<>d', v: ['2026-01-05', '2026-01-11'] },
        ],
        dr: 'cards',
        hi: false,
        pp: MAX_DISPLAYED,
        pa: 1,
      });
      expect(Object.keys(props)).toEqual(['c', 't', 'f', 'dr', 'hi', 'pp', 'pa']);
    });

    it('builds a fresh object on every call', () => {
      const first = defaultQueryProps('2026-01-05', '2026-01-11');
      const second = defaultQueryProps('2026-01-05', '2026-01-11');

      expect(first).not.toBe(second);
      expect(first.f).not.toBe(second.f);
    });
  });

  describe('queryParamsFromProps', () => {
    it('maps every known key onto its parameter, in the API parameter order', () => {
      const params = queryParamsFromProps({
        c: ['id', 'subject'],
        s: true,
        t: 'id:asc,status:desc',
        g: 'status',
        f: [
          { n: 'status', o: '*', v: [] },
          { n: 'assignee', o: '%3D', v: ['7'] },
        ],
        hi: true,
        hl: 'inline',
        hla: ['subject'],
        dr: 'table',
        is: false,
        pa: 2,
        pp: 100,
        tv: true,
        tzl: 'days',
        tll: '{"days":"Days"}',
        ts: '2026-01-05,2026-01-06',
      });

      expect(Object.keys(params)).toEqual([
        'columns[]',
        'showSums',
        'timelineVisible',
        'timelineLabels',
        'timelineZoomLevel',
        'displayRepresentation',
        'includeSubprojects',
        'highlightingMode',
        'highlightedAttributes[]',
        'showHierarchies',
        'groupBy',
        'filters',
        'sortBy',
        'timestamps',
        'offset',
        'pageSize',
      ]);
      expect(params).toEqual({
        'columns[]': ['id', 'subject'],
        showSums: true,
        timelineVisible: true,
        timelineLabels: '{"days":"Days"}',
        timelineZoomLevel: 'days',
        displayRepresentation: 'table',
        includeSubprojects: false,
        highlightingMode: 'inline',
        'highlightedAttributes[]': ['subject'],
        showHierarchies: true,
        groupBy: 'status',
        filters: '[{"status":{"operator":"*","values":[]}},{"assignee":{"operator":"=","values":["7"]}}]',
        sortBy: '[["id","asc"],["status","desc"]]',
        timestamps: '2026-01-05,2026-01-06',
        offset: 2,
        pageSize: 100,
      });
    });

    it('omits the parameters the props say nothing about', () => {
      const params = queryParamsFromProps({});

      expect(Object.keys(params)).toEqual(['timelineVisible', 'groupBy']);
      expect(params.timelineVisible).toBeUndefined();
      expect(params.groupBy).toBe('');
    });

    it('returns an empty parameter set for absent props', () => {
      expect(queryParamsFromProps()).toEqual({});
      expect(Object.keys(queryParamsFromProps())).toHaveLength(0);
    });

    it('sends a filter without values without a values key', () => {
      const params = queryParamsFromProps({ f: [{ n: 'status', o: '!*', v: undefined }] });

      expect(params.filters).toBe('[{"status":{"operator":"!*"}}]');
    });

    it('drops a falsy pagination and a false sums flag, as the parameter builder does', () => {
      const params = queryParamsFromProps({ s: false, pa: 0, pp: 0 });

      expect(params.showSums).toBeUndefined();
      expect(params.offset).toBeUndefined();
      expect(params.pageSize).toBeUndefined();
    });

    it('sends a false hierarchy or subproject flag, which the API distinguishes from absent', () => {
      const params = queryParamsFromProps({ hi: false, is: false });

      expect(params.showHierarchies).toBe(false);
      expect(params.includeSubprojects).toBe(false);
    });

    it('does not send the timeline labels and zoom level of a hidden timeline', () => {
      const params = queryParamsFromProps({ tv: false, tll: '{"days":"Days"}', tzl: 'days' });

      expect(params.timelineVisible).toBe(false);
      expect(params.timelineLabels).toBeUndefined();
      expect(params.timelineZoomLevel).toBeUndefined();
    });

    it('leaves the given props and filter values untouched', () => {
      const values = ['1', '2'];
      const filters:QueryPropsFilter[] = [{ n: 'status', o: '=', v: values }];
      const props:QueryProps = { c: ['id'], f: filters };
      const before = JSON.stringify(props);

      queryParamsFromProps(props);

      expect(props.f).toBe(filters);
      expect(props.f?.[0].v).toBe(values);
      expect(JSON.stringify(props)).toBe(before);
    });
  });

  describe('collectionQueryProps', () => {
    it('leaves the query bookkeeping filter out and keeps every other filter in its order', () => {
      const props:QueryProps = {
        c: ['id'],
        f: [
          { n: 'manualSort', o: 'ow', v: [] },
          { n: 'datesInterval', o: '<>d', v: ['2026-01-05', '2026-01-11'] },
          { n: 'status', o: '*', v: [] },
        ],
      };

      const requested = collectionQueryProps(props);

      expect(requested.f).toEqual([
        { n: 'datesInterval', o: '<>d', v: ['2026-01-05', '2026-01-11'] },
        { n: 'status', o: '*', v: [] },
      ]);
      // A copy: the filter stays in the props themselves, so a query saved again keeps it.
      expect(requested).not.toBe(props);
      expect(props.f?.[0]).toEqual({ n: 'manualSort', o: 'ow', v: [] });
    });

    it('drops the filter key as well as the query_props name', () => {
      expect(collectionQueryProps({ f: [{ n: 'manual_sort', o: 'ow', v: [] }] }).f).toEqual([]);
    });

    it('hands the props back untouched when they carry no bookkeeping filter', () => {
      const props:QueryProps = { c: ['id'], f: [{ n: 'status', o: '*', v: [] }] };

      expect(collectionQueryProps(props)).toBe(props);
      expect(collectionQueryProps({ c: ['id'] })).toEqual({ c: ['id'] });
    });

    it('keeps the filter round-tripping through the props format', () => {
      // The payload a saved calendar whose only filter is the bookkeeping one stores.
      const payload = '{"c":["id"],"f":[{"n":"manualSort","o":"ow","v":[]},{"n":"datesInterval","o":"<>d","v":["2026-01-05","2026-01-11"]}]}';
      const props = parseQueryProps(payload)!;

      expect(serializeQueryProps(props)).toBe(payload);
      // The request omits it and keeps the window, which is the filter that decides the collection.
      expect(queryParamsFromProps(collectionQueryProps(props)).filters)
        .toBe('[{"datesInterval":{"operator":"<>d","values":["2026-01-05","2026-01-11"]}}]');
    });
  });

  describe('saveButtonVisible', () => {
    it('is shown while the URL carries the props', () => {
      expect(saveButtonVisible('?query_props=%7B%7D')).toBe(true);
      expect(saveButtonVisible('?cdate=2026-01-05&query_props=abc')).toBe(true);
    });

    it('is hidden without the props', () => {
      expect(saveButtonVisible('?cdate=2026-01-05')).toBe(false);
      expect(saveButtonVisible('')).toBe(false);
    });

    it('reads the current location when no search string is given', () => {
      goTo(`${CALENDAR_PATH}?cdate=2026-01-05`);
      expect(saveButtonVisible()).toBe(false);

      goTo(`${CALENDAR_PATH}?query_props=abc`);
      expect(saveButtonVisible()).toBe(true);
    });
  });

  describe('queryPropsChecksum', () => {
    it('is empty for absent props', () => {
      expect(queryPropsChecksum()).toBe('');
    });

    it('is the same for props with the same content and different for changed props', () => {
      const props = defaultQueryProps('2026-01-05', '2026-01-11');

      expect(queryPropsChecksum({ ...props })).toBe(queryPropsChecksum(props));
      expect(queryPropsChecksum({ ...props, pa: 2 })).not.toBe(queryPropsChecksum(props));
    });
  });

  describe('useSaveButtonVisible', () => {
    it('reports the affordance the URL carries at mount', () => {
      goTo(`${CALENDAR_PATH}?query_props=abc`);

      const { result } = renderHook(() => useSaveButtonVisible());

      expect(result.current).toBe(true);
    });

    it('re-reads the URL when the props change', () => {
      goTo(CALENDAR_PATH);
      const { result, rerender } = renderHook(
        ({ props }:{ props?:QueryProps }) => useSaveButtonVisible(props),
        { initialProps: { props: undefined as QueryProps|undefined } },
      );

      expect(result.current).toBe(false);

      goTo(`${CALENDAR_PATH}?query_props=abc`);
      rerender({ props: defaultQueryProps('2026-01-05', '2026-01-11') });

      expect(result.current).toBe(true);
    });

    it('re-reads the URL when the browser navigates through its history', () => {
      goTo(CALENDAR_PATH);
      const { result } = renderHook(() => useSaveButtonVisible());

      goTo(`${CALENDAR_PATH}?query_props=abc`);
      act(() => {
        window.dispatchEvent(new PopStateEvent('popstate'));
      });

      expect(result.current).toBe(true);
    });

    it('removes its popstate listener with the reference it added', () => {
      goTo(CALENDAR_PATH);
      const addSpy = vi.spyOn(window, 'addEventListener');
      const removeSpy = vi.spyOn(window, 'removeEventListener');

      const { unmount } = renderHook(() => useSaveButtonVisible());
      unmount();

      const added = addSpy.mock.calls.find(([type]) => type === 'popstate');
      const removed = removeSpy.mock.calls.find(([type]) => type === 'popstate');

      expect(added).toBeDefined();
      expect(removed?.[1]).toBe(added?.[1]);
    });

    it('takes no popstate once the view that mounted it is gone', () => {
      goTo(`${CALENDAR_PATH}?query_props=abc`);

      /*
       * The hook's listener is wrapped as it is added, so the dispatch below records
       * whether the unmount really detached it. React 19 reports nothing for a state
       * update on an unmounted component, so a bare dispatch would pass either way.
       */
      type PassThroughListener = (
        type:string,
        listener:EventListenerOrEventListenerObject | null,
        options?:boolean | AddEventListenerOptions,
      ) => void;

      const wrappers = new Map<EventListenerOrEventListenerObject, EventListener>();
      const invocations:PopStateEvent[] = [];
      const detached:EventListenerOrEventListenerObject[] = [];
      const addEventListener = window.addEventListener.bind(window) as PassThroughListener;
      const removeEventListener = window.removeEventListener.bind(window) as PassThroughListener;

      const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
        if (type !== 'popstate' || !listener) {
          addEventListener(type, listener, options);
          return;
        }

        const wrapper:EventListener = (event) => {
          invocations.push(event as PopStateEvent);

          if (typeof listener === 'function') {
            listener.call(window, event);
          } else {
            listener.handleEvent(event);
          }
        };

        wrappers.set(listener, wrapper);
        addEventListener(type, wrapper, options);
      });
      const removeSpy = vi.spyOn(window, 'removeEventListener').mockImplementation((type, listener, options) => {
        if (!listener) {
          return;
        }

        // The hook removes the listener it added; the browser holds the wrapper.
        const attached = wrappers.get(listener) ?? listener;

        if (type === 'popstate') {
          detached.push(attached);
        }

        removeEventListener(type, attached, options);
      });

      const { unmount } = renderHook(() => useSaveButtonVisible());
      unmount();

      goTo(CALENDAR_PATH);
      window.dispatchEvent(new PopStateEvent('popstate'));

      const added = addSpy.mock.calls.filter(([type]) => type === 'popstate');
      const removed = removeSpy.mock.calls.filter(([type]) => type === 'popstate');
      expect(added).toHaveLength(1);
      expect(removed).toHaveLength(1);
      // The one it removed is the one it added …
      expect(removed[0][1]).toBe(added[0][1]);
      // … it detached the wrapper the browser actually holds …
      expect(detached).toEqual([wrappers.get(added[0][1])]);
      // … so the browser has nothing left of the hook's listener to call.
      expect(invocations).toHaveLength(0);
    });
  });
});
