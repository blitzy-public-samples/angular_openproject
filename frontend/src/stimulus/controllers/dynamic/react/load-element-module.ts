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

import { OPToastEvent } from 'core-app/shared/components/toaster/toast-event';

/** The element tags this page has already asked for. */
const requested = new Set<string>();

/**
 * Ask for one element module, at most once per tag for the life of the page.
 *
 * The tag is remembered before the request goes out, never after it resolves, so a second call arriving
 * while the first chunk is still in flight asks for nothing.
 *
 * A rejected request forgets its tag and reports the failure once, so the next call tries again.
 *
 * `request` is the caller's dynamic import, written with a literal specifier: that is what keeps the
 * element, and the React tree behind it, in a chunk of its own.
 */
export function loadElementModule(tag:string, request:() => Promise<unknown>):void {
  if (requested.has(tag)) {
    return;
  }

  requested.add(tag);

  void request().catch((error:unknown) => {
    requested.delete(tag);
    console.error('Failed to load the %s element module: %O', tag, error);
    window.dispatchEvent(new CustomEvent(OPToastEvent, {
      detail: { message: I18n.t('js.error.internal'), type: 'error' },
    }));
  });
}
