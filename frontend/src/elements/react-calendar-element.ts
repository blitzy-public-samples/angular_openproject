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

import { createElement } from 'react';
import { CalendarView } from '../react/planning/calendar/CalendarView';
import { CALENDAR_LAYOUT_CSS, CALENDAR_LAYOUT_STYLE_ID } from '../react/planning/calendar/calendarLayoutStyles';
import { PAGE_CHROME_CSS, PAGE_CHROME_STYLE_ID } from '../react/planning/chrome/chromeStyles';
import { defineReactElement, readJsonStringAttribute } from './react-element-base';

interface CalendarElementProps {
  queryId?:string;
  /**
   * The element itself, handed on to the view.
   *
   * The view writes the identity a save adopted back into the `data-query-id` attribute it read here, so a
   * calendar created from this page describes the calendar it shows without waiting for a reload.
   */
  hostElement:HTMLElement;
}

// The calendar page as the Rails view mounts it in place of the Angular `opce-calendar-view`. Everything
// below is declaration: the element base owns the mount node, the React root and the teardown, and the view
// owns the page, so this file only names the tag to register, the attribute to read and the class the
// page-level styling hangs off.
//
// `data-query-id` arrives JSON-encoded rather than as bare text, because the Rails helper runs every input
// through `to_json`: a saved calendar's id reads `"5"` in the markup. The helper unpacks it, and answers
// `undefined` for an absent attribute, a blank one and the `""` written for a calendar that was never
// saved -- three spellings of "no saved calendar" that the view already reads as the default query. A
// malformed value is reported once there and treated the same way, so a bad attribute costs the id and
// never the page.
//
// The page-level class the Angular entry point added for the calendar's styling is declared below rather than
// managed here: the base adds it on connect, removes it on disconnect, and counts owners so two calendars on
// one page cannot remove it from under each other.
//
// The page layout the Angular component's scoped sheet used to supply is installed by this host instead: the
// layout rules that sheet held are declared with the page class below, and the base puts them in the document
// before the first render, so the calendar has a height to measure itself against.
//
// The chrome's shared sheet is installed here for the same reason: the breadcrumb's rules are an Angular
// component's `styleUrls` and reach no React mount, so the host installs them, once per document for both
// planning views.
//
// The element is handed to the view as well as the id it carries: the attribute is read when the element
// mounts, so a save the page performs has to write the adopted query id back into it for the attribute to
// keep naming the calendar the element shows.
//
// `data-query-id` is deliberately not observed. The view writes the attribute itself -- that is how a save's
// adopted id reaches it -- so re-reading the props on that write would feed the view's own value back to it
// as a new input and reset the live view state the calendar is showing. The id a calendar shows changes by
// navigating, which mounts a new element anyway.
//
// No provider and no toast wraps the view: the base already supplies the error boundary, the mount's own
// query client and the page context, and the view renders its own toast inside. No `calendar` prop is passed
// either -- production always renders the real calendar, and that knob exists for the chrome's own tests.
defineReactElement<CalendarElementProps>({
  tag: 'op-react-calendar-view',
  bodyClasses: ['router--calendar'],
  styleSheets: [
    { id: CALENDAR_LAYOUT_STYLE_ID, css: CALENDAR_LAYOUT_CSS },
    { id: PAGE_CHROME_STYLE_ID, css: PAGE_CHROME_CSS },
  ],
  readProps: (element) => ({
    queryId: readJsonStringAttribute(element, 'data-query-id'),
    hostElement: element,
  }),
  render: (props) => createElement(CalendarView, {
    queryId: props.queryId,
    hostElement: props.hostElement,
  }),
});
