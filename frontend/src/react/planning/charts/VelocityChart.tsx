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
  Chart, ChartData, ChartOptions, LegendItem, Plugin, registerables,
} from 'chart.js';
import ChartDataLabels from 'chartjs-plugin-datalabels';
import AverageLinePlugin, {
  AVERAGE_LINE_DASH, isAverageLineVisible, toggleAverageLine,
} from './plugins/averageLine';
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

// Long sprint names push the bars apart until the axis reads as a row of ellipses, so the axis
// shortens a name and leaves the whole of it to the data table below the chart.
export const MAX_LABEL_LENGTH = 15;

// Committed, then completed: the order the datasets arrive in, and so the order their colors and
// their legend entries appear in.
export const DATASET_COLORS = ['blue', 'green'] as const;

export const LEGEND_SYMBOL_WIDTH = 40;

// A bar shorter than this has no room for its value inside it and carries the value above it
// instead.
export const MIN_BAR_HEIGHT_FOR_INNER_LABEL = 24;

// Handed to the one chart rather than registered globally: made global, the datalabels plugin
// would relabel every other chart on the page, and the average line would be drawn twice over the
// Angular charts, which bring their own copy of the same plugin.
const CHART_PLUGINS:Plugin<'bar'>[] = [ChartDataLabels, AverageLinePlugin];

// react-chartjs-2 registers only the controller of the chart type it draws, leaving this chart to
// supply the scales, elements, legend and tooltip it also needs.
Chart.register(...registerables);

function truncateLabel(label:string):string {
  return label.length > MAX_LABEL_LENGTH ? `${label.slice(0, MAX_LABEL_LENGTH - 1).trimEnd()}…` : label;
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
    scales: {
      x: {
        grid: { offset: true, color: gridColor },
        ticks: {
          color: fontColor,
          callback(value) {
            return truncateLabel(this.getLabelForValue(value as number));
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
      averageLine: average === null ? {} : {
        value: average,
        label: average.toLocaleString(locale, { maximumFractionDigits: 1 }),
        color: averageColor,
        labelColor: fontColor,
      },
    },
  };
}

/**
 * One sprint report's velocity, drawn where the Angular chart drew it.
 *
 * The drawing is never the only reading: the canvas is named by the summary and described by a
 * table of the same values, both of which carry the payload's own words rather than a translation
 * of this component's, and both of which are hidden from sight. The legend the drawing offers is
 * pictures too, so the same series are on offer as controls beside it.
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
    labels, datasets, summary, sprintColumnTitle, average, averageLabel,
  } = parsed.data;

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
          aria-labelledby={summaryId}
          aria-describedby={tableId}
          {...keyboard}
        />
      </div>
      <ChartControls label={summary} toggles={toggles} />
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
