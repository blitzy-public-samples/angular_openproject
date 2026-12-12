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
   * The element itself, handed on so the view can write an id a save adopted back into the `data-query-id`
   * attribute it read here, and so a calendar created from this page names itself without a reload.
   */
  hostElement:HTMLElement;
}

/*
 * The calendar page's element, mounted by the Rails view in place of the Angular `opce-calendar-view`.
 *
 * `data-query-id` arrives JSON-encoded rather than as bare text, because the Rails helper runs every input through
 * `to_json`: a saved calendar's id reads `"5"` in the markup. The helper unpacks it, and answers `undefined` for an
 * absent attribute, a blank one and the `""` written for a calendar that was never saved -- three spellings of "no
 * saved calendar" that the view reads as its default query. A malformed value is reported once there and treated the
 * same way, so a bad attribute costs the id and never the page.
 *
 * `data-query-id` is deliberately not observed: the view writes the attribute itself when a save adopts an id, so
 * re-reading the props on that write would feed the view's own value back to it as a new input and reset the live
 * view state the calendar is showing. The id a calendar shows changes by navigating, which mounts a new element.
 *
 * The page class `router--calendar` and the page-layout rules the Angular component's scoped sheet carried are declared
 * below, because a React mount never creates that component: the base adds the class on connect and removes it on the
 * last disconnect, and installs the rules before the first render, so the calendar has a height to measure itself
 * against. The chrome's shared sheet is installed here for the same reason, once per document for both planning views.
 */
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
