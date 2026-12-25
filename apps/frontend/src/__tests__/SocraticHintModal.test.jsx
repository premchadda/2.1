import { StrictMode, useState } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  act,
  waitFor,
} from "@testing-library/react";
import SocraticHintModal from "../pages/tests/components/SocraticHintModal";

const { api } = vi.hoisted(() => ({
  api: { post: vi.fn() },
}));

vi.mock("../shared/lib/dataService", () => ({
  api: {
    post: (...args) => api.post(...args),
  },
}));

describe("SocraticHintModal Component", () => {
  const sampleQuestion = {
    id: "q-401",
    question_text: "What is the probability of picking an ace?",
    options: ["1/13", "2/13", "3/13", "4/13"],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    api.post.mockResolvedValue({
      data: {
        success: true,
        data: {
          hint: "💡 **Concept Clue**: Use Bayes Theorem to decompose conditional likelihood.",
          tier: 1,
          penaltyFactor: 0.05,
          eliminatedOptionIndices: [],
        },
      },
    });
  });

  it("does not render when isOpen is false", () => {
    const { container } = render(
      <SocraticHintModal
        isOpen={false}
        onClose={vi.fn()}
        question={sampleQuestion}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders modal header and 3 tiers when isOpen is true", async () => {
    render(
      <SocraticHintModal
        isOpen={true}
        onClose={vi.fn()}
        question={sampleQuestion}
        questionIndex={2}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("AI Socratic Guide")).toBeDefined();
    });
    expect(
      screen.getByText("Question 3 • Guided clues without spoiling the answer"),
    ).toBeDefined();
    expect(screen.getByText("Concept Clue")).toBeDefined();
    expect(screen.getByText("Approach Clue")).toBeDefined();
    expect(screen.getByText("Elimination")).toBeDefined();
  });

  it("switches tiers when tier buttons are clicked", async () => {
    render(
      <SocraticHintModal
        isOpen={true}
        onClose={vi.fn()}
        question={sampleQuestion}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Approach Clue")).toBeDefined();
    });

    const approachBtn = screen.getByText("Approach Clue").closest("button");
    // Switching tiers refetches the hint; wrap so the resolved state lands
    // inside act() instead of after the test body finishes.
    await act(async () => {
      fireEvent.click(approachBtn);
    });
    expect(api.post).toHaveBeenCalledWith(
      "/api/intelligence/questions/q-401/socratic-hint",
      expect.objectContaining({ tier: 2 }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    const eliminationBtn = screen.getByText("Elimination").closest("button");
    await act(async () => {
      fireEvent.click(eliminationBtn);
    });
    expect(api.post).toHaveBeenCalledWith(
      "/api/intelligence/questions/q-401/socratic-hint",
      expect.objectContaining({ tier: 3 }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("starts only one penalty-bearing POST when mounted under StrictMode", async () => {
    const onHintApplied = vi.fn();
    render(
      <StrictMode>
        <SocraticHintModal
          isOpen={true}
          onClose={vi.fn()}
          question={sampleQuestion}
          onHintApplied={onHintApplied}
        />
      </StrictMode>,
    );

    await waitFor(() => {
      expect(onHintApplied).toHaveBeenCalledTimes(1);
    });
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith(
      "/api/intelligence/questions/q-401/socratic-hint",
      expect.objectContaining({ tier: 1, language: "en" }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("aborts a superseded hint and ignores its stale response", async () => {
    let resolveFirst;
    api.post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    );
    const onHintApplied = vi.fn();
    render(
      <SocraticHintModal
        isOpen={true}
        onClose={vi.fn()}
        question={sampleQuestion}
        onHintApplied={onHintApplied}
      />,
    );
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    const firstSignal = api.post.mock.calls[0][2].signal;
    fireEvent.click(screen.getByText("Approach Clue").closest("button"));
    await waitFor(() => expect(onHintApplied).toHaveBeenCalledTimes(1));
    expect(firstSignal.aborted).toBe(true);
    expect(onHintApplied).toHaveBeenLastCalledWith(
      expect.objectContaining({ tier: 2 }),
    );
    await act(async () => {
      resolveFirst({
        data: { data: { hint: "Stale tier one", penaltyFactor: 0.05 } },
      });
    });
    expect(onHintApplied).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Stale tier one")).toBeNull();
  });

  it("toggles between English and Hindi languages", async () => {
    render(
      <SocraticHintModal
        isOpen={true}
        onClose={vi.fn()}
        question={sampleQuestion}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("हिन्दी")).toBeDefined();
    });

    const langBtn = screen.getByText("हिन्दी");
    fireEvent.click(langBtn);

    await waitFor(() => {
      expect(screen.getByText("English")).toBeDefined();
    });
  });

  it("displays cognitive friction banner when frictionScore is elevated", async () => {
    render(
      <SocraticHintModal
        isOpen={true}
        onClose={vi.fn()}
        question={sampleQuestion}
        telemetry={{ frictionScore: 0.85 }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Cognitive Friction Detected:/i)).toBeDefined();
    });
  });

  it("triggers onClose callback when Got It or close button is clicked", async () => {
    const onClose = vi.fn();
    render(
      <SocraticHintModal
        isOpen={true}
        onClose={onClose}
        question={sampleQuestion}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Got It")).toBeDefined();
    });

    const gotItBtn = screen.getByText("Got It");
    fireEvent.click(gotItBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it("restores the opener on Escape for the actual hint modal (ID 35)", async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Open hint</button>
          <SocraticHintModal
            isOpen={open}
            onClose={() => setOpen(false)}
            question={sampleQuestion}
          />
        </>
      );
    }
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Open hint" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole("dialog", {
      name: "AI Socratic Guide",
    });
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(dialog).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});
