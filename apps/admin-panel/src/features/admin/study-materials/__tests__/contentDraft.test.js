import { expect, it } from "vitest";
import { serializeContentDraft } from "../components/contentDraft";

it("serializes only video fields and leaves an existing stream key alone", () => {
  expect(
    serializeContentDraft("videos", {
      title: " Lesson ",
      studyMaterialId: "7",
      chapterId: "9",
      videoUrl: "/assets/lesson.mp4",
      duration: "25",
      fortspyId: " stream ",
      testId: "99",
      pages: 12,
    }).payload,
  ).toEqual({
    title: "Lesson",
    description: "",
    studyMaterialId: "7",
    chapterId: "9",
    topicId: null,
    videoUrl: "/assets/lesson.mp4",
    thumbnail: "",
    duration: 25,
    isPro: false,
    fortspyId: "stream",
    isEncrypted: false,
  });
});

it("validates file references and numeric values before submission", () => {
  const draft = {
    title: "PDF",
    studyMaterialId: "7",
    pdfUrl: "/assets/file.pdf",
  };
  expect(serializeContentDraft("pdfs", { ...draft, pages: -1 }).error).toMatch(
    /whole numbers/,
  );
  expect(
    serializeContentDraft("pdfs", { ...draft, pdfUrl: "javascript:alert(1)" })
      .error,
  ).toMatch(/valid PDF URL/);
  expect(
    serializeContentDraft("pdfs", { ...draft, pages: 10 }, { creating: true })
      .payload,
  ).toMatchObject({
    slug: "pdf",
    pages: 10,
    studyMaterialId: "7",
  });
});
