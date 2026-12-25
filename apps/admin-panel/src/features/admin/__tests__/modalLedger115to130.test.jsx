import { useState } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  within,
  fireEvent,
  cleanup,
  act,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  put: vi.fn(),
  recent: vi.fn(),
  order: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock("../../../shared/lib/dataService.js", () => ({
  apiClient: {
    get: mocks.get,
    post: mocks.post,
    patch: mocks.patch,
    put: mocks.put,
  },
  adminAPI: { getRecentActivity: mocks.recent, getActivityOrder: mocks.order },
}));
vi.mock("react-hot-toast", () => ({
  toast: mocks.toast,
  default: mocks.toast,
}));
vi.mock("../../../shared/context/ThemeContext", () => ({
  useTheme: () => ({ isDarkMode: false, toggleDarkMode: vi.fn() }),
}));
vi.mock("../../../shared/components/common/ConfirmModal", () => ({
  confirmOnce: vi.fn(),
}));
vi.mock("../../../shared/components/VirtualList", () => ({
  default: () => null,
}));

import NavigationManager from "../system-settings/NavigationManager";
import ServerLogsManager from "../system-settings/ServerLogsManager";
import EnrollmentsManager from "../users-enrollments/EnrollmentsManager";
import UserActivityLog from "../users-enrollments/UserActivityLog";
import UsersManager from "../users-enrollments/UsersManager";
import CommandPalette from "../../../shared/components/common/CommandPalette";
import ContentReader from "../../../shared/components/common/ContentReader";
import PDFViewer from "../../../shared/components/common/PDFViewer";
import RecordHistoryDrawer from "../../../shared/components/common/RecordHistoryDrawer";
import VideoPlayer from "../../../shared/components/common/VideoPlayer";

const user = {
  id: 42,
  name: "Candidate Example",
  email: "synthetic@example.invalid",
  role: "user",
  isActive: true,
  isProUser: false,
};
const enrollment = {
  userId: 42,
  userName: "Candidate Example",
  userEmail: "synthetic@example.invalid",
  series: [],
  exams: [],
  studyMaterials: [],
  isActive: true,
  seriesCount: 0,
};
const ok = (data) => ({
  data: { success: true, data, pagination: { total: 1 } },
});

beforeEach(() => {
  vi.clearAllMocks();
  if (window.happyDOM?.settings)
    window.happyDOM.settings.disableIframePageLoading = true;
  vi.stubGlobal(
    "EventSource",
    class {
      close() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  mocks.get.mockImplementation(async (url) => {
    if (url === "/admin/users") return ok([user]);
    if (url === "/admin/enrollments") return ok([enrollment]);
    if (url === "/admin/stats") return ok({ users: 1, activeUsers: 1 });
    return ok([]);
  });
  mocks.recent.mockResolvedValue(
    ok([
      {
        id: 55,
        userId: 42,
        type: "user_registration",
        description: "Candidate registered",
        title: "Registration",
      },
    ]),
  );
  mocks.order.mockResolvedValue(ok([]));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});
const routed = (node) => render(<MemoryRouter>{node}</MemoryRouter>);
const open = (trigger) => {
  trigger.focus();
  fireEvent.click(trigger);
};
const key = (target, keyValue, extra = {}) =>
  fireEvent.keyDown(target, { key: keyValue, ...extra });
const assertTrap = (dialog, first, last) => {
  expect(dialog).toHaveAttribute("aria-modal", "true");
  first.focus();
  key(first, "Tab", { shiftKey: true });
  expect(last).toHaveFocus();
  key(last, "Tab");
  expect(first).toHaveFocus();
};
const closeEscape = (dialog, trigger) => {
  key(document.activeElement, "Escape");
  expect(dialog).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
};
function Harness({ children }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button onClick={() => setIsOpen(true)}>Open fixture</button>
      {children(isOpen, () => setIsOpen(false))}
    </>
  );
}

describe("modal audit ledger 115–130 (actual component entry points)", () => {
  it("115 NavigationManager opens named form, restores Add and respects existing form semantics", async () => {
    routed(<NavigationManager />);
    const trigger = (
      await screen.findAllByRole("button", { name: /Add Item/i })
    )[0];
    open(trigger);
    const dialog = screen.getByRole("dialog", {
      name: "Create Navigation Item",
    });
    expect(within(dialog).getByLabelText(/^ID/)).toHaveFocus();
    assertTrap(
      dialog,
      within(dialog).getByRole("button", { name: "Close navigation form" }),
      within(dialog).getByRole("button", { name: "Create" }),
    );
    closeEscape(dialog, trigger);
    expect(mocks.post).not.toHaveBeenCalled();
  });
  it("118 ServerLogsManager log publication dialog traps focus and Escape never publishes", async () => {
    routed(<ServerLogsManager />);
    const trigger = screen.getByRole("button", { name: /Test Log/ });
    open(trigger);
    const dialog = screen.getByRole("dialog", {
      name: "Publish Live Test Log",
    });
    const initial = within(dialog).getByRole("button", {
      name: "Close test log dialog",
    });
    expect(initial).toHaveFocus();
    assertTrap(
      dialog,
      initial,
      within(dialog).getByRole("button", { name: "Publish to Terminal" }),
    );
    closeEscape(dialog, trigger);
    expect(mocks.post).not.toHaveBeenCalled();
  });
  it("118 publishing test log keeps the dialog modal until the request resolves", async () => {
    let resolve;
    mocks.post.mockReturnValueOnce(
      new Promise((r) => {
        resolve = r;
      }),
    );
    routed(<ServerLogsManager />);
    const trigger = screen.getByRole("button", { name: /Test Log/ });
    open(trigger);
    const dialog = screen.getByRole("dialog", {
      name: "Publish Live Test Log",
    });
    const publish = within(dialog).getByRole("button", {
      name: "Publish to Terminal",
    });
    open(publish);
    expect(dialog).toHaveAttribute("aria-busy", "true");
    expect(publish).toBeDisabled();
    key(document.activeElement, "Escape");
    expect(dialog).toBeInTheDocument();
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.post).toHaveBeenCalledWith("/admin/logs/test", {
      level: "info",
      message: expect.any(String),
    });
    await act(async () => resolve(ok({})));
    expect(dialog).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
  it("119 EnrollmentsManager inspect entry traps keyboard and returns focus", async () => {
    routed(<EnrollmentsManager />);
    const trigger = await screen.findByRole("button", { name: "Inspect" });
    open(trigger);
    const dialog = screen.getByRole("dialog", {
      name: "Enrollment details for Candidate Example",
    });
    const initial = within(dialog).getByRole("button", {
      name: "Close enrollment details",
    });
    expect(initial).toHaveFocus();
    assertTrap(
      dialog,
      within(dialog).getByTitle("Copy email"),
      within(dialog).getByRole("button", { name: "Close" }),
    );
    closeEscape(dialog, trigger);
  });
  it("120 UserActivityLog timeline supports keyboard entry and focus return", async () => {
    routed(<UserActivityLog />);
    const trigger = await screen.findByRole("button", {
      name: "Inspect activity for Candidate",
    });
    trigger.focus();
    key(trigger, "Enter");
    const dialog = screen.getByRole("dialog", { name: "Activity Telemetry" });
    const initial = within(dialog).getByRole("button", {
      name: "Close activity details",
    });
    expect(initial).toHaveFocus();
    assertTrap(
      dialog,
      initial,
      within(dialog).getByRole("button", { name: "Close" }),
    );
    closeEscape(dialog, trigger);
  });
  it("121/122 UsersManager profile and membership dialogs preserve nested focus; Escape does not grant", async () => {
    routed(<UsersManager />);
    const trigger = await screen.findByRole("button", {
      name: "Inspect user Candidate Example",
    });
    open(trigger);
    const profile = screen.getByRole("dialog", {
      name: "User details for Candidate Example",
    });
    expect(
      within(profile).getByRole("button", { name: "Close user details" }),
    ).toHaveFocus();
    const grant = within(profile).getByRole("button", {
      name: "Grant Pro Pass",
    });
    open(grant);
    const membership = screen.getByRole("dialog", {
      name: "Grant Pro Membership",
    });
    expect(
      within(membership).getByRole("button", { name: "Cancel" }),
    ).toHaveFocus();
    assertTrap(
      membership,
      within(membership).getByRole("button", {
        name: "Close membership dialog",
      }),
      within(membership).getByRole("button", { name: "Confirm Grant" }),
    );
    closeEscape(membership, grant);
    expect(profile).toBeInTheDocument();
    closeEscape(profile, trigger);
    expect(mocks.put).not.toHaveBeenCalled();
  });
  it("124 CommandPalette keeps arrows/Enter and permits Tab; Escape clears then closes", () => {
    routed(
      <Harness>
        {(isOpen, onClose) => (
          <CommandPalette
            isOpen={isOpen}
            onClose={onClose}
            canViewItem={() => true}
          />
        )}
      </Harness>,
    );
    const trigger = screen.getByRole("button", { name: "Open fixture" });
    open(trigger);
    const dialog = screen.getByRole("dialog", { name: "Command palette" });
    const input = within(dialog).getByRole("combobox");
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: "test" } });
    const before = input.getAttribute("aria-activedescendant");
    key(input, "ArrowDown");
    expect(input.getAttribute("aria-activedescendant")).not.toBe(before);
    expect(key(input, "Tab")).toBe(true);
    expect(input).toHaveValue("test");
    key(input, "Escape");
    expect(input).toHaveValue("");
    expect(dialog).toBeInTheDocument();
    closeEscape(dialog, trigger);
  });
  it("126 ContentReader preserves article content and does not allow focus outside", () => {
    render(
      <Harness>
        {(isOpen, onClose) => (
          <ContentReader
            isOpen={isOpen}
            onClose={onClose}
            contentData={{
              title: "Sample reader",
              htmlContent: "<p>Text</p>",
            }}
          />
        )}
      </Harness>,
    );
    const trigger = screen.getByRole("button", { name: "Open fixture" });
    open(trigger);
    const dialog = screen.getByRole("dialog", { name: "Sample reader" });
    const first = within(dialog).getByRole("button", {
      name: "Close content reader",
    });
    expect(first).toHaveFocus();
    expect(within(dialog).getByText("Text")).toBeInTheDocument();
    assertTrap(dialog, first, within(dialog).getByTitle("Bookmark"));
    trigger.focus();
    expect(first).toHaveFocus();
    closeEscape(dialog, trigger);
  });
  it("128 PDFViewer retains guarded URL/iframe and focus containment", () => {
    const pdfUrl = URL.createObjectURL(
      new Blob(["%PDF-1.4"], { type: "application/pdf" }),
    );
    render(
      <Harness>
        {(isOpen, onClose) => (
          <PDFViewer
            isOpen={isOpen}
            onClose={onClose}
            pdfData={{ title: "Safe PDF", url: pdfUrl }}
          />
        )}
      </Harness>,
    );
    const trigger = screen.getByRole("button", { name: "Open fixture" });
    open(trigger);
    const dialog = screen.getByRole("dialog", { name: "Safe PDF" });
    const first = within(dialog).getByRole("button", {
      name: "Close PDF viewer",
    });
    expect(first).toHaveFocus();
    expect(within(dialog).getByTitle("Safe PDF")).toHaveAttribute(
      "sandbox",
      "allow-same-origin allow-popups",
    );
    assertTrap(
      dialog,
      first,
      within(dialog).getByRole("button", { name: "Download PDF" }),
    );
    closeEscape(dialog, trigger);
  });
  it("128 PDFViewer disables unsafe navigation and download", () => {
    render(
      <PDFViewer
        isOpen
        onClose={() => {}}
        pdfData={{ title: "Unsafe PDF", url: "javascript:alert(1)" }}
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "Unsafe PDF" });
    expect(dialog.querySelector("a")).not.toHaveAttribute("href");
    expect(
      within(dialog).getByRole("button", { name: "Download PDF" }),
    ).toBeDisabled();
    expect(dialog.querySelector("iframe")).toBeNull();
  });
  it("129 RecordHistoryDrawer trap and restore through portal", () => {
    render(
      <Harness>
        {(isOpen, onClose) =>
          isOpen && (
            <RecordHistoryDrawer
              title="Edit history"
              onClose={onClose}
              footer={<button>Review</button>}
            >
              <button>First record</button>
            </RecordHistoryDrawer>
          )
        }
      </Harness>,
    );
    const trigger = screen.getByRole("button", { name: "Open fixture" });
    open(trigger);
    const dialog = screen.getByRole("dialog", { name: "Edit history" });
    const first = within(dialog).getByRole("button", {
      name: "Close Edit history",
    });
    expect(first).toHaveFocus();
    assertTrap(
      dialog,
      first,
      within(dialog).getByRole("button", { name: "Review" }),
    );
    closeEscape(dialog, trigger);
  });
  it("130 VideoPlayer names its controls, traps focus, and Escape returns to opener", () => {
    render(
      <Harness>
        {(isOpen, onClose) => (
          <VideoPlayer
            isOpen={isOpen}
            onClose={onClose}
            videoData={{ title: "Sample video" }}
          />
        )}
      </Harness>,
    );
    const trigger = screen.getByRole("button", { name: "Open fixture" });
    open(trigger);
    const dialog = screen.getByRole("dialog", { name: "Sample video" });
    const first = within(dialog).getByRole("button", {
      name: "Close video player",
    });
    expect(first).toHaveFocus();
    assertTrap(
      dialog,
      first,
      within(dialog).getByRole("button", { name: "Enter fullscreen" }),
    );
    const settings = within(dialog).getByRole("button", {
      name: "Playback settings",
    });
    open(settings);
    key(settings, "Escape");
    expect(settings).toHaveAttribute("aria-expanded", "false");
    expect(dialog).toBeInTheDocument();
    closeEscape(dialog, trigger);
  });
});
