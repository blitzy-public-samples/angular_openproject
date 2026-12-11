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

import { renderStreamMessage } from '@hotwired/turbo';
import { apiGetFragment } from '../api/client';
import { conflictFlashPath } from '../api/endpoints';
import { isHalApiError } from '../api/errors';

/*
 * The conflict banner a write refused for a conflicting modification is reported through: the message and the reload it
 * offers exist only as the Turbo stream `WorkPackagesController#show_conflict_flash_message` renders into the layout's
 * flash region, so it is requested from the address `../api/endpoints` builds and handed to Turbo as it arrives.
 */

/** The error identifier the API answers a write refused for a conflicting modification with. */
export const UPDATE_CONFLICT_IDENTIFIER = 'urn:openproject-org:api:v3:errors:UpdateConflict';

export function isUpdateConflict(error:unknown):boolean {
  return isHalApiError(error) && error.errorIdentifier === UPDATE_CONFLICT_IDENTIFIER;
}

/** Render the conflict banner into the layout's flash region, `false` when it could not be shown so the caller can
 * report the refused write its own way rather than leaving it silent. */
export async function showConflictFlash():Promise<boolean> {
  try {
    const { body, contentType } = await apiGetFragment(conflictFlashPath('danger'), {
      accept: 'text/vnd.turbo-stream.html',
    });

    if (!contentType.includes('text/vnd.turbo-stream.html')) {
      return false;
    }

    if (document.getElementById('primerized-flash-messages') === null) {
      return false;
    }

    renderStreamMessage(body);

    return true;
  } catch {
    return false;
  }
}
