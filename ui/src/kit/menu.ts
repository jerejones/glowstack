// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A menu's actions as the menu draws them (Overlays.tsx, Menu): which are
// disabled, and the line under each, so node --test holds them
// (menu.test.ts).

/** One action of a menu. */
export interface MenuAction {
  id: string;
  label: string;
  says?: string | undefined;
  /** Why it cannot be done now; the action is then left out of the arrows' path. */
  disabled?: string | undefined;
}

/**
 * menuOf gives React Aria's menu its disabled keys (an action that cannot
 * be done now is left out of the arrows' path), and each action the line
 * under its name: why it cannot be done, or else what it says, or none.
 */
export function menuOf<A extends MenuAction>(actions: readonly A[]): { menu: { disabledKeys: string[] }; items: { action: A; line: string | null }[] } {
  return {
    menu: { disabledKeys: actions.filter((a) => a.disabled).map((a) => a.id) },
    items: actions.map((action) => ({ action, line: action.disabled ?? action.says ?? null })),
  };
}
