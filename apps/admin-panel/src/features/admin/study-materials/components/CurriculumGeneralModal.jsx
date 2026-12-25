import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import React from "react";
import { createPortal } from "react-dom";
import { Layers, X } from "lucide-react";

const slugifyCurriculumName = (value) =>
  String(value || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export default function CurriculumGeneralModal({
  modalConfig,
  setModalConfig,
  formData,
  setFormData,
  handleSave,
  HIERARCHY_TABS,
  subjects = [],
  parts = [],
  units = [],
  chapters = [],
  topics = [],
  subtopics: _subtopics = [],
  selectedSubject,
  getEntityId,
  slugError = "",
  onSlugBlur,
}) {
  if (!modalConfig || typeof document === "undefined") {
    return null;
  }

  const selectedSubjectId = selectedSubject
    ? String(getEntityId(selectedSubject))
    : "";
  const safeParts = Array.isArray(parts) ? parts : [];
  const safeUnits = Array.isArray(units) ? units : [];
  const safeSubjects = Array.isArray(subjects) ? subjects : [];

  const unitMatchesSubject = (u, subId) => {
    if (!subId) return true;
    const uSub = String(u?.subjectId ?? u?.subject_id ?? u?.subject ?? "");
    if (uSub === subId) return true;
    const partId = String(u?.partId ?? u?.part_id ?? "");
    if (!partId) return false;
    const part = safeParts.find((p) => String(getEntityId(p)) === partId);
    return part
      ? String(part?.subjectId ?? part?.subject_id ?? "") === subId
      : false;
  };

  const chapterSubjects = selectedSubjectId
    ? safeSubjects.filter((s) => String(getEntityId(s)) === selectedSubjectId)
    : safeSubjects;
  const chapterUnits = selectedSubjectId
    ? safeUnits.filter((u) => unitMatchesSubject(u, selectedSubjectId))
    : safeUnits;
  const unitTabParts = formData.parentId
    ? safeParts.filter(
        (p) =>
          String(p?.subjectId ?? p?.subject_id ?? "") ===
          String(formData.parentId),
      )
    : selectedSubjectId
      ? safeParts.filter(
          (p) =>
            String(p?.subjectId ?? p?.subject_id ?? "") === selectedSubjectId,
        )
      : safeParts;

  const blockedSubjectIds = new Set();
  if (modalConfig.tabId === "subjects" && modalConfig.item) {
    const pending = [String(getEntityId(modalConfig.item))];
    for (const id of pending) {
      if (blockedSubjectIds.has(id)) continue;
      blockedSubjectIds.add(id);
      for (const subject of subjects) {
        if (String(subject.parentId ?? subject.parent_id ?? "") === id) {
          pending.push(String(getEntityId(subject)));
        }
      }
    }
  }

  return createPortal(
    <DialogSurface
      labelledBy="admin-dialog-109-title"
      onDismiss={() => setModalConfig(null)}
      className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[9999] p-4 animate-fade-in"
    >
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-2xl max-w-md w-full max-h-[90vh] overflow-y-auto">
        <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50 dark:bg-gray-900">
          <h3
            id="admin-dialog-109-title"
            className="font-bold text-gray-900 dark:text-white capitalize flex items-center gap-2"
          >
            <Layers className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            {modalConfig.item ? "Edit" : "Add"}{" "}
            {modalConfig.tabId === "subjects"
              ? "Subject"
              : HIERARCHY_TABS.find(
                  (t) => t.id === modalConfig.tabId,
                )?.label.slice(0, -1)}
          </h3>
          <button
            aria-label="Close dialog"
            type="button"
            onClick={() => setModalConfig(null)}
            className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:text-gray-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSave} className="p-5 space-y-4">
          {/* Parent Dropdowns based on activeTab */}

          {modalConfig.tabId === "subjects" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium">
                Parent Subject
                <select
                  value={formData.parentId}
                  onChange={(event) =>
                    setFormData((previous) => ({
                      ...previous,
                      parentId: event.target.value,
                    }))
                  }
                  className="mt-1 w-full border rounded-lg px-3 py-2 bg-white dark:bg-gray-800"
                >
                  <option value="">Root subject</option>
                  {subjects
                    .filter(
                      (row) => !blockedSubjectIds.has(String(getEntityId(row))),
                    )
                    .map((row) => (
                      <option key={getEntityId(row)} value={getEntityId(row)}>
                        {row.name || row.title}
                      </option>
                    ))}
                </select>
              </label>
              <label className="text-sm font-medium">
                Subject Color
                <input
                  type="color"
                  value={
                    /^#[0-9a-f]{6}$/i.test(formData.color)
                      ? formData.color
                      : "#667eea"
                  }
                  onChange={(event) =>
                    setFormData((previous) => ({
                      ...previous,
                      color: event.target.value,
                    }))
                  }
                  className="mt-1 block h-10 w-full rounded-lg border bg-white dark:bg-gray-800"
                />
              </label>
            </div>
          )}

          {modalConfig.tabId === "parts" && (
            <div>
              <label
                htmlFor="assign-to-subject"
                className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
              >
                Assign to Subject *
              </label>
              <select
                id="assign-to-subject"
                required
                value={formData.parentId}
                onChange={(e) =>
                  setFormData((f) => ({ ...f, parentId: e.target.value }))
                }
                className="w-full border rounded-lg px-3 py-2 bg-white dark:bg-gray-800"
              >
                <option value="">-- Select Subject --</option>
                {subjects.map((s) => (
                  <option key={getEntityId(s)} value={getEntityId(s)}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {modalConfig.tabId === "units" && (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="assign-to-subject-2"
                  className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                >
                  Assign to Subject *
                </label>
                <select
                  id="assign-to-subject-2"
                  required
                  value={formData.parentId}
                  onChange={(e) =>
                    setFormData((f) => ({
                      ...f,
                      parentId: e.target.value,
                      partId: "",
                    }))
                  }
                  className="w-full border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-2 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                >
                  <option value="">-- Select Subject --</option>
                  {safeSubjects.map((s) => (
                    <option key={getEntityId(s)} value={getEntityId(s)}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              {unitTabParts.length > 0 && (
                <div>
                  <label
                    htmlFor="assign-to-part"
                    className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                  >
                    Part (optional)
                  </label>
                  <select
                    id="assign-to-part"
                    value={formData.partId || ""}
                    onChange={(e) =>
                      setFormData((f) => ({ ...f, partId: e.target.value }))
                    }
                    className="w-full border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-2 bg-white dark:bg-gray-800 text-gray-900 dark:text-white text-sm"
                  >
                    <option value="">
                      -- No Part (Direct under Subject) --
                    </option>
                    {unitTabParts.map((p) => (
                      <option key={getEntityId(p)} value={getEntityId(p)}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {modalConfig.tabId === "chapters" && (
            <div>
              <label
                htmlFor="assign-to-subject-or-unit"
                className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
              >
                Assign to (Subject or Unit) *
              </label>
              <select
                id="assign-to-subject-or-unit"
                required
                value={formData.parentId}
                onChange={(e) =>
                  setFormData((f) => ({ ...f, parentId: e.target.value }))
                }
                className="w-full border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-2 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
              >
                <option value="">-- Select Parent --</option>
                <optgroup label="Directly under Subject">
                  {(chapterSubjects.length > 0
                    ? chapterSubjects
                    : safeSubjects
                  ).map((s) => (
                    <option key={getEntityId(s)} value={getEntityId(s)}>
                      {s.name}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Inside a Unit">
                  {(chapterUnits.length > 0 ? chapterUnits : safeUnits).map(
                    (u) => {
                      const uSubId = String(
                        u?.subjectId ?? u?.subject_id ?? u?.subject ?? "",
                      );
                      const parentSub = safeSubjects.find(
                        (s) => String(getEntityId(s)) === uSubId,
                      );
                      const showSubPrefix =
                        !selectedSubjectId &&
                        safeSubjects.length > 1 &&
                        parentSub?.name;
                      return (
                        <option key={getEntityId(u)} value={getEntityId(u)}>
                          {showSubPrefix
                            ? `${parentSub.name} — ${u.name}`
                            : u.name}
                        </option>
                      );
                    },
                  )}
                </optgroup>
              </select>
            </div>
          )}

          {modalConfig.tabId === "topics" && (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="topic-subject"
                  className="block text-sm font-medium mb-1"
                >
                  Subject
                </label>
                <select
                  id="topic-subject"
                  value={formData.subjectId || ""}
                  onChange={(event) =>
                    setFormData((previous) => ({
                      ...previous,
                      subjectId: event.target.value,
                      parentId: "",
                    }))
                  }
                  className="w-full border rounded-lg px-3 py-2 bg-white dark:bg-gray-800"
                >
                  <option value="">Select a subject</option>
                  {subjects.map((row) => (
                    <option key={getEntityId(row)} value={getEntityId(row)}>
                      {row.name || row.title}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="assign-to-chapter"
                  className="block text-sm font-medium mb-1"
                >
                  Assign to Chapter
                </label>
                <select
                  id="assign-to-chapter"
                  value={formData.parentId}
                  onChange={(event) =>
                    setFormData((previous) => ({
                      ...previous,
                      parentId: event.target.value,
                    }))
                  }
                  className="w-full border rounded-lg px-3 py-2 bg-white dark:bg-gray-800"
                >
                  <option value="">No chapter</option>
                  {chapters.map((chapter) => (
                    <option
                      key={getEntityId(chapter)}
                      value={getEntityId(chapter)}
                    >
                      {chapter.title || chapter.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {modalConfig.tabId === "subtopics" && (
            <div>
              <label
                htmlFor="assign-to-topic"
                className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
              >
                Assign to Topic *
              </label>
              <select
                id="assign-to-topic"
                required
                value={formData.parentId}
                onChange={(e) =>
                  setFormData((f) => ({ ...f, parentId: e.target.value }))
                }
                className="w-full border rounded-lg px-3 py-2 bg-white dark:bg-gray-800"
              >
                <option value="">-- Select Topic --</option>
                {topics.map((t) => (
                  <option key={getEntityId(t)} value={getEntityId(t)}>
                    {t.name || t.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label
              htmlFor="name-title"
              className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
            >
              Name / Title *
            </label>
            <input
              id="name-title"
              required
              type="text"
              value={formData.name}
              onChange={(e) => {
                const nextName = e.target.value;
                setFormData((f) => {
                  const shouldAutoSlug =
                    !modalConfig.item &&
                    (!f.slug || f.slug === slugifyCurriculumName(f.name));
                  return {
                    ...f,
                    name: nextName,
                    slug: shouldAutoSlug
                      ? slugifyCurriculumName(nextName)
                      : f.slug,
                  };
                });
              }}
              className="w-full border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-2 bg-white dark:bg-gray-900 text-gray-900 dark:text-white focus:ring-2 focus:ring-indigo-500 outline-none"
              placeholder="e.g., Fundamentals of Physics"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="slug"
                className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
              >
                Slug *
              </label>
              <input
                id="slug"
                required
                type="text"
                value={formData.slug}
                onChange={(e) =>
                  setFormData((f) => ({ ...f, slug: e.target.value }))
                }
                onBlur={(e) => onSlugBlur?.(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 bg-gray-50 dark:bg-gray-900 text-sm"
              />
              {slugError && (
                <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                  {slugError}
                </p>
              )}
            </div>
            <div>
              <label
                htmlFor="icon-thumbnail-url"
                className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
              >
                Icon / Thumbnail URL
              </label>
              <input
                id="icon-thumbnail-url"
                type="text"
                value={formData.icon}
                onChange={(e) =>
                  setFormData((f) => ({ ...f, icon: e.target.value }))
                }
                className="w-full border rounded-lg px-3 py-2 text-center text-sm"
                placeholder="icon keyword or https://"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="description"
              className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
            >
              Description
            </label>
            <textarea
              id="description"
              value={formData.description}
              onChange={(e) =>
                setFormData((f) => ({
                  ...f,
                  description: e.target.value,
                }))
              }
              className="w-full border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-2 bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm"
              rows={2}
              placeholder="Optional description..."
            />
          </div>

          <div className="grid grid-cols-2 gap-3 items-center">
            <div>
              <label
                htmlFor="curriculum-order"
                className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
              >
                Order
              </label>
              <input
                id="curriculum-order"
                type="number"
                value={formData.order ?? 0}
                onChange={(e) =>
                  setFormData((f) => ({
                    ...f,
                    order: parseInt(e.target.value, 10) || 0,
                  }))
                }
                className="w-full border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-2 bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm font-mono"
              />
            </div>
            <label
              htmlFor="curriculum-active"
              className="flex items-center gap-2 pt-5 cursor-pointer select-none text-sm font-medium text-gray-700 dark:text-gray-300"
            >
              <input
                id="curriculum-active"
                type="checkbox"
                checked={formData.isActive !== false}
                onChange={(e) =>
                  setFormData((f) => ({ ...f, isActive: e.target.checked }))
                }
                className="w-4 h-4 text-indigo-600 border-gray-300 rounded focus:ring-indigo-500"
              />
              <span>Active</span>
            </label>
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-gray-100 mt-6">
            <button
              type="button"
              onClick={() => setModalConfig(null)}
              className="px-5 py-2 text-gray-600 dark:text-gray-400 border rounded-lg font-medium hover:bg-gray-50 dark:hover:bg-gray-700 dark:bg-gray-900 transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 bg-indigo-600 text-white rounded-lg font-medium hover:bg-indigo-700 transition"
            >
              Save
            </button>
          </div>
        </form>
      </div>
    </DialogSurface>,
    document.body,
  );
}
