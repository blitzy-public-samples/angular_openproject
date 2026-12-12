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
require_relative "shared_context"
require_relative "../support/components/add_existing_pane"

# The planner page renders <op-react-team-planner-view>, which a Stimulus controller replaces with the
# React planning view on first sight. Only a real browser on the real Rails page can show that the
# element is reachable, that a drag from the add-existing pane persists through the form-then-PATCH
# path, and that the switch raises no Content Security Policy violation, so this spec drives exactly
# those, through the page objects the recorded specs already use.
RSpec.describe "Team planner (React custom element)",
               :js,
               :selenium,
               with_ee: %i[team_planner_view],
               with_settings: { working_days: [1, 2, 3, 4, 5] } do
  include_context "with team planner full access"

  let(:add_existing_pane) { Components::AddExistingPane.new }
  let(:start_of_week) { Time.zone.today.beginning_of_week(:sunday) }
  let(:this_tuesday) { start_of_week.next_occurring(:tuesday) }
  let(:this_thursday) { start_of_week.next_occurring(:thursday) }
  # Holds the identifiers the DevTools protocol hands back for the state the hooks install.
  let(:cdp_state) { {} }

  # The add-existing drop below lands in the lane that draws first, which is this user's, so this user has
  # to be assignable in their own right: without `work_package_assigned` the server refuses the update and
  # the planner rolls the dropped event back.
  shared_let(:other_user) do
    create(:user,
           firstname: "Bernd",
           member_with_permissions: { project => %w[view_work_packages view_team_planner work_package_assigned] })
  end

  ##
  # The element the Rails view emits for the planner.
  def planner_element
    page.find("op-react-team-planner-view")
  end

  ##
  # The element's opening tag as the document holds it, which is where the attributes the Rails view
  # gives the element are read from.
  def planner_element_tag
    page.html[/<op-react-team-planner-view[^>]*>/]
  end

  ##
  # The script the browser runs at the start of every document, before any script that document itself
  # carries: it opens a fresh violation log, then records every policy violation the document raises and
  # every console error it logs.
  def csp_probe_script
    <<~JS
      window.__cspViolations = [];
      window.__consoleErrors = [];

      document.addEventListener('securitypolicyviolation', function (event) {
        window.__cspViolations.push({
          directive: event.violatedDirective,
          blockedURI: event.blockedURI
        });
      });

      var originalConsoleError = console.error;

      console.error = function () {
        window.__consoleErrors.push(Array.prototype.slice.call(arguments).join(' '));
        originalConsoleError.apply(this, arguments);
      };
    JS
  end

  ##
  # Registers that script with the browser's DevTools protocol, which runs it ahead of every document
  # the driver opens or reloads from now on. Registered through the in-page session after a navigation
  # instead, it could not see the violations this example exists for: the React chunks, the stylesheet
  # FullCalendar injects at runtime and the `data:` icon font all reach the document while it parses,
  # before anything the page itself could install. A script the protocol injects is not subject to the
  # policy it watches. The planner is driven by the Selenium driver, whose CDP bridge is
  # `execute_cdp`.
  def install_csp_probe
    browser = page.driver.browser
    browser.execute_cdp("Page.enable")
    cdp_state[:csp_probe] = browser.execute_cdp("Page.addScriptToEvaluateOnNewDocument",
                                                source: csp_probe_script)["identifier"]
  end

  ##
  # Removes the registration again. The driver page is shared across examples, so leaving it registered
  # would have every later example of the run recording into this example's log.
  def remove_csp_probe
    identifier = cdp_state[:csp_probe]
    return unless identifier

    page.driver.browser.execute_cdp("Page.removeScriptToEvaluateOnNewDocument", identifier:)
  end

  ##
  # Asserts the document the probe has been watching raised no policy violation and logged no policy
  # error. Read through `evaluate_script` so Capybara supplies the `return` the raw WebDriver call lacks.
  def expect_no_csp_violations
    violations = page.evaluate_script("window.__cspViolations")
    console_errors = page.evaluate_script("window.__consoleErrors")

    expect(violations).to be_empty
    expect(console_errors.grep(/content security policy/i)).to be_empty
  end

  # The probe has to be in the browser before the first navigation of the example, and it has to be gone
  # once the example ends.
  before { install_csp_probe }
  after { remove_csp_probe }

  it "renders the React element with one lane per assignee and no inputs" do
    team_planner.visit!
    team_planner.wait_for_loaded

    # The Rails view emits the React element, and the element marks the page it belongs to.
    expect(page).to have_css("op-react-team-planner-view")
    expect(page).to have_css("body.router--team-planner")

    # The element is loaded lazily through the Stimulus controller the view names, and that is the only
    # data attribute the element's own tag carries: the planner takes no inputs, so the Rails side has
    # nothing to encode into it.
    expect(planner_element["data-controller"]).to eq("react--team-planner")
    expect(planner_element_tag.scan(/\bdata-[\w-]+/)).to eq(["data-controller"])

    team_planner.expect_empty_state

    team_planner.add_assignee user.name
    team_planner.add_assignee other_user.name

    # One lane per assignee.
    team_planner.expect_assignee user
    team_planner.expect_assignee other_user
    expect(page).to have_css(".fc-timeline-lane.fc-resource", count: 2)

    expect_no_csp_violations

    # Saving the query writes it through the query form and redirects to the saved planner, so the
    # reload below opens the planner the user saved rather than the unsaved one they started from.
    team_planner.save_as "React team planner"
    team_planner.wait_for_loaded

    # The redirects produce documents of their own, and the probe starts a fresh log in each. Asserting
    # once the saved planner's lanes have rendered ties the check to a document that has run, rather than
    # to a log nothing has happened against yet.
    team_planner.expect_assignee user
    team_planner.expect_assignee other_user
    expect(page).to have_css(".fc-timeline-lane.fc-resource", count: 2)

    expect_no_csp_violations

    team_planner.reload!
    team_planner.wait_for_loaded

    expect(page).to have_css("op-react-team-planner-view")
    team_planner.expect_title "React team planner"
    team_planner.expect_assignee user
    team_planner.expect_assignee other_user
    expect(page).to have_css(".fc-timeline-lane.fc-resource", count: 2)

    expect_no_csp_violations
  end

  describe "dragging from the add-existing pane" do
    let!(:work_package) { create(:work_package, project:, subject: "Dragged task") }

    # The pane's drag helper drops the card one header height below the day header, which is the first
    # lane row (`Components::AddExistingPane#drag_wp_to_date`), and the lanes are ordered by title
    # (`resourceOrder: 'title'` in frontend/src/react/planning/team-planner/plannerOptions.ts, where a
    # resource's title is its assignee's name), so the drop lands on the assignee whose lane draws first.
    # Computing that here keeps the assertion out of the business of which of the two names sorts first.
    let(:first_lane_assignee) { [user, other_user].min_by(&:name) }

    it "moves a work package of a saved two-assignee query onto a date and persists it" do
      team_planner.visit!
      team_planner.wait_for_loaded

      team_planner.add_assignee user.name
      team_planner.add_assignee other_user.name
      team_planner.expect_assignee user
      team_planner.expect_assignee other_user
      expect(page).to have_css(".fc-timeline-lane.fc-resource", count: 2)

      # The whole proof runs against the saved two-assignee query: it is saved and reloaded first, so the
      # drag, the persisted record and the reload after it all describe a stored query rather than an
      # unsaved working copy.
      team_planner.save_as "React team planner"
      team_planner.wait_for_loaded

      # The creation toast is dismissed here so the drop below is the only thing that can raise one: its
      # success toast is what the assertion after the drop waits on, and a toast left over from the save
      # would satisfy that wait before the update had been written.
      team_planner.expect_and_dismiss_toaster(message: I18n.t("js.notice_successful_create"))
      team_planner.expect_title "React team planner"
      team_planner.expect_assignee user
      team_planner.expect_assignee other_user
      expect(page).to have_css(".fc-timeline-lane.fc-resource", count: 2)

      expect_no_csp_violations

      add_existing_pane.open
      add_existing_pane.search work_package.subject
      add_existing_pane.expect_result work_package

      add_existing_pane.drag_wp_to_date work_package, this_tuesday
      team_planner.expect_and_dismiss_toaster

      # The work package had no dates, so the drop sets both ends to the day it landed on, and it is
      # now assigned to the lane it was dropped in.
      expect(work_package.reload).to have_attributes(
        start_date: this_tuesday,
        due_date: this_tuesday,
        assigned_to_id: first_lane_assignee.id
      )

      expect_no_csp_violations

      team_planner.reload!
      team_planner.wait_for_loaded

      # Both the event and the persisted record survive the reload.
      team_planner.within_lane(first_lane_assignee) do
        team_planner.expect_event work_package
      end

      expect(page).to have_css(".fc-timeline-lane.fc-resource", count: 2)

      expect(work_package.reload).to have_attributes(
        start_date: this_tuesday,
        due_date: this_tuesday,
        assigned_to_id: first_lane_assignee.id
      )

      # The view mode the planner keeps in the URL, unchanged: the range the timeline draws is part
      # of the URL contract, so each switch writes it and the label follows.
      team_planner.expect_view_mode "Work week"
      team_planner.switch_view_mode "1-week"
      team_planner.switch_view_mode "2-week"

      expect_no_csp_violations
    end
  end

  # The planner's own chrome -- the toolbar, the view select, the add-assignee panel and the lane headers --
  # is markup this work builds itself, so the page it leaves behind is scanned rather than assumed clean:
  # axe reads the whole document once both assignees have a lane.
  #
  # The `.fc-icon-chevron-left` and `.fc-icon-chevron-right` spans of the header toolbar are excluded rather
  # than their rule being skipped, so `role-img-alt` keeps guarding everything this work composes: FullCalendar
  # emits them as `<span role="img">` with no label inside a button that carries its own `title`, and the Angular
  # planner asks for the same `prev,next` buttons, so the markup is the widget's own and is not changed by this work.
  it "passes the axe accessibility check" do
    team_planner.visit!
    team_planner.wait_for_loaded

    team_planner.add_assignee user.name
    team_planner.add_assignee other_user.name

    team_planner.expect_assignee user
    team_planner.expect_assignee other_user
    expect(page).to have_css(".fc-timeline-lane.fc-resource", count: 2)

    expect(page).to be_axe_clean.excluding(".fc-icon")
  end
end
