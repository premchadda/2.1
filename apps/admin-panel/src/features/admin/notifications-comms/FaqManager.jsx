import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import { useState, useEffect, useRef } from "react";
import { logger } from "@trstprep/shared-config";
import { createPortal } from "react-dom";
import {
  Plus,
  Edit,
  Trash2,
  X,
  Save,
  HelpCircle,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { adminAPI } from "../../../shared/lib/dataService.js";
import { toast } from "react-hot-toast";
import { confirmOnce } from "../../../shared/components/common/ConfirmModal";

export default function FaqManager() {
  const [faqs, setFaqs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [expandedId, setExpandedId] = useState(null);

  const [formData, setFormData] = useState({
    question: "",
    answer: "",
    category: "general",
    isActive: true,
    order: 0,
  });

  useEffect(() => {
    fetchFaqs();
  }, []);

  const fetchFaqs = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const response = await adminAPI.getFaqs();
      if (response.data.success) {
        setFaqs(response.data.data || []);
      } else {
        throw new Error(response.data.message || "Failed to fetch FAQs");
      }
    } catch (error) {
      logger.error("Failed to fetch FAQs:", error);
      setLoadError(error.message || "Failed to fetch FAQs");
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);

    try {
      const orderVal = Number(formData.order) || 0;
      const payload = {
        ...formData,
        order: orderVal,
        sortOrder: orderVal,
        sort_order: orderVal,
        is_active: !!formData.isActive,
      };
      let response;
      if (editingId) {
        response = await adminAPI.updateFaq(editingId, payload);
      } else {
        response = await adminAPI.createFaq(payload);
      }

      if (response.data?.success) {
        fetchFaqs();
        resetForm();
        toast.success(editingId ? "FAQ updated!" : "FAQ created!");
      } else {
        toast.error(response.data?.message || "Failed to save FAQ");
      }
    } catch (error) {
      logger.error("Failed to save FAQ:", error);
      toast.error("Failed to save FAQ");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleEdit = (faq) => {
    setFormData({
      question: faq.question || "",
      answer: faq.answer || "",
      category: faq.category || "general",
      isActive:
        faq.isActive !== undefined
          ? faq.isActive
          : faq.is_active !== undefined
            ? faq.is_active
            : true,
      order: faq.sortOrder ?? faq.sort_order ?? faq.order ?? 0,
    });
    setEditingId(faq.id || faq._id);
    setShowForm(true);
  };

  const handleDelete = async (id) => {
    const confirmed = await confirmOnce({
      title: "Delete FAQ",
      message: "Are you sure you want to delete this FAQ?",
      danger: true,
    });
    if (!confirmed) return;

    try {
      const response = await adminAPI.deleteFaq(id);
      if (response.data?.success) {
        toast.success("FAQ deleted!");
        fetchFaqs();
      }
    } catch (error) {
      logger.error("Failed to delete FAQ:", error);
      toast.error("Failed to delete FAQ");
    }
  };

  const resetForm = () => {
    setFormData({
      question: "",
      answer: "",
      category: "general",
      isActive: true,
      order: 0,
    });
    setEditingId(null);
    setShowForm(false);
  };

  const closeForm = () => {
    if (!savingRef.current) resetForm();
  };

  const categories = [
    { value: "general", label: "General" },
    { value: "payments", label: "Payments & Pricing" },
    { value: "tests", label: "Tests & Practice" },
    { value: "account", label: "Account & Profile" },
    { value: "technical", label: "Technical" },
  ];

  const groupedFaqs = categories.reduce((acc, cat) => {
    acc[cat.value] = faqs.filter(
      (f) =>
        String(f.category || "general").toLowerCase() ===
        String(cat.value).toLowerCase(),
    );
    return acc;
  }, {});

  if (loading) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading FAQs"
        className="p-3 sm:p-4"
      >
        <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4 mb-6">
          <div className="space-y-2">
            <div
              aria-hidden="true"
              className="skeleton-enhanced h-7 w-40 rounded-lg"
            />
            <div
              aria-hidden="true"
              className="skeleton-enhanced h-4 w-56 rounded"
            />
          </div>
          <div
            aria-hidden="true"
            className="skeleton-enhanced h-10 w-28 rounded-lg"
          />
        </div>

        {/* Stats Skeleton */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className="bg-white dark:bg-gray-800 p-4 rounded-xl shadow-sm border dark:border-gray-700 space-y-2"
            >
              <div
                aria-hidden="true"
                className="skeleton-enhanced h-7 w-14 rounded-md"
              />
              <div
                aria-hidden="true"
                className="skeleton-enhanced h-3.5 w-24 rounded"
              />
            </div>
          ))}
        </div>

        {/* FAQ Category Groups Skeleton */}
        <div className="space-y-6">
          {Array.from({ length: 2 }).map((_, catIdx) => (
            <div key={catIdx}>
              <div
                aria-hidden="true"
                className="skeleton-enhanced h-5 w-36 rounded mb-3"
              />
              <div className="space-y-2">
                {Array.from({ length: 3 }).map((__, rowIdx) => (
                  <div
                    key={rowIdx}
                    className="bg-white dark:bg-gray-800 rounded-lg border dark:border-gray-700 p-4 flex items-center justify-between gap-4"
                  >
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                      <div
                        aria-hidden="true"
                        className="skeleton-enhanced h-6 w-14 rounded shrink-0"
                      />
                      <div
                        aria-hidden="true"
                        className="skeleton-enhanced h-4 w-3/4 max-w-md rounded"
                      />
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <div
                        aria-hidden="true"
                        className="skeleton-enhanced h-6 w-6 rounded"
                      />
                      <div
                        aria-hidden="true"
                        className="skeleton-enhanced h-6 w-6 rounded"
                      />
                      <div
                        aria-hidden="true"
                        className="skeleton-enhanced h-5 w-5 rounded"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="p-4">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
          FAQ Management
        </h1>
        <div
          role="alert"
          className="mt-4 text-center p-8 bg-white dark:bg-gray-800 rounded-xl"
        >
          <p>{loadError}</p>
          <button
            className="mt-3 text-indigo-600 underline"
            onClick={fetchFaqs}
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="p-3 sm:p-4">
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
            FAQ Manager
          </h1>
          <p className="text-gray-600 dark:text-gray-400">
            Manage frequently asked questions
          </p>
        </div>
        <button
          onClick={() => setShowForm(true)}
          className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
        >
          <Plus className="w-5 h-5" />
          Add FAQ
        </button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <div className="bg-white dark:bg-gray-800 p-4 rounded-xl shadow-sm border">
          <p className="text-2xl font-bold text-gray-900 dark:text-white">
            {faqs.length}
          </p>
          <p className="text-sm text-gray-500 dark:text-gray-400">Total FAQs</p>
        </div>
        <div className="bg-white dark:bg-gray-800 p-4 rounded-xl shadow-sm border">
          <p className="text-2xl font-bold text-green-600 dark:text-green-400">
            {faqs.filter((f) => f.isActive).length}
          </p>
          <p className="text-sm text-gray-500 dark:text-gray-400">Active</p>
        </div>
        <div className="bg-white dark:bg-gray-800 p-4 rounded-xl shadow-sm border">
          <p className="text-2xl font-bold text-gray-400 dark:text-gray-500">
            {faqs.filter((f) => !f.isActive).length}
          </p>
          <p className="text-sm text-gray-500 dark:text-gray-400">Inactive</p>
        </div>
      </div>

      {/* FAQs by Category */}
      {categories.map(
        (category) =>
          groupedFaqs[category.value]?.length > 0 && (
            <div key={category.value} className="mb-6">
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-3">
                {category.label}
              </h2>
              <div className="space-y-2">
                {groupedFaqs[category.value].map((faq) => {
                  const faqId = faq.id || faq._id;
                  return (
                    <div
                      key={faqId}
                      className="bg-white dark:bg-gray-800 rounded-lg border overflow-hidden"
                    >
                      <div className="w-full p-4 flex items-center justify-between gap-3 hover:bg-gray-50 dark:hover:bg-gray-700 dark:bg-gray-900">
                        <button
                          type="button"
                          aria-expanded={expandedId === faqId}
                          onClick={() =>
                            setExpandedId(expandedId === faqId ? null : faqId)
                          }
                          className="flex-1 min-w-0 flex items-center gap-3 text-left"
                        >
                          <span
                            className={`px-2 py-1 text-xs rounded shrink-0 ${faq.isActive ? "bg-green-100 text-green-700 dark:text-green-400" : "bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400"}`}
                          >
                            {faq.isActive ? "Active" : "Inactive"}
                          </span>
                          <span className="font-medium text-gray-900 dark:text-white">
                            {faq.question}
                          </span>
                        </button>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            aria-label={`Edit FAQ: ${faq.question}`}
                            onClick={() => handleEdit(faq)}
                            className="p-1 text-gray-400 dark:text-gray-500 hover:text-indigo-600 dark:text-indigo-400 transition-colors cursor-pointer"
                            title="Edit FAQ"
                          >
                            <Edit className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete FAQ: ${faq.question}`}
                            onClick={() => handleDelete(faqId)}
                            className="p-1 text-gray-400 dark:text-gray-500 hover:text-red-600 dark:text-red-400 transition-colors cursor-pointer"
                            title="Delete FAQ"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            aria-label={
                              expandedId === faqId
                                ? `Collapse FAQ: ${faq.question}`
                                : `Expand FAQ: ${faq.question}`
                            }
                            aria-expanded={expandedId === faqId}
                            onClick={() =>
                              setExpandedId(expandedId === faqId ? null : faqId)
                            }
                            className="p-0.5 text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
                          >
                            {expandedId === faqId ? (
                              <ChevronUp className="w-5 h-5" />
                            ) : (
                              <ChevronDown className="w-5 h-5" />
                            )}
                          </button>
                        </div>
                      </div>
                      {expandedId === faqId && (
                        <div className="px-4 pb-4 pt-0 border-t bg-gray-50 dark:bg-gray-900">
                          <p className="text-gray-600 dark:text-gray-400 mt-3">
                            {faq.answer}
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ),
      )}

      {faqs.length === 0 && (
        <div className="text-center py-8 bg-white dark:bg-gray-800 rounded-xl">
          <HelpCircle className="w-12 h-12 text-gray-300 mx-auto mb-4" />
          <p className="text-gray-500 dark:text-gray-400">No FAQs found</p>
        </div>
      )}

      {/* Form Modal */}
      {showForm &&
        typeof document !== "undefined" &&
        createPortal(
          <DialogSurface
            labelledBy="admin-dialog-99-title"
            onDismiss={closeForm}
            dismissDisabled={saving}
            aria-busy={saving}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[9999] p-4 animate-fade-in"
          >
            <div className="bg-white dark:bg-gray-800 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-2xl border border-gray-200 dark:border-gray-700">
              <div className="p-5 sm:p-6">
                <div className="flex justify-between items-center mb-5 border-b border-gray-100 dark:border-gray-700 pb-3">
                  <h2
                    id="admin-dialog-99-title"
                    className="text-xl font-bold text-gray-900 dark:text-white"
                  >
                    {editingId ? "Edit FAQ" : "Add New FAQ"}
                  </h2>
                  <button
                    aria-label="Close dialog"
                    type="button"
                    onClick={closeForm}
                    disabled={saving}
                    className="p-1.5 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <form onSubmit={handleSubmit}>
                  <fieldset disabled={saving} className="space-y-4">
                    <div>
                      <label
                        htmlFor="question"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Question *
                      </label>
                      <input
                        id="question"
                        type="text"
                        required
                        value={formData.question}
                        onChange={(e) =>
                          setFormData({ ...formData, question: e.target.value })
                        }
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white"
                        placeholder="e.g., How do I start a test?"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="category"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Category
                      </label>
                      <select
                        id="category"
                        value={formData.category}
                        onChange={(e) =>
                          setFormData({ ...formData, category: e.target.value })
                        }
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white"
                      >
                        <option value="general">General</option>
                        <option value="account">Account</option>
                        <option value="tests">Tests & Quizzes</option>
                        <option value="payments">Payments & Billing</option>
                        <option value="technical">Technical Issues</option>
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="answer"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Answer *
                      </label>
                      <textarea
                        id="answer"
                        required
                        rows={4}
                        value={formData.answer}
                        onChange={(e) =>
                          setFormData({ ...formData, answer: e.target.value })
                        }
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white"
                        placeholder="Provide a helpful answer..."
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="display-order"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Display Order
                      </label>
                      <input
                        id="display-order"
                        type="number"
                        value={formData.order}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            order: parseInt(e.target.value) || 0,
                          })
                        }
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white"
                      />
                    </div>

                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData.isActive}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            isActive: e.target.checked,
                          })
                        }
                        className="w-4 h-4 text-indigo-600 rounded"
                      />
                      <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        Active
                      </span>
                    </label>

                    <div className="flex gap-3 pt-4 border-t border-gray-100 dark:border-gray-700">
                      <button
                        type="button"
                        onClick={closeForm}
                        disabled={saving}
                        className="flex-1 px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 text-sm font-semibold text-gray-700 dark:text-gray-300 transition"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="flex-1 flex items-center justify-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 text-sm font-semibold shadow-md shadow-indigo-500/20 transition"
                      >
                        <Save className="w-4 h-4" />
                        {saving ? "Saving…" : editingId ? "Update" : "Create"}
                      </button>
                    </div>
                  </fieldset>
                </form>
              </div>
            </div>
          </DialogSurface>,
          document.body,
        )}
    </div>
  );
}
