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

/**
 * Id of the FullCalendar event source that carries the placeholder events, so the planner can
 * swap the whole source out in one step once the query and principals have arrived.
 */
export const PLANNER_SKELETON_SOURCE_ID = 'skeleton';

export interface PlannerSkeletonResource {
  id:string;
  title:string;
  href:string;
}

export interface PlannerSkeletonEvent {
  id:string;
  resourceId:string;
  title:string;
  start:string;
  end:string;
  allDay:true;
  editable:false;
  eventStartEditable:false;
  eventDurationEditable:false;
  backgroundColor:'#FFFFFF';
  borderColor:'#FFFFFF';
  extendedProps:{
    viewBox:string;
  };
}

const SKELETON_RESOURCE_IDS = [
  'skeleton-resource-1',
  'skeleton-resource-2',
  'skeleton-resource-3',
] as const;

const SKELETON_EVENT_ID_PREFIX = 'skeleton-';
const SKELETON_RESOURCE_ID_PREFIX = 'skeleton';

export const skeletonResources:PlannerSkeletonResource[] = SKELETON_RESOURCE_IDS.map((id) => ({
  id,
  title: '',
  href: id,
}));

interface SkeletonEventBlueprint {
  id:string;
  resourceId:string;
  startOffsetInDays:number;
  endOffsetInDays:number;
  viewBox:string;
}

const SKELETON_EVENT_BLUEPRINTS:SkeletonEventBlueprint[] = [
  {
    id: 'skeleton-1',
    resourceId: SKELETON_RESOURCE_IDS[0],
    startOffsetInDays: -1,
    endOffsetInDays: 1,
    viewBox: '0 0 800 80',
  },
  {
    id: 'skeleton-2',
    resourceId: SKELETON_RESOURCE_IDS[1],
    startOffsetInDays: -3,
    endOffsetInDays: 0,
    viewBox: '0 0 1200 80',
  },
  {
    id: 'skeleton-3',
    resourceId: SKELETON_RESOURCE_IDS[2],
    startOffsetInDays: 0,
    endOffsetInDays: 3,
    viewBox: '0 0 1200 80',
  },
];

function addDays(date:Date, days:number):Date {
  const shifted = new Date(date.getTime());
  shifted.setDate(shifted.getDate() + days);
  return shifted;
}

function formatIsoDate(date:Date):string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

/**
 * Builds the placeholder events the planner paints while the query and principals load.
 *
 * `now` is a parameter rather than a call to the clock inside this module, so each mount can
 * anchor the placeholder to the day the user is looking at and a spec can pin it. The offsets
 * are applied as local calendar days, which keeps an event on the intended day across a
 * daylight-saving shift and yields the `YYYY-MM-DD` strings FullCalendar parses as all-day dates.
 */
export function createSkeletonEvents(now:Date):PlannerSkeletonEvent[] {
  if (Number.isNaN(now.getTime())) {
    throw new RangeError('createSkeletonEvents requires a valid Date');
  }

  return SKELETON_EVENT_BLUEPRINTS.map((blueprint):PlannerSkeletonEvent => ({
    id: blueprint.id,
    resourceId: blueprint.resourceId,
    title: '',
    start: formatIsoDate(addDays(now, blueprint.startOffsetInDays)),
    end: formatIsoDate(addDays(now, blueprint.endOffsetInDays)),
    allDay: true,
    editable: false,
    eventStartEditable: false,
    eventDurationEditable: false,
    // Structural white of the loading placeholder, carried over verbatim from the Angular
    // skeleton data. It is not a theme colour, so it stays a literal rather than a CSS custom
    // property that the theme could repaint.
    backgroundColor: '#FFFFFF',
    borderColor: '#FFFFFF',
    extendedProps: {
      viewBox: blueprint.viewBox,
    },
  }));
}

export function isSkeletonEventId(id:string|undefined|null):boolean {
  return typeof id === 'string' && id.startsWith(SKELETON_EVENT_ID_PREFIX);
}

export function isSkeletonResourceId(id:string|undefined|null):boolean {
  return typeof id === 'string' && id.startsWith(SKELETON_RESOURCE_ID_PREFIX);
}
