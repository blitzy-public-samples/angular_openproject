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
 * Everything one custom element host needs: the tag it is registered under, the
 * body classes its predecessor added, and the two per-view steps of parsing the
 * element's attributes and rendering the view.
 */
export interface ReactElementDefinition<Props> {
  /**
   * The custom element name, for example `op-react-burndown-chart`.
   */
  readonly tag:string;

  /**
   * Classes added to `document.body` while the element is connected, e.g.
   * `router--calendar`. The body is shared by every element on the page, so a
   * class stays until the last mounted element that added it disconnects.
   */
  readonly bodyClasses?:readonly string[];

  /**
   * Turn the element's attributes into the view's props. Called once per mount.
   */
  readProps(element:HTMLElement):Props;

  /**
   * Build the view for one mount. Providers belong to the host, so this returns
   * the view element only.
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
 */
export function defineReactElement<Props>(definition:ReactElementDefinition<Props>):void {
  const { tag } = definition;
  const bodyClasses = definition.bodyClasses ?? [];

  if (customElements.get(tag)) {
    return;
  }

  const HostElement = class extends HTMLElement {
    private mountNode:HTMLDivElement|null = null;

    private reactRoot:Root|null = null;

    private queryClient:QueryClient|null = null;

    connectedCallback():void {
      // A second connect without a disconnect — React re-attaching, or a browser
      // moving the node — must not mount a second tree into the same element.
      if (this.reactRoot) {
        return;
      }

      const mountNode = this.mountNode ?? this.appendMountNode();

      bodyClasses.forEach((bodyClass) => addBodyClass(bodyClass));

      const queryClient = createQueryClient();
      this.queryClient = queryClient;
      queryClients.set(this, queryClient);

      // Read once per mount: a Turbo visit or a reconnect is a fresh mount and a
      // fresh read, while re-renders inside one mount keep the same page context.
      const pageContext = readPageContext();
      const props = definition.readProps(this);

      this.reactRoot = createRoot(mountNode);
      this.reactRoot.render(
        createElement(
          ErrorBoundary,
          null,
          createElement(
            QueryProvider,
            { client: queryClient },
            createElement(
              PageContextProvider,
              { value: pageContext },
              definition.render(props, { queryClient, pageContext }),
            ),
          ),
        ),
      );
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

      if (queryClient) {
        void teardownQueryClient(queryClient);
      }

      // The empty mount node stays in place, so a reconnect renders into it again.
    }

    /**
     * Create and keep the node the React tree lives in.
     *
     * Deliberately not done in the constructor: a custom element reached through
     * `document.createElement` must come back childless, and a constructor that
     * appends throws `NotSupportedError` for every programmatic consumer — every
     * spec included. The node is created on the first connect and reused
     * afterwards, so a DOM move re-renders into the same place.
     */
    private appendMountNode():HTMLDivElement {
      const mountNode = document.createElement('div');
      this.mountNode = mountNode;
      this.appendChild(mountNode);

      return mountNode;
    }
  };

  customElements.define(tag, HostElement);
}
