import { Link } from "react-router-dom";
import {
  BookOpen,
  FileText,
  Target,
  Radio,
  Video,
  HelpCircle,
  ClipboardList,
  Newspaper,
  ArrowUpRight,
} from "lucide-react";

// Keep discovery independent of catalog loading. Links target existing routes;
// inventory numbers belong to those catalogs, not this static navigation.
const featured = [
  {
    title: "Study Notes",
    description: "Explore subject and chapter notes for revision.",
    to: "/study",
    Icon: BookOpen,
    tint: "bg-violet-50 border-violet-200 dark:bg-violet-950/40 dark:border-violet-800/70",
    accent: "text-violet-600 dark:text-violet-300",
  },
  {
    title: "Previous Year Papers",
    description: "Practise previous exam papers and learn their patterns.",
    to: "/pyps",
    Icon: FileText,
    tint: "bg-amber-50 border-amber-200 dark:bg-amber-950/40 dark:border-amber-800/70",
    accent: "text-amber-700 dark:text-amber-300",
  },
];

const destinations = [
  {
    title: "Practice Section",
    to: "/practice",
    Icon: Target,
    tint: "bg-blue-50 border-blue-200 dark:bg-blue-950/40 dark:border-blue-800/70",
    accent: "text-blue-600 dark:text-blue-300",
  },
  {
    title: "Live Tests & Quizzes",
    to: "/live-tests",
    Icon: Radio,
    tint: "bg-indigo-50 border-indigo-200 dark:bg-indigo-950/40 dark:border-indigo-800/70",
    accent: "text-indigo-600 dark:text-indigo-300",
  },
  {
    title: "Video Lessons",
    to: "/videos",
    Icon: Video,
    tint: "bg-rose-50 border-rose-200 dark:bg-rose-950/40 dark:border-rose-800/70",
    accent: "text-rose-600 dark:text-rose-300",
  },
  {
    title: "Quiz Section",
    to: "/quizzes",
    Icon: HelpCircle,
    tint: "bg-pink-50 border-pink-200 dark:bg-pink-950/40 dark:border-pink-800/70",
    accent: "text-pink-600 dark:text-pink-300",
  },
  {
    title: "Mock Test Series",
    to: "/test-series",
    Icon: ClipboardList,
    tint: "bg-purple-50 border-purple-200 dark:bg-purple-950/40 dark:border-purple-800/70",
    accent: "text-purple-600 dark:text-purple-300",
  },
  {
    title: "Current Affairs",
    to: "/current-affairs",
    Icon: Newspaper,
    tint: "bg-sky-50 border-sky-200 dark:bg-sky-950/40 dark:border-sky-800/70",
    accent: "text-sky-600 dark:text-sky-300",
  },
];

function DiscoveryCard({ item, isFeatured = false }) {
  const { title, description, to, Icon, tint, accent } = item;
  return (
    <Link
      to={to}
      className={`group flex min-w-0 flex-col justify-between gap-3 rounded-2xl border p-3 sm:p-4 transition-colors hover:border-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900 ${tint} ${accent} ${isFeatured ? "min-h-[154px] sm:min-h-[142px]" : "min-h-[94px]"}`}
    >
      <div>
        <h3 className="text-sm leading-snug font-bold text-slate-900 dark:text-slate-100 sm:text-base">
          {title}
        </h3>
        {description && (
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            {description}
          </p>
        )}
      </div>
      <div className="flex items-end justify-between gap-2">
        <ArrowUpRight aria-hidden="true" className="h-4 w-4 opacity-70" />
        <Icon
          aria-hidden="true"
          className={isFeatured ? "h-8 w-8 shrink-0" : "h-6 w-6 shrink-0"}
        />
      </div>
    </Link>
  );
}

export default function DashboardDiscovery() {
  return (
    <section
      aria-labelledby="dashboard-discovery-heading"
      className="max-w-7xl mx-auto px-3 sm:px-4 mb-5 sm:mb-6"
    >
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm p-3 sm:p-4 md:p-5">
        <h2
          id="dashboard-discovery-heading"
          className="border-l-4 border-indigo-500 pl-2.5 mb-3 sm:mb-4 text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-slate-100"
        >
          What are you looking for?
        </h2>
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
          {featured.map((item) => (
            <DiscoveryCard key={item.to} item={item} isFeatured />
          ))}
        </div>
        <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:mt-3 sm:grid-cols-3 sm:gap-3 lg:grid-cols-6">
          {destinations.map((item) => (
            <DiscoveryCard key={item.to} item={item} />
          ))}
        </div>
      </div>
    </section>
  );
}
