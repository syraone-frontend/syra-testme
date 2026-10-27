# Frontend error report — results

**Branch:** `fix/frontend-error-report` (from `main @ a6d8d1a`) · **Date:** 2026-10-27
**Source:** `syra-frontend-handoff.pdf` (transcribed to `docs/superpowers/specs/2026-10-24-frontend-handoff.md`)
**Plan:** `docs/superpowers/plans/2026-10-26-frontend-error-report.md`

## Summary

All **39 open items** in the hand-off (8 P0, 19 P1, 12 P2) were verified to still exist on `main`, fixed, and covered by unit tests. The optional extras the hand-off suggested are included, plus the backfill of ~200 missing translations in 7 languages.

| Check | Before (`main`) | After (branch) |
|---|---|---|
| Unit tests | 329 passed, **3 failed** | **504 passed, 0 failed** (83 files) |
| Production build | entry JS 3,221 kB (763 kB gzip) | entry JS **311 kB (82 kB gzip)**; each language a separate chunk |
| ESLint (`.js` + `.jsx`) | 4 errors | 4 errors — the same 4, all pre-existing; **none added** |
| Locales complete vs `en` | ar, ur missing 7 keys; 7 languages missing 200 keys each | all 10 complete; placeholders match `en` (now tested) |

21 commits · 101 files changed · +7,224 / −692 lines (most of the additions are translations and tests).

## How it was verified

1. **Exists on `main`:** each item was checked against the code at `a6d8d1a` before any change (the report's line numbers matched exactly).
2. **Test-first:** every fix has tests that failed before the change and pass after it.
3. **Two reviews per task:** an independent reviewer checked each task against the hand-off text and for code quality; 2 tasks needed a fix round (leave-page warning during uploads; funnel tile label).
4. **Whole-branch review** on the most capable model, then one fix wave for its findings (1 important, 8 minor), then a re-review: all addressed.
5. **Final runs:** full suite 504/504, production build OK, lint shows no new errors.

**Not done:** a manual click-through in a real browser on the local stack. Everything above is automated. Before merging, walk the "How to see it" steps (see the end of this report) for at least the P0 items.

## Items

| Prio | ID | Fix | Commit(s) |
|---|---|---|---|
| P0 | C1c-a | Identity page shows network / timeout / server-error messages with a next step; photos kept; 120 s precheck timeout | 46de3a2 |
| P0 | N1a | Exam is submitted **before** recordings upload; Retry re-sends the same recording; "Continue to results"; one failed source doesn't block the others | 6a7ada3, bc3c9b7 |
| P0 | N1c | Submit errors handled by status (paused / not verified / removed) instead of always showing "Submitted" | 6a7ada3, f77da3c |
| P0 | M1 | Result page never flashes "0% PASSED"; neutral badge when there is no pass mark; staff always see the score | 584ab47, f77da3c |
| P0 | M2-h | Integrity % comes from the backend summary; timeout/upload/review rows no longer count; "In progress" / "No proctoring data" instead of a fake 100% | 9318dfe, f77da3c |
| P0 | U9a | Page changes no longer wait ~1 s or mount the page twice | 3fd491a |
| P0 | U9b | Languages load on demand (entry JS 3.2 MB → 311 kB); no English flash for Arabic/Urdu users | 4f3cc23 |
| P0 | U4b | "Built with Spline" badge removed after the scene loads | a6b4ea5 |
| P1 | C1c-b | App language sent as `Accept-Language` on every API call | 86dd7a4 |
| P1 | C1c-c-409 | Identity 409 retries automatically once | 46de3a2 |
| P1 | C1c-d | ID-number field becomes required, focused, validated (6–24 chars, ≥4 digits); one bullet instead of two | f9781ba |
| P1 | C1c-e | `IDENTITY_NOT_MATCHED` shows a sentence; unknown codes show a generic message | f9781ba |
| P1 | EXAM-404 | Removed attempt shows a message and a button back to the test | 6a7ada3 |
| P1 | N1b | No stuck "99%"; retry counter; background job polled until saved | 6a7ada3, f77da3c |
| P1 | N1d | Countdown anchored to the server clock; opening at 00:00 auto-submits | 68ecf93 |
| P1 | N1e | Paused banner; answers and Submit disabled; resumes automatically; refused answers retried on resume | 68ecf93, f77da3c |
| P1 | U2 | My Attempts shows "—" while loading instead of zeros | 0a05b04 |
| P1 | result-upload-refresh | Result page polls the recording count for up to 10 minutes | 584ab47 |
| P1 | funnel-conversion-over-100 | "Attempts per learner" instead of a % that can exceed 100 | 61a3233, 048c551 |
| P1 | U5 | QUESTIONS / SESSIONS / ATTEMPTS cards correct on every tab | 61a3233 |
| P1 | auth-429-ui | Translated "Too many attempts, try again in N s" with a countdown on all four auth pages | 49ca04e |
| P1 | attempt-import-partial | CSV import warns "Imported X of Y; Z skipped" and keeps skipped rows visible | 4fb7aa0 |
| P1 | U9c | Permissions fetched once per load; page code downloads in parallel with login check | 3fd491a |
| P1 | U4a | Spline viewer pinned to 2.0.106; useless cover div removed | a6b4ea5 |
| P1 | U4c | "VAR EXAM" as product name everywhere; "© SYRA" as company | a6b4ea5 |
| P1 | CI-locales | ar/ur keys added; 7 other languages backfilled; test now checks all 9 languages and placeholders | 8fd3463, 4e65c59, f77da3c |
| P1 | CI-managetest | Outdated test rewritten (archived locks, published editable, confirm-before-save) | 8fd3463 |
| P2 | C1c-c-503-400 | Image errors add a "retake your photos" hint and highlight the buttons | 46de3a2 |
| P2 | RESOLVE-LITERALS | Attempt-limit errors detected by status, not English text | 46de3a2 |
| P2 | N1g | Paused banner says the timer keeps running | 68ecf93 |
| P2 | timed-out-tab | Dead "Timed Out" tab removed | 0a05b04 |
| P2 | U3-completed-stat | My Attempts "Completed" → "Submitted" | 0a05b04 |
| P2 | upload-label-i18n | Upload status and Camera/Screen labels translated | 9318dfe, f77da3c |
| P2 | attempt-status-label-i18n | Status badges translated ("In progress", "Submitted", "Graded") | 0a05b04 |
| P2 | U3 | Home "Completion" → "Submitted"; admin funnel "Attempt → Submitted" | 0a05b04, 61a3233 |
| P2 | wizard-409-404-detail | Wizard autosave/create show the real error; a name conflict returns to step 1 | 4fb7aa0 |
| P2 | roles-default-rows | "Proctoring Admin" row kept on Restore Defaults and after Save | 4fb7aa0 |
| P2 | live-monitor-ws-4403 | Live Monitor stops reconnecting when access is denied and says why | 4f7c427, f77da3c |
| P2 | U9d | Fonts no longer block first paint; only the selected language's font loads | 4f3cc23 |

Also: `frontend/vitest.config.js` per-test timeout raised to 15 s (ecda09d) so heavy page tests don't time out on slower machines.

## Decisions to confirm

| # | Decision | Why | If wrong |
|---|---|---|---|
| 1 | Integrity % = 100 − 18×HIGH − 9×MEDIUM (LOW no longer counts) | Matches the dashboard and Candidates pages; the hand-off recommended it but asked for product confirmation | One-line change |
| 2 | Removing the Spline badge goes around Spline's attribution setting | Decided in the hand-off ("hide in code"); owner's call | Revert one function |
| 3 | Sidebar shows "VAR EXAM" with no version number (was "syra v1.0") | The hand-off asked to decide whether to show a version | Add it back |
| 4 | While paused, learners can still move between questions (answering and Submit are disabled) | The hand-off lists disabling answers and Submit | Disable navigation too |
| 5 | The "Timed Out" tab was removed rather than backed by a new backend flag | Hand-off default | Needs a backend field |

## Needs native-speaker review

New text was translated by the implementers, not by native speakers: every new message in all 9 languages, and the ~1,400 backfilled strings in am, id, si, ne, hi, fil, bn. Known rough spots: the Arabic upload row label reads "الكاميرا تسجيل" (word order, built from two keys); Nepali uses "पुल" for "pool"; the Amharic date picker uses a 9:00 clock rather than the Ethiopian clock.

## Known small leftovers (not blocking)

- If a learner clicks Submit within a split second of an admin resuming a paused exam, answers refused during the pause can still be lost (narrow race; same pattern as the existing tab-hide save).
- The countdown's server-time correction needs the `Date` header; it works on prod (same origin). A cross-origin API would need `Access-Control-Expose-Headers: Date`, otherwise it falls back to the device clock.
- `npm run lint` only checks `.js` files (ESLint 8 skips `.jsx` in folders without `--ext`), so most components are never linted in CI. Pre-existing; worth fixing separately.
- Some new tests use real-time waits (Live Monitor, route transition) and add a few seconds to the suite.

## Backend follow-ups (from the hand-off, not done here)

`deadline` / `server_now` on AttemptRead (replaces the Date-header heuristic); `passed` / `passing_score` on AttemptRead; one `integrity_score` so every page shows the same number; `learners_with_attempts` and `passed_attempts` on the dashboard; `closed_by_timeout` if the Timed Out tab should return; a timeout for stale "processing" upload rows; `accept()` before `close(4403)` on the Live Monitor socket; stable error codes for resolve errors; "SYRA LMS" → "VAR EXAM" in emails.

## Running the checks locally

Tests need Node ≥ 20.19 (Node 20.14 can't load jsdom 28):

```bash
cd frontend
npm run test -- --run      # expect 83 files, 504 passed
npm run build              # entry index-*.js ≈ 311 kB
```

Manual checks: log in with the seeded accounts (`admin@example.com`, `instructor@example.com`, `student1@example.com`, `sandbox.learner@example.com`) and follow each item's "How to see it" step from the hand-off (e.g. DevTools → Offline on the identity page, admin Pause during an exam, Arabic language for translated errors).
