// Windowed reads of public GeoTIFF / Cloud-Optimised GeoTIFF rasters, cached on disk.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { fromUrl, fromFile, addDecoder, BaseDecoder } from "geotiff";

// DEFLATE via Node's zlib. GDAL "sparse" GeoTIFFs (JRC flood maps) store empty blocks with 0 bytes,
// which geotiff.js cannot inflate: they decode to a zero-filled block (= value 0, i.e. not flooded).
class NodeDeflate extends BaseDecoder {
  async decode(fileDirectory, buffer) {
    if (buffer.byteLength === 0) {
      const w = fileDirectory.TileWidth || fileDirectory.ImageWidth, h = fileDirectory.TileLength || fileDirectory.RowsPerStrip;
      return new ArrayBuffer(w * h * (fileDirectory.BitsPerSample[0] / 8) * (fileDirectory.SamplesPerPixel || 1));
    }
    return super.decode(fileDirectory, buffer);
  }
  decodeBlock(buffer) { const b = zlib.inflateSync(Buffer.from(buffer)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); }
}
addDecoder([8, 32946], () => Promise.resolve(NodeDeflate));
import { CACHE } from "../lib.mjs";

const DIR = path.join(CACHE, "rasters");
fs.mkdirSync(DIR, { recursive: true });
const opened = new Map();
async function open(src) {
  if (!opened.has(src)) opened.set(src, /^https?:/.test(src) ? fromUrl(src, { allowFullFile: false, cacheSize: 400 }) : fromFile(src));
  return opened.get(src);
}

/**
 * Read a lon/lat window. `res` (degrees) requests decimated output (uses COG overviews when
 * present); omit it for native resolution (needed when summing counts such as population).
 * Returns { data: Float32Array, w, h, lon0, lat0, dLon, dLat, nodata }.
 */
export async function readWindow(src, [W, S, E, N], res) {
  const key = crypto.createHash("md5").update(JSON.stringify([src, W, S, E, N, res ?? 0])).digest("hex").slice(0, 16);
  const binP = path.join(DIR, key + ".bin"), metaP = path.join(DIR, key + ".json");
  if (fs.existsSync(binP) && fs.existsSync(metaP)) {
    const meta = JSON.parse(fs.readFileSync(metaP, "utf8"));
    const b = fs.readFileSync(binP); return { ...meta, data: new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4) };
  }
  const tiff = await open(src);
  const im = await tiff.getImage();
  const [bx0, by0, bx1, by1] = im.getBoundingBox();
  const IW = im.getWidth(), IH = im.getHeight(), rx = (bx1 - bx0) / IW, ry = (by1 - by0) / IH;
  const x0 = Math.max(0, Math.floor((W - bx0) / rx)), x1 = Math.min(IW, Math.ceil((E - bx0) / rx));
  const y0 = Math.max(0, Math.floor((by1 - N) / ry)), y1 = Math.min(IH, Math.ceil((by1 - S) / ry));
  if (x1 <= x0 || y1 <= y0) return null;
  const w = res ? Math.max(1, Math.min(x1 - x0, Math.round(((x1 - x0) * rx) / res))) : x1 - x0;
  const h = res ? Math.max(1, Math.min(y1 - y0, Math.round(((y1 - y0) * ry) / res))) : y1 - y0;
  const t0 = Date.now();
  const r = await tiff.readRasters({ window: [x0, y0, x1, y1], width: w, height: h, resampleMethod: "nearest", samples: [0] });
  const data = Float32Array.from(r[0]);
  const meta = { w, h, lon0: bx0 + x0 * rx, lat0: by1 - y0 * ry, dLon: ((x1 - x0) * rx) / w, dLat: ((y1 - y0) * ry) / h, nodata: im.getGDALNoData(), scale: im.fileDirectory.ModelPixelScale ? null : null };
  fs.writeFileSync(binP, Buffer.from(data.buffer)); fs.writeFileSync(metaP, JSON.stringify(meta));
  console.log(`    raster ${path.basename(src).slice(0, 48)} ${w}×${h} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  return { ...meta, data };
}

/** Iterate valid pixels: cb(lon, lat, value) */
export function eachPixel(win, cb) {
  if (!win) return;
  const { data, w, h, lon0, lat0, dLon, dLat, nodata } = win;
  for (let j = 0; j < h; j++) {
    const lat = lat0 - (j + 0.5) * dLat;
    for (let i = 0; i < w; i++) {
      const v = data[j * w + i];
      if (v === nodata || Number.isNaN(v) || v <= -9998) continue;
      cb(lon0 + (i + 0.5) * dLon, lat, v);
    }
  }
}

/** Nearest-pixel sampler */
export function sampler(win) {
  return (lon, lat) => {
    if (!win) return null;
    const i = Math.floor((lon - win.lon0) / win.dLon), j = Math.floor((win.lat0 - lat) / win.dLat);
    if (i < 0 || j < 0 || i >= win.w || j >= win.h) return null;
    const v = win.data[j * win.w + i];
    return v === win.nodata || v <= -9998 || Number.isNaN(v) ? null : v;
  };
}
