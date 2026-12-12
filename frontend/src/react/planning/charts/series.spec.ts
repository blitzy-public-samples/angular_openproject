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

// What the sprint report's charts draw, held against the payload Rails hands them: the window the
// server charted rather than the extent of the points, the non-working days standing in as a series
// that brings no points of its own, the band between two series resolving to the dataset it names,
// the legend read in declaration order and in each series' own colour, what a tooltip says a point
// is worth, and the day-by-day summary spoken from the value each series closed a day at.
//
// The fixtures are the ones the two Angular chart specs already hold, so these examples pin the
// behaviour those charts had rather than describing a new one.

import {
  Chart, ChartOptions, LegendItem, TooltipItem, registerables,
} from 'chart.js';
import 'chartjs-adapter-luxon';
import {
  ChartSeries,
  MalformedChartDataError,
  NON_WORKING_KEY,
  NonWorkingKey,
  SERIES_DEFAULTS,
  SINGLE_POINT_RADIUS,
  SWATCH_WIDTH,
  SeriesChartData,
  SeriesStyle,
  Translator,
  Y_AXIS_HEADROOM,
  buildDatasets,
  buildLineChartOptions,
  chartedRange,
  closingValuesPerDay,
  datasetRank,
  defaultTooltipTitle,
  formatValue,
  getCSSVariable,
  legendLabels,
  nonWorkingDatasetIndex,
  parseSeriesChartData,
  seriesHasData,
  seriesStyleFor,
  seriesWithNonWorkingDays,
  spokenDays,
  spokenSummary,
  tooltipLabel,
  yAxisMaximum,
} from './series';

type SeriesKey = 'created'|'resolved';

// The stand-in's label is the caller's, it being the one thing in this module that is translated,
// so the spec passes the key the charts pass rather than a translated word.
const NON_WORKING_LABEL = 'js.sprint_charts.non_working_day';

const ZONE = 'UTC';
const Y_AXIS_TITLE = 'Work packages';

// The window is the server's, not the series' extent, so it is stated rather than derived.
const RANGE = { from: '2026-10-12T00:00:00.000Z', to: '2026-10-23T23:59:59.999Z' };

// The colours are the document's, as they are in the charts themselves: the theme's custom
// properties are seeded and read back through the helper the series styles call.
const PALE_RED = '#fda5a7';
const PALE_GREEN = '#b1efc8';
const CREATED_BORDER = '#e5484d';
const RESOLVED_BORDER = '#30a46c';
const NON_WORKING_COLOR = '#59636e';

const THEME_VARIABLES:Record<string, string> = {
  '--display-red-scale-2': PALE_RED,
  '--display-green-scale-2': PALE_GREEN,
  '--display-red-scale-4': CREATED_BORDER,
  '--display-green-scale-4': RESOLVED_BORDER,
  '--fgColor-muted': NON_WORKING_COLOR,
};

// The two series a sprint report pairs up, and the days nothing was expected on. The order the
// entries are declared in is the order the legend and the tooltip read them in, which is not the
// order the lines are drawn in -- `order` decides that.
const SERIES_STYLE:Record<SeriesKey|NonWorkingKey, SeriesStyle<SeriesKey>> = {
  created: {
    swatch: 'rect',
    borderWidth: 1,
    order: 1,
    stepped: 'after',
    band: {
      to: 'resolved',
      above: () => getCSSVariable('--display-red-scale-2', PALE_RED),
      below: () => getCSSVariable('--display-green-scale-2', PALE_GREEN),
    },
    color: () => ({
      border: getCSSVariable('--display-red-scale-4', CREATED_BORDER),
      background: getCSSVariable('--display-red-scale-2', PALE_RED),
    }),
  },
  resolved: {
    swatch: 'rect',
    borderWidth: 1,
    order: 0,
    stepped: 'after',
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

const chartData = (series:unknown[], nonWorkingIntervals:unknown[] = [], step:'day'|'hour' = 'hour'):string =>
  JSON.stringify({ step, range: RANGE, series, nonWorkingIntervals });

const point = (x:string, y:number) => ({ x, y });

// A tick the producer sampled but recorded no value at. The payload allows it, and chart.js leaves
// the line open across it, so it is a shape the charts draw rather than refuse.
const gap = (x:string) => ({ x, y: null });

const bothSeries = () => [
  { id: 'created', label: 'Created', data: [point('2026-10-12T09:00:00.000Z', 2)] },
  { id: 'resolved', label: 'Resolved', data: [point('2026-10-12T09:00:00.000Z', 1)] },
];

// Remaining is sampled hourly and the guideline once a day, so a day holds several values of the
// one and a single value of the other. Each is reported by what it closed the day at.
const remainingAndGuideline = () => [
  {
    id: 'remaining',
    label: 'Story points',
    data: [
      point('2026-10-12T09:00:00.000Z', 8),
      point('2026-10-12T14:00:00.000Z', 7),
      point('2026-10-12T23:59:59.999Z', 5),
      point('2026-10-13T12:00:00.000Z', 3),
    ],
  },
  {
    id: 'guideline',
    label: 'Guideline',
    data: [
      point('2026-10-12T23:59:59.999Z', 6),
      point('2026-10-13T23:59:59.999Z', 4),
    ],
  },
];

const WEEKEND = [{ from: '2026-10-17', to: '2026-10-18' }];

// The payload arrives as the attribute holds it, so the fixtures go through the parser the charts
// go through rather than being handed to these functions as objects.
function parsed<Key extends string>(
  series:unknown[],
  nonWorkingIntervals:unknown[] = [],
  step:'day'|'hour' = 'hour',
):SeriesChartData<Key> {
  return parseSeriesChartData<Key>(chartData(series, nonWorkingIntervals, step));
}

function seriesFor<Key extends string>(data:SeriesChartData<Key>):ChartSeries<Key|NonWorkingKey>[] {
  return seriesWithNonWorkingDays(data, NON_WORKING_LABEL);
}

// A series id no chart declares a style for: the payload reads as a chart's own, and there is nothing the
// chart can draw the series with. The parser types every id it reads as one of the chart's own, which is
// how such an id reaches the style lookup at runtime.
const UNLISTED_SERIES_ID = 's1';

function unlistedSeries():ChartSeries<SeriesKey>[] {
  return parsed<SeriesKey>([
    { id: UNLISTED_SERIES_ID, label: 'Unknown series', data: [point('2026-10-12T09:00:00.000Z', 3)] },
  ]).series;
}

const unlistedSeriesMessage = (id:string) => `The chart data holds the series "${id}", which this chart does not draw.`;

function optionsFor(
  data:SeriesChartData<SeriesKey>,
  series:ChartSeries<SeriesKey|NonWorkingKey>[],
  style:Record<SeriesKey|NonWorkingKey, SeriesStyle<SeriesKey>>,
  onToggleSeries?:(id:SeriesKey|NonWorkingKey) => void,
):ChartOptions<'line'> {
  return buildLineChartOptions({
    data,
    series,
    style,
    yAxisTitle: Y_AXIS_TITLE,
    // Both series are counted at the same ticks, so matching them by index is right here.
    interaction: { mode: 'index', intersect: false },
    zone: ZONE,
    formatDate: (iso:string) => `date:${iso}`,
    onToggleSeries,
  });
}

// Names the key and the options it was called with: the words themselves are the locale's business,
// and nothing here reads a translated string.
const translator:Translator = (key, options) => `${key}|${JSON.stringify(options ?? {})}`;

const spokenValue = (label:string, value:number) => translator(
  'js.burndown_chart.chart_value',
  { label, value: formatValue(value, 'en') },
);

const spokenDay = (index:number, ...values:string[]) => translator(
  'js.burndown_chart.chart_day',
  { day: index, values: values.join(', ') },
);

beforeEach(() => {
  Object.entries(THEME_VARIABLES).forEach(([variable, value]) => {
    document.body.style.setProperty(variable, value);
  });
});

afterEach(() => {
  Object.keys(THEME_VARIABLES).forEach((variable) => {
    document.body.style.removeProperty(variable);
  });

  vi.restoreAllMocks();
});

describe('seriesWithNonWorkingDays', () => {
  it('adds a point-less series so the non-working days get a legend entry that toggles them', () => {
    const series = seriesFor(parsed<SeriesKey>(bothSeries(), WEEKEND));

    expect(series).toHaveLength(3);
    expect(series[2]).toEqual({ id: NON_WORKING_KEY, label: NON_WORKING_LABEL, data: [] });
    expect(nonWorkingDatasetIndex(series)).toBe(2);
  });

  // Nothing to paint and nothing to toggle, so chart.js is handed the payload's own series.
  it('leaves the series untouched when there are no bands to paint', () => {
    const data = parsed<SeriesKey>(bothSeries());
    const series = seriesWithNonWorkingDays(data, NON_WORKING_LABEL);

    expect(series).toBe(data.series);
    expect(nonWorkingDatasetIndex(series)).toBeUndefined();
  });
});

describe('seriesHasData', () => {
  it.each<[string, unknown[], unknown[], boolean]>([
    ['reports nothing to draw for an empty payload', [], [], false],
    ['reports something to draw once a series carries a point', bothSeries(), [], true],
    ['ignores the stand-in, which brings no points of its own', [], WEEKEND, false],
  ])('%s', (_name, series, nonWorkingIntervals, expected) => {
    expect(seriesHasData(seriesFor(parsed<SeriesKey>(series, nonWorkingIntervals)))).toBe(expected);
  });
});

describe('chartedRange', () => {
  // The guideline of a burndown reaches the planned finish while its counts stop at the present
  // moment, so taken from the points instead, two charts of one sprint would span two intervals.
  it('spans the window the server charted rather than the extent of the points', () => {
    const data = parsed<SeriesKey>([
      { id: 'created', label: 'Created', data: [point('2026-10-14T09:00:00.000Z', 2)] },
      { id: 'resolved', label: 'Resolved', data: [point('2026-10-15T09:00:00.000Z', 1)] },
    ]);

    expect(chartedRange(data)).toEqual({ min: Date.parse(RANGE.from), max: Date.parse(RANGE.to) });
  });

  // A window collapsed onto a single instant -- the window a payload of one sample is charted over --
  // leaves the axis one tick to place, which chart.js draws on the plot's right edge with no label
  // above a point nothing can reach. Half a step to either side brings both inside the plot, and the
  // step is the payload's own, so the widening is an hour wide for an hourly payload and a day wide
  // for a daily one.
  it.each<[string, 'day'|'hour', number]>([
    ['an hourly payload', 'hour', 30 * 60 * 1000],
    ['a daily payload', 'day', 12 * 60 * 60 * 1000],
  ])('widens a window that collapses onto one instant by half a step each side for %s', (_name, step, halfStep) => {
    const instant = '2026-10-14T09:00:00.000Z';
    const data = parseSeriesChartData<SeriesKey>(JSON.stringify({
      step,
      range: { from: instant, to: instant },
      series: [{ id: 'created', label: 'Created', data: [point(instant, 7)] }],
      nonWorkingIntervals: [],
    }));

    expect(chartedRange(data)).toEqual({ min: Date.parse(instant) - halfStep, max: Date.parse(instant) + halfStep });
  });
});

describe('yAxisMaximum', () => {
  it('keeps the tallest point clear of the top of the plot area', () => {
    const series = seriesFor(parsed<SeriesKey>([
      { id: 'created', label: 'Created', data: [point('2026-10-12T09:00:00.000Z', 8)] },
    ]));

    expect(Y_AXIS_HEADROOM).toBe(1.1);
    expect(yAxisMaximum(series)).toBe(8 * Y_AXIS_HEADROOM);
  });

  it('has no maximum when no series carries a point', () => {
    expect(yAxisMaximum(seriesFor(parsed<SeriesKey>([], WEEKEND)))).toBeUndefined();
  });

  // A gap is no value to keep clear of the top of the plot area, so it is left out of the maximum
  // rather than read as one -- and a payload that is nothing but gaps has none at all.
  it.each<[string, unknown[], number|undefined]>([
    ['leaves a gap out of the highest value', [gap('2026-10-12T09:00:00.000Z'), point('2026-10-12T10:00:00.000Z', 3)], 3 * Y_AXIS_HEADROOM],
    ['has no maximum when every point is a gap', [gap('2026-10-12T09:00:00.000Z')], undefined],
  ])('%s', (_name, data, expected) => {
    const series = seriesFor(parsed<SeriesKey>([{ id: 'created', label: 'Created', data }]));

    expect(yAxisMaximum(series)).toBe(expected);
  });
});

describe('seriesStyleFor', () => {
  it.each<SeriesKey|NonWorkingKey>(['created', 'resolved', NON_WORKING_KEY])(
    'returns the style the chart declares for the id "%s"',
    (id) => {
      expect(seriesStyleFor(SERIES_STYLE, id)).toBe(SERIES_STYLE[id]);
    },
  );

  // The style map is a constant of the chart, so an id the payload carries and the chart does not draw has
  // nothing to be drawn with: it is the payload that is malformed, and naming the id is what lets the chart
  // report it as such rather than fail on a value that was never there.
  it('reports an id the chart does not declare as malformed data rather than returning nothing', () => {
    const [entry] = unlistedSeries();

    expect(() => seriesStyleFor(SERIES_STYLE, entry.id)).toThrow(MalformedChartDataError);
    expect(() => seriesStyleFor(SERIES_STYLE, entry.id)).toThrow(unlistedSeriesMessage(UNLISTED_SERIES_ID));
  });
});

describe('buildDatasets', () => {
  const datasetsOf = (
    series:unknown[],
    nonWorkingIntervals:unknown[] = [],
    style:Record<SeriesKey|NonWorkingKey, SeriesStyle<SeriesKey>> = SERIES_STYLE,
  ) => buildDatasets(seriesFor(parsed<SeriesKey>(series, nonWorkingIntervals)), style);

  // Two points a series, which is where a line has something to draw between: the line is the
  // drawing, so the points themselves stay unpainted. A series of one point is the case below.
  const severalPoints = () => [
    {
      id: 'created',
      label: 'Created',
      data: [point('2026-10-12T09:00:00.000Z', 2), point('2026-10-13T09:00:00.000Z', 3)],
    },
    {
      id: 'resolved',
      label: 'Resolved',
      data: [point('2026-10-12T09:00:00.000Z', 1), point('2026-10-13T09:00:00.000Z', 2)],
    },
  ];

  it('draws no points, keeps them findable, and leaves a line unfilled unless its style says so', () => {
    const [created, resolved] = datasetsOf(severalPoints());

    [created, resolved].forEach((dataset) => {
      expect(dataset.pointRadius).toBe(SERIES_DEFAULTS.pointRadius);
      expect(dataset.pointHitRadius).toBe(SERIES_DEFAULTS.pointHitRadius);
    });
    expect(resolved.fill).toBe(SERIES_DEFAULTS.fill);
    expect(SERIES_DEFAULTS).toEqual({ pointRadius: 0, pointHitRadius: 8, fill: false });
  });

  // A lone sample is the whole of a series, and a radius of zero would leave the plot empty: the
  // single point is drawn instead, which is what makes the one value a payload holds visible.
  it('draws the point of a series holding a single sample', () => {
    const [created] = datasetsOf([{ id: 'created', label: 'Created', data: [point('2026-10-12T09:00:00.000Z', 7)] }]);

    expect(SINGLE_POINT_RADIUS).toBe(3);
    expect(created.pointRadius).toBe(SINGLE_POINT_RADIUS);
  });

  // The payload drops a series that has no points, so styling by dataset position would colour the
  // wrong line as soon as one is absent.
  it('styles a series by its id rather than by its position', () => {
    const [resolved] = datasetsOf([bothSeries()[1]]);

    expect(resolved.label).toBe('Resolved');
    expect(resolved.order).toBe(0);
    expect(resolved.borderColor).toBe(RESOLVED_BORDER);
  });

  // A count of work packages holds until something changes it, so both series step rather than
  // slope between ticks.
  it('holds each series flat until its next tick', () => {
    expect(datasetsOf(bothSeries()).map((dataset) => dataset.stepped)).toEqual(['after', 'after']);
  });

  // Created paints the band and is therefore drawn first, leaving both lines above it.
  it('draws the banded series underneath the other', () => {
    expect(datasetsOf(bothSeries()).map((dataset) => dataset.order)).toEqual([1, 0]);
  });

  it('paints each line in the colour its own style names', () => {
    const [created, resolved] = datasetsOf(bothSeries());

    expect(created).toMatchObject({ borderColor: CREATED_BORDER, backgroundColor: PALE_RED });
    expect(resolved).toMatchObject({ borderColor: RESOLVED_BORDER, backgroundColor: PALE_GREEN });
  });

  // Read on demand rather than held at declaration: the colours come off the document, which at
  // import time has no stylesheet resolved for them to freeze against.
  it('reads the colours off the document when the datasets are built', () => {
    document.body.style.setProperty('--display-red-scale-4', 'rgb(7, 8, 9)');

    const [created] = datasetsOf(bothSeries());

    expect(created.borderColor).toBe('rgb(7, 8, 9)');
  });

  it('fills the band between the two series, red where created leads and green where resolved does', () => {
    const [created, resolved] = datasetsOf(bothSeries());

    expect(created.fill).toEqual({ target: 1, above: PALE_RED, below: PALE_GREEN });
    expect(resolved.fill).toBe(false);
  });

  // The band is addressed by index, so a target resolved where the style is written would point at
  // the stand-in once it joins the series behind it.
  it('bands to the resolved dataset even once the non-working stand-in has joined them', () => {
    const [created] = datasetsOf(bothSeries(), WEEKEND);

    expect(created.fill).toEqual({ target: 1, above: PALE_RED, below: PALE_GREEN });
  });

  it('bands nothing when the series it would span is absent', () => {
    const [created] = datasetsOf([bothSeries()[0]]);

    expect(created.fill).toBe(false);
  });

  // Chart.js reads a missing fill off the background colour, which would fill resolved down to the
  // axis rather than leaving the band to created.
  it('keeps a lone series from filling to the origin', () => {
    const [resolved] = datasetsOf([bothSeries()[1]]);

    expect(resolved.fill).toBe(false);
  });

  // The datasets were the first place a series the chart declares no style for turned into a `TypeError`
  // read out of an `undefined` style, which is what surfaced the engine's own words to the reader: the
  // lookup now names the id, so the chart can report the payload as the malformed thing it is.
  it('reports a series the chart declares no style for rather than failing on undefined', () => {
    expect(() => buildDatasets(unlistedSeries(), SERIES_STYLE)).toThrow(MalformedChartDataError);
    expect(() => buildDatasets(unlistedSeries(), SERIES_STYLE)).toThrow(unlistedSeriesMessage(UNLISTED_SERIES_ID));
  });
});

describe('legendLabels', () => {
  // Chart.js is handed a canvas it measures, and the spec page carries none: one is parsed rather
  // than written into the document, adopted for the length of the example and removed with it.
  // Every chart built here is destroyed in turn, so one example cannot leak into the next.
  const liveCharts:Chart[] = [];
  const liveCanvases:HTMLCanvasElement[] = [];

  beforeAll(() => {
    Chart.register(...registerables);
  });

  afterEach(() => {
    liveCharts.splice(0).forEach((chart) => chart.destroy());
    liveCanvases.splice(0).forEach((canvas) => canvas.remove());
  });

  function canvasForChart():HTMLCanvasElement {
    const parsedDocument = new DOMParser().parseFromString('<canvas width="480" height="320"></canvas>', 'text/html');

    return document.body.appendChild(document.adoptNode(parsedDocument.querySelector('canvas')!));
  }

  function chartFor(
    data:SeriesChartData<SeriesKey>,
    style:Record<SeriesKey|NonWorkingKey, SeriesStyle<SeriesKey>> = SERIES_STYLE,
  ):{ chart:Chart; series:ChartSeries<SeriesKey|NonWorkingKey>[] } {
    const series = seriesFor(data);
    const canvas = canvasForChart();
    // Chart.js types the instance by the points it holds, while the module takes the ambient `Chart`
    // its `generateLabels` callback is handed, so the widening is the one chart.js itself performs.
    const chart = new Chart(canvas, {
      type: 'line',
      data: { datasets: buildDatasets(series, style) },
      options: optionsFor(data, series, style),
    }) as unknown as Chart;

    liveCharts.push(chart);
    liveCanvases.push(canvas);

    return { chart, series };
  }

  function labelsOf(
    data:SeriesChartData<SeriesKey>,
    style:Record<SeriesKey|NonWorkingKey, SeriesStyle<SeriesKey>> = SERIES_STYLE,
  ):LegendItem[] {
    const { chart, series } = chartFor(data, style);

    return legendLabels(chart, series, style);
  }

  // Chart.js lists the datasets in the order they are drawn and colours a swatch from the band it
  // is part of, which would name a series the reader is not looking at.
  it('reads the series in declaration order and keeps each swatch in its own colour', () => {
    const labels = labelsOf(parsed<SeriesKey>(bothSeries(), WEEKEND));

    expect(labels.map((label) => label.datasetIndex)).toEqual([0, 1, 2]);
    expect(labels.map((label) => label.fillStyle)).toEqual([PALE_RED, PALE_GREEN, NON_WORKING_COLOR]);
  });

  it('carries the swatch shape, the dash and the width the style names', () => {
    const dashed:Record<SeriesKey|NonWorkingKey, SeriesStyle<SeriesKey>> = {
      ...SERIES_STYLE,
      resolved: {
        ...SERIES_STYLE.resolved,
        swatch: 'line',
        borderDash: [6, 4],
        borderWidth: 2,
      },
    };

    const [created, resolved] = labelsOf(parsed<SeriesKey>(bothSeries()), dashed);

    // Chart.js derives a circle, no dash and half the border width from the dataset, which the
    // style replaces.
    expect(created).toMatchObject({ pointStyle: 'rect', lineDash: [], lineWidth: 1 });
    expect(resolved).toMatchObject({ pointStyle: 'line', lineDash: [6, 4], lineWidth: 2 });
  });

  // Each label's swatch is read through the same lookup the datasets are built with, and the series it is
  // read against are the caller's rather than the chart's own: an id the chart declares no style for is
  // reported here as well, instead of destructuring a swatch off a value that is not there.
  it('reports a series the chart declares no style for rather than reading a swatch off undefined', () => {
    const { chart } = chartFor(parsed<SeriesKey>(bothSeries()));

    expect(() => legendLabels(chart, unlistedSeries(), SERIES_STYLE)).toThrow(MalformedChartDataError);
    expect(() => legendLabels(chart, unlistedSeries(), SERIES_STYLE))
      .toThrow(unlistedSeriesMessage(UNLISTED_SERIES_ID));
  });
});

describe('datasetRank', () => {
  // A dataset with no series of ours behind it sinks to the bottom rather than jumping to the front.
  it('ranks an id it does not know below every series it does', () => {
    const data = parsed<SeriesKey>([...bothSeries(), { id: 'unknown', label: 'Unlisted', data: [] }]);
    const series = seriesFor(data);

    expect(datasetRank(series, SERIES_STYLE, 0)).toBe(0);
    expect(datasetRank(series, SERIES_STYLE, 2)).toBe(Object.keys(SERIES_STYLE).length);
    expect(datasetRank(series, SERIES_STYLE, undefined)).toBe(Object.keys(SERIES_STYLE).length);
  });
});

describe('buildLineChartOptions', () => {
  interface PluginOptions {
    'primer-colors':{ enabled:boolean };
    'non-working-days':{
      intervals:{ from:string, to:string }[];
      zone:string;
      datasetIndex:number|undefined;
    };
    legend:{ position:string, labels:{ usePointStyle:boolean, pointStyleWidth:number } };
    tooltip:{ itemSort:(a:TooltipItem<'line'>, b:TooltipItem<'line'>) => number };
  }

  interface ScaleOptions {
    x:{ min?:number, max?:number };
    y:{ suggestedMax?:number };
  }

  const optionsAndPluginsFor = (nonWorkingIntervals:unknown[] = []) => {
    const data = parsed<SeriesKey>(bothSeries(), nonWorkingIntervals);
    const series = seriesFor(data);
    const options = optionsFor(data, series, SERIES_STYLE);

    return {
      plugins: options.plugins as unknown as PluginOptions,
      scales: options.scales as unknown as ScaleOptions,
    };
  };

  // Registered globally by the other charts, the plugin would otherwise reassign the colours these
  // charts set deliberately, on every layout.
  it('leaves the colours the series styles set alone', () => {
    expect(optionsAndPluginsFor().plugins['primer-colors']).toEqual({ enabled: false });
  });

  // The bands are painted between two instants of the axis, so the plugin has to be told the same
  // zone the axis is placed in, and which dataset toggles them.
  it('tells the bands plugin the intervals, the zone and the stand-in to follow', () => {
    expect(optionsAndPluginsFor(WEEKEND).plugins['non-working-days']).toEqual({
      intervals: [{ from: '2026-10-17', to: '2026-10-18' }],
      zone: ZONE,
      datasetIndex: 2,
    });
  });

  it('draws the legend at the bottom, in the swatch shape each series names', () => {
    const { legend } = optionsAndPluginsFor().plugins;

    expect(SWATCH_WIDTH).toBe(24);
    expect(legend.position).toBe('bottom');
    expect(legend.labels.usePointStyle).toBe(true);
    expect(legend.labels.pointStyleWidth).toBe(SWATCH_WIDTH);
  });

  // The legend and the tooltip read in the order the styles are declared, whatever order chart.js
  // holds the datasets in.
  it('reads the tooltip in the order the styles are declared', () => {
    const { itemSort } = optionsAndPluginsFor(WEEKEND).plugins.tooltip;
    const item = (datasetIndex:number) => ({ datasetIndex } as TooltipItem<'line'>);

    expect([2, 1, 0].sort((a, b) => itemSort(item(a), item(b)))).toEqual([0, 1, 2]);
  });

  // The counted series stop at the present moment while the guideline beside them runs to the
  // planned finish, so deriving the axis from the points made the two charts span two intervals.
  it('spans the charted window rather than the extent of its own points', () => {
    const { scales } = optionsAndPluginsFor();

    expect(scales.x.min).toBe(Date.parse(RANGE.from));
    expect(scales.x.max).toBe(Date.parse(RANGE.to));
  });
});

// Which series are drawn is the caller's state, and the datasets it hands over state it, so a click on
// the legend chart.js draws is reported to the caller rather than acted on here: a chart that hid the
// series itself as well would be a second owner of one fact, and its own view of the drawing would
// disagree with the control beside it until one of them was pressed again.
describe('a legend entry a reader clicks', () => {
  // Chart.js is handed a canvas it measures, and the spec page carries none: one is parsed rather
  // than written into the document, adopted for the length of the example and removed with it.
  // Every chart built here is destroyed in turn, so one example cannot leak into the next.
  const liveCharts:Chart[] = [];
  const liveCanvases:HTMLCanvasElement[] = [];

  beforeAll(() => {
    Chart.register(...registerables);
  });

  afterEach(() => {
    liveCharts.splice(0).forEach((chart) => chart.destroy());
    liveCanvases.splice(0).forEach((canvas) => canvas.remove());
  });

  function canvasForChart():HTMLCanvasElement {
    const parsedDocument = new DOMParser().parseFromString('<canvas width="480" height="320"></canvas>', 'text/html');

    return document.body.appendChild(document.adoptNode(parsedDocument.querySelector('canvas')!));
  }

  // The click chart.js hands a legend entry to, as the chart resolved it: the one this module installs
  // where the caller reports the click, and chart.js's own default where it does not. The entry clicked
  // is all a click reads of it -- the dataset it stands for, by its place among the datasets, which is
  // how chart.js addresses the series it draws.
  type LegendClick = (event:unknown, item:LegendItem, legend:unknown) => void;

  function chartFor(
    onToggleSeries?:(id:SeriesKey|NonWorkingKey) => void,
  ) {
    const data = parsed<SeriesKey>(bothSeries(), WEEKEND);
    const series = seriesFor(data);
    const canvas = canvasForChart();
    // Chart.js types the instance by the points it holds, while the spec reads the ambient `Chart` the
    // legend's callback is handed, so the widening is the one chart.js itself performs.
    const chart = new Chart(canvas, {
      type: 'line',
      data: { datasets: buildDatasets(series, SERIES_STYLE) },
      options: optionsFor(data, series, SERIES_STYLE, onToggleSeries),
    }) as unknown as Chart;

    liveCharts.push(chart);
    liveCanvases.push(canvas);

    const { legend } = chart.options.plugins as unknown as { legend?:{ onClick?:LegendClick } };
    const { onClick } = legend ?? {};

    if (onClick === undefined) {
      throw new Error('the chart resolved no legend click');
    }

    return {
      chart,
      click: (datasetIndex:number) => onClick.call(legend, {}, { datasetIndex } as LegendItem, { chart }),
    };
  }

  it('reports the series clicked to the caller and draws nothing differently itself', () => {
    const onToggleSeries = vi.fn<(id:SeriesKey|NonWorkingKey) => void>();
    const { chart, click } = chartFor(onToggleSeries);

    click(1);

    // The datasets the chart was handed are [created, resolved, non-working-days], so the entry in the
    // middle is the resolved series, and it is still drawn: the chart hid nothing of its own.
    expect(onToggleSeries).toHaveBeenCalledTimes(1);
    expect(onToggleSeries).toHaveBeenCalledWith('resolved');
    expect([0, 1, 2].map((datasetIndex) => chart.isDatasetVisible(datasetIndex))).toEqual([true, true, true]);
  });

  // The stand-in for the non-working days is a series like the rest: its legend entry is one a reader
  // switches off, and it is named by the id the charts themselves name it by.
  it('reports the non-working days by the id the charts give them', () => {
    const onToggleSeries = vi.fn<(id:SeriesKey|NonWorkingKey) => void>();

    chartFor(onToggleSeries).click(2);

    expect(onToggleSeries).toHaveBeenCalledWith(NON_WORKING_KEY);
  });

  // A chart that reports nothing to its legend leaves the toggle exactly where it was: chart.js hides
  // the dataset itself, which is the behaviour every chart of this module had before the caller could
  // report the click.
  it('leaves chart.js its own toggle where the caller reports nothing', () => {
    const data = parsed<SeriesKey>(bothSeries(), WEEKEND);
    const series = seriesFor(data);
    const { plugins } = optionsFor(data, series, SERIES_STYLE);

    expect(plugins?.legend).not.toHaveProperty('onClick');

    const { chart, click } = chartFor();

    click(0);

    // Chart.js keeps the visibility it toggled on the dataset's metadata rather than in the datasets
    // themselves, which is how it draws the series and how `isDatasetVisible` reports it.
    expect(chart.isDatasetVisible(0)).toBe(false);
    expect(chart.isDatasetVisible(1)).toBe(true);
  });
});

describe('tooltipLabel', () => {
  const item = (y:number|null|undefined, label?:string):TooltipItem<'line'> => ({
    parsed: { y },
    dataset: label === undefined ? {} : { label },
  } as unknown as TooltipItem<'line'>);

  // Values divided across working days carry a fraction; counts and story points do not.
  it.each<[string, number|null|undefined, string]>([
    ['reports a divided value to one fraction digit', 5.25, 'Story points: 5.3'],
    ['leaves a whole count whole', 8, 'Story points: 8'],
    // A gap carries no value to read, and reads as zero rather than as an empty label: the tooltip
    // says the same thing here as it did before a null y could reach it.
    ['leaves a gap without a value at zero', null, 'Story points: 0'],
  ])('%s', (_name, y, expected) => {
    expect(tooltipLabel(item(y, 'Story points'))).toBe(expected);
  });

  it('names no series when the dataset carries no label', () => {
    expect(tooltipLabel(item(8))).toBe(': 8');
  });

  // A payload may serve a zero as -0, which is the zero an arithmetic step left behind rather than a
  // value below it: a reader is told "0" and not "-0", in the sentence of a tooltip as in the summary.
  it('reads a negative zero as the zero it is equal to', () => {
    expect(tooltipLabel(item(-0, 'Guideline'))).toBe('Guideline: 0');
  });
});

describe('defaultTooltipTitle', () => {
  // Names the method the module chose and the instant it handed over, which is the pair the axis
  // and the tooltip have to agree on.
  const formatter = {
    formattedDatetimeAsDate: (iso:string) => `date:${iso}`,
    formattedDatetime: (iso:string) => `datetime:${iso}`,
  };

  const itemAt = (iso:string):TooltipItem<'line'> => ({
    parsed: { x: Date.parse(iso), y: 1 },
    dataset: { label: 'Created' },
  } as unknown as TooltipItem<'line'>);

  // A tick sits at the close of the period it names, which the axis draws on the next gridline, a
  // millisecond being less than a pixel.
  it.each<[string, string, 'day'|'hour', string]>([
    ['names a day end as the date that follows it', '2026-10-16T23:59:59.999Z', 'day', 'date:2026-10-17T00:00:00.000Z'],
    ['names an hour end as the hour it opens', '2026-10-16T09:59:59.999Z', 'hour', 'datetime:2026-10-16T10:00:00.000Z'],
    ['leaves an instant that is genuinely mid-day on its own date', '2026-10-16T09:00:00.000Z', 'day', 'date:2026-10-16T09:00:00.000Z'],
  ])('%s', (_name, instant, step, expected) => {
    expect(defaultTooltipTitle(itemAt(instant), step, formatter)).toBe(expected);
  });

  it('names no period at all when the tooltip holds no item', () => {
    expect(defaultTooltipTitle(undefined, 'day', formatter)).toBe('');
  });
});

describe('closingValuesPerDay', () => {
  const closingOf = (zone:string, series:unknown[] = remainingAndGuideline()) =>
    closingValuesPerDay(seriesFor(parsed<'remaining'|'guideline'>(series)), zone);

  // Remaining is sampled hourly, so a day holds several of its values and one of the guideline's.
  // Each series is reported by the value it closed the day at.
  it('reports each series by the value it closed the day at', () => {
    const [remaining, guideline] = closingOf(ZONE);

    expect(remaining.label).toBe('Story points');
    expect([...remaining.byDay]).toEqual([['2026-10-12', 5], ['2026-10-13', 3]]);
    expect(guideline.label).toBe('Guideline');
    expect([...guideline.byDay]).toEqual([['2026-10-12', 6], ['2026-10-13', 4]]);
  });

  // The days are the reader's rather than UTC's. 23:30Z is already the following morning in
  // Berlin, which is the day the axis places the point under there.
  it.each<[string, string, string]>([
    ['groups the day in the viewer zone', 'Europe/Berlin', '2026-10-13'],
    ['groups the day in UTC when that is the zone', 'UTC', '2026-10-12'],
  ])('%s', (_name, zone, expected) => {
    const series = [{ id: 'remaining', label: 'Story points', data: [point('2026-10-12T23:30:00.000Z', 8)] }];

    expect([...closingOf(zone, series)[0].byDay.keys()]).toEqual([expected]);
  });

  // East of UTC these two instants fall either side of a local midnight, so they are two days.
  it('splits two instants of one UTC day across two days', () => {
    const series = [
      {
        id: 'remaining',
        label: 'Story points',
        data: [point('2026-10-12T10:00:00.000Z', 8), point('2026-10-12T20:00:00.000Z', 5)],
      },
    ];

    expect([...closingOf('Asia/Kolkata', series)[0].byDay]).toEqual([['2026-10-12', 8], ['2026-10-13', 5]]);
  });

  // The stand-in carries no points, so it has no day to announce.
  it('leaves out a series that carries no points', () => {
    const series = seriesFor(parsed<SeriesKey>(bothSeries(), WEEKEND));

    expect(closingValuesPerDay(series, ZONE).map(({ label }) => label)).toEqual(['Created', 'Resolved']);
  });

  // A gap is not a value the day closed at: the day it falls on is left to the points that have
  // one, and a series whose every point is a gap speaks for no day at all, so it is left out.
  it('leaves a gapped day to the series that closed it and drops a series that closed none', () => {
    const series = [
      {
        id: 'remaining',
        label: 'Story points',
        data: [gap('2026-10-12T23:59:59.999Z'), point('2026-10-13T23:59:59.999Z', 3)],
      },
      {
        id: 'guideline',
        label: 'Guideline',
        data: [gap('2026-10-12T23:59:59.999Z'), gap('2026-10-13T23:59:59.999Z')],
      },
    ];

    const [remaining, ...closedNothing] = closingOf(ZONE, series);

    expect([...remaining.byDay]).toEqual([['2026-10-13', 3]]);
    expect(closedNothing).toEqual([]);
  });
});

describe('spokenDays', () => {
  const closingOf = (series:unknown[] = remainingAndGuideline()) =>
    closingValuesPerDay(seriesFor(parsed<'remaining'|'guideline'>(series)), ZONE);

  it('announces each day by what its series closed it at', () => {
    expect(spokenDays(closingOf(), translator, 'en')).toBe([
      spokenDay(1, spokenValue('Story points', 5), spokenValue('Guideline', 6)),
      spokenDay(2, spokenValue('Story points', 3), spokenValue('Guideline', 4)),
    ].join('; '));
  });

  it('omits a series from a day it has no value on', () => {
    const series = [
      { id: 'remaining', label: 'Story points', data: [point('2026-10-12T23:59:59.999Z', 8)] },
      {
        id: 'guideline',
        label: 'Guideline',
        data: [point('2026-10-12T23:59:59.999Z', 8), point('2026-10-13T23:59:59.999Z', 4)],
      },
    ];

    expect(spokenDays(closingOf(series), translator, 'en')).toBe([
      spokenDay(1, spokenValue('Story points', 8), spokenValue('Guideline', 8)),
      spokenDay(2, spokenValue('Guideline', 4)),
    ].join('; '));
  });

  // A day none of the series reached is not announced at all.
  it('announces nothing when no series closes a day', () => {
    expect(spokenDays([], translator, 'en')).toBe('');
  });

  // A day every series left a gap on is not announced either, and it does not count towards the
  // numbering of the days that are: the gap is no number to read out.
  it('does not announce a day every series left a gap on', () => {
    const series = [
      {
        id: 'remaining',
        label: 'Story points',
        data: [point('2026-10-12T23:59:59.999Z', 8), gap('2026-10-13T23:59:59.999Z')],
      },
      {
        id: 'guideline',
        label: 'Guideline',
        data: [point('2026-10-12T23:59:59.999Z', 8), gap('2026-10-13T23:59:59.999Z')],
      },
    ];

    expect(spokenDays(closingOf(series), translator, 'en')).toBe(spokenDay(
      1,
      spokenValue('Story points', 8),
      spokenValue('Guideline', 8),
    ));
  });
});

describe('spokenSummary', () => {
  it('reads the days it spoke into the one summary', () => {
    const closing = closingValuesPerDay(seriesFor(parsed<'remaining'|'guideline'>(remainingAndGuideline())), ZONE);

    expect(spokenSummary(closing, translator, 'en')).toBe(translator(
      'js.burndown_chart.chart_summary',
      { days: spokenDays(closing, translator, 'en') },
    ));
  });
});

describe('formatValue', () => {
  it('rounds to at most two fraction digits', () => {
    expect(formatValue(5.256, 'en')).toBe('5.26');
    expect(formatValue(8, 'en')).toBe('8');
  });

  it('reads the number the way the given locale does', () => {
    expect(formatValue(5.256, 'de')).toBe('5,26');
  });

  // The value a payload serves as -0 is the zero it compares equal to, so the spoken summary says "0".
  it('reads a negative zero as zero', () => {
    expect(formatValue(-0, 'en')).toBe('0');
  });
});

describe('parseSeriesChartData', () => {
  const errorOf = (chartDataString:string):MalformedChartDataError|undefined => {
    try {
      parseSeriesChartData(chartDataString);

      return undefined;
    } catch (error) {
      return error as MalformedChartDataError;
    }
  };

  it('reads a payload the server could have sent', () => {
    expect(parseSeriesChartData<SeriesKey>(chartData(bothSeries(), WEEKEND, 'day'))).toEqual({
      step: 'day',
      range: RANGE,
      series: bothSeries(),
      nonWorkingIntervals: WEEKEND,
    });
  });

  // A gap is a shape the parser accepts, and the point is kept as it arrived: chart.js breaks the
  // line there, so the series still counts as something to draw rather than as an empty chart.
  it('reads a payload holding a gap as something it can still draw', () => {
    const data = parseSeriesChartData<SeriesKey>(chartData([{
      id: 'created',
      label: 'Created',
      data: [
        point('2026-10-12T09:00:00.000Z', 2),
        gap('2026-10-12T10:00:00.000Z'),
        point('2026-10-12T11:00:00.000Z', 1),
      ],
    }]));

    expect(data.series[0].data).toEqual([
      point('2026-10-12T09:00:00.000Z', 2),
      gap('2026-10-12T10:00:00.000Z'),
      point('2026-10-12T11:00:00.000Z', 1),
    ]);
    expect(seriesHasData(seriesFor(data))).toBe(true);
  });

  // Every field these charts read is checked, because a payload missing one of them fails deep in
  // chart.js instead, where nothing left can name the field that was wrong.
  it.each<[string, string]>([
    ['is not JSON at all', 'not json'],
    ['is not an object', JSON.stringify('a payload')],
    ['names no step', JSON.stringify({ range: RANGE, series: [], nonWorkingIntervals: [] })],
    ['names a step it cannot draw', JSON.stringify({ step: 'week', range: RANGE, series: [], nonWorkingIntervals: [] })],
    ['has no range', JSON.stringify({ step: 'day', series: [], nonWorkingIntervals: [] })],
    ['has a range with no parseable bounds', JSON.stringify({
      step: 'day', range: { from: 'not a date', to: RANGE.to }, series: [], nonWorkingIntervals: [],
    })],
    ['holds no series array', JSON.stringify({ step: 'day', range: RANGE, series: {}, nonWorkingIntervals: [] })],
    ['holds no nonWorkingIntervals array', JSON.stringify({ step: 'day', range: RANGE, series: [] })],
    // Below the payload's own shape, the elements it carries are checked one at a time: each row
    // here is the payload the server could send with exactly one element of it broken.
    ['holds a series naming no id', chartData([{ label: 'Created', data: [point('2026-10-12T09:00:00.000Z', 2)] }])],
    ['holds a series naming no label', chartData([{ id: 'created', data: [point('2026-10-12T09:00:00.000Z', 2)] }])],
    ['holds a series without a data array', chartData([{ id: 'created', label: 'Created' }])],
    ['holds a point whose x is not a string', chartData([
      { id: 'created', label: 'Created', data: [{ x: 2, y: 2 }] },
    ])],
    ['holds a point whose y is not a number', chartData([
      { id: 'created', label: 'Created', data: [{ x: '2026-10-12T09:00:00.000Z', y: '2' }] },
    ])],
    // A gap is written as a `null` the producer recorded; a point that carries no `y` at all is a
    // broken payload rather than a gap, and stays refused.
    ['holds a point with no y at all', chartData([
      { id: 'created', label: 'Created', data: [{ x: '2026-10-12T09:00:00.000Z' }] },
    ])],
    ['holds a non-working interval with no from', chartData(bothSeries(), [{ to: WEEKEND[0].to }])],
    ['holds a non-working interval with no to', chartData(bothSeries(), [{ from: WEEKEND[0].from }])],
  ])('reports a payload that %s', (_name, chartDataString) => {
    expect(() => parseSeriesChartData(chartDataString)).toThrow(MalformedChartDataError);
  });

  // The message is what the chart logs, so it names the series and the point the payload failed at
  // rather than only the fact that something did.
  it('names the series and the point an element-level payload fails at', () => {
    const error = errorOf(chartData([{
      id: 'created',
      label: 'Created',
      data: [point('2026-10-12T09:00:00.000Z', 2), { x: '2026-10-12T10:00:00.000Z', y: '2' }],
    }]));

    expect(error).toBeInstanceOf(MalformedChartDataError);
    expect(error?.message).toBe('The series "created" holds no x and y at point 1.');
  });

  it('keeps the cause of a payload that is not JSON', () => {
    const error = errorOf('not json');

    expect(error).toBeInstanceOf(MalformedChartDataError);
    expect(error).toBeInstanceOf(Error);
    expect(error?.name).toBe('MalformedChartDataError');
    expect(error?.cause).toBeInstanceOf(SyntaxError);
  });

  it('reports no error at all for a payload it can draw', () => {
    expect(errorOf(chartData([]))).toBeUndefined();
  });
});

