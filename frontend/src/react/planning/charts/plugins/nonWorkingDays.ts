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
 * Draws non-working days as background bands, painted by hand: the intervals carry no data for chart.js.
 */

import {
  Animations, Chart, ChartType, Plugin, Scale,
} from 'chart.js';
import moment from 'moment-timezone';
import { getCSSVariable } from '../options.timeChart';

export interface NonWorkingInterval {
  from:string;
  to:string;
}

export interface NonWorkingDaysPluginOptions {
  intervals?:NonWorkingInterval[];
  zone?:string;
  // The pointless dataset standing in for the bands, whose visibility they follow. Without one
  // they are always shown, there being nothing to toggle them.
  datasetIndex?:number;
}

declare module 'chart.js' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- declaration merging needs the type parameter to match chart.js's declaration
  interface PluginOptionsByType<TType extends ChartType> {
    'non-working-days':NonWorkingDaysPluginOptions;
  }
}

export interface Band {
  left:number;
  width:number;
}

const SHOWN_OPACITY = 1;

// An interval covers whole days in the payload's zone and ends with its last day. Advancing by a day rather
// than 24 hours keeps a daylight-saving transition inside the band.
export function bandFor(interval:NonWorkingInterval, scale:Scale, zone:string):Band|null {
  const from = moment.tz(interval.from, 'YYYY-MM-DD', true, zone);
  const to = moment.tz(interval.to, 'YYYY-MM-DD', true, zone).add(1, 'day');

  if (!from.isValid() || !to.isValid()) {
    return null;
  }

  const left = Math.max(scale.getPixelForValue(from.valueOf()), scale.left);
  const right = Math.min(scale.getPixelForValue(to.valueOf()), scale.right);

  if (right <= left) {
    return null;
  }

  return { left, width: right - left };
}

// Exported for the stand-in dataset's legend color, and read on demand so a theme switch reaches the next draw.
export function nonWorkingDaysColor():string {
  return getCSSVariable('--bgColor-neutral-muted', '#818b981f');
}

function bandsShown(chart:Chart, options:NonWorkingDaysPluginOptions):boolean {
  return options.datasetIndex === undefined || chart.isDatasetVisible(options.datasetIndex);
}

interface BandsState {
  opacity:number;
  target:number;
}

const states = new WeakMap<Chart, BandsState>();

// A scriptable duration is not resolvable outside an element's context, so it counts as off rather than being guessed at.
function fadeDuration(chart:Chart):number {
  const animation = chart.options.animation;
  const duration = animation === false ? 0 : animation?.duration;

  return typeof duration === 'number' ? duration : 0;
}

function fade(chart:Chart, state:BandsState, opacity:number):void {
  state.target = opacity;

  new Animations(chart, {
    opacity: { type: 'number', easing: 'easeOutQuart', duration: fadeDuration(chart) },
  }).update(state, { opacity });
}

// A chart whose values are all negative puts the zero line at the top, where the area fill covers the whole plot.
function fillsThePlot(chart:Chart):boolean {
  const zero = chart.scales.y?.getPixelForValue(0);

  return zero !== undefined && zero <= chart.chartArea.top;
}

// `fill` is a line dataset's own property, so a dataset of any other type reads as filling nothing.
function fillingDatasetIndex(chart:Chart):number {
  return (chart.data?.datasets ?? []).findIndex((dataset) => Boolean((dataset as { fill?:unknown }).fill));
}

function drawnFillingDatasetIndex(chart:Chart):number {
  const index = fillingDatasetIndex(chart);

  return index === -1 || !chart.isDatasetVisible(index) ? -1 : index;
}

function paintBands(chart:Chart, options:NonWorkingDaysPluginOptions):void {
  const intervals = options?.intervals ?? [];
  const scale = chart.scales.x;

  if (intervals.length === 0 || !scale) {
    return;
  }

  const opacity = states.get(chart)?.opacity ?? 0;

  if (opacity <= 0) {
    return;
  }

  const { ctx, chartArea } = chart;

  ctx.save();
  ctx.fillStyle = nonWorkingDaysColor();
  ctx.globalAlpha = opacity;

  const zone = options.zone ?? moment.tz.guess();

  intervals.forEach((interval) => {
    const band = bandFor(interval, scale, zone);

    if (band) {
      ctx.fillRect(band.left, chartArea.top, band.width, chartArea.bottom - chartArea.top);
    }
  });

  ctx.restore();
}

export const NonWorkingDaysPlugin:Plugin = {
  id: 'non-working-days',

  // Toggling runs through an update, so the fade starts here and the draw only paints it.
  afterUpdate(chart:Chart, _args, options:NonWorkingDaysPluginOptions) {
    const target = bandsShown(chart, options) ? SHOWN_OPACITY : 0;
    const state = states.get(chart);

    if (!state) {
      states.set(chart, { opacity: target, target });
    } else if (state.target !== target) {
      fade(chart, state, target);
    }
  },

  // The ordinary chart: the bands are the background the datasets are drawn over.
  beforeDatasetsDraw(chart:Chart, _args, options:NonWorkingDaysPluginOptions) {
    if (fillsThePlot(chart)) {
      return;
    }

    paintBands(chart, options);
  },

  // The negative chart: the bands go over the area fill, and the datasets drawn after the filling one stay above them.
  afterDatasetDraw(chart:Chart, args, options:NonWorkingDaysPluginOptions) {
    if (fillsThePlot(chart) && args.index === drawnFillingDatasetIndex(chart)) {
      paintBands(chart, options);
    }
  },

  // A plot that fills with no filling dataset drawn, none existing or the one that does being switched off: the bands go in last.
  afterDatasetsDraw(chart:Chart, _args, options:NonWorkingDaysPluginOptions) {
    if (fillsThePlot(chart) && drawnFillingDatasetIndex(chart) === -1) {
      paintBands(chart, options);
    }
  },
};

export default NonWorkingDaysPlugin;
