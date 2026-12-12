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

import { fireEvent, render } from '@testing-library/react';
import { createElement } from 'react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import {
  SELECTABLE_TITLE_IDENTIFIER,
  ToolbarTitle,
  TRIGGER_EDITING_EVENT,
  type ToolbarTitleProps,
} from './ToolbarTitle';

const DEFAULT_TITLE = 'Team calendar';
const RENAMED_TITLE = 'Renamed view';

// A work package subject is the only user-supplied text that reaches this component, so a
// hostile title is the case that shows the label is written as text and never as markup.
const HOSTILE_TITLE = '<img src=x onerror=alert(1)> <b>bold</b>';

const PLACEHOLDER_KEY = 'js.work_packages.query.rename_query_placeholder';
const CLICK_TO_EDIT_KEY = 'js.work_packages.query.click_to_edit_query_name';
const PRESS_ENTER_KEY = 'js.label_press_enter_to_save';
const SAVE_TITLE_KEY = 'js.label_view_has_changed';

const saveSpy = vi.fn();
const emptySubmitSpy = vi.fn();

// Echoes the key it was given, so every assertion in this file names the key the component
// asked for and never a translation the locale files are free to reword.
const tMock = vi.fn((key:string) => `t:${key}`);

function requestedKeys():string[] {
  return tMock.mock.calls.map(([key]) => key);
}

function propsOf(overrides:Partial<ToolbarTitleProps> = {}):ToolbarTitleProps {
  return {
    title: DEFAULT_TITLE,
    editable: true,
    showSaveButton: false,
    onSave: saveSpy,
    onEmptySubmit: emptySubmitSpy,
    ...overrides,
  };
}

function renderToolbarTitle(overrides:Partial<ToolbarTitleProps> = {}) {
  return render(createElement(ToolbarTitle, propsOf(overrides)));
}

function mustFind<T extends Element>(container:Element, selector:string):T {
  const found = container.querySelector<T>(selector);

  if (found === null) {
    throw new Error(`Expected the toolbar title to render ${selector}`);
  }

  return found;
}

// Selected the way the page objects find it: `have_field('editable-toolbar-title')`.
function fieldOf(container:HTMLElement):HTMLInputElement {
  return mustFind<HTMLInputElement>(container, 'input[name="editable-toolbar-title"]');
}

function titleContainerOf(container:HTMLElement):HTMLElement {
  return mustFind<HTMLElement>(container, '.editable-toolbar-title--container');
}

function saveButtonOf(container:HTMLElement):HTMLButtonElement {
  return mustFind<HTMLButtonElement>(container, 'button.editable-toolbar-title--save');
}

describe('ToolbarTitle', () => {
  beforeEach(() => {
    saveSpy.mockReset();
    emptySubmitSpy.mockReset();
    tMock.mockClear();
    vi.stubGlobal('I18n', { t: tMock, locale: 'en' });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps the field name and the trigger event name the page objects and the rename entry use', () => {
    expect(SELECTABLE_TITLE_IDENTIFIER).toBe('editable-toolbar-title');
    expect(TRIGGER_EDITING_EVENT).toBe('op:selectableTitle:trigger');
  });

  it('lays the save button, the field and the shim out in the one row the replaced title used', () => {
    const { container } = renderToolbarTitle({ showSaveButton: true });
    const titleContainer = titleContainerOf(container);
    const field = fieldOf(container);
    const shim = mustFind<HTMLElement>(container, '.editable-toolbar-title--input-shim');
    const save = saveButtonOf(container);

    // The three columns the Angular component's own stylesheet declared. Without them the container is a
    // block and the toolbar stands two or three rows tall, so it changes height with the title's state and
    // moves the page below it — the planner's timeline, with the cards a pointer may already be aiming at.
    expect(titleContainer.style.display).toBe('grid');
    expect(titleContainer.style.alignItems).toBe('center');
    expect(titleContainer.style.gridTemplateColumns).toBe('auto auto 1fr');
    expect(field.style.gridArea).toBe('1 / 2');
    expect(shim.style.gridArea).toBe('1 / 2');
    expect(save.style.gridArea).toBe('1 / 1');
  });

  it('keeps the shim measuring like the field it shadows', () => {
    const { container } = renderToolbarTitle();
    const field = fieldOf(container);
    const shim = mustFind<HTMLElement>(container, '.editable-toolbar-title--input-shim');

    // The box the `<input-shim>` element selector gave it: a transparent frame outside the padding, and
    // the field's own class rule for the left inset, which outranks that element rule in the cascade.
    expect(shim.style.paddingTop).toBe('0.375rem');
    expect(shim.style.paddingRight).toBe('0.375rem');
    expect(shim.style.paddingBottom).toBe('0.375rem');
    expect(shim.style.paddingLeft).toBe('5px');
    expect(shim.style.border).toBe('1px solid transparent');
    expect(shim.style.margin).toBe('0px');
    expect(shim.style.display).toBe(field.style.display);
    expect(shim.style.width).toBe(field.style.width);
    expect(shim.style.minWidth).toBe(field.style.minWidth);
  });

  it('renders the title as plain text when the view cannot be renamed', () => {
    const { container } = renderToolbarTitle({ editable: false });
    const fixed = mustFind<HTMLElement>(container, '.editable-toolbar-title--fixed');

    expect(fixed.textContent).toBe(DEFAULT_TITLE);
    expect(fixed.getAttribute('title')).toBe(DEFAULT_TITLE);
    expect(container.querySelectorAll('input')).toHaveLength(0);
    expect(container.querySelector('.editable-toolbar-title--container')).toBeNull();
    expect(container.querySelector('.editable-toolbar-title--save')).toBeNull();
    // The label branch asks for no translation at all.
    expect(requestedKeys()).toHaveLength(0);
  });

  it('renders the editable field with the name, the classes and the placeholder the specs select on', () => {
    const { container } = renderToolbarTitle();
    const field = fieldOf(container);
    const shim = mustFind<HTMLElement>(container, '.editable-toolbar-title--input-shim');

    expect(container.querySelectorAll('.editable-toolbar-title--container')).toHaveLength(1);
    expect(field.type).toBe('text');
    expect(field.classList.contains('editable-toolbar-title--input')).toBe(true);
    expect(field.value).toBe(DEFAULT_TITLE);
    expect(field.getAttribute('aria-required')).toBe('true');
    expect(field.placeholder).toBe(`t:${PLACEHOLDER_KEY}`);
    expect(field.getAttribute('aria-label')).toBe(`t:${CLICK_TO_EDIT_KEY} t:${PRESS_ENTER_KEY}`);
    expect(requestedKeys()).toEqual(expect.arrayContaining([PLACEHOLDER_KEY, CLICK_TO_EDIT_KEY, PRESS_ENTER_KEY]));

    // The shim stays in the field's grid cell to keep it wider than the text; the Angular
    // template renders it as an `<input-shim>` custom element, this one as a hidden span.
    expect(shim.tagName).toBe('SPAN');
    expect(shim.getAttribute('aria-hidden')).toBe('true');
    expect(shim.textContent).toContain(DEFAULT_TITLE);
    // Hidden by visibility rather than by removal, because the box is the whole point of the shim. A shim a
    // reader could see would also be a second `.editable-toolbar-title--input` for the page object that types
    // into the field, which is what `Components::WorkPackages::QueryTitle#input_field` selects on.
    expect(shim.style.visibility).toBe('hidden');
    expect(shim.style.whiteSpace).toBe('pre');
  });

  it('offers the save button and the changed modifier when the caller reports unsaved changes', () => {
    const { container } = renderToolbarTitle({ showSaveButton: true });
    const button = saveButtonOf(container);

    expect(button.getAttribute('type')).toBe('button');
    expect(button.getAttribute('title')).toBe(`t:${SAVE_TITLE_KEY}`);
    expect(button.querySelectorAll('.icon-save')).toHaveLength(1);
    expect(requestedKeys()).toContain(SAVE_TITLE_KEY);
    expect(fieldOf(container).classList.contains('-changed')).toBe(true);
  });

  it('renders neither the save button nor the changed modifier when there is nothing to save', () => {
    const { container } = renderToolbarTitle({ showSaveButton: false });

    expect(container.querySelector('.editable-toolbar-title--save')).toBeNull();
    expect(fieldOf(container).classList.contains('-changed')).toBe(false);
    expect(requestedKeys()).not.toContain(SAVE_TITLE_KEY);
  });

  it('calls onSave once with the trimmed name when the user presses Enter', () => {
    const { container } = renderToolbarTitle();
    const field = fieldOf(container);

    field.focus();
    fireEvent.change(field, { target: { value: '  Renamed view  ' } });
    fireEvent.keyDown(field, { key: 'Enter' });

    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(saveSpy).toHaveBeenCalledWith(RENAMED_TITLE);
    expect(field.value).toBe(RENAMED_TITLE);
    expect(emptySubmitSpy).not.toHaveBeenCalled();
  });

  it('does not call onSave when Enter is pressed without changing the name', () => {
    const { container } = renderToolbarTitle();
    const field = fieldOf(container);

    fireEvent.keyDown(field, { key: 'Enter' });

    expect(saveSpy).not.toHaveBeenCalled();
    expect(field.value).toBe(DEFAULT_TITLE);
  });

  it('saves from the save button even when the name is unchanged', () => {
    const { container } = renderToolbarTitle({ showSaveButton: true });

    fireEvent.click(saveButtonOf(container));

    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(saveSpy).toHaveBeenCalledWith(DEFAULT_TITLE);
  });

  it('restores the title when Escape is pressed and saves nothing', () => {
    const { container } = renderToolbarTitle();
    const field = fieldOf(container);

    fireEvent.change(field, { target: { value: 'Discarded name' } });
    fireEvent.keyDown(field, { key: 'Escape' });

    expect(field.value).toBe(DEFAULT_TITLE);
    expect(saveSpy).not.toHaveBeenCalled();
  });

  it('marks the field erroneous and reports an empty submit instead of saving', () => {
    const { container } = renderToolbarTitle({ showSaveButton: true });
    const field = fieldOf(container);

    fireEvent.change(field, { target: { value: '   ' } });
    fireEvent.keyDown(field, { key: 'Enter' });

    expect(field.classList.contains('-error')).toBe(true);
    expect(field.value).toBe('');
    expect(saveSpy).not.toHaveBeenCalled();
    expect(emptySubmitSpy).toHaveBeenCalledTimes(1);

    fireEvent.change(field, { target: { value: 'Named after all' } });

    expect(field.classList.contains('-error')).toBe(false);
  });

  it('reports the emptied name once, though the field a running save disables hands its focus back', () => {
    const { container, rerender } = renderToolbarTitle({ showSaveButton: true });
    const field = fieldOf(container);

    fireEvent.change(field, { target: { value: '   ' } });
    fireEvent.keyDown(field, { key: 'Enter' });

    expect(emptySubmitSpy).toHaveBeenCalledTimes(1);

    // The caller's write disables the field while it runs, so the focus leaves it and re-enters the save
    // path with the same emptied name: the user made one claim, and it is reported once.
    rerender(createElement(ToolbarTitle, propsOf({ showSaveButton: true, inFlight: true })));
    fireEvent.focusOut(fieldOf(container), { relatedTarget: document.body });

    expect(emptySubmitSpy).toHaveBeenCalledTimes(1);
    expect(saveSpy).not.toHaveBeenCalled();
  });

  it('disables the field and queues no save while a save is in flight', () => {
    const { container } = renderToolbarTitle({ showSaveButton: true, inFlight: true });
    const field = fieldOf(container);

    expect(field.disabled).toBe(true);

    fireEvent.click(saveButtonOf(container));

    expect(saveSpy).not.toHaveBeenCalled();
  });

  it('shows the title the caller supplies after it changes', () => {
    const { container, rerender } = renderToolbarTitle();
    const field = fieldOf(container);

    fireEvent.change(field, { target: { value: 'Edited but never saved' } });

    rerender(createElement(ToolbarTitle, propsOf({ title: 'Saved on the server' })));

    expect(fieldOf(container).value).toBe('Saved on the server');
  });

  it('focuses and clears the field when the rename entry triggers editing', () => {
    const { container } = renderToolbarTitle();
    const field = fieldOf(container);

    expect(document.activeElement).not.toBe(field);

    fireEvent(titleContainerOf(container), new CustomEvent(TRIGGER_EDITING_EVENT, { bubbles: true }));

    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('');

    // A menu entry may hand the value to edit in the event's detail instead.
    fireEvent(field, new CustomEvent(TRIGGER_EDITING_EVENT, { bubbles: true, detail: RENAMED_TITLE }));

    expect(field.value).toBe(RENAMED_TITLE);
    expect(document.activeElement).toBe(field);
    expect(saveSpy).not.toHaveBeenCalled();
  });

  it('takes the keyboard back when a widget behind the toolbar takes it from the field a menu entry opened', () => {
    const { container } = renderToolbarTitle();
    const field = fieldOf(container);
    const elsewhere = document.createElement('input');
    document.body.appendChild(elsewhere);

    fireEvent(titleContainerOf(container), new CustomEvent(TRIGGER_EDITING_EVENT, { bubbles: true }));

    expect(document.activeElement).toBe(field);

    // A filter widget that initialises behind the toolbar moves the keyboard to itself a moment after
    // the entry's click, without the user pressing or typing anything. The request still stands, so the
    // field takes the keyboard back rather than the emptied name it left behind being reported as a
    // rename the user made.
    elsewhere.focus();

    expect(document.activeElement).toBe(field);
    expect(saveSpy).not.toHaveBeenCalled();
    expect(emptySubmitSpy).not.toHaveBeenCalled();

    elsewhere.remove();
  });

  it('hands the keyboard over once a field a running write disabled can hold it', () => {
    const { container, rerender } = renderToolbarTitle({ inFlight: true });

    fireEvent(titleContainerOf(container), new CustomEvent(TRIGGER_EDITING_EVENT, { bubbles: true }));

    expect(fieldOf(container).disabled).toBe(true);
    expect(document.activeElement).not.toBe(fieldOf(container));

    rerender(createElement(ToolbarTitle, propsOf({ inFlight: false })));

    expect(document.activeElement).toBe(fieldOf(container));
    expect(saveSpy).not.toHaveBeenCalled();
    expect(emptySubmitSpy).not.toHaveBeenCalled();
  });

  it('lets the keyboard go when the user presses outside the title', () => {
    const { container } = renderToolbarTitle();
    const elsewhere = document.createElement('input');
    document.body.appendChild(elsewhere);

    fireEvent(titleContainerOf(container), new CustomEvent(TRIGGER_EDITING_EVENT, { bubbles: true }));

    // A press outside the title is the user choosing another control: the request ends there, and the
    // emptied field they left commits the way it does for any user who leaves it empty. A field that
    // kept the keyboard for itself instead would report nothing at all.
    fireEvent.pointerDown(elsewhere);
    elsewhere.focus();

    expect(emptySubmitSpy).toHaveBeenCalledTimes(1);
    expect(saveSpy).not.toHaveBeenCalled();

    elsewhere.remove();
  });

  it('renders a hostile title as literal text', () => {
    const fixed = renderToolbarTitle({ title: HOSTILE_TITLE, editable: false });
    const label = mustFind<HTMLElement>(fixed.container, '.editable-toolbar-title--fixed');

    expect(label.textContent).toBe(HOSTILE_TITLE);

    const editable = renderToolbarTitle({ title: HOSTILE_TITLE });

    expect(fieldOf(editable.container).value).toBe(HOSTILE_TITLE);

    expect(document.querySelectorAll('img')).toHaveLength(0);
    expect(document.querySelectorAll('b')).toHaveLength(0);
  });
});
