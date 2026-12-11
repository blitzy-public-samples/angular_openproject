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

import {
  Chart, ChartMeta, Element, InteractionItem, Interaction, InteractionModeFunction, Plugin,
} from 'chart.js';
import { getRelativePosition } from 'chart.js/helpers';

declare module 'chart.js' {
  interface InteractionModeMap {
    'series-at-x':InteractionModeFunction;
  }
}

const MODE = 'series-at-x';

// The built-in index mode reads the same array index from every dataset, which only lines up when they share
// their x values; series sampled at different rates must be matched by position, read in ascending x.
export function seriesAtX(chart:Chart, position:{ x:number }, useFinalPosition?:boolean):InteractionItem[] {
  const items:InteractionItem[] = [];

  chart.getSortedVisibleDatasetMetas().forEach((meta) => {
    const index = runningIndex(meta, position.x, useFinalPosition);

    if (index !== -1) {
      items.push({ element: meta.data[index], datasetIndex: meta.index, index });
    }
  });

  return items;
}

interface Placed {
  index:number;
  x:number;
  skip:boolean;
}

function placedAt(points:Element[], index:number, useFinalPosition?:boolean):Placed {
  const { x, skip } = points[index].getProps(['x', 'skip'], useFinalPosition) as { x:number, skip?:boolean };

  return { index, x, skip: skip === true };
}

function drawnFrom(points:Element[], from:number, step:number, useFinalPosition?:boolean):Placed|null {
  for (let index = from; index >= 0 && index < points.length; index += step) {
    const placed = placedAt(points, index, useFinalPosition);

    if (!placed.skip) {
      return placed;
    }
  }

  return null;
}

// The halving reads a midpoint's x without asking whether it is drawn, which it can because a gap keeps
// its place on the axis; that the order holds is not checked here, SeriesAtXPlugin refuses an unordered one.
function runningIndex(meta:ChartMeta, x:number, useFinalPosition?:boolean):number {
  const points = meta.data;
  let low = drawnFrom(points, 0, 1, useFinalPosition);
  let high = drawnFrom(points, points.length - 1, -1, useFinalPosition);

  if (!low || !high) {
    return -1;
  }

  // A series of one sample has no interval a cursor could be inside of, and the span test below would
  // leave its tooltip unreachable.
  if (points.length === 1) {
    return low.index;
  }

  if (x < low.x || x > high.x) {
    return -1;
  }

  while (high.index - low.index > 1) {
    const middle = placedAt(points, (low.index + high.index) >>> 1, useFinalPosition);

    if (middle.x <= x) {
      low = middle;
    } else {
      high = middle;
    }
  }

  const left = low.skip ? drawnFrom(points, low.index, -1, useFinalPosition) : low;
  const right = high.skip ? drawnFrom(points, high.index, 1, useFinalPosition) : high;

  if (!left || !right) {
    return (left ?? right)?.index ?? -1;
  }

  return x - left.x <= right.x - x ? left.index : right.index;
}

Interaction.modes[MODE] = (chart, event, _options, useFinalPosition) =>
  seriesAtX(chart, getRelativePosition(event, chart), useFinalPosition);

function usesSeriesAtX(chart:Chart):boolean {
  const options = chart.options;

  return [options.interaction?.mode, options.hover?.mode, options.plugins?.tooltip?.mode]
    .some((mode) => mode === MODE);
}

// chart.js writes `_sorted` while parsing, part way through an update, so the hooks before that one would
// see the metaset default and refuse every chart: this runs at the first moment the answer is knowable.
export const SeriesAtXPlugin:Plugin = {
  id: MODE,

  beforeDatasetsUpdate(chart:Chart) {
    if (!usesSeriesAtX(chart)) {
      return;
    }

    chart.data.datasets.forEach((_dataset, index) => {
      const meta = chart.getDatasetMeta(index);

      // eslint-disable-next-line no-underscore-dangle -- chart.js names it, and it is typed
      if (meta.data.length > 0 && !meta._sorted) {
        throw new Error(`The ${MODE} interaction mode needs every dataset ordered by x, and "${
          meta.label ?? index}" is not`);
      }
    });
  },
};

// Registered here with the mode, so the order enforcement and the interaction mode cannot be taken apart.
Chart.register(SeriesAtXPlugin);
