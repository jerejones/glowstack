// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The end-to-end step's choice of what to run (run.mjs): each piece that
// decides whether a change can reach a recorded pass. A wrong answer here
// skips a test that would have failed, so each rule is held in both
// directions: what must count as a change, and what may not. Runs without
// a browser, from scripts/check.sh.
import { test } from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { buildDigestFrom, buildDigestOf, digest, goEnvNames, jsEnvNames, shEnvNames, topLevel, unscoped, viteRead } from './digest.mjs';
import { decode, functions, lineStarts, Sources } from './frontend.mjs';
import { executed, union } from './pages.mjs';
import { account, ALLOWED_SKIPS, allowedSkip, checkShipped, Digests, fullRunProblems, carries, inFlight, IO, keep, lanes, LANE_ENV, line, merged, operations, parseArgs, PROCESS_IO, progressOf, passed, passes, plan, revoke, revokeAttempt, sameGeneration, STALL_MS, SWEEP, sweepPages } from './run.mjs';

const top = (text) => topLevel(text, 'tsx');

test('a change inside a function leaves the top level as it was; any other change does not', async () => {
  const base = `import { a } from './a.ts';\nconst N = 3;\nexport function f(x = 1) { return x + N; }\nexport const g = () => a(N);\nclass C { m() { return 1; } k = 2; }\n`;
  const same = [
    base.replace('return x + N', 'return x * N'),
    base.replace('(x = 1)', '(x = 2)'),
    base.replace('a(N)', 'a(N + 1)'),
    base.replace('return 1;', 'return 2;'),
  ];
  for (const s of same) assert.equal(await top(s), await top(base), s);
  const differ = [
    base.replace("'./a.ts'", "'./b.ts'"),
    base.replace('N = 3', 'N = 4'),
    base.replace('function f', 'function h'),
    base.replace('k = 2', 'k = 3'),
    base.replace('const g = () => a(N)', 'const g = a(N)'),
    base + 'f();\n',
  ];
  for (const s of differ) assert.notEqual(await top(s), await top(base), s);
});

test('a function knows its body and parameters from its head', async () => {
  const text = 'export function named(a = 1) { return a; }\nconst arrow = (b) => b + 1;\n';
  const [f, g] = await functions(text, 'ts');
  const at = (s) => text.indexOf(s);
  const inside = (fn, pos) => fn.inside.some(([s, e]) => pos >= s && pos < e);
  assert.ok(!inside(f, at('named')), 'the name is the head');
  assert.ok(inside(f, at('a = 1')) && inside(f, at('return a')));
  assert.ok(inside(g, at('(b)') + 1), 'parameters are inside');
  assert.ok(inside(g, at('b + 1')));
});

test('a CSS module rule needs one of its classes unless it names none outside parentheses', () => {
  const scoped = [
    '.a { color: red; }',
    '.a:hover, .a[data-x] > .b { color: red; }',
    ":global(html[data-shell='desktop']) .a { color: red; }",
    '.a:has(.b) { color: red; }',
    '@media (min-width: 900px) { .a { color: red; } }',
    '@keyframes spin { from { opacity: 0; } to { opacity: 1; } }',
    '.a { & .b { color: red; } &:hover { color: blue; } .c & { color: green; } }',
    '/* button { } */ .a { content: "button {"; }',
    '.a :global .b { color: red; }',
    ':global .x :local .a { color: red; }',
    ':local(.a) { color: red; }',
    ':global(.x) :local(.a), .b { color: red; }',
    '.a { :global(.b) & { color: red; } }',
    '.a { content: "}"; }',
  ];
  for (const css of scoped) assert.deepEqual(unscoped(css), [], css);
  const not = [
    ['button { color: red; }', 'button'],
    ['.a, button { color: red; }', '.a, button'],
    [':not(.a) { color: red; }', ':not(.a)'],
    [':global(.a) { color: red; }', ':global(.a)'],
    [':root { --x: 1; }', ':root'],
    ['@font-face { font-family: X; }', '@font-face'],
    ['@import url(x.css);', '@import url(x.css)'],
    ['@media (min-width: 1px) { [data-x] { color: red; } }', '[data-x]'],
    ['.a { :not(&) { color: red; } }', ':not(&)'],
    ['button { .a { color: red; } }', 'button'],
    // review 1, finding 1: the bare form makes the rest of its branch global
    [':global .existing { width: 5000px; }', ':global .existing'],
    [':global ._page_155pg_5, :global ._page_7rter_7 { min-width: 5000px; }', ':global ._page_155pg_5, :global ._page_7rter_7'],
    ['.a, :global .b { color: red; }', '.a, :global .b'],
    [':global .b, .a { color: red; }', ':global .b, .a'],
    [':GLOBAL .b { color: red; }', ':GLOBAL .b'],
    [':global(.x) :global .a { }', ':global(.x) :global .a'],
    ['.a { :global & { color: red; } }', ':global &'],
    ['@keyframes :global(spin) { from { opacity: 0; } }', '@keyframes :global(spin)'],
    ['#a { color: red; }', '#a'],
    // outside the grammar: the whole file
    ['.a\\:b { color: red; }', '(unreadable: an escape (\\) is outside the accepted grammar)'],
    ['ns|a { color: red; }', 'ns|a'],
    ['.a { color: red; ', '(unreadable: a { left open)'],
    ['.a { color: red; } }', '(unreadable: a } with no {)'],
    ['.a { content: "x; }', '(unreadable: a string left open)'],
    ['.a { color: red; } /* open', '(unreadable: a comment left open)'],
    ['@layer base;', '@layer base'],
    ['.a { b: c(; }', '(unreadable: a ; inside parentheses or brackets)'],
    ['color: red;', '(unreadable: "color: red" is not a rule or a declaration)'],
  ];
  for (const [css, rule] of not) assert.ok(unscoped(css).includes(rule), `${css}: ${JSON.stringify(unscoped(css))}`);
});

// Review 2, finding 1: composes: shared from "./ReviewShared.module.css" in HouseStage's .house
// brought in a module with :global(body) { min-width: 5000px }, and HouseStage still read as
// scoped: Vite inlines what a module composes, so the bundle's graph has no entry for it. A
// stylesheet that brings in a file is taken whole, with every file it brings in.
test('a stylesheet that brings in a file is taken whole, with what it brings in, however deep', async () => {
  const { cssClosure, cssDeps, cssDigest } = await import('./css.mjs');
  assert.deepEqual(cssDeps('.a { composes: b c from "./x.module.css"; }'), ['./x.module.css']);
  assert.deepEqual(cssDeps(".a { compose-with: b from './x.module.css'; }"), ['./x.module.css']);
  assert.deepEqual(cssDeps('@import "./a.css";\n@import url(./b.css) screen;\n@import url("./c.css");\n@value w, h from "./d.module.css";'), ['./a.css', './b.css', './c.css', './d.module.css']);
  assert.deepEqual(cssDeps('.a { composes: b c; } .d { composes: e from global; } @media (x) { .f { color: red; } }'), [], 'its own classes, or global ones: nothing brought in');
  // found checking this fix with forms not written for: an @value alias, and from with no space
  for (const css of ['.a { composes: b from x.css; }', '.a { composes: b from "./x.css" extra; }', '@import x.css;', '@value a from b;', '.a { composes: b, c; }', '@value colors: "./colors.css";\n@value primary from colors;', '.a { composes: b from"./z.css"; }', '.a { b: c(; }']) {
    assert.ok(unscoped(css).some((u) => u.startsWith('(unreadable')), `${css}: ${JSON.stringify(unscoped(css))}`);
    assert.equal(cssDeps(css), null, `${css}: what it brings in is not known`);
  }
  const root = mkdtempSync(join(tmpdir(), 'select-css-'));
  const put = (f, text) => { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), text); };
  try {
    put('ui/src/app/House.module.css', '.house { display: flex; }\n');
    put('ui/src/app/Shared.module.css', '.shared { min-width: 0; }\n:global(body) { min-width: 5000px; }\n');
    assert.equal(cssDigest('ui/src/app/House.module.css', root), 'scoped');
    put('ui/src/app/House.module.css', '.house {\n  composes: shared from "./Shared.module.css";\n  display: flex;\n}\n');
    const whole = cssDigest('ui/src/app/House.module.css', root);
    assert.match(whole, /^whole:/, 'the reviewer\'s plant: no longer scoped');
    put('ui/src/app/Shared.module.css', '.shared { min-width: 0; }\n:global(body) { min-width: 4000px; }\n');
    assert.notEqual(cssDigest('ui/src/app/House.module.css', root), whole, 'a change in what it composes');
    put('ui/src/app/Shared.module.css', '.shared { composes: deeper from "../styles/Deep.module.css"; }\n');
    put('ui/src/styles/Deep.module.css', '.deeper { color: red; }\n');
    assert.deepEqual(cssClosure('ui/src/app/House.module.css', root), ['ui/src/app/Shared.module.css', 'ui/src/styles/Deep.module.css']);
    const deep = cssDigest('ui/src/app/House.module.css', root);
    put('ui/src/styles/Deep.module.css', ':global(body) { min-width: 5000px; }\n');
    assert.notEqual(cssDigest('ui/src/app/House.module.css', root), deep, 'what it composes composes, a level down');
    put('ui/src/app/Shared.module.css', '.shared { composes: x from "pkg/x.css"; }\n');
    assert.equal(cssClosure('ui/src/app/House.module.css', root), null, 'a package\'s file is not followed');
    assert.match(cssDigest('ui/src/app/House.module.css', root), /^unreadable:/, 'so it matches no later run');
    put('ui/src/app/Shared.module.css', '.shared { composes: x from "./Missing.module.css"; }\n');
    assert.equal(cssClosure('ui/src/app/House.module.css', root), null, 'nor one not there');
    put('ui/src/app/Shared.module.css', '@value primary from colors;\n.shared { color: primary; }\n');
    assert.equal(cssClosure('ui/src/app/House.module.css', root), null, 'nor one brought in by a form not read');
    assert.match(cssDigest('ui/src/app/House.module.css', root), /^unreadable:/);
    put('ui/src/app/Shared.module.css', '.shared { composes: house from "./House.module.css"; }\n');
    assert.deepEqual(cssClosure('ui/src/app/House.module.css', root), ['ui/src/app/Shared.module.css'], 'a cycle ends');
    // Review 3, finding 2: ICSS's :import brought in b.module.css, and the importer's digest stayed
    // whole:… (its own bytes) while b's global rule changed. A form not followed is unfollowed: the
    // importer's digest, taken before b changed, matches nothing after; so do url() and image-set().
    put('ui/src/app/B.module.css', '.b { color: red; }\n:global(body) { min-width: 1000px; }\n');
    for (const importer of [':import("./B.module.css") { b: b; }\n.a { composes: b; }\n', ':export { b: b; }\n.a { color: red; }\n', '.a { background: url(./b.svg); }\n', '.a { background: image-set("./b.png" 1x); }\n']) {
      put('ui/src/app/A.module.css', importer);
      assert.equal(cssDeps(importer), null, `${importer}: what it brings in is not known`);
      assert.equal(cssClosure('ui/src/app/A.module.css', root), null, importer);
      const recorded = cssDigest('ui/src/app/A.module.css', root);
      assert.match(recorded, /^unreadable:/, importer);
      put('ui/src/app/B.module.css', '.b { color: red; }\n:global(body) { min-width: 2000px; }\n');
      assert.notEqual(cssDigest('ui/src/app/A.module.css', root), recorded, `${importer}: an edit to the file it brings in`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  // a page that carries a class of a module that composes from another: that other is an input too
  const { pageInputs, ROOT } = await import('./frontend.mjs');
  const tmp = join(ROOT, 'ui/src/app/.select-test-compose');
  mkdirSync(tmp, { recursive: true });
  try {
    writeFileSync(join(tmp, 'a.module.css'), '.a { composes: b from "./b.module.css"; }\n');
    writeFileSync(join(tmp, 'b.module.css'), '.b { color: red; }\n');
    const at = (f) => join(tmp, f);
    const graph = { chunks: { 'assets/c.js': { modules: [at('a.module.css')], css: [] } }, imports: {}, assets: {} };
    const rel = (f) => 'ui/src/app/.select-test-compose/' + f;
    const sources = { build: { graph, classes: { [rel('a.module.css')]: ['_a_1', '_b_2'] } }, publicFiles: new Set(), ran: async () => new Map() };
    const u = await pageInputs({ complete: true, scripts: {}, requests: ['/v2/assets/c.js'], classes: ['_a_1'] }, sources);
    assert.deepEqual([...u.used], [rel('a.module.css')]);
    assert.ok(u.files.has(rel('b.module.css')), JSON.stringify([...u.files]));
    writeFileSync(join(tmp, 'a.module.css'), '.a { composes: b from "pkg/b.css"; }\n');
    assert.equal((await pageInputs({ complete: true, scripts: {}, requests: ['/v2/assets/c.js'], classes: ['_a_1'] }, sources)).whole, true, 'one not followed: the whole app');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('the environment a script reads is named; any form not recognized reads all of it', async () => {
  const cp = "import { spawn, execFileSync as run } from 'node:child_process';\nimport * as child from 'child_process';\n";
  assert.deepEqual((await jsEnvNames(cp + "process.env.A; process.env['B']; const { C, D: d } = process.env; spawn(x, { env: { ...process.env } }); process.env?.E; 'F' in process.env; process.env[`G`]; spawn(y, [], { env: process.env });")).sort(), ['A', 'B', 'C', 'D', 'E', 'F', 'G']);
  assert.deepEqual(await jsEnvNames(cp + "const env = { ...process.env, X: '1' };\nspawn(c, { env: env });\nrun(c, ['a'], { env });\nchild.fork(m, [], { env });\n"), [], 'a copy handed whole to a program, as harness.mjs does');
  const pwBound = "import { createRequire } from 'node:module';\nconst PLAYWRIGHT = process.env.PLAYWRIGHT ? createRequire(import.meta.url)(process.env.PLAYWRIGHT) : null;\n";
  assert.deepEqual(await jsEnvNames(pwBound + 'PLAYWRIGHT.chromium.launch({ headless: true, env: { ...process.env, ...extra } });'), ['PLAYWRIGHT'], 'and to a browser from the Playwright package, as launch.mjs binds it');
  assert.deepEqual(await jsEnvNames("import { createRequire } from 'node:module';\nconst P = createRequire(import.meta.url)(process.env.PLAYWRIGHT);\nP.webkit.launch({ env: process.env });"), ['PLAYWRIGHT']);
  // Review 3, finding 4: a launch was known by its name. A parameter named spawn, and a wrapper object
  // with a chromium.launch, were taken for the real ones, and a variable read through them was missed.
  // A launch is known by its binding: the name it starts from bound once, to the import.
  for (const text of [
    cp + "function start(spawn) {\n  return spawn('unused', { env: process.env });\n}\nstart((_cmd, options) => assert.equal(options.env.REVIEW_HANDOFF, 'pass'));",
    "const wrapper = { chromium: { launch: (opts) => opts.env.FLAG } };\nwrapper.chromium.launch({ env: process.env });",
    'function go(pw) { return pw.chromium.launch({ headless: true, env: { ...process.env } }); }',
    'pw.chromium.launch({ env: process.env });',
    pwBound + 'function go(PLAYWRIGHT) { return PLAYWRIGHT.chromium.launch({ env: process.env }); }',
    "const PLAYWRIGHT = { chromium: { launch: (o) => o.env.FLAG } };\nPLAYWRIGHT.chromium.launch({ env: process.env });",
    "const createRequire = () => () => ({ chromium: { launch: (o) => o.env.FLAG } });\nconst P = createRequire(import.meta.url)(process.env.PLAYWRIGHT);\nP.chromium.launch({ env: process.env });",
    cp + "const f = (spawn) => spawn(c, [], { env: process.env });",
    cp + "{ const spawn = fake; spawn(c, [], { env: process.env }); }",
    cp + "try { x(); } catch (spawn) { spawn(c, [], { env: process.env }); }",
    cp + "function g({ child }) { child.spawn(c, [], { env: process.env }); }",
    cp + "function g(...[run]) { run(c, [], { env: process.env }); }",
  ]) assert.ok((await jsEnvNames(text)).includes('?'), text);
  // Review 2, finding 4: an object with an env property was taken as handed to a program, whatever
  // became of it. Only the options of a call that starts a program are: anything else reads it all.
  for (const text of [
    'const options = { env: process.env };\nconsole.log(options.env.FLAG);',
    'const { env } = { env: process.env };\nconsole.log(env.FLAG);',
    'const options = { env: { ...process.env } };\nconsole.log(options.env.FLAG);',
    "const env = { ...process.env, X: '1' };\nconst b = await launch(pw, { gl: 'gpu', env, log });",
    'spawn(c, { env: process.env });',
    cp + 'const o = { env: process.env }; spawn(c, [], o);',
    cp + 'spawn(c, [], { env: process.env }, extra);',
    cp + 'spawn({ env: process.env });',
    cp + 'spawn(c, [], { get env() { return process.env; } });',
    cp + 'spawn(c, [], { ...{ env: process.env } });',
    cp + 'spawn(c, [], [{ env: process.env }][0]);',
    cp + 'other(c, [], { env: process.env });',
    'pw.chromium.launch({ env: process.env }, more);',
    'pw.chromium.start({ env: process.env });',
  ]) assert.ok((await jsEnvNames(text)).includes('?'), text);
  assert.deepEqual(await jsEnvNames('process.argv; process.pid; x.process; ({ process: 1 });'), []);
  // Review 1: env-name discovery was lexical, so an alias read nothing.
  const unsure = [
    'const env = process.env; env.CHROME;',
    'let e; e = process.env; e.CHROME;',
    'function f(env = process.env) { return env.CHROME; }',
    'read(process.env);',
    'const { CHROME, ...rest } = process.env; rest.OTHER;',
    'process.env[name];',
    "process.env['CH' + 'ROME'];",
    'const { [k]: v } = process.env;',
    "const e = { ...process.env }; e.CHROME;",
    "const e = { ...process.env }; spawn(x, { env: e }); log(e.CHROME);",
    'const p = process; p.env.CHROME;',
    'const { env } = process; env.CHROME;',
    'const g = globalThis.process; g.env.X;',
    "const e = global['process'].env; e.X;",
    "import { env } from 'node:process'; env.CHROME;",
    "import p from 'process'; p.env.CHROME;",
    "const { env } = require('process');",
    "const { env } = await import('node:process');",
    'Object.keys(process.env);',
    'JSON.stringify(process.env);',
    'for (const k in process.env) {}',
    '(process).env.CHROME; (process.env).X; const e = (process.env); e.Y;',
    'this is not a script',
  ];
  for (const text of unsure) assert.ok((await jsEnvNames(text)).includes('?'), text);
  assert.deepEqual(await jsEnvNames('const x = (process.env).CHROME;'), ['CHROME'], 'parentheses change nothing');
  assert.deepEqual((await jsEnvNames('process["env"].A; globalThis.process.env.B; global[\'process\'].env.C; window.process.env?.D;')).sort(), ['A', 'B', 'C', 'D'], 'process through the global object, env by a literal key');
  assert.deepEqual(shEnvNames('#!/bin/bash\necho "$GLOWCTL ${GLOWSTACK_URL:-x}" $lower'), ['GLOWCTL', 'GLOWSTACK_URL']);
  for (const sh of ['#!/bin/bash\nn=CHROME; echo "${!n}"', '#!/bin/bash\nprintenv > x', '#!/bin/bash\nenv | grep X', '#!/bin/bash\nexport -p', '#!/bin/bash\ndeclare -px']) assert.ok(shEnvNames(sh).includes('?'), sh);
  assert.ok(!shEnvNames('#!/bin/bash\n# printenv in a comment\nenv_file=x').includes('?'));
  assert.deepEqual(goEnvNames('os.Getenv("A"); os.LookupEnv("B"); os.Getenv(name)'), ['A', 'B', null]);
});

test('what ran: a function that did not run is out of its parent, wherever it sits', () => {
  // the script's top level ran; f (10-40) ran; g inside f (20-30) did not; h (50-60) did not
  const fns = [
    { ranges: [{ startOffset: 0, endOffset: 70, count: 1 }] },
    { ranges: [{ startOffset: 10, endOffset: 40, count: 1 }] },
    { ranges: [{ startOffset: 20, endOffset: 30, count: 0 }] },
    { ranges: [{ startOffset: 50, endOffset: 60, count: 0 }] },
  ];
  assert.deepEqual(executed(fns), [[0, 20], [30, 50], [60, 70]]);
  assert.deepEqual(union([[0, 5], [10, 20]], [[3, 12], [30, 31]]), [[0, 20], [30, 31]]);
});

/** vlq writes one source map number. */
function vlq(n) {
  let v = n < 0 ? (-n << 1) | 1 : n << 1;
  let out = '';
  do {
    let d = v & 31;
    v >>>= 5;
    if (v) d |= 32;
    out += 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'[d];
  } while (v);
  return out;
}

test('source maps are read as written', () => {
  const segs = [[0, 0, 0, 0], [5, 0, 1, 2], [9, 1, 3, 0]];
  let prev = [0, 0, 0, 0];
  const text = segs.map((s) => { const d = s.map((x, i) => x - prev[i]); prev = s; return d.map(vlq).join(''); }).join(',');
  assert.deepEqual(decode(text + ';;' + vlq(1) + vlq(0) + vlq(0) + vlq(0)), [segs, [], [[1, 1, 3, 0]]]);
  assert.deepEqual(lineStarts('ab\ncd\n'), [0, 3, 6]);
});

test('a stretch that ran counts against the source function it maps into, not the module around it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'select-test-'));
  try {
    // Two sources: in m.ts only the top level ran; in n.ts, a function's body did.
    const m = 'export const A = 1;\nexport function f() { return A; }\n';
    const n = 'export function g() { return 2; }\n';
    const chunk = 'const A=1;function f(){return A}function g(){return 2}g();';
    const at = (s) => chunk.indexOf(s);
    // generated column → [source, line, column]
    const marks = [[at('const A'), 0, 0, 0], [at('function f'), 0, 1, 0], [at('return A'), 0, 1, 22], [at('function g'), 1, 0, 0], [at('return 2'), 1, 0, 22], [at('g();'), 1, 0, 16]];
    let prev = [0, 0, 0, 0];
    const mappings = marks.map((s) => { const d = s.map((x, i) => x - prev[i]); prev = s; return d.map(vlq).join(''); }).join(',');
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'assets/c.js'), chunk);
    const src = join(import.meta.dirname, '../../src/zz');
    writeFileSync(join(dir, 'assets/c.js.map'), JSON.stringify({ version: 3, sources: [join(src, 'm.ts'), join(src, 'n.ts')], sourcesContent: [m, n], mappings }));
    const sources = new Sources({ out: dir });
    // the top level ran, and g's body; f's did not
    const ran = await sources.ran('assets/c.js', [[0, at('function f')], [at('function g') + 10, chunk.length]]);
    assert.deepEqual(Object.fromEntries([...ran].map(([k, v]) => [k.slice(src.length + 1), v])), { 'm.ts': false, 'n.ts': true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// HS's landing runs: the twin build's chunk of rolldown's own runtime has no map, and reading it failed the run after
// every file passed. A chunk with no map is the bundler's own (no module of ours: nothing of ours ran in it) or not
// known (a module of ours in it: the page depends on everything, never on nothing).
test('a chunk with no source map: the bundler\'s own runtime adds nothing; one holding our modules makes the page depend on everything', async () => {
  const { pageInputs } = await import('./frontend.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'select-test-'));
  try {
    const src = join(import.meta.dirname, '../../src/zz');
    mkdirSync(join(dir, 'assets'));
    // r.js: rolldown's runtime, no map; x.js: one of ours, its map lost; c.js: one of ours, with its map.
    writeFileSync(join(dir, 'assets/r.js'), 'var e=Object.create;export{e as r};');
    writeFileSync(join(dir, 'assets/x.js'), 'export const X=1;');
    const chunk = 'export const A=1;';
    writeFileSync(join(dir, 'assets/c.js'), chunk);
    writeFileSync(join(dir, 'assets/c.js.map'), JSON.stringify({ version: 3, sources: [join(src, 'm.ts')], sourcesContent: ['export const A = 1;\n'], mappings: 'AAAA' }));
    const graph = {
      chunks: {
        'assets/r.js': { modules: ['\0rolldown:runtime'], imports: [], css: [] },
        'assets/x.js': { modules: [join(src, 'x.ts')], imports: [], css: [] },
        'assets/c.js': { modules: [join(src, 'm.ts')], imports: ['assets/r.js'], css: [] },
      },
      imports: {},
      assets: {},
    };
    const sources = new Sources({ out: dir, graph, classes: {} });
    sources.publicFiles = new Set();
    assert.deepEqual([...(await sources.ran('assets/r.js', [[0, 10]]))], [], "the runtime's stretches: nothing of ours");
    assert.equal(await sources.ran('assets/x.js', [[0, 5]]), null, 'a chunk of ours with no map: not known');
    const withRuntime = await pageInputs({ complete: true, scripts: { '/v2/assets/r.js': [[0, 10]], '/v2/assets/c.js': [[0, chunk.length]] }, requests: [], classes: [] }, sources);
    assert.equal(withRuntime.whole, false, 'a page that ran the runtime and a chunk of ours is read as usual');
    assert.ok(withRuntime.loaded.has('ui/src/zz/m.ts') || withRuntime.ran.has('ui/src/zz/m.ts'), `our chunk's module is still counted: ${JSON.stringify({ ran: [...withRuntime.ran], loaded: [...withRuntime.loaded] })}`);
    const unknown = await pageInputs({ complete: true, scripts: { '/v2/assets/x.js': [[0, 5]] }, requests: [], classes: [] }, sources);
    assert.equal(unknown.whole, true, 'a page that ran a chunk of ours with no map depends on everything');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a file passes when a test of it passed and none failed', () => {
  const root = join(import.meta.dirname, '../../..');
  const ev = (type, f) => JSON.stringify({ type, file: join(root, f), name: 'a test', nesting: 0, kind: 'test', skip: false, todo: false });
  const lines = [ev('test:pass', 'ui/e2e/a.test.mjs'), ev('test:pass', 'ui/e2e/b.test.mjs'), ev('test:fail', 'ui/e2e/b.test.mjs'), ev('test:fail', 'ui/e2e/c.test.mjs')].join('\n');
  assert.deepEqual(passed(lines, ['ui/e2e/a.test.mjs', 'ui/e2e/b.test.mjs', 'ui/e2e/c.test.mjs', 'ui/e2e/d.test.mjs']), ['ui/e2e/a.test.mjs']);
});

/** A store with recorded passes, and digests the test sets. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'select-store-'));
  const now = new Map();
  const digests = {
    async get(i) {
      return now.get(i) ?? 'x';
    },
    async changed(r) {
      for (const [i, d] of Object.entries(r.inputs)) if ((now.get(i) ?? 'x') !== d) return i;
      return null;
    },
  };
  // Every record names its generation: its test file and the selector's code.
  now.set('select:code', 'c1');
  const gen = (file) => ({ ['file:' + file]: now.get('file:' + file) ?? 'x', 'select:code': now.get('select:code') });
  const put = (kind, name, record) => {
    const slug = name.replace(/[^\w.-]+/g, '_');
    const dir = join(root, kind, slug + '-' + require8(name));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, record.key + '.json'), JSON.stringify(record));
  };
  return { root, now, digests, put, gen, done: () => rmSync(root, { recursive: true, force: true }) };
}
import { createHash } from 'node:crypto';
const require8 = (name) => createHash('sha256').update(name).digest('hex').slice(0, 8);

test('a file is skipped only when a recorded pass has every input the same now', async () => {
  const f = fixture();
  try {
    f.put('files', 'ui/e2e/a.test.mjs', { key: 'k1', inputs: { ...f.gen('ui/e2e/a.test.mjs'), 'file:x': '1', 'top:y': '2' } });
    f.put('files', 'ui/e2e/b.test.mjs', { key: 'k2', inputs: { ...f.gen('ui/e2e/b.test.mjs'), 'file:x': '1', 'go:glowstack': '3' } });
    f.now.set('file:x', '1').set('top:y', '2').set('go:glowstack', '4');
    const p = await plan(['ui/e2e/a.test.mjs', 'ui/e2e/b.test.mjs', 'ui/e2e/c.test.mjs'], { all: false, digests: f.digests, root: f.root });
    assert.deepEqual(p.skip, ['ui/e2e/a.test.mjs']);
    assert.deepEqual(p.run, ['ui/e2e/b.test.mjs', 'ui/e2e/c.test.mjs']);
    assert.equal(p.why['ui/e2e/b.test.mjs'], 'go:glowstack changed');
    assert.equal(p.why['ui/e2e/c.test.mjs'], 'no pass recorded');
    const every = await plan(['ui/e2e/a.test.mjs'], { all: true, digests: f.digests, root: f.root });
    assert.deepEqual(every.run, ['ui/e2e/a.test.mjs']);
    assert.match(line(p, { all: false }), /ran 2 of 3 files \(b, c\); unchanged since they passed: 1 files \(a\); GLOWSTACK_E2E_ALL=1 runs them all/);
  } finally {
    f.done();
  }
});

test('the sweep runs the routes whose pages changed, and all of them when its own inputs did', async () => {
  const f = fixture();
  try {
    f.now.set('file:' + SWEEP, '1');
    f.put('files', SWEEP, { key: 's1', inputs: { ...f.gen(SWEEP), 'file:sweep': '1' }, listed: ['/v2/a', '/v2/b', '/v2/c'] });
    f.put('routes', '/v2/a', { key: 'r1', sweep: 's1', inputs: { ...f.gen(SWEEP), 'file:sweep': '1', 'file:A': '1' } });
    f.put('routes', '/v2/b', { key: 'r2', sweep: 's1', inputs: { ...f.gen(SWEEP), 'file:sweep': '1', 'file:B': '1' } });
    // /v2/c has no pass of its own
    f.now.set('file:sweep', '1').set('file:A', '1').set('file:B', '2');
    const p = await plan([SWEEP], { all: false, digests: f.digests, root: f.root });
    assert.deepEqual(p.run, [SWEEP]);
    assert.deepEqual(p.routes.run, ['/v2/b', '/v2/c']);
    assert.deepEqual(p.routes.skip, ['/v2/a']);
    f.now.set('file:B', '1');
    f.put('routes', '/v2/c', { key: 'r3', sweep: 's1', inputs: { ...f.gen(SWEEP), 'file:sweep': '1' } });
    const none = await plan([SWEEP], { all: false, digests: f.digests, root: f.root });
    assert.deepEqual(none.skip, [SWEEP]);
    f.now.set('file:sweep', '2');
    const whole = await plan([SWEEP], { all: false, digests: f.digests, root: f.root });
    assert.deepEqual(whole.run, [SWEEP]);
    assert.equal(whole.routes, null, 'the whole sweep');
  } finally {
    f.done();
  }
});

// T-select: a selected check on another branch handed the sweep five routes its site does not list
// (/v2/prefix/v2/place/tower and four more) and the sweep refused them. The recorder took the route list from the
// first address of every page the sweep file opened, its other tests' too (an Undo's prepared state, a place behind
// a prefix proxy), and each such page became a route with a record of its own.
test("the sweep's route list is the listing it reported; a list recorded any other way runs the whole sweep", async () => {
  const f = fixture();
  try {
    // A record as the recorder wrote it before: its routes the pages' addresses, with no listing beside them.
    const opened = ['/v2/', '/v2/kit', '/prefix/v2/place/tower'];
    f.put('files', SWEEP, { key: 's1', inputs: { ...f.gen(SWEEP) }, routes: opened });
    for (const r of opened) f.put('routes', r, { key: 'r' + r.length, route: r, sweep: 's1', inputs: { ...f.gen(SWEEP), ['file:' + r]: '1' } });
    f.now.set('file:/v2/', '1').set('file:/v2/kit', '1').set('file:/prefix/v2/place/tower', '2');
    const p = await plan([SWEEP], { all: false, digests: f.digests, root: f.root });
    assert.deepEqual(p.run, [SWEEP]);
    assert.equal(p.routes, null, `the whole sweep, not SWEEP_ROUTES=${p.routes?.run.join(',')}`);
    assert.match(p.why[SWEEP], /route list is not the listing the sweep reported for this site, so every route runs/);
    // The same record with the listing the sweep reported chooses among the listed routes only.
    f.put('files', SWEEP, { key: 's1', inputs: { ...f.gen(SWEEP) }, listed: ['/v2/', '/v2/kit'] });
    f.now.set('file:/v2/kit', '2');
    const listed = await plan([SWEEP], { all: false, digests: f.digests, root: f.root });
    assert.deepEqual(listed.routes?.run, ['/v2/kit']);
    assert.deepEqual(listed.routes?.all, ['/v2/', '/v2/kit']);
  } finally {
    f.done();
  }
});

test("the sweep file's pages: a listed route's, by every route at its address; a page at no listed address is the sweep's own", () => {
  const page = (...urls) => ({ urls });
  const listed = ['/v2/', '/v2/workshop/schedule', '/v2/workshop/schedule#now=sunset'];
  const tonight = page('/', '/v2/');
  const schedule = page('/v2/workshop/schedule');
  const proxied = page('/prefix/v2/place/tower');
  const unlisted = page('/v2/place/shed');
  const blank = page('/');
  const { byRoute, own, loose } = sweepPages([tonight, schedule, proxied, unlisted, blank], listed);
  assert.deepEqual([...byRoute.keys()].sort(), [...listed].sort(), 'only listed routes, each by its listed name');
  assert.deepEqual(byRoute.get('/v2/workshop/schedule#now=sunset'), [schedule], 'a route with a fragment holds the page at its address');
  assert.deepEqual(own, [proxied, unlisted]);
  assert.deepEqual(loose, [blank]);
});

test('a pass keeps what every pass of its generation reached, the stronger kind winning', async () => {
  const prev = { inputs: { 'file:ui/e2e/t.test.mjs': '1', 'select:code': 'c', 'file:ui/src/b.ts': '2', 'css:ui/src/c.module.css': 'scoped', 'top:ui/src/d.ts': '3' } };
  const older = { inputs: { 'file:ui/e2e/t.test.mjs': '1', 'select:code': 'c', 'top:ui/src/f.ts': '4' } };
  const now = ['file:ui/e2e/t.test.mjs', 'top:ui/src/b.ts', 'file:ui/src/d.ts', 'file:ui/src/e.ts'];
  assert.deepEqual(merged(now, [prev, older]).sort(), ['css:ui/src/c.module.css', 'file:ui/e2e/t.test.mjs', 'file:ui/src/b.ts', 'file:ui/src/d.ts', 'file:ui/src/e.ts', 'select:code', 'top:ui/src/f.ts']);
  assert.deepEqual(merged(now, []), now);
  assert.deepEqual(merged(now, undefined), now);
  // Its generation: the same test file and the same selector code.
  const digest = async (i) => ({ 'file:ui/e2e/t.test.mjs': '1', 'select:code': 'c' })[i] ?? 'x';
  const other = { inputs: { 'file:ui/e2e/t.test.mjs': '2', 'select:code': 'c' } };
  const before = { inputs: { 'file:ui/e2e/t.test.mjs': '1' } };
  assert.deepEqual(await sameGeneration([prev, other, before, older], 'ui/e2e/t.test.mjs', digest), [prev, older], 'another test file, or a record from before the selector named itself: afresh');
});

// Review 1, finding 3: an older pass, recorded before a dependency was found,
// was accepted while the newer pass's extra input had changed.
test('an older pass holding fewer inputs than its generation needs is superseded, for files and for routes', async () => {
  const f = fixture();
  const file = 'ui/e2e/house.test.mjs';
  try {
    f.now.set('file:' + file, 't1').set('file:ui/src/late-import.ts', 'L1').set('top:ui/src/late.ts', 'T1').set('file:ui/src/late.ts', 'W1');
    const older = { key: 'old', inputs: { ...f.gen(file) } };
    const newer = { key: 'new', inputs: { ...f.gen(file), 'file:ui/src/late-import.ts': 'L1' } };
    f.put('files', file, older);
    f.put('files', file, newer);
    const run = async () => (await plan([file], { all: false, digests: f.digests, root: f.root }));
    assert.deepEqual((await run()).skip, [file], 'nothing changed');
    f.now.set('file:ui/src/late-import.ts', 'L2');
    const p = await run();
    assert.deepEqual(p.run, [file], 'the newer pass is changed, and the older one does not stand for it');
    assert.match(p.why[file], /late-import\.ts changed|superseded/);
    // the same, the older one written last (an mtime does not decide it)
    f.put('files', file, older);
    assert.deepEqual((await run()).run, [file], 'older written last');
    // a pass with the top level where another had the whole file
    f.now.set('file:ui/src/late-import.ts', 'L1');
    f.put('files', file, { key: 'top', inputs: { ...f.gen(file), 'file:ui/src/late-import.ts': 'L1', 'top:ui/src/late.ts': 'T1' } });
    f.put('files', file, { key: 'whole', inputs: { ...f.gen(file), 'file:ui/src/late-import.ts': 'L1', 'file:ui/src/late.ts': 'W0' } });
    assert.deepEqual((await run()).run, [file], 'a top level does not stand for a whole file another pass held');
    // a pass of another generation holds nothing back
    f.now.set('file:ui/src/late.ts', 'W0');
    assert.deepEqual((await run()).skip, [file], 'the widest pass matches');

    // Routes: the same, inside one sweep pass.
    f.now.set('file:' + SWEEP, 's');
    f.put('files', SWEEP, { key: 'sw', inputs: { ...f.gen(SWEEP) }, listed: ['/v2/house'] });
    f.put('routes', '/v2/house', { key: 'r-old', sweep: 'sw', inputs: { ...f.gen(SWEEP) } });
    f.put('routes', '/v2/house', { key: 'r-new', sweep: 'sw', inputs: { ...f.gen(SWEEP), 'file:ui/src/late-import.ts': 'L1' } });
    assert.deepEqual((await plan([SWEEP], { all: false, digests: f.digests, root: f.root })).routes.skip, ['/v2/house']);
    f.now.set('file:ui/src/late-import.ts', 'L2');
    assert.deepEqual((await plan([SWEEP], { all: false, digests: f.digests, root: f.root })).routes.run, ['/v2/house'], 'the older route pass does not stand for the newer');
    // and a route pass of another sweep pass still counts toward what its generation needs
    f.now.set('file:ui/src/late-import.ts', 'L1');
    f.put('routes', '/v2/house', { key: 'r-other', sweep: 'sw-before', inputs: { ...f.gen(SWEEP), 'file:ui/src/late-import.ts': 'L1', 'file:ui/src/more.ts': 'M1' } });
    assert.deepEqual((await plan([SWEEP], { all: false, digests: f.digests, root: f.root })).routes.run, ['/v2/house'], 'what another sweep pass of the same generation reached');
  } finally {
    f.done();
  }
});

test('what a file that ran imports counts as ran, however deep; what it only loads does not', async () => {
  const { pageInputs, ROOT } = await import('./frontend.mjs');
  const at = (f) => join(ROOT, 'ui/src', f);
  const graph = {
    chunks: { 'assets/c.js': { modules: [at('a.tsx'), at('b.ts'), at('c.ts'), at('d.tsx'), at('a.module.css')], css: [] } },
    imports: { [at('a.tsx')]: [at('b.ts'), at('a.module.css')], [at('b.ts')]: [at('c.ts')], [at('d.tsx')]: [at('b.ts')] },
    assets: {},
  };
  const sources = { build: { graph, classes: {} }, publicFiles: new Set(), ran: async () => new Map([[at('a.tsx'), true], [at('d.tsx'), false]]) };
  const u = await pageInputs({ complete: true, scripts: { '/v2/assets/c.js': [[0, 1]] }, requests: [], classes: [] }, sources);
  assert.deepEqual([...u.ran].sort(), ['ui/src/a.tsx', 'ui/src/b.ts', 'ui/src/c.ts']);
  assert.deepEqual([...u.loaded], ['ui/src/d.tsx']);
  assert.deepEqual([...u.present], ['ui/src/a.module.css']);
  assert.equal(u.build, true, 'a page of the app depends on what its build reads unnamed');
});

// Review 1, finding 2: a new ui/.env.production (NODE_ENV=development) changed
// the bundle and selected nothing. What the build reads unnamed is build:app.
test('what a build reads without being named changes build:app: env files there or not, the environment, what the config imports', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'select-build-'));
  const ui = join(repo, 'ui');
  mkdirSync(join(ui, 'src'), { recursive: true });
  writeFileSync(join(ui, 'helper.ts'), 'export const x = 1;\n');
  writeFileSync(join(ui, 'vite.config.ts'), "import { x } from './helper.ts';\nexport default { define: { X: JSON.stringify(x + (process.env.MY_URL ?? '')) } };\n");
  const env = { PATH: '/usr/bin' };
  const of = (e = env) => buildDigestOf(e, ui, repo);
  try {
    const base = await of();
    assert.match(base, /^[0-9a-f]{20}$/);
    assert.equal(await of(), base, 'the same tree, the same digest');
    assert.equal(await of({ ...env, UNRELATED: '1' }), base, 'a variable no build reads');
    // What the parent reads itself (env files' bytes, the tools' config files, ui's top level, what the
    // config imports) is held with Vite's part as read once: each Vite read is a node process.
    const vite = viteRead(env, ui);
    const files = (e = env) => buildDigestFrom(vite, e, ui, repo);
    assert.equal(await files(), base, 'the same digest, Vite read once');
    const differ = [];
    const put = async (name, text, why) => {
      writeFileSync(join(ui, name), text);
      differ.push([why, await files()]);
      rmSync(join(ui, name));
    };
    await put('.env.production', 'NODE_ENV=development\n', '.env.production appearing');
    await put('.env', 'VITE_A=1\n', '.env appearing');
    await put('.env.local', 'VITE_A=1\n', '.env.local appearing');
    await put('.env.production.local', 'VITE_A=1\n', '.env.production.local appearing');
    await put('.env.staging', 'VITE_A=1\n', 'another .env file appearing');
    await put('postcss.config.js', 'export default {};\n', 'a PostCSS config appearing');
    await put('.browserslistrc', 'defaults\n', 'a Browserslist config appearing');
    mkdirSync(join(ui, 'src', 'deep'));
    writeFileSync(join(ui, 'src', 'deep', 'tsconfig.json'), '{}');
    differ.push(['a tsconfig.json deep in src', await files()]);
    rmSync(join(ui, 'src', 'deep'), { recursive: true });
    writeFileSync(join(repo, 'package.json'), '{}');
    differ.push(['a package.json above ui', await files()]);
    rmSync(join(repo, 'package.json'));
    writeFileSync(join(ui, 'helper.ts'), 'export const x = 2;\n');
    differ.push(['a file the config imports', await files()]);
    writeFileSync(join(ui, 'helper.ts'), 'export const x = 1;\n');
    differ.push(['NODE_ENV', await files({ ...env, NODE_ENV: 'development' })]);
    differ.push(['a VITE_ variable', await files({ ...env, VITE_FLAG: '1' })]);
    differ.push(['a variable the config reads', await of({ ...env, MY_URL: 'x' })]);
    // and through Vite, as the real build reads it (an env file through Vite: the expansion below)
    differ.push(['a VITE_ variable, read by Vite', await of({ ...env, VITE_FLAG: '1' })]);
    for (const [why, d] of differ) assert.notEqual(d, base, why);
    assert.equal(await files(), base, 'everything put back');
    // Review 2, finding 2: .env.production's VITE_TITLE=${BUILD_KIND} built two pages from the same
    // bytes, and the digest was one. What the page is given is read after Vite expands it.
    writeFileSync(join(ui, '.env.production'), 'VITE_TITLE=${BUILD_KIND}\n');
    const first = await of({ ...env, BUILD_KIND: 'first' });
    assert.notEqual(await of({ ...env, BUILD_KIND: 'second' }), first, 'a variable an env file expands');
    rmSync(join(ui, '.env.production'));
    // ... and the config was evaluated in the step's live environment, which Vite's build changes
    // (NODE_ENV): it is evaluated in a process started with the environment handed in.
    writeFileSync(join(ui, 'vite.config.ts'), "export default { envPrefix: process.env.NODE_ENV === 'production' ? 'P_' : 'VITE_' };\n");
    const frozen = Object.freeze({ ...env, P_X: '1' });
    const was = process.env.NODE_ENV;
    const plain = await buildDigestOf(frozen, ui, repo);
    process.env.NODE_ENV = 'production';
    try {
      assert.equal(await buildDigestOf(frozen, ui, repo), plain, 'the live NODE_ENV changes nothing');
    } finally {
      if (was === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = was;
    }
    assert.notEqual(await buildDigestOf({ ...frozen, NODE_ENV: 'production' }, ui, repo), plain, 'the NODE_ENV handed in does');
    // Found checking this pass's fix with a form not written for: Vite's own documented way of reading
    // the environment in a config, loadEnv(mode, dir, ''), names no variable in the config's text.
    // What evaluating the config reads is recorded as it runs.
    const { symlinkSync } = await import('node:fs');
    const { UI: realUI } = await import('./frontend.mjs');
    symlinkSync(join(realUI, 'node_modules'), join(ui, 'node_modules'));
    writeFileSync(join(ui, 'vite.config.ts'), "import { loadEnv } from 'vite';\nexport default ({ mode }) => { const env = loadEnv(mode, import.meta.dirname, ''); return { define: { X: JSON.stringify(env.SECRET) } }; };\n");
    const all = await of({ ...env, SECRET: 'a' });
    assert.match(all, /^[0-9a-f]{20}$/);
    assert.notEqual(await of({ ...env, SECRET: 'b' }), all, 'a variable the config reads through loadEnv');
    writeFileSync(join(ui, 'vite.config.ts'), "const k = ['GLOW', 'NAME'].join('_');\nexport default ({ mode }) => ({ define: { X: JSON.stringify(globalThis.process.env[k]) } });\n");
    assert.match(await of(), /^unreadable:/, 'a computed name, read in the text: unreadable');
    writeFileSync(join(ui, 'vite.config.ts'), 'const env = process.env;\nexport default { define: { X: env.MY_URL } };\n');
    const unsure = await of();
    assert.match(unsure, /^unreadable:/, 'a config reading the environment in a form not recognized');
    assert.notEqual(await buildDigestOf({ ...env }, ui, repo), unsure, 'and it matches no later run');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

// Review 3, finding 3: buildenv.mjs evaluated the config with loadConfigFromFile alone, which skips
// what vite build does first (NODE_ENV defaulted to production), so a config branching on NODE_ENV
// was read on the other branch: two builds with different titles had one fingerprint.
test('the build fingerprint is of the build vite build makes: NODE_ENV unset, a prefix only production uses', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'select-prod-'));
  const ui = join(repo, 'ui');
  mkdirSync(ui, { recursive: true });
  writeFileSync(join(ui, 'vite.config.ts'), "export default { envPrefix: process.env.NODE_ENV === 'production' ? 'P_' : 'VITE_', logLevel: 'silent' };\n");
  writeFileSync(join(ui, 'index.html'), '<!doctype html><title>%P_TITLE%</title>\n');
  const { UI: realUI } = await import('./frontend.mjs');
  const viteBin = join(realUI, 'node_modules/vite/bin/vite.js');
  const env = (title) => ({ PATH: process.env.PATH, P_TITLE: title }); // no NODE_ENV, as a shell starts
  /** built is the title a real vite build of the fixture put in its page, in a process started with env. */
  const built = (e, out) => {
    const r = spawnSync(process.execPath, [viteBin, 'build', '--outDir', out, '--emptyOutDir'], { cwd: ui, env: e, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return /<title>(.*)<\/title>/.exec(readFileSync(join(out, 'index.html'), 'utf8'))?.[1];
  };
  try {
    const titles = ['first', 'second'].map((t) => built(env(t), join(repo, 'out-' + t)));
    assert.deepEqual(titles, ['first', 'second'], 'the two builds differ');
    const prints = [];
    for (const t of ['first', 'second']) {
      const read = viteRead(env(t), ui);
      assert.deepEqual(read.prefixes, ['P_'], 'the config read on the build\'s branch');
      assert.equal(read.nodeEnv, 'production');
      assert.equal(read.env.P_TITLE, t, 'what the fingerprint holds is what the build put in the page');
      prints.push(await buildDigestFrom(read, env(t), ui, repo));
    }
    for (const p of prints) assert.match(p, /^[0-9a-f]{20}$/);
    assert.notEqual(prints[0], prints[1], 'and so do their fingerprints');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('the config read ends once it has answered, and one that gives no answer is named and matches nothing', async () => {
  // Review 4, finding 8: a plugin's configResolved that leaves an interval open kept the child alive for ever.
  const repo = mkdtempSync(join(tmpdir(), 'select-hang-'));
  const ui = join(repo, 'ui');
  mkdirSync(ui, { recursive: true });
  const config = (body) => writeFileSync(join(ui, 'vite.config.ts'), body);
  const env = { PATH: process.env.PATH };
  try {
    // An open handle, and output of its own on stdout: the answer still comes, and the child ends.
    config("export default { logLevel: 'silent', plugins: [{ name: 'p', configResolved() { console.log('{not json'); setInterval(() => {}, 1000); } }] };\n");
    const read = viteRead(env, ui);
    assert.deepEqual(read.prefixes, ['VITE_']);
    assert.match(await buildDigestOf(env, ui, repo), /^[0-9a-f]{20}$/);
    // A plugin that ends the process before the answer: named, and a digest no later run matches.
    config("export default { plugins: [{ name: 'p', configResolved() { process.exit(0); } }] };\n");
    assert.throws(() => viteRead(env, ui), new RegExp('reading the build config ' + join(ui, 'vite.config.ts').replace(/[.]/g, '\\.') + ' gave no result'));
    const a = await buildDigestOf(env, ui, repo);
    assert.match(a, /^unreadable:reading the build config/);
    assert.notEqual(await buildDigestOf(env, ui, repo), a, 'never the same twice');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("the shipped build is checked to be this tree's when nothing runs, and built again only for a state not checked", async () => {
  const root = mkdtempSync(join(tmpdir(), 'select-shipped-'));
  const now = new Map([['build:app', 'b1'], ['file:ui/src', 's1']]);
  const digests = { get: async (i) => now.get(i) ?? 'x' };
  let shipped = 'app1', builds = 0;
  const check = (fail = false) => checkShipped({ root, digests, shipped: () => shipped, build: async () => { builds++; if (fail) throw new Error('not this tree\'s build'); return 'twin'; } });
  try {
    assert.equal(await check(), 'twin', 'a state never checked is built');
    assert.equal(await check(), null, 'then not again');
    assert.equal(builds, 1);
    now.set('build:app', 'b2');
    await assert.rejects(check(true), /not this tree/, 'a .env file changed and the shipped build not rebuilt: the twin differs, and that fails');
    assert.equal(await check(), 'twin', 'still checked after a failure');
    now.set('build:app', 'b1');
    assert.equal(await check(), null, 'a state checked before');
    shipped = 'app2';
    await assert.rejects(check(true), /not this tree/, 'the shipped build changed under a state checked before');
    assert.equal(builds, 4);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Review 1: a comment in frontend.mjs selected nothing. The selector's code is in every record.
test("every record holds the selector's own code, and a change to it is a change", async () => {
  const { inputsOf } = await import('./run.mjs');
  const inputs = await inputsOf({ nodes: [], pages: [] }, [], { bins: new Map(), sources: null });
  assert.ok(inputs.includes('select:code'), JSON.stringify(inputs));
  const before = await digest('select:code');
  assert.match(before, /^[0-9a-f]{20}$/);
  const { selectDigestOf } = await import('./digest.mjs');
  const scratch = mkdtempSync(join(tmpdir(), 'select-code-'));
  try {
    for (const f of ['digest.mjs', 'frontend.mjs', 'run.mjs', 'select.test.mjs']) writeFileSync(join(scratch, f), f);
    const a = selectDigestOf(scratch);
    writeFileSync(join(scratch, 'frontend.mjs'), 'frontend.mjs // a comment');
    assert.notEqual(selectDigestOf(scratch), a, 'a comment in frontend.mjs');
    writeFileSync(join(scratch, 'frontend.mjs'), 'frontend.mjs');
    assert.equal(selectDigestOf(scratch), a);
    writeFileSync(join(scratch, 'new.mjs'), '');
    assert.notEqual(selectDigestOf(scratch), a, 'a new file of the selector');
    rmSync(join(scratch, 'new.mjs'));
    writeFileSync(join(scratch, 'select.test.mjs'), 'changed');
    assert.equal(selectDigestOf(scratch), a, 'its tests are not how inputs are recorded');
    // review 2: only the folder's own files were listed; a folder in it is listed too
    mkdirSync(join(scratch, 'more'));
    writeFileSync(join(scratch, 'more', 'helper.mjs'), 'x');
    const sub = selectDigestOf(scratch);
    assert.notEqual(sub, a, 'a new file in a folder of the selector');
    writeFileSync(join(scratch, 'more', 'helper.mjs'), 'y');
    assert.notEqual(selectDigestOf(scratch), sub, 'a change to it');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

// select:code is the folder and SELECT_SHARED: every file the selector's code imports from
// outside the folder is listed there, and nothing listed is not imported. An import the test
// cannot read (a computed import(), a require, createRequire's) is a failure, but these, each a
// package fixed by the lockfile or Playwright's own, whose version is tool:playwright:
const COMPUTED_IMPORTS = {
  'ui/e2e/select/frontend.mjs': ['vite(): Vite, resolved from the front end\'s dependencies'],
  'ui/e2e/select/digest.mjs': ["toolDigest('chrome'): Playwright, at $PLAYWRIGHT", "toolDigest('webkit'): the same"],
};
test("select:code holds every file the selector's code imports", async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const { dirname, relative, resolve } = await import('node:path');
  const { ROOT, parseScript } = await import('./frontend.mjs');
  const { SELECT_SHARED } = await import('./digest.mjs');
  const dir = join(ROOT, 'ui/e2e/select');
  const todo = readdirSync(dir, { recursive: true }).map(String).filter((f) => /\.(m?js|ts)$/.test(f) && !f.endsWith('.test.mjs')).map((f) => join(dir, f));
  const outside = new Set();
  const seen = new Set();
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    const ast = await parseScript(readFileSync(f, 'utf8'), f.endsWith('.ts') ? 'ts' : 'js');
    const specs = [];
    const walk = (n) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) return n.forEach(walk);
      if ((n.type === 'ImportDeclaration' || n.type === 'ExportAllDeclaration' || n.type === 'ExportNamedDeclaration') && n.source) specs.push(n.source.value);
      if (n.type === 'ImportExpression') specs.push(n.source.type === 'Literal' ? n.source.value : null);
      if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && n.callee.name === 'require') specs.push(null);
      if (n.type === 'CallExpression' && n.callee.type === 'CallExpression' && n.callee.callee.type === 'Identifier' && n.callee.callee.name === 'createRequire') specs.push(null);
      for (const k in n) if (k !== 'type') walk(n[k]);
    };
    walk(ast);
    const computed = specs.filter((sp) => sp === null).length;
    assert.equal(computed, COMPUTED_IMPORTS[relative(ROOT, f)]?.length ?? 0, `${relative(ROOT, f)}: an import not written as a string, not in COMPUTED_IMPORTS`);
    for (const sp of specs.filter((x) => x !== null)) {
      if (!/^\.\.?\//.test(sp)) continue; // node: or a package (the lockfile)
      const abs = resolve(dirname(f), sp);
      if (!abs.startsWith(dir + '/')) outside.add(relative(ROOT, abs));
      todo.push(abs);
    }
  }
  assert.deepEqual([...outside].sort(), [...SELECT_SHARED].sort());
});

// Review 1, finding 4: a preload in an inherited NODE_OPTIONS made gl fail,
// and the next plan, in the same environment, skipped gl on its earlier pass.
test('what node is started with is an input; an inherited option that loads code matches nothing later', async () => {
  const f = fixture();
  const file = 'ui/e2e/gl.test.mjs';
  try {
    const at = async (env) => new Digests(env).record(['node:env', 'select:code', 'file:' + file]);
    const plain = { PATH: '/usr/bin', NODE_OPTIONS: '--max-old-space-size=4096' };
    const r = await at(plain);
    f.put('files', file, r);
    const run = async (env) => (await plan([file], { all: false, digests: new Digests(env), root: f.root })).run;
    assert.deepEqual(await run(plain), [], 'the same options: unchanged');
    assert.deepEqual(await run({ ...plain, NODE_OPTIONS: '--max-old-space-size=2048' }), [file], 'another option');
    assert.deepEqual(await run({ ...plain, NODE_ENV: 'x' }), [file], 'another NODE_ variable');
    assert.deepEqual(await run({ ...plain, NODE_TEST_CONTEXT: 'child-v8' }), [], "node --test's own");
    // Review 2, finding 3: node reads quoted tokens in NODE_OPTIONS ('"--require" x', '"--require=x"'),
    // and the list of options that load code did not see them. Only plainly written options known to
    // load nothing are cacheable: these (none written for) are not.
    for (const opt of ['--import=/scratch/preload.mjs', '--import /scratch/preload.mjs', '--require=./x.cjs', '-r ./x.cjs', '--loader=./l.mjs', '--experimental-loader ./l.mjs', '--env-file=.env',
      '"--require" /scratch/preload.cjs', '"--require=/scratch/preload.cjs"', "'--import=/x.mjs'", '--title="a b"', '--title=a\\ b', '--max-old-space-size 4096', '--stack-size=$X', '--some-new-option', '--experimental-config-file=x.json', '-C x']) {
      const env = { ...plain, NODE_OPTIONS: `--max-old-space-size=4096 ${opt}` };
      f.put('files', file, await at(env));
      assert.deepEqual(await run(env), [file], `${opt}: recorded under it, then the same again`);
    }
    for (const v of ['NODE_EXTRA_CA_CERTS', 'NODE_PATH', 'NODE_REPL_EXTERNAL_MODULE', 'NODE_SOMETHING_NEW']) {
      const env = { ...plain, [v]: '/x' };
      f.put('files', file, await at(env));
      assert.deepEqual(await run(env), [file], `${v}: a NODE_ variable that may name what node reads`);
    }
    f.put('files', file, await at({ ...plain, NODE_OPTIONS: '--max-old-space-size=4096 --enable-source-maps --title=x/y:z' }));
    assert.deepEqual(await run({ ...plain, NODE_OPTIONS: '--max-old-space-size=4096 --enable-source-maps --title=x/y:z' }), [], 'plain options known to load nothing stay cacheable');
  } finally {
    f.done();
  }
});

// Review 2, finding 5: a full sweep (no route list in the plan) revoked the sweep's pass but no
// route's; after it failed, a sweep under SWEEP_ROUTES=/v2/a passed and recorded the sweep's pass
// again, with the route list, and the next plan skipped /v2/b on its pass from before the failure.
test('a full sweep that fails or does not finish, then a filtered success, leaves the rest to run', async () => {
  for (const how of ['fails', 'is interrupted']) {
    const f = fixture();
    const sweepGen = { ...f.gen(SWEEP) };
    const own = { key: 's1', listed: ['/v2/a', '/v2/b'], inputs: { ...sweepGen } };
    const route = (r, key = 's1', inputs = {}) => ({ key: 'r' + r.length + key + Math.random().toString(36).slice(2, 6), route: r, sweep: key, inputs: { ...sweepGen, ['file:' + r]: '1', ...inputs } });
    try {
      f.now.set('file:/v2/a', '1').set('file:/v2/b', '1');
      f.put('files', SWEEP, own);
      f.put('routes', '/v2/a', route('/v2/a'));
      f.put('routes', '/v2/b', route('/v2/b'));
      const plain = await plan([SWEEP], { all: false, digests: f.digests, root: f.root });
      assert.deepEqual(plain.skip, [SWEEP], 'everything unchanged');
      // a forced full run: the plan has no route list; it revokes, then fails or is interrupted (nothing recorded)
      const forced = await plan([SWEEP], { all: true, digests: f.digests, root: f.root });
      assert.equal(forced.routes, null);
      await revokeAttempt(f.root, forced, f.digests);
      // then SWEEP_ROUTES=/v2/a of yours: the whole sweep again (p.routes null), and revoked again, then it passes:
      // the recorder writes /v2/a's pass and the sweep's own record with the route list
      const filtered = await plan([SWEEP], { all: false, digests: f.digests, root: f.root });
      assert.equal(filtered.routes, null, `after the full sweep ${how}, the sweep runs whole`);
      await revokeAttempt(f.root, filtered, f.digests);
      f.put('routes', '/v2/a', route('/v2/a'));
      f.put('files', SWEEP, { ...own, key: 's1' });
      const next = await plan([SWEEP], { all: false, digests: f.digests, root: f.root });
      assert.deepEqual(next.routes?.skip, ['/v2/a'], `${how}: /v2/a passed since`);
      assert.deepEqual(next.routes?.run, ['/v2/b'], `${how}: /v2/b has not passed since the full sweep ${how === 'fails' ? 'failed' : 'was interrupted'}`);
      assert.match(next.routes?.why['/v2/b'] ?? '', /failed, or did not finish/);
    } finally {
      f.done();
    }
  }
});

// Review 1, finding 8: passes and keep listed a slot and then stat'ed each
// file; another run's prune in between threw.
test("a slot's listing leaves out what another run prunes between its steps", () => {
  const dir = mkdtempSync(join(tmpdir(), 'select-slot-'));
  try {
    for (const k of ['a', 'b', 'c']) writeFileSync(join(dir, k + '.json'), JSON.stringify({ key: k, inputs: {} }));
    // b pruned after the listing, before its stat; c after its stat, before its read
    const io = {
      readdirSync: (d) => IO.readdirSync(d),
      statSync: (f) => { if (f.endsWith('b.json')) rmSync(f); return IO.statSync(f); },
      readFileSync: (f, e) => { if (f.endsWith('c.json')) rmSync(f, { force: true }); return IO.readFileSync(f, e); },
    };
    assert.deepEqual(passes(dir, io).map((r) => r.key), ['a']);
    // the slot itself pruned between two runs' steps
    const gone = { ...IO, readdirSync: () => { throw Object.assign(new Error('gone'), { code: 'ENOENT' }); } };
    assert.deepEqual(passes(dir, gone), []);
    // keep's prune: a file another run pruned after keep listed the slot
    for (let i = 0; i < 10; i++) writeFileSync(join(dir, `p${i}.json`), JSON.stringify({ key: 'p' + i, inputs: {} }));
    let once = false;
    const racing = { ...IO, statSync: (f) => { if (!once && f.endsWith('p3.json')) { once = true; rmSync(f); } return IO.statSync(f); } };
    keep(dir, { key: 'new', inputs: {} }, racing);
    const left = passes(dir).map((r) => r.key);
    assert.ok(left.includes('new') && left.length <= 8, JSON.stringify(left));
    // anything but a file gone still fails
    const broken = { ...IO, statSync: () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); } };
    assert.throws(() => passes(dir, broken), /denied/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Review 1, finding 4: a forced run of gl failed and recorded nothing; the
// next plan, with everything the same, skipped gl on its older pass.
test('a run that fails or does not finish leaves no pass of its state to fall back to', async () => {
  const f = fixture();
  const file = 'ui/e2e/gl.test.mjs';
  const dir = join(f.root, 'files', file.replace(/[^\w.-]+/g, '_') + '-' + require8(file));
  const run = async () => plan([file], { all: false, digests: f.digests, root: f.root });
  try {
    f.now.set('file:' + file, 'g1').set('file:ui/e2e/launch.mjs', 'L1');
    const pass = { key: 'p1', inputs: { ...f.gen(file), 'file:ui/e2e/launch.mjs': 'L1' } };
    f.put('files', file, pass);
    assert.deepEqual((await run()).skip, [file]);
    // the forced run: its passes of this state revoked before it runs, then it fails (nothing recorded)
    await revoke(dir, f.digests);
    const p = await run();
    assert.deepEqual(p.run, [file], 'the unchanged retry runs');
    assert.match(p.why[file], /failed, or did not finish/);
    // the state moves on and comes back: still the failure stands
    f.now.set('file:ui/e2e/launch.mjs', 'L2');
    assert.deepEqual((await run()).run, [file]);
    f.now.set('file:ui/e2e/launch.mjs', 'L1');
    assert.deepEqual((await run()).run, [file], 'back where it failed');
    // a pass of another state is untouched by it
    f.now.set('file:ui/e2e/launch.mjs', 'L0');
    f.put('files', file, { key: 'p0', inputs: { ...f.gen(file), 'file:ui/e2e/launch.mjs': 'L0' } });
    await revoke(join(dir), { ...f.digests, changed: async (r) => (r.key === 'p0' ? 'x' : null) }); // revoking at L1 again
    assert.deepEqual((await run()).skip, [file], 'the pass at L0 stands');
    // two passes match: both go
    f.put('files', file, { key: 'p0b', inputs: { ...f.gen(file), 'file:ui/e2e/launch.mjs': 'L0', 'top:ui/e2e/x.mjs': 'x' } });
    await revoke(dir, f.digests);
    assert.deepEqual((await run()).run, [file], 'every matching pass revoked');
    // only a new pass of the state stands for it again
    f.put('files', file, { key: 'p0b', inputs: { ...f.gen(file), 'file:ui/e2e/launch.mjs': 'L0', 'top:ui/e2e/x.mjs': 'x' } });
    assert.deepEqual((await run()).skip, [file]);
    // a revoked pass still counts toward what its generation reached
    await revoke(dir, f.digests);
    f.put('files', file, { key: 'narrow', inputs: { ...f.gen(file), 'file:ui/e2e/launch.mjs': 'L0' } });
    assert.match((await run()).why[file] ?? '', /superseded|failed/, 'a narrower pass after a revoked wider one');

    // the sweep: a route revoked runs; the sweep's own pass revoked runs the whole of it
    f.now.set('file:' + SWEEP, 's1');
    f.put('files', SWEEP, { key: 'sw', inputs: { ...f.gen(SWEEP) }, listed: ['/v2/a', '/v2/b'] });
    for (const r of ['/v2/a', '/v2/b']) f.put('routes', r, { key: 'r' + r.slice(-1), sweep: 'sw', inputs: { ...f.gen(SWEEP), ['file:' + r]: '1' } });
    f.now.set('file:/v2/a', '1').set('file:/v2/b', '1');
    const sweep = async () => plan([SWEEP], { all: false, digests: f.digests, root: f.root });
    assert.deepEqual((await sweep()).skip, [SWEEP]);
    await revoke(join(f.root, 'routes', '_v2_a-' + require8('/v2/a')), f.digests);
    assert.deepEqual((await sweep()).routes.run, ['/v2/a']);
    await revoke(join(f.root, 'files', SWEEP.replace(/[^\w.-]+/g, '_') + '-' + require8(SWEEP)), f.digests);
    const whole = await sweep();
    assert.equal(whole.routes, null, 'the whole sweep');
    assert.match(whole.why[SWEEP], /failed, or did not finish/);
  } finally {
    f.done();
  }
});

/**
 * The scripts a test process can run (anything the trace records), each
 * reading the environment only in a form jsEnvNames names: a '?' would make
 * its passes depend on the whole environment. The selector's own run-side
 * code is not run by a test process; its code is select:code.
 */
const RUN_SIDE = {
  'ui/e2e/select/digest.mjs': 'digests the environment it is handed (run.mjs)',
  'ui/e2e/select/buildenv.mjs': "digest.mjs's child: records what Vite's config reads of the environment it is started with",
  'ui/e2e/select/run.mjs': 'the step itself, not a test process',
  'ui/e2e/select/trace.mjs': 'the trace: compares what a process hands a child with its own environment, to tell what it chose to start',
  'ui/e2e/select/holes.mjs': 'the coverage check, run by hand',
  'ui/e2e/select/select.test.mjs': "the selector's own tests, run by check.sh, never by a traced test process",
};

test('every script a test process can run reads the environment in a form the selector names', async () => {
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { ROOT } = await import('./frontend.mjs');
  const scripts = [];
  for (const dir of ['ui/e2e', 'ui/tools', 'scripts']) {
    for (const f of readdirSync(join(ROOT, dir), { recursive: true }).map(String)) {
      if (f.split('/').includes('node_modules') || !/\.(m?js|ts)$/.test(f) || /\.d\.ts$/.test(f)) continue;
      if (statSync(join(ROOT, dir, f)).isFile()) scripts.push(`${dir}/${f}`);
    }
  }
  assert.ok(scripts.includes('ui/e2e/harness.mjs') && scripts.includes('ui/e2e/gl.test.mjs'), 'the scripts are found');
  const bad = [];
  for (const s of scripts) {
    if (RUN_SIDE[s]) continue;
    if ((await jsEnvNames(readFileSync(join(ROOT, s), 'utf8'), s.endsWith('.ts') ? 'ts' : 'js')).includes('?')) bad.push(s);
  }
  assert.deepEqual(bad, [], 'read the environment as process.env.NAME, or hand it whole to a program as its env');
  for (const s of Object.keys(RUN_SIDE)) assert.ok(scripts.includes(s), `${s} is listed but not there`);
});

// Found measuring the typical commits: every pass recorded in a run matched nothing in the next,
// with nothing changed. The twin build (Vite) had set NODE_ENV in the step's own process between
// the plan's digests and the record's, so node:env and build:app differed.
test('a record is digested in the environment the plan read, whatever a build sets meanwhile', async () => {
  const { START_ENV } = await import('./run.mjs');
  const before = await new Digests(START_ENV).get('node:env');
  const app = await new Digests(START_ENV).get('build:app');
  const was = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production'; // as Vite's build does
  try {
    assert.equal(await new Digests().get('node:env'), before, 'a record is of the environment as started');
    assert.equal(await new Digests().get('build:app'), app);
    assert.notEqual(await new Digests(process.env).get('node:env'), before, 'and the change would have been seen');
  } finally {
    if (was === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = was;
  }
});

test('a forced full run refuses whatever would narrow it, naming it', () => {
  // Review 3, finding 1: GLOWSTACK_E2E_ALL=1 with an inherited SWEEP_ROUTES swept one route and said it swept all.
  const plain = { PATH: '/usr/bin', SWEEP_OUT: '/x/sweep', SWEEP_VERIFY_STYLES: '1', GLOWSTACK_GL: 'software' };
  assert.deepEqual(fullRunProblems(plain, []), [], 'what changes no choice of tests is not a filter');
  const narrows = [
    [{ SWEEP_ROUTES: 'kit' }, /SWEEP_ROUTES/],
    [{ SWEEP_ROUTES: '' }, /SWEEP_ROUTES/],
    [{ PLANTS_ONLY: 'faded' }, /PLANTS_ONLY/],
    [{ GLOWSTACK_RECORD_TOUCH: '1' }, /GLOWSTACK_RECORD_TOUCH/],
    // Review 4, finding 1: node takes its filters quoted and with underscores; NODE_OPTIONS is refused whatever it holds.
    [{ NODE_OPTIONS: '--test-name-pattern=touch' }, /NODE_OPTIONS/],
    [{ NODE_OPTIONS: '"--test-name-pattern=NO_MATCH"' }, /NODE_OPTIONS/],
    [{ NODE_OPTIONS: '--test_name_pattern=NO_MATCH' }, /NODE_OPTIONS/],
    [{ NODE_OPTIONS: '--max-old-space-size=4096' }, /NODE_OPTIONS/],
    [{ NODE_OPTIONS: '' }, /NODE_OPTIONS/],
  ];
  for (const [env, named] of narrows) {
    const p = fullRunProblems({ ...plain, ...env }, []);
    assert.equal(p.length, 1, JSON.stringify(env));
    assert.match(p[0], named);
  }
  assert.match(fullRunProblems(plain, ['ui/e2e/kit.test.mjs'])[0], /kit\.test\.mjs/, 'files named on the command line');
});

test('the runner refuses an argument it does not recognize, or a value missing or malformed', () => {
  // Review 4, finding 2: --jobs bad, or --jobs with no value, became NaN and started no lane.
  const env = {};
  assert.equal(parseArgs([], env).jobs, 3);
  assert.equal(parseArgs(['--jobs', '2'], env).jobs, 2);
  assert.deepEqual(parseArgs(['ui/e2e/kit.test.mjs', '--plan', '--summary', '/x/s'], env), { all: false, plan: true, jobs: 3, summary: '/x/s', files: ['ui/e2e/kit.test.mjs'] });
  const refused = [
    [['--jobs', 'bad'], {}, /--jobs must be a whole number[\s\S]*"bad"/],
    [['--jobs'], {}, /--jobs must be a whole number[\s\S]*missing/],
    [['--jobs', '0'], {}, /--jobs/],
    [['--jobs', '-1'], {}, /--jobs/],
    [['--jobs', '1.5'], {}, /--jobs/],
    [['--jobs', ' 2'], {}, /--jobs/],
    [['--jobs=2'], {}, /not an option/],
    [['--summary'], {}, /--summary needs a file/],
    [['--summary', '--plan'], {}, /--summary needs a file/],
    [['--al'], {}, /"--al" is not an option/],
    [['ui/e2e/nope.test.mjs'], {}, /not a test file/],
    [['ui/e2e/harness.mjs'], {}, /not a test file/],
    [[], { GLOWSTACK_E2E_JOBS: 'bad' }, /GLOWSTACK_E2E_JOBS/],
    [[], { GLOWSTACK_E2E_JOBS: '' }, /GLOWSTACK_E2E_JOBS/],
    [[], { GLOWSTACK_E2E_ALL: 'yes' }, /GLOWSTACK_E2E_ALL/],
  ];
  for (const [argv, e, why] of refused) assert.throws(() => parseArgs(argv, e), why, JSON.stringify([argv, e]));
  // The real entry point, as a plan: it stops before planning.
  const r = spawnSync(process.execPath, [join(import.meta.dirname, 'run.mjs'), '--plan', '--jobs', 'bad'], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, PLAYWRIGHT: '/nonexistent', GLOWSTACK_E2E_CACHE: join(tmpdir(), 'glowstack-e2e-never-made') },
    encoding: 'utf8',
  });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /--jobs must be a whole number/);
  assert.equal(r.stdout, '', 'nothing planned or run');
});

test('a file passes only if its tests ran: the real lanes and reporter, on scratch test files', async () => {
  // Review 4, findings 1 and 2: a file whose every test was filtered out passed, and a queue no lane took said all ran.
  const repo = join(import.meta.dirname, '../../..');
  const dir = mkdtempSync(join(tmpdir(), 'select-lanes-'));
  try {
    const write = (name, body) => {
      writeFileSync(join(dir, name), "import { test, describe } from 'node:test';\n" + body);
      return relative(repo, join(dir, name));
    };
    const ran = write('ran.test.mjs', "test('runs', () => {});");
    const filtered = write('filtered.test.mjs', "test('would fail', () => { throw new Error('ran'); });");
    const skipped = write('skipped.test.mjs', "describe('a suite', () => { test('s', { skip: 'not here' }, () => {}); });");
    // Review 5, finding 5: a colon in the test's name broke the allowed reason, read back from the printed form.
    const webkit = write('webkit.test.mjs', "test('runs', () => {});\ntest('WebKit: smoke', (t) => { t.skip('Playwright has no WebKit installed'); });");
    const empty = write('empty.test.mjs', '');
    const todo = write('todo.test.mjs', "test('runs', () => {});\ntest('later', { todo: true }, () => {});");
    const fails = write('fails.test.mjs', "test('fails', () => { throw new Error('no'); });");
    const partly = write('partly.test.mjs', "test('runs', () => {});\ntest('not here', (t) => { t.skip('no Mesa EGL vendor file'); });");
    // A test a helper of another file defines: node names that file as the test's (tryon's, through harness.mjs).
    writeFileSync(join(dir, 'helper.mjs'), "import { test } from 'node:test';\nexport const define = (name) => test(name, () => {});\n");
    const helped = write('helped.test.mjs', "import { define } from './helper.mjs';\ndefine('defined by a helper');");
    const onlyWebkit = write('onlywebkit.test.mjs', "test('in WebKit', (t) => { t.skip('Playwright has no WebKit installed'); });");
    // Review 6, finding 1: the allowed reason on a suite exempted a whole suite of required tests, with none run.
    const suiteOnly = write('suiteonly.test.mjs', "describe('required', { skip: 'Playwright has no WebKit installed' }, () => {\n  test('chromium required', () => { throw Error('body'); });\n});");
    // The authorized test's name and reason, in another file than the one authorized.
    const elsewhere = write('elsewhere.test.mjs', "test('runs', () => {});\ntest('WebKit: smoke', (t) => { t.skip('Playwright has no WebKit installed'); });");
    // Review 5, finding 1: a skipped suite beside a test that ran; node reports the suite's skip and none of its tests.
    const suiteSkip = write('suiteskip.test.mjs', "test('real', () => {});\ndescribe('required suite', { skip: 'not today' }, () => {\n  test('must run', () => { throw new Error('body executed'); });\n});");
    const files = [ran, filtered, skipped, webkit, empty, todo, fails, partly, helped, onlyWebkit, suiteSkip, suiteOnly, elsewhere];
    const results = join(dir, 'results.jsonl');
    const base = { PATH: process.env.PATH, HOME: process.env.HOME };
    // The filter reaches the test process the way an inherited NODE_OPTIONS would; account holds whatever the refusal misses.
    const envOf = (f) => (f === filtered ? { ...base, NODE_OPTIONS: '--test_name_pattern=NO_MATCH' } : { ...base });
    const { worst, launched } = await lanes(files, 3, envOf, results, () => {});
    assert.equal(worst, 1, 'only the failing file exits non-zero');
    assert.equal(launched.size, files.length);
    const lines = readFileSync(results, 'utf8');
    // The scratch file webkit.test.mjs stands for mount.test.mjs: authorized by the same fields, file aside.
    const reason = 'Playwright has no WebKit installed';
    const allowed = [{ file: webkit, kind: 'test', nesting: 0, name: 'WebKit: smoke', why: reason }];
    const open = account(lines, files, { launched, allowed });
    assert.deepEqual(open.passed.sort(), [ran, webkit, todo, partly, helped, suiteSkip, elsewhere].sort(), 'a helper-defined test is its lane\'s file\'s; an allowed skip stands for a test');
    const said = (a, f) => a.problems.filter((p) => p.startsWith(f.replace(/\.test\.mjs$/, '') + ':'));
    assert.match(said(open, filtered).join(), /no test of it ran/, 'every test filtered out');
    assert.match(said(open, skipped).join(), /no test of it ran \(skipped: s: not here\)/);
    assert.match(said(open, empty).join(), /no test of it ran/);
    assert.deepEqual(said(open, fails), [], 'a failure is a failure, not a problem of accounting');
    assert.match(said(open, onlyWebkit).join(), /no test of it ran \(skipped: in WebKit: Playwright has no WebKit installed\)/, 'the reason alone allows nothing');
    assert.match(said(open, suiteOnly).join(), /no test of it ran \(skipped: the suite required: Playwright has no WebKit installed\)/);
    assert.equal(passed(lines, files).length, 7, 'passed is the same reading (with the real list, which names none of these files)');
    const full = account(lines, files, { launched, full: true, allowed });
    assert.deepEqual(full.passed.sort(), [ran, webkit, helped].sort(), 'a full run allows the one authorized skip, not a todo');
    assert.deepEqual(said(full, suiteOnly), [`${suiteOnly.replace(/\.test\.mjs$/, '')}: no test of it ran (skipped: the suite required: ${reason})`, `${suiteOnly.replace(/\.test\.mjs$/, '')}: skipped the suite required: ${reason}: a full run refuses a skipped suite, whatever its reason`]);
    assert.ok(!lines.includes('chromium required'), 'the suite-only file ran no test');
    assert.deepEqual(said(full, elsewhere), [`${elsewhere.replace(/\.test\.mjs$/, '')}: skipped WebKit: smoke: ${reason}, which a full run does not allow (ALLOWED_SKIPS names each test it allows)`], 'the authorized name and reason, in another file');
    assert.match(said(full, onlyWebkit).join(), /skipped in WebKit: Playwright has no WebKit installed, which a full run does not allow/);
    // A list naming the suite itself still allows nothing: a suite is never an allowed skip.
    const suiteNamed = account(lines, files, { launched, full: true, allowed: [...allowed, { file: suiteOnly, kind: 'suite', nesting: 0, name: 'required', why: reason }] });
    assert.ok(!suiteNamed.passed.includes(suiteOnly));
    assert.match(said(suiteNamed, suiteOnly).join(), /a full run refuses a skipped suite/);
    // With the real list, the scratch WebKit file is refused: only mount.test.mjs's test is authorized.
    assert.match(said(account(lines, files, { launched, full: true }), webkit).join(), /skipped WebKit: smoke: Playwright has no WebKit installed, which a full run does not allow/);
    assert.match(said(full, todo).join(), /todo/);
    assert.match(said(full, partly).join(), /skipped not here: no Mesa EGL vendor file, which a full run does not allow/);
    assert.deepEqual(said(full, suiteSkip), [`${suiteSkip.replace(/\.test\.mjs$/, '')}: skipped the suite required suite: not today: a full run refuses a skipped suite, whatever its reason`]);
    assert.ok(!lines.includes('must run'), 'the skipped suite\'s test never ran');
    // The real list names exactly mount.test.mjs's WebKit test, as that file declares and skips it.
    assert.deepEqual(ALLOWED_SKIPS.map(({ file, kind, nesting, name, why }) => ({ file, kind, nesting, name, why })), [
      { file: 'ui/e2e/mount.test.mjs', kind: 'test', nesting: 0, name: 'the page loads in WebKit behind a proxy', why: reason },
    ]);
    const mount = readFileSync(join(repo, 'ui/e2e/mount.test.mjs'), 'utf8');
    assert.match(mount, /^test\('the page loads in WebKit behind a proxy', /m, 'a top-level test of that name');
    assert.ok(mount.includes(`t.skip('${reason}')`), 'skipped with that reason');
    assert.ok(allowedSkip('ui/e2e/mount.test.mjs', { kind: 'test', nesting: 0, name: 'the page loads in WebKit behind a proxy', why: reason }));
    for (const off of [{ kind: 'suite' }, { nesting: 1 }, { name: 'WebKit: smoke' }, { why: 'skipped' }]) {
      assert.ok(!allowedSkip('ui/e2e/mount.test.mjs', { kind: 'test', nesting: 0, name: 'the page loads in WebKit behind a proxy', why: reason, ...off }), JSON.stringify(off));
    }
    assert.ok(!allowedSkip('ui/e2e/kit.test.mjs', { kind: 'test', nesting: 0, name: 'the page loads in WebKit behind a proxy', why: reason }));
    // A file queued but never started, as when no lane took the queue.
    const unstarted = account(lines, files, { launched: new Map([...launched].filter(([f]) => f !== ran)) });
    assert.match(said(unstarted, ran).join(), /never started/);
    assert.ok(!unstarted.passed.includes(ran));
    // A file that exited non-zero without reporting a failure did not pass.
    const crashed = account(lines, files, { launched: new Map([...launched, [ran, { code: 7, signal: null }]]) });
    assert.match(said(crashed, ran).join(), /exited 7 with no failure reported/);
    // And the lanes themselves refuse a count of jobs that starts none.
    for (const jobs of [NaN, 0, -1, 1.5, '2']) await assert.rejects(lanes([ran], jobs, envOf, results, () => {}), /jobs must be a whole number/, String(jobs));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A clock the test moves (review 4, M1): the watchdog polls and reads the time only when the test ticks it, so
// progress and expiry come in the order the test chooses, whatever the machine's scheduling.
function testClock() {
  let t = 0;
  const polls = new Set();
  return {
    now: () => t,
    every: (fn) => {
      polls.add(fn);
      return { stop: () => polls.delete(fn) };
    },
    tick(ms) {
      t += ms;
      for (const fn of [...polls]) fn();
    },
    get watching() {
      return polls.size;
    },
  };
}
// until polls a condition of files a fixture writes (its readiness, its checkpoints): no timing is asserted; the
// test's own timeout is the only bound.
const until = async (ok) => {
  while (!ok()) await new Promise((r) => setTimeout(r, 20));
};
const lines = (path) => (existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean) : []);

test('the watchdog is a ceiling: a file it ends is stalled, naming what was in flight, what was active and what last finished; advancement is what counts, not output or a repetition (review 2, M3 and M4; review 3, M2; review 4, M1)', { timeout: 120_000 }, async () => {
  const repo = join(import.meta.dirname, '../../..');
  const dir = mkdtempSync(join(tmpdir(), 'select-stall-'));
  const progressMjs = JSON.stringify(join(import.meta.dirname, '../progress.mjs'));
  const STALL = 1000;
  let resistant = null;
  try {
    // A fixture: ready(name) writes its readiness file; go(name) waits for the test's.
    const write = (name, body) => {
      writeFileSync(join(dir, name), `import { test, describe } from 'node:test';\nimport { begin, checkpoint } from ${progressMjs};\nimport { existsSync, writeFileSync } from 'node:fs';\nconst ready = (n) => writeFileSync(${JSON.stringify(dir)} + '/' + n, '');\nconst go = async (n) => { while (!existsSync(${JSON.stringify(dir)} + '/' + n)) await new Promise((r) => setTimeout(r, 10)); };\n` + body);
      return relative(repo, join(dir, name));
    };
    const envOf = () => ({ PATH: process.env.PATH, HOME: process.env.HOME });
    // One file, its own lanes and its own clock; drive(clock, progress) moves the clock as the scenario needs.
    const run = async (name, f, drive) => {
      const clock = testClock();
      const results = join(dir, `${name}.jsonl`);
      const printed = [];
      const ran = lanes([f], 1, envOf, results, (b) => printed.push(String(b)), { stall: STALL, grace: 500, clock });
      await until(() => clock.watching > 0);
      await drive(clock, results + '.0.progress');
      const out = await ran;
      return { ...out, printed: printed.join(''), results };
    };
    const at = (name) => existsSync(join(dir, name));
    // Expiry, in a known order: the test named is taken up on the reporter's record (its own advancement), the clock
    // registers that, and only then passes the ceiling with nothing more done.
    const expire = async (clock, progress, test) => {
      const out = progress.replace(/\.progress$/, '');
      await until(() => lines(out).some((l) => l.includes('"type":"test:dequeue"') && l.includes(JSON.stringify(test))));
      clock.tick(1);
      clock.tick(STALL + 1);
    };

    // Review 2's original case: one correct operation with no checkpoint inside it. In flight (it said it is ready),
    // the clock passes the ceiling: stalled, as the ruling says, since it cannot be told from a hang before then.
    const single = write('single.test.mjs', "test('finite correct silent work', async () => { ready('single.ready'); await go('single.go'); });");
    const a = await run('single', single, async (clock, progress) => {
      await until(() => at('single.ready'));
      await expire(clock, progress, 'finite correct silent work');
    });
    assert.deepEqual(a.launched.get(single).stalled?.inFlight, ['finite correct silent work'], 'one operation with no checkpoint inside it: stalled at the ceiling');
    assert.equal(a.launched.get(single).stalled.active, null, 'no operation of the harness was active');

    // The same work, divided: each step's finish is on record before the clock moves on, by less than the ceiling.
    const divided = write('divided.test.mjs', "test('finite correct silent work, in steps', async () => {\n  for (let i = 0; i < 5; i++) { await go(`step${i}.go`); checkpoint(`step ${i}`); }\n});");
    const b = await run('divided', divided, async (clock, progress) => {
      for (let i = 0; i < 5; i++) {
        writeFileSync(join(dir, `step${i}.go`), '');
        await until(() => lines(progress).length > i);
        clock.tick(STALL * 0.9);
      }
    });
    assert.deepEqual(b.launched.get(divided), { code: 0, signal: null, gap: b.launched.get(divided).gap }, 'divided into operations, each within the ceiling: left alone');

    // Stuck and talking: output is not progress.
    const noisy = write('noisy.test.mjs', "test('logs while it waits on nothing', async () => {\n  setInterval(() => console.log('still here'), 20);\n  ready('noisy.ready');\n  await new Promise(() => {});\n});");
    const c = await run('noisy', noisy, async (clock, progress) => {
      await until(() => at('noisy.ready'));
      await expire(clock, progress, 'logs while it waits on nothing');
    });
    assert.deepEqual(c.launched.get(noisy).stalled?.inFlight, ['logs while it waits on nothing'], 'talking is not progress');

    // A loop on what is already true: its first finish counts, its repetitions do not.
    const loop = write('loop.test.mjs', "test('waits on the same true thing again and again', async () => {\n  while (!existsSync(" + JSON.stringify(join(dir, 'loop.go')) + ")) { await new Promise((r) => setTimeout(r, 10)); checkpoint('the same true prerequisite'); }\n});");
    const d = await run('loop', loop, async (clock, progress) => {
      const out = progress.replace(/\.progress$/, '');
      await until(() => lines(progress).length >= 1 && lines(out).some((l) => l.includes('"type":"test:dequeue"') && l.includes('waits on the same true thing')));
      clock.tick(1); // its first finish, and its test taken up: advancement
      const seen = lines(progress).length;
      await until(() => lines(progress).length >= seen + 3); // it goes on repeating it, between two polls
      clock.tick(STALL + 1);
      writeFileSync(join(dir, 'loop.go'), ''); // and may now end: by then a repetition must not have renewed it
    });
    assert.deepEqual(d.launched.get(loop).stalled?.inFlight, ['waits on the same true thing again and again'], 'a repetition is not advancement');

    // A stuck suite: its active operation and its last finished one, each with its line.
    const stuck = write('stuck.test.mjs', "describe('the editor', () => {\n  test('before', () => { checkpoint('the page loaded'); });\n  test('waits for an end', async () => { begin('the answer to a held change'); setInterval(() => {}, 60000); await new Promise(() => {}); });\n});");
    const e = await run('stuck', stuck, async (clock, progress) => {
      await until(() => lines(progress).some((l) => l.includes('"begin"')));
      await expire(clock, progress, 'waits for an end');
    });
    assert.deepEqual(e.launched.get(stuck).stalled?.inFlight, ['the editor', 'waits for an end']);
    assert.match(e.launched.get(stuck).stalled.active, /^the answer to a held change \(.*stuck\.test\.mjs:8\)$/, 'what was active, and where');
    assert.match(e.launched.get(stuck).stalled.last, /^the page loaded \(.*stuck\.test\.mjs:7\)$/, 'and what last finished');
    assert.match(e.printed, /stuck\.test\.mjs stalled: no advancement for \d+ s \(the watchdog's ceiling\) with "the editor" › "waits for an end" in flight; active: "the answer to a held change \(.*\)"; last finished: "the page loaded \(.*\)". Ended; diagnose it as a failure, never run it again blind/);
    const acc = account(readFileSync(e.results, 'utf8'), [stuck], { launched: e.launched });
    assert.deepEqual([acc.passed, acc.problems, acc.stalled.length], [[], [], 1], 'a stall is neither a pass nor a failure');

    // The one real-process cleanup: a descendant that ignores SIGTERM, detached into its own group, its output
    // ignored. Its readiness is its pid on file; its exit is checked once the lane has returned.
    const pidFile = join(dir, 'resistant.pid');
    const leak = write('leak.test.mjs', `import { spawn } from 'node:child_process';\ntest('silent with a child that ignores TERM', async () => {\n  const p = spawn(process.execPath, ['-e', 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: true });\n  p.unref();\n  writeFileSync(${JSON.stringify(pidFile)}, String(p.pid));\n  setInterval(() => {}, 1000);\n  await new Promise(() => {});\n});`);
    const g = await run('leak', leak, async (clock, progress) => {
      await until(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8') !== '');
      await expire(clock, progress, 'silent with a child that ignores TERM');
    });
    resistant = Number(readFileSync(pidFile, 'utf8'));
    assert.ok(g.launched.get(leak).stalled, 'the leaking file stalled');
    let alive = true;
    try { process.kill(resistant, 0); } catch { alive = false; }
    assert.equal(alive, false, 'the child that ignored SIGTERM is gone when the lane returns');
  } finally {
    if (resistant) try { process.kill(resistant, 'SIGKILL'); } catch {} // the one this test's fixture started, by its recorded pid
    rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(STALL_MS, 300_000);
});

test('a lane whose file left anything alive takes no further file, and says the slot is not clean; a runner that never closes is waited for to a bound (review 3, M3)', { timeout: 90_000 }, async () => {
  const repo = join(import.meta.dirname, '../../..');
  const dir = mkdtempSync(join(tmpdir(), 'select-unclean-'));
  const real = [];
  try {
    const write = (name, body) => {
      writeFileSync(join(dir, name), "import { test } from 'node:test';\n" + body);
      return relative(repo, join(dir, name));
    };
    const first = write('first.test.mjs', "test('runs', () => {});");
    const second = write('second.test.mjs', "test('runs', () => {});");
    const results = join(dir, 'results.jsonl');
    const envOf = () => ({ PATH: process.env.PATH, HOME: process.env.HOME });
    // A survivor after close: the first file's token owns, besides its real processes, one modeled process that no
    // signal ends (as one in uninterruptible sleep). Nothing of the OS is touched for it.
    const GHOST = 987654321;
    let firstToken = null;
    const io = {
      owned: (token, pid) => {
        firstToken ??= token;
        return [...PROCESS_IO.owned(token, pid), ...(token === firstToken ? [GHOST] : [])];
      },
      alive: (pid) => pid === GHOST || PROCESS_IO.alive(pid),
      kill: (pid, sig) => pid !== GHOST && PROCESS_IO.kill(pid, sig),
    };
    const a = await lanes([first, second], 1, envOf, results, () => {}, { io, grace: 200 });
    assert.deepEqual(a.unclean, { file: first, alive: [GHOST] }, 'the survivor named, with its file');
    assert.deepEqual(a.unstarted, [second], 'the second file never started');
    assert.equal(a.launched.has(second), false);
    assert.deepEqual(a.launched.get(first).alive, [GHOST]);

    // A test runner that never closes: a stuck file, and nothing it owns answers a signal (the lanes' signals go
    // nowhere), so its runner stays alive. The lane ends anyway, at its bounds, naming what is alive.
    const stuck = write('stuck.test.mjs', "test('waits', async () => { setInterval(() => {}, 1000); await new Promise(() => {}); });");
    const deaf = { ...PROCESS_IO, kill: () => {} };
    const b = await lanes([stuck, second], 1, envOf, join(dir, 'r2.jsonl'), () => {}, { io: deaf, stall: 800, grace: 200, closeMs: 300 });
    real.push(...(b.unclean?.alive ?? []));
    assert.equal(b.launched.get(stuck).unclosed, true, 'its runner did not close');
    assert.ok(b.launched.get(stuck).stalled, 'it stalled first');
    assert.ok(b.unclean && b.unclean.file === stuck && b.unclean.alive.length >= 1, `what is alive, named: ${JSON.stringify(b.unclean)}`);
    assert.deepEqual(b.unstarted, [second]);
  } finally {
    for (const pid of real) try { process.kill(pid, 'SIGKILL'); } catch {} // the processes this test kept alive, by the pids it recorded
    rmSync(dir, { recursive: true, force: true });
  }
});

test('on NOT CLEAN the runner process itself reports and exits, with its survivors still alive (review 4, M2)', { timeout: 60_000 }, async (t) => {
  const repo = join(import.meta.dirname, '../../..');
  const dir = mkdtempSync(join(tmpdir(), 'select-outer-'));
  let survivors = [];
  try {
    const stuck = relative(repo, join(dir, 'stuck.test.mjs'));
    writeFileSync(join(dir, 'stuck.test.mjs'), "import { test } from 'node:test';\ntest('waits', async () => { setInterval(() => {}, 1000); await new Promise(() => {}); });");
    // The outer process: a lane whose file's processes answer no signal (a runner that never closes), reported as
    // main reports it, with its exit code set and nothing more to do: it must end by itself.
    writeFileSync(join(dir, 'driver.mjs'), `import { lanes, PROCESS_IO, uncleanWords } from ${JSON.stringify(join(import.meta.dirname, 'run.mjs'))};
const deaf = { ...PROCESS_IO, kill: () => {} };
const r = await lanes([${JSON.stringify(stuck)}], 1, () => ({ PATH: process.env.PATH, HOME: process.env.HOME }), ${JSON.stringify(join(dir, 'r.jsonl'))}, () => {}, { io: deaf, stall: 500, grace: 100, closeMs: 200 });
if (r.unclean) {
  console.log(uncleanWords(r.unclean, r.unstarted));
  process.exitCode = 4;
}
`);
    const outer = spawn(process.execPath, [join(dir, 'driver.mjs')], { stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '';
    outer.stdout.on('data', (c) => (said += c));
    outer.stderr.on('data', (c) => (said += c));
    const named = () => /NOT CLEAN: .* \(pids ([\d, ]+)\)/.exec(said)?.[1].split(', ').map(Number) ?? [];
    // Should it never exit (the failure this test is for), the test's own timeout ends it, and what it named, by pid.
    t.signal.addEventListener('abort', () => {
      for (const pid of [outer.pid, ...named()]) try { process.kill(pid, 'SIGKILL'); } catch {}
    });
    const code = await new Promise((ok) => outer.on('exit', ok));
    survivors = named();
    assert.equal(code, 4, `the runner exited 4 by itself: ${said}`);
    assert.ok(survivors.length >= 1, `its survivors named: ${said}`);
    let alive = 0;
    for (const pid of survivors) try { process.kill(pid, 0); alive++; } catch {}
    assert.equal(alive, survivors.length, 'and they were alive when it exited: nothing implied they died');
  } finally {
    for (const pid of survivors) try { process.kill(pid, 'SIGKILL'); } catch {} // the survivors, by the pids the run named, only after it exited
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a signal goes only to a process that carries the file\'s token when it is sent (review 3, S2)', { timeout: 30_000 }, async () => {
  const sleeper = (env) => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { env: { PATH: process.env.PATH, ...env }, stdio: 'ignore' });
  const token = `test.${process.pid}.${Date.now()}`;
  const mine = sleeper({ [LANE_ENV]: token });
  const other = sleeper({}); // stands for a pid reused by another check's process
  const pids = [mine.pid, other.pid];
  try {
    await new Promise((ok) => setTimeout(ok, 200));
    assert.equal(carries(token, mine.pid), true);
    assert.equal(carries(token, other.pid), false, 'another process does not carry it');
    assert.equal(carries('another token', mine.pid), false);
    const gone = (p) => new Promise((ok) => p.once('exit', () => ok(true)));
    PROCESS_IO.kill(other.pid, 'SIGTERM', token);
    assert.equal(await Promise.race([gone(other), new Promise((ok) => setTimeout(() => ok(false), 500))]), false, 'left alone');
    PROCESS_IO.kill(mine.pid, 'SIGTERM', token);
    assert.equal(await Promise.race([gone(mine), new Promise((ok) => setTimeout(() => ok(false), 5000))]), true, 'its own process, ended');
  } finally {
    for (const pid of pids) try { process.kill(pid, 'SIGKILL'); } catch {} // the two this test started, by the pids it recorded
  }
});

test('a finished page load is not left active, nor a failed one: an operation is closed by its own identity (review 4, S1)', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'select-goto-'));
  try {
    const prog = join(dir, 'p');
    // The real goto, in a process with a progress file, on a page whose load succeeds and one whose load fails.
    writeFileSync(join(dir, 'drive.mjs'), `import { goto } from ${JSON.stringify(join(import.meta.dirname, '../navigate.mjs'))};
import { begin, checkpoint } from ${JSON.stringify(join(import.meta.dirname, '../progress.mjs'))};
await goto({ goto: async () => 'ok' }, 'http://192.0.2.1/v2/');
await goto({ goto: async () => { throw new Error('no'); } }, 'http://192.0.2.1/v2/gone').catch(() => {});
const a = begin('the same name'); const b = begin('the same name'); checkpoint('the same name', a);
`);
    const r = spawnSync(process.execPath, [join(dir, 'drive.mjs')], { env: { PATH: process.env.PATH, GLOWSTACK_E2E_PROGRESS: prog }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const recs = readFileSync(prog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.deepEqual(recs.map((x) => x.kind), ['begin', 'done', 'begin', 'fail', 'begin', 'begin', 'done']);
    assert.equal(recs[0].id, recs[1].id, 'the load and its finish share one identity, whatever their words');
    const loads = progressOf(readFileSync(prog, 'utf8').split('\n').filter(Boolean).slice(0, 4).join('\n'));
    assert.equal(loads.active, null, 'neither page load is left active, the failed one included');
    assert.match(loads.last, /^loaded http:\/\/192\.0\.2\.1\/v2\/ /, 'the last finished is the load that finished');
    // Of the two begun under one name, the one finished is closed and the other is still active.
    assert.match(progressOf(readFileSync(prog, 'utf8')).active, /^the same name /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('operations counts the reporter\'s tests taken up and finished and the checkpoints, and no other line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'select-ops-'));
  try {
    const out = join(dir, 'r'), prog = join(dir, 'r.progress');
    writeFileSync(out, ['{"type":"test:dequeue","name":"a"}', '{"type":"test:pass","name":"a"}', '{"type":"test:complete","name":"a"}', '{"type":"test:diagnostic","message":"x"}', ''].join('\n'));
    writeFileSync(prog, '{"what":"one"}\n{"what":"two"}\n');
    assert.equal(operations(out, prog), 4);
    // Advancement: each name from each place once; a begin is not a finish.
    writeFileSync(prog, ['{"kind":"done","what":"x","where":"a:1"}', '{"kind":"done","what":"x","where":"a:1"}', '{"kind":"done","what":"x","where":"a:2"}', '{"kind":"begin","what":"y","where":"a:3"}', ''].join('\n'));
    assert.equal(operations(out, prog), 2 + 2);
    assert.deepEqual(progressOf(readFileSync(prog, 'utf8')), { active: 'y (a:3)', last: 'x (a:2)' });
    assert.equal(operations(join(dir, 'none'), join(dir, 'none2')), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('inFlight names the tests taken up and not finished, outermost first', () => {
  const l = (type, name, nesting) => JSON.stringify({ type, name, nesting });
  assert.deepEqual(inFlight([l('test:dequeue', 'a', 0), l('test:dequeue', 'b', 1), l('test:complete', 'b', 1), l('test:dequeue', 'c', 1), 'not json'].join('\n')), ['a', 'c']);
  assert.deepEqual(inFlight([l('test:dequeue', 'a', 0), l('test:complete', 'a', 0)].join('\n')), []);
  assert.deepEqual(inFlight(''), []);
});

test('the sweep passes only if it measured every route it had to, and a full run every route listed', () => {
  const repo = join(import.meta.dirname, '../../..');
  const file = join(repo, SWEEP);
  const lines = (report, extra = []) => [
    JSON.stringify({ type: 'test:pass', file, name: 'every route', nesting: 0, kind: 'test', skip: false, todo: false }),
    ...(report ? [JSON.stringify({ type: 'test:diagnostic', file, message: 'glowstack: sweep ' + JSON.stringify(report) })] : []),
    ...extra,
  ].join('\n');
  const listed = ['/v2/', '/v2/kit', '/v2/looks'];
  const all = { listed, routes: listed, measured: listed };
  const ok = (l, o) => account(l, [SWEEP], o);
  assert.deepEqual(ok(lines(all), { full: true, traced: listed }).problems, []);
  assert.match(ok(lines(null), {}).problems.join(), /reported its routes 0 times/);
  assert.match(ok(lines({ ...all, measured: ['/v2/'] }), {}).problems.join(), /measured no screen of \/v2\/kit, \/v2\/looks/);
  assert.match(ok(lines(all), { traced: ['/v2/', '/v2/kit'] }).problems.join(), /no traced page was on \/v2\/looks/);
  // A route with a fragment (the Schedule's fixed now, #now=; WP18b) is traced as the page it loads.
  const fixed = ['/v2/', '/v2/workshop/schedule', '/v2/workshop/schedule#now=sunset'];
  const pinned = { listed: fixed, routes: fixed, measured: fixed };
  assert.deepEqual(ok(lines(pinned), { full: true, traced: ['/v2/', '/v2/workshop/schedule'] }).problems, []);
  assert.match(ok(lines(pinned), { traced: ['/v2/'] }).problems.join(), /no traced page was on \/v2\/workshop\/schedule, \/v2\/workshop\/schedule#now=sunset/);
  const one = { listed, routes: ['/v2/kit'], measured: ['/v2/kit'] };
  assert.deepEqual(ok(lines(one), { chosen: ['/v2/kit'] }).problems, [], 'a plan that chose one route');
  assert.match(ok(lines(one), { full: true }).problems.join(), /a full run swept 1 of the 3 routes listed/);
  assert.match(ok(lines(one), { chosen: ['/v2/kit', '/v2/looks'] }).problems.join(), /not the routes chosen/);
  assert.match(ok(lines({ listed: [], routes: [], measured: [] }), {}).problems.join(), /listed no route/);
  assert.equal(ok(lines(one), { full: true }).passed.length, 0);
});

test('a forced full run with SWEEP_ROUTES set stops before anything runs, saying why', () => {
  // The real entry point, as a plan (so that, were the refusal gone, nothing would be built or run).
  const r = spawnSync(process.execPath, [join(import.meta.dirname, 'run.mjs'), '--plan'], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, PLAYWRIGHT: '/nonexistent', GLOWSTACK_E2E_ALL: '1', SWEEP_ROUTES: 'kit', GLOWSTACK_E2E_CACHE: join(tmpdir(), 'glowstack-e2e-never-made') },
    encoding: 'utf8',
  });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /never narrowed[\s\S]*SWEEP_ROUTES is set \("kit"\)/);
  assert.equal(r.stdout, '', 'nothing planned or run');
});
