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
import { CreatedResolvedChart } from '../react/planning/charts/CreatedResolvedChart';
import { defineReactElement } from './react-element-base';

interface CreatedResolvedChartElementProps {
  chartData:string;
}

/*
 * The server renders the sprint report's two series and hands them over in one attribute, so the
 * payload crosses this host exactly as Rails wrote it: unparsed and unreported. The chart owns the
 * one diagnostic a malformed payload earns, and parsing here as well would both duplicate it and
 * change what the chart is given. An attribute left blank is no payload rather than a broken one,
 * which the chart shows as its no-results state. The element's own class list belongs to the call
 * site, which puts `d-block` on it for the sprint chart's sizing, so nothing in this file touches it.
 *
 * `chart-data` is observed so that a page which replaces the sprint's payload in place re-renders the
 * chart with it: without that, only a replaced element would ever show a new payload.
 */
defineReactElement<CreatedResolvedChartElementProps>({
  tag: 'op-react-created-resolved-chart',
  observedAttributes: ['chart-data'],
  readProps: (element) => ({ chartData: element.getAttribute('chart-data') ?? '' }),
  render: (props) => createElement(CreatedResolvedChart, { chartData: props.chartData }),
});
