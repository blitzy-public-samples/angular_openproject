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

// The hook form of the series chart: the graph `SeriesChartComponent` derives with signals, derived
// here for the charts React renders, so that both read one payload the same way.
//
// What the Angular base class keeps in `computed` signals is what this hook keeps in `useMemo`: the
// parsed payload, the series with the non-working days among them, the datasets, the axes and the
// legend of `options.timeChart`, and the spoken summary behind the canvas. What it keeps in a field
// -- the chart instance to release -- is the ref a caller hands to `react-chartjs-2`.
//
// Nothing here computes a value: the payload arrives finished from the server, so these are the
// rendering decisions a series chart makes. What outlives a render is the id counter, which keeps two
// charts apart, and the guard that keeps one malformed payload from being reported on every render.

import {
  Chart, ChartData, ChartOptions, TooltipItem, registerables,
} from 'chart.js';
import moment from 'moment-timezone';
import 'chartjs-adapter-luxon';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { RefObject } from 'react';
import { NonWorkingDaysPlugin } from './plugins/nonWorkingDays';
import { InstantFormatter } from './options.timeChart';
import {
  ChartSeries, NonWorkingKey, SeriesPoint, SeriesStyle, Translator,
  buildDatasets, buildLineChartOptions, parseSeriesChartData, seriesHasData, seriesWithNonWorkingDays,
} from './series';
import { usePageContext } from '../context/pageContext';
import { useI18n } from '../i18n/useI18n';

// The time axis places its instants through a date adapter, and `scales.x.adapters.date.zone` is
// honoured only once one is registered. It is imported for that side effect alone, so that a chart
// importing this hook cannot take the axes without it.
//
// The controllers, the elements and the scales are registered here too, alongside the plugin that
// paints the non-working days behind the lines: restating an id chart.js already holds is a no-op,
// but no other module of these charts registers them, so this is the one place that does.
Chart.register(...registerables, NonWorkingDaysPlugin);

// The one string this hook reads: the non-working days join the series as a stand-in whose only
// property is its label in the legend, and the legend is the reader's language, not the payload's.
const NON_WORKING_DAY_KEY = 'js.sprint_charts.non_working_day';

const DEFAULT_LOCALE = 'en';

// A plain counter rather than React's generated element ids: the id ends up in the `aria-describedby`
// of the canvas and is then read back through a CSS `#id` selector by the chart's feature spec, and a
// generated id carries characters such a selector does not read. The prefix comes from the chart, so
// two charts on one page stay apart and two mounts of one chart do not collide.
let descriptionCount = 0;

function nextDescriptionId(prefix:string):string {
  descriptionCount += 1;

  return `${prefix}-${descriptionCount}`;
}

// `window.I18n` is declared as always present, but it only exists once the locale initializer has
// run, so it is read through a type that admits its absence.
function declaredLocale():string|undefined {
  const i18n = window.I18n as { locale?:unknown }|undefined;
  const locale = i18n?.locale;

  return typeof locale === 'string' && locale.length > 0 ? locale : undefined;
}

// The page's own locale, and only when the page did not supply one the locale the script set. A
// locale decides how a thousand is spaced and how a day is spelled, so an empty one is not a value.
function resolvedLocale(pageLocale:string):string {
  return pageLocale.length > 0 ? pageLocale : (declaredLocale() ?? DEFAULT_LOCALE);
}

// The user's zone, as Rails rendered it into the page head. A user whose zone is not configured is
// placed in the browser's own, which is what the Angular charts fall back to as well.
function resolvedZone(timeZone:string):string {
  return timeZone.length > 0 ? timeZone : moment.tz.guess();
}

// The two readings of an instant the charts share: the date alone for the axis and for a daily
// tooltip header, and the date with the time for a payload sampled by the hour.
//
// Both are the locale's own defaults ('L' and 'L LT'). This module takes no input for a configured
// date format and no shipped caller reads one — the application configuration is not part of this
// tree's closed endpoint inventory — so a site that configures a format keeps the locale's spelling
// here rather than the configured one.
function instantFormatter(zone:string):InstantFormatter {
  return {
    formattedDatetimeAsDate: (iso) => moment.tz(iso, zone).format('L'),
    formattedDatetime: (iso) => moment.tz(iso, zone).format('L LT'),
  };
}

function messageOf(error:unknown):string {
  return error instanceof Error ? error.message : 'the payload could not be parsed';
}

/**
 * Everything that tells one series chart from another: the payload Rails rendered into the page, the
 * styling of its series, the y axis title, the interaction mode, and what a chart adds on top -- the
 * header a tooltip takes from one series in preference to the others, and the summary spoken in place
 * of the canvas.
 */
export interface UseSeriesChartOptions<Key extends string> {
  /** The `chart-data` attribute as Rails emitted it: a JSON payload, parsed here once per value. */
  chartData:string;

  /**
   * The series and their styling, keyed by series id. The order the entries are declared in is the
   * order the legend and the tooltip read them in, which is not the order they are drawn in.
   */
  seriesStyle:Record<Key|NonWorkingKey, SeriesStyle<Key>>;

  /** The reading of the values drawn, shown as the y axis title. */
  yAxisTitle:string;

  /** How a cursor finds the points it reports; `series-at-x` for series sampled at differing rates. */
  interaction?:ChartOptions<'line'>['interaction'];

  /**
   * The first half of the id the canvas points its `aria-describedby` at. Kept per chart so that two
   * charts on one page describe themselves separately.
   */
  idPrefix:string;

  /** Takes over the tooltip's header, for a chart that takes it from one series in preference. */
  tooltipTitle?:(items:TooltipItem<'line'>[], series:ChartSeries<Key|NonWorkingKey>[]) => string;

  /**
   * The spoken summary of the chart, given the series, the translator, the reader's locale and the
   * zone the axis placed the points in.
   *
   * The summary is keyed to that same zone -- it reads the days off `closingValuesPerDay(series,
   * zone)` -- so a chart that described the series in any other zone would announce days the axis
   * does not draw them under.
   */
  describe?:(series:ChartSeries<Key|NonWorkingKey>[], t:Translator, locale:string, zone:string) => string;
}

/**
 * What a chart renders with, and what it releases when the view it lives in goes away.
 *
 * `data` and `options` are `null` only for a payload that cannot be drawn at all; a payload that is
 * well formed but holds no points leaves both in place and reports it through `hasChartData`, so the
 * chart can still render its axes and its legend around an empty series.
 */
export interface UseSeriesChartResult {
  data:ChartData<'line', SeriesPoint[]>|null;
  options:ChartOptions<'line'>|null;
  hasChartData:boolean;
  malformed:boolean;
  description:string;
  descriptionId:string;
  /** Hand to `react-chartjs-2`'s chart component; released by the hook on unmount. */
  chartRef:RefObject<Chart<'line'>|null>;
  /** Releases the chart by hand. Calling it again, or with no chart attached, does nothing. */
  destroy:() => void;
}

/**
 * Builds a series chart's data, options and spoken description from the payload Rails rendered.
 *
 * Renders nothing itself: it is the shared half of the charts, and the canvas, the fallback content
 * and the no-results state belong to each of them. A payload that cannot be parsed yields `null`
 * data and options, `malformed: true` and a single error in the console, which is the only place in
 * these charts that logs: the payload is the server's, so nothing here can repair it.
 */
export function useSeriesChart<Key extends string>({
  chartData,
  seriesStyle,
  yAxisTitle,
  interaction,
  idPrefix,
  tooltipTitle,
  describe,
}:UseSeriesChartOptions<Key>):UseSeriesChartResult {
  const { t } = useI18n();
  const { currentUser, locale } = usePageContext();

  const zone = resolvedZone(currentUser.timeZone);
  const formatLocale = resolvedLocale(locale.locale);

  const lastLoggedPayload = useRef<string|null>(null);

  // Parsed once per payload rather than once per render: the styling object and the translator are
  // not inputs of the parse, and a chart re-rendering because the theme changed the colors it read
  // would otherwise parse a payload it has already parsed.
  const parsed = useMemo(() => {
    try {
      return parseSeriesChartData<Key>(chartData);
    } catch (error) {
      // One line per payload, not per render. A chart is re-rendered whenever its parent is, and a
      // malformed payload would otherwise report itself again on every one of those renders.
      if (lastLoggedPayload.current !== chartData) {
        lastLoggedPayload.current = chartData;
        console.error(`The chart data cannot be drawn: ${messageOf(error)}`);
      }

      return null;
    }
  }, [chartData]);

  // The non-working days join the series they are drawn among, without points but present, so that
  // the legend and its toggle reach them through chart.js.
  const series = useMemo<ChartSeries<Key|NonWorkingKey>[]>(
    () => (parsed === null ? [] : seriesWithNonWorkingDays(parsed, t(NON_WORKING_DAY_KEY))),
    [parsed, t],
  );

  const hasChartData = seriesHasData(series);

  const data = useMemo<ChartData<'line', SeriesPoint[]>|null>(
    () => (parsed === null ? null : { datasets: buildDatasets(series, seriesStyle) }),
    [parsed, series, seriesStyle],
  );

  const formatter = useMemo(() => instantFormatter(zone), [zone]);

  const options = useMemo<ChartOptions<'line'>|null>(() => {
    if (parsed === null) {
      return null;
    }

    return buildLineChartOptions({
      data: parsed,
      series,
      style: seriesStyle,
      yAxisTitle,
      interaction,
      zone,
      formatDate: (iso) => formatter.formattedDatetimeAsDate(iso),
      // Both readings, so a payload sampled by the hour still names the hour it closes in its
      // tooltip header, as the timezone service let the Angular chart do.
      formatInstant: formatter,
      tooltipTitle: tooltipTitle === undefined ? undefined : (items) => tooltipTitle(items, series),
    });
  }, [parsed, series, seriesStyle, yAxisTitle, interaction, zone, formatter, tooltipTitle]);

  // The zone the axis placed the points in is the one the summary is keyed to, handed on rather
  // than left to the chart to re-derive: a chart that guessed another zone would announce days the
  // axis does not draw them under.
  const description = useMemo(
    () => (parsed === null || describe === undefined ? '' : describe(series, t, formatLocale, zone)),
    [parsed, describe, series, t, formatLocale, zone],
  );

  // Settled once per mount rather than derived through a memo: React documents a memo's cache as
  // disposable, so a factory that increments the counter may run again for a render that is thrown
  // away, and an id that moved would leave the canvas pointing at nothing. A ref is the same
  // guarantee the sibling VelocityChart keeps its own ids with.
  const descriptionIdRef = useRef<string|undefined>(undefined);

  descriptionIdRef.current ??= nextDescriptionId(idPrefix);

  const descriptionId = descriptionIdRef.current;

  const chartRef = useRef<Chart<'line'>|null>(null);

  const destroy = useCallback(() => {
    const chart = chartRef.current;

    // Nothing attached, or already released. `react-chartjs-2` clears the ref with `undefined` as it
    // unmounts the canvas, so an absent instance is not necessarily `null`.
    if (!chart) {
      return;
    }

    chartRef.current = null;
    chart.destroy();
  }, []);

  // Without this the chart outlives the component that drew it: chart.js holds the canvas, the
  // drawing context and its own listening state, and none of them is released by removing the node.
  useEffect(() => () => {
    destroy();
  }, [destroy]);

  return {
    data,
    options,
    hasChartData,
    malformed: parsed === null,
    description,
    descriptionId,
    chartRef,
    destroy,
  };
}
