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

// The created-resolved chart of a sprint report as React draws it behind the Rails view: the payload
// Rails rendered into the element's attribute, the two series and the band between them, the axes,
// the legend, the blankslate a payload holding nothing earns, the single diagnostic a payload the
// chart cannot draw earns, the reading offered to a reader who cannot see the canvas, and the
// chart.js instance released with the view.
//
// The fixtures are the ones the Angular chart's spec holds, so these examples pin the behaviour that
// chart had rather than describing new behaviour.

import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createElement } from 'react';
import { Chart } from 'chart.js';
import type { ChartDataset, LegendItem } from 'chart.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { CreatedResolvedChart } from './CreatedResolvedChart';
import { PageContextProvider } from '../context/pageContext';
import type { PageContext } from '../context/pageContext';
import type { SeriesPoint } from './series';

const LOCALE = 'en';

// The zone the page was rendered for. A chart that guessed the browser's zone instead would place
// its days, and describe them, somewhere else.
const ZONE = 'UTC';

// The stub's answers, which are fixture templates rather than the repository's own wording: a case
// asserts which key was read and how its values were filled into it, never a sentence of a locale
// file. The two utterance templates are the generic pair this chart composes its description from,
// the created-resolved payload holding no wording of its own for it.
const Y_AXIS_TITLE = 'the y-axis reading';
const NON_WORKING_LABEL = 'the non-working label';
const NO_DATA_TITLE = 'the no-data title';
const DAY_TEMPLATE = 'the day {{day}}, holding {{values}}';
const VALUE_TEMPLATE = 'the reading {{value}} of {{label}}';

// The two utterance keys the description is composed of: the value a series closed a day at, and the
// day that groups the values. A case asserts the keys and the options they were filled with rather
// than the sentence a locale file makes of them, so that the copy is free to change and a divergence
// from it cannot pass.
const VALUE_KEY = 'js.burndown_chart.chart_value';
const DAY_KEY = 'js.burndown_chart.chart_day';

const TEMPLATES:Record<string, string> = {
  'js.created_resolved_chart.work_packages': Y_AXIS_TITLE,
  'js.sprint_charts.non_working_day': NON_WORKING_LABEL,
  'js.label_no_data': NO_DATA_TITLE,
  [DAY_KEY]: DAY_TEMPLATE,
  [VALUE_KEY]: VALUE_TEMPLATE,
};

/** Fills a stub template's `{{placeholder}}`s the way the application's translator fills them. */
function interpolate(template:string, options:Record<string, string|number>):string {
  return template.replace(/\{\{(\w+)\}\}/g, (_match, name:string) => String(options[name] ?? ''));
}

const tMock = vi.fn((key:string, options:Record<string, string|number> = {}) => {
  const template = TEMPLATES[key];

  return template === undefined ? key : interpolate(template, options);
});

/** One call the description made: the key it asked for, the options it filled in, the words it got. */
interface Utterance {
  key:string;
  options:Record<string, string|number>;
  said:string;
}

/**
 * The calls the description composed its utterance from, in the order it made them. The other keys
 * the chart reads as it mounts say nothing about the description, and are left out.
 */
function utteranceCalls():Utterance[] {
  return tMock.mock.calls
    .map(([key, options], index) => ({
      key,
      options: options ?? {},
      said: String(tMock.mock.results[index]?.value),
    }))
    .filter(({ key }) => key === VALUE_KEY || key === DAY_KEY);
}

// The theme's properties, which every colour the chart paints is read from. A chart drawn without
// them falls back to the module's own colours, which is what a case then finds instead of the
// theme's -- and every one of these has a fallback of a different value.
const CSS_VARIABLES:Record<string, string> = {
  '--display-red-scale-4': '#e5484d',
  '--display-red-scale-2': '#fda5a7',
  '--display-green-scale-4': '#30a46c',
  '--display-green-scale-2': '#b1efc8',
  '--bgColor-neutral-muted': '#818b981f',
  '--body-font-color': '#1f2328',
  '--borderColor-muted': '#d0d7de',
};

// The colours a case names rather than repeating: the two the band is painted with, and the line
// colour each series keeps apart from them.
const PALE_RED = CSS_VARIABLES['--display-red-scale-2'];
const PALE_GREEN = CSS_VARIABLES['--display-green-scale-2'];
const GREEN_BORDER = CSS_VARIABLES['--display-green-scale-4'];

// The window is the server's rather than the extent of the points, so it is stated.
const RANGE = { from: '2026-10-12T00:00:00.000Z', to: '2026-10-23T23:59:59.999Z' };

const WEEKEND = [{ from: '2026-10-17', to: '2026-10-18' }];

// Both series are counted at the same instants, which is why a payload holds them together.
const MORNING = '2026-10-12T09:00:00.000Z';
const NEXT_MORNING = '2026-10-13T09:00:00.000Z';

const CREATED_LABEL = 'Created';
const RESOLVED_LABEL = 'Resolved';

const point = (y:number, x:string = MORNING) => ({ x, y });
const created = (data = [point(2)]) => ({ id: 'created', label: CREATED_LABEL, data });
const resolved = (data = [point(1)]) => ({ id: 'resolved', label: RESOLVED_LABEL, data });

const bothSeries = () => [created(), resolved()];

// Two days rather than one, so the order the description reads the days and the series in shows.
const twoDays = () => [
  created([point(2), point(3, NEXT_MORNING)]),
  resolved([point(1), point(4, NEXT_MORNING)]),
];

// A payload this chart cannot draw, for a reason of its own: it is not JSON at all.
const NOT_JSON = '{"step":"day",';

// A page rendered without a project, for a user whose zone Rails wrote into the head.
const PAGE_CONTEXT:PageContext = {
  currentUser: {
    id: 'u1',
    name: 'Test',
    loggedIn: true,
    timeZone: ZONE,
  },
  locale: {
    locale: LOCALE,
    firstDayOfWeek: 1,
    firstWeekOfYear: 1,
  },
  globalMode: true,
};

// The payload arrives as the attribute holds it, so every fixture goes through the serializer Rails
// used rather than being handed to the component as an object.
function payload(
  series:unknown[],
  nonWorkingIntervals:unknown[] = [],
  step:'day'|'hour' = 'hour',
):string {
  return JSON.stringify({
    step, range: RANGE, series, nonWorkingIntervals,
  });
}

/** Mounts the chart on the page context a planning view supplies, and the inputs the view hands it. */
function renderChart(
  chartData:string,
  context:PageContext = PAGE_CONTEXT,
  formats:{ dateFormat?:string; timeFormat?:string } = {},
) {
  return render(createElement(
    PageContextProvider,
    { value: context },
    createElement(CreatedResolvedChart, { chartData, ...formats }),
  ));
}

/** Mounts the chart on a payload built from the given series, the way the Angular spec did. */
function renderWith(
  series:unknown[],
  nonWorkingIntervals:unknown[] = [],
  step:'day'|'hour' = 'hour',
) {
  return renderChart(payload(series, nonWorkingIntervals, step));
}

function canvasOf(container:HTMLElement):HTMLCanvasElement {
  const canvas = container.querySelector<HTMLCanvasElement>('canvas');

  if (canvas === null) {
    throw new Error('the chart drew no canvas');
  }

  return canvas;
}

/** The chart.js instance the component drew, found by the canvas it drew on. */
function chartOf(container:HTMLElement):Chart {
  const chart = Chart.getChart(canvasOf(container));

  if (chart === undefined) {
    throw new Error('the canvas carries no chart');
  }

  return chart;
}

/**
 * The datasets the chart draws, in the order the payload listed its series. chart.js types a dataset
 * for every chart type at once, so the line shape this chart draws them with is named here.
 */
function datasetsOf(container:HTMLElement):ChartDataset<'line', SeriesPoint[]>[] {
  return chartOf(container).data.datasets as unknown as ChartDataset<'line', SeriesPoint[]>[];
}

/** The index the dataset drawing the resolved series sits at, which is where the band has to reach. */
function resolvedIndex(container:HTMLElement):number {
  const index = datasetsOf(container).findIndex((dataset) => dataset.label === RESOLVED_LABEL);

  if (index === -1) {
    throw new Error('the chart drew no resolved series');
  }

  return index;
}

/** One of the chart's axes, as the plain option object chart.js resolved it to. */
function scaleOptionsOf(chart:Chart, axis:'x'|'y'):Record<string, unknown> {
  return (chart.options.scales as unknown as Record<string, Record<string, unknown>>)[axis];
}

/** The chart's legend label builder, which chart.js keeps as an option rather than as a method. */
function legendLabelsOf(chart:Chart):LegendItem[] {
  const plugins = chart.options.plugins as unknown as {
    legend?:{ labels?:{ generateLabels?:(chart:Chart) => LegendItem[] } };
  };
  const generateLabels = plugins.legend?.labels?.generateLabels;

  if (generateLabels === undefined) {
    throw new Error('the chart carries no legend label builder');
  }

  return generateLabels(chart);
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

/** The group of controls standing beside the canvas, which carries the chart's own name. */
function controlsOf(container:HTMLElement):HTMLElement {
  const group = container.querySelector<HTMLElement>('[role="group"]');

  if (group === null) {
    throw new Error('the chart offered no controls');
  }

  return group;
}

/** The buttons of that group, which is where a reader without a pointer reaches the legend. */
function buttonsOf(group:HTMLElement):HTMLButtonElement[] {
  return Array.from(group.querySelectorAll<HTMLButtonElement>('button'));
}

/** The points the tooltip reports, by the series they belong to and their place in it. */
function activePointsOf(chart:Chart):{ datasetIndex:number, index:number }[] {
  return (chart.tooltip?.getActiveElements() ?? []).map(({ datasetIndex, index }) => ({ datasetIndex, index }));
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

/** chart.js calls a tick's formatter with the scale as its receiver; this chart's reads no `this`. */
type TickFormatter = (value:number) => string;

let consoleErrorSpy:MockInstance<typeof console.error> | undefined;

/** Catches the one diagnostic a chart may report, so that a case can count it. */
function silence() {
  consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
    // Intentionally empty: the diagnostic itself is what these cases assert.
  });
}

beforeEach(() => {
  tMock.mockClear();
  vi.stubGlobal('I18n', { t: tMock, locale: LOCALE });
  Object.entries(CSS_VARIABLES).forEach(([name, value]) => document.body.style.setProperty(name, value));
});

afterEach(() => {
  cleanup();
  // One browser page is shared across spec files, so nothing a case touched survives it.
  Object.keys(CSS_VARIABLES).forEach((name) => document.body.style.removeProperty(name));
  consoleErrorSpy?.mockRestore();
  consoleErrorSpy = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a payload the chart can draw', () => {
  it('renders a canvas once a series carries points', () => {
    const { container } = renderWith(bothSeries());

    expect(canvasOf(container)).toBeInTheDocument();
    // The canvas is the chart's own: chart.js keeps one instance per canvas, and a canvas without
    // one has no lines, no axes and no legend.
    expect(Chart.getChart(canvasOf(container))).toBeDefined();
  });

  // The size the canvas is given before anything is drawn on it is the box `op-sprint-chart--canvas`
  // has already sized, which is what the browser paints the first frame in: chart.js writes the pixels
  // it measures over it, and gives it back when it releases the canvas. Read off the inline style
  // rather than the computed one, which is the box either way.
  it('fills the box the widget sized before the chart measures the canvas', () => {
    const { container } = renderWith(bothSeries());
    const canvas = canvasOf(container);

    Chart.getChart(canvas)?.destroy();

    expect(canvas.style.width).toBe('100%');
    expect(canvas.style.height).toBe('100%');
    expect(canvas.style.display).toBe('block');
  });

  // The payload drops a series that has no points, so styling by dataset position would colour the
  // wrong line as soon as one of them is absent.
  it('styles a series by its id rather than its position', () => {
    const { container } = renderWith([resolved()]);
    const [onlyResolved] = datasetsOf(container);

    expect(onlyResolved.label).toBe(RESOLVED_LABEL);
    expect(onlyResolved.order).toBe(0);
    expect(onlyResolved.borderColor).toBe(GREEN_BORDER);
    expect(onlyResolved.backgroundColor).toBe(PALE_GREEN);
  });

  // A count holds until something changes it, so both series step rather than slope between ticks.
  it('holds each series flat until its next tick', () => {
    const { container } = renderWith(bothSeries());

    expect(datasetsOf(container).map((dataset) => dataset.stepped)).toEqual(['after', 'after']);
  });

  // Created paints the band and is therefore drawn first, leaving both lines above it.
  it('draws the banded series underneath the other', () => {
    const { container } = renderWith(bothSeries());

    expect(datasetsOf(container).map((dataset) => dataset.order)).toEqual([1, 0]);
  });

  it('fills the band between the two series, red where created leads and green where resolved does', () => {
    const { container } = renderWith(bothSeries());
    const [createdDataset, resolvedDataset] = datasetsOf(container);

    expect(createdDataset.fill).toEqual({
      target: resolvedIndex(container),
      above: PALE_RED,
      below: PALE_GREEN,
    });
    expect(resolvedDataset.fill).toBe(false);
  });

  it('bands to the resolved dataset even once the non-working stand-in has joined them', () => {
    const { container } = renderWith(bothSeries(), WEEKEND);

    expect(datasetsOf(container)[0].fill).toEqual({
      target: resolvedIndex(container),
      above: PALE_RED,
      below: PALE_GREEN,
    });
  });

  // The band names a series rather than a place among the datasets, so a payload listing the two of
  // them the other way round still bands created to resolved, which sits at the first place then.
  it('bands to the resolved series wherever the payload lists it', () => {
    const { container } = renderWith([resolved(), created()]);
    const [resolvedDataset, createdDataset] = datasetsOf(container);

    expect(resolvedIndex(container)).toBe(0);
    expect(resolvedDataset.fill).toBe(false);
    expect(createdDataset.fill).toEqual({
      target: resolvedIndex(container),
      above: PALE_RED,
      below: PALE_GREEN,
    });
  });

  it('bands nothing when the series it would span is absent', () => {
    const { container } = renderWith([created()]);

    expect(datasetsOf(container)[0].fill).toBe(false);
  });

  // Chart.js reads a missing fill off the background color, which would fill resolved down to the
  // axis rather than leaving the band to created.
  it('keeps a lone series from filling to the origin', () => {
    const { container } = renderWith([resolved()]);

    expect(datasetsOf(container)[0].fill).toBe(false);
  });

  it('keeps each legend swatch in its own colour rather than the band\'s', () => {
    const { container } = renderWith(bothSeries());

    expect(legendLabelsOf(chartOf(container)).map((label) => label.fillStyle)).toEqual([PALE_RED, PALE_GREEN]);
  });

  // A work package is atomic, so the axis must offer no partial unit. A payload holding a single point
  // at 1 is the range chart.js would fit fractional steps into, and every tick it draws is still whole.
  it('labels the axis in whole work packages', () => {
    const { container } = renderWith([created([point(1)])]);
    const labels = chartOf(container).scales.y.ticks.map((tick) => tick.value);

    expect(labels.length).toBeGreaterThan(1);
    expect(labels.filter((label) => !Number.isInteger(label))).toEqual([]);
  });

  it('adds a point-less series so the non-working days get a legend entry that toggles them', () => {
    const { container } = renderWith(bothSeries(), WEEKEND);
    const standIn = datasetsOf(container)[2];

    expect(standIn.data).toEqual([]);
    expect(standIn.label).toBe(NON_WORKING_LABEL);
    // The one string this chart reads: the legend entry standing in for the painted days.
    expect(tMock).toHaveBeenCalledWith('js.sprint_charts.non_working_day', {});
  });

  it('leaves the non-working stand-in out when there are no bands to paint', () => {
    const { container } = renderWith(bothSeries());

    expect(datasetsOf(container)).toHaveLength(2);
  });

  // Both series are counted at the same ticks, so index matching is correct here and 'series-at-x'
  // would be borrowing the burndown's mechanism without its reason.
  it('matches the two series by index', () => {
    const { container } = renderWith(bothSeries());

    expect(chartOf(container).options.interaction?.mode).toBe('index');
  });

  // The counted series stop at the current moment while the burndown's guideline beside them runs to
  // the planned finish, so deriving the axis from the points made the two charts span different
  // intervals.
  it('spans the charted window rather than the extent of its own points', () => {
    const { container } = renderWith(bothSeries());
    const xScale = scaleOptionsOf(chartOf(container), 'x');

    expect(xScale.min).toBe(Date.parse(RANGE.from));
    expect(xScale.max).toBe(Date.parse(RANGE.to));
  });

  it('places the axis in the OpenProject zone, not the browser one', () => {
    const kolkata:PageContext = {
      ...PAGE_CONTEXT,
      currentUser: { ...PAGE_CONTEXT.currentUser, timeZone: 'Asia/Kolkata' },
    };
    const { container } = renderChart(payload(bothSeries()), kolkata);
    const { callback } = scaleOptionsOf(chartOf(container), 'x').ticks as { callback:TickFormatter };

    // 18:30Z is the following midnight in Kolkata, and still the same day for a chart keyed to the
    // browser's own zone.
    expect(callback(Date.parse('2026-10-16T18:30:00.000Z'))).toBe('10/17/2026');
  });

  // The instance's own formats, which the Angular chart read through the timezone service: an
  // instance configured for DD.MM.YYYY read its axis in that spelling, and one configuring nothing
  // got the locale's 'L' from the same service, which is the text a chart without the input keeps.
  it('names the axis in the date format the instance configures, and in the locale\'s own when it configures none', () => {
    const configured = renderChart(payload(bothSeries()), PAGE_CONTEXT, { dateFormat: 'DD.MM.YYYY' });
    const { callback: configuredTick } = scaleOptionsOf(chartOf(configured.container), 'x').ticks as {
      callback:TickFormatter;
    };

    expect(configuredTick(Date.parse('2026-10-17T00:00:00.000Z'))).toBe('17.10.2026');

    const locale = renderChart(payload(bothSeries()));
    const { callback: localeTick } = scaleOptionsOf(chartOf(locale.container), 'x').ticks as {
      callback:TickFormatter;
    };

    expect(localeTick(Date.parse('2026-10-17T00:00:00.000Z'))).toBe('10/17/2026');
  });
});

// The picture is never the only reading of it: the canvas is named for the series it counts, and
// described from inside itself, so that the description travels with the canvas wherever it goes.
describe('the reading it offers a reader who cannot see the canvas', () => {
  it('names the canvas for the two series it counts rather than for the axis they are counted in', () => {
    const { container } = renderWith(bothSeries());
    const canvas = canvasOf(container);

    expect(canvas).toHaveAttribute('role', 'img');
    // The payload's own labels, which Rails translated, joined into the name of the picture.
    expect(canvas).toHaveAttribute('aria-label', `${CREATED_LABEL} / ${RESOLVED_LABEL}`);
    // That name is the series', not the unit: the axis title says what is counted, and stays on the
    // axis, where a reader looking for the reading of the values finds it.
    expect(canvas).not.toHaveAttribute('aria-label', Y_AXIS_TITLE);
    expect(scaleOptionsOf(chartOf(container), 'y').title).toEqual(expect.objectContaining({ text: Y_AXIS_TITLE }));
  });

  it('names the canvas after the series a payload carries, leaving the non-working days out of its name', () => {
    const { container } = renderWith([resolved()], WEEKEND);

    // One series, so one label: the stand-in the non-working days join the legend with is not a
    // series the chart counts, and naming the canvas after it would tell a reader it does.
    expect(canvasOf(container)).toHaveAttribute('aria-label', RESOLVED_LABEL);
  });

  it('describes the canvas from inside it, a day at a time and series by series', () => {
    const { container } = renderWith(twoDays());
    const canvas = canvasOf(container);
    const description = referenced(canvas, 'aria-describedby');

    // The fallback content of a canvas is a child of it, which is where a reader finds the
    // description and where it stays out of the way of a browser that can draw.
    expect(canvas).toContainElement(description);
    expect(description.tagName).toBe('SPAN');

    // What the utterance is composed of rather than how a locale file spells it: the keys asked for
    // and the options each was filled with, in the order they were asked. A day's `values` is the
    // words its own `chart_value` calls produced, joined -- read off the stub's answers rather than
    // spelled out here, so that a harmless change to the shipped copy fails nothing and a divergence
    // from it still cannot pass.
    const utterance = utteranceCalls();

    expect(utterance.map(({ key, options }) => [key, options])).toEqual([
      [VALUE_KEY, { label: CREATED_LABEL, value: '2' }],
      [VALUE_KEY, { label: RESOLVED_LABEL, value: '1' }],
      [DAY_KEY, { day: 1, values: `${utterance[0].said}, ${utterance[1].said}` }],
      [VALUE_KEY, { label: CREATED_LABEL, value: '3' }],
      [VALUE_KEY, { label: RESOLVED_LABEL, value: '4' }],
      [DAY_KEY, { day: 2, values: `${utterance[3].said}, ${utterance[4].said}` }],
    ]);

    // The name the canvas carries is spoken first, so what names the picture and what describes it
    // agree on which chart this is.
    expect(canvas).toHaveAttribute('aria-label', `${CREATED_LABEL} / ${RESOLVED_LABEL}`);
    expect(description.textContent?.startsWith(`${CREATED_LABEL} / ${RESOLVED_LABEL}. `)).toBe(true);
  });
});

// The legend of a canvas is a picture, and its tooltip is a picture of a pointer: neither has a
// keyboard path of its own. The buttons standing beside the canvas and the keys spread onto it are
// that path, and neither changes the drawing they act on.
describe('the controls standing beside the canvas', () => {
  it('offers one button per legend entry, in the legend order, reporting whether its series is drawn', () => {
    const { container } = renderWith(bothSeries(), WEEKEND);
    const group = controlsOf(container);

    // The chart's own name names the group too, which is what tells a reader which chart these
    // controls belong to.
    expect(group).toHaveAttribute('aria-label', `${CREATED_LABEL} / ${RESOLVED_LABEL}`);
    expect(buttonsOf(group).map((button) => button.textContent))
      .toEqual([CREATED_LABEL, RESOLVED_LABEL, NON_WORKING_LABEL]);
    expect(buttonsOf(group).map((button) => button.getAttribute('aria-pressed'))).toEqual(['true', 'true', 'true']);
  });

  it('takes a click on the legend the chart draws through the same state as its control', () => {
    const { container } = renderWith(bothSeries());
    const chart = chartOf(container);
    const legend = chart.legend;
    const [createdButton] = buttonsOf(controlsOf(container));
    const entry = legend?.legendItems?.find((item) => item.text === CREATED_LABEL);

    // The swatch the chart draws and the control beside it are two surfaces of one fact: the swatch
    // reports its click to the state the control reads, so neither can hide a series the other still
    // reports as drawn.
    expect(entry).toBeDefined();

    act(() => {
      legend?.options.onClick.call(legend, {} as never, entry as never, legend);
    });

    expect(createdButton).toHaveAttribute('aria-pressed', 'false');
    expect(chart.isDatasetVisible(0)).toBe(false);
    expect(chart.isDatasetVisible(1)).toBe(true);
  });

  it('hides the series a button stands for, and reports it, until the button is pressed again', () => {
    const { container } = renderWith(bothSeries());
    const chart = chartOf(container);
    const [createdButton] = buttonsOf(controlsOf(container));

    expect(chart.isDatasetVisible(0)).toBe(true);

    fireEvent.click(createdButton);

    // The series is marked rather than taken out of the chart, so the legend the drawing offers still
    // lists it while the drawing no longer shows it.
    expect(chart.isDatasetVisible(0)).toBe(false);
    expect(createdButton).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(createdButton);

    expect(chart.isDatasetVisible(0)).toBe(true);
    expect(createdButton).toHaveAttribute('aria-pressed', 'true');
  });

  it('leaves the canvas reachable from the keyboard, one arrow key reporting the point it walks to', () => {
    const { container } = renderWith(bothSeries());
    const canvas = canvasOf(container);
    const chart = chartOf(container);

    // The keys are an addition to the drawing rather than a change of it: the canvas stays the image
    // it was, named and described as before.
    expect(canvas.tabIndex).toBe(0);
    expect(canvas).toHaveAttribute('role', 'img');
    expect(canvas).toHaveAttribute('aria-label', `${CREATED_LABEL} / ${RESOLVED_LABEL}`);
    expect(referenced(canvas, 'aria-describedby')).toBeInTheDocument();
    // Nothing is reported until a key is pressed: the walk starts where the key points.
    expect(activePointsOf(chart)).toEqual([]);

    expect(press(canvas, 'ArrowRight')).toBe(true);

    // Both series are counted at the same instants, so one step reports the first point of each.
    expect(activePointsOf(chart)).toEqual([{ datasetIndex: 0, index: 0 }, { datasetIndex: 1, index: 0 }]);
  });
});

describe('a payload holding nothing to draw', () => {
  it.each<[string, string]>([
    ['no series at all', payload([])],
    ['no point in any of them', payload([created([]), resolved([])])],
  ])('shows the blankslate in place of the canvas when the payload holds %s', (_name, chartData) => {
    silence();

    const { container } = renderChart(chartData);

    expect(container.querySelector('.blankslate-container')).not.toBeNull();
    expect(container.querySelector('.blankslate')).not.toBeNull();
    expect(container.querySelector('canvas')).toBeNull();
    // A sprint without activity is not a defect, so nothing is reported for it.
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });
});

describe('a payload the chart cannot draw', () => {
  it('shows the blankslate in place of the canvas and reports the payload once', () => {
    silence();

    const { container } = renderChart(NOT_JSON);

    expect(container.querySelector('.blankslate-container')).not.toBeNull();
    expect(container.querySelector('canvas')).toBeNull();
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
    expect(consoleErrorSpy?.mock.calls[0][0]).toContain('The chart data cannot be drawn');
  });
});

describe('the chart instance it draws with', () => {
  it('is destroyed and left unfindable when the view unmounts', () => {
    const destroySpy = vi.spyOn(Chart.prototype, 'destroy');
    const view = renderWith(bothSeries());
    const canvas = canvasOf(view.container);

    expect(Chart.getChart(canvas)).toBeDefined();
    expect(destroySpy).not.toHaveBeenCalled();

    view.unmount();

    // The chart component's own teardown is the one release: what this holds is that the instance was
    // released exactly once -- not merely detached along with the canvas -- by the component that
    // renders the canvas, no other owner reaching it a second time.
    expect(destroySpy).toHaveBeenCalledTimes(1);
    // Nothing is left on the canvas for a later mount, or a later page, to find.
    expect(Chart.getChart(canvas)).toBeUndefined();
    expect(view.container.querySelector('canvas')).toBeNull();
  });
});
