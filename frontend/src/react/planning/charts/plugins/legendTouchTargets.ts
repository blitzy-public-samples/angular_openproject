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

/*
 * Widens the legend's hit boxes to the size a pointer can be aimed at: chart.js draws the legend inside the
 * canvas and hit-tests an entry against a box as tall as its label's line, so a touch lands on nothing.
 */

import { Chart, Plugin } from 'chart.js';

// The smallest target a pointer can be expected to hit, in CSS pixels.
export const MIN_TOUCH_TARGET = 24;

// chart.js keeps the legend's hit boxes in a field its published types do not carry, so the shape is declared here.
interface LegendHitBox {
  left:number;
  top:number;
  width:number;
  height:number;
}

interface LegendWithHitBoxes {
  legendHitBoxes?:LegendHitBox[];
}

// A box as it was fitted and as this plugin left it: comparing a box with the widening recorded last time is
// how a pass tells a fresh fit, whose box must be widened, from one it left standing, whose must not be again.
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

function spansOverlap(startA:number, lengthA:number, startB:number, lengthB:number):boolean {
  return startA < startB + lengthB && startB < startA + lengthA;
}

function gapBetween(startOf:(box:LegendHitBox) => number, endOf:(box:LegendHitBox) => number) {
  return (a:LegendHitBox, b:LegendHitBox):number => Math.max(
    startOf(b) - endOf(a),
    startOf(a) - endOf(b),
    0,
  );
}

// Half the nearest gap to a box it stands beside, and never past the edge of the canvas: the neighbour
// widens towards it by that same half, which leaves the two meeting rather than crossing.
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

function grownLength(current:number, room:number):number {
  return current >= MIN_TOUCH_TARGET ? current : Math.min(MIN_TOUCH_TARGET, current + (2 * room));
}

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

// Measured after the widening above: a box that grew sideways now stands beside neighbours the fit put it clear of.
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

// Centred on the box it grows out of, so the painted entry and the target aimed at it stay in the same place.
function centredOn(original:LegendHitBox, width:number, height:number):LegendHitBox {
  return {
    left: original.left - ((width - original.width) / 2),
    top: original.top - ((height - original.height) / 2),
    width,
    height,
  };
}

// The box as chart.js fitted it, unless the box still holds exactly the widening written last time, in which
// case the legend was not fitted again and that widening's original is the one to measure from.
function fittedBoxes(boxes:LegendHitBox[], previous:BoxGeometry[]):LegendHitBox[] {
  return boxes.map((box, index) => {
    const last = previous[index];

    return last !== undefined && sameGeometry(box, last.widened) ? copyOf(last.original) : copyOf(box);
  });
}

export const LegendTouchTargetsPlugin:Plugin = {
  id: 'legend-touch-targets',

  // After the update, where the boxes hold their final place and nothing has been drawn from them yet: the
  // legend plugin places them in its own afterUpdate, and chart.js notifies plugins in the order they registered.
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
