// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the Wiring view writes over the house (W2a): each controller's badge
// where it is in the house (when its place is recorded), and, for the
// chosen controller, a dotted line from it to where each of its strips'
// data comes in, with a ring there. Placed by the renderer's projection on
// every camera move; it takes no pointer, so a tap reaches the house.

import type { ScreenPoint } from '../../house/house.ts';
import type { Vec } from '../../house/camera.ts';
import type { Site } from '../../api/types.gen.ts';
import { Badge } from './Badge.tsx';
import { apart, dataIn, type WireController } from './wiring.ts';

/** A badge's room on screen, a few pixels more than it draws, so no two touch. */
const ROOM = 30;
import styles from './Views.module.css';
import { vars } from '../../styles/vars.ts';

export function WiringOverlay({ site, controllers, chosen, project, position }: {
  site: Site;
  controllers: readonly WireController[];
  chosen: string | null;
  project: (points: readonly Vec[]) => ScreenPoint[];
  position: ((pixel: number) => Vec | null) | null;
}) {
  const placed = controllers.filter((c) => c.at);
  const seen = project(placed.map((c) => c.at!));
  const spots = apart(seen, ROOM);
  const at = seen.map((p, i) => ({ ...p, ...spots[i]! }));
  const pick = placed.find((c) => c.id === chosen);
  const ins = pick && position ? pick.strips.map((k) => site.strips?.[k]).filter((s) => s !== undefined).map((s) => position(dataIn(s))) : [];
  const inAt = project(ins.filter((p): p is Vec => p !== null));
  const from = pick ? at[placed.indexOf(pick)] : undefined;
  return (
    <>
      {from?.visible && (
        <svg className={styles.lines} data-color={pick!.color} aria-hidden="true" focusable="false">
          {inAt.map((p, i) => (
            <g key={i}>
              <line x1={from.x} y1={from.y} x2={p.x} y2={p.y} />
              <circle cx={p.x} cy={p.y} r={4} />
            </g>
          ))}
        </svg>
      )}
      {placed.map((c, i) => {
        const p = at[i]!;
        if (!p.visible) return null;
        return (
          <span key={c.id} className={styles.onHouse} data-chosen={c.id === chosen || undefined} data-controller-at={c.id} style={vars({ '--x': `${p.x}px`, '--y': `${p.y}px` })}>
            <Badge number={c.number} color={c.color} state={c.state} />
          </span>
        );
      })}
    </>
  );
}
