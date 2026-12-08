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
// told about rather than shown, the blankslate a payload with nothing in it earns, the diagnostic a
// payload this chart cannot draw earns once, and the chart.js instance released when the view goes
// away.
//
// The fixtures are the ones the Angular chart's spec holds, so these examples pin the behaviour that
// chart had rather than describing a new one.

import { render } from '@testing-library/react';
import { createElement } from 'react';
import { Chart } from 'chart.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { VelocityChart } from './VelocityChart';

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

const tMock = vi.fn((key:string) => `t:${key}`);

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
  Object.keys(CSS_VARIABLES).forEach((name) => document.body.style.removeProperty(name));
  consoleErrorSpy?.mockRestore();
  consoleErrorSpy = undefined;
  destroySpy?.mockRestore();
  destroySpy = undefined;
  vi.unstubAllGlobals();
});

describe('a payload the chart can draw', () => {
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

  it('marks the table\'s header cells up as column and row headers', () => {
    const { container } = render(createElement(VelocityChart, { chartData: ready() }));
    const table = referenced(canvasOf(container), 'aria-describedby');

    expect(Array.from(table.querySelectorAll('thead th')).map((cell) => cell.getAttribute('scope')))
      .toEqual(['col', 'col', 'col']);
    expect(Array.from(table.querySelectorAll('tbody th')).map((cell) => cell.getAttribute('scope')))
      .toEqual(['row', 'row']);
  });

  it('gives a second chart mounted beside the first its own pair of ids', () => {
    const first = render(createElement(VelocityChart, { chartData: ready() }));
    const second = render(createElement(VelocityChart, { chartData: ready() }));
    const firstCanvas = canvasOf(first.container);
    const secondCanvas = canvasOf(second.container);

    expect(firstCanvas.getAttribute('aria-labelledby')).not.toBe(secondCanvas.getAttribute('aria-labelledby'));
    expect(firstCanvas.getAttribute('aria-describedby')).not.toBe(secondCanvas.getAttribute('aria-describedby'));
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

describe('the chart instance it draws with', () => {
  it('is destroyed when the view unmounts', () => {
    const spy = vi.spyOn(Chart.prototype, 'destroy');
    destroySpy = spy;

    const { container, unmount } = render(createElement(VelocityChart, { chartData: ready() }));

    expect(canvasOf(container)).not.toBeNull();
    expect(spy).not.toHaveBeenCalled();

    unmount();

    expect(spy).toHaveBeenCalledTimes(1);
  });
});
