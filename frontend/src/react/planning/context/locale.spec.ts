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

import { renderHook } from '@testing-library/react';
import * as localeModule from './locale';
import {
  readLocale,
  useLocale,
} from './locale';

const INITIALIZER_SELECTOR = 'meta[name="openproject_initializer"]';

function appendInitializer(attributes:Record<string, string> = {}):HTMLMetaElement {
  const meta = document.createElement('meta');
  meta.setAttribute('name', 'openproject_initializer');
  Object.entries(attributes).forEach(([key, value]) => meta.setAttribute(key, value));
  document.head.append(meta);
  return meta;
}

function clearInitializer():void {
  document.head.querySelectorAll<HTMLMetaElement>(INITIALIZER_SELECTOR).forEach((meta) => meta.remove());
}

function replaceInitializer(attributes:Record<string, string> = {}):HTMLMetaElement {
  clearInitializer();
  return appendInitializer(attributes);
}

describe('planning locale context', () => {
  let originalLocale:string;

  beforeEach(() => {
    // `window.I18n` is one page-global shared with every other spec file, so whatever locale this
    // spec finds is recorded and put back in `afterEach`.
    originalLocale = window.I18n.locale;
    clearInitializer();
  });

  afterEach(() => {
    clearInitializer();
    // The globals are unstubbed before the locale is restored: the spec covering the pre-bootstrap
    // page removes `window.I18n`, and `unstubAllGlobals` is what puts the real instance back.
    vi.unstubAllGlobals();
    window.I18n.locale = originalLocale;
    vi.restoreAllMocks();
  });

  it('reads the locale from window.I18n', () => {
    window.I18n.locale = 'de';

    expect(readLocale().locale).toBe('de');
  });

  it('reads the packed week attributes the running page emits', () => {
    // Rails dasherizes underscores only, so `firstDayOfWeek` reaches the DOM lowercased as
    // `data-firstdayofweek`. That packed spelling is what the live page carries.
    appendInitializer({ 'data-firstdayofweek': '1', 'data-firstweekofyear': '4' });

    const info = readLocale();

    expect(info.firstDayOfWeek).toBe(1);
    expect(info.firstWeekOfYear).toBe(4);
  });

  it('reads the dashed week attributes', () => {
    appendInitializer({ 'data-first-day-of-week': '6', 'data-first-week-of-year': '1' });

    const info = readLocale();

    expect(info.firstDayOfWeek).toBe(6);
    expect(info.firstWeekOfYear).toBe(1);
  });

  it('keeps Sunday as day zero instead of falling back to Monday', () => {
    appendInitializer({ 'data-firstdayofweek': '0' });

    expect(readLocale().firstDayOfWeek).toBe(0);
  });

  it('falls back to Monday and to week 1 for blank attributes', () => {
    appendInitializer({ 'data-firstdayofweek': '', 'data-firstweekofyear': '' });

    const info = readLocale();

    expect(info.firstDayOfWeek).toBe(1);
    expect(info.firstWeekOfYear).toBe(1);
  });

  it('falls back for out-of-range and non-numeric attributes without throwing', () => {
    replaceInitializer({ 'data-firstdayofweek': '7', 'data-firstweekofyear': '0' });
    const outOfRange = readLocale();
    expect(outOfRange.firstDayOfWeek).toBe(1);
    expect(outOfRange.firstWeekOfYear).toBe(1);

    replaceInitializer({ 'data-firstdayofweek': '53', 'data-firstweekofyear': 'abc' });
    const notANumber = readLocale();
    expect(notANumber.firstDayOfWeek).toBe(1);
    expect(notANumber.firstWeekOfYear).toBe(1);
  });

  it('uses the defaults when the page carries no initializer meta', () => {
    const info = readLocale();

    expect(info.locale).toBe(window.I18n.locale);
    expect(info.firstDayOfWeek).toBe(1);
    expect(info.firstWeekOfYear).toBe(1);
  });

  it('falls back to the initializer locale before the I18n bootstrap has run', () => {
    vi.stubGlobal('I18n', undefined);
    appendInitializer({ 'data-locale': 'fr' });

    expect(readLocale().locale).toBe('fr');
  });

  it('returns the week settings as integers', () => {
    appendInitializer({ 'data-first-day-of-week': '0', 'data-first-week-of-year': '53' });

    const info = readLocale();

    expect(typeof info.firstDayOfWeek).toBe('number');
    expect(Number.isInteger(info.firstDayOfWeek)).toBe(true);
    expect(typeof info.firstWeekOfYear).toBe('number');
    expect(Number.isInteger(info.firstWeekOfYear)).toBe(true);
  });

  it('reads the settings once per mount', () => {
    replaceInitializer({ 'data-firstdayofweek': '3', 'data-firstweekofyear': '2' });

    const hook = renderHook(() => useLocale());
    const mountValue = hook.result.current;

    expect(mountValue.firstDayOfWeek).toBe(3);
    expect(mountValue.firstWeekOfYear).toBe(2);

    replaceInitializer({ 'data-firstdayofweek': '5', 'data-firstweekofyear': '4' });
    hook.rerender();

    expect(hook.result.current).toBe(mountValue);

    hook.unmount();

    const remount = renderHook(() => useLocale());

    expect(remount.result.current.firstDayOfWeek).toBe(5);
    expect(remount.result.current.firstWeekOfYear).toBe(4);
  });

  it('never fetches the date format configuration', () => {
    // The closed list of endpoints this migration may call does not include
    // `GET /api/v3/configuration`, the endpoint behind the Angular calendar's date format. Reading
    // the locale is a DOM-only operation, so no request may leave this module.
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    readLocale();
    readLocale();
    renderHook(() => useLocale());

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('writes nothing to storage', () => {
    // `setItem` on the prototype is the one write path every web storage instance shares, so
    // spying there covers both of them without either being named in this tree.
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');

    readLocale();
    renderHook(() => useLocale());

    expect(setItemSpy).not.toHaveBeenCalled();
  });

  it('exposes no date-format API', () => {
    // A date format could only come from the configuration endpoint, which is outside the closed
    // list, so the export surface stays at these two readers and nothing may be added silently.
    expect(Object.keys(localeModule).sort()).toEqual(['readLocale', 'useLocale']);
    expect('default' in localeModule).toBe(false);
  });
});
