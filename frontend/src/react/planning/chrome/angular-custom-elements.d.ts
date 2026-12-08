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

import type { DetailedHTMLProps, HTMLAttributes } from 'react';

// The planning chrome hosts Angular custom elements inside React trees. The DOM
// tag name is the only sanctioned crossing between the two frameworks, so the
// tags are declared here instead of being described through an Angular import.
// React 19 rejects tag names it does not know, and the shared typings folder
// (frontend/src/typings) is frozen, so the augmentation lives beside the chrome
// that needs it.

// AngularHelper#angular_component_tag serialises every component input as
// `data-<underscored and dasherized key>="<JSON>"`, so callers pass JSON strings
// and the template-literal keys below admit exactly that shape. The Record form
// is what the frontend lint rules require of a key pattern: they reject a
// literal index signature (consistent-type-definitions and
// consistent-indexed-object-style).
type AngularCustomElementDataAttributes = Record<`data-${string}`, string | number | boolean | undefined>;

// The chrome hands these elements attributes only, so React's HTML attributes
// (id, className, title, aria-*, ref) together with the data attributes above
// cover everything rendered onto them.
type AngularCustomElementProps = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement>
  & AngularCustomElementDataAttributes;

// Only the elements the chrome actually hosts are declared. The zen mode
// toggle, for one, is rendered as React instead, so declaring it here would
// only hide that decision. The date-time picker is hosted by the filter value
// row, whose date-time value types have no date-only equivalent.
declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'opce-project-autocompleter':AngularCustomElementProps;
      'opce-autocompleter':AngularCustomElementProps;
      'opce-range-date-picker':AngularCustomElementProps;
      'opce-basic-single-date-picker':AngularCustomElementProps;
      'opce-basic-single-datetime-picker':AngularCustomElementProps;
    }
  }
}

export {};
