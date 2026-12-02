// SyriaCiv data pipeline — real, published data only.
// No hand-entered statistics: every number comes from a dataset listed in `sources`.
// Game-mechanic values (terrain class, yields) are deterministic transforms of those inputs,
// documented in README §"How real data becomes game mechanics".
//
//   node pipeline/build.mjs            (uses pipeline/cache when present)
//   node pipeline/build.mjs --refresh  (deletes the cache first)
import fs from "node:fs";
import path from "node:path";
import AdmZip from "adm-zip";
import {
  CACHE, cachedFetch, proj, unproj, hexCenter, pixelToHex, prepFeature, inPrepared,
  distToLines, simplify, elevationSampler, overpass, r1, r2, pip, bboxOfRing,
} from "./lib.mjs";
import { readWindow, eachPixel, sampler } from "./sources/rasters.mjs";
import { census2004, abstract2011, normAr, lev } from "./sources/census.mjs";
import { wikiPlace } from "./sources/wiki.mjs";
import { WONDER_TITLES, CITY_TITLES, SAFITA_LINKS } from "./registry.mjs";

const ROOT = path.resolve(CACHE, "..", "..");
const OUT = path.join(ROOT, "public", "data");
if (process.argv.includes("--refresh")) fs.rmSync(CACHE, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const S3 = Math.sqrt(3);
const log = (...a) => console.log("•", ...a);
const sources = [];
const src = (s) => { sources.push(s); return s.id; };
const B_SY = [35.5, 32.2, 42.5, 37.45];

// ============================================================ 1. OCHA COD-AB boundaries
log("OCHA COD-AB administrative boundaries (HDX)");
src({ id: "codab", name: "OCHA COD-AB Syria — admin 0–3 boundaries, capitals, neighbourhoods, populated places", url: "https://data.humdata.org/dataset/cod-ab-syr", license: "CC BY-IGO" });
const CODAB = path.join(CACHE, "codab");
if (!fs.existsSync(path.join(CODAB, "syr_admin3.geojson"))) {
  const zip = await cachedFetch("https://data.humdata.org/dataset/356a63e9-90aa-4b9c-a938-58ef24469c00/resource/ab4b6f19-3854-4b2b-8f5c-b5dc474a4c0c/download/syr_admin_boundaries.geojson.zip", "codab/syr_admin_boundaries.geojson.zip", { binary: true });
  new AdmZip(zip).extractAllTo(CODAB, true);
}
const rdC = (f) => JSON.parse(fs.readFileSync(path.join(CODAB, f), "utf8")).features;
const prep = (f, lvl) => { const p = prepFeature(f); const P = f.properties; return { ...p, name: P[`adm${lvl}_name`], ar: P[`adm${lvl}_name1`], pcode: P[`adm${lvl}_pcode`], parent: P[`adm${lvl - 1}_pcode`], area: P.area_sqkm, P }; };
const country = prepFeature(rdC("syr_admin0.geojson")[0]);
const govs = rdC("syr_admin1.geojson").map((f) => prep(f, 1));
const adm2 = rdC("syr_admin2.geojson").map((f) => prep(f, 2));
const adm3 = rdC("syr_admin3.geojson").map((f) => prep(f, 3));
const capitals = rdC("syr_admincapitals.geojson").map((f) => f.properties);
const neighborhoods = rdC("syr_neighborhoods.geojson").map((f) => ({ ...prepFeature(f), P: f.properties }));
const places = rdC("syr_populatedplaces.geojson").map((f) => f.properties);
const tartousGov = govs.find((g) => g.pcode === "SY10");
const tDists = adm2.filter((d) => d.parent === "SY10");
const tSubs = adm3.filter((s) => s.P.adm1_pcode === "SY10");
const distName = Object.fromEntries(adm2.map((d) => [d.pcode, d.name]));
log(`  ${govs.length} governorates, ${adm2.length} districts, ${adm3.length} sub-districts (Tartous: ${tDists.length} districts, ${tSubs.length} sub-districts)`);

const govAt = (lon, lat) => { for (const g of govs) if (inPrepared(g, lon, lat)) return g; return null; };
const coastCache = new Map();
function coastLon(lat) {
  const k = lat.toFixed(3); if (coastCache.has(k)) return coastCache.get(k);
  let v = null; for (let lon = 35.55; lon < 36.6; lon += 0.002) if (inPrepared(country, lon, lat)) { v = lon; break; }
  coastCache.set(k, v); return v;
}
const isSyrianSea = (lon, lat, maxKm) => {
  if (lat < 34.635 || lat > 35.925) return false;
  const c = coastLon(lat); if (c == null) return false;
  if (inPrepared(country, lon, lat)) return false;
  return lon < c + 0.012 && (c - lon) * 91.4 <= maxKm;
};
const bbOf = (u) => { let a = 99, b = 99, c = -99, d = -99; for (const p of u.polys) { a = Math.min(a, p.bb[0]); b = Math.min(b, p.bb[1]); c = Math.max(c, p.bb[2]); d = Math.max(d, p.bb[3]); } return [a, b, c, d]; };
const tBB = bbOf(tartousGov);
const T_WIN = [tBB[0] - 0.09, tBB[1] - 0.02, tBB[2] + 0.02, tBB[3] + 0.02];

// ============================================================ 2. Elevation (SRTM via Terrarium tiles)
log("Elevation tiles (AWS Terrain Tiles / Terrarium)");
src({ id: "terrarium", name: "AWS Terrain Tiles (Terrarium encoding) — SRTM, GMTED2010, ETOPO1", url: "https://registry.opendata.aws/terrain-tiles/", license: "Open data, attribution per source" });
const capByName = (n) => capitals.find((c) => c.name === n);
const safCap = capByName("Safita");
const SAF = { lon: safCap.x_coord, lat: safCap.y_coord };
const elevN = await elevationSampler(7, [35.4, 32.2, 42.5, 37.5]);
const elevM = await elevationSampler(11, T_WIN);
const ULTRA_BB = [SAF.lon - 0.05, SAF.lat - 0.042, SAF.lon + 0.05, SAF.lat + 0.042];
const elevU = await elevationSampler(13, ULTRA_BB);

// ============================================================ 3. OpenStreetMap (Overpass)
log("OpenStreetMap via Overpass");
src({ id: "osm", name: "OpenStreetMap contributors via Overpass API — facilities, roads, rivers, land use", url: "https://www.openstreetmap.org/copyright", license: "ODbL 1.0" });
const SY = `area["ISO3166-1"="SY"][admin_level=2]->.sy;`;
const TB = `${(tBB[1] - 0.02).toFixed(3)},${(tBB[0] - 0.08).toFixed(3)},${(tBB[3] + 0.02).toFixed(3)},${(tBB[2] + 0.02).toFixed(3)}`;
const osm = {
  poi: await overpass(`[out:json][timeout:240];${SY}(
    nwr["amenity"~"^(hospital|university|college|marketplace)$"](area.sy);
    nwr["power"="plant"](area.sy); nwr["waterway"="dam"](area.sy); nwr["aeroway"="aerodrome"](area.sy);
    nwr["landuse"~"^(industrial|quarry|port)$"](area.sy); nwr["industrial"~"refinery|port|oil"](area.sy);
    nwr["historic"~"^(castle|archaeological_site|fort|monument|ruins|city_gate|tower)$"](area.sy); nwr["tourism"="museum"](area.sy);
    nwr["harbour"](area.sy); nwr["man_made"="works"](area.sy);
  );out center tags;`, "poi_syria"),
  roads: await overpass(`[out:json][timeout:240];${SY}way["highway"~"^(motorway|trunk|primary)$"](area.sy);out geom;`, "roads_syria"),
  rivers: await overpass(`[out:json][timeout:180];${SY}way["waterway"="river"]["name"~"الفرات|العاصي|الخابور|البليخ|اليرموك|بردى|عفرين|الساجور|الكبير|Euphrates|Orontes|Khabur|Balikh"](area.sy);out geom;`, "rivers_syria"),
  tLand: await overpass(`[out:json][timeout:240];(
    way["landuse"~"^(orchard|farmland|greenhouse_horticulture|residential|forest|vineyard|industrial|quarry|meadow|plant_nursery)$"](${TB});
    way["natural"~"^(wood|scrub)$"](${TB});
  );out geom;`, "landuse_tartous"),
  tRoads: await overpass(`[out:json][timeout:180];way["highway"~"^(secondary|tertiary)$"](${TB});out geom;`, "roads2_tartous"),
  tPoi: await overpass(`[out:json][timeout:180];(
    nwr["amenity"~"^(school|hospital|clinic|place_of_worship|marketplace|fuel|university|college|townhall)$"](${TB});
    nwr["historic"](${TB}); nwr["man_made"~"^(works|water_tower|windmill|lighthouse)$"](${TB}); nwr["craft"~"oil_mill|winery"](${TB});
  );out center tags;`, "poi_tartous"),
};
for (const [k, v] of Object.entries(osm)) log(`  ${k}: ${v.elements.length} elements${v.failed ? " (FAILED)" : ""}`);
const ptOf = (e) => (e.lat != null ? [e.lon, e.lat] : e.center ? [e.center.lon, e.center.lat] : null);
const lineOf = (e) => (e.geometry || []).map((g) => proj(g.lon, g.lat));
function poiKind(t = {}) {
  if (t.amenity === "hospital") return "hospital"; if (t.amenity === "clinic") return "clinic";
  if (t.amenity === "university") return "university"; if (t.amenity === "college") return "college";
  if (t.amenity === "school") return "school"; if (t.amenity === "marketplace") return "market";
  if (t.amenity === "place_of_worship") return "worship"; if (t.amenity === "fuel") return "fuel"; if (t.amenity === "townhall") return "townhall";
  if (t.power === "plant") return "power"; if (t.waterway === "dam") return "dam"; if (t.aeroway === "aerodrome") return "airport";
  if (t.industrial && /refinery|oil/.test(t.industrial)) return "refinery";
  if (t.landuse === "port" || t.harbour || (t.industrial && /port/.test(t.industrial))) return "port";
  if (t.landuse === "industrial" || t.man_made === "works") return "industrial"; if (t.landuse === "quarry") return "quarry";
  if (t.craft === "oil_mill") return "oil_mill"; if (t.craft === "winery") return "winery";
  if (t.historic === "castle" || t.historic === "fort") return "castle"; if (t.historic === "archaeological_site") return "archaeological";
  if (t.historic) return "monument"; if (t.tourism === "museum") return "museum"; if (t.man_made) return "landmark";
  return null;
}
const NAMED = new Set(["hospital", "university", "college", "power", "dam", "airport", "refinery", "port", "castle", "archaeological", "museum", "market", "oil_mill"]);
const nameOf = (t = {}) => t["name:en"] || t.name || t["name:ar"] || null;
const roads = osm.roads.elements.filter((e) => e.geometry).map((e) => ({ cls: e.tags.highway, name: e.tags.ref || nameOf(e.tags) || "", pts: lineOf(e) }));
const roads2 = osm.tRoads.elements.filter((e) => e.geometry).map((e) => ({ cls: e.tags.highway, name: e.tags.ref || nameOf(e.tags) || "", pts: lineOf(e) }));
const rivers = osm.rivers.elements.filter((e) => e.geometry).map((e) => ({ name: e.tags["name:en"] || e.tags.name, pts: lineOf(e) }));
const MAJOR_RIVER = /Euphrates|الفرات|Khabur|الخابور|Orontes|العاصي|Balikh|البليخ/;
const majorRiverLines = rivers.filter((r) => MAJOR_RIVER.test(r.name || "")).map((r) => r.pts);
const allRiverLines = rivers.map((r) => r.pts);
const facilities = [];
for (const e of [...osm.poi.elements, ...osm.tPoi.elements]) {
  const k = poiKind(e.tags); const p = ptOf(e); const n = nameOf(e.tags);
  if (!k || !p || !n || !["hospital", "university", "college", "power", "refinery", "port", "airport", "dam", "museum", "market", "oil_mill"].includes(k)) continue;
  if (facilities.some((f) => f.name === n && f.kind === k)) continue;
  const [x, y] = proj(p[0], p[1]);
  facilities.push({ kind: k, name: n, lon: Math.round(p[0] * 1e4) / 1e4, lat: Math.round(p[1] * 1e4) / 1e4, x: r2(x), y: r2(y), osm: `${e.type}/${e.id}`,
    output: e.tags["plant:output:electricity"] || null, fuel: e.tags["plant:source"] || null });
}

// ============================================================ 4. Rasters: climate, population, land cover, flood
log("Rasters");
src({ id: "chelsa", name: "CHELSA V2.1 climatologies 1981–2010: BIO12 annual precipitation, BIO1 mean annual air temperature (30″)", url: "https://chelsa-climate.org", license: "CC BY 4.0" });
const CHELSA = (b) => `https://os.zhdk.cloud.switch.ch/chelsav2/GLOBAL/climatologies/1981-2010/bio/CHELSA_${b}_1981-2010_V.2.1.tif`;
const precipW = await readWindow(CHELSA("bio12"), B_SY), tempW = await readWindow(CHELSA("bio1"), B_SY);
const precipAt = sampler(precipW), tempAt = sampler(tempW);
const P_SCALE = (v) => v * 0.1, T_SCALE = (v) => v * 0.1 - 273.15; // CHELSA V2.1 bio12: 0.1 kg m⁻² yr⁻¹; bio1: 0.1 K
const precip = (lon, lat) => { const v = precipAt(lon, lat); return v == null ? null : Math.round(P_SCALE(v)); };
const temp = (lon, lat) => { const v = tempAt(lon, lat); return v == null ? null : r1(T_SCALE(v)); };

src({ id: "worldpop", name: "WorldPop Global2 R2025A — constrained population counts 2015–2030 (100 m; 1 km UN-adjusted)", url: "https://hub.worldpop.org/project/categories?id=3", license: "CC BY 4.0" });
const WP = (y, kind) => kind === "1km"
  ? `https://data.worldpop.org/GIS/Population/Global_2015_2030/R2025A/${y}/SYR/v1/1km_ua/constrained/syr_pop_${y}_CN_1km_R2025A_UA_v1.tif`
  : `https://data.worldpop.org/GIS/Population/Global_2015_2030/R2025A/${y}/SYR/v1/100m/constrained/syr_pop_${y}_CN_100m_R2025A_v1.tif`;
async function wpFile(y, kind) {
  const f = path.join(CACHE, "worldpop", kind === "1km" ? `syr_pop_${y}_CN_1km_UA.tif` : `syr_pop_${y}_CN_100m.tif`);
  if (!fs.existsSync(f)) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const r = await fetch(WP(y, kind), { signal: AbortSignal.timeout(600000) }); if (!r.ok) throw new Error(`WorldPop ${y} ${kind}: ${r.status}`);
    fs.writeFileSync(f, Buffer.from(await r.arrayBuffer())); log(`  downloaded WorldPop ${y} ${kind}`);
  }
  return f;
}
const wp1k = await readWindow(await wpFile(2025, "1km"), B_SY);
const wp100T = await readWindow(await wpFile(2025, "100m"), T_WIN);
const WP_YEARS = [2015, 2020, 2025, 2026];
const SAF_WIN = [SAF.lon - 0.12, SAF.lat - 0.1, SAF.lon + 0.12, SAF.lat + 0.1];
const wpSafita = {};
for (const y of WP_YEARS) wpSafita[y] = await readWindow(await wpFile(y, "100m"), SAF_WIN);

src({ id: "worldcover", name: "ESA WorldCover 10 m 2021 v200 land cover", url: "https://esa-worldcover.org", license: "CC BY 4.0" });
const WC_CLASSES = { 10: "tree", 20: "shrub", 30: "grass", 40: "crop", 50: "built", 60: "bare", 70: "snow", 80: "water", 90: "wetland", 95: "mangrove", 100: "moss" };
const wcTile = (la, lo) => `https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N${String(la).padStart(2, "0")}E${String(lo).padStart(3, "0")}_Map.tif`;
async function worldcover(bb, res) {
  const wins = [];
  for (let la = Math.floor(bb[1] / 3) * 3; la < bb[3]; la += 3) for (let lo = Math.floor(bb[0] / 3) * 3; lo < bb[2]; lo += 3) {
    const cl = [Math.max(bb[0], lo), Math.max(bb[1], la), Math.min(bb[2], lo + 3), Math.min(bb[3], la + 3)];
    if (cl[2] <= cl[0] || cl[3] <= cl[1]) continue;
    try { const w = await readWindow(wcTile(la, lo), cl, res); if (w) { w.nodata = 0; wins.push(w); } } catch (e) { console.warn(`  ! WorldCover N${la}E${lo}: ${e.message}`); }
  }
  return wins;
}
const wcN = await worldcover([35.6, 32.3, 42.4, 37.35], 0.0025);
const wcM = await worldcover(T_WIN, 0.0004);
const wcU = await worldcover(ULTRA_BB);

src({ id: "jrc_flood", name: "Copernicus EMS / JRC GloFAS global river flood hazard maps — 1-in-100-year flood depth (3″)", url: "https://data.jrc.ec.europa.eu/collection/id-0054", license: "CC BY 4.0" });
const JRC = (id) => `https://jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/CEMS-GLOFAS/flood_hazard/RP100/${id}_RP100_depth.tif`;
async function safeWin(url, ...a) {
  try { const f = path.join(CACHE, "jrc", url.split("/").pop()); if (!fs.existsSync(f)) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, await cachedFetch(url, "jrc/" + path.basename(f), { binary: true })); } return await readWindow(f, ...a); }
  catch (e) { console.warn(`  ! ${url.split("/").pop()}: ${e.message}`); return null; }
}
const floodN = [await safeWin(JRC("ID147_N40_E30"), [35.6, 32.3, 40, 37.35], 0.0025), await safeWin(JRC("ID158_N40_E40"), [40, 32.3, 42.4, 37.35], 0.0025)].filter(Boolean);
const floodM = [await safeWin(JRC("ID147_N40_E30"), T_WIN)].filter(Boolean);

// ============================================================ 5. Seismic sources
log("Seismic: USGS catalogue, USGS ShakeMap 2023, GEM active faults");
src({ id: "usgs_cat", name: "USGS ComCat earthquake catalogue, M ≥ 4.0, 1900–present", url: "https://earthquake.usgs.gov/fdsnws/event/1/", license: "Public domain (USGS)" });
const quakes = JSON.parse(await cachedFetch("https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&minlatitude=31&maxlatitude=38.6&minlongitude=34&maxlongitude=43.5&minmagnitude=4&starttime=1900-01-01&orderby=time", "usgs_m4_1900.geojson"))
  .features.map((f) => ({ lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], depth: f.geometry.coordinates[2], mag: f.properties.mag, time: f.properties.time, place: f.properties.place, xy: proj(f.geometry.coordinates[0], f.geometry.coordinates[1]) }));
log(`  ${quakes.length} USGS events M≥4`);
src({ id: "shakemap", name: "USGS ShakeMap us6000jllz — 6 Feb 2023 M7.8 Kahramanmaraş earthquake, MMI grid", url: "https://earthquake.usgs.gov/earthquakes/eventpage/us6000jllz/shakemap", license: "Public domain (USGS)" });
const smEvent = JSON.parse(await cachedFetch("https://earthquake.usgs.gov/fdsnws/event/1/query?eventid=us6000jllz&format=geojson", "shakemap_us6000jllz.json"));
const gridXml = await cachedFetch(smEvent.properties.products.shakemap[0].contents["download/grid.xml"].url, "shakemap_us6000jllz_grid.xml");
const shake = (() => {
  const spec = gridXml.match(/<grid_specification([^>]+)>/)[1];
  const g = (k) => parseFloat(spec.match(new RegExp(`${k}="([^"]+)"`))[1]);
  const fields = [...gridXml.matchAll(/<grid_field index="(\d+)" name="(\w+)"/g)].map((m) => m[2]);
  const mmiIdx = fields.indexOf("MMI");
  const nlon = g("nlon"), nlat = g("nlat"), lonMin = g("lon_min"), latMax = g("lat_max"), dlon = g("nominal_lon_spacing"), dlat = g("nominal_lat_spacing");
  const body = gridXml.slice(gridXml.indexOf("<grid_data>") + 11, gridXml.indexOf("</grid_data>")).trim().split(/\n/);
  const mmi = new Float32Array(nlon * nlat);
  for (let i = 0; i < body.length && i < mmi.length; i++) mmi[i] = parseFloat(body[i].trim().split(/\s+/)[mmiIdx]);
  return (lon, lat) => { const i = Math.round((lon - lonMin) / dlon), j = Math.round((latMax - lat) / dlat); return i < 0 || j < 0 || i >= nlon || j >= nlat ? null : r1(mmi[j * nlon + i]); };
})();
src({ id: "gem_faults", name: "GEM Global Active Faults Database (harmonized)", url: "https://github.com/GEMScienceTools/gem-global-active-faults", license: "CC BY-SA 4.0" });
const faultsAll = JSON.parse(await cachedFetch("https://raw.githubusercontent.com/GEMScienceTools/gem-global-active-faults/master/geojson/gem_active_faults_harmonized.geojson", "gem_active_faults.geojson")).features;
const faults = [];
for (const f of faultsAll) {
  const lines = f.geometry?.type === "LineString" ? [f.geometry.coordinates] : f.geometry?.type === "MultiLineString" ? f.geometry.coordinates : [];
  for (const l of lines) if (l.some(([lo, la]) => lo > 33.5 && lo < 44 && la > 30.5 && la < 39)) faults.push({ name: f.properties.name || f.properties.catalog_name || "unnamed", slip: f.properties.slip_type || null, pts: l.map(([lo, la]) => proj(lo, la)) });
}
log(`  ${faults.length} GEM fault traces near Syria`);

// ============================================================ 6. CBS census 2004 + Statistical Abstract 2011
log("CBS 2004 census (nāḥiya tables) and Statistical Abstract 2011");
src({ id: "cbs2004", name: "Syria Central Bureau of Statistics — General Census of Population and Housing 2004, nāḥiya locality tables (Internet Archive copies of cbssyr.sy)", url: "http://web.archive.org/web/2020/http://cbssyr.sy/new%20web%20site/General_census/census_2004/NH/", license: "Official statistics" });
src({ id: "cbs2011", name: "Syria Central Bureau of Statistics — Statistical Abstract 2011, Table 3/2 (population by governorate, 31/12/2011)", url: "http://web.archive.org/web/20250515030808/http://www.cbssyr.sy/yearbook/2011/Data-Chapter2/TAB-3-2-2011.htm", license: "Official statistics" });
const census = await census2004();
const sa2011 = await abstract2011();
const subCensus = new Map(); const unmatched = [];
for (const t of census) {
  if (!t.total || !t.nahiya) continue;
  const cands = adm3.filter((a) => a.P.adm1_pcode === t.govCode);
  const n = normAr(t.nahiya);
  let best = null, bd = 1e9;
  for (const a of cands) { const m = normAr(a.ar); const d = m.length >= 3 && n.length >= 3 && (n.startsWith(m) || m.startsWith(n)) ? Math.min(lev(n, m), 1) : lev(n, m); if (d < bd) { bd = d; best = a; } }
  if (best && bd <= Math.max(1, Math.floor(n.length / 4))) {
    const prev = subCensus.get(best.pcode);
    subCensus.set(best.pcode, { pop: (prev?.pop || 0) + t.total.pop, households: (prev?.households || 0) + t.total.households, male: (prev?.male || 0) + t.total.male, female: (prev?.female || 0) + t.total.female, tables: [...(prev?.tables || []), t.file], localities: [...(prev?.localities || []), ...t.localities] });
  } else unmatched.push(`${t.file} ${t.nahiya}`);
}
log(`  matched ${subCensus.size}/${adm3.length} sub-districts; unmatched tables: ${unmatched.length}${unmatched.length ? " → " + unmatched.slice(0, 8).join("; ") : ""}`);
const sumBy = (keyFn) => { const o = {}; for (const a of adm3) { const c = subCensus.get(a.pcode); if (!c) continue; const k = keyFn(a); o[k] = (o[k] || 0) + c.pop; } return o; };
const census2004ByGov = sumBy((a) => a.P.adm1_pcode), census2004ByDist = sumBy((a) => a.P.adm2_pcode);
const subsMissing = {}; for (const a of adm3) if (!subCensus.has(a.pcode)) { subsMissing[a.P.adm1_pcode] = (subsMissing[a.P.adm1_pcode] || 0) + 1; subsMissing[a.P.adm2_pcode] = (subsMissing[a.P.adm2_pcode] || 0) + 1; }
const latin = (s) => s.toLowerCase().replace(/^(al|as|ar|ad|ah)[- ]/, "").replace(/[^a-z]/g, "");
const sa2011ByGov = {};
for (const g of govs) { const k = Object.keys(sa2011.byGov).find((k) => normAr(sa2011.byGov[k].ar) === normAr(g.ar) || latin(k) === latin(g.name)); if (k) sa2011ByGov[g.pcode] = sa2011.byGov[k].total; }
log(`  CBS 2011 matched for ${Object.keys(sa2011ByGov).length}/${govs.length} governorates`);

// ============================================================ 7. Hex grids
function buildGrid({ spacing, bboxLL, accept }) {
  const s = spacing / S3; const [w, so, e, n] = bboxLL; const [x0, y0] = proj(w, n), [x1, y1] = proj(e, so);
  const hexes = [];
  for (let r = Math.floor(y0 / (1.5 * s)) - 1; r <= Math.ceil(y1 / (1.5 * s)) + 1; r++)
    for (let q = Math.floor(x0 / (S3 * s) - r / 2) - 1; q <= Math.ceil(x1 / (S3 * s) - r / 2) + 1; q++) {
      const [cx, cy] = hexCenter(q, r, s); const res = accept(cx, cy, s); if (res) hexes.push({ q, r, x: r2(cx), y: r2(cy), ...res });
    }
  return { s, spacing, hexes, area: (3 * S3 / 2) * s * s, index: new Map(hexes.map((h, i) => [`${h.q},${h.r}`, i])) };
}
const hexAt = (g, x, y) => { const [q, r] = pixelToHex(x, y, g.s); const i = g.index.get(`${q},${r}`); return i == null ? null : g.hexes[i]; };
const neighborsOf = (g, h) => [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]].map(([a, b]) => g.index.get(`${h.q + a},${h.r + b}`)).filter((i) => i != null).map((i) => g.hexes[i]);
const ring7 = (cx, cy, s, k) => { const p = [[cx, cy]]; for (let i = 0; i < 6; i++) { const a = (Math.PI / 180) * (60 * i - 30); p.push([cx + s * k * Math.cos(a), cy + s * k * Math.sin(a)]); } return p; };

log("Grids");
const NAT = buildGrid({ spacing: 10, bboxLL: [35.3, 32.25, 42.45, 37.4], accept: (cx, cy, s) => {
  const pts = ring7(cx, cy, s, 0.62).map(([x, y]) => unproj(x, y)); const g = {}; let inside = 0;
  for (const [lo, la] of pts) if (inPrepared(country, lo, la)) { inside++; const gv = govAt(lo, la); if (gv) g[gv.pcode] = (g[gv.pcode] || 0) + 1; }
  const [lon, lat] = unproj(cx, cy);
  if (inside >= 3) { const pc = Object.entries(g).sort((a, b) => b[1] - a[1])[0]?.[0]; return { lon, lat, land: true, govP: pc, gov: govs.find((x) => x.pcode === pc)?.name ?? null }; }
  if (isSyrianSea(lon, lat, 32)) return { lon, lat, land: false };
  return null;
} });
const MIC = buildGrid({ spacing: 1.5, bboxLL: [T_WIN[0], tBB[1] - 0.01, tBB[2] + 0.01, tBB[3] + 0.01], accept: (cx, cy) => {
  const [lon, lat] = unproj(cx, cy);
  if (inPrepared(tartousGov, lon, lat)) { const sub = tSubs.find((s) => inPrepared(s, lon, lat)); return { lon, lat, land: true, gov: "Tartous", govP: "SY10", subP: sub?.pcode, sub: sub?.name, distP: sub?.parent, dist: sub ? distName[sub.parent] : null }; }
  if (lat < tBB[3] && lat > Math.max(tBB[1], 34.64) && isSyrianSea(lon, lat, 6.5)) return { lon, lat, land: false };
  return null;
} });
// sub-districts too small to contain a hex centre (Arwad island) take the hex holding their polygon centroid
for (const s of tSubs) if (!MIC.hexes.some((h) => h.subP === s.pcode)) {
  const ring = [...s.polys].sort((a, b) => (b.bb[2] - b.bb[0]) * (b.bb[3] - b.bb[1]) - (a.bb[2] - a.bb[0]) * (a.bb[3] - a.bb[1]))[0].rings[0];
  const c = ring.reduce((a, p) => [a[0] + p[0] / ring.length, a[1] + p[1] / ring.length], [0, 0]);
  const h = hexAt(MIC, ...proj(c[0], c[1]));
  if (h) Object.assign(h, { land: true, gov: "Tartous", govP: "SY10", subP: s.pcode, sub: s.name, distP: s.parent, dist: distName[s.parent], island: true });
}
for (let pass = 0; pass < 4; pass++) for (const h of MIC.hexes) if (h.land && !h.subP) { const n = neighborsOf(MIC, h).find((n) => n.subP); if (n) Object.assign(h, { subP: n.subP, sub: n.sub, distP: n.distP, dist: n.dist }); }
const ULT = buildGrid({ spacing: 0.25, bboxLL: [SAF.lon - 0.04, SAF.lat - 0.033, SAF.lon + 0.04, SAF.lat + 0.033], accept: (cx, cy) => {
  const [lon, lat] = unproj(cx, cy); const sub = tSubs.find((s) => inPrepared(s, lon, lat));
  return { lon, lat, land: true, gov: "Tartous", govP: "SY10", subP: sub?.pcode, sub: sub?.name, distP: sub?.parent, dist: sub ? distName[sub.parent] : null };
} });
log(`  national ${NAT.hexes.length}, micro ${MIC.hexes.length}, ultra ${ULT.hexes.length}`);

// ============================================================ 8. Enrichment
function sampleElev(h, s, f, rings) {
  const pts = [[h.x, h.y]]; for (const k of rings) for (let i = 0; i < 6; i++) { const a = (Math.PI / 3) * i + (k > 0.5 ? Math.PI / 6 : 0); pts.push([h.x + s * k * Math.cos(a), h.y + s * k * Math.sin(a)]); }
  const v = pts.map(([x, y]) => f(...unproj(x, y))); const use = h.land ? v.filter((e) => e > -5) : v; const u = use.length ? use : v;
  h.e = Math.round(u.reduce((a, b) => a + b, 0) / u.length); h.emax = Math.round(Math.max(...u)); h.emin = Math.round(Math.min(...u)); h.relief = h.emax - h.emin;
}
function aggregate(grid, wins, fn) { for (const w of [].concat(wins)) eachPixel(w, (lon, lat, v) => { const h = hexAt(grid, ...proj(lon, lat)); if (h) fn(h, v, lon, lat); }); }
function enrich(grid, layer, { elev, rings, wc, flood, pop }) {
  for (const h of grid.hexes) {
    sampleElev(h, grid.s, elev, rings);
    if (!h.land && h.e > 2) h.e = -2; if (h.island) h.e = Math.max(h.e, 2);
    h.dRiv = r1(distToLines([h.x, h.y], allRiverLines)); h.dMaj = r1(distToLines([h.x, h.y], majorRiverLines));
    h.pop = 0; h._wc = {}; h._wcN = 0; h._fl = 0; h._flN = 0; h._fd = 0; h._p = 0; h._pN = 0; h._t = 0; h._tN = 0;
  }
  aggregate(grid, precipW, (h, v) => { h._p += P_SCALE(v); h._pN++; });
  aggregate(grid, tempW, (h, v) => { h._t += T_SCALE(v); h._tN++; });
  aggregate(grid, wc, (h, v) => { const k = WC_CLASSES[v]; if (k) { h._wc[k] = (h._wc[k] || 0) + 1; h._wcN++; } });
  aggregate(grid, flood, (h, v) => { if (h.land) { h._flN++; if (v > 0) { h._fl++; h._fd += v; } } });
  aggregate(grid, pop, (h, v) => { if (v > 0) h.pop += v; });
  const R = layer === "national" ? 50 : 25;
  for (const h of grid.hexes) {
    if (h.land) {
      h.rn = h._pN ? Math.round(h._p / h._pN) : precip(h.lon, h.lat);
      h.tc = h._tN ? r1(h._t / h._tN) : temp(h.lon, h.lat);
      if (h._wcN) { h.wc = {}; for (const k in h._wc) { const f = r2(h._wc[k] / h._wcN); if (f > 0) h.wc[k] = f; } }
      // JRC maps only cover river floodplains: pixels inside the hex footprint but outside the map count as dry
      if (flood.length) { const f0 = flood[0]; const px = grid.area / (f0.dLon * 111.32 * Math.cos((h.lat * Math.PI) / 180) * f0.dLat * 110.57); h.fl = r2(Math.min(1, h._fl / Math.max(px, h._flN, 1))); h.fd = h._fl ? r1(h._fd / h._fl) : 0; }
    } else h.rn = null;
    h.pop = Math.round(h.pop); h.dens = h.land ? Math.round(h.pop / grid.area) : 0;
    let n = 0, mx = 0;
    for (const q of quakes) { const d = Math.hypot(q.xy[0] - h.x, q.xy[1] - h.y); if (d < R) { n++; if (q.mag > mx) mx = q.mag; } }
    h.qN = n; h.qMax = mx || null; h.qR = R;
    let fd = 1e9, fn = null; for (const f of faults) { const d = distToLines([h.x, h.y], [f.pts]); if (d < fd) { fd = d; fn = f; } }
    h.fault = r1(fd); h.faultName = fn?.name ?? null; h.faultSlip = fn?.slip ?? null;
    h.mmi = shake(h.lon, h.lat);
    for (const k of ["_wc", "_wcN", "_fl", "_flN", "_fd", "_p", "_pN", "_t", "_tN"]) delete h[k];
  }
  for (const h of grid.hexes) { const nb = neighborsOf(grid, h); h.coastal = h.land ? nb.some((x) => !x.land) || nb.length < 6 && h.lon < 36.1 : nb.some((x) => x.land); }
}
enrich(NAT, "national", { elev: elevN, rings: [0.35, 0.75], wc: wcN, flood: floodN, pop: wp1k });
enrich(MIC, "micro", { elev: elevM, rings: [0.4, 0.8], wc: wcM, flood: floodM, pop: wp100T });
enrich(ULT, "ultra", { elev: elevU, rings: [0.5], wc: wcU, flood: floodM, pop: wp100T });

function roadAccess(grid, lines, tol) {
  const rank = { motorway: 3, trunk: 2, primary: 1.5, secondary: 1, tertiary: 0.5 };
  for (const rd of lines) for (let i = 1; i < rd.pts.length; i++) {
    const [ax, ay] = rd.pts[i - 1], [bx, by] = rd.pts[i]; const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (tol / 2)));
    for (let k = 0; k <= n; k++) { const h = hexAt(grid, ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n); if (h && h.land) h.rd = Math.max(h.rd ?? 0, rank[rd.cls] ?? 0.5); }
  }
}
roadAccess(NAT, roads, 4); roadAccess(MIC, [...roads, ...roads2], 0.6); roadAccess(ULT, [...roads, ...roads2], 0.1);
function assignPois(grid, elements) {
  const seen = new Set();
  for (const e of elements) {
    const id = `${e.type}/${e.id}`; if (seen.has(id)) continue; seen.add(id);
    const kind = poiKind(e.tags); const p = ptOf(e); if (!kind || !p) continue;
    const h = hexAt(grid, ...proj(p[0], p[1])); if (!h) continue;
    h.poi ??= {}; h.poi[kind] = (h.poi[kind] || 0) + 1;
    const n = nameOf(e.tags); if (n && NAMED.has(kind)) { h.named ??= []; if (h.named.length < 8 && !h.named.some((x) => x.n === n)) h.named.push({ k: kind, n }); }
  }
}
assignPois(NAT, osm.poi.elements); assignPois(MIC, [...osm.poi.elements, ...osm.tPoi.elements]); assignPois(ULT, [...osm.poi.elements, ...osm.tPoi.elements]);
function luKey(t) {
  if (t.landuse === "orchard") return /olive/.test(t.trees || t.produce || t.crop || "") ? "olive" : /citrus|orange|lemon/.test(t.trees || t.produce || "") ? "citrus" : "orchard";
  if (t.landuse === "greenhouse_horticulture") return "greenhouse";
  if (["farmland", "meadow", "plant_nursery"].includes(t.landuse)) return "farmland";
  if (t.landuse === "vineyard") return "vineyard"; if (t.landuse === "residential") return "residential";
  if (t.landuse === "forest" || t.natural === "wood") return "forest"; if (t.natural === "scrub") return "scrub";
  if (t.landuse === "industrial") return "industrial"; if (t.landuse === "quarry") return "quarry";
  return null;
}
function rasterize(grid, elements, step) {
  const cell = step * step;
  for (const e of elements) {
    const key = luKey(e.tags || {}); if (!key || !e.geometry || e.geometry.length < 4) continue;
    const ring = e.geometry.map((g) => proj(g.lon, g.lat)); const [a, b, c, d] = bboxOfRing(ring);
    for (let x = Math.floor(a / step) * step + step / 2; x < c; x += step) for (let y = Math.floor(b / step) * step + step / 2; y < d; y += step) {
      if (!pip([x, y], ring)) continue; const h = hexAt(grid, x, y); if (!h || !h.land) continue;
      h.lu ??= {}; h.lu[key] = (h.lu[key] || 0) + cell / grid.area;
    }
  }
  for (const h of grid.hexes) if (h.lu) for (const k in h.lu) h.lu[k] = r2(Math.min(1, h.lu[k]));
}
rasterize(MIC, osm.tLand.elements, 0.15); rasterize(ULT, osm.tLand.elements, 0.03);

// ============================================================ 9. Terrain (deterministic rules on real inputs)
const dominant = (wc) => (wc ? Object.entries(wc).sort((a, b) => b[1] - a[1])[0]?.[0] : null);
function classify(h, layer) {
  if (!h.land) return h.coastal ? "coast" : "ocean";
  if (h.island) return "island";
  if ((h.wc?.water ?? 0) > 0.5) return "lake";
  const coastRange = h.lon < 36.42 && h.lat > 34.62;
  const mtn = layer === "national" ? (h.e > 1250 || (h.relief > 650 && h.e > 700)) : (h.e > 900 || (h.relief > 220 && h.e > 600));
  const hill = layer === "national" ? (h.relief > 250 || h.e > 750) : (h.relief > 70 || h.e > 250);
  if (mtn) return coastRange ? "coastal_range" : "mountains";
  if (hill) return coastRange ? "coastal_hills" : "hills";
  const dom = dominant(h.wc);
  if (h.dMaj < (layer === "national" ? 5.5 : 1.2) && h.e < 520 && (h.wc?.crop ?? 0) > 0.25) return "floodplain";
  if (coastRange && h.e < 160) return "coastal_plain";
  if (dom === "bare") return (h.rn ?? 0) < 150 ? "desert" : "steppe";
  if (dom === "grass" || dom === "shrub") return (h.rn ?? 0) < 250 ? "steppe" : "grassland";
  if (dom === "crop" || dom === "tree") return (h.rn ?? 0) >= 350 ? "grassland" : "plains";
  return (h.rn ?? 0) >= 350 ? "grassland" : (h.rn ?? 0) >= 200 ? "plains" : "steppe";
}
for (const h of NAT.hexes) h.t = classify(h, "national");
for (const h of MIC.hexes) h.t = classify(h, "micro");
for (const h of ULT.hexes) {
  let m = 0; for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; m += elevU(...unproj(h.x + 0.6 * Math.cos(a), h.y + 0.6 * Math.sin(a))); }
  h.rel = Math.round(h.e - m / 8); h.t = h.rel > 18 ? "summit" : h.rel < -18 ? "valley" : h.relief > 25 ? "hillside" : "plateau";
}
for (const g of [NAT, MIC, ULT]) for (const h of g.hexes) {
  if (!h.land) continue;
  const L = h.lu || {}, W = h.wc || {};
  const cand = [["urban", Math.max(L.residential || 0, W.built || 0)], ["olives", (L.olive || 0) + (L.orchard || 0) * 0.5], ["citrus", L.citrus || 0],
    ["greenhouses", (L.greenhouse || 0) * 2], ["woods", Math.max((L.forest || 0) + (L.scrub || 0) * 0.5, W.tree || 0)], ["farmland", Math.max(L.farmland || 0, W.crop || 0)],
    ["industry", (L.industrial || 0) * 1.5], ["quarry", L.quarry || 0]];
  cand.sort((a, b) => b[1] - a[1]);
  if (cand[0][1] >= (g === NAT ? 0.3 : 0.2)) h.feat = cand[0][0];
  if (g === NAT && h.feat === "farmland" && h.t === "floodplain") h.feat = "irrigation";
}

// ============================================================ 10. Wonders, cities, yields
log("Wikipedia / Wikidata");
src({ id: "wikipedia", name: "Wikipedia page summaries (text CC BY-SA 4.0) and Wikidata (CC0) — coordinates, inception, UNESCO status", url: "https://www.wikidata.org", license: "CC BY-SA 4.0 / CC0" });
const wonders = [];
for (const w of WONDER_TITLES) {
  try {
    const p = await wikiPlace(w.title); if (p.lat == null) { console.warn(`  ! no coordinates for ${w.title}`); continue; }
    const [x, y] = proj(p.lon, p.lat);
    const culture = Math.min(10, 2 + (p.unescoId ? 3 : 0) + Math.round(Math.log2(Math.max(1, p.sitelinks)) / 2));
    wonders.push({ id: w.id, featured: !!w.featured, name: p.title, ar: p.labelAr, lat: p.lat, lon: p.lon, x: r2(x), y: r2(y), qid: p.qid,
      unescoId: p.unescoId, inception: p.inception, sitelinks: p.sitelinks, desc: p.extract, wiki: p.url, thumb: p.thumb, culture, gold: p.unescoId ? 2 : 1 });
  } catch (e) { console.warn(`  ! ${w.title}: ${e.message}`); }
}
log(`  ${wonders.length} wonders`);
const cities = [];
for (const c of capitals.filter((c) => c.adm_p_lvl <= 2)) {
  const id = c.name.toLowerCase().replace(/[^a-z]+/g, "_").replace(/^_|_$/g, "");
  if (cities.some((x) => x.id === id)) continue;
  const [x, y] = proj(c.x_coord, c.y_coord);
  const a3 = c.adm3_pcode ? null : adm3.find((a) => inPrepared(a, c.x_coord, c.y_coord));
  const gp = c.adm1_pcode || a3?.P.adm1_pcode, dp = c.adm2_pcode || a3?.P.adm2_pcode;
  const nb = c.adm_p_lvl <= 1 ? neighborhoods.find((n) => n.P.adm3_pcode === (c.adm3_pcode || a3?.pcode)) : null;
  cities.push({ id: nb ? nb.P.adm4_en.toLowerCase().replace(/[^a-z]+/g, "_") : id, name: nb?.P.adm4_en || c.name, ocha: c.name, arCity: nb?.P.adm4_ar ?? null, lon: c.x_coord, lat: c.y_coord, x: r2(x), y: r2(y), level: c.adm_p_lvl, govP: gp, gov: govs.find((g) => g.pcode === gp)?.name, distP: dp, dist: dp ? distName[dp] : null, subP: c.adm3_pcode || a3?.pcode });
}
const placeXY = places.map((p) => ({ ...p, xy: proj(p.point_x, p.point_y) }));
for (const c of cities) {
  const pl = placeXY.filter((p) => p.adm3_pcode === c.subP);
  const self = pl.length ? pl.reduce((m, p) => (Math.hypot(p.xy[0] - c.x, p.xy[1] - c.y) < Math.hypot(m.xy[0] - c.x, m.xy[1] - c.y) ? p : m), pl[0]) : null;
  c.ar = c.arCity || self?.featurename_ar || null; c._self = self; c._pl = pl; delete c.arCity;
  // 2004 census: tables whose header city (مدينة) is this town (governorate centres span several tables)…
  const ct = census.find((t) => t.govCode === c.govP && t.city && t.cityTotal && c.ar && lev(normAr(t.city), normAr(c.ar)) <= 1);
  if (ct) { c.pop2004 = ct.cityTotal.pop; c.pop2004src = [ct.source]; c.pop2004kind = `city (sum of ${ct.quarters.length} quarters)`; continue; }
  // …otherwise the locality row of the same name in its sub-district table
  const sc = c.subP && subCensus.get(c.subP);
  if (sc && c.ar) {
    const n = normAr(c.ar);
    const loc = sc.localities.filter((l) => { const m = normAr(l.name); return m === n || m === normAr("مدينة " + c.ar) || m === normAr(c.ar + " مدينة"); }).sort((a, b) => b.pop - a.pop)[0];
    if (loc) { c.pop2004 = loc.pop; c.pop2004src = sc.tables.map((f) => census.find((t) => t.file === f)?.source); c.pop2004kind = `locality "${loc.name}"`; }
  }
}
// 2025 population: WorldPop pixels in OCHA neighbourhood polygons (13 governorate centres),
// else pixels whose nearest OCHA populated place (within the same sub-district) is the town.
function wpCityPop(c, win) {
  const neigh = c.level <= 1 ? neighborhoods.filter((n) => n.P.adm3_pcode === c.subP) : [];
  let sum = 0;
  if (neigh.length) {
    eachPixel(win, (lon, lat, v) => { if (v > 0 && neigh.some((n) => inPrepared(n, lon, lat))) sum += v; });
    return { pop: Math.round(sum), method: `WorldPop pixels inside ${neigh.length} OCHA neighbourhood polygons` };
  }
  const pl = c._pl, self = c._self; if (!self) return null;
  eachPixel(win, (lon, lat, v) => {
    if (v <= 0 || Math.abs(lon - c.lon) > 0.08 || Math.abs(lat - c.lat) > 0.08) return;
    const [x, y] = proj(lon, lat); let best = null, bd = 1e9;
    for (const p of pl) { const d = (p.xy[0] - x) ** 2 + (p.xy[1] - y) ** 2; if (d < bd) { bd = d; best = p; } }
    if (best === self && bd < 9) sum += v;
  });
  return { pop: Math.round(sum), method: `WorldPop pixels nearest to OCHA place "${self.featurename_en}" (Thiessen among ${pl.length} places of sub-district ${c.subP}, ≤3 km)` };
}
for (const c of cities) {
  const win = c.govP === "SY10" ? wp100T : await readWindow(await wpFile(2025, "100m"), [c.lon - 0.2, c.lat - 0.2, c.lon + 0.2, c.lat + 0.2]);
  const r = wpCityPop(c, win); if (r) { c.pop2025 = r.pop; c.pop2025method = r.method; }
  const t = CITY_TITLES[c.name] || CITY_TITLES[c.ocha];
  if (t || c.level <= 1 || c.govP === "SY10") { try { const p = await wikiPlace(t || c.name); c.wiki = p.url; c.extract = p.extract; c.thumb = p.thumb; } catch { /* no article */ } }
  c.facilities = facilities.filter((f) => Math.hypot(f.x - c.x, f.y - c.y) < (c.level <= 1 ? 10 : 6)).slice(0, 14).map((f) => ({ kind: f.kind, name: f.name, osm: f.osm }));
}
log(`  ${cities.length} capitals; 2004 census matched for ${cities.filter((c) => c.pop2004).length}, WorldPop 2025 for ${cities.filter((c) => c.pop2025).length}`);
for (const g of [NAT, MIC, ULT]) {
  for (const w of wonders) { const h = hexAt(g, w.x, w.y); if (h) h.wonder = w.id; }
  for (const c of cities) { const h = hexAt(g, c.x, c.y); if (h && h.land) h.city = c.id; }
}

// Yields — game mapping of the real inputs above (README documents every term)
const FOOD = { ocean: 1, coast: 1, lake: 2, island: 1, floodplain: 3, coastal_plain: 2, grassland: 2, plains: 1, hills: 1, coastal_hills: 1, coastal_range: 0, mountains: 0, steppe: 1, desert: 0, summit: 0, hillside: 1, valley: 2, plateau: 1 };
const PROD = { ocean: 0, coast: 0, lake: 0, island: 0, floodplain: 0, coastal_plain: 0, grassland: 0, plains: 1, hills: 2, coastal_hills: 2, coastal_range: 1, mountains: 1, steppe: 1, desert: 0, summit: 2, hillside: 1, valley: 0, plateau: 1 };
const wById = Object.fromEntries(wonders.map((w) => [w.id, w]));
function yields(h, layer) {
  const P = h.poi || {}, L = h.lu || {}, Wc = h.wc || {}, W = h.wonder ? wById[h.wonder] : null;
  let f = FOOD[h.t] ?? 0, p = PROD[h.t] ?? 0, g = 0, s = 0, c = 0;
  if (h.land) { f += Math.round(3 * (Wc.crop || 0)); if ((h.rn ?? 0) >= 600) f++; if ((h.rn ?? 0) >= 950) f++; if (h.dRiv < (layer === "national" ? 4 : 0.6)) f++; }
  if (!h.land && h.coastal) { f++; g++; }
  f += Math.round(3 * ((L.olive || 0) + (L.orchard || 0) + (L.citrus || 0) + (L.vineyard || 0)) + 5 * (L.greenhouse || 0) + 2 * (L.farmland || 0));
  p += 2 * (P.power || 0) + 3 * (P.refinery || 0) + Math.min(2, P.quarry || 0) + (P.dam ? 1 : 0) + (P.oil_mill ? 1 : 0);
  p += layer === "national" ? Math.min(3, Math.round(Math.log2(1 + (P.industrial || 0)))) : Math.min(3, P.industrial || 0);
  p += Math.round(6 * (L.industrial || 0) + 4 * (L.quarry || 0) + 2 * (Wc.tree || 0));
  const pt = layer === "national" ? [2e4, 1e5, 5e5, 1e6] : layer === "micro" ? [1500, 6000, 25000, 80000] : [300, 1200, 3000, 8000];
  g += pt.filter((t) => h.pop >= t).length + ((h.rd ?? 0) >= 2 ? 1 : 0) + ((h.rd ?? 0) >= 3 ? 1 : 0) + Math.min(2, P.market || 0) + (P.airport ? 1 : 0) + (P.port ? 2 : 0) + Math.round(2 * (Wc.built || 0));
  s += Math.min(6, 2 * (P.university || 0)) + Math.min(2, P.college || 0) + (layer !== "national" ? Math.floor((P.school || 0) / 4) : 0);
  c += Math.min(4, 2 * (P.castle || 0) + (P.archaeological || 0) + Math.floor((P.monument || 0) / 2) + (P.museum || 0));
  if (W) { c += W.culture; g += W.gold; }
  h.yl = { f: Math.min(10, f), p: Math.min(10, p), g: Math.min(10, g), s: Math.min(10, s), c: Math.min(10, c) };
  h.energy = Math.min(10, 3 * (P.power || 0) + 3 * (P.refinery || 0) + (P.dam ? 2 : 0) + (P.industrial ? 1 : 0));
  h.trade = Math.min(10, Math.round((h.rd ?? 0) * 1.5) + (P.port ? 3 : 0) + (P.airport ? 2 : 0) + Math.min(2, P.market || 0) + (!h.land && h.coastal ? 1 : 0));
}
for (const [g, layer] of [[NAT, "national"], [MIC, "micro"], [ULT, "ultra"]]) for (const h of g.hexes) yields(h, layer);

// ============================================================ 11. Admin statistics (Data Explorer)
log("Admin statistics");
function wpByUnit(win, units) { const o = {}; eachPixel(win, (lon, lat, v) => { if (v <= 0) return; for (const u of units) if (inPrepared(u, lon, lat)) { o[u.pcode] = (o[u.pcode] || 0) + v; break; } }); return o; }
const wpGov = wpByUnit(wp1k, govs), wpDist = wpByUnit(wp100T, tDists), wpSub = wpByUnit(wp100T, tSubs);
const quakesIn = (u) => quakes.filter((q) => inPrepared(u, q.lon, q.lat)).length;
function unitStats(hexes, keyOf, area) {
  const o = {};
  for (const h of hexes) {
    if (!h.land) continue; const k = keyOf(h); if (!k) continue;
    const a = (o[k] ??= { n: 0, f: 0, p: 0, g: 0, s: 0, c: 0, e: 0, emax: -1e9, rn: 0, rnN: 0, tc: 0, tcN: 0, fl: 0, flN: 0, hosp: 0, uni: 0, school: 0, orch: 0, green: 0, crop: 0, tree: 0, built: 0, energy: 0, trade: 0, mmi: 0 });
    a.n++; a.f += h.yl.f; a.p += h.yl.p; a.g += h.yl.g; a.s += h.yl.s; a.c += h.yl.c; a.e += h.e; a.emax = Math.max(a.emax, h.emax);
    if (h.rn != null) { a.rn += h.rn; a.rnN++; } if (h.tc != null) { a.tc += h.tc; a.tcN++; } if (h.fl != null) { a.fl += h.fl; a.flN++; }
    a.hosp += h.poi?.hospital || 0; a.uni += h.poi?.university || 0; a.school += h.poi?.school || 0;
    a.orch += ((h.lu?.olive || 0) + (h.lu?.orchard || 0) + (h.lu?.citrus || 0)) * area; a.green += (h.lu?.greenhouse || 0) * area;
    a.crop += (h.wc?.crop || 0) * area; a.tree += (h.wc?.tree || 0) * area; a.built += (h.wc?.built || 0) * area;
    a.energy += h.energy; a.trade += h.trade; a.mmi = Math.max(a.mmi, h.mmi ?? 0);
  }
  return o;
}
const mk = (u, a, extra) => ({
  id: u.name, ar: u.ar, pcode: u.pcode, area: Math.round(u.area), hexes: a?.n ?? 0, ...extra,
  food: a?.f ?? 0, production: a?.p ?? 0, gold: a?.g ?? 0, science: a?.s ?? 0, culture: a?.c ?? 0, energy: a?.energy ?? 0, trade: a?.trade ?? 0,
  elevMean: a ? Math.round(a.e / a.n) : null, elevMax: a?.emax ?? null, precipMean: a?.rnN ? Math.round(a.rn / a.rnN) : null, tempMean: a?.tcN ? r1(a.tc / a.tcN) : null,
  floodShare: a?.flN ? r2((a.fl / a.flN) * 100) : null, quakesM4: quakesIn(u), mmi2023Max: a?.mmi || null,
  hospitals: a?.hosp ?? 0, universities: a?.uni ?? 0, schools: a?.school ?? 0, orchardKm2: a ? r1(a.orch) : 0, greenhouseKm2: a ? r1(a.green) : 0,
  cropKm2: a ? Math.round(a.crop) : 0, treeKm2: a ? Math.round(a.tree) : 0, builtKm2: a ? r1(a.built) : 0,
});
const growth = (a, b) => (a && b ? r1((b / a - 1) * 100) : null);
const gS = unitStats(NAT.hexes, (h) => h.govP, NAT.area);
const governorates = govs.map((g) => { const pop2025 = Math.round(wpGov[g.pcode] || 0), complete = !subsMissing[g.pcode], pop2004 = complete ? census2004ByGov[g.pcode] ?? null : null;
  return mk(g, gS[g.pcode], { pop2004, pop2004Partial: complete ? null : census2004ByGov[g.pcode] ?? null, pop2011: sa2011ByGov[g.pcode] ?? null, pop2025, density: Math.round(pop2025 / g.area), growthPct: growth(pop2004, pop2025) }); });
const dS = unitStats(MIC.hexes, (h) => h.distP, MIC.area), sS = unitStats(MIC.hexes, (h) => h.subP, MIC.area);
const districts = tDists.map((d) => { const pop2025 = Math.round(wpDist[d.pcode] || 0), pop2004 = subsMissing[d.pcode] ? null : census2004ByDist[d.pcode] ?? null;
  return mk(d, dS[d.pcode], { pop2004, pop2025, density: Math.round(pop2025 / d.area), growthPct: growth(pop2004, pop2025), seat: cities.find((c) => c.distP === d.pcode)?.id ?? null }); });
const subdistricts = tSubs.map((s) => { const c = subCensus.get(s.pcode); const pop2025 = Math.round(wpSub[s.pcode] || 0);
  return mk(s, sS[s.pcode], { district: distName[s.parent], pop2004: c?.pop ?? null, households2004: c?.households ?? null, pop2025, density: Math.round(pop2025 / s.area), growthPct: growth(c?.pop, pop2025), censusTables: c?.tables ?? [] }); });

// ============================================================ 12. Safita
log("Safita");
const transect = (a, b, n = 120) => Array.from({ length: n }, (_, i) => { const lon = a[0] + ((b[0] - a[0]) * i) / (n - 1), lat = a[1] + ((b[1] - a[1]) * i) / (n - 1); const [x0, y0] = proj(...a), [x, y] = proj(lon, lat); return { d: r2(Math.hypot(x - x0, y - y0)), e: Math.round(elevU(lon, lat)) }; });
const burj = wonders.find((w) => w.id === "chastel_blanc") ?? { lon: SAF.lon, lat: SAF.lat };
const burjE = Math.round(elevU(burj.lon, burj.lat));
const [bx, by] = proj(burj.lon, burj.lat);
const cands = ULT.hexes.filter((h) => Math.hypot(h.x - bx, h.y - by) < 1.8 && neighborsOf(ULT, h).every((n) => n.e <= h.e)).sort((a, b) => b.e - a.e);
const peaks = []; for (const h of cands) if (peaks.every((p) => Math.hypot(p.x - h.x, p.y - h.y) > 0.45)) peaks.push(h);
const compass = (dx, dy) => ["E", "SE", "S", "SW", "W", "NW", "N", "NE"][((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8];
const burjPeak = peaks.reduce((m, h) => (Math.hypot(h.x - bx, h.y - by) < Math.hypot(m.x - bx, m.y - by) ? h : m), peaks[0]);
const safitaHills = [burjPeak, ...peaks.filter((h) => h !== burjPeak).slice(0, 2)].map((h, i) => ({
  name: i === 0 ? "Burj (citadel) hill" : `${compass(h.x - burjPeak.x, h.y - burjPeak.y)} hill (${r1(Math.hypot(h.x - burjPeak.x, h.y - burjPeak.y))} km)`,
  lon: Math.round(h.lon * 1e4) / 1e4, lat: Math.round(h.lat * 1e4) / 1e4, srtm: h.e }));
let peak = { e: -1 };
for (let dx = -0.012; dx <= 0.012; dx += 0.0004) for (let dy = -0.01; dy <= 0.01; dy += 0.0004) { const e = elevU(burj.lon + dx, burj.lat + dy); if (e > peak.e) peak = { e: Math.round(e), lon: Math.round((burj.lon + dx) * 1e4) / 1e4, lat: Math.round((burj.lat + dy) * 1e4) / 1e4 }; }
const safCity = cities.find((c) => c.name === "Safita");
const safSub = tSubs.find((s) => s.name === "Safita"), safDist = tDists.find((d) => d.name === "Safita");
const townSeries = [];
if (safCity?.pop2004) townSeries.push({ year: 2004, pop: safCity.pop2004, source: `CBS census 2004 (${safCity.pop2004kind})` });
for (const y of WP_YEARS) { const r = wpCityPop(safCity, wpSafita[y]); if (r) townSeries.push({ year: y, pop: r.pop, source: `WorldPop R2025A ${y}${y > 2025 ? " (projection)" : ""}` }); }
const subSeries = [{ year: 2004, pop: subCensus.get(safSub.pcode)?.pop ?? null, source: "CBS census 2004" }];
for (const y of WP_YEARS) { let s = 0; eachPixel(wpSafita[y], (lon, lat, v) => { if (v > 0 && inPrepared(safSub, lon, lat)) s += v; }); subSeries.push({ year: y, pop: Math.round(s), source: `WorldPop R2025A ${y}${y > 2025 ? " (projection)" : ""}` }); }
src({ id: "osrm", name: "OSRM routing (project-osrm.org demo server) over OpenStreetMap roads", url: "https://project-osrm.org", license: "BSD-2 / ODbL data" });
const links = [];
for (const name of SAFITA_LINKS) {
  const cap = capByName(name); if (!cap) { console.warn(`  ! no COD-AB capital ${name}`); continue; }
  const [x1, y1] = proj(cap.x_coord, cap.y_coord), [x0, y0] = proj(SAF.lon, SAF.lat);
  let rt = null;
  try { rt = JSON.parse(await cachedFetch(`https://router.project-osrm.org/route/v1/driving/${SAF.lon},${SAF.lat};${cap.x_coord},${cap.y_coord}?overview=false`, `osrm/safita_${name}.json`)).routes?.[0]; } catch (e) { console.warn(`  ! OSRM ${name}: ${e.message}`); }
  links.push({ to: name, roadKm: rt ? r1(rt.distance / 1000) : null, minutes: rt ? Math.round(rt.duration / 60) : null, straightKm: r1(Math.hypot(x1 - x0, y1 - y0)), dir: compass(x1 - x0, y1 - y0) });
}
const krak = wonders.find((w) => w.id === "krak");
if (krak) links.push({ to: "Krak des Chevaliers", roadKm: null, minutes: null, straightKm: r1(Math.hypot(krak.x - bx, krak.y - by)), dir: compass(krak.x - bx, krak.y - by) });
const safPoi = {}; const safNamed = [];
for (const e of osm.tPoi.elements) { const p = ptOf(e); const k = poiKind(e.tags); if (!p || !k || !inPrepared(safSub, p[0], p[1])) continue; safPoi[k] = (safPoi[k] || 0) + 1; const n = nameOf(e.tags); if (n && ["hospital", "clinic", "school", "townhall", "market", "oil_mill", "university", "college"].includes(k) && safNamed.length < 16) safNamed.push({ kind: k, name: n }); }
const builtU = ULT.hexes.filter((h) => (h.wc?.built || 0) > 0.3);
const safita = {
  townPopulation: townSeries, subdistrictPopulation: subSeries,
  district2004: subsMissing[safDist.pcode] ? null : census2004ByDist[safDist.pcode] ?? null, district2025: Math.round(wpDist[safDist.pcode] || 0),
  hills: safitaHills, links, osmCounts: safPoi, osmNamed: safNamed, briefCitadelClaim: 720,
  profile: { we: transect([burj.lon - 0.035, burj.lat], [burj.lon + 0.035, burj.lat]), ns: transect([burj.lon, burj.lat - 0.03], [burj.lon, burj.lat + 0.03]), burjSrtm: burjE, peakSrtm: peak,
    townMeanSrtm: builtU.length ? Math.round(builtU.reduce((a, h) => a + h.e, 0) / builtU.length) : null },
  precip: precip(SAF.lon, SAF.lat), temp: temp(SAF.lon, SAF.lat),
  landCover: (() => { const o = {}; let n = 0; for (const h of ULT.hexes) if (h.wc) { n++; for (const k in h.wc) o[k] = (o[k] || 0) + h.wc[k]; } for (const k in o) o[k] = r2(o[k] / n); return o; })(),
};
log(`  Burj SRTM ${burjE} m; hills ${safitaHills.map((h) => h.srtm).join("/")} m; town ${townSeries.map((s) => `${s.year}:${s.pop}`).join(" ")}; links ${links.map((l) => `${l.to}:${l.roadKm}`).join(" ")}`);

// ============================================================ 13. Output
const ringKm = (ring, tol) => simplify(ring.map(([lo, la]) => proj(lo, la)), tol).map(([x, y]) => [r2(x), r2(y)]);
const boundaries = {
  country: country.polys.map((p) => ringKm(p.rings[0], 0.5)),
  adm1: govs.map((g) => ({ id: g.name, rings: g.polys.map((p) => ringKm(p.rings[0], 0.6)).filter((r) => r.length > 3) })),
  tartousAdm2: tDists.map((d) => ({ id: d.name, rings: d.polys.map((p) => ringKm(p.rings[0], 0.12)).filter((r) => r.length > 3) })),
  tartousAdm3: tSubs.map((s) => ({ id: s.name, district: distName[s.parent], rings: s.polys.map((p) => ringKm(p.rings[0], 0.05)).filter((r) => r.length > 2) })),
};
const lineKm = (pts, tol, d = 1) => simplify(pts, tol).map(([x, y]) => (d === 2 ? [r2(x), r2(y)] : [r1(x), r1(y)]));
const slim = (h) => {
  const o = { q: h.q, r: h.r, x: h.x, y: h.y, lon: Math.round(h.lon * 1e4) / 1e4, lat: Math.round(h.lat * 1e4) / 1e4, t: h.t, land: h.land ? 1 : 0, e: h.e, em: h.emax, rl: h.relief,
    pop: h.pop, d: h.dens, yl: h.yl, en: h.energy, tr: h.trade, qN: h.qN, qR: h.qR, flt: h.fault };
  for (const k of ["rn", "tc", "wc", "fl", "fd", "qMax", "mmi", "faultName", "faultSlip", "gov", "dist", "sub", "feat", "wonder", "city", "named", "rd", "lu", "island", "coastal", "rel", "poi"]) if (h[k] != null && h[k] !== false) o[k] = h[k];
  if (h.dMaj < 6) o.riv = 1;
  return o;
};
for (const c of cities) { delete c._self; delete c._pl; }
const data = {
  meta: { generated: new Date().toISOString(), layers: { national: { spacing: NAT.spacing, s: NAT.s }, micro: { spacing: MIC.spacing, s: MIC.s }, ultra: { spacing: ULT.spacing, s: ULT.s } },
    sources, osmFailed: Object.entries(osm).filter(([, v]) => v.failed).map(([k]) => k), censusUnmatched: unmatched, censusMatchedSubdistricts: subCensus.size, subdistrictsTotal: adm3.length },
  national: NAT.hexes.map(slim), micro: MIC.hexes.map(slim), ultra: ULT.hexes.map(slim),
  boundaries, roads: roads.map((r) => ({ c: r.cls, n: r.name, p: lineKm(r.pts, 0.4) })).filter((r) => r.p.length > 1),
  roads2: roads2.map((r) => ({ c: r.cls, n: r.name, p: lineKm(r.pts, 0.05, 2) })).filter((r) => r.p.length > 1),
  rivers: rivers.map((r) => ({ n: r.name, major: MAJOR_RIVER.test(r.name || ""), p: lineKm(r.pts, 0.3) })).filter((r) => r.p.length > 1),
  faults: faults.map((f) => ({ n: f.name, p: lineKm(f.pts, 0.5) })),
  quakes: quakes.filter((q) => q.mag >= 4.5).map((q) => ({ x: r1(q.xy[0]), y: r1(q.xy[1]), m: q.mag, t: new Date(q.time).toISOString().slice(0, 10) })),
  cities, wonders, facilities: facilities.filter((f) => ["power", "refinery", "port", "airport", "university", "dam"].includes(f.kind)),
  governorates, districts, subdistricts, safita,
};
const file = path.join(OUT, "syria.json");
fs.writeFileSync(file, JSON.stringify(data));
log(`Wrote ${path.relative(ROOT, file)} — ${(fs.statSync(file).size / 1e6).toFixed(2)} MB`);
