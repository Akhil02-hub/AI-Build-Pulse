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
