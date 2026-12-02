import type { Hex, SyriaData } from "../types";
import { TERRAIN, WC_COLORS, fmt } from "../lenses";
import { Bar, Stat, YieldRow } from "./ui";

const LAYER_NAME = { national: "National · 10 km hex", micro: "Tartous · 1.5 km micro-hex", ultra: "Safita · 250 m detail hex" };
export const POI_LABEL: Record<string, string> = {
  hospital: "Hospitals", clinic: "Clinics", university: "Universities", college: "Colleges", school: "Schools", market: "Markets", worship: "Places of worship",
  fuel: "Fuel stations", power: "Power plants", dam: "Dams", airport: "Airfields", refinery: "Refineries", port: "Port facilities", industrial: "Industrial sites",
  quarry: "Quarries", castle: "Castles/forts", archaeological: "Archaeological sites", monument: "Monuments/ruins", museum: "Museums", oil_mill: "Olive presses",
  winery: "Wineries", landmark: "Landmarks", townhall: "Town halls",
};
const LU_COLOR: Record<string, string> = { olive: "#6b8e23", residential: "#b04a3c", greenhouse: "#dfe8ee", forest: "#2f7d2e", citrus: "#f0a030", orchard: "#8aa83a", scrub: "#5f7a3a", industrial: "#7a5c8a", quarry: "#9a9a9a" };
const Src = ({ children }: { children: string }) => <span className="ml-1 text-[9px] font-normal normal-case tracking-normal text-stone-500">{children}</span>;

export default function TileInspector({ hex, data, onClose, onCity, onWonder }: {
  hex: Hex; data: SyriaData; onClose: () => void; onCity: (id: string) => void; onWonder: (id: string) => void;
}) {
  const w = hex.wonder ? data.wonders.find((x) => x.id === hex.wonder) : null;
  const c = hex.city ? data.cities.find((x) => x.id === hex.city) : null;
  const seat = hex.dist ? data.cities.find((x) => x.dist === hex.dist && x.level <= 2) : null;
  const lu = hex.lu ? Object.entries(hex.lu).sort((a, b) => b[1] - a[1]).slice(0, 6) : [];
  const wc = hex.wc ? Object.entries(hex.wc).sort((a, b) => b[1] - a[1]).filter(([, v]) => v >= 0.02).slice(0, 6) : [];
  return (
    <div className="civ-panel absolute right-3 top-16 bottom-3 z-20 w-[min(340px,calc(100vw-1.5rem))] overflow-y-auto scroll-thin p-4">
      <button onClick={onClose} className="civ-btn absolute right-3 top-3 h-7 w-7 leading-none" aria-label="Close">×</button>
      <div className="text-[10px] uppercase tracking-widest text-amber-500/80">{LAYER_NAME[hex.layer ?? "national"]}</div>
      <h2 className="civ-title text-xl mt-0.5 pr-8">{hex.island ? "Arwad Island" : TERRAIN[hex.t]?.name ?? hex.t}</h2>
      <div className="text-xs text-stone-400 mt-0.5">
        {[hex.sub && `${hex.sub} sub-district`, hex.dist && `${hex.dist} district`, hex.gov].filter(Boolean).join(" · ") || "Territorial waters"}
      </div>
      <div className="text-[10px] text-stone-500">{hex.lat.toFixed(4)}°N, {hex.lon.toFixed(4)}°E{hex.feat && ` · feature: ${hex.feat}`}{hex.riv ? " · major river" : ""}</div>

      <div className="mt-3"><YieldRow y={hex.yl} big /></div>
      <div className="text-[9px] text-stone-500 mt-1">Yields are a game mapping of the measured values below (README).</div>

      {(w || c || seat) && (
        <div className="mt-3 flex flex-col gap-1.5">
          {w && <button className="civ-btn active px-3 py-2 text-left text-sm" onClick={() => onWonder(w.id)}>🏰 World Wonder: <b>{w.name}</b></button>}
          {c && <button className="civ-btn active px-3 py-2 text-left text-sm" onClick={() => onCity(c.id)}>🏙 City View: <b>{c.name}</b></button>}
          {!c && seat && <button className="civ-btn px-3 py-2 text-left text-sm" onClick={() => onCity(seat.id)}>🏛 {hex.dist} District View</button>}
        </div>
      )}

      <div className="mt-3 grid grid-cols-2 gap-1.5">
        <Stat label="Elevation · SRTM" value={`${hex.e} m`} sub={hex.land ? `max ${hex.em} m · relief ${hex.rl} m` : "sea"} />
        <Stat label="Population · WorldPop" value={fmt(hex.pop)} sub={hex.land ? `${fmt(hex.d)} /km² (2025)` : undefined} />
        {hex.land ? <>
          <Stat label="Rainfall · CHELSA" value={hex.rn != null ? `${hex.rn} mm/yr` : "—"} sub="1981–2010 mean" />
          <Stat label="Temperature · CHELSA" value={hex.tc != null ? `${hex.tc} °C` : "—"} sub="annual mean" />
        </> : null}
        <Stat label="Energy index" value={`${hex.en}/10`} sub="OSM plants, refineries, dams" />
        <Stat label="Trade index" value={`${hex.tr}/10`} sub={hex.rd ? `OSM road class ${hex.rd}` : "no major road"} />
      </div>

      {hex.land ? (
        <div className="mt-4">
          <div className="civ-title text-sm mb-1.5">Hazards — measured</div>
          <div className="grid grid-cols-2 gap-1.5">
            <Stat label="Quakes M≥4 · USGS" value={hex.qN} sub={`within ${hex.qR} km${hex.qMax ? ` · max M${hex.qMax}` : ""}`} />
            <Stat label="2023 shaking · ShakeMap" value={hex.mmi != null ? `MMI ${hex.mmi}` : "—"} sub="6 Feb 2023 M7.8" />
            <Stat label="Nearest fault · GEM" value={`${hex.flt} km`} sub={[hex.faultName, hex.faultSlip].filter(Boolean).join(" · ") || undefined} />
            <Stat label="100-yr flood · JRC" value={hex.fl != null ? `${Math.round(hex.fl * 100)} %` : "—"} sub={hex.fl ? `mean depth ${hex.fd} m` : "of hex area"} />
          </div>
        </div>
      ) : null}

      {wc.length > 0 && (
        <div className="mt-4">
          <div className="civ-title text-sm mb-1.5">Land cover<Src>ESA WorldCover 2021</Src></div>
          <div className="flex flex-col gap-1">{wc.map(([k, v]) => <Bar key={k} label={WC_COLORS[k]?.[0] ?? k} v={v} color={WC_COLORS[k]?.[1] ?? "#888"} />)}</div>
        </div>
      )}
      {lu.length > 0 && (
        <div className="mt-4">
          <div className="civ-title text-sm mb-1.5">Mapped land use<Src>OpenStreetMap polygons</Src></div>
          <div className="flex flex-col gap-1">{lu.map(([k, v]) => <Bar key={k} label={k} v={v} color={LU_COLOR[k] ?? "#c8c060"} />)}</div>
        </div>
      )}
      {hex.poi && (
        <div className="mt-4">
          <div className="civ-title text-sm mb-1.5">Mapped features<Src>OpenStreetMap</Src></div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs">
            {Object.entries(hex.poi).sort((a, b) => b[1] - a[1]).map(([k, v]) => <div key={k} className="flex justify-between"><span className="text-stone-400">{POI_LABEL[k] ?? k}</span><span className="tabular-nums">{v}</span></div>)}
          </div>
        </div>
      )}
      {hex.named?.length ? (
        <div className="mt-3 text-xs">
          <div className="civ-title text-sm mb-1">Named facilities<Src>OSM</Src></div>
          <ul className="list-disc pl-4 text-stone-300 space-y-0.5">
            {hex.named.map((n) => <li key={n.n}>{n.n} <span className="text-stone-500">({POI_LABEL[n.k] ?? n.k})</span></li>)}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
