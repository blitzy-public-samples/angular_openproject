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

import { describe, expect, it } from 'vitest';
import { CALENDAR_LAYOUT_CSS, CALENDAR_LAYOUT_STYLE_ID } from './calendarLayoutStyles';

// The sheet the calendar host installs stands in for two Angular component sheets, and the scoping it
// carries is what makes that trade safe: every rule reaches the React element and nothing reaches the
// Angular `opce-calendar-view` element, which stays registered so the page can be moved back by one tag
// edit. Most cases read the exported text, because the text is the artefact that was copied and the two
// properties that matter -- its scope and its load-bearing declarations -- are properties of that text.
// The last one mounts the element instead, so the sheet is shown to reach the browser and not only to say
// the right thing.

const HOST_TAG = 'op-react-calendar-view';
const ANGULAR_TAG = 'opce-calendar-view';

/**
 * One rule of the sheet: a selector list entry, its declarations and whether a media block wraps it.
 */
interface StyleRule {
  readonly selector:string;
  readonly declarations:string;
  readonly inMediaBlock:boolean;
}

/**
 * The index of the brace that closes the block opened at `openIndex`.
 */
function matchingBraceIndex(css:string, openIndex:number):number {
  let depth = 0;

  for (let index = openIndex; index < css.length; index += 1) {
    if (css[index] === '{') {
      depth += 1;
    } else if (css[index] === '}') {
      depth -= 1;

      if (depth === 0) {
        return index;
      }
    }
  }

  throw new Error(`The rule opened at ${openIndex} is never closed.`);
}

/**
 * Every rule of a stylesheet, with the rules of a media block reported as such.
 *
 * The compiled sheets nest no rule inside another, so each `{` opens either a media block or a rule and
 * the prelude in front of it says which. A media block is recursed into, because what its rules have to
 * satisfy is the same scope requirement as the top-level ones. Comments are removed first: a comment in
 * front of a rule would otherwise be read as part of that rule's prelude, since the rules are found by
 * their braces.
 */
function styleRules(source:string, inMediaBlock = false):StyleRule[] {
  const rules:StyleRule[] = [];
  const css = source.replace(/\/\*[\s\S]*?\*\//g, '');
  let index = 0;

  while (index < css.length) {
    const openIndex = css.indexOf('{', index);

    if (openIndex === -1) {
      break;
    }

    const prelude = css.slice(index, openIndex).trim();
    const closeIndex = matchingBraceIndex(css, openIndex);
    const body = css.slice(openIndex + 1, closeIndex);

    if (prelude.startsWith('@')) {
      rules.push(...styleRules(body, true));
    } else {
      prelude.split(',').forEach((selector) => {
        rules.push({ selector: selector.trim(), declarations: body, inMediaBlock });
      });
    }

    index = closeIndex + 1;
  }

  return rules;
}

const rules = styleRules(CALENDAR_LAYOUT_CSS);

/**
 * The declared properties of one rule, as the sheet writes them.
 */
function declarationsFor(selector:string):string {
  const rule = rules.find((candidate) => candidate.selector === selector);

  expect(rule, `the sheet declares no rule for "${selector}"`).toBeDefined();

  return rule?.declarations ?? '';
}

/**
 * The selectors of a set of rules that do not reach the React element.
 */
function unscopedSelectorsOf(subset:StyleRule[]):string[] {
  return subset
    .map((rule) => rule.selector)
    .filter((selector) => !selector.startsWith(HOST_TAG));
}

describe('calendar layout stylesheet', () => {
  it('is installed under the documented element id', () => {
    expect(CALENDAR_LAYOUT_STYLE_ID).toBe('op-react-calendar-view-layout');
  });

  it('scopes every top-level rule to the React calendar element', () => {
    const topLevel = rules.filter((rule) => !rule.inMediaBlock);

    expect(topLevel.length).toBe(22);
    expect(unscopedSelectorsOf(topLevel)).toEqual([]);
  });

  it('scopes every rule inside the media blocks to the React calendar element', () => {
    const inMedia = rules.filter((rule) => rule.inMediaBlock);

    // The page container's narrow-screen rules are the reason the sheet carries media blocks at all.
    expect(inMedia.length).toBe(4);
    expect(unscopedSelectorsOf(inMedia)).toEqual([]);
  });

  it('draws the focus ring of an event outside the event, on the day cell behind it', () => {
    const ring = declarationsFor('op-react-calendar-view .fc-event:focus-visible');

    // The shared `:focus-visible` rule supplies the outline itself; only the offset that moves it off the
    // event's own fill is this sheet's, so the ring is never stated twice with two different colours.
    expect(ring).toMatch(/outline-offset:\s*2px/);
    expect(ring).not.toMatch(/outline-color|outline:/);
  });

  it('names neither the Angular calendar element nor any other opce- element', () => {
    expect(CALENDAR_LAYOUT_CSS).not.toContain(ANGULAR_TAG);
    expect(rules.map((rule) => rule.selector).filter((selector) => selector.includes('opce-'))).toEqual([]);
  });

  it('keeps the two breakpoints the page container was laid out at', () => {
    expect(CALENDAR_LAYOUT_CSS).toContain('@media only screen and (max-width: 543px)');
    expect(CALENDAR_LAYOUT_CSS).toContain('@media only screen and (max-width: 767px)');
  });

  it('gives the host element and its mount node the height of the page area', () => {
    const host = declarationsFor(HOST_TAG);
    const mountNode = declarationsFor(`${HOST_TAG} > div`);

    // An element no user-agent sheet knows is `display: inline` and has no box of its own.
    expect(host).toMatch(/display:\s*block/);
    expect(host).toMatch(/height:\s*100%/);
    expect(mountNode).toMatch(/height:\s*100%/);
  });

  it('keeps the calendar box measurable when nothing above it has a height', () => {
    const box = declarationsFor(`${HOST_TAG} .op-wp-calendar`);

    expect(box).toMatch(/height:\s*100%/);
    expect(box).toMatch(/min-height:\s*200px/);
  });

  it('lays the partitioned page out in the grid rows its container sheet declared', () => {
    const container = declarationsFor(`${HOST_TAG} .work-packages-partitioned-query-space--container`);

    expect(container).toMatch(/display:\s*grid/);
    expect(container).toMatch(/grid-template-rows:\s*auto auto auto minmax\(200px, 1fr\)/);
  });

  it('takes the loading skeleton out of the column flow so the grid does not jump when data arrives', () => {
    const skeleton = declarationsFor(`${HOST_TAG} .op-planning-loading-skeleton`);

    // The skeleton is rendered above the calendar area and removed when the load ends; in flow its rows
    // held the grid down and the grid jumped up by their height once the data arrived.
    expect(skeleton).toMatch(/position:\s*absolute/);
    expect(skeleton).toMatch(/inset:\s*0/);

    // The box it is sized against is the content column, which the sheet makes a containing block.
    expect(declarationsFor(`${HOST_TAG} .work-packages-partitioned-page--content-left`))
      .toMatch(/position:\s*relative/);

    // The grid's own `.fc-view-harness` is positioned, so the overlay has to be painted above it rather
    // than under it for the loading look to stay the one the page had.
    expect(skeleton).toMatch(/z-index:\s*1/);

    // Nothing else on the sheet writes to the skeleton, and no rule for it leaves the calendar element.
    expect(rules.map((rule) => rule.selector).filter((selector) => selector.includes('op-planning-loading-skeleton')))
      .toEqual([`${HOST_TAG} .op-planning-loading-skeleton`]);
  });

  it('applies those declarations to a mounted element in this browser', () => {
    // The point of installing the sheet rather than shipping it globally is that the rules reach a
    // custom element the browser knows nothing about, so the last case of this file measures the
    // element instead of reading the text.
    const style = document.createElement('style');
    const host = document.createElement(HOST_TAG);
    const mountNode = document.createElement('div');
    const container = document.createElement('div');
    const calendar = document.createElement('div');

    style.id = CALENDAR_LAYOUT_STYLE_ID;
    style.textContent = CALENDAR_LAYOUT_CSS;
    calendar.className = 'op-wp-calendar';
    container.className = 'work-packages-partitioned-query-space--container';
    mountNode.append(container);
    container.append(calendar);
    host.append(mountNode);

    document.head.append(style);
    document.body.append(host);

    try {
      expect(getComputedStyle(host).display).toBe('block');
      expect(getComputedStyle(container).display).toBe('grid');
      expect(getComputedStyle(calendar).minHeight).toBe('200px');

      // The state the missing rules produced: the calendar box measures zero and FullCalendar draws
      // nothing. Here it has a height to measure whatever the page above it resolves to.
      expect(Number.parseFloat(getComputedStyle(calendar).height)).toBeGreaterThanOrEqual(200);
    } finally {
      host.remove();
      style.remove();
    }
  });

  it('leaves a mounted grid in place while the loading skeleton is rendered above it', () => {
    // The first-load state: the skeleton and the grid are both rendered, the grid inside the content
    // column the skeleton overlays. What the case measures is that the skeleton holds no space of its
    // own, so the grid sits at the top of the column rather than below the skeleton's rows.
    const style = document.createElement('style');
    const host = document.createElement(HOST_TAG);
    const mountNode = document.createElement('div');
    const column = document.createElement('div');
    const skeleton = document.createElement('div');
    const skeletonRow = document.createElement('div');
    const calendar = document.createElement('div');
    const grid = document.createElement('div');

    style.id = CALENDAR_LAYOUT_STYLE_ID;
    style.textContent = CALENDAR_LAYOUT_CSS;
    column.className = 'work-packages-partitioned-page--content-left';
    skeleton.className = 'op-planning-loading-skeleton';
    skeletonRow.style.height = '150px';
    calendar.className = 'op-wp-calendar';
    grid.className = 'fc';
    skeleton.append(skeletonRow);
    calendar.append(grid);
    column.append(skeleton, calendar);
    mountNode.append(column);
    host.append(mountNode);

    document.head.append(style);
    document.body.append(host);

    try {
      const skeletonStyle = getComputedStyle(skeleton);

      expect(skeletonStyle.position).toBe('absolute');
      expect(skeletonStyle.zIndex).toBe('1');

      // Out of flow: the grid starts at the column's own top edge, and the skeleton's rows no longer
      // stand between the two. The defect was the grid starting 332px lower.
      expect(calendar.offsetTop).toBe(0);
      expect(skeleton.offsetTop).toBe(0);
      expect(skeleton.offsetHeight).toBeGreaterThanOrEqual(calendar.offsetHeight);
    } finally {
      host.remove();
      style.remove();
    }
  });
});
