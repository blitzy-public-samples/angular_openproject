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

import { useCallback, useMemo } from 'react';
import { apiGet } from '../api/client';
import { defaultQueryPath, queryPath } from '../api/endpoints';
import { findLink } from '../api/hal';
import type { HalResourceShape } from '../api/hal';
import { usePageContext } from '../context/pageContext';
import { useQuery } from '../state/QueryProvider';
import { queryKeys } from '../state/keys';
import {
  parseQueryProps,
  queryParamsFromProps,
  replaceDatesInterval,
  serializeQueryProps,
} from './useQueryProps';
import type { QueryProps, QueryPropsFilter } from './useQueryProps';
import { readUrlState } from './useUrlState';

/*
 * The query-loading hook of the planning views: one URL state becomes one request.
 *
 * A saved query is read with `pageSize: 0` and no settings, so the server answers it as it was persisted; an
 * explicit `query_props` payload is read from the default query resource with those settings as parameters and
 * wins over a saved query the URL also names; a URL that names neither reads the default query, scoped to the
 * page's project, because that is the query such a page shows — the replaced implementation loads it the same
 * way for a request that names no query id.
 *
 * The settings a saved query renders with are derived from the document that arrived rather than by a second
 * request, which is the adaptation the Angular calendar makes by re-reading the query: the hook reports what
 * that document stores and leaves the window to the view that knows the one on screen.
 *
 * Nothing here writes to the URL — `setViewState` owns that — and nothing is cached outside React: the query
 * client belongs to the mounted view (see `../state/QueryProvider`), so two views on one page share neither a
 * cache entry nor a request.
 *
 * One divergence from the Angular list service is deliberate: a failed load surfaces through `error` so the view
 * renders its failed-load state, where the Angular path silently fell back to the default query.
 */

/**
 * The inputs of {@link useQueryResource}.
 */
export interface QueryResourceOptions {
  /** First day of the visible window, `YYYY-MM-DD`; it replaces the window the query itself carries. */
  startDate?:string;
  /** Last day of the visible window, `YYYY-MM-DD`. */
  endDate?:string;
  /** Whether a request may be issued at all. `false` issues none. Defaults to `true`. */
  enabled?:boolean;
  /**
   * The query a save of this view adopted, when there is one.
   *
   * A save writes the new query's id into the address with the History API, which is not a navigation:
   * nothing re-reads the URL that way, and a page whose own state did not change runs no further render,
   * so the load would keep asking for the query the save replaced. The id the save adopted is therefore
   * handed in and wins over the URL read, which is what makes the load follow the address the save wrote.
   */
  queryId?:string;
}

/**
 * What {@link useQueryResource} reports.
 */
export interface QueryResourceState {
  /** The query document, once it has loaded. */
  query?:HalResourceShape;
  /**
   * The settings the query renders with: the URL's own, or the ones the loaded document describes.
   *
   * Absent while nothing has loaded, after a refused read, and on a page whose only document is the
   * default query — that one describes the work package table's default, and both views open such a page
   * on their own settings instead.
   */
  queryProps?:QueryProps;
  /** Whether a request is in flight. */
  isLoading:boolean;
  /** The failure of the last attempt, as the API client typed it. */
  error?:Error;
  /** Issues the request again. */
  refetch:() => void;
}

/**
 * The settings a loaded query describes, with the visible window replacing the one it stored when a caller
 * names one.
 *
 * This is the port of the Angular `encodeQueryJsonParams` applied to a HAL query document, so a query saved
 * from any page opens here with the settings it was saved with. Every member is read defensively: a document
 * missing a relation, or carrying one of an unexpected shape, yields the settings it does describe instead of
 * throwing, because a query load must not take a planning view down.
 *
 * A caller that names both bounds of a window gets the stored `datesInterval` replaced by that window; a
 * caller that names none gets the settings exactly as the document stores them, its own window included.
 * Neither gets `pp` or `pa`: the pagination is the view's, and both views pin it on the one request they
 * send, together with the window they show.
 */
export function deriveQueryPropsFromQuery(
  query:HalResourceShape,
  startDate?:string,
  endDate?:string,
):QueryProps {
  const props:QueryProps = {
    c: columnIdsOf(query),
    hi: memberOf(query, 'showHierarchies') === true,
    g: groupByIdOf(query),
    ...displayRepresentationProps(query),
    ...subprojectProps(query),
    ...sumsProps(query),
    ...timelineProps(query),
    ...highlightingProps(query),
    ...sortByProps(query),
    f: filtersOf(query),
    ...timestampProps(query),
  };

  return startDate === undefined || endDate === undefined
    ? props
    : replaceDatesInterval(props, startDate, endDate);
}

/**
 * The query of the page the view is rendered on.
 *
 * Must be called inside a `QueryProvider` and a `PageContextProvider`: the request runs on the query
 * client of the mounted view, and the project the default query is read for is the one the page was
 * rendered for.
 */
export function useQueryResource(options:QueryResourceOptions = {}):QueryResourceState {
  const { startDate, endDate, enabled = true, queryId: adoptedQueryId } = options;
  const urlState = readUrlState();
  // The id a save adopted comes first: the address it wrote is read here on every render, and a save
  // that changed nothing else on the page would leave this hook reading the one it replaced.
  const queryId = adoptedQueryId ?? urlState.queryId;
  const { queryProps } = urlState;
  const { project } = usePageContext();
  const projectIdentifier = project?.identifier;

  const request = useMemo(
    () => buildQueryRequest(queryId, queryProps, projectIdentifier, startDate, endDate),
    [queryId, queryProps, projectIdentifier, startDate, endDate],
  );

  const result = useQuery({
    queryKey: request.key,
    queryFn: ({ signal }) => apiGet<HalResourceShape>(request.url, { signal }),
    enabled,
    // A refused read is reported, never repeated: the view shows what the API said and the user decides.
    retry: false,
  });

  const document = result.data;

  const derivedProps = useMemo(() => {
    // Settings the URL carries are the settings in force. A page that names a saved query sends none, and
    // the document it answers with is the only statement of the settings that query renders with.
    //
    // A page that names no query keeps the view's own defaults instead: the document it reads is the work
    // package table's default query, which filters to the work packages the table opens on, and neither the
    // calendar nor the planner has ever opened on that set.
    if (request.kind !== 'saved' || document === undefined) {
      return undefined;
    }

    return deriveQueryPropsFromQuery(document, startDate, endDate);
  }, [request.kind, document, startDate, endDate]);

  const { refetch: refetchQuery } = result;
  const refetch = useCallback(() => {
    void refetchQuery();
  }, [refetchQuery]);

  return {
    query: document,
    queryProps: request.kind === 'props' ? request.props : derivedProps,
    isLoading: result.isLoading,
    error: result.error ?? undefined,
    refetch,
  };
}

/** The cache identity of one query request, taken from the key factory every planning view shares. */
type QueryResourceKey = ReturnType<typeof queryKeys.query>|ReturnType<typeof queryKeys.defaultQuery>;

interface QueryRequestSaved {
  kind:'saved';
  url:string;
  key:QueryResourceKey;
}

interface QueryRequestProps {
  kind:'props';
  url:string;
  key:QueryResourceKey;
  props:QueryProps;
}

/** The default query a page shows when its URL names neither a saved query nor a set of settings. */
interface QueryRequestDefault {
  kind:'default';
  url:string;
  key:QueryResourceKey;
}

type QueryRequest = QueryRequestSaved|QueryRequestProps|QueryRequestDefault;

/**
 * The one request the URL state calls for.
 *
 * A `query_props` payload takes precedence over the settings a saved query stores, which is why it is read as a
 * parameter set against the query resource the URL names. Its normalised form is both the settings the view
 * renders with and, with the window written into the filters, part of the cache identity: two windows of one
 * query are two resources, and a filter change has to miss the cache in order to reload.
 *
 * A URL that names neither is answered by the default query of the page's project.
 */
function buildQueryRequest(
  queryId:string|undefined,
  rawQueryProps:string|undefined,
  projectIdentifier:string|undefined,
  startDate?:string,
  endDate?:string,
):QueryRequest {
  const urlProps = parseQueryProps(rawQueryProps);

  if (urlProps !== undefined) {
    const props = startDate !== undefined && endDate !== undefined
      ? replaceDatesInterval(urlProps, startDate, endDate)
      : urlProps;
    const params = queryParamsFromProps(props);

    return {
      kind: 'props',
      url: queryId === undefined
        ? defaultQueryPath(params, projectIdentifier)
        : queryPath(queryId, params),
      // The saved query's own entry cannot carry these parameters, and sharing it would serve one parameter
      // set's document for another, so the variant is identified by its id and its settings together.
      key: queryKeys.defaultQuery({ queryId: queryId ?? null, queryProps: serializeQueryProps(props) }),
      props,
    };
  }

  if (queryId !== undefined) {
    // `pageSize: 0` keeps the collection out of the answer: the settings are derived from the document itself,
    // so embedded work packages would only cost the request its size.
    return {
      kind: 'saved',
      url: queryPath(queryId, { pageSize: 0 }),
      key: queryKeys.query(queryId),
    };
  }

  // A URL naming neither a saved query nor its settings shows the default query, scoped to the page's
  // project: that is the query such a page renders, and the one the replaced implementation reads for a
  // request without a query id (`WpListService#streamQueryRequest` ->
  // `ApiV3QueriesPaths#find` -> `withOptionalProject(identifier).queries.default`). `pageSize: 0` keeps
  // the collection out of the answer, because the chrome reads the document's own filters and its form
  // for the schemas, never the work packages the collection would carry.
  return {
    kind: 'default',
    url: defaultQueryPath({ pageSize: 0 }, projectIdentifier),
    key: queryKeys.defaultQuery(),
  };
}

/** A member of the document itself, of which a HAL body guarantees nothing before it is narrowed. */
function memberOf(document:HalResourceShape, name:string):unknown {
  const members = asRecord(document);

  return members === undefined ? undefined : members[name];
}

/**
 * Whether the document is a query the server has stored.
 *
 * A stored query names itself with an id; the draft the API renders for a request that names none carries a
 * null id, and `new` is the id that stands for a query the user has not saved yet. The Angular encoder this
 * port replaces reads a document's persistence the same way before it decides what to write back.
 */
function isPersistedQuery(document:HalResourceShape):boolean {
  const id = memberOf(document, 'id');

  return (typeof id === 'string' && id !== '' && id !== 'new') || (typeof id === 'number' && id !== 0);
}

/** The entries of a collection relation of `_links`, in the order the API wrote them. */
function linkedEntries(document:HalResourceShape, rel:string):unknown[] {
  return asArray(asRecord(memberOf(document, '_links'))?.[rel]) ?? [];
}

/** The entries of a collection relation of `_embedded`. */
function embeddedEntries(document:HalResourceShape, rel:string):unknown[] {
  return asArray(asRecord(memberOf(document, '_embedded'))?.[rel]) ?? [];
}

/** One embedded relation, when the document carries it as an object. */
function embeddedObject(document:HalResourceShape, rel:string):Record<string, unknown>|undefined {
  return asRecord(asRecord(memberOf(document, '_embedded'))?.[rel]);
}

/**
 * The last path segment of an href, decoded the way the Angular link reader decodes it, or `undefined` when
 * there is no segment to read. A malformed escape is handed back as written rather than thrown.
 */
function segmentOf(href:string|null|undefined):string|undefined {
  if (typeof href !== 'string') {
    return undefined;
  }

  const [withoutQuery] = href.split('?');
  const segment = (withoutQuery ?? '').split('/').pop() ?? '';

  if (segment === '') {
    return undefined;
  }

  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** The id a HAL reference names: its own `id`, else the last segment of its href. */
function referenceId(reference:unknown):string|undefined {
  const record = asRecord(reference);

  if (record === undefined) {
    return undefined;
  }

  const own = record.id;

  if (typeof own === 'string' && own !== '') {
    return own;
  }

  if (typeof own === 'number') {
    return String(own);
  }

  return segmentOf(referenceHref(record));
}

/** The href a reference carries, either on itself or on its `self` link. */
function referenceHref(reference:Record<string, unknown>):string|undefined {
  const direct = asString(reference.href);

  if (direct !== undefined) {
    return direct;
  }

  return asString(asRecord(asRecord(reference._links)?.self)?.href);
}

/** The ids the given references name, in order, skipping the ones that name none. */
function referenceIds(references:unknown[]):string[] {
  const ids:string[] = [];

  references.forEach((reference) => {
    const id = referenceId(reference);

    if (id !== undefined) {
      ids.push(id);
    }
  });

  return ids;
}

/** The ids of the query's columns, from the embedded collection or from the relation that lists them. */
function columnIdsOf(document:HalResourceShape):string[] {
  const embedded = embeddedEntries(document, 'columns');

  return referenceIds(embedded.length > 0 ? embedded : linkedEntries(document, 'columns'));
}

/** The column the query groups by, or `''` when it groups by nothing. */
function groupByIdOf(document:HalResourceShape):string {
  const embeddedId = asString(embeddedObject(document, 'groupBy')?.id);

  if (embeddedId !== undefined && embeddedId !== '') {
    return embeddedId;
  }

  return segmentOf(findLink(document, 'groupBy')?.href) ?? '';
}

/** `dr`: the display representation the query was saved with. */
function displayRepresentationProps(document:HalResourceShape):Partial<QueryProps> {
  const representation = asString(memberOf(document, 'displayRepresentation'));

  return representation === undefined ? {} : { dr: representation };
}

/** `is`: whether the query includes the work packages of subprojects. */
function subprojectProps(document:HalResourceShape):Partial<QueryProps> {
  const include = asBoolean(memberOf(document, 'includeSubprojects'));

  return include === undefined ? {} : { is: include };
}

/** `s`: sums, written only when the query shows them. */
function sumsProps(document:HalResourceShape):Partial<QueryProps> {
  return memberOf(document, 'sums') === true ? { s: true } : {};
}

/** `tv` and, while the timeline is shown, its labels and zoom level. */
function timelineProps(document:HalResourceShape):Partial<QueryProps> {
  if (memberOf(document, 'timelineVisible') !== true) {
    return { tv: false };
  }

  const props:Partial<QueryProps> = { tv: true };
  const labels = asRecord(memberOf(document, 'timelineLabels'));
  const zoomLevel = asString(memberOf(document, 'timelineZoomLevel'));

  if (labels !== undefined && Object.keys(labels).length > 0) {
    props.tll = JSON.stringify(labels);
  }

  if (zoomLevel !== undefined) {
    props.tzl = zoomLevel;
  }

  return props;
}

/**
 * `hl` and `hla`: the highlighting mode, and the attributes highlighted while it is `inline`.
 *
 * A stored query always states its mode, `inline` included. Leaving `hl` out does not mean `inline` to the
 * server: the mode a query stores survives a request only through that parameter, and a request without it
 * renders the query in the instance's configured default highlighting mode instead. Only a document that is
 * not a stored query leaves the `inline` mode out, which is what the encoder this port replaces does. The
 * attributes travel as `hla` in the inline mode alone, the only mode whose highlighted attributes a request
 * can state.
 */
function highlightingProps(document:HalResourceShape):Partial<QueryProps> {
  const mode = asString(memberOf(document, 'highlightingMode'));

  if (mode === undefined || mode === '') {
    return {};
  }

  const props:Partial<QueryProps> = isPersistedQuery(document) || mode !== 'inline' ? { hl: mode } : {};

  if (mode !== 'inline') {
    return props;
  }

  const embedded = embeddedEntries(document, 'highlightedAttributes');
  const attributes = referenceIds(embedded.length > 0 ? embedded : linkedEntries(document, 'highlightedAttributes'));

  if (attributes.length > 0) {
    props.hla = attributes;
  }

  return props;
}

/** `t`: the sort criteria, as the comma-separated `<column>:<direction>` list the parameter takes. */
function sortByProps(document:HalResourceShape):Partial<QueryProps> {
  const embedded = embeddedEntries(document, 'sortBy');
  const criteria = referenceIds(embedded.length > 0 ? embedded : linkedEntries(document, 'sortBy'))
    .map((id) => id.replace('-', ':'));

  return criteria.length === 0 ? {} : { t: criteria.join(',') };
}

/** `ts`: the timestamps the query was saved with. */
function timestampProps(document:HalResourceShape):Partial<QueryProps> {
  const entries = asArray(memberOf(document, 'timestamps'));

  if (entries === undefined) {
    return {};
  }

  const timestamps = entries.filter((entry):entry is string => typeof entry === 'string');

  return timestamps.length === 0 ? {} : { ts: timestamps.join(',') };
}

/** The filters of the query, each in the form the `filters` parameter carries. */
function filtersOf(document:HalResourceShape):QueryPropsFilter[] {
  const filters:QueryPropsFilter[] = [];

  (asArray(memberOf(document, 'filters')) ?? []).forEach((entry) => {
    const filter = filterOf(entry);

    if (filter !== undefined) {
      filters.push(filter);
    }
  });

  return filters;
}

/**
 * One filter of the document, or `undefined` when it cannot be represented.
 *
 * A filter whose name or operator cannot be read is dropped rather than sent unnamed: the API would refuse the
 * request, and a name chosen by guesswork would silently narrow the query to something else.
 *
 * Its values are read from whichever of the two arrays the API renders them in. A filter on records — an
 * assignee, a status, a project — publishes its values as resource links under `_links.values`; every other
 * filter, a text filter or a window included, carries them as the filter's own `values` array and publishes no
 * links at all, the two being alternatives of one representer rather than a pair. Reading only one of them
 * drops the values of every filter of the other kind, which is what turned a saved query's text filter into an
 * unfiltered request the API refused.
 */
function filterOf(entry:unknown):QueryPropsFilter|undefined {
  const record = asRecord(entry);

  if (record === undefined) {
    return undefined;
  }

  const links = asRecord(record._links);
  const name = segmentOf(asString(asRecord(links?.filter)?.href));
  const operator = segmentOf(asString(asRecord(links?.operator)?.href));

  if (name === undefined || operator === undefined) {
    return undefined;
  }

  const values = asArray(record.values) ?? asArray(links?.values) ?? [];

  return {
    n: name,
    o: operator,
    v: values.map(filterValueParam),
  };
}

/**
 * One filter value in the form the `filters` parameter carries.
 *
 * A boolean travels as `t`/`f`, an empty value as nothing, a resource as its id and a link as the last segment
 * of its href. A link that carries no href still names the value in its title, so that is what is sent.
 */
function filterValueParam(value:unknown):string {
  if (typeof value === 'boolean') {
    return value ? 't' : 'f';
  }

  if (typeof value === 'string') {
    return value;
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) && value !== 0 ? String(value) : '';
  }

  if (typeof value === 'object' && value !== null) {
    return referenceValueParam(asRecord(value));
  }

  return '';
}

/** The value a filter's link object carries: its id, else its href's last segment, else its title. */
function referenceValueParam(reference:Record<string, unknown>|undefined):string {
  if (reference === undefined) {
    return '';
  }

  const own = reference.id;

  if (typeof own === 'string' && own !== '') {
    return own;
  }

  if (typeof own === 'number') {
    return String(own);
  }

  const href = asString(reference.href);

  if (href !== undefined && href !== '') {
    return segmentOf(href) ?? '';
  }

  return asString(reference.title) ?? '';
}

/** A JSON value read as an object, or `undefined` for anything else — an array, a primitive, `null`. */
function asRecord(value:unknown):Record<string, unknown>|undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }

  return value as Record<string, unknown>;
}

/** A JSON value read as an array, or `undefined` for anything else. */
function asArray(value:unknown):unknown[]|undefined {
  return isUnknownArray(value) ? value : undefined;
}

function isUnknownArray(value:unknown):value is unknown[] {
  return Array.isArray(value);
}

/** A JSON value read as a string, or `undefined` for anything else. */
function asString(value:unknown):string|undefined {
  return typeof value === 'string' ? value : undefined;
}

/** A JSON value read as a boolean, or `undefined` for anything else. */
function asBoolean(value:unknown):boolean|undefined {
  return typeof value === 'boolean' ? value : undefined;
}

