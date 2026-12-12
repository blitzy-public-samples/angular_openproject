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
import { TEAM_PLANNER_LAYOUT_CSS, TEAM_PLANNER_LAYOUT_STYLE_ID } from './teamPlannerLayoutStyles';

// The sheet the Team Planner host installs stands in for the Angular component's scoped sheet and the
// work package card sheet it carried, and the scoping it carries is what makes that trade safe: every
// rule reaches the React element and nothing reaches the Angular `opce-team-planner-view` element, which
// stays registered so the page can be moved back by one tag edit. Most cases read the exported text,
// because the text is the artefact that was copied and the two properties that matter -- its scope and
// its load-bearing declarations -- are properties of that text. The last one mounts the element instead,
// so the sheet is shown to reach the browser and not only to say the right thing.

const HOST_TAG = 'op-react-team-planner-view';
const ANGULAR_TAG = 'opce-team-planner-view';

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
 * The compiled sheet nests no rule inside another, so each `{` opens either a media block or a rule and
 * the prelude in front of it says which. A media block is recursed into, because what its rules have to
 * satisfy is the same scope requirement as the top-level ones.
 */
function styleRules(css:string, inMediaBlock = false):StyleRule[] {
  const rules:StyleRule[] = [];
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

const rules = styleRules(TEAM_PLANNER_LAYOUT_CSS);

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

describe('team planner layout stylesheet', () => {
  it('is installed under the documented element id', () => {
    expect(TEAM_PLANNER_LAYOUT_STYLE_ID).toBe('op-react-team-planner-view-layout');
  });

  it('scopes every rule to the React team planner element', () => {
    expect(rules.length).toBe(70);
    expect(unscopedSelectorsOf(rules)).toEqual([]);
  });

  it('carries no media block, as the component sheet it replaces carried none', () => {
    expect(rules.filter((rule) => rule.inMediaBlock)).toEqual([]);
    expect(TEAM_PLANNER_LAYOUT_CSS).not.toContain('@media');
  });

  it('names neither the Angular team planner element nor any other opce- element', () => {
    expect(TEAM_PLANNER_LAYOUT_CSS).not.toContain(ANGULAR_TAG);
    expect(rules.map((rule) => rule.selector).filter((selector) => selector.includes('opce-'))).toEqual([]);
  });

  it('gives the host element and its mount node the height of the page area', () => {
    const host = declarationsFor(HOST_TAG);
    const mountNode = declarationsFor(`${HOST_TAG} > div`);

    // An element no user-agent sheet knows is `display: inline` and has no box of its own.
    expect(host).toMatch(/display:\s*block/);
    expect(host).toMatch(/height:\s*100%/);
    expect(mountNode).toMatch(/height:\s*100%/);
  });

  it('lays the planner out in the grid its component sheet declared', () => {
    const planner = declarationsFor(`${HOST_TAG} .op-team-planner`);

    expect(planner).toMatch(/display:\s*grid/);
    expect(planner).toMatch(/grid-template-columns:\s*auto 1fr/);
    expect(planner).toMatch(/grid-template-rows:\s*55px 1fr/);
    expect(planner).toMatch(/height:\s*100%/);
    expect(planner).toMatch(/overflow:\s*hidden/);
  });

  it('keeps an assignee lane tall enough to hold its cards', () => {
    expect(declarationsFor(`${HOST_TAG} .fc-timeline-lane-frame`)).toMatch(/min-height:\s*88px/);
  });

  it('gives the assignee cell beside a lane the same floor, so the row cannot settle below the lane', () => {
    // FullCalendar sizes a row from the tallest `.fc-scrollgrid-sync-inner` it measures across the two
    // columns: the assignee cell on the left, the lane's events area on the right. The lane's floor is
    // declared on a node it does not measure, so the floor has to be declared on the measured node of
    // the assignee column as well, with the same value, or the row keeps the label's height while the
    // lane keeps its own.
    const laneFloor = /min-height:\s*(\d+px)/.exec(declarationsFor(`${HOST_TAG} .fc-timeline-lane-frame`))?.[1];
    const cellFloor = /min-height:\s*(\d+px)/
      .exec(declarationsFor(`${HOST_TAG} .fc-datagrid-body .fc-datagrid-cell-cushion`))?.[1];

    expect(laneFloor).toBe('88px');
    expect(cellFloor).toBe(laneFloor);
  });

  it('holds the height the settled header takes while a lane has no principal to draw', () => {
    // The placeholder a lane shows before its assignees are read: the settled `.tp-assignee` is 36px
    // tall at every breakpoint, so the box that stands in for it takes the same height.
    const placeholder = declarationsFor(`${HOST_TAG} .op-team-planner--assignee-loading-skeleton`);

    expect(placeholder).toMatch(/height:\s*36px/);
    expect(placeholder).toMatch(/overflow:\s*hidden/);
  });

  it('carries the work package card block the planner draws its cards with', () => {
    const card = declarationsFor(`${HOST_TAG} .op-wp-single-card`);

    expect(card).toMatch(/display:\s*flex/);
    expect(card).toMatch(/background:\s*var\(--op-wp-single-card-bg-color\)/);
  });

  it('places the card status pill in the status area of the card grid', () => {
    // The inline card's grid names a `status` area in its first column, which the pill fills; without
    // the area declared the pill would be the fourth child of a five-column row and push the id and
    // the project's name off the card.
    const baseline = declarationsFor(`${HOST_TAG} .op-wp-single-card--content-status-baseline`);

    expect(baseline).toMatch(/grid-area:\s*status/);
    expect(baseline).toMatch(/margin-right:\s*5px/);
    expect(baseline).toMatch(/max-width:\s*6\.5rem/);
    expect(baseline).toMatch(/display:\s*flex/);
  });

  it('clips the pill to the width its baseline allows', () => {
    const status = declarationsFor(`${HOST_TAG} .op-wp-single-card--content-status`);

    expect(status).toMatch(/overflow:\s*hidden/);
  });

  it('paints the status button from the design tokens the work package button sheet used', () => {
    const button = declarationsFor(`${HOST_TAG} .op-wp-status-button--button`);

    // The colour pair is a custom property in the sheet it was copied from, and stays one here: no
    // literal colour enters this file. `@include text-shortener(false)` is the four declarations below
    // without `white-space`, which the label inside the button carries instead.
    expect(button).toMatch(/background-color:\s*var\(--label-orange-bgColor-active\)/);
    expect(button).toMatch(/border:\s*1px solid var\(--label-orange-fgColor-rest\)/);
    expect(button).toMatch(/color:\s*var\(--body-font-color\)/);
    expect(button).toMatch(/overflow:\s*hidden/);
    expect(button).toMatch(/text-overflow:\s*ellipsis/);
    expect(button).toMatch(/padding:\s*5px/);
    expect(button).toMatch(/margin-bottom:\s*0/);
    expect(button).toMatch(/max-width:\s*100%/);
    expect(button).toMatch(/display:\s*flex/);
    expect(button).not.toMatch(/white-space/);
  });

  it('shortens the status name inside the pill rather than letting it widen the card', () => {
    const label = declarationsFor(`${HOST_TAG} .op-wp-status-button--text`);

    // `@include text-shortener`, with its default `$oneline: true`, so a long status name ellipsises.
    expect(label).toMatch(/overflow:\s*hidden/);
    expect(label).toMatch(/text-overflow:\s*ellipsis/);
    expect(label).toMatch(/white-space:\s*nowrap/);
  });

  it('draws the pill at the small size the card asks for, so it fits the card first row', () => {
    const small = declarationsFor(`${HOST_TAG} .op-wp-status-button_small .op-wp-status-button--button`);

    // 16px is the height of the row the id and the project's name share, so the pill fills that row
    // instead of growing the card it sits in.
    expect(small).toMatch(/height:\s*16px/);
    expect(small).toMatch(/line-height:\s*16px/);
    expect(small).toMatch(/font-size:\s*12px/);
    expect(small).toMatch(/padding:\s*0 5px/);
    expect(small).toMatch(/margin-right:\s*0/);
  });

  it('carries the add-existing pane states its component sheet declared', () => {
    const loading = declarationsFor(`${HOST_TAG} .op-add-existing-pane--loading`);
    const dragging = declarationsFor(`${HOST_TAG} .op-add-existing-pane--wp_dragging`);
    const results = declarationsFor(`${HOST_TAG} .op-add-existing-pane--results`);
    const thumb = declarationsFor(`${HOST_TAG} .op-add-existing-pane--results::-webkit-scrollbar-thumb`);

    // The box a search in flight shows, and the source card of a drag: the two states the pane's own
    // sheet drew and that a React mount would otherwise lose.
    expect(loading).toMatch(/height:\s*85px/);
    expect(loading).toMatch(/padding:\s*8px 16px/);
    expect(loading).toMatch(/background:\s*white/);
    expect(loading).toMatch(/border-radius:\s*5px/);
    expect(dragging).toMatch(/opacity:\s*0\.2/);

    // `@include styled-scroll-bar`, expanded: the results list scrolls with the styled bar the replaced
    // pane gave it.
    expect(results).toMatch(/overflow:\s*auto/);
    expect(results).toMatch(/scrollbar-width:\s*thin/);
    expect(thumb).toMatch(/background:\s*#DDDDDD/);
    expect(declarationsFor(`${HOST_TAG} .op-add-existing-pane--results::-webkit-scrollbar`))
      .toMatch(/width:\s*10px/);
  });

  it('applies those declarations to a mounted element in this browser', () => {
    // The point of installing the sheet rather than shipping it globally is that the rules reach a
    // custom element the browser knows nothing about, so the last case of this file measures the
    // element instead of reading the text.
    const style = document.createElement('style');
    const host = document.createElement(HOST_TAG);
    const mountNode = document.createElement('div');
    const planner = document.createElement('div');
    const lane = document.createElement('div');
    const datagridBody = document.createElement('div');
    const assigneeCell = document.createElement('div');
    const placeholder = document.createElement('div');

    style.id = TEAM_PLANNER_LAYOUT_STYLE_ID;
    style.textContent = TEAM_PLANNER_LAYOUT_CSS;
    planner.className = 'op-team-planner';
    lane.className = 'fc-timeline-lane-frame';
    datagridBody.className = 'fc-datagrid-body';
    placeholder.className = 'op-team-planner--assignee-loading-skeleton';
    assigneeCell.className = 'fc-datagrid-cell-cushion';
    assigneeCell.append(placeholder);
    datagridBody.append(assigneeCell);
    mountNode.append(planner);
    planner.append(lane, datagridBody);
    host.append(mountNode);

    document.head.append(style);
    document.body.append(host);

    try {
      expect(getComputedStyle(host).display).toBe('block');
      expect(getComputedStyle(planner).display).toBe('grid');

      // The header row the sheet declares, above the timeline row the page's height fills.
      const gridRows = getComputedStyle(planner).gridTemplateRows.split(' ');

      expect(gridRows).toHaveLength(2);
      expect(gridRows[0]).toBe('55px');

      // The state the missing rules produced: a card lane collapsed onto its own content.
      expect(getComputedStyle(lane).minHeight).toBe('88px');

      // The two columns a row's height is measured from: the lane's floor and the assignee cell's, the
      // same value, so a row cannot settle at the label's height while its lane keeps the floor.
      expect(getComputedStyle(assigneeCell).minHeight).toBe('88px');
      expect(assigneeCell.offsetHeight).toBe(88);

      // The box that stands in for the header before its principal is read takes the header's height.
      expect(getComputedStyle(placeholder).height).toBe('36px');
    } finally {
      host.remove();
      style.remove();
    }
  });
});
