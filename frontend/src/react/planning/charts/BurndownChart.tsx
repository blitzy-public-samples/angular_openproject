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

import { useCallback, useMemo } from 'react';
import { Line } from 'react-chartjs-2';
import type { ChartOptions, TooltipItem } from 'chart.js';
import moment from 'moment-timezone';
import {
  ChartSeries, NON_WORKING_KEY, NonWorkingKey, SeriesStyle, Translator,
  closingValuesPerDay, defaultTooltipTitle, getCSSVariable, spokenSummary,
} from './series';
import { nonWorkingDaysColor } from './plugins/nonWorkingDays';
// The `series-at-x` interaction mode and the ordering plugin that holds a chart to its terms are
// registered by this import, so it is here for that side effect and for nothing it exports.
import './interaction.seriesAtX';
import { useSeriesChart } from './useSeriesChart';
import { NoResults } from '../components/NoResults';
import { useI18n } from '../i18n/useI18n';
import { usePageContext } from '../context/pageContext';

// The series a sprint's burndown is made of, apart from the non-working days every sprint chart
// styles alongside its own.
export type BurndownKey = 'remaining'|'guideline'|'projection';

// ORDER IS SIGNIFICANT: the legend and the tooltip read in the order these are declared, which
// is the order a reader meets them -- what is left, where that is heading, the days nothing was
// expected on, and what was planned. Reordering this list reorders both.
// It is not the order the lines are drawn in: datasets are drawn from the highest `order` down,
// so that the filled remaining area sits under the lines, which runs the other way.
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

// The projection continues the remaining series, so the two share a color. Each is read off the
// document when a dataset is built rather than held as a value, so a theme switched since the last
// render is picked up by the next one; the fallback is what a page without the property paints.
function remainingColor():string {
  return getCSSVariable('--display-red-scale-6', '#c50d28');
}

function remainingColorBackground():string {
  return getCSSVariable('--display-red-scale-2', '#fda5a7');
}

function guidelineColor():string {
  return getCSSVariable('--fgColor-muted', '#59636e');
}

// The two strings this chart names itself with. The summary and the tooltip labels are keyed by the
// shared chart modules, and every key read here already exists in the backlogs module's locale file.
const CHART_LABEL_KEY = 'js.burndown_chart.chart_label';
const Y_AXIS_TITLE_KEY = 'js.burndown_chart.story_points';

// The first half of the id a chart points its `aria-describedby` at, which the hook completes with a
// counter so that two charts on one page describe themselves separately.
const DESCRIPTION_ID_PREFIX = 'op-burndown-chart-description';

// Asked by position, not by index: the remaining series is sampled hourly for most of a sprint
// while the guideline is sampled once a day, so the two do not share their x values.
const INTERACTION:ChartOptions<'line'>['interaction'] = { mode: 'series-at-x', intersect: false };

// The two readings of an instant a tooltip header is named with: the date alone for a payload
// sampled daily, and the date with the time for one sampled hourly. They are the locale's own
// defaults -- 'L' and 'L LT' -- and are the readings the axes themselves use.
interface InstantReadings {
  formattedDatetimeAsDate(iso:string):string;
  formattedDatetime(iso:string):string;
}

// The payload is read here for its granularity alone, which the hook that draws the series keeps to
// itself: a header closes the hour or the day its series was sampled in, so the one field is read
// rather than the whole payload parsed a second time. A payload without a usable step never reaches
// this chart's canvas -- the hook renders the no-results state for it -- so the fallback only has to
// be a step something is drawn with.
function chartedStep(chartData:string):'day'|'hour' {
  try {
    const parsed = JSON.parse(chartData) as { step?:unknown };

    return parsed.step === 'day' ? 'day' : 'hour';
  } catch {
    return 'hour';
  }
}

// The hook builds the same pair of readings for its own tooltip header and keeps them private, and
// the module declaring that shape is not one this file may reach into; the call site below holds
// this to it, so a chart that named an instant differently from the axis would not compile.
function instantFormatter(zone:string):InstantReadings {
  return {
    formattedDatetimeAsDate: (iso) => moment.tz(iso, zone).format('L'),
    formattedDatetime: (iso) => moment.tz(iso, zone).format('L LT'),
  };
}

export interface BurndownChartProps {
  /** The payload as Rails rendered it into the element's `chart-data` attribute. */
  chartData:string;
}

/**
 * One sprint's burndown: what was left, where that was heading, and the guideline it was planned
 * against, drawn on a canvas the reader is told about rather than shown.
 *
 * The payload is the server's and arrives finished, so nothing here computes a value. The drawing is
 * never the only reading either: the canvas is named by the chart's label and described by a spoken
 * summary of the same series, which is why a payload holding nothing to draw shows the blankslate
 * instead of an empty frame.
 */
export function BurndownChart({ chartData }:BurndownChartProps) {
  const { t } = useI18n();
  const { currentUser } = usePageContext();

  // The zone the axis places the points in: the user's, as Rails rendered it into the page head, and
  // the browser's own for a user who has not configured one -- the expression the hook resolves its
  // axis zone with, so the summary counts its days the way the axis draws them.
  const zone = currentUser.timeZone || moment.tz.guess();

  const formatter = useMemo(() => instantFormatter(zone), [zone]);
  const step = useMemo(() => chartedStep(chartData), [chartData]);

  // Spoken a day at a time, however finely the series are sampled. Each one is reported by the
  // value it closed at, so an hourly Remaining series says what the day ended on rather than
  // reading out two dozen numbers, and a series sampled daily already has only that one.
  const describe = useCallback(
    (series:ChartSeries<BurndownKey|NonWorkingKey>[], translate:Translator, locale:string):string => spokenSummary(
      closingValuesPerDay(series, zone),
      translate,
      locale,
    ),
    [zone],
  );

  // For ongoing sprints, the remaining data series does not cover the whole of the graph.
  // There is a junction where the projection series takes over.
  // The tooltip's title is taken from remaining as long as possible and will only fall back
  // to projection. That way, the finer granularity is offered as long as it is available.
  // The remaining series has the finest granularity of all the data series (by hour - sometimes by day).
  const tooltipTitle = useCallback(
    (items:TooltipItem<'line'>[], series:ChartSeries<BurndownKey|NonWorkingKey>[]):string => {
      const itemFor = (id:BurndownKey) => items.find((item) => series[item.datasetIndex]?.id === id);
      const dated = itemFor('remaining') ?? itemFor('projection') ?? items.at(0);

      return dated === undefined ? '' : defaultTooltipTitle(dated, step, formatter);
    },
    [step, formatter],
  );

  const {
    data, options, hasChartData, malformed, description, descriptionId,
  } = useSeriesChart<BurndownKey>({
    chartData,
    seriesStyle: BURNDOWN_SERIES_STYLE,
    yAxisTitle: t(Y_AXIS_TITLE_KEY),
    interaction: INTERACTION,
    idPrefix: DESCRIPTION_ID_PREFIX,
    tooltipTitle,
    describe,
  });

  // Nothing to draw: no series carrying a point, or a payload this chart cannot read at all. The
  // diagnostic for the latter is the hook's, reported once per payload; a frame is not drawn around
  // it here, because a blank plot area with axes and a legend reads as a sprint without a value.
  if (malformed || !hasChartData || data === null || options === null) {
    return <NoResults />;
  }

  return (
    <div className="position-relative mx-auto op-sprint-chart--canvas">
      <Line
        // react-chartjs-2 creates the chart, holds it and releases it when the canvas goes away, so
        // the instance is not also handed to the hook's ref: two owners of one chart destroy it
        // twice, the second release running against an instance already let go.
        data={data}
        options={options}
        role="img"
        aria-label={t(CHART_LABEL_KEY)}
        aria-describedby={descriptionId}
        // The description is a child of the canvas rather than a sibling of it, so that it is what
        // the canvas falls back to and what `aria-describedby` names. It is not drawn: a canvas
        // with content is what replaces it.
        fallbackContent={<span id={descriptionId}>{description}</span>}
      />
    </div>
  );
}
