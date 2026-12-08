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

import { render, renderHook } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
// The namespace import exists so the module's export surface can be asserted; the named imports
// keep the cases reading like the module's public API.
import * as pageContextModule from './pageContext';
import {
  PageContextProvider,
  readPageContext,
  usePageContext,
} from './pageContext';
import type { PageContext } from './pageContext';

/**
 * The head tags a project page carries, named as `app/views/layouts/_common_head.html.erb` writes
 * them.
 */
const PROJECT_META = 'current_project';
const USER_META = 'current_user';
const INITIALIZER_META = 'openproject_initializer';
const HEAD_METAS = [PROJECT_META, USER_META, INITIALIZER_META];

const PROJECT_ATTRIBUTES:Record<string, string> = {
  'data-project-name': 'Demo project',
  'data-project-id': '42',
  'data-project-identifier': 'demo-project',
};

const USER_ATTRIBUTES:Record<string, string> = {
  'data-name': 'Alice',
  'data-logged-in': 'true',
  'data-id': '12',
  'data-time-zone': 'Europe/Berlin',
};

// The packed spelling is the live one: Rails dasherizes underscores only, so `firstDayOfWeek`
// reaches the DOM as `data-firstdayofweek` instead of a dashed attribute.
const INITIALIZER_ATTRIBUTES:Record<string, string> = {
  'data-firstdayofweek': '1',
  'data-firstweekofyear': '4',
};

const PROJECT = { id: '42', identifier: 'demo-project', name: 'Demo project' };
const CURRENT_USER = {
  id: '12',
  name: 'Alice',
  loggedIn: true,
  timeZone: 'Europe/Berlin',
};

type ValueRecorder = (value:PageContext) => void;

/**
 * Push one meta tag into the shared page head.
 *
 * Spec files share one browser page, so every tag a case needs is appended here and removed in
 * `afterEach` rather than left behind for the next file to read.
 */
function appendMeta(name:string, attributes:Record<string, string> = {}):HTMLMetaElement {
  const meta = document.createElement('meta');
  meta.setAttribute('name', name);
  Object.entries(attributes).forEach(([key, value]) => meta.setAttribute(key, value));
  document.head.append(meta);

  return meta;
}

function metasNamed(name:string):HTMLMetaElement[] {
  return Array.from(document.head.querySelectorAll<HTMLMetaElement>(`meta[name="${name}"]`));
}

function removeMetas(names:string[]):void {
  names.forEach((name) => metasNamed(name).forEach((meta) => meta.remove()));
}

/**
 * Render the head of a project page — the project tag, the user tag and the initializer settings —
 * letting a case override any attribute it cares about.
 *
 * The tags are replaced, never appended to a previous set: both readers take the first tag of a
 * name, so a leftover one would decide what the next case reads.
 */
function renderProjectPage(overrides?:{
  project?:Record<string, string>;
  user?:Record<string, string>;
  initializer?:Record<string, string>;
}):void {
  removeMetas(HEAD_METAS);
  appendMeta(PROJECT_META, { ...PROJECT_ATTRIBUTES, ...overrides?.project });
  appendMeta(USER_META, { ...USER_ATTRIBUTES, ...overrides?.user });
  appendMeta(INITIALIZER_META, { ...INITIALIZER_ATTRIBUTES, ...overrides?.initializer });
}

/**
 * Records the page context of the provider it renders in, on every render.
 *
 * Recording is done while rendering, not in an effect, so a case can assert as soon as `render`
 * returns. That also makes the component the place where a fresh object per render would show: two
 * probes in one provider record two values, and the same probe records another one after a
 * re-render.
 */
function Probe({ onValue }:{ onValue:ValueRecorder }):null {
  onValue(usePageContext());

  return null;
}

function probe(record:ValueRecorder):ReactElement {
  return createElement(Probe, { onValue: record });
}

/**
 * One provider around the given children, optionally over a value the caller read itself.
 *
 * Children are passed as separate arguments rather than as an array so React does not ask them for
 * keys.
 */
function providerElement(children:ReactNode[], value?:PageContext):ReactElement {
  return createElement(PageContextProvider, value === undefined ? null : { value }, ...children);
}

describe('page context', () => {
  let originalLocale:string;

  beforeEach(() => {
    // `window.I18n` is one page-global shared with every other spec file, so the locale found here
    // is recorded and put back, whatever a case sets it to.
    originalLocale = window.I18n.locale;
    removeMetas(HEAD_METAS);
  });

  afterEach(() => {
    removeMetas(HEAD_METAS);
    window.I18n.locale = originalLocale;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('composes the project, user and locale readers into one page value', () => {
    window.I18n.locale = 'de';
    renderProjectPage();

    const value = readPageContext();

    expect(value.project).toEqual(PROJECT);
    expect(value.currentUser).toEqual(CURRENT_USER);
    expect(value.locale).toEqual({ locale: 'de', firstDayOfWeek: 1, firstWeekOfYear: 4 });
    expect(value.globalMode).toBe(false);
    // The CSRF token is read per request by the API client and must not travel in this context, nor
    // must any later convenience field: consumers branch on exactly these four keys.
    expect(Object.keys(value).sort()).toEqual(['currentUser', 'globalMode', 'locale', 'project']);
  });

  it('degrades a page without a current_project tag to global mode', () => {
    window.I18n.locale = 'fr';
    appendMeta(USER_META, USER_ATTRIBUTES);
    appendMeta(INITIALIZER_META, { 'data-firstdayofweek': '0' });

    const value = readPageContext();

    expect(value.project).toBeUndefined();
    expect(value.globalMode).toBe(true);
    // The rest of the page is still described: a view in global mode renders, it does not blank.
    expect(value.currentUser).toEqual(CURRENT_USER);
    expect(value.locale).toEqual({ locale: 'fr', firstDayOfWeek: 0, firstWeekOfYear: 1 });
  });

  it('gives two consumers the identical value and keeps it across re-renders', () => {
    renderProjectPage();

    const seen:PageContext[] = [];
    const record:ValueRecorder = (value) => seen.push(value);

    const { rerender } = render(providerElement([probe(record), probe(record)]));

    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe(seen[1]);

    // A provider re-render — new children, same mount — must hand consumers the value it already
    // read. Reading the document in the render body instead would mint an object per render and
    // re-run every effect keyed on the context.
    rerender(providerElement([probe(record), probe(record)]));

    expect(seen).toHaveLength(4);
    expect(seen[2]).toBe(seen[0]);
    expect(seen[3]).toBe(seen[0]);
  });

  it('reads the page again for every mount', () => {
    renderProjectPage();

    const seen:PageContext[] = [];
    const record:ValueRecorder = (value) => seen.push(value);

    const first = render(providerElement([probe(record)]));
    expect(seen[0].project).toEqual(PROJECT);
    expect(seen[0].currentUser.name).toBe('Alice');

    first.unmount();

    // A Turbo visit re-renders the head and remounts the element, which is the lifecycle that must
    // pick up the page it now lives on rather than the one it left.
    renderProjectPage({
      project: {
        'data-project-id': '7',
        'data-project-identifier': 'next-project',
        'data-project-name': 'Next project',
      },
      user: { 'data-name': 'Bob' },
    });

    const second = render(providerElement([probe(record)]));
    const remounted = seen[seen.length - 1];

    expect(remounted.project).toEqual({ id: '7', identifier: 'next-project', name: 'Next project' });
    expect(remounted.currentUser.name).toBe('Bob');
    expect(remounted.currentUser).not.toBe(seen[0].currentUser);

    second.unmount();
  });

  it('uses a value passed through props instead of reading the document', () => {
    renderProjectPage();

    const injected:PageContext = {
      project: { id: '99', identifier: 'injected-project', name: 'Injected project' },
      currentUser: {
        id: '7',
        name: 'Injected user',
        loggedIn: false,
        timeZone: 'UTC',
      },
      locale: { locale: 'ja', firstDayOfWeek: 0, firstWeekOfYear: 2 },
      globalMode: false,
    };

    const seen:PageContext[] = [];
    const record:ValueRecorder = (value) => seen.push(value);

    const { rerender } = render(providerElement([probe(record)], injected));

    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(injected);

    // A host that read the page itself keeps control on every render, so swapping the value between
    // renders reaches consumers even though the document still says something else.
    const swapped:PageContext = { ...injected, project: undefined, globalMode: true };
    rerender(providerElement([probe(record)], swapped));

    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(swapped);
    expect(seen[1].globalMode).toBe(true);
  });

  it('throws outside a provider rather than inventing a page', () => {
    // React logs the error it cannot place in a boundary; the assertion is on the throw, not on the
    // log, so the spy only keeps that log out of the run.
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => renderHook(() => usePageContext()))
      .toThrow('usePageContext must be used within a PageContextProvider');

    errorSpy.mockRestore();
  });

  it('carries identity without writing storage or cookies', () => {
    renderProjectPage();

    // Spies on the prototype write paths cover every web storage instance without either being
    // named in this tree, and both cookie accessors cover the cookie jar the same way.
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    const clear = vi.spyOn(Storage.prototype, 'clear');
    const cookieRead = vi.spyOn(Document.prototype, 'cookie', 'get');
    const cookieWrite = vi.spyOn(Document.prototype, 'cookie', 'set');

    const seen:PageContext[] = [];
    const { unmount } = render(providerElement([
      probe((value) => seen.push(value)),
    ]));
    readPageContext();

    expect(seen[0].project).toEqual(PROJECT);
    expect(seen[0].currentUser).toEqual(CURRENT_USER);

    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    expect(cookieRead).not.toHaveBeenCalled();
    expect(cookieWrite).not.toHaveBeenCalled();

    unmount();
  });

  it('exposes the provider, the reader and the hook and nothing else', () => {
    // The context store itself stays private: a consumer able to read it directly would see an
    // `undefined` default and lose the missing-provider check.
    expect(Object.keys(pageContextModule).sort())
      .toEqual(['PageContextProvider', 'readPageContext', 'usePageContext']);
    expect('default' in pageContextModule).toBe(false);
    expect(pageContextModule.PageContextProvider).toBe(PageContextProvider);
    expect(pageContextModule.readPageContext).toBe(readPageContext);
    expect(pageContextModule.usePageContext).toBe(usePageContext);
  });
});
