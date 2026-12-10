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

import { createElement } from 'react';
import type { ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { ErrorBoundary } from '../react/planning/components/ErrorBoundary';
import { PageContextProvider, readPageContext } from '../react/planning/context/pageContext';
import type { PageContext } from '../react/planning/context/pageContext';
import { QueryProvider, createQueryClient, teardownQueryClient } from '../react/planning/state/QueryProvider';
import type { QueryClient } from '../react/planning/state/QueryProvider';

/**
 * What a mounted view is handed about the host element it lives in.
 */
export interface ReactElementHostContext {
  /**
   * The client this mount owns. It is created when the element connects and
   * cancelled and emptied when it disconnects, so no two mounts share a cache.
   */
  readonly queryClient:QueryClient;

  /**
   * The page the element connected on, read from the server-rendered document.
   */
  readonly pageContext:PageContext;
}

/**
 * One stylesheet a definition needs in the document, identified by the id its
 * `<style>` element carries.
 */
export interface StyleSheetDefinition {
  /**
   * The document id of the `<style>` element, e.g. `op-react-calendar-view-layout`.
   * It is what makes installing the sheet idempotent.
   */
  readonly id:string;

  /**
   * The rules, as CSS text.
   */
  readonly css:string;
}

/**
 * Everything one custom element host needs: the tag it is registered under, the
 * body classes and stylesheets its predecessor's page needed, and the two
 * per-view steps of parsing the element's attributes and rendering the view.
 */
export interface ReactElementDefinition<Props> {
  /**
   * The custom element name, for example `op-react-burndown-chart`.
   */
  readonly tag:string;

  /**
   * The attributes whose value change re-renders the mounted view, for a host whose payload a page
   * can update in place rather than by replacing the element.
   *
   * Absent — the default — the element is a mount-only host and reads its attributes when it
   * connects. An attribute the view itself writes belongs on no such list: re-rendering on it would
   * feed the view's own write back to it as a new payload.
   */
  readonly observedAttributes?:readonly string[];

  /**
   * Classes added to `document.body` while the element is connected, e.g.
   * `router--calendar`. The body is shared by every element on the page, so a
   * class stays until the last mounted element that added it disconnects.
   */
  readonly bodyClasses?:readonly string[];

  /**
   * Stylesheets the view cannot render without, installed on the first connect.
   *
   * A sheet is installed once per document and stays for the page's lifetime: it
   * replaces rules that used to arrive in the page's global stylesheet bundle, so
   * it is page state rather than mount state, and a Turbo visit back to the view
   * reuses the sheet already in the document instead of parsing it again.
   */
  readonly styleSheets?:readonly StyleSheetDefinition[];

  /**
   * Turn the element's attributes into the view's props. Called when the element connects, and again
   * whenever one of `observedAttributes` changes.
   */
  readProps(element:HTMLElement):Props;

  /**
   * Build the view for one render. Providers belong to the host, so this returns the view element
   * only.
   */
  render(props:Props, context:ReactElementHostContext):ReactElement;
}

/**
 * The client of every mounted element.
 *
 * Held here rather than read off the element so the field stays private while a
 * spec can still tell two mounts' clients apart, and so nothing on the element
 * exposes state the running application has no reason to read.
 */
const queryClients = new WeakMap<Element, QueryClient>();

/**
 * How many connected elements hold each body class.
 *
 * `document.body` is shared by every element on the page, so a class belongs to
 * the number of mounted elements that asked for it rather than to one instance:
 * it goes on when the first of them connects and comes off when the last one
 * disconnects, which is what keeps a view from losing the page-level class that
 * another mounted view of the same tag still needs.
 */
const bodyClassOwners = new Map<string, number>();

/**
 * Record one more owner of a body class, adding the class on the first.
 */
function addBodyClass(bodyClass:string):void {
  const owners = bodyClassOwners.get(bodyClass) ?? 0;

  bodyClassOwners.set(bodyClass, owners + 1);

  if (owners === 0) {
    document.body.classList.add(bodyClass);
  }
}

/**
 * Release one owner of a body class, removing the class with the last one.
 *
 * A class this module holds no entry for counts as zero owners, so a disconnect
 * without a matching connect still leaves the body without the class rather
 * than a count that outlives the elements it describes.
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
 * The sheet is recognised by its id, so a second element of the same tag, a
 * second module evaluation or a later Turbo visit all find the element present
 * and leave it alone. It goes in `document.head` rather than in the element
 * because the rules it carries lay out the page the view lives in, and it is
 * never removed on disconnect: it holds what the page-wide bundle used to hold,
 * so it belongs to the document, not to one mount. A `<style>` element is an
 * inline style, which `style-src` already permits, so it needs no nonce and no
 * policy source of its own.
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
 * Read one of the element's attributes as JSON.
 *
 * Absent and blank attributes mean "not supplied" and yield `undefined`. A value
 * that is not valid JSON is reported once and also yields `undefined`: a single
 * malformed attribute must degrade the one view it belongs to, never throw out of
 * a custom element's `connectedCallback` and take the Rails page down with it.
 */
export function parseJsonAttribute(element:HTMLElement, attributeName:string):unknown {
  const raw = element.getAttribute(attributeName);

  if (raw === null || raw.trim() === '') {
    return undefined;
  }

  try {
    const parsed = JSON.parse(raw) as unknown;

    return parsed;
  } catch (error) {
    console.error(`Failed to parse the "${attributeName}" attribute:`, error);

    return undefined;
  }
}

/**
 * Read one of the element's attributes as the JSON-encoded string Rails emits.
 *
 * The Rails helper JSON-encodes every input it writes, so a string arrives quoted
 * (`"5"`) and an absent value arrives as `""`. A number is accepted and stringified
 * because JSON has no other way to spell an id, while an object or an array is a
 * contract violation: one entry is logged and the attribute is treated as absent.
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
 * What the root does with an error a boundary inside this tree caught: nothing.
 *
 * React 19 reports a caught render error itself unless the root is given this option, so the boundary
 * that caught it and React would each write one entry for one exception. The boundary is the single
 * reporter — it names the exception in one labelled line and is what the reader of the console looks
 * for — so React's own entry is dropped here rather than duplicated beside it. Nothing is silenced
 * beyond that: an exception no boundary caught still reaches the console through `onUncaughtError`.
 */
function reportNothing():void {
  // Deliberately empty: `ErrorBoundary#componentDidCatch` is the one place that reports a caught
  // render error for a mounted view.
}

/**
 * The query client of a mounted element, or `undefined` once it has disconnected.
 */
export function queryClientOf(element:Element):QueryClient|undefined {
  return queryClients.get(element);
}

/**
 * Register one custom element that mounts a React view for the lifetime of each
 * element instance.
 *
 * The element owns the DOM lifecycle and React owns everything inside it, which
 * is what lets a Rails view swap implementations by changing one tag: the tag is
 * the whole contract. Registration is guarded, so a second module evaluation or a
 * second element on the page can neither register nor mount twice.
 *
 * The tree below each element is: one error boundary, the mount's own query
 * client, the page context and then the view. The boundary contains a render-time
 * exception to the view it happened in — a rejected request belongs to the view's
 * toast and empty states and never reaches it.
 *
 * The view is rendered into the element's light DOM, not a shadow root: the
 * existing sass classes, Primer markup and FullCalendar's injected styles have to
 * reach it, and the Rails call site's own classes on the element must keep
 * applying.
 *
 * A definition that names stylesheets gets them installed in `document.head`
 * before the first render, which is how a view receives the page-layout rules its
 * Angular predecessor's component-scoped sheet supplied.
 *
 * A definition that observes attributes re-reads its props and re-renders into the
 * root it already holds, so a page that replaces an element's payload in place
 * keeps its query cache, its page context and its view state instead of waiting
 * for a new element to be written.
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
    /**
     * Read by the browser when it decides which attribute changes to report, so it is answered from
     * the definition rather than held per element.
     */
    static get observedAttributes():string[] {
      return [...observedAttributeNames];
    }

    private mountNode:HTMLDivElement|null = null;

    private reactRoot:Root|null = null;

    private queryClient:QueryClient|null = null;

    private pageContext:PageContext|null = null;

    connectedCallback():void {
      // A second connect without a disconnect — React re-attaching, or a browser
      // moving the node — must not mount a second tree into the same element.
      if (this.reactRoot) {
        return;
      }

      const mountNode = this.mountNodeForRender();

      // Before the first render, so the rules the view lays itself out with are in
      // the document by the time it measures the page.
      styleSheets.forEach((styleSheet) => installStyleSheet(styleSheet));

      bodyClasses.forEach((bodyClass) => addBodyClass(bodyClass));

      const queryClient = createQueryClient();
      this.queryClient = queryClient;
      queryClients.set(this, queryClient);

      // Read once per mount: a Turbo visit or a reconnect is a fresh mount and a
      // fresh read, while re-renders inside one mount keep the same page context.
      this.pageContext = readPageContext();

      this.reactRoot = createRoot(mountNode, { onCaughtError: reportNothing });
      this.renderView();
    }

    /**
     * An attribute the definition observes has a new value.
     *
     * Only a mounted element re-renders: a value that changes before the element connects or after
     * it has disconnected is read by the connect that follows, so this is a no-op then. Every prop is
     * re-read rather than the named attribute alone, because a definition's props can draw on several
     * attributes and one value can settle what another one's absence meant.
     */
    attributeChangedCallback():void {
      this.renderView();
    }

    disconnectedCallback():void {
      const root = this.reactRoot;
      this.reactRoot = null;

      // Unmount first: it runs the views' effect cleanups, which is what removes
      // their listeners, destroys the calendar and chart instances and clears
      // their timers. The client is emptied only afterwards, so a component being
      // torn down never sees a cache that has already been wiped.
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

      // The empty mount node stays in place as the element's only child, so a
      // reconnect renders into it again.
    }

    /**
     * Render the tree into the root the element mounted.
     *
     * One path for the mount and for every re-render an observed attribute change causes: the same
     * root, the same query client and the same page context, so a new payload replaces the view's
     * props without emptying the cache or mounting a second tree.
     */
    private renderView():void {
      const root = this.reactRoot;
      const queryClient = this.queryClient;
      const pageContext = this.pageContext;

      if (root === null || queryClient === null || pageContext === null) {
        return;
      }

      root.render(
        createElement(
          ErrorBoundary,
          null,
          createElement(
            QueryProvider,
            { client: queryClient },
            createElement(
              PageContextProvider,
              { value: pageContext },
              definition.render(definition.readProps(this), { queryClient, pageContext }),
            ),
          ),
        ),
      );
    }

    /**
     * The node the React tree lives in, as the element's only child.
     *
     * The node is created on the first connect and reused afterwards, so a DOM
     * move or a reconnect renders into the same place.
     *
     * Every other child is removed first, because the element that connects is
     * not always an empty one: a history traversal hands the browser a snapshot
     * of the page it left, so a fresh instance can arrive carrying the node an
     * earlier mount left behind. Rendering beside it would leave that stale copy
     * above the view — one more of them on every traversal, each as tall as the
     * view was, which is what pushed the calendar out of reach of the page.
     *
     * Deliberately not done in the constructor: a custom element reached through
     * `document.createElement` must come back childless, and a constructor that
     * appends throws `NotSupportedError` for every programmatic consumer — every
     * spec included.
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
