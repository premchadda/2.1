import { useState, useEffect, useMemo, useCallback } from "react";
import { logger } from "@trstprep/shared-config";
import { Link, useSearchParams } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import {
  HelpCircle,
  Info,
  Mail,
  Phone,
  MapPin,
  Send,
  Loader2,
  ChevronDown,
  ChevronUp,
  Search,
  X,
  AlertCircle,
  Target,
  Users,
  Award,
  TrendingUp,
  BookOpen,
  Shield,
  MessageSquare,
} from "lucide-react";
import api from "../../shared/lib/api";
import { getErrorMessage } from "../../shared/lib/apiClient.js";
import { getPublicStats } from "../../shared/lib/dataService";

const VALID_TABS = new Set(["faq", "about", "contact"]);
const FAQ_CACHE_TTL_MS = 10 * 60 * 1000;
let faqCache = null;

const FEATURES = [
  {
    icon: Target,
    title: "Comprehensive Tests",
    desc: "Extensive question bank covering competitive exams.",
  },
  {
    icon: Users,
    title: "Expert Faculty",
    desc: "Learn from experienced educators and subject experts.",
  },
  {
    icon: Award,
    title: "Proven Results",
    desc: "Built around real exam patterns and detailed solutions.",
  },
  {
    icon: TrendingUp,
    title: "Performance Tracking",
    desc: "Detailed analytics to monitor accuracy, speed, and progress.",
  },
  {
    icon: BookOpen,
    title: "Study Materials",
    desc: "Structured notes, videos, and resources across subjects.",
  },
  {
    icon: Shield,
    title: "Secure Platform",
    desc: "Reliable, fair, and privacy-respecting testing environment.",
  },
];

export default function HelpCenter({ defaultTab = "faq" }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlTab = searchParams.get("tab");
  const initialTab = VALID_TABS.has(urlTab) ? urlTab : defaultTab;

  const [activeTab, setActiveTab] = useState(initialTab);

  // FAQ state
  const [faqs, setFaqs] = useState([]);
  const [faqLoading, setFaqLoading] = useState(false);
  const [faqError, setFaqError] = useState(false);
  const [faqSearch, setFaqSearch] = useState("");
  const [openFaqIndex, setOpenFaqIndex] = useState(0);
  const [faqRetryCount, setFaqRetryCount] = useState(0);

  // About state
  const [loadingStats, setLoadingStats] = useState(false);
  const [stats, setStats] = useState([
    { value: "0", label: "Students" },
    { value: "0", label: "Tests" },
    { value: "0", label: "Exams Covered" },
    { value: "N/A", label: "Satisfaction" },
  ]);
  const [statsLoaded, setStatsLoaded] = useState(false);

  // Contact state
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    subject: "",
    message: "",
  });
  const [submitted, setSubmitted] = useState(false);
  const [sending, setSending] = useState(false);
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [contactError, setContactError] = useState("");
  const [contactInfo, setContactInfo] = useState({
    email: "",
    phone: "",
    address: "",
  });
  const [contactInfoLoaded, setContactInfoLoaded] = useState(false);

  // Keep active tab synced when navigating directly between /faq, /about, /contact
  useEffect(() => {
    const paramTab = searchParams.get("tab");
    if (VALID_TABS.has(paramTab)) {
      setActiveTab(paramTab);
    } else {
      setActiveTab(defaultTab);
    }
  }, [defaultTab, searchParams]);

  const handleTabChange = useCallback(
    (tabId) => {
      setActiveTab(tabId);
      const next = new URLSearchParams(searchParams);
      if (tabId === defaultTab) {
        next.delete("tab");
      } else {
        next.set("tab", tabId);
      }
      setSearchParams(next, { replace: true });
    },
    [defaultTab, searchParams, setSearchParams],
  );

  // Fetch FAQs lazily when FAQ tab opens
  useEffect(() => {
    if (activeTab !== "faq") return;
    if (
      faqRetryCount === 0 &&
      faqCache &&
      Date.now() - faqCache.ts < FAQ_CACHE_TTL_MS
    ) {
      setFaqs(faqCache.items);
      setFaqError(false);
      setFaqLoading(false);
      return;
    }

    const controller = new AbortController();
    const fetchFaqs = async () => {
      setFaqLoading(true);
      setFaqError(false);
      try {
        const response = await api.get("/api/faqs", {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const raw = response.data?.data || response.data || [];
        const items = (Array.isArray(raw) ? raw : []).map((item) => ({
          id: item.id || item._id,
          q: item.question || item.q || item.title,
          a: item.answer || item.a || item.content,
        }));
        faqCache = { items, ts: Date.now() };
        setFaqs(items);
      } catch (err) {
        if (err.name === "AbortError" || controller.signal.aborted) return;
        logger.error("FAQ API error:", err.message || err);
        setFaqError(true);
      } finally {
        if (!controller.signal.aborted) setFaqLoading(false);
      }
    };
    fetchFaqs();
    return () => controller.abort();
  }, [activeTab, faqRetryCount]);

  // Fetch About stats lazily when About tab opens
  useEffect(() => {
    if (activeTab !== "about" || statsLoaded) return;
    const controller = new AbortController();
    const fetchStats = async () => {
      setLoadingStats(true);
      try {
        const data = await getPublicStats();
        if (controller.signal.aborted) return;
        if (data) {
          setStats([
            { value: data.activeLearners || 0, label: "Students" },
            { value: data.permanentTests ?? "—", label: "Tests" },
            { value: data.examsCovered || 0, label: "Exams Covered" },
            {
              value: data.satisfaction ? `${data.satisfaction}%` : "N/A",
              label: "Satisfaction",
            },
          ]);
        }
        setStatsLoaded(true);
      } catch (err) {
        if (err.name === "AbortError" || controller.signal.aborted) return;
        logger.error("Failed to fetch stats:", err);
      } finally {
        if (!controller.signal.aborted) setLoadingStats(false);
      }
    };
    fetchStats();
    return () => controller.abort();
  }, [activeTab, statsLoaded]);

  // Fetch Contact info lazily when Contact tab opens
  useEffect(() => {
    if (activeTab !== "contact" || contactInfoLoaded) return;
    const controller = new AbortController();
    const fetchContactInfo = async () => {
      setLoadingInfo(true);
      try {
        const response = await api.get("/api/site-settings", {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (response.data?.success && response.data?.data) {
          const settings = response.data.data;
          setContactInfo({
            email: settings.contactEmail || settings.supportEmail || "",
            phone: settings.contactPhone || settings.phone || "",
            address: settings.address || "",
          });
        }
        setContactInfoLoaded(true);
      } catch (err) {
        if (err.name === "AbortError" || controller.signal.aborted) return;
        logger.error("Failed to fetch contact info:", err);
      } finally {
        if (!controller.signal.aborted) setLoadingInfo(false);
      }
    };
    fetchContactInfo();
    return () => controller.abort();
  }, [activeTab, contactInfoLoaded]);

  const filteredFaqs = useMemo(() => {
    const q = faqSearch.trim().toLowerCase();
    if (!q) return faqs;
    return faqs.filter(
      (item) =>
        (item.q || "").toLowerCase().includes(q) ||
        (item.a || "").toLowerCase().includes(q),
    );
  }, [faqs, faqSearch]);

  const channels = [
    { label: "Email", Icon: Mail, value: contactInfo.email },
    { label: "Phone", Icon: Phone, value: contactInfo.phone },
    { label: "Address", Icon: MapPin, value: contactInfo.address },
  ].filter(({ value }) => typeof value === "string" && value.trim());

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSending(true);
    setContactError("");

    try {
      const response = await api.post("/api/contact", formData);
      if (response.data?.success) {
        setSubmitted(true);
      } else {
        setContactError(
          response.data?.message || "Failed to send message. Please try again.",
        );
      }
    } catch (err) {
      setContactError(
        getErrorMessage(err) || "Failed to send message. Please try again.",
      );
    } finally {
      setSending(false);
    }
  };

  const tabs = [
    { id: "faq", label: "FAQ & Help", Icon: HelpCircle },
    { id: "about", label: "About Trstprep", Icon: Info },
    { id: "contact", label: "Contact Support", Icon: Mail },
  ];

  const metaByTab = {
    faq: {
      title: "FAQ & Help | Support Center | Trstprep",
      desc: "Find answers to common questions about Trstprep features, accounts, and subscriptions.",
    },
    about: {
      title: "About Trstprep | Help & Support | Trstprep",
      desc: "Learn about Trstprep's mission, platform stats, and competitive exam preparation tools.",
    },
    contact: {
      title: "Contact Support | Help Center | Trstprep",
      desc: "Get in touch with the Trstprep support team for help, billing, or feedback.",
    },
  };

  const currentMeta = metaByTab[activeTab] || metaByTab.faq;
  const learnerTotal = Number(stats[0]?.value);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
      <Helmet>
        <title>{currentMeta.title}</title>
        <meta name="description" content={currentMeta.desc} />
        <meta property="og:title" content={currentMeta.title} />
        <meta property="og:description" content={currentMeta.desc} />
        <meta property="og:type" content="website" />
        <meta property="og:image" content="/og-image.png" />
      </Helmet>

      {/* Compact Header & Unified Tabs */}
      <section className="bg-white dark:bg-slate-900 border-b border-gray-200/80 dark:border-slate-800">
        <div className="max-w-6xl mx-auto px-4 py-4 sm:py-5">
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-100 dark:border-indigo-800/60 text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300 mb-2">
                <Shield className="w-3 h-3" aria-hidden="true" />
                Trstprep Support Center
              </div>
              <h1 className="text-xl sm:text-2xl lg:text-3xl font-extrabold tracking-tight text-gray-900 dark:text-white">
                Help, About &amp; Support
              </h1>
              <p className="text-xs sm:text-sm text-gray-600 dark:text-slate-400 mt-1 max-w-xl">
                Quick answers, platform overview, and direct support — all in
                one place.
              </p>
            </div>

            <div
              role="tablist"
              aria-label="Help center sections"
              className="inline-flex items-center gap-1 p-1 rounded-lg bg-gray-100 dark:bg-slate-800/80 overflow-x-auto scrollbar-hide shrink-0 self-start md:self-auto"
            >
              {tabs.map(({ id, label, Icon }) => {
                const isActive = activeTab === id;
                return (
                  <button
                    key={id}
                    id={`help-tab-${id}`}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-controls={`help-panel-${id}`}
                    onClick={() => handleTabChange(id)}
                    className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-all motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      isActive
                        ? "bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm"
                        : "text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      <div className="max-w-6xl mx-auto px-4 py-5 sm:py-6">
        {/* TAB 1: FAQ & HELP */}
        {activeTab === "faq" && (
          <section
            id="help-panel-faq"
            role="tabpanel"
            aria-labelledby="help-tab-faq"
            className="max-w-4xl mx-auto space-y-4"
          >
            {/* Search Box */}
            <div className="relative">
              <Search
                className="w-4 h-4 text-gray-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={faqSearch}
                onChange={(e) => setFaqSearch(e.target.value)}
                aria-label="Search frequently asked questions"
                placeholder="Search questions about exams, plans, accounts..."
                className="w-full min-h-[40px] pl-9 pr-9 py-2 rounded-lg bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 text-sm text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              {faqSearch && (
                <button
                  type="button"
                  onClick={() => setFaqSearch("")}
                  aria-label="Clear FAQ search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-gray-400 dark:text-slate-500 hover:text-gray-700 dark:hover:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>

            {faqLoading ? (
              <div
                className="space-y-3"
                role="status"
                aria-busy="true"
                aria-label="Loading FAQs"
              >
                <span className="sr-only">Loading answers...</span>
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={`faq-skel-${idx}`}
                    className="bg-white dark:bg-slate-900 rounded-xl border border-gray-200/80 dark:border-slate-800 p-4 space-y-2"
                  >
                    <div
                      className="h-4 w-3/4 rounded skeleton-enhanced"
                      aria-hidden="true"
                    />
                    {idx === 0 && (
                      <div
                        className="h-3.5 w-11/12 rounded skeleton-enhanced"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                ))}
              </div>
            ) : faqError ? (
              <div className="text-center py-8 px-4 bg-white dark:bg-slate-900 rounded-xl border border-red-200/70 dark:border-red-900/50">
                <AlertCircle
                  className="w-9 h-9 text-red-500 dark:text-red-400 mx-auto mb-2"
                  aria-hidden="true"
                />
                <h2 className="text-base font-bold text-gray-900 dark:text-white mb-1">
                  Couldn&apos;t Load FAQs
                </h2>
                <p className="text-xs sm:text-sm text-gray-600 dark:text-slate-400 mb-4">
                  Something went wrong while fetching questions. Please try
                  again.
                </p>
                <button
                  type="button"
                  onClick={() => setFaqRetryCount((c) => c + 1)}
                  className="min-h-[38px] px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  Retry
                </button>
              </div>
            ) : filteredFaqs.length === 0 ? (
              <div className="text-center py-8 px-4 bg-white dark:bg-slate-900 rounded-xl border border-dashed border-gray-300 dark:border-slate-700">
                <HelpCircle
                  className="w-9 h-9 text-amber-500 dark:text-amber-400 mx-auto mb-2"
                  aria-hidden="true"
                />
                <h2 className="text-base font-bold text-gray-900 dark:text-white mb-1">
                  {faqSearch
                    ? "No Matching Questions"
                    : "No FAQs Available Yet"}
                </h2>
                <p className="text-xs sm:text-sm text-gray-600 dark:text-slate-400 mb-4 max-w-md mx-auto">
                  {faqSearch
                    ? "Try a different keyword or ask our support team directly."
                    : "FAQs haven't been published yet. Reach out directly if you need help."}
                </p>
                <button
                  type="button"
                  onClick={() => handleTabChange("contact")}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                  Contact Support
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredFaqs.map((faq, idx) => {
                  const faqKey = faq.id || idx;
                  const isOpen = openFaqIndex === idx;
                  return (
                    <div
                      key={faqKey}
                      className={`bg-white dark:bg-slate-900 rounded-xl border transition-colors motion-reduce:transition-none overflow-hidden ${
                        isOpen
                          ? "border-indigo-400 dark:border-indigo-500 shadow-sm"
                          : "border-gray-200/80 dark:border-slate-800 hover:border-indigo-200 dark:hover:border-indigo-700/60"
                      }`}
                    >
                      <button
                        type="button"
                        id={`faq-trigger-${faqKey}`}
                        aria-expanded={isOpen}
                        aria-controls={`faq-panel-${faqKey}`}
                        onClick={() => setOpenFaqIndex(isOpen ? -1 : idx)}
                        className="w-full min-h-[44px] flex items-center justify-between gap-3 px-4 py-3.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-inset"
                      >
                        <span
                          className={`font-semibold text-sm ${
                            isOpen
                              ? "text-indigo-700 dark:text-indigo-300"
                              : "text-gray-900 dark:text-white"
                          }`}
                        >
                          {faq.q}
                        </span>
                        <span
                          className={`p-1 rounded-md shrink-0 ${
                            isOpen
                              ? "bg-indigo-600 text-white"
                              : "bg-gray-100 dark:bg-slate-800 text-gray-500 dark:text-slate-400"
                          }`}
                        >
                          {isOpen ? (
                            <ChevronUp className="w-4 h-4" aria-hidden="true" />
                          ) : (
                            <ChevronDown
                              className="w-4 h-4"
                              aria-hidden="true"
                            />
                          )}
                        </span>
                      </button>
                      <div
                        id={`faq-panel-${faqKey}`}
                        role="region"
                        aria-labelledby={`faq-trigger-${faqKey}`}
                        aria-hidden={!isOpen}
                        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
                          isOpen
                            ? "grid-rows-[1fr] opacity-100"
                            : "grid-rows-[0fr] opacity-0 pointer-events-none"
                        }`}
                      >
                        <div className="overflow-hidden">
                          <div className="px-4 pb-4 pt-3 text-xs sm:text-sm text-gray-600 dark:text-slate-300 leading-relaxed border-t border-gray-100 dark:border-slate-800">
                            {faq.a}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Inline Support CTA */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-gradient-to-r from-indigo-600 to-indigo-700 dark:from-indigo-900 dark:to-slate-900 border border-indigo-500/30 p-4 text-white">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-white">
                  Still have questions?
                </h2>
                <p className="text-xs text-indigo-100">
                  Our team is ready to help with technical, account, or billing
                  questions.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleTabChange("contact")}
                className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 text-xs font-bold hover:bg-indigo-50 dark:hover:bg-slate-800 transition-colors shrink-0 self-start sm:self-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                Get in Touch
              </button>
            </div>
          </section>
        )}

        {/* TAB 2: ABOUT TRSTPREP */}
        {activeTab === "about" && (
          <section
            id="help-panel-about"
            role="tabpanel"
            aria-labelledby="help-tab-about"
            className="space-y-5"
          >
            {/* Stats Row */}
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-gray-200/80 dark:border-slate-800 p-4 sm:p-5 shadow-sm">
              {loadingStats ? (
                <div
                  role="status"
                  aria-busy="true"
                  aria-label="Loading platform statistics"
                  className="grid grid-cols-2 md:grid-cols-4 gap-4"
                >
                  <span className="sr-only">
                    Loading platform statistics...
                  </span>
                  {[1, 2, 3, 4].map((item) => (
                    <div
                      key={`stat-skel-${item}`}
                      className="text-center space-y-2"
                    >
                      <div
                        className="h-7 w-16 mx-auto rounded skeleton-enhanced"
                        aria-hidden="true"
                      />
                      <div
                        className="h-3.5 w-20 mx-auto rounded skeleton-enhanced"
                        aria-hidden="true"
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 divide-y md:divide-y-0 md:divide-x divide-gray-100 dark:divide-slate-800">
                  {stats.map((stat) => (
                    <div key={stat.label} className="text-center pt-2 md:pt-0">
                      <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                        {typeof stat.value === "number"
                          ? stat.value.toLocaleString()
                          : stat.value}
                      </div>
                      <div className="text-xs text-gray-600 dark:text-slate-400 mt-0.5">
                        {stat.label}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Mission */}
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-gray-200/80 dark:border-slate-800 p-5 shadow-sm">
              <h2 className="text-base sm:text-lg font-bold text-gray-900 dark:text-white mb-2">
                Our Mission
              </h2>
              <p className="text-sm text-gray-600 dark:text-slate-300 leading-relaxed max-w-4xl">
                We are dedicated to making quality exam preparation accessible
                to every student. Trstprep combines modern technology with
                exam-aligned pedagogy so aspirants preparing for SSC, Railway,
                Banking, and other competitive exams can practice smarter,
                analyze weaknesses accurately, and build real test confidence.
              </p>
            </div>

            {/* Features Grid */}
            <div>
              <h2 className="text-base sm:text-lg font-bold text-gray-900 dark:text-white mb-3">
                Why Choose Trstprep?
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {FEATURES.map(({ icon: Icon, title, desc }) => (
                  <div
                    key={title}
                    className="p-4 bg-white dark:bg-slate-900 border border-gray-200/80 dark:border-slate-800 rounded-xl hover:border-indigo-200 dark:hover:border-indigo-700/60 hover:shadow-sm transition-all motion-reduce:transition-none"
                  >
                    <div className="w-9 h-9 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 flex items-center justify-center mb-3">
                      <Icon
                        className="w-5 h-5 text-indigo-600 dark:text-indigo-400"
                        aria-hidden="true"
                      />
                    </div>
                    <h3 className="text-sm sm:text-base font-bold text-gray-900 dark:text-white mb-1">
                      {title}
                    </h3>
                    <p className="text-xs sm:text-sm text-gray-600 dark:text-slate-400 leading-relaxed">
                      {desc}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* About CTA */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 dark:from-indigo-900 dark:to-slate-900 border border-indigo-500/30 p-5 text-white">
              <div>
                <h2 className="text-base sm:text-lg font-bold text-white">
                  Start Your Journey Today
                </h2>
                <p className="text-xs sm:text-sm text-indigo-100 mt-0.5">
                  {learnerTotal > 0 ? (
                    <>
                      Join{" "}
                      <span className="font-mono tabular-nums font-bold text-white">
                        {learnerTotal.toLocaleString()}+
                      </span>{" "}
                      learners preparing for their dream careers.
                    </>
                  ) : (
                    "Join learners preparing for their dream careers on Trstprep."
                  )}
                </p>
              </div>
              <div className="flex flex-wrap gap-2 shrink-0">
                <Link
                  to="/signup"
                  className="min-h-[40px] inline-flex items-center justify-center px-5 py-2 rounded-lg bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 text-xs font-bold hover:bg-indigo-50 dark:hover:bg-slate-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  Get Started Free
                </Link>
                <button
                  type="button"
                  onClick={() => handleTabChange("contact")}
                  className="min-h-[40px] inline-flex items-center justify-center px-4 py-2 rounded-lg bg-white/15 hover:bg-white/25 border border-white/20 text-white text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  Contact Support
                </button>
              </div>
            </div>
          </section>
        )}

        {/* TAB 3: CONTACT SUPPORT */}
        {activeTab === "contact" && (
          <section
            id="help-panel-contact"
            role="tabpanel"
            aria-labelledby="help-tab-contact"
          >
            {submitted ? (
              <div className="bg-white dark:bg-slate-900 border border-gray-200/80 dark:border-slate-800 rounded-xl shadow-sm p-6 sm:p-8 max-w-md mx-auto text-center">
                <div className="w-14 h-14 bg-green-100 dark:bg-green-950/60 rounded-full flex items-center justify-center mx-auto mb-3">
                  <Send
                    className="w-7 h-7 text-green-600 dark:text-green-400"
                    aria-hidden="true"
                  />
                </div>
                <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-1.5">
                  Message Sent!
                </h2>
                <p className="text-sm text-gray-600 dark:text-slate-400 mb-5">
                  Thank you for contacting us. Your message was received.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setFormData({
                      name: "",
                      email: "",
                      subject: "",
                      message: "",
                    });
                    setSubmitted(false);
                  }}
                  className="min-h-[38px] px-4 py-2 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  Send another message
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Contact Channels */}
                <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-gray-200/80 dark:border-slate-800 rounded-xl shadow-sm p-5 flex flex-col">
                  <h2 className="text-lg font-bold text-gray-900 dark:text-white mb-3">
                    Get in Touch
                  </h2>
                  {loadingInfo ? (
                    <div
                      role="status"
                      aria-busy="true"
                      aria-label="Loading contact details"
                      className="space-y-4"
                    >
                      <span className="sr-only">
                        Loading contact details...
                      </span>
                      {[1, 2, 3].map((row) => (
                        <div
                          key={`contact-skel-${row}`}
                          className="flex items-start gap-3"
                        >
                          <div
                            className="w-10 h-10 rounded-lg skeleton-enhanced shrink-0"
                            aria-hidden="true"
                          />
                          <div className="flex-1 space-y-2 pt-0.5">
                            <div
                              className="h-3.5 w-16 rounded skeleton-enhanced"
                              aria-hidden="true"
                            />
                            <div
                              className="h-3.5 w-40 rounded skeleton-enhanced"
                              aria-hidden="true"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : channels.length > 0 ? (
                    <div className="space-y-4">
                      {channels.map(({ label, Icon, value }) => (
                        <div key={label} className="flex items-start gap-3">
                          <div className="w-10 h-10 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-100 dark:border-indigo-800/60 rounded-lg flex items-center justify-center shrink-0">
                            <Icon
                              className="w-4 h-4 text-indigo-600 dark:text-indigo-400"
                              aria-hidden="true"
                            />
                          </div>
                          <div className="min-w-0">
                            <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
                              {label}
                            </h3>
                            <p className="text-xs sm:text-sm text-gray-600 dark:text-slate-400 break-words">
                              {value}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs sm:text-sm text-gray-600 dark:text-slate-400 leading-relaxed">
                      Use the contact form to send your question or report an
                      issue.
                    </p>
                  )}

                  <div className="mt-auto pt-5 border-t border-gray-100 dark:border-slate-800 flex items-center justify-between gap-2">
                    <span className="text-xs text-gray-500 dark:text-slate-400">
                      Looking for quick answers?
                    </span>
                    <button
                      type="button"
                      onClick={() => handleTabChange("faq")}
                      className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
                    >
                      Browse FAQs →
                    </button>
                  </div>
                </div>

                {/* Contact Form */}
                <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-gray-200/80 dark:border-slate-800 rounded-xl shadow-sm p-5">
                  <h2 className="text-lg font-bold text-gray-900 dark:text-white mb-4">
                    Send a Message
                  </h2>
                  <form onSubmit={handleSubmit} className="space-y-3.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label
                          htmlFor="help-contact-name"
                          className="block text-xs font-semibold text-gray-700 dark:text-slate-300 mb-1"
                        >
                          Name
                        </label>
                        <input
                          id="help-contact-name"
                          type="text"
                          required
                          value={formData.name}
                          onChange={(e) =>
                            setFormData({ ...formData, name: e.target.value })
                          }
                          className="w-full min-h-[40px] px-3.5 py-2 bg-gray-50 dark:bg-slate-800 border border-gray-300 dark:border-slate-700 text-sm text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                          placeholder="Your name"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="help-contact-email"
                          className="block text-xs font-semibold text-gray-700 dark:text-slate-300 mb-1"
                        >
                          Email
                        </label>
                        <input
                          id="help-contact-email"
                          type="email"
                          required
                          value={formData.email}
                          onChange={(e) =>
                            setFormData({ ...formData, email: e.target.value })
                          }
                          className="w-full min-h-[40px] px-3.5 py-2 bg-gray-50 dark:bg-slate-800 border border-gray-300 dark:border-slate-700 text-sm text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                          placeholder="your@email.com"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="help-contact-subject"
                        className="block text-xs font-semibold text-gray-700 dark:text-slate-300 mb-1"
                      >
                        Subject
                      </label>
                      <select
                        id="help-contact-subject"
                        required
                        value={formData.subject}
                        onChange={(e) =>
                          setFormData({ ...formData, subject: e.target.value })
                        }
                        className="w-full min-h-[40px] px-3.5 py-2 bg-gray-50 dark:bg-slate-800 border border-gray-300 dark:border-slate-700 text-sm text-gray-900 dark:text-white rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                      >
                        <option value="">Select a topic</option>
                        <option value="general">General Inquiry</option>
                        <option value="support">Technical Support</option>
                        <option value="billing">Billing Question</option>
                        <option value="partnership">Partnership</option>
                        <option value="other">Other</option>
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="help-contact-message"
                        className="block text-xs font-semibold text-gray-700 dark:text-slate-300 mb-1"
                      >
                        Message
                      </label>
                      <textarea
                        id="help-contact-message"
                        required
                        rows={4}
                        value={formData.message}
                        onChange={(e) =>
                          setFormData({ ...formData, message: e.target.value })
                        }
                        className="w-full px-3.5 py-2 bg-gray-50 dark:bg-slate-800 border border-gray-300 dark:border-slate-700 text-sm text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                        placeholder="How can we help you?"
                      />
                    </div>

                    {contactError && (
                      <div
                        className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/60 rounded-lg text-red-600 dark:text-red-400 text-xs sm:text-sm"
                        role="alert"
                      >
                        {contactError}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={sending}
                      className="w-full min-h-[42px] flex items-center justify-center gap-2 px-5 py-2.5 bg-indigo-600 text-white text-sm font-semibold rounded-lg hover:bg-indigo-700 transition-colors motion-reduce:transition-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
                    >
                      {sending ? (
                        <Loader2
                          className="w-4 h-4 animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <Send className="w-4 h-4" aria-hidden="true" />
                      )}
                      {sending ? "Sending..." : "Send Message"}
                    </button>
                  </form>
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
