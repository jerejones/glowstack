// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The rest of the icon family (kit/Icon.tsx says what an icon is): every
// shape Tonight's first paint does not draw, loaded after it (loadIcons).
// Each is its SVG markup, a constant of this file and never data from
// outside, so this module imports nothing and adds no shared code to the
// first load.

export const MORE_SHAPES = {
  'strip': `<path d="M3 12h18" /> <circle cx="6" cy="12" r="1.6" /> <circle cx="12" cy="12" r="1.6" /> <circle cx="18" cy="12" r="1.6" />`,
  'dimmer': `<path d="M4 18.5h16 M4 18.5L20 6v12.5" />`,
  'wrench': `<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />`,
  'undo': `<path d="M8.5 14L4 9.5 8.5 5 M4 9.5h10.5a5.5 5.5 0 0 1 0 11H11" />`,
  'check': `<path d="M20 6.5L9.5 17 4 11.5" />`,
  'left': `<path d="M15 18l-6-6 6-6" />`,
  'up': `<path d="M6 15l6-6 6 6" />`,
  'search': `<circle cx="11" cy="11" r="7" /> <path d="M20.5 20.5L16 16" />`,
  'moon': `<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />`,
  'clock': `<circle cx="12" cy="12" r="9" /> <path d="M12 7v5l3 2" />`,
  'star': `<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z" />`,
  'minus': `<path d="M5 12h14" />`,
  'play': `<path d="M7 4.5l12 7.5-12 7.5z" />`,
  'pause': `<path d="M8 5v14M16 5v14" />`,
  'prev': `<path d="M18 5.5L8 12l10 6.5zM6 5v14" />`,
  'next': `<path d="M6 5.5L16 12 6 18.5zM18 5v14" />`,
  'loop': `<path d="M17 2.5l3.5 3.5L17 9.5 M3.5 11V9a3 3 0 0 1 3-3h14M7 21.5L3.5 18 7 14.5 M20.5 13v2a3 3 0 0 1-3 3h-14" />`,
  'layers': `<path d="M12 3l9 4.5-9 4.5-9-4.5z M3 12l9 4.5 9-4.5M3 16.5L12 21l9-4.5" />`,
  'sliders': `<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" /> <circle cx="15" cy="6" r="2" /> <circle cx="9" cy="12" r="2" /> <circle cx="17" cy="18" r="2" />`,
  'pin': `<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" /> <circle cx="12" cy="10" r="2.5" />`,
  'bolt': `<path d="M13 2.5L4.5 14H11l-1 7.5L18.5 10H12z" />`,
  'chip': `<rect x="6" y="6" width="12" height="12" rx="2" /> <path d="M9.5 2.5V6M14.5 2.5V6M9.5 18v3.5M14.5 18v3.5M2.5 9.5H6M2.5 14.5H6M18 9.5h3.5M18 14.5h3.5" />`,
  'pulse': `<path d="M2.5 12h4l3-7.5 5 15 3-7.5h4" />`,
  'ruler': `<path d="M3 16.5L16.5 3l4.5 4.5L7.5 21z M7.5 12l2 2M10.5 9l2 2M13.5 6l2 2" />`,
  'arrowup': `<path d="M12 19.5V5M5.5 11.5L12 5l6.5 6.5" />`,
  'stripgap': `<path d="M3 12h5M16 12h5" /> <circle cx="5.5" cy="12" r="1.6" /> <circle cx="18.5" cy="12" r="1.6" /> <path d="M10 9l4 6M14 9l-4 6" />`,
  'view': `<circle cx="12" cy="12" r="8.5" /> <path d="M12 3.5v17M3.5 12h17" />`,
  'cal': `<rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /> <path d="M3.5 10h17M8 3v4M16 3v4" />`,
  'hand': `<path d="M8 11V5.5a1.5 1.5 0 0 1 3 0V10M11 10V4.5a1.5 1.5 0 0 1 3 0V10M14 10V6a1.5 1.5 0 0 1 3 0v8a6.5 6.5 0 0 1-6.5 6.5c-2.5 0-4-1-5.5-3.5l-2-3.5a1.4 1.4 0 0 1 2.4-1.4L8 14" />`,
  'save': `<path d="M6 3.5h12a1 1 0 0 1 1 1V21l-7-4-7 4V4.5a1 1 0 0 1 1-1z" />`,
  'wifi': `<path d="M2.5 9a14 14 0 0 1 19 0M6 12.5a9 9 0 0 1 12 0M9.5 16a4 4 0 0 1 5 0" /> <circle cx="12" cy="19.5" r=".6" />`,
  'screens': `<rect x="3" y="4.5" width="13" height="9.5" rx="1.5" /> <rect x="15" y="9" width="6" height="11" rx="1.5" /> <path d="M7 18.5h5" />`,
  'history': `<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5 M3.5 4v4.5H8M12 7.5V12l3 2" />`,
  'shuffle': `<path d="M3 7h3.2a4 4 0 0 1 3.4 1.9l4.8 6.2A4 4 0 0 0 17.8 17H21 M3 17h3.2a4 4 0 0 0 3.4-1.9M14.4 8.9A4 4 0 0 1 17.8 7H21 M18.5 4.5L21 7l-2.5 2.5M18.5 14.5L21 17l-2.5 2.5" />`,
  'ext': `<path d="M9 7h8v8M17 7L7 17" />, // an open ring: trying again (the reconnecting line`,
  'travel-roofline': `<path d="M2.5 15l6-7 4.5 5 4-4.5 4.5 5 M18.5 13.5h3v-3" />`,
  'travel-sweep': `<path d="M5 5v14M10 5v14M15 5v14 M17 12h5M19.5 9.5L22 12l-2.5 2.5" />`,
  'travel-ripple': `<circle cx="12" cy="12" r="1.5" /> <circle cx="12" cy="12" r="5" /> <circle cx="12" cy="12" r="9" />`,
  'travel-around': `<path d="M20.5 12a8.5 8.5 0 1 1-3-6.5 M18 2v4h-4" /> <circle cx="12" cy="12" r="1.2" />`,
  'travel-route': `<circle cx="5" cy="18" r="2" /> <circle cx="19" cy="6" r="2" /> <path d="M7 18h4a3 3 0 0 0 3-3V9a3 3 0 0 1 3-3" />`,
  'travel-each': `<path d="M4 7h13M4 12h13M4 17h13 M15 5l2 2-2 2M15 10l2 2-2 2M15 15l2 2-2 2" />`,
} as const satisfies Record<string, string>;

/** ICON_NAMES lists the family, in the order ui.js gives it, for /kit. */
export const ICON_NAMES = ["home", "looks", "wrench", "search", "undo", "x", "check", "right", "left", "down", "up", "sun", "moon", "clock", "star", "plus", "minus", "alert", "play", "pause", "prev", "next", "loop", "layers", "eye", "sliders", "pin", "bolt", "chip", "pulse", "ruler", "more", "arrowup", "strip", "stripgap", "dimmer", "view", "places", "cal", "hand", "save", "wifi", "screens", "history", "shuffle", "ext", "retry", "travel-roofline", "travel-sweep", "travel-ripple", "travel-around", "travel-route", "travel-each"] as const;
