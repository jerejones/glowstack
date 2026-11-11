// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The binary frame message: the live map's, unchanged (internal/frames).
// Little-endian: u8 version (1), u8 flags (bit 0 this screen only, bit 1
// its clock is paused), u16 reserved, u32 frame number, f64 frame time in
// Unix seconds, then 3 bytes of display RGB per light of the subscribed
// ranges, in order.

export const HEADER_SIZE = 16;
export const FRAME_VERSION = 1;

export interface Frame {
  seq: number;
  /** Rendered for this screen only (a try-on), not the house. */
  own: boolean;
  /** Its clock is paused. */
  paused: boolean;
  /** Frame time, Unix seconds. */
  time: number;
  /** RGB per light of the subscribed ranges. */
  rgb: Uint8Array;
}

/** parseFrame reads a frame message, or returns null for one it does not know. */
export function parseFrame(data: ArrayBuffer): Frame | null {
  if (data.byteLength < HEADER_SIZE) return null;
  const view = new DataView(data);
  if (view.getUint8(0) !== FRAME_VERSION) return null;
  const flags = view.getUint8(1);
  return {
    seq: view.getUint32(4, true),
    own: (flags & 1) !== 0,
    paused: (flags & 2) !== 0,
    time: view.getFloat64(8, true),
    rgb: new Uint8Array(data, HEADER_SIZE),
  };
}

/** frameSeq reads only a frame's number, to acknowledge it at once. */
export function frameSeq(data: ArrayBuffer): number {
  return data.byteLength >= 8 ? new DataView(data).getUint32(4, true) : 0;
}
