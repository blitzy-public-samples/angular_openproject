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
 * One sprint report's created-resolved chart: what was opened against what was closed over the sprint's window,
 * the area between them painted. The payload arrives finished; the shared hook is the one place it is reported.
 */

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
import { useChartResize } from './useChartResize';
import { ChartControls, useChartTooltipKeyboard } from './chartControls';
import { NoResults } from '../components/NoResults';
import { useI18n } from '../i18n/useI18n';

type CreatedResolvedKey = 'created'|'resolved';

// ORDER IS SIGNIFICANT: the legend and the tooltip read in this order, and the band is painted with the
// series that declares it -- created takes the higher `order`, so both lines are drawn above the band.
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

// Both series are counted at the same instants, so a cursor reads them by index; the burndown's `series-at-x`
// exists because its guideline runs at another rate, which here would report points the chart never draws together.
const INTERACTION:ChartOptions<'line'>['interaction'] = { mode: 'index', intersect: false };

// Each series spoken as the value it closed each day at, in the generic `chart_day` and `chart_value`
// pair of the burndown: no created-resolved wording exists, and no translation key is added here.
const describeSeries:NonNullable<UseSeriesChartOptions<CreatedResolvedKey>['describe']> = (series, t, locale, zone) => (
  spokenDays(closingValuesPerDay(series, zone), t, locale)
);

// The name the chart gives itself and what its spoken description opens with: the payload's own labels,
// Rails having translated them, with the non-working days no part of it and the axis title the fallback.
function chartNameOf(entries:{ id:string; label:string }[], fallback:string):string {
  const labels = entries
    .filter((entry) => entry.id !== NON_WORKING_KEY)
    .map((entry) => entry.label);

  return labels.length === 0 ? fallback : labels.join(' / ');
}

interface CreatedResolvedChartProps {
  chartData:string;

  dateFormat?:string;

  timeFormat?:string;
}

export function CreatedResolvedChart({ chartData, dateFormat, timeFormat }:CreatedResolvedChartProps) {
  const { t } = useI18n();

  // The series a reader has switched off: the hook marks each dataset whose series is in the set, so the
  // drawing reads as one turned off rather than one the payload left out.
  const [hiddenSeries, setHiddenSeries] = useState<ReadonlySet<CreatedResolvedKey|NonWorkingKey>>(() => new Set());

  // A new set for every press: a set changed in place would leave the drawing as it was.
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

  // The unit the y axis is counted in, which is not the chart's name: "Work packages" names no chart.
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
    // A click on a swatch the chart itself draws takes the same path as a press on a control beside it.
    onToggleSeries: toggleSeries,
    idPrefix: 'op-created-resolved-chart',
    describe: describeSeries,
  });

  // A reading handle rather than an owner: `react-chartjs-2` creates and releases the chart.
  const chartRef = useRef<Chart<'line'>|null>(null);

  // The box the canvas fills: a chart measured for the box it was created in is measured again for this one,
  // so a view that comes back draws at the width it has rather than at the width it was measured with.
  const resizeBox = useChartResize(chartRef);

  const keyboard = useChartTooltipKeyboard(chartRef);

  // A payload this chart cannot read and one holding nothing to draw leave the reader in the same place,
  // so both get the blankslate; the diagnostic a malformed payload earns is the shared hook's, reported once.
  if (malformed || !hasChartData || data === null || options === null) {
    return <NoResults />;
  }

  const chartName = chartNameOf(legendEntries, yAxisTitle);

  const spokenDescription = description.length === 0 ? chartName : `${chartName}. ${description}`;

  const toggles = legendEntries.map((entry) => ({
    label: entry.label,
    shown: !hiddenSeries.has(entry.id),
    toggle: () => {
      toggleSeries(entry.id);
    },
  }));

  return (
    <>
      <div className="position-relative mx-auto op-sprint-chart--canvas" ref={resizeBox}>
        <Line
          // A reading handle: `react-chartjs-2` types the slot as holding `undefined` between charts,
          // which is reconciled here rather than by changing what either promises.
          ref={chartRef as unknown as RefObject<Chart<'line', SeriesPoint[]>|undefined>}
          data={data}
          options={options}
          role="img"
          aria-label={chartName}
          aria-describedby={descriptionId}
          fallbackContent={<span id={descriptionId}>{spokenDescription}</span>}
          // Fills the box `op-sprint-chart--canvas` has sized rather than the browser's 300 by 150 default.
          style={{ width: '100%', height: '100%', display: 'block' }}
          {...keyboard}
        />
      </div>
      <ChartControls label={chartName} toggles={toggles} />
    </>
  );
}
