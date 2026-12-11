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
 * The declarations the replaced Angular sheets made for the Team Planner page, for the host to install.
 *
 * The page layout came from `team-planner.component.sass`, the work package card it draws from the
 * `wp-single-card` component sheet that one carries, and the status pill on that card from the
 * `wp-status-button` sheet the card renders. All three are a component's scoped `styleUrls`, so
 * Angular injects them when it creates that component, and a React mount never creates it: without
 * these rules `.op-team-planner` is a plain block, the timeline is as tall as its content, and the
 * footer that carries the assignee control -- with the drop zone beside it -- falls below the fold.
 * The host supplies them instead, as the exact compiled declarations of those sheets.
 *
 * Every rule is scoped to the `op-react-team-planner-view` element, so the Angular
 * `opce-team-planner-view` component -- still registered, so the page can be moved back by one tag
 * edit -- is unreachable from this sheet and keeps its own.
 *
 * The sheet lives here rather than under `frontend/src/global_styles/` because the plan enumerates
 * `frontend/src/react/planning/**` and the element hosts for this work, and rules only a React mount
 * needs belong with that mount rather than in the page-wide stylesheet bundle.
 */

/**
 * The document id of the `<style>` element the host installs, so a second element of the same tag finds
 * the sheet already in the page instead of adding another.
 */
export const TEAM_PLANNER_LAYOUT_STYLE_ID = 'op-react-team-planner-view-layout';

/**
 * The compiled declarations, byte for byte as those sheets compile them.
 *
 * The add-existing pane's own sheet (`add-existing-pane.component.sass`) is a component `styleUrl` as
 * well, so the box a search in flight shows, the source card of a drag and the results list's styled
 * scroll bar are carried here too. `@include styled-scroll-bar` is expanded into the declarations it
 * compiles to, with its own `$scrollbar-size` (10px) and `$scrollbar-color` (#DDDDDD).
 *
 * The card's status pill is the fourth of those sheets (`wp-status-button.component.sass`): its two
 * `@include text-shortener` expansions are written out as they compile, the one without
 * `white-space: nowrap` that the button carries and the one with it that the label carries, and its
 * colour pair stays the design tokens it was written with rather than resolving to literal values.
 *
 * Three rules are the port's own rather than the Angular sheets': the lane's height floor, the same
 * floor on the assignee cell beside it, and the height of the box a lane shows before its principal is
 * known. FullCalendar sizes each row from the tallest cell it measures, and it measures the two
 * `.fc-scrollgrid-sync-inner` nodes — the label cushion on the left and the lane's events area on the
 * right — so a floor declared on the lane's frame alone never reaches the row: the lane grows to it
 * while the row stays at the label's height, and the label is left in a cell shorter than the lane it
 * names. The two floors are therefore one number, and the placeholder is as tall as the settled header
 * (36px, which is what `.tp-assignee` takes at every breakpoint) so a lane's cell holds that height
 * before the assignees are read.
 */
export const TEAM_PLANNER_LAYOUT_CSS = `op-react-team-planner-view {
  display: block;
  height: 100%;
}
op-react-team-planner-view > div {
  height: 100%;
}
op-react-team-planner-view .work-packages-partitioned-query-space--container {
  position: relative;
  height: 100%;
  overflow: hidden;
  display: grid;
  grid-template-columns: 1fr;
  grid-template-rows: auto auto auto minmax(200px, 1fr);
  margin-left: -10px;
  padding-left: 10px;
  width: calc(100% + 10px);
}
op-react-team-planner-view .work-packages-partitioned-page--content-container {
  display: flex;
  overflow: auto;
  scrollbar-color: transparent transparent;
  scrollbar-width: thin;
}
op-react-team-planner-view .work-packages-partitioned-page--content-container::-webkit-scrollbar {
  height: 10px;
  width: 10px;
}
op-react-team-planner-view .work-packages-partitioned-page--content-container::-webkit-scrollbar-track {
  background: transparent;
}
op-react-team-planner-view .work-packages-partitioned-page--content-container::-webkit-scrollbar-thumb {
  background: #DDDDDD;
  visibility: hidden;
}
op-react-team-planner-view .work-packages-partitioned-page--content-container:hover {
  scrollbar-color: #DDDDDD transparent;
}
op-react-team-planner-view .work-packages-partitioned-page--content-container:hover::-webkit-scrollbar-thumb {
  visibility: visible;
}
op-react-team-planner-view .work-packages-partitioned-page--content-left {
  position: relative;
  flex: 1;
}
op-react-team-planner-view .toolbar-item {
  position: relative;
}
op-react-team-planner-view #settingsDropdown {
  top: 100%;
  right: 0;
  left: auto;
}
op-react-team-planner-view .op-team-planner {
  position: relative;
  display: grid;
  grid-template-columns: auto 1fr;
  grid-template-rows: 55px 1fr;
  height: 100%;
  overflow: hidden;
}
op-react-team-planner-view .op-team-planner--add-existing-toggle {
  grid-row: 1;
  grid-column: 1;
  justify-self: start;
  align-self: start;
}
op-react-team-planner-view .op-team-planner--view-select-dropdown {
  grid-row: 1;
  grid-column: 2;
  justify-self: end;
  align-self: start;
}
op-react-team-planner-view .op-team-planner--view-select-dropdown + .dropdown {
  top: 3.5rem;
  right: 0;
  left: auto;
  z-index: 20;
  visibility: visible;
}
op-react-team-planner-view.op-react-component .op-team-planner--add-existing-pane {
  grid-row: 2;
  grid-column: 1;
  width: 264px;
  min-width: 264px;
  overflow: auto;
  margin-right: 10px;
  z-index: 2;
}
op-react-team-planner-view .op-team-planner--calendar-pane {
  grid-row: 2;
  grid-column: 2;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-height: 0;
}
op-react-team-planner-view .op-team-planner--calendar {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
}
op-react-team-planner-view .fc-timeline-lane-frame {
  min-height: 88px;
}
op-react-team-planner-view .fc-datagrid-body .fc-datagrid-cell-cushion {
  min-height: 88px;
}
op-react-team-planner-view .op-team-planner--assignee-loading-skeleton {
  height: 36px;
  overflow: hidden;
}
op-react-team-planner-view .op-team-planner--footer {
  display: flex;
  margin-top: 1rem;
}
op-react-team-planner-view .op-team-planner--add-assignee {
  border-right: 1px solid transparent;
}
op-react-team-planner-view .op-team-planner--remove-dropzone {
  flex: 1;
  border: 1px dashed var(--display-blue-bgColor-emphasis);
  box-sizing: border-box;
  height: 2.25rem;
  display: flex;
  align-items: center;
  justify-content: center;
}
op-react-team-planner-view .op-team-planner--remove-dropzone_active {
  background: var(--display-blue-bgColor-muted);
}
op-react-team-planner-view .op-team-planner--remove-dropzone_forbidden {
  border-color: var(--borderColor-danger-emphasis);
}
op-react-team-planner-view .op-team-planner--remove-dropzone_forbidden .op-team-planner--dropzone-label {
  color: var(--fgColor-danger);
}
op-react-team-planner-view .op-team-planner--dropzone-label {
  color: var(--display-blue-fgColor);
}
op-react-team-planner-view .op-team-planner--no-data {
  min-height: 250px;
  padding: 2rem;
  background-color: var(--data-gray-color-muted);
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  border: 1px solid var(--borderColor-default);
  border-top: 0;
}
op-react-team-planner-view .op-team-planner--empty-state-image {
  width: 200px;
}
op-react-team-planner-view .op-team-planner--empty-state-button {
  margin: 1rem 0;
}
op-react-team-planner-view .op-wp-single-card {
  --op-wp-single-card-bg-color: var(--box-list-item-bg-color);
  display: flex;
  user-select: none;
  width: calc(100% - 2px);
  border: 1px solid var(--box-list-item-border-color);
  border-radius: 2px;
  padding: 10px;
  position: relative;
  box-shadow: 1px 1px 3px 0 var(--borderColor-default);
  background: var(--op-wp-single-card-bg-color);
  color: var(--body-font-color);
  font-size: var(--body-font-size);
}
op-react-team-planner-view .op-wp-single-card:hover {
  --op-wp-single-card-bg-color: var(--box-list-item-bg-hover-color);
}
op-react-team-planner-view .op-wp-single-card:hover .op-wp-single-card--inline-buttons {
  opacity: 1;
  z-index: 2;
  box-shadow: -4px -4px 10px 4px var(--op-wp-single-card-bg-color);
}
op-react-team-planner-view .op-wp-single-card_new {
  padding-right: 25px;
}
op-react-team-planner-view .op-wp-single-card_ghosted {
  opacity: 0.5;
}
op-react-team-planner-view .op-wp-single-card_selected {
  --op-wp-single-card-bg-color: var(--box-list-item-selected-bg-color);
  border-color: var(--box-list-item-selected-border-color);
}
op-react-team-planner-view .op-wp-single-card_selected:hover {
  --op-wp-single-card-bg-color: var(--box-list-item-selected-bg-hover-color);
}
op-react-team-planner-view .op-wp-single-card_selected .op-wp-single-card--inline-buttons {
  padding-left: 15px;
}
op-react-team-planner-view .op-wp-single-card_closed:not(.op-wp-single-card_selected) {
  --op-wp-single-card-bg-color: var(--display-gray-bgColor-muted);
}
op-react-team-planner-view .op-wp-single-card_closed:not(.op-wp-single-card_selected):hover {
  --op-wp-single-card-bg-color: hsl(from var(--display-gray-bgColor-muted) h s calc(l - 3.5));
}
op-react-team-planner-view .op-wp-single-card_horizontal {
  height: 100%;
}
op-react-team-planner-view .op-wp-single-card_inline .op-wp-single-card--content {
  grid-template-columns: max-content max-content auto auto 1fr;
  grid-template-rows: auto max-content;
  grid-template-areas: "status id project project project" "subject subject subject subject subject";
}
op-react-team-planner-view .op-wp-single-card_inline .op-wp-single-card--content-assignee {
  display: none;
}
op-react-team-planner-view .op-wp-single-card_inline .op-wp-single-card--content-subject-line {
  display: flex;
}
op-react-team-planner-view .op-wp-single-card_inline .op-wp-single-card--content-subject {
  flex-grow: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  -o-text-overflow: ellipsis;
  -ms-text-overflow: ellipsis;
  white-space: nowrap;
}
op-react-team-planner-view .op-wp-single-card--content:not(.-new) {
  display: grid;
  grid-template-columns: max-content max-content auto auto 1fr;
  grid-template-rows: auto 1fr max-content auto;
  grid-row-gap: 5px;
  grid-column-gap: 5px;
  grid-template-areas: "status id project project project" "subject subject subject subject subject" "image image image image image" "avatar avatar avatar dates dates";
  overflow: hidden;
  flex-grow: 1;
  font-size: var(--body-font-size);
  line-height: 16px;
}
op-react-team-planner-view .op-wp-single-card--content-project-name {
  grid-area: project;
  font-style: italic;
  color: var(--fgColor-muted);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  -o-text-overflow: ellipsis;
  -ms-text-overflow: ellipsis;
  white-space: nowrap;
}
op-react-team-planner-view .op-wp-single-card--content-subject-line {
  grid-area: subject;
  overflow: hidden;
  text-overflow: ellipsis;
  -o-text-overflow: ellipsis;
  -ms-text-overflow: ellipsis;
}
op-react-team-planner-view .op-wp-single-card--content-id {
  grid-area: id;
  color: var(--fgColor-muted);
  font-size: 12px;
}
op-react-team-planner-view .op-wp-single-card--content-status-baseline {
  grid-area: status;
  margin-right: 5px;
  max-width: 6.5rem;
  display: flex;
}
op-react-team-planner-view .op-wp-single-card--content-status {
  overflow: hidden;
}
op-react-team-planner-view .op-wp-status-button--button {
  overflow: hidden;
  text-overflow: ellipsis;
  -o-text-overflow: ellipsis;
  -ms-text-overflow: ellipsis;
  padding: 5px;
  margin-bottom: 0;
  background-color: var(--label-orange-bgColor-active);
  border: 1px solid var(--label-orange-fgColor-rest);
  color: var(--body-font-color);
  max-width: 100%;
  display: flex;
}
op-react-team-planner-view .op-wp-status-button--text {
  overflow: hidden;
  text-overflow: ellipsis;
  -o-text-overflow: ellipsis;
  -ms-text-overflow: ellipsis;
  white-space: nowrap;
}
op-react-team-planner-view .op-wp-status-button_small .op-wp-status-button--button {
  line-height: 16px;
  font-size: 12px;
  height: 16px;
  padding: 0 5px;
  margin-right: 0;
}
op-react-team-planner-view .op-wp-single-card--content-dates {
  grid-area: dates;
  place-self: center end;
  white-space: nowrap;
  color: var(--fgColor-muted);
  font-size: 12px;
}
op-react-team-planner-view .op-wp-single-card--card-actions {
  display: flex;
  position: absolute;
  top: 9px;
  right: 0;
}
op-react-team-planner-view .op-wp-single-card--card-action {
  z-index: 2;
}
op-react-team-planner-view .op-wp-single-card--inline-buttons {
  opacity: 0;
  padding-right: 4px;
  white-space: nowrap;
}
op-react-team-planner-view .op-wp-single-card--inline-buttons .op-icon--wrapper {
  background: var(--op-wp-single-card-bg-color);
}
op-react-team-planner-view .op-wp-single-card--inline-buttons.-show {
  opacity: 1;
}
op-react-team-planner-view .op-add-existing-pane--results {
  overflow: auto;
  scrollbar-color: transparent transparent;
  scrollbar-width: thin;
}
op-react-team-planner-view .op-add-existing-pane--results::-webkit-scrollbar {
  height: 10px;
  width: 10px;
}
op-react-team-planner-view .op-add-existing-pane--results::-webkit-scrollbar-track {
  background: transparent;
}
op-react-team-planner-view .op-add-existing-pane--results::-webkit-scrollbar-thumb {
  background: #DDDDDD;
  visibility: hidden;
}
op-react-team-planner-view .op-add-existing-pane--results:hover {
  scrollbar-color: #DDDDDD transparent;
}
op-react-team-planner-view .op-add-existing-pane--results:hover::-webkit-scrollbar-thumb {
  visibility: visible;
}
op-react-team-planner-view .op-add-existing-pane--loading {
  height: 85px;
  padding: 8px 16px;
  background: white;
  border-radius: 5px;
}
op-react-team-planner-view .op-add-existing-pane--wp_dragging {
  opacity: 0.2;
}`;
