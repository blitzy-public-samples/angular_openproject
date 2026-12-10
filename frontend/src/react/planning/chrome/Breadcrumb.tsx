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

export type BreadcrumbItem =
  | { href:string; text:string }
  | string;

export interface BreadcrumbProps {
  items:BreadcrumbItem[];

  /**
   * Names the section the current page belongs to, such as a settings menu's, and is shown
   * in front of that page's title.
   */
  lastItemSection?:string | null;
}

// Inlined rather than imported: the octicon data is published by the Angular octicons
// package, which no module of the React tree may reach. This is the `d` of the arrow-left
// icon's 16px glyph, drawn below at 16px square.
const ARROW_LEFT_ICON_PATH = 'M7.78 12.53a.75.75 0 0 1-1.06 0L2.47 8.28a.75.75 0 0 1 0-1.06l4.25-4.25a.75.75 0 0 1 1.042.018.75.75 0 0 1 .018 1.042L4.81 7h7.44a.75.75 0 0 1 0 1.5H4.81l2.97 2.97a.75.75 0 0 1 0 1.06';

/** A crumb is a link only when it carries both an href and a text; a bare string is its own text. */
function isLink(item:BreadcrumbItem):item is { href:string; text:string } {
  return typeof item === 'object' && item !== null && 'href' in item && 'text' in item;
}

/** A crumb's label: a link's text, the string itself, or nothing for an object carrying neither. */
function getText(item:BreadcrumbItem):string {
  if (isLink(item)) {
    return item.text;
  }

  if (typeof item === 'string') {
    return item;
  }

  return '';
}

/** Where a crumb leads, or null when it carries no destination of its own. */
function getHref(item:BreadcrumbItem):string | null {
  return isLink(item) ? item.href : null;
}

/** One identity per crumb, so a re-render keeps the existing nodes, as Angular's track does. */
function keyOf(item:BreadcrumbItem, index:number):string {
  return isLink(item) ? `link:${item.href}:${index}` : `text:${getText(item)}:${index}`;
}

/** A crumb leading on to the current page. A bare one points at the page itself. */
function crumbLink(item:BreadcrumbItem) {
  if (isLink(item)) {
    return <a href={item.href} target="_top">{item.text}</a>;
  }

  return <a className="op-breadcrumbs--text" href="#" target="_top">{getText(item)}</a>;
}

/**
 * The page the user is on: marked with `aria-current` and never a link to itself. Its
 * `href="#"` is the placeholder the Angular template emits, kept so the markup and the
 * sass that styles `op-breadcrumbs--current` stay the same.
 */
function currentCrumb(item:BreadcrumbItem, lastItemSection:string | null | undefined) {
  return (
    <a className="op-breadcrumbs--current" href="#" aria-current="page" target="_self">
      {lastItemSection ? <span className="op-breadcrumbs--section">{`${lastItemSection}: `}</span> : null}
      <b>{getText(item)}</b>
    </a>
  );
}

/**
 * Breadcrumb strip of the React page chrome, reproducing the `op-breadcrumbs` component the
 * calendar and the team planner render today.
 *
 * Purely presentational: it renders the crumbs the caller resolved and reads no project,
 * user or locale state beyond the landmark's translated label. The last crumb names the page
 * the user is on rather than linking anywhere, and no crumb carries an action of its own, so
 * no crumb is rendered as a button.
 *
 * The markup is only half of the reproduction: `op-breadcrumbs.component.sass` reaches the page as Angular
 * *component* styles, scoped to that component's own DOM, so it does not cover this markup. The rules it
 * holds are therefore declared in `chromeStyles.ts` and installed by the element hosts of both views, which
 * is what gives these classes their inline layout and their separators under a React mount.
 */
export function Breadcrumb({ items, lastItemSection }:BreadcrumbProps) {
  // Called before the empty guard, so the hook order stays the same on every render.
  const { t } = useI18n();
  const label = t('js.breadcrumb');

  if (items.length === 0) {
    return null;
  }

  // The mobile variant offers one step back to the parent, which a single crumb has not.
  const backItem = items.length > 1 ? items[items.length - 2] : null;
  const backHref = backItem === null ? null : getHref(backItem);

  return (
    <div className="op-breadcrumbs">
      <nav className="hidden-for-mobile" aria-label={label}>
        <ol className="op-breadcrumbs--items">
          {items.map((item, index) => (
            <li
              key={keyOf(item, index)}
              className="op-breadcrumbs--item"
              data-test-selector="op-breadcrumbs--item"
            >
              <span className="Truncate">
                <span className="Truncate-text">
                  {index === items.length - 1 ? currentCrumb(item, lastItemSection) : crumbLink(item)}
                </span>
              </span>
            </li>
          ))}
        </ol>
      </nav>

      <nav className="hidden-for-desktop" aria-label={label}>
        {backItem === null ? null : (
          <div className="op-breadcrumbs--mobile">
            {backHref === null ? null : (
              <a className="op-breadcrumbs--back" href={backHref} target="_top">
                <svg
                  className="octicon octicon-arrow-left"
                  viewBox="0 0 16 16"
                  width="16"
                  height="16"
                  fill="currentColor"
                  aria-hidden="true"
                  focusable="false"
                >
                  <path d={ARROW_LEFT_ICON_PATH} />
                </svg>
                {getText(backItem)}
              </a>
            )}
          </div>
        )}
      </nav>
    </div>
  );
}
