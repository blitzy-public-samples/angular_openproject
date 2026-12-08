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

import { useMemo } from 'react';

/**
 * Identity of the project the current page was rendered for, as Rails wrote it
 * into the `current_project` meta tag.
 *
 * These values describe the page, they grant nothing. Permissions, enterprise
 * gating and scoping stay Rails' work, so nothing read from here may be used to
 * decide whether a user is allowed to see or change something.
 */
export interface ProjectIdentity {
  id:string;
  identifier:string;
  name:string;
}

/**
 * The server-rendered project meta tag, or `null` in global, project-less mode,
 * where Rails omits the tag altogether.
 *
 * Deliberately local rather than shared: the React layer imports nothing from
 * the Angular app, so this is not the Angular meta helper by another name.
 */
function currentProjectMeta():HTMLMetaElement|null {
  return document.head.querySelector<HTMLMetaElement>('meta[name="current_project"]');
}

/**
 * Read the current project's identity from the page.
 *
 * Returns `undefined` in global, project-less mode, and when the rendered id is
 * empty: an empty id cannot address a project, so it must not yield an identity
 * an API path could interpolate.
 *
 * The tag is re-read on every call rather than cached. A custom element's
 * `connectedCallback` can run synchronously during Turbo's DOM swap, before
 * `turbo:render`/`turbo:load` are dispatched, so a cached value would hand back
 * the previous page's project.
 */
export function readProject():ProjectIdentity|undefined {
  const element = currentProjectMeta();
  if (!element) {
    return undefined;
  }

  const id = element.dataset.projectId?.trim() ?? '';
  if (id === '') {
    return undefined;
  }

  return {
    id,
    identifier: element.dataset.projectIdentifier ?? '',
    name: element.dataset.projectName ?? '',
  };
}

/**
 * Whether the page runs without a project, which is the absence of the
 * `current_project` meta tag.
 */
export function isGlobalMode():boolean {
  return readProject() === undefined;
}

/**
 * Snapshot the current project's identity for the lifetime of one mount.
 *
 * A fresh mount — a Turbo visit, or an element reconnecting — reads the tag
 * again, so the value follows the page, while re-renders within a mount see the
 * same object and consumers' dependency arrays stay stable.
 */
export function useProject():ProjectIdentity|undefined {
  return useMemo(() => readProject(), []);
}
