# varexam Design-System Migration

Tracking progress on the DESIGN.md rewrite of the varexam frontend. Each
stage lands as its own PR; this file is the running index so anyone
picking up a stage can see what's done, what's next, and what the
contracts between stages are.

## Stages

### ✅ Stage 0 — Foundations ([#1](https://github.com/syraone-frontend/syra-testme/pull/1), merged / live)

- `DESIGN.md` at repo root.
- CSS tokens (§3) at `frontend/src/styles/tokens.css`.
- Body reset + focus ring + skip-link at `frontend/src/styles/base.css`.
- Mesh background component at `frontend/src/components/Mesh.jsx`.
- Theme hook at `frontend/src/hooks/useTheme.js` + no-flash inline script
  in `index.html`.
- Design overlay (`styles/design-overlay.css`) that remaps the legacy
  SCSS variables onto the token palette so the current UI already looks
  closer to DESIGN.md without rewriting any component.

### 🟡 Stage 1 — Shell + primitives + Login (this PR)

Design-system primitives, the AppShell wrapper, and the first fully
rewritten page.

- `frontend/src/design/motion.js` — motion vocabulary (`landCards`,
  `fileIn`, `riseTitle`, `pop`, `bump`, `squish`) backed by framer-motion
  variants and `dur()` for reduced-motion.
- `frontend/src/design/components/`
  - `Button` (ink / ghost / danger · md / sm)
  - `IconButton` (ghost / glass · sm / md / lg, aria-pressed toggle)
  - `Card` + `Card.Head` (glass pane with lit rim)
  - `PillInput` (label + 42px pill + hint + error role="alert")
- `frontend/src/design/shell/`
  - `AppShell` (mesh + max-width + dock-aware padding; `bare` mode for
    auth screens).
  - `Brand` (ink square + lowercase wordmark).
- `frontend/src/pages/Login/LoginSb.jsx` — new SyraOne-branded login.
  Bare centred glass card on the mesh. Reuses existing auth logic
  (`useAuth`, `loginApi`, `resolvePostLoginPath`, `useCooldown`).
- `/login` now renders `LoginSb`. The legacy Login screen is still
  reachable at `/login/legacy` so the admin-setup bootstrap flow and
  dev-user shortcuts keep working until Stage 2 migrates them.

### 🟡 Stage 2 — Auth suite (this PR covers SignUp/Forgot/Reset/ChangePassword)

- `pages/Auth/authShared.css` — shared `sb-auth*` classes for the four
  centred-glass auth cards (narrow + wide variants).
- `pages/Auth/SignUpSb.jsx` — wide card, Brand mark + chips + grid
  (email + user_id) + password/confirm + helper panel. Reuses
  `signup` + `signupStatus` + `useCooldown`, no API changes.
- `pages/Auth/ForgotPasswordSb.jsx` — narrow card, email → send link,
  cooldown-aware. Reuses `forgotPassword` + `readRetryAfterSeconds`.
- `pages/Auth/ResetPasswordSb.jsx` — token + new/confirm password,
  cooldown-aware. Reuses `resetPassword`.
- `pages/Auth/ChangePasswordSb.jsx` — authed, runs inside the design
  shell (Dock + TopBar + PageHead with back → /profile). Uses the
  same centred-card layout for the form body.

Routing: each page is reachable at the canonical path; the legacy
version stays at `/{path}/legacy` so the admin-setup bootstrap flow
and dev-user shortcuts (still on `/login/legacy`) keep working.
`/change-password` joins `isDesignMode` so legacy chrome is hidden.

Still pending:
- Admin-setup bootstrap folded into its own `/setup` screen.
- Retire `/login/legacy` (blocked on the admin-setup rewrite).

### 🟡 Stage 3 — App shell screens (this PR)

- `frontend/src/design/shell/`
  - `Dock` — left-floating 60 px column, 44 px round buttons with tooltip
    labels, hair separator + theme toggle at the bottom (phones drop it
    to a floating bottom pill).
  - `TopBar` — brand on the left, centred travelling tab pill in the
    middle (indicator slides via `useLayoutEffect` measurement), icon
    tools on the right.
  - `PageHead` — optional back button + eyebrow + big title + up to
    three inline stat chips + actions slot.
- `Button` now accepts `as={Link}` (polymorphic `as` prop) so the same
  pill ink/ghost styling can wrap a router Link.
- `frontend/src/pages/Home/HomeSb.jsx` — new SyraOne-branded learner
  home. Reuses `GET /dashboard/` + `listAttempts()`, renders a
  12-column bento grid (7+5 / 7+5) with a hero metrics tile, an
  "Up next" schedule tile, a recent-attempts tile, and a quick-links
  tile. The legacy `Home` stays reachable at `/home/legacy`.
- `Landing` stays as the marketing iframe (`/public/landing/`); it is
  a standalone Three.js experience and is intentionally not folded
  into the app shell.
- `routes/AppRoutes.jsx` detects design-mode paths (currently just `/`)
  and hides the legacy `Navbar` + `Sidebar` so HomeSb owns its chrome.
  Each later stage will add its paths to the same check.

### 🟡 Stage 4 — Exam-management screens (this PR covers learner /tests)

- `pages/Exams/ExamsSb.jsx` — solid-tone tile grid (DESIGN.md §9.4).
  Each tile rotates through the four palette tones (butter / pine /
  tomato / ink), keeps a search pill + meta stats, and reuses the
  existing `listTests` endpoint + `normalizeTest` adapter.
- `/tests` (LEARNER) now renders `ExamsSb`. Legacy Exams stays
  reachable at `/tests/legacy`.
Stage 4b — AdminDashboard (this PR):
- `design/shell/adminNav.jsx` — shared admin Dock items + TopBar tabs
  (Dashboard / Tests / Candidates / Sessions / Reports + Settings dock
  entry). Mirrors `learnerNav.jsx` for the admin role.
- `pages/Admin/AdminDashboard/AdminDashboardSb.jsx` — hero Card
  (eyebrow + title + sub + meta + action row) with four tone-coded
  hero stats (pine / butter / tomato / ink), rounded-pill attention
  strip (4 chips), and 8-cell KPI grid. Reuses existing
  `adminApi.dashboard()` + `adminApi.auditLog()` + `EMPTY_DASHBOARD` +
  formatters so the data layer is unchanged.
- Reuses legacy `DashboardAnalytics` + `DashboardOperations`
  sub-components unchanged — charts + audit table keep working on
  their current styling until Stage 6 restyles them.
- `/admin` + `/admin/dashboard` → AdminDashboardSb; legacy at
  `/admin/dashboard/legacy`.
- `isDesignMode` extended so legacy chrome hides on both paths.

Still pending in later Stage-4 PRs:
- `AdminExams` list (column toggles, filters, bulk, pagination) →
  §9.7 Table + Segmented filters.
- `AdminNewTestWizard` → cards + `PillInput` + `Segmented` control.
- `AdminManageTestPage`, `QuestionPoolDetail` → tables per §9.7.

### 🟡 Stage 5 — Attempt / proctoring / results (this PR covers list surfaces)

Stage 5a — learner list surfaces (this PR):
- `design/components/Table.jsx+css` — §9.7 glass pane + hairline rows,
  sticky header, badge helper classes, mobile stacked layout.
- `design/components/Segmented.jsx+css` — §9.1 pill status filter with
  optional count badges per option.
- `design/shell/learnerNav.jsx` — shared dock-items + top-bar tabs so
  every learner page uses the same destinations.
- `pages/Attempts/AttemptsSb.jsx` — Segmented status filter
  (All / Completed / In progress), PillInput search, Table of attempts
  with inline score bar + Resume/Open action, pager.
- `pages/Schedule/ScheduleSb.jsx` — upcoming + past sections, glass
  cards with countdown chip + Take-test CTA. 1-minute tick refreshes
  the countdown.
- `/attempts` → AttemptsSb, `/schedule` → ScheduleSb; legacy versions
  stay reachable at `/attempts/legacy` + `/schedule/legacy`.

Stage 5b — exam-entry + profile (this PR):
- `pages/ExamInstructions/ExamInstructionsSb.jsx` — /tests/:testId
  gateway. Reuses `getTest` + `normalizeTest` + `getJourneyRequirements`
  so pre-flight logic is unchanged. Summary strip (next step /
  monitoring / attempt policy), details grid, proctoring notice when
  applicable, two-column guidance + checklist, primary action routes
  to system check / identity / rules per requirements.
- `pages/Profile/ProfileSb.jsx` — identity Card (avatar + edit form)
  + sibling Password Card. Reuses `updateProfile` + `changePassword`
  + `useUnsavedChanges`. Legacy at `/profile/legacy`.

Stage 5c — pre-attempt + status screens (this PR):
- `pages/RulesPage/RulesPageSb.jsx` — bare-mesh centred rules screen.
  Prereq cards (good tone when satisfied, warn when pending), rule
  list with tomato bullets, agreement checkbox, start action that
  reuses `resolveAttempt`, identity gating, and fullscreen handoff
  from legacy — only markup swaps.
- `pages/AccessDenied/AccessDeniedSb.jsx` — centred glass card with
  tomato badge + role-aware home link.
- `pages/NotFound/NotFoundSb.jsx` — outsize butter 404 chip + glass
  copy card with home CTA.

Still pending in later Stage-5 PRs:
- `SystemCheckPage`, `VerifyIdentityPage`, `AttemptResult`.
- Proctoring overlay stays functional during the migration; its UI
  swaps in last.

### 🟡 Stage 6 — Reports + charts (this PR starts the chart theme)

- `design/charts/theme.js` — chart primitives / tokens:
  - `chartColors` → ink/pine/butter/tomato/muted/faint CSS-var refs.
  - `chartAxisTick` + `chartGridStroke` → muted token tick labels,
    hairline dashed grid.
  - `chartTooltipContentStyle` + `chartTooltipLabelStyle` → glass pane
    tooltip with rounded corners + shadow.
  - `areaGradient(tone, alpha)` → helper that returns the
    `<linearGradient>` to drop into recharts `<defs>` (pine fill at
    ~22% default per §9.8).
  - `seriesPalette` → ordered colour rotation for Bar / Pie series.

Still pending in later Stage-6 PRs:
- Rewire `DashboardAnalytics` + `AdminReports` + any other recharts
  users onto the theme (import constants + `areaGradient`, drop
  hard-coded hex values).
- Reports screens (`AdminReports`, `AdminPredefinedReports`,
  `AdminFavoriteReports`, `AdminCustomReports`) → cards + charts
  layout per §9.8.
- Profile / Schedule final polish (basic forms already done in 5a/5b).

### 🟥 Stage 7 — Cleanup

- Remove the design overlay (`styles/design-overlay.css`) once no
  legacy component depends on the mapped variables.
- Remove the legacy `Login`, `Navbar`, `Sidebar` components.
- Remove the legacy SCSS variables from `styles.scss`.

## Contracts between stages

1. **Tokens are the only source of colour / radius / shadow**. Components
   never reference raw hex or raw rgba values. If something isn't
   expressible with a token, add a token before writing the component.
2. **Framer-motion stays**. DESIGN.md §10 is written in GSAP vocab but the
   repo already uses framer-motion; `motion.js` ports the vocabulary as
   framer-motion variants.
3. **Each stage keeps the site shippable**. Legacy and new components
   coexist (`Login` vs `LoginSb`) — no stage commits a broken build.
4. **Branding strings live in `src/config/brand.js`**. Product name is
   lowercase in wordmarks (`varexam`) and as-is elsewhere.
5. **Routes stay stable**. `/login`, `/signup`, `/forgot-password` are
   public URLs — subsequent stages change their renderers, not their
   paths. Legacy aliases (`/login/legacy`) disappear in Stage 7.
