#!/usr/bin/env node
/* web-research: the whole study in one command.

   node research.mjs --list candidates.txt [--trade "barber shop"] [--out folder]
                     [--pick 10] [--min-countries 5] [--max-per-country 3] [--chosen]

   candidates.txt: 20-30 URLs, grouped with "# Country" lines.
   --chosen        the list is already the final pick: skip ranking, study every URL in it.

   What it does:
     1. ranks every candidate (rank-candidates.mjs)      -> <out>/candidates.md
     2. picks the best N, spread over countries          -> <out>/chosen.txt
     3. screenshots and measures each one (research-shoot.mjs)
                                                          -> <out>/sites/NN-host/{*.png, report.md, data.json}
                                                             <out>/sites/overview.md, <out>/sites/sheet.html
     4. writes a summary draft from the numbers           -> <out>/summary-draft.md
   The draft has every count, colour, font and 3 design directions filled in.
   The parts that need eyes are marked "LOOK:"; Claude fills those after reading the screenshots.
   Needs scripts/setup.sh to have been run once. */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const HERE = path.dirname(new URL(import.meta.url).pathname);
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
if (argv.includes("--help") || !opt("--list")) {
  console.log(fs.readFileSync(new URL(import.meta.url), "utf8").split("*/")[0].replace("/*", "").trim());
  process.exit(argv.includes("--help") ? 0 : 2);
}
const list = path.resolve(opt("--list"));
const trade = opt("--trade", "these businesses");
const out = path.resolve(opt("--out", "research-" + new Date().toISOString().slice(0, 10)));
const PICK = +opt("--pick", 10), MIN_C = +opt("--min-countries", 5), MAX_PER = +opt("--max-per-country", 3);
fs.mkdirSync(out, { recursive: true });

const run = (script, args) => {
  const r = spawnSync(process.execPath, [path.join(HERE, script), ...args], { stdio: "inherit" });
  if (r.status === 2) process.exit(2); // setup missing or bad usage: the script said why
};

// read the list with countries
const items = []; let country = "";
for (const line of fs.readFileSync(list, "utf8").split("\n").map(s => s.trim()).filter(Boolean)) {
  if (line.startsWith("#")) country = line.replace(/^#+\s*/, ""); else items.push({ url: line, country });
}
const countryOf = new Map(items.map(i => [i.url, i.country]));

// 1 + 2. rank and pick
let chosen;
if (argv.includes("--chosen")) {
  chosen = items;
} else {
  console.log(`\n== 1. Ranking ${items.length} candidates`);
  run("rank-candidates.mjs", [path.join(out, "candidates.md"), "--list", list]);
  const ranked = JSON.parse(fs.readFileSync(path.join(out, "candidates.json"), "utf8"))
    .filter(r => r.score !== null).sort((a, b) => b.score - a.score);
  // best site of each country first (until MIN_C countries), then by score, max MAX_PER per country
  chosen = []; const per = new Map();
  const take = r => { chosen.push(r); per.set(r.country, (per.get(r.country) || 0) + 1); };
  for (const r of ranked) { if (per.size >= MIN_C || chosen.length >= PICK) break; if (!per.has(r.country)) take(r); }
  for (const r of ranked) { if (chosen.length >= PICK) break; if (!chosen.includes(r) && (per.get(r.country) || 0) < MAX_PER) take(r); }
  chosen.sort((a, b) => b.score - a.score);
  console.log(`\n== 2. Picked ${chosen.length} sites from ${per.size} countries${per.size < MIN_C ? ` (fewer than ${MIN_C}: add candidates from more countries)` : ""}`);
}
fs.writeFileSync(path.join(out, "chosen.txt"), chosen.map(c => `# ${c.country || "?"}\n${c.url}`).join("\n") + "\n");

// 3. screenshots and measurements
console.log(`\n== 3. Screenshots and measurements`);
run("research-shoot.mjs", [path.join(out, "sites"), "--list", path.join(out, "chosen.txt")]);

// 4. summary draft
const sitesDir = path.join(out, "sites");
const sites = fs.readdirSync(sitesDir).filter(d => fs.existsSync(path.join(sitesDir, d, "data.json")))
  .sort().map(d => JSON.parse(fs.readFileSync(path.join(sitesDir, d, "data.json"), "utf8")));
if (!sites.length) { console.error("No site could be studied. Check candidates.md for why."); process.exit(1); }
for (const s of sites) s.country = countryOf.get(s.url) || "?";
fs.writeFileSync(path.join(out, "summary-draft.md"), draft(sites));
console.log(`\n== 4. Summary draft: ${path.join(out, "summary-draft.md")}\n   Comparison sheet: ${path.join(sitesDir, "sheet.html")}`);

/* ---------- helpers ---------- */
function rgb(hex) { const v = parseInt(hex.slice(1), 16); return [v >> 16, (v >> 8) & 255, v & 255]; }
function lum(hex) { return rgb(hex).map(c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }).reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0); }
function contrast(a, b) { const x = lum(a), y = lum(b); return Math.round((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) * 100) / 100; }
function isDark(hex) { return lum(hex) < 0.18; }
function dist(a, b) { const p = rgb(a), q = rgb(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); }
function isSerif(f) { return !!f && (f.serif || (/serif|garamond|caslon|baskerville|bodoni|didot|times|georgia|playfair|lora|merriweather|cheltenham|gloock|recoleta|canela|tiempos|goudy|cinzel|trajan|cormorant|fraunces|freight|domaine/i.test(f.family) && !/sans/i.test(f.family))); }
function nums(list) { return list.map(s => s.n).join(", "); }
function mergeColours(groups, max) {
  const out = [];
  for (const c of groups.flat()) {
    const m = out.find(o => dist(o.hex, c.hex) < 40);
    if (m) m.share += c.share; else out.push({ hex: c.hex, share: c.share });
  }
  // average over the sites, so the shares stay a percentage of one screen
  return out.map(c => ({ hex: c.hex, share: c.share / groups.length })).sort((a, b) => b.share - a.share).slice(0, max);
}
function headFont(s) {
  const o = s.desktop.first.opening, b = o.biggestText;
  // a real headline is big; if the h1 is small or missing, the biggest text in the first screen is the headline
  if (o.h1 && (!b || o.h1.size >= b.size * 0.7)) return o.h1;
  return b || o.h1 || s.desktop.page.fonts.h2;
}
function mainButton(s) { return s.desktop.first.opening.buttons.find(b => b.bg !== "outline") || s.desktop.first.opening.buttons[0]; }

function draft(list) {
  const N = list.length;
  const has = k => list.filter(s => { const v = s.how.features[k]; return Array.isArray(v) ? v.length : v; });
  const featNames = { booking: "online booking", giftCards: "gift cards", onlineShop: "online shop", openingHours: "opening hours on the home page", phoneLink: "tap-to-call phone link", emailLink: "email link", map: "map", contactForm: "contact form", newsletter: "newsletter sign-up", reviews: "reviews", socials: "social links", languages: "more than one language", events: "events", delivery: "delivery apps" };
  const featRows = Object.keys(featNames).map(k => [k, has(k)]).sort((a, b) => b[1].length - a[1].length);
  const common = featRows.filter(([, l]) => l.length >= N / 2), rare = featRows.filter(([, l]) => l.length > 0 && l.length < N / 2);
  const actionFirst = list.filter(s => s.how.firstScreenHasAction);
  const words = list.map(s => s.how.mainActions[0]?.text).filter(Boolean);
  const tools = list.filter(s => s.how.features.bookingTool);
  const dark = list.filter(s => isDark(s.desktop.pixelsFirst[0]?.hex || "#FFFFFF"));
  const serif = list.filter(s => isSerif(headFont(s)));
  const photoHeavy = list.filter(s => s.desktop.first.opening.biggestPhotoShare >= 50);
  const lowC = list.filter(s => s.desktop.page.low.length);
  const avg = a => a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length * 10) / 10 : 0;

  // design directions: group sites by light/dark x serif/sans, biggest groups first
  const groups = new Map();
  for (const s of list) {
    const key = (isDark(s.desktop.pixelsFirst[0]?.hex || "#FFFFFF") ? "Dark" : "Light") + " + " + (isSerif(headFont(s)) ? "serif" : "sans-serif");
    if (!groups.has(key)) groups.set(key, []); groups.get(key).push(s);
  }
  let dirs = [...groups].sort((a, b) => b[1].length - a[1].length).slice(0, 3);
  const flipped = ["Light + serif", "Light + sans-serif", "Dark + serif", "Dark + sans-serif"].filter(k => !groups.has(k));
  while (dirs.length < 3 && flipped.length) dirs.push([flipped.shift(), []]);

  const dirText = dirs.map(([key, members], i) => {
    const letter = "ABC"[i];
    if (!members.length) return `### Direction ${letter}: ${key} (none of the studied sites do this)
A way to stand out. LOOK: decide whether it suits ${trade}, and build the palette from scratch.`;
    const pal = mergeColours(members.map(s => s.desktop.pixelsFirst.slice(0, 5)), 4);
    const btns = members.map(mainButton).filter(b => b && b.bg !== "outline");
    const fonts = [...new Set(members.map(s => headFont(s)?.family).filter(Boolean))];
    const body = [...new Set(members.map(s => s.desktop.page.fonts.body?.family).filter(Boolean))];
    const photo = Math.round(avg(members.map(s => s.desktop.first.opening.biggestPhotoShare)));
    return `### Direction ${letter}: ${key}, like ${members.map(s => `${s.n}. ${s.host}`).join(", ")}
- Colours seen (first screen, merged): ${pal.map(c => `${c.hex} (${Math.round(c.share)}%)`).join(", ")}
- Main buttons: ${btns.map(b => `${b.bg} with ${b.color} text (contrast ${contrast(b.bg, b.color)})`).join("; ") || "outlined buttons"}
- Headline fonts: ${fonts.join(", ") || "?"}; text fonts: ${body.join(", ") || "?"}
- Photos cover about ${photo}% of the first screen
- LOOK: name the mood in two words, pick 4 colours for the new site (new values in the same mood, not copied), and choose a free font pair in this style.`;
  }).join("\n\n");

  return `# ${trade[0].toUpperCase() + trade.slice(1)} websites in Europe: summary draft
Made by research.mjs on ${new Date().toISOString().slice(0, 10)} from ${N} sites in ${new Set(list.map(s => s.country)).size} countries.
Everything below LOOK: still needs a human-eye check of the screenshots. Replace each LOOK line with what you see, then delete this note.

## The sites
| # | site | country | photos in first screen | main button | headline font | text below contrast minimum |
|---|---|---|---|---|---|---|
${list.map(s => `| ${s.n} | [${s.host}](${s.url}) | ${s.country} | ${s.desktop.first.opening.biggestPhotoShare}% | ${s.how.mainActions[0] ? `"${s.how.mainActions[0].text}"` : "none"} | ${headFont(s)?.family || "?"} ${headFont(s)?.size || ""}px | ${s.desktop.page.low.length || "none"} |`).join("\n")}

## What most of them do (visitors expect this)
${common.map(([k, l]) => `- ${featNames[k]}: ${l.length} of ${N} (${nums(l)})`).join("\n") || "- no feature is shared by half the sites"}
- Main action visible without scrolling: ${actionFirst.length} of ${N}
- LOOK: anything else most sites share (section order, a story section, a team section…)

## How they work
- Main button words: ${words.map(w => `"${w}"`).join(", ") || "none found"}
- Booking: ${tools.length ? tools.map(s => `${s.n} uses ${s.how.features.bookingTool}`).join(", ") : "no outside booking tool detected"}${has("booking").length > tools.length ? `; others book through their own page or by phone` : ""}
- Menu: about ${Math.round(avg(list.map(s => s.how.navCount)))} links on average; pages are about ${avg(list.map(s => s.how.screens))} screens long
- Phones: action bar fixed at the bottom on ${list.filter(s => s.phoneBits.bottomBar).length} of ${N}; menu button on ${list.filter(s => s.phoneBits.burgerMenu).length}; sideways-scroll bugs on ${list.filter(s => s.phoneBits.sideways).length}
- Text: sentences average ${Math.round(avg(list.map(s => s.how.avgSentenceWords).filter(Boolean)))} words
- LOOK: the visitor's path from the first screen to booking or ordering, and how many clicks it takes

## Features only some have (room to stand out)
${rare.map(([k, l]) => `- ${featNames[k]}: ${l.length} of ${N} (${nums(l)})`).join("\n") || "- none"}

## Colours
- First screen: dark on ${dark.length} of ${N} (${nums(dark) || "-"}), light on ${N - dark.length}
- Photos cover half the first screen or more on ${photoHeavy.length} of ${N}
- Each site's main combination (most-seen colour, second colour, main button):
${list.map(s => { const p = s.desktop.pixelsFirst, b = mainButton(s); return `  - ${s.n}. ${s.host}: ${p[0]?.hex || "?"} + ${p[1]?.hex || "?"}, button ${b ? (b.bg === "outline" ? "outlined, " + b.color : b.bg + " / " + b.color) : "none"}`; }).join("\n")}
- LOOK: which combinations look best in the screenshots, and why

## Contrast
${lowC.length ? lowC.map(s => `- ${s.n}. ${s.host}: ${[...new Map(s.desktop.page.low.map(l => [l.fg + l.bg, l])).values()].slice(0, 3).map(l => `${l.fg} on ${l.bg} = ${l.ratio} ("${l.text.slice(0, 30)}")`).join(", ")}`).join("\n") : "- every site passes the 4.5 minimum for normal text"}
- Text over photos is not measured. LOOK: check it in the screenshots.

## Fonts
- Serif headlines on ${serif.length} of ${N}${serif.length ? ` (${nums(serif)})` : ""}
- Pairs (headline + text): ${list.map(s => `${headFont(s)?.family || "?"} + ${s.desktop.page.fonts.body?.family || "?"}`).join("; ")}
- Headline sizes: ${list.map(s => headFont(s)?.size).filter(Boolean).join(", ")} px; CAPS used on about ${Math.round(avg(list.map(s => s.desktop.page.fonts.capsElements)))} elements per page
- LOOK: what the type style says about each place (old shop sign, menu board, modern studio…)

## Layering
- Sticky or fixed parts: ${list.map(s => `${s.n}: ${s.desktop.page.layers.stickyOrFixed.length}`).join(", ")}
- Text over photos on ${list.filter(s => s.desktop.page.layers.textOverPhoto).length} of ${N}; see-through overlays on ${list.filter(s => s.desktop.page.layers.overlays).length}
- Corners: ${list.map(s => `${s.n}: ${s.desktop.page.layers.rounded[0] || "square"}`).join(", ")}
- LOOK: how sections are separated (colour bands, lines, space, photos) and how depth is made

## Avoid
${[
  ...lowC.map(s => `- Low-contrast text like ${s.host} (${s.desktop.page.low[0].fg} on ${s.desktop.page.low[0].bg} = ${s.desktop.page.low[0].ratio})`),
  ...list.filter(s => !s.how.firstScreenHasAction).map(s => `- No main action in the first screen (${s.host})`),
  ...list.filter(s => s.phoneBits.sideways).map(s => `- Sideways scrolling on phones (${s.host})`),
  ...list.filter(s => s.how.navCount > 10).map(s => `- A crowded menu: ${s.how.navCount} links (${s.host})`),
].join("\n") || "- nothing obvious from the numbers"}
- LOOK: anything that looks dated, cluttered or generic in the screenshots

## Build brief for the new site
- Business: LOOK (name, city), main action: ${words[0] ? `"${words[0]}"-style button` : "LOOK"}, visible in the first screen
- Must have: ${common.map(([k]) => featNames[k]).join(", ") || "LOOK"}
- Could stand out with: ${rare.slice(0, 3).map(([k]) => featNames[k]).join(", ") || "LOOK"}
- Phone: ${list.filter(s => s.phoneBits.bottomBar).length >= N / 2 ? "fixed bottom action bar (most sites have one)" : "a fixed bottom action bar would stand out (few sites have one)"}
- Sections in order: LOOK (from the full-page screenshots)

## Three design directions
${dirText}

Rule: patterns, never copies. Use new colour values in the same mood, your own photos and new text.
`;
}
