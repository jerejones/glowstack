// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Port leases (leases.mjs) under the interleavings two test processes can
// take: each step of one claim put between the steps of another, and real
// processes alive and gone. No browser, no server. Review 1, finding 8.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { leases } from '../leases.mjs';

const folder = () => mkdtempSync(join(tmpdir(), 'leases-test-'));
/** steps is the file system with a hook run before each step it names. */
const steps = (hooks) => new Proxy(fs, { get: (t, k) => (hooks[k] ? (...a) => { hooks[k](...a); return t[k](...a); } : t[k]) });

test('of two claims at once, at most one keeps the block, however their steps interleave', () => {
  const living = new Set([1001, 1002]);
  const isAlive = (p) => living.has(p);
  // B's whole claim between A's write and A's listing
  for (const at of ['writeFileSync', 'readdirSync']) {
    const dir = folder();
    try {
      const b = leases({ dir, pid: 1002, isAlive });
      let bGot = null;
      const a = leases({ dir, pid: 1001, isAlive, io: steps({ [at]: () => { if (bGot === null) bGot = b.claim(5); } }) });
      const aGot = a.claim(5);
      assert.equal(Number(aGot) + Number(bGot), 1, `B inside A's ${at}: a ${aGot}, b ${bGot}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  // both have written before either lists: neither keeps it, and each takes its own name away
  const dir = folder();
  try {
    const b = leases({ dir, pid: 1002, isAlive });
    const a = leases({ dir, pid: 1001, isAlive, io: steps({ readdirSync: () => fs.writeFileSync(join(dir, '5.1002'), '1002') }) });
    const aGot = a.claim(5);
    const bGot = b.claim(5); // B lists now: A's name is gone
    assert.ok(!(aGot && bGot), `a ${aGot}, b ${bGot}`);
    assert.deepEqual(readdirSync(dir).sort(), bGot ? ['5.1002'] : [], 'no name left behind by the one that backed off');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a release takes only the caller's own lease, and twice is harmless", () => {
  const dir = folder();
  try {
    const isAlive = () => true;
    const a = leases({ dir, pid: 1001, isAlive });
    const b = leases({ dir, pid: 1002, isAlive });
    assert.ok(a.claim(3));
    a.release(3); // stop
    assert.ok(b.claim(3), 'the block is free for another process');
    a.release(3); // A's exit callback, late: B's lease must stand
    assert.ok(existsSync(join(dir, '3.1002')));
    assert.equal(leases({ dir, pid: 1003, isAlive }).claim(3), false, 'still B\'s');
    assert.equal(b.claim(3), false, 'one process does not take its own block twice');
    b.release(3);
    b.release(3);
    assert.deepEqual(readdirSync(dir), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a lease whose process is gone is no one\'s; one that vanishes mid-claim is just gone', () => {
  const dir = folder();
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(join(dir, '9.4242'), '4242'); // a process gone
    const living = new Set([1001, 1002]);
    const isAlive = (p) => living.has(p);
    // two reclaim the dead lease at once: B's whole claim inside A's removal of it
    const b = leases({ dir, pid: 1002, isAlive });
    let bGot = null;
    const a = leases({ dir, pid: 1001, isAlive, io: steps({ rmSync: (f) => { if (f.endsWith('9.4242') && bGot === null) bGot = b.claim(9); } }) });
    const aGot = a.claim(9);
    assert.equal(Number(aGot) + Number(bGot), 1, `a ${aGot}, b ${bGot}`);
    // another's lease removed between the listing and the look at its process
    const c = leases({ dir, pid: 1003, isAlive: (p) => p === 1003, io: steps({ readdirSync: () => fs.rmSync(join(dir, aGot ? '9.1001' : '9.1002'), { force: true }) }) });
    assert.equal(c.claim(9), true, 'a lease gone is no one\'s');
    // the folder itself removed between two steps
    const d = leases({ dir: join(dir, 'gone'), pid: 1004, io: steps({ readdirSync: (p) => fs.rmSync(p, { recursive: true, force: true }) }) });
    assert.equal(d.claim(1), false, 'its own name went with the folder: not a claim it can keep');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** holder starts a process that claims block b in dir and holds it until killed; resolves when it holds it. */
function holder(dir, b) {
  const code = `import { leases } from ${JSON.stringify(new URL('../leases.mjs', import.meta.url).href)};
    const l = leases({ dir: ${JSON.stringify(dir)} });
    process.stdout.write(l.claim(${b}) ? 'held\\n' : 'refused\\n');
    setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((ok, fail) => {
    child.stdout.once('data', (d) => ok({ child, said: String(d).trim() }));
    child.once('exit', (c) => fail(new Error('holder exited ' + c)));
  });
}

test('a live process keeps its block from another; once it dies without letting go, the block is free', async () => {
  const dir = folder();
  let child = null;
  try {
    const h = await holder(dir, 4);
    child = h.child;
    assert.equal(h.said, 'held');
    const me = leases({ dir });
    assert.equal(me.claim(4), false, 'held by a live process');
    assert.deepEqual(readdirSync(dir), [`4.${child.pid}`], 'and nothing of mine left behind');
    const gone = new Promise((ok) => child.once('exit', ok));
    child.kill('SIGKILL'); // dies without its exit handler
    await gone;
    assert.equal(me.claim(4), true, 'its lease is no one\'s now');
    assert.deepEqual(readdirSync(dir), [`4.${process.pid}`]);
    me.release(4);
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  }
});
