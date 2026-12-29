# QA Report — AI Engineer Pulse

**Date:** 2026-12-29 · **Scope:** full-stack audit of the static SPA, data pipeline, security posture, accessibility, PWA and deployment config.

## Summary

| Area | Findings | Status |
|---|---|---|
| Runtime bugs (JS) | 14 | ✅ all fixed |
| Data pipeline bugs | 9 | ✅ all fixed |
| Security / headers | 8 | ✅ all fixed |
| Accessibility | 11 | ✅ all fixed |
| Design & UX polish | 9 | ✅ all fixed |
| Config / docs | 12 | ✅ all fixed |
| **Automated tests** | **0 → 185** | ✅ all passing |

A dependency-light test-suite was added under `tests/` (unit, data-contract, collector, static-config, text-lint, and a jsdom end-to-end smoke test). CI runs them on every push/PR and the daily news workflow validates generated data before committing it.

---

## 1. Critical runtime bugs

| # | Bug | Impact | Fix |
|---|---|---|---|
| 1 | `briefCardHTML()` called `.replace()` on `insights.engineerSummary` / `founderSummary` which are **arrays** → `TypeError: brief.replace is not a function` | **Briefing view crashed** for every AI-summarised article (73 of 77 in the live data) | New `core.js` → `insightText()` normalises `string \| string[] \| object`; shared by all renderers |
| 2 | **Founder persona rendered an empty app** — every article was `audience: "ai_engineer"`, while founder sources produced 0 items | Toggling to *Founder* showed "No news from the last 7 days" on Today, Weekly and Briefing | Two-layer fix: collector now assigns `founder` / `all` / `ai_engineer` via `assignAudience()`, and `personaFilter()` falls back to all stories (with a visible notice) when no founder stories exist |
| 3 | Stale-banner threshold was **168 h vs. a 7-day (168 h) retention window** — the banner could essentially never trigger | Dead feature | `Core.staleness()`; the banner now fires after 7 days and is unit-tested |
| 4 | `localStorage` accessed at module top-level without try/catch (`state.persona`) | Whole app fails to boot in private mode / blocked-storage webviews | `safeGet/safeSet` guards everywhere; `state` now builds safely |
| 5 | `CSS.escape(id)` used unguarded in bookmark update | Crash on older mobile browsers (API unsupported) | `cssEscape()` polyfill |
| 6 | Inline `onerror`/`onclick` attributes throughout generated HTML | Incompatible with CSP; XSS surface | All handlers replaced with **event delegation** (`data-action`), image fallback handled by a capture-phase `error` listener |
| 7 | 404 redirect used `location.href` (pushed a history entry → Back looped into 404) | Broken back button on unknown URLs | `location.replace()` + `BASE_PATH`-aware |
| 8 | `detectBasePath` assumed any single unknown segment (e.g. `/pricing`) was a deploy base | Unknown URLs resolved to `/today` instead of 404 | New `Core.detectBasePath(pathname, routes, repoName)` with explicit hint; unit-tested |
| 9 | Reset-article-by-id + persona edge cases | Minor | Covered by `Core.normalizeArticles()` |
| 10 | `clone` of `state.articles` mutated order in place; filtering helpers duplicated persona logic in 4 places | Drift risk | Single `Core.visibleForPersona()` / `personaFilter()` used everywhere |
| 11 | Date dropdown could show stale values after data reload | Filter looked broken | Previous selection restored when still valid |
| 12 | Article view leaked `innerHTML` for "not found" with **unescaped** `state.loadError` | Minor XSS if error text ever included content | Escaped |
| 13 | Persona toggle state was **not** synced to the persisted persona on load | UI showed "Engineer" active while filtering as Founder | `initNav()` syncs classes + `aria-pressed` |
| 14 | `ask-ai` button pasted the article title into chat search → usually "no results" | Confusing UX | `askAboutArticle()` builds a ready-made brief from `whatHappened` / engineer + founder summaries |

## 2. Data pipeline (`scripts/collect-news.mjs`)

| # | Issue | Fix |
|---|---|---|
| 1 | No audience tagging for founder → **0 founder stories ever** | `assignAudience()` with founder + AI keyword heuristics; founder sources stay `founder` unless clearly technical (`all`) |
| 2 | `new Date(i.pubDate)` fails on RFC-822 `GMT+0000` variants → `Invalid Date` | `parseDate()` with two fallback normalisations; ISO output guaranteed |
| 3 | `fetchJobs()` salary printed raw numbers without currency | `$120k - $180k` |
| 4 | Job URLs could be missing | Filtered out + `apply_url` fallback |
| 5 | `aiSummary()` returned raw LLM JSON → arrays/objects could leak into `insights` | Every field normalised (`whatHappened`, `engineerSummary`… all strings / 3-string arrays), code fences stripped |
| 6 | `enrich()` marked `insightsAttempted` even on transient failures → items retried never | Only marks on real attempt + result; retries stay eligible |
| 7 | AI delay (1.5 s) applied even after the single item | Skipped for single-item batches |
| 8 | `main()` auto-executed on import | `isDirectRun` guard + `COLLECT_DRY_RUN=1`; pure helpers exported for tests |
| 9 | Category taxonomy lacked founder categories defined in `sources.json` | Added `Startups`, `Funding`, `SaaS Business`, `Founder Stories` (+ `WHY` copy) |
| 10 | GitHub Trending date filter computed but unused | Removed dead code |

## 3. Security

- **Added a real Content-Security-Policy** in `vercel.json` (`default-src 'self'`, no `unsafe-inline` scripts, sha256 allowance for the JSON-LD block, frame-ancestors none, object-src none).
- Added `Cross-Origin-Opener-Policy`, tightened `Permissions-Policy` (payment), `sw.js` no-cache rule.
- Moved the anti-FOUC inline theme script to `theme-init.js` (CSP-safe).
- `push-notifications.js`: removed the dead `YOUR_VAPID_KEY_HERE` placeholder; reads `firebaseVapidKey` from `config.js`; skips the prompt entirely when push isn't configured; SW registration is now relative (sub-path safe).
- `send-push.js`: removed hard-coded `YOUR_SUPABASE_URL/KEY` placeholders → env/secrets; validates the service account; reports per-token failures; exits non-zero on crash.
- `safeUrl()` blocks `javascript:`/`data:`/`vbscript:` (and upgrades `//`), unit-tested.
- All dynamic text goes through `esc()`; keyword highlighter escapes before injecting `<strong>`.
- `.github/workflows/push-notifications.yml`: dead `/founder` URL → `/today`, secrets wired at job level.

## 4. Accessibility & semantics

- Real `<a href="/article?id=…">` links for card titles and briefing titles (stretched-link CSS) — middle-click, open-in-new-tab and keyboard focus all work.
- Decorative SVGs marked `aria-hidden`, icon buttons labelled, `aria-pressed` on persona/bookmark toggles, `aria-expanded`/`aria-controls` on sidebar + chat.
- Modal dialogs: `role="dialog"`, `aria-modal`, labelled, Escape + backdrop close, focus restoration.
- Skip link, `main` landmark, `aria-label`s on search/filters, chat input label, footer email is a `mailto:` link.
- Reading list count badge in the sidebar.

## 5. Design & UX polish

- Rounded viral-gradient PWA icons generated from the logo: **192×192, 512×512 (any + maskable), apple-touch-icon 180**; manifest now has `id`, `scope`, `shortcuts`, `display_standalone`, theme/background colours.
- `styles.css`: +270 lines of polish (stretched links, `.kw` highlight, `.nav-count`, related-articles list, chat hover, disabled states, refresh spin, mobile ≤480 px fixes) and **−1.2 kB dead CSS** removed (`card-chevron`, `card-details`, `why-matters`, `job-skills`, `.article-summary-text`).
- Toast container gets `role="status"` + pointer-events pass-through and sits above the chat FAB.
- `?q=` deep links pre-fill the search box.
- Article view: related stories in the same category, real reading-time calculation, "No source link" state instead of `href="#"`.
- Persona switch keeps the user on the current view (no longer kicks them out of articles).
- Stale persona/URL subtitles corrected ("last 7 days" instead of "last 24 hours").

## 6. Config, routing & docs

- `config.js`: `repoName` `AI-Engineer-Pulse` → `AI-Build-Pulse`; documented optional `firebaseVapidKey`.
- `manifest.json` / `theme-init.js` / `icon-*.png` / `apple-touch-icon.png` added; asset references in `index.html` are relative (sub-path safe).
- `404.html` rewritten (noindex, theme-aware, icon).
- `llms.txt` had the **`/briefy`** typo (route is `/briefing`); fixed. `humans.txt` claimed a security-question reset flow that does not exist — corrected.
- `sitemap.xml` extended with `/radar`, `/github`, `/jobs`, `/reading`, legal pages.
- `.well-known/security.txt` expiry extended to 2027.
- `README.md` had binary junk + `/briefy` typo + old notes — rewritten.
- `package.json`: v2.1.0, `test` scripts, `engines`, `jsdom` devDependency; `package-lock.json` committed; `.gitignore` + `.vercelignore` (tests excluded from deploy).
- Daily workflow: `npm` cache + a `Validate generated data` gate before commit.

## 7. Test-suite (185 tests, 0 failures)

| File | Tests | What it locks down |
|---|---|---|
| `tests/core.test.mjs` | 60 | esc/safeUrl, summaryPoints (incl. the array/object crash), persona rules, normaliseArticles, freshness/staleness, routing/base-path, search, formatting |
| `tests/data.test.mjs` | 23 | `news.json` contract, ids, URLs, dates, insights shape, github/jobs fields, archives, sources |
| `tests/collector.test.mjs` | 24 | canon/hashId/clean/norm, wordMatch, detectCat/score, fallbackSummarizer, timeline/audience assignment, buildArticle, AI selection, ISO offset |
| `tests/static.test.mjs` | 35 | HTML assets/links/SEO/JSON-LD, config.js, manifest/icons/PWA files, push files, vercel headers + CSP sha sync, sitemap/robots/llms, 404 |
| `tests/lint.test.mjs` | 9 | BOM/CRLF/conflict markers, TODO/FIXME, placeholder secrets, no inline handlers, core.js purity, stray files |
| `tests/e2e.test.mjs` | 34 | Boots `index.html` in jsdom: every view renders, briefing pill switch, persona fallback, search, article open/bookmark/notes, back nav, auth + policy modals, sidebar, theme, chat, error handling, sub-path deploy, `?q=` deep link |

Run with:

```bash
npm install
npm test          # all suites
npm run test:e2e  # jsdom UI smoke test
npm run serve     # local preview http://localhost:4173/today
```

## 8. Known limitations / next steps

- **Data snapshot:** `data/news.json` carries the last collected date from the upstream pipeline (2026-12-25); the owner's daily workflow refreshes it. Audience re-tagging has been applied to the existing snapshot so the Founder view has content immediately.
- **Firebase push** stays disabled until a real `firebaseVapidKey` is added to `config.js` (no more broken placeholder).
- **Foundation for the future:** `core.js` is DOM-free, so it can back a future SSR/OG-image endpoint or JSON API reuse.

---

# QA Report — Pass 2 (design + data-quality overhaul)

**Date:** 2026-12-29 · **Scope:** rendered-output review of every view at 1440 px and 390 px, light + dark themes, using a real Chromium screenshot/audit pipeline (headless), plus data-quality and accessibility audits.

## What the rendered review found and fixed

| # | Defect (observed in a real browser) | Fix |
|---|---|---|
| 1 | Cards dumped raw multi-bullet feed text, 15+ lines tall | `cleanNoise()` + `truncatePoint()` in `core.js`; compact `.ai-summary` box |
| 2 | arXiv announcement boilerplate (`arXiv:2612.37828v1 Announce Type: new Abstract:`) rendered inside summaries (75 of 77 articles) | `cleanNoise()` strips arXiv ids, "Announce Type", "Abstract:" labels |
| 3 | Link shrapnel left by the RSS body — `com/reflection-oss/iris-safety-evals).` / `co/datasets/...` / `(https://github.` | `cleanNoise()` drops full URLs, bare host paths, truncated URL tails, empty parens and dangling clauses |
| 4 | Every card carried the same meaningless **★ 60** badge while real `relevanceScore` values are 6–43 | Removed; replaced by a category chip + `New` badge (≤24 h) + time-ago |
| 5 | Empty grey 160 px image placeholders on every card, giant empty 16:9 hero on articles (no article in the feed has an image) | Media block only renders when a real image exists; article omits the hero |
| 6 | `For AI Engineer` / `For Founder` boxes on the article page showed **identical** text (73/73) | Rendered once as "Key takeaways"; two boxes only when the takes genuinely differ (`hasDistinctTakes`) |
| 7 | **Founder persona showed a single story** — 73 articles ship a founder summary but are tagged `ai_engineer` | `visibleForPersona()` now also admits a story when the other persona's summary exists (unit-tested); Founder went 1 → 74 stories |
| 8 | **Tools & Releases was permanently empty** (filtered on a category the collector almost never assigns) | `isToolStory()` — tooling categories + release-flavoured headlines (0 → 9 stories), with a real empty-state CTA |
| 9 | **Today's Overview and Weekly Overview were the same list** | Today = the most recent day present in the feed; Weekly = the full 7-day window |
| 10 | Radar counted common words ("Inference 10", "rag 14") | Regex-per-technology matching over vendor/model/serving names (AI Agents 16, Diffusion 6, Fine-tuning 5 …) |
| 11 | Sidebar nav links rendered underlined | Link styling scoped; nav items are chrome, not prose |
| 12 | **Chat FAB overlapped the last card's Save button** | 88 px right gutter ≥1200 px + larger bottom padding; grid re-tuned to keep 3 columns |
| 13 | `.mobile-only` (hamburger / ×) leaked onto desktop because `.icon-btn { display:inline-flex }` came later in the cascade | Utility rule moved to the end of the sheet |
| 14 | Grid items defaulted to `min-width:auto` → **mobile Briefing overflowed 390 → 441 px** | `min-width:0` on grid children + wrapping on brief titles/bodies |
| 15 | Mobile Trends truncated every category label ("LLM Engin", "Model Trai") | Mobile trend rows stack label above the bar |
| 16 | Ragged card heights left ragged button rows | `align-items: stretch` + bottom-pinned action row |
| 17 | White text on the accent colour measured **3.21:1**; seven category chips 2.77–3.77:1 (WCAG AA fail) | Split `--accent` (fill) from `--accent-ink` (text on dark surfaces); all 16 category colours darkened to ≥4.5:1; radar count inks per theme. Automated contrast audit now reports **0 violations** in both themes |
| 18 | `theme-color` / `manifest` still advertised the old indigo/`#0f172a` | Aligned to the new palette (`#1e1b4b` / `#0a0f1f`) |
| 19 | Inline `style=""` attributes fought the stylesheet (`persona-note`, reading-list note, auth status, insight boxes) | Replaced by classes (`.persona-note--quiet`, `.hint--error`, `.insight-box--founder`, `.article-rationale`) |
| 20 | Founder mode was full of engineer-only text dressed as "For Founder" | Neutral "Key takeaways" label when the two takes are identical; the collector's offline fallback now builds a genuine business lens (`founderLensSummary`) |

## Design system

`styles.css` was rewritten as a token-driven system (light first, dark mirrored): warm-neutral canvas, white cards, one indigo accent, 16 category accents, 4 radii, 4 shadows, a type scale, and explicit states for hover/focus/active/disabled. Every component — sidebar, top bar, segmented persona control, search + selects, cards, briefing, trends, radar, GitHub, jobs, article, modals, chat, footer — now shares the same tokens. Verified: no horizontal overflow at 320/390/768/1024/1440 px across all 11 views.

## Test-suite after pass 2 (192 tests, 0 failures)

| File | Tests | Δ |
|---|---|---|
| `tests/core.test.mjs` | 63 | +3 — insight-based persona visibility, empty-summary safety, founder→engineer symmetry |
| `tests/collector.test.mjs` | 27 | +3 — `founderLensSummary` safety, business-lens preference, single-sentence handling |
| `tests/data.test.mjs` | 23 | — |
| `tests/static.test.mjs` | 35 | — |
| `tests/lint.test.mjs` | 10 | — |
| `tests/e2e.test.mjs` | 34 | — |

## Verification artefacts (ephemeral)

Headless Chromium passes in this environment: 27 screenshots (desktop 1440 × 10 views + article + founder + dark; mobile 390 × 7 views + sidebar + article), a 5-width × 11-view overflow sweep (**0 issues**), and a computed-style contrast audit (**0 violations**). 0 uncaught page errors across every run.

---

# QA Report — Pass 3 (power features)

**Date:** 2026-12-29 · **Scope:** eight new reader features plus the defects surfaced while verifying them in a real browser (1440 px + 390 px, light + dark, headless Chromium).

## Features shipped

| # | Feature | What it does |
|---|---|---|
| 1 | **Command palette** (`⌘K` / `Ctrl+K`) | Fuzzy title search, category-substring matches, then full-text (`Core.searchArticles`); also jumps to any view and runs actions (theme, persona, refresh, assistant, shortcuts). Arrow keys + `Enter`, `Esc`/backdrop closes. Bottom-sheet on mobile. |
| 2 | **Sort toggle** — Newest / Top signal / For you | `Core.rankForYou` blends the local read history (`tasteProfile` + `personalScore`) with relevance and recency. Cards show a normalised `Best match` / `Match N%` chip; with no history it falls back to date order and says so. |
| 3 | **Read history** | Opening a story records it locally (`readHistory`), marks the card `.is-read` with a Read pill, and feeds the ranking + stats. Never leaves the device. |
| 4 | **"Your pulse" card** | Stories read, minutes focused, top category, a 7-day activity chart and a day-streak badge (inline SVG flame, not an emoji). Compact one-line empty state before the first read. |
| 5 | **Threads** | `Core.clusterStories` groups stories by TF-IDF cosine similarity (title weighted 2×, shared-title-word guard, threshold 0.11) into readable topic labels; clicking a pill filters the feed with a removable "Thread: …" chip. Can be hidden and restored (preference persisted). |
| 6 | **Keyboard shortcuts** | `/` search, `g`+letter view jumps, `t` theme, `[` / `]` previous/next story, `s` save, `?` cheat-sheet. |
| 7 | **Reading progress bar** | A thin top bar tracks scroll depth inside the article. |
| 8 | **Keyword chips + article extras** | Top 4 signal keywords as toggleable filter chips in the toolbar; on the article page — keyword tag chips (search on click), **Copy TL;DR** (clipboard with `execCommand` fallback + toast), and ‹ › previous/next story buttons. |

New core helpers (`core.js`, DOM-free, unit-tested): `fuzzyMatch`, `fuzzyScore`, `markMatch`, `signalTokens`, `SIGNAL_WORDS`, `tasteProfile`, `personalScore`, `rankForYou`, `jaccard`, `clusterStories`, `readingStats`.

## Defects found and fixed during verification

| # | Defect (observed in the browser or caught by a new test) | Fix |
|---|---|---|
| 1 | Fuzzy subsequence matched letter soup — `abcd` scored against "A big cat danced" | Require `q.length ≥ 4`, a dense hit (density ≥ 0.5), and ≥ 2 word-boundary hits or a 2-char streak; unit-tested |
| 2 | Keyword chips surfaced filler words (`#with`, `#automated`) | Expanded `SIGNAL_WORDS`; chips now derive from title signal tokens appearing in ≥ 2 titles |
| 3 | Personal match score rendered as a cryptic `Match 10.1` | Normalised to percent of the top score → `Best match` / `Match N%` |
| 4 | Palette `rag` ranked an unrelated story first | Category-substring layer added between fuzzy and full-text; deduped results |
| 5 | Day-streak badge rendered a **tofu box** for the emoji on systems without a colour-emoji font | Inline SVG flame `.pulse-flame` |
| 6 | Empty pulse card was oversized and the "top category" value truncated ("Model Traini…") | Compact empty state; grid tracks `auto auto minmax(0,1fr)`; category type scaled down |
| 7 | Threads card stacked pills vertically with stray dead space; orphaned "Hide" button on its own row | Restructured to a head + wrapping `.cluster-pills` row, `.cluster-hide` in the header |
| 8 | Spurious threads formed from shared summary vocabulary ("Content", "Erasures") | Shared-title-word guard + threshold raised 0.10 → 0.11; `LABEL_STOP` now actually applied to labels (was dead code); stable alphabetical tiebreak (fixed a boolean comparator) |
| 9 | Shortcuts sheet showed the title twice and **cut off after 6 rows** (`.policy-text` caps its box at 300 px) | Removed the duplicated `<h3>`; `.modal-content--shortcuts #policyContent { max-height: min(56dvh, 440px); overflow-y: auto }` |
| 10 | `scrollIntoView` unguarded in the palette — threw in jsdom and older webviews | Feature-detected |
| 11 | `PALETTE_SECTIONS` and `state.clusters` were dead | Removed the former; the latter is now a persisted preference with a hide/show control |
| 12 | Palette placeholder truncated on mobile | Shortened to "Search stories or jump to a view…" |
| 13 | `state.clusters`/threads had no way back once hidden | `.cluster-strip--hidden` shows a "Show N threads" ghost pill |

## Verification

- **Tests: 230 passing, 0 failures** (core 87, e2e 48, static 35, collector 27, data 23, lint 10) — +38 over pass 2: 24 core tests for the new helpers and 14 e2e tests driving palette open/search/enter, sort + signal chips, pulse card, thread filter + hide/restore persistence, keyword filter, read history, article prev/next + Copy TL;DR + tags, `[`/`]` navigation, `g`+letter jumps and the `?` sheet.
- **Screenshots:** 11 feature shots (`feat-*.png`) + 27 base shots + shortcuts sheet + threads-hidden state, **0 page/console errors**.
- **Contrast audit:** 0 violations across base views, palette, palette search, For-you, article and shortcuts sheet in **both themes** (audit tightened to inspect only elements with their own text).
- **Overflow sweep:** 0 issues at 320 / 390 / 768 / 1024 / 1440 px.
