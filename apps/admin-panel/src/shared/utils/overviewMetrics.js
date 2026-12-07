export function getOverviewMetrics(stats, analytics) {
  return {
    totalUsers:
      stats?.users ??
      analytics?.userGrowth?.total ??
      analytics?.totalUsers ??
      0,
    activeAccounts:
      stats?.activeUsers ?? analytics?.userGrowth?.activeUsers ?? 0,
    totalTests: stats?.tests ?? 0,
    totalQuestions: stats?.questions ?? 0,
    totalSubmissions: stats?.testAttempts ?? stats?.submissions ?? 0,
    estimatedRevenue: stats?.revenue ?? null,
  };
}
