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
// element of its own, that the description is a child of the canvas rather than a neighbour of it, and
// that the chart is destroyed rather than merely detached.
//
// No case here asserts a sentence from a locale file. The translator is stubbed with a map of the keys
// and their placeholders only, so a composed description is proved by the order its parts arrive in
// and by the keys the component asked for.

import { cleanup, render } from '@testing-library/react';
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

// The keys and placeholders of the shipped strings, and nothing else of them: what a case asserts is
// the composition, so a translator that answered in a private vocabulary would serve just as well.
const translations:Record<string, string> = {
  [CHART_LABEL_KEY]: 'Burndown chart',
  [SUMMARY_KEY]: 'Burndown chart data: {{days}}.',
  [DAY_KEY]: 'Day {{day}}: {{values}}',
  [VALUE_KEY]: '{{label}}: {{value}}',
  [Y_AXIS_TITLE_KEY]: 'Story points',
  'js.sprint_charts.non_working_day': 'Non-working day',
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

/** Mounts the chart under the page context a planning view supplies for the user's zone. */
function mountChart(payload:string, timeZone = UTC) {
  return render(createElement(
    PageContextProvider,
    { value: pageContextFor(timeZone) },
    createElement(BurndownChart, { chartData: payload }),
  ));
}

function mountSeries(series:unknown[], step:'day'|'hour' = 'hour', timeZone = UTC) {
  return mountChart(chartData(series, step), timeZone);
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
    // one and a single value of the other. Each is reported by what it closed the day at.
    expect(description).toHaveTextContent(
      'Burndown chart data: Day 1: Story points: 5, Guideline: 6; Day 2: Story points: 3, Guideline: 4.',
    );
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
});

describe('the summary it speaks', () => {
  it('omits a series from a day it has no value on', () => {
    const { container } = mountSeries([
      { id: 'remaining', label: 'Story points', data: [point('2026-10-12T23:59:59.999Z', 8)] },
      {
        id: 'guideline',
        label: 'Guideline',
        data: [point('2026-10-12T23:59:59.999Z', 8), point('2026-10-13T23:59:59.999Z', 4)],
      },
    ]);

    expect(descriptionOf(canvasOf(container))).toHaveTextContent(
      'Burndown chart data: Day 1: Story points: 8, Guideline: 8; Day 2: Guideline: 4.',
    );
  });

  // The days are the viewer's rather than UTC's: east of UTC these two instants fall either side of a
  // local midnight, so they are two days and not one.
  it.each<[string, string]>([
    ['Europe/Berlin', 'Burndown chart data: Day 1: Story points: 8; Day 2: Story points: 5.'],
    [UTC, 'Burndown chart data: Day 1: Story points: 5.'],
  ])('groups the days in the viewer\'s zone, %s', (timeZone, expected) => {
    const { container } = mountSeries([
      {
        id: 'remaining',
        label: 'Story points',
        data: [
          point('2026-10-12T21:30:00.000Z', 8),
          point('2026-10-12T22:30:00.000Z', 5),
        ],
      },
    ], 'hour', timeZone);

    expect(descriptionOf(canvasOf(container))).toHaveTextContent(expected);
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

