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
const TURNSTILE_LOADER_SELECTOR = 'script[src*="challenges.cloudflare.com/turnstile/v0/api.js"]';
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
 * the form it is attached to, so a vendor can call one of these names before
 * `connect()` has run. The global has to exist before the vendor's call can
 * arrive, which is why `connect()` installs all of them up front.
 *
 * reCAPTCHA v3's flow is started by the nonced bootstrap the gem emits, which
 * runs while the page parses and calls `submitRecaptchaForm` by name once its
 * token arrives. It is never re-run from here: a second execution would run
 * beside the one the gem has already begun, which is a request to the vendor the
 * page never made before this controller existed. The view defines
 * `submitRecaptchaForm` in the page itself for that flow, because the gem calls
 * it while the page is still being parsed, before this lazily fetched chunk can
 * have connected.
 */
export default class RecaptchaPerformController extends Controller<HTMLFormElement> {
  static values = {
    siteKey: String,
    captchaType: String,
  };

  declare readonly siteKeyValue:string;

  declare readonly captchaTypeValue:string;

  private turnstileRendered = false;

  /**
   * The loader element this instance is waiting on, remembered so `disconnect()`
   * takes the listeners off the very element they were attached to.
   */
  private turnstileLoader:HTMLScriptElement | null = null;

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

  /**
   * The loader reaches the page by event only, and it reports an arrival or a
   * failure once: the settle takes every listener off, the loader's own and the
   * document's, and attempts the rendering, which renders nothing when the loader
   * failed to bring the vendor API.
   */
  private readonly onTurnstileLoaderSettled = () => {
    this.removeTurnstileListeners();
    this.renderTurnstile();
  };

  connect() {
    this.formSubmitted = false;

    window.submitRecaptchaForm = (first:string, second?:string) => { this.fillRecaptchaResponse(first, second); };
    window.submitTurnstileForm = this.submitTurnstile;
    window.onloadTurnstileCallback = () => { this.renderTurnstile(); };

    // The loader runs while the page parses, so by the time this lazily loaded
    // controller connects the vendor API is here already, still on its way, or its
    // load attempt has already failed: `initialiseTurnstile()` covers all three,
    // and reports each of them once.
    if (this.captchaTypeValue === CAPTCHA_TYPE_TURNSTILE) {
      this.initialiseTurnstile();
    }
  }

  disconnect() {
    delete window.submitRecaptchaForm;
    delete window.submitTurnstileForm;
    delete window.onloadTurnstileCallback;
    this.removeTurnstileListeners();
    this.formSubmitted = false;
    // `turnstileRendered` is deliberately kept: a reconnect of the same form,
    // which a Turbo cache restore performs, must not render a second widget
    // beside the one the container already holds.
  }

  /**
   * The view includes Cloudflare's loader as a plain `<script src>`, which the
   * browser executes while the page parses, before Stimulus has fetched this
   * controller. The loader is therefore asked for no callback name: the page
   * cannot define a name the vendor looks up that early, and a hint naming one
   * only produces the vendor's "unable to find onload callback" warning.
   *
   * Three arrivals remain, and `renderTurnstile()` reports each of them once. A
   * cached or already executed loader has left `window.turnstile` behind, so the
   * widget is rendered here. A loader still in flight announces itself with its own
   * `load` event, which is Cloudflare's explicit rendering flow. A loader that
   * failed before this lazily fetched controller could attach its listeners is the
   * third: its own `error` is then past and no second one will come, so the failure
   * is read from the document's own state instead — an already `complete` document
   * has run or failed every script, and otherwise the document's `load` event
   * reports the moment the attempt concluded, whichever way it concluded.
   */
  private initialiseTurnstile():void {
    if (window.turnstile) {
      this.renderTurnstile();
      return;
    }

    const loader = document.querySelector<HTMLScriptElement>(TURNSTILE_LOADER_SELECTOR);

    if (!loader) {
      // Nothing to wait on either, so the missing vendor API is reported from the
      // one place that reports it.
      this.renderTurnstile();
      return;
    }

    this.turnstileLoader = loader;
    loader.addEventListener('load', this.onTurnstileLoaderSettled);
    loader.addEventListener('error', this.onTurnstileLoaderSettled);

    if (document.readyState === 'complete') {
      this.onTurnstileLoaderSettled();
      return;
    }

    window.addEventListener('load', this.onTurnstileLoaderSettled);
  }

  private removeTurnstileListeners():void {
    window.removeEventListener('load', this.onTurnstileLoaderSettled);

    const loader = this.turnstileLoader;

    if (!loader) {
      return;
    }

    loader.removeEventListener('load', this.onTurnstileLoaderSettled);
    loader.removeEventListener('error', this.onTurnstileLoaderSettled);
    this.turnstileLoader = null;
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
    const container = document.getElementById(TURNSTILE_CONTAINER_ID);

    if (!turnstile || !container) {
      console.error('recaptcha--perform: the Turnstile loader or its container is missing, so the widget was not rendered.');
      return;
    }

    // Attempted, and never attempted twice: the vendor refuses a site key it
    // cannot use every time, so a retry could only throw again.
    this.turnstileRendered = true;
    // A widget restored from Turbo's cache sits in this container. It is dead, and
    // left in place it would stand beside the one rendered below.
    container.replaceChildren();

    try {
      turnstile.render(`#${TURNSTILE_CONTAINER_ID}`, { sitekey: this.siteKeyValue, callback: this.submitTurnstile });
    } catch {
      // The vendor throws synchronously for a site key it rejects, and that throw
      // would reach Stimulus as a connection error with the page left unexplained.
      // It carries vendor values, so the message here is this controller's own and
      // names none of them.
      console.error('recaptcha--perform: the Turnstile widget refused to render, so the captcha cannot be solved.');
    }
  }

  /**
   * The native submit the page has always performed. Dispatching a submit event
   * instead would let Turbo intercept the captcha verification request, which is
   * a behaviour this controller exists to leave exactly as it was.
   *
   * Only the first token submits: a widget can hand its token over more than once
   * for one challenge, and a second submission would send the visitor on while the
   * first is still in flight.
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
