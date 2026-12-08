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

// The hook the sprint report charts share, held against the payload Rails hands them: a payload it
// can draw, a payload holding nothing to draw, and a payload it cannot draw at all -- reported once
// rather than once per render. The non-working days join its series and its plugin together, the id
// the canvas points its `aria-describedby` at is settled once per mount, the spoken summary is
// handed the zone the axis placed the points in, and the chart instance the hook holds is released
// on unmount.
//
// The hook renders nothing of its own -- the canvas, the fallback content and the no-results state
// belong to each chart -- so a case that reads its result mounts it through a probe that hands that
// result out, the way `components/Toast.spec.ts` hands out a provider's API, and a case that holds a
// chart.js instance mounts it through the chart component the charts are drawn with.

import { render } from '@testing-library/react';
import { StrictMode, createElement } from 'react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { Chart } from 'chart.js';
import { Line } from 'react-chartjs-2';
import { PageContextProvider } from '../context/pageContext';
import type { PageContext } from '../context/pageContext';
import { NON_WORKING_KEY, getCSSVariable } from './series';
import type {
  ChartSeries, NonWorkingKey, SeriesStyle, Translator,
} from './series';
import { useSeriesChart } from './useSeriesChart';
import type { UseSeriesChartOptions, UseSeriesChartResult } from './useSeriesChart';

type SeriesKey = 'created'|'resolved';

const LOCALE = 'en';
// The zone a page rendered for a user who configured one: not the zone the browser would guess, so
// a summary keyed to the guessed zone instead of the user's shows up here.
const ZONE = 'Europe/Berlin';

const Y_AXIS_TITLE = 'Work packages';
const ID_PREFIX = 'op-burndown-chart';
const SPOKEN_SUMMARY = 'spoken:2026-10-12 2 created, 1 resolved';

// The window is the server's rather than the points' extent, so it is stated.
const RANGE = { from: '2026-10-12T00:00:00.000Z', to: '2026-10-23T23:59:59.999Z' };

// The colours are the document's, as they are in the charts themselves, with the module's own
// fallback standing in for a theme property this spec never seeds.
const CREATED_BORDER = '#e5484d';
const PALE_RED = '#fda5a7';
const RESOLVED_BORDER = '#30a46c';
const PALE_GREEN = '#b1efc8';
const NON_WORKING_COLOR = '#59636e';

// The translator is stubbed per case, as the sibling component specs do, so a label asserted here
// is the key the chart read rather than a sentence a locale file happens to hold.
const tMock = vi.fn((key:string) => `t:${key}`);
const NON_WORKING_LABEL = 't:js.sprint_charts.non_working_day';

// Two series a sprint report pairs up, both closing the same day: one line and one legend entry
// each for a chart to draw.
const SERIES = [
  { id: 'created', label: 'Created', data: [{ x: '2026-10-12T09:00:00.000Z', y: 2 }] },
  { id: 'resolved', label: 'Resolved', data: [{ x: '2026-10-12T09:00:00.000Z', y: 1 }] },
];

// Well formed and drawable in shape, yet holding no point at all: the payload a sprint without
// activity produces, which is the chart's no-results decision rather than a malformed payload.
const SERIES_WITHOUT_POINTS = [
  { id: 'created', label: 'Created', data: [] },
  { id: 'resolved', label: 'Resolved', data: [] },
];

const WEEKEND = [{ from: '2026-10-17', to: '2026-10-18' }];

const NOT_JSON = '{"step":"day",';
const WRONG_STEP = JSON.stringify({ step: 'week', range: RANGE, series: [], nonWorkingIntervals: [] });

// The order the entries are declared in is the order the legend and the tooltip read them in, which
// is why the datasets are asserted in this order.
const SERIES_STYLE:Record<SeriesKey|NonWorkingKey, SeriesStyle<SeriesKey>> = {
  created: {
    swatch: 'rect',
    borderWidth: 1,
    color: () => ({
      border: getCSSVariable('--display-red-scale-4', CREATED_BORDER),
      background: getCSSVariable('--display-red-scale-2', PALE_RED),
    }),
  },
  resolved: {
    swatch: 'rect',
    borderWidth: 1,
    color: () => ({
      border: getCSSVariable('--display-green-scale-4', RESOLVED_BORDER),
      background: getCSSVariable('--display-green-scale-2', PALE_GREEN),
    }),
  },
  [NON_WORKING_KEY]: {
    swatch: 'rect',
    borderWidth: 0,
    color: () => ({
      border: getCSSVariable('--fgColor-muted', NON_WORKING_COLOR),
      background: getCSSVariable('--fgColor-muted', NON_WORKING_COLOR),
    }),
  },
};

// A page rendered without a project, for a user whose zone Rails put in the head: the values the
// hook resolves its zone and its locale from.
const PAGE_CONTEXT:PageContext = {
  currentUser: {
    id: '12',
    name: 'Alice',
    loggedIn: true,
    timeZone: ZONE,
  },
  locale: {
    locale: LOCALE,
    firstDayOfWeek: 1,
    firstWeekOfYear: 1,
  },
  globalMode: true,
};

// The slice of the axis this spec reads back. chart.js types a scale as a deep partial union, which
// cannot be walked field by field without narrowing at every level.
interface TimeScale {
  adapters:{ date:{ zone:string } };
}

interface ValueScale {
  title:{ text:string };
}

interface HookHandle {
  result?:UseSeriesChartResult;
}

interface HookProbeProps {
  options:UseSeriesChartOptions<SeriesKey>;
  handle:HookHandle;
}

/**
 * Records the hook's result out to the spec, on every render, because the hook itself renders
 * nothing a case could query.
 */
function HookProbe({ options, handle }:HookProbeProps):null {
  handle.result = useSeriesChart(options);

  return null;
}

// The payload arrives as the attribute holds it, so the fixtures go through the parser the charts go
// through rather than being handed to the hook as objects.
function payload(
  series:unknown[],
  nonWorkingIntervals:unknown[] = [],
  step:'day'|'hour' = 'hour',
):string {
  return JSON.stringify({
    step, range: RANGE, series, nonWorkingIntervals,
  });
}

function optionsFor(overrides:Partial<UseSeriesChartOptions<SeriesKey>> = {}):UseSeriesChartOptions<SeriesKey> {
  return {
    chartData: payload(SERIES, WEEKEND),
    seriesStyle: SERIES_STYLE,
    yAxisTitle: Y_AXIS_TITLE,
    idPrefix: ID_PREFIX,
    ...overrides,
  };
}

function resultOf(handle:HookHandle):UseSeriesChartResult {
  if (handle.result === undefined) {
    throw new Error('the probe recorded no chart result');
  }

  return handle.result;
}

/**
 * The numbered part of an id, which is the only part that tells two mounts apart: the prefix is the
 * chart's own and is the same for both of them.
 */
function sequenceOf(descriptionId:string):number {
  const match = /-(\d+)$/.exec(descriptionId);

  if (match === null) {
    throw new Error(`the id "${descriptionId}" carries no sequence number`);
  }

  return Number(match[1]);
}

/**
 * Mounts the hook under the page context a planning view supplies, and hands back what the last
 * render produced, so a case can read the result again after a re-render rather than holding the
 * previous render's object.
 */
function mountChart(overrides:Partial<UseSeriesChartOptions<SeriesKey>> = {}) {
  const handle:HookHandle = {};
  const tree = (next:Partial<UseSeriesChartOptions<SeriesKey>>) => createElement(
    PageContextProvider,
    { value: PAGE_CONTEXT },
    createElement(HookProbe, { options: optionsFor(next), handle }),
  );
  const view = render(tree(overrides));

  return {
    ...view,
    result: () => resultOf(handle),
    rerender: (next:Partial<UseSeriesChartOptions<SeriesKey>> = {}) => view.rerender(tree(next)),
  };
}

/**
 * Draws the chart the hook describes with the component the sprint report draws it with, so that a
 * case holds a real chart.js instance -- one the library built on a real canvas -- and releases it
 * the way the views do, rather than through a stand-in that only records being told to go away.
 */
function LineProbe({ options, handle }:HookProbeProps):ReactElement|null {
  handle.result = useSeriesChart(options);

  const { data, options: chartOptions, chartRef } = handle.result;

  if (data === null || chartOptions === null) {
    return null;
  }

  return createElement(Line, { ref: chartRef, data, options: chartOptions });
}

/** Mounts the hook through the chart component, so that `chartRef` holds a real chart.js instance. */
function mountLineChart(overrides:Partial<UseSeriesChartOptions<SeriesKey>> = {}) {
  const handle:HookHandle = {};
  const view = render(createElement(
    PageContextProvider,
    { value: PAGE_CONTEXT },
    createElement(LineProbe, { options: optionsFor(overrides), handle }),
  ));

  return {
    ...view,
    result: () => resultOf(handle),
  };
}

function canvasOf(container:HTMLElement):HTMLCanvasElement {
  const canvas = container.querySelector<HTMLCanvasElement>('canvas');

  if (canvas === null) {
    throw new Error('the chart component drew no canvas');
  }

  return canvas;
}

let consoleErrorSpy:MockInstance<typeof console.error> | undefined;

beforeEach(() => {
  tMock.mockClear();
  vi.stubGlobal('I18n', { t: tMock, locale: LOCALE });
});

afterEach(() => {
  consoleErrorSpy?.mockRestore();
  consoleErrorSpy = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a payload the chart can draw', () => {
  it('draws its datasets and its axes from the payload', () => {
    const chart = mountChart();
    const { data, options, hasChartData, malformed } = chart.result();

    expect(malformed).toBe(false);
    expect(hasChartData).toBe(true);
    expect(data).not.toBeNull();
    expect(options).not.toBeNull();
    // The values measure what the caller says they measure, which is the axis title rather than
    // anything the payload could name.
    const yScale = options?.scales?.y as unknown as ValueScale|undefined;

    expect(yScale?.title.text).toBe(Y_AXIS_TITLE);
    // The order the styles are declared in, which is the order the legend reads them in.
    expect(data?.datasets.map((dataset) => dataset.label))
      .toEqual(['Created', 'Resolved', NON_WORKING_LABEL]);
    // The one string the hook reads: the legend entry standing in for the painted non-working days.
    expect(tMock).toHaveBeenCalledWith('js.sprint_charts.non_working_day', {});
  });
});

describe('the non-working days among its series', () => {
  it('gives the plugin the payload\'s own intervals, the zone the axis draws them in and the dataset they follow', () => {
    const chart = mountChart();
    const { data, options } = chart.result();
    const plugin = options?.plugins?.['non-working-days'];
    const labels = data?.datasets.map((dataset) => dataset.label) ?? [];

    // The days are painted behind the lines rather than drawn as a series, so the plugin is told the
    // intervals the payload carries and the same zone the axis places them in -- told another zone,
    // it would shade days the axis draws elsewhere.
    expect(plugin?.intervals).toEqual(WEEKEND);
    expect(plugin?.zone).toBe(ZONE);
    // The place the stand-in holds among the datasets, which is the visibility the bands follow.
    expect(labels[plugin?.datasetIndex ?? -1]).toBe(NON_WORKING_LABEL);
  });

  it('leaves the plugin with no dataset to follow when the payload holds no interval', () => {
    const chart = mountChart({ chartData: payload(SERIES) });
    const plugin = chart.result().options?.plugins?.['non-working-days'];

    expect(plugin?.intervals).toEqual([]);
    expect(plugin?.datasetIndex).toBeUndefined();
  });

  it('adds no non-working series when the payload holds no interval to paint', () => {
    // Nothing to stand for, so the payload's series are drawn alone. That they are drawn with the
    // stand-in when there is an interval is what the payload the chart can draw asserts.
    const chart = mountChart({ chartData: payload(SERIES) });

    expect(chart.result().data?.datasets.map((dataset) => dataset.label))
      .toEqual(['Created', 'Resolved']);
  });
});

describe('a payload holding no point', () => {
  it.each<[string, string]>([
    ['every series empty', payload(SERIES_WITHOUT_POINTS, WEEKEND)],
    ['no series at all', payload([], WEEKEND)],
  ])('leaves the axes in place and reports nothing to draw when it holds %s', (_name, chartData) => {
    const chart = mountChart({ chartData });
    const { data, options, hasChartData, malformed } = chart.result();

    // A sprint without activity is not a defect: the chart keeps its axes and its legend around the
    // empty series, and decides for itself what an empty chart looks like.
    expect(malformed).toBe(false);
    expect(data).not.toBeNull();
    expect(options).not.toBeNull();
    expect(hasChartData).toBe(false);
  });
});

describe('a payload the hook cannot draw', () => {
  it('leaves nothing to draw and reports the payload once', () => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      // Intentionally empty: the diagnostic is what this case asserts.
    });

    const chart = mountChart({ chartData: NOT_JSON, describe: () => SPOKEN_SUMMARY });
    const {
      data, options, malformed, hasChartData, description,
    } = chart.result();

    expect(data).toBeNull();
    expect(options).toBeNull();
    expect(malformed).toBe(true);
    // Nothing to draw either, for the reason the payload cannot be read rather than because it is
    // empty -- and the chart is told so that it can show the diagnostic instead of a blank canvas.
    expect(hasChartData).toBe(false);
    expect(description).toBe('');
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
    expect(consoleErrorSpy.mock.calls[0][0]).toContain('The chart data cannot be drawn');
  });

  it('holds the report to one line per payload, whatever re-renders it goes through', () => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      // Intentionally empty: the diagnostic is what this case asserts.
    });

    const chart = mountChart({ chartData: NOT_JSON });

    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);

    chart.rerender({ chartData: NOT_JSON });
    chart.rerender({ chartData: NOT_JSON });

    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);

    // A different undrawable payload is a different report, and earns its own line.
    chart.rerender({ chartData: WRONG_STEP });

    expect(consoleErrorSpy).toHaveBeenCalledTimes(2);
    expect(consoleErrorSpy.mock.calls[1][0]).toContain('The chart data cannot be drawn: The chart data has no step');
  });
});

describe('the id its canvas describes itself by', () => {
  it('settles once per mount and survives the payload changing under it', () => {
    const chart = mountChart();
    const descriptionId = chart.result().descriptionId;

    expect(descriptionId).toMatch(/^op-burndown-chart-\d+$/);

    chart.rerender({ chartData: payload(SERIES) });

    expect(chart.result().descriptionId).toBe(descriptionId);
  });

  it('keeps two charts mounted side by side apart', () => {
    const first:HookHandle = {};
    const second:HookHandle = {};

    render(createElement(
      PageContextProvider,
      { value: PAGE_CONTEXT },
      createElement(HookProbe, { options: optionsFor(), handle: first }),
      createElement(HookProbe, { options: optionsFor(), handle: second }),
    ));

    expect(resultOf(first).descriptionId).not.toBe(resultOf(second).descriptionId);
  });

  it('spends one id per mount rather than one per render', () => {
    const first:HookHandle = {};
    const second:HookHandle = {};

    // `StrictMode` renders a mount twice and re-runs the memo factories with it, which is what any
    // render React discards does to a memo-derived id: the counter advances for a render nobody
    // sees. One id per mount is therefore the property under test -- the second chart's id is
    // exactly the one after the first's -- while the value the counter happens to stand at, which
    // earlier cases advance, is not.
    render(createElement(
      StrictMode,
      null,
      createElement(
        PageContextProvider,
        { value: PAGE_CONTEXT },
        createElement(HookProbe, { options: optionsFor(), handle: first }),
        createElement(HookProbe, { options: optionsFor(), handle: second }),
      ),
    ));

    expect(sequenceOf(resultOf(second).descriptionId)).toBe(sequenceOf(resultOf(first).descriptionId) + 1);
  });
});

describe('the spoken summary', () => {
  it('is handed the reader\'s locale and the zone the axis placed the points in', () => {
    const described = vi.fn((
      _series:ChartSeries<SeriesKey|NonWorkingKey>[],
      _t:Translator,
      _locale:string,
      _zone:string,
    ) => SPOKEN_SUMMARY);
    const chart = mountChart({ describe: described });

    expect(chart.result().description).toBe(SPOKEN_SUMMARY);
    expect(described).toHaveBeenCalledTimes(1);

    const [series, translator, locale, zone] = described.mock.calls[0];

    expect(series.map((entry) => entry.id)).toEqual(['created', 'resolved', NON_WORKING_KEY]);
    expect(translator).toBeTypeOf('function');
    expect(locale).toBe(LOCALE);
    expect(zone).toBe(ZONE);

    // The axis was given that same zone, which is what keeps a description and the days it names
    // from being keyed to two different days.
    const xScale = chart.result().options?.scales?.x as unknown as TimeScale|undefined;

    expect(xScale?.adapters.date.zone).toBe(zone);
  });

  it('says nothing at all when the chart supplies no description', () => {
    // Only a chart that has a summary in mind passes one. Without it the canvas is described by
    // nothing, rather than by a sentence the hook made up on its behalf.
    expect(mountChart().result().description).toBe('');
  });
});

describe('the chart instance it holds', () => {
  it('has nothing to release when no chart was ever drawn, and reports nothing about it', () => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      // Intentionally empty: the case asserts that nothing is reported.
    });

    const { destroy, chartRef } = mountChart().result();

    expect(chartRef.current).toBeNull();
    expect(() => destroy()).not.toThrow();
    // A teardown can arrive more than once -- a view unmounting after its chart was released by
    // hand -- and the second release is not a defect.
    expect(() => destroy()).not.toThrow();
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it('is released by hand, and a second release reaches no chart again', () => {
    const destroySpy = vi.spyOn(Chart.prototype, 'destroy');
    const chart = mountLineChart();
    const canvas = canvasOf(chart.container);
    const { destroy, chartRef } = chart.result();

    // The chart component attached the instance the hook holds, which is the one chart.js draws with.
    expect(Chart.getChart(canvas)).toBe(chartRef.current);

    destroy();

    expect(chartRef.current).toBeNull();
    expect(Chart.getChart(canvas)).toBeUndefined();

    destroy();

    expect(destroySpy).toHaveBeenCalledTimes(1);
  });

  it('leaves nothing drawing behind when the view it lives in unmounts', () => {
    const chart = mountLineChart();
    const canvas = canvasOf(chart.container);

    expect(Chart.getChart(canvas)).toBeDefined();

    chart.unmount();

    // The canvas went with the tree and the instance that drew on it was released, so neither the
    // detached node, nor the drawing context, nor the library's own listeners survive the view.
    expect(chart.container.querySelector('canvas')).toBeNull();
    expect(Chart.getChart(canvas)).toBeUndefined();
  });
});
