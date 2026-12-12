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

# The hosts the captcha vendors serve their widgets and verification endpoints
# from. A captcha service appends them to frame-src, style-src or connect-src only,
# so none of them may reach script-src whatever form the source is written in.
CAPTCHA_VENDOR_HOSTS = %w[recaptcha.net gstatic.com hcaptcha.com cloudflare.com].freeze

RSpec.describe "Recaptcha challenge",
               :js,
               with_settings: {
                 plugin_openproject_recaptcha: {
                   "recaptcha_type" => "v2",
                   "website_key" => "A",
                   "secret_key" => "B"
                 }
               } do
  include CspHelper

  # The recaptcha gem treats a response shorter than its `response_minimum`
  # (100 characters) as bogus and refuses to verify it, so the fixed token is a
  # repetition of the one placeholder this spec may use.
  let(:captcha_token) { "test-token" * 20 }
  let(:user_password) { "bob!" * 4 }
  let(:user) do
    create(:user,
           admin: false,
           first_login: false,
           login: "bob",
           password: user_password,
           password_confirmation: user_password)
  end

  # Per-example record of what the CDP helpers below install, kept here because
  # a helper cannot hand a value to the `after` hook that has to undo it.
  let(:cdp_state) { {} }

  # The challenge page is reachable only through the real stage flow: the
  # controller reads `session[:authenticated_user_id]`, which the login POST sets
  # and no session stubbing does.
  def log_in_to_the_captcha_stage
    login_with(user.login, user_password)
    wait_for_network_idle if using_cuprite?
    expect(page).to have_current_path(recaptcha_request_path)
  end

  # Stimulus imports the captcha controller lazily once it discovers the form's
  # data-controller attribute, so a callback the vendor calls by name only exists
  # after that chunk has been fetched.
  def wait_for_captcha_callback(name)
    wait_for { page.evaluate_script("typeof window.#{name}") }.to eq "function"
  end

  # Only the vendor's own callback is driven from script: the challenge itself
  # cannot be solved in a browser, so the token it would hand over is passed in.
  # reCAPTCHA v3 calls that callback with the id of the field to fill before the
  # token, so the arguments a variant passes are the caller's to name.
  def submit_token_through(callback, callback_arguments = [captcha_token])
    literals = callback_arguments.map { |argument| "'#{argument}'" }.join(", ")
    page.execute_script("window.#{callback}(#{literals})")
    wait_for_network_idle
    expect(page).to have_no_css("#submit_captcha")
  end

  # The browser must never reach a captcha vendor, so the widget scripts and the
  # verification endpoints are blocked before the first navigation. The block is a
  # CDP command rather than Ferrum's `network.blacklist=` because Ferrum aborts an
  # intercepted script load in a way Chrome reports as a `script-src-elem`
  # violation, which would read as a policy regression even though the loader's
  # nonce does match the nonce of the served policy.
  def block_captcha_vendor_requests
    browser_page = page.driver.browser.page
    browser_page.command("Network.enable")
    browser_page.command("Network.setBlockedURLs",
                         urls: ["*recaptcha/api*", "*hcaptcha.com*", "*challenges.cloudflare.com*"])
  end

  # Records every content security policy violation of the document the challenge
  # page is rendered in, starting before any script of that page runs. The
  # registration uses the CDP command through the Cuprite page, as
  # spec/support/pages/work_packages/work_packages_table.rb does for
  # `Input.dispatchKeyEvent`; Ferrum enables the Page domain for its own
  # subscriptions and it is enabled explicitly here so the registration cannot
  # depend on that.
  def watch_content_security_policy_violations
    browser_page = page.driver.browser.page
    browser_page.command("Page.enable")
    cdp_state[:csp_listener] =
      browser_page.command("Page.addScriptToEvaluateOnNewDocument",
                           source: content_security_policy_listener)["identifier"]
  end

  # Undoes the CDP state the two helpers above install. Without it the URL
  # blocklist and the injected document script would outlive the example, and
  # correctness would rest on Capybara replacing the CDP page between examples
  # rather than on the spec.
  def restore_cdp_state
    browser_page = page.driver.browser.page

    if cdp_state[:csp_listener]
      browser_page.command("Page.removeScriptToEvaluateOnNewDocument",
                           identifier: cdp_state[:csp_listener])
    end

    browser_page.command("Network.setBlockedURLs", urls: [])
  end

  def content_security_policy_listener
    <<~JS
      window.__cspViolations = [];
      document.addEventListener("securitypolicyviolation", function (event) {
        window.__cspViolations.push(event.violatedDirective + " " + event.blockedURI);
      });
    JS
  end

  # The host a content security policy source allows, with the 'self' and
  # 'nonce-...' keywords and any scheme ignored. Parsed by hand because a source
  # may be scheme-less (js.chargebee.com), a wildcard (https://*.chargebee.com)
  # that URI.parse refuses, or a path-scoped source that an exact-string
  # comparison against the bare host would miss.
  def csp_source_host(source)
    return if source.start_with?("'")

    source.sub(%r{\A[a-z][a-z0-9+.-]*://}i, "").split("/").first.to_s.split(":").first.to_s.downcase
  end

  def captcha_vendor_host?(host)
    CAPTCHA_VENDOR_HOSTS.any? { |vendor| host == vendor || host.end_with?(".#{vendor}") }
  end

  def script_src_captcha_vendor_hosts(csp)
    Array(csp["script-src"]).filter_map { |source| csp_source_host(source) }
                           .select { |host| captcha_vendor_host?(host) }
  end

  describe "the served challenge page" do
    context "with recaptcha_type v2", js: false do
      it "allows the recaptcha frame sources without widening the script sources" do
        log_in_to_the_captcha_stage

        csp = parse_csp(page.response_headers["content-security-policy"])

        expect(Array(csp["frame-src"])).to include("https://www.recaptcha.net/recaptcha/")
        expect(Array(csp["frame-src"])).to include("https://www.gstatic.com/recaptcha/")
        # The widget script is admitted by its nonce, so no form of a recaptcha.net
        # or gstatic.com source may appear in script-src.
        expect(script_src_captcha_vendor_hosts(csp)).to be_empty
      end

      it "wires the captcha controller with the site key and the captcha type" do
        log_in_to_the_captcha_stage

        expect(page).to have_css(
          "#submit_captcha[data-controller='recaptcha--perform']" \
          "[data-recaptcha--perform-site-key-value='A']" \
          "[data-recaptcha--perform-captcha-type-value='v2']"
        )
      end
    end

    context "with recaptcha_type turnstile",
            js: false,
            with_settings: {
              plugin_openproject_recaptcha: {
                "recaptcha_type" => "turnstile",
                "website_key" => "A",
                "secret_key" => "B"
              }
            } do
      it "allows the turnstile sources without widening the script sources" do
        log_in_to_the_captcha_stage

        csp = parse_csp(page.response_headers["content-security-policy"])

        expect(Array(csp["frame-src"])).to include("https://challenges.cloudflare.com")
        expect(Array(csp["style-src"])).to include("https://challenges.cloudflare.com")
        expect(Array(csp["connect-src"])).to include("https://challenges.cloudflare.com")
        expect(script_src_captcha_vendor_hosts(csp)).to be_empty
      end

      it "wires the captcha controller and renders the turnstile container" do
        log_in_to_the_captcha_stage

        expect(page).to have_css(
          "#submit_captcha[data-controller='recaptcha--perform']" \
          "[data-recaptcha--perform-site-key-value='A']" \
          "[data-recaptcha--perform-captcha-type-value='turnstile']"
        )
        expect(page).to have_css("#turnstile-container")
      end
    end
  end

  describe "solving the challenge" do
    before do
      block_captcha_vendor_requests
      watch_content_security_policy_violations
    end

    after { restore_cdp_state }

    it "hands a solved recaptcha token to the server side verification", :webmock do
      siteverify = %r{/recaptcha/api/siteverify}
      stub_request(:get, siteverify)
        .with(query: hash_including("response" => captcha_token))
        .to_return(status: 200,
                   body: { success: true }.to_json,
                   headers: { "Content-Type" => "application/json" })

      log_in_to_the_captcha_stage

      expect(page).to have_css(
        "#submit_captcha[data-controller='recaptcha--perform']" \
        "[data-recaptcha--perform-site-key-value='A']" \
        "[data-recaptcha--perform-captcha-type-value='v2']"
      )
      wait_for_captcha_callback("submitRecaptchaForm")

      # A missing listener leaves the array undefined, which `eq []` refuses, so
      # this asserts the registration as much as it asserts a violation-free page.
      expect(page.evaluate_script("window.__cspViolations")).to eq []

      # The gem verifies with a GET whose query carries the token and the secret,
      # and the verification only happens at all outside its `skip_verify_env`
      # (%w[test cucumber] by default). Lifting that short-circuit for the duration
      # of the submission is what makes the token's arrival observable.
      Recaptcha.with_configuration(skip_verify_env: []) do
        submit_token_through("submitRecaptchaForm")
      end

      verified = a_request(:get, siteverify).with(query: hash_including("response" => captcha_token))
      expect(verified).to have_been_made.once
      expect(Recaptcha::Entry.find_by(user_id: user.id)&.version).to eq 2
    end

    context "with recaptcha_type turnstile",
            with_settings: {
              plugin_openproject_recaptcha: {
                "recaptcha_type" => "turnstile",
                "website_key" => "A",
                "secret_key" => "B"
              }
            } do
      it "renders the widget and hands its token to the server side verification", :webmock do
        siteverify = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
        stub_request(:post, siteverify)
          .to_return(status: 200,
                     body: { success: true }.to_json,
                     headers: { "Content-Type" => "application/json" })

        log_in_to_the_captcha_stage

        expect(page).to have_css(
          "#submit_captcha[data-controller='recaptcha--perform']" \
          "[data-recaptcha--perform-captcha-type-value='turnstile']"
        )
        expect(page).to have_css("#turnstile-container")
        expect(page).to have_css("input[type='hidden'][name='turnstile-response']", visible: :all)
        wait_for_captcha_callback("onloadTurnstileCallback")

        # The api.js loader is aborted, so the vendor API is stood in for here and
        # the callback the loader would fire on arrival is fired by hand: this is
        # the only step of the Turnstile flow a browser cannot perform offline.
        page.execute_script(<<~JS)
          window.turnstile = { render: function (selector, options) {
            window.__turnstileCall = { selector: selector, options: options };
          } };
          window.onloadTurnstileCallback();
        JS

        rendered = page.evaluate_script("window.__turnstileCall")
        expect(rendered).to be_present
        expect(rendered["selector"]).to eq "#turnstile-container"
        expect(rendered["options"]["sitekey"]).to eq "A"
        expect(page.evaluate_script("window.__cspViolations")).to eq []

        submit_token_through("submitTurnstileForm")

        expect(a_request(:post, siteverify).with(body: /response=#{captcha_token}/)).to have_been_made.once
        expect(Recaptcha::Entry.find_by(user_id: user.id)&.version).to eq 99
      end
    end

    context "with recaptcha_type v3",
            with_settings: {
              plugin_openproject_recaptcha: {
                "recaptcha_type" => "v3",
                "website_key" => "A",
                "secret_key" => "B"
              }
            } do
      it "fills the field the gem's bootstrap names and hands the token to the server side verification", :webmock do
        siteverify = %r{/recaptcha/api/siteverify}
        # The controller verifies with `action: "login"`, and a reply only counts as
        # a success when the action it carries is that one, so the action is part of
        # the stubbed reply.
        stub_request(:get, siteverify)
          .with(query: hash_including("response" => captcha_token))
          .to_return(status: 200,
                     body: { success: true, action: "login", score: 0.9 }.to_json,
                     headers: { "Content-Type" => "application/json" })

        log_in_to_the_captcha_stage

        expect(page).to have_css(
          "#submit_captcha[data-controller='recaptcha--perform']" \
          "[data-recaptcha--perform-captcha-type-value='v3']"
        )
        # The gem derives this id and name from `action: "login"` and renders the
        # field even where this environment omits its script and sitekey, so it is
        # the real hand-over target of the two-argument callback.
        expect(page).to have_css(
          "input[type='hidden']#g-recaptcha-response-data-login" \
          "[name='g-recaptcha-response-data[login]']",
          visible: :all
        )
        wait_for_captcha_callback("submitRecaptchaForm")

        expect(page.evaluate_script("window.__cspViolations")).to eq []

        Recaptcha.with_configuration(skip_verify_env: []) do
          submit_token_through("submitRecaptchaForm", ["g-recaptcha-response-data-login", captcha_token])
        end

        verified = a_request(:get, siteverify).with(query: hash_including("response" => captcha_token))
        expect(verified).to have_been_made.once
        expect(Recaptcha::Entry.find_by(user_id: user.id)&.version).to eq 3
      end
    end

    context "with recaptcha_type hcaptcha",
            with_settings: {
              plugin_openproject_recaptcha: {
                "recaptcha_type" => "hcaptcha",
                "website_key" => "A",
                "secret_key" => "B"
              }
            } do
      it "hands a solved hcaptcha token to the server side verification", :webmock do
        # The module points the gem's verify_url at hCaptcha for this type, and the
        # gem verifies with a GET whose query carries the token.
        siteverify = "https://hcaptcha.com/siteverify"
        stub_request(:get, siteverify)
          .with(query: hash_including("response" => captcha_token))
          .to_return(status: 200,
                     body: { success: true }.to_json,
                     headers: { "Content-Type" => "application/json" })

        log_in_to_the_captcha_stage

        expect(page).to have_css(
          "#submit_captcha[data-controller='recaptcha--perform']" \
          "[data-recaptcha--perform-captcha-type-value='hcaptcha']"
        )
        # The view's hidden input carries no id, so the controller reaches it
        # through its getElementsByName fallback rather than by id.
        expect(page).to have_css("input[type='hidden'][name='g-recaptcha-response']", visible: :all)
        wait_for_captcha_callback("submitRecaptchaForm")

        expect(page.evaluate_script("window.__cspViolations")).to eq []

        Recaptcha.with_configuration(skip_verify_env: []) do
          submit_token_through("submitRecaptchaForm")
        end

        verified = a_request(:get, siteverify).with(query: hash_including("response" => captcha_token))
        expect(verified).to have_been_made.once
        expect(Recaptcha::Entry.find_by(user_id: user.id)&.version).to eq 2
      end
    end
  end
end
