import { useState, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createPortal } from "react-dom";
import { practiceAPI } from "../../../shared/lib/practiceAPI";
import { toast } from "react-hot-toast";
import { Bookmark, X, Tag, FileText, Check } from "lucide-react";

const SAVE_REASONS = [
  {
    id: "new_concept",
    label: "New Concept",
    icon: "🧠",
    desc: "First time encountering this concept",
  },
  {
    id: "hard_question",
    label: "Hard Question",
    icon: "🔥",
    desc: "Complex problem requiring repeat solving",
  },
  {
    id: "important_pyq",
    label: "Important PYQ",
    icon: "⭐",
    desc: "High probability exam question",
  },
  {
    id: "good_shortcut",
    label: "Good Shortcut",
    icon: "⚡",
    desc: "Exemplary speed trick or formula",
  },
  {
    id: "needs_revision",
    label: "Needs Revision",
    icon: "📖",
    desc: "Schedule for spaced repetition review",
  },
  {
    id: "mistake",
    label: "Mistake Made",
    icon: "❌",
    desc: "Track error pattern for correction",
  },
  {
    id: "favourite",
    label: "Favourite",
    icon: "❤️",
    desc: "Saved for high-value reference",
  },
];

export default function KnowledgeVaultModal({ questionId, isOpen, onClose }) {
  const [selectedReason, setSelectedReason] = useState("needs_revision");
  const [collection, setCollection] = useState("Default");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const dialogRef = useRef(null);
  const queryClient = useQueryClient();

  // Escape-to-close + move focus into the dialog on open, restore it on close.
  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleEsc);

    const prevFocused = document.activeElement;
    dialogRef.current?.focus();

    return () => {
      document.removeEventListener("keydown", handleEsc);
      if (
        prevFocused &&
        typeof prevFocused.focus === "function" &&
        document.contains(prevFocused)
      ) {
        prevFocused.focus();
      }
    };
  }, [isOpen, onClose]);

  const { data: vaultItems } = useQuery({
    queryKey: ["practice-vault-items"],
    queryFn: practiceAPI.getVaultItems,
    staleTime: 30 * 1000,
    retry: 1,
    enabled: isOpen && typeof document !== "undefined",
  });
  const vaultList = Array.isArray(vaultItems)
    ? vaultItems
    : vaultItems?.items || [];

  if (!isOpen || typeof document === "undefined") return null;

  const handleSave = async () => {
    try {
      setSaving(true);
      await practiceAPI.saveToVault({
        questionId,
        saveReason: selectedReason,
        collectionName: collection,
        userNotes: notes,
      });
      await queryClient.refetchQueries({ queryKey: ["practice-vault-items"] });
      toast.success("Question added to Knowledge Vault!");
      onClose();
    } catch {
      toast.error("Failed to save to Knowledge Vault");
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="knowledge-vault-title"
      className="fixed inset-0 z-[99999] flex items-center justify-center p-3 sm:p-4 bg-slate-900/70 backdrop-blur-md overflow-y-auto animate-fade-in"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="bg-white dark:bg-gray-800 w-full max-w-[95vw] sm:max-w-lg rounded-2xl sm:rounded-3xl shadow-2xl border border-slate-100 dark:border-gray-700 overflow-hidden my-auto max-h-[90vh] max-h-[90dvh] overflow-y-auto animate-scale-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 dark:border-gray-700 bg-slate-50/50 dark:bg-gray-900/50">
          <h3
            id="knowledge-vault-title"
            className="font-bold text-slate-900 dark:text-white flex items-center text-base"
          >
            <Bookmark
              className="w-5 h-5 text-indigo-600 dark:text-indigo-400 mr-2"
              aria-hidden="true"
            />{" "}
            Add to Knowledge Vault
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-gray-700"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-gray-300 uppercase tracking-wider mb-2.5">
              Why are you saving this question?
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {SAVE_REASONS.map((reason) => {
                const active = selectedReason === reason.id;
                return (
                  <button
                    key={reason.id}
                    onClick={() => setSelectedReason(reason.id)}
                    className={`flex items-center p-2.5 rounded-xl border text-left transition ${
                      active
                        ? "border-indigo-600 dark:border-indigo-500 bg-indigo-50/60 dark:bg-indigo-900/30 text-indigo-900 dark:text-indigo-200 font-semibold ring-1 ring-indigo-500"
                        : "border-slate-200 dark:border-gray-600 hover:border-slate-300 dark:hover:border-gray-500 text-slate-700 dark:text-gray-300"
                    }`}
                  >
                    <span className="text-xl mr-2">{reason.icon}</span>
                    <span className="text-xs font-medium">{reason.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-gray-300 uppercase tracking-wider mb-1.5 flex items-center">
              <Tag className="w-3.5 h-3.5 mr-1 text-slate-400" /> Collection
              Name
            </label>
            <input
              aria-label="Collection Name"
              type="text"
              value={collection}
              onChange={(e) => setCollection(e.target.value)}
              placeholder="e.g. Hard Quant, Percentage Mastery"
              className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-gray-700 text-slate-900 dark:text-white border border-slate-200 dark:border-gray-600 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div>
            <label
              htmlFor="personal-notes-optional"
              className="block text-xs font-bold text-slate-700 dark:text-gray-300 uppercase tracking-wider mb-1.5 flex items-center"
            >
              <FileText className="w-3.5 h-3.5 mr-1 text-slate-400" /> Personal
              Notes (Optional)
            </label>
            <textarea
              id="personal-notes-optional"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Write your key takeaway or formula reminder..."
              className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-gray-700 text-slate-900 dark:text-white border border-slate-200 dark:border-gray-600 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-gray-300 uppercase tracking-wider mb-1.5">
              Vault ({vaultList.length} saved)
            </label>
            {vaultList.length > 0 ? (
              <div className="space-y-1.5 max-h-32 overflow-y-auto">
                {vaultList.slice(0, 5).map((item, i) => (
                  <div
                    key={item.id ?? item.questionId ?? i}
                    className="text-xs bg-slate-50 dark:bg-gray-700/60 border border-slate-100 dark:border-gray-600 text-slate-700 dark:text-gray-200 rounded-lg px-2.5 py-1.5 truncate"
                    title={item.userNotes || item.collectionName || ""}
                  >
                    {item.collectionName ? `${item.collectionName} · ` : ""}
                    {item.questionId ? `Q${item.questionId}` : "Saved question"}
                    {item.userNotes ? ` — ${item.userNotes}` : ""}
                  </div>
                ))}
                {vaultList.length > 5 && (
                  <p className="text-[10px] text-slate-400 text-center">
                    +{vaultList.length - 5} more in your vault
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-400 bg-slate-50 dark:bg-gray-700/40 border border-dashed border-slate-200 dark:border-gray-600 rounded-xl px-3 py-2.5 text-center">
                Vault is empty — saved questions will appear here.
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end px-6 py-4 bg-slate-50 dark:bg-gray-900/50 border-t border-slate-100 dark:border-gray-700 gap-3">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-600 dark:text-gray-300 hover:text-slate-800 dark:hover:text-white"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="px-5 py-2 bg-indigo-600 text-white rounded-xl text-sm font-semibold hover:bg-indigo-700 transition inline-flex items-center"
          >
            <Check className="w-4 h-4 mr-1.5" /> Save to Vault
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
