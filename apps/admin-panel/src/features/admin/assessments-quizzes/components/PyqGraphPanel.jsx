import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import toast from "react-hot-toast";
import { AlertTriangle, Info, RefreshCw } from "lucide-react";
import { Background, Controls, Position, ReactFlow } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import * as echarts from "echarts/core";
import { BarChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { adminAPI } from "../../../../shared/lib/dataService.js";

echarts.use([BarChart, GridComponent, TooltipComponent, CanvasRenderer]);

const GAP_STATUS_ORDER = ["open", "drafted", "resolved", "dismissed"];

function useIsDarkMode() {
  const [isDark, setIsDark] = useState(
    () =>
      typeof document !== "undefined" &&
      document.documentElement.classList.contains("dark"),
  );

  useEffect(() => {
    if (
      typeof document === "undefined" ||
      typeof MutationObserver === "undefined"
    ) {
      return undefined;
    }
    const observer = new MutationObserver(() => {
      setIsDark(document.documentElement.classList.contains("dark"));
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);

  return isDark;
}

function buildNodeStyle(accent, isDark) {
  return {
    borderRadius: 12,
    border: `1.5px solid ${accent}`,
    background: isDark ? "#0f172a" : "#ffffff",
    color: isDark ? "#f8fafc" : "#0f172a",
    padding: "10px 14px",
    width: 170,
    fontSize: 12,
    boxShadow: isDark
      ? "0 4px 12px rgba(0, 0, 0, 0.35)"
      : "0 4px 12px rgba(15, 23, 42, 0.08)",
  };
}

function NodeCard({ title, value, subtitle, accent }) {
  return (
    <div className="text-left leading-tight">
      <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
        <span
          className="inline-block w-2 h-2 rounded-full shrink-0"
          style={{ backgroundColor: accent }}
        />
        <span className="truncate">{title}</span>
      </div>
      <div className="mt-1 text-lg font-bold text-slate-900 dark:text-white tabular-nums">
        {value}
      </div>
      <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400 truncate">
        {subtitle}
      </div>
    </div>
  );
}

export default function PyqGraphPanel() {
  const isDark = useIsDarkMode();
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const chartContainerRef = useRef(null);
  const chartInstanceRef = useRef(null);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await adminAPI.apiClient.get(
        "/admin/stage2/pyq-analysis/summary",
      );
      setSummary(res.data?.data || null);
    } catch (err) {
      const msg =
        err?.response?.data?.message ||
        "Failed to load PYP relationship summary";
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  const metrics = useMemo(() => {
    const families = Number(summary?.identityGraph?.families ?? 0);
    const variants = Number(summary?.identityGraph?.variants ?? 0);
    const totalLinks = Number(summary?.studyLinks?.total_links ?? 0);
    const verifiedLinks = Number(summary?.studyLinks?.verified_links ?? 0);
    const linkedQuestions = Number(summary?.studyLinks?.linked_questions ?? 0);
    const unverifiedLinks = Math.max(0, totalLinks - verifiedLinks);
    const verifiedPct =
      totalLinks > 0 ? Math.round((verifiedLinks / totalLinks) * 100) : 0;

    const gapMap = new Map();
    const rawGaps = Array.isArray(summary?.kbGapsByStatus)
      ? summary.kbGapsByStatus
      : [];
    for (const row of rawGaps) {
      const key = String(row?.status || "unknown").toLowerCase();
      gapMap.set(key, (gapMap.get(key) || 0) + Number(row?.count ?? 0));
    }
    const openGaps = gapMap.get("open") || 0;
    const totalGaps = Array.from(gapMap.values()).reduce(
      (sum, n) => sum + n,
      0,
    );
    const migrationPending = Boolean(summary?.migrationPending);
    const allZero =
      families === 0 &&
      variants === 0 &&
      totalLinks === 0 &&
      verifiedLinks === 0 &&
      linkedQuestions === 0 &&
      totalGaps === 0;

    return {
      families,
      variants,
      totalLinks,
      verifiedLinks,
      linkedQuestions,
      unverifiedLinks,
      verifiedPct,
      gapMap,
      openGaps,
      totalGaps,
      migrationPending,
      allZero,
    };
  }, [summary]);

  const kpis = useMemo(
    () => [
      {
        label: "Families",
        value: metrics.families,
        tone: "text-indigo-600 dark:text-indigo-400",
      },
      {
        label: "Variants",
        value: metrics.variants,
        tone: "text-violet-600 dark:text-violet-400",
      },
      {
        label: "Total Links",
        value: metrics.totalLinks,
        tone: "text-sky-600 dark:text-sky-400",
      },
      {
        label: "Verified Links",
        value: metrics.verifiedLinks,
        hint: metrics.totalLinks > 0 ? `${metrics.verifiedPct}%` : null,
        tone: "text-emerald-600 dark:text-emerald-400",
      },
      {
        label: "Linked Qs",
        value: metrics.linkedQuestions,
        tone: "text-amber-600 dark:text-amber-400",
      },
    ],
    [metrics],
  );

  const nodes = useMemo(
    () => [
      {
        id: "families",
        position: { x: 0, y: 80 },
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
        style: buildNodeStyle("#6366f1", isDark),
        data: {
          label: (
            <NodeCard
              title="Question Families"
              value={metrics.families.toLocaleString()}
              subtitle="Canonical PYQ roots"
              accent="#6366f1"
            />
          ),
        },
      },
      {
        id: "variants",
        position: { x: 220, y: 20 },
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
        style: buildNodeStyle("#8b5cf6", isDark),
        data: {
          label: (
            <NodeCard
              title="Variants"
              value={metrics.variants.toLocaleString()}
              subtitle="Shift / parametric forms"
              accent="#8b5cf6"
            />
          ),
        },
      },
      {
        id: "questions",
        position: { x: 440, y: 80 },
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
        style: buildNodeStyle("#0ea5e9", isDark),
        data: {
          label: (
            <NodeCard
              title="Linked Questions"
              value={metrics.linkedQuestions.toLocaleString()}
              subtitle={`${metrics.totalLinks.toLocaleString()} total links`}
              accent="#0ea5e9"
            />
          ),
        },
      },
      {
        id: "verified",
        position: { x: 660, y: 20 },
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
        style: buildNodeStyle("#10b981", isDark),
        data: {
          label: (
            <NodeCard
              title="Verified Study Links"
              value={metrics.verifiedLinks.toLocaleString()}
              subtitle={`${metrics.verifiedPct}% verified`}
              accent="#10b981"
            />
          ),
        },
      },
      {
        id: "gaps",
        position: { x: 880, y: 80 },
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
        style: buildNodeStyle("#f59e0b", isDark),
        data: {
          label: (
            <NodeCard
              title="Open KB Gaps"
              value={metrics.openGaps.toLocaleString()}
              subtitle={`${metrics.totalGaps.toLocaleString()} total gaps`}
              accent="#f59e0b"
            />
          ),
        },
      },
    ],
    [metrics, isDark],
  );

  const edges = useMemo(() => {
    const stroke = isDark ? "#64748b" : "#94a3b8";
    const labelBg = isDark ? "#1e293b" : "#f1f5f9";
    const labelColor = isDark ? "#e2e8f0" : "#334155";
    const baseLabel = {
      labelStyle: { fill: labelColor, fontSize: 10, fontWeight: 600 },
      labelBgStyle: { fill: labelBg, fillOpacity: 0.9 },
      labelBgPadding: [4, 2],
      labelBgBorderRadius: 4,
    };

    return [
      {
        id: "e-families-variants",
        source: "families",
        target: "variants",
        animated: metrics.variants > 0,
        label:
          metrics.families > 0
            ? `${(metrics.variants / metrics.families).toFixed(1)}×`
            : "0",
        style: { stroke: "#6366f1", strokeWidth: 1.75 },
        ...baseLabel,
      },
      {
        id: "e-variants-questions",
        source: "variants",
        target: "questions",
        animated: metrics.linkedQuestions > 0,
        label: `${metrics.linkedQuestions} Q`,
        style: { stroke: "#8b5cf6", strokeWidth: 1.75 },
        ...baseLabel,
      },
      {
        id: "e-questions-verified",
        source: "questions",
        target: "verified",
        animated: metrics.verifiedLinks > 0,
        label: `${metrics.verifiedPct}%`,
        style: { stroke: "#10b981", strokeWidth: 1.75 },
        ...baseLabel,
      },
      {
        id: "e-verified-gaps",
        source: "verified",
        target: "gaps",
        animated: metrics.openGaps > 0,
        label: `${metrics.openGaps} open`,
        style: { stroke: "#f59e0b", strokeWidth: 1.75, strokeDasharray: "4 3" },
        ...baseLabel,
      },
      {
        id: "e-questions-gaps",
        source: "questions",
        target: "gaps",
        animated: false,
        style: { stroke, strokeWidth: 1.25, strokeDasharray: "3 4" },
      },
    ];
  }, [metrics, isDark]);

  useEffect(() => {
    const el = chartContainerRef.current;
    if (!el) return undefined;

    const chart = echarts.init(el, undefined, { renderer: "canvas" });
    chartInstanceRef.current = chart;

    let ro;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => {
        chart.resize();
      });
      ro.observe(el);
    }

    return () => {
      if (ro) ro.disconnect();
      chart.dispose();
      chartInstanceRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartInstanceRef.current;
    if (!chart) return;

    const extraStatuses = Array.from(metrics.gapMap.keys()).filter(
      (k) => !GAP_STATUS_ORDER.includes(k),
    );
    const orderedStatuses = [...GAP_STATUS_ORDER, ...extraStatuses];

    const labels = [
      ...orderedStatuses.map(
        (s) => `Gap: ${s.charAt(0).toUpperCase()}${s.slice(1)}`,
      ),
      "Links: Verified",
      "Links: Unverified",
    ];

    const statusColors = {
      open: "#f59e0b",
      drafted: "#6366f1",
      resolved: "#10b981",
      dismissed: isDark ? "#64748b" : "#94a3b8",
    };

    const data = [
      ...orderedStatuses.map((s) => ({
        value: metrics.gapMap.get(s) || 0,
        itemStyle: {
          color: statusColors[s] || "#8b5cf6",
          borderRadius: [6, 6, 0, 0],
        },
      })),
      {
        value: metrics.verifiedLinks,
        itemStyle: { color: "#0ea5e9", borderRadius: [6, 6, 0, 0] },
      },
      {
        value: metrics.unverifiedLinks,
        itemStyle: { color: "#ec4899", borderRadius: [6, 6, 0, 0] },
      },
    ];

    const textColor = isDark ? "#cbd5e1" : "#475569";
    const axisLineColor = isDark ? "#334155" : "#e2e8f0";

    chart.setOption(
      {
        animationDuration: 300,
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          backgroundColor: isDark ? "#0f172a" : "#ffffff",
          borderColor: axisLineColor,
          textStyle: { color: isDark ? "#f8fafc" : "#0f172a", fontSize: 12 },
        },
        grid: {
          left: 40,
          right: 16,
          top: 18,
          bottom: 36,
          containLabel: false,
        },
        xAxis: {
          type: "category",
          data: labels,
          axisLine: { lineStyle: { color: axisLineColor } },
          axisLabel: { color: textColor, fontSize: 11, interval: 0, rotate: 0 },
        },
        yAxis: {
          type: "value",
          minInterval: 1,
          axisLabel: { color: textColor, fontSize: 11 },
          splitLine: { lineStyle: { color: axisLineColor, type: "dashed" } },
        },
        series: [
          {
            name: "Count",
            type: "bar",
            barMaxWidth: 42,
            data,
          },
        ],
      },
      true,
    );
  }, [metrics, isDark]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
            PYP Identity &amp; Knowledge Coverage Graph
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Live coverage snapshot from{" "}
            <code className="font-mono">
              GET /api/admin/stage2/pyq-analysis/summary
            </code>
            .
          </p>
        </div>
        <button
          type="button"
          onClick={loadSummary}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
          />
          Refresh
        </button>
      </div>

      {/* Compact KPI strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5"
          >
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {kpi.label}
            </div>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span className={`text-xl font-bold tabular-nums ${kpi.tone}`}>
                {loading && !summary ? "—" : kpi.value.toLocaleString()}
              </span>
              {kpi.hint && (
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  {kpi.hint}
                </span>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Honest status notices */}
      {error && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!error && metrics.migrationPending && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            <strong>Migration pending:</strong> Stage 2 tables (
            <code className="font-mono">question_study_links</code> /{" "}
            <code className="font-mono">kb_gaps</code>) are not yet created in
            this database, so all counts honestly report 0.
          </span>
        </div>
      )}

      {!error &&
        !loading &&
        summary &&
        !metrics.migrationPending &&
        metrics.allZero && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-300 flex items-start gap-2">
            <Info className="w-4 h-4 shrink-0 mt-0.5 text-indigo-500" />
            <span>
              Tables are available, with{" "}
              <strong>0 families, variants, study links, or KB gaps</strong>{" "}
              recorded yet. Attach study links or run PYQ ingestion to populate
              this graph.
            </span>
          </div>
        )}

      {/* Interactive React Flow DAG */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Relationship Pipeline (Interactive DAG)
          </h3>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Drag nodes or zoom to inspect
          </span>
        </div>
        <div className="h-[300px] w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 overflow-hidden">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            fitView
            fitViewOptions={{ padding: 0.2 }}
            nodesConnectable={false}
            colorMode={isDark ? "dark" : "light"}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={18} size={1} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
      </div>

      {/* Tree-shaken ECharts coverage chart */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            KB Gaps by Status &amp; Link Coverage
          </h3>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {metrics.totalGaps} gaps · {metrics.verifiedLinks}/
            {metrics.totalLinks} links verified
          </span>
        </div>
        <div ref={chartContainerRef} className="h-[240px] w-full" />
      </div>
    </div>
  );
}
