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

/*
 * The custom-element host the five React planning views are mounted through.
 *
 * The element owns the DOM lifecycle of its instance and React owns everything inside it, so a Rails view changes
 * implementation by changing one tag, and the tag is the whole contract.
 */

import { createElement } from 'react';
import type { ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { ErrorBoundary } from '../react/planning/components/ErrorBoundary';
import type { ErrorBoundaryProps } from '../react/planning/components/ErrorBoundary';
import { PageContextProvider, readPageContext } from '../react/planning/context/pageContext';
import type { PageContext } from '../react/planning/context/pageContext';
import { QueryProvider, createQueryClient, teardownQueryClient } from '../react/planning/state/QueryProvider';
import type { QueryClient } from '../react/planning/state/QueryProvider';

/**
 * What a mounted view is handed about the host element it lives in: the query client this mount owns and the page it
 * connected on.
 */
export interface ReactElementHostContext {
  readonly queryClient:QueryClient;

  readonly pageContext:PageContext;
}

/** One stylesheet a definition needs in the document, identified by the id its `<style>` element carries. */
export interface StyleSheetDefinition {
  readonly id:string;

  readonly css:string;
}

/**
 * Everything one custom element host needs: the tag it is registered under, the body classes and stylesheets its page
 * needs, and the two per-view steps of reading the element's attributes and rendering the view.
 */
export interface ReactElementDefinition<Props> {
  readonly tag:string;

  /**
   * The attributes whose change re-renders the mounted view. An attribute the view itself writes belongs on no such
   * list: re-rendering on it would feed the view's own write back to it as a new payload.
   */
  readonly observedAttributes?:readonly string[];

  /**
   * Classes added to `document.body` while the element is connected, e.g. `router--calendar`; the body is shared, so a
   * class stays until the last mounted element that added it disconnects.
   */
  readonly bodyClasses?:readonly string[];

  /**
   * Stylesheets the view cannot render without, installed on the first connect. A sheet is installed once per document
   * and stays for the page's lifetime, so it is page state rather than mount state.
   */
  readonly styleSheets?:readonly StyleSheetDefinition[];

  readProps(element:HTMLElement):Props;

  render(props:Props, context:ReactElementHostContext):ReactElement;
}

/**
 * The client of every mounted element, held off the element so the field stays private while a spec can still tell two
 * mounts apart.
 */
const queryClients = new WeakMap<Element, QueryClient>();

/**
 * How many connected elements hold each body class: `document.body` is shared, so a class goes on with the first
 * element that asks for it and comes off with the last one.
 */
const bodyClassOwners = new Map<string, number>();

/** Record one more owner of a body class, adding the class on the first. */
function addBodyClass(bodyClass:string):void {
  const owners = bodyClassOwners.get(bodyClass) ?? 0;

  bodyClassOwners.set(bodyClass, owners + 1);

  if (owners === 0) {
    document.body.classList.add(bodyClass);
  }
}

/**
 * Release one owner of a body class, removing the class with the last one. A class with no entry counts as zero
 * owners, so a disconnect without a connect still leaves the body without it.
 */
function removeBodyClass(bodyClass:string):void {
  const owners = bodyClassOwners.get(bodyClass) ?? 0;

  if (owners > 1) {
    bodyClassOwners.set(bodyClass, owners - 1);

    return;
  }

  bodyClassOwners.delete(bodyClass);
  document.body.classList.remove(bodyClass);
}

/**
 * Install one stylesheet in the document, unless it is already there.
 *
 * The sheet is recognised by its id, so a second element of the same tag, a second module evaluation or a later Turbo
 * visit finds it present and leaves it alone. It goes in `document.head` because the rules it carries lay out the page
 * the view lives in, and it is never removed on disconnect: it is page state rather than mount state, so it belongs to
 * the document, not to one mount. It needs no nonce: a `<style>` element is an inline style, which `style-src` already
 * permits.
 */
function installStyleSheet(styleSheet:StyleSheetDefinition):void {
  if (document.getElementById(styleSheet.id)) {
    return;
  }

  const style = document.createElement('style');

  style.id = styleSheet.id;
  style.textContent = styleSheet.css;
  document.head.appendChild(style);
}

/**
 * Read one of the element's attributes as JSON. Absent and blank attributes mean "not supplied" and yield `undefined`,
 * as does a value that is not valid JSON after one report: a single malformed attribute must degrade the one view it
 * belongs to, never throw out of a custom element's `connectedCallback` and take the Rails page down with it. The
 * report names the attribute and nothing of its value, which may be a page's payload.
 */
export function parseJsonAttribute(element:HTMLElement, attributeName:string):unknown {
  const raw = element.getAttribute(attributeName);

  if (raw === null || raw.trim() === '') {
    return undefined;
  }

  try {
    const parsed = JSON.parse(raw) as unknown;

    return parsed;
  } catch {
    console.error(`The "${attributeName}" attribute does not hold valid JSON; ignoring it.`);

    return undefined;
  }
}

/**
 * Read one of the element's attributes as the JSON-encoded string Rails emits: a string arrives quoted (`"5"`), an
 * absent value as `""`, and a number is stringified because JSON has no other way to spell an id. An object or an
 * array is a contract violation: one entry is logged and the attribute is treated as absent.
 */
export function readJsonStringAttribute(element:HTMLElement, attributeName:string):string|undefined {
  const value = parseJsonAttribute(element, attributeName);

  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value === 'string') {
    return value === '' ? undefined : value;
  }

  if (typeof value === 'number') {
    return String(value);
  }

  console.error(`The "${attributeName}" attribute holds a ${typeof value} instead of a JSON string; ignoring it.`);

  return undefined;
}

/**
 * What the root does with an error a boundary inside this tree caught: nothing. React 19 reports a caught render error
 * itself unless the root is given this option, and the boundary that caught it is the single reporter, so React's own
 * duplicate entry is dropped here. An exception no boundary caught still reaches `onUncaughtError`.
 */
function reportNothing():void {
  // Deliberately empty: `ErrorBoundary#componentDidCatch` reports a caught render error for a mounted view.
}

/** The query client of a mounted element, or `undefined` once it has disconnected. */
export function queryClientOf(element:Element):QueryClient|undefined {
  return queryClients.get(element);
}

/**
 * Register one custom element that mounts a React view for the lifetime of each element instance. Registration is
 * guarded, so a second module evaluation or a second element on the page can neither register nor mount twice.
 *
 * The tree below each element is one error boundary, the mount's own query client, the page context and the view,
 * rendered into the element's light DOM rather than a shadow root: the existing sass classes, Primer markup and
 * FullCalendar's injected styles have to reach it. A definition that names stylesheets gets them installed before the
 * first render, and one that observes attributes re-reads its props and re-renders into the root it already holds.
 */
export function defineReactElement<Props>(definition:ReactElementDefinition<Props>):void {
  const { tag } = definition;
  const bodyClasses = definition.bodyClasses ?? [];
  const styleSheets = definition.styleSheets ?? [];
  const observedAttributeNames = definition.observedAttributes ?? [];

  if (customElements.get(tag)) {
    return;
  }

  const HostElement = class extends HTMLElement {
    /** Answered from the definition: the browser reads it to decide which attribute changes to report. */
    static get observedAttributes():string[] {
      return [...observedAttributeNames];
    }

    private mountNode:HTMLDivElement|null = null;

    private reactRoot:Root|null = null;

    private queryClient:QueryClient|null = null;

    private pageContext:PageContext|null = null;

    connectedCallback():void {
      // A second connect without a disconnect must not mount a second tree into the same element.
      if (this.reactRoot) {
        return;
      }

      const mountNode = this.mountNodeForRender();

      // Before the first render, so the rules the view lays itself out with are in the document when it measures.
      styleSheets.forEach((styleSheet) => installStyleSheet(styleSheet));

      bodyClasses.forEach((bodyClass) => addBodyClass(bodyClass));

      const queryClient = createQueryClient();
      this.queryClient = queryClient;
      queryClients.set(this, queryClient);

      // Read once per mount: a reconnect is a fresh read, a re-render inside one mount keeps this page context.
      this.pageContext = readPageContext();

      this.reactRoot = createRoot(mountNode, { onCaughtError: reportNothing });
      this.renderView();
    }

    /**
     * An observed attribute has a new value: only a mounted element re-renders, and every prop is re-read rather than the
     * named attribute alone, because one value can settle what another one's absence meant.
     */
    attributeChangedCallback():void {
      this.renderView();
    }

    disconnectedCallback():void {
      const root = this.reactRoot;
      this.reactRoot = null;

      // Unmount first: it runs the views' effect cleanups, and the client is emptied only afterwards, so a
      // component being torn down never sees a cache that has already been wiped.
      if (root) {
        root.unmount();
      }

      bodyClasses.forEach((bodyClass) => removeBodyClass(bodyClass));

      const queryClient = this.queryClient;
      this.queryClient = null;
      queryClients.delete(this);

      this.pageContext = null;

      if (queryClient) {
        void teardownQueryClient(queryClient);
      }

      // The empty mount node stays as the element's only child, so a reconnect renders into it again.
    }

    /**
     * A fingerprint of the values the observed attributes hold now: one string that changes exactly when the
     * payload the view is built from changes. The boundary above the view is handed it as its `resetKey`, so a
     * payload written after a render that failed is drawn, while the mount, the root it holds and the query
     * client stay as they are — no remount, and no key on the subtree below the boundary.
     *
     * An element observing no attribute has one constant fingerprint, which therefore never clears an error
     * the boundary caught, and neither does a payload whose value is rewritten unchanged.
     */
    private attributeFingerprint():string {
      return observedAttributeNames.map((name) => this.getAttribute(name) ?? '').join('\u0000');
    }

    /**
     * Render into the root the element already holds: one path for the mount and for every re-render an observed attribute
     * change causes, so a new payload replaces the view's props without emptying the cache.
     */
    private renderView():void {
      const root = this.reactRoot;
      const queryClient = this.queryClient;
      const pageContext = this.pageContext;

      if (root === null || queryClient === null || pageContext === null) {
        return;
      }

      // The boundary latches the exception it caught, and this mount outlives every payload it draws: without
      // the fingerprint, one payload that failed would keep the fallback until the page was reloaded.
      const boundaryProps:ErrorBoundaryProps = {
        resetKey: this.attributeFingerprint(),
        children: createElement(
          QueryProvider,
          { client: queryClient },
          createElement(
            PageContextProvider,
            { value: pageContext },
            definition.render(definition.readProps(this), { queryClient, pageContext }),
          ),
        ),
      };

      root.render(createElement(ErrorBoundary, boundaryProps));
    }

    /**
     * The node the React tree lives in, as the element's only child: created on the first connect and reused, so a DOM
     * move or a reconnect renders into the same place.
     *
     * Every other child is removed first, because the element that connects is not always an empty one: a history
     * traversal hands the browser a snapshot of the page it left, so a fresh instance can arrive carrying the node an
     * earlier mount left behind. Rendering beside it would leave that stale copy above the view — one more of them on
     * every traversal, each as tall as the view was.
     *
     * Deliberately not done in the constructor: a custom element reached through `document.createElement` must come back
     * childless, and a constructor that appends throws `NotSupportedError` for every programmatic consumer.
     */
    private mountNodeForRender():HTMLDivElement {
      const mountNode = this.mountNode ?? document.createElement('div');

      this.mountNode = mountNode;

      Array.from(this.childNodes).forEach((child) => {
        if (child !== mountNode) {
          child.remove();
        }
      });

      if (mountNode.parentNode !== this) {
        this.appendChild(mountNode);
      }

      return mountNode;
    }
  };

  customElements.define(tag, HostElement);
}
