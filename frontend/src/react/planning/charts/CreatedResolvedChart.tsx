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
// between them, the reading of the axis, and the words that stand in for the picture for a reader who
// cannot see it. Everything the sprint charts share, and the one place a malformed payload is
// reported, is in `useSeriesChart`.

import type { RefObject } from 'react';
import type { Chart, ChartOptions } from 'chart.js';
import { Line } from 'react-chartjs-2';
import {
  NON_WORKING_KEY, NonWorkingKey, SeriesPoint, SeriesStyle, closingValuesPerDay, getCSSVariable, spokenDays,
} from './series';
import { nonWorkingDaysColor } from './plugins/nonWorkingDays';
import { useSeriesChart } from './useSeriesChart';
import type { UseSeriesChartOptions } from './useSeriesChart';
import { NoResults } from '../components/NoResults';
import { useI18n } from '../i18n/useI18n';

export type CreatedResolvedKey = 'created'|'resolved';

// ORDER IS SIGNIFICANT: the legend and the tooltip read in the order these are declared. It is
// not the order the lines are drawn in -- the band is painted with the series that declares it,
// so created takes the higher `order` to be drawn first and leave both lines above the band.
//
// Which of the two leads is the whole question the chart answers, so the band between them is
// red while work is arriving faster than it is finished and green while it is not.
export const CREATED_RESOLVED_SERIES_STYLE:Record<CreatedResolvedKey|NonWorkingKey, SeriesStyle<CreatedResolvedKey>> = {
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

export interface CreatedResolvedChartProps {
  /** The payload as Rails rendered it into the element's `chart-data` attribute. */
  chartData:string;
}

/**
 * One sprint report's created-resolved chart, drawn where the Angular chart drew it.
 *
 * The drawing is never the only reading: the canvas is named and described for a reader who cannot
 * see it, with a description spoken from the same payload the lines are drawn from.
 */
export function CreatedResolvedChart({ chartData }:CreatedResolvedChartProps) {
  const { t } = useI18n();

  // The axis title is also the canvas's name: the chart answers the question its reading asks, and
  // no key for a second name of its own exists.
  const yAxisTitle = t('js.created_resolved_chart.work_packages');

  const {
    data, options, hasChartData, malformed, description, descriptionId, chartRef,
  } = useSeriesChart<CreatedResolvedKey>({
    chartData,
    seriesStyle: CREATED_RESOLVED_SERIES_STYLE,
    yAxisTitle,
    interaction: INTERACTION,
    idPrefix: 'op-created-resolved-chart',
    describe: describeSeries,
  });

  // A payload this chart cannot draw and a payload holding nothing to draw leave the reader in the
  // same place, so both get the blankslate rather than an empty canvas. The diagnostic a malformed
  // payload earns is the shared hook's, and is reported there once.
  if (malformed || !hasChartData || data === null || options === null) {
    return <NoResults />;
  }

  return (
    <div className="position-relative mx-auto op-sprint-chart--canvas">
      <Line
        // The hook hands out the ref it releases on unmount; `react-chartjs-2` types the same slot as
        // one holding `undefined` between charts, so the two are reconciled here rather than by
        // changing what the hook promises.
        ref={chartRef as unknown as RefObject<Chart<'line', SeriesPoint[]>|undefined>}
        data={data}
        options={options}
        role="img"
        aria-label={yAxisTitle}
        aria-describedby={descriptionId}
        fallbackContent={<span id={descriptionId}>{description}</span>}
      />
    </div>
  );
}
