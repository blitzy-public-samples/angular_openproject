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
require_relative "../support/pages/team_planner"
require_relative "../../../../spec/features/views/shared_examples"

RSpec.describe "Team planner query handling", :js, with_ee: %i[team_planner_view] do
  shared_let(:standard) { create(:standard_global_role) }
  shared_let(:type_task) { create(:type_task) }
  shared_let(:type_bug) { create(:type_bug) }
  shared_let(:project) do
    create(:project,
           enabled_module_names: %w[work_package_tracking team_planner_view],
           types: [type_task, type_bug])
  end

  shared_let(:user) do
    create(:user,
           member_with_permissions: { project => %w[
             view_work_packages
             edit_work_packages
             save_queries
             save_public_queries
             view_team_planner
             manage_team_planner
           ] })
  end

  shared_let(:task) do
    create(:work_package,
           project:,
           type: type_task,
           assigned_to: user,
           start_date: Time.zone.today - 1.day,
           due_date: Time.zone.today + 1.day,
           subject: "A task for the user")
  end
  # A principal the stored planner does not hold yet, which is what makes adding one a real change.
  shared_let(:other_user) do
    create(:user,
           member_with_permissions: { project => %w[
             view_work_packages
             view_team_planner
             manage_team_planner
           ] })
  end
  shared_let(:bug) do
    create(:work_package,
           project:,
           type: type_bug,
           assigned_to: user,
           start_date: Time.zone.today - 1.day,
           due_date: Time.zone.today + 1.day,
           subject: "A bug for the user")
  end

  let(:team_planner) { Pages::TeamPlanner.new project }
  let(:work_package_page) { Pages::WorkPackagesTable.new project }
  let(:query_title) { Components::WorkPackages::QueryTitle.new }
  let(:query_menu) { Components::Submenu.new }
  let(:filters) { team_planner.filters }

  current_user { user }

  before do
    team_planner.visit!

    team_planner.add_assignee user
    loading_indicator_saveguard
    team_planner.expect_assignee user
    team_planner.within_lane(user) do
      team_planner.expect_event bug
      team_planner.expect_event task
    end
  end

  it "allows saving the team planner" do
    filters.expect_filter_count("1")
    filters.open

    filters.add_filter_by("Type", "is (OR)", [type_bug.name])
    team_planner.clear_any_toasters
    filters.expect_filter_count("2")

    team_planner.within_lane(user) do
      team_planner.expect_event bug
      team_planner.expect_event task, present: false
    end

    query_title.expect_changed

    query_title.press_save_button

    team_planner.expect_and_dismiss_toaster(message: I18n.t("js.notice_successful_create"))
  end

  it "shows only team planner queries" do
    # Go to team planner where no query is shown, only the create option
    query_menu.expect_no_items
    expect(page).to have_test_selector("team_planner--create-button")

    # Change filter
    filters.open
    filters.add_filter_by("Type", "is (OR)", [type_bug.name])
    team_planner.clear_any_toasters
    filters.expect_filter_count("2")

    # Save current filters
    query_title.expect_changed
    query_title.rename "I am your Query"
    team_planner.expect_and_dismiss_toaster(message: I18n.t("js.notice_successful_create"))

    # The saved query appears in the side menu...
    query_menu.expect_item "I am your Query", selected: true

    # .. but not in the work packages module
    work_package_page.visit!
    query_menu.expect_no_item "I am your Query"
  end

  it "keeps the assignee the API stored without claiming an unsaved change" do
    team_planner.save_as "Stored team planner"
    loading_indicator_saveguard

    team_planner.add_assignee other_user
    loading_indicator_saveguard
    team_planner.expect_assignee other_user

    # The change is applied to the address at once and stored a moment later. Once the API has
    # answered, the query holds the assignee: the address drops the settings of the page's own, and the
    # chrome stops offering a save for a change that is already stored.
    expect(page).to have_no_current_path(/query_props/, url: true)
    query_title.expect_not_changed
    # The assignee filter is hidden, so the badge still counts the one applied filter.
    filters.expect_filter_count("1")
  end

  it_behaves_like "module specific query view management" do
    let(:module_page) { team_planner }
    let(:default_name) { "Unnamed team planner" }
    let(:initial_filter_count) { 1 }
  end
end
