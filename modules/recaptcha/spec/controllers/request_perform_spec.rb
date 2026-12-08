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
    before { Recaptcha.with_configuration(skip_verify_env: []) { get :perform } }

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

      it "renders only the recaptcha gem's inline bootstrap script" do
        expect(response.body).not_to include("function submitRecaptchaForm")
        expect(response.body).not_to include("function submitTurnstileForm")
        expect(response.body).not_to include("window.onloadTurnstileCallback")
        # The recaptcha gem renders its own nonced inline bootstrap script for v3
        # (grecaptcha.execute().then(...) -> submitRecaptchaForm(id, token)); it must survive the change,
        # which is why recaptcha_v3 keeps its nonce. A blanket "no src-less script" assertion would fail
        # for that legitimate reason and invite removing the nonce.
        expect(inline_scripts.size).to eq(1)
        expect(inline_scripts.first[:nonce]).to eq(request_nonce)
        expect(inline_scripts.map(&:text)).to all(include("executeRecaptchaForLogin"))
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
        expect(loader[:src]).to include("onload=onloadTurnstileCallback")
        expect(loader[:nonce]).to be_present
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
  end
end
