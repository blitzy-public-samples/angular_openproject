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
 * The banner a write refused for a conflicting modification is reported through.
 *
 * The API answers such a write with `UpdateConflict` and nothing else, and the message the user has
 * to read -- "Could not save your changes because of conflicting modifications" -- is not the API's
 * own: `WorkPackagesController#show_conflict_flash_message` renders `WorkPackages::UpdateConflictComponent`
 * into the layout's `#primerized-flash-messages` region through a Turbo stream, together with the
 * reload the message tells the user to make. The Angular work package notification service asked for
 * that banner instead of showing a toast, because it is the only place the reload is offered, and the
 * work package writes this module serves keep doing so.
 *
 * The banner exists in no other form than that stream, so it is handed to Turbo as it arrives rather
 * than rebuilt here; what this module guarantees is that the request for it behaves like every other
 * request the tree makes, because it travels through the one client.
 */

/** The error identifier the API answers a write refused for a conflicting modification with. */
export const UPDATE_CONFLICT_IDENTIFIER = 'urn:openproject-org:api:v3:errors:UpdateConflict';

/** Whether a failure is the API refusing the write because the document changed under it. */
export function isUpdateConflict(error:unknown):boolean {
  return isHalApiError(error) && error.errorIdentifier === UPDATE_CONFLICT_IDENTIFIER;
}

/**
 * Render the conflict banner into the layout's flash region.
 *
 * Resolves to whether the banner is now on the page: the request failed, or answered something
 * other than a Turbo stream, or the page carries no flash region to render into, and the caller then
 * reports the failure its own way rather than leaving the refused write silent. The page a planning
 * view mounts into is the application layout, which always renders that region; a page that does not
 * is the only case the last check guards.
 *
 * The request carries the client's own deadline, so a server that never answers does not leave this
 * pending: the client stops it at the deadline, this resolves `false`, and the caller's toast
 * fallback runs -- which is what keeps a refused write from being reported by nothing at all.
 */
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
