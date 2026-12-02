// Syria Central Bureau of Statistics (CBS) primary tables, via the Internet Archive.
//  • 2004 General Census of Population & Housing — one table per nāḥiya (TABgg-n-2004.htm,
//    gg = governorate code as in OCHA P-codes, n = nāḥiya index), listing every locality.
//  • Statistical Abstract 2011, table 3/2 — population actually living in Syria by
//    governorate on 31/12/2011 (thousands).
import fs from "node:fs";
import path from "node:path";
import { CACHE } from "../lib.mjs";

const UA = "syriaciv-data-pipeline/1.0 (open-data research)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DIR = path.join(CACHE, "cbs");
fs.mkdirSync(DIR, { recursive: true });

async function get(url, file) {
  const p = path.join(DIR, file);
  if (fs.existsSync(p) && fs.statSync(p).size > 500) return fs.readFileSync(p);
  for (let i = 0; i < 5; i++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(90000) });
      if (!r.ok) throw new Error(String(r.status));
      const b = Buffer.from(await r.arrayBuffer()); fs.writeFileSync(p, b); await sleep(700); return b;
    } catch (e) { console.warn(`  ! ${file}: ${e.message}`); await sleep(3000 * (i + 1)); }
  }
  return null;
}

const decode = (buf) => new TextDecoder("windows-1256").decode(buf);
const strip = (s) => s.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const num = (s) => { const v = parseInt(String(s).replace(/[^0-9]/g, ""), 10); return Number.isFinite(v) ? v : null; };

// A table holds one or two sections, each opened by a header row (محافظة / منطقة / ناحية [/ مدينة]).
// Governorate/district centres have a city section (neighbourhoods + city المجموع) before the
// nāḥiya section, whose localities list the city as one row and whose المجموع is the nāḥiya total.
// The last table of a district/governorate adds "مجموع منطقة …" / "مجموع محافظة …" rows (ignored).
function parseTable(html) {
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => strip(c[1])).filter(Boolean));
  const sections = []; let cur = null;
  for (const r of rows) {
    if (r.some((c) => /^محافظة/.test(c))) {
      const head = {};
      for (const c of r) { const m = c.match(/^(محافظة|منطقة|ناحية|مدينة)\s*:?\s*(.+)$/); if (m && !/^(\/|أو\s)/.test(m[2])) head[m[1]] = m[2].trim(); }
      cur = { head, rows: [], total: null, nahiyaTotal: null }; sections.push(cur); continue;
    }
    if (!cur || r.length < 5) continue;
    let name = r[0]; let vals = r.slice(1).map(num);
    if (vals[0] == null && r.length >= 6 && num(r[2]) != null) { name = `${r[0]} — ${r[1]}`; vals = r.slice(2).map(num); cur.quarterRows = true; } // "city | quarter | …" layout
    if (vals.slice(0, 4).some((v) => v == null)) continue;
    const [households, male, female, pop] = vals;
    if (pop !== male + female) continue;
    const rec = { name, households, male, female, pop };
    if (/^المجموع$/.test(name)) cur.total = rec;
    else if (/^مجموع ناحية/.test(name)) cur.nahiyaTotal = rec;
    else if (/^(مجموع|اجمالي|إجمالي)/.test(name)) continue;
    else cur.rows.push(rec);
  }
  const strip4 = ({ name, households, male, female, pop }) => ({ name, households, male, female, pop });
  const citySec = sections.find((x) => x.head["مدينة"] || x.quarterRows);
  const nh = sections.filter((x) => x !== citySec).pop() ?? citySec;
  const head = { ...(nh?.head || {}), ...(citySec?.head || {}) };
  const cityName = citySec ? citySec.head["مدينة"] || citySec.rows[0]?.name.split(" — ")[0] : null;
  if (cityName) head["مدينة"] = cityName;
  let total = nh?.nahiyaTotal || nh?.total || null;
  const localities = (nh?.rows || []).map(strip4);
  const cityPop = citySec?.total ? strip4(citySec.total) : null;
  if (citySec && nh !== citySec && cityPop && total) {
    const S = localities.reduce((a, l) => a + l.pop, 0);
    const listed = localities.some((l) => lev(normAr(l.name), normAr(cityName)) <= 1);
    const add = (a, b) => ({ households: a.households + b.households, male: a.male + b.male, female: a.female + b.female, pop: a.pop + b.pop });
    if (!listed && Math.abs(S + cityPop.pop - total.pop) <= 2) localities.unshift({ ...cityPop, name: cityName });              // total already includes the city (Suwayda)
    else if (!listed && Math.abs(S - total.pop) <= 2) { localities.unshift({ ...cityPop, name: cityName }); total = add(total, cityPop); } // city reported separately (Damascus)
  }
  return { gov: head["محافظة"], district: head["منطقة"], nahiya: head["ناحية"], city: head["مدينة"] ?? null, cityTotal: cityPop,
    quarters: citySec && citySec !== nh ? citySec.rows.map(strip4) : [], localities, total };
}

export async function census2004() {
  const out = path.join(DIR, "census2004.json");
  if (fs.existsSync(out)) return JSON.parse(fs.readFileSync(out, "utf8"));
  console.log("  CBS 2004 census: listing archived nāḥiya tables");
  const cdx = await (await fetch("http://web.archive.org/cdx/search/cdx?url=cbssyr.sy/new%20web%20site/General_census/census_2004/NH/*&output=json&fl=original,timestamp&filter=statuscode:200&collapse=urlkey", { headers: { "User-Agent": UA } })).json();
  const items = cdx.slice(1).map(([orig, ts]) => ({ orig, ts, file: orig.split("/").pop() })).filter((x) => /^TAB\d\d-\d+-2004\.htm$/.test(x.file));
  console.log(`  CBS 2004 census: ${items.length} tables (first run downloads them politely, ~5 min)`);
  const tables = [];
  for (const it of items) {
    const buf = await get(`http://web.archive.org/web/${it.ts}id_/${it.orig}`, it.file);
    if (!buf) continue;
    const t = parseTable(decode(buf));
    const [, gg, n] = it.file.match(/^TAB(\d\d)-(\d+)-/);
    tables.push({ file: it.file, govCode: `SY${gg}`, idx: +n, source: `http://web.archive.org/web/${it.ts}/${it.orig}`, ...t });
  }
  fs.writeFileSync(out, JSON.stringify(tables));
  return tables;
}

export async function abstract2011() {
  const buf = await get("http://web.archive.org/web/20250515030808id_/http://www.cbssyr.sy/yearbook/2011/Data-Chapter2/TAB-3-2-2011.htm", "TAB-3-2-2011.htm");
  const html = decode(buf);
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => strip(c[1])).filter(Boolean));
  const out = {};
  for (const r of rows) {
    if (r.length < 5) continue; const total = num(r[1]); if (total == null || !/^[A-Za-z]/.test(r[0])) continue;
    out[r[0].replace(/‎/g, "").trim()] = { total: total * 1000, female: num(r[2]) * 1000, male: num(r[3]) * 1000, ar: r[4] };
  }
  return { source: "CBS Statistical Abstract 2011, Table 3/2 (population actually living in Syria, 31/12/2011)", url: "http://web.archive.org/web/20250515030808/http://www.cbssyr.sy/yearbook/2011/Data-Chapter2/TAB-3-2-2011.htm", byGov: out };
}

// Arabic name normalisation for matching census names to OCHA COD-AB names
export function normAr(s = "") {
  return s.replace(/\([^)]*\)/g, "").replace(/[‌-‏]/g, "").replace(/[ً-ْـ]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
    .replace(/\b(مركز|ناحيه|ناحية|منطقه|مدينه)\b/g, "").replace(/^مركز\s*/, "").replace(/\s+/g, "").replace(/^ال/, "").replace(/(^|[^ا])ال/g, "$1").trim();
}
export function lev(a, b) {
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return prev[n];
}
