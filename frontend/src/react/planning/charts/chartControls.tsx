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

// The keyboard path of the chart markup: the legend toggles the drawing offers a pointer, and the
// points a cursor reaches, given keys that can be pressed instead.
//
// Neither export draws anything. A chart keeps its own canvas, its role and its aria label, so
// these add only the controls that stand beside it and the keys that are spread onto that canvas.
// The resting look of the drawing therefore stays what it was: the controls carry the chart's own
// words, they are hidden from sight until a reader reaches them, and they wear classes the
// application already ships, so no styling rule and no translation key is added here.

import { useCallback, useState } from 'react';
import type {
  FocusEvent, FocusEventHandler, KeyboardEventHandler, ReactElement, RefObject,
} from 'react';
import type { ActiveDataPoint, Chart } from 'chart.js';

// The words a control carries are the chart's own: the payload's text for a series the server
// named, or the translated key for one the chart added. Nothing here chooses a label, which is why
// a control and the legend entry it stands for always name the same series the same way.
export interface ChartSeriesToggle {
  /** The label the chart draws this series with, as its legend reads it. */
  label:string;

  /** Whether the series is drawn at the moment, which is the state the control reports. */
  shown:boolean;

  /** What pressing the control does: what pressing the legend entry it stands for does. */
  toggle:() => void;
}

/**
 * The controls standing beside a chart: the name the chart gives itself, which names the group
 * they form as well, and one toggle per series the chart's legend offers.
 */
export interface ChartControlsProps {
  /** The chart's own accessible name, read as the name of the group of controls. */
  label:string;

  /** The legend's entries, in the order the legend reads them. */
  toggles:ChartSeriesToggle[];
}

// The two states of the group. Hidden from sight it is still reachable and still read out, which is
// what leaves the drawing's look untouched while giving the controls a real keyboard path: the
// class clips the buttons rather than removing them from the page, so focus can enter, and the
// group appears as the application's own row of buttons the moment focus arrives.
//
// Shown, it wears the classes of the application's inline toggle control -- the segmented button row
// the chrome's own toggles are built from -- so a control that a keyboard reader reaches looks like a
// control and not like a bare element of the browser.
const RESTING_CLASS = 'sr-only';
const FOCUSED_CLASS = 'd-flex flex-wrap form--field-inline-buttons-container spot-toggle';

// One control of that row. The pressed series carries the row's active modifier, which is how the
// application paints a toggle that is on.
const TOGGLE_CLASS = 'button form--field-inline-button spot-toggle--button';
const TOGGLE_ACTIVE_CLASS = `${TOGGLE_CLASS} -active`;

/**
 * The legend of a chart as buttons, for the reader who cannot press a swatch in the drawing.
 *
 * The group is hidden while nothing in it holds focus, so a chart looks exactly as it did before
 * the controls existed; tabbing onto it brings it into view, and leaving it puts it away again.
 * Nothing is rendered at all for a chart whose legend offers no toggle, so a chart without one is
 * not left with an empty group.
 */
export function ChartControls({ label, toggles }:ChartControlsProps):ReactElement|null {
  const [focused, setFocused] = useState(false);

  // A chart whose legend offers nothing to toggle has no controls: what a reader can do to the
  // drawing is what it already does.
  if (toggles.length === 0) {
    return null;
  }

  // Focus moving from one button of the group to the next blurs the button it leaves and focuses
  // the one it reaches, so a group that collapsed on every blur would flicker between the two and
  // lose the reader's place. `relatedTarget` names the node taking the focus, and only a node
  // outside the group -- the chart's canvas, another part of the page -- takes the group away.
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
          // A payload may name two series alike, which their labels alone cannot tell apart, so the
          // entry's place in the legend is part of its identity.
          key={`${toggle.label}-${index}`}
          type="button"
          className={toggle.shown ? TOGGLE_ACTIVE_CLASS : TOGGLE_CLASS}
          // The state of the series rather than of the press: the control reads as on while its
          // series is drawn and off while it is not, so a reader knows what the control will do
          // before pressing it, and pressing it again returns the series to where it was.
          aria-pressed={toggle.shown}
          onClick={toggle.toggle}
        >
          {toggle.label}
        </button>
      ))}
      {/* Pressing a control changes the drawing, and a change nothing announces is a change a reader
          who cannot see the canvas never learns of: this region names the series still drawn, so each
          press is reported to the assistive technology the reader is using. The words are the
          payload's own labels, which is what adds no translation key and keeps the announcement
          naming the series exactly as the legend and the button name it. It stays in the DOM in both
          the resting and the focused state of the group, because a live region inserted at the moment
          its words change is not announced. */}
      <span className="sr-only" role="status" aria-live="polite">
        {toggles
          .filter((toggle) => toggle.shown)
          .map((toggle) => toggle.label)
          .join(' / ')}
      </span>
    </div>
  );
}

// One point of a series as the payload holds it, before chart.js parses it: the sprint charts carry
// objects naming their own x, the velocity chart plain values placed by their label. Only an x is
// ever read, and only to pair one series' point with another's.
type RawPoint = { x:unknown }|number|null|undefined;

// The steps a key can ask for. A step is a move within one series, so it does not depend on how far
// apart the drawn points are, only on where the reader is among them.
type Walk = 'next'|'previous'|'first'|'last';

// The keys whose press is taken by the chart. ArrowDown and ArrowUp walk the points the way
// ArrowRight and ArrowLeft do, so that a reader who expects the arrow cluster to move through a
// drawing is not sent to the end of the document instead.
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

// A point that names its own x. A plain value has no x of its own -- its place on the axis is its
// index in the series -- and a gap holds a place without a value, so neither can be paired by x.
function isObjectPoint(point:RawPoint):point is { x:unknown } {
  return typeof point === 'object' && point !== null;
}

// The points a dataset holds, as the payload wrote them. chart.js keeps the data it was handed and
// parses a copy, so these are the values the server sent rather than the ones it drew.
function pointsOf(chart:Chart, datasetIndex:number):RawPoint[] {
  return chart.data.datasets[datasetIndex].data as unknown as RawPoint[];
}

// The datasets the drawing shows. A legend toggle turns a series off without taking it out of the
// chart, so a dataset that is not drawn is still listed and has to be asked about.
function visibleDatasetIndices(chart:Chart):number[] {
  const visible:number[] = [];

  for (let index = 0; index < chart.data.datasets.length; index += 1) {
    if (chart.isDatasetVisible(index)) {
      visible.push(index);
    }
  }

  return visible;
}

// The series the walk counts its points in: the visible one holding the most of them. Two series
// sampled at the same rate hold as many as each other and either serves; where one is sampled every
// hour and another once a day, only the hourly one can offer every step, so the steps are counted in
// it. A chart whose visible series hold no point at all has nowhere to walk.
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

// Where a step lands, given the point the reader is on. A step that would leave the series stops at
// its end rather than turning around, so that the last point is the last point however many times a
// reader presses on. With no point active at all, one step forward starts at the first point and one
// step back starts at the last, which is the direction each key was pressed in.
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

// The points the tooltip is told are active: one per series the drawing shows, at the instant the
// reader has walked to.
//
// A series of object points is paired by its own raw x, which is what puts a guideline sampled once
// a day beside an hourly remaining line at the same moment, and which leaves a series without that
// moment out of the tooltip rather than reporting it at a point it does not have. A series of plain
// values has no x to be paired by, so it keeps the place the reader walked to, clamped to the points
// it does hold: the velocity chart's bars all stand at the same labels, and a shorter series reads
// its last one.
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

// Where the tooltip is placed: the anchor's own element in the drawing. A chart whose point has not
// been drawn yet has no pixel to report, and the tooltip is placed at the origin rather than where
// the previous point used to be.
function positionOf(chart:Chart, anchor:number, index:number):{ x:number, y:number } {
  const element = chart.getDatasetMeta(anchor).data[index] as unknown as { x?:number, y?:number }|undefined;

  if (element === undefined) {
    return { x: 0, y: 0 };
  }

  return { x: element.x ?? 0, y: element.y ?? 0 };
}

/**
 * The keys that walk a chart's drawn points, the focus the walk needs to be reachable, and the
 * putting away of what the walk left on the drawing.
 *
 * The result is spread onto the component that draws the chart, whose extra props land on the
 * canvas: the canvas becomes focusable for it, and reports the same points a cursor would, so the
 * tooltip says what a pointer would have shown. The canvas's role and its name stay with the chart,
 * which is why nothing here renders or sets them.
 *
 * A key the chart does not take is left to the page, so that arrow keys still scroll and Escape
 * still closes whatever surrounds the chart.
 */
export function useChartTooltipKeyboard(chart:RefObject<Chart|null>):{
  tabIndex:number;
  onKeyDown:KeyboardEventHandler<HTMLCanvasElement>;
  onBlur:FocusEventHandler<HTMLCanvasElement>;
} {
  // The one way a tooltip is taken off the drawing, shared by the key that dismisses it and by the
  // focus leaving the canvas: a reader who tabs out of the drawing must not be left with a tooltip
  // hanging over it, which would be a value reported for a point nothing has the focus on any more.
  // A pointer hover that never focused the canvas is untouched by this, because the canvas it hovers
  // never holds the focus and so never blurs.
  const putTooltipAway = useCallback((instance:Chart):boolean => {
    // No tooltip is drawn without the plugin that draws it, and a chart that has none has nothing to
    // put away.
    const { tooltip } = instance;

    if (tooltip === undefined || tooltip.getActiveElements().length === 0) {
      return false;
    }

    tooltip.setActiveElements([], { x: 0, y: 0 });
    instance.update('none');

    return true;
  }, []);

  const onKeyDown = useCallback<KeyboardEventHandler<HTMLCanvasElement>>((event) => {
    // `react-chartjs-2` clears the ref with `undefined` as it unmounts the canvas, so an instance
    // that is not there is either `null` or absent, and neither can be told anything.
    const instance = chart.current;

    if (!instance) {
      return;
    }

    // No tooltip is drawn without the plugin that draws it, and a chart that has none has nothing
    // for these keys to report.
    const { tooltip } = instance;

    if (tooltip === undefined) {
      return;
    }

    if (event.key === 'Escape') {
      // Only a shown tooltip is put away. With nothing to put away the key is left to the page, so
      // that Escape still closes the dialog or the dropdown a reader may have the chart inside.
      if (putTooltipAway(instance)) {
        event.preventDefault();
      }

      return;
    }

    // A key that walks nothing is left to the page, which is what keeps the other keys a control on
    // the page still binds working while the canvas holds the focus.
    const walk = walkOf(event.key);

    if (walk === undefined) {
      return;
    }

    const visible = visibleDatasetIndices(instance);
    const anchor = anchorOf(instance, visible);

    // A chart showing nothing, or one whose series hold no point, has nowhere to walk.
    if (anchor === undefined) {
      return;
    }

    // The point the reader is on is the one the tooltip reports first, which is the anchor's own
    // whenever the anchor is the first series the drawing shows.
    const current = tooltip.getActiveElements()[0]?.index;
    const target = targetIndex(walk, current, pointsOf(instance, anchor).length - 1);
    const position = positionOf(instance, anchor, target);

    // Taken before the walk is reported, so that a key the chart handles never also scrolls the
    // page or moves the caret somewhere else.
    event.preventDefault();
    tooltip.setActiveElements(activeElementsOf(instance, visible, anchor, target), position);
    instance.update('none');
  }, [chart, putTooltipAway]);

  // A keyboard reader who tabs on out of the drawing leaves the point they walked to behind them, and
  // a tooltip left standing over a chart nothing holds the focus on reads as a value of the page rather
  // than of the point that was being read. Nothing else is touched: a canvas a pointer hovered without
  // ever focusing it never blurs, so the mouse's tooltip is left exactly as it was.
  const onBlur = useCallback<FocusEventHandler<HTMLCanvasElement>>(() => {
    const instance = chart.current;

    if (!instance) {
      return;
    }

    putTooltipAway(instance);
  }, [chart, putTooltipAway]);

  // Focusable, since the walk is only reachable from the keyboard, and zero rather than any other
  // place in the tab order: the canvas is read in the order it stands among the page's controls.
  return { tabIndex: 0, onKeyDown, onBlur };
}
