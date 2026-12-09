# React planning migration — run report

Per-file record assembled by the agents that own each file (AAP §0.9.6). Each section states only
evidence that was actually run or read, and names the commit it was observed at.

## Workstream status

Workstream 1 (captcha controller) is recorded by the agents that own the captcha view, controller and
specs; this record holds no evidence about it.

Workstream 2 emit sites, read at commit `1a85986a918`:

| Surface | Emit site | Tag emitted |
|---|---|---|
| Standalone burndown chart page and sprint report burndown widget | `modules/backlogs/app/components/backlogs/sprint_reports/widgets/burndown_chart.html.erb:33` | `op-react-burndown-chart` via `react_component_tag` |
| Sprint report created-vs-resolved widget | `.../widgets/created_resolved_chart.html.erb:34` | `op-react-created-resolved-chart` via `react_component_tag` |
| Sprint report velocity widget | `.../widgets/velocity_chart.html.erb:48` | `op-react-velocity-chart` via `react_component_tag` |
| Calendar | `modules/calendar/app/views/calendar/calendars/show.html.erb:32` | `opce-calendar-view` via `angular_component_tag` — remains on Angular |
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
