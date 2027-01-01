import { useState } from "react";
import {
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";
import StudyMaterialChapter from "../pages/study/StudyMaterialChapter";
import StudyMaterialDetail from "../pages/study/StudyMaterialDetail";
import PracticeLab from "../pages/tests/PracticeLab";
import Exams from "../pages/exams/Exams";
import Pass from "../pages/public/Pass";
import Login from "../features/auth/Login";
import Signup from "../features/auth/Signup";
import SettingsContent from "../pages/dashboard/SettingsContent";
import ProfileSecurityTab from "../pages/dashboard/profile/ProfileSecurityTab";
import QuestionDetailModal from "../pages/dashboard/components/QuestionDetailModal";
import { bookmarksAPI } from "../shared/lib/dataService";
import ImageZoomModal from "../pages/tests/components/ImageZoomModal";
import KnowledgeVaultModal from "../pages/tests/components/KnowledgeVaultModal";
import FundamentalsGym from "../pages/tests/components/FundamentalsGym";
import TestTimerHeader from "../pages/tests/components/TestTimerHeader";
import QuestionDiscussions from "../shared/components/QuestionDiscussions";
import QuestionNotes from "../shared/components/QuestionNotes";
import ImageCropperModal from "../shared/components/common/ImageCropperModal";
import PDFViewer from "../shared/components/common/PDFViewer";
import NavbarSearch from "../shared/components/layout/NavbarSearch";
import Sidebar from "../shared/components/layout/Sidebar";

const mocks = vi.hoisted(() => ({
  auth: {
    user: null,
    loading: false,
    authResolved: true,
    login: vi.fn(),
    signup: vi.fn(),
    logout: vi.fn(),
    revokeOtherSessions: vi.fn(),
  },
  registration: true,
  sessionFetch: vi.fn(),
}));
vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => mocks.auth,
}));
vi.mock("../shared/hooks/usePublicSettings", () => ({
  usePublicSettings: () => ({ isFeatureEnabled: () => mocks.registration }),
}));
vi.mock("../shared/components/common/AnimatedHero", () => ({
  default: () => null,
}));
vi.mock("react-easy-crop", () => ({ default: () => <div>Crop fixture</div> }));
vi.mock("@trstprep/shared-hooks", async (importOriginal) => ({
  ...(await importOriginal()),
  useProPass: () => ({ isActive: false, isProUser: false }),
}));
vi.mock("../shared/lib/api", () => ({
  default: {
    get: vi.fn(async (url) => ({
      data: {
        data: url.includes("exam-categories")
          ? [
              {
                id: "ssc",
                slug: "ssc",
                label: "SSC",
                exams: [{ id: 1, examId: "ssc-cgl", title: "SSC CGL" }],
              },
            ]
          : {},
      },
    })),
  },
}));
vi.mock("../shared/lib/apiClient", async (importOriginal) => ({
  ...(await importOriginal()),
  apiClient: { get: vi.fn().mockResolvedValue({ data: { data: [] } }) },
}));
vi.mock("../shared/lib/dataService", async (importOriginal) => ({
  ...(await importOriginal()),
  getPublicStats: vi.fn().mockResolvedValue({}),
  getStudyMaterialById: vi.fn().mockResolvedValue({
    id: "fixture-subject",
    title: "Fixture subject",
    chapters: [
      {
        id: "fixture-chapter",
        title: "Fixture chapter",
        pdfs: [
          {
            id: "fixture-pdf",
            title: "Locked fixture notes",
            isLocked: true,
          },
        ],
      },
    ],
  }),
  getTestSeries: vi.fn().mockResolvedValue([]),
  userAPI: { getSessions: (...args) => mocks.sessionFetch(...args) },
  apiClient: { get: vi.fn().mockResolvedValue({ data: { data: [] } }) },
  bookmarksAPI: { getAll: vi.fn().mockResolvedValue([]) },
}));
vi.mock("../shared/lib/practiceAPI", async (importOriginal) => ({
  ...(await importOriginal()),
  practiceAPI: {
    getVaultItems: vi.fn().mockResolvedValue([]),
    getFundamentalCategories: vi.fn().mockResolvedValue([]),
    getTree: vi.fn().mockResolvedValue([]),
    getSubjects: vi.fn().mockResolvedValue([]),
    getDashboard: vi.fn().mockResolvedValue({}),
    getMistakesCount: vi.fn().mockResolvedValue(0),
    getActiveSession: vi.fn().mockResolvedValue(null),
  },
}));

const providers = (children, route = "/") => (
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
  >
    <HelmetProvider>
      <MemoryRouter initialEntries={[route]}>{children}</MemoryRouter>
    </HelmetProvider>
  </QueryClientProvider>
);
function openHarness(renderModal) {
  function Harness() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open fixture</button>
        {renderModal(open, () => setOpen(false))}
      </>
    );
  }
  render(providers(<Harness />));
  const opener = screen.getByRole("button", { name: "Open fixture" });
  opener.focus();
  fireEvent.click(opener);
  return opener;
}
function assertEscape(dialog, opener) {
  expect(dialog).toHaveAttribute("aria-modal", "true");
  expect(dialog.contains(document.activeElement)).toBe(true);
  opener?.focus();
  expect(dialog.contains(document.activeElement)).toBe(true);
  fireEvent.keyDown(document.activeElement, { key: "Escape" });
  expect(dialog).not.toBeInTheDocument();
  if (opener) expect(opener).toHaveFocus();
}

describe("learner modal entry points", () => {
  beforeEach(() => {
    mocks.registration = true;
    mocks.auth.user = null;
    mocks.auth.loading = false;
    mocks.auth.login.mockReset();
    mocks.sessionFetch.mockResolvedValue({ data: { data: [] } });
  });

  it.each([
    [true, "Sign up"],
    [false, "Registration Unavailable"],
  ])("traps and dismisses signup mode %s (IDs 3/4)", async (enabled, title) => {
    mocks.registration = enabled;
    render(
      providers(
        <Routes>
          <Route path="/signup" element={<Signup />} />
          <Route path="/" element={<div>Home fixture</div>} />
        </Routes>,
        "/signup",
      ),
    );
    const dialog = await screen.findByRole("dialog", { name: title });
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(await screen.findByText("Home fixture")).toBeInTheDocument();
  });

  it("focuses login, handles Escape, and restores the underlying route (ID 2)", async () => {
    render(
      providers(
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/" element={<div>Home fixture</div>} />
        </Routes>,
        "/login",
      ),
    );
    const dialog = await screen.findByRole("dialog", { name: "Login" });
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(await screen.findByText("Home fixture")).toBeInTheDocument();
  });

  it("names the two-factor step and keeps verification keyboard-contained (ID 2)", async () => {
    mocks.auth.login.mockResolvedValue({
      requires2FA: true,
      tempToken: "synthetic",
    });
    render(
      providers(
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/" element={<div>Home fixture</div>} />
        </Routes>,
        "/login",
      ),
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Email Address" }), {
      target: { value: "test@example.invalid" },
    });
    fireEvent.change(screen.getByLabelText("Password", { exact: true }), {
      target: { value: "Password123!" },
    });
    fireEvent.submit(
      screen.getByRole("dialog", { name: "Login" }).querySelector("form"),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Two-Factor Authentication",
    });
    expect(
      within(dialog).getByRole("textbox", { name: "Verification Code" }),
    ).toHaveFocus();
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(await screen.findByText("Home fixture")).toBeInTheDocument();
  });

  it("requires an explicit session-conflict choice, with safe initial focus (ID 1)", async () => {
    mocks.auth.login.mockResolvedValue({
      success: true,
      previousSession: true,
      otherSessions: [],
    });
    render(
      providers(
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/dashboard" element={<div>Dashboard fixture</div>} />
        </Routes>,
        "/login",
      ),
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Email Address" }), {
      target: { value: "test@example.invalid" },
    });
    fireEvent.change(screen.getByLabelText("Password", { exact: true }), {
      target: { value: "Password123!" },
    });
    fireEvent.submit(
      screen.getByRole("dialog", { name: "Login" }).querySelector("form"),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Another Session is Active",
    });
    const safe = within(dialog).getByRole("button", { name: /Keep Active/ });
    await waitFor(() => expect(safe).toHaveFocus());
    fireEvent.keyDown(safe, { key: "Escape" });
    expect(dialog).toBeInTheDocument();
    fireEvent.click(safe);
    expect(await screen.findByText("Dashboard fixture")).toBeInTheDocument();
  });

  it.each([
    ["integrated settings", SettingsContent],
    ["profile security tab", ProfileSecurityTab],
  ])(
    "opens and dismisses active sessions in %s (IDs 10/12)",
    async (_name, Component) => {
      render(
        providers(
          <Component
            user={{ id: 1, name: "Fixture" }}
            settingsTab="security"
            proPass={{}}
          />,
        ),
      );
      const opener = screen.getByRole("button", { name: /Session Management/ });
      opener.focus();
      fireEvent.keyDown(opener, { key: "Enter" });
      const dialog = await screen.findByRole("dialog", {
        name: "Active Sessions",
      });
      await waitFor(() => expect(mocks.sessionFetch).toHaveBeenCalled());
      assertEscape(dialog, opener);
    },
  );

  it("contains and restores focus in question details (ID 11)", async () => {
    const opener = openHarness(
      (open, close) =>
        open && (
          <QuestionDetailModal
            bookmark={{
              id: 1,
              itemType: "question",
              item: { text: "Fixture question", options: ["A", "B"] },
            }}
            currentIndex={0}
            totalCount={1}
            onClose={close}
          />
        ),
    );
    assertEscape(
      await screen.findByRole("dialog", { name: "Question details" }),
      opener,
    );
  });

  it("does not fetch first-page details or show a verified solution for unavailable older bookmarks", async () => {
    bookmarksAPI.getAll.mockClear();
    const opener = openHarness(
      (open, close) =>
        open && (
          <QuestionDetailModal
            bookmark={{
              id: 205,
              itemType: "question",
              title: "Unavailable fixture",
              item: null,
            }}
            currentIndex={0}
            totalCount={1}
            onClose={close}
          />
        ),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Question details",
    });
    expect(
      within(dialog).getByText(/question details or solution are unavailable/i),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Show Sol" }),
    ).toBeDisabled();
    expect(bookmarksAPI.getAll).not.toHaveBeenCalled();
    expect(
      within(dialog).queryByText(/verified solution/i),
    ).not.toBeInTheDocument();
    assertEscape(dialog, opener);
  });

  it("opens and dismisses the real exams category dialog (ID 14)", async () => {
    render(providers(<Exams />, "/exams"));
    const opener = (
      await screen.findAllByRole("button", { name: /SSC.*1 Exam/i })
    )[0];
    opener.focus();
    fireEvent.click(opener);
    assertEscape(
      await screen.findByRole("dialog", { name: "SSC Exams" }),
      opener,
    );
  });

  it("opens plan selection by the supported upgrade route without purchasing (ID 15)", async () => {
    render(providers(<Pass />, "/pass?upgrade=true"));
    const dialog = await screen.findByRole("dialog", {
      name: "Choose Your Plan",
    });
    assertEscape(dialog);
  });

  it.each([
    [
      "/study/fixture-subject/fixture-chapter?tab=notes",
      "/study/:subjectId/:chapterId",
      StudyMaterialChapter,
    ],
    [
      "/study/fixture-subject?tab=notes",
      "/study/:subjectId",
      StudyMaterialDetail,
    ],
  ])(
    "opens and dismisses locked study notes directly from %s (IDs 16/18)",
    async (route, path, Component) => {
      render(
        providers(
          <Routes>
            <Route path={path} element={<Component />} />
          </Routes>,
          route,
        ),
      );
      if (Component === StudyMaterialDetail) {
        const expand = await screen.findAllByRole("button", {
          name: /Fixture chapter|Expand chapter preview/,
        });
        fireEvent.click(expand[0]);
      }
      const opener = (
        await screen.findAllByRole("button", { name: /Locked fixture notes/ })
      )[0];
      opener.focus();
      fireEvent.click(opener);
      assertEscape(
        await screen.findByRole("dialog", {
          name: "Unlock with Trstprep Pass Pro",
        }),
        opener,
      );
    },
  );

  it("opens the target-exam modal from the real practice dashboard (ID 19)", async () => {
    localStorage.setItem("trstprep_user_exam", "null");
    render(
      providers(
        <Routes>
          <Route path="/practice" element={<PracticeLab />} />
        </Routes>,
        "/practice",
      ),
    );
    const opener = await screen.findByRole("button", {
      name: /Open Exam and Concepts practice/,
    });
    opener.focus();
    fireEvent.click(opener);
    assertEscape(
      await screen.findByRole("dialog", { name: "Choose Target Exam" }),
      opener,
    );
  });

  it("keeps the zoom close control tabbable and restores focus (ID 30)", () => {
    const opener = openHarness((open, close) => (
      <ImageZoomModal isOpen={open} onClose={close} imageUrl="/fixture.png" />
    ));
    const dialog = screen.getByRole("dialog", {
      name: "Zoomed question image",
    });
    const close = within(dialog).getByRole("button", { name: "Close zoom" });
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: "Tab" });
    expect(close).toHaveFocus();
    assertEscape(dialog, opener);
  });

  it("contains and restores focus in knowledge vault (ID 31)", async () => {
    const opener = openHarness((open, close) => (
      <KnowledgeVaultModal isOpen={open} onClose={close} questionId={1} />
    ));
    assertEscape(
      await screen.findByRole("dialog", { name: "Add to Knowledge Vault" }),
      opener,
    );
  });

  it("opens drill setup from the actual category grid and restores focus (ID 29)", async () => {
    render(providers(<FundamentalsGym onBack={vi.fn()} />));
    const opener = (await screen.findAllByRole("button", { name: "Drill" }))[0];
    opener.focus();
    fireEvent.click(opener);
    assertEscape(
      await screen.findByRole("dialog", { name: "Drill Setup" }),
      opener,
    );
  });

  it("keeps a paused assessment nondismissable and restores focus on explicit resume (ID 38)", () => {
    const opener = openHarness((open, close) => (
      <TestTimerHeader
        test={{ title: "Fixture" }}
        reviewMode={false}
        showPauseModal={open}
        isPaused={open}
        handleResume={close}
        handlePause={() => {}}
        formatTime={() => "1:00"}
      />
    ));
    const dialog = screen.getByRole("dialog", { name: "Test Paused" });
    const active = document.activeElement;
    expect(dialog.contains(active)).toBe(true);
    fireEvent.keyDown(active, { key: "Escape" });
    expect(dialog).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /Resume/ }));
    expect(dialog).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it.each([
    ["Question Discussions", QuestionDiscussions],
    ["Question Notes", QuestionNotes],
  ])(
    "restores the opener after %s drawer dismissal (IDs 39/40)",
    async (title, Component) => {
      const opener = openHarness((open, close) => (
        <Component
          isOpen={open}
          onClose={close}
          questionId={1}
          contextId="fixture"
        />
      ));
      assertEscape(await screen.findByRole("dialog", { name: title }), opener);
    },
  );

  it("supports keyboard dismissal of crop dialog (ID 43)", () => {
    const opener = openHarness((open, close) => (
      <ImageCropperModal
        isOpen={open}
        imageSrc="/fixture.png"
        onClose={close}
        onCropComplete={vi.fn()}
      />
    ));
    assertEscape(screen.getByRole("dialog", { name: "Adjust Photo" }), opener);
  });

  it("restores focus after PDF dialog dismissal (ID 44)", () => {
    const opener = openHarness((open, close) => (
      <PDFViewer
        isOpen={open}
        onClose={close}
        pdfData={{ title: "Fixture", url: null }}
      />
    ));
    assertEscape(
      screen.getByRole("dialog", { name: "PDF viewer: Fixture" }),
      opener,
    );
  });

  it("offers protected local PDFs through first-party Open and Download even in production", () => {
    vi.stubEnv("DEV", false);
    vi.stubEnv("PROD", true);
    try {
      render(
        <PDFViewer
          isOpen
          onClose={vi.fn()}
          pdfData={{
            title: "Local notes",
            url: "http://localhost:5001/uploads/pdfs/notes%20fixture.pdf?v=1#page=2",
          }}
        />,
      );
      const dialog = screen.getByRole("dialog", {
        name: "PDF viewer: Local notes",
      });
      const path = "/uploads/pdfs/notes%20fixture.pdf?v=1#page=2";
      expect(
        within(dialog).getByRole("link", { name: "Open" }),
      ).toHaveAttribute("href", path);
      expect(
        within(dialog).getByRole("link", { name: "Open PDF in new tab" }),
      ).toHaveAttribute("href", path);
      const click = vi
        .spyOn(HTMLAnchorElement.prototype, "click")
        .mockImplementation(function () {
          expect(this.getAttribute("href")).toBe(path);
          expect(this.download).toBe("document.pdf");
        });
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Download PDF" }),
      );
      expect(click).toHaveBeenCalledTimes(1);
      click.mockRestore();
      expect(dialog.querySelector("iframe")).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("does not turn arbitrary loopback paths into first-party requests", () => {
    render(
      <PDFViewer
        isOpen
        onClose={vi.fn()}
        pdfData={{
          title: "Unsafe local target",
          url: "http://127.0.0.1:5001/api/private.pdf",
        }}
      />,
    );
    const dialog = screen.getByRole("dialog", {
      name: "PDF viewer: Unsafe local target",
    });
    expect(within(dialog).queryByRole("link")).toBeNull();
    expect(within(dialog).getByText("No PDF file loaded")).toBeInTheDocument();
    expect(dialog.querySelector("iframe")).toBeNull();
  });

  it("keeps external Drive previews and links intact", () => {
    // This is a DOM URL assertion, not an external Google Drive request.
    const settings = window.happyDOM.settings;
    const previous = settings.disableIframePageLoading;
    settings.disableIframePageLoading = true;
    try {
      const { unmount } = render(
        <PDFViewer
          isOpen
          onClose={vi.fn()}
          pdfData={{
            title: "Drive document",
            url: "https://drive.google.com/file/d/fixture/view",
          }}
        />,
      );
      const dialog = screen.getByRole("dialog", {
        name: "PDF viewer: Drive document",
      });
      expect(
        within(dialog).getByRole("link", { name: "Open" }),
      ).toHaveAttribute(
        "href",
        "https://drive.google.com/file/d/fixture/preview",
      );
      expect(dialog.querySelector("iframe")).toHaveAttribute(
        "src",
        "https://drive.google.com/file/d/fixture/preview",
      );
      unmount();
    } finally {
      settings.disableIframePageLoading = previous;
    }
  });

  it("focuses the search field, then restores the trigger (ID 48)", () => {
    const opener = openHarness((open, close) => (
      <NavbarSearch isOpen={open} onClose={close} />
    ));
    const dialog = screen.getByRole("dialog", { name: "Search" });
    expect(
      within(dialog).getByRole("textbox", {
        name: "Search tests, topics, exams",
      }),
    ).toHaveFocus();
    assertEscape(dialog, opener);
  });

  it("restores focus and makes the closed sidebar unavailable (ID 50)", () => {
    const opener = openHarness((open, close) => (
      <Sidebar isOpen={open} onClose={close} />
    ));
    const dialog = screen.getByRole("dialog", { name: "Navigation menu" });
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(
      screen.queryByRole("dialog", { name: "Navigation menu" }),
    ).toBeNull();
    expect(dialog).toHaveAttribute("aria-hidden", "true");
    expect(opener).toHaveFocus();
  });
});
