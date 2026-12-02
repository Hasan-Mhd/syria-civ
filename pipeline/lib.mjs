// Shared helpers: cached fetch, projection, hex math, geometry, Terrarium elevation.
import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";

export const CACHE = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "cache");
fs.mkdirSync(CACHE, { recursive: true });

const UA = "syriaciv-data-pipeline/1.0 (open-data research)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function cachedFetch(url, file, { body, binary = false, retries = 4, timeout } = {}) {
  const p = path.join(CACHE, file);
  if (fs.existsSync(p) && fs.statSync(p).size > 0) return binary ? fs.readFileSync(p) : fs.readFileSync(p, "utf8");
  fs.mkdirSync(path.dirname(p), { recursive: true });
  let lastErr;
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url, {
        method: body ? "POST" : "GET",
        headers: { "User-Agent": UA, ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
        body: body ? new URLSearchParams({ data: body }).toString() : undefined,
        signal: AbortSignal.timeout(timeout ?? (body ? 200000 : binary ? 600000 : 60000)),
      });
      if (res.status === 404) { const e = new Error("404 Not Found"); e.fatal = true; throw e; }
      if (res.status === 429) await sleep(15000 * (i + 1));
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(p, buf);
      return binary ? buf : buf.toString("utf8");
    } catch (e) {
      lastErr = e; if (e.fatal) break;
      const wait = 2000 * 2 ** i;
      console.warn(`  ! ${file}: ${e.message} — retry in ${wait / 1000}s`);
      await sleep(wait);
    }
  }
  throw lastErr;
}

// ---------------------------------------------------------------- projection (local equirectangular, km)
export const LON0 = 38.4, LAT0 = 34.8;
const KX = 111.32 * Math.cos((LAT0 * Math.PI) / 180), KY = 110.574;
export const proj = (lon, lat) => [(lon - LON0) * KX, (LAT0 - lat) * KY];
export const unproj = (x, y) => [x / KX + LON0, LAT0 - y / KY];

// ---------------------------------------------------------------- hex grid (pointy-top, axial)
const S3 = Math.sqrt(3);
export function hexCenter(q, r, s) { return [s * S3 * (q + r / 2), s * 1.5 * r]; }
export function pixelToHex(x, y, s) {
  const qf = ((S3 / 3) * x - y / 3) / s, rf = ((2 / 3) * y) / s;
  let xq = qf, zr = rf, yy = -qf - rf;
  let rx = Math.round(xq), rz = Math.round(zr), ry = Math.round(yy);
  const dx = Math.abs(rx - xq), dy = Math.abs(ry - yy), dz = Math.abs(rz - zr);
  if (dx > dy && dx > dz) rx = -ry - rz; else if (dy <= dz) rz = -rx - ry;
  return [rx, rz];
}
export function hexSamplePoints(cx, cy, s, k = 0.6) {
  const pts = [[cx, cy]];
  for (let i = 0; i < 6; i++) { const a = (Math.PI / 180) * (60 * i - 30); pts.push([cx + s * k * Math.cos(a), cy + s * k * Math.sin(a)]); }
  return pts;
}

// ---------------------------------------------------------------- geometry
export function pip(p, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
export function polysOf(geom) { return geom.type === "Polygon" ? [geom.coordinates] : geom.type === "MultiPolygon" ? geom.coordinates : []; }
export function bboxOfRing(ring) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x, y] of ring) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; }
  return [a, b, c, d];
}
// Prepared feature: polygons with bboxes for fast PIP (lon/lat)
export function prepFeature(f) {
  const polys = polysOf(f.geometry).map((pl) => ({ rings: pl, bb: bboxOfRing(pl[0]) }));
  return { props: f.properties, polys, name: f.properties.shapeName };
}
export function inPrepared(pf, lon, lat) {
  for (const { rings, bb } of pf.polys) {
    if (lon < bb[0] || lon > bb[2] || lat < bb[1] || lat > bb[3]) continue;
    if (pip([lon, lat], rings[0]) && !rings.slice(1).some((h) => pip([lon, lat], h))) return true;
  }
  return false;
}
export function distToSeg(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
export function distToLines(p, lines) {
  let m = Infinity;
  for (const l of lines) for (let i = 1; i < l.length; i++) { const d = distToSeg(p, l[i - 1], l[i]); if (d < m) m = d; }
  return m;
}
export function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(); let md = 0, mi = -1;
    for (let i = a + 1; i < b; i++) { const d = distToSeg(pts[i], pts[a], pts[b]); if (d > md) { md = d; mi = i; } }
    if (md > tol) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
export const r1 = (v) => Math.round(v * 10) / 10;
export const r2 = (v) => Math.round(v * 100) / 100;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------------------------------------------------------------- Terrarium elevation tiles (AWS open data, SRTM-derived)
const lon2t = (lon, z) => ((lon + 180) / 360) * 2 ** z;
const lat2t = (lat, z) => ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z;

export async function elevationSampler(z, [w, s, e, n]) {
  const x0 = Math.floor(lon2t(w, z)), x1 = Math.floor(lon2t(e, z));
  const y0 = Math.floor(lat2t(n, z)), y1 = Math.floor(lat2t(s, z));
  const tiles = new Map();
  const jobs = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push([x, y]);
  console.log(`  elevation z${z}: ${jobs.length} tiles`);
  for (const [x, y] of jobs) {
    const buf = await cachedFetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`, `terrarium/${z}_${x}_${y}.png`, { binary: true });
    const png = PNG.sync.read(buf);
    const h = new Float32Array(256 * 256);
    for (let i = 0; i < 256 * 256; i++) h[i] = png.data[i * 4] * 256 + png.data[i * 4 + 1] + png.data[i * 4 + 2] / 256 - 32768;
    tiles.set(`${x}_${y}`, h);
  }
  const px = (X, Y) => {
    const tx = Math.floor(X / 256), ty = Math.floor(Y / 256);
    const t = tiles.get(`${tx}_${ty}`); if (!t) return 0;
    return t[(Y - ty * 256) * 256 + (X - tx * 256)];
  };
  return (lon, lat) => {
    const X = lon2t(lon, z) * 256 - 0.5, Y = lat2t(lat, z) * 256 - 0.5;
    const xi = Math.floor(X), yi = Math.floor(Y), fx = X - xi, fy = Y - yi;
    return px(xi, yi) * (1 - fx) * (1 - fy) + px(xi + 1, yi) * fx * (1 - fy) + px(xi, yi + 1) * (1 - fx) * fy + px(xi + 1, yi + 1) * fx * fy;
  };
}

export async function overpass(query, file) {
  const mirrors = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
  let err;
  for (const m of mirrors) {
    try { return JSON.parse(await cachedFetch(m, `osm/${file}.json`, { body: query, retries: 3 })); }
    catch (e) { err = e; console.warn(`  ! overpass mirror failed (${m}): ${e.message}`); }
  }
  console.warn(`  ! OSM query "${file}" unavailable — layer will be empty (listed in meta.osmFailed)`);
  return { elements: [], failed: true, err: String(err) };
}
