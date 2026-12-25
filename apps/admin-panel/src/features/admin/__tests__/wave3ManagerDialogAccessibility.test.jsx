import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { useState } from "react";

const { get, post, empty, login } = vi.hoisted(() => {
  const empty = () => Promise.resolve({ data: { success: true, data: [] } });
  return { empty, get: vi.fn(empty), post: vi.fn(empty), login: vi.fn() };
});

vi.mock("../../../shared/lib/dataService.js", () => {
  const apiClient = { get, post, put: vi.fn(empty), delete: vi.fn(empty) };
  return {
    apiClient,
    adminAPI: {
      ...apiClient,
      apiClient,
      getFaqs: empty,
      getStages: empty,
      getTestCategories: empty,
      getResults: () =>
        Promise.resolve({
          data: {
            success: true,
            data: [
              {
                id: 501,
                userName: "Fixture candidate",
                testName: "Fixture test",
                score: 10,
                totalMarks: 20,
                percentage: 50,
                testId: 11,
                attemptedAt: "2026-02-01T10:00:00Z",
              },
            ],
            pagination: { page: 1, totalPages: 1 },
          },
        }),
      getResultDetail: empty,
      getTests: empty,
      getTestSeries: empty,
      getExams: empty,
      getExamSeasons: empty,
      getModerationStats: () =>
        Promise.resolve({
          data: {
            data: { total: 1, open: 1, resolved: 0, flagged: 0, hidden: 0 },
          },
        }),
      getModerationDoubts: () =>
        Promise.resolve({
          data: {
            data: [
              {
                id: "fixture-doubt",
                title: "Fixture doubt",
                content: "Fixture content",
                status: "open",
                createdAt: "2026-01-01T00:00:00Z",
              },
            ],
            total: 1,
          },
        }),
    },
  };
});
vi.mock("../../../shared/providers/AuthContext", () => ({
  useAuth: () => ({
    user: { permissions: ["*"] },
    authResolved: false,
    login,
    revokeOtherSessions: vi.fn(),
  }),
}));
vi.mock("../../../shared/context/ThemeContext", () => ({
  useTheme: () => ({ isDarkMode: false, toggleDarkMode: vi.fn() }),
}));
vi.mock("../../../shared/hooks/useTestCategories", () => ({
  useTestCategories: () => ({ getRootCategoryNames: () => [] }),
}));
vi.mock("../../../shared/hooks/useExamCategories", () => ({
  useExamCategories: () => ({ categories: [], examInfo: [], loading: false }),
}));

import Login from "../auth/Login";
import ModerationManager from "../moderation/ModerationManager";
import SubjectRelationsManager from "../study-materials/SubjectRelationsManager";
import ContentManagement from "../study-materials/ContentManagement";
import ChapterPageModal from "../study-materials/components/ChapterPageModal";
import CurriculumGeneralModal from "../study-materials/components/CurriculumGeneralModal";
import AuditTrailManager from "../audit-compliance/AuditTrailManager";
import ResultsManager from "../audit-compliance/ResultsManager";
import CategoriesManager from "../exams-categories/CategoriesManager";
import ExamCategoriesManager from "../exams-categories/ExamCategoriesManager";
import ExamInfoManager from "../exams-categories/ExamInfoManager";
import StagesManager from "../exams-categories/StagesManager";
import TagConfigsManager from "../exams-categories/TagConfigsManager";
import BannerManager from "../notifications-comms/BannerManager";
import FaqManager from "../notifications-comms/FaqManager";
import EmailTemplatesManager from "../notifications-comms/EmailTemplatesManager";
import NotificationsManager from "../notifications-comms/NotificationsManager";
import BlogManager from "../study-materials/BlogManager";
import CurrentAffairsManager from "../study-materials/CurrentAffairsManager";
import CouponsManager from "../subscriptions-monetization/CouponsManager";
import PromotionManager from "../subscriptions-monetization/PromotionManager";
import SubscriptionPlansManager from "../subscriptions-monetization/SubscriptionPlansManager";

beforeEach(() => {
  get.mockReset().mockImplementation(empty);
  post.mockReset().mockImplementation(empty);
});
afterEach(() => cleanup());

const mount = (Component) =>
  render(
    <MemoryRouter>
      <Component />
    </MemoryRouter>,
  );
async function openAndAssert(opener, name) {
  opener.focus();
  fireEvent.click(opener);
  const dialog = await screen.findByRole("dialog", { name });
  expect(dialog).toHaveAttribute("aria-modal", "true");
  expect(dialog.contains(document.activeElement)).toBe(true);
  const close = within(dialog).queryByRole("button", { name: "Close dialog" });
  if (close) expect(close).toHaveAttribute("type", "button");
  // Exercise both boundaries through the actual manager dialog. No
  // browser layout is assumed here (the Chromium smoke covers that).
  const choices = [
    ...dialog.querySelectorAll(
      "button, a[href], input:not([type=hidden]), select, textarea, [tabindex]",
    ),
  ].filter(
    (el) =>
      el.tabIndex >= 0 &&
      !el.disabled &&
      !el.closest("[hidden], [aria-hidden=true]"),
  );
  if (choices.length > 0) {
    const first = choices[0];
    const last = choices.at(-1);
    last.focus();
    fireEvent.keyDown(last, { key: "Tab", bubbles: true });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true, bubbles: true });
    expect(document.activeElement).toBe(last);
  }
  // Programmatic/background focus is repaired, not merely a Tab marker.
  opener.focus();
  expect(dialog.contains(document.activeElement)).toBe(true);
  fireEvent.keyDown(document.activeElement, { key: "Escape", bubbles: true });
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(document.activeElement).toBe(opener);
}

describe("Wave 3 admin manager real entry points", () => {
  it.each([
    [CategoriesManager, "Add Root Category", "Add Root Category"],
    [ExamCategoriesManager, "Add Category", "Add New Category"],
    [ExamInfoManager, "Add Exam", "Create Exam"],
    [StagesManager, "Add Stage", "Create Stage"],
    [TagConfigsManager, "Add Tag Config", "Add Tag Configuration"],
    [BannerManager, "Add Banner", "Add New Banner"],
    [FaqManager, "Add FAQ", "Add New FAQ"],
    [NotificationsManager, "Send Notification", "Send Notification"],
    [BlogManager, "New Article", "Compose New Article"],
    [CurrentAffairsManager, "Add Article", "Add Article"],
    [CouponsManager, "Add Coupon", "Create New Coupon"],
    [PromotionManager, "Create Promotion", "Create New Promotion"],
    [SubscriptionPlansManager, "Add Plan", "Add New Plan"],
  ])(
    "%s opens named modal and restores focus after Escape",
    async (Component, button, name) => {
      mount(Component);
      const openers = await screen.findAllByRole("button", { name: button });
      await openAndAssert(openers[0], name);
    },
  );

  it("email preview keeps click-outside and keyboard focus restoration", async () => {
    get.mockResolvedValue({
      data: {
        success: true,
        data: [{ id: 1, name: "Fixture", subject: "Subject", body: "Body" }],
      },
    });
    mount(EmailTemplatesManager);
    await screen.findByText("Fixture");
    const opener = screen.getByTitle("Preview");
    await openAndAssert(opener, "Preview: Fixture");
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole("dialog", {
      name: "Preview: Fixture",
    });
    fireEvent.click(dialog);
    expect(dialog).not.toBeInTheDocument();
    expect(document.activeElement).toBe(opener);
  });

  it("banner rejects Escape and close controls while save is pending", async () => {
    let finish;
    post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    mount(BannerManager);
    const opener = await screen.findByRole("button", { name: "Add Banner" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole("dialog", {
      name: "Add New Banner",
    });
    fireEvent.change(within(dialog).getByLabelText("Title *"), {
      target: { value: "Fixture" },
    });
    fireEvent.submit(dialog.querySelector("form"));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(dialog).toHaveAttribute("aria-busy", "true");
    expect(
      within(dialog).getByRole("button", { name: "Close dialog" }),
    ).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "Cancel" }),
    ).toBeDisabled();
    fireEvent.keyDown(document.activeElement, { key: "Escape", bubbles: true });
    expect(dialog).toBeInTheDocument();
    await act(async () => finish({ data: { success: true } }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(document.activeElement).toBe(opener);
  });

  it.each([
    ["View Details", "Result Details"],
    ["Analytics", "Result Analytics"],
  ])(
    "result action %s has name and Escape restoration",
    async (button, name) => {
      mount(ResultsManager);
      await screen.findByText("Fixture candidate");
      await openAndAssert(screen.getByTitle(button), name);
    },
  );

  it("audit log details are named and dismissible", async () => {
    get.mockImplementation((url) =>
      Promise.resolve({
        data: {
          success: true,
          data: url.includes("/admin/audit-logs?")
            ? [
                {
                  id: 1,
                  action: "UPDATE",
                  table_name: "fixture",
                  created_at: "2026-01-01T00:00:00Z",
                },
              ]
            : [],
        },
      }),
    );
    mount(AuditTrailManager);
    await screen.findByText("fixture");
    const opener = screen.getByTitle("View Log Diff & Metadata");
    await openAndAssert(opener, "Audit Event Details");
  });

  it("promotion delete initially focuses Cancel and preserves the item after Escape", async () => {
    get.mockResolvedValue({
      data: {
        success: true,
        data: [
          {
            id: 1,
            title: "Fixture promotion",
            code: "FIXTURE",
            type: "discount",
            status: "active",
            discountType: "percentage",
            discountValue: 10,
          },
        ],
      },
    });
    mount(PromotionManager);
    await screen.findByText("Fixture promotion");
    const opener = screen.getByTitle("Delete");
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole("dialog", {
      name: "Delete Promotion",
    });
    expect(document.activeElement).toBe(
      within(dialog).getByRole("button", { name: "Cancel" }),
    );
    fireEvent.keyDown(document.activeElement, { key: "Escape", bubbles: true });
    expect(dialog).not.toBeInTheDocument();
    expect(document.activeElement).toBe(opener);
    expect(screen.getByText("Fixture promotion")).toBeInTheDocument();
  });
  it("session conflict is intentionally non-dismissable and focuses the less disruptive choice", async () => {
    login.mockResolvedValueOnce({
      success: true,
      previousSession: true,
      otherSessions: [],
    });
    mount(Login);
    fireEvent.change(screen.getByLabelText("Admin Email Address"), {
      target: { value: "fixture@example.invalid" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "local-fixture-only" },
    });
    fireEvent.submit(document.querySelector("form"));
    const dialog = await screen.findByRole("dialog", {
      name: "Another Session is Active",
    });
    const keep = within(dialog).getByRole("button", {
      name: "Keep Active & Continue",
    });
    expect(document.activeElement).toBe(keep);
    fireEvent.keyDown(keep, { key: "Escape", bubbles: true });
    expect(dialog).toBeInTheDocument();
    expect(login).toHaveBeenCalledTimes(1);
  });

  it("saved item, report, and delete doubt dialogs preserve their correct entry focus", async () => {
    get.mockImplementation((url) =>
      Promise.resolve({
        data: {
          success: true,
          data: url.includes("/bookmarks/")
            ? [
                {
                  id: 2,
                  itemType: "question",
                  questionText: "Fixture saved question",
                  itemId: 2,
                  createdAt: "2026-01-01T00:00:00Z",
                },
              ]
            : url.includes("/reports/")
              ? [
                  {
                    id: 3,
                    status: "pending",
                    questionText: "Fixture reported question",
                    reason: "Fixture reason",
                    createdAt: "2026-01-01T00:00:00Z",
                  },
                ]
              : [],
        },
      }),
    );
    mount(ModerationManager);
    await screen.findByText("Fixture saved question");
    await openAndAssert(
      screen.getAllByTitle("Inspect Details")[0],
      "Saved Item Details",
    );
    fireEvent.click(screen.getByRole("button", { name: /Reported Content/ }));
    await screen.findByText("Fixture reported question");
    await openAndAssert(screen.getByTitle("View details"), "Reported Question");
    fireEvent.click(screen.getByRole("button", { name: /Doubts Queue/ }));
    await screen.findByText("Fixture doubt");
    await openAndAssert(screen.getByTitle("Delete"), "Delete Doubt");
  });

  it("subject relations drawer opens from View Links and restores focus", async () => {
    get.mockImplementation((url) =>
      Promise.resolve({
        data: {
          success: true,
          data:
            url === "/admin/subjects"
              ? [{ id: 1, name: "Fixture subject" }]
              : [],
        },
      }),
    );
    mount(SubjectRelationsManager);
    const opener = await screen.findByRole("button", { name: "View Links" });
    await openAndAssert(opener, "Fixture subject");
  });

  it("article quiz editor retains its article title and keyboard close", async () => {
    get.mockImplementation((url) =>
      Promise.resolve({
        data: {
          success: true,
          data:
            url === "/admin/current-affairs"
              ? [
                  {
                    id: 1,
                    title: "Fixture article",
                    summary: "Fixture summary",
                    date: "2026-01-01",
                    isActive: true,
                  },
                ]
              : url.includes("/quiz")
                ? null
                : [],
        },
      }),
    );
    mount(CurrentAffairsManager);
    const opener = await screen.findByRole("button", { name: "Quiz" });
    await openAndAssert(opener, "Author Quiz: Fixture article");
  });

  it("content create/edit/delete use named dialogs without running mutations on Escape", async () => {
    get.mockImplementation((url) =>
      Promise.resolve({
        data: {
          success: true,
          data:
            url === "/admin/subject-videos"
              ? [
                  {
                    id: 21,
                    title: "Fixture video",
                    videoUrl: "https://example.invalid/video",
                  },
                ]
              : [],
        },
      }),
    );
    mount(ContentManagement);
    await screen.findByText("Fixture video");
    await openAndAssert(
      screen.getByRole("button", { name: "Add Videos" }),
      "Add Videos",
    );
    await openAndAssert(screen.getByTitle("Edit"), "Edit Videos");
    await openAndAssert(screen.getByTitle("Delete"), "Delete Content?");
    expect(post).not.toHaveBeenCalled();
  });

  it("curriculum general form opens and closes through its real component", async () => {
    const Harness = () => {
      const [config, setConfig] = useState(null);
      return (
        <>
          <button onClick={() => setConfig({ item: null, tabId: "subjects" })}>
            Open curriculum
          </button>
          <CurriculumGeneralModal
            modalConfig={config}
            setModalConfig={setConfig}
            formData={{ name: "", parentId: "" }}
            setFormData={() => {}}
            handleSave={() => {}}
            HIERARCHY_TABS={[]}
            getEntityId={(item) => item.id}
          />
        </>
      );
    };
    render(<Harness />);
    await openAndAssert(
      screen.getByRole("button", { name: "Open curriculum" }),
      "Add Subject",
    );
  });

  it("chapter page named dialog captures and restores its actual opener", async () => {
    const Harness = () => {
      const [view, setView] = useState({ open: false });
      return (
        <>
          <button
            onClick={() =>
              setView({
                open: true,
                chapter: { id: 1, title: "Fixture chapter" },
                topics: [],
                activeTab: "videos",
              })
            }
          >
            Open chapter
          </button>
          <ChapterPageModal
            chapterView={view}
            setChapterView={setView}
            closeChapterView={() => setView({ open: false })}
            CHAPTER_CONTENT_TABS={[
              { id: "videos", label: "Videos", icon: () => <span /> },
            ]}
            getLevelEmoji={() => ""}
            getEntityId={(item) => item.id}
            chapterActiveItems={[]}
            chapterActiveTabConfig={{ emptyText: "No videos" }}
            getChapterTabCount={() => 0}
            navigate={() => {}}
            reorderChapterResource={() => {}}
            getResourceTitle={() => ""}
            getResourceUrl={() => ""}
            getResourceMeta={() => []}
          />
        </>
      );
    };
    render(<Harness />);
    await openAndAssert(
      screen.getByRole("button", { name: "Open chapter" }),
      "Fixture chapter",
    );
  });
});
