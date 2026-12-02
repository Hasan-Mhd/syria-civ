import type { Hex } from "./types";

export type LensId =
  | "terrain" | "admin" | "population" | "elevation" | "food" | "production" | "gold" | "energy"
  | "trade" | "science" | "culture" | "rainfall" | "temperature" | "landcover" | "seismic" | "quake2023" | "flood" | "landuse";

type RGB = [number, number, number];
const hex2rgb = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
export function ramp(stops: string[]) {
  const c = stops.map(hex2rgb);
  return (t: number) => {
    t = Math.max(0, Math.min(1, t)) * (c.length - 1);
    const i = Math.min(c.length - 2, Math.floor(t)), f = t - i;
    const a = c[i], b = c[i + 1];
    return `rgb(${Math.round(a[0] + (b[0] - a[0]) * f)},${Math.round(a[1] + (b[1] - a[1]) * f)},${Math.round(a[2] + (b[2] - a[2]) * f)})`;
  };
}

export const TERRAIN: Record<string, { name: string; color: string }> = {
  ocean: { name: "Ocean", color: "#1d4f7a" },
  coast: { name: "Mediterranean Coast", color: "#3a87b0" },
  lake: { name: "Lake", color: "#3d8fc0" },
  island: { name: "Island", color: "#d9c58e" },
  coastal_plain: { name: "Coastal Plain", color: "#7fb34f" },
  grassland: { name: "Grassland", color: "#8fae48" },
  plains: { name: "Plains", color: "#b9b25a" },
  floodplain: { name: "River Valley (Floodplain)", color: "#5f9e3c" },
  steppe: { name: "Steppe", color: "#c9b07a" },
  desert: { name: "Desert", color: "#e2c891" },
  hills: { name: "Hills", color: "#a98f5a" },
  coastal_hills: { name: "Coastal Hills (Nusayriyah foothills)", color: "#6f9a46" },
  coastal_range: { name: "Coastal Mountains (Jabal al-Nusayriyah)", color: "#5d7b46" },
  mountains: { name: "Mountains", color: "#8b8378" },
  summit: { name: "Hill Crest", color: "#9b8a5b" },
  hillside: { name: "Hillside", color: "#7f9a4c" },
  valley: { name: "Valley", color: "#5f9a42" },
  plateau: { name: "Plateau", color: "#93a058" },
};

export const ADMIN_COLORS = ["#c0504d", "#4f81bd", "#9bbb59", "#8064a2", "#4bacc6", "#f79646", "#2c4d75", "#d99694", "#77933c", "#e2b33c", "#5e4b8b", "#2f9e8f", "#b65708", "#7a7a7a"];

const SEQ = {
  pop: ramp(["#14202c", "#3b2a5a", "#8a3b78", "#d9566a", "#f6a35c", "#fbe9a1"]),
  elev: ramp(["#2f6b3a", "#7da64e", "#d9cd7c", "#b8864e", "#8a5c3a", "#efe7dd"]),
  food: ramp(["#2a2416", "#55611f", "#7fa52b", "#a8d84a", "#e3ff9a"]),
  prod: ramp(["#22180f", "#5a3417", "#a3561c", "#e08a2c", "#ffd08a"]),
  gold: ramp(["#1f1a0c", "#5b4a12", "#a38420", "#e6c23a", "#fff1a6"]),
  sci: ramp(["#0f1a26", "#173f6b", "#2a74b8", "#5fb5ff", "#d4f0ff"]),
  cul: ramp(["#1c1022", "#4d1f5c", "#8f3aa3", "#d070de", "#ffd6ff"]),
  rain: ramp(["#e2c891", "#c9b07a", "#8fbf6a", "#3e9b6b", "#1f6f8f", "#123f6e"]),
  haz: ramp(["#1d2a1d", "#5b6b23", "#c8a62a", "#e2672b", "#b0142a"]),
  temp: ramp(["#2b4c8c", "#4f9bd0", "#bfe3c0", "#f3d27a", "#e8803a", "#b0242a"]),
  mmi: ramp(["#1d2a1d", "#3f7f5a", "#bcd65e", "#f2c440", "#e9772e", "#b8122b", "#5e0018"]),
  flood: ramp(["#2a2a22", "#2c5a6e", "#2f8cc0", "#6fd0ff", "#e6fbff"]),
  energy: ramp(["#1a1410", "#4a2c10", "#9a4a12", "#ff7b1a", "#ffe066"]),
  trade: ramp(["#14161c", "#2b3550", "#3f6aa0", "#5fc0d8", "#e8fbff"]),
};

export interface LensDef {
  id: LensId; name: string; icon: string; desc: string;
  color: (h: Hex, admin: (h: Hex) => string) => string;
  legend: { label: string; color: string }[] | { ramp: (t: number) => string; min: string; max: string };
  showYield?: keyof Hex["yl"] | "en" | "tr";
}

const logT = (v: number, max: number) => Math.log10(1 + v) / Math.log10(1 + max);
const seaColor = (h: Hex) => (h.t === "coast" ? "#2d6f98" : "#1a4568");
const lc = (h: Hex, f: () => string) => (h.land ? f() : seaColor(h));

export const WC_COLORS: Record<string, [string, string]> = {
  tree: ["Tree cover", "#2f6b2e"], shrub: ["Shrubland", "#a49a3c"], grass: ["Grassland", "#c9cf6a"], crop: ["Cropland", "#e8b84a"],
  built: ["Built-up", "#c0392b"], bare: ["Bare / sparse", "#d9c7a0"], water: ["Water", "#2f7fc0"], wetland: ["Wetland", "#3fa8a0"],
};
const SRC = {
  terrain: "Rules on SRTM elevation + ESA WorldCover 2021 + CHELSA precipitation + OSM rivers (see README).",
  pop: "WorldPop R2025A 2025 constrained counts (1 km UN-adjusted nationally, 100 m on the coast), summed per hex.",
};
export const LENSES: LensDef[] = [
  { id: "terrain", name: "Terrain", icon: "⛰", desc: SRC.terrain,
    color: (h) => TERRAIN[h.t]?.color ?? "#555",
    legend: ["coast", "coastal_plain", "coastal_hills", "coastal_range", "floodplain", "grassland", "plains", "steppe", "desert", "hills", "mountains", "lake"].map((k) => ({ label: TERRAIN[k].name, color: TERRAIN[k].color })) },
  { id: "admin", name: "Administrative", icon: "🏛", desc: "OCHA COD-AB: 14 governorates; Tartous' 6 districts and 27 sub-districts.",
    color: (h, admin) => lc(h, () => admin(h)), legend: [] },
  { id: "population", name: "Population Density", icon: "👥", desc: SRC.pop,
    color: (h) => lc(h, () => SEQ.pop(logT(h.d, 20000))), legend: { ramp: SEQ.pop, min: "0", max: "20k /km²" } },
  { id: "elevation", name: "Elevation", icon: "📈", desc: "Mean SRTM elevation of each hex (AWS Terrain Tiles).",
    color: (h) => (h.land ? SEQ.elev(Math.max(0, h.e) / 2200) : seaColor(h)), legend: { ramp: SEQ.elev, min: "0 m", max: "2,200 m" } },
  { id: "food", name: "Agriculture / Food", icon: "🌾", desc: "Food yield from terrain, WorldCover cropland share, CHELSA rainfall, OSM rivers and mapped orchards/greenhouses.",
    color: (h) => SEQ.food(h.yl.f / 8), legend: { ramp: SEQ.food, min: "0", max: "8+" }, showYield: "f" },
  { id: "production", name: "Production", icon: "⚒", desc: "Production yield from hill terrain, WorldCover tree cover and OSM industry, quarries, refineries, power plants.",
    color: (h) => SEQ.prod(h.yl.p / 8), legend: { ramp: SEQ.prod, min: "0", max: "8+" }, showYield: "p" },
  { id: "gold", name: "Gold / Economy", icon: "🪙", desc: "Gold yield from WorldPop population, OSM road class, ports, airports, markets and WorldCover built-up share.",
    color: (h) => SEQ.gold(h.yl.g / 8), legend: { ramp: SEQ.gold, min: "0", max: "8+" }, showYield: "g" },
  { id: "energy", name: "Energy & Industry", icon: "⚡", desc: "OSM power plants, refineries, dams and industrial sites.",
    color: (h) => lc(h, () => SEQ.energy(h.en / 8)), legend: { ramp: SEQ.energy, min: "none", max: "major" }, showYield: "en" },
  { id: "trade", name: "Trade & Transport", icon: "⚓", desc: "OSM road class, ports, airports, markets.",
    color: (h) => SEQ.trade(h.tr / 8), legend: { ramp: SEQ.trade, min: "remote", max: "hub" }, showYield: "tr" },
  { id: "science", name: "Universities & Education", icon: "🎓", desc: "OSM universities, colleges and (coast) schools.",
    color: (h) => lc(h, () => SEQ.sci(h.yl.s / 8)), legend: { ramp: SEQ.sci, min: "0", max: "8+" }, showYield: "s" },
  { id: "culture", name: "Historical Wonders", icon: "🏰", desc: "OSM castles, archaeological sites, museums; wonders scored from UNESCO status and Wikipedia reach (Wikidata).",
    color: (h) => lc(h, () => SEQ.cul(h.yl.c / 8)), legend: { ramp: SEQ.cul, min: "0", max: "8+" }, showYield: "c" },
  { id: "rainfall", name: "Rainfall", icon: "🌧", desc: "CHELSA V2.1 BIO12 mean annual precipitation 1981–2010.",
    color: (h) => lc(h, () => (h.rn == null ? "#333" : SEQ.rain(h.rn / 1400))), legend: { ramp: SEQ.rain, min: "0 mm", max: "1,400 mm" } },
  { id: "temperature", name: "Temperature", icon: "🌡", desc: "CHELSA V2.1 BIO1 mean annual air temperature 1981–2010.",
    color: (h) => lc(h, () => (h.tc == null ? "#333" : SEQ.temp((h.tc - 5) / 17))), legend: { ramp: SEQ.temp, min: "5 °C", max: "22 °C" } },
  { id: "landcover", name: "Land Cover", icon: "🛰", desc: "ESA WorldCover 2021 (10 m): dominant class per hex.",
    color: (h) => lc(h, () => { const w = h.wc; if (!w) return "#333"; const k = Object.entries(w).sort((a, b) => b[1] - a[1])[0]?.[0]; return WC_COLORS[k]?.[1] ?? "#555"; }),
    legend: Object.values(WC_COLORS).map(([label, color]) => ({ label, color })) },
  { id: "seismic", name: "Earthquakes", icon: "🌋", desc: "USGS catalogue: largest M≥4 event within 50 km (national) / 25 km (coast) since 1900; GEM active faults drawn.",
    color: (h) => lc(h, () => (h.qMax ? SEQ.haz((h.qMax - 4) / 3.8) : "#1d2a1d")), legend: { ramp: SEQ.haz, min: "none / M4", max: "M7.8" } },
  { id: "quake2023", name: "2023 Shaking", icon: "📳", desc: "USGS ShakeMap of the 6 Feb 2023 M7.8 Kahramanmaraş earthquake — Modified Mercalli Intensity.",
    color: (h) => lc(h, () => (h.mmi == null ? "#1d2a1d" : SEQ.mmi((h.mmi - 2) / 7))), legend: { ramp: SEQ.mmi, min: "MMI II", max: "IX" } },
  { id: "flood", name: "River Flood", icon: "🌊", desc: "JRC / Copernicus GloFAS 1-in-100-year river flood map: share of each hex under water.",
    color: (h) => lc(h, () => (h.fl ? SEQ.flood(Math.sqrt(h.fl / 0.5)) : "#2a2a22")), legend: { ramp: SEQ.flood, min: "0 %", max: "50 %+" } },
  { id: "landuse", name: "Land Use (Coast)", icon: "🫒", desc: "OSM land-use polygons on the coast; WorldCover class where OSM is unmapped.",
    color: (h) => {
      if (!h.land) return seaColor(h);
      const f = h.feat;
      return f === "olives" ? "#6b8e23" : f === "citrus" ? "#f0a030" : f === "greenhouses" ? "#e8eef2" : f === "woods" ? "#2f5d2e"
        : f === "urban" ? "#b04a3c" : f === "farmland" ? "#c8c060" : f === "industry" ? "#7a5c8a" : f === "quarry" ? "#9a9a9a"
        : f === "irrigation" ? "#6fbf6a" : "#3b4033";
    },
    legend: [["Olive groves (OSM)", "#6b8e23"], ["Citrus (OSM)", "#f0a030"], ["Greenhouses (OSM)", "#e8eef2"], ["Woods / tree cover", "#2f5d2e"], ["Urban / built-up", "#b04a3c"],
      ["Farmland / cropland", "#c8c060"], ["Industry (OSM)", "#7a5c8a"], ["Irrigated valley", "#6fbf6a"], ["None dominant", "#3b4033"]].map(([label, color]) => ({ label, color })) },
];
export const LENS_BY_ID = Object.fromEntries(LENSES.map((l) => [l.id, l])) as Record<LensId, LensDef>;

export const fmt = (n: number | undefined) => (n == null ? "—" : n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e4 ? Math.round(n / 1e3) + "k" : n.toLocaleString());
