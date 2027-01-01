import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import LiveTests from "../pages/tests/LiveTests";
import ActualTestCard from "../shared/components/test/TestCard.jsx";
import { mapTestToFrontend } from "../shared/types/index.js";

vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: null }),
}));
vi.mock("../shared/lib/websocket.js", () => ({ getSocket: () => null }));
const renderCard = vi.hoisted(() => vi.fn());
vi.mock("../shared/components", () => ({
  AnimatedHero: ({ children }) => <>{children}</>,
  Breadcrumb: () => null,
  TestCard: ({ test }) => {
    renderCard(test.id);
    return <p>{test.title}</p>;
  },
}));
vi.mock("../shared/lib/dataService.js", () => ({
  getExams: async () => [
    { title: "SSC CGL", slug: "ssc-cgl" },
    { title: "RRB NTPC", slug: "railways-ntpc" },
  ],
  api: {
    get: async (url) => ({
      data: {
        data: url.startsWith("/api/live-tests")
          ? [
              {
                id: "1",
                title: "Railway live mock",
                examName: "RRB NTPC",
                isLive: true,
              },
            ]
          : [],
      },
    }),
  },
}));

const mountRoster = (client, url = "/live-tests") =>
  render(
    <QueryClientProvider client={client}>
      <HelmetProvider>
        <MemoryRouter initialEntries={[url]}>
          <LiveTests />
        </MemoryRouter>
      </HelmetProvider>
    </QueryClientProvider>,
  );

describe("Live Tests directory", () => {
  it("renders only announcement metadata and permits preregistration even after the stored schedule", () => {
    const register = vi.fn();
    render(
      <MemoryRouter>
        <ActualTestCard
          test={{
            id: 1036,
            title: "Coming soon mock",
            type: "live-tests",
            isLive: true,
            isComingSoon: true,
            totalQuestions: 145,
            totalMarks: 390,
            duration: 135,
            description: "Hidden duration 135",
            participants: 83,
            languages: ["English", "Hindi"],
            syllabusUrl: "/private-syllabus",
            scheduledAt: "2020-01-01T05:57:00Z",
            endTime: "2020-01-01T08:12:00Z",
          }}
          user={{ id: 7 }}
          onRegister={register}
        />
      </MemoryRouter>,
    );
    expect(
      screen.getByText("COMING SOON", { exact: true }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        /145 Qs|390 Marks|135 Mins|2020|Hidden duration|Attempt Now|Solutions|joined|English, Hindi|Syllabus/,
      ),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Register/i }));
    expect(register).toHaveBeenCalledTimes(1);
  });
  it("renders the planned schedule on the Coming Soon card while leaving duration and start hidden", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2027-01-02T05:00:00Z"));
      const dto = { id: 1036, title: "SSC CGL Tier 2 Live Mock Test 1", catalogKind: "live", isLive: true, isComingSoon: true, isPro: false, eventWindow: "announced", announcementSchedule: { startsAt: "2027-01-02T05:57:00Z", endsAt: "2027-01-02T08:12:00Z" } };
      const register = vi.fn();
      const view = render(<MemoryRouter><ActualTestCard test={mapTestToFrontend(dto)} user={{ id: 7 }} onRegister={register} /></MemoryRouter>);
      expect(screen.getByText("Live Test", { exact: true })).toBeInTheDocument();
      expect(screen.getByLabelText("Live test schedule")).toHaveTextContent(/Planned availability: 2 Jan 2027, 11:27 am to 2 Jan 2027, 01:42 pm IST/i);
      expect(screen.queryByText(/Qs|Marks|Mins|Attempt Now/)).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Register/i })).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(192 * 60 * 1000));
      expect(screen.getByLabelText("Live test schedule")).toHaveTextContent(/Awaiting reschedule/);
      expect(screen.getByText("COMING SOON", { exact: true })).toBeInTheDocument();
      expect(screen.queryByText(/Attempt Now/)).not.toBeInTheDocument();
      view.unmount();
    } finally { vi.useRealTimers(); }
  });

  it("labels a registered future live paper Scheduled, never Attempt Now", () => {
    render(
      <MemoryRouter>
        <ActualTestCard
          test={{
            id: 12,
            title: "Future registered test",
            type: "live-tests",
            isLive: true,
            isPro: false,
            totalQuestions: 100,
            totalMarks: 200,
            duration: 60,
            scheduledAt: new Date(Date.now() + 3600000).toISOString(),
          }}
          user={{ id: 7 }}
          isRegistered
          onRegister={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("SCHEDULED", { exact: true })).toBeInTheDocument();
    expect(screen.getByText(/Registered/)).toBeInTheDocument();
    expect(screen.queryByText(/Attempt Now|LIVE TEST/)).not.toBeInTheDocument();
  });

  it("never fabricates attendance; displays real positive totals only", () => {
    const test = {
      id: 9,
      title: "Scheduled mock",
      isLive: true,
      isPro: false,
      totalQuestions: 100,
      scheduledAt: new Date(Date.now() + 3600000).toISOString(),
      duration: 60,
      participants: 0,
    };
    const { rerender } = render(<MemoryRouter><ActualTestCard test={test} /></MemoryRouter>);
    expect(screen.queryByText(/joined/)).not.toBeInTheDocument();
    rerender(<MemoryRouter><ActualTestCard test={{ ...test, participants: 12 }} /></MemoryRouter>);
    expect(screen.getByText("12 joined")).toBeInTheDocument();
  });

  it("shows the exact IST availability window before start and closing time while live", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2027-01-02T05:00:00Z"));
      const paper = {
        id: 1036,
        title: "CGL live availability",
        type: "live-tests",
        isLive: true,
        isPro: false,
        totalQuestions: 100,
        duration: 60,
        // The attached session is authoritative over the older paper schedule.
        scheduledAt: "2027-01-01T05:00:00Z",
        startTime: "2027-01-02T05:30:00Z",
        endTime: "2027-01-03T05:30:00Z",
      };
      const view = render(
        <MemoryRouter>
          <ActualTestCard test={paper} user={{ id: 7 }} isRegistered onRegister={vi.fn()} />
        </MemoryRouter>,
      );
      expect(screen.getByText(/Available from 2 Jan 2027, 11:00 am to 3 Jan 2027, 11:00 am IST/i)).toBeInTheDocument();
      expect(screen.getByText("SCHEDULED", { exact: true })).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(30 * 60 * 1000));
      expect(screen.getByText(/Available until 3 Jan 2027, 11:00 am IST/i)).toBeInTheDocument();
      expect(screen.getByText(/Attempt Now/)).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(24 * 60 * 60 * 1000));
      expect(screen.getByText("EXPIRED", { exact: true })).toBeInTheDocument();
      expect(screen.queryByText(/Attempt Now|Available until/)).not.toBeInTheDocument();
      view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens the upcoming schedule directly from a series event link", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    client.setQueryData(
      ["live-tests"],
      [
        {
          id: "scheduled",
          title: "Scheduled CGL mains mock",
          status: "scheduled",
          isLive: true,
          scheduledAt: new Date(Date.now() + 86400000).toISOString(),
          duration: 60,
        },
      ],
    );
    const view = mountRoster(client, "/live-tests?tab=tests&when=upcoming");
    try {
      expect(
        await screen.findByText("Scheduled CGL mains mock"),
      ).toBeInTheDocument();
      expect(screen.queryByText("LIVE", { exact: true })).not.toBeInTheDocument();
      expect(screen.queryByText(/Closes in/)).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /Upcoming 1/i }),
      ).toHaveAttribute("aria-pressed", "true");
    } finally {
      view.unmount();
      client.clear();
    }
  });

  it("uses exam array results, dedupes roster labels, and filters by the displayed exam", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    mountRoster(client);
    const cgl = await screen.findByRole("option", { name: "SSC CGL" });
    expect(
      await screen.findAllByRole("option", { name: "RRB NTPC" }),
    ).toHaveLength(1);
    const exams = screen.getByRole("combobox", { name: "Exams" });
    fireEvent.change(exams, { target: { value: cgl.value } });
    expect(screen.queryByText("Railway live mock")).not.toBeInTheDocument();
    const ntpc = screen.getByRole("option", { name: "RRB NTPC" });
    fireEvent.change(exams, { target: { value: ntpc.value } });
    expect(screen.getAllByText("Railway live mock").length).toBeGreaterThan(0);
  });

  it("counts visible live tests and quizzes independently without duplicate or hidden rows", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    client.setQueryData(
      ["live-tests"],
      [
        {
          id: "live",
          title: "Published live",
          isLive: true,
          status: "published",
        },
        {
          id: "live",
          title: "Duplicate live",
          isLive: true,
          status: "published",
        },
        {
          id: "quiz",
          title: "Published quiz",
          testType: "quiz",
          status: "published",
        },
        { id: "draft", title: "Draft quiz", testType: "quiz", status: "draft" },
        {
          id: "inactive",
          title: "Inactive live",
          isLive: true,
          isActive: false,
          status: "published",
        },
        {
          id: "deleted",
          title: "Deleted live",
          isLive: true,
          isDeleted: true,
          status: "published",
        },
        {
          id: "pending",
          title: "Pending live",
          isLive: true,
          status: "pending",
        },
      ],
    );
    client.setQueryData(
      ["catalog-quizzes-merged"],
      [
        {
          id: "quiz",
          title: "Duplicate quiz",
          testType: "quiz",
          status: "published",
        },
        { id: "extra", title: "Extra quiz", type: "quiz", status: "published" },
        {
          id: "draft-extra",
          title: "Draft standalone",
          type: "quiz",
          status: "draft",
        },
      ],
    );
    const view = mountRoster(client);
    try {
      expect(await screen.findByText("Published live")).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /^Live Tests 1$/i }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /^Quizzes 2$/i }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /Live Now 1/i }),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /^Quizzes 2$/i }));
      expect(await screen.findByText("Published quiz")).toBeInTheDocument();
      expect(screen.getByText("Extra quiz")).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /Live Now 2/i }),
      ).toBeInTheDocument();
      expect(
        screen.queryByText(
          /Draft|Deleted live|Inactive live|Pending live|Duplicate quiz|Duplicate live/,
        ),
      ).not.toBeInTheDocument();
    } finally {
      view.unmount();
      client.clear();
    }
  });

  it("updates countdowns without rerendering cards and moves a test between tabs on schedule", async () => {
    vi.useFakeTimers();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const now = new Date("2026-12-12T12:00:00Z").getTime();
    vi.setSystemTime(now);
    client.setQueryData(
      ["live-tests"],
      [
        {
          id: "timed",
          title: "Scheduled practice",
          isLive: true,
          startTime: new Date(now + 3000).toISOString(),
          endTime: new Date(now + 8000).toISOString(),
        },
      ],
    );
    client.setQueryData(["test-categories-roots"], []);
    client.setQueryData(["exams-directory"], []);
    const view = mountRoster(client);
    try {
      fireEvent.click(screen.getByRole("button", { name: /upcoming 1/i }));
      const count = renderCard.mock.calls.length;
      expect(screen.getByText(/Starts in/)).toBeInTheDocument();
      expect(screen.queryByTitle("Time left in this window")).not.toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(screen.getByText(/Starts in/)).toBeInTheDocument();
      expect(renderCard).toHaveBeenCalledTimes(count);
      await act(() => vi.advanceTimersByTimeAsync(2000));
      expect(
        screen.getByRole("button", { name: /upcoming 0/i }),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /live now 1/i }));
      expect(screen.getByText("Scheduled practice")).toBeInTheDocument();
      expect(screen.getByTitle("Time left in this window")).toHaveTextContent("0m 5s");
      const activeRenderCount = renderCard.mock.calls.length;
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(screen.getByTitle("Time left in this window")).toHaveTextContent("0m 4s");
      expect(renderCard).toHaveBeenCalledTimes(activeRenderCount);
      await act(() => vi.advanceTimersByTimeAsync(4000));
      expect(
        screen.getByRole("button", { name: /past tests 1/i }),
      ).toBeInTheDocument();
      expect(screen.queryByText("Scheduled practice")).not.toBeInTheDocument();
    } finally {
      view.unmount();
      client.clear();
      vi.useRealTimers();
    }
  });
});
