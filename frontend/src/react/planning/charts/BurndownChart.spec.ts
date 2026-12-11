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

// The burndown the sprint report draws, held against the payload Rails renders into the element's
// `chart-data` attribute: the days its summary speaks, the whole story points its axis counts in, the
// area only the remaining series fills, the zone the axis and the summary are both keyed to, the
// blankslate a payload with nothing in it earns, the diagnostic a payload this chart cannot read earns
// once, and the chart.js instance released when the view goes away.
//
// The fixtures and the expectations are the Angular chart's own, carried over so that these examples
// pin the behaviour that chart had rather than describing a new one. What the port adds is what a
// component spec could not hold that chart to: that the canvas names itself and is described by an
// element of its own, that the description is a child of the canvas rather than a neighbour of it, that
// the chart is destroyed rather than merely detached, and that the legend and the tooltip -- a picture
// in the drawing itself -- are reachable and reportable from the keyboard through the controls beside
// the canvas.
//
// No case here asserts a sentence from a locale file. The translator is stubbed with a map of the keys
// and their placeholders only, so a composed description is proved by the order its parts arrive in
// and by the keys the component asked for.

import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { Chart } from 'chart.js';
import type { ChartDataset } from 'chart.js';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { PageContextProvider } from '../context/pageContext';
import type { PageContext } from '../context/pageContext';
import { BURNDOWN_SERIES_STYLE, BurndownChart } from './BurndownChart';
import type { SeriesPoint } from './series';

const LOCALE = 'en';
const UTC = 'UTC';
// A zone east of UTC, where two instants either side of a local midnight fall on different days.
const EAST_OF_UTC = 'Asia/Kolkata';

// The keys the component reads, named once so that an expectation says which key rather than
// repeating the string.
const CHART_LABEL_KEY = 'js.burndown_chart.chart_label';
const SUMMARY_KEY = 'js.burndown_chart.chart_summary';
const DAY_KEY = 'js.burndown_chart.chart_day';
const VALUE_KEY = 'js.burndown_chart.chart_value';
const Y_AXIS_TITLE_KEY = 'js.burndown_chart.story_points';
const NON_WORKING_DAY_KEY = 'js.sprint_charts.non_working_day';

// A vocabulary of this spec's own, placeholders and all, never the shipped copy: a chart's words come
// from the locale files, so what a case asserts is the key the component asked for and the arguments
// it carried. A change to a shipped string therefore cannot fail a correct chart, and a change to a
// string here cannot stand in for a divergence from production.
const translations:Record<string, string> = {
  [CHART_LABEL_KEY]: 'the name the chart gives itself',
  [SUMMARY_KEY]: 'the summary of {{days}}',
  [DAY_KEY]: 'day {{day}} holding {{values}}',
  [VALUE_KEY]: '{{label}} closing at {{value}}',
  [Y_AXIS_TITLE_KEY]: 'the reading of the drawn values',
  [NON_WORKING_DAY_KEY]: 'the days nothing was expected on',
};

// The theme's properties, which every colour the chart paints is read from. A chart drawn without
// them falls back to the component's own defaults instead of the document's.
const CSS_VARIABLES:Record<string, string> = {
  '--display-red-scale-6': '#c50d28',
  '--display-red-scale-2': '#fda5a7',
  '--fgColor-muted': '#59636e',
  '--bgColor-neutral-muted': '#818b981f',
  '--body-font-color': '#1f2328',
  '--borderColor-muted': '#d0d7de',
};

// The window is the server's rather than the series' extent, so it is stated rather than derived.
const RANGE = { from: '2026-10-12T00:00:00.000Z', to: '2026-10-23T23:59:59.999Z' };

// A payload this chart cannot read at all: the server's, and not repairable here.
const NOT_JSON = '{"step":"hour","range":';

function format(template:string, options:Record<string, unknown>):string {
  return Object.entries(options).reduce(
    (text, [name, value]) => text.replaceAll(`{{${name}}}`, String(value)),
    template,
  );
}

/** What the stubbed translator answers, so an expectation can name a key instead of a sentence. */
function translate(key:string, options:Record<string, unknown> = {}):string {
  const template = translations[key];

  return template === undefined ? key : format(template, options);
}

const tMock = vi.fn((key:string, options:Record<string, unknown> = {}) => translate(key, options));

/** The arguments each call of one key carried, in the order the component asked for them. */
function askedFor(key:string):Record<string, unknown>[] {
  return tMock.mock.calls
    .filter(([asked]) => asked === key)
    .map(([, options]) => options ?? {});
}

/** What the translator answered to each call of one key, in the order the component asked. */
function answersFor(key:string):string[] {
  return tMock.mock.results
    .filter((_result, index) => tMock.mock.calls[index][0] === key)
    .map((result) => String(result.value));
}

function chartData(series:unknown[], step:'day'|'hour' = 'hour'):string {
  return JSON.stringify({
    step, range: RANGE, series, nonWorkingIntervals: [],
  });
}

function point(x:string, y:number):{ x:string, y:number } {
  return { x, y };
}

function seriesWithAPointAt(iso:string):unknown[] {
  return [{ id: 'remaining', label: 'Story points', data: [{ x: iso, y: 8 }] }];
}

// A page rendered without a project, for a user whose zone Rails put in the head. The zone decides
// which day a point falls on, so every case states it rather than inheriting the machine's.
function pageContextFor(timeZone:string):PageContext {
  return {
    currentUser: {
      id: 'u1', name: 'Test', loggedIn: true, timeZone,
    },
    locale: { locale: LOCALE, firstDayOfWeek: 1, firstWeekOfYear: 1 },
    globalMode: true,
  };
}

/** The instance's own date and time formats, as the page that reads the configuration hands them on. */
interface Formats {
  dateFormat?:string;
  timeFormat?:string;
}

/** Mounts the chart under the page context a planning view supplies for the user's zone. */
function mountChart(payload:string, timeZone = UTC, formats:Formats = {}) {
  return render(createElement(
    PageContextProvider,
    { value: pageContextFor(timeZone) },
    createElement(BurndownChart, { chartData: payload, ...formats }),
  ));
}

function mountSeries(series:unknown[], step:'day'|'hour' = 'hour', timeZone = UTC, formats:Formats = {}) {
  return mountChart(chartData(series, step), timeZone, formats);
}

// Every canvas a case drew on, so that the teardown can release an instance a failing case left
// behind: one browser page is shared by every spec file, and a chart outliving its case would be
// found by the next one.
let drawnCanvases:HTMLCanvasElement[] = [];

function canvasOf(container:HTMLElement):HTMLCanvasElement {
  const canvas = container.querySelector<HTMLCanvasElement>('canvas');

  if (canvas === null) {
    throw new Error('the chart drew no canvas');
  }

  drawnCanvases.push(canvas);

  return canvas;
}

/** The group the controls beside the canvas form, named by the chart's own name. */
function groupOf(container:HTMLElement):HTMLElement {
  const group = container.querySelector<HTMLElement>('[role="group"]');

  if (group === null) {
    throw new Error('the chart rendered no controls');
  }

  return group;
}

/** The id the canvas points its `aria-describedby` at. */
function descriptionIdOf(canvas:HTMLCanvasElement):string {
  const id = canvas.getAttribute('aria-describedby');

  if (id === null) {
    throw new Error('the canvas names no description');
  }

  return id;
}

/**
 * The description the canvas names, resolved among the canvas's own children rather than among the
 * document's: the description is what the canvas falls back to, not a neighbour read out beside it.
 */
function descriptionOf(canvas:HTMLCanvasElement):HTMLElement {
  const element = canvas.querySelector<HTMLElement>(`#${descriptionIdOf(canvas)}`);

  if (element === null) {
    throw new Error('the description the canvas names is not a child of it');
  }

  return element;
}

function textOf(element:HTMLElement):string {
  return (element.textContent ?? '').trim();
}

/** The chart.js instance the component drew, found by the canvas it drew on. */
function chartOf(container:HTMLElement):Chart {
  const chart = Chart.getChart(canvasOf(container));

  if (chart === undefined) {
    throw new Error('the canvas carries no chart');
  }

  return chart;
}

/** The tooltip a chart reports the points its reader is on through. */
function tooltipOf(chart:Chart):NonNullable<Chart['tooltip']> {
  const { tooltip } = chart;

  if (tooltip === undefined) {
    throw new Error('the chart drew no tooltip');
  }

  return tooltip;
}

/**
 * Presses a key on the canvas the way a browser delivers it, and reports whether the chart took the
 * key rather than leaving it to the page.
 */
function press(canvas:HTMLCanvasElement, key:string):boolean {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });

  fireEvent(canvas, event);

  return event.defaultPrevented;
}

/** One of the chart's axes, as the option object chart.js resolved it to. */
function scaleOf(chart:Chart, axis:'x'|'y'):Record<string, unknown> {
  return (chart.options.scales as unknown as Record<string, Record<string, unknown>>)[axis];
}

/** The chart's plugin options, which chart.js types per plugin id rather than as a record. */
function pluginOptionsOf(chart:Chart):Record<string, Record<string, unknown>> {
  return chart.options.plugins as Record<string, Record<string, unknown>>;
}

type TickCallback = (value:number) => string;

type TooltipTitleCallback = (items:{ datasetIndex:number, parsed:{ x:number } }[]) => string;

/** The label the axis gives an instant, asked the way chart.js asks it. */
function axisLabelAt(chart:Chart, timestamp:number):string {
  const { callback } = scaleOf(chart, 'x').ticks as { callback:TickCallback };

  return callback(timestamp);
}

/** The words the axis was given for its instants, as the chart laid them out. */
function renderedYValues(chart:Chart):number[] {
  return chart.scales.y.ticks.map((tick) => tick.value);
}

/**
 * The header a tooltip gives an instant, which is where the chart names the period a point closed:
 * the first dataset is the remaining series, the one the chart prefers its header from.
 *
 * The axis names a tick by its date alone, so the reading that rounds a period's close to the
 * boundary it is drawn on -- the hour that opens at 09:59:59.999, the day that follows 23:59:59.999
 * -- is the tooltip's, and it is asked for here rather than of `scales.x.ticks.callback`.
 */
function tooltipTitleAt(chart:Chart, timestamp:number):string {
  const { callbacks } = pluginOptionsOf(chart).tooltip as { callbacks:{ title:TooltipTitleCallback } };

  return callbacks.title([{ datasetIndex: 0, parsed: { x: timestamp } }]);
}

let consoleErrorSpy:MockInstance<typeof console.error>|undefined;

function silence():void {
  consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
    // Intentionally empty: the diagnostic itself is what the cases that call this assert.
  });
}

beforeEach(() => {
  tMock.mockClear();
  vi.stubGlobal('I18n', { locale: LOCALE, t: tMock });
  Object.entries(CSS_VARIABLES).forEach(([name, value]) => document.body.style.setProperty(name, value));
});

afterEach(() => {
  cleanup();
  // A tree that unmounted released its own chart. The sweep is for the case that did not, which
  // would otherwise leave an instance drawing into a canvas the next spec file can still find.
  drawnCanvases.forEach((canvas) => Chart.getChart(canvas)?.destroy());
  drawnCanvases = [];
  Object.keys(CSS_VARIABLES).forEach((name) => document.body.style.removeProperty(name));
  consoleErrorSpy = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the canvas it draws on', () => {
  it('is named by the chart label and described by the spoken summary', () => {
    const { container } = mountSeries([
      {
        id: 'remaining',
        label: 'Story points',
        data: [
          point('2026-10-12T09:00:00.000Z', 8),
          point('2026-10-12T14:00:00.000Z', 7),
          point('2026-10-12T23:59:59.999Z', 5),
          point('2026-10-13T12:00:00.000Z', 3),
        ],
      },
      {
        id: 'guideline',
        label: 'Guideline',
        data: [
          point('2026-10-12T23:59:59.999Z', 6),
          point('2026-10-13T23:59:59.999Z', 4),
        ],
      },
    ]);

    const canvas = canvasOf(container);
    const description = descriptionOf(canvas);

    // The wrapper the widget's sass sizes, carried over with the classes the Angular template held.
    expect(container.querySelector('.op-sprint-chart--canvas')).toContainElement(canvas);
    expect(canvas).toHaveAttribute('role', 'img');
    expect(canvas).toHaveAttribute('aria-label', translate(CHART_LABEL_KEY));
    expect(canvas).toHaveAccessibleName(translate(CHART_LABEL_KEY));
    expect(tMock).toHaveBeenCalledWith(CHART_LABEL_KEY, {});

    // Remaining is sampled hourly and the guideline once a day, so a day holds several values of the
    // one and a single value of the other. Each is reported by what it closed the day at, and the
    // days carry those values in reading order.
    expect(askedFor(VALUE_KEY)).toEqual([
      { label: 'Story points', value: '5' },
      { label: 'Guideline', value: '6' },
      { label: 'Story points', value: '3' },
      { label: 'Guideline', value: '4' },
    ]);

    const valueReadings = answersFor(VALUE_KEY);

    expect(askedFor(DAY_KEY)).toEqual([
      { day: 1, values: valueReadings.slice(0, 2).join(', ') },
      { day: 2, values: valueReadings.slice(2).join(', ') },
    ]);
    expect(askedFor(SUMMARY_KEY)).toEqual([{ days: answersFor(DAY_KEY).join('; ') }]);

    expect(canvas).toHaveAccessibleDescription(textOf(description));

    // The description stands in for the canvas rather than beside it, so it is not also read out as
    // page text next to the chart.
    expect((container.textContent ?? '').split(textOf(description))).toHaveLength(2);
  });

  it('gives each chart on the page a description of its own', () => {
    const first = mountSeries(seriesWithAPointAt('2026-10-12T23:59:59.999Z'));
    const second = mountSeries(seriesWithAPointAt('2026-10-12T23:59:59.999Z'));
    const firstCanvas = canvasOf(first.container);
    const secondCanvas = canvasOf(second.container);

    // Two charts sharing an id would leave one canvas describing itself with the other chart's words.
    expect(descriptionIdOf(firstCanvas)).not.toBe(descriptionIdOf(secondCanvas));
    expect(descriptionOf(firstCanvas)).toHaveAttribute('id', descriptionIdOf(firstCanvas));
    expect(descriptionOf(secondCanvas)).toHaveAttribute('id', descriptionIdOf(secondCanvas));
  });

  // The size the canvas is given before anything is drawn on it is the box `op-sprint-chart--canvas`
  // has already sized, which is what the browser paints the first frame in: chart.js writes the pixels
  // it measures over it, and gives it back when it releases the canvas. Read off the inline style
  // rather than the computed one, which is the box either way.
  it('fills the box the widget sized before the chart measures the canvas', () => {
    const { container } = mountSeries(seriesWithAPointAt('2026-10-12T23:59:59.999Z'));
    const canvas = canvasOf(container);

    Chart.getChart(canvas)?.destroy();

    expect(canvas.style.width).toBe('100%');
    expect(canvas.style.height).toBe('100%');
    expect(canvas.style.display).toBe('block');
  });
});

describe('the summary it speaks', () => {
  it('omits a series from a day it has no value on', () => {
    mountSeries([
      { id: 'remaining', label: 'Story points', data: [point('2026-10-12T23:59:59.999Z', 8)] },
      {
        id: 'guideline',
        label: 'Guideline',
        data: [point('2026-10-12T23:59:59.999Z', 8), point('2026-10-13T23:59:59.999Z', 4)],
      },
    ]);

    // The second day is spoken from the guideline alone: the remaining series holds no value there,
    // and a day is never given a value its series does not have.
    expect(askedFor(VALUE_KEY)).toEqual([
      { label: 'Story points', value: '8' },
      { label: 'Guideline', value: '8' },
      { label: 'Guideline', value: '4' },
    ]);
    expect(askedFor(DAY_KEY).map((options) => options.day)).toEqual([1, 2]);
  });

  // The days are the viewer's rather than UTC's: east of UTC these two instants fall either side of a
  // local midnight, so they are two days closing at a value each, where UTC holds one day that closed
  // at the later of the two.
  it.each<[string, string[]]>([
    ['Europe/Berlin', ['8', '5']],
    [UTC, ['5']],
  ])('groups the days in the viewer\'s zone, %s', (timeZone, closingValues) => {
    mountSeries([
      {
        id: 'remaining',
        label: 'Story points',
        data: [
          point('2026-10-12T21:30:00.000Z', 8),
          point('2026-10-12T22:30:00.000Z', 5),
        ],
      },
    ], 'hour', timeZone);

    expect(askedFor(VALUE_KEY)).toEqual(closingValues.map((value) => ({ label: 'Story points', value })));
    expect(askedFor(DAY_KEY).map((options) => options.day))
      .toEqual(closingValues.map((_value, index) => index + 1));
  });

  it('asks for one value per series and one day per date, in reading order', () => {
    mountSeries([
      {
        id: 'remaining',
        label: 'Story points',
        data: [point('2026-10-12T23:59:59.999Z', 5), point('2026-10-13T23:59:59.999Z', 3)],
      },
      {
        id: 'guideline',
        label: 'Guideline',
        data: [point('2026-10-12T23:59:59.999Z', 6), point('2026-10-13T23:59:59.999Z', 4)],
      },
    ]);

    const asked = tMock.mock.calls
      .map(([key]) => key)
      .filter((key) => key === VALUE_KEY || key === DAY_KEY);

    // A day's values arrive together and are then named by their date, so nothing a listener hears is
    // a value orphaned from the day it belongs to.
    expect(asked).toEqual([VALUE_KEY, VALUE_KEY, DAY_KEY, VALUE_KEY, VALUE_KEY, DAY_KEY]);
  });
});

describe('the axes it draws', () => {
  // Story points are whole, so the axis is labelled in whole ones -- a sprint holding a single point
  // was otherwise drawn against fifths of one. The guideline divides those points across working days
  // and does carry fractions, but it is a line between the labels rather than one of them.
  it('labels the axis in whole story points', () => {
    const { container } = mountSeries([
      { id: 'remaining', label: 'Story points', data: [point('2026-10-12T09:00:00.000Z', 1)] },
      {
        id: 'guideline',
        label: 'Guideline',
        data: [point('2026-10-12T23:59:59.999Z', 0.6), point('2026-10-13T23:59:59.999Z', 0.2)],
      },
    ]);
    const chart = chartOf(container);
    const yAxis = scaleOf(chart, 'y');

    expect(yAxis.ticks).toEqual(expect.objectContaining({ precision: 0 }));
    expect(yAxis.title).toEqual(expect.objectContaining({ display: true, text: translate(Y_AXIS_TITLE_KEY) }));
    expect(tMock).toHaveBeenCalledWith(Y_AXIS_TITLE_KEY, {});

    // What chart.js put on the axis, rather than what it was asked for.
    const labels = renderedYValues(chart);

    expect(labels.length).toBeGreaterThan(1);
    expect(labels.filter((label) => !Number.isInteger(label))).toEqual([]);
  });
});

describe('the series it draws', () => {
  it('fills the remaining area down to the axis and nothing else', () => {
    const { container } = mountSeries([
      { id: 'remaining', label: 'Story points', data: [point('2026-10-12T09:00:00.000Z', 8)] },
      { id: 'guideline', label: 'Guideline', data: [point('2026-10-12T23:59:59.999Z', 6)] },
    ]);
    // Read back through the chart's own dataset type: chart.js types a chart's datasets by the union of
    // every chart type, and only the line datasets are drawn here.
    const datasets = chartOf(container).data.datasets as unknown as ChartDataset<'line', SeriesPoint[]>[];
    const [remaining, guideline] = datasets;

    expect(BURNDOWN_SERIES_STYLE.remaining.fill).toBe(true);
    expect([remaining.fill, guideline.fill]).toEqual([true, false]);

    // The colours are the theme's, read off the document as the dataset is built, so a chart follows a
    // theme switched since the last render.
    expect(remaining.borderColor).toBe(CSS_VARIABLES['--display-red-scale-6']);
    expect(remaining.backgroundColor).toBe(CSS_VARIABLES['--display-red-scale-2']);
    expect(guideline.borderColor).toBe(CSS_VARIABLES['--fgColor-muted']);
  });
});

// The drawing is a picture: its legend entries cannot be reached with a key, and neither can its
// tooltip. The controls beside it are the legend as buttons, and the canvas takes the keys that report
// the points a cursor would -- neither of which changes the role, the name or the resting look of the
// canvas itself.
describe('the controls beside the canvas', () => {
  // Two series named by the payload itself, so that a reader can leave one of them drawn: the labels a
  // control carries are the payload's and the chart's own, never a string of this spec's.
  const TWO_SERIES = [
    {
      id: 'remaining',
      label: 'Story points',
      data: [point('2026-10-12T09:00:00.000Z', 8), point('2026-10-12T10:00:00.000Z', 7)],
    },
    {
      id: 'guideline',
      label: 'Guideline',
      data: [point('2026-10-12T09:00:00.000Z', 6), point('2026-10-12T10:00:00.000Z', 5)],
    },
  ];

  it('holds one button per legend entry, in the legend order, naming the series it stands for', () => {
    const { container } = mountSeries(TWO_SERIES);
    const group = groupOf(container);
    const buttons = within(group).getAllByRole('button');

    // The chart's own name names the group, which is what tells a reader which chart these controls
    // belong to, and the legend's own order is the order the controls read in.
    expect(group.getAttribute('aria-label')).toBe(translate(CHART_LABEL_KEY));
    expect(buttons.map((button) => button.textContent)).toEqual(['Story points', 'Guideline']);
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual(['true', 'true']);

    // Beside the sizer rather than inside it: the wrapper is what the widget's sass gives a height to,
    // and a row of buttons in it would be drawn inside the plot area.
    expect(container.querySelector('.op-sprint-chart--canvas')).not.toContainElement(group);
  });

  it('hides the series whose control is pressed and leaves the others drawn', () => {
    const { container } = mountSeries(TWO_SERIES);
    const chart = chartOf(container);
    const button = within(groupOf(container)).getByRole('button', { name: 'Story points' });

    fireEvent.click(button);

    expect(chart.isDatasetVisible(0)).toBe(false);
    expect(chart.isDatasetVisible(1)).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('false');

    // Pressing it again puts the series back where it was: the control reports the state of the series
    // rather than the fact that it was pressed.
    fireEvent.click(button);

    expect(chart.isDatasetVisible(0)).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });

  it('takes a click on the legend the chart draws through the same state as its control', () => {
    const { container } = mountSeries(TWO_SERIES);
    const chart = chartOf(container);
    const legend = chart.legend;
    const button = within(groupOf(container)).getByRole('button', { name: 'Story points' });
    const entry = legend?.legendItems?.find((item) => item.text === 'Story points');

    // The swatch the chart draws and the control beside it are two surfaces of one fact: the swatch
    // reports its click to the state the control reads, so neither can hide a series the other still
    // reports as drawn.
    expect(entry).toBeDefined();

    act(() => {
      legend?.options.onClick.call(legend, {} as never, entry as never, legend);
    });

    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(chart.isDatasetVisible(0)).toBe(false);
    expect(chart.isDatasetVisible(1)).toBe(true);
  });

  it('gives the canvas a keyboard path that reports the point a cursor would', () => {
    const { container } = mountSeries(TWO_SERIES);
    const canvas = canvasOf(container);
    const chart = chartOf(container);

    // Focusable, so that the keys are reachable at all, and still the picture the page is told about.
    expect(canvas).toHaveAttribute('tabindex', '0');
    expect(canvas).toHaveAttribute('role', 'img');
    expect(canvas).toHaveAttribute('aria-label', translate(CHART_LABEL_KEY));
    expect(tooltipOf(chart).getActiveElements()).toEqual([]);

    expect(press(canvas, 'ArrowRight')).toBe(true);

    // The tooltip reports the first point of the series the walk counts its steps in, which is what a
    // cursor hovering that point would have reported.
    expect(tooltipOf(chart).getActiveElements()[0]).toEqual(expect.objectContaining({ datasetIndex: 0, index: 0 }));
  });
});

// The axis places points in the viewer's zone, so everything naming those points has to use it too.
// Where it did not, labels slid against the data for anyone whose browser zone differed -- a point
// drawn at one gridline but named for another.
describe('naming instants when the browser zone differs', () => {
  // 18:30Z is the following midnight in Kolkata, and the day before it in UTC.
  const dayEndInKolkata = Date.parse('2026-10-16T18:29:59.999Z');
  const midnightInKolkata = Date.parse('2026-10-16T18:30:00.000Z');

  it('labels the axis in the viewer\'s zone', () => {
    const { container } = mountSeries(seriesWithAPointAt('2026-10-16T18:30:00.000Z'), 'hour', EAST_OF_UTC);

    expect(axisLabelAt(chartOf(container), midnightInKolkata)).toBe('10/17/2026');
  });

  it('names an hourly point for the hour it closed, in the viewer\'s zone', () => {
    const { container } = mountSeries(seriesWithAPointAt('2026-10-16T18:29:59.999Z'), 'hour', EAST_OF_UTC);

    expect(tooltipTitleAt(chartOf(container), dayEndInKolkata)).toBe('10/17/2026 12:00 AM');
  });

  // Dated in that zone, which west of Kolkata is still the day before -- so this says nothing unless
  // the conversion happens.
  it('names a daily point by its date in the viewer\'s zone', () => {
    const justPastMidnightInKolkata = Date.parse('2026-10-16T19:00:00.000Z');
    const { container } = mountSeries(seriesWithAPointAt('2026-10-16T19:00:00.000Z'), 'day', EAST_OF_UTC);

    expect(tooltipTitleAt(chartOf(container), justPastMidnightInKolkata)).toBe('10/17/2026');
  });
});

// The formats are the instance's own, as `GET /api/v3/configuration` publishes them: what the Angular
// chart read through the timezone service, so a site configured for `DD.MM.YYYY` reads 16.10.2026
// where the locale default reads 10/16/2026. With none configured the locale's 'L' and 'LT' stay in
// force, which is the reading an instance that configures nothing answered before these inputs existed.
describe('naming instants in the instance\'s configured formats', () => {
  // An afternoon hour, which the locale's own 'LT' spells as 2:00 PM and a configured 'HH:mm' as 14:00.
  const afternoon = '2026-10-16T14:00:00.000Z';
  // A day boundary, which both the axis and a daily tooltip header name by its date alone.
  const dayBoundary = '2026-10-17T00:00:00.000Z';
  const CONFIGURED:Formats = { dateFormat: 'DD.MM.YYYY', timeFormat: 'HH:mm' };

  it.each<[string, Formats, 'day'|'hour', string, string, string]>([
    ['the configured date and time formats on an hourly point', CONFIGURED, 'hour', afternoon, '16.10.2026', '16.10.2026 14:00'],
    ['a configured date format alone on an hourly point', { dateFormat: 'DD.MM.YYYY' }, 'hour', afternoon, '16.10.2026', '16.10.2026 2:00 PM'],
    ['no configured format on an hourly point', {}, 'hour', afternoon, '10/16/2026', '10/16/2026 2:00 PM'],
    ['the configured date and time formats on a daily point', CONFIGURED, 'day', dayBoundary, '17.10.2026', '17.10.2026'],
    ['no configured format on a daily point', {}, 'day', dayBoundary, '10/17/2026', '10/17/2026'],
  ])('spells the axis tick and the tooltip header in %s', (_case, formats, step, instant, axisReading, tooltipReading) => {
    const { container } = mountSeries(seriesWithAPointAt(instant), step, UTC, formats);
    const chart = chartOf(container);

    expect(axisLabelAt(chart, Date.parse(instant))).toBe(axisReading);
    expect(tooltipTitleAt(chart, Date.parse(instant))).toBe(tooltipReading);
  });
});

// A tick sits at the close of the period it carries, which the axis draws on the next gridline -- a
// millisecond is less than a pixel. Naming it for the period it covered instead put every daily point
// one gridline away from its own tooltip.
describe('naming a tick for the boundary it is drawn on', () => {
  it('names a day end as the date that follows it', () => {
    const dayEnd = '2026-10-16T23:59:59.999Z';
    const { container } = mountSeries(seriesWithAPointAt(dayEnd), 'day');

    expect(tooltipTitleAt(chartOf(container), Date.parse(dayEnd))).toBe('10/17/2026');
  });

  it('names an hour end as the hour it opens', () => {
    const hourEnd = '2026-10-16T09:59:59.999Z';
    const { container } = mountSeries(seriesWithAPointAt(hourEnd), 'hour');

    expect(tooltipTitleAt(chartOf(container), Date.parse(hourEnd))).toBe('10/16/2026 10:00 AM');
  });

  // The interval's own bounds are exact instants rather than period closes, so the rounding must
  // leave them where they are rather than carrying them to the next day.
  it('leaves an instant that is genuinely mid-day on its own date', () => {
    const sprintStart = '2026-10-16T09:00:00.000Z';
    const { container } = mountSeries(seriesWithAPointAt(sprintStart), 'day');

    expect(tooltipTitleAt(chartOf(container), Date.parse(sprintStart))).toBe('10/16/2026');
  });
});

// A sprint that has not started, or one whose series were never sampled, is not a defect: the payload
// is well formed and simply holds nothing, which is the chart's no-results decision.
describe('a payload holding nothing to draw', () => {
  it('shows the blankslate in place of the canvas and reports nothing', () => {
    silence();

    const { container } = mountSeries([]);

    expect(container.querySelector('.blankslate-container')).not.toBeNull();
    expect(container.querySelector('.blankslate')).not.toBeNull();
    // No chart semantics at all: no canvas, and so no description of one.
    expect(container.querySelector('canvas')).toBeNull();
    expect(container.querySelector('[aria-describedby]')).toBeNull();
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });
});

// The payload is the server's, so a payload this chart cannot read is reported -- once, by the hook
// that could not read it -- and drawn as the blankslate rather than as an empty frame that would read
// as a sprint without a value.
describe('a payload the chart cannot read', () => {
  it('shows the blankslate in place of the canvas and reports the payload once', () => {
    silence();

    const { container } = mountChart(NOT_JSON);

    expect(container.querySelector('.blankslate-container')).not.toBeNull();
    expect(container.querySelector('canvas')).toBeNull();
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
  });
});

describe('the chart instance it draws with', () => {
  it('is destroyed and left unfindable when the view unmounts', () => {
    const destroy = vi.spyOn(Chart.prototype, 'destroy');
    const { container, unmount } = mountSeries(seriesWithAPointAt('2026-10-12T23:59:59.999Z'));
    const canvas = canvasOf(container);

    expect(Chart.getChart(canvas)).toBeDefined();
    expect(destroy).not.toHaveBeenCalled();

    unmount();

    expect(destroy).toHaveBeenCalledTimes(1);
    // Nothing is left on the canvas, nor of it, for a later mount or a later page to find.
    expect(Chart.getChart(canvas)).toBeUndefined();
    expect(container.querySelector('canvas')).toBeNull();
  });
});

