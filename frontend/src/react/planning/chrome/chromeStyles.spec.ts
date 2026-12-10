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
import { PAGE_CHROME_CSS, PAGE_CHROME_STYLE_ID } from './chromeStyles';

// The chrome sheet stands in for the Angular breadcrumb component's scoped stylesheet, and two properties
// decide whether that trade is safe: every rule reaches a React planning element and none reaches the
// Angular `opce-*` element the page can be moved back to by one tag edit, and the declarations are the
// ones that make the ported `<ol>` a horizontal strip of crumbs separated by a rule rather than a numbered
// vertical list. Most cases read the exported text, which is the artefact that was copied; the last one
// measures a mounted breadcrumb in this browser, so the sheet is shown to do what it says rather than only
// to say it.

const HOST_TAGS = ['op-react-calendar-view', 'op-react-team-planner-view'];

/** One rule of the sheet: a selector list entry, its declarations and whether a media block wraps it. */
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
 * Every rule of the sheet, with the rules of a media block reported as such.
 *
 * The compiled sheet nests no rule inside another, so each `{` opens either a media block or a rule and
 * the prelude in front of it says which. A media block is recursed into, because its rules have to satisfy
 * the same scope requirement as the top-level ones.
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

const rules = styleRules(PAGE_CHROME_CSS);

/**
 * The declared properties of one rule, as the sheet writes them.
 */
function declarationsFor(selector:string):string {
  const rule = rules.find((candidate) => candidate.selector === selector);

  expect(rule, `the sheet declares no rule for "${selector}"`).toBeDefined();

  return rule?.declarations ?? '';
}

/**
 * The selectors of a set of rules that reach neither React planning element.
 */
function unscopedSelectorsOf(subset:StyleRule[]):string[] {
  return subset
    .map((rule) => rule.selector)
    .filter((selector) => !HOST_TAGS.some((tag) => selector.startsWith(`${tag} `)));
}

describe('planning chrome stylesheet', () => {
  it('is installed under the documented element id', () => {
    expect(PAGE_CHROME_STYLE_ID).toBe('op-react-planning-chrome');
  });

  it('scopes every rule to one of the two React planning elements, media blocks included', () => {
    const topLevel = rules.filter((rule) => !rule.inMediaBlock);
    const inMedia = rules.filter((rule) => rule.inMediaBlock);

    // The two views share the sheet, so each declaration is written once per element rather than once for
    // both: nine rules outside the mobile block and two inside it, for each element.
    expect(topLevel.length).toBe(18);
    expect(inMedia.length).toBe(4);
    expect(unscopedSelectorsOf(topLevel)).toEqual([]);
    expect(unscopedSelectorsOf(inMedia)).toEqual([]);
    HOST_TAGS.forEach((tag) => {
      expect(rules.filter((rule) => rule.selector.startsWith(`${tag} `)).length).toBe(11);
    });
  });

  it('names neither the Angular calendar element nor the Angular planner element', () => {
    expect(PAGE_CHROME_CSS).not.toContain('opce-calendar-view');
    expect(PAGE_CHROME_CSS).not.toContain('opce-team-planner-view');
  });

  it('lays the crumbs out inline instead of leaving them as a list of blocks', () => {
    HOST_TAGS.forEach((tag) => {
      const item = declarationsFor(`${tag} .op-breadcrumbs .op-breadcrumbs--item`);
      const list = declarationsFor(`${tag} .op-breadcrumbs .op-breadcrumbs--items`);

      // The two declarations whose absence produced the reported defect: the user agent's marker and its
      // block layout.
      expect(item).toMatch(/display:\s*inline-block/);
      expect(item).toMatch(/list-style:\s*none/);
      expect(item).toMatch(/margin-left:\s*0/);
      expect(list).toMatch(/margin-left:\s*0/);
    });
  });

  it('draws the separator after every crumb but the last', () => {
    HOST_TAGS.forEach((tag) => {
      const separator = declarationsFor(`${tag} .op-breadcrumbs .op-breadcrumbs--item:after`);
      const lastCrumb = declarationsFor(`${tag} .op-breadcrumbs .op-breadcrumbs--item:last-child:after`);

      expect(separator).toMatch(/border-right:\s*0\.1em solid var\(--borderColor-neutral-emphasis\)/);
      expect(separator).toMatch(/content:\s*""/);
      expect(separator).toMatch(/display:\s*inline-block/);
      expect(separator).toMatch(/height:\s*0\.8em/);
      expect(separator).toMatch(/margin:\s*0 0\.5em/);
      expect(separator).toMatch(/transform:\s*rotate\(15deg\) translateY\(0\.0625em\)/);
      expect(lastCrumb).toMatch(/content:\s*none/);
    });
  });

  it('keeps the remaining declarations the component sheet made', () => {
    HOST_TAGS.forEach((tag) => {
      expect(declarationsFor(`${tag} .op-breadcrumbs`)).toMatch(/line-height:\s*var\(--control-small-size\)/);
      expect(declarationsFor(`${tag} .op-breadcrumbs .Truncate > .Truncate-text`))
        .toMatch(/max-width:\s*200px/);
      expect(declarationsFor(`${tag} .op-breadcrumbs .op-breadcrumbs--section`))
        .toMatch(/font-weight:\s*normal/);
      expect(declarationsFor(`${tag} .op-breadcrumbs .op-breadcrumbs--current`))
        .toMatch(/text-decoration:\s*none/);
      expect(declarationsFor(`${tag} .op-breadcrumbs .op-breadcrumbs--current`)).toMatch(/color:\s*inherit/);
      expect(declarationsFor(`${tag} .op-breadcrumbs .op-breadcrumbs--text`))
        .toMatch(/text-decoration:\s*none/);
    });
  });

  it('resolves the sass breakpoint the mobile block is written against', () => {
    expect(PAGE_CHROME_CSS).toContain('@media (max-width: 543px)');

    HOST_TAGS.forEach((tag) => {
      expect(declarationsFor(`${tag} .op-breadcrumbs .op-breadcrumbs--mobile`))
        .toMatch(/display:\s*flex/);
      expect(declarationsFor(`${tag} .op-breadcrumbs .op-breadcrumbs--back`))
        .toMatch(/color:\s*var\(--fgColor-muted\)/);
      expect(declarationsFor(`${tag} .op-breadcrumbs .op-breadcrumbs--back`)).toMatch(/gap:\s*0\.5rem/);
    });
  });

  it('styles a mounted breadcrumb inline, with a separator, in this browser', () => {
    const style = document.createElement('style');
    const host = document.createElement(HOST_TAGS[0]);
    const breadcrumbs = document.createElement('div');
    const list = document.createElement('ol');
    const first = document.createElement('li');
    const last = document.createElement('li');

    style.id = PAGE_CHROME_STYLE_ID;
    style.textContent = PAGE_CHROME_CSS;
    breadcrumbs.className = 'op-breadcrumbs';
    list.className = 'op-breadcrumbs--items';
    first.className = 'op-breadcrumbs--item';
    last.className = 'op-breadcrumbs--item';
    first.textContent = 'Project';
    last.textContent = 'Calendar';
    list.append(first, last);
    breadcrumbs.append(list);
    host.append(breadcrumbs);

    // The separator's colour is the Primer border token the page's own stylesheet supplies; this sheet
    // only refers to it, so the case defines it. Without a value the shorthand is invalid at
    // computed-value time and the divider would not be there to read.
    host.style.setProperty('--borderColor-neutral-emphasis', '#c0c0c0');

    document.head.append(style);
    document.body.append(host);

    try {
      // The defect the sheet repairs: without these rules each crumb kept the user agent's marker and
      // stacked as a block of its own.
      expect(getComputedStyle(first).listStyleType).toBe('none');
      expect(getComputedStyle(first).display).toBe('inline-block');
      expect(getComputedStyle(last).display).toBe('inline-block');

      const separator = getComputedStyle(first, '::after');

      expect(separator.content).toBe('""');
      expect(separator.borderRightStyle).toBe('solid');
      // The empty generated box is the divider itself, so it has to have a width to be drawn.
      expect(Number.parseFloat(separator.borderRightWidth)).toBeGreaterThan(0);

      // The last crumb names the page the user is on, and the strip ends there.
      expect(getComputedStyle(last, '::after').content).toBe('none');
    } finally {
      host.remove();
      style.remove();
    }
  });
});
