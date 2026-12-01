---
name: web-research
description: Study about 10 of the best real websites of one business type from around Europe (cafés, barbers, bakeries, dentists, gyms, shops…) before making a similar site. One command ranks the candidates, picks the best 10 across countries, takes screenshots on computer and phone, measures colours, colour combinations, contrast, fonts and layering, works out how each site works (menu, main action, booking tool, features), and drafts a summary with a build brief and 3 design directions. Use when asked to research, analyse, compare or get inspiration from real websites, or before designing a website for a business type you haven't studied yet.
---

# web-research: learn from 10 real European sites, then build something similar

The scripts do the measuring; you do the searching and the looking. Work in a scratch folder, never inside the person's project.

## Before the first run
```bash
bash ~/.claude/skills/web-research/scripts/setup.sh   # installs Playwright + Chromium once (~/.cache/web-research)
```
If the skill lives somewhere else, use that folder's `scripts/setup.sh`.

## Steps

### 1. Pin down the business type
One line: the trade, the city or country of the new site, and its main action (book, order, call, visit). If the request is vague, ask what the business is.

### 2. Find 20 to 30 candidates (you, with web search)
Search in English and the local languages, across at least 5 countries, including 2 or 3 from the new site's own country. Write `candidates.txt`:
```
# Lithuania
https://example.lt/
# Germany
https://example.de/
```
Where to look and what makes a good candidate: `references/finding-sites.md`. Only the business's own site: no booking-platform pages, directories or social pages.

### 3. Run the study (one command)
```bash
node ~/.claude/skills/web-research/scripts/research.mjs --list candidates.txt --trade "barber shop" --out study
```
It runs everything and prints where the results are:
- `study/candidates.md`: every candidate scored out of 12 (works on phones, speed, contrast, clear main action, real photos, not abandoned). Blocked or dead sites are listed as skipped.
- `study/chosen.txt`: the best 10, with the best site of each country first so at least 5 countries are covered, and no more than 3 per country. Options: `--pick 10 --min-countries 5 --max-per-country 3`. To study your own final list instead, add `--chosen`.
- `study/sites/NN-host/`: screenshots (`desktop-first.png`, `desktop-full.png`, `phone-first.png`, `phone-full.png`) and `report.md` (how it works, colours as seen, design colours, every text/background pair with contrast, fonts, layers).
- `study/sites/overview.md` and `study/sites/sheet.html`: counts across all sites, and all sites side by side with colour swatches.
- `study/summary-draft.md`: the summary with every number filled in, plus 3 design directions grouped from the sites (light/dark × serif/sans), each with merged colours, button colours and contrast, and fonts.

If fewer than 5 countries got in, it says so: find more candidates in other countries and run again.

### 4. Look, then finish the draft
Open the screenshots yourself (Read the PNG files: first screens of all 10, then full pages). Then complete every `LOOK:` line in `summary-draft.md`:
- the visitor's path to the main action and the number of clicks;
- which colour combinations look best and why;
- what the type says about each place;
- how sections are separated and how depth is made;
- the section order for the new site;
- for each design direction, a two-word mood, 4 new colours in that mood (not copied values) and a free font pair.

How to judge each site: `references/analysis.md`. Where the numbers and a screenshot disagree, trust the screenshot and say so.

### 5. Show and build
Give the person the finished summary and `sheet.html`, let them pick a direction, then build (with the `web-inst` skill if it is installed).

## Rules
- **Similar, never a copy.** Use patterns shared by several sites. Never copy a site's text, photos, logo, illustrations, exact layout or exact colour set.
- **Never get around bot protection.** Blocked sites are skipped by the scripts; skip them too. Don't retry with tricks.
- **Only public pages.** No logins, no forms sent, no bookings. The scripts only click cookie "accept" and pop-up "close" buttons in a throwaway browser so the screenshots show the page.
- **Screenshots stay in the scratch folder.** They are for study, not for publishing.
- **Be honest about numbers.** Text over photos and video can't be measured; the reports say "check by eye" there.

## Files
- `scripts/research.mjs`: the one command (runs the other two, then writes the draft)
- `scripts/rank-candidates.mjs`: scores candidates; can run alone
- `scripts/research-shoot.mjs`: screenshots and measures; can run alone
- `scripts/setup.sh`: one-time install
- `references/finding-sites.md`, `references/analysis.md`, `references/summary-template.md`
