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

export interface CurrentUser {
  id:string;
  name:string;
  loggedIn:boolean;
  timeZone:string;
}

function currentUserMeta():HTMLMetaElement|null {
  return document.head.querySelector<HTMLMetaElement>('meta[name="current_user"]');
}

/**
 * The user Rails rendered into the page head, for display only: permissions, enterprise gating and scoping
 * stay with Rails. Read per call rather than cached, so a Turbo visit reads the head of the page it has just
 * rendered; a page without the tag yields an anonymous, logged-out user rather than an error.
 */
export function readCurrentUser():CurrentUser {
  const element = currentUserMeta();

  if (!element) {
    return { id: '', name: '', loggedIn: false, timeZone: '' };
  }

  return {
    id: element.dataset.id ?? '',
    name: element.dataset.name ?? '',
    loggedIn: element.dataset.loggedIn === 'true',
    timeZone: element.dataset.timeZone ?? '',
  };
}
