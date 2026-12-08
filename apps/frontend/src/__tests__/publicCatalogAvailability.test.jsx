import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import Contact from "../pages/public/Contact";
import StudyMaterial from "../pages/study/StudyMaterial";
import {
  getPublicTestimonials,
  getPublishedExamLinks,
} from "../shared/utils/publicCatalog";
import { getChapterResources } from "../pages/study/studyMaterialUtils";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
const catalog = vi.hoisted(() => ({
  getStudyMaterials: vi.fn(),
  getUserAnalytics: vi.fn(),
}));
vi.mock("../shared/lib/api", () => ({ default: api }));
vi.mock("../shared/lib/dataService", () => catalog);
vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: { id: "mock-student" } }),
}));
vi.mock("../shared/components", () => ({
  AnimatedHero: ({ children }) => <div>{children}</div>,
}));

const renderPage = (component) =>
  render(
    <HelmetProvider>
      <MemoryRouter>{component}</MemoryRouter>
    </HelmetProvider>,
  );

describe("published catalog presentation", () => {
  const ssc = {
    id: 1,
    slug: "ssc",
    label: "SSC",
    exams: [{ title: "SSC CGL", isActive: true }],
  };
  const banking = { id: 2, slug: "banking", label: "Banking", exams: [] };
  const clerk = { ...banking, exams: [{ title: "SBI Clerk", isActive: true }] };
  const po = { ...banking, exams: [{ title: "IBPS PO", isActive: true }] };

  beforeEach(() => vi.clearAllMocks());

  it("does not publish category links for empty, deleted, or coming-soon entries", () => {
    expect(
      getPublishedExamLinks([
        ssc,
        banking,
        { ...po, isDeleted: true },
        { ...po, isComingSoon: true },
        { ...ssc, label: "Duplicate" },
      ]),
    ).toEqual([{ id: "ssc", label: "SSC" }]);
    expect(getPublishedExamLinks([ssc, po])).toHaveLength(2);
  });

  it("does not relabel a legacy Bank PO review, or infer PO support from a clerk exam", () => {
    const honest = {
      id: "A",
      role: "SSC CGL Student",
      content: "Useful practice.",
    };
    const claim = { id: "B", role: "Bank PO", content: "Good mocks." };
    const deleted = {
      id: "C",
      role: "Student",
      content: "Retired review.",
      isDeleted: true,
    };
    expect(
      getPublicTestimonials([honest, claim, deleted], [ssc, clerk]),
    ).toEqual([honest]);
    expect(getPublicTestimonials([honest, claim], [ssc, po])).toEqual([
      honest,
      claim,
    ]);
  });

  it("renders the contact form without invented phone, email, or address", async () => {
    api.get.mockResolvedValue({
      data: { success: true, data: { contactEmail: null } },
    });
    renderPage(<Contact />);
    expect(
      await screen.findByText(/use the contact form/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Phone" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/not available/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Send a Message" }),
    ).toBeInTheDocument();
  });

  it("only lists configured contact fields", async () => {
    api.get.mockResolvedValue({
      data: { success: true, data: { contactEmail: "contact@example.test" } },
    });
    renderPage(<Contact />);
    expect(await screen.findByText("contact@example.test")).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Address" }),
    ).not.toBeInTheDocument();
  });

  it("renders real curriculum without waiting for learner analytics", async () => {
    catalog.getStudyMaterials.mockResolvedValue([
      {
        id: 7,
        slug: "general-studies",
        title: "General Studies",
        videos: 0,
        pdf: 0,
        tests: 0,
      },
    ]);
    catalog.getUserAnalytics.mockReturnValue(new Promise(() => {}));
    renderPage(<StudyMaterial />);
    expect(await screen.findByText("General Studies")).toBeInTheDocument();
    expect(
      screen.queryByRole("status", { name: "Loading study materials" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Popular Today")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        /no videos, notes, or tests have been published here yet/i,
      ),
    ).toBeInTheDocument();
  });

  it("does not count stale aggregates or unopenable PDF stubs, but keeps locked and usable PDFs", () => {
    const published = { id: 7, pdfUrl: "/resources/live.pdf" };
    const locked = { id: 8, isLocked: true };
    expect(getChapterResources({ pdfCount: 1 }, "pdf")).toEqual([]);
    expect(
      getChapterResources(
        {
          pdfCount: 4,
          pdfsList: [
            { id: 1 },
            { id: 2, pdfUrl: "/old.pdf", isDeleted: true },
            published,
            locked,
          ],
        },
        "pdf",
      ),
    ).toEqual([published, locked]);
  });
});
