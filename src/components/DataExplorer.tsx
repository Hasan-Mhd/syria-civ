import { useMemo, useState } from "react";
import type { Highlight, Stat, SyriaData } from "../types";
import { fmt } from "../lenses";

type Dataset = "gov" | "dist" | "sub";
const VARS: { k: keyof Stat; label: string }[] = [
  { k: "pop2025", label: "Population 2025 (WorldPop)" }, { k: "pop2004", label: "Population 2004 (CBS census)" }, { k: "pop2011", label: "Population 2011 (CBS abstract)" },
  { k: "growthPct", label: "Change 2004→2025 %" }, { k: "density", label: "Density 2025 /km²" }, { k: "area", label: "Area km² (OCHA)" },
  { k: "precipMean", label: "Rainfall mm (CHELSA)" }, { k: "tempMean", label: "Temperature °C (CHELSA)" },
  { k: "elevMean", label: "Mean elevation m" }, { k: "elevMax", label: "Max elevation m" },
  { k: "cropKm2", label: "Cropland km² (WorldCover)" }, { k: "treeKm2", label: "Tree cover km² (WorldCover)" }, { k: "builtKm2", label: "Built-up km² (WorldCover)" },
  { k: "orchardKm2", label: "Orchard km² (OSM)" }, { k: "greenhouseKm2", label: "Greenhouse km² (OSM)" },
  { k: "floodShare", label: "100-yr flood area % (JRC)" }, { k: "quakesM4", label: "M≥4 quakes inside (USGS)" }, { k: "mmi2023Max", label: "2023 max MMI (ShakeMap)" },
  { k: "hospitals", label: "Hospitals (OSM)" }, { k: "universities", label: "Universities (OSM)" }, { k: "schools", label: "Schools (OSM)" },
  { k: "food", label: "Food yield" }, { k: "production", label: "Production yield" }, { k: "gold", label: "Gold yield" },
  { k: "science", label: "Science yield" }, { k: "culture", label: "Culture yield" }, { k: "energy", label: "Energy index" }, { k: "trade", label: "Trade index" },
];

export default function DataExplorer({ data, onClose, onHighlight, highlight, onFocus }: {
  data: SyriaData; onClose: () => void; onHighlight: (h: Highlight) => void; highlight: Highlight; onFocus: (kind: Dataset, id: string) => void;
}) {
  const [ds, setDs] = useState<Dataset>("gov");
  const [xk, setX] = useState<keyof Stat>("precipMean");
  const [yk, setY] = useState<keyof Stat>("cropKm2");
  const [sort, setSort] = useState<{ k: keyof Stat; d: 1 | -1 }>({ k: "pop2025", d: -1 });
  const rows: Stat[] = ds === "gov" ? data.governorates : ds === "dist" ? data.districts : data.subdistricts;
  const vars = VARS.filter((v) => rows.some((r) => typeof r[v.k] === "number"));
  const sorted = useMemo(() => [...rows].sort((a, b) => ((Number(a[sort.k]) || 0) - (Number(b[sort.k]) || 0)) * sort.d), [rows, sort]);
  const sel = highlight && highlight.kind === ds ? highlight.ids : new Set<string>();
  const toggle = (id: string, additive: boolean) => {
    const next = new Set(additive ? sel : []);
    if (sel.has(id) && (additive || sel.size === 1)) next.delete(id); else next.add(id);
    onHighlight(next.size ? { kind: ds, ids: next } : null);
  };

  // scatter
  const W = 460, H = 280, pad = { l: 52, r: 14, t: 12, b: 36 };
  const pts = rows.filter((r) => typeof r[xk] === "number" && typeof r[yk] === "number");
  const xv = pts.map((r) => r[xk] as number), yv = pts.map((r) => r[yk] as number);
  const [x0, x1] = [Math.min(...xv), Math.max(...xv)], [y0, y1] = [Math.min(...yv), Math.max(...yv)];
  const X = (v: number) => pad.l + ((v - x0) / (x1 - x0 || 1)) * (W - pad.l - pad.r);
  const Y = (v: number) => H - pad.b - ((v - y0) / (y1 - y0 || 1)) * (H - pad.t - pad.b);
  const n = Math.max(1, pts.length), mx = xv.reduce((a, b) => a + b, 0) / n, my = yv.reduce((a, b) => a + b, 0) / n;
  const cov = xv.reduce((a, v, i) => a + (v - mx) * (yv[i] - my), 0), vx = xv.reduce((a, v) => a + (v - mx) ** 2, 0), vy = yv.reduce((a, v) => a + (v - my) ** 2, 0);
  const rCoef = cov / Math.sqrt(vx * vy || 1), slope = cov / (vx || 1), icpt = my - slope * mx;
  const label = (k: keyof Stat) => VARS.find((v) => v.k === k)?.label ?? String(k);
  const num = (v: unknown) => (typeof v === "number" ? (Math.abs(v) >= 1000 ? fmt(v) : Number.isInteger(v) ? v : v.toFixed(2)) : "—");

  return (
    <div className="civ-panel absolute left-3 right-3 bottom-3 z-30 flex max-h-[min(460px,62vh)] flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-amber-900/50 px-4 py-2">
        <h2 className="civ-title text-lg mr-2">Data Explorer</h2>
        {(["gov", "dist", "sub"] as Dataset[]).map((d) => (
          <button key={d} className={`civ-btn px-2.5 py-1 text-xs ${ds === d ? "active" : ""}`} onClick={() => { setDs(d); onHighlight(null); }}>
            {d === "gov" ? "14 Governorates" : d === "dist" ? "Tartous · 6 districts" : "Tartous · 27 sub-districts"}
          </button>
        ))}
        <div className="flex items-center gap-1.5 text-xs ml-auto">
          <span className="text-stone-400">X</span>
          <select value={String(xk)} onChange={(e) => setX(e.target.value as keyof Stat)} className="civ-btn px-1.5 py-1">{vars.map((v) => <option key={String(v.k)} value={String(v.k)}>{v.label}</option>)}</select>
          <span className="text-stone-400">Y</span>
          <select value={String(yk)} onChange={(e) => setY(e.target.value as keyof Stat)} className="civ-btn px-1.5 py-1">{vars.map((v) => <option key={String(v.k)} value={String(v.k)}>{v.label}</option>)}</select>
        </div>
        <button className="civ-btn h-7 w-7 leading-none" onClick={onClose} aria-label="Close">×</button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-3 md:flex-row">
        <div className="md:w-[470px] shrink-0">
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto rounded bg-black/25">
            {[0, 0.25, 0.5, 0.75, 1].map((t) => <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={Y(y0 + (y1 - y0) * t)} y2={Y(y0 + (y1 - y0) * t)} stroke="rgba(255,255,255,.06)" />
              <text x={pad.l - 5} y={Y(y0 + (y1 - y0) * t) + 3} fontSize="9" textAnchor="end" fill="#a8a29e">{num(y0 + (y1 - y0) * t)}</text>
              <text x={X(x0 + (x1 - x0) * t)} y={H - pad.b + 13} fontSize="9" textAnchor="middle" fill="#a8a29e">{num(x0 + (x1 - x0) * t)}</text></g>)}
            <line x1={X(x0)} y1={Y(slope * x0 + icpt)} x2={X(x1)} y2={Y(slope * x1 + icpt)} stroke="#d8b24a" strokeDasharray="4 4" opacity={0.6} />
            {pts.map((r, i) => { const on = sel.has(r.id); return (
              <g key={r.id} className="cursor-pointer" onClick={(e) => toggle(r.id, e.shiftKey || e.ctrlKey)}>
                <circle cx={X(xv[i])} cy={Y(yv[i])} r={on ? 7 : 5} fill={on ? "#ffd75a" : "#4aa3ff"} stroke="#0b0f14" strokeWidth={1.5} opacity={sel.size && !on ? 0.4 : 0.95} />
                {(n <= 14 || on) && <text x={X(xv[i]) + 7} y={Y(yv[i]) + 3} fontSize="9" fill={on ? "#ffe7a0" : "#d6d3d1"}>{r.id}</text>}
              </g>); })}
            <text x={(W + pad.l) / 2} y={H - 6} fontSize="10" textAnchor="middle" fill="#d8b24a">{label(xk)}</text>
            <text x={12} y={(H - pad.b) / 2} fontSize="10" textAnchor="middle" fill="#d8b24a" transform={`rotate(-90 12 ${(H - pad.b) / 2})`}>{label(yk)}</text>
          </svg>
          <div className="mt-1 text-[11px] text-stone-400">Pearson r = <b className="text-amber-200">{rCoef.toFixed(2)}</b> · n = {pts.length}{pts.length < rows.length ? ` (${rows.length - pts.length} without data)` : ""} · click points/rows to highlight hexes (Shift = multi-select)</div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto scroll-thin">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-[#141d28] text-stone-400">
              <tr>{(["id", xk, yk, "pop2004", "pop2025", "area", "density", "precipMean", "cropKm2", "food", "production", "gold"] as (keyof Stat)[]).filter((k, i, a) => a.indexOf(k) === i).map((k) => (
                <th key={String(k)} className="cursor-pointer px-2 py-1.5 text-left whitespace-nowrap hover:text-amber-300" onClick={() => setSort({ k, d: sort.k === k ? (sort.d === 1 ? -1 : 1) : -1 })}>
                  {k === "id" ? "Name" : label(k)}{sort.k === k ? (sort.d === 1 ? " ▲" : " ▼") : ""}</th>))}
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => (
                <tr key={r.id} className={`cursor-pointer border-t border-white/5 hover:bg-white/5 ${sel.has(r.id) ? "bg-amber-500/15" : ""}`} onClick={(e) => toggle(r.id, e.shiftKey || e.ctrlKey)} onDoubleClick={() => onFocus(ds, r.id)}>
                  {(["id", xk, yk, "pop2004", "pop2025", "area", "density", "precipMean", "cropKm2", "food", "production", "gold"] as (keyof Stat)[]).filter((k, i, a) => a.indexOf(k) === i).map((k) => (
                    <td key={String(k)} className={`px-2 py-1 whitespace-nowrap ${k === "id" ? "font-semibold text-amber-50" : "tabular-nums text-right"}`}>{k === "id" ? r.id : num(r[k])}</td>))}
                </tr>))}
            </tbody>
          </table>
          <div className="px-2 py-1 text-[10px] text-stone-500">Double-click a row to fly to it. 2004 = CBS census sub-district tables matched to OCHA polygons (blank where a governorate is not fully matched); 2025 = WorldPop pixels inside OCHA polygons. Yields are tile sums.</div>
        </div>
      </div>
    </div>
  );
}
