# Frontend Error-Report Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close all 39 open frontend items in the error-report hand-off, each verified present, fixed, and covered by a test.

**Architecture:** Fixes stay inside the existing pages; shared behaviour goes into four small helpers (`services/api.js` error flags, `utils/rateLimit.js`, `utils/proctoringLabels.js`, `utils/assessmentAdapters.js`) that later tasks consume. No backend changes.

**Tech Stack:** React 18, React Router 6, axios, framer-motion, Vite 5, Vitest 4 + Testing Library (jsdom).

**Spec:** `docs/superpowers/specs/2026-10-24-frontend-handoff.md` (transcribed from `syra-frontend-handoff.pdf`, checked 2026-10-24 against `main @ a6d8d1a`). Each task names the spec item IDs it closes; the spec's CHANGE / BACKEND CONTRACT / HOW TO TEST text for that ID is the requirement.

## Global Constraints

- Branch: `fix/frontend-error-report` off `main @ a6d8d1a`. One commit per task.
- Unit tests live in `_workspace_nonruntime/tests/frontend/src/` mirroring `frontend/src/`; never in `frontend/src`.
- Run tests with Node ≥ 20.19 (local Node 20.14 cannot load jsdom 28): `PATH="<node20.20>:$PATH" node scripts/run-vitest.mjs --run` from `frontend/`.
- Baseline before any change: 3 failed / 329 passed (the two locale parity tests and the AdminManageTestPage published-lock test).
- Every new locale key is added to all 10 files in `src/locales/` (en, ar, ur, am, id, si, ne, hi, fil, bn) with a real translation; ar/ur parity is enforced by `locales/index.test.js`.
- Error bodies are `{"detail": "<sentence>"}`. Never branch on `detail` text; branch on HTTP status.
- Do not localize or reword the three resolve messages on either side.
- Product decisions (spec "Product decisions"): timer keeps running while paused; 'Completion' and My Attempts 'Completed' become 'Submitted' (rename only); hide the Spline badge in code; product name `VAR EXAM`, company name `SYRA`.
- Learner-facing error copy points to "your test administrator", never a support contact.

## Spec Coverage

Every item in the spec, including its optional frontend extras, maps to a task. Backend-only follow-ups are not frontend work; they are listed in the final report (Task 17).

| Spec ID | Prio | Task | Optional extras included |
|---|---|---|---|
| C1c-a | P0 | 3 (+2) | `isNetworkError`/`isTimeout` flags in api.js; 120 s precheck timeout |
| N1a | P0 | 5 | — |
| N1c | P0 | 5 | Result subtitle from `attempt.status` (Not submitted yet + Resume) |
| M1 | P0 | 7 | — |
| M2-h | P0 | 9 | Timeout note shown in the Timeline with a neutral 'info' style |
| U9a | P0 | 14 | `MotionConfig reducedMotion="user"` |
| U9b | P0 | 15 | `json: { stringify: true }`; dead `@mui` chunk rule removed |
| U4b | P0 | 16 | — |
| C1c-b | P1 | 2 | Header also on the raw refresh call |
| C1c-c-409 | P1 | 3 | — |
| C1c-d | P1 | 4 | — |
| C1c-e | P1 | 4 | — |
| EXAM-404 | P1 | 5 | — |
| N1b | P1 | 5 | — |
| N1d | P1 | 6 | — |
| N1e | P1 | 6 | — |
| U2 | P1 | 8 | — |
| result-upload-refresh | P1 | 7 | — |
| funnel-conversion-over-100 | P1 | 10 | `Math.min(100, …)` guard on the generic formula |
| U5 | P1 | 10 | SESSIONS/ATTEMPTS cards always loaded (cheap lists) |
| auth-429-ui | P1 | 11 (+2) | `err.retryAfterSeconds` set in the interceptor |
| attempt-import-partial | P1 | 12 | Skipped rows listed and kept in the preview (student-id rows) |
| U9c | P1 | 14 | Route chunk import started in parallel with auth |
| U4a | P1 | 16 | `feat3d/` source copy synced (pinned viewer, no cover div) |
| U4c | P1 | 16 | Favicon placeholder deleted; unused Footer deleted |
| CI-locales | P1 | 1 + 18 | Backfill the 200 missing keys in am, id, si, ne, hi, fil, bn and extend the completeness test to all 9 locales |
| CI-managetest | P1 | 1 | Published-test Save shows the confirm step before calling the API |
| C1c-c-503-400 | P2 | 3 | Retake/Upload buttons highlighted on 400 |
| RESOLVE-LITERALS | P2 | 3 | — |
| N1g | P2 | 6 | — |
| timed-out-tab | P2 | 8 | — |
| U3-completed-stat | P2 | 8 | — |
| upload-label-i18n | P2 | 9 | Source names (Camera/Screen) localized |
| attempt-status-label-i18n | P2 | 8 | — |
| U3 | P2 | 8 + 10 | Admin funnel step 'Attempt → Submitted' |
| wizard-409-404-detail | P2 | 12 | On 409, jump to step 1 so the title field is visible |
| roles-default-rows | P2 | 12 | `utils/permissions` test asserting the row |
| live-monitor-ws-4403 | P2 | 13 | — |
| U9d | P2 | 15 | — |

"Checked and needing no work" (RESOLVE-400, N1f, attempt-list-lag, wizard-node-picker, auth-refresh-429, schedule-404-user-not-found): re-checked in Task 17, no change expected.

## Review Focus

1. Arabic (RTL) users: every new message renders from `t()`; nothing new is matched on English text. Each task with new copy asserts the `ar` string in one test.
2. Double submit / double navigation in the exam page after the submit-first reorder (Task 5): Submit, auto-submit and Retry must never POST `/submit` twice. Task 5 asserts `submitAttempt` called exactly once across a failed upload + Retry.
3. Network loss mid-flow (identity Confirm, exam submit, uploads): photos/answers stay in state and the action button is re-enabled. Tasks 3 and 5 assert the button is enabled after a rejected call.
4. Timers and intervals left running after unmount (paused polling, result polling, 429 cooldown, upload job polling): each owning task asserts no further mock calls after `unmount()`.
5. Staff vs learner visibility on the result page (Task 7): an ADMIN/INSTRUCTOR must still see the score on 'Admin only' tests.

---

### Task 1: Make CI green (CI-locales, CI-managetest)

**Files:**
- Modify: `frontend/src/locales/ar.json` (after `admin_videos_delete_failed`), `frontend/src/locales/ur.json` (same place)
- Modify: `_workspace_nonruntime/tests/frontend/src/pages/Admin/AdminManageTestPage/AdminManageTestPage.test.jsx:288-302`

- [ ] **Step 1: Confirm the issues exist** — run the suite; expect exactly the 3 baseline failures.
- [ ] **Step 2: Add the 7 keys** `admin_videos_play, _pause, _mute, _unmute, _fullscreen, _seek_aria, _volume_aria` to ar and ur using the spec's suggested strings.
- [ ] **Step 3: Rewrite the obsolete test** as `locks report review toggles when a test is archived` (mock status `ARCHIVED`, same 5 `disabled === true` assertions) and add `keeps report review toggles editable on a published test` (status `PUBLISHED`, same 5 labels `disabled === false`), plus `asks to confirm before saving a published test` (first Save click shows `admin_manage_btn_confirm_save_published` and does not call `updateTest`; second click does).
- [ ] **Step 4: Run the suite** — Expected: 0 failed.
- [ ] **Step 5: Commit** `test: fix ar/ur video keys and archived-lock test (CI-locales, CI-managetest)`

### Task 2: API layer — language header and error flags (C1c-b)

**Files:**
- Modify: `frontend/src/services/api.js` (request interceptor ~274-292, error interceptor ~306-330, refresh call ~254-258)
- Create: `frontend/src/utils/rateLimit.js`
- Test: `_workspace_nonruntime/tests/frontend/src/services/api.language.test.js`, `.../utils/rateLimit.test.js`

**Interfaces — Produces:**
- Every request carries `Accept-Language: <localStorage.syra_lang>` when set (try/catch around storage).
- Rejected axios errors carry `err.isNetworkError: boolean` (no response), `err.isTimeout: boolean` (`ECONNABORTED` or timeout message), `err.retryAfterSeconds: number|null` (only for 429).
- `readRetryAfterSeconds(err): number|null` — null unless status 429; else `parseInt(headers['retry-after'])`, falling back to `60` when missing/NaN/≤0.

- [ ] **Step 1: Failing tests** — `sends app language`: syra_lang=`ar`, mock adapter, assert `headers['Accept-Language'] === 'ar'`; `omits header when unset`; `flags network and timeout errors`; `readRetryAfterSeconds` cases: non-429 → null, `'30'` → 30, missing → 60, `'abc'` → 60.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** the header, the flags and `utils/rateLimit.js`; interceptor sets `err.retryAfterSeconds = readRetryAfterSeconds(err)`.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `feat(api): send app language and tag network/timeout/429 errors`

### Task 3: Identity page errors (C1c-a, C1c-c-409, C1c-c-503-400, RESOLVE-LITERALS)

**Files:**
- Modify: `frontend/src/pages/VerifyIdentityPage/VerifyIdentityPage.jsx:301-343`, `frontend/src/services/attempt.service.js:26-27`
- Modify: all 10 locale files
- Test: `_workspace_nonruntime/tests/frontend/src/pages/VerifyIdentityPage/VerifyIdentityPage.test.jsx`

**Interfaces — Consumes:** `err.isNetworkError`, `err.isTimeout`, `err.isCanceled` (Task 2).
**New keys:** `verify_network_error`, `verify_timeout_error`, `verify_server_error`, `verify_attempt_restarted`, `verify_retake_hint` (copy from spec C1c-a / C1c-c-409 / C1c-c-503-400).

- [ ] **Step 1: Failing tests** — precheck rejects with (a) no response → network text; (b) `ECONNABORTED` → timeout text; (c) 500 → server text, never "Internal server error"; (d) 409 then success → `clearAttemptId` called, `resolveAttempt` twice, navigates to `/tests/:id/rules`; (e) 409 twice → `verify_attempt_restarted`; (f) 400 `'Unable to read images'` → detail + retake hint; (g) 503 → detail, Confirm enabled; (h) `resolveAttempt` rejects 400 with Arabic detail → `journey_start_error:<id>` stored, navigate to rules; (i) precheck 400 stays inline. In every error case Confirm is enabled afterwards.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** — extract `submitPrecheck({ retried })`; `resolveAttempt` in its own try/catch branching on status 400 (no string matching); precheck catch branches canceled → return, network/timeout, ≥500 except 503, 409 auto-retry once, 400 detail + hint with the Retake and Upload ID buttons highlighted (error style class), else detail. `precheckAttempt` uses `{ timeout: 120000 }`.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `fix(identity): actionable precheck errors, 409 auto-retry, status-based resolve handling`

### Task 4: Identity reasons and manual ID (C1c-d, C1c-e)

**Files:**
- Modify: `frontend/src/pages/VerifyIdentityPage/VerifyIdentityPage.jsx:31-44, 87-90, 317-321, 383-389, 462-473`; all 10 locales
- Test: same test file as Task 3

**Interfaces — Produces:** `isValidIdToken(value: string): boolean` (exported from `VerifyIdentityPage.jsx` helpers or `utils/idToken.js`): strip non-alphanumerics, length 6–24, ≥4 digits.
**New keys:** `verify_reason_identity_not_matched`, `verify_reason_unknown`, `verify_reason_id_text_invalid`, `verify_id_number_required`, `verify_id_number_invalid_hint`; reword `verify_reason_id_text_missing` per spec.

- [ ] **Step 1: Failing tests** — `IDENTITY_NOT_MATCHED` → sentence; unknown code → generic text (no raw code); both ID reasons → one bullet, focus on `#identity-id-number`, label shows required; typing `12345` shows inline hint and sends no request; `A1234567` is sent as `id_text`; typed ID rejected again → `verify_reason_id_text_invalid`; `isValidIdToken` unit cases.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** `needsManualId`, dedup, focus/scroll, client validation, new mappings.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `fix(identity): readable reasons and guided manual ID entry`

### Task 5: Exam submit and uploads (N1c, EXAM-404, N1a, N1b)

**Files:**
- Modify: `frontend/src/pages/Proctoring/Proctoring.jsx:369, 418-423, 757-976, 1014-1136, 1770-1856`
- Modify: `frontend/src/utils/attemptSession.js`, `frontend/src/pages/RulesPage/RulesPage.jsx:194-206`, `frontend/src/pages/Attempts/Attempts.jsx:136`, `frontend/src/pages/AttemptResult/AttemptResult.jsx:455-458`; all 10 locales
- Test: `_workspace_nonruntime/tests/frontend/src/pages/Proctoring/Proctoring.submit.test.jsx` (new), `.../utils/attemptSession.test.js`

**Interfaces — Produces:** `setAttemptTestId(testId)`, `getAttemptTestId(): string|null`, `clearAttemptId()` also clears the test id. Navigation to the take page passes `{ state: { testId } }`.
**New keys:** `proctor_attempt_removed`, `proctor_continue_to_results`, `proctor_upload_retrying`, `proctor_upload_processing_background`, `result_not_submitted_yet`.

- [ ] **Step 1: Failing tests** — submit 409 + GET `{IN_PROGRESS, paused:true}` → no navigate, paused message; 400 + GET SUBMITTED → navigate `/attempts/:id`; 400 + GET IN_PROGRESS → error, no navigate; 404 on load or submit → removed view with button to `/tests/:testId` (or `/tests`); POST `/submit` happens before any upload; upload rejecting 503 → overlay shows submitted + 'Continue to results', no '99%'; Retry resends the same Blob and does not call submit again (`submitAttempt` called exactly once); camera ok + screen fails → camera upload still called; 202 + job_id → polls job status, 'complete' reported only after COMPLETED; job-status 503 → queued notice; polling stops on unmount.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** — submit-first flow (`finalizeAttemptSubmission` no longer navigates), status-based catch with `getAttempt` re-check (drop detail regexes), `Promise.allSettled` per source, keep prepared payload on failure, Retry = upload only, no retry on 4xx except 408/429, 503 capped at 2 tries, per-source status map, job polling every 4 s up to 2 min, attemptRemoved view; result page subtitle from `attempt.status`.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `fix(exam): submit before uploads, honest submit errors, removed-attempt recovery, real upload status`

### Task 6: Timer and paused state (N1d, N1e, N1g)

**Files:**
- Modify: `frontend/src/pages/Proctoring/Proctoring.jsx:141-217, 411-416, 1274-1295`, `frontend/src/components/ProctorOverlay/ProctorOverlay.jsx:643-687`; all 10 locales
- Test: `.../pages/Proctoring/Proctoring.timer.test.jsx` (new), `.../components/ProctorOverlay/ProctorOverlay.test.jsx`

**Interfaces — Produces:** `ProctorOverlay` prop `onPaused(detail)` (stored in a ref). Pure helper `computeTimeLeft(deadlineMs, offsetMs, nowMs): number` (seconds, ≥0) exported for tests.
**New keys:** `proctor_paused_title`, `proctor_paused_timer_running`, `proctor_time_up_unsaved`.

- [ ] **Step 1: Failing tests** — Date header 120 s ahead → initial timeLeft 120 s lower; Date.now +300 s with one tick → drops 300; started_at = now − limit − 10 s → auto-submit starts; answer save 409 + GET SUBMITTED → no 'will retry' text; WS `{type:'paused'}` → `onPaused` called; paused banner shows timer-running text, inputs and Submit disabled, countdown keeps decreasing; poll returns `paused:false` → banner clears; polling stops on unmount.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** deadline/offset refs, wall-clock tick + visibilitychange resync, expiry at load, 409 re-check in save/flush, paused state + 5 s poll.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `fix(exam): server-anchored countdown and paused state`

### Task 7: Result page (M1, result-upload-refresh)

**Files:**
- Modify: `frontend/src/pages/AttemptResult/AttemptResult.jsx:111-293, 537-670`; all 10 locales
- Test: `_workspace_nonruntime/tests/frontend/src/pages/AttemptResult/AttemptResult.test.jsx`

**New keys:** `result_no_pass_mark`, `result_in_progress_title`, `result_recordings_processing`.

- [ ] **Step 1: Failing tests** — spec M1 cases (a)–(e) and result-upload-refresh cases (0/2 + hint, 10 s later 2/2 and no more calls, submitted > 10 min ago → no polling, no calls after unmount).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** `detailsLoading`/`examLoaded` gating with Skeleton, tri-state `passed`, `isStaff` override, IN_PROGRESS card, summary-only polling every 10 s, `hasProctoringData = expected>0 || saved>0 || alerts>0`.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `fix(result): no premature verdict, live recording count`

### Task 8: My Attempts and Home (U2, timed-out-tab, U3-completed-stat, attempt-status-label-i18n, U3)

**Files:**
- Modify: `frontend/src/pages/Attempts/Attempts.jsx`, `Attempts.module.scss:185`, `frontend/src/pages/AttemptResult/AttemptResult.jsx:520,590`, `frontend/src/pages/Home/Home.jsx:220-227`, `frontend/src/utils/assessmentAdapters.js`; all 10 locales
- Test: `.../pages/Attempts/Attempts.test.jsx`, `.../pages/Home/Home.test.jsx`, `.../utils/assessmentAdapters.test.js`

**Interfaces — Produces:** `attemptStatusLabel(status: string, t): string` in `utils/assessmentAdapters.js` → `t('status_' + lower)`, fallback `status.replace('_',' ')`.
**Locale changes:** en `status_in_progress/submitted/graded/paused` → 'In progress' / 'Submitted' / 'Graded' / 'Paused'; `home_completion_rate` → 'Submitted' (all 10); My Attempts completed stat label → 'Submitted'. Remove the 'Timed Out' tab (keep its locale key).

- [ ] **Step 1: Failing tests** — pending list → no '0%' and no tab count; empty-then-retry keeps skeleton; no 'Timed Out' tab; stat label 'Submitted'; badge 'Submitted' in en and the ar string in ar; Home label 'Submitted'.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `fix(attempts): loading placeholders, real statuses, 'Submitted' wording`

### Task 9: Proctoring labels and integrity (upload-label-i18n, M2-h)

**Files:**
- Modify: `frontend/src/utils/proctoringLabels.js`, `frontend/src/pages/Admin/AdminManageTestPage/AdminManageTestPage.jsx:380-417`, `.../tabs/ProctoringTab.jsx:44-72`, `frontend/src/pages/Admin/AdminAttemptAnalysis/AdminAttemptAnalysis.jsx:142-162, 319-348, 368-381, 458-461, 509-529`, `frontend/src/services/admin.service.js:108`; all 10 locales
- Test: `.../utils/proctoringLabels.test.js`, `.../pages/Admin/AdminAttemptAnalysis/AdminAttemptAnalysis.test.jsx`

**Interfaces — Produces (proctoringLabels.js):** `translateUploadStatusLabel(label, t)` (6 spec labels → keys, unknown → raw); `translateRecordingSource(source, t)`; `NON_VIOLATION_EVENT_TYPES: Set<string>` (ATTEMPT_PAUSED, ATTEMPT_RESUMED, CERTIFICATE_REVIEW_APPROVED, CERTIFICATE_REVIEW_REJECTED, FACE_REAPPEARED, FACE_MATCH_RECOVERED, AUTO_SUBMITTED_TIMEOUT); `isViolationEvent(event): boolean` (false for `VIDEO_*` and the set). `adminApi.getAttemptSummary(id, opts)`.
**Decision applied:** integrity = `100 − 18·HIGH − 9·MEDIUM` (LOW term dropped, matching dashboard and Candidates; spec M2-h step 6 recommendation) — flagged in the report for product confirmation.

- [ ] **Step 1: Failing tests** — label map and fallback; source 'camera'/'screen' localized; ar 'Not uploaded' renders Arabic; spec M2-h cases (a)–(d); the AUTO_SUBMITTED_TIMEOUT row stays in the Timeline with the neutral 'info' class.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `fix(admin): localized upload labels; integrity from the backend summary`

### Task 10: Admin dashboard and Manage test cards (funnel-conversion-over-100, U3 funnel label, U5)

**Files:**
- Modify: `frontend/src/pages/Admin/AdminDashboard/DashboardOperations.jsx:21-22, 73-123`, `frontend/src/pages/Admin/AdminManageTestPage/AdminManageTestPage.jsx:2149-2152`; all 10 locales
- Test: `.../pages/Admin/AdminDashboard/DashboardOperations.test.jsx` (new), `.../pages/Admin/AdminManageTestPage/AdminManageTestPage.test.jsx`

**New keys:** `admin_dash_ops_attempts_per_learner`; funnel step label 'Attempt → Submitted'.

- [ ] **Step 1: Failing tests** — spec funnel case (no `/1\d\d% /`, '1.2' per learner, 67%, 50%, 0 learners → '—'); funnel step reads 'Attempt → Submitted'; QUESTIONS card shows 5 on `?tab=candidates` without calling getQuestions; SESSIONS and ATTEMPTS cards show their real counts on `?tab=candidates` (both lists loaded on every tab).
- [ ] **Step 2–4:** fail → implement → pass.
- [ ] **Step 5: Commit** `fix(admin): attempts-per-learner funnel, question count on every tab`

### Task 11: Auth rate limit (auth-429-ui)

**Files:**
- Modify: `frontend/src/pages/Login/Login.jsx`, `frontend/src/pages/Auth/SignUp.jsx`, `ForgotPassword.jsx`, `ResetPassword.jsx`; all 10 locales
- Create: `frontend/src/hooks/useCooldown.js` → `useCooldown(): { secondsLeft: number, start(seconds: number): void }` (interval cleared on unmount)
- Test: `.../pages/Login/Login.test.jsx`, `.../pages/Auth/AuthPages.test.jsx`

**Interfaces — Consumes:** `readRetryAfterSeconds` (Task 2). **New key:** `auth_rate_limited` "Too many attempts. Try again in {{seconds}} s."

- [ ] **Step 1: Failing tests** — 429 with `retry-after: 60` → localized message with 60, submit disabled, enabled after `advanceTimersByTime(60000)`; no header → 60; one case per page.
- [ ] **Step 2–4:** fail → implement → pass.
- [ ] **Step 5: Commit** `fix(auth): localized rate-limit message with cooldown`

### Task 12: Admin small fixes (attempt-import-partial, wizard-409-404-detail, roles-default-rows)

**Files:**
- Modify: `frontend/src/pages/Admin/AdminCandidates/AdminCandidates.jsx:432`, `frontend/src/pages/Admin/AdminNewTestWizard/AdminNewTestWizard.jsx:949, 973`, `frontend/src/utils/permissions.js:30`, `frontend/src/pages/Admin/AdminRolesPermissions/AdminRolesPermissions.jsx:80`; all 10 locales
- Test: the matching test files under `_workspace_nonruntime/tests/frontend/src/`

**New key:** `admin_candidates_import_partial`.

- [ ] **Step 1: Failing tests** — spec cases for all three items, plus: skipped student-id rows are listed by `(user_id, test_title)` and stay in the preview; a 409 from Next/Publish/autosave returns the wizard to step 1; `DEFAULT_PERMISSION_ROWS` includes `proctoring.admin` (utils/permissions test).
- [ ] **Step 2–4:** fail → implement → pass.
- [ ] **Step 5: Commit** `fix(admin): partial import warning, wizard error detail, proctoring.admin default row`

### Task 13: Live Monitor denial (live-monitor-ws-4403)

**Files:**
- Modify: `frontend/src/pages/Admin/AdminLiveMonitor/AdminLiveMonitor.jsx:103-112, 214, 234`; all 10 locales
- Test: `.../pages/Admin/AdminLiveMonitor/AdminLiveMonitor.test.jsx`

**New key:** `admin_monitor_no_permission`.

- [ ] **Step 1: Failing tests** — spec cases (a)–(c).
- [ ] **Step 2–4:** fail → implement → pass.
- [ ] **Step 5: Commit** `fix(live-monitor): stop reconnecting when access is denied`

### Task 14: Navigation speed (U9a, U9c)

**Files:**
- Modify: `frontend/src/routes/AppRoutes.jsx:260-287`, `frontend/src/context/AuthContext.jsx:294-335`, `frontend/src/main.jsx` (`MotionConfig reducedMotion="user"`)
- Test: `.../routes/AppRoutes.transition.test.jsx` (new), `.../context/AuthContext.test.jsx`

- [ ] **Step 1: Failing tests** — A→B mounts B once and fetches once; error in A then navigate → B renders; permissions/public called once after auth/me with same id/role, again on role change.
- [ ] **Step 2–4:** fail → implement (persistent `<main>`, enter-only fade ≤150 ms, `<ErrorBoundary key={location.pathname}>`, effect deps `[user?.id, user?.role, tokens?.access_token]`, and in `main.jsx` start the lazy route import for `location.pathname` before render so the page chunk loads in parallel with auth) → pass.
- [ ] **Step 5: Commit** `perf: single mount per navigation, one permissions fetch`

### Task 15: Load size (U9b, U9d)

**Files:**
- Modify: `frontend/src/locales/index.js`, `frontend/src/hooks/useLanguage.js`, `frontend/vite.config.js:24-62`, `frontend/src/styles.scss:5-6`, `frontend/index.html`
- Modify tests: `_workspace_nonruntime/tests/frontend/src/hooks/useLanguage.js:10-15`, `.../locales/index.test.js:3-33`

**Interfaces — Produces:** `locales/index.js` exports `en`, `languages`, `rtlLanguages`, `loadLocale(code): Promise<object>` (cached, `import.meta.glob`); `translations` export removed — every importer updated.

- [ ] **Step 1: Failing test** — syra_lang=`ar`: Loader first, then `dir=rtl lang=ar` and an Arabic string; `setLanguage('ur')` switches only after load.
- [ ] **Step 2–4:** fail → implement (lazy locales, `json: { stringify: true }`, drop dead `@mui` chunk rule, fonts via `<link>` + per-language Noto link) → pass.
- [ ] **Step 5: Verify bundle** — `npm run build`; entry `index-*.js` ≈ 320 KB raw, separate `ar-*.js`/`ur-*.js` chunks.
- [ ] **Step 6: Commit** `perf: lazy-load locales and non-blocking fonts`

### Task 16: Branding and landing (U4a, U4b, U4c)

**Files:**
- Create: `frontend/src/config/brand.js` → `PRODUCT_NAME = 'VAR EXAM'`, `COMPANY_NAME = 'SYRA'`
- Modify: `frontend/index.html:7`, `AdminPageHeader.jsx:7`, `Login.jsx:366`, `Sidebar.jsx:215,313`, `Loader.jsx:34`, `copyright` key in all 10 locales ('© SYRA'), `public/landing/index.html:100,486`, `public/landing/css/styles.css:1545-1549`, `public/landing/js/robot.js` (~103)
- Delete: `frontend/src/components/Footer/Footer.jsx` (unused), `frontend/public/favicon.ico` (1×1 placeholder; the SVG favicon stays)
- Test: `.../components/Sidebar/Sidebar.test.jsx`, `.../pages/Login/Login.test.jsx`

- [ ] **Step 1: Failing tests** — sidebar, login and loader show 'VAR EXAM'; no 'syra v1.0'.
- [ ] **Step 2–4:** fail → implement (pin `@splinetool/viewer@2.0.106`, remove `#robot-logo-cover`, remove `#logo` from the viewer shadow root after `load` in try/catch; apply the same pin and cover removal to the `feat3d/` source copy) → pass.
- [ ] **Step 5: Commit** `feat(brand): VAR EXAM product name, pinned Spline viewer, hidden badge`

### Task 17: Verification and report

- [ ] **Step 1:** Full suite: 0 failed. `npm run lint`: no new errors. `npm run build` succeeds.
- [ ] **Step 2:** Manual pass on the local stack for each item's "How to see it" check, using the seeded accounts. Re-check the six "needing no work" items still behave as the spec says.
- [ ] **Step 3:** Write the report: per item — verified present (evidence), fix commit, tests added, test result, manual result, open decisions (M2-h formula, U4b attribution, native-speaker review of new translations), and the spec's backend follow-ups: `AttemptRead.deadline`/`server_now`, `passed`/`passing_score` on AttemptRead, a single `integrity_score`, `learners_with_attempts` and `passed_attempts` on the dashboard, `closed_by_timeout`, a timeout for stale 'processing' upload rows, `accept()` before `close(4403)`, stable resolve error codes, 'SYRA LMS' in emails.

### Task 18: Backfill the 7 other locales (CI-locales, second half)

**Files:**
- Modify: `frontend/src/locales/am.json, id.json, si.json, ne.json, hi.json, fil.json, bn.json`
- Modify: `_workspace_nonruntime/tests/frontend/src/locales/index.test.js:27-33`

- [ ] **Step 1: Failing test** — extend the completeness test from ar/ur to all 9 non-en locales; run, expect 7 new failures (about 200 missing keys each).
- [ ] **Step 2: Add the missing keys** with translations for each language, generated from en with a script that lists the diff, then translated.
- [ ] **Step 3: Run the suite** — Expected: 0 failed.
- [ ] **Step 4: Commit** `i18n: complete am, id, si, ne, hi, fil, bn and test all locales`
