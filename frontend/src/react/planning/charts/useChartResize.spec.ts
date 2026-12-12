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

// The size a chart is laid out for, held against a real chart.js instance in a real box: the chart a view
// draws after it comes back has to be measured for the box it fills, because chart.js measures once as the
// instance is created and then only when something tells it that the box changed.
//
// The cases that pin the defect run with the browser's own resize reporting silenced, which is the state a
// chart rebuilt inside a live page is left in: neither the library nor the hook under test is told that the
// box moved, so the only measurement that can arrive is the one the component takes itself. The cases that do
// not silence it pin the same outcome through the path a browser reports on its own.

import { cleanup, render } from '@testing-library/react';
import { Chart, registerables } from 'chart.js';
import type { ChartData, ChartOptions } from 'chart.js';
import { createElement, useRef } from 'react';
import type { RefObject } from 'react';
import { Line } from 'react-chartjs-2';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { useChartResize } from './useChartResize';
import type { ResizableChart } from './useChartResize';

Chart.register(...registerables);

// The box the harness gives its chart: the height the sprint charts size their canvas with is the templates'
// own, and every case states one so that only the width a case changes is ever a change of box.
const BOX_HEIGHT = 400;

const WIDE = 640;
const NARROW = 320;

const DRAWING:ChartData<'line'> = {
  labels: ['one', 'two', 'three'],
  datasets: [{ label: 'Remaining', data: [3, 2, 1] }],
};

// Responsive, so the instance is laid out for the element it sits in rather than for the canvas it started
// as; unanimated, so a measurement is answered before the case reads it back.
const OPTIONS:ChartOptions<'line'> = {
  responsive: true,
  maintainAspectRatio: false,
  animation: false,
  plugins: { legend: { display: false } },
};

/**
 * A `ResizeObserver` that reports nothing, to whichever of the two owners asks for it. chart.js creates one
 * when the instance is made and the hook under test creates another; silencing both leaves the box's new size
 * known only to the code that reads the box itself.
 */
class SilencedResizeObserver {
  static readonly created:SilencedResizeObserver[] = [];

  readonly observe = vi.fn();

  readonly unobserve = vi.fn();

  readonly disconnect = vi.fn();

  constructor(readonly callback:ResizeObserverCallback) {
    SilencedResizeObserver.created.push(this);
  }
}

function silenceBoxReports():void {
  SilencedResizeObserver.created.length = 0;
  vi.stubGlobal('ResizeObserver', SilencedResizeObserver);
}

interface BoxedChartProps {
  width:number;
}

/** A chart drawn the way the sprint charts are: one box sized by the page, one canvas filling it. */
function BoxedChart({ width }:BoxedChartProps) {
  const chartRef = useRef<Chart<'line'>|null>(null);
  const resizeBox = useChartResize(chartRef);

  return createElement(
    'div',
    { ref: resizeBox, style: { width: `${width}px`, height: `${BOX_HEIGHT}px` } },
    createElement(Line, {
      // A reading handle: `react-chartjs-2` types the slot as holding `undefined` between charts.
      ref: chartRef as unknown as RefObject<Chart<'line', { x:number, y:number }[]>|undefined>,
      data: DRAWING,
      options: OPTIONS,
      // Fills the box the page sized rather than the browser's 300 by 150 canvas default.
      style: { width: '100%', height: '100%', display: 'block' },
    }),
  );
}

interface StandInChartProps {
  chart:ResizableChart;
  width:number;
}

/**
 * The same box, holding an instance whose layout the case states: the measurements a rebuilt view arrives
 * with are the library's, and no harness can make the library forget the box it was created in.
 */
function StandInChart({ chart, width }:StandInChartProps) {
  const chartRef = useRef<ResizableChart|null>(chart);
  const resizeBox = useChartResize(chartRef);

  return createElement('div', { ref: resizeBox, style: { width: `${width}px`, height: `${chart.height}px` } });
}

/**
 * An instance laid out for `laidOutWidth`, and the call that re-measures it for the harness's box: the library
 * lays the instance out to whatever it measures, so a second measurement of the same box finds it already laid
 * out for that box and measures nothing more.
 */
function standIn(laidOutWidth:number):{ chart:ResizableChart, resize:Mock } {
  const chart:{ width:number, height:number, resize:Mock } = {
    width: laidOutWidth,
    height: BOX_HEIGHT,
    resize: vi.fn(),
  };

  chart.resize.mockImplementation(() => {
    chart.width = WIDE;
  });

  return { chart, resize: chart.resize };
}

// Every canvas a case drew on, so the teardown can release an instance a failing case left behind: one browser
// page is shared by every spec file, and a chart outliving its case would be found by the next one.
let drawnCanvases:HTMLCanvasElement[] = [];

function chartOf(container:HTMLElement):Chart {
  const canvas = container.querySelector<HTMLCanvasElement>('canvas');

  if (canvas === null) {
    throw new Error('the box drew no canvas');
  }

  drawnCanvases.push(canvas);

  const chart = Chart.getChart(canvas);

  if (chart === undefined) {
    throw new Error('the canvas carries no chart');
  }

  return chart;
}

afterEach(() => {
  cleanup();
  drawnCanvases.forEach((canvas) => Chart.getChart(canvas)?.destroy());
  drawnCanvases = [];
  SilencedResizeObserver.created.length = 0;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the box a chart is drawn into', () => {
  it('measures a chart laid out for another box as soon as the view draws it', () => {
    // The state the error boundary leaves a view in: the instance exists and is laid out for the box it was
    // measured in, while the box the view now draws into is the width of the report.
    const { chart, resize } = standIn(NARROW);

    render(createElement(StandInChart, { chart, width: WIDE }));

    expect(resize).toHaveBeenCalledTimes(1);
    expect(chart.width).toBe(WIDE);
  });

  it('leaves a chart already laid out for its box unmeasured', () => {
    const { chart, resize } = standIn(WIDE);

    render(createElement(StandInChart, { chart, width: WIDE }));

    expect(resize).not.toHaveBeenCalled();
  });

  it('measures without a browser that reports a change of box', () => {
    const { chart, resize } = standIn(NARROW);

    vi.stubGlobal('ResizeObserver', undefined);

    render(createElement(StandInChart, { chart, width: WIDE }));

    expect(resize).toHaveBeenCalledTimes(1);
  });

  it('lays the chart out for the box again when the box changes and nothing reports it', () => {
    silenceBoxReports();

    const { container, rerender } = render(createElement(BoxedChart, { width: NARROW }));
    const chart = chartOf(container);

    expect(Math.round(chart.width)).toBe(NARROW);

    const resize = vi.spyOn(chart, 'resize');

    rerender(createElement(BoxedChart, { width: WIDE }));

    expect(resize).toHaveBeenCalled();
    expect(Math.round(chart.width)).toBe(WIDE);
  });

  it('does not measure a chart whose box did not change', () => {
    silenceBoxReports();

    const { container, rerender } = render(createElement(BoxedChart, { width: WIDE }));
    const chart = chartOf(container);
    const resize = vi.spyOn(chart, 'resize');

    rerender(createElement(BoxedChart, { width: WIDE }));

    expect(resize).not.toHaveBeenCalled();
  });

  it('draws at the width of the box in a browser that reports the change itself', () => {
    const { container, rerender } = render(createElement(BoxedChart, { width: NARROW }));
    const chart = chartOf(container);

    rerender(createElement(BoxedChart, { width: WIDE }));

    expect(Math.round(chart.width)).toBe(WIDE);
  });

  it('releases what watched the box when the view goes away', () => {
    silenceBoxReports();

    const { unmount } = render(createElement(BoxedChart, { width: WIDE }));
    const watching = [...SilencedResizeObserver.created];

    expect(watching.length).toBeGreaterThan(0);

    unmount();

    expect(watching.every((observer) => observer.disconnect.mock.calls.length > 0)).toBe(true);
  });
});
