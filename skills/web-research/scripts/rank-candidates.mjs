#!/usr/bin/env node
/* web-research: quick quality check of 15-30 candidate sites, to pick the best 10 to study.

   Usage (after running scripts/setup.sh once):
     node rank-candidates.mjs <out-file.md> <url> [more urls...]
     node rank-candidates.mjs <out-file.md> --list candidates.txt     (one URL per line; "# Country" lines allowed)

   For each site it opens the home page on a phone (390px) and a computer (1440px) and scores:
     loads over https, not blocked, load time, fits the phone screen, has a viewport tag,
     a clear headline, a main action in the first screen, real photos, text contrast,
     a recent copyright year (old years suggest an abandoned site).
   Writes a ranked table. Blocked sites are listed as skipped and never worked around. */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

function loadPlaywright() {
  const home = process.env.WEB_RESEARCH_HOME || path.join(os.homedir(), ".cache", "web-research");
  const bases = [home, process.cwd(), path.dirname(new URL(import.meta.url).pathname), ...(process.env.NODE_PATH || "").split(path.delimiter).filter(Boolean).map(p => path.dirname(p))];
  for (const b of bases) { try { return createRequire(path.join(b, "noop.js"))("playwright"); } catch { /* next */ } }
  console.error("Playwright not found. Run once: bash " + path.join(path.dirname(new URL(import.meta.url).pathname), "setup.sh"));
  process.exit(2);
}

const args = process.argv.slice(2), outFile = args.shift();
const items = []; let country = "";
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--list") {
    for (const line of fs.readFileSync(args[++i], "utf8").split("\n").map(s => s.trim()).filter(Boolean)) {
      if (line.startsWith("#")) country = line.replace(/^#+\s*/, ""); else items.push({ url: line, country });
    }
  } else items.push({ url: args[i], country: "" });
}
if (!outFile || !items.length) { console.error("Usage: node rank-candidates.mjs <out-file.md> <url> [more urls...]"); process.exit(2); }

const { chromium } = loadPlaywright();

/* A real block page: an error status, or a short page whose title or text is a challenge.
   A normal page that merely mentions reCAPTCHA (the spam badge) is not blocked. */
async function isBlocked(page, status) {
  if ([401, 403, 429, 503].includes(status)) return true;
  const title = (await page.title().catch(() => "")) || "";
  const text = ((await page.textContent("body").catch(() => "")) || "").trim();
  if (/just a moment|attention required|access denied|are you a robot|security check|ddos protection/i.test(title)) return true;
  return text.length < 1500 && /verify you are human|complete the captcha|checking your browser|access denied|enable javascript and cookies/i.test(text);
}

const year = new Date().getFullYear();
const browser = await chromium.launch();
const rows = [];

function inPage() {
  const parse = c => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] === undefined ? 1 : p[3] }; };
  const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lum = c => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  const bgOf = el => { for (let p = el; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.backgroundImage !== "none") return null; const c = parse(s.backgroundColor); if (c && c.a > 0.9) return c; } return { r: 255, g: 255, b: 255, a: 1 }; };
  let low = 0, checked = 0;
  for (const el of document.querySelectorAll("p, li, a, span, h1, h2, h3, button")) {
    if (checked > 300) break;
    const t = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join("");
    if (t.length < 3) continue;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const bg = bgOf(el); if (!bg) continue;
    const fg = parse(getComputedStyle(el).color); if (!fg) continue;
    checked++;
    const a = lum(fg), b = lum(bg), cr = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const big = parseFloat(getComputedStyle(el).fontSize) >= 24;
    if (cr < (big ? 3 : 4.5)) low++;
  }
  const h1 = [...document.querySelectorAll("h1")].find(h => h.getBoundingClientRect().height > 0);
  const action = [...document.querySelectorAll("a, button")].some(el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.top < innerHeight && r.height > 20 && el.textContent.trim().length > 1 && ((s.backgroundColor !== "rgba(0, 0, 0, 0)") || parseFloat(s.borderTopWidth) > 0); });
  const bigImgs = [...document.querySelectorAll("img, video")].filter(i => { const r = i.getBoundingClientRect(); return r.width > 200 && r.height > 150; }).length;
  const years = ((document.querySelector("footer") || document.body).innerText.match(/(?:©|copyright)\s*(?:\d{4}\s*[–-]\s*)?(\d{4})/i) || [])[1];
  return { low, checked, h1: !!h1, action, bigImgs, copyright: years ? +years : null, viewport: !!document.querySelector('meta[name="viewport"]'), sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 };
}

for (const it of items) {
  const row = { ...it, host: (() => { try { return new URL(it.url).host.replace(/^www\./, ""); } catch { return it.url; } })(), score: 0, notes: [] };
  try {
    for (const [name, vp, mobile] of [["phone", { width: 390, height: 844 }, true], ["desktop", { width: 1440, height: 900 }, false]]) {
      const ctx = await browser.newContext({ viewport: vp, isMobile: mobile, hasTouch: mobile, locale: "en-GB" });
      const page = await ctx.newPage();
      const t0 = Date.now();
      const res = await page.goto(it.url, { waitUntil: "domcontentloaded", timeout: 40000 });
      await page.waitForLoadState("load", { timeout: 20000 }).catch(() => {}); // some sites never finish every request
      const ms = Date.now() - t0, status = res ? res.status() : 0;
      if (await isBlocked(page, status)) { await ctx.close(); throw new Error("blocked (" + status + ")"); }
      if (status >= 400) { await ctx.close(); throw new Error("error " + status); }
      await page.waitForTimeout(800);
      const m = await page.evaluate(inPage);
      row[name] = { ms, ...m };
      if (name === "phone") row.https = page.url().startsWith("https://");
      await ctx.close();
    }
    const p = row.phone, d = row.desktop;
    const add = (pts, ok, bad) => { if (ok) row.score += pts; else if (bad) row.notes.push(bad); };
    add(1, row.https, "no https");
    add(2, d.ms < 4000, "slow (" + (d.ms / 1000).toFixed(1) + "s)");
    add(2, !p.sideways && p.viewport, p.sideways ? "sideways scroll on phone" : "no viewport tag");
    add(1, d.h1, "no h1");
    add(2, p.action && d.action, "no main action in first screen");
    add(1, d.bigImgs >= 3, "few real photos");
    const share = d.checked ? d.low / d.checked : 0;
    add(2, share < 0.05, Math.round(share * 100) + "% of text below contrast minimum (rough check)");
    add(1, !d.copyright || d.copyright >= year - 2, "copyright " + d.copyright + " (maybe abandoned)");
    row.max = 12;
    console.log(`${String(row.score).padStart(2)}/12  ${row.host}`);
  } catch (e) {
    row.skipped = (/Timeout/.test(String(e.message)) ? "not responding (too slow)" : String(e.message || e).split("\n")[0]);
    console.log(`skip   ${row.host}  ${row.skipped}`);
  }
  rows.push(row);
}
await browser.close();

const ok = rows.filter(r => !r.skipped).sort((a, b) => b.score - a.score);
const countries = new Set(ok.slice(0, 10).map(r => r.country).filter(Boolean));
fs.writeFileSync(outFile, `# Candidate sites ranked (${ok.length} checked, ${rows.length - ok.length} skipped)

Pick the top 10, but keep at least 5 countries (top 10 now covers ${countries.size || "?"}: ${[...countries].join(", ") || "add '# Country' lines to the list"}).
A high score means the site works well; it does not mean it looks good. Look at each one before choosing.

| # | score | site | country | load | notes |
|---|---|---|---|---|---|
${ok.map((r, i) => `| ${i + 1} | ${r.score}/12 | [${r.host}](${r.url}) | ${r.country} | ${(r.desktop.ms / 1000).toFixed(1)}s | ${r.notes.join("; ") || "no problems found"} |`).join("\n")}

${rows.some(r => r.skipped) ? "## Skipped (not worked around)\n" + rows.filter(r => r.skipped).map(r => `- ${r.url}: ${r.skipped}`).join("\n") : ""}
`);
fs.writeFileSync(outFile.replace(/\.md$/, "") + ".json", JSON.stringify(rows.map(r => ({ url: r.url, host: r.host, country: r.country, score: r.skipped ? null : r.score, skipped: r.skipped || null, notes: r.notes })), null, 2));
console.log("\nRanked list: " + outFile);
