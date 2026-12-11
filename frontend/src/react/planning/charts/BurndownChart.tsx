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
// The `series-at-x` interaction mode and the ordering plugin that holds a chart to its terms are
// registered by this import, so it is here for that side effect and for nothing it exports.
import './interaction.seriesAtX';
import { useSeriesChart } from './useSeriesChart';
import { ChartControls, useChartTooltipKeyboard } from './chartControls';
import { NoResults } from '../components/NoResults';
import { useI18n } from '../i18n/useI18n';
import { usePageContext } from '../context/pageContext';

// The series a sprint's burndown is made of, apart from the non-working days every sprint chart
// styles alongside its own. Module-private, like the props: nothing outside this file names the series
// a burndown is drawn from. The style below stays exported for this chart's own spec, which reads it.
type BurndownKey = 'remaining'|'guideline'|'projection';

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

// For ongoing sprints the remaining series does not cover the whole of the graph: there is a junction
// where the projection takes over. The tooltip's header is taken from remaining as long as possible and
// only falls back to projection, which keeps the finer granularity on offer for as long as it lasts --
// remaining being the finest sampled of the data series, by the hour and sometimes by the day.
const TOOLTIP_TITLE_FROM:readonly BurndownKey[] = ['remaining', 'projection'];

// The inputs of the chart, module-private: the element host is the only caller, and it names what it
// passes rather than the shape it passes it in.
interface BurndownChartProps {
  /** The payload as Rails rendered it into the element's `chart-data` attribute. */
  chartData:string;

  /**
   * The instance's configured date format, as `GET /api/v3/configuration` publishes it -- the value
   * the Angular chart read through the timezone service's `getDateFormat()`. An axis tick and a
   * daily tooltip header are spelled in it. Absent, the locale's own 'L', which is what that service
   * answered for an instance that configures none, so an instance configuring nothing reads here
   * exactly as it did before this input existed.
   */
  dateFormat?:string;

  /**
   * The instance's configured time format, as `GET /api/v3/configuration` publishes it, read through
   * the timezone service's `getTimeFormat()`. It spells the time of a payload sampled by the hour,
   * in a tooltip header. Absent, the locale's own 'LT', for the same reason as `dateFormat`.
   */
  timeFormat?:string;
}

/**
 * One sprint's burndown: what was left, where that was heading, and the guideline it was planned
 * against, drawn on a canvas the reader is told about rather than shown.
 *
 * The payload is the server's and arrives finished, so nothing here computes a value. The drawing is
 * never the only reading either: the canvas is named by the chart's label and described by a spoken
 * summary of the same series, which is why a payload holding nothing to draw shows the blankslate
 * instead of an empty frame.
 *
 * The instants on the axis and in the tooltip headers are spelled in the instance's own configured
 * formats where the page supplies them, and in the reader's locale formats where it supplies none,
 * which is the reading the Angular chart gave of the same instance.
 */
export function BurndownChart({ chartData, dateFormat, timeFormat }:BurndownChartProps) {
  const { t } = useI18n();
  const { currentUser } = usePageContext();

  // The zone the axis places the points in: the user's, as Rails rendered it into the page head, and
  // the browser's own for a user who has not configured one -- the expression the hook resolves its
  // axis zone with, so the summary counts its days the way the axis draws them.
  const zone = currentUser.timeZone || moment.tz.guess();

  // The series a reader has switched off from the controls beside the canvas. A press replaces the set
  // rather than adding to it, so the drawing is re-rendered from a value React can see has changed, and
  // the empty set is how a chart opens: every series the payload offers is drawn.
  const [hidden, setHidden] = useState<ReadonlySet<BurndownKey|NonWorkingKey>>(new Set());

  // A reading handle rather than an owner: `react-chartjs-2` creates the chart and releases it when the
  // canvas goes away, and this ref is only what a key press reads to walk the points the drawing shows.
  // It is deliberately not the hook's own ref, so the library stays the single owner of the lifetime.
  const chartRef = useRef<Chart<'line'>|null>(null);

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

  // One press turns one series off or back on and leaves the rest as they were: the set is copied and
  // the pressed entry flipped in the copy, so no render sees a set mutated under it.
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
    // A click on a swatch the chart itself draws takes the same path as a press on a control beside it:
    // the set held here is the one fact either surface reads, so the two can never disagree.
    onToggleSeries: toggleSeries,
    idPrefix: DESCRIPTION_ID_PREFIX,
    titleFrom: TOOLTIP_TITLE_FROM,
    describe,
  });

  // The keys that walk the drawn points, spread onto the canvas below: they give it a keyboard path
  // where a pointer would reach the same points, and leave its role and its name to the chart.
  const keyboard = useChartTooltipKeyboard(chartRef);

  // One control per entry the legend draws, in the legend's own order and under the legend's own words:
  // the payload names its series and the chart names the non-working days among them, so no label is
  // chosen here and a control always names the series its entry does.
  const toggles = legendEntries.map((entry) => ({
    label: entry.label,
    shown: !hidden.has(entry.id),
    toggle: () => toggleSeries(entry.id),
  }));

  // Nothing to draw: no series carrying a point, or a payload this chart cannot read at all. The
  // diagnostic for the latter is the hook's, reported once per payload; a frame is not drawn around
  // it here, because a blank plot area with axes and a legend reads as a sprint without a value.
  if (malformed || !hasChartData || data === null || options === null) {
    return <NoResults />;
  }

  return (
    <>
      <div className="position-relative mx-auto op-sprint-chart--canvas">
        <Line
          // The ref holds the instance for the key press to read; `react-chartjs-2` still creates the
          // chart and releases it when the canvas goes away, so nothing here releases it a second time.
          ref={chartRef as unknown as RefObject<Chart<'line', SeriesPoint[]>|undefined>}
          data={data}
          options={options}
          role="img"
          aria-label={t(CHART_LABEL_KEY)}
          aria-describedby={descriptionId}
          // The canvas becomes focusable for the keys that walk its points: what a cursor would report
          // the keys report instead, and the role and the name above stay the chart's own.
          {...keyboard}
          // The description is a child of the canvas rather than a sibling of it, so that it is what
          // the canvas falls back to and what `aria-describedby` names. It is not drawn: a canvas
          // with content is what replaces it.
          fallbackContent={<span id={descriptionId}>{description}</span>}
          // The canvas fills the box `op-sprint-chart--canvas` has already sized, so the first painted
          // frame draws in the widget's own box instead of in the 300 by 150 canvas the browser gives
          // one that carries no size. `maintainAspectRatio: false` leaves the drawing itself as it was.
          style={{ width: '100%', height: '100%', display: 'block' }}
        />
      </div>
      {/* Beside the sizer rather than inside it, so that the controls are the chart's neighbours and
          not part of what the widget's sass gives a height to. */}
      <ChartControls label={t(CHART_LABEL_KEY)} toggles={toggles} />
    </>
  );
}
