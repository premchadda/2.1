import {
  Routes,
  Route,
  Navigate,
  Link,
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
} from "react-router-dom";
import { useEffect, lazy, Suspense } from "react";
const AdminLayout = lazy(() => import("./shared/components/AdminLayout"));
import ProtectedRoute from "./shared/components/ProtectedRoute";
import { hasPermission } from "./shared/lib/rbac";
import { useAuth } from "./shared/providers/AuthContext";
import { GlobalConfirmHost } from "./shared/components/common/ConfirmModal";
import ErrorBoundary from "./shared/components/common/ErrorBoundary";
import { PageSkeleton } from "./shared/components/common/LoadingSkeleton";

const Login = lazy(() => import("./features/admin/auth/Login"));
const AdminDashboard = lazy(
  () => import("./features/admin/dashboard/AdminDashboard"),
);

const ContentBuilderDashboard = lazy(
  () => import("./features/admin/dashboard/ContentBuilderDashboard"),
);

function AdminDashboardHome() {
  const { isContentBuilder } = useOutletContext();
  return isContentBuilder ? <ContentBuilderDashboard /> : <AdminDashboard />;
}

const TestSeriesManager = lazy(
  () => import("./features/admin/assessments-quizzes/TestSeriesManager"),
);
const TestsManager = lazy(
  () => import("./features/admin/assessments-quizzes/TestsManager"),
);
const QuestionIntelligence = lazy(
  () => import("./features/admin/assessments-quizzes/QuestionIntelligence"),
);
const GuidedTestBuilder = lazy(
  () => import("./features/admin/assessments-quizzes/GuidedTestBuilder"),
);
function GuidedTestBuilderRoute() {
  const { user } = useAuth();
  const permissions = Array.isArray(user?.permissions) ? user.permissions : [];
  return (
    <GuidedTestBuilder
      canCreate={hasPermission(permissions, "tests:create")}
      canSchedule={hasPermission(permissions, "tests:edit")}
    />
  );
}
const QuestionsManager = lazy(
  () => import("./features/admin/assessments-quizzes/QuestionsManager"),
);
const QuizzesManager = lazy(
  () => import("./features/admin/assessments-quizzes/QuizzesManager"),
);
const SectionsManager = lazy(
  () => import("./features/admin/assessments-quizzes/SectionsManager"),
);
const PracticeQuestionsManager = lazy(
  () => import("./features/admin/assessments-quizzes/PracticeQuestionsManager"),
);

const StudyMaterialsManager = lazy(
  () => import("./features/admin/study-materials/StudyMaterialsManager"),
);
const SubjectHierarchyManager = lazy(
  () => import("./features/admin/study-materials/SubjectHierarchyManager"),
);
const ContentManagement = lazy(
  () => import("./features/admin/study-materials/ContentManagement"),
);
const CurrentAffairsManager = lazy(
  () => import("./features/admin/study-materials/CurrentAffairsManager"),
);
const BlogManager = lazy(
  () => import("./features/admin/study-materials/BlogManager"),
);
const CategoriesManager = lazy(
  () => import("./features/admin/exams-categories/CategoriesManager"),
);

const ExamCategoriesManager = lazy(
  () => import("./features/admin/exams-categories/ExamCategoriesManager"),
);
const ExamInfoManager = lazy(
  () => import("./features/admin/exams-categories/ExamInfoManager"),
);
const ExamSeasonsManager = lazy(
  () => import("./features/admin/exams-categories/ExamSeasonsManager"),
);
const StagesManager = lazy(
  () => import("./features/admin/exams-categories/StagesManager"),
);
const StageConfiguration = lazy(
  () => import("./features/admin/exams-categories/StageConfiguration"),
);
const TagConfigsManager = lazy(
  () => import("./features/admin/exams-categories/TagConfigsManager"),
);

const AdminAnalytics = lazy(
  () => import("./features/admin/analytics-insights/AdminAnalytics"),
);
const DeepAnalytics = lazy(
  () => import("./features/admin/analytics-insights/DeepAnalytics"),
);
const LeaderboardResultsUnified = lazy(
  () => import("./features/admin/analytics-insights/LeaderboardResultsUnified"),
);

const EnrollmentsManager = lazy(
  () => import("./features/admin/users-enrollments/EnrollmentsManager"),
);
const UsersPermissions = lazy(
  () => import("./features/admin/users-enrollments/UsersPermissions"),
);
const UserActivityLog = lazy(
  () => import("./features/admin/users-enrollments/UserActivityLog"),
);

const AuditTrailManager = lazy(
  () => import("./features/admin/audit-compliance/AuditTrailManager"),
);
const ResultsManager = lazy(
  () => import("./features/admin/audit-compliance/ResultsManager"),
);

const NotificationsManager = lazy(
  () => import("./features/admin/notifications-comms/NotificationsManager"),
);
const BannerManager = lazy(
  () => import("./features/admin/notifications-comms/BannerManager"),
);
const FaqManager = lazy(
  () => import("./features/admin/notifications-comms/FaqManager"),
);
const EmailTemplatesManager = lazy(
  () => import("./features/admin/notifications-comms/EmailTemplatesManager"),
);

const SubscriptionPlansManager = lazy(
  () =>
    import("./features/admin/subscriptions-monetization/SubscriptionPlansManager"),
);
const CouponsManager = lazy(
  () => import("./features/admin/subscriptions-monetization/CouponsManager"),
);
const PromotionManager = lazy(
  () => import("./features/admin/subscriptions-monetization/PromotionManager"),
);
const PaymentsManager = lazy(
  () => import("./features/admin/subscriptions-monetization/PaymentsManager"),
);

const AdminSettings = lazy(
  () => import("./features/admin/system-settings/AdminSettings"),
);
const BackupsManager = lazy(
  () => import("./features/admin/system-settings/BackupsManager"),
);
const NavigationManager = lazy(
  () => import("./features/admin/system-settings/NavigationManager"),
);
const RecycleBin = lazy(
  () => import("./features/admin/system-settings/RecycleBin"),
);
const SystemHealthMonitor = lazy(
  () => import("./features/admin/system-settings/SystemHealthMonitor"),
);
const ServerLogsManager = lazy(
  () => import("./features/admin/system-settings/ServerLogsManager"),
);
const ActiveSessionsManager = lazy(
  () => import("./features/admin/system-settings/ActiveSessionsManager"),
);
const LiveTestMonitor = lazy(
  () => import("./features/admin/system-settings/LiveTestMonitor"),
);
const LiveProctoringConsole = lazy(
  () => import("./features/admin/assessments-quizzes/LiveProctoringConsole"),
);
const ModerationManager = lazy(
  () => import("./features/admin/moderation/ModerationManager"),
);
const TwoFactorManager = lazy(
  () => import("./features/admin/system-settings/TwoFactorManager"),
);

function PracticeRedirect() {
  const { search } = useLocation();
  return <Navigate to={`/admin/practice-questions${search || ""}`} replace />;
}

function StageDetailRedirect() {
  const { stageId } = useParams();
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  if (stageId && !params.get("stageId")) {
    params.set("stageId", stageId);
  }
  const query = params.toString();
  return (
    <Navigate
      to={`/admin/stage-configuration${query ? `?${query}` : ""}`}
      replace
    />
  );
}

function StageConfigRedirect() {
  const { search } = useLocation();
  return <Navigate to={`/admin/stage-configuration${search || ""}`} replace />;
}

function App() {
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (location.pathname.endsWith("/") && location.pathname !== "/") {
      navigate(
        {
          pathname: location.pathname.replace(/\/+$/, ""),
          search: location.search,
          hash: location.hash,
        },
        { replace: true },
      );
    }
  }, [location.pathname, location.search, location.hash, navigate]);

  return (
    <ErrorBoundary>
      <Suspense fallback={<PageSkeleton />}>
        <Routes>
          <Route path="/" element={<Navigate to="/admin" replace />} />
          <Route path="/login" element={<Login />} />

          <Route
            path="/admin"
            element={
              <ProtectedRoute adminOnly={true}>
                <AdminLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<AdminDashboardHome />} />

            <Route path="test-series" element={<TestSeriesManager />} />
            <Route path="tests" element={<TestsManager />} />
            <Route path="questions" element={<QuestionsManager />} />
            <Route
              path="question-intelligence"
              element={<QuestionIntelligence />}
            />
            <Route
              path="ai-test-builder"
              element={<GuidedTestBuilderRoute />}
            />
            <Route path="sections" element={<SectionsManager />} />
            <Route
              path="section"
              element={<Navigate to="/admin/sections" replace />}
            />

            <Route path="quizzes" element={<QuizzesManager />} />
            <Route path="categories" element={<CategoriesManager />} />

            <Route path="study-materials" element={<StudyMaterialsManager />} />
            <Route
              path="subject-hierarchy"
              element={<SubjectHierarchyManager />}
            />

            <Route
              path="subjects"
              element={<Navigate to="/admin/study-materials" replace />}
            />

            <Route
              path="subject-relations"
              element={
                <Navigate
                  to="/admin/study-materials?tab=subject-relations"
                  replace
                />
              }
            />

            <Route path="email-templates" element={<EmailTemplatesManager />} />
            {/* Canonical: /admin/users?tab=roles — keep legacy path as redirect */}
            <Route
              path="roles-permissions"
              element={<Navigate to="/admin/users?tab=roles" replace />}
            />

            <Route
              path="audit-trail"
              element={
                <ProtectedRoute
                  requireAnyPermission={["audit:view", "audit:read", "audit:*"]}
                >
                  <AuditTrailManager />
                </ProtectedRoute>
              }
            />

            {/* Canonical hub: /admin/study-materials?tab=topics|curriculum */}
            <Route
              path="topics"
              element={
                <Navigate to="/admin/study-materials?tab=topics" replace />
              }
            />

            <Route
              path="curriculum"
              element={
                <Navigate to="/admin/study-materials?tab=curriculum" replace />
              }
            />

            <Route path="exam-categories" element={<ExamCategoriesManager />} />
            <Route path="exam-info" element={<ExamInfoManager />} />
            <Route path="exam-info/:examId" element={<ExamInfoManager />} />
            <Route path="exam-seasons" element={<ExamSeasonsManager />} />
            <Route path="stages" element={<StagesManager />} />
            <Route path="stages/:stageId" element={<StageDetailRedirect />} />
            <Route
              path="stages/:stageId/configuration"
              element={<StageDetailRedirect />}
            />
            <Route
              path="stages/:stageId/config"
              element={<StageDetailRedirect />}
            />
            <Route
              path="stage-configuration"
              element={<StageConfiguration />}
            />
            <Route
              path="stage-configuration/:stageId"
              element={<StageConfiguration />}
            />
            <Route path="stage-config" element={<StageConfigRedirect />} />

            <Route path="users" element={<UsersPermissions />} />
            <Route path="sessions" element={<ActiveSessionsManager />} />
            <Route
              path="live-monitor"
              element={
                <ProtectedRoute
                  requireAnyPermission={["tests:*", "tests:view"]}
                >
                  <LiveTestMonitor />
                </ProtectedRoute>
              }
            />

            <Route
              path="live-proctoring"
              element={
                <ProtectedRoute
                  requireAnyPermission={["tests:*", "tests:view"]}
                >
                  <LiveProctoringConsole />
                </ProtectedRoute>
              }
            />

            <Route
              path="live-proctoring/:liveTestId"
              element={
                <ProtectedRoute
                  requireAnyPermission={["tests:*", "tests:view"]}
                >
                  <LiveProctoringConsole />
                </ProtectedRoute>
              }
            />

            <Route path="enrollments" element={<EnrollmentsManager />} />
            <Route path="results" element={<ResultsManager />} />

            <Route path="banners" element={<BannerManager />} />
            <Route path="faqs" element={<FaqManager />} />

            <Route path="notifications" element={<NotificationsManager />} />
            <Route path="current-affairs" element={<CurrentAffairsManager />} />
            <Route path="blogs" element={<BlogManager />} />
            <Route
              path="blog"
              element={<Navigate to="/admin/blogs" replace />}
            />
            <Route
              path="practice-questions"
              element={<PracticeQuestionsManager />}
            />
            <Route path="practice" element={<PracticeRedirect />} />

            <Route path="promotions" element={<PromotionManager />} />
            <Route path="coupons" element={<CouponsManager />} />
            <Route
              path="coming-soon"
              element={<Navigate to="/admin/settings" replace />}
            />

            <Route
              path="subscription-plans"
              element={<SubscriptionPlansManager />}
            />

            <Route path="navigation" element={<NavigationManager />} />
            <Route path="tag-configs" element={<TagConfigsManager />} />
            <Route path="analytics" element={<AdminAnalytics />} />
            <Route
              path="leaderboards"
              element={<LeaderboardResultsUnified />}
            />

            <Route path="deep-analytics" element={<DeepAnalytics />} />
            <Route
              path="diagnostic-health"
              element={<DeepAnalytics diagnosticsOnly />}
            />
            <Route path="content-management" element={<ContentManagement />} />
            <Route path="system-health" element={<SystemHealthMonitor />} />
            <Route
              path="logs"
              element={
                <ProtectedRoute
                  requireAnyPermission={[
                    "settings:view",
                    "settings:read",
                    "settings:*",
                    "system:view",
                    "system:read",
                    "system:*",
                  ]}
                >
                  <ServerLogsManager />
                </ProtectedRoute>
              }
            />

            <Route
              path="terminal"
              element={<Navigate to="/admin/logs" replace />}
            />

            <Route
              path="backups"
              element={
                <ProtectedRoute
                  requireAnyPermission={[
                    "settings:view",
                    "settings:read",
                    "settings:*",
                    "system:view",
                    "system:read",
                    "system:*",
                  ]}
                >
                  <BackupsManager />
                </ProtectedRoute>
              }
            />

            <Route path="activity-log" element={<UserActivityLog />} />
            <Route path="recycle-bin" element={<RecycleBin />} />
            <Route path="settings" element={<AdminSettings />} />
            <Route
              path="payments"
              element={
                <ProtectedRoute
                  requireAnyPermission={[
                    "monetization:view",
                    "monetization:read",
                    "monetization:*",
                  ]}
                >
                  <PaymentsManager />
                </ProtectedRoute>
              }
            />

            <Route
              path="moderation"
              element={
                <ProtectedRoute
                  requireAnyPermission={[
                    "moderation:view",
                    "moderation:read",
                    "moderation:*",
                  ]}
                >
                  <ModerationManager />
                </ProtectedRoute>
              }
            />

            <Route
              path="two-factor"
              element={
                <ProtectedRoute
                  requireAnyPermission={[
                    "settings:view",
                    "settings:read",
                    "settings:*",
                    "system:view",
                    "system:read",
                    "system:*",
                  ]}
                >
                  <TwoFactorManager />
                </ProtectedRoute>
              }
            />

            <Route
              path="*"
              element={
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    height: "60vh",
                    flexDirection: "column",
                    fontFamily: "Inter, system-ui, sans-serif",
                  }}
                >
                  <h1
                    style={{
                      fontSize: "2rem",
                      fontWeight: 700,
                      color: "#1e293b",
                    }}
                  >
                    404
                  </h1>
                  <p style={{ color: "#64748b", marginBottom: "1rem" }}>
                    Admin page not found
                  </p>
                  <Link
                    to="/admin"
                    style={{ color: "#6366f1", textDecoration: "underline" }}
                  >
                    &larr; Back to Dashboard
                  </Link>
                </div>
              }
            />
          </Route>

          <Route
            path="*"
            element={
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  height: "100vh",
                  flexDirection: "column",
                  fontFamily: "Inter, system-ui, sans-serif",
                }}
              >
                <h1
                  style={{
                    fontSize: "3rem",
                    fontWeight: 700,
                    color: "#1e293b",
                  }}
                >
                  404
                </h1>
                <p style={{ color: "#64748b", marginBottom: "1rem" }}>
                  Page not found
                </p>
                <Link
                  to="/admin"
                  style={{ color: "#6366f1", textDecoration: "underline" }}
                >
                  &larr; Back to Dashboard
                </Link>
              </div>
            }
          />
        </Routes>
        <GlobalConfirmHost />
      </Suspense>
    </ErrorBoundary>
  );
}

export default App;
