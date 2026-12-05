import { useState } from "react";
import { logger } from "@trstprep/shared-config";
import { Link } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import { ChevronDown, ChevronUp, HelpCircle, AlertCircle } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import api from "../../shared/lib/api";
import { AnimatedHero, Breadcrumb } from "../../shared/components";

export default function Faq() {
  const [openIndex, setOpenIndex] = useState(0);

  // Fetch FAQ data from real API - NO HARDCODED FALLBACK
  const {
    data: faqs = [],
    isLoading,
    _error,
    isError,
  } = useQuery({
    queryKey: ["public-faqs"],
    queryFn: async () => {
      try {
        const response = await api.get("/api/faqs");
        const data = response.data?.data || response.data || [];

        // Transform API response to standard format if needed
        return data.map((item) => ({
          q: item.question || item.q || item.title,
          a: item.answer || item.a || item.content,
          id: item.id || item._id,
        }));
      } catch (err) {
        // Log error but don't use fallback - let the UI handle empty state
        logger.error("FAQ API error:", err.message);
        throw err; // Re-throw to trigger error state
      }
    },
    staleTime: 1000 * 60 * 60, // 1 hour
    retry: 2, // Retry twice before showing error
  });

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-slate-950">
      <Helmet>
        <title>FAQ | Trstprep</title>
        <meta
          name="description"
          content="Frequently asked questions about Trstprep - test preparation, accounts, subscriptions, and more."
        />
        <meta property="og:title" content="FAQ | Trstprep" />
        <meta
          property="og:description"
          content="Frequently asked questions about Trstprep."
        />
        <meta property="og:type" content="website" />
        <meta property="og:image" content="/og-image.png" />
      </Helmet>
      {/* Breadcrumb Section */}
      <div className="hidden sm:block bg-white dark:bg-slate-900 border-b border-gray-100 dark:border-slate-800">
        <div className="max-w-4xl mx-auto px-4 py-3">
          <Breadcrumb
            items={[{ label: "Home", path: "/" }, { label: "FAQs" }]}
          />
        </div>
      </div>

      <AnimatedHero
        pageType="faqs"
        title="Frequently Asked Questions"
        subtitle="Find answers to common questions about Trstprep features, accounts, and payments."
        compact={true}
      />

      <div className="max-w-3xl mx-auto px-4 py-6 sm:py-8">
        {isLoading ? (
          <div
            className="space-y-4"
            role="status"
            aria-busy="true"
            aria-label="Loading FAQs"
          >
            <span className="sr-only">Loading answers...</span>
            {/* FAQ Accordion Row Skeletons */}
            {[0, 1, 2, 3, 4].map((idx) => (
              <div
                key={`faq-row-${idx}`}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-gray-100 dark:border-slate-800 shadow-sm p-5 md:p-6"
              >
                <div className="flex items-center justify-between gap-4">
                  <div
                    className={`h-5 ${idx === 0 ? "w-3/4" : idx % 2 === 0 ? "w-2/3" : "w-4/5"} rounded skeleton-enhanced`}
                    aria-hidden="true"
                  />
                  <div
                    className="w-8 h-8 rounded-lg skeleton-enhanced shrink-0"
                    aria-hidden="true"
                  />
                </div>
                {idx === 0 && (
                  <div className="pt-4 mt-4 border-t border-gray-100 dark:border-slate-800 space-y-2">
                    <div
                      className="h-3.5 w-full rounded skeleton-enhanced"
                      aria-hidden="true"
                    />
                    <div
                      className="h-3.5 w-11/12 rounded skeleton-enhanced"
                      aria-hidden="true"
                    />
                    <div
                      className="h-3.5 w-2/3 rounded skeleton-enhanced"
                      aria-hidden="true"
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : isError || faqs.length === 0 ? (
          <div className="text-center py-8 px-4 sm:px-6 bg-white dark:bg-slate-900 rounded-3xl border border-gray-100 dark:border-slate-800 shadow-sm">
            <div className="w-16 h-16 bg-amber-50 dark:bg-amber-950/50 rounded-full flex items-center justify-center mx-auto mb-5">
              <AlertCircle
                className="w-9 h-9 text-amber-500 dark:text-amber-400"
                aria-hidden="true"
              />
            </div>
            <h3 className="text-xl font-bold text-gray-900 dark:text-white mb-2">
              No FAQs Available Yet
            </h3>
            <p className="text-gray-600 dark:text-slate-400 mb-6 max-w-md mx-auto text-sm sm:text-base">
              FAQs haven&apos;t been published yet. Our admin team is still
              adding questions and answers.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <Link
                to="/contact"
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-6 py-2.5 bg-indigo-600 text-white rounded-xl font-medium hover:bg-indigo-700 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <HelpCircle className="w-4 h-4" aria-hidden="true" />
                Ask a Question
              </Link>
              <Link
                to="/"
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-6 py-2.5 bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-slate-200 rounded-xl font-medium hover:bg-gray-200 dark:hover:bg-slate-700 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                Go Home
              </Link>
            </div>
            <p className="mt-5 text-sm text-gray-500 dark:text-slate-400">
              Admin: Add FAQs in{" "}
              <code className="bg-gray-100 dark:bg-slate-800 px-2 py-1 rounded font-mono text-xs">
                /admin/faqs
              </code>
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {faqs.map((faq, idx) => {
              const faqKey = faq.id || idx;
              const isOpen = openIndex === idx;
              return (
                <div
                  key={faqKey}
                  style={{ "--card-index": idx }}
                  className={`bg-white dark:bg-slate-900 rounded-2xl border transition-all duration-300 motion-reduce:transition-none overflow-hidden card-enter ${
                    isOpen
                      ? "border-brand-start dark:border-indigo-500 shadow-lg shadow-brand-start/5"
                      : "border-gray-100 dark:border-slate-800 shadow-sm hover:border-brand-start/30 dark:hover:border-indigo-500/40"
                  }`}
                >
                  <button
                    type="button"
                    id={`faq-trigger-${faqKey}`}
                    aria-expanded={isOpen}
                    aria-controls={`faq-panel-${faqKey}`}
                    onClick={() => setOpenIndex(isOpen ? -1 : idx)}
                    className="w-full min-h-[44px] flex items-center justify-between gap-4 p-4 sm:p-5 md:p-6 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-inset"
                  >
                    <span
                      className={`font-bold text-sm md:text-base transition-colors motion-reduce:transition-none ${
                        isOpen
                          ? "text-brand-start dark:text-indigo-400"
                          : "text-gray-900 dark:text-white"
                      }`}
                    >
                      {faq.q || faq.question}
                    </span>
                    <div
                      className={`p-1.5 rounded-lg shrink-0 transition-colors motion-reduce:transition-none ${
                        isOpen
                          ? "bg-brand-start dark:bg-indigo-600 text-white"
                          : "bg-gray-100 dark:bg-slate-800 text-gray-500 dark:text-slate-400"
                      }`}
                    >
                      {isOpen ? (
                        <ChevronUp
                          className="w-4 h-4 md:w-5 md:h-5"
                          aria-hidden="true"
                        />
                      ) : (
                        <ChevronDown
                          className="w-4 h-4 md:w-5 md:h-5"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                  </button>
                  <div
                    id={`faq-panel-${faqKey}`}
                    role="region"
                    aria-labelledby={`faq-trigger-${faqKey}`}
                    aria-hidden={!isOpen}
                    className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none ${
                      isOpen
                        ? "grid-rows-[1fr] opacity-100"
                        : "grid-rows-[0fr] opacity-0 pointer-events-none"
                    }`}
                  >
                    <div className="overflow-hidden">
                      <div className="p-4 sm:p-5 md:p-6 pt-3 sm:pt-4 text-gray-600 dark:text-slate-300 text-sm md:text-base leading-relaxed border-t border-gray-100 dark:border-slate-800">
                        {faq.a || faq.answer}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Contact CTA */}
        <div className="mt-8 sm:mt-10 p-5 sm:p-6 md:p-8 rounded-3xl bg-indigo-600 dark:bg-indigo-900/90 border border-indigo-500/30 text-center relative overflow-hidden text-white">
          <div className="absolute top-0 right-0 w-32 h-32 bg-white/10 blur-3xl -mr-10 -mt-10 pointer-events-none" />
          <div className="relative z-10">
            <h3 className="text-xl sm:text-2xl font-black mb-2 text-white">
              Still have questions?
            </h3>
            <p className="text-indigo-100 mb-5 max-w-lg mx-auto text-sm sm:text-base">
              Can&apos;t find the answer you&apos;re looking for? Our support
              team is here to help you 24/7.
            </p>
            <Link
              to="/contact"
              className="min-h-[44px] inline-flex items-center justify-center gap-2 bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 px-6 py-3 rounded-2xl font-black text-sm hover:bg-indigo-50 dark:hover:bg-slate-800 transition-all motion-reduce:transition-none shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              Get in Touch
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
