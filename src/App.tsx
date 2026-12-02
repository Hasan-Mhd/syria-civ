import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import MapCanvas, { fitSyria, type Camera, type FlyTarget } from "./MapCanvas";
import type { Hex, Highlight, Layer, SyriaData } from "./types";
import { ADMIN_COLORS, LENSES, LENS_BY_ID, TERRAIN, fmt, type LensId } from "./lenses";
import TileInspector from "./components/TileInspector";
import DataExplorer from "./components/DataExplorer";
import { CityView, WonderView } from "./components/CityView";
import { Modal, YieldRow } from "./components/ui";
const TourView = lazy(() => import("./tour/TourView"));

const LAYER_LABEL: Record<Layer, string> = { national: "National · 10 km hexes", micro: "Tartous coast · 1.5 km micro-hexes", ultra: "Safita · 250 m detail hexes" };
const DISTRICTS = ["Tartous", "Banyas", "Safita", "Dreikish", "Sheikh Badr", "Qadmous"];

export default function App() {
  const [data, setData] = useState<SyriaData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [lens, setLens] = useState<LensId>("terrain");
  const [selected, setSelected] = useState<Hex | null>(null);
  const [hover, setHover] = useState<{ h: Hex; x: number; y: number } | null>(null);
  const [modal, setModal] = useState<{ t: "city" | "wonder"; id: string } | { t: "about" } | null>(null);
  const [explorer, setExplorer] = useState(false);
  const [highlight, setHighlight] = useState<Highlight>(null);
  const [fly, setFly] = useState<FlyTarget | null>(null);
  const [camInfo, setCamInfo] = useState<{ scale: number; layer: Layer }>({ scale: 1, layer: "national" });
  const [showYields, setShowYields] = useState(false);
  const [showRoads, setShowRoads] = useState(true);
  const [satellite, setSatellite] = useState(true);
  const [tourId, setTourId] = useState<string | null>(null);
  const [tourMenu, setTourMenu] = useState(false);
  const [tours, setTours] = useState<{ id: string; label: string; title: string; lat: number; lon: number }[]>([]);
  useEffect(() => { fetch("./data/tours/index.json").then((r) => (r.ok ? r.json() : [])).then(setTours).catch(() => {}); }, []);
  const [lensOpen, setLensOpen] = useState(true);
  const hoverRaf = useRef(0);

  useEffect(() => {
    fetch("./data/syria.json").then((r) => { if (!r.ok) throw new Error(`${r.status}`); return r.json(); }).then(setData)
      .catch((e) => setErr(`Could not load data/syria.json (${e.message}). Run "npm run data" first.`));
  }, []);

  const flyTo = useCallback((x: number, y: number, scale: number) => setFly({ x, y, scale, key: Date.now() }), []);
  const onCamera = useCallback((c: Camera, layer: Layer) => {
    setCamInfo((p) => (p.layer === layer && Math.abs(p.scale - c.scale) / c.scale < 0.04 ? p : { scale: c.scale, layer }));
  }, []);
  const onHover = useCallback((h: Hex | null, x: number, y: number) => {
    cancelAnimationFrame(hoverRaf.current);
    hoverRaf.current = requestAnimationFrame(() => setHover(h ? { h, x, y } : null));
  }, []);

  const focusRegion = useCallback((kind: "gov" | "dist" | "sub", id: string) => {
    if (!data) return;
    const pool = kind === "gov" ? data.national : data.micro;
    const hs = pool.filter((h) => (kind === "gov" ? h.gov : kind === "dist" ? h.dist : h.sub) === id);
    if (!hs.length) return;
    const xs = hs.map((h) => h.x), ys = hs.map((h) => h.y);
    const w = Math.max(...xs) - Math.min(...xs) + 10, hgt = Math.max(...ys) - Math.min(...ys) + 10;
    const scale = Math.min(window.innerWidth / w, (window.innerHeight * 0.5) / hgt) * 0.8;
    flyTo((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2 + hgt * 0.25, Math.max(kind === "gov" ? 1 : 7, Math.min(kind === "gov" ? 8 : 40, scale)));
  }, [data, flyTo]);

  const jumps = useMemo(() => {
    if (!data) return [];
    const c = (id: string) => data.cities.find((x) => x.id === id)!;
    return [
      { label: "Syria", ...(() => { const f = fitSyria(window.innerWidth, window.innerHeight); return { x: f.x, y: f.y, s: f.scale }; })() },
      { label: "Tartous Coast", x: c("tartous").x + 14, y: c("tartous").y - 4, s: 9.5 },
      { label: "Safita", x: c("safita").x, y: c("safita").y, s: 75 },
      { label: "Arwad", x: data.wonders.find((w) => w.id === "arwad")!.x + 2, y: data.wonders.find((w) => w.id === "arwad")!.y, s: 40 },
      { label: "Damascus", x: c("damascus").x, y: c("damascus").y, s: 4 },
      { label: "Aleppo", x: c("aleppo").x, y: c("aleppo").y, s: 4 },
      { label: "Palmyra", x: data.wonders.find((w) => w.id === "palmyra")!.x, y: data.wonders.find((w) => w.id === "palmyra")!.y, s: 3.5 },
    ];
  }, [data]);

  if (err) return <div className="flex h-full items-center justify-center p-6 text-center text-amber-200">{err}</div>;
  if (!data) return (
    <div className="flex h-full flex-col items-center justify-center gap-3">
      <div className="civ-title text-4xl">SyriaCiv</div>
      <div className="text-sm text-stone-400 animate-pulse">Surveying the land…</div>
    </div>
  );

  const L = LENS_BY_ID[lens];
  const tourFor = (lat: number, lon: number) => tours.find((t) => Math.abs(t.lat - lat) < 0.012 && Math.abs(t.lon - lon) < 0.015);
  const city = modal?.t === "city" ? data.cities.find((c) => c.id === modal.id) : null;
  const wonder = modal?.t === "wonder" ? data.wonders.find((w) => w.id === modal.id) : null;

  return (
    <div className="relative h-full w-full select-none overflow-hidden">
      <MapCanvas data={data} lens={lens} highlight={highlight} selected={selected} showYields={showYields} showRoads={showRoads} satellite={satellite}
        onSelect={setSelected} onHover={onHover} onCity={(id) => setModal({ t: "city", id })} onWonder={(id) => setModal({ t: "wonder", id })}
        onCamera={onCamera} fly={fly} />

      {/* Top bar */}
      <div className="civ-panel absolute left-3 right-3 top-3 z-20 flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2">
        <div className="flex items-baseline gap-2">
          <span className="civ-title text-xl">SyriaCiv</span>
          <span className="hidden text-[11px] text-stone-400 sm:inline">Interactive data map · سوريا</span>
        </div>
        <span className="rounded-full border border-amber-700/60 bg-black/30 px-2.5 py-0.5 text-[11px] text-amber-200">{LAYER_LABEL[camInfo.layer]}</span>
        <div className="flex flex-wrap gap-1">
          {jumps.map((j) => <button key={j.label} className="civ-btn px-2 py-0.5 text-xs" onClick={() => flyTo(j.x, j.y, j.s)}>{j.label}</button>)}
        </div>
        <div className="ml-auto flex flex-wrap gap-1">
          <button className={`civ-btn px-2 py-0.5 text-xs ${showYields ? "active" : ""}`} onClick={() => setShowYields((v) => !v)}>Yields</button>
          <button className={`civ-btn px-2 py-0.5 text-xs ${showRoads ? "active" : ""}`} onClick={() => setShowRoads((v) => !v)}>Roads</button>
          <button className={`civ-btn px-2 py-0.5 text-xs ${satellite ? "active" : ""}`} onClick={() => setSatellite((v) => !v)} title="Esri World Imagery under the hexes">🛰 Satellite</button>
          {tours.length > 0 && <div className="relative">
            <button className={`civ-btn px-2 py-0.5 text-xs ${tourMenu ? "active" : ""}`} onClick={() => setTourMenu((v) => !v)}>🎥 3D Tours</button>
            {tourMenu && <div className="civ-panel absolute right-0 top-8 z-40 w-64 p-1.5">
              {tours.map((t) => <button key={t.id} className="block w-full rounded px-2 py-1.5 text-left text-xs hover:bg-white/10" onClick={() => { setTourId(t.id); setTourMenu(false); }}>🏛 {t.label}</button>)}
            </div>}
          </div>}
          <button className={`civ-btn px-2 py-0.5 text-xs ${explorer ? "active" : ""}`} onClick={() => { if (explorer) setHighlight(null); setExplorer(!explorer); }}>📊 Data Explorer</button>
          <button className="civ-btn px-2 py-0.5 text-xs" onClick={() => setModal({ t: "about" })}>Sources</button>
        </div>
      </div>

      {/* Lens bar */}
      <div className="civ-panel absolute left-3 top-[4.5rem] z-20 w-52 p-2 max-h-[calc(100%-6rem)] overflow-y-auto scroll-thin">
        <button className="civ-title flex w-full items-center justify-between px-1 pb-1 text-sm" onClick={() => setLensOpen((v) => !v)}>
          <span>Map Lenses ({LENSES.length})</span><span className="text-xs">{lensOpen ? "▾" : "▸"}</span>
        </button>
        {lensOpen && <div className="flex flex-col gap-1">
          {LENSES.map((l) => (
            <button key={l.id} title={l.desc} onClick={() => setLens(l.id)} className={`civ-btn flex items-center gap-2 px-2 py-1 text-left text-xs ${lens === l.id ? "active" : ""}`}>
              <span className="w-5 text-center text-sm">{l.icon}</span>{l.name}
            </button>
          ))}
        </div>}
        {/* legend */}
        <div className="mt-2 border-t border-amber-900/50 pt-2">
          <div className="text-[11px] text-stone-300 mb-1.5 leading-snug">{L.desc}</div>
          {Array.isArray(L.legend) ? (
            lens === "admin" ? (
              <div className="grid grid-cols-1 gap-0.5 text-[11px]">
                {(camInfo.layer === "national" ? data.governorates.map((g) => g.id) : DISTRICTS).map((n, i) => (
                  <button key={n} className="flex items-center gap-1.5 text-left hover:text-amber-200" onClick={() => camInfo.layer === "national" ? focusRegion("gov", n) : focusRegion("dist", n)}>
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: ADMIN_COLORS[(camInfo.layer === "national" ? i : i) % ADMIN_COLORS.length] }} />{n}
                  </button>))}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-0.5 text-[11px]">{L.legend.map((x) => <div key={x.label} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm border border-black/40" style={{ background: x.color }} />{x.label}</div>)}</div>
            )
          ) : (
            <div>
              <div className="h-2.5 rounded" style={{ background: `linear-gradient(90deg, ${[0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => (L.legend as { ramp: (t: number) => string }).ramp(t)).join(",")})` }} />
              <div className="mt-0.5 flex justify-between text-[10px] text-stone-400"><span>{L.legend.min}</span><span>{L.legend.max}</span></div>
            </div>
          )}
        </div>
        <div className="mt-2 border-t border-amber-900/50 pt-1.5 text-[10px] text-stone-500 leading-snug">
          Scroll / pinch to zoom · drag to pan · click a hex, city banner or wonder. Zoom into the coast for 1.5 km hexes, into Safita for 250 m.
        </div>
      </div>

      {/* Hover tooltip */}
      {hover && !selected && (
        <div className="pointer-events-none absolute z-30 rounded-md border border-amber-800/70 bg-[#0e151d]/95 px-2.5 py-1.5 text-xs shadow-lg"
          style={{ left: Math.min(hover.x + 16, window.innerWidth - 230), top: Math.min(hover.y + 12, window.innerHeight - 110) }}>
          <div className="font-semibold text-amber-100">{hover.h.island ? "Arwad Island" : TERRAIN[hover.h.t]?.name ?? hover.h.t}{hover.h.feat ? ` · ${hover.h.feat}` : ""}</div>
          <div className="text-stone-400">{[hover.h.sub, hover.h.dist, hover.h.gov].filter((v, i, a) => v && a.indexOf(v) === i).join(" · ") || "Mediterranean Sea"}</div>
          <div className="text-stone-300">{hover.h.e} m · {hover.h.land ? `${hover.h.rn ?? "—"} mm · ${fmt(hover.h.pop)} people` : "sea"}</div>
          <div className="mt-1"><YieldRow y={hover.h.yl} /></div>
        </div>
      )}

      {selected && <TileInspector hex={selected} data={data} onClose={() => setSelected(null)} onCity={(id) => setModal({ t: "city", id })} onWonder={(id) => setModal({ t: "wonder", id })} />}
      {explorer && <DataExplorer data={data} onClose={() => { setExplorer(false); setHighlight(null); }} highlight={highlight} onHighlight={setHighlight} onFocus={focusRegion} />}

      {/* scale bar */}
      {!explorer && <ScaleBar scale={camInfo.scale} />}

      {city && <CityView city={city} data={data} onClose={() => setModal(null)} onWonder={(id) => setModal({ t: "wonder", id })} onFly={flyTo} />}
      {wonder && <WonderView w={wonder} onTour={tourFor(wonder.lat, wonder.lon) ? () => { const t = tourFor(wonder.lat, wonder.lon)!; setModal(null); setTourId(t.id); } : undefined} onClose={() => setModal(null)} onFly={flyTo} onCity={(id) => setModal({ t: "city", id })}
        city={data.cities.find((c) => Math.hypot(c.x - wonder.x, c.y - wonder.y) < 4)} />}
      {tourId && <Suspense fallback={<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 text-amber-100">Loading 3D engine…</div>}><TourView tourId={tourId} onClose={() => setTourId(null)} /></Suspense>}
      {modal?.t === "about" && (
        <Modal onClose={() => setModal(null)}>
          <div className="p-6 space-y-3 text-sm">
            <h2 className="civ-title text-2xl">Data sources &amp; caveats</h2>
            <ul className="space-y-1.5">{data.meta.sources.map((s) => <li key={s.id}><b className="text-amber-200">{s.name}</b><div className="text-xs text-stone-400">{s.url} · {s.license}</div></li>)}</ul>
            <p className="text-stone-300"><b>Real data only.</b> No statistic in this map is hand-entered. Census figures are parsed from the CBS 2004 nāḥiya tables and the 2011 Statistical Abstract. 2015–2026 population comes from WorldPop gridded counts summed inside OCHA polygons. Climate is CHELSA, land cover is ESA WorldCover, and hazards are USGS, GEM and JRC. Terrain classes and Civ yields are documented rules applied to those inputs (README).</p>
            <p className="text-stone-300">Census tables matched to {data.meta.censusMatchedSubdistricts} of {data.meta.subdistrictsTotal} OCHA sub-districts{data.meta.censusUnmatched.length ? `; unmatched: ${data.meta.censusUnmatched.length} table(s)` : ""}. Where a figure has no source it is shown as “—”. Generated {new Date(data.meta.generated).toLocaleString()}.</p>
            {data.meta.osmFailed.length > 0 && <p className="text-amber-300">OSM layers that failed to download: {data.meta.osmFailed.join(", ")}</p>}
            <p className="text-xs text-stone-500">Map data © OpenStreetMap contributors (ODbL). Boundaries: OCHA COD-AB (CC BY-IGO). Not an authoritative statement on borders.</p>
          </div>
        </Modal>
      )}
    </div>
  );
}

function ScaleBar({ scale }: { scale: number }) {
  const target = 120 / scale; const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 50, 100, 200];
  const km = steps.reduce((b, s) => (s <= target ? s : b), steps[0]);
  return (
    <div className="pointer-events-none absolute bottom-4 right-4 z-10 text-[11px] text-amber-100">
      <div className="h-1.5 border-x-2 border-b-2 border-amber-200/80" style={{ width: km * scale }} />
      <div className="text-right">{km < 1 ? `${km * 1000} m` : `${km} km`}</div>
    </div>
  );
}
