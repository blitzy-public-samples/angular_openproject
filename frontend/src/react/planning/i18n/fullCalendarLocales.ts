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

import type { LocaleInput } from '@fullcalendar/core';
import af from '@fullcalendar/core/locales/af';
import ar from '@fullcalendar/core/locales/ar';
import az from '@fullcalendar/core/locales/az';
import bg from '@fullcalendar/core/locales/bg';
import ca from '@fullcalendar/core/locales/ca';
import cs from '@fullcalendar/core/locales/cs';
import da from '@fullcalendar/core/locales/da';
import de from '@fullcalendar/core/locales/de';
import el from '@fullcalendar/core/locales/el';
import eo from '@fullcalendar/core/locales/eo';
import es from '@fullcalendar/core/locales/es';
import et from '@fullcalendar/core/locales/et';
import eu from '@fullcalendar/core/locales/eu';
import fa from '@fullcalendar/core/locales/fa';
import fi from '@fullcalendar/core/locales/fi';
import fr from '@fullcalendar/core/locales/fr';
import he from '@fullcalendar/core/locales/he';
import hi from '@fullcalendar/core/locales/hi';
import hr from '@fullcalendar/core/locales/hr';
import hu from '@fullcalendar/core/locales/hu';
import id from '@fullcalendar/core/locales/id';
import it from '@fullcalendar/core/locales/it';
import ja from '@fullcalendar/core/locales/ja';
import ka from '@fullcalendar/core/locales/ka';
import kk from '@fullcalendar/core/locales/kk';
import ko from '@fullcalendar/core/locales/ko';
import lt from '@fullcalendar/core/locales/lt';
import lv from '@fullcalendar/core/locales/lv';
import ms from '@fullcalendar/core/locales/ms';
import ne from '@fullcalendar/core/locales/ne';
import nl from '@fullcalendar/core/locales/nl';
import pl from '@fullcalendar/core/locales/pl';
import pt from '@fullcalendar/core/locales/pt';
import ptBr from '@fullcalendar/core/locales/pt-br';
import ro from '@fullcalendar/core/locales/ro';
import ru from '@fullcalendar/core/locales/ru';
import sk from '@fullcalendar/core/locales/sk';
import sl from '@fullcalendar/core/locales/sl';
import sr from '@fullcalendar/core/locales/sr';
import sv from '@fullcalendar/core/locales/sv';
import th from '@fullcalendar/core/locales/th';
import tr from '@fullcalendar/core/locales/tr';
import uk from '@fullcalendar/core/locales/uk';
import uz from '@fullcalendar/core/locales/uz';
import vi from '@fullcalendar/core/locales/vi';
import zhCn from '@fullcalendar/core/locales/zh-cn';
import zhTw from '@fullcalendar/core/locales/zh-tw';

/**
 * The FullCalendar locale packs the calendar and the planner pass to FullCalendar's `locales` option, one
 * module per locale from `@fullcalendar/core/locales` rather than the `locales-all` aggregate: the list has to
 * be the locales OpenProject publishes JavaScript translations for, which the aggregate does not single out.
 *
 * A locale code reaches its pack through FullCalendar's own lookup, which lowercases the code and shortens it
 * one segment at a time, so `zh-CN` reaches `zh-cn`, `pt-BR` reaches `pt-br` and `pt-PT` reaches `pt`. `en`
 * needs no entry: the built-in English is the pack every other one is merged over and the fallback of the
 * `locale` option when no pack matches.
 *
 * Nine OpenProject locales have no pack under their own code: `be`, `ckb-IR`, `fil`, `hy`, `li`, `mn`, `no`,
 * `rw` and `si`. FullCalendar ships Armenian only as `hy-am`, Norwegian as `nb` and `nn`, Sinhala only as
 * `si-lk`, and nothing for the other five, and its lookup shortens a code rather than extending it, so those
 * locales render FullCalendar's English. Mapping them onto a neighbouring language would change what they
 * render, which is why they are left out.
 */
export const FULL_CALENDAR_LOCALES:LocaleInput[] = [
  af,
  ar,
  az,
  bg,
  ca,
  cs,
  da,
  de,
  el,
  eo,
  es,
  et,
  eu,
  fa,
  fi,
  fr,
  he,
  hi,
  hr,
  hu,
  id,
  it,
  ja,
  ka,
  kk,
  ko,
  lt,
  lv,
  ms,
  ne,
  nl,
  pl,
  pt,
  ptBr,
  ro,
  ru,
  sk,
  sl,
  sr,
  sv,
  th,
  tr,
  uk,
  uz,
  vi,
  zhCn,
  zhTw,
];
