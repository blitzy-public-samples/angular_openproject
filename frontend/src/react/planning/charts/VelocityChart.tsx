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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bar } from 'react-chartjs-2';
import {
  CartesianScaleOptions, Chart, ChartData, ChartOptions, FontSpec, LegendItem, Plugin, registerables, Scale,
} from 'chart.js';
import { toFont } from 'chart.js/helpers';
import ChartDataLabels from 'chartjs-plugin-datalabels';
import AverageLinePlugin, {
  AVERAGE_LINE_DASH, isAverageLineVisible, toggleAverageLine,
} from './plugins/averageLine';
import LegendTouchTargetsPlugin from './plugins/legendTouchTargets';
import { getCSSVariable } from './series';
import { ChartControls, useChartTooltipKeyboard } from './chartControls';
import { NoResults } from '../components/NoResults';
import { useI18n } from '../i18n/useI18n';

// The velocity of the last sprints as the server finished it: the sprint labels, one dataset per
// counted series, and the words standing in for the drawing for a reader who cannot see it.
export interface VelocityChartData {
  labels:string[];
  datasets:{ label:string; data:number[] }[];
  average:number|null;
  averageLabel:string;
  yAxisTitle:string;
  summary:string;
  sprintColumnTitle:string;
}

interface VelocityChartProps {
  /** The payload as the server rendered it into the element's `chart-data` attribute. */
  chartData:string;
}

// A name longer than the room its tick has is shortened to that room, and the whole of it is left to
// the data table below the chart. The room is the axis' own width divided among the ticks it draws,
// measured in the font those ticks are drawn in rather than counted in characters: a name the axis has
// room for stays whole however long it is, and one that runs past its room is shortened until it fits
// instead of overflowing into the label beside it.
const AVERAGE_GLYPH_WIDTH = 7;
const ELLIPSIS = '…';

// Committed, then completed: the order the datasets arrive in, and so the order their colors and
// their legend entries appear in.
export const DATASET_COLORS = ['blue', 'green'] as const;

export const LEGEND_SYMBOL_WIDTH = 40;

// A bar shorter than this has no room for its value inside it and carries the value above it
// instead.
export const MIN_BAR_HEIGHT_FOR_INNER_LABEL = 24;

// Handed to the one chart rather than registered globally: made global, the datalabels plugin
// would relabel every other chart on the page, and the average line would be drawn twice over the
// Angular charts, which bring their own copy of the same plugin. The legend's hit boxes are widened
// here for the same reason: this chart does not go through the hook that registers it for the others.
const CHART_PLUGINS:Plugin<'bar'>[] = [ChartDataLabels, AverageLinePlugin, LegendTouchTargetsPlugin];

// react-chartjs-2 registers only the controller of the chart type it draws, leaving this chart to
// supply the scales, elements, legend and tooltip it also needs.
Chart.register(...registerables);

// The room one tick's label has: the axis divides its own width among the ticks it draws.
function tickBudget(scale:Scale):number {
  return scale.width / Math.max(scale.ticks.length, 1);
}

// How wide the label is drawn, measured in the chart's own context with the ticks' own font set on it.
// The tick font is the scale's own over the chart's, resolved the way chart.js resolves it, so a label
// is measured in the typeface it will be drawn in. The tick font these charts write is a plain object;
// one a caller scripted is not resolved here, and falls back to the chart's own base font through
// `toFont`. A context that cannot measure text -- one with no 2d implementation behind it, which
// answers no width at all -- is stood in for by an average glyph width, which turns the same room into
// a count of characters.
function labelWidth(scale:Scale, label:string):number {
  const { ctx } = scale.chart;
  const tickOptions = (scale.options as CartesianScaleOptions).ticks;
  const font = toFont(tickOptions.font as Partial<FontSpec>, scale.chart.options.font).string;

  ctx.save();
  ctx.font = font;
  const { width } = ctx.measureText(label);
  ctx.restore();

  return width > 0 ? width : label.length * AVERAGE_GLYPH_WIDTH;
}

// A sprint's name as the axis can draw it: whole where it fits the room its tick has, and otherwise
// shortened by as little as it takes, with the ellipsis standing for the rest.
export function fitTickLabel(scale:Scale, label:string):string {
  const budget = tickBudget(scale);

  if (labelWidth(scale, label) <= budget) {
    return label;
  }

  for (let length = label.length - 1; length > 0; length -= 1) {
    const shortened = `${label.slice(0, length).trimEnd()}${ELLIPSIS}`;

    if (labelWidth(scale, shortened) <= budget) {
      return shortened;
    }
  }

  return ELLIPSIS;
}

interface ChartIds {
  summaryId:string;
  tableId:string;
}

let chartInstanceCount = 0;

// The ids the canvas points at have to be unique across the page and usable in a selector, which a
// counter gives and React's generated ids do not.
function nextChartIds():ChartIds {
  chartInstanceCount += 1;

  return {
    summaryId: `op-velocity-chart-summary-${chartInstanceCount}`,
    tableId: `op-velocity-chart-table-${chartInstanceCount}`,
  };
}

type ChartPayload =
  | { state:'ready'; data:VelocityChartData }
  | { state:'empty' }
  | { state:'malformed'; reason:string };

function asRecord(value:unknown):Record<string, unknown>|undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function isUnknownArray(value:unknown):value is unknown[] {
  return Array.isArray(value);
}

function isText(value:unknown):value is string {
  return typeof value === 'string';
}

function isStringArray(value:unknown):value is string[] {
  return isUnknownArray(value) && value.every((entry) => typeof entry === 'string');
}

function isNumberArray(value:unknown):value is number[] {
  return isUnknownArray(value) && value.every((entry) => typeof entry === 'number');
}

function isDataset(value:unknown):value is VelocityChartData['datasets'][number] {
  const record = asRecord(value);

  return record !== undefined && isText(record.label) && isNumberArray(record.data);
}

function isDatasetArray(value:unknown):value is VelocityChartData['datasets'] {
  return isUnknownArray(value) && value.every(isDataset);
}

function malformed(reason:string):ChartPayload {
  return { state: 'malformed', reason };
}

function problemOf(error:unknown):string {
  return error instanceof Error ? error.message : 'an unknown error';
}

// The payload is the server's, so a shape this chart cannot draw is reported rather than drawn as
// an empty chart: the reader is told there is nothing to show, and the reason is logged once. An
// attribute carrying no text at all is not such a shape -- there is no payload to read and nothing
// wrong to report -- so it takes the empty state, which is shown without the diagnostic.
function parseChartData(chartData:string):ChartPayload {
  if (chartData.trim() === '') {
    return { state: 'empty' };
  }

  let parsed:unknown;

  try {
    parsed = JSON.parse(chartData) as unknown;
  } catch (error) {
    return malformed(`it is not valid JSON (${problemOf(error)})`);
  }

  const record = asRecord(parsed);

  if (record === undefined) {
    return malformed('it is not a JSON object');
  }

  const {
    labels, datasets, average, averageLabel, yAxisTitle, summary, sprintColumnTitle,
  } = record;

  if (!isStringArray(labels)) {
    return malformed('its "labels" are not a list of strings');
  }

  if (!isDatasetArray(datasets)) {
    return malformed('its "datasets" are not a list of { label, data } entries with numeric values');
  }

  if (average !== null && typeof average !== 'number') {
    return malformed('its "average" is neither a number nor null');
  }

  if (!isText(averageLabel)) {
    return malformed('its "averageLabel" is not text');
  }

  if (!isText(yAxisTitle)) {
    return malformed('its "yAxisTitle" is not text');
  }

  if (!isText(summary)) {
    return malformed('its "summary" is not text');
  }

  if (!isText(sprintColumnTitle)) {
    return malformed('its "sprintColumnTitle" is not text');
  }

  const data:VelocityChartData = {
    labels, datasets, average, averageLabel, yAxisTitle, summary, sprintColumnTitle,
  };

  return hasNothingToDraw(data) ? { state: 'empty' } : { state: 'ready', data };
}

// No sprints, or no value in any of them: the server has nothing to draw, which is not a defect
// and so is shown without the diagnostic a malformed payload earns.
function hasNothingToDraw({ labels, datasets }:VelocityChartData):boolean {
  return labels.length === 0 || datasets.every((dataset) => dataset.data.length === 0);
}

function buildChartData(data:VelocityChartData|undefined, hidden:ReadonlySet<number>):ChartData<'bar'> {
  if (data === undefined) {
    return { labels: [], datasets: [] };
  }

  const { labels, datasets } = data;

  return {
    labels,
    // A series a reader switched off is marked rather than taken out: chart.js draws the rest and
    // keeps the marked one, struck through, in the legend it draws -- which is what a chart that
    // arrived with the same series hidden would read. `react-chartjs-2` assigns the new datasets
    // onto the chart on the next render, as it does for a payload change.
    datasets: datasets.map((dataset, index) => ({
      ...dataset,
      hidden: hidden.has(index),
      backgroundColor: getCSSVariable(`--display-${DATASET_COLORS[index]}-scale-2`),
      borderColor: getCSSVariable(`--display-${DATASET_COLORS[index]}-scale-6`),
      borderWidth: 1,
    })),
  };
}

function buildChartOptions(
  data:VelocityChartData|undefined,
  locale:string,
  onToggleDataset:(index:number) => void,
  onToggleAverage:() => void,
):ChartOptions<'bar'> {
  if (data === undefined) {
    return {};
  }

  const { average, averageLabel, yAxisTitle } = data;
  const fontColor = getCSSVariable('--body-font-color');
  const gridColor = getCSSVariable('--borderColor-muted');
  const averageColor = getCSSVariable('--fgColor-muted');

  // The average the line reports, written the way the line's own label writes it: the payload's word
  // for the line and one fraction digit, so the tooltip and the drawing spell it the same.
  const averageReading = average === null ? undefined : average.toLocaleString(locale, { maximumFractionDigits: 1 });

  const averageLegendItems = (chart:Chart):LegendItem[] => (average === null ? [] : [{
    text: averageLabel,
    hidden: !isAverageLineVisible(chart),
    pointStyle: 'line',
    strokeStyle: averageColor,
    lineDash: AVERAGE_LINE_DASH,
    lineWidth: 1,
    fontColor,
  }]);

  return {
    responsive: true,
    maintainAspectRatio: false,
    color: fontColor,
    // A bar the sprint counted nothing in has no height to be hit, and the reading of a zero bar is
    // exactly the reading a reader needs. The whole slot of a sprint is therefore reported -- every
    // dataset at that label, whether or not the cursor is over a bar -- as the burndown reports the
    // instant its cursor is nearest to.
    interaction: { mode: 'index', intersect: false },
    hover: { mode: 'index', intersect: false },
    scales: {
      x: {
        grid: { offset: true, color: gridColor },
        ticks: {
          color: fontColor,
          callback(value) {
            return fitTickLabel(this, this.getLabelForValue(value as number));
          },
        },
      },
      y: {
        beginAtZero: true,
        grace: '10%',
        grid: { color: gridColor },
        ticks: { color: fontColor, maxTicksLimit: 3 },
        title: { display: true, text: yAxisTitle, color: fontColor },
      },
    },
    plugins: {
      // Registered globally by other charts, it would otherwise reassign the colors this chart
      // sets deliberately, on every layout.
      'primer-colors': { enabled: false },
      legend: {
        position: 'bottom',
        // A click on the legend the drawing carries is the same act as a press on the button beside it,
        // so it takes the same path: the dataset clicked is reported to the component holding which
        // datasets are drawn, and the average line -- a plugin's fact rather than a dataset's -- to the
        // component that mirrors it. Nothing is flipped here either way, because chart.js's own toggle
        // would be a second owner of a fact the buttons already report.
        onClick(_event, item) {
          if (item.datasetIndex === undefined) {
            onToggleAverage();

            return;
          }

          onToggleDataset(item.datasetIndex);
        },
        labels: {
          usePointStyle: true,
          pointStyleWidth: LEGEND_SYMBOL_WIDTH,
          generateLabels: (chart) => [
            ...Chart.defaults.plugins.legend.labels.generateLabels(chart).map((item) => ({ ...item, pointStyle: 'rect' as const })),
            ...averageLegendItems(chart),
          ],
        },
      },
      datalabels: {
        anchor: 'end',
        align: ({ chart, dataset, dataIndex }) => {
          const yScale = chart.scales.y;
          const barHeight = yScale.getPixelForValue(0) - yScale.getPixelForValue(dataset.data[dataIndex] as number);

          return barHeight < MIN_BAR_HEIGHT_FOR_INNER_LABEL ? 'end' : 'start';
        },
        color: fontColor,
        font: { weight: 'bold' },
      },
      tooltip: {
        callbacks: {
          // The average line is a plugin's fact rather than a dataset's, so no tooltip item can report
          // it: its reading is added to the body of the tooltip instead, while the line is drawn.
          afterBody() {
            if (averageReading === undefined || !isAverageLineVisible(this.chart)) {
              return [];
            }

            return [`${averageLabel}: ${averageReading}`];
          },
        },
      },
      averageLine: average === null ? {} : {
        value: average,
        label: averageReading,
        color: averageColor,
        labelColor: fontColor,
      },
    },
  };
}

// The name the chart gives itself, which is what names its canvas: the payload's own labels for the
// series it counts, in the order the legend draws them. It is the same convention the created-resolved
// chart names itself by, and it is deliberately not the summary: the summary is a sentence, and a
// sentence read as an image's name is announced in full before the reader reaches the drawing it
// describes -- which is what the description is for. The words are the payload's, Rails having
// translated them into it, so nothing is translated here and no key is added: no `js.*` key names this
// chart. A payload carrying no dataset has no series to be named after, and falls back to the title of
// the axis, which is the unit the chart is counted in.
function chartNameOf(datasets:VelocityChartData['datasets'], fallback:string):string {
  const labels = datasets.map((dataset) => dataset.label);

  return labels.length === 0 ? fallback : labels.join(' / ');
}

/**
 * One sprint report's velocity, drawn where the Angular chart drew it.
 *
 * The drawing is never the only reading: the canvas is named for the series it counts and described by
 * the summary sentence, and the payload's own values are on offer beside it as a table. All three carry
 * the payload's own words rather than a translation of this component's, and the summary and the table
 * are hidden from sight. The legend the drawing offers is pictures too, so the same series are on offer
 * as controls beside it.
 */
export function VelocityChart({ chartData }:VelocityChartProps) {
  const { locale } = useI18n();
  const idsRef = useRef<ChartIds|undefined>(undefined);
  const loggedReason = useRef<string|undefined>(undefined);

  // The datasets a reader has switched off, by the place the payload gives them: this chart's
  // datasets are the payload's own, so a place among them is the only identity a control has.
  const [hiddenDatasets, setHiddenDatasets] = useState<ReadonlySet<number>>(() => new Set());

  // Whether the average line is drawn. The plugin keeps that fact on the chart instance, which no
  // render reads; this is the same fact held where the control standing beside the drawing can
  // report it, and it is taken back from the drawing whenever the control changes it.
  const [averageShown, setAverageShown] = useState(true);

  // The handle the keys and the average line's control reach the drawing through. The instance is
  // `react-chartjs-2`'s -- it creates it and releases it with the canvas -- and this holds it only
  // for as long as it is there.
  const chartRef = useRef<Chart<'bar'>|null>(null);
  const keyboard = useChartTooltipKeyboard(chartRef);

  // Settled once rather than per render: an id that moved would leave the canvas pointing at
  // nothing.
  idsRef.current ??= nextChartIds();

  const { summaryId, tableId } = idsRef.current;
  const parsed = useMemo(() => parseChartData(chartData), [chartData]);
  const ready = parsed.state === 'ready' ? parsed.data : undefined;
  const barChartData = useMemo(() => buildChartData(ready, hiddenDatasets), [ready, hiddenDatasets]);

  // A new set for every press, so that the datasets are rebuilt for it: a set changed in place
  // would leave the drawing as it was.
  const toggleDataset = useCallback((index:number) => {
    setHiddenDatasets((hidden) => {
      const next = new Set(hidden);

      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }

      return next;
    });
  }, []);

  // The average line is the plugin's rather than a dataset, so it is switched off on the instance
  // itself. Nothing is drawn before the instance exists, so a press then has no line to switch; once
  // it does, the state is read back off the drawing rather than assumed.
  const toggleAverage = useCallback(() => {
    const chart = chartRef.current;

    if (chart === null) {
      return;
    }

    toggleAverageLine(chart);
    setAverageShown(isAverageLineVisible(chart));
  }, []);

  // The options are built once the two handlers exist, so that a click on the legend the drawing carries
  // reaches the very same handlers the controls beside it call: one path for the drawn entry and one for
  // its button, and one owner of what each reports.
  const barChartOptions = useMemo(
    () => buildChartOptions(ready, locale, toggleDataset, toggleAverage),
    [ready, locale, toggleDataset, toggleAverage],
  );

  // Reported after the render commits rather than in the render body: a render React discards under
  // concurrent rendering would otherwise log for a payload the reader never saw, and the guard
  // would then swallow the genuine report of the same payload. A re-render of a payload already
  // reported must not pile up diagnostics either, so the reason logged is remembered; a different
  // payload earns its own line.
  useEffect(() => {
    if (parsed.state === 'malformed' && loggedReason.current !== parsed.reason) {
      loggedReason.current = parsed.reason;
      console.error(`The velocity chart cannot be drawn: ${parsed.reason}.`);
    }
  }, [parsed]);

  if (parsed.state !== 'ready') {
    return <NoResults />;
  }

  const {
    labels, datasets, summary, sprintColumnTitle, average, averageLabel, yAxisTitle,
  } = parsed.data;

  // The words that name the drawing and the words that describe it are two different readings of one
  // payload: the name is the series, and the description is the sentence the server wrote about them.
  const chartName = chartNameOf(datasets, yAxisTitle);

  // One control per entry the legend draws, in the order it draws them: the payload's datasets as it
  // lists them, then the average line where the payload carries one. The average line is not a
  // series of the payload's, so its label is the payload's own word for it rather than a dataset's.
  const toggles = [
    ...datasets.map((dataset, index) => ({
      label: dataset.label,
      shown: !hiddenDatasets.has(index),
      toggle: () => {
        toggleDataset(index);
      },
    })),
    ...(average === null ? [] : [{
      label: averageLabel,
      shown: averageShown,
      toggle: toggleAverage,
    }]),
  ];

  return (
    <>
      <div className="position-relative" style={{ height: '320px' }}>
        <Bar
          ref={chartRef}
          data={barChartData}
          options={barChartOptions}
          plugins={CHART_PLUGINS}
          role="img"
          aria-label={chartName}
          aria-describedby={summaryId}
          // The canvas fills the box the container has already sized -- its height is the 320px above --
          // so the first painted frame draws in the widget's own box instead of in the 300 by 150 canvas
          // the browser gives one that carries no size. `maintainAspectRatio: false` leaves the drawing
          // itself as it was.
          style={{ width: '100%', height: '100%', display: 'block' }}
          {...keyboard}
        />
      </div>
      {/* The controls are named the way the canvas is, so the group a reader lands in and the drawing it
          acts on are called the same thing -- a sentence names neither. */}
      <ChartControls label={chartName} toggles={toggles} />
      {/* The sentence the canvas describes itself with, and the values it can only spell out: the table
          is the linear reading of the drawing, so it stays in the DOM for a reader walking the page
          rather than being reached through the canvas' description. */}
      <p id={summaryId} className="sr-only">{summary}</p>
      <table id={tableId} className="sr-only">
        <thead>
          <tr>
            <th scope="col">{sprintColumnTitle}</th>
            {datasets.map((dataset) => (
              <th key={dataset.label} scope="col">{dataset.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {labels.map((sprint, sprintIndex) => (
            <tr key={`${sprint}-${sprintIndex}`}>
              <th scope="row">{sprint}</th>
              {datasets.map((dataset) => (
                <td key={dataset.label}>{dataset.data[sprintIndex]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
