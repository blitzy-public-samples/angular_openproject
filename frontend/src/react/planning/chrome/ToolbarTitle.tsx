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

import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, FocusEvent, KeyboardEvent } from 'react';
import { useI18n } from '../i18n/useI18n';

/**
 * Event a "Rename view" entry dispatches to open the title for editing.
 *
 * It carries the same name the Angular component listens for, so a menu entry written
 * against either implementation drives this one: dispatch it bubbling on the title field
 * and this component takes focus. The event exists only for imperative activation; a click
 * into the field needs no event.
 */
export const TRIGGER_EDITING_EVENT = 'op:selectableTitle:trigger';

/**
 * The title field's `name`, which is also how the page objects find it:
 * `have_field('editable-toolbar-title')`, `fill_in 'editable-toolbar-title'`.
 */
export const SELECTABLE_TITLE_IDENTIFIER = 'editable-toolbar-title';

export interface ToolbarTitleProps {
  title:string;
  /** Decided by the permission Rails and the query response report; never evaluated here. */
  editable:boolean;
  /**
   * Derived from the URL's `query_props` by the caller. When set, the field renders the
   * `-changed` modifier and the save button, exactly as the Angular `showSave` does.
   */
  showSaveButton:boolean;
  /** True while the caller's save request is running; the field is disabled meanwhile. */
  inFlight?:boolean;
  onSave:(name:string) => void;
  onEmptySubmit?:() => void;
}

const INPUT_CLASSES = 'editable-toolbar-title--input -border-on-hover-only toolbar--editable-toolbar ellipsis';
const SHIM_CLASSES = 'editable-toolbar-title--input editable-toolbar-title--input-shim toolbar--editable-toolbar';

/**
 * The layout the replaced component's own stylesheet gave this markup.
 *
 * `editable-toolbar-title` carries these rules in `editable-toolbar-title.sass`, scoped to the Angular component
 * that rendered them, so React's DOM receives none of them: the container would be a plain block and its three
 * parts — the save button, the field and the shim — three stacked rows instead of the three columns of one row.
 * The toolbar would then be 36px tall as the plain label, 72px with the field and 108px once the save button is
 * shown, and every change of the title's state moves everything below it: the planner's timeline jumps by up to
 * two rows' height after its cards are already drawn, and a press aimed at one of them lands on the one drawn
 * there instead. The declarations are the component's own; the class rules the global stylesheets hold still
 * write the colours, the font and the hover behaviour.
 */
const CONTAINER_STYLE:CSSProperties = {
  display: 'grid',
  alignItems: 'center',
  gridTemplateColumns: 'auto auto 1fr',
};

/** The save button's own column, so the field keeps the second one whether the button is shown or not. */
const SAVE_STYLE:CSSProperties = { gridArea: '1 / 1' };

/** The field's cell: the second column, sized by the wider of the field and the shim laid over it. */
const FIELD_STYLE:CSSProperties = {
  display: 'block', gridArea: '1 / 2', paddingLeft: '5px', width: 'auto', minWidth: '1em',
};

/**
 * The shim: the field's box, laid over the field in the same cell, which keeps that cell a little wider than the
 * text so a long title starts ellipsising only once it has really outgrown the toolbar. `visibility` keeps its
 * box — the cell stays wider than the text — while taking it out of everything a reader or a selector sees,
 * because a visible second `.editable-toolbar-title--input` would be a second match for the element the page
 * objects type into. `white-space: pre` keeps its trailing spaces measurable, and the box rules are the ones the
 * component's element selector gave the `<input-shim>` it rendered, so the shim measures like the field.
 */
const SHIM_STYLE:CSSProperties = {
  display: 'block',
  gridArea: '1 / 2',
  width: 'auto',
  minWidth: '1em',
  padding: '0.375rem',
  paddingLeft: '5px',
  border: '1px solid transparent',
  margin: 0,
  visibility: 'hidden',
  whiteSpace: 'pre',
};

/**
 * The hidden shim sits in the same grid cell as the field and keeps that cell a little wider
 * than the text, so a long title starts ellipsising only once it has really outgrown the
 * toolbar. The Angular template appends the same pair of non-breaking spaces.
 */
const SHIM_TRAILING_SPACES = '\u00A0\u00A0';

/**
 * How long a submitted title stays guarded against a second submit. The Angular component
 * uses the same window: the blur it performs before emitting re-enters its own save path.
 */
const RELEASE_GUARD_MS = 100;

/**
 * Title of the page's view: an editable field with a save button, or the plain label the
 * calendar shows when the user may not rename the view.
 *
 * Presentational and stateless as far as the server is concerned: it owns only the field's
 * text while it is being edited, calls `onSave` once per submit, and issues no request. The
 * classes, the field's `name` and DOM order reproduce `editable-toolbar-title` because three
 * page objects select on them (`Components::WorkPackages::QueryTitle`,
 * `Pages::TeamPlanner#expect_title`, `Pages::Calendar#expect_title`).
 */
export function ToolbarTitle({
  title,
  editable,
  showSaveButton,
  inFlight = false,
  onSave,
  onEmptySubmit,
}:ToolbarTitleProps) {
  const { t } = useI18n();
  const [current, setCurrent] = useState(title);
  const [emptySubmitted, setEmptySubmitted] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  const releaseTimerRef = useRef<number | undefined>(undefined);

  // The prop is the server's value, so a change to it replaces what the field shows — the
  // save round trip, a switch to another view, or a reload of the query all arrive this way.
  useEffect(() => {
    setCurrent(title);
  }, [title]);

  useEffect(() => () => {
    window.clearTimeout(releaseTimerRef.current);
  }, []);

  const save = (value:string, force = false):void => {
    const trimmed = value.trim();
    setCurrent(trimmed);

    // Avoid double saving. The guard stands in front of the empty branch too: emptying the field is a
    // write of the caller's, and the field is disabled while that write runs, so the focus leaving the
    // disabled field re-enters here and would report the same emptied name a second time.
    if (submittingRef.current || inFlight) {
      return;
    }

    if (trimmed === '') {
      setEmptySubmitted(true);
      inputRef.current?.focus();
      onEmptySubmit?.();
      return;
    }

    setEmptySubmitted(false);

    if (!force && trimmed === title) {
      return; // Nothing changed.
    }

    submittingRef.current = true;
    window.clearTimeout(releaseTimerRef.current);
    // Released on a timer rather than when the caller clears `inFlight`: a rejected save may
    // never set that prop, and the guard must not outlive the submit it protects.
    releaseTimerRef.current = window.setTimeout(() => {
      submittingRef.current = false;
    }, RELEASE_GUARD_MS);

    inputRef.current?.blur();
    onSave(trimmed);
  };

  const reset = ():void => {
    setEmptySubmitted(false);
    setCurrent(title);
  };

  const handleKeyDown = (event:KeyboardEvent<HTMLInputElement>):void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      save(event.currentTarget.value);
    } else if (event.key === 'Escape') {
      reset();
    }
  };

  // Leaving the field for anything outside the container commits the edit; moving between the
  // field and the save button, which live in the same container, does not.
  const handleFocusOut = (event:FocusEvent<HTMLDivElement>):void => {
    const next = event.relatedTarget;

    if (next instanceof Node && containerRef.current?.contains(next)) {
      return;
    }

    save(current);
  };

  useEffect(() => {
    const container = containerRef.current;

    if (container === null) {
      return undefined;
    }

    const triggerEditing = (event:Event):void => {
      setEmptySubmitted(false);
      setCurrent((event as CustomEvent<string | undefined>).detail ?? '');
      // Focused synchronously: nothing this handler renders gates the field, and a deferred
      // focus would race the "Rename view" spec that asserts focus straight afterwards.
      inputRef.current?.focus();
      event.stopPropagation();
    };

    container.addEventListener(TRIGGER_EDITING_EVENT, triggerEditing);

    return () => {
      container.removeEventListener(TRIGGER_EDITING_EVENT, triggerEditing);
    };
    // Re-attached when the editable branch replaces the container.
  }, [editable]);

  if (!editable) {
    // The Angular template can also mark this branch `-disabled` or `-small`. Neither caller
    // passes those inputs, so the modifiers are not rendered rather than invented here.
    return (
      <div className="editable-toolbar-title--fixed" title={title}>{title}</div>
    );
  }

  const placeholder = t('js.work_packages.query.rename_query_placeholder');
  // The Angular template binds `-error` to its live emptiness check. Here it follows the
  // submit instead, so clearing the field on the way to a corrected title does not paint the
  // error state before the user has claimed to be done.
  const inputClasses = [
    INPUT_CLASSES,
    showSaveButton ? '-changed' : null,
    emptySubmitted ? '-error' : null,
  ].filter(Boolean).join(' ');

  return (
    <div
      ref={containerRef}
      className="editable-toolbar-title--container"
      style={CONTAINER_STYLE}
      onBlur={handleFocusOut}
    >
      {showSaveButton && (
        <button
          type="button"
          className="spot-link editable-toolbar-title--save"
          style={SAVE_STYLE}
          title={t('js.label_view_has_changed')}
          onClick={() => save(current, true)}
        >
          <span className="icon icon-save icon-no-color" aria-hidden="true" />
        </button>
      )}
      <input
        ref={inputRef}
        type="text"
        name={SELECTABLE_TITLE_IDENTIFIER}
        size={1}
        aria-required="true"
        className={inputClasses}
        style={FIELD_STYLE}
        placeholder={placeholder}
        aria-label={`${t('js.work_packages.query.click_to_edit_query_name')} ${t('js.label_press_enter_to_save')}`}
        value={current}
        disabled={inFlight}
        onChange={(event) => {
          setCurrent(event.currentTarget.value);
          setEmptySubmitted(false);
        }}
        onKeyDown={handleKeyDown}
      />
      {/* The Angular template uses an `<input-shim>` element so that its own rule carries
          lower specificity than the rules writing to this cell. React 19 rejects a tag the
          typings do not declare, so this is a span carrying that element's box rules and the
          cell placement of the field it shadows. */}
      <span className={SHIM_CLASSES} style={SHIM_STYLE} aria-hidden="true">
        {current === '' ? placeholder : current}
        {current === '' ? null : SHIM_TRAILING_SPACES}
      </span>
    </div>
  );
}
