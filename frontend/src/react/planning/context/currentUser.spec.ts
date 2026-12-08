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

import * as currentUserModule from './currentUser';
import { readCurrentUser } from './currentUser';
import type { CurrentUser } from './currentUser';

function appendCurrentUser(attributes:Record<string, string> = {}):HTMLMetaElement {
  const meta = document.createElement('meta');
  meta.setAttribute('name', 'current_user');
  Object.entries(attributes).forEach(([key, value]) => meta.setAttribute(key, value));
  document.head.append(meta);

  return meta;
}

function anonymousUser():CurrentUser {
  return {
    id: '',
    name: '',
    loggedIn: false,
    timeZone: '',
  };
}

describe('current user context', () => {
  afterEach(() => {
    document.head.querySelectorAll('meta[name="current_user"]').forEach((meta) => meta.remove());
    vi.restoreAllMocks();
  });

  it('reads the id, name, logged-in flag and time zone the layout rendered', () => {
    appendCurrentUser({
      'data-name': 'Alice',
      'data-id': '12',
      'data-logged-in': 'true',
      'data-time-zone': 'Europe/Berlin',
    });

    expect(readCurrentUser()).toEqual({
      id: '12',
      name: 'Alice',
      loggedIn: true,
      timeZone: 'Europe/Berlin',
    });
  });

  it('treats only the exact string true as logged in', () => {
    const meta = appendCurrentUser({ 'data-logged-in': 'false' });

    expect(readCurrentUser().loggedIn).toBe(false);

    meta.setAttribute('data-logged-in', 'TRUE');
    expect(readCurrentUser().loggedIn).toBe(false);

    meta.setAttribute('data-logged-in', '');
    expect(readCurrentUser().loggedIn).toBe(false);

    meta.removeAttribute('data-logged-in');
    expect(readCurrentUser().loggedIn).toBe(false);

    meta.setAttribute('data-logged-in', 'true');
    expect(readCurrentUser().loggedIn).toBe(true);
  });

  it('degrades to an anonymous user when the page carries no meta tag', () => {
    expect(() => readCurrentUser()).not.toThrow();
    expect(readCurrentUser()).toEqual(anonymousUser());
  });

  it('defaults each missing attribute to its empty value', () => {
    appendCurrentUser({ 'data-name': 'Bob' });

    expect(readCurrentUser()).toEqual({
      ...anonymousUser(),
      name: 'Bob',
    });
  });

  it('returns the attribute values unformatted', () => {
    appendCurrentUser({
      'data-id': '12',
      'data-time-zone': 'America/Argentina/Buenos_Aires',
    });

    const user = readCurrentUser();

    expect(user.timeZone).toBe('America/Argentina/Buenos_Aires');
    expect(user.id).toBe('12');
    expect(typeof user.id).toBe('string');
  });

  it('reads the meta tag afresh on every call', () => {
    const meta = appendCurrentUser({ 'data-name': 'Alice' });

    expect(readCurrentUser().name).toBe('Alice');

    meta.setAttribute('data-name', 'Bob');
    expect(readCurrentUser().name).toBe('Bob');

    meta.remove();
    expect(readCurrentUser()).toEqual(anonymousUser());
  });

  it('writes nothing to storage and leaves cookies untouched', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    const clear = vi.spyOn(Storage.prototype, 'clear');
    // The accessor spies stand in for asserting the cookie jar's value: the reader
    // must neither read nor write cookies, and naming them here would break the
    // rule that the planning tree holds no storage or cookie code of its own.
    const cookieRead = vi.spyOn(Document.prototype, 'cookie', 'get');
    const cookieWrite = vi.spyOn(Document.prototype, 'cookie', 'set');

    appendCurrentUser({
      'data-name': 'Alice',
      'data-id': '12',
      'data-logged-in': 'true',
    });

    readCurrentUser();
    readCurrentUser();
    readCurrentUser();

    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    expect(cookieRead).not.toHaveBeenCalled();
    expect(cookieWrite).not.toHaveBeenCalled();
  });

  it('exports the reader and nothing else', () => {
    expect(Object.keys(currentUserModule).sort()).toEqual(['readCurrentUser']);
    expect('default' in currentUserModule).toBe(false);
    expect(currentUserModule.readCurrentUser).toBe(readCurrentUser);
  });
});
