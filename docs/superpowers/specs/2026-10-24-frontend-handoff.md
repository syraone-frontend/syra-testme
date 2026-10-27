# SYRA frontend work to close the error report (hand-off spec)

Transcribed from `syra-frontend-handoff.pdf` (checked 2026-10-24 against `main @ a6d8d1a`, = prod). Paths are relative to `frontend/` unless they start with `backend/` or `_workspace_nonruntime/`. Line numbers refer to `a6d8d1a`.

Priority: P0 = visible to the client or blocks a learner. P1 = wrong data or confusing UX. P2 = polish.

## Product decisions (2026-10-24, binding)

- **N1g** No. The timer keeps running while an exam is paused. Paused time is not added to the deadline.
- **U3-completed-stat** Rename only, same as U3. No backend flag. My Attempts 'Completed' stat renamed to 'Submitted'.
- **U3** Rename only. 'Completion' becomes 'Submitted'. No backend change.
- **U4b** Hide the 'Built with Spline' badge in code.
- **U4c** VAR EXAM is the product name. SYRA is the company name.
- Support contact item (C2) dropped: no support contact; error messages point learners to their test administrator.

## Before you start

- Unit tests live in `_workspace_nonruntime/tests/frontend/src/`, mirroring `frontend/src/`. Vitest copies them into `frontend/.generated-tests/unit` (see `frontend/vitest.config.js`, `scripts/run-vitest.mjs`). Put new tests there, not in `frontend/src`.
- Locales: `locales/index.test.js` fails when ar or ur lacks a key that en has. Add every new key to all 10 locale files in the same PR.
- Error bodies are always `{"detail": "<sentence>"}`. The backend localizes them from `Accept-Language` (or `?lang=`), which the SPA does not send today (C1c-b).
- Three resolve messages are compared with English literals in `VerifyIdentityPage.jsx`. The backend keeps those three strings in English on purpose. Don't localize them on either side until RESOLVE-LITERALS switches the check to status codes.

## Backend behaviour already live

| Where | Response | Expected UI |
|---|---|---|
| Login, signup, forgot and reset password | 429 `Rate limit exceeded. Try again later.` with `Retry-After` header in seconds | "Too many attempts, try again in N s". Users behind one network share a counter. |
| `GET /api/attempts/{id}`, `POST …/submit` | 404 "Attempt not found": attempt removed (identity never verified, nothing answered) | Send the learner back to the test start (EXAM-404) |
| `POST /api/precheck/{id}` | 409 attempt no longer active · 503 identity_check_unavailable · 400 "Unable to read images" | Retry automatically on 409. Show the message and allow a retry on 503 and 400. |
| `POST /api/attempts/resolve` | new attempt id for an expired one, or 400 max_attempts_reached / retakes_disabled / retake_available_in | Show the message instead of resuming |
| Submit after the time limit | 200, or 400 attempt_already_submitted. Attempt closes at limit + 30 s. | Redirect to the result. A paused attempt still gets 409 (N1c). |
| Test wizard `/api/admin/tests` | 409 "A test with this name already exists in this module" · 404 "Node not found" | Show detail |
| Live Monitor WebSocket | Close code 4403 for viewers without proctoring.admin | Stop reconnecting and show "no permission" |
| Roles page | 18 permission rows (adds proctoring.admin) | Add it to DEFAULT_PERMISSION_ROWS |
| Proctoring upload status | New label "Not uploaded" | Localize the labels (upload-label-i18n) |
| Proctoring events | A timeout note event when the time limit closes an attempt. Not a violation. | Leave it out of integrity % and violation counts (M2-h) |
| `GET /api/health` | Adds identity_matching.engine | None |

---

## Identity check and test start

### C1c-a (P0) Identity page: network, timeout and 500 errors show the wrong guidance
**Sees:** offline/timeout → "Identity check failed. Please retake your photo and try again." (wrong advice). Unhandled server error → raw English "Internal server error". No next step.
**Why:** confirm() catch at `src/pages/VerifyIdentityPage/VerifyIdentityPage.jsx:325-343` reads only `e.response?.data?.detail` (:326), falls back to `t('verify_identity_failed')` (:340; en.json:717). Ignores `err.userMessage` set by the interceptor at `src/services/api.js:319-328` (hardcoded English, :321-323). The `syra:api-error` event (api.js:201-209) has no listener. Backend 500s always return `{"detail":"Internal server error"}`. Risk: `precheckAttempt` (`src/services/attempt.service.js:26-27`) inherits the 30 s client default (api.js:8,12) while nginx allows 300 s.
**Change:** In confirm() catch: (1) if `e.isCanceled`, return. (2) If `!e.response`: show `t('verify_network_error')` e.g. "We could not reach the server. Check your connection and press Confirm & Continue again. Your photos are kept." If `e.code==='ECONNABORTED'`, show `t('verify_timeout_error')` instead. (3) If `status>=500 && status!==503`: show `t('verify_server_error')` e.g. "Something went wrong on our side. Try again in a few minutes. If it keeps failing, contact your test administrator." Never print the raw detail for these. (4) Otherwise keep detail. Keep the photos in state. New keys in all 10 locales. Optional: api.js sets `err.isNetworkError` and `err.isTimeout` flags so pages map them to their own i18n keys. Optional hardening: `api.post(\`precheck/${id}\`, payload, { timeout: 120000 })`.
**Contract:** no response (`err.response` undefined, code `ECONNABORTED` or `ERR_NETWORK`); HTTP 500 `{"detail":"Internal server error"}`.
**Test:** RTL in `_workspace_nonruntime/tests/frontend/src/pages/VerifyIdentityPage/VerifyIdentityPage.test.jsx`. Mock precheckAttempt rejecting with (a) axios error without response, (b) code ECONNABORTED, (c) response {status:500}. Assert localized network/timeout/server text and that Confirm is enabled again.

### C1c-b (P1) SPA never sends the app language to the API
**Sees:** browser in English, app in Arabic → English API error text on the identity page.
**Why:** request interceptor `src/services/api.js:274-292` sets only Authorization. App language kept in React state and localStorage `syra_lang` (`src/hooks/useLanguage.js:18-26,54-63`). Backend picks locale from `?lang` then `Accept-Language`. Resolve 400s stay English regardless.
**Change:** in the api.js request interceptor: `try { const lang = localStorage.getItem('syra_lang'); if (lang) config.headers['Accept-Language'] = lang } catch {}`. Frontend locale codes equal backend SUPPORTED_LOCALES. The GET dedupe key (api.js:36-44) is built before the interceptor runs, so caching is unaffected. Optionally add the same header to the raw axios refresh call (api.js:254-258).
**Test:** mock localStorage syra_lang='ar', run a request through the api instance with a mock adapter, assert `headers['Accept-Language']==='ar'`.

### C1c-c-409 (P1) Identity page: 409 'attempt no longer active' sends the learner away for no reason
**Why:** precheck returns 409 when the attempt was deleted while checks ran. Page prints the detail (:340) and keeps the cached attempt_id. On the next Confirm, `journeyAttempt.resolveAttempt` (`src/utils/journeyAttempt.js:11-30`) gets a 404, clears it and resolves a fresh attempt; photos still in state. `verifyIdentity` wrapper has no callers — no change needed there.
**Change:** in confirm() catch: if `e.response?.status===409`, call `clearAttemptId()` and retry once automatically. Extract the body of confirm into `submitPrecheck({ retried })` and call again with `retried=true`. If the retry also fails, show `t('verify_attempt_restarted')` e.g. "Your session was reset. Press Confirm & Continue again. Your photos are kept." instead of the backend text.
**Contract:** `POST /api/precheck/{attempt_id}` → 409 {detail: attempt_no_longer_active}; `POST /api/attempts/resolve` returns a new IN_PROGRESS attempt.
**Test:** precheckAttempt rejects {status:409} first, resolves {all_pass:true} second. Assert clearAttemptId called, resolveAttempt ran twice, navigate went to `/tests/:id/rules`.
**Files:** VerifyIdentityPage.jsx:301-343, `src/utils/journeyAttempt.js:11-30`, `src/utils/attemptSession.js:1-3`.

### C1c-d (P1) OCR failure 'Could not read your ID number. Please type it below.' can loop
**Why:** reason text en.json:745-746, mapped at VerifyIdentityPage.jsx:37-38. ID field (:465-473) sits below the reason list (:383-389). (1) checklist shows 'Manual ID optional' (:462) and requirement card says 'auto detection' (:87-90) even after this failure; (2) no focus/scroll to idInputRef / `#identity-id-number` after failure (:317-321); (3) backend accepts a typed ID only if 6-24 alphanumeric chars with at least 4 digits (`backend/.../api/routes/precheck.py:324-331`); an invalid typed value still yields ID_TEXT_MISSING_OR_INVALID; no client check or hint beyond placeholder (en.json:734); (4) when OCR is unavailable and no valid ID typed, both ID_TEXT_MISSING_OR_INVALID and OCR_UNAVAILABLE_AND_MANUAL_ID_REQUIRED appear → two bullets.
**Change:** (1) When failureReasons includes either ID reason, set a `needsManualId` flag: switches checklist and card to 'required', adds an error style to the input, and scrollIntoView+focus() on `#identity-id-number`. (2) If both reasons present, show only one bullet. (3) If `idNumber.trim()` was sent and ID_TEXT_MISSING_OR_INVALID still comes back, show new key `verify_reason_id_text_invalid` e.g. "The ID number you typed is not valid. Enter it exactly as printed: 6-24 letters or digits, at least 4 digits." (4) Client-side check mirroring `_looks_like_id_token`: strip non-alphanumerics, require length 6-24 and ≥4 digits, show inline hint and do not submit an invalid value. (5) Reword en.json:745 to "We could not read the ID number from your photo. Type it in the 'ID number' box below, then press Confirm & Continue." Update all 10 locales.
**Contract:** `POST /api/precheck/{id}` 200 {all_pass:false, failure_reasons:[ID_TEXT_MISSING_OR_INVALID, OCR_UNAVAILABLE_AND_MANUAL_ID_REQUIRED]}; payload field `id_text`.
**Test:** resolve precheck with both ID codes → one bullet, focus on `#identity-id-number`, label shows 'required'. Type '12345' → inline invalid hint, no request sent. Type 'A1234567', confirm → payload has id_text.

### C1c-e (P1) IDENTITY_NOT_MATCHED shows as a raw code
**Why:** REASON_MESSAGES (VerifyIdentityPage.jsx:31-42) has no entry; `toReasonText` (:44) returns the code.
**Change:** add `IDENTITY_NOT_MATCHED: t('verify_reason_identity_not_matched')` e.g. "The name or ID number on your card does not match your account. Use the ID registered with your organisation, or contact your test administrator." All 10 locales. `toReasonText` falls back to generic `t('verify_reason_unknown')` instead of the raw code.
**Test:** failure_reasons ['IDENTITY_NOT_MATCHED'] → localized sentence; unknown code → generic text.

### EXAM-404 (P1) Exam page 404 'Attempt not found' leaves the learner stuck
**Why:** Load: getAttempt (`src/pages/Proctoring/Proctoring.jsx:369`) rejects 404; catch sets loadError to raw detail (:418-423); error view (:1770-1779) offers only setReloadKey (same id). Submit: finalizeAttemptSubmission (:1063-1076) rethrows 404 → setSubmitError (:1119-1124). Route is `/attempts/:attemptId/take` (`src/routes/AppRoutes.jsx:413`); attemptSession stores only attempt_id. Exam page reached from RulesPage.jsx:206 and Attempts.jsx:136.
**Change:** (1) Keep the test id with the attempt: either extend attemptSession with `setAttemptTestId(testId)` / `getAttemptTestId()` called next to setAttemptId at RulesPage.jsx:194, or pass `navigate(\`/attempts/${id}/take\`, { state: { testId } })` from RulesPage.jsx:206 and Attempts.jsx:136 (attempt.exam_id). (2) In the load catch: if 404, `clearAttemptId()` and set an `attemptRemoved` state. Render `t('proctor_attempt_removed')` e.g. "This attempt was closed because its time ran out. Start the test again." with a primary button to `/tests/${testId}` (fallback `/tests`) instead of Retry. (3) In finalizeAttemptSubmission: on 404, show the same attemptRemoved state.
**Contract:** GET `/api/attempts/{id}` and POST `/api/attempts/{id}/submit` → 404 {detail: attempt_not_found}.
**Test:** getAttempt rejecting 404 → localized text and a button navigating to `/tests/:testId` (with route state) or `/tests` (without). submitAttempt rejecting 404 → same view.

### C1c-c-503-400 (P2) Identity page: 503 identity_check_unavailable and 400 image errors
**Sees:** 503 already works (Confirm stays enabled). 400 texts "Unable to read images", "Invalid image data", "Missing images" appear bare.
**Change:** in the catch: on status 400 from precheck, show detail plus `t('verify_retake_hint')` e.g. "Retake your photos or upload a clearer JPG/PNG of your ID.", and highlight the Retake and Upload ID buttons. Optionally clear idPhoto and selfie. On 503 keep showing detail.
**Test:** reject {status:400, data:{detail:'Unable to read images'}} → detail plus retake hint. Reject 503 → detail and enabled Confirm.
**Files:** VerifyIdentityPage.jsx:325-343, :270-277.

### RESOLVE-LITERALS (P2) VerifyIdentityPage matches resolve errors against English literals
**Why:** :327-333 compares detail with `startsWith('Retake available in ')`, `=== 'Retakes are disabled for this test'`, `=== 'Max attempts reached'`. resolveAttempt (:302) and precheckAttempt (:315) share one try/catch (:301-343).
**Change:** wrap `const attemptId = await resolveAttempt(testId)` (:302) in its own try/catch. On `resolveErr.response?.status===400`, call `persistJourneyStartError(testId, detail)` and navigate to rules, no string matching. Resolve 400 comes only from the three attempt-limit cases; 404/403/409 from resolve should be shown inline.
**Test:** resolveAttempt rejects {status:400, data:{detail:'<Arabic text>'}} → sessionStorage `journey_start_error:<id>` set and navigate to `/tests/:id/rules`. A precheck 400 must stay inline.

---

## Taking and submitting the exam

### N1a (P0) Manual submit aborts when a required recording upload fails; 'Retry upload' then submits without the video
**Why:** Proctoring.jsx:1109-1116 runSubmissionFlow runs uploads BEFORE POST /submit and returns early for manual submit (forceSubmit=false). submitPhase stays 'uploading'; overlay (1784-1856) stays up. Recording destroyed when the upload is prepared (810-815: null sessionId/recorder, empty chunks). On failure, 945-946 deletes the only prepared blob. handleRetryUpload (1134-1136) calls `runSubmissionFlow({forceSubmit:true})` → prepareSingleRecordingUpload throws 'proctor_recording_not_ready' (757-759) → submits with no video (1117-1121). prepareRecordingUploads/uploadRecordingSources use Promise.all (835, 959). Time-up during upload: tick clears interval (1281), effect 1292-1294 clears timerExpiredRef, startAutoSubmitCountdown returns at 1015 because submittingRef is true; nothing re-arms it.
**Change:** 1) Reorder runSubmissionFlow: flush → finalizeAttemptSubmission (POST /submit) → uploads. Split finalizeAttemptSubmission so it no longer navigates: set submittedRef=true, keep submitPhase='uploading' (overlay title switches to 'proctor_exam_submitted', 1799). Run uploads, then navigate to `/attempts/{id}` once they settle. 2) Upload each source independently: Promise.allSettled in prepareRecordingUploads and uploadRecordingSources; a missing required source becomes a flagged notice, not a throw. 3) Keep the prepared payload on failure (remove the delete at 946) so Retry resends the same blob. Retry calls only the upload step; add a 'Continue to results' button that navigates even if uploads failed. 4) In uploadPreparedRecording stop retrying on 4xx other than 408/429; cap 503 at about 2 tries. 5) Guard startAutoSubmitCountdown so it is not lost while submittingRef is true. Navigate only after uploads settle.
**Contract:** POST `/api/attempts/{id}/submit` independent of uploads. POST `/api/proctoring/{id}/video/upload` accepts uploads after submit; 503 'Vimeo video storage is not configured' when token missing, 202 + job_id on queue path, 415 on bad content type.
**Test:** new `Proctoring.submit.test.jsx`: upload rejects 503 every time → POST /submit called before any upload; overlay shows 'submitted' plus 'Continue to results'; Retry calls uploadProctoringVideo again with the same Blob; camera ok + screen fails → camera upload still called.
**Files:** Proctoring.jsx:1092-1128, 1038-1061, 1134-1136, 832-839, 944-953, 957-976, 1014-1031, 1784-1856.

### N1c (P0) finalizeAttemptSubmission treats every 400/409 from submit as success
**Why:** Proctoring.jsx:1072-1075 `alreadySubmitted = status === 409 || status === 400 || /already.submitted/ ...`. Wrongly swallowed: 409 attempt_is_paused, 400 cannot_submit_current_state, 400 pre_test_verification_required. Regexes never match localized (Arabic) detail. AttemptResult.jsx:457 always prints `t('result_submitted')`. 404 rethrown and shown raw (1123).
**Change:** in finalizeAttemptSubmission catch: 1) 404 → 'This attempt was removed, start the test again' and navigate to `/tests/${exam.id}`. 2) 400 or 409 → `const { data } = await getAttempt(attemptId)`, branch on data.status / data.paused. SUBMITTED/GRADED → success (navigate). paused === true → keep the exam open, show the paused banner (N1e), reset submitting. Otherwise → show the server detail, do not navigate; for the identity case offer a link to `/tests/${exam.id}/verify-identity`. Drop the detail regexes. Optional: AttemptResult.jsx renders the subtitle from attempt.status (IN_PROGRESS → 'Not submitted yet' + Resume link) instead of the fixed 'Submitted'.
**Contract:** submit: 200 AttemptRead (also late submit); 400 attempt_already_submitted; 400 cannot_submit_current_state; 409 attempt_is_paused; 400 pre_test_verification_required; 404 attempt_not_found. GET `/api/attempts/{id}` → AttemptRead.status + AttemptRead.paused.
**Test:** submit 409 + getAttempt {status:'IN_PROGRESS', paused:true} → no navigate, paused message. 400 + GET SUBMITTED → navigate `/attempts/{id}`. 400 + GET IN_PROGRESS paused:false → error shown, no navigate. 404 → navigate `/tests/{examId}`. Run once with language ar.

### N1b (P1) Upload progress pinned at 99% and no job-status polling
**Why:** Proctoring.jsx 861-863 caps 'uploading'/'processing' at 99%. onUploadProgress (905-916) counts bytes sent. Math.max at 857-858 keeps 99 across retries. On final failure 947-951 reports 'error' with 99; 882 renders 99. Any 2xx incl. 202 reports 'complete' (930-934) and never polls. `getProctoringVideoJobStatus` (`src/services/proctoring.service.js:27`) has no callers.
**Change:** in uploadPreparedRecording: 1) reset local percent to 0 at the start of each retry, show 'retrying (n/5)' instead of holding 99. 2) On final error render the bar red with the server detail and hide the percent; keep a per-source status map ('error') next to uploadPercent so allDone/anyProcessing (1785-1786) use status. 3) On 202 with job_id poll getProctoringVideoJobStatus every 3-5 s up to ~2 min; report 'complete' and set source 'saved' only on COMPLETED; FAILED is an error; endpoint 503 (queue disabled) → fall back to 'queued' behaviour. Show 'Uploaded, processing in background' rather than 'Upload complete'. 4) Do not send status:'complete' on a bare 202.
**Contract:** POST /video/upload → 202 {job_id} or 200. GET `/api/proctoring/{id}/jobs/{job_id}/status` → status QUEUED/PROCESSING/COMPLETED/FAILED, or 503 bg_proctoring_not_enabled. POST /video/upload-progress statuses: uploading/processing/complete/error.
**Test:** onUploadProgress(loaded=total) then reject 503 five times → overlay ends in error state without '99%', last reportProctoringVideoUploadProgress has status 'error'. 202 + job PROCESSING → COMPLETED → 'complete' reported only after COMPLETED. Job-status 503 → no crash, queued notice.

### N1d (P1) Countdown uses the client clock and decrements per tick; a page opened at 00:00 never auto-submits
**Why:** Proctoring.jsx:411-415 computes timeLeft once as `limit - (Date.now() - started_at)` with no server offset. 1276-1289: setInterval `prev - 1`, never re-syncs. 1277 returns when timeLeft <= 0 at load and 1292 needs timerExpiredRef. Autosave (141-181, 183-217) treats 409 time_limit_exceeded / attempt_is_paused as transient.
**Change:** 1) At load `serverOffsetMs = Date.parse(attemptRes.headers.date) - Date.now()` from the getAttempt response (fall back to 0 when the header is not exposed). Store `deadlineMs = Date.parse(att.started_at) + limit*60000` in a ref. 2) Tick (1 s or 500 ms) sets `timeLeft = max(0, ceil((deadlineMs - (Date.now() + offset)) / 1000))`; re-run on visibilitychange/focus; set timerExpiredRef at 0. 3) If timeLeft is 0 at load, start the auto-submit countdown (or submit directly). 4) In save/flush, when submitAnswer rejects 409, re-fetch getAttempt: SUBMITTED or past deadline → stop retrying, show 'Time is up, answers after the deadline cannot be saved', trigger submit; paused → paused banner (N1e).
**Contract:** GET attempt → started_at (offset-aware ISO), test_time_limit/exam_time_limit (minutes), HTTP Date header. Server closes at started_at + limit + 30 s. POST /answers → 409 time_limit_exceeded, attempt_is_paused, cannot_modify_submitted.
**Test:** fake timers: headers.date 120 s ahead → initial timeLeft 120 s lower than naive. Advance Date.now by 300 s with one tick → timeLeft drops by 300. started_at = now - limit - 10 s → auto-submit countdown starts. submitAnswer 409 + GET SUBMITTED → no 'will retry' message.

### N1e (P1) Learner page has no paused state
**Why:** backend rejects saves/submit with 409 attempt_is_paused; WS replies {type:'paused'} to each frame/audio/screen message; no 'resumed' message. `src/components/ProctorOverlay/ProctorOverlay.jsx:647-683` has no branch for 'paused'. Proctoring.jsx has no pause handling.
**Change:** 1) ProctorOverlay onmessage: `else if (msg.type === 'paused') onPausedRef.current?.(msg.detail)` with a new `onPaused` prop stored in a ref like the other callbacks. 2) Proctoring.jsx: `paused` state, also set from `att.paused` at load and from the N1c/N1d 409 → getAttempt checks. While paused: blocking banner ('Your attempt has been paused by the administrator'), disable answer inputs and Submit, poll getAttempt every 5 s until paused === false; on resume re-sync the timer. 3) Timer keeps running during a pause (N1g).
**Test:** ProctorOverlay with mock WebSocket, emit {type:'paused'} → onPaused called. getAttempt paused:true → banner shows, Submit disabled; then paused:false → banner clears.

### N1g (P2, decided) Paused time is not added to the deadline
**Change:** no backend change. In the N1e paused banner add `proctor_paused_timer_running`: "Your exam is paused. The timer keeps running." (all 10 locales). Countdown keeps counting to the server deadline.
**Test:** pause → banner shows the timer-running text and the countdown keeps decreasing.

---

## Results and My Attempts

### M1 (P0) Result page shows "0% PASSED" while the test settings load
**Why:** `src/pages/AttemptResult/AttemptResult.jsx:118` setLoading(false) right after GET /attempts/{id}, before the 4 detail calls (:119-124). Only render gate is `loading` (:176). exam=null → passingScore=null (:188) → passed=true (:189); showScoreReport defaults true (:196-197); gradeLabel 'result_grade_completed' for 0 (:284-286); badge `passed ? ✓ passed` (:540-541). Same when exRes rejected (:141-146). Null pass mark always PASSED. IN_PROGRESS attempt renders 0 + PASSED. showScoreReport has no staff override (unlike answer review :281 openedFromManageTest).
**Change:** (1) `detailsLoading` state true before Promise.allSettled, false after; `examLoaded = exRes.status === 'fulfilled'`. (2) Render the score hero only when examLoaded; while detailsLoading render a Skeleton in the hero slot; if getTest failed show no verdict (keep warning/retry banner). (3) Tri-state: `passed = passingScore == null ? null : score >= passingScore`; null → neutral badge (`result_grade_completed` or new `result_no_pass_mark`) with neutral ring colour, never ✓ PASSED. (4) `const { user } = useAuth()`; `isStaff = openedFromManageTest || ['ADMIN','INSTRUCTOR'].includes(user?.role)`; `showScoreReport = isStaff || examSettings.show_score_report !== false`. (5) status IN_PROGRESS → skip the hero, show an 'attempt still in progress' card with a button to `/attempts/{id}/take`.
**Contract:** GET `/api/attempts/{id}` (status, score, pending_manual_review). GET `/api/tests/{exam_id}` → passing_score (nullable), settings.show_score_report, settings.show_answer_review.
**Test:** extend `_workspace_nonruntime/tests/frontend/src/pages/AttemptResult/AttemptResult.test.jsx`: (a) getTest never resolves → no 'Passed', no ring, skeleton. (b) getTest rejects → no 'Passed', warning banner. (c) passing_score null, score 0 → badge not 'Passed'. (d) show_score_report false + learner → card hidden; ?from=manage-test or ADMIN → shown. (e) IN_PROGRESS → in-progress card + resume link, no score.

### U2 (P1) My Attempts stat cards and tab counts show zeros while loading
**Why:** `src/pages/Attempts/Attempts.jsx:22` attempts=[]. Stats (:71-77, rendered :154/:163/:172/:181) and tabCount (:99-105, :216) computed regardless of loading. Empty-retry path (:50-54) sets loading=false (finally :58) before the retry 1200 ms later.
**Change:** `const pending = loading && !hasLoadedOnce`. While pending render '—' (or `<Skeleton variant="text"/>`) in the 4 statValue divs and hide the tabCount spans. In loadAttempts, when `allowEmptyRetry && nextAttempts.length === 0`, keep loading (a `keepLoading` flag checked in finally) so the skeleton stays through the retry. On load error show '—' rather than 0.
**Test:** `Attempts.test.jsx`: listAttempts pending → no '0%' and no tab count '0'; resolve → counts. Extend 'retries once when the initial attempt load is empty': after the first empty response skeleton still shown and 'no attempts yet' not, until the retry resolves.

### result-upload-refresh (P1) Result page never refreshes after background recording uploads finish
**Why:** AttemptResult loads GET `/proctoring/{id}/summary` once (:119-124, :172-174) and never polls. `hasProctoringData = saved>0 || alerts>0` (:222) ignores expected_recordings → 'no proctoring data' empty state (:625-626) instead of 'x/y'.
**Change:** useEffect polling `getAttemptProctoringSummary(id)` every 10 s (summary only, not loadResult) while `expected_recordings > 0`, `saved_recordings < expected_recordings`, `attempt.status !== 'IN_PROGRESS'` and `Date.now() - submitted_at < 10 min`. Update only proctoringSummary. Clear on unmount/id change. `hasProctoringData = expectedRecordings > 0 || savedRecordings > 0 || totalAlerts > 0`. While polling show a hint under Saved recordings ('Recordings are still being processed…', new key in all 10 locales); drop it when the window ends. Interval ≥ 5 s.
**Contract:** GET `/api/proctoring/{attempt_id}/summary` (learner allowed) → saved_recordings, expected_recordings. Stop window = 10 min.
**Test:** fake timers. First summary {saved_recordings:0, expected_recordings:2, total_events:0}, submitted_at = now → '0/2' (not 'No proctoring data recorded') + hint. Advance 10 s, mock returns saved 2 → '2/2', hint gone, no further calls. submitted_at > 10 min ago → no polling.

### timed-out-tab (P2) Dead "Timed Out" tab (and dead COMPLETED status) on My Attempts
**Why:** backend AttemptStatus = IN_PROGRESS | SUBMITTED | GRADED. Frontend filters on 'TIMED_OUT' (Attempts.jsx:85, :103, tab :208, badge class :15). 'COMPLETED' dead too (:14, :83, :101). `utils/assessmentAdapters.js:3` COMPLETED_STATUSES = SUBMITTED/GRADED.
**Change:** remove 'Timed Out' from tabs (:208), filter (:85), tabCount (:103), tabLabel (:111) and STATUS_CLASSES.TIMED_OUT (:15). Drop 'COMPLETED' from :14/:83/:101 and use `isAttemptCompletedStatus`. Keep the locale key (or delete from all 10 together).
**Test:** no 'Timed Out' tab; Completed count = SUBMITTED + GRADED rows.
**Files:** Attempts.jsx:10-16, 83-85, 99-113, 208; Attempts.module.scss:185; en.json:425.

### U3-completed-stat (P2, decided) My Attempts 'Completed' stat renamed to 'Submitted'
**Change:** relabel the My Attempts 'Completed' stat card (Attempts.jsx:71-77, rendered :154) to 'Submitted', same wording as U3. Keep counting SUBMITTED and GRADED.
**Test:** stat card label reads 'Submitted'.

### upload-label-i18n (P2) Upload status labels shown as raw backend English
**Why:** backend sends free-text status_label. 'Upload failed' and 'Not uploaded' both have status 'error'. `AdminManageTestPage.jsx:399` `item?.status_label || 'Uploading in background' | 'Not started'`, default at :414 'Not started' → t() fallback at `tabs/ProctoringTab.jsx:68` never runs. Source labels from backend source.title() printed raw at ProctoringTab.jsx:48.
**Change:** map in `src/utils/proctoringLabels.js` keyed on exact backend strings: {'Upload complete':'admin_proctoring_tab_upload_complete','Upload failed':'admin_proctoring_tab_upload_failed','Not uploaded':'admin_proctoring_tab_not_uploaded','Waiting to upload':'admin_proctoring_tab_waiting_upload','Uploading in background':'admin_proctoring_tab_uploading_background','Not started':'admin_proctoring_tab_not_started'}. `translateUploadStatusLabel(label, t)` falls back to the raw label. Use at ProctoringTab.jsx:68. Map source by `source.source` ('camera'/'screen' → existing or new keys) at :48. In AdminManageTestPage.jsx:399/414 store the raw label or '' and let the tab localize it. Add the 4 new keys to all 10 locales.
**Contract:** GET `/api/proctoring/exam/{exam_id}/video-upload-status` → status in {complete,error,uploading,waiting,not_started}, status_label (one of the 6 strings), sources[].source in {camera,screen}.
**Test:** `utils/proctoringLabels.test.js`: each of the 6 labels maps to a key; unknown returned unchanged. ProctoringTab with language 'ar' and status_label 'Not uploaded' → Arabic text.
**Files:** AdminManageTestPage.jsx:380-417, tabs/ProctoringTab.jsx:44-72, en.json:2032-2035.

### attempt-status-label-i18n (P2) Attempt status badges render raw enum text
**Why:** Attempts.jsx:256 and AttemptResult.jsx:520 and :590 render `attempt.status?.replace('_',' ')` with no t(). Keys status_in_progress/status_submitted/status_graded exist and are translated in ar (ar.json:3887-3889); en values are the raw enum names (en.json:4039-4042).
**Change:** `attemptStatusLabel(status, t) => t(\`status_${status.toLowerCase()}\`)`, falling back to the replace() text; use at the 3 call sites. Change en values to 'In progress' / 'Paused' / 'Submitted' / 'Graded'. AdminManageTestPage.jsx:4156 and :4315 use these keys too.
**Test:** Attempts.test.jsx: badge 'Submitted' in en and the ar string with language ar. AttemptResult.test.jsx: Status stat shows 'Graded'.

---

## Admin analytics

### M2-h (P0) Attempt Analysis integrity % computed from raw events
**Sees:** integrity 91% for an attempt whose only event is the timeout note; 'Violations' count and per-type table include upload, pause and review rows; attempt with no events shows green '100% integrity'.
**Why:** `src/pages/Admin/AdminAttemptAnalysis/AdminAttemptAnalysis.jsx:319-322` computes `100 - 18*HIGH - 9*MEDIUM - 3*LOW` over every row from `adminApi.getAttemptEvents` (`src/services/admin.service.js:108`), which returns all rows unfiltered. Backend alert definition `_is_summary_alert_event` excludes every `VIDEO_*` type and the set {ATTEMPT_PAUSED, ATTEMPT_RESUMED, CERTIFICATE_REVIEW_APPROVED, CERTIFICATE_REVIEW_REJECTED, FACE_REAPPEARED, FACE_MATCH_RECOVERED} plus NON_VIOLATION_EVENT_TYPES = {'AUTO_SUBMITTED_TIMEOUT'}. Same raw list feeds 'Violations' (events.length, :511) and the per-type table (:344-348, rendered :574-584). Rejecting a certificate writes CERTIFICATE_REVIEW_REJECTED MEDIUM → integrity drops 9% after reload. Zero rows → 100. Both halves must ship together.
**Change:** 1) Add `getAttemptSummary: (id, opts) => api.get(\`proctoring/${id}/summary\`, opts)` to adminApi next to :108; add to the Promise.allSettled at :142-146, store as `summary` state. 2) highCount/medCount/lowCount from `summary.severity_counts.{HIGH,MEDIUM,LOW}`; 'Violations' (:511) from `summary.total_events`. Build violationCounts (:344-348) from raw events filtered by the same rule (drop `VIDEO_*` and the shared constant, put the constant in `src/utils/proctoringLabels.js`). Keep raw events for Timeline, Evidence and heatmap only. Optionally show the timeout note in the Timeline with a neutral 'info' style. 3) Integrity not meaningful when `attempt.status === 'IN_PROGRESS'` (show 'In progress') or `attempt.precheck_passed_at == null && summary.total_events === 0 && summary.saved_recordings === 0` (show '—' / 'No proctoring data'); neutral tone class, not toneGood; apply to both renders (:458-461 and :526-529). 4) Summary request fails → '—' plus the existing partial-load warning, never fall back to raw events. 5) After handleCertificateDecision (:368-381) bump detailReloadKey or refetch the summary. 6) Formula alignment: dashboard flagged list and AdminCandidates.jsx:681 use `100 - 18H - 9M` with no LOW term. Recommend dropping the LOW term here too (confirm with product/backend).
**Contract:** GET `/api/proctoring/{attempt_id}/summary` → {total_events, severity_counts{HIGH,MEDIUM,LOW}, serious_alerts, risk_score, saved_recordings, expected_recordings, recent_events}; excludes timeout note, VIDEO_*, pause/resume, certificate review, face-recovered rows. GET `/api/attempts/{id}` gives status and precheck_passed_at.
**Test:** RTL with adminApi mocked. (a) SUBMITTED, precheck_passed_at null, events=[AUTO_SUBMITTED_TIMEOUT MEDIUM], summary {total_events 0, severity 0/0/0, saved_recordings 0} → '—'/'No proctoring data', not 91% and not 100%, Violations 0. (b) IN_PROGRESS → 'In progress'. (c) precheck passed, events=[VIDEO_UPLOAD_PROGRESS LOW, VIDEO_UPLOAD_FAILED MEDIUM, EYE_MOVEMENT MEDIUM], summary MEDIUM 1 → 91%, Violations 1, Timeline lists 3 rows. (d) reject certificate → counts unchanged after refetch.
**Files:** AdminAttemptAnalysis.jsx:142-162, 319-323, 344-348, 458-461, 509-529, 368-381; admin.service.js:108.

### funnel-conversion-over-100 (P1) Admin dashboard funnel shows over 100%
**Why:** `src/pages/Admin/AdminDashboard/DashboardOperations.jsx:73-77` stage rate `round(stage.value / prev.value * 100)`; summary tile :116-117 `round(totalAttempts / totalLearners * 100)`. Inputs (AdminDashboard.jsx:227-232) are different units. 6 attempts by 5 learners → 120%. passed at :21 is an approximation.
**Change:** for i === 1 (key 'attempts') render attempts per learner, e.g. `${(totalAttempts/totalLearners).toFixed(1)} ${t('admin_dash_ops_attempts_per_learner')}`, or 'N attempts / M learners', instead of '% conversion'. Same for the summary tile at :116-117 (relabel from 'Learner -> Attempt'). Keep % for attempts->completed and completed->passed; add `Math.min(100, ...)` to the generic formula as a guard. New locale key in all files.
**Test:** funnelStats {totalLearners 5, totalAttempts 6, completedAttempts 4, passRate 50}: no text matches `/1\d\d% /`; learners->attempts shows '1.2' attempts per learner; attempts->completed 67%; completed->passed 50%; totalLearners 0 → '—'.
**Files:** DashboardOperations.jsx:21-22, 73-90, 114-118; AdminDashboard.jsx:227-232.

### U3 (P2, decided) Learner Home 'Completion' stat renamed to 'Submitted'
**Change:** rename the label of `home_completion_rate` (en.json:329) from 'Completion' to 'Submitted' in all 10 locales, and use the same wording on the admin funnel step in DashboardOperations.jsx:122 ('Attempt -> Submitted'). Keep the existing number.
**Test:** Home renders 'Submitted' in en and translated in ar. Admin funnel step reads 'Attempt -> Submitted'.
**Files:** `src/pages/Home/Home.jsx:220-227`, en.json:329, DashboardOperations.jsx:120-123.

---

## Admin pages and auth

### U5 (P1) Manage-test QUESTIONS card shows 0 outside the Test sections tab
**Why:** card renders `questions.length` (`src/pages/Admin/AdminManageTestPage/AdminManageTestPage.jsx:2149-2152`); questions fetched only when `tab === 'sections'` (:1193, :1198, :1224). GET admin/tests/{id} returns `question_count`; mergeExamAndTest spreads it into exam (:674-679). SESSIONS and ATTEMPTS cards (:2154-2162) follow the same per-tab pattern (:1194-1196).
**Change:** `const questionCount = tab === 'sections' ? questions.length : Number(exam.question_count ?? 0)` for value and helper. Refetch the test after question mutations so exam.question_count stays current. Optional: always load the SESSIONS/ATTEMPTS lists (schedules?exam_id, attempts?exam_id&limit=200) or hide those cards on tabs that don't load them.
**Test:** getTest returns {question_count: 5}, render with ?tab=candidates → QUESTIONS card shows 5 and getQuestions not called.

### auth-429-ui (P1) Login, signup, forgot and reset password show raw English 429 and ignore Retry-After
**Why:** no frontend code reads 429 or Retry-After. Login: getErrorMessage returns err.userMessage (`src/pages/Login/Login.jsx:44-45`), shown at :262-263. SignUp `src/pages/Auth/SignUp.jsx:78-79`, ForgotPassword `:22-23`, ResetPassword `:43-44` show detail. Retry-After = window length (e.g. 60), readable only same-origin.
**Change:** helper `src/utils/rateLimit.js` `readRetryAfterSeconds(err)`: null if status !== 429; else `parseInt(err.response.headers['retry-after'])`, falling back to 60 when missing or unreadable. In each of the four catch blocks, on 429 show `t('auth_rate_limited', { seconds })` ("Too many attempts. Try again in {{seconds}} s."), and set a `cooldownUntil` state that disables submit and counts down (setInterval cleared on unmount). Add `auth_rate_limited` to all 10 locales. Optional: tag `err.retryAfterSeconds` in the api.js interceptor.
**Test:** extend `Login.test.jsx` and `pages/Auth/AuthPages.test.jsx`: reject {response:{status:429, headers:{'retry-after':'60'}, data:{detail:'Rate limit exceeded. Try again later.'}}} → localized message with 60, submit disabled, enabled after `vi.advanceTimersByTime(60000)`. No header → 60. Unit-test readRetryAfterSeconds.

### attempt-import-partial (P1) Attempt CSV import reports success even when the backend skipped rows
**Why:** handleImport shows only data.length (`src/pages/Admin/AdminCandidates/AdminCandidates.jsx:432-433`). Backend skips bad rows silently and returns only created attempts.
**Change:** `sent = csvRows.length; imported = data.length; skipped = sent - imported`. skipped === 0 → existing success message. Otherwise a warning (error style) via `t('admin_candidates_import_partial', { imported, sent, skipped })`: "Imported {{imported}} of {{sent}}; {{skipped}} skipped (unknown learner, test not yours, or score outside 0-100)". imported === 0 is a warning, not success. Optional: when the CSV user_id column holds student ids, list the skipped rows by matching (row.user_id, row.test_title||row.exam_title) to returned (user_student_id, test_title||exam_title); keep the preview of skipped rows instead of clearing csvRows. Keys in all 10 locales.
**Test:** `AdminCandidates.test.jsx`: 3-row CSV, importAttempts resolves 1 attempt → "1 of 3" and "2 skipped" in warning style; [] → warning, no "successfully".

### wizard-409-404-detail (P2) Test wizard: autosave and ensureExamCreated hide 409/404 detail
**Why:** handleNext (`src/pages/Admin/AdminNewTestWizard/AdminNewTestWizard.jsx:1011-1014`) and handlePublish (:1208, :1216) use formatApiErrorMessage (:221-246) → fine. autoPersist `catch { setPanelError(t('admin_wizard_val_autosave_failed')) }` (:973-976) and ensureExamCreated `catch (e) { setQuestionInitError(t('admin_wizard_val_create_test_failed')) }` (:949-951) drop the error.
**Change:** autoPersist: `catch (e) { setPanelError(e?.response ? formatApiErrorMessage(e, t('admin_wizard_val_autosave_failed')) : t('admin_wizard_val_autosave_failed')) }`. ensureExamCreated: `setQuestionInitError(formatApiErrorMessage(e, t('admin_wizard_val_create_test_failed')))`. Optional: on 409, goToStep(0) so the title field is visible.
**Test:** `AdminNewTestWizard.test.jsx`: updateTest rejects {response:{status:409,data:{detail:'A test with this name already exists in this module'}}}, trigger autoPersist (toggle a detector with examId set), advance timers 1500 ms → that panel text. Repeat with createTest rejecting on step 3 for ensureExamCreated.

### roles-default-rows (P2) DEFAULT_PERMISSION_ROWS lacks proctoring.admin
**Why:** `src/utils/permissions.js:13-31` has 17 features. handleReset sets the frontend list (`AdminRolesPermissions.jsx:95-96`); handleSave sets local state to the 17 rows sent (:80-82). Backend merges missing defaults and returns the stored setting. Label key `admin_roles_feature_proctoring_admin` exists in all 10 locales.
**Change:** add `{ feature: 'proctoring.admin', admin: true, instructor: false, learner: false }` after 'System Settings'. In handleSave use the response: `const { data } = await adminApi.updateSetting(...); const stored = canonicalizePermissionRows(JSON.parse(data?.value || '[]'))`, falling back to canonical if parsing fails; set both permissions and savedPermissions from it.
**Test:** `AdminRolesPermissions.test.jsx`: Restore Defaults → 18 rows incl. Proctoring Admin. PUT returns 18-row value → 18 rows after Save. utils/permissions test: DEFAULT_PERMISSION_ROWS includes 'proctoring.admin'.

### live-monitor-ws-4403 (P2) Live Monitor viewer reconnects 5 times when denied
**Why:** ws.onclose ignores event.code and retries up to 5 times unless intentionalClose (`src/pages/Admin/AdminLiveMonitor/AdminLiveMonitor.jsx:103-112`). Backend 4401/4403 closes happen before accept() → browser sees HTTP 403 handshake / close code 1006, never 4403. 4404 comes after accept. With ?attempt=<id>, watchingAttemptId set from URL (:214), effect returns early (:234) so fetchSessions (403 → /access-denied, :218-229) never runs.
**Change:** in LiveViewer add an `everOpened` ref set in onopen. `ws.onclose = (event) => {...}`: (1) codes 4401/4403/4404/1000 terminal: set intentionalClose; permission message for 4401/4403; keep the backend error message for 4404; session_ended for 1000; no retry. (2) Closed before onopen ever fired (1006): one `api.get('/proctoring/admin/live')` before retrying; on 403 stop and show new key `admin_monitor_no_permission` ("You don't have permission to watch this session"); on 401 let refresh run, then retry once. (3) In AdminLiveMonitor run fetchSessions once even when watchingAttemptId is set. New key in all 10 locales.
**Test:** `AdminLiveMonitor.test.jsx`, stub global WebSocket: (a) onclose({code:1006}) without onopen, api.get rejects 403 → no second WebSocket, no-permission text. (b) onmessage error then onclose({code:4404}) → no reconnect, backend detail still shown. (c) render with ?attempt=x → api.get('/proctoring/admin/live') called.

---

## Speed, branding and CI

### U9a (P0) Route transition delays every navigation and mounts each page twice
**Why:** `src/routes/AppRoutes.jsx:260-272` `<AnimatePresence mode="wait">` with `<motion.main key={location.pathname}>` (exit 0.35 s + enter 0.35 s). Children are `<Outlet/>` (:280-287) so the exiting main renders the NEW page (mount + fetch), then the new keyed main mounts it again. ErrorBoundary inside the keyed main (:270). No MotionConfig.
**Change:** in Shell drop AnimatePresence mode="wait" and the per-path key; one persistent `<main id="app-main-content">`. Optional transition: short enter-only fade (≤150 ms, initial opacity 0 → 1, no exit), keyed so it does not delay mounting (or freeze the outgoing outlet with useOutlet()). Keep crash-reset: `<ErrorBoundary key={location.pathname}>{children}</ErrorBoundary>`. Optionally `<MotionConfig reducedMotion="user">`.
**Test:** MemoryRouter with two routes counting mounts and API calls: navigate A→B → B mounted once, fetch once. Throw in A, navigate to B → B renders.

### U9b (P0) All 10 locales (3.0 MB JSON) bundled into the entry chunk
**Why:** `src/locales/index.js:1-12` statically imports all 10. useLanguage.js:2 imports it; main.jsx:6 imports useLanguage. vite.config.js:24-62 manualChunks has no locale rule; its @mui rule (:48-50) is dead. useLanguage.js:21 and :56 check `translations[code]`; :43 reads translations synchronously.
**Change:** locales/index.js: keep `import en from './en.json'` static; export `loadLocale(code)` built from `import.meta.glob(['./*.json','!./en.json'])`, resolving and caching the dictionary; keep exporting languages and rtlLanguages. useLanguage.js: replace `translations[code]` checks with `languages.some(l => l.code === code)`; keep a `dicts` state ({en} plus loaded); on mount, if the stored lang is not en, show `<Loader fullPage>` until loadLocale resolves (no English LTR first paint), then apply dir/lang; setLanguage loads first, then setLang and applyDocumentAttributes; t() falls back to en. Optional: vite.config.js `json: { stringify: true }` and delete the dead @mui rule. Also update test-side code: `_workspace_nonruntime/tests/frontend/src/hooks/useLanguage.js:10-15` import en.json directly; `_workspace_nonruntime/tests/frontend/src/locales/index.test.js:3,28,31` import ./en.json, ./ar.json, ./ur.json directly instead of `translations`.
**Test:** vite build → entry index-*.js ~320 KB raw / 100 KB gzip, ar-*.js, ur-*.js separate. Vitest: LanguageProvider with syra_lang=ar → Loader first, then `<html dir=rtl lang=ar>` and an Arabic string; setLanguage('ur') switches only after the chunk loads.

### U4b (P0, decided) 'Built with Spline' badge on the public landing page
**Why:** viewer shows its shadow-root `#logo` unless the scene's publish setting logo === false; shipped scene `public/landing/assets/robot-scene.splinecode` has logo:true.
**Change:** in `public/landing/js/robot.js`, after the viewer 'load' event (near :103): `viewer.shadowRoot?.querySelector('#logo')?.remove()`, wrapped in try/catch; run again if the scene reloads. Pin the viewer script version (U4a). Owner's call on attribution.
**Test:** load /welcome, wait for the robot scene → no Spline badge at any width, no console errors.

### U9c (P1) Boot chain is serial and permissions/public is fetched twice
**Why:** `src/context/AuthContext.jsx:136-140` seeds user from the JWT so the permissions effect (:294-335, deps `[user, tokens]` at :335) fires; auth/me then `setUser(currentUser)` (:226) with a new identity → effect re-runs, refetches. RequireAccess (AppRoutes.jsx:144-145) shows full-page Loader until the second call. RequireLogin (:121) blocks on auth/me; lazy page chunk only after both gates.
**Change:** permissions effect deps → `[user?.id, user?.role, tokens?.access_token]`, reading user/tokens through those values or refs. Optional: start the route chunk import in parallel with auth (call the lazy importer for the current path in main.jsx before render).
**Contract:** GET `/api/admin-settings/permissions/public` depends only on the caller's role.
**Test:** AuthProvider with stored tokens: permissions/public called exactly once after auth/me resolves with the same id/role; called again when role changes or after login().

### U4a (P1) Spline viewer loaded unpinned from unpkg; the watermark cover misses the badge
**Why:** `public/landing/index.html:486` `<script type="module" src="https://unpkg.com/@splinetool/viewer/build/spline-viewer.js">` (resolved to 2.0.106). `#robot-logo-cover` (index.html:100, `public/landing/css/styles.css:1545-1549`) never covers the badge (shadow root).
**Change:** pin to `https://unpkg.com/@splinetool/viewer@2.0.106/build/spline-viewer.js` (or self-host under public/landing/js). Delete the `#robot-logo-cover` div and its CSS. `feat3d/VAR EXAM Experience.html` is not shipped; keep it in sync or delete it.
**Test:** /welcome network shows the pinned URL with no 302; scene loads; robot.js:103 'load' still fires (hero text appears).

### U4c (P1, decided) Use 'VAR EXAM' as the product name; 'SYRA' only as the company
**Why:** hard-coded: `index.html:7` (`<title>syra</title>`), `src/pages/Admin/AdminPageHeader/AdminPageHeader.jsx:7` (document.title 'syra'), `src/pages/Login/Login.jsx:366`, `src/components/Sidebar/Sidebar.jsx:215` and `:313` ('syra v1.0'), `src/components/common/Loader/Loader.jsx:34`, en.json:80 `"copyright":"syra"`, `src/components/Footer/Footer.jsx:23` (dead, never imported). `public/favicon.ico` is a 1x1 grey placeholder (SVG favicon is custom).
**Change:** one constant `src/config/brand.js` exporting `PRODUCT_NAME = 'VAR EXAM'` and `COMPANY_NAME = 'SYRA'`. Use PRODUCT_NAME in index.html `<title>` (Vite `%VITE_PRODUCT_NAME%` or static edit), AdminPageHeader.jsx:7, Login.jsx:366, Sidebar.jsx:215 and :313 (replace 'syra v1.0'; decide whether to show a version), Loader.jsx:34. COMPANY_NAME for the 'copyright' key in all 10 locales: '© SYRA'. Replace or delete `public/favicon.ico`; delete unused Footer.jsx. Backend 'SYRA LMS' is out of scope.
**Test:** browser tab, login, sidebar and loader read 'VAR EXAM'; copyright reads SYRA; grep src for literal 'syra' in visible text finds only the company line and storage keys (syra_lang, syra_tokens stay).

### CI-locales (P1) ar and ur are missing 7 admin_videos_* keys
**Why:** commit fbbe6bc added 7 keys to en.json:1732-1738 only; used in `src/pages/Admin/AdminAttemptVideos/VimeoControlsBar.jsx:146,154,173,185,189`. Missing in ar and ur: admin_videos_play, admin_videos_pause, admin_videos_mute, admin_videos_unmute, admin_videos_fullscreen, admin_videos_seek_aria, admin_videos_volume_aria. Not covered by the test: am, id, si, ne, hi, fil, bn are each missing ~200 en keys.
**Change:** add the 7 keys to ar.json after admin_videos_delete_failed (:1714) and ur.json (after :1706), native-speaker review. Suggested ar: play 'تشغيل', pause 'إيقاف مؤقت', mute 'كتم الصوت', unmute 'إلغاء كتم الصوت', fullscreen 'ملء الشاشة', seek_aria 'شريط التنقل في التسجيل - انقر أو اسحب للتنقل', volume_aria 'مستوى الصوت'. Suggested ur: 'چلائیں', 'روکیں', 'آواز بند کریں', 'آواز کھولیں', 'پوری اسکرین', 'ریکارڈنگ سیک بار - تلاش کے لیے کلک کریں یا گھسیٹیں', 'آواز'. Separately, backfill the ~200 keys in the other 7 locales, or extend the completeness test to them once backfilled.
**Test:** `npm run test -- --run`: both 'ar/ur translation completeness' cases pass.

### CI-managetest (P1) 'locks report review toggles when a test is already published' is obsolete
**Why:** commit c065893 changed the lock to Archived only: AdminManageTestPage.jsx:2137-2138 `lockedExamFields = isArchived`, `reportSettingsLocked = isArchived`; report controls use `disabled={reportSettingsLocked}` (:3126, :3134, :3151, :3161, :3184, :3207). The test (`_workspace_nonruntime/tests/frontend/src/pages/Admin/AdminManageTestPage/AdminManageTestPage.test.jsx:288-302`) mocks 'PUBLISHED' and asserts disabled === true.
**Change:** update rather than delete: (1) rename to 'locks report review toggles when a test is archived', mock 'ARCHIVED', keep the 5 disabled===true assertions. (2) add 'keeps report review toggles editable on a published test': 'PUBLISHED', same 5 labels disabled===false. (3) Optional: on a PUBLISHED test the first Save click shows the confirm step (publishedSaveConfirm, :1684-1688; button text `t('admin_manage_btn_confirm_save_published')`) and does not call the update API until the second click.

### U9d (P2) Render-blocking Google Fonts @import loads every script's font
**Why:** `src/styles.scss:5-6` CSS @import of Google Fonts; line 6 requests all Noto script families.
**Change:** remove both @imports. Add to index.html `<link rel="preconnect" href="https://fonts.googleapis.com">`, a preconnect to fonts.gstatic.com with crossorigin, and a `<link rel="stylesheet">` for Inter + Space Grotesk. In applyDocumentAttributes (useLanguage.js:6-16) inject a `<link>` for the selected language's Noto family only (meta.fontFamily), once per family.
**Test:** English user → no Noto CSS request; Arabic → Noto Sans Arabic stylesheet requested.

---

## Checked and needing no work

RESOLVE-400 (resolve 400 messages already displayed), N1f (late submit works), attempt-list-lag (not a bug), wizard-node-picker (works), auth-refresh-429 (works), schedule-404-user-not-found (works).
