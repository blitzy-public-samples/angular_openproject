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
  /** The week start Rails supplied, 0 (Sunday) to 6 (Saturday); `undefined` means the language's own. */
  firstDayOfWeek:number | undefined;
  firstWeekOfYear:number;
}

const DEFAULT_LOCALE = 'en';

const DEFAULT_FIRST_WEEK_OF_YEAR = 1;

const FIRST_DAY_OF_WEEK_RANGE = { min: 0, max: 6 };
const FIRST_WEEK_OF_YEAR_RANGE = { min: 1, max: 53 };

// Rails dasherizes underscores only, so the camelCase keys arrive lowercased as
// `data-firstdayofweek`; the dashed spelling is what the migration documents and what a
// hand-written fixture may carry. Reading a single spelling alone yields the fallback on the
// live page.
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

// `window.I18n` is declared as non-optional, but it only exists once the locale initializer
// has run, so it is read through a type that admits its absence.
function i18nLocale():string|undefined {
  const i18n = window.I18n as { locale?:unknown }|undefined;
  const locale = i18n?.locale;

  return typeof locale === 'string' ? locale : undefined;
}

/**
 * Reads the locale and week-start settings Rails renders into the page.
 *
 * Every call reads the DOM afresh — there is no module-scope cache and nothing is written to
 * browser storage or a cookie — so a Turbo visit or a reconnected custom element picks up the
 * settings of the page it now lives on. Nothing is fetched: the initializer meta tag is emitted
 * by Rails (`app/helpers/meta_tags_helper.rb`) and the user locale is the one the locale
 * initializer installed on `window.I18n`.
 *
 * The first day of week is an index counted from Sunday
 * (`lib/open_project/internationalization/date.rb`), so `0` is Sunday and `1` is Monday. It is
 * `undefined` when the page supplied no weekday — a blank attribute, an absent initializer meta or
 * an out-of-range value — because blank is what Rails means by "use the language default":
 * `ApplicationHelper#locale_first_day_of_week` answers an empty string for an unset
 * `Setting.start_of_week`, whose default is nil, and `ConfigurationService#startOfWeek` falls back
 * to `moment.localeData(I18n.locale).firstDayOfWeek()` for the same null setting. The replaced
 * calendar therefore started on the locale's own day — Sunday for `en` — and every FullCalendar
 * consumer must be left to do the same rather than be handed Monday. Week 1 is the fallback for a
 * blank first week of year, where no language default applies. Both spellings of the week
 * attributes are accepted: Rails writes `data-firstDayOfWeek`, which the HTML parser lowercases to
 * `data-firstdayofweek`, while the dashed `data-first-day-of-week` is the documented form a
 * fixture may carry.
 *
 * No date format is exposed here, by design: it is not part of the initializer meta Rails emits,
 * and adding a meta tag of our own is likewise forbidden. The configured format is published only
 * by the application configuration resource, which is not an endpoint this front end calls, so
 * nothing reads it and `buildCalendarOptions` receives no day-header renderer. A page that
 * configures a date format therefore keeps FullCalendar's own header text — the same text the
 * Angular calendar rendered whenever no date format was configured
 * (`OpCalendarService#dayHeaderContent` answers `event.text` when `dateFormatPresent()` is false).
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
