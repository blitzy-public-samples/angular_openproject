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
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import type { ChangeEvent, ReactElement, RefCallback } from 'react';
import { apiGet } from '../api/client';
import { buildQueryString, sameOriginHref } from '../api/endpoints';
import { asRecord, extractCollection, findLink, readField } from '../api/hal';
import type { HalResourceShape } from '../api/hal';
import { useI18n } from '../i18n/useI18n';
import { useToast } from '../components/Toast';

/*
 * One applied filter of the advanced filter panel: its name, its operator and the editor of its
 * values, followed by the button that removes it. The row replaces the `query-filter` Angular
 * component and reproduces the DOM it renders, so the filter page object of the feature specs
 * finds the same hooks: `#filter_<id>`, `.advanced-filters--filter-name`,
 * `#operators-<id>` (`have_select`/`select … from:`), `.advanced-filters--filter-value`,
 * `#values-<id>`, `.advanced-filters--remove-filter-icon`.
 *
 * HAL relations this row reads, and nothing else:
 *
 * - `_links.filter` of the filter instance — the filter's identity. The document carries no `id`
 *   property, so the row id is the last segment of that href (`/api/v3/queries/filters/status`
 *   gives `status`), which is exactly what the Angular resource derives and what the specs select.
 * - `_links.operator` — the operator in force, and its translated name, so the select can render
 *   the current choice even before the schema has arrived.
 * - `_links.schema` — the filter instance schema document
 *   (`/api/v3/queries/filter_instance_schemas/<id>`), loaded once per row and followed through
 *   `sameOriginHref`. It holds the allowed operators (`operator._links.allowedValues`) and, per
 *   operator, the value schema (`_dependencies[0].dependencies[<operator href>].values`) with its
 *   `type` and its `_links.allowedValues`. `values` being absent for the selected operator is what
 *   makes the value cell empty, as `isValueRequired()` decides today. A row handed the `schema` the
 *   query form published uses that document and reads nothing: the API only inlines a schema's
 *   allowed values while it renders one for a form, so the form's copy is the one worth having.
 * - `values` (or `_links.values` for the custom-field list filters) of the filter instance — the
 *   values in force, and their names where the document carries them.
 *
 * When an operator's `_links.allowedValues` is a link instead of an inline collection, the
 * collection it points at is read once per row with `pageSize=-1` (the API's "maximum size"
 * value, which the server itself uses for allowed values) and the whole collection is handed to
 * the hosted editor, which then filters it locally. The Angular component does the same whenever
 * the collection is fully loaded; per-keystroke server search cannot be wired from here because
 * the search callback of the element is a function input, not an attribute.
 *
 * Value types ported, which are the ones the recorded baseline drives: `[1]String`, `[1]Float`,
 * `[1]Integer`, `[1]Date`, `[2]Date` and the `between` two-input variant of the date-time types,
 * plus the searchable and toggled multiselect. `[1]Boolean` keeps its operator select and renders
 * the empty value cell the Angular template renders, because the boolean editor it uses is an
 * Angular component that is not registered as a custom element. Every other value type renders the
 * same empty cell rather than an editor that would send the wrong payload.
 *
 * The value editors that are Angular custom elements (`opce-autocompleter`,
 * `opce-range-date-picker`, `opce-basic-single-date-picker`,
 * `opce-basic-single-datetime-picker`) are hosted as intrinsic tags and receive their inputs as
 * `data-*` JSON strings, which is how `populateInputsFromDataset` reads them. Those elements read
 * their inputs once, when they are created, so values that change for a reason other than the
 * editor itself — a restored URL, a reset query — are applied by remounting the editor, while the
 * value the editor just reported is echoed back without a remount.
 *
 * The row does not sit behind the query layer: no cache key exists for a filter schema, the read is
 * per instance and belongs to the row, and an effect with its own `AbortController` cancels it on
 * unmount. A failed read leaves the row with its operator select in place and reports the failure
 * once through the view's toast.
 */

/** The change one interaction of the row reports to the view that owns the query. */
export interface FilterValueChange {
  /** The operator the user picked, as the API names it (`=`, `!*`, `<>d`, …). */
  operator?:string;
  /** The values in force, as the ids the query payload carries. */
  values?:string[];
}

export interface FilterValueProps {
  /** The filter instance as the query document carries it. */
  filter:HalResourceShape;
  /**
   * The filter's schema as the query form publishes it, which is the document that carries the
   * operators the filter allows and the source of their values.
   *
   * Absent, the row reads the schema its own `schema` relation names. That document lists the
   * operators but holds no allowed values, because the API only inlines those for a form, so a row
   * given no schema offers no operator it could switch to.
   */
  schema?:HalResourceShape;
  /** Reports a change of the operator or of the values. */
  onChange:(next:FilterValueChange) => void;
  /** Removes the filter from the query. */
  onRemove:() => void;
  /** Focuses the value editor of a row that was just added. */
  shouldFocus?:boolean;
  /**
   * Reports that the row has taken the keyboard, which spends the `shouldFocus` request. The row of a filter
   * the user has just added takes the focus once: every later mount of its editor — the panel re-reading the
   * query form remounts it, and so does a restored URL — leaves the keyboard where the user has it.
   */
  onFocusTaken?:(id:string) => void;
}

/** One entry of the operator select, and of an inline allowed-values collection. */
interface SelectOption {
  /** The id the API addresses the entry by: the operator symbol, or the resource id. */
  id:string;
  /** The href the entry was read from. */
  href:string;
  /** The translated, or the API supplied, label of the entry. */
  name:string;
}

/** The allowed values of one operator, in whichever form the schema publishes them. */
type AllowedValues =
  | { kind:'collection'; options:SelectOption[] }
  | { kind:'link'; href:string }
  | { kind:'none' };

/** The value schema an operator resolves to. */
interface FilterSchema {
  /** Every operator the filter accepts. */
  operators:SelectOption[];
  /** The `values.type` of the operator in force, such as `[1]String`. */
  valueType:string|null;
  /** Whether the operator takes values at all. */
  valueRequired:boolean;
  /** Where the values an operator accepts come from. */
  allowedValues:AllowedValues;
}

/** What the row reads off the filter instance. */
interface FilterInstance {
  id:string;
  name:string;
  /** The operator in force, decoded (`=` rather than `%3D`), or `null`. */
  operator:string|null;
  /** The translated name of the operator in force. */
  operatorTitle:string|null;
  values:string[];
  /** Names the document carries for its own values, keyed by value id. */
  valueTitles:Record<string, string>;
  schemaHref:string|null;
}

/** The state of one HAL document the row reads. */
interface DocumentState<T> {
  document:T|null;
  error:unknown;
}

const STRING_VALUE_TYPE = '[1]String';
const INTEGER_VALUE_TYPE = '[1]Integer';
const FLOAT_VALUE_TYPE = '[1]Float';
const DATE_VALUE_TYPE = '[1]Date';
const DATE_RANGE_VALUE_TYPE = '[2]Date';
const DATE_TIME_VALUE_TYPE = '[1]DateTime';
const DATE_TIME_RANGE_VALUE_TYPE = '[2]DateTime';
const BOOLEAN_VALUE_TYPE = '[1]Boolean';

/** The operators that make an integer filter a number of days, as the Angular editor decides it. */
const DAY_OPERATORS = ['<t+', '>t+', 't+', '<t-', '>t-', 't-'];

/** The API's "maximum page size" value, used for a collection of allowed values. */
const ALL_ALLOWED_VALUES = -1;

/** Separator that turns a value list into one comparable signature. */
const VALUE_SEPARATOR = '\u0000';

/**
 * The row of one applied filter.
 *
 * The whole row is the `<li id="filter_<id>">` the filter list holds, so the component that renders
 * the panel renders these rows as its items and owns nothing of the row's own markup.
 */
export function FilterValue({
  filter, schema: publishedSchema, onChange, onRemove, shouldFocus = false, onFocusTaken,
}:FilterValueProps):ReactElement {
  const { t } = useI18n();
  const toast = useToast();

  const instance = useMemo(() => readFilterInstance(filter), [filter]);

  /**
   * Spends the focus request the moment the row holds the keyboard.
   *
   * The row asks its editor for the focus when the user adds the filter, and that ask is worth one focus: an
   * editor that mounts again later — the panel drops the schemas it holds while it re-reads the form the query
   * names, and the editor comes back when that read settles — would otherwise move the keyboard out of
   * whatever the user is typing in, which is a field of the toolbar as often as not.
   */
  const claimFocus = useCallback(() => {
    if (shouldFocus) {
      onFocusTaken?.(instance.id);
    }
  }, [instance.id, onFocusTaken, shouldFocus]);

  // The operator is drafted locally: the select has to answer the user immediately, and the view
  // that owns the query answers asynchronously whenever a change needs a round trip.
  const changeOperator = useCallback((operator:string) => {
    onChange({ operator });
  }, [onChange]);
  const [operator, setOperator] = useDraftValue(instance.operator ?? '', changeOperator);

  // The schema the form published wins. A row mounted without one reads the schema its own relation
  // names instead of asking the form for it, which keeps the row usable on its own.
  const schemaState = useHalDocument(
    publishedSchema === undefined ? instance.schemaHref : null,
    'schema',
    identityDocument,
  );
  const schemaDocument:unknown = publishedSchema ?? schemaState.document;
  const schema = useMemo(
    () => (schemaDocument === null || schemaDocument === undefined
      ? null
      : readFilterSchema(schemaDocument, operator)),
    [schemaDocument, operator],
  );

  const allowedValues:AllowedValues = schema?.allowedValues ?? { kind: 'none' };
  const collectionState = useHalDocument(
    allowedValues.kind === 'link' ? allowedValues.href : null,
    'allowedValues',
    readCollectionOptions,
    true,
  );

  const failure = schemaState.error ?? collectionState.error;
  const reportedFailure = useRef(false);

  useEffect(() => {
    if (failure === null || failure === undefined || reportedFailure.current) {
      return;
    }

    reportedFailure.current = true;
    toast.showApiError(failure, t('js.error.internal'));
  }, [failure, t, toast]);

  const operators = useMemo(
    () => withCurrentOperator(schema?.operators ?? [], instance),
    [schema, instance],
  );

  const options = allowedValues.kind === 'collection'
    ? allowedValues.options
    : collectionState.document ?? [];

  const revision = useExternalValuesRevision(instance.values);
  const changeValues = useCallback((values:string[]) => {
    revision.report(values);
    onChange({ values });
  }, [onChange, revision.report]);

  const selected = useMemo(
    () => resolveSelection(instance, options),
    [instance, options],
  );

  const valueType = schema?.valueType ?? null;
  const valueRequired = schema?.valueRequired ?? false;
  const editorKey = `${operator}:${revision.revision}`;
  const unit = DAY_OPERATORS.includes(operator) ? t('js.work_packages.time_relative.days') : '';

  function renderValueEditor():ReactElement|null {
    if (!valueRequired || valueType === null || valueType === BOOLEAN_VALUE_TYPE) {
      return null;
    }

    switch (valueType) {
      case INTEGER_VALUE_TYPE:
        return (
          <TextValueEditor
            key={editorKey}
            id={instance.id}
            inputType="number"
            value={instance.values[0] ?? ''}
            label={unit}
            shouldFocus={shouldFocus}
            onChange={changeValues}
          />
        );
      case STRING_VALUE_TYPE:
      case FLOAT_VALUE_TYPE:
        return (
          <TextValueEditor
            key={editorKey}
            id={instance.id}
            inputType="text"
            value={instance.values[0] ?? ''}
            label={t('js.work_packages.description_enter_text')}
            shouldFocus={shouldFocus}
            onChange={changeValues}
          />
        );
      case DATE_VALUE_TYPE:
      case DATE_TIME_VALUE_TYPE:
        return (
          <SingleDateValueEditor
            key={editorKey}
            id={instance.id}
            value={instance.values[0] ?? ''}
            dateTime={valueType === DATE_TIME_VALUE_TYPE}
            shouldFocus={shouldFocus}
            onChange={changeValues}
          />
        );
      case DATE_RANGE_VALUE_TYPE:
        return (
          <DateRangeValueEditor
            key={editorKey}
            id={instance.id}
            values={instance.values}
            shouldFocus={shouldFocus}
            onChange={changeValues}
          />
        );
      case DATE_TIME_RANGE_VALUE_TYPE:
        return (
          <TwoDateValueEditor
            key={editorKey}
            id={instance.id}
            values={instance.values}
            spacer={t('js.filter.value_spacer')}
            shouldFocus={shouldFocus}
            onChange={changeValues}
          />
        );
      default:
        // The editor shows from the row's first paint, as the replaced one did: a row whose value cell
        // was empty until a collection arrived is a row the filter panel's own page object finds
        // nothing to type into, and the filter it adds then keeps no value at all. The options it is
        // created with are the ones known at that moment — a linked collection that has not arrived is
        // an empty list — and the editor applies the list to the element it already has once it does.
        return (
          <MultiSelectValueEditor
            key={editorKey}
            id={instance.id}
            options={options}
            selected={selected}
            placeholder={t('js.placeholders.selection')}
            shouldFocus={shouldFocus}
            onChange={changeValues}
          />
        );
    }
  }

  return (
    <li
      id={`filter_${instance.id}`}
      className="advanced-filters--filter op-query-filter"
      // Focus does not bubble, `focusin` does, and React hands this handler the latter: the row learns that
      // its editor holds the keyboard whichever editor it is — a field of its own, or the ng-select input the
      // hosted element focuses inside itself.
      onFocus={claimFocus}
    >
      <label
        htmlFor={`operators-${instance.id}`}
        className="advanced-filters--filter-name"
      >
        <span title={instance.name}>{instance.name}</span>
      </label>

      <div className="advanced-filters--filter-operator">
        {/* The label the operator select is described by; the visible name carries the same text
            for sighted users, so the description is only read out. */}
        <label htmlFor={`operators-${instance.id}`} className="sr-only">
          {`${instance.name} ${t('js.filter.description.text_open_filter')}`}
        </label>
        <select
          required
          className="advanced-filters--select"
          id={`operators-${instance.id}`}
          name={`op[${instance.id}]`}
          value={operator}
          onChange={(event:ChangeEvent<HTMLSelectElement>) => setOperator(event.target.value)}
        >
          {operators.map((option) => (
            <option key={option.id} value={option.id}>{option.name}</option>
          ))}
        </select>
      </div>

      {/* One cell per row, rendered whether or not the operator takes a value, so the grid of the
          filter list keeps its alignment. */}
      <div className="advanced-filters--filter-value">{renderValueEditor()}</div>

      <div className="advanced-filters--remove-filter">
        <button type="button" className="spot-link" title={t('js.button_delete')} onClick={onRemove}>
          <span className="icon-close advanced-filters--remove-filter-icon" aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

interface TextValueEditorProps {
  id:string;
  inputType:'text'|'number';
  value:string;
  /** The visible label of the field: the unit of a number, or the prompt of a text field. */
  label:string;
  shouldFocus:boolean;
  onChange:(values:string[]) => void;
}

/**
 * The editor of a plain value: a text field for `[1]String` and `[1]Float`, a number field for
 * `[1]Integer`.
 *
 * The draft is local and reported on every keystroke, which is what the Angular editor's
 * `ngModel` binding does. An empty field clears the values instead of sending one empty string, so
 * a filter that was emptied is a filter without values.
 */
function TextValueEditor({
  id, inputType, value, label, shouldFocus, onChange,
}:TextValueEditorProps):ReactElement {
  const numeric = inputType === 'number';
  const [draft, setDraft] = useDraftValue(value, (next:string) => {
    onChange(next.length > 0 ? [next] : []);
  });

  return (
    <div id={`div-values-${id}`} className={numeric ? 'inline-label' : undefined}>
      <input
        id={`values-${id}`}
        name={`v[${id}]`}
        type={inputType}
        required
        className={numeric ? 'advanced-filters--number-field' : 'advanced-filters--text-field'}
        value={draft}
        autoFocus={shouldFocus}
        onChange={(event:ChangeEvent<HTMLInputElement>) => setDraft(event.target.value)}
      />
      <label htmlFor={`values-${id}`} className={numeric ? 'advanced-filters--affix' : 'sr-only'}>
        {label}
      </label>
    </div>
  );
}

interface MultiSelectValueEditorProps {
  id:string;
  options:SelectOption[];
  selected:SelectOption[];
  placeholder:string;
  shouldFocus:boolean;
  onChange:(values:string[]) => void;
}

/**
 * The searchable and the toggled multiselect, hosted rather than rebuilt.
 *
 * The element produces the ng-select markup the filter specs drive — `.ng-select-container`,
 * `ng-select`, `.ng-input input`, `.ng-value-label` and the dropdown the autocomplete helpers
 * select from — so none of it is reproduced here. Its inputs are attributes: the options and the
 * selection travel as JSON, and the selection is made of the very option objects the list holds,
 * so the element recognises an already selected value without a comparison callback.
 *
 * The field id travels as an input rather than as an attribute of the element, because the element
 * forwards it to the select it renders: that select is the node `#values-<id>` names, and putting
 * the id on the host as well would give the document two elements with one id.
 */
function MultiSelectValueEditor({
  id, options, selected, placeholder, shouldFocus, onChange,
}:MultiSelectValueEditorProps):ReactElement {
  const { ref, element } = useCustomElementEvent<HTMLElement>('change', (detail) => {
    onChange(idsOf(detail));
  });

  // The element reads its attributes once, in its constructor, and takes the same inputs as properties
  // from then on: the options a linked `allowedValues` collection resolves after the row was painted are
  // applied to the element that is already there, and so is the selection those options resolve. Giving
  // the editor a new identity instead would take the `.ng-input input` the filter page object types
  // into, and the `.ng-value-label` it reads the chips of, out of the document under it.
  useHostedInput(element, 'items', options, signatureOf(options));
  useHostedInput(element, 'model', selected, `${signatureOf(selected)}/${signatureOf(options)}`);

  return (
    <div id={`div-values-${id}`} className="inline-label ng-select-container">
      <opce-autocompleter
        ref={ref}
        className="advanced-filters--ng-select -multi-select"
        data-id={jsonAttribute(`values-${id}`)}
        data-multiple="true"
        data-hide-selected="true"
        data-close-on-select="false"
        data-virtual-scroll="true"
        data-default-data="false"
        data-focus-directly={jsonAttribute(shouldFocus)}
        data-bind-label={jsonAttribute('name')}
        data-placeholder={jsonAttribute(placeholder)}
        data-classes={jsonAttribute(selected.length === 0 ? { '-required-highlighting': true } : {})}
        data-items={jsonAttribute(options)}
        data-model={jsonAttribute(selected)}
        data-filters={jsonAttribute([])}
      />
    </div>
  );
}

interface SingleDateValueEditorProps {
  id:string;
  value:string;
  /** Whether the filter holds a date and a time, which only the date-time picker accepts. */
  dateTime:boolean;
  shouldFocus:boolean;
  onChange:(values:string[]) => void;
}

/** The editor of `[1]Date` and `[1]DateTime`: one picker, whose input carries the field's id. */
function SingleDateValueEditor({
  id, value, dateTime, shouldFocus, onChange,
}:SingleDateValueEditorProps):ReactElement {
  const { ref, element } = useCustomElementEvent<HTMLElement>('valueChange', (detail) => {
    const next = typeof detail === 'string' ? detail : '';
    onChange(next.length > 0 ? [next] : []);
  });

  useFocusInside(element, shouldFocus);

  return (
    <div id={`div-values-${id}`} className="inline-label">
      {dateTime
        ? (
          <opce-basic-single-datetime-picker
            ref={ref}
            className="advanced-filters--date-field"
            data-id={jsonAttribute(`values-${id}`)}
            data-name={jsonAttribute(`v[${id}]`)}
            data-value={jsonAttribute(value.length > 0 ? value : null)}
            data-required="true"
          />
        )
        : (
          <opce-basic-single-date-picker
            ref={ref}
            className="advanced-filters--date-field"
            data-id={jsonAttribute(`values-${id}`)}
            data-name={jsonAttribute(`v[${id}]`)}
            data-value={jsonAttribute(value.length > 0 ? value : null)}
            data-required="true"
          />
        )}
    </div>
  );
}

interface DateRangeValueEditorProps {
  id:string;
  values:string[];
  shouldFocus:boolean;
  onChange:(values:string[]) => void;
}

/**
 * The editor of `[2]Date`, and of the `between` operator of a date filter: one range picker.
 *
 * Its input carries `data-test-selector="op-basic-range-date-picker"`, which is the hook the
 * filter page object looks for before it types a range, so a date range is filled the way it
 * always has been.
 */
function DateRangeValueEditor({
  id, values, shouldFocus, onChange,
}:DateRangeValueEditorProps):ReactElement {
  const { ref, element } = useCustomElementEvent<HTMLElement>('valueChange', (detail) => {
    const next = datesOf(detail);
    onChange(next.every((date) => date === '') ? [] : next);
  });

  useFocusInside(element, shouldFocus);

  return (
    <div id={`div-values-${id}`} className="inline-label">
      <opce-range-date-picker
        ref={ref}
        className="advanced-filters--date-field"
        data-id={jsonAttribute(`values-${id}`)}
        data-name={jsonAttribute(`v[${id}]`)}
        data-value={jsonAttribute(values)}
      />
    </div>
  );
}

interface TwoDateValueEditorProps {
  id:string;
  values:string[];
  /** The text between the two fields. */
  spacer:string;
  shouldFocus:boolean;
  onChange:(values:string[]) => void;
}

/**
 * The editor of `[2]DateTime`: two pickers whose inputs carry the `-begin` and `-end` ids the
 * filter page object types into when it fills a `between` value.
 */
function TwoDateValueEditor({
  id, values, spacer, shouldFocus, onChange,
}:TwoDateValueEditorProps):ReactElement {
  const begin = values[0] ?? '';
  const end = values[1] ?? '';

  const beginPicker = useCustomElementEvent<HTMLElement>('valueChange', (detail) => {
    onChange([typeof detail === 'string' ? detail : '', end]);
  });
  const endPicker = useCustomElementEvent<HTMLElement>('valueChange', (detail) => {
    onChange([begin, typeof detail === 'string' ? detail : '']);
  });

  useFocusInside(beginPicker.element, shouldFocus);

  return (
    <div id={`div-values-${id}`} className="inline-label">
      <opce-basic-single-datetime-picker
        ref={beginPicker.ref}
        className="advanced-filters--date-field"
        data-id={jsonAttribute(`values-${id}-begin`)}
        data-name={jsonAttribute(`v[${id}]-begin`)}
        data-value={jsonAttribute(begin.length > 0 ? begin : null)}
        data-required="true"
      />
      <span className="advanced-filters--affix">{spacer}</span>
      <opce-basic-single-datetime-picker
        ref={endPicker.ref}
        className="advanced-filters--date-field"
        data-id={jsonAttribute(`values-${id}-end`)}
        data-name={jsonAttribute(`v[${id}]-end`)}
        data-value={jsonAttribute(end.length > 0 ? end : null)}
      />
    </div>
  );
}

/**
 * A value the user is editing, kept beside the value the view holds.
 *
 * The row is controlled by the view that owns the query, and that view answers asynchronously, so
 * the field on screen has to follow the keystroke rather than the last answer. A value that
 * arrives from outside — a restored URL, a reset query — replaces the draft; a value the field
 * itself just reported does not, because it is already what the field shows.
 */
function useDraftValue(external:string, commit:(value:string) => void):[string, (value:string) => void] {
  const [draft, setDraft] = useState(external);
  const reported = useRef(external);

  useEffect(() => {
    if (external === reported.current) {
      return;
    }

    reported.current = external;
    setDraft(external);
  }, [external]);

  const change = useCallback((value:string) => {
    reported.current = value;
    setDraft(value);
    commit(value);
  }, [commit]);

  return [draft, change];
}

interface ExternalValuesRevision {
  /** Bumped whenever the values changed for a reason other than the editor. */
  revision:number;
  /** Records the values an editor reported, so their echo is not mistaken for an outside change. */
  report:(values:string[]) => void;
}

/**
 * Tells an outside change of the values from the echo of the editors' own change.
 *
 * The hosted editors read their inputs once, when they are created, so they can only be brought in
 * step with values they did not report by being remounted. The revision is the remount trigger: it
 * changes when the values change from outside, and stays put while the view echoes back the value
 * the editor has just reported.
 */
function useExternalValuesRevision(values:string[]):ExternalValuesRevision {
  const signature = values.join(VALUE_SEPARATOR);
  const [revision, setRevision] = useState(0);
  const current = useRef(signature);
  const reported = useRef<string|null>(null);

  useEffect(() => {
    if (signature === current.current) {
      return;
    }

    current.current = signature;

    if (signature === reported.current) {
      return;
    }

    setRevision((previous) => previous + 1);
  }, [signature]);

  const report = useCallback((next:string[]) => {
    reported.current = next.join(VALUE_SEPARATOR);
  }, []);

  return { revision, report };
}

interface CustomElementBinding<T extends HTMLElement> {
  ref:RefCallback<T>;
  element:T|null;
}

/** The entries of a list of options as one string, so a list is applied when its entries change. */
function signatureOf(options:SelectOption[]):string {
  return options.map((option) => option.id).join(VALUE_SEPARATOR);
}

/** The inputs the hosted autocompleter declares, which are the ones the row assigns in place. */
interface HostedAutocompleter extends HTMLElement {
  items?:SelectOption[];
  model?:SelectOption[];
}

/**
 * Applies one input of the hosted autocompleter to the element that is already in the document.
 *
 * `populateInputsFromDataset` reads the element's `data-*` attributes once, in the constructor, and the
 * component treats the same names as `@Input`s afterwards: assigning one runs its `ngOnChanges`, which
 * hands the value to the ng-select it renders. So a list that arrives after the row was painted reaches
 * the control without the element being replaced, and the markup the page objects hold stays in place.
 */
function useHostedInput<K extends keyof HostedAutocompleter>(
  element:HTMLElement|null,
  name:K,
  value:HostedAutocompleter[K],
  signature:string,
):void {
  useEffect(() => {
    if (element !== null) {
      (element as HostedAutocompleter)[name] = value;
    }
    // The signature names the entries of the list being applied: the input is assigned when those change,
    // and not on every render, where the row may hold a fresh array of the same entries.
  }, [element, name, signature]);
}

/**
 * Listens for one custom event of a hosted Angular element.
 *
 * Angular elements publish their outputs as `CustomEvent`s on the element itself, so the listener is
 * attached and detached here rather than through a React handler name. The handler is held in a ref
 * so a listener attached once keeps calling the current render's handler, and the listener is
 * removed with the same reference it was added with when the element or the event name changes.
 */
function useCustomElementEvent<T extends HTMLElement>(
  eventName:string,
  handler:(detail:unknown) => void,
):CustomElementBinding<T> {
  const [element, setElement] = useState<T|null>(null);
  const handlerRef = useRef(handler);

  useEffect(() => {
    handlerRef.current = handler;
  }, [handler]);

  useEffect(() => {
    if (element === null) {
      return undefined;
    }

    const listener = (event:Event):void => {
      handlerRef.current((event as CustomEvent<unknown>).detail);
    };

    element.addEventListener(eventName, listener);

    return () => {
      element.removeEventListener(eventName, listener);
    };
  }, [element, eventName]);

  const ref = useCallback((node:T|null) => {
    setElement(node);
  }, []);

  return { ref, element };
}

/**
 * Focuses the field of a hosted date picker when the row is the one that was just added.
 *
 * The focus belongs to the editor's own input — the element itself is not focusable — and that
 * input exists only once the element has rendered, so a frame is waited for when it is not there
 * yet.
 */
function useFocusInside(element:HTMLElement|null, shouldFocus:boolean):void {
  useEffect(() => {
    if (!shouldFocus || element === null) {
      return undefined;
    }

    const focusInput = ():void => {
      element.querySelector<HTMLInputElement>('input')?.focus();
    };

    if (element.querySelector('input') !== null) {
      focusInput();

      return undefined;
    }

    const frame = window.requestAnimationFrame(focusInput);

    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [element, shouldFocus]);
}

/**
 * Reads one HAL document the row needs, and forgets it when the row goes away.
 *
 * The address is the one the API published, checked with `sameOriginHref` before it is followed, so
 * nothing here builds a URL of its own. A request still in flight when the row unmounts is aborted
 * instead of resolving into a tree that no longer exists. `allValues` asks for the whole collection,
 * which is what a collection of allowed values wants.
 */
function useHalDocument<T>(
  href:string|null,
  rel:string,
  parse:(document:unknown) => T,
  allValues = false,
):DocumentState<T> {
  const [state, setState] = useState<DocumentState<T>>({ document: null, error: null });

  useEffect(() => {
    if (href === null) {
      setState({ document: null, error: null });

      return undefined;
    }

    let target:string;

    try {
      target = allValues
        ? withAllValues(sameOriginHref(href, rel))
        : sameOriginHref(href, rel);
    } catch (error) {
      setState({ document: null, error });

      return undefined;
    }

    const controller = new AbortController();
    let active = true;

    setState({ document: null, error: null });

    apiGet<unknown>(target, { signal: controller.signal })
      .then((document) => {
        if (active) {
          setState({ document: parse(document), error: null });
        }
      })
      .catch((error:unknown) => {
        if (active && !isCancellation(error)) {
          setState({ document: null, error });
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [href, rel, parse, allValues]);

  return state;
}

/** Returns a document unchanged, for a caller that reads it later rather than here. */
function identityDocument(document:unknown):unknown {
  return document;
}

/**
 * Reads the filter instance the query document embeds.
 *
 * The id comes from the last segment of the `filter` relation rather than from a property, because
 * the document carries none: `QueryFilterInstanceResource` derives it from the same href, and that
 * is the id `#filter_<id>`, `#operators-<id>` and `#values-<id>` are made of.
 */
function readFilterInstance(filter:HalResourceShape):FilterInstance {
  const operatorLink = findLink(filter, 'operator');
  const schemaLink = findLink(filter, 'schema');
  const id = lastSegment(findLink(filter, 'filter')?.href) || lastSegment(findLink(filter, 'self')?.href);
  const { values, titles } = readValues(filter);

  return {
    id,
    name: readField(asRecord(filter), 'name') ?? id,
    operator: operatorIdFromHref(operatorLink?.href),
    operatorTitle: operatorLink?.title ?? null,
    values,
    valueTitles: titles,
    schemaHref: schemaLink?.href ?? null,
  };
}

/**
 * The values in force, and whichever names the document carries for them.
 *
 * A filter on plain values publishes them as ids; a filter on records publishes the links, whose
 * titles are the names the chips show. Both shapes are read, so a value keeps its name whichever
 * way the API describes it.
 */
function readValues(filter:HalResourceShape):{ values:string[]; titles:Record<string, string> } {
  const document = asRecord(filter);
  const property = document?.values;

  if (Array.isArray(property)) {
    return {
      values: property.map(toValueString).filter((value) => value !== ''),
      titles: {},
    };
  }

  const linked = asRecord(document?._links)?.values;

  if (!Array.isArray(linked)) {
    return { values: [], titles: {} };
  }

  const values:string[] = [];
  const titles:Record<string, string> = {};

  linked.forEach((entry) => {
    const link = asRecord(entry);
    const id = lastSegment(readField(link, 'href'));

    if (id === '') {
      return;
    }

    values.push(id);

    const title = readField(link, 'title');

    if (title !== undefined) {
      titles[id] = title;
    }
  });

  return { values, titles };
}

/**
 * Merges the operator in force into the list the schema published.
 *
 * Until the schema has arrived, and after a read that failed, the select still shows the operator
 * the filter is on, with the name the filter document gives it, so the row stays usable and keeps
 * reporting the state the query is in.
 */
function withCurrentOperator(operators:SelectOption[], instance:FilterInstance):SelectOption[] {
  if (instance.operator === null) {
    return operators;
  }

  if (operators.some((option) => option.id === instance.operator)) {
    return operators;
  }

  return [
    {
      id: instance.operator,
      href: '',
      name: instance.operatorTitle ?? instance.operator,
    },
    ...operators,
  ];
}

/**
 * The selection the editor shows, made of the option objects the list itself holds.
 *
 * Sharing the objects is what lets the element tell an already selected value from a selectable
 * one, so a value is looked up in the loaded options and only a value with no option at all gets an
 * entry of its own — named from the document where the document named it.
 */
function resolveSelection(instance:FilterInstance, options:SelectOption[]):SelectOption[] {
  return instance.values.map((value) => {
    const option = options.find((candidate) => candidate.id === value);

    if (option !== undefined) {
      return option;
    }

    return {
      id: value,
      href: '',
      name: instance.valueTitles[value] ?? value,
    };
  });
}

/**
 * The ids of the values an editor reported.
 *
 * The element reports the option objects it holds; a value that arrives as a plain id is read as
 * it is, so the row reports ids whichever shape the element uses.
 */
function idsOf(detail:unknown):string[] {
  const entries = Array.isArray(detail) ? detail : [detail];

  return entries
    .map((entry) => {
      const record = asRecord(entry);

      if (record === undefined) {
        return typeof entry === 'string' ? entry : '';
      }

      return readField(record, 'id') ?? readField(record, 'href') ?? '';
    })
    .filter((id) => id !== '');
}

/** The dates a date editor reported, an absent date reading as an empty one. */
function datesOf(detail:unknown):string[] {
  if (!Array.isArray(detail)) {
    return [];
  }

  return detail.map((entry) => (typeof entry === 'string' ? entry : ''));
}

/** Reads the operators a filter schema allows. */
function readOperatorOptions(document:unknown):SelectOption[] {
  const allowed = asRecord(asRecord(asRecord(document)?.operator)?._links)?.allowedValues;

  if (!Array.isArray(allowed)) {
    return [];
  }

  return allowed
    .map(readSelectOption)
    .filter((option):option is SelectOption => option !== undefined);
}

/**
 * Whether the operator a filter is on demands at least one value, as the filter's schema describes it.
 *
 * The panel asks this of a filter it is about to hand to the view, because the API refuses a query
 * carrying a filter that demands a value and holds none; the row asks it to know whether to render a
 * value editor at all. A filter no schema describes answers `false`: nothing then states that its
 * operator takes a value, and such a filter was itself read from a query the API had accepted.
 */
export function operatorNeedsValues(schema:HalResourceShape|undefined, operator:string):boolean {
  if (schema === undefined) {
    return false;
  }

  return readFilterSchema(schema, operator).valueRequired;
}

/**
 * Reads the schema of the operator in force.
 *
 * A filter instance schema describes every operator the filter accepts, and describes the values
 * of each of them in a dependency keyed by the operator's href. The value schema of the operator in
 * force is therefore that dependency's `values`, and its absence is what tells the row the operator
 * takes no value.
 */
function readFilterSchema(document:unknown, operator:string):FilterSchema {
  const operators = readOperatorOptions(document);
  const values = valuesSchemaFor(document, operators, operator);

  return {
    operators,
    valueType: readField(values, 'type') ?? null,
    valueRequired: values !== undefined,
    allowedValues: readAllowedValues(values),
  };
}

function valuesSchemaFor(
  document:unknown,
  operators:SelectOption[],
  operator:string,
):Record<string, unknown>|undefined {
  const operatorHref = operators.find((option) => option.id === operator)?.href;

  if (operatorHref !== undefined) {
    const dependency = asRecord(dependencyMap(document)[operatorHref]);
    const values = asRecord(dependency?.values);

    if (values !== undefined) {
      return values;
    }
  }

  // A filter that describes its values once, outside the per-operator dependencies, keeps them
  // here; the dependencies of such a filter only narrow what the operator accepts.
  return asRecord(asRecord(document)?.values);
}

/**
 * The relation a filter instance schema keeps its per-operator schemas under.
 *
 * Held as a constant because the repository's lint rules require dot notation for a literal key and
 * then warn about the leading underscore; reading it through a name satisfies both.
 */
const DEPENDENCIES_KEY = '_dependencies';

/** The per-operator schemas a filter instance schema carries, keyed by operator href. */
function dependencyMap(document:unknown):Record<string, unknown> {
  const dependencies = asRecord(document)?.[DEPENDENCIES_KEY];
  const first = Array.isArray(dependencies) ? asRecord(dependencies[0]) : undefined;

  return asRecord(first?.dependencies) ?? {};
}

/** Reads where the values an operator accepts come from. */
function readAllowedValues(valuesSchema:Record<string, unknown>|undefined):AllowedValues {
  const allowed = asRecord(valuesSchema?._links)?.allowedValues;

  if (Array.isArray(allowed)) {
    return {
      kind: 'collection',
      options: allowed
        .map(readSelectOption)
        .filter((option):option is SelectOption => option !== undefined),
    };
  }

  const href = readField(asRecord(allowed), 'href');

  return href === undefined ? { kind: 'none' } : { kind: 'link', href };
}

/** Reads one published link as an option: its id from the href, its label from the title. */
function readSelectOption(entry:unknown):SelectOption|undefined {
  const link = asRecord(entry);
  const href = readField(link, 'href') ?? '';
  const id = decodeSegment(lastSegment(href));
  const name = readField(link, 'title') ?? readField(link, 'name') ?? '';

  if (id === '') {
    return undefined;
  }

  return { id, href, name: name === '' ? id : name };
}

/**
 * Reads a collection of allowed values as the options an editor selects from.
 *
 * The id is the resource id the API published, falling back to the id its own link ends with, and
 * the name is the one the collection carries, so a selected value is shown by name rather than by
 * id.
 */
function readCollectionOptions(document:unknown):SelectOption[] {
  let elements:unknown[];

  try {
    elements = extractCollection<unknown>(document);
  } catch {
    // A response that carries no collection is a failed read, and an empty option list is what the
    // editor can do with it; the request itself already succeeded.
    return [];
  }

  return elements
    .map((element) => {
      const record = asRecord(element);
      const self = asRecord(asRecord(record?._links)?.self);
      const href = readField(self, 'href') ?? '';
      const id = readField(record, 'id') ?? lastSegment(href);
      const name = readField(record, 'name') ?? '';

      if (id === '') {
        return undefined;
      }

      return { id, href, name: name === '' ? id : name };
    })
    .filter((option):option is SelectOption => option !== undefined);
}

/**
 * The id an href ends with, decoded.
 *
 * The filter instance spells its operator link with an escaped value (`%3D` for `=`) while the
 * schema publishes the same operator unescaped, so both are compared as the operator they name
 * rather than as the strings they were written with.
 */
function operatorIdFromHref(href:string|undefined|null):string|null {
  const id = decodeSegment(lastSegment(href));

  return id === '' ? null : id;
}

/** The last path segment of an href, without a query string or a fragment. */
function lastSegment(href:string|undefined|null):string {
  if (typeof href !== 'string' || href.trim() === '') {
    return '';
  }

  const path = href.split('?')[0].split('#')[0];
  const segments = path.split('/').filter((segment) => segment !== '');

  return segments.length === 0 ? '' : segments[segments.length - 1];
}

/** A path segment as the value it addresses. */
function decodeSegment(segment:string):string {
  try {
    return decodeURIComponent(segment);
  } catch {
    // A segment that is not valid percent-encoding is used as it stands rather than dropped.
    return segment;
  }
}

/** A published value as the string the query payload carries. */
function toValueString(value:unknown):string {
  if (typeof value === 'string') {
    return value;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  return '';
}

/** An attribute value a hosted element parses as JSON. */
function jsonAttribute(value:unknown):string {
  return JSON.stringify(value) ?? 'null';
}

/** Appends the API's "maximum size" page size to a collection href. */
function withAllValues(href:string):string {
  if (href.includes('pageSize=')) {
    return href;
  }

  const query = buildQueryString({ pageSize: ALL_ALLOWED_VALUES });

  return href.includes('?') ? `${href}&${query.slice(1)}` : `${href}${query}`;
}

/** Whether a rejection is the cancellation of a request rather than its failure. */
function isCancellation(error:unknown):boolean {
  const name = asRecord(error)?.name;

  return name === 'AbortError';
}

