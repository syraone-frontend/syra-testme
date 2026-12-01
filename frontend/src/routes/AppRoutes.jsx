import React, { Suspense, lazy, useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { createBrowserRouter, matchRoutes, Navigate, Outlet, RouterProvider, useLocation, useParams } from 'react-router-dom'
import ErrorBoundary from '../components/ErrorBoundary/ErrorBoundary'
import Navbar from '../components/Navbar/Navbar'
import ScrollProgress from '../components/ScrollProgress/ScrollProgress'
import ScrollRestoration from '../components/ScrollRestoration/ScrollRestoration'
import ScrollTopButton from '../components/ScrollTopButton/ScrollTopButton'
import Sidebar from '../components/Sidebar/Sidebar'
import Loader from '../components/common/Loader/Loader'
import useAuth from '../hooks/useAuth'
import useLanguage from '../hooks/useLanguage'
import api, { cancelRouteScopedRequests } from '../services/api'

const ROUTE_FADE_SECONDS = 0.15

function lazyPage(importer, options = {}) {
  const LazyComponent = lazy(importer)
  const { fullPage = false, labelKey = 'loading' } = options

  function LazyPage(props) {
    const { t } = useLanguage()
    return (
      <Suspense fallback={<Loader fullPage={fullPage} label={t(labelKey)} />}>
        <LazyComponent {...props} />
      </Suspense>
    )
  }
  // Lets preloadRouteChunk() start the chunk download before the page renders.
  LazyPage.preload = importer
  return LazyPage
}

// Stage 1 of the DESIGN.md rewrite: /login renders the SyraOne-branded
// LoginSb component (bare mesh + glass card). The legacy Login screen is
// still imported below as `LegacyLogin` for /login/legacy so that the
// admin-setup bootstrap flow (first-run) and dev-user shortcuts stay
// accessible while subsequent stages migrate them to the design system.
const Login = lazyPage(() => import('../pages/Login/LoginSb'), { fullPage: true, labelKey: 'loading_sign_in' })
const LegacyLogin = lazyPage(() => import('../pages/Login/Login'), { fullPage: true, labelKey: 'loading_sign_in' })
const Landing = lazyPage(() => import('../pages/Landing/Landing'), { fullPage: true, labelKey: 'loading' })
// Stage 3 of the DESIGN.md rewrite: the learner home is HomeSb (dock + topbar
// + bento grid). The legacy Home component is kept reachable at /home/legacy
// while subsequent stages migrate the remaining dashboard surfaces.
const Home = lazyPage(() => import('../pages/Home/HomeSb'), { labelKey: 'loading_dashboard' })
const LegacyHome = lazyPage(() => import('../pages/Home/Home'), { labelKey: 'loading_dashboard' })
// Stage 4 of the DESIGN.md rewrite: /tests now renders the ExamsSb
// solid-tile grid. Legacy Exams stays reachable at /tests/legacy while
// later stages migrate the attempt / proctoring surfaces.
const Exams = lazyPage(() => import('../pages/Exams/ExamsSb'), { labelKey: 'loading_tests' })
const LegacyExams = lazyPage(() => import('../pages/Exams/Exams'), { labelKey: 'loading_tests' })
// Stage 5b of the DESIGN.md rewrite: ExamInstructions + Profile use the
// new shell. Legacy Profile stays at /profile/legacy; ExamInstructions is
// the gateway to the proctoring journey so only the new version is routed.
const ExamInstructions = lazyPage(() => import('../pages/ExamInstructions/ExamInstructionsSb'), { labelKey: 'loading_instructions' })
// Stage 2 of the DESIGN.md rewrite: the auth suite is on the new shell.
// Legacy pages stay reachable at /*/legacy while the admin-setup
// bootstrap flow remains on /login/legacy.
const ForgotPassword = lazyPage(() => import('../pages/Auth/ForgotPasswordSb'), { fullPage: true, labelKey: 'loading_recovery' })
const LegacyForgotPassword = lazyPage(() => import('../pages/Auth/ForgotPassword'), { fullPage: true, labelKey: 'loading_recovery' })
const ResetPassword = lazyPage(() => import('../pages/Auth/ResetPasswordSb'), { fullPage: true, labelKey: 'loading_reset_form' })
const LegacyResetPassword = lazyPage(() => import('../pages/Auth/ResetPassword'), { fullPage: true, labelKey: 'loading_reset_form' })
const ChangePassword = lazyPage(() => import('../pages/Auth/ChangePasswordSb'), { labelKey: 'loading_password_settings' })
const LegacyChangePassword = lazyPage(() => import('../pages/Auth/ChangePassword'), { labelKey: 'loading_password_settings' })
const SignUp = lazyPage(() => import('../pages/Auth/SignUpSb'), { fullPage: true, labelKey: 'loading_signup' })
const LegacySignUp = lazyPage(() => import('../pages/Auth/SignUp'), { fullPage: true, labelKey: 'loading_signup' })
const SystemCheckPage = lazyPage(() => import('../pages/SystemCheckPage/SystemCheckPageSb'), { labelKey: 'loading_system_check' })
const VerifyIdentityPage = lazyPage(() => import('../pages/VerifyIdentityPage/VerifyIdentityPageSb'), { labelKey: 'loading_identity_check' })
const RulesPage = lazyPage(() => import('../pages/RulesPage/RulesPageSb'), { labelKey: 'loading_rules' })
const Proctoring = lazyPage(() => import('../pages/Proctoring/Proctoring'), { labelKey: 'loading_test_session' })
// Stage 5a of the DESIGN.md rewrite: Attempts + Schedule use the new
// Dock + TopBar + Table/Segmented primitives. Legacy stays reachable
// at /attempts/legacy + /schedule/legacy.
const Attempts = lazyPage(() => import('../pages/Attempts/AttemptsSb'), { labelKey: 'loading_attempts' })
const LegacyAttempts = lazyPage(() => import('../pages/Attempts/Attempts'), { labelKey: 'loading_attempts' })
const AttemptResult = lazyPage(() => import('../pages/AttemptResult/AttemptResultSb'), { labelKey: 'loading_results' })
const Schedule = lazyPage(() => import('../pages/Schedule/ScheduleSb'), { labelKey: 'loading_schedule' })
const LegacySchedule = lazyPage(() => import('../pages/Schedule/Schedule'), { labelKey: 'loading_schedule' })
const Profile = lazyPage(() => import('../pages/Profile/ProfileSb'), { labelKey: 'loading_profile' })
const LegacyProfile = lazyPage(() => import('../pages/Profile/Profile'), { labelKey: 'loading_profile' })
const NotFound = lazyPage(() => import('../pages/NotFound/NotFoundSb'), { fullPage: true, labelKey: 'loading_page' })
const AccessDenied = lazyPage(() => import('../pages/AccessDenied/AccessDeniedSb'), { labelKey: 'loading_checking_access' })
// Stage 4b: AdminDashboardSb is the first admin page on the new shell.
// Reuses DashboardAnalytics + DashboardOperations unchanged — charts
// get their final pass in Stage 6. Legacy at /admin/dashboard/legacy.
const AdminDashboard = lazyPage(() => import('../pages/Admin/AdminDashboard/AdminDashboardSb'), { labelKey: 'loading_admin_dashboard' })
const LegacyAdminDashboard = lazyPage(() => import('../pages/Admin/AdminDashboard/AdminDashboard'), { labelKey: 'loading_admin_dashboard' })
// Stage 4b cont — AdminExamsSb: Table + Segmented filter, keeps full
// admin actions (publish / archive / unarchive). Column toggles +
// per-type filter deferred to a follow-up PR (needs a Popover primitive).
const AdminExams = lazyPage(() => import('../pages/Admin/AdminExams/AdminExamsSb'), { labelKey: 'loading_tests' })
const LegacyAdminExams = lazyPage(() => import('../pages/Admin/AdminExams/AdminExams'), { labelKey: 'loading_tests' })
const AdminNewTestWizard = lazyPage(() => import('../pages/Admin/AdminNewTestWizard/AdminNewTestWizardSb'), { labelKey: 'loading_test_editor' })
// Stage 4b cont — AdminCategoriesSb: Table + Segmented filter + Modal
// create/edit. Legacy at /admin/categories/legacy.
const AdminCategories = lazyPage(() => import('../pages/Admin/AdminCategories/AdminCategoriesSb'), { labelKey: 'loading_categories' })
const LegacyAdminCategories = lazyPage(() => import('../pages/Admin/AdminCategories/AdminCategories'), { labelKey: 'loading_categories' })
// Stage 4b cont — AdminGradingScalesSb: list + Modal with per-band editor
// (full validation: non-overlapping, 0-100, unique labels).
const AdminGradingScales = lazyPage(() => import('../pages/Admin/AdminGradingScales/AdminGradingScalesSb'), { labelKey: 'loading_grading_scales' })
const LegacyAdminGradingScales = lazyPage(() => import('../pages/Admin/AdminGradingScales/AdminGradingScales'), { labelKey: 'loading_grading_scales' })
const AdminQuestionPools = lazyPage(() => import('../pages/Admin/AdminQuestionPools/AdminQuestionPoolsSb'), { labelKey: 'loading_question_pools' })
const AdminTestingSessions = lazyPage(() => import('../pages/Admin/AdminTestingSessions/AdminTestingSessionsSb'), { labelKey: 'loading_sessions' })
const AdminCandidates = lazyPage(() => import('../pages/Admin/AdminCandidates/AdminCandidatesSb'), { labelKey: 'loading_candidates' })
const AdminAttemptAnalysis = lazyPage(() => import('../pages/Admin/AdminAttemptAnalysis/AdminAttemptAnalysisSb'), { labelKey: 'loading_attempt_analysis' })
// Stage 4b cont — AdminRolesPermissionsSb: feature × role matrix.
const AdminRolesPermissions = lazyPage(() => import('../pages/Admin/AdminRolesPermissions/AdminRolesPermissionsSb'), { labelKey: 'loading_role_permissions' })
const LegacyAdminRolesPermissions = lazyPage(() => import('../pages/Admin/AdminRolesPermissions/AdminRolesPermissions'), { labelKey: 'loading_role_permissions' })
const AdminUsers = lazyPage(() => import('../pages/Admin/AdminUsers/AdminUsersSb'), { labelKey: 'loading_users' })
// Stage 4b cont — AdminTemplatesSb: list + Modal with JSON editor,
// ownership filter. Legacy at /admin/templates/legacy.
const AdminTemplates = lazyPage(() => import('../pages/Admin/AdminTemplates/AdminTemplatesSb'), { labelKey: 'loading_templates' })
const LegacyAdminTemplates = lazyPage(() => import('../pages/Admin/AdminTemplates/AdminTemplates'), { labelKey: 'loading_templates' })
// Stage 4b cont — AdminCertificatesSb: per-test editor Cards.
const AdminCertificates = lazyPage(() => import('../pages/Admin/AdminCertificates/AdminCertificatesSb'), { labelKey: 'loading_certificates' })
const LegacyAdminCertificates = lazyPage(() => import('../pages/Admin/AdminCertificates/AdminCertificates'), { labelKey: 'loading_certificates' })
// Stage 4b cont — AdminReportsSb: scheduled-reports list + Modal.
const AdminReports = lazyPage(() => import('../pages/Admin/AdminReports/AdminReportsSb'), { labelKey: 'loading_reports' })
const LegacyAdminReports = lazyPage(() => import('../pages/Admin/AdminReports/AdminReports'), { labelKey: 'loading_reports' })
const AdminCourses = lazyPage(() => import('../pages/Admin/AdminCourses/AdminCoursesSb'), { labelKey: 'loading_courses' })
const AdminUserGroups = lazyPage(() => import('../pages/Admin/AdminUserGroups/AdminUserGroupsSb'), { labelKey: 'loading_groups' })
// Stage 4b cont — AdminSettingsSb: links + signup Segmented + raw table.
const AdminSettings = lazyPage(() => import('../pages/Admin/AdminSettings/AdminSettingsSb'), { labelKey: 'loading_settings' })
const LegacyAdminSettings = lazyPage(() => import('../pages/Admin/AdminSettings/AdminSettings'), { labelKey: 'loading_settings' })
const AdminSurveys = lazyPage(() => import('../pages/Admin/AdminSurveys/AdminSurveysSb'), { labelKey: 'loading_surveys' })
const AdminAttemptVideos = lazyPage(() => import('../pages/Admin/AdminAttemptVideos/AdminAttemptVideosSb'), { labelKey: 'loading_recordings' })
const AdminManageTestPage = lazyPage(() => import('../pages/Admin/AdminManageTestPage/AdminManageTestPageSb'), { labelKey: 'loading_manage_test' })
const QuestionPoolDetail = lazyPage(() => import('../pages/Admin/QuestionPoolDetail/QuestionPoolDetailSb'), { labelKey: 'loading_pool_details' })
// Stage 4b cont — learner-facing surfaces on new shell.
const TrainingCourses = lazyPage(() => import('../pages/TrainingCourses/TrainingCoursesSb'), { labelKey: 'loading_training' })
const LegacyTrainingCourses = lazyPage(() => import('../pages/TrainingCourses/TrainingCourses'), { labelKey: 'loading_training' })
const MySurveys = lazyPage(() => import('../pages/MySurveys/MySurveysSb'), { labelKey: 'loading_surveys' })
const LegacyMySurveys = lazyPage(() => import('../pages/MySurveys/MySurveys'), { labelKey: 'loading_surveys' })
// Stage 4b cont — AdminPredefinedReportsSb: 3 canned-report cards.
const AdminPredefinedReports = lazyPage(() => import('../pages/Admin/AdminPredefinedReports/AdminPredefinedReportsSb'), { labelKey: 'loading_predefined_reports' })
const LegacyAdminPredefinedReports = lazyPage(() => import('../pages/Admin/AdminPredefinedReports/AdminPredefinedReports'), { labelKey: 'loading_predefined_reports' })
// Stage 4b cont — AdminFavoriteReportsSb: bookmarks list + Modal add.
const AdminFavoriteReports = lazyPage(() => import('../pages/Admin/AdminFavoriteReports/AdminFavoriteReportsSb'), { labelKey: 'loading_favorites' })
const LegacyAdminFavoriteReports = lazyPage(() => import('../pages/Admin/AdminFavoriteReports/AdminFavoriteReports'), { labelKey: 'loading_favorites' })
// Stage 4b cont — AdminIntegrationsSb: 3 channel cards + test.
const AdminIntegrations = lazyPage(() => import('../pages/Admin/AdminIntegrations/AdminIntegrationsSb'), { labelKey: 'loading_integrations' })
const LegacyAdminIntegrations = lazyPage(() => import('../pages/Admin/AdminIntegrations/AdminIntegrations'), { labelKey: 'loading_integrations' })
// Stage 4b cont — AdminMaintenanceSb: mode Segmented + banner preview.
const AdminMaintenance = lazyPage(() => import('../pages/Admin/AdminMaintenance/AdminMaintenanceSb'), { labelKey: 'loading_maintenance' })
const LegacyAdminMaintenance = lazyPage(() => import('../pages/Admin/AdminMaintenance/AdminMaintenance'), { labelKey: 'loading_maintenance' })
// Stage 4b cont — AdminSubscribersSb: add+list with two-click remove.
const AdminSubscribers = lazyPage(() => import('../pages/Admin/AdminSubscribers/AdminSubscribersSb'), { labelKey: 'loading_subscribers' })
const LegacyAdminSubscribers = lazyPage(() => import('../pages/Admin/AdminSubscribers/AdminSubscribers'), { labelKey: 'loading_subscribers' })
// Stage 4b cont — AdminCustomReportsSb: dataset+col picker + preview Table.
const AdminCustomReports = lazyPage(() => import('../pages/Admin/AdminCustomReports/AdminCustomReportsSb'), { labelKey: 'loading_custom_reports' })
const LegacyAdminCustomReports = lazyPage(() => import('../pages/Admin/AdminCustomReports/AdminCustomReports'), { labelKey: 'loading_custom_reports' })
// Stage 4b cont — AdminAuditLogSb: Table + PillInput filters +
// per-row JSON detail expansion. Legacy at /admin/audit-log/legacy.
const AdminAuditLog = lazyPage(() => import('../pages/Admin/AdminAuditLog/AdminAuditLogSb'), { labelKey: 'loading_audit_log' })
const LegacyAdminAuditLog = lazyPage(() => import('../pages/Admin/AdminAuditLog/AdminAuditLog'), { labelKey: 'loading_audit_log' })
// Stage 4b cont — AdminLiveMonitorSb: outer session list on new shell
// (WebSocket live viewer stays on legacy to avoid risk to real-time flow).
const AdminLiveMonitor = lazyPage(() => import('../pages/Admin/AdminLiveMonitor/AdminLiveMonitorSb'), { labelKey: 'loading_live_monitor' })
const LegacyAdminLiveMonitor = lazyPage(() => import('../pages/Admin/AdminLiveMonitor/AdminLiveMonitor'), { labelKey: 'loading_live_monitor' })
const Maintenance = lazyPage(() => import('../pages/Maintenance/Maintenance'), { fullPage: true, labelKey: 'loading_maintenance_notice' })

const MAINTENANCE_CACHE_TTL_MS = 120000
let maintenanceCache = {
  data: null,
  fetchedAt: 0,
  inflight: null,
}

async function readMaintenanceStatus() {
  const now = Date.now()
  if (maintenanceCache.fetchedAt && (now - maintenanceCache.fetchedAt) < MAINTENANCE_CACHE_TTL_MS) {
    return maintenanceCache.data
  }
  if (maintenanceCache.inflight) {
    return maintenanceCache.inflight
  }

  maintenanceCache.inflight = api.get('admin-settings/maintenance/public')
    .then(({ data }) => {
      if (!data || typeof data.mode !== 'string') {
        throw new Error('Maintenance status unavailable')
      }
      maintenanceCache.data = {
        mode: data.mode,
        banner: typeof data.banner === 'string' ? data.banner : '',
      }
      maintenanceCache.fetchedAt = Date.now()
      return maintenanceCache.data
    })
    .finally(() => {
      maintenanceCache.inflight = null
    })

  return maintenanceCache.inflight
}

function RequireLogin({ children }) {
  const location = useLocation()
  const { user, loading } = useAuth()
  const { t } = useLanguage()

  if (loading) return <Loader fullPage label={t('loading_authenticating')} />
  if (!user) {
    // Guests opening the site root see the marketing landing first; any other
    // protected deep-link still goes straight to login.
    const target = location.pathname === '/' ? '/welcome' : '/login'
    return (
      <Navigate
        to={target}
        replace
        state={{ from: `${location.pathname}${location.search}${location.hash}` }}
      />
    )
  }
  return children
}

function RequireAccess({ children, roles, permission }) {
  const { user, hasPermission, permissionsLoading, permissionsError } = useAuth()
  const { t } = useLanguage()

  if (roles && roles.length > 0 && !roles.includes(user.role)) {
    return <Navigate to="/access-denied" replace />
  }
  if (permission && permissionsLoading) {
    return <Loader fullPage label={t('loading_access')} />
  }
  if (permission && permissionsError) {
    return (
      <div className="maintenance-page">
        <h2>{t('error_permissions_unavailable')}</h2>
        <p>{permissionsError}</p>
        <button type="button" onClick={() => window.location.reload()}>{t('retry')}</button>
      </div>
    )
  }
  if (permission && !hasPermission(permission)) {
    return <Navigate to="/access-denied" replace />
  }
  return children
}

function Shell({ children }) {
  const { user } = useAuth()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem('syra_sidebar_collapsed') === 'true'
    } catch {
      return false
    }
  })
  const [maintenance, setMaintenance] = useState({ mode: 'off', banner: '' })
  const [maintenanceError, setMaintenanceError] = useState('')
  const location = useLocation()
  const isAttemptTakeMode = /^\/attempts\/[^/]+\/take$/.test(location.pathname)
  const isLegacyExamMode = ['/exam/', '/system-check/', '/verify-identity/', '/rules/']
    .some((prefix) => location.pathname.startsWith(prefix))
  const isTestJourneyMode = /^\/tests\/[^/]+(\/(system-check|verify-identity|rules))?$/.test(location.pathname)
  const isVideoReviewMode = /^\/admin\/(videos|attempts\/[^/]+\/videos)/.test(location.pathname)
  // Routes that render the DESIGN.md shell (AppShell + Dock + TopBar) handle
  // their own chrome, so the legacy Navbar + Sidebar must be hidden. Each
  // Stage of the design migration adds entries here as it converts pages.
  const isDesignMode =
    location.pathname === '/' ||
    location.pathname === '/tests' ||
    location.pathname === '/attempts' ||
    location.pathname === '/schedule' ||
    location.pathname === '/profile' ||
    location.pathname === '/access-denied' ||
    location.pathname === '/change-password' ||
    location.pathname === '/admin' ||
    location.pathname === '/admin/dashboard' ||
    location.pathname === '/admin/tests' ||
    location.pathname === '/admin/categories' ||
    location.pathname === '/admin/templates' ||
    location.pathname === '/admin/grading-scales' ||
    location.pathname === '/admin/audit-log' ||
    location.pathname === '/admin/subscribers' ||
    location.pathname === '/admin/maintenance' ||
    location.pathname === '/admin/settings' ||
    location.pathname === '/admin/certificates' ||
    location.pathname === '/training' ||
    location.pathname === '/surveys' ||
    location.pathname === '/admin/predefined-reports' ||
    location.pathname === '/admin/integrations' ||
    location.pathname === '/admin/favorite-reports' ||
    location.pathname === '/admin/report-builder' ||
    location.pathname === '/admin/reports' ||
    location.pathname === '/admin/roles' ||
    location.pathname === '/admin/live-monitor'
  const isExamMode = isAttemptTakeMode || isLegacyExamMode || isTestJourneyMode || isVideoReviewMode || isDesignMode
  useEffect(() => {
    async function loadSettings() {
      try {
        const data = await readMaintenanceStatus()
        setMaintenance(data)
        setMaintenanceError('')
      } catch {
        // Silently ignore — maintenance check failure should not block the app.
        // The banner only appears when maintenance mode is actively enabled.
        setMaintenanceError('')
      }
    }

    loadSettings()
    const id = setInterval(loadSettings, 120000)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    setMobileOpen(false)
  }, [location.pathname])

  useEffect(() => {
    try {
      window.localStorage.setItem('syra_sidebar_collapsed', sidebarCollapsed ? 'true' : 'false')
    } catch {
      // ignore storage failures
    }
  }, [sidebarCollapsed])

  useEffect(() => () => {
    cancelRouteScopedRequests('navigation')
  }, [location.key])

  if (!user) return children

  if (maintenance.mode === 'down' && user.role !== 'ADMIN') {
    return (
      <div className="maintenance-page">
        {maintenance.banner && <div className="maintenance-banner">{maintenance.banner}</div>}
        <h2>Maintenance in progress</h2>
        <p>Please try again later.</p>
      </div>
    )
  }

  return (
    <>
      <a href="#app-main-content" className="skip-link">Skip to content</a>
      <ScrollRestoration />
      {!isExamMode && <ScrollProgress />}
      {maintenanceError && (
        <div className="maintenance-banner">
          {maintenanceError}
        </div>
      )}
      {maintenance.mode !== 'off' && (
        <div className="maintenance-banner">
          {maintenance.banner || 'Maintenance in progress'}
        </div>
      )}
      <div
        className={`app-shell ${isExamMode ? 'app-shell--exam' : ''}`}
        style={!isExamMode ? { '--sidebar-width': sidebarCollapsed ? '88px' : '248px' } : undefined}
      >
        {!isExamMode && (
          <Sidebar
            collapsed={sidebarCollapsed}
            mobileOpen={mobileOpen}
            onClose={() => setMobileOpen(false)}
            onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
          />
        )}
        <div className="app-shell__main">
          {!isExamMode && (
            <Navbar
              onMenuToggle={() => setMobileOpen((prev) => !prev)}
            />
          )}
          {/* One persistent <main>: the page mounts once per navigation and is
              never held back by an exit animation. The enter-only fade is keyed
              by path, so it starts with the new page instead of delaying it. */}
          <main
            id="app-main-content"
            className={`app-shell__content ${isExamMode ? 'app-shell__content--exam' : 'glass'}`}
          >
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: ROUTE_FADE_SECONDS, ease: 'easeOut' }}
            >
              <ErrorBoundary key={location.pathname}>{children}</ErrorBoundary>
            </motion.div>
          </main>
        </div>
      </div>
      {!isExamMode && <ScrollTopButton />}
    </>
  )
}

export function AuthenticatedLayout() {
  return (
    <RequireLogin>
      <Shell>
        <Outlet />
      </Shell>
    </RequireLogin>
  )
}

const ADMIN_ROLES = ['ADMIN']
const SUPER_ADMIN = ['ADMIN']
const ANALYSIS_ROLES = ['ADMIN', 'INSTRUCTOR']
const ADMIN_OR_INSTRUCTOR_ROLES = ['ADMIN', 'INSTRUCTOR']
const LEARNER_ROLES = ['LEARNER']
const withAccess = (element, roles, permission) => (
  <RequireAccess roles={roles} permission={permission}>
    {element}
  </RequireAccess>
)

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function LegacyTestDetailRedirect() {
  const { id } = useParams()
  if (!id || !UUID_PATTERN.test(id)) {
    return <Navigate to="/admin/tests" replace />
  }
  return <Navigate to={`/admin/tests/${id}/manage`} replace />
}

function LegacyTestEditRedirect() {
  const { id } = useParams()
  if (!id || !UUID_PATTERN.test(id)) {
    return <Navigate to="/admin/tests" replace />
  }
  return <Navigate to={`/admin/tests/${id}/edit`} replace />
}

function LegacyLearnerTestsRedirect() {
  return <Navigate to="/tests" replace />
}

function LegacyLearnerTestDetailRedirect() {
  const { examId } = useParams()
  if (!examId) {
    return <Navigate to="/tests" replace />
  }
  return <Navigate to={`/tests/${examId}`} replace />
}

function LegacyLearnerSystemCheckRedirect() {
  const { examId } = useParams()
  if (!examId) {
    return <Navigate to="/tests" replace />
  }
  return <Navigate to={`/tests/${examId}/system-check`} replace />
}

function LegacyLearnerVerifyIdentityRedirect() {
  const { examId } = useParams()
  if (!examId) {
    return <Navigate to="/tests" replace />
  }
  return <Navigate to={`/tests/${examId}/verify-identity`} replace />
}

function LegacyLearnerRulesRedirect() {
  const { examId } = useParams()
  if (!examId) {
    return <Navigate to="/tests" replace />
  }
  return <Navigate to={`/tests/${examId}/rules`} replace />
}

function LegacyAttemptTakeRedirect() {
  const { attemptId } = useParams()
  if (!attemptId) {
    return <Navigate to="/attempts" replace />
  }
  return <Navigate to={`/attempts/${attemptId}/take`} replace />
}

function HomeRoute() {
  const { user } = useAuth()
  if (user?.role === 'ADMIN') {
    return <Navigate to="/admin/dashboard" replace />
  }
  if (user?.role === 'INSTRUCTOR') {
    return <Navigate to="/profile" replace />
  }
  return <Home />
}

const routes = [
  { path: '/welcome', element: <ErrorBoundary><Landing /></ErrorBoundary> },
  { path: '/login', element: <ErrorBoundary><Login /></ErrorBoundary> },
  // Legacy login (admin-setup bootstrap + dev-user shortcuts). Will be
  // retired when subsequent DESIGN.md stages migrate those flows.
  { path: '/login/legacy', element: <ErrorBoundary><LegacyLogin /></ErrorBoundary> },
  { path: '/signup', element: <ErrorBoundary><SignUp /></ErrorBoundary> },
  { path: '/signup/legacy', element: <ErrorBoundary><LegacySignUp /></ErrorBoundary> },
  { path: '/forgot-password', element: <ErrorBoundary><ForgotPassword /></ErrorBoundary> },
  { path: '/forgot-password/legacy', element: <ErrorBoundary><LegacyForgotPassword /></ErrorBoundary> },
  { path: '/reset-password', element: <ErrorBoundary><ResetPassword /></ErrorBoundary> },
  { path: '/reset-password/legacy', element: <ErrorBoundary><LegacyResetPassword /></ErrorBoundary> },
  { path: '/maintenance', element: <ErrorBoundary><Maintenance /></ErrorBoundary> },
  { path: '/exams', element: <LegacyLearnerTestsRedirect /> },
  { path: '/exams/:examId', element: <LegacyLearnerTestDetailRedirect /> },
  { path: '/system-check/:examId', element: <LegacyLearnerSystemCheckRedirect /> },
  { path: '/verify-identity/:examId', element: <LegacyLearnerVerifyIdentityRedirect /> },
  { path: '/rules/:examId', element: <LegacyLearnerRulesRedirect /> },
  { path: '/exam/:attemptId', element: <LegacyAttemptTakeRedirect /> },
  { path: '/admin/exams', element: <Navigate to="/admin/tests" replace /> },
  { path: '/admin/exams/:id', element: <LegacyTestDetailRedirect /> },
  { path: '/admin/exams/:id/manage', element: <LegacyTestDetailRedirect /> },
  { path: '/admin/exams/new', element: <Navigate to="/admin/tests/new" replace /> },
  { path: '/admin/exams/:id/edit', element: <LegacyTestEditRedirect /> },
  { path: '/admin/tests/:id', element: <LegacyTestDetailRedirect /> },
  { path: '/admin/new', element: <Navigate to="/admin/tests/new" replace /> },
  { path: '/admin/schedules', element: <Navigate to="/admin/sessions" replace /> },
  { path: '/admin/testing-sessions', element: <Navigate to="/admin/sessions" replace /> },
  { path: '/admin/roles-permissions', element: <Navigate to="/admin/roles" replace /> },

  {
    element: <AuthenticatedLayout />,
    children: [
      { path: '/change-password', element: <ChangePassword /> },
      { path: '/change-password/legacy', element: <LegacyChangePassword /> },
      { path: '/access-denied', element: <AccessDenied /> },

      { path: '/', element: withAccess(<HomeRoute />, undefined, 'View Dashboard') },
      { path: '/home/legacy', element: withAccess(<LegacyHome />, undefined, 'View Dashboard') },
      { path: '/tests', element: withAccess(<Exams />, undefined, 'Take Tests') },
      { path: '/tests/legacy', element: withAccess(<LegacyExams />, undefined, 'Take Tests') },
      { path: '/tests/:testId', element: <ExamInstructions /> },
      { path: '/training', element: withAccess(<TrainingCourses />, LEARNER_ROLES) },
      { path: '/training/legacy', element: withAccess(<LegacyTrainingCourses />, LEARNER_ROLES) },
      { path: '/surveys', element: withAccess(<MySurveys />, LEARNER_ROLES) },
      { path: '/surveys/legacy', element: withAccess(<LegacyMySurveys />, LEARNER_ROLES) },
      { path: '/tests/:testId/system-check', element: <SystemCheckPage /> },
      { path: '/tests/:testId/verify-identity', element: <VerifyIdentityPage /> },
      { path: '/tests/:testId/rules', element: <RulesPage /> },
      { path: '/attempts/:attemptId/take', element: <Proctoring /> },
      { path: '/attempts', element: withAccess(<Attempts />, undefined, 'View Own Attempts') },
      { path: '/attempts/legacy', element: withAccess(<LegacyAttempts />, undefined, 'View Own Attempts') },
      { path: '/attempts/:id', element: <AttemptResult /> },
      { path: '/attempt-result/:id', element: <AttemptResult /> },
      { path: '/schedule', element: withAccess(<Schedule />, undefined, 'View Own Schedule') },
      { path: '/schedule/legacy', element: withAccess(<LegacySchedule />, undefined, 'View Own Schedule') },
      { path: '/profile', element: <Profile /> },
      { path: '/profile/legacy', element: <LegacyProfile /> },

      { path: '/admin', element: withAccess(<AdminDashboard />, ADMIN_ROLES, 'View Dashboard') },
      { path: '/admin/dashboard', element: withAccess(<AdminDashboard />, ADMIN_ROLES, 'View Dashboard') },
      { path: '/admin/dashboard/legacy', element: withAccess(<LegacyAdminDashboard />, ADMIN_ROLES, 'View Dashboard') },
      { path: '/admin/tests', element: withAccess(<AdminExams />, ADMIN_ROLES, 'Edit Tests') },
      { path: '/admin/tests/legacy', element: withAccess(<LegacyAdminExams />, ADMIN_ROLES, 'Edit Tests') },
      { path: '/admin/tests/:id', element: <LegacyTestDetailRedirect /> },
      { path: '/admin/tests/:id/manage', element: withAccess(<AdminManageTestPage />, ADMIN_ROLES, 'Edit Tests') },
      { path: '/admin/tests/new', element: withAccess(<AdminNewTestWizard />, ADMIN_ROLES, 'Create Tests') },
      { path: '/admin/tests/:id/edit', element: withAccess(<AdminNewTestWizard />, ADMIN_ROLES, 'Edit Tests') },
      { path: '/admin/attempts/:attemptId/videos', element: withAccess(<AdminAttemptVideos />, ANALYSIS_ROLES, 'View Attempt Analysis') },
      { path: '/admin/videos/:attemptId', element: withAccess(<AdminAttemptVideos />, ANALYSIS_ROLES, 'View Attempt Analysis') },
      { path: '/admin/videos', element: withAccess(<AdminAttemptVideos />, ANALYSIS_ROLES, 'View Attempt Analysis') },
      { path: '/admin/categories', element: withAccess(<AdminCategories />, ADMIN_OR_INSTRUCTOR_ROLES, 'Manage Categories') },
      { path: '/admin/categories/legacy', element: withAccess(<LegacyAdminCategories />, ADMIN_OR_INSTRUCTOR_ROLES, 'Manage Categories') },
      { path: '/admin/grading-scales', element: withAccess(<AdminGradingScales />, ADMIN_OR_INSTRUCTOR_ROLES, 'Manage Grading Scales') },
      { path: '/admin/grading-scales/legacy', element: withAccess(<LegacyAdminGradingScales />, ADMIN_OR_INSTRUCTOR_ROLES, 'Manage Grading Scales') },
      { path: '/admin/question-pools', element: withAccess(<AdminQuestionPools />, ADMIN_OR_INSTRUCTOR_ROLES, 'Manage Question Pools') },
      { path: '/admin/question-pools/:id', element: withAccess(<QuestionPoolDetail />, ADMIN_OR_INSTRUCTOR_ROLES, 'Manage Question Pools') },
      { path: '/admin/sessions', element: withAccess(<AdminTestingSessions />, ADMIN_OR_INSTRUCTOR_ROLES, 'Assign Schedules') },
      { path: '/admin/candidates', element: withAccess(<AdminCandidates />, ANALYSIS_ROLES, 'View Attempt Analysis') },
      { path: '/admin/attempt-analysis', element: withAccess(<AdminAttemptAnalysis />, ANALYSIS_ROLES, 'View Attempt Analysis') },
      { path: '/admin/live-monitor', element: withAccess(<AdminLiveMonitor />, ANALYSIS_ROLES, 'View Attempt Analysis') },
      { path: '/admin/live-monitor/legacy', element: withAccess(<LegacyAdminLiveMonitor />, ANALYSIS_ROLES, 'View Attempt Analysis') },
      { path: '/admin/users', element: withAccess(<AdminUsers />, ADMIN_OR_INSTRUCTOR_ROLES, 'Manage Users') },
      { path: '/admin/roles', element: withAccess(<AdminRolesPermissions />, SUPER_ADMIN, 'Manage Roles') },
      { path: '/admin/roles/legacy', element: withAccess(<LegacyAdminRolesPermissions />, SUPER_ADMIN, 'Manage Roles') },
      { path: '/admin/templates', element: withAccess(<AdminTemplates />, ADMIN_OR_INSTRUCTOR_ROLES, 'Edit Tests') },
      { path: '/admin/templates/legacy', element: withAccess(<LegacyAdminTemplates />, ADMIN_OR_INSTRUCTOR_ROLES, 'Edit Tests') },
      { path: '/admin/certificates', element: withAccess(<AdminCertificates />, ADMIN_ROLES, 'Edit Tests') },
      { path: '/admin/certificates/legacy', element: withAccess(<LegacyAdminCertificates />, ADMIN_ROLES, 'Edit Tests') },
      { path: '/admin/reports', element: withAccess(<AdminReports />, ADMIN_ROLES, 'Generate Reports') },
      { path: '/admin/reports/legacy', element: withAccess(<LegacyAdminReports />, ADMIN_ROLES, 'Generate Reports') },
      { path: '/admin/courses', element: withAccess(<AdminCourses />, ADMIN_OR_INSTRUCTOR_ROLES, 'Edit Tests') },
      { path: '/admin/user-groups', element: withAccess(<AdminUserGroups />, ADMIN_ROLES, 'Manage Users') },
      { path: '/admin/settings', element: withAccess(<AdminSettings />, ADMIN_ROLES, 'System Settings') },
      { path: '/admin/settings/legacy', element: withAccess(<LegacyAdminSettings />, ADMIN_ROLES, 'System Settings') },
      { path: '/admin/surveys', element: withAccess(<AdminSurveys />, ADMIN_OR_INSTRUCTOR_ROLES, 'Edit Tests') },
      { path: '/admin/predefined-reports', element: withAccess(<AdminPredefinedReports />, ADMIN_ROLES, 'Generate Reports') },
      { path: '/admin/predefined-reports/legacy', element: withAccess(<LegacyAdminPredefinedReports />, ADMIN_ROLES, 'Generate Reports') },
      { path: '/admin/favorite-reports', element: withAccess(<AdminFavoriteReports />, ADMIN_ROLES, 'Generate Reports') },
      { path: '/admin/favorite-reports/legacy', element: withAccess(<LegacyAdminFavoriteReports />, ADMIN_ROLES, 'Generate Reports') },
      { path: '/admin/report-builder', element: withAccess(<AdminCustomReports />, ADMIN_ROLES, 'Generate Reports') },
      { path: '/admin/report-builder/legacy', element: withAccess(<LegacyAdminCustomReports />, ADMIN_ROLES, 'Generate Reports') },
      { path: '/admin/integrations', element: withAccess(<AdminIntegrations />, ADMIN_ROLES, 'System Settings') },
      { path: '/admin/integrations/legacy', element: withAccess(<LegacyAdminIntegrations />, ADMIN_ROLES, 'System Settings') },
      { path: '/admin/maintenance', element: withAccess(<AdminMaintenance />, ADMIN_ROLES, 'System Settings') },
      { path: '/admin/maintenance/legacy', element: withAccess(<LegacyAdminMaintenance />, ADMIN_ROLES, 'System Settings') },
      { path: '/admin/subscribers', element: withAccess(<AdminSubscribers />, ADMIN_ROLES, 'System Settings') },
      { path: '/admin/subscribers/legacy', element: withAccess(<LegacyAdminSubscribers />, ADMIN_ROLES, 'System Settings') },
      { path: '/admin/audit-log', element: withAccess(<AdminAuditLog />, ADMIN_ROLES, 'View Audit Log') },
      { path: '/admin/audit-log/legacy', element: withAccess(<LegacyAdminAuditLog />, ADMIN_ROLES, 'View Audit Log') },
    ],
  },

  { path: '*', element: <NotFound /> },
]

// Walks a route element (through wrappers such as withAccess/ErrorBoundary) and
// starts the import of every lazy page it renders.
function preloadElement(element) {
  if (!React.isValidElement(element)) return
  if (typeof element.type?.preload === 'function') {
    element.type.preload().catch(() => {
      // The real render retries the import and reports chunk failures.
    })
  }
  React.Children.forEach(element.props?.children, preloadElement)
}

// Called from main.jsx before the first render so the current page's chunk
// downloads in parallel with auth/me and permissions instead of after them.
export function preloadRouteChunk(pathname) {
  try {
    const matches = matchRoutes(routes, pathname) || []
    matches.forEach(({ route }) => preloadElement(route.element))
  } catch {
    // Preloading is an optimisation only.
  }
}

const router = createBrowserRouter(
  routes,
  {
    future: {
      v7_startTransition: true,
      v7_relativeSplatPath: true,
    },
  },
)

export default function AppRoutes() {
  return (
    <RouterProvider
      router={router}
      future={{
        v7_startTransition: true,
        v7_relativeSplatPath: true,
      }}
    />
  )
}
