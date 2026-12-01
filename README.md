# web-research

An agent skill that studies about 10 of the best real websites of one business type across Europe (cafés, barbers, bakeries, dentists, gyms, shops…) before you build a similar site.

One command ranks the candidate sites, picks the best 10 spread over at least 5 countries, takes screenshots on a computer and a phone, and measures:

- **how each site works:** the menu, the main button and where it leads, the booking tool, and features (hours, map, gift cards, shop, reviews, languages…);
- **colours:** the colours a visitor actually sees (read from screenshot pixels, photos included) and the colours the design uses, with how much space each takes;
- **contrast:** every text colour on its real background, with the ratio, and the text below the 4.5:1 minimum;
- **fonts:** headline and text fonts, sizes, weights, and use of CAPS;
- **layering:** sticky headers, text over photos, overlays, shadows, corners.

Then it writes a **summary draft**:

- what most sites do;
- what only some do;
- the colour combinations;
- what to avoid;
- a build brief;
- **3 design directions**, each grounded in named sites.

The agent finishes the draft after looking at the screenshots.

It learns patterns and never copies a site. Sites that block automated visits are skipped, never worked around.

## Install

**With the skills CLI (Claude Code, Codex, Cursor and other agents):**
```bash
npx skills add BitBitTooMuch/web-research-skill
```

**By hand (Claude Code):** copy `skills/web-research` to `~/.claude/skills/web-research`.

**Claude app / claude.ai:**
1. Download `web-research.zip` from the Releases page.
2. Go to Customize → Skills → "+" → Upload a skill.
3. Code execution must be on.

**ChatGPT:** upload the same zip under Skills. ChatGPT uses the same SKILL.md format.

Then install the browser the scripts use (once):
```bash
bash ~/.claude/skills/web-research/scripts/setup.sh
```
Requires Node.js 18 or newer. Playwright and Chromium go to `~/.cache/web-research`.

The screenshot scripts need a computer that can run Node, which Claude Code and Codex can. In chat apps without that, the skill still guides the research, but the automatic screenshots may not run.

## Use

Ask your agent, for example:

> Research 10 of the best bakery websites in Europe, then suggest 3 directions for a bakery site in Vilnius.

Or run the study yourself with a list of 20–30 candidates grouped by country:

```
# Lithuania
https://example.lt/
# Germany
https://example.de/
```

```bash
node ~/.claude/skills/web-research/scripts/research.mjs --list candidates.txt --trade "bakery" --out study
```

### Output

| Path | What it is |
|---|---|
| `study/candidates.md` | Every candidate scored out of 12, with problems found |
| `study/chosen.txt` | The 10 picked: best per country first, max 3 per country |
| `study/sites/NN-host/*.png` | First screen and full page, computer and phone |
| `study/sites/NN-host/report.md` | How it works, colours, contrast, fonts, layers |
| `study/sites/overview.md` | Counts across all sites |
| `study/sites/sheet.html` | All sites side by side with colour swatches |
| `study/summary-draft.md` | Summary, build brief, 3 design directions |

### Options
- `--pick 10`: how many sites to study.
- `--min-countries 5`: how many countries must be covered.
- `--max-per-country 3`: the most sites taken from one country.
- `--chosen`: skip ranking and study every URL in the list.

## Rules built in
- **Patterns, never copies.** No copied text, photos, logos, layouts or exact colour sets.
- **Never gets around bot protection.** Blocked sites are skipped.
- **Public pages only.** The only clicks are cookie "accept" and pop-up "close" buttons, in a throwaway browser.
- **Screenshots are for study,** not for publishing.

## Known limits
- **Text on photos and video isn't measured.** The report says "check by eye" for it.
- **Unusual video heroes can read as 0% photo.** The screenshot is the truth.
- **The ranking checks quality, not taste.** Look at the top sites before trusting the pick.

## License
MIT
