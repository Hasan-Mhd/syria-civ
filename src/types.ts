export type Layer = "national" | "micro" | "ultra";

export interface Yields { f: number; p: number; g: number; s: number; c: number }

export interface Hex {
  q: number; r: number; x: number; y: number; lon: number; lat: number;
  t: string; land: 0 | 1; e: number; em: number; rl: number;
  pop: number; d: number; yl: Yields; en: number; tr: number;
  rn?: number; tc?: number;                       // CHELSA precipitation (mm/yr), temperature (°C)
  wc?: Record<string, number>;                    // ESA WorldCover class shares
  fl?: number; fd?: number;                       // JRC 100-yr flood: share of hex flooded, mean depth (m)
  qN: number; qR: number; qMax?: number;          // USGS M4+ events within qR km
  mmi?: number;                                   // USGS ShakeMap 2023 MMI
  flt: number; faultName?: string; faultSlip?: string; // GEM nearest active fault (km)
  gov?: string; dist?: string; sub?: string; feat?: string; wonder?: string; city?: string;
  named?: { k: string; n: string }[]; rd?: number; lu?: Record<string, number>;
  island?: boolean; coastal?: boolean; rel?: number; poi?: Record<string, number>; riv?: 1;
  layer?: Layer;
}

export interface City {
  id: string; name: string; ar?: string; lat: number; lon: number; x: number; y: number; level: number;
  gov?: string; govP?: string; dist?: string; distP?: string; subP?: string;
  pop2004?: number; pop2004src?: string[]; pop2004kind?: string;
  pop2025?: number; pop2025method?: string;
  wiki?: string; extract?: string; thumb?: string;
  facilities: { kind: string; name: string; osm: string }[];
}
export interface Wonder {
  id: string; name: string; ar?: string; lat: number; lon: number; x: number; y: number; qid?: string;
  unescoId?: string | null; inception?: string | null; sitelinks: number; desc?: string; wiki?: string; thumb?: string | null;
  culture: number; gold: number; featured?: boolean;
}
export interface Facility { kind: string; name: string; x: number; y: number; lon: number; lat: number; osm: string; output?: string | null; fuel?: string | null }
export interface Line { c?: string; n?: string; major?: boolean; p: [number, number][] }
export interface Region { id: string; district?: string; rings: [number, number][][] }
export interface Quake { x: number; y: number; m: number; t: string }

export interface Stat {
  id: string; ar?: string; pcode: string; area: number; hexes: number;
  pop2004?: number | null; pop2004Partial?: number | null; pop2011?: number | null; pop2025: number; density: number; growthPct?: number | null;
  households2004?: number | null; censusTables?: string[];
  food: number; production: number; gold: number; science: number; culture: number; energy: number; trade: number;
  elevMean: number | null; elevMax: number | null; precipMean: number | null; tempMean: number | null;
  floodShare: number | null; quakesM4: number; mmi2023Max: number | null;
  hospitals: number; universities: number; schools: number; orchardKm2: number; greenhouseKm2: number;
  cropKm2: number; treeKm2: number; builtKm2: number;
  district?: string; seat?: string | null;
}

export interface SeriesPt { year: number; pop: number | null; source: string }
export interface SafitaData {
  townPopulation: SeriesPt[]; subdistrictPopulation: SeriesPt[];
  district2004: number | null; district2025: number;
  hills: { name: string; lat: number; lon: number; srtm: number }[];
  links: { to: string; roadKm: number | null; minutes: number | null; straightKm: number; dir: string }[];
  osmCounts: Record<string, number>; osmNamed: { kind: string; name: string }[];
  briefCitadelClaim: number;
  profile: {
    we: { d: number; e: number }[]; ns: { d: number; e: number }[];
    burjSrtm: number; peakSrtm: { e: number; lon: number; lat: number }; townMeanSrtm: number | null;
  };
  precip: number | null; temp: number | null; landCover: Record<string, number>;
}

export interface Source { id: string; name: string; url: string; license: string }
export interface SyriaData {
  meta: { generated: string; layers: Record<Layer, { spacing: number; s: number }>; sources: Source[]; osmFailed: string[]; censusUnmatched: string[]; censusMatchedSubdistricts: number; subdistrictsTotal: number };
  national: Hex[]; micro: Hex[]; ultra: Hex[];
  boundaries: { country: [number, number][][]; adm1: Region[]; tartousAdm2: Region[]; tartousAdm3: Region[] };
  roads: Line[]; roads2: Line[]; rivers: Line[]; faults: Line[]; quakes: Quake[];
  cities: City[]; wonders: Wonder[]; facilities: Facility[];
  governorates: Stat[]; districts: Stat[]; subdistricts: Stat[];
  safita: SafitaData;
}

export type Highlight = { kind: "gov" | "dist" | "sub"; ids: Set<string> } | null;
