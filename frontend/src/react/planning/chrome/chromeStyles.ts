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
 * The chrome's classes come from the page-wide sass bundle, except the breadcrumb's and the project
 * include's: those rules live in `op-breadcrumbs.component.sass`, in `project-include.component.sass` and
 * in `project-include/list/project-include-list.component.sass`, each of which its Angular component
 * lists as its `styleUrls`, so Angular injects them only when it creates that component, scoped to its
 * own DOM. A React mount never creates it, so the ported markup arrived unstyled -- the `<ol>` kept the
 * user agent's markers and stacked the crumbs vertically, with no separator between them; the
 * include-projects trigger lost the gap between its icon and its text; and the project list lost its
 * minimum height, its share of the dialog and the scrolling of its own root. The host supplies those
 * rules instead, as the compiled declarations of those sheets, exactly as the calendar's and the
 * planner's page layout sheets already do for the rules their Angular components held.
 *
 * Two of the chrome's controls lose the application's focus ring on the way as well: the page-wide
 * `.toolbar *` rule and FullCalendar's own `.fc .fc-button:focus` rule each outrank the generic
 * `:focus-visible` rule that draws it, so the sheet draws it again for the toolbar title and for
 * FullCalendar's navigation and view buttons.
 *
 * The toolbar's title is also the one part of the chrome the page-wide bundle leaves unbounded, so the
 * sheet bounds it: see `toolbarTitleCss` for why an unbounded title moves everything below the toolbar.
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
 * The project-include declarations, scoped to one view's element: the gap between the trigger's icon and
 * its text, the include-sub-projects label's flex alignment, the project list's minimum height, its share
 * of the dialog as a flex child, and the scrollbars of the list that is that dialog's scroller.
 *
 * The scrollbar declarations are the `styled-scroll-bar` mixin
 * (`frontend/src/global_styles/openproject/_mixins.sass:185-208`) written as the declarations it compiles
 * to, in the order it declares them: the Firefox properties on the root, the WebKit pseudo-elements after
 * them, and the thumb, which stays invisible until the list is hovered.
 */
function projectIncludeCss(root:string):string {
  return `${root} .op-project-include--button {
  gap: var(--base-size-8, 0.5rem);
}
${root} .op-project-include--include-all {
  display: flex;
  align-items: center;
  cursor: pointer;
}
${root} .op-project-include--include-all-text {
  /* A true center aligned text does not look center aligned */
  padding-top: 1px;
  margin-left: var(--base-size-8, 0.5rem);
}
${root} .op-project-include--list {
  /* If there is only one item and it is disabled, we'll need to be able to view the tooltip message.
     If we wouldn't have a default height here, the user would need to scroll */
  min-height: 9rem;
}
${root} .op-project-include-list {
  flex-shrink: 1;
  flex-basis: 100%;
}
${root} .op-project-include-list.op-project-include-list--root {
  overflow-y: auto;
  scrollbar-color: transparent transparent;
  scrollbar-width: thin;
}
${root} .op-project-include-list.op-project-include-list--root::-webkit-scrollbar {
  height: 10px;
  width: 10px;
}
${root} .op-project-include-list.op-project-include-list--root::-webkit-scrollbar-track {
  background: transparent;
}
${root} .op-project-include-list.op-project-include-list--root::-webkit-scrollbar-thumb {
  /* The mixin's own value -- $scrollbar-color: #DDDDDD at
     frontend/src/global_styles/openproject/_mixins.sass:185 -- kept as the literal it compiles to: the
     source names no custom property for it. */
  background: #ddd;
  visibility: hidden;
}
${root} .op-project-include-list.op-project-include-list--root:hover {
  scrollbar-color: #ddd transparent;
}
${root} .op-project-include-list.op-project-include-list--root:hover::-webkit-scrollbar-thumb {
  visibility: visible;
}
`;
}

/**
 * The application's focus ring, re-asserted on the chrome controls that lose it.
 *
 * `@mixin focus` (`frontend/src/global_styles/openproject/_mixins.sass:348-350`) is the ring the
 * page-wide `:focus-visible` rule (`frontend/src/global_styles/openproject/_generic.sass:134`) draws on
 * every focusable control, and two stronger rules cancel it on the chrome. `.toolbar * { outline: none }`
 * (`frontend/src/global_styles/layout/_toolbar.sass:273-275`) removes it from the toolbar title, whose
 * replacement is one of this sheet's own; FullCalendar's `.fc .fc-button:focus { outline: 0 }` removes it
 * from the navigation and the view buttons. Both selectors below carry the element, the classes and the
 * state, so they outrank those two rules instead of tying with them.
 *
 * The colour is the mixin's token and never a value of this sheet's own: with no `--focus-outline` set,
 * the declaration falls back to the ring that mixin names.
 */
function focusVisibleCss(root:string):string {
  return `${root} .toolbar .editable-toolbar-title--input:focus-visible,
${root} .fc .fc-button:focus-visible {
  outline: var(--focus-outline, 2px solid #0969da);
  outline-offset: -2px;
}
`;
}

/**
 * The constraint that keeps the toolbar on one row when the title is wider than the space the view's
 * controls leave it.
 *
 * The toolbar is a wrapping flex row (`frontend/src/global_styles/layout/_toolbar.sass:64-67`) whose first
 * child is the title container, growing to fill the row (`:190-193`). A flex item's default `min-width:
 * auto` refuses to let that container be narrower than the title inside it, so a title wider than the
 * space the controls leave overflows the row instead of being compressed, `flex-wrap` carries the
 * controls down to a second row, and everything below the toolbar moves with them -- on the calendar, the
 * grid itself. A first paint is where that shows, because until the view's strings arrive the title is the
 * untranslated literal, far longer than any title the settled page holds, and the grid moves again once
 * they resolve; a genuinely long view name does the same at any moment.
 *
 * The title is meant to ellipsize instead: the field already carries the `ellipsis` class, whose
 * text-shortener (`frontend/src/global_styles/openproject/_generic.sass:83-85`, the mixin at
 * `frontend/src/global_styles/openproject/_mixins.sass:64-71`) only takes effect once something limits the
 * box it is on. Allowing the container to shrink and holding the title to one line inside its own box
 * bounds the overflow to the title's text, where the ellipsis then shows it, and leaves the row to the
 * controls the title shares it with.
 */
function toolbarTitleCss(root:string):string {
  return `${root} .toolbar-title--container {
  min-width: 0;
  max-width: 100%;
}
${root} .toolbar .editable-toolbar-title--input,
${root} .toolbar .editable-toolbar-title--fixed {
  max-width: 100%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
`;
}

/**
 * The rules the shared page chrome needs, once per view that renders the chrome.
 *
 * The colours stay CSS custom properties and the separator stays generated content, as those
 * declarations write them: nothing here is a value of its own, except the scrollbar mixin's own literal,
 * which the source gives as one. A `<style>` element is an inline style, which `style-src` already
 * permits, so the sheet needs no nonce and no policy source.
 */
export const PAGE_CHROME_CSS = [
  breadcrumbCss('op-react-calendar-view'),
  projectIncludeCss('op-react-calendar-view'),
  focusVisibleCss('op-react-calendar-view'),
  toolbarTitleCss('op-react-calendar-view'),
  breadcrumbCss('op-react-team-planner-view'),
  projectIncludeCss('op-react-team-planner-view'),
  focusVisibleCss('op-react-team-planner-view'),
  toolbarTitleCss('op-react-team-planner-view'),
].join('');
