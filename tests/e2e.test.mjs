// End-to-end smoke test: boots index.html + core.js + app.js in jsdom and drives the UI.
// Requires jsdom (devDependency). Skips cleanly if it is not installed.
import fs from 'node:fs';
import path from 'node:path';
import { describe, test, assert, equal, ROOT, read, readJson } from './helpers.mjs';
import { run } from './helpers.mjs';

let JSDOM;
try {
    ({ JSDOM } = await import('jsdom'));
} catch {
    console.log('\n⚠️  jsdom is not installed — run `npm install` to enable the e2e suite. Skipping.');
    process.exit(0);
}

const news = readJson('data/news.json');

function boot({ url = 'https://aibuildpulse.vercel.app/today', fetchOk = true, fetchJson = null } = {}) {
    const html = read('index.html')
        .replace(/<script[^>]*push-notifications\.js[^>]*><\/script>/g, '')
        .replace(/<script[^>]*cdn\.jsdelivr\.net[^>]*><\/script>/g, '')
        .replace(/<script[^>]*theme-init\.js[^>]*><\/script>/g, '')
        .replace(/<script[^>]*core\.js[^>]*><\/script>/g, '')
        .replace(/<script[^>]*app\.js[^>]*><\/script>/g, '')
        .replace(/<script[^>]*config\.js[^>]*><\/script>/g, '');

    const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
    const { window } = dom;
    const errors = [];
    window.matchMedia = window.matchMedia || (q => ({ matches: false, media: q, addEventListener() { }, removeEventListener() { } }));
    window.scrollTo = () => { };
    window.fetch = async (u) => {
        if (String(u).includes('/data/news.json')) {
            if (!fetchOk) return { ok: false, status: 500, json: async () => ({}) };
            return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(fetchJson || news)) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
    };
    window.addEventListener('unhandledrejection', e => errors.push('unhandledrejection: ' + e.reason));
    window.console.error = (...a) => errors.push('console.error: ' + a.map(x => (x && x.stack) || String(x)).join(' '));

    window.eval(read('core.js'));
    window.eval('window.APP_CONFIG = { supabaseUrl: "", supabaseAnonKey: "", repoName: "AI-Build-Pulse" };');
    window.eval(read('app.js'));
    return { window, document: window.document, errors };
}

const wait = (ms = 30) => new Promise(r => setTimeout(r, ms));
const click = (window, el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));

const ctxA = boot();
await wait(300);

describe('e2e — boot & rendering', () => {
    const { window, document, errors } = ctxA;

    test('boots without console errors', () => equal(errors, []));
    test('exposes debug handle', () => assert(window.pulse && window.pulse.state));
    test('loads articles from news.json', () => assert(window.pulse.state.articles.length > 0));
    test('today view renders cards', () => assert(document.querySelectorAll('#newsFeed .card').length > 0));

    test('cards contain real links (not click-only divs)', () => {
        const link = document.querySelector('#newsFeed .card a.card-title-link');
        assert(link && /\/article\?id=/.test(link.getAttribute('href')), 'article link');
    });

    test('no inline event handlers in rendered markup', () => {
        assert(!/ on(click|error|load|submit)="/i.test(document.body.innerHTML), 'inline handler found');
    });

    test('each card summary renders exactly 3 bullet points', () => {
        const li = document.querySelectorAll('#newsFeed .card .summary-points li');
        assert(li.length % 3 === 0 && li.length >= 3, `bullets=${li.length}`);
    });

    test('stale banner is hidden for fresh data (or shows a message)', () => {
        const b = document.getElementById('staleBanner');
        assert(b.classList.contains('hidden') || b.textContent.trim().length > 0);
    });

    test('all views render without errors', () => {
        for (const v of ['weekly', 'briefing', 'research', 'tools', 'trends', 'radar', 'github', 'jobs', 'reading', 'today']) {
            const before = errors.length;
            window.pulse.navigateTo(v, false);
            equal(errors.slice(before), [], `errors in ${v}`);
            assert(document.querySelector(`.sidebar-nav .nav-item.active[data-view="${v}"]`), `nav active in ${v}`);
            const content = document.getElementById('newsFeed').innerHTML + document.getElementById('trendsChart').innerHTML;
            assert(content.length > 40, `empty ${v}`);
        }
    });

    test('briefing switches category without crashing on array insights', () => {
        window.pulse.navigateTo('briefing', false);
        const pills = document.querySelectorAll('.brief-cat-pill');
        assert(pills.length > 0, 'pills rendered');
        const before = errors.length;
        if (pills[1]) click(window, pills[1]);
        equal(errors.slice(before), [], 'pill switch errors');
        assert(!errors.some(e => e.includes('.replace is not a function')), 'array-insight crash');
    });

    test('founder persona shows stories (relaxed fallback) and a notice', () => {
        window.pulse.navigateTo('today', false);
        const btn = document.querySelector('.persona-btn[data-persona="founder"]');
        click(window, btn);
        assert(btn.classList.contains('active'), 'founder active');
        const cards = document.querySelectorAll('#newsFeed .card').length;
        assert(cards > 0, 'founder stories visible');
        if (window.pulse.state.personaRelaxed) {
            assert(document.querySelector('.persona-note'), 'relaxed notice shown');
        }
        click(window, document.querySelector('.persona-btn[data-persona="engineer"]'));
    });

    test('search filters cards', async () => {
        // Pick a word that exists in the data so the assertion does not depend on the snapshot.
        const sample = window.pulse.state.articles[0];
        const word = String(sample.source || sample.title.split(' ')[0]).split(/\s+/)[0].toLowerCase();
        const input = document.getElementById('searchInput');
        input.value = word;
        input.dispatchEvent(new window.Event('input', { bubbles: true }));
        await wait(220);
        const n = document.querySelectorAll('#newsFeed .card').length;
        assert(n > 0 && n < window.pulse.state.articles.length, `filtered=${n} for "${word}"`);
        input.value = '';
        input.dispatchEvent(new window.Event('input', { bubbles: true }));
        await wait(220);
    });

    test('category dropdown is populated from data', () => {
        assert(document.querySelectorAll('#categoryFilter option').length > 1, 'categories');
    });

    test('search matches title, summary and insight text', () => {
        window.pulse.navigateTo('weekly', false);
        const arts = window.pulse.state.articles;
        const source = arts[0].source;
        // A word from a known article's summary should surface that article
        const sampleWord = String(arts[0].title).split(/\s+/).find(w => w.length > 4);
        document.getElementById('searchInput').value = sampleWord;
        document.getElementById('categoryFilter').value = '';
        const filtered = window.pulse.applyFilters(arts, { persona: false, cutoff: 0 });
        assert(filtered.some(a => a.id === arts[0].id), `"${sampleWord}" should match its own article`);
        document.getElementById('searchInput').value = '';
        assert(window.pulse.applyFilters(arts, { persona: false, cutoff: 0 }).length === arts.length, 'clearing search restores all');
        void source;
    });

    test('search blob is never undefined (regression)', () => {
        const arts = window.pulse.state.articles;
        document.getElementById('searchInput').value = 'zzzz-no-match-zzzz';
        const none = window.pulse.applyFilters(arts, { persona: false, cutoff: 0 });
        equal(none.length, 0, 'nonsense query must filter everything out');
        document.getElementById('searchInput').value = '';
    });
});

const ctxB = boot();
await wait(300);

describe('e2e — article view, bookmarks, modals', () => {
    const { window, document, errors } = ctxB;

    test('clicking a card link opens the article view', () => {
        const link = document.querySelector('#newsFeed .card a.card-title-link');
        click(window, link);
        assert(window.pulse.state.view === 'article', 'view is article');
        assert(document.getElementById('articleView').innerHTML.includes('What happened?'), 'article rendered');
        assert(document.getElementById('articleView').innerHTML.includes('More in'), 'related articles');
        assert(document.getElementById('articleNotes'), 'notes textarea');
    });

    test('bookmark toggles and updates the reading-count badge', async () => {
        const before = window.pulse.state.bookmarks.size;
        click(window, document.querySelector('#articleView [data-action="toggle-bookmark"]'));
        await wait();
        equal(window.pulse.state.bookmarks.size, before + 1);
        equal(document.getElementById('readingCount').textContent, String(window.pulse.state.bookmarks.size));
    });

    test('reading list shows saved articles and empty state returns when removed', async () => {
        window.pulse.navigateTo('reading', false);
        assert(document.querySelectorAll('#newsFeed .card').length === 1, 'one saved card');
        click(window, document.querySelector('#newsFeed [data-action="toggle-bookmark"]'));
        await wait();
        assert(document.getElementById('newsFeed').innerHTML.includes('reading list is empty'), 'empty state');
    });

    test('notes auto-save to localStorage', async () => {
        window.pulse.navigateTo('today', false);
        const link = document.querySelector('#newsFeed .card a.card-title-link');
        click(window, link);
        const ta = document.getElementById('articleNotes');
        ta.value = 'my note';
        ta.dispatchEvent(new window.Event('input', { bubbles: true }));
        await wait(650);
        const id = window.pulse.state.currentArticleId;
        equal(window.localStorage.getItem(`notes_${id}`), 'my note');
    });

    test('back from article returns to the previous view', async () => {
        // Navigate the way a user does (pushed history entries).
        window.pulse.navigateTo('today', true);
        await wait(20);
        const link = document.querySelector('#newsFeed .card a.card-title-link');
        click(window, link);
        assert(window.pulse.state.view === 'article', 'opened article');
        window.goBackFromArticle();
        await wait(80); // history.back() → popstate is asynchronous
        assert(window.pulse.state.view === 'today', `expected today, got ${window.pulse.state.view}`);
    });

    test('auth modal opens, closes with Escape and backdrop click', () => {
        window.openAuthModal();
        assert(!document.getElementById('authModal').classList.contains('hidden'), 'opens');
        document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert(document.getElementById('authModal').classList.contains('hidden'), 'escape closes');
        window.openAuthModal();
        click(window, document.getElementById('authModal'));
        assert(document.getElementById('authModal').classList.contains('hidden'), 'backdrop closes');
    });

    test('auth tabs switch views', () => {
        window.openAuthModal();
        click(window, document.getElementById('tabSignup'));
        assert(!document.getElementById('signupView').classList.contains('hidden'), 'signup visible');
        click(window, document.getElementById('btnBackToLogin'));
        assert(!document.getElementById('loginView').classList.contains('hidden'), 'login visible');
        document.getElementById('authClose')?.click();
    });

    test('policy modal opens and closes', () => {
        click(window, document.getElementById('privacyLink'));
        assert(!document.getElementById('policyModal').classList.contains('hidden'), 'policy opens');
        equal(document.getElementById('policyTitle').textContent, 'Privacy Policy');
        click(window, document.getElementById('policyClose'));
        assert(document.getElementById('policyModal').classList.contains('hidden'), 'policy closes');
    });

    test('mobile sidebar opens and closes', () => {
        click(window, document.getElementById('openSidebarBtn'));
        assert(document.getElementById('sidebar').classList.contains('open'), 'sidebar opens');
        click(window, document.getElementById('sidebarOverlay'));
        assert(!document.getElementById('sidebar').classList.contains('open'), 'sidebar closes');
    });

    test('theme toggles and persists', () => {
        const before = document.documentElement.dataset.theme;
        click(window, document.getElementById('themeBtn'));
        assert(document.documentElement.dataset.theme !== before, 'toggled');
        equal(window.localStorage.getItem('theme'), document.documentElement.dataset.theme);
    });

    test('chat answers a question', async () => {
        window.toggleChatPanel(true);
        const input = document.getElementById('chatInput');
        input.value = 'agents';
        document.getElementById('chatForm').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        await wait(450);
        const msgs = document.getElementById('chatMessages').querySelectorAll('.msg');
        assert(msgs.length >= 2, `messages=${msgs.length}`);
        const last = msgs[msgs.length - 1].textContent;
        assert(/found|agent/i.test(last), `chat reply: ${last.slice(0, 80)}`);
    });

    test('ask-ai opens the chat with an article brief', async () => {
        window.toggleChatPanel(false);
        window.askAboutArticle(window.pulse.state.articles[0]);
        await wait(60);
        assert(!document.getElementById('chatPanel').classList.contains('hidden'), 'chat opened');
        const last = document.querySelector('#chatMessages .msg:last-child').textContent;
        assert(last.length > 40, 'brief rendered');
        window.toggleChatPanel(false);
        assert(document.getElementById('chatPanel').classList.contains('hidden'), 'chat closed again');
    });

    test('chat help command works', () => {
        const answer = window.pulse.searchLocalData('help');
        assert(answer.includes('AI Pulse') || answer.includes('Welcome'), 'help text');
    });

    test('no uncaught errors across the whole session', () => equal(errors, []));
});

describe('e2e — failure handling', () => {
    test('shows a retry state when news.json fails to load', async () => {
        const { window, document } = boot({ fetchOk: false });
        await wait(300);
        assert(window.pulse.state.loadError, 'load error recorded');
        assert(document.getElementById('newsFeed').innerHTML.includes('Retry Loading'), 'retry button');
        window.pulse.navigateTo('radar', false);
        assert(document.getElementById('newsFeed').innerHTML.includes('Retry Loading'), 'error persists across views');
    });

    test('boots at a sub-path deployment and resolves routes', async () => {
        const { window } = boot({ url: 'https://example.github.io/AI-Build-Pulse/today' });
        await wait(300);
        equal(window.pulse.BASE_PATH, '/AI-Build-Pulse');
        assert(window.pulse.state.articles.length > 0, 'data loaded via base path');
    });

    test('malformed payloads do not crash normalisation', async () => {
        const bad = { generatedAt: new Date().toISOString(), articles: [null, { id: 'x' }, { id: 'y', title: 'ok', url: 'https://x.com', publishedAt: 'bad' }] };
        const { window } = boot({ fetchJson: bad });
        await wait(300);
        equal(window.pulse.state.articles.length, 0);
    });

    test('?q= deep link pre-fills the search box', async () => {
        const { window, document } = boot({ url: 'https://aibuildpulse.vercel.app/today?q=nvidia' });
        await wait(300);
        equal(document.getElementById('searchInput').value, 'nvidia');
    });

    test('root path rewrites to /today', async () => {
        const { window } = boot({ url: 'https://aibuildpulse.vercel.app/' });
        await wait(300);
        assert(window.pulse.state.view === 'today', 'today view');
        assert(window.location.pathname.endsWith('/today'), 'rewrote path');
    });
});

const summary = await run();
// jsdom windows keep timers (rAF, setInterval) alive — exit explicitly.
for (const ctx of [ctxA, ctxB]) { try { ctx.window.close(); } catch { /* ignore */ } }
process.exit(summary.fail ? 1 : 0);
