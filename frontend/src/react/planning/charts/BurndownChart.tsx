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

import { useCallback, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { Line } from 'react-chartjs-2';
import type { Chart, ChartOptions } from 'chart.js';
import moment from 'moment-timezone';
import {
  ChartSeries, NON_WORKING_KEY, NonWorkingKey, SeriesPoint, SeriesStyle, Translator,
  closingValuesPerDay, getCSSVariable, spokenSummary,
} from './series';
import { nonWorkingDaysColor } from './plugins/nonWorkingDays';
// Registered by this import for its side effect: the `series-at-x` mode and the ordering plugin.
import './interaction.seriesAtX';
import { useSeriesChart } from './useSeriesChart';
import { useChartResize } from './useChartResize';
import { ChartControls, useChartTooltipKeyboard } from './chartControls';
import { NoResults } from '../components/NoResults';
import { useI18n } from '../i18n/useI18n';
import { usePageContext } from '../context/pageContext';

// The series a sprint's burndown is drawn from; the style stays exported for this chart's own spec.
type BurndownKey = 'remaining'|'guideline'|'projection';

// ORDER IS SIGNIFICANT: the legend and the tooltip read in the order these are declared, while the
// datasets are drawn from the highest `order` down, so the filled remaining area sits under the lines.
export const BURNDOWN_SERIES_STYLE:Record<BurndownKey|NonWorkingKey, SeriesStyle<BurndownKey>> = {
  remaining: {
    swatch: 'rect',
    borderDash: [],
    borderWidth: 1,
    order: 3,
    stepped: 'after',
    fill: true,
    color: () => ({
      border: remainingColor(),
      background: remainingColorBackground(),
    }),
  },
  projection: {
    swatch: 'line',
    borderDash: [6, 4],
    borderWidth: 1,
    order: 2,
    color: () => ({ border: remainingColor() }),
  },
  [NON_WORKING_KEY]: {
    swatch: 'rect',
    borderDash: [],
    borderWidth: 0,
    color: () => ({ border: nonWorkingDaysColor(), background: nonWorkingDaysColor() }),
  },
  guideline: {
    swatch: 'line',
    borderDash: [],
    borderWidth: 2,
    order: 1,
    pointHoverRadius: 0,
    color: () => ({ border: guidelineColor() }),
  },
};

// The projection continues the remaining line, so the two share a colour.
function remainingColor():string {
  return getCSSVariable('--display-red-scale-6', '#c50d28');
}

function remainingColorBackground():string {
  return getCSSVariable('--display-red-scale-2', '#fda5a7');
}

function guidelineColor():string {
  return getCSSVariable('--fgColor-muted', '#59636e');
}

// The two keys this chart reads itself: the name it gives its canvas and the unit its axis counts in.
// The spoken summary's words are keyed in `./series`, and every other word it draws arrives in the payload.
const CHART_LABEL_KEY = 'js.burndown_chart.chart_label';
const Y_AXIS_TITLE_KEY = 'js.burndown_chart.story_points';

// Half of the id the canvas points its `aria-describedby` at; the hook adds a counter to keep charts apart.
const DESCRIPTION_ID_PREFIX = 'op-burndown-chart-description';

// Asked by position, not by index: remaining is sampled hourly while the guideline is sampled daily.
const INTERACTION:ChartOptions<'line'>['interaction'] = { mode: 'series-at-x', intersect: false };

// Remaining is the finer sampled of the two and the projection only takes over where it stops, so the
// tooltip's header is taken from remaining as long as possible and falls back to the projection.
const TOOLTIP_TITLE_FROM:readonly BurndownKey[] = ['remaining', 'projection'];

interface BurndownChartProps {
  chartData:string;

  dateFormat?:string;

  timeFormat?:string;
}

/**
 * One sprint's burndown, its canvas named by the chart's label and described by a spoken summary of
 * the same series, so a payload holding nothing to draw shows the blankslate rather than an empty frame.
 */
export function BurndownChart({ chartData, dateFormat, timeFormat }:BurndownChartProps) {
  const { t } = useI18n();
  const { currentUser } = usePageContext();

  // The zone the axis places the points in, so the summary counts days the way the axis draws them.
  const zone = currentUser.timeZone || moment.tz.guess();

  // The series a reader switched off; the empty set is how a chart opens, with every series drawn.
  const [hidden, setHidden] = useState<ReadonlySet<BurndownKey|NonWorkingKey>>(new Set());

  // A reading handle rather than an owner: `react-chartjs-2` creates and releases the chart.
  const chartRef = useRef<Chart<'line'>|null>(null);

  // The box the canvas fills: a chart measured for the box it was created in is measured again for this one,
  // so a view that comes back draws at the width it has rather than at the width it was measured with.
  const resizeBox = useChartResize(chartRef);

  // Spoken a day at a time, however finely sampled: each day reported by the value it closed at.
  const describe = useCallback(
    (series:ChartSeries<BurndownKey|NonWorkingKey>[], translate:Translator, locale:string):string => spokenSummary(
      closingValuesPerDay(series, zone),
      translate,
      locale,
    ),
    [zone],
  );

  // A copy of the set per press, so no render sees a set mutated under it.
  const toggleSeries = useCallback((id:BurndownKey|NonWorkingKey) => {
    setHidden((current) => {
      const next = new Set(current);

      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }

      return next;
    });
  }, []);

  const {
    data, options, hasChartData, malformed, legendEntries, description, descriptionId,
  } = useSeriesChart<BurndownKey>({
    chartData,
    seriesStyle: BURNDOWN_SERIES_STYLE,
    yAxisTitle: t(Y_AXIS_TITLE_KEY),
    dateFormat,
    timeFormat,
    interaction: INTERACTION,
    hiddenSeries: hidden,
    // A click on a swatch the chart itself draws takes the same path as a press on a control beside it.
    onToggleSeries: toggleSeries,
    idPrefix: DESCRIPTION_ID_PREFIX,
    titleFrom: TOOLTIP_TITLE_FROM,
    describe,
  });

  // The keys that walk the drawn points, spread onto the canvas below.
  const keyboard = useChartTooltipKeyboard(chartRef);

  const toggles = legendEntries.map((entry) => ({
    label: entry.label,
    shown: !hidden.has(entry.id),
    toggle: () => toggleSeries(entry.id),
  }));

  // Nothing to draw: no series carrying a point, or a payload this chart cannot read, whose diagnostic
  // the hook reports once. No frame is drawn instead: an empty plot reads as a sprint without a value.
  if (malformed || !hasChartData || data === null || options === null) {
    return <NoResults />;
  }

  return (
    <>
      <div className="position-relative mx-auto op-sprint-chart--canvas" ref={resizeBox}>
        <Line
          ref={chartRef as unknown as RefObject<Chart<'line', SeriesPoint[]>|undefined>}
          data={data}
          options={options}
          role="img"
          aria-label={t(CHART_LABEL_KEY)}
          aria-describedby={descriptionId}
          {...keyboard}
          // A child of the canvas, so it is what the canvas falls back to and what `aria-describedby` names.
          fallbackContent={<span id={descriptionId}>{description}</span>}
          // Fills the box `op-sprint-chart--canvas` has sized rather than the browser's 300 by 150 default.
          style={{ width: '100%', height: '100%', display: 'block' }}
        />
      </div>
      {/* Beside the sizer rather than inside it, so the widget's sass gives the controls no height. */}
      <ChartControls label={t(CHART_LABEL_KEY)} toggles={toggles} />
    </>
  );
}
