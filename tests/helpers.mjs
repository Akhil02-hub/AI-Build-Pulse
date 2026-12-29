// Shared helpers for the AI Engineer Pulse test-suite (zero dependencies, Node 18+).
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Load core.js (a UMD-style script) into a sandbox and return its PulseCore API. */
export function loadCore() {
    const sandbox = {};
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'core.js'), 'utf8'), sandbox);
    return sandbox.PulseCore;
}

export function read(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

export function readJson(rel) {
    return JSON.parse(read(rel));
}

export function list(rel) {
    return fs.readdirSync(path.join(ROOT, rel));
}

/* ---------- Tiny test runner ---------- */
const suites = [];
let current = null;

export function describe(name, fn) {
    current = { name, tests: [] };
    suites.push(current);
    fn();
    current = null;
}

export function test(name, fn) {
    if (!current) throw new Error('test() called outside describe()');
    current.tests.push({ name, fn });
}

export function assert(cond, msg = 'assertion failed') {
    if (!cond) throw new Error(msg);
}

export function equal(actual, expected, msg = '') {
    const a = JSON.stringify(actual), b = JSON.stringify(expected);
    if (a !== b) throw new Error(`${msg} expected ${b} but got ${a}`);
}

export async function run() {
    let pass = 0, fail = 0;
    const failures = [];
    for (const suite of suites) {
        console.log(`\n▸ ${suite.name}`);
        for (const t of suite.tests) {
            try {
                await t.fn();
                pass++;
                console.log(`  ✓ ${t.name}`);
            } catch (err) {
                fail++;
                failures.push({ suite: suite.name, test: t.name, err });
                console.log(`  ✗ ${t.name}\n      ${String(err.message || err).split('\n').join('\n      ')}`);
            }
        }
    }
    console.log(`\n${'='.repeat(48)}`);
    console.log(`Tests: ${pass + fail} total · ${pass} passed · ${fail} failed`);
    if (fail) {
        console.log('\nFailed:');
        failures.forEach(f => console.log(` - [${f.suite}] ${f.test}: ${f.err.message}`));
        process.exitCode = 1;
    }
    return { pass, fail };
}
