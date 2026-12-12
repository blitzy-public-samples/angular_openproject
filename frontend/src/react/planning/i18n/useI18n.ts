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

import { useMemo } from 'react';
import type { TranslateOptions } from 'i18n-js/src/typing';

export type TranslationOptions = Partial<TranslateOptions>;

export interface I18nHookResult {
  t:<T = string>(key:string, options?:TranslationOptions) => T;
  locale:string;
}

export function translate<T = string>(key:string, options:TranslationOptions = {}):T {
  // i18n-js types `t` as `string | T`; callers expect the `T` this seam declares.
  return window.I18n.t<T>(key, options) as T;
}

export function useI18n():I18nHookResult {
  const locale = window.I18n.locale;
  return useMemo(() => ({ t: translate, locale }), [locale]);
}
