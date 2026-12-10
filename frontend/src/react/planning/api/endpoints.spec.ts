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
 * endpoints the Angular views call are exactly the rows the module answers — the
 * saved query and the default query, the query paths
 * that carry a HAL action or file the created query (the save form, the iCal
 * action and the view of the page's module), the query filter instances and their
 * operators, the work package
 * collection, form, resource and schema, the working week and non-working days,
 * the capabilities the planner shades unassignable lanes from, the principal and
 * user autocompletes, the status list, the application configuration, the project
 * collection the "Include projects" control lists, the meetings, and the four Rails
 * page routes the work package menu and the conflict banner reach (the log time
 * dialog, the delete dialog, the move and copy pages, and the banner itself).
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

/** The query the iCal fixtures address. */
const ICAL_QUERY_ID = 5;

/**
 * The iCal sharing action exactly as the API publishes it: one fixed address for
 * the query, with the token name carried in the request body rather than in the
 * URL. `lib/api/v3/queries/query_representer.rb` renders this href with `post`
 * and no `templated` flag, and `lib/api/v3/queries/ical_url/query_ical_url_api.rb`
 * requires `token_name` in that body.
 */
const ICAL_HREF = `/api/v3/queries/${ICAL_QUERY_ID}/ical_url`;

/**
 * The same address as a template. The API publishes the untemplated form above
 * today; this one exists only so that the expansion branch stays covered.
 */
const ICAL_TEMPLATE = `${ICAL_HREF}{?token_name}`;

/** One produced path, what it addresses, and the exact string a request travels to. */
type PathCase = [label:string, actual:string, expected:string];

/**
 * One Rails-mounted address: what it is, how it is built, and the string a request
 * travels to. Built on demand, because both builders read the base path the page
 * supplies at the moment they are called.
 */
type RailsPathCase = [label:string, build:() => string, expected:string];

/**
 * Everything the module exports at runtime, and nothing else: the sixteen API
 * builders and the base they are rooted at, the request builder for a query's
 * published iCal action, the four Rails page-route builders, the filter and
 * query-string encoders, and the two functions that hand a HAL href back or expand it.
 */
const EXPORTED_NAMES:string[] = [
  'API_V3_BASE',
  'buildQueryString',
  'capabilitiesPath',
  'conflictFlashPath',
  'defaultQueryPath',
  'duplicatePath',
  'encodeFilters',
  'icalUrlRequest',
  'meetingsPath',
  'moveToProjectPath',
  'nonWorkingDaysPath',
  'principalsPath',
  'projectsPath',
  'queryFiltersPath',
  'queryFormPath',
  'queryOperatorsPath',
  'queryPath',
  'sameOriginHref',
  'statusesPath',
  'timeEntryDialogPath',
  'viewsPath',
  'weekDaysPath',
  'workPackageFormPath',
  'workPackagePath',
  'workPackagesBulkDeleteDialogPath',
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
 * and a builder cannot be checked by one of them and skipped by another. The iCal
 * action appears in both the shapes a request can travel through: the href the
 * API publishes and the same href with its template expanded.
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
    'the view that files a created calendar query under the module list',
    endpoints.viewsPath('work_packages_calendar'),
    '/api/v3/views/work_packages_calendar',
  ],
  [
    'one filter instance, named as the API names it',
    endpoints.queryFiltersPath('assigned_to_id'),
    '/api/v3/queries/filters/assigned_to_id',
  ],
  [
    'one operator, encoded as the one segment its href carries',
    endpoints.queryOperatorsPath('<>d'),
    '/api/v3/queries/operators/%3C%3Ed',
  ],
  [
    'the project collection the include-projects control lists',
    endpoints.projectsPath({
      filters: endpoints.encodeFilters([['active', '=', ['t']]]),
      pageSize: 300,
    }),
    '/api/v3/projects?filters=%5B%7B%22active%22%3A%7B%22operator%22%3A%22%3D%22%2C%22values%22%3A%5B%22t%22%5D%7D%7D%5D&pageSize=300',
  ],
  [
    'the iCal sharing action as the API publishes it',
    endpoints.icalUrlRequest(ICAL_HREF, { token_name: TOKEN_NAME }).path,
    ICAL_HREF,
  ],
  [
    'the iCal sharing action with its template expanded',
    endpoints.icalUrlRequest(ICAL_TEMPLATE, { token_name: TOKEN_NAME }).path,
    `${ICAL_HREF}?token_name=${TOKEN_NAME}`,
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
    'the capabilities collection',
    endpoints.capabilitiesPath(),
    '/api/v3/capabilities',
  ],
  [
    'the principal autocomplete',
    endpoints.principalsPath(),
    '/api/v3/principals',
  ],
  [
    'the status list a card reads its closed state from',
    endpoints.statusesPath(),
    '/api/v3/statuses',
  ],
];

/**
 * The Rails page routes the tree reaches, with the exact string each request travels to.
 *
 * They are not API v3 addresses, so they are kept apart from the cases above, which the base-path
 * assertion at the end of this spec holds to `/api/v3`. Each builder carries the page's base path,
 * which this block pins to the root deployment; the conflict banner is covered by the block below,
 * which also names the scheme it is asked for.
 */
const PAGE_PATH_CASES:PathCase[] = [
  [
    'the log time dialog of one work package',
    endpoints.timeEntryDialogPath('42'),
    '/work_packages/42/time_entries/dialog',
  ],
  [
    'the log time dialog of a work package named by number',
    endpoints.timeEntryDialogPath(42),
    '/work_packages/42/time_entries/dialog',
  ],
  [
    'the page a work package is moved to another project from',
    endpoints.moveToProjectPath('42'),
    '/work_packages/42/move/new',
  ],
  [
    'the page a copy of a work package is made on',
    endpoints.duplicatePath('42'),
    '/work_packages/42/copy',
  ],
];

/**
 * The three addresses these views reach that are Rails pages rather than API v3
 * resources, built on demand because every one of the builders carries the page's
 * base path as it stands when a request is made.
 */
const RAILS_PATH_CASES:RailsPathCase[] = [
  [
    'the log time dialog of a work package',
    () => endpoints.timeEntryDialogPath('42'),
    '/work_packages/42/time_entries/dialog',
  ],
  [
    'the delete dialog of a work package',
    () => endpoints.workPackagesBulkDeleteDialogPath(['42'], '/projects/demo/team_planners/new'),
    '/work_packages/bulk/delete_dialog?ids[]=42&back_url=%2Fprojects%2Fdemo%2Fteam_planners%2Fnew',
  ],
  [
    'the conflict banner in the scheme it defaults to',
    () => endpoints.conflictFlashPath(),
    '/work_packages/show_conflict_flash_message?scheme=danger',
  ],
];

/**
 * The delete dialog's own parameters, which differ only in the ids and the back URL
 * they are asked with.
 */
const BULK_DELETE_DIALOG_CASES:[label:string, ids:string[], backUrl:string|undefined, expected:string][] = [
  [
    'one id and the page the dialog returns to',
    ['42'],
    '/projects/demo/team_planners/new',
    '/work_packages/bulk/delete_dialog?ids[]=42&back_url=%2Fprojects%2Fdemo%2Fteam_planners%2Fnew',
  ],
  [
    'no back URL, which the route reads as one not named',
    ['42'],
    undefined,
    '/work_packages/bulk/delete_dialog?ids[]=42',
  ],
  [
    'one parameter per id, with each id encoded',
    ['42', 'a/b'],
    'back',
    '/work_packages/bulk/delete_dialog?ids[]=42&ids[]=a%2Fb&back_url=back',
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

  describe('the three Rails-mounted addresses', () => {
    let appBasePathBefore:string;

    beforeEach(() => {
      appBasePathBefore = window.appBasePath;
      window.appBasePath = '';
    });

    afterEach(() => {
      window.appBasePath = appBasePathBefore;
    });

    for (const [label, build, expected] of RAILS_PATH_CASES) {
      it(`builds ${label}`, () => {
        expect(build()).toBe(expected);
      });
    }

    it.each(['danger', 'notice', 'warning'])('names the scheme it is asked for: %s', (scheme:string) => {
      expect(endpoints.conflictFlashPath(scheme)).toBe(`/work_packages/show_conflict_flash_message?scheme=${scheme}`);
    });

    it('encodes the work package id as one path segment', () => {
      expect(endpoints.timeEntryDialogPath('a/b')).toBe('/work_packages/a%2Fb/time_entries/dialog');
    });

    it.each(BULK_DELETE_DIALOG_CASES)('builds the delete dialog address with %s', (_label, ids, backUrl, expected) => {
      expect(endpoints.workPackagesBulkDeleteDialogPath(ids, backUrl)).toBe(expected);
    });

    it('carries the base path of the deployment the page is served from', () => {
      window.appBasePath = '/openproject';

      // The call sites used to prepend the base path themselves; the builders do it now, so the
      // addresses are unchanged for a deployment mounted under a relative root.
      expect({
        dialog: endpoints.timeEntryDialogPath('42'),
        deleteDialog: endpoints.workPackagesBulkDeleteDialogPath(['42'], undefined),
        banner: endpoints.conflictFlashPath(),
      }).toEqual({
        dialog: '/openproject/work_packages/42/time_entries/dialog',
        deleteDialog: '/openproject/work_packages/bulk/delete_dialog?ids[]=42',
        banner: '/openproject/work_packages/show_conflict_flash_message?scheme=danger',
      });
    });

    it('addresses the application routes rather than API v3', () => {
      for (const [label, build] of RAILS_PATH_CASES) {
        expect({ label, apiV3: build().startsWith(endpoints.API_V3_BASE) }).toEqual({ label, apiV3: false });
      }
    });
  });

  describe('the address of each page route', () => {
    for (const [label, actual, expected] of PAGE_PATH_CASES) {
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

  describe('capabilitiesPath', () => {
    it('asks for one action, of the given principals, in the given workspaces, in one page', () => {
      const path = endpoints.capabilitiesPath({
        filters: endpoints.encodeFilters([
          ['action', '=', ['work_packages/assigned']],
          ['principal', '=', ['7', '8']],
          ['context', '=', ['w1', 'w2']],
        ]),
        pageSize: -1,
      });

      expect(parse(path).searchParams.get('pageSize')).toBe('-1');
      expect(filtersOf(path)).toEqual([
        { action: { operator: '=', values: ['work_packages/assigned'] } },
        { principal: { operator: '=', values: ['7', '8'] } },
        { context: { operator: '=', values: ['w1', 'w2'] } },
      ]);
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

    it('refuses a data: href', () => {
      expect(() => endpoints.sameOriginHref('data:text/html,<script>alert(1)</script>', 'self')).toThrow(HalLinkError);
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

  describe('icalUrlRequest', () => {
    it('posts the token name to the href the API publishes, leaving the address as it arrived', () => {
      const request = endpoints.icalUrlRequest(ICAL_HREF, { token_name: TOKEN_NAME });
      const url = parse(request.path);

      expect(request.path).toBe(ICAL_HREF);
      expect(request.method).toBe('post');
      expect(request.body).toEqual({ token_name: TOKEN_NAME });

      // The token travels in the body: the published address carries no parameter at all.
      expect(url.pathname).toBe(ICAL_HREF);
      expect(url.searchParams.has('token_name')).toBe(false);
      expect(url.search).toBe('');
    });

    it('posts the token name to the href a HAL link object carries', () => {
      const link:HalLink = { href: ICAL_HREF, method: 'post' };
      const request = endpoints.icalUrlRequest(link, { token_name: TOKEN_NAME });
      const url = parse(request.path);

      expect(request.path).toBe(ICAL_HREF);
      expect(request.method).toBe('post');
      expect(request.body).toEqual({ token_name: TOKEN_NAME });
      expect(url.searchParams.has('token_name')).toBe(false);
    });

    it('expands a genuinely templated href into the path, carrying the same token in the body', () => {
      const request = endpoints.icalUrlRequest(ICAL_TEMPLATE, { token_name: TOKEN_NAME });
      const url = parse(request.path);

      expect(request.path).toBe(`${ICAL_HREF}?token_name=${TOKEN_NAME}`);
      expect(url.pathname).toBe(ICAL_HREF);
      expect(url.searchParams.get('token_name')).toBe(TOKEN_NAME);
      expect(request.method).toBe('post');
      expect(request.body).toEqual({ token_name: TOKEN_NAME });
    });

    it('expands a HAL link that declares itself templated', () => {
      const link:HalLink = { href: ICAL_TEMPLATE, templated: true, method: 'post' };
      const request = endpoints.icalUrlRequest(link, { token_name: TOKEN_NAME });

      expect(request.path).toBe(`${ICAL_HREF}?token_name=${TOKEN_NAME}`);
      expect(request.method).toBe('post');
      expect(request.body).toEqual({ token_name: TOKEN_NAME });
    });

    it('leaves the href alone when the link is flagged as templated but names no variable', () => {
      const link:HalLink = { href: ICAL_HREF, templated: true, method: 'post' };
      const request = endpoints.icalUrlRequest(link, { token_name: TOKEN_NAME });

      // The flag marks the href as expandable; it must not invent a placeholder in it.
      expect(request.path).toBe(ICAL_HREF);
      expect(request.body).toEqual({ token_name: TOKEN_NAME });
    });

    it('returns a body of its own, leaving the params the caller handed in untouched', () => {
      const params = { token_name: TOKEN_NAME };
      const request = endpoints.icalUrlRequest(ICAL_HREF, params);

      expect(request.body).not.toBe(params);

      request.body.token_name = 'another-token-name';

      expect(params.token_name).toBe(TOKEN_NAME);
    });

    it('refuses a template the API left malformed', () => {
      const error = errorFrom(() => endpoints.icalUrlRequest(`${ICAL_HREF}{?token_name`, { token_name: TOKEN_NAME }));

      expect(error).toBeInstanceOf(HalLinkError);
      expect(error.message).toContain('icalUrl');
      expect(error.message).not.toContain(TOKEN_NAME);
    });

    it('refuses a template that names a variable the caller did not supply', () => {
      const error = errorFrom(() => endpoints.icalUrlRequest(`${ICAL_HREF}{?ical_token}`, { token_name: TOKEN_NAME }));

      expect(error).toBeInstanceOf(HalLinkError);
      expect(error.message).toContain('icalUrl');
      expect(error.message).toContain('ical_token');
      expect(error.message).not.toContain(TOKEN_NAME);
    });

    it('refuses an href the API left blank', () => {
      const refused = ['', '   '].map((href) => {
        const error = errorFrom(() => endpoints.icalUrlRequest(href, { token_name: TOKEN_NAME }));

        return {
          href,
          isHalLinkError: error instanceof HalLinkError,
          namesRelation: error.message.includes('icalUrl'),
          leaksToken: error.message.includes(TOKEN_NAME),
        };
      });

      expect(refused).toEqual([
        { href: '', isHalLinkError: true, namesRelation: true, leaksToken: false },
        { href: '   ', isHalLinkError: true, namesRelation: true, leaksToken: false },
      ]);
    });

    it('refuses a link the API left without an href', () => {
      const error = errorFrom(() => endpoints.icalUrlRequest({ href: null, templated: true }, { token_name: TOKEN_NAME }));

      expect(error).toBeInstanceOf(HalLinkError);
      expect(error.message).toContain('icalUrl');
      expect(error.message).not.toContain(TOKEN_NAME);
    });

    it('refuses an absent link', () => {
      const refused = [undefined, null].map((link) => {
        const error = errorFrom(() => endpoints.icalUrlRequest(link, { token_name: TOKEN_NAME }));

        return {
          link,
          isHalLinkError: error instanceof HalLinkError,
          namesRelation: error.message.includes('icalUrl'),
          leaksToken: error.message.includes(TOKEN_NAME),
        };
      });

      expect(refused).toEqual([
        { link: undefined, isHalLinkError: true, namesRelation: true, leaksToken: false },
        { link: null, isHalLinkError: true, namesRelation: true, leaksToken: false },
      ]);
    });

    it('refuses an href on another origin, templated or not', () => {
      const hrefs = [
        'https://example.com/api/v3/queries/5/ical_url',
        'https://example.com/ical{?token_name}',
      ];

      const refused = hrefs.map((href) => {
        const error = errorFrom(() => endpoints.icalUrlRequest(href, { token_name: TOKEN_NAME }));

        return {
          href,
          isHalLinkError: error instanceof HalLinkError,
          namesRelation: error.message.includes('icalUrl'),
          leaksToken: error.message.includes(TOKEN_NAME),
        };
      });

      expect(refused).toEqual([
        {
          href: 'https://example.com/api/v3/queries/5/ical_url',
          isHalLinkError: true,
          namesRelation: true,
          leaksToken: false,
        },
        {
          href: 'https://example.com/ical{?token_name}',
          isHalLinkError: true,
          namesRelation: true,
          leaksToken: false,
        },
      ]);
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
        ...RAILS_PATH_CASES.map(([, build]) => build()),
        ...PAGE_PATH_CASES.map(([, actual]) => actual),
      ];

      for (const path of produced) {
        expect({ path, origin: parse(path).origin }).toEqual({ path, origin: PAGE_ORIGIN });
      }
    });
  });
});
