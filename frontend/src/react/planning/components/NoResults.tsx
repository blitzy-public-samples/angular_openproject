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
  title?:string;

  message?:string;
}

// Inlined rather than imported: the octicon data is published by the Angular octicons package, which no
// module of the React tree may reach. The 32 is the Angular blankslate's `medium` box, not the glyph's own
// size: the octicon draws its 24px artwork here, not the 16px variant of the same name, in 0 0 24 24.
const GRAPH_ICON_VIEW_BOX = '0 0 24 24';
const GRAPH_ICON_SIZE = 32;
const GRAPH_ICON_PATHS = [
  'M2.5 2.75a.75.75 0 0 0-1.5 0v18.5c0 .414.336.75.75.75H20a.75.75 0 0 0 0-1.5H2.5Z',
  'M22.28 7.78a.75.75 0 0 0-1.06-1.06l-5.72 5.72-3.72-3.72a.75.75 0 0 0-1.06 0l-6 6a.75.75 0 1 0 1.06 1.06l5.47-5.47 3.72 3.72a.75.75 0 0 0 1.06 0Z',
];

/**
 * The Primer blankslate the pages select on — a heading, an optional line of text and no chart surface —
 * shown where a view has nothing to draw, so a chart with no data shows this rather than an empty canvas.
 */
export function NoResults({ title, message }:NoResultsProps) {
  const { t } = useI18n();
  const resolvedTitle = title ?? t('js.label_no_data');

  return (
    <div className="blankslate-container">
      <div className="blankslate">
        <svg
          className="octicon octicon-graph"
          viewBox={GRAPH_ICON_VIEW_BOX}
          width={GRAPH_ICON_SIZE}
          height={GRAPH_ICON_SIZE}
          fill="currentColor"
          aria-hidden="true"
          focusable="false"
        >
          {GRAPH_ICON_PATHS.map((d) => <path key={d} d={d} />)}
        </svg>
        <h3 className="blankslate-heading">{resolvedTitle}</h3>
        {message ? <p>{message}</p> : null}
      </div>
    </div>
  );
}
