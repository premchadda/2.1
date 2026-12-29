import { useState, useEffect } from "react";
import { logger } from "@trstprep/shared-config";
import { Helmet } from "react-helmet-async";
import {
  Link,
  useParams,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { ArrowLeft, Bookmark, Share2, Square, Volume2 } from "lucide-react";
import useAudioExplainer from "../../shared/hooks/useAudioExplainer";
import {
  articlePlainText,
  localDateKey,
  parseReaderDate,
  shareNews,
  useMobileReader,
  useSavedNews,
} from "../study/currentAffairsReader";
import { api, isCancel } from "../../shared/lib/dataService";
import sanitizeHtml from "../../shared/lib/sanitizeHtml";
import MathRenderer from "../../shared/components/MathRenderer";
import { toast } from "react-hot-toast";
import { useAuth } from "../../shared/providers/AuthContext";
import { getLanguageDisplayName } from "../../shared/lib/language";
import { getErrorStatus } from "../../shared/lib/apiClient.js";
import "./CurrentAffairsDetail.css";

const CurrentAffairsDetail = () => {
  const { caId } = useParams();
  return <Article key={caId} caId={caId} />;
};

function MobileArticleActions({ article, articleId }) {
  const saved = useSavedNews();
  const audio = useAudioExplainer();
  const isSaved = saved.isSaved(articleId);
  const language = String(article.language || "").toLowerCase();
  const speechLanguage = ["hi", "hin", "hindi"].includes(language)
    ? "hi"
    : ["en", "eng", "english"].includes(language)
      ? "en"
      : null;
  const share = async () => {
    try {
      const url = new URL(
        `/current-affairs/${encodeURIComponent(articleId)}`,
        window.location.origin,
      ).href;
      if ((await shareNews(url, article.title)) === "copied")
        toast.success("Link copied");
    } catch {
      toast.error("Could not share this article");
    }
  };
  return (
    <div className="ca-reader-actions" aria-label="Article actions">
      <button
        type="button"
        disabled={!saved.available}
        aria-pressed={isSaved}
        onClick={() => {
          if (!saved.toggle({ id: articleId, title: article.title }))
            toast.error("Could not update saved news on this device");
        }}
      >
        <Bookmark
          className={`w-5 h-5 ${isSaved ? "fill-current" : ""}`}
          aria-hidden="true"
        />
        {isSaved ? "Saved on this device" : "Save on this device"}
      </button>
      <button type="button" onClick={share}>
        <Share2 className="w-5 h-5" aria-hidden="true" /> Share
      </button>
      {audio.isSupported && speechLanguage && (
        <button
          type="button"
          onClick={() => {
            if (audio.isPlaying) audio.stop();
            else
              audio.play(
                [
                  article.title,
                  articlePlainText(article.content || article.description),
                ]
                  .filter(Boolean)
                  .join(". "),
                speechLanguage,
              );
          }}
        >
          {audio.isPlaying ? (
            <Square className="w-5 h-5" aria-hidden="true" />
          ) : (
            <Volume2 className="w-5 h-5" aria-hidden="true" />
          )}
          {audio.isPlaying ? "Stop listening" : "Listen"}
        </button>
      )}
    </div>
  );
}

const Article = ({ caId }) => {
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();
  const isMobile = useMobileReader();
  const [searchParams] = useSearchParams();
  const dateParam = searchParams.get("date");
  const backParams = new URLSearchParams();
  if (dateParam && localDateKey(parseReaderDate(dateParam)) === dateParam)
    backParams.set("date", dateParam);
  if (searchParams.get("saved") === "1") backParams.set("saved", "1");
  const backHref = `/current-affairs${backParams.size ? `?${backParams}` : ""}`;

  const [article, setArticle] = useState(null);
  const [quiz, setQuiz] = useState(null);
  const [quizAnswers, setQuizAnswers] = useState({});
  const [quizSubmitted, setQuizSubmitted] = useState(false);
  const [quizResult, setQuizResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showQuiz, setShowQuiz] = useState(false);
  const [quizLoading, setQuizLoading] = useState(false);
  const [quizUnavailableForId, setQuizUnavailableForId] = useState(null);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  // Declared before quizUnavailable: const bindings are in the temporal dead
  // zone until this line, so reading articleId earlier threw on every render.
  const articleId = article?.id || article?._id || caId;
  const quizUnavailable = quizUnavailableForId === articleId;

  useEffect(() => {
    setLoading(true);
    setError(null);
    const controller = new AbortController();
    const fetchArticle = async () => {
      try {
        const response = await api.get(`/api/current-affairs/${caId}`, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (response.data?.success === false)
          throw new Error("Failed to load article");
        const raw = response.data?.data || null;
        if (!raw) {
          setArticle(null);
          return;
        }
        // Mirror list-page normalization (pages/study/CurrentAffairs.jsx):
        // backend may return `description` instead of `content`, `summary`
        // instead of `excerpt`, and `published_at`/`created_at` instead of `date`.
        const a = raw;
        setArticle({
          ...a,
          _id: a.id || a._id,
          id: a.id || a._id,
          content: a.description || a.content || "",
          excerpt: a.summary || a.description || a.excerpt || "",
          summary: a.summary || a.description || a.excerpt || "",
          description: a.description || a.content || "",
          date:
            a.date ||
            a.published_at ||
            a.publishedAt ||
            a.created_at ||
            a.createdAt,
          imageUrl: a.imageUrl || a.image_url || null,
        });
      } catch (err) {
        if (controller.signal.aborted || isCancel(err)) return;
        logger.error("Error fetching article:", err);
        // A 404 is a genuine "not found"; anything else is a load failure and
        // must not be presented as a missing article.
        if (getErrorStatus(err) !== 404) {
          setError("Failed to load article");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    fetchArticle();
    return () => controller.abort();
  }, [caId, reloadKey]);

  const fetchQuiz = async () => {
    if (!isAuthenticated) {
      toast("Please login to take the quiz", { icon: "🔒" });
      navigate("/login");
      return;
    }
    try {
      setQuizLoading(true);
      const response = await api.get(`/api/current-affairs/${articleId}/quiz`);
      const quizData = response.data?.data || null;
      if (
        !quizData ||
        !Array.isArray(quizData.questions) ||
        quizData.questions.length === 0
      ) {
        setQuizUnavailableForId(articleId);
        setQuiz(null);
        setShowQuiz(false);
        toast("No quiz is available for this article yet.", { icon: "ℹ️" });
        return;
      }
      setQuizUnavailableForId(null);
      setQuiz(quizData);
      setShowQuiz(true);
    } catch (error) {
      if (getErrorStatus(error) === 404) {
        setQuizUnavailableForId(articleId);
        setQuiz(null);
        setShowQuiz(false);
        toast("No quiz is available for this article yet.", { icon: "ℹ️" });
        return;
      }
      logger.error("Error fetching quiz:", error);
      toast.error("Could not load quiz right now. Please try again.");
    } finally {
      setQuizLoading(false);
    }
  };

  const handleQuizAnswerChange = (questionIndex, answer) => {
    setQuizAnswers({
      ...quizAnswers,
      [questionIndex]: answer,
    });
  };

  const handleSubmitQuiz = async () => {
    try {
      const response = await api.post(
        `/api/current-affairs/${article?.id || article?._id || caId}/quiz/attempt`,
        { answers: quizAnswers },
      );
      const result = response.data?.data || null;

      if (result) {
        setQuizResult({
          ...result,
          score: result.correctCount ?? result.score ?? 0,
        });
        setQuizSubmitted(true);
      }
    } catch (error) {
      logger.error("Error submitting quiz:", error);
      toast.error(
        getErrorStatus(error) === 401
          ? "Please login to submit the quiz."
          : "Error submitting quiz",
      );
    }
  };

  if (loading) {
    return (
      <div
        className="ca-detail-container"
        role="status"
        aria-busy="true"
        aria-label="Loading article"
      >
        <span className="sr-only">Loading article...</span>
        <div className="ca-detail-header">
          <div
            className="h-9 w-48 rounded-[10px] skeleton-enhanced"
            aria-hidden="true"
          />
        </div>

        <div className="ca-detail-main">
          <div className="ca-detail-article">
            {/* Meta row */}
            <div className="ca-detail-meta">
              <div
                className="h-6 w-24 rounded-full skeleton-enhanced"
                aria-hidden="true"
              />
              <div
                className="h-4 w-28 rounded skeleton-enhanced"
                aria-hidden="true"
              />
              <div
                className="h-6 w-16 rounded-md skeleton-enhanced"
                aria-hidden="true"
              />
            </div>

            {/* Article Header */}
            <div className="space-y-2.5 mb-5">
              <div
                className="h-8 w-5/6 rounded-lg skeleton-enhanced"
                aria-hidden="true"
              />
              <div
                className="h-8 w-2/3 rounded-lg skeleton-enhanced"
                aria-hidden="true"
              />
            </div>

            {/* Excerpt / Cover Callout */}
            <div
              className="h-24 w-full rounded-xl skeleton-enhanced mb-6"
              aria-hidden="true"
            />

            {/* Cover Block */}
            <div
              className="h-48 sm:h-56 w-full rounded-xl skeleton-enhanced mb-7"
              aria-hidden="true"
            />

            {/* Paragraph Skeletons */}
            <div className="space-y-3 mb-8">
              {["w-full", "w-11/12", "w-full", "w-4/5", "w-full", "w-3/4"].map(
                (widthClass, idx) => (
                  <div
                    key={`ca-para-${idx}`}
                    className={`h-4 ${widthClass} rounded skeleton-enhanced`}
                    aria-hidden="true"
                  />
                ),
              )}
            </div>

            {/* Topics & Quiz Button */}
            <div className="ca-detail-topics">
              <div
                className="h-5 w-32 rounded skeleton-enhanced mb-3"
                aria-hidden="true"
              />
              <div className="ca-detail-topics-list">
                {[1, 2, 3, 4].map((pill) => (
                  <div
                    key={`ca-topic-${pill}`}
                    className="h-7 w-20 rounded-full skeleton-enhanced"
                    aria-hidden="true"
                  />
                ))}
              </div>
            </div>

            <div className="ca-detail-quiz-section">
              <div
                className="h-12 w-56 max-w-full rounded-xl skeleton-enhanced mx-auto"
                aria-hidden="true"
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="ca-detail-error" role="alert">
        <div className="text-center">
          <p className="mb-4">Something went wrong: {error}</p>
          <button
            type="button"
            className="ca-detail-back"
            onClick={() => setReloadKey((key) => key + 1)}
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!article) {
    return <div className="ca-detail-error">Article not found</div>;
  }

  const formatDate = (dateString) => {
    const normalized =
      dateString || article?.published_at || article?.created_at;
    if (!normalized) return "";
    const parsed = new Date(normalized);
    if (Number.isNaN(parsed.getTime())) return "";
    return parsed.toLocaleDateString("en-US", {
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  };

  return (
    <div className="ca-detail-container">
      <Helmet>
        <title>{article?.title || "Current Affairs"} | Trstprep</title>
        <meta
          name="description"
          content={
            article?.summary || "Read the latest current affairs on Trstprep."
          }
        />
        <meta
          property="og:title"
          content={`${article?.title || "Current Affairs"} | Trstprep`}
        />
        <meta
          property="og:description"
          content={
            article?.summary || "Read the latest current affairs on Trstprep."
          }
        />
        <meta property="og:type" content="article" />
        <meta property="og:image" content="/og-image.png" />
      </Helmet>
      {/* Header */}
      {isMobile ? (
        <header className="ca-reader-header">
          <Link
            to={backHref}
            className="ca-reader-back"
            aria-label="Back to Current Affairs"
          >
            <ArrowLeft className="w-5 h-5" aria-hidden="true" />
          </Link>
          <div className="ca-reader-heading">
            <h2>Current Affairs</h2>
            <p>Trstprep</p>
          </div>
          <Link
            className="ca-reader-header-action"
            to="/current-affairs?saved=1"
          >
            Saved news
          </Link>
          {!showQuiz && !quizUnavailable && (
            <button
              type="button"
              className="ca-reader-header-action"
              disabled={quizLoading}
              onClick={fetchQuiz}
            >
              {quizLoading ? "Loading…" : "Attempt quiz"}
            </button>
          )}
        </header>
      ) : (
        <div className="ca-detail-header">
          <button className="ca-detail-back" onClick={() => navigate(backHref)}>
            ← Back to Current Affairs
          </button>
        </div>
      )}

      <div className="ca-detail-main">
        {!showQuiz ? (
          <>
            {/* Article Section */}
            <article className="ca-detail-article">
              {isMobile && article.imageUrl && (
                <img
                  className="ca-reader-cover"
                  alt=""
                  src={article.imageUrl}
                  width="800"
                  height="450"
                  decoding="async"
                  onError={(event) => {
                    event.currentTarget.hidden = true;
                  }}
                />
              )}
              <div className="ca-detail-meta">
                <span className="ca-detail-category">{article.category}</span>
                <span className="ca-detail-date">
                  {formatDate(
                    article.date || article.published_at || article.created_at,
                  )}
                </span>
                <span className="ca-detail-language">
                  {getLanguageDisplayName(article.language) || article.language}
                </span>
              </div>

              <h1 className="ca-detail-title">{article.title}</h1>

              {(!isMobile ||
                (article.summary && article.summary !== article.content)) && (
                <div className="ca-detail-excerpt">
                  <p>
                    {isMobile
                      ? articlePlainText(article.summary)
                      : article.summary ||
                        article.description ||
                        article.excerpt ||
                        ""}
                  </p>
                </div>
              )}

              <div className="ca-detail-body">
                <div
                  dangerouslySetInnerHTML={{
                    __html: sanitizeHtml(
                      article.description || article.content || "",
                    ),
                  }}
                />
              </div>

              {/* Related Topics */}
              {article.topics && article.topics.length > 0 && (
                <div className="ca-detail-topics">
                  <h2>Related Topics</h2>
                  <div className="ca-detail-topics-list">
                    {article.topics.map((topic, idx) => (
                      <span
                        key={
                          typeof topic === "string"
                            ? topic
                            : (topic?.id ?? topic?._id ?? idx)
                        }
                        className="ca-detail-topic-tag"
                      >
                        {topic}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {isMobile && (
                <MobileArticleActions article={article} articleId={articleId} />
              )}

              {/* Quiz Button */}
              <div className="ca-detail-quiz-section">
                {quizUnavailable ? (
                  <div className="inline-flex max-w-full flex-wrap items-center gap-2 px-3 sm:px-4 py-2.5 rounded-xl bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-sm font-medium text-gray-600 dark:text-gray-300">
                    <span>No quiz is available for this article yet.</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={quizLoading}
                    className="ca-detail-btn-quiz focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60 disabled:cursor-not-allowed"
                    onClick={fetchQuiz}
                  >
                    {quizLoading
                      ? "Loading Quiz..."
                      : "📝 Take Quiz on this Article"}
                  </button>
                )}
              </div>
            </article>
          </>
        ) : (
          <>
            {/* Quiz Section */}
            <div className="ca-quiz-container">
              <div className="ca-quiz-header">
                <h2>Quiz: {article.title}</h2>
                {quizSubmitted && (
                  <div className="ca-quiz-score">
                    Your Score:{" "}
                    <span className="ca-quiz-score-value">
                      {quizResult.score}/{quizResult.totalQuestions}
                    </span>
                  </div>
                )}
              </div>

              <div className="ca-quiz-questions">
                {quiz?.questions?.map((question, idx) => (
                  <div
                    key={question.id || question._id || `q-${idx}`}
                    className="ca-quiz-question"
                  >
                    <h3 className="ca-quiz-question-title flex items-center gap-1.5">
                      <span>Question {idx + 1}:</span>
                      <MathRenderer
                        text={sanitizeHtml(
                          question.text || question.question || "",
                        )}
                      />
                    </h3>

                    <div className="ca-quiz-options">
                      {(question.options || []).map((option, optIdx) => (
                        <label
                          key={
                            typeof option === "string"
                              ? `${idx}-${option}`
                              : (option?.id ??
                                option?._id ??
                                `${idx}-${optIdx}`)
                          }
                          className={`ca-quiz-option ${
                            quizAnswers[idx] === option ? "selected" : ""
                          } ${
                            quizSubmitted && option === question.correct
                              ? "correct"
                              : ""
                          } ${
                            quizSubmitted &&
                            quizAnswers[idx] === option &&
                            option !== question.correct
                              ? "incorrect"
                              : ""
                          }`}
                        >
                          <input
                            aria-label={`Option ${option}`}
                            type="radio"
                            name={`question-${idx}`}
                            value={option}
                            checked={quizAnswers[idx] === option}
                            onChange={() => handleQuizAnswerChange(idx, option)}
                            disabled={quizSubmitted}
                          />
                          <span className="ca-quiz-option-label">
                            <MathRenderer text={sanitizeHtml(option)} />
                          </span>
                          {quizSubmitted && option === question.correct && (
                            <span className="ca-quiz-option-mark">✓</span>
                          )}
                        </label>
                      ))}
                    </div>

                    {quizSubmitted && (
                      <div className="ca-quiz-explanation">
                        <div className="flex items-start gap-1">
                          <strong>Explanation:</strong>
                          <MathRenderer
                            text={sanitizeHtml(
                              question.explanation ||
                                "No explanation provided.",
                            )}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="ca-quiz-actions">
                {!quizSubmitted ? (
                  <>
                    <button
                      className="ca-quiz-btn secondary"
                      onClick={() => setShowQuiz(false)}
                    >
                      ← Back to Article
                    </button>
                    <button
                      className="ca-quiz-btn primary"
                      onClick={handleSubmitQuiz}
                    >
                      Submit Quiz →
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      className="ca-quiz-btn secondary"
                      onClick={() => setShowQuiz(false)}
                    >
                      ← Back to Article
                    </button>
                    <button
                      className="ca-quiz-btn primary"
                      onClick={() => navigate(backHref)}
                    >
                      Back to Current Affairs →
                    </button>
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default CurrentAffairsDetail;
