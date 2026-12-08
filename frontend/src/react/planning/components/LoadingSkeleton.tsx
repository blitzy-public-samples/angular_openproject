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

import type { CSSProperties } from 'react';

const SKELETON_TITLE_STYLE:CSSProperties = { width: '25%', height: '40px' };
const SKELETON_CONTENT_STYLE:CSSProperties = { width: '100%', height: '150px' };
const SKELETON_LINE_STYLE:CSSProperties = { width: '100%', height: '16px' };

export interface LoadingSkeletonProps {
  loading:boolean;

  /** Number of placeholder rows to render. */
  rows?:number;

  /** Which placeholder shape each row renders. */
  variant?:'title' | 'content' | 'line';

  /**
   * Class of the placeholder's root element, i.e. the hook a view is waited on by.
   * The planner passes `op-team-planner--wp-loading-skeleton`.
   */
  className?:string;
}

const STYLE_BY_VARIANT:Record<NonNullable<LoadingSkeletonProps['variant']>, CSSProperties> = {
  title: SKELETON_TITLE_STYLE,
  content: SKELETON_CONTENT_STYLE,
  line: SKELETON_LINE_STYLE,
};

export function LoadingSkeleton({
  loading,
  rows = 2,
  variant = 'content',
  className = 'op-planning-loading-skeleton',
}:LoadingSkeletonProps) {
  // Must leave the DOM rather than hide: specs assert the absence of the node
  // carrying `className`, so a hidden or empty wrapper would keep them waiting.
  if (!loading) {
    return null;
  }

  return (
    <div className={className} aria-busy="true">
      {Array.from({ length: rows }, (_, index) => (
        <div className="mb-3" key={index}>
          {/* Decorative: the busy root is what assistive technology announces. */}
          <div className="SkeletonBox" style={STYLE_BY_VARIANT[variant]} aria-hidden="true" />
        </div>
      ))}
    </div>
  );
}
