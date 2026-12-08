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

// The namespace import exists so the module's export surface can be asserted;
// the named import keeps the cases reading like the module's public API.
import * as projectModule from './project';
import { readProject } from './project';

/**
 * Render the `current_project` meta tag the page layout emits into the shared
 * browser page, with the dashed attributes Rails writes.
 */
function appendCurrentProject(attributes:Record<string, string> = {}):HTMLMetaElement {
  const meta = document.createElement('meta');
  meta.setAttribute('name', 'current_project');
  Object.entries(attributes).forEach(([key, value]) => meta.setAttribute(key, value));
  document.head.append(meta);
  return meta;
}

function currentProjectMetas():HTMLMetaElement[] {
  return Array.from(document.head.querySelectorAll<HTMLMetaElement>('meta[name="current_project"]'));
}

describe('project context', () => {
  // Spec files share one browser page, so a tag left behind here would change
  // the result of every later file.
  afterEach(() => {
    currentProjectMetas().forEach((meta) => meta.remove());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('reads the project id, identifier and name from the meta tag', () => {
    appendCurrentProject({
      'data-project-id': '42',
      'data-project-identifier': 'demo-project',
      'data-project-name': 'Demo project',
    });

    expect(readProject()).toEqual({
      id: '42',
      identifier: 'demo-project',
      name: 'Demo project',
    });
  });

  it('reports global mode when the page carries no project meta tag', () => {
    expect(currentProjectMetas()).toHaveLength(0);

    expect(readProject()).toBeUndefined();
  });

  it('treats a blank project id as global mode instead of inventing a project', () => {
    const meta = appendCurrentProject({
      'data-project-id': '',
      'data-project-identifier': 'demo-project',
      'data-project-name': 'Demo project',
    });

    const project = readProject();

    expect(project).toBeUndefined();
    // An id an API path could interpolate must never surface in any form: not
    // empty, and not the `'0'` or `'undefined'` a missing attribute stringifies to.
    expect(project?.id).not.toBe('');
    expect(project?.id).not.toBe('0');
    expect(project?.id).not.toBe('undefined');

    // A whitespace-only id cannot address a project either.
    meta.setAttribute('data-project-id', '   ');
    expect(readProject()).toBeUndefined();

    // Nor can an absent attribute, which must not stringify into an id.
    meta.removeAttribute('data-project-id');
    expect(readProject()).toBeUndefined();
  });

  it('defaults the optional attributes of a project that renders only its id', () => {
    appendCurrentProject({ 'data-project-id': '7' });

    expect(() => readProject()).not.toThrow();
    expect(readProject()).toEqual({ id: '7', identifier: '', name: '' });
  });

  it('re-reads the meta tag on every call rather than caching the first page', () => {
    expect(readProject()).toBeUndefined();

    const meta = appendCurrentProject({ 'data-project-id': '42' });
    expect(readProject()).toEqual({ id: '42', identifier: '', name: '' });

    meta.remove();
    expect(readProject()).toBeUndefined();
  });

  it('keeps the project identity out of storage and cookies', () => {
    appendCurrentProject({
      'data-project-id': '42',
      'data-project-identifier': 'demo-project',
      'data-project-name': 'Demo project',
    });

    // Spies on the prototype write paths cover every web storage instance without either being
    // named in this tree, and both cookie accessors cover the cookie jar the same way.
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    const clear = vi.spyOn(Storage.prototype, 'clear');
    const cookieRead = vi.spyOn(Document.prototype, 'cookie', 'get');
    const cookieSetter = vi.spyOn(Document.prototype, 'cookie', 'set');

    expect(readProject()).toEqual({
      id: '42',
      identifier: 'demo-project',
      name: 'Demo project',
    });

    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    expect(cookieRead).not.toHaveBeenCalled();
    expect(cookieSetter).not.toHaveBeenCalled();
  });

  it('exposes only the documented module surface', () => {
    expect(Object.keys(projectModule).sort()).toEqual(['readProject']);
    expect('default' in projectModule).toBe(false);
  });
});
