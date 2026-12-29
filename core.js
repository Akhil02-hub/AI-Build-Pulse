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
        formatDate, readingMinutes
    };
});
