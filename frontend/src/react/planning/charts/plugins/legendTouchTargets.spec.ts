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

// The plugin that widens the legend's hit boxes to a size a pointer can be aimed at, held against the
// layout chart.js produces: a box as tall as its label's line grows to the minimum about its own
// centre, a box that is already big enough is left exactly as it is, and two boxes standing beside each
// other stop at half the gap between them rather than crossing into one another.

import type { Chart } from 'chart.js';
import { describe, expect, it } from 'vitest';
import { LegendTouchTargetsPlugin, MIN_TOUCH_TARGET } from './legendTouchTargets';

interface LegendHitBox {
  left:number;
  top:number;
  width:number;
  height:number;
}

// The canvas every case lays its legend out on: wide enough that the edges name no limit of their own,
// so the limits an expectation reads are the ones the boxes and their neighbours set.
const CANVAS = { width: 600, height: 320 };

// The line height chart.js fits a legend entry to at the default font, which is the box the platform's
// minimum is measured against.
const LINE_HEIGHT = 12;

interface ChartStub {
  chart:Chart;
  boxes:LegendHitBox[];
}

function chartStub(boxes:LegendHitBox[], canvas = CANVAS):ChartStub {
  const chart = {
    legend: { legendHitBoxes: boxes },
    width: canvas.width,
    height: canvas.height,
  } as unknown as Chart;

  return { chart, boxes };
}

// The hook as chart.js calls it, which is the one after the legend's boxes have their final place.
function widen(target:ChartStub):LegendHitBox[] {
  LegendTouchTargetsPlugin.afterUpdate!(target.chart, { mode: 'default' }, {});

  return target.boxes;
}

describe('the hit boxes of a chart legend', () => {
  it('grows a box one line tall to the minimum, about its own centre', () => {
    const { chart, boxes } = chartStub([{ left: 100, top: 40, width: 60, height: LINE_HEIGHT }]);
    const fitted = { ...boxes[0] };

    LegendTouchTargetsPlugin.afterUpdate!(chart, { mode: 'default' }, {});

    expect(boxes[0].height).toBe(MIN_TOUCH_TARGET);
    expect(boxes[0].width).toBe(60);
    // The centre of the box is where it was: a target that moved would be aimed at with the entry it
    // no longer covers.
    expect(boxes[0].top).toBe(fitted.top - ((MIN_TOUCH_TARGET - LINE_HEIGHT) / 2));
    expect(boxes[0].left).toBe(fitted.left);
  });

  it('leaves a box that is already a large enough target exactly as it was fitted', () => {
    const target = chartStub([{ left: 100, top: 40, width: 40, height: 40 }]);

    expect(widen(target)).toEqual([{ left: 100, top: 40, width: 40, height: 40 }]);
  });

  it('grows a narrow box to the minimum where the canvas and its neighbours leave room', () => {
    const target = chartStub([{ left: 100, top: 40, width: 10, height: LINE_HEIGHT }]);

    const [box] = widen(target);

    expect(box.width).toBe(MIN_TOUCH_TARGET);
    expect(box.height).toBe(MIN_TOUCH_TARGET);
    expect(box.left).toBe(100 - ((MIN_TOUCH_TARGET - 10) / 2));
  });

  it('stops two boxes on one row at half the gap between them rather than letting them cross', () => {
    const target = chartStub([
      { left: 100, top: 40, width: 10, height: LINE_HEIGHT },
      { left: 120, top: 40, width: 10, height: LINE_HEIGHT },
    ]);

    const [first, second] = widen(target).map((box) => ({ ...box }));

    // Each grows by half of the ten pixels the layout left between them, so the two targets meet at
    // the one line and neither covers a pixel of the entry next to it: both are narrower than the
    // minimum, which is what the gap costs them.
    expect(first.width).toBe(20);
    expect(second.width).toBe(20);
    expect(first.left + first.width).toBe(second.left);
    expect(first.left + first.width).toBeLessThanOrEqual(second.left);
    // The row stands in the way of no height, so the height reaches the minimum.
    expect(first.height).toBe(MIN_TOUCH_TARGET);
    expect(second.height).toBe(MIN_TOUCH_TARGET);
  });

  it('keeps a widened box inside the canvas', () => {
    // An entry fitted into the corner has nothing to grow into on either side that faces the edge.
    const target = chartStub([{ left: 4, top: 4, width: 10, height: LINE_HEIGHT }]);

    const [box] = widen(target);

    expect(box.left).toBe(0);
    expect(box.top).toBe(0);
    expect(box.left + box.width).toBeLessThanOrEqual(CANVAS.width);
    expect(box.top + box.height).toBeLessThanOrEqual(CANVAS.height);
  });

  it('widens a box into a row the boxes of another row leave room in', () => {
    // Two rows of one legend, the second row standing below the first with chart.js's padding between
    // them: each box grows towards the other row by half of it, so the rows meet rather than overlap.
    const target = chartStub([
      { left: 100, top: 40, width: 60, height: LINE_HEIGHT },
      { left: 100, top: 40 + LINE_HEIGHT + 10, width: 60, height: LINE_HEIGHT },
    ]);

    const [above, below] = widen(target).map((box) => ({ ...box }));

    expect(above.top + above.height).toBe(below.top);
  });

  it('does not widen the same boxes twice when a layout pass leaves them standing', () => {
    const target = chartStub([{ left: 100, top: 40, width: 60, height: LINE_HEIGHT }]);

    widen(target);
    const widened = { ...target.boxes[0] };

    // A second pass that did not fit the legend again holds the boxes this plugin wrote, and repeating
    // the widening over them would leave a box past the minimum it was widened to.
    widen(target);

    expect(target.boxes[0]).toEqual(widened);
  });

  it('widens the boxes of a legend a later layout pass fitted again', () => {
    const target = chartStub([{ left: 100, top: 40, width: 60, height: LINE_HEIGHT }]);

    widen(target);

    // A resize fits the legend again, which puts its box back at the size the drawing needs.
    target.boxes[0] = { left: 120, top: 60, width: 60, height: LINE_HEIGHT };
    widen(target);

    expect(target.boxes[0].height).toBe(MIN_TOUCH_TARGET);
    expect(target.boxes[0].top).toBe(60 - ((MIN_TOUCH_TARGET - LINE_HEIGHT) / 2));
  });

  it('leaves a chart that draws no legend alone', () => {
    const chart = { legend: undefined, width: CANVAS.width, height: CANVAS.height } as unknown as Chart;

    expect(() => LegendTouchTargetsPlugin.afterUpdate!(chart, { mode: 'default' }, {}))
      .not.toThrow();
  });
});
