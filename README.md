# SyriaCiv: an interactive Civilization-style data map of Syria

**Live:** https://hasan-mhd.github.io/syria-civ/

A browser hex map of Syria in the style of a strategy game, built **only from published data**. No statistic in the app is hand-entered. Every population, rainfall, elevation, land-cover, hazard, facility and distance value is downloaded from a source listed below by `pipeline/build.mjs`.

The game layer (terrain classes and Civ yields) consists of deterministic, documented rules applied to those inputs. They are a visual mapping, not measurements. If a source has no value for a place, the app shows "—"; it never fills in an estimate.

## Run

```bash
npm install
npm run data      # downloads all sources into pipeline/cache (first run takes ~10 min), writes public/data/syria.json
npm run dev       # http://localhost:5197
npm run build     # production bundle in dist/
```

`node pipeline/build.mjs --refresh` clears the cache and downloads everything again.

## Map structure

| Layer | Hex spacing | Extent | Notes |
|---|---|---|---|
| National | 10 km | all 14 governorates | 2,244 hexes |
| Micro | 1.5 km | Tartous Governorate: 6 districts, 27 sub-districts | Arwad island holds its own hex |
| Detail | 250 m | Safita town and its three hills | |

The layers crossfade as you zoom. Projection: local equirectangular in km, centred on 38.4°E / 34.8°N.

## Sources

| Data | Source | Licence | Used for |
|---|---|---|---|
| Admin boundaries adm0–3, admin capitals, city neighbourhoods, 8,007 populated places | **OCHA COD-AB Syria** (HDX) | CC BY-IGO | grid membership, governorate/district/sub-district polygons and areas, city points |
| 2004 population by locality | **Syria Central Bureau of Statistics**, General Census of Population & Housing 2004, nāḥiya tables (`TABgg-n-2004.htm`, retrieved from Internet Archive copies of cbssyr.sy) | official statistics | 2004 population of sub-districts, districts, governorates and towns |
| 2011 population by governorate | **CBS Statistical Abstract 2011**, Table 3/2 (31 Dec 2011) | official statistics | governorate 2011 column |
| Gridded population 2015, 2020, 2025, 2026 | **WorldPop Global2 R2025A** constrained counts: 1 km UN-adjusted (national) and 100 m (coast, Safita, city footprints) | CC BY 4.0 | hex population and density, admin 2025 totals, town 2025 figures, Safita time series |
| Elevation | **AWS Terrain Tiles** (Terrarium; SRTM, GMTED2010, ETOPO1) | open | hex elevation and relief, Safita profiles and hill detection |
| Precipitation and temperature | **CHELSA V2.1** climatologies 1981–2010, BIO12 and BIO1 (30″) | CC BY 4.0 | rainfall and temperature lenses, terrain and food rules |
| Land cover | **ESA WorldCover 2021 v200** (10 m) | CC BY 4.0 | per-hex class shares, land-cover lens, terrain and yield rules |
| River flood hazard | **JRC / Copernicus GloFAS** flood hazard maps, 100-year return period depth (3″) | CC BY 4.0 | flood lens: share of each hex flooded, mean depth |
| Earthquakes | **USGS ComCat**, M ≥ 4.0 since 1900 | public domain | events near each hex, largest magnitude, quake markers |
| 2023 shaking | **USGS ShakeMap us6000jllz** (6 Feb 2023, M7.8) grid.xml | public domain | MMI per hex |
| Active faults | **GEM Global Active Faults Database** | CC BY-SA 4.0 | nearest fault name, slip type and distance; fault lines |
| Facilities, roads, rivers, land use | **OpenStreetMap** via Overpass | ODbL | hospitals, universities, schools, markets, power plants, refineries, ports, airports, dams, castles, museums, olive presses; road class; river proximity; orchard, olive, greenhouse and forest polygons on the coast |
| Wonders and city articles | **Wikidata** (coordinates P625, inception P571, UNESCO id P757, sitelinks) and **Wikipedia** page summaries | CC0 / CC BY-SA 4.0 | wonder positions, dates, descriptions and culture score; city extracts |
| Road distances | **OSRM** routing over OpenStreetMap | BSD-2 / ODbL | Safita → Tartous, Homs, Dreikish and Banyas |

`pipeline/registry.mjs` holds only identifiers: Wikipedia titles for the 16 wonders and city articles, and the four COD-AB capital names Safita links to. All coordinates, dates and text are fetched.

## How the data is processed

### Population
- **2004 census:** the pipeline parses all 270 archived nāḥiya tables (windows-1256 HTML).
  - Each table is split into sections. Governorate-centre tables carry a city section (quarters plus city total) before the nāḥiya section.
  - Rows labelled "مجموع منطقة…", "مجموع محافظة…" and "اجمالي…" (district, governorate and grand totals) are ignored.
  - Every table's locality rows sum exactly to its own total.
  - Totals by governorate match the published 2004 census, except Suwayda. There the CBS tables themselves total 304,907, against 313,231 in CBS summaries; the map uses the table figure. The national total from the tables is 17,912,520.
- **Census → OCHA sub-district:** tables are matched to OCHA COD-AB sub-districts by normalised Arabic name (diacritics, alef forms, ة/ه, "مركز", the article "ال" and parenthetical notes removed), using Levenshtein distance within the same governorate.
  - Sub-districts with no archived table (several in Aleppo, Idleb, Quneitra, Suwayda) have no 2004 value.
  - Their governorate shows a *partial* 2004 sum, labelled as partial and excluded from the growth calculation.
  - Unmatched tables are listed in `meta.censusUnmatched`.
- **Town 2004:**
  - Governorate centres use the city section total of their census table.
  - Other towns use the locality row whose name equals the OCHA place's Arabic name, inside the matched sub-district table.
- **2025 (and 2015, 2020, 2026 for Safita):** WorldPop pixel counts are summed with no rescaling:
  - **Hexes:** pixels whose centre falls in the hex.
  - **Admin units:** pixels inside the OCHA polygon (point in polygon).
  - **Governorate centres:** pixels inside the union of OCHA neighbourhood polygons for that city.
  - **Other towns:** pixels nearer the town's OCHA populated-place point than any other place in the same sub-district, and within 3 km.

  The 2004 and 2025 footprints differ, so the growth figures are indicative only.
- **Not available:** Safita town figures for 1981 and 1994 have no primary source the pipeline can reach, so the chart omits them instead of inventing values.

### Terrain classes (rules)
Rules are applied in order; the first match wins. National thresholds are given first, micro thresholds in brackets.
1. Sea hexes next to land → *coast*; other sea → *ocean*. Arwad → *island*.
2. WorldCover water share > 50 % → *lake*.
3. Elevation > 1,250 m (900 m), or relief > 650 m (220 m) with elevation > 700 m (600 m) → *mountains*. West of 36.42°E and north of 34.62°N this becomes *coastal range*.
4. Relief > 250 m (70 m), or elevation > 750 m (250 m) → *hills* (*coastal hills* in the coastal zone).
5. Within 5.5 km (1.2 km) of the Euphrates, Khabur, Orontes or Balikh (OSM), below 520 m, with cropland > 25 % → *floodplain*.
6. Coastal zone below 160 m → *coastal plain*.
7. Otherwise, by dominant WorldCover class:
   - bare → *desert* if CHELSA rainfall < 150 mm/yr, else *steppe*;
   - grass or shrub → *steppe* below 250 mm, *grassland* above;
   - crop or tree → *grassland* from 350 mm, else *plains*.

On the 250 m Safita layer, terrain is local relief versus a ring 600 m out: *summit* (> +18 m), *valley* (< −18 m), *hillside* (relief > 25 m) or *plateau*.

### Yields (game mapping, capped at 10)
- **Food:** terrain base (floodplain 3, grassland or coastal plain 2, …) + round(3 × cropland share) + 1 at ≥ 600 mm and +1 more at ≥ 950 mm + 1 near a river + OSM orchards, olives, citrus and vineyards (×3 share), greenhouses (×5) and farmland (×2). Sea next to the coast: +1.
- **Production:** terrain base (hills 2, …) + 2 per OSM power plant + 3 per refinery + up to 2 for quarries + 1 for a dam or olive press + industrial sites + round(2 × tree cover share).
- **Gold:** WorldPop population thresholds (national 20k / 100k / 500k / 1M; micro 1.5k / 6k / 25k / 80k) + trunk or motorway access + markets + airport (+1) + port (+2) + round(2 × built-up share).
- **Science:** 2 per OSM university (max 6) + colleges + 1 per 4 schools (coast only).
- **Culture:** OSM castles (2), archaeological sites, monuments and museums (max 4). A wonder adds **2 + 3 if UNESCO-listed + ½·log₂(number of Wikipedia language editions)**.
- **Energy and trade indices:** counts of OSM power plants, refineries, dams, ports, airports and markets, plus road class.

### Hazards (measured values, no composite index)
- **Earthquakes:** count and largest magnitude of USGS M ≥ 4 events within 50 km (25 km on the coast).
- **2023 shaking:** ShakeMap MMI at the hex centre.
- **Nearest GEM fault:** distance, name and slip type.
- **Flood:** share of JRC 100-year flood pixels with depth > 0 within the hex, and their mean depth.

## Safita
- **Burj:** SRTM gives about **370–380 m** at Chastel Blanc, which is at the Wikidata coordinates. The brief's 720 m is not reproduced by any elevation source used, and the City View says so.
- **Three hills:** detected as SRTM local maxima on the 250 m grid, within 1.8 km of the Burj and at least 450 m apart.
- **Trade links:** OSRM road distance and time to the COD-AB capital points of Tartous, Homs, Dreikish and Banyas. The straight-line distance to Krak des Chevaliers is computed from Wikidata coordinates.
- **Population:** CBS 2004 for the sub-district and town, plus WorldPop 2015, 2020, 2025 and 2026.
- **Facilities:** counts mapped in OSM inside the sub-district. These reflect how completely OSM is mapped there, not an official inventory.

## Satellite view and 3D tours

- **🛰 Satellite** (on by default): Esri World Imagery tiles are streamed by the browser and reprojected from Web Mercator onto the map's km grid (each tile is drawn in 4 latitude strips). The lens hexes sit on top at 38 % opacity. The imagery is not stored in this repository.
- **🎥 3D Tours** (top bar, or the "3D tour" button on a wonder): Three.js scenes of Burj Safita (Chastel Blanc), the Damascus Sword at Umayyad Square, the Umayyad Mosque, the Citadel of Aleppo, Krak des Chevaliers, Palmyra, Bosra, Margat, the Citadel of Salah Ed-Din, Arwad, Tartus old city and the Norias of Hama.
  - **Terrain:** SRTM elevation (Terrarium z15 tiles) at true vertical scale, sampled on a 220 × 220 mesh around the Wikidata coordinate.
  - **Imagery:** Esri World Imagery (z18, about 0.5 m/px; z17 for Palmyra), draped on the terrain.
  - **Buildings:** OpenStreetMap footprints (`npm run tours` → `public/data/tours/*.json`).
    - Extruded from the footprint's own `height` or `building:levels` tag (levels × 3 m) where present.
    - Otherwise from **JRC GHSL GHS-BUILT-H R2023A**: average net building height of the 100 m cell (epoch 2018, CC BY 4.0), sampled at the footprint centroid in Mollweide.
    - Footprints with no height in either source are drawn as outlines only. The panel shows the counts for each case.
  - **Tour stops:** named OSM historic, tourism, worship and memorial features within the area, with a guided camera tour.

## Known limitations
- OSM coverage in Syria is uneven, so facility counts and land-use areas are lower bounds.
- WorldPop 2025 is a modelled gridded product, constrained to built-up areas and UN-adjusted on the national grid. It is a published dataset, not a census.
- The JRC flood maps cover modelled river floodplains only (no pluvial or coastal flooding).
- GHSL building heights are 100 m cell averages, so every building in a cell gets the same height; monuments are not modelled in architectural detail.
- Boundaries follow OCHA COD-AB (2016 edition). They are not a statement on sovereignty; the Golan is shown as in the source.

## Project structure

```
pipeline/
  build.mjs           data pipeline (sources → hexes → syria.json)
  lib.mjs             projection, hex math, geometry, cached fetch, Terrarium, Overpass
  registry.mjs        identifiers only (Wikipedia titles, COD-AB capital names)
  sources/census.mjs  CBS 2004 nāḥiya tables + Statistical Abstract 2011
  sources/rasters.mjs windowed GeoTIFF/COG reads (WorldPop, CHELSA, WorldCover, JRC)
  sources/wiki.mjs    Wikipedia summaries + Wikidata claims
src/
  MapCanvas.tsx       Canvas2D renderer (3 LOD layers, hillshade, glyphs, banners)
  lenses.ts           18 lenses with their source notes
  components/         TileInspector, CityView / WonderView, DataExplorer, ui
```

## Attribution
Map data © OpenStreetMap contributors. Boundaries © OCHA / UNCS. Population © WorldPop (University of Southampton). Climate © CHELSA (WSL). Land cover © ESA WorldCover. Flood maps © European Commission JRC. Earthquake data: USGS. Building heights © European Commission JRC GHSL. Imagery: Esri, Maxar, Earthstar Geographics. Faults: GEM Foundation. Text excerpts from Wikipedia (CC BY-SA 4.0).
