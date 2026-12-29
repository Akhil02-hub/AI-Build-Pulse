/* ---------- State ---------- */
const Core = window.PulseCore;
const CFG = window.APP_CONFIG || {};

const sb = (() => {
    try {
        return (CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase)
            ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey) : null;
    } catch (e) {
        console.warn('Supabase init failed:', e);
        return null;
    }
})();
window.sb = sb; // Expose for push notifications

/* Storage helpers must exist before `state` is built (private mode can throw). */
function safeGet(k, fallback = null) { try { const v = localStorage.getItem(k); return v ?? fallback; } catch { return fallback; } }
function safeSet(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } }

const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const esc = Core.esc;
const safeUrl = Core.safeUrl;

const state = {
    news: null,
    articles: [],
    user: null,
    bookmarks: new Map(),
    view: 'today',
    persona: ['engineer', 'founder'].includes(safeGet('persona')) ? safeGet('persona') : 'engineer',
    currentArticleId: null,
    briefCategory: null,
    dateFilter: '',
    loadError: null,
    lastViewedArticle: null,
    personaRelaxed: false,
    sort: ['relevance', 'newest', 'foryou'].includes(safeGet('sort')) ? safeGet('sort') : 'newest',
    keyword: '',
    clusters: safeGet('clusters') !== 'false',
    cluster: null
};

/* ---------- Small helpers ---------- */
const fmtDate = iso => Core.formatDate(iso);
const summaryPoints = (value, fallback = '') => Core.summaryPoints(value, fallback);
const highlightKeywords = html => Core.highlightKeywords(html);
function summaryListHTML(value, fallback = '') {
    return `<ul class="summary-points">${summaryPoints(value, fallback).map(p => `<li>${highlightKeywords(p)}</li>`).join('')}</ul>`;
}
const insightText = Core.insightText;

/** True when the engineer and founder takes are genuinely different texts. */
function hasDistinctTakes(ins) {
    const a = insightText(ins && ins.engineerSummary).trim().toLowerCase();
    const b = insightText(ins && ins.founderSummary).trim().toLowerCase();
    return Boolean(a && b && a !== b);
}

/**
 * Label for the card's summary box. When the enrichment pipeline produced the same
 * text for both personas, calling it "For Founder" would be misleading — use a
 * neutral label instead.
 */
function takeLabel(ins, persona) {
    if (!hasDistinctTakes(ins)) return 'Key takeaways';
    return persona === 'engineer' ? 'For AI Engineer' : 'For Founder';
}

/**
 * "Tools & Releases" has no dedicated feed category in practice (the AI Frameworks
 * bucket is almost never assigned), which left the view permanently empty. Treat
 * tooling-adjacent categories plus release-flavoured headlines as a release feed.
 */
const TOOL_CATEGORIES = new Set(['AI Frameworks', 'AI Infrastructure', 'Inference', 'MLOps']);
const TOOL_TITLE_RX = /\b(release[sd]?|launch(?:es|ed)?|open[- ]sourc\w*|sdk|cli|toolkit|framework|library|introduc\w+|v\d+\.\d+|version \d)\b/i;
function isToolStory(a) {
    if (!a) return false;
    if (TOOL_CATEGORIES.has(a.category)) return true;
    return TOOL_TITLE_RX.test(String(a.title || ''));
}

/** Today's Overview shows the most recent day present in the feed; Weekly Overview shows the whole 7-day window. */
function latestDayKey(articles) {
    let max = '';
    for (const a of (articles || [])) {
        const k = Core.localDateKey(a.publishedAt);
        if (k && k > max) max = k;
    }
    return max;
}

/** Everything searchable about an article, as one lowercase string. */
function searchBlob(a) {
    const ins = a.insights || {};
    return [
        a.title, a.summary, a.source, a.category,
        insightText(ins.engineerSummary), insightText(ins.founderSummary),
        insightText(ins.whatHappened), ins.whatChanged, ins.techDetails,
        ins.businessImpact, ins.learn, ins.action
    ].join(' ').toLowerCase();
}

// Toast System
function toast(msg, type = 'info') {
    let container = document.getElementById('toastContainer');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toastContainer';
        container.setAttribute('role', 'status');
        container.setAttribute('aria-live', 'polite');
        container.style.cssText = 'position:fixed;bottom:96px;left:50%;transform:translateX(-50%);z-index:10000;display:flex;flex-direction:column;gap:10px;align-items:center;pointer-events:none;max-width:calc(100vw - 24px);';
        document.body.appendChild(container);
    }
    const t = document.createElement('div');
    t.textContent = msg;
    const border = type === 'error' ? '#ef4444' : type === 'success' ? '#10b981' : 'var(--border)';
    t.style.cssText = `background:var(--surface);color:var(--text);padding:10px 20px;border-radius:8px;box-shadow:var(--shadow-lg);border:1px solid ${border};font-size:0.9rem;opacity:0;transition:opacity 0.3s;`;
    container.appendChild(t);
    requestAnimationFrame(() => { t.style.opacity = '1'; });
    setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 300); }, 2800);
}

/* ---------- Theme ---------- */
function initTheme() {
    let rawTheme = null;
    try { rawTheme = localStorage.getItem('theme'); } catch (e) { }
    const saved = (rawTheme === 'dark' || rawTheme === 'light')
        ? rawTheme
        : (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.dataset.theme = saved;
    updateThemeIcon(saved);
    const themeBtn = $('#themeBtn');
    if (themeBtn) themeBtn.addEventListener('click', () => {
        const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
        document.documentElement.dataset.theme = t;
        safeSet('theme', t);
        updateThemeIcon(t);
    });
}
function updateThemeIcon(t) {
    const btn = $('#themeBtn');
    if (!btn) return;
    const label = t === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
    btn.innerHTML = t === 'dark'
        ? '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>'
        : '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line></svg>';
}

/* ---------- Navigation & Routing ---------- */
const routes = Core.ROUTES;
const BASE_PATH = Core.detectBasePath(window.location.pathname, routes, CFG.repoName || '');
const buildPath = p => BASE_PATH + p;

function getRouteFromPath() {
    const resolved = Core.routeFromPath(window.location.pathname, BASE_PATH, routes);
    if (!resolved) {
        // Unknown route → static 404 page. replace() so Back doesn't loop into the error page.
        try { window.location.replace(buildPath('/404.html')); } catch { window.location.href = buildPath('/404.html'); }
        return 'today';
    }
    if (resolved.needsRewrite) {
        safeReplaceState({ view: 'today' }, '', buildPath('/today'));
    }
    return resolved.view;
}

function safePushState(st, title, url) {
    try { history.pushState(st, title, url); } catch (e) { console.warn('History API blocked (APK mode)'); }
}
function safeReplaceState(st, title, url) {
    try { history.replaceState(st, title, url); } catch (e) { console.warn('History API blocked (APK mode)'); }
}

function currentFilterState() {
    return {
        search: $('#searchInput')?.value || '',
        category: $('#categoryFilter')?.value || '',
        date: $('#dateFilter')?.value || ''
    };
}

function navigateTo(view, push = true, articleId = null) {
    if (!Object.values(routes).includes(view)) view = 'today';
    let path = '/today';
    for (const [key, val] of Object.entries(routes)) {
        if (val === view) { path = key; break; }
    }
    if (view === 'article' && articleId) {
        path = `/article?id=${encodeURIComponent(articleId)}`;
    }

    if (push) {
        safePushState({ view, articleId, ...currentFilterState() }, '', buildPath(path));
    }
    state.view = view;
    state.currentArticleId = articleId;
    if (view !== 'today' && view !== 'weekly') state.cluster = null;

    if (push && view !== 'article') {
        if ($('#searchInput')) $('#searchInput').value = '';
        if ($('#categoryFilter')) $('#categoryFilter').value = '';
        if ($('#dateFilter')) $('#dateFilter').value = '';
        if ($('#clearSearchBtn')) $('#clearSearchBtn').classList.add('hidden');
    }

    $$('.sidebar-nav .nav-item').forEach(el => {
        el.classList.toggle('active', el.dataset.view === view);
        if (el.dataset.view === view) el.setAttribute('aria-current', 'page');
        else el.removeAttribute('aria-current');
    });

    updateHeader();
    renderFeed();

    // Fresh view starts at the top of the page.
    try { window.scrollTo(0, 0); } catch { /* ignore */ }
    closeSidebar();
}

function openSidebar() {
    $('#sidebar')?.classList.add('open');
    const overlay = $('#sidebarOverlay');
    if (overlay) { overlay.classList.remove('hidden'); overlay.classList.add('active'); }
    $('#openSidebarBtn')?.setAttribute('aria-expanded', 'true');
    // Move focus to the first nav item for keyboard users.
    setTimeout(() => $('#sidebar .nav-item')?.focus(), 50);
}

window.closeSidebar = function () {
    const sidebar = $('#sidebar');
    const wasOpen = sidebar?.classList.contains('open');
    sidebar?.classList.remove('open');
    const overlay = $('#sidebarOverlay');
    if (overlay) { overlay.classList.add('hidden'); overlay.classList.remove('active'); }
    $('#openSidebarBtn')?.setAttribute('aria-expanded', 'false');
    if (wasOpen) $('#openSidebarBtn')?.focus();
};

function initNav() {
    // Persona Toggle Logic — sync buttons with the persisted persona on load.
    const personaBtns = $$('.persona-btn');
    personaBtns.forEach(btn => {
        btn.classList.toggle('active', btn.dataset.persona === state.persona);
        btn.setAttribute('aria-pressed', String(btn.dataset.persona === state.persona));
    });

    const section = $('#personaToggle');
    if (section) {
        section.setAttribute('role', 'group');
        section.setAttribute('aria-label', 'Choose your persona');
    }

    $$('.persona-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const p = btn.dataset.persona;
            if (p !== 'engineer' && p !== 'founder') return;
            if (state.persona === p) return;

            $$('.persona-btn').forEach(b => {
                b.classList.toggle('active', b === btn);
                b.setAttribute('aria-pressed', String(b === btn));
            });
            state.persona = p;
            safeSet('persona', state.persona);
            state.briefCategory = null;
            updateHeader();
            renderFeed();
        });
    });

    $$('.sidebar-nav .nav-item').forEach(el => {
        el.addEventListener('click', (e) => {
            e.preventDefault();
            const view = el.dataset.view;
            if (view) navigateTo(view);
        });
    });

    // Handle Footer Navigation Links
    $$('.footer-nav-link').forEach(el => {
        el.addEventListener('click', (e) => {
            e.preventDefault();
            const href = el.getAttribute('href');
            const view = routes[href];
            if (view) navigateTo(view);
            else if (href === '/reading') navigateTo('reading');
        });
    });

    // Handle Footer Sign In Button
    const footerAuthBtn = document.getElementById('footerAuthBtn');
    if (footerAuthBtn) {
        footerAuthBtn.addEventListener('click', (e) => {
            e.preventDefault();
            if (state.user) {
                if (sb) sb.auth.signOut();
            } else if (typeof window.openAuthModal === 'function') {
                window.openAuthModal();
            } else {
                document.getElementById('authModal')?.classList.remove('hidden');
            }
        });
    }

    const openBtn = $('#openSidebarBtn');
    if (openBtn) {
        openBtn.setAttribute('aria-expanded', 'false');
        openBtn.setAttribute('aria-controls', 'sidebar');
        openBtn.addEventListener('click', openSidebar);
    }
    if ($('#closeSidebarBtn')) $('#closeSidebarBtn').addEventListener('click', window.closeSidebar);
    if ($('#sidebarOverlay')) $('#sidebarOverlay').addEventListener('click', window.closeSidebar);

    // Close the mobile drawer with Escape.
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && $('#sidebar')?.classList.contains('open')) window.closeSidebar();
    });
}

window.goBackFromArticle = function () {
    if (history.state?.view === 'article') {
        history.back();
    } else {
        let targetView = 'today';
        try { targetView = sessionStorage.getItem('previousView') || 'today'; } catch { }
        if (!Object.values(routes).includes(targetView) || targetView === 'article') targetView = 'today';
        navigateTo(targetView, false);
        const routePath = Object.entries(routes).find(([, v]) => v === targetView)?.[0] || '/today';
        safeReplaceState({ view: targetView }, '', buildPath(routePath));
    }
};

const VIEW_TITLES = {
    'today': "Today's Overview",
    'weekly': "Weekly Overview",
    'briefing': "Daily AI Briefing",
    'research': "Research Papers",
    'tools': "Tools & Releases",
    'trends': "Weekly Trends",
    'radar': "Technology Radar",
    'github': "GitHub Trending AI",
    'jobs': "AI Job Radar",
    'reading': "My Reading List",
    'article': "Article Analysis"
};
const VIEW_SUBS = {
    'weekly': "All stories collected over the last 7 days.",
    'briefing': "The latest stories, grouped by category.",
    'research': "Latest papers and academic breakthroughs.",
    'tools': "New frameworks, models, and infrastructure.",
    'trends': "Most active categories this week.",
    'radar': "Adopt, Trial, Assess, and Watch emerging AI tech.",
    'github': "Trending AI repositories and open-source projects.",
    'jobs': "Latest AI Engineer and ML Engineer roles.",
    'reading': "Saved articles, kept forever.",
    'article': "Detailed engineering and business insights."
};
const NO_CONTROLS_VIEWS = ['trends', 'radar', 'github', 'jobs', 'article', 'briefing'];

function updateHeader() {
    const title = VIEW_TITLES[state.view] || 'AI Pulse';
    document.title = title + ' | AI Engineer Pulse';

    let subtitle = VIEW_SUBS[state.view] ?? '';
    if (state.view === 'today') {
        subtitle = state.persona === 'engineer'
            ? "The newest AI engineering stories from the latest feed update."
            : "The newest startup, funding, and AI business stories from the latest update.";
    }
    if ($('#pageTitle')) $('#pageTitle').textContent = title;
    if ($('#pageSubtitle')) $('#pageSubtitle').textContent = subtitle;

    const cb = $('#controlsBar');
    if (cb) cb.classList.toggle('hidden', NO_CONTROLS_VIEWS.includes(state.view));
}

/* ---------- News ---------- */
async function loadNews() {
    state.loadError = null;
    const feed = $('#newsFeed');
    if (feed && state.view !== 'article') feed.innerHTML = Array(3).fill('<div class="skeleton-card" aria-hidden="true"></div>').join('');
    try {
        const r = await fetch(`${BASE_PATH}/data/news.json?t=${Date.now()}`, { cache: 'no-store' });
        if (!r.ok) throw new Error(`news.json not found (HTTP ${r.status})`);
        const payload = await r.json();
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Invalid news.json shape');
        state.news = payload;
        state.articles = Core.normalizeArticles(payload);
        state.briefCategory = null;

        pruneStaleLocalBookmarks();
        renderCategoryDropdown();
        renderDateDropdown();
        renderFeed();
        try { updateStaleBanner(); } catch (err) { console.warn('Staleness check failed', err); }
        return true;
    } catch (e) {
        console.error(e);
        state.loadError = `Could not load news yet. The workflow may not have run. (${e.message})`;
        renderFeed();
        return false;
    }
}

function pruneStaleLocalBookmarks() {
    let changed = false;
    for (const [id, val] of [...state.bookmarks.entries()]) {
        if (!val || typeof val !== 'object' || !val.id || !val.title) {
            state.bookmarks.delete(id);
            changed = true;
            continue;
        }
        // Migration: try to recover missing URL from state.articles
        if (!val.url) {
            const found = state.articles.find(a => a.id === id);
            if (found && found.url) {
                val.url = found.url;
                changed = true;
            }
        }
    }
    if (changed) saveLocalBookmarks();
}

const WARN_SVG = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="display:inline; vertical-align:middle; margin-right:6px;"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>';

function updateStaleBanner() {
    const banner = $('#staleBanner');
    if (!banner || !state.news) return;
    const check = Core.staleness(state.news.generatedAt);
    if (check.unknown) {
        banner.classList.remove('hidden');
        banner.innerHTML = `${WARN_SVG} Unable to determine data freshness.`;
        return;
    }
    // The feed keeps 7 days of stories, so flag it once the newest data is older than that.
    if (check.stale) {
        banner.classList.remove('hidden');
        banner.innerHTML = `${WARN_SVG} Last update was ${Math.round(check.ageMs / 3600000)}h ago. The scheduled workflow may be delayed.`;
    } else {
        banner.classList.add('hidden');
        banner.innerHTML = '';
    }
}

/* ---------- Rendering & Cards ---------- */
const CATEGORY_META = {
    'LLM Engineering': { color: '#4f46e5', icon: '<path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"></path>' },
    'RAG': { color: '#077e9b', icon: '<circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line>' },
    'AI Agents': { color: '#7c3aed', icon: '<rect x="3" y="11" width="18" height="10" rx="2"></rect><circle cx="12" cy="5" r="2"></circle><path d="M12 7v4"></path><line x1="8" y1="16" x2="8" y2="16"></line><line x1="16" y1="16" x2="16" y2="16"></line>' },
    'Model Training': { color: '#d02571', icon: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline>' },
    'Inference': { color: '#c74b0a', icon: '<path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"></path>' },
    'AI Infrastructure': { color: '#0284c7', icon: '<rect x="2" y="2" width="20" height="8" rx="2" ry="2"></rect><rect x="2" y="14" width="20" height="8" rx="2" ry="2"></rect><line x1="6" y1="6" x2="6.01" y2="6"></line><line x1="6" y1="18" x2="6.01" y2="18"></line>' },
    'MLOps': { color: '#04855d', icon: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"></path>' },
    'Multimodal AI': { color: '#c026d3', icon: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle>' },
    'AI Security': { color: '#dc2626', icon: '<rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path>' },
    'AI Frameworks': { color: '#2563eb', icon: '<polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline>' },
    'Research': { color: '#0b8176', icon: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path>' },
    'Startups': { color: '#b06005', icon: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"></path><path d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"></path>' },
    'Funding': { color: '#12873d', icon: '<line x1="12" y1="1" x2="12" y2="23"></line><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path>' },
    'SaaS Business': { color: '#0a7caf', icon: '<rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line>' },
    'Founder Stories': { color: '#9333ea', icon: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle>' },
    'General AI': { color: '#64748b', icon: '<circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line>' }
};
const FALLBACK_META = CATEGORY_META['General AI'];
function catMeta(cat) { return CATEGORY_META[cat] || FALLBACK_META; }
function getCategorySVG(cat) { return catMeta(cat).icon; }
function catIconHTML(cat) {
    return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${getCategorySVG(cat)}</svg>`;
}

/** "NEW" when published within the last 24h. */
function isFresh(iso, now = Date.now()) {
    const ts = Date.parse(iso);
    return Number.isFinite(ts) && now - ts >= 0 && now - ts <= 24 * 3600 * 1000;
}

/* ---------- Reading history (local only) ---------- */

const READ_KEY = 'readHistory';
const READ_CAP = 300;

function loadReadHistory() {
    try {
        const raw = JSON.parse(safeGet(READ_KEY, '{}'));
        return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    } catch { return {}; }
}

function saveReadHistory(hist) {
    try {
        const keys = Object.keys(hist);
        if (keys.length > READ_CAP) {
            keys.sort((a, b) => Date.parse(hist[a]) - Date.parse(hist[b]));
            for (const k of keys.slice(0, keys.length - READ_CAP)) delete hist[k];
        }
        safeSet(READ_KEY, JSON.stringify(hist));
    } catch { /* storage unavailable — history is a nicety, never fatal */ }
}

/** Mark an article as read (called when the article view opens). */
function markRead(id) {
    if (!id) return;
    const hist = state.readHistory || (state.readHistory = loadReadHistory());
    hist[id] = new Date().toISOString();
    saveReadHistory(hist);
    // Remove the "new" dot without re-rendering the whole feed.
    document.querySelectorAll(`.card[data-id="${cssEscape(id)}"]`).forEach(c => c.classList.add('is-read'));
}

function isRead(id) { return Boolean(state.readHistory && state.readHistory[id]); }

/** Ids the reader engaged with, resolved to articles (newest engagement first). */
function engagedArticles() {
    const hist = state.readHistory || {};
    const byId = new Map(state.articles.map(a => [a.id, a]));
    for (const [id, a] of state.bookmarks) byId.set(id, a);
    const ranked = Object.keys(hist).sort((a, b) => Date.parse(hist[b]) - Date.parse(hist[a]));
    const saved = [...state.bookmarks.values()].map(a => a.id);
    const ids = [...new Set([...saved, ...ranked])];
    return ids.map(id => byId.get(id)).filter(Boolean);
}

function articleHref(id) {
    return buildPath(`/article?id=${encodeURIComponent(id)}`);
}

/**
 * Head of a card: the real image when the feed provides one, otherwise a slim tinted
 * category strip (much cleaner than a 160px empty grey block).
 */
function cardMedia(a) {
    const imgSrc = safeUrl(a.image);
    const meta = catMeta(a.category);
    if (!imgSrc) return '';
    return `
      <div class="card-image">
        <div class="card-image-tag">${esc(a.category || 'General AI')}</div>
        <img src="${esc(imgSrc)}" alt="" referrerpolicy="no-referrer" loading="lazy" decoding="async" class="card-img-real" data-img-error="1">
        <div class="card-img-fallback" style="display:none;" aria-hidden="true">${catIconHTML(a.category)}</div>
      </div>`;
}

function cardHTML(a) {
    const saved = state.bookmarks.has(a.id);
    const meta = catMeta(a.category);
    const fresh = isFresh(a.publishedAt);
    const summaryLabel = takeLabel(a.insights, state.persona);
    const selectedSummary = state.persona === 'engineer'
        ? a.insights?.engineerSummary
        : a.insights?.founderSummary;
    const url = safeUrl(a.url);
    const hasImage = !!safeUrl(a.image);

    return `
  <article class="card${hasImage ? '' : ' card--noimg'}${isRead(a.id) ? ' is-read' : ''}" data-id="${esc(a.id)}" style="--cat:${meta.color}">
    ${cardMedia(a)}
    <div class="card-content">
      <div class="card-eyebrow">
        <span class="cat-chip">
          <span class="cat-dot" aria-hidden="true"></span>${esc(a.category || 'General AI')}
        </span>
        ${fresh ? '<span class="badge-new">New</span>' : ''}
        ${a._signalLabel ? `<span class="signal-chip" title="Ranked from the stories you open and save">${esc(a._signalLabel)}</span>` : ''}
      </div>
      <h3 class="card-title">
        <a class="card-title-link" href="${esc(articleHref(a.id))}" data-action="open-article" data-id="${esc(a.id)}">${esc(a.title)}</a>
      </h3>
      <div class="card-meta">
        <span class="card-source">${esc(a.source)}</span>
        <span class="dot" aria-hidden="true">•</span>
        <time datetime="${esc(a.publishedAt)}">${Core.timeAgo(a.publishedAt)}</time>
      </div>
      <div class="ai-summary">
        <strong class="summary-audience">${summaryLabel}</strong>
        ${summaryListHTML(selectedSummary, a.summary || 'Click to read more')}
      </div>
      <div class="card-actions">
        ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" class="btn primary btn-sm">Read original <span aria-hidden="true">↗</span></a>` : ''}
        <button type="button" class="btn save btn-sm ${saved ? 'saved' : ''}" data-save-id="${esc(a.id)}" data-action="toggle-bookmark" data-id="${esc(a.id)}" aria-pressed="${saved}" aria-label="${saved ? 'Remove from reading list' : 'Save to reading list'}">${saved ? '★ Saved' : '☆ Save'}</button>
      </div>
    </div>
  </article>`;
}

function openArticle(id) {
    if (!id) return;
    if (state.view !== 'article') {
        try { sessionStorage.setItem('previousView', state.view); } catch { }
        // Remember the order the reader is browsing so prev/next can walk it.
        try {
            const q = state._currentList && state._currentList.length ? state._currentList : state.articles;
            state._articleQueue = q;
        } catch { state._articleQueue = state.articles; }
    }
    navigateTo('article', true, id);
}
window.navigateToArticle = function (id) { openArticle(id); };

/**
 * Filter articles for the current view.
 * opts.persona (default true) — apply Engineer/Founder audience rules
 * opts.date    (default true) — apply the date dropdown
 * opts.cutoff  (default per view) — apply the recency window
 */
function applyFilters(list, opts = {}) {
    const usePersona = opts.persona !== false;
    const useDate = opts.date !== false;
    const q = ($('#searchInput')?.value || '').toLowerCase().trim();
    const cat = $('#categoryFilter')?.value || '';
    const dateF = $('#dateFilter')?.value || '';
    const kw = String(state.keyword || '').toLowerCase().trim();

    let cutoff = 0;
    if (opts.cutoff !== undefined) cutoff = opts.cutoff;
    else if (state.view === 'today' || state.view === 'weekly') cutoff = Date.now() - Core.RETENTION_DAYS * Core.DAY;

    let source = Array.isArray(list) ? list : [];
    if (state.cluster) {
        const cl = Core.clusterStories(Array.isArray(list) ? list : [], { maxClusters: 6 }).find(c => c.label === state.cluster);
        if (cl) {
            const ids = new Set(cl.articles.map(a => a.id));
            source = source.filter(a => ids.has(a.id));
        }
    }
    state.personaRelaxed = false;
    if (usePersona) {
        const res = Core.personaFilter(source, state.persona);
        source = res.items;
        state.personaRelaxed = res.relaxed;
    }

    return source.filter(a => {
        if (cat && a.category !== cat) return false;

        if (useDate && dateF && Core.localDateKey(a.publishedAt) !== dateF) return false;

        if (cutoff > 0 && new Date(a.publishedAt).getTime() < cutoff) return false;

        if (q && !searchBlob(a).includes(q)) return false;

        if (kw && !searchBlob(a).includes(kw)) return false;

        return true;
    });
}

function personaNoteHTML() {
    if (!state.personaRelaxed) return '';
    return `<p class="persona-note" role="status">
        No founder-specific stories have arrived yet — showing <strong>all</strong> stories until the founder feed catches up.
    </p>`;
}

/** Distinctive keywords for a story (used for the Related Tags cloud + keyword search). */
function articleKeywords(article) {
    const words = Core.signalTokens(article.title || '').filter(w => w.length > 3);
    const seen = new Set();
    const out = [];
    const push = (w) => {
        const k = String(w || '').toLowerCase();
        if (!k || seen.has(k)) return;
        seen.add(k);
        out.push(k);
    };
    for (const w of words) push(w);
    push(article.category);
    push(article.source);
    return out.slice(0, 6);
}

/**
 * Prev/next story inside the list the reader came from (today / weekly order),
 * so you can read straight through the feed without going back.
 */
function articleNavButtons(article) {
    const list = (state._articleQueue && state._articleQueue.length ? state._articleQueue : state.articles) || [];
    const idx = list.findIndex(a => a.id === article.id);
    if (idx === -1) return {};
    return { prev: list[idx - 1] || null, next: list[idx + 1] || null };
}

function renderArticle() {
    const id = state.currentArticleId || new URLSearchParams(window.location.search).get('id');
    const article = state.articles.find(a => a.id === id) ||
        state.bookmarks.get(id) ||
        (state.lastViewedArticle?.id === id ? state.lastViewedArticle : null);

    const viewEl = $('#articleView');
    if (!viewEl) return;

    if (!article) {
        const msg = state.loadError
            ? "Couldn't load article data — please retry. The network may be down."
            : "Article not found. It may have expired from the 7-day feed.";
        viewEl.innerHTML = `
            <div class="article-top-bar">
                <div class="top-bar-left">
                    <button type="button" class="article-nav-btn" data-action="go-home">← Back to Today</button>
                </div>
            </div>
            <p style="text-align:center; padding: 4rem; color: var(--muted);">${msg}</p>
            ${state.loadError ? '<div style="text-align:center; padding-bottom: 4rem;"><button type="button" class="btn primary" data-action="refresh">Retry Loading</button></div>' : ''}`;
        viewEl.classList.remove('hidden');
        return;
    }

    const saved = state.bookmarks.has(article.id);
    const imgSrc = safeUrl(article.image);
    const notesKey = `notes_${article.id}`;
    const savedNotes = safeGet(notesKey, '');
    const ins = article.insights || {};
    const readMins = Core.readingMinutes(article);
    const url = safeUrl(article.url);

    // Hero only when the feed actually provides an image — otherwise skip it entirely
    // (an empty 16:9 box with a centred glyph was the single loudest visual flaw).
    const heroHTML = imgSrc
        ? `<div class="article-hero-container">
             <img src="${esc(imgSrc)}" alt="${esc(article.title)}" referrerpolicy="no-referrer" data-img-error="1">
             <div class="article-hero-fallback" style="display:none;" aria-hidden="true">${catIconHTML(article.category)}</div>
           </div>`
        : '';
    const meta = catMeta(article.category);

    const related = state.articles
        .filter(a => a.id !== article.id && a.category === article.category)
        .slice(0, 3);
    const relatedHTML = related.length
        ? `<div class="content-section article-related">
             <h2>More in ${esc(article.category)}</h2>
             <ul class="related-list">
               ${related.map(r => `<li><a href="${esc(articleHref(r.id))}" data-action="open-article" data-id="${esc(r.id)}">${esc(r.title)}</a></li>`).join('')}
             </ul>
           </div>`
        : '';

    const whatHappened = insightText(ins.whatHappened)
        || insightText(state.persona === 'engineer' ? ins.engineerSummary : ins.founderSummary)
        || insightText(article.summary)
        || 'No details available.';

    viewEl.innerHTML = `
        <!-- Top Action Bar -->
        <div class="article-top-bar">
            <div class="top-bar-left">
                <button type="button" class="article-nav-btn mobile-only" data-action="open-sidebar" aria-label="Open sidebar" style="margin-right: 0.5rem; font-size: 1.2rem;">☰</button>
                <button type="button" class="article-nav-btn" data-action="go-back">← Back</button>
                <span class="article-breadcrumb" style="--cat:${meta.color}">${esc(article.category)}</span>
            </div>
            <div class="top-bar-right">
                ${(() => { const nav = articleNavButtons(article); return [
                    nav.prev ? `<button type="button" class="article-nav-btn icon-only" data-action="open-article" data-id="${esc(nav.prev.id)}" aria-label="Previous story" title="Previous story ( [ )">‹</button>` : '',
                    nav.next ? `<button type="button" class="article-nav-btn icon-only" data-action="open-article" data-id="${esc(nav.next.id)}" aria-label="Next story" title="Next story ( ] )">›</button>` : ''
                ].join(''); })()}
                <button type="button" class="article-nav-btn ${saved ? 'saved' : ''}" data-id="${esc(article.id)}" data-action="toggle-bookmark" aria-pressed="${saved}" id="topSaveBtn">
                    ${saved ? '★ Saved' : '☆ Save'}
                </button>
            </div>
        </div>

        <!-- Header -->
        <div class="article-header-area">
            <h1 class="article-title">${esc(article.title)}</h1>
            <div class="article-meta-line">
                <span class="cat-chip cat-chip--lg" style="--cat:${meta.color}">
                    <span class="cat-dot" aria-hidden="true"></span>${esc(article.category)}
                </span>
                <span class="meta-item"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg> ${fmtDate(article.publishedAt)}</span>
                <span class="meta-item"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg> ${readMins} min read</span>
                <span class="meta-item">${esc(article.source)}</span>
            </div>
        </div>

        ${heroHTML}

        <!-- Action Buttons -->
        <div class="article-action-row">
            <button type="button" class="action-btn ${saved ? 'active' : ''}" data-id="${esc(article.id)}" data-action="toggle-bookmark" data-action-kind="bookmark" aria-pressed="${saved}">
                ${saved ? '★ Saved to Library' : '☆ Save to Library'}
            </button>
            <button type="button" class="action-btn" data-action="ask-ai" data-id="${esc(article.id)}"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg> Ask AI about this</button>
            <button type="button" class="action-btn" data-action="copy-tldr" data-id="${esc(article.id)}"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg> Copy TL;DR</button>
            ${url
                ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" class="action-btn primary">Read Full Article ↗</a>`
                : '<span class="action-btn" aria-disabled="true" style="opacity:.5; cursor:not-allowed;">No source link</span>'}
        </div>

        <!-- Two Column Layout -->
        <div class="article-two-col">

            <!-- Left Column: Content -->
            <div class="article-main-content">

                <div class="content-section">
                    <h2>What happened?</h2>
                    <p class="article-lead">
                        ${highlightKeywords(whatHappened)}
                    </p>
                </div>

                <div class="content-section">
                    <h2>Why is it important?</h2>
                    ${article.whyItMatters ? `<p class="article-rationale">${highlightKeywords(article.whyItMatters)}</p>` : ''}
                    ${hasDistinctTakes(ins) ? `
                    <div class="insight-box">
                        <strong>For Engineers</strong>
                        ${summaryListHTML(ins.engineerSummary, article.whyItMatters || article.summary || 'Engineering summary is not available yet.')}
                    </div>
                    <div class="insight-box insight-box--founder">
                        <strong>For Founders</strong>
                        ${summaryListHTML(ins.founderSummary, article.whyItMatters || article.summary || 'Business summary is not available yet.')}
                    </div>` : `
                    <div class="insight-box">
                        <strong>Key takeaways</strong>
                        ${summaryListHTML(state.persona === 'engineer' ? ins.engineerSummary : ins.founderSummary, article.whyItMatters || article.summary || 'Summary is not available yet.')}
                    </div>`}
                </div>

                ${ins.whatChanged ? `<div class="content-section"><h2>What changed?</h2><p>${highlightKeywords(insightText(ins.whatChanged))}</p></div>` : ''}
                ${ins.techDetails ? `<div class="content-section"><h2>Technical Details</h2><p>${highlightKeywords(insightText(ins.techDetails))}</p></div>` : ''}
                ${ins.businessImpact ? `<div class="content-section"><h2>Business Impact</h2><p>${highlightKeywords(insightText(ins.businessImpact))}</p></div>` : ''}
                ${ins.learn ? `<div class="content-section"><h2>What can I learn?</h2><p>${highlightKeywords(insightText(ins.learn))}</p></div>` : ''}
                ${ins.action ? `<div class="content-section"><h2>What should I do?</h2><p>${highlightKeywords(insightText(ins.action))}</p></div>` : ''}

                ${relatedHTML}

                <div class="content-section">
                    <h2>References</h2>
                    <ul class="refs-list">
                        <li><span>Source</span><strong>${esc(article.source)}</strong></li>
                        <li><span>Original link</span>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open original article ↗</a>` : 'Unavailable'}</li>
                    </ul>
                </div>

                <div class="content-section notes-section">
                    <h2><label for="articleNotes">My Notes</label></h2>
                    <textarea id="articleNotes" placeholder="Write down important technical insights, frameworks to check out, or project ideas here...">${esc(savedNotes)}</textarea>
                    <p class="notes-hint">Notes are saved automatically in your browser.</p>
                </div>

                <p class="article-footnote">
                    <strong>Note:</strong> This summary is compiled from public RSS feeds (${esc(article.source)}). It is not an official publication — always verify against the original source.
                </p>

            </div>

            <!-- Right Column: Sidebar -->
            <div class="article-sidebar">
                <div class="sidebar-box">
                    <h3>Quick Info</h3>
                    <ul class="sidebar-meta-list">
                        <li><span>Date</span> <strong>${fmtDate(article.publishedAt)}</strong></li>
                        <li><span>Source</span> <strong>${esc(article.source)}</strong></li>
                        <li><span>Category</span> <strong>${esc(article.category)}</strong></li>
                        <li><span>Reading time</span> <strong>${readMins} min</strong></li>
                    </ul>
                </div>

                <div class="sidebar-box">
                    <h3>Related Tags</h3>
                    <div class="sidebar-tags">
                        ${articleKeywords(article).map(k => `<button type="button" class="tag-chip" data-action="search-keyword" data-keyword="${esc(k)}">${esc(k)}</button>`).join('')}
                    </div>
                </div>
            </div>

        </div>
    `;
    state.lastViewedArticle = article;
    document.title = (article.title || '').slice(0, 60) + ' | AI Engineer Pulse';
    viewEl.classList.remove('hidden');
    markRead(article.id);
    try { window.__updateReadingProgress?.(); } catch { }

    // Auto-save notes functionality
    const notesArea = $('#articleNotes');
    if (notesArea) {
        let typingTimer;
        notesArea.addEventListener('input', () => {
            clearTimeout(typingTimer);
            typingTimer = setTimeout(() => {
                safeSet(notesKey, notesArea.value);
            }, 500); // Save after 0.5s of no typing
        });
    }
}

function emptyStateHTML(inner) {
    return `<div style="grid-column: 1 / -1; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 4rem 2rem; color: var(--muted); width: 100%;">${inner}</div>`;
}

const SORT_LABELS = { newest: 'Newest first', relevance: 'Highest signal first', foryou: 'Ranked for you' };

/** Sort (or personally rank) a story list without mutating the input. */
function sortStories(list, mode) {
    const arr = Array.isArray(list) ? list.slice() : [];
    const byDate = (a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0);
    if (mode === 'relevance') {
        return arr.sort((a, b) => (Number(b.relevanceScore) || 0) - (Number(a.relevanceScore) || 0) || byDate(a, b));
    }
    if (mode === 'foryou') {
        const engagement = engagedArticles();
        const ranked = Core.rankForYou(arr, engagement);
        if (!engagement.length) {
            // Nothing to learn from yet: fall back to recency and explain why.
            ranked.forEach(a => { a._signalLabel = ''; });
            return ranked.sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0));
        }
        const top = Math.max(1, ...ranked.map(a => Number(a._signal) || 0));
        ranked.forEach((a, i) => {
            const pct = Math.max(8, Math.round(((Number(a._signal) || 0) / top) * 100));
            a._signalLabel = i === 0 ? 'Best match' : `Match ${pct}%`;
        });
        return ranked;
    }
    return arr.sort(byDate);
}

/** The sort toolbar + personalised intro only make sense on list views. */
function updateFeedChrome(view) {
    const toolbar = $('#feedToolbar');
    const intro = $('#feedIntro');
    const listView = ['today', 'weekly', 'research', 'tools', 'reading'].includes(view);
    if (toolbar) toolbar.classList.toggle('hidden', !listView);
    if (intro && !listView) intro.innerHTML = '';
    if (toolbar && listView) renderFilterChips();
}

function renderFeed() {
    const feed = $('#newsFeed');
    const trends = $('#trendsChart');
    const articleView = $('#articleView');
    if (!feed) return;
    updateFeedChrome(state.view);

    if (state.loadError && state.view !== 'article') {
        feed.classList.remove('hidden');
        document.querySelector('.top-header')?.classList.remove('hidden');
        $('#controlsBar')?.classList.toggle('hidden', NO_CONTROLS_VIEWS.includes(state.view));
        if (trends) trends.classList.add('hidden');
        if (articleView) articleView.classList.add('hidden');
        feed.innerHTML = `<div style="text-align:center; padding: 4rem 2rem; color: var(--muted); grid-column: 1/-1;">
            <p>${esc(state.loadError)}</p>
            <button type="button" class="btn primary" data-action="refresh">Retry Loading</button>
        </div>`;
        return;
    }

    // Handle Article View
    if (state.view === 'article') {
        feed.classList.add('hidden');
        if (trends) trends.classList.add('hidden');
        if (articleView) articleView.classList.remove('hidden');
        document.querySelector('.top-header')?.classList.add('hidden');
        $('#controlsBar')?.classList.add('hidden');
        renderArticle();
        return;
    }

    if (articleView) articleView.classList.add('hidden');
    document.querySelector('.top-header')?.classList.remove('hidden');
    const cb = $('#controlsBar');
    if (cb) cb.classList.toggle('hidden', NO_CONTROLS_VIEWS.includes(state.view));

    if (state.view === 'briefing') {
        renderBriefing();
        return;
    }

    if (state.view === 'trends') {
        feed.classList.add('hidden');
        if (trends) trends.classList.remove('hidden');
        renderTrends();
        return;
    }

    if (state.view === 'radar') {
        if (trends) trends.classList.add('hidden');
        feed.classList.remove('hidden');
        renderRadar(feed);
        return;
    }

    if (state.view === 'github') {
        if (trends) trends.classList.add('hidden');
        feed.classList.remove('hidden');
        renderGithub(feed);
        return;
    }

    if (state.view === 'jobs') {
        if (trends) trends.classList.add('hidden');
        feed.classList.remove('hidden');
        renderJobs(feed);
        return;
    }

    if (trends) trends.classList.add('hidden');
    feed.classList.remove('hidden');

    let list = [];
    if (state.view === 'reading') {
        // Reading list ignores persona/date/cutoff — saved items stay visible forever.
        list = applyFilters([...state.bookmarks.values()], { persona: false, cutoff: 0 });
        list.sort((a, b) => new Date(b.savedAt || b.publishedAt) - new Date(a.savedAt || a.publishedAt));
    } else {
        list = applyFilters(state.articles);
        if (state.view === 'today') {
            const day = latestDayKey(state.articles);
            if (day && list.some(a => Core.localDateKey(a.publishedAt) !== day)) {
                const todayList = list.filter(a => Core.localDateKey(a.publishedAt) === day);
                if (todayList.length) list = todayList;
            }
        }
        if (state.view === 'research') list = list.filter(a => a.category === 'Research');
        else if (state.view === 'tools') {
            const tools = list.filter(isToolStory);
            list = tools.length ? tools : list.filter(a => a.category === 'AI Frameworks');
        }
        list = sortStories(list, state.sort);
    }

    if (list.length === 0) {
        if (state.view === 'today') {
            let msg = 'No news from the last 7 days.';
            const check = state.news ? Core.staleness(state.news.generatedAt) : { unknown: true };
            if (check.unknown || check.stale) {
                msg = 'The daily news update is currently delayed. Please check the Weekly Overview for older articles.';
            }
            feed.innerHTML = emptyStateHTML(`${msg}<br><br><button type="button" class="btn primary" data-action="nav" data-view="weekly">Check Weekly Overview</button>`);
        } else if (state.view === 'research') {
            feed.innerHTML = emptyStateHTML(`No new research papers today. Try checking the <a href="${esc(buildPath('/weekly'))}" data-action="nav" data-view="weekly">Weekly Overview</a>.`);
        } else if (state.view === 'reading') {
            feed.innerHTML = state.bookmarks.size === 0
                ? emptyStateHTML(`Your reading list is empty.<br><br><button type="button" class="btn primary" data-action="nav" data-view="today">Browse Today's News</button>`)
                : emptyStateHTML(`Nothing in your reading list matched these filters.<br><br><button type="button" class="btn" data-action="reset-filters">Reset Filters</button>`);
        } else if (state.view === 'tools') {
            feed.innerHTML = emptyStateHTML(`No releases or tooling stories in the last ${Core.RETENTION_DAYS} days.<br><br><button type="button" class="btn primary" data-action="nav" data-view="weekly">Browse Weekly Overview</button>`);
        } else if (state.view === 'weekly') {
            feed.innerHTML = emptyStateHTML('No news collected in the last 7 days.<br><br><button type="button" class="btn primary" data-action="refresh">Refresh</button>');
        } else {
            feed.innerHTML = emptyStateHTML(`Nothing matched your filters.<br><br><button type="button" class="btn" data-action="reset-filters">Reset Filters</button>`);
        }
    } else {
        state._currentList = list;
        let html = list.map(cardHTML).join('');
        if (state.view === 'reading') {
            html = (state.user
                ? ''
                : `<p class="persona-note persona-note--quiet">Saved on this device. <button type="button" class="btn text-btn" data-action="open-auth">Sign in</button> to sync across devices.</p>`) + html;
        } else if (state.view === 'today' || state.view === 'weekly') {
            html = personaNoteHTML() + html;
        }
        feed.innerHTML = html;
        renderFeedIntro(list);
    }
}

/** Personalized header above the feed: "Your pulse" stats + story threads. */
function renderFeedIntro(list) {
    const host = document.getElementById('feedIntro');
    if (!host) return;
    const showIntro = state.view === 'today' || state.view === 'weekly';
    if (!showIntro) { host.innerHTML = ''; return; }
    const hint = (state.sort === 'foryou' && !engagedArticles().length)
        ? `<p class="persona-note persona-note--quiet">“For you” learns from the stories you open and save. Read a couple and this list rearranges itself around your interests.</p>`
        : '';
    host.innerHTML = hint + pulseStatsHTML() + clustersHTML();
}

// Inline SVG flame — emoji glyphs render as tofu boxes on systems without a
// colour-emoji font, an inline vector never does.
const FLAME_ICON = '<svg class="pulse-flame" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 1.8c1.7 3.3 5.6 5 5.6 9.9a5.6 5.6 0 0 1-11.2 0c0-1.8.6-3.2 1.6-4.5.4 1.4 1.1 2.1 1.9 2.6-.4-3 .6-5.8 2.1-8z"/></svg>';
function pulseStatsHTML() {
    const hist = state.readHistory || (state.readHistory = loadReadHistory());
    const byId = {};
    for (const a of state.articles) byId[a.id] = a;
    const stats = Core.readingStats(hist, byId);
    if (!stats.read) {
        return `<div class="pulse-card pulse-card--empty">
            <div class="pulse-empty-row">
                <p class="pulse-kicker">Your pulse</p>
                <p class="pulse-empty">Open a story and your streak, minutes and top category build up here — stored only on this device.</p>
            </div>
        </div>`;
    }
    const max = Math.max(1, ...stats.last7.map(d => d.count));
    const bars = stats.last7.map(d => `<div class="pulse-bar" title="${esc(d.day)}: ${d.count} read"><span style="height:${Math.max(6, Math.round((d.count / max) * 100))}%"></span></div>`).join('');
    return `<div class="pulse-card">
        <div class="pulse-head">
            <p class="pulse-kicker">Your pulse</p>
            <span class="pulse-streak">${stats.streak > 0 ? `${FLAME_ICON}<span>${stats.streak}-day streak</span>` : 'Start a streak'}</span>
        </div>
        <div class="pulse-numbers">
            <div class="pulse-stat"><strong>${stats.read}</strong><span>stories read</span></div>
            <div class="pulse-stat"><strong>${stats.minutes}</strong><span>min focused</span></div>
            <div class="pulse-stat"><strong>${esc(stats.topCategory || '—')}</strong><span>top category</span></div>
        </div>
        <div class="pulse-foot">
            <div class="pulse-bars" role="img" aria-label="Stories read per day over the last 7 days">${bars}</div>
            <div class="pulse-days" aria-hidden="true">${stats.last7.map(d => `<span>${esc(d.label[0])}</span>`).join('')}</div>
        </div>
    </div>`;
}

function clustersHTML() {
    const list = applyFilters(state.articles);
    const clusters = Core.clusterStories(list, { maxClusters: 3 });
    if (!clusters.length) return '';
    if (!state.clusters) {
        return `<div class="cluster-strip cluster-strip--hidden">
            <div class="cluster-strip-head">
                <span class="cluster-strip-label">Threads</span>
            </div>
            <div class="cluster-pills">
                <button type="button" class="cluster-pill cluster-pill--ghost" data-action="toggle-clusters">Show ${clusters.length} thread${clusters.length === 1 ? '' : 's'}</button>
            </div>
        </div>`;
    }
    return `<div class="cluster-strip">
        <div class="cluster-strip-head">
            <span class="cluster-strip-label">Threads</span>
            <button type="button" class="cluster-hide" data-action="toggle-clusters" aria-label="Hide threads" title="Hide threads">Hide</button>
        </div>
        <div class="cluster-pills">
            ${clusters.map(c => `<button type="button" class="cluster-pill" data-action="cluster" data-cluster="${esc(c.label)}">
                <span class="cluster-count">${c.articles.length}</span>${esc(c.label)}
            </button>`).join('')}
        </div>
    </div>`;
}

function renderRadar(feed) {
    // Vendor/model/serving names that show up in the feed. Each entry carries a
    // regex so we can count real mentions instead of accidental common words.
    const RADAR_META = [
        ['vLLM', /\bvllm\b/i],
        ['LangChain', /\blangchain\b/i],
        ['LlamaIndex', /\bllama[- ]?index\b/i],
        ['MCP', /\bmodel context protocol\b|\bmcp\b/i],
        ['H100', /\bh100\b/i],
        ['A100', /\ba100\b/i],
        ['GPT-4o', /\bgpt-?4o\b/i],
        ['Claude', /\bclaude\b/i],
        ['Gemini', /\bgemini\b/i],
        ['Llama', /\bllama\b/i],
        ['PyTorch', /\bpytorch\b/i],
        ['Ollama', /\bollama\b/i],
        ['RAG', /\brag\b|retrieval[- ]augmented/i],
        ['Fine-tuning', /\bfine[- ]?tun(?:e|ed|ing|es)\b/i],
        ['Quantization', /\bquantiz(?:ation|ed|ing)\b|\bint4\b|\bint8\b/i],
        ['RLHF', /\brlhf\b/i],
        ['Diffusion', /\bdiffusion\b/i],
        ['Multimodal', /\bmultimodal\b/i],
        ['AI Agents', /\bagent(?:s|ic)\b/i],
        ['Vision-Language', /\bvision[- ]language\b|\bvlm\b/i],
        ['LoRA', /\blora\b|\bqlora\b/i],
        ['TensorRT', /\btensorrt\b/i],
        ['CUDA', /\bcuda\b/i]
    ];
    const techCounts = {};
    state.articles.forEach(a => {
        const ins = a.insights || {};
        const text = `${a.title} ${a.summary} ${insightText(ins.whatHappened)} ${insightText(ins.engineerSummary)}`;
        RADAR_META.forEach(([label, rx]) => {
            if (rx.test(text)) techCounts[label] = (techCounts[label] || 0) + 1;
        });
    });

    const sorted = Object.entries(techCounts).sort((a, b) => b[1] - a[1]);
    const n = sorted.length;
    const q = Math.max(1, Math.ceil(n / 4));
    const max = sorted[0]?.[1] || 1;
    const chip = c => `<span class="radar-tag">${esc(c[0])}<small>${c[1]}</small></span>`;
    const placeholder = '<span class="radar-tag radar-tag--empty">Nothing surfaced this week yet</span>';

    const quad = (cls, title, icon, desc, items) => `
            <div class="radar-quadrant ${cls}">
                <div class="radar-quad-head">
                    <span class="radar-quad-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icon}</svg></span>
                    <h3>${title}</h3>
                </div>
                <p>${desc}</p>
                <div class="radar-tags">${items || placeholder}</div>
            </div>`;

    const ICONS = {
        adopt: '<polyline points="20 6 9 17 4 12"></polyline>',
        trial: '<polyline points="23 6 13.5 15.5 8.5 10.5 1 18"></polyline><polyline points="17 6 23 6 23 12"></polyline>',
        assess: '<circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line>',
        watch: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle>'
    };

    feed.innerHTML = `
        <div class="radar-grid" style="grid-column: 1 / -1;">
            ${quad('adopt', 'Adopt', ICONS.adopt, 'Proven and heavily discussed this week.', sorted.slice(0, q).map(chip).join(''))}
            ${quad('trial', 'Trial', ICONS.trial, 'Worth building a POC with.', sorted.slice(q, q * 2).map(chip).join(''))}
            ${quad('assess', 'Assess', ICONS.assess, 'Explore to understand the potential.', sorted.slice(q * 2, q * 3).map(chip).join(''))}
            ${quad('watch', 'Watch', ICONS.watch, "Keep an eye on it — don't build on it yet.", sorted.slice(q * 3).map(chip).join(''))}
        </div>
        <p class="radar-foot" style="grid-column: 1 / -1; color: var(--muted); font-size: 0.8rem; margin: 0.25rem 0 0;">
            Mention counts across the ${state.articles.length} stories in the current feed.${sorted.length ? ` Highest: <strong>${esc(sorted[0][0])}</strong> (${max} ${max === 1 ? 'mention' : 'mentions'}).` : ''}
        </p>
    `;
}

function renderGithub(feed) {
    const repos = state.news && Array.isArray(state.news.githubTrending) ? state.news.githubTrending : [];
    if (repos.length === 0) {
        feed.innerHTML = emptyStateHTML('No GitHub trending data yet. Run the scraper!');
        return;
    }
    feed.innerHTML = repos.map((r, i) => {
        const url = safeUrl(r.url);
        const name = esc(r.name || 'Unknown repo');
        const [owner, repo] = String(r.name || '').split('/');
        return `
            <div class="trending-card" style="grid-column: 1 / -1;">
                <div class="trending-header">
                    <span class="rank-badge" aria-hidden="true">#${i + 1}</span>
                    <div class="repo-title">
                        ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer"><h3>${esc(repo || r.name)}</h3></a>` : `<h3>${name}</h3>`}
                        <span class="repo-owner">${esc(owner || '')}</span>
                    </div>
                    <span class="repo-lang">${esc(r.language || 'Unknown')}</span>
                </div>
                <p class="repo-desc">${esc(r.description || 'No description provided.')}</p>
                <div class="repo-stats">
                    <span class="stat"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg> ${(Number(r.stars) || 0).toLocaleString()} stars</span>
                    <span class="stat"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="18" r="3"></circle><circle cx="6" cy="6" r="3"></circle><circle cx="18" cy="6" r="3"></circle><path d="M18 9v1a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V9"></path><path d="M12 12v3"></path></svg> ${(Number(r.forks) || 0).toLocaleString()} forks</span>
                </div>
            </div>
        `;
    }).join('');
}

function renderJobs(feed) {
    const jobs = state.news && Array.isArray(state.news.jobs) ? state.news.jobs : [];
    if (jobs.length === 0) {
        feed.innerHTML = emptyStateHTML('No job data yet. Run the scraper!');
        return;
    }
    feed.innerHTML = jobs.map(j => {
        const url = safeUrl(j.url);
        const salary = String(j.salary || 'Competitive');
        const isCompetitive = /competitive/i.test(salary);
        return `
            <div class="job-card" style="grid-column: 1 / -1;">
                <div class="job-header">
                    <h3>${esc(j.title || 'Untitled role')}</h3>
                    <span class="job-company">${esc(j.company || '')}</span>
                </div>
                <div class="repo-stats">
                    <span class="stat"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg> ${esc(j.location || 'Remote')}</span>
                    <span class="stat ${isCompetitive ? 'stat--muted' : ''}"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="1" x2="12" y2="23"></line><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path></svg> ${esc(salary)}</span>
                </div>
                <div class="card-actions">
                    ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" class="btn primary btn-sm">Apply now <span aria-hidden="true">↗</span></a>` : '<span class="btn btn-sm" aria-disabled="true" style="opacity:.5;">Link unavailable</span>'}
                </div>
            </div>
        `;
    }).join('');
}

function renderBriefing() {
    const feed = $('#newsFeed');
    const trends = $('#trendsChart');
    if (trends) trends.classList.add('hidden');
    if (!feed) return;
    feed.classList.remove('hidden');

    // Stories from the same 7-day window the rest of the app uses.
    const cutoff = Date.now() - Core.RETENTION_DAYS * Core.DAY;
    const recent = state.articles.filter(a => new Date(a.publishedAt).getTime() >= cutoff);
    const personaRes = Core.personaFilter(recent, state.persona);
    const todayArticles = personaRes.items;

    // Group by category
    const byCat = {};
    todayArticles.forEach(a => (byCat[a.category] = byCat[a.category] || []).push(a));
    const categories = Object.keys(byCat).sort((a, b) => byCat[b].length - byCat[a].length);

    if (!categories.length) {
        const emptyMsg = state.persona === 'founder'
            ? 'No stories collected in the last 7 days.'
            : 'No news collected in the last 7 days.';
        feed.innerHTML = `<div style="grid-column:1/-1; text-align:center; padding:4rem 2rem; color:var(--muted);">
            ${emptyMsg}<br><br>
            <button type="button" class="btn primary" data-action="nav" data-view="weekly">Check Weekly Overview</button>
        </div>`;
        return;
    }

    // Pick selected category (fallback = first)
    const selected = state.briefCategory && byCat[state.briefCategory]
        ? state.briefCategory
        : categories[0];

    // Pills
    const pills = categories.map(cat => `
        <button type="button" class="brief-cat-pill ${cat === selected ? 'active' : ''}" data-brief-cat="${esc(cat)}" aria-pressed="${cat === selected}">
            ${esc(cat)} <span class="brief-count">${byCat[cat].length}</span>
        </button>
    `).join('');

    // Briefs for selected category — relevance first, then recency
    const items = byCat[selected].slice().sort((a, b) =>
        (b.relevanceScore || 0) - (a.relevanceScore || 0) ||
        new Date(b.publishedAt) - new Date(a.publishedAt));

    feed.innerHTML = `
        <div class="brief-wrap" style="grid-column: 1 / -1;">
            ${personaRes.relaxed ? personaNoteHTML() : ''}
            <div class="brief-cats" role="group" aria-label="Briefing categories">${pills}</div>
            <div class="brief-list">${items.map(briefCardHTML).join('')}</div>
        </div>
    `;
}

function briefCardHTML(a) {
    const ins = a.insights || {};
    let brief = state.persona === 'engineer' ? ins.engineerSummary : ins.founderSummary;

    // Fallback: if AI failed, extract only the first 2 sentences from the raw RSS text
    if (!insightText(brief) && a.summary) {
        const sentences = String(a.summary).match(/[^.!?]+[.!?]+/g) || [a.summary];
        brief = sentences.slice(0, 2).join(' ').trim();
    }

    const saved = state.bookmarks.has(a.id);
    const url = safeUrl(a.url);
    const meta = catMeta(a.category);
    const fresh = isFresh(a.publishedAt);

    return `
        <article class="brief-card" data-id="${esc(a.id)}" style="--cat:${meta.color}">
            <div class="brief-head">
                <span class="brief-badge" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${getCategorySVG(a.category)}</svg></span>
                <h3 class="brief-title">
                    <a class="brief-title-link" href="${esc(articleHref(a.id))}" data-action="open-article" data-id="${esc(a.id)}">${esc(a.title)}</a>
                </h3>
                <button type="button" class="brief-save ${saved ? 'saved' : ''}" data-save-id="${esc(a.id)}" data-action="toggle-bookmark" data-id="${esc(a.id)}" aria-label="${saved ? 'Remove from reading list' : 'Save to reading list'}" aria-pressed="${saved}">${saved ? '★' : '☆'}</button>
            </div>
            <div class="brief-body">${insightText(brief) || 'No summary available.'}</div>
            <div class="brief-meta">
                <span class="card-source">${esc(a.source)}</span>
                <span class="dot" aria-hidden="true">•</span>
                <time datetime="${esc(a.publishedAt)}">${Core.timeAgo(a.publishedAt)}</time>
                ${fresh ? '<span class="badge-new">New</span>' : ''}
                ${url ? `<a class="brief-read" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Read <span aria-hidden="true">↗</span></a>` : ''}
            </div>
        </article>`;
}

function renderTrends() {
    const cats = {};
    const { items: filtered } = Core.personaFilter(state.articles, state.persona);
    filtered.forEach(a => { cats[a.category] = (cats[a.category] || 0) + 1; });
    const sorted = Object.entries(cats).sort((a, b) => b[1] - a[1]);
    const total = sorted.reduce((sum, [, n]) => sum + n, 0) || 1;
    const max = sorted[0]?.[1] || 1;

    const el = $('#trendsChart');
    if (!el) return;
    if (!sorted.length) {
        el.innerHTML = '<p style="color:var(--muted)">No data yet.</p>';
        return;
    }
    el.innerHTML = `
        <div class="trends-head">
            <h2>Category momentum</h2>
            <p>${total} stories in the current feed · top category: <strong>${esc(sorted[0][0])}</strong> (${Math.round((sorted[0][1] / total) * 100)}%)</p>
        </div>
        ${sorted.map(([c, n]) => {
            const pct = Math.round((n / total) * 100);
            const meta = catMeta(c);
            return `<div class="trend-row" style="--cat:${meta.color}">
                <span class="trend-label"><span class="cat-dot" aria-hidden="true"></span>${esc(c)}</span>
                <div class="trend-bar" role="img" aria-label="${esc(c)}: ${n} stories (${pct}%)"><div style="width:${Math.max(2, Math.round((n / max) * 100))}%"></div></div>
                <span class="trend-num">${n}<small>${pct}%</small></span>
            </div>`;
        }).join('')}`;
}

function renderCategoryDropdown() {
    const sel = $('#categoryFilter');
    if (!sel) return;
    const prev = sel.value;
    const cats = [...new Set(state.articles.map(a => a.category))].sort();
    sel.innerHTML = '<option value="">All categories</option>' + cats.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    if (cats.includes(prev)) sel.value = prev;
}

function renderDateDropdown() {
    const sel = $('#dateFilter');
    if (!sel) return;
    const prev = sel.value;
    const dates = [...new Set(state.articles.map(a => Core.localDateKey(a.publishedAt)).filter(Boolean))].sort().reverse();
    sel.innerHTML = '<option value="">All dates</option>' + dates.map(d => {
        const dateObj = new Date(d + 'T00:00:00');
        const formatted = Number.isNaN(dateObj.getTime())
            ? d
            : dateObj.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        return `<option value="${d}">${esc(formatted)}</option>`;
    }).join('');
    if (dates.includes(prev)) sel.value = prev;
}

/* ---------- Bookmarks (local + cloud, permanent) ---------- */
function loadLocalBookmarks() {
    state.bookmarks = new Map();
    try {
        const raw = JSON.parse(localStorage.getItem('bookmarks') || '[]');
        if (Array.isArray(raw)) {
            for (const item of raw) {
                if (typeof item === 'string') continue;   // skip legacy id-only format
                if (item && item.id) state.bookmarks.set(item.id, item);
            }
        }
    } catch { /* corrupt storage — start clean */ }
    updateReadingCount();
}

function updateReadingCount() {
    const badge = document.getElementById('readingCount');
    if (!badge) return;
    const n = state.bookmarks.size;
    badge.textContent = n > 0 ? String(n) : '';
    badge.classList.toggle('hidden', n === 0);
}

let _quotaWarned = false;
function saveLocalBookmarks() {
    const ok = safeSet('bookmarks', JSON.stringify([...state.bookmarks.values()]));
    if (!ok && !_quotaWarned) {
        _quotaWarned = true;
        toast('Browser storage full — new bookmarks will not persist after reload.', 'error');
    }
    updateReadingCount();
}

async function syncFromCloud() {
    if (!sb || !state.user) return true;
    const userId = state.user.id;
    const { data, error } = await sb.from('bookmarks').select('article_data').eq('user_id', userId);

    if (error) { toast('Failed to sync cloud bookmarks.', 'error'); return false; }
    const cloudIds = new Set();
    if (data) {
        for (const row of data) {
            const a = row.article_data;
            if (a && a.id) { state.bookmarks.set(a.id, a); cloudIds.add(a.id); }
        }
    }

    pruneStaleLocalBookmarks();
    saveLocalBookmarks();

    const toUpload = [];
    for (const [id, bm] of state.bookmarks) {
        if (!cloudIds.has(id)) toUpload.push([id, bm]);
    }

    let failed = 0;
    // Concurrency cap of 5
    for (let i = 0; i < toUpload.length; i += 5) {
        const batch = toUpload.slice(i, i + 5);
        const results = await Promise.allSettled(batch.map(async ([id, bm]) => {
            const { error } = await sb.from('bookmarks').upsert({ user_id: userId, article_id: id, article_data: bm });
            if (error) throw error;
        }));
        failed += results.filter(r => r.status === 'rejected').length;
    }

    if (failed > 0) {
        toast(`${failed} bookmark(s) failed to upload.`, 'error');
        return false;
    }

    saveLocalBookmarks();
    return true;
}

/** CSS.escape polyfill for older mobile browsers. */
function cssEscape(value) {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value);
    return String(value).replace(/[^a-zA-Z0-9_-]/g, ch => '\\' + ch);
}

/** Update every bookmark button for an article, wherever it is rendered. */
function refreshBookmarkButtons(id, saved) {
    const sel = cssEscape(id);
    const cardBtn = document.querySelector(`.save[data-save-id="${sel}"]`);
    if (cardBtn) {
        cardBtn.classList.toggle('saved', saved);
        cardBtn.setAttribute('aria-pressed', String(saved));
        cardBtn.innerHTML = saved ? '★ Saved' : '☆ Save';
    }
    const briefBtn = document.querySelector(`.brief-save[data-save-id="${sel}"]`);
    if (briefBtn) {
        briefBtn.classList.toggle('saved', saved);
        briefBtn.setAttribute('aria-pressed', String(saved));
        briefBtn.setAttribute('aria-label', saved ? 'Remove from reading list' : 'Save to reading list');
        briefBtn.textContent = saved ? '★' : '☆';
    }
    if (state.view === 'article') {
        const topBtn = document.getElementById('topSaveBtn');
        if (topBtn) {
            topBtn.classList.toggle('saved', saved);
            topBtn.setAttribute('aria-pressed', String(saved));
            topBtn.innerHTML = saved ? '★ Saved' : '☆ Save';
        }
        $$('#articleView .action-btn[data-action-kind="bookmark"]').forEach(b => {
            b.classList.toggle('active', saved);
            b.setAttribute('aria-pressed', String(saved));
            b.innerHTML = saved ? '★ Saved to Library' : '☆ Save to Library';
        });
    }
}

window.toggleBookmark = async function (id, event) {
    if (event) event.stopPropagation();
    if (!id) return;
    if (state._bmBusy?.has(id)) return;
    (state._bmBusy = state._bmBusy || new Set()).add(id);

    try {
        const article = state.articles.find(a => a.id === id) || state.bookmarks.get(id) || (state.lastViewedArticle?.id === id ? state.lastViewedArticle : null);
        if (!article) return;

        const isSaved = state.bookmarks.has(id);

        if (isSaved) {
            state.bookmarks.delete(id);
            if (sb && state.user) {
                const { error } = await sb.from('bookmarks').delete().eq('user_id', state.user.id).eq('article_id', id);
                if (error) toast('Cloud delete failed — removed locally only.', 'error');
            }
        } else {
            const snapshot = { ...article, savedAt: new Date().toISOString() };
            state.bookmarks.set(id, snapshot);
            if (sb && state.user) {
                const { error } = await sb.from('bookmarks').upsert({ user_id: state.user.id, article_id: id, article_data: snapshot });
                if (error) toast('Cloud save failed — bookmark kept locally this session.', 'error');
            }
        }
        saveLocalBookmarks();
        refreshBookmarkButtons(id, !isSaved);

        if (state.view === 'reading') renderFeed();
    } finally {
        state._bmBusy.delete(id);
    }
};

/* ---------- Auth ---------- */
async function initAuth() {
    let lastFocused = null;
    const modal = $('#authModal');
    const closeModals = () => {
        modal?.classList.add('hidden');
        if ($('#authStatus')) $('#authStatus').textContent = '';
        if (lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus();
    };
    const open = () => {
        lastFocused = document.activeElement;
        modal?.classList.remove('hidden');
        if (!$('#signupView')?.classList.contains('hidden')) $('#signupUsername')?.focus();
        else if (!$('#forgotView')?.classList.contains('hidden')) $('#forgotUsername')?.focus();
        else if (!$('#recoveryView')?.classList.contains('hidden')) $('#recoveryPassword')?.focus();
        else $('#loginUsername')?.focus();
    };
    window.openAuthModal = open;

    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && modal && !modal.classList.contains('hidden')) closeModals();
    });

    // Init password toggle ARIA state on load
    $$('.pwd-toggle').forEach(t => {
        t.setAttribute('aria-pressed', 'false');
        t.setAttribute('aria-label', 'Show password');
    });
    // Single delegated password toggle
    modal?.addEventListener('click', e => {
        const t = e.target.closest('.pwd-toggle');
        if (!t) return;
        const input = document.getElementById(t.dataset.pwd);
        if (!input) return;
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        t.setAttribute('aria-pressed', String(show));
        t.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });

    const authBtn = $('#authBtn');
    if (authBtn) authBtn.addEventListener('click', () => {
        if (state.user && sb) { sb.auth.signOut(); return; }
        open();
    });
    const on = (sel, ev, fn) => { const el = $(sel); if (el) el[ev] = fn; };

    on('#authClose', 'onclick', closeModals);
    on('#authClose2', 'onclick', closeModals);
    if (modal) modal.addEventListener('click', (e) => { if (e.target === modal) closeModals(); });

    on('#tabLogin', 'onclick', () => switchTab('login'));
    on('#tabSignup', 'onclick', () => switchTab('signup'));
    on('#btnForgot', 'onclick', () => switchTab('forgot'));
    on('#btnBackToLogin', 'onclick', () => switchTab('login'));

    function switchTab(which) {
        ['loginView', 'signupView', 'forgotView', 'recoveryView'].forEach(id => {
            const el = $('#' + id); if (el) el.classList.add('hidden');
        });
        const toggle = (id, visible) => { const el = $('#' + id); if (el) el.classList.toggle('hidden', !visible); };
        toggle('loginView', which === 'login');
        toggle('signupView', which === 'signup');
        toggle('forgotView', which === 'forgot');
        toggle('recoveryView', which === 'recovery');

        const tabL = $('#tabLogin'), tabS = $('#tabSignup');
        if (tabL) { tabL.classList.toggle('active', which === 'login'); tabL.setAttribute('aria-selected', String(which === 'login')); }
        if (tabS) { tabS.classList.toggle('active', which === 'signup'); tabS.setAttribute('aria-selected', String(which === 'signup')); }

        const stat = $('#authStatus'); if (stat) stat.textContent = '';
    }

    if (!sb) {
        const authSpan = $('#authBtn')?.querySelector('span');
        if (authSpan) authSpan.textContent = 'Local only';
        const localOnly = () => { if ($('#authStatus')) { $('#authStatus').style.color = '#f59e0b'; $('#authStatus').textContent = 'Cloud accounts are not configured.'; } };
        ['loginForm', 'signupForm', 'forgotForm', 'recoveryForm'].forEach(id => {
            const f = $('#' + id); if (f) f.onsubmit = e => { e.preventDefault(); localOnly(); };
        });
        return;
    }

    if ($('#loginForm')) $('#loginForm').onsubmit = async e => {
        e.preventDefault();
        const email = $('#loginUsername').value.trim();
        const pass = $('#loginPassword').value;
        $('#authStatus').style.color = '#ef4444';
        if (!/.+@.+\..+/.test(email) || !pass) { $('#authStatus').textContent = 'Enter a valid email and password.'; return; }

        try {
            const { error } = await sb.auth.signInWithPassword({ email, password: pass });
            if (error) { $('#authStatus').textContent = error.message; return; }
            closeModals();
        } catch {
            $('#authStatus').textContent = 'Network error. Please try again.';
        }
    };

    if ($('#signupForm')) $('#signupForm').onsubmit = async e => {
        e.preventDefault();
        const email = $('#signupUsername').value.trim();
        const pass = $('#signupPassword').value;
        $('#authStatus').style.color = '#ef4444';
        if (!/.+@.+\..+/.test(email)) { $('#authStatus').textContent = 'Enter a valid email.'; return; }
        if (pass.length < 8) { $('#authStatus').textContent = 'Password must be at least 8 characters.'; return; }

        try {
            const { data, error } = await sb.auth.signUp({ email, password: pass, options: { emailRedirectTo: location.origin + buildPath('/today') } });
            if (error) { $('#authStatus').textContent = error.message; return; }
            $('#authStatus').style.color = '#10b981';
            $('#authStatus').textContent = data.session ? 'Account created. You are signed in.' : 'Check your email to confirm your account.';
            if (data.session) closeModals();
        } catch {
            $('#authStatus').textContent = 'Network error. Please try again.';
        }
    };

    if ($('#forgotForm')) $('#forgotForm').onsubmit = async e => {
        e.preventDefault();
        const email = $('#forgotUsername').value.trim();
        if (!/.+@.+\..+/.test(email)) { $('#authStatus').textContent = 'Enter a valid email.'; return; }

        try {
            const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + buildPath('/today') });
            $('#authStatus').style.color = error ? '#ef4444' : '#10b981';
            $('#authStatus').textContent = error ? error.message : 'Reset link sent. Check your inbox.';
        } catch {
            $('#authStatus').style.color = '#ef4444';
            $('#authStatus').textContent = 'Network error. Please try again.';
        }
    };

    if ($('#recoveryForm')) $('#recoveryForm').onsubmit = async e => {
        e.preventDefault();
        const pass = $('#recoveryPassword').value;
        if (pass.length < 8) { $('#authStatus').textContent = 'Min 8 characters.'; return; }

        try {
            const { error } = await sb.auth.updateUser({ password: pass });
            $('#authStatus').style.color = error ? '#ef4444' : '#10b981';
            $('#authStatus').textContent = error ? error.message : 'Password updated. Please sign in.';
            if (!error) setTimeout(() => { switchTab('login'); }, 1200);
        } catch {
            $('#authStatus').style.color = '#ef4444';
            $('#authStatus').textContent = 'Network error. Please try again.';
        }
    };

    sb.auth.onAuthStateChange((event, session) => {
        if (event === 'PASSWORD_RECOVERY') {
            switchTab('recovery');
            open();
        } else if (['SIGNED_IN', 'SIGNED_OUT', 'INITIAL_SESSION'].includes(event)) {
            setUser(session?.user ?? null).catch(console.error);
        }
    });

    try {
        const { data: { session } } = await sb.auth.getSession();
        setUser(session?.user ?? null).catch(console.error);
    } catch (e) {
        console.warn('Failed to get initial session:', e);
    }
}

let lastUserId = null;
async function setUser(u) {
    const changed = (u?.id ?? null) !== lastUserId;
    const signingOut = !u && lastUserId !== null;
    state.user = u;

    const authSpan = $('#authBtn')?.querySelector('span');
    if (authSpan) authSpan.textContent = u ? 'Sign out' : 'Sign in';

    if (!changed && !signingOut) return;

    let syncedOk = true;
    try {
        if (u) {
            syncedOk = await syncFromCloud();
        } else {
            loadLocalBookmarks();
        }
    } catch (e) {
        syncedOk = false;
        console.error('Sync failed:', e);
        toast('Could not sync bookmarks — will retry on next change.', 'error');
    }

    if (syncedOk) lastUserId = u?.id ?? null;
    renderFeed();
}

/* ---------- Manual Refresh ---------- */
let _refreshBusy = false;
window.doRefresh = async function () {
    if (_refreshBusy) return false;
    _refreshBusy = true;
    const btn = $('#refreshBtn');
    if (btn) { btn.disabled = true; btn.style.opacity = '0.6'; }
    try {
        const success = await loadNews();
        if (success) toast('News data reloaded from server.', 'success');
        else toast('Failed to reload news data.', 'error');
        return success;
    } finally {
        _refreshBusy = false;
        if (btn) { btn.disabled = false; btn.style.opacity = ''; }
    }
};

function initRefresh() {
    const btn = $('#refreshBtn');
    if (btn) btn.addEventListener('click', window.doRefresh);
}

/* ---------- Command palette (Ctrl/⌘ K) ---------- */

const VIEW_SHORTCUTS = [
    { view: 'today', label: 'Today', hint: 'g t' },
    { view: 'weekly', label: 'Weekly', hint: 'g w' },
    { view: 'briefing', label: 'Briefing', hint: 'g b' },
    { view: 'research', label: 'Research', hint: 'g r' },
    { view: 'tools', label: 'Tools & Releases', hint: 'g o' },
    { view: 'trends', label: 'Trends', hint: 'g n' },
    { view: 'radar', label: 'Technology Radar', hint: 'g d' },
    { view: 'github', label: 'GitHub Trending', hint: 'g h' },
    { view: 'jobs', label: 'Job Radar', hint: 'g j' },
    { view: 'reading', label: 'Reading List', hint: 'g l' }
];

const PALETTE_ACTIONS = [
    { id: 'toggle-theme', label: 'Toggle light / dark theme', kind: 'action', icon: 'moon' },
    { id: 'toggle-persona', label: 'Switch persona (Engineer ↔ Founder)', kind: 'action', icon: 'swap' },
    { id: 'refresh', label: 'Refresh news data', kind: 'action', icon: 'refresh' },
    { id: 'chat', label: 'Ask the AI assistant', kind: 'action', icon: 'chat' },
    { id: 'help', label: 'Keyboard shortcuts', kind: 'action', icon: 'keyboard' }
];

function paletteIcon(kind) {
    const icons = {
        clock: '<circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline>',
        spark: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>',
        user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle>',
        moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>',
        swap: '<polyline points="17 1 21 5 17 9"></polyline><path d="M3 11V9a4 4 0 0 1 4-4h14"></path><polyline points="7 23 3 19 7 15"></polyline><path d="M21 13v2a4 4 0 0 1-4 4H3"></path>',
        refresh: '<path d="M21 2v6h-6"></path><path d="M3 12a9 9 0 1 0 2-5.3L2 12"></path>',
        chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>',
        keyboard: '<rect x="2" y="4" width="20" height="16" rx="2"></rect><path d="M6 8h.01M10 8h.01M14 8h.01M18 8h.01M8 12h.01M12 12h.01M16 12h.01M7 16h10"></path>'
    };
    return `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icons[kind] || icons.clock}</svg>`;
}

let paletteItems = [];
let paletteIndex = 0;

function buildPaletteItems(query) {
    const q = String(query || '').trim();
    const items = [];
    const push = (it) => items.push(it);

    for (const v of VIEW_SHORTCUTS) {
        push({ kind: 'view', id: v.view, title: v.label, sub: 'Go to view', hint: v.hint, icon: paletteIcon('clock'), run: () => navigateTo(v.view) });
    }
    for (const a of PALETTE_ACTIONS) {
        push({ kind: 'action', id: a.id, title: a.label, sub: 'Action', icon: paletteIcon(a.icon), run: () => runPaletteAction(a.id) });
    }
    if (!q) {
        // Recent / top stories
        const top = (state.articles || []).slice().sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0)).slice(0, 5);
        for (const a of top) push({ kind: 'article', id: a.id, title: a.title, sub: `${a.source} · ${a.category}`, icon: paletteIcon('clock'), run: () => openArticle(a.id) });
        return items;
    }
    // Article search — fuzzy title match, then full-text, then category/tag matches.
    const hay = (state.articles || []).map(a => ({ a, m: Core.fuzzyMatch(q, a.title) }));
    const byFuzz = hay.filter(x => x.m).sort((x, y) => y.m.score - x.m.score).slice(0, 8);
    const seenIds = new Set(byFuzz.map(x => x.a.id));
    for (const { a } of byFuzz) push({ kind: 'article', id: a.id, title: a.title, sub: `${a.source} · ${a.category}`, icon: paletteIcon('clock'), run: () => openArticle(a.id) });
    const ql = q.toLowerCase();
    const catMatch = (state.articles || []).filter(a => !seenIds.has(a.id) && a.category && a.category.toLowerCase().includes(ql)).slice(0, 4);
    for (const a of catMatch) { seenIds.add(a.id); push({ kind: 'article', id: a.id, title: a.title, sub: `${a.category} · ${a.source}`, icon: paletteIcon('clock'), run: () => openArticle(a.id) }); }
    if (seenIds.size < 8) {
        const full = Core.searchArticles(q, state.articles || []).slice(0, 8).filter(a => !seenIds.has(a.id));
        for (const a of full) push({ kind: 'article', id: a.id, title: a.title, sub: `${a.source} · ${a.category}`, icon: paletteIcon('clock'), run: () => openArticle(a.id) });
    }
    // Keep palette focused: fuzzy-score commands.
    if (!items.length) return items;
    const cmds = items.filter(it => it.kind !== 'article');
    return [...items.filter(it => it.kind === 'article').slice(0, 8), ...cmds].filter(it => {
        if (q.length < 2) return true;
        if (it.kind === 'article') return true;
        return Core.fuzzyScore(q, it.title) > 0 || it.title.toLowerCase().includes(q.toLowerCase());
    });
}

function renderPalette(query) {
    const list = $('#paletteList');
    if (!list) return;
    paletteItems = buildPaletteItems(query);
    paletteIndex = Math.max(0, Math.min(paletteIndex, paletteItems.length - 1));
    if (!paletteItems.length) {
        list.innerHTML = `<li class="palette-empty">No matches for “${esc(query)}”. Try a story title, a view name, or “dark”.</li>`;
        return;
    }
    const groups = [
        { label: 'Stories', items: paletteItems.filter(i => i.kind === 'article') },
        { label: 'Go to', items: paletteItems.filter(i => i.kind === 'view') },
        { label: 'Actions', items: paletteItems.filter(i => i.kind === 'action') }
    ].filter(g => g.items.length);

    let idx = 0;
    list.innerHTML = groups.map(g => `
        <li class="palette-group" role="presentation">${g.label}</li>
        ${g.items.map(it => {
            const i = idx++;
            const active = i === paletteIndex;
            return `<li class="palette-item${active ? ' active' : ''}" role="option" aria-selected="${active}" data-palette-index="${i}" id="palette-opt-${i}">
                <span class="palette-item-icon">${it.icon}</span>
                <span class="palette-item-text"><span class="palette-item-title">${esc(it.title)}</span><span class="palette-item-sub">${esc(it.sub || '')}</span></span>
                ${it.hint ? `<kbd>${esc(it.hint)}</kbd>` : ''}
            </li>`;
        }).join('')}
    `).join('');
    const activeEl = list.querySelector('.palette-item.active');
    if (activeEl && typeof activeEl.scrollIntoView === 'function') activeEl.scrollIntoView({ block: 'nearest' });
    const input = $('#paletteInput');
    if (input && activeEl) input.setAttribute('aria-activedescendant', activeEl.id);
}

function openPalette() {
    const el = $('#palette');
    if (!el) return;
    el.classList.remove('hidden');
    const input = $('#paletteInput');
    if (input) { input.value = ''; input.focus(); }
    paletteIndex = 0;
    renderPalette('');
    document.body.classList.add('no-scroll');
}

function closePalette() {
    const el = $('#palette');
    if (!el) return;
    el.classList.add('hidden');
    document.body.classList.remove('no-scroll');
}

function runPaletteSelection(i) {
    const it = paletteItems[i];
    if (!it) return;
    closePalette();
    try { it.run(); } catch (e) { console.warn('palette action failed', e); }
}

function runPaletteAction(id) {
    switch (id) {
        case 'toggle-theme': { const b = $('#themeBtn'); if (b) b.click(); break; }
        case 'toggle-persona': { const cur = state.persona; const p = cur === 'engineer' ? 'founder' : 'engineer'; setPersona(p); break; }
        case 'refresh': window.doRefresh?.(); break;
        case 'chat': window.toggleChatPanel?.(true); break;
        case 'help': showShortcuts(); break;
    }
}

function showShortcuts() {
    const html = `
        <ul class="shortcuts-list">
            <li><kbd>⌘</kbd><kbd>K</kbd> / <kbd>Ctrl</kbd><kbd>K</kbd><span>Command palette</span></li>
            <li><kbd>/</kbd><span>Focus search</span></li>
            <li><kbd>g</kbd> then <kbd>t</kbd><span>Today</span></li>
            <li><kbd>g</kbd> then <kbd>w</kbd><span>Weekly</span></li>
            <li><kbd>g</kbd> then <kbd>b</kbd><span>Briefing</span></li>
            <li><kbd>g</kbd> then <kbd>r</kbd><span>Research</span></li>
            <li><kbd>g</kbd> then <kbd>d</kbd><span>Technology Radar</span></li>
            <li><kbd>t</kbd><span>Toggle light / dark theme</span></li>
            <li><kbd>[</kbd> / <kbd>]</kbd><span>Previous / next story</span></li>
            <li><kbd>s</kbd><span>Save the current story (article view)</span></li>
            <li><kbd>?</kbd><span>This help</span></li>
            <li><kbd>Esc</kbd><span>Close palette / dialog</span></li>
        </ul>`;
    if ($('#policyTitle')) $('#policyTitle').textContent = 'Keyboard shortcuts';
    if ($('#policyContent')) $('#policyContent').innerHTML = html;
    document.querySelector('#policyModal .modal-content')?.classList.add('modal-content--shortcuts');
    $('#policyModal')?.classList.remove('hidden');
}

function initPalette() {
    const el = $('#palette');
    const input = $('#paletteInput');
    if (!el || !input) return;

    $('#openPaletteBtn')?.addEventListener('click', () => openPalette());

    input.addEventListener('input', () => { paletteIndex = 0; renderPalette(input.value); });

    input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); paletteIndex = Math.min(paletteIndex + 1, paletteItems.length - 1); renderPalette(input.value); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); paletteIndex = Math.max(paletteIndex - 1, 0); renderPalette(input.value); }
        else if (e.key === 'Enter') { e.preventDefault(); runPaletteSelection(paletteIndex); }
        else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
    });

    el.addEventListener('click', (e) => {
        if (e.target === el) { closePalette(); return; }
        const item = e.target.closest('.palette-item');
        if (item) runPaletteSelection(Number(item.dataset.paletteIndex));
    });

    document.addEventListener('keydown', (e) => {
        const open = !el.classList.contains('hidden');
        if (e.key === 'Escape' && open) { closePalette(); return; }
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
            e.preventDefault();
            open ? closePalette() : openPalette();
            return;
        }
        if (e.key === '?' && !isTypingTarget(e.target) && !open) { e.preventDefault(); showShortcuts(); }
    });
}

function isTypingTarget(target) {
    const tag = target && target.tagName;
    return Boolean(target && (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable));
}

/* ---------- Persona setter (shared by button + palette) ---------- */
function setPersona(p) {
    if (p !== 'engineer' && p !== 'founder') return;
    if (state.persona === p) return;
    $$('.persona-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.persona === p);
        b.setAttribute('aria-pressed', String(b.dataset.persona === p));
    });
    state.persona = p;
    safeSet('persona', state.persona);
    state.briefCategory = null;
    updateHeader();
    renderFeed();
}

/* ---------- Sort / feed mode ---------- */

function setSort(mode) {
    if (!['newest', 'relevance', 'foryou'].includes(mode)) return;
    state.sort = mode;
    safeSet('sort', mode);
    $$('#sortToggle .seg-btn').forEach(b => {
        const on = b.dataset.sort === mode;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
    });
    renderFeed();
}

function initSort() {
    $$('#sortToggle .seg-btn').forEach(b => b.addEventListener('click', () => setSort(b.dataset.sort)));
    const cur = state.sort;
    $$('#sortToggle .seg-btn').forEach(b => {
        const on = b.dataset.sort === cur;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
    });
    // Active filter chips (keyword + category + date + persona fallback)
    document.addEventListener('click', (e) => {
        const chip = e.target.closest('.filter-chip');
        if (!chip) return;
        const kind = chip.dataset.chipKind;
        if (kind === 'keyword') { state.keyword = ''; renderFeed(); }
        else if (kind === 'category' && $('#categoryFilter')) { $('#categoryFilter').value = ''; renderFeed(); }
        else if (kind === 'date' && $('#dateFilter')) { $('#dateFilter').value = ''; renderFeed(); }
        else if (kind === 'cluster') { state.cluster = null; renderFeed(); }
        else if (kind === 'keyword-suggestion') {
            state.keyword = state.keyword === (chip.dataset.chipValue || '') ? '' : (chip.dataset.chipValue || '');
            renderFeed();
        }
    });
}

function topKeywords(list, limit = 4) {
    const counts = {};
    for (const a of (list || [])) {
        for (const w of Core.signalTokens(a.title || '')) {
            if (w.length > 3) counts[w] = (counts[w] || 0) + 1;
        }
    }
    return Object.entries(counts).filter(([, n]) => n >= 2).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, limit).map(([w]) => w);
}

function renderFilterChips() {
    const el = document.getElementById('activeFilters');
    if (!el) return;
    const chips = [];
    if (state.cluster) chips.push({ kind: 'cluster', label: `Thread: ${state.cluster}`, value: state.cluster });
    if (state.keyword) chips.push({ kind: 'keyword', label: `Keyword: ${state.keyword}`, value: state.keyword });
    const cat = $('#categoryFilter')?.value;
    if (cat) chips.push({ kind: 'category', label: cat, value: cat });
    const date = $('#dateFilter')?.value;
    if (date) chips.push({ kind: 'date', label: `Date: ${date}`, value: date });
    // Suggest the most repeated title words as one-tap keyword filters.
    if (!state.keyword) {
        for (const kw of topKeywords(state._currentList || state.articles)) {
            chips.push({ kind: 'keyword-suggestion', label: kw, value: kw });
        }
    }
    el.innerHTML = chips.map(c => `<button type="button" class="filter-chip${c.kind === 'keyword-suggestion' ? ' filter-chip--suggest' : ''}" data-chip-kind="${esc(c.kind)}" data-chip-value="${esc(c.value || '')}">${c.kind === 'keyword-suggestion' ? '#' : ''}${esc(c.label)}${c.kind === 'keyword-suggestion' ? '' : '<span aria-hidden="true">✕</span>'}</button>`).join('');
}

/* ---------- Reading progress bar + article key-hint ---------- */

function initReadingProgress() {
    const bar = document.createElement('div');
    bar.id = 'readingProgress';
    bar.className = 'reading-progress hidden';
    bar.setAttribute('aria-hidden', 'true');
    document.body.appendChild(bar);
    let ticking = false;
    const update = () => {
        ticking = false;
        if (state.view !== 'article') { bar.classList.add('hidden'); return; }
        const doc = document.documentElement;
        const max = doc.scrollHeight - doc.clientHeight;
        const pct = max > 0 ? Math.min(1, Math.max(0, doc.scrollTop / max)) : 0;
        bar.classList.remove('hidden');
        bar.style.transform = `scaleX(${pct})`;
    };
    window.addEventListener('scroll', () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(update);
    }, { passive: true });
    window.addEventListener('resize', update);
    window.__updateReadingProgress = update;
}

/* ---------- Global keyboard shortcuts (g-nav, t, ?) ---------- */

function initShortcuts() {
    let pendingG = false;
    let gTimer = null;
    const G_VIEWS = {
        t: 'today', w: 'weekly', b: 'briefing', r: 'research', o: 'tools',
        n: 'trends', d: 'radar', h: 'github', j: 'jobs', l: 'reading'
    };
    document.addEventListener('keydown', (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (isTypingTarget(e.target)) return;
        const k = e.key.toLowerCase();

        if (pendingG) {
            pendingG = false;
            clearTimeout(gTimer);
            if (G_VIEWS[k]) { e.preventDefault(); navigateTo(G_VIEWS[k]); return; }
        }
        if (k === 'g') {
            pendingG = true;
            gTimer = setTimeout(() => { pendingG = false; }, 900);
            return;
        }
        if (k === '/') { e.preventDefault(); $('#searchInput')?.focus(); return; }
        if (k === 't') { e.preventDefault(); $('#themeBtn')?.click(); return; }
        if (k === 's' && state.view === 'article' && state.currentArticleId) {
            e.preventDefault();
            window.toggleBookmark(state.currentArticleId, e);
            return;
        }
        if (state.view === 'article' && (k === '[' || k === ']')) {
            const art = state.articles.find(a => a.id === state.currentArticleId);
            if (!art) return;
            const nav = articleNavButtons(art);
            const target = k === '[' ? nav.prev : nav.next;
            if (target) { e.preventDefault(); openArticle(target.id); }
        }
    });
}

/* ---------- Chatbot (Local Data Search) ---------- */
function initChat() {
    const panel = $('#chatPanel'), msgs = $('#chatMessages');
    if (!panel || !msgs) return;

    const toggleChat = (forceOpen) => {
        const show = forceOpen === true ? true : panel.classList.contains('hidden');
        panel.classList.toggle('hidden', !show);
        $('#chatToggle')?.setAttribute('aria-expanded', String(show));
        if (show) {
            if (!msgs.childElementCount) {
                addMsg('ai', "Hi! I'm the **Pulse assistant**. Ask me about today's news (try *OpenAI*, *RAG* or *agents*) or type **help** to see what I can do.");
            }
            setTimeout(() => $('#chatInput')?.focus(), 60);
        }
    };
    window.toggleChatPanel = (open) => {
        if (open === undefined) { toggleChat(); return; }
        toggleChat(open === true);
    };

    /** "Ask AI about this" — opens the chat with a ready-made brief of the article. */
    window.askAboutArticle = (article) => {
        toggleChat(true);
        if (!article) return;
        const ins = article.insights || {};
        const eng = insightText(ins.engineerSummary);
        const fnd = insightText(ins.founderSummary);
        const what = insightText(ins.whatHappened) || insightText(article.summary);
        const trim = (t, n = 220) => (t.length > n ? t.slice(0, n).replace(/\s+\S*$/, '') + '…' : t);
        const parts = [];
        parts.push(`**${String(article.title || '').replace(/[*_`~]/g, '')}**`);
        parts.push(`*${String(article.source || 'Unknown').replace(/[*_`~]/g, '')} · ${String(article.category || 'General AI').replace(/[*_`~]/g, '')}*`);
        if (what) parts.push(trim(what));
        if (eng) parts.push('**For engineers\n' + trim(eng) + '**');
        if (fnd) parts.push('**For founders\n' + trim(fnd) + '**');
        parts.push(`_${(article.url ? 'Open the original source for the full story.' : 'No source link available.')}_`);
        addMsg('ai', parts.join('\n\n'));
    };

    const chatToggle = $('#chatToggle');
    if (chatToggle) {
        chatToggle.setAttribute('aria-expanded', 'false');
        chatToggle.setAttribute('aria-controls', 'chatPanel');
        chatToggle.addEventListener('click', () => toggleChat());
    }
    if ($('#chatClose')) $('#chatClose').addEventListener('click', () => toggleChat(false));
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && !panel.classList.contains('hidden')) { toggleChat(false); chatToggle?.focus(); }
    });

    let isChatPending = false;
    async function submitChat() {
        if (isChatPending) return;
        const input = $('#chatInput');
        const text = input.value.trim();
        if (!text) return;

        isChatPending = true;
        input.value = '';
        addMsg('user', text);

        const sysMsg = addMsg('sys', 'Searching local data...');
        const submitBtn = $('#chatForm button[type="submit"]');
        if (submitBtn) submitBtn.disabled = true;

        // Simulate short delay for UX
        setTimeout(() => {
            try {
                const answer = searchLocalData(text);
                if (sysMsg) sysMsg.remove();
                addMsg('ai', answer);
            } catch (err) {
                console.error(err);
                if (sysMsg) sysMsg.remove();
                addMsg('ai', 'Sorry, something went wrong.');
            } finally {
                isChatPending = false;
                if (submitBtn) submitBtn.disabled = false;
            }
        }, 350);
    }

    if ($('#chatForm')) $('#chatForm').onsubmit = (e) => { e.preventDefault(); submitChat(); };

    function addMsg(role, text) {
        const div = document.createElement('div');
        div.className = `msg ${role}`;

        if (role === 'user') {
            div.textContent = text; // Prevent XSS
        } else {
            // searchLocalData returns raw text with \n; format it safely
            const safeText = esc(text)
                .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
                .replace(/\*(.*?)\*/g, '<em>$1</em>');
            div.innerHTML = safeText.replace(/\n/g, '<br>');
        }

        msgs.appendChild(div);
        msgs.scrollTop = msgs.scrollHeight;
        return div;
    }
}

function searchLocalData(query) {
    const q = String(query || '').toLowerCase();

    // 1. Answer App Feature Questions
    if (/^\s*(help|what can i do|what is this app|how (to|can) (i|you)|features)\s*[?.!]?\s*$/i.test(q.trim())) {
        return "Welcome to **AI Pulse**, your free daily source for AI engineering news! Here is what you can do:\n\n" +
            "• **Today's Overview**: See the freshest AI engineering news from the last 7 days.\n" +
            "• **Weekly Overview**: View everything collected in the last 7 days.\n" +
            "• **Briefing / Research / Tools**: Filter news by category.\n" +
            "• **Trends / Radar**: See which topics and tools are most active.\n" +
            "• **GitHub / Jobs**: Trending repos and open AI roles.\n" +
            "• **Reading List**: Click '☆ Save' on any card to save it permanently.\n\n" +
            "Ask me about a specific topic (e.g., 'OpenAI', 'RAG', 'agents', 'GPU') to search the news!";
    }

    // 2. Search for News Articles & Bookmarks
    const allArticles = [...(state.articles || []), ...state.bookmarks.values()];
    const uniqueArticles = Array.from(new Map(allArticles.map(a => [a.id, a])).values());

    if (uniqueArticles.length === 0) {
        return "I don't have any news data loaded right now. Please wait for the daily sync or click the refresh button.";
    }

    const words = Core.tokenize(q);
    if (words.length === 0) {
        return "I'm not sure what you're looking for. Try asking about 'OpenAI', 'agents', or 'what can I do here?'.";
    }

    const matches = Core.searchArticles(q, uniqueArticles);
    if (matches.length === 0) {
        return "I couldn't find any recent news matching those keywords in today's data.";
    }

    let response = `I found ${matches.length} article${matches.length === 1 ? '' : 's'} matching your query:\n\n`;

    matches.slice(0, 4).forEach(m => { // limit to top 4
        const ins = m.insights || {};
        const rawSum = insightText(ins.engineerSummary) || insightText(ins.founderSummary) || insightText(m.summary) || 'No summary available.';
        const strip = (s) => String(s || '').replace(/[*_`~]/g, '');
        const safeTitle = strip(m.title);
        const safeCat = strip(m.category || 'General AI');
        const safeSource = strip(m.source || 'Unknown');
        const slicedSum = rawSum.length > 150 ? rawSum.slice(0, 150).replace(/\s+\S*$/, '') + '…' : rawSum;
        const safeSum = strip(slicedSum);

        response += `• **${safeTitle}**\n`;
        response += `*${safeCat} | ${safeSource}*\n`;
        response += `${safeSum}\n\n`;
    });

    if (matches.length > 4) {
        response += `*...and ${matches.length - 4} more. Use the search bar to see all results.*`;
    }

    return response;
}

/* ---------- Copy TL;DR ---------- */

/** Build a crisp, shareable TL;DR for a story. */
function buildTldr(article) {
    if (!article) return '';
    const ins = article.insights || {};
    const points = Core.summaryPoints(
        state.persona === 'engineer' ? ins.engineerSummary : ins.founderSummary,
        ins.engineerSummary || article.summary || ''
    ).filter(p => p && p !== Core.GENERIC_POINT);
    const head = `**${article.title}**\n_${article.source || 'Unknown'} · ${article.category || 'General AI'} · ${fmtDate(article.publishedAt)}_`;
    const bullets = points.map(p => `- ${p}`).join('\n');
    return `${head}\n${bullets}\n${article.url || ''}`.trim();
}

async function copyTldr(article, btn) {
    const text = buildTldr(article);
    if (!text) { toast('Nothing to copy for this story.', 'error'); return; }
    let ok = false;
    try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
            ok = true;
        }
    } catch { ok = false; }
    if (!ok) {
        // Fallback for browsers without the async clipboard API.
        try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.cssText = 'position:absolute;left:-9999px;top:0;';
            document.body.appendChild(ta);
            ta.select();
            ok = document.execCommand('copy');
            ta.remove();
        } catch { ok = false; }
    }
    if (ok) {
        toast('TL;DR copied to clipboard', 'success');
        if (btn) {
            const original = btn.innerHTML;
            btn.classList.add('copied');
            btn.innerHTML = `${btn.innerHTML.replace(/Copy TL;DR\s*$/, 'Copied ✓')}`;
            setTimeout(() => { btn.classList.remove('copied'); btn.innerHTML = original; }, 1600);
        }
    } else {
        toast('Could not access the clipboard — copy manually.', 'error');
    }
}

/* ---------- Policies ---------- */
function initPolicies() {
    const policies = {
        privacy: `
            <h3>Privacy Policy</h3>
            <p>AI Engineer Pulse collects minimal data to provide you with the best experience:</p>
            <ul>
                <li><strong>Local Data:</strong> Bookmarks, theme preferences, and notes are stored locally in your browser.</li>
                <li><strong>Cloud Data (Optional):</strong> If you create an account, your email and bookmarks are stored in Supabase.</li>
                <li><strong>No Tracking:</strong> We do not use third-party trackers, analytics, or sell your data.</li>
            </ul>
            <p>You can delete your account and all associated data at any time by contacting the author.</p>
        `,
        terms: `
            <h3>Terms of Service</h3>
            <p>By using AI Engineer Pulse, you agree to the following terms:</p>
            <ul>
                <li><strong>Information Accuracy:</strong> News articles are collected automatically from public RSS feeds. We do not guarantee the accuracy, completeness, or reliability of the news.</li>
                <li><strong>Acceptable Use:</strong> You agree not to abuse the platform, scrape the website excessively, or use it for illegal purposes.</li>
                <li><strong>AI Summaries:</strong> Summaries are generated by AI models and may contain inaccuracies. Always read the original source article.</li>
            </ul>
            <p>These terms are subject to change without notice.</p>
        `
    };

    const showPolicy = (type) => {
        if ($('#policyTitle')) $('#policyTitle').textContent = type === 'privacy' ? 'Privacy Policy' : 'Terms of Service';
        if ($('#policyContent')) $('#policyContent').innerHTML = policies[type];
        document.querySelector('#policyModal .modal-content')?.classList.remove('modal-content--shortcuts');
        if ($('#policyModal')) $('#policyModal').classList.remove('hidden');
    };

    const privacyLink = $('#privacyLink');
    const termsLink = $('#termsLink');
    if (privacyLink) privacyLink.addEventListener('click', (e) => { e.preventDefault(); showPolicy('privacy'); });
    if (termsLink) termsLink.addEventListener('click', (e) => { e.preventDefault(); showPolicy('terms'); });
    if ($('#policyClose')) $('#policyClose').addEventListener('click', () => $('#policyModal')?.classList.add('hidden'));

    // Close policy modal when clicking on the dark empty space (backdrop)
    if ($('#policyModal')) $('#policyModal').addEventListener('click', (e) => {
        if (e.target.id === 'policyModal') $('#policyModal').classList.add('hidden');
    });
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && $('#policyModal') && !$('#policyModal').classList.contains('hidden')) {
            $('#policyModal').classList.add('hidden');
            privacyLink?.focus();
        }
    });
}

/* ---------- Global event delegation (no inline handlers → strict CSP friendly) ---------- */
function onDelegatedClick(e) {
    // fallback for article card images that fail to load (replaces inline onerror)
    const actionEl = e.target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.dataset.action;

    switch (action) {
        case 'open-article': {
            // Let modified clicks (new tab etc.) behave natively.
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button === 1) return;
            e.preventDefault();
            openArticle(actionEl.dataset.id);
            break;
        }
        case 'toggle-bookmark': {
            e.preventDefault();
            window.toggleBookmark(actionEl.dataset.id, e);
            break;
        }
        case 'go-back': {
            e.preventDefault();
            window.goBackFromArticle();
            break;
        }
        case 'go-home': {
            e.preventDefault();
            navigateTo('today');
            break;
        }
        case 'open-sidebar': {
            e.preventDefault();
            openSidebar();
            break;
        }
        case 'ask-ai': {
            e.preventDefault();
            const article = state.articles.find(a => a.id === actionEl.dataset.id) || state.lastViewedArticle;
            if (typeof window.askAboutArticle === 'function') window.askAboutArticle(article);
            break;
        }
        case 'copy-tldr': {
            e.preventDefault();
            const article = state.articles.find(a => a.id === actionEl.dataset.id) || state.lastViewedArticle;
            copyTldr(article, actionEl);
            break;
        }
        case 'search-keyword': {
            e.preventDefault();
            const kw = actionEl.dataset.keyword || '';
            state.keyword = state.keyword === kw ? '' : kw;
            state.view = 'weekly';
            navigateTo('weekly', false);
            break;
        }
        case 'refresh': {
            e.preventDefault();
            window.doRefresh();
            break;
        }
        case 'nav': {
            e.preventDefault();
            navigateTo(actionEl.dataset.view || 'today');
            break;
        }
        case 'toggle-clusters': {
            state.clusters = !state.clusters;
            safeSet('clusters', String(state.clusters));
            renderFeed();
            break;
        }
        case 'cluster': {
            e.preventDefault();
            const label = actionEl.dataset.cluster || '';
            state.cluster = state.cluster === label ? null : label;
            renderFeed();
            break;
        }
        case 'reset-filters': {
            e.preventDefault();
            if ($('#searchInput')) $('#searchInput').value = '';
            if ($('#categoryFilter')) $('#categoryFilter').value = '';
            if ($('#dateFilter')) $('#dateFilter').value = '';
            state.keyword = '';
            state.cluster = null;
            $('#clearSearchBtn')?.classList.add('hidden');
            renderFeed();
            break;
        }
        case 'open-auth': {
            e.preventDefault();
            if (typeof window.openAuthModal === 'function') window.openAuthModal();
            break;
        }
    }
}

function initDelegation() {
    document.addEventListener('click', onDelegatedClick);

    // Clicking anywhere on a card (outside its controls) opens the article — mouse nicety on top of the real link.
    document.addEventListener('click', (e) => {
        if (e.target.closest('a, button, [data-action]')) return;
        const card = e.target.closest('.card[data-id]');
        if (card && state.view !== 'article') openArticle(card.dataset.id);
    });

    // Briefing category pills.
    document.addEventListener('click', (e) => {
        const pill = e.target.closest('.brief-cat-pill');
        if (!pill) return;
        state.briefCategory = pill.dataset.briefCat;
        renderBriefing();
    });

    // Image error fallback (replaces inline onerror attributes).
    document.addEventListener('error', (e) => {
        const img = e.target;
        if (img && img.tagName === 'IMG' && img.dataset.imgError) {
            img.style.display = 'none';
            const fb = img.nextElementSibling;
            if (fb) fb.style.display = 'flex';
        }
    }, true);
}

/* ---------- Boot ---------- */
async function boot() {
    const inits = [initTheme, initNav, initRefresh, initChat, initPolicies];
    for (const init of inits) {
        try { init(); } catch (e) { console.error(`${init.name} failed`, e); }
    }

    initDelegation();
    initPalette();
    initSort();
    initShortcuts();
    initReadingProgress();
    state.readHistory = loadReadHistory();
    loadLocalBookmarks();
    await loadNews();

    // Initialize route based on URL (render before waiting for auth)
    const initialView = getRouteFromPath();
    const urlParams = new URLSearchParams(window.location.search);
    const articleId = urlParams.get('id');
    navigateTo(initialView, false, articleId);

    // Handle browser back/forward buttons
    window.addEventListener('popstate', () => {
        const view = getRouteFromPath();
        const urlParams = new URLSearchParams(window.location.search);
        const articleId = urlParams.get('id');

        // Restore filters from history state
        if (history.state) {
            if ($('#searchInput')) $('#searchInput').value = history.state.search || '';
            if ($('#categoryFilter')) $('#categoryFilter').value = history.state.category || '';
            if ($('#dateFilter')) $('#dateFilter').value = history.state.date || '';
            $('#clearSearchBtn')?.classList.toggle('hidden', !$('#searchInput')?.value);
        }

        navigateTo(view, false, articleId);
    });

    setInterval(() => { try { updateStaleBanner(); } catch (e) { console.warn(e); } }, 60 * 60 * 1000);

    // Deep link: /today?q=openai pre-fills the search box.
    const initialQuery = new URLSearchParams(window.location.search).get('q');
    if (initialQuery && $('#searchInput')) {
        $('#searchInput').value = initialQuery;
        $('#clearSearchBtn')?.classList.remove('hidden');
        if (initialView === 'today' || initialView === 'weekly') renderFeed();
    }

    // Merged search input listeners (clear button + debounce)
    const searchInput = $('#searchInput');
    const clearBtn = $('#clearSearchBtn');
    let searchTimer;

    if (searchInput && clearBtn) {
        searchInput.addEventListener('input', () => {
            clearBtn.classList.toggle('hidden', !searchInput.value);
            clearTimeout(searchTimer);
            searchTimer = setTimeout(renderFeed, 150);
        });
        searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && searchInput.value) {
                searchInput.value = '';
                clearBtn.classList.add('hidden');
                renderFeed();
            }
        });
    }
    if ($('#categoryFilter')) $('#categoryFilter').addEventListener('change', renderFeed);
    if ($('#dateFilter')) $('#dateFilter').addEventListener('change', renderFeed);

    // Search Clear Button logic
    if (clearBtn && searchInput) {
        clearBtn.addEventListener('click', () => {
            searchInput.value = '';
            clearBtn.classList.add('hidden');
            renderFeed();
            searchInput.focus();
        });
    }

    await initAuth();

    // Expose a tiny handle for debugging / automated QA.
    window.pulse = { state, navigateTo, renderFeed, applyFilters, loadNews, searchLocalData, BASE_PATH, openPalette, closePalette, setSort, setPersona, sortStories };
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => boot().catch(err => console.error('Boot failed:', err)));
} else {
    boot().catch(err => console.error('Boot failed:', err));
}
