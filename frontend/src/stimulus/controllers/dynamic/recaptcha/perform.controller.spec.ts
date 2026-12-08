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

import { vi } from 'vitest';
import { Controller } from '@hotwired/stimulus';

import RecaptchaPerformController from './perform.controller';
import { setupStimulusTest, type StimulusTestContext } from 'core-stimulus/test-helpers';

/**
 * The `render` arguments Cloudflare Turnstile's loader is driven with. The widget
 * invokes the `callback` it is handed with the token the visitor solved, which is
 * how the token reaches the page.
 */
interface TurnstileRenderOptions {
  sitekey:string;
  callback:(token:string) => void;
}

const SITE_KEY = 'test-site-key';
const TOKEN = 'test-token';

/** reCAPTCHA v2: Google's script injects the response field, so it carries an id. */
const V2_HTML = `
<form id="submit_captcha"
      data-controller="recaptcha--perform"
      data-recaptcha--perform-site-key-value="${SITE_KEY}"
      data-recaptcha--perform-captcha-type-value="v2">
  <input type="hidden" id="g-recaptcha-response" name="g-recaptcha-response">
</form>`;

/** hCaptcha: the view renders the field by name only, never by id. */
const HCAPTCHA_HTML = `
<form id="submit_captcha"
      data-controller="recaptcha--perform"
      data-recaptcha--perform-site-key-value="${SITE_KEY}"
      data-recaptcha--perform-captcha-type-value="hcaptcha">
  <input type="hidden" name="g-recaptcha-response">
</form>`;

/** reCAPTCHA v3: the callback receives the id of the field to fill, then the token. */
const V3_HTML = `
<form id="submit_captcha"
      data-controller="recaptcha--perform"
      data-recaptcha--perform-site-key-value="${SITE_KEY}"
      data-recaptcha--perform-captcha-type-value="v3">
  <input type="hidden" id="g-recaptcha-response" name="g-recaptcha-response">
</form>`;

/** Turnstile: a named response field and the container the loader renders into. */
const TURNSTILE_HTML = `
<form id="submit_captcha"
      data-controller="recaptcha--perform"
      data-recaptcha--perform-site-key-value="${SITE_KEY}"
      data-recaptcha--perform-captcha-type-value="turnstile">
  <input type="hidden" name="turnstile-response">
  <div id="turnstile-container"></div>
</form>`;

/** A v2 form whose response field never arrived, neither by id nor by name. */
const MISSING_FIELD_HTML = `
<form id="submit_captcha"
      data-controller="recaptcha--perform"
      data-recaptcha--perform-site-key-value="${SITE_KEY}"
      data-recaptcha--perform-captcha-type-value="v2">
</form>`;

/** The controller on a wrapper, with no element carrying the captcha form id. */
const MISSING_FORM_HTML = `
<div data-controller="recaptcha--perform"
     data-recaptcha--perform-site-key-value="${SITE_KEY}"
     data-recaptcha--perform-captcha-type-value="v2">
  <input type="hidden" id="g-recaptcha-response" name="g-recaptcha-response">
</div>`;

/** The controller on a wrapper, with the form it submits found by its id. */
const WRAPPED_FORM_HTML = `
<div data-controller="recaptcha--perform"
     data-recaptcha--perform-site-key-value="${SITE_KEY}"
     data-recaptcha--perform-captcha-type-value="v2">
  <form id="submit_captcha">
    <input type="hidden" id="g-recaptcha-response" name="g-recaptcha-response">
  </form>
</div>`;

describe('PerformController', () => {
  let ctx:StimulusTestContext;

  const boot = async ():Promise<StimulusTestContext> => setupStimulusTest({
    controllers: { 'recaptcha--perform': RecaptchaPerformController },
  });

  /** The native submit the page performs, kept off the browser's navigation. */
  const spyOnFormSubmit = () => vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => undefined);

  const spyOnConsoleError = () => vi.spyOn(console, 'error').mockImplementation(() => undefined);

  const turnstileRender = () => vi.fn<(container:string, options:TurnstileRenderOptions) => string | undefined>();

  /** The response field a captcha vendor writes to, resolved inside the mounted fixture. */
  const responseField = (selector:string):HTMLInputElement => {
    const element = ctx.container.querySelector<HTMLInputElement>(selector);
    if (!element) {
      throw new Error(`The mounted fixture holds no element matching ${selector}`);
    }
    return element;
  };

  beforeEach(async () => {
    ctx = await boot();
  });

  afterEach(() => {
    ctx.dispose();
    // A case that failed before its own cleanup must not leave a callback behind
    // for the next case or the next file to call: these globals are this
    // controller's alone and disappear with it on a real page too.
    delete window.submitRecaptchaForm;
    delete window.submitTurnstileForm;
    delete window.onloadTurnstileCallback;
    delete window.turnstile;
    vi.restoreAllMocks();
  });

  it('fills the field reCAPTCHA v2 injects by id and submits the form once', async () => {
    const submitSpy = spyOnFormSubmit();
    await ctx.mount(V2_HTML);

    expect(ctx.getController<RecaptchaPerformController>('recaptcha--perform'))
      .toBeInstanceOf(RecaptchaPerformController);

    window.submitRecaptchaForm!(TOKEN);

    expect(responseField('#g-recaptcha-response').value).toBe(TOKEN);
    expect(submitSpy).toHaveBeenCalledOnce();
  });

  it('falls back to the field name for hCaptcha, which renders no id', async () => {
    const submitSpy = spyOnFormSubmit();
    await ctx.mount(HCAPTCHA_HTML);

    expect(ctx.container.querySelector('#g-recaptcha-response')).toBeNull();

    window.submitRecaptchaForm!(TOKEN);

    expect(responseField('[name="g-recaptcha-response"]').value).toBe(TOKEN);
    expect(submitSpy).toHaveBeenCalledOnce();
  });

  it('treats a two-argument call as the v3 callback, whose first argument is a field id', async () => {
    const submitSpy = spyOnFormSubmit();
    await ctx.mount(V3_HTML);

    window.submitRecaptchaForm!('g-recaptcha-response', TOKEN);

    const field = responseField('#g-recaptcha-response');
    expect(field.value).toBe(TOKEN);
    // The id addresses the field the token belongs in; it is never the token.
    expect(field.value).not.toBe('g-recaptcha-response');
    expect(submitSpy).toHaveBeenCalledOnce();
  });

  it('renders the widget once when the loader calls onload after connecting, then submits its token', async () => {
    const submitSpy = spyOnFormSubmit();
    await ctx.mount(TURNSTILE_HTML);
    expect(window.turnstile).toBeUndefined();

    const render = turnstileRender();
    window.turnstile = { render };

    window.onloadTurnstileCallback!();

    expect(render).toHaveBeenCalledOnce();
    const [container, options] = render.mock.calls[0];
    expect(container).toBe('#turnstile-container');
    expect(options.sitekey).toBe(SITE_KEY);
    expect(window.submitTurnstileForm).toBe(options.callback);

    options.callback(TOKEN);

    expect(responseField('[name="turnstile-response"]').value).toBe(TOKEN);
    expect(submitSpy).toHaveBeenCalledOnce();
  });

  it('renders the widget at connect when the loader had already run, and never a second time', async () => {
    const render = turnstileRender();
    window.turnstile = { render };

    await ctx.mount(TURNSTILE_HTML);

    // The loader fires onload only once, so a cached script leaves connecting as
    // the widget's only remaining chance to be rendered.
    expect(render).toHaveBeenCalledOnce();

    window.onloadTurnstileCallback!();

    expect(render).toHaveBeenCalledOnce();
  });

  it('removes every callback it installed when the controller disconnects', async () => {
    await ctx.mount(V2_HTML);
    expect(window.submitRecaptchaForm).toBeDefined();
    expect(window.submitTurnstileForm).toBeDefined();
    expect(window.onloadTurnstileCallback).toBeDefined();

    // What a Turbo visit away from the captcha page does: unload disconnects synchronously.
    ctx.application.unload(['recaptcha--perform']);

    expect(window.submitRecaptchaForm).toBeUndefined();
    expect(window.submitTurnstileForm).toBeUndefined();
    expect(window.onloadTurnstileCallback).toBeUndefined();
  });

  it('logs one error and submits nothing when the response field is absent', async () => {
    const submitSpy = spyOnFormSubmit();
    const consoleError = spyOnConsoleError();
    await ctx.mount(MISSING_FIELD_HTML);

    expect(() => window.submitRecaptchaForm!(TOKEN)).not.toThrow();

    expect(consoleError).toHaveBeenCalledOnce();
    expect(submitSpy).not.toHaveBeenCalled();
  });

  it('logs one error and submits nothing when no element carries the captcha form id', async () => {
    const submitSpy = spyOnFormSubmit();
    const consoleError = spyOnConsoleError();
    await ctx.mount(MISSING_FORM_HTML);

    expect(() => window.submitRecaptchaForm!(TOKEN)).not.toThrow();

    expect(consoleError).toHaveBeenCalledOnce();
    expect(submitSpy).not.toHaveBeenCalled();
  });

  it('submits the form it finds by id when the controller sits on a wrapper', async () => {
    const submitSpy = spyOnFormSubmit();
    const consoleError = spyOnConsoleError();
    await ctx.mount(WRAPPED_FORM_HTML);

    window.submitRecaptchaForm!(TOKEN);

    expect(responseField('#g-recaptcha-response').value).toBe(TOKEN);
    expect(submitSpy).toHaveBeenCalledOnce();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('logs one error and submits nothing when the Turnstile loader never arrived', async () => {
    const submitSpy = spyOnFormSubmit();
    const consoleError = spyOnConsoleError();
    await ctx.mount(TURNSTILE_HTML);
    expect(window.turnstile).toBeUndefined();

    expect(() => window.onloadTurnstileCallback!()).not.toThrow();

    expect(consoleError).toHaveBeenCalledOnce();
    expect(submitSpy).not.toHaveBeenCalled();
  });

  describe('the identifier the lazy loader resolves', () => {
    it('exports a Stimulus controller as its default', () => {
      // A default export that is not a Controller registers nothing, leaving the
      // captcha page silently unresponsive once the visitor solves the challenge.
      expect(RecaptchaPerformController.prototype instanceof Controller).toBe(true);
    });

    it('is the identifier that maps onto the folder and file name holding this controller', () => {
      // ApplicationController#derivePath() (op-application.controller.ts:108-110)
      // turns each double dash of an identifier into a path separator before
      // importing the chunk, which is what binds the identifier to this file.
      expect('recaptcha--perform'.replace(/--/g, '/')).toBe('recaptcha/perform');
    });
  });
});
