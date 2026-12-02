// Wikipedia page summaries (CC BY-SA) + Wikidata facts for featured places.
import fs from "node:fs";
import path from "node:path";
import { CACHE, cachedFetch } from "../lib.mjs";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// polite: ~1 uncached request per second (Wikimedia rate limits anonymous clients)
async function get(url, file) { const fresh = !fs.existsSync(path.join(CACHE, file)); const r = await cachedFetch(url, file); if (fresh) await sleep(1100); return r; }

export async function wikiPlace(title) {
  const t = encodeURIComponent(title.replace(/ /g, "_"));
  const sum = JSON.parse(await get(`https://en.wikipedia.org/api/rest_v1/page/summary/${t}`, `wiki/summary_${t}.json`));
  const qid = sum.wikibase_item;
  let wd = {};
  if (qid) {
    const ent = JSON.parse(await get(`https://www.wikidata.org/wiki/Special:EntityData/${qid}.json`, `wiki/wd_${qid}.json`)).entities[qid];
    const claim = (p) => ent.claims?.[p]?.[0]?.mainsnak?.datavalue?.value;
    const coord = claim("P625");
    const inception = claim("P571")?.time;
    wd = {
      qid,
      lat: coord?.latitude, lon: coord?.longitude,
      unescoId: claim("P757") ?? null,
      inception: inception ? inception.replace(/^\+/, "").slice(0, inception.startsWith("-") ? 6 : 5).replace(/-$/, "") : null,
      heritage: (ent.claims?.P1435 || []).map((c) => c.mainsnak?.datavalue?.value?.id).filter(Boolean),
      sitelinks: Object.keys(ent.sitelinks || {}).length,
      labelAr: ent.labels?.ar?.value ?? null,
      population: (ent.claims?.P1082 || []).map((c) => ({
        value: +c.mainsnak?.datavalue?.value?.amount,
        year: c.qualifiers?.P585?.[0]?.datavalue?.value?.time?.slice(1, 5) ?? null,
        ref: c.references?.[0]?.snaks?.P854?.[0]?.datavalue?.value ?? null,
      })).filter((p) => p.value > 0),
    };
  }
  return {
    title: sum.title, url: sum.content_urls?.desktop?.page, extract: sum.extract, description: sum.description,
    thumb: sum.thumbnail?.source ?? null, lat: wd.lat ?? sum.coordinates?.lat, lon: wd.lon ?? sum.coordinates?.lon, ...wd,
  };
}
