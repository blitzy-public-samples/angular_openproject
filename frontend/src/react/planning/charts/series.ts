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

// What the sprint report's charts are, apart from the series they draw: a payload of time-stamped
// points over a window the server fixes, styled per series, with the non-working days among them,
// a legend and a tooltip that read in the same order, and the axes of `options.timeChart`.
//
// Shared rather than copied, for the same reason the axis skeleton is: two charts read side by
// side stop being comparable as soon as one of them orders, rounds or colors a little differently.
//
// What is left to a chart is what actually differs: its series keys and their styling, the
// interaction mode, the y axis title, and which point a tooltip takes its header from.
//
// The payload arrives finished from the server, so nothing here computes a value: these are the
// rendering decisions a series chart makes, as plain functions over that payload.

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
  // `null` is a gap the producer recorded rather than a value: chart.js draws no segment through
  // it. See `parsePoints` for the shape a series is held to.
  y:number|null;
}

// The non-working days are a series too, standing in for the bands a plugin paints. It brings no
// points, so chart.js draws nothing for it, but it earns the legend entry and the visibility that
// make it behave like the rest. A chart therefore names only its own keys and styles this one
// alongside them.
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

// Define how to paint the area between this series and another one. Depending on whether which series is ahead,
// a different color can be chosen. The colors are read on demand for the reason the series colors are.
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
  // Read on demand rather than held as a value: the colors come off the document, which at import
  // time has no stylesheet resolved yet for them to freeze against. Being a call does not make them
  // follow a theme switched afterwards -- that waits for the datasets to be built again.
  color?:() => SeriesColor;
}

// Keeps the tallest point clear of the top of the plot area.
export const Y_AXIS_HEADROOM = 1.1;

// Chart.js takes a swatch shape per legend item but the decision to honor it at all is global,
// hence usePointStyle on the labels.
export const SWATCH_WIDTH = 24;

// True of every line, and overridable by any of them: the points are never drawn, but they stay
// wide enough to be found by a cursor that is not exactly on one. Chart.js reads a missing `fill`
// off the background color, so a line that is not meant to fill has to say so.
export const SERIES_DEFAULTS:Omit<Partial<SeriesStyle>, 'swatch'|'color'> = {
  pointRadius: 0,
  pointHitRadius: 8,
  fill: false,
};

// How a chart reads a translation: the shape of the application's `t`, passed in rather than
// imported, so that this module stays free of the locale seam and of everything that depends on it.
export type Translator = (key:string, options?:Record<string, string|number>) => string;

// The payload is the server's, so a shape this module cannot draw is reported as such rather than
// quietly rendered as an empty chart: the caller decides what an undrawable payload looks like,
// and it is the only place that logs.
export class MalformedChartDataError extends Error {
  readonly name = 'MalformedChartDataError';

  constructor(message:string, options:{ cause?:unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    // Keeps `instanceof` working once the class is transpiled to a plain function.
    Object.setPrototypeOf(this, MalformedChartDataError.prototype);
  }
}

// Every field these charts read is checked, because a payload missing one of them fails somewhere
// deep in chart.js instead, where nothing left can name the field that was wrong.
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

// What a series is held to. It is dense in x, one point per tick of the charted window, and each
// point's `y` is a number or `null`. A `null` is a gap, not a malformed payload: chart.js leaves the
// line open there and draws the rest, which is what the Angular chart did with the same payload, so
// a producer that starts emitting gaps gets a drawn gap deliberately instead of a blank chart.
// Anything else about a point -- no `x`, an `x` that is not a string, a `y` that is neither a number
// nor `null` -- is a payload this module cannot draw and is refused as a whole.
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

// The non-working days join the series they are drawn among, without data points but present, so
// that the legend and its toggle reach them through chart.js. Their label is the caller's, it being
// the one thing here that is translated.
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

// Half of one tick of the axis, in the step the payload is sampled at: the room a collapsed window is
// widened by, so that the one sample it holds sits mid-plot rather than on its right edge.
const HALF_STEP_MS:Record<ChartStep, number> = {
  hour: 30 * 60 * 1000,
  day: 12 * 60 * 60 * 1000,
};

// The window the server charted, which the series need not fill: the burndown's guideline reaches
// the planned finish while counts stop at the present moment. Taken from the data instead, two
// charts of the same sprint would span different intervals.
export function chartedRange<Key extends string>(data:SeriesChartData<Key>):{ min:number, max:number } {
  const { from, to } = data.range;
  const min = Date.parse(from);
  const max = Date.parse(to);

  if (max > min) {
    return { min, max };
  }

  // A window the server charted from an instant to the same instant -- a payload carrying a single
  // sample -- gives the axis one tick to place, which chart.js draws on the plot's edge with no label
  // and above no visible point. Half a step to either side puts that one sample, and the tick naming
  // it, inside the plot; a window of any width at all is left exactly as the server charted it.
  const halfStep = HALF_STEP_MS[data.step];

  return { min: min - halfStep, max: max + halfStep };
}

export function yAxisMaximum<Key extends string>(series:ChartSeries<Key|NonWorkingKey>[]):number|undefined {
  // A gap is no value to keep clear of the top of the plot area, so the maximum is taken over the
  // numbers alone, and a payload that is nothing but gaps suggests none at all.
  const values = series
    .flatMap((entry) => entry.data.map((point) => point.y))
    .filter((value):value is number => value !== null);

  return values.length === 0 ? undefined : Math.max(...values) * Y_AXIS_HEADROOM;
}

// A lone sample is the whole of what a series has to show: there is no segment to draw through it,
// so a radius of zero would paint nothing at all and leave the plot empty. Such a point is drawn,
// while a series of two points or more keeps the radius its style gives it and is read from its line.
export const SINGLE_POINT_RADIUS = 3;

// Everything the style holds but the swatch, which belongs to the legend, is already a dataset
// property under its own name. The colors are the style's own thunk, called here rather than at
// declaration, so that a document whose stylesheets have since resolved is read as it stands.
export function buildDatasets<Key extends string>(
  series:ChartSeries<Key|NonWorkingKey>[],
  style:Record<Key|NonWorkingKey, SeriesStyle<Key>>,
):ChartDataset<'line', SeriesPoint[]>[] {
  return series.map((entry) => {
    const {
      swatch: _swatch, color, band, ...dataset
    } = style[entry.id];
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

// The band is painted towards another series, and chart.js addresses a dataset by its index among
// them. The target is therefore resolved here, against the series as they are passed in, rather
// than where the style is written: the band still reaches `resolved` once the non-working stand-in
// has joined the series behind it. A band naming a series that is not drawn is not filled at all,
// rather than filled towards whichever dataset happens to occupy the target's place.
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

// The arguments of `buildLineChartOptions`, kept beside it rather than exported: the builder is the
// module's public shape for them, and nothing outside reads them on their own.
interface LineChartOptionsArgs<Key extends string> {
  data:SeriesChartData<Key>;
  series:ChartSeries<Key|NonWorkingKey>[];
  style:Record<Key|NonWorkingKey, SeriesStyle<Key>>;
  yAxisTitle:string;
  interaction:ChartOptions<'line'>['interaction'];
  // The zone the axis places instants in, which the bands plugin must be told as well, or the two
  // disagree about where a day ends.
  zone:string;
  // Given an ISO instant, the date as the reader's OpenProject settings spell it. It is what the
  // axis ticks read, and what a daily tooltip header reads.
  formatDate:(iso:string) => string;
  // Optional, and the reason a payload sampled hourly keeps naming the hour it closes: both forms
  // of the instant formatter, where `formatDate` carries the date alone. Without it the header
  // reads the date, and a chart that needs the finer reading passes `tooltipTitle` instead.
  formatInstant?:InstantFormatter;
  // Takes over the header of the tooltip entirely, for a chart that takes it from one series in
  // preference to the others.
  tooltipTitle?:(items:TooltipItem<'line'>[]) => string;
  // The reader switched a series off or on from the legend the chart draws, which is the same act the
  // controls standing beside the canvas perform. It is reported rather than acted on here: which series
  // are drawn is the caller's own state, and the datasets it hands over already state it, so a legend
  // click that also flipped chart.js's internal visibility would be a second owner of that one fact and
  // the two would disagree until one of them was pressed again. Absent, the legend keeps chart.js's own
  // toggle, which is what a chart leaves to it where its series are not a reader's to switch off.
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
      // Registered globally by the other charts, it would otherwise reassign the colors
      // these charts set deliberately, on every layout.
      'primer-colors': { enabled: false },
      'non-working-days': {
        intervals: data.nonWorkingIntervals,
        zone,
        datasetIndex: nonWorkingDatasetIndex(series),
      },
      legend: {
        position: 'bottom',
        // Where the caller reports the legend, the entry clicked is named to it and nothing is hidden
        // here: the datasets this chart was handed state which series are drawn, so hiding one as well
        // would leave two owners of the same fact. A chart that reports nothing to the legend keeps
        // chart.js's own toggle.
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

// What the legend does with a click where the caller reports one: chart.js addresses the dataset clicked
// by its index among the datasets, and the series are what those datasets were built from, so the entry
// is resolved to the id the caller knows the series by -- the same reading `legendStyle` and `datasetRank`
// take of the same index. An entry with no series of ours behind it reports nothing, because a place in
// the datasets that the payload did not produce is not a series a reader can have switched.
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

// Each swatch keeps the colors chart.js derived for it, which is why only the shape, the dash and
// the width come from the style: a swatch painted in its band's color would name a series the
// reader is not looking at. The order is the reading order, whatever order chart.js lists them in.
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

  const { swatch, borderDash, borderWidth } = style[key];

  return { pointStyle: swatch, lineDash: borderDash ?? [], lineWidth: borderWidth };
}

// The order the styles are declared in is the order the legend and the tooltip read the series in,
// which is not the order they are drawn in -- `order` decides that. A dataset with no series of
// ours behind it sinks to the bottom rather than jumping to the front.
export function datasetRank<Key extends string>(
  series:ChartSeries<Key|NonWorkingKey>[],
  style:Record<Key|NonWorkingKey, SeriesStyle<Key>>,
  datasetIndex:number|undefined,
):number {
  const readingOrder = Object.keys(style);
  const rank = readingOrder.indexOf(seriesId(series, datasetIndex) ?? '');

  return rank === -1 ? readingOrder.length : rank;
}

// The same series in that reading order, for a caller that needs the list rather than one rank: the
// controls standing beside a canvas are the legend's entries as buttons, so their sequence has to be
// the legend's sequence -- a reader tabbing through them would otherwise toggle the series in an order
// the drawing does not show. It is stated through `datasetRank` rather than as a second sort order, so
// the legend, the tooltip and the controls cannot drift apart. The sort is stable: the order the
// series are passed in is kept between two of equal rank, and a series no style declares sinks to the
// end rather than to the front.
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
  // Values divided across working days carry a fraction; counts and story points do not, and are
  // left as they are.
  const value = magnitudeOf(item.parsed.y ?? 0).toLocaleString(undefined, { maximumFractionDigits: 1 });

  return `${item.dataset.label ?? ''}: ${value}`;
}

// A payload can serve a value as -0, which is the zero a subtraction left behind rather than a
// number below it: `-0 === 0`, and only the formatter can tell them apart. Every reading of a value
// -- the numbers a tooltip and the spoken summary spell -- goes through here, so a zero reads as
// "0" wherever it is reported and no magnitude is changed on the way.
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

// What one series closed each day at, keyed by the day in the viewer's zone: the zone the axis
// places the points in, so that a day here is the day the reader sees them under. Module-private
// like the builder's arguments: `closingValuesPerDay` and the two readers below are what a chart
// calls, and nothing outside names the shape they pass between them.
interface SeriesClosingValues {
  label:string;
  byDay:Map<string, number>;
}

// The series run ascending in x, so writing each point under its day leaves the last one written
// -- the value the day closed at -- as the one that stands for it. A gap is not a value the day
// closed at, so a day whose only point is a gap goes unwritten and is spoken from the series that
// did close it; a series that is nothing but gaps therefore speaks for no day at all and is left out.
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

// Spoken a day at a time, however finely the series are sampled: an hourly series says what the day
// ended on rather than reading out two dozen numbers, and a series sampled daily already has only
// that one. The days are the union of the series' own, so a day none of them reached is not
// announced at all.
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

// The one definition of it stays in the leaf module the axes are drawn from; it is re-exported here
// so that a chart imports a single module for its colors.
export { getCSSVariable } from './options.timeChart';

