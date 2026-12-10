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

/*
 * The static half of the endpoint closure: it fails on any URL literal the planning tree
 * composes outside `api/endpoints.ts`, so the module cannot stop being the only producer of
 * addresses without a red suite. The request-level stubs beside this spec reject a request
 * outside the endpoint list at run time; this one rejects the address before it is ever
 * requested, which is the only way to catch a URL that no spec happens to exercise.
 *
 * Comments are stripped before the scan, deliberately. A comment is documentation, not a
 * request: doc comments across the tree name the addresses the endpoint module publishes, so a
 * reader can see which row a builder answers or which endpoint a component's data arrives from.
 * Reading them as literals would either fail the scan or push the documentation out of the code.
 *
 * The tree is enumerated without a filesystem. The specs run in a real browser, where neither
 * `node:fs` nor a directory listing exists, so the walk starts at the five React element hosts
 * the Rails views mount and follows each module's relative import specifiers, reading every
 * module's source from the dev server that serves the specs. A package specifier is not followed:
 * it leaves the tree this closure is about, and the one element host outside the five
 * (`block-note-element.ts`, a pre-existing island) is not a root.
 *
 * A traversal that silently stopped early would pass every literal check, so the scan proves
 * itself: it must reach at least sixty modules and must contain each module named below.
 *
 * Three shapes are rejected in a module other than `api/endpoints.ts`: a literal that begins at
 * the API root, a literal that is an app-relative path of two or more segments, and any mention of
 * the endpoint module's exported base. The third exists because `` `${API_V3_BASE}/projects` `` is
 * the shape an address was composed in outside the module before it was moved, and that template
 * begins with no literal the first rule could see. A page address a link or a Turbo visit opens,
 * built from `window.appBasePath`, is not an API reach and is none of the three.
 */

const SOURCE_ROOT = '/src';

/** The five element hosts the Rails views mount. Every shipped module is reachable from one. */
const HOST_MODULES = [
  'elements/react-burndown-chart-element.ts',
  'elements/react-calendar-element.ts',
  'elements/react-created-resolved-chart-element.ts',
  'elements/react-team-planner-element.ts',
  'elements/react-velocity-chart-element.ts',
];

/** The one module allowed to compose an address: the producer the closure is named after. */
const ENDPOINT_MODULE = 'react/planning/api/endpoints.ts';

/**
 * Modules the walk must reach for the scan to mean anything: the endpoint module itself, the
 * four that were composing an address by hand when this spec was written, and one module of
 * each of the folders the two views are built from.
 */
const REQUIRED_MODULES = [
  ENDPOINT_MODULE,
  'react/planning/chrome/ProjectInclude.tsx',
  'react/planning/chrome/FilterContainer.tsx',
  'react/planning/team-planner/WorkPackageContextMenu.tsx',
  'react/planning/work-packages/conflictFlash.ts',
  'react/planning/chrome/PageChrome.tsx',
  'react/planning/calendar/CalendarView.tsx',
  'react/planning/team-planner/Planner.tsx',
];

/** The shipped tree reaches 64 modules; anything materially below that means the walk broke. */
const MINIMUM_MODULE_COUNT = 60;

/** The API root every composed address begins with, which only the endpoint module may write. */
const API_ROOT = '/api/v3';

/**
 * The endpoint module's exported base. A module that names it is composing an address from it —
 * `\`${API_V3_BASE}/projects\`` is the shape the producer was moved out of, and a template like
 * that begins with no literal `/api/v3`, so the literal rule alone would not see it.
 */
const API_BASE_IDENTIFIER = 'API_V3_BASE';

/**
 * An app-relative path of at least two segments, such as `/work_packages/show_conflict_flash_message`.
 * A path fragment such as `/details/` has nothing after its trailing slash and is not an address.
 */
const APP_RELATIVE_PATH = /^\/[A-Za-z0-9_.\-{}$]+\/[^/]/;

/** The extensions a relative specifier may leave off. Tried in this order for every specifier. */
const MODULE_EXTENSIONS = ['.ts', '.tsx'];

/** The prefix the dev server puts in front of a module's raw source. */
const RAW_MODULE_PREFIX = 'export default ';

/** A static or dynamic module specifier, from either an import or a re-export. */
const MODULE_SPECIFIER = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g;

/**
 * Reads one string literal's value and the index just past it, honouring backslash escapes so a
 * quote inside a literal does not end it. The caller decides whether the value or the raw text is
 * wanted, which is what keeps the comment stripper and the literal collector on one scanner.
 */
function readString(source:string, start:number):{ value:string; end:number } {
  const quote = source[start];
  let index = start + 1;
  let value = '';

  while (index < source.length) {
    const char = source[index];

    if (char === '\\') {
      value += source.slice(index, index + 2);
      index += 2;
      continue;
    }

    if (char === quote) {
      index += 1;
      break;
    }

    value += char;
    index += 1;
  }

  return { value, end:index };
}

/**
 * Removes line and block comments and leaves everything else, string literals included,
 * untouched. Only a comment outside a string is a comment, so a `//` inside a URL literal or a
 * `/*` inside a template stays where it is.
 */
function stripComments(source:string):string {
  let code = '';
  let index = 0;

  while (index < source.length) {
    const char = source[index];

    if (char === '/' && source[index + 1] === '/') {
      while (index < source.length && source[index] !== '\n') {
        index += 1;
      }
      continue;
    }

    if (char === '/' && source[index + 1] === '*') {
      const end = source.indexOf('*/', index + 2);
      index = end === -1 ? source.length : end + 2;
      continue;
    }

    if (char === '\'' || char === '"' || char === '`') {
      const { end } = readString(source, index);
      code += source.slice(index, end);
      index = end;
      continue;
    }

    code += char;
    index += 1;
  }

  return code;
}

/** Every string literal's value in code whose comments have already been removed. */
function stringLiterals(code:string):string[] {
  const literals:string[] = [];
  let index = 0;

  while (index < code.length) {
    const char = code[index];

    if (char === '\'' || char === '"' || char === '`') {
      const { value, end } = readString(code, index);
      literals.push(value);
      index = end;
      continue;
    }

    index += 1;
  }

  return literals;
}

/** The relative specifiers of a module, which are the ones that stay inside the tree. */
function relativeSpecifiers(code:string):string[] {
  const specifiers = new Set<string>();

  for (const match of code.matchAll(MODULE_SPECIFIER)) {
    if (match[1].startsWith('.')) {
      specifiers.add(match[1]);
    }
  }

  return [...specifiers];
}

/** Drops the `.` segments of a path and applies its `..` segments. */
function normalisePath(segments:string[]):string {
  const normalised:string[] = [];

  for (const segment of segments) {
    if (segment === '' || segment === '.') {
      continue;
    }

    if (segment === '..') {
      normalised.pop();
      continue;
    }

    normalised.push(segment);
  }

  return normalised.join('/');
}

/**
 * The paths a relative specifier may name, in the order they are tried: a specifier that already
 * carries an extension names exactly one, and one that does not may have left off either extension.
 */
function resolveCandidates(importerPath:string, specifier:string):string[] {
  const base = normalisePath([...importerPath.split('/').slice(0, -1), ...specifier.split('/')]);

  if (MODULE_EXTENSIONS.some((extension) => base.endsWith(extension))) {
    return [base];
  }

  return MODULE_EXTENSIONS.map((extension) => `${base}${extension}`);
}

/** Why a literal is a URL the endpoint module does not produce, or `null` when it is none. */
function strayUrlReason(literal:string):string|null {
  if (literal.startsWith(API_ROOT)) {
    return 'an API address';
  }

  if (APP_RELATIVE_PATH.test(literal)) {
    return 'an app-relative path';
  }

  return null;
}

/**
 * Every `path: literal` pair the modules compose outside the endpoint module. Every offender is
 * listed rather than the first, because the failure is read by whoever has to remove all of them.
 */
function strayUrls(modules:Map<string, string>):string[] {
  const strays:string[] = [];

  for (const [path, source] of modules) {
    if (path === ENDPOINT_MODULE) {
      continue;
    }

    const code = stripComments(source);

    if (new RegExp(`\\b${API_BASE_IDENTIFIER}\\b`).test(code)) {
      strays.push(`${path}: composes an address from ${API_BASE_IDENTIFIER}`);
    }

    for (const literal of stringLiterals(code)) {
      const reason = strayUrlReason(literal);

      if (reason !== null) {
        strays.push(`${path}: ${JSON.stringify(literal)} is ${reason}`);
      }
    }
  }

  return strays;
}

/** The source of a module as the dev server serves it, with the raw-module wrapper removed. */
function parseRawModule(body:string):string {
  const trimmed = body.trim();

  if (!trimmed.startsWith(RAW_MODULE_PREFIX)) {
    return trimmed;
  }

  return JSON.parse(trimmed.slice(RAW_MODULE_PREFIX.length).replace(/;$/, '')) as string;
}

/**
 * The source of one module, or `null` when the path is not a module. Reads are cached per path:
 * a module imported from thirty places is fetched once, and a specifier that resolves on its
 * second candidate costs one failed read that every later importer reuses.
 */
async function readModule(path:string, reads:Map<string, string|null>):Promise<string|null> {
  const cached = reads.get(path);

  if (cached !== undefined) {
    return cached;
  }

  const response = await fetch(`${SOURCE_ROOT}/${path}?raw`);
  const source = response.ok ? parseRawModule(await response.text()) : null;
  reads.set(path, source);

  return source;
}

/** The path of the module a relative specifier names, or `null` when none of its candidates exists. */
async function resolveModule(
  importerPath:string,
  specifier:string,
  reads:Map<string, string|null>,
):Promise<string|null> {
  for (const candidate of resolveCandidates(importerPath, specifier)) {
    const source = await readModule(candidate, reads);

    if (source !== null) {
      return candidate;
    }
  }

  return null;
}

/** Every module reachable from the element hosts, by path, with its source. */
async function walkTree():Promise<Map<string, string>> {
  const reached = new Map<string, string>();
  const reads = new Map<string, string|null>();
  const queue = [...HOST_MODULES];

  for (let modulePath = queue.shift(); modulePath !== undefined; modulePath = queue.shift()) {
    if (reached.has(modulePath)) {
      continue;
    }

    const source = await readModule(modulePath, reads);

    if (source === null) {
      continue;
    }

    reached.set(modulePath, source);

    for (const specifier of relativeSpecifiers(stripComments(source))) {
      const target = await resolveModule(modulePath, specifier, reads);

      if (target !== null) {
        queue.push(target);
      }
    }
  }

  return reached;
}

describe('URL closure', () => {
  describe('the comment stripper', () => {
    it.each<[string, string, string]>([
      ['a line comment', 'const a = 1;\n// const stray = \'/api/v3/stray\';\n', 'const a = 1;\n\n'],
      ['a block comment', 'const a = 1;/* \'/api/v3/stray\' */const b = 2;', 'const a = 1;const b = 2;'],
      ['a doc comment naming an address', '/**\n * Reads /api/v3/queries/:id\n */\nexport const a = 1;', '\nexport const a = 1;'],
    ])('drops %s, which documents rather than composes an address', (_label, source, expected) => {
      expect(stripComments(source)).toBe(expected);
    });

    it.each<[string, string]>([
      ['a line comment inside a string', 'const a = \'https://example.test//kept\';'],
      ['a block comment inside a template', 'const a = `/* kept */`;'],
      ['an escaped quote', 'const a = \'it\\\'s kept\';'],
    ])('keeps %s', (_label, source) => {
      expect(stripComments(source)).toBe(source);
    });
  });

  describe('the literal collector', () => {
    it.each<[string, string, string[]]>([
      ['a single literal', 'const a = \'one\';', ['one']],
      ['all three quote styles', 'const a = \'one\'; const b = "two"; const c = `three`;', ['one', 'two', 'three']],
      ['a quote of the other kind', 'const a = "it\'s";', ['it\'s']],
      ['an escaped quote', 'const a = \'it\\\'s\';', ['it\\\'s']],
      ['a composed address', 'const a = `/queries/${id}`;', ['/queries/${id}']],
      ['code without a literal', 'const a = 1 + b;', []],
    ])('reads %s', (_label, code, expected) => {
      expect(stringLiterals(code)).toEqual(expected);
    });
  });

  describe('the specifier collector', () => {
    it.each<[string, string[]]>([
      ['import { client } from \'./client\';', ['./client']],
      ['import { endpoints } from \'../api/endpoints\';', ['../api/endpoints']],
      ['import \'./styles\';', ['./styles']],
      ['const lazy = await import(\'./lazy\');', ['./lazy']],
      ['export { a } from \'./a\';', ['./a']],
    ])('follows %s', (code, expected) => {
      expect(relativeSpecifiers(code)).toEqual(expected);
    });

    it.each<[string, string[]]>([
      ['import { useState } from \'react\';', []],
      ['import type { HalLink } from \'core-turbo/hal\';', []],
      ['import { createRoot } from \'react-dom/client\';', []],
    ])('skips %s, which leaves the tree', (code, expected) => {
      expect(relativeSpecifiers(code)).toEqual(expected);
    });

    it('keeps the relative specifier beside an external one', () => {
      const code = 'import { useState } from \'react\';\nimport { client } from \'./client\';';

      expect(relativeSpecifiers(code)).toEqual(['./client']);
    });
  });

  describe('the specifier resolver', () => {
    it.each<[string, string, string[]]>([
      [
        './FilterButton',
        'react/planning/chrome/ProjectInclude.tsx',
        ['react/planning/chrome/FilterButton.ts', 'react/planning/chrome/FilterButton.tsx'],
      ],
      [
        '../api/endpoints',
        'react/planning/chrome/ProjectInclude.tsx',
        ['react/planning/api/endpoints.ts', 'react/planning/api/endpoints.tsx'],
      ],
      [
        '../react/planning/calendar/CalendarView',
        'elements/react-calendar-element.ts',
        ['react/planning/calendar/CalendarView.ts', 'react/planning/calendar/CalendarView.tsx'],
      ],
      [
        '../../planning/state/keys',
        'react/planning/api/client.ts',
        ['react/planning/state/keys.ts', 'react/planning/state/keys.tsx'],
      ],
      ['./c.tsx', 'react/planning/api/client.ts', ['react/planning/api/c.tsx']],
    ])('resolves %s from %s', (specifier, importer, expected) => {
      expect(resolveCandidates(importer, specifier)).toEqual(expected);
    });
  });

  describe('the two rules', () => {
    it.each<[string, string|null]>([
      ['/api/v3', 'an API address'],
      ['/api/v3/work_packages', 'an API address'],
      ['/work_packages/show_conflict_flash_message', 'an app-relative path'],
      ['/queries/${id}', 'an app-relative path'],
      ['/api/v3/queries/filters', 'an API address'],
    ])('reports %s', (literal, expected) => {
      expect(strayUrlReason(literal)).toBe(expected);
    });

    it.each<[string, string|null]>([
      ['/details/', null],
      ['/calendars/', null],
      ['/api', null],
      ['work_packages/5', null],
      ['https://www.gnu.org/licenses/', null],
      ['', null],
    ])('does not report %s, which is no address of its own', (literal, expected) => {
      expect(strayUrlReason(literal)).toBe(expected);
    });
  });

  describe('the offender list', () => {
    it('exempts the endpoint module, which is the producer itself', () => {
      const modules = new Map([[ENDPOINT_MODULE, 'export const apiBase = \'/api/v3\';']]);

      expect(strayUrls(modules)).toEqual([]);
    });

    it('names the module and the literal composed outside it', () => {
      const modules = new Map([
        ['react/planning/chrome/ProjectInclude.tsx', 'const projects = \'/api/v3/projects\';'],
      ]);

      expect(strayUrls(modules)).toEqual([
        'react/planning/chrome/ProjectInclude.tsx: "/api/v3/projects" is an API address',
      ]);
    });

    it('names the module that composes an address from the endpoint module\'s base', () => {
      const modules = new Map([
        ['react/planning/chrome/ProjectInclude.tsx', 'return `${API_V3_BASE}/projects${query}`;'],
        ['react/planning/chrome/FilterContainer.tsx', 'import { API_V3_BASE } from \'../api/endpoints\';'],
      ]);

      expect(strayUrls(modules)).toEqual([
        'react/planning/chrome/ProjectInclude.tsx: composes an address from API_V3_BASE',
        'react/planning/chrome/FilterContainer.tsx: composes an address from API_V3_BASE',
      ]);
    });

    it('lets the endpoint module name its own base, which it is the source of', () => {
      const modules = new Map([
        [ENDPOINT_MODULE, 'export const API_V3_BASE = \'/api/v3\';\nexport const projectsPath = () => `${API_V3_BASE}/projects`;'],
      ]);

      expect(strayUrls(modules)).toEqual([]);
    });

    it('lists every offending literal rather than the first', () => {
      const modules = new Map([
        ['react/planning/chrome/FilterContainer.tsx', 'const a = \'/api/v3/queries/filters\';'],
        ['react/planning/work-packages/conflictFlash.ts', 'const b = \'/work_packages/conflict\';'],
        ['react/planning/chrome/PageChrome.tsx', 'const c = \'visible\'; const d = \'/api/v3/capabilities\';'],
      ]);

      expect(strayUrls(modules)).toEqual([
        'react/planning/chrome/FilterContainer.tsx: "/api/v3/queries/filters" is an API address',
        'react/planning/work-packages/conflictFlash.ts: "/work_packages/conflict" is an app-relative path',
        'react/planning/chrome/PageChrome.tsx: "/api/v3/capabilities" is an API address',
      ]);
    });

    it('ignores a literal that only appears in a comment', () => {
      const modules = new Map([
        ['react/planning/chrome/SaveQueryModal.tsx', '/** Posts /api/v3/queries/form. */\nexport const a = 1;'],
      ]);

      expect(strayUrls(modules)).toEqual([]);
    });
  });

  describe('the shipped planning tree', () => {
    let modules:Map<string, string>;
    let strays:string[];

    beforeAll(async () => {
      modules = await walkTree();
      strays = strayUrls(modules);
    });

    it('reaches the modules from the five element hosts', () => {
      expect(modules.size).toBeGreaterThanOrEqual(MINIMUM_MODULE_COUNT);
    });

    it.each(REQUIRED_MODULES)('reaches %s', (path) => {
      expect([...modules.keys()]).toContain(path);
    });

    it('composes no URL outside the endpoint module', () => {
      expect(strays).toEqual([]);
    });
  });
});
