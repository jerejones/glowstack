// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A link inside the app: React Aria's Link, so a press, a hover and a
// keyboard focus behave the same as on every other control, routed
// through the app's router (App.tsx gives React Aria its RouterProvider).
// `to` is a path relative to the mount ("looks", "" for Tonight); a
// modified click (a new tab, a new window) is left to the browser.

import { Link as AriaLink, type LinkProps } from 'react-aria-components';

/** `current` marks the link to where you are (aria-current="page"). */
export function Link({ to, current, ...props }: Omit<LinkProps, 'href' | 'aria-current'> & { to: string; current?: boolean }) {
  // React Aria draws a link with an empty href as a span; "./" is the mount itself.
  return <AriaLink href={to === '' ? './' : to} {...props} {...(current ? { 'aria-current': 'page' as const } : {})} />;
}
