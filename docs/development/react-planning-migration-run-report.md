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
| Team Planner | `modules/team_planner/app/views/team_planner/team_planner/show.html.erb:4` | `op-react-team-planner-view` via `react_component_tag`, `data-controller="react--team-planner"` — switched; the examples still failing against the React view are listed in its own section below |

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


## Calendar end-to-end spec (`modules/calendar/spec/features/react_calendar_end_to_end_spec.rb`)

Created at head `77e72a2e46e`. One file, 223 lines, `:js, :selenium` (the page object's real-browser drag and resize
need Selenium's `action`), `with_settings: { start_of_week: 1 }`. It is the calendar engine's only new spec and no
existing calendar spec was edited.

| Example | Description as written |
|---|---|
| A | `renders the React calendar element for the saved query` |
| B | `drags a weekend-spanning work package and persists the new dates` |
| C | `resizes the end date and persists it` |
| D | `opens the Rails split view inside the turbo frame without leaving the calendar` |

Every example ends with `expect_no_csp_violation`.

### Dates asserted, and the baseline they came from

The work package spans Friday → Sunday of the week containing today (`Date.current.beginning_of_week(:monday)`), so
the bar's middle day is Saturday.

| Example | Target | Asserted | Baseline |
|---|---|---|---|
| B (drag) | Tuesday | `start_date == target - 1.day` (Monday), `due_date == target + 1.day` (Wednesday), span length unchanged | `calendar_user_interaction_spec.rb:82-92`, "The date is being dragged in the middle section" |
| C (resize end) | Friday | `due_date == target`, `start_date == current_start` | `calendar_user_interaction_spec.rb:56-67`, run with a working-day target |

Both examples also reload the page, re-arm the CSP probe, await the calendar again and assert the event still renders
and the stored record still carries the same dates.

### Values the report needs

| Value | Observed |
|---|---|
| `data-query-id` attribute | JSON-quoted id, e.g. `"65"` — compared against `saved_query.id.to_s.to_json`, never the bare id |
| `data-controller` | `react--calendar` |
| `class` | contains `op-react-component` |
| Body class added on connect | `router--calendar` |
| CSP violations recorded by the probe (4 examples) | 0 |
| CSP console errors recorded by the probe (4 examples) | 0 |
| `spec_edits` for the calendar engine | none — no existing calendar spec was changed |

The probe arms a `securitypolicyviolation` listener and wraps `console.error` from Ruby after the page loads, so a
violation raised during the initial document parse is invisible to it. Those are covered by comparing the
`Content-Security-Policy` response header before and after the switch (`spec/support/csp_helper.rb#parse_csp`), not by
this spec.

### Two instructions in the file's brief that the baseline contradicted

1. **`calendar.expect_title(saved_query.name)` was replaced** with a local `expect_toolbar_titled(name)` helper.
   `Pages::Calendar#expect_title` asserts `.editable-toolbar-title--fixed`, and that branch is not stable for this
   context's user: the page renders `.editable-toolbar-title--input` (value `Calendar query 1`) at the moment of the
   assertion and `.editable-toolbar-title--fixed` (text `Calendar query 1`) once the query document arrives, because
   editability is decided by the query's own `update` action — the same decision the Angular page makes from
   `query updateImmediately` at `partitioned-query-space-page.component.ts:237`. Observed failure of the prescribed
   form: `expected to find css ".editable-toolbar-title--fixed" but there were no matches`. The helper asserts the
   same intent — the toolbar titles the page with the stored query's name — from whichever branch is rendered.
2. **The resize target is Friday, not Saturday.** Saturday is a non-working day in this context
   (`week_with_saturday_and_sunday_as_weekend`), and the work package contract refuses it: the resize path answered
   `This work package cannot start/finish on a non-working day.`, so the prescribed `due_date == saturday` can never
   hold. Friday is a working day inside the same week and inside the rendered grid.

### This clone's precompiled assets, and the 19 failures recorded above

The failures recorded in the previous section were measured in a clone whose `public/assets/frontend/styles-*.css`
predated the React calendar's layout rules. `frontend/src/global_styles/content/modules/_calendar.sass` gives
`op-react-calendar-view` `display: block; height: 100%` and its mount `<div>` a height, and without that sheet the
month grid measured zero height: `.fc-day[data-date]` cells and `.fc-event` existed but sat inside a zero-height
`.fc-scroller`, so every visibility-filtered selector failed. After `CI=true npm -C frontend run build` and
`DATABASE_URL=nulldb://db bin/rails assets:precompile` in this clone (`styles-N3A3472O.css` now contains the rules),
the module suite reads:

| Run | Result |
|---|---|
| `RAILS_ENV=test bundle exec rspec modules/calendar/spec --seed 12345` (React tag, rebuilt assets) | **116 examples, 1 failure** |
| The same suite as recorded above, before the rebuild | 112 examples, 20 failures |

The four new examples pass. The one remaining failure is `query_handling_spec.rb:128`
(`expected to find visible css ".badge" with text "2" ... Also found "1"`): the chrome derives the filter badge from
the URL's `query_props` only, so a stored query's own filters are not counted. That is the filter-badge gap this
report already lists, it sits in `frontend/src/react/planning/chrome/FilterButton.tsx`, and it is unaffected by a spec
file. The other 18 previously listed failures pass once the stylesheet is present, so they were assets, not parity
gaps.

### Gates run for this file

| Check | Result |
|---|---|
| `bundle exec rubocop modules/calendar/spec/features/react_calendar_end_to_end_spec.rb` | no offenses detected |
| `bundle exec rspec <file> --dry-run` | 4 examples, 0 failures |
| `bundle exec rspec <file> --seed 12345` | 4 examples, 0 failures |
| `git diff --name-status modules/calendar` | empty — the view switch is committed at `77e72a2e46e`; this spec is the only path this lane adds (`git status --short modules/calendar` → `?? modules/calendar/spec/features/react_calendar_end_to_end_spec.rb`) |
| `git diff --stat modules/calendar/spec/features` | empty — the 11 sibling specs are untouched |
| `grep -rn "opce-calendar-view" modules/calendar/spec` | one hit: line 67, `expect(page).to have_no_css("opce-calendar-view")`, the negative assertion that the Angular tag is gone. No spec drives the Angular element |
| lines over 130 characters | none |

## Team Planner emit site (`modules/team_planner/app/views/team_planner/team_planner/show.html.erb`)

Line 4 changed, and nothing else in the template:

| | |
|---|---|
| before | `<%= angular_component_tag "opce-team-planner-view" %>` |
| after | `<%= react_component_tag "op-react-team-planner-view", controls: "react--team-planner" %>` |

`react_component_tag` (`app/helpers/angular_helper.rb:57`) requires `controls:` and appends `op-react-component`;
the planner takes no inputs, so no `inputs:` is passed and the element's own tag carries
`data-controller="react--team-planner"` as its only `data-*` attribute — the three assertions at
`react_team_planner_end_to_end_spec.rb:117-121`. `bundle exec erb_lint <file>` — "No errors were found in ERB files".

### The add-assignee search

`frontend/src/react/planning/team-planner/AddAssignee.tsx` searched the `users` resource, whose endpoint is
admin-only, so a project member's search answered `403` and the lane's panel stayed empty. It now searches
`principals` — the resource the replaced Angular component searched
(`add-assignee.component.ts:62-82`) — with the `member` filter the pane composes, and reads its candidate page
itself at `pageSize=-1`, so a member sees the project's members before typing anything. `AddAssignee.spec.ts`
asserts `data-resource="principals"` and the request the component issues.

### React parity gaps found by running the suite, and where each was fixed

| Gap | File | What changed |
|---|---|---|
| The timeline filled the box it measured at mount, drew every lane to that height and then scrolled, so cards sat under the sticky toolbar and no drag started | `team-planner/plannerOptions.ts` | `height: 'auto'`, the option the replaced planner passed (`op-work-packages-calendar.service.ts:377`) |
| The card's style sheet is an Angular `styleUrl`, so the card was unstyled: its actions row was not taken out of the flow | `global_styles/content/modules/_team_planner.sass` | The planner's layout and the card's rules, scoped to `op-react-team-planner-view` |
| The card published neither the classes nor the selectors the page objects and the onboarding tour read | `team-planner/Planner.tsx` | `_inline`/`_horizontal`/`_selected` classes, `data-test-selector`, `data-tour-selector`, `role`, `tabindex`, title, `data-qa-selected`, Enter/Space |
| A work package created or edited in the split pane never reached the timeline | `team-planner/TeamPlannerView.tsx` | Invalidate the work package queries on `turbo:frame-load` (`calendar/useSplitViewRefresh`) |
| A conflicting write showed a toast, where the conflict banner is the only place the reload is offered | `work-packages/conflictFlash.ts`, `team-planner/Planner.tsx` | `GET /work_packages/show_conflict_flash_message?scheme=danger` and render its Turbo stream, as `WorkPackageNotificationService` does |
| A card dropped from the add-existing pane sent no `lockVersion` and was answered with `409 UpdateConflict` | `team-planner/AddExistingPane.tsx`, `team-planner/Planner.tsx` | The drag carries the document it drew; the drop writes that version |
| A saved planner opened from the side menu drew no lanes | `team-planner/TeamPlannerView.tsx` | The lane filter is read by the name the API gives it (the `filter` link's segment: `assigned_to_id`), not its translated label |
| A start-edge resize wrote two days | `team-planner/plannerOptions.ts` | The work-week view hides the non-working weekdays; the week start stays FullCalendar's Sunday, as the replaced planner's `ConfigurationService#startOfWeek()` resolved |

### Gates

| Check | Result |
|---|---|
| `CI=true npm -C frontend run typecheck` | exit 0 |
| `npx eslint <changed frontend files>` | exit 0 |
| `CI=true npm -C frontend run build` | exit 0 |
| `DATABASE_URL=nulldb://db bin/rails assets:precompile` | exit 0 |
| `CI=true npm -C frontend test` | 387 files, 5,266 tests, 0 failures |
| `RAILS_ENV=test bundle exec rspec modules/team_planner/spec --seed 12345` | 99 examples, 13 failures: 10 in the chrome-owned filter, settings and project-include controls, one unsatisfiable assertion (below), the work package context menu (below), and `team_planner_remove_event_spec.rb:89`, which passes in isolation |
| `react_team_planner_end_to_end_spec.rb` | its drag, save and reload examples pass; line 112 fails on `expect(page).to have_css(".fc-resource", count: 2)`, which the library cannot satisfy — `resource-timeline` puts `fc-resource` on both the datagrid cell and the timeline lane of every resource, so two lanes answer 4 (measured: `"Bernd Bobbit38", "Bob Bobbit37", "", ""`) |
| `team_planner_context_menu_spec.rb:68` | a right-click on a card opens no menu: the replaced card opened an Angular `WorkPackageViewContextMenu` through the context-menu service, and nothing in the React tree raises one — `calendar/FullCalendarView.tsx:110-118` records the same deliberate omission for the calendar |
