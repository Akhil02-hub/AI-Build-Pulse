// Repository hygiene / text lint: broken encodings, mixed line endings, leftovers.
import fs from 'node:fs';
import path from 'node:path';
import { describe, test, assert, equal, ROOT, run } from './helpers.mjs';

const TEXT_EXT = new Set(['.html', '.css', '.js', '.mjs', '.json', '.md', '.txt', '.xml', '.yml', '.yaml', '.webmanifest']);
const SKIP_DIRS = new Set(['node_modules', '.git', '.github', 'tests', 'data']); // data = generated
const files = [];

(function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.') && entry.name !== '.well-known' && entry.name !== '.vercelignore') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (SKIP_DIRS.has(entry.name)) continue;
            walk(full);
        } else if (TEXT_EXT.has(path.extname(entry.name).toLowerCase())) {
            files.push(path.relative(ROOT, full));
        }
    }
})(ROOT);

const readBuf = rel => fs.readFileSync(path.join(ROOT, rel));

describe('text hygiene', () => {
    test('no UTF-8 BOM or replacement characters in source files', () => {
        const bad = [];
        for (const f of files) {
            const text = readBuf(f).toString('utf8');
            if (text.includes('\uFEFF')) bad.push(`${f}: BOM`);
            if (text.includes('\uFFFD')) bad.push(`${f}: replacement char (broken encoding)`);
        }
        equal(bad, [], bad.join('; '));
    });

    test('no CRLF line endings (editor garbage)', () => {
        const bad = files.filter(f => readBuf(f).toString('utf8').includes('\r\n'));
        equal(bad, [], `CRLF in: ${bad.join(', ')}`);
    });

    test('no leftover merge markers', () => {
        const bad = files.filter(f => /^(<{7}|={7}|>{7})/m.test(readBuf(f).toString('utf8')));
        equal(bad, [], `conflict markers in: ${bad.join(', ')}`);
    });

    // Markdown docs legitimately describe the removed placeholders/markers; lint code only.
    const codeFiles = () => files.filter(f => !f.endsWith('.md'));

    test('no TODO/FIXME/HACK markers left behind', () => {
        const bad = [];
        for (const f of codeFiles()) {
            const lines = readBuf(f).toString('utf8').split('\n');
            lines.forEach((line, i) => {
                if (/\b(TODO|FIXME|XXX)\b/.test(line)) bad.push(`${f}:${i + 1}`);
            });
        }
        equal(bad, [], bad.join(', '));
    });

    test('no placeholder credentials/keys in shipped source', () => {
        const bad = [];
        for (const f of codeFiles()) {
            const text = readBuf(f).toString('utf8');
            if (/YOUR_[A-Z_]{3,}/.test(text)) bad.push(`${f}: YOUR_* placeholder`);
            if (/service_role/i.test(text) && /supabase/i.test(text)) bad.push(`${f}: service role key mention`);
            if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text)) bad.push(`${f}: private key`);
        }
        equal(bad, [], bad.join('; '));
    });

    test('markdown docs do not advertise removed /briefy route', () => {
        // QA-REPORT.md documents the historical typo on purpose.
        const bad = files.filter(f => f.endsWith('.md') && f !== 'QA-REPORT.md' && readBuf(f).toString('utf8').includes('/briefy'));
        equal(bad, [], bad.join(', '));
    });

    test('app.js has no inline event-handler attributes in rendered HTML strings', () => {
        const src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
        const hits = [...src.matchAll(/\son(?:click|error|load|submit|change|input)\s*=\s*["']/g)].map(m => m[0].trim());
        equal(hits, [], `inline handlers: ${[...new Set(hits)].join(', ')}`);
        assert(!/javascript:/.test(src), 'javascript: URL in app.js');
    });

    test('core.js contains no DOM/browser globals at module scope', () => {
        const src = fs.readFileSync(path.join(ROOT, 'core.js'), 'utf8');
        // Only the UMD preamble may reference `root`/`globalThis`/`module`.
        const body = src.slice(src.indexOf("'use strict'"));
        for (const g of ['document.', 'window.', 'localStorage', 'sessionStorage', 'fetch(']) {
            assert(!body.includes(g), `core.js must stay pure (found ${g})`);
        }
    });

    test('no stray backup/tmp files committed', () => {
        const bad = [];
        for (const f of files) {
            if (/\.(bak|orig|tmp|swp|log)$/i.test(f) || /~$/.test(f)) bad.push(f);
        }
        equal(bad, [], bad.join(', '));
    });

    test('data/news.json exists and is non-trivial', () => {
        const size = fs.statSync(path.join(ROOT, 'data/news.json')).size;
        assert(size > 1000, `news.json too small: ${size}`);
    });
});

await run();
