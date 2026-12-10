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

/**
 * The element tags this page has already asked for.
 *
 * Private to this module: a caller gets the bookkeeping by asking for its module and nothing else, so no
 * other code can read or write the record.
 */
const requested = new Set<string>();

/**
 * Ask for one element module, at most once per tag for the life of the page.
 *
 * An element module has one job at its top level: run the `customElements.define` for its tag, so that the
 * tag the page already renders upgrades. Asking for it again cannot do more than that, so the tag is
 * remembered here and a repeated call returns without asking.
 *
 * The tag is remembered before the request goes out, never after it resolves. A second call can arrive while
 * the first chunk is still in flight -- two elements of one tag on a page, or a controller that connects
 * again during a visit -- and remembering first is what makes that second call ask for nothing instead of
 * starting a request of its own.
 *
 * A rejected request forgets its tag and reports the failure once, so the next call tries again rather than
 * leaving the tag unregistered for the rest of the page's life. The rejection is handled here rather than
 * rethrown, so a chunk the browser could not fetch is a logged error and never an unhandled rejection
 * surfacing at the page.
 *
 * The `request` a caller passes is its element's dynamic import, written with a literal specifier: that is
 * what lets the bundler keep the element, and the view graph behind it, in a chunk of its own instead of
 * folding it into whatever bundle made the call.
 */
export function loadElementModule(tag:string, request:() => Promise<unknown>):void {
  if (requested.has(tag)) {
    return;
  }

  requested.add(tag);

  void request().catch((error:unknown) => {
    requested.delete(tag);
    console.error('Failed to load the %s element module: %O', tag, error);
  });
}
