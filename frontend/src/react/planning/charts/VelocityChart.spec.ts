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

// The velocity chart as the sprint report renders it: the payload drawn on a canvas the reader is
// told about rather than shown, the colours, the legend and the axes the Angular chart drew with,
// the blankslate a payload with nothing in it earns, the diagnostic a payload this chart cannot draw
// earns once, the payload's own words rendered as text rather than as markup, and the chart.js
// instance released when the view goes away.
//
// The fixtures are the ones the Angular chart's spec holds, so these examples pin the behaviour that
// chart had rather than describing a new one.

import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { Chart } from 'chart.js';
import type { LegendItem } from 'chart.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { MAX_LABEL_LENGTH, VelocityChart } from './VelocityChart';
import AverageLinePlugin, { AVERAGE_LINE_DASH, isAverageLineVisible } from './plugins/averageLine';

// The payload's own words, written by the server: this component translates nothing it draws, and no
// case here asserts a sentence of its own.
const SUMMARY = 'Bar chart of committed and completed story points of the last 2 sprints. Average velocity: 14.5 SP.';
const SPRINT_COLUMN_TITLE = 'Sprint';
const AVERAGE_LABEL = 'Average';
const Y_AXIS_TITLE = 'Story points';

const LOCALE = 'en';

// The velocity of the last two sprints, as the server finished it.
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
const NO_SPRINTS = ready({ labels: [] });
const NO_VALUES = ready({
  datasets: VELOCITY_DATA.datasets.map((dataset) => ({ ...dataset, data: [] })),
});

// Two payloads this chart cannot draw, each for a reason of its own.
const NOT_JSON = '{"labels":[';
const LABELS_NOT_TEXT = ready({ labels: SPRINT_COLUMN_TITLE });

// The three shapes the x axis meets: a short sprint name, one of exactly the greatest length the
// axis shows whole, and one that runs past it.
const SHORT_LABEL = 'Sprint 1';
const EXACT_LENGTH_LABEL = 'Fifteen chars!!';
const LONG_LABEL = 'A sprint with a very long name';

// A payload whose words look like markup, written the way a work package subject or a meeting title
// could arrive. The handler is inert: nothing here calls it, and the flag it would set is the proof
// that no browser parsed the string.
const HOSTILE_TEXT = '<img src=x onerror="window.__pwned = true"><b>bold</b>';
const HOSTILE_FLAG = '__pwned';

const tMock = vi.fn((key:string) => `t:${key}`);

/** The flag a hostile payload would set had a browser ever parsed it as markup. */
function hostileFlag():unknown {
  return (window as unknown as Record<string, unknown>)[HOSTILE_FLAG];
}

function canvasOf(container:HTMLElement):HTMLCanvasElement {
  const canvas = container.querySelector<HTMLCanvasElement>('canvas');

  if (canvas === null) {
    throw new Error('the chart drew no canvas');
  }

  return canvas;
}

/** The element the canvas names with the given `aria-*` attribute, resolved the way a reader does. */
function referenced(canvas:HTMLCanvasElement, attribute:string):HTMLElement {
  const id = canvas.getAttribute(attribute);
  const element = id === null ? null : document.getElementById(id);

  if (element === null) {
    throw new Error(`the canvas points its ${attribute} at nothing`);
  }

  return element;
}

function rowsOf(table:HTMLElement):string[][] {
  return Array.from(table.querySelectorAll('tr'))
    .map((row) => Array.from(row.children).map((cell) => (cell.textContent ?? '').trim()));
}

/** The chart.js instance the component drew, found by the canvas it drew on. */
function chartOf(container:HTMLElement):Chart {
  const chart = Chart.getChart(canvasOf(container));

  if (chart === undefined) {
    throw new Error('the canvas carries no chart');
  }

  return chart;
}

/** The chart's plugin options, `primer-colors` included: chart.js holds no type for that id. */
function pluginOptionsOf(chart:Chart):Record<string, Record<string, unknown>> {
  return chart.options.plugins as Record<string, Record<string, unknown>>;
}

/** One of the chart's axes, as the plain option object chart.js resolved it to. */
function scaleOf(chart:Chart, axis:'x' | 'y'):Record<string, unknown> {
  return (chart.options.scales as unknown as Record<string, Record<string, unknown>>)[axis];
}

function legendOf(chart:Chart):NonNullable<Chart['legend']> {
  const { legend } = chart;

  if (legend === undefined) {
    throw new Error('the chart drew no legend');
  }

  return legend;
}

function legendItemsOf(chart:Chart):LegendItem[] {
  const { legendItems } = legendOf(chart);

  if (legendItems === undefined) {
    throw new Error('the chart drew no legend entries');
  }

  return legendItems;
}

type TickFormatter = (this:{ getLabelForValue:(value:number) => string }, value:number) => string;

/** The x axis's tick formatter, asked for a label the way chart.js asks it. */
function tickLabelOf(chart:Chart, label:string):string {
  const { callback } = scaleOf(chart, 'x').ticks as { callback:TickFormatter };

  return callback.call({ getLabelForValue: () => label }, 0);
}

let consoleErrorSpy:MockInstance<typeof console.error> | undefined;
let destroySpy:MockInstance<typeof Chart.prototype.destroy> | undefined;

const silence = () => {
  // Intentionally empty: the diagnostic itself is what these cases assert.
  consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
};

beforeEach(() => {
  tMock.mockClear();
  vi.stubGlobal('I18n', { t: tMock, locale: LOCALE });
  Object.entries(CSS_VARIABLES).forEach(([name, value]) => document.body.style.setProperty(name, value));
});

afterEach(() => {
  cleanup();
  // A hostile payload never sets this, and clearing it keeps one that did from outliving its case.
  Reflect.deleteProperty(window, HOSTILE_FLAG);
  Object.keys(CSS_VARIABLES).forEach((name) => document.body.style.removeProperty(name));
  consoleErrorSpy?.mockRestore();
  consoleErrorSpy = undefined;
  destroySpy?.mockRestore();
  destroySpy = undefined;
  vi.unstubAllGlobals();
});

describe('a payload the chart can draw', () => {
  it('draws the chart on a canvas', () => {
    const { container } = render(createElement(VelocityChart, { chartData: ready() }));

    expect(canvasOf(container)).toBeInTheDocument();
    // The canvas is the chart's own: chart.js keeps one instance per canvas, and a canvas without
    // one has no bars, no axes and no legend.
    expect(Chart.getChart(canvasOf(container))).toBeDefined();
  });

  it('exposes the canvas as an image named by the summary the payload carries', () => {
    silence();

    const { container } = render(createElement(VelocityChart, { chartData: ready() }));
    const summary = referenced(canvasOf(container), 'aria-labelledby');

    expect(canvasOf(container)).toHaveAttribute('role', 'img');
    expect(summary.tagName).toBe('P');
    expect(summary).toHaveClass('sr-only');
    expect(summary).toHaveTextContent(SUMMARY);
    // A payload the chart drew reports nothing.
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it('describes the canvas with a table of the payload\'s own values', () => {
    const { container } = render(createElement(VelocityChart, { chartData: ready() }));
    const table = referenced(canvasOf(container), 'aria-describedby');

    expect(table.tagName).toBe('TABLE');
    expect(table).toHaveClass('sr-only');
    expect(rowsOf(table)).toEqual([
      [SPRINT_COLUMN_TITLE, 'Committed', 'Completed'],
      ['Sprint 1', '21', '20'],
      ['A sprint with a very long name', '13', '9'],
    ]);
  });

  it('gives every sprint one cell per dataset the payload carries', () => {
    const single = ready({ datasets: [{ label: 'Committed', data: [21, 13] }] });
    const { container } = render(createElement(VelocityChart, { chartData: single }));

    expect(rowsOf(referenced(canvasOf(container), 'aria-describedby'))).toEqual([
      [SPRINT_COLUMN_TITLE, 'Committed'],
      ['Sprint 1', '21'],
      ['A sprint with a very long name', '13'],
    ]);
  });

  it('marks the table\'s header cells up as column and row headers', () => {
    const { container } = render(createElement(VelocityChart, { chartData: ready() }));
    const table = referenced(canvasOf(container), 'aria-describedby');

    expect(Array.from(table.querySelectorAll('thead th')).map((cell) => cell.getAttribute('scope')))
      .toEqual(['col', 'col', 'col']);
    expect(Array.from(table.querySelectorAll('tbody th')).map((cell) => cell.getAttribute('scope')))
      .toEqual(['row', 'row']);
  });

  it('gives every chart mounted on the page its own four ids', () => {
    const first = render(createElement(VelocityChart, { chartData: ready() }));
    const second = render(createElement(VelocityChart, { chartData: ready() }));
    const ids = [first, second].flatMap(({ container }) => [
      canvasOf(container).getAttribute('aria-labelledby'),
      canvasOf(container).getAttribute('aria-describedby'),
    ]);

    // Four ids, each naming one element: a pair shared between the two charts would leave one canvas
    // naming the other chart's summary or its table.
    expect(ids).not.toContain(null);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('colours the committed series blue and the completed series green', () => {
    const { container } = render(createElement(VelocityChart, { chartData: ready() }));
    const [committed, completed] = chartOf(container).data.datasets;

    expect(committed).toEqual(expect.objectContaining({
      label: 'Committed',
      data: [21, 13],
      backgroundColor: CSS_VARIABLES['--display-blue-scale-2'],
      borderColor: CSS_VARIABLES['--display-blue-scale-6'],
      borderWidth: 1,
    }));
    expect(completed).toEqual(expect.objectContaining({
      label: 'Completed',
      data: [20, 9],
      backgroundColor: CSS_VARIABLES['--display-green-scale-2'],
      borderColor: CSS_VARIABLES['--display-green-scale-6'],
    }));
  });

  it('keeps the global Primer colours plugin from overriding those colours', () => {
    const { container } = render(createElement(VelocityChart, { chartData: ready() }));

    expect(pluginOptionsOf(chartOf(container))['primer-colors']).toEqual({ enabled: false });
  });

  it('draws with the average line plugin', () => {
    const { container } = render(createElement(VelocityChart, { chartData: ready() }));

    expect((chartOf(container).config.plugins ?? []).map((plugin) => plugin.id)).toContain(AverageLinePlugin.id);
  });

  it.each<[string, string]>([
    ['en', '14.5'],
    ['de', '14,5'],
  ])('writes the average for a %s reader as %s', (locale, averageLabel) => {
    vi.stubGlobal('I18n', { t: tMock, locale });
    const { container } = render(createElement(VelocityChart, { chartData: ready() }));

    expect(pluginOptionsOf(chartOf(container)).averageLine).toEqual(expect.objectContaining({
      value: 14.5,
      label: averageLabel,
      color: CSS_VARIABLES['--fgColor-muted'],
    }));
  });

  it('colours the average label like the values it draws', () => {
    const { container } = render(createElement(VelocityChart, { chartData: ready() }));
    const plugins = pluginOptionsOf(chartOf(container));

    expect(plugins.averageLine.labelColor).toBe(plugins.datalabels.color);
    expect(plugins.datalabels.color).toBe(CSS_VARIABLES['--body-font-color']);
  });

  it('draws no average line for a payload without an average', () => {
    const { container } = render(createElement(VelocityChart, { chartData: ready({ average: null }) }));

    expect(pluginOptionsOf(chartOf(container)).averageLine).toEqual({});
  });

  it('titles the y axis with the payload\'s own title', () => {
    const { container } = render(createElement(VelocityChart, { chartData: ready() }));

    expect(scaleOf(chartOf(container), 'y').title)
      .toEqual(expect.objectContaining({ display: true, text: Y_AXIS_TITLE }));
  });

  it('keeps the y axis to three ticks', () => {
    const { container } = render(createElement(VelocityChart, { chartData: ready() }));

    expect(scaleOf(chartOf(container), 'y').ticks).toEqual(expect.objectContaining({ maxTicksLimit: 3 }));
  });

  it.each<[string, string]>([
    [SHORT_LABEL, SHORT_LABEL],
    [EXACT_LENGTH_LABEL, EXACT_LENGTH_LABEL],
    [LONG_LABEL, 'A sprint with…'],
  ])(`keeps the sprint name %s on the x axis as %s, shortening only what runs past ${MAX_LABEL_LENGTH} characters`, (label, expected) => {
    const { container } = render(createElement(VelocityChart, { chartData: ready() }));

    expect(tickLabelOf(chartOf(container), label)).toBe(expected);
  });

  describe('the legend', () => {
    it('shows the datasets as boxes followed by the dashed average line', () => {
      const { container } = render(createElement(VelocityChart, { chartData: ready() }));

      expect(legendItemsOf(chartOf(container)).map(({ text, pointStyle }) => [text, pointStyle])).toEqual([
        ['Committed', 'rect'],
        ['Completed', 'rect'],
        [AVERAGE_LABEL, 'line'],
      ]);
      expect(legendItemsOf(chartOf(container))[2]).toEqual(expect.objectContaining({
        strokeStyle: CSS_VARIABLES['--fgColor-muted'],
        lineDash: AVERAGE_LINE_DASH,
      }));
    });

    it('leaves the average line out for a payload without an average', () => {
      const { container } = render(createElement(VelocityChart, { chartData: ready({ average: null }) }));

      expect(legendItemsOf(chartOf(container)).map(({ text }) => text)).toEqual(['Committed', 'Completed']);
    });

    it('still hides a series when its legend entry is clicked', () => {
      const chart = chartOf(render(createElement(VelocityChart, { chartData: ready() })).container);
      const legend = legendOf(chart);

      legend.options.onClick.call(legend, {} as never, legendItemsOf(chart)[0], legend);

      expect(chart.isDatasetVisible(0)).toBe(false);
    });

    it('toggles the average line when its legend entry is clicked', () => {
      const chart = chartOf(render(createElement(VelocityChart, { chartData: ready() })).container);
      const legend = legendOf(chart);
      const clickAverage = () => legend.options.onClick.call(legend, {} as never, legendItemsOf(chart)[2], legend);

      clickAverage();

      expect(isAverageLineVisible(chart)).toBe(false);
      expect(legendItemsOf(chart)[2].hidden).toBe(true);
      expect([0, 1].map((index) => chart.isDatasetVisible(index))).toEqual([true, true]);

      clickAverage();

      expect(isAverageLineVisible(chart)).toBe(true);
      expect(legendItemsOf(chart)[2].hidden).toBe(false);
    });
  });
});

describe('a payload holding nothing to draw', () => {
  it.each<[string, string]>([
    ['no sprints at all', NO_SPRINTS],
    ['no value in any of them', NO_VALUES],
  ])('shows the blankslate in place of the canvas when the payload holds %s', (_name, chartData) => {
    silence();

    const { container } = render(createElement(VelocityChart, { chartData }));

    expect(container.querySelector('.blankslate-container')).not.toBeNull();
    expect(container.querySelector('.blankslate')).not.toBeNull();
    expect(container.querySelector('canvas')).toBeNull();
    // A sprint without velocity is not a defect, so nothing is reported for it.
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });
});

describe('a payload the chart cannot draw', () => {
  it('shows the blankslate in place of the canvas and reports the payload once', () => {
    silence();

    const { container } = render(createElement(VelocityChart, { chartData: NOT_JSON }));

    expect(container.querySelector('.blankslate-container')).not.toBeNull();
    expect(container.querySelector('canvas')).toBeNull();
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
    expect(consoleErrorSpy?.mock.calls[0][0]).toContain('The velocity chart cannot be drawn');
    expect(consoleErrorSpy?.mock.calls[0][0]).toContain('it is not valid JSON');
  });

  it('holds the report to one line per payload, whatever re-renders it goes through', () => {
    silence();

    const { rerender } = render(createElement(VelocityChart, { chartData: NOT_JSON }));

    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);

    rerender(createElement(VelocityChart, { chartData: NOT_JSON }));

    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);

    // A payload undrawable for another reason is another report, and earns its own line.
    rerender(createElement(VelocityChart, { chartData: LABELS_NOT_TEXT }));

    expect(consoleErrorSpy).toHaveBeenCalledTimes(2);
    expect(consoleErrorSpy?.mock.calls[1][0]).toContain('its "labels" are not a list of strings');
  });

  it('reports nothing for a render React never commits', () => {
    silence();

    // A diagnostic belongs to a render the reader is shown: a render that throws before it commits
    // is thrown away, and logging from it would report a payload nobody saw -- and spend the guard
    // that remembers it, so the genuine report of that payload would never come.
    function Explode():never {
      throw new Error('render failed');
    }

    expect(() => render(createElement(
      'div',
      null,
      createElement(VelocityChart, { chartData: NOT_JSON }),
      createElement(Explode),
    ))).toThrow('render failed');

    // React reports a thrown error through the console itself, so the diagnostic is looked for by
    // its own words rather than by the console having been spoken to at all.
    const reported = consoleErrorSpy?.mock.calls
      .map((call) => String(call[0]))
      .filter((message) => message.includes('The velocity chart cannot be drawn'));

    expect(reported).toEqual([]);
  });
});

// The payload's own words are drawn, never parsed: a sprint named after an image tag is a sprint with
// that name, and nothing in it runs, whatever a work package subject or a meeting title holds.
describe('a payload whose text looks like markup', () => {
  it('renders that text as text in the summary, the table and the chart', () => {
    const hostile = JSON.stringify({
      ...VELOCITY_DATA,
      labels: [HOSTILE_TEXT],
      datasets: [{ label: HOSTILE_TEXT, data: [7] }],
      average: 7,
      yAxisTitle: HOSTILE_TEXT,
      summary: HOSTILE_TEXT,
      sprintColumnTitle: HOSTILE_TEXT,
    });

    const { container } = render(createElement(VelocityChart, { chartData: hostile }));

    expect(hostileFlag()).toBeUndefined();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(referenced(canvasOf(container), 'aria-labelledby')).toHaveTextContent(HOSTILE_TEXT);
    expect(rowsOf(referenced(canvasOf(container), 'aria-describedby'))).toEqual([
      [HOSTILE_TEXT, HOSTILE_TEXT],
      [HOSTILE_TEXT, '7'],
    ]);
  });
});

describe('the chart instance it draws with', () => {
  it('is destroyed and left unfindable when the view unmounts', () => {
    const spy = vi.spyOn(Chart.prototype, 'destroy');
    destroySpy = spy;

    const { container, unmount } = render(createElement(VelocityChart, { chartData: ready() }));
    const canvas = canvasOf(container);

    expect(Chart.getChart(canvas)).toBeDefined();
    expect(spy).not.toHaveBeenCalled();

    unmount();

    expect(spy).toHaveBeenCalledTimes(1);
    // Nothing is left on the canvas for a later mount, or a later page, to find.
    expect(Chart.getChart(canvas)).toBeUndefined();
  });
});
