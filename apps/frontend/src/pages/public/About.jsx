import {
  Target,
  Users,
  Award,
  TrendingUp,
  BookOpen,
  Shield,
} from "lucide-react";
import { logger } from "@trstprep/shared-config";
import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import { getPublicStats } from "../../shared/lib/dataService";

export default function About() {
  const [loadingStats, setLoadingStats] = useState(true);
  const [stats, setStats] = useState([
    { value: "0", label: "Students" },
    { value: "0", label: "Tests" },
    { value: "0", label: "Exams Covered" },
    { value: "N/A", label: "Satisfaction" },
  ]);

  useEffect(() => {
    const controller = new AbortController();
    const fetchStats = async () => {
      try {
        const stats = await getPublicStats();
        if (controller.signal.aborted) return;
        if (stats) {
          setStats([
            { value: stats.activeLearners || 0, label: "Students" },
            { value: stats.mockTests || 0, label: "Tests" },
            { value: stats.examsCovered || 0, label: "Exams Covered" },
            {
              value: stats.satisfaction ? `${stats.satisfaction}%` : "N/A",
              label: "Satisfaction",
            },
          ]);
        }
      } catch (error) {
        if (error.name === "AbortError" || controller.signal.aborted) return;
        logger.error("Failed to fetch stats:", error);
      } finally {
        if (!controller.signal.aborted) {
          setLoadingStats(false);
        }
      }
    };
    fetchStats();
    return () => controller.abort();
  }, []);

  const features = [
    {
      icon: Target,
      title: "Comprehensive Tests",
      desc: "Extensive question bank covering all competitive exams",
    },
    {
      icon: Users,
      title: "Expert Faculty",
      desc: "Learn from experienced educators and subject experts",
    },
    {
      icon: Award,
      title: "Proven Results",
      desc: "Thousands of students cleared competitive exams",
    },
    {
      icon: TrendingUp,
      title: "Performance Tracking",
      desc: "Detailed analytics to monitor your progress",
    },
    {
      icon: BookOpen,
      title: "Study Materials",
      desc: "Quality notes and resources for all subjects",
    },
    {
      icon: Shield,
      title: "Secure Platform",
      desc: "Safe and reliable testing environment",
    },
  ];

  const learnerTotal = Number(stats[0]?.value);

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-slate-950">
      <Helmet>
        <title>About Us | Trstprep</title>
        <meta
          name="description"
          content="Learn about Trstprep - your trusted companion for competitive exam preparation with mock tests and study materials."
        />
        <meta property="og:title" content="About Us | Trstprep" />
        <meta
          property="og:description"
          content="Learn about Trstprep - your trusted companion for competitive exam preparation."
        />
        <meta property="og:type" content="website" />
        <meta property="og:image" content="/og-image.png" />
      </Helmet>
      {/* Hero */}
      <div className="bg-gradient-to-r from-indigo-600 to-indigo-800 dark:from-indigo-900 dark:to-slate-900 text-white py-8 sm:py-10">
        <div className="max-w-6xl mx-auto px-4 text-center">
          <h1 className="text-2xl sm:text-3xl lg:text-4xl font-bold mb-3 text-white">
            About Trstprep
          </h1>
          <p className="text-base sm:text-lg lg:text-xl text-indigo-100 max-w-2xl mx-auto">
            Your trusted companion for competitive exam preparation
          </p>
        </div>
      </div>

      {/* Stats */}
      <div className="py-6 sm:py-8 bg-white dark:bg-slate-900 border-b border-gray-100 dark:border-slate-800 shadow-sm">
        <div className="max-w-6xl mx-auto px-4">
          {loadingStats ? (
            <div
              role="status"
              aria-busy="true"
              aria-label="Loading platform statistics"
              className="grid grid-cols-2 md:grid-cols-4 gap-5 sm:gap-6"
            >
              <span className="sr-only">Loading platform statistics...</span>
              {[1, 2, 3, 4].map((item) => (
                <div
                  key={`about-stat-skel-${item}`}
                  className="text-center p-2 space-y-2"
                >
                  <div
                    className="h-8 w-20 mx-auto rounded skeleton-enhanced"
                    aria-hidden="true"
                  />
                  <div
                    className="h-4 w-24 mx-auto rounded skeleton-enhanced"
                    aria-hidden="true"
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-5 sm:gap-6">
              {stats.map((stat, idx) => (
                <div
                  key={stat.label}
                  style={{ "--card-index": idx }}
                  className="text-center p-2 card-enter"
                >
                  <div className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                    {typeof stat.value === "number"
                      ? stat.value.toLocaleString()
                      : stat.value}
                  </div>
                  <div className="text-sm sm:text-base text-gray-600 dark:text-slate-400 mt-1">
                    {stat.label}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Mission */}
      <div className="py-6 sm:py-8">
        <div className="max-w-4xl mx-auto px-4">
          <h2 className="text-xl sm:text-2xl lg:text-3xl font-bold text-gray-900 dark:text-white text-center mb-4 sm:mb-6">
            Our Mission
          </h2>
          <p className="text-base sm:text-lg text-gray-600 dark:text-slate-300 text-center leading-relaxed">
            We are dedicated to making quality education accessible to every
            student preparing for competitive exams. Our platform combines
            innovative technology with expert pedagogy to deliver the best
            learning experience. Whether you&apos;re preparing for SSC, Banking,
            Railway, or any other competitive exam, Trstprep is here to guide
            you to success.
          </p>
        </div>
      </div>

      {/* Features */}
      <div className="py-6 sm:py-8 bg-white dark:bg-slate-900 border-y border-gray-100 dark:border-slate-800">
        <div className="max-w-6xl mx-auto px-4">
          <h2 className="text-xl sm:text-2xl lg:text-3xl font-bold text-gray-900 dark:text-white text-center mb-6 sm:mb-8">
            Why Choose Trstprep?
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
            {features.map((feature, idx) => (
              <div
                key={feature.title}
                style={{ "--card-index": idx }}
                className="p-5 sm:p-6 bg-gray-50 dark:bg-slate-800/70 border border-gray-100 dark:border-slate-700/80 rounded-xl hover:shadow-lg transition-all motion-reduce:transition-none card-enter card-hover-lift"
              >
                <feature.icon
                  className="w-10 h-10 text-indigo-600 dark:text-indigo-400 mb-3"
                  aria-hidden="true"
                />
                <h3 className="text-lg sm:text-xl font-semibold text-gray-900 dark:text-white mb-2">
                  {feature.title}
                </h3>
                <p className="text-sm sm:text-base text-gray-600 dark:text-slate-400">
                  {feature.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* CTA */}
      <div className="py-8 bg-indigo-600 dark:bg-indigo-900/90">
        <div className="max-w-4xl mx-auto px-4 text-center">
          <h2 className="text-xl sm:text-2xl lg:text-3xl font-bold text-white mb-3">
            Start Your Journey Today
          </h2>
          <p className="text-indigo-100 mb-6 text-base sm:text-lg">
            {learnerTotal > 0 ? (
              <>
                Join{" "}
                <span className="font-mono tabular-nums font-bold text-white">
                  {learnerTotal.toLocaleString()}+
                </span>{" "}
                successful students
              </>
            ) : (
              "Join successful students preparing for their dream careers"
            )}
          </p>
          <Link
            to="/signup"
            className="min-h-[44px] inline-flex items-center justify-center px-6 sm:px-8 py-3 bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-300 font-semibold rounded-xl hover:bg-indigo-50 dark:hover:bg-slate-800 transition-colors motion-reduce:transition-none shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            Get Started Free
          </Link>
        </div>
      </div>
    </div>
  );
}
