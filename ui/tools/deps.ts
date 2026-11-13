// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The dependency lists (plan section 1, and decision 5): the front end's
// dependencies are exactly the ones listed below, each with what it earns,
// there is no other dependency list, and nothing under src/ or in
// index.html imports any package but the runtime ones, nor reaches into
// node_modules by path. That includes packages npm installs beside them
// (react-aria, react-stately, @internationalized/date, …), which would
// otherwise type-check, build and run. A test file (*.test.ts, *.test.tsx)
// may also import the dev dependencies.
//
//   node tools/deps.ts [path/to/ui]
//
// Run by scripts/check.sh. A dependency is added when it earns its place:
// add it here with what it earns. A runtime one ships to every screen, so
// it needs a strong case.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** What ships to the browser, and why. */
export const RUNTIME_WHY: Record<string, string> = {
  react: 'the screens',
  'react-aria-components': 'accessible controls, overlays and focus',
  'react-dom': 'the screens, in the page',
  three: 'the picture of the house',
};
/** What builds and tests the front end, and why. */
export const DEV_WHY: Record<string, string> = {
  '@types/react': 'types',
  '@types/react-dom': 'types',
  '@types/three': 'types',
  '@vitejs/plugin-react': 'the build',
  typescript: 'the type check',
  vite: 'the build; its transform also runs .tsx under node --test (tools/tsx.ts)',
  'monocart-coverage-reports': 'statement coverage of ui/src under the unit and browser tests together (tools/coverage.mjs)',
};
export const RUNTIME = Object.keys(RUNTIME_WHY).sort();
export const DEV = Object.keys(DEV_WHY).sort();

/** packageOf is the package a bare specifier names, or null for a relative or absolute one. */
export function packageOf(specifier: string): string | null {
  if (/^(\.{1,2}\/|\/|[a-z][a-z0-9+.-]*:)/i.test(specifier) || specifier === '.' || specifier === '..') return null;
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? specifier);
}

/**
 * specifiers lists every module a source file names: static imports and
 * re-exports, side-effect imports, import() with a string, and CSS @import
 * (quoted, or url() with or without quotes). Each is listed once.
 *
 * A static import or re-export starts its line or follows a ";", and only
 * names, braces, commas, "*" and "type" may stand between it and "from",
 * so words on the page ("Pick a look from "Tonight"") are not taken for
 * one. Spaces are optional ("import{x}from'y'" counts). The source is read
 * twice: as written, where a commented-out import ("// import x from 'y'")
 * still counts, and with its comments blanked, so a comment inside an
 * import clause or an import() hides nothing.
 */
export function specifiers(source: string): string[] {
  const found: string[] = [];
  const lead = String.raw`(?:^|;)[ \t]*(?:\/\/+[ \t]*|\/?\*+[ \t]*)?`;
  const patterns = [
    new RegExp(lead + String.raw`(?:import|export)\b[\s\w{},*$]*?\bfrom\s*['"]([^'"]+)['"]`, 'gm'),
    new RegExp(lead + String.raw`import\s*['"]([^'"]+)['"]`, 'gm'),
    /\bimport\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g,
    /@import\s*(?:url\(\s*)?['"]?([^'")\s;]+)/g,
  ];
  const blanked = source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
  for (const text of [source, blanked]) {
    for (const re of patterns) for (const m of text.matchAll(re)) if (m[1]) found.push(m[1]);
  }
  return [...new Set(found)];
}

/**
 * offHost says whether a URL or specifier leaves the host: a scheme other
 * than node: (tests) and data:, or a protocol-relative or absolute path.
 */
export function offHost(url: string): boolean {
  if (/^\/\//.test(url)) return true;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase();
  if (scheme !== undefined) return scheme !== 'node' && scheme !== 'data';
  return url.startsWith('/');
}

/**
 * htmlProblems checks the page: each inline script is read as a module, and
 * a script's src must be a relative path into the app, not node_modules or
 * another host.
 */
export function htmlProblems(file: string, html: string): string[] {
  const problems: string[] = [];
  const attr = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)?.slice(1).find((v) => v !== undefined);
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    problems.push(...importProblems(file, m[2] ?? ''));
    const src = attr(m[1] ?? '', 'src');
    if (src !== undefined && (!/^\.{1,2}\//.test(src) || /node_modules/.test(src))) {
      problems.push(`${file}: <script src="${src}">; a script is a relative path into the app, never node_modules or another host`);
    }
  }
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const href = attr(m[0], 'href');
    if (href !== undefined && (!/^\.{1,2}\//.test(href) || /node_modules/.test(href))) {
      problems.push(`${file}: <link href="${href}">; a stylesheet, icon or preload is a relative path into the app, never node_modules or another host`);
    }
  }
  return problems;
}

/** OTHER_SECTIONS are the dependency lists npm knows besides the two, and overrides, which can alias one package to another. None may exist. */
export const OTHER_SECTIONS = ['optionalDependencies', 'peerDependencies', 'bundleDependencies', 'bundledDependencies', 'overrides'];

/** listProblems checks a list against what it must be exactly. */
function listProblems(what: string, got: Record<string, string> | undefined, want: string[]): string[] {
  const names = Object.keys(got ?? {});
  const extra = names.filter((n) => !want.includes(n));
  const absent = want.filter((n) => !names.includes(n));
  return [
    ...extra.map((n) => `${what}: ${n} is not on the list in tools/deps.ts (${want.join(', ')}); add it there with what it earns`),
    ...absent.map((n) => `${what}: ${n} is missing`),
  ];
}

interface Manifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  packages?: Record<string, Manifest>;
  [section: string]: unknown;
}

/** sectionProblems names any dependency list other than the two. */
function sectionProblems(what: string, m: Manifest): string[] {
  return OTHER_SECTIONS.filter((k) => k in m).map((k) => `${what}: has ${k}; only dependencies and devDependencies may list packages`);
}

/** manifestProblems checks package.json and the lockfile's copy of it. */
export function manifestProblems(pkg: Manifest, lock: Manifest): string[] {
  const root = lock.packages?.[''] ?? {};
  return [
    ...listProblems('package.json dependencies', pkg.dependencies, RUNTIME),
    ...listProblems('package.json devDependencies', pkg.devDependencies, DEV),
    ...listProblems('package-lock.json dependencies', root.dependencies, RUNTIME),
    ...listProblems('package-lock.json devDependencies', root.devDependencies, DEV),
    ...sectionProblems('package.json', pkg),
    ...sectionProblems('package-lock.json', root),
  ];
}

/** importProblems checks one source file's imports, and that it names no path into node_modules at all. */
export function importProblems(file: string, source: string): string[] {
  const test = /\.test\.tsx?$/.test(file);
  const problems = specifiers(source).flatMap((s) => {
    if (/(^|[\\/])node_modules([\\/]|$)/.test(s)) return [`${file}: imports ${s}; name a package, never a path into node_modules`];
    if (offHost(s)) return [`${file}: imports ${s}; everything the page loads comes from this host`];
    const p = packageOf(s);
    if (p === null || RUNTIME.includes(p) || (test && DEV.includes(p))) return [];
    return [`${file}: imports ${s}; only ${RUNTIME.join(', ')} (and their subpaths) may be imported`];
  });
  // new URL('../../node_modules/…', import.meta.url), a CSS url() into it, …
  if (!problems.length && /node_modules[\\/]/.test(source)) {
    problems.push(`${file}: names a path into node_modules; name a listed package instead`);
  }
  // a stylesheet's url() on another host: a font, an image, an @import
  if (file.endsWith('.css')) {
    for (const m of source.matchAll(/\burl\(\s*['"]?([^'")\s]+)/g)) {
      if (m[1] && offHost(m[1])) problems.push(`${file}: url(${m[1]}); everything the page loads comes from this host`);
    }
  }
  return [...new Set(problems)];
}

function main(ui: string): number {
  const read = (f: string) => JSON.parse(readFileSync(join(ui, f), 'utf8')) as Manifest;
  const problems = manifestProblems(read('package.json'), read('package-lock.json'));
  const sources = readdirSync(join(ui, 'src'), { recursive: true }).filter((f) => /\.(ts|tsx|js|jsx|mjs|css)$/.test(f));
  for (const f of sources) problems.push(...importProblems('src/' + f, readFileSync(join(ui, 'src', f), 'utf8')));
  // The page itself: an inline module script would be bundled like any other.
  problems.push(...htmlProblems('index.html', readFileSync(join(ui, 'index.html'), 'utf8')));
  if (problems.length) {
    console.error('dependencies:\n  ' + problems.join('\n  '));
    return 1;
  }
  console.log(`dependencies: the ${RUNTIME.length} runtime and ${DEV.length} dev dependencies listed; index.html and ${sources.length} files under src/ import nothing else`);
  return 0;
}

if (import.meta.main) {
  process.exitCode = main(process.argv[2] ?? join(import.meta.dirname, '..'));
}
