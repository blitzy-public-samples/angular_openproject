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

// The `op-react-velocity-chart` host as the sprint report renders it: the payload the server wrote
// into the element's one attribute reaches the chart unchanged, the drawing lands on a canvas the
// element owns, the classes the Rails call site put on the element survive the mount, and a
// disconnect releases the chart instance, the query client and the React tree.
//
// The chart's own contract — its bars, legend, average line, datalabels, spoken summary and data
// table — belongs to VelocityChart.spec.ts and is not asserted again here. What these cases pin is
// the host around it, over the same fixture that spec holds, so a change to what the widget emits
// shows up in both.
//
// No network is involved: the payload arrives as an attribute, so nothing here stubs `fetch`.

import { act } from 'react';
import { Chart } from 'chart.js';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { MockInstance } from 'vitest';
import { queryClientOf } from './react-element-base';
import './react-velocity-chart-element';

// These cases mount custom elements themselves instead of going through Testing Library's `render`,
// so React has to be told that `act` is in charge. Every connect and disconnect below runs inside
// `act`, which is what flushes the commit the assertions then read.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?:boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TAG = 'op-react-velocity-chart';
const CHART_DATA_ATTRIBUTE = 'chart-data';

// The payload's own words, written by the server: this chart translates nothing it draws.
const SUMMARY = 'Bar chart of committed and completed story points of the last 2 sprints. Average velocity: 14.5 SP.';
const SPRINT_COLUMN_TITLE = 'Sprint';
const AVERAGE_LABEL = 'Average';
const Y_AXIS_TITLE = 'Story points';

// The velocity of the last two sprints, as the server finished it. This is the fixture the chart's
// own spec holds, so the host is proven over the payload the widget really emits.
const VELOCITY_DATA = {
  labels: ['Sprint 1', 'A sprint with a very long name'],
  datasets: [
    { label: 'Committed', data: [21, 13] },
    { label: 'Completed', data: [20, 9] },
  ],
  average: 14.5,
  averageLabel: AVERAGE_LABEL,
  yAxisTitle: Y_AXIS_TITLE,
  summary: SUMMARY,
  sprintColumnTitle: SPRINT_COLUMN_TITLE,
};

// The theme's properties, which every colour the chart paints is read from. A chart drawn without
// them paints in empty strings, which chart.js parses as no colour at all.
const CSS_VARIABLES:Record<string, string> = {
  '--display-blue-scale-2': '#bbddff',
  '--display-blue-scale-6': '#0055aa',
  '--display-green-scale-2': '#bbeecc',
  '--display-green-scale-6': '#118833',
  '--body-font-color': '#1f2328',
  '--borderColor-muted': '#d0d7de',
  '--fgColor-muted': '#59636e',
};

const ready = (overrides:Record<string, unknown> = {}):string => JSON.stringify({ ...VELOCITY_DATA, ...overrides });

// A sprint report of a sprint without velocity: the payload is well formed and simply holds
// nothing, which is the chart's no-results decision rather than a defect.
const NOTHING_TO_DRAW = ready({ labels: [] });

// The same report re-sent once the sprint it counts was closed: the payload a page writes into the
// element when the velocity under the drawing changes.
const REPLACED_SUMMARY = 'Bar chart of committed and completed story points of the last 3 sprints. Average velocity: 12 SP.';
const REPLACED = ready({
  labels: ['Sprint 1', 'A sprint with a very long name', 'Sprint 3'],
  datasets: [
    { label: 'Committed', data: [21, 13, 11] },
    { label: 'Completed', data: [20, 9, 10] },
  ],
  average: 12,
  summary: REPLACED_SUMMARY,
});

// A payload this chart cannot read. The chart reports it once, and the host must not add a second
// entry: two would mean the host had parsed the payload as well.
const NOT_JSON = '{oops';

/** A host element carrying the attributes the Rails helper writes, not yet connected. */
function createHost(attributeValues:Record<string, string> = {}):HTMLElement {
  const element = document.createElement(TAG);

  Object.entries(attributeValues).forEach(([name, value]) => element.setAttribute(name, value));

  return element;
}

function connect(...elements:HTMLElement[]):void {
  act(() => {
    document.body.append(...elements);
  });
}

function disconnect(...elements:HTMLElement[]):void {
  act(() => {
    elements.forEach((element) => element.remove());
  });
}

/** The node the host renders its React tree into, created on the first connect. */
function mountNodeOf(element:HTMLElement):HTMLDivElement {
  const mountNode = element.firstElementChild;

  if (!(mountNode instanceof HTMLDivElement)) {
    throw new Error('the element created no mount node');
  }

  return mountNode;
}

/** The chart's canvas, once the payload has reached the drawing. */
function canvasOf(element:HTMLElement):HTMLCanvasElement|null {
  return element.querySelector<HTMLCanvasElement>('canvas[role="img"]');
}

/** The canvas the element has drawn on, which the case fails on when there is none. */
function drawnCanvasOf(element:HTMLElement):HTMLCanvasElement {
  const canvas = canvasOf(element);

  if (canvas === null) {
    throw new Error('the element drew no canvas');
  }

  return canvas;
}

let consoleErrorSpy:MockInstance<typeof console.error>;

beforeEach(() => {
  // The diagnostics are what the unreadable-payload cases assert, so they are captured rather than
  // printed. Every other case asserts the spy was left alone.
  consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  Object.entries(CSS_VARIABLES).forEach(([name, value]) => document.body.style.setProperty(name, value));
});

afterEach(() => {
  act(() => {
    document.body.replaceChildren();
  });

  // `document.body` is shared by every spec file in the page, and a failed case can leave an
  // element connected; the host removes its own body classes, this clears anything it missed.
  document.body.className = '';
  Object.keys(CSS_VARIABLES).forEach((name) => document.body.style.removeProperty(name));

  consoleErrorSpy.mockRestore();
});

describe('registering the tag', () => {
  it('registers op-react-velocity-chart when the module is evaluated', () => {
    const registered = customElements.get(TAG);

    expect(registered).toBeDefined();
    // The Rails helper writes this tag, so the module's own import is what has to have upgraded it;
    // an element created before the registration would stay an unknown element forever.
    expect(document.createElement(TAG)).toBeInstanceOf(registered!);
  });
});

describe('a payload the widget sends', () => {
  it('draws it on a canvas once the element connects', async () => {
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: ready() });

    connect(element);

    await vi.waitFor(() => expect(canvasOf(element)).not.toBeNull());

    // A canvas without a chart.js instance has no bars, no axes and no legend.
    expect(Chart.getChart(drawnCanvasOf(element))).toBeDefined();
    // A payload the chart could draw reports nothing, and the host adds no diagnostic of its own.
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it('keeps the classes the Rails call site put on the element', async () => {
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: ready() });

    element.className = 'd-block';

    connect(element);

    await vi.waitFor(() => expect(canvasOf(element)).not.toBeNull());

    // The widget template passes `d-block` and the element adds none of its own: the class list
    // belongs to the call site and has to keep applying once the view is mounted inside it.
    expect(element.className).toBe('d-block');

    disconnect(element);

    expect(element.className).toBe('d-block');
  });

  it('draws no headline of its own, leaving the words above the chart to the server', async () => {
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: ready() });

    connect(element);

    await vi.waitFor(() => expect(canvasOf(element)).not.toBeNull());

    // The velocity and its average are rendered by the Rails template in the rows above the element,
    // so a visible word inside the element would be a headline this host had invented. Everything it
    // does render carries the payload's own words, and all of it belongs to the spoken description.
    const visibleText = Array.from(element.querySelectorAll('*'))
      .filter((node) => node.children.length === 0 && (node.textContent ?? '').trim() !== '')
      .filter((node) => node.closest('.sr-only') === null)
      .map((node) => (node.textContent ?? '').trim());

    expect(visibleText).toEqual([]);
    // The attribute's payload did arrive unchanged: the summary the server wrote is what the reader
    // is told, down to its own words and its own numbers.
    expect(element.textContent).toContain(SUMMARY);
  });
});

describe('a payload the page replaces in place', () => {
  it('draws the new payload in the chart it already mounted', async () => {
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: ready() });

    connect(element);

    await vi.waitFor(() => expect(element.textContent).toContain(SUMMARY));

    const firstClient = queryClientOf(element);
    const mountNode = mountNodeOf(element);

    act(() => {
      element.setAttribute(CHART_DATA_ATTRIBUTE, REPLACED);
    });

    // The attribute is observed, so the payload a page writes into the element reaches the chart
    // without the element being replaced: one canvas, one mount node and one client throughout, and
    // the words the reader is told are the new payload's own.
    await vi.waitFor(() => expect(element.textContent).toContain(REPLACED_SUMMARY));

    expect(element.textContent).not.toContain(SUMMARY);
    expect(element.querySelectorAll('canvas[role="img"]')).toHaveLength(1);
    expect(element.firstElementChild).toBe(mountNode);
    expect(queryClientOf(element)).toBe(firstClient);
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });
});

describe('a payload holding nothing to draw', () => {
  it('shows the blankslate in place of the canvas, and reports nothing', async () => {
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: NOTHING_TO_DRAW });

    connect(element);

    await vi.waitFor(() => expect(element.querySelector('.blankslate')).not.toBeNull());

    expect(element.querySelector('.blankslate-container')).not.toBeNull();
    expect(element.querySelector('canvas')).toBeNull();
    // A sprint without velocity is not a defect, so nothing is reported for it.
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });
});

describe('an element the server left without a payload', () => {
  it.each<[string, Record<string, string>]>([
    ['no chart-data attribute at all', {}],
    ['a blank chart-data attribute', { [CHART_DATA_ATTRIBUTE]: '   ' }],
    ['a chart-data attribute holding no text', { [CHART_DATA_ATTRIBUTE]: '' }],
  ])('shows the blankslate and reports nothing when it carries %s', async (_description, attributeValues) => {
    const element = createHost(attributeValues);

    connect(element);

    await vi.waitFor(() => expect(element.querySelector('.blankslate')).not.toBeNull());

    expect(element.querySelector('canvas')).toBeNull();
    // An attribute with no text is no payload rather than an unreadable one: the chart shows its
    // no-results state and there is nothing to report. The host hands the attribute on unparsed, so an
    // entry here would mean the host had parsed the payload too.
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });
});

describe('a payload the chart cannot read', () => {
  it('shows the blankslate in place of the canvas and reports the payload exactly once', async () => {
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: NOT_JSON });

    connect(element);

    await vi.waitFor(() => expect(element.querySelector('.blankslate')).not.toBeNull());

    expect(element.querySelector('canvas')).toBeNull();
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
    expect(String(consoleErrorSpy.mock.calls[0][0])).toContain('it is not valid JSON');
  });
});

describe('disconnecting', () => {
  it('unmounts the view, releases the client and destroys the chart instance', async () => {
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: ready() });

    connect(element);

    await vi.waitFor(() => expect(canvasOf(element)).not.toBeNull());

    const canvas = drawnCanvasOf(element);
    const mountNode = mountNodeOf(element);

    expect(queryClientOf(element)).toBeDefined();
    expect(Chart.getChart(canvas)).toBeDefined();

    disconnect(element);

    // The mount node stays for a reconnect, emptied of the tree that lived in it.
    expect(mountNode.childElementCount).toBe(0);
    expect(queryClientOf(element)).toBeUndefined();
    expect(element.querySelector('canvas')).toBeNull();
    // Nothing is left on the canvas for a later mount, or a later page, to find.
    expect(Chart.getChart(canvas)).toBeUndefined();
  });

  it('mounts one fresh tree with a new client when it connects again', async () => {
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: ready() });

    connect(element);

    await vi.waitFor(() => expect(canvasOf(element)).not.toBeNull());

    const firstClient = queryClientOf(element);

    expect(firstClient).toBeDefined();

    disconnect(element);
    connect(element);

    await vi.waitFor(() => expect(canvasOf(element)).not.toBeNull());

    // One canvas and a client of its own: a second canvas would be a tree mounted twice, and the
    // first mount's client would be a cache outliving the view that filled it.
    expect(element.querySelectorAll('canvas[role="img"]')).toHaveLength(1);
    expect(queryClientOf(element)).toBeDefined();
    expect(queryClientOf(element)).not.toBe(firstClient);
  });
});

describe('two charts on one page', () => {
  it('gives each of them its own client and leaves the other drawn when one disconnects', async () => {
    const first = createHost({ [CHART_DATA_ATTRIBUTE]: ready() });
    const second = createHost({ [CHART_DATA_ATTRIBUTE]: ready() });

    connect(first, second);

    await vi.waitFor(() => {
      expect(canvasOf(first)).not.toBeNull();
      expect(canvasOf(second)).not.toBeNull();
    });

    const firstClient = queryClientOf(first);
    const secondClient = queryClientOf(second);
    const secondCanvas = drawnCanvasOf(second);

    expect(firstClient).toBeDefined();
    expect(secondClient).toBeDefined();
    expect(firstClient).not.toBe(secondClient);

    disconnect(first);

    expect(queryClientOf(first)).toBeUndefined();
    expect(queryClientOf(second)).toBe(secondClient);
    // The chart still connected keeps drawing: a disconnect that took the page's chart with it
    // would mean two mounts that share nothing had state in common.
    expect(canvasOf(second)).toBe(secondCanvas);
    expect(Chart.getChart(secondCanvas)).toBeDefined();
  });
});

describe('the browser state it leaves', () => {
  it('writes nothing into local or session storage while it is mounted', async () => {
    // Spec files share one browser page, so the assertion is that one mount and its teardown add
    // nothing to either store, not that an earlier file left no entry behind.
    const localBefore = localStorage.length;
    const sessionBefore = sessionStorage.length;
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: ready() });

    connect(element);

    await vi.waitFor(() => expect(canvasOf(element)).not.toBeNull());

    disconnect(element);

    expect(localStorage.length).toBe(localBefore);
    expect(sessionStorage.length).toBe(sessionBefore);
  });
});
