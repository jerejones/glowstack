// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Leases on blocks of loopback ports, shared by every test process on the
// machine (harness.mjs's fakes), so two never take the same block.
//
// A lease is a file named BLOCK.PID in one folder, written by its owner
// alone. To claim a block a process writes its own name, then lists the
// folder: if another live process has a name for the block, it takes its
// own away and the block is not its; else the block is. Of two processes
// claiming at once, the one that lists second sees the other's name, so
// at most one keeps the block. Nothing is read after a failed create, so
// a lease that vanishes meanwhile is just gone; a release removes only the
// caller's own name, so it cannot take a lease another process now holds,
// and doing it twice is harmless; a name whose process is gone is no
// one's, and anyone may remove it. A claim whose own name is not in its
// listing (the folder removed meanwhile) is not a claim.
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** The folder the leases are in. (The old protocol's folder, glowstack-e2e-ports, held one file per block.) */
export const LEASES = join(tmpdir(), 'glowstack-e2e-leases');

/** alive says whether a process is there: one this user may not signal is there too. */
export function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

/**
 * leases returns { claim(block), release(block) } for one process: its pid,
 * the folder, how it tells a process is alive, and the file system's
 * steps (tests put steps of their own between them).
 */
export function leases({ dir = LEASES, pid = process.pid, isAlive = alive, io = fs } = {}) {
  const held = new Set();
  const nameOf = (b) => join(dir, `${b}.${pid}`);
  /** listed is the folder's other names for block b, and whether this process's own name is there. */
  const listed = (b) => {
    let names;
    try {
      names = io.readdirSync(dir);
    } catch (e) {
      if (e.code === 'ENOENT') return { others: [], mine: false };
      throw e;
    }
    const others = [];
    let mine = false;
    for (const n of names) {
      const m = /^(\d+)\.(\d+)$/.exec(n);
      if (!m || Number(m[1]) !== b) continue;
      if (Number(m[2]) === pid) mine = true;
      else others.push({ name: join(dir, n), pid: Number(m[2]) });
    }
    return { others, mine };
  };
  return {
    /** claim takes block b for this process, or says another live process holds it (or this one already does). */
    claim(b) {
      if (held.has(b)) return false;
      io.mkdirSync(dir, { recursive: true });
      const mine = nameOf(b);
      io.writeFileSync(mine, String(pid));
      const l = listed(b);
      // Its own name gone by the listing (the folder removed): another claim would not see it.
      if (!l.mine) return false;
      for (const o of l.others) {
        if (isAlive(o.pid)) {
          io.rmSync(mine, { force: true });
          return false;
        }
        io.rmSync(o.name, { force: true }); // its process is gone
      }
      held.add(b);
      return true;
    },
    /** release gives block b back: only this process's own lease, and only once. */
    release(b) {
      held.delete(b);
      io.rmSync(nameOf(b), { force: true });
    },
  };
}
