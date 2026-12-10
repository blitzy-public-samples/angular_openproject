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

import { fireEvent, render } from '@testing-library/react';
import { createElement } from 'react';
import type { I18n } from 'i18n-js';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { FilterButton } from './FilterButton';
import type { FilterButtonProps } from './FilterButton';

/** The id the filter component and the Rails filter page object select on. */
const BUTTON_ID = 'work-packages-filter-toggle-button';

/**
 * The keys the button asks the global translator for. The spec asserts these
 * instead of the strings behind them, so a locale or translation change cannot
 * make it fail while a renamed or dropped key still does.
 */
const TITLE_KEY = 'js.work_packages.filters.title';
const LABEL_KEY = 'js.button_filter';
/** The prefix the Angular button puts before the label while its filters are closed. */
const ACTIVATE_KEY = 'js.label_activate';
/** The prefix the Angular button puts before the label while its filters are open. */
const DEACTIVATE_KEY = 'js.label_deactivate';
const TEXT_KEY = 'js.toolbar.filter';

/**
 * Echoes the key back instead of translating it: every assertion can then name a
 * key and still tell the translated strings apart.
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

interface MountedFilterButton {
  button:HTMLButtonElement;
  onClick:ReturnType<typeof vi.fn>;
}

function mountFilterButton(props:Partial<FilterButtonProps> = {}):MountedFilterButton {
  const onClick = vi.fn();
  const { container } = render(createElement(FilterButton, {
    count: 0,
    active: false,
    ...props,
    onClick,
  }));
  const button = container.querySelector<HTMLButtonElement>(`button#${BUTTON_ID}`);

  if (button === null) {
    throw new Error(`the filter button was not rendered with the id ${BUTTON_ID}`);
  }

  return { button, onClick };
}

describe('FilterButton', () => {
  beforeEach(() => {
    tMock.mockReset();
    tMock.mockImplementation((key:string) => echoKey(key));
    stubI18n();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders a plain button carrying the id, the toolbar class and the filter test selector', () => {
    const { button } = mountFilterButton();

    expect(button.tagName).toBe('BUTTON');
    expect(button.id).toBe(BUTTON_ID);
    expect(button.classList.contains('button')).toBe(true);
    expect(button.classList.contains('-active')).toBe(false);
    // An explicit type keeps the button from submitting a surrounding form.
    expect(button.getAttribute('type')).toBe('button');
    expect(button.getAttribute('data-test-selector')).toBe('wp-filter-button');
    expect(button.hasAttribute('disabled')).toBe(false);
  });

  it('hides its icon from the accessibility tree', () => {
    const { button } = mountFilterButton();
    const icon = button.querySelector<HTMLElement>('.button--icon');

    expect(icon).not.toBeNull();
    expect(icon?.classList.contains('icon-filter')).toBe(true);
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
  });

  it('renders the triangle-down dropdown glyph after its text, as a 16px square hidden from the accessibility tree', () => {
    const { button } = mountFilterButton();
    const glyph = button.querySelector<SVGSVGElement>('svg.octicon[triangle-down-icon]');
    const text = button.querySelector<HTMLElement>('.button--text');

    expect(glyph).not.toBeNull();
    // The replaced button renders the glyph as its last child, directly after the text, and
    // the glyph carries nothing but the one path the icon component draws.
    expect(button.lastElementChild).toBe(glyph);
    expect(text?.nextElementSibling).toBe(glyph);
    // `size="small"` of the Angular icon component: a 16px square 16-unit viewBox.
    expect(glyph?.getAttribute('viewBox')).toBe('0 0 16 16');
    expect(glyph?.style.width).toBe('16px');
    expect(glyph?.style.height).toBe('16px');
    expect(glyph?.getAttribute('aria-hidden')).toBe('true');
    expect(glyph?.textContent).toBe('');
    expect(glyph?.querySelectorAll('path')).toHaveLength(1);
  });

  it.each([0, 1, 2])('renders the count %i in a badge inside the button text, zero included', (count) => {
    const { button } = mountFilterButton({ count });
    const text = button.querySelector<HTMLElement>('.button--text');
    const badge = text?.querySelector<HTMLElement>('.badge');

    expect(text).not.toBeNull();
    // The badge's presence is what the Rails filter component waits on to know
    // the toolbar finished loading, so it is rendered at a count of zero too.
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toBe(String(count));
    expect(button.querySelectorAll('.badge')).toHaveLength(1);
  });

  it('keeps a count that is not a finite number out of the badge', () => {
    const { button } = mountFilterButton({ count: Number.NaN });

    expect(button.querySelector<HTMLElement>('.badge')?.textContent).toBe('0');
  });

  it.each([
    { active: true, markedActive: true, ariaExpanded: 'true' },
    { active: false, markedActive: false, ariaExpanded: 'false' },
  ])('reports its open state $active through the -active class and aria-expanded', ({ active, markedActive, ariaExpanded }) => {
    const { button } = mountFilterButton({ active });

    expect(button.classList.contains('-active')).toBe(markedActive);
    expect(button.classList.contains('button')).toBe(true);
    expect(button.getAttribute('aria-expanded')).toBe(ariaExpanded);
  });

  it('calls onClick once for every click', () => {
    const { button, onClick } = mountFilterButton();

    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);

    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it('disables the native button and ignores a click while disabled', () => {
    const { button, onClick } = mountFilterButton({ disabled: true });

    expect(button.disabled).toBe(true);
    expect(button.hasAttribute('disabled')).toBe(true);

    fireEvent.click(button);

    expect(onClick).not.toHaveBeenCalled();
  });

  it.each([
    { active: false, prefixKey: ACTIVATE_KEY, otherPrefixKey: DEACTIVATE_KEY },
    { active: true, prefixKey: DEACTIVATE_KEY, otherPrefixKey: ACTIVATE_KEY },
  ])('names itself $prefixKey and the filter label while active is $active, so it says whether pressing it opens or closes the filters', ({ active, prefixKey, otherPrefixKey }) => {
    const { button } = mountFilterButton({ active });

    // One space joins the prefix and the label, as in the Angular button's own
    // `prefix + text.label`, so only the prefix changes with the toggle state.
    expect(button.getAttribute('aria-label')).toBe(`${echoKey(prefixKey)} ${echoKey(LABEL_KEY)}`);

    // Exactly the title, that state's prefix, the label and the visible text, no more.
    expect(requestedKeys()).toEqual(expect.arrayContaining([TITLE_KEY, prefixKey, LABEL_KEY, TEXT_KEY]));
    expect(requestedKeys()).toHaveLength(4);
    expect(requestedKeys()).not.toContain(otherPrefixKey);
  });

  it('takes its title and its text from the global translator', () => {
    const { button } = mountFilterButton();

    expect(button.getAttribute('title')).toBe(echoKey(TITLE_KEY));
    expect(button.querySelector<HTMLElement>('.button--text')?.textContent).toContain(echoKey(TEXT_KEY));
  });
});
