import {
  LayoutDashboard,
  FileText,
  BookOpen,
  Users,
  Settings,
  FolderTree,
  Tag,
  Navigation,
  Layers,
  Layers2,
  Trash2,
  Globe,
  Ticket,
  Bell,
  Star,
  BarChart3,
  Calendar,
  Trophy,
  HelpCircle,
  Database,
  Activity,
  Gift,
  Brain,
  FileQuestion,
  UserCheck,
  CreditCard,
  AlertTriangle,
  List,
  Hash,
  CheckSquare,
  Newspaper,
  Info,
  Archive,
  Mail,
  Shield,
  FileSearch,
  TrendingUp,
  Monitor,
  Radio,
  Terminal,
} from "lucide-react";

const views = Object.fromEntries(
  [
    [
      "dashboard",
      "Dashboard",
      "",
      LayoutDashboard,
      "Overview metrics and quick actions",
    ],
    [
      "analytics",
      "Analytics Dashboard",
      "analytics",
      BarChart3,
      "Unified metrics, activity tracking, and growth reports",
    ],
    [
      "leaderboards",
      "Leaderboards & Results",
      "leaderboards",
      Trophy,
      "Test rankings and performance data",
    ],
    [
      "deep-analytics",
      "Deep Analytics",
      "deep-analytics",
      TrendingUp,
      "User funnel, cohort analysis, and engagement metrics",
    ],
    [
      "exam-categories",
      "Exam Categories",
      "exam-categories",
      Layers,
      "SSC, Railway, Banking umbrellas",
    ],
    [
      "exam-info",
      "Exam Manager",
      "exam-info",
      Info,
      "Dedicated exam management with editor, details, and syllabus configuration",
    ],
    [
      "exam-seasons",
      "Exam Seasons",
      "exam-seasons",
      Calendar,
      "Year-wise exam cycles, rollover drafts, and series templates",
    ],
    [
      "stages",
      "Stages",
      "stages",
      Layers2,
      "Exam stages, ordering, and exam links",
    ],
    [
      "stage-configuration",
      "Stage Configuration",
      "stage-configuration",
      Settings,
      "Single stage workspace: series, categories, sections, syllabus, and versions",
    ],
    [
      "categories",
      "Test Categories",
      "categories",
      Tag,
      "Test categorization system",
    ],
    ["sections", "Sections", "sections", List, "Test sections with timing"],
    ["tag-configs", "Tag Configs", "tag-configs", Hash, "Searchable tags"],
    [
      "test-series",
      "Test Series",
      "test-series",
      FolderTree,
      "Group tests into packages",
    ],
    ["tests", "Tests", "tests", CheckSquare, "Manage assessments"],
    [
      "ai-test-builder",
      "AI Test Builder",
      "ai-test-builder",
      Brain,
      "Assemble a reviewable draft and prepare a live test",
    ],
    [
      "question-intelligence",
      "Question Intelligence",
      "question-intelligence",
      TrendingUp,
      "Review question families, verified repeats, and practice suggestions",
    ],
    [
      "adaptive-exams",
      "Adaptive Exams Studio",
      "adaptive-exams",
      Brain,
      "Manage versioned exam patterns, multi-shift normalization previews, PYQ links, and KB gaps",
    ],
    [
      "questions",
      "Questions",
      "questions",
      FileQuestion,
      "Question bank management",
    ],
    [
      "quizzes",
      "Quizzes",
      "quizzes",
      Brain,
      "Manage subject-wise quizzes and topic tests",
    ],
    [
      "practice-questions",
      "Practice Questions",
      "practice-questions",
      Brain,
      "Manage practice question sets",
    ],
    [
      "results",
      "Test Results",
      "results",
      CheckSquare,
      "Student test attempts, score breakdown, and CSV export",
    ],
    [
      "study-materials-manager",
      "Study Materials",
      "study-materials",
      BookOpen,
      "Manage Subjects, Chapters, Topics & Curriculum",
    ],
    [
      "subject-hierarchy",
      "Subject Hierarchy",
      "subject-hierarchy",
      FolderTree,
      "Subject tree explorer (content:view)",
    ],
    [
      "current-affairs",
      "Current Affairs",
      "current-affairs",
      Newspaper,
      "Manage current affairs content",
    ],
    [
      "blogs",
      "Blog & Articles",
      "blogs",
      FileText,
      "Author and publish exam preparation articles",
    ],
    [
      "content-management",
      "Content Manager",
      "content-management",
      Archive,
      "Manage Media, PDFs & Notes",
    ],
    [
      "email-templates",
      "Email Templates",
      "email-templates",
      Mail,
      "Manage transactional and marketing email templates",
    ],
    [
      "notifications",
      "Notifications",
      "notifications",
      Bell,
      "Bulk notifications",
    ],
    ["banners", "Banners", "banners", AlertTriangle, "Site banners and alerts"],
    ["faq", "FAQ Manager", "faqs", HelpCircle, "Support content"],
    [
      "subscription-plans",
      "Subscription Plans",
      "subscription-plans",
      Star,
      "Free/Pro tier features",
    ],
    ["coupons", "Coupons", "coupons", Ticket, "Discount codes"],
    ["promotions", "Promotions", "promotions", Gift, "Referral rewards"],
    [
      "payments",
      "Payments",
      "payments",
      CreditCard,
      "Transactions, refunds, and revenue",
    ],
    [
      "content-moderation",
      "Content Moderation",
      "moderation",
      AlertTriangle,
      "Review doubts and flagged content",
    ],
    [
      "users-permissions",
      "Users & Permissions",
      "users",
      Users,
      "Manage users, roles, and granular permissions",
    ],
    [
      "enrollments",
      "Enrollments",
      "enrollments",
      UserCheck,
      "User enrollment tracking and management",
    ],
    [
      "sessions",
      "Active Sessions",
      "sessions",
      Monitor,
      "Real-time session monitoring and management",
    ],
    [
      "two-factor",
      "Two-Factor Auth",
      "two-factor",
      Shield,
      "Manage two-factor authentication for user accounts",
    ],
    [
      "audit-trail",
      "Audit Trail",
      "audit-trail",
      FileSearch,
      "Track all admin actions and system changes with before/after snapshots",
    ],
    [
      "user-activity",
      "Activity Logs",
      "activity-log",
      Activity,
      "User activity tracking",
    ],
    [
      "live-monitor",
      "Live Test Monitor",
      "live-monitor",
      Radio,
      "Realtime view of students currently taking tests",
    ],
    [
      "live-proctoring",
      "Live Proctoring",
      "live-proctoring",
      Radio,
      "Proctoring console for live test sessions",
    ],
    [
      "diagnostic-health",
      "Diagnostic Health",
      "diagnostic-health",
      Activity,
      "Question difficulty, assessment reliability, and practice performance",
    ],
    [
      "system-health",
      "System Health",
      "system-health",
      Activity,
      "Backend status, DB health",
    ],
    [
      "logs",
      "Terminal Logs",
      "logs",
      Terminal,
      "Live real-time backend console and terminal logs",
    ],
    [
      "recycle-bin",
      "Recycle Bin",
      "recycle-bin",
      Trash2,
      "Soft-deleted content",
    ],
    ["backups", "Backups", "backups", Database, "Backup management"],
    [
      "settings",
      "Settings",
      "settings",
      Settings,
      "Global configuration (incl. Coming Soon — Pages)",
    ],
    ["navigation", "Navigation", "navigation", Navigation, "Nav structure"],
  ].map(([id, name, segment, icon, description]) => [
    id,
    {
      id,
      name,
      path: segment ? `/admin/${segment}` : "/admin",
      icon,
      description,
    },
  ]),
);

function workspace(id, name, ...otherViews) {
  const primary = views[id];
  return {
    ...primary,
    name,
    views: otherViews.length
      ? [primary, ...otherViews.map((view) => views[view])]
      : [],
  };
}

function group(id, name, icon, color, items) {
  return { id, name, icon, color, items };
}

export const adminNavConfig = {
  version: "3.0.0",
  categories: [
    {
      ...group("dashboard-main", "Dashboard", LayoutDashboard, "#00d4ff", [
        workspace("dashboard", "Dashboard"),
      ]),
      isTopLevel: true,
    },
    group(
      "analytics-insights",
      "Analytics & Performance",
      BarChart3,
      "#818cf8",
      [
        workspace("analytics", "Analytics", "deep-analytics"),
        workspace("results", "Results & Rankings", "leaderboards"),
      ],
    ),
    group("exams-categories", "Exams & Categories", Layers, "#7c3aed", [
      workspace("exam-categories", "Exam Categories"),
      workspace("exam-info", "Exam Manager"),
      workspace("exam-seasons", "Exam Seasons"),
      workspace("stages", "Stage Manager", "stage-configuration"),
      workspace("categories", "Test Categories"),
      workspace("sections", "Section Manager"),
    ]),
    group("assessments-quizzes", "Assessments", FileText, "#f472b6", [
      workspace("test-series", "Test Series"),
      workspace("tests", "Assessments", "quizzes"),
      workspace("ai-test-builder", "AI Test Builder"),
      workspace("questions", "Question Bank", "practice-questions"),
      workspace("question-intelligence", "Question Intelligence"),
      workspace("adaptive-exams", "Adaptive Exams Studio"),
      workspace("live-monitor", "Live Exam Control", "live-proctoring"),
    ]),
    group("study-materials", "Learning & Content", BookOpen, "#10b981", [
      workspace(
        "study-materials-manager",
        "Curriculum Manager",
        "subject-hierarchy",
      ),
      workspace("content-management", "Resource Library"),
      workspace("blogs", "Publishing", "current-affairs"),
      workspace("faq", "FAQ Manager"),
    ]),
    group("notifications-comms", "Communications", Bell, "#f59e0b", [
      workspace("notifications", "Communications", "email-templates"),
    ]),
    group("subscriptions-monetization", "Monetization", CreditCard, "#ef4444", [
      workspace("subscription-plans", "Subscription Plans"),
      workspace("coupons", "Coupons & Promotions", "promotions"),
      workspace("payments", "Payments"),
    ]),
    group("users-enrollments", "Users & Access", Users, "#f472b6", [
      workspace(
        "users-permissions",
        "User Management",
        "sessions",
        "two-factor",
      ),
      workspace("enrollments", "Enrollments"),
    ]),
    group("website-management", "Website Management", Globe, "#0e7490", [
      workspace("banners", "Banners"),
      workspace("navigation", "Navigation & Tags", "tag-configs"),
    ]),
    group("audit-compliance", "Moderation & Governance", Shield, "#6366f1", [
      workspace("content-moderation", "Content Moderation"),
      workspace("audit-trail", "Audit Center", "user-activity"),
    ]),
    group("system-settings", "System & Settings", Settings, "#6b7280", [
      workspace(
        "system-health",
        "System Operations",
        "logs",
        "diagnostic-health",
      ),
      workspace("backups", "Data Management", "recycle-bin"),
      workspace("settings", "Settings"),
    ]),
  ],
};

export const getFlatNavItems = () =>
  adminNavConfig.categories.flatMap((category) =>
    category.items.map((item) => ({
      ...item,
      category: category.name,
      categoryIcon: category.icon,
    })),
  );

export const getSearchNavItems = () =>
  getFlatNavItems().flatMap((item) => [
    item,
    ...item.views
      .slice(1)
      .map((view) => ({ ...view, category: item.category })),
  ]);

export function matchesNavPath(base, path) {
  const clean = String(path).split(/[?#]/)[0].replace(/\/+$/, "");
  return clean === base || (base !== "/admin" && clean.startsWith(base + "/"));
}

export const getNavItemByPath = (path) =>
  path &&
  getFlatNavItems().find(
    (item) =>
      matchesNavPath(item.path, path) ||
      item.views.some((view) => matchesNavPath(view.path, path)),
  );

export const getCategoryById = (id) =>
  adminNavConfig.categories.find((category) => category.id === id);

export const getBreadcrumbs = (path) => {
  const item = getNavItemByPath(path);
  if (!item) return [];

  return [
    { name: "Admin", path: "/admin" },
    { name: item.category, path: null },
    { name: item.name, path: item.path },
  ];
};

export default adminNavConfig;
