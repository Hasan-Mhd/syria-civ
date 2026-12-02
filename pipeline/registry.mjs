// Which places to feature. This file holds identifiers only (Wikipedia titles and names):
// every coordinate, date, description and number is fetched from a published source.

// Wonders → English Wikipedia titles. Coordinates/inception/UNESCO status come from Wikidata,
// descriptions from the Wikipedia page summary.
export const WONDER_TITLES = [
  { id: "palmyra", title: "Palmyra" },
  { id: "krak", title: "Krak des Chevaliers" },
  { id: "aleppo_citadel", title: "Citadel of Aleppo" },
  { id: "umayyad", title: "Umayyad Mosque" },
  { id: "chastel_blanc", title: "Chastel Blanc", featured: true },
  { id: "arwad", title: "Arwad" },
  { id: "marqab", title: "Margat" },
  { id: "bosra", title: "Bosra" },
  { id: "saladin", title: "Citadel of Salah Ed-Din" },
  { id: "dead_cities", title: "Dead Cities" },
  { id: "amrit", title: "Amrit" },
  { id: "tartous_cathedral", title: "Cathedral of Our Lady of Tortosa" },
  { id: "noria", title: "Norias of Hama" },
  { id: "mari", title: "Mari, Syria" },
  { id: "ugarit", title: "Ugarit" },
  { id: "qadmus_castle", title: "Qadmus" },
];

// Wikipedia titles for city articles where the OCHA English name does not resolve directly.
export const CITY_TITLES = {
  Tartous: "Tartus", Banyas: "Baniyas", "Sheikh Badr": "Al-Shaykh Badr", Qadmous: "Qadmus", Dreikish: "Dreikish", Safita: "Safita",
  Lattakia: "Latakia", Idleb: "Idlib", "Al-Hasakeh": "Al-Hasakah", "Deir-ez-Zor": "Deir ez-Zor", "Ar-Raqqa": "Raqqa", "Dar'a": "Daraa",
  "As-Sweida": "Suwayda", Quneitra: "Quneitra", Damascus: "Damascus", Aleppo: "Aleppo", Homs: "Homs", Hama: "Hama",
  Tadmor: "Palmyra (modern city)", Quamishli: "Qamishli", Jablah: "Jableh",
};

// Safita trade-link destinations: OCHA COD-AB capital names (coordinates come from COD-AB;
// road distance/time from OSRM routing over OpenStreetMap).
export const SAFITA_LINKS = ["Tartous", "Homs", "Dreikish", "Banyas"];

// 3D tours: Wikipedia title (centre from Wikidata P625), view radius in metres, imagery zoom.
export const TOURS = [
  { id: "safita", label: "Burj Safita (Chastel Blanc)", title: "Chastel Blanc", radius: 900 },
  { id: "damascus_sword", label: "Damascus Sword · Umayyad Square", title: "Umayyad Square", radius: 900 },
  { id: "umayyad", label: "Umayyad Mosque · Old Damascus", title: "Umayyad Mosque", radius: 800 },
  { id: "aleppo", label: "Citadel of Aleppo", title: "Citadel of Aleppo", radius: 900 },
  { id: "krak", label: "Krak des Chevaliers", title: "Krak des Chevaliers", radius: 900 },
  { id: "palmyra", label: "Palmyra", title: "Palmyra", radius: 1500, zoom: 17 },
  { id: "bosra", label: "Bosra theatre", title: "Roman Theatre at Bosra", radius: 900 },
  { id: "marqab", label: "Margat (Marqab)", title: "Margat", radius: 800 },
  { id: "saladin", label: "Citadel of Salah Ed-Din", title: "Citadel of Salah Ed-Din", radius: 900 },
  { id: "arwad", label: "Arwad island", title: "Arwad", radius: 900 },
  { id: "tartus_cathedral", label: "Tartus old city & cathedral", title: "Cathedral of Our Lady of Tortosa", radius: 800 },
  { id: "hama_norias", label: "Norias of Hama", title: "Norias of Hama", radius: 800 },
];
