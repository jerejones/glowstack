// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// From what a page ran (pages.mjs) to the source files it depends on.
//
// The page that runs is the shipped build (internal/uiapi/static/app,
// embedded in glowstack). twin() builds it again from the same tree, with
// three things the shipped build does not keep: hidden source maps, the
// bundle's graph (each chunk's modules, each module's imports, each
// asset's source) and each CSS module's class names. It must come out
// byte for byte the same as the shipped build, or nothing is recorded.
//
// pageInputs() then sorts the source files of one page by how far a
// change in them can reach it:
//
//   ran      code of the file ran: a stretch V8 says ran maps (through the
//            source map) into one of its functions' bodies or parameters;
//            or a file that ran imports it, directly or not (its code can
//            be called at any later moment). Any change to it can matter.
//   loaded   the file's chunk was loaded, or it is imported by a file that
//            was, but none of its functions ran: only its top level ran,
//            so only a change outside its function bodies can matter
//            (topLevel, digest.mjs).
//   used     a CSS module some element carried a class of: any change.
//   present  a CSS module that was loaded and whose classes nothing
//            carried: only a rule that needs none of its classes can
//            matter (scoped, css.mjs), unless it brings in a file
//            (composes … from, @import, @value … from): then all of it,
//            and what it brings in.
//   files    plain stylesheets, fonts, the public files and index.html
//            the page fetched, and every file a used module or a plain
//            stylesheet brings in (cssClosure): any change.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { cssClosure } from './css.mjs';

export const ROOT = resolve(import.meta.dirname, '../../..');
export const UI = join(ROOT, 'ui');
/** Where the shipped build is (vite.config.ts's outDir). */
export const SHIPPED = join(ROOT, 'internal/uiapi/static/app');

/**
 * The build's own configuration: every page of the app depends on these,
 * and on build:app (digest.mjs), which holds what the build reads without
 * being named: env files, the mode, the environment, what the config
 * imports, the tools' own config files.
 */
export const BUILD_CONFIG = ['ui/vite.config.ts', 'ui/tsconfig.json', 'ui/package.json', 'ui/package-lock.json', 'ui/index.html'];

/** The whole app, for a page whose use could not be read (WebKit, a popup, a failed take). */
export const WHOLE_APP = ['ui/src', 'ui/public', 'ui/third_party', ...BUILD_CONFIG];

/** vite, from the front end's own dependencies. */
export async function vite() {
  const req = createRequire(join(UI, 'package.json'));
  return import(pathToFileURL(req.resolve('vite')).href);
}

const rel = (abs) => relative(ROOT, abs).split(sep).join('/');

/**
 * twin builds the app again into out, with hidden source maps, and returns
 * what the shipped build does not keep. It throws if the twin differs from
 * the shipped build in any file: then the shipped build is not this tree's.
 */
export async function twin(out, shipped = SHIPPED) {
  const { build } = await vite();
  const classes = {};
  const graph = { chunks: {}, assets: {}, imports: {} };
  await build({
    root: UI,
    configFile: join(UI, 'vite.config.ts'),
    logLevel: 'warn',
    build: { outDir: out, emptyOutDir: true, sourcemap: 'hidden' },
    css: { modules: { getJSON: (file, json) => { classes[rel(file)] = Object.values(json).flatMap((v) => String(v).split(/\s+/)).filter(Boolean); } } },
    plugins: [{
      name: 'glowstack-e2e-graph',
      generateBundle(_, bundle) {
        for (const [file, c] of Object.entries(bundle)) {
          if (c.type === 'chunk') {
            graph.chunks[file] = { modules: (c.moduleIds ?? Object.keys(c.modules)).map((m) => (m.startsWith('/') ? m : '\0' + m)), imports: c.imports, css: [...(c.viteMetadata?.importedCss ?? [])] };
          } else {
            graph.assets[file] = (c.originalFileNames ?? []).map((f) => (f.startsWith('/') ? rel(f) : rel(join(UI, f))));
          }
        }
        for (const id of this.getModuleIds()) {
          const info = this.getModuleInfo(id);
          if (info && id.startsWith('/')) graph.imports[id] = info.importedIds.filter((x) => x.startsWith('/'));
        }
      },
    }],
  });
  const differ = sameBuild(shipped, out);
  if (differ.length) throw new Error(`the page in ${rel(shipped)} is not this tree's build (${differ.slice(0, 3).join(', ')}${differ.length > 3 ? ', …' : ''}); build it (npm --prefix ui run build)`);
  return { out, graph, classes };
}

/** files lists a folder's files, relative to it. */
function files(dir) {
  return readdirSync(dir, { recursive: true }).filter((f) => statSync(join(dir, f)).isFile()).map((f) => f.split(sep).join('/')).sort();
}

/** sameBuild lists what differs between two builds, ignoring source maps (only the twin has them). */
export function sameBuild(a, b) {
  const fa = files(a);
  const fb = files(b).filter((f) => !f.endsWith('.map'));
  const out = [...fa.filter((f) => !fb.includes(f)), ...fb.filter((f) => !fa.includes(f))];
  for (const f of fa) if (fb.includes(f) && !readFileSync(join(a, f)).equals(readFileSync(join(b, f)))) out.push(f);
  return out;
}

const B64 = Object.fromEntries([...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].map((c, i) => [c, i]));

/** decode reads a source map's mappings: per generated line, [column, source, line, column] (0-based). */
export function decode(mappings) {
  const lines = [];
  let src = 0, line = 0, col = 0;
  for (const text of mappings.split(';')) {
    const segs = [];
    let gen = 0;
    for (const seg of text.split(',')) {
      if (!seg) continue;
      const v = [];
      let n = 0, shift = 0;
      for (const ch of seg) {
        const d = B64[ch];
        n += (d & 31) << shift;
        if (d & 32) { shift += 5; continue; }
        v.push(n & 1 ? -(n >>> 1) : n >>> 1);
        n = 0;
        shift = 0;
      }
      gen += v[0];
      if (v.length >= 4) {
        src += v[1];
        line += v[2];
        col += v[3];
        segs.push([gen, src, line, col]);
      }
    }
    lines.push(segs);
  }
  return lines;
}

/** lineStarts is where each line of a text starts. */
export function lineStarts(text) {
  const out = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) out.push(i + 1);
  return out;
}

/** langOf is the parser's language for a source file, or null for one that is not a script. */
export const langOf = (path) => (/\.tsx$/.test(path) ? 'tsx' : /\.ts$/.test(path) ? 'ts' : /\.jsx$/.test(path) ? 'jsx' : /\.m?js$/.test(path) ? 'js' : null);

let parse;
/** parseScript parses a script with Vite's parser (an ESTree tree, each node with start and end). */
export async function parseScript(text, lang) {
  parse ??= (await vite()).parseAst;
  return parse(text, { lang });
}

/** functions lists a script's functions: each one's range, and where its body and parameters are ([start, end)). */
export async function functions(text, lang) {
  parse ??= (await vite()).parseAst;
  const ast = parse(text, { lang });
  const out = [];
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) walk(x); return; }
    if (n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression') {
      out.push({ start: n.start, end: n.end, id: n.id?.name ?? null, decl: n.type === 'FunctionDeclaration', inside: [...(n.params ?? []).map((p) => [p.start, p.end]), ...(n.body ? [[n.body.start, n.body.end]] : [])] });
    }
    for (const k in n) if (k !== 'parent' && k !== 'type') walk(n[k]);
  };
  walk(ast);
  return out;
}

/**
 * Sources caches what pageInputs needs of a twin build: each chunk's text
 * and decoded map, and each source's functions.
 */
export class Sources {
  constructor(build) {
    this.build = build;
    this.chunks = new Map();
    this.fns = new Map();
  }

  /**
   * chunk reads a built chunk once: its map's segments in the order of
   * their offsets, and for each, its source (an index into srcs; -1 for a
   * package's or the bundler's own code) and whether it falls inside one of
   * that source's functions.
   *
   * A chunk with no map (HS's landing runs: rolldown writes none for its
   * own runtime, the interop helpers it splits into a chunk of their own
   * when more than one chunk needs them): if the build's graph lists no
   * module of ours in it (every id virtual, or none), it is the bundler's
   * own code, and no source of ours ran in it; any other chunk without a
   * map has inputs that are not known, and is marked unknown, so the page
   * that ran it depends on everything (pageInputs), never on nothing.
   */
  async chunk(file) {
    let c = this.chunks.get(file);
    if (!c) {
      const text = readFileSync(join(this.build.out, file), 'utf8');
      if (!existsSync(join(this.build.out, file + '.map'))) {
        const modules = this.build.graph?.chunks?.[file]?.modules ?? null;
        const bundlers = modules !== null && modules.every((m) => !m.startsWith('/'));
        c = { srcs: [], offs: new Float64Array(0), src: new Int32Array(0), inside: new Uint8Array(0), unknown: !bundlers };
        this.chunks.set(file, c);
        return c;
      }
      const map = JSON.parse(readFileSync(join(this.build.out, file + '.map'), 'utf8'));
      const dir = dirname(join(this.build.out, file));
      const starts = lineStarts(text);
      const lines = decode(map.mappings);
      const srcs = map.sources.map((s) => resolve(dir, s));
      const n = lines.reduce((t, l) => t + l.length, 0);
      c = { srcs, offs: new Float64Array(n), src: new Int32Array(n), inside: new Uint8Array(n) };
      let k = 0;
      for (let l = 0; l < lines.length; l++) {
        for (const [col, src, line, scol] of lines[l]) {
          c.offs[k] = starts[l] + col;
          const abs = srcs[src];
          c.src[k] = abs && inSource(abs) ? src : -1;
          if (c.src[k] >= 0) c.inside[k] = (await this.inFunction(abs, map.sourcesContent?.[src] ?? readFileSync(abs, 'utf8'), line, scol)) ? 1 : 0;
          k++;
        }
      }
      this.chunks.set(file, c);
    }
    return c;
  }

  /** inFunction says whether a position of a source (0-based line and column) is inside one of its functions' bodies or parameters. */
  async inFunction(abs, content, line, col) {
    let f = this.fns.get(abs);
    if (!f) {
      const lang = langOf(abs);
      let list = [];
      if (lang) {
        try {
          list = await functions(content, lang);
        } catch {
          list = null; // unparsable: count every position as inside
        }
      }
      f = { starts: lineStarts(content), list };
      this.fns.set(abs, f);
    }
    if (f.list === null) return true;
    const pos = (f.starts[line] ?? Infinity) + col;
    return f.list.some((fn) => fn.inside.some(([s, e]) => pos >= s && pos < e));
  }

  /**
   * ran lists, for one chunk and the stretches of it that ran, each of the app's sources with code that ran ({abs:
   * inside a function}); null when the chunk's inputs are not known (no map, and not the bundler's own: chunk).
   */
  async ran(file, stretches) {
    const c = await this.chunk(file);
    if (c.unknown) return null;
    const out = new Map();
    for (const [s, e] of stretches) {
      let lo = 0, hi = c.offs.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (c.offs[mid] < s) lo = mid + 1;
        else hi = mid;
      }
      for (let k = lo; k < c.offs.length && c.offs[k] < e; k++) {
        const src = c.src[k];
        if (src < 0) continue;
        const abs = c.srcs[src];
        if (c.inside[k]) out.set(abs, true);
        else if (!out.has(abs)) out.set(abs, false);
      }
    }
    return out;
  }
}

/** inSource says whether an absolute path is one of the app's own files (not a package, not the bundler's). */
const inSource = (abs) => abs.startsWith(join(UI, 'src') + sep);

/**
 * pageInputs sorts the files one page record depends on (see the top of
 * this file). requestPath: a path the page fetched, with or without a mount.
 */
export async function pageInputs(page, sources) {
  const { graph, classes } = sources.build;
  const out = { ran: new Set(), loaded: new Set(), used: new Set(), present: new Set(), files: new Set(), whole: false, unknown: [] };
  if (!page.complete) {
    out.whole = true;
    return out;
  }
  const loadedChunks = new Set();
  const cssAssets = new Set();
  let app = false;
  const asAsset = (p) => {
    const m = /\/(assets\/[^/]+)$/.exec(p);
    return m ? m[1] : null;
  };
  for (const [url, stretches] of Object.entries(page.scripts)) {
    const file = asAsset(url);
    if (!file || !graph.chunks[file]) { out.unknown.push(url); continue; }
    app = true;
    loadedChunks.add(file);
    const ran = await sources.ran(file, stretches);
    // A chunk whose inputs are not known: this page depends on everything (Sources.chunk).
    if (ran === null) {
      out.whole = true;
      continue;
    }
    for (const [abs, inside] of ran) {
      if (!inSource(abs)) continue;
      if (inside) out.ran.add(rel(abs));
    }
  }
  const publicFiles = (sources.publicFiles ??= new Set(files(join(UI, 'public'))));
  for (const p of page.requests) {
    const file = asAsset(p);
    if (file && graph.chunks[file]) { loadedChunks.add(file); app = true; continue; }
    if (file && file.endsWith('.css')) { cssAssets.add(file); app = true; continue; }
    if (file && graph.assets[file]) { for (const f of graph.assets[file]) out.files.add(f); continue; }
    // a public file (manifest, icons), served from the build's top folder under any mount
    const parts = p.split('/').filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      const tail = parts.slice(i).join('/');
      if (publicFiles.has(tail)) { out.files.add('ui/public/' + tail); break; }
    }
  }
  // Every module of a loaded chunk ran its top level; and a module they import whose code the
  // bundle dropped is loaded too, so a change that brings code into the bundle is seen.
  const todo = [];
  for (const file of loadedChunks) {
    const c = graph.chunks[file];
    todo.push(...c.modules);
    for (const css of c.css) cssAssets.add(css);
  }
  for (const css of cssAssets) {
    for (const c of Object.values(graph.chunks)) if (c.css.includes(css)) todo.push(...c.modules.filter((m) => /\.css$/.test(m)));
  }
  const seen = new Set();
  while (todo.length) {
    const m = todo.pop();
    if (seen.has(m)) continue;
    seen.add(m);
    for (const i of graph.imports[m] ?? []) todo.push(i);
  }
  // A file whose code ran can call into anything it imports, at any later moment: what arrives
  // after a page closed (a thumbnail's sprite, a frame from the server) runs code its importer
  // already holds. So what a file that ran imports, and so on, counts as ran.
  const grow = [...out.ran].map((r) => join(ROOT, r));
  while (grow.length) {
    for (const i of graph.imports[grow.pop()] ?? []) {
      if (!inSource(i) || /\.css$/.test(i)) continue;
      const r = rel(i);
      if (!out.ran.has(r)) { out.ran.add(r); grow.push(i); }
    }
  }
  const pageClasses = new Set(page.classes);
  for (const abs of seen) {
    if (!inSource(abs)) continue;
    const r = rel(abs);
    if (/\.module\.css$/.test(r)) {
      if ((classes[r] ?? []).some((c) => pageClasses.has(c))) out.used.add(r);
      else out.present.add(r);
    } else if (/\.css$/.test(r)) {
      out.files.add(r);
    } else if (!out.ran.has(r)) {
      if (langOf(r)) out.loaded.add(r);
      else out.files.add(r);
    }
  }
  // What a stylesheet composes or imports is inlined into it, so it is not in the graph: every
  // file a used module or a plain stylesheet brings in is an input too; one not followed, the app.
  for (const f of [...out.used, ...[...out.files].filter((x) => /\.css$/.test(x))]) {
    const deps = cssClosure(f);
    if (deps === null) { out.whole = true; return out; }
    for (const d of deps) out.files.add(d);
  }
  if (app) for (const f of BUILD_CONFIG) out.files.add(f);
  out.build = app;
  return out;
}
