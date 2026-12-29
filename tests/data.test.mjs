// Data-integrity tests: validate data/news.json and sources.json against the app's contract.
import { describe, test, assert, equal, loadCore, readJson, list, run } from './helpers.mjs';

const C = loadCore();
const news = readJson('data/news.json');
const sources = readJson('data/sources.json');
const archiveFiles = list('data/archive').filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f));

describe('data/news.json — top-level contract', () => {
    test('required keys exist with correct types', () => {
        assert(typeof news.generatedAt === 'string' && news.generatedAt.trim(), 'generatedAt');
        assert(typeof news.retentionDays === 'number' && news.retentionDays > 0, 'retentionDays');
        assert(typeof news.totalStories === 'number', 'totalStories');
        assert(typeof news.newToday === 'number', 'newToday');
        assert(Array.isArray(news.articles), 'articles must be an array');
        assert(Array.isArray(news.githubTrending), 'githubTrending must be an array');
        assert(Array.isArray(news.jobs), 'jobs must be an array');
    });

    test('generatedAt is a valid date', () => {
        assert(Number.isFinite(Date.parse(news.generatedAt)), 'generatedAt must parse');
    });

    test('totalStories matches the article count', () => {
        equal(news.totalStories, news.articles.length, 'totalStories');
    });

    test('newToday is a plausible non-negative number', () => {
        assert(Number.isInteger(news.newToday) && news.newToday >= 0, 'newToday');
        assert(news.newToday <= news.articles.length, 'newToday <= total');
    });

    test('retentionDays matches the documented 7-day window', () => {
        equal(news.retentionDays, 7);
    });
});

describe('data/news.json — articles', () => {
    test('every article satisfies the required contract', () => {
        const bad = news.articles.filter(a => !C.isValidArticle(a));
        equal(bad.length, 0, `malformed articles: ${bad.map(a => a && a.id).slice(0, 5)}`);
    });

    test('every article has a parseable publishedAt', () => {
        const bad = news.articles.filter(a => !Number.isFinite(Date.parse(a.publishedAt)));
        equal(bad.length, 0, `bad dates: ${bad.map(a => a.id).slice(0, 5)}`);
    });

    test('ids are unique', () => {
        const ids = news.articles.map(a => a.id);
        equal(new Set(ids).size, ids.length, 'duplicate ids');
    });

    test('URLs and images are http(s)', () => {
        const bad = news.articles.filter(a => !/^https?:\/\//i.test(String(a.url)) || (a.image && !/^https?:\/\//i.test(String(a.image))));
        equal(bad.length, 0, `unsafe urls: ${bad.map(a => a.id).slice(0, 5)}`);
    });

    test('every article has non-empty title and summary', () => {
        const bad = news.articles.filter(a => !String(a.title || '').trim() || !String(a.summary || '').trim());
        equal(bad.length, 0, `empty content: ${bad.map(a => a.id).slice(0, 5)}`);
    });

    test('genre/audience is a known value', () => {
        const allowed = new Set(['ai_engineer', 'founder', 'all']);
        const bad = news.articles.filter(a => a.audience && !allowed.has(a.audience));
        equal(bad.length, 0, `unknown audiences: ${bad.map(a => a.audience).slice(0, 5)}`);
    });

    test('insights, when present, never crash the summary renderer', () => {
        // Regression test: Briefing crashed with “.replace is not a function” on array insights.
        for (const a of news.articles) {
            const ins = a.insights;
            if (!ins) continue;
            for (const key of ['engineerSummary', 'founderSummary', 'whatHappened']) {
                const pts = C.summaryPoints(ins[key], a.summary || a.title);
                assert(Array.isArray(pts) && pts.length === 3, `summaryPoints(${key}) for ${a.id}`);
            }
            assert(typeof C.insightText(ins.engineerSummary).length === 'number', 'insightText');
        }
    });

    test('insights shape is consistent (arrays for bullet summaries)', () => {
        const withInsights = news.articles.filter(a => a.insights);
        assert(withInsights.length > 0, 'expected some articles with insights');
        // Summary fields must be string or array, never a random object
        const bad = withInsights.filter(a =>
            a.insights.engineerSummary != null &&
            !Array.isArray(a.insights.engineerSummary) &&
            typeof a.insights.engineerSummary !== 'string');
        equal(bad.length, 0, 'summaries must be string|string[]');
    });

    test('dates are not wildly in the future', () => {
        const now = Date.now();
        const bad = news.articles.filter(a => Date.parse(a.publishedAt) > now + 48 * 3600 * 1000);
        equal(bad.length, 0, `future-dated: ${bad.map(a => a.id).slice(0, 5)}`);
    });

    test('article timestamps fall inside the retention window relative to generatedAt', () => {
        const gen = Date.parse(news.generatedAt);
        const windowMs = (news.retentionDays || 7) * 24 * 3600 * 1000 + 24 * 3600 * 1000;
        const bad = news.articles.filter(a => gen - Date.parse(a.publishedAt) > windowMs);
        equal(bad.length, 0, `expired articles present: ${bad.map(a => a.id).slice(0, 5)}`);
    });
});

describe('data/news.json — githubTrending & jobs', () => {
    test('github repos have the fields the UI renders', () => {
        for (const r of news.githubTrending) {
            assert(typeof r.name === 'string' && r.name.trim(), 'repo name');
            assert(typeof r.url === 'string' && /^https?:\/\//.test(r.url), `repo url: ${r.name}`);
            assert(Number.isFinite(Number(r.stars)) && Number.isFinite(Number(r.forks)), `repo stats: ${r.name}`);
        }
    });

    test('jobs have the fields the UI renders', () => {
        for (const j of news.jobs) {
            assert(typeof j.title === 'string' && j.title.trim(), 'job title');
            assert(typeof j.company === 'string', 'job company');
            assert(typeof j.url === 'string' && /^https?:\/\//.test(j.url), `job url: ${j.title}`);
        }
    });
});

describe('data/archive', () => {
    test('there is at least one daily archive', () => {
        assert(archiveFiles.length > 0, 'expected archive files');
    });

    test('every archive is valid JSON with the same top-level shape', () => {
        for (const f of archiveFiles) {
            const d = readJson(`data/archive/${f}`);
            assert(Array.isArray(d.articles), `${f}: articles`);
            assert(Number.isFinite(Date.parse(d.generatedAt)), `${f}: generatedAt`);
        }
    });
});

describe('data/sources.json', () => {
    test('has a sources array', () => {
        assert(Array.isArray(sources.sources) && sources.sources.length > 0, 'sources');
    });

    test('every source has type/name/audience', () => {
        for (const s of sources.sources) {
            assert(['rss', 'hn', 'devto', 'gnews'].includes(s.type), `source type: ${s.type}`);
            assert(typeof s.name === 'string' && s.name.trim(), 'source name');
            assert(['ai_engineer', 'founder', 'all'].includes(s.audience), `source audience: ${s.name}`);
            if (s.type === 'rss') assert(typeof s.url === 'string' && /^https?:\/\//.test(s.url), `source url: ${s.name}`);
            if (s.type === 'gnews') assert(typeof s.query === 'string' && s.query.trim(), `source query: ${s.name}`);
            if (s.type === 'hn') assert(typeof s.query === 'string' && s.query.trim(), `source query: ${s.name}`);
            if (s.type === 'devto') assert(typeof s.tag === 'string' && s.tag.trim(), `source tag: ${s.name}`);
        }
    });

    test('at least one founder source is configured (founder persona depends on it)', () => {
        const founderSources = sources.sources.filter(s => s.audience === 'founder');
        assert(founderSources.length > 0, 'no founder sources configured');
    });

    test('every source category is a known category (or will default to General AI)', () => {
        for (const s of sources.sources) {
            if (!s.category) continue;
            // Not fatal — unknown categories simply fall back — but keep the contract visible.
            assert(typeof s.category === 'string' && s.category.trim().length > 0, `empty category: ${s.name}`);
        }
    });
});

await run();
