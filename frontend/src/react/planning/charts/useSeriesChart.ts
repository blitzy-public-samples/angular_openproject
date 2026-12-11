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
// is nothing about the chart instance: that belongs to the component rendering the canvas, which is
// also what releases it. Two owners of one instance would release it twice, and the component that
// renders the canvas is the only one that knows when the canvas goes away.
//
// Nothing here computes a value: the payload arrives finished from the server, so these are the
// rendering decisions a series chart makes. What outlives a render is the id counter, which keeps two
// charts apart, and the guard that keeps one malformed payload from being reported on every render.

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
  seriesInReadingOrder, seriesWithNonWorkingDays,
} from './series';
import { usePageContext } from '../context/pageContext';
import { useI18n } from '../i18n/useI18n';

// The time axis places its instants through a date adapter, and `scales.x.adapters.date.zone` is
// honoured only once one is registered. It is imported for that side effect alone, so that a chart
// importing this hook cannot take the axes without it.
//
// The controllers, the elements and the scales are registered here too, alongside the plugin that
// paints the non-working days behind the lines and the one that widens the legend's hit boxes to a
// size a pointer can be aimed at: restating an id chart.js already holds is a no-op, but no other
// module of these charts registers them, so this is the one place that does.
Chart.register(...registerables, NonWorkingDaysPlugin, LegendTouchTargetsPlugin);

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

// What reading the payload attribute came to: the data a chart draws with, or nothing to draw
// together with the error that left it so — `null` when there was no error, which is a payload
// carrying no text at all. One value rather than a null beside a side effect, so the pass that read
// the attribute reports nothing itself and the diagnostic can be reported from an effect.
//
// No payload is not a failure: an attribute the server left blank carries no text to read, which is
// the empty state the chart shows without a diagnostic. Only text that is not the object a chart
// draws is malformed, and only that earns the one report.
type ParseOutcome<Key extends string> =
  | { data:SeriesChartData<Key>; error:null }
  | { data:null; error:unknown };

function messageOf(error:unknown):string {
  return error instanceof Error ? error.message : 'the payload could not be parsed';
}

// The item whose instant names a tooltip header: the first of the series the chart prefers that the
// cursor reports, and the first item reported when none of them is under the cursor. The remaining
// series of a burndown is sampled hourly while its guideline is sampled once a day, so a header taken
// from whichever item came first would close the day where the hour was available.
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

  /**
   * The instance's configured date format, as `GET /api/v3/configuration` publishes it -- the value
   * the Angular charts read through the timezone service's `getDateFormat()`. It is what an axis tick
   * and a daily tooltip header are spelled in; absent, the locale's own 'L', which is what that
   * service answered for an instance that configures none.
   */
  dateFormat?:string;

  /**
   * The instance's configured time format, as `GET /api/v3/configuration` publishes it, read through
   * the timezone service's `getTimeFormat()`. It is what the time of a payload sampled by the hour is
   * spelled in; absent, the locale's own 'LT'.
   */
  timeFormat?:string;

  /** How a cursor finds the points it reports; `series-at-x` for series sampled at differing rates. */
  interaction?:ChartOptions<'line'>['interaction'];

  /**
   * The series a reader has switched off through a control of the chart's own -- a legend entry, or the
   * average line's toggle. A series hidden this way is drawn as one the reader turned off rather than
   * one the payload left out, so the dataset built for it is marked hidden and every dataset states its
   * visibility, because `react-chartjs-2` merges each new dataset onto the one the chart already holds
   * and a flag the new one omitted would survive the merge. Absent, every series is drawn.
   */
  hiddenSeries?:ReadonlySet<Key|NonWorkingKey>;

  /**
   * The reader switched a series off or on from the legend the chart draws, which is the same act a
   * control beside the canvas performs. It is reported rather than acted on: `hiddenSeries` above is what
   * says which series are drawn, and the datasets built from it state that on every one of them, so a
   * legend click that also flipped chart.js's own visibility would be a second owner of the same fact and
   * the control and the drawing would disagree until one of them was pressed again. Absent, the drawn
   * legend keeps chart.js's own toggle.
   */
  onToggleSeries?:(id:Key|NonWorkingKey) => void;

  /**
   * The first half of the id the canvas points its `aria-describedby` at. Kept per chart so that two
   * charts on one page describe themselves separately.
   */
  idPrefix:string;

  /**
   * The series a chart takes the tooltip's header from, in the order it prefers them: the header names
   * the instant of the first of them the cursor reports, and the first item reported when none of them
   * is under the cursor. Absent, the header names the first item's instant.
   *
   * A preference rather than a title builder of the chart's own, because a header closes the hour or
   * the day the series was sampled in, which is the step the axis drew -- a value this hook holds and
   * one handed to it could only reach by reading the payload a second time.
   */
  titleFrom?:readonly (Key|NonWorkingKey)[];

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
 * What a chart renders with. It hands out no chart instance: that one belongs to the component that
 * renders the canvas, which is also what releases it when its canvas goes away.
 *
 * `data` and `options` are `null` for a payload that cannot be drawn at all and for one that carries
 * no payload; a payload that is well formed but holds no points leaves both in place and reports it
 * through `hasChartData`, so the chart can still render its axes and its legend around an empty
 * series.
 */
export interface UseSeriesChartResult<Key extends string = string> {
  data:ChartData<'line', SeriesPoint[]>|null;
  options:ChartOptions<'line'>|null;
  hasChartData:boolean;
  /**
   * Whether the payload was reported as malformed: it carried text that is not the object a chart
   * draws, which is what earns the one diagnostic. A payload carrying no text at all is empty rather
   * than malformed, and is shown as the empty state the chart renders without a diagnostic.
   */
  malformed:boolean;
  /**
   * The granularity the payload was sampled at, which a chart names the tooltip header of a point by:
   * a header closes the hour or the day its series was sampled in. It is the step the axis drew, read
   * off the parse the data and the options came from rather than off a second reading of the attribute.
   *
   * `null` for a payload that cannot be parsed or that carries no payload at all, whose chart has
   * nothing to name.
   */
  step:ChartStep|null;
  /**
   * The entries the chart's legend draws, in the order it reads them: the id and the label of every
   * series the chart draws, the stand-in for the non-working days among them where the payload
   * carries intervals.
   *
   * It is what a chart names itself by -- a chart drawing created against resolved is named for
   * those two entries, read off the payload rather than chosen here -- and what a control standing
   * beside the canvas toggles, each entry being one line a reader may switch off. Empty for a
   * payload that cannot be parsed, which has no series to be named after.
   *
   * This is the legend's order, which follows the series styles and not the payload: the datasets a
   * chart hands chart.js stay in the payload's order, because a dataset's index among them is what a
   * legend click resolves.
   */
  legendEntries:{ id:Key|NonWorkingKey; label:string }[];
  description:string;
  descriptionId:string;
}

/**
 * Builds a series chart's data, options and spoken description from the payload Rails rendered.
 *
 * Renders nothing itself: it is the shared half of the charts, and the canvas, the fallback content
 * and the no-results state belong to each of them. A payload that cannot be parsed yields `null`
 * data and options, `malformed: true` and a single error in the console, which is the only place in
 * these charts that logs: the payload is the server's, so nothing here can repair it. A payload that
 * carries no text is the empty state instead -- `null` data and options with nothing to report.
 */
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

  // Parsed once per payload rather than once per render: the styling object and the translator are
  // not inputs of the parse, and a chart re-rendering because the theme changed the colors it read
  // would otherwise parse a payload it has already parsed.
  //
  // Both halves of what the parse found are kept -- the payload, or the error that left the chart with
  // nothing to draw -- because the diagnostic belongs to a commit rather than to the render that read
  // the payload, and is reported below.
  const parse = useMemo<ParseOutcome<Key>>(() => {
    // An attribute carrying no text is no payload: the empty state, shown without the diagnostic a
    // malformed one earns. Every Rails widget writes its payload through `to_json`, so an attribute
    // this host hands over blank is the defensive case rather than one the sprint report produces.
    if (chartData.trim() === '') {
      return { data: null, error: null };
    }

    try {
      return { data: parseSeriesChartData<Key>(chartData), error: null };
    } catch (error) {
      return { data: null, error };
    }
  }, [chartData]);

  const parsed = parse.data;

  // Reported after the render commits rather than from the render body: a render React discards would
  // otherwise report a payload the reader never saw, and would spend the guard that remembers it, so
  // the genuine report of that payload would never come. One line per payload, not per render -- a
  // chart is re-rendered whenever its parent is -- while a payload undrawable for another reason earns
  // its own line.
  useEffect(() => {
    if (parse.error === null || lastLoggedPayload.current === chartData) {
      return;
    }

    lastLoggedPayload.current = chartData;
    console.error(`The chart data cannot be drawn: ${messageOf(parse.error)}`);
  }, [parse, chartData]);

  // The non-working days join the series they are drawn among, without points but present, so that
  // the legend and its toggle reach them through chart.js.
  const series = useMemo<ChartSeries<Key|NonWorkingKey>[]>(
    () => (parsed === null ? [] : seriesWithNonWorkingDays(parsed, t(NON_WORKING_DAY_KEY))),
    [parsed, t],
  );

  const hasChartData = seriesHasData(series);

  // The entries the legend draws, read off the drawn series rather than off the parse: the stand-in
  // for the non-working days is one of them here, because a chart names itself and offers its controls
  // from what the reader sees in the legend. They are in the legend's own reading order, not the
  // payload's, because a control standing beside the canvas is a legend entry as a button: a control's
  // sequence has to be the legend's sequence, or a reader tabbing through the controls toggles the
  // series in an order the drawing never shows. The datasets themselves keep the payload's order,
  // because a dataset's index among them is what a legend click resolves.
  const legendEntries = useMemo<{ id:Key|NonWorkingKey; label:string }[]>(
    () => seriesInReadingOrder(series, seriesStyle).map((entry) => ({ id: entry.id, label: entry.label })),
    [series, seriesStyle],
  );

  // The datasets are the ones the style builds, with the visibility a reader set stated on every one of
  // them: chart.js reads the flag per dataset, and `react-chartjs-2` assigns each new dataset onto the
  // object the chart already holds, so a flag the next dataset omitted would survive the merge and a
  // series a reader switched back on could never be drawn again. Matched by series id rather than by
  // position, so a stand-in joining the series behind it cannot shift the flag onto another line.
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
      // Both readings, so a payload sampled by the hour still names the hour it closes in its
      // tooltip header, as the timezone service let the Angular chart do.
      formatInstant: formatter,
      tooltipTitle: titleFrom === undefined
        ? undefined
        : (items) => defaultTooltipTitle(preferredItem(items, series, titleFrom), parsed.step, formatter),
      // Handed straight through: the chart that holds which series are drawn is the one the legend
      // reports a click to, so the drawn entry and the control beside the canvas act on one state.
      onToggleSeries,
    });
  }, [parsed, series, seriesStyle, yAxisTitle, interaction, zone, formatter, titleFrom, onToggleSeries]);

  // The series the drawing shows, which is what the spoken description speaks for. A series a reader
  // switched off is still in the payload and so still in `series`, so the description is derived from
  // these instead: the description is the chart's accessibility contract, and it must name what is
  // drawn rather than what the payload carries, or the canvas goes on announcing a line the reader
  // has just hidden.
  const drawnSeries = useMemo(
    () => series.filter((entry) => hiddenSeries?.has(entry.id) !== true),
    [series, hiddenSeries],
  );

  // The zone the axis placed the points in is the one the summary is keyed to, handed on rather
  // than left to the chart to re-derive: a chart that guessed another zone would announce days the
  // axis does not draw them under.
  //
  // Nothing drawn is nothing to say: a chart whose drawn series hold no point describes itself with
  // no words at all rather than with a summary of nothing, which would read as a day the chart does
  // not draw.
  const description = useMemo(
    () => (parsed === null || describe === undefined || !seriesHasData(drawnSeries)
      ? ''
      : describe(drawnSeries, t, formatLocale, zone)),
    [parsed, describe, drawnSeries, t, formatLocale, zone],
  );

  // Settled once per mount rather than derived through a memo: React documents a memo's cache as
  // disposable, so a factory that increments the counter may run again for a render that is thrown
  // away, and an id that moved would leave the canvas pointing at nothing. A ref is the same
  // guarantee the sibling VelocityChart keeps its own ids with.
  const descriptionIdRef = useRef<string|undefined>(undefined);

  descriptionIdRef.current ??= nextDescriptionId(idPrefix);

  const descriptionId = descriptionIdRef.current;

  return {
    data,
    options,
    hasChartData,
    // An error was reported rather than merely nothing parsed: a payload with no text parses to
    // nothing and is the chart's empty state, not its malformed one.
    malformed: parse.error !== null,
    step: parsed === null ? null : parsed.step,
    legendEntries,
    description,
    descriptionId,
  };
}
