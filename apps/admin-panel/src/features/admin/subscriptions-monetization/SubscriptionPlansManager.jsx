import { startVisiblePolling } from "../../../shared/hooks/visiblePolling.js";
import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import { useState, useEffect } from "react";
import { logger } from "@trstprep/shared-config";
import { createPortal } from "react-dom";
import { Plus, Edit2, Trash2, Check, X, Save, Star } from "lucide-react";
import { apiClient } from "../../../shared/lib/dataService.js";
import { toast } from "react-hot-toast";
import { confirmOnce } from "../../../shared/components/common/ConfirmModal";

export default function SubscriptionPlansManager() {
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingPlan, setEditingPlan] = useState(null);
  const [formData, setFormData] = useState({
    id: "",
    name: "",
    price: 0,
    originalPrice: null,
    period: "/month",
    features: [],
    buttonText: "Get Started",
    buttonClass: "bg-gradient-to-r from-brand-start to-brand-end text-white",
    popular: false,
    isActive: true,
    badge: "",
    savings: "",
  });

  const [newFeature, setNewFeature] = useState({ text: "", included: true });

  useEffect(() => {
    fetchPlans();

    // Auto-update plans in the background every 60 seconds
    return startVisiblePolling(() => fetchPlans(true), 60000);
  }, []);

  const fetchPlans = async (isBackground = false) => {
    try {
      if (!isBackground) setLoading(true);
      const response = await apiClient.get("/admin/subscription-plans", {
        params: { includeInactive: true },
      });
      if (response.data?.success) {
        setPlans(response.data.data);
      }
    } catch (error) {
      logger.error("Failed to fetch plans:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.name?.trim()) {
      toast.error("Plan name is required");
      return;
    }
    if (!formData.id?.trim()) {
      toast.error("Plan ID is required");
      return;
    }
    if (Number(formData.price) < 0) {
      toast.error("Price cannot be negative");
      return;
    }
    try {
      const dedupedFeatures = [];
      const seen = new Set();
      for (const f of formData.features || []) {
        const key = (typeof f === "string" ? f : f.text || "")
          .toLowerCase()
          .trim();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        dedupedFeatures.push(
          typeof f === "string"
            ? { text: f, included: true }
            : { text: String(f.text || "").trim(), included: !!f.included },
        );
      }
      const payload = {
        ...formData,
        features: dedupedFeatures,
        planId: formData.planId || formData.id,
        popular: formData.isPopular ?? formData.popular,
        isActive: formData.isActive !== false,
        period: formData.duration ?? formData.period,
      };
      if (editingPlan) {
        const planId = editingPlan.id || editingPlan._id || editingPlan.planId;
        await apiClient.put(`/admin/subscription-plans/${planId}`, payload);
        toast.success("Plan updated successfully");
      } else {
        await apiClient.post("/admin/subscription-plans", payload);
        toast.success("Plan created successfully");
      }
      fetchPlans();
      resetForm();
    } catch (error) {
      logger.error("Failed to save plan:", error);
      toast.error("Failed to save plan");
    }
  };

  const handleDelete = async (id) => {
    const confirmed = await confirmOnce({
      title: "Delete Subscription Plan",
      message: "Are you sure you want to delete this plan?",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await apiClient.delete(`/admin/subscription-plans/${id}`);
      toast.success("Plan deleted successfully");
      fetchPlans();
    } catch (error) {
      logger.error("Failed to delete plan:", error);
      toast.error("Failed to delete plan");
    }
  };

  const parseFeatures = (rawFeatures) => {
    if (Array.isArray(rawFeatures)) return rawFeatures;
    if (typeof rawFeatures === "string") {
      try {
        const parsed = JSON.parse(rawFeatures || "[]");
        return Array.isArray(parsed) ? parsed : [];
      } catch (err) {
        logger.error("Failed to parse plan features:", err);
        return [];
      }
    }
    return [];
  };

  const handleEdit = (plan) => {
    setEditingPlan(plan);
    setFormData({
      id: plan.id || plan.planId || plan.plan_id || "",
      name: plan.name || plan.title || "",
      price: plan.price ?? 0,
      originalPrice: plan.originalPrice ?? plan.original_price ?? null,
      period: plan.period || plan.duration || "/month",
      features: parseFeatures(plan.features),
      buttonText: plan.buttonText || plan.button_text || "Get Started",
      buttonClass:
        plan.buttonClass ||
        plan.button_class ||
        "bg-gradient-to-r from-brand-start to-brand-end text-white",
      popular: plan.popular ?? plan.is_popular ?? plan.isPopular ?? false,
      isActive: plan.isActive ?? plan.is_active ?? plan.active ?? true,
      badge: plan.badge || "",
      savings: plan.savings || "",
    });
    setShowForm(true);
  };

  const resetForm = () => {
    setEditingPlan(null);
    setFormData({
      id: "",
      name: "",
      price: 0,
      originalPrice: null,
      period: "/month",
      features: [],
      buttonText: "Get Started",
      buttonClass: "bg-gradient-to-r from-brand-start to-brand-end text-white",
      popular: false,
      isActive: true,
      badge: "",
      savings: "",
    });
    setShowForm(false);
  };

  const addFeature = () => {
    const text = String(newFeature.text || "").trim();
    if (!text) return;
    if (
      formData.features.some(
        (f) =>
          (typeof f === "string" ? f : f.text)?.toLowerCase() ===
          text.toLowerCase(),
      )
    ) {
      toast.error("Feature already added");
      return;
    }
    if (text.length > 120) {
      toast.error("Feature text too long (max 120 chars)");
      return;
    }
    setFormData({
      ...formData,
      features: [
        ...formData.features,
        { text, included: !!newFeature.included },
      ],
    });
    setNewFeature({ text: "", included: true });
  };

  const removeFeature = (index) => {
    const updated = [...formData.features];
    updated.splice(index, 1);
    setFormData({ ...formData, features: updated });
  };

  if (loading) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading subscription plans"
        className="p-6"
      >
        {/* Header Skeleton */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between mb-6 gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <div
                aria-hidden="true"
                className="skeleton-enhanced w-6 h-6 rounded-lg"
              />
              <div
                aria-hidden="true"
                className="skeleton-enhanced h-7 w-64 rounded-lg"
              />
            </div>
            <div
              aria-hidden="true"
              className="skeleton-enhanced h-4 w-52 rounded"
            />
          </div>
          <div
            aria-hidden="true"
            className="skeleton-enhanced h-10 w-28 rounded-lg"
          />
        </div>

        {/* Plans Grid Skeleton */}
        <div className="grid md:grid-cols-3 gap-6">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className="bg-white dark:bg-gray-800 rounded-2xl border-2 border-gray-200 dark:border-gray-700 p-6 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div
                  aria-hidden="true"
                  className="skeleton-enhanced h-6 w-32 rounded"
                />
                <div
                  aria-hidden="true"
                  className="skeleton-enhanced h-6 w-16 rounded"
                />
              </div>
              <div className="flex items-baseline gap-2">
                <div
                  aria-hidden="true"
                  className="skeleton-enhanced h-9 w-24 rounded-md"
                />
                <div
                  aria-hidden="true"
                  className="skeleton-enhanced h-4 w-16 rounded"
                />
              </div>
              <ul className="space-y-2.5 pt-1">
                {Array.from({ length: 5 }).map((__, fIdx) => (
                  <li key={fIdx} className="flex items-center gap-2">
                    <div
                      aria-hidden="true"
                      className="skeleton-enhanced w-5 h-5 rounded-full shrink-0"
                    />
                    <div
                      aria-hidden="true"
                      className="skeleton-enhanced h-4 flex-1 rounded"
                    />
                  </li>
                ))}
              </ul>
              <div className="flex gap-2 pt-2">
                <div
                  aria-hidden="true"
                  className="skeleton-enhanced h-10 flex-1 rounded-lg"
                />
                <div
                  aria-hidden="true"
                  className="skeleton-enhanced h-10 w-10 rounded-lg"
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="p-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
            <Star className="w-6 h-6 text-amber-500" />
            Subscription Plans Management
          </h1>
          <p className="text-gray-600 dark:text-gray-400 mt-1">
            Manage pricing plans for Pro Pass
          </p>
        </div>
        <button
          onClick={() => setShowForm(true)}
          className="mt-4 md:mt-0 flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition"
        >
          <Plus className="w-4 h-4" />
          Add Plan
        </button>
      </div>

      {/* Plans Grid */}
      <div className="grid md:grid-cols-3 gap-6">
        {plans.map((plan) => {
          const planKey = plan.id || plan._id || plan.planId;
          return (
            <div
              key={planKey}
              className={`relative bg-white dark:bg-gray-800 rounded-2xl border-2 p-6 transition-all ${
                plan.popular
                  ? "border-amber-400 shadow-xl scale-105"
                  : "border-gray-200 dark:border-gray-700 hover:border-brand-start hover:shadow-lg"
              }`}
            >
              {/* Popular Badge */}
              {plan.popular && (
                <div className="absolute -top-3 left-1/2 -translate-x-1/2 px-4 py-1 bg-gradient-to-r from-amber-400 to-orange-500 text-white text-xs font-bold rounded-full">
                  MOST POPULAR
                </div>
              )}

              {/* Savings Badge */}
              {plan.savings && (
                <div className="absolute top-4 right-4 px-2 py-1 bg-green-100 dark:bg-green-900/20 text-green-700 dark:text-green-400 text-xs font-bold rounded">
                  {plan.savings}
                </div>
              )}

              <h3 className="text-lg font-bold text-gray-900 dark:text-white mb-2 flex items-center gap-2">
                <span>{plan.name}</span>
                {(plan.isActive === false || plan.is_active === false) && (
                  <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300">
                    Inactive
                  </span>
                )}
              </h3>

              <div className="mb-4">
                {plan.originalPrice && (
                  <span className="text-gray-400 dark:text-gray-500 line-through text-sm mr-2">
                    ₹{plan.originalPrice}
                  </span>
                )}
                <span className="text-3xl font-bold text-gray-900 dark:text-white">
                  ₹{plan.price}
                </span>
                <span className="text-gray-500 dark:text-gray-400 text-sm">
                  {plan.period}
                </span>
              </div>

              <ul className="space-y-2 mb-4">
                {parseFeatures(plan.features).map((f, i) => (
                  <li key={i} className="flex items-start gap-2">
                    {f.included ? (
                      <Check className="w-5 h-5 text-green-500 flex-shrink-0" />
                    ) : (
                      <X className="w-5 h-5 text-gray-300 flex-shrink-0" />
                    )}
                    <span
                      className={
                        f.included
                          ? "text-gray-700 dark:text-gray-300 text-sm"
                          : "text-gray-400 dark:text-gray-500 text-sm"
                      }
                    >
                      {f.text}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="flex gap-2">
                <button
                  onClick={() => handleEdit(plan)}
                  className="flex-1 flex items-center justify-center gap-2 px-3 py-2 bg-indigo-100 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 rounded-lg hover:bg-indigo-200 transition"
                >
                  <Edit2 className="w-4 h-4" />
                  Edit
                </button>
                <button
                  onClick={() => handleDelete(planKey)}
                  className="flex items-center justify-center gap-2 px-3 py-2 bg-red-100 dark:bg-red-900/20 text-red-600 dark:text-red-400 rounded-lg hover:bg-red-200 transition"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {plans.length === 0 && (
        <div className="text-center py-8 bg-white dark:bg-gray-800 rounded-2xl border border-dashed border-gray-200 dark:border-gray-700">
          <Star className="w-12 h-12 mx-auto mb-4 text-gray-300" />
          <h3 className="text-lg font-bold text-gray-900 dark:text-white">
            No Plans Found
          </h3>
          <p className="text-gray-500 dark:text-gray-400 mt-2">
            Add subscription plans to get started
          </p>
        </div>
      )}
      {/* Form Modal */}
      {showForm &&
        typeof document !== "undefined" &&
        createPortal(
          <DialogSurface
            labelledBy="admin-dialog-114-title"
            onDismiss={resetForm}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[9999] p-4 animate-fade-in"
          >
            <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-h-[90vh] max-w-2xl overflow-y-auto border border-gray-200 dark:border-gray-700">
              <div className="p-5 sm:p-6">
                <div className="flex justify-between items-center mb-6 border-b border-gray-100 dark:border-gray-700 pb-4">
                  <h2
                    id="admin-dialog-114-title"
                    className="text-xl font-bold text-gray-900 dark:text-white"
                  >
                    {editingPlan ? "Edit Plan" : "Add New Plan"}
                  </h2>
                  <button
                    aria-label="Close dialog"
                    type="button"
                    onClick={resetForm}
                    className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <form onSubmit={handleSubmit} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="plan-id"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Plan ID *
                      </label>
                      <input
                        id="plan-id"
                        type="text"
                        required
                        value={formData.id}
                        onChange={(e) =>
                          setFormData({ ...formData, id: e.target.value })
                        }
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white"
                        placeholder="pro-monthly"
                        disabled={editingPlan}
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="plan-name"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Plan Name *
                      </label>
                      <input
                        id="plan-name"
                        type="text"
                        required
                        value={formData.name}
                        onChange={(e) =>
                          setFormData({ ...formData, name: e.target.value })
                        }
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white"
                        placeholder="Pro Monthly"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label
                        htmlFor="price"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Price (₹) *
                      </label>
                      <input
                        id="price"
                        type="number"
                        required
                        min="0"
                        value={formData.price}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            price: parseFloat(e.target.value) || 0,
                          })
                        }
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="original-price"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Original Price (₹)
                      </label>
                      <input
                        id="original-price"
                        type="number"
                        min="0"
                        value={formData.originalPrice || ""}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            originalPrice: e.target.value
                              ? parseFloat(e.target.value)
                              : null,
                          })
                        }
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white"
                        placeholder="Optional strikethrough"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="billing-period"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Billing Period
                      </label>
                      <select
                        id="billing-period"
                        value={formData.period}
                        onChange={(e) =>
                          setFormData({ ...formData, period: e.target.value })
                        }
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white"
                      >
                        <option value="/month">Monthly</option>
                        <option value="/quarter">Quarterly</option>
                        <option value="/year">Yearly</option>
                        <option value="/lifetime">Lifetime</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="badge-text-optional"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Badge Text (Optional)
                      </label>
                      <input
                        id="badge-text-optional"
                        type="text"
                        value={formData.badge || ""}
                        onChange={(e) =>
                          setFormData({ ...formData, badge: e.target.value })
                        }
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white"
                        placeholder="Most Popular"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="savings-text-optional"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Savings Text (Optional)
                      </label>
                      <input
                        id="savings-text-optional"
                        type="text"
                        value={formData.savings || ""}
                        onChange={(e) =>
                          setFormData({ ...formData, savings: e.target.value })
                        }
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white"
                        placeholder="Save 20%"
                      />
                    </div>
                  </div>

                  <div className="flex gap-4">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData.popular || false}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            popular: e.target.checked,
                          })
                        }
                        className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                      />
                      <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        Highlight as Popular
                      </span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData.isActive !== false}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            isActive: e.target.checked,
                          })
                        }
                        className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                      />
                      <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        Active
                      </span>
                    </label>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                      Features
                    </label>
                    <div className="space-y-2 mb-3">
                      {formData.features?.map((feature, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between bg-gray-50 dark:bg-gray-700/50 p-2 rounded-lg"
                        >
                          <span className="text-sm">
                            {typeof feature === "string"
                              ? feature
                              : feature?.text || JSON.stringify(feature)}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeFeature(idx)}
                            className="text-red-500 hover:text-red-700 p-1"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        aria-label="Add a feature"
                        value={newFeature.text}
                        onChange={(e) =>
                          setNewFeature((prev) => ({
                            ...prev,
                            text: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addFeature();
                          }
                        }}
                        placeholder="Add a feature..."
                        className="flex-1 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white text-sm"
                      />
                      <button
                        type="button"
                        onClick={addFeature}
                        className="px-4 py-2 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 rounded-lg hover:bg-gray-300 dark:hover:bg-gray-600 text-sm font-medium"
                      >
                        Add
                      </button>
                    </div>
                  </div>

                  <div className="flex justify-end gap-3 pt-4 border-t border-gray-100 dark:border-gray-700">
                    <button
                      type="button"
                      onClick={resetForm}
                      className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 dark:bg-gray-900 text-sm font-medium text-gray-700 dark:text-gray-300"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 text-sm font-medium"
                    >
                      <Save className="w-4 h-4" />
                      {editingPlan ? "Update" : "Create"}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </DialogSurface>,
          document.body,
        )}
    </div>
  );
}
