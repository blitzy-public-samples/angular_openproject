//-- copyright
// OpenProject is an open source project management software.
// Copyright (C) the OpenProject GmbH
//
// This program is free software; you can redistribute it and/or
// modify it under the terms of the GNU General Public License version 3.
//
// OpenProject is a fork of ChiliProject, which is a fork of Redmine. The copyright follows:
// Copyright (C) 2006-2013 Jean-Philippe Lang
// Copyright (C) 2010-2013 the ChiliProject Team
//
// This program is free software; you can redistribute it and/or
// modify it under the terms of the GNU General Public License
// as published by the Free Software Foundation; either version 2
// of the License, or (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program. If not, see <https://www.gnu.org/licenses/>.
//
// See COPYRIGHT and LICENSE files for more details.
//++

import { Controller } from '@hotwired/stimulus';

const CAPTCHA_TYPE_V3 = 'v3';
const CAPTCHA_TYPE_TURNSTILE = 'turnstile';
const RECAPTCHA_TOKEN_FIELD = 'g-recaptcha-response';
const TURNSTILE_TOKEN_FIELD = 'turnstile-response';
const TURNSTILE_CONTAINER_ID = 'turnstile-container';
const CAPTCHA_FORM_ID = 'submit_captcha';
const V3_TOKEN_FIELD_ID_PREFIX = 'g-recaptcha-response-data-';

/**
 * Logged when reCAPTCHA v3's flow cannot be restarted. The text is static on
 * purpose: no token, key, field name or URL is ever interpolated into a log.
 */
const V3_REARM_ERROR = 'recaptcha--perform: the reCAPTCHA v3 flow could not be restarted, so the captcha response was not submitted.';

/**
 * A captcha response field, as far as this controller is concerned: reCAPTCHA v2
 * injects a textarea of its own, the Rails views render hidden inputs, and every
 * one of them is only ever written to.
 */
interface TokenField {
  value:string;
}

/**
 * The part of Cloudflare Turnstile's loader this controller drives. Only what is
 * called here is declared, so the widget cannot be driven in a way the vendor's
 * own documentation does not describe.
 */
interface TurnstileApi {
  render:(container:string, options:{ sitekey:string; callback:(token:string) => void }) => string | undefined;
}

declare global {
  interface Window {
    submitRecaptchaForm?:(first:string, second?:string) => void;
    executeRecaptchaForLogin?:() => void;
    submitTurnstileForm?:(token:string) => void;
    onloadTurnstileCallback?:() => void;
    turnstile?:TurnstileApi;
  }
}

function isTokenField(element:Element | null):element is Element & TokenField {
  return element !== null && 'value' in element;
}

/**
 * The global callbacks the captcha vendors call by name on the captcha
 * verification page. reCAPTCHA v2 and hCaptcha reach `submitRecaptchaForm`
 * through the `data-callback` attribute of their widget, reCAPTCHA v3 and
 * Turnstile through a script the vendor emits itself, so the names and their
 * arities are fixed by the vendors and cannot be chosen here.
 *
 * Stimulus loads this controller lazily, from the `data-controller` attribute of
 * the form it is attached to, so a vendor can call one of these names before
 * `connect()` has run. The global has to exist before the vendor's call can
 * arrive, which is why the one variant that starts its flow during parsing,
 * reCAPTCHA v3, is re-armed from `connect()` instead of being left to the vendor
 * alone.
 */
export default class RecaptchaPerformController extends Controller<HTMLFormElement> {
  static values = {
    siteKey: String,
    captchaType: String,
  };

  declare readonly siteKeyValue:string;

  declare readonly captchaTypeValue:string;

  private turnstileRendered = false;

  private formSubmitted = false;

  /**
   * The Turnstile widget keeps the callback it was rendered with, so that
   * callback is bound to this instance and stays the same function for the
   * widget's lifetime: one that survives a disconnect still reaches the
   * controller it was rendered by.
   */
  private readonly submitTurnstile = (token:string) => {
    this.fillAndSubmit(this.findFieldByName(TURNSTILE_TOKEN_FIELD), token);
  };

  connect() {
    this.formSubmitted = false;

    window.submitRecaptchaForm = (first:string, second?:string) => { this.fillRecaptchaResponse(first, second); };
    window.submitTurnstileForm = this.submitTurnstile;
    window.onloadTurnstileCallback = () => { this.renderTurnstile(); };

    if (this.captchaTypeValue === CAPTCHA_TYPE_V3) {
      this.rearmRecaptchaV3();
    }

    // The Turnstile loader runs with `onload=onloadTurnstileCallback`, so when
    // the script came from the cache the callback has already fired by the time
    // this controller connects and it will not fire again: rendering here is the
    // widget's only remaining chance. When the script is still loading the
    // callback renders it instead, and the guard keeps it to one rendering.
    if (this.captchaTypeValue === CAPTCHA_TYPE_TURNSTILE && window.turnstile) {
      this.renderTurnstile();
    }
  }

  disconnect() {
    delete window.submitRecaptchaForm;
    delete window.submitTurnstileForm;
    delete window.onloadTurnstileCallback;
    this.formSubmitted = false;
    // `turnstileRendered` is deliberately kept: a reconnect of the same form,
    // which a Turbo cache restore performs, must not render a second widget
    // beside the one the container already holds.
  }

  /**
   * reCAPTCHA v3 calls back with the id of the field to fill and then the token,
   * reCAPTCHA v2 and hCaptcha with the token alone. The captcha type the view
   * rendered decides which of the two shapes arrived. A call that carries a
   * second argument is a v3 call whatever the type says, which also covers a
   * view that carried no type at all.
   */
  private fillRecaptchaResponse(first:string, second?:string):void {
    if (this.captchaTypeValue === CAPTCHA_TYPE_V3 || second !== undefined) {
      this.fillAndSubmit(document.getElementById(first), second);
      return;
    }

    this.fillAndSubmit(this.findRecaptchaTokenField(), first);
  }

  /**
   * reCAPTCHA v2 injects an element carrying `#g-recaptcha-response`, while
   * hCaptcha only ever fills the named hidden field the view renders, so the id
   * is tried first and the name only when no element carries that id.
   */
  private findRecaptchaTokenField():Element | null {
    return document.getElementById(RECAPTCHA_TOKEN_FIELD) ?? this.findFieldByName(RECAPTCHA_TOKEN_FIELD);
  }

  private findFieldByName(name:string):Element | null {
    return document.getElementsByName(name).item(0);
  }

  /**
   * reCAPTCHA v3 is the one variant whose token arrives without the visitor
   * acting: the gem emits a nonced script that defines
   * `executeRecaptchaForLogin`, registers it with `grecaptcha.ready` and invokes
   * it while the page is still parsing, and the `.then` of that call invokes
   * `submitRecaptchaForm` by name. The promise can settle before this lazily
   * loaded controller connects, and the call then finds no global and throws,
   * leaving the field empty and the visitor on the please-wait paragraph. The gem
   * documents the function as callable again to reset the flow, so it is called
   * once more here, after the global it calls exists.
   *
   * A token that did arrive is left alone, and the field is found by the prefix
   * the gem builds its id from rather than by a hardcoded action, so a view
   * rendered with another action is recognised as well.
   */
  private rearmRecaptchaV3():void {
    if (this.hasV3Token()) {
      return;
    }

    const execute = window.executeRecaptchaForLogin;

    if (!execute) {
      // The gem's script never ran, so there is nothing to re-arm: only a blocked
      // or unreachable api.js gets here.
      console.error(V3_REARM_ERROR);
      return;
    }

    try {
      execute();
    } catch {
      // The vendor API is absent or refused the call; the page stays on its
      // please-wait paragraph, exactly as a blocked captcha leaves it.
      console.error(V3_REARM_ERROR);
    }
  }

  /**
   * The gem renders reCAPTCHA v3's response field as
   * `id="g-recaptcha-response-data-<dasherized action>"`, so its id prefix is
   * what tells the field apart from the one v2 and hCaptcha post under.
   */
  private hasV3Token():boolean {
    const field = document.querySelector(`input[id^="${V3_TOKEN_FIELD_ID_PREFIX}"]`);

    return isTokenField(field) && field.value !== '';
  }

  private fillAndSubmit(field:Element | null, token:string | undefined):void {
    if (!isTokenField(field) || token === undefined) {
      console.error('recaptcha--perform: the captcha response field or token is missing, so the form was not submitted.');
      return;
    }

    field.value = token;
    this.submitForm();
  }

  private renderTurnstile():void {
    if (this.turnstileRendered) {
      return;
    }

    const turnstile = window.turnstile;
    const container = document.getElementById(TURNSTILE_CONTAINER_ID);

    if (!turnstile || !container) {
      console.error('recaptcha--perform: the Turnstile loader or its container is missing, so the widget was not rendered.');
      return;
    }

    this.turnstileRendered = true;
    // A widget restored from Turbo's cache sits in this container. It is dead, and
    // left in place it would stand beside the one rendered below.
    container.replaceChildren();
    turnstile.render(`#${TURNSTILE_CONTAINER_ID}`, { sitekey: this.siteKeyValue, callback: this.submitTurnstile });
  }

  /**
   * The native submit the page has always performed. Dispatching a submit event
   * instead would let Turbo intercept the captcha verification request, which is
   * a behaviour this controller exists to leave exactly as it was.
   *
   * Only the first token submits: re-arming reCAPTCHA v3 starts a second
   * execution whose token can arrive after the visitor has been sent on.
   */
  private submitForm():void {
    if (this.formSubmitted) {
      return;
    }

    const element:Element = this.element;
    const form = element instanceof HTMLFormElement ? element : document.getElementById(CAPTCHA_FORM_ID);

    if (!(form instanceof HTMLFormElement)) {
      console.error('recaptcha--perform: the captcha form is missing, so the captcha response was not submitted.');
      return;
    }

    this.formSubmitted = true;
    form.submit();
  }
}
