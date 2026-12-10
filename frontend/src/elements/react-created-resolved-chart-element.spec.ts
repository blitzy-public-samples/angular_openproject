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

// The `op-react-created-resolved-chart` host as the sprint report renders it: the payload the server
// wrote into the element's one attribute reaches the chart unchanged, the drawing lands on a canvas
// the element owns, the classes the Rails call site put on the element survive the mount, and a
// disconnect releases the chart instance, the query client and the React tree.
//
// The chart's own contract -- its two series, the band between them, their colours, the axes, the
// legend and the spoken description -- belongs to CreatedResolvedChart.spec.ts and is not asserted
// again here. What these cases pin is the host around it, over the same payload that spec holds, so
// a change to what the widget emits shows up in both.
//
// No network is involved: the payload arrives as an attribute, so nothing here stubs `fetch`.

import { act } from 'react';
import { Chart } from 'chart.js';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { MockInstance } from 'vitest';
import { queryClientOf } from './react-element-base';
import './react-created-resolved-chart-element';

// These cases mount custom elements themselves instead of going through Testing Library's `render`,
// so React has to be told that `act` is in charge. Every connect and disconnect below runs inside
// `act`, which is what flushes the commit the assertions then read.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?:boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TAG = 'op-react-created-resolved-chart';
const CHART_DATA_ATTRIBUTE = 'chart-data';

// The window the server charted, as the payload states it: the sprint's own window rather than the
// extent of the points, because the axis is drawn from the payload and not from the data.
const RANGE = { from: '2026-10-12T00:00:00.000Z', to: '2026-10-23T23:59:59.999Z' };

// Both series are counted at the same instants, which is why the payload holds them together.
const MORNING = '2026-10-12T09:00:00.000Z';

const CREATED_LABEL = 'Created';
const RESOLVED_LABEL = 'Resolved';

// The payload Rails finished, the one CreatedResolvedChart.spec.ts draws from as well: a work package
// created that morning and one resolved. The host must not alter a byte of it on the way through.
const CREATED_RESOLVED_DATA = {
  step: 'hour',
  range: RANGE,
  series: [
    { id: 'created', label: CREATED_LABEL, data: [{ x: MORNING, y: 2 }] },
    { id: 'resolved', label: RESOLVED_LABEL, data: [{ x: MORNING, y: 1 }] },
  ],
  nonWorkingIntervals: [],
};

/** The payload as the attribute carries it, which is how the view receives it. */
const ready = ():string => JSON.stringify(CREATED_RESOLVED_DATA);

// A sprint report of a sprint in which nothing was opened or resolved: the payload is well formed
// and simply holds no series, which is the chart's no-results decision rather than a defect.
const NOTHING_TO_DRAW = JSON.stringify({ ...CREATED_RESOLVED_DATA, series: [] });

// The same sprint re-sent with both series renamed and recounted: the payload a page writes into the
// element when the figures under the drawing change.
const REPLACED_CREATED_LABEL = 'Opened';
const REPLACED_RESOLVED_LABEL = 'Closed';
const REPLACED_DATA = {
  ...CREATED_RESOLVED_DATA,
  series: [
    { id: 'created', label: REPLACED_CREATED_LABEL, data: [{ x: MORNING, y: 5 }] },
    { id: 'resolved', label: REPLACED_RESOLVED_LABEL, data: [{ x: MORNING, y: 2 }] },
  ],
};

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

/** The chart.js instance the element drew, found by the canvas it drew on. */
function chartOf(element:HTMLElement):Chart {
  const chart = Chart.getChart(drawnCanvasOf(element));

  if (chart === undefined) {
    throw new Error('the canvas carries no chart');
  }

  return chart;
}

let consoleErrorSpy:MockInstance<typeof console.error>;

beforeEach(() => {
  // The diagnostics are what the unreadable-payload cases assert, so they are captured rather than
  // printed. Every other case asserts the spy was left alone.
  consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  act(() => {
    document.body.replaceChildren();
  });

  // `document.body` is shared by every spec file in the page, and a failed case can leave an
  // element connected; the host adds no body class of its own, and this clears anything one missed.
  document.body.className = '';

  consoleErrorSpy.mockRestore();
});

describe('registering the tag', () => {
  it('registers op-react-created-resolved-chart when the module is evaluated', () => {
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

    // A canvas without a chart.js instance has no lines, no axes and no legend.
    expect(Chart.getChart(drawnCanvasOf(element))).toBeDefined();
    // A payload the chart could draw reports nothing, and the host adds no diagnostic of its own.
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it('hands the payload to the chart as the server wrote it', async () => {
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: ready() });

    connect(element);

    await vi.waitFor(() => expect(canvasOf(element)).not.toBeNull());

    // The chart drew the two series the attribute names, under the labels the server gave them: the
    // attribute crossed this host unparsed and unreordered, which is the whole reason a Rails view can
    // swap its Angular element for this one without touching what it emits.
    expect(chartOf(element).data.datasets.map((dataset) => dataset.label))
      .toEqual([CREATED_LABEL, RESOLVED_LABEL]);
    expect(element.getAttribute(CHART_DATA_ATTRIBUTE)).toBe(ready());
  });

  it('keeps the classes the Rails call site put on the element', async () => {
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: ready() });

    element.className = 'd-block';

    connect(element);

    await vi.waitFor(() => expect(canvasOf(element)).not.toBeNull());

    // The widget template passes `d-block` for the chart's sizing and the element adds none of its
    // own: the class list belongs to the call site and has to keep applying once the view is mounted
    // inside it.
    expect(element.className).toBe('d-block');

    disconnect(element);

    expect(element.className).toBe('d-block');
  });
});

describe('a payload the page replaces in place', () => {
  it('draws the new payload in the chart it already mounted', async () => {
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: ready() });

    connect(element);

    await vi.waitFor(() => expect(element.textContent).toContain(CREATED_LABEL));

    const firstClient = queryClientOf(element);
    const mountNode = mountNodeOf(element);

    act(() => {
      element.setAttribute(CHART_DATA_ATTRIBUTE, JSON.stringify(REPLACED_DATA));
    });

    // The attribute is observed, so the payload a page writes into the element reaches the chart
    // without the element being replaced: one canvas, one mount node and one client throughout. The
    // payload's own labels are what changed, and they are what the reader is told.
    await vi.waitFor(() => expect(element.textContent).toContain(REPLACED_CREATED_LABEL));

    expect(element.textContent).not.toContain(CREATED_LABEL);
    expect(element.textContent).not.toContain(RESOLVED_LABEL);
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
    // A sprint in which nothing was opened or resolved is not a defect, so nothing is reported for it.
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
    // An attribute with no text is no payload rather than a malformed one: the chart shows its no-results
    // state and there is nothing to report. The host hands the attribute on unparsed, so an entry here
    // would mean the host had parsed it.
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
    expect(String(consoleErrorSpy.mock.calls[0][0])).toContain('is not valid JSON');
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
