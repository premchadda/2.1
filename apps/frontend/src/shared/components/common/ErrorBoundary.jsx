export {
  default,
  SimpleErrorBoundary,
} from "@trstprep/shared-config/ErrorBoundary";

import ErrorBoundary from "@trstprep/shared-config/ErrorBoundary";

/**
 * Page-level error boundary
 */
export const PageErrorBoundary = ({ children }) => (
  <ErrorBoundary
    fallback={
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-slate-950">
        <div className="text-center p-8">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-slate-100 mb-4">
            Page Error
          </h1>
          <p className="text-gray-600 dark:text-slate-400 mb-6">
            This page encountered an error and couldn't render properly.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-6 py-3 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors"
          >
            Reload Page
          </button>
        </div>
      </div>
    }
  >
    {children}
  </ErrorBoundary>
);
