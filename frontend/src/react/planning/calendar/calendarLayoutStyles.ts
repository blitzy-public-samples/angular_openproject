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
 * The declarations the replaced Angular sheets made for the calendar page, for the host to install.
 *
 * The page container came from `partitioned-query-space-page.component.sass` and the calendar box from
 * `wp-calendar.sass`. Both are a component's scoped `styleUrls`, so Angular injects them when it
 * creates that component, and a React mount never creates it: without these rules `.op-wp-calendar` has
 * no height and FullCalendar measures its grid at zero. The host supplies them instead, as the exact
 * compiled declarations of those two sheets.
 *
 * Every rule is scoped to the `op-react-calendar-view` element, so the Angular `opce-calendar-view`
 * component -- still registered, so the page can be moved back by one tag edit -- is unreachable from
 * this sheet and keeps its own.
 *
 * The sheet lives here rather than under `frontend/src/global_styles/` because the plan enumerates
 * `frontend/src/react/planning/**` and the element hosts for this work, and rules only a React mount
 * needs belong with that mount rather than in the page-wide stylesheet bundle.
 *
 * One rule is this mount's own rather than a carried-over declaration: the event focus ring. FullCalendar
 * makes every event a Tab stop, and the application's shared `:focus-visible` rule draws its ring inside
 * the box it belongs to, where it sits on the event's own type colour — a blue Task event is the darkest
 * fill the calendar paints — and is all but invisible against it. Moving the ring just outside the event
 * puts it on the day cell behind, which every type colour contrasts with. The ring's colour and width stay
 * the shared rule's; only the offset is stated here.
 */

/**
 * The document id of the `<style>` element the host installs, so a second element of the same tag finds
 * the sheet already in the page instead of adding another.
 */
export const CALENDAR_LAYOUT_STYLE_ID = 'op-react-calendar-view-layout';

/**
 * The compiled declarations, byte for byte as those sheets compile them.
 */
export const CALENDAR_LAYOUT_CSS = `op-react-calendar-view {
  display: block;
  height: 100%;
}
op-react-calendar-view > div {
  height: 100%;
}
op-react-calendar-view .work-packages-partitioned-query-space--container {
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
op-react-calendar-view .work-packages-partitioned-page--content-container {
  display: flex;
  overflow: auto;
  scrollbar-color: transparent transparent;
  scrollbar-width: thin;
}
op-react-calendar-view .work-packages-partitioned-page--content-container::-webkit-scrollbar {
  height: 10px;
  width: 10px;
}
op-react-calendar-view .work-packages-partitioned-page--content-container::-webkit-scrollbar-track {
  background: transparent;
}
op-react-calendar-view .work-packages-partitioned-page--content-container::-webkit-scrollbar-thumb {
  background: #DDDDDD;
  visibility: hidden;
}
op-react-calendar-view .work-packages-partitioned-page--content-container:hover {
  scrollbar-color: #DDDDDD transparent;
}
op-react-calendar-view .work-packages-partitioned-page--content-container:hover::-webkit-scrollbar-thumb {
  visibility: visible;
}
op-react-calendar-view .work-packages-partitioned-page--content-left {
  position: relative;
  flex: 1;
}
@media only screen and (max-width: 543px) {
  op-react-calendar-view .work-packages-partitioned-page--content-left {
    min-width: initial;
    max-width: 100vw;
    max-height: 100%;
  }
}
/* The loading skeleton overlays the content column instead of displacing it. The view renders it above
   the calendar area and takes it out of the DOM when the load ends, so in normal flow its two 150px rows
   held the grid that far down and the grid jumped up by 332px when the data arrived. The column is
   already a containing block (position: relative, above), so the skeleton covers exactly it, and the
   z-index keeps it painted above the calendar's own positioned .fc-view-harness rather than under it. */
op-react-calendar-view .op-planning-loading-skeleton {
  position: absolute;
  inset: 0;
  z-index: 1;
}
@media only screen and (max-width: 767px) {
  op-react-calendar-view .toolbar {
    display: grid;
    grid-template-columns: 1fr auto;
    grid-template-rows: auto auto;
    justify-items: start;
  }
  op-react-calendar-view .toolbar .toolbar-title--container {
    grid-column: 1/3;
    grid-row: 1/2;
    overflow: hidden;
  }
  op-react-calendar-view .toolbar .toolbar-items {
    grid-column: 1/3;
    grid-row: 2/3;
    justify-self: end;
  }
}
op-react-calendar-view .toolbar-item {
  position: relative;
}
op-react-calendar-view #settingsDropdown {
  top: 100%;
  right: 0;
  left: auto;
}
op-react-calendar-view .op-project-include {
  position: relative;
}
op-react-calendar-view .op-project-include .spot-drop-modal--body {
  top: 100%;
  right: 0;
  left: auto;
  bottom: auto;
}
op-react-calendar-view .op-project-include .spot-checkbox {
  position: relative;
}
op-react-calendar-view .op-project-include .spot-checkbox--input {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100%;
  padding: 0;
  margin: 0;
  clip: auto;
  appearance: none;
  background: transparent;
  border: 0;
  cursor: pointer;
}
op-react-calendar-view .op-wp-calendar {
  --fc-border-color: var(--borderColor-default);
  min-height: 200px;
  height: 100%;
}
op-react-calendar-view .op-wp-calendar .fc-event-clickable {
  cursor: pointer;
}
op-react-calendar-view .op-wp-calendar--meeting-resource {
  padding-left: 5px;
  display: flex;
  flex-direction: column;
  align-items: start;
  white-space: normal;
  word-break: break-all;
}
op-react-calendar-view .op-wp-calendar--meeting-resource .fc-daygrid-event-dot {
  display: none;
}
op-react-calendar-view .fc-event:focus-visible {
  outline-offset: 2px;
}`;
