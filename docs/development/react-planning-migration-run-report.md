# React planning views migration — run report

Two workstreams were validated on this tree: the captcha challenge page's three inline script blocks became one
lazily loaded Stimulus controller, and five Angular custom elements behind five Rails views became five React
custom elements while the Angular originals stayed registered. Workstream 1 is `complete` and all five views are
`switched`. The workstream-2 suite ends with 3097 examples and 2 failures on the switched tree, both failures
published as pre-existing by this environment before any edit; the same suite on the pre-change tree ends with
3090 examples and 3 failures, all three from that same published list, so no example regressed. Sections 1 to 5
carry the captures, section 6 the remainders.

## Run metadata

| Field | Value |
|---|---|
| Reported at | `Thu Dec 10 03:39:08 UTC 2026` from `date -u`; the captures below were taken in the two hours after it |
| Branch | `blitzy-05b2dd59-5960-4ec8-b811-71f3ebc08ea5` |
| Commit | `ceb9c52c1563572467ee3728209863f431bc5217` |
| Ruby | `ruby 4.0.9 (2026-10-23 revision 3e93b23afc) +PRISM [x86_64-linux]` |
| Bundler | `4.0.21` |
| Node | `v24.22.1` |
| npm | `11.19.1` |
| Pre-change reference commit | `084d8d62645`, the parent of `d11c1cc6761`, the first migration commit |

The five view switches are committed at `77e72a2e46e` (calendar), `ceb9c52c156` (Team Planner), `1a85986a918`
(burndown and created-vs-resolved) and `9bed605c26e` (velocity). The captcha view changed at `d11c1cc6761` and
again at `aa45b98f855`. Every figure in this report was produced by a command run on the commit above or on a
worktree of the pre-change commit described in section 5, except where a row names
`git show 084d8d62645:<path>` as its source.

## 1. Per-workstream status

All five view switches carry the same shape: the Rails view emits the React element through
`react_component_tag`, the element is pulled in by a Stimulus loader named in the element's only
`data-controller` attribute, and the view's own baseline spec files pass against that element.

| Element | Rails emit site | Status | The check that decided it |
|---|---|---|---|
| `op-react-calendar-view` | `…/calendars/show.html.erb:32` | `switched` | 48 ex, 0 fail |
| `op-react-team-planner-view` | `…/team_planner/show.html.erb:4` | `switched` | 62 ex, 0 fail |
| `op-react-burndown-chart` | `…/widgets/burndown_chart.html.erb:33` | `switched` | 10 + 3 + 1 ex, 0 fail |
| `op-react-created-resolved-chart` | `…/widgets/created_resolved_chart.html.erb:34` | `switched` | 9 + 2 ex, 0 fail |
| `op-react-velocity-chart` | `…/widgets/velocity_chart.html.erb:48` | `switched` | 19 + 3 ex, 0 fail |

The emit sites, in full, are `modules/calendar/app/views/calendar/calendars/show.html.erb` and
`modules/team_planner/app/views/team_planner/team_planner/show.html.erb`, plus the three templates under
`modules/backlogs/app/components/backlogs/sprint_reports/widgets/`. The commands behind the check column are
`RAILS_ENV=test bundle exec rspec modules/calendar/spec` (48 examples) and `… modules/team_planner/spec` (62
examples), each run at seed 51187 and recorded in section 5; the three chart rows are the per-file counts of the
same run — `burndown_chart_spec.rb` 10 with `burndown_chart_widget_spec.rb` 3 and `burndown/show_spec.rb` 1,
`created_resolved_chart_spec.rb` 9 with its widget spec 2, `velocity_chart_spec.rb` 19 with its widget spec 3. The
4, 2 and 1 extra examples the calendar, planner and sprint-report module counts carry over their baselines are the
three new end-to-end specs.

Workstream 1 is `complete`. The view now contains no `nonced_javascript_tag` block:
`grep -c nonced_javascript_tag modules/recaptcha/app/views/recaptcha/request/perform.html.erb` returns `0`,
against `3` on `git show 084d8d62645:<same path>`. The three nonce consumers the migration had to keep are all
still there — `recaptcha_tags(… nonce: content_security_policy_nonce, callback: "submitRecaptchaForm", …)` at
lines 35-39, `recaptcha_v3 action: "login", nonce: …, callback: "submitRecaptchaForm"` at 42-45, and the nonced
Turnstile `api.js?onload=onloadTurnstileCallback` include at 55-58. `bundle exec rspec modules/recaptcha/spec`
ran 37 examples with 0 failures (seed 30544): `admin_controller_spec.rb` 4, `request_controller_spec.rb` 5,
`request_perform_spec.rb` 20, `features/recaptcha_perform_spec.rb` 8. The two controller specs that existed
before the change are unedited:
`git diff --name-status 084d8d62645 -- modules/recaptcha/spec/controllers/request_controller_spec.rb
modules/recaptcha/spec/controllers/admin_controller_spec.rb` is empty.

No view reappears in section 6 as remaining on Angular, and no view was shipped half-switched: each switched
view's chrome and its calendar, planner or chart body come from the React tree, whose imports
`git diff --name-status 084d8d62645 -- frontend/src/app/features/calendar frontend/src/app/features/team-planner
frontend/src/app/features/backlogs frontend/src/app/app.module.ts` shows untouched.

## 2. Baseline record

The baseline is `RAILS_ENV=test bundle exec rspec modules/calendar/spec modules/team_planner/spec
modules/backlogs/spec`, run at seed 57656 with `--format json --out` captured outside the repository.

It ran on the pre-change state of everything the migration touches, which was restored in the working tree for
the run and reverted afterwards: the five emit sites back to their `angular_component_tag` lines, the eight
edited spec files back to their `opce-*` tag names, and the three new end-to-end specs moved aside so that the
tree held no assertion about a React element. The capture taken at the moment of the run
(`git status --porcelain`, `git diff --name-status`) lists exactly the 13 modified paths and the 3 removals and
nothing else; `git diff --stat` for the five views reads `5 files changed, 5 insertions(+), 14 deletions(-)`, the
deletions being the multi-line `react_component_tag` calls collapsing back to one line each.

A first attempt that reverted only the five views produced 3097 examples and 43 failures, every one of them a
tag mismatch from a spec that already names `op-react-*`. That run is not the baseline; it is why the baseline
requires the specs to move with the views.

### Calendar features (`modules/calendar/spec/features/`)

| Spec file | Examples | Passed | Failed | Notes |
|---|---|---|---|---|
| `calendar_create_work_package_spec.rb` | 1 | 1 | 0 | |
| `calendar_dates_spec.rb` | 2 | 2 | 0 | |
| `calendar_project_include_spec.rb` | 1 | 1 | 0 | |
| `calendar_sharing_spec.rb` | 9 | 9 | 0 | |
| `calendar_user_interaction_spec.rb` | 5 | 5 | 0 | drag and resize write path |
| `calendar_widget_spec.rb` | 5 | 5 | 0 | |
| `calendars_global_create_spec.rb` | 5 | 5 | 0 | |
| `calendars_index_spec.rb` | 11 | 11 | 0 | |
| `calendars_spec.rb` | 2 | 2 | 0 | |
| `query_handling_spec.rb` | 3 | 3 | 0 | |
| `shared_context.rb` | 0 | 0 | 0 | defines shared context only |
| **total** | **44** | **44** | **0** | 10 files with examples |

### Team Planner features (`modules/team_planner/spec/features/`)

| Spec file | Examples | Passed | Failed | Notes |
|---|---|---|---|---|
| `onboarding/team_planner_onboarding_tour_spec.rb` | 2 | 2 | 0 | |
| `query_handling_spec.rb` | 2 | 2 | 0 | |
| `team_planner_add_existing_work_packages_spec.rb` | 7 | 7 | 0 | |
| `team_planner_context_menu_spec.rb` | 1 | 1 | 0 | |
| `team_planner_create_spec.rb` | 2 | 2 | 0 | |
| `team_planner_dates_spec.rb` | 1 | 1 | 0 | |
| `team_planner_error_handling_spec.rb` | 2 | 2 | 0 | |
| `team_planner_global_create_spec.rb` | 5 | 5 | 0 | |
| `team_planner_index_spec.rb` | 8 | 8 | 0 | |
| `team_planner_menu_spec.rb` | 5 | 5 | 0 | |
| `team_planner_overview_spec.rb` | 9 | 9 | 0 | |
| `team_planner_project_include_spec.rb` | 1 | 0 | 1 | pre-existing, see below |
| `team_planner_remove_event_spec.rb` | 2 | 2 | 0 | |
| `team_planner_spec.rb` | 6 | 6 | 0 | |
| `team_planner_split_view_spec.rb` | 1 | 1 | 0 | |
| `team_planner_subproject_constraints_spec.rb` | 1 | 1 | 0 | |
| `team_planner_upsell_spec.rb` | 1 | 1 | 0 | |
| `team_planner_user_interaction_spec.rb` | 3 | 3 | 0 | |
| `team_planner_view_modes_spec.rb` | 1 | 1 | 0 | published as flaky; passed here |
| `shared_context.rb` | 0 | 0 | 0 | defines shared context only |
| **total** | **60** | **59** | **1** | 19 files with examples |

### Sprint reports features (`modules/backlogs/spec/features/backlogs/sprint_reports/`)

| Spec file | Examples | Passed | Failed | Notes |
|---|---|---|---|---|
| `burndown_chart_widget_spec.rb` | 3 | 3 | 0 | |
| `created_resolved_chart_widget_spec.rb` | 2 | 2 | 0 | |
| `show_spec.rb` | 7 | 7 | 0 | |
| `velocity_chart_widget_spec.rb` | 3 | 3 | 0 | |
| `work_package_graph_widget_spec.rb` | 1 | 1 | 0 | |
| **total** | **16** | **16** | **0** | |

### Standalone burndown page and the chart widget components

| Spec file | Examples | Passed | Failed | Notes |
|---|---|---|---|---|
| `modules/backlogs/spec/features/burndown/show_spec.rb` | 1 | 1 | 0 | same component as the sprint report widget |
| `.../widgets/burndown_chart_spec.rb` | 10 | 10 | 0 | |
| `.../widgets/created_resolved_chart_spec.rb` | 9 | 9 | 0 | |
| `.../widgets/velocity_chart_spec.rb` | 19 | 19 | 0 | |
| `.../widgets/epic_progress/card_spec.rb` | 21 | 21 | 0 | |
| `.../widgets/epic_progress_spec.rb` | 17 | 17 | 0 | |
| `.../widgets/goal_spec.rb` | 4 | 4 | 0 | |
| `.../widgets/shared_table_examples.rb` | 122 | 122 | 0 | shared examples, no examples of its own |
| `.../widgets/work_package_graph_spec.rb` | 3 | 3 | 0 | |
| `.../widgets/work_package_overview_spec.rb` | 35 | 35 | 0 | |
| **total** | **241** | **241** | **0** | |

### excluded_pre_existing_failures

Each entry failed on this tree before any view tag or spec changed, and each is on the list the clone
instantiation instructions publish as deterministic here. None was fixed by this work.

- `modules/team_planner/spec/features/team_planner_project_include_spec.rb:47` — example "Team planner project
  include behaves like has a project include dropdown correctly filters work packages by project"; first failure
  line `expected to find css "body .ng-dropdown-panel .ng-option" at least 1 time but there were no matches`.
  Failed at baseline. It passed in the post-switch run recorded in section 5.
- `modules/backlogs/spec/features/projects/settings/backlog_multiple_active_sprints_settings_spec.rb:78` —
  example "… when sprint sharing is disabled when toggling on enables the setting"; first failure line
  `expected true` from `expect(project.reload.allow_multiple_active_sprints).to be(true)` at line 86.
- `modules/backlogs/spec/features/projects/settings/backlog_multiple_active_sprints_settings_spec.rb:93` —
  example "… when toggling off disables the setting"; first failure line `expected false`.

The environment also publishes four examples as flaky rather than deterministic:
`team_planner_view_modes_spec.rb:36`, `team_planner_add_existing_work_packages_spec.rb:137` and `:181`, and
`backlogs/filters_spec.rb:244`. All four passed at baseline; `filters_spec.rb:244` failed in the discarded
views-only run and passed again on the next run of the same tree, which is the flakiness the environment names.

### regressions

None. No example outside `excluded_pre_existing_failures` failed at baseline, and none failed after the switch
in the run recorded in section 5.

An example in `excluded_pre_existing_failures` that fails again later is not a regression; any example absent
from that list that fails after a switch is one. Pre-existing failures are never fixed by this work: fixing them
would change code outside the plan's scope and would hide whether a switch caused a change.

## 3. spec_edits

Eight spec files were edited, and every edited line is a tag name or a selector string containing one.

| # | Spec file | Line(s) | Edit |
|---|---|---|---|
| 1 | `…/widgets/burndown_chart_spec.rb` | 53, 69, 130 | tag name only |
| 2 | `…/widgets/created_resolved_chart_spec.rb` | 58, 76, 135 | tag name only |
| 3 | `…/widgets/velocity_chart_spec.rb` | 57 | tag name in `at("…")["chart-data"]` |
| 4 | `…/sprint_reports/show_spec.rb` | 109, 110, 119, 120, 121 | tag name in five `[:css, …]` |
| 5 | `…/sprint_reports/burndown_chart_widget_spec.rb` | 61, 62, 81, 101 | tag name, one in a `canvas` selector |
| 6 | `…/sprint_reports/created_resolved_chart_widget_spec.rb` | 62, 78 | tag name only |
| 7 | `…/sprint_reports/velocity_chart_widget_spec.rb` | 87, 96 | tag name in two `canvas` selectors |
| 8 | `…/features/burndown/show_spec.rb` | 57 | tag name only |

The elided prefixes are `modules/backlogs/spec/components/backlogs/sprint_reports` for rows 1-3, where
`…/widgets/` is its `widgets/` folder, and `modules/backlogs/spec/features/backlogs` for rows 4-7. Row 8 is
`modules/backlogs/spec/features/burndown/show_spec.rb` in full.

The count is eight. The diff of those eight files against `084d8d62645`, with the new end-to-end spec named below
excluded from the pathspec, reports 21 removed and 21 inserted lines, and every one of those 42 lines contains
`opce-` or `op-react-`; the number of changed lines that carry neither is `0`. No expectation, fixture, context,
wait or example was added, removed or reworded in any of the eight.

`modules/calendar/spec/**` and `modules/team_planner/spec/**` required no edit at all. The tag grep over both
suites returns one hit, `modules/calendar/spec/features/react_calendar_end_to_end_spec.rb:67`, which is the new
end-to-end spec's negative assertion `expect(page).to have_no_css("opce-calendar-view")`; no pre-existing spec in
either suite names any of the five tags.

Three files are additions, not edits:
`modules/calendar/spec/features/react_calendar_end_to_end_spec.rb` (4 examples),
`modules/team_planner/spec/features/react_team_planner_end_to_end_spec.rb` (2) and
`modules/backlogs/spec/features/backlogs/sprint_reports/react_charts_end_to_end_spec.rb` (1). The first two are
what prove the element is reachable from the Rails view through the real path; the third proves the three charts
render inside a sprint report.

On the "no change to selectors or expectations" wording: the renamed tag is the thing being replaced, so a spec
that names it has to name the new one. Everything else is byte-identical, which the diff above shows — of the 42
changed lines, none carries anything but the tag string, and the files' example counts are unchanged between
the baseline and the post-switch run in section 5.

## 4. Settled assumptions

| ID | Assumption | Settled by (command or file) | Answer recorded |
|---|---|---|---|
| A1 | `callback:` is a global | `helpers.rb:145,194,226` | v2/hCaptcha `data-callback`; v3 bare call |
| A2 | `onload` calls `onloadTurnstileCallback` | `recaptcha_perform_spec.rb:273` | fired by hand; widget rendered |
| A3 | today's specs render no views | `git ls-tree 084d8d62645 …/spec` | 3 files, no `render_views` |
| B1 | no React chrome before | `grep -rln` over `frontend/src` `.tsx` | only `react/planning/**` |
| B2 | `resource-timeline` licence | `npm view`; `plannerOptions.ts:395` | `SEE LICENSE…`; GPL key |
| B3 | 5.11.5 beside 6.1.22 plugins | `npm ls`; grep over `react/planning` | both 5.11.5; 0 references |
| B4 | React 19 inside peers | `npm view … peerDependencies` | `^19.0.0`, and `^18 \|\| ^19` |
| B5 | the endpoint paths | `api/endpoints.ts`; 3 e2e specs | 21 builders, each with its Angular origin; inventory below |
| B6 | no Angular route | `grep -n 'RouterModule\|Routes'` | no match (exit 1) |
| B7 | locale keys, inferred, corrected | 19 `*js-en.yml`; flatten script | 65 of 65 defined |
| B8 | opening a work package, inferred, corrected | `useUrlState.ts:158`; Angular `:324` | the same Turbo frame visit |
| B9 | five page objects' hooks | the five support files; their suites | every driven hook passes |
| B10 | no CSP change needed | CSP probes in 4 specs | 0 violations, 0 console errors |
| C1 | Angular primitives inside React | the calendar and planner suites | green; `.ng-option` driven |
| C2 | `.op-angular-component` no meaning | `grep -rn op-angular-component` | 3 hits, none on these views |
| C3 | `d-block` the only class | the three templates; `sprint_chart.sass` | `d-block` only; sass sizes |
| C4 | stubbing `fetch` is enough | 38 `stubGlobal`, 20 `spyOn`, 0 `msw` | `msw` not added |

**A1, in detail.** `bundle show recaptcha` is `…/gems/recaptcha-5.21.2`, `VERSION = '5.21.2'`. For v2 and
hCaptcha `:callback` is emitted among the widget's data attributes (`helpers.rb:145`), so the vendor calls the
name the view passes, `submitRecaptchaForm`, off `window` with one argument. For v3 the gem writes the call
itself, `#{callback}('#{id}', token)` (`helpers.rb:194` and `:226`), a bare global reference with two arguments.
It only defines that function when the callback name equals the action's default,
`setInputWithRecaptchaResponseTokenFor<Action>` (`helpers.rb:250-273`); the view passes `submitRecaptchaForm`, so
the gem defines nothing and the global must exist before the call arrives. That is the contract the controller
implements, and why it re-arms the v3 flow from `connect()`.

**A2, in detail.** The Turnstile `api.js` request is aborted in the feature spec, `window.turnstile` is stood in
for, and the callback the loader would fire on arrival is fired by hand after
`wait_for_captcha_callback("onloadTurnstileCallback")` has shown the controller installed it. The controller then
calls `render('#turnstile-container', { sitekey: 'A', … })`, the token travels to
`challenges.cloudflare.com/turnstile/v0/siteverify` as `response=<fixed token>`, and the server-side
`Recaptcha::Entry` reaches version 99. `window.onloadTurnstileCallback` is therefore the function the loader
addresses, and the widget renders once.

**B5, in detail.** `frontend/src/react/planning/api/endpoints.ts` is the only producer of URLs in the React
planning tree, and the list below is the whole of it: one row per exported builder, with the method its caller uses,
the address it produces and the Angular origin that address is traced from. `endpoints.spec.ts` pins the runtime
export set in `EXPORTED_NAMES` and every address in `API_PATH_CASES`/`PAGE_PATH_CASES`, so a builder added, renamed,
removed or re-encoded fails the suite. The table restates those rows for a reader rather than being read by the spec,
so a row whose builder is gone cannot survive a green run. `urlClosure.spec.ts` is the second, static half of the
closure §0.10.2 step 2 asks for: it walks every shipped module from the five element hosts and fails on any module
other than `api/endpoints.ts` that composes a URL — a literal at the API root, an app-relative path of two or more
segments, or any use of the module's exported `API_V3_BASE`. Every address is rooted at `/api/v3` except the four
Rails page routes, which are app-relative: a caller prefixes `window.appBasePath` itself.

| Builder | Method | Address | Angular origin |
|---|---|---|---|
| `queryPath()` | GET (query load), DELETE (settings menu) | `/api/v3/queries/:id` | `apiV3Service.queries.find({pageSize:0}, queryId)`, `op-work-packages-calendar.service.ts:214` |
| `defaultQueryPath()` | GET | `/api/v3/queries/default`, or `/api/v3/projects/:identifier/queries/default` | the same service's initial-query branch |
| `queryFormPath()` | POST | `/api/v3/queries/form` | the saved-query form the Angular settings menu opens and posts (`apiv3-query-paths.ts`) |
| `queryFiltersPath()` | GET | `/api/v3/queries/filters/:id` only — the API publishes no collection of filter instances, one instance per id | the filter-instance hrefs the API publishes in the query form's `filtersSchemas` and in each filter's `_links.filter`, read by `QueryFilterInstanceResource` |
| `queryOperatorsPath()` | GET | `/api/v3/queries/operators/:operator` only — the API publishes no collection of operators, one operator per id | the operator hrefs in a filter instance's `_links.operator` and in its schema's operator dependencies |
| `viewsPath()` | POST | `/api/v3/views/:type` | `WorkPackagesQueryViewService#create` → `apiV3Service.views.post` (`wp-query-view.service.ts:39-63`, `apiv3-views-paths.ts:45-60`) |
| `projectsPath()` | GET | `/api/v3/projects` | `SearchableProjectListService#fetchProjects` over `apiV3Service.projects.path` (`searchable-project-list.service.ts:369`, `api-v3.service.ts:153-154`) |
| `workPackagesPath()` | GET | `/api/v3/work_packages`, or `/api/v3/projects/:id/work_packages` | the calendar query load and the planner's add-existing search (`op-work-packages-calendar.service.ts`, `add-existing-pane.component.ts`) |
| `workPackageFormPath()` | POST | `/api/v3/work_packages/:id/form` | `updateForm()` through `$links.update` (`resource-changeset.ts:181-207`) |
| `workPackagePath()` | PATCH (date change), DELETE (context menu) | `/api/v3/work_packages/:id` | the changeset save path; the work package delete action `WorkPackageViewContextMenu` performed |
| `workPackageSchemaPath()` | GET | `/api/v3/work_packages/schemas/:id` | the changeset's schema loading |
| `weekDaysPath()` | GET | `/api/v3/days/week` | the weekday service |
| `nonWorkingDaysPath()` | GET | `/api/v3/days/non_working` | the day resource service, `op-calendar.service.ts:applyNonWorkingDay` |
| `capabilitiesPath()` | GET | `/api/v3/capabilities` | `CapabilitiesResourceService#fetchCapabilities`, `team-planner.component.ts:100-258` |
| `principalsPath()` | GET | `/api/v3/principals` | the assignee autocompleter the planner hosts (`add-assignee.component.*`) |
| `meetingsPath()` | GET | `/api/v3/meetings` | `wp-calendar.component.ts:193-206` |
| `icalUrlRequest()` | POST | the query's published `icalUrl` href | `apiv3-queries-paths.ts:144-146`, `query-get-ical-url.modal.ts:116-132` |
| `timeEntryDialogPath()` | GET, `text/vnd.turbo-stream.html` | `/work_packages/:id/time_entries/dialog` | the work package's `logTime` action in `WorkPackageViewContextMenu`; Rails route `modules/costs/config/routes.rb` |
| `moveToProjectPath()` | GET, full page load | `/work_packages/:id/move/new` | the same menu's move item; the member `resource :move` of `config/routes.rb` |
| `duplicatePath()` | GET, full page load | `/work_packages/:id/copy` | the same menu's duplicate item, `pathHelper.workPackageCopyPath`; the member `"/copy"` of `config/routes.rb` |
| `conflictFlashPath()` | GET, `text/vnd.turbo-stream.html` | `/work_packages/show_conflict_flash_message` | `work-package-notification.service.ts:56`; the collection action of `config/routes.rb` |

Four reaches are absent from that table because the module does not compose them: the API publishes their addresses
in the documents the tree already reads. They are the query form's own `update`/create link that a save posts to, the
query's `icalUrl` action (which `icalUrlRequest()` hands back unchanged, expanding a template only when one arrives),
`GET /api/v3/queries/filter_instance_schemas/:id` and the `priorities` collection an allowed-values link points at.
Each arrives as a published href and `sameOriginHref()` validates it before it is followed, so a request cannot travel
to an address off this origin and no literal is needed for any of them.

**(a) The two form endpoints are POST, not GET.** `queryFormPath()` and `workPackageFormPath()` are POSTed, where
§0.14.2 rows 3 and 6 say `GET`, because the Rails routes answer `post` only and a GET answers 405
(`create_form_api`/`update_form_api`, `UpdateFormAPI`). The code follows the server: the rows and the code cannot both
hold, and a GET would break both write paths.

**(b) Eleven addresses beyond the plan's fourteen rows, each with an Angular origin.** Seven API families —
`projects`, `capabilities`, `views`, `queries/filters`, `queries/operators`, `queries/filter_instance_schemas` and
`priorities` — and the four Rails page routes above. Five of the seven are now produced by the module
(`projectsPath()`, `queryFiltersPath()`, `queryOperatorsPath()` beside the `viewsPath()` and `capabilitiesPath()` it
already produced), two are followed from published hrefs, and all four page routes are produced by it. The closure
therefore holds against the module, and this record grows with it rather than the module being cut back to the
plan's fourteen rows, which is what §0.10.1 constraint 6 asks for: it forbids an endpoint the Angular views did not
already call, and every row above names the Angular call it comes from.

**(c) Three builders are removed.** `configurationPath()`, `usersPath()` and `statusesPath()` had no shipped caller.
Nothing reads `/api/v3/configuration`: `timeZone`, `dayHeaderContent` and `firstDay` are optional inputs no caller
supplies, so the calendar keeps FullCalendar's own zone and header text, the planner the locale pack's first day and
the charts the locale's `L`/`L LT` spellings — and the four doc comments that claimed the views read
`configurationPath()` now say so. The add-assignee pane searches `principalsPath()` (`AddAssignee.tsx:561`,
`TeamPlannerView.tsx:593`), not `/api/v3/users`. The planner reads a work package's status off the embedded document
(`Planner.tsx:1045`), not the `/api/v3/statuses` collection the Angular planner resolved
(`team-planner.component.ts:743`), so §0.14.2 row 12 has no reach and its premise is recorded here instead.

**B7, in detail (corrected).** The keys are not in `frontend/src/locales/`, which holds only `.gitkeep` and
`README.md`, and not in `config/locales/js-en.yml`. They are merged from the module files:
`js.calendar.*` at `modules/calendar/config/locales/js-en.yml:4`, `js.team_planner.*` at
`modules/team_planner/config/locales/js-en.yml:4`, and `js.burndown_chart` (`:64`), `js.created_resolved_chart`
(`:70`) and `js.sprint_charts` (`:73`) in `modules/backlogs/config/locales/js-en.yml`. A script that flattens the
`en` subtree of all 19 `*js-en.yml` files found 1269 `js.*` keys and all 65 literal keys the planning tree reads;
nothing is missing. The velocity chart reads no `js.*` key: its axis title and average label arrive in
`chart-data`, and its headline labels are Rails helpers in `velocity_chart.html.erb:36,41`.

**B8, in detail (corrected).** A work package click and a drop both open the Rails split view with a Turbo frame
visit, not a location change: Angular issues
`Turbo.visit(<basePath>/details/<id>?<params>, { frame: 'content-bodyRight', action: 'advance' })` at
`op-work-packages-calendar.service.ts:324` and `team-planner.component.ts:827`. The React tree reproduces it at
`query/useUrlState.ts:158-159` with the same frame name (`SPLIT_VIEW_FRAME_ID` in
`calendar/useSplitViewRefresh.ts:53`) and suppresses the history entry under `/details/`. The calendar end-to-end
spec observes the outcome: its fourth example opens a work package and asserts the split view rendered inside the
frame without the calendar leaving the page.

**The reCAPTCHA v3 correction.** The request states that v3 submits automatically; today's inline code called
`document.getElementById('submit_captcha').submit()` explicitly, and so does the controller. `requestSubmit()`
was rejected on purpose: it fires a submit event and invites Turbo's interception, which would be a behaviour
change in the middle of a login stage.

**The ADR obligation.** `docs/decisions/README.md:33` requires an ADR for a new npm package that introduces new
usage patterns, and this work adds three. No ADR was written, because the plan's scope names no file under
`docs/decisions/`; section 6 hands the obligation to the project.

## 5. Gates

Every `npm` command below is `npm -C frontend run <script>` from the repository root, with `CI=true`. Every
`rspec` command carries `RAILS_ENV=test`.

| Gate | Command | Threshold | Before | After | Verdict |
|---|---|---|---|---|---|
| Entry bundle | `build` | ≤ +2 % | 5,843,581 B | 5,857,888 B | pass, +0.2448 % |
| React stays lazy | `build` | 5 chunks, none in entry | 0 chunks | 5 chunks | pass |
| App typecheck | `typecheck:app` | 0 errors | — | exit 0 | pass |
| Spec typecheck | `typecheck:spec` | 0 errors | — | exit 0 | pass |
| Frontend lint | `lint` | 0 errors | 286 | 286, 0 new | pre-existing only |
| Angular tree untouched | `git diff --name-status 084d8d62645 -- …` | empty | — | empty | pass |
| No CSP change | `git diff 084d8d62645 -- <policy> <controller>` | empty | — | empty | pass |
| No inline captcha script | `grep -c nonced_javascript_tag …` | 0 | 3 | 0 | pass |
| No unsafe rendering | `grep -rn "dangerouslySetInnerHTML\|innerHTML"` | no match | — | specs only | pass |
| No storage writes | `grep -rn "localStorage\|sessionStorage\|document.cookie"` | no match | — | specs only | pass |
| No `eval` | `grep -rnE "\beval\(\|new Function\("` | no match | — | none | pass |
| No router or global store | `grep -nE "react-router\|next\|redux"` | no match | — | no match | pass |
| 5.x FullCalendar kept | `npm -C frontend ls @fullcalendar/common …` | 5.11.5 both | 5.11.5 | 5.11.5 | pass |
| Three additions only | `git diff 084d8d62645 -- frontend/package.json` | 3, no removal | — | 3 | pass |
| Ruby style | `bundle exec rubocop <14 changed .rb>` | 0 offences | — | 0 | pass |
| ERB style | `bundle exec erb_lint <6 changed .erb>` | 0 offences | — | 0 | pass |
| Tests | the four suite commands | counts below | 3090 / 3 | 3097 / 2 | pass |
| CSP at runtime | 4 specs' `securitypolicyviolation` probes | 0 | — | 0 | pass |

Two of those rows pass with a nuance worth stating. The `dangerouslySetInnerHTML`/`innerHTML` grep and the
storage grep do match — but only inside `*.spec.ts`/`*.spec.tsx` files, where they assert the opposite of what the
gate forbids: that a container is empty after a modal closes, and that `localStorage`, `sessionStorage` and
`document.cookie` are unchanged after a load and after a save. Under `frontend/src/react/planning`,
`frontend/src/elements` and the new Stimulus controllers, excluding specs, both greps return no match.

### Entry bundle size and the lazy chunks

The before figure is a build of the pre-change commit in a detached worktree of this clone
(`git worktree add --detach … 084d8d62645`), with `frontend/node_modules` symlinked to the clone's so that both
sides use one dependency tree; the generated plugin registry the build needs
(`frontend/src/app/features/plugins/linked-plugins.module.ts`, `linked-plugins.styles.sass`, `linked/`) was copied
into it, since it is gitignored. The worktree was removed afterwards.

```text
pre-change  main-3X5C7DSI.js  5,843,581 B   loader chunks emitted: 0
switched    main-2N3D2USZ.js  5,857,888 B   loader chunks emitted: 5
delta +14,307 B = +0.2448 %;  against the run's published 5,853,193 B baseline: +4,695 B = +0.0802 %
```

```text
calendar.controller-B-fXXQCm.js                 16,493 B
team-planner.controller-lTCpzijP.js             58,001 B
burndown-chart.controller-CVHaOu6s.js            4,036 B
created-resolved-chart.controller-BdT-Trb8.js    1,981 B
velocity-chart.controller-wpjqga1U.js            6,399 B
```

Each of those five files is the only built file that contains its element tag, and the entry chunk contains
`0` occurrences of `op-react-calendar-view`, `op-react-team-planner-view`, `react-dom`, `createRoot` and
`__REACT`.

### Frontend lint, and why its verdict is "pre-existing only"

```text
✖ 286 problems (286 errors, 0 warnings)
```

Of 174 files carrying an error, the number under `frontend/src/react/planning`, `frontend/src/elements` or the new
Stimulus controllers is `0`. The Before figure in the table is the count this environment publishes for the
untouched tree; the After figure is this run's count on the switched tree, and the two are equal.

### Test runs

```text
pre-change   3090 examples, 3 failures   seed 57656   34 min 27 s
switched     3097 examples, 2 failures   seed 51187   34 min 29 s
recaptcha      37 examples, 0 failures   seed 30544       18.97 s
frontend   Test Files 389 passed (389);  Tests 5324 passed (5324)   30.34 s
```

The cutover statement: every baseline file set in section 2 passes against the React elements with no change to
selectors or expectations — the calendar set 48/0, the planner set 62/0, the sprint-report set 17/0, the
standalone burndown spec 1/0 and the chart widget component set 240/0 — and the only two failures in the run are
in `excluded_pre_existing_failures`. The three new end-to-end specs — `react_calendar_end_to_end_spec.rb` 4/0,
`react_team_planner_end_to_end_spec.rb` 2/0 and `react_charts_end_to_end_spec.rb` 1/0 — pass on that same run,
which is what proves each element is reachable from its Rails view through the real path.
`team_planner_project_include_spec.rb:47` failed at baseline and passed after the switch; it stays in
`excluded_pre_existing_failures` because it failed before any edit.

### The write path

`frontend/src/react/planning/work-packages/useWorkPackageDateChange.ts` is covered by nine cases of the passing
Vitest suite, and the payload it writes is compared against the fixture
`workPackageDateChangePatch.golden.json`:

```json
{
  "lockVersion": 3,
  "_links": {},
  "duration": "P5D",
  "startDate": "2024-06-10"
}
```

The cases that carry the plan's write-path requirements are "asks the form endpoint before it patches anything"
(`useWorkPackageDateChange.spec.ts:361`), "cancels the reads of the work package before it asks the form" (`:385`),
"patches with the golden payload, field for field" (`:415`, asserting `expect(patchBody).toEqual(goldenPatch)` at
`:429`), "issues no PATCH when the form reports a validation error" (`:480`), "puts the previous dates back on a
conflict" (`:546`), "… on a constraint violation, with its field messages" (`:568`) and "… when the transport
fails, and reports the generic message" (`:602`). So: the form endpoint before every PATCH, no PATCH at all on a
validation error, the same payload including `lockVersion`, and 409, 422 and transport failure each restoring the
previous dates with a message and no automatic retry.

## 6. What the run could not do

Every step of the delivery order reached its done state on the commit this report is about: step 0 recorded the
baseline (3090 examples, 3 failures, all published pre-existing); step 1's foundation passes its Vitest suite and
both typechecks; step 2's three charts pass their component, widget, sprint-report and standalone-page specs;
step 3's calendar passes all 48 examples of its module, including drag, resize, split-view and CSP; step 4's Team
Planner passes all 62. No view therefore remains on Angular, and no captcha variant fell back to its inline block.

What follows is what remains true, undone or out of reach. No command in section 5 went unrun: every gate there
executed on this host and its figure is quoted from that execution, so the section carries no
`not executed in this environment` cell and section 6 has no environment limit to report.

**Frontend lint does not reach zero.** `npm -C frontend run lint` reports 286 errors, all of them in files this
work does not touch, and the environment publishes exactly that count for the untouched tree. The gate as the plan
states it ("zero errors") is therefore not met by the branch, and it cannot be met without editing 174 unrelated
Angular files.

**The layout rules moved off the plan's unlisted stylesheets.** `_calendar.sass` is deleted again, and
`frontend/src/global_styles/content/modules/_index.sass` and `_team_planner.sass` are back to their pre-change
text, because none of those three paths is in the plan's file list. What they carried is kept — without it the
calendar's grid measures zero height and the planner's card actions row stays in the flow — as
`frontend/src/react/planning/calendar/calendarLayoutStyles.ts` and
`frontend/src/react/planning/team-planner/teamPlannerLayoutStyles.ts`, inside the plan's enumerated
`frontend/src/react/planning/**` pattern, which the two element hosts install in the document before their first
render. The change set therefore names no path outside the plan's enumerated paths.

**Three builders no shipped code called are removed from the inventory.** `usersPath` (the add-assignee pane
searches `principalsPath`, the resource the replaced Angular component searched), `statusesPath` (the planner reads
the status off the embedded document) and `configurationPath` (nothing reads the application configuration) are gone
from `api/endpoints.ts` and recorded in section 4's inventory instead.

**The calendar end-to-end spec asserts the toolbar title itself.** It does not call
`Pages::Calendar#expect_title`: it uses a local `expect_toolbar_titled`
(`react_calendar_end_to_end_spec.rb:170`) that accepts either toolbar-title branch, because which one renders
depends on the loaded query's own `update` action, and it resizes to Friday rather than Saturday
(`:116`), because Saturday is a non-working day in that spec's context and the work package contract refuses it.

**Intermediate records inside this file's earlier history are superseded.** At earlier commits this file recorded
one calendar failure (a filter badge derived from the URL's `query_props` alone) and thirteen Team Planner
failures (filter, settings and project-include chrome, a context menu, an unsatisfiable `.fc-resource` count, and
one order-dependent example). Every one of those examples passes on the commit this report covers, so none of them
appears in either list in section 2; the fixes landed in the commits between then and `ceb9c52c156`.

**Outstanding follow-ups.** `docs/decisions/README.md:33` requires an ADR for a new npm package that introduces
new usage patterns, and this work adds `@fullcalendar/react ^6.1.22`, `@tanstack/react-query ^5.108.6` and
`react-chartjs-2 ^6.0.0`. No ADR was written, because the plan's scope names no file under `docs/decisions/`; the
project can schedule it. No assumption in section 4 ended `unresolved`: each was settled with a command or a
file. `msw` was not added, because `vi.stubGlobal('fetch', …)` and `vi.spyOn(window, 'fetch')` remain
the network-mocking tools the suite uses.

**Platform boundary.** Nothing in this work was obtained by reading, recording or connecting to the execution
platform that ran it — not its credentials, its configuration, its internal services or its endpoints. The work
touched only the project's own checkout, its toolchain and the values the project supplies. A requirement that
could only be met by crossing that boundary was left undelivered rather than met, and no such requirement arose.
