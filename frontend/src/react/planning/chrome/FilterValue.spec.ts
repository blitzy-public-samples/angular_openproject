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

// One applied filter row, asserted through the hooks the filter feature specs and the Rails filter page
// object select on: `#filter_<id>`, `.advanced-filters--filter-name`, `select#operators-<id>` (driven
// there with `have_select` and `select … from:`), `.advanced-filters--filter-value`, `#values-<id>`,
// `#values-<id>-begin`/`-end` and `.advanced-filters--remove-filter-icon`.
//
// The row hosts the Angular value editors as intrinsic custom elements, so what is pinned here is the
// tag name and the JSON `data-*` inputs each one receives — never the ng-select markup those elements
// build for themselves. The field id travels as an input rather than as the host's own id, because the
// element forwards it to the input it renders, and that forwarded input is the node `#values-<id>` names.
//
// Every fixture is a filter instance as the query document embeds it plus the filter instance schema the
// API answers for it, because the schema's value `type` is what decides which editor renders: `[1]String`
// and `[1]Integer` a plain field, `[1]Date` and `[1]DateTime` one picker, `[2]Date` the range picker the
// `between` operator of a date filter publishes, `[2]DateTime` a begin and an end picker, and a
// collection-valued type such as `[]User` the hosted multiselect. A row can also be handed the schema the
// query form published, which is the copy that carries the allowed operators; it then reads nothing.

import {
  act, cleanup, fireEvent, render, waitFor,
} from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { ToastProvider } from '../components/Toast';
import { FilterValue } from './FilterValue';
import type { FilterValueProps } from './FilterValue';

/** The filter of every fixture: its id is the last segment of its `filter` relation, as the API derives it. */
const FILTER_ID = 'type';
const FILTER_NAME = 'Type';

const SCHEMA_HREF = `/api/v3/queries/filter_instance_schemas/${FILTER_ID}`;
const USERS_HREF = '/api/v3/users';

/** The operator the fixtures are on, and the one a case switches to. */
const EQUALS_HREF = '/api/v3/queries/operators/%3D';
const EQUALS_ID = '=';
const EQUALS_TITLE = 'is';
const NOT_HREF = '/api/v3/queries/operators/%21';
const NOT_ID = '!';
const NOT_TITLE = 'is not';

/**
 * The keys the row asks the global translator for. The spec asserts these instead of the strings behind
 * them, so a locale or a translation change cannot make it fail while a renamed key still does.
 */
const DELETE_KEY = 'js.button_delete';
const TEXT_PROMPT_KEY = 'js.work_packages.description_enter_text';
const SELECTION_KEY = 'js.placeholders.selection';
const SPACER_KEY = 'js.filter.value_spacer';

/** Synthetic on purpose: no spec carries a real token, and the meta tag only has to hold a string. */
const CSRF_TOKEN = 'test-csrf-token';
const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';

/** A filter name and a filter value a user could type, holding markup nobody should build (AAP 0.11.4). */
const HOSTILE_TEXT = '<img src=x onerror="window.__filterValuePwned = true">';
const PWNED_FLAG = '__filterValuePwned';

const DATE_VALUE = '2026-01-05';
const RANGE_START = '2026-01-05';
const RANGE_END = '2026-01-09';
const MOVED_START = '2026-01-06';

const SCHEMA_ERROR_MESSAGE = 'The filter schema could not be read.';

const tMock = vi.fn();

/** Echoes the key back instead of translating it, so an assertion can name a key and still tell strings apart. */
function echoKey(key:string):string {
  return `i18n:${key}`;
}

/** A HAL document as the API sends it: the relations the row reads, plus the properties it reads them by. */
type FilterDocument = FilterValueProps['filter'];

interface FilterDocumentOptions {
  /** The name the filter document carries, which is the text the row shows for it. */
  name?:string;
  /** The values the document publishes as ids. */
  values?:string[];
}

/**
 * A filter instance as the query document embeds it: the relations the row reads — its own `filter`
 * relation, where its id comes from because the document carries none, the operator in force and the
 * schema behind it — together with the values it is on.
 */
function filterDocument({ name = FILTER_NAME, values = [] }:FilterDocumentOptions = {}):FilterDocument {
  // Built as the API sends it and handed over as the document the row reads, which reads it through its
  // own HAL reader rather than through the properties this type declares.
  return {
    _type: 'QueryFilterInstance',
    name,
    values,
    _links: {
      filter: { href: `/api/v3/queries/filters/${FILTER_ID}`, title: name },
      operator: { href: EQUALS_HREF, title: EQUALS_TITLE },
      schema: { href: SCHEMA_HREF },
    },
  } as unknown as FilterDocument;
}

interface OperatorFixture {
  href:string;
  title:string;
  /** The value schema of the operator, or nothing at all for an operator that takes no value. */
  values?:Record<string, unknown>;
}

/**
 * A filter instance schema as `/api/v3/queries/filter_instance_schemas/:id` answers it: the operators the
 * filter accepts, and the value schema of each of them under a dependency keyed by the operator href.
 */
function filterInstanceSchema(operators:OperatorFixture[]):Record<string, unknown> {
  const dependencies:Record<string, unknown> = {};

  operators.forEach((option) => {
    if (option.values !== undefined) {
      dependencies[option.href] = { values: option.values };
    }
  });

  return {
    _type: 'QueryFilterInstanceSchema',
    operator: {
      _links: {
        allowedValues: operators.map(({ href, title }) => ({ href, title })),
      },
    },
    _dependencies: [{ _type: 'SchemaDependency', on: 'operator', dependencies }],
  };
}

/** The `values` schema of one operator: its type, and where the values it accepts come from. */
function valueSchema(type:string, allowedValues?:unknown):Record<string, unknown> {
  return allowedValues === undefined ? { type } : { type, _links: { allowedValues } };
}

/** The schema of a row whose operator holds one value of `type`. */
function schemaFor(type:string, allowedValues?:unknown):Record<string, unknown> {
  return filterInstanceSchema([
    { href: EQUALS_HREF, title: EQUALS_TITLE, values: valueSchema(type, allowedValues) },
  ]);
}

/** The two operators of the default fixture, both of which hold a plain text value. */
const DEFAULT_OPERATORS:OperatorFixture[] = [
  { href: EQUALS_HREF, title: EQUALS_TITLE, values: valueSchema('[1]String') },
  { href: NOT_HREF, title: NOT_TITLE, values: valueSchema('[1]String') },
];

interface UserFixture {
  id:number;
  name:string;
  href:string;
}

const USERS:UserFixture[] = [
  { id: 1, name: 'Ada Lovelace', href: '/api/v3/users/1' },
  { id: 2, name: 'Grace Hopper', href: '/api/v3/users/2' },
];

/** The allowed values an operator publishes inline: one link per selectable resource, with its name. */
function allowedValueLinks(users:UserFixture[]):{ href:string; title:string }[] {
  return users.map((user) => ({ href: user.href, title: user.name }));
}

/** A collection document as the API answers it, with the ids the API sends as numbers. */
function collection(users:UserFixture[]):Record<string, unknown> {
  return {
    _type: 'Collection',
    count: users.length,
    _embedded: {
      elements: users.map((user) => ({
        _type: 'User',
        id: user.id,
        name: user.name,
        _links: { self: { href: user.href } },
      })),
    },
  };
}

/** The option the row hands its editor for one user: the id is the last segment of the published link. */
function userOption(user:UserFixture):{ id:string; href:string; name:string } {
  return { id: String(user.id), href: user.href, name: user.name };
}

interface StubRoute {
  /** The address the row is expected to follow, exactly as the fixture published it. */
  url:string;
  body:unknown;
  status?:number;
}

function halResponse(status:number, body:unknown):Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/hal+json' },
  });
}

function requestUrl(input:unknown):string {
  if (typeof input === 'string') {
    return input;
  }

  if (input instanceof URL) {
    return input.toString();
  }

  return input instanceof Request ? input.url : String(input);
}

/**
 * Answers the routes a case declares and rejects everything else, so a request to anything but the HAL
 * hrefs the row legitimately follows fails the case instead of passing quietly (AAP 0.10.2).
 */
function stubRoutes(routes:StubRoute[]):Mock {
  const byUrl = new Map(routes.map((route) => [route.url, route]));

  const fetchMock = vi.fn((input:unknown) => {
    const url = requestUrl(input);
    const route = byUrl.get(url);

    if (route === undefined) {
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    }

    return Promise.resolve(halResponse(route.status ?? 200, route.body));
  });

  vi.stubGlobal('fetch', fetchMock);

  return fetchMock;
}

/**
 * A request that never comes back on its own and rejects when the row cancels it, which is the shape of a
 * schema still on its way.
 */
function stubStalledSchema():void {
  vi.stubGlobal('fetch', vi.fn((_input:unknown, init?:RequestInit) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => {
      reject(init.signal?.reason as Error);
    });
  })));
}

interface MountedRow {
  container:HTMLElement;
  onChange:Mock;
  onRemove:Mock;
}

/** Mounts one row inside the provider it reports through, as a planning view renders it. */
function mountRow(
  filter:FilterDocument = filterDocument(),
  schema?:FilterValueProps['schema'],
):MountedRow {
  const onChange = vi.fn();
  const onRemove = vi.fn();
  const { container } = render(createElement(
    ToastProvider,
    null,
    createElement(FilterValue, {
      filter, schema, onChange, onRemove,
    }),
  ));

  return { container, onChange, onRemove };
}

/** The operator select of the mounted row. */
function operatorSelect(container:HTMLElement):HTMLSelectElement {
  const select = container.querySelector<HTMLSelectElement>(`select#operators-${FILTER_ID}`);

  if (select === null) {
    throw new Error(`the row rendered no select#operators-${FILTER_ID}`);
  }

  return select;
}

/** Waits until the row has read its schema, which is what fills the operator select with its choices. */
async function awaitOperators(container:HTMLElement, count:number):Promise<HTMLSelectElement> {
  const select = operatorSelect(container);

  await waitFor(() => {
    expect(select.options.length).toBe(count);
  });
  await flushEffects();

  return select;
}

/** The value cell the filter page object reads a value out of. */
function valueCell(container:HTMLElement):HTMLElement {
  const cell = container.querySelector<HTMLElement>('.advanced-filters--filter-value');

  if (cell === null) {
    throw new Error('the row rendered no .advanced-filters--filter-value');
  }

  return cell;
}

/** The single hosted element of a tag name, which is the editor of that kind. */
function hosted<T extends Element = HTMLElement>(container:HTMLElement, tagName:string):T {
  const element = container.querySelector<T>(tagName);

  if (element === null) {
    throw new Error(`the row hosted no <${tagName}>`);
  }

  return element;
}

/** A `data-*` input of a hosted element, parsed back into the value the element reads. */
/**
 * The options a hosted autocompleter was given, as the element itself holds them.
 *
 * A hosted element reads its `data-*` attributes once and takes the same names as properties from then
 * on, so the property is what says which list the control it rendered offers.
 */
function hostedOptions(element:Element):unknown {
  return (element as Element & { items?:unknown }).items;
}

/** The selection a hosted autocompleter was given, as the element itself holds it. */
function hostedModel(element:Element):unknown {
  return (element as Element & { model?:unknown }).model;
}

function jsonInput(element:Element, name:string):unknown {
  const value = element.getAttribute(`data-${name}`);

  if (value === null) {
    throw new Error(`the element carries no data-${name}`);
  }

  return JSON.parse(value);
}

/**
 * Lets the effects of the render that produced an editor run before the case drives it.
 *
 * An editor is mounted once its schema, or the collection behind it, has arrived, and its own mount
 * effect is what compares the values it holds with the values it reports. A keystroke dispatched in the
 * window before that effect has run would be treated as a value that arrived from outside and undone,
 * which no reader can do because the effect runs before the row is painted.
 */
async function flushEffects():Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

/** Waits until the row hosts the element of a tag name, which is when the schema behind it has arrived. */
async function awaitHosted<T extends Element = HTMLElement>(container:HTMLElement, tagName:string):Promise<T> {
  await waitFor(() => {
    expect(container.querySelector(tagName)).not.toBeNull();
  });
  await flushEffects();

  return hosted<T>(container, tagName);
}

/** The plain field of the row, by the id the filter page object types a value into. */
function plainField(container:HTMLElement):HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>(`input#values-${FILTER_ID}`);

  if (input === null) {
    throw new Error(`the row rendered no input#values-${FILTER_ID}`);
  }

  return input;
}

/** Waits until the row has rendered its plain field. */
async function awaitField(container:HTMLElement):Promise<HTMLInputElement> {
  await waitFor(() => {
    expect(container.querySelector(`input#values-${FILTER_ID}`)).not.toBeNull();
  });
  await flushEffects();

  return plainField(container);
}

/** Whether the handler a hostile fixture would install ever ran. */
function pwnedFlag():unknown {
  return (window as unknown as Record<string, unknown>)[PWNED_FLAG];
}

describe('FilterValue', () => {
  let csrfMeta:HTMLMetaElement;

  beforeEach(() => {
    tMock.mockReset();
    tMock.mockImplementation((key:string) => echoKey(key));
    vi.stubGlobal('I18n', { t: tMock, locale: 'en' });

    // Every spec file shares one browser page, so a meta tag or a stub that outlived its case would sign
    // the next case's requests.
    document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());

    csrfMeta = document.createElement('meta');
    csrfMeta.name = 'csrf-token';
    csrfMeta.content = CSRF_TOKEN;
    document.head.append(csrfMeta);
  });

  afterEach(() => {
    cleanup();
    csrfMeta.remove();
    delete (window as unknown as Record<string, unknown>)[PWNED_FLAG];
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('renders the row root the filter list holds, with the id and class the filter page object selects', async () => {
    stubRoutes([{ url: SCHEMA_HREF, body: filterInstanceSchema(DEFAULT_OPERATORS) }]);

    const { container } = mountRow();

    await awaitOperators(container, DEFAULT_OPERATORS.length);

    const rows = Array.from(container.querySelectorAll<HTMLElement>(`#filter_${FILTER_ID}`));

    expect(rows).toHaveLength(1);
    expect(rows[0].tagName).toBe('LI');
    // The row itself carries the id and the class: `remove_filter` deletes the row by that id, and the
    // filter list lays its items out by that class.
    expect(rows[0].classList.contains('advanced-filters--filter')).toBe(true);
    expect(container.querySelector('.advanced-filters--filter')).toBe(rows[0]);
  });

  it('names the operator select through the filter name label', async () => {
    stubRoutes([{ url: SCHEMA_HREF, body: filterInstanceSchema(DEFAULT_OPERATORS) }]);

    const { container } = mountRow();

    await awaitOperators(container, DEFAULT_OPERATORS.length);

    const name = container.querySelector<HTMLLabelElement>(
      `label.advanced-filters--filter-name[for="operators-${FILTER_ID}"]`,
    );

    expect(name).not.toBeNull();
    expect(name?.textContent).toBe(FILTER_NAME);
    expect(name?.querySelector('span')?.getAttribute('title')).toBe(FILTER_NAME);
    // `for` names the control, so this is the label of the operator select and not of another field.
    expect(name?.control).toBe(operatorSelect(container));
  });

  it('renders one option per operator the schema publishes and reports the operator the reader picks', async () => {
    stubRoutes([{ url: SCHEMA_HREF, body: filterInstanceSchema(DEFAULT_OPERATORS) }]);

    const { container, onChange } = mountRow();

    const select = await awaitOperators(container, DEFAULT_OPERATORS.length);

    expect(select.getAttribute('name')).toBe(`op[${FILTER_ID}]`);
    expect(select.classList.contains('advanced-filters--select')).toBe(true);
    expect(select.required).toBe(true);
    // One option per operator of the schema, and the labels are the ones the API published rather than
    // strings this client composes.
    expect(Array.from(select.options).map((option) => option.value)).toEqual([EQUALS_ID, NOT_ID]);
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual([EQUALS_TITLE, NOT_TITLE]);
    expect(select.value).toBe(EQUALS_ID);

    fireEvent.change(select, { target: { value: NOT_ID } });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ operator: NOT_ID });
    // The select answers the reader at once, before the view that owns the query has answered.
    expect(select.value).toBe(NOT_ID);
  });

  it('reads the operators and the value source from the schema it is handed, without reading the API', async () => {
    // A row the panel renders is handed the schema the query form published, and that document is the
    // one carrying the allowed operators and the source of the values: the row itself reads nothing.
    const fetchMock = stubRoutes([]);
    const schema = schemaFor('[1]String') as unknown as FilterValueProps['schema'];

    const { container } = mountRow(filterDocument(), schema);

    const select = await awaitOperators(container, 1);

    expect(Array.from(select.options).map((option) => option.value)).toEqual([EQUALS_ID]);
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual([EQUALS_TITLE]);
    // The operator takes a plain value, so the editor for it is the text field the page object fills.
    expect(valueCell(container).querySelector(`input#values-${FILTER_ID}`)).not.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps the operator in force in the select while the schema is still on its way', () => {
    stubStalledSchema();

    const { container } = mountRow();

    const select = operatorSelect(container);

    expect(select.options.length).toBe(1);
    expect(select.value).toBe(EQUALS_ID);
    expect(select.options[0].textContent).toBe(EQUALS_TITLE);
    // The value cell is there from the first render, so the row's columns keep their alignment.
    expect(valueCell(container).children).toHaveLength(0);
  });

  it.each<{ type:string; value:string; fieldClass:string; inputType:string; wrapperClass:string }>([
    {
      type: '[1]String',
      value: 'bug',
      fieldClass: 'advanced-filters--text-field',
      inputType: 'text',
      wrapperClass: '',
    },
    {
      type: '[1]Integer',
      value: '3',
      fieldClass: 'advanced-filters--number-field',
      inputType: 'number',
      wrapperClass: 'inline-label',
    },
  ])('renders the plain field the filter page object types a $type value into', async ({
    type, value, fieldClass, inputType, wrapperClass,
  }) => {
    stubRoutes([{ url: SCHEMA_HREF, body: schemaFor(type) }]);

    const { container } = mountRow(filterDocument({ values: [value] }));
    const input = await awaitField(container);

    expect(input.type).toBe(inputType);
    expect(input.className).toBe(fieldClass);
    expect(input.getAttribute('name')).toBe(`v[${FILTER_ID}]`);
    expect(input.required).toBe(true);
    expect(input.value).toBe(value);
    expect(valueCell(container).contains(input)).toBe(true);
    // A number field carries its unit beside it; a text field keeps its prompt for screen readers only.
    expect(input.parentElement?.className).toBe(wrapperClass);
  });

  it('reports every value the reader types into the plain field, and clears the values when it is emptied', async () => {
    stubRoutes([{ url: SCHEMA_HREF, body: schemaFor('[1]String') }]);

    const { container, onChange } = mountRow();
    const input = await awaitField(container);
    const prompt = container.querySelector(`label[for="values-${FILTER_ID}"]`);

    // The prompt of the field is the key the Angular template asks for, kept for screen readers only.
    expect(prompt?.textContent).toBe(echoKey(TEXT_PROMPT_KEY));

    fireEvent.change(input, { target: { value: 'bug' } });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ values: ['bug'] });
    // The field follows the keystroke instead of waiting for the view that owns the query to echo the
    // value back, which is what the Angular editor's `ngModel` binding does.
    await waitFor(() => {
      expect(input.value).toBe('bug');
    });

    // An emptied field is a filter without values, not a filter holding one empty string.
    fireEvent.change(input, { target: { value: '' } });

    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith({ values: [] });
    await waitFor(() => {
      expect(input.value).toBe('');
    });
  });

  it.each<{ type:string; tagName:string }>([
    { type: '[1]Date', tagName: 'opce-basic-single-date-picker' },
    { type: '[1]DateTime', tagName: 'opce-basic-single-datetime-picker' },
  ])('hosts the picker of a $type value with the field id the filter page object types into', async ({ type, tagName }) => {
    stubRoutes([{ url: SCHEMA_HREF, body: schemaFor(type) }]);

    const { container } = mountRow(filterDocument({ values: [DATE_VALUE] }));
    const picker = await awaitHosted(container, tagName);

    expect(valueCell(container).contains(picker)).toBe(true);
    expect(picker.classList.contains('advanced-filters--date-field')).toBe(true);
    // The field id travels as an input, because the element forwards it to the input it renders; the
    // Angular internals behind it are not this row's to assert.
    expect(jsonInput(picker, 'id')).toBe(`values-${FILTER_ID}`);
    expect(jsonInput(picker, 'name')).toBe(`v[${FILTER_ID}]`);
    expect(jsonInput(picker, 'value')).toBe(DATE_VALUE);
    expect(picker.getAttribute('data-required')).toBe('true');
  });

  it('hosts one range picker for a [2]Date value, carrying both dates of the range', async () => {
    stubRoutes([{ url: SCHEMA_HREF, body: schemaFor('[2]Date') }]);

    const { container } = mountRow(filterDocument({ values: [RANGE_START, RANGE_END] }));
    const picker = await awaitHosted(container, 'opce-range-date-picker');

    // `between` on a date filter publishes a `[2]Date` value, which is the one range picker whose input
    // carries the `op-basic-range-date-picker` test selector the filter page object types a range into.
    expect(jsonInput(picker, 'id')).toBe(`values-${FILTER_ID}`);
    expect(jsonInput(picker, 'name')).toBe(`v[${FILTER_ID}]`);
    expect(jsonInput(picker, 'value')).toEqual([RANGE_START, RANGE_END]);
    expect(picker.closest('.advanced-filters--filter-value')).toBe(valueCell(container));
  });

  it('hosts a begin and an end field for a [2]DateTime value, the two ids a between value is typed into', async () => {
    stubRoutes([{ url: SCHEMA_HREF, body: schemaFor('[2]DateTime') }]);

    const { container, onChange } = mountRow(filterDocument({ values: [RANGE_START, RANGE_END] }));

    await waitFor(() => {
      expect(container.querySelectorAll('opce-basic-single-datetime-picker')).toHaveLength(2);
    });

    const [begin, end] = Array.from(container.querySelectorAll<HTMLElement>('opce-basic-single-datetime-picker'));

    expect(jsonInput(begin, 'id')).toBe(`values-${FILTER_ID}-begin`);
    expect(jsonInput(begin, 'name')).toBe(`v[${FILTER_ID}]-begin`);
    expect(jsonInput(begin, 'value')).toBe(RANGE_START);
    expect(jsonInput(end, 'id')).toBe(`values-${FILTER_ID}-end`);
    expect(jsonInput(end, 'name')).toBe(`v[${FILTER_ID}]-end`);
    expect(jsonInput(end, 'value')).toBe(RANGE_END);
    expect(container.querySelector('.advanced-filters--affix')?.textContent).toBe(echoKey(SPACER_KEY));

    // A date one picker reports keeps the date the other one holds.
    await waitFor(() => {
      begin.dispatchEvent(new CustomEvent('valueChange', { detail: MOVED_START }));
      expect(onChange).toHaveBeenLastCalledWith({ values: [MOVED_START, RANGE_END] });
    });
  });

  it('hosts the multiselect with its options and its selection as JSON inputs', async () => {
    const [first, second] = USERS;

    stubRoutes([{ url: SCHEMA_HREF, body: schemaFor('[]User', allowedValueLinks(USERS)) }]);

    const { container, onChange } = mountRow(filterDocument({ values: [String(first.id)] }));
    const autocompleter = await awaitHosted(container, 'opce-autocompleter');

    // The element builds the ng-select markup the filter specs drive, so the row hands it the options and
    // the selection it reads once, when it is created, and reproduces none of that markup itself.
    expect(jsonInput(autocompleter, 'items')).toEqual([userOption(first), userOption(second)]);
    expect(jsonInput(autocompleter, 'model')).toEqual([userOption(first)]);
    expect(jsonInput(autocompleter, 'id')).toBe(`values-${FILTER_ID}`);
    expect(jsonInput(autocompleter, 'bind-label')).toBe('name');
    expect(jsonInput(autocompleter, 'placeholder')).toBe(echoKey(SELECTION_KEY));
    expect(autocompleter.getAttribute('data-multiple')).toBe('true');
    // The Angular element owns the ng-select it renders; the row only supplies the wrapper the filter page
    // object looks for when it decides whether a filter is a multiselect.
    expect(autocompleter.closest('.ng-select-container')).not.toBeNull();
    expect(autocompleter.closest('.ng-select-container')).toBe(container.querySelector(`#div-values-${FILTER_ID}`));

    // Every input is a `data-*` attribute holding JSON: the dataset is the only interface of the crossing.
    Array.from(autocompleter.attributes)
      .filter((attribute) => attribute.name.startsWith('data-'))
      .forEach((attribute) => {
        expect(typeof attribute.value).toBe('string');
        expect(() => JSON.parse(attribute.value)).not.toThrow();
      });

    await waitFor(() => {
      autocompleter.dispatchEvent(new CustomEvent('change', { detail: [userOption(second)] }));
      expect(onChange).toHaveBeenLastCalledWith({ values: [String(second.id)] });
    });
  });

  it('shows the value editor before the linked collection of allowed values has arrived', async () => {
    const [first] = USERS;

    vi.stubGlobal('fetch', vi.fn((input:unknown, init?:RequestInit) => {
      const url = requestUrl(input);

      if (url === SCHEMA_HREF) {
        return Promise.resolve(halResponse(200, schemaFor('[]User', { href: USERS_HREF })));
      }

      if (url === `${USERS_HREF}?pageSize=-1`) {
        // The collection stays on its way, which is the window a newly added filter is filled in.
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason as Error);
          });
        });
      }

      return Promise.reject(new Error(`Unexpected request: ${url}`));
    }));

    const { container } = mountRow(filterDocument({ values: [String(first.id)] }));

    // The row's value editor is there from the first paint, holding the selection the filter carries: a row
    // whose value cell waits for a collection is a row the filter page object finds nothing to type a value
    // into, and the filter it adds keeps no value at all.
    const autocompleter = await awaitHosted(container, 'opce-autocompleter');

    expect(hostedOptions(autocompleter)).toEqual([]);
    expect(hostedModel(autocompleter)).toEqual([{ id: String(first.id), href: '', name: String(first.id) }]);
  });

  it('applies a linked collection of allowed values to the editor already on the page', async () => {
    const [first, second] = USERS;
    const collectionUrl = `${USERS_HREF}?pageSize=-1`;

    const fetchMock = stubRoutes([
      { url: SCHEMA_HREF, body: schemaFor('[]User', { href: USERS_HREF }) },
      { url: collectionUrl, body: collection(USERS) },
    ]);

    const { container } = mountRow(filterDocument({ values: [String(first.id)] }));

    const autocompleter = await awaitHosted(container, 'opce-autocompleter');

    // The schema href the row published, then the collection with the API's maximum page size — nothing else.
    expect(fetchMock.mock.calls.map(([url]) => requestUrl(url))).toEqual([SCHEMA_HREF, collectionUrl]);
    // The element reads its attributes once, so the list that arrives is applied to it as its `items`
    // input: the same element keeps the markup, and the selection is made of the options the list holds.
    await waitFor(() => {
      expect(hostedOptions(autocompleter)).toEqual([userOption(first), userOption(second)]);
    });
    expect(hosted(container, 'opce-autocompleter')).toBe(autocompleter);
    expect(hostedModel(autocompleter)).toEqual([userOption(first)]);
  });

  it('removes the filter from the query when the remove icon is clicked', async () => {
    stubRoutes([{ url: SCHEMA_HREF, body: filterInstanceSchema(DEFAULT_OPERATORS) }]);

    const { container, onRemove } = mountRow();

    await awaitOperators(container, DEFAULT_OPERATORS.length);

    const icon = container.querySelector(`#filter_${FILTER_ID} .advanced-filters--remove-filter-icon`);

    expect(icon).not.toBeNull();
    expect(icon?.getAttribute('aria-hidden')).toBe('true');

    const button = icon?.closest('button');

    expect(button?.getAttribute('type')).toBe('button');
    expect(button?.getAttribute('title')).toBe(echoKey(DELETE_KEY));

    fireEvent.click(icon!);

    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('reports a failed schema read once and keeps the row and its operator select on the page', async () => {
    const fetchMock = stubRoutes([{
      url: SCHEMA_HREF,
      body: { message: SCHEMA_ERROR_MESSAGE },
      status: 500,
    }]);

    const { container } = mountRow();

    await waitFor(() => {
      expect(container.querySelector('.op-toast.-error')).not.toBeNull();
    });

    const toasts = Array.from(container.querySelectorAll('.op-toast'));

    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toHaveTextContent(SCHEMA_ERROR_MESSAGE);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // The row stays usable: the name it shows and the operator it is on, with no editor to fill in.
    expect(container.querySelector(`#filter_${FILTER_ID}`)).not.toBeNull();
    expect(container.querySelector('.advanced-filters--filter-name')?.textContent).toBe(FILTER_NAME);
    expect(operatorSelect(container).options.length).toBe(1);
    expect(valueCell(container).children).toHaveLength(0);
  });

  it('renders a hostile filter name and value as literal text, creating no element and running no handler', async () => {
    stubRoutes([{ url: SCHEMA_HREF, body: schemaFor('[1]String') }]);

    const { container } = mountRow(filterDocument({ name: HOSTILE_TEXT, values: [HOSTILE_TEXT] }));

    const input = await awaitField(container);
    const name = container.querySelector('.advanced-filters--filter-name');

    expect(name?.textContent).toBe(HOSTILE_TEXT);
    expect(name?.querySelector('span')?.getAttribute('title')).toBe(HOSTILE_TEXT);
    expect(input.value).toBe(HOSTILE_TEXT);
    expect(container.querySelector('img')).toBeNull();
    expect(pwnedFlag()).toBeUndefined();
  });
});
