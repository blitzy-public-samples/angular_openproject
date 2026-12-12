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

import type { Chart, Scale } from 'chart.js';
import {
  Band, bandFor, NonWorkingDaysPlugin, NonWorkingDaysPluginOptions, NonWorkingInterval, nonWorkingDaysColor,
} from './nonWorkingDays';
import * as nonWorkingDaysModule from './nonWorkingDays';

// A scale mapping one day to 10px, starting at 2026-10-12.
function scaleStub(attrs:Partial<Scale> = {}):Scale {
  const origin = Date.parse('2026-10-12T00:00:00Z');
  const day = 24 * 60 * 60 * 1000;

  return {
    left: 0,
    right: 1000,
    getPixelForValue: (value:number) => ((value - origin) / day) * 10,
    ...attrs,
  } as Scale;
}

// The y axis as far as the plugin reads it: where the zero line of the plot falls. A chart of nothing
// but negative values puts it at the top of the plot area or above it.
function yScaleStub(zeroAt:number):Scale {
  return { getPixelForValue: (value:number) => (value === 0 ? zeroAt : zeroAt - value) } as Scale;
}

// The zone is never left to the machine's, which would make every expectation here local to
// whoever runs it.
function bandIn(zone:string, interval:NonWorkingInterval, scale:Scale = scaleStub()):Band {
  const band = bandFor(interval, scale, zone);

  if (!band) {
    throw new Error('expected an interval inside the drawable area');
  }

  return band;
}

const weekend = { from: '2026-10-17', to: '2026-10-18' };

const ZONE = 'UTC';
const MUTED_VARIABLE = '--bgColor-neutral-muted';

// The colour the module falls back to for a theme that defines no such property, and a colour a
// theme could define instead. Neither is invented here: the first is the module's own constant,
// the second stands in for whatever a theme supplies.
const FALLBACK_COLOR = '#818b981f';
const THEME_COLOR = '#123456';

const CHART_AREA = {
  left: 0, right: 400, top: 10, bottom: 250,
};

interface CanvasStub {
  save:ReturnType<typeof vi.fn>;
  restore:ReturnType<typeof vi.fn>;
  fillRect:ReturnType<typeof vi.fn>;
  fillStyle:unknown;
  globalAlpha:number;
}

interface ChartStub {
  chart:Chart;
  ctx:CanvasStub;
  isDatasetVisible:ReturnType<typeof vi.fn>;
}

// Every example builds its own chart: the plugin keeps its per-chart state in a module-level
// WeakMap, so a stub shared between examples would carry the previous one's opacity into the
// next. The canvas starts at values the plugin never writes, so that the writes it makes show.
//
// The y axis places zero inside the plot area unless a case says otherwise, which is the positive
// chart the bands are the background of. `fills` states which datasets fill their area: the filled
// one is what can cover the bands.
function chartStub({
  withXScale = true,
  isDatasetVisible = vi.fn(() => true),
  zeroAt = CHART_AREA.bottom,
  fills = [false],
}:{
  withXScale?:boolean;
  isDatasetVisible?:ReturnType<typeof vi.fn>;
  zeroAt?:number;
  fills?:boolean[];
} = {}):ChartStub {
  const ctx:CanvasStub = {
    save: vi.fn(),
    restore: vi.fn(),
    fillRect: vi.fn(),
    fillStyle: 'no fill style was set',
    globalAlpha: 0.25,
  };

  const chart = {
    ctx,
    chartArea: { ...CHART_AREA },
    scales: withXScale ? { x: scaleStub(), y: yScaleStub(zeroAt) } : {},
    data: { datasets: fills.map((fill) => ({ fill })) },
    options: { animation: false },
    isDatasetVisible,
  } as unknown as Chart;

  return { chart, ctx, isDatasetVisible };
}

// The hooks as chart.js calls them. A toggle from shown to hidden fades through chart.js's
// Animations, which needs a live animator and an element to run in, so the state a chart starts
// in and the paint it produces are covered here rather than the transition between them.
function updateBands(chart:Chart, options:NonWorkingDaysPluginOptions):void {
  NonWorkingDaysPlugin.afterUpdate!(chart, { mode: 'default' }, options);
}

function drawBands(chart:Chart, options:NonWorkingDaysPluginOptions):void {
  NonWorkingDaysPlugin.beforeDatasetsDraw!(chart, { cancelable: true }, options);
}

type DatasetDrawArgs = Parameters<NonNullable<typeof NonWorkingDaysPlugin.afterDatasetDraw>>[1];

// One dataset drawn, as chart.js reports it: the index is its place among the datasets rather than
// among the ones drawn, which is how the plugin names the filling dataset.
function drawBandsAfterDataset(chart:Chart, index:number, options:NonWorkingDaysPluginOptions):void {
  NonWorkingDaysPlugin.afterDatasetDraw!(chart, { cancelable: true, index } as unknown as DatasetDrawArgs, options);
}

function drawBandsAfterAll(chart:Chart, options:NonWorkingDaysPluginOptions):void {
  NonWorkingDaysPlugin.afterDatasetsDraw!(chart, {}, options, false);
}

beforeEach(() => {
  document.body.style.removeProperty(MUTED_VARIABLE);
});

// The property belongs to the theme, and every spec file shares one browser page, so an example
// that sets it has to hand the body back as it found it.
afterEach(() => {
  document.body.style.removeProperty(MUTED_VARIABLE);
  vi.restoreAllMocks();
});

describe('bandFor', () => {
  it('spans from the first day up to the end of the last', () => {
    expect(bandIn('UTC', weekend)).toEqual({ left: 50, width: 20 });
  });

  it('begins at midnight in the given zone rather than UTC', () => {
    // Berlin is two hours ahead in October, so its Saturday opens two hours earlier in
    // absolute terms, and two hours of a 10px day is 0.83px.
    expect(bandIn('Europe/Berlin', weekend).left).toBeCloseTo(50 - (10 * 2) / 24, 5);
  });

  it('keeps a band whole across a daylight saving transition', () => {
    // The clocks go back on Sunday 2026-10-25, making that weekend 49 hours rather than 48.
    expect(bandIn('Europe/Berlin', { from: '2026-10-24', to: '2026-10-25' }).width)
      .toBeCloseTo((10 * 49) / 24, 5);
  });

  it('covers a whole day for a single day interval', () => {
    expect(bandIn('UTC', { from: '2026-10-17', to: '2026-10-17' })).toEqual({ left: 50, width: 10 });
  });

  it('clips to the drawable area', () => {
    expect(bandIn('UTC', weekend, scaleStub({ left: 55, right: 65 }))).toEqual({ left: 55, width: 10 });
  });

  it('returns null when the interval falls outside the drawable area', () => {
    expect(bandFor(weekend, scaleStub({ left: 0, right: 40 }), 'UTC')).toBeNull();
  });

  it('returns null for an unparseable interval', () => {
    expect(bandFor({ from: 'not-a-date', to: '2026-10-18' }, scaleStub(), 'UTC')).toBeNull();
  });
});

describe('nonWorkingDaysColor', () => {
  it('falls back to the neutral the module carries for a theme without the property', () => {
    expect(nonWorkingDaysColor()).toBe(FALLBACK_COLOR);
  });

  // The bands and the legend entry standing in for them both wear this colour, so it has to come
  // from the theme rather than from a literal once the theme defines it.
  it('wears the colour the theme declares on the body', () => {
    document.body.style.setProperty(MUTED_VARIABLE, THEME_COLOR);

    expect(nonWorkingDaysColor()).toBe(THEME_COLOR);
  });
});

describe('NonWorkingDaysPlugin', () => {
  it('registers under the id its chart options are read by', () => {
    expect(NonWorkingDaysPlugin.id).toBe('non-working-days');
  });

  // Chart.js is handed one object to draw with while the callers read the other, so the two have
  // to be the same object for the bands to follow the legend entry.
  it('publishes the named plugin as its default export', () => {
    expect(nonWorkingDaysModule.default).toBe(NonWorkingDaysPlugin);
  });

  it('takes a shown chart as its starting state without painting it', () => {
    const { chart, ctx } = chartStub();

    updateBands(chart, { intervals: [weekend], zone: ZONE });

    expect(ctx.save).not.toHaveBeenCalled();
    expect(ctx.fillRect).not.toHaveBeenCalled();
  });

  // An interval the axis has scrolled past is left out rather than clipped to a zero-width band.
  it('paints one band per interval the axis can show, across the full chart height', () => {
    const { chart, ctx } = chartStub();
    const options:NonWorkingDaysPluginOptions = {
      intervals: [
        { from: '2026-10-10', to: '2026-10-11' },
        weekend,
        { from: '2026-10-21', to: '2026-10-21' },
      ],
      zone: ZONE,
    };

    updateBands(chart, options);
    drawBands(chart, options);

    expect(ctx.save).toHaveBeenCalledTimes(1);
    expect(ctx.restore).toHaveBeenCalledTimes(1);
    expect(ctx.fillStyle).toBe(nonWorkingDaysColor());
    expect(ctx.globalAlpha).toBe(1);
    expect(ctx.fillRect).toHaveBeenCalledTimes(2);
    expect(ctx.fillRect).toHaveBeenNthCalledWith(1, 50, CHART_AREA.top, 20, CHART_AREA.bottom - CHART_AREA.top);
    expect(ctx.fillRect).toHaveBeenNthCalledWith(2, 90, CHART_AREA.top, 10, CHART_AREA.bottom - CHART_AREA.top);
  });

  it('paints nothing for a chart it has not been updated for', () => {
    const { chart, ctx } = chartStub();

    drawBands(chart, { intervals: [weekend], zone: ZONE });

    expect(ctx.save).not.toHaveBeenCalled();
    expect(ctx.fillRect).not.toHaveBeenCalled();
  });

  it.each<[string, NonWorkingDaysPluginOptions]>([
    ['an empty interval list', { intervals: [], zone: ZONE }],
    ['no interval list at all', { zone: ZONE }],
  ])('paints nothing given %s', (_name, options) => {
    const { chart, ctx } = chartStub();

    updateBands(chart, options);
    drawBands(chart, options);

    expect(ctx.save).not.toHaveBeenCalled();
    expect(ctx.fillRect).not.toHaveBeenCalled();
  });

  it('paints nothing without the time scale that places the bands', () => {
    const { chart, ctx } = chartStub({ withXScale: false });
    const options:NonWorkingDaysPluginOptions = { intervals: [weekend], zone: ZONE };

    updateBands(chart, options);
    drawBands(chart, options);

    expect(ctx.save).not.toHaveBeenCalled();
  });

  // The stand-in dataset earns the bands their legend entry, so its visibility decides theirs. A
  // chart without one has nothing to toggle them and always paints.
  it.each<[string, boolean, number|undefined, number]>([
    ['a hidden stand-in dataset', false, 2, 0],
    ['a shown stand-in dataset', true, 2, 1],
    ['no stand-in dataset at all', false, undefined, 1],
  ])('%s', (_name, visible, datasetIndex, expectedBands) => {
    const isDatasetVisible = vi.fn(() => visible);
    const { chart, ctx } = chartStub({ isDatasetVisible });
    const options:NonWorkingDaysPluginOptions = { intervals: [weekend], zone: ZONE, datasetIndex };

    updateBands(chart, options);
    drawBands(chart, options);

    expect(isDatasetVisible).toHaveBeenCalledTimes(datasetIndex === undefined ? 0 : 1);
    expect(ctx.fillRect).toHaveBeenCalledTimes(expectedBands);
  });

  // Every plotted value of such a chart is negative, so its zero line sits at the top of the plot area
  // and the opaque area fill of the series covers all of it: painted behind the datasets, the bands
  // would be under that fill and invisible. They are painted over the fill instead, at the moment the
  // dataset that fills is drawn, and not before it.
  it('paints over the area fill once the filling dataset is drawn when the zero line is above the plot', () => {
    const { chart, ctx } = chartStub({ zeroAt: CHART_AREA.top, fills: [false, true, false] });
    const options:NonWorkingDaysPluginOptions = { intervals: [weekend], zone: ZONE };

    updateBands(chart, options);
    drawBands(chart, options);

    expect(ctx.save).not.toHaveBeenCalled();
    expect(ctx.fillRect).not.toHaveBeenCalled();

    drawBandsAfterDataset(chart, 0, options);

    expect(ctx.fillRect).not.toHaveBeenCalled();

    drawBandsAfterDataset(chart, 1, options);

    expect(ctx.save).toHaveBeenCalledTimes(1);
    expect(ctx.fillRect).toHaveBeenCalledTimes(1);
    expect(ctx.fillRect).toHaveBeenCalledWith(50, CHART_AREA.top, 20, CHART_AREA.bottom - CHART_AREA.top);
  });

  // A chart with a value at or above zero puts the line inside the plot area, where the fill leaves
  // the bands room above it: they stay the background painted before the datasets, as they have been.
  it('keeps painting behind the datasets while the zero line is inside the plot area', () => {
    const { chart, ctx } = chartStub({ zeroAt: CHART_AREA.bottom - 10, fills: [false, true, false] });
    const options:NonWorkingDaysPluginOptions = { intervals: [weekend], zone: ZONE };

    updateBands(chart, options);
    drawBands(chart, options);

    expect(ctx.fillRect).toHaveBeenCalledTimes(1);

    drawBandsAfterDataset(chart, 1, options);

    expect(ctx.fillRect).toHaveBeenCalledTimes(1);
  });

  // Nothing fills an area, so nothing can be drawn over the bands: they wait for the last dataset
  // rather than being painted at a dataset that is not there.
  it('paints after the last dataset when the negative chart fills nothing', () => {
    const { chart, ctx } = chartStub({ zeroAt: CHART_AREA.top, fills: [false, false] });
    const options:NonWorkingDaysPluginOptions = { intervals: [weekend], zone: ZONE };

    updateBands(chart, options);
    drawBands(chart, options);
    drawBandsAfterDataset(chart, 0, options);

    expect(ctx.fillRect).not.toHaveBeenCalled();

    drawBandsAfterAll(chart, options);

    expect(ctx.fillRect).toHaveBeenCalledTimes(1);
    expect(ctx.fillRect).toHaveBeenCalledWith(50, CHART_AREA.top, 20, CHART_AREA.bottom - CHART_AREA.top);
  });

  // A reader who switches the filling series off leaves nothing for the bands to be hidden under, and
  // chart.js draws no dataset it is not showing: the bands wait for the last dataset rather than
  // disappearing together with the fill.
  it('paints after the last dataset when the filling series is switched off', () => {
    const { chart, ctx } = chartStub({
      zeroAt: CHART_AREA.top,
      fills: [true, false],
      isDatasetVisible: vi.fn(() => false),
    });
    const options:NonWorkingDaysPluginOptions = { intervals: [weekend], zone: ZONE };

    updateBands(chart, options);
    drawBands(chart, options);
    drawBandsAfterDataset(chart, 1, options);

    expect(ctx.fillRect).not.toHaveBeenCalled();

    drawBandsAfterAll(chart, options);

    expect(ctx.fillRect).toHaveBeenCalledTimes(1);
  });
});
