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

import { useCallback, useEffect, useState } from 'react';
import screenfull from 'screenfull';
import { useI18n } from '../i18n/useI18n';

export interface ZenModeToggleProps {
  /** Renders the button disabled, e.g. while the view it belongs to cannot be acted on. */
  disabled?:boolean;
}

const BUTTON_ID = 'work-packages-zen-mode-toggle-button';
const BUTTON_CLASSES = 'button toolbar-icon';
const BODY_CLASS = 'zen-mode';

/**
 * Toolbar button that switches the page into zen mode.
 *
 * Zen mode itself is the `zen-mode` body class: the sass hides the header and the
 * sidebars for it, and every other consumer reads it there. Where the browser allows
 * it the page also goes fullscreen, and leaving fullscreen — by Esc, by F11 or by the
 * browser's own control — leaves zen mode too.
 */
export function ZenModeToggle({ disabled = false }:ZenModeToggleProps) {
  const { t } = useI18n();
  const [active, setActive] = useState(false);

  const deactivate = useCallback(() => {
    setActive(false);
    document.body.classList.remove(BODY_CLASS);

    if (screenfull.isEnabled && screenfull.isFullscreen) {
      // A refused transition (no user gesture, embedded frame) rejects. The body class
      // is what the page reacts to, so the rejection must not escape as an unhandled one.
      void screenfull.exit().catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    // The event fires more than once for a single exit, and it also fires on entering
    // fullscreen, so the handler only reacts to the state it finds; running the
    // deactivation again is a no-op.
    const handleFullscreenChange = ():void => {
      if (!screenfull.isFullscreen) {
        deactivate();
      }
    };

    if (screenfull.isEnabled) {
      screenfull.onchange(handleFullscreenChange);
    }

    // Runs whether or not the fullscreen API was available: with it unavailable the
    // body class is zen mode's whole mechanism, so it is the case that most needs it.
    return () => {
      if (screenfull.isEnabled) {
        screenfull.off('change', handleFullscreenChange);
      }
      // A navigation away must not carry the class with it, or the next page renders
      // without its header and sidebars.
      document.body.classList.remove(BODY_CLASS);
    };
  }, [deactivate]);

  const toggle = ():void => {
    if (active) {
      deactivate();
      return;
    }

    setActive(true);
    document.body.classList.add(BODY_CLASS);

    if (screenfull.isEnabled) {
      void screenfull.request().catch(() => undefined);
    }
  };

  const label = active ? t('js.zen_mode.button_deactivate') : t('js.zen_mode.button_activate');

  return (
    <button
      type="button"
      id={BUTTON_ID}
      className={active ? `${BUTTON_CLASSES} -active` : BUTTON_CLASSES}
      // The icon carries no text, so the label is the button's accessible name too.
      title={label}
      aria-label={label}
      aria-pressed={active}
      // The Angular button's disabled state also folded in "non-toggle and active",
      // which never applies here: this button is always a toggle.
      disabled={disabled}
      onClick={toggle}
    >
      <span className="icon-zen-mode button--icon" aria-hidden="true" />
    </button>
  );
}
