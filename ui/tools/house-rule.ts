// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The rule that one place decides what the picture of the house shows
// (docs/architecture.md, F4b.11), checked in the source of the renderer
// (ui/src/house/house.ts) and the stage (ui/src/app/HouseStage.tsx).
//
// What it enforces is a constrained structure, not the safety of any
// JavaScript: it reads named functions (declarations, methods, arrows
// bound to a name) and the identifiers they use, with comments and
// strings blanked out. Reaching the scene through an alias it cannot see
// (a property read by a computed name, an eval) is outside it; the
// behavioral tests in ui/e2e/house.test.mjs and loads.test.ts are the
// other two checks. Within that structure:
//
// In the renderer:
//   1. `commit` is referred to (called, or read at all) only in setSite,
//      the one compatibility caller, and defined once.
//   2. `model`, the group the scene draws a site's model from, is touched
//      only where the house is made (createHouse's own body), in commit,
//      in clearModel, and in dispose; clearModel is called only by commit
//      and dispose. The site's state (geo, site, box, flat, the camera and
//      the light buffers through buildLights) is assigned only in commit.
//   3. Nothing reachable from prepare (prepare, and every local function
//      it calls, transitively) refers to commit, model, clearModel,
//      buildLights, or assigns that state.
//   4. apply, the one writer of the frame colors, first asks the frame's
//      check (`still()`) and returns if it says no, and every call to
//      apply passes a check.
// In the stage:
//   5. The view (setView, viewRef.current) is set only inside the show
//      callback: createLoads's first argument.
//   6. commit and release are called only inside createLoads's second
//      argument; setSite is never called; prepare only in load.
//   7. setFrame is called only in drawFrame, which returns early unless
//      accepts() and passes the renderer a check.

/** blank replaces comments, strings and template text with spaces, keeping every position. */
export function blank(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i]!;
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') {
        out += ' ';
        i++;
      }
    } else if (c === '/' && d === '*') {
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      out += '  ';
      i += 2;
    } else if (c === "'" || c === '"' || c === '`') {
      out += c;
      i++;
      while (i < n && src[i] !== c) {
        if (src[i] === '\\') {
          out += '  ';
          i += 2;
          continue;
        }
        // A template's ${…} keeps its code.
        if (c === '`' && src[i] === '$' && src[i + 1] === '{') {
          let depth = 0;
          do {
            if (src[i] === '{') depth++;
            if (src[i] === '}') depth--;
            out += src[i];
            i++;
          } while (i < n && depth > 0);
          continue;
        }
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      out += c;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** match is the position of the bracket closing the one at open. */
export function match(code: string, open: number): number {
  const pairs: Record<string, string> = { '(': ')', '{': '}', '[': ']', '<': '>' };
  const o = code[open]!;
  const close = pairs[o]!;
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === o) depth++;
    else if (code[i] === close) {
      depth--;
      if (depth === 0) return i;
    }
  }
  throw new Error(`no ${close} for the ${o} at ${open}`);
}

export interface Fn {
  name: string;
  /** The body, from its { to its }. */
  start: number;
  end: number;
}

const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'typeof', 'await', 'new']);

/** functions lists the named functions in blanked code: declarations, methods and arrows bound to a name. */
export function functions(code: string): Fn[] {
  const out: Fn[] = [];
  const add = (name: string, brace: number) => {
    if (!KEYWORDS.has(name) && code[brace] === '{') out.push({ name, start: brace, end: match(code, brace) });
  };
  // function name(…) {   async function name<…>(…): T {
  for (const m of code.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(/g)) {
    const close = match(code, m.index + m[0].length - 1);
    add(m[1]!, code.indexOf('{', close));
  }
  // name(…) {   async name(…) {   (methods; not calls, which are not followed by {)
  for (const m of code.matchAll(/(?:^|[\s,{;])(?:async\s+)?([A-Za-z_$][\w$]*)\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const close = match(code, open);
    const after = code.slice(close + 1).match(/^\s*(?::\s*[^{;=]+?)?\s*\{/);
    if (after && !/\b(?:if|for|while|switch|catch)\s*$/.test(code.slice(0, open))) add(m[1]!, close + 1 + after[0].length - 1);
  }
  // const name = (…) => {   name: (…) => {   const name = async (…): T => {
  for (const m of code.matchAll(/(?:(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=|([A-Za-z_$][\w$]*)\s*:)\s*(?:async\s*)?(?:\(|[A-Za-z_$][\w$]*\s*=>)/g)) {
    const name = (m[1] ?? m[2])!;
    let i = m.index + m[0].length - 1;
    if (code[i] === '(') i = match(code, i) + 1;
    const arrow = code.slice(i).match(/^\s*(?::\s*[^=]+?)?=>\s*\{/);
    if (arrow) add(name, i + arrow[0].length - 1);
  }
  // Duplicates (a method found twice) collapse; sorted outermost first.
  const seen = new Set<string>();
  return out
    .filter((f) => {
      const k = `${f.name}@${f.start}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => a.start - b.start);
}

/** inside names the functions around a position, outermost first. */
export function inside(fns: Fn[], at: number): string[] {
  return fns.filter((f) => f.start < at && at < f.end).map((f) => f.name);
}

/** innermost is the name of the innermost function around a position, or '' at the top. */
function innermost(fns: Fn[], at: number): string {
  return inside(fns, at).at(-1) ?? '';
}

/** uses lists every match of re in code, with the function around it. */
function uses(code: string, fns: Fn[], re: RegExp): { at: number; text: string; fn: string; all: string[] }[] {
  return [...code.matchAll(re)].map((m) => ({ at: m.index, text: m[0], fn: innermost(fns, m.index), all: inside(fns, m.index) }));
}

/** callees lists the local functions a function calls by name (not counting those nested in it). */
function callees(code: string, fns: Fn[], f: Fn): Set<string> {
  const names = new Set(fns.map((x) => x.name));
  const own = code.slice(f.start, f.end);
  const out = new Set<string>();
  for (const m of own.matchAll(/(?:\bapi\.)?\b([A-Za-z_$][\w$]*)\s*\(/g)) if (names.has(m[1]!) && m[1] !== f.name) out.add(m[1]!);
  return out;
}

/** args splits the argument list of the call whose ( is at open into its top-level arguments' ranges. */
export function args(code: string, open: number): [number, number][] {
  const close = match(code, open);
  const out: [number, number][] = [];
  let from = open + 1;
  let depth = 0;
  for (let i = open + 1; i < close; i++) {
    const c = code[i]!;
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === ',' && depth === 0) {
      out.push([from, i]);
      from = i + 1;
    }
  }
  if (code.slice(from, close).trim()) out.push([from, close]);
  return out;
}

const line = (code: string, at: number) => code.slice(0, at).split('\n').length;

/** houseProblems checks the renderer's source; empty when it keeps the rule. */
export function houseProblems(src: string): string[] {
  const code = blank(src);
  const fns = functions(code);
  const p: string[] = [];
  const say = (u: { at: number; text: string; all: string[] }, why: string) => p.push(`house.ts:${line(code, u.at)}: ${u.text.trim()} in ${u.all.join(' > ') || 'the top'}: ${why}`);
  const fn = (name: string) => fns.find((f) => f.name === name);
  for (const name of ['createHouse', 'commit', 'prepare', 'setSite', 'apply', 'clearModel', 'dispose']) if (!fn(name)) p.push(`house.ts: no function ${name}`);
  if (p.length) return p;
  // 1. commit, referred to only in setSite (and defined once).
  if (fns.filter((f) => f.name === 'commit').length !== 1) p.push('house.ts: commit is defined more than once');
  for (const u of uses(code, fns, /\bcommit\b(?!\s*\(\s*prepared\s*\)\s*\{)/g)) {
    // The interface's declaration, outside createHouse, can reach nothing.
    if (u.all.includes('setSite') || u.all.length === 0) continue;
    if (/\bcommit\s*\(prepared\)/.test(code.slice(u.at, u.at + 20))) continue; // its own definition
    say(u, 'commit is referred to only by setSite');
  }
  // 2. model, clearModel and the site's state, only where allowed.
  const modelOk = (u: { all: string[] }) => u.all.length === 1 || ['commit', 'clearModel', 'dispose'].includes(u.all.at(-1)!);
  for (const u of uses(code, fns, /\bmodel\b/g)) if (!modelOk(u)) say(u, 'the scene\'s model is touched only in commit, clearModel and dispose');
  for (const u of uses(code, fns, /\bclearModel\s*\(/g)) {
    if (/function\s+$/.test(code.slice(Math.max(0, u.at - 9), u.at))) continue; // its definition
    if (!['commit', 'dispose'].includes(u.fn)) say(u, 'clearModel is called only by commit and dispose');
  }
  for (const u of uses(code, fns, /(?<![.\w])(?:geo|site|box|flat|lightSpacing|camera)\s*=(?!=)/g)) {
    if (u.all.length === 1 || u.fn === 'commit') continue;
    // The site's state is set only by commit; dispose may clear it.
    say(u, 'the site\'s state is assigned only in commit');
  }
  for (const u of uses(code, fns, /\bbuildLights\s*\(/g)) if (u.fn !== 'commit' && !/function\s+$/.test(code.slice(Math.max(0, u.at - 9), u.at))) say(u, 'the light buffers are rebuilt only in commit');
  // 3. Nothing reachable from prepare touches what is on screen.
  const reach = new Set<string>(['prepare']);
  for (let grew = true; grew; ) {
    grew = false;
    for (const name of [...reach]) for (const f of fns.filter((x) => x.name === name)) for (const c of callees(code, fns, f)) if (!reach.has(c)) {
      reach.add(c);
      grew = true;
    }
  }
  const banned = /\bcommit\b|\bmodel\b|\bclearModel\b|\bbuildLights\b|\brebuildStrips\b|\binvalidate\b|\bstartView\b|(?<![.\w])(?:geo|site|box|flat|camera)\s*=(?!=)/g;
  for (const name of reach) for (const f of fns.filter((x) => x.name === name)) {
    const own = code.slice(f.start, f.end);
    for (const m of own.matchAll(banned)) {
      const at = f.start + m.index;
      // Only what is this function's own, not a nested function's (checked as its own reach entry).
      if (innermost(fns, at) !== f.name) continue;
      p.push(`house.ts:${line(code, at)}: ${m[0].trim()} in ${f.name}, reachable from prepare: preparing touches nothing on screen`);
    }
  }
  // 4. apply asks the frame's check first, and every call passes one.
  const ap = fn('apply')!;
  const first = code.slice(ap.start + 1, ap.end).trim();
  if (!/^if\s*\([^)]*!\s*still\s*\(\s*\)[^)]*\)\s*\{[^}]*return/.test(first)) p.push(`house.ts:${line(code, ap.start)}: apply must first return unless still()`);
  for (const m of code.matchAll(/(?<![\w.])apply\s*\(/g)) {
    if (/function\s+$/.test(code.slice(Math.max(0, m.index - 9), m.index))) continue;
    const open = m.index + m[0].length - 1;
    if (args(code, open).length !== 3) p.push(`house.ts:${line(code, m.index)}: apply called without the frame's check`);
  }
  return p;
}

/** stageProblems checks the stage's source; empty when it keeps the rule. */
export function stageProblems(src: string): string[] {
  const code = blank(src);
  const fns = functions(code);
  const p: string[] = [];
  const say = (at: number, what: string, why: string) => p.push(`HouseStage.tsx:${line(code, at)}: ${what}: ${why}`);
  const call = [...code.matchAll(/\bcreateLoads\s*<[^>]*>\s*\(/g)].find((m) => !/typeof\s+$/.test(code.slice(Math.max(0, m.index - 8), m.index)));
  if (!call) return ['HouseStage.tsx: the stage makes no loads (createLoads)'];
  const a = args(code, call.index + call[0].length - 1);
  if (a.length !== 2) return ['HouseStage.tsx: createLoads takes a show callback and the renderer\'s commit and release'];
  const inArg = (k: number, at: number) => a[k]![0] <= at && at < a[k]![1];
  // 5. The view is set only in the show callback.
  for (const m of code.matchAll(/\bsetView\s*\(|\bviewRef\.current\s*=(?!=)/g)) if (!inArg(0, m.index)) say(m.index, m[0], 'what is shown is set only by the loads\' show callback');
  // 6. commit and release only in the loads' renderer; no setSite; prepare only in load.
  for (const m of code.matchAll(/\.(commit|release)\s*\(/g)) if (!inArg(1, m.index)) say(m.index, m[0], 'a site reaches the renderer only through the loads');
  for (const m of code.matchAll(/\.setSite\b/g)) say(m.index, m[0], 'the stage never calls setSite: loads prepare, and only the loads commit');
  for (const m of code.matchAll(/\.prepare\s*\(/g)) if (!inside(fns, m.index).includes('load')) say(m.index, m[0], 'a site is prepared only in load');
  // 7. Frames reach the renderer only through drawFrame, checked and carrying a check.
  for (const m of code.matchAll(/\.setFrame\s*\(/g)) {
    if (!inside(fns, m.index).includes('drawFrame')) say(m.index, m[0], 'frames reach the renderer only through drawFrame');
    else if (args(code, m.index + m[0].length - 1).length !== 3) say(m.index, m[0], 'drawFrame hands the renderer the frame\'s check');
  }
  const df = fns.find((f) => f.name === 'drawFrame');
  if (!df) p.push('HouseStage.tsx: no drawFrame');
  else {
    const body = code.slice(df.start, df.end);
    const guard = body.search(/if\s*\(\s*!\s*accepts\s*\([^)]*\)\s*\)\s*return\b/);
    const set = body.search(/\.setFrame\s*\(/);
    if (guard < 0 || set < 0 || guard > set) say(df.start, 'drawFrame', 'returns before setFrame unless accepts()');
  }
  return p;
}
