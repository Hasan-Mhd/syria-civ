import type { ReactNode } from "react";
import type { Yields } from "../types";

export const YIELD_META = [
  { k: "f", label: "Food", color: "#7cc742", icon: "🌾" },
  { k: "p", label: "Production", color: "#e08a2c", icon: "⚒" },
  { k: "g", label: "Gold", color: "#f0c93a", icon: "🪙" },
  { k: "s", label: "Science", color: "#4aa3ff", icon: "🎓" },
  { k: "c", label: "Culture", color: "#c060e0", icon: "🏛" },
] as const;

export function YieldRow({ y, big }: { y: Partial<Yields>; big?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {YIELD_META.map((m) => {
        const v = y[m.k as keyof Yields]; if (!v) return null;
        return (
          <span key={m.k} title={m.label} className={`inline-flex items-center gap-1 rounded-full border border-black/50 ${big ? "px-2.5 py-1 text-sm" : "px-2 py-0.5 text-xs"} font-bold text-black`} style={{ background: m.color }}>
            <span>{m.icon}</span>{v}
          </span>
        );
      })}
    </div>
  );
}

export function Bar({ label, v, color, suffix }: { label: string; v: number; color: string; suffix?: string }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-20 shrink-0 text-stone-300">{label}</span>
      <div className="h-2 flex-1 rounded bg-black/40 overflow-hidden"><div className="h-full rounded" style={{ width: `${Math.max(2, Math.min(100, v * 100))}%`, background: color }} /></div>
      <span className="w-10 text-right tabular-nums text-stone-300">{suffix ?? Math.round(v * 100) + "%"}</span>
    </div>
  );
}

export function Stat({ label, value, est, sub }: { label: string; value: ReactNode; est?: string; sub?: string }) {
  return (
    <div className="rounded-md bg-black/25 border border-white/5 px-2.5 py-1.5">
      <div className="text-[10px] uppercase tracking-wider text-stone-400">{label}</div>
      <div className="text-sm font-semibold text-amber-50 tabular-nums">{value}{est && <span className="flag-est" title={est}> est</span>}</div>
      {sub && <div className="text-[10px] text-stone-400">{sub}</div>}
    </div>
  );
}

export function Modal({ children, onClose, wide }: { children: ReactNode; onClose: () => void; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-3" onClick={onClose}>
      <div className={`civ-panel relative max-h-[92vh] w-full ${wide ? "max-w-5xl" : "max-w-2xl"} overflow-y-auto scroll-thin`} onClick={(e) => e.stopPropagation()}>
        <button onClick={onClose} className="civ-btn absolute right-3 top-3 z-10 h-8 w-8 text-lg leading-none" aria-label="Close">×</button>
        {children}
      </div>
    </div>
  );
}

// Minimal SVG line/area chart
export function LineChart({ series, w = 420, h = 150, xLabel, yLabel, color = "#d8b24a", area, markers }: {
  series: { x: number; y: number; flag?: string }[]; w?: number; h?: number; xLabel?: string; yLabel?: string; color?: string; area?: boolean;
  markers?: { x: number; label: string }[];
}) {
  const pad = { l: 46, r: 12, t: 10, b: 28 };
  const xs = series.map((p) => p.x), ys = series.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), yMin = Math.min(...ys), yMax = Math.max(...ys);
  const y0 = area ? Math.max(0, yMin - (yMax - yMin) * 0.15) : Math.max(0, yMin - (yMax - yMin) * 0.2), y1 = yMax + (yMax - yMin) * 0.1 + 1;
  const X = (v: number) => pad.l + ((v - x0) / (x1 - x0 || 1)) * (w - pad.l - pad.r);
  const Y = (v: number) => h - pad.b - ((v - y0) / (y1 - y0 || 1)) * (h - pad.t - pad.b);
  const d = series.map((p, i) => `${i ? "L" : "M"}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join("");
  const ticks = 4;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto">
      {Array.from({ length: ticks + 1 }, (_, i) => { const v = y0 + ((y1 - y0) * i) / ticks; return (
        <g key={i}><line x1={pad.l} x2={w - pad.r} y1={Y(v)} y2={Y(v)} stroke="rgba(255,255,255,.07)" />
          <text x={pad.l - 6} y={Y(v) + 3} textAnchor="end" fontSize="9" fill="#a8a29e">{v >= 1000 ? (v / 1000).toFixed(v >= 1e4 ? 0 : 1) + "k" : Math.round(v)}</text></g>); })}
      {area && <path d={`${d}L${X(x1)},${h - pad.b}L${X(x0)},${h - pad.b}Z`} fill={color} opacity={0.18} />}
      <path d={d} fill="none" stroke={color} strokeWidth={2} />
      {markers?.map((m) => <g key={m.label}><line x1={X(m.x)} x2={X(m.x)} y1={pad.t} y2={h - pad.b} stroke="#ffd75a" strokeDasharray="3 3" /><text x={X(m.x)} y={pad.t + 8} fontSize="9" textAnchor="middle" fill="#ffd75a">{m.label}</text></g>)}
      {!area && series.map((p, i) => <g key={p.x}><circle cx={X(p.x)} cy={Y(p.y)} r={3.5} fill={p.flag === "model" ? "#f0a35b" : color} stroke="#111" />
        {(i === 0 || p.x - series[i - 1].x >= (x1 - x0) / 12) && <text x={X(p.x)} y={h - pad.b + 12} fontSize="9" textAnchor="middle" fill="#a8a29e">{p.x}</text>}</g>)}
      {area && [x0, (x0 + x1) / 2, x1].map((v) => <text key={v} x={X(v)} y={h - pad.b + 12} fontSize="9" textAnchor="middle" fill="#a8a29e">{v.toFixed(1)}</text>)}
      {xLabel && <text x={w / 2} y={h - 3} fontSize="9" textAnchor="middle" fill="#78716c">{xLabel}</text>}
      {yLabel && <text x={10} y={h / 2} fontSize="9" textAnchor="middle" fill="#78716c" transform={`rotate(-90 10 ${h / 2})`}>{yLabel}</text>}
    </svg>
  );
}
