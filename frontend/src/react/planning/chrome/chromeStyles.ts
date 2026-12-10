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

/**
 * The declarations the shared page chrome needs, for the element hosts to install.
 *
 * The chrome's classes come from the page-wide sass bundle, except the breadcrumb's: those rules live in
 * `op-breadcrumbs.component.sass`, which the Angular component lists as its `styleUrls` and Angular
 * therefore injects only when it creates that component, scoped to its own DOM. A React mount never
 * creates it, so the ported markup arrived unstyled -- the `<ol>` kept the user agent's markers and
 * stacked the crumbs vertically, with no separator between them. The host supplies those rules instead,
 * as the compiled declarations of that sheet, exactly as the calendar's and the planner's page layout
 * sheets already do for the rules their Angular components held.
 *
 * Every rule is scoped to one view's own element -- `op-react-calendar-view` and
 * `op-react-team-planner-view` -- so the Angular `opce-calendar-view` and `opce-team-planner-view`
 * components, still registered so either page can be moved back by one tag edit, are unreachable from
 * this sheet and keep the styling of their own scoped sheets. The chrome is shared, so one sheet serves
 * both views rather than each carrying a copy: it is installed by id, once per document, by whichever
 * host connects first.
 *
 * The sheet lives here rather than under `frontend/src/global_styles/` because the plan enumerates
 * `frontend/src/react/planning/**` and the element hosts for this work, and rules only a React mount
 * needs belong with that mount rather than in the page-wide stylesheet bundle.
 */

/**
 * The document id of the `<style>` element the hosts install, so the second view to connect finds the
 * sheet already in the page instead of adding another.
 */
export const PAGE_CHROME_STYLE_ID = 'op-react-planning-chrome';

/** The sass `$breakpoint-sm` the breadcrumb's mobile block is written against. */
const BREAKPOINT_SM = '543px';

/**
 * The breadcrumb declarations of `op-breadcrumbs.component.sass`, scoped to one view's element: the
 * item list laid out inline, the separator the `:after` rule draws after every crumb but the last, and
 * the mobile variant that offers one step back.
 */
function breadcrumbCss(root:string):string {
  return `${root} .op-breadcrumbs {
  line-height: var(--control-small-size);
}
${root} .op-breadcrumbs .Truncate > .Truncate-text {
  max-width: 200px;
}
${root} .op-breadcrumbs .op-breadcrumbs--items {
  margin-left: 0;
}
${root} .op-breadcrumbs .op-breadcrumbs--item {
  display: inline-block;
  list-style: none;
  margin-left: 0;
}
${root} .op-breadcrumbs .op-breadcrumbs--item:after {
  border-right: 0.1em solid var(--borderColor-neutral-emphasis);
  content: "";
  display: inline-block;
  height: 0.8em;
  margin: 0 0.5em;
  transform: rotate(15deg) translateY(0.0625em);
}
${root} .op-breadcrumbs .op-breadcrumbs--item:last-child:after {
  content: none;
}
${root} .op-breadcrumbs .op-breadcrumbs--section {
  font-weight: normal;
}
${root} .op-breadcrumbs .op-breadcrumbs--current,
${root} .op-breadcrumbs .op-breadcrumbs--text {
  text-decoration: none;
  color: inherit;
}
@media (max-width: ${BREAKPOINT_SM}) {
  ${root} .op-breadcrumbs .op-breadcrumbs--mobile {
    display: flex;
    align-items: center;
  }
  ${root} .op-breadcrumbs .op-breadcrumbs--back {
    display: flex;
    align-items: center;
    text-decoration: none;
    color: var(--fgColor-muted);
    gap: 0.5rem;
  }
}
`;
}

/**
 * The rules the page chrome's breadcrumb needs, once per view that renders the chrome.
 *
 * The colours stay CSS custom properties and the separator stays generated content, as those
 * declarations write them: nothing here is a value of its own. A `<style>` element is an inline style,
 * which `style-src` already permits, so the sheet needs no nonce and no policy source.
 */
export const PAGE_CHROME_CSS = [
  breadcrumbCss('op-react-calendar-view'),
  breadcrumbCss('op-react-team-planner-view'),
].join('');
