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

    /** Collapse arbitrary insight values (string | string[] | object) into a single trimmed string. */
    function insightText(value) {
        if (value == null) return '';
        if (Array.isArray(value)) return value.map(v => insightText(v)).filter(Boolean).join(' ');
        if (typeof value === 'object') {
            return insightText(value.text ?? value.summary ?? value.value ?? '');
        }
        return String(value).replace(/\s+/g, ' ').trim();
    }

    const GENERIC_POINT = 'No additional sourced detail is available.';

    /**
     * Turn a summary value into exactly three bullet points.
     * Accepts arrays, newline-separated strings or sentences. Never throws, even for objects.
     */
    function summaryPoints(value, fallback = '') {
        const stripBullet = p => p.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim();
        let points;
        if (Array.isArray(value)) {
            points = value.map(p => stripBullet(insightText(p))).filter(Boolean);
        } else {
            const raw = insightText(value) || insightText(fallback);
            points = raw
                .split(/[\r\n]+|(?<=[.!?])\s+(?=[A-Z0-9"'“])/)
                .map(stripBullet)
                .filter(Boolean);
        }
        if (!points.length) {
            const fb = insightText(fallback);
            points = fb ? [fb] : [];
        }
        if (!points.length) points = [GENERIC_POINT];
        // Collapse everything beyond the first two points into a single third point.
        if (points.length > 3) points = [...points.slice(0, 2), points.slice(2).join(' ')];
        while (points.length < 3) points.push(GENERIC_POINT);
        return points.slice(0, 3).map(p => (p.length > 400 ? p.slice(0, 397).trimEnd() + '…' : p));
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
     */
    function visibleForPersona(article, persona) {
        const aud = article && article.audience != null ? String(article.audience).trim().toLowerCase() : '';
        if (!aud || aud === 'all' || aud === 'general' || aud === 'everyone') return true;
        if (aud === 'founder' || aud === 'founders') return persona === 'founder';
        if (aud === 'ai_engineer' || aud === 'engineer' || aud === 'engineers') return persona === 'engineer';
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
        esc, escapeRegExp, safeUrl, insightText, summaryPoints, highlightKeywords,
        localDateKey, visibleForPersona, personaFilter,
        isValidArticle, normalizeArticles,
        freshnessScore, staleness,
        detectBasePath, routeFromPath,
        tokenize, searchArticles,
        formatDate, readingMinutes
    };
});
