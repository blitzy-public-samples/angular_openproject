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

import { render } from '@testing-library/react';
import { createElement } from 'react';
import type { I18n } from 'i18n-js';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { Breadcrumb, type BreadcrumbItem, type BreadcrumbProps } from './Breadcrumb';

/** The one key the strip asks the global translator for: the landmark's accessible name. */
const BREADCRUMB_KEY = 'js.breadcrumb';

/**
 * Echoes the key back instead of translating it, so every assertion can name the key it
 * expects and still tell any other translated string apart.
 */
function echoKey(key:string):string {
  return `i18n:${key}`;
}

const tMock = vi.fn();

function stubI18n():void {
  const stub:Partial<I18n> = { t: tMock, locale: 'en' };
  vi.stubGlobal('I18n', stub);
}

function requestedKeys():unknown[] {
  return tMock.mock.calls.map(([key]) => key);
}

function renderBreadcrumb(props:BreadcrumbProps):HTMLElement {
  return render(createElement(Breadcrumb, props)).container;
}

/**
 * The shape both views pass: linked levels followed by the current page's bare title. The
 * count runs over the one to four crumbs a page and its settings menu reach.
 */
function itemsFor(count:number):BreadcrumbItem[] {
  const items:BreadcrumbItem[] = [];

  for (let level = 0; level < count - 1; level += 1) {
    items.push({ href: `/level/${level}`, text: `Level ${level}` });
  }

  items.push('Current page');

  return items;
}

function crumbsOf(container:HTMLElement):HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('li.op-breadcrumbs--item'));
}

interface MobileBackCase {
  title:string;
  items:BreadcrumbItem[];
  backHref:string;
  backText:string;
}

interface MobileNoBackCase {
  title:string;
  items:BreadcrumbItem[];
  /** One block for every trail of more than one crumb; a lone title has none. */
  mobileBlocks:number;
}

const MOBILE_BACK_CASES:MobileBackCase[] = [
  {
    title: 'two crumbs',
    items: [{ href: '/projects/demo', text: 'Demo project' }, 'Current page'],
    backHref: '/projects/demo',
    backText: 'Demo project',
  },
  {
    title: 'four crumbs',
    items: itemsFor(4),
    backHref: '/level/2',
    backText: 'Level 2',
  },
];

// A parent crumb that is a bare title has no destination, so the block stays and the link does not.
const MOBILE_NO_BACK_CASES:MobileNoBackCase[] = [
  {
    title: 'a single crumb', items: ['Current page'], mobileBlocks: 0,
  },
  {
    title: 'a parent crumb that leads nowhere', items: ['Bare level', 'Current page'], mobileBlocks: 1,
  },
];

describe('Breadcrumb', () => {
  beforeEach(() => {
    tMock.mockReset();
    tMock.mockImplementation((key:string) => echoKey(key));
    stubI18n();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([1, 2, 3, 4])('renders %i items as the op-breadcrumbs list, the current page last', (count) => {
    const items = itemsFor(count);
    const container = renderBreadcrumb({ items });
    const crumbs = crumbsOf(container);
    const navs = Array.from(container.querySelectorAll<HTMLElement>('nav'));

    expect(container.querySelectorAll('div.op-breadcrumbs')).toHaveLength(1);
    expect(container.querySelectorAll('ol.op-breadcrumbs--items')).toHaveLength(1);
    expect(container.querySelectorAll('[data-test-selector="op-breadcrumbs--item"]')).toHaveLength(count);
    expect(crumbs).toHaveLength(count);

    // The desktop and the mobile landmark, and nothing the spot breadcrumbs component had.
    expect(navs).toHaveLength(2);
    expect(navs[0].classList.contains('hidden-for-mobile')).toBe(true);
    expect(navs[1].classList.contains('hidden-for-desktop')).toBe(true);
    expect(container.querySelectorAll('[class*="spot-"]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-test-selector="op-breadcrumb"]')).toHaveLength(0);

    crumbs.forEach((crumb) => {
      expect(crumb.querySelectorAll('span.Truncate > span.Truncate-text')).toHaveLength(1);
      // No crumb is ever a control: a crumb without an href keeps an anchor, not a button.
      expect(crumb.querySelectorAll('button')).toHaveLength(0);
    });

    crumbs.slice(0, -1).forEach((crumb, index) => {
      const anchors = Array.from(crumb.querySelectorAll<HTMLAnchorElement>('span.Truncate-text > a'));

      expect(anchors).toHaveLength(1);
      expect(anchors[0].getAttribute('href')).toBe(`/level/${index}`);
      expect(anchors[0].textContent).toBe(`Level ${index}`);
      expect(anchors[0].classList.contains('op-breadcrumbs--text')).toBe(false);
      expect(anchors[0].querySelectorAll('b')).toHaveLength(0);
    });

    const current = crumbs[count - 1].querySelector<HTMLAnchorElement>('span.Truncate-text > a.op-breadcrumbs--current');

    expect(container.querySelectorAll('.op-breadcrumbs--current')).toHaveLength(1);
    expect(current).not.toBeNull();
    expect(current?.getAttribute('aria-current')).toBe('page');
    expect(current?.getAttribute('href')).toBe('#');
    expect(current?.getAttribute('target')).toBe('_self');
    expect(current?.querySelectorAll('b')).toHaveLength(1);
    expect(current?.querySelector('b')?.textContent).toBe('Current page');
    // These crumbs carry no section; the settings menus are the ones that do.
    expect(container.querySelectorAll('.op-breadcrumbs--section')).toHaveLength(0);
  });

  it('renders a crumb given as a bare string as the op-breadcrumbs--text anchor', () => {
    const crumbs = crumbsOf(renderBreadcrumb({ items: ['Bare level', 'Current page'] }));
    const anchor = crumbs[0].querySelector<HTMLAnchorElement>('span.Truncate-text > a');

    expect(anchor).not.toBeNull();
    expect(anchor?.classList.contains('op-breadcrumbs--text')).toBe(true);
    expect(anchor?.getAttribute('href')).toBe('#');
    expect(anchor?.getAttribute('target')).toBe('_top');
    expect(anchor?.textContent).toBe('Bare level');
  });

  it('renders a last crumb as the current page even when the caller gave it an href', () => {
    const crumbs = crumbsOf(renderBreadcrumb({
      items: [
        { href: '/projects/demo', text: 'Demo project' },
        { href: '/projects/demo/calendars', text: 'Calendars' },
      ],
    }));
    const current = crumbs[1].querySelector<HTMLAnchorElement>('span.Truncate-text > a.op-breadcrumbs--current');

    // The page the user is on is never a link to itself: the caller's href is not used.
    expect(crumbs[1].querySelectorAll('a')).toHaveLength(1);
    expect(current?.getAttribute('href')).toBe('#');
    expect(current?.getAttribute('aria-current')).toBe('page');
    expect(current?.querySelector('b')?.textContent).toBe('Calendars');
  });

  it.each(MOBILE_BACK_CASES)('offers one step back in the mobile landmark for $title', ({ items, backHref, backText }) => {
    const container = renderBreadcrumb({ items });
    const back = container.querySelector<HTMLAnchorElement>('.op-breadcrumbs--mobile a.op-breadcrumbs--back');
    const icon = back?.querySelector('svg');

    expect(container.querySelectorAll('.op-breadcrumbs--mobile')).toHaveLength(1);
    // The step back belongs to the mobile landmark, never to the desktop list.
    expect(container.querySelectorAll('nav.hidden-for-mobile a.op-breadcrumbs--back')).toHaveLength(0);
    expect(back).not.toBeNull();
    expect(back?.getAttribute('href')).toBe(backHref);
    expect(back?.getAttribute('target')).toBe('_top');
    expect(back?.textContent).toBe(backText);
    // The glyph is decorative, so the link's own text is its accessible name.
    expect(back?.querySelectorAll('svg')).toHaveLength(1);
    expect(icon?.classList.contains('octicon')).toBe(true);
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(icon?.getAttribute('focusable')).toBe('false');
  });

  it.each(MOBILE_NO_BACK_CASES)('offers no step back for $title', ({ items, mobileBlocks }) => {
    const container = renderBreadcrumb({ items });

    expect(container.querySelectorAll('.op-breadcrumbs--mobile')).toHaveLength(mobileBlocks);
    expect(container.querySelectorAll('a.op-breadcrumbs--back')).toHaveLength(0);
  });

  it.each(['Settings', 'Work packages'])('puts the section "%s" in front of the current page', (lastItemSection) => {
    const container = renderBreadcrumb({ items: itemsFor(3), lastItemSection });
    const current = container.querySelector('a.op-breadcrumbs--current');
    const section = current?.querySelector<HTMLElement>('.op-breadcrumbs--section');

    expect(container.querySelectorAll('.op-breadcrumbs--section')).toHaveLength(1);
    expect(section?.textContent).toBe(`${lastItemSection}: `);
    expect(current?.querySelector('b')?.textContent).toBe('Current page');
  });

  it.each([null, ''])('omits the section prefix for the value %s', (lastItemSection) => {
    const container = renderBreadcrumb({ items: itemsFor(3), lastItemSection });

    expect(container.querySelectorAll('.op-breadcrumbs--section')).toHaveLength(0);
    expect(container.querySelector('a.op-breadcrumbs--current > b')?.textContent).toBe('Current page');
  });

  it('takes the landmark label from the js.breadcrumb key and asks for no other key', () => {
    const container = renderBreadcrumb({ items: itemsFor(3) });

    expect(requestedKeys()).toEqual([BREADCRUMB_KEY]);
    Array.from(container.querySelectorAll<HTMLElement>('nav')).forEach((nav) => {
      expect(nav.getAttribute('aria-label')).toBe(echoKey(BREADCRUMB_KEY));
    });
  });

  it('renders a hostile crumb label as literal text instead of markup', () => {
    const hostile = '<img src=x onerror=alert(1)> <script>alert(2)</script>';
    const container = renderBreadcrumb({
      items: [
        { href: '/projects/demo', text: 'Demo project' },
        hostile,
        'Current page',
      ],
    });
    const crumbs = crumbsOf(container);

    expect(crumbs[1].textContent).toBe(hostile);
    expect(container.textContent).toContain(hostile);
    expect(container.querySelectorAll('img')).toHaveLength(0);
    expect(container.querySelectorAll('script')).toHaveLength(0);
    // The only bold element is the one the current crumb renders on purpose.
    expect(container.querySelectorAll('b')).toHaveLength(1);
    expect(container.querySelector('a.op-breadcrumbs--current > b')?.textContent).toBe('Current page');
  });

  it('renders nothing when there are no items', () => {
    const container = renderBreadcrumb({ items: [] });

    expect(container.childElementCount).toBe(0);
    // The label is resolved before the empty guard, so the hook order never changes.
    expect(requestedKeys()).toEqual([BREADCRUMB_KEY]);
  });
});
