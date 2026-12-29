// Regression tests for scripts/collect-news.mjs (run without network via a dry-run export mode).
import { describe, test, assert, equal, run } from './helpers.mjs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers.mjs';

const mod = await import(pathToFileURL(path.join(ROOT, 'scripts/collect-news.mjs')).href + '?dry=1');
const {
    canon, hashId, clean, norm, wordMatch, detectCat, score,
    fallbackSummarizer, threeSummaryPoints, assignAudience, isoWithOffset, buildArticle, selectFreshForAi,
    founderLensSummary, KEYWORDS
} = mod;

describe('collect-news helpers', () => {
    test('canon() strips tracking params and keeps the URL stable', () => {
        equal(canon('https://x.com/post?utm_source=a&utm_medium=b&id=3&fbclid=z'), 'https://x.com/post?id=3');
    });
    test('canon() tolerates invalid URLs', () => {
        equal(canon('not a url'), 'not a url');
    });
    test('hashId() is stable and prefixed', () => {
        const a = hashId('https://x.com/a'), b = hashId('https://x.com/a'), c = hashId('https://x.com/b');
        equal(a, b);
        assert(a !== c, 'different URLs → different ids');
        assert(/^a[0-9a-f]{12}$/.test(a), `shape: ${a}`);
    });
    test('clean() strips HTML, CDATA and keeps paragraph breaks', () => {
        const out = clean('<![CDATA[<p>Hello <b>world</b></p><p>Second<br/>line</p>]]>');
        assert(!/[<>]/.test(out), 'no tags left');
        assert(out.includes('Hello world'), 'text kept');
        assert(out.includes('\n'), 'breaks kept');
    });
    test('norm() lowercases and strips punctuation', () => {
        equal(norm('Hello, World! 2026'), 'hello world 2026');
    });
    test('wordMatch() matches stems but not substrings', () => {
        assert(wordMatch('fine-tuning models', 'fine-tun'), 'stem match');
        assert(wordMatch('pre-training run', 'pre-train'), 'stem match');
        assert(!wordMatch('scraper', 'rap'), 'no substring match');
        assert(!wordMatch('dragons', 'rag'), 'no substring match');
        assert(wordMatch('RAG pipelines', 'rag'), 'word match');
    });
    test('detectCat() picks the strongest keyword category', () => {
        equal(detectCat('New RAG pipeline with vector database and embedding search', 'General AI'), 'RAG');
        equal(detectCat('OpenAI releases new LLM transformer model', 'General AI'), 'LLM Engineering');
    });
    test('detectCat() falls back to the source category', () => {
        equal(detectCat('completely unrelated text qwerty', 'AI Frameworks'), 'AI Frameworks');
    });
    test('score() rewards trusted sources and keywords', () => {
        const s1 = score({ title: 'LLM agents', summary: '', trusted: true, category: 'AI Agents' });
        const s2 = score({ title: 'unrelated', summary: '', trusted: false, category: 'General AI' });
        assert(s1 > s2, `${s1} should be > ${s2}`);
    });
});

describe('fallbackSummarizer / threeSummaryPoints', () => {
    test('returns short text unchanged (minus trailing ellipsis)', () => {
        equal(fallbackSummarizer('Just one sentence...'), 'Just one sentence');
    });
    test('handles empty input', () => {
        assert(typeof fallbackSummarizer('') === 'string');
        assert(fallbackSummarizer('').length > 0);
    });
    test('threeSummaryPoints always returns 3 points', () => {
        for (const input of ['', null, 'one', ['a'], ['a', 'b', 'c', 'd'], { text: 'obj' }]) {
            const out = threeSummaryPoints(input, 'fallback');
            assert(Array.isArray(out) && out.length === 3, `input ${JSON.stringify(input)}`);
        }
    });
    test('threeSummaryPoints maps each point through String()', () => {
        const out = threeSummaryPoints([1, 2, 3]);
        equal(out, ['1', '2', '3']);
    });
    test('founderLensSummary is safe for empty input', () => {
        assert(typeof founderLensSummary('') === 'string');
        assert(founderLensSummary('').length > 0);
    });
    test('founderLensSummary prefers the commercially relevant sentence', () => {
        const text = 'We propose a new attention kernel. The company said inference cost falls 40% and enterprise customers can deploy cheaper.';
        const out = founderLensSummary(text);
        assert(/cost|enterprise|customers|cheaper/i.test(out), `business lens: ${out}`);
    });
    test('founderLensSummary does not return empty for single-sentence input', () => {
        equal(founderLensSummary('Just one sentence.').length > 0, true);
    });
});

describe('audience assignment', () => {
    test('founder sources map to founder', () => {
        equal(assignAudience({ audience: 'founder' }, 'news'), 'founder');
    });
    test('engineer sources map to ai_engineer for news', () => {
        equal(assignAudience({ audience: 'ai_engineer' }, 'news'), 'ai_engineer');
    });
    test('founder keywords promote engineer items to "all"', () => {
        equal(assignAudience({ audience: 'ai_engineer' }, 'news', 'Startup raises $50M Series B funding round'), 'all');
    });
    test('AI keywords keep engineer items as ai_engineer', () => {
        equal(assignAudience({ audience: 'ai_engineer' }, 'news', 'New LLM inference engine'), 'ai_engineer');
    });
    test('founder feed items that are clearly technical are visible to both', () => {
        equal(assignAudience({ audience: 'founder' }, 'news', 'How we built a RAG pipeline with vector database'), 'all');
    });
});

describe('article construction', () => {
    const now = new Date('2026-01-10T00:00:00Z');
    test('buildArticle returns a contract-valid article', () => {
        const a = buildArticle({
            title: 'OpenAI ships new LLM',
            summary: 'A great summary about transformers and inference.',
            url: 'https://example.com/post?utm_source=x',
            publishedAt: '2026-01-09T10:00:00Z',
            source: 'OpenAI News', category: 'LLM Engineering', trusted: true, audience: 'ai_engineer'
        }, now);
        assert(a && a.id && a.title && a.url && a.publishedAt, 'required fields');
        equal(a.url, 'https://example.com/post');
        assert(a.relevanceScore > 0, 'scored');
        assert(a.whyItMatters, 'whyItMatters');
        assert(a.audience === 'ai_engineer', 'audience');
    });
    test('buildArticle returns null for items without url/title', () => {
        equal(buildArticle({ title: '', url: '', summary: '', publishedAt: now.toISOString() }, now), null);
        equal(buildArticle({ title: 'x', url: '', summary: '', publishedAt: now.toISOString() }, now), null);
    });
    test('buildArticle rejects future-dated items (>24h)', () => {
        const future = new Date(now.getTime() + 48 * 3600 * 1000).toISOString();
        equal(buildArticle({ title: 'Future', url: 'https://x.com/f', summary: 'llm', publishedAt: future }, now), null);
    });
});

describe('AI selection + output format', () => {
    test('selectFreshForAi only picks new, unattempted items and caps the batch', () => {
        const items = [
            { id: '1', relevanceScore: 5, insightsAttempted: false },
            { id: '2', relevanceScore: 9, insights: { whatHappened: 'x' }, insightsAttempted: true },
            { id: '3', relevanceScore: 7 },
            { id: '4', relevanceScore: 1 }
        ];
        const picked = selectFreshForAi(items, 2);
        equal(picked.map(a => a.id), ['3', '1']);
    });
    test('isoWithOffset produces an ISO string with the +05:30 offset', () => {
        const out = isoWithOffset(new Date('2026-01-09T20:00:00Z'));
        equal(out, '2026-01-10T01:30:00.000+05:30');
    });
});

describe('keyword config sanity', () => {
    test('every category has a keyword list', () => {
        for (const [cat, kws] of Object.entries(KEYWORDS)) {
            assert(Array.isArray(kws) && kws.length > 0, cat);
        }
    });
});

await run();
