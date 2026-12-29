#!/usr/bin/env node
// Runs every *.test.mjs in tests/ in a child process and aggregates the result.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const files = fs.readdirSync(dir).filter(f => f.endsWith('.test.mjs')).sort();
const only = process.argv.slice(2);
const targets = only.length ? files.filter(f => only.some(o => f.includes(o))) : files;

let failed = 0;
for (const f of targets) {
    console.log(`\n════════ ${f} ════════`);
    const res = spawnSync(process.execPath, [path.join(dir, f)], { stdio: 'inherit' });
    if (res.status !== 0) failed++;
}
console.log(`\n${'═'.repeat(40)}`);
console.log(failed ? `${failed} test file(s) failed` : `All ${targets.length} test files passed ✅`);
process.exit(failed ? 1 : 0);
