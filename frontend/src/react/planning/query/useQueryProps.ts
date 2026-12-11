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

import { useEffect, useState } from 'react';
import type { QueryParams } from '../api/endpoints';

/*
 * The `query_props` vocabulary of the planning views.
 *
 * A query's settings travel in that one URL parameter as JSON, and the format is
 * shared with the Angular views these views replace: a query saved here has to
 * open unchanged there and the other way round. So this module parses and writes
 * that very format instead of one of its own, and it is the only module in the
 * React tree that knows how a props key becomes a request parameter.
 */

/** The most work packages the planning views ask for in one request. */
export const MAX_DISPLAYED = 500;

/** One filter as `query_props` carries it: its name, its operator and its values. */
export interface QueryPropsFilter {
  n:string;
  o:string;
  v:unknown;
}

/**
 * The settings `query_props` may carry.
 *
 * The index signature is deliberate: a query stored by an older or newer version
 * of the application may hold keys this one does not enumerate, and a round trip
 * has to hand them back untouched rather than drop them.
 */
export interface QueryProps {
  /** Columns. */
  c?:string[];
  /** Sums enabled? */
  s?:boolean;
  /** Sort by criteria, `id:asc`. */
  t?:string;
  /** Group by criteria. */
  g?:string|null;
  /** Filters. */
  f?:QueryPropsFilter[];
  /** Hierarchies. */
  hi?:boolean;
  /** Highlighting mode. */
  hl?:string;
  /** Highlighted attributes. */
  hla?:string[];
  /** Display representation. */
  dr?:string;
  /** Include subprojects. */
  is?:boolean;
  /** Pagination: offset and page size. */
  pa?:string|number;
  pp?:string|number;
  /** Timeline options. */
  tv?:boolean;
  tzl?:string;
  tll?:string;
  /** Timestamps options. */
  ts?:string;
  [key:string]:unknown;
}

/**
 * A parsed JSON value that is an object, or `undefined` for anything else — an
 * array, a primitive, `null`.
 */
function asRecord(value:unknown):Record<string, unknown>|undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }

  return value as Record<string, unknown>;
}

/**
 * A list of strings: `undefined` when the value is absent, `null` when it is
 * present but is not such a list. The caller decides what the two mean, because a
 * key whose value cannot be read is not the same thing as a missing key.
 */
function asStringList(value:unknown):string[]|undefined|null {
  if (value === undefined) {
    return undefined;
  }

  if (!Array.isArray(value)) {
    return null;
  }

  const entries = value as unknown[];
  const strings = entries.filter((entry):entry is string => typeof entry === 'string');

  return strings.length === entries.length ? strings : null;
}

/**
 * The payload the URL carries, decoded as far as it needs to be.
 *
 * The URL decoder unescapes the parameter once, and the page that wrote it
 * escaped the JSON a second time before putting it in the URL — which is why the
 * Angular list service decodes once more before parsing. A payload that already
 * starts like JSON is taken as it stands, so both forms parse identically.
 */
function decodeQueryProps(raw:string):string|undefined {
  const trimmed = raw.trim();

  if (trimmed === '') {
    return undefined;
  }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return trimmed;
  }

  try {
    return decodeURIComponent(trimmed);
  } catch {
    // A lone `%` or a truncated escape sequence is not a payload at all.
    return undefined;
  }
}

/**
 * One filter of a parsed payload, with its values always in list form.
 *
 * A bare value is the form an older payload carried; the request builder still
 * reads it that way. An absent `v` stays absent, because a filter that was stored
 * without values has to reach the API without them.
 */
function parseFilter(value:unknown):QueryPropsFilter|undefined {
  const source = asRecord(value);

  if (source === undefined) {
    return undefined;
  }

  const { n, o } = source;

  if (typeof n !== 'string' || n === '' || typeof o !== 'string' || o === '') {
    return undefined;
  }

  const raw = source.v;
  const values = raw === undefined
    ? undefined
    : (Array.isArray(raw) ? [...raw as unknown[]] : [raw]);

  // Spread rather than rebuilt from the three keys, so a filter carrying more than
  // this version knows about keeps them in the order it was written with.
  return { ...source, n, o, v: values };
}

/** The filter list of a parsed payload, or `undefined` when it is not one. */
function parseFilters(value:unknown):QueryPropsFilter[]|undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const filters:QueryPropsFilter[] = [];

  for (const entry of value as unknown[]) {
    const filter = parseFilter(entry);

    if (filter === undefined) {
      return undefined;
    }

    filters.push(filter);
  }

  return filters;
}

/**
 * The props of a parsed payload.
 *
 * The source is spread rather than rebuilt from a fixed field list: the order its
 * keys were written in is what makes a round trip byte-identical, and a query
 * saved with one order has to be read back with the same one.
 */
function propsFrom(source:Record<string, unknown>, rawFilters:unknown):QueryProps|undefined {
  const columns = asStringList(source.c);

  if (columns === null) {
    return undefined;
  }

  const highlightedAttributes = asStringList(source.hla);

  if (highlightedAttributes === null) {
    return undefined;
  }

  const filters = rawFilters === undefined ? undefined : parseFilters(rawFilters);

  if (rawFilters !== undefined && filters === undefined) {
    return undefined;
  }

  const props = { ...source } as QueryProps;

  if (columns !== undefined) {
    props.c = columns;
  }

  if (highlightedAttributes !== undefined) {
    props.hla = highlightedAttributes;
  }

  if (filters !== undefined) {
    props.f = filters;
  }

  return props;
}

/**
 * The props a `query_props` value describes, or `undefined` when it describes
 * none.
 *
 * A malformed payload is treated as absent and never thrown: a view has to render
 * the query its URL can still express rather than fail on the parameter. A bare
 * JSON array is the filter list the first version of the format wrote and is read
 * as `{ f: […] }`.
 */
export function parseQueryProps(raw:string|null|undefined):QueryProps|undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }

  const decoded = decodeQueryProps(raw);

  if (decoded === undefined) {
    return undefined;
  }

  let parsed:unknown;

  try {
    parsed = JSON.parse(decoded) as unknown;
  } catch {
    return undefined;
  }

  if (Array.isArray(parsed)) {
    return propsFrom({}, parsed);
  }

  const source = asRecord(parsed);

  return source === undefined ? undefined : propsFrom(source, source.f);
}

/**
 * The `query_props` value of these props, with no sorting and no rewriting, so
 * that `serializeQueryProps(parseQueryProps(x))` gives `x` back for a well-formed
 * `x`.
 */
export function serializeQueryProps(props:QueryProps):string {
  return JSON.stringify(props);
}

/** The filter that limits a query to a date window, as the calendar writes it. */
export function dateFilter(startDate:string, endDate:string):QueryPropsFilter {
  return { n: 'datesInterval', o: '<>d', v: [startDate, endDate] };
}

/**
 * The props for a date window, with any window they already carried replaced.
 *
 * The window is the one thing the calendar and the planner always decide for
 * themselves, and the pagination is pinned to the first page of the largest
 * collection they display, so a saved query cannot open on a page it never had.
 */
export function replaceDatesInterval(props:QueryProps, startDate:string, endDate:string):QueryProps {
  const filters = props.f ?? [];

  return {
    ...props,
    pp: MAX_DISPLAYED,
    pa: 1,
    f: [
      ...filters.filter((filter) => filter.n !== 'datesInterval'),
      dateFilter(startDate, endDate),
    ],
  };
}

/** The props a planning view starts from when its URL carries none. */
export function defaultQueryProps(startDate:string, endDate:string):QueryProps {
  return {
    c: ['id'],
    t: 'id:asc',
    f: [
      { n: 'status', o: '*', v: [] },
      dateFilter(startDate, endDate),
    ],
    dr: 'cards',
    hi: false,
    pp: MAX_DISPLAYED,
    pa: 1,
  };
}

/** One filter as the `filters` parameter carries it. */
interface EncodedQueryPropsFilter {
  operator:string;
  values?:unknown[];
}

/**
 * The operator as the API reads it. The payload may carry it percent-encoded; one
 * that cannot be decoded is passed through as written, because a value the view
 * cannot make sense of must not take the request down with it.
 */
function decodeOperator(operator:string):string {
  try {
    return decodeURIComponent(operator);
  } catch {
    return operator;
  }
}

/** The `filters` parameter, in the order the props list their filters. */
function encodePropsFilters(filters:QueryPropsFilter[]):string {
  const encoded:Record<string, EncodedQueryPropsFilter>[] = filters.map((filter) => {
    const attributes:EncodedQueryPropsFilter = { operator: decodeOperator(filter.o) };

    if (filter.v) {
      attributes.values = Array.isArray(filter.v) ? [...filter.v as unknown[]] : [filter.v];
    }

    return { [filter.n]: attributes };
  });

  return JSON.stringify(encoded);
}

/**
 * The filters that are a query's own bookkeeping rather than a condition on the work packages it selects,
 * in both spellings they reach this module in: `query_props` names a filter by the API's filter-instance id
 * (`manualSort`), while a filter document's key is the model's (`manual_sort`).
 */
const BOOKKEEPING_FILTER_NAMES:ReadonlySet<string> = new Set(['manualSort', 'manual_sort']);

/**
 * The props a work-package collection request carries: every filter of the query except its own bookkeeping.
 *
 * `manualSort` is the query's record of the order its rows were dragged into, not a condition on which work
 * packages it selects. The API evaluates it against the ordered work packages of that one query
 * (`app/models/queries/work_packages/filter/manual_sort_filter.rb:39-56`), and a plain
 * `/api/v3/work_packages` collection request carries no such context: the filter matches nothing, the
 * collection comes back `total: 0`, and a calendar over a query that lists work packages everywhere else
 * draws an empty grid. Its filter-instance schema states the same thing by publishing no operator for it
 * (`GET /api/v3/queries/filter_instance_schemas/manualSort` → `operators: []`).
 *
 * Only the request is built without it. The props are handed back with the filter still in `f` — a copy, so
 * the caller's own object is untouched — which keeps `parseQueryProps`/`serializeQueryProps` round-tripping
 * the payload byte-identically and a query saved from this view in possession of it. Every other filter
 * travels unchanged, in its order.
 */
export function collectionQueryProps(props:QueryProps):QueryProps {
  const filters = props.f;

  if (!filters?.some((filter) => BOOKKEEPING_FILTER_NAMES.has(filter.n))) {
    return props;
  }

  return { ...props, f: filters.filter((filter) => !BOOKKEEPING_FILTER_NAMES.has(filter.n)) };
}

/**
 * The request parameters this props object describes, in the order the API
 * parameters are declared in.
 *
 * The mapping and its order are the Angular page's, one parameter for one props
 * key: a request that differs from the one that page sends is a behaviour change,
 * so a key the table does not name is dropped rather than guessed at. Keys are
 * only set from a value that the API distinguishes from "not sent", which is why
 * the handler below checks for `undefined` where `false` is meaningful.
 */
export function queryParamsFromProps(props?:QueryProps):QueryParams {
  const params:QueryParams = {};

  if (props === undefined) {
    return params;
  }

  if (props.c) {
    params['columns[]'] = props.c.map((column) => column);
  }

  if (props.s) {
    params.showSums = props.s;
  }

  // Set unconditionally, as the Angular parameter builder does; the query string
  // builder drops a value that is undefined on the way into the request.
  params.timelineVisible = props.tv;

  if (props.tv) {
    if (props.tll) {
      params.timelineLabels = props.tll;
    }

    if (props.tzl) {
      params.timelineZoomLevel = props.tzl;
    }
  }

  if (props.dr) {
    params.displayRepresentation = props.dr;
  }

  if (props.is !== undefined) {
    params.includeSubprojects = props.is;
  }

  if (props.hl) {
    params.highlightingMode = props.hl;
  }

  if (props.hla) {
    params['highlightedAttributes[]'] = props.hla.map((attribute) => attribute);
  }

  if (props.hi !== undefined) {
    params.showHierarchies = props.hi;
  }

  params.groupBy = props.g ?? '';

  if (props.f) {
    params.filters = encodePropsFilters(props.f);
  }

  if (props.t) {
    params.sortBy = JSON.stringify(props.t.split(',').map((sort) => sort.split(':')));
  }

  if (props.ts) {
    params.timestamps = props.ts;
  }

  if (props.pa) {
    params.offset = props.pa;
  }

  if (props.pp) {
    params.pageSize = props.pp;
  }

  return params;
}

/**
 * Whether the settings menu offers to save the query, which the URL decides: the
 * affordance is shown exactly while the page carries `query_props`, because that
 * parameter is the only sign that the query on screen differs from the saved one.
 */
export function saveButtonVisible(search?:string):boolean {
  return !!new URLSearchParams(search ?? window.location.search).get('query_props');
}

/**
 * A stable identity for a props object, so a caller can react to the props
 * changing without holding a "dirty" flag of its own: equal props give equal
 * checksums, and no props give the empty one.
 */
export function queryPropsChecksum(props?:QueryProps):string {
  return props === undefined ? '' : serializeQueryProps(props);
}

/**
 * Whether the save affordance belongs on screen for these props, re-read from the
 * URL whenever the props change and whenever the browser navigates through its
 * history.
 *
 * The listener is removed on teardown by the very reference that added it, so a
 * view that disconnects leaves nothing behind on `window`.
 */
export function useSaveButtonVisible(props?:QueryProps):boolean {
  const checksum = queryPropsChecksum(props);
  const [visible, setVisible] = useState(() => saveButtonVisible());

  // The props changing is a reason to read the URL again, not a reason to believe
  // the query is unsaved: the page writes the new settings to the URL first.
  useEffect(() => {
    setVisible(saveButtonVisible());
  }, [checksum]);

  useEffect(() => {
    const onPopState = ():void => {
      setVisible(saveButtonVisible());
    };

    window.addEventListener('popstate', onPopState);

    return () => {
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  return visible;
}
