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

import { vi, type Mock } from 'vitest';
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
const SECOND_TOKEN = 'second-token';

/** The identifier the form's `data-controller` names, as the loader receives it. */
const CONTROLLER_IDENTIFIER = 'recaptcha--perform';

/**
 * reCAPTCHA v3's response field, exactly as recaptcha 5.21.2's own helper renders
 * it: `id` and `name` both carry the action the view asked for
 * (`helpers.rb:13-14,38`).
 */
const V3_FIELD_ID = 'g-recaptcha-response-data-login';
const V3_FIELD_NAME = 'g-recaptcha-response-data[login]';

/** A response field the vendors write the token into, whichever element it is. */
type ResponseField = HTMLInputElement | HTMLTextAreaElement;

/**
 * reCAPTCHA v2: the view renders the field by name only and Google's script
 * injects a second one carrying the id, so the page holds both under that name
 * and only the injected one is the widget's.
 */
const V2_HTML = `
<form id="submit_captcha"
      data-controller="recaptcha--perform"
      data-recaptcha--perform-site-key-value="${SITE_KEY}"
      data-recaptcha--perform-captcha-type-value="v2">
  <input type="hidden" name="g-recaptcha-response">
  <textarea id="g-recaptcha-response" name="g-recaptcha-response"></textarea>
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
  <input type="hidden" name="${V3_FIELD_NAME}" id="${V3_FIELD_ID}">
</form>`;

/** The same page as Turbo's cache hands it back, with the gem's token still in it. */
const V3_HTML_WITH_TOKEN = `
<form id="submit_captcha"
      data-controller="recaptcha--perform"
      data-recaptcha--perform-site-key-value="${SITE_KEY}"
      data-recaptcha--perform-captcha-type-value="v3">
  <input type="hidden" name="${V3_FIELD_NAME}" id="${V3_FIELD_ID}" value="${TOKEN}">
</form>`;

/** The same callback on a form that carries no captcha type at all. */
const V3_HTML_WITHOUT_TYPE = `
<form id="submit_captcha"
      data-controller="recaptcha--perform"
      data-recaptcha--perform-site-key-value="${SITE_KEY}">
  <input type="hidden" name="${V3_FIELD_NAME}" id="${V3_FIELD_ID}">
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
  const responseField = (selector:string):ResponseField => {
    const element = ctx.container.querySelector<ResponseField>(selector);
    if (!element) {
      throw new Error(`The mounted fixture holds no element matching ${selector}`);
    }
    return element;
  };

  /** The element the Turnstile loader renders its widget into. */
  const turnstileContainer = (selector = '#turnstile-container'):HTMLElement => {
    const element = ctx.container.querySelector<HTMLElement>(selector);
    if (!element) {
      throw new Error(`The mounted fixture holds no element matching ${selector}`);
    }
    return element;
  };

  /**
   * reCAPTCHA v3's own bootstrap, which the gem emits into a nonced script: it
   * defines `executeRecaptchaForLogin`, invokes it while the page is still parsing
   * and hands the token it receives to the callback by name.
   */
  const stubExecuteRecaptchaForLogin = (token:string):Mock => {
    const execute = vi.fn<() => void>(() => { window.submitRecaptchaForm!(V3_FIELD_ID, token); });
    window.executeRecaptchaForLogin = execute;
    return execute;
  };

  beforeEach(async () => {
    ctx = await boot();
  });

  afterEach(() => {
    ctx.dispose();
    // A case that failed before its own cleanup must not leave a callback behind
    // for the next case or the next file to call: these globals are this
    // controller's alone and disappear with it on a real page too. The gem's own
    // `executeRecaptchaForLogin` is deleted as well, so a stub installed by one
    // case cannot be re-armed by another.
    delete window.submitRecaptchaForm;
    delete window.submitTurnstileForm;
    delete window.onloadTurnstileCallback;
    delete window.executeRecaptchaForLogin;
    delete window.turnstile;
    vi.restoreAllMocks();
  });

  describe('reCAPTCHA v2', () => {
    it('fills the field Google injects by id and submits the form once', async () => {
      const submitSpy = spyOnFormSubmit();
      await ctx.mount(V2_HTML);

      expect(ctx.getController<RecaptchaPerformController>(CONTROLLER_IDENTIFIER))
        .toBeInstanceOf(RecaptchaPerformController);

      window.submitRecaptchaForm!(TOKEN);

      expect(responseField('#g-recaptcha-response').value).toBe(TOKEN);
      // The view's own hidden input stands first in the document and carries the
      // same name, so a lookup that went by name would fill that one instead.
      expect(responseField('input[name="g-recaptcha-response"]').value).toBe('');
      expect(submitSpy).toHaveBeenCalledOnce();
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
  });

  describe('hCaptcha', () => {
    it('falls back to the field name, which is the only one hCaptcha renders', async () => {
      const submitSpy = spyOnFormSubmit();
      await ctx.mount(HCAPTCHA_HTML);

      expect(ctx.container.querySelector('#g-recaptcha-response')).toBeNull();

      window.submitRecaptchaForm!(TOKEN);

      expect(responseField('[name="g-recaptcha-response"]').value).toBe(TOKEN);
      expect(submitSpy).toHaveBeenCalledOnce();
    });
  });

  describe('reCAPTCHA v3', () => {
    let executeRecaptcha:Mock;

    beforeEach(() => {
      // The gem's nonced bootstrap runs while the page parses, so this global is
      // there before the controller connects. Stubbing it keeps the cases that are
      // not about the re-arm free of an unrelated error.
      executeRecaptcha = vi.fn<() => void>();
      window.executeRecaptchaForLogin = executeRecaptcha;
    });

    it('fills the element named by its id argument and submits the form once', async () => {
      const submitSpy = spyOnFormSubmit();
      await ctx.mount(V3_HTML);

      window.submitRecaptchaForm!(V3_FIELD_ID, TOKEN);

      const field = responseField(`#${V3_FIELD_ID}`);
      expect(field.value).toBe(TOKEN);
      // The id addresses the field the token belongs in; it is never the token.
      expect(field.value).not.toBe(V3_FIELD_ID);
      expect(submitSpy).toHaveBeenCalledOnce();
    });

    it('treats a two-argument call as the v3 callback on a form with no captcha type', async () => {
      const submitSpy = spyOnFormSubmit();
      const consoleError = spyOnConsoleError();
      await ctx.mount(V3_HTML_WITHOUT_TYPE);

      window.submitRecaptchaForm!(V3_FIELD_ID, TOKEN);

      expect(responseField(`#${V3_FIELD_ID}`).value).toBe(TOKEN);
      expect(submitSpy).toHaveBeenCalledOnce();
      expect(consoleError).not.toHaveBeenCalled();
      // The arity alone decides this call. On the field the gem renders, the
      // captcha-type term of the same branch is not separately observable: a
      // one-argument call looks for the v2 field, which a v3 page does not render,
      // so both terms end in the same error and no vendor page tells them apart.
    });

    it('re-runs the gem\'s flow when its token settled before the controller connected', async () => {
      const submitSpy = spyOnFormSubmit();
      const execute = stubExecuteRecaptchaForLogin(TOKEN);

      await ctx.mount(V3_HTML);

      expect(execute).toHaveBeenCalledOnce();
      expect(responseField(`#${V3_FIELD_ID}`).value).toBe(TOKEN);
      expect(submitSpy).toHaveBeenCalledOnce();
    });

    it('submits only once when a second token arrives after the re-armed flow', async () => {
      const submitSpy = spyOnFormSubmit();
      stubExecuteRecaptchaForLogin(TOKEN);

      await ctx.mount(V3_HTML);
      expect(submitSpy).toHaveBeenCalledOnce();

      // The late first token of the vendor's own parse-time call.
      window.submitRecaptchaForm!(V3_FIELD_ID, SECOND_TOKEN);

      expect(submitSpy).toHaveBeenCalledOnce();
    });

    it('leaves the gem\'s flow alone when the token had already arrived', async () => {
      const submitSpy = spyOnFormSubmit();
      await ctx.mount(V3_HTML_WITH_TOKEN);

      expect(executeRecaptcha).not.toHaveBeenCalled();
      expect(submitSpy).not.toHaveBeenCalled();
    });

    it('logs one error and submits nothing when the gem\'s flow cannot be restarted', async () => {
      const submitSpy = spyOnFormSubmit();
      const consoleError = spyOnConsoleError();
      delete window.executeRecaptchaForLogin;

      await ctx.mount(V3_HTML);

      expect(consoleError).toHaveBeenCalledOnce();
      expect(submitSpy).not.toHaveBeenCalled();
    });
  });

  describe('Turnstile', () => {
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

    it('renders one widget when the same form disconnects and reconnects', async () => {
      // A loader stand-in that puts one widget element in the container, as
      // Cloudflare's own script does.
      const render = vi.fn<(container:string) => string>((container) => {
        const widget = document.createElement('div');
        widget.className = 'cf-turnstile-widget';
        turnstileContainer(container).appendChild(widget);
        return 'widget-1';
      });
      window.turnstile = { render };

      await ctx.mount(TURNSTILE_HTML);
      expect(render).toHaveBeenCalledOnce();

      // What a Turbo cache restore performs: the element leaves the document and
      // the same cached node comes back, so Stimulus disconnects and reconnects it.
      const form = ctx.container.querySelector('#submit_captcha')!;
      form.remove();
      await ctx.nextFrame();
      ctx.container.appendChild(form);
      await ctx.nextFrame();

      // The widget the container already holds is the one that stays: a second
      // rendering would stand beside it, holding the disconnected instance's
      // callback.
      expect(render).toHaveBeenCalledOnce();
      expect(turnstileContainer().childElementCount).toBe(1);

      window.onloadTurnstileCallback!();

      expect(render).toHaveBeenCalledOnce();
      expect(turnstileContainer().childElementCount).toBe(1);
    });
  });

  describe('disconnect', () => {
    it('removes every callback it installed when the controller disconnects', async () => {
      await ctx.mount(V2_HTML);
      expect(window.submitRecaptchaForm).toBeDefined();
      expect(window.submitTurnstileForm).toBeDefined();
      expect(window.onloadTurnstileCallback).toBeDefined();

      // What a Turbo visit away from the captcha page does: unload disconnects synchronously.
      ctx.application.unload([CONTROLLER_IDENTIFIER]);

      expect(window.submitRecaptchaForm).toBeUndefined();
      expect(window.submitTurnstileForm).toBeUndefined();
      expect(window.onloadTurnstileCallback).toBeUndefined();
    });
  });

  describe('missing targets', () => {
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

    it('logs one error and submits nothing when the Turnstile loader never arrived', async () => {
      const submitSpy = spyOnFormSubmit();
      const consoleError = spyOnConsoleError();
      await ctx.mount(TURNSTILE_HTML);
      expect(window.turnstile).toBeUndefined();

      expect(() => window.onloadTurnstileCallback!()).not.toThrow();

      expect(consoleError).toHaveBeenCalledOnce();
      expect(submitSpy).not.toHaveBeenCalled();
    });
  });

  describe('the identifier the lazy loader resolves', () => {
    /**
     * The path the loader imports an identifier from, relative to the folder the
     * controllers live in: ApplicationController#derivePath() turns every double
     * dash into a path separator and its dynamic import completes the result with
     * `.controller.ts` (op-application.controller.ts:86-110).
     */
    const loaderModulePath = (identifier:string):string => `dynamic/${identifier.replace(/--/g, '/')}.controller.ts`;

    /** This spec's own URL, without the query and hash a dev server hangs off it. */
    const specUrl = ():URL => {
      const url = new URL(import.meta.url);
      url.search = '';
      url.hash = '';
      return url;
    };

    /**
     * The folder the controller tree hangs off. This spec is colocated inside that
     * tree, beneath the same `dynamic/` folder the loader imports from, so its own
     * URL names that folder without restating the identifier being checked.
     */
    const controllersFolder = ():string => `${specUrl().pathname.split('/dynamic/')[0]}/`;

    /** The module URL the loader imports for an identifier. */
    const controllerModuleUrl = (identifier:string):URL => new URL(`${controllersFolder()}${loaderModulePath(identifier)}`, specUrl().origin);

    /** This spec's own module, which is the controller it exists to test. */
    const moduleUnderTestUrl = ():URL => {
      const url = specUrl();
      url.pathname = url.pathname.replace(/\.spec\.ts$/, '.ts');
      return url;
    };

    it('exports a Stimulus controller as its default', () => {
      // A default export that is not a Controller registers nothing, leaving the
      // captcha page silently unresponsive once the visitor solves the challenge.
      expect(RecaptchaPerformController.prototype instanceof Controller).toBe(true);
    });

    it('is the identifier that maps onto the folder and file name holding this controller', () => {
      // The derived URL is the chunk a visitor's page loads for this identifier, so
      // any drift between the identifier and the file name shows up here as a
      // different module rather than passing on a restated regex.
      expect(controllerModuleUrl(CONTROLLER_IDENTIFIER).href).toBe(moduleUnderTestUrl().href);
    });
  });
});
