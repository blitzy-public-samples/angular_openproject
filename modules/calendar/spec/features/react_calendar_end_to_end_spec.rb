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

RSpec.describe "React calendar end to end", :js, :selenium, with_settings: { start_of_week: 1 } do
  include_context "with calendar full access"

  # The calendar page renders the saved query Rails resolves from the id it puts on the element, so the
  # example needs a stored query rather than the module's unsaved one: an unsaved calendar carries an empty
  # `data-query-id` and could never name the query the page shows.
  shared_let(:saved_query) { create(:query_with_view_work_packages_calendar, user:, project:, public: false) }
  let(:calendar) { Pages::Calendar.new(project, saved_query) }

  # The week containing today, which FullCalendar always draws. A date in a later week is not guaranteed to
  # be rendered -- a month view draws six weeks from the week of the 1st -- so everything this spec drags,
  # resizes or drops stays inside this one.
  shared_let(:monday) { Date.current.beginning_of_week(:monday) }
  shared_let(:tuesday) { monday + 1.day }
  shared_let(:friday) { monday + 4.days }
  shared_let(:saturday) { monday + 5.days }
  shared_let(:sunday) { monday + 6.days }

  # Friday to Sunday spans both weekend cells, and the odd number of days puts the bar's middle on Saturday:
  # dropping that middle on the target day shifts the whole bar by `target - saturday`, which is the arithmetic
  # the drag example asserts.
  shared_let(:work_package) do
    create(:work_package, subject: "Spans the weekend", project:, start_date: friday, due_date: sunday)
  end

  before do
    login_as current_user
    week_with_saturday_and_sunday_as_weekend
    calendar.visit!
    install_csp_probe
    expect_calendar_ready
  end

  it "renders the React calendar element for the saved query" do
    expect(page).to have_no_css("opce-calendar-view")

    element = find("op-react-calendar-view", visible: :all)
    expect(element["data-controller"]).to eq "react--calendar"
    # The helper JSON-encodes every input, so the attribute holds the quoted id rather than the bare one.
    expect(element["data-query-id"]).to eq saved_query.id.to_s.to_json
    expect(element["class"]).to include("op-react-component")

    expect_toolbar_titled(saved_query.name)

    # Added by the element on connect, as the Angular entry point used to add it.
    expect(page).to have_css("body.router--calendar")

    expect(page).to have_css(".fc-day-sat.fc-non-working-day", minimum: 1, wait: 10)
    expect(page).to have_css(".fc-day-sun.fc-non-working-day", minimum: 1)
    expect(page).to have_no_css(".fc-day-mon.fc-non-working-day")

    expect(page).to have_css(".fc-next-button")

    expect_no_csp_violation
  end

  it "drags a weekend-spanning work package and persists the new dates" do
    current_start = work_package.start_date
    current_due = work_package.due_date
    target = tuesday

    # The page object dismisses the success toaster itself.
    calendar.drag_event(work_package, target)

    work_package.reload
    expect(work_package.start_date).to eq(target - 1.day)
    expect(work_package.due_date).to eq(target + 1.day)
    # The bar keeps its length: only its position moved.
    expect(work_package.due_date - work_package.start_date).to eq(current_due - current_start)

    page.refresh
    install_csp_probe
    expect_calendar_ready

    expect(page).to have_css(".fc-event", text: work_package.subject, wait: 20)
    expect(work_package.reload).to have_attributes(start_date: target - 1.day, due_date: target + 1.day)

    expect_no_csp_violation
  end

  it "resizes the end date and persists it" do
    # A working day: the work package contract refuses a start or finish on a non-working day, and Saturday and
    # Sunday are the weekend this context configures. Friday is also the start, so the bar shrinks to one day.
    target = friday
    current_start = work_package.start_date

    calendar.resize_end_date(work_package, target)
    calendar.expect_and_dismiss_toaster(message: I18n.t("js.notice_successful_update"))

    work_package.reload
    expect(work_package.due_date).to eq target
    expect(work_package.start_date).to eq current_start

    page.refresh
    install_csp_probe
    expect_calendar_ready

    expect(page).to have_css(".fc-event", text: work_package.subject, wait: 20)
    expect(work_package.reload).to have_attributes(due_date: target, start_date: current_start)

    expect_no_csp_violation
  end

  it "opens the Rails split view inside the turbo frame without leaving the calendar" do
    split_view = Pages::PrimerizedSplitWorkPackage.new(work_package, project)

    wait_for_turbo_frame(frame: "content-bodyRight", wait: 20) do
      calendar.event(work_package).click
    end

    expect(page).to have_current_path(
      "/projects/#{project.identifier}/calendars/#{saved_query.id}/details/#{work_package.id}",
      ignore_query: true,
      wait: 20
    )
    split_view.expect_open
    # Rails still renders the split view into the frame, so the calendar has to survive the visit: a full
    # page load would have replaced the element along with the rest of the document.
    expect(page).to have_css("op-react-calendar-view[data-controller='react--calendar']")

    expect_no_csp_violation
  end

  private

  # The page's only readiness definition: the element Rails rendered, its loader connected, a day cell the
  # current week is guaranteed to contain, and the work package's own event.
  def expect_calendar_ready
    expect(page).to have_css("op-react-calendar-view[data-controller='react--calendar']", wait: 20)
    expect(page).to have_css(".fc-day[data-date='#{friday.iso8601}'] .fc-daygrid-day-frame", wait: 20)
    expect(page).to have_css(".fc-event", text: work_package.subject, wait: 20)
  end

  # The toolbar titles the page with the stored query's name. The page shows it in one of two ways: the field
  # the view is renamed in, or the plain label it keeps for a caller the query's own update action is withheld
  # from. Both are the same title, so the name is read from whichever the page rendered rather than from one
  # branch -- which one appears also changes once the query document has answered.
  def expect_toolbar_titled(name)
    page.document.synchronize do
      title = page.first(".editable-toolbar-title--fixed, input[name='editable-toolbar-title']", visible: :all)
      raise Capybara::ExpectationNotMet, "The toolbar renders no title" if title.nil?

      shown = title[:value] || title.text
      unless shown.strip == name
        raise Capybara::ExpectationNotMet, "The toolbar title reads #{shown.strip.inspect}, not #{name.inspect}"
      end
    end
  end

  # Records content security policy violations raised from this point on, together with the console errors
  # that report them. Registered once per document: a second call after `page.refresh` starts a fresh document
  # and therefore installs again, while a second call on the same document only clears what was recorded, so
  # `console.error` is never wrapped twice.
  #
  # A violation raised before this runs is invisible here -- it is covered by comparing the policy response
  # header before and after the switch, not by this probe.
  def install_csp_probe
    page.execute_script(<<~JS)
      (() => {
        window.__opCalendarCspViolations = [];
        window.__opCalendarCspConsoleErrors = [];

        if (window.__opCalendarCspProbeInstalled) { return; }
        window.__opCalendarCspProbeInstalled = true;

        document.addEventListener("securitypolicyviolation", (event) => {
          window.__opCalendarCspViolations.push({
            directive: event.violatedDirective,
            blockedURI: event.blockedURI
          });
        });

        const originalError = console.error;
        console.error = function (...args) {
          const message = args.map((arg) => String(arg)).join(" ");
          if (/content security policy/i.test(message)) {
            window.__opCalendarCspConsoleErrors.push(message);
          }
          return originalError.apply(this, args);
        };
      })()
    JS
  end

  # Read from the document rather than from driver logs: the Cuprite driver exposes none, and this spec runs
  # in Chrome through Selenium for its real-browser drag and resize.
  def expect_no_csp_violation
    expect(page.evaluate_script("window.__opCalendarCspViolations")).to be_empty
    expect(page.evaluate_script("window.__opCalendarCspConsoleErrors")).to be_empty
  end
end
