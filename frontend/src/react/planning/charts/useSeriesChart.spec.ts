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
// the canvas points its `aria-describedby` at is settled once per mount, and the spoken summary is
// handed the zone the axis placed the points in.
//
// The hook renders nothing of its own -- the canvas, the fallback content and the no-results state
// belong to each chart -- so a case mounts it through a probe that hands its result out, the way
// `components/Toast.spec.ts` hands out a provider's API.

import { cleanup, render } from '@testing-library/react';
import { StrictMode, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import type { ChartOptions, LegendItem, TooltipItem } from 'chart.js';
import { PageContextProvider } from '../context/pageContext';
import type { PageContext } from '../context/pageContext';
import { NON_WORKING_KEY, getCSSVariable } from './series';
import type {
  ChartSeries, NonWorkingKey, SeriesStyle, Translator,
} from './series';
import type { ChartStep } from './options.timeChart';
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

// An instance configured through `GET /api/v3/configuration`, and an instant the page's zone places on
// another day than UTC does: 00:30 on 18 October in Berlin is 22:30 on 17 October UTC. A reading that
// ignored the zone would name the 17th, which is what makes the zone prove itself here.
const CONFIGURED_DATE_FORMAT = 'DD.MM.YYYY';
const CONFIGURED_TIME_FORMAT = 'HH:mm';
const SPELLED_INSTANT = '2026-10-17T22:30:00.000Z';

// What that instant reads in the locale's defaults -- moment's English 'L' and 'L LT' -- and in the
// instance's own formats.
const LOCALE_TICK = '10/18/2026';
const LOCALE_TOOLTIP_HEADER = '10/18/2026 12:30 AM';
const CONFIGURED_TICK = '18.10.2026';
const CONFIGURED_TOOLTIP_HEADER = '18.10.2026 00:30';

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

// A chart's envelope in every other respect, naming a series id the chart declares no style for: there is
// nothing it could draw that series with, which is the malformed case rather than the empty one.
const UNKNOWN_SERIES = [
  { id: 's1', label: 'Unknown series', data: [{ x: '2026-10-12T09:00:00.000Z', y: 3 }] },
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

interface TickScale {
  ticks:{ callback:(value:string|number) => string };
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

// The axis names a tick through the callback the option builder installs, and the tooltip names its
// header through its title callback. Reading those two back is what proves both readings of an instant
// came from the one formatter the hook built -- and, through it, from the instance's own formats.
function tickOf(options:ChartOptions<'line'>|null, instant:number):string {
  const x = options?.scales?.x as unknown as TickScale|undefined;

  if (x === undefined) {
    throw new Error('the hook built no time axis');
  }

  return x.ticks.callback(instant);
}

function tooltipHeaderOf(options:ChartOptions<'line'>|null, instant:number):string {
  const title = options?.plugins?.tooltip?.callbacks?.title as unknown as
    ((items:TooltipItem<'line'>[]) => string)|undefined;

  if (title === undefined) {
    throw new Error('the hook installed no tooltip title');
  }

  // The point a cursor reports on an hourly payload, which is all the default title reads of it.
  const item = {
    parsed: { x: instant, y: 2 },
    dataset: { label: 'Created' },
    datasetIndex: 0,
  } as unknown as TooltipItem<'line'>;

  return title([item]);
}

let consoleErrorSpy:MockInstance<typeof console.error> | undefined;

beforeEach(() => {
  tMock.mockClear();
  vi.stubGlobal('I18n', { t: tMock, locale: LOCALE });
});

afterEach(() => {
  cleanup();
  // Called here rather than left to the library: the runner sets no `globals`, so testing-library's own
  // automatic cleanup is never registered and a tree a case mounted would otherwise stay mounted, and
  // drawing, for the rest of the file.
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

// The axis and the tooltip spell an instant the way the instance configured it to be spelled, not the
// way the locale happens to spell it: an instance reading 17.10.2026 elsewhere in the application
// reads its chart's days that way too, which is the text the Angular charts rendered.
describe('the formats its instants are read in', () => {
  it.each<[string, string|undefined, string|undefined, string, string]>([
    ['the locale defaults', undefined, undefined, LOCALE_TICK, LOCALE_TOOLTIP_HEADER],
    ['the instance formats', CONFIGURED_DATE_FORMAT, CONFIGURED_TIME_FORMAT, CONFIGURED_TICK, CONFIGURED_TOOLTIP_HEADER],
  ])('names its axis tick and its tooltip header in %s', (_name, dateFormat, timeFormat, tick, header) => {
    const chart = mountChart({ dateFormat, timeFormat });
    const instant = Date.parse(SPELLED_INSTANT);

    expect(tickOf(chart.result().options, instant)).toBe(tick);
    expect(tooltipHeaderOf(chart.result().options, instant)).toBe(header);
  });
});

// A chart whose series are sampled at different rates takes its header from the finest of them, which
// is why it names the series it prefers rather than building the header itself: the step the header
// closes is the one the axis drew, and only the hook holds it.
describe('the series it takes its tooltip header from', () => {
  // The two instants a burndown reports at one cursor position: the hourly remaining series at 14:00,
  // the daily guideline at the day that closes.
  const HOURLY_INSTANT = Date.parse('2026-10-17T14:00:00.000Z');
  const DAILY_INSTANT = Date.parse('2026-10-17T23:59:59.999Z');

  const items = [
    { parsed: { x: DAILY_INSTANT, y: 6 }, dataset: { label: 'Guideline' }, datasetIndex: 0 },
    { parsed: { x: HOURLY_INSTANT, y: 5 }, dataset: { label: 'Created' }, datasetIndex: 1 },
  ] as unknown as TooltipItem<'line'>[];

  function headerOf(options:ChartOptions<'line'>|null, reported:TooltipItem<'line'>[]):string {
    const title = options?.plugins?.tooltip?.callbacks?.title as unknown as
      ((given:TooltipItem<'line'>[]) => string)|undefined;

    if (title === undefined) {
      throw new Error('the hook installed no tooltip title');
    }

    return title(reported);
  }

  it('names the header from the preferred series the cursor reports', () => {
    const chart = mountChart({ titleFrom: ['resolved', 'created'] });

    // 'resolved' is the series at index 1 of this payload, and the hourly reading is the one its
    // header closes, in the viewer's zone: taken from the guideline instead, the day would be named.
    expect(headerOf(chart.result().options, items)).toBe('10/17/2026 4:00 PM');
  });

  it('falls back to the first item reported when no preferred series is under the cursor', () => {
    const chart = mountChart({ titleFrom: ['non-working-days'] as const });

    expect(headerOf(chart.result().options, items)).toBe('10/18/2026 2:00 AM');
  });

  it('names the header from the first item when the chart states no preference', () => {
    const chart = mountChart();

    expect(headerOf(chart.result().options, items)).toBe('10/18/2026 2:00 AM');
  });
});

// The granularity is the payload's own, handed out with the parse it was read from: a chart naming a
// tooltip header off it names the granularity the axis drew, rather than one a second reader of the
// same attribute could disagree about.
describe('the step its payload was sampled at', () => {
  it.each<[string, string, ChartStep|null]>([
    ['hands out the step of a daily payload', payload(SERIES, WEEKEND, 'day'), 'day'],
    ['hands out the step of an hourly payload', payload(SERIES, WEEKEND, 'hour'), 'hour'],
    ['hands out no step at all for a payload it cannot read', NOT_JSON, null],
  ])('%s', (_name, chartData, expected) => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      // Intentionally empty: this case reads the step, not the diagnostic.
    });

    expect(mountChart({ chartData }).result().step).toBe(expected);
  });
});

// A chart names itself by the entries its legend draws: the payload's own words for its series, in the
// order the legend reads them, which is the order its styles are declared in rather than the order the
// payload lists them -- each paired with the id a control standing beside the canvas toggles.
describe('the entries its legend draws', () => {
  it('pairs each drawn series with its id, in the order the legend reads them', () => {
    // The payload lists its two series the other way round from the styles the legend reads them in,
    // which is what tells a legend order from a payload order.
    const chart = mountChart({ chartData: payload([SERIES[1], SERIES[0]], WEEKEND) });

    expect(chart.result().legendEntries).toEqual([
      { id: 'created', label: 'Created' },
      { id: 'resolved', label: 'Resolved' },
      { id: NON_WORKING_KEY, label: NON_WORKING_LABEL },
    ]);
    // The datasets keep the payload's order, because a dataset's index among them is what the legend
    // click resolves: only the sequence a reader moves through follows the legend.
    expect(chart.result().data?.datasets.map((dataset) => dataset.label))
      .toEqual(['Resolved', 'Created', NON_WORKING_LABEL]);
  });

  it('reads the stand-in for the non-working days where its style puts it rather than last', () => {
    // The sprint charts declare the stand-in between two of their series, which is where the legend
    // paints it and therefore where a reader's controls have to reach it.
    const standInBetween:Record<SeriesKey|NonWorkingKey, SeriesStyle<SeriesKey>> = {
      resolved: SERIES_STYLE.resolved,
      [NON_WORKING_KEY]: SERIES_STYLE[NON_WORKING_KEY],
      created: SERIES_STYLE.created,
    };
    const chart = mountChart({ seriesStyle: standInBetween });

    expect(chart.result().legendEntries.map((entry) => entry.id))
      .toEqual(['resolved', NON_WORKING_KEY, 'created']);
  });

  it('leaves the stand-in out when the payload carries no interval to paint', () => {
    const chart = mountChart({ chartData: payload(SERIES) });

    expect(chart.result().legendEntries).toEqual([
      { id: 'created', label: 'Created' },
      { id: 'resolved', label: 'Resolved' },
    ]);
  });

  it('hands out no entry at all for a payload it cannot read', () => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      // Intentionally empty: this case reads the entries, not the diagnostic.
    });

    expect(mountChart({ chartData: NOT_JSON }).result().legendEntries).toEqual([]);
  });
});

describe('the legend click it reports', () => {
  it('names the entry clicked to the chart\'s own reporter', () => {
    const onToggleSeries = vi.fn<(id:SeriesKey|NonWorkingKey) => void>();
    const { options } = mountChart({ onToggleSeries }).result();
    const onClick = options?.plugins?.legend?.onClick;

    if (onClick === undefined) {
      throw new Error('the hook installed no legend click');
    }

    // The entries are the datasets in the order they are built, so the third is the stand-in for the
    // non-working days -- a series the chart names by an id of this module's, which is the id a legend
    // entry and the control that stands for it both report.
    onClick.call(undefined, {} as never, { datasetIndex: 2 } as LegendItem, {} as never);

    expect(onToggleSeries).toHaveBeenCalledTimes(1);
    expect(onToggleSeries).toHaveBeenCalledWith(NON_WORKING_KEY);
  });

  // A chart that reports nothing to its legend leaves chart.js's own toggle in place, which is what
  // every chart of this hook had before a click could be reported.
  it('leaves chart.js its own toggle where the chart reports nothing', () => {
    const { options } = mountChart().result();

    expect(options?.plugins?.legend).not.toHaveProperty('onClick');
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

// An attribute the server left blank carries no text, and a payload with no text is no payload: the
// chart shows its empty state, which is not a defect and so earns no diagnostic. Only text that is not
// the object a chart draws is malformed.
describe('a payload carrying no text', () => {
  it.each<[string, string]>([
    ['an empty attribute', ''],
    ['an attribute holding only blanks', '   '],
  ])('leaves nothing to draw and reports nothing when it carries %s', (_name, chartData) => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      // Intentionally empty: this case asserts the diagnostic never comes.
    });

    const chart = mountChart({ chartData, describe: () => SPOKEN_SUMMARY });
    const {
      data, options, malformed, hasChartData, step, legendEntries, description,
    } = chart.result();

    expect(malformed).toBe(false);
    expect(data).toBeNull();
    expect(options).toBeNull();
    expect(hasChartData).toBe(false);
    expect(step).toBeNull();
    expect(legendEntries).toEqual([]);
    expect(description).toBe('');
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });
});

// A chart's own controls switch a series off, and the dataset it draws is the one chart.js is told
// about. The flag is stated on every dataset rather than only on the series switched off, because
// `react-chartjs-2` assigns each new dataset onto the one the chart already holds: a dataset that said
// nothing would keep the mark an earlier render put on it, and the series could not be drawn again.
describe('a series a reader has hidden', () => {
  it.each<[string, ReadonlySet<SeriesKey|NonWorkingKey>, boolean[]]>([
    ['one of the payload\'s own series', new Set<SeriesKey|NonWorkingKey>(['resolved']), [false, true, false]],
    ['the non-working stand-in', new Set<SeriesKey|NonWorkingKey>([NON_WORKING_KEY]), [false, false, true]],
  ])('marks exactly the dataset of %s as hidden', (_name, hiddenSeries, expected) => {
    const datasets = mountChart({ hiddenSeries }).result().data?.datasets ?? [];

    expect(datasets.map((dataset) => dataset.hidden === true)).toEqual(expected);
    // Stated on every dataset, the visible ones included: chart.js draws a dataset that says it is not
    // hidden exactly as it draws one that says nothing, and only the stated flag can be withdrawn again.
    expect(datasets.filter((dataset) => 'hidden' in dataset)).toHaveLength(datasets.length);
  });

  it('tells chart.js every dataset is drawn when no series is hidden', () => {
    const datasets = mountChart().result().data?.datasets ?? [];

    expect(datasets.map((dataset) => dataset.hidden)).toEqual([false, false, false]);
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

  // The styles are the chart's own constant, so a series id the payload names and the chart does not draw
  // has nothing to be drawn with. It is captured here, as the payload's own defect: read where the styles
  // were used, that lookup threw out of a render and reached the error boundary instead.
  it('reports a series id the chart does not draw once, as a payload it cannot draw', () => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      // Intentionally empty: the diagnostic is what this case asserts.
    });

    const chart = mountChart({ chartData: payload(UNKNOWN_SERIES, WEEKEND), describe: () => SPOKEN_SUMMARY });
    const {
      data, options, malformed, hasChartData, description,
    } = chart.result();

    expect(malformed).toBe(true);
    expect(data).toBeNull();
    expect(options).toBeNull();
    expect(hasChartData).toBe(false);
    expect(description).toBe('');
    // One line per payload, naming the series the chart cannot draw: the chart is shown the diagnostic
    // rather than a canvas, and the reader is shown the no-results state rather than a broken view.
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
    expect(consoleErrorSpy.mock.calls[0][0]).toContain('The chart data cannot be drawn');
    expect(consoleErrorSpy.mock.calls[0][0]).toContain('s1');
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

  // A diagnostic belongs to a render the reader is shown. `StrictMode` renders a mount twice and throws
  // the first render away, which is what a discarded render does under concurrent rendering: reported
  // from the render body, that discarded pass would both duplicate the line and spend the guard that
  // remembers the payload, so the genuine report of the same payload would never come.
  it('reports once per undrawable payload however many renders React discards', () => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      // Intentionally empty: the diagnostic is what this case asserts.
    });

    const handle:HookHandle = {};
    const tree = (chartData:string) => createElement(
      StrictMode,
      null,
      createElement(
        PageContextProvider,
        { value: PAGE_CONTEXT },
        createElement(HookProbe, { options: optionsFor({ chartData }), handle }),
      ),
    );
    const { rerender } = render(tree(NOT_JSON));

    expect(handle.result?.malformed).toBe(true);
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);

    rerender(tree(NOT_JSON));
    rerender(tree(NOT_JSON));

    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);

    // A different undrawable payload is a different report, and earns its own line.
    rerender(tree(WRONG_STEP));

    expect(consoleErrorSpy).toHaveBeenCalledTimes(2);
    expect(consoleErrorSpy.mock.calls[1][0]).toContain('The chart data cannot be drawn: The chart data has no step');
  });

  // The other half of the same hazard: a render that throws before it commits is thrown away, so a
  // diagnostic reported from it would name a payload nobody was shown -- and spend the guard that
  // remembers the payload, leaving the genuine report of it never to come.
  it('reports nothing for a render React never commits', () => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      // Intentionally empty: the diagnostic is what this case asserts.
    });

    const handle:HookHandle = {};

    function Explode():never {
      throw new Error('render failed');
    }

    expect(() => render(createElement(
      'div',
      null,
      createElement(
        PageContextProvider,
        { value: PAGE_CONTEXT },
        createElement(HookProbe, { options: optionsFor({ chartData: NOT_JSON }), handle }),
      ),
      createElement(Explode),
    ))).toThrow('render failed');

    // React reports a thrown error through the console itself, so the diagnostic is looked for by its
    // own words rather than by the console having been spoken to at all.
    const reported = consoleErrorSpy?.mock.calls
      .map((call) => String(call[0]))
      .filter((message) => message.includes('The chart data cannot be drawn'));

    expect(reported).toEqual([]);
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

  // The description is the chart's accessibility contract, so it names what the drawing shows: a
  // series the reader switched off is still in the payload and still in the summary it would speak
  // for, which is what left the canvas announcing a line that had just been hidden.
  it.each<[string, (SeriesKey|NonWorkingKey)[], (SeriesKey|NonWorkingKey)[], string]>([
    [
      'every series of the payload while none is switched off',
      [],
      ['created', 'resolved', NON_WORKING_KEY],
      SPOKEN_SUMMARY,
    ],
    [
      'the series still drawn when one of them is switched off',
      ['created'],
      ['resolved', NON_WORKING_KEY],
      SPOKEN_SUMMARY,
    ],
    [
      'nothing at all when none of the series holding a point is left drawn',
      ['created', 'resolved'],
      [],
      '',
    ],
  ])('speaks for %s', (_name, hidden, spoken, expected) => {
    const described = vi.fn((
      _series:ChartSeries<SeriesKey|NonWorkingKey>[],
      _t:Translator,
      _locale:string,
      _zone:string,
    ) => SPOKEN_SUMMARY);
    const chart = mountChart({ describe: described, hiddenSeries: new Set(hidden) });

    expect(chart.result().description).toBe(expected);
    expect(described.mock.calls.map(([series]) => series.map((entry) => entry.id)))
      .toEqual(spoken.length === 0 ? [] : [spoken]);
  });

  it('speaks again for a series a reader switches off after the summary was first spoken', () => {
    const described = vi.fn((
      _series:ChartSeries<SeriesKey|NonWorkingKey>[],
      _t:Translator,
      _locale:string,
      _zone:string,
    ) => SPOKEN_SUMMARY);
    const chart = mountChart({ describe: described });

    expect(described.mock.calls.at(-1)?.[0].map((entry) => entry.id))
      .toEqual(['created', 'resolved', NON_WORKING_KEY]);

    chart.rerender({ describe: described, hiddenSeries: new Set(['created']) });

    // The set is one of the summary's inputs, so the words follow the drawing rather than the
    // payload the drawing was first built from.
    expect(described.mock.calls.at(-1)?.[0].map((entry) => entry.id))
      .toEqual(['resolved', NON_WORKING_KEY]);
  });
});
