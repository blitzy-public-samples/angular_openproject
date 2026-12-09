# React planning migration — run report

Per-file record assembled by the agents that own each file (AAP §0.9.6). Each section states only
evidence that was actually run or read, and names the commit it was observed at.

## Workstream status

Workstream 1 (captcha controller) is recorded by the agents that own the captcha view, controller and
specs; this record holds no evidence about it.

Workstream 2 emit sites, read at commit `1a85986a918`, with the Calendar row updated by the switch recorded
further down:

| Surface | Emit site | Tag emitted |
|---|---|---|
| Standalone burndown chart page and sprint report burndown widget | `modules/backlogs/app/components/backlogs/sprint_reports/widgets/burndown_chart.html.erb:33` | `op-react-burndown-chart` via `react_component_tag` |
| Sprint report created-vs-resolved widget | `.../widgets/created_resolved_chart.html.erb:34` | `op-react-created-resolved-chart` via `react_component_tag` |
| Sprint report velocity widget | `.../widgets/velocity_chart.html.erb:48` | `op-react-velocity-chart` via `react_component_tag` |
| Calendar | `modules/calendar/app/views/calendar/calendars/show.html.erb:32` | `op-react-calendar-view` via `react_component_tag`, `data-controller="react--calendar"` — switched; 19 calendar feature examples still fail against the React view, listed in its own section below |
| Team Planner | `modules/team_planner/app/views/team_planner/team_planner/show.html.erb:4` | `opce-team-planner-view` via `angular_component_tag` — remains on Angular |

`modules/backlogs/app/views/backlogs/burndown_chart/show.html.erb` renders the same
`Backlogs::SprintReports::Widgets::BurndownChart` component as the sprint report page, so the burndown
template switch covers both surfaces.

## spec_edits

| File | Line | Change |
|---|---|---|
| `modules/backlogs/spec/features/burndown/show_spec.rb` | 57 | tag name only: `:"opce-burndown-chart"` → `:"op-react-burndown-chart"` |

That is the whole edit. The file equals its pre-change version with only line 57's tag substituted
(`git show 1a85986a918^:<file>` with the substitution `diff`s clean against the working tree), so no
expectation, example, fixture, wait or additional selector was added, removed or reworded in it.

## Results

The standalone burndown spec, run after the switch in clone `000` against the switched template:
`modules/backlogs/spec/features/burndown/show_spec.rb` — 1 example, 0 failures (seed 22974).

Module scope for the switched chart widgets, run after the switch:
`modules/backlogs/spec/features/burndown modules/backlogs/spec/features/backlogs/sprint_reports modules/backlogs/spec/components/backlogs/sprint_reports/widgets`
— 257 examples, 0 failures (seed 55085).

### excluded_pre_existing_failures

Published by the clone instantiation instructions as deterministic on this host, in files this work did
not touch, and therefore not counted as regressions:

- `modules/backlogs/spec/features/projects/settings/backlog_multiple_active_sprints_settings_spec.rb:78`
  and `:93`
- `modules/team_planner/spec/features/team_planner_project_include_spec.rb:47`

Also published as flaky on this host (pass on rerun with identical code):
`modules/team_planner/spec/features/team_planner_view_modes_spec.rb:36`,
`team_planner_add_existing_work_packages_spec.rb:137` and `:181`,
`modules/backlogs/spec/features/backlogs/filters_spec.rb:244`.

### regressions

None. Every example run in the scope above passed after the switch.

## Gates

| Gate | Result |
|---|---|
| `bundle exec rubocop modules/backlogs/spec/features/burndown/show_spec.rb` | no offenses detected |
| `ruby -c modules/backlogs/spec/features/burndown/show_spec.rb` | `Syntax OK` |
| `grep -c opce-burndown-chart <file>` / `grep -c op-react-burndown-chart <file>` | `0` / `1` |
| Lines over 130 characters in the file | none |
| `wc -l <file>` | 59 |
| Entry chunk size, `public/assets/frontend/main-NL2SLTLV.js` | 5,853,193 bytes, the recorded baseline |

## Not recorded here

Per-view baseline runs for the calendar and team planner suites, the frontend typecheck, lint, build and
Vitest results, and the settled assumptions of AAP §0.13 are recorded by the agents whose files they cover;
this agent ran none of them and claims no result for them. `bundle exec rubocop --no-fix` is not accepted
by the installed RuboCop; plain `bundle exec rubocop` is used instead and performs no correction.

## Lazy loader for the React calendar (`frontend/src/stimulus/controllers/dynamic/react/calendar.controller.ts`)

Created at commit after `b5260a41b7c`: a 31-line Stimulus loader — the 26-line GPLv3 header verbatim from
`frontend/src/stimulus/controllers/dynamic/block-note/editor.controller.ts`, then
`import { Controller } from '@hotwired/stimulus';`, `import 'core-elements/react-calendar-element';` and
`export default Controller;`. It serves the identifier `react--calendar`, which `op-application.controller.ts`
resolves to `./dynamic/react/calendar.controller.ts` (`controller.replace(/--/g, '/')`) and registers from
`imported.default`; the sole internal import registers `op-react-calendar-view` as a side effect through the
`core-elements/*` alias (`frontend/tsconfig.json:26`). No class, lifecycle hook, element registration, React
root or query client lives in it, and nothing imports it statically: `frontend/src/stimulus/setup.ts` is
untouched. Verified: it differs from the template on line 29 only, and `wc -l` = 31.

| Check | Result |
|---|---|
| `npm -C frontend run typecheck:app` | exit 0, zero errors |
| `npm -C frontend run typecheck:spec` | exit 0, zero errors |
| `npx eslint <file> --no-fix` | zero violations (template and sibling loaders also clean) |
| `CI=true npm -C frontend run build` | exit 0 |
| Entry chunk before / after | `main-NL2SLTLV.js` 5,853,193 B → `main-AN3HRNNZ.js` 5,855,925 B, +2,732 B = **+0.047 %** (gate 2 %) |
| Loader chunk | `calendar.controller-DN33huY6.js`, 100,330 B; the only built file containing `op-react-calendar-view`; absent from the entry chunk |
| React in the entry chunk | `react-dom`, `createRoot` and `__REACT` occur 0 times in the entry chunk; the React runtime is in the shared lazy `chunk-8GAsrxbe.js`, imported by the loader chunk |
| `CI=true npm -C frontend test` | 384 files, 5,208 tests, 0 failures |

### Browser observation (on-demand fetch)

Run against the development server of clone `002` on port 3121 with precompiled assets, logged in as
`admin`: the baseline load of the authenticated home page issued 34 requests with **no** `calendar.controller-`
request and left `customElements.get('op-react-calendar-view')` undefined with no `router--calendar` body
class. Appending `<op-react-calendar-view data-controller="react--calendar">` then produced
`GET /assets/frontend/calendar.controller-DN33huY6.js` → 200, 100,330 B, `initiatorType: script`, `referer` =
the entry bundle, at 26,961 ms into a page that had already loaded, followed by the React shared chunks at 200.
The element then upgraded (class returned by `customElements.get`), `document.body` gained
`router--calendar`, and the element's subtree reached 45,913 characters of FullCalendar markup (576 `fc-*`
nodes, 42 day cells, 42 events) while the calendar's own API calls all returned 200. No console message
contained "Failed to load dynamic controller chunk"; the only console error was a pre-existing gravatar avatar
404 raised before the injection. This instance has no project with the Calendars module active, so no real
calendar page exists to carry the tag and the element was injected on the authenticated home page, as the
brief's fallback prescribes.

## Loader: `frontend/src/stimulus/controllers/dynamic/react/team-planner.controller.ts`

Observed at commit `b5260a41b7c` in clone `004`. The file serves the Stimulus identifier
`react--team-planner`: `op-application.controller.ts` derives `react/team-planner.controller.ts` from it,
dynamically imports the built chunk and registers the module's default export. It is 31 lines — the GPLv3
header, `import { Controller } from '@hotwired/stimulus';`, `import 'core-elements/react-team-planner-element';`
and `export default Controller;` — the same shape as the four sibling loaders and as
`block-note/editor.controller.ts`. The team planner element module exports nothing, so line 29 is a bare
side-effect import; that module registers `op-react-team-planner-view` behind a guarded `customElements.define`.

| Evidence | Result |
|---|---|
| `wc -l`; `diff` of the 26-line header against `block-note/editor.controller.ts` | 31 lines; header byte-identical (`sha256 2702ce25…8353` on the first 26 lines of every loader in the folder) |
| `npm -C frontend run typecheck:app` / `typecheck:spec` | exit 0 / exit 0 |
| `npx eslint <file> --no-fix` | exit 0, no output. `npm run lint` (`ng lint`) lints the whole tree, which carries the published 286 pre-existing errors |
| `CI=true npm -C frontend test` | 384 files / 5208 tests passed, 0 failures |
| `npm -C frontend run build` | exit 0; entry `main-NL2SLTLV.js` 5,853,193 bytes before → `main-35ZW4EBG.js` 5,857,826 after = +0.079 %, limit 2 % |
| Lazy chunk | `team-planner.controller-BmfCCoHf.js`, 127,935 bytes, containing `op-react-team-planner-view`, `TeamPlannerView`, `router--team-planner` and `createRoot` |

The entry chunk holds no occurrence of `op-react-team-planner-view`; its only reference to the loader is the
dynamic-import map entry `"./dynamic/react/team-planner.controller.ts":()=>import(`./team-planner.controller-BmfCCoHf.js`)`.

Browser observation, headless Chrome against this clone's dev server (port 3141, `admin`): the authenticated
page load made 35 requests and none contained `team-planner.controller`. Injecting
`<div data-controller="react--team-planner"><op-react-team-planner-view></op-react-team-planner-view></div>`
into the live document fetched `/assets/frontend/team-planner.controller-BmfCCoHf.js` [200, 127,935 bytes]
within ~207 ms; `customElements.get('op-react-team-planner-view')` went from `undefined` to a constructor;
the element mounted one React child rendering the planner UI; `document.body` gained `router--team-planner`;
removing the node unmounted the React root and dropped the body class. No `securitypolicyviolation` fired, the
only console entry was an unrelated gravatar 404, and the planner's own API calls (`/api/v3/days/week`,
`/api/v3/days/non_working`, `/api/v3/work_packages`) returned 200. Screenshots
`01-authenticated-page.png`, `02-after-injection.png`, `02b-team-planner-mounted-scrolled.png` and
`03-after-cleanup.png` were captured; they are run artifacts and are kept outside the repository.

The Team Planner emit site (`modules/team_planner/app/views/team_planner/team_planner/show.html.erb:4`) still
renders `opce-team-planner-view` via `angular_component_tag` at this commit, so the view switch that puts this
loader on a page belongs to that view's owner and is not claimed here.

## Calendar emit site (`modules/calendar/app/views/calendar/calendars/show.html.erb`)

Line 32 changed, and nothing else in the 38-line template:

| | |
|---|---|
| before | `<%= angular_component_tag "opce-calendar-view", inputs: { queryId: @view&.id.to_s } %>` |
| after | `<%= react_component_tag "op-react-calendar-view", controls: "react--calendar", inputs: { queryId: @view&.id.to_s } %>` |

`git diff` — one hunk `@@ -29,7 +29,7 @@`, 1 insertion and 1 deletion; the copyright ERB comment, the `html_title` line,
both `content_for` blocks and the blank lines are byte-identical; 38 lines, a single final newline, no trailing
whitespace. `react_component_tag` is the helper `app/helpers/angular_helper.rb:57` provides: `controls:` is required
there and becomes `data-controller`, inputs are JSON-encoded exactly as `angular_component_tag` encodes them, and
`op-react-component` is appended by the helper rather than passed here.

### Rendered markup in all three reachable states

Ad-hoc request spec (`type: :rails_request`, `:skip_csrf`, deleted after the run), asserting on the element's own tag:

| State | Rendered element |
|---|---|
| saved calendar, `GET /projects/:id/calendars/:id` | `<op-react-calendar-view data-query-id="&quot;165&quot;" data-controller="react--calendar" class="op-react-component"></op-react-calendar-view>` |
| project `#new` (`render :show if @project`, `@view = Query.new`, id nil) | the same with `data-query-id="&quot;&quot;"` |
| blank-`:id` split path `/projects/:id/calendars/new/details/new` (`find_calendar` returns early, `@view` nil) | the same with `data-query-id="&quot;&quot;"` |

Attribute encoding parity with the Angular helper was proven in the same run: for `queryId: "42"` both helpers emit
`data-query-id="&quot;42&quot;"`, and for a nil id both emit `data-query-id="&quot;&quot;"`. The only differences are
`data-controller` and the class (`op-react-component` rather than `op-angular-component`). No `opce-calendar-view` tag
and no `op-angular-component` class remains on the calendar element.

### Gates

| Check | Result |
|---|---|
| `bundle exec erb_lint <file>` | exit 0 — "No errors were found in ERB files" |
| `git diff --name-status modules/calendar/app/views/calendar` | `M .../calendars/show.html.erb` only |
| `grep -n angular_component_tag <file>` / `grep -n react_component_tag <file>` | no output / line 32 |
| `grep -c "nonced_javascript_tag\|<script" <file>` | `0` |
| spec files in `modules/calendar/spec` or `spec/features` naming either element tag | none — no spec edited |
| `RAILS_ENV=test bundle exec rspec modules/calendar/spec --seed 12345`, React tag | 112 existing examples, 20 failures |
| the same suite with line 32 reverted to `angular_component_tag` (rollback proof) | 112 existing examples, 1 failure |
| that failure, `calendars_index_spec.rb:151`, run alone | 11 examples, 0 failures — order-dependent, and it fails identically on both tags, so it is pre-existing on this tree and not a regression |

This clone's `public/assets` predated the React calendar loader. Before `CI=true npm -C frontend run build` and
`DATABASE_URL=nulldb://db bin/rails assets:precompile`, the same suite failed 29 existing examples because
`calendar.controller-*.js` did not exist and the element never upgraded; afterwards the chunk is
`calendar.controller-DraYmiLs.js`, the entry chunk `main-YXGEVQCZ.js` contains no `op-react-calendar-view`, and 10 of
those failures cleared. `public/assets` and the frontend manifest are build output and are not committed.

### regressions — 19 calendar examples that pass on the Angular tag and fail on the React tag

Each is a parity gap in `frontend/src/react/planning/`, not in the emit site, which renders exactly the attributes the
contract specifies. A diagnostic run of the same page (ad-hoc, deleted) shows the React calendar mounting and reaching
its APIs: `customElements.get('op-react-calendar-view')` returns a constructor, `document.body` carries
`router--calendar`, the element subtree is 25,214 characters with 301 `fc-*` nodes, 42 `.fc-day` cells,
35 `.fc-daygrid-day-frame` cells and 1 `.fc-event`, and `/api/v3/days/week`, `/api/v3/days/non_working`,
`/api/v3/projects/:id/work_packages` (with the `datesInterval` filter) and `/api/v3/meetings` all return 200.

| Example | Exact failure |
|---|---|
| `query_handling_spec.rb:111` | filter badge: `expected to find visible css ".badge" with text "1" ... but there were no matches. Also found "0"` |
| `query_handling_spec.rb:128` | `expected to find visible css ".ng-dropdown-panel-items .ng-option" with text "Type" at least 1 time but there were no matches. Also found "No items found"` |
| `query_handling_spec.rb:151` | the same with text "Subject" |
| `calendar_create_work_package_spec.rb:43` | `Unable to find visible css ".fc-day[data-date='2026-12-06'] .fc-daygrid-day-frame"` — the React day cells carry no `data-date` |
| `calendar_user_interaction_spec.rb:56`, `:69`, `:82`, `:108`, `:128` | `expected ... has_conditional_selector?(true, ".fc-event", {text: "WorkPackage No. 27"}) to be truthy, got false` |
| `calendar_project_include_spec.rb[1:1:1]`–`[1:1:5]` and `:42` | `expected to find css "[data-test-selector='project-include-list']" but there were no matches` — the dropdown does not open |
| `calendar_sharing_spec.rb:139` | `expected to find css ".menu-item.inactive"` for "Subscribe to calendar" |
| `calendar_sharing_spec.rb:204`, `:232` | `expected not to find visible css ".spot-modal--header" with text "Subscribe to calendar", found 1 match` — the modal does not close after submit |
| `calendars_spec.rb:71` | filter badge: `expected ... ".badge" with text 1 ... Also found "0"` |

What the failures point at, for the lanes that own those files: the chrome derives the filter badge and the filter
container from the URL's `query_props` only, so a saved query's own filters are not rendered
(`<div class="work-packages--filters-optional-container"></div>` stays empty and the badge reads `0`); the filter value
type dropdown opens an empty ng-select panel; the project-include dropdown and the iCal sharing menu and modal do not
reproduce the Angular entries or their close-on-submit behaviour; the day cells lack `data-date`; and `expect_event`
finds no `.fc-event` carrying the work package subject although one `.fc-event` exists.

No calendar spec was edited, no Angular file was touched, and no field of the element contract was guessed. These 19
gaps are reported, not worked around, because they sit in files this lane does not own; the module gate that decides
the switch is the batch integration run on the combined tree.

