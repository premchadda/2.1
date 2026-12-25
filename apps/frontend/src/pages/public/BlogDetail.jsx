import { useState, useEffect } from "react";
import { logger } from "@trstprep/shared-config";
import { useParams, Link } from "react-router-dom";
import { toast } from "react-hot-toast";
import { Calendar, User, Clock, ArrowLeft, Share2 } from "lucide-react";
// NOTE: dataService default-exports the shared axios instance (apiClient).
import apiClient, { isCancel } from "../../shared/lib/dataService";
import sanitizeHtml from "../../shared/lib/sanitizeHtml";
import LazyImage from "../../shared/components/common/LazyImage";

export default function BlogDetail() {
  const { id } = useParams();
  const [blog, setBlog] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchBlog(controller.signal);
    return () => controller.abort();
  }, [id]);

  const fetchBlog = async (signal) => {
    try {
      setLoading(true);
      setError(null);
      setBlog(null);
      const response = await apiClient.get(`/api/blogs/${id}`, { signal });
      if (signal?.aborted) return;
      if (response.data?.success && response.data?.data) {
        const data = response.data.data;
        setBlog({
          ...data,
          imageUrl:
            data.featuredImage ||
            data.thumbnail ||
            data.image ||
            data.coverImage,
          author: data.author || "Trstprep Team",
        });
      } else {
        setError("Blog post not found");
      }
    } catch (error) {
      if (!signal?.aborted && !isCancel(error)) {
        logger.error("Failed to fetch blog:", error);
        setError("Failed to load blog post");
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  };

  const handleShare = async () => {
    const shareUrl = window.location.href;
    const shareData = {
      title: blog?.title || "Trstprep Blog",
      text: blog?.title || "Check out this article on Trstprep",
      url: shareUrl,
    };
    try {
      if (navigator.share) {
        await navigator.share(shareData);
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        toast.success("Article link copied to clipboard");
        return;
      }
      toast.error("Sharing is not supported in this browser");
    } catch (err) {
      if (err?.name === "AbortError") return;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(shareUrl);
          toast.success("Article link copied to clipboard");
          return;
        }
      } catch {
        // Fall through to error toast
      }
      logger.error("Failed to share article:", err);
      toast.error("Could not share article link");
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 py-8">
        <div className="max-w-4xl mx-auto px-4">
          <div className="animate-pulse">
            <div className="h-8 bg-gray-200 w-1/4 rounded mb-4"></div>
            <div className="h-12 bg-gray-200 w-3/4 rounded mb-4"></div>
            <div className="h-64 bg-gray-200 rounded-xl mb-4"></div>
            <div className="h-4 bg-gray-200 w-full rounded mb-2"></div>
            <div className="h-4 bg-gray-200 w-full rounded mb-2"></div>
            <div className="h-4 bg-gray-200 w-3/4 rounded"></div>
          </div>
        </div>
      </div>
    );
  }

  if (error || !blog) {
    return (
      <div className="min-h-screen bg-gray-50 py-8">
        <div className="max-w-4xl mx-auto px-4 text-center">
          <h1 className="text-2xl font-bold text-gray-900 mb-4">
            Blog Not Found
          </h1>
          <p className="text-gray-600 mb-6">
            {error || "The blog post you are looking for does not exist."}
          </p>
          <Link to="/blog" className="text-indigo-600 hover:underline">
            Back to Blog
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 py-8">
      <div className="max-w-4xl mx-auto px-4">
        {/* Back Button */}
        <Link
          to="/blog"
          className="inline-flex items-center gap-2 text-gray-600 hover:text-gray-900 mb-6"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Blog
        </Link>

        {/* Article */}
        <article className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
          {/* Hero Image */}
          {blog.imageUrl && (
            <div className="h-64 md:h-96 bg-gray-200">
              <LazyImage
                src={blog.imageUrl}
                alt={blog.title}
                width={1200}
                height={600}
                className="w-full h-full object-cover"
              />
            </div>
          )}

          <div className="p-6 md:p-8">
            {/* Meta Info */}
            <div className="flex flex-wrap items-center gap-4 text-sm text-gray-500 mb-4">
              <span className="flex items-center gap-1">
                <Calendar className="w-4 h-4" />
                {new Date(blog.createdAt).toLocaleDateString("en-IN", {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })}
              </span>
              <span className="flex items-center gap-1">
                <User className="w-4 h-4" />
                {blog.author || "Trstprep Team"}
              </span>
              {blog.readTime && (
                <span className="flex items-center gap-1">
                  <Clock className="w-4 h-4" />
                  {blog.readTime}
                </span>
              )}
            </div>

            {/* Title */}
            <h1 className="text-xl sm:text-2xl lg:text-3xl md:text-2xl sm:text-3xl lg:text-4xl font-bold text-gray-900 mb-6">
              {blog.title}
            </h1>

            {/* Category Tags */}
            {blog.tags && blog.tags.length > 0 && (
              <div className="flex flex-wrap gap-2 mb-6">
                {blog.tags.map((tag) => (
                  <span
                    key={tag}
                    className="px-3 py-1 bg-indigo-100 text-indigo-700 rounded-full text-sm"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}

            {/* FIX 2.11: Sanitize blog content to prevent stored XSS */}
            <div
              className="prose max-w-none text-gray-700 leading-relaxed"
              dangerouslySetInnerHTML={{
                __html: sanitizeHtml(blog.description || blog.content || ""),
              }}
            />

            {/* Share */}
            <div className="mt-8 pt-6 border-t border-gray-100">
              <div className="flex items-center justify-between">
                <span className="text-gray-600">Share this article:</span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleShare}
                    aria-label="Share this article"
                    title="Share this article"
                    className="p-2 hover:bg-gray-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <Share2 className="w-5 h-5 text-gray-600" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </article>

        {/* Related Articles */}
        <div className="mt-8">
          <h2 className="text-xl font-bold text-gray-900 mb-4">
            Related Articles
          </h2>
          <Link to="/blog" className="text-indigo-600 hover:underline">
            View all articles →
          </Link>
        </div>
      </div>
    </div>
  );
}
