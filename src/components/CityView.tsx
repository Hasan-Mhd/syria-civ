import type { City, Hex, SyriaData, Wonder } from "../types";
import { fmt } from "../lenses";
import { LineChart, Modal, Stat, YieldRow } from "./ui";
import { POI_LABEL } from "./TileInspector";

function sumYields(hs: Hex[]) {
  return hs.reduce((a, h) => ({ f: a.f + h.yl.f, p: a.p + h.yl.p, g: a.g + h.yl.g, s: a.s + h.yl.s, c: a.c + h.yl.c }), { f: 0, p: 0, g: 0, s: 0, c: 0 });
}
const SrcLink = ({ href, children }: { href?: string; children: string }) =>
  href ? <a href={href} target="_blank" rel="noreferrer" className="underline decoration-dotted hover:text-amber-300">{children}</a> : <>{children}</>;

export function CityView({ city, data, onClose, onWonder, onFly }: { city: City; data: SyriaData; onClose: () => void; onWonder: (id: string) => void; onFly: (x: number, y: number, scale: number) => void }) {
  const isTartous = city.govP === "SY10";
  const radius = isTartous ? 3.2 : 16;
  const pool = isTartous ? data.micro : data.national;
  const work = pool.filter((h) => h.land && Math.hypot(h.x - city.x, h.y - city.y) <= radius);
  const y = sumYields(work);
  const center = pool.find((h) => h.city === city.id) ?? work[0];
  const gov = data.governorates.find((g) => g.pcode === city.govP);
  const dist = isTartous && city.level <= 2 ? data.districts.find((d) => d.pcode === city.distP) : null;
  const subs = dist ? data.subdistricts.filter((s) => s.district === dist.id) : [];
  const nearbyWonders = data.wonders.filter((w) => Math.hypot(w.x - city.x, w.y - city.y) < (isTartous ? 14 : 40));
  const isSafita = city.id === "safita";
  const S = data.safita;
  const growth = city.pop2004 && city.pop2025 ? Math.round((city.pop2025 / city.pop2004 - 1) * 100) : null;
  const census = city.pop2004src?.[0];

  return (
    <Modal onClose={onClose} wide>
      <div className="relative overflow-hidden rounded-t-[10px] border-b border-amber-900/60 px-6 py-5" style={{ background: isTartous ? "linear-gradient(120deg,#16382a,#0f1d18 60%,#2a2410)" : "linear-gradient(120deg,#3a1414,#1a0f0f 60%,#2a2410)" }}>
        <div className="text-[11px] uppercase tracking-[.3em] text-amber-400/80">{city.level === 1 ? `Capital of ${gov?.id} Governorate` : `${city.dist} District · ${gov?.id} Governorate`}</div>
        <div className="flex flex-wrap items-end gap-x-4">
          <h1 className="civ-title text-4xl">{city.name}</h1>
          {city.ar && <span className="text-2xl text-amber-200/70 font-serif" dir="rtl">{city.ar}</span>}
        </div>
        {city.extract && <p className="mt-1 text-sm text-stone-300 max-w-3xl line-clamp-4">{city.extract} <span className="text-[10px] text-stone-500">— <SrcLink href={city.wiki}>Wikipedia</SrcLink> (CC BY-SA)</span></p>}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <YieldRow y={y} big />
          <span className="text-[11px] text-stone-400">from {work.length} worked tiles within {radius} km</span>
          <button className="civ-btn px-3 py-1 text-xs ml-auto" onClick={() => { onFly(city.x, city.y, isSafita ? 70 : isTartous ? 14 : 4); onClose(); }}>🔍 Zoom map here</button>
        </div>
      </div>

      <div className="grid gap-4 p-5 md:grid-cols-3">
        <div className="md:col-span-2 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <Stat label="Population 2004" value={fmt(city.pop2004)} sub={city.pop2004 ? `CBS census · ${city.pop2004kind}` : "not matched in census tables"} />
            <Stat label="Population 2025" value={fmt(city.pop2025)} sub={growth != null ? `WorldPop · ${growth >= 0 ? "+" : ""}${growth}% vs 2004` : "WorldPop R2025A"} />
            <Stat label="Elevation" value={`${center?.e ?? "—"} m`} sub="SRTM hex mean" />
            <Stat label="Rainfall" value={center?.rn != null ? `${center.rn} mm` : "—"} sub={center?.tc != null ? `CHELSA · ${center.tc} °C` : "CHELSA"} />
          </div>
          <div className="text-[10px] text-stone-500 -mt-2 space-y-0.5">
            {census && <div>2004: <SrcLink href={census}>CBS nāḥiya table (Internet Archive)</SrcLink>.</div>}
            {city.pop2025method && <div>2025: {city.pop2025method}. The 2004 and 2025 figures use different footprints, so treat growth as indicative.</div>}
          </div>

          {isSafita ? (
            <>
              <section>
                <h3 className="civ-title text-base mb-1">Population — Safita sub-district</h3>
                <LineChart series={S.subdistrictPopulation.filter((p) => p.pop != null).map((p) => ({ x: p.year, y: p.pop as number, flag: p.year === 2004 ? undefined : "model" }))} yLabel="residents" />
                <div className="text-[10px] text-stone-500">Gold: CBS 2004 census (sum of the sub-district's locality rows). Orange: WorldPop R2025A gridded counts summed inside the OCHA sub-district polygon (2026 is a WorldPop projection).
                  Town only: {S.townPopulation.map((p) => `${p.year}: ${fmt(p.pop ?? undefined)}`).join(" · ")}. No 1981 or 1994 locality figures are available from a primary source, so none are shown.</div>
              </section>
              <section>
                <h3 className="civ-title text-base mb-1">Elevation profile — the three hills</h3>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div><div className="text-xs text-stone-400">West → East through the Burj</div>
                    <LineChart series={S.profile.we.map((p) => ({ x: p.d, y: p.e }))} area color="#8fbf6a" xLabel="km" yLabel="m" markers={[{ x: S.profile.we[S.profile.we.length >> 1].d, label: "Burj" }]} /></div>
                  <div><div className="text-xs text-stone-400">South → North through the Burj</div>
                    <LineChart series={S.profile.ns.map((p) => ({ x: p.d, y: p.e }))} area color="#6fb0d8" xLabel="km" yLabel="m" markers={[{ x: S.profile.ns[S.profile.ns.length >> 1].d, label: "Burj" }]} /></div>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {S.hills.map((h) => <Stat key={h.name} label={h.name} value={`${h.srtm} m`} sub="SRTM local maximum" />)}
                </div>
                <div className="mt-2 rounded-md border border-amber-700/50 bg-amber-950/30 p-2.5 text-xs text-amber-100/90">
                  <b>Data check:</b> the project brief quotes ~{S.briefCitadelClaim} m at the citadel. SRTM gives
                  <b> {S.profile.burjSrtm} m</b> at the Burj (Wikidata coordinates) and a local peak of <b>{S.profile.peakSrtm.e} m</b>
                  {S.profile.townMeanSrtm != null && <>; built-up hexes (WorldCover) average {S.profile.townMeanSrtm} m</>}. The map uses SRTM.
                </div>
              </section>
              <section className="grid sm:grid-cols-2 gap-4">
                <div>
                  <h3 className="civ-title text-base mb-1">Trade links</h3>
                  <ul className="text-sm space-y-1">{S.links.map((l) => <li key={l.to}><b className="text-amber-200">{l.to}</b> <span className="text-stone-400">— {l.roadKm != null ? `${l.roadKm} km by road, ~${l.minutes} min` : "no road route"} · {l.straightKm} km {l.dir} straight line</span></li>)}</ul>
                  <div className="text-[10px] text-stone-500 mt-1">Road distance and time from OSRM over OpenStreetMap; endpoints are OCHA COD-AB capital points.</div>
                </div>
                <div>
                  <h3 className="civ-title text-base mb-1">Mapped in Safita sub-district</h3>
                  <div className="grid grid-cols-2 gap-x-3 text-xs">{Object.entries(S.osmCounts).sort((a, b) => b[1] - a[1]).map(([k, v]) => <div key={k} className="flex justify-between"><span className="text-stone-400">{POI_LABEL[k] ?? k}</span><span>{v}</span></div>)}</div>
                  <ul className="mt-1 list-disc pl-4 text-xs text-stone-300">{S.osmNamed.slice(0, 8).map((m) => <li key={m.name}>{m.name} <span className="text-stone-500">({POI_LABEL[m.kind] ?? m.kind})</span></li>)}</ul>
                  <div className="text-[10px] text-stone-500 mt-1">OpenStreetMap; counts reflect mapping completeness, not an official inventory.</div>
                </div>
              </section>
            </>
          ) : (city.pop2004 || city.pop2025) ? (
            <section>
              <h3 className="civ-title text-base mb-1">Population</h3>
              <LineChart series={[city.pop2004 ? { x: 2004, y: city.pop2004 } : null, city.pop2025 ? { x: 2025, y: city.pop2025, flag: "model" } : null].filter((p): p is { x: number; y: number; flag?: string } => !!p)} h={110} />
              <div className="text-[10px] text-stone-500">Gold: CBS census · orange: WorldPop gridded estimate.</div>
            </section>
          ) : null}

          {dist && (
            <section>
              <h3 className="civ-title text-base mb-1">{dist.id} District — sub-districts</h3>
              <div className="overflow-x-auto"><table className="w-full text-xs">
                <thead className="text-stone-400"><tr className="text-left"><th className="py-1">Sub-district</th><th className="text-right">Area km²</th><th className="text-right">2004 census</th><th className="text-right">2025 WorldPop</th><th className="text-right">Elev</th><th className="text-right">Rain mm</th><th className="text-right">Orchard km²</th><th className="text-right">🌾</th><th className="text-right">⚒</th><th className="text-right">🪙</th></tr></thead>
                <tbody>{subs.map((s) => <tr key={s.id} className="border-t border-white/5"><td className="py-1">{s.id}</td><td className="text-right">{s.area}</td><td className="text-right">{fmt(s.pop2004 ?? undefined)}</td><td className="text-right">{fmt(s.pop2025)}</td><td className="text-right">{s.elevMean} m</td><td className="text-right">{s.precipMean}</td><td className="text-right">{s.orchardKm2}</td><td className="text-right">{s.food}</td><td className="text-right">{s.production}</td><td className="text-right">{s.gold}</td></tr>)}</tbody>
              </table></div>
              <div className="text-[10px] text-stone-500 mt-1">District: 2004 census {fmt(dist.pop2004 ?? undefined)} · 2025 WorldPop {fmt(dist.pop2025)} · area {dist.area} km² (OCHA) · {dist.hospitals} hospitals and {dist.schools} schools mapped in OSM. Orchard area comes from OSM polygons only.</div>
            </section>
          )}
        </div>

        <div className="space-y-4">
          {city.thumb && <img src={city.thumb} alt={city.name} className="w-full rounded-md border border-white/10" />}
          <section><h3 className="civ-title text-base mb-1">Facilities nearby <span className="text-[10px] text-stone-500 font-normal">OSM</span></h3>
            {city.facilities.length ? <ul className="text-sm space-y-1">{city.facilities.map((f) => <li key={f.osm} className="flex gap-2"><span className="text-amber-400">◆</span><a className="hover:text-amber-300" href={`https://www.openstreetmap.org/${f.osm}`} target="_blank" rel="noreferrer">{f.name}</a> <span className="text-stone-500 text-xs">{POI_LABEL[f.kind] ?? f.kind}</span></li>)}</ul>
              : <div className="text-xs text-stone-500">No named hospitals, universities, ports or plants mapped within range.</div>}</section>
          {nearbyWonders.length > 0 && <section><h3 className="civ-title text-base mb-1">Wonders nearby</h3>
            <div className="flex flex-col gap-1.5">{nearbyWonders.map((w) => <button key={w.id} className="civ-btn px-2.5 py-1.5 text-left text-sm" onClick={() => onWonder(w.id)}>🏰 {w.name}</button>)}</div></section>}
          {gov && <section className="text-xs text-stone-400 rounded-md bg-black/25 p-2.5 space-y-0.5">
            <div className="civ-title text-sm mb-1">{gov.id} Governorate</div>
            <div>2004 census: {gov.pop2004 != null ? fmt(gov.pop2004) : gov.pop2004Partial != null ? `${fmt(gov.pop2004Partial)} (partial match)` : "—"}</div>
            <div>2011 CBS (31 Dec): {fmt(gov.pop2011 ?? undefined)}</div>
            <div>2025 WorldPop: {fmt(gov.pop2025)} · {gov.density}/km²</div>
            <div>Area {fmt(gov.area)} km² · rain {gov.precipMean} mm · {gov.tempMean} °C</div>
          </section>}
        </div>
      </div>
    </Modal>
  );
}

export function WonderView({ w, onClose, onFly, city, onCity, onTour }: { w: Wonder; onClose: () => void; onFly: (x: number, y: number, s: number) => void; city?: City; onCity?: (id: string) => void; onTour?: () => void }) {
  const era = w.inception ? (w.inception.startsWith("-") ? `${Number(w.inception.slice(1))} BCE` : `${Number(w.inception)} CE`) : null;
  return (
    <Modal onClose={onClose}>
      <div className="px-6 py-6 text-center" style={{ background: "radial-gradient(ellipse at top, rgba(216,178,74,.25), transparent 70%)" }}>
        <div className="text-[11px] uppercase tracking-[.35em] text-amber-400/80">{w.featured ? "Featured World Wonder" : "World Wonder"}</div>
        <h1 className="civ-title text-3xl mt-1">{w.name}</h1>
        {w.ar && <div className="text-xl text-amber-200/70 font-serif" dir="rtl">{w.ar}</div>}
        <div className="mt-2 text-sm text-stone-300">{[era && `Founded ${era}`, w.unescoId && `UNESCO World Heritage id ${w.unescoId}`].filter(Boolean).join(" · ")}</div>
        <div className="mt-3 flex justify-center"><YieldRow y={{ c: w.culture, g: w.gold }} big /></div>
        <div className="text-[10px] text-stone-500 mt-1">Culture = 2 + 3 if UNESCO-listed + ½·log₂({w.sitelinks} Wikipedia language editions), capped at 10</div>
      </div>
      <div className="px-6 pb-6">
        {w.thumb && <img src={w.thumb} alt={w.name} className="float-right ml-3 mb-2 w-40 rounded-md border border-white/10" />}
        <p className="text-sm leading-relaxed text-stone-200">{w.desc}</p>
        <div className="mt-2 text-[10px] text-stone-500">Text: <a className="underline" href={w.wiki} target="_blank" rel="noreferrer">Wikipedia</a> (CC BY-SA 4.0) · coordinates &amp; dates: Wikidata {w.qid}</div>
        <div className="mt-1 text-xs text-stone-500">{w.lat.toFixed(4)}°N, {w.lon.toFixed(4)}°E</div>
        <div className="mt-4 flex flex-wrap gap-2 clear-both">
          {onTour && <button className="civ-btn active px-3 py-1.5 text-sm" onClick={onTour}>🎥 3D tour</button>}
          <button className="civ-btn px-3 py-1.5 text-sm" onClick={() => { onFly(w.x, w.y, w.featured ? 70 : 14); onClose(); }}>🔍 Show on map</button>
          {city && onCity && <button className="civ-btn active px-3 py-1.5 text-sm" onClick={() => onCity(city.id)}>🏙 {city.name} City View</button>}
        </div>
      </div>
    </Modal>
  );
}
