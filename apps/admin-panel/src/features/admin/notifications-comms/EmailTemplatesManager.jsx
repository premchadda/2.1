import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import { useState, useEffect, useCallback } from "react";
import { logger } from "@trstprep/shared-config";
import { createPortal } from "react-dom";
import { adminAPI } from "../../../shared/lib/dataService";
import { toast } from "react-hot-toast";
import {
  Mail,
  Plus,
  Edit,
  Trash2,
  Save,
  X,
  Eye,
  Send,
  RefreshCw,
} from "lucide-react";
import { confirmOnce } from "../../../shared/components/common/ConfirmModal";
import sanitizeHtml from "../../../shared/lib/sanitizeHtml";

export default function EmailTemplatesManager() {
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [showPreview, setShowPreview] = useState(null);
  const [formData, setFormData] = useState({
    name: "",
    type: "general",
    subject: "",
    content: "",
    variables: [],
    isActive: true,
  });
  const [testEmail, setTestEmail] = useState("");

  const fetchTemplates = useCallback(async (signal) => {
    try {
      setLoading(true);
      const res = await adminAPI.apiClient.get("/admin/email-templates", {
        signal,
      });
      if (!signal?.aborted) {
        const raw = res.data?.data;
        const list = Array.isArray(raw)
          ? raw
          : Array.isArray(raw?.templates)
            ? raw.templates
            : [];
        setTemplates(list);
      }
    } catch (error) {
      if (signal?.aborted) return;
      logger.error("Error fetching email templates:", error);
      toast.error("Failed to load email templates");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchTemplates(controller.signal);
    return () => controller.abort();
  }, [fetchTemplates]);

  const handleCreate = () => {
    setEditingId("new");
    setFormData({
      name: "",
      type: "general",
      subject: "",
      content: "",
      variables: [],
      isActive: true,
    });
  };

  const handleEdit = (template) => {
    const templateId = template.id || template._id;
    setEditingId(templateId);
    setFormData({
      name: template.name || "",
      type: template.type || "general",
      subject: template.subject || "",
      content: template.content || template.body || template.body_html || "",
      variables: template.variables || [],
      isActive: template.isActive !== false && template.enabled !== false,
    });
  };

  const handleSave = async () => {
    if (saving) return;
    try {
      if (!formData.name || !formData.subject || !formData.content) {
        toast.error("Name, subject, and content are required");
        return;
      }
      setSaving(true);

      // Map frontend field names to backend-expected field names.
      // Backend (admin-email-templates.js) requires: name, type, subject, body.
      // The active flag is stored as `enabled` (not `isActive`).
      const payload = {
        name: formData.name,
        type: formData.type || "general",
        subject: formData.subject,
        body: formData.content,
        variables: formData.variables || [],
        enabled: formData.isActive,
      };

      if (editingId === "new") {
        const res = await adminAPI.apiClient.post(
          "/admin/email-templates",
          payload,
        );
        const newItem = res.data?.data?.template || res.data?.data;
        if (newItem) {
          setTemplates((prev) => [
            ...(Array.isArray(prev) ? prev : []),
            newItem,
          ]);
        }
        toast.success("Template created");
      } else {
        const res = await adminAPI.apiClient.put(
          `/admin/email-templates/${editingId}`,
          payload,
        );
        const updatedItem = res.data?.data?.template || res.data?.data;
        if (updatedItem) {
          setTemplates((prev) =>
            (Array.isArray(prev) ? prev : []).map((t) =>
              (t.id || t._id) === editingId ? updatedItem : t,
            ),
          );
        }
        toast.success("Template updated");
      }
      setEditingId(null);
    } catch (error) {
      logger.error("Error saving template:", error);
      toast.error("Failed to save template");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    const confirmed = await confirmOnce({
      title: "Delete Template",
      message: "Delete this email template?",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await adminAPI.apiClient.delete(`/admin/email-templates/${id}`);
      setTemplates((prev) =>
        (Array.isArray(prev) ? prev : []).filter((t) => (t.id || t._id) !== id),
      );
      toast.success("Template deleted");
    } catch (error) {
      toast.error("Failed to delete template");
    }
  };

  const handleTestSend = async (template) => {
    if (!testEmail) {
      toast.error("Enter a test email address");
      return;
    }
    const templateId = template?.id || template?._id;
    if (!templateId) {
      toast.error("Template ID is required to send a test email");
      return;
    }
    try {
      // Backend route is POST /admin/email-templates/:id/test and expects
      // { to_email, test_data }. The route is parameterized by template ID,
      // not template name.
      await adminAPI.apiClient.post(
        `/admin/email-templates/${templateId}/test`,
        {
          to_email: testEmail,
          test_data: {
            name: "Test User",
            score: "85",
            testName: "Mock Test",
            resetLink: "#",
            examName: "SSC CGL",
            date: "2026-05-01",
          },
        },
      );
      toast.success("Test email sent");
    } catch (error) {
      toast.error("Failed to send test email");
    }
  };

  if (loading) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading email templates"
        className="p-6 space-y-6"
      >
        {/* Header Skeleton */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <div
                aria-hidden="true"
                className="skeleton-enhanced w-7 h-7 rounded-lg"
              />
              <div
                aria-hidden="true"
                className="skeleton-enhanced h-7 w-44 rounded-lg"
              />
            </div>
            <div
              aria-hidden="true"
              className="skeleton-enhanced h-4 w-64 rounded"
            />
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <div
              aria-hidden="true"
              className="skeleton-enhanced h-9 w-44 rounded-lg"
            />
            <div
              aria-hidden="true"
              className="skeleton-enhanced h-9 w-32 rounded-lg"
            />
            <div
              aria-hidden="true"
              className="skeleton-enhanced h-9 w-9 rounded-lg"
            />
          </div>
        </div>

        {/* Templates List Skeleton */}
        <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden divide-y divide-gray-200 dark:divide-gray-700">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div
              key={idx}
              className="p-4 flex items-center justify-between gap-4"
            >
              <div className="flex items-center gap-3 flex-1 min-w-0">
                <div
                  aria-hidden="true"
                  className="skeleton-enhanced w-5 h-5 rounded shrink-0"
                />
                <div className="space-y-1.5 flex-1 min-w-0">
                  <div
                    aria-hidden="true"
                    className="skeleton-enhanced h-4 w-44 rounded"
                  />
                  <div
                    aria-hidden="true"
                    className="skeleton-enhanced h-3.5 w-72 max-w-full rounded"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <div
                  aria-hidden="true"
                  className="skeleton-enhanced h-7 w-7 rounded"
                />
                <div
                  aria-hidden="true"
                  className="skeleton-enhanced h-7 w-7 rounded"
                />
                <div
                  aria-hidden="true"
                  className="skeleton-enhanced h-7 w-7 rounded"
                />
                <div
                  aria-hidden="true"
                  className="skeleton-enhanced h-7 w-7 rounded"
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const safeTemplates = Array.isArray(templates) ? templates : [];
  const templateRows =
    editingId === "new" ? [{ id: "new" }, ...safeTemplates] : safeTemplates;

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
            <Mail className="w-7 h-7 text-indigo-600 dark:text-indigo-400" />
            Email Templates
          </h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
            Manage system transactional email templates
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="email"
            aria-label="Test email address"
            placeholder="Test email address"
            value={testEmail}
            onChange={(e) => setTestEmail(e.target.value)}
            className="min-w-0 max-w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm"
          />
          <button
            onClick={handleCreate}
            className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors text-sm font-medium"
          >
            <Plus className="w-4 h-4" /> New Template
          </button>
          <button
            onClick={() => void fetchTemplates()}
            aria-label="Refresh templates"
            className="p-2 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Templates List */}
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden">
        {templateRows.length === 0 ? (
          <div className="p-6 sm:p-8 text-center text-gray-500">
            <Mail className="w-12 h-12 mx-auto mb-4 opacity-50" />
            <p className="font-medium">No email templates found</p>
            <p className="text-sm">Create your first template to get started</p>
          </div>
        ) : (
          <div className="divide-y divide-gray-200 dark:divide-gray-700">
            {templateRows.map((template) => {
              const templateId = template.id || template._id;
              return (
                <div
                  key={templateId}
                  className="p-4 hover:bg-gray-50 dark:hover:bg-gray-750 transition-colors"
                >
                  {editingId === templateId ? (
                    // Edit Mode
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input
                          type="text"
                          aria-label="Template name"
                          placeholder="Template name"
                          value={formData.name}
                          onChange={(e) =>
                            setFormData((prev) => ({
                              ...prev,
                              name: e.target.value,
                            }))
                          }
                          className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm"
                        />
                        <select
                          aria-label="Type"
                          value={formData.type}
                          onChange={(e) =>
                            setFormData((prev) => ({
                              ...prev,
                              type: e.target.value,
                            }))
                          }
                          className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm"
                        >
                          <option value="general">General</option>
                          <option value="welcome">Welcome</option>
                          <option value="verification">Verification</option>
                          <option value="reset">Password Reset</option>
                          <option value="notification">Notification</option>
                          <option value="payment">Payment</option>
                          <option value="subscription">Subscription</option>
                          <option value="test">Test</option>
                        </select>
                        <input
                          type="text"
                          aria-label="Email subject"
                          placeholder="Email subject"
                          value={formData.subject}
                          onChange={(e) =>
                            setFormData((prev) => ({
                              ...prev,
                              subject: e.target.value,
                            }))
                          }
                          className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm"
                        />
                      </div>
                      <textarea
                        aria-label="Email content (HTML supported)"
                        placeholder="Email content (HTML supported)"
                        value={formData.content}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            content: e.target.value,
                          }))
                        }
                        rows={4}
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm font-mono"
                      />
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <label className="flex items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              checked={formData.isActive}
                              onChange={(e) =>
                                setFormData((prev) => ({
                                  ...prev,
                                  isActive: e.target.checked,
                                }))
                              }
                            />
                            Active
                          </label>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => setEditingId(null)}
                            aria-label="Cancel editing template"
                            className="px-3 py-1.5 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200"
                          >
                            <X className="w-4 h-4" />
                          </button>
                          <button
                            onClick={handleSave}
                            disabled={saving}
                            className="flex items-center gap-1 px-3 py-1.5 bg-green-600 text-white rounded text-sm hover:bg-green-700 disabled:opacity-60 disabled:cursor-not-allowed"
                          >
                            <Save className="w-4 h-4" />{" "}
                            {saving ? "Saving..." : "Save"}
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    // View Mode
                    <div className="flex items-center justify-between">
                      <div className="flex-1">
                        <div className="flex items-center gap-3">
                          <Mail className="w-5 h-5 text-indigo-500" />
                          <div>
                            <h3 className="font-medium text-gray-900 dark:text-white">
                              {template.name}
                            </h3>
                            <p className="text-sm text-gray-500">
                              {template.subject}
                            </p>
                          </div>
                          {template.isActive === false ||
                          template.enabled === false ? (
                            <span className="px-2 py-0.5 bg-gray-100 dark:bg-gray-700 text-gray-500 text-xs rounded">
                              Inactive
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => setShowPreview(templateId)}
                          className="p-1.5 hover:bg-gray-100 dark:hover:bg-gray-600 rounded text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
                          title="Preview"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleTestSend(template)}
                          className="p-1.5 hover:bg-gray-100 dark:hover:bg-gray-600 rounded text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
                          title="Test send"
                        >
                          <Send className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleEdit(template)}
                          className="p-1.5 hover:bg-gray-100 dark:hover:bg-gray-600 rounded text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
                          title="Edit"
                        >
                          <Edit className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleDelete(templateId)}
                          className="p-1.5 hover:bg-gray-100 dark:hover:bg-gray-600 rounded text-red-500 hover:text-red-700"
                          title="Delete"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Preview Modal */}
                  {showPreview === templateId &&
                    typeof document !== "undefined" &&
                    createPortal(
                      <DialogSurface
                        labelledBy="admin-dialog-98-title"
                        onDismiss={() => setShowPreview(null)}
                        closeOnBackdrop
                        className="fixed inset-0 bg-black/60 backdrop-blur-xs z-[9999] flex items-center justify-center p-4 animate-fade-in"
                      >
                        <div
                          className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl max-w-2xl w-full max-h-[80vh] overflow-hidden border border-gray-200 dark:border-gray-700"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="p-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between bg-gray-50/75 dark:bg-gray-800/75">
                            <h3
                              id="admin-dialog-98-title"
                              className="font-bold text-gray-900 dark:text-white"
                            >
                              Preview: {template.name}
                            </h3>
                            <button
                              aria-label="Close dialog"
                              type="button"
                              onClick={() => setShowPreview(null)}
                              className="p-1.5 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition"
                            >
                              <X className="w-5 h-5" />
                            </button>
                          </div>
                          <div className="p-5 overflow-y-auto max-h-[calc(80vh-120px)]">
                            <p className="text-sm font-medium text-gray-500 dark:text-gray-400 mb-3 pb-2 border-b border-gray-100 dark:border-gray-700">
                              Subject:{" "}
                              <span className="text-gray-900 dark:text-white font-semibold">
                                {template.subject}
                              </span>
                            </p>
                            <div
                              className="prose dark:prose-invert max-w-none text-sm"
                              dangerouslySetInnerHTML={{
                                __html: sanitizeHtml(
                                  template.content ||
                                    template.body ||
                                    template.body_html ||
                                    "",
                                ),
                              }}
                            />
                            {template.variables?.length > 0 && (
                              <div className="mt-5 p-3 bg-gray-50 dark:bg-gray-700/50 rounded-xl border border-gray-200 dark:border-gray-600">
                                <p className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">
                                  Available variables:
                                </p>
                                <div className="flex flex-wrap gap-1.5">
                                  {template.variables.map((v) => (
                                    <code
                                      key={v}
                                      className="px-2 py-0.5 bg-indigo-100 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 text-xs rounded-md font-mono"
                                    >
                                      {"{{"}
                                      {v}
                                      {"}}"}
                                    </code>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      </DialogSurface>,
                      document.body,
                    )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
