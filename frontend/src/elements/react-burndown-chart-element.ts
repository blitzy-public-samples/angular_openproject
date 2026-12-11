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
import { BurndownChart } from '../react/planning/charts/BurndownChart';
import { defineReactElement } from './react-element-base';

interface BurndownChartElementProps {
  chartData:string;
}

/*
 * The attributes Rails writes are the whole contract between the server and the chart. The payload
 * arrives as the bare `chart-data` attribute rather than a `data-` one because the Rails call site
 * passes it as a top-level option, and it is handed on exactly as it is written: unparsed and
 * unreported, because the chart owns the one diagnostic a malformed payload earns and the element
 * must not add a second. A sprint with nothing to burn down is not an error either -- Rails renders
 * its blankslate instead of the element, an attribute left blank is a payload the chart shows as its
 * no-results state without a diagnostic, and a payload holding no series reaches the same state.
 *
 * `chart-data` is observed so that a page which replaces the sprint's payload in place re-renders the
 * chart with it: without that, only a replaced element would ever show a new payload.
 *
 * The element's own class list belongs to the call site, which puts `d-block` there, so nothing here
 * reads or writes it: the view renders into the child node the base appends and the host element
 * keeps the classes its styling hangs off.
 */
defineReactElement<BurndownChartElementProps>({
  tag: 'op-react-burndown-chart',
  observedAttributes: ['chart-data'],
  readProps: (element) => ({ chartData: element.getAttribute('chart-data') ?? '' }),
  render: (props) => createElement(BurndownChart, { chartData: props.chartData }),
});
