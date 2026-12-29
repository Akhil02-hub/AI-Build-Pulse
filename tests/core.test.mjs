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

await run();
