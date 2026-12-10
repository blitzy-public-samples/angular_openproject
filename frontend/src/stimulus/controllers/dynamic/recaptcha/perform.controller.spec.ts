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

/**
 * Turnstile: a named response field, the vendor loader the view includes, and the
 * container the loader renders into. The loader carries a data-block type, so the
 * browser never fetches it: the element stands here for its `src`, which is the
 * handle the controller takes its readiness from, and its own `load` event is
 * dispatched by hand in the cases below.
 */
const TURNSTILE_HTML = `
<form id="submit_captcha"
      data-controller="recaptcha--perform"
      data-recaptcha--perform-site-key-value="${SITE_KEY}"
      data-recaptcha--perform-captcha-type-value="turnstile">
  <input type="hidden" name="turnstile-response">
  <script type="application/json" src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script>
  <div id="turnstile-container"></div>
</form>`;

/** A Turnstile form whose vendor loader never reached the page at all. */
const TURNSTILE_WITHOUT_LOADER_HTML = `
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

  /** The vendor's loader element, which announces its own arrival. */
  const turnstileLoader = ():HTMLScriptElement => {
    const element = ctx.container.querySelector<HTMLScriptElement>(
      'script[src*="challenges.cloudflare.com/turnstile/v0/api.js"]',
    );
    if (!element) {
      throw new Error('The mounted fixture holds no Turnstile loader element');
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
    // The stub of the gem's own bootstrap goes the same way, so a spy one case
    // installs cannot be observed by another.
    vi.unstubAllGlobals();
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

    it('leaves the gem\'s flow alone when it connects', async () => {
      const submitSpy = spyOnFormSubmit();
      // The gem's nonced bootstrap defines this global and has already invoked it
      // while the page parsed, so the flow is running by the time the lazily loaded
      // controller connects. Starting it again would run a second execution beside
      // the gem's own, which the page never did.
      const execute = vi.fn<() => void>();
      vi.stubGlobal('executeRecaptchaForLogin', execute);

      await ctx.mount(V3_HTML);

      expect(execute).not.toHaveBeenCalled();
      expect(responseField(`#${V3_FIELD_ID}`).value).toBe('');
      expect(submitSpy).not.toHaveBeenCalled();
    });

    it('leaves the token the gem already delivered untouched and submits nothing', async () => {
      const submitSpy = spyOnFormSubmit();
      await ctx.mount(V3_HTML_WITH_TOKEN);

      expect(responseField(`#${V3_FIELD_ID}`).value).toBe(TOKEN);
      expect(submitSpy).not.toHaveBeenCalled();
    });
  });

  describe('Turnstile', () => {
    it('renders the widget once the loader announces itself, then submits its token', async () => {
      const submitSpy = spyOnFormSubmit();
      const consoleError = spyOnConsoleError();
      await ctx.mount(TURNSTILE_HTML);
      expect(window.turnstile).toBeUndefined();

      // Nothing is rendered and nothing is reported while the loader is in flight:
      // the page is waiting on an event, not on a global the vendor looks up.
      expect(turnstileContainer().childElementCount).toBe(0);
      expect(consoleError).not.toHaveBeenCalled();

      const render = turnstileRender();
      window.turnstile = { render };

      turnstileLoader().dispatchEvent(new Event('load'));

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

      // The loader had already finished, so its load event is past and will not
      // fire again: connecting is the widget's only remaining chance.
      expect(render).toHaveBeenCalledOnce();

      // Every signal the page still offers arrives after that rendering, and none
      // of them stands a second widget beside the first.
      turnstileLoader().dispatchEvent(new Event('load'));
      window.onloadTurnstileCallback!();

      expect(render).toHaveBeenCalledOnce();
    });

    it('reports a site key the vendor refuses instead of throwing out of connect', async () => {
      const consoleError = spyOnConsoleError();
      // What the vendor does with a key it cannot use: render() throws synchronously,
      // seen in the running app as `TurnstileError: … Invalid input for parameter
      // "sitekey", got ""`. Left uncaught it reaches Stimulus, which reports it as a
      // connection error and hands it to dispose() to raise again.
      window.turnstile = {
        render: () => {
          throw new Error('Invalid input for parameter "sitekey", got ""');
        },
      };

      await ctx.mount(TURNSTILE_HTML);

      // The controller's own message, not Stimulus reporting "Error connecting
      // controller": the refusal is contained and names no key.
      expect(consoleError).toHaveBeenCalledOnce();
      expect(String(consoleError.mock.calls[0][0])).toMatch(/^recaptcha--perform: /);
      expect(String(consoleError.mock.calls[0][0])).not.toContain(SITE_KEY);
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

    it('logs one error when the page carries no Turnstile loader element at all', async () => {
      const submitSpy = spyOnFormSubmit();
      const consoleError = spyOnConsoleError();

      await ctx.mount(TURNSTILE_WITHOUT_LOADER_HTML);

      // There is nothing to wait on and no vendor API to render with, so the missing
      // loader is reported once rather than leaving the page waiting for an event
      // that cannot come.
      expect(consoleError).toHaveBeenCalledOnce();
      expect(String(consoleError.mock.calls[0][0])).toMatch(/^recaptcha--perform: /);
      expect(turnstileContainer().childElementCount).toBe(0);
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
