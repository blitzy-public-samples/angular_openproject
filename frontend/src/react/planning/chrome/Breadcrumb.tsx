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

export interface BreadcrumbItem {
  text:string;
  href?:string;
}

export interface BreadcrumbProps {
  items:BreadcrumbItem[];
}

const CRUMB_CLASS = 'spot-breadcrumbs--crumb';
const LAST_CRUMB_CLASSES = 'spot-breadcrumbs--crumb spot-breadcrumbs--crumb_last';

/**
 * Spot sass marks the first crumb `_root`, and the two nearest the current page `_parent` and
 * `_grandparent`: those are the ones allowed to shrink and, on narrow screens, to disappear first.
 */
function crumbModifiers(index:number, count:number):string[] {
  const modifiers:string[] = [];

  if (index === 0) {
    modifiers.push('spot-breadcrumbs--crumb_root');
  }

  if (index === count - 2) {
    modifiers.push('spot-breadcrumbs--crumb_parent');
  }

  if (index === count - 3) {
    modifiers.push('spot-breadcrumbs--crumb_grandparent');
  }

  return modifiers;
}

function crumbClasses(index:number, count:number):string {
  return [CRUMB_CLASS, ...crumbModifiers(index, count)].join(' ');
}

/** Crumb label, plus the empty dots span the sass shows in its place on narrow screens. */
function crumbLabel(text:string) {
  return (
    <>
      <span className="spot-breadcrumbs--crumb-action-item-text">{text}</span>
      <span className="spot-breadcrumbs--crumb-action-item-dots" />
    </>
  );
}

/**
 * Breadcrumb strip of the React page chrome.
 *
 * Purely presentational: it renders the labels and links the caller resolved and reads
 * no project, user or locale state of its own. The Angular template's collapsed marker,
 * shown in place of the second crumb when there are more than four, is not rendered:
 * the calendar and the team planner both pass exactly three crumbs.
 */
export function Breadcrumb({ items }:BreadcrumbProps) {
  if (items.length === 0) {
    return null;
  }

  const count = items.length;

  return (
    // A nav landmark would need an accessible name, which means a translated label, and
    // this component is given only the crumbs. The container keeps the spot class the
    // Angular component applies to its own host element.
    <div className="spot-breadcrumbs">
      {items.map((item, index) => {
        const key = `${index}:${item.text}`;

        if (index === count - 1) {
          return (
            <div key={key} className={LAST_CRUMB_CLASSES} data-test-selector="op-breadcrumb">
              <span className="spot-breadcrumbs--crumb-action-item-text" aria-current="page">{item.text}</span>
            </div>
          );
        }

        return (
          <div key={key} className={crumbClasses(index, count)} data-test-selector="op-breadcrumb">
            {item.href ? (
              <a className="spot-link spot-breadcrumbs--crumb-action-item" href={item.href} title={item.text}>
                {crumbLabel(item.text)}
              </a>
            ) : (
              <button type="button" className="spot-link spot-breadcrumbs--crumb-action-item" title={item.text}>
                {crumbLabel(item.text)}
              </button>
            )}
            {/* The Angular template renders an octicon here, whose glyph and size come from the
                Angular icon component; what remains is the divider slot the sass positions. */}
            <span className="spot-breadcrumbs--crumb-divider" aria-hidden="true" />
          </div>
        );
      })}
    </div>
  );
}
