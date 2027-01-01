import { apiClient } from "./apiClient.js";

// Only these account-independent GETs may be repeated after a session reset.
// The shared client deliberately discards responses from a previous identity;
// do not turn off that guard or retry mutations/protected requests. A fresh,
// bounded retry after the guest /auth/me probe uses the current generation.
const PUBLIC_PYP_PATH =
  /^\/api\/(?:pyps\/categories(?:\/[a-zA-Z0-9_-]+\/exams)?|pyps\/exams\/[a-zA-Z0-9_-]+(?:\/insights)?|previous-year-papers)(?:\?[^#]*)?$/;

export async function getPypCatalogResponse(
  url,
  config = {},
  client = apiClient,
) {
  if (!PUBLIC_PYP_PATH.test(url)) {
    throw new Error("Not a public PYP catalog endpoint");
  }
  try {
    return await client.get(url, config);
  } catch (error) {
    if (
      config.signal?.aborted ||
      error?.code !== "ERR_CANCELED" ||
      error?.message !== "Session changed — request canceled"
    ) {
      throw error;
    }
    // No loop: if a second boundary occurs, report unavailable and let the
    // caller retry explicitly. Ordinary aborts and failures propagate as-is.
    return client.get(url, config);
  }
}

export const pypAPI = {
  getCategories: () =>
    getPypCatalogResponse("/api/pyps/categories").then((r) => r.data?.data),
  getCategoryExams: (catSlug) =>
    getPypCatalogResponse(`/api/pyps/categories/${catSlug}/exams`).then(
      (r) => r.data?.data,
    ),
  getExamPapers: (examSlug, params = {}) => {
    const query = new URLSearchParams();
    if (params.year && params.year !== "all") query.set("year", params.year);
    if (params.tier && params.tier !== "all") query.set("tier", params.tier);
    if (params.page) query.set("page", params.page);
    if (params.limit) query.set("limit", params.limit);
    return getPypCatalogResponse(
      `/api/pyps/exams/${examSlug}?${query.toString()}`,
    ).then((r) => r.data?.data);
  },
  getExamInsights: (examSlug) =>
    getPypCatalogResponse(`/api/pyps/exams/${examSlug}/insights`).then(
      (r) => r.data?.data,
    ),
};

export const getPypCategories = async () => {
  const response = await getPypCatalogResponse("/api/pyps/categories");
  return response.data;
};

export const getPypCategoryExams = async (catSlug) => {
  const response = await getPypCatalogResponse(
    `/api/pyps/categories/${catSlug}/exams`,
  );
  return response.data;
};

export const getPypExamPapers = async (examSlug, params = {}) => {
  const query = new URLSearchParams();
  if (params.year && params.year !== "all") query.set("year", params.year);
  if (params.tier && params.tier !== "all") query.set("tier", params.tier);
  if (params.page) query.set("page", params.page);
  if (params.limit) query.set("limit", params.limit);
  const response = await getPypCatalogResponse(
    `/api/pyps/exams/${examSlug}?${query.toString()}`,
  );
  return response.data;
};

export const getPypExamInsights = async (examSlug) => {
  const response = await getPypCatalogResponse(
    `/api/pyps/exams/${examSlug}/insights`,
  );
  return response.data;
};
