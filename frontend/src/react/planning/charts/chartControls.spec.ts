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

// The keyboard path of the chart markup, held against a real chart.js instance: the legend toggles
// as buttons a reader can reach and press, and the keys that walk the drawn points and report the
// same ones a cursor would.
//
// The two halves are mounted at their own level, because neither draws a chart of its own: the
// controls stand beside a chart and are read on their own, while the tooltip keys are spread onto
// the component the sprint charts are drawn with, which is where a chart hands them on. A real
// chart.js instance matters for the second half -- the points, the datasets and the visibility the
// keys read are the library's own rather than a stand-in's -- so nothing here is stubbed.

import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { createElement, useRef } from 'react';
import type { ReactElement } from 'react';
import { Bar, Line } from 'react-chartjs-2';
import { Chart, registerables } from 'chart.js';
import type { ChartData, ChartOptions } from 'chart.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
// The time axis places its instants through a date adapter, and the sprint charts' axis is a time
// axis, so the fixture is drawn on the same one.
import 'chartjs-adapter-luxon';
import { ChartControls, useChartTooltipKeyboard } from './chartControls';
import type { ChartSeriesToggle } from './chartControls';
import type { SeriesPoint } from './series';

// The elements, the scales and the tooltip a chart is drawn with: the library registers only the
// controller of the type a chart component draws, which is why every chart in these views supplies
// the rest, and why the tooltip the keys report through has to be here.
Chart.register(...registerables);

const CHART_LABEL = 'Sprint burndown';

const HOUR = 60 * 60 * 1000;
const FIRST_INSTANT = Date.parse('2026-10-12T09:00:00.000Z');

/** The instant the sprint has reached after the given number of hours, as the payload writes it. */
function instant(hours:number):string {
  return new Date(FIRST_INSTANT + (hours * HOUR)).toISOString();
}

// The three instants an hourly series closes at. A guideline sampled once a day shares only the
// first and the last of them, which is what tells a walk that pairs points by their x from one that
// pairs them by their place in the series.
const HOURLY = [instant(0), instant(1), instant(2)];
const LATER = [instant(3), instant(4)];

const REMAINING = 'Remaining';
const GUIDELINE = 'Guideline';
const PROJECTION = 'Projection';

// The projection's place among the fixture's datasets: the series the shared mount switches off in
// the legend, so that the widest drawn series is the one the walk counts its steps in.
const PROJECTION_INDEX = 2;

/**
 * The burndown a sprint report draws: an hourly series, a guideline sampled twice over the same
 * span, and a projection. The projection holds the most points of the three, so a walk that counted
 * a series the drawing does not show would end past the point the drawn ones stop at.
 */
function lineData():ChartData<'line', SeriesPoint[]> {
  return {
    datasets: [
      {
        label: REMAINING,
        data: [{ x: HOURLY[0], y: 5 }, { x: HOURLY[1], y: 4 }, { x: HOURLY[2], y: 3 }],
      },
      {
        label: GUIDELINE,
        data: [{ x: HOURLY[0], y: 6 }, { x: HOURLY[2], y: 2 }],
      },
      {
        label: PROJECTION,
        data: [{ x: HOURLY[0], y: 5 }, { x: HOURLY[1], y: 4 }, { x: HOURLY[2], y: 3 }, { x: LATER[0], y: 2 }, { x: LATER[1], y: 1 }],
      },
    ],
  };
}

/**
 * The velocity of the last sprints as the server finished it: bars placed by their label rather
 * than by an x of their own, and a completed series shorter than the committed one.
 */
function barData():ChartData<'bar'> {
  return {
    labels: ['Sprint 1', 'Sprint 2', 'Sprint 3', 'Sprint 4'],
    datasets: [
      { label: 'Committed', data: [21, 13, 9, 4] },
      { label: 'Completed', data: [20, 9] },
    ],
  };
}

// A drawing the keys walk does not depend on how it is styled, but it does need its axes: the same
// time axis the sprint charts place their instants on. The animation is off so that a key press
// lands on the drawing it reports at once.
function lineOptions():ChartOptions<'line'> {
  return {
    responsive: false,
    animation: false,
    scales: {
      x: { type: 'time' },
      y: { beginAtZero: true },
    },
  };
}

function barOptions():ChartOptions<'bar'> {
  return {
    responsive: false,
    animation: false,
    scales: {
      x: {},
      y: { beginAtZero: true },
    },
  };
}

// The chart component the sprint charts are drawn with, holding its own ref and spreading the keys
// onto it exactly where a chart spreads them. The role and the name stay the chart's, which is the
// contract the hook leaves alone.
function LineProbe():ReactElement {
  const chartRef = useRef<Chart<'line'>|null>(null);
  const keyboard = useChartTooltipKeyboard(chartRef);

  return createElement(Line, {
    ref: chartRef,
    data: lineData(),
    options: lineOptions(),
    role: 'img',
    'aria-label': CHART_LABEL,
    ...keyboard,
  });
}

function BarProbe():ReactElement {
  const chartRef = useRef<Chart<'bar'>|null>(null);
  const keyboard = useChartTooltipKeyboard(chartRef);

  return createElement(Bar, {
    ref: chartRef,
    data: barData(),
    options: barOptions(),
    role: 'img',
    'aria-label': CHART_LABEL,
    ...keyboard,
  });
}

/**
 * The keys spread onto a canvas no chart was ever attached to, which is the state a chart is in
 * before it is drawn and after it is released.
 */
function UnattachedProbe():ReactElement {
  const chartRef = useRef<Chart|null>(null);
  const keyboard = useChartTooltipKeyboard(chartRef);

  return createElement('canvas', {
    role: 'img',
    'aria-label': CHART_LABEL,
    ...keyboard,
  });
}

// The one series of a chart with nothing in it: no point to walk to, whatever the legend says about
// it. The real charts show the blankslate for a payload like this, so the walk meets it only as the
// state it has to leave alone.
const EMPTY_SERIES_INDEX = 0;

function EmptyLineProbe():ReactElement {
  const chartRef = useRef<Chart<'line'>|null>(null);
  const keyboard = useChartTooltipKeyboard(chartRef);

  return createElement(Line, {
    ref: chartRef,
    data: { datasets: [{ label: REMAINING, data: [] }] },
    options: lineOptions(),
    role: 'img',
    'aria-label': CHART_LABEL,
    ...keyboard,
  });
}

const OUTSIDE_LABEL = 'Close the report';

interface ControlsProbeProps {
  label:string;
  toggles:ChartSeriesToggle[];
}

/**
 * The controls beside a chart, with something else on the page for the focus to go to: the group
 * rests once the focus that left it went outside, which is what tabbing on or clicking away does.
 */
function ControlsProbe({ label, toggles }:ControlsProbeProps):ReactElement {
  return createElement(
    'div',
    null,
    createElement(ChartControls, { label, toggles }),
    createElement('button', { type: 'button' }, OUTSIDE_LABEL),
  );
}

// The labels and states a legend offers, with a spy standing in for what each one does: the words
// are the chart's own, and no case here asserts a sentence of its own.
function toggles():ChartSeriesToggle[] {
  return [
    { label: REMAINING, shown: true, toggle: vi.fn() },
    { label: GUIDELINE, shown: false, toggle: vi.fn() },
  ];
}

function renderControls(entries:ChartSeriesToggle[], label = CHART_LABEL) {
  return render(createElement(ControlsProbe, { toggles: entries, label }));
}

function groupOf(container:HTMLElement):HTMLElement {
  const group = container.querySelector<HTMLElement>('[role="group"]');

  if (group === null) {
    throw new Error('the controls rendered no group');
  }

  return group;
}

/** The region the controls announce a press through, which is the only one they render. */
function regionOf(container:HTMLElement):HTMLElement {
  const region = container.querySelector<HTMLElement>('[role="status"]');

  if (region === null) {
    throw new Error('the controls rendered no live region');
  }

  return region;
}

function buttonNamed(container:HTMLElement, name:string):HTMLElement {
  return within(container).getByRole('button', { name });
}

// Focus is moved on the real elements rather than reported as a simulated event: a group hidden
// from sight is only usable if the buttons inside it can be reached at all.
function focusOn(element:HTMLElement):void {
  act(() => {
    element.focus();
  });
}

function canvasOf(container:HTMLElement):HTMLCanvasElement {
  const canvas = container.querySelector<HTMLCanvasElement>('canvas');

  if (canvas === null) {
    throw new Error('the chart component drew no canvas');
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

function tooltipOf(chart:Chart):NonNullable<Chart['tooltip']> {
  const { tooltip } = chart;

  if (tooltip === undefined) {
    throw new Error('the chart drew no tooltip');
  }

  return tooltip;
}

/** The points the tooltip reports, by the series they belong to and their place in it. */
function activePointsOf(chart:Chart):{ datasetIndex:number, index:number }[] {
  return tooltipOf(chart).getActiveElements().map(({ datasetIndex, index }) => ({ datasetIndex, index }));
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

/**
 * The two events a reader's key produces on a focused button: the key the button receives, and the
 * click the browser makes of it.
 */
function pressButtonWith(button:HTMLElement, key:string):void {
  fireEvent.keyDown(button, { key });
  fireEvent.keyUp(button, { key });
  fireEvent.click(button);
}

/**
 * The burndown a sprint report draws, with its projection switched off in the legend: the state a
 * reader leaves it in, and the one the walk has to respect. The projection is the longest series of
 * the three, so a walk that counted it would end four steps into the sprint rather than where the
 * drawn series stop.
 */
function mountBurndown():{ chart:Chart, canvas:HTMLCanvasElement } {
  const { container } = render(createElement(LineProbe));
  const chart = chartOf(container);

  chart.hide(PROJECTION_INDEX);

  return { chart, canvas: canvasOf(container) };
}

afterEach(() => {
  // The runner registers no automatic cleanup, so a tree left mounted would outlive its case with
  // its chart.js instance still holding the canvas.
  cleanup();
  vi.restoreAllMocks();
});

describe('a chart\'s legend as buttons', () => {
  it('offers one button per toggle, in the legend order, named by the series and reporting whether it is drawn', () => {
    const { container } = renderControls(toggles());
    const group = groupOf(container);
    const buttons = within(group).getAllByRole('button');

    // The chart's own name names the group as well, which is what tells a reader which chart these
    // controls belong to.
    expect(group.getAttribute('aria-label')).toBe(CHART_LABEL);
    expect(buttons.map((button) => button.textContent)).toEqual([REMAINING, GUIDELINE]);
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    // A control of the page rather than of a form: pressing one must not submit anything the chart
    // may stand inside.
    expect(buttons.map((button) => button.getAttribute('type'))).toEqual(['button', 'button']);
    // The application's own inline toggle, painted active while its series is drawn: a control that a
    // keyboard reader reaches must look like a control rather than like a bare browser element.
    expect(buttons.map((button) => button.className)).toEqual([
      'button form--field-inline-button spot-toggle--button -active',
      'button form--field-inline-button spot-toggle--button',
    ]);
  });

  it('renders nothing for a chart whose legend offers no toggle', () => {
    const { container } = renderControls([]);

    expect(container.querySelector('[role="group"]')).toBeNull();
    expect(buttonNamed(container, OUTSIDE_LABEL)).toBeDefined();
  });

  it('rests hidden from sight, appears while a button inside it holds focus, and rests again once the focus leaves', () => {
    const { container } = renderControls(toggles());
    const group = groupOf(container);
    const [first, second] = within(group).getAllByRole('button');

    expect(group.className).toBe('sr-only');

    focusOn(first);
    expect(group.className).toBe('d-flex flex-wrap form--field-inline-buttons-container spot-toggle');

    // The focus moving from one of the group's own buttons to the next does not put the group away:
    // a reader tabbing through it would otherwise watch it appear and disappear at every step.
    focusOn(second);
    expect(group.className).toBe('d-flex flex-wrap form--field-inline-buttons-container spot-toggle');

    focusOn(buttonNamed(container, OUTSIDE_LABEL));
    expect(group.className).toBe('sr-only');
  });

  it('calls the toggle of the button that is clicked, once', () => {
    const toggle = vi.fn();
    const { container } = renderControls([{ label: REMAINING, shown: true, toggle }]);

    fireEvent.click(buttonNamed(container, REMAINING));

    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it('turns an Enter or Space press on a focused button into one call of its toggle', () => {
    const toggle = vi.fn();
    const { container } = renderControls([{ label: REMAINING, shown: true, toggle }]);
    const button = buttonNamed(container, REMAINING);

    // A native button is what makes the keyboard path real: a reader reaches it by tabbing, and the
    // browser activates it on Enter and on Space. The activation is the click modelled below, since
    // a key dispatched from a test carries no activation of its own.
    expect(button.tagName).toBe('BUTTON');
    expect(button.tabIndex).toBe(0);

    focusOn(button);

    pressButtonWith(button, 'Enter');
    expect(toggle).toHaveBeenCalledTimes(1);

    pressButtonWith(button, ' ');
    expect(toggle).toHaveBeenCalledTimes(2);
  });

  // A press changes the drawing, and a drawing that changed in silence is a change a reader who
  // cannot see the canvas never learns of. The region names the series still drawn, so leaving one
  // out of the words is what reports the press; the words themselves are the payload's own labels,
  // which is what keeps this addition free of a translation key of its own.
  it('names the series still drawn in a live region, so a press on a control is announced', () => {
    const shown = (label:string) => ({ label, shown: true, toggle: vi.fn() });
    const { container, rerender } = renderControls(toggles());
    const region = regionOf(container);

    expect(region).toHaveAttribute('role', 'status');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toHaveClass('sr-only');
    // Only the series the drawing shows: the guideline is switched off in this legend.
    expect(region.textContent).toBe(REMAINING);

    // The region is the group's own child and while the group rests it is the group's whole text, so
    // it is reached and read whether or not a control of the group holds the focus -- a region
    // inserted at the moment its words change would not be announced at all.
    const restingRegion = regionOf(groupOf(container));

    expect(restingRegion).toBe(region);

    focusOn(buttonNamed(container, REMAINING));
    expect(regionOf(container)).toBe(region);

    rerender(createElement(ControlsProbe, {
      label: CHART_LABEL,
      toggles: [shown(REMAINING), shown(GUIDELINE)],
    }));
    expect(regionOf(container).textContent).toBe(`${REMAINING} / ${GUIDELINE}`);

    rerender(createElement(ControlsProbe, {
      label: CHART_LABEL,
      toggles: [shown(REMAINING), { label: GUIDELINE, shown: false, toggle: vi.fn() }],
    }));
    expect(regionOf(container).textContent).toBe(REMAINING);

    // Nothing drawn is nothing to report, rather than a region left naming a series that went.
    rerender(createElement(ControlsProbe, {
      label: CHART_LABEL,
      toggles: [
        { label: REMAINING, shown: false, toggle: vi.fn() },
        { label: GUIDELINE, shown: false, toggle: vi.fn() },
      ],
    }));
    expect(regionOf(container).textContent).toBe('');
  });

});

describe('the points the keys walk', () => {
  it('walks the drawn points one step at a time, from either end and no further', () => {
    const { chart, canvas } = mountBurndown();

    // The canvas is reachable from the keyboard, and it stays the drawing it was: the role and the
    // name are the chart's, and the hook leaves them alone.
    expect(canvas.tabIndex).toBe(0);
    expect(canvas.getAttribute('role')).toBe('img');
    expect(canvas.getAttribute('aria-label')).toBe(CHART_LABEL);

    // Nothing is reported until a key is pressed: the walk starts where the key points.
    expect(activePointsOf(chart)).toEqual([]);

    expect(press(canvas, 'ArrowRight')).toBe(true);
    expect(activePointsOf(chart)).toEqual([{ datasetIndex: 0, index: 0 }, { datasetIndex: 1, index: 0 }]);

    expect(press(canvas, 'ArrowRight')).toBe(true);
    // The guideline has no point at the second instant, so the tooltip reports the one series that
    // does rather than placing the guideline at a point it does not have.
    expect(activePointsOf(chart)).toEqual([{ datasetIndex: 0, index: 1 }]);

    expect(press(canvas, 'End')).toBe(true);
    // The guideline's point at the last instant is its own second one: points are paired by the x
    // they carry, not by their place in their series.
    expect(activePointsOf(chart)).toEqual([{ datasetIndex: 0, index: 2 }, { datasetIndex: 1, index: 1 }]);

    expect(press(canvas, 'ArrowLeft')).toBe(true);
    expect(activePointsOf(chart)).toEqual([{ datasetIndex: 0, index: 1 }]);

    expect(press(canvas, 'Home')).toBe(true);
    expect(activePointsOf(chart)).toEqual([{ datasetIndex: 0, index: 0 }, { datasetIndex: 1, index: 0 }]);

    // Neither end turns around: a step past the last point stays on it, and a step before the first
    // stays on that.
    expect(press(canvas, 'ArrowLeft')).toBe(true);
    expect(activePointsOf(chart)).toEqual([{ datasetIndex: 0, index: 0 }, { datasetIndex: 1, index: 0 }]);
  });

  it('walks the same steps on the arrow keys that point up and down', () => {
    const { chart, canvas } = mountBurndown();

    expect(press(canvas, 'ArrowDown')).toBe(true);
    expect(activePointsOf(chart)).toEqual([{ datasetIndex: 0, index: 0 }, { datasetIndex: 1, index: 0 }]);

    expect(press(canvas, 'ArrowDown')).toBe(true);
    expect(activePointsOf(chart)).toEqual([{ datasetIndex: 0, index: 1 }]);

    expect(press(canvas, 'ArrowUp')).toBe(true);
    expect(activePointsOf(chart)).toEqual([{ datasetIndex: 0, index: 0 }, { datasetIndex: 1, index: 0 }]);
  });

  it('walks back from the last point when a step back is the first key pressed', () => {
    const { chart, canvas } = mountBurndown();

    expect(press(canvas, 'ArrowLeft')).toBe(true);
    expect(activePointsOf(chart)).toEqual([{ datasetIndex: 0, index: 2 }, { datasetIndex: 1, index: 1 }]);
  });

  it('skips a dataset the legend has switched off, in what it counts and in what it reports', () => {
    const { chart, canvas } = mountBurndown();

    // The longest series is not drawn: the walk counts the points of the longest one that is, so it
    // ends where the drawn series end rather than four steps into the sprint.
    expect(chart.isDatasetVisible(PROJECTION_INDEX)).toBe(false);

    expect(press(canvas, 'End')).toBe(true);
    expect(activePointsOf(chart)).toEqual([{ datasetIndex: 0, index: 2 }, { datasetIndex: 1, index: 1 }]);
    expect(activePointsOf(chart).some(({ datasetIndex }) => datasetIndex === PROJECTION_INDEX)).toBe(false);
  });

  it('keeps a shorter series in step with a longer one by clamping to the points it holds', () => {
    const { container } = render(createElement(BarProbe));
    const chart = chartOf(container);
    const canvas = canvasOf(container);

    expect(press(canvas, 'End')).toBe(true);
    expect(activePointsOf(chart)).toEqual([{ datasetIndex: 0, index: 3 }, { datasetIndex: 1, index: 1 }]);

    expect(press(canvas, 'ArrowLeft')).toBe(true);
    expect(activePointsOf(chart)).toEqual([{ datasetIndex: 0, index: 2 }, { datasetIndex: 1, index: 1 }]);
  });

  it('clears the point the tooltip shows on Escape, and leaves the key to the page when there is none', () => {
    const { chart, canvas } = mountBurndown();

    press(canvas, 'ArrowRight');
    expect(activePointsOf(chart)).toHaveLength(2);

    expect(press(canvas, 'Escape')).toBe(true);
    expect(activePointsOf(chart)).toEqual([]);

    // Nothing is shown, so there is nothing to put away, and Escape still closes whatever the chart
    // is drawn inside.
    expect(press(canvas, 'Escape')).toBe(false);
  });

  // Tabbing out of the drawing is the other way a tooltip is left behind: the point the reader walked
  // to belongs to a canvas that no longer holds the focus, so the drawing goes back to what it shows
  // when nothing is being read rather than keeping a value over the plot.
  it('puts the tooltip away when the focus leaves the canvas', () => {
    const { chart, canvas } = mountBurndown();

    press(canvas, 'ArrowRight');
    expect(activePointsOf(chart)).toEqual([{ datasetIndex: 0, index: 0 }, { datasetIndex: 1, index: 0 }]);

    fireEvent.blur(canvas);

    expect(activePointsOf(chart)).toEqual([]);
  });

  it('takes the blur of a canvas no chart was ever attached to', () => {
    const { container } = render(createElement(UnattachedProbe));
    const canvas = canvasOf(container);

    // The canvas stands on the page before its chart is drawn and again once the chart is released,
    // and a focus leaving it then has nothing to put away.
    expect(() => fireEvent.blur(canvas)).not.toThrow();
  });


  it('takes no key when no chart is attached to the canvas', () => {
    const { container } = render(createElement(UnattachedProbe));
    const canvas = canvasOf(container);

    expect(press(canvas, 'ArrowRight')).toBe(false);
    expect(press(canvas, 'Escape')).toBe(false);
  });

  it.each([
    ['a chart whose series hold no point', false],
    ['a chart whose series are switched off', true],
  ])('takes no key on %s', (_label, switchedOff) => {
    const { container } = render(createElement(EmptyLineProbe));
    const chart = chartOf(container);
    const canvas = canvasOf(container);

    // A series that is drawn but holds no point, or one the legend has switched off, leaves the
    // walk nowhere to go, and it leaves every key to the page rather than taking one it cannot act
    // on.
    if (switchedOff) {
      chart.hide(EMPTY_SERIES_INDEX);
    }

    expect(press(canvas, 'ArrowRight')).toBe(false);
    expect(press(canvas, 'End')).toBe(false);
    expect(press(canvas, 'Escape')).toBe(false);
    expect(activePointsOf(chart)).toEqual([]);
  });
});
