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
import { NoResults } from './NoResults';

const HOSTILE_MESSAGE = '<img src=x onerror="window.__pwned = true">';

describe('NoResults', () => {
  const tMock = vi.fn((key:string, _options?:unknown) => `t:${key}`);

  beforeEach(() => {
    tMock.mockClear();
    vi.stubGlobal('I18n', { t: tMock, locale: 'en' });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('takes the default heading from the i18n key', () => {
    const { container } = render(createElement(NoResults));
    const heading = container.querySelector('.blankslate-heading');

    expect(heading).not.toBeNull();
    expect(heading?.textContent).toBe('t:js.label_no_data');
    // The key, not a translated sentence: the suite never asserts a translation.
    expect(tMock).toHaveBeenCalledWith('js.label_no_data', {});
  });

  it('renders a supplied title in place of the translated default', () => {
    const { container } = render(createElement(NoResults, { title: 'Nothing planned' }));
    const heading = container.querySelector('.blankslate-heading');

    expect(heading?.textContent).toBe('Nothing planned');
    expect(heading?.classList.contains('blankslate-heading')).toBe(true);
  });

  it('renders a supplied message as a paragraph inside the blankslate', () => {
    const { container } = render(createElement(NoResults, {
      message: 'There are no work packages in this range',
    }));
    const paragraph = container.querySelector('.blankslate p');

    expect(paragraph).not.toBeNull();
    expect(paragraph?.textContent).toBe('There are no work packages in this range');
    expect(paragraph?.parentElement?.classList.contains('blankslate')).toBe(true);
  });

  it('renders no description paragraph when no message is supplied', () => {
    const { container } = render(createElement(NoResults, { title: 'Nothing planned' }));

    expect(container.querySelector('.blankslate p')).toBeNull();
  });

  it('keeps the Primer blankslate structure in the icon, heading, description order', () => {
    const { container, rerender } = render(createElement(NoResults, { message: 'Nothing here' }));
    const blankslate = container.querySelector('.blankslate-container > .blankslate');
    const childTagNames = () => Array.from(blankslate?.children ?? []).map((child) => child.tagName.toLowerCase());

    expect(blankslate).not.toBeNull();
    expect(childTagNames()).toEqual(['svg', 'h3', 'p']);

    const icon = blankslate?.children[0];
    expect(icon?.classList.contains('octicon')).toBe(true);
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(blankslate?.children[1].classList.contains('blankslate-heading')).toBe(true);

    rerender(createElement(NoResults, { message: '' }));

    expect(childTagNames()).toEqual(['svg', 'h3']);
  });

  it('draws the 24px graph glyph in a 32px box, as the Angular blankslate does', () => {
    const { container } = render(createElement(NoResults));
    const icon = container.querySelector('.blankslate svg');
    const paths = Array.from(icon?.children ?? []);

    // The Angular blankslate leaves the octicon at its `medium` size, which
    // resolves to 32 and takes the tallest glyph fitting it: the 24px variant,
    // drawn in a 0 0 24 24 box. Pinning the box alone would not prove that, so
    // the artwork is pinned too - the 24px glyph opens with this subpath and
    // the 16px one with `M1.5 1.75`.
    expect(icon?.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(icon?.getAttribute('width')).toBe('32');
    expect(icon?.getAttribute('height')).toBe('32');
    expect(paths).toHaveLength(2);
    expect(paths[0].getAttribute('d')?.startsWith('M2.5 2.75')).toBe(true);
  });

  it('renders no chart surface and no action control', () => {
    const { container } = render(createElement(NoResults, { message: 'Nothing here' }));

    // The whole point of the state: it stands in place of the canvas.
    expect(container.querySelector('canvas')).toBeNull();
    expect(container.querySelector('button')).toBeNull();
    expect(container.querySelector('a')).toBeNull();
  });

  it('renders a hostile message as literal text without creating an element', () => {
    const { container } = render(createElement(NoResults, { message: HOSTILE_MESSAGE }));

    expect(container.querySelector('.blankslate p')?.textContent).toBe(HOSTILE_MESSAGE);
    expect(container.querySelector('img')).toBeNull();
    // Read by name rather than by member access, so the assertion still names the
    // global the injected handler would have set.
    expect(Reflect.get(window, '__pwned')).toBeUndefined();
  });

  it('mounts with no props at all', () => {
    const mountWithoutProps = () => render(createElement(NoResults));

    expect(mountWithoutProps).not.toThrow();

    const { container } = mountWithoutProps();
    expect(container.querySelector('.blankslate-heading')?.textContent).toBe('t:js.label_no_data');
  });
});
