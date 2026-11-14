// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The rule for the one path (senders.ts), each form tried with a planted
// program: WP6 review 4's plants (R4-M3), each of which passed the rule
// before and must fail now, the swipe's shape (R4-M1), and the forms that
// pass.

import test from 'node:test';
import assert from 'node:assert/strict';
import { barProblems, senderProblems } from './senders.ts';
import { parseTrees } from './ast.ts';

/** check reads the files given (path under ui/ → source) as one program. */
const check = (files: Record<string, string>, actions: Record<string, string> = {}) => {
  const trees = parseTrees(Object.entries(files));
  return senderProblems(new Map(trees.map((t) => [t.file, t])), actions);
};
const fails = (files: Record<string, string>, pattern: RegExp, actions: Record<string, string> = {}) => {
  const p = check(files, actions).problems.join('\n');
  assert.match(p, pattern, p || 'no problem at all');
};
// A gesture control of the kit, as the real one is: it takes an end and a cancel and passes them to the range adapter.
const SLIDER = `export function Slider({ onChange, onChangeEnd, onChangeCancel }: { onChange?: (v: number) => void; onChangeEnd?: (v: number) => void; onChangeCancel?: () => void }) {
  useRangeInput({ onChange, onChangeEnd, onChangeCancel });
  return null;
}`;

test("review 4's plants, each of which passed before (R4-M3), fail", () => {
  // direct
  fails({ 'src/phone/Probe.tsx': `import {act} from '../api/client.ts'; export const move = (v:number)=>act('look.change',{settings:{brightness:v}});` }, /move sends look\.change with act\(\) outside the one sender/);
  // queue
  fails({ 'src/phone/Probe.tsx': `import {newest} from '../api/commands.ts'; export const q = newest(p);` }, /newest\(\): the queue is made only by the one sender/);
  // drop-cancel
  fails({ 'src/kit/Probe.tsx': `export function Wrap({onChangeEnd}: {onChangeEnd:(v:number)=>void}) { return <Slider onChangeEnd={onChangeEnd}/>; }` }, /Wrap takes an end and no cancel/);
  // listed-drag: a drag in the file of a listed action, unlisted by its function
  fails({ 'src/kit/Slider.tsx': SLIDER, 'src/phone/Adjust.tsx': `import {act} from '../api/client.ts'; import { Slider } from '../kit/Slider.tsx'; export function Probe(){return <Slider onChange={(v)=>act('look.change',{settings:{brightness:v}})}/>;}` }, /Probe sends look\.change with act\(\) outside/, { 'phone/Adjust.tsx look.change StaysOnRows': 'a press' });
  //   and listed by its own function: a range's change reaches it
  fails({ 'src/kit/Slider.tsx': SLIDER, 'src/phone/Adjust.tsx': `import {act} from '../api/client.ts'; import { Slider } from '../kit/Slider.tsx'; export function Probe(){return <Slider onChange={(v)=>act('look.change',{settings:{brightness:v}})}/>;}` }, /Probe sends look\.change, listed as a completed action, but the gesture's handler at \S+ reaches it/, { 'phone/Adjust.tsx look.change Probe': 'a press' });
  // listed-repeat
  fails({ 'src/phone/Adjust.tsx': `import {act} from '../api/client.ts'; import {createPressRepeat} from '../kit/pressRepeat.ts'; export const repeat=createPressRepeat(()=>act('look.change',{}),take,clock);` }, /\(top\) sends look\.change with act\(\) outside/, { 'phone/Adjust.tsx look.change StaysOnRows': 'a press' });
  //   and listed: press-and-repeat's handler reaches it
  fails({ 'src/phone/Adjust.tsx': `import {act} from '../api/client.ts'; import {createPressRepeat} from '../kit/pressRepeat.ts'; const tick = () => act('look.change',{}); export const repeat=createPressRepeat(tick,take,clock);` }, /tick sends look\.change, listed as a completed action, but the gesture's handler at \S+ reaches it/, { 'phone/Adjust.tsx look.change tick': 'a press' });
  // helper-definition
  fails({ 'src/phone/helper.ts': `import {act} from '../api/client.ts'; export const change = (v:number)=>act('look.change',{settings:{brightness:v}});` }, /change sends look\.change with act\(\) outside/);
  // alias-helper
  fails({ 'src/phone/helper.ts': `import {act} from '../api/client.ts'; const sendValue=act; export const change = (v:number)=>sendValue('look.change',{settings:{brightness:v}});` }, /act used other than called by its name/);
  // re-export, and its use: the bridge fails
  fails({ 'src/phone/bridge.ts': `export {act as change} from '../api/client.ts';`, 'src/phone/Probe.tsx': `import {change} from './bridge.ts'; export const move=(v:number)=>change('look.change',{settings:{brightness:v}});` }, /src\/phone\/bridge\.ts:1: a re-export of src\/api\/client\.ts/);
  // namespace
  fails({ 'src/phone/Probe.tsx': `import * as client from '../api/client.ts'; export const move=(v:number)=>client.act('look.change',{});` }, /a namespace import of src\/api\/client\.ts/);
  // queue-alias
  fails({ 'src/phone/Probe.tsx': `import {newest} from '../api/commands.ts'; const make=newest; export const q=make(p);` }, /newest used other than called/);
  // external-props: a props type from a file this program does not have
  fails({ 'src/kit/Probe.tsx': `import type {Props} from './props.ts'; export function Wrap({onChangeEnd}:Props){return null;}` }, /Wrap: its props' type cannot be read here \(Props\)/);
  //   and one it has: read through the import
  fails({ 'src/kit/props.ts': `export interface Props { onChangeEnd: (v: number) => void }`, 'src/kit/Probe.tsx': `import type {Props} from './props.ts'; export function Wrap({onChangeEnd}:Props){return null;}` }, /Wrap takes an end and no cancel/);
  // fake-forward
  const fake = { 'src/kit/Probe.tsx': `export function Wrap({onChangeEnd,onChangeCancel}: {onChangeEnd:(v:number)=>void;onChangeCancel:()=>void}) {void onChangeCancel; return <Slider onChangeEnd={onChangeEnd} onChangeCancel={()=>{}}/>;}` };
  fails(fake, /Wrap takes onChangeCancel and never passes it on/);
  fails(fake, /<Slider>: given a cancel that does nothing/);
  // nested-type
  fails({ 'src/kit/Probe.tsx': `type End={onChangeEnd:(v:number)=>void}; type Props=End; export function Wrap({onChangeEnd}:Props){return null;}` }, /Wrap takes an end and no cancel/);
  // an import under another name, and an interface extending another file's
  fails({ 'src/phone/X.tsx': `import { act as go } from '../api/client.ts'; export function X() { go('look.change', {}); }` }, /act imported as go/);
  fails({ 'src/kit/base.ts': `export interface Base { onChangeEnd?: (v: number) => void }`, 'src/kit/W.tsx': `import type { Base } from './base.ts'; interface P extends Base { label: string } export function W({ label, onChangeEnd }: P) { return null; }` }, /W takes an end and no cancel/);
});

// R4-M1's shape: a listed action given, through a prop, to a control that is a gesture is reached.
test('a listed action handed to a gesture control through a prop, or through an object of props, is reached', () => {
  const swipe = `export function Swipe({ onAway }: { onAway: () => void }) { const h = useSetting(false, { send: (v, p) => p === true && v && onAway() }); return null; }`;
  const actions = { 'phone/Card.tsx look.take_off takeOff': 'a press' };
  fails({ 'src/kit/Swipe.tsx': swipe, 'src/phone/Card.tsx': `import { act } from '../api/client.ts'; import { Swipe } from '../kit/Swipe.tsx';
export function Card({ id }: { id: string }) { const takeOff = () => act('look.take_off', { look: id }); return <Swipe onAway={takeOff} />; }` }, /takeOff sends look\.take_off, listed as a completed action, but the gesture's handler at \S+ reaches it/, actions);
  fails({ 'src/kit/Swipe.tsx': swipe, 'src/phone/Card.tsx': `import { act } from '../api/client.ts'; import { Swipe } from '../kit/Swipe.tsx';
function useOff() { const takeOff = (id: string) => act('look.take_off', { look: id }); return { takeOff }; }
function Row({ acts, id }: { acts: { takeOff: (id: string) => void }; id: string }) { return <Swipe onAway={() => acts.takeOff(id)} />; }
export function Card() { const acts = useOff(); return <Row acts={acts} id="x" />; }` }, /takeOff sends look\.take_off, listed as a completed action, but the gesture's handler at \S+ reaches it/, actions);
  // The same action given only to a menu's press passes.
  const menu = check({ 'src/kit/Swipe.tsx': swipe, 'src/phone/Card.tsx': `import { act } from '../api/client.ts';
export function Card({ id }: { id: string }) { const takeOff = () => act('look.take_off', { look: id }); return <Menu onAction={takeOff} />; }` }, actions);
  assert.deepEqual(menu.problems, []);
  assert.deepEqual([...menu.used], ['phone/Card.tsx look.take_off takeOff']);
});

test('the forms that pass: the press inside createSender or useLive; a wrapper that passes its cancel to the child, or calls it', () => {
  const r = check({
    'src/kit/Slider.tsx': SLIDER,
    'src/phone/Dimmer.tsx': `import { press } from '../api/client.ts';
import { useLive } from '../app/useLive.ts';
import { createSender } from '../api/sender.ts';
import { Slider } from '../kit/Slider.tsx';
export function Dimmer({ zone }: { zone: string }) {
  const live = useLive(1, (v, group) => press('dimmer.set', { zone, level: v }, { group }));
  const s = createSender((vals) => press('look.change', { look: 'x', settings: vals }));
  return <Slider onChange={live.set} onChangeEnd={live.end} onChangeCancel={live.cancel} />;
}`,
    'src/kit/Warm.tsx': `import { Slider } from './Slider.tsx';
export function Warm({ onChangeEnd, onChangeCancel }: { onChangeEnd?: (v: number) => void; onChangeCancel?: () => void }) {
  return <Slider onChangeEnd={onChangeEnd} onChangeCancel={onChangeCancel} />;
}`,
    'src/kit/Dial.tsx': `export function Dial({ onChangeEnd, onChangeCancel }: { onChangeEnd?: (v: number) => void; onChangeCancel?: () => void }) {
  usePointerDrag({ onEnd: () => onChangeEnd?.(1), onCancel: () => onChangeCancel?.() });
  return null;
}`,
  });
  assert.deepEqual(r.problems, []);
  // A press made outside the sender's arguments, then handed to it, is outside.
  fails({ 'src/phone/Row.tsx': `import { press } from '../api/client.ts';
import { useLive } from '../app/useLive.ts';
const make = (v: number, group: string) => press('dimmer.set', { zone: 'porch', level: v }, { group });
export function Row() { const live = useLive(1, make); return null; }` }, /make sends dimmer\.set with press\(\) outside the one sender/);
  // A command named by a value cannot be judged: listed with *, or a problem.
  fails({ 'src/main.tsx': `import { send } from './api/client.ts'; export const hook = { send: (name: 'undo', args: never) => send(name, args) };` }, /send sends a command named by a value/);
  assert.deepEqual(check({ 'src/main.tsx': `import { send } from './api/client.ts'; export const hook = { send: (name: 'undo', args: never) => send(name, args) };` }, { 'main.tsx * send': 'the test hook' }).problems, []);
  // An element given an end and no cancel; an end as onChange's parameter named end; a drag's onEnd without onCancel.
  fails({ 'src/kit/Strip.tsx': `export function Strip({ onChange }: { onChange?: (b: number[], end: boolean) => void }) { return null; }
export function Screen() { return <Strip onChange={(b, end) => void [b, end]} />; }` }, /<Strip>: given an end \(onChange\) and no cancel/);
  fails({ 'src/kit/D.tsx': 'export const d = usePointerDrag({ onEnd: () => {}, onMove: () => {} });' }, /onEnd and no onCancel/);
});

test('decision 30: tryon.bar only from the bar\'s sender; the bar sends no start, add or quick light; a Put on is never a continuation', () => {
  const bar = (files: Record<string, string>) => {
    const trees = parseTrees(Object.entries(files));
    return barProblems(new Map(trees.map((t) => [t.file, t]))).join('\n');
  };
  const CLIENT_IMPORT = `import {act, pressAct} from '../api/client.ts';`;
  // The sender's own presses pass.
  assert.equal(bar({ 'src/studio/useBarTry.ts': `${CLIENT_IMPORT} export function dropBarTry(){ act('tryon.bar',{none:true}); } const s = createSender((v)=>pressAct('tryon.bar', v.bar));` }), '');
  // tryon.bar from anywhere else.
  assert.match(bar({ 'src/studio/Studio.tsx': `${CLIENT_IMPORT} export function f(){ act('tryon.bar',{none:true}); }` }), /tryon\.bar is pressed only by the bar's sender/);
  // Enter falling back to a start, or a quick light at Enter.
  assert.match(bar({ 'src/studio/actions.ts': `${CLIENT_IMPORT} export function runCommand(){ return act('tryon.start',{look:'x'}).outcome; }` }), /the command bar sends no tryon\.start/);
  assert.match(bar({ 'src/studio/CommandBar.tsx': `${CLIENT_IMPORT} export function f(){ act('quick_light',{place:'p',color:'white'}); }` }), /the command bar sends no quick_light/);
  // A Look clicked in Looks is not the bar's: its start passes.
  assert.equal(bar({ 'src/studio/actions.ts': `${CLIENT_IMPORT} export function startTryOn(){ return act('tryon.start',{look:'x'}).outcome; }` }), '');
  // A Put on after an await, or in an answer's callback.
  const PUT = `import {putOn} from '../app/putting.ts';`;
  assert.match(bar({ 'src/studio/actions.ts': `${CLIENT_IMPORT} ${PUT} export async function chain(t){ await act('tryon.add',{}).outcome; putOn(t,false); }` }), /a Put on from a function that awaits/);
  assert.match(bar({ 'src/studio/Studio.tsx': `${CLIENT_IMPORT} ${PUT} export function chain(t){ act('tryon.add',{}).outcome.then(() => putOn(t,false)); }` }), /an answer's callback/);
  assert.match(bar({ 'src/studio/Studio.tsx': `${CLIENT_IMPORT} export function chain(t){ act('tryon.add',{}).outcome.then(() => act('tryon.put_on',{expect:t})); }` }), /an answer's callback/);
  // An answer's callback that closes the bar with its none, or sends the bar's try-on (review 2, M1).
  const CLOSE = `import {closeBar} from './CommandBar.tsx';`;
  assert.match(bar({ 'src/studio/Studio.tsx': `${CLIENT_IMPORT} ${CLOSE} export function runBar(){ act('dimmer.set',{zone:'',level:1}).outcome.then(() => closeBar(true)); }` }), /an answer's callback sends the bar's try-on/);
  assert.match(bar({ 'src/studio/useBarTry.ts': `${CLIENT_IMPORT} export function f(){ act('dimmer.set',{zone:'',level:1}).outcome.then(() => act('tryon.bar',{none:true})); }` }), /an answer's callback sends the bar's try-on/);
  assert.equal(bar({ 'src/studio/Studio.tsx': `${CLIENT_IMPORT} ${CLOSE} export function runBar(){ act('dimmer.set',{zone:'',level:1}).outcome.then(() => closeBar(true, false)); }` }), '', 'closing without the none passes');
  // A press of Put on passes.
  assert.equal(bar({ 'src/studio/Studio.tsx': `${PUT} export function runBar(t){ putOn(t,false); }` }), '');
});

// Decision 34: nothing subscribes to fired commands.
test('nothing subscribes to fired commands: no onFired, and the sender exports no subscription', async () => {
  const { firedProblems } = await import('./senders.ts');
  const { parseTrees } = await import('./ast.ts');
  const read = (files: [string, string][]) => firedProblems(new Map(parseTrees(files).map((t) => [t.file, t])));
  assert.match(read([['src/kit/members.ts', "import { onFired } from '../api/sender.ts';\nexport const x = onFired;"]]).join('\n'), /onFired: nothing subscribes to fired commands/);
  assert.match(read([['src/api/sender.ts', 'export function onSent(fn: () => void) { return fn; }']]).join('\n'), /onSent: the sender exports only createSender and under/);
  assert.deepEqual(read([['src/api/sender.ts', 'export function createSender() {}\nfunction onInner() {}']]), []);
  assert.deepEqual(read([['src/api/sender.test.ts', 'const onFired = 1;']]), [], 'a test may name it');
});

// K2d review 1, S1: the sender's subscription surface, checked for what it is: its value exports.
test("the sender exports only createSender and under as values: a subscription under any name is refused", async () => {
  const { firedProblems } = await import('./senders.ts');
  const { parseTrees } = await import('./ast.ts');
  const read = (src: string) => firedProblems(new Map(parseTrees([['src/api/sender.ts', src]]).map((t) => [t.file, t]))).join('\n');
  // The reviewer's: an exported const that keeps listeners.
  assert.match(read('const listeners = new Set<() => void>();\nexport const subscribeFired = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); };'), /subscribeFired: the sender exports only createSender and under/);
  assert.match(read('function watch() {}\nexport { watch };'), /watch: the sender exports only/);
  assert.match(read('export class Bus {}'), /Bus: the sender exports only/);
  assert.match(read('export default function () {}'), /default: the sender exports only/);
  assert.equal(read('export function createSender() {}\nexport function under() {}\nexport type Values = Record<string, unknown>;\nexport interface Sender { set(): void }\nfunction inner() {}'), '');
});

// K2d review 3, S1: every form of value export is read, a namespace re-export and a declared namespace too.
test('the sender exports no namespace, no enum and no star of values', async () => {
  const { firedProblems } = await import('./senders.ts');
  const { parseTrees } = await import('./ast.ts');
  const read = (src: string) => firedProblems(new Map(parseTrees([['src/api/sender.ts', src]]).map((t) => [t.file, t]))).join('\n');
  // The reviewer's two.
  assert.match(read('export * as fired from "./events.ts";'), /export \* as fired: the sender exports only/);
  assert.match(read('export namespace fired { export function subscribe(f: () => void) { return f; } }'), /fired: the sender exports only/);
  assert.match(read('export enum Kind { A }'), /Kind: the sender exports only/);
  assert.match(read('export * from "./events.ts";'), /export \*: the sender exports only/);
  assert.equal(read('export type * from "./types.ts";\nexport type { Sender } from "./types.ts";'), '', 'types are free');
});
