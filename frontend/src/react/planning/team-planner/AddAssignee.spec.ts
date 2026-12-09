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

// The Team Planner's assignee controls and the write that puts a changed assignee list on the query:
//  - the two helpers that rewrite `query_props`, and the identity they keep when a change would
//    change nothing, which is what stops the write below from being issued at all;
//  - the selectors the planner's page object drives (`Pages::TeamPlanner#add_assignee`,
//    `#remove_assignee`, `#expect_user_selectable`), pinned attribute for attribute;
//  - the hosted `opce-autocompleter`, the filters it is handed and the `change` event it reports a
//    picked principal with;
//  - the optimistic save: applied before the server answers, restored and reported when it refuses,
//    and skipped when the query may not be written.
//
// Every assertion names a translation key the view asks the global translator for, or a fixture this
// spec supplies, never a sentence a locale supplies: a copy change cannot fail this spec while a
// dropped key still does.

import {
  act, cleanup, fireEvent, render, renderHook,
} from '@testing-library/react';
import { createElement } from 'react';
import type { ComponentType, ReactElement, ReactNode } from 'react';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import type { Mock } from 'vitest';
import {
  ASSIGNEE_FILTER_NAME,
  AddAssigneeButton,
  AssigneeAutocompleter,
  AssigneeRemoveButton,
  addAssigneeToQueryProps,
  removeAssigneeFromQueryProps,
  useAssigneeFilterSave,
} from './AddAssignee';
import type {
  AddAssigneeButtonProps, AssigneeAutocompleterProps, AssigneeRemoveButtonProps, PlannerPrincipal,
  UseAssigneeFilterSaveOptions,
} from './AddAssignee';
import { ToastProvider, useToast } from '../components/Toast';
import type { ToastApi } from '../components/Toast';
// The search host reads the page's project through `usePageContext`, which throws without this
// provider, so the spec mounts that control inside it — the same way the planner does, and nowhere
// else in this file.
import { PageContextProvider } from '../context/pageContext';
import type { PageContext } from '../context/pageContext';
import type { QueryProps, QueryPropsFilter } from '../query/useQueryProps';
import { QueryProvider } from '../state/QueryProvider';

/* -------------------------------------------------------------------------- */
/* Keys, selectors and fixtures                                               */
/* -------------------------------------------------------------------------- */

/** The two labels the controls render, as the Angular view asked for them. */
const ADD_LABEL_KEY = 'js.team_planner.add_assignee';
const REMOVE_LABEL_KEY = 'js.team_planner.remove_assignee';

/** What a completed change and a refused one report, in that order. */
const SUCCESS_KEY = 'js.notice_successful_update';
const FAILURE_KEY = 'js.hal.error.general';

/** The footer control, which the page object also reaches as a tour target. */
const ADD_BUTTON_SELECTOR = '[data-test-selector="tp-assignee-add-button"]';
/** The empty state's button, which is the other way the page object opens the add row. */
const EMPTY_STATE_BUTTON_SELECTOR = '[data-test-selector="op-team-planner--empty-state-button"]';
/** The search host the page object looks for, and the input it types into through it. */
const AUTOCOMPLETER_SELECTOR = '[data-test-selector="tp-add-assignee"]';
const AUTOCOMPLETER_INPUT_SELECTOR = `${AUTOCOMPLETER_SELECTOR} input`;

/** The project the page belongs to, and the planner searches inside it. */
const PROJECT_ID = '42';
const PROJECT_IDENTIFIER = 'demo-project';
const PROJECT_NAME = 'Demo project';

/** The principal every case is about, and the one a filter may already carry. */
const ASSIGNEE_ID = '7';
const ASSIGNEE_HREF = `/api/v3/users/${ASSIGNEE_ID}`;
const ASSIGNEE_NAME = 'Ada';
const OTHER_ASSIGNEE_ID = '3';
const OTHER_ASSIGNEE_HREF = `/api/v3/users/${OTHER_ASSIGNEE_ID}`;

/** The saved query the view writes its settings to. */
const QUERY_ID = '7';
const QUERY_NAME = 'Team planner';

/** The API address behind the query, on the page's own origin as the client requires. */
const QUERY_FORM_HREF = `/api/v3/queries/${QUERY_ID}/form`;

/**
 * A string shaped like markup, carried by a caller's label and by a principal's name. It renders as
 * text and its handler never runs (AAP 0.11.4).
 */
const HOSTILE_TEXT = '<img src=x onerror="window.pwnedByAddAssignee = true">';

/** The global the hostile text would set, were it ever parsed as markup. */
const HOSTILE_GLOBAL = 'pwnedByAddAssignee';

/** The one principal a control of this file is about. */
function principal(overrides:Partial<PlannerPrincipal> = {}):PlannerPrincipal {
  return {
    id: ASSIGNEE_ID, name: ASSIGNEE_NAME, href: ASSIGNEE_HREF, ...overrides,
  };
}

/** The query document the view holds, whose id is what makes a save a write rather than a creation. */
type QueryDocument = NonNullable<UseAssigneeFilterSaveOptions['query']>;

/** The save the hook performs, so the injected one has exactly the contract the real one has. */
type SaveImpl = NonNullable<UseAssigneeFilterSaveOptions['saveImpl']>;

/**
 * A HAL body as the API sends it. The fixtures below carry fields the narrowed document type does
 * not enumerate (the id, the name), so the cast happens once here rather than in every case.
 */
function queryDocument(body:unknown):QueryDocument {
  return body as QueryDocument;
}

/** The document a save resolves with: the query the API answered the write with. */
const SAVED_QUERY = queryDocument({
  id: QUERY_ID,
  name: QUERY_NAME,
  _links: { update: { href: QUERY_FORM_HREF, method: 'post' } },
});

/** A planner that has never been saved: it holds settings but no id, so no query exists to write. */
const UNSAVED_QUERY = queryDocument({ name: QUERY_NAME });

/** What a successful save resolves with. */
const SAVED_RESULT = queryDocument({ id: QUERY_ID, name: QUERY_NAME });

const STATUS_FILTER:QueryPropsFilter = { n: 'status', o: 'o', v: [] };
const TYPE_FILTER:QueryPropsFilter = { n: 'type', o: '=', v: ['1'] };
/** The principal a filter may already carry, written as the id `query_props` holds. */
const OTHER_ASSIGNEE_FILTER:QueryPropsFilter = { n: ASSIGNEE_FILTER_NAME, o: '=', v: [OTHER_ASSIGNEE_ID] };

/** The props a planner view holds: two columns and the filters a case supplies. */
function queryProps(filters:QueryPropsFilter[]):QueryProps {
  return { c: ['id', 'subject'], f: filters };
}

/** A query with an unrelated filter and no assignee filter at all. */
const PROPS_WITHOUT_ASSIGNEE:QueryProps = queryProps([STATUS_FILTER, TYPE_FILTER]);

/** A query whose assignee filter already names one principal. */
const PROPS_WITH_ASSIGNEE:QueryProps = queryProps([STATUS_FILTER, OTHER_ASSIGNEE_FILTER]);

/** The page the planner is mounted on: a project page with a signed-in user. */
const PAGE_CONTEXT:PageContext = {
  project: { id: PROJECT_ID, identifier: PROJECT_IDENTIFIER, name: PROJECT_NAME },
  currentUser: {
    id: '1', name: 'Jane Doe', loggedIn: true, timeZone: 'UTC',
  },
  locale: { locale: 'en', firstDayOfWeek: 1, firstWeekOfYear: 1 },
  globalMode: false,
};

/** The same page without a project, which is the global mode the planner may also run in. */
const GLOBAL_PAGE_CONTEXT:PageContext = { ...PAGE_CONTEXT, project: undefined, globalMode: true };

/* -------------------------------------------------------------------------- */
/* Translator, transport and DOM helpers                                      */
/* -------------------------------------------------------------------------- */

const tMock = vi.fn((key:string) => `t:${key}`);

/** The keys the rendered controls asked the translator for, in the order they asked. */
function requestedKeys():unknown[] {
  return tMock.mock.calls.map(([key]) => key);
}

/**
 * The element `selector` names, or a failure naming what the view failed to render: a missing hook
 * then fails on the lookup itself instead of on an unrelated assertion downstream.
 */
function elementOf<T extends Element>(root:ParentNode, selector:string):T {
  const element = root.querySelector<T>(selector);

  if (element === null) {
    throw new Error(`The view rendered no "${selector}".`);
  }

  return element;
}

/** The `assignee` filter a props object carries, or `undefined` when it carries none. */
function assigneeFilterOf(props:QueryProps|undefined):QueryPropsFilter|undefined {
  return props?.f?.find((filter) => filter.n === ASSIGNEE_FILTER_NAME);
}

/** The values of the `assignee` filter, which is what the write puts on the query. */
function assigneeValuesOf(props:QueryProps|undefined):unknown {
  return assigneeFilterOf(props)?.v;
}

/** A deferred promise, which is what an unwritten save looks like from the outside. */
interface Deferred<T> {
  promise:Promise<T>;
  resolve:(value:T) => void;
}

function deferred<T>():Deferred<T> {
  let resolveFn:(value:T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    resolveFn = resolve;
  });

  return { promise, resolve: resolveFn };
}

/** The toast interface the provider hands out, as a probe component reports it. */
interface ToastApiHandle {
  api?:ToastApi;
}

/**
 * Reports the provider's toast interface out to the spec.
 *
 * A message is raised by a view calling `useToast()`, so the only way to observe the call itself —
 * rather than the markup it produces — is to read the interface the provider published.
 */
function ToastApiCapture({ handle }:{ handle:ToastApiHandle }):null {
  handle.api = useToast();

  return null;
}

/**
 * The providers a mounted view runs inside: one query client for the view, the toast host its
 * refusals are reported through, and the probe that reports that host's interface.
 */
function wrapperFor(handle:ToastApiHandle):ComponentType<{ children:ReactNode }> {
  return function Wrapper({ children }:{ children:ReactNode }):ReactElement {
    return createElement(
      QueryProvider,
      null,
      createElement(
        ToastProvider,
        null,
        children,
        createElement(ToastApiCapture, { handle }),
      ),
    );
  };
}

/** Mounts a control the way the planner does: inside the page context its autocompleter reads. */
function pageElement(context:PageContext, child:ReactElement):ReactElement {
  return createElement(PageContextProvider, { value: context }, child);
}

/* -------------------------------------------------------------------------- */
/* Setup                                                                      */
/* -------------------------------------------------------------------------- */

let fetchMock:Mock;

beforeEach(() => {
  // The translator every control reads its labels from is installed once for the browser session;
  // here it echoes the key back, so a case can name a key and still tell the labels apart.
  tMock.mockReset();
  tMock.mockImplementation((key:string) => `t:${key}`);
  vi.stubGlobal('I18n', { t: tMock, locale: 'en' });

  // These controls fetch nothing themselves — the one write they perform is injected — so a request
  // would be a stray one (AAP 0.10.1 constraint 6).
  fetchMock = vi.fn(() => Promise.reject(new Error('The assignee controls issue no request of their own.')));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  // The rendered tree, the page-globals and the spies all belong to a single case.
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/* -------------------------------------------------------------------------- */
/* The filter rewriting                                                       */
/* -------------------------------------------------------------------------- */

describe('addAssigneeToQueryProps', () => {
  it('appends the assignee filter when the query carries none', () => {
    const result = addAssigneeToQueryProps(PROPS_WITHOUT_ASSIGNEE, principal());

    // The value is the principal's id, which is what `query_props` carries an assignee as.
    expect(assigneeFilterOf(result)).toEqual({ n: ASSIGNEE_FILTER_NAME, o: '=', v: [ASSIGNEE_ID] });
    // Every other filter survives in the order it was written with, as the very objects they were.
    expect(result.f?.slice(0, 2)).toEqual(PROPS_WITHOUT_ASSIGNEE.f);
    expect(result.f?.[0]).toBe(STATUS_FILTER);
    expect(result.c).toBe(PROPS_WITHOUT_ASSIGNEE.c);
    // The change produces new containers, so a caller comparing what it held sees a difference.
    expect(result).not.toBe(PROPS_WITHOUT_ASSIGNEE);
    expect(result.f).not.toBe(PROPS_WITHOUT_ASSIGNEE.f);
  });

  it('appends to the values the assignee filter already holds', () => {
    const result = addAssigneeToQueryProps(PROPS_WITH_ASSIGNEE, principal());

    expect(assigneeFilterOf(result))
      .toEqual({ n: ASSIGNEE_FILTER_NAME, o: '=', v: [OTHER_ASSIGNEE_ID, ASSIGNEE_ID] });
    // The filter is replaced rather than grown in place, and the untouched filters stay as they were.
    expect(result.f).toHaveLength(PROPS_WITH_ASSIGNEE.f?.length ?? 0);
    expect(result.f?.[1]).not.toBe(OTHER_ASSIGNEE_FILTER);
    expect(result.f?.[0]).toBe(STATUS_FILTER);
  });

  const ALREADY_NAMED:[string, QueryPropsFilter][] = [
    ['the principal id', { n: ASSIGNEE_FILTER_NAME, o: '=', v: [ASSIGNEE_ID] }],
    ['the principal address', { n: ASSIGNEE_FILTER_NAME, o: '=', v: [ASSIGNEE_HREF] }],
    ['the id as a number', { n: ASSIGNEE_FILTER_NAME, o: '=', v: [7] }],
    ['a bare value', { n: ASSIGNEE_FILTER_NAME, o: '=', v: ASSIGNEE_ID }],
  ];

  it.each(ALREADY_NAMED)('hands back the very props a filter naming %s describes', (_label, filter) => {
    const props = queryProps([STATUS_FILTER, filter]);

    // Identity, not equality: this is how the write path knows it has nothing to write, and it is
    // what makes a principal that is already an assignee impossible to add twice.
    expect(addAssigneeToQueryProps(props, principal())).toBe(props);
  });

  it('reads a bare value into a list before appending to it', () => {
    const props = queryProps([{ n: ASSIGNEE_FILTER_NAME, o: '=', v: OTHER_ASSIGNEE_ID }]);

    expect(assigneeFilterOf(addAssigneeToQueryProps(props, principal()))?.v)
      .toEqual([OTHER_ASSIGNEE_ID, ASSIGNEE_ID]);
  });
});

describe('removeAssigneeFromQueryProps', () => {
  it('removes only the given principal from the filter that names it', () => {
    const props = queryProps([
      STATUS_FILTER,
      { n: ASSIGNEE_FILTER_NAME, o: '=', v: [OTHER_ASSIGNEE_ID, ASSIGNEE_ID] },
    ]);

    const result = removeAssigneeFromQueryProps(props, ASSIGNEE_HREF);

    expect(assigneeFilterOf(result)).toEqual({ n: ASSIGNEE_FILTER_NAME, o: '=', v: [OTHER_ASSIGNEE_ID] });
    expect(result.f?.[0]).toBe(STATUS_FILTER);
    expect(result).not.toBe(props);
  });

  it('drops the whole assignee filter when the last principal goes', () => {
    const result = removeAssigneeFromQueryProps(PROPS_WITH_ASSIGNEE, OTHER_ASSIGNEE_HREF);

    // A filter left without values would ask for work packages assigned to nobody, which is not what
    // removing the final lane means.
    expect(assigneeFilterOf(result)).toBeUndefined();
    expect(result.f).toEqual([STATUS_FILTER]);
    expect(result.f?.[0]).toBe(STATUS_FILTER);
  });

  const ADDRESSES_OF_THE_PRINCIPAL:[string, string][] = [
    ['the address the lane holds', ASSIGNEE_HREF],
    ['the address with a trailing slash', `${ASSIGNEE_HREF}/`],
  ];

  it.each(ADDRESSES_OF_THE_PRINCIPAL)('removes the principal named by %s', (_label, address) => {
    const props = queryProps([{ n: ASSIGNEE_FILTER_NAME, o: '=', v: [ASSIGNEE_ID] }]);

    expect(assigneeFilterOf(removeAssigneeFromQueryProps(props, address))).toBeUndefined();
  });

  it('hands back the very props when no filter names the principal', () => {
    // A principal the filter does not name is handed back untouched, for the same reason an add of a
    // principal that is already there is: nothing changed, so nothing may be written.
    expect(removeAssigneeFromQueryProps(PROPS_WITHOUT_ASSIGNEE, ASSIGNEE_HREF)).toBe(PROPS_WITHOUT_ASSIGNEE);
    expect(removeAssigneeFromQueryProps(PROPS_WITH_ASSIGNEE, ASSIGNEE_HREF)).toBe(PROPS_WITH_ASSIGNEE);
  });
});

/* -------------------------------------------------------------------------- */
/* The controls                                                               */
/* -------------------------------------------------------------------------- */

/** The props an add affordance is rendered with, so a case overrides only what it is about. */
function addButtonProps(overrides:Partial<AddAssigneeButtonProps> = {}):AddAssigneeButtonProps {
  return { onActivate: vi.fn(), ...overrides };
}

/** The props the search host is rendered with, scoped to the project by default. */
function autocompleterProps(
  overrides:Partial<AssigneeAutocompleterProps> = {},
):AssigneeAutocompleterProps {
  return { projectId: PROJECT_ID, alreadySelectedIds: [], onSelect: vi.fn(), ...overrides };
}

/** The props a lane's remove control is rendered with. */
function removeButtonProps(overrides:Partial<AssigneeRemoveButtonProps> = {}):AssigneeRemoveButtonProps {
  return { principal: principal(), onRemove: vi.fn(), ...overrides };
}

interface RenderedAutocompleter {
  container:HTMLElement;
  /** The element the page object finds and types into, which is the one this file renders. */
  host:HTMLElement;
  unmount:() => void;
}

/**
 * Mounts the search host inside the page context it reads: a project page by default, and the global,
 * project-less page a planner may also run on.
 */
function renderAutocompleter(
  props:AssigneeAutocompleterProps,
  context:PageContext = PAGE_CONTEXT,
):RenderedAutocompleter {
  const { container, unmount } = render(pageElement(context, createElement(AssigneeAutocompleter, props)));

  return { container, host: elementOf<HTMLElement>(container, AUTOCOMPLETER_SELECTOR), unmount };
}

/** The filters the hosted element was handed, decoded from the JSON attribute it reads them from. */
function handedFilters(host:HTMLElement):unknown {
  return JSON.parse(host.getAttribute('data-filters') ?? 'null') as unknown;
}

/** Dispatches the change the hosted element reports a picked principal with. */
function changeOn(host:HTMLElement, detail:unknown):void {
  act(() => {
    host.dispatchEvent(new CustomEvent('change', { detail }));
  });
}

describe('AddAssigneeButton', () => {
  it('renders the footer link with the label and the glyph the page object drives', () => {
    const onActivate = vi.fn();
    const { container } = render(createElement(AddAssigneeButton, addButtonProps({ onActivate })));
    const button = elementOf<HTMLButtonElement>(container, ADD_BUTTON_SELECTOR);

    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('type')).toBe('button');
    expect(button).toHaveClass('spot-link');
    // The page object reaches this control as a tour target as well, so both attributes are rendered.
    expect(button.getAttribute('data-tour-selector')).toBe('tp-assignee-add-button');
    expect(button).toBeEnabled();

    const icon = elementOf<HTMLElement>(button, '.icon-add');

    expect(icon).toHaveClass('button--icon');
    expect(icon.getAttribute('aria-hidden')).toBe('true');
    expect(icon.childElementCount).toBe(0);

    const label = elementOf<HTMLElement>(button, '.button--text');

    expect(label).toHaveTextContent(`t:${ADD_LABEL_KEY}`);
    // The label is a text child and it is the key the replaced view asked the translator for.
    expect(label.childElementCount).toBe(0);
    expect(requestedKeys()).toContain(ADD_LABEL_KEY);

    fireEvent.click(button);
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it('renders the empty state primary button, the other way into the add row', () => {
    const onActivate = vi.fn();
    const { container } = render(createElement(
      AddAssigneeButton,
      addButtonProps({ variant: 'primary', onActivate }),
    ));
    const button = elementOf<HTMLButtonElement>(container, EMPTY_STATE_BUTTON_SELECTOR);

    expect(button).toHaveClass('op-team-planner--empty-state-button', 'button', '-primary');
    // The Angular empty state button carried no tour selector, and neither does this one.
    expect(button.hasAttribute('data-tour-selector')).toBe(false);
    expect(elementOf<HTMLElement>(button, '.button--text')).toHaveTextContent(`t:${ADD_LABEL_KEY}`);

    fireEvent.click(button);
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it('opens nothing while it is disabled', () => {
    const onActivate = vi.fn();
    const { container } = render(createElement(
      AddAssigneeButton,
      addButtonProps({ disabled: true, onActivate }),
    ));
    const button = elementOf<HTMLButtonElement>(container, ADD_BUTTON_SELECTOR);

    expect(button).toBeDisabled();

    fireEvent.click(button);
    expect(onActivate).not.toHaveBeenCalled();
  });
});

describe('AssigneeAutocompleter', () => {
  it('renders exactly one search host, and it is the element the page object looks for', () => {
    const { container, host } = renderAutocompleter(autocompleterProps());

    expect(container.querySelectorAll(AUTOCOMPLETER_SELECTOR)).toHaveLength(1);
    expect(host.tagName.toLowerCase()).toBe('opce-autocompleter');
    // The ng-select markup the page object types into (`.ng-dropdown-panel`, `.ng-option`) is produced
    // by the registered Angular element, which this environment does not upgrade: what is pinned here
    // is the host the page object finds and the inputs this file hands that element, not the field
    // ng-select would render inside it.
    expect(container.querySelector(AUTOCOMPLETER_INPUT_SELECTOR)).toBeNull();
    expect(host.childElementCount).toBe(0);
    expect(container.querySelectorAll(`${AUTOCOMPLETER_INPUT_SELECTOR}, input`)).toHaveLength(0);
  });

  it('searches the members of the project and excludes nothing yet', () => {
    const { host } = renderAutocompleter(autocompleterProps({ projectId: PROJECT_ID }));

    expect(host.getAttribute('data-resource')).toBe(JSON.stringify('users'));
    expect(host.getAttribute('data-fetch-data-directly')).toBe('true');
    expect(handedFilters(host)).toEqual([{ name: 'member', operator: '=', values: [PROJECT_ID] }]);
  });

  it('keeps the principals the planner already holds out of the answer', () => {
    const { host } = renderAutocompleter(autocompleterProps({
      projectId: PROJECT_ID,
      alreadySelectedIds: [ASSIGNEE_ID],
    }));

    expect(handedFilters(host)).toEqual([
      { name: 'member', operator: '=', values: [PROJECT_ID] },
      { name: 'id', operator: '!', values: [ASSIGNEE_ID] },
    ]);
  });

  it('falls back to the project of the page the planner is mounted on', () => {
    const { host } = renderAutocompleter(autocompleterProps({ projectId: undefined }));

    expect(handedFilters(host)).toEqual([{ name: 'member', operator: '=', values: [PROJECT_ID] }]);
  });

  it('searches every principal in global mode, which has no project to scope to', () => {
    const { host } = renderAutocompleter(autocompleterProps({ projectId: undefined }), GLOBAL_PAGE_CONTEXT);

    expect(handedFilters(host)).toEqual([]);
  });

  it('leaves an empty selection out of the exclusion filter', () => {
    const { host } = renderAutocompleter(autocompleterProps({ alreadySelectedIds: ['', ASSIGNEE_ID] }));

    expect(handedFilters(host)).toEqual([
      { name: 'member', operator: '=', values: [PROJECT_ID] },
      { name: 'id', operator: '!', values: [ASSIGNEE_ID] },
    ]);
  });

  it('reports the principal a change names', () => {
    const onSelect = vi.fn<(picked:PlannerPrincipal) => void>();
    const { host } = renderAutocompleter(autocompleterProps({ onSelect }));

    changeOn(host, { id: ASSIGNEE_ID, name: ASSIGNEE_NAME, href: ASSIGNEE_HREF });

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith({ id: ASSIGNEE_ID, name: ASSIGNEE_NAME, href: ASSIGNEE_HREF });
  });

  it('reports a principal whose id arrives as a number as the id a filter carries', () => {
    const onSelect = vi.fn<(picked:PlannerPrincipal) => void>();
    const { host } = renderAutocompleter(autocompleterProps({ onSelect }));

    changeOn(host, { id: 7, name: ASSIGNEE_NAME, href: ASSIGNEE_HREF });

    expect(onSelect).toHaveBeenCalledWith({ id: ASSIGNEE_ID, name: ASSIGNEE_NAME, href: ASSIGNEE_HREF });
  });

  const MALFORMED_DETAILS:[string, unknown][] = [
    ['no detail at all', undefined],
    ['an empty detail', {}],
    ['a detail that is not an object', 'not-a-principal'],
    ['an id without an address', { id: ASSIGNEE_ID, name: ASSIGNEE_NAME }],
    ['an address without an id', { name: ASSIGNEE_NAME, href: ASSIGNEE_HREF }],
    ['an empty id', { id: '', name: ASSIGNEE_NAME, href: ASSIGNEE_HREF }],
    ['an empty address', { id: ASSIGNEE_ID, name: ASSIGNEE_NAME, href: '' }],
  ];

  it.each(MALFORMED_DETAILS)('ignores a change carrying %s', (_label, detail) => {
    const onSelect = vi.fn();
    const { host } = renderAutocompleter(autocompleterProps({ onSelect }));

    changeOn(host, detail);

    // A principal that cannot be filtered on, or removed again, is not turned into a half-known one.
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('stops listening once the view is gone', () => {
    const onSelect = vi.fn();
    const { host, unmount } = renderAutocompleter(autocompleterProps({ onSelect }));

    unmount();
    host.dispatchEvent(new CustomEvent('change', {
      detail: { id: ASSIGNEE_ID, name: ASSIGNEE_NAME, href: ASSIGNEE_HREF },
    }));

    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe('AssigneeRemoveButton', () => {
  it('renders the lane control the page object clicks, addressed by the principal id', () => {
    const onRemove = vi.fn();
    const { container } = render(createElement(AssigneeRemoveButton, removeButtonProps({ onRemove })));
    const button = elementOf<HTMLButtonElement>(container, `[data-qa-remove-assignee="${ASSIGNEE_ID}"]`);

    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('type')).toBe('button');
    expect(button).toHaveClass('tp-assignee--remove');
    expect(button.getAttribute('aria-label')).toBe(`t:${REMOVE_LABEL_KEY}`);
    expect(requestedKeys()).toContain(REMOVE_LABEL_KEY);
    expect(elementOf<HTMLElement>(button, '.icon-remove').getAttribute('aria-hidden')).toBe('true');
    // The lane header renders the principal's name; this control names itself by its label alone.
    expect(button.textContent).toBe('');

    fireEvent.click(button);
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledWith(ASSIGNEE_HREF);
  });

  it('removes nothing while it is disabled', () => {
    const onRemove = vi.fn();
    const { container } = render(createElement(
      AssigneeRemoveButton,
      removeButtonProps({ onRemove, disabled: true }),
    ));
    const button = elementOf<HTMLButtonElement>(container, `[data-qa-remove-assignee="${ASSIGNEE_ID}"]`);

    expect(button).toBeDisabled();

    fireEvent.click(button);
    expect(onRemove).not.toHaveBeenCalled();
  });
});

/* -------------------------------------------------------------------------- */
/* Text the caller and the API supply                                         */
/* -------------------------------------------------------------------------- */

/** The global the hostile fixture would set, were it ever parsed as markup. */
function hostileGlobal():unknown {
  return (window as unknown as Record<string, unknown>)[HOSTILE_GLOBAL];
}

describe('a label and a name shaped like markup', () => {
  it('renders a caller supplied label as text and creates no element from it', () => {
    const onActivate = vi.fn();
    const { container } = render(createElement(
      AddAssigneeButton,
      addButtonProps({ label: HOSTILE_TEXT, onActivate }),
    ));

    expect(elementOf<HTMLElement>(container, '.button--text').textContent).toBe(HOSTILE_TEXT);
    expect(container.querySelector('img')).toBeNull();
    expect(hostileGlobal()).toBeUndefined();

    fireEvent.click(elementOf<HTMLButtonElement>(container, ADD_BUTTON_SELECTOR));
    expect(hostileGlobal()).toBeUndefined();
  });

  it('keeps a principal whose name is markup out of the remove control', () => {
    const onRemove = vi.fn();
    const { container } = render(createElement(
      AssigneeRemoveButton,
      removeButtonProps({ principal: principal({ name: HOSTILE_TEXT }), onRemove }),
    ));
    const button = elementOf<HTMLButtonElement>(container, `[data-qa-remove-assignee="${ASSIGNEE_ID}"]`);

    // The name is the lane header's to render and this control renders none of it: it is named by the
    // translated label, and its attributes carry the id and the address.
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toBe('');
    expect(button.getAttribute('aria-label')).toBe(`t:${REMOVE_LABEL_KEY}`);
    expect(hostileGlobal()).toBeUndefined();
  });
});

/* -------------------------------------------------------------------------- */
/* The write path                                                             */
/* -------------------------------------------------------------------------- */

/** What a save resolves with, as the API answers a write. */
type SaveResult = Awaited<ReturnType<SaveImpl>>;

/** A save that resolves with the written query, which is a write that went through. */
function successfulSave():Mock<SaveImpl> {
  return vi.fn<SaveImpl>().mockResolvedValue(SAVED_RESULT);
}

interface SaveOptions {
  query?:QueryDocument;
  queryProps?:QueryProps;
  canUpdateQuery?:boolean;
  saveImpl:SaveImpl;
  onChange?:Mock<(props:QueryProps) => void>;
}

/**
 * Mounts the write path the way a planning view does: inside one query client, the toast host its
 * refusals are reported through, and the probe that reports that host's interface.
 */
function renderSave(options:SaveOptions) {
  const handle:ToastApiHandle = {};
  const hookOptions:UseAssigneeFilterSaveOptions = {
    query: options.query ?? SAVED_QUERY,
    queryProps: options.queryProps ?? PROPS_WITHOUT_ASSIGNEE,
    queryName: QUERY_NAME,
    canUpdateQuery: options.canUpdateQuery ?? true,
    onChange: options.onChange,
    saveImpl: options.saveImpl,
  };
  const view = renderHook(() => useAssigneeFilterSave(hookOptions), { wrapper: wrapperFor(handle) });

  return { ...view, handle };
}

/** The toast the host renders for `type`, which is how a message reaches the user. */
function toastOf(type:'success'|'error'):HTMLElement {
  return elementOf<HTMLElement>(document.body, `.op-toast.-${type}`);
}

describe('useAssigneeFilterSave', () => {
  it('puts an added principal on the query and reports the update', async () => {
    const saveImpl = successfulSave();
    const onChange = vi.fn<(props:QueryProps) => void>();
    const { result } = renderSave({ saveImpl, onChange });

    await act(async () => {
      await result.current.addAssignee(principal());
    });

    expect(saveImpl).toHaveBeenCalledTimes(1);

    const [options] = saveImpl.mock.calls[0];

    expect(options.query).toBe(SAVED_QUERY);
    expect(options.saveAs).toBe(false);
    expect(options.publicQuery).toBe(false);
    expect(assigneeValuesOf(options.queryProps)).toEqual([ASSIGNEE_ID]);
    // The name a save carries is the query document's, never the caller's: a supplied name is what
    // turns a write of a saved query into a creation of a new one.
    expect(options).not.toHaveProperty('name');

    // Optimistic: the view is handed the new props before the answer arrives, and they are the very
    // props the write was built from.
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0]).toBe(options.queryProps);

    expect(result.current.error).toBeNull();
    expect(result.current.isPending).toBe(false);
    expect(toastOf('success')).toHaveTextContent(`t:${SUCCESS_KEY}`);
    expect(requestedKeys()).toContain(SUCCESS_KEY);
  });

  it('takes a removed principal off the query, and the filter with the last one', async () => {
    const saveImpl = successfulSave();
    const { result } = renderSave({ saveImpl, queryProps: PROPS_WITH_ASSIGNEE });

    await act(async () => {
      await result.current.removeAssignee(OTHER_ASSIGNEE_HREF);
    });

    const [options] = saveImpl.mock.calls[0];

    expect(saveImpl).toHaveBeenCalledTimes(1);
    expect(assigneeFilterOf(options.queryProps)).toBeUndefined();
    expect(options.queryProps?.f).toEqual([STATUS_FILTER]);
    expect(toastOf('success')).toHaveTextContent(`t:${SUCCESS_KEY}`);
  });

  it('writes nothing when the caller may not update the query', async () => {
    const saveImpl = successfulSave();
    const onChange = vi.fn<(props:QueryProps) => void>();
    const { result } = renderSave({
      saveImpl, onChange, queryProps: PROPS_WITH_ASSIGNEE, canUpdateQuery: false,
    });

    // Whether the query may be written is the caller's answer, read from the query's own links;
    // nothing in the view re-derives it (AAP 0.14.3).
    await act(async () => {
      await result.current.addAssignee(principal());
    });
    await act(async () => {
      await result.current.removeAssignee(OTHER_ASSIGNEE_HREF);
    });

    expect(saveImpl).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(document.body.querySelector('.op-toast')).toBeNull();
    expect(result.current.isPending).toBe(false);
  });

  it('writes nothing when the principal is already an assignee', async () => {
    const saveImpl = successfulSave();
    const onChange = vi.fn<(props:QueryProps) => void>();
    const { result } = renderSave({
      saveImpl,
      onChange,
      queryProps: queryProps([STATUS_FILTER, { n: ASSIGNEE_FILTER_NAME, o: '=', v: [ASSIGNEE_ID] }]),
    });

    await act(async () => {
      await result.current.addAssignee(principal());
    });

    // The helper handed back the props it was given, so nothing changed and nothing is written.
    expect(saveImpl).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(document.body.querySelector('.op-toast')).toBeNull();
  });

  it('keeps an unsaved planner in its URL instead of creating a query', async () => {
    const saveImpl = successfulSave();
    const onChange = vi.fn<(props:QueryProps) => void>();
    const { result } = renderSave({ saveImpl, onChange, query: UNSAVED_QUERY });

    await act(async () => {
      await result.current.addAssignee(principal());
    });

    // A query-less planner holds its settings in the URL, which is where `onChange` puts them; a save
    // here would have to invent a query, so none is issued.
    expect(saveImpl).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(assigneeValuesOf(onChange.mock.calls[0][0])).toEqual([ASSIGNEE_ID]);
    // The filter did change, which is the whole of what the user sees, so the update is still reported.
    expect(toastOf('success')).toHaveTextContent(`t:${SUCCESS_KEY}`);
  });

  it('reports the write in flight until the server answers', async () => {
    const pending = deferred<SaveResult>();
    const saveImpl = vi.fn<SaveImpl>().mockReturnValue(pending.promise);
    const { result } = renderSave({ saveImpl });
    let writing:Promise<void> = Promise.resolve();

    act(() => {
      writing = result.current.addAssignee(principal());
    });

    expect(result.current.isPending).toBe(true);

    await act(async () => {
      pending.resolve(SAVED_RESULT);
      await writing;
    });

    expect(result.current.isPending).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it('puts the previous filters back and reports a refusal', async () => {
    const failure = new Error('Request failed');
    const saveImpl = vi.fn<SaveImpl>().mockRejectedValue(failure);
    const onChange = vi.fn<(props:QueryProps) => void>();
    const { result, handle } = renderSave({ saveImpl, onChange });
    const showApiError = vi.spyOn(handle.api!, 'showApiError');

    await act(async () => {
      await result.current.addAssignee(principal());
    });

    expect(saveImpl).toHaveBeenCalledTimes(1);
    expect(result.current.error).toBe(failure);
    expect(result.current.isPending).toBe(false);

    // The change was applied and then taken back: the view ends on the very props it held before.
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(assigneeValuesOf(onChange.mock.calls[0][0])).toEqual([ASSIGNEE_ID]);
    expect(onChange.mock.calls[1][0]).toBe(PROPS_WITHOUT_ASSIGNEE);

    // The refusal reaches the user through the toast host, with the API's message or the fallback.
    expect(showApiError).toHaveBeenCalledTimes(1);
    expect(showApiError).toHaveBeenCalledWith(failure, `t:${FAILURE_KEY}`);
    expect(toastOf('error')).toHaveTextContent(`t:${FAILURE_KEY}`);
    expect(requestedKeys()).toContain(FAILURE_KEY);

    // A write the API refused is reported, never repeated silently.
    expect(saveImpl).toHaveBeenCalledTimes(1);
  });
});

/* -------------------------------------------------------------------------- */
/* What the controls leave behind                                             */
/* -------------------------------------------------------------------------- */

describe('what the controls leave behind', () => {
  it('keeps principals, filters and tokens out of storage and cookies, and issues no request', async () => {
    // Spying on the prototype write paths covers both web storage instances, and on the cookie's
    // write accessor the cookie jar, without either being named in this tree.
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const removeItemSpy = vi.spyOn(Storage.prototype, 'removeItem');
    const clearSpy = vi.spyOn(Storage.prototype, 'clear');
    const cookieWriteSpy = vi.spyOn(Document.prototype, 'cookie', 'set');

    const localBefore = { ...window.localStorage };
    const sessionBefore = { ...window.sessionStorage };
    const cookiesBefore = document.cookie;

    const saveImpl = successfulSave();
    const { result } = renderSave({ saveImpl });

    await act(async () => {
      await result.current.addAssignee(principal());
    });

    // Without this the assertions below would hold for a change that never happened.
    expect(saveImpl).toHaveBeenCalledTimes(1);
    expect(assigneeValuesOf(saveImpl.mock.calls[0][0].queryProps)).toEqual([ASSIGNEE_ID]);

    // The one write these controls perform is injected, so the view reaches no address of its own.
    expect(fetchMock).not.toHaveBeenCalled();

    expect(setItemSpy).not.toHaveBeenCalled();
    expect(removeItemSpy).not.toHaveBeenCalled();
    expect(clearSpy).not.toHaveBeenCalled();
    expect(cookieWriteSpy).not.toHaveBeenCalled();
    expect({ ...window.localStorage }).toEqual(localBefore);
    expect({ ...window.sessionStorage }).toEqual(sessionBefore);
    expect(document.cookie).toBe(cookiesBefore);

    const stored = JSON.stringify({
      local: { ...window.localStorage },
      session: { ...window.sessionStorage },
    });

    expect(stored).not.toContain(ASSIGNEE_HREF);
  });
});
