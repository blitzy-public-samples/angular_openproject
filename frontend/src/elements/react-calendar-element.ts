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
import { defineReactElement, readJsonStringAttribute } from './react-element-base';

interface CalendarElementProps {
  queryId?:string;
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
// No provider and no toast wraps the view: the base already supplies the error boundary, the mount's own
// query client and the page context, and the view renders its own toast inside. No `calendar` prop is
// passed either -- production always renders the real calendar, and that knob exists for the chrome's own
// tests.
defineReactElement<CalendarElementProps>({
  tag: 'op-react-calendar-view',
  bodyClasses: ['router--calendar'],
  readProps: (element) => ({ queryId: readJsonStringAttribute(element, 'data-query-id') }),
  render: (props) => createElement(CalendarView, { queryId: props.queryId }),
});
