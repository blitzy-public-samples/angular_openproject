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
 * The keyboard path of the chart markup: the legend as buttons and the keys that walk the drawn points. Neither
 * export draws anything, and both use classes and words the application ships: no styling rule, no translation key.
 */

import { useCallback, useState } from 'react';
import type {
  FocusEvent, FocusEventHandler, KeyboardEventHandler, ReactElement, RefObject,
} from 'react';
import type { ActiveDataPoint, Chart } from 'chart.js';

export interface ChartSeriesToggle {
  label:string;

  shown:boolean;

  toggle:() => void;
}

export interface ChartControlsProps {
  label:string;

  toggles:ChartSeriesToggle[];
}

// Hidden from sight the group is still on the page: the class clips the buttons rather than removing
// them, so focus can enter, and the row wears the application's own inline toggle classes when it does.
const RESTING_CLASS = 'sr-only';
const FOCUSED_CLASS = 'd-flex flex-wrap form--field-inline-buttons-container spot-toggle';

const TOGGLE_CLASS = 'button form--field-inline-button spot-toggle--button';
const TOGGLE_ACTIVE_CLASS = `${TOGGLE_CLASS} -active`;

/**
 * The legend of a chart as buttons, for the reader who cannot press a swatch in the drawing, and
 * nothing at all for a chart whose legend offers nothing to toggle.
 */
export function ChartControls({ label, toggles }:ChartControlsProps):ReactElement|null {
  const [focused, setFocused] = useState(false);

  if (toggles.length === 0) {
    return null;
  }

  // Focus moving between two buttons blurs one and focuses the other, so the group must not collapse
  // on every blur: only a node outside it takes the group away.
  const handleBlur = (event:FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setFocused(false);
    }
  };

  return (
    <div
      role="group"
      aria-label={label}
      className={focused ? FOCUSED_CLASS : RESTING_CLASS}
      onFocus={() => {
        setFocused(true);
      }}
      onBlur={handleBlur}
    >
      {toggles.map((toggle, index) => (
        <button
          // Two series may be named alike, so the entry's place in the legend is part of its identity.
          key={`${toggle.label}-${index}`}
          type="button"
          className={toggle.shown ? TOGGLE_ACTIVE_CLASS : TOGGLE_CLASS}
          // The state of the series rather than of the press, so a reader knows what the press will do.
          aria-pressed={toggle.shown}
          onClick={toggle.toggle}
        >
          {toggle.label}
        </button>
      ))}
      {/* A live region inserted at the moment its words change is not announced, so this stays in the
          DOM in both states of the group and names the series still drawn after each press. */}
      <span className="sr-only" role="status" aria-live="polite">
        {toggles
          .filter((toggle) => toggle.shown)
          .map((toggle) => toggle.label)
          .join(' / ')}
      </span>
    </div>
  );
}

// One point as the payload holds it, before chart.js parses it: only an x is ever read, to pair series by.
type RawPoint = { x:unknown }|number|null|undefined;

type Walk = 'next'|'previous'|'first'|'last';

// ArrowDown and ArrowUp walk the points too, so the arrow cluster moves through the drawing, not the page.
function walkOf(key:string):Walk|undefined {
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return 'next';
    case 'ArrowLeft':
    case 'ArrowUp':
      return 'previous';
    case 'Home':
      return 'first';
    case 'End':
      return 'last';
    default:
      return undefined;
  }
}

function isObjectPoint(point:RawPoint):point is { x:unknown } {
  return typeof point === 'object' && point !== null;
}

// chart.js keeps the data it was handed and parses a copy, so these are the values the server sent.
function pointsOf(chart:Chart, datasetIndex:number):RawPoint[] {
  return chart.data.datasets[datasetIndex].data as unknown as RawPoint[];
}

function visibleDatasetIndices(chart:Chart):number[] {
  const visible:number[] = [];

  for (let index = 0; index < chart.data.datasets.length; index += 1) {
    if (chart.isDatasetVisible(index)) {
      visible.push(index);
    }
  }

  return visible;
}

// The series the walk counts its points in: the visible one holding the most, the only one that can
// offer every step.
function anchorOf(chart:Chart, visible:number[]):number|undefined {
  let anchor:number|undefined;
  let longest = 0;

  for (const datasetIndex of visible) {
    const count = pointsOf(chart, datasetIndex).length;

    if (count > longest) {
      anchor = datasetIndex;
      longest = count;
    }
  }

  return anchor;
}

// A step that would leave the series stops at its end rather than turning around; with no point active,
// forward starts at the first point and back at the last, which is the direction each key was pressed in.
function targetIndex(walk:Walk, current:number|undefined, last:number):number {
  if (walk === 'first') {
    return 0;
  }

  if (walk === 'last') {
    return last;
  }

  if (current === undefined) {
    return walk === 'next' ? 0 : last;
  }

  const from = Math.min(current, last);

  return walk === 'next' ? Math.min(from + 1, last) : Math.max(from - 1, 0);
}

// One point per series the drawing shows, at the instant the reader walked to: an object series is
// paired by its own raw x, a plain-value series keeps the walked index, clamped to the points it holds.
function activeElementsOf(chart:Chart, visible:number[], anchor:number, index:number):ActiveDataPoint[] {
  const anchorPoint = pointsOf(chart, anchor)[index];
  const elements:ActiveDataPoint[] = [];

  for (const datasetIndex of visible) {
    const points = pointsOf(chart, datasetIndex);

    if (points.length === 0) {
      continue;
    }

    if (!isObjectPoint(anchorPoint)) {
      elements.push({ datasetIndex, index: Math.min(index, points.length - 1) });
      continue;
    }

    const match = points.findIndex((point) => isObjectPoint(point) && point.x === anchorPoint.x);

    if (match !== -1) {
      elements.push({ datasetIndex, index: match });
    }
  }

  return elements;
}

function positionOf(chart:Chart, anchor:number, index:number):{ x:number, y:number } {
  const element = chart.getDatasetMeta(anchor).data[index] as unknown as { x?:number, y?:number }|undefined;

  if (element === undefined) {
    return { x: 0, y: 0 };
  }

  return { x: element.x ?? 0, y: element.y ?? 0 };
}

/**
 * The keys that walk a chart's drawn points, spread onto the component that draws it so that they land
 * on its canvas; a key the chart does not take is left to the page, so Escape still closes what surrounds it.
 */
export function useChartTooltipKeyboard(chart:RefObject<Chart|null>):{
  tabIndex:number;
  onKeyDown:KeyboardEventHandler<HTMLCanvasElement>;
  onBlur:FocusEventHandler<HTMLCanvasElement>;
} {
  // The one way a tooltip is taken off the drawing, shared by Escape and by the focus leaving the
  // canvas. A pointer hover that never focused the canvas never blurs, so its tooltip is untouched.
  const putTooltipAway = useCallback((instance:Chart):boolean => {
    const { tooltip } = instance;

    if (tooltip === undefined || tooltip.getActiveElements().length === 0) {
      return false;
    }

    tooltip.setActiveElements([], { x: 0, y: 0 });
    instance.update('none');

    return true;
  }, []);

  const onKeyDown = useCallback<KeyboardEventHandler<HTMLCanvasElement>>((event) => {
    // `react-chartjs-2` clears the ref with `undefined` as it unmounts the canvas.
    const instance = chart.current;

    if (!instance) {
      return;
    }

    const { tooltip } = instance;

    if (tooltip === undefined) {
      return;
    }

    if (event.key === 'Escape') {
      // With nothing to put away the key is left to the page, so Escape still closes what surrounds it.
      if (putTooltipAway(instance)) {
        event.preventDefault();
      }

      return;
    }

    const walk = walkOf(event.key);

    if (walk === undefined) {
      return;
    }

    const visible = visibleDatasetIndices(instance);
    const anchor = anchorOf(instance, visible);

    if (anchor === undefined) {
      return;
    }

    const current = tooltip.getActiveElements()[0]?.index;
    const target = targetIndex(walk, current, pointsOf(instance, anchor).length - 1);
    const position = positionOf(instance, anchor, target);

    // Taken before the walk is reported, so a key the chart handles never also scrolls the page.
    event.preventDefault();
    tooltip.setActiveElements(activeElementsOf(instance, visible, anchor, target), position);
    instance.update('none');
  }, [chart, putTooltipAway]);

  const onBlur = useCallback<FocusEventHandler<HTMLCanvasElement>>(() => {
    const instance = chart.current;

    if (!instance) {
      return;
    }

    putTooltipAway(instance);
  }, [chart, putTooltipAway]);

  return { tabIndex: 0, onKeyDown, onBlur };
}
