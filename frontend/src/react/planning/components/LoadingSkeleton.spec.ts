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
import { LoadingSkeleton } from './LoadingSkeleton';

describe('LoadingSkeleton', () => {
  it('renders the requested number of skeleton boxes under the caller root class', () => {
    const { container } = render(createElement(LoadingSkeleton, {
      loading: true,
      rows: 3,
      className: 'op-team-planner--wp-loading-skeleton',
    }));

    const boxes = Array.from(container.querySelectorAll<HTMLElement>('.SkeletonBox'));

    expect(boxes).toHaveLength(3);
    expect(boxes.map((box) => box.parentElement?.classList.contains('mb-3') ?? false)).toEqual([true, true, true]);
    expect(container.firstElementChild?.className).toBe('op-team-planner--wp-loading-skeleton');
  });

  it('falls back to the default root class', () => {
    const { container } = render(createElement(LoadingSkeleton, { loading: true }));

    expect(container.firstElementChild?.className).toBe('op-planning-loading-skeleton');
  });

  it('falls back to the default number of rows', () => {
    const { container } = render(createElement(LoadingSkeleton, { loading: true }));

    expect(container.querySelectorAll<HTMLElement>('.SkeletonBox')).toHaveLength(2);
  });

  it('applies the exact placeholder style of each variant', () => {
    const { container, rerender } = render(createElement(LoadingSkeleton, {
      loading: true,
      rows: 1,
      variant: 'title',
    }));
    const box = () => container.querySelector<HTMLElement>('.SkeletonBox');

    expect(box()?.style.width).toBe('25%');
    expect(box()?.style.height).toBe('40px');

    rerender(createElement(LoadingSkeleton, { loading: true, rows: 1, variant: 'content' }));

    expect(box()?.style.width).toBe('100%');
    expect(box()?.style.height).toBe('150px');

    rerender(createElement(LoadingSkeleton, { loading: true, rows: 1, variant: 'line' }));

    expect(box()?.style.width).toBe('100%');
    expect(box()?.style.height).toBe('16px');
  });

  it('renders nothing when not loading', () => {
    const { container } = render(createElement(LoadingSkeleton, {
      loading: false,
      className: 'op-team-planner--wp-loading-skeleton',
    }));

    expect(container.querySelector('.op-team-planner--wp-loading-skeleton')).toBeNull();
    expect(container.querySelectorAll<HTMLElement>('.SkeletonBox')).toHaveLength(0);
    // A hidden or empty wrapper would keep the specs waiting for the hook to disappear.
    expect(container.childElementCount).toBe(0);
  });

  it('takes the skeleton out of the DOM once loading turns false', () => {
    const { container, rerender } = render(createElement(LoadingSkeleton, {
      loading: true,
      className: 'op-team-planner--wp-loading-skeleton',
    }));

    expect(container.querySelector('.op-team-planner--wp-loading-skeleton')).not.toBeNull();

    rerender(createElement(LoadingSkeleton, {
      loading: false,
      className: 'op-team-planner--wp-loading-skeleton',
    }));

    expect(container.querySelector('.op-team-planner--wp-loading-skeleton')).toBeNull();
    expect(container.childElementCount).toBe(0);
  });

  it('renders no text content', () => {
    const { container } = render(createElement(LoadingSkeleton, { loading: true, rows: 3 }));

    expect(container.textContent).toBe('');
  });

  it('marks the root busy and keeps the decorative placeholders out of the accessibility tree', () => {
    const { container } = render(createElement(LoadingSkeleton, { loading: true, rows: 3 }));

    const root = container.firstElementChild;
    const boxes = Array.from(container.querySelectorAll<HTMLElement>('.SkeletonBox'));

    expect(root).not.toBeNull();
    expect(root?.getAttribute('aria-busy')).toBe('true');
    expect(root?.hasAttribute('aria-hidden')).toBe(false);
    expect(boxes).toHaveLength(3);
    expect(boxes.map((box) => box.getAttribute('aria-hidden'))).toEqual(['true', 'true', 'true']);
    expect(container.textContent).toBe('');
  });
});
