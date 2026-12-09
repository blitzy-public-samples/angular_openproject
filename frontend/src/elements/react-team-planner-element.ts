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
import { defineReactElement } from './react-element-base';

// The Team Planner's element carries no inputs: the Rails view renders the tag with no options at
// all, and everything the planner shows comes from the URL, from the page context Rails wrote into
// the document and from the API. No attribute is read here, so a `data-` attribute added later is a
// change to the page's behaviour rather than a convenience of this host.
//
// The body class the Angular entry point put on the document to lay the page out for the planner is
// declared as a body class instead, so the base adds it while an element is connected and removes it
// when the last one disconnects -- which is what a Turbo visit away from the planner needs.
//
// The view supplies its own error boundary and its own toast provider, so the host composes neither
// and renders the view alone; the base adds the query client and the page context above it.
defineReactElement<Record<string, never>>({
  tag: 'op-react-team-planner-view',
  bodyClasses: ['router--team-planner'],
  readProps: () => ({}),
  render: () => createElement(TeamPlannerView),
});
