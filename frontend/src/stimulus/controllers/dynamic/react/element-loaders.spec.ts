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

import type { ControllerConstructor } from '@hotwired/stimulus/dist/types/core/controller';

import { setupStimulusTest, type StimulusTestContext } from 'core-stimulus/test-helpers';

import CalendarElementLoader from './calendar.controller';
import TeamPlannerElementLoader from './team-planner.controller';
import BurndownChartElementLoader from './burndown-chart.controller';
import CreatedResolvedChartElementLoader from './created-resolved-chart.controller';
import VelocityChartElementLoader from './velocity-chart.controller';

/** One view's loader, the identifier the Rails view names it by, and the tag its element module registers. */
interface LoaderCase {
  view:string;
  identifier:string;
  tag:string;
  loader:ControllerConstructor;
}

const CALENDAR:LoaderCase = {
  view: 'calendar',
  identifier: 'react--calendar',
  tag: 'op-react-calendar-view',
  loader: CalendarElementLoader,
};

const TEAM_PLANNER:LoaderCase = {
  view: 'team planner',
  identifier: 'react--team-planner',
  tag: 'op-react-team-planner-view',
  loader: TeamPlannerElementLoader,
};

const BURNDOWN_CHART:LoaderCase = {
  view: 'burndown chart',
  identifier: 'react--burndown-chart',
  tag: 'op-react-burndown-chart',
  loader: BurndownChartElementLoader,
};

const CREATED_RESOLVED_CHART:LoaderCase = {
  view: 'created/resolved chart',
  identifier: 'react--created-resolved-chart',
  tag: 'op-react-created-resolved-chart',
  loader: CreatedResolvedChartElementLoader,
};

const VELOCITY_CHART:LoaderCase = {
  view: 'velocity chart',
  identifier: 'react--velocity-chart',
  tag: 'op-react-velocity-chart',
  loader: VelocityChartElementLoader,
};

const LOADERS = [CALENDAR, TEAM_PLANNER, BURNDOWN_CHART, CREATED_RESOLVED_CHART, VELOCITY_CHART];

// Nothing on the page carries the element tag itself: the loader's job is to get the element module fetched
// and its tag registered, and a mounted element would render a view on top of that.
describe('React element loaders', () => {
  let ctx:StimulusTestContext|undefined;

  afterEach(() => {
    ctx?.dispose();
    ctx = undefined;
  });

  it.each(LOADERS)('defines $tag when the $view loader connects, and does not define it twice', async (loaderCase) => {
    expect(customElements.get(loaderCase.tag)).toBeUndefined();

    ctx = await setupStimulusTest({ controllers: { [loaderCase.identifier]: loaderCase.loader } });
    await ctx.mount(`<div data-controller="${loaderCase.identifier}"></div>`);

    await vi.waitFor(() => expect(customElements.get(loaderCase.tag)).toBeDefined(), { timeout: 30_000 });

    const registered = customElements.get(loaderCase.tag);

    // A second element naming the same loader connects a second time -> the loader asks for nothing new.
    await ctx.mount(`<div data-controller="${loaderCase.identifier}"></div>`);
    const [, second] = ctx.container.querySelectorAll(`[data-controller="${loaderCase.identifier}"]`);
    expect(ctx.getController(loaderCase.identifier, second)).toBeInstanceOf(loaderCase.loader);

    expect(customElements.get(loaderCase.tag)).toBe(registered);
  });
});
