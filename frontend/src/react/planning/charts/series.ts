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
 * The shared half of the sprint report's charts: a payload of time-stamped points over a window the server
 * fixes, and the datasets, the legend, the tooltip and the spoken summary read off it as plain functions.
 */

import {
  Chart, ChartDataset, ChartEvent, ChartOptions, LegendItem, PointStyle, TooltipItem,
} from 'chart.js';
import moment from 'moment-timezone';
import {
  ChartStep, InstantFormatter, formattedTick, timeChartOptions,
} from './options.timeChart';
import { NonWorkingInterval } from './plugins/nonWorkingDays';

export interface SeriesPoint {
  x:string;
  // `null` is a gap the producer recorded rather than a value, and chart.js draws no segment through it.
  y:number|null;
}

// The non-working days are a series too, standing in for the bands a plugin paints: no points, but a legend entry.
export const NON_WORKING_KEY = 'non-working-days';

export type NonWorkingKey = typeof NON_WORKING_KEY;

export interface ChartSeries<Key extends string> {
  id:Key;
  label:string;
  data:SeriesPoint[];
}

export interface ChartedRange {
  from:string;
  to:string;
}

export interface SeriesChartData<Key extends string> {
  step:ChartStep;
  range:ChartedRange;
  series:ChartSeries<Key>[];
  nonWorkingIntervals:NonWorkingInterval[];
}

export interface SeriesColor {
  border:string;
  background?:string;
}

export interface SeriesBand<Key extends string> {
  to:Key;
  above:() => string;
  below:() => string;
}

export interface SeriesStyle<Key extends string = string> {
  swatch:PointStyle;
  borderWidth:number;
  borderDash?:number[];
  order?:number;
  stepped?:'after';
  fill?:boolean;
  band?:SeriesBand<Key>;
  pointRadius?:number;
  pointHitRadius?:number;
  pointHoverRadius?:number;
  // Read on demand rather than held as a value: the colours come off the document, which has no stylesheet at import.
  color?:() => SeriesColor;
}

export const Y_AXIS_HEADROOM = 1.1;

export const SWATCH_WIDTH = 24;

// chart.js reads a missing `fill` off the background colour, so a line that is not meant to fill has to say so.
export const SERIES_DEFAULTS:Omit<Partial<SeriesStyle>, 'swatch'|'color'> = {
  pointRadius: 0,
  pointHitRadius: 8,
  fill: false,
};

export type Translator = (key:string, options?:Record<string, string|number>) => string;

export class MalformedChartDataError extends Error {
  readonly name = 'MalformedChartDataError';

  constructor(message:string, options:{ cause?:unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    Object.setPrototypeOf(this, MalformedChartDataError.prototype);
  }
}

// Every field is checked here: a payload missing one fails deep inside chart.js, where nothing can name it.
export function parseSeriesChartData<Key extends string>(chartData:string):SeriesChartData<Key> {
  let parsed:unknown;

  try {
    parsed = JSON.parse(chartData);
  } catch (error) {
    throw new MalformedChartDataError('The chart data is not valid JSON.', { cause: error });
  }

  const record = asRecord(parsed);

  if (record === undefined) {
    throw new MalformedChartDataError('The chart data is not an object.');
  }

  return {
    step: parseStep(record.step),
    range: parseRange(record.range),
    series: parseSeries<Key>(record.series),
    nonWorkingIntervals: parseNonWorkingIntervals(record.nonWorkingIntervals),
  };
}

function asRecord(value:unknown):Record<string, unknown>|undefined {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined;
}

function isUnknownArray(value:unknown):value is unknown[] {
  return Array.isArray(value);
}

function parseStep(value:unknown):ChartStep {
  if (value !== 'day' && value !== 'hour') {
    throw new MalformedChartDataError('The chart data has no step of "day" or "hour".');
  }

  return value;
}

function parseRange(value:unknown):ChartedRange {
  const record = asRecord(value);
  const from = record?.from;
  const to = record?.to;

  if (typeof from !== 'string'
    || typeof to !== 'string'
    || Number.isNaN(Date.parse(from))
    || Number.isNaN(Date.parse(to))) {
    throw new MalformedChartDataError('The chart data has no range with a parseable "from" and "to".');
  }

  return { from, to };
}

function parseSeries<Key extends string>(value:unknown):ChartSeries<Key>[] {
  if (!isUnknownArray(value)) {
    throw new MalformedChartDataError('The chart data has no series array.');
  }

  return value.map((entry, index) => {
    const { id, label, data } = asRecord(entry) ?? {};

    if (typeof id !== 'string') {
      throw new MalformedChartDataError(`Series ${index} names no id.`);
    }

    if (typeof label !== 'string') {
      throw new MalformedChartDataError(`The series "${id}" names no label.`);
    }

    return { id: id as Key, label, data: parsePoints(id, data) };
  });
}

function parsePoints(id:string, value:unknown):SeriesPoint[] {
  if (!isUnknownArray(value)) {
    throw new MalformedChartDataError(`The series "${id}" holds no data array.`);
  }

  return value.map((point, index) => {
    const { x, y } = asRecord(point) ?? {};

    if (typeof x !== 'string' || (typeof y !== 'number' && y !== null)) {
      throw new MalformedChartDataError(`The series "${id}" holds no x and y at point ${index}.`);
    }

    return { x, y };
  });
}

function parseNonWorkingIntervals(value:unknown):NonWorkingInterval[] {
  if (!isUnknownArray(value)) {
    throw new MalformedChartDataError('The chart data holds no nonWorkingIntervals array.');
  }

  return value.map((interval, index) => {
    const { from, to } = asRecord(interval) ?? {};

    if (typeof from !== 'string' || typeof to !== 'string') {
      throw new MalformedChartDataError(`The non-working interval ${index} holds no from and to dates.`);
    }

    return { from, to };
  });
}

export function seriesWithNonWorkingDays<Key extends string>(
  data:SeriesChartData<Key>,
  nonWorkingLabel:string,
):ChartSeries<Key|NonWorkingKey>[] {
  const { series, nonWorkingIntervals } = data;

  if (nonWorkingIntervals.length === 0) {
    return series;
  }

  return [...series, { id: NON_WORKING_KEY, label: nonWorkingLabel, data: [] }];
}

export function nonWorkingDatasetIndex<Key extends string>(
  series:ChartSeries<Key|NonWorkingKey>[],
):number|undefined {
  const index = series.findIndex((entry) => entry.id === NON_WORKING_KEY);

  return index === -1 ? undefined : index;
}

export function seriesHasData<Key extends string>(series:ChartSeries<Key|NonWorkingKey>[]):boolean {
  return series.some((entry) => entry.data.length > 0);
}

const HALF_STEP_MS:Record<ChartStep, number> = {
  hour: 30 * 60 * 1000,
  day: 12 * 60 * 60 * 1000,
};

// The server's window, not the series' span: the guideline reaches the planned finish while counts stop now.
export function chartedRange<Key extends string>(data:SeriesChartData<Key>):{ min:number, max:number } {
  const { from, to } = data.range;
  const min = Date.parse(from);
  const max = Date.parse(to);

  if (max > min) {
    return { min, max };
  }

  // A window charted from an instant to itself leaves the axis one tick, which chart.js draws on the edge.
  const halfStep = HALF_STEP_MS[data.step];

  return { min: min - halfStep, max: max + halfStep };
}

// A gap is no value to keep clear of the top of the plot, so the maximum is taken over the numbers alone.
export function yAxisMaximum<Key extends string>(series:ChartSeries<Key|NonWorkingKey>[]):number|undefined {
  const values = series
    .flatMap((entry) => entry.data.map((point) => point.y))
    .filter((value):value is number => value !== null);

  return values.length === 0 ? undefined : Math.max(...values) * Y_AXIS_HEADROOM;
}

// A lone sample has no segment to be read from, so a radius of zero would paint nothing at all.
export const SINGLE_POINT_RADIUS = 3;

/**
 * The style one series is drawn in. A chart declares its series as a constant map, so an id the payload
 * carries and the chart does not draw has no style at all: naming it here reports the payload as
 * malformed, where reading the lookup's `undefined` would throw a `TypeError` out of a render instead.
 */
export function seriesStyleFor<Key extends string>(
  style:Record<Key|NonWorkingKey, SeriesStyle<Key>>,
  id:Key|NonWorkingKey,
):SeriesStyle<Key> {
  const declared:SeriesStyle<Key>|undefined = style[id];

  if (declared === undefined) {
    throw new MalformedChartDataError(`The chart data holds the series "${id}", which this chart does not draw.`);
  }

  return declared;
}

export function buildDatasets<Key extends string>(
  series:ChartSeries<Key|NonWorkingKey>[],
  style:Record<Key|NonWorkingKey, SeriesStyle<Key>>,
):ChartDataset<'line', SeriesPoint[]>[] {
  return series.map((entry) => {
    const {
      swatch: _swatch, color, band, ...dataset
    } = seriesStyleFor(style, entry.id);
    const datasetColor = color?.();

    const built:ChartDataset<'line', SeriesPoint[]> = {
      label: entry.label,
      data: entry.data,
      ...SERIES_DEFAULTS,
      ...dataset,
      ...bandFill(series, band),
      borderColor: datasetColor?.border,
      backgroundColor: datasetColor?.background,
    };

    return entry.data.length === 1 && built.pointRadius === 0
      ? { ...built, pointRadius: SINGLE_POINT_RADIUS }
      : built;
  });
}

// chart.js addresses a dataset by index, so the band's target is resolved as the series are passed in: it still
// reaches `resolved` once the non-working stand-in has joined behind it.
function bandFill<Key extends string>(
  series:ChartSeries<Key|NonWorkingKey>[],
  band:SeriesBand<Key>|undefined,
):Pick<ChartDataset<'line'>, 'fill'>|undefined {
  if (band === undefined) {
    return undefined;
  }

  const target = series.findIndex((entry) => entry.id === band.to);

  return { fill: target === -1 ? false : { target, above: band.above(), below: band.below() } };
}

interface LineChartOptionsArgs<Key extends string> {
  data:SeriesChartData<Key>;
  series:ChartSeries<Key|NonWorkingKey>[];
  style:Record<Key|NonWorkingKey, SeriesStyle<Key>>;
  yAxisTitle:string;
  interaction:ChartOptions<'line'>['interaction'];
  // The bands plugin must be told the same zone, or the two disagree about where a day ends.
  zone:string;
  formatDate:(iso:string) => string;
  formatInstant?:InstantFormatter;
  tooltipTitle?:(items:TooltipItem<'line'>[]) => string;
  // Reported rather than acted on: the caller's state owns which series are drawn, and the datasets state it.
  onToggleSeries?:(id:Key|NonWorkingKey) => void;
}

export function buildLineChartOptions<Key extends string>({
  data,
  series,
  style,
  yAxisTitle,
  interaction,
  zone,
  formatDate,
  formatInstant,
  tooltipTitle,
  onToggleSeries,
}:LineChartOptionsArgs<Key>):ChartOptions<'line'> {
  const formatter:InstantFormatter = formatInstant
    ?? { formattedDatetimeAsDate: formatDate, formattedDatetime: formatDate };

  return {
    ...timeChartOptions({
      zone,
      range: chartedRange(data),
      yTitle: yAxisTitle,
      suggestedMax: yAxisMaximum(series),
      formatDate,
    }),
    interaction,
    plugins: {
      // Registered globally by the other charts, it would otherwise reassign these charts' colours on layout.
      'primer-colors': { enabled: false },
      'non-working-days': {
        intervals: data.nonWorkingIntervals,
        zone,
        datasetIndex: nonWorkingDatasetIndex(series),
      },
      legend: {
        position: 'bottom',
        ...(onToggleSeries === undefined ? {} : { onClick: legendClick(series, onToggleSeries) }),
        labels: {
          usePointStyle: true,
          pointStyleWidth: SWATCH_WIDTH,
          generateLabels: (chart) => legendLabels(chart, series, style),
        },
      },
      tooltip: {
        itemSort: (a, b) => datasetRank(series, style, a.datasetIndex) - datasetRank(series, style, b.datasetIndex),
        callbacks: {
          title: tooltipTitle ?? ((items) => defaultTooltipTitle(items.at(0), data.step, formatter)),
          label: tooltipLabel,
        },
      },
    },
  };
}

// chart.js addresses the dataset clicked by its index, so the series resolve it to the id the caller knows.
function legendClick<Key extends string>(
  series:ChartSeries<Key|NonWorkingKey>[],
  onToggleSeries:(id:Key|NonWorkingKey) => void,
):(_event:ChartEvent, item:LegendItem) => void {
  return (_event, item) => {
    const id = seriesId(series, item.datasetIndex);

    if (id !== undefined) {
      onToggleSeries(id);
    }
  };
}

// Each swatch keeps chart.js's own colours: one in its band's colour would name a series nobody is looking at.
export function legendLabels<Key extends string>(
  chart:Chart,
  series:ChartSeries<Key|NonWorkingKey>[],
  style:Record<Key|NonWorkingKey, SeriesStyle<Key>>,
):LegendItem[] {
  return Chart.defaults.plugins.legend.labels.generateLabels(chart)
    .map((label) => ({ ...label, ...legendStyle(series, style, label.datasetIndex) }))
    .sort((a, b) => datasetRank(series, style, a.datasetIndex) - datasetRank(series, style, b.datasetIndex));
}

function legendStyle<Key extends string>(
  series:ChartSeries<Key|NonWorkingKey>[],
  style:Record<Key|NonWorkingKey, SeriesStyle<Key>>,
  datasetIndex:number|undefined,
):Partial<LegendItem> {
  const key = seriesId(series, datasetIndex);

  if (key === undefined) {
    return {};
  }

  const { swatch, borderDash, borderWidth } = seriesStyleFor(style, key);

  return { pointStyle: swatch, lineDash: borderDash ?? [], lineWidth: borderWidth };
}

// The styles' declared order is the legend and tooltip reading order, not the drawn one -- `order` decides that.
export function datasetRank<Key extends string>(
  series:ChartSeries<Key|NonWorkingKey>[],
  style:Record<Key|NonWorkingKey, SeriesStyle<Key>>,
  datasetIndex:number|undefined,
):number {
  const readingOrder = Object.keys(style);
  const rank = readingOrder.indexOf(seriesId(series, datasetIndex) ?? '');

  return rank === -1 ? readingOrder.length : rank;
}

// The same series in that reading order: the controls beside a canvas are the legend's entries as buttons.
export function seriesInReadingOrder<Key extends string>(
  series:ChartSeries<Key|NonWorkingKey>[],
  style:Record<Key|NonWorkingKey, SeriesStyle<Key>>,
):ChartSeries<Key|NonWorkingKey>[] {
  return series
    .map((entry, index) => ({ entry, rank: datasetRank(series, style, index), index }))
    .sort((a, b) => (a.rank - b.rank) || (a.index - b.index))
    .map(({ entry }) => entry);
}

export function tooltipLabel(item:TooltipItem<'line'>):string {
  const value = magnitudeOf(item.parsed.y ?? 0).toLocaleString(undefined, { maximumFractionDigits: 1 });

  return `${item.dataset.label ?? ''}: ${value}`;
}

// A payload can serve -0, the zero a subtraction left behind: `-0 === 0`, and only the formatter tells them apart.
function magnitudeOf(value:number):number {
  return value === 0 ? 0 : value;
}

export function defaultTooltipTitle(
  item:TooltipItem<'line'>|undefined,
  step:ChartStep,
  formatter:InstantFormatter,
):string {
  return item ? formattedTick(Number(item.parsed.x), step, formatter) : '';
}

function seriesId<Key extends string>(
  series:ChartSeries<Key|NonWorkingKey>[],
  datasetIndex:number|undefined,
):Key|NonWorkingKey|undefined {
  return datasetIndex === undefined ? undefined : series[datasetIndex]?.id;
}

interface SeriesClosingValues {
  label:string;
  byDay:Map<string, number>;
}

// The series run ascending in x, so the last point written under a day is the value it closed at. A day
// whose only point is a gap goes unwritten, and a series that is nothing but gaps speaks for no day.
export function closingValuesPerDay<Key extends string>(
  series:ChartSeries<Key|NonWorkingKey>[],
  zone:string,
):SeriesClosingValues[] {
  return series
    .map((entry) => {
      const byDay = new Map<string, number>();

      entry.data.forEach((point) => {
        if (point.y !== null) {
          byDay.set(moment.tz(point.x, zone).format('YYYY-MM-DD'), point.y);
        }
      });

      return { label: entry.label, byDay };
    })
    .filter(({ byDay }) => byDay.size > 0);
}

// Spoken a day at a time, however finely the series are sampled: an hourly series says what the day ended on.
export function spokenDays(
  closing:SeriesClosingValues[],
  t:Translator,
  locale:string,
):string {
  const days = [...new Set(closing.flatMap(({ byDay }) => [...byDay.keys()]))].sort();

  return days.map((day, index) => {
    const values = closing.flatMap(({ label, byDay }) => {
      const value = byDay.get(day);

      return value === undefined
        ? []
        : [t('js.burndown_chart.chart_value', { label, value: formatValue(value, locale) })];
    });

    return t('js.burndown_chart.chart_day', { day: index + 1, values: values.join(', ') });
  }).join('; ');
}

export function spokenSummary(
  closing:SeriesClosingValues[],
  t:Translator,
  locale:string,
):string {
  return t('js.burndown_chart.chart_summary', { days: spokenDays(closing, t, locale) });
}

export function formatValue(value:number, locale:string):string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(magnitudeOf(value));
}

export { getCSSVariable } from './options.timeChart';

