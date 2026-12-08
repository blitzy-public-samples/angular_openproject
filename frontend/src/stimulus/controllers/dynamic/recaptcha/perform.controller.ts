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
 * the form it is attached to.
 */
export default class RecaptchaPerformController extends Controller<HTMLFormElement> {
  static values = {
    siteKey: String,
    captchaType: String,
  };

  declare readonly siteKeyValue:string;

  declare readonly captchaTypeValue:string;

  private turnstileRendered = false;

  connect() {
    this.turnstileRendered = false;

    window.submitRecaptchaForm = (first:string, second?:string) => { this.fillRecaptchaResponse(first, second); };
    window.submitTurnstileForm = (token:string) => {
      this.fillAndSubmit(this.findFieldByName(TURNSTILE_TOKEN_FIELD), token);
    };
    window.onloadTurnstileCallback = () => { this.renderTurnstile(); };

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
    this.turnstileRendered = false;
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
    const callback = window.submitTurnstileForm;
    const container = document.getElementById(TURNSTILE_CONTAINER_ID);

    if (!turnstile || !callback || !container) {
      console.error('recaptcha--perform: the Turnstile loader, its container or its callback is missing, so the widget was not rendered.');
      return;
    }

    this.turnstileRendered = true;
    turnstile.render(`#${TURNSTILE_CONTAINER_ID}`, { sitekey: this.siteKeyValue, callback });
  }

  /**
   * The native submit the page has always performed. Dispatching a submit event
   * instead would let Turbo intercept the captcha verification request, which is
   * a behaviour this controller exists to leave exactly as it was.
   */
  private submitForm():void {
    const element:Element = this.element;
    const form = element instanceof HTMLFormElement ? element : document.getElementById(CAPTCHA_FORM_ID);

    if (!(form instanceof HTMLFormElement)) {
      console.error('recaptcha--perform: the captcha form is missing, so the captcha response was not submitted.');
      return;
    }

    form.submit();
  }
}
