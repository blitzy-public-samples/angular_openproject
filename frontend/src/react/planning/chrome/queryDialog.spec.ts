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

// The focus contract every query dialog holds, which the replaced dialogs got from the overlay's
// `cdkTrapFocus` surface and `SaveQueryModalComponent.afterFocusOn`. The module is reached through its two
// consumers in the specs beside this one, so this file names the unit itself and holds each behaviour on
// its own rather than leaving a regression in the trap to surface as two unrelated dialog failures:
//  - the initial focus, which is the control the dialog names, or else its first reachable one;
//  - the Tab cycle, which wraps at both ends, pulls a Tab pressed outside the dialog back inside, and holds
//    still -- preventing the move -- when the dialog has no reachable control at all;
//  - the close, which hands focus back to the element that opened the dialog, or to the settings trigger
//    once that element has left the page;
//  - the listener, installed for exactly as long as the dialog is open.
//
// The fixture is built with `createElement`: tsconfig.spec.json includes only `src/**/*.spec.ts`, so a spec
// in the chrome folder has no JSX. No assertion names a translation string -- the module translates
// nothing -- and every id and class below is this spec's own.

import {
  cleanup, render, screen,
} from '@testing-library/react';
import { createElement, useRef } from 'react';
import type { CSSProperties, ReactElement, Ref } from 'react';
import {
  afterEach, describe, expect, it, vi,
} from 'vitest';
import { DIALOG_OVERLAY_CLASSES, useQueryDialogFocus } from './queryDialog';

const DIALOG_LABEL = 'query-dialog-spec';

/** The settings trigger a close falls back to, which the toolbar of the page carries. */
const SETTINGS_TRIGGER_ID = 'work-packages-settings-button';

/** The class this spec puts on the controls it appends to the page, so every case cleans up after itself. */
const OPENER_CLASS = 'query-dialog-spec-opener';

type ControlTag = 'link' | 'input' | 'button';

/** How the page keeps a control from the user, for the cases that assert the reachability filter. */
type Exclusion = 'aria-hidden' | 'hidden-ancestor' | 'display-none';

interface ControlSpec {
  /** The id this spec queries the control by. */
  readonly id:string;
  readonly tag:ControlTag;
  /** The reachability the page denies the control, when it denies one. */
  readonly excluded?:Exclusion;
}

const LINK:ControlSpec = { id: 'query-dialog-spec-link', tag: 'link' };
const NAME_INPUT:ControlSpec = { id: 'query-dialog-spec-name', tag: 'input' };
const APPLY:ControlSpec = { id: 'query-dialog-spec-apply', tag: 'button' };

/** Three reachable controls of mixed kinds, in the order the browser visits them. */
const REACHABLE_CONTROLS:readonly ControlSpec[] = [LINK, NAME_INPUT, APPLY];

const ARIA_HIDDEN:ControlSpec = { id: 'query-dialog-spec-aria-hidden', tag: 'button', excluded: 'aria-hidden' };
const HIDDEN_ANCESTOR:ControlSpec = { id: 'query-dialog-spec-hidden-ancestor', tag: 'button', excluded: 'hidden-ancestor' };
const UNRENDERED:ControlSpec = { id: 'query-dialog-spec-unrendered', tag: 'button', excluded: 'display-none' };

/** The three ways a control is on the page without being reachable, in the dialog's own order. */
const UNREACHABLE_CONTROLS:readonly ControlSpec[] = [ARIA_HIDDEN, HIDDEN_ANCESTOR, UNRENDERED];

/** The same three exclusions, each named, for the cases that have to prove one of them on its own. */
const EXCLUSIONS:readonly { exclusion:string; spec:ControlSpec }[] = [
  { exclusion: 'an aria-hidden attribute', spec: ARIA_HIDDEN },
  { exclusion: 'a hidden ancestor', spec: HIDDEN_ANCESTOR },
  { exclusion: 'a display the page does not render', spec: UNRENDERED },
];

/** The inline style that keeps a control out of the page's layout, when the fixture asks for one. */
function styleOf(spec:ControlSpec):CSSProperties | undefined {
  return spec.excluded === 'display-none' ? { display: 'none' } : undefined;
}

/** The attribute that takes a control out of the accessibility tree, when the fixture asks for one. */
function ariaHiddenOf(spec:ControlSpec):'true' | undefined {
  return spec.excluded === 'aria-hidden' ? 'true' : undefined;
}

/**
 * One control of the fixture. The tag decides the kind so the module's selector is exercised across a
 * link, a field and a button rather than on buttons alone, and `ref` is only ever handed to the control
 * the dialog names as its initial focus.
 */
function controlElement(spec:ControlSpec, ref?:Ref<HTMLButtonElement>):ReactElement {
  switch (spec.tag) {
    case 'link':
      return createElement('a', { key: spec.id, id: spec.id, href: `#${spec.id}`, 'aria-hidden': ariaHiddenOf(spec) });
    case 'input':
      return createElement('input', {
        key: spec.id, id: spec.id, name: spec.id, type: 'text', 'aria-hidden': ariaHiddenOf(spec),
      });
    case 'button':
      return createElement('button', {
        key: spec.id, id: spec.id, type: 'button', ref, 'aria-hidden': ariaHiddenOf(spec), style: styleOf(spec),
      });
  }
}

interface DialogFixtureProps {
  /** Whether the dialog is on screen: the opener is captured as it opens and handed focus as it closes. */
  open:boolean;
  /** The controls the dialog renders, in the order the browser visits them. */
  controls:readonly ControlSpec[];
  /** The index in `controls` of the control the dialog names as its initial focus, when it names one. */
  initialFocusIndex?:number;
}

/**
 * A dialog as the module is used: the ref it returns on the `<form role="dialog">` its component renders.
 * The controls are a prop so one harness carries every case, and the initial focus is named through a real
 * ref, which is how both shipped dialogs name theirs.
 */
function DialogFixture({ open, controls, initialFocusIndex }:DialogFixtureProps):ReactElement {
  const initialFocusRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useQueryDialogFocus({
    open,
    initialFocusRef: initialFocusIndex === undefined ? undefined : initialFocusRef,
  });

  const children = controls.map((spec, index) => {
    const element = controlElement(spec, index === initialFocusIndex ? initialFocusRef : undefined);

    // The `[hidden]` ancestor is the state the dialog's own sheet puts the Cancel action in below its
    // full-screen breakpoint, where the control is still in the markup and out of the page.
    return spec.excluded === 'hidden-ancestor'
      ? createElement('div', { key: spec.id, hidden: true }, element)
      : element;
  });

  return createElement('form', { ref: dialogRef, role: 'dialog', 'aria-label': DIALOG_LABEL }, ...children);
}

interface MountOptions {
  /** Whether the dialog is told to be open; `false` is the state the page is in before it opens one. */
  open?:boolean;
  controls?:readonly ControlSpec[];
  initialFocusIndex?:number;
}

interface MountedDialog {
  /** The dialog's root, which is the element the module installs its listener on. */
  root:HTMLFormElement;
  /** Re-renders the same fixture with `open` at `next`, which is a close or a re-open of the same dialog. */
  setOpen:(next:boolean) => void;
  unmount:() => void;
}

function mountDialog({
  open = true, controls = REACHABLE_CONTROLS, initialFocusIndex,
}:MountOptions = {}):MountedDialog {
  const { rerender, unmount } = render(createElement(DialogFixture, { open, controls, initialFocusIndex }));

  return {
    root: screen.getByRole<HTMLFormElement>('dialog'),
    setOpen: (next:boolean) => rerender(createElement(DialogFixture, { open: next, controls, initialFocusIndex })),
    unmount,
  };
}

/** The control `spec` names, reached by the fixture's own id. */
function control(spec:ControlSpec):HTMLElement {
  const element = document.getElementById(spec.id);

  if (element === null) {
    throw new Error(`the dialog rendered no ${spec.id}`);
  }

  return element;
}

interface TabPress {
  /** The element the key press happens on, whose bubbles reach the listener the dialog installed. */
  target:Element;
  shiftKey?:boolean;
}

/**
 * Presses Tab on `target` and answers the event, so a case reads `defaultPrevented`: a prevented default is
 * the module taking the browser's move of focus over, which is the whole of the trap.
 */
function pressTab({ target, shiftKey = false }:TabPress):KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: 'Tab', shiftKey, bubbles: true, cancelable: true,
  });

  target.dispatchEvent(event);

  return event;
}

interface ActiveElementStub {
  /** What the next read of `document.activeElement` answers. */
  set:(element:Element) => void;
}

/**
 * States what `document.activeElement` reads. The browser page these specs run in holds no focus of its
 * own, so it reads `body` even after `focus()` was called on an element, and both the opener capture and
 * the Tab trap read this getter.
 */
function stubActiveElement():ActiveElementStub {
  let active:Element = document.body;

  vi.spyOn(document, 'activeElement', 'get').mockImplementation(() => active);

  return {
    set: (element:Element) => {
      active = element;
    },
  };
}

/**
 * Records the elements the dialog focuses, in order.
 *
 * `document.activeElement` cannot carry this assertion for the reason the stub above exists, so the call
 * itself is what is observed here.
 */
function recordFocus():HTMLElement[] {
  const focused:HTMLElement[] = [];

  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function focus(this:HTMLElement):void {
    focused.push(this);
  });

  return focused;
}

interface KeydownBalance {
  added:number;
  removed:number;
}

/**
 * Counts the `keydown` listeners the page installs and removes, by the element each belongs to.
 *
 * `vi.spyOn` keeps the implementation it wraps, so the dialog's listener is still installed and still
 * removed while it is being counted: a registration the spy swallowed would make the cases about removing
 * it pass for the wrong reason. Only one dialog root's own listeners are asserted on -- the
 * testing-library container carries React's delegated listeners, which belong to the runner, not the dialog.
 */
function recordKeydownListeners() {
  return {
    added: vi.spyOn(EventTarget.prototype, 'addEventListener'),
    removed: vi.spyOn(EventTarget.prototype, 'removeEventListener'),
  };
}

/** How many `keydown` listeners `target` carries, as installed and as removed so far. */
function keydownBalanceOn(
  { added, removed }:ReturnType<typeof recordKeydownListeners>,
  target:EventTarget,
):KeydownBalance {
  return {
    added: added.mock.calls
      .filter((call, index) => call[0] === 'keydown' && added.mock.contexts[index] === target).length,
    removed: removed.mock.calls
      .filter((call, index) => call[0] === 'keydown' && removed.mock.contexts[index] === target).length,
  };
}

/** Puts on the page a control that opened a dialog: what `document.activeElement` holds as one opens. */
function appendOpener():HTMLButtonElement {
  const opener = document.createElement('button');

  opener.type = 'button';
  opener.className = OPENER_CLASS;
  document.body.append(opener);

  return opener;
}

/** Puts on the page the settings trigger, which a close falls back to. */
function appendSettingsTrigger():HTMLButtonElement {
  const trigger = document.createElement('button');

  trigger.type = 'button';
  trigger.id = SETTINGS_TRIGGER_ID;
  document.body.append(trigger);

  return trigger;
}

afterEach(() => {
  // The rendered tree, the focus and listener spies, and the elements appended to the page all belong to a
  // single case.
  cleanup();
  vi.restoreAllMocks();
  document.querySelectorAll(`#${SETTINGS_TRIGGER_ID}, .${OPENER_CLASS}`).forEach((element) => element.remove());
});

describe('DIALOG_OVERLAY_CLASSES', () => {
  it('names the overlay both dialogs are portalled into', () => {
    // The replaced dialogs were teleported into the layout's single `<opce-modal-overlay>`, whose markup is
    // a `.spot-modal-overlay` div carrying `_active` while a dialog is open. Both shipped dialogs put this
    // string on their portal wrapper, so a class added to or dropped from it moves them off that overlay.
    expect(DIALOG_OVERLAY_CLASSES).toBe('spot-modal-overlay spot-modal-overlay_active');
  });
});

describe('useQueryDialogFocus', () => {
  it('wraps Tab from the last control to the first and Shift+Tab from the first to the last', () => {
    mountDialog();

    const focused = recordFocus();
    const active = stubActiveElement();
    const first = control(LINK);
    const last = control(APPLY);

    active.set(last);
    const forward = pressTab({ target: last });

    active.set(first);
    const backward = pressTab({ target: first, shiftKey: true });

    // Each end of the dialog returns to the other, so the keyboard cannot walk out of it.
    expect(forward.defaultPrevented).toBe(true);
    expect(backward.defaultPrevented).toBe(true);
    expect(focused).toEqual([first, last]);
  });

  it('pulls a Tab pressed outside the dialog back inside, in either direction', () => {
    const { root } = mountDialog();
    const outside = appendOpener();
    const focused = recordFocus();
    const active = stubActiveElement();

    active.set(outside);
    const forward = pressTab({ target: root });
    const forwardFocus = [...focused];

    focused.length = 0;
    const backward = pressTab({ target: root, shiftKey: true });

    // A focus that escaped elsewhere rejoins the cycle rather than continuing out of it: a Tab enters the
    // dialog by its first control, a Shift+Tab by its last.
    expect(forward.defaultPrevented).toBe(true);
    expect(forwardFocus).toEqual([control(LINK)]);
    expect(backward.defaultPrevented).toBe(true);
    expect(focused).toEqual([control(APPLY)]);
  });

  it('prevents the Tab instead of letting focus leave when no control is reachable', () => {
    mountDialog({ controls: UNREACHABLE_CONTROLS });

    const focused = recordFocus();
    const active = stubActiveElement();
    const outside = appendOpener();

    active.set(outside);
    const forward = pressTab({ target: control(ARIA_HIDDEN) });
    const backward = pressTab({ target: control(ARIA_HIDDEN), shiftKey: true });

    // With nowhere to go inside the dialog, the move is refused rather than left to the page behind it.
    expect(forward.defaultPrevented).toBe(true);
    expect(backward.defaultPrevented).toBe(true);
    expect(focused).toEqual([]);
  });

  it('focuses the control initialFocusRef names as the dialog opens', () => {
    const focused = recordFocus();

    mountDialog({ initialFocusIndex: 2 });

    // The named control wins over the dialog's first focusable one, which is what both shipped dialogs rely
    // on: each points the module at the field it marks `autoFocus`.
    expect(focused).toEqual([control(APPLY)]);
  });

  it('focuses its first focusable control when the dialog names none', () => {
    const focused = recordFocus();

    mountDialog();

    // With no control named, the keyboard starts at the first one the browser would visit.
    expect(focused).toEqual([control(LINK)]);
  });

  it('hands focus back to the element that opened the dialog when it closes', () => {
    const opener = appendOpener();
    const focused = recordFocus();
    const active = stubActiveElement();

    active.set(opener);
    const { setOpen } = mountDialog();
    const openedWith = [...focused];

    setOpen(false);

    // The opener is captured as the dialog opens -- focus then moves inside the dialog -- and the close
    // hands it back, whatever closed the dialog.
    expect(openedWith).toEqual([control(LINK)]);
    expect(focused[focused.length - 1]).toBe(opener);
  });

  it('hands focus to the settings trigger when the element that opened the dialog has left the page', () => {
    const trigger = appendSettingsTrigger();
    const opener = appendOpener();
    const focused = recordFocus();
    const active = stubActiveElement();

    active.set(opener);
    const { setOpen } = mountDialog();

    opener.remove();
    setOpen(false);

    // An opener that is no longer on the page cannot take the focus back, so the settings trigger the
    // replaced dialog always named takes it instead.
    expect(focused[focused.length - 1]).toBe(trigger);
  });

  it('hands focus to the settings trigger when nothing held focus as the dialog opened', () => {
    const trigger = appendSettingsTrigger();
    const focused = recordFocus();
    const active = stubActiveElement();

    // The page body is not an opener: it is what `document.activeElement` reads when nothing held focus.
    active.set(document.body);
    const { setOpen } = mountDialog();

    setOpen(false);

    expect(focused[focused.length - 1]).toBe(trigger);
  });

  it('keeps aria-hidden, hidden-ancestor and unrendered controls out of the Tab cycle', () => {
    mountDialog({ controls: [...REACHABLE_CONTROLS, ...UNREACHABLE_CONTROLS] });

    const focused = recordFocus();
    const active = stubActiveElement();
    const first = control(LINK);
    const last = control(APPLY);

    // The layout itself is what the last exclusion reads: the page does not render this control, and the
    // browser reports that as an element with no client rects.
    expect(control(UNRENDERED).getClientRects()).toHaveLength(0);

    active.set(last);
    const forward = pressTab({ target: last });

    active.set(first);
    const backward = pressTab({ target: first, shiftKey: true });

    // Apply stays the dialog's last stop and the link its first although three controls follow it in the
    // markup, so the cycle never stops on a control the user cannot reach.
    expect(forward.defaultPrevented).toBe(true);
    expect(backward.defaultPrevented).toBe(true);
    expect(focused).toEqual([first, last]);
  });

  it.each(EXCLUSIONS)('never gives the initial focus to a control excluded by $exclusion', ({ spec }) => {
    const focused = recordFocus();

    mountDialog({ controls: [spec, APPLY] });

    // However the page hides the dialog's first control, it cannot take the focus: the next reachable one
    // does, which is what the browser does with a control it does not render.
    expect(focused).toEqual([control(APPLY)]);
  });

  it('takes its first reachable control as the initial focus after skipping every exclusion', () => {
    const focused = recordFocus();

    mountDialog({ controls: [...UNREACHABLE_CONTROLS, LINK] });

    // All three exclusions ahead of the link, and the first control the user can reach still takes the focus.
    expect(focused).toEqual([control(LINK)]);
  });

  it('installs no keydown listener while the dialog is closed', () => {
    const listeners = recordKeydownListeners();
    const { root } = mountDialog({ open: false });
    const focused = recordFocus();
    const active = stubActiveElement();

    active.set(appendOpener());
    const tab = pressTab({ target: root });

    // The closed state is the page before a dialog opens: no listener, no trap, and no focus of its own.
    expect(keydownBalanceOn(listeners, root)).toEqual({ added: 0, removed: 0 });
    expect(tab.defaultPrevented).toBe(false);
    expect(focused).toEqual([]);
  });

  it('removes its keydown listener when the dialog closes', () => {
    const listeners = recordKeydownListeners();
    const { root, setOpen } = mountDialog();
    const active = stubActiveElement();
    const last = control(APPLY);

    // The counted registration is a working one: the trap holds while the dialog is open.
    active.set(last);
    const trapped = pressTab({ target: last });

    expect(trapped.defaultPrevented).toBe(true);
    expect(keydownBalanceOn(listeners, root)).toEqual({ added: 1, removed: 0 });

    setOpen(false);

    const focused = recordFocus();
    const tab = pressTab({ target: root });

    // One listener for one open dialog, and a Tab pressed afterwards is the page's business again.
    expect(keydownBalanceOn(listeners, root)).toEqual({ added: 1, removed: 1 });
    expect(tab.defaultPrevented).toBe(false);
    expect(focused).toEqual([]);
  });

  it('removes its keydown listener when the component unmounts', () => {
    const listeners = recordKeydownListeners();
    const { root, unmount } = mountDialog();
    const active = stubActiveElement();
    const last = control(APPLY);

    active.set(last);
    const trapped = pressTab({ target: last });

    expect(trapped.defaultPrevented).toBe(true);
    expect(keydownBalanceOn(listeners, root)).toEqual({ added: 1, removed: 0 });

    unmount();

    const focused = recordFocus();
    const tab = pressTab({ target: root });

    // An unmount is the other way a dialog leaves the page, and it releases the trap just as a close does.
    expect(keydownBalanceOn(listeners, root)).toEqual({ added: 1, removed: 1 });
    expect(tab.defaultPrevented).toBe(false);
    expect(focused).toEqual([]);
  });
});
