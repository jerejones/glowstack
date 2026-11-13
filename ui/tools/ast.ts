// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Source read as TypeScript reads it, for the rules that read source
// (tools/style.ts, and the source reads in the unit tests): a syntax tree
// from TypeScript's own parser, and each name bound to its declaration by
// TypeScript's own checker, so a rule asks what a name is, not how it is
// spelled.
//
// TypeScript 7's compiler runs as its own process (typescript/unstable/*,
// pinned with the package's exact version). Every file read here goes into
// one project on a file system of its own, with no library and nothing
// resolved outside it: a name declared in the file is bound to that
// declaration; one imported, to its import (import resolution is not
// needed: a rule asks which module it came from); any other is free (no
// declaration here: a global, or an error the type check reports).

import { API } from 'typescript/unstable/sync';
import { createVirtualFileSystem } from 'typescript/unstable/fs';
import { SyntaxKind, type Node, type SourceFile } from 'typescript/unstable/ast';

export { SyntaxKind };
export type { Node, SourceFile };

/** A file read: its tree, every node in order, and what each name is bound to. */
export interface Tree {
  file: string;
  text: string;
  sf: SourceFile;
  /** Every node, in source order (parents before children). */
  all: Node[];
  /** line is a node's line, 1-based, where its first token starts. */
  line(n: Node): number;
  /**
   * decl is the declaration a name is bound to in this file (a variable,
   * a parameter, a binding element, a function, a class, an import
   * specifier or clause), or null for a free name. For the name of a
   * shorthand property ({ report }), the value's declaration.
   */
  decl(id: Node): Node | null;
  /** importOf is the module and the name a name was imported as, or null. */
  importOf(id: Node): { from: string; name: string } | null;
}

let session: { api: API; fs: ReturnType<typeof createVirtualFileSystem>; n: number; live: string[] } | null = null;
const PROJECT = '/v/tsconfig.json';

function open() {
  if (session) return session;
  const fs = createVirtualFileSystem({
    [PROJECT]: JSON.stringify({ compilerOptions: { jsx: 'preserve', noLib: true, types: [], allowJs: true, noEmit: true, module: 'esnext', target: 'esnext' }, include: ['**/*'] }),
  });
  // One thread (GOMAXPROCS, read by the Go process it starts from this one's environment): a
  // source read checks nothing in parallel, and a Go process's idle threads spin on a busy
  // machine. Beside the other unit tests, 64 threads cost about 5.8 CPU-s more.
  const was = process.env['GOMAXPROCS'];
  process.env['GOMAXPROCS'] = '1';
  let api: API;
  try {
    api = new API({ cwd: '/v', fs });
    api.updateSnapshot({ openProjects: [PROJECT] });
  } finally {
    if (was === undefined) delete process.env['GOMAXPROCS'];
    else process.env['GOMAXPROCS'] = was;
  }
  // Its process ends with this one: it stops when its pipe closes.
  session = { api, fs, n: 0, live: [] };
  return session;
}

/** closeTrees stops TypeScript's process now (it stops by itself when this one exits). */
export function closeTrees(): void {
  session?.api.close();
  session = null;
}

const EXT = /\.(?:tsx|ts|mts|jsx|mjs|js)$/;

/** parseTrees reads files ([path, text]) together: one round trip for all of them. */
export function parseTrees(files: readonly (readonly [string, string])[]): Tree[] {
  const s = open();
  const paths = files.map(([file]) => {
    const ext = EXT.exec(file)?.[0] ?? '.ts';
    return `/v/f${s.n++}${ext}`;
  });
  files.forEach(([, text], k) => s.fs.writeFile!(paths[k]!, text));
  // The files read last leave the project now. Their trees still bind when a rule asks: each
  // binds in the snapshot it was read in, which the API keeps until it is disposed (never, here:
  // the process's end stops it), so nothing is bound for a tree no rule asks about.
  const gone = s.live;
  for (const p of gone) s.fs.removeFile!(p);
  s.live = paths;
  const snap = s.api.updateSnapshot({ fileChanges: { created: paths, deleted: gone } });
  const project = snap.getProject(PROJECT);
  if (!project) throw new Error('ast.ts: no project');
  return files.map(([file, text], k) => {
    const sf = project.program.getSourceFile(paths[k]!);
    if (!sf) throw new Error(`ast.ts: ${file} was not read`);
    const all: Node[] = [];
    const visit = (n: Node): void => {
      all.push(n);
      n.forEachChild(visit);
    };
    visit(sf);
    // Names are bound the first time a rule asks, all of the file's in one request: most files
    // are never asked, and binding is most of the cost.
    let decls: Map<Node, Node | null> | null = null;
    const bind = () => {
      const byIndex = new Map<number, Node>();
      for (const n of all) byIndex.set((n as unknown as { index: number }).index, n);
      const ids = all.filter((n) => n.kind === SyntaxKind.Identifier);
      const symbols = ids.length ? project.checker.getSymbolAtLocation(ids) : [];
      const out = new Map<Node, Node | null>();
      const here = (sf as unknown as { path: string }).path;
      const local = (sym: { declarations: readonly { index: number; path: string }[] } | undefined): Node | null => {
        const d = sym?.declarations?.[0];
        return d && d.path === here ? (byIndex.get(d.index) ?? null) : null;
      };
      ids.forEach((id, i) => {
        const p = id.parent;
        if (p?.kind === SyntaxKind.ShorthandPropertyAssignment) out.set(id, local(project.checker.getShorthandAssignmentValueSymbol(p) as never));
        else out.set(id, local(symbols[i] as never));
      });
      return out;
    };
    const starts = [0];
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
    const lineAt = (pos: number) => {
      let lo = 0, hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if ((starts[mid] ?? 0) <= pos) lo = mid;
        else hi = mid - 1;
      }
      return lo + 1;
    };
    const tree: Tree = {
      file,
      text,
      sf,
      all,
      line: (n) => lineAt(n.getStart(sf)),
      decl: (id) => (decls ??= bind()).get(id) ?? null,
      importOf(id) {
        const d = tree.decl(id);
        if (!d) return null;
        let imp: Node | undefined = d;
        while (imp && imp.kind !== SyntaxKind.ImportDeclaration) imp = imp.parent;
        if (!imp) return null;
        const from = str((imp as unknown as { moduleSpecifier: Node }).moduleSpecifier) ?? '';
        if (d.kind === SyntaxKind.ImportSpecifier) {
          const spec = d as unknown as { propertyName?: Node; name: Node };
          return { from, name: (spec.propertyName ?? spec.name).getText(sf) };
        }
        return { from, name: d.kind === SyntaxKind.NamespaceImport ? '*' : 'default' };
      },
    };
    return tree;
  });
}

/** parseTree reads one file. */
export function parseTree(file: string, text: string): Tree {
  return parseTrees([[file, text]])[0]!;
}

/** unwrap is an expression without the parentheses, type assertions and ! around it. */
export function unwrap(e: Node | undefined): Node | undefined {
  while (e && (e.kind === SyntaxKind.ParenthesizedExpression || e.kind === SyntaxKind.AsExpression || e.kind === SyntaxKind.NonNullExpression || e.kind === SyntaxKind.SatisfiesExpression || e.kind === SyntaxKind.TypeAssertionExpression)) {
    e = (e as unknown as { expression: Node }).expression;
  }
  return e;
}

/** up is the nearest parent that is not a parenthesis, a type assertion or a !. */
export function up(n: Node): Node | undefined {
  let p = n.parent;
  while (p && (p.kind === SyntaxKind.ParenthesizedExpression || p.kind === SyntaxKind.AsExpression || p.kind === SyntaxKind.NonNullExpression || p.kind === SyntaxKind.SatisfiesExpression || p.kind === SyntaxKind.TypeAssertionExpression)) p = p.parent;
  return p;
}

/** str is a string literal's value (a quoted string, or a template with no ${…}), else null. */
export function str(e: Node | undefined): string | null {
  const x = unwrap(e);
  if (x && (x.kind === SyntaxKind.StringLiteral || x.kind === SyntaxKind.NoSubstitutionTemplateLiteral)) return (x as unknown as { text: string }).text;
  return null;
}

/** keyName is a property's name as a string, however it is written (a name, a quoted key, a computed literal), or null when computed from something else. */
export function keyName(name: Node | undefined): string | null {
  if (!name) return null;
  if (name.kind === SyntaxKind.Identifier || name.kind === SyntaxKind.PrivateIdentifier) return (name as unknown as { text: string }).text;
  if (name.kind === SyntaxKind.StringLiteral || name.kind === SyntaxKind.NoSubstitutionTemplateLiteral || name.kind === SyntaxKind.NumericLiteral) return (name as unknown as { text: string }).text;
  if (name.kind === SyntaxKind.ComputedPropertyName) return str((name as unknown as { expression: Node }).expression);
  return null;
}

/** text of a node, as written. */
export const textOf = (t: Tree, n: Node): string => n.getText(t.sf);

/** idText is an identifier's name, or null for any other node. */
export function idText(n: Node | undefined): string | null {
  const x = unwrap(n);
  return x?.kind === SyntaxKind.Identifier ? (x as unknown as { text: string }).text : null;
}

/** field reads a child of a node by its name in TypeScript's tree (expression, arguments, name, …). */
export function field<T = Node>(n: Node | undefined, name: string): T | undefined {
  return n ? ((n as unknown as Record<string, T>)[name] ?? undefined) : undefined;
}

/** list reads a node list child (arguments, properties, elements, …) as an array. */
export function list(n: Node | undefined, name: string): Node[] {
  const v = n ? (n as unknown as Record<string, readonly Node[] | undefined>)[name] : undefined;
  return v ? [...v] : [];
}

/** ancestors lists a node's parents, nearest first. */
export function ancestors(n: Node): Node[] {
  const out: Node[] = [];
  for (let p = n.parent; p; p = p.parent) out.push(p);
  return out;
}

/** isFunction says whether a node is a function of any kind. */
export function isFunction(n: Node | undefined): boolean {
  return !!n && (n.kind === SyntaxKind.ArrowFunction || n.kind === SyntaxKind.FunctionExpression || n.kind === SyntaxKind.FunctionDeclaration || n.kind === SyntaxKind.MethodDeclaration || n.kind === SyntaxKind.GetAccessor || n.kind === SyntaxKind.SetAccessor || n.kind === SyntaxKind.Constructor);
}

/** jsxElements lists the JSX elements (opening and self-closing tags) inside a node, or in the whole file. */
export function jsxElements(t: Tree, inside?: Node): Node[] {
  return t.all.filter((x) => (x.kind === SyntaxKind.JsxOpeningElement || x.kind === SyntaxKind.JsxSelfClosingElement) && (!inside || (x.pos >= inside.pos && x.end <= inside.end)));
}

/** tagName is a JSX element's tag as written (button, Icon, kit.Ring). */
export const tagName = (t: Tree, el: Node): string => textOf(t, field(el, 'tagName')!);

/** spreadKeys: the keys a spread of attributes may set, read where written (an object, a choice of two, defined(…) of one); null when it is not read. */
export function spreadKeys(t: Tree, e: Node | undefined): Set<string> | null {
  const x = unwrap(e);
  if (!x) return null;
  if (x.kind === SyntaxKind.ObjectLiteralExpression) {
    const out = new Set<string>();
    for (const prop of list(x, 'properties')) {
      if (prop.kind === SyntaxKind.SpreadAssignment) {
        const inner = spreadKeys(t, field(prop, 'expression'));
        if (!inner) return null;
        for (const k of inner) out.add(k);
        continue;
      }
      const key = keyName(field(prop, 'name'));
      if (key === null) return null;
      out.add(key);
    }
    return out;
  }
  if (x.kind === SyntaxKind.ConditionalExpression) {
    const a = spreadKeys(t, field(x, 'whenTrue'));
    const b = spreadKeys(t, field(x, 'whenFalse'));
    return a && b ? new Set([...a, ...b]) : null;
  }
  if (x.kind === SyntaxKind.CallExpression && idText(field(x, 'expression')) === 'defined' && t.importOf(unwrap(field(x, 'expression'))!)?.name === 'defined') return spreadKeys(t, list(x, 'arguments')[0]);
  return null;
}

/**
 * jsxProp is what an element's prop finally is, as React reads it (the
 * last attribute or spread that sets it wins): missing; bare (written with
 * no value: true); a value (the string's or the expression's node); or
 * unknown, when it is set twice or a spread that may set it comes after.
 */
export type Prop = { is: 'missing' } | { is: 'bare' } | { is: 'value'; node: Node } | { is: 'unknown'; why: string };
export function jsxProp(t: Tree, el: Node, name: string, known: (spread: Node) => Set<string> | null = () => null): Prop {
  let out: Prop = { is: 'missing' };
  let set = 0;
  for (const a of list(field(el, 'attributes'), 'properties')) {
    if (a.kind === SyntaxKind.JsxSpreadAttribute) {
      const keys = spreadKeys(t, field(a, 'expression')) ?? known(field(a, 'expression')!);
      if (!keys) out = { is: 'unknown', why: `a spread it cannot read (${textOf(t, a)})` };
      else if (keys.has(name)) out = { is: 'unknown', why: `set in a spread (${textOf(t, a)})` };
      continue;
    }
    if (textOf(t, field(a, 'name')!) !== name) continue;
    set++;
    const init = field(a, 'initializer');
    if (!init) out = { is: 'bare' };
    else if (init.kind === SyntaxKind.JsxExpression) out = field(init, 'expression') ? { is: 'value', node: field(init, 'expression')! } : { is: 'unknown', why: 'an empty {}' };
    else out = { is: 'value', node: init };
  }
  return set > 1 ? { is: 'unknown', why: `${name} written ${set} times` } : out;
}

/** jsxTrue says whether a prop is surely true (bare, or {true}); jsxString is its string, if it is one written in. */
export const jsxTrue = (p: Prop): boolean => p.is === 'bare' || (p.is === 'value' && unwrap(p.node)?.kind === SyntaxKind.TrueKeyword);
export const jsxString = (p: Prop): string | null => (p.is === 'value' ? str(p.node) : null);

/** topFunction is a file's top-level function declaration of that name. */
export function topFunction(t: Tree, name: string): Node | undefined {
  return list(t.sf, 'statements').find((s) => s.kind === SyntaxKind.FunctionDeclaration && idText(field(s, 'name')) === name);
}

/** topConst is a file's top-level const of that name: its declaration. */
export function topConst(t: Tree, name: string): Node | undefined {
  for (const s of list(t.sf, 'statements')) {
    if (s.kind !== SyntaxKind.VariableStatement) continue;
    for (const d of list(field(s, 'declarationList'), 'declarations')) if (idText(field(d, 'name')) === name) return d;
  }
  return undefined;
}

/** returnKeys: the keys of every object a function declaration returns, read where written; null when one is not read. */
export function returnKeys(t: Tree, fn: Node | undefined): Set<string> | null {
  if (!fn) return null;
  const out = new Set<string>();
  const returns = t.all.filter((x) => x.kind === SyntaxKind.ReturnStatement && x.pos >= fn.pos && x.end <= fn.end);
  if (!returns.length) return null;
  for (const r of returns) {
    let inner: Node | undefined = r.parent;
    while (inner && inner !== fn && inner.kind !== SyntaxKind.FunctionDeclaration && inner.kind !== SyntaxKind.FunctionExpression && inner.kind !== SyntaxKind.ArrowFunction) inner = inner.parent;
    if (inner !== fn) continue; // a nested function's
    const keys = spreadKeys(t, field(r, 'expression'));
    if (!keys) return null;
    for (const k of keys) out.add(k);
  }
  return out;
}
