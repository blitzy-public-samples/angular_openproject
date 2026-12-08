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
import {
  describe, expect, it,
} from 'vitest';
import { Breadcrumb, type BreadcrumbItem } from './Breadcrumb';

// The calendar and the team planner both pass exactly three crumbs: the project,
// the collection and the current view.
const THREE_ITEMS:BreadcrumbItem[] = [
  { text: 'Demo project', href: '/projects/demo' },
  { text: 'Calendars', href: '/projects/demo/calendars' },
  { text: 'Team calendar' },
];

function renderBreadcrumb(items:BreadcrumbItem[]):HTMLElement {
  return render(createElement(Breadcrumb, { items })).container;
}

function crumbsOf(container:HTMLElement):HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('.spot-breadcrumbs--crumb'));
}

describe('Breadcrumb', () => {
  it('renders one crumb per item inside a single spot-breadcrumbs container', () => {
    const container = renderBreadcrumb(THREE_ITEMS);

    expect(container.querySelectorAll('.spot-breadcrumbs')).toHaveLength(1);
    expect(crumbsOf(container)).toHaveLength(THREE_ITEMS.length);
    expect(container.querySelectorAll('[data-test-selector="op-breadcrumb"]')).toHaveLength(THREE_ITEMS.length);
  });

  it('marks the first crumb root, the one before the last parent and the last one as the current page', () => {
    const crumbs = crumbsOf(renderBreadcrumb(THREE_ITEMS));

    expect(crumbs[0].classList.contains('spot-breadcrumbs--crumb_root')).toBe(true);
    expect(crumbs[0].classList.contains('spot-breadcrumbs--crumb_grandparent')).toBe(true);
    expect(crumbs[1].classList.contains('spot-breadcrumbs--crumb_parent')).toBe(true);
    expect(crumbs[2].classList.contains('spot-breadcrumbs--crumb_last')).toBe(true);

    expect(crumbs[2].classList.contains('spot-breadcrumbs--crumb_root')).toBe(false);
    expect(crumbs[2].classList.contains('spot-breadcrumbs--crumb_parent')).toBe(false);
    expect(crumbs[2].querySelectorAll('a, button')).toHaveLength(0);
  });

  it('renders the last crumb as plain text marked as the current page', () => {
    const crumbs = crumbsOf(renderBreadcrumb(THREE_ITEMS));
    const labels = Array.from(crumbs[2].querySelectorAll<HTMLElement>('.spot-breadcrumbs--crumb-action-item-text'));

    expect(labels).toHaveLength(1);
    expect(labels[0].textContent).toBe('Team calendar');
    expect(labels[0].getAttribute('aria-current')).toBe('page');
  });

  it('wraps a crumb carrying an href in an anchor pointing at it', () => {
    const crumbs = crumbsOf(renderBreadcrumb(THREE_ITEMS));
    const links = Array.from(crumbs[0].querySelectorAll<HTMLAnchorElement>('a'));

    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe('/projects/demo');
    expect(crumbs[0].querySelectorAll('button')).toHaveLength(0);
  });

  it('renders a crumb without an href as a plain button instead of an anchor', () => {
    const crumbs = crumbsOf(renderBreadcrumb([
      { text: 'Demo project' },
      { text: 'Calendars', href: '/projects/demo/calendars' },
      { text: 'Team calendar' },
    ]));
    const buttons = Array.from(crumbs[0].querySelectorAll<HTMLButtonElement>('button'));

    expect(buttons).toHaveLength(1);
    expect(buttons[0].getAttribute('type')).toBe('button');
    expect(crumbs[0].querySelectorAll('a')).toHaveLength(0);
    // The crumb that does carry an href keeps its anchor.
    expect(crumbs[1].querySelectorAll('a')).toHaveLength(1);
    expect(crumbs[1].querySelectorAll('button')).toHaveLength(0);
  });

  it('gives every navigable crumb its full text as title and label', () => {
    const crumbs = crumbsOf(renderBreadcrumb(THREE_ITEMS));

    THREE_ITEMS.slice(0, -1).forEach((item, index) => {
      const navigable = crumbs[index].querySelector<HTMLElement>('a, button');
      const label = navigable?.querySelector('.spot-breadcrumbs--crumb-action-item-text');

      expect(navigable?.getAttribute('title')).toBe(item.text);
      expect(label?.textContent).toBe(item.text);
    });
  });

  it('renders nothing when there are no items', () => {
    const container = renderBreadcrumb([]);

    expect(container.childElementCount).toBe(0);
  });

  it('puts one divider between crumbs and none after the last', () => {
    const container = renderBreadcrumb(THREE_ITEMS);
    const dividers = Array.from(container.querySelectorAll<HTMLElement>('.spot-breadcrumbs--crumb-divider'));
    const crumbs = crumbsOf(container);

    expect(dividers).toHaveLength(THREE_ITEMS.length - 1);
    dividers.forEach((divider) => {
      expect(divider.getAttribute('aria-hidden')).toBe('true');
    });
    expect(crumbs[crumbs.length - 1].querySelectorAll('.spot-breadcrumbs--crumb-divider')).toHaveLength(0);
  });

  it('renders a hostile label as literal text instead of markup', () => {
    const hostile = '<img src=x onerror=alert(1)> <b>bold</b>';
    const container = renderBreadcrumb([
      { text: 'Demo project', href: '/projects/demo' },
      { text: hostile },
    ]);
    const last = crumbsOf(container)[1];

    expect(last.textContent).toBe(hostile);
    expect(container.querySelectorAll('img')).toHaveLength(0);
    expect(container.querySelectorAll('b')).toHaveLength(0);
    expect(container.textContent).toContain(hostile);
  });
});
