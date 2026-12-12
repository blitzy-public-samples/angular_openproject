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

import { describe, expect, it } from 'vitest';
import { API_V3_BASE } from '../api/endpoints';
import type { HalResourceShape } from '../api/hal';
import { buildWorkPackagePayload, readValidationErrors } from './useWorkPackageForm';
import type { WorkPackageChangeValues } from './useWorkPackageForm';

/*
 * The form-validation primitives of the one write path the calendar and the team
 * planner share: the payload a drag, a resize or a drop carries to the work
 * package form endpoint, and the field messages that endpoint answers a refusal
 * with.
 *
 * Each case asserts against the literal body the API reads, never against another
 * call of the function under test, so a change in what the builder produces fails
 * here instead of satisfying both sides of the assertion.
 */

const WORK_PACKAGE_ID = 42;

// Synthetic throughout: ids and dates that belong to no record.
const ASSIGNEE_HREF = `${API_V3_BASE}/users/7`;
const START_DATE = '2024-06-10';
const DUE_DATE = '2024-06-14';
const VALIDATION_MESSAGE = 'must be after the parent start date';

/** The reference document the builder reads its relations from, as the API sends one. */
interface ReferenceDocument extends HalResourceShape {
  lockVersion?:unknown;
}

/** The work package every payload case builds against. */
function workPackageReference(lockVersion:unknown = 3):ReferenceDocument {
  return {
    lockVersion,
    _links: { self: { href: `${API_V3_BASE}/work_packages/${WORK_PACKAGE_ID}` } },
  };
}

describe('buildWorkPackagePayload', () => {
  it('carries a plain attribute at the top level and adds nothing else', () => {
    const payload = buildWorkPackagePayload({
      lockVersion: 3,
      reference: workPackageReference(),
      values: { startDate: START_DATE, dueDate: DUE_DATE },
    });

    expect(payload).toEqual({
      lockVersion: 3,
      _links: {},
      startDate: START_DATE,
      dueDate: DUE_DATE,
    });
    // No `_meta`, no field the change never touched: the key set is the contract.
    expect(Object.keys(payload)).toEqual(['lockVersion', '_links', 'startDate', 'dueDate']);
  });

  it('writes a relation its reference declares into the links', () => {
    const payload = buildWorkPackagePayload({
      lockVersion: 3,
      reference: { _links: { assignee: { href: ASSIGNEE_HREF } } },
      values: { assignee: { href: ASSIGNEE_HREF } },
    });

    expect(payload._links).toEqual({ assignee: { href: ASSIGNEE_HREF } });
    expect(payload).not.toHaveProperty('assignee');
    expect(Object.keys(payload)).toEqual(['lockVersion', '_links']);
  });

  it('sends a cleared relation as an empty href', () => {
    const payload = buildWorkPackagePayload({
      lockVersion: 3,
      reference: { _links: { assignee: { href: ASSIGNEE_HREF } } },
      values: { assignee: null },
    });

    expect(payload._links).toEqual({ assignee: { href: null } });
  });

  it('skips an unchanged value and leaves both of its inputs as they were', () => {
    const values:WorkPackageChangeValues = { startDate: START_DATE, dueDate: undefined };
    const reference:HalResourceShape = { _links: { assignee: { href: ASSIGNEE_HREF } } };
    const valuesBefore = structuredClone(values);
    const referenceBefore = structuredClone(reference);

    const payload = buildWorkPackagePayload({ lockVersion: 0, reference, values });

    // A version of `0` is a version and not an absence, so it travels as given.
    expect(payload.lockVersion).toBe(0);
    // The value that was given travels; the one left `undefined` never appears.
    expect(Object.keys(payload)).toEqual(['lockVersion', '_links', 'startDate']);
    expect(payload).not.toHaveProperty('dueDate');
    expect(values).toEqual(valuesBefore);
    expect(Object.keys(values)).toEqual(['startDate', 'dueDate']);
    expect(reference).toEqual(referenceBefore);
  });
});

describe('readValidationErrors', () => {
  it('reports the field messages a form carried and skips an entry without one', () => {
    const errors = readValidationErrors({
      _embedded: {
        validationErrors: {
          startDate: { _type: 'Error', message: VALIDATION_MESSAGE },
          dueDate: { _type: 'Error' },
        },
      },
    });

    expect(errors).toEqual([{ message: VALIDATION_MESSAGE, attribute: 'startDate' }]);
  });
});

describe('module surface', () => {
  it('exposes exactly the payload builder and the validation reader', async () => {
    const module = await import('./useWorkPackageForm');

    expect(Object.keys(module).sort()).toEqual([
      'buildWorkPackagePayload',
      'readValidationErrors',
    ]);
  });
});
