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

import { Controller } from '@hotwired/stimulus';
import { loadElementModule } from './load-element-module';

/** The tag the element module registers, and the key its request is remembered under. */
const elementTag = 'op-react-team-planner-view';

/**
 * Loads the team planner element on demand.
 *
 * The Rails view names this controller on the element tag, and Stimulus loads the controller itself through
 * its dynamic loader when the view first names it. Everything the planner needs -- the element module and
 * the React tree behind it -- therefore stays out of the initial bundle until a planner page is opened.
 */
export default class TeamPlannerElementLoader extends Controller {
  connect():void {
    // The specifier is a literal so the bundler keeps the element, and the view graph it pulls in, in a
    // chunk of its own.
    loadElementModule(elementTag, () => import('core-elements/react-team-planner-element'));
  }
}
