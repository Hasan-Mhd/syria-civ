import { useEffect, useRef } from "react";
import type { Hex, Highlight, Layer, SyriaData } from "./types";
import { ADMIN_COLORS, LENS_BY_ID, type LensId } from "./lenses";

export interface Camera { x: number; y: number; scale: number } // world km at screen centre; px per km
export interface FlyTarget { x: number; y: number; scale: number; key: number }

interface Props {
  data: SyriaData; lens: LensId; highlight: Highlight; selected: Hex | null;
  showYields: boolean; showRoads: boolean; satellite: boolean;
  onSelect: (h: Hex | null) => void; onHover: (h: Hex | null, sx: number, sy: number) => void;
  onCity: (id: string) => void; onWonder: (id: string) => void;
  onCamera: (c: Camera, layer: Layer) => void; fly: FlyTarget | null;
}

const S3 = Math.sqrt(3);
// ---- satellite basemap (Esri World Imagery tiles, streamed; reprojected from Web Mercator to the map's equirectangular km grid)
// (LON0, LAT0, KX, KY declared below with proj())
const unprojKm = (x: number, y: number) => [x / KX + LON0, LAT0 - y / KY];
const projKm = (lon: number, lat: number) => [(lon - LON0) * KX, (LAT0 - lat) * KY];
const tileLat = (y: number, z: number) => { const n = Math.PI - (2 * Math.PI * y) / 2 ** z; return (180 / Math.PI) * Math.atan(Math.sinh(n)); };
const tileCache = new Map<string, HTMLImageElement | null>();
function satTile(z: number, x: number, y: number, onLoad: () => void) {
  const k = `${z}/${x}/${y}`; if (tileCache.has(k)) return tileCache.get(k) ?? null;
  tileCache.set(k, null);
  const im = new Image(); im.crossOrigin = "anonymous";
  im.onload = () => { tileCache.set(k, im); onLoad(); };
  im.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
  if (tileCache.size > 900) { const first = tileCache.keys().next().value; if (first) tileCache.delete(first); }
  return null;
}
const smooth = (t: number) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
export const microAlpha = (s: number) => smooth((s - 4.5) / 4);
export const ultraAlpha = (s: number) => smooth((s - 42) / 30);

function pixelToHex(x: number, y: number, s: number): [number, number] {
  const qf = ((S3 / 3) * x - y / 3) / s, rf = ((2 / 3) * y) / s, yf = -qf - rf;
  let q = Math.round(qf), r = Math.round(rf); const yy = Math.round(yf);
  const dq = Math.abs(q - qf), dr = Math.abs(r - rf), dy = Math.abs(yy - yf);
  if (dq > dr && dq > dy) q = -yy - r; else if (dy <= dr) r = -q - yy;
  return [q, r];
}

interface LayerData { layer: Layer; s: number; hexes: Hex[]; paths: Path2D[]; index: Map<string, Hex>; colors: string[]; bbox: [number, number, number, number]; relief: number[] }

function buildLayer(layer: Layer, hexes: Hex[], s: number): LayerData {
  const paths = hexes.map((h) => {
    const p = new Path2D();
    for (let i = 0; i < 6; i++) { const a = (Math.PI / 180) * (60 * i - 30); const px = h.x + s * 1.005 * Math.cos(a), py = h.y + s * 1.005 * Math.sin(a); i ? p.lineTo(px, py) : p.moveTo(px, py); }
    p.closePath(); return p;
  });
  const bbox = hexes.reduce<[number, number, number, number]>((b, h) => [Math.min(b[0], h.x - s), Math.min(b[1], h.y - s), Math.max(b[2], h.x + s), Math.max(b[3], h.y + s)], [1e9, 1e9, -1e9, -1e9]);
  hexes.forEach((h) => (h.layer = layer));
  const index = new Map(hexes.map((h) => [`${h.q},${h.r}`, h]));
  // hillshade: light from the north-west, slope from E/W and N/S neighbours (vertical exaggeration per layer)
  const Z = layer === "national" ? 22 : layer === "micro" ? 5 : 2.2;
  const ev = (q: number, r: number, f: Hex) => { const n = index.get(`${q},${r}`); return n && n.land ? n.e : f.e; };
  const relief = hexes.map((h) => {
    if (!h.land) return 0;
    const dx = ev(h.q + 1, h.r, h) - ev(h.q - 1, h.r, h);
    const dy = (ev(h.q, h.r + 1, h) + ev(h.q - 1, h.r + 1, h)) / 2 - (ev(h.q, h.r - 1, h) + ev(h.q + 1, h.r - 1, h)) / 2;
    const slope = (dx + dy) / (2 * S3 * s * 1000);
    return Math.max(-0.38, Math.min(0.38, slope * Z));
  });
  return { layer, s, hexes, paths, index, colors: [], bbox, relief };
}

const WONDER_GLYPH: Record<string, string> = {
  palmyra: "temple", krak: "castle", aleppo_citadel: "castle", umayyad: "dome", chastel_blanc: "tower", arwad: "island", marqab: "castle",
  bosra: "theatre", saladin: "castle", dead_cities: "temple", amrit: "temple", tartous_cathedral: "church", noria: "wheel", mari: "temple", ugarit: "tablet",
};
const INFRA_ICON: Record<string, string> = { power: "⚡", refinery: "🛢", port: "⚓", airport: "✈", university: "🎓", dam: "💧" };

function drawGlyph(ctx: CanvasRenderingContext2D, kind: string, x: number, y: number, r: number) {
  ctx.save(); ctx.translate(x, y); ctx.fillStyle = "#3b2a0a"; ctx.strokeStyle = "#3b2a0a"; ctx.lineWidth = Math.max(1, r * 0.12);
  const u = r / 10;
  switch (kind) {
    case "castle": case "tower": {
      const w = kind === "tower" ? 7 : 12;
      ctx.fillRect(-w * u / 2, -3 * u, w * u, 9 * u);
      for (let i = 0; i < (kind === "tower" ? 3 : 4); i++) ctx.fillRect(-w * u / 2 + i * (w * u / (kind === "tower" ? 2.5 : 3.4)), -6 * u, 2 * u, 3 * u);
      ctx.fillStyle = "#f1dc9a"; ctx.fillRect(-1.2 * u, 2 * u, 2.4 * u, 4 * u); break;
    }
    case "temple": case "theatre": case "tablet": {
      ctx.beginPath(); ctx.moveTo(-7 * u, -3 * u); ctx.lineTo(0, -7 * u); ctx.lineTo(7 * u, -3 * u); ctx.closePath(); ctx.fill();
      for (let i = -3; i <= 3; i += 2) ctx.fillRect(i * 1.8 * u - u * 0.7, -2.5 * u, 1.4 * u, 7 * u);
      ctx.fillRect(-7.5 * u, 5 * u, 15 * u, 1.6 * u); break;
    }
    case "dome": case "church": {
      ctx.beginPath(); ctx.arc(0, 0, 5 * u, Math.PI, 0); ctx.fill(); ctx.fillRect(-6 * u, 0, 12 * u, 6 * u);
      if (kind === "dome") { ctx.fillRect(7 * u, -6 * u, 1.6 * u, 12 * u); ctx.fillRect(-8.6 * u, -6 * u, 1.6 * u, 12 * u); }
      else { ctx.fillRect(-0.6 * u, -9 * u, 1.2 * u, 4 * u); ctx.fillRect(-1.8 * u, -8 * u, 3.6 * u, 1.1 * u); }
      break;
    }
    case "island": {
      ctx.beginPath(); ctx.ellipse(0, 0, 6 * u, 3.5 * u, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#1d5f8a"; ctx.beginPath(); for (let i = -8; i <= 8; i += 2) ctx.lineTo(i * u, 6 * u + (i % 4 ? 1 : -1) * u); ctx.stroke(); break;
    }
    case "wheel": {
      ctx.beginPath(); ctx.arc(0, 0, 6 * u, 0, Math.PI * 2); ctx.stroke();
      for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(6 * u * Math.cos(a), 6 * u * Math.sin(a)); ctx.stroke(); }
      break;
    }
  }
  ctx.restore();
}

function drawFeature(ctx: CanvasRenderingContext2D, feat: string, t: string, x: number, y: number, r: number) {
  const u = r / 10;
  ctx.save();
  if (t === "mountains" || t === "coastal_range") {
    ctx.fillStyle = "rgba(240,236,228,.85)"; ctx.strokeStyle = "rgba(40,30,20,.5)"; ctx.lineWidth = 1;
    for (const [dx, sz] of [[-3.5, 0.8], [2.5, 1]] as const) { ctx.beginPath(); ctx.moveTo(x + (dx - 4 * sz) * u, y + 4 * u); ctx.lineTo(x + dx * u, y - 5 * sz * u); ctx.lineTo(x + (dx + 4 * sz) * u, y + 4 * u); ctx.closePath(); ctx.fillStyle = "rgba(110,100,90,.8)"; ctx.fill(); ctx.stroke(); ctx.beginPath(); ctx.moveTo(x + (dx - 1.4 * sz) * u, y - 2.3 * sz * u); ctx.lineTo(x + dx * u, y - 5 * sz * u); ctx.lineTo(x + (dx + 1.4 * sz) * u, y - 2.3 * sz * u); ctx.closePath(); ctx.fillStyle = "rgba(245,245,245,.9)"; ctx.fill(); }
  } else if (t === "hills" || t === "coastal_hills" || t === "summit") {
    ctx.strokeStyle = "rgba(60,45,20,.55)"; ctx.lineWidth = Math.max(1, u * 0.9);
    for (const [dx, dy] of [[-3, 2], [3, -1]]) { ctx.beginPath(); ctx.arc(x + dx * u, y + (dy + 3) * u, 3.5 * u, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke(); }
  }
  switch (feat) {
    case "woods": ctx.fillStyle = "rgba(25,70,30,.9)"; for (const [dx, dy] of [[-4, 1], [0, -3], [4, 1]]) { ctx.beginPath(); ctx.moveTo(x + dx * u, y + (dy - 3.5) * u); ctx.lineTo(x + (dx - 2.4) * u, y + (dy + 2) * u); ctx.lineTo(x + (dx + 2.4) * u, y + (dy + 2) * u); ctx.fill(); } break;
    case "olives": ctx.fillStyle = "rgba(70,95,25,.95)"; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if ((i + j) % 2 === 0) { ctx.beginPath(); ctx.arc(x + i * 3.6 * u, y + j * 3.2 * u + 1.5 * u, 1.6 * u, 0, 7); ctx.fill(); } break;
    case "citrus": ctx.fillStyle = "rgba(240,150,30,.95)"; for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.arc(x + i * 3.5 * u, y + 2 * u, 1.5 * u, 0, 7); ctx.fill(); } break;
    case "greenhouses": ctx.fillStyle = "rgba(240,245,250,.9)"; for (let i = -1; i <= 1; i++) ctx.fillRect(x - 5 * u, y + (i * 2.6 - 0.8) * u, 10 * u, 1.6 * u); break;
    case "urban": ctx.fillStyle = "rgba(120,40,30,.85)"; for (const [dx, dy, s] of [[-3, -1, 3], [1, -3, 3.5], [1, 1.5, 2.6], [-3.4, 2.4, 2.4]]) ctx.fillRect(x + dx * u, y + dy * u, s * u, s * u); break;
    case "wheat": case "farmland": ctx.strokeStyle = "rgba(150,110,20,.8)"; ctx.lineWidth = Math.max(1, u * 0.7); for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(x + i * 2 * u, y + 4 * u); ctx.lineTo(x + i * 2 * u, y - 2 * u); ctx.stroke(); } break;
    case "irrigation": ctx.strokeStyle = "rgba(40,120,200,.8)"; ctx.lineWidth = Math.max(1, u * 0.7); ctx.beginPath(); ctx.moveTo(x - 5 * u, y + 3 * u); ctx.quadraticCurveTo(x, y - 3 * u, x + 5 * u, y + 3 * u); ctx.stroke(); break;
    case "industry": ctx.fillStyle = "rgba(60,40,70,.9)"; ctx.fillRect(x - 4 * u, y - 1 * u, 8 * u, 4 * u); ctx.fillRect(x + 2 * u, y - 5 * u, 1.6 * u, 4 * u); break;
  }
  ctx.restore();
}

export default function MapCanvas(p: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const props = useRef(p); props.current = p;
  const cam = useRef<Camera>({ x: -40, y: 20, scale: 1.4 });
  const dirty = useRef(true);
  const hover = useRef<Hex | null>(null);
  const layersRef = useRef<{ nat: LayerData; mic: LayerData; ult: LayerData } | null>(null);
  const flyAnim = useRef<{ from: Camera; to: Camera; t0: number } | null>(null);

  // build layer geometry once
  if (!layersRef.current) {
    const d = p.data;
    layersRef.current = {
      nat: buildLayer("national", d.national, d.meta.layers.national.s),
      mic: buildLayer("micro", d.micro, d.meta.layers.micro.s),
      ult: buildLayer("ultra", d.ultra, d.meta.layers.ultra.s),
    };
  }

  // admin colours
  const govIndex = useRef(new Map(p.data.governorates.map((g, i) => [g.id, i])));
  const distNames = ["Tartous", "Banyas", "Safita", "Dreikish", "Sheikh Badr", "Qadmous"];
  const subIdx = useRef(new Map(p.data.subdistricts.map((s, i) => [s.id, i])));
  const adminColor = (h: Hex) => {
    if (h.layer !== "national" && h.dist) {
      const base = ADMIN_COLORS[distNames.indexOf(h.dist) % ADMIN_COLORS.length];
      const k = ((subIdx.current.get(h.sub ?? "") ?? 0) % 4) * 0.09;
      return shade(base, k - 0.12);
    }
    return ADMIN_COLORS[(govIndex.current.get(h.gov ?? "") ?? 0) % ADMIN_COLORS.length];
  };

  // recompute colours when lens changes
  useEffect(() => {
    const L = layersRef.current!, lens = LENS_BY_ID[p.lens];
    const relief = ["terrain", "elevation", "landuse"].includes(p.lens);
    for (const ld of [L.nat, L.mic, L.ult]) ld.colors = ld.hexes.map((h, i) => {
      let c = lens.color(h, adminColor);
      if (p.lens === "terrain" && ld.layer === "ultra") c = shade(toHex(c), Math.max(-0.3, Math.min(0.3, (h.e - 300) / 300)));
      return relief && h.land ? shade(toHex(c), -ld.relief[i]) : c;
    });
    dirty.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.lens]);
  useEffect(() => { dirty.current = true; }, [p.highlight, p.selected, p.showYields, p.showRoads, p.satellite]);

  useEffect(() => {
    if (!p.fly) return;
    flyAnim.current = { from: { ...cam.current }, to: { x: p.fly.x, y: p.fly.y, scale: p.fly.scale }, t0: performance.now() };
  }, [p.fly]);

  useEffect(() => {
    const cv = ref.current!; const ctx = cv.getContext("2d")!;
    let raf = 0, W = 0, H = 0, dpr = 1;
    const resize = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight;
      cv.width = W * dpr; cv.height = H * dpr; dirty.current = true;
    };
    resize();
    const ro = new ResizeObserver(resize); ro.observe(cv);
    // initial fit
    Object.assign(cam.current, fitSyria(W, H));

    const toWorld = (sx: number, sy: number): [number, number] => [(sx - W / 2) / cam.current.scale + cam.current.x, (sy - H / 2) / cam.current.scale + cam.current.y];
    const toScreen = (x: number, y: number): [number, number] => [(x - cam.current.x) * cam.current.scale + W / 2, (y - cam.current.y) * cam.current.scale + H / 2];

    const pick = (sx: number, sy: number): Hex | null => {
      const L = layersRef.current!; const [wx, wy] = toWorld(sx, sy); const s = cam.current.scale;
      const tryL = (ld: LayerData) => { const [q, r] = pixelToHex(wx, wy, ld.s); return ld.index.get(`${q},${r}`) ?? null; };
      if (ultraAlpha(s) > 0.5) { const h = tryL(L.ult); if (h) return h; }
      if (microAlpha(s) > 0.5) { const h = tryL(L.mic); if (h) return h; }
      return tryL(L.nat);
    };
    const curLayer = (): Layer => { const s = cam.current.scale; return ultraAlpha(s) > 0.5 ? "ultra" : microAlpha(s) > 0.5 ? "micro" : "national"; };

    function draw() {
      const P = props.current, L = layersRef.current!, c = cam.current, s = c.scale;
      const mA = microAlpha(s), uA = ultraAlpha(s);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, "#0d2a44"); g.addColorStop(1, "#0a1a2b");
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      const [vx0, vy0] = toWorld(0, 0), [vx1, vy1] = toWorld(W, H);
      const world = () => ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * (W / 2 - c.x * s), dpr * (H / 2 - c.y * s));
      const vis = (h: Hex, r: number) => h.x > vx0 - r && h.x < vx1 + r && h.y > vy0 - r && h.y < vy1 + r;
      const hl = P.highlight;
      const hexA = P.satellite ? 0.38 : 1;
      if (P.satellite) {
        world();
        const z = Math.max(5, Math.min(18, Math.round(Math.log2((s * dpr * 40075 * Math.cos((LAT0 * Math.PI) / 180)) / 256))));
        const [lonA, latA] = unprojKm(vx0, vy0), [lonB, latB] = unprojKm(vx1, vy1);
        const n = 2 ** z, txA = Math.floor(((lonA + 180) / 360) * n), txB = Math.floor(((lonB + 180) / 360) * n);
        const ty = (lat: number) => Math.floor(((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
        const tyA = ty(latA), tyB = ty(latB);
        if ((txB - txA + 1) * (tyB - tyA + 1) < 400) for (let tx = txA; tx <= txB; tx++) for (let tyy = tyA; tyy <= tyB; tyy++) {
          let im = satTile(z, tx, tyy, () => (dirty.current = true));
          let sx = 0, sy = 0, sw = 256;
          for (let up = 1; up <= 5 && !im; up++) { const p2 = 2 ** up; im = tileCache.get(`${z - up}/${tx >> up}/${tyy >> up}`) ?? null; if (im) { sw = 256 / p2; sx = (tx % p2) * sw; sy = (tyy % p2) * sw; } }
          if (!im) continue;
          const lon0 = (tx / n) * 360 - 180, lon1 = ((tx + 1) / n) * 360 - 180;
          const x0 = projKm(lon0, 0)[0], x1 = projKm(lon1, 0)[0];
          const STR = 4; // mercator rows -> equirectangular strips
          for (let k = 0; k < STR; k++) {
            const ya = projKm(0, tileLat(tyy + k / STR, z))[1], yb = projKm(0, tileLat(tyy + (k + 1) / STR, z))[1];
            ctx.drawImage(im, sx, sy + (k * sw) / STR, sw, sw / STR, x0, ya, x1 - x0 + 0.6 / s, yb - ya + 0.6 / s);
          }
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      const isHl = (h: Hex) => !!hl && ((hl.kind === "gov" && hl.ids.has(h.gov ?? "")) || (hl.kind === "dist" && hl.ids.has(h.dist ?? "")) || (hl.kind === "sub" && hl.ids.has(h.sub ?? "")));

      const drawLayer = (ld: LayerData, alpha: number, skip?: (h: Hex) => number) => {
        if (alpha <= 0.01) return;
        if (ld.bbox[2] < vx0 || ld.bbox[0] > vx1 || ld.bbox[3] < vy0 || ld.bbox[1] > vy1) return;
        world();
        const px = ld.s * s; const edges = new Path2D(); const hlPath = new Path2D(); let anyHl = false;
        for (let i = 0; i < ld.hexes.length; i++) {
          const h = ld.hexes[i]; if (!vis(h, ld.s)) continue;
          const a = alpha * (skip ? skip(h) : 1); if (a <= 0.01) continue;
          ctx.globalAlpha = hl && !isHl(h) && h.land ? a * 0.35 : a;
          ctx.fillStyle = ld.colors[i]; ctx.fill(ld.paths[i]);
          if (px > 5) edges.addPath(ld.paths[i]);
          if (hl && isHl(h)) { hlPath.addPath(ld.paths[i]); anyHl = true; }
        }
        ctx.globalAlpha = alpha;
        if (px > 5) { ctx.strokeStyle = "rgba(10,12,8,.35)"; ctx.lineWidth = Math.min(1.2, px / 20) / s; ctx.stroke(edges); }
        if (anyHl) { ctx.strokeStyle = "rgba(255,226,120,.9)"; ctx.lineWidth = 1.2 / s; ctx.stroke(hlPath); }
        ctx.globalAlpha = 1;
      };

      drawLayer(L.nat, hexA, (h) => (h.gov === "Tartous" || (!h.land && h.lat > 34.63 && h.lat < 35.27) ? 1 - mA * 0.92 : 1));
      const ub = L.ult.bbox;
      drawLayer(L.mic, mA * hexA, uA > 0 ? (h) => (h.x > ub[0] && h.x < ub[2] && h.y > ub[1] && h.y < ub[3] ? 1 - uA * 0.97 : 1) : undefined);
      drawLayer(L.ult, uA * hexA);

      // ---------- lines
      world();
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      const stroke = (pts: [number, number][], w: number, col: string) => { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.strokeStyle = col; ctx.lineWidth = w / s; ctx.stroke(); };
      for (const r of P.data.rivers) if (r.major || s > 3) stroke(r.p, r.major ? Math.max(1.5, Math.min(4, s * 0.9)) : 1, "rgba(80,170,240,.85)");
      if (P.lens === "seismic" || P.lens === "quake2023") {
        ctx.setLineDash([6 / s, 3 / s]);
        for (const f of P.data.faults) stroke(f.p, 1.6, "rgba(255,90,60,.9)");
        ctx.setLineDash([]);
        if (P.lens === "seismic") for (const q of P.data.quakes) { const r = Math.pow(2, q.m - 4.5) * 1.6 + 0.8; ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, 7); ctx.fillStyle = "rgba(255,230,120,.25)"; ctx.fill(); ctx.strokeStyle = "rgba(255,230,120,.8)"; ctx.lineWidth = 0.8 / s; ctx.stroke(); }
      }
      const tradeLens = P.lens === "trade";
      if (P.showRoads || tradeLens) {
        for (const r of P.data.roads) {
          const w = r.c === "motorway" ? 2.6 : r.c === "trunk" ? 2 : 1.2;
          if (r.c === "primary" && s < 2.2 && !tradeLens) continue;
          stroke(r.p, w + (tradeLens ? 0.8 : 0), r.c === "motorway" ? "rgba(255,210,120,.9)" : "rgba(235,215,170,.7)");
        }
        if (mA > 0.3) for (const r of P.data.roads2) stroke(r.p, r.c === "secondary" ? 1.3 : 0.8, `rgba(230,210,170,${0.55 * mA})`);
      }
      // ---------- boundaries
      const B = P.data.boundaries;
      for (const g of B.adm1) for (const ring of g.rings) { ctx.beginPath(); ring.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.strokeStyle = "rgba(255,240,200,.45)"; ctx.lineWidth = 1.1 / s; ctx.setLineDash([4 / s, 3 / s]); ctx.stroke(); }
      ctx.setLineDash([]);
      for (const ring of B.country) { ctx.beginPath(); ring.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.strokeStyle = "#e0b84a"; ctx.lineWidth = 2.2 / s; ctx.stroke(); }
      if (mA > 0.05) {
        ctx.globalAlpha = mA;
        for (const sd of B.tartousAdm3) for (const ring of sd.rings) { ctx.beginPath(); ring.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.strokeStyle = "rgba(255,255,255,.35)"; ctx.lineWidth = 0.8 / s; ctx.stroke(); }
        for (const d of B.tartousAdm2) for (const ring of d.rings) { ctx.beginPath(); ring.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.strokeStyle = "rgba(255,225,140,.85)"; ctx.lineWidth = 1.8 / s; ctx.stroke(); }
        ctx.globalAlpha = 1;
      }

      // ---------- screen-space overlays
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const top = uA > 0.5 ? L.ult : mA > 0.5 ? L.mic : L.nat;
      const hexPx = top.s * s;
      const lens = LENS_BY_ID[P.lens];
      // features / terrain glyphs
      if (hexPx > 10 && (P.lens === "terrain" || P.lens === "landuse")) {
        for (const ld of [L.nat, L.mic, L.ult]) {
          const a = ld === L.nat ? 1 : ld === L.mic ? (mA > 0.5 ? 1 : 0) : (uA > 0.5 ? 1 : 0);
          if (!a) continue; const r = ld.s * s;
          if (r < (ld === L.ult ? 18 : 10)) continue;
          for (const h of ld.hexes) {
            if (!vis(h, ld.s) || !h.land) continue;
            if (ld === L.nat && mA > 0.5 && h.gov === "Tartous") continue;
            if (ld === L.mic && uA > 0.5 && h.x > L.ult.bbox[0] && h.x < L.ult.bbox[2] && h.y > L.ult.bbox[1] && h.y < L.ult.bbox[3]) continue;
            const [sx, sy] = toScreen(h.x, h.y); drawFeature(ctx, h.feat ?? "", P.lens === "terrain" && ld !== L.ult ? h.t : "", sx, sy, Math.min(r * 0.75, 26));
          }
        }
      }
      // yield pips
      if ((P.showYields || lens.showYield) && hexPx > 30) {
        for (const h of top.hexes) {
          if (!vis(h, top.s)) continue;
          const [sx, sy] = toScreen(h.x, h.y);
          const items: [number, string][] = lens.showYield
            ? [[lens.showYield === "en" ? h.en : lens.showYield === "tr" ? h.tr : h.yl[lens.showYield], lens.showYield === "f" ? "#7cc742" : lens.showYield === "p" ? "#e08a2c" : lens.showYield === "g" ? "#f0c93a" : lens.showYield === "s" ? "#4aa3ff" : lens.showYield === "c" ? "#c060e0" : lens.showYield === "en" ? "#ff8a2a" : "#5fc0d8"]]
            : [[h.yl.f, "#7cc742"], [h.yl.p, "#e08a2c"], [h.yl.g, "#f0c93a"], ...(h.yl.s ? [[h.yl.s, "#4aa3ff"] as [number, string]] : []), ...(h.yl.c ? [[h.yl.c, "#c060e0"] as [number, string]] : [])];
          const shown = items.filter(([v]) => v > 0); if (!shown.length) continue;
          const rr = Math.min(9, hexPx * 0.17), gap = rr * 2.1, x0 = sx - ((shown.length - 1) * gap) / 2, yy = sy + hexPx * 0.42;
          ctx.font = `bold ${Math.round(rr * 1.25)}px Segoe UI, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
          shown.forEach(([v, col], i) => { ctx.beginPath(); ctx.arc(x0 + i * gap, yy, rr, 0, 7); ctx.fillStyle = col; ctx.fill(); ctx.strokeStyle = "#111"; ctx.lineWidth = 1; ctx.stroke(); ctx.fillStyle = "#111"; ctx.fillText(String(v), x0 + i * gap, yy + 0.5); });
        }
      }
      // infra icons
      if (["energy", "trade", "science", "production", "gold"].includes(P.lens) && s > 1.2) {
        ctx.font = `${Math.round(Math.min(18, 8 + s * 0.6))}px Segoe UI Emoji, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        for (const inf of P.data.facilities) {
          const ok = P.lens === "energy" ? ["power", "refinery", "dam"].includes(inf.kind) : P.lens === "trade" ? ["port", "airport"].includes(inf.kind)
            : P.lens === "science" ? inf.kind === "university" : P.lens === "production" ? ["refinery", "power"].includes(inf.kind) : ["port", "airport"].includes(inf.kind);
          if (s < 3 && inf.kind === "university") continue;
          if (!ok) continue; const [sx, sy] = toScreen(inf.x, inf.y); if (sx < -20 || sy < -20 || sx > W + 20 || sy > H + 20) continue;
          ctx.beginPath(); ctx.arc(sx, sy, 11, 0, 7); ctx.fillStyle = "rgba(10,14,20,.85)"; ctx.fill(); ctx.strokeStyle = "#d8b24a"; ctx.lineWidth = 1.2; ctx.stroke();
          ctx.fillStyle = "#fff"; ctx.fillText(INFRA_ICON[inf.kind] ?? "•", sx, sy + 1);
          if (s > 6) { ctx.font = "11px Segoe UI, sans-serif"; ctx.fillStyle = "#f3e7c4"; ctx.fillText(inf.name, sx, sy + 20); ctx.font = `${Math.round(Math.min(18, 8 + s * 0.6))}px Segoe UI Emoji, sans-serif`; }
        }
      }
      // wonders
      const wr = Math.max(9, Math.min(20, 6 + s * 1.5));
      for (const w of P.data.wonders) {
        const [sx, sy] = toScreen(w.x, w.y); if (sx < -30 || sy < -30 || sx > W + 30 || sy > H + 30) continue;
        if (s < 1.6 && !w.unescoId && !w.featured) continue;
        const r = w.featured ? wr * 1.2 : wr;
        ctx.beginPath(); ctx.arc(sx, sy, r + 3, 0, 7); ctx.fillStyle = w.featured ? "rgba(255,215,90,.35)" : "rgba(0,0,0,.35)"; ctx.fill();
        const gg = ctx.createRadialGradient(sx - r / 3, sy - r / 3, 1, sx, sy, r); gg.addColorStop(0, "#fff2b8"); gg.addColorStop(1, "#c79a2c");
        ctx.beginPath(); ctx.arc(sx, sy, r, 0, 7); ctx.fillStyle = gg; ctx.fill(); ctx.strokeStyle = "#3b2a0a"; ctx.lineWidth = 1.6; ctx.stroke();
        drawGlyph(ctx, WONDER_GLYPH[w.id] ?? "temple", sx, sy, r * 0.85);
        if (s > 2.5 || w.featured) { label(ctx, w.name, sx, sy + r + 10, "#ffe7a0", 11); }
      }
      // Safita's three hills (detail layer)
      if (uA > 0.4) {
        ctx.globalAlpha = uA;
        P.data.safita.hills.forEach((hl, i) => {
          const [hx, hy] = proj(hl.lon, hl.lat); const [sx, sy] = toScreen(hx, hy);
          const el = hl.srtm, nm = hl.name; void i;
          ctx.beginPath(); ctx.moveTo(sx, sy - 9); ctx.lineTo(sx - 7, sy + 4); ctx.lineTo(sx + 7, sy + 4); ctx.closePath();
          ctx.fillStyle = "#f5e6b0"; ctx.fill(); ctx.strokeStyle = "#3b2a0a"; ctx.lineWidth = 1.5; ctx.stroke();
          label(ctx, `${el} m`, sx, sy + 14, "#fff4d6", 11);
          if (s > 110) label(ctx, nm, sx, sy + 27, "#e8d9a8", 10);
        });
        ctx.globalAlpha = 1;
      }
      // cities (Civ banners)
      for (const ci of P.data.cities) {
        const coast = ci.govP === "SY10";
        if (ci.level > 1 && !coast && s < 2.6) continue;
        if (coast && ci.level > 1 && mA < 0.3 && ci.id !== "safita") continue;
        const [sx, sy] = toScreen(ci.x, ci.y); if (sx < -80 || sy < -30 || sx > W + 80 || sy > H + 30) continue;
        banner(ctx, ci.name, popLevel(ci.pop2025 ?? ci.pop2004 ?? 8000), sx, sy - bannerOff(s), coast ? "#2f6f4f" : "#7a2a2a");
      }
      // hover & selection
      world();
      const outline = (h: Hex | null, col: string, w: number) => {
        if (!h) return; const ld = h.layer === "ultra" ? L.ult : h.layer === "micro" ? L.mic : L.nat; const i = ld.hexes.indexOf(h); if (i < 0) return;
        ctx.strokeStyle = col; ctx.lineWidth = w / s; ctx.stroke(ld.paths[i]);
      };
      outline(hover.current, "rgba(255,255,255,.9)", 2);
      outline(P.selected, "#ffd75a", 3);
    }

    const loop = (t: number) => {
      const fa = flyAnim.current;
      if (fa) {
        const k = Math.min(1, (t - fa.t0) / 900), e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
        const ls = Math.log(fa.from.scale) + (Math.log(fa.to.scale) - Math.log(fa.from.scale)) * e;
        cam.current = { x: fa.from.x + (fa.to.x - fa.from.x) * e, y: fa.from.y + (fa.to.y - fa.from.y) * e, scale: Math.exp(ls) };
        if (k >= 1) flyAnim.current = null; dirty.current = true;
      }
      if (dirty.current) { dirty.current = false; draw(); props.current.onCamera(cam.current, curLayer()); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    // ---------- input
    const pointers = new Map<number, { x: number; y: number }>();
    let dragDist = 0, pinch0 = 0;
    const zoomAt = (sx: number, sy: number, f: number) => {
      const [wx, wy] = toWorld(sx, sy);
      const ns = Math.max(0.6, Math.min(260, cam.current.scale * f));
      cam.current.scale = ns; cam.current.x = wx - (sx - W / 2) / ns; cam.current.y = wy - (sy - H / 2) / ns;
      flyAnim.current = null; dirty.current = true;
    };
    const onWheel = (e: WheelEvent) => { e.preventDefault(); const r = cv.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015)); };
    const onDown = (e: PointerEvent) => { cv.setPointerCapture(e.pointerId); pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); dragDist = 0; if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); } };
    const onMove = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect(); const sx = e.clientX - r.left, sy = e.clientY - r.top;
      const prev = pointers.get(e.pointerId);
      if (prev) {
        if (pointers.size === 2) {
          pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
          const [a, b] = [...pointers.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (pinch0) zoomAt((a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top, d / pinch0); pinch0 = d; dragDist += 10; return;
        }
        const dx = e.clientX - prev.x, dy = e.clientY - prev.y; dragDist += Math.abs(dx) + Math.abs(dy);
        cam.current.x -= dx / cam.current.scale; cam.current.y -= dy / cam.current.scale; flyAnim.current = null;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); dirty.current = true;
      }
      const h = pick(sx, sy);
      if (h !== hover.current) { hover.current = h; dirty.current = true; }
      props.current.onHover(h, sx, sy);
    };
    const onUp = (e: PointerEvent) => {
      const wasClick = pointers.size === 1 && dragDist < 6; pointers.delete(e.pointerId); pinch0 = 0;
      if (!wasClick) return;
      const r = cv.getBoundingClientRect(); const sx = e.clientX - r.left, sy = e.clientY - r.top;
      // city / wonder icons take priority
      const P = props.current;
      for (const c of P.data.cities) { const [cx, cy] = toScreen(c.x, c.y); if (Math.abs(cx - sx) < 50 && Math.abs(cy - bannerOff(cam.current.scale) - sy) < 11) { P.onCity(c.id); return; } }
      for (const w of P.data.wonders) { const [wx, wy] = toScreen(w.x, w.y); if (Math.hypot(wx - sx, wy - sy) < Math.max(12, Math.min(24, 6 + cam.current.scale * 1.5))) { P.onWonder(w.id); return; } }
      P.onSelect(pick(sx, sy));
    };
    const onLeave = () => { hover.current = null; dirty.current = true; props.current.onHover(null, 0, 0); };
    const onDbl = (e: MouseEvent) => { const r = cv.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, 2.2); };
    cv.addEventListener("wheel", onWheel, { passive: false });
    cv.addEventListener("pointerdown", onDown); cv.addEventListener("pointermove", onMove); cv.addEventListener("pointerup", onUp);
    cv.addEventListener("pointerleave", onLeave); cv.addEventListener("dblclick", onDbl);
    (window as unknown as { __syriaCam: unknown }).__syriaCam = { get: () => cam.current, set: (c: Camera) => { cam.current = c; dirty.current = true; } };
    return () => { cancelAnimationFrame(raf); ro.disconnect(); cv.removeEventListener("wheel", onWheel); cv.removeEventListener("pointerdown", onDown); cv.removeEventListener("pointermove", onMove); cv.removeEventListener("pointerup", onUp); cv.removeEventListener("pointerleave", onLeave); cv.removeEventListener("dblclick", onDbl); };
  }, []);

  return <canvas ref={ref} className="absolute inset-0 w-full h-full touch-none cursor-crosshair" />;
}

export function fitSyria(W: number, H: number): Camera {
  const panel = W > 700 ? 230 : 0, top = 70;
  const scale = Math.min((W - panel - 30) / 640, (H - top - 20) / 580);
  return { scale, x: 55 - panel / 2 / scale, y: 0 - top / 2 / scale };
}

const LON0 = 38.4, LAT0 = 34.8, KX = 111.32 * Math.cos((LAT0 * Math.PI) / 180), KY = 110.574;
export const proj = (lon: number, lat: number): [number, number] => [(lon - LON0) * KX, (LAT0 - lat) * KY];
function toHex(c: string) {
  if (c[0] === "#") return c;
  const m = c.match(/\d+/g)!; return "#" + m.slice(0, 3).map((v) => (+v).toString(16).padStart(2, "0")).join("");
}

function shade(hex: string, k: number) {
  const n = parseInt(hex.slice(1), 16); let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const f = (c: number) => Math.round(k >= 0 ? c + (255 - c) * k : c * (1 + k));
  r = f(r); g = f(g); b = f(b); return `rgb(${r},${g},${b})`;
}
const bannerOff = (s: number) => Math.min(38, 14 + Math.max(0, s - 3) * 0.6);
function popLevel(p: number) { return Math.max(1, Math.round(Math.log2(p / 4000))); }
function label(ctx: CanvasRenderingContext2D, t: string, x: number, y: number, col: string, size: number) {
  ctx.font = `600 ${size}px Segoe UI, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,.8)"; ctx.strokeText(t, x, y); ctx.fillStyle = col; ctx.fillText(t, x, y);
}
function banner(ctx: CanvasRenderingContext2D, name: string, lvl: number, x: number, y: number, col: string) {
  ctx.font = "700 12px Palatino Linotype, Georgia, serif"; const w = ctx.measureText(name).width + 34, h = 20;
  ctx.fillStyle = "rgba(0,0,0,.45)"; roundRect(ctx, x - w / 2 + 2, y - h / 2 + 2, w, h, 5); ctx.fill();
  const g = ctx.createLinearGradient(0, y - h / 2, 0, y + h / 2); g.addColorStop(0, shade(col, 0.15)); g.addColorStop(1, shade(col, -0.25));
  ctx.fillStyle = g; roundRect(ctx, x - w / 2, y - h / 2, w, h, 5); ctx.fill(); ctx.strokeStyle = "#d8b24a"; ctx.lineWidth = 1.2; ctx.stroke();
  ctx.beginPath(); ctx.arc(x - w / 2 + 11, y, 8, 0, 7); ctx.fillStyle = "#101820"; ctx.fill(); ctx.strokeStyle = "#d8b24a"; ctx.stroke();
  ctx.fillStyle = "#ffe7a0"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.font = "700 10px Segoe UI, sans-serif"; ctx.fillText(String(lvl), x - w / 2 + 11, y + 0.5);
  ctx.font = "700 12px Palatino Linotype, Georgia, serif"; ctx.fillStyle = "#fff4d6"; ctx.textAlign = "left"; ctx.fillText(name, x - w / 2 + 23, y + 0.5);
}
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
