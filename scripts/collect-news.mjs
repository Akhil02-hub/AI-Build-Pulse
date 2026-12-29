import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import Parser from 'rss-parser';
import OpenAI from 'openai';

const DATA_DIR = path.join(process.cwd(), 'data');
const NEWS_FILE = path.join(DATA_DIR, 'news.json');
const ARCHIVE_DIR = path.join(DATA_DIR, 'archive');
const SOURCES_FILE = path.join(DATA_DIR, 'sources.json');

const FRESH_WINDOW_MS = 24 * 3600 * 1000;   // collect last 24h
const RETENTION_MS = 7 * 24 * 3600 * 1000;  // keep 7 days
const MAX_ARTICLES = 30;                    // per run (fresh items)
const MAX_AI_SUMMARIES = 15;
const AI_DELAY_MS = 1500;
const FETCH_TIMEOUT_MS = 15000;

const fetchWithTimeout = async (url, options = {}, timeout = FETCH_TIMEOUT_MS) => {
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeout);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(id);
    }
};

const timeoutPromise = (ms) => new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), ms));

const KEYWORDS = {
    'LLM Engineering': ['llm', 'gpt', 'gpt-4', 'gpt-4o', 'transformer', 'tokenization', 'language model', 'claude', 'gemini', 'llama'],
    'RAG': ['rag', 'retrieval', 'embedding', 'vector database', 'vector search', 'semantic search'],
    'AI Agents': ['agent', 'agentic', 'mcp', 'tool calling', 'orchestration', 'autonomous', 'multi-agent'],
    'Model Training': ['fine-tun', 'lora', 'rlhf', 'training', 'pre-train', 'distillation'],
    'Inference': ['inference', 'vllm', 'quantization', 'serving', 'throughput', 'latency', 'optimization'],
    'AI Infrastructure': ['gpu', 'cuda', 'distributed', 'cluster', 'h100', 'a100', 'tpu', 'infrastructure'],
    'MLOps': ['deployment', 'monitoring', 'pipeline', 'evaluation', 'observability', 'mlops'],
    'Multimodal AI': ['multimodal', 'vision', 'speech', 'audio', 'video', 'image generation'],
    'AI Security': ['prompt injection', 'guardrail', 'safety', 'jailbreak', 'alignment', 'red team'],
    'AI Frameworks': ['pytorch', 'tensorflow', 'langchain', 'llamaindex', 'jax', 'transformers'],
    'Research': ['arxiv', 'paper', 'research', 'study', 'benchmark', 'sota', 'novel', 'propose', 'empirical'],
    'Startups': ['startup', 'founder', 'accelerator', 'incubator', 'launch', 'mvp', 'product market fit'],
    'Funding': ['funding', 'raises', 'raised', 'seed round', 'series a', 'series b', 'valuation', 'investor', 'investment'],
    'SaaS Business': ['saas', 'subscription', 'mrr', 'arr', 'pricing', 'churn', 'billing', 'payments'],
    'Founder Stories': ['indie hacker', 'bootstrapped', 'solo founder', 'lessons learned', 'how we grew'],
};

const FOUNDER_KEYWORDS = [
    'startup', 'startups', 'founder', 'founders', 'funding', 'funding round', 'raises', 'raised',
    'seed round', 'series a', 'series b', 'series c', 'valuation', 'venture capital', 'vc firm',
    'investor', 'investors', 'revenue', 'pricing', 'monetization', 'acquisition', 'acquires',
    'ipo', 'profit', 'arr', 'mrr', 'go to market'
];
const AI_KEYWORDS = ['llm', 'rag', 'agent', 'agents', 'model', 'models', 'inference', 'gpu', 'training', 'fine-tun', 'transformer', 'embedding', 'vector', 'pytorch', 'tensorflow'];

// Enable custom fields so we can get the full article content
const parser = new Parser({
    customFields: {
        item: [
            ['content:encoded', 'contentEncoded'],
            ['media:content', 'mediaContent', { keepArray: true }],
            ['media:thumbnail', 'mediaThumbnail'],
            ['dc:creator', 'creator']
        ]
    }
});

// Clean HTML and preserve paragraph breaks
const clean = (h = '') => h
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
const norm = t => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/* Stable id — same URL always produces the same id across runs */
function hashId(url) {
    return 'a' + crypto.createHash('sha256').update(url).digest('hex').slice(0, 12);
}

function canon(url) {
    try {
        const u = new URL(url);
        ['utm_source', 'utm_medium', 'utm_campaign', 'ref', 'fbclid', 'gclid', 'mc_cid', 'mc_eid', 'igshid']
            .forEach(p => u.searchParams.delete(p));
        return u.toString();
    } catch { return url; }
}

/** Parse feed dates safely: Date.parse() does not understand some RFC-822 variants (e.g. "GMT+0000"). */
function parseDate(value, fallback = new Date()) {
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? fallback : value;
    const raw = String(value || '').trim();
    if (!raw) return fallback;
    let d = new Date(raw);
    if (Number.isNaN(d.getTime())) d = new Date(raw.replace(/\b(GMT|UTC)([+-]\d{4})/i, '$2'));
    if (Number.isNaN(d.getTime())) d = new Date(raw.replace(/\b(GMT|UTC)\b/i, ''));
    return Number.isNaN(d.getTime()) ? fallback : d;
}
const parseDateIso = (value) => parseDate(value).toISOString();

/** ISO-8601 timestamp in IST (+05:30), e.g. 2026-01-10T01:30:00.000+05:30 */
function isoWithOffset(date = new Date()) {
    const ist = new Date(date.getTime() + 5.5 * 3600 * 1000);
    return ist.toISOString().replace('Z', '+05:30');
}

/* ---------- Fetchers ---------- */
async function rss(s) {
    try {
        const f = await Promise.race([
            parser.parseURL(s.url),
            timeoutPromise(FETCH_TIMEOUT_MS)
        ]);
        return (f.items || []).slice(0, 15).map(i => {
            const rawContent = i.contentEncoded || i.content || i.contentSnippet || '';

            let imageUrl = null;
            if (i.enclosure && i.enclosure.url) imageUrl = i.enclosure.url;
            else if (i.mediaContent && i.mediaContent[0] && i.mediaContent[0].$) imageUrl = i.mediaContent[0].$.url;
            else if (i.mediaThumbnail && i.mediaThumbnail.$) imageUrl = i.mediaThumbnail.$.url;
            else if (rawContent) {
                const match = rawContent.match(/<img[^>]+src=["']([^"']+)["']/i);
                if (match) imageUrl = match[1];
            }
            if (imageUrl) {
                try { imageUrl = new URL(imageUrl, i.link || s.url).toString(); }
                catch { imageUrl = null; }
            }
            if (imageUrl && !/^https?:\/\//i.test(imageUrl)) imageUrl = null;

            return {
                title: i.title || '', summary: clean(rawContent),
                url: canon(i.link || ''), publishedAt: parseDateIso(i.isoDate || i.pubDate),
                source: s.name, category: s.category, trusted: s.trusted, image: imageUrl, audience: s.audience
            };
        });
    } catch (e) { console.warn(`RSS ${s.name}: ${e.message}`); return []; }
}
async function hn(s) {
    try {
        const r = await fetchWithTimeout(`https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(s.query)}&tags=story&numericFilters=points>${s.minPoints || 50}&hitsPerPage=15`);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = await r.json();
        return (d.hits || []).map(h => ({
            title: h.title || '', summary: `${h.points} points · ${h.num_comments || 0} comments`,
            url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
            publishedAt: parseDateIso(h.created_at),
            source: s.name, category: 'General AI', trusted: false, audience: s.audience
        }));
    } catch (e) { console.warn(`HN: ${e.message}`); return []; }
}
async function devto(s) {
    try {
        const r = await fetchWithTimeout(`https://dev.to/api/articles?tag=${encodeURIComponent(s.tag)}&per_page=${s.perPage || 15}`);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = await r.json();
        return d.map(a => ({
            title: a.title || '', summary: clean(a.description || ''),
            url: canon(a.url || ''), publishedAt: parseDateIso(a.published_at),
            source: s.name, category: 'AI Frameworks', trusted: false, audience: s.audience
        }));
    } catch (e) { console.warn(`Dev.to: ${e.message}`); return []; }
}
async function gnews(s) {
    try {
        const f = await Promise.race([
            parser.parseURL(`https://news.google.com/rss/search?q=${encodeURIComponent(s.query)}&hl=en-IN&gl=IN&ceid=IN:en`),
            timeoutPromise(FETCH_TIMEOUT_MS)
        ]);
        return (f.items || []).slice(0, 10).map(i => ({
            title: i.title || '', summary: clean(i.contentSnippet || i.content || ''),
            url: canon(i.link || ''), publishedAt: parseDateIso(i.isoDate || i.pubDate),
            source: s.name, category: 'General AI', trusted: false, audience: s.audience
        }));
    } catch (e) { console.warn(`GNews ${s.name}: ${e.message}`); return []; }
}

async function fetchAll(sources) {
    const out = [];
    for (const s of sources) {
        let items = [];
        if (s.type === 'rss') items = await rss(s);
        else if (s.type === 'hn') items = await hn(s);
        else if (s.type === 'devto') items = await devto(s);
        else if (s.type === 'gnews') items = await gnews(s);
        out.push(...items);
        await new Promise(r => setTimeout(r, 300));
    }
    return out;
}

/* --- REAL GITHUB TRENDING FETCHER --- */
async function fetchGitHubTrending() {
    try {
        const headers = { 'User-Agent': 'AI-Engineer-Pulse' };
        if (process.env.GH_TOKEN) headers.Authorization = `Bearer ${process.env.GH_TOKEN}`;

        const r = await fetchWithTimeout(`https://api.github.com/search/repositories?q=topic:artificial-intelligence+stars:>500&sort=stars&order=desc&per_page=6`, { headers });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const data = await r.json();
        return (data.items || []).map(repo => ({
            name: repo.full_name,
            description: repo.description || 'No description provided.',
            stars: repo.stargazers_count,
            forks: repo.forks_count,
            language: repo.language || 'Unknown',
            url: repo.html_url
        }));
    } catch (e) {
        console.warn(`GitHub Trending: ${e.message}`);
        return [];
    }
}

/* --- REAL JOB RADAR FETCHER --- */
async function fetchJobs() {
    try {
        const r = await fetchWithTimeout(`https://remoteok.com/api`, {
            headers: { 'User-Agent': 'AI-Engineer-Pulse', 'Accept': 'application/json' }
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const data = await r.json();
        const jobs = (Array.isArray(data) ? data : []).filter(j => {
            if (!j.position) return false;
            const pos = j.position.toLowerCase();
            return /\b(ai|ml|llm|machine learning|deep learning|data scien|mlops|artificial intelligence)\b/.test(pos);
        }).slice(0, 5);

        return jobs.map(job => ({
            title: job.position,
            company: job.company,
            location: job.location || 'Remote',
            salary: job.salary_min && job.salary_max ? `$${Math.round(job.salary_min / 1000)}k - $${Math.round(job.salary_max / 1000)}k` : 'Competitive',
            url: job.url || job.apply_url || ''
        })).filter(j => j.url);
    } catch (e) {
        console.warn(`Jobs: ${e.message}`);
        return [];
    }
}

/* ---------- Scoring & categorisation ---------- */
const escapeRx = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Word-boundary matcher. Keywords ending in a letter are treated as word stems
// (fine-tun → fine-tuning, pre-train → pre-training); everything else gets
// strict `\b` on both sides.
const wordMatch = (text, kw) => {
    const escaped = escapeRx(kw);
    return new RegExp(`\\b${escaped}(?:s|es|ed|ing|er|ers|ion|ions)?\\b`, 'i').test(text);
};

function detectCat(text, fallback) {
    let best = { cat: fallback || 'General AI', hits: 0 };
    for (const [cat, kws] of Object.entries(KEYWORDS)) {
        const h = kws.filter(k => wordMatch(text, k)).length;
        if (h > best.hits) best = { cat, hits: h };
    }
    return best.cat;
}
function score(a) {
    let s = 0;
    const t = a.title || '', d = a.summary || '';
    for (const kws of Object.values(KEYWORDS)) {
        for (const k of kws) {
            if (wordMatch(t, k)) s += 5;
            if (wordMatch(d, k)) s += 2;
        }
    }
    if (a.trusted) s += 2;
    if (a.category && a.category !== 'General AI') s += 2;
    return s;
}

/**
 * Decide who an article is for. Returns 'founder', 'ai_engineer' or 'all'.
 * Rules:
 *  - Founder sources are 'founder' unless the copy is clearly technical (→ 'all').
 *  - Engineer sources become 'all' when the copy is clearly business/funding news.
 *  - Everything else keeps the source's audience.
 */
function assignAudience(item, _kind = 'news', text = '') {
    const body = String(text || `${item.title || ''} ${item.summary || ''}`);
    const isFounderCopy = FOUNDER_KEYWORDS.some(k => wordMatch(body, k));
    const isAiCopy = AI_KEYWORDS.some(k => wordMatch(body, k));
    if (item.audience === 'founder') {
        return isAiCopy && !isFounderCopy ? 'all' : 'founder';
    }
    if (item.audience === 'ai_engineer') {
        return isFounderCopy && !isAiCopy ? 'all' : 'ai_engineer';
    }
    return item.audience || 'ai_engineer';
}

/**
 * Build the final article record from a raw fetched item. Returns null when the item
 * is unusable (missing title/url, unparseable date, implausible timestamp) or scores 0.
 */
function buildArticle(raw, now = new Date(), opts = {}) {
    if (!raw) return null;
    const url = canon(String(raw.url || '').trim());
    const title = String(raw.title || '').trim();
    if (!url || !title) return null;
    if (!/^https?:\/\//i.test(url)) return null;

    const published = parseDate(raw.publishedAt, null);
    if (!published) return null;
    const publishedMs = published.getTime();
    const nowMs = now.getTime();
    const lookahead = 24 * 3600 * 1000;
    const windowMs = opts.freshWindowMs ?? FRESH_WINDOW_MS;
    if (publishedMs > nowMs + lookahead) return null;                 // clock-skew / bad feed data
    if (opts.requireFresh && publishedMs < nowMs - windowMs) return null;

    const category = detectCat(`${title} ${raw.summary || ''}`, raw.category);
    const audience = assignAudience(raw, 'news', `${title} ${raw.summary || ''}`);
    const enriched = { ...raw, title, url, publishedAt: published.toISOString(), category, audience };
    const rel = score(enriched);
    if (rel < 1) return null;

    return {
        ...enriched,
        summary: String(raw.summary || '').replace(/\s+/g, ' ').trim(),
        image: raw.image && /^https?:\/\//i.test(raw.image) ? raw.image : null,
        source: raw.source || 'Unknown',
        id: hashId(url),
        relevanceScore: rel,
        whyItMatters: WHY[category] || WHY['General AI'],
        addedAt: now.toISOString()
    };
}

/** Select the items that still need an AI summary (new, unattempted, top scored). */
function selectFreshForAi(items, limit = MAX_AI_SUMMARIES) {
    return (items || [])
        .filter(a => !a.insights && !a.insightsAttempted)
        .sort((x, y) => (y.relevanceScore || 0) - (x.relevanceScore || 0))
        .slice(0, limit);
}

const WHY = {
    'LLM Engineering': 'Directly affects how LLM-powered products are built and shipped.',
    'RAG': 'Relevant to retrieval-augmented generation accuracy and latency.',
    'AI Agents': 'Impacts agent orchestration, tool use, and reliability.',
    'Model Training': 'Influences training cost, quality, and adaptation strategy.',
    'Inference': 'Affects serving cost, throughput, and latency.',
    'AI Infrastructure': 'Impacts hardware, scaling, and deployment decisions.',
    'MLOps': 'Relevant to deployment, monitoring, and evaluation workflows.',
    'Multimodal AI': 'Expands what AI systems can perceive and generate.',
    'AI Security': 'Critical for safe, production-grade AI systems.',
    'AI Frameworks': 'Affects tooling choices and developer productivity.',
    'Research': 'New research that may shape upcoming engineering practices.',
    'Startups': 'Useful signal for founders building AI products.',
    'Funding': 'Shows where capital is flowing in the AI market.',
    'SaaS Business': 'Relevant to pricing, growth and monetisation decisions.',
    'Founder Stories': 'Practical lessons from operators building in the open.',
    'General AI': 'Broadly relevant context for AI engineering decisions.',
};

/* ---------- Custom Fallback Summarizer ---------- */
function fallbackSummarizer(text) {
    if (!text) return "No details available.";
    let cleanText = String(text).replace(/\.\.\.$/, '').trim();
    const sentences = cleanText.match(/[^.!?]+[.!?]+/g) || [cleanText];
    if (sentences.length <= 3) return cleanText;

    const stopWords = new Set(['the', 'and', 'a', 'to', 'of', 'in', 'i', 'is', 'that', 'it', 'on', 'you', 'this', 'for', 'but', 'with', 'are', 'have', 'be', 'at', 'or', 'as', 'was', 'so', 'if', 'out', 'not']);
    const words = cleanText.toLowerCase().match(/\b\w+\b/g) || [];
    const freq = {};
    words.forEach(w => { if (!stopWords.has(w) && w.length > 2) freq[w] = (freq[w] || 0) + 1; });

    const scored = sentences.map(s => {
        const sWords = s.toLowerCase().match(/\b\w+\b/g) || [];
        let score = 0;
        sWords.forEach(w => { if (freq[w]) score += freq[w]; });
        return { sentence: s.trim(), score: score / (sWords.length || 1) };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 4).map(s => s.sentence).join(' ');
}

/**
 * Offline "founder lens": reframe the most commercially relevant sentences of the
 * source text as business takeaways. Used only when no AI client is available so
 * that engineer and founder summaries are not byte-identical copies.
 */
const BIZ_HINTS = [
    'cost', 'pricing', 'revenue', 'market', 'customer', 'customers', 'enterprise',
    'funding', 'startup', 'latency', 'deploy', 'deployment', 'production', 'scale',
    'efficien', 'cheaper', 'faster', 'risk', 'compliance', 'regulation', 'competitive',
    'adoption', 'roi', 'profit', 'moat'
];
function founderLensSummary(text) {
    const base = fallbackSummarizer(text);
    const sentences = String(base || '').match(/[^.!?]+[.!?]+/g) || [base];
    const ranked = sentences
        .map(sn => ({ sn: sn.trim(), hits: BIZ_HINTS.filter(h => sn.toLowerCase().includes(h)).length }))
        .filter(x => x.sn)
        .sort((a, b) => b.hits - a.hits);
    const picked = ranked.slice(0, 2).map(x => x.sn).join(' ');
    return picked || base;
}

const GENERIC_POINT = 'No additional sourced detail is available.';

function toPoint(value) {
    if (value == null) return '';
    if (Array.isArray(value)) return value.map(toPoint).filter(Boolean).join(' ').trim();
    if (typeof value === 'object') return toPoint(value.text ?? value.summary ?? value.value ?? '');
    return String(value).replace(/\s+/g, ' ').trim();
}

function threeSummaryPoints(value, fallback = '') {
    let points;
    if (Array.isArray(value)) {
        points = value.map(toPoint).filter(Boolean);
    } else {
        const raw = toPoint(value) || toPoint(fallback);
        points = raw
            .split(/[\r\n]+|(?<=[.!?])\s+(?=[A-Z0-9"'“])/)
            .map(p => p.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
            .filter(Boolean);
    }
    if (!points.length) {
        const fb = toPoint(fallback);
        points = fb ? [fb] : [];
    }
    if (!points.length) points = [GENERIC_POINT];
    if (points.length > 3) points = [...points.slice(0, 2), points.slice(2).join(' ')];
    while (points.length < 3) points.push(GENERIC_POINT);
    return points.slice(0, 3).map(p => (p.length > 400 ? p.slice(0, 397).trimEnd() + '…' : p));
}

/* ---------- AI summaries (GitHub Models) ---------- */
async function aiSummary(client, a) {
    const safeSummary = (a.summary || '').replace(/\.\.\.$/, '').slice(0, 1500);
    const TRANSIENT_CODES = new Set([
        'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNREFUSED',
        'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'EPIPE'
    ]);
    try {
        const r = await client.chat.completions.create({
            model: 'gpt-4o-mini',
            response_format: { type: "json_object" },
            messages: [{
                role: 'system', content: 'You are an expert tech analyst. Output ONLY valid JSON.'
            }, {
                role: 'user', content:
                    `Analyze this AI news for two personas: AI Engineer and Founder. Output a JSON object with these exact keys:
                    "engineerSummary" (an array of exactly 3 concise, distinct bullet point strings about technical impact),
                    "founderSummary" (an array of exactly 3 concise, distinct bullet point strings about business impact),
                    "whatHappened" (Write a highly detailed, comprehensive summary of the core news. It MUST be at least 100 words long. Do NOT cut it short),
                    "whatChanged" (1 short sentence),
                    "techDetails" (1 short sentence on models/tools),
                    "businessImpact" (1 short sentence on market),
                    "learn" (1 short sentence on what skills to learn),
                    "action" (1 short sentence on next steps).

                    Title: ${a.title}
                    Source: ${a.source}
                    Excerpt: ${safeSummary}`
            }],
            max_tokens: 1200, temperature: 0.3,
        });
        let content = r.choices[0].message.content.trim();
        // Some models wrap JSON in code fences despite json_object mode.
        content = content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
        const result = JSON.parse(content);
        if (!result || typeof result !== 'object') throw new SyntaxError('Empty AI result');
        // Sanitise every field so the front-end always receives strings / 3-string arrays.
        const s = (v) => toPoint(v).slice(0, 1500);
        return {
            whatHappened: s(result.whatHappened) || fallbackSummarizer(safeSummary),
            engineerSummary: threeSummaryPoints(result.engineerSummary, safeSummary),
            founderSummary: threeSummaryPoints(result.founderSummary, safeSummary),
            whatChanged: s(result.whatChanged),
            techDetails: s(result.techDetails),
            businessImpact: s(result.businessImpact),
            learn: s(result.learn),
            action: s(result.action)
        };
    } catch (err) {
        console.warn(`AI Error for "${a.title}":`, err.message);
        // Throw on transient errors (network, rate limit, server down) so we don't permanently skip
        if (
            (typeof err.status === 'number' && (err.status >= 500 || err.status === 408 || err.status === 429)) ||
            TRANSIENT_CODES.has(err.code) ||
            (err instanceof SyntaxError)
        ) {
            throw err;
        }
        return null; // Permanent failure (e.g., content policy, bad JSON)
    }
}

async function enrich(list, client = null) {
    if (!client) {
        return (list || []).map(a => {
            const localSum = fallbackSummarizer(a.summary);
            return {
                ...a,
                insights: {
                    ...(a.insights || {}),
                    whatHappened: toPoint(a.insights?.whatHappened) || localSum,
                    engineerSummary: threeSummaryPoints(a.insights?.engineerSummary || localSum, a.summary || a.title),
                    founderSummary: threeSummaryPoints(a.insights?.founderSummary || founderLensSummary(a.summary || a.title), a.summary || a.title)
                },
                insightsAttempted: a.insightsAttempted || false
            };
        });
    }
    const map = new Map();
    for (const a of list) {
        try {
            const res = await aiSummary(client, a);
            map.set(a.id, res);
            console.log(res === null
                ? `AI ⊘ ${a.title.slice(0, 50)} (permanent failure — skipped)`
                : `AI ✓ ${a.title.slice(0, 50)}`);
        } catch (e) {
            console.warn(`AI ✗ ${a.title.slice(0, 40)}: ${e.message} (will retry next run)`);
        }
        if (list.length > 1) await new Promise(r => setTimeout(r, AI_DELAY_MS));
    }
    return list.map(a => {
        const wasAttempted = map.has(a.id) && map.get(a.id) !== null;
        const fresh = map.get(a.id) ?? null;
        let finalInsights = fresh || a.insights || null;

        if (!finalInsights) {
            const localSum = fallbackSummarizer(a.summary);
            finalInsights = {
                whatHappened: localSum,
                engineerSummary: threeSummaryPoints(localSum, a.title),
                founderSummary: threeSummaryPoints(founderLensSummary(a.summary || a.title), a.title)
            };
        } else {
            finalInsights = {
                ...finalInsights,
                engineerSummary: threeSummaryPoints(finalInsights.engineerSummary, a.summary || a.title),
                founderSummary: threeSummaryPoints(finalInsights.founderSummary, a.summary || a.title)
            };
        }

        return {
            ...a,
            insights: finalInsights,
            insightsAttempted: a.insightsAttempted || wasAttempted
        };
    });
}

/* ---------- Archive cleanup ---------- */
async function pruneArchive(now) {
    const cutoff = now.getTime() - RETENTION_MS;
    let files = [];
    try { files = await fs.readdir(ARCHIVE_DIR); } catch { return; }
    for (const f of files) {
        const m = f.match(/^(\d{4}-\d{2}-\d{2})\.json$/);
        if (!m) continue;                                   // keep daily-news.json etc.
        const fileDate = new Date(m[1] + 'T00:00:00Z').getTime();
        if (fileDate < cutoff) {
            await fs.unlink(path.join(ARCHIVE_DIR, f));
            console.log(`🗑  deleted archive ${f}`);
        }
    }
}

/* ---------- MAIN ---------- */
async function main() {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.mkdir(ARCHIVE_DIR, { recursive: true });

    const now = new Date();
    const freshCutoff = now.getTime() - FRESH_WINDOW_MS;
    const retainCutoff = now.getTime() - RETENTION_MS;

    /* 1. Load existing articles (up to 7 days) */
    let existing = [];
    let existingObj = {};
    try {
        existingObj = JSON.parse(await fs.readFile(NEWS_FILE, 'utf8'));
        existing = Array.isArray(existingObj.articles) ? existingObj.articles : [];
    } catch { /* first run */ }
    // Drop expired/malformed records before deduplication. Otherwise an expired
    // copy can suppress a newly published article with the same URL or title.
    const retainedUrls = new Set();
    const retainedTitles = new Set();
    existing = existing.filter(a => {
        if (!a || typeof a !== 'object' || !a.url || !a.title) return false;
        const published = parseDate(a.publishedAt, null);
        if (!published) return false;
        const t = published.getTime();
        if (t < retainCutoff || t > now.getTime() + 24 * 3600 * 1000) return false;
        const url = canon(a.url);
        const title = norm(a.title);
        if (retainedUrls.has(url) || retainedTitles.has(title)) return false;
        retainedUrls.add(url);
        retainedTitles.add(title);
        return true;
    });
    console.log(`Loaded existing: ${existing.length}`);

    /* 2. Fetch sources */
    const { sources } = JSON.parse(await fs.readFile(SOURCES_FILE, 'utf8'));
    console.log(`Fetching ${sources.length} sources…`);
    const raw = await fetchAll(sources);
    console.log(`Fetched ${raw.length} raw items`);

    /* 3+4. Keep fresh items, score, categorise, dedupe */
    const seenUrl = new Set(existing.map(a => a.url ? canon(a.url) : ''));
    const seenTitle = new Set(existing.map(a => a.title ? norm(a.title) : ''));
    let freshScored = [];
    let rejected = 0;
    for (const a of raw) {
        if (!a.url || !a.title) { rejected++; continue; }
        const u = canon(a.url), t = norm(a.title);
        if (seenUrl.has(u) || seenTitle.has(t)) continue;

        const article = buildArticle(a, now, { requireFresh: true, freshWindowMs: FRESH_WINDOW_MS });
        if (!article) { rejected++; continue; }

        seenUrl.add(u); seenTitle.add(t);
        freshScored.push(article);
    }
    freshScored = freshScored.sort((a, b) => b.relevanceScore - a.relevanceScore).slice(0, MAX_ARTICLES);
    console.log(`Fresh (last 24h): ${freshScored.length} kept · ${rejected} rejected`);

    /* 5. Merge with existing, existing wins for already-summarised items */
    const byId = new Map();
    for (const a of existing) byId.set(a.id, a);
    let newCount = 0;
    for (const a of freshScored) {
        if (!byId.has(a.id)) newCount++;
        const prev = byId.get(a.id);
        byId.set(a.id, { ...(prev || {}), ...a, addedAt: prev?.addedAt ?? a.addedAt });
    }

    /* 6. PRUNE anything older than 7 days */
    const nowMs = now.getTime();
    const kept = [];
    let pruned = 0;
    for (const a of byId.values()) {
        const pub = new Date(a.publishedAt).getTime();
        if (pub >= retainCutoff && pub <= nowMs + 24 * 3600 * 1000) kept.push(a);
        else pruned++;
    }
    console.log(`Merged: ${kept.length} kept · ${newCount} new · ${pruned} pruned (>7d)`);

    /* 7. AI-summarise NEW items only (top by score) — skip entirely if no token */
    const hasAiToken = !!process.env.GH_TOKEN;
    let finalArticles = kept;
    if (hasAiToken) {
        const client = new OpenAI({ baseURL: 'https://models.github.ai/inference', apiKey: process.env.GH_TOKEN });
        const newItems = selectFreshForAi(kept, MAX_AI_SUMMARIES);
        if (newItems.length) {
            const summarised = await enrich(newItems, client);
            const summarisedMap = new Map(summarised.map(a => [a.id, a]));
            finalArticles = kept.map(a => summarisedMap.get(a.id) || a);
            const aiDone = finalArticles.filter(a => a.insights && a.insightsAttempted).length;
            console.log(`AI summaries attempted: ${newItems.length} · total with insights: ${aiDone}`);
        }
    }

    /* 8. Sort, cap total to keep JSON small */
    finalArticles.sort((a, b) =>
        b.relevanceScore - a.relevanceScore ||
        new Date(b.publishedAt) - new Date(a.publishedAt)
    );
    if (finalArticles.length > 150) finalArticles.length = 150;

    // Fetch the new features
    console.log('Fetching GitHub Trending...');
    const githubTrending = await fetchGitHubTrending();
    console.log('Fetching Jobs...');
    const jobs = await fetchJobs();

    const payload = {
        generatedAt: isoWithOffset(now),
        retentionDays: 7,
        totalStories: finalArticles.length,
        newToday: finalArticles.filter(a => new Date(a.addedAt || a.publishedAt).getTime() >= freshCutoff).length,
        articles: finalArticles,
        githubTrending: githubTrending.length ? githubTrending : (existingObj.githubTrending || []),
        jobs: jobs.length ? jobs : (existingObj.jobs || [])
    };

    /* 9. Write news.json + today's archive (atomic to prevent corruption) */
    const tempNewsFile = NEWS_FILE + '.tmp';
    await fs.writeFile(tempNewsFile, JSON.stringify(payload, null, 2));
    await fs.rename(tempNewsFile, NEWS_FILE);

    const archiveName = `${isoWithOffset(now).slice(0, 10)}.json`;
    const tempArchiveFile = path.join(ARCHIVE_DIR, archiveName + '.tmp');
    await fs.writeFile(tempArchiveFile, JSON.stringify(payload, null, 2));
    await fs.rename(tempArchiveFile, path.join(ARCHIVE_DIR, archiveName));

    /* 10. Delete archive files older than 7 days */
    await pruneArchive(now);

    console.log(`✓ Wrote ${finalArticles.length} articles (${newCount} new this run)`);
}

/* ---------- Entrypoint ---------- */
const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectRun) {
    if (process.env.COLLECT_DRY_RUN === '1') {
        console.log('Dry run: skipping collection.');
    } else {
        main().catch(e => { console.error(e); process.exit(1); });
    }
}

export {
    canon, hashId, clean, norm, wordMatch, detectCat, score,
    fallbackSummarizer, threeSummaryPoints, assignAudience, parseDate, parseDateIso, isoWithOffset,
    buildArticle, selectFreshForAi, enrich, founderLensSummary, KEYWORDS, FOUNDER_KEYWORDS
};
