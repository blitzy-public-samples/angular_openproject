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

/*
 * The declarations the shared page chrome needs, for the element hosts to install.
 *
 * The chrome's classes come from the page-wide sass bundle, except the breadcrumb's and the project include's:
 * those rules live in `op-breadcrumbs.component.sass`, `project-include.component.sass` and
 * `project-include/list/project-include-list.component.sass`, which each Angular component lists as its
 * `styleUrls`, so Angular injects them only when it creates that component, scoped to its own DOM. A React mount
 * never creates those components, so their scoped rules reach no mount and must be supplied here, as the
 * calendar's and the planner's page layout sheets already do.
 *
 * Two controls lose the application's focus ring on the way: the page-wide `.toolbar *` rule and FullCalendar's own
 * `.fc .fc-button:focus` rule each outrank the generic `:focus-visible` rule that draws it, so the sheet draws it
 * again. The toolbar's title is the one part of the chrome the page-wide bundle leaves unbounded, so the sheet
 * bounds it.
 *
 * Every rule is scoped to one view's own element, so the Angular `opce-calendar-view` and
 * `opce-team-planner-view` components, still registered so either page can be moved back by one tag edit, keep the
 * styling of their own scoped sheets. One sheet serves both views: it is installed by id, once per document, by
 * whichever host connects first.
 *
 * The sheet lives here rather than under `frontend/src/global_styles/`: rules only a React mount needs belong with
 * that mount rather than in the page-wide stylesheet bundle.
 */

/** The id of the `<style>` element the hosts install, so the second view finds the sheet in place. */
export const PAGE_CHROME_STYLE_ID = 'op-react-planning-chrome';

/** The sass `$breakpoint-sm` the breadcrumb's mobile block is written against. */
const BREAKPOINT_SM = '543px';

/**
 * The breadcrumb declarations, scoped to one view's element: the item list inline, the separator the `:after` rule
 * draws after every crumb but the last, and the mobile variant that offers one step back.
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
 * The project-include declarations, scoped to one view's element. The scrollbar declarations are the
 * `styled-scroll-bar` mixin written as the declarations it compiles to: the Firefox properties on the root, the
 * WebKit pseudo-elements after them, and the thumb, which stays invisible until the list is hovered.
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
  /* The mixin's own value -- $scrollbar-color: #DDDDDD -- kept as the literal it compiles to: the source
     names no custom property for it. */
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
 * The application's focus ring, re-asserted on the chrome controls that lose it. `@mixin focus` is the ring the
 * page-wide `:focus-visible` rule draws on every focusable control, and two stronger rules cancel it: `.toolbar *
 * { outline: none }` on the toolbar title and FullCalendar's `.fc .fc-button:focus { outline: 0 }` on the
 * navigation and view buttons. Both selectors below carry the element, the classes and the state, so they outrank
 * those rules instead of tying with them. The colour is the mixin's token, never a value of this sheet's own.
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
 * The constraint that keeps the toolbar on one row when the title is wider than the space the view's controls leave.
 *
 * The toolbar is a wrapping flex row whose title container grows to fill it. A flex item's default `min-width: auto`
 * refuses to let that container be narrower than the title inside it, so a wide title overflows the row,
 * `flex-wrap` carries the controls to a second row, and everything below the toolbar moves with them -- on the
 * calendar, the grid itself. Until the view's strings arrive the title is the untranslated literal, far longer than
 * any settled title, so a first paint shows it. The title is meant to ellipsize instead, and the field's
 * text-shortener only takes effect once something limits its box: shrinking the container and holding the title to
 * one line bounds the overflow to the text the ellipsis then shows.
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
 * The rules the shared page chrome needs, once per view that renders the chrome. The colours stay CSS custom
 * properties and the separator stays generated content; nothing here is a value of its own except the scrollbar
 * mixin's literal. A `<style>` element is an inline style, which `style-src` already permits, so the sheet needs no
 * nonce and no policy source.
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
