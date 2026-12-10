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

import { planningQueryKeyRoot, queryKeys } from './keys';

/**
 * A segment a planning query key may carry. Anything else would hash
 * differently between mounts or fail TanStack Query's structural hash, so the
 * specs treat it as a contract rather than as an implementation detail.
 */
type KeySegment = string | number | null;

/**
 * One planning query key, seen as the list of segments TanStack Query matches
 * on element-wise.
 */
type QueryKey = readonly KeySegment[];

interface NamedKey {
  name:string;
  key:QueryKey;
}

/**
 * A key built twice from equal arguments, so stability and array identity can
 * both be checked for the same family.
 */
interface RepeatedKey {
  name:string;
  build:() => QueryKey;
}

/**
 * One id reached in the numeric and in the textual form, which must be one
 * cache entry.
 */
interface IdForms {
  name:string;
  numeric:QueryKey;
  textual:QueryKey;
}

/**
 * One representant per resource family, each with every parameter supplied so
 * that properties holding here also hold for the normalised shapes an absent
 * parameter produces.
 */
const resourceKeys:NamedKey[] = [
  { name: 'query', key: queryKeys.query('7') },
  { name: 'defaultQuery', key: queryKeys.defaultQuery({ queryId: '7', queryProps: 'query_props=abc' }) },
  { name: 'queryForm', key: queryKeys.queryForm() },
  { name: 'workPackage', key: queryKeys.workPackage('7') },
  { name: 'workPackageForm', key: queryKeys.workPackageForm('7') },
  { name: 'workPackageSchema', key: queryKeys.workPackageSchema('7') },
  {
    name: 'workPackages',
    key: queryKeys.workPackages({
      projectId: '7',
      queryId: '8',
      search: 'roadmap',
      pageSize: 20,
    }),
  },
  { name: 'weekDays', key: queryKeys.weekDays() },
  { name: 'nonWorkingDays', key: queryKeys.nonWorkingDays() },
  { name: 'principals', key: queryKeys.principals('ann') },
  { name: 'users', key: queryKeys.users('ann') },
  { name: 'statuses', key: queryKeys.statuses() },
  { name: 'capabilities', key: queryKeys.capabilities('w1|7,8') },
  { name: 'meetings', key: queryKeys.meetings({ from: '2026-01-01', to: '2026-01-08' }) },
];

/**
 * The resource keys plus the tree root, which is the only key that is a
 * legitimate prefix of the others.
 */
const representativeKeys:NamedKey[] = [
  { name: 'all', key: queryKeys.all() },
  ...resourceKeys,
];

const repeatedKeys:RepeatedKey[] = [
  { name: 'all', build: () => queryKeys.all() },
  { name: 'query', build: () => queryKeys.query('7') },
  { name: 'defaultQuery', build: () => queryKeys.defaultQuery({ queryId: '7', queryProps: 'abc' }) },
  { name: 'queryForm', build: () => queryKeys.queryForm() },
  { name: 'workPackage', build: () => queryKeys.workPackage('7') },
  { name: 'workPackageForm', build: () => queryKeys.workPackageForm('7') },
  { name: 'workPackageSchema', build: () => queryKeys.workPackageSchema('7') },
  { name: 'workPackages', build: () => queryKeys.workPackages({ projectId: '7', search: 'roadmap' }) },
  { name: 'weekDays', build: () => queryKeys.weekDays() },
  { name: 'nonWorkingDays', build: () => queryKeys.nonWorkingDays() },
  { name: 'principals', build: () => queryKeys.principals('ann') },
  { name: 'users', build: () => queryKeys.users('ann') },
  { name: 'statuses', build: () => queryKeys.statuses() },
  { name: 'capabilities', build: () => queryKeys.capabilities('w1|7,8') },
  { name: 'meetings', build: () => queryKeys.meetings({ from: '2026-01-01', to: '2026-01-08' }) },
];

const idFormKeys:IdForms[] = [
  { name: 'query', numeric: queryKeys.query(42), textual: queryKeys.query('42') },
  { name: 'workPackage', numeric: queryKeys.workPackage(42), textual: queryKeys.workPackage('42') },
  { name: 'workPackageForm', numeric: queryKeys.workPackageForm(42), textual: queryKeys.workPackageForm('42') },
  { name: 'workPackageSchema', numeric: queryKeys.workPackageSchema(42), textual: queryKeys.workPackageSchema('42') },
];

/**
 * Whether `shorter` is a leading-slice match of `longer`, which is exactly the
 * relation TanStack Query uses for a partial-match invalidation.
 */
function isPrefixOf(shorter:QueryKey, longer:QueryKey):boolean {
  if (shorter.length > longer.length) {
    return false;
  }

  return shorter.every((segment, index) => longer[index] === segment);
}

describe('queryKeys', () => {
  describe('root segment and stability', () => {
    it('roots every key at the planning root segment', () => {
      const unrooted = representativeKeys
        .filter(({ key }) => key[0] !== planningQueryKeyRoot)
        .map(({ name }) => name);

      expect(unrooted).toEqual([]);
      expect(queryKeys.all()).toEqual([planningQueryKeyRoot]);
    });

    it('builds deeply equal keys from equal arguments', () => {
      const firstBuild = repeatedKeys.map(({ build }) => build());
      const secondBuild = repeatedKeys.map(({ build }) => build());

      expect(secondBuild).toEqual(firstBuild);
    });

    it('returns a fresh array on every call so no caller shares cached state', () => {
      const sharedInstances = repeatedKeys
        .filter(({ build }) => build() === build())
        .map(({ name }) => name);

      expect(sharedInstances).toEqual([]);
    });
  });

  describe('id normalisation', () => {
    it('keys a numeric id exactly as its string form', () => {
      const numeric = idFormKeys.map(({ numeric: key }) => key);
      const textual = idFormKeys.map(({ textual: key }) => key);

      expect(numeric).toEqual(textual);
    });

    it('builds a new key array rather than reusing the id it was given', () => {
      const reusedArguments = idFormKeys
        .filter(({ numeric, textual }) => numeric === textual)
        .map(({ name }) => name);

      expect(reusedArguments).toEqual([]);
    });
  });

  describe('uniqueness per resource', () => {
    it('separates two ids of the same family', () => {
      expect(queryKeys.query('1')).not.toEqual(queryKeys.query('2'));
      expect(queryKeys.workPackage('1')).not.toEqual(queryKeys.workPackage('2'));
      expect(queryKeys.workPackageForm('1')).not.toEqual(queryKeys.workPackageForm('2'));
      expect(queryKeys.workPackageSchema('1')).not.toEqual(queryKeys.workPackageSchema('2'));
      expect(queryKeys.principals('1')).not.toEqual(queryKeys.principals('2'));
    });

    it('separates the three work package families for one id', () => {
      const entity = queryKeys.workPackage('1');
      const form = queryKeys.workPackageForm('1');
      const schema = queryKeys.workPackageSchema('1');

      expect(entity).not.toEqual(form);
      expect(entity).not.toEqual(schema);
      expect(form).not.toEqual(schema);
    });

    it('separates a query entity from a work package entity carrying the same id', () => {
      expect(queryKeys.query('1')).not.toEqual(queryKeys.workPackage('1'));
    });

    it('separates the keyless resources from each other', () => {
      const keyless = [
        queryKeys.all(),
        queryKeys.queryForm(),
        queryKeys.weekDays(),
        queryKeys.nonWorkingDays(),
        queryKeys.statuses(),
      ];
      const serialised = keyless.map((key) => JSON.stringify(key));

      expect(new Set(serialised).size).toBe(keyless.length);
    });

    it('gives every family its own kind token', () => {
      const missingToken = resourceKeys
        .filter(({ key }) => {
          const token:unknown = key[1];

          return token === undefined || token === null;
        })
        .map(({ name }) => name);
      const kindTokens = resourceKeys.map(({ key }) => key[1]);

      expect(missingToken).toEqual([]);
      expect(new Set(kindTokens).size).toBe(resourceKeys.length);
    });
  });

  describe('prefix disjointness', () => {
    it('never lets one resource key be a prefix of another', () => {
      const violations:string[] = [];

      resourceKeys.forEach((outer) => {
        resourceKeys.forEach((inner) => {
          if (outer.name === inner.name) {
            return;
          }

          if (isPrefixOf(outer.key, inner.key)) {
            violations.push(`${outer.name} is a prefix of ${inner.name}`);
          }
        });
      });

      expect(violations).toEqual([]);
    });

    it('keeps the deliberately similar family names apart', () => {
      const pairs:[string, QueryKey, QueryKey][] = [
        ['work-package vs work-packages', queryKeys.workPackage('1'), queryKeys.workPackages({ queryId: '1' })],
        ['query vs query-default', queryKeys.query('1'), queryKeys.defaultQuery({ queryId: '1' })],
        ['query vs query-form', queryKeys.query('1'), queryKeys.queryForm()],
        ['query-default vs query-form', queryKeys.defaultQuery({ queryId: '1' }), queryKeys.queryForm()],
        ['week-days vs non-working-days', queryKeys.weekDays(), queryKeys.nonWorkingDays()],
      ];

      const violations = pairs
        .filter(([, left, right]) => isPrefixOf(left, right) || isPrefixOf(right, left))
        .map(([label]) => label);

      expect(violations).toEqual([]);
    });

    it('keeps the root key a prefix of every resource key', () => {
      const notRooted = resourceKeys
        .filter(({ key }) => !isPrefixOf(queryKeys.all(), key))
        .map(({ name }) => name);

      expect(notRooted).toEqual([]);
    });
  });

  describe('parameter sensitivity', () => {
    it('keys principals by their search term', () => {
      expect(queryKeys.principals('ann')).not.toEqual(queryKeys.principals('bob'));
      expect(queryKeys.principals('ann')).not.toEqual(queryKeys.principals('ann '));
      expect(queryKeys.principals('')).not.toEqual(queryKeys.principals('a'));
    });

    it('keys users by their search term', () => {
      expect(queryKeys.users('ann')).not.toEqual(queryKeys.users('bob'));
      expect(queryKeys.users('')).not.toEqual(queryKeys.users('a'));
      expect(queryKeys.users('ann')).not.toEqual(queryKeys.principals('ann'));
    });

    it('keys the default query by both URL parameters', () => {
      expect(queryKeys.defaultQuery({ queryId: '1' })).not.toEqual(queryKeys.defaultQuery({ queryId: '2' }));
      expect(queryKeys.defaultQuery({ queryProps: 'x' })).not.toEqual(queryKeys.defaultQuery({ queryProps: 'y' }));
      expect(queryKeys.defaultQuery({ queryId: '1' })).not.toEqual(queryKeys.defaultQuery({ queryProps: '1' }));
    });

    it('normalises absent default query parameters to the same identity', () => {
      expect(queryKeys.defaultQuery({})).toEqual(queryKeys.defaultQuery());
      expect(queryKeys.defaultQuery({ queryId: null, queryProps: null })).toEqual(queryKeys.defaultQuery());
      expect(queryKeys.defaultQuery({ queryId: undefined, queryProps: undefined })).toEqual(queryKeys.defaultQuery());
      expect(queryKeys.defaultQuery({ queryId: '1', queryProps: 'x' }))
        .not.toEqual(queryKeys.defaultQuery({ queryId: '1' }));
    });

    it('keeps an empty parameter distinct from an absent one', () => {
      expect(queryKeys.defaultQuery({ queryId: '' })).not.toEqual(queryKeys.defaultQuery());
      expect(queryKeys.defaultQuery({ queryProps: '' })).not.toEqual(queryKeys.defaultQuery());
      expect(queryKeys.workPackages({ search: '' })).not.toEqual(queryKeys.workPackages());
      expect(queryKeys.workPackages({ projectId: '' })).not.toEqual(queryKeys.workPackages());
    });

    it('keys the work package collection by every parameter it accepts', () => {
      expect(queryKeys.workPackages({ search: 'a' })).not.toEqual(queryKeys.workPackages({ search: 'b' }));
      expect(queryKeys.workPackages({ projectId: '1' })).not.toEqual(queryKeys.workPackages({ projectId: '2' }));
      expect(queryKeys.workPackages({ queryId: '1' })).not.toEqual(queryKeys.workPackages({ queryId: '2' }));
      expect(queryKeys.workPackages({ pageSize: 20 })).not.toEqual(queryKeys.workPackages({ pageSize: 50 }));
      expect(queryKeys.workPackages({ projectId: 'a' })).not.toEqual(queryKeys.workPackages({ search: 'a' }));
    });

    it('normalises absent work package collection parameters to the same identity', () => {
      expect(queryKeys.workPackages()).toEqual(queryKeys.workPackages({}));
      expect(
        queryKeys.workPackages({
          projectId: null,
          queryId: null,
          search: null,
          pageSize: null,
        }),
      ).toEqual(queryKeys.workPackages());
    });

    it('keys meetings by both interval bounds', () => {
      const from = '2026-01-01';

      expect(queryKeys.meetings({ from, to: '2026-01-08' }))
        .not.toEqual(queryKeys.meetings({ from, to: '2026-01-15' }));
      expect(queryKeys.meetings({ from: '2026-01-01', to: '2026-01-08' }))
        .not.toEqual(queryKeys.meetings({ from: '2026-01-02', to: '2026-01-08' }));
    });
  });

  describe('hash safety', () => {
    it('uses only null, string and number segments', () => {
      const offenders:string[] = [];

      representativeKeys.forEach(({ name, key }) => {
        key.forEach((segment, index) => {
          const value:unknown = segment;

          if (value !== null && typeof value !== 'string' && typeof value !== 'number') {
            offenders.push(`${name}[${index}] is ${typeof value}`);
          }
        });
      });

      expect(offenders).toEqual([]);
    });

    it('survives a JSON round trip so the structural hash is stable', () => {
      const originals = representativeKeys.map(({ name, key }) => [name, [...key]]);
      const roundTripped = representativeKeys.map(({ name, key }) => [
        name,
        JSON.parse(JSON.stringify(key)) as KeySegment[],
      ]);

      expect(roundTripped).toEqual(originals);
    });

    it('serialises every representative key to a distinct hash', () => {
      const serialised = representativeKeys.map(({ key }) => JSON.stringify(key));

      expect(new Set(serialised).size).toBe(representativeKeys.length);
    });
  });
});
