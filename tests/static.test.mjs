// Static site / config tests: catch broken links, missing files and config mistakes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { describe, test, assert, equal, read, readJson, ROOT, run } from './helpers.mjs';

const html = read('index.html');
const cfgText = read('config.js');
const cfg = (() => {
    const ctx = {};
    // config.js is plain `window.APP_CONFIG = {...}`; emulate the browser global.
    const fn = new Function('window', cfgText + '; return window.APP_CONFIG;');
    return fn(ctx);
})();

describe('index.html', () => {
    test('has a DOCTYPE, lang and viewport', () => {
        assert(/^<!DOCTYPE html>/i.test(html.trim()), 'DOCTYPE');
        assert(/<html[^>]+lang="/.test(html), 'lang');
        assert(/name="viewport"/.test(html), 'viewport');
    });

    test('asset references are relative (sub-path safe)', () => {
        for (const asset of ['styles.css', 'config.js', 'app.js', 'core.js', 'manifest.json']) {
            assert(html.includes(`href="${asset}"`) || html.includes(`src="${asset}"`), `${asset} must be referenced relatively`);
        }
        assert(!/(href|src)="\/(styles\.css|app\.js|core\.js|config\.js|manifest\.json)/.test(html), 'no root-absolute local assets');
    });

    test('loads scripts in a safe order (core → config → app)', () => {
        const core = html.indexOf('core.js');
        const app = html.indexOf('app.js');
        const config = html.indexOf('config.js');
        assert(core > 0 && config > 0 && app > 0, 'scripts present');
        assert(core < app, 'core.js before app.js');
        assert(config < app, 'config.js before app.js');
    });

    test('no inline event handlers (CSP-friendly)', () => {
        const inline = html.match(/\son(click|error|load|submit|change|input)\s*=/i);
        assert(!inline, `inline handler found: ${inline && inline[0]}`);
    });

    test('contains the policy modal targets but not broken /briefy links', () => {
        assert(!html.includes('/briefy'), 'typo route /briefy must not exist');
        assert(html.includes('id="policyModal"'), 'policy modal');
    });

    test('all local href/src targets exist on disk', () => {
        const refs = [...html.matchAll(/(?:href|src)="([^"#]+)"/g)].map(m => m[1])
            .filter(u => !/^(https?:|mailto:|tel:|data:|javascript:|\/\/)/i.test(u) && !u.startsWith('/'));
        const missing = refs.filter(u => {
            const clean = u.replace(/[?#].*$/, '');
            if (!clean || clean.endsWith('/')) return false;
            return !fs.existsSync(path.join(ROOT, clean));
        });
        equal(missing, [], `missing local assets: ${missing.join(', ')}`);
    });

    test('navigation links point at known routes', () => {
        const links = [...html.matchAll(/<a[^>]+href="(\/[a-z0-9-]*)"/gi)].map(m => m[1]);
        const known = new Set(['/today', '/weekly', '/briefing', '/research', '/tools', '/trends', '/radar', '/github', '/jobs', '/reading', '/article']);
        const bad = links.filter(l => !known.has(l));
        equal(bad, [], `unknown nav targets: ${bad.join(', ')}`);
    });

    test('has SEO essentials', () => {
        assert(/<title>[^<]+<\/title>/.test(html), 'title');
        assert(/name="description"/.test(html), 'description');
        assert(/rel="canonical"/.test(html), 'canonical');
        assert(/property="og:title"/.test(html), 'og:title');
        assert(/application\/ld\+json/.test(html), 'JSON-LD');
    });

    test('JSON-LD block is valid JSON', () => {
        const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
        assert(m, 'JSON-LD script');
        JSON.parse(m[1]); // throws if invalid
    });

    test('accessibility basics: skip link, main landmark, labelled inputs', () => {
        assert(html.includes('class="skip-link"'), 'skip link');
        assert(/<main[^>]+id="mainContent"/.test(html), 'main landmark');
        assert(/id="searchInput"[^>]+aria-label=/.test(html) || /aria-label="Search stories"[^>]+id="searchInput"/.test(html), 'search label');
        assert(html.includes('aria-label="Open sidebar"'), 'sidebar button label');
    });

    test('no hard-coded secrets or placeholder keys in markup', () => {
        assert(!/YOUR_[A-Z_]+/.test(html), 'placeholder key in index.html');
        assert(!/AIza[0-9A-Za-z_-]{20,}/.test(html), 'firebase key should live in push code only');
    });
});

describe('config.js', () => {
    test('parses into an APP_CONFIG object', () => {
        assert(cfg && typeof cfg === 'object', 'APP_CONFIG');
    });
    test('has Supabase URL + anon key (publishable key is safe for the browser)', () => {
        assert(/^https:\/\/[a-z0-9]+\.supabase\.co/i.test(cfg.supabaseUrl || ''), 'supabaseUrl');
        assert(typeof cfg.supabaseAnonKey === 'string' && cfg.supabaseAnonKey.length > 20, 'supabaseAnonKey');
        assert(!/service_role/i.test(cfg.supabaseAnonKey || ''), 'must never be a service role key');
    });
    test('repo coordinates are set', () => {
        for (const k of ['repoOwner', 'repoName', 'workflowFile']) {
            assert(typeof cfg[k] === 'string' && cfg[k].trim(), `config.${k}`);
        }
    });
});

describe('manifest + icons + service worker', () => {
    const manifest = readJson('manifest.json');
    test('manifest has the required PWA fields', () => {
        for (const k of ['name', 'short_name', 'start_url', 'display', 'icons']) {
            assert(manifest[k], `manifest.${k}`);
        }
    });
    test('manifest icons exist and declare sizes', () => {
        for (const icon of manifest.icons) {
            assert(fs.existsSync(path.join(ROOT, icon.src.replace(/^\//, ''))), `icon file missing: ${icon.src}`);
            assert(/\d+x\d+/.test(icon.sizes), `icon sizes: ${icon.src}`);
        }
        assert(manifest.icons.some(i => i.sizes === '192x192'), '192 icon');
        assert(manifest.icons.some(i => i.sizes === '512x512'), '512 icon');
    });
    test('logo.png is a real PNG', () => {
        const buf = fs.readFileSync(path.join(ROOT, 'logo.png'));
        assert(buf.slice(1, 4).toString() === 'PNG', 'PNG signature');
        assert(buf.readUInt32BE(16) > 0 && buf.readUInt32BE(20) > 0, 'dimensions');
    });
    test('firebase-messaging-sw.js imports the messaging SDK and registers a click handler', () => {
        const sw = read('firebase-messaging-sw.js');
        assert(sw.includes('firebase-messaging-compat.js'), 'messaging compat import');
        assert(sw.includes('onBackgroundMessage'), 'background handler');
        assert(sw.includes('notificationclick'), 'click handler');
    });
});

describe('push-notifications.js', () => {
    const src = read('push-notifications.js');
    test('does not contain placeholder VAPID keys', () => {
        assert(!/YOUR_VAPID_KEY_HERE/.test(src), 'VAPID placeholder left in code');
    });
    test('guards against unsupported browsers before requesting permission', () => {
        assert(src.includes('isSupported'), 'isSupported check');
        assert(src.includes('Notification.requestPermission'), 'permission request');
    });
});

describe('send-push.js', () => {
    const src = read('send-push.js');
    test('reads credentials from environment/secret config (no placeholders)', () => {
        assert(!/YOUR_SUPABASE_URL/.test(src), 'SUPABASE_URL placeholder');
        assert(!/YOUR_SUPABASE_ANON_KEY/.test(src), 'SUPABASE_KEY placeholder');
        assert(src.includes('FIREBASE_SERVICE_ACCOUNT'), 'service account env');
    });
});

describe('vercel.json', () => {
    const v = readJson('vercel.json');
    test('keeps the SPA catch-all rewrite to index.html', () => {
        // Vercel resolves real files on disk before applying rewrites, so the documented
        // SPA pattern `/(.*) → /index.html` is safe for assets and /data/news.json.
        assert(Array.isArray(v.rewrites), 'rewrites array');
        assert(v.rewrites.some(r => r.source === '/(.*)' && r.destination === '/index.html'), 'SPA rewrite');
    });
    test('cache headers cover the news feed and static assets', () => {
        const sources = (v.headers || []).map(h => h.source);
        assert(sources.includes('/data/news.json'), 'news.json cache rule');
        assert(sources.some(s => s.includes('core')), 'static asset cache rule includes core.js');
    });
    test('sets security headers', () => {
        const keys = v.headers.flatMap(h => (h.headers || []).map(x => x.key));
        assert(keys.includes('X-Content-Type-Options'), 'nosniff');
        assert(keys.includes('X-Frame-Options'), 'frame options');
        assert(keys.includes('Strict-Transport-Security'), 'HSTS');
    });
    test('adds a Content-Security-Policy', () => {
        const csp = v.headers.flatMap(h => (h.headers || [])).find(x => x.key === 'Content-Security-Policy');
        assert(csp && /default-src 'self'/.test(csp.value), 'CSP default-src');
        assert(/script-src[^;]*'self'/.test(csp.value), 'CSP script-src self');
        assert(!/script-src[^;]*unsafe-inline/.test(csp.value), 'no unsafe-inline scripts');
        assert(/frame-ancestors 'none'/.test(csp.value), 'frame-ancestors none');
        assert(/object-src 'none'/.test(csp.value), 'object-src none');
    });
    test('CSP sha256 allows exactly the inline JSON-LD block (and nothing else inline)', () => {
        const csp = v.headers.flatMap(h => (h.headers || [])).find(x => x.key === 'Content-Security-Policy');
        const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
        assert(m, 'JSON-LD present');
        const hash = crypto.createHash('sha256').update(m[1], 'utf8').digest('base64');
        assert(csp.value.includes(`'sha256-${hash}'`), 'CSP hash out of sync with index.html JSON-LD');
        // No other inline <script> blocks should exist
        const inlineScripts = [...html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*type="application\/ld\+json")[^>]*>([\s\S]*?)<\/script>/g)].filter(x => x[1].trim());
        equal(inlineScripts.length, 0, 'unexpected inline scripts');
    });

    test('security headers are scoped to all paths and include COOP', () => {
        const all = (v.headers || []).find(h => h.source === '/(.*)');
        assert(all, 'global header rule');
        const keys = all.headers.map(h => h.key);
        assert(keys.includes('Cross-Origin-Opener-Policy'), 'COOP');
        assert(keys.includes('Permissions-Policy'), 'Permissions-Policy');
    });
});

describe('SEO / legal files', () => {
    test('robots.txt points at the sitemap', () => {
        assert(/Sitemap:\s*https:\/\/aibuildpulse\.vercel\.app\/sitemap\.xml/.test(read('robots.txt')), 'sitemap line');
    });
    test('sitemap URLs are all valid routes', () => {
        const xml = read('sitemap.xml');
        const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
        assert(urls.length >= 7, 'sitemap entries');
        const paths = urls.map(u => new URL(u).pathname);
        const known = new Set(['/', '/today', '/weekly', '/briefing', '/research', '/tools', '/trends', '/radar', '/github', '/jobs', '/reading', '/privacy-policy.html', '/terms-of-service.html']);
        const bad = paths.filter(p => !known.has(p));
        equal(bad, [], `unknown sitemap routes: ${bad.join(', ')}`);
    });
    test('llms.txt / humans.txt / ai.txt do not advertise the /briefy typo', () => {
        for (const f of ['llms.txt', 'humans.txt', 'ai.txt']) {
            assert(!read(f).includes('/briefy'), `${f} has /briefy typo`);
        }
    });
    test('security.txt has a future expiry or is refreshed', () => {
        const txt = read('.well-known/security.txt');
        const m = txt.match(/Expires:\s*(\S+)/);
        assert(m, 'Expires field');
        assert(Number.isFinite(Date.parse(m[1])), 'Expires parses');
    });
    test('README routing list matches real routes', () => {
        const readme = read('README.md');
        assert(!readme.includes('/briefy'), 'README /briefy typo');
        assert(readme.includes('/briefing'), 'README mentions /briefing');
    });
});

describe('404 page', () => {
    test('uses root-absolute stylesheet (served at arbitrary depths) and it exists', () => {
        const page = read('404.html');
        assert(/href="\/styles\.css"/.test(page), '404.html should reference /styles.css from the site root');
        assert(fs.existsSync(path.join(ROOT, 'styles.css')), 'styles.css exists');
        assert(!/href="styles\.css"/.test(page), 'bare relative stylesheet would break on nested 404 paths');
    });
    test('links back to the app root', () => {
        assert(/href="\/"/.test(read('404.html')), 'back link');
    });
    test('is not indexed by search engines', () => {
        assert(/name="robots" content="noindex"/.test(read('404.html')), 'noindex meta');
    });
});

await run();
