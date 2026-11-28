// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// UI module architecture check (run by tools/style.ts and standalone via
// `node tools/arch.ts`). Enforces:
//
//   1. Zero file-level circular dependencies across ui/src/ (static imports,
//      re-exports, dynamic import(), and CSS @import).
//   2. Layered dependency DAG and feature isolation:
//        styles <- api <- { house, kit } <- app <- { phone, studio, show, workshop, kitpage } <- main.tsx
//      Feature surfaces do not import sibling feature surfaces except through
//      explicitly documented shell routing mounts (SHELL_MOUNTS) or the
//      shrink-only migration list (DEBT_EDGES).
//   3. Shrink-only invariant: every edge in SHELL_MOUNTS and DEBT_EDGES must
//      exist in src/; when a debt edge is eliminated, its entry must be removed.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { field, list, parseTrees, str, SyntaxKind, unwrap, type Tree } from './ast.ts';

type Layer = 'styles' | 'api' | 'root' | 'house' | 'kit' | 'app' | 'phone' | 'studio' | 'show' | 'workshop' | 'kitpage' | 'main';

const ALLOWED_LAYERS: Record<Layer, ReadonlySet<Layer>> = {
  styles: new Set<Layer>(['styles']),
  api: new Set<Layer>(['api']),
  root: new Set<Layer>(['root', 'styles', 'api']),
  house: new Set<Layer>(['house', 'api', 'styles', 'root']),
  kit: new Set<Layer>(['kit', 'api', 'styles', 'root']),
  app: new Set<Layer>(['app', 'kit', 'house', 'api', 'styles', 'root']),
  phone: new Set<Layer>(['phone', 'app', 'kit', 'house', 'api', 'styles', 'root']),
  studio: new Set<Layer>(['studio', 'app', 'kit', 'house', 'api', 'styles', 'root']),
  show: new Set<Layer>(['show', 'app', 'kit', 'house', 'api', 'styles', 'root']),
  workshop: new Set<Layer>(['workshop', 'app', 'kit', 'house', 'api', 'styles', 'root']),
  kitpage: new Set<Layer>(['kitpage', 'app', 'kit', 'house', 'api', 'styles', 'root']),
  main: new Set<Layer>(['main', 'app', 'kit', 'house', 'api', 'styles', 'root', 'phone', 'studio', 'show', 'workshop', 'kitpage']),
};

/**
 * Permanent cross-layer seams: top-level shell routing mounts and deliberate
 * kit/house integration points. Every entry must exist in src/.
 */
export const SHELL_MOUNTS: Record<string, string> = {
  'app/App.tsx -> phone/DashCard.tsx': 'top-level app shell renders dashboard cards for the overview',
  'app/App.tsx -> phone/PhoneShell.tsx': 'top-level app shell mounts the phone shell',
  'app/App.tsx -> studio/DesktopShell.tsx': 'top-level app shell lazy-mounts the desktop shell',
  'house/tapHold.ts -> kit/press.ts': '3D house tap-and-hold coordinates with the shared pointer press arbiter',
  'kit/ListRow.tsx -> app/Link.tsx': 'navigable list rows render app router links',
  'kit/Overlays.tsx -> app/LightsGate.tsx': 'modal overlays gate light-changing actions via LightsGate',
  'kit/Sheet.tsx -> app/LightsGate.tsx': 'sheets gate light-changing actions via LightsGate',
  'kit/control.tsx -> app/LightsGate.tsx': 'gated kit controls read LightsGate connection/lock state',
  'phone/PhoneShell.tsx -> workshop/HealthDetail.tsx': 'phone shell lazy-mounts Workshop health detail route',
  'phone/PhoneShell.tsx -> workshop/Workshop.tsx': 'phone shell lazy-mounts Workshop overview route',
  'phone/PhoneShell.tsx -> workshop/calibrate/Calibrate.tsx': 'phone shell lazy-mounts Workshop calibration route',
  'phone/PhoneShell.tsx -> workshop/views/PhoneViews.tsx': 'phone shell lazy-mounts Workshop views route',
  'studio/DesktopShell.tsx -> show/ShowEditor.tsx': 'desktop shell lazy-mounts the Show Editor route',
  'studio/DesktopShell.tsx -> workshop/WorkshopPage.tsx': 'desktop shell lazy-mounts the Workshop desk route',
};

/**
 * Shrink-only cross-layer migration list. Do NOT add new entries here; burn
 * existing entries down by moving shared concepts to app/ or kit/.
 */
export const DEBT_EDGES: Record<string, string> = {
  'app/placeAddress.ts -> studio/placeSet.ts': 'move placeSet.ts to app/',
  'app/useSeed.ts -> studio/tryOrigin.ts': 'move tryOrigin.ts to app/',
  'kit/KitHandles.tsx -> studio/Handles.module.css': 'move /kit showcase pages out of kit/ into kitpage/',
  'kit/KitHandles.tsx -> workshop/paths/TravelPaths.module.css': 'move /kit showcase pages out of kit/ into kitpage/',
  'kit/KitPage.tsx -> app/Screens.tsx': 'move /kit showcase pages out of kit/ into kitpage/',
  'kit/KitPage.tsx -> phone/TabBar.tsx': 'move /kit showcase pages out of kit/ into kitpage/',
  'kit/KitPage.tsx -> workshop/calibrate/KitCalibrate.tsx': 'move /kit showcase pages out of kit/ into kitpage/',
  'kit/KitSubjects.tsx -> app/Shape.tsx': 'move /kit showcase pages out of kit/ into kitpage/',
  'phone/PhoneShell.tsx -> workshop/ToolsOff.tsx': 'move ToolsOff.tsx to app/ to remove static phone -> workshop import',
  'show/ShowEditor.tsx -> studio/LooksPanel.tsx': 'decouple ShowEditor from studio/',
  'show/ShowEditor.tsx -> studio/StepLine.tsx': 'decouple ShowEditor from studio/',
  'show/ShowEditor.tsx -> studio/editorSlot.ts': 'decouple ShowEditor from studio/',
  'show/Timeline.tsx -> studio/LooksPanel.tsx': 'extract LOOK_DRAG constant out of studio/LooksPanel.tsx',
  'show/send.ts -> studio/tryEdit.ts': 'move tryEdit.ts to app/',
  'show/useShowKeys.ts -> studio/keys.ts': 'move desktop keyboard helpers to app/',
  'show/useShowKeys.ts -> studio/useKeys.ts': 'move desktop keyboard helpers to app/',
  'studio/DesktopShell.tsx -> show/route.ts': 'move show/route.ts to app/',
  'studio/PanelTravel.tsx -> phone/adjust.ts': 'move TRAVEL_ICON to kit/travels.ts',
  'studio/Studio.tsx -> show/route.ts': 'move show/route.ts to app/',
  'studio/deskTiles.ts -> phone/adjust.ts': 'move TRAVEL_ICON to kit/travels.ts',
  'words.ts -> app/routes.ts': 'remove upward Shell type import from words.ts',
  'workshop/DeskSchedule.tsx -> phone/Tonight.tsx': 'consolidate useNow in app/useNow.ts',
  'workshop/calibrate/useCalKeys.ts -> studio/keys.ts': 'move desktop keyboard helpers to app/',
  'workshop/calibrate/useCalKeys.ts -> studio/useKeys.ts': 'move desktop keyboard helpers to app/',
  'workshop/paths/TravelPaths.tsx -> studio/Handles.tsx': 'share Handles via kit/ or app/',
  'workshop/paths/TravelPaths.tsx -> studio/handles.ts': 'share handles via kit/ or app/',
  'workshop/paths/usePathSender.ts -> studio/tryEdit.ts': 'move tryEdit.ts to app/',
  'workshop/views/useViewKeys.ts -> studio/keys.ts': 'move desktop keyboard helpers to app/',
  'workshop/views/useViewKeys.ts -> studio/useKeys.ts': 'move desktop keyboard helpers to app/',
  'workshop/views/useViewKeys.ts -> studio/walk.ts': 'move walk.ts to app/',
};

function stripSrc(file: string): string {
  return file.startsWith('src/') ? file.slice(4) : file;
}

function layerOf(rel: string): Layer | null {
  if (!rel.includes('/')) return rel === 'main.tsx' ? 'main' : 'root';
  const top = rel.split('/')[0] as Layer;
  return top in ALLOWED_LAYERS ? top : null;
}

function resolveImport(fromRel: string, spec: string, known: ReadonlySet<string>): string | null {
  if (!spec.startsWith('.')) return null;
  const parts = fromRel.split('/').slice(0, -1);
  for (const seg of spec.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.' && seg !== '') parts.push(seg);
  }
  const base = parts.join('/');
  if (known.has(base)) return base;
  for (const ext of ['.ts', '.tsx', '.css']) {
    if (known.has(base + ext)) return base + ext;
  }
  return base;
}

/** specifiersFromTree returns every relative module specifier imported by t (static, re-export, or dynamic import()). */
function specifiersFromTree(t: Tree): string[] {
  const K = SyntaxKind;
  const out: string[] = [];
  for (const st of list(t.sf, 'statements')) {
    if (st.kind === K.ImportDeclaration || st.kind === K.ExportDeclaration) {
      const mod = field(st, 'moduleSpecifier');
      const s = mod ? str(mod) : null;
      if (s && s.startsWith('.')) out.push(s);
    }
  }
  for (const n of t.all) {
    if (n.kind === K.CallExpression && unwrap(field(n, 'expression'))?.kind === K.ImportKeyword) {
      const arg = list(n, 'arguments')[0];
      const s = arg ? str(arg) : null;
      if (s && s.startsWith('.')) out.push(s);
    }
  }
  return out;
}

function specifiersFromCss(text: string): string[] {
  const blanked = text.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const out: string[] = [];
  for (const m of blanked.matchAll(/@import\s*(?:url\(\s*)?['"]?([^'")\s;]+)/g)) {
    if (m[1]?.startsWith('.')) out.push(m[1]);
  }
  return out;
}

/** findCycles returns all strongly connected components representing circular imports (size > 1 or self-loop). */
export function findCycles(graph: ReadonlyMap<string, readonly string[]>): string[][] {
  let idx = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];

  const visit = (v: string) => {
    index.set(v, idx);
    low.set(v, idx);
    idx++;
    stack.push(v);
    onStack.add(v);
    for (const w of graph.get(v) ?? []) {
      if (!graph.has(w)) continue;
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v)!, index.get(w)!));
      }
    }
    if (low.get(v) === index.get(v)) {
      const comp: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length > 1 || (graph.get(v) ?? []).includes(v)) {
        cycles.push(comp.sort());
      }
    }
  };

  for (const v of [...graph.keys()].sort()) {
    if (!index.has(v)) visit(v);
  }
  return cycles;
}

export interface ArchRuleOptions {
  shellMounts?: Record<string, string>;
  debtEdges?: Record<string, string>;
}

/**
 * archProblems checks zero file-level circular dependencies and layer DAG
 * boundaries across all non-test files in ui/src/.
 */
export function archProblems(
  trees: ReadonlyMap<string, Tree>,
  cssTexts: ReadonlyMap<string, string> = new Map(),
  opts: ArchRuleOptions = {},
): string[] {
  const shellMounts = opts.shellMounts ?? SHELL_MOUNTS;
  const debtEdges = opts.debtEdges ?? DEBT_EDGES;

  const known = new Set<string>();
  for (const f of trees.keys()) {
    if (f.startsWith('src/') && !/\.test\.tsx?$/.test(f)) known.add(stripSrc(f));
  }
  for (const f of cssTexts.keys()) {
    if (f.startsWith('src/')) known.add(stripSrc(f));
  }

  const graph = new Map<string, string[]>();
  for (const [f, t] of trees) {
    if (!f.startsWith('src/') || /\.test\.tsx?$/.test(f)) continue;
    const rel = stripSrc(f);
    const targets = new Set<string>();
    for (const s of specifiersFromTree(t)) {
      const target = resolveImport(rel, s, known);
      if (target) targets.add(target);
    }
    graph.set(rel, [...targets].sort());
  }
  for (const [f, text] of cssTexts) {
    if (!f.startsWith('src/')) continue;
    const rel = stripSrc(f);
    const targets = new Set<string>();
    for (const s of specifiersFromCss(text)) {
      const target = resolveImport(rel, s, known);
      if (target) targets.add(target);
    }
    graph.set(rel, [...targets].sort());
  }

  const problems: string[] = [];

  for (const cycle of findCycles(graph)) {
    problems.push(`arch: circular dependency: ${cycle.join(' <-> ')}`);
  }

  const seenEdges = new Set<string>();
  for (const [from, targets] of [...graph.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const fromLayer = layerOf(from);
    if (!fromLayer) continue;
    const allowed = ALLOWED_LAYERS[fromLayer];
    for (const to of targets) {
      const toLayer = layerOf(to);
      if (!toLayer || allowed.has(toLayer)) continue;
      const edge = `${from} -> ${to}`;
      seenEdges.add(edge);
      if (shellMounts[edge] !== undefined || debtEdges[edge] !== undefined) continue;
      problems.push(`arch: forbidden cross-layer import ${edge} (${fromLayer} may not import ${toLayer})`);
    }
  }

  for (const edge of Object.keys(shellMounts).sort()) {
    if (!seenEdges.has(edge)) {
      problems.push(`tools/arch.ts: SHELL_MOUNTS lists '${edge}', which no longer exists in src/: take it out`);
    }
  }
  for (const edge of Object.keys(debtEdges).sort()) {
    if (!seenEdges.has(edge)) {
      problems.push(`tools/arch.ts: DEBT_EDGES lists '${edge}', which is now gone from src/: take it out`);
    }
  }

  return problems;
}

function main(ui: string): number {
  const files = readdirSync(join(ui, 'src'), { recursive: true })
    .map((f) => 'src/' + String(f).replaceAll('\\', '/'))
    .filter((f) => /\.(css|ts|tsx|js|jsx|mjs)$/.test(f) && !/\.test\.tsx?$/.test(f))
    .sort();
  const scripts: [string, string][] = [];
  const cssTexts = new Map<string, string>();
  for (const f of files) {
    const text = readFileSync(join(ui, f), 'utf8');
    if (f.endsWith('.css')) cssTexts.set(f, text);
    else scripts.push([f, text]);
  }
  const trees = new Map(parseTrees(scripts).map((t) => [t.file, t]));
  const problems = archProblems(trees, cssTexts);
  if (problems.length) {
    console.error('arch:\n  ' + problems.join('\n  '));
    return 1;
  }
  console.log(`arch: ${files.length} files, 0 circular dependencies, layer boundaries clean (${Object.keys(DEBT_EDGES).length} tracked debt edges)`);
  return 0;
}

if (import.meta.main) {
  process.exitCode = main(process.argv[2] ?? join(import.meta.dirname, '..'));
}
