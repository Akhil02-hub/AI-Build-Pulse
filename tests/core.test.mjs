// Unit tests for core.js — the shared pure helpers.
import { describe, test, assert, equal, loadCore, run } from './helpers.mjs';

const C = loadCore();

describe('esc()', () => {
    test('escapes HTML metacharacters', () => {
        equal(C.esc('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
    });
    test('handles null/undefined', () => {
        equal(C.esc(null), '');
        equal(C.esc(undefined), '');
    });
    test('escapes single quotes', () => {
        equal(C.esc("it's"), 'it&#39;s');
    });
});

describe('safeUrl()', () => {
    test('allows http and https', () => {
        equal(C.safeUrl('https://example.com/a'), 'https://example.com/a');
        equal(C.safeUrl('http://example.com'), 'http://example.com');
    });
    test('blocks javascript: and data: URLs', () => {
        equal(C.safeUrl('javascript:alert(1)'), '');
        equal(C.safeUrl('JavaScript:alert(1)'), '');
        equal(C.safeUrl('data:text/html;base64,PHNjcmlwdD4='), '');
        equal(C.safeUrl(' vbscript:msgbox(1)'), '');
    });
    test('upgrades protocol-relative URLs', () => {
        equal(C.safeUrl('//cdn.example.com/x.png'), 'https://cdn.example.com/x.png');
    });
    test('handles empty input', () => {
        equal(C.safeUrl(''), '');
        equal(C.safeUrl(null), '');
    });
});

describe('summaryPoints()', () => {
    test('accepts an array of strings', () => {
        equal(C.summaryPoints(['one', 'two', 'three']), ['one', 'two', 'three']);
    });
    test('accepts an array of objects (no crash)', () => {
        const out = C.summaryPoints([{ text: 'alpha' }, { text: 'beta' }]);
        equal(out[0], 'alpha');
        equal(out[1], 'beta');
        equal(out.length, 3);
    });
    test('accepts a plain object without throwing (.replace crash regression)', () => {
        const out = C.summaryPoints({ foo: 'bar' }, 'fallback text');
        assert(Array.isArray(out) && out.length === 3, 'returns 3 points');
        equal(out[0], 'fallback text');
    });
    test('accepts an object with a text field', () => {
        equal(C.summaryPoints({ text: 'only point' })[0], 'only point');
    });
    test('splits sentences and keeps exactly 3 points', () => {
        const out = C.summaryPoints('First sentence here. Second sentence here. Third sentence here. Fourth sentence here.');
        equal(out.length, 3);
        equal(out[0], 'First sentence here.');
        assert(out[2].includes('Third') && out[2].includes('Fourth'), 'collapses tail into third point');
    });
    test('never returns more than 3 points for long arrays', () => {
        const out = C.summaryPoints(['a', 'b', 'c', 'd', 'e']);
        equal(out.length, 3);
    });
    test('pads short input to 3 points', () => {
        const out = C.summaryPoints('Only one.');
        equal(out.length, 3);
        equal(out[1], C.GENERIC_POINT);
    });
    test('returns 3 points for null/empty input', () => {
        const out = C.summaryPoints(null);
        equal(out.length, 3);
        equal(out[0], C.GENERIC_POINT);
    });
    test('strips list bullets and numbering', () => {
        equal(C.summaryPoints(['- dash', '• bullet', '1. numbered']), ['dash', 'bullet', 'numbered']);
    });
    test('never throws on deeply nested arrays', () => {
        const out = C.summaryPoints([['nested'], 'b']);
        equal(out[0], 'nested');
    });
});

describe('insightText()', () => {
    test('flattens arrays', () => equal(C.insightText(['a', 'b']), 'a b'));
    test('reads object .text', () => equal(C.insightText({ text: 'hello' }), 'hello'));
    test('reads object .summary', () => equal(C.insightText({ summary: 'hello' }), 'hello'));
    test('returns empty string for null', () => equal(C.insightText(null), ''));
    test('collapses whitespace', () => equal(C.insightText('  a   b  \n c '), 'a b c'));
});

describe('highlightKeywords()', () => {
    test('highlights known keywords', () => {
        const out = C.highlightKeywords('OpenAI shipped GPT-4o with RAG');
        assert(out.includes('<strong class="kw">OpenAI</strong>'));
        assert(out.includes('<strong class="kw">GPT-4o</strong>'));
        assert(out.includes('<strong class="kw">RAG</strong>'));
    });
    test('escapes HTML before highlighting', () => {
        const out = C.highlightKeywords('<script>alert("LLM")</script>');
        assert(!out.includes('<script>'), 'script tag must be escaped');
        assert(out.includes('&lt;script&gt;'));
    });
    test('handles empty input', () => equal(C.highlightKeywords(''), ''));
    test('does not highlight inside words', () => {
        const out = C.highlightKeywords('drag and raglan');
        assert(!out.includes('<strong'), 'no partial-word highlight');
    });
});

describe('persona rules', () => {
    test('founder articles are hidden from engineers', () => {
        equal(C.visibleForPersona({ audience: 'founder' }, 'engineer'), false);
        equal(C.visibleForPersona({ audience: 'founder' }, 'founder'), true);
    });
    test('engineer articles without a founder take are hidden from founders', () => {
        equal(C.visibleForPersona({ audience: 'ai_engineer' }, 'founder'), false);
        equal(C.visibleForPersona({ audience: 'ai_engineer' }, 'engineer'), true);
    });
    test('engineer articles that ship a founder summary are visible to founders', () => {
        const a = { audience: 'ai_engineer', insights: { founderSummary: ['worth it', 'why', 'how'] } };
        equal(C.visibleForPersona(a, 'founder'), true);
        equal(C.visibleForPersona(a, 'engineer'), true);
    });
    test('empty founder summaries do not leak engineer-only stories', () => {
        equal(C.visibleForPersona({ audience: 'ai_engineer', insights: { founderSummary: [] } }, 'founder'), false);
        equal(C.visibleForPersona({ audience: 'ai_engineer', insights: { founderSummary: ['  '] } }, 'founder'), false);
    });
    test('founder stories with an engineer summary are visible to engineers', () => {
        const a = { audience: 'founder', insights: { engineerSummary: 'the take' } };
        equal(C.visibleForPersona(a, 'engineer'), true);
        equal(C.visibleForPersona({ audience: 'founder' }, 'engineer'), false);
    });
    test('audience all / missing is visible to everyone', () => {
        equal(C.visibleForPersona({ audience: 'all' }, 'founder'), true);
        equal(C.visibleForPersona({}, 'founder'), true);
        equal(C.visibleForPersona(null, 'engineer'), true);
    });
    test('unknown audience values fail open', () => {
        equal(C.visibleForPersona({ audience: 'weird' }, 'founder'), true);
    });
    test('case-insensitive audience', () => {
        equal(C.visibleForPersona({ audience: 'FOUNDER' }, 'founder'), true);
    });
    test('founder view relaxes when no founder stories exist', () => {
        const list = [{ id: '1', audience: 'ai_engineer' }, { id: '2', audience: 'ai_engineer' }];
        const res = C.personaFilter(list, 'founder');
        equal(res.items.length, 2);
        equal(res.relaxed, true);
    });
    test('founder view is strict when founder stories exist', () => {
        const list = [{ id: '1', audience: 'ai_engineer' }, { id: '2', audience: 'founder' }];
        const res = C.personaFilter(list, 'founder');
        equal(res.items.map(a => a.id), ['2']);
        equal(res.relaxed, false);
    });
    test('engineer view never relaxes', () => {
        const list = [{ id: '1', audience: 'founder' }];
        const res = C.personaFilter(list, 'engineer');
        equal(res.items.length, 0);
        equal(res.relaxed, false);
    });
});

describe('normalizeArticles()', () => {
    const valid = { id: 'a1', title: ' T ', url: 'https://x.com', publishedAt: '2026-01-01T00:00:00Z', summary: 's' };
    test('keeps valid articles and trims fields', () => {
        const out = C.normalizeArticles({ articles: [valid] });
        equal(out.length, 1);
        equal(out[0].title, 'T');
        equal(out[0].source, 'Unknown');
        equal(out[0].category, 'General AI');
    });
    test('drops malformed rows', () => {
        const out = C.normalizeArticles({
            articles: [
                null,
                'string',
                { id: 'x' },
                { ...valid, id: 'a2', url: '' },
                { ...valid, id: 'a3', publishedAt: 'not-a-date' },
                { ...valid, id: 'a4', title: '   ' }
            ]
        });
        equal(out.length, 0);
    });
    test('deduplicates by id', () => {
        const out = C.normalizeArticles({ articles: [valid, { ...valid, title: 'dup' }] });
        equal(out.length, 1);
    });
    test('sanitises unsafe image URLs', () => {
        const out = C.normalizeArticles({ articles: [{ ...valid, image: 'javascript:alert(1)' }] });
        equal(out[0].image, '');
    });
    test('handles non-array/garbage payloads', () => {
        equal(C.normalizeArticles(null).length, 0);
        equal(C.normalizeArticles({ articles: 'nope' }).length, 0);
        equal(C.normalizeArticles({}).length, 0);
    });
});

describe('freshness + staleness', () => {
    const now = Date.UTC(2026, 0, 10, 12, 0, 0);
    test('fresh articles score 99', () => {
        equal(C.freshnessScore(new Date(now - 1000).toISOString(), now), 99);
    });
    test('older articles score lower but never below 60', () => {
        const s = C.freshnessScore(new Date(now - 5 * 24 * C.HOUR).toISOString(), now);
        equal(s, 60);
    });
    test('invalid date → null', () => equal(C.freshnessScore('nope', now), null));
    test('future dates clamp to 99', () => {
        equal(C.freshnessScore(new Date(now + 60 * 60 * 1000).toISOString(), now), 99);
    });
    test('staleness flags data older than the retention window', () => {
        const old = C.staleness(new Date(now - 8 * C.DAY).toISOString(), now);
        equal(old.stale, true);
        const fresh = C.staleness(new Date(now - 4 * C.DAY).toISOString(), now);
        equal(fresh.stale, false);
    });
    test('staleness handles unknown dates', () => {
        equal(C.staleness('garbage', now).unknown, true);
    });
});

describe('routing', () => {
    test('root path is today and needs a rewrite', () => {
        equal(C.routeFromPath('/'), { view: 'today', needsRewrite: true });
    });
    test('known routes resolve', () => {
        for (const [p, v] of Object.entries(C.ROUTES)) {
            equal(C.routeFromPath(p), { view: v, needsRewrite: false }, p);
        }
    });
    test('trailing slash tolerated', () => {
        equal(C.routeFromPath('/today/'), { view: 'today', needsRewrite: false });
    });
    test('unknown route → null (404)', () => {
        equal(C.routeFromPath('/does-not-exist'), null);
        equal(C.routeFromPath('/briefy'), null);
    });
    test('base path detection for sub-path deployments', () => {
        equal(C.detectBasePath('/AI-Build-Pulse/today', C.ROUTES, 'AI-Build-Pulse'), '/AI-Build-Pulse');
        equal(C.detectBasePath('/AI-Build-Pulse', C.ROUTES, 'AI-Build-Pulse'), '/AI-Build-Pulse');
        equal(C.detectBasePath('/AI-Build-Pulse/article', C.ROUTES, 'AI-Build-Pulse'), '/AI-Build-Pulse');
    });
    test('base path is empty on root deployments', () => {
        equal(C.detectBasePath('/today'), '');
        equal(C.detectBasePath('/'), '');
        equal(C.detectBasePath('/article'), '');
    });
    test('unknown single segment is not mistaken for a base', () => {
        equal(C.detectBasePath('/pricing'), '');
        equal(C.detectBasePath('/404.html'), '');
    });
    test('routeFromPath strips the base path', () => {
        equal(C.routeFromPath('/AI-Build-Pulse/weekly', '/AI-Build-Pulse'), { view: 'weekly', needsRewrite: false });
        equal(C.routeFromPath('/AI-Build-Pulse', '/AI-Build-Pulse'), { view: 'today', needsRewrite: true });
    });
});

describe('search', () => {
    const arts = [
        { id: '1', title: 'OpenAI launches new model', summary: 'gpt', insights: { engineerSummary: ['fast'] }, publishedAt: '2026-01-02T00:00:00Z' },
        { id: '2', title: 'RAG pipelines explained', summary: 'retrieval', publishedAt: '2026-01-01T00:00:00Z' },
        { id: '3', title: 'OpenAI and RAG together', summary: '', publishedAt: '2026-01-03T00:00:00Z' }
    ];
    test('matches keywords across title and array insights', () => {
        equal(C.searchArticles('fast', arts).map(a => a.id), ['1']);
    });
    test('prefers articles matching all words', () => {
        equal(C.searchArticles('openai rag', arts)[0].id, '3');
    });
    test('drops stop words', () => {
        equal(C.tokenize('what is the latest news about agents'), ['agents']);
    });
    test('empty query returns nothing', () => {
        equal(C.searchArticles('the and for', arts), []);
        equal(C.searchArticles('', arts), []);
    });
});

describe('formatting', () => {
    test('readingMinutes never returns 0', () => {
        equal(C.readingMinutes({}), 1);
        equal(C.readingMinutes(null), 1);
    });
    test('localDateKey formats YYYY-MM-DD', () => {
        assert(/^\d{4}-\d{2}-\d{2}$/.test(C.localDateKey('2026-01-01T12:00:00Z')));
        equal(C.localDateKey('nope'), '');
    });
    test('formatDate tolerates invalid input', () => {
        equal(C.formatDate('nope'), 'Unknown date');
    });
});

describe('fuzzyMatch / markMatch (command palette)', () => {
    test('exact substring beats everything', () => {
        assert(C.fuzzyScore('radar', 'Technology Radar') > C.fuzzyScore('radr', 'Technology Radar'));
    });
    test('substring scoring favours word boundaries', () => {
        assert(C.fuzzyScore('trend', 'Trends') > C.fuzzyScore('trend', 'Extrended'));
    });
    test('returns matched indices for contiguous hits', () => {
        const m = C.fuzzyMatch('radar', 'Technology Radar');
        assert(m && m.indices.length === 5, 'five indices');
    });
    test('short queries require a real substring (no letter soup)', () => {
        equal(C.fuzzyMatch('rag', 'A Survey of Reading'), null);
        assert(C.fuzzyMatch('rag', 'RAG pipelines') !== null);
    });
    test('scattered single-letter hits are rejected', () => {
        equal(C.fuzzyMatch('abcd', 'A big cat danced'), null);
    });
    test('markMatch escapes html and wraps hits', () => {
        const out = C.markMatch('rag', '<b>RAG</b>');
        assert(out.includes('<mark>') && out.includes('&lt;b&gt;'), out);
    });
    test('fuzzyScore is 0 for no match', () => equal(C.fuzzyScore('zzz', 'abc'), 0));
});

describe('taste profile + For-you ranking', () => {
    const arts = [
        { id: '1', title: 'Attention is all you need', summary: 'transformer architecture', category: 'LLM Engineering', publishedAt: '2026-01-05T00:00:00Z', relevanceScore: 20 },
        { id: '2', title: 'RAG with vector databases', summary: 'retrieval augmented generation', category: 'RAG', publishedAt: '2026-01-04T00:00:00Z', relevanceScore: 40 },
        { id: '3', title: 'GPU cluster scheduling', summary: 'inference serving', category: 'AI Infrastructure', publishedAt: '2026-01-03T00:00:00Z', relevanceScore: 10 }
    ];
    test('signalTokens drops boilerplate and short words', () => {
        const t = C.signalTokens('The model with new results shows that attention works');
        assert(t.includes('attention'), 'keeps content words');
        assert(!t.includes('the') && !t.includes('model') && !t.includes('with'), 'drops filler');
    });
    test('tasteProfile counts categories and keywords', () => {
        const p = C.tasteProfile([arts[1]]);
        equal(p.size, 1);
        equal(p.categories.RAG, 1);
        assert(p.keywords.vector >= 1, 'keyword recorded');
    });
    test('personalScore is higher for the category the reader prefers', () => {
        const prof = C.tasteProfile([arts[1], arts[1]]);
        const now = Date.parse('2026-01-05T00:00:00Z');
        assert(C.personalScore(arts[1], prof, now) > C.personalScore(arts[2], prof, now), 'RAG item beats infrastructure');
    });
    test('rankForYou returns newest first when there is no history', () => {
        const ranked = C.rankForYou(arts, []);
        equal(ranked.map(a => a.id), ['1', '2', '3']);
    });
    test('rankForYou lifts matching stories and attaches _signal', () => {
        const ranked = C.rankForYou(arts, [arts[1]]);
        equal(ranked[0].id, '2');
        assert(typeof ranked[0]._signal === 'number' && ranked[0]._signal > 0, 'signal attached');
    });
    test('rankForYou does not mutate the input list', () => {
        const copy = arts.slice();
        C.rankForYou(arts, [arts[1]]);
        equal(arts.map(a => a.id), copy.map(a => a.id));
    });
});

describe('clusterStories', () => {
    const arts = [
        { id: 'a', title: 'Bayesian optimisation for hyperparameters', summary: 'we study bayesian optimisation', category: 'Research', publishedAt: '2026-01-05T00:00:00Z' },
        { id: 'b', title: 'A frequentist look at Bayesian optimisation', summary: 'bayesian optimisation convergence', category: 'Research', publishedAt: '2026-01-04T00:00:00Z' },
        { id: 'c', title: 'Vector database latency', summary: 'serving vector search', category: 'RAG', publishedAt: '2026-01-03T00:00:00Z' }
    ];
    test('groups similar stories and skips singletons', () => {
        const cl = C.clusterStories(arts, { threshold: 0.1 });
        assert(cl.length >= 1, 'a cluster exists');
        assert(cl[0].articles.length >= 2, 'cluster has members');
    });
    test('never returns clusters below minSize', () => {
        const cl = C.clusterStories(arts, { minSize: 2 });
        for (const c of cl) assert(c.articles.length >= 2, 'min size');
    });
    test('handles empty and garbage input', () => {
        equal(C.clusterStories([]).length, 0);
        equal(C.clusterStories(null).length, 0);
    });
    test('requires a shared title word (no summary-only pairings)', () => {
        const two = [
            { id: 'x', title: 'Learning with Erasures', summary: 'sample complexity of statistical lower bound algorithm dimension' },
            { id: 'y', title: 'Settling the query complexity', summary: 'sample complexity of statistical lower bound algorithm dimension' }
        ];
        equal(C.clusterStories(two, { threshold: 0.05 }).length, 0);
    });
    test('biggest thread first, ties alphabetical and stable across calls', () => {
        const cl = C.clusterStories(arts, { threshold: 0.1 });
        const again = C.clusterStories(arts, { threshold: 0.1 });
        equal(cl.map(c => c.label), again.map(c => c.label));
    });
    test('jaccard is symmetric and bounded', () => {
        equal(C.jaccard(['a', 'b'], ['b', 'a']), C.jaccard(['b', 'a'], ['a', 'b']));
        equal(C.jaccard([], ['a']), 0);
        equal(C.jaccard(['a'], ['a']), 1);
    });
});

describe('readingStats', () => {
    const arts = [
        { id: '1', title: 'One', summary: 'word '.repeat(200), category: 'RAG', publishedAt: '2026-01-05T00:00:00Z' },
        { id: '2', title: 'Two', summary: 'word '.repeat(400), category: 'RAG', publishedAt: '2026-01-04T00:00:00Z' },
        { id: '3', title: 'Three', summary: 'word '.repeat(200), category: 'Research', publishedAt: '2026-01-03T00:00:00Z' }
    ];
    const byId = Object.fromEntries(arts.map(a => [a.id, a]));
    const now = Date.parse('2026-01-05T12:00:00Z');
    test('empty history → zeroed shape', () => {
        const st = C.readingStats({}, byId, now);
        equal(st.read, 0);
        equal(st.streak, 0);
        equal(st.last7.length, 7);
    });
    test('counts reads, minutes and top category', () => {
        const st = C.readingStats({ '1': '2026-01-05T10:00:00Z', '2': '2026-01-04T10:00:00Z', '3': '2026-01-03T10:00:00Z' }, byId, now);
        equal(st.read, 3);
        assert(st.minutes >= 3, `minutes=${st.minutes}`);
        equal(st.topCategory, 'RAG');
    });
    test('computes a consecutive-day streak', () => {
        const st = C.readingStats({ '1': '2026-01-05T10:00:00Z', '2': '2026-01-04T10:00:00Z', '3': '2026-01-03T10:00:00Z' }, byId, now);
        equal(st.streak, 3);
    });
    test('ignores entries for unknown article ids', () => {
        const st = C.readingStats({ ghost: '2026-01-05T10:00:00Z' }, byId, now);
        equal(st.read, 1);
        equal(st.minutes, 0);
    });
    test('last7 returns seven labelled days', () => {
        const st = C.readingStats({}, byId, now);
        equal(st.last7.length, 7);
        assert(st.last7.every(d => /^[A-Z][a-z]{2}$/.test(d.label)), 'weekday labels');
    });
});

await run();
