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

import { useEffect } from 'react';

/*
 * The calendar's own re-read trigger for the split pane beside it.
 *
 * Rails renders the split view and the split create form into the `content-bodyRight`
 * turbo-frame in the page's right-hand column. Closing a work package there, or creating one,
 * changes the work packages the calendar draws while the calendar itself has neither issued a
 * request nor been re-mounted, so without a trigger of its own it keeps drawing the set it
 * read when the page loaded — the new work package never appears.
 *
 * The Angular page that this view replaces answered the same situation by re-reading its
 * calendar whenever the query was asked to refresh and on every `turbo:load`, which is what
 * made the work package it had just created show up. That page is gone; the frame beside this
 * calendar is the thing whose loading says the work packages may have changed, so this hook
 * listens for it.
 *
 * Turbo dispatches `turbo:frame-load` on the frame element, bubbling and composed, once a
 * frame navigation has rendered its response — for a frame visit, for a form submitted inside
 * the frame, and for the empty render that closes the pane. Listening at the document keeps
 * this to one listener per mount whatever Rails renders into the frame, and the cleanup
 * removes it, so no listener outlives the calendar that registered it.
 */

/** The id of the turbo-frame Rails renders the split view and the split create form into. */
export const SPLIT_VIEW_FRAME_ID = 'content-bodyRight';

/** The event Turbo dispatches on a frame element once it has rendered a navigation's response. */
export const SPLIT_VIEW_FRAME_LOAD_EVENT = 'turbo:frame-load';

/**
 * Re-read the calendar's work packages and meetings whenever the split pane beside it loads.
 *
 * `refetch` is the events hook's own re-read, so a change made in the pane — a work package
 * created from a dragged day range, or one closed after an edit — reaches the calendar before
 * the user looks for it. A frame that is not the split pane is ignored, and an event that
 * arrives with no frame at all is ignored too: Turbo dispatches on the document element when
 * the frame has been disconnected before its response rendered, which says nothing about
 * which frame loaded.
 */
export function useSplitViewRefresh(refetch:() => void):void {
  useEffect(() => {
    const handleFrameLoad = (event:Event):void => {
      const frame = event.target;

      if (!(frame instanceof HTMLElement) || frame.id !== SPLIT_VIEW_FRAME_ID) {
        return;
      }

      refetch();
    };

    document.addEventListener(SPLIT_VIEW_FRAME_LOAD_EVENT, handleFrameLoad);

    return () => {
      document.removeEventListener(SPLIT_VIEW_FRAME_LOAD_EVENT, handleFrameLoad);
    };
  }, [refetch]);
}
