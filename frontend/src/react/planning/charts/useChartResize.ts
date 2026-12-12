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
 * The size a chart is laid out for, kept in step with the box it fills.
 *
 * chart.js measures the element the canvas sits in once, as the instance is created, and afterwards only when
 * something tells it that box changed. A view rebuilt inside a live page -- which is what the error boundary
 * does when it lets a view come back, and what the no-results state does when a payload arrives -- creates its
 * canvas and its box in one commit, so the layout describes the box as it stood at that instant and the instance
 * keeps it for the rest of its life: the plot is laid out for a share of the box it is stretched over, its axis
 * labels crowded together, until an unrelated resize makes the library measure again. Measuring the box here,
 * once the instance exists and again whenever the box changes, is what makes a view that comes back draw at the
 * width it has.
 */

import { useCallback, useEffect, useRef } from 'react';
import type { RefObject } from 'react';

/** What this needs of a chart: the size it is laid out for, and the call that measures it again. */
export interface ResizableChart {
  readonly width:number;
  readonly height:number;
  resize():void;
}

// Half a pixel either way is the same box: the library lays out to a tenth of a pixel and a box is read in
// whole ones, so without a tolerance a rounding difference would be measured again on every commit.
const SAME_SIZE_IN_PX = 1;

/**
 * Keeps a chart laid out for the box the ref below is attached to.
 *
 * The returned function is the ref to put on that box rather than a handle to read later: the hook has to know
 * which node is sizing the drawing now, because the node itself is replaced whenever the view around it is.
 */
export function useChartResize(chart:RefObject<ResizableChart|null>):(element:HTMLElement|null) => void {
  // The box the observer watches, held beside the ref so the measuring step can read it.
  const boxRef = useRef<HTMLElement|null>(null);

  const observerRef = useRef<ResizeObserver|null>(null);

  /**
   * Measure the chart again for the box it fills, unless it is already laid out for it. The measurement is taken
   * by the library rather than handed on, so it reads the box exactly the way it did as the instance was made.
   */
  const fit = useCallback(() => {
    const instance = chart.current;
    const box = boxRef.current;

    // Between the departure of one box and the arrival of the next there is nothing to measure. Nor is there
    // for a box nothing has sized, which is a view that has not been laid out yet rather than one drawn wrong.
    if (instance === null || box === null) {
      return;
    }

    const width = box.clientWidth;
    const height = box.clientHeight;

    if (width === 0 || height === 0) {
      return;
    }

    if (Math.abs(instance.width - width) < SAME_SIZE_IN_PX && Math.abs(instance.height - height) < SAME_SIZE_IN_PX) {
      return;
    }

    instance.resize();
  }, [chart]);

  const watch = useCallback((box:HTMLElement|null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    boxRef.current = box;

    if (box === null) {
      return;
    }

    // The box the view now draws into, measured at once: this is the measurement a chart created for an older
    // box, or for a box that was not yet the one it fills, is missing.
    fit();

    // A browser without `ResizeObserver` keeps the measurement above; it simply cannot hear about a later one,
    // where a browser with it draws a chart that follows every change of its box.
    if (typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver(() => {
      fit();
    });

    observer.observe(box);
    observerRef.current = observer;
  }, [fit]);

  // After every commit rather than on the first alone: `react-chartjs-2` creates the instance in an effect of
  // its own, which runs before this one, so the earliest a chart can be measured from here is the commit that
  // mounted it -- and after that, any commit in which the instance was replaced by the view coming back.
  useEffect(() => {
    fit();
  });

  // The chart itself is released with the view; this releases what was watching the box, including the case
  // where the whole tree goes away and the ref below is never called with `null`.
  useEffect(() => () => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    boxRef.current = null;
  }, []);

  return watch;
}
