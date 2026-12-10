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

import { vi } from 'vitest';

import { Controller } from '@hotwired/stimulus';

import { createControllerInstance } from 'core-stimulus/test-helpers';

import CalendarElementLoader from './calendar.controller';
import TeamPlannerElementLoader from './team-planner.controller';
import BurndownChartElementLoader from './burndown-chart.controller';
import CreatedResolvedChartElementLoader from './created-resolved-chart.controller';
import VelocityChartElementLoader from './velocity-chart.controller';

/** One view's loader and the element tag whose module that loader is wired to. */
interface LoaderCase {
  view:string;
  tag:string;
  loader:{ new (...args:unknown[]):Controller; prototype:Controller };
}

const CALENDAR:LoaderCase = {
  view: 'calendar',
  tag: 'op-react-calendar-view',
  loader: CalendarElementLoader,
};

const TEAM_PLANNER:LoaderCase = {
  view: 'team planner',
  tag: 'op-react-team-planner-view',
  loader: TeamPlannerElementLoader,
};

const BURNDOWN_CHART:LoaderCase = {
  view: 'burndown chart',
  tag: 'op-react-burndown-chart',
  loader: BurndownChartElementLoader,
};

const CREATED_RESOLVED_CHART:LoaderCase = {
  view: 'created/resolved chart',
  tag: 'op-react-created-resolved-chart',
  loader: CreatedResolvedChartElementLoader,
};

const VELOCITY_CHART:LoaderCase = {
  view: 'velocity chart',
  tag: 'op-react-velocity-chart',
  loader: VelocityChartElementLoader,
};

const LOADERS = [CALENDAR, TEAM_PLANNER, BURNDOWN_CHART, CREATED_RESOLVED_CHART, VELOCITY_CHART];

// The loaders are imported, their element modules are not: the request for an element module lives inside
// `connect`, so importing a loader defines no tag. Each case states that for the tag it is about before it
// connects, which is also what proves no other case in this file has already defined it.
//
// No element is placed in the document, so the element module registers its tag without mounting a React
// view. The connection is driven through a controller instance rather than a Stimulus application for the
// same reason: nothing needs to be on the page for the wiring to be exercised.
describe('React element loaders', () => {
  it.each(LOADERS)('defines $tag when the $view loader connects, and does not define it twice', async (loaderCase) => {
    expect(customElements.get(loaderCase.tag)).toBeUndefined();

    const controller = createControllerInstance(loaderCase.loader);
    controller.connect();

    await vi.waitFor(() => expect(customElements.get(loaderCase.tag)).toBeDefined(), { timeout: 30_000 });

    const registered = customElements.get(loaderCase.tag);

    // A second connect -- the same controller reattached, or a visit that mounts the view again -- asks for
    // nothing. `customElements.define` throws once a name is taken, so a second request would fail here
    // rather than leave the tag as it is.
    expect(() => controller.connect()).not.toThrow();
    expect(customElements.get(loaderCase.tag)).toBe(registered);
  });
});
