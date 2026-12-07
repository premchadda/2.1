import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import FeaturedExams from "../pages/public/home/FeaturedExams";
import StatsSection from "../pages/public/home/StatsSection";
import { dedupeById } from "../shared/utils/dedupeById";

const makeExam = (id, title, extra = {}) => ({
  id,
  title,
  fullName: `${title} full name`,
  categoryId: 1,
  isActive: true,
  ...extra,
});

const renderFeaturedExams = (featuredExams) =>
  render(
    <MemoryRouter>
      <FeaturedExams
        loading={false}
        isMobile={false}
        featuredExams={featuredExams}
        categoryMap={{}}
        getExamIcon={() => "📝"}
      />
    </MemoryRouter>,
  );

describe("dedupeById", () => {
  it("keeps the first occurrence of each key in the original order", () => {
    const input = [
      makeExam(3, "Third"),
      makeExam(1, "First"),
      makeExam(3, "Third duplicate"),
      makeExam(2, "Second"),
      makeExam(1, "First duplicate"),
    ];

    expect(dedupeById(input).map((exam) => exam.id)).toEqual([3, 1, 2]);
    expect(dedupeById(input)[0].title).toBe("Third");
  });

  it("treats numeric and string ids as the same key", () => {
    const input = [makeExam(11, "Numeric"), makeExam("11", "String")];
    expect(dedupeById(input)).toHaveLength(1);
  });

  it("falls back to _id and slug when id is missing", () => {
    const input = [
      { _id: "abc", title: "By _id" },
      { _id: "abc", title: "By _id duplicate" },
      { slug: "ssc-cgl", title: "By slug" },
      { slug: "ssc-cgl", title: "By slug duplicate" },
    ];
    expect(dedupeById(input).map((item) => item.title)).toEqual([
      "By _id",
      "By slug",
    ]);
  });

  it("keeps entries without any usable key and drops empty entries", () => {
    const input = [
      { title: "No key A" },
      null,
      { title: "No key B" },
      undefined,
    ];
    expect(dedupeById(input).map((item) => item.title)).toEqual([
      "No key A",
      "No key B",
    ]);
  });

  it("accepts a custom key selector and non-array input", () => {
    const input = [
      { examId: "ssc-cgl", id: 1 },
      { examId: "ssc-cgl", id: 2 },
      { examId: "rrb-ntpc", id: 3 },
    ];
    expect(
      dedupeById(input, (item) => item.examId).map((item) => item.id),
    ).toEqual([1, 3]);
    expect(dedupeById(null)).toEqual([]);
  });
});

describe("FeaturedExams", () => {
  it("renders each exam once to assistive tech even when the payload repeats rows", () => {
    renderFeaturedExams([
      makeExam(1, "SSC CGL"),
      makeExam(1, "SSC CGL"),
      makeExam(2, "RRB NTPC"),
    ]);

    expect(screen.getAllByRole("link", { name: /SSC CGL/ })).toHaveLength(1);
    expect(screen.getAllByRole("link", { name: /RRB NTPC/ })).toHaveLength(1);
  });

  it("preserves first-occurrence order and keeps distinct exams with the same title", () => {
    const { container } = renderFeaturedExams([
      makeExam(2, "Same title"),
      makeExam(1, "Same title"),
      makeExam(2, "Same title"),
    ]);

    expect(screen.getAllByRole("link", { name: /Same title/ })).toHaveLength(2);

    // The marquee renders the deduped list twice for its seamless loop.
    expect(
      [...container.querySelectorAll("h3")].map((node) => node.textContent),
    ).toEqual(["Same title", "Same title", "Same title", "Same title"]);
    expect(container.querySelectorAll("a[aria-hidden='true']")).toHaveLength(2);
  });
});

describe("StatsSection", () => {
  const zeroProps = {
    totalActiveLearnersCount: 0,
    totalMockTestsCount: 0,
    totalCategoriesCount: 0,
  };

  it("shows placeholders instead of 0+ while the stats request is pending", () => {
    render(<StatsSection loading {...zeroProps} />);

    expect(screen.getAllByTestId("stat-skeleton")).toHaveLength(3);
    expect(screen.queryByText("0+")).not.toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });

  it("keeps a genuine zero when the stats request has resolved", () => {
    render(<StatsSection loading={false} {...zeroProps} />);

    expect(screen.queryAllByTestId("stat-skeleton")).toHaveLength(0);
    expect(screen.getAllByText("0")).toHaveLength(3);
  });

  it("keeps already-known fallback counts while the stats request is pending", () => {
    const { container } = render(
      <StatsSection
        loading
        totalActiveLearnersCount={0}
        totalMockTestsCount={629}
        totalCategoriesCount={0}
      />,
    );

    // The counter renders the number and the suffix as separate text nodes.
    expect(container.textContent).toContain("629+");
    expect(screen.getAllByTestId("stat-skeleton")).toHaveLength(2);
  });
});
