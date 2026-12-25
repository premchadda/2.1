import React, { useMemo, useState } from "react";
import PropTypes from "prop-types";

function RankLineSvg({ data }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const W = 520;
  const H = 220;
  const pad = { top: 18, right: 18, bottom: 30, left: 38 };
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;

  const { points, minRank, maxRank, yTicks } = useMemo(() => {
    const ranks = data.map((d) => Number(d.rank) || 0).filter((n) => n > 0);
    const minR = ranks.length ? Math.min(...ranks) : 1;
    const maxR = ranks.length ? Math.max(...ranks) : 10;
    const span = Math.max(1, maxR - minR);
    const pts = data.map((d, i) => {
      const x =
        data.length === 1
          ? pad.left + innerW / 2
          : pad.left + (i / (data.length - 1)) * innerW;
      const r = Number(d.rank) || maxR;
      // Lower rank is better -> plotted near top
      const y = pad.top + ((r - minR) / span) * innerH;
      return { x, y, r, label: d.label ?? `#${i + 1}` };
    });
    const ticks = [minR, Math.round(minR + span / 2), maxR].filter(
      (v, idx, arr) => arr.indexOf(v) === idx,
    );
    return { points: pts, minRank: minR, maxRank: maxR, yTicks: ticks };
  }, [data, innerW, innerH, pad.left, pad.top]);

  const span = Math.max(1, maxRank - minRank);
  const polylinePoints = points.map((p) => `${p.x},${p.y}`).join(" ");
  const labelStep = Math.max(1, Math.ceil(points.length / 6));

  return (
    <div className="relative w-full h-[220px]">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-full overflow-visible"
        role="img"
        aria-label="Rank progress line chart"
      >
        {yTicks.map((tick) => {
          const y = pad.top + ((tick - minRank) / span) * innerH;
          return (
            <g key={tick}>
              <line
                x1={pad.left}
                x2={W - pad.right}
                y1={y}
                y2={y}
                className="stroke-slate-100 dark:stroke-slate-700"
                strokeWidth="1"
              />
              <text
                x={pad.left - 8}
                y={y + 4}
                textAnchor="end"
                className="fill-slate-400 dark:fill-slate-500 text-[11px]"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {points.length > 1 && (
          <polyline
            fill="none"
            stroke="#4f46e5"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={polylinePoints}
          />
        )}

        {points.map((p, i) => (
          <g
            key={`${p.label}-${i}`}
            onMouseEnter={() => setHoverIdx(i)}
            onMouseLeave={() => setHoverIdx(null)}
            className="cursor-pointer"
          >
            <circle
              cx={p.x}
              cy={p.y}
              r={hoverIdx === i ? 5 : 3.2}
              fill="#4f46e5"
              className="transition-transform duration-150"
            >
              <title>{`${p.label}: Rank #${p.r}`}</title>
            </circle>
            {(i % labelStep === 0 || i === points.length - 1) && (
              <text
                x={p.x}
                y={H - 8}
                textAnchor="middle"
                className="fill-slate-400 dark:fill-slate-500 text-[10px]"
              >
                {String(p.label).slice(0, 10)}
              </text>
            )}
          </g>
        ))}
      </svg>
      {hoverIdx !== null && points[hoverIdx] && (
        <div className="pointer-events-none absolute top-1 right-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs shadow-sm text-slate-700 dark:text-slate-200">
          <span className="font-semibold">{points[hoverIdx].label}:</span> Rank
          #{points[hoverIdx].r}
        </div>
      )}
    </div>
  );
}

RankLineSvg.propTypes = {
  data: PropTypes.array.isRequired,
};

function PeerRadarSvg({ data }) {
  const size = 220;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 72;
  const n = data.length;
  const maxVal = useMemo(() => {
    const vals = data.flatMap((d) => [Number(d.you) || 0, Number(d.peer) || 0]);
    return Math.max(100, ...vals);
  }, [data]);

  const toPoint = (index, value) => {
    const angle = (Math.PI * 2 * index) / n - Math.PI / 2;
    const ratio = Math.min(1, Math.max(0, (Number(value) || 0) / maxVal));
    return {
      x: cx + Math.cos(angle) * radius * ratio,
      y: cy + Math.sin(angle) * radius * ratio,
    };
  };

  const levels = [0.25, 0.5, 0.75, 1];
  const youPoly = data
    .map((d, i) => {
      const p = toPoint(i, d.you);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(" ");
  const peerPoly = data
    .map((d, i) => {
      const p = toPoint(i, d.peer);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <div className="w-full h-[220px] flex flex-col items-center justify-center">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="w-full h-[196px]"
        role="img"
        aria-label="You vs peer average radar chart"
      >
        {levels.map((lvl) => (
          <polygon
            key={lvl}
            fill="none"
            className="stroke-slate-200 dark:stroke-slate-700"
            strokeWidth="1"
            points={data
              .map((_, i) => {
                const angle = (Math.PI * 2 * i) / n - Math.PI / 2;
                return `${(cx + Math.cos(angle) * radius * lvl).toFixed(1)},${(cy + Math.sin(angle) * radius * lvl).toFixed(1)}`;
              })
              .join(" ")}
          />
        ))}
        {data.map((d, i) => {
          const angle = (Math.PI * 2 * i) / n - Math.PI / 2;
          const x2 = cx + Math.cos(angle) * radius;
          const y2 = cy + Math.sin(angle) * radius;
          const lx = cx + Math.cos(angle) * (radius + 18);
          const ly = cy + Math.sin(angle) * (radius + 14);
          return (
            <g key={d.subject || i}>
              <line
                x1={cx}
                y1={cy}
                x2={x2}
                y2={y2}
                className="stroke-slate-200 dark:stroke-slate-700"
                strokeWidth="1"
              />
              <text
                x={lx}
                y={ly}
                textAnchor="middle"
                dominantBaseline="middle"
                className="fill-slate-500 dark:fill-slate-400 text-[9px] font-medium"
              >
                {String(d.subject || "").slice(0, 12)}
              </text>
            </g>
          );
        })}
        <polygon
          points={peerPoly}
          fill="#94a3b8"
          fillOpacity="0.18"
          stroke="#94a3b8"
          strokeWidth="1.5"
        >
          <title>Peer Average</title>
        </polygon>
        <polygon
          points={youPoly}
          fill="#4f46e5"
          fillOpacity="0.3"
          stroke="#4f46e5"
          strokeWidth="2"
        >
          <title>You</title>
        </polygon>
      </svg>
      <div className="flex items-center gap-4 text-[10px] font-semibold text-slate-500 dark:text-slate-400">
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-indigo-600" /> You
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-slate-400" /> Peer Avg
        </span>
      </div>
    </div>
  );
}

PeerRadarSvg.propTypes = {
  data: PropTypes.array.isRequired,
};

export default function LeaderboardCharts({
  rankHistory = [],
  userRanking,
  perfData,
  filteredRankings = [],
  radarData = [],
  ExportMenu,
}) {
  return (
    <React.Fragment key="leaderboard-charts">
      {/* Rank Progress Chart Card */}
      <div className="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-sm hover:shadow-md transition-colors p-5 md:col-span-2">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-bold text-gray-900 dark:text-white">
            Rank Progress
          </h3>
          {ExportMenu && (
            <ExportMenu
              columns={["Rank", "Name", "Score"]}
              rows={filteredRankings.map((r, i) => [
                r.rank || i + 1,
                r.userName || r.name || "",
                r.score ?? r.accuracy ?? 0,
              ])}
              filename="leaderboard-rankings"
            />
          )}
        </div>
        {rankHistory.length > 0 ? (
          <>
            <RankLineSvg data={rankHistory} />
            <p className="text-[10px] text-gray-500 dark:text-gray-400 mt-2 font-bold uppercase tracking-wider">
              Lower rank is better — current rank: #
              {userRanking?.rank || perfData?.rank || "—"}.
            </p>
          </>
        ) : (
          <div className="h-[220px] flex items-center justify-center text-gray-400 dark:text-gray-500 text-xs font-medium">
            No rank history recorded yet. Complete tests to track performance
            over time.
          </div>
        )}
      </div>

      {/* Peer Comparison Radar Card */}
      <div className="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-sm hover:shadow-md transition-colors p-5">
        <h3 className="text-sm font-bold text-gray-900 dark:text-white mb-4">
          You vs Peer Average
        </h3>
        {radarData.length > 0 ? (
          <PeerRadarSvg data={radarData} />
        ) : (
          <div className="h-[220px] flex items-center justify-center text-gray-400 dark:text-gray-500 text-xs font-medium text-center">
            No subject breakdown available yet.
          </div>
        )}
      </div>
    </React.Fragment>
  );
}

LeaderboardCharts.propTypes = {
  rankHistory: PropTypes.array,
  userRanking: PropTypes.object,
  perfData: PropTypes.object,
  filteredRankings: PropTypes.array,
  radarData: PropTypes.array,
  ExportMenu: PropTypes.elementType,
};
