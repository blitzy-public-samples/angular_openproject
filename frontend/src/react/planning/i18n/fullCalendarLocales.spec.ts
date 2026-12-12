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

import { FULL_CALENDAR_LOCALES } from './fullCalendarLocales';

/** The fields FullCalendar reads off a locale pack; `LocaleInput` itself declares only `code`. */
interface LocalePack {
  code:string;
  week?:{ dow:number; doy:number };
}

/** The packs the list carries, in the order the module declares them. */
const PACK_CODES = [
  'af', 'ar', 'az', 'bg', 'ca', 'cs', 'da', 'de', 'el', 'eo',
  'es', 'et', 'eu', 'fa', 'fi', 'fr', 'he', 'hi', 'hr', 'hu',
  'id', 'it', 'ja', 'ka', 'kk', 'ko', 'lt', 'lv', 'ms', 'ne',
  'nl', 'pl', 'pt', 'pt-br', 'ro', 'ru', 'sk', 'sl', 'sr', 'sv',
  'th', 'tr', 'uk', 'uz', 'vi', 'zh-cn', 'zh-tw',
];

/**
 * Each OpenProject locale that FullCalendar ships a pack for, next to the pack FullCalendar's own
 * lookup resolves for it: the code is lowercased and shortened one segment at a time, so `zh-CN`
 * reaches `zh-cn`, `pt-BR` reaches `pt-br` and `pt-PT` reaches the generic `pt`.
 */
const LOCALE_PACKS:[string, string][] = [
  ['af', 'af'],
  ['ar', 'ar'],
  ['az', 'az'],
  ['bg', 'bg'],
  ['ca', 'ca'],
  ['cs', 'cs'],
  ['da', 'da'],
  ['de', 'de'],
  ['el', 'el'],
  ['eo', 'eo'],
  ['es', 'es'],
  ['et', 'et'],
  ['eu', 'eu'],
  ['fa', 'fa'],
  ['fi', 'fi'],
  ['fr', 'fr'],
  ['he', 'he'],
  ['hi', 'hi'],
  ['hr', 'hr'],
  ['hu', 'hu'],
  ['id', 'id'],
  ['it', 'it'],
  ['ja', 'ja'],
  ['ka', 'ka'],
  ['kk', 'kk'],
  ['ko', 'ko'],
  ['lt', 'lt'],
  ['lv', 'lv'],
  ['ms', 'ms'],
  ['ne', 'ne'],
  ['nl', 'nl'],
  ['pl', 'pl'],
  ['pt-BR', 'pt-br'],
  ['pt-PT', 'pt'],
  ['ro', 'ro'],
  ['ru', 'ru'],
  ['sk', 'sk'],
  ['sl', 'sl'],
  ['sr', 'sr'],
  ['sv', 'sv'],
  ['th', 'th'],
  ['tr', 'tr'],
  ['uk', 'uk'],
  ['uz', 'uz'],
  ['vi', 'vi'],
  ['zh-CN', 'zh-cn'],
  ['zh-TW', 'zh-tw'],
];

/**
 * The OpenProject locales FullCalendar has no pack for under their own code. Its lookup shortens a
 * code rather than extending it, so these resolved to the built-in English before this list existed
 * and keep doing so; a pack they cannot reach would change what they render.
 */
const LOCALES_WITHOUT_PACK = ['be', 'ckb-IR', 'fil', 'hy', 'li', 'mn', 'no', 'rw', 'si'];

function codes():string[] {
  return FULL_CALENDAR_LOCALES.map((locale) => locale.code);
}

describe('FULL_CALENDAR_LOCALES', () => {
  it('carries one pack per locale, in the order the module declares them', () => {
    expect(Array.isArray(FULL_CALENDAR_LOCALES)).toBe(true);
    expect(codes()).toEqual(PACK_CODES);
    // `en` is FullCalendar's own built-in pack, merged under every locale, so it needs no entry.
    expect(codes()).not.toContain('en');
    codes().forEach((code) => {
      expect(code).toMatch(/^[a-z]{2,3}(-[a-z]{2,4})?$/);
    });
  });

  it('carries the week settings FullCalendar reads where the pack declares them', () => {
    const locales = FULL_CALENDAR_LOCALES as LocalePack[];

    // The packs that omit a week inherit the built-in English one, as they did under the aggregate.
    ['de', 'fr', 'zh-cn', 'pt'].forEach((code) => {
      const pack = locales.find((locale) => locale.code === code)!;
      expect(pack.week?.dow).toEqual(expect.any(Number));
      expect(pack.week?.doy).toEqual(expect.any(Number));
    });
  });

  it('declares no pack twice, since FullCalendar keys them by code', () => {
    expect(new Set(codes()).size).toBe(codes().length);
  });

  it.each(LOCALE_PACKS)('resolves the %s locale to the %s pack', (locale, pack) => {
    const code = locale.toLowerCase();

    // FullCalendar reaches the pack by shortening the code, so a pack is either the code itself or
    // the prefix it falls back to — never a different language.
    expect(code === pack || code.startsWith(`${pack}-`)).toBe(true);
    expect(codes()).toContain(pack);
  });

  it.each(LOCALES_WITHOUT_PACK)('leaves %s to FullCalendar\'s built-in English', (locale) => {
    expect(codes()).not.toContain(locale.toLowerCase());
  });
});
