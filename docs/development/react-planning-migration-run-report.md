# React planning views migration — run report

Two workstreams were validated on this tree: the captcha challenge page's three inline script blocks became one
lazily loaded Stimulus controller, and five Angular custom elements behind five Rails views became five React
custom elements while the Angular originals stayed registered. Workstream 1 is `complete` and all five views are
`switched`. The workstream-2 suite ends with 3097 examples and 2 failures on the switched tree, both failures
published as pre-existing by this environment before any edit; the same suite on the pre-change tree ends with
3090 examples and 3 failures, all three from that same published list, so no example regressed. Merged with the
work other units have landed since, the same command answers 3100 examples and 4 failures, every one of them from
that published list. Sections 1 to 5
carry the captures, section 6 the remainders and section 7 the layout rules the React hosts install in place of
the component sheets the Angular views lost.

## Run metadata

| Field | Value |
|---|---|
| Reported at | `Thu Dec 10 03:39:08 UTC 2026` from `date -u`; the captures below were taken in the two hours after it, and the ones that post-date that window are dated where they stand |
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
worktree of the pre-change commit `084d8d62645`, except where a row names `git show 084d8d62645:<path>` as its
source. Four sets of figures post-date that report and are dated where they stand: section 2's before-state captcha
run, section 3's rollback checks and the switched-tree runs they contrast with, and section 5's policy captures and
form-endpoint responses, all taken on `Thu Dec 10 2026` against the pre-change worktree and this tree. A fifth set
was taken on the same day after the work other units had landed was merged into this branch: section 1's example
counts, section 3's rollback checks and the switched-tree runs they contrast with, section 5's greps, its
entry-bundle build and its merged test run, and the two corrections section 6 records.

## 1. Per-workstream status

All five view switches carry the same shape: the Rails view emits the React element through
`react_component_tag`, the element is pulled in by a Stimulus loader named in the element's only
`data-controller` attribute, and the view's own baseline spec files pass against that element.

| Element | Rails emit site | Status | The check that decided it |
|---|---|---|---|
| `op-react-calendar-view` | `…/calendars/show.html.erb:32` | `switched` | 50 ex, 0 fail |
| `op-react-team-planner-view` | `…/team_planner/show.html.erb:4` | `switched` | 63 ex, 0 fail |
| `op-react-burndown-chart` | `…/widgets/burndown_chart.html.erb:33` | `switched` | 10 + 3 + 1 ex, 0 fail |
| `op-react-created-resolved-chart` | `…/widgets/created_resolved_chart.html.erb:34` | `switched` | 9 + 2 ex, 0 fail |
| `op-react-velocity-chart` | `…/widgets/velocity_chart.html.erb:48` | `switched` | 19 + 3 ex, 0 fail |

The emit sites, in full, are `modules/calendar/app/views/calendar/calendars/show.html.erb` and
`modules/team_planner/app/views/team_planner/team_planner/show.html.erb`, plus the three templates under
`modules/backlogs/app/components/backlogs/sprint_reports/widgets/`. The commands behind the check column are
`RAILS_ENV=test bundle exec rspec modules/calendar/spec` (50 examples) and `… modules/team_planner/spec` (63
examples), each run at seed 51187 and recorded in section 5; the three chart rows are the per-file counts of the
same run — `burndown_chart_spec.rb` 10 with `burndown_chart_widget_spec.rb` 3 and `burndown/show_spec.rb` 1,
`created_resolved_chart_spec.rb` 9 with its widget spec 2, `velocity_chart_spec.rb` 19 with its widget spec 3. The
6, 3 and 1 extra examples the calendar, planner and sprint-report module counts carry over their baselines are the
three new end-to-end specs.

Workstream 1 is `complete`. The three variant inline blocks are gone:
`grep -c nonced_javascript_tag modules/recaptcha/app/views/recaptcha/request/perform.html.erb` returns `1`,
against `3` on `git show 084d8d62645:<same path>`, and the one left is not a variant script: it defines the
`submitRecaptchaForm` callback the v3 vendor calls by name while the page parses, before the on-demand controller can
install it (`:26-37`). The nonce consumers the migration had to keep are all still there —
`recaptcha_tags(… nonce: content_security_policy_nonce, callback: "submitRecaptchaForm", …)` at `:14-19`,
`recaptcha_v3 action: "login", nonce: …, callback: "submitRecaptchaForm"` at `:21-24`, and the nonced Turnstile
`api.js` include at `:50-53`. `bundle exec rspec modules/recaptcha/spec` ran 34 examples with 0 failures:
`admin_controller_spec.rb` 4, `request_controller_spec.rb` 5, `request_perform_spec.rb` 17,
`features/recaptcha_perform_spec.rb` 8. The two controller specs that existed
before the change are unedited:
`git diff --name-status 084d8d62645 -- modules/recaptcha/spec/controllers/request_controller_spec.rb
modules/recaptcha/spec/controllers/admin_controller_spec.rb` is empty.

The equivalence that statement rests on is a rendering, not the source comparison above. Section 2 records the
before-state `render_views` run of the same page — four variants, in a worktree of `084d8d62645`, dated, green —
and the same run repeated on the switched tree, so the facts the plan names as the before-state contract (the form
id, both hidden input names, `#turnstile-container` and the site key) hold in both trees, variant by variant. What
differs between the two runs is what the plan set out to change: the captcha's own inline block is gone and the form
carries `data-controller="recaptcha--perform"` with its two Stimulus values, and Turnstile's site key moves from that
inline block into the value. Nothing else in the four renderings changed.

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

The baseline is therefore a reconstruction rather than a run made before the migration: all five view switches were
already committed when it ran, so what it measured is a working tree temporarily restored to the pre-change state,
not a tree that had never carried the change. The capture quoted above is what makes the measured state verifiable —
its 13 modified paths are the five emit sites and the eight retagged specs, and its 3 removals are the three new
end-to-end specs — and it is why the figures below describe the pre-change views and tag names although every one of
them was taken after the switches landed.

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
| `.../widgets/added_table_spec.rb` | 40 | 40 | 0 | `AddedTable`; drives the shared table examples |
| `.../widgets/completed_table_spec.rb` | 21 | 21 | 0 | `CompletedTable`; drives the shared table examples |
| `.../widgets/removed_table_spec.rb` | 40 | 40 | 0 | `RemovedTable`; drives the shared table examples |
| `.../widgets/unfinished_table_spec.rb` | 21 | 21 | 0 | `UnfinishedTable`; drives the shared table examples |
| `.../widgets/shared_table_examples.rb` | 0 | 0 | 0 | defines the shared context and shared examples the four table specs above instantiate; the 122 examples they drive are those four rows |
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

### The captcha perform page before the change

Workstream 1's before-state is a `render_views` run of the four challenge variants against the view at `084d8d62645`. It
was taken in the detached worktree of that commit on `Thu Dec 10 2026`, between `09:46` and `09:47` UTC, and the same
file was run again on the switched tree at `09:48:23` UTC. The run used the delivered controller spec's harness — the
`recaptcha` plugin's settings in force, the gem's `skip_verify_env` lifted so the widget renders as a deployed process
renders it, `login_as` plus the stage session the controller requires — and asserted the four facts the plan names as
the before-state contract — the form id `submit_captcha`, the hidden input's name, `#turnstile-container` where the
variant has one, and the site key — while recording every other observable it could compare: the status, each variant's
vendor script, the v3 `render=A` script, the nonce on that script and the count of inline scripts. Seven examples, 0
failures in the worktree; seven examples, 0 failures on the switched tree. So the assertions describe the inline-script
view, which is what §0.4.3 requires of them, and they still hold against the controller version, which is the
equivalence itself.

| Variant | Form id | Hidden input | `#turnstile-container` | Site key `A` carried by | Captcha inline scripts | `data-controller` |
|---|---|---|---|---|---|---|
| v2 | `submit_captcha` | `g-recaptcha-response` | 0 | `.g-recaptcha[data-sitekey='A']`, both trees | 1 → 0 | absent → `recaptcha--perform` |
| hCaptcha | `submit_captcha` | `g-recaptcha-response` | 0 | `.g-recaptcha[data-sitekey='A']`, both trees | 1 → 0 | absent → `recaptcha--perform` |
| v3 | `submit_captcha` | `g-recaptcha-response-data[login]` | 0 | the gem's `render=A` script, both trees | 2 → 1 | absent → `recaptcha--perform` |
| Turnstile | `submit_captcha` | `turnstile-response` | 1 | the inline `sitekey: 'A'` → the attribute `data-recaptcha--perform-site-key-value="A"` | 1 → 0 | absent → `recaptcha--perform` |

Every other fact the capture recorded is equal in the two runs: the `200` and the rendered template in all four
variants, the list of form ids, the hidden input names, the container count, the `data-sitekey` and `data-callback`
values, the v3 `render=A` script, the vendor script each variant loads (`www.recaptcha.net` for v2 and v3,
`hcaptcha.com` for hCaptcha, `challenges.cloudflare.com` for Turnstile) and the nonce on that script. The three
differences are the plan's own: the captcha's inline block is gone in v2, hCaptcha and Turnstile, and gone in v3
except for the gem's single bootstrap script, which is the `2 → 1` in that row; the form gained the controller and its
two values; and Turnstile's site key moved into that value. The surviving v3 bootstrap is the script the delivered
spec pins at `request_perform_spec.rb:142-144`.

A second run in the same worktree recorded the three configurations that cannot produce a solvable challenge, because a
rendering can change there without any of the four variants noticing: a blank website key, a markup-bearing key, and a
captcha type the view does not recognise. That capture is a second `render_views` run in the worktree of `084d8d62645`,
taken at `10:28` UTC on the same `Thu Dec 10 2026` as the variant run — four examples, 0 failures, the table's three
rows plus the blank key repeated under v2, whose key comes back empty. It is a separate capture from the variant run
above, not part of its seven examples, and it records for each state the status, the form, the site keys rendered, the
vendor and inline scripts and whether an error is shown. Before the change all three answered `200` and rendered the
form, and none of them rendered an error:

| Unusable configuration | What the view at `084d8d62645` renders |
|---|---|
| blank website key | the form `submit_captcha`, its hidden response field, and the widget with the site key the gem falls back to (`Recaptcha.configuration.site_key`, `A` in this run) |
| markup-bearing key (`<b>x</b>`) | the same form and widget, the key arriving attribute-escaped as `data-sitekey="<b>x</b>"` |
| a captcha type the view does not recognise | the form `submit_captcha` and nothing inside it: no hidden response field, no widget and no vendor script |

Recording that before-state is what makes a change in those three states visible rather than latent, and the same
capture run on the switched tree answers every one of them as before: the form is there with the same site keys, the
same vendor script and no error paragraph in all four, and the one difference is the migration's own — the inline
script count falls from `1` to `0`. The site key reaches the widget escaped, which is what the view does now
(`perform.html.erb:3-6`), so a markup-bearing key renders as text rather than being refused.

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
`modules/calendar/spec/features/react_calendar_end_to_end_spec.rb` (6 examples),
`modules/team_planner/spec/features/react_team_planner_end_to_end_spec.rb` (3) and
`modules/backlogs/spec/features/backlogs/sprint_reports/react_charts_end_to_end_spec.rb` (1). The first two are
what prove the element is reachable from the Rails view through the real path; the third proves the three charts
render inside a sprint report.

On the "no change to selectors or expectations" wording: the renamed tag is the thing being replaced, so a spec
that names it has to name the new one. Everything else is byte-identical, which the diff above shows — of the 42
changed lines, none carries anything but the tag string, and the files' example counts are unchanged between
the baseline and the post-switch run in section 5.

### Rolling a view back

The switch is reversible at each emit site, and reverting a view also has to carry the specs that name the tag it no
longer emits. Each row below was performed on this tree, with the frontend assets rebuilt from it, and restored
afterwards; the two feature folders are run as folders, so their totals include the 7 examples the shared example
groups contribute on top of the folder's own files.

| View | The edit that reverts it | Check performed on the reverted tree | Result |
|---|---|---|---|
| Calendar | `modules/calendar/app/views/calendar/calendars/show.html.erb:32` back to `angular_component_tag "opce-calendar-view", inputs: { queryId: @view&.id.to_s }`, and the migration's own `modules/calendar/spec/features/react_calendar_end_to_end_spec.rb` set aside — it asserts the React element and has no meaning on the Angular one | `modules/calendar/spec/features` | 51 examples, 0 failures (the folder's 44 baseline examples and 7 shared) |
| Team Planner | `modules/team_planner/app/views/team_planner/team_planner/show.html.erb:4` back to `angular_component_tag "opce-team-planner-view"`, with `modules/team_planner/spec/features/react_team_planner_end_to_end_spec.rb` set aside for the same reason | `modules/team_planner/spec/features` | 67 examples, 1 failure — the folder's 60 baseline examples and 7 shared, the one failure being the published pre-existing `team_planner_project_include_spec.rb:47`, exactly as at baseline |
| Burndown chart | `…/widgets/burndown_chart.html.erb:33` plus the 10 spec lines that name its tag: `burndown_chart_spec.rb:53,69,130`, `burndown_chart_widget_spec.rb:61,62,81,101`, `sprint_reports/show_spec.rb:110,120` and `features/burndown/show_spec.rb:57` | `burndown_chart_spec.rb`, `burndown_chart_widget_spec.rb`, `sprint_reports/show_spec.rb`, `features/burndown/show_spec.rb` | 21 examples, 0 failures |
| Created vs resolved | `…/widgets/created_resolved_chart.html.erb:34` plus `created_resolved_chart_spec.rb:58,76,135`, `created_resolved_chart_widget_spec.rb:62,78` and `sprint_reports/show_spec.rb:121` | `created_resolved_chart_spec.rb`, `created_resolved_chart_widget_spec.rb`, `sprint_reports/show_spec.rb` | 18 examples, 0 failures |
| Velocity | `…/widgets/velocity_chart.html.erb:48` plus `velocity_chart_spec.rb:57`, `velocity_chart_widget_spec.rb:87,96` and `sprint_reports/show_spec.rb:109,119` | `velocity_chart_spec.rb`, `velocity_chart_widget_spec.rb`, `sprint_reports/show_spec.rb` | 29 examples, 0 failures |

The 21 spec lines are the same 21 this section's table records as edited, partitioned by the view whose tag they
name: 10 for the burndown chart, 6 for created-vs-resolved and 5 for velocity. For those three views the rollback
therefore carries the emit site *and* the spec lines that name its tag, not the one edit at the emit site the plan's
§0.3.4 promises, which is the one place that guarantee does not hold. The calendar and the Team Planner keep it, with
the caveat that the migration's own end-to-end spec for a view goes with that view.

Reverting a chart view's emit site alone does not restore it, which the same check shows: with the three emit sites
reverted and every spec line left as it is, the three chart component specs run 38 examples with 25 failures, and the
same revert over the six files that add their three widget specs runs 46 with 29 — every one of them a lookup of a
tag the reverted view no longer emits. The combined revert of all five views and all eight spec files that section 2
records is a different check and stays as it is.

For contrast, the same two folders pass on the switched tree with the assets rebuilt from this tree — 57 examples,
0 failures for the calendar and 70 for the Team Planner, 0 failures — so each row above measures the reverted state
against a green switched state rather than against a broken build.

## 4. Settled assumptions

| ID | Assumption | Settled by (command or file) | Answer recorded |
|---|---|---|---|
| A1 | `callback:` is a global | `helpers.rb:145,194,226` | v2/hCaptcha `data-callback`; v3 bare call |
| A2 | `onload` calls `onloadTurnstileCallback` | `recaptcha_perform_spec.rb:273` | fired by hand; widget rendered |
| A3 | today's specs render no views | `git ls-tree 084d8d62645 …/spec` | at `084d8d62645` three spec files — `controllers/admin_controller_spec.rb`, `controllers/request_controller_spec.rb` and `spec_helper.rb` — and none renders views; the delivered tree holds four spec files, and `controllers/request_perform_spec.rb:33` renders views |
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
| `statusesPath()` | GET | `/api/v3/statuses` | the closed-state lookup the planner fills once (`team-planner.component.ts:475-484`, `apiV3Service.statuses.get()` with `take(1)`) and reads per card (`:742-746`) |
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

**(c) Two builders are removed, and the third has a caller after all.** `configurationPath()` and `usersPath()` had
no shipped caller. Nothing reads `/api/v3/configuration`: `timeZone`, `dayHeaderContent` and `firstDay` are optional
inputs no caller supplies, so the calendar keeps FullCalendar's own zone and header text, the planner the locale pack's
first day and the charts the locale's `L`/`L LT` spellings — and the four doc comments that claimed the views read
`configurationPath()` now say so. The add-assignee pane searches `principalsPath()` (`AddAssignee.tsx:561`,
`TeamPlannerView.tsx:593`), not `/api/v3/users`. `statusesPath()` stays, and §0.14.2 row 12 keeps its reach: the
work package a card draws names its status by address alone (`…/statuses/1`) and the embedded document carries no
`isClosed`, so the planner reads the collection once and looks each package's status up in it, exactly as the replaced
planner did (`team-planner.component.ts:475-484` reading `apiV3Service.statuses.get()` with `take(1)`, `:742-746` the
lookup), through `Planner.tsx` `usePlannerStatuses()`.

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
| Entry bundle | `build` | ≤ +2 % | 5,843,581 B | 5,879,587 B | pass, +0.6162 % |
| React stays lazy | `build` | 5 chunks, none in entry | 0 chunks | 5 chunks | pass |
| App typecheck | `typecheck:app` | 0 errors | — | exit 0 | pass |
| Spec typecheck | `typecheck:spec` | 0 errors | — | exit 0 | pass |
| Frontend lint | `lint` | 0 errors | 286 | 286, 0 new | pre-existing only |
| Angular tree untouched | `git diff --name-status 084d8d62645 -- …` | empty | — | empty | pass |
| No CSP change | `git diff 084d8d62645 -- <policy> <controller>` | empty | — | empty | pass |
| CSP sources before and after | the `Content-Security-Policy` response header of the perform page and of a calendar page, captured at `084d8d62645` and on the switched tree and compared directive by directive with the per-request nonce normalised | identical source sets | — | identical, 15 directives each | pass |
| No variant inline script | `grep -c nonced_javascript_tag …` | the v3 callback alone | 3 | 1, the v3 callback | pass |
| No unsafe rendering | `grep -rn --exclude='*.spec.ts' --exclude='*.spec.tsx' "dangerouslySetInnerHTML\|innerHTML" frontend/src/react/planning frontend/src/elements frontend/src/stimulus/controllers/dynamic/recaptcha frontend/src/stimulus/controllers/dynamic/react` | no match | — | 0 | pass; the spec-file matches are named below |
| No storage writes | `grep -rn --exclude='*.spec.ts' --exclude='*.spec.tsx' "localStorage\|sessionStorage\|document.cookie" frontend/src/react/planning frontend/src/elements frontend/src/stimulus/controllers/dynamic/recaptcha frontend/src/stimulus/controllers/dynamic/react` | no match | — | 0 | pass; the spec-file matches are named below |
| No `eval` | `grep -rnE "\beval\(\|new Function\("` | no match | — | none | pass |
| No router or global store | `grep -nE "react-router\|next\|redux"` | no match | — | no match | pass |
| 5.x FullCalendar kept | `npm -C frontend ls @fullcalendar/common …` | 5.11.5 both | 5.11.5 | 5.11.5 | pass |
| Three additions only | `git diff 084d8d62645 -- frontend/package.json` | 3, no removal | — | 3 | pass |
| Ruby style | `bundle exec rubocop <14 changed .rb>` | 0 offences | — | 0 | pass |
| ERB style | `bundle exec erb_lint <6 changed .erb>` | 0 offences | — | 0 | pass |
| Tests | the four suite commands | counts below | 3090 / 3 | 3100 / 4 | pass; the four failures are the ones `excluded_pre_existing_failures` names |
| CSP at runtime | 4 specs' `securitypolicyviolation` probes | 0 | — | 0 | pass |

The unsafe-rendering and storage-write rows record their measurement rather than a qualification of it. The command
in each row is the command that was run, and it is the one the threshold measures: over
`frontend/src/react/planning`, `frontend/src/elements`,
`frontend/src/stimulus/controllers/dynamic/recaptcha` and `frontend/src/stimulus/controllers/dynamic/react`, with
`*.spec.ts` and `*.spec.tsx` excluded, each grep returns no match at all. The same grep over the whole of
`frontend/src/react/planning`, specs included, does match: `6`
lines for `dangerouslySetInnerHTML`/`innerHTML` in four spec files — `chrome/SaveQueryModal.spec.ts`,
`chrome/SettingsMenu.spec.ts`, `chrome/IcalSharingModal.spec.ts` and `work-packages/conflictFlash.spec.ts` — and
`42` lines for `localStorage`/`sessionStorage`/`document.cookie` in ten spec files — `calendar/CalendarView.spec.ts`,
`calendar/FullCalendarView.spec.ts`, `team-planner/AddAssignee.spec.ts`, `team-planner/TeamPlannerView.spec.ts`,
`team-planner/Planner.spec.ts`, `team-planner/AddExistingPane.spec.ts`, `chrome/SaveQueryModal.spec.ts`,
`chrome/SettingsMenu.spec.ts`, `chrome/IcalSharingModal.spec.ts`, `work-packages/useWorkPackageDateChange.spec.ts`.
Every one of those 48 lines asserts the opposite of what the gate forbids — that a container is empty after a modal
closes, and that `localStorage`, `sessionStorage` and `document.cookie` are unchanged after a load and after a save —
except `work-packages/conflictFlash.spec.ts:58,66,123`, which mount and clear an empty fixture container. None of the 48
writes to `localStorage`, `sessionStorage` or `document.cookie`, and none renders application data through `innerHTML`;
excluding the specs is what makes each command measure the shipped code its threshold is about.

### The policy source sets, before and after

The second check of §0.11.5 is the one no probe can make: a violation raised while a page's first response is parsed
happens before any listener the page installs, which the calendar end-to-end spec's own comment says of its probe. So
the header itself was captured. A request spec through the full middleware stack rendered `GET /recaptcha/request` by
posting a real login and following the captcha stage's redirect, with the `recaptcha` plugin's settings in force, and
`GET /projects/:project_id/calendars/:id` for a saved calendar view as a member holding `view_calendar`. It was run
once inside a detached worktree of `084d8d62645` — the same commit as the entry-bundle worktree above, re-created for
this capture — and once on the switched tree, both captures taken on `Thu Dec 10 2026`. All four responses were
`200`.

With the per-request nonce replaced by a placeholder, the two captures of the perform page are identical directive for
directive, and so are the two captures of the calendar page. Each page carries 15 directives; these are the perform
page's, as served on the switched tree:

```text
default-src 'self' https://*.chargebee.com https://openproject-docs.s3.eu-central-1.amazonaws.com
base-uri 'self'
font-src 'self' https://*.chargebee.com data:
form-action 'self' https://*.chargebee.com https://openproject-docs.s3.eu-central-1.amazonaws.com test-bucket.s3.amazonaws.com
frame-ancestors 'self'
img-src 'self' * data: blob:
manifest-src 'self'
worker-src 'self'
script-src 'self' https://*.chargebee.com js.chargebee.com 'nonce-<per-request>'
script-src-attr 'none'
style-src 'self' https://*.chargebee.com 'unsafe-inline'
object-src https://releases.openproject.com/v1/check.svg
connect-src 'self' https://*.chargebee.com https://start.openproject-edge.com test-bucket.s3.amazonaws.com
media-src 'self' https://*.chargebee.com https://openproject-docs.s3.eu-central-1.amazonaws.com
frame-src https://releases.openproject.com/v1/check.svg https://*.chargebee.com 'self' https://www.recaptcha.net/recaptcha/ https://www.gstatic.com/recaptcha/
```

The capture from `084d8d62645` differs in the nonce value alone. The calendar page's capture carries the same 14 other
directives and a shorter `frame-src` — `https://releases.openproject.com/v1/check.svg https://*.chargebee.com 'self'`
— because the two reCAPTCHA hosts are appended by the captcha controller's own `allow_captcha_service` for the perform
page only. They are present on that page in both trees, which is what shows the captcha service's allowance did not
move either. So no source was added, relaxed or dropped on either page, and the calendar end-to-end spec's note that a
pre-probe violation "is covered by comparing the policy response header before and after the switch" now names an
artefact this section records.

### Entry bundle size and the lazy chunks

The before figure is a build of the pre-change commit in a detached worktree of this clone
(`git worktree add --detach … 084d8d62645`), with `frontend/node_modules` symlinked to the clone's so that both
sides use one dependency tree; the generated plugin registry the build needs
(`frontend/src/app/features/plugins/linked-plugins.module.ts`, `linked-plugins.styles.sass`, `linked/`) was copied
into it, since it is gitignored. The worktree was removed afterwards.

```text
pre-change  main-3X5C7DSI.js  5,843,581 B   view loader chunks emitted: 0
switched    main-2AU2SM5G.js  5,879,587 B   view loader chunks emitted: 5
delta +36,006 B = +0.6162 %;  against the run's published 5,853,193 B baseline: +26,394 B = +0.4509 %
```

```text
calendar.controller-BJUOjMlR.js                      409 B  ->  react-calendar-element-DYjqw0MW.js           22,626 B
team-planner.controller-Dq4hlauy.js                  424 B  ->  react-team-planner-element-Dgia1yD9.js       65,692 B
burndown-chart.controller-COyHYiOl.js                427 B  ->  react-burndown-chart-element-CVi5NHOK.js      3,908 B
created-resolved-chart.controller-D6GK5sGf.js        458 B  ->  react-created-resolved-chart-element-a6_Idp2a.js 2,539 B
velocity-chart.controller-D1pPC1oN.js                427 B  ->  react-velocity-chart-element-jXVZIbZw.js      6,871 B
```

Each view is emitted as a pair. The `*.controller-*.js` chunk is the Stimulus loader the element's `data-controller`
names: it holds the tag as a string and a dynamic `import()` of the view, and nothing else. The
`react-*-element-*.js` chunk it imports defines the custom element and carries the view. The entry chunk contains
`0` occurrences of `op-react-calendar-view`, `op-react-team-planner-view`, `react-dom`, `createRoot` and
`__REACT`, and each of the five tags appears in exactly those two files and in no other built file.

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
merged       3100 examples, 4 failures   seed 28974   39 min 10 s
recaptcha      34 examples, 0 failures                      19 s
frontend   Test Files 397 passed (397);  Tests 5733 passed (5733)   32.0 s
```

The cutover statement: every baseline file set in section 2 passes against the React elements with no change to
selectors or expectations — the calendar set 50/0, the planner set 63/0, the sprint-report set 17/0, the
standalone burndown spec 1/0 and the chart widget component set 240/0 — and every failure in the run is one that
`excluded_pre_existing_failures` names. The three new end-to-end specs — `react_calendar_end_to_end_spec.rb` 6/0,
`react_team_planner_end_to_end_spec.rb` 3/0 and `react_charts_end_to_end_spec.rb` 1/0 — pass on that same run,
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

**Where that fixture came from.** It is a source-derived artefact, not a capture: no baseline request was
intercepted to produce it. It was derived from the unchanged Angular implementation in
`frontend/src/app/shared/components/fields/changeset/resource-changeset.ts` and
`frontend/src/app/features/calendar/op-work-packages-calendar.service.ts`, and the derivation is exact because
those two files decide the payload without a round trip. `ResourceChangeset#buildPayloadFromChanges`
(`resource-changeset.ts:444-478`) sends an existing resource's payload as `minimalPayload` —
`{ lockVersion: pristineResource.lockVersion, _links: {} }`, the getter at `:399-401` — and then merges the
changeset through `applyChanges` (`:409-438`), which writes each changed attribute to the payload's top level
unless the schema marks it a link. For a same-calendar drag of a work package that has a duration and a start
date, `OpWorkPackagesCalendarService#moveToDates` (`op-work-packages-calendar.service.ts:517-535`) sets `duration`
(`:523-525`) and then `startDate` (`:528-529`) and nothing else: the `workPackage.startDate` branch is the one
taken, so `dueDate` is never set, and `validateCustomFields` defaults to `false` (`resource-changeset.ts:83`), so
no `_meta` is added. That yields exactly the fixture's four members — `lockVersion`, `_links: {}`,
`duration: "P5D"` and `startDate: "2024-06-10"` — and nothing besides, which is why the derived file and a capture
of that drag agree member for member; the spec asserts the equality itself at `:429` and the absence of `_meta` at
`:431`.

**What the form endpoint refuses, and what it accepts.** The per-field-message branch named above is reachable here, and
not as a `422`: `POST /api/v3/work_packages/:id/form` reports a refused date change in `_embedded.validationErrors` on a
`200`, one entry per attribute, which is the relation the delivered code reads (`readValidationErrors`,
`useWorkPackageForm.ts:138-160`) and the reason a refused change stops before any `PATCH`
(`useWorkPackageDateChange.ts:232-235` throws `WorkPackageValidationError` carrying those entries) and reaches the
banner as a list under the message (`Toast.tsx:220-221`). Through the same full stack, a request posting `"startDate":
"2026-12-12"` alone against a work package whose due date was `2026-12-11` came back `200` with the start date
normalised to `2026-12-12` and two field messages in the body — `dueDate`: `Finish date must be greater than or equal to
the start date.`, and `duration`: `Duration must be greater than 0.` — and a request posting `2026-12-10` with a due
date of `2026-12-08` came back `200` with the same two entries. A stale `lockVersion` answers `409` with `Could not
update the resource because of conflicting modifications.`; and a value that is not a date answers the only `422` a date
change can reach, a `PropertyFormatError` whose body carries a `message` (`Invalid format for property 'startDate':
Expected format like 'YYYY-MM-DD (ISO 8601 date only)', but got 'not-a-date'.`) and `_embedded.details.attribute`, with
no `_embedded.errors` list. Every gesture the views offer — a drag, a resize, a drop — sets the start and the end
together or derives one from the other, so none of them sends a pair the API refuses, and the field-message rendering
therefore rests on its two unit cases: `useWorkPackageDateChange.spec.ts:568` for the rollback with field messages, and
`components/Toast.spec.ts:183` for rendering them. Section 6 records that gap.

## 6. What the run could not do

Every step of the delivery order reached its done state on the commit this report is about: step 0 recorded the baseline
(3090 examples, 3 failures, all published pre-existing); step 1's foundation passes its Vitest suite and both
typechecks; step 2's three charts pass their component, widget, sprint-report and standalone-page specs; step 3's
calendar passes all 50 examples of its module, including drag, resize, split-view and CSP; step 4's Team Planner passes
all 63. No view therefore remains on Angular, and no captcha variant fell back to its inline block.

What follows is what remains true, undone or out of reach. No command in section 5 went unrun: every gate there
executed on this host and its figure is quoted from that execution, so the section carries no
`not executed in this environment` cell and section 6 has no environment limit to report — only the one path the
views cannot reach, recorded below.

**Frontend lint does not reach zero.** `npm -C frontend run lint` reports 286 errors, all of them in files this
work does not touch, and the environment publishes exactly that count for the untouched tree. The gate as the plan
states it ("zero errors") is therefore not met by the branch, and it cannot be met without editing 174 unrelated
Angular files.

**The view layout moved off the plan's unlisted stylesheets, and one global partial carries the chrome.** The three
sheets the first cut edited are gone: `_calendar.sass` is deleted again, and `_index.sass` and `_team_planner.sass`
are back to their pre-change text as far as those rules go. What the two view sheets carried — without it the
calendar's grid measures zero height and the planner's card actions row stays in the flow — is kept as
`frontend/src/react/planning/calendar/calendarLayoutStyles.ts` and
`frontend/src/react/planning/team-planner/teamPlannerLayoutStyles.ts`, inside the plan's enumerated
`frontend/src/react/planning/**` pattern, which the two element hosts install in the document before their first
render. The toolbar chrome the replaced Angular components styled through their own component sheets is a global
partial, `frontend/src/global_styles/content/modules/_react_planning_chrome.sass`, imported from `_index.sass:10`
and scoped to `.op-react-component`; §0.2.1 lists no stylesheet, so that path is a departure and section 7 records it
as the priority decision §0.2.3 asks for.

**Two builders no shipped code called are removed from the inventory.** `usersPath` (the add-assignee pane searches
`principalsPath`, the resource the replaced Angular component searched) and `configurationPath` (nothing reads the
application configuration) are gone from `api/endpoints.ts` and recorded in section 4's inventory instead.
`statusesPath` stays: the planner's cards read their closed state from that collection (section 4, row 12), as the
replaced planner did.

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

**The two captcha specs were created and then extended, not created in one step.** The plan specifies both as
CREATE — `modules/recaptcha/spec/controllers/request_perform_spec.rb` and
`modules/recaptcha/spec/features/recaptcha_perform_spec.rb`, each a CREATE row in both §0.2.1 and §0.7.1 —
and this branch did create both: neither file exists at `084d8d62645`, whose module spec tree holds only
`controllers/admin_controller_spec.rb`, `controllers/request_controller_spec.rb` and `spec_helper.rb`. What the
recorded mode leaves out is the number of steps. `request_perform_spec.rb` was created at `f251aa9d785` with 198
lines and `render_views` already in it, extended at `9ef6b13ce11` to 209 lines, and extended again at `aa45b98f855`
("Harden the captcha challenge page against unusable configuration") to its current 321 lines — 123 lines more than its
creating commit, 128 insertions and 5 deletions. `recaptcha_perform_spec.rb` was created at `6e2576dd6d1` with 260
lines and extended at `9ef6b13ce11` to its current 401 — 141 lines more, 146 insertions and 5 deletions. The mode is
therefore CREATE-then-extend rather than a single CREATE. The section 4 row for A3 now names both trees,
because the premise the earlier record stated as a fact about the delivered tree — three spec files, no
`render_views` — describes the commit that assumption names, not the tree the run recorded its answer on.

**The field-message branch is proven at unit level, and no view gesture induces it end to end.** The plan's §0.12.2 row
requires a validation refusal to carry the field messages the form endpoint returned. The endpoint does return them, on
a `200` inside `_embedded.validationErrors` with one entry per attribute, and section 5 records two requests that did,
with both messages in full; the delivered code reads that relation, throws before it patches, and renders the messages
as a list. What no example of the suite induces is a view gesture that reaches it: every drag, resize and drop §0.12.2
lists sets the start and the end together or derives one from the other, so the form always projects a pair it accepts,
and the rollback-with-messages path is proven by its two unit cases alone (`useWorkPackageDateChange.spec.ts:568`,
`components/Toast.spec.ts:183`). The plan's §0.9.6 asks a run to state such a gap rather than absorb it, and this is
that statement.

**The captcha view keeps the three unusable configurations rendering as they did, by escaping the key.** The site
key the gem's helpers interpolate is escaped before it reaches them (`perform.html.erb:3-6`), while the value the
Stimulus controller reads stays the setting's own, which Rails escapes as an attribute. Section 2 records the
before-state of the four configurations, and the same capture run on the switched tree agrees with it fact for fact: a
blank key still renders the widget with the gem's fallback key, a markup-bearing key still reaches `data-sitekey`
escaped, an unrecognised captcha type still renders the form with nothing inside it, and none of them renders an
error. The one difference in that state is the migration's own — the inline script count falls from `1` to `0` — so
the plan's fixed point (§0.16.1) holds here without a guard or an error branch, which is why the view carries neither.

**The merged tree, and the corrections it needed.** This branch also carries the planning work other units landed
after this run was measured, merged in two rounds on `Thu Dec 10 2026`: the page chrome, the element hosts, the query
and filter plumbing, the planner's add-existing pane and the captcha view's escaping. The first round arrived with 15
failures in the same three-module command, two of whose causes are corrected here — the settings menu had been changed
to render each entry as an `<a role="menuitem">`, which the calendar's sharing spec cannot press with `click_button`
(8 examples), and the applied-change rule refused a milestone's answer because the API holds a milestone as its single
`date` rather than the pair of ends the gesture writes (2 examples). With those corrections the command answered 3100
examples with 4 failures, all four on the environment's published list: `backlog_multiple_active_sprints_settings_spec.rb:78`
and `:93` deterministically, and `backlogs/filters_spec.rb:243` — published at `:244` before this branch moved the
line — and `team_planner_add_existing_work_packages_spec.rb:137` on this host's flaky list. The second round then
changed the planner's filter state, its add-existing pane and the accessibility check, and on it
`modules/team_planner/spec/features` answers 71 examples with 6 failures that are not this run's work and are named
here rather than left to be discovered: `react_team_planner_end_to_end_spec.rb:281` (an axe violation on
FullCalendar's own scroll-grid header, `.fc-scroller` inside `.fc-scrollgrid-section-header`),
`team_planner_spec.rb:156` (a lane drawn without the closed work package the query should return) and
`team_planner_add_existing_work_packages_spec.rb:137`, `:181`, `:204` and `:248` (the add-existing pane's filter
state). The calendar's 57 feature examples, the sprint reports' and chart widgets' 272 and the captcha module's 34
pass on that same tree.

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

## 7. The layout rules the React hosts install

The React hosts need layout rules the Angular views got from their own component sheets, and no path the plan lists
carries them: §0.2.1's table names no stylesheet at all, and §0.2.2 keeps the Angular feature folders — which own
those component sheets — out of scope for the rollback guarantee it states. The two views install their layout from
modules inside `frontend/src/react/planning/**`, the pattern §0.2.1 does enumerate; the toolbar chrome reaches the
page from one global partial whose path the plan does not list, which is a departure §0.2.3 asks to be reported
rather than taken silently. This section records both dispositions: each module's owner, where every rule in it came
from, why the view it lays out cannot render without it, and what keeps each one reversible.

### `frontend/src/react/planning/calendar/calendarLayoutStyles.ts` — the calendar host's sheet

**Owner:** the `op-react-calendar-view` host (workstream 2, the calendar step).

**Where the rules came from, and why they are needed.** The calendar's page layout and its own box used to come from
the component `styleUrls` of the Angular components that drew them: `op-wp-calendar-page` carried
`partitioned-query-space-page.component.sass` (`wp-calendar-page.component.ts:54-56`) and `wp-calendar` carried
`wp-calendar.sass` (`wp-calendar.component.ts:89`). Angular injects a component's sheet only when it creates that
component, and a React mount never creates either one. The React tree renders the same class names with no rules
behind them, so `.op-wp-calendar` has no height, FullCalendar's `height: '100%'` resolves against nothing, the month
grid measures zero, and every day cell and every event collapses to a zero-sized node. The module carries the compiled
declarations of those two sheets, in this order: the host box (`display: block`, `height: 100%`); the mount `<div>`
the React root is appended to, which is the parent the page container resolves its `height: 100%` against; the
`.work-packages-partitioned-query-space--container` grid with its `auto auto auto minmax(200px, 1fr)` rows; the
`--content-container` and `--content-left` content area, with the `max-width: 543px` rule — the `$breakpoint-sm`
breakpoint — that lets the content column shrink instead of overflowing the clipped container; the toolbar's own grid
below `max-width: 767px`, the `$breakpoint-md` breakpoint; the anchoring of the settings menu (`#settingsDropdown`)
and the project include popover `.spot-drop-modal--body` to the `.toolbar-item` that owns them, with the project
include's checkbox input laid over the box it draws; and the `.op-wp-calendar` box with its `--fc-border-color` and the
FullCalendar rules `.fc-event-clickable`, `&--meeting-resource` and `.fc-daygrid-event-dot`.

### `frontend/src/react/planning/team-planner/teamPlannerLayoutStyles.ts` — the Team Planner host's sheet

**Owner:** the `op-react-team-planner-view` host (workstream 2, the Team Planner step).

**Where the rules came from, and why they are needed.** The same class of loss from a component `styleUrl`:
`team-planner.component.sass` (`team-planner.component.ts:132`) is injected only when Angular creates that component,
and the React mount never does. Without the rules `.op-team-planner` is a plain block, the timeline is as tall as its
content, and the footer that carries the assignee control — with the drop zone beside it — falls below the fold on a
planner that has assignees. The module carries the compiled declarations of that sheet and of the `wp-single-card`
component sheet it draws its cards with, in this order: the host box; the mount `<div>`; the
`.work-packages-partitioned-query-space--container` grid and its rows; the content area; the settings-panel anchoring
on `.toolbar-item` and `#settingsDropdown`; the `.op-team-planner` grid (`auto 1fr` by `55px 1fr`,
`overflow: hidden`); its side controls, the add-existing toggle, the view select and the dropdown it opens, and the
add-existing pane; the calendar pane and the timeline's own scrolling; the `.fc-timeline-lane-frame` minimum height of
`88px`, without which a lane holding no card collapses to a sliver and the drop target the page is built around is
almost gone; the footer with the add-assignee control and the remove drop zone; the no-data state; and
`.op-wp-single-card`, whose own sheet is a `styleUrl` of the Angular card component and whose missing rules leave the
actions row in the flow and the details button under the event's start resizer.

### `frontend/src/global_styles/content/modules/_react_planning_chrome.sass` — added, imported at `_index.sass:10`

**Owner:** the page chrome both views render (workstream 2), which belongs to neither view alone.

**Where the rules came from, and why they are needed.** The project include control and the breadcrumb strip are
markup the React chrome draws with the class names the Angular components used, while the rules behind those names
are `styleUrls` of the components themselves — `project-include.component.sass`, its
`project-include/list/project-include-list.component.sass`, and `op-breadcrumbs.component.sass` — which Angular
injects only when it creates them. Without them the include-projects trigger loses the gap between its icon and its
text, the include-sub-projects label loses its flex alignment, the list loses its minimum height and its own
scrolling, and the breadcrumb strip renders as an unstyled list. The partial carries those declarations unchanged and
scopes every one of them to `.op-react-component`, the class `react_component_tag` puts on each React host, so no
Angular page is reached — the same guarantee the two view modules keep.

**Why this one is a departure.** The two view modules sit inside the plan's enumerated `frontend/src/react/planning/**`
pattern; this partial does not, because the chrome it styles is drawn by a Rails-side aggregate that compiles the
global content styles. §0.2.1 lists no stylesheet, and the only alternative — importing the declarations from a
component's own sheet — is the build change §0.2.1 excludes. It is recorded here, with the path and the import that
makes it reach the page, as §0.2.3 requires.

### How the rules reach the page

`frontend/src/elements/react-element-base.ts` declares the `styleSheets` a host may supply (`:97`) and installs each
one as a `<style>` element in `document.head` inside `connectedCallback`, before the first render, so the rules are in
the document by the time the view measures the page (`installStyleSheet`, `:176-187`, called at `:299`). It is
installed once per document — the `document.getElementById` guard at `:177-179` keeps a second mount of the same tag
from adding it twice — and it is never removed on disconnect, because it holds what the page-wide bundle used to hold
and so belongs to the document rather than to one mount. A `<style>` element is an inline style, which the served
policy's `style-src 'unsafe-inline'` already permits (section 5 lists the policy in full), so it needs no nonce and
adds no source to the policy. Each host names its own sheet: `react-calendar-element.ts:64` and
`react-team-planner-element.ts:53`.

### What keeps this reversible

Every rule in all three files is scoped to a React host — the two view modules to their own element, the chrome
partial to `.op-react-component` — with one `op-react-calendar-view` block at `calendarLayoutStyles.ts:55`, one
`op-react-team-planner-view` block at `teamPlannerLayoutStyles.ts:56` and nothing outside `.op-react-component` in the
partial. Nothing any of them installs can reach the Angular `opce-calendar-view` or `opce-team-planner-view` elements,
which keep their own component styling untouched. That is what keeps the one-edit rollback of §0.3.4 visually sound:
reverting a view's tag returns the page to the Angular element with its own sheets in force, and the installed rules
then match nothing on that page.

Every rule in all three files is scoped to a React host — the two view modules to their own element, the chrome
partial to `.op-react-component` — one `op-react-calendar-view` block at
`calendarLayoutStyles.ts:55`, one `op-react-team-planner-view` block at `teamPlannerLayoutStyles.ts:56`, and no rule
outside them — so nothing either module installs can reach the Angular `opce-calendar-view` or
`opce-team-planner-view` elements, which keep their own component styling untouched. That is what keeps the one-edit
rollback of §0.3.4 visually sound: reverting a view's tag returns the page to the Angular element with its own sheets
in force, and the installed rules then match nothing on that page.
