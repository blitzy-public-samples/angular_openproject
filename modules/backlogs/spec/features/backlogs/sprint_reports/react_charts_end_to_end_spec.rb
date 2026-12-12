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

  # Per-example record of what the CDP helper below installs, kept here because a helper cannot
  # hand a value to the `after` hook that has to undo it.
  let(:cdp_state) { {} }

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

  # The listener has to exist before the page's own scripts run, and a script added through the
  # browser's DevTools protocol is not itself governed by the policy it watches. Registered from
  # the page after the navigation instead, it could miss a violation raised while the chart chunks
  # load and mount.
  def watch_content_security_policy_violations
    browser_page = page.driver.browser.page
    browser_page.command("Page.enable")
    cdp_state[:csp_listener] =
      browser_page.command("Page.addScriptToEvaluateOnNewDocument",
                           source: content_security_policy_listener)["identifier"]
  end

  # Undoes the registration above. Without it the injected document script would outlive the
  # example, and correctness would rest on Capybara replacing the CDP page between examples
  # rather than on the spec.
  def restore_cdp_state
    return if cdp_state[:csp_listener].nil?

    page.driver.browser.page.command("Page.removeScriptToEvaluateOnNewDocument",
                                     identifier: cdp_state[:csp_listener])
  end

  def content_security_policy_listener
    <<~JS
      window.__cspViolations = [];
      document.addEventListener("securitypolicyviolation", function (event) {
        window.__cspViolations.push(event.violatedDirective + " " + event.blockedURI);
      });
    JS
  end

  after { restore_cdp_state }

  it "renders the three React charts without raising a content security policy violation", :aggregate_failures do
    watch_content_security_policy_violations

    visit_sprint_report(sprint)

    expect(page).to have_element(:"op-react-velocity-chart")
    expect(page).to have_element(:"op-react-burndown-chart")
    expect(page).to have_element(:"op-react-created-resolved-chart")

    # All three chart templates pass `d-block` and the Rails helper appends `op-react-component`;
    # no other spec reads either class, so both are pinned here.
    %w[op-react-burndown-chart op-react-created-resolved-chart op-react-velocity-chart].each do |tag|
      expect(page).to have_css("#{tag}.d-block.op-react-component")
    end

    # Each chart is pulled in by its own lazily loaded controller, so the canvas exists only once the
    # chunk has arrived and the element has upgraded.
    find("op-react-velocity-chart canvas[role='img']", wait: 20)
    find("op-react-burndown-chart canvas[role='img']", wait: 20)
    created_resolved_canvas = find("op-react-created-resolved-chart canvas[role='img']", wait: 20)

    # The canvas is named after the series the payload carries -- the labels Rails itself
    # translated -- and not after the y-axis unit, so the label is compared with what the payload
    # says rather than with a string the component happens to resolve.
    expect(created_resolved_canvas["aria-label"])
      .to eq page.evaluate_script(<<~JS)
        (() => {
          const element = document.querySelector("op-react-created-resolved-chart");
          return JSON.parse(element.getAttribute("chart-data")).series
            .map((series) => series.label).join(" / ");
        })()
      JS

    expect(page.evaluate_script("window.__cspViolations")).to be_empty
  end
end
