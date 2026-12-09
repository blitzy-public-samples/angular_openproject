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

import { renderHook } from '@testing-library/react';
import {
  afterEach, describe, expect, it, vi,
} from 'vitest';
import { SPLIT_VIEW_FRAME_ID, useSplitViewRefresh } from './useSplitViewRefresh';

/** The frames the current case added, so each of them can be taken out of the document again. */
const addedFrames:HTMLElement[] = [];

/** A `turbo-frame` in the document, under the id a case gives it. */
function frameInDocument(id:string):HTMLElement {
  const frame = document.createElement('turbo-frame');

  frame.id = id;
  document.body.appendChild(frame);
  addedFrames.push(frame);

  return frame;
}

/** The frame load Turbo dispatches on a frame element once its navigation has rendered. */
function loadFrame(target:EventTarget):void {
  target.dispatchEvent(new CustomEvent('turbo:frame-load', { bubbles: true }));
}

describe('split view refresh', () => {
  afterEach(() => {
    // The spec files share one document, so a frame a case added must not outlive it.
    addedFrames.splice(0).forEach((frame) => { frame.remove(); });
  });

  it('re-reads the calendar when the split pane finishes loading', () => {
    const refetch = vi.fn();
    renderHook(() => useSplitViewRefresh(refetch));

    loadFrame(frameInDocument(SPLIT_VIEW_FRAME_ID));

    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('ignores the load of a frame that is not the split pane', () => {
    const refetch = vi.fn();
    renderHook(() => useSplitViewRefresh(refetch));

    loadFrame(frameInDocument('another-frame'));

    expect(refetch).not.toHaveBeenCalled();
  });

  it('ignores a load Turbo reports without a frame element', () => {
    // A frame disconnected before its response rendered loses the event's target, and Turbo
    // dispatches on the document element instead. Nothing there names the pane that loaded.
    const refetch = vi.fn();
    renderHook(() => useSplitViewRefresh(refetch));

    loadFrame(document.documentElement);

    expect(refetch).not.toHaveBeenCalled();
  });

  it('stops listening once the calendar unmounts', () => {
    const refetch = vi.fn();
    const { unmount } = renderHook(() => useSplitViewRefresh(refetch));
    const pane = frameInDocument(SPLIT_VIEW_FRAME_ID);

    unmount();
    loadFrame(pane);

    expect(refetch).not.toHaveBeenCalled();
  });

  it('follows the re-read the calendar hands it on a re-render', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(({ refetch }) => useSplitViewRefresh(refetch), {
      initialProps: { refetch: first },
    });
    const pane = frameInDocument(SPLIT_VIEW_FRAME_ID);

    rerender({ refetch: second });
    loadFrame(pane);

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
