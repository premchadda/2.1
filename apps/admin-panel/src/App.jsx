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
import { Component, useEffect, lazy, Suspense } from "react";
import { logger } from "@trstprep/shared-config";

const CHUNK_ERROR_RE =
  /Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk/i;

const isChunkLoadError = (error) =>
  error?.name === "ChunkLoadError" || CHUNK_ERROR_RE.test(error?.message || "");

const chunkReloadKey = () =>
  `admin_chunk_reload_${typeof window !== "undefined" ? window.location.pathname || "" : ""}`;

function lazyWithRetry(componentImport) {
  return lazy(async () => {
    try {
      const mod = await componentImport();
      try {
        if (typeof window !== "undefined") {
          window.sessionStorage.removeItem(chunkReloadKey());
        }
      } catch {
        // Ignore storage errors
      }
      return mod;
    } catch (error) {
      if (typeof window !== "undefined" && isChunkLoadError(error)) {
        try {
          const key = chunkReloadKey();
          if (window.sessionStorage.getItem(key) !== "true") {
            window.sessionStorage.setItem(key, "true");
            window.location.reload();
            return new Promise(() => {});
          }
        } catch {
          // Storage unavailable — fall through to RouteErrorBoundary
        }
      }
      throw error;
    }
  });
}

class RouteErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    logger.error("Admin RouteErrorBoundary caught:", error, info);
  }

  componentDidUpdate(prevProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: null });
    }
  }

  handleRetry = () => {
    if (isChunkLoadError(this.state.error)) {
      window.location.reload();
    } else {
      this.setState({ hasError: false, error: null });
    }
  };

  render() {
    if (this.state.hasError) {
      const isChunk = isChunkLoadError(this.state.error);
      return (
        <div className="flex items-center justify-center min-h-[60vh] p-6">
          <div className="text-center max-w-md w-full">
            <h2 className="text-xl font-bold text-gray-900 dark:text-gray-100 mb-2">
              {isChunk ? "Unable to load page" : "Something went wrong"}
            </h2>
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">
              {isChunk
                ? "A newer version may have been deployed. Reload once to fetch the latest files."
                : "This route encountered an unexpected error."}
            </p>
            <div className="flex justify-center gap-3">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 bg-indigo-600 text-white text-sm rounded-lg hover:bg-indigo-700 font-medium transition-colors"
              >
                Reload Page
              </button>
              {!isChunk && (
                <button
                  type="button"
                  onClick={this.handleRetry}
                  className="px-4 py-2 bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 text-sm rounded-lg hover:bg-gray-200 dark:hover:bg-gray-700 font-medium transition-colors"
                >
                  Try Again
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const AdminLayout = lazyWithRetry(
  () => import("./shared/components/AdminLayout"),
);
import ProtectedRoute from "./shared/components/ProtectedRoute";
import { hasPermission, hasScopedApiPermission } from "./shared/lib/rbac";
import { useAuth } from "./shared/providers/AuthContext";
import { GlobalConfirmHost } from "./shared/components/common/ConfirmModal";
import ErrorBoundary from "./shared/components/common/ErrorBoundary";
import { PageSkeleton } from "./shared/components/common/LoadingSkeleton";

const Login = lazyWithRetry(() => import("./features/admin/auth/Login"));
const AdminDashboard = lazyWithRetry(
  () => import("./features/admin/dashboard/AdminDashboard"),
);

const ContentBuilderDashboard = lazyWithRetry(
  () => import("./features/admin/dashboard/ContentBuilderDashboard"),
);

function AdminDashboardHome() {
  const { isContentBuilder } = useOutletContext();
  return isContentBuilder ? <ContentBuilderDashboard /> : <AdminDashboard />;
}

const TestSeriesManager = lazyWithRetry(
  () => import("./features/admin/assessments-quizzes/TestSeriesManager"),
);
const TestsManager = lazyWithRetry(
  () => import("./features/admin/assessments-quizzes/TestsManager"),
);
const QuestionIntelligence = lazyWithRetry(
  () => import("./features/admin/assessments-quizzes/QuestionIntelligence"),
);
const GuidedTestBuilder = lazyWithRetry(
  () => import("./features/admin/assessments-quizzes/GuidedTestBuilder"),
);
const AdaptiveExamsStudio = lazyWithRetry(
  () => import("./features/admin/assessments-quizzes/AdaptiveExamsStudio"),
);
function AdaptiveExamsStudioRoute() {
  const { user } = useAuth();
  const permissions = Array.isArray(user?.permissions) ? user.permissions : [];
  return (
    <AdaptiveExamsStudio
      canCreateLinks={hasScopedApiPermission(permissions, "stage2", "create")}
      canEditLinks={hasScopedApiPermission(permissions, "stage2", "edit")}
      canDeleteLinks={hasScopedApiPermission(permissions, "stage2", "delete")}
    />
  );
}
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
const QuestionsManager = lazyWithRetry(
  () => import("./features/admin/assessments-quizzes/QuestionsManager"),
);
const QuizzesManager = lazyWithRetry(
  () => import("./features/admin/assessments-quizzes/QuizzesManager"),
);
const SectionsManager = lazyWithRetry(
  () => import("./features/admin/assessments-quizzes/SectionsManager"),
);
const PracticeQuestionsManager = lazyWithRetry(
  () => import("./features/admin/assessments-quizzes/PracticeQuestionsManager"),
);

const StudyMaterialsManager = lazyWithRetry(
  () => import("./features/admin/study-materials/StudyMaterialsManager"),
);
const SubjectHierarchyManager = lazyWithRetry(
  () => import("./features/admin/study-materials/SubjectHierarchyManager"),
);
const ContentManagement = lazyWithRetry(
  () => import("./features/admin/study-materials/ContentManagement"),
);
const CurrentAffairsManager = lazyWithRetry(
  () => import("./features/admin/study-materials/CurrentAffairsManager"),
);
const BlogManager = lazyWithRetry(
  () => import("./features/admin/study-materials/BlogManager"),
);
const CategoriesManager = lazyWithRetry(
  () => import("./features/admin/exams-categories/CategoriesManager"),
);

const ExamCategoriesManager = lazyWithRetry(
  () => import("./features/admin/exams-categories/ExamCategoriesManager"),
);
const ExamInfoManager = lazyWithRetry(
  () => import("./features/admin/exams-categories/ExamInfoManager"),
);
const ExamSeasonsManager = lazyWithRetry(
  () => import("./features/admin/exams-categories/ExamSeasonsManager"),
);
const StagesManager = lazyWithRetry(
  () => import("./features/admin/exams-categories/StagesManager"),
);
const StageConfiguration = lazyWithRetry(
  () => import("./features/admin/exams-categories/StageConfiguration"),
);
const TagConfigsManager = lazyWithRetry(
  () => import("./features/admin/exams-categories/TagConfigsManager"),
);

const AdminAnalytics = lazyWithRetry(
  () => import("./features/admin/analytics-insights/AdminAnalytics"),
);
const DeepAnalytics = lazyWithRetry(
  () => import("./features/admin/analytics-insights/DeepAnalytics"),
);
const LeaderboardResultsUnified = lazyWithRetry(
  () => import("./features/admin/analytics-insights/LeaderboardResultsUnified"),
);

const EnrollmentsManager = lazyWithRetry(
  () => import("./features/admin/users-enrollments/EnrollmentsManager"),
);
const UsersPermissions = lazyWithRetry(
  () => import("./features/admin/users-enrollments/UsersPermissions"),
);
const UserActivityLog = lazyWithRetry(
  () => import("./features/admin/users-enrollments/UserActivityLog"),
);

const AuditTrailManager = lazyWithRetry(
  () => import("./features/admin/audit-compliance/AuditTrailManager"),
);
const ResultsManager = lazyWithRetry(
  () => import("./features/admin/audit-compliance/ResultsManager"),
);

const NotificationsManager = lazyWithRetry(
  () => import("./features/admin/notifications-comms/NotificationsManager"),
);
const BannerManager = lazyWithRetry(
  () => import("./features/admin/notifications-comms/BannerManager"),
);
const FaqManager = lazyWithRetry(
  () => import("./features/admin/notifications-comms/FaqManager"),
);
const EmailTemplatesManager = lazyWithRetry(
  () => import("./features/admin/notifications-comms/EmailTemplatesManager"),
);

const SubscriptionPlansManager = lazyWithRetry(
  () =>
    import("./features/admin/subscriptions-monetization/SubscriptionPlansManager"),
);
const CouponsManager = lazyWithRetry(
  () => import("./features/admin/subscriptions-monetization/CouponsManager"),
);
const PromotionManager = lazyWithRetry(
  () => import("./features/admin/subscriptions-monetization/PromotionManager"),
);
const PaymentsManager = lazyWithRetry(
  () => import("./features/admin/subscriptions-monetization/PaymentsManager"),
);

const AdminSettings = lazyWithRetry(
  () => import("./features/admin/system-settings/AdminSettings"),
);
const BackupsManager = lazyWithRetry(
  () => import("./features/admin/system-settings/BackupsManager"),
);
const NavigationManager = lazyWithRetry(
  () => import("./features/admin/system-settings/NavigationManager"),
);
const RecycleBin = lazyWithRetry(
  () => import("./features/admin/system-settings/RecycleBin"),
);
const SystemHealthMonitor = lazyWithRetry(
  () => import("./features/admin/system-settings/SystemHealthMonitor"),
);
const ServerLogsManager = lazyWithRetry(
  () => import("./features/admin/system-settings/ServerLogsManager"),
);
const ActiveSessionsManager = lazyWithRetry(
  () => import("./features/admin/system-settings/ActiveSessionsManager"),
);
const LiveTestMonitor = lazyWithRetry(
  () => import("./features/admin/system-settings/LiveTestMonitor"),
);
const LiveProctoringConsole = lazyWithRetry(
  () => import("./features/admin/assessments-quizzes/LiveProctoringConsole"),
);
const ModerationManager = lazyWithRetry(
  () => import("./features/admin/moderation/ModerationManager"),
);
function ModerationManagerRoute() {
  const { user } = useAuth();
  const permissions = Array.isArray(user?.permissions) ? user.permissions : [];
  return (
    <ModerationManager
      canReadPractice={hasScopedApiPermission(permissions, "practice", "view")}
      canEditReports={hasScopedApiPermission(permissions, "practice", "edit")}
      canEditDoubts={hasScopedApiPermission(permissions, "moderation", "edit")}
      canDeleteDoubts={hasScopedApiPermission(
        permissions,
        "moderation",
        "delete",
      )}
    />
  );
}
const TwoFactorManager = lazyWithRetry(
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
      <RouteErrorBoundary resetKey={location.pathname}>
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
              <Route
                path="adaptive-exams"
                element={<AdaptiveExamsStudioRoute />}
              />
              <Route path="sections" element={<SectionsManager />} />
              <Route
                path="section"
                element={<Navigate to="/admin/sections" replace />}
              />

              <Route path="quizzes" element={<QuizzesManager />} />
              <Route path="categories" element={<CategoriesManager />} />

              <Route
                path="study-materials"
                element={<StudyMaterialsManager />}
              />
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

              <Route
                path="email-templates"
                element={<EmailTemplatesManager />}
              />
              {/* Canonical: /admin/users?tab=roles — keep legacy path as redirect */}
              <Route
                path="roles-permissions"
                element={<Navigate to="/admin/users?tab=roles" replace />}
              />

              <Route
                path="audit-trail"
                element={
                  <ProtectedRoute
                    requireAnyPermission={[
                      "audit:view",
                      "audit:read",
                      "audit:*",
                    ]}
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
                  <Navigate
                    to="/admin/study-materials?tab=curriculum"
                    replace
                  />
                }
              />

              <Route
                path="exam-categories"
                element={<ExamCategoriesManager />}
              />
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
              <Route
                path="current-affairs"
                element={<CurrentAffairsManager />}
              />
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
              <Route
                path="content-management"
                element={<ContentManagement />}
              />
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
                    <ModerationManagerRoute />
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
      </RouteErrorBoundary>
    </ErrorBoundary>
  );
}

export default App;
