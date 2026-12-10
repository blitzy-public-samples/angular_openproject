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

import type { SVGProps } from 'react';
import { useI18n } from '../i18n/useI18n';

/**
 * The `d` of the triangle-down octicon, which marks the button as opening a dropdown.
 *
 * Inlined rather than imported, for the reason `Breadcrumb.tsx` gives for its arrow: the
 * octicon data is published by the Angular octicons package, which no module of the React
 * tree may reach.
 */
const TRIANGLE_DOWN_ICON_PATH = 'm4.427 7.427 3.396 3.396a.25.25 0 0 0 .354 0l3.396-3.396A.25.25 0 0 0 11.396 7H4.604a.25.25 0 0 0-.177.427';

/**
 * The attributes the replaced button's `<svg triangle-down-icon size="small"/>` renders with.
 *
 * The `octicon` class and the `triangle-down-icon` attribute are both kept because the
 * toolbar's mobile stylesheet hides the glyph by that pair of selectors, and the inline size is
 * the 16px square the Angular icon component draws at `size="small"`. That attribute itself is
 * not emitted: React treats `size` as a numeric attribute and drops a non-numeric value, and the
 * sizing it conveyed is the inline one carried here.
 */
const DROPDOWN_GLYPH_PROPS:SVGProps<SVGSVGElement> & { 'triangle-down-icon':string } = {
  className: 'octicon',
  viewBox: '0 0 16 16',
  fill: 'currentColor',
  'aria-hidden': 'true',
  focusable: 'false',
  'triangle-down-icon': '',
  style: {
    display: 'inline-block',
    height: '16px',
    overflow: 'visible',
    userSelect: 'none',
    verticalAlign: 'text-bottom',
    width: '16px',
  },
};

export interface FilterButtonProps {
  /** How many filters the query holds, shown in the button's badge. */
  count:number;
  /** Whether the filter container is open; marks the button active. */
  active:boolean;
  // A function type rather than a method: the prop is passed unbound, which the
  // repository's `unbound-method` lint rule rejects for method signatures.
  onClick:() => void;
  disabled?:boolean;
}

const BUTTON_CLASSES = 'button';
const ACTIVE_BUTTON_CLASSES = 'button -active';

/**
 * Toolbar toggle that shows and hides the filter container of a planning view.
 *
 * Purely presentational: the applied-filter count and the open state arrive as props,
 * because the query the view holds decides both. The button keeps the id the filter
 * component and the feature specs select on, and it always renders its badge — the
 * badge's presence is what those specs wait for to know the toolbar finished loading,
 * so it is rendered at a count of zero as well.
 */
export function FilterButton({ count, active, onClick, disabled }:FilterButtonProps) {
  const { t } = useI18n();

  // A caller that has not read the query yet can only supply a non-finite count;
  // 0 keeps that out of the badge instead of rendering `NaN` or `undefined` as text.
  const badgeCount = Number.isFinite(count) ? count : 0;

  // The Angular filter button this one replaces prefixes its label with the
  // activation or deactivation verb, so the accessible name tells the user whether
  // pressing the button opens or closes the filter container. The bare label drops
  // that half of the announcement, so the prefix stays part of the name.
  const ariaLabel = active
    ? `${t('js.label_deactivate')} ${t('js.button_filter')}`
    : `${t('js.label_activate')} ${t('js.button_filter')}`;

  return (
    <button
      type="button"
      id="work-packages-filter-toggle-button"
      className={active ? ACTIVE_BUTTON_CLASSES : BUTTON_CLASSES}
      title={t('js.work_packages.filters.title')}
      aria-label={ariaLabel}
      aria-expanded={active}
      disabled={disabled}
      onClick={onClick}
      data-test-selector="wp-filter-button"
    >
      {/* The Angular template renders its icon component here; the icon class is all the
          sass positions, and the span is decorative beside the visible button text. */}
      <span className="button--icon icon-filter" aria-hidden="true" />
      <span className="button--text">
        {t('js.toolbar.filter')}
        <span className="badge">{badgeCount}</span>
      </span>
      {/* The third child the replaced button renders: the dropdown affordance the button sass
          aligns beside the text and the mobile stylesheet hides. */}
      <svg {...DROPDOWN_GLYPH_PROPS}>
        <path d={TRIANGLE_DOWN_ICON_PATH} />
      </svg>
    </button>
  );
}
