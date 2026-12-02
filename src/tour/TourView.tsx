import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export interface TourStop { name: string; ar?: string | null; kind: string; x: number; z: number; osm: string; wd?: string | null }
export interface TourData {
  id: string; title: string; lat: number; lon: number; radius: number; zoom: number; desc?: string; wiki?: string; qid?: string; unescoId?: string | null; thumb?: string | null;
  buildings: { r: [number, number][]; h: number; mh: number; part: boolean; src: string; roof?: string | null; col?: string | null; n?: string | null }[];
  footprints: [number, number][][]; stops: TourStop[]; counts: { osmHeight: number; ghslHeight: number; footprintsNoHeight: number };
}

const IMAGERY = (z: number, x: number, y: number) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
const TERRAIN = (z: number, x: number, y: number) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
const M_LAT = 110574;

// web-mercator helpers (global pixel coords at zoom z, 256 px tiles)
const merc = (lon: number, lat: number, z: number) => {
  const n = 256 * 2 ** z, s = Math.sin((lat * Math.PI) / 180);
  return [((lon + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
};
const loadImg = (url: string) => new Promise<HTMLImageElement | null>((res) => { const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => res(i); i.onerror = () => res(null); i.src = url; });

/** Mosaic tiles covering a lon/lat box into one canvas; returns canvas + its mercator origin */
async function mosaic(z: number, bb: [number, number, number, number], url: (z: number, x: number, y: number) => string, onProgress?: (f: number) => void) {
  const [px0, py0] = merc(bb[0], bb[3], z), [px1, py1] = merc(bb[2], bb[1], z);
  const tx0 = Math.floor(px0 / 256), ty0 = Math.floor(py0 / 256), tx1 = Math.floor(px1 / 256), ty1 = Math.floor(py1 / 256);
  const cv = document.createElement("canvas"); cv.width = (tx1 - tx0 + 1) * 256; cv.height = (ty1 - ty0 + 1) * 256;
  const ctx = cv.getContext("2d", { willReadFrequently: true })!;
  const jobs: Promise<void>[] = []; let done = 0; const total = (tx1 - tx0 + 1) * (ty1 - ty0 + 1);
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++)
    jobs.push(loadImg(url(z, tx, ty)).then((im) => { if (im) ctx.drawImage(im, (tx - tx0) * 256, (ty - ty0) * 256); onProgress?.(++done / total); }));
  await Promise.all(jobs);
  return { cv, ctx, ox: tx0 * 256, oy: ty0 * 256, z };
}

export default function TourView({ tourId, onClose }: { tourId: string; onClose: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [tour, setTour] = useState<TourData | null>(null);
  const [status, setStatus] = useState("Loading tour data…");
  const [stopIdx, setStopIdx] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const api = useRef<{ goto: (i: number) => void; orbit: () => void } | null>(null);

  useEffect(() => { fetch(`./data/tours/${tourId}.json`).then((r) => r.json()).then(setTour).catch(() => setStatus("Tour data missing — run npm run tours")); }, [tourId]);

  useEffect(() => {
    if (!tour || !host.current) return;
    let disposed = false;
    const el = host.current;
    const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
    renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const R = tour.radius;
    scene.background = new THREE.Color("#a9c6df");
    scene.fog = new THREE.Fog("#c7d6e2", R * 1.6, R * 4.5);
    const camera = new THREE.PerspectiveCamera(45, el.clientWidth / el.clientHeight, 2, R * 20);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.maxPolarAngle = Math.PI * 0.47; controls.minDistance = 40; controls.maxDistance = R * 3.2;
    scene.add(new THREE.HemisphereLight("#dfeeff", "#6b5a40", 1.1));
    const sun = new THREE.DirectionalLight("#fff3dc", 2.4); sun.position.set(-R, R * 1.2, R * 0.6);
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: 10, far: R * 5 });
    scene.add(sun);

    const mLon = 111320 * Math.cos((tour.lat * Math.PI) / 180);
    const toLL = (x: number, z: number) => [tour.lon + x / mLon, tour.lat + z / M_LAT];   // z = metres north
    const bb: [number, number, number, number] = [tour.lon - (R * 1.05) / mLon, tour.lat - (R * 1.05) / M_LAT, tour.lon + (R * 1.05) / mLon, tour.lat + (R * 1.05) / M_LAT];
    let heightAt = (_x: number, _z: number) => 0;
    let raf = 0;

    (async () => {
      setStatus("Streaming SRTM terrain…");
      const dem = await mosaic(15, bb, TERRAIN);
      const dd = dem.ctx.getImageData(0, 0, dem.cv.width, dem.cv.height).data;
      const elevPx = (px: number, py: number) => { const i = (Math.max(0, Math.min(dem.cv.height - 1, py | 0)) * dem.cv.width + Math.max(0, Math.min(dem.cv.width - 1, px | 0))) * 4; return dd[i] * 256 + dd[i + 1] + dd[i + 2] / 256 - 32768; };
      const elevLL = (lon: number, lat: number) => {
        const [gx, gy] = merc(lon, lat, 15); const x = gx - dem.ox - 0.5, y = gy - dem.oy - 0.5; const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
        return (elevPx(x0, y0) * (1 - fx) + elevPx(x0 + 1, y0) * fx) * (1 - fy) + (elevPx(x0, y0 + 1) * (1 - fx) + elevPx(x0 + 1, y0 + 1) * fx) * fy;
      };
      const base = elevLL(tour.lon, tour.lat);
      heightAt = (x, z) => { const [lo, la] = toLL(x, z); return elevLL(lo, la) - base; };
      if (disposed) return;
      setStatus("Streaming satellite imagery…");
      const img = await mosaic(tour.radius > 1200 ? 17 : 18, bb, IMAGERY, (f) => setStatus(`Streaming satellite imagery… ${Math.round(f * 100)}%`));
      if (disposed) return;
      // terrain mesh
      const N = 220, size = R * 2.1;
      const geo = new THREE.PlaneGeometry(size, size, N, N); geo.rotateX(-Math.PI / 2);
      const pos = geo.attributes.position as THREE.BufferAttribute, uv = geo.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), zN = -pos.getZ(i); const [lo, la] = toLL(x, zN);
        pos.setY(i, elevLL(lo, la) - base);
        const [gx, gy] = merc(lo, la, img.z); uv.setXY(i, (gx - img.ox) / img.cv.width, 1 - (gy - img.oy) / img.cv.height);
      }
      geo.computeVertexNormals();
      const tex = new THREE.CanvasTexture(img.cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      const ground = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 })); ground.receiveShadow = true; scene.add(ground);
      // skirt ring of distant terrain (low res, untextured) for the horizon
      // buildings with real height tags
      const geoms: THREE.BufferGeometry[] = [];
      for (const b of tour.buildings) {
        if (b.r.length < 4) continue;
        const sh = new THREE.Shape(b.r.map(([x, z]) => new THREE.Vector2(x, z)));
        const g = new THREE.ExtrudeGeometry(sh, { depth: Math.max(1, b.h - b.mh), bevelEnabled: false });
        g.rotateX(-Math.PI / 2); // shape (x, z_north) → (x, y=0, -z): extrusion goes +y
        const cx = b.r.reduce((a, p) => a + p[0], 0) / b.r.length, cz = b.r.reduce((a, p) => a + p[1], 0) / b.r.length;
        const gy = Math.min(...b.r.map(([x, z]) => heightAt(x, z)), heightAt(cx, cz));
        g.translate(0, gy + b.mh, 0);
        geoms.push(g.index ? g.toNonIndexed() : g);
      }
      if (geoms.length) {
        const merged = mergeGeometries(geoms.map((g) => { g.deleteAttribute("uv"); return g; }));
        const m = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ color: "#e7dcc4", roughness: 0.85 })); m.castShadow = m.receiveShadow = true; scene.add(m);
      }
      // footprints without height data: outlined on the ground only (no invented heights)
      const lines: number[] = [];
      for (const r of tour.footprints) for (let i = 1; i < r.length; i++) { const [ax, az] = r[i - 1], [bx, bz] = r[i]; lines.push(ax, heightAt(ax, az) + 0.6, -az, bx, heightAt(bx, bz) + 0.6, -bz); }
      if (lines.length) { const lg = new THREE.BufferGeometry(); lg.setAttribute("position", new THREE.Float32BufferAttribute(lines, 3)); scene.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: "#fff1c4", transparent: true, opacity: 0.35 }))); }
      // stop markers
      for (const s of tour.stops) {
        const y = heightAt(s.x, s.z);
        const pin = new THREE.Mesh(new THREE.ConeGeometry(5, 14, 6), new THREE.MeshStandardMaterial({ color: "#ffcf4a", emissive: "#6a4a00" }));
        pin.rotation.x = Math.PI; pin.position.set(s.x, y + 32, -s.z); scene.add(pin);
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 25), new THREE.MeshBasicMaterial({ color: "#ffcf4a" })); stem.position.set(s.x, y + 12, -s.z); scene.add(stem);
      }
      setStatus("");
      camera.position.set(R * 0.9, R * 0.55, R * 0.9); controls.target.set(0, heightAt(0, 0) + 20, 0); controls.update();
    })();

    // camera animation
    let anim: { from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3; t0: number; dur: number } | null = null;
    let orbiting = false;
    const flyTo = (target: THREE.Vector3, dist: number, angle = Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z)) => {
      const to = new THREE.Vector3(target.x + Math.sin(angle) * dist, target.y + dist * 0.55, target.z + Math.cos(angle) * dist);
      anim = { from: camera.position.clone(), to, tFrom: controls.target.clone(), tTo: target.clone(), t0: performance.now(), dur: 3200 };
    };
    api.current = {
      goto: (i) => {
        orbiting = false;
        if (i < 0 || !tour.stops[i]) { flyTo(new THREE.Vector3(0, heightAt(0, 0) + 20, 0), R * 1.1); return; }
        const s = tour.stops[i]; flyTo(new THREE.Vector3(s.x, heightAt(s.x, s.z) + 10, -s.z), 240);
      },
      orbit: () => { orbiting = true; },
    };
    const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
    const loop = (now: number) => {
      if (anim) {
        const t = Math.min(1, (now - anim.t0) / anim.dur), e = ease(t);
        camera.position.lerpVectors(anim.from, anim.to, e); controls.target.lerpVectors(anim.tFrom, anim.tTo, e);
        if (t >= 1) { anim = null; orbiting = true; }
      } else if (orbiting) {
        const off = camera.position.clone().sub(controls.target); off.applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.0016); camera.position.copy(controls.target).add(off);
      }
      controls.update(); renderer.render(scene, camera); raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    const stopOrbit = () => { orbiting = false; anim = null; };
    renderer.domElement.addEventListener("pointerdown", stopOrbit); renderer.domElement.addEventListener("wheel", stopOrbit);
    const onResize = () => { renderer.setSize(el.clientWidth, el.clientHeight); camera.aspect = el.clientWidth / el.clientHeight; camera.updateProjectionMatrix(); };
    window.addEventListener("resize", onResize);
    return () => {
      disposed = true; cancelAnimationFrame(raf); window.removeEventListener("resize", onResize);
      controls.dispose(); scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); const mat = m.material as THREE.Material | undefined; (mat as THREE.MeshStandardMaterial)?.map?.dispose(); mat?.dispose?.(); });
      renderer.dispose(); el.removeChild(renderer.domElement); api.current = null;
    };
  }, [tour]);

  // guided tour: overview → each stop → overview
  useEffect(() => {
    if (!playing || !tour) return;
    const seq = [-1, ...tour.stops.map((_, i) => i).slice(0, 8), -1];
    let k = 0; setStopIdx(seq[0]); api.current?.goto(seq[0]);
    const id = setInterval(() => { k++; if (k >= seq.length) { setPlaying(false); api.current?.orbit(); return; } setStopIdx(seq[k]); api.current?.goto(seq[k]); }, 7500);
    return () => clearInterval(id);
  }, [playing, tour]);

  const stop = tour && stopIdx >= 0 ? tour.stops[stopIdx] : null;
  return (
    <div className="fixed inset-0 z-50 bg-black">
      <div ref={host} className="absolute inset-0" />
      {status && <div className="absolute inset-0 flex items-center justify-center pointer-events-none"><div className="civ-panel px-5 py-3 text-amber-100 animate-pulse">{status}</div></div>}
      <div className="civ-panel absolute left-3 top-3 max-w-[min(380px,calc(100vw-1.5rem))] p-4">
        <div className="text-[10px] uppercase tracking-[.3em] text-amber-400/80">3D tour</div>
        <h2 className="civ-title text-2xl">{tour?.title ?? "…"}</h2>
        {tour?.desc && <p className="mt-1 text-xs text-stone-300 line-clamp-5">{tour.desc}</p>}
        {tour && <div className="mt-2 flex flex-wrap gap-1.5">
          <button className="civ-btn active px-3 py-1 text-xs" onClick={() => setPlaying((p) => !p)}>{playing ? "⏸ Pause tour" : "▶ Play guided tour"}</button>
          <button className="civ-btn px-3 py-1 text-xs" onClick={() => { setPlaying(false); setStopIdx(-1); api.current?.goto(-1); }}>Overview</button>
        </div>}
        {tour && tour.stops.length > 0 && <div className="mt-2 max-h-[30vh] overflow-y-auto scroll-thin space-y-0.5">
          {tour.stops.map((s, i) => <button key={s.osm} onClick={() => { setPlaying(false); setStopIdx(i); api.current?.goto(i); }} className={`block w-full rounded px-2 py-1 text-left text-xs hover:bg-white/10 ${i === stopIdx ? "bg-amber-500/20 text-amber-100" : "text-stone-300"}`}>📍 {s.name} <span className="text-stone-500">· {s.kind}</span></button>)}
        </div>}
        {tour && <div className="mt-2 text-[9px] leading-snug text-stone-500">
          Terrain: SRTM (AWS Terrain Tiles) at true scale · Imagery: Esri World Imagery (Esri, Maxar, Earthstar Geographics) · Buildings: OpenStreetMap footprints. {tour.counts.osmHeight} are extruded from their own OSM height or level tags. {tour.counts.ghslHeight} take the average net building height of their 100 m cell from JRC GHSL GHS-BUILT-H 2018 (CC BY 4.0). {tour.counts.footprintsNoHeight} have no height in either source and are outlined only. Text: <a className="underline" href={tour.wiki} target="_blank" rel="noreferrer">Wikipedia</a> (CC BY-SA).
        </div>}
      </div>
      {stop && <div className="civ-panel absolute bottom-4 left-1/2 -translate-x-1/2 px-5 py-2 text-center">
        <div className="civ-title text-lg">{stop.name}</div>
        {stop.ar && <div className="text-amber-200/80 font-serif" dir="rtl">{stop.ar}</div>}
        <div className="text-[10px] text-stone-400">{stop.kind} · <a className="underline" href={`https://www.openstreetmap.org/${stop.osm}`} target="_blank" rel="noreferrer">OSM {stop.osm}</a></div>
      </div>}
      <button onClick={onClose} className="civ-btn absolute right-3 top-3 h-9 w-9 text-xl leading-none" aria-label="Close">×</button>
      <div className="absolute bottom-2 right-3 text-[10px] text-white/70 pointer-events-none">Drag to orbit · right-drag to pan · scroll to zoom</div>
    </div>
  );
}
