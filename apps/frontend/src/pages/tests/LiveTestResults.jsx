import { useState, useEffect } from "react";
import { logger } from "@trstprep/shared-config";
import { useParams, useLocation, useNavigate } from "react-router-dom";
import { api } from "../../shared/lib/dataService";
import { formatDuration } from "../../shared/lib/format.js";
import "./TestResults.css";

const LiveTestResults = () => {
  const { liveTestId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();

  const [result, setResult] = useState(location.state?.result || null);
  const [loading, setLoading] = useState(!result);

  useEffect(() => {
    if (!result) {
      const controller = new AbortController();
      const fetchResult = async () => {
        try {
          const response = await api.get(
            `/api/live-tests/${liveTestId}/result`,
            { signal: controller.signal },
          );
          if (!controller.signal.aborted)
            setResult(response.data?.data || null);
        } catch (error) {
          if (error.name !== "AbortError")
            logger.error("Error fetching result:", error);
        } finally {
          if (!controller.signal.aborted) setLoading(false);
        }
      };

      fetchResult();
      return () => controller.abort();
    }
  }, [liveTestId, result]);

  if (loading) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading live test results"
        className="test-results-container"
      >
        <span className="sr-only">Loading results...</span>

        {/* Header Skeleton */}
        <div className="test-results-header flex flex-col items-center space-y-2.5">
          <div
            aria-hidden="true"
            className="h-8 w-64 sm:w-80 max-w-full rounded-lg skeleton-enhanced opacity-25 dark:opacity-80"
          />
          <div
            aria-hidden="true"
            className="h-4 w-48 rounded skeleton-enhanced opacity-20 dark:opacity-70"
          />
        </div>

        <div className="test-results-main">
          {/* Score Hero Card Skeleton */}
          <div className="test-results-card primary">
            <div className="flex justify-center">
              <div
                aria-hidden="true"
                className="w-40 h-40 sm:w-44 sm:h-44 rounded-full skeleton-enhanced opacity-25 dark:opacity-80"
              />
            </div>
            <div className="test-results-details">
              {[1, 2, 3, 4].map((item) => (
                <div key={item} className="test-results-detail">
                  <div
                    aria-hidden="true"
                    className="h-3 w-20 rounded skeleton-enhanced opacity-20 dark:opacity-70"
                  />
                  <div
                    aria-hidden="true"
                    className="h-7 w-16 rounded skeleton-enhanced opacity-25 dark:opacity-80"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* KPI Stat Grid Skeleton */}
          <div className="test-results-grid">
            {[1, 2, 3, 4, 5, 6].map((kpi) => (
              <div key={kpi} className="test-results-stat">
                <div
                  aria-hidden="true"
                  className="w-12 h-12 rounded-lg skeleton-enhanced opacity-25 dark:opacity-80 shrink-0"
                />
                <div className="test-results-stat-content space-y-2">
                  <div
                    aria-hidden="true"
                    className="h-5 w-14 rounded skeleton-enhanced opacity-25 dark:opacity-80"
                  />
                  <div
                    aria-hidden="true"
                    className="h-3 w-24 rounded skeleton-enhanced opacity-20 dark:opacity-70"
                  />
                </div>
              </div>
            ))}
          </div>

          {/* Section Breakdown Skeleton */}
          <div className="test-results-analysis space-y-6">
            <div
              aria-hidden="true"
              className="h-6 w-48 rounded skeleton-enhanced opacity-25 dark:opacity-80"
            />
            <div className="test-results-subjects">
              {[1, 2, 3].map((sec) => (
                <div key={sec} className="test-results-subject space-y-2.5">
                  <div className="flex justify-between items-center">
                    <div
                      aria-hidden="true"
                      className="h-4 w-36 rounded skeleton-enhanced opacity-25 dark:opacity-80"
                    />
                    <div
                      aria-hidden="true"
                      className="h-3.5 w-14 rounded skeleton-enhanced opacity-20 dark:opacity-70"
                    />
                  </div>
                  <div
                    aria-hidden="true"
                    className="h-2 w-full rounded skeleton-enhanced opacity-25 dark:opacity-80"
                  />
                </div>
              ))}
            </div>
            <div className="test-results-comparison">
              {[1, 2, 3].map((cmp) => (
                <div
                  key={cmp}
                  className="test-results-comparison-item flex flex-col items-center space-y-2"
                >
                  <div
                    aria-hidden="true"
                    className="h-3 w-20 rounded skeleton-enhanced opacity-20 dark:opacity-70"
                  />
                  <div
                    aria-hidden="true"
                    className="h-7 w-14 rounded skeleton-enhanced opacity-25 dark:opacity-80"
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!result) {
    return <div className="test-results-error">Results not found</div>;
  }

  if (result.resultReleased === false) {
    return (
      <div className="test-results-container">
        <div className="test-results-header">
          <h1>{result.testTitle || "Live Test"}</h1>
          <p>Your submission has been recorded</p>
        </div>
        <div className="test-results-main">
          <div className="test-results-card primary">
            <div className="test-results-details">
              <div className="test-results-detail">
                <span className="test-results-detail-label">Result Status</span>
                <span className="test-results-detail-value">
                  Pending Release
                </span>
              </div>
              <p>
                Results for this live test have not been released yet. Please
                check back once the test window ends and rankings are published.
              </p>
            </div>
          </div>
          <div className="test-results-actions">
            <button
              className="test-results-btn secondary"
              onClick={() => navigate("/live-tests")}
            >
              Back to Live Tests
            </button>
          </div>
        </div>
      </div>
    );
  }

  const totalMarks = result.totalMarks || 0;
  const totalQuestions = result.totalQuestions || 0;
  const incorrectCount = result.incorrect ?? result.wrong ?? 0;
  const partialCount = result.partialMarks ?? result.partial ?? null;
  const scorePercentage =
    totalMarks > 0 ? Math.round((result.score / totalMarks) * 100) : 0;
  const ringPercentage = Math.max(0, Math.min(100, scorePercentage));
  const airNumber = Number(result.air);
  const hasAir = Number.isFinite(airNumber) && airNumber > 0;
  const hasPercentile =
    result.percentile != null && Number.isFinite(Number(result.percentile));
  const attempted = Number(result.correct || 0) + Number(incorrectCount);
  const accuracy =
    typeof result.accuracy === "number" && !Number.isNaN(result.accuracy)
      ? Math.round(result.accuracy)
      : attempted > 0
        ? Math.round((Number(result.correct || 0) / attempted) * 100)
        : 0;

  return (
    <div className="test-results-container">
      <div className="test-results-header">
        <h1>{result.testTitle}</h1>
        <p>Test Completed Successfully</p>
      </div>

      <div className="test-results-main">
        <div className="test-results-card primary">
          <div className="test-results-circle">
            <svg viewBox="0 0 100 100">
              <circle
                cx="50"
                cy="50"
                r="45"
                fill="none"
                stroke="#334155"
                strokeWidth="2"
              />
              <circle
                cx="50"
                cy="50"
                r="45"
                fill="none"
                stroke="#3b82f6"
                strokeWidth="2"
                strokeDasharray={`${(ringPercentage / 100) * 282.7} 282.7`}
                style={{ transition: "stroke-dasharray 1s ease" }}
              />
            </svg>
            <div className="test-results-circle-text">
              <div className="test-results-score">{scorePercentage}%</div>
              <div className="test-results-label">Score</div>
            </div>
          </div>
          <div className="test-results-details">
            <div className="test-results-detail">
              <span className="test-results-detail-label">Marks Obtained</span>
              <span className="test-results-detail-value">
                {result.score}/{totalMarks}
              </span>
            </div>
            <div className="test-results-detail">
              <span className="test-results-detail-label">Total Questions</span>
              <span className="test-results-detail-value">
                {totalQuestions}
              </span>
            </div>
            <div className="test-results-detail">
              <span className="test-results-detail-label">All India Rank</span>
              <span className="test-results-detail-value">
                {hasAir ? `#${airNumber}` : "—"}
              </span>
            </div>
            <div className="test-results-detail">
              <span className="test-results-detail-label">Percentile</span>
              <span className="test-results-detail-value">
                {hasPercentile
                  ? `${Number(result.percentile).toFixed(1)}%`
                  : "—"}
              </span>
            </div>
          </div>
        </div>

        <div className="test-results-grid">
          <div className="test-results-stat">
            <div className="test-results-stat-icon correct">✓</div>
            <div className="test-results-stat-content">
              <span className="test-results-stat-value">
                {result.correct ?? 0}
              </span>
              <span className="test-results-stat-label">
                Correct ({accuracy}%)
              </span>
            </div>
          </div>

          <div className="test-results-stat">
            <div className="test-results-stat-icon incorrect">✗</div>
            <div className="test-results-stat-content">
              <span className="test-results-stat-value">{incorrectCount}</span>
              <span className="test-results-stat-label">Incorrect</span>
            </div>
          </div>

          {partialCount !== null && (
            <div className="test-results-stat">
              <div className="test-results-stat-icon partial">◐</div>
              <div className="test-results-stat-content">
                <span className="test-results-stat-value">{partialCount}</span>
                <span className="test-results-stat-label">Partial Marks</span>
              </div>
            </div>
          )}

          <div className="test-results-stat">
            <div className="test-results-stat-icon skipped">⊘</div>
            <div className="test-results-stat-content">
              <span className="test-results-stat-value">
                {result.skipped ?? 0}
              </span>
              <span className="test-results-stat-label">Skipped</span>
            </div>
          </div>

          <div className="test-results-stat">
            <div className="test-results-stat-icon time">⏱</div>
            <div className="test-results-stat-content">
              <span className="test-results-stat-value">
                {formatDuration(result.timeSpent)}
              </span>
              <span className="test-results-stat-label">Time Spent</span>
            </div>
          </div>

          <div className="test-results-stat">
            <div className="test-results-stat-icon average">⚖</div>
            <div className="test-results-stat-content">
              <span className="test-results-stat-value">
                {result.avgTime != null ? `${result.avgTime}s` : "—"}
              </span>
              <span className="test-results-stat-label">Avg. per Q</span>
            </div>
          </div>
        </div>

        <div className="test-results-analysis">
          <h2>Performance Analysis</h2>

          <div className="test-results-section">
            <h3>Subject-wise Performance</h3>
            <div className="test-results-subjects">
              {result.subjectPerformance?.map((subject, index) => {
                const rawSubjectPct =
                  subject.maxScore > 0
                    ? (subject.score / subject.maxScore) * 100
                    : 0;
                const clampedSubjectPct = Math.max(
                  0,
                  Math.min(100, rawSubjectPct),
                );
                return (
                  <div key={index} className="test-results-subject">
                    <div className="test-results-subject-header">
                      <span className="test-results-subject-name">
                        {subject.name}
                      </span>
                      <span className="test-results-subject-score">
                        {subject.score}/{subject.maxScore}
                      </span>
                    </div>
                    <div className="test-results-subject-bar">
                      <div
                        className="test-results-subject-fill"
                        style={{
                          width: `${clampedSubjectPct}%`,
                          background:
                            rawSubjectPct > 70 ? "#10b981" : "#f59e0b",
                        }}
                      ></div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="test-results-section">
            <h4>Comparison with Others</h4>
            <div className="test-results-comparison">
              <div className="test-results-comparison-item">
                <span className="test-results-comparison-label">
                  Your Score
                </span>
                <span className="test-results-comparison-value your">
                  {result.score}
                </span>
              </div>
              <div className="test-results-comparison-item">
                <span className="test-results-comparison-label">
                  Average Score
                </span>
                <span className="test-results-comparison-value">
                  {result.averageScore}
                </span>
              </div>
              <div className="test-results-comparison-item">
                <span className="test-results-comparison-label">
                  Highest Score
                </span>
                <span className="test-results-comparison-value highest">
                  {result.highestScore}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="test-results-leaderboard">
          <button
            className="test-results-btn secondary"
            onClick={() => navigate(`/live-tests/${liveTestId}/leaderboard`)}
          >
            View Leaderboard →
          </button>
        </div>

        <div className="test-results-actions">
          <button
            className="test-results-btn primary"
            onClick={() => navigate(`/live-tests/${liveTestId}/review`)}
          >
            Review Answers
          </button>
          <button
            className="test-results-btn secondary"
            onClick={() => navigate("/live-tests")}
          >
            Back to Live Tests
          </button>
        </div>
      </div>
    </div>
  );
};

export default LiveTestResults;
