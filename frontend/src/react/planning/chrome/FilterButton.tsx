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

import { useI18n } from '../i18n/useI18n';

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
    </button>
  );
}
