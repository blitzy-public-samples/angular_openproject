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

import { useI18n } from '../i18n/useI18n';

export interface NoResultsProps {
  /** Replaces the default `js.label_no_data` heading. */
  title?:string;

  /** Rendered under the heading as plain text. Omitted when absent or empty. */
  message?:string;
}

// Inlined rather than imported: the octicon data is published by the Angular
// octicons package, which no module of the React tree may reach. This is the
// `d` of the `graph` icon's 16px glyph, drawn below at 24px square.
const GRAPH_ICON_PATH = 'M1.5 1.75V13.5h13.75a.75.75 0 0 1 0 1.5H.75a.75.75 0 0 1-.75-.75V1.75a.75.75 0 0 1 1.5 0m14.28 2.53-5.25 5.25a.75.75 0 0 1-1.06 0L7 7.06 4.28 9.78a.75.75 0 0 1-1.042-.018.75.75 0 0 1-.018-1.042l3.25-3.25a.75.75 0 0 1 1.06 0L10 7.94l4.72-4.72a.75.75 0 0 1 1.042.018.75.75 0 0 1 .018 1.042';

/**
 * The Primer blankslate the charts, calendar and planner show instead of their
 * own content when there is nothing to draw.
 *
 * Renders no chart surface of any kind, so a chart with no data shows this
 * state rather than an empty canvas.
 */
export function NoResults({ title, message }:NoResultsProps) {
  // Called unconditionally, so the hook order stays the same on every render
  // even when the caller supplies its own title.
  const { t } = useI18n();
  const resolvedTitle = title ?? t('js.label_no_data');

  return (
    <div className="blankslate-container">
      <div className="blankslate">
        <svg
          className="octicon octicon-graph"
          viewBox="0 0 16 16"
          width="24"
          height="24"
          aria-hidden="true"
          focusable="false"
        >
          <path d={GRAPH_ICON_PATH} />
        </svg>
        <h3 className="blankslate-heading">{resolvedTitle}</h3>
        {message ? <p>{message}</p> : null}
      </div>
    </div>
  );
}
