# frozen_string_literal: true

#-- copyright
# OpenProject is an open source project management software.
# Copyright (C) the OpenProject GmbH
#
# This program is free software; you can redistribute it and/or
# modify it under the terms of the GNU General Public License version 3.
#
# OpenProject is a fork of ChiliProject, which is a fork of Redmine. The copyright follows:
# Copyright (C) 2006-2013 Jean-Philippe Lang
# Copyright (C) 2010-2013 the ChiliProject Team
#
# This program is free software; you can redistribute it and/or
# modify it under the terms of the GNU General Public License
# as published by the Free Software Foundation; either version 2
# of the License, or (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program. If not, see <https://www.gnu.org/licenses/>.
#
# See COPYRIGHT and LICENSE files for more details.
#++

require "spec_helper"

RSpec.describe "React sprint report charts", :js, with_ee: %i[sprint_report_pro_widgets], with_flag: :sprint_reports do
  include Rails.application.routes.url_helpers

  let(:permissions) { %i[view_sprints view_work_packages show_board_views] }
  let(:user) do
    create(:user, member_with_permissions: { project => permissions })
  end

  shared_let(:project) { create(:project) }
  shared_let(:done_status) { create(:status, is_closed: true) }
  shared_let(:sprint) do
    create(:sprint,
           project:,
           name: "Sprint 42",
           start_date: Date.yesterday,
           finish_date: Date.tomorrow,
           status: :active,
           started_at: 12.hours.ago)
  end

  current_user { user }

  before do
    create(:work_package,
           :created_in_past,
           created_at: 6.hours.ago,
           project:,
           sprint:,
           status: done_status,
           story_points: 3)
    create(:work_package, :created_in_past, created_at: 3.hours.ago, project:, sprint:, story_points: 2)
  end

  def visit_sprint_report(sprint)
    visit project_backlogs_sprint_report_path(project, sprint)
  end

  it "renders the three React charts without raising a content security policy violation", :aggregate_failures do
    # The listener has to exist before the page's own scripts run, and a script added through the
    # browser's DevTools protocol is not itself governed by the policy it watches. Registered from
    # the page after the navigation instead, it could miss a violation raised while the chart chunks
    # load and mount.
    browser_page = page.driver.browser.page
    browser_page.command("Page.enable")
    browser_page.command("Page.addScriptToEvaluateOnNewDocument",
                         source: <<~JS)
                           window.__cspViolations = [];
                           document.addEventListener("securitypolicyviolation", function (event) {
                             window.__cspViolations.push(event.violatedDirective + " " + event.blockedURI);
                           });
                         JS

    visit_sprint_report(sprint)

    expect(page).to have_element(:"op-react-velocity-chart")
    expect(page).to have_element(:"op-react-burndown-chart")
    expect(page).to have_element(:"op-react-created-resolved-chart")

    # Each chart is pulled in by its own lazily loaded controller, so the canvas exists only once the
    # chunk has arrived and the element has upgraded.
    find("op-react-velocity-chart canvas[role='img']", wait: 20)
    find("op-react-burndown-chart canvas[role='img']", wait: 20)
    find("op-react-created-resolved-chart canvas[role='img']", wait: 20)

    expect(page.evaluate_script("window.__cspViolations")).to be_empty
  end
end
