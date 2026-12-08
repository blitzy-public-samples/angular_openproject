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

import * as endpoints from './endpoints';
import type { FilterTuple } from './endpoints';
import { HalLinkError } from './errors';
import type { HalLink } from './hal';

/*
 * The endpoint module is the only producer of URLs in the React planning tree,
 * so this spec is the executable record of the closed set it covers: an exported
 * builder cannot be added, renamed or re-encoded without a failure here. The
 * fourteen endpoints the Angular views call are exactly the fourteen rows the
 * module answers — the saved query and the default query, the two query paths
 * that carry a HAL action (the save form and the iCal action), the work package
 * collection, form, resource and schema, the working week and non-working days,
 * the principal and user autocompletes, the status list and the meetings.
 *
 * Nothing here issues a request: every case is a pure string function or a call
 * that is expected to be refused.
 */

/** The origin the page runs on. No produced path may leave it. */
const PAGE_ORIGIN = window.location.origin;

/** The project the project-scoped fixtures are built for. */
const PROJECT_IDENTIFIER = 'demo-project';

/** The props a query carries in the URL, before encoding. */
const QUERY_PROPS = '{"f":[]}';

/** A placeholder token name: no real sharing token reaches a fixture. */
const TOKEN_NAME = 'demo-token-name';

/** The action link the API publishes for a query's iCal sharing. */
const ICAL_TEMPLATE = '/projects/demo/queries/1/ical{?token_name}';

/** The same link as an API that publishes it without a placeholder. */
const ICAL_PLAIN = '/projects/demo/queries/1/ical';

/** One produced path, what it addresses, and the exact string a request travels to. */
type PathCase = [label:string, actual:string, expected:string];

/**
 * Everything the module exports at runtime, and nothing else: the thirteen API
 * builders and the base they are rooted at, the filter and query-string
 * encoders, and the two functions that hand a HAL href back or expand it.
 */
const EXPORTED_NAMES:string[] = [
  'API_V3_BASE',
  'buildQueryString',
  'defaultQueryPath',
  'encodeFilters',
  'icalUrlPath',
  'meetingsPath',
  'nonWorkingDaysPath',
  'principalsPath',
  'queryFormPath',
  'queryPath',
  'sameOriginHref',
  'statusesPath',
  'usersPath',
  'weekDaysPath',
  'workPackageFormPath',
  'workPackagePath',
  'workPackagesPath',
  'workPackageSchemaPath',
];

function parse(path:string):URL {
  return new URL(path, PAGE_ORIGIN);
}

/** The `filters` parameter of a path, parsed back into the array the API reads. */
function filtersOf(path:string):unknown[] {
  const filters = parse(path).searchParams.get('filters');

  if (filters === null) {
    throw new Error(`${path} carries no filters parameter`);
  }

  return JSON.parse(filters) as unknown[];
}

/** The error a call threw, so that its class and its message can be asserted. */
function errorFrom(call:() => unknown):Error {
  try {
    call();
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }

  throw new Error('expected the call to be refused');
}

/**
 * Every API address these views travel to, built once so that the exact-string
 * cases, the base-path assertion and the origin assertion all read the same list
 * and a builder cannot be checked by one of them and skipped by another.
 */
const API_PATH_CASES:PathCase[] = [
  [
    'one saved query with the page size the calendar asks for',
    endpoints.queryPath('5', { pageSize: 0 }),
    '/api/v3/queries/5?pageSize=0',
  ],
  [
    'one saved query without parameters',
    endpoints.queryPath('5'),
    '/api/v3/queries/5',
  ],
  [
    'the default query',
    endpoints.defaultQueryPath(),
    '/api/v3/queries/default',
  ],
  [
    'the default query of a project, with its props encoded',
    endpoints.defaultQueryPath({ query_props: QUERY_PROPS }, PROJECT_IDENTIFIER),
    '/api/v3/projects/demo-project/queries/default?query_props=%7B%22f%22%3A%5B%5D%7D',
  ],
  [
    'the query form the save actions are built from',
    endpoints.queryFormPath(),
    '/api/v3/queries/form',
  ],
  [
    'the work package collection',
    endpoints.workPackagesPath(),
    '/api/v3/work_packages',
  ],
  [
    'the work package collection of a project',
    endpoints.workPackagesPath({ pageSize: -1 }, 12),
    '/api/v3/projects/12/work_packages?pageSize=-1',
  ],
  [
    'the work package form read before a date change',
    endpoints.workPackageFormPath(42),
    '/api/v3/work_packages/42/form',
  ],
  [
    'the work package a date change patches',
    endpoints.workPackagePath(42),
    '/api/v3/work_packages/42',
  ],
  [
    'the schema of one type in one project',
    endpoints.workPackageSchemaPath('9-1'),
    '/api/v3/work_packages/schemas/9-1',
  ],
  [
    'the working week',
    endpoints.weekDaysPath(),
    '/api/v3/days/week',
  ],
  [
    'the principal autocomplete',
    endpoints.principalsPath(),
    '/api/v3/principals',
  ],
  [
    'the user autocomplete',
    endpoints.usersPath(),
    '/api/v3/users',
  ],
  [
    'the status list',
    endpoints.statusesPath(),
    '/api/v3/statuses',
  ],
];

describe('the planning api endpoints', () => {
  describe('the address of each builder', () => {
    for (const [label, actual, expected] of API_PATH_CASES) {
      it(`builds ${label}`, () => {
        expect(actual).toBe(expected);
      });
    }
  });

  describe('encodeFilters', () => {
    const encoded = '[{"date":{"operator":"!*","values":[]}},{"project":{"operator":"=","values":["1"]}},{"onlyMine":{"operator":"=","values":["t"]}},{"notMine":{"operator":"=","values":["f"]}}]';

    it('writes one single-key object per filter, in the order the caller listed them', () => {
      expect(endpoints.encodeFilters([
        ['date', '!*', []],
        ['project', '=', ['1']],
        ['onlyMine', '=', true],
        ['notMine', '=', false],
      ])).toBe(encoded);
    });

    it('leaves the filter list the caller holds untouched', () => {
      const filters:FilterTuple[] = [['date', '!*', []], ['onlyMine', '=', true]];

      endpoints.encodeFilters(filters);

      expect(filters).toHaveLength(2);
      expect(filters[0]).toEqual(['date', '!*', []]);
      expect(filters[1]).toEqual(['onlyMine', '=', true]);
    });
  });

  describe('buildQueryString', () => {
    it('is empty when there is nothing to send', () => {
      expect(endpoints.buildQueryString()).toBe('');
      expect(endpoints.buildQueryString({})).toBe('');
    });

    it('sends zero, false and the empty string, and omits only null and undefined', () => {
      expect(endpoints.buildQueryString({
        pageSize: 0,
        offset: 0,
        active: false,
        empty: '',
        skip: null,
        also: undefined,
      })).toBe('?pageSize=0&offset=0&active=false&empty=');
    });

    it('repeats a key once per array entry, in order', () => {
      expect(endpoints.buildQueryString({ select: ['id', 'subject'] })).toBe('?select=id&select=subject');
    });

    it('encodes a space as %20 and not as +', () => {
      expect(endpoints.buildQueryString({ q: 'two words' })).toBe('?q=two%20words');
    });

    it('encodes a bracketed key', () => {
      expect(endpoints.buildQueryString({ 'columns[]': ['id'] })).toBe('?columns%5B%5D=id');
    });
  });

  describe('nonWorkingDaysPath', () => {
    it('asks for the days of the range as one date filter', () => {
      const path = endpoints.nonWorkingDaysPath({ from: '2026-01-01', to: '2026-12-31' });

      expect(parse(path).pathname).toBe('/api/v3/days/non_working');
      expect(filtersOf(path)).toEqual([
        { date: { operator: '<>d', values: ['2026-01-01', '2026-12-31'] } },
      ]);
    });
  });

  describe('meetingsPath', () => {
    const interval:[string, string] = ['2026-01-01', '2026-02-01'];

    it('asks for the meetings of the interval inside one project', () => {
      const path = endpoints.meetingsPath({ datesInterval: interval, projectId: 7 });
      const url = parse(path);

      expect(url.pathname).toBe('/api/v3/meetings');
      expect(url.searchParams.get('pageSize')).toBe('-1');
      expect(filtersOf(path)).toEqual([
        { datesInterval: { operator: '<>d', values: ['2026-01-01', '2026-02-01'] } },
        { project: { operator: '=', values: [7] } },
      ]);
    });

    it('asks for the meetings of every project the user may see when no project is named', () => {
      expect(filtersOf(endpoints.meetingsPath({ datesInterval: interval }))).toEqual([
        { datesInterval: { operator: '<>d', values: ['2026-01-01', '2026-02-01'] } },
      ]);
    });

    it('lets an explicit page size win over the default', () => {
      const path = endpoints.meetingsPath({ datesInterval: interval, pageSize: 20 });

      expect(parse(path).searchParams.get('pageSize')).toBe('20');
    });
  });

  describe('workPackagesPath', () => {
    it('carries the typeahead filter the add-existing pane searches with', () => {
      const path = endpoints.workPackagesPath({
        filters: endpoints.encodeFilters([['typeahead', '**', ['bug']]]),
        pageSize: -1,
      }, 12);

      expect(parse(path).pathname).toBe('/api/v3/projects/12/work_packages');
      expect(filtersOf(path)).toEqual([{ typeahead: { operator: '**', values: ['bug'] } }]);
    });
  });

  describe('sameOriginHref', () => {
    it('hands a relative href back exactly as the API published it', () => {
      const href = '/api/v3/queries/5/form';

      expect(endpoints.sameOriginHref(href, 'queries:form')).toBe(href);
    });

    it('hands an absolute href on this origin back unchanged', () => {
      const href = `${PAGE_ORIGIN}/api/v3/queries/5/form`;

      expect(endpoints.sameOriginHref(href, 'queries:form')).toBe(href);
    });

    it('refuses an href that leaves this origin, and names the relation', () => {
      const error = errorFrom(() => endpoints.sameOriginHref('https://example.com/api/v3/x', 'workPackage'));

      expect(error).toBeInstanceOf(HalLinkError);
      expect(error.message).toContain('workPackage');
    });

    it('refuses a javascript: href', () => {
      expect(() => endpoints.sameOriginHref('javascript:alert(1)', 'self')).toThrow(HalLinkError);
    });

    it('refuses an href the API left empty', () => {
      const error = errorFrom(() => endpoints.sameOriginHref('', 'queries:form'));

      expect(error).toBeInstanceOf(HalLinkError);
      expect(error.message).toContain('queries:form');
    });

    it('refuses a link the API left without an href', () => {
      expect(() => endpoints.sameOriginHref(null, 'icalUrl')).toThrow(HalLinkError);
      expect(() => endpoints.sameOriginHref(undefined, 'icalUrl')).toThrow(HalLinkError);
    });
  });

  describe('icalUrlPath', () => {
    it('expands the templated action link with the token name', () => {
      const url = parse(endpoints.icalUrlPath(ICAL_TEMPLATE, { token_name: TOKEN_NAME }));

      expect(url.origin).toBe(PAGE_ORIGIN);
      expect(url.pathname).toBe('/projects/demo/queries/1/ical');
      expect(url.searchParams.get('token_name')).toBe(TOKEN_NAME);
    });

    it('expands a HAL link object the same way', () => {
      const link:HalLink = { href: ICAL_TEMPLATE, templated: true, method: 'post' };

      expect(endpoints.icalUrlPath(link, { token_name: TOKEN_NAME }))
        .toBe(`${ICAL_PLAIN}?token_name=${TOKEN_NAME}`);
    });

    it('hands a non-templated href back unchanged', () => {
      expect(endpoints.icalUrlPath(ICAL_PLAIN, { token_name: TOKEN_NAME })).toBe(ICAL_PLAIN);
      expect(endpoints.icalUrlPath({ href: ICAL_PLAIN }, { token_name: TOKEN_NAME })).toBe(ICAL_PLAIN);
    });

    it('refuses a link the API left without an href', () => {
      const error = errorFrom(() => endpoints.icalUrlPath({ href: null, templated: true }, { token_name: TOKEN_NAME }));

      expect(error).toBeInstanceOf(HalLinkError);
      expect(error.message).toContain('icalUrl');
    });

    it('refuses a template on another origin', () => {
      expect(() => endpoints.icalUrlPath('https://example.com/ical{?token_name}', { token_name: TOKEN_NAME }))
        .toThrow(HalLinkError);
    });

    it('refuses an absent link', () => {
      expect(() => endpoints.icalUrlPath(undefined, { token_name: TOKEN_NAME })).toThrow(HalLinkError);
    });
  });

  describe('the closed endpoint list', () => {
    it('exports exactly the URL producers these views may call', () => {
      expect(Object.keys(endpoints).sort()).toEqual([...EXPORTED_NAMES].sort());
    });

    it('roots every builder at the v3 base path', () => {
      expect(endpoints.API_V3_BASE).toBe('/api/v3');

      // Compared through a labelled object so that a failure names the builder.
      for (const [label, actual] of API_PATH_CASES) {
        expect({ label, rooted: actual.startsWith(endpoints.API_V3_BASE) }).toEqual({ label, rooted: true });
      }
    });

    it('keeps every produced path on the page origin', () => {
      const produced = [
        ...API_PATH_CASES.map(([, actual]) => actual),
        endpoints.icalUrlPath(ICAL_TEMPLATE, { token_name: TOKEN_NAME }),
        endpoints.icalUrlPath(ICAL_PLAIN, { token_name: TOKEN_NAME }),
      ];

      for (const path of produced) {
        expect({ path, origin: parse(path).origin }).toEqual({ path, origin: PAGE_ORIGIN });
      }
    });
  });
});
