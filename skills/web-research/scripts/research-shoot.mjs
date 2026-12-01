#!/usr/bin/env node
/* web-research: screenshot real sites and measure their colours, contrast, fonts and layers.

   Usage (after running scripts/setup.sh once):
     node research-shoot.mjs <out-dir> <url> [more urls...]
     node research-shoot.mjs <out-dir> --list sites.txt      (one URL per line, # for comments)

   For each site, <out-dir>/<nn-host>/ gets:
     desktop-first.png, desktop-full.png, phone-first.png, phone-full.png
     report.md   opening, how it works (pages, main action, features), colours, contrast, fonts, layers
     data.json   the same, raw
   And in <out-dir>:
     sheet.html   every site side by side with its colour swatches
     overview.md  what the sites have in common: features, fonts, colours, photo use, contrast problems

   It only reads public pages like a normal visitor. Sites that block automated access are
   skipped and listed, never worked around. Cookie banners: it clicks a visible "accept"
   button in this throwaway browser so the screenshots show the page; nothing is kept. */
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

const args = process.argv.slice(2);
const out = args.shift();
let urls = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--list") urls.push(...fs.readFileSync(args[++i], "utf8").split("\n").map(s => s.trim()).filter(s => s && !s.startsWith("#")));
  else urls.push(args[i]);
}
if (!out || !urls.length) { console.error("Usage: node research-shoot.mjs <out-dir> <url> [more urls...]"); process.exit(2); }
fs.mkdirSync(out, { recursive: true });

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

const MAX_FULL = 9000; // px; very long pages are cut here
const ACCEPT = /^(accept( all)?( cookies)?|accept (&|and) (close|continue)|allow( all)?|agree|i agree|ok|got it|dismiss|continue|sutinku|priimti( visus)?|leisti( visus)?|akzeptieren|alle akzeptieren|zustimmen|accepter( tout)?|tout accepter|aceptar( todo)?|accetta( tutti)?|akkoord|alles accepteren|godkänn( alla)?|acceptera( alla)?|godta( alle)?|hyväksy( kaikki)?|akceptuj( wszystkie)?|zaakceptuj|piekrītu|nõustun)$/i;

/* Runs inside the page: measures what is visible. limitY = only look above this y (first screen) or Infinity. */
async function measure(limitY) {
  // the full-page screenshot can leave the page scrolled; start every measurement from the top
  scrollTo({ top: 0, behavior: "instant" });
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  const parse = c => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] === undefined ? 1 : p[3] }; };
  const hex = c => "#" + [c.r, c.g, c.b].map(v => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase();
  const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lum = c => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const blend = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  const visible = el => { const s = getComputedStyle(el); if (s.display === "none" || s.visibility === "hidden" || +s.opacity === 0) return false; const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2 && r.bottom + scrollY > 0 && r.top + scrollY < limitY; };
  const W = document.documentElement.clientWidth;

  // what is behind an element: walk up until something opaque; note photos and gradients on the way
  function behind(el) {
    let col = null, onImage = false;
    for (let p = el; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.backgroundImage && s.backgroundImage !== "none") onImage = true;
      const c = parse(s.backgroundColor);
      if (c && c.a > 0) { col = col ? blend(col, c) : c; if (col.a >= 0.99 || c.a >= 0.99) { col = col.a < 0.99 ? blend(col, { r: 255, g: 255, b: 255, a: 1 }) : col; return { col, onImage }; } }
    }
    // nothing opaque: check for a positioned image/video underneath (hero text over photo)
    return { col: col ? blend(col, { r: 255, g: 255, b: 255, a: 1 }) : { r: 255, g: 255, b: 255, a: 1 }, onImage };
  }
  function overMedia(el) {
    const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) return false;
    return document.elementsFromPoint(cx, cy).some(e => e !== el && !el.contains(e) && (e.tagName === "IMG" || e.tagName === "VIDEO" || e.tagName === "PICTURE" || e.tagName === "CANVAS"));
  }

  const all = [...document.body.querySelectorAll("*")].filter(visible);

  // 1. colours by area (backgrounds), clipped to the measured region
  const areas = new Map(); let total = 0;
  const bodyBg = behind(document.body).col;
  for (const el of [document.body, ...all]) {
    const s = getComputedStyle(el), c = parse(s.backgroundColor);
    if (!c || c.a < 0.5) continue;
    const r = el.getBoundingClientRect(), top = Math.max(0, r.top + scrollY), bottom = Math.min(limitY, r.bottom + scrollY);
    const w = Math.max(0, Math.min(W, r.right) - Math.max(0, r.left)), h = Math.max(0, bottom - top);
    const a = w * h; if (!a) continue;
    const k = hex(blend(c, bodyBg)); areas.set(k, (areas.get(k) || 0) + a); total += a;
  }
  // nested backgrounds overlap; approximate share by subtracting children is costly, so report relative share
  const colours = [...areas].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => ({ hex: k, share: Math.round(v / total * 1000) / 10 }));

  // 2. text colour pairs with contrast
  const pairs = new Map(); const low = []; const suspects = [];
  for (const el of all) {
    const own = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join(" ").trim();
    if (own.length < 2) continue;
    const s = getComputedStyle(el), fg = parse(s.color); if (!fg) continue;
    const { col, onImage } = behind(el);
    const photo = onImage || overMedia(el);
    const fgc = fg.a < 1 ? blend(fg, col) : fg;
    const cr = Math.round(ratio(fgc, col) * 100) / 100;
    const size = parseFloat(s.fontSize), bold = +s.fontWeight >= 700;
    const big = size >= 24 || (size >= 18.66 && bold);
    const key = hex(fgc) + " on " + hex(col) + (photo ? " (over photo)" : "");
    const p = pairs.get(key) || { fg: hex(fgc), bg: hex(col), photo, ratio: cr, chars: 0, sample: own.slice(0, 40) };
    p.chars += own.length; pairs.set(key, p);
    if (!photo && cr < (big ? 3 : 4.5)) suspects.push({ el, own, fg, big, size, key });
  }
  // A low ratio is often wrong: the text may sit on a photo, a drawing or a dark section through a
  // see-through header. Scroll to it and look at what is really underneath.
  const startY = scrollY;
  const pe0 = document.createElement("style"); pe0.textContent = "*,*::before,*::after{pointer-events:auto!important}"; document.head.appendChild(pe0);
  for (const sp of suspects.slice(0, 40)) {
    sp.el.scrollIntoView({ block: "center", behavior: "instant" });
    await new Promise(r => requestAnimationFrame(() => r()));
    const r = sp.el.getBoundingClientRect();
    const stack = document.elementsFromPoint(r.left + Math.min(r.width / 2, 8), r.top + r.height / 2).filter(e => e !== sp.el && !sp.el.contains(e));
    let real = null, media = false;
    for (const e of stack) {
      if (/^(IMG|VIDEO|PICTURE|CANVAS|svg|path|rect|circle|polygon|g)$/.test(e.tagName)) { media = true; break; }
      const st = getComputedStyle(e);
      if (st.backgroundImage !== "none") { media = true; break; }
      const c = parse(st.backgroundColor); if (c && c.a > 0.9) { real = c; break; }
    }
    const p = pairs.get(sp.key);
    if (media) { if (p) { p.photo = true; p.note = "over photo or drawing"; } continue; }
    if (real) {
      const fgc = sp.fg.a < 1 ? blend(sp.fg, real) : sp.fg, cr = Math.round(ratio(fgc, real) * 100) / 100;
      if (p && hex(real) !== p.bg) { p.bg = hex(real); p.ratio = cr; p.note = "layered: real background found under it"; }
      if (cr >= (sp.big ? 3 : 4.5)) continue;
      if (cr < 1.5) { if (p) { p.photo = true; p.note = "same colour as what is behind it: probably over a video or hidden, check by eye"; } continue; }
      if (low.length < 12) low.push({ text: sp.own.slice(0, 50), fg: hex(fgc), bg: hex(real), ratio: cr, size: Math.round(sp.size) });
    } else if (p && !p.photo && p.ratio < 1.5) {
      p.photo = true; p.note = "same colour as what is behind it: probably over a video or hidden, check by eye";
    } else if (p && !p.photo && p.ratio < (sp.big ? 3 : 4.5) && low.length < 12) {
      low.push({ text: sp.own.slice(0, 50), fg: p.fg, bg: p.bg, ratio: p.ratio, size: Math.round(sp.size) });
    }
  }
  scrollTo({ top: startY, behavior: "instant" });
  pe0.remove();
  const textPairs = [...pairs.values()].sort((a, b) => b.chars - a.chars).slice(0, 12);

  // 3. fonts
  const fontOf = el => { const s = getComputedStyle(el); return { family: s.fontFamily.split(",")[0].replace(/["']/g, "").trim(), serif: /(^|,)\s*serif\s*(,|$)/i.test(s.fontFamily) && !/sans-serif/i.test(s.fontFamily), size: Math.round(parseFloat(s.fontSize)), weight: s.fontWeight, lineHeight: s.lineHeight, letterSpacing: s.letterSpacing, caps: s.textTransform === "uppercase", style: s.fontStyle }; };
  const pick = sel => { const el = [...document.querySelectorAll(sel)].find(e => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(e).display !== "none" && r.top + scrollY < limitY; }); return el ? { text: el.textContent.trim().replace(/\s+/g, " ").slice(0, 80), ...fontOf(el) } : null; };
  const famCount = new Map();
  for (const el of all) { const own = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join("").length; if (!own) continue; const f = fontOf(el).family; famCount.set(f, (famCount.get(f) || 0) + own); }
  const fonts = { h1: pick("h1"), h2: pick("h2"), body: pick("main p, article p, p"), button: pick("a[class*=btn], a[class*=button], button, .button, .btn"), families: [...famCount].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([f, n]) => ({ family: f, chars: n })), capsElements: all.filter(el => getComputedStyle(el).textTransform === "uppercase").length };

  // 4. layers
  const layers = {
    stickyOrFixed: all.filter(el => /sticky|fixed/.test(getComputedStyle(el).position)).slice(0, 6).map(el => el.tagName.toLowerCase() + (typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\s+/)[0] : "") + " (" + getComputedStyle(el).position + ")"),
    textOverPhoto: textPairs.filter(p => p.photo).length,
    overlays: all.filter(el => { const s = getComputedStyle(el); const c = parse(s.backgroundColor); return (s.position === "absolute" || s.position === "fixed") && ((c && c.a > 0.15 && c.a < 0.95) || /gradient/.test(s.backgroundImage)); }).length,
    shadows: all.filter(el => getComputedStyle(el).boxShadow !== "none").length,
    rounded: (() => { const m = new Map(); all.forEach(el => { const r = getComputedStyle(el).borderTopLeftRadius; if (r !== "0px") m.set(r, (m.get(r) || 0) + 1); }); return [...m].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([r, n]) => r + " ×" + n); })(),
    backgroundChanges: colours.length,
    images: all.filter(el => el.tagName === "IMG" || el.tagName === "VIDEO").length,
  };

  // 5. opening (first screen only)
  const buttons = all.filter(el => (el.tagName === "A" || el.tagName === "BUTTON") && el.getBoundingClientRect().top + scrollY < innerHeight && el.textContent.trim().length > 1 && el.textContent.trim().length < 40)
    .filter(el => { const s = getComputedStyle(el); const c = parse(s.backgroundColor); return (c && c.a > 0.5) || parseFloat(s.borderTopWidth) > 0; })
    .slice(0, 6).map(el => {
      // the label's colour comes from the element that holds the text, which may be a span inside the button
      const holder = [el, ...el.querySelectorAll("*")].find(e => [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) || el;
      return { text: el.textContent.trim().replace(/\s+/g, " "), bg: (c => c && c.a > 0.5 ? hex(c) : "outline")(parse(getComputedStyle(el).backgroundColor)), color: hex(parse(getComputedStyle(holder).color)) };
    });
  // the biggest text in the first screen: the real headline when a site has no h1
  let biggest = null;
  for (const el of all) {
    const r = el.getBoundingClientRect(); if (r.top < 0 || r.top > innerHeight) continue;
    const own = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join(" ").trim();
    if (own.length < 3) continue;
    const f = fontOf(el); if (!biggest || f.size > biggest.size) biggest = { text: own.slice(0, 80), ...f };
  }
  // share of the first screen covered by photos/video: a grid of points, each counted if it falls inside a visible media box
  const media = [...document.querySelectorAll("img, video, canvas, picture, iframe, [style*='url('], div, section, header, figure")]
    .filter(e => /^(IMG|VIDEO|CANVAS|PICTURE|IFRAME)$/.test(e.tagName) || getComputedStyle(e).backgroundImage.includes("url("))
    .filter(e => { const st = getComputedStyle(e); return st.visibility !== "hidden" && st.display !== "none" && +st.opacity > 0.2; })
    .map(e => e.getBoundingClientRect()).filter(r => r.width > 80 && r.height > 80);
  let hit = 0, pts = 0;
  for (let gx = 0; gx < 24; gx++) for (let gy = 0; gy < 16; gy++) {
    const x = (gx + 0.5) * innerWidth / 24, y = (gy + 0.5) * innerHeight / 16; pts++;
    if (media.some(r => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)) hit++;
  }
  const heroMedia = Math.round(hit / pts * 100);

  return { title: document.title, lang: document.documentElement.lang, pageHeight: document.documentElement.scrollHeight, colours, textPairs, low, fonts, layers, opening: { buttons, biggestPhotoShare: heroMedia, h1: fonts.h1, biggestText: biggest } };
}

/* The colours a visitor actually sees, photos included: read the screenshot's pixels,
   group similar colours, and give each group's share of the picture. */
async function pixels(page, file) {
  const b64 = fs.readFileSync(file).toString("base64");
  return page.evaluate(async src => {
    const img = new Image(); img.src = src; await img.decode();
    const scale = Math.min(1, 400 / img.width), w = Math.round(img.width * scale), h = Math.round(img.height * scale);
    const c = new OffscreenCanvas(w, h), x = c.getContext("2d"); x.drawImage(img, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data, bins = new Map();
    for (let i = 0; i < d.length; i += 4) {
      const k = (d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | (d[i + 2] >> 4);
      const b = bins.get(k) || { n: 0, r: 0, g: 0, b: 0 }; b.n++; b.r += d[i]; b.g += d[i + 1]; b.b += d[i + 2]; bins.set(k, b);
    }
    const total = w * h, hex = v => Math.round(v).toString(16).padStart(2, "0");
    let list = [...bins.values()].map(b => ({ r: b.r / b.n, g: b.g / b.n, b: b.b / b.n, n: b.n }));
    // merge near colours (distance under 28) so one photo tone doesn't split into many
    list.sort((a, b) => b.n - a.n); const out = [];
    for (const c of list) {
      const m = out.find(o => Math.hypot(o.r - c.r, o.g - c.g, o.b - c.b) < 28);
      if (m) { const n = m.n + c.n; m.r = (m.r * m.n + c.r * c.n) / n; m.g = (m.g * m.n + c.g * c.n) / n; m.b = (m.b * m.n + c.b * c.n) / n; m.n = n; } else out.push({ ...c });
    }
    return out.sort((a, b) => b.n - a.n).filter(c => c.n / total >= 0.005).slice(0, 10)
      .map(c => ({ hex: ("#" + hex(c.r) + hex(c.g) + hex(c.b)).toUpperCase(), share: Math.round(c.n / total * 1000) / 10 }));
  }, "data:image/png;base64," + b64);
}

/* Runs inside the page: how the site works (structure, main action, features). */
function howItWorks() {
  const txt = (document.body.innerText || "").toLowerCase();
  const links = [...document.querySelectorAll("a[href]")];
  const hrefs = links.map(a => a.href.toLowerCase());
  const has = re => re.test(txt);
  const anyHref = re => hrefs.some(h => re.test(h));
  const vis = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const navEl = document.querySelector("header nav, nav[aria-label], nav, [role=navigation]");
  const nav = navEl ? [...navEl.querySelectorAll("a")].map(a => a.textContent.trim().replace(/\s+/g, " ")).filter(t => t && t.length < 30) : [];
  const iframes = [...document.querySelectorAll("iframe")].map(f => (f.src || "").toLowerCase());
  const BOOKING = /fresha|treatwell|booksy|zenoti|phorest|mindbody|shore\.com|salonized|planity|timify|bookings\.|setmore|calendly|simplybook|timely|opentable|thefork|resy|sevenrooms|quandoo|tablein|resdiary|bookatable|planyo|square\.site|vagaro|squareup/;
  const features = {
    booking: has(/\b(book( a table| now| online)?|reserve|reservation|registr|rezerv|termin|buchen|réserver|reservar|prenota|boek|varaa|zarezerwuj|rezervēt|broneeri)\b/) || anyHref(BOOKING) || iframes.some(f => BOOKING.test(f)),
    bookingTool: (hrefs.concat(iframes).find(h => BOOKING.test(h)) || "").replace(/^https?:\/\/(www\.)?/, "").split("/")[0],
    onlineShop: has(/\b(add to (cart|bag|basket)|į krepšelį|in den warenkorb|ajouter au panier|añadir al carrito|krepšel|warenkorb|basket|cart)\b/),
    giftCards: has(/gift ?card|gift voucher|dovanų kupon|gutschein|carte cadeau|tarjeta regalo|buono regalo|cadeaubon|presentkort|lahjakortti|bon podarunkowy/),
    menuOrPrices: (txt.match(/€|eur\b|£|kr\b|zł/g) || []).length,
    openingHours: /\b\d{1,2}[:.]\d{2}\s*[–\-—]\s*\d{1,2}[:.]\d{2}\b/.test(txt),
    phoneLink: anyHref(/^tel:/),
    emailLink: anyHref(/^mailto:/),
    map: iframes.some(f => /google\.[a-z.]+\/maps|maps\.google|mapbox|openstreetmap/.test(f)) || anyHref(/google\.[a-z.]+\/maps|maps\.app\.goo|goo\.gl\/maps/),
    contactForm: [...document.querySelectorAll("form")].some(f => f.querySelector("textarea")),
    newsletter: [...document.querySelectorAll("form")].some(f => f.querySelector("input[type=email]") && !f.querySelector("textarea")),
    reviews: has(/review|testimonial|atsiliep|bewertung|avis client|reseña|recensioni|★/),
    socials: ["instagram", "facebook", "tiktok", "youtube", "linkedin"].filter(n => anyHref(new RegExp(n + "\\."))),
    languages: [...new Set([...document.querySelectorAll("link[hreflang], a[hreflang]")].map(l => l.getAttribute("hreflang")))].filter(Boolean).slice(0, 8),
    events: has(/\b(events?|renginiai|veranstaltungen|événements|eventos|eventi|evenementen)\b/),
    delivery: has(/wolt|bolt food|uber ?eats|deliveroo|glovo|just ?eat|lieferando|foodora|pristatym|delivery/),
  };
  // the main action: the first strong-looking button in the first screen
  // the main action: buttons in the first screen, minus skip links, cookie buttons and the logo;
  // action words (book, order, call…) first, then filled buttons, then bigger ones
  const ACTION = /\bbook|reserv|registr|rezerv|termin|order|užsakyt|buy|shop|call|skambin|visit|find us|contact|appointment|buchen|réserv|prenot|boek|varaa|menu|meniu/i;
  const NOISE = /skip|dismiss|accept|cookie|close|reject|decline|settings|preferences|^×$|^x$/i;
  const btns = [...document.querySelectorAll("a, button")].filter(el => {
    if (!vis(el)) return false; const r = el.getBoundingClientRect();
    if (r.top < 0 || r.left < 0 || r.top > innerHeight || r.width < 40 || r.height < 20) return false;
    const t = el.textContent.trim().replace(/\s+/g, " ");
    if (t.length < 2 || t.length > 40 || NOISE.test(t)) return false;
    if (el.closest("[class*=cookie], [id*=cookie], [class*=consent], [id*=consent], [aria-label*=cookie i]")) return false;
    const h = el.getAttribute("href") || ""; if (h === "/" || h === "#" || h === "#top" || el.querySelector("img, svg") && t.length < 3) return false;
    const st = getComputedStyle(el);
    return (st.backgroundColor !== "rgba(0, 0, 0, 0)" && st.backgroundColor !== "transparent") || parseFloat(st.borderTopWidth) > 0 || ACTION.test(t);
  }).map(el => { const st = getComputedStyle(el), r = el.getBoundingClientRect(), t = el.textContent.trim().replace(/\s+/g, " ");
    const filled = st.backgroundColor !== "rgba(0, 0, 0, 0)" && st.backgroundColor !== "transparent";
    return { text: t, href: el.getAttribute("href") || "(button)", score: (ACTION.test(t) ? 4 : 0) + (filled ? 2 : 0) + Math.min(2, r.width * r.height / 8000) };
  }).sort((x, y) => y.score - x.score).map(({ text, href }) => ({ text, href }));
  const heroP = [...document.querySelectorAll("p")].find(p => { const r = p.getBoundingClientRect(); return vis(p) && r.top < innerHeight && p.textContent.trim().length > 40; });
  const sentences = (document.querySelector("main") || document.body).innerText.split(/[.!?]\s/).map(x => x.trim().split(/\s+/).length).filter(n => n > 2 && n < 80);
  const sections = (document.querySelector("main") || document.body).querySelectorAll(":scope > section, :scope > div > section, main > *").length;
  return {
    nav, navCount: nav.length,
    mainActions: btns.slice(0, 4),
    firstScreenHasAction: btns.length > 0,
    heroText: heroP ? heroP.textContent.trim().replace(/\s+/g, " ").slice(0, 220) : "",
    avgSentenceWords: sentences.length ? Math.round(sentences.reduce((a, b) => a + b, 0) / sentences.length) : 0,
    sections,
    screens: Math.round(document.documentElement.scrollHeight / innerHeight * 10) / 10,
    features,
  };
}

/* Runs inside the page on a phone: what changes on small screens. */
function phoneBits() {
  const fixedBottom = [...document.querySelectorAll("body *")].filter(el => { const s = getComputedStyle(el); if (!/fixed|sticky/.test(s.position)) return false; const r = el.getBoundingClientRect(); if (!(r.height > 30 && r.height < 140 && r.bottom >= innerHeight - 2 && r.width > innerWidth * 0.5)) return false;
    const id = (el.id + " " + el.className + " " + (el.getAttribute("aria-label") || "")).toLowerCase();
    return !/cookie|consent|gdpr|privacy|chat|intercom|tidio|zendesk/.test(id) && !/cookie|consent|privacy/i.test(el.innerText || ""); }).length > 0;
  const burger = !![...document.querySelectorAll("button, a, [role=button]")].find(b => /menu|meniu|menü|navigation|hamburger|burger/i.test((b.getAttribute("aria-label") || "") + b.className + b.textContent) && b.getBoundingClientRect().top < 120);
  return { bottomBar: fixedBottom, burgerMenu: burger, sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 };
}

/* Click a visible cookie "accept" button, if there is one (throwaway browser, nothing is kept). */
async function acceptCookies(page) {
  // match by visible text, whatever element the button is made of (button, a, div, span)
  const loc = page.getByText(ACCEPT);
  const n = Math.min(await loc.count().catch(() => 0), 10);
  for (let i = 0; i < n; i++) {
    const b = loc.nth(i);
    if (await b.isVisible().catch(() => false)) { await b.click({ timeout: 2000 }).catch(() => {}); await page.waitForTimeout(600); return; }
  }
}

/* Close sign-up and offer pop-ups that appear after a delay: click a visible close button
   inside a fixed or dialog layer. Only close buttons are clicked, nothing else. */
async function closePopups(page) {
  await acceptCookies(page); // some sites show the cookie window late or after another pop-up
  await page.keyboard.press("Escape").catch(() => {});
  const CLOSE = /\b(close|dismiss|uždaryti|schließen|fermer|cerrar|chiudi|sluiten|stäng|lukk|sulje|zamknij|aizvērt|sulge)\b/;
  const targets = await page.evaluate(src => {
    const re = new RegExp(src);
    let n = 0;
    for (const el of document.querySelectorAll("[aria-label], [title], button, [role=button], a, span, div")) {
      const label = ((el.getAttribute("aria-label") || "") + " " + (el.getAttribute("title") || "")).toLowerCase();
      const t = (el.textContent || "").trim();
      if (!re.test(label) && !/^(×|✕|✖|x)$/i.test(t)) continue;
      const r = el.getBoundingClientRect(); if (!r.width || !r.height || r.width > 80) continue;
      let layer = false;
      for (let p = el; p; p = p.parentElement) { if (getComputedStyle(p).position === "fixed" || p.getAttribute("role") === "dialog" || p.tagName === "DIALOG" || /modal|popup|klaviyo|newsletter/i.test(String(p.className) + " " + p.id)) { layer = true; break; } }
      if (layer) { el.setAttribute("data-wr-close", String(n++)); if (n > 2) break; }
    }
    return n;
  }, CLOSE.source).catch(() => 0);
  for (let i = 0; i < targets; i++) {
    await page.click(`[data-wr-close="${i}"]`, { timeout: 1500 }).catch(() => {});
    await page.waitForTimeout(400);
  }
  if (targets) await acceptCookies(page); // closing one pop-up can reveal the cookie window
}

const sites = [], skipped = [];
const browser = await chromium.launch();
for (let n = 0; n < urls.length; n++) {
  const url = urls[n];
  let host; try { host = new URL(url).host.replace(/^www\./, ""); } catch { skipped.push(url + " (bad URL)"); continue; }
  const dir = path.join(out, String(n + 1).padStart(2, "0") + "-" + host);
  fs.mkdirSync(dir, { recursive: true });
  const site = { n: n + 1, url, host, dir: path.basename(dir) };
  try {
    for (const [name, vp, mobile] of [["desktop", { width: 1440, height: 900 }, false], ["phone", { width: 390, height: 844 }, true]]) {
      const ctx = await browser.newContext({ viewport: vp, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1, locale: "en-GB" });
      const page = await ctx.newPage();
      const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
      const status = res ? res.status() : 0;
      if (await isBlocked(page, status)) {
        await ctx.close(); throw new Error("blocked (" + status + "), skipped as asked: do not work around it");
      }
      await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
      await acceptCookies(page);
      await page.keyboard.press("Escape").catch(() => {}); // close a sign-up pop-up if one opened
      await page.waitForTimeout(300);
      await page.addStyleTag({ content: "html,body{scroll-behavior:auto!important}" }).catch(() => {});
      await page.evaluate(async () => { for (let y = 0; y < Math.min(document.documentElement.scrollHeight, 9000); y += innerHeight * 0.7) { scrollTo({ top: y, behavior: "instant" }); await new Promise(r => setTimeout(r, 120)); } scrollTo({ top: 0, behavior: "instant" }); await new Promise(r => setTimeout(r, 900)); });
      await closePopups(page);
      await page.screenshot({ path: path.join(dir, name + "-first.png") });
      const h = await page.evaluate(() => document.documentElement.scrollHeight);
      await page.screenshot({ path: path.join(dir, name + "-full.png"), fullPage: h <= MAX_FULL, clip: h > MAX_FULL ? { x: 0, y: 0, width: vp.width, height: MAX_FULL } : undefined });
      site[name] = { first: await page.evaluate(measure, 900), page: await page.evaluate(measure, Infinity) };
      if (name === "desktop") { await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" })); site.how = await page.evaluate(howItWorks); }
      else site.phoneBits = await page.evaluate(phoneBits);
      site[name].pixelsFirst = await pixels(page, path.join(dir, name + "-first.png"));
      site[name].pixelsPage = await pixels(page, path.join(dir, name + "-full.png"));
      await ctx.close();
    }
    fs.writeFileSync(path.join(dir, "data.json"), JSON.stringify(site, null, 2));
    fs.writeFileSync(path.join(dir, "report.md"), report(site));
    sites.push(site);
    console.log("done   " + url);
  } catch (e) {
    skipped.push(url + " (" + (/Timeout/.test(String(e.message)) ? "not responding (too slow)" : String(e.message || e).split("\n")[0]) + ")");
    console.log("skip   " + url + "  " + (/Timeout/.test(String(e.message)) ? "not responding (too slow)" : String(e.message || e).split("\n")[0]));
  }
}
await browser.close();
fs.writeFileSync(path.join(out, "sheet.html"), sheet(sites, skipped));
fs.writeFileSync(path.join(out, "overview.md"), overview(sites, skipped));
console.log(`\n${sites.length} sites saved in ${out}, ${skipped.length} skipped. Open ${path.join(out, "sheet.html")}`);

function report(s) {
  const d = s.desktop.page, f = s.desktop.first, p = s.phone.first;
  const pc = x => x.map(c => `| ${c.hex} | ${c.share}% |`).join("\n");
  const font = x => x ? `${x.family} ${x.size}px / weight ${x.weight}${x.caps ? " / CAPS" : ""}${x.style === "italic" ? " / italic" : ""}${x.letterSpacing !== "normal" ? " / spacing " + x.letterSpacing : ""}` : "none";
  return `# ${s.n}. ${s.host}
${s.url}
Title: ${d.title}  ·  lang: ${d.lang || "?"}  ·  page height ${d.pageHeight}px

Screenshots: desktop-first.png, desktop-full.png, phone-first.png, phone-full.png

## Opening (first screen, 1440px)
- Headline: ${f.opening.h1 ? `"${f.opening.h1.text}" (${font(f.opening.h1)})` : "no h1 in the first screen"}
- Biggest text in the first screen: ${f.opening.biggestText ? `"${f.opening.biggestText.text}" (${font(f.opening.biggestText)})` : "none"}
- Photos/video cover about ${f.opening.biggestPhotoShare}% of the first screen (phone: ${p.opening.biggestPhotoShare}%)
- Buttons: ${f.opening.buttons.map(b => `"${b.text}" ${b.bg} / ${b.color}`).join(", ") || "none found"}

## How it works
- Menu (${s.how.navCount} links): ${s.how.nav.slice(0, 12).join(" / ") || "none found"}
- Main action in the first screen: ${s.how.firstScreenHasAction ? s.how.mainActions.map(b => `"${b.text}" → ${b.href}`).join(", ") : "none: visitors must scroll or use the menu"}
- Page length: ${s.how.screens} screens, about ${s.how.sections} sections
- Opening text: ${s.how.heroText ? `"${s.how.heroText}"` : "none"}
- Average sentence: ${s.how.avgSentenceWords} words
- Features: ${Object.entries(s.how.features).filter(([k, v]) => v && (!Array.isArray(v) || v.length) && k !== "bookingTool" && k !== "menuOrPrices").map(([k, v]) => Array.isArray(v) ? k + " (" + v.join(", ") + ")" : k).join(", ") || "none detected"}${s.how.features.bookingTool ? `\n- Booking runs on: ${s.how.features.bookingTool}` : ""}
- Prices shown: ${s.how.features.menuOrPrices} price marks on the home page
- On phones: ${[s.phoneBits.burgerMenu ? "menu button" : "no menu button found", s.phoneBits.bottomBar ? "action bar fixed at the bottom" : "no bottom bar", s.phoneBits.sideways ? "SIDEWAYS SCROLL (bug)" : "fits the screen"].join(", ")}

## Colours a visitor sees (from the screenshot pixels, photos included)
First screen, computer:
| colour | share |
|---|---|
${pc(s.desktop.pixelsFirst)}

First screen, phone:
| colour | share |
|---|---|
${pc(s.phone.pixelsFirst)}

Whole page, computer:
| colour | share |
|---|---|
${pc(s.desktop.pixelsPage)}

## Colours the design uses (CSS backgrounds; layers overlap, so shares are rough)
| colour | share |
|---|---|
${pc(d.colours)}

## Text on background (most text first)
| text | background | contrast | layering | sample |
|---|---|---|---|---|
${d.textPairs.map(t => `| ${t.fg} | ${t.bg} | ${t.photo ? "?" : t.ratio + (t.ratio < 4.5 ? " ⚠" : "")} | ${t.photo ? "over photo or drawing: check by eye" : t.note || ""} | ${t.sample.replace(/\|/g, "/")} |`).join("\n")}

Low contrast found: ${d.low.length ? "\n" + d.low.map(l => `- "${l.text}" ${l.fg} on ${l.bg} = ${l.ratio} (${l.size}px)`).join("\n") : "none"}

## Fonts
- Families by amount of text: ${d.fonts.families.map(x => x.family).join(", ")}
- h1: ${font(d.fonts.h1)}
- h2: ${font(d.fonts.h2)}
- body: ${font(d.fonts.body)}${d.fonts.body ? ", line-height " + d.fonts.body.lineHeight : ""}
- button: ${font(d.fonts.button)}
- Elements in CAPS: ${d.fonts.capsElements}

## Layers
- Sticky/fixed: ${d.layers.stickyOrFixed.join(", ") || "none"}
- Text over photos: ${d.layers.textOverPhoto} colour pairs; overlays (see-through or gradient): ${d.layers.overlays}
- Shadows on ${d.layers.shadows} elements; corner radii: ${d.layers.rounded.join(", ") || "all square"}
- Images/videos: ${d.layers.images}

## My notes (fill in after looking at the screenshots)
- How it works (visitor's path to the main action):
- Opening:
- Colours and combination:
- Layering:
- Contrast:
- Font style:
- Worth borrowing / avoid:
`;
}

/* What the sites have in common, so the summary starts from counts instead of impressions. */
function overview(list, skip) {
  const n = list.length || 1, pct = k => Math.round(k / n * 100) + "%";
  const count = f => list.filter(f).length;
  const feat = Object.keys(list[0]?.how.features || {}).filter(k => k !== "bookingTool" && k !== "menuOrPrices");
  const featRows = feat.map(k => [k, count(s => { const v = s.how.features[k]; return Array.isArray(v) ? v.length : v; })]).sort((a, b) => b[1] - a[1]);
  const fam = new Map(); list.forEach(s => s.desktop.page.fonts.families.slice(0, 2).forEach(f => fam.set(f.family, (fam.get(f.family) || 0) + 1)));
  const serif = count(s => { const h = s.desktop.first.opening.h1 || s.desktop.page.fonts.h2; if (!h) return false; return h.serif || (/serif|garamond|caslon|baskerville|bodoni|didot|times|georgia|playfair|lora|merriweather|cheltenham|gloock|recoleta|canela|tiempos|goudy|cinzel|trajan|cormorant|fraunces|dm serif|libre caslon|freight|domaine/i.test(h.family) && !/sans/i.test(h.family)); });
  const avg = a => a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0;
  const dark = count(s => { const c = s.desktop.pixelsFirst[0]?.hex; if (!c) return false; const v = parseInt(c.slice(1), 16); return ((v >> 16) + ((v >> 8) & 255) + (v & 255)) / 3 < 90; });
  const tools = list.map(s => s.how.features.bookingTool).filter(Boolean);
  return `# Overview of ${list.length} sites
${skip.length ? "Skipped: " + skip.join("; ") + "\n" : ""}
Sites: ${list.map(s => `${s.n}. ${s.host}`).join(", ")}

## How they work
| feature | sites | share |
|---|---|---|
${featRows.map(([k, v]) => `| ${k} | ${v} | ${pct(v)} |`).join("\n")}

- Main action visible in the first screen: ${count(s => s.how.firstScreenHasAction)} of ${list.length}
- Main action words: ${list.map(s => s.how.mainActions[0]?.text).filter(Boolean).map(t => `"${t}"`).join(", ")}
- Menu links: average ${avg(list.map(s => s.how.navCount))}
- Page length: average ${avg(list.map(s => s.how.screens))} screens
- Average sentence: ${avg(list.map(s => s.how.avgSentenceWords).filter(Boolean))} words
- Booking tools used: ${tools.join(", ") || "none detected (own forms or phone)"}
- Phones: bottom action bar on ${count(s => s.phoneBits.bottomBar)}, sideways-scroll bugs on ${count(s => s.phoneBits.sideways)}

## Look
- Dark first screen: ${dark} of ${list.length}; light: ${list.length - dark}
- Photos/video cover the first screen: average ${avg(list.map(s => s.desktop.first.opening.biggestPhotoShare))}% on computers, ${avg(list.map(s => s.phone.first.opening.biggestPhotoShare))}% on phones
- Serif headlines: ${serif} of ${list.length}
- Fonts used (top 2 per site): ${[...fam].sort((a, b) => b[1] - a[1]).map(([f, k]) => `${f} ×${k}`).join(", ")}
- Sites with text below the contrast minimum: ${count(s => s.desktop.page.low.length)} of ${list.length}

## Main colours per site (first screen, as seen)
| site | colours |
|---|---|
${list.map(s => `| ${s.n}. ${s.host} | ${s.desktop.pixelsFirst.slice(0, 5).map(c => `${c.hex} ${c.share}%`).join(", ")} |`).join("\n")}

## Design colours per site (CSS: buttons, text, backgrounds)
| site | backgrounds | main action button |
|---|---|---|
${list.map(s => `| ${s.n}. ${s.host} | ${s.desktop.page.colours.slice(0, 4).map(c => c.hex).join(" ")} | ${s.desktop.first.opening.buttons[0] ? s.desktop.first.opening.buttons[0].bg + " / " + s.desktop.first.opening.buttons[0].color : "-"} |`).join("\n")}
`;
}

function sheet(list, skip) {
  const sw = cs => cs.slice(0, 6).map(c => `<span class="sw" style="background:${c.hex}" title="${c.hex} ${c.share}%"><i>${c.hex}<br>${c.share}%</i></span>`).join("");
  return `<!doctype html><meta charset="utf-8"><title>Research sheet</title>
<style>body{font:14px/1.4 system-ui;margin:24px;background:#eee;color:#111}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(520px,1fr));gap:20px}
.s{background:#fff;padding:14px}.shots{display:grid;grid-template-columns:3fr 1fr;gap:8px;align-items:start}img{width:100%;border:1px solid #ccc}
.sw{display:inline-block;width:70px;height:54px;margin:6px 4px 0 0;position:relative;border:1px solid #0002}.sw i{position:absolute;bottom:-30px;left:0;font:11px/1.2 system-ui;font-style:normal}
.row{margin:6px 0 34px}h2{font-size:16px;margin:0 0 6px}small{color:#555}</style>
<h1>Research sheet: ${list.length} sites</h1>${skip.length ? `<p><small>Skipped: ${skip.join("; ")}</small></p>` : ""}
<div class="grid">${list.map(s => `<div class="s"><h2>${s.n}. ${s.host}</h2><small>${s.desktop.page.fonts.families.slice(0, 2).map(f => f.family).join(" + ")} · h1 ${s.desktop.first.opening.h1 ? s.desktop.first.opening.h1.size + "px" : "–"} · lowest text contrast ${Math.min(...s.desktop.page.textPairs.filter(t => !t.photo).map(t => t.ratio), 21)}</small>
<div class="row">${sw(s.desktop.pixelsFirst)}</div><small>Design colours: ${s.desktop.page.colours.slice(0, 5).map(c => c.hex).join(" ")}</small>
<div class="shots"><a href="${s.dir}/desktop-full.png"><img src="${s.dir}/desktop-first.png" alt="${s.host} desktop"></a><a href="${s.dir}/phone-full.png"><img src="${s.dir}/phone-first.png" alt="${s.host} phone"></a></div>
<p><a href="${s.dir}/report.md">report.md</a></p></div>`).join("")}</div>`;
}
