import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import PwaUpdatePrompt from "../shared/components/pwa/PwaUpdatePrompt";

const fixture = vi.hoisted(() => ({
  apply: vi.fn(),
  cancel: vi.fn(),
  loading: false,
}));
vi.mock("../shared/hooks/usePwaUpdate", () => ({
  default: () => ({
    needRefresh: true,
    applyUpdate: fixture.apply,
    cancelUpdate: fixture.cancel,
  }),
}));
vi.mock("../shared/providers/useAuth", () => ({
  useAuth: () => ({ loading: fixture.loading, authResolved: !fixture.loading }),
}));

function show(path = "/") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <PwaUpdatePrompt />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  fixture.loading = false;
  fixture.apply.mockClear();
  fixture.cancel.mockClear();
  sessionStorage.clear();
});

describe("learner update card", () => {
  it("shows an available build promptly but waits for an explicit click", () => {
    vi.useFakeTimers();
    show();
    const update = screen.getByRole("button", { name: "Update now" });
    act(() => vi.advanceTimersByTime(60_000));
    expect(fixture.apply).not.toHaveBeenCalled();
    fireEvent.click(update);
    expect(fixture.apply).toHaveBeenCalledTimes(1);
    expect(fixture.apply.mock.calls[0][0]()).toBe(true);
  });

  it.each([
    "/login",
    "/signup",
    "/reset-password",
    "/cgl/tests/8",
    "/live-tests/9",
  ])("defers the card on sensitive route %s", (path) => {
    show(path);
    expect(screen.queryByRole("button", { name: "Update now" })).toBeNull();
  });

  it("defers the card while auth is resolving", () => {
    fixture.loading = true;
    show();
    expect(screen.queryByRole("button", { name: "Update now" })).toBeNull();
  });

  it("disallows reload if a test starts after approval but before the worker activates", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Update now" }));
    sessionStorage.setItem("trstprep_active_test", "true");
    expect(fixture.apply.mock.calls[0][0]()).toBe(false);
  });

  it("gives retry guidance, not a form warning, when the update times out", () => {
    vi.useFakeTimers();
    show();
    fireEvent.click(screen.getByRole("button", { name: "Update now" }));
    act(() => vi.advanceTimersByTime(15_000));
    expect(fixture.cancel).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/close all Trstprep tabs/i)).toBeInTheDocument();
    expect(screen.queryByText(/finish any open form/i)).toBeNull();
  });

  it("ignores the closed mobile menu but protects it if opened before reload", () => {
    show();
    const drawer = document.createElement("div");
    drawer.setAttribute("role", "dialog");
    drawer.setAttribute("aria-modal", "true");
    drawer.setAttribute("aria-hidden", "true");
    drawer.setAttribute("inert", "");
    document.body.append(drawer);
    try {
      fireEvent.click(screen.getByRole("button", { name: "Update now" }));
      expect(fixture.apply).toHaveBeenCalledTimes(1);
      const [canReload] = fixture.apply.mock.calls[0];
      expect(canReload()).toBe(true);

      drawer.removeAttribute("inert");
      drawer.setAttribute("aria-hidden", "false");
      expect(canReload()).toBe(false);
    } finally {
      drawer.remove();
    }
  });

  it("refuses activation while a modal is open", () => {
    show();
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    try {
      fireEvent.click(screen.getByRole("button", { name: "Update now" }));
      expect(fixture.apply).not.toHaveBeenCalled();
    } finally {
      dialog.remove();
    }
  });
});
