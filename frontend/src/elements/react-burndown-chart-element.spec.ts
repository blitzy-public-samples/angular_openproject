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

// The `op-react-burndown-chart` host as the sprint report's widget renders it: the payload the server
// wrote into the element's `chart-data` attribute reaches the chart unchanged, the drawing lands on a
// canvas the element owns, the class the Rails call site put on the element survives the mount, and a
// disconnect releases the chart instance, the query client and the React tree.
//
// The chart's own contract — the aria label it names itself with, the description it points at, the
// colours it reads off the theme and the summary it composes — belongs to BurndownChart.spec.ts and is
// not asserted again here. What these cases pin is the host around it, over the same fixture that spec
// holds, so a change to what the widget emits shows up in both.
//
// No network is involved: the payload arrives as an attribute, so nothing here stubs `fetch`.

import { act } from 'react';
import { Chart } from 'chart.js';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { MockInstance } from 'vitest';
import { queryClientOf } from './react-element-base';
import './react-burndown-chart-element';

// These cases mount custom elements themselves instead of going through Testing Library's `render`, so
// React has to be told that `act` is in charge. Every connect and disconnect below runs inside `act`,
// which is what flushes the commit the assertions then read.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?:boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TAG = 'op-react-burndown-chart';
const CHART_DATA_ATTRIBUTE = 'chart-data';

// The window the widget charts, and the word Rails gives the series it draws. The label is the
// payload's own, which is what lets a case below show the attribute arrived unchanged.
const RANGE = { from: '2026-10-12T00:00:00.000Z', to: '2026-10-23T23:59:59.999Z' };
const REMAINING_LABEL = 'Remaining story points';

// The templates of the strings the chart composes its spoken summary from. A key that is not named
// here answers with itself, which is all a host case needs of it: no case below asserts a sentence.
const TRANSLATIONS:Record<string, string> = {
  'js.burndown_chart.chart_summary': 'Burndown chart data: {{days}}.',
  'js.burndown_chart.chart_day': 'Day {{day}}: {{values}}',
  'js.burndown_chart.chart_value': '{{label}}: {{value}}',
};

// The theme's properties, which every colour the chart paints is read from. The chart carries a
// fallback for each, and stating them here keeps a case from drawing in those fallbacks unnoticed.
const CSS_VARIABLES:Record<string, string> = {
  '--display-red-scale-6': '#c50d28',
  '--display-red-scale-2': '#fda5a7',
  '--fgColor-muted': '#59636e',
  '--bgColor-neutral-muted': '#818b981f',
  '--body-font-color': '#1f2328',
  '--borderColor-muted': '#d0d7de',
};

function format(template:string, options:Record<string, unknown>):string {
  return Object.entries(options).reduce(
    (text, [name, value]) => text.replaceAll(`{{${name}}}`, String(value)),
    template,
  );
}

/** What the stubbed translator answers, so a case can name a key instead of a sentence. */
function translate(key:string, options:Record<string, unknown> = {}):string {
  return format(TRANSLATIONS[key] ?? key, options);
}

/** The payload as Rails writes it into the element: a JSON object, handed over as one string. */
function chartData(series:unknown[], step:'day'|'hour' = 'hour'):string {
  return JSON.stringify({
    step, range: RANGE, series, nonWorkingIntervals: [],
  });
}

// The smallest payload the widget emits for a sprint with something left to burn down, and the one
// BurndownChart.spec.ts holds: one sampled day of the remaining series.
const READY = chartData([
  { id: 'remaining', label: REMAINING_LABEL, data: [{ x: '2026-10-12T23:59:59.999Z', y: 8 }] },
]);

// The same sprint, re-sent with the day counted again: the payload a page writes into the element when
// the sprint's figures change under it.
const REPLACED = chartData([
  { id: 'remaining', label: REMAINING_LABEL, data: [{ x: '2026-10-12T23:59:59.999Z', y: 3 }] },
]);

// A sprint whose series were never sampled: the payload is well formed and holds nothing, which is the
// chart's no-results decision rather than a defect.
const NOTHING_TO_DRAW = chartData([]);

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
  vi.stubGlobal('I18n', { locale: 'en', t: translate });
  Object.entries(CSS_VARIABLES).forEach(([name, value]) => document.body.style.setProperty(name, value));
});

afterEach(() => {
  act(() => {
    document.body.replaceChildren();
  });

  // `document.body` is shared by every spec file in the page, and a failed case can leave an element
  // connected; the host removes its own body classes, this clears anything it missed.
  document.body.className = '';
  Object.keys(CSS_VARIABLES).forEach((name) => document.body.style.removeProperty(name));

  consoleErrorSpy.mockRestore();
  vi.unstubAllGlobals();
});

describe('registering the tag', () => {
  it('registers op-react-burndown-chart when the module is evaluated', () => {
    const registered = customElements.get(TAG);

    expect(registered).toBeDefined();
    // The Rails helper writes this tag, so the module's own import is what has to have upgraded it; an
    // element created before the registration would stay an unknown element forever.
    expect(document.createElement(TAG)).toBeInstanceOf(registered!);
  });
});

describe('a payload the widget sends', () => {
  it('draws it on a canvas once the element connects', async () => {
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: READY });

    connect(element);

    await vi.waitFor(() => expect(canvasOf(element)).not.toBeNull());

    // A canvas without a chart.js instance has no axes, no legend and no lines.
    expect(Chart.getChart(drawnCanvasOf(element))).toBeDefined();
    // A payload the chart could draw reports nothing, and the host adds no diagnostic of its own.
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it('hands the attribute to the chart unchanged', async () => {
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: READY });

    connect(element);

    await vi.waitFor(() => expect(canvasOf(element)).not.toBeNull());

    // The words and the number below are the payload's, and they reach the reader only through the
    // chart's spoken description, so their presence is the attribute surviving the element: a host
    // that parsed, re-encoded or dropped the payload would not render them.
    expect(element.textContent).toContain(`${REMAINING_LABEL}: 8`);
  });

  it('keeps the class the Rails call site put on the element', async () => {
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: READY });

    // The widget template passes `d-block` alongside the payload.
    element.className = 'd-block';

    connect(element);

    await vi.waitFor(() => expect(canvasOf(element)).not.toBeNull());

    // The class list belongs to the call site: the host adds none of its own and removes none, so the
    // styling the element is given keeps applying around the mounted view.
    expect(element.className).toBe('d-block');

    disconnect(element);

    expect(element.className).toBe('d-block');
  });
});

describe('a payload the page replaces in place', () => {
  it('draws the new payload in the chart it already mounted', async () => {
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: READY });

    connect(element);

    await vi.waitFor(() => expect(element.textContent).toContain(`${REMAINING_LABEL}: 8`));

    const firstClient = queryClientOf(element);
    const mountNode = mountNodeOf(element);

    act(() => {
      element.setAttribute(CHART_DATA_ATTRIBUTE, REPLACED);
    });

    // The attribute is observed, so the payload a page writes into the element reaches the chart
    // without the element being replaced: one canvas, one mount node and one client throughout.
    await vi.waitFor(() => expect(element.textContent).toContain(`${REMAINING_LABEL}: 3`));

    expect(element.textContent).not.toContain(`${REMAINING_LABEL}: 8`);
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

    expect(element.querySelector('canvas')).toBeNull();
    // A sprint without a sampled series is not a defect, so nothing is reported for it.
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });
});

describe('an element the server left without a payload', () => {
  // An absent attribute and a blank one are one thing to this host: no payload at all. There is no text
  // to read, so the chart's own no-results state is the answer and there is no defect to report.
  it.each<[string, Record<string, string>]>([
    ['no chart-data attribute at all', {}],
    ['a blank chart-data attribute', { [CHART_DATA_ATTRIBUTE]: '   ' }],
    ['a chart-data attribute holding no text', { [CHART_DATA_ATTRIBUTE]: '' }],
  ])('shows the blankslate and reports nothing when the element carries %s', async (_description, attributeValues) => {
    const element = createHost(attributeValues);

    connect(element);

    await vi.waitFor(() => expect(element.querySelector('.blankslate')).not.toBeNull());

    expect(element.querySelector('canvas')).toBeNull();
    // An attribute with no text is no payload rather than a malformed one, so nothing is reported -- and
    // the host still hands the attribute on unparsed, so a second entry would mean it had parsed it.
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });
});

describe('a payload the chart cannot read', () => {
  // The empty JSON string is text, and it is not the object a chart draws, so it is malformed like any
  // other unreadable payload: the chart reports it once.
  it('shows the blankslate and reports the empty JSON string exactly once', async () => {
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: '""' });

    connect(element);

    await vi.waitFor(() => expect(element.querySelector('.blankslate')).not.toBeNull());

    expect(element.querySelector('canvas')).toBeNull();
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
    expect(String(consoleErrorSpy.mock.calls[0][0])).toContain('The chart data cannot be drawn');
  });

  it('shows the blankslate in place of the canvas and reports the payload exactly once', async () => {
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: NOT_JSON });

    connect(element);

    await vi.waitFor(() => expect(element.querySelector('.blankslate')).not.toBeNull());

    expect(element.querySelector('canvas')).toBeNull();
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
    // Reported by the chart that could not read it, naming the payload rather than the host.
    expect(String(consoleErrorSpy.mock.calls[0][0])).toContain('The chart data cannot be drawn');
  });
});

describe('disconnecting', () => {
  it('unmounts the view, releases the client and destroys the chart instance', async () => {
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: READY });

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
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: READY });

    connect(element);

    await vi.waitFor(() => expect(canvasOf(element)).not.toBeNull());

    const firstClient = queryClientOf(element);

    expect(firstClient).toBeDefined();

    disconnect(element);
    connect(element);

    await vi.waitFor(() => expect(canvasOf(element)).not.toBeNull());

    // One canvas and a client of its own: a second canvas would be a tree mounted twice, and the first
    // mount's client would be a cache outliving the view that filled it.
    expect(element.querySelectorAll('canvas[role="img"]')).toHaveLength(1);
    expect(queryClientOf(element)).toBeDefined();
    expect(queryClientOf(element)).not.toBe(firstClient);
  });
});

describe('two charts on one page', () => {
  it('gives each of them its own client and leaves the other drawn when one disconnects', async () => {
    const first = createHost({ [CHART_DATA_ATTRIBUTE]: READY });
    const second = createHost({ [CHART_DATA_ATTRIBUTE]: READY });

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
    // The chart still connected keeps drawing: a disconnect that took the page's other chart with it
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
    const element = createHost({ [CHART_DATA_ATTRIBUTE]: READY });

    connect(element);

    await vi.waitFor(() => expect(canvasOf(element)).not.toBeNull());

    disconnect(element);

    expect(localStorage.length).toBe(localBefore);
    expect(sessionStorage.length).toBe(sessionBefore);
  });
});
