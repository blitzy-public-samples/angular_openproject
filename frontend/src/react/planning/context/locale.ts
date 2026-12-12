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

export interface LocaleInfo {
  locale:string;
  firstDayOfWeek:number | undefined;
  firstWeekOfYear:number;
}

const DEFAULT_LOCALE = 'en';

const DEFAULT_FIRST_WEEK_OF_YEAR = 1;

const FIRST_DAY_OF_WEEK_RANGE = { min: 0, max: 6 };
const FIRST_WEEK_OF_YEAR_RANGE = { min: 1, max: 53 };

const FIRST_DAY_OF_WEEK_ATTRIBUTES = ['data-first-day-of-week', 'data-firstdayofweek'];
const FIRST_WEEK_OF_YEAR_ATTRIBUTES = ['data-first-week-of-year', 'data-firstweekofyear'];

function initializerMeta():HTMLMetaElement|null {
  return document.head.querySelector<HTMLMetaElement>('meta[name="openproject_initializer"]');
}

function readInteger(meta:HTMLMetaElement|null, names:string[]):number|null {
  if (meta === null) {
    return null;
  }

  for (const name of names) {
    const value = Number.parseInt(meta.getAttribute(name) ?? '', 10);
    if (Number.isInteger(value)) {
      return value;
    }
  }

  return null;
}

function withinRange(value:number|null, range:{ min:number, max:number }):number|null {
  return value !== null && value >= range.min && value <= range.max ? value : null;
}

function firstNonEmpty(...values:(string|null|undefined)[]):string|null {
  for (const value of values) {
    if (typeof value === 'string' && value.trim().length > 0) {
      return value;
    }
  }

  return null;
}

function i18nLocale():string|undefined {
  const i18n = window.I18n as { locale?:unknown }|undefined;
  const locale = i18n?.locale;

  return typeof locale === 'string' ? locale : undefined;
}

/**
 * Reads the locale and week-start settings Rails renders into the page. Every call reads the DOM afresh, with
 * no module-scope cache and nothing persisted, so a Turbo visit or a reconnected element picks up the page it
 * now lives on. Nothing is fetched: the initializer meta tag is Rails-emitted, and the locale is what the
 * locale initializer put on `window.I18n`, declared non-optional but read through a type that admits its absence.
 *
 * A blank week start is what Rails means by "use the language default": an unset `Setting.start_of_week`
 * answers an empty string and the configuration reader falls back to the locale's own first day, so
 * `firstDayOfWeek` (an index counted from Sunday, so `0` is Sunday) stays `undefined` and every FullCalendar
 * consumer must fall back too instead of being handed Monday; `firstWeekOfYear` falls back to week 1. Both
 * spellings of a week attribute are read, because Rails writes `data-firstDayOfWeek` (which the HTML parser
 * lowercases) while a hand-written fixture carries the dashed `data-first-day-of-week`.
 *
 * No date format is exposed here: the configured one is published only by the application configuration
 * resource, which `api/endpoints` builds no address for, so `buildCalendarOptions` receives no day-header
 * renderer and the page keeps FullCalendar's own header text, as the replaced calendar did without one.
 */
export function readLocale():LocaleInfo {
  const meta = initializerMeta();

  const locale = i18nLocale() ?? firstNonEmpty(meta?.getAttribute('data-locale')) ?? DEFAULT_LOCALE;

  const firstDayOfWeek = withinRange(readInteger(meta, FIRST_DAY_OF_WEEK_ATTRIBUTES), FIRST_DAY_OF_WEEK_RANGE)
    ?? undefined;
  const firstWeekOfYear = withinRange(readInteger(meta, FIRST_WEEK_OF_YEAR_ATTRIBUTES), FIRST_WEEK_OF_YEAR_RANGE)
    ?? DEFAULT_FIRST_WEEK_OF_YEAR;

  return { locale, firstDayOfWeek, firstWeekOfYear };
}
