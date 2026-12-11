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

// The sprint report's created-resolved chart: the work packages opened against the ones closed over
// the sprint's window, with the area between the two lines painted so that the reader sees at a
// glance which of them leads.
//
// A port of the Angular chart rather than a rewrite: the payload arrives finished from the server, so
// what this component owns is the drawing it asks for -- the styling of its two series, the band
// between them, the reading of the axis, the controls standing beside it, and the words that stand in
// for the picture for a reader who cannot see it. Everything the sprint charts share, and the one
// place a malformed payload is reported, is in `useSeriesChart`.

import { useCallback, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { Chart, ChartOptions } from 'chart.js';
import { Line } from 'react-chartjs-2';
import {
  NON_WORKING_KEY, NonWorkingKey, SeriesPoint, SeriesStyle, closingValuesPerDay, getCSSVariable, spokenDays,
} from './series';
import { nonWorkingDaysColor } from './plugins/nonWorkingDays';
import { useSeriesChart } from './useSeriesChart';
import type { UseSeriesChartOptions } from './useSeriesChart';
import { ChartControls, useChartTooltipKeyboard } from './chartControls';
import { NoResults } from '../components/NoResults';
import { useI18n } from '../i18n/useI18n';

type CreatedResolvedKey = 'created'|'resolved';

// ORDER IS SIGNIFICANT: the legend and the tooltip read in the order these are declared. It is
// not the order the lines are drawn in -- the band is painted with the series that declares it,
// so created takes the higher `order` to be drawn first and leave both lines above the band.
//
// Which of the two leads is the whole question the chart answers, so the band between them is
// red while work is arriving faster than it is finished and green while it is not.
const CREATED_RESOLVED_SERIES_STYLE:Record<CreatedResolvedKey|NonWorkingKey, SeriesStyle<CreatedResolvedKey>> = {
  created: {
    swatch: 'rect',
    borderWidth: 1,
    order: 1,
    stepped: 'after',
    band: { to: 'resolved', above: paleRed, below: paleGreen },
    color: () => ({
      border: getCSSVariable('--display-red-scale-4', '#e5484d'),
      background: paleRed(),
    }),
  },
  resolved: {
    swatch: 'rect',
    borderWidth: 1,
    order: 0,
    stepped: 'after',
    color: () => ({
      border: getCSSVariable('--display-green-scale-4', '#30a46c'),
      background: paleGreen(),
    }),
  },
  [NON_WORKING_KEY]: {
    swatch: 'rect',
    borderWidth: 0,
    color: () => ({ border: nonWorkingDaysColor(), background: nonWorkingDaysColor() }),
  },
};

function paleRed():string {
  return getCSSVariable('--display-red-scale-2', '#fda5a7');
}

function paleGreen():string {
  return getCSSVariable('--display-green-scale-2', '#b1efc8');
}

// Both series are counted at the same instants, so a cursor reads them by position. The burndown's
// `series-at-x` exists because its guideline runs at another rate; borrowing it here would report
// points this chart never draws together.
const INTERACTION:ChartOptions<'line'>['interaction'] = { mode: 'index', intersect: false };

// The words standing in for the picture: what each series closed each day at, which is the utterance
// the burndown makes of its own series. The reader's locale and the zone the axis placed the points
// in are handed over by the shared hook rather than re-derived here, because a summary keyed to
// another zone would announce days the axis does not draw them under.
//
// It is spoken in `js.burndown_chart.chart_day` and `chart_value`, the generic pair for a value on a
// day: no created-resolved wording exists for it, and this work adds no translation key.
const describeSeries:NonNullable<UseSeriesChartOptions<CreatedResolvedKey>['describe']> = (series, t, locale, zone) => (
  spokenDays(closingValuesPerDay(series, zone), t, locale)
);

// The name the chart gives itself, which is what names its canvas and what its spoken description
// opens with: the payload's own series labels in the order the legend reads them, so a reader meets
// the chart in their own language -- Rails translated those labels into the payload. The non-working
// days stand among the legend entries without being a series the chart counts, so they are no part of
// the name, and a payload carrying no entry at all has no series to be named after and falls back to
// the title of the axis, which is the unit the chart is counted in.
function chartNameOf(entries:{ id:string; label:string }[], fallback:string):string {
  const labels = entries
    .filter((entry) => entry.id !== NON_WORKING_KEY)
    .map((entry) => entry.label);

  return labels.length === 0 ? fallback : labels.join(' / ');
}

interface CreatedResolvedChartProps {
  /** The payload as Rails rendered it into the element's `chart-data` attribute. */
  chartData:string;

  /**
   * The instance's configured date format, as `GET /api/v3/configuration` publishes it and as the
   * Angular chart read it through the timezone service's `getDateFormat()`. It is what an axis tick
   * and a daily tooltip header are spelled in; absent, the locale's own 'L', which is what that
   * service answers for an instance that configures none.
   */
  dateFormat?:string;

  /**
   * The instance's configured time format, as `GET /api/v3/configuration` publishes it and as the
   * Angular chart read it through the timezone service's `getTimeFormat()`. It is what a payload
   * sampled by the hour is spelled in; absent, the locale's own 'LT'.
   */
  timeFormat?:string;
}

/**
 * One sprint report's created-resolved chart, drawn where the Angular chart drew it.
 *
 * The drawing is never the only reading: the canvas is named for the series it counts and described
 * for a reader who cannot see it, with a description spoken from the same payload the lines are
 * drawn from.
 */
export function CreatedResolvedChart({ chartData, dateFormat, timeFormat }:CreatedResolvedChartProps) {
  const { t } = useI18n();

  // The series a reader has switched off, through a control standing beside the canvas. A set rather
  // than a flag per series, because the hook marks every dataset whose series is in it: the drawing
  // then reads as one the reader turned off rather than one the payload left out.
  const [hiddenSeries, setHiddenSeries] = useState<ReadonlySet<CreatedResolvedKey|NonWorkingKey>>(() => new Set());

  // A new set for every press: the hook derives the datasets from the set it is handed, so a set
  // changed in place would leave the drawing as it was.
  const toggleSeries = useCallback((id:CreatedResolvedKey|NonWorkingKey) => {
    setHiddenSeries((hidden) => {
      const next = new Set(hidden);

      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }

      return next;
    });
  }, []);

  // The reading of the values drawn, which titles the y axis. It is not the name of the chart: a
  // reader told the picture shows "Work packages" learns the unit it counts rather than which of the
  // report's charts they are on, so the canvas is named from the payload's own labels instead.
  const yAxisTitle = t('js.created_resolved_chart.work_packages');

  const {
    data, options, hasChartData, malformed, legendEntries, description, descriptionId,
  } = useSeriesChart<CreatedResolvedKey>({
    chartData,
    seriesStyle: CREATED_RESOLVED_SERIES_STYLE,
    yAxisTitle,
    dateFormat,
    timeFormat,
    interaction: INTERACTION,
    hiddenSeries,
    // A click on a swatch the chart itself draws takes the same path as a press on a control beside it:
    // the set held here is the one fact either surface reads, so the two can never disagree.
    onToggleSeries: toggleSeries,
    idPrefix: 'op-created-resolved-chart',
    describe: describeSeries,
  });

  // The handle the keys below read the drawn points through, rather than an instance this component
  // owns: the canvas is chart.js's, and holds it for as long as the canvas is on the page.
  const chartRef = useRef<Chart<'line'>|null>(null);
  const keyboard = useChartTooltipKeyboard(chartRef);

  // A payload this chart cannot draw and a payload holding nothing to draw leave the reader in the
  // same place, so both get the blankslate rather than an empty canvas. The diagnostic a malformed
  // payload earns is the shared hook's, and is reported there once.
  if (malformed || !hasChartData || data === null || options === null) {
    return <NoResults />;
  }

  const chartName = chartNameOf(legendEntries, yAxisTitle);

  // The name is spoken before the days, so that what names the canvas and what describes it agree on
  // which chart this is rather than leaving the reader to infer it from the values alone.
  const spokenDescription = description.length === 0 ? chartName : `${chartName}. ${description}`;

  // One control per entry the legend draws, in the order it draws them, each reading as on while its
  // series is drawn: the legend of a canvas is a picture, and a reader without a pointer reaches the
  // same toggles here.
  const toggles = legendEntries.map((entry) => ({
    label: entry.label,
    shown: !hiddenSeries.has(entry.id),
    toggle: () => {
      toggleSeries(entry.id);
    },
  }));

  return (
    <>
      <div className="position-relative mx-auto op-sprint-chart--canvas">
        <Line
          // A reading handle rather than an owner: the keys spread below read the drawn points
          // through it, while `react-chartjs-2` remains the single owner of the instance's lifetime
          // and releases it when the canvas goes away. `react-chartjs-2` types the slot as one
          // holding `undefined` between charts, so the two are reconciled here rather than by
          // changing what either promises.
          ref={chartRef as unknown as RefObject<Chart<'line', SeriesPoint[]>|undefined>}
          data={data}
          options={options}
          role="img"
          aria-label={chartName}
          aria-describedby={descriptionId}
          fallbackContent={<span id={descriptionId}>{spokenDescription}</span>}
          // The canvas fills the box `op-sprint-chart--canvas` has already sized, so the first painted
          // frame draws in the widget's own box instead of in the 300 by 150 canvas the browser gives
          // one that carries no size. `maintainAspectRatio: false` leaves the drawing itself as it was.
          style={{ width: '100%', height: '100%', display: 'block' }}
          {...keyboard}
        />
      </div>
      <ChartControls label={chartName} toggles={toggles} />
    </>
  );
}
