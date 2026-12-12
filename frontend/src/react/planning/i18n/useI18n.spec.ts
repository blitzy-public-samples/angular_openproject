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
import type { I18n } from 'i18n-js';
import { translate, useI18n } from './useI18n';

const PLACEHOLDER = 'translated-placeholder';

describe('useI18n', () => {
  const tMock = vi.fn();

  function stubI18n(locale:string) {
    const stub:Partial<I18n> = { t: tMock, locale };
    vi.stubGlobal('I18n', stub);
  }

  beforeEach(() => {
    tMock.mockReset();
    tMock.mockReturnValue(PLACEHOLDER);
    stubI18n('de');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('delegates the key and the options object to the global translator', () => {
    const { result } = renderHook(() => useI18n());
    const options = { count: 3 };

    expect(result.current.t('js.calendar.title', options)).toBe(PLACEHOLDER);
    expect(tMock).toHaveBeenCalledTimes(1);
    expect(tMock).toHaveBeenCalledWith('js.calendar.title', options);
    expect(tMock.mock.calls[0][1]).toBe(options);
  });

  it('mirrors the locale of the global i18n instance', () => {
    const german = renderHook(() => useI18n());

    expect(german.result.current.locale).toBe('de');

    stubI18n('fr-FR');
    const french = renderHook(() => useI18n());

    expect(french.result.current.locale).toBe('fr-FR');
  });

  it('exposes the exported translate function as the hook translator', () => {
    const { result } = renderHook(() => useI18n());
    const options = { name: 'Assignee' };

    expect(result.current.t).toBe(translate);
    expect(result.current.t('js.label_assignee', options)).toBe(PLACEHOLDER);
    expect(translate('js.label_assignee', options)).toBe(PLACEHOLDER);
    expect(tMock).toHaveBeenCalledTimes(2);
    expect(tMock).toHaveBeenNthCalledWith(1, 'js.label_assignee', options);
    expect(tMock).toHaveBeenNthCalledWith(2, 'js.label_assignee', options);
  });

  it('observes a locale change between renders', () => {
    const { result, rerender } = renderHook(() => useI18n());

    expect(result.current.locale).toBe('de');

    window.I18n.locale = 'it';
    rerender();

    expect(result.current.locale).toBe('it');
  });

  it('passes an empty options object when the caller supplies none', () => {
    const { result } = renderHook(() => useI18n());

    expect(result.current.t('js.label_no_data')).toBe(PLACEHOLDER);
    expect(tMock).toHaveBeenCalledTimes(1);
    expect(tMock).toHaveBeenCalledWith('js.label_no_data', {});
  });

  it('translates without a rendered component', () => {
    const options = { name: 'Assignee' };

    expect(translate('js.team_planner.unsaved_title', options)).toBe(PLACEHOLDER);
    expect(tMock).toHaveBeenCalledTimes(1);
    expect(tMock).toHaveBeenCalledWith('js.team_planner.unsaved_title', options);
  });
});
