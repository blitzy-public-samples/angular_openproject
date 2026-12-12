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
import { TeamPlannerView } from '../react/planning/team-planner/TeamPlannerView';
import { PAGE_CHROME_CSS, PAGE_CHROME_STYLE_ID } from '../react/planning/chrome/chromeStyles';
import {
  TEAM_PLANNER_LAYOUT_CSS, TEAM_PLANNER_LAYOUT_STYLE_ID,
} from '../react/planning/team-planner/teamPlannerLayoutStyles';
import { defineReactElement } from './react-element-base';

/*
 * The Team Planner's element, mounted by the Rails view in place of the Angular `opce-team-planner-view`.
 *
 * It carries no inputs: the Rails view renders the tag with no options at all, and everything the planner shows comes
 * from the URL, from the page context Rails wrote into the document and from the API. No attribute is read here, so a
 * `data-` attribute added later is a change to the page's behaviour rather than a convenience of this host.
 *
 * The page class `router--team-planner` and the page-layout rules the Angular component's scoped sheet carried are
 * declared below, because a React mount never creates that component: the base adds the class on connect and removes it
 * on the last disconnect, and installs the rules before the first render, so the planner's grid has the height it lays
 * its panes out in. The chrome's shared sheet is installed here for the same reason, once per document for both
 * planning views.
 */
defineReactElement<Record<string, never>>({
  tag: 'op-react-team-planner-view',
  bodyClasses: ['router--team-planner'],
  styleSheets: [
    { id: TEAM_PLANNER_LAYOUT_STYLE_ID, css: TEAM_PLANNER_LAYOUT_CSS },
    { id: PAGE_CHROME_STYLE_ID, css: PAGE_CHROME_CSS },
  ],
  readProps: () => ({}),
  render: () => createElement(TeamPlannerView),
});
