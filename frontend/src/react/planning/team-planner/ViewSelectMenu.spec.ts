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
  cleanup, fireEvent, render,
} from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { Mock } from 'vitest';
import { PLANNER_VIEW_KEYS, createPlannerViewOptions } from './plannerOptions';
import type { TeamPlannerViewKey } from './plannerOptions';
import { ViewSelectMenu } from './ViewSelectMenu';
import type { ViewSelectMenuProps } from './ViewSelectMenu';

const PLANNER_PATH = '/projects/demo/team_planners/7';
const TRIGGER_SELECTOR = '[data-test-selector="op-team-planner--view-select-dropdown"]';
const MENU_SELECTOR = '#op-team-planner--view-select-dropdown';
const ENTRY_SELECTOR = `${MENU_SELECTOR} .menu-item`;
const TITLE_SELECTOR = '.op-submenu--item-title';

// A vocabulary of this spec's own, never the shipped copy: a view's label is a translation, so a case
// that names one proves the control renders what the translator returned rather than a string that
// would have to follow a change to the locale files.
const LABELS_BY_TRANSLATION_KEY:Record<string, string> = {
  'js.team_planner.work_week': 'work-week-label',
  'js.team_planner.one_week': 'one-week-label',
  'js.team_planner.two_weeks': 'two-week-label',
  'js.team_planner.four_weeks': 'four-week-label',
  'js.team_planner.eight_weeks': 'eight-week-label',
};

const LABEL_OF:Record<TeamPlannerViewKey, string> = {
  resourceTimelineWorkWeek: 'work-week-label',
  resourceTimelineWeek: 'one-week-label',
  resourceTimelineTwoWeeks: 'two-week-label',
  resourceTimelineFourWeeks: 'four-week-label',
  resourceTimelineEightWeeks: 'eight-week-label',
};

const VIEWS = createPlannerViewOptions((key) => LABELS_BY_TRANSLATION_KEY[key] ?? key);

interface MenuOptions {
  currentView?:TeamPlannerViewKey;
  views?:ViewSelectMenuProps['views'];
  disabled?:boolean;
  /** Runs inside the `onViewChange` spy, so a case can record the URL the control wrote first. */
  onViewChange?:(view:TeamPlannerViewKey) => void;
}

interface RenderedMenu {
  container:HTMLElement;
  unmount:() => void;
  /** Renders the same control again with the given props changed, as a parent rerender does. */
  rerender:(changes:MenuOptions) => void;
  onViewChange:Mock<(view:TeamPlannerViewKey) => void>;
  onUrlChange:Mock<(view:TeamPlannerViewKey) => void>;
}

/**
 * The element the control is mounted from, with the spies the caller already created so a rerender
 * keeps observing the very callbacks the first render was given.
 */
function menuElement(
  options:MenuOptions,
  onViewChange:Mock<(view:TeamPlannerViewKey) => void>,
  onUrlChange:Mock<(view:TeamPlannerViewKey) => void>,
):ReactElement {
  const props:ViewSelectMenuProps = {
    views: options.views ?? VIEWS,
    currentView: options.currentView ?? 'resourceTimelineWorkWeek',
    onViewChange,
    onUrlChange,
    disabled: options.disabled,
  };

  return createElement(ViewSelectMenu, props);
}

function renderMenu(options:MenuOptions = {}):RenderedMenu {
  const onViewChange = vi.fn<(view:TeamPlannerViewKey) => void>((view) => {
    options.onViewChange?.(view);
  });
  const onUrlChange = vi.fn<(view:TeamPlannerViewKey) => void>();
  const { container, unmount, rerender } = render(menuElement(options, onViewChange, onUrlChange));

  return {
    container,
    unmount,
    onViewChange,
    onUrlChange,
    rerender: (changes:MenuOptions):void => {
      rerender(menuElement({ ...options, ...changes }, onViewChange, onUrlChange));
    },
  };
}

function queryOrFail<T extends Element>(root:ParentNode, selector:string):T {
  const element = root.querySelector<T>(selector);

  if (element === null) {
    throw new Error(`Expected an element matching "${selector}"`);
  }

  return element;
}

/**
 * Records the elements the control focuses, in order.
 *
 * `document.activeElement` cannot carry this assertion: the browser page these specs run in is not
 * focused, so it reads `body` even where `focus()` was called on an element. Recording the calls is
 * the observable the runner does expose.
 */
function recordFocus():Element[] {
  const focused:Element[] = [];

  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function focus(this:HTMLElement):void {
    focused.push(this);
  });

  return focused;
}

function triggerOf(container:HTMLElement):HTMLButtonElement {
  return queryOrFail<HTMLButtonElement>(container, TRIGGER_SELECTOR);
}

function menuOf(container:HTMLElement):HTMLElement | null {
  return container.querySelector<HTMLElement>(MENU_SELECTOR);
}

function entriesOf(container:HTMLElement):HTMLButtonElement[] {
  return Array.from(container.querySelectorAll<HTMLButtonElement>(ENTRY_SELECTOR));
}

function openMenu(container:HTMLElement):HTMLButtonElement[] {
  fireEvent.click(triggerOf(container));

  return entriesOf(container);
}

function chooseView(container:HTMLElement, label:string):void {
  const entry = openMenu(container).find((candidate) => candidate.textContent === label);

  if (entry === undefined) {
    throw new Error(`Expected a menu entry labelled "${label}"`);
  }

  fireEvent.click(entry);
}

function goTo(location:string):void {
  window.history.replaceState({}, '', location);
}

function searchParams():URLSearchParams {
  return new URLSearchParams(window.location.search);
}

function todayIsoDay():string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');

  return `${String(now.getFullYear()).padStart(4, '0')}-${month}-${day}`;
}

describe('ViewSelectMenu', () => {
  let hrefBefore:string;

  beforeEach(() => {
    // Every case drives the real location, and all specs share one page.
    hrefBefore = window.location.href;
    goTo(PLANNER_PATH);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    // A `cdate`/`cview` a case wrote must not leak into the next case or the next spec file.
    window.history.replaceState(null, '', hrefBefore);
  });

  describe('the trigger', () => {
    it('carries the selector, the tour selector and the classes the page object and the sass select on', () => {
      const trigger = triggerOf(renderMenu().container);

      expect(trigger.tagName).toBe('BUTTON');
      expect(trigger.getAttribute('type')).toBe('button');
      expect(trigger.classList.contains('button')).toBe(true);
      expect(trigger.classList.contains('op-team-planner--view-select-dropdown')).toBe(true);
      expect(trigger.getAttribute('data-tour-selector')).toBe('op-team-planner--view-select-dropdown');
      expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
    });

    it('shows the current view label as text, names itself by it and keeps the menu closed', () => {
      const container = renderMenu({ currentView: 'resourceTimelineTwoWeeks' }).container;
      const trigger = triggerOf(container);
      const label = queryOrFail<HTMLElement>(trigger, '.button--text.ellipsis');
      const icon = queryOrFail<HTMLElement>(trigger, '.button--icon');

      expect(label.textContent).toBe(LABEL_OF.resourceTimelineTwoWeeks);
      expect(label.getAttribute('aria-hidden')).toBe('true');
      expect(trigger.getAttribute('title')).toBe(LABEL_OF.resourceTimelineTwoWeeks);
      expect(icon.classList.contains('icon-small')).toBe(true);
      expect(icon.classList.contains('icon-pulldown')).toBe(true);
      expect(icon.classList.contains('hidden-for-mobile')).toBe(true);
      expect(icon.getAttribute('aria-hidden')).toBe('true');
      // The page object asserts the menu is absent from the page before it clicks the trigger.
      expect(menuOf(container)).toBeNull();
      expect(document.querySelector(MENU_SELECTOR)).toBeNull();
    });

    it('follows a current view the caller changes without the menu being reopened', () => {
      const { container, rerender } = renderMenu({ currentView: 'resourceTimelineWorkWeek' });
      const entriesBefore = openMenu(container);

      rerender({ currentView: 'resourceTimelineTwoWeeks' });

      // The label comes from the prop on the mounted control: the parent switching the view is
      // enough, and no close-and-reopen cycle is needed for the trigger to catch up.
      expect(queryOrFail<HTMLElement>(triggerOf(container), '.button--text').textContent)
        .toBe(LABEL_OF.resourceTimelineTwoWeeks);
      expect(triggerOf(container).getAttribute('title')).toBe(LABEL_OF.resourceTimelineTwoWeeks);

      const entries = entriesOf(container);
      const checked = entries.filter((entry) => entry.getAttribute('aria-checked') === 'true');

      expect(menuOf(container)).not.toBeNull();
      expect(checked).toHaveLength(1);
      expect(checked[0].textContent).toBe(LABEL_OF.resourceTimelineTwoWeeks);
      // The same nodes: the panel was re-rendered, not torn down and opened again.
      expect(entries[0]).toBe(entriesBefore[0]);
    });

    it('names itself for assistive technology by the current view label, following a view change', () => {
      const { container, rerender } = renderMenu({ currentView: 'resourceTimelineWorkWeek' });

      // The visible text sits in an `aria-hidden` span, so the `aria-label` alone names the button,
      // carrying the same label the trigger shows and the menu is named by.
      expect(triggerOf(container).getAttribute('aria-label'))
        .toBe(VIEWS.resourceTimelineWorkWeek.buttonText);
      expect(triggerOf(container).getAttribute('aria-label')).toBe(triggerOf(container).getAttribute('title'));

      rerender({ currentView: 'resourceTimelineTwoWeeks' });

      // The name follows the prop the parent changes, with no close-and-reopen cycle needed.
      expect(triggerOf(container).getAttribute('aria-label'))
        .toBe(VIEWS.resourceTimelineTwoWeeks.buttonText);
    });

    it('opens the menu on a click and closes it on a second one', () => {
      const container = renderMenu().container;

      fireEvent.click(triggerOf(container));
      const menu = queryOrFail<HTMLElement>(container, MENU_SELECTOR);

      expect(menu.getAttribute('id')).toBe('op-team-planner--view-select-dropdown');
      expect(queryOrFail<HTMLElement>(menu, 'ul').getAttribute('role')).toBe('menu');
      expect(triggerOf(container).getAttribute('aria-expanded')).toBe('true');

      fireEvent.click(triggerOf(container));

      expect(menuOf(container)).toBeNull();
      expect(triggerOf(container).getAttribute('aria-expanded')).toBe('false');
    });
  });

  describe('the menu', () => {
    it('lists one entry per planner view, in order, each titled with its label', () => {
      const entries = openMenu(renderMenu().container);

      expect(entries).toHaveLength(PLANNER_VIEW_KEYS.length);
      entries.forEach((entry, index) => {
        const label = LABEL_OF[PLANNER_VIEW_KEYS[index]];

        expect(entry.getAttribute('type')).toBe('button');
        expect(entry.getAttribute('role')).toBe('menuitemradio');
        expect(queryOrFail<HTMLElement>(entry, TITLE_SELECTOR).textContent).toBe(label);
        // The page object selects the entry by its exact text.
        expect(entry.textContent).toBe(label);
      });
    });

    it('marks only the entry of the view the planner shows as checked', () => {
      const entries = openMenu(renderMenu({ currentView: 'resourceTimelineWeek' }).container);
      const checked = entries.filter((entry) => entry.getAttribute('aria-checked') === 'true');

      expect(checked).toHaveLength(1);
      expect(checked[0].textContent).toBe(LABEL_OF.resourceTimelineWeek);
    });

    it('moves focus onto the entry of the current view when it opens', () => {
      const focused = recordFocus();

      const entries = openMenu(renderMenu({ currentView: 'resourceTimelineTwoWeeks' }).container);

      expect(focused).toEqual([entries[2]]);
    });

    it('renders a view label as text instead of markup', () => {
      const hostile = '<img src=x onerror=alert(1)> <b>bold</b>';
      const views = {
        ...VIEWS,
        resourceTimelineWorkWeek: { ...VIEWS.resourceTimelineWorkWeek, buttonText: hostile },
      };
      // The one thing an injected handler could reach: the global the hostile label names.
      const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => undefined);
      const container = renderMenu({ views }).container;
      const label = queryOrFail<HTMLElement>(triggerOf(container), '.button--text');

      expect(label.textContent).toBe(hostile);
      expect(container.querySelectorAll('img')).toHaveLength(0);
      expect(container.querySelectorAll('b')).toHaveLength(0);
      // No element carries an inline handler, so none can run.
      expect(document.querySelectorAll('[onerror]')).toHaveLength(0);
      expect(alertSpy).not.toHaveBeenCalled();

      const entries = openMenu(container);

      expect(queryOrFail<HTMLElement>(entries[0], TITLE_SELECTOR).textContent).toBe(hostile);
      expect(entries[0].textContent).toBe(hostile);
      expect(container.querySelectorAll('img')).toHaveLength(0);
      expect(alertSpy).not.toHaveBeenCalled();
    });
  });

  describe('choosing a view', () => {
    it('records the view in the URL before the parent switches the calendar, then closes the menu', () => {
      const searchesSeenByParent:string[] = [];
      const focused = recordFocus();
      const { container, onViewChange, onUrlChange } = renderMenu({
        onViewChange: () => {
          searchesSeenByParent.push(window.location.search);
        },
      });

      chooseView(container, LABEL_OF.resourceTimelineTwoWeeks);

      expect(onViewChange).toHaveBeenCalledTimes(1);
      expect(onViewChange).toHaveBeenCalledWith('resourceTimelineTwoWeeks');
      expect(searchesSeenByParent).toHaveLength(1);
      expect(new URLSearchParams(searchesSeenByParent[0]).get('cview')).toBe('resourceTimelineTwoWeeks');
      expect(searchParams().get('cview')).toBe('resourceTimelineTwoWeeks');
      expect(onUrlChange).toHaveBeenCalledWith('resourceTimelineTwoWeeks');
      // The observer runs after the calendar was told, not before it.
      expect(onViewChange.mock.invocationCallOrder[0]).toBeLessThan(onUrlChange.mock.invocationCallOrder[0]);
      expect(menuOf(container)).toBeNull();
      // The entries left with the menu, so focus goes back to the trigger with them.
      expect(focused[focused.length - 1]).toBe(triggerOf(container));
    });

    it('keeps the day the calendar is already on when it records the view', () => {
      goTo(`${PLANNER_PATH}?cdate=2026-03-09&cview=resourceTimelineWorkWeek`);

      chooseView(renderMenu().container, LABEL_OF.resourceTimelineWeek);

      expect(searchParams().get('cdate')).toBe('2026-03-09');
      expect(searchParams().get('cview')).toBe('resourceTimelineWeek');
    });

    it('records the viewer today when the URL carries no day yet', () => {
      chooseView(renderMenu().container, LABEL_OF.resourceTimelineWeek);

      expect(searchParams().get('cdate')).toBe(todayIsoDay());
    });

    it('keeps the query the planner renders with', () => {
      goTo(`${PLANNER_PATH}?query_props=abc`);

      chooseView(renderMenu().container, LABEL_OF.resourceTimelineFourWeeks);

      expect(searchParams().get('query_props')).toBe('abc');
      expect(searchParams().get('cview')).toBe('resourceTimelineFourWeeks');
    });
  });

  describe('dismissal', () => {
    it('closes on a press outside the control', () => {
      const container = renderMenu().container;

      openMenu(container);
      fireEvent.pointerDown(document.body);

      expect(menuOf(container)).toBeNull();
    });

    it('stays open on a press inside the menu or on the trigger', () => {
      const container = renderMenu().container;
      const entries = openMenu(container);

      fireEvent.pointerDown(entries[2]);

      expect(menuOf(container)).not.toBeNull();

      fireEvent.pointerDown(triggerOf(container));

      expect(menuOf(container)).not.toBeNull();
    });

    it('closes on Escape, returns focus to the trigger and leaves the key to the menu', () => {
      const focused = recordFocus();
      const container = renderMenu().container;
      const windowListener = vi.fn();

      openMenu(container);
      window.addEventListener('keydown', windowListener);
      fireEvent.keyDown(document, { key: 'Escape' });
      window.removeEventListener('keydown', windowListener);

      expect(menuOf(container)).toBeNull();
      expect(focused[focused.length - 1]).toBe(triggerOf(container));
      expect(windowListener).not.toHaveBeenCalled();
    });
  });

  describe('lifecycle', () => {
    it('renders the trigger disabled and opens nothing while disabled', () => {
      const container = renderMenu({ disabled: true }).container;
      const trigger = triggerOf(container);

      expect(trigger.disabled).toBe(true);

      fireEvent.click(trigger);

      expect(menuOf(container)).toBeNull();
    });

    it('leaves no listener behind once it unmounts', () => {
      const { container, unmount, onViewChange } = renderMenu();

      openMenu(container);
      unmount();

      expect(container.querySelector(MENU_SELECTOR)).toBeNull();
      // The document listeners went with the control, so an Escape or a press after the unmount
      // reaches no handler that would change state or navigate.
      expect(() => fireEvent.keyDown(document, { key: 'Escape' })).not.toThrow();
      expect(() => fireEvent.pointerDown(document.body)).not.toThrow();
      expect(onViewChange).not.toHaveBeenCalled();
    });
  });
});

describe('ViewSelectMenu side effects', () => {
  let hrefBefore:string;

  beforeEach(() => {
    hrefBefore = window.location.href;
    goTo(PLANNER_PATH);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    goTo(hrefBefore);
  });

  it('neither reaches the network nor writes storage or a cookie while a view is chosen', () => {
    const fetchSpy = vi.fn<typeof fetch>();
    // Spies on the prototype write paths cover every web storage instance without either being
    // named in this tree, and both cookie accessors cover the cookie jar the same way.
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const removeItemSpy = vi.spyOn(Storage.prototype, 'removeItem');
    const clearSpy = vi.spyOn(Storage.prototype, 'clear');
    const cookieReadSpy = vi.spyOn(Document.prototype, 'cookie', 'get');
    const cookieWriteSpy = vi.spyOn(Document.prototype, 'cookie', 'set');

    vi.stubGlobal('fetch', fetchSpy);

    const { container, onViewChange } = renderMenu();

    chooseView(container, LABEL_OF.resourceTimelineTwoWeeks);

    // Without this the assertions below would hold for a control that did nothing at all.
    expect(onViewChange).toHaveBeenCalledWith('resourceTimelineTwoWeeks');
    expect(searchParams().get('cview')).toBe('resourceTimelineTwoWeeks');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(setItemSpy).not.toHaveBeenCalled();
    expect(removeItemSpy).not.toHaveBeenCalled();
    expect(clearSpy).not.toHaveBeenCalled();
    expect(cookieReadSpy).not.toHaveBeenCalled();
    expect(cookieWriteSpy).not.toHaveBeenCalled();
  });
});

describe('ViewSelectMenu module surface', () => {
  it('exposes the component and nothing else at runtime', async () => {
    const viewSelectModule = await import('./ViewSelectMenu');

    expect(Object.keys(viewSelectModule).sort()).toEqual(['ViewSelectMenu']);
  });
});
