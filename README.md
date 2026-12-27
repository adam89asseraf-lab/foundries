# Foundries

A public index of type foundries and their typefaces, with screenshots kept up to date by a crawler that runs in GitHub Actions. There's no AI per screenshot, and it doesn't need anyone's laptop to be awake.

- **Site:** `site/index.html`, one static page that reads `data/data.json` and `shots/…`. No framework, no build step.
- **Source list:** `foundries.yaml`, which you edit.
- **Crawler:** `crawler/` (Node + Playwright). It writes `data/data.json` and `public/shots/`.
- **Automation:** `.github/workflows/crawl.yml` (nightly + weekly), which deploys with `pages.yml`.

## Add a foundry

Edit [`foundries.yaml`](foundries.yaml) on GitHub and add an entry:

```yaml
  - id: grilli            # stable slug; screenshot files are named after it
    name: Grilli Type
    url: https://www.grillitype.com/
    kind: Foundry         # Foundry | Typeface | Library
    tags: [ Swiss ]
    note: optional
    order: 89
```

- **Foundry:** the crawler screenshots the homepage, finds the catalogue and screenshots every font.
- **Typeface:** the page itself is the one font. It appears only in the Fonts list (labelled with its maker from `by`), not as a card in the Foundries list.
- **Library:** a link only, with no fonts of its own. Not shown on the site since Dec 2026, when the Explore tab took the place of the Libraries tab.

Name, tag and note edits show up on the site within a minute or two, because the Pages deploy merges the YAML. New entries are crawled on the next nightly run. Removing an entry removes it and its screenshots.

## Force a rescan

Add `rescan: true` to the entry. The next run re-shoots the homepage, rediscovers the catalogue and re-captures every font of that foundry, then deletes the flag from the YAML itself. Changing an entry's `url` triggers the same rescan.

## Overrides

All overrides are optional and go on the foundry entry:

| Field | What it does |
|---|---|
| `skip: true` | Never crawl this entry. It still shows on the page. |
| `catalogUrl` | The page that lists all fonts, when it isn't the homepage or a nav link called Fonts/Typefaces/Shop/… |
| `fontLinkPattern` | A regex every font link must match, e.g. `"/typefaces/[^/]+$"`. Use it when auto-discovery picks the wrong group of links. |
| `fontUrls` | A hand-written list of font pages, for catalogues the crawler can't read (cards that aren't links, one-page sites). Each item is a URL or `{ url, name }`. A URL with `#anchor` is shot at that section of the page. |
| `exclude` | A list of regexes. Matching links (URL or link text) are ignored. Trials, licences, EULAs, blog posts, gift cards, merch and bundles are already left out. |
| `fonts` | Per-font overrides, keyed by the font's slug (the part after `<id>--` in its id). |

```yaml
    fonts:
      areal: { category: Sans }
      diatype: { category: Sans, styles: 46 }
      some-bundle: { skip: true }
      odd-slug: { name: "Proper Name", variable: true, free: false }
      zipline: { testerName: BN Zipline Bold }
      grano: { testerUrl: false }
    testerUrl: https://www.bnicks.com/type-tester?font={name}
```

`testerUrl` points at a type tester that loads the real webfont, for foundries whose font pages show their fonts only in pictures. The uniform specimen is drawn from it. On the foundry it is a template where `{name}` is the font's name; `testerName` on a font gives its name in the tester when ours differs; `testerUrl: false` on a font leaves it out, and a full URL on a font replaces the template. On a tester page only a face named like the font is accepted. `uniform: false` keeps the page screenshot instead.

`weightNames` names styles that a font's files number as weights but that aren't, e.g. `sequoia: { weightNames: { 700: Italic } }`. The weight slider shows that name instead of "Bold 700".

A manual `category` always wins over the crawler's guess. Categories are Sans, Serif, Slab, Mono, Display and Script.

## How capture works

- **Browser:** headless Chromium at 1440×900 with `deviceScaleFactor: 2`. Each shot is saved as `<name>.webp` (1600×1000, q82) plus `<name>.thumb.webp` (800×500) for the grid.
- **Before every shot:** cookie and consent banners are hidden with CSS (never accepted), animations are finished, muted videos are started, the script waits for `document.fonts.ready`, then waits a further 1.5 s.
- **Font pages:** the type snippet scrolls to the largest visible text made of real words. Then a quality check looks for:
  - text of 48px or larger in view;
  - no image, video or canvas covering the centre of the screen;
  - a non-generic `font-family`.
- **If the check fails:** the crawler scrolls 650px and retries, up to 3 times, then tries a type-tester field. It keeps the best attempt and marks it `quality: "low"`.
- **Discovery:** same-site links are grouped by parent path, and the crawler picks the group whose path looks like `font|type|famil|product|collection|catalog|retail` with the most links.
- **Politeness:** 4 foundries in parallel, at most one page load every ~2 s per domain, a real user agent and 2 retries. Sites that block bots are marked `scan: "failed"` with the reason and shown as a name tile. They're retried after 7 days.
- **Categorising:**
  - Rules read the font's name, the catalogue card, the page headings and, only if those say nothing, the body text.
  - A Claude Haiku fallback exists but is off. To turn it on, add the `ANTHROPIC_API_KEY` secret and set the repository variable `FOUNDRIES_HAIKU=1`.

## Run locally

```bash
npm install
npx playwright install chromium
node crawler/crawl.mjs --only klim --limit 5     # test on one foundry
npm run serve                                    # preview at http://localhost:4173
```

Crawler flags:

| Flag | |
|---|---|
| *(none)* | The nightly run: homepages + discovery + capture of whatever is pending |
| `--homepages` / `--discover` / `--capture` | Run only those phases |
| `--release-check` | Re-run discovery on every catalogue. New links get `newSince` and the foundry gets `newReleases`, and `release-report.md` is written |
| `--limit N` | Cap each phase at N items |
| `--only a,b` | Only these foundry ids (a prefix works too: `--only klim`) |
| `--max-minutes M` | Stop starting new work after M minutes |

The crawler saves `data/data.json` every 25 items, so an interrupted run keeps its progress. Each run only does pending work:
- new foundries;
- queued fonts;
- failed items last tried more than 7 days ago.

## Schedule

GitHub cron runs in UTC with no daylight saving, so the Israel times drift by an hour in summer.

| Run | Cron (UTC) | Israel time |
|---|---|---|
| Nightly, 150 fonts | `17 0 * * *` | 02:17 winter / 03:17 summer |
| Weekly release check + capture | `13 19 * * 0` | Sunday 21:13 winter / 22:13 summer |

Each run commits `data/` and `public/shots/` only when something changed, then redeploys Pages. The release check opens a GitHub issue listing new releases. Run either one by hand from **Actions → Crawl → Run workflow**.

## One-time setup

1. Create a public repo and push this folder to it.
2. Go to **Settings → Pages → Source** and pick **GitHub Actions**.
3. Go to **Settings → Actions → General → Workflow permissions** and pick **Read and write**.
4. Run **Actions → Crawl** once by hand.

### Shops (Gumroad and similar)

On Gumroad the font only exists as artwork in the product's cover image (the page's live text is Gumroad's own UI font), so Gumroad fonts are captured from the cover image itself, downloaded at full size and fitted to 16:10. Products whose page never mentions fonts (templates, icon sets, mockups) are marked `scan: "excluded"` and hidden. For another shop that works the same way, add `capture: image` to its entry; `capture: page` forces a normal page screenshot.

### Google Fonts

The `google-fonts` entry has `source: google-fonts` and `limit: 50`: instead of crawling a website, the crawler reads Google's public font metadata, takes the 50 most popular families, and renders each one as its own specimen page via the Google Fonts CSS API (family name large, then a sample line in its lightest, regular and heaviest weights; fonts for Japanese, Korean, Chinese, Arabic, Hebrew, Thai and so on use their own script). Category, number of styles and variable come straight from Google's metadata, and every Google font is free. Change `limit` in `foundries.yaml` to include more or fewer: families that drop out of the list are removed with their screenshots on the next run. Add `includeNew: true` to also include every family Google added in the last 30 days (marked New).

To add specific Google families regardless of popularity, list them under `include:` on the same entry (exact Google Fonts names, e.g. `- Instrument Serif`); they're added on the next run and stay even when they're not in the top 50. Unknown names are reported in the crawl log.

### Fontshare

The `fontshare` entry has `source: fontshare`: the crawler reads Fontshare's public API (`api.fontshare.com/v2/fonts`) and lists its **whole catalogue** (100 families), rendered as specimens through Fontshare's CSS API, the same way as Google Fonts. All Fontshare fonts are free (`price: free`). New Fontshare families are added by the weekly check.

## Prices

Each font can show a **basic price per weight**: the price of one style with the smallest desktop licence. Foundries publish prices in too many different ways to scrape reliably, so prices are set by hand in `foundries.yaml`:

```yaml
  - id: grilli
    price: 80 USD          # applies to every font from this foundry
    fonts:
      gt-maru: { price: 60 USD }   # per-font override
  - id: google-fonts
    price: free
```

Formats: `60 USD`, `€45`, `75 NZD`, `free`. The card shows the foundry's own currency ("€45 / weight"); a rough USD conversion is only used for the "Price, low to high" sort. Fonts without a price just don't show one. `node scripts/price-evidence.mjs` scans foundry pages for clear "per style / styles from" statements to help fill this in.

## Personality

The Fonts view has four **personality** sliders: Calm ↔ Loud, Serious ↔ Playful, Classic ↔ Futuristic, Clean ↔ Rough. Each font gets a 0–100 score on each, from Claude Haiku looking at the font's screenshot once (`crawler/personality.mjs`); fonts are re-rated only when their screenshot changes. This runs in the nightly workflow when the repository has an `ANTHROPIC_API_KEY` secret (Settings → Secrets and variables → Actions); without it the step skips itself and the sliders stay hidden. Rating the whole index costs roughly a dollar; after that only new fonts are rated. Locally: `ANTHROPIC_API_KEY=… node crawler/crawl.mjs --personality`.

## Votes

Each font card has an upvote button (one vote per browser per font, click again to undo) and the Fonts view gets a **Most voted** sort. Votes are stored in a free [Supabase](https://supabase.com) project, because GitHub Pages can't store anything:

1. Create a free Supabase project.
2. In **SQL Editor**, paste [`supabase/votes.sql`](supabase/votes.sql) and run it. This creates the `votes` table, the public `vote_counts` totals, and `vote()`/`unvote()` functions. Visitors can only call those and read totals.
3. In **Project Settings → API**, copy the **Project URL** and the **anon public** key, and paste them into `const VOTES = { url: "", key: "" }` near the top of the script in `site/index.html`. The anon key is designed to be public.

While `VOTES` is empty, the vote buttons and the sort stay hidden.

The games on the Play page (`site/play.html`) use the same project. Run these once in the SQL Editor:
- [`supabase/tiers.sql`](supabase/tiers.sql) for Tier List.
- [`supabase/casting.sql`](supabase/casting.sql) for Casting Call.

Both store answers anonymously, keyed by the browser's random ID. Visitors can only call the `rate_tiers()` and `cast_vote()` functions and read the totals.

**Casting Call scores on the Fonts tab.** Each night, after the crawl, `crawler/cast-scores.mjs` reads the public `cast_scores` view and writes a `cast` field on every font that has been cast: `n` (times shown), `s` (crowd score = (star − flop) / (shown + 1)) and `roles`, the roles where the font was shown at least 3 times and the crowd liked it, best first. On the Fonts tab:
- a card shows **Best for** and its top role;
- the **Best for…** dropdown keeps only the fonts the crowd liked for one role, ranked by that role's score when the sort is "Most popular";
- "Most popular" adds half the crowd score to the Tier List average.

Until `casting.sql` has been run the script skips itself, and the dropdown stays hidden while no font has a role. Run it locally with `node crawler/cast-scores.mjs`.

**Clicks count towards popularity.** Run [`supabase/clicks.sql`](supabase/clicks.sql) once in the SQL Editor. The Fonts and Foundries tabs then count three kinds of click: a *look* (a font opened full screen), a *visit* (a click out to a font's or foundry's site: the card, "Open site ↗", "On Adobe Fonts ↗") and a *compare* (a font added to the compare list). Only a counter per item, kind and day is stored, nothing about the visitor; a browser counts each item at most once a day, and not at all when it sends Do Not Track or Global Privacy Control. Each night `crawler/pop-scores.mjs` reads the last 90 days from the `click_counts` view (at most 25 of a kind per item per day count) into a `clk` field (`l` looks, `v` visits, `c` compares) on fonts and foundries. Then:
- a font's "Most popular" score gains `0.05 × log2(1 + looks/4 + visits + compares)`, capped at 0.4, so clicks nudge the order but can't outweigh the votes and games;
- a foundry's popularity is its hearts plus `0.5 × log2(1 + its own clicks + the average of its three most-clicked fonts)`. It orders the Foundries tab's "Most popular" sort and breaks ties between fonts.

Until `clicks.sql` has been run, the page stops sending clicks after the first 404 and the nightly script skips the clicks.

### Last Font Standing, Blind Taste Test and Pair or Dare

[`supabase/elo.sql`](supabase/elo.sql) powers the head-to-head games (`site/games.js`, with shared code in `site/rating.js`). Run it once in the SQL Editor; running it again is safe.

- **Elo:** every font has `elo_rating` (starts at 1500) and `matches_played`. K is 32 for a font's first 30 matches, then 16. Every result is logged in `font_votes` (game, winner, loser, session, time).
- **Last Font Standing** (the Play tab opens on it): a run is 11 unnamed fonts of one kind and 10 picks. The font you pick stays, the other is knocked out and named, and a challenger takes its place straight away, so every tap is one vote. Every run has a brief as its title ("Pick one for a craft beer brewed by rebellious accountants"; each has a twist, like a real client brief; the list per kind of font is `LFS_BRIEFS` in `site/games.js`), so players judge the fonts for a job; a player gets each brief once before any comes back. Challengers look like the font that's standing and come from other foundries; picks 1–5 go to the fonts with the fewest votes, picks 6–10 climb to the best-rated look-alikes. The last one standing is named at the end and joins the player's champions (kept in the browser); every 4 champions can meet in a 3-pick champions' final. The end screen also shows "Your choice in numbers": when the winner took the lead, its wins in a row, and where its weight, width and x-height sit among its kind (from `data/looks.json`), with the fonts it outlasted as grey marks. Rounds are sent as `[standing font, challenger]` with game type `stand`. A database where `elo.sql` hasn't been run again since this game was added doesn't know that type; the game then files its votes as `blind`, so nothing is lost.
- **Blind Taste Test:** two uniform specimens with a lot in common, no names: same category, other foundries, a similar look (weight, width and x-height, measured from the specimen pictures by `scripts/specimen-looks.mjs` into `data/looks.json` at build time), then similar Elo. The reveal shows "% of earlier voters agreed" once a pair has 5 votes. A third of rounds come from a weekly deck of fixed pairs so that happens.
- **Pair or Dare:** a premium headline font over three free body fonts. The headline is the "Quirky swamp tigers" line cut out of the font's own specimen picture (its position is in `data/looks.json`), so no new images are needed; body text has to be live, so body fonts are free ones. It only fills `font_pairings`, which drives "Best paired with" in the font viewer; it doesn't move Elo. The headline and body line-up is curated per month (20 × 40).
- **Anti-gaming (server side):** answers under 600 ms are ignored, a round is answered once with its own fonts, 40 rounds a minute per browser and 120 per network address, the same pair from the same browser within 24 hours counts a quarter, and after 10 wins for one font from one browser in 24 hours that browser's further wins for it count a quarter.

**Head-to-head votes on the Fonts tab.** Each night, after the crawl, `crawler/elo-scores.mjs` reads the public `font_elo` view and writes `elo: { r, n }` (rating, matches) on every font with at least 10 matches. "Most popular" adds a lift for fonts rated above 1500: `0.6 × tanh((r − 1500) / 200) × n / (n + 30)`. It only lifts (a font that loses isn't pushed below the fonts nobody has judged), one player's whole run is worth about one heart, and the most it can add is 0.6. Run it locally with `node crawler/elo-scores.mjs`.

## Admin: fix fonts yourself

`admin.html` (live at `…/foundries/admin.html`, not linked from the site) lets the owner fix a font's **category**, **name**, or **hide** it, one at a time or in bulk.
- Changes are stored in Supabase (`font_overrides`) and show on the site at the next visit, no deploy needed. Each deploy copies them (and the highlighted foundries) into `data.json` (`scripts/site-fixes.mjs`), so Index and Play open without waiting for Supabase. The pages then read the live tables in the background: the Fonts tab redraws if something changed and the visitor is still at the top, otherwise at the next filter or sort; Play uses it from the next game opened.
- **Undo fix** puts the crawler's value back.
- Signing in uses Supabase Auth with your own email and password, and the session lasts only while the tab is open.
- Anyone can read the fixes. Only accounts in `public.admins` can write them, which row-level security enforces in the database, not just in the page.

One-time setup, in the Supabase dashboard:
1. **SQL Editor:** run [`supabase/admin.sql`](supabase/admin.sql).
2. **Authentication → Users → Add user → Create new user:** enter your email and a password you choose, and tick **Auto Confirm User**.
3. **SQL Editor:** add that account to the admins list, with your own email:
   `insert into public.admins (user_id) select id from auth.users where email = 'you@example.com';`
4. **Authentication → Sign In / Providers:** turn off **Allow new users to sign up**. Other accounts couldn't edit anyway, but this keeps the user list to you.

To change your password later: **Authentication → Users →** your user **→ Send password recovery**, or set a new one there.

**Highlighted foundries.** On admin.html → **Foundries**, tick *Highlight* on any foundry and drag them into order (or focus the handle and press ↑ ↓). They come first on the site's Foundries tab under *Board order* (other sorts keep their own order) and carry a *Featured* tag. In the Fonts tab's *Most popular* order their fonts are woven in as about every third or fourth card (`HL_GAPS` in index.html), taking the highlighted foundries in turn. One-time setup: run [`supabase/highlights.sql`](supabase/highlights.sql) in the SQL Editor (after `admin.sql`).

`foundries.yaml` per-font overrides still work and are kept in git. An admin fix applies on top of them.
