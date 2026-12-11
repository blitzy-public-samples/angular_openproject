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

// The chrome sheet stands in for three Angular component stylesheets -- the breadcrumb's, the project
// include's and the list inside it -- and two properties decide whether that trade is safe: every rule
// reaches a React planning element and none reaches the Angular `opce-*` element the page can be moved
// back to by one tag edit, and the declarations are the ones those sheets made, so the markup keeps its
// look without them: the ported `<ol>` is a horizontal strip of crumbs separated by a rule rather than a
// numbered vertical list, the include-projects trigger keeps the gap between its icon and its text, and
// the project list keeps its minimum height and the scrolling of its own root. Most cases read the
// exported text, which is the artefact that was copied; the mounted cases measure the sheet in this
// browser, so it is shown to do what it says rather than only to say it.

const HOST_TAGS = ['op-react-calendar-view', 'op-react-team-planner-view'];

/**
 * The project-include classes the replaced component sheets styled, each of which the sheet has to
 * declare for both view roots.
 */
const PROJECT_INCLUDE_CLASSES = [
  '.op-project-include--button',
  '.op-project-include--include-all',
  '.op-project-include--include-all-text',
  '.op-project-include--list',
  '.op-project-include-list',
];

/**
 * The toolbar-title selectors the sheet constrains, after one view root: the container the title sits in
 * and the two shapes the title itself is rendered as, the plain label and the editable field.
 */
const TOOLBAR_TITLE_SUFFIXES = [
  '.toolbar-title--container',
  '.toolbar .editable-toolbar-title--input',
  '.toolbar .editable-toolbar-title--fixed',
];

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
 * the same scope requirement as the top-level ones. Comments are removed first: a comment in front of a
 * rule would otherwise be read as part of that rule's prelude, since the rules are found by their braces.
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
    // both: nine breadcrumb rules, eleven project-include rules, the focus ring's two and the toolbar
    // title's three, outside the mobile block, and two breadcrumb rules inside it, for each element.
    expect(topLevel.length).toBe(50);
    expect(inMedia.length).toBe(4);
    expect(unscopedSelectorsOf(topLevel)).toEqual([]);
    expect(unscopedSelectorsOf(inMedia)).toEqual([]);
    HOST_TAGS.forEach((tag) => {
      expect(rules.filter((rule) => rule.selector.startsWith(`${tag} `)).length).toBe(27);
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

  it('reaches the project include from both React planning elements and neither Angular element', () => {
    const projectIncludeRules = rules.filter((rule) => rule.selector.includes('.op-project-include'));

    // Eleven rules per element: the five class rules, the scroller's own two, the scrollbar mixin's three
    // WebKit rules and the hover pair that reveals the thumb.
    expect(projectIncludeRules.length).toBe(22);
    expect(unscopedSelectorsOf(projectIncludeRules)).toEqual([]);

    HOST_TAGS.forEach((tag) => {
      const forTag = projectIncludeRules.filter((rule) => rule.selector.startsWith(`${tag} `));

      expect(forTag.length).toBe(11);
      PROJECT_INCLUDE_CLASSES.forEach((selector) => {
        expect(
          forTag.map((rule) => rule.selector),
          `the sheet declares no project-include rule for "${tag} ${selector}"`,
        ).toContain(`${tag} ${selector}`);
      });
    });

    expect(PAGE_CHROME_CSS).not.toContain('opce-');
  });

  it('carries the project-include declarations itself, so no page-wide stylesheet is needed', () => {
    HOST_TAGS.forEach((tag) => {
      expect(declarationsFor(`${tag} .op-project-include--button`))
        .toMatch(/gap:\s*var\(--base-size-8, 0\.5rem\)/);

      const includeAll = declarationsFor(`${tag} .op-project-include--include-all`);

      expect(includeAll).toMatch(/display:\s*flex/);
      expect(includeAll).toMatch(/align-items:\s*center/);
      expect(includeAll).toMatch(/cursor:\s*pointer/);

      const includeAllText = declarationsFor(`${tag} .op-project-include--include-all-text`);

      // The declaration the component sheet explains: a label padded by a pixel so it looks centred.
      expect(includeAllText).toMatch(/padding-top:\s*1px/);
      expect(includeAllText).toMatch(/margin-left:\s*var\(--base-size-8, 0\.5rem\)/);

      // The height that keeps the tooltip of a lone disabled item reachable.
      expect(declarationsFor(`${tag} .op-project-include--list`)).toMatch(/min-height:\s*9rem/);

      const list = declarationsFor(`${tag} .op-project-include-list`);

      expect(list).toMatch(/flex-shrink:\s*1/);
      expect(list).toMatch(/flex-basis:\s*100%/);

      // The root of the list is the scroller, styled by the mixin the component sheet imported.
      const scroller = `${tag} .op-project-include-list.op-project-include-list--root`;

      expect(declarationsFor(scroller)).toMatch(/overflow-y:\s*auto/);
      expect(declarationsFor(scroller)).toMatch(/scrollbar-color:\s*transparent transparent/);
      expect(declarationsFor(scroller)).toMatch(/scrollbar-width:\s*thin/);
      expect(declarationsFor(`${scroller}::-webkit-scrollbar`)).toMatch(/height:\s*10px/);
      expect(declarationsFor(`${scroller}::-webkit-scrollbar`)).toMatch(/width:\s*10px/);
      expect(declarationsFor(`${scroller}::-webkit-scrollbar-track`)).toMatch(/background:\s*transparent/);
      expect(declarationsFor(`${scroller}::-webkit-scrollbar-thumb`)).toMatch(/background:\s*#ddd/);
      expect(declarationsFor(`${scroller}::-webkit-scrollbar-thumb`)).toMatch(/visibility:\s*hidden/);

      // The thumb is only shown while the list is hovered, as the mixin had it.
      expect(declarationsFor(`${scroller}:hover`)).toMatch(/scrollbar-color:\s*#ddd transparent/);
      expect(declarationsFor(`${scroller}:hover::-webkit-scrollbar-thumb`)).toMatch(/visibility:\s*visible/);
    });
  });

  it('carries a focus-visible rule for the toolbar title and the FullCalendar buttons of both elements', () => {
    const FOCUSABLE_SUFFIXES = [
      '.toolbar .editable-toolbar-title--input:focus-visible',
      '.fc .fc-button:focus-visible',
    ];

    HOST_TAGS.forEach((tag) => {
      FOCUSABLE_SUFFIXES.forEach((suffix) => {
        const declarations = declarationsFor(`${tag} ${suffix}`);

        // The ring is the application's own (`@mixin focus`), never a value of this sheet's: the token
        // with the mixin's fallback, drawn inside the control's box.
        expect(declarations).toMatch(/outline:\s*var\(--focus-outline, 2px solid #0969da\)/);
        expect(declarations).toMatch(/outline-offset:\s*-2px/);
      });
    });
  });

  it('bounds the toolbar title so a long one cannot wrap the toolbar onto a second row', () => {
    HOST_TAGS.forEach((tag) => {
      const container = declarationsFor(`${tag} .toolbar-title--container`);

      // The declaration the container lacks: without it a flex item refuses to be narrower than the title
      // it holds, so the title's width is the row's floor rather than something the row can compress.
      expect(container).toMatch(/min-width:\s*0/);
      expect(container).toMatch(/max-width:\s*100%/);

      TOOLBAR_TITLE_SUFFIXES.slice(1).forEach((suffix) => {
        const title = declarationsFor(`${tag} ${suffix}`);

        // The title then keeps one line inside the box its container's share gives it, and the ellipsis the
        // field's own `ellipsis` class asks for has a box to show the rest of the text in.
        expect(title).toMatch(/max-width:\s*100%/);
        expect(title).toMatch(/white-space:\s*nowrap/);
        expect(title).toMatch(/overflow:\s*hidden/);
        expect(title).toMatch(/text-overflow:\s*ellipsis/);
      });
    });

    const titleRules = rules.filter((rule) => TOOLBAR_TITLE_SUFFIXES
      .some((suffix) => rule.selector.endsWith(suffix)));

    // Three rules per element, and none of them reaches past the two React elements the sheet is
    // installed under: the focus ring's own title rule ends in `:focus-visible` and is not counted here.
    expect(titleRules.length).toBe(6);
    expect(unscopedSelectorsOf(titleRules)).toEqual([]);
  });

  it('ellipsizes a long toolbar title on one line inside a mounted React element', () => {
    // The toolbar's own layout belongs to the page-wide bundle, which this runner does not load, so the two
    // rules that make the title the child of a wrapping flex row are reproduced here. What is under test is
    // the constraint on top of them, not the row itself.
    const pageRules = document.createElement('style');
    const sheet = document.createElement('style');
    const LONG_TITLE = 'A calendar view name far too long to share the row with the controls beside it';
    const SHORT_TITLE = 'Calendar';
    const TOOLBAR_WIDTH = 240;
    const mounted:HTMLElement[] = [];

    pageRules.textContent = '.toolbar { display: flex; flex-wrap: wrap; align-items: flex-start; } '
      + '.toolbar-title--container { display: flex; flex: 1; }';
    sheet.id = PAGE_CHROME_STYLE_ID;
    sheet.textContent = PAGE_CHROME_CSS;
    document.head.append(pageRules, sheet);

    /** A toolbar `TOOLBAR_WIDTH` wide holding one title and its controls, appended to `parent`. */
    const toolbarFor = (
      parent:HTMLElement,
      title:string,
    ):{ container:HTMLElement, label:HTMLElement, items:HTMLElement } => {
      const toolbar = document.createElement('div');
      const container = document.createElement('h2');
      const label = document.createElement('div');
      const items = document.createElement('ul');

      toolbar.className = 'toolbar';
      toolbar.style.width = `${TOOLBAR_WIDTH}px`;
      container.className = 'toolbar-title--container';
      label.className = 'editable-toolbar-title--fixed';
      label.textContent = title;
      items.className = 'toolbar-items';
      ['Include projects', 'Filter 0'].forEach((control) => {
        const item = document.createElement('li');
        const button = document.createElement('button');

        item.className = 'toolbar-item';
        button.type = 'button';
        button.textContent = control;
        item.append(button);
        items.append(item);
      });
      container.append(label);
      toolbar.append(container, items);
      parent.append(toolbar);

      return { container, label, items };
    };

    try {
      HOST_TAGS.forEach((tag) => {
        const host = document.createElement(tag);
        const long = toolbarFor(host, LONG_TITLE);
        const short = toolbarFor(host, SHORT_TITLE);

        mounted.push(host);
        document.body.append(host);

        // The container shrinks under the title's own width instead of holding the row open.
        expect(getComputedStyle(long.container).minWidth).toBe('0px');

        const labelStyle = getComputedStyle(long.label);

        expect(labelStyle.whiteSpace).toBe('nowrap');
        expect(labelStyle.overflowX).toBe('hidden');
        expect(labelStyle.textOverflow).toBe('ellipsis');

        // What those declarations buy: the title stays inside its container and on the one line, the text it
        // cannot show is clipped rather than laid out below the toolbar, and the controls keep the row the
        // title shares with them instead of being wrapped beneath it.
        expect(long.label.clientWidth).toBeLessThanOrEqual(long.container.clientWidth);
        expect(long.label.clientHeight).toBe(short.label.clientHeight);
        expect(long.label.scrollWidth).toBeGreaterThan(long.label.clientWidth);
        expect(long.items.offsetTop).toBe(long.container.offsetTop);
      });

      // The control: the same markup outside both elements, where only the page-wide stylesheets reach it.
      const control = document.createElement('div');

      mounted.push(control);
      document.body.append(control);

      const controlLong = toolbarFor(control, LONG_TITLE);
      const controlShort = toolbarFor(control, SHORT_TITLE);

      expect(getComputedStyle(controlLong.label).whiteSpace).toBe('normal');
      expect(controlLong.label.clientHeight).toBeGreaterThan(controlShort.label.clientHeight);
      expect(controlLong.label.scrollWidth).toBe(controlLong.label.clientWidth);
    } finally {
      mounted.forEach((element) => element.remove());
      pageRules.remove();
      sheet.remove();
    }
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

  it('styles a mounted project list from its React element and leaves the Angular element alone', () => {
    // The same markup is mounted three times: under the React calendar element this sheet serves, under
    // the Angular element the page falls back to by one tag edit, and outside both hosts as the control.
    // What separates the React mount's computed style from the control's is the whole point of scoping
    // the sheet: the replaced component's rules reach the React mount, which no Angular component
    // stylesheet does, and leave both of the others as the page-wide stylesheets alone draw them.
    const style = document.createElement('style');
    const reactHost = document.createElement(HOST_TAGS[0]);
    const angularHost = document.createElement('opce-calendar-view');
    const controlHost = document.createElement('div');
    const listFor = (host:HTMLElement):HTMLElement => {
      const list = document.createElement('div');

      list.className = 'spot-list op-project-include-list op-project-include-list--root op-project-include--list';
      host.append(list);

      return list;
    };
    const reactList = listFor(reactHost);
    const angularList = listFor(angularHost);
    const controlList = listFor(controlHost);

    style.id = PAGE_CHROME_STYLE_ID;
    style.textContent = PAGE_CHROME_CSS;
    document.head.append(style);
    document.body.append(reactHost, angularHost, controlHost);

    try {
      const reactStyle = getComputedStyle(reactList);
      const rootFontSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);

      // The list's minimum height (`9rem`) and its share of the dialog as a flex child.
      expect(Number.parseFloat(reactStyle.minHeight)).toBeCloseTo(9 * rootFontSize, 1);
      expect(reactStyle.flexBasis).toBe('100%');
      expect(reactStyle.flexShrink).toBe('1');

      // `overflow-y` and the mixin's Firefox scrollbar declarations, which the inlined mixin supplies.
      expect(reactStyle.overflowY).toBe('auto');
      expect(reactStyle.scrollbarWidth).toBe('thin');

      // The Angular element the replaced `styleUrls` sheet belonged to is untouched by this sheet: every
      // property the sheet declares computes as it does outside both hosts, where only the page-wide
      // stylesheets reach it.
      const angularStyle = getComputedStyle(angularList);
      const controlStyle = getComputedStyle(controlList);

      ['min-height', 'overflow-y', 'scrollbar-width', 'scrollbar-color', 'flex-basis', 'flex-shrink']
        .forEach((property) => {
          expect(angularStyle.getPropertyValue(property)).toBe(controlStyle.getPropertyValue(property));
        });
    } finally {
      reactHost.remove();
      angularHost.remove();
      controlHost.remove();
      style.remove();
    }
  });

  it('draws the focus ring on a focused toolbar title and calendar button once its rules are installed', () => {
    // The two rules the QA pass measured the ring missing against are reproduced here, so the case holds
    // whether or not the page-wide bundle and FullCalendar's injected sheet are loaded in this runner:
    // `.toolbar * { outline: none }` cancels the generic `:focus-visible` ring on the toolbar title, and
    // FullCalendar's `.fc .fc-button:focus { outline: 0 }` cancels it on the navigation and view buttons.
    // The control is a text field carrying the button's classes: it matches the very selector under test
    // and takes `:focus-visible` on a programmatic focus, which a button does not.
    const cancelling = document.createElement('style');

    cancelling.textContent = '.toolbar * { outline: none; } .fc .fc-button:focus { outline: 0; }';
    document.head.append(cancelling);

    HOST_TAGS.forEach((tag) => {
      const host = document.createElement(tag);
      const sheet = document.createElement('style');
      const toolbar = document.createElement('div');
      const title = document.createElement('input');
      const calendar = document.createElement('div');
      const button = document.createElement('input');

      sheet.id = PAGE_CHROME_STYLE_ID;
      sheet.textContent = PAGE_CHROME_CSS;
      toolbar.className = 'toolbar';
      title.className = 'editable-toolbar-title--input';
      title.type = 'text';
      calendar.className = 'fc';
      button.className = 'fc-button';
      button.type = 'text';
      toolbar.append(title);
      calendar.append(button);
      host.append(toolbar, calendar);
      document.body.append(host);

      try {
        title.focus();
        button.focus();

        // The state the QA pass reported: neither control draws a ring, though both hold the focus.
        expect(document.activeElement).toBe(button);
        expect(getComputedStyle(title).outlineStyle).toBe('none');
        expect(getComputedStyle(button).outlineStyle).toBe('none');

        document.head.append(sheet);

        [title, button].forEach((control) => {
          control.focus();

          const outline = getComputedStyle(control);

          // The application's ring: 2px solid in the accent blue `@mixin focus` names.
          expect(outline.outlineStyle).toBe('solid');
          expect(outline.outlineWidth).toBe('2px');
          expect(outline.outlineColor).toBe('rgb(9, 105, 218)');
          expect(outline.outlineOffset).toBe('-2px');
        });
      } finally {
        host.remove();
        sheet.remove();
      }
    });

    cancelling.remove();
  });
});
