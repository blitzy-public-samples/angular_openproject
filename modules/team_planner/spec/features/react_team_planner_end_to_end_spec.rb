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

  let!(:other_user) do
    create(:user,
           firstname: "Bernd",
           member_with_permissions: { project => %w[view_work_packages view_team_planner] })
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
  # Starts a fresh violation log for the current document and records every policy violation the
  # document raises from then on, plus every console error.
  #
  # A listener can only be installed once a document has loaded, and every navigation discards it, so
  # a violation raised while the first response is parsed is not observed here; the response header
  # comparison covers that part of the policy check.
  def track_csp_violations
    page.execute_script(<<~JS)
      window.__cspViolations = [];
      window.__consoleErrors = [];

      if (!window.__cspTrackingInstalled) {
        window.__cspTrackingInstalled = true;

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
      }
    JS
  end

  ##
  # Asserts the current document raised no policy violation and logged no policy error.
  def expect_no_csp_violations
    violations = page.evaluate_script("window.__cspViolations")
    console_errors = page.evaluate_script("window.__consoleErrors")

    expect(violations).to be_empty
    expect(console_errors.grep(/content security policy/i)).to be_empty
  end

  it "renders the React element with one lane per assignee and no inputs" do
    team_planner.visit!
    team_planner.wait_for_loaded
    track_csp_violations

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
    track_csp_violations

    expect_no_csp_violations

    team_planner.reload!
    team_planner.wait_for_loaded
    track_csp_violations

    expect(page).to have_css("op-react-team-planner-view")
    team_planner.expect_title "React team planner"
    team_planner.expect_assignee user
    team_planner.expect_assignee other_user
    expect(page).to have_css(".fc-timeline-lane.fc-resource", count: 2)

    expect_no_csp_violations
  end

  describe "dragging from the add-existing pane" do
    let!(:work_package) { create(:work_package, project:, subject: "Dragged task") }

    it "moves a work package onto a date and persists it" do
      team_planner.visit!
      team_planner.wait_for_loaded
      track_csp_violations

      # Exactly one assignee: the pane's drag helper drops into the first lane row, so a single lane
      # keeps the assignee the work package gains unambiguous.
      team_planner.add_assignee user.name
      team_planner.expect_assignee user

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
        assigned_to_id: user.id
      )

      expect_no_csp_violations

      team_planner.reload!
      team_planner.wait_for_loaded
      track_csp_violations

      # Both the event and the persisted record survive the reload.
      team_planner.within_lane(user) do
        team_planner.expect_event work_package
      end

      expect(work_package.reload).to have_attributes(
        start_date: this_tuesday,
        due_date: this_tuesday,
        assigned_to_id: user.id
      )

      # The view mode the planner keeps in the URL, unchanged: the range the timeline draws is part
      # of the URL contract, so each switch writes it and the label follows.
      team_planner.expect_view_mode "Work week"
      team_planner.switch_view_mode "1-week"
      team_planner.switch_view_mode "2-week"

      expect_no_csp_violations
    end
  end
end
