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

  # The registration the document probe installs, kept for the example so the `after` hook can remove it.
  let(:document_probe) { {} }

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
    # Registered before the first navigation: the probe has to be in place before the calendar's document
    # parses and before its lazily loaded chunk runs, because that is when FullCalendar injects its
    # stylesheet and pulls in its icon font.
    install_document_probe
    login_as current_user
    week_with_saturday_and_sunday_as_weekend
    calendar.visit!
    expect_calendar_ready
  end

  after do
    remove_document_probe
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

  # The toolbar, the filter chrome and the day grid wrappers around FullCalendar are markup this work builds
  # itself, so the page it leaves behind is scanned rather than assumed clean: axe reads the whole document
  # once the query has answered and the saved query's event is drawn.
  #
  # Two node sets FullCalendar renders are excluded rather than the rules they fail being skipped, so that both
  # rules keep guarding everything this work composes. The day number of a neighbouring month's cell (the
  # `<a class="fc-daygrid-day-number">` inside the `fc-day-other` cell) measures 1.99:1 because FullCalendar's own
  # `.fc .fc-day-other .fc-daygrid-day-top { opacity: .3 }` rule fades it, and the `.fc-icon-chevron-left` and
  # `.fc-icon-chevron-right` spans are `<span role="img">` elements with no label inside a button that carries
  # its own `title`. The Angular calendar's `buildHeader()` asks FullCalendar for the same `prev,next` buttons, so
  # neither node set is the hand-built markup this pass guards.
  it "passes the axe accessibility check" do
    expect(page).to have_css(".fc-event", text: work_package.subject, wait: 20)

    expect(page).to be_axe_clean.excluding(".fc-day-other", ".fc-icon")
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
    expect_calendar_ready

    expect(page).to have_css(".fc-event", text: work_package.subject, wait: 20)
    expect(work_package.reload).to have_attributes(start_date: target - 1.day, due_date: target + 1.day)

    expect_no_csp_violation
  end

  # The sequence the write path exists for, observed in the browser instead of against a stubbed network: a drop
  # asks the work package form to project the change, and only a projection the API accepted is patched. The log
  # it reads is one of the lists the document script creates, so it holds that document's requests from its
  # first byte and nothing from an earlier one.
  it "asks the form endpoint for the drag and then patches the work package it projected" do
    target = tuesday
    duration = work_package.duration.days.iso8601
    golden = JSON.parse(
      Rails.root.join("frontend/src/react/planning/work-packages/workPackageDateChangePatch.golden.json").read
    )

    calendar.drag_event(work_package, target)

    requests = page.evaluate_script("window.__opCalendarRequests")
    form_calls = requests.select do |call|
      call["method"] == "POST" && call["url"].end_with?("/work_packages/#{work_package.id}/form")
    end
    patches = requests.select do |call|
      call["method"] == "PATCH" && call["url"].end_with?("/work_packages/#{work_package.id}")
    end

    expect(form_calls).to be_present
    expect(patches.size).to eq 1
    # The projection decides whether the change may be written at all, so it is asked before anything is.
    expect(requests.index(form_calls.last)).to be < requests.index(patches.first)

    payload = JSON.parse(patches.first["body"])
    # Compared with the body the Angular view sent, held by the fixture, rather than with a member list restated
    # here: a member added or dropped is a difference from that record and nothing else.
    expect(payload.keys).to match_array golden.keys
    # The middle of the Friday-to-Sunday bar landed on Tuesday, so the bar starts on Monday and keeps the three
    # days it spans.
    expect(payload["startDate"]).to eq (target - 1.day).iso8601
    expect(payload["duration"]).to eq duration

    page.refresh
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
    expect_calendar_ready

    expect(page).to have_css(".fc-event", text: work_package.subject, wait: 20)
    expect(work_package.reload).to have_attributes(due_date: target, start_date: current_start)

    expect_no_csp_violation
  end

  it "opens the Rails split view inside the turbo frame without leaving the calendar" do
    split_view = Pages::PrimerizedSplitWorkPackage.new(work_package, project)

    # The marker is what tells a frame visit from a full page load: the frame's markup is fetched into the
    # document already on screen, so a value held in its JavaScript context survives, while a full load starts
    # a new context and drops it. It is needed because `CalendarsController#split_view` renders `:show` for a
    # request that is not a frame request, so a full load would re-create the element, the path and the split
    # view every assertion below looks for.
    document_id = SecureRandom.hex(8)
    page.execute_script("window.__opCalendarDocumentId = arguments[0]", document_id)

    wait_for_turbo_frame(frame: "content-bodyRight", wait: 20) do
      calendar.event(work_package).click
    end

    expect(page).to have_current_path(
      "/projects/#{project.identifier}/calendars/#{saved_query.id}/details/#{work_package.id}",
      ignore_query: true,
      wait: 20
    )
    split_view.expect_open
    # Rails rendered the split view into the frame, and the document that holds the calendar is the one it
    # was rendered into: the frame load fired and the page did not reload around it.
    expect(page).to have_css("op-react-calendar-view[data-controller='react--calendar']")
    expect(page.evaluate_script("window.__opCalendarDocumentId")).to eq document_id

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
  # branch -- which one appears also changes once the query document has answered, because the chrome renders
  # the label only while the view is not editable and the field once it is. That is what makes the title
  # arrive later than the calendar itself, so it is given the same budget as every assertion around it.
  #
  # `Pages::Calendar#expect_title` cannot be the oracle here: it asserts `.editable-toolbar-title--fixed`
  # alone, so it would fail on the page that renders the field instead.
  def expect_toolbar_titled(name)
    page.document.synchronize(20) do
      title = page.first(".editable-toolbar-title--fixed, input[name='editable-toolbar-title']", visible: :all)
      raise Capybara::ExpectationNotMet, "The toolbar renders no title" if title.nil?

      shown = title[:value] || title.text
      unless shown.strip == name
        raise Capybara::ExpectationNotMet, "The toolbar title reads #{shown.strip.inspect}, not #{name.inspect}"
      end
    end
  end

  # Registers the probes every example reads, as a script the browser runs in each new document before that
  # document's own scripts do. The timing is the point: a content security policy violation raised while the
  # page parses, and while the lazily loaded `react--calendar` chunk injects FullCalendar's stylesheet and
  # pulls in its `data:` icon font, is exactly the risk this probe exists for, and a listener attached from
  # the page after the navigation would never see it.
  #
  # The script creates three lists on the window -- the violations raised in the document, the console errors
  # that report them, and every request the document issued. It runs once per document, so a `page.refresh`
  # starts all three empty without the example doing anything.
  def install_document_probe
    browser = page.driver.browser
    # The Page domain is enabled explicitly so the registration does not depend on another feature having
    # enabled it first.
    browser.execute_cdp("Page.enable")
    document_probe[:identifier] = browser.execute_cdp("Page.addScriptToEvaluateOnNewDocument",
                                                      source: document_probe_script)["identifier"]
  end

  # A registration outlives the example on the driver's page, so it is removed rather than left to the next
  # one: the teardown mirrors the setup.
  def remove_document_probe
    return if document_probe[:identifier].nil?

    page.driver.browser.execute_cdp("Page.removeScriptToEvaluateOnNewDocument",
                                    identifier: document_probe[:identifier])
    document_probe[:identifier] = nil
  end

  # The console wrapper records the messages that report a policy violation and passes every other call on,
  # and the request log returns the promise the original `fetch` gave, so the page behaves exactly as it does
  # without either of them.
  def document_probe_script
    <<~JS
      window.__opCalendarCspViolations = [];
      window.__opCalendarCspConsoleErrors = [];
      window.__opCalendarRequests = [];

      document.addEventListener("securitypolicyviolation", (event) => {
        window.__opCalendarCspViolations.push({
          directive: event.violatedDirective,
          blockedURI: event.blockedURI
        });
      });

      const originalConsoleError = console.error;
      console.error = function (...args) {
        const message = args.map((arg) => String(arg)).join(" ");
        if (/content security policy/i.test(message)) {
          window.__opCalendarCspConsoleErrors.push(message);
        }
        return originalConsoleError.apply(this, args);
      };

      const originalFetch = window.fetch;
      window.fetch = function (...args) {
        const [input, init] = args;
        const request = init || {};
        window.__opCalendarRequests.push({
          method: String(request.method || (input && input.method) || "GET").toUpperCase(),
          url: typeof input === "string" ? input : String((input && input.url) || input),
          body: typeof request.body === "string" ? request.body : null
        });
        return originalFetch.apply(window, args);
      };
    JS
  end

  # Read from the document rather than from driver logs: the Cuprite driver exposes none, and this spec runs
  # in Chrome through Selenium for its real-browser drag and resize.
  def expect_no_csp_violation
    violations = page.evaluate_script("window.__opCalendarCspViolations")
    console_errors = page.evaluate_script("window.__opCalendarCspConsoleErrors")

    # The document script creates both lists itself, so an absent one is the probe having failed to run, and
    # is reported as that rather than reading as a document that raised nothing.
    expect(violations).to be_an(Array), "The content security policy probe did not run in this document"
    expect(violations).to be_empty
    expect(console_errors).to be_an(Array), "The content security policy probe did not run in this document"
    expect(console_errors).to be_empty
  end
end
