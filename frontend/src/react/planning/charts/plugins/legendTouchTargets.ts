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

// A plugin for chart.js that widens the legend's hit boxes to a size a pointer can be aimed at.
//
// The legend is drawn inside the canvas, so its entries are targets of the drawing rather than
// elements the browser can size: chart.js lays each entry out as tall as its label's line -- around 12
// CSS px at the default font -- and reads a click against a box of that size. That is below the
// smallest target a pointer can be expected to hit, so the boxes are widened after the layout to the
// minimum, about their own centres. Nothing that is drawn moves with them: chart.js places the painted
// entries from its own row widths, and the hit testing is the only reader of these boxes.
//
// A widening is clamped twice, because a target that reaches outside the drawing, or onto its
// neighbour, trades one unusable target for two: the box stays inside the canvas, and it grows by at
// most half the gap to a neighbour it stands beside, so that two neighbours widening towards each
// other meet rather than cross.

import { Chart, Plugin } from 'chart.js';

// The smallest target a pointer can be expected to hit, in CSS pixels.
export const MIN_TOUCH_TARGET = 24;

// chart.js keeps the legend's hit boxes as a field of the legend element that its published types do
// not carry: they are the library's internals, read and written here through the shape it holds.
interface LegendHitBox {
  left:number;
  top:number;
  width:number;
  height:number;
}

interface LegendWithHitBoxes {
  legendHitBoxes?:LegendHitBox[];
}

// A box as it was fitted and as this plugin left it: a layout pass that fitted the legend again
// computes its boxes anew, and comparing them with the widening recorded last time is how a pass tells
// a fresh fit from one that left the widened boxes standing, whose widening must not be repeated.
interface BoxGeometry {
  original:LegendHitBox;
  widened:LegendHitBox;
}

const recordedGeometry = new WeakMap<Chart, BoxGeometry[]>();

function copyOf(box:LegendHitBox):LegendHitBox {
  return {
    left: box.left, top: box.top, width: box.width, height: box.height,
  };
}

function sameGeometry(a:LegendHitBox, b:LegendHitBox):boolean {
  return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
}

function legendBoxes(chart:Chart):LegendHitBox[]|undefined {
  const boxes = (chart.legend as unknown as LegendWithHitBoxes|undefined)?.legendHitBoxes;

  return boxes === undefined || boxes.length === 0 ? undefined : boxes;
}

// Whether two spans of one axis overlap: the boxes standing beside each other along an axis are the
// ones whose spans do.
function spansOverlap(startA:number, lengthA:number, startB:number, lengthB:number):boolean {
  return startA < startB + lengthB && startB < startA + lengthA;
}

// The distance between two boxes that stand beside each other along an axis, in the direction the axis
// runs: the nearer edges are the facing ones, and boxes that already overlap leave no distance at all.
function gapBetween(startOf:(box:LegendHitBox) => number, endOf:(box:LegendHitBox) => number) {
  return (a:LegendHitBox, b:LegendHitBox):number => Math.max(
    startOf(b) - endOf(a),
    startOf(a) - endOf(b),
    0,
  );
}

// How far a box may grow on each side along one axis: half the nearest gap to a box it stands beside,
// and never past the edge of the canvas on either side. Half, because the neighbour widens towards it
// by half of that same gap, which leaves the two meeting rather than crossing.
function wideningRoom(
  boxes:LegendHitBox[],
  index:number,
  startOf:(box:LegendHitBox) => number,
  sizeOf:(box:LegendHitBox) => number,
  canvasSize:number,
  standsBeside:(other:LegendHitBox, box:LegendHitBox) => boolean,
):number {
  const box = boxes[index];
  const gap = gapBetween(startOf, (other) => startOf(other) + sizeOf(other));

  const nearestGap = boxes.reduce((nearest, other, otherIndex) => {
    if (otherIndex === index || !standsBeside(other, box)) {
      return nearest;
    }

    return Math.min(nearest, gap(box, other));
  }, Number.POSITIVE_INFINITY);

  return Math.max(
    Math.min(
      nearestGap / 2,
      startOf(box),
      canvasSize - (startOf(box) + sizeOf(box)),
    ),
    0,
  );
}

// One dimension of a box grown about its own centre: the minimum where there is room for it, and what
// the room leaves where there is not. A box that is already big enough is left exactly as it is.
function grownLength(current:number, room:number):number {
  return current >= MIN_TOUCH_TARGET ? current : Math.min(MIN_TOUCH_TARGET, current + (2 * room));
}

// The width every box is widened to, measured against the layout as chart.js fitted it.
function widenedWidths(boxes:LegendHitBox[], canvasWidth:number):number[] {
  return boxes.map((box, index) => grownLength(box.width, wideningRoom(
    boxes,
    index,
    (geometry) => geometry.left,
    (geometry) => geometry.width,
    canvasWidth,
    (other, itself) => spansOverlap(itself.top, itself.height, other.top, other.height),
  )));
}

// The height every box is widened to, measured against the boxes as they stand after the widening
// above: a box that grew sideways now stands beside neighbours the fitted layout put it clear of.
function widenedHeights(boxes:LegendHitBox[], widths:number[], canvasHeight:number):number[] {
  const widenedHorizontally = boxes.map((box, index) => ({ ...box, width: widths[index] }));

  return widenedHorizontally.map((box, index) => grownLength(box.height, wideningRoom(
    widenedHorizontally,
    index,
    (geometry) => geometry.top,
    (geometry) => geometry.height,
    canvasHeight,
    (other, itself) => spansOverlap(itself.left, itself.width, other.left, other.width),
  )));
}

// A box of the given size, centred on the box it grows out of: the painted entry and the target aimed
// at it therefore stay in the same place.
function centredOn(original:LegendHitBox, width:number, height:number):LegendHitBox {
  return {
    left: original.left - ((width - original.width) / 2),
    top: original.top - ((height - original.height) / 2),
    width,
    height,
  };
}

// What this layout pass started from: the box as chart.js fitted it, unless the box still holds exactly
// the widening written last time, in which case the legend was not fitted again and the geometry
// recorded then is the one to measure from.
function fittedBoxes(boxes:LegendHitBox[], previous:BoxGeometry[]):LegendHitBox[] {
  return boxes.map((box, index) => {
    const last = previous[index];

    return last !== undefined && sameGeometry(box, last.widened) ? copyOf(last.original) : copyOf(box);
  });
}

export const LegendTouchTargetsPlugin:Plugin = {
  id: 'legend-touch-targets',

  // After the update, which is where the boxes hold their final place on the canvas and nothing has been
  // drawn from them yet: the legend plugin places the boxes absolutely in its own `afterUpdate`, so a box
  // measured any earlier is one that drawing is about to move. The built-in plugin runs first, chart.js
  // notifying them in the order they were registered.
  afterUpdate(chart) {
    const boxes = legendBoxes(chart);

    if (boxes === undefined) {
      return;
    }

    const originals = fittedBoxes(boxes, recordedGeometry.get(chart) ?? []);
    const widths = widenedWidths(originals, chart.width);
    const heights = widenedHeights(originals, widths, chart.height);
    const widened = originals.map((original, index) => centredOn(original, widths[index], heights[index]));

    recordedGeometry.set(chart, widened.map((geometry, index) => ({
      original: originals[index],
      widened: copyOf(geometry),
    })));

    widened.forEach((geometry, index) => {
      boxes[index].left = geometry.left;
      boxes[index].top = geometry.top;
      boxes[index].width = geometry.width;
      boxes[index].height = geometry.height;
    });
  },
};

export default LegendTouchTargetsPlugin;
