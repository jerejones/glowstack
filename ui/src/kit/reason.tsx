// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Why a control is disabled, and the line under it that says so.
//
// A control takes Gated beside its own props: its own reason (`disabled`),
// or, for one that changes the lights, the lights gate's reason while the
// connection is not live (app/LightsGate.tsx). Disabled controls are
// React Aria's isDisabled, so a press on one does nothing; nothing here
// watches pointers or keys.

import { createContext, useContext, useId, type ReactNode } from 'react';
import { useLights } from '../app/LightsGate.tsx';
import styles from './reason.module.css';
import { cx } from '../styles/cx.ts';

/** What a control takes beside its own props. */
export interface Gated {
  /** Disabled, and why: the line drawn under the control. */
  disabled?: string | null | undefined;
  /** It changes the lights: disabled with the gate's reason while the connection is not live. */
  changesLights?: boolean | undefined;
  /** Part of a group whose one line says why (a field and its button): disabled, with no line of its own. */
  reasonElsewhere?: boolean | undefined;
  /** Waiting for what it asked (a button's `busy`): inert, with no reason line (the button shows it). */
  busy?: boolean | undefined;
  /** Shown but not changeable: inert. */
  readOnly?: boolean | undefined;
}

/** reasonOff is why a control is disabled now, or null. */
export function reasonOff(disabled: string | null | undefined, changesLights: boolean | undefined, lights: { live: boolean; reason: string | null }): string | null {
  return disabled || (changesLights && !lights.live ? lights.reason : null) || null;
}

/**
 * useGate: `why` is the reason the control is disabled (or null), `reason`
 * the line it draws itself (none when reasonElsewhere), `inert` whether it
 * may act now (disabled, busy or read-only).
 */
export function useGate({ disabled, changesLights, reasonElsewhere, busy, readOnly }: Gated): { isDisabled: boolean; inert: boolean; reason: string | null; why: string | null } {
  const why = reasonOff(disabled, changesLights, useLights());
  return { isDisabled: why !== null, inert: why !== null || !!busy || !!readOnly, reason: reasonElsewhere ? null : why, why };
}

/**
 * The id of a reason line drawn for a whole group (a chip row, a seed's
 * field and its button). A control inside the group that is disabled with
 * no line of its own is described by it.
 */
const SharedReason = createContext<string | undefined>(undefined);

/** ShareReason gives the controls inside it a reason line drawn elsewhere (Reasoned's lineId). */
export function ShareReason({ id, children }: { id: string | undefined; children: ReactNode }) {
  return <SharedReason.Provider value={id}>{children}</SharedReason.Provider>;
}

/** useSharedReason is the id of the reason line drawn for the group around a control, if any. */
export function useSharedReason(): string | undefined {
  return useContext(SharedReason);
}

/**
 * Reasoned draws a control with the line under it: the reason it is
 * disabled, or an error that says what to do (in the red line's color).
 * Without either it draws the control alone, in a wrapper that takes no
 * room of its own (display: contents), so a control keeps its place and
 * its focus when a reason comes and goes.
 */
export function Reasoned({
  reason,
  error,
  block,
  disabled,
  className,
  lineId,
  children,
}: {
  reason: string | null;
  error?: string | null | undefined;
  /** The control fills its line (a full-width button, a slider). */
  block?: boolean | undefined;
  /** The control is disabled: with no line of its own, it is described by its group's (useSharedReason). */
  disabled?: boolean | undefined;
  className?: string | undefined;
  /** The id its line is drawn with, when controls elsewhere share it (ShareReason). */
  lineId?: string | undefined;
  children: (describedBy: string | undefined) => ReactNode;
}) {
  const own = useId();
  const id = lineId ?? own;
  const shared = useSharedReason();
  const line = error || reason;
  return (
    <span className={cx(styles.reasoned, line && styles.withLine, block && styles.block, className)}>
      <SharedReason.Provider value={line ? id : shared}>{children(line ? id : disabled ? shared : undefined)}</SharedReason.Provider>
      {line && (
        <span id={id} className={cx(styles.line, error && styles.error)} role={error ? 'alert' : undefined}>
          {line}
        </span>
      )}
    </span>
  );
}

/** defined drops the props whose value is undefined, for components typed with exact optional props. */
export function defined<T extends Record<string, unknown>>(props: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(props)) if (v !== undefined) out[k] = v;
  return out as { [K in keyof T]?: Exclude<T[K], undefined> };
}
