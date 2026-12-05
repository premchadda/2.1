const text = (value) => String(value ?? "").trim();
const isNaturalNumber = (value) =>
  Number.isSafeInteger(Number(value)) && Number(value) >= 0;

function isResourceUrl(value) {
  if (/^\/(?![/\\])/.test(value) || /^\.\//.test(value)) return true;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && Boolean(url.hostname);
  } catch {
    return false;
  }
}

export const toContentSlug = (value) =>
  text(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export function serializeContentDraft(type, draft, { creating = false } = {}) {
  const title = text(draft.title);
  const description = text(draft.description);
  const materialId = draft.studyMaterialId || null;
  const subjectId = draft.subjectId || null;
  const references = {
    studyMaterialId: materialId,
    ...(subjectId ? { subjectId } : {}),
    chapterId: draft.chapterId || null,
    topicId: draft.topicId || null,
  };
  const optionalStatusAndOrder = {
    ...(draft.isActive !== undefined
      ? { isActive: Boolean(draft.isActive) }
      : {}),
    ...(draft.order !== undefined && text(draft.order) !== ""
      ? { order: Number(draft.order) }
      : {}),
  };
  const slug = creating
    ? { slug: text(draft.slug) || toContentSlug(title) }
    : {};
  const base = { title, description, ...slug };
  const media = {
    ...base,
    ...references,
    isPro: Boolean(draft.isPro),
    ...optionalStatusAndOrder,
  };

  if (type === "videos" || type === "pdfs") {
    const video = type === "videos";
    const url = text(video ? draft.videoUrl : draft.pdfUrl);
    if (!title || (creating && (!(materialId || subjectId) || !url))) {
      return {
        error: `Study Material (or Subject), Title and ${video ? "Video" : "PDF"} URL are required`,
      };
    }
    if (url && !isResourceUrl(url)) {
      return { error: `Enter a valid ${video ? "video" : "PDF"} URL` };
    }
    if (
      draft.order !== undefined &&
      text(draft.order) !== "" &&
      !isNaturalNumber(draft.order)
    ) {
      return { error: "Order must be a non-negative whole number" };
    }
    if (video) {
      const thumbnail = text(draft.thumbnail);
      const duration = Number(draft.duration ?? 0);
      const fortspyKey = text(draft.fortspyKey);
      if (thumbnail && !isResourceUrl(thumbnail)) {
        return { error: "Enter a valid thumbnail URL" };
      }
      if (!Number.isFinite(duration) || duration < 0) {
        return { error: "Duration must be a non-negative number" };
      }
      return {
        payload: {
          ...media,
          videoUrl: url,
          thumbnail,
          duration,
          fortspyId: text(draft.fortspyId) || null,
          ...(creating || fortspyKey ? { fortspyKey: fortspyKey || null } : {}),
          isEncrypted: Boolean(draft.isEncrypted),
        },
      };
    }
    if (
      !isNaturalNumber(draft.fileSize ?? 0) ||
      !isNaturalNumber(draft.pages ?? 0)
    ) {
      return {
        error: "File size and page count must be non-negative whole numbers",
      };
    }
    return {
      payload: {
        ...media,
        pdfUrl: url,
        fileSize: Number(draft.fileSize ?? 0),
        pages: Number(draft.pages ?? 0),
      },
    };
  }

  if (type === "tests") {
    if (
      creating
        ? !(materialId || subjectId) || !draft.testId
        : !draft.testId && !title
    ) {
      return {
        error: creating
          ? "Study Material (or Subject) and Test are required"
          : "Please select a test or enter a title",
      };
    }
    return {
      payload: {
        ...(!creating && base),
        ...references,
        testId: draft.testId || null,
        testType: draft.testType || "practice",
        ...(draft.isPro !== undefined ? { isPro: Boolean(draft.isPro) } : {}),
        ...optionalStatusAndOrder,
      },
    };
  }

  if (type === "notes") {
    if (!title) return { error: "Title is required" };
    const order = Number(draft.order ?? 0);
    if (!Number.isSafeInteger(order))
      return { error: "Order must be a whole number" };
    return {
      payload: {
        ...base,
        name: (creating ? text(draft.name) : "") || title,
        icon: text(draft.icon) || "book-open",
        order,
        ...(subjectId ? { subjectId, subject_id: subjectId } : {}),
        ...(draft.chapterId ? { chapterId: draft.chapterId } : {}),
        ...(draft.topicId ? { topicId: draft.topicId } : {}),
        ...(draft.content !== undefined ? { content: draft.content } : {}),
        ...(draft.htmlContent !== undefined
          ? { htmlContent: draft.htmlContent }
          : draft.content !== undefined
            ? { htmlContent: draft.content }
            : {}),
        ...(draft.isPro !== undefined ? { isPro: Boolean(draft.isPro) } : {}),
        ...(draft.isActive !== undefined
          ? { isActive: Boolean(draft.isActive) }
          : {}),
      },
    };
  }

  return { error: "Invalid content type" };
}
