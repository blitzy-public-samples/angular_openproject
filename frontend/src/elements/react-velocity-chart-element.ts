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
import { VelocityChart } from '../react/planning/charts/VelocityChart';
import { defineReactElement } from './react-element-base';

interface VelocityChartElementProps {
  chartData:string;
}

/*
 * The attributes Rails writes are the whole contract between the server and the chart, so the
 * payload is handed on exactly as `chart-data` carries it: unparsed and unreported, because the
 * chart owns the one diagnostic a malformed payload earns and the element must not add a second. An
 * attribute left blank is no payload rather than a broken one, which the chart shows as its
 * no-results state. The headline figures above the chart are server-rendered, and the element's own
 * class list belongs to the call site — `d-block` is one of its classes and has to keep applying.
 *
 * `chart-data` is observed so that a page which replaces the sprint's payload in place re-renders the
 * chart with it: without that, only a replaced element would ever show a new payload.
 */
defineReactElement<VelocityChartElementProps>({
  tag: 'op-react-velocity-chart',
  observedAttributes: ['chart-data'],
  readProps: (element) => ({ chartData: element.getAttribute('chart-data') ?? '' }),
  render: (props) => createElement(VelocityChart, { chartData: props.chartData }),
});
