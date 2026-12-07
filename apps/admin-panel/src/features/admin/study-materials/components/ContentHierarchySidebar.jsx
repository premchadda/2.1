import { Book, ChevronRight } from "lucide-react";
import { FormSelect } from "../../../../shared/components/common/FormField";

export default function ContentHierarchySidebar({
  subjects = [],
  studyMaterials = [],
  selectedSubjectId = "",
  selectedMaterialId = "",
  onSubjectChange,
  onMaterialChange,
  selectedContext,
  selectedChapterId = "",
  setSelectedChapterId = () => {},
  selectedTopicId = "",
  setSelectedTopicId = () => {},
  chapters = [],
  sidebarTopics = [],
  sidebarTopicsLoading = false,
  filteredContent = [],
}) {
  const safeChapters = Array.isArray(chapters) ? chapters : [];
  const safeSidebarTopics = Array.isArray(sidebarTopics) ? sidebarTopics : [];
  const safeFilteredContent = Array.isArray(filteredContent)
    ? filteredContent
    : [];

  const toOptions = (rows) =>
    rows.map((record) => {
      const inactive = record.isActive === false || record.is_active === false;
      const label = record.title || record.name || "Untitled";
      return {
        value: record.id,
        label: inactive ? `${label} (Inactive)` : label,
      };
    });
  const selectedChapter = safeChapters.find(
    (c) => String(c?._id || c?.id) === selectedChapterId,
  );
  const selectedTopic = safeSidebarTopics.find(
    (t) => String(t?._id || t?.id) === selectedTopicId,
  );

  return (
    <div className="xl:w-80 flex flex-col gap-6">
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-5">
        <h3 className="text-sm font-bold text-gray-800 dark:text-gray-200 mb-4 flex items-center gap-2">
          <Book className="w-4 h-4 text-indigo-500" />
          Content Context
        </h3>

        <div className="mb-3">
          <FormSelect
            label="Subject"
            value={selectedSubjectId}
            onChange={(event) => onSubjectChange(event.target.value)}
            options={toOptions(subjects)}
            placeholder="All subjects"
          />
        </div>

        <div className="mb-3">
          <FormSelect
            label="Study material scope"
            value={selectedMaterialId}
            onChange={(event) => onMaterialChange(event.target.value)}
            options={toOptions(studyMaterials)}
            placeholder="All study materials"
          />
        </div>

        <div className="mb-3">
          <label className="block text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1.5">
            Chapter
            {!selectedContext && (
              <span className="ml-1 text-gray-400 dark:text-gray-500 font-normal normal-case">
                (pick a context first)
              </span>
            )}
          </label>
          <FormSelect
            value={selectedChapterId}
            onChange={(e) => setSelectedChapterId(e.target.value)}
            options={safeChapters.map((c) => ({
              value: String(c?._id || c?.id),
              label: c?.title || c?.name,
            }))}
            placeholder="— All Chapters —"
            disabled={!selectedContext}
          />
          {selectedContext && safeChapters.length === 0 && (
            <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
              No chapters available.
            </p>
          )}
        </div>

        <div>
          <label className="block text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1.5">
            Topic
            {!selectedChapterId && (
              <span className="ml-1 text-gray-400 dark:text-gray-500 font-normal normal-case">
                (pick chapter first)
              </span>
            )}
          </label>
          {sidebarTopicsLoading ? (
            <div
              role="status"
              aria-busy="true"
              aria-label="Loading topics"
              className="w-full h-[38px] px-3 border border-gray-200 dark:border-gray-700 rounded-lg bg-gray-50 dark:bg-gray-900/60 flex items-center justify-between gap-2"
            >
              <div
                className="skeleton-enhanced h-3.5 w-32 rounded"
                aria-hidden="true"
              />
              <div
                className="skeleton-enhanced w-3.5 h-3.5 rounded shrink-0"
                aria-hidden="true"
              />
            </div>
          ) : (
            <FormSelect
              value={selectedTopicId}
              onChange={(e) => setSelectedTopicId(e.target.value)}
              options={safeSidebarTopics.map((t) => ({
                value: String(t?._id || t?.id),
                label: t?.title || t?.name,
              }))}
              placeholder="— All Topics —"
              disabled={!selectedChapterId}
            />
          )}
          {selectedChapterId &&
            !sidebarTopicsLoading &&
            safeSidebarTopics.length === 0 && (
              <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
                No topics in this chapter.
              </p>
            )}
        </div>
      </div>

      <div className="bg-gradient-to-br from-indigo-50 to-blue-50 dark:from-indigo-900/30 dark:to-blue-900/30 rounded-xl border border-indigo-100 dark:border-indigo-800 p-4">
        <h4 className="font-semibold text-indigo-900 dark:text-indigo-300 mb-2 text-xs uppercase tracking-wider">
          Active Filter
        </h4>
        <div className="flex flex-col gap-1 text-sm text-indigo-700 dark:text-indigo-400">
          <div className="flex items-center gap-1 flex-wrap">
            <span className="font-semibold">
              {selectedContext
                ? selectedContext.title || selectedContext.name
                : "All content"}
            </span>
            {selectedChapter && (
              <>
                <ChevronRight className="w-3 h-3 opacity-50" />
                <span className="font-semibold">
                  {selectedChapter.title || selectedChapter.name}
                </span>
              </>
            )}
            {selectedTopic && (
              <>
                <ChevronRight className="w-3 h-3 opacity-50" />
                <span className="font-semibold text-indigo-500 dark:text-indigo-300">
                  {selectedTopic.title || selectedTopic.name}
                </span>
              </>
            )}
          </div>
        </div>
        <p className="text-xs text-indigo-400 dark:text-indigo-500 mt-2">
          {safeFilteredContent.length} item
          {safeFilteredContent.length !== 1 ? "s" : ""} found
        </p>
      </div>
    </div>
  );
}
