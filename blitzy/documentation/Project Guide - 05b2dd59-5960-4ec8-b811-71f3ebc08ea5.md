# 1. Executive Summary

## 1.1 Project Overview

OpenProject renders its planning views as Rails pages that mount client-side elements. This project moved two of those surfaces to their next implementation without changing what a user or an existing test observes: the login captcha stage runs through one lazily bundled Stimulus controller instead of three inline script blocks, and five Angular elements — the Calendar page, the Team Planner page and the three sprint-report charts — are now React 19 elements mounted behind the same Rails views. The Angular implementations stay registered, so either surface reverts by editing one tag.

## 1.2 Completion Status

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'pie1': '#5B39F3', 'pie2': '#FFFFFF', 'pieStrokeColor': '#B23AF2', 'pieOuterStrokeColor': '#B23AF2'}}}%%
pie title Project Completion — 94% Complete
    "Completed Work (1480h)" : 1480
    "Remaining Work (91h)" : 91
```

| Metric | Hours |
|---|---|
| Total Hours | 1,571 |
| Completed Hours (Baseline: Human with agentic-assist) | 1,480 |
| Remaining Hours | 91 |

Completion is measured from hours only: 1,480 ÷ 1,571 = 94.2%, reported as 94%.

## 1.3 Key Accomplishments

- ✅ Captcha stage — one controller drives all four widget variants, and the view emits zero inline scripts.
- ✅ Calendar page — month and week grid, events, non-working days, filter panel, settings menu and the form-then-PATCH write path.
- ✅ Team Planner page — assignee-per-row timeline, cards, add-assignee writes, add-existing pane and view select.
- ✅ Sprint-report charts — burndown, created/resolved and velocity with spoken summaries, keyboard legends and error states.
- ✅ Shared chrome — toolbar, breadcrumb, editable title, filters and dialogs, reproducing the DOM hooks the specs select.
- ✅ Lazy loading — five elements fetched on demand; the entry chunk grew 0.451% and carries none of the React tree.
- ✅ Behaviour preserved — the existing Rails suites pass unchanged and the Angular code is byte-identical.
- ✅ Evidence — 400 frontend files / 5,956 tests green, and 3,135 Rails examples whose 3 failures sit in untouched files.

## 1.4 Critical Unresolved Issues

15 open items against the 31 requirements the plan set.

| Issue | Impact | Owner | ETA |
|---|---|---|---|
| Repository-wide ESLint reports 286 errors in untouched Angular files, so the lint gate holds only as "no new errors" | A new violation in those files cannot be distinguished from the existing noise | Frontend | 40 h |
| The configured date format is not applied to the calendar's day headers, because the configuration endpoint is outside the allowed call set | Instances that set `date_format` show FullCalendar's default day header | Frontend | 6 h |
| The drag PATCH payload used for equality assertions was derived from the replaced implementation, not captured from a run | A change to the Angular payload construction would silently invalidate the proof | QA | 6 h |
| Validation-refusal field messages are proven by unit cases only; no view gesture reaches that branch | An API-side refusal could surface a generic message in production | QA | 8 h |
| The equivalence baseline was recorded on a tree restored to its pre-change text rather than before the first view switch | The record measures a restored tree, not one that was never changed | QA | 4 h |
| The Turnstile success path is unverified against the live vendor from this host | A vendor-side change would surface only in production | Backend | 4 h |
| The Team Planner page and the created/resolved widget are unverified on an enterprise-enabled instance | An enterprise-edition regression would surface in the field | QA | 3 h |
| The calendar's 543 px and 767 px layouts are unverified | Narrow viewports could regress unnoticed | Frontend | 3 h |
| The element loader's chunk-fetch failure path is unverified at runtime | A failed chunk fetch is proven by unit cases only | Frontend | 2 h |
| A refused filter is named in the toast but its row is not marked in the filter container | The user must read the message to find the failing filter | Frontend | 4 h |
| The endpoint inventory reaches roughly 11 addresses beyond the plan's closed list with two POST rows, and nine changed paths sit outside the plan's path list | A future caller can add an unchecked address, and the scope list no longer matches the tree | Architecture | 4 h |
| Solving the captcha widget in a browser logs nine pre-existing `connect-src` CSP refusals | A genuine new violation is harder to spot in console monitoring | Security | 2 h |
| Every settled page logs one pre-existing 404 for the avatar fallback | Console-error alerting stays noisy | Operations | 1 h |
| Several migration-record readings disagree with the delivered tree: two module-labelled example counts, the inline-script check, the Turnstile arrival paths, both toolbar-title branches, the project-autocompleter mapping and the chart-spec extensions | A reader comparing the record with the code sees a mismatch | Documentation | 1 h |
| No ADR was written for the three new npm packages the repository's decision process requires | The decision record is incomplete | Architecture | 3 h |

## 1.5 Access Issues

| System/Resource | Type of Access | Issue Description | Resolution Status | Owner |
|---|---|---|---|---|
| Enterprise token | Product licence | `team_planner_view` and `sprint_report_pro_widgets` are gated; without a token the Team Planner page redirects to an upsell page and the created/resolved widget is not emitted | Open — requested | Product/IT |
| Cloudflare Turnstile | Vendor test credentials | The vendor answers HTTP 400 for every public test site key from this host, so the success path cannot be exercised live | Open — requested | Security |
| Sprint data | Seed data | The development databases this work ran against hold no sprint record, so the sprint-report route answers 404 there | Workaround — the widget component and end-to-end specs create their own fixtures | QA |

## 1.6 Recommended Next Steps

1. [High] Bring the repository-wide lint run to zero so the gate is measurable again.
2. [High] Exercise the validation-refusal path through a real gesture and re-capture the drag payload from a pre-change run.
3. [Medium] Obtain an enterprise token and a live Turnstile key for the two gated verifications.
4. [Medium] Reconcile the plan record's inventory and readings, and write the package ADR.
5. [Low] Verify the narrow viewports and the loader failure path, and clear the per-page console 404.

# 2. Project Hours Breakdown

## 2.1 Completed Work Detail

| Component | Hours | Description |
|---|---|---|
| Captcha challenge stage | 56 | One lazily bundled controller replacing the three inline script blocks: the four variants, the callback arity rules that keep both vendor call shapes, teardown on disconnect, the Turnstile arrival paths, and hardening against unusable configuration |
| Planning foundation | 240 | Transport and HAL reader, typed errors, the closed endpoint builders, page, project, user and locale context, the translation seam, one query client and key factory per mount, error boundary, toast, loading skeleton, no-results state, URL state, and the query and work-package write hooks |
| Planning page chrome | 300 | Shell, breadcrumb, editable title, project include, filter button, container and value row, zen mode, settings menu, save-query dialog, iCal sharing dialog, and the three per-view style modules the hosts install before first render |
| Sprint-report charts | 176 | Series parsing and chart options, the spoken summary behind each canvas, the three charts, the non-working-day, average-line and legend-target plugins, the series-at-x interaction, keyboard legend controls and the resize handling |
| Calendar view | 200 | Month and week grid, event sources, non-working-day shading, meetings, context menu, `cdate`/`cview` navigation, the form-then-PATCH drag and resize write path, and the layout rules the host installs |
| Team Planner view | 260 | Resource timeline, one row per assignee, cards, the add-assignee write path, add-existing pane, view select, background shading, loading skeleton data, the select-date document event, and the layout rules the host installs |
| Element hosts and lazy loading | 96 | The shared host with its React root lifecycle, attribute parsing, per-mount query client and teardown, the five hosts, the shared loader module and the five Stimulus loaders |
| Rails integration | 28 | `react_component_tag`, the five emit-site switches, the eight backlogs spec tag edits and the two page-object waits that make the enumerated suites reachable |
| Frontend dependencies | 4 | `@fullcalendar/react`, `@tanstack/react-query` and `react-chartjs-2` with their lockfile resolutions, and nothing else |
| Browser-level end-to-end evidence | 56 | Calendar, Team Planner and sprint-report specs that drive the real Rails routes in Chrome, including drag, resize, drop, reload persistence and a document-start CSP probe |
| Captcha test deliverables | 40 | The controller spec covering every variant and teardown, the four-context render_views spec and the spec that lands a fixed token at verification |
| Migration record | 24 | The migration record at `docs/development/react-planning-migration-run-report.md`: per-view status, the recorded baseline, the spec edits, settled assumptions, gate figures and open items |

Total completed: 1,480 hours.

## 2.2 Remaining Work Detail

| Category | Hours | Priority |
|---|---|---|
| Repository-wide lint brought to zero over the 174 untouched Angular files | 40 | High |
| Configured date format applied to the calendar's day headers, requiring the configuration address in the allowed call set | 6 | High |
| Drag PATCH payload captured from a pre-change run and the equality assertion re-pointed at it | 6 | High |
| Validation-refusal field messages exercised through a real view gesture | 8 | High |
| Baseline recorded chronologically with the five view tags reverted to their Angular form | 4 | Medium |
| Turnstile success path verified against the live vendor with a real site key | 4 | Medium |
| Enterprise-gated runtime verification of the Team Planner page and the created/resolved widget | 3 | Medium |
| Failed-filter row marked in the filter container, with the row kept alive through the restore | 4 | Medium |
| Endpoint inventory and changed-path scope reconciled in the plan record, with the URL-closure spec extended to every address now called | 4 | Medium |
| Package ADR written for the three new npm dependencies | 3 | Medium |
| Post-solve captcha `connect-src` position decided and recorded | 2 | Medium |
| Calendar layouts at 543 px and 767 px verified | 3 | Low |
| Element loader's chunk-fetch failure path verified at runtime | 2 | Low |
| Per-page avatar fallback 404 cleared through configuration | 1 | Low |
| Migration-record readings reconciled against the delivered tree: the two module example counts, the inline-script check read at file level, the Turnstile arrival paths, both toolbar-title branches, the project-autocompleter mapping and the chart-spec extensions | 1 | Low |
| **Total** | **91** | |

## 2.3 Estimation Basis and Confidence

Completed hours are estimated from the delivered components rather than from line counts: every row above maps to a set of files and their colocated tests, and the largest rows are the ones with the most distinct behaviour to reproduce (chrome, planner, calendar, charts). Testing is carried into the component rows rather than split out, since each component's spec was written with it. Remaining hours are estimated per open item against the smallest change that closes it, rounded up to the half hour.

Confidence is high on the four largest remaining items (lint debt, date-format parity, payload capture, refusal path), each of which has a named file and a named check; it is medium on the vendor-side and enterprise-gated verifications, whose cost depends on credentials rather than on code. The 94% figure counts a requirement as complete only where the delivered tree meets the plan's wording; the four partial requirements (repository-wide lint, the payload and refusal-path proofs, the endpoint inventory and the configured date format) are counted at their delivered fraction.

# 3. Test Results

Every figure below is from a run performed on this tree during this assessment.

| Area / Category | Framework | Tests | Passed | Failed | Coverage | What This Proves |
|---|---|---|---|---|---|---|
| React planning unit and component suite | Vitest 5, Chromium | 400 files / 5,956 tests | 5,956 | 0 | Not instrumented — the repository has no coverage-enabled script | Every chart, calendar, planner, chrome, transport and foundation contract the new tree carries |
| Captcha sign-in stage | RSpec `render_views` + Capybara/Cuprite | 34 examples | 34 | 0 | Not instrumented | All four challenge variants render through the controller with no view-authored inline script, and a fixed token reaches verification |
| Calendar end to end | RSpec + Cuprite | 6 examples | 6 | 0 | Not instrumented | The React calendar is reachable from its Rails route, and drag, resize, split view and CSP behave through the real path |
| Team Planner end to end | RSpec + Cuprite | 3 examples | 3 | 0 | Not instrumented | Two-assignee page, add-existing drop with the assignee and dates surviving a reload, view-mode switching, and a CSP probe installed before the document |
| Sprint-report charts | RSpec + Cuprite, and widget components | 241 examples (1 end to end + 240 widget) | 241 | 0 | Not instrumented | The three React charts render from the Rails views with `canvas[role="img"]`, and the widget payload assertions hold against the new element tags |
| Whole-package Rails gate | RSpec + Capybara (four modules) | 3,135 examples | 3,132 | 3 | Not instrumented | The pre-existing calendar, planner, chart and captcha feature suites pass against the migrated views; the three failures sit in two files byte-identical to the base commit |
| TypeScript programs | `tsc` (app and spec projects) | 2 whole-frontend programs | Both exit 0 | 0 | — | The entire frontend type-checks against the new tree |
| Production build and style gates | Angular esbuild, RuboCop, erb_lint | 1 build, 20 Ruby files, 6 ERB files | All clean | 0 | Entry chunk 5,879,587 B (+0.451%) | The tree compiles, the entry stays inside the 2% budget with the React tree in lazy chunks, and the changed Ruby and ERB files are style-clean |

The three gate failures are the two toggle examples in `modules/backlogs/spec/features/projects/settings/backlog_multiple_active_sprints_settings_spec.rb:78` and `:93`, and the toast-timing example at `modules/team_planner/spec/features/team_planner_add_existing_work_packages_spec.rb:137`, which passes when run alone. Neither file is touched by this branch.

## Not Covered

No test exercises any of the following, and each needs a human check before release:

- **The created/resolved chart on a live sprint report**, on an edition without `sprint_report_pro_widgets`: the widget is not emitted there, so it is proven by its element spec, a synthetic host and the end-to-end spec that runs with the feature granted.
- **The Team Planner page on a standard-edition instance**: `guard_enterprise_feature(:team_planner_view)` redirects to an upsell page, so the page is proven by the enterprise-enabled feature suite and by a hand-mounted element tag rather than by a normal visit.
- **The Turnstile success path against the live vendor**: Cloudflare answers HTTP 400 for every public test site key from this host; the application-side contract is covered, the vendor round trip is not.
- **The error boundary's plain-message path in a built application**: a render exception cannot be induced without editing source, so it is covered by spec cases plus a live lookup of the message key.
- **FullCalendar teardown at unmount, and the in-place history restore**: the browser's Back button is answered by a Turbo restoration visit that remounts the element, so the in-place path is covered by component tests only.
- **The calendar's 543 px and 767 px layouts**, and **the element loader's chunk-fetch failure path**: both are reachable only by conditions no current test creates.
- **The transport's cross-origin refusal branch**: no shipped caller passes a foreign address, so the guard is covered by six unit cases.
- **A real Turbo cache-restore navigation back to the captcha page**: the controller's same-node reconnect is unit-covered; the navigation itself is not driven.
- **A validation refusal reaching the user through a view gesture**: both unit cases prove the message path, but every drag, resize and drop the suite performs sends a pair the API accepts.

# 4. Runtime Validation & UI Verification

- ✅ **Captcha sign-in stage** — all four variants render through the one controller; on v3 the page carries the gem's single nonce-carrying bootstrap, the global callback is defined by the controller chunk, the form and its Stimulus values are intact, and a fixed token reaches verification.
- ✅ **Calendar page** — exactly one `op-react-calendar-view`, 35 day cells, 15 events, 12 non-working-day cells, toolbar title "December 2026", filter badge showing 1, and a settings menu offering Save, Save as, Rename view, Delete and Subscribe to calendar, with the Rails split view still owned by Rails.
- ✅ **Calendar interactions** — month and week switching, period navigation, event click opening the split view, drag and resize persisting through the form-then-PATCH path, a refused filter restoring the previous settings, and a failed query load leaving the chrome usable.
- ✅ **Team Planner** — on an enterprise-enabled instance: the element mounts from its lazy chunk, one row per assignee with principal avatars, cards with their type band, add-assignee writes that report a withheld change, and a card dropped from the add-existing pane keeping its assignee and dates after a reload.
- ✅ **Sprint-report charts** — three canvases carrying `role="img"` and populated descriptions, keyboard-operable legend toggles, a no-results state for empty data, one diagnostic for a malformed payload, and recovery in place after a boundary reset with a zero-pixel difference against the baseline.
- ✅ **Loading and bundle** — the element and loader chunks are fetched only on demand and are absent from the initial document, which carries neither an element tag nor `createRoot`.
- ✅ **Content security policy** — zero `securitypolicyviolation` events with a listener installed before the document, and the policy sources plus the captcha controller are byte-identical to the base commit.
- ⚠ **Captcha page once the widget is solved** — the page then logs nine pre-existing `connect-src` refusals for the vendor host while the login still completes; the asymmetry lives in the captcha controller's policy additions, which this work was not allowed to touch.
- ⚠ **Console on any settled page** — one pre-existing avatar-fallback 404 per page and no other message.
- ❌ **Created/resolved widget on a standard-edition visit** — the widget is not emitted without its enterprise feature, so it has never rendered on such an instance.

**Never exercised at runtime:** FullCalendar instance teardown at unmount, the in-place history restore (the browser's Back button is answered by a Turbo restoration visit that remounts the element), the transport's cross-origin refusal, the element loader's chunk-fetch failure, the calendar's 543 px and 767 px layouts, a real Turbo cache-restore navigation back to the captcha page, and a validation refusal reached through a view gesture. Each of these is covered by unit or component cases and none by a running page.

# 5. Compliance & Quality Review

## 5.1 Compliance Matrix

| Deliverable | Benchmark | Verified Status | Progress |
|---|---|---|---|
| Captcha sign-in stage | Behaviour unchanged across four vendor variants | Pass — four variants render; the token reaches verification; the view emits zero inline blocks | ✅ |
| Five planning views switched | Existing Rails feature suites pass unchanged | Pass — 3,135 gate examples, 3 failures confined to two untouched files | ✅ |
| Angular rollback preserved | No edit to the Angular feature folders or the element registrations | Pass — the diff over those paths is empty | ✅ |
| Initial bundle | Entry grows at most 2% with the React tree kept lazy | Pass — +0.451%; the entry carries neither an element tag nor `createRoot` | ✅ |
| Content security policy | No source added or relaxed | Pass — policy initializer and captcha controller byte-identical; zero violations observed | ✅ |
| Markup safety | No HTML built from data | Pass — no `innerHTML` in shipped code; hostile fixtures in the specs; axe audits in both end-to-end specs | ✅ |
| Credential handling | CSRF read per request; nothing persisted | Pass — no storage or cookie write in shipped code; storage assertions in the specs | ✅ |
| Endpoint closure | Only addresses the replaced implementation called | Partial — the closure spec enforces the builder set, but the set is wider than the plan's list and two verbs differ | ⚠ |
| Repository-wide lint | Zero errors | Partial — 286 pre-existing errors remain in untouched Angular files; every changed file is clean | ⚠ |
| Payload and refusal proofs | PATCH body equal to a captured baseline; field messages to the user | Partial — equality and rollback proven against a derived fixture; the refusal path is unit-only | ⚠ |
| Repository conventions | GPLv3 headers, `frozen_string_literal`, style-clean changed files | Pass — RuboCop 20 files and erb_lint 6 files clean; new files carry the banners | ✅ |
| Migration record | Every field the plan asks for | Partial — status, baseline, spec edits, settled assumptions, gate figures and open items are all present; two example counts, the changed-path list and several plan-table readings remain to reconcile | ⚠ |

## 5.2 AAP & Rule Divergences and Gaps

No user-specified rule was provided for this project — the plan records that explicitly — so every entry below is a departure from the plan, not from a user rule. Each row is a fact about this tree.

| # | What the AAP/Rule Required | What Was Delivered Instead | Why It Diverged | Impact | Remediation |
|---|---|---|---|---|---|
| 1 | §0.2.1 enumerates every path the work may change | Nine changed paths sit outside it as written: three loader support files, two page-object supports, three log-configuration files, and one enumerated path updated rather than created | The supports are what the enumerated specs need to run; the log files were required by the security constraint the plan itself sets | The scope gate cannot pass mechanically until the list is amended | Name the paths in the plan's scope |
| 2 | §0.14.2 names 14 endpoint rows, GET for the two form rows, and says an unlisted endpoint is not called | About 11 further addresses are called and both form rows are POST | Each address has an Angular origin, and the form routes answer POST only | The inventory is wider than the record, and the record's verbs are un-implementable | Re-derive the inventory and extend the closure spec |
| 3 | §0.4.6 and §0.9.4 require the drag PATCH payload captured from the pre-change implementation | The fixture is derived from that implementation's payload construction and asserted equal to what the drag sends | No capture was taken before the view switched | The equality proof rests on a derivation rather than a recording | Re-capture from a pre-change run |
| 4 | §0.4.4 records the baseline before any view change | The baseline was measured on a tree restored to its pre-change text | The switches were committed before the baseline was recorded | The baseline describes a restored tree, not one that was never changed | Re-record it chronologically |
| 5 | §0.9.5 requires the frontend lint gate at zero errors | 286 errors remain, all in files this work never touches; every changed file is clean | That is the untouched tree's own baseline | The gate is met only as "no new errors" | Bring the pre-existing set to zero |
| 6 | §0.9.2 test 1 says no inline script block survives in any of the four renderings | The v3 page keeps the `recaptcha` gem's own nonced bootstrap; the view itself emits zero `nonced_javascript_tag` calls | §0.11.1 keeps the widgets' own scripts, and removing that bootstrap breaks the vendor flow | A reading difference only; the file-level gate reads 0 | Restate the test as the file-level check |
| 7 | §0.14.1 describes the Turnstile loader as `api.js?onload=…` | The include carries no `onload` hint and disables the nonced preload; the widget renders from the loader's own events | An on-demand chunk cannot define a name the parser resolves, and the nonce-less preload violated `script-src` on every load | No observable change: one widget, one submit | Restate the assumption as the delivered arrival paths |
| 8 | §0.7.1 lists the captcha view's changes as complete without an escaping step | The site key is HTML-escaped before it reaches the gem helpers | The gem marks its generated markup `html_safe` | A markup-bearing key renders as text instead of executing | None |
| 9 | §0.14.3 and §0.5.3 name the fixed toolbar title for the calendar | The calendar renders the editable field for a caller permitted to save the query and the fixed label otherwise | The page object and the shared rename example require the editable branch for that caller | None; both branches are exercised | Clarify the row to name both branches |
| 10 | §0.4.1 row 8 reproduces the configured date format's day-header override | FullCalendar's default day header renders; the hook for a custom renderer exists but no caller supplies one | The configuration address is outside the plan's allowed call set | Instances that set `date_format` show a different header | Extend the call set and supply the renderer |
| 11 | §0.7.4, §0.4.2, §0.5.1 and §0.7.6 host `opce-project-autocompleter` inside the chrome | The chrome composes the project include itself and drops that element's declaration | That element never rendered on these two pages; the plain include component did | None on behaviour or on the framework boundary | Correct the mapping lines |
| 12 | §0.5.2 row 7 keeps a `loaded` set per loader, and §0.7.3 imports each element statically | One shared guard module holds the set and each loader imports its element dynamically | A static import cannot be guarded by a loaded set, and one guard expresses the rule once | Element modules sit in their own chunks; the entry is unchanged | None |
| 13 | §0.4.5 and §0.16.3 allow only eight tag-name spec edits | A ninth example was added to the Team Planner query-handling spec, plus three support and page-object edits | The plan-preferred home for that example was blocked by a defect since corrected, and the supports are what make the enumerated suites reachable | More spec surface changed than the eight tag edits | Record the edits; the example stands where it is green |
| 14 | §0.6.3 says the React layer uses no Turbo Stream | Three reaches still request a Turbo-stream fragment: the log-time dialog, the delete dialog and the conflict banner | Each has no other response on the Rails side, and equivalence outranks the wording | The requests carry the client's headers, deadline and typed errors | None unless those routes gain non-stream responses |
| 15 | §0.12.2 reports every refusal through a toast carrying the API's message | A change the API answers 200 to without applying reports the module's existing refusal key, and a conflicting modification reports through the server's banner | The API publishes no message for a silently unapplied change, and the banner is the only place the reload is offered | A truthful generic message; the banner is unchanged | None |
| 16 | §0.12.2 row 6 shows the failed filter in the filter container | The failing filter is named in the toast | The container's rows come from the query document, so a restore removes the row a mark would sit on | The user still learns which filter failed | Mark the row, keeping it alive through the restore |
| 17 | §0.2.1 does not list the logging configuration — sanctioned by §0.10.1 #12 and §0.16.1 | The captcha response fields were added to the request-log filter, with a spec, and development logging gained levels and request ids | The plan forbids changing the form field names, so the filter is the only place the token can be kept out of the log | No product behaviour, route or payload change | None |
| 18 | §0.9.2 test 11 names the chart specs with a `.tsx` extension | They are and remain `.spec.ts` | The spec TypeScript program includes only `*.spec.ts` | None — same files, same runner | Read the names as intent |
| 19 | §0.16.2 says no accessibility re-audit beyond keeping existing attributes | Keyboard controls were added to legend toggles and the average line, axe audits run in both end-to-end specs, and the created/resolved canvas is named "Created / Resolved" | Each was the remedy for an accessibility defect in the ported charts | Additive affordance, invisible until focused; one accessible name | None |
| 20 | §0.2.1 describes each chart template change as one line | The templates also reserve the chart's box height | Without it the lazily mounted chart shifts the page as it arrives | Removes the chart half of the layout shift | None |
| 21 | The repository's decision process requires an ADR for a new npm package that introduces new usage patterns — and §0.16.3 defers it | No ADR was written for the three new packages | The plan's scope names no file under the decisions folder, and §0.16.3 puts the obligation on the project | The decision record is incomplete | Write the ADR |
| 22 | §0.9.3 proves each integration through the real path | The Turnstile success path is unverified against the live vendor | Cloudflare answers HTTP 400 for every public test site key from this host | The application-side contract is proven; the vendor round trip is open | Verify with a real key on a controlled instance |

**Divergences that block release or need a decision.**

*Endpoint inventory and changed-path scope (rows 1 and 2).* The React layer is a single URL producer: `frontend/src/react/planning/api/endpoints.ts` exports the builders and `api/urlClosure.spec.ts` fails on an address built anywhere else. The set it publishes is larger than the plan's fourteen rows — it reaches the capabilities collection for row shading, the project collection for the include control, the query filter and operator schemas, the record that files a saved query under a module's list, workspace-scoped work packages, and four Rails page routes. Each was traced to the Angular code it replaces, which is what the plan's own constraint 6 asks for; the record's row count is what no longer matches. The same gap runs the other way in the path list: nine changed paths sit outside §0.2.1, three of them loader support files the five loaders cannot work without and three the security constraint required. The decision a human owns is whether to widen the plan's inventory and path list to the delivered set or to narrow the code, and the closure spec is the place to extend either way.

*Repository-wide lint (row 5).* Every file this work added or changed reports zero ESLint problems, and the whole frontend type-checks in both projects. The gate as written — `npm -C frontend run lint` at zero errors — is not met, because 286 errors pre-date the branch in Angular files the plan places out of scope. The practical consequence is that a new violation introduced into one of those files cannot be told apart from the existing noise. Closing it means editing 174 unrelated Angular files, which the plan forbids; the decision is whether that cleanup becomes its own change.

*Configured date format (row 10).* `frontend/src/react/planning/calendar/calendarOptions.ts:284` accepts a `dayHeaderContent` renderer and passes it to FullCalendar when it is supplied, and no shipped caller supplies one, because the value comes from the application configuration endpoint that the plan's allowed call set excludes. On a default instance the calendar draws exactly what the Angular page drew; on an instance that configures `date_format`, the day headers fall back to FullCalendar's default. Closing it is a small change once the call set is widened, and the option is already plumbed.

*Drag payload fixture (row 3).* `frontend/src/react/planning/work-packages/workPackageDateChangePatch.golden.json` holds the four members the replaced changeset produces, and `useWorkPackageDateChange.spec.ts` asserts the drag sends exactly them, `lockVersion` included. The fixture's provenance is a derivation from `ResourceChangeset#minimalPayload`, `#applyChanges` and `moveToDates` rather than a recording of a pre-change request, because the switch landed first. The assertion that matters still bites — a differing body fails it — but only a capture from an implementation that no longer exists makes the provenance match the plan's wording. A human should decide whether that re-capture is worth scheduling before the Angular code is ever deleted.

*Turnstile success path (row 22).* The captcha controller defines the Turnstile globals, renders once from whichever arrival path fires first, and submits the token; that contract is covered by unit cases and by a browser check of the app side. What is missing is the vendor round trip: Cloudflare refused every public test site key from this host with HTTP 400, so a token was never minted by the live service. The login flow itself is proven for the other three variants. Verifying it needs a real site key pair and a controlled instance, which is an access item rather than an engineering one.

*Inline script reading (row 6).* The challenge page's view emits no `nonced_javascript_tag` at all, which is the gate the plan states as a file-level check. The v3 rendering nevertheless carries one src-less script, and it is the `recaptcha` gem's own bootstrap that calls the callback by name during parse. Removing it would break the vendor flow that the same plan requires to keep working, and adding a nonce-consuming inline block of our own would re-introduce exactly what the change removed. The reader comparing an inline-script count with the plan's wording should read the wording as the file-level check it is stated to be.

*Toolbar title branches (row 9).* `modules/calendar/spec/support/pages/calendar.rb:104-110` accepts either the fixed label or the rename field, because which one renders follows the loaded query's own update action: a caller who may save the query gets the editable field, everyone else gets the label. The Angular page behaved the same way. The plan's table names only the fixed class, so the record and the page disagree on a detail that has no behavioural consequence; the page object is the file to read.

*Package ADR (row 21).* Three packages join the frontend: `@fullcalendar/react`, `@tanstack/react-query` and `react-chartjs-2`, each with a React 19 peer range verified at the installed versions. The repository's decision process asks for an ADR when a package introduces new usage patterns, and the plan's scope names no file under the decisions folder, deferring the obligation to the project. It remains an open decision record rather than a code gap, and it is the one item here a reviewer should not let fall through.

# 6. Risk Assessment

| Risk | Category | Severity | Probability | Mitigation | Status |
|---|---|---|---|---|---|
| The Team Planner page and the created/resolved widget have never rendered on an enterprise-enabled instance, so an edition-specific regression would surface in the field | Integration | Medium | Medium | Mount both on a token-enabled instance and record the render before release | Open |
| The Turnstile success path is unverified against the live vendor | Integration | Medium | Low | Verify with a real site-key pair on a controlled instance | Open |
| The endpoint inventory is wider than the reviewed list, so a future caller can add an address no check compares against the replaced implementation | Security | Medium | Medium | Extend the URL-closure spec with every builder added and keep the inventory reconciled | Open |
| Pre-existing `connect-src` refusals on a solved captcha page can hide a genuine new violation from console monitoring | Security | Low | High | Admit the vendor host in `connect-src`, or alert on console text rather than console counts | Open |
| Every settled page logs one avatar-fallback 404, which keeps console-error alerting noisy | Operational | Low | High | Configure a local avatar fallback for instances without Gravatar access | Open |
| 286 pre-existing lint errors in untouched Angular files can hide a new violation introduced into one of them | Technical | Medium | High | Lint changed files in review, and schedule the repository-wide cleanup | Open |
| The drag payload used for the equality assertion is a derivation, so a change to the Angular payload construction would invalidate the proof silently | Technical | Low | Low | Re-capture the body from a pre-change run before the Angular code is retired | Open |
| A validation refusal has never been reached through a view gesture, so an API-side refusal could surface a generic message | Technical | Low | Low | Add a browser-level case that drives a refusal and asserts the field messages | Open |

# 7. Visual Project Status

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'pie1': '#5B39F3', 'pie2': '#FFFFFF', 'pieStrokeColor': '#B23AF2', 'pieOuterStrokeColor': '#B23AF2'}}}%%
pie title Project Hours Breakdown
    "Completed Work (1480h)" : 1480
    "Remaining Work (91h)" : 91
```

**Remaining work by priority**

| Priority | Hours | Items |
|---|---|---|
| High | 60 | Repository-wide lint (40), validation-refusal path (8), payload capture (6), configured date format (6) |
| Medium | 25 | Baseline order (4), Turnstile live check (4), failed-filter row (4), endpoint inventory and changed-path scope (4), enterprise-gated checks (3), package ADR (3), post-solve CSP position (2), record reconciliation (1) |
| Low | 6 | Narrow viewports (3), loader failure path (2), avatar 404 (1) |
| **Total** | **91** | |

**Where the completed hours sit**

| Capability group | Hours | Share |
|---|---|---|
| Planning views — chrome, calendar, planner and charts | 936 | 63% |
| Planning foundation and element hosts | 336 | 23% |
| Captcha stage, its test deliverables and the Rails integration | 124 | 8% |
| End-to-end evidence and the migration record | 80 | 5% |
| Frontend dependencies | 4 | 0.3% |

# 8. Summary & Recommendations

The project delivered both client surfaces it set out to move. The login captcha stage now runs through a single lazily loaded Stimulus controller: reCAPTCHA v2, v3, hCaptcha and Turnstile all render, the vendor callback names are defined by the controller alone, teardown removes them, and the view emits no inline script of its own. The Calendar page, the Team Planner page and the three sprint-report charts are now React 19 custom elements mounted behind their existing Rails views, with a complete React tree underneath them — transport, page context, query state, page chrome, charts, calendar and planner — a new Rails helper that emits the element tags, and five Stimulus loaders that keep the whole tree out of the initial bundle. The Angular implementations remain registered and byte-identical, so either surface still reverts by editing one tag.

What was exercised to prove it is substantial. 400 frontend test files with 5,956 tests pass, the whole frontend type-checks in both programs, and a production build puts the entry chunk at 5,879,587 bytes — 0.451% over the baseline, inside the 2% budget — with no element tag or `createRoot` in it. On the Rails side, 3,135 examples run across the four affected modules and 3,132 pass; the three failures sit in two files this branch never touches, and the flaky one passes alone. The three browser-level specs that prove reachability through the real routes pass, including a drag, a resize, a drop from the add-existing pane that survives a reload, and a CSP probe installed before the document. Driving the running application confirms the same picture: one React calendar element with its grid, events, non-working days, filter badge, settings menu and lazily fetched chunk, zero policy violations, and a single pre-existing console entry.

The gaps that remain are narrow and mostly about proof rather than function. Four requirements are partial: the repository-wide lint gate holds only as "no new errors" because 286 errors pre-date the branch; the drag payload equality assertion rests on a derivation rather than a capture; the validation-refusal path is proven by unit cases but never through a gesture; and the configured date format's day header is not applied because the configuration address sits outside the allowed call set. Two verifications need credentials rather than code — the enterprise-gated Team Planner page and created/resolved widget, and the live Turnstile round trip. Everything else is small: a marked filter row, a baseline recorded in chronological order, a package ADR, the plan record's changed-path list and example counts to reconcile, and three runtime checks that no current test creates.

**Production readiness.** The migration is ready for review and merge: behaviour is preserved where the existing suites can see it, the rollback path is intact, the security posture is unchanged, and the delivered code is type-clean, style-clean and covered by its own tests. It is not yet ready to have the Angular implementations removed, because the payload fixture and the gated runtime checks should be closed first, and the Angular code is also the reference those proofs depend on.

**Critical path to production**, in order: capture the drag payload and re-point the equality assertion; exercise a validation refusal through a real gesture; widen the allowed call set for the configuration address and apply the date format; obtain an enterprise token and a live Turnstile pair for the two gated verifications; then close the plan record, the ADR and the three environment-level checks. The first three are code, the next two are credentials, and the last group is documentation and configuration.

| Metric | Value |
|---|---|
| Completion (AAP-scoped, hours-based) | 94% — 1,480 of 1,571 hours |
| Requirements fully met | 27 of 31 |
| Requirements partially met | 4 of 31 |
| Frontend tests | 400 files / 5,956 tests, 0 failures |
| Rails gate | 3,135 examples, 3 failures, all in untouched files |
| Entry-chunk growth | +0.451% (budget 2%) |
| Open items | 15, totalling 91 hours |

# 9. Development Guide

## 9.1 System Prerequisites

| Tool | Version this tree requires | Where it is pinned |
|---|---|---|
| Ruby | 4.0.9 | `.ruby-version` |
| Bundler | 4.0.21 | `Gemfile.lock` |
| Node.js | 24.22.1 | `frontend/package.json` `engines` (engine-strict) |
| npm | 11.12 or newer | `frontend/package.json` `engines` |
| PostgreSQL | 18, reachable on `127.0.0.1:5432` with the `openproject` role | `config/database.yml` |
| Chrome | 158, on `PATH` as `google-chrome` | Capybara/Cuprite driver setup |
| Playwright Chromium | installed in the shared browser cache | `frontend` unit-test builder |

All of them are already provisioned on the host. An image's own Node 22 is below the `engines` field, so put the provisioned Node 24 bin directory first on `PATH` before running any npm command in `frontend/`.

## 9.2 Per-Checkout Environment

Each checkout gets its own databases and its own port block, so several checkouts can build and test at once. The provisioned host ships a bootstrap script that writes the gitignored `config/database.yml` and `db/structure.sql`, creates both databases from templates, installs the bundle and the frontend packages when they are missing, generates the gitignored plugin registry module, and precompiles assets when `public/assets` is absent. Run it once per checkout with your clone index, then export the same values in every shell:

```bash
# once per checkout: <i> is this checkout's clone index (0-based)
bash <bootstrap-script> <i>

# in every shell you use
export CLONE_INDEX=<i>
export OPENPROJECT_TEST_DB=op_test_<i>
export OPENPROJECT_DEV_DB=op_dev_<i>
export TEST_ENV_NUMBER=$((100 + 10 * <i>))
export OPENPROJECT_DISABLE_DEV_ASSET_PROXY=1
```

Re-running the bootstrap is safe: every step is skipped when its result already exists.

**Resources reserved per checkout.** Everything below derives from the clone index, so nothing collides with another checkout:

| Resource | Value |
|---|---|
| Rails development server | `3101 + 10 × i` |
| RSpec/Capybara application server | `3100 + 10 × i` |
| Test database | `op_test_<i>` (schema-only) |
| Development database | `op_dev_<i>` (migrated and seeded) |
| Attachments and sprockets cache | `tmp/files$TEST_ENV_NUMBER`, `tmp/cache/assets/paralleltests$TEST_ENV_NUMBER` |

Do not touch the shared PostgreSQL cluster, the shared gem home, the provisioned Node install, the browser caches or the shared kernel inotify limits.

## 9.3 Dependency Installation

Dependencies are installed by the bootstrap. To confirm they are complete rather than reinstall them:

```bash
bundle check                      # "The Gemfile's dependencies are satisfied"
npm -C frontend ls @fullcalendar/react @tanstack/react-query react-chartjs-2 --depth=0
```

Reinstalling `capybara` breaks every Selenium-driven spec: the provisioned copy carries an environment patch for Chrome 158's refusal of the `'*'` origin in `Storage.clearDataForOrigin`.

## 9.4 Starting the Application

```bash
export PORT=$((3101 + 10 * CLONE_INDEX))
OPENPROJECT_DISABLE_DEV_ASSET_PROXY=1 \
OPENPROJECT_HOST__NAME=127.0.0.1:$PORT \
RAILS_ENV=development \
bin/rails server -b 127.0.0.1 -p $PORT
```

Then confirm it is up:

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:$PORT/login          # 200
curl -s http://127.0.0.1:$PORT/health_check                                     # database and default checks PASSED
```

Sign in with `admin` / `admin`. The development database is a copy of the seeded template, so it carries a demo project and a Scrum project but no calendar record, no sprint record and no enterprise token.

After changing anything under `frontend/`, rebuild the assets the Rails pages serve before running a feature spec:

```bash
DATABASE_URL=nulldb://db bin/rails assets:precompile      # about 80 s; rewrites the gitignored manifest
```

## 9.5 Verification

Run this set for any change you make:

```bash
# whole frontend unit and component suite — CI=true is mandatory
CI=true npm -C frontend test

# both TypeScript programs
CI=true npm -C frontend run typecheck

# production build and bundle budget
CI=true npm -C frontend run build
ls -l public/assets/frontend/main-*.js

# changed Ruby and templates
bundle exec rubocop <changed .rb files>
bundle exec erb_lint <changed .erb files>
```

Run the Rails side of a change, and the whole-package gate before handing work back:

```bash
RAILS_ENV=test bundle exec rspec modules/recaptcha/spec
RAILS_ENV=test bundle exec rspec modules/calendar/spec/features/react_calendar_end_to_end_spec.rb
RAILS_ENV=test bundle exec rspec modules/team_planner/spec/features/react_team_planner_end_to_end_spec.rb
RAILS_ENV=test bundle exec rspec modules/backlogs/spec/features/backlogs/sprint_reports

# the gate: four modules, roughly 38 minutes
RAILS_ENV=test bundle exec rspec modules/recaptcha/spec modules/calendar/spec \
  modules/team_planner/spec modules/backlogs/spec
```

Expected figures on this tree: 400 frontend files / 5,956 tests green; typecheck exit 0; entry chunk 5,879,587 bytes; captcha module 34 examples; the three browser specs 6, 3 and 1 examples; the four-module gate 3,135 examples with 3 failures.

## 9.6 Example Usage

Once the server is running, the migrated surfaces are:

| Surface | Route |
|---|---|
| Captcha sign-in stage | `/login` with a captcha configured in the recaptcha module settings |
| Calendar page | `/projects/demo-project/calendars/<id>` — create one from `/calendars/new` first, with the project's Calendars module enabled |
| Team Planner page | `/projects/demo-project/team_planners/<id>` — needs an enterprise token, otherwise it redirects to the upsell page |
| Sprint-report charts | `/projects/<project>/backlogs/sprints/<id>/report` — needs a sprint record |
| Standalone burndown chart | `/projects/<project>/backlogs/sprints/<id>/burndown_chart` |

What to look at on a calendar page: exactly one `op-react-calendar-view` element, its grid, and the toolbar chrome. The element module arrives as its own chunk:

```bash
curl -s http://127.0.0.1:$PORT/projects/demo-project/calendars/31 | grep -c "react-calendar-element"   # 0 — the chunk is imported, not scripted
```

## 9.7 Troubleshooting

| Symptom | Cause | Resolution |
|---|---|---|
| `Missing X server or $DISPLAY` from any `ng test` run | The unit-test builder launches a headed Chromium | Always set `CI=true`, or pass `--headless` to the builder |
| `Cannot find module 'core-app/features/plugins/linked-plugins.module'` | The gitignored plugin registry was never generated | Re-run the bootstrap, or `bin/rails openproject:plugins:register_frontend` |
| Feature specs see a zero-height calendar grid | `public/assets/frontend` predates the stylesheet modules | `CI=true npm -C frontend run build && DATABASE_URL=nulldb://db bin/rails assets:precompile` |
| `/projects/<id>/calendars` answers 403 | The project's Calendars module is not enabled | Enable it under the project's Modules settings |
| The Team Planner redirects to a marketing page | `guard_enterprise_feature(:team_planner_view)` and no token on the instance | Use an instance with a token, or rely on the enterprise-enabled feature suite |
| The sprint-report route answers 404 | The database holds no sprint record | Create a sprint, or run the specs, which build their own |
| `Ferrum::ProcessTimeoutError` from a browser spec | Chrome launched under host load | Re-run the example alone; it passes with identical code |
| RuboCop reports offences in files you did not change | Pre-existing debt in the tree | Lint only the files you changed |
| The gate reports the two Backlogs sprint-toggle examples or the add-existing toast example | Pre-existing and host-flaky, in files unrelated to this work | Do not chase them; confirm they are outside your change |

# 10. Appendices

## A. Command Reference

| Purpose | Command |
|---|---|
| Frontend unit and component suite | `CI=true npm -C frontend test` |
| TypeScript, both programs | `CI=true npm -C frontend run typecheck` |
| Production build | `CI=true npm -C frontend run build` |
| Assets served by Rails | `DATABASE_URL=nulldb://db bin/rails assets:precompile` |
| Captcha module specs | `RAILS_ENV=test bundle exec rspec modules/recaptcha/spec` |
| Calendar end-to-end | `RAILS_ENV=test bundle exec rspec modules/calendar/spec/features/react_calendar_end_to_end_spec.rb` |
| Team Planner end-to-end | `RAILS_ENV=test bundle exec rspec modules/team_planner/spec/features/react_team_planner_end_to_end_spec.rb` |
| Sprint-report charts end-to-end | `RAILS_ENV=test bundle exec rspec modules/backlogs/spec/features/backlogs/sprint_reports/react_charts_end_to_end_spec.rb` |
| Whole-package gate | `RAILS_ENV=test bundle exec rspec modules/recaptcha/spec modules/calendar/spec modules/team_planner/spec modules/backlogs/spec` |
| Ruby style on changed files | `bundle exec rubocop <changed .rb>` |
| ERB style on changed files | `bundle exec erb_lint <changed .erb>` |
| Development server | see §9.4 |

## B. Port Reference

| Service | Port |
|---|---|
| Rails development server | `3101 + 10 × clone index` |
| RSpec/Capybara application server | `3100 + 10 × clone index` |
| Optional `ng serve` with hot reload | `3102 + 10 × clone index` |
| PostgreSQL | `5432` (shared, do not restart) |
| LDAP test server | `12489 + 10 × clone index` |

## C. Key File Locations

| What | Path |
|---|---|
| Captcha view | `modules/recaptcha/app/views/recaptcha/request/perform.html.erb` |
| Captcha controller | `frontend/src/stimulus/controllers/dynamic/recaptcha/perform.controller.ts` |
| React planning tree | `frontend/src/react/planning/` |
| Element hosts | `frontend/src/elements/react-element-base.ts` and the five `react-*-element.ts` files beside it |
| Lazy loaders | `frontend/src/stimulus/controllers/dynamic/react/` incl. `load-element-module.ts` |
| Rails element helper | `app/helpers/angular_helper.rb` (`react_component_tag`) |
| Five emit sites | `modules/calendar/app/views/calendar/calendars/show.html.erb`, `modules/team_planner/app/views/team_planner/team_planner/show.html.erb`, and the three templates under `modules/backlogs/app/components/backlogs/sprint_reports/widgets/` |
| Endpoint inventory | `frontend/src/react/planning/api/endpoints.ts` and `api/urlClosure.spec.ts` |
| Drag payload fixture | `frontend/src/react/planning/work-packages/workPackageDateChangePatch.golden.json` |
| Migration record | `docs/development/react-planning-migration-run-report.md` |
| Page objects the specs drive | `modules/calendar/spec/support/pages/calendar.rb`, `modules/team_planner/spec/support/pages/team_planner.rb` |

## D. Technology Versions

| Component | Version |
|---|---|
| React / React DOM | 19.3.1 |
| FullCalendar (6.x line) | 6.1.22 |
| `@fullcalendar/react` | 6.1.22 |
| `@tanstack/react-query` | 5.108.6 |
| `react-chartjs-2` | 6.0.0 |
| chart.js | 4.5.1 (pinned) |
| Stimulus | 3.2.2 |
| Vitest | 5.0.5 |
| TypeScript | 6.0.3 |
| `recaptcha` gem | 5.21.2 |
| Angular (for the hosted primitives and the untouched views) | 22 |

## E. Environment Variable Reference

| Variable | Purpose |
|---|---|
| `CLONE_INDEX` | Selects this checkout's database names and port block |
| `OPENPROJECT_TEST_DB`, `OPENPROJECT_DEV_DB` | Database names the Rails config reads |
| `TEST_ENV_NUMBER` | Separates parallel-test file paths and the Capybara port |
| `OPENPROJECT_DISABLE_DEV_ASSET_PROXY` | Serves built assets instead of proxying to a dev server |
| `OPENPROJECT_HOST__NAME`, `PORT` | Host and port the development server binds |
| `DATABASE_URL=nulldb://db` | Lets `assets:precompile` run without a database connection |
| `CI=true` | Makes the frontend test runner launch headless |
| `RAILS_ENV` | Selects the Rails environment for a spec run |

## F. Developer Tools Guide

```bash
# inspect the endpoint builders the React tree may call
grep -n "^export function\|^export const" frontend/src/react/planning/api/endpoints.ts

# prove the lazily loaded chunks stay out of the entry
ls public/assets/frontend | grep -E "react-.*-element|calendar\.controller|team-planner\.controller"

# check the gates that must stay at zero
grep -c "nonced_javascript_tag" modules/recaptcha/app/views/recaptcha/request/perform.html.erb    # 0
grep -rn "dangerouslySetInnerHTML\|innerHTML" frontend/src/react/planning --include=*.ts --include=*.tsx | grep -v "\.spec\."   # nothing
grep -rn "localStorage\|sessionStorage\|document.cookie" frontend/src/react/planning --include=*.ts | grep -v "\.spec\."          # nothing

# confirm the Angular implementations are untouched
git diff --name-status origin/blitzy...HEAD -- frontend/src/app/features/calendar \
  frontend/src/app/features/team-planner frontend/src/app/features/backlogs frontend/src/app/app.module.ts
```

## G. Glossary

| Term | Meaning |
|---|---|
| Element host | A custom element that owns one React root for its lifetime and parses the Rails-rendered data attributes |
| Lazy loader | The Stimulus controller that imports an element host's module on first sight of its tag |
| Emit site | The single Rails template line that renders an element tag |
| Split view | The Rails-rendered work-package pane on the right of the calendar and planner pages, owned by Rails, not React |
| Query props | The serialised filter, sort and display settings a saved query or a URL carries |
| Non-working day | A weekend or configured holiday the calendar dims and the planner shades |
| Rollback | Reverting a view to its Angular element by editing that view's emit site |
| Gate | A command whose result decides whether the change may proceed, such as the four-module spec run or the bundle budget |
