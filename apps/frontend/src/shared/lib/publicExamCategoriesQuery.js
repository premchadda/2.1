import { getExamCategories } from "./dataService";

export const publicExamCategoriesQuery = {
  queryKey: ["public-exam-categories"],
  queryFn: () => getExamCategories({ retries: 1 }),
  staleTime: 10 * 60 * 1000,
  retry: 1,
};
