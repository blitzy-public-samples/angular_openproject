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
 * The hook half of the series chart: the rendering decisions one series chart makes over a payload
 * the server finished, memoised per input. The chart instance belongs to the component with the canvas.
 */

import {
  Chart, ChartData, ChartOptions, TooltipItem, registerables,
} from 'chart.js';
import moment from 'moment-timezone';
import 'chartjs-adapter-luxon';
import { useEffect, useMemo, useRef } from 'react';
import { NonWorkingDaysPlugin } from './plugins/nonWorkingDays';
import { LegendTouchTargetsPlugin } from './plugins/legendTouchTargets';
import { ChartStep, instantFormatter } from './options.timeChart';
import {
  ChartSeries, NonWorkingKey, SeriesChartData, SeriesPoint, SeriesStyle, Translator,
  buildDatasets, buildLineChartOptions, defaultTooltipTitle, parseSeriesChartData, seriesHasData,
  seriesInReadingOrder, seriesStyleFor, seriesWithNonWorkingDays,
} from './series';
import { usePageContext } from '../context/pageContext';
import { useI18n } from '../i18n/useI18n';

// `chartjs-adapter-luxon` is imported for its registration side effect alone: the time axis honours
// `scales.x.adapters.date.zone` only once a date adapter exists, and this is the one place that registers.
Chart.register(...registerables, NonWorkingDaysPlugin, LegendTouchTargetsPlugin);

// The stand-in series' legend label is the reader's language, unlike every other label the payload carries.
const NON_WORKING_DAY_KEY = 'js.sprint_charts.non_working_day';

const DEFAULT_LOCALE = 'en';

// A plain counter, not React's generated element ids: the id is read back through a CSS `#id` selector, whose
// grammar a generated id defeats. The prefix comes from the chart, so two charts on one page stay apart.
let descriptionCount = 0;

function nextDescriptionId(prefix:string):string {
  descriptionCount += 1;

  return `${prefix}-${descriptionCount}`;
}

// `window.I18n` is typed as always present; it exists only once the locale initializer has run.
function declaredLocale():string|undefined {
  const i18n = window.I18n as { locale?:unknown }|undefined;
  const locale = i18n?.locale;

  return typeof locale === 'string' && locale.length > 0 ? locale : undefined;
}

function resolvedLocale(pageLocale:string):string {
  return pageLocale.length > 0 ? pageLocale : (declaredLocale() ?? DEFAULT_LOCALE);
}

// A user whose zone is not configured is placed in the browser's own.
function resolvedZone(timeZone:string):string {
  return timeZone.length > 0 ? timeZone : moment.tz.guess();
}

type ParseOutcome<Key extends string> =
  | { data:SeriesChartData<Key>; error:null }
  | { data:null; error:unknown };

function messageOf(error:unknown):string {
  return error instanceof Error ? error.message : 'the payload could not be parsed';
}

// The remaining series of a burndown is sampled hourly while its guideline is sampled once a day, so a
// header taken from whichever item comes first would close the day where the hour was available.
function preferredItem<Key extends string>(
  items:TooltipItem<'line'>[],
  series:ChartSeries<Key|NonWorkingKey>[],
  order:readonly (Key|NonWorkingKey)[],
):TooltipItem<'line'>|undefined {
  const preferred = order
    .map((id) => items.find((item) => series[item.datasetIndex]?.id === id))
    .find((item) => item !== undefined);

  return preferred ?? items.at(0);
}

export interface UseSeriesChartOptions<Key extends string> {
  chartData:string;

  seriesStyle:Record<Key|NonWorkingKey, SeriesStyle<Key>>;

  yAxisTitle:string;

  dateFormat?:string;

  timeFormat?:string;

  interaction?:ChartOptions<'line'>['interaction'];

  hiddenSeries?:ReadonlySet<Key|NonWorkingKey>;

  onToggleSeries?:(id:Key|NonWorkingKey) => void;

  idPrefix:string;

  titleFrom?:readonly (Key|NonWorkingKey)[];

  describe?:(series:ChartSeries<Key|NonWorkingKey>[], t:Translator, locale:string, zone:string) => string;
}

export interface UseSeriesChartResult<Key extends string = string> {
  data:ChartData<'line', SeriesPoint[]>|null;
  options:ChartOptions<'line'>|null;
  hasChartData:boolean;
  malformed:boolean;
  step:ChartStep|null;
  legendEntries:{ id:Key|NonWorkingKey; label:string }[];
  description:string;
  descriptionId:string;
}

export function useSeriesChart<Key extends string>({
  chartData,
  seriesStyle,
  yAxisTitle,
  dateFormat,
  timeFormat,
  interaction,
  hiddenSeries,
  onToggleSeries,
  idPrefix,
  titleFrom,
  describe,
}:UseSeriesChartOptions<Key>):UseSeriesChartResult<Key> {
  const { t } = useI18n();
  const { currentUser, locale } = usePageContext();

  const zone = resolvedZone(currentUser.timeZone);
  const formatLocale = resolvedLocale(locale.locale);

  const lastLoggedPayload = useRef<string|null>(null);

  const parse = useMemo<ParseOutcome<Key>>(() => {
    // No text at all is the empty state, which earns no diagnostic; only text that is not a chart's
    // object is malformed. Every Rails widget writes its payload through `to_json`.
    if (chartData.trim() === '') {
      return { data: null, error: null };
    }

    try {
      const data = parseSeriesChartData<Key>(chartData);

      // Every id the payload carries must be one the chart declares a style for. It is a constant of the
      // chart rather than of the payload, so it is checked here: an id the chart does not draw then takes
      // the malformed-payload path below, instead of throwing out of a render and reaching the boundary.
      data.series.forEach((entry) => {
        seriesStyleFor(seriesStyle, entry.id);
      });

      return { data, error: null };
    } catch (error) {
      return { data: null, error };
    }
  }, [chartData, seriesStyle]);

  const parsed = parse.data;

  // Reported after the render commits rather than from the render body: a render React discards would
  // otherwise spend the guard that keeps one payload from being reported twice.
  useEffect(() => {
    if (parse.error === null || lastLoggedPayload.current === chartData) {
      return;
    }

    lastLoggedPayload.current = chartData;
    console.error(`The chart data cannot be drawn: ${messageOf(parse.error)}`);
  }, [parse, chartData]);

  const series = useMemo<ChartSeries<Key|NonWorkingKey>[]>(
    () => (parsed === null ? [] : seriesWithNonWorkingDays(parsed, t(NON_WORKING_DAY_KEY))),
    [parsed, t],
  );

  const hasChartData = seriesHasData(series);

  // The legend's reading order, not the payload's: a control beside the canvas is a legend entry as a button,
  // so tabbing follows the drawing. The datasets keep the payload's order, a legend click resolving by index.
  const legendEntries = useMemo<{ id:Key|NonWorkingKey; label:string }[]>(
    () => seriesInReadingOrder(series, seriesStyle).map((entry) => ({ id: entry.id, label: entry.label })),
    [series, seriesStyle],
  );

  // Every dataset states its visibility: `react-chartjs-2` merges each new dataset onto the one the chart
  // already holds, so an omitted flag would survive. Matched by series id, a stand-in cannot shift it.
  const data = useMemo<ChartData<'line', SeriesPoint[]>|null>(() => {
    if (parsed === null) {
      return null;
    }

    return {
      datasets: buildDatasets(series, seriesStyle)
        .map((dataset, index) => ({
          ...dataset,
          hidden: hiddenSeries?.has(series[index].id) === true,
        })),
    };
  }, [parsed, series, seriesStyle, hiddenSeries]);

  const formatter = useMemo(
    () => instantFormatter(zone, dateFormat, timeFormat),
    [zone, dateFormat, timeFormat],
  );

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
      // Both readings, so a payload sampled by the hour still names the hour it closes in its header.
      formatInstant: formatter,
      tooltipTitle: titleFrom === undefined
        ? undefined
        : (items) => defaultTooltipTitle(preferredItem(items, series, titleFrom), parsed.step, formatter),
      onToggleSeries,
    });
  }, [parsed, series, seriesStyle, yAxisTitle, interaction, zone, formatter, titleFrom, onToggleSeries]);

  // A series the reader switched off is still in the payload, and so still in `series`: the description
  // is the canvas's accessibility contract, so it must name what is drawn, not what the payload carries.
  const drawnSeries = useMemo(
    () => series.filter((entry) => hiddenSeries?.has(entry.id) !== true),
    [series, hiddenSeries],
  );

  // The zone the axis placed the points in, handed on rather than re-derived: a chart that guessed
  // another zone would announce days the axis does not draw. Nothing drawn describes itself as nothing.
  const description = useMemo(
    () => (parsed === null || describe === undefined || !seriesHasData(drawnSeries)
      ? ''
      : describe(drawnSeries, t, formatLocale, zone)),
    [parsed, describe, drawnSeries, t, formatLocale, zone],
  );

  const descriptionIdRef = useRef<string|undefined>(undefined);

  descriptionIdRef.current ??= nextDescriptionId(idPrefix);

  const descriptionId = descriptionIdRef.current;

  return {
    data,
    options,
    hasChartData,
    malformed: parse.error !== null,
    step: parsed === null ? null : parsed.step,
    legendEntries,
    description,
    descriptionId,
  };
}
