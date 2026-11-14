// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Review 6 of WP8, M1: the reviewer's probe, as it stands (its body is
// slices/WP8/review-6-evidence/early-unconfirmed-probe.ts's): the real
// createCommands, ending, lockedFor and the studio's guarded sender; clear
// pressed, its fetch rejected at once, the confirm timer never fired. The
// brightness change must stay held. It runs on the page's own clocks
// (performance.now, setTimeout), so the hold's timer keeps this file's
// process 5 s; lock.test.ts plays the same schedule on an injected clock,
// through the deadline.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createCommands } from '../api/commands.ts';
import { ending, lockedFor } from './lock.ts';
import { guarded } from '../studio/tryEdit.ts';
test('review6: an immediate ambiguous answer must not free a later change inside the admission window', async () => {
 let reject!: (e: Error) => void;
 let timerFired = false;
 const commands = createCommands({base:'http://example.test/api/ui/v1/', storage:null,
 stamp:()=>({n:1, at:100, ago:0}), session:()=>({session:'s',epoch:1,boot:'b'}),
 fetch:()=>new Promise((_ok, fail)=>{reject=fail;}),
 setTimeout:()=>0, clearTimeout:()=>{} });
 const outcome = ending(commands.send('tryon.clear',{}).outcome);
 assert.notEqual(lockedFor(),null);
 reject(new Error('proxy connection reset while its upstream request remains queued'));
 assert.equal((await outcome).kind,'unconfirmed');
 await Promise.resolve();
 const sent: unknown[]=[];
 guarded({set:(v,p)=>{if(p!== 'cancel') sent.push(v);},leave(){},idle:()=>true},
 {locked:()=>lockedFor(),refused(){},sending(){}}).set({brightness:0.4},true);
 console.log({timerFired,lock:lockedFor(),sent});
 assert.equal(sent.length,0,'later change must wait until the older end cannot arrive');
});
