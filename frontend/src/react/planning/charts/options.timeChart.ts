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
 * What two charts drawn side by side must agree on to stay comparable: the zone a day begins in, how the axes
 * are drawn, and what they are drawn in. The series, the mode, the plugins and the y axis title are the caller's.
 */

import { ChartOptions } from 'chart.js';
import moment from 'moment-timezone';

const MINUTE_IN_MS = 60 * 1000;

export type ChartStep = 'day'|'hour';

// Structural, so these helpers need not import the application's timezone service and what it drags in.
export interface InstantFormatter {
  formattedDatetimeAsDate(iso:string):string;
  formattedDatetime(iso:string):string;
}

// The formats are the instance's own, as `GET /api/v3/configuration` publishes them; absent, the locale's
// own 'L' and 'LT'. A site configuring DD.MM.YYYY reads its axis and its tooltips in that spelling.
export function instantFormatter(zone:string, dateFormat?:string, timeFormat?:string):InstantFormatter {
  const date = configuredOr(dateFormat, 'L');
  const time = configuredOr(timeFormat, 'LT');

  return {
    formattedDatetimeAsDate: (iso) => moment.tz(iso, zone).format(date),
    formattedDatetime: (iso) => moment.tz(iso, zone).format(`${date} ${time}`),
  };
}

// An empty format counts as none: the configuration reports an unset one as empty, and moment takes no empty pattern.
function configuredOr(format:string|undefined, fallback:string):string {
  return format === undefined || format.length === 0 ? fallback : format;
}

// Read off the body, where the theme defines its custom properties, so a colour is never a literal and a
// theme switch reaches the next render. Each caller names its own fallback for an undefined property.
export function getCSSVariable(variable:string, fallback = ''):string {
  return getComputedStyle(document.body).getPropertyValue(variable).trim() || fallback;
}

// A tick sits a second before the boundary that closes its period, so rounding to the nearest minute names
// it for that boundary -- and leaves a genuinely mid-period instant, such as a sprint's start, as it stands.
export function formattedTick(timestamp:number, step:ChartStep, formatter:InstantFormatter):string {
  const rounded = new Date(Math.round(timestamp / MINUTE_IN_MS) * MINUTE_IN_MS).toISOString();

  return step === 'day'
    ? formatter.formattedDatetimeAsDate(rounded)
    : formatter.formattedDatetime(rounded);
}

export interface TimeChartOptions {
  zone:string;
  // Taken across every series rather than the visible ones, so hiding one does not refit the axes.
  range:{ min?:number, max?:number };
  yTitle:string;
  suggestedMax:number|undefined;
  formatDate:(iso:string) => string;
}

type ThemedScales = Pick<ChartOptions<'line'>, 'maintainAspectRatio'|'color'|'scales'>;

export function timeChartOptions({ zone, range, yTitle, suggestedMax, formatDate }:TimeChartOptions):ThemedScales {
  const fontColor = getCSSVariable('--body-font-color', '#333333');
  const gridColor = getCSSVariable('--borderColor-muted', '#d0d7de');

  return {
    maintainAspectRatio: false,
    color: fontColor,
    scales: {
      x: {
        type: 'time',
        ...range,
        adapters: { date: { zone } },
        time: { unit: 'day' },
        ticks: {
          color: fontColor,
          callback: (value:string|number) => formatDate(new Date(Number(value)).toISOString()),
        },
        grid: { color: gridColor },
        border: { color: fontColor },
      },
      y: {
        title: { display: true, text: yTitle, color: fontColor },
        // Whole units only: callers must be measuring something atomic -- a count of work packages, or a
        // sum of story points. A fractional unit such as estimated hours would need this lifted to a parameter.
        ticks: { color: fontColor, precision: 0 },
        grid: { color: gridColor },
        border: { color: fontColor },
        beginAtZero: true,
        suggestedMax,
      },
    },
  };
}
