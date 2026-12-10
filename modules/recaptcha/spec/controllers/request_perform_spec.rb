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

RSpec.describe Recaptcha::RequestController, "perform" do # rubocop:disable RSpec/SpecFilePathFormat
  render_views

  let(:user) { create(:user) }
  let(:captcha_type) { "v2" }

  include_context "with settings" do
    let(:settings) do
      {
        plugin_openproject_recaptcha: {
          "recaptcha_type" => captcha_type,
          "website_key" => "A",
          "secret_key" => "B"
        }
      }
    end
  end

  before do
    login_as user

    session[:authenticated_user_id] = user.id
    session[:stage_secrets] = { recaptcha: "asdf" }
  end

  describe "GET perform" do
    let(:page_html) { Capybara.string(response.body) }
    # Scoped to #login-form on purpose: the layout emits its own nonced inline scripts
    # (app/views/layouts/base.html.erb), which no captcha variant is responsible for.
    let(:inline_scripts) { page_html.all("#login-form script:not([src])", visible: :all) }
    let(:request_nonce) { response.request.content_security_policy_nonce }

    # The recaptcha gem omits the widget script and its data attributes when the environment is
    # listed in its skip_verify_env (%w[test cucumber] by default). Rendering with that skip
    # lifted is what a non-test environment renders, so these examples observe the real contract.
    # The key the gem itself resolves (from RECAPTCHA_SITE_KEY in a deployed process) is pinned
    # per example, so an environment variable cannot decide what the page renders.
    let(:configuration_site_key) { nil }

    before do
      Recaptcha.with_configuration(skip_verify_env: [], site_key: configuration_site_key) { get :perform }
    end

    context "with recaptcha_type v2" do
      it "renders the challenge form" do
        expect(response).to be_successful
        expect(response).to render_template "recaptcha/request/perform"
        expect(page_html).to have_css("form#submit_captcha")
        expect(page_html).to have_css(
          "form#submit_captcha input[type='hidden'][name='g-recaptcha-response']", visible: :all
        )
        expect(page_html).to have_css(
          "form#submit_captcha .g-recaptcha[data-sitekey='A'][data-callback='submitRecaptchaForm']"
        )
        expect(page_html).to have_css("script[src*='recaptcha/api.js']", visible: :all)

        # recaptcha.net is added to frame-src only, so the nonce is the sole thing admitting this script.
        script = page_html.find("script[src*='recaptcha/api.js']", visible: :all)
        expect(script[:nonce]).to eq(request_nonce)
      end

      it "wires the recaptcha perform controller" do
        expect(page_html).to have_css(
          "form#submit_captcha[data-controller='recaptcha--perform']" \
          "[data-recaptcha--perform-site-key-value='A']" \
          "[data-recaptcha--perform-captcha-type-value='v2']"
        )
      end

      it "renders no inline captcha script" do
        expect(response.body).not_to include("function submitRecaptchaForm")
        expect(response.body).not_to include("function submitTurnstileForm")
        expect(response.body).not_to include("window.onloadTurnstileCallback")
        expect(inline_scripts).to be_empty
      end
    end

    context "with recaptcha_type v3" do
      let(:captcha_type) { "v3" }

      it "renders the challenge form" do
        expect(response).to be_successful
        expect(response).to render_template "recaptcha/request/perform"
        expect(page_html).to have_css("form#submit_captcha")
        expect(page_html).to have_css("script[src*='render=A']", visible: :all)
        expect(page_html).to have_css(
          "form#submit_captcha input[type='hidden'][name^='g-recaptcha-response-data']", visible: :all
        )
        expect(page_html).to have_css("#submit_captcha p", text: I18n.t("recaptcha.button_please_wait"))

        script = page_html.find("script[src*='render=A']", visible: :all)
        expect(script[:nonce]).to eq(request_nonce)
      end

      it "wires the recaptcha perform controller" do
        expect(page_html).to have_css(
          "form#submit_captcha[data-controller='recaptcha--perform']" \
          "[data-recaptcha--perform-site-key-value='A']" \
          "[data-recaptcha--perform-captcha-type-value='v3']"
        )
      end

      it "renders the recaptcha gem's bootstrap script and the page's own callback definition" do
        expect(response.body).not_to include("function submitTurnstileForm")
        expect(response.body).not_to include("window.onloadTurnstileCallback")
        # A v3 page carries two src-less scripts, and both are admitted by this response's nonce. The gem
        # renders one of them itself (grecaptcha.execute().then(...) -> submitRecaptchaForm(id, token)) and
        # starts it while the page is parsed, which is why recaptcha_v3 keeps its nonce. The page renders the
        # other, which defines submitRecaptchaForm: the gem calls that name as soon as the vendor hands back a
        # token, and the controller that installs the same name is fetched on demand, so the name has to be in
        # the page for a token that arrives before the controller connects.
        expect(inline_scripts.size).to eq(2)
        expect(inline_scripts.to_a.pluck(:nonce)).to all(eq(request_nonce))
        texts = inline_scripts.map(&:text)
        expect(texts.count { |text| text.include?("executeRecaptchaForLogin") }).to eq(1)
        expect(texts.count { |text| text.include?("function submitRecaptchaForm") }).to eq(1)
      end
    end

    context "with recaptcha_type hcaptcha" do
      let(:captcha_type) { "hcaptcha" }

      it "renders the challenge form" do
        expect(response).to be_successful
        expect(response).to render_template "recaptcha/request/perform"
        expect(page_html).to have_css("form#submit_captcha")
        expect(page_html).to have_css(
          "form#submit_captcha input[type='hidden'][name='g-recaptcha-response']", visible: :all
        )
        expect(page_html).to have_css(
          "form#submit_captcha .g-recaptcha[data-sitekey='A'][data-callback='submitRecaptchaForm']"
        )
        expect(page_html).to have_css("script[src*='hcaptcha.com']", visible: :all)
      end

      it "wires the recaptcha perform controller" do
        expect(page_html).to have_css(
          "form#submit_captcha[data-controller='recaptcha--perform']" \
          "[data-recaptcha--perform-site-key-value='A']" \
          "[data-recaptcha--perform-captcha-type-value='hcaptcha']"
        )
      end

      it "renders no inline captcha script" do
        expect(response.body).not_to include("function submitRecaptchaForm")
        expect(response.body).not_to include("function submitTurnstileForm")
        expect(response.body).not_to include("window.onloadTurnstileCallback")
        expect(inline_scripts).to be_empty
      end
    end

    context "with recaptcha_type turnstile" do
      let(:captcha_type) { "turnstile" }

      it "renders the challenge form" do
        expect(response).to be_successful
        expect(response).to render_template "recaptcha/request/perform"
        expect(page_html).to have_css("form#submit_captcha")
        expect(page_html).to have_css(
          "form#submit_captcha input[type='hidden'][name='turnstile-response']", visible: :all
        )
        expect(page_html).to have_css("#turnstile-container")

        loader = page_html.find(
          "script[src*='challenges.cloudflare.com/turnstile/v0/api.js']", visible: :all
        )
        expect(loader[:src]).to include("challenges.cloudflare.com/turnstile/v0/api.js")
        # No onload hint: the loader runs while the page parses, before the controller Stimulus loads on
        # demand exists, so a callback name promised here could only be looked up before it is defined. The
        # controller initialises the widget from the loader's own load event instead.
        expect(loader[:src]).not_to include("onload")
        expect(loader[:nonce]).to be_present
      end

      # challenges.cloudflare.com is never in script-src, so the loader is admitted by this response's
      # nonce alone. The early-hint Link header Rails adds to a plain include carries no nonce, so the
      # browser blocks that preload and reports a CSP violation on every load. The include must not
      # emit the hint, and the element that does execute must keep its nonce.
      it "emits no preload hint for the vendor loader it admits by nonce only" do
        expect(response.headers["Link"].to_s).not_to include("challenges.cloudflare.com")

        loader = page_html.find(
          "script[src*='challenges.cloudflare.com/turnstile/v0/api.js']", visible: :all
        )
        expect(loader[:nonce]).to eq(request_nonce)
      end

      it "wires the recaptcha perform controller" do
        expect(page_html).to have_css(
          "form#submit_captcha[data-controller='recaptcha--perform']" \
          "[data-recaptcha--perform-site-key-value='A']" \
          "[data-recaptcha--perform-captcha-type-value='turnstile']"
        )
      end

      it "renders no inline captcha script" do
        expect(response.body).not_to include("function submitRecaptchaForm")
        expect(response.body).not_to include("function submitTurnstileForm")
        expect(response.body).not_to include("window.onloadTurnstileCallback")
        expect(inline_scripts).to be_empty
      end
    end

    # The form is rendered from the settings as they are held, whatever the captcha type and whatever
    # the website key. An unusable configuration therefore renders the same hooks as a usable one and
    # leaves the refusal to the vendor helper or the widget, which is what the pre-change view did.
    context "when the settings hold no website key" do
      let(:configuration_site_key) { "GEM-CONFIGURED-SITE-KEY" }
      let(:settings) do
        {
          plugin_openproject_recaptcha: {
            "recaptcha_type" => captcha_type,
            "secret_key" => "B"
          }
        }
      end

      # The view hands the setting over untouched, so the key the widget renders is the one the gem
      # resolves for itself, and none is copied into the controller value.
      it "renders the challenge form on the key the gem resolves" do
        expect(response).to be_successful
        expect(response).to render_template "recaptcha/request/perform"
        expect(page_html).to have_css(
          "form#submit_captcha[data-controller='recaptcha--perform']" \
          "[data-recaptcha--perform-captcha-type-value='v2']"
        )
        expect(page_html).to have_no_css("[data-recaptcha--perform-site-key-value]")
        expect(page_html).to have_css(
          "form#submit_captcha input[type='hidden'][name='g-recaptcha-response']", visible: :all
        )
        expect(page_html).to have_css(
          "form#submit_captcha .g-recaptcha[data-sitekey='GEM-CONFIGURED-SITE-KEY']"
        )
        expect(page_html).to have_no_css("#login-form p", text: I18n.t("recaptcha.error_captcha"))
      end
    end

    context "when the website key is blank" do
      let(:settings) do
        {
          plugin_openproject_recaptcha: {
            "recaptcha_type" => captcha_type,
            "website_key" => "",
            "secret_key" => "B"
          }
        }
      end

      it "renders the challenge form on the blank key it is given" do
        expect(response).to be_successful
        expect(response).to render_template "recaptcha/request/perform"
        expect(page_html).to have_css(
          "form#submit_captcha[data-controller='recaptcha--perform']" \
          "[data-recaptcha--perform-site-key-value='']" \
          "[data-recaptcha--perform-captcha-type-value='v2']"
        )
        expect(page_html).to have_css(
          "form#submit_captcha input[type='hidden'][name='g-recaptcha-response']", visible: :all
        )
        expect(page_html).to have_css("form#submit_captcha .g-recaptcha[data-sitekey='']")
        expect(page_html).to have_no_css("#login-form p", text: I18n.t("recaptcha.error_captcha"))
      end
    end

    context "when the captcha type is not recognised" do
      let(:captcha_type) { "v4" }

      # No branch of the view matches, so the form renders with its controller hooks alone: the
      # widget, its hidden input and the vendor script are all absent.
      it "renders the challenge form without a widget or a vendor script" do
        expect(response).to be_successful
        expect(response).to render_template "recaptcha/request/perform"
        expect(page_html).to have_css(
          "form#submit_captcha[data-controller='recaptcha--perform']" \
          "[data-recaptcha--perform-site-key-value='A']" \
          "[data-recaptcha--perform-captcha-type-value='v4']"
        )
        expect(page_html).to have_no_css("form#submit_captcha input[type='hidden']", visible: :all)
        expect(page_html).to have_no_css("#turnstile-container")
        expect(page_html).to have_no_css("#login-form script[src]", visible: :all)
        expect(page_html).to have_no_css("#login-form p", text: I18n.t("recaptcha.error_captcha"))
      end
    end

    context "when the website key contains markup" do
      let(:markup_key) { "\"><script>alert(1)</script><img src=x onerror=alert(1)>" }
      let(:settings) do
        {
          plugin_openproject_recaptcha: {
            "recaptcha_type" => captcha_type,
            "website_key" => markup_key,
            "secret_key" => "B"
          }
        }
      end

      # The widget helper interpolates the key into the tag it builds, so the view escapes the value it
      # hands over: the key reaches the page as an attribute value and never as markup.
      it "renders the key as text rather than as markup" do
        expect(response).to be_successful
        expect(page_html).to have_css("form#submit_captcha[data-controller='recaptcha--perform']")
        expect(response.body).not_to include("<script>alert(1)</script>")
        expect(response.body).not_to include("<img src=x onerror")
        expect(page_html).to have_no_css("#login-form img", visible: :all)
        expect(page_html).to have_no_css("#login-form script:not([src])", visible: :all)
        expect(page_html.find("form#submit_captcha")[:"data-recaptcha--perform-site-key-value"]).to eq(markup_key)
        expect(page_html.find("form#submit_captcha .g-recaptcha")[:"data-sitekey"]).to eq(markup_key)
      end
    end
  end
end
