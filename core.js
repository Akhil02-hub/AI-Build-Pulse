/*!
 * AI Engineer Pulse — core.js
 * Pure, dependency-free helpers shared by the app and the test-suite.
 * No DOM access and no side effects on load: everything here is safe to unit test in Node.
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api; // Node (tests)
    if (root) root.PulseCore = api;                                         // Browser (window)
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const HOUR = 3600 * 1000;
    const DAY = 24 * HOUR;
    const RETENTION_DAYS = 7;

    const CATEGORIES = [
        'LLM Engineering', 'RAG', 'AI Agents', 'Model Training', 'Inference',
        'AI Infrastructure', 'MLOps', 'Multimodal AI', 'AI Security',
        'AI Frameworks', 'Research', 'Startups', 'Funding', 'SaaS Business',
        'Founder Stories', 'General AI'
    ];

    const HIGHLIGHT_WORDS = [
        'LLM', 'RAG', 'AI Agents', 'Agentic', 'OpenAI', 'GPT-4o', 'GPT-4', 'GPT-5', 'Claude', 'Gemini',
        'Llama', 'MLOps', 'GPU', 'Inference', 'Fine-tuning', 'Transformer', 'H100',
        'A100', 'Vector', 'Prompt Injection', 'Multimodal'
    ];

    const ROUTES = {
        '/today': 'today',
        '/weekly': 'weekly',
        '/briefing': 'briefing',
        '/research': 'research',
        '/tools': 'tools',
        '/trends': 'trends',
        '/radar': 'radar',
        '/github': 'github',
        '/jobs': 'jobs',
        '/reading': 'reading',
        '/article': 'article'
    };

    /* ---------- Text helpers ---------- */

    /** HTML-escape any value so it is safe to interpolate into markup. */
    function esc(value) {
        return String(value ?? '').replace(/[&<>"']/g, c => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[c]));
    }

    /** Escape a string for literal use inside a RegExp. */
    function escapeRegExp(str) {
        return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    /** Allow only http(s) URLs (blocks javascript:, data:, etc.). Protocol-relative URLs are upgraded. */
    function safeUrl(url) {
        const raw = String(url ?? '').trim();
        if (!raw) return '';
        if (raw.startsWith('//')) return 'https:' + raw;
        return /^(https?):\/\//i.test(raw) ? raw : '';
    }

    /**
     * Remove feed boilerplate that leaks into summaries. arXiv RSS ships
     * "arXiv:2612.39979v1 Announce Type: new \nAbstract: ..." and feeds sometimes split
     * it across lines, leaving fragments like "arXiv:2612." or "37828v1 Announce Type:".
     */
    const ARXIV_NOISE = [
        /\barXiv:\s*\d{4}\.?\d{0,5}(?:v\d+)?\.?\s*/gi,   // arXiv:2612.39979v1 / partial "arXiv:2612."
        /\b\d{4,5}v\d+\b\.?\s*/g,                          // orphan version ids, e.g. "37828v1"
        /\bAnnounce Type:\s*[A-Za-z]+\b\.?\s*/gi,           // "Announce Type: new"
        /\bAnnounce Type:\s*/gi,                              // dangling "Announce Type:"
        /(?:^|\s)Abstract:\s*/gi,                            // leading / inline "Abstract:"
        // RSS bodies that mash a GitHub link into the prose: "(https://github." / "co/datasets/x)"
        /\(?https?:\/\/[^\s)]*\)?/gi,                       // any full URL
        /\(?\bwww\.[^\s)]*\)?/gi,
        /\bhttps?:\/\/[^\s)]*\.?/gi,                        // truncated URLs at chunk edges
        /\b[a-z0-9.-]+\.(?:com|org|io|ai|dev|net)\/[\w./-]*\)?/gi, // bare host/path fragments like "example.com/org/repo)"
        /(?:^|\s)(?:com|org|net|io|ai|dev|co|app)\/[\w./-]*\)?/gi,  // truncated-URL tails: "com/org/repo)" / "co/datasets/x)"
        /\(\s*\)/g                                           // empty parens left behind
    ];

    /** Remove feed boilerplate (arXiv announcement prefixes, stray "Abstract:" labels, orphan id fragments, link shrapnel). */
    function cleanNoise(text) {
        let out = String(text ?? '');
        for (const rx of ARXIV_NOISE) out = out.replace(rx, ' ');
        out = out.replace(/\s+/g, ' ').replace(/^[\s:,.–-]+/, '').trim();
        // Drop dangling sentence fragments left by a removed link, e.g. "the code to run it on GitHub ("
        out = out.replace(/\s*[(\[]\s*$/, '').replace(/\(\s*(?=[.,;:]|$)/g, '');
        out = out.replace(/\s+([.,;:!?])/g, '$1').replace(/[.,;:]\s*$/, m => m.trim());
        // A sentence that ran into a link leaves a dangling lowercase clause after a
        // full stop — "…helpfulness. and the code to run it on GitHub". Drop it.
        out = out.replace(/([.!?])\s+(?:and|or|but|plus|with|the code)\b[^.!?]*$/i, '$1');
        out = out.replace(/\s{2,}/g, ' ').trim();
        return out;
    }

    /** Collapse arbitrary insight values (string | string[] | object) into a single trimmed string. */
    function insightText(value) {
        if (value == null) return '';
        if (Array.isArray(value)) return value.map(v => insightText(v)).filter(Boolean).join(' ');
        if (typeof value === 'object') {
            return insightText(value.text ?? value.summary ?? value.value ?? '');
        }
        return cleanNoise(value);
    }

    /** Cut long text at a word boundary with an ellipsis. */
    function truncatePoint(text, max = 170) {
        const str = String(text ?? '').trim();
        if (str.length <= max) return str;
        const cut = str.slice(0, max);
        const lastSpace = cut.lastIndexOf(' ');
        const base = (lastSpace > max * 0.55 ? cut.slice(0, lastSpace) : cut).trim();
        return base.replace(/[,;:.\s]+$/, '') + '…';
    }

    /** Compact human relative time: "5m ago", "3h ago", "2d ago", else a short date. */
    function timeAgo(iso, now = Date.now()) {
        const ts = Date.parse(iso);
        if (!Number.isFinite(ts)) return '';
        const diff = now - ts;
        if (diff < 0) return 'just now';
        const mins = Math.floor(diff / 60000);
        if (mins < 1) return 'just now';
        if (mins < 60) return `${mins}m ago`;
        const hours = Math.floor(mins / 60);
        if (hours < 24) return `${hours}h ago`;
        const days = Math.floor(hours / 24);
        if (days < 7) return `${days}d ago`;
        const d = new Date(ts);
        return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    }

    const GENERIC_POINT = 'No additional sourced detail is available.';

    /**
     * Turn a summary value into exactly three bullet points.
     * Accepts arrays, newline-separated strings or sentences. Never throws, even for objects.
     */
    function summaryPoints(value, fallback = '') {
        const stripBullet = p => p.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim();
        // Drop punctuation-only fragments left behind by feed boilerplate.
        const meaningful = p => /[A-Za-z]{2,}/.test(p);
        let points;
        if (Array.isArray(value)) {
            points = value.map(p => stripBullet(insightText(p))).filter(p => p && meaningful(p));
        } else {
            const raw = insightText(value) || insightText(fallback);
            points = raw
                .split(/[\r\n]+|(?<=[.!?])\s+(?=[A-Z0-9"'“])/)
                .map(stripBullet)
                .filter(p => p && meaningful(p));
        }
        if (!points.length) {
            const fb = insightText(fallback);
            points = fb ? [fb] : [];
        }
        if (!points.length) points = [GENERIC_POINT];
        // Collapse everything beyond the first two points into a single third point.
        if (points.length > 3) points = [...points.slice(0, 2), points.slice(2).join(' ')];
        while (points.length < 3) points.push(GENERIC_POINT);
        return points.slice(0, 3).map(p => truncatePoint(p, 170));
    }

    /** Highlight tech keywords inside already-escaped text. */
    function highlightKeywords(raw, words = HIGHLIGHT_WORDS) {
        const safe = esc(raw);
        if (!safe) return '';
        const sorted = [...words].sort((a, b) => b.length - a.length).map(escapeRegExp);
        const rx = new RegExp(`(?<![\\w-])(${sorted.join('|')})(?![\\w-])`, 'gi');
        return safe.replace(rx, '<strong class="kw">$1</strong>');
    }

    /** Deterministic local date key (YYYY-MM-DD) in the viewer's timezone. */
    function localDateKey(iso) {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return '';
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    /* ---------- Persona / filtering ---------- */

    /**
     * Visibility rules for the Engineer / Founder personas.
     * - 'founder' articles belong to the Founder view only.
     * - 'ai_engineer' articles belong to the Engineer view only.
     * - anything else ('all', missing, unknown) is shown to everyone.
     *
     * A story is also visible to the other persona when the enrichment pipeline
     * produced that persona's summary (e.g. an ai_engineer story ships with a
     * founderSummary) — the feed is 95% engineering-sourced, and hiding those
     * stories left Founder mode with a single item.
     */
    /** True when the article carries a non-empty summary for that insight slot. */
    function hasInsight(article, key) {
        const v = article && article.insights ? article.insights[key] : null;
        if (Array.isArray(v)) return v.some(x => String(x || '').trim().length > 0);
        return typeof v === 'string' && v.trim().length > 0;
    }

    function visibleForPersona(article, persona) {
        const aud = article && article.audience != null ? String(article.audience).trim().toLowerCase() : '';
        if (!aud || aud === 'all' || aud === 'general' || aud === 'everyone') return true;
        if (aud === 'founder' || aud === 'founders') {
            if (persona === 'founder') return true;
            // An "engineer-only" tagged story still has a curated founder take — let founders read it.
            return persona === 'engineer' && hasInsight(article, 'engineerSummary');
        }
        if (aud === 'ai_engineer' || aud === 'engineer' || aud === 'engineers') {
            if (persona === 'engineer') return true;
            return persona === 'founder' && hasInsight(article, 'founderSummary');
        }
        return true;
    }

    /**
     * Filter a list for a persona. The Founder view is "strictly business" when founder
     * stories exist; when none exist (fresh deploy, feed outage) it gracefully falls back
     * to the full list instead of rendering an empty page.
     * Returns { items, relaxed } where relaxed=true means the fallback was used.
     */
    function personaFilter(list, persona) {
        const source = Array.isArray(list) ? list : [];
        const strict = source.filter(a => visibleForPersona(a, persona));
        if (strict.length || persona !== 'founder') return { items: strict, relaxed: false };
        return { items: source.slice(), relaxed: source.length > 0 };
    }

    /* ---------- Data contract ---------- */

    const REQUIRED_FIELDS = ['id', 'title', 'url', 'publishedAt'];

    function isValidArticle(a) {
        if (!a || typeof a !== 'object') return false;
        return REQUIRED_FIELDS.every(k => typeof a[k] === 'string' && a[k].trim().length > 0);
    }

    /**
     * Validate + normalise a news.json payload into a clean article list.
     * Drops malformed rows, de-duplicates by id and guarantees the fields the UI relies on.
     */
    function normalizeArticles(payload) {
        const raw = payload && Array.isArray(payload.articles) ? payload.articles : [];
        const seen = new Set();
        const out = [];
        for (const a of raw) {
            if (!isValidArticle(a)) continue;
            if (!Number.isFinite(Date.parse(a.publishedAt))) continue;
            if (seen.has(a.id)) continue;
            seen.add(a.id);
            out.push({
                ...a,
                title: a.title.trim(),
                url: safeUrl(a.url) || a.url.trim(),
                source: (a.source || 'Unknown').trim() || 'Unknown',
                category: (a.category || 'General AI').trim() || 'General AI',
                summary: typeof a.summary === 'string' ? a.summary : insightText(a.summary),
                image: safeUrl(a.image),
                relevanceScore: Number.isFinite(a.relevanceScore) ? a.relevanceScore : 0
            });
        }
        return out;
    }

    /* ---------- Freshness ---------- */

    /** Freshness score between 60 and 99 based on age; null for invalid dates. */
    function freshnessScore(publishedAt, now = Date.now()) {
        const ts = Date.parse(publishedAt);
        if (!Number.isFinite(ts)) return null;
        const ageHours = Math.max(0, (now - ts) / HOUR);
        return Math.max(60, Math.min(99, 99 - Math.round(ageHours / 2)));
    }

    /** Describe data staleness for the banner. */
    function staleness(generatedAt, now = Date.now(), thresholdMs = RETENTION_DAYS * DAY) {
        const ts = Date.parse(generatedAt);
        if (!Number.isFinite(ts)) return { stale: true, unknown: true, ageMs: NaN };
        const ageMs = Math.max(0, now - ts);
        return { stale: ageMs > thresholdMs, unknown: false, ageMs };
    }

    /* ---------- Routing ---------- */

    /**
     * Work out the deployment base path. '/repo/today' on GitHub Pages → '/repo',
     * '/today' on Vercel → ''. Walks from the end of the path to the deepest known route.
     * A single, unknown segment (e.g. '/pricing') is NOT assumed to be a base unless it
     * matches `hint` (the configured repo name), so unknown URLs correctly fall through to 404.
     */
    function detectBasePath(pathname, routes = ROUTES, hint = '') {
        const known = Object.values(routes);
        const parts = String(pathname || '').split('/').filter(Boolean);
        for (let i = parts.length - 1; i >= 0; i--) {
            if (known.includes(parts[i])) {
                const prefix = parts.slice(0, i).join('/');
                return prefix ? '/' + prefix : '';
            }
        }
        // No known route in the path. Root or files (anything with an extension) mean no base.
        if (!parts.length || parts[parts.length - 1].includes('.')) return '';
        const normalizedHint = String(hint || '').replace(/^\/+|\/+$/g, '');
        if (normalizedHint && parts[0].toLowerCase() === normalizedHint.toLowerCase()) {
            return '/' + parts[0];
        }
        return '';
    }

    /** Resolve a pathname (+ optional base) to a known view, or null. */
    function routeFromPath(pathname, basePath = '', routes = ROUTES) {
        let path = String(pathname || '/');
        if (basePath && path.startsWith(basePath)) path = path.slice(basePath.length);
        path = path.replace(/\/+$/, '');
        if (path === '' || path === '/') return { view: 'today', needsRewrite: true };
        const view = routes[path];
        if (!view) return null;
        return { view, needsRewrite: false };
    }

    /* ---------- Search ---------- */

    const STOP_WORDS = new Set([
        'what', 'when', 'where', 'who', 'why', 'how', 'the', 'and', 'for', 'are',
        'you', 'can', 'tell', 'me', 'about', 'news', 'latest', 'today', 'this', 'that'
    ]);

    function tokenize(query) {
        return String(query || '')
            .toLowerCase()
            .split(/[^a-z0-9.+#-]+/)
            .filter(w => w.length > 2 && !STOP_WORDS.has(w));
    }

    /** Rank articles by keyword hits. Matches all words first, then partial matches. */
    function searchArticles(query, articles) {
        const words = tokenize(query);
        if (!words.length) return [];
        const scored = [];
        for (const a of Array.isArray(articles) ? articles : []) {
            if (!a) continue;
            const ins = a.insights || {};
            const haystack = [
                a.title, a.summary, a.source, a.category,
                insightText(ins.engineerSummary), insightText(ins.founderSummary),
                insightText(ins.whatHappened)
            ].join(' ').toLowerCase();
            const hits = words.filter(w => haystack.includes(w)).length;
            if (hits > 0) scored.push({ article: a, hits });
        }
        const strict = scored.filter(r => r.hits === words.length);
        return (strict.length ? strict : scored)
            .sort((x, y) => y.hits - x.hits || (Date.parse(y.article.publishedAt) || 0) - (Date.parse(x.article.publishedAt) || 0))
            .map(r => r.article);
    }

    /* ---------- Command palette fuzzy matching ---------- */

    /**
     * Subsequence fuzzy match. Returns { score, indices } or null.
     * Exact substrings win; word-boundary and consecutive hits score higher.
     */
    function fuzzyMatch(query, text) {
        const q = String(query ?? '').trim().toLowerCase();
        const t = String(text ?? '').toLowerCase();
        if (!q || !t) return null;

        // 1) Contiguous substring — the strongest signal. Word-boundary hits win outright.
        const idx = t.indexOf(q);
        if (idx !== -1) {
            const boundary = idx === 0 || /[\s\-_/.,:;()[\]]/.test(t[idx - 1]);
            const indices = [];
            for (let i = idx; i < idx + q.length; i++) indices.push(i);
            return { score: (boundary ? 2000 : 1200) - Math.min(idx, 400) + q.length * 14, indices };
        }

        // 2) Subsequence — only when the query is long enough to be discriminating,
        //    and penalised so scattered letter hits never outrank real matches.
        if (q.length < 4) return null;
        const BOUNDARY = /[\s\-_/.,:;()[\]]/;
        let qi = 0, score = 0, streak = 0, lastMatch = -2, wordsHit = 0;
        const indices = [];
        for (let ti = 0; ti < t.length && qi < q.length; ti++) {
            if (t[ti] !== q[qi]) continue;
            const atBoundary = ti === 0 || BOUNDARY.test(t[ti - 1]);
            if (ti === lastMatch + 1) { streak += 1; score += 2 + streak * 2; } else { streak = 0; score += 1; }
            if (atBoundary) { wordsHit += 1; score += 8; }
            indices.push(ti);
            lastMatch = ti;
            qi += 1;
        }
        if (qi !== q.length) return null;
        // Scattered single-letter hits across the title are noise, not a match:
        // a real fuzzy hit is DENSE (most characters between the first and last
        // hit belong to the query), e.g. "trnds" → "trends" (density 0.83) ok,
        // "abcd" → "a big cat danced" (density 0.36) rejected.
        const span = indices[indices.length - 1] - indices[0] + 1;
        const density = q.length / span;
        if (density < 0.5) return null;
        if (wordsHit < 2 && streak < 2) return null;
        return { score: score / 4, indices };
    }

    /** Numeric helper for fuzzyMatch (0 = no match). */
    function fuzzyScore(query, text) {
        const m = fuzzyMatch(query, text);
        return m ? m.score : 0;
    }

    /** Wrap the matched characters of `text` in <mark> (input must be plain text; it is escaped). */
    function markMatch(query, text) {
        const m = fuzzyMatch(query, text);
        const src = String(text ?? '');
        if (!m) return esc(src);
        const set = new Set(m.indices);
        let out = '', open = false;
        for (let i = 0; i < src.length; i++) {
            const inside = set.has(i);
            if (inside && !open) { out += '<mark>'; open = true; }
            if (!inside && open) { out += '</mark>'; open = false; }
            out += esc(src[i]);
        }
        if (open) out += '</mark>';
        return out;
    }

    /* ---------- Personal signal (For-you ranking) ---------- */

    const SIGNAL_WORDS = new Set([
        ...STOP_WORDS, 'using', 'used', 'based', 'towards', 'toward', 'via', 'new', 'novel',
        'paper', 'model', 'models', 'large', 'language', 'llm', 'llms', 'learning', 'approach',
        'method', 'methods', 'results', 'show', 'demonstrate', 'propose', 'we', 'our',
        'with', 'without', 'through', 'than', 'that', 'this', 'these', 'those', 'from', 'into',
        'over', 'under', 'between', 'across', 'within', 'about', 'after', 'before', 'during',
        'while', 'when', 'where', 'which', 'their', 'there', 'then', 'also', 'more', 'most',
        'such', 'only', 'other', 'both', 'each', 'very', 'much', 'many', 'some', 'any', 'all',
        'one', 'two', 'three', 'first', 'second', 'third', 'well', 'like', 'just', 'even',
        'however', 'therefore', 'thus', 'hence', 'whether', 'though', 'although', 'because',
        'towards', 'toward', 'upon', 'among', 'against', 'around', 'beyond', 'toward'
    ]);

    /** Significant lowercase tokens from a string (title/summary). */
    function signalTokens(text) {
        const words = String(text ?? '').toLowerCase().match(/[a-z][a-z0-9+#.-]{2,}/g) || [];
        return [...new Set(words.filter(w => !SIGNAL_WORDS.has(w)))];
    }

    /**
     * Build a taste profile from the stories a reader engaged with (read + saved).
     * Returns { categories: {name: n}, keywords: {word: n}, size }.
     */
    function tasteProfile(articles) {
        const categories = {};
        const keywords = {};
        let size = 0;
        for (const a of Array.isArray(articles) ? articles : []) {
            if (!a) continue;
            size += 1;
            const cat = a.category || 'General AI';
            categories[cat] = (categories[cat] || 0) + 1;
            for (const w of signalTokens(`${a.title} ${a.summary}`)) {
                keywords[w] = (keywords[w] || 0) + 1;
            }
        }
        return { categories, keywords, size };
    }

    /** Bounded 0..15 interest score for one article given a taste profile. */
    function personalScore(article, profile, now = Date.now()) {
        if (!article) return 0;
        const cats = profile?.categories || {};
        const kws = profile?.keywords || {};
        let s = 0;
        const catCount = Number(cats[article.category]) || 0;
        s += Math.min(6, catCount * 1.5);
        const text = `${article.title || ''} ${article.summary || ''}`.toLowerCase();
        let kwHits = 0;
        for (const [w, n] of Object.entries(kws)) {
            if (w.length > 2 && text.includes(w)) kwHits += Math.min(3, Number(n) || 0);
        }
        s += Math.min(6, kwHits);
        const parsed = Date.parse(article.publishedAt);
        if (Number.isFinite(parsed)) {
            const ageH = Math.max(0, (now - parsed) / HOUR);
            s += 2.5 * Math.pow(0.5, ageH / 72);
        }
        s += Math.min(1.5, (Number(article.relevanceScore) || 0) / 40);
        return Math.round(s * 100) / 100;
    }

    /**
     * Rank stories for a reader. `engagement` is the list they read/saved.
     * Returns a new array with `_signal` attached, highest signal first.
     */
    function rankForYou(articles, engagement, now = Date.now()) {
        const list = Array.isArray(articles) ? articles : [];
        const profile = tasteProfile(engagement);
        if (!profile.size) {
            return list.slice().sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0));
        }
        return list
            .map(a => ({ ...a, _signal: personalScore(a, profile, now) }))
            .sort((a, b) => (b._signal - a._signal) || ((Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0)));
    }

    /* ---------- Story clustering ---------- */

    /** Jaccard similarity of two token arrays. */
    function jaccard(a, b) {
        const A = new Set(a), B = new Set(b);
        if (!A.size || !B.size) return 0;
        let inter = 0;
        for (const x of A) if (B.has(x)) inter += 1;
        return inter / (A.size + B.size - inter);
    }

    /** Words that read badly in a cluster label even though they are frequent. */
    const LABEL_STOP = new Set([
        'that', 'this', 'with', 'from', 'through', 'than', 'which', 'their', 'they', 'them',
        'into', 'each', 'more', 'most', 'such', 'also', 'have', 'been', 'being', 'were', 'will',
        'would', 'could', 'should', 'about', 'between', 'across', 'within', 'without', 'when',
        'where', 'while', 'both', 'only', 'other', 'over', 'under', 'after', 'before', 'during',
        'these', 'those', 'there', 'here', 'then', 'however', 'therefore', 'thus', 'hence',
        'introduce', 'introduces', 'introduced', 'propose', 'proposes', 'proposed', 'present',
        'presents', 'presented', 'show', 'shows', 'shown', 'demonstrate', 'demonstrates',
        'results', 'result', 'approach', 'approaches', 'method', 'methods', 'task', 'tasks',
        'model', 'models', 'data', 'dataset', 'datasets', 'system', 'systems', 'work', 'works',
        'study', 'paper', 'papers', 'research', 'analysis', 'framework', 'frameworks',
        'evaluate', 'evaluation', 'evaluations', 'performance', 'baseline', 'baselines',
        'significantly', 'significant', 'state', 'art', 'existing', 'recent', 'novel', 'new'
    ]);

    /**
     * Group stories that talk about the same thing.
     *
     * Similarity: TF-IDF cosine over title + cleaned summary tokens (titles weighted
     * 2x). Labels: the two highest-IDF title words shared by the cluster members,
     * which reads like a topic ("Parameter-efficient · adaptation") instead of a
     * random shared word.
     */
    function clusterStories(articles, opts = {}) {
        const minSize = opts.minSize ?? 2;
        const threshold = opts.threshold ?? 0.11;
        const maxClusters = opts.maxClusters ?? 4;
        const list = (Array.isArray(articles) ? articles : []).filter(Boolean);
        if (!list.length) return [];

        const TITLE_STOP = new Set([...STOP_WORDS, 'using', 'based', 'towards', 'toward', 'via', 'toward']);
        const titleTokens = list.map(a => signalTokens(a.title || '').filter(w => !TITLE_STOP.has(w)));
        const bodyTokens = list.map(a => signalTokens(cleanNoise(a.summary || '')).filter(w => !TITLE_STOP.has(w)));

        // Document frequency for IDF weighting.
        const df = {};
        list.forEach((_, i) => {
            for (const w of new Set([...titleTokens[i], ...bodyTokens[i]])) df[w] = (df[w] || 0) + 1;
        });
        const N = list.length;
        const idf = w => Math.log(1 + N / (1 + (df[w] || 0)));

        // Weighted term vectors (title words count double).
        const vecs = list.map((_, i) => {
            const v = {};
            for (const w of titleTokens[i]) v[w] = (v[w] || 0) + 2 * idf(w);
            for (const w of bodyTokens[i]) v[w] = (v[w] || 0) + idf(w);
            return v;
        });
        const norm = v => Math.sqrt(Object.values(v).reduce((acc, x) => acc + x * x, 0)) || 1;
        const norms = vecs.map(norm);
        const cosine = (a, b) => {
            let dot = 0;
            const [small, big] = Object.keys(vecs[a]).length <= Object.keys(vecs[b]).length ? [a, b] : [b, a];
            for (const w of Object.keys(vecs[small])) {
                if (vecs[big][w] !== undefined) dot += vecs[small][w] * vecs[big][w];
            }
            return dot / (norms[a] * norms[b]);
        };

        const used = new Set();
        const clusters = [];
        for (let i = 0; i < list.length; i++) {
            if (used.has(i) || !Object.keys(vecs[i]).length) continue;
            const members = [i];
            const titleSetI = new Set(titleTokens[i]);
            for (let j = i + 1; j < list.length; j++) {
                if (used.has(j) || !Object.keys(vecs[j]).length) continue;
                // A thread has to share at least one title word: summary-level
                // cosine alone pairs any two papers about "sample complexity".
                const sharesTitle = titleTokens[j].some(w => titleSetI.has(w));
                if (!sharesTitle) continue;
                if (cosine(i, j) >= threshold) members.push(j);
            }
            if (members.length < minSize) continue;
            members.forEach(m => used.add(m));

            // Label: title words present in the most members, ranked by IDF (rarest first).
            const shared = {};
            for (const m of members) {
                for (const w of new Set(titleTokens[m])) shared[w] = (shared[w] || 0) + 1;
            }
            let keywords = Object.entries(shared)
                .filter(([w, n]) => n >= Math.min(2, members.length) && w.length > 3 && !LABEL_STOP.has(w))
                .sort((x, y) => (idf(y[0]) - idf(x[0])) || y[1] - x[1])
                .slice(0, 2)
                .map(([w]) => w);
            if (!keywords.length) {
                // Relaxed pass: allow words from LABEL_STOP rather than no label.
                keywords = Object.entries(shared)
                    .filter(([w, n]) => n >= Math.min(2, members.length) && w.length > 3)
                    .sort((x, y) => (idf(y[0]) - idf(x[0])) || y[1] - x[1])
                    .slice(0, 2)
                    .map(([w]) => w);
            }
            if (!keywords.length) {
                // Fall back to the rarest title word of the first member.
                keywords = (titleTokens[members[0]] || []).slice().sort((a, b) => idf(b) - idf(a)).slice(0, 1);
            }
            const cap = w => (w ? w[0].toUpperCase() + w.slice(1) : w);
            clusters.push({
                label: keywords.map(cap).join(' · ') || list[members[0]].category || 'Related',
                keywords,
                articles: members.map(m => list[m]).sort((x, y) => (Date.parse(y.publishedAt) || 0) - (Date.parse(x.publishedAt) || 0))
            });
        }
        // Biggest thread first; ties broken alphabetically so the strip is stable
        // between renders instead of following discovery order.
        clusters.sort((a, b) => b.articles.length - a.articles.length || a.label.localeCompare(b.label));
        return clusters.slice(0, maxClusters);
    }

    /* ---------- Reading statistics ---------- */

    /**
     * Turn the local read-history map ({id: isoTimestamp}) into headline numbers.
     * `articlesById` resolves ids back to stories (missing ids are ignored).
     */
    function readingStats(history, articlesById, now = Date.now()) {
        const entries = Object.entries(history || {})
            .map(([id, ts]) => ({ article: articlesById?.[id] || null, ts: Date.parse(ts) }))
            .filter(e => Number.isFinite(e.ts));
        const byDay = {};
        const cats = {};
        let minutes = 0;
        for (const e of entries) {
            const key = localDateKey(e.ts);
            byDay[key] = (byDay[key] || 0) + 1;
            if (e.article) {
                minutes += readingMinutes(e.article);
                const c = e.article.category || 'General AI';
                cats[c] = (cats[c] || 0) + 1;
            }
        }
        const today = new Date(now);
        const dayKeys = [];
        for (let i = 6; i >= 0; i--) {
            const d = new Date(today.getTime() - i * DAY);
            dayKeys.push(localDateKey(d.getTime()));
        }
        const last7 = dayKeys.map(k => ({
            day: k,
            label: new Date(`${k}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short' }),
            count: byDay[k] || 0
        }));
        // Streak: consecutive days with at least one read, ending today or yesterday.
        const daySet = new Set(Object.keys(byDay));
        let streak = 0;
        const cursor = new Date(now);
        if (!daySet.has(localDateKey(cursor.getTime()))) cursor.setTime(cursor.getTime() - DAY);
        while (daySet.has(localDateKey(cursor.getTime()))) {
            streak += 1;
            cursor.setTime(cursor.getTime() - DAY);
        }
        const topCategory = Object.entries(cats).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
        return { read: entries.length, minutes, streak, topCategory, byCategory: cats, last7 };
    }

    /* ---------- Formatting ---------- */

    function formatDate(iso, locale) {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return 'Unknown date';
        try {
            return d.toLocaleString(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
        } catch {
            return d.toISOString().slice(0, 16).replace('T', ' ');
        }
    }

    function readingMinutes(article) {
        if (!article) return 1;
        const ins = article.insights || {};
        const text = [article.summary, ins.whatHappened, insightText(ins.engineerSummary)].join(' ').trim();
        const words = text.split(/\s+/).filter(Boolean).length;
        return words === 0 ? 1 : Math.max(1, Math.ceil(words / 200));
    }

    return {
        HOUR, DAY, RETENTION_DAYS,
        CATEGORIES, HIGHLIGHT_WORDS, ROUTES, REQUIRED_FIELDS, STOP_WORDS, GENERIC_POINT,
        esc, escapeRegExp, safeUrl, cleanNoise, insightText, truncatePoint, summaryPoints, highlightKeywords,
        timeAgo, localDateKey, visibleForPersona, personaFilter,
        isValidArticle, normalizeArticles,
        freshnessScore, staleness,
        detectBasePath, routeFromPath,
        tokenize, searchArticles,
        formatDate, readingMinutes,
        fuzzyMatch, fuzzyScore, markMatch,
        signalTokens, tasteProfile, personalScore, rankForYou,
        jaccard, clusterStories, readingStats
    };
});
