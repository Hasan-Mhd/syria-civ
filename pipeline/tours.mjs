// 3D tour data: OpenStreetMap buildings (with real height / building:levels tags) and named
// features around famous sites. Centre coordinates and descriptions come from Wikidata / Wikipedia.
// Terrain (SRTM via Terrarium) and imagery are streamed by the browser at view time.
//   node pipeline/tours.mjs
import fs from "node:fs";
import path from "node:path";
import AdmZip from "adm-zip";
import { CACHE, overpass, cachedFetch } from "./lib.mjs";
import { readWindow, sampler } from "./sources/rasters.mjs";
import { wikiPlace } from "./sources/wiki.mjs";
import { TOURS } from "./registry.mjs";

const OUT = path.join(CACHE, "..", "..", "public", "data", "tours");
fs.mkdirSync(OUT, { recursive: true });
const M_LAT = 110574;

const num = (v) => { if (v == null) return null; const m = String(v).replace(",", ".").match(/-?\d+(\.\d+)?/); return m ? parseFloat(m[0]) : null; };
function heightOf(t) {
  const h = num(t.height) ?? num(t["building:height"]);
  if (h != null && h > 0 && h < 400) return { h, src: "height" };
  const lv = num(t["building:levels"]);
  if (lv != null && lv > 0 && lv < 80) return { h: lv * 3 + (num(t["roof:levels"]) ?? 0) * 3, src: "levels", levels: lv };
  return null;
}

// GHSL GHS-BUILT-H R2023A: average net building height (ANBH) per 100 m cell, epoch 2018, Mollweide (ESRI:54009).
// Used for OSM footprints that carry no height / building:levels tag.
// ESRI:54009 is spherical Mollweide on the WGS84 semi-major axis (PROJ uses a = 6378137, not the authalic radius).
const RM = 6378137;
function moll(lon, lat) {
  const p = (lat * Math.PI) / 180; let t = p;
  for (let i = 0; i < 60; i++) { const d = -(2 * t + Math.sin(2 * t) - Math.PI * Math.sin(p)) / (2 + 2 * Math.cos(2 * t)); t += d; if (Math.abs(d) < 1e-12) break; }
  return [((2 * Math.SQRT2) / Math.PI) * RM * ((lon * Math.PI) / 180) * Math.cos(t), Math.SQRT2 * RM * Math.sin(t)];
}
const GHSL = "https://jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/GHSL/GHS_BUILT_H_GLOBE_R2023A/GHS_BUILT_H_ANBH_E2018_GLOBE_R2023A_54009_100/V1-0/tiles/";
async function ghslTif(x, y) {
  const r = Math.floor((9000000 - y) / 1e6) + 1, c = Math.floor((x + 18041000) / 1e6) + 1;
  const name = `GHS_BUILT_H_ANBH_E2018_GLOBE_R2023A_54009_100_V1_0_R${r}_C${c}`;
  const dir = path.join(CACHE, "ghsl"), tif = path.join(dir, name + ".tif");
  if (!fs.existsSync(tif)) { const zip = await cachedFetch(GHSL + name + ".zip", `ghsl/${name}.zip`, { binary: true }); new AdmZip(zip).extractAllTo(dir, true); }
  return tif;
}

const index = [];
for (const T of TOURS) {
  const p = await wikiPlace(T.title);
  const lat = T.at?.lat ?? p.lat, lon = T.at?.lon ?? p.lon;
  const R = T.radius;
  const mLon = 111320 * Math.cos((lat * Math.PI) / 180);
  const dLat = R / M_LAT, dLon = R / mLon;
  const bb = `${(lat - dLat).toFixed(5)},${(lon - dLon).toFixed(5)},${(lat + dLat).toFixed(5)},${(lon + dLon).toFixed(5)}`;
  const osm = await overpass(`[out:json][timeout:180];(
    way["building"](${bb}); way["building:part"](${bb}); relation["building"](${bb});
    nwr["historic"]["name"](${bb}); nwr["tourism"~"attraction|museum|viewpoint"]["name"](${bb});
    nwr["amenity"="place_of_worship"]["name"](${bb}); nwr["memorial"]["name"](${bb}); nwr["man_made"~"tower|minaret|water_wheel"]["name"](${bb});
  );out geom tags;`, `tour_${T.id}`);
  const loc = (g) => [Math.round((g.lon - lon) * mLon * 10) / 10, Math.round((g.lat - lat) * M_LAT * 10) / 10];
  const [mx, my] = moll(lon, lat);
  let ghsl = null;
  try { const win = await readWindow(await ghslTif(mx, my), [mx - R * 1.6, my - R * 1.6, mx + R * 1.6, my + R * 1.6]); ghsl = sampler(win); } catch (e) { console.warn(`  ! GHSL ${T.id}: ${e.message}`); }
  const ghslAt = (g) => { if (!ghsl) return null; const [x, y] = moll(g.lon, g.lat); const v = ghsl(x, y); return v != null && v > 0 && v < 200 ? v : null; };
  const buildings = [], footprints = [], stops = [];
  for (const e of osm.elements) {
    const t = e.tags || {};
    const ring = e.type === "way" && e.geometry?.length > 3 ? e.geometry.map(loc) : null;
    if (ring && (t.building || t["building:part"])) {
      let H = heightOf(t);
      if (!H && !t["building:part"]) { const c = e.geometry.reduce((a, g) => ({ lon: a.lon + g.lon / e.geometry.length, lat: a.lat + g.lat / e.geometry.length }), { lon: 0, lat: 0 }); const v = ghslAt(c); if (v) H = { h: v, src: "ghsl" }; }
      if (H) buildings.push({ r: ring, h: Math.round(H.h * 10) / 10, mh: num(t.min_height) ?? (num(t["building:min_level"]) != null ? num(t["building:min_level"]) * 3 : 0), part: !!t["building:part"], src: H.src, roof: t["roof:shape"] || null, col: t["building:colour"] || t["roof:colour"] || null, n: t.name || null });
      else if (!t["building:part"]) footprints.push(ring);
    }
    const name = t["name:en"] || t.name;
    if (name && (t.historic || t.tourism || t.amenity === "place_of_worship" || t.memorial || t.man_made)) {
      const c = e.center ?? (e.lat != null ? e : e.geometry ? { lat: e.geometry.reduce((a, g) => a + g.lat, 0) / e.geometry.length, lon: e.geometry.reduce((a, g) => a + g.lon, 0) / e.geometry.length } : e.bounds ? { lat: (e.bounds.minlat + e.bounds.maxlat) / 2, lon: (e.bounds.minlon + e.bounds.maxlon) / 2 } : null);
      if (!c) continue;
      const [x, z] = loc(c);
      if (Math.hypot(x, z) > R * 0.9 || stops.some((s) => s.name === name)) continue;
      stops.push({ name, ar: t["name:ar"] || (t.name !== name ? t.name : null), kind: t.historic || t.tourism || t.memorial || t.man_made || "place of worship", x, z, osm: `${e.type}/${e.id}`, wd: t.wikidata || null });
    }
  }
  stops.sort((a, b) => (b.wd ? 1 : 0) - (a.wd ? 1 : 0) || Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
  const tour = { id: T.id, title: p.title, lat, lon, radius: R, zoom: T.zoom ?? 18, desc: p.extract, wiki: p.url, qid: p.qid, unescoId: p.unescoId ?? null, thumb: p.thumb,
    buildings, footprints, stops: stops.slice(0, 10), osmFailed: !!osm.failed,
    counts: { osmHeight: buildings.filter((b) => b.src !== "ghsl").length, ghslHeight: buildings.filter((b) => b.src === "ghsl").length, footprintsNoHeight: footprints.length } };
  fs.writeFileSync(path.join(OUT, `${T.id}.json`), JSON.stringify(tour));
  index.push({ id: T.id, title: p.title, label: T.label, lat, lon, thumb: p.thumb });
  console.log(`• ${T.label}: ${tour.counts.osmHeight} OSM-height + ${tour.counts.ghslHeight} GHSL-height buildings, ${footprints.length} footprints without height, ${tour.stops.length} stops`);
}
fs.writeFileSync(path.join(OUT, "index.json"), JSON.stringify(index));
