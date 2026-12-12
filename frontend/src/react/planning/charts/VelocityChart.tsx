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
import { useChartResize } from './useChartResize';
import { ChartControls, useChartTooltipKeyboard } from './chartControls';
import { NoResults } from '../components/NoResults';
import { useI18n } from '../i18n/useI18n';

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
  chartData:string;
}

// A name is shortened to the room its tick has, never to a count of characters: the room is the axis'
// own width divided among its ticks, and the width measured in the font the ticks are drawn in.
const AVERAGE_GLYPH_WIDTH = 7;
const ELLIPSIS = '…';

// Committed, then completed: the order the datasets arrive in, and so the order their colors appear in.
export const DATASET_COLORS = ['blue', 'green'] as const;

export const LEGEND_SYMBOL_WIDTH = 40;

export const MIN_BAR_HEIGHT_FOR_INNER_LABEL = 24;

// Handed to the one chart rather than registered globally: made global, the datalabels plugin would
// relabel every other chart on the page and the average line would be drawn twice over charts that
// register the same plugin themselves.
const CHART_PLUGINS:Plugin<'bar'>[] = [ChartDataLabels, AverageLinePlugin, LegendTouchTargetsPlugin];

// `react-chartjs-2` registers only the controller of the chart type it draws, not the scales and
// elements this chart also needs.
Chart.register(...registerables);

function tickBudget(scale:Scale):number {
  return scale.width / Math.max(scale.ticks.length, 1);
}

// Measured in the chart's own context in the ticks' own font, resolved the way chart.js resolves it; a
// context that cannot measure text falls back to an average glyph width.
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

// A shape this chart cannot draw is reported rather than drawn as an empty chart, and logged once. An
// attribute carrying no text is not such a shape: there is nothing to report, so it takes the empty state.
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
    // A series a reader switched off is marked rather than taken out, so chart.js keeps it struck through
    // in the legend. Every dataset states its own `hidden`, because `react-chartjs-2` merges each new
    // dataset onto the one it holds rather than replacing it.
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
    // The whole slot of a sprint is reported, every dataset at that label, because a bar the sprint
    // counted nothing in has no height to be hit and its reading of zero is the reading a reader needs.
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
      // Registered globally by other charts, it would otherwise reassign the colors set here on every layout.
      'primer-colors': { enabled: false },
      legend: {
        position: 'bottom',
        // A click on the legend the drawing carries takes the same path as a press on the button beside it:
        // nothing is flipped here, because chart.js's own toggle would be a second owner of that fact.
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
          // The average line is a plugin's fact, so no tooltip item can report it: its reading is added here.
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

// The name the canvas carries: the payload's own labels, Rails having translated them, and the axis title
// for a payload with no dataset. It is deliberately not the summary, which belongs in the description.
function chartNameOf(datasets:VelocityChartData['datasets'], fallback:string):string {
  const labels = datasets.map((dataset) => dataset.label);

  return labels.length === 0 ? fallback : labels.join(' / ');
}

export function VelocityChart({ chartData }:VelocityChartProps) {
  const { locale } = useI18n();
  const idsRef = useRef<ChartIds|undefined>(undefined);
  const loggedReason = useRef<string|undefined>(undefined);

  // The datasets a reader has switched off, by their place in the payload: their only identity here.
  const [hiddenDatasets, setHiddenDatasets] = useState<ReadonlySet<number>>(() => new Set());

  // The same fact the plugin keeps on the chart instance, held where a render can read it.
  const [averageShown, setAverageShown] = useState(true);

  // A reading handle rather than an owner: `react-chartjs-2` creates and releases the chart.
  const chartRef = useRef<Chart<'bar'>|null>(null);
  const resizeBox = useChartResize(chartRef);
  const keyboard = useChartTooltipKeyboard(chartRef);

  // Settled once rather than per render: an id that moved would leave the canvas pointing at nothing.
  idsRef.current ??= nextChartIds();

  const { summaryId, tableId } = idsRef.current;
  const parsed = useMemo(() => parseChartData(chartData), [chartData]);
  const ready = parsed.state === 'ready' ? parsed.data : undefined;
  const barChartData = useMemo(() => buildChartData(ready, hiddenDatasets), [ready, hiddenDatasets]);

  // A new set for every press: a set changed in place would leave the drawing as it was.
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

  // The line is the plugin's, not a dataset, so it is switched on the instance; the state read back off it.
  const toggleAverage = useCallback(() => {
    const chart = chartRef.current;

    if (chart === null) {
      return;
    }

    toggleAverageLine(chart);
    setAverageShown(isAverageLineVisible(chart));
  }, []);

  // Built once the two handlers exist, so a click on the drawn legend reaches the handlers the controls call.
  const barChartOptions = useMemo(
    () => buildChartOptions(ready, locale, toggleDataset, toggleAverage),
    [ready, locale, toggleDataset, toggleAverage],
  );

  // Reported after the render commits, so a render React discards under concurrent rendering logs
  // nothing; the reason is remembered so a re-render does not report the same payload twice.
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

  const chartName = chartNameOf(datasets, yAxisTitle);

  // One control per legend entry, in the order it draws them, the average line last.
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
      <div className="position-relative" style={{ height: '320px' }} ref={resizeBox}>
        <Bar
          ref={chartRef}
          data={barChartData}
          options={barChartOptions}
          plugins={CHART_PLUGINS}
          role="img"
          aria-label={chartName}
          aria-describedby={summaryId}
          // Fills the box the container has sized rather than the browser's 300 by 150 canvas default.
          style={{ width: '100%', height: '100%', display: 'block' }}
          {...keyboard}
        />
      </div>
      {/* Named the way the canvas is, so the group a reader lands in and the drawing it acts on match. */}
      <ChartControls label={chartName} toggles={toggles} />
      {/* The sentence the canvas describes itself with, and the table that spells its values out: the table
          is the linear reading, so it stays in the DOM rather than behind the canvas' description. */}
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
