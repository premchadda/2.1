import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../../providers/AuthContext";
import { PageSkeleton } from "../common/LoadingSkeleton";

function ProtectedRoute({ children, adminOnly = false }) {
  const { user, authResolved, sessionCheckFailed, retrySessionCheck } =
    useAuth();
  const location = useLocation();

  // Mount account content only after the server confirms the session.
  if (!authResolved) {
    if (sessionCheckFailed) {
      return (
        <section className="mx-auto max-w-lg px-6 py-16 text-center">
          <h1 className="text-lg font-semibold">Can’t reach Trstprep</h1>
          <p
            role="status"
            className="mt-2 text-sm text-gray-600 dark:text-gray-300"
          >
            Try reconnecting to continue your session.
          </p>
          <button
            type="button"
            className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
            onClick={retrySessionCheck}
          >
            Retry connection
          </button>
        </section>
      );
    }
    return (
      <div aria-busy="true">
        <span role="status" className="sr-only">
          Loading your workspace
        </span>
        <PageSkeleton type="dashboard" />
      </div>
    );
  }

  // Redirect to login if not authenticated
  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // Check for admin access if required
  if (adminOnly && user.role !== "admin" && user.isAdmin !== true) {
    return <Navigate to="/dashboard" replace />;
  }

  return children;
}

export default ProtectedRoute;
