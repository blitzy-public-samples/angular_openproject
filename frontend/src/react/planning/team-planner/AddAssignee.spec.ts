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
//  - the hosted `opce-autocompleter`, the filters it is handed, the whole collection those filters
//    select, the term it searches for, the `items` it is given in place, and the `change` event it
//    reports a picked principal with;
//  - the optimistic save: applied before the server answers, restored and reported when it refuses,
//    reported and left alone when the query may not be written, and skipped when the query has never
//    been saved.
//
// Every assertion names a translation key the view asks the global translator for, or a fixture this
// spec supplies, never a sentence a locale supplies: a copy change cannot fail this spec while a
// dropped key still does.

import {
  act, cleanup, fireEvent, render, renderHook, waitFor,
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
  UseAssigneeFilterSaveOptions, UseAssigneeFilterSaveResult,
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

/** The report the hook makes of a stored write, with the same contract `saveQuery` answers with. */
type SavedReport = NonNullable<UseAssigneeFilterSaveOptions['onSaved']>;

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

/** The project the query document names, which is the set its `assignee` values are validated against. */
const QUERY_PROJECT_ID = '99';

/**
 * How long a case waits for a term that must not be read.
 *
 * Comfortably longer than the field's own 250 ms debounce, so a read the field failed to abandon would
 * already have been issued by the time a case looks for it.
 */
const ABANDONED_TERM_WAIT_MS = 400;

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

/** A principal document as `/api/v3/principals` sends one: the id, the name and the `self` link. */
function principalDocument(id:string, name:string):unknown {
  return { id: Number(id), name, _links: { self: { href: `/api/v3/users/${id}` } } };
}

/** The members of the project the field offers while nothing has been typed. */
const MEMBER_DOCUMENTS = [
  principalDocument(ASSIGNEE_ID, ASSIGNEE_NAME),
  principalDocument(OTHER_ASSIGNEE_ID, 'Grace'),
];

/** The address the field reads its candidates from, and the only one it may reach. */
const PRINCIPALS_PATH = '/api/v3/principals';

/** The page's own CSRF tag, which every request of the API client is signed with. */
const CSRF_META_SELECTOR = 'meta[name="csrf-token"]';

/** Every value below is synthetic; the token only has to be a string the page's meta tag can hold. */
const CSRF_TOKEN = 'test-csrf-token';

/** The collection the stubbed API answers the candidate read with, for every project and exclusion. */
let principalCollection:unknown = { _embedded: { elements: MEMBER_DOCUMENTS } };

beforeEach(() => {
  // The translator every control reads its labels from is installed once for the browser session;
  // here it echoes the key back, so a case can name a key and still tell the labels apart.
  tMock.mockReset();
  tMock.mockImplementation((key:string) => `t:${key}`);
  vi.stubGlobal('I18n', { t: tMock, locale: 'en' });

  principalCollection = { _embedded: { elements: MEMBER_DOCUMENTS } };

  // The API client signs every request with the page's CSRF token, which the Rails page carries and
  // the client refuses to send without. Every spec file shares one browser page, so a tag that
  // outlived its case is removed first.
  document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());
  const csrfMeta = document.createElement('meta');
  csrfMeta.name = 'csrf-token';
  csrfMeta.content = CSRF_TOKEN;
  document.head.append(csrfMeta);

  // The one read these controls perform is the candidate list of the search field, and the one write
  // they perform is injected. Any other address would be a stray request (AAP 0.10.1 constraint 6).
  fetchMock = vi.fn((input:unknown) => {
    const url = String(input);

    if (url.startsWith(PRINCIPALS_PATH)) {
      return Promise.resolve(new Response(JSON.stringify(principalCollection), {
        status: 200,
        headers: { 'Content-Type': 'application/hal+json' },
      }));
    }

    return Promise.reject(new Error(`The assignee controls reach no address but the principal search: ${url}`));
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  // The rendered tree, the page-globals and the spies all belong to a single case.
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  // The page is shared with every other spec file, so the token tag goes with the case that set it.
  document.querySelectorAll(CSRF_META_SELECTOR).forEach((meta) => meta.remove());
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
 * project-less page a planner may also run on. It runs inside the toast host the planner mounts it
 * in, which is where a read the API refused is reported to the user.
 *
 * The field is created once the candidates have arrived — an element created without them could not
 * be given them afterwards — so this waits for it, as the page object waits for the input it types
 * into.
 */
async function renderAutocompleter(
  props:AssigneeAutocompleterProps,
  context:PageContext = PAGE_CONTEXT,
):Promise<RenderedAutocompleter> {
  const { container, unmount } = render(
    pageElement(context, createElement(AssigneeAutocompleter, props)),
  );

  const host = await waitFor(() => elementOf<HTMLElement>(container, AUTOCOMPLETER_SELECTOR));

  return { container, host, unmount };
}

/** The addresses the field asked the API for, in the order it asked. */
function requestedUrls():string[] {
  return (fetchMock.mock.calls as unknown[][]).map(([input]) => String(input));
}

/** The filters one recorded request carried, decoded from the `filters` parameter it sent. */
function filtersOf(url:string):unknown {
  return JSON.parse(new URL(url, window.location.origin).searchParams.get('filters') ?? 'null') as unknown;
}

/** The term one recorded request searched for, or `''` when it searched for none. */
function searchedTermOf(url:string):string {
  const filters = filtersOf(url) as { typeahead?:{ values?:unknown[] } }[];
  const typeahead = filters.find((filter) => filter.typeahead !== undefined);
  const term = typeahead?.typeahead?.values?.[0];

  return typeof term === 'string' ? term : '';
}

/** The filters the candidate request carried, decoded from the `filters` parameter it sent. */
function requestedFilters():unknown {
  const request = requestedUrls().find((url) => url.startsWith('/api/v3/principals'));

  if (request === undefined) {
    throw new Error('The field asked the API for no principals.');
  }

  return filtersOf(request);
}

/** The inputs the hosted element was handed, decoded from the JSON attribute it reads them from. */
function handedItems(host:HTMLElement):unknown {
  return JSON.parse(host.getAttribute('data-items') ?? 'null') as unknown;
}

/** The list the field offers now, read off the input the element in the document was assigned. */
function offeredItems(host:HTMLElement):unknown {
  return (host as HTMLElement & { items?:unknown }).items;
}

/** The predicate the element filters the list it holds by. */
function offeredSearchFn(host:HTMLElement):((term:string, item:unknown) => boolean)|undefined {
  return (host as HTMLElement & { searchFn?:(term:string, item:unknown) => boolean }).searchFn;
}

/** Dispatches the change the hosted element reports a picked principal with. */
function changeOn(host:HTMLElement, detail:unknown):void {
  act(() => {
    host.dispatchEvent(new CustomEvent('change', { detail }));
  });
}

/** Dispatches the search the hosted element reports one typed term with. */
function searchOn(host:HTMLElement, term:string):void {
  act(() => {
    host.dispatchEvent(new CustomEvent('search', { detail: { term, items: [] } }));
  });
}

/** A HAL answer, as the stubbed endpoint sends one. */
function halAnswer(body:unknown):Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type':'application/hal+json' },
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
  it('renders exactly one search host, and it is the element the page object looks for', async () => {
    const { container, host } = await renderAutocompleter(autocompleterProps());

    expect(container.querySelectorAll(AUTOCOMPLETER_SELECTOR)).toHaveLength(1);
    expect(host.tagName.toLowerCase()).toBe('opce-autocompleter');
    // The ng-select markup the page object types into (`.ng-dropdown-panel`, `.ng-option`) is produced
    // by the registered Angular element, which this environment does not upgrade: what is pinned here
    // is the host the page object finds and the inputs this file hands that element, not the field
    // ng-select would render inside it.
    expect(container.querySelector(AUTOCOMPLETER_INPUT_SELECTOR)).toBeNull();
    expect(host.childElementCount).toBe(0);
    expect(container.querySelectorAll(`${AUTOCOMPLETER_INPUT_SELECTOR}, input`)).toHaveLength(0);
    // The options are drawn as principals, which is the markup the replaced field showed, and the
    // element filters the list it is given on the field it labels them by.
    expect(host.getAttribute('data-resource')).toBe(JSON.stringify('principals'));
    expect(host.getAttribute('data-bind-label')).toBe(JSON.stringify('name'));
  });

  it('reads the members of the project from the principal collection, and excludes nothing yet', async () => {
    await renderAutocompleter(autocompleterProps({ projectId: PROJECT_ID }));

    // The `filters` document is written out as it travels — the JSON the API reads, then the
    // percent-encoding the query string gives it — so an encoder that stopped producing this
    // document fails here instead of agreeing with an assertion built by the same code.
    expect(requestedUrls()).toEqual([
      expect.stringContaining('/api/v3/principals?filters=%5B%7B%22member%22%3A%7B%22operator%22%3A%22%3D%22%2C%22values%22%3A%5B%2242%22%5D%7D%7D%5D'),
    ]);
    expect(requestedFilters()).toEqual([{ member: { operator: '=', values: ['42'] } }]);
    // The whole collection, which is what the replaced search asked for as well.
    expect(requestedUrls()[0]).toContain('pageSize=-1');
  });

  it('hands the element the principals the API answered with, as the candidates it offers', async () => {
    const { host } = await renderAutocompleter(autocompleterProps({ projectId: PROJECT_ID }));

    expect(handedItems(host)).toEqual([
      { id: ASSIGNEE_ID, name: ASSIGNEE_NAME, href: ASSIGNEE_HREF },
      { id: OTHER_ASSIGNEE_ID, name: 'Grace', href: OTHER_ASSIGNEE_HREF },
    ]);
  });

  it('keeps the principals the planner already holds out of the answer', async () => {
    await renderAutocompleter(autocompleterProps({
      projectId: PROJECT_ID,
      alreadySelectedIds: [ASSIGNEE_ID],
    }));

    expect(requestedFilters()).toEqual([
      { member: { operator: '=', values: ['42'] } },
      { id: { operator: '!', values: ['7'] } },
    ]);
  });

  it('falls back to the project of the page the planner is mounted on', async () => {
    await renderAutocompleter(autocompleterProps({ projectId: undefined }));

    expect(requestedFilters()).toEqual([{ member: { operator: '=', values: ['42'] } }]);
  });

  it('searches every principal in global mode, which has no project to scope to', async () => {
    await renderAutocompleter(autocompleterProps({ projectId: undefined }), GLOBAL_PAGE_CONTEXT);

    expect(requestedFilters()).toEqual([]);
  });

  it('leaves an empty selection out of the exclusion filter', async () => {
    await renderAutocompleter(autocompleterProps({ alreadySelectedIds: ['', ASSIGNEE_ID] }));

    expect(requestedFilters()).toEqual([
      { member: { operator: '=', values: ['42'] } },
      { id: { operator: '!', values: ['7'] } },
    ]);
  });

  it('leaves the field in place with nothing to offer when the read fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failure = new Error('The principals could not be read.');
    fetchMock.mockImplementation(() => Promise.reject(failure));
    const onReadFailure = vi.fn<(error:unknown) => void>();

    const { host } = await renderAutocompleter(autocompleterProps({ onReadFailure }));

    // The row the user opened does not disappear under them, and the failure is reported once.
    expect(handedItems(host)).toEqual([]);
    expect(consoleError).toHaveBeenCalledTimes(1);
    // An empty list must not be all the user is told: the page that mounted the field is asked to
    // report the failure, which is what puts a message in front of them (AAP 0.12.1).
    expect(onReadFailure).toHaveBeenCalledTimes(1);
    // The same failure object the console was given, mapped by the API client rather than the raw
    // rejection, so the page reports what the field saw and not a second rendition of it.
    expect(onReadFailure).toHaveBeenCalledWith(consoleError.mock.calls[0][1]);
  });

  it('reads past the page the whole-collection request answered with', async () => {
    // `pageSize=-1` is clamped to the instance's maximum page size, so a collection longer than that
    // arrives with more documents to read: `total` says how many there are, `count` how many are in
    // hand, and `pageSize` the size the server actually served.
    const lastMember = principalDocument('9', 'Linus');

    fetchMock.mockImplementation((input:unknown) => {
      const offset = new URL(String(input), window.location.origin).searchParams.get('offset');

      return Promise.resolve(halAnswer(offset === '2'
        ? { total:3, count:1, pageSize:2, _embedded:{ elements:[lastMember] } }
        : { total:3, count:2, pageSize:2, _embedded:{ elements:MEMBER_DOCUMENTS } }));
    });

    const { host } = await renderAutocompleter(autocompleterProps({ projectId: PROJECT_ID }));

    // The first read asks for the whole collection from the first offset, and the rest are read with
    // the page size the answer reported, from the offset after it.
    expect(requestedUrls()).toHaveLength(2);
    expect(requestedUrls()[0]).toContain('pageSize=-1');
    expect(requestedUrls()[0]).toContain('offset=1');
    expect(requestedUrls()[1]).toContain('pageSize=2');
    expect(requestedUrls()[1]).toContain('offset=2');
    // Both pages are offered in page order, which is the whole collection this field has to offer: a
    // member beyond the page-size bound would otherwise never be selectable.
    expect(handedItems(host)).toEqual([
      { id: ASSIGNEE_ID, name: ASSIGNEE_NAME, href: ASSIGNEE_HREF },
      { id: OTHER_ASSIGNEE_ID, name: 'Grace', href: OTHER_ASSIGNEE_HREF },
      { id: '9', name: 'Linus', href: '/api/v3/users/9' },
    ]);
  });

  it('searches the API for the term typed and offers the answer in the field already shown', async () => {
    const { container, host } = await renderAutocompleter(autocompleterProps({ projectId: PROJECT_ID }));

    // What the searched read answers with: a principal the list of members did not carry.
    principalCollection = { _embedded: { elements: [principalDocument('11', 'Petra Press')] } };
    searchOn(host, 'pet');

    await waitFor(() => {
      expect(offeredItems(host)).toEqual([{ id: '11', name: 'Petra Press', href: '/api/v3/users/11' }]);
    });

    // One read for the term, carrying the `typeahead **` filter the replaced field searched with next
    // to the member filter that keeps the search inside the project.
    expect(requestedUrls()).toHaveLength(2);
    expect(filtersOf(requestedUrls()[1])).toEqual([
      { member: { operator:'=', values:[PROJECT_ID] } },
      { typeahead: { operator:'**', values:['pet'] } },
    ]);
    // The answer reaches the element already in the document rather than a new one, because replacing
    // it would take the typed term and the open dropdown away.
    expect(container.querySelector(AUTOCOMPLETER_SELECTOR)).toBe(host);
    // The attribute the element was created with still describes the first list, and the answer is the
    // input assigned on it afterwards.
    expect(handedItems(host)).toEqual([
      { id: ASSIGNEE_ID, name: ASSIGNEE_NAME, href: ASSIGNEE_HREF },
      { id: OTHER_ASSIGNEE_ID, name: 'Grace', href: OTHER_ASSIGNEE_HREF },
    ]);
    // The answer is offered as the API wrote it: the term was matched against the login and the mail
    // address as well as the name, so the element must not filter it again by the name it labels with.
    expect(offeredSearchFn(host)?.('pet', { id: '11', name: 'Petra Press' })).toBe(true);
  });

  it('does not offer the answer to a term the user has typed past', async () => {
    const abandoned = deferred<Response>();
    const current = principalDocument('12', 'Tessa Tester');

    fetchMock.mockImplementation((input:unknown, init:RequestInit = {}) => {
      const url = String(input);

      if (searchedTermOf(url) !== 'pet') {
        return Promise.resolve(halAnswer({ _embedded: { elements:[current] } }));
      }

      // A read that answers only when the case says so, and rejects when the field abandons it, the
      // way the transport stops a request whose signal was aborted.
      return new Promise<Response>((resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          reject(new DOMException('The request was abandoned.', 'AbortError'));
        }, { once:true });
        void abandoned.promise.then(resolve, reject);
      });
    });

    const { container, host } = await renderAutocompleter(autocompleterProps({ projectId: PROJECT_ID }));

    searchOn(host, 'pet');
    await waitFor(() => {
      expect(requestedUrls().some((url) => searchedTermOf(url) === 'pet')).toBe(true);
    });

    searchOn(host, 'tes');
    await waitFor(() => {
      expect(offeredItems(host)).toEqual([{ id: '12', name: 'Tessa Tester', href: '/api/v3/users/12' }]);
    });

    // The abandoned term answers late, and nothing of it reaches the field.
    abandoned.resolve(halAnswer({ _embedded: { elements:[principalDocument('11', 'Petra Press')] } }));
    await act(async () => {
      await abandoned.promise;
    });

    expect(offeredItems(host)).toEqual([{ id: '12', name: 'Tessa Tester', href: '/api/v3/users/12' }]);
    expect(container.querySelector(AUTOCOMPLETER_SELECTOR)).toBe(host);
  });

  it('searches the project the query belongs to when neither the caller nor the page names one', async () => {
    const { host } = await renderAutocompleter(
      autocompleterProps({ projectId: undefined, queryProjectId: QUERY_PROJECT_ID }),
      GLOBAL_PAGE_CONTEXT,
    );

    // The query's own project is the set its `assignee` values are validated against, so the field
    // searches that project's members rather than every principal the instance holds.
    expect(requestedFilters()).toEqual([{ member: { operator:'=', values:[QUERY_PROJECT_ID] } }]);
    expect(handedItems(host)).toEqual([
      { id: ASSIGNEE_ID, name: ASSIGNEE_NAME, href: ASSIGNEE_HREF },
      { id: OTHER_ASSIGNEE_ID, name: 'Grace', href: OTHER_ASSIGNEE_HREF },
    ]);

    principalCollection = { _embedded: { elements:[principalDocument('11', 'Petra Press')] } };
    searchOn(host, 'pet');

    await waitFor(() => {
      expect(requestedUrls()).toHaveLength(2);
    });

    // A term searches inside that same project, so every principal the field can offer is one the
    // query accepts: a non-member is not reachable from this list at all.
    expect(filtersOf(requestedUrls()[1])).toEqual([
      { member: { operator:'=', values:[QUERY_PROJECT_ID] } },
      { typeahead: { operator:'**', values:['pet'] } },
    ]);
  });

  it('searches for no term once the field is gone', async () => {
    const { host, unmount } = await renderAutocompleter(autocompleterProps());

    // The term is still waiting out the debounce when the field goes away with the lane it belonged to.
    searchOn(host, 'pet');
    unmount();

    await new Promise((resolve) => { window.setTimeout(resolve, ABANDONED_TERM_WAIT_MS); });

    // Nothing is read for it: no request outlives the field that asked for it.
    expect(requestedUrls()).toHaveLength(1);
  });

  it('reports the principal a change names', async () => {
    const onSelect = vi.fn<(picked:PlannerPrincipal) => void>();
    const { host } = await renderAutocompleter(autocompleterProps({ onSelect }));

    changeOn(host, { id: ASSIGNEE_ID, name: ASSIGNEE_NAME, href: ASSIGNEE_HREF });

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith({ id: ASSIGNEE_ID, name: ASSIGNEE_NAME, href: ASSIGNEE_HREF });
  });

  it('reports a principal whose id arrives as a number as the id a filter carries', async () => {
    const onSelect = vi.fn<(picked:PlannerPrincipal) => void>();
    const { host } = await renderAutocompleter(autocompleterProps({ onSelect }));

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

  it.each(MALFORMED_DETAILS)('ignores a change carrying %s', async (_label, detail) => {
    const onSelect = vi.fn();
    const { host } = await renderAutocompleter(autocompleterProps({ onSelect }));

    changeOn(host, detail);

    // A principal that cannot be filtered on, or removed again, is not turned into a half-known one.
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('stops listening once the view is gone', async () => {
    const onSelect = vi.fn();
    const { host, unmount } = await renderAutocompleter(autocompleterProps({ onSelect }));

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
  onSaved?:Mock<SavedReport>;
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
    onSaved: options.onSaved,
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
    // No visibility is stated: a write to a saved query keeps the one the query already stores. Stating
    // one here would be a decision this caller never made, and it is what turns a shared planner private.
    expect(options).not.toHaveProperty('publicQuery');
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

  it.each([
    {
      action: 'an added principal',
      change: (save:UseAssigneeFilterSaveResult) => save.addAssignee(principal()),
    },
    {
      action: 'a removed principal',
      change: (save:UseAssigneeFilterSaveResult) => save.removeAssignee(OTHER_ASSIGNEE_HREF),
    },
  ])('writes nothing and reports the withheld change for $action when the query may not be written', async ({ change }) => {
    const saveImpl = successfulSave();
    const onChange = vi.fn<(props:QueryProps) => void>();
    const { result, handle } = renderSave({
      saveImpl, onChange, queryProps: PROPS_WITH_ASSIGNEE, canUpdateQuery: false,
    });
    const showError = vi.spyOn(handle.api!, 'showError');

    // Whether the query may be written is the caller's answer, read from the query's own links;
    // nothing in the view re-derives it (AAP 0.14.3).
    await act(async () => {
      await change(result.current);
    });

    // Nothing was written and the view was handed no new props, so the filter and the lane keep the
    // assignee they showed.
    expect(saveImpl).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();

    // The withheld change is reported, once, in the banner a refused save shows: the control stays
    // live as the replaced page's was, so a press must be answered rather than pass silently.
    expect(showError).toHaveBeenCalledTimes(1);
    expect(showError).toHaveBeenCalledWith(`t:${FAILURE_KEY}`);
    expect(document.body.querySelectorAll('.op-toast.-error')).toHaveLength(1);
    expect(toastOf('error')).toHaveTextContent(`t:${FAILURE_KEY}`);
    expect(requestedKeys()).toContain(FAILURE_KEY);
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
    const onSaved = vi.fn<SavedReport>();
    const { result } = renderSave({ saveImpl, onChange, onSaved, query: UNSAVED_QUERY });

    await act(async () => {
      await result.current.addAssignee(principal());
    });

    // A query-less planner holds its settings in the URL, which is where `onChange` puts them; a save
    // here would have to invent a query, so none is issued and no stored answer is reported.
    expect(saveImpl).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(assigneeValuesOf(onChange.mock.calls[0][0])).toEqual([ASSIGNEE_ID]);
    // The filter did change, which is the whole of what the user sees, so the update is still reported.
    expect(toastOf('success')).toHaveTextContent(`t:${SUCCESS_KEY}`);
  });

  it('applies an unsaved planner even where the query may not be written', async () => {
    const saveImpl = successfulSave();
    const onChange = vi.fn<(props:QueryProps) => void>();
    const { result } = renderSave({
      saveImpl, onChange, query: UNSAVED_QUERY, canUpdateQuery: false,
    });

    await act(async () => {
      await result.current.addAssignee(principal());
    });

    // A planner that was never saved stores nothing, so there is no write for the permission to
    // withhold: the change still lands in the URL through `onChange` and is reported as a change.
    expect(saveImpl).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(assigneeValuesOf(onChange.mock.calls[0][0])).toEqual([ASSIGNEE_ID]);
    expect(toastOf('success')).toHaveTextContent(`t:${SUCCESS_KEY}`);
    expect(document.body.querySelector('.op-toast.-error')).toBeNull();
  });

  it('reports the document a stored write answered with, once the API has accepted it', async () => {
    const saveImpl = successfulSave();
    const onSaved = vi.fn<SavedReport>();
    const { result } = renderSave({ saveImpl, onSaved });

    await act(async () => {
      await result.current.addAssignee(principal());
    });

    // The settings the change wrote are the query's own from here on, so the caller is told what the
    // write answered with: it is the document its page re-reads instead of the URL's own settings.
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved.mock.calls[0][0]).toBe(SAVED_RESULT);
  });

  it('reports no stored answer when the API refuses the write', async () => {
    const saveImpl = vi.fn<SaveImpl>().mockRejectedValue(new Error('Request failed'));
    const onSaved = vi.fn<SavedReport>();
    const onChange = vi.fn<(props:QueryProps) => void>();
    const { result } = renderSave({ saveImpl, onSaved, onChange });

    await act(async () => {
      await result.current.addAssignee(principal());
    });

    // The write stored nothing: the change was taken back, and the caller keeps describing the settings
    // it holds rather than an answer the API never gave.
    expect(onSaved).not.toHaveBeenCalled();
    expect(onChange.mock.calls[1][0]).toBe(PROPS_WITHOUT_ASSIGNEE);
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
