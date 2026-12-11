// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Reading a travel's definition (a mappings.yaml entry's fields): its
// kind, lengths, angles, points and direction, and its two directions'
// words. The site reads them for each travel's handle (site.ts handleOf);
// the handles on the house (app/handles.ts) draw with them.

export type Vec = readonly [number, number, number];

export interface NodeAt {
  id: string;
  at: { x: number; y: number; z: number } | null;
}

/** A travel's definition: a mappings.yaml entry's fields (Travel.def), without its id; the ones a handle reads by name. */
export interface Def {
  readonly kind?: unknown;
  readonly origin?: unknown;
  readonly angle?: unknown;
  readonly direction?: unknown;
  readonly from?: unknown;
  readonly to?: unknown;
  readonly center?: unknown;
  readonly horizontal?: unknown;
  readonly lap?: unknown;
  readonly points?: unknown;
  readonly closed?: unknown;
  readonly [field: string]: unknown;
}

/** A point a handle draws: a node of the layout (its id), or a point given in meters (node ""); at is null when not known. */
export interface Point {
  node: string;
  at: Vec | null;
}

/** kindOf is a definition's kind, as the loader reads it: its kind, else a flow when it has an origin. */
export function kindOf(def: Def): string {
  const k = def.kind;
  if (typeof k === 'string' && k !== '') return k;
  return def.origin !== undefined ? 'flow' : '';
}

/** A length as a definition writes it ("3 m", "30 cm", 3), in meters; null for anything else. */
export function meters(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v !== 'string') return null;
  const m = /^\s*(-?[\d.]+)\s*(m|cm|mm|ft|in)?\s*$/.exec(v);
  if (!m) return null;
  const n = Number(m[1]);
  const scale = { m: 1, cm: 0.01, mm: 0.001, ft: 0.3048, in: 0.0254 }[(m[2] ?? 'm') as 'm'];
  return Number.isFinite(n) ? n * scale : null;
}

/** An angle as a definition writes it ("90 deg", "1.5 rad", "0.25 turn", 0), in degrees; null for anything else. */
export function degrees(v: unknown): number | null {
  if (v === 0) return 0;
  if (typeof v !== 'string') return null;
  const m = /^\s*(-?[\d.]+)\s*(deg|°|rad|turn)\s*$/.exec(v);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  return m[2] === 'rad' ? (n * 180) / Math.PI : m[2] === 'turn' ? n * 360 : n;
}

/** pointOf reads a point a definition names: a node's id, or [x, y] or [x, y, z] in meters (a point without z is at the ground, z 0). */
export function pointOf(v: unknown, nodes: readonly NodeAt[]): Point | null {
  if (typeof v === 'string') {
    const n = nodes.find((x) => x.id === v);
    return { node: v, at: n?.at ? [n.at.x, n.at.y, n.at.z] : null };
  }
  if (Array.isArray(v) && (v.length === 2 || v.length === 3)) {
    const xs = v.map(meters);
    if (xs.some((x) => x === null)) return null;
    return { node: '', at: [xs[0] as number, xs[1] as number, (xs[2] ?? 0) as number] };
  }
  return null;
}

export const unit = (v: Vec): Vec | null => {
  const n = Math.hypot(v[0], v[1], v[2]);
  return n > 1e-9 ? [v[0] / n, v[1] / n, v[2] / n] : null;
};

/** axisDirection is an axis travel's direction as the solver takes it (its direction, its angle, or from one point to another), a unit vector. */
export function axisDirection(def: Def, nodes: readonly NodeAt[]): Vec {
  const d = def.direction;
  if (Array.isArray(d) && d.length === 3 && d.every((x) => typeof x === 'number')) return unit(d as unknown as Vec) ?? [1, 0, 0];
  const a = degrees(def.angle);
  if (a !== null) return [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180), 0];
  const from = pointOf(def.from, nodes);
  const to = pointOf(def.to, nodes);
  if (from?.at && to?.at) return unit([to.at[0] - from.at[0], to.at[1] - from.at[1], to.at[2] - from.at[2]]) ?? [1, 0, 0];
  return [1, 0, 0];
}

/** wrap is an angle in degrees in [0, 360). */
export const wrap = (d: number): number => ((d % 360) + 360) % 360;

/** The words for a handle's two directions, by kind (as the engine's TravelHandle has them, for a definition not saved). */
export function directionWords(m: { kind: string; upright?: boolean; dir?: Vec }): { forward: string; backward: string } {
  switch (m.kind) {
    case 'path':
      return { forward: 'Away from the start', backward: 'Toward the start' };
    case 'arrow':
      if (m.upright && m.dir) return m.dir[2] < 0 ? { forward: 'Down', backward: 'Up' } : { forward: 'Up', backward: 'Down' };
      return { forward: 'The way the arrow points', backward: 'Against the arrow' };
    case 'pin':
      return { forward: 'Out from the pin', backward: 'In toward the pin' };
    case 'around':
      return { forward: 'Counter-clockwise, seen from above', backward: 'Clockwise, seen from above' };
    case 'route':
      return { forward: 'In the order drawn', backward: 'Against the order drawn' };
  }
  return { forward: 'Along each strip', backward: 'Back along each strip' };
}
