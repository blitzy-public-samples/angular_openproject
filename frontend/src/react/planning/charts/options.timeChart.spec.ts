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

import {
  type ChartStep,
  type InstantFormatter,
  type TimeChartOptions,
  formattedTick,
  getCSSVariable,
  timeChartOptions,
} from './options.timeChart';
import * as timeChartModule from './options.timeChart';

const FONT_VARIABLE = '--body-font-color';
const GRID_VARIABLE = '--borderColor-muted';
const UNSET_VARIABLE = '--unset-test-property';

// Neither colour is one the module falls back to, so reading it back proves the theme property
// was consulted rather than its default.
const FONT_COLOR = 'rgb(1, 2, 3)';
const GRID_COLOR = 'rgb(4, 5, 6)';

const ZONE = 'UTC';
const RANGE_MIN = Date.parse('2026-10-12T00:00:00.000Z');
const RANGE_MAX = Date.parse('2026-10-23T23:59:59.999Z');
const Y_TITLE = 'Story points';
const SUGGESTED_MAX = 21;

// Names the method the module chose and the instant it handed over, which is the pair the axis
// and the tooltip have to agree on.
const formatter:InstantFormatter = {
  formattedDatetimeAsDate: (iso:string) => `date:${iso}`,
  formattedDatetime: (iso:string) => `datetime:${iso}`,
};

// The option slices this module fills in, stated as the contract its charts consume and read back
// through a cast: chart.js types a scale as a deep partial union, which cannot be walked field by
// field without narrowing at every level.
interface TimeScale {
  type:string;
  min?:number;
  max?:number;
  adapters:{ date:{ zone:string } };
  time:{ unit:string };
  ticks:{ color:string; callback:(value:string|number) => string };
  grid:{ color:string };
  border:{ color:string };
}

interface ValueScale {
  title:{ display:boolean; text:string; color:string };
  ticks:{ color:string; precision:number };
  grid:{ color:string };
  border:{ color:string };
  beginAtZero:boolean;
  suggestedMax:number|undefined;
}

interface ThemedOptions {
  maintainAspectRatio:boolean;
  color:string;
  scales:{ x:TimeScale; y:ValueScale };
}

function buildOptions(overrides:Partial<TimeChartOptions> = {}):ThemedOptions {
  const options = timeChartOptions({
    zone: ZONE,
    range: { min: RANGE_MIN, max: RANGE_MAX },
    yTitle: Y_TITLE,
    suggestedMax: SUGGESTED_MAX,
    formatDate: (iso:string) => `date:${iso}`,
    ...overrides,
  });

  return options as unknown as ThemedOptions;
}

beforeEach(() => {
  document.body.style.setProperty(FONT_VARIABLE, FONT_COLOR);
  document.body.style.setProperty(GRID_VARIABLE, GRID_COLOR);
});

afterEach(() => {
  [FONT_VARIABLE, GRID_VARIABLE].forEach((variable) => {
    document.body.style.removeProperty(variable);
  });

  vi.restoreAllMocks();
});

describe('formattedTick', () => {
  // A tick sits at the close of the period it names, which the axis draws on the following
  // gridline, a millisecond being less than a pixel. Naming such a tick for the period it covered
  // instead put every daily point a gridline away from its own tooltip.
  it.each<[string, string, ChartStep, string]>([
    ['names a day end as the date that follows it', '2026-10-12T23:59:59.999Z', 'day', 'date:2026-10-13T00:00:00.000Z'],
    ['names an hour end as the hour it opens', '2026-10-12T09:59:59.999Z', 'hour', 'datetime:2026-10-12T10:00:00.000Z'],
    ['leaves a mid-day instant on its own date', '2026-10-12T09:30:00.000Z', 'day', 'date:2026-10-12T09:30:00.000Z'],
    ['leaves a mid-hour instant in its own hour', '2026-10-12T09:30:00.000Z', 'hour', 'datetime:2026-10-12T09:30:00.000Z'],
  ])('%s', (_name, instant, step, expected) => {
    expect(formattedTick(Date.parse(instant), step, formatter)).toBe(expected);
  });

  // The interval bounds of a sprint are exact instants rather than period closes, so rounding to
  // the minute must not carry them into the neighbouring day.
  it('rounds only the seconds away', () => {
    expect(formattedTick(Date.parse('2026-10-12T00:00:00.001Z'), 'day', formatter))
      .toBe('date:2026-10-12T00:00:00.000Z');
  });
});

describe('timeChartOptions', () => {
  it('lets the chart fill its container and paints it in the theme colours', () => {
    const options = buildOptions();

    expect(options.maintainAspectRatio).toBe(false);
    expect(options.color).toBe(FONT_COLOR);
    expect(options.scales.x.ticks.color).toBe(FONT_COLOR);
    expect(options.scales.x.border.color).toBe(FONT_COLOR);
    expect(options.scales.x.grid.color).toBe(GRID_COLOR);
    expect(options.scales.y.ticks.color).toBe(FONT_COLOR);
    expect(options.scales.y.border.color).toBe(FONT_COLOR);
    expect(options.scales.y.grid.color).toBe(GRID_COLOR);
    expect(options.scales.y.title.color).toBe(FONT_COLOR);
  });

  it('describes the time axis with the zone, the day unit and the caller range', () => {
    const { x } = buildOptions().scales;

    expect(x).toMatchObject({
      type: 'time',
      min: RANGE_MIN,
      max: RANGE_MAX,
      adapters: { date: { zone: ZONE } },
      time: { unit: 'day' },
    });
  });

  // The bands plugin is told the same zone, and the two stop agreeing about where a day ends as
  // soon as this does not reach the axis.
  it('places the axis in the zone it was given', () => {
    expect(buildOptions({ zone: 'Asia/Kolkata' }).scales.x.adapters.date.zone).toBe('Asia/Kolkata');
  });

  it('leaves the axis unbounded when no range is given', () => {
    const { x } = buildOptions({ range: {} }).scales;

    expect(x.min).toBeUndefined();
    expect(x.max).toBeUndefined();
  });

  it.each<[string, string|number]>([
    ['a timestamp', RANGE_MIN],
    ['the same instant as a string', String(RANGE_MIN)],
  ])('names a tick through formatDate given %s', (_name, value) => {
    const formatDate = vi.fn((iso:string) => `dated:${iso}`);
    const { ticks } = buildOptions({ formatDate }).scales.x;

    expect(ticks.callback(value)).toBe('dated:2026-10-12T00:00:00.000Z');
    expect(formatDate).toHaveBeenCalledTimes(1);
    expect(formatDate).toHaveBeenCalledWith('2026-10-12T00:00:00.000Z');
  });

  it('draws the value axis with the caller title, whole units and its suggested maximum', () => {
    const { y } = buildOptions({ yTitle: 'Work packages', suggestedMax: 34 }).scales;

    expect(y.title).toEqual({ display: true, text: 'Work packages', color: FONT_COLOR });
    expect(y.beginAtZero).toBe(true);
    expect(y.ticks.precision).toBe(0);
    expect(y.suggestedMax).toBe(34);
  });

  it.each<[string, number|undefined]>([
    ['a number', SUGGESTED_MAX],
    ['zero', 0],
    ['nothing at all', undefined],
  ])('passes %s as the suggested maximum', (_name, suggestedMax) => {
    expect(buildOptions({ suggestedMax }).scales.y.suggestedMax).toBe(suggestedMax);
  });
});

describe('getCSSVariable', () => {
  // The browser strips the whitespace around a custom property before the value is ever handed
  // over, so the padding a theme could leave there is only reachable by stubbing what is read.
  it('reads the property off the body and hands it back trimmed', () => {
    const getPropertyValue = vi.fn(() => ` ${FONT_COLOR}\n`);
    const computedStyle = vi.spyOn(window, 'getComputedStyle')
      .mockReturnValue({ getPropertyValue } as unknown as CSSStyleDeclaration);

    expect(getCSSVariable(FONT_VARIABLE)).toBe(FONT_COLOR);
    expect(computedStyle).toHaveBeenCalledWith(document.body);
    expect(getPropertyValue).toHaveBeenCalledWith(FONT_VARIABLE);
  });

  // The body is where the theme declares its custom properties, so a real chart finds them there.
  it.each<[string, string|undefined]>([
    ['without a fallback', undefined],
    ['with a fallback of its own', 'rgb(9, 9, 9)'],
  ])('returns the theme value given %s', (_name, fallback) => {
    expect(getCSSVariable(FONT_VARIABLE, fallback)).toBe(FONT_COLOR);
  });

  it.each<[string, string|undefined, string]>([
    ['the fallback it was given', 'rgb(7, 8, 9)', 'rgb(7, 8, 9)'],
    ['an empty string when there is none', undefined, ''],
  ])('returns %s for a property the theme leaves unset', (_name, fallback, expected) => {
    expect(getCSSVariable(UNSET_VARIABLE, fallback)).toBe(expected);
  });
});

describe('module surface', () => {
  // Anything else appearing here is either a helper the charts did not ask for or an import that
  // dragged a framework into a directory of plain chart helpers.
  it('exposes exactly the three helpers its charts use', () => {
    expect(Object.keys(timeChartModule).sort()).toEqual(['formattedTick', 'getCSSVariable', 'timeChartOptions']);
  });

  it('reaches no network while it builds options and names ticks', () => {
    const fetchSpy = vi.spyOn(window, 'fetch');

    buildOptions();
    formattedTick(RANGE_MIN, 'day', formatter);

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
