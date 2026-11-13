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
  const api = new API({ cwd: '/v', fs });
  api.updateSnapshot({ openProjects: [PROJECT] });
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
    const byIndex = new Map<number, Node>();
    for (const n of all) byIndex.set((n as unknown as { index: number }).index, n);
    const ids = all.filter((n) => n.kind === SyntaxKind.Identifier);
    const symbols = ids.length ? project.checker.getSymbolAtLocation(ids) : [];
    const decls = new Map<Node, Node | null>();
    const here = (sf as unknown as { path: string }).path;
    const local = (sym: { declarations: readonly { index: number; path: string }[] } | undefined): Node | null => {
      const d = sym?.declarations?.[0];
      return d && d.path === here ? (byIndex.get(d.index) ?? null) : null;
    };
    ids.forEach((id, i) => {
      const p = id.parent;
      if (p?.kind === SyntaxKind.ShorthandPropertyAssignment) decls.set(id, local(project.checker.getShorthandAssignmentValueSymbol(p) as never));
      else decls.set(id, local(symbols[i] as never));
    });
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
      decl: (id) => decls.get(id) ?? null,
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
