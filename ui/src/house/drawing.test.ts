// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The renderer (house.ts) in Node, on stand-ins with no DOM and no WebGL:
// a canvas that is an EventTarget with a size, a renderer that counts what
// it would draw (one draw call per visible point, line or mesh with
// something in it, as three.js makes one per object per pass), the tokens'
// colors, and the page's animation frames run by hand. three.js builds its
// scene, and GLTFLoader the large site's model, without a context; only
// drawing needs one, and what a real context draws is the house's browser
// cases'.
//
//   - draws only on a change: nothing changing asks for no animation frame
//     and draws nothing; several changes before a frame are one draw;
//   - a frame's cost: each light's colors sent once, three bytes; a draw
//     call per pass and per layer of the model, never per strip;
//   - a prepared site is committed or released once; one committed after
//     dispose shows nothing; a house drawn without its tokens says which it needs;
//   - every frame given is drawn as it comes, reduced motion or not (FX13),
//     and the house's surfaces and lines step back to 0.4 while a light is
//     lit;
//   - the canvas's keys: each key its label names moves the view and is
//     the canvas's, and every other key (Tab) is left to the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Object3D, type WebGLRenderer } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { WORDS } from '../words.ts';
import { createHouse, type House, type SceneInput, type SiteInfo } from './house.ts';
import type { Geometry } from './geometry.ts';

/** The colors the house reads from its tokens, as computed style would give them. */
const TOKENS: Record<string, string> = {
  '--off-dot': 'rgb(58, 63, 74)',
  '--blueprint': 'rgba(120, 150, 200, 0.5)',
  '--warn': 'rgb(255, 176, 32)',
  '--bad': 'rgb(255, 80, 80)',
  '--house-face': 'rgba(63, 90, 134, 0.1)',
  '--house-line': 'rgba(217, 232, 255, 0.28)',
  '--house-edge': 'rgba(200, 210, 230, 0.4)',
  '--house-outline': 'rgb(124, 196, 255)',
};

/** A canvas: an EventTarget with a size, and what OrbitControls asks of one. */
function canvas(width = 400, height = 300): HTMLCanvasElement {
  const root = new EventTarget();
  return Object.assign(new EventTarget(), {
    width, height, clientWidth: width, clientHeight: height,
    style: {} as Record<string, string>,
    ownerDocument: root,
    getRootNode: () => root,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: width, bottom: height, width, height, x: 0, y: 0 }),
    setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture: () => false, focus() {},
  }) as unknown as HTMLCanvasElement;
}

/**
 * A renderer that draws nothing and counts each draw's calls; `noLayer`, its framebuffers are never complete; 'second',
 * the second render target drawn to (the lights' colors) is not, the first (their depth) is; 'full', none is at the
 * canvas's size, smaller ones are; `targets`, each target drawn to, in order.
 */
function counting(drawn: number[], noLayer: boolean | 'second' | 'full' = false, targets: unknown[] = []): (c: HTMLCanvasElement) => WebGLRenderer {
  return (c) => {
    const info = { autoReset: true, render: { calls: 0 } };
    let target: { texture: { type: number }; width: number } | null = null;
    const refused = () =>
      noLayer === true || (noLayer === 'second' && target !== null && targets.indexOf(target) === 1) || (noLayer === 'full' && target !== null && target.width >= c.width);
    return {
      domElement: c, info, outputColorSpace: '',
      setClearAlpha() {}, compile() {}, setPixelRatio() {}, dispose() {}, clear() {}, autoClear: true,
      setRenderTarget(t: { texture: { type: number }; width: number } | null) { target = t; if (t && !targets.includes(t)) targets.push(t); },
      getContext: () => ({
        getExtension: () => null, getParameter: () => 'stand-in', RENDERER: 0x1f01,
        FRAMEBUFFER: 0x8d40, FRAMEBUFFER_COMPLETE: 0x8cd5,
        checkFramebufferStatus: () => (refused() ? 0x8cd6 : 0x8cd5),
      }),
      setSize(w: number, h: number) { c.width = w; c.height = h; },
      render(scene: Object3D, camera: Object3D) {
        let calls = 0;
        scene.traverseVisible((o) => {
          if (!camera.layers.test(o.layers)) return;
          const g = (o as Object3D & { geometry?: { index: { count: number } | null; attributes: Record<string, { count: number }> } }).geometry;
          if ((g?.index?.count ?? g?.attributes['position']?.count ?? 0) > 0) calls++;
        });
        info.render.calls = calls;
        drawn.push(calls);
      },
    } as unknown as WebGLRenderer;
  };
}

/** The page's animation frames and computed style, by hand, for the length of fn. */
async function world<T>(fn: (w: { frame(): void; readonly waiting: number }) => Promise<T>, tokens = TOKENS): Promise<T> {
  const g = globalThis as unknown as Record<string, unknown>;
  const was = { requestAnimationFrame: g['requestAnimationFrame'], cancelAnimationFrame: g['cancelAnimationFrame'], getComputedStyle: g['getComputedStyle'] };
  let next = 1;
  const frames = new Map<number, (t: number) => void>();
  g['requestAnimationFrame'] = (f: (t: number) => void) => (frames.set(next, f), next++);
  g['cancelAnimationFrame'] = (id: number) => frames.delete(id);
  g['getComputedStyle'] = () => ({ getPropertyValue: (name: string) => tokens[name] ?? '' });
  try {
    return await fn({
      frame() {
        const due = [...frames.values()];
        frames.clear();
        for (const f of due) f(0);
      },
      get waiting() {
        return frames.size;
      },
    });
  } finally {
    Object.assign(g, was);
  }
}

const CONDITIONS = ['working', 'not_wired', 'repair', 'replace'] as const;

/** A site of `strips` strips of `per` lights in rows, in every condition by turns. */
function site(strips: number, per = 30): [Geometry, SiteInfo] {
  const count = strips * per;
  const positions = new Float32Array(count * 3);
  const strip = new Uint16Array(count);
  for (let i = 0; i < count; i++) {
    positions.set([(i % per) * 0.1, Math.floor(i / per) * 0.5, 2], i * 3);
    strip[i] = Math.floor(i / per);
  }
  const info: SiteInfo = {
    strips: Array.from({ length: strips }, (_, i) => ({ id: `s${i}`, place: `p${i}`, first: i * per, last: i * per + per - 1, condition: CONDITIONS[i % 4]! })),
    places: [], cameras: [], layers: [],
  };
  return [{ gen: 1, count, strips, positions, strip, flags: new Uint16Array(count) }, info];
}

/** The large site's model, and its layers as the site document names them (meshes are surfaces). */
async function model(): Promise<[SceneInput, SiteInfo['layers']]> {
  const b = readFileSync(join(import.meta.dirname, '../../../examples/fictional-large/config/site.glb'));
  const glb = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  const g = await new GLTFLoader().parseAsync(glb.slice(0), '');
  const layers: { name: string; kind: 'lines' | 'surfaces' }[] = [];
  g.scene.traverse((o) => {
    if ((o as Object3D & { geometry?: unknown }).geometry && o.name) layers.push({ name: o.name, kind: (o as Object3D & { isMesh?: boolean }).isMesh ? 'surfaces' : 'lines' });
  });
  return [{ kind: 'model', glb }, layers];
}

/** house makes a house on stand-ins with a site of `strips` strips on screen, drawn once. */
async function house(w: { frame(): void }, strips = 4, scene: SceneInput = { kind: 'none' }, layers: SiteInfo['layers'] = [], extra: Partial<Parameters<typeof createHouse>[1]> = {}) {
  const drawn: number[] = [];
  const c = canvas();
  const h = createHouse(c, { tolerance: 8, pixelRatio: 1, renderer: counting(drawn), ...extra });
  const [g, info] = site(strips);
  await h.setSite(g, scene, { ...info, layers });
  w.frame();
  return { h, c, drawn, n: g.count };
}

const rgb = (n: number, v: number) => new Uint8Array(n * 3).fill(v);
/** A frame's check that the picture it was taken for is still the one shown: here, always. */
const ALL = () => true;

test('nothing changing, nothing drawn: no animation frame is asked for, and a frame like the last draws nothing', () =>
  world(async (w) => {
    const { h, drawn, n } = await house(w);
    h.setFrame(rgb(n, 120), [[0, n - 1]], ALL);
    w.frame();
    const before = drawn.length;
    assert.equal(w.waiting, 0, 'no animation frame waiting');
    assert.equal(h.stats().pending, false);
    h.setFrame(rgb(n, 120), [[0, n - 1]], ALL);
    assert.equal(w.waiting, 0, 'the same frame again asks for none');
    w.frame();
    assert.equal(drawn.length, before, 'and draws nothing');
    assert.equal(h.stats().framesSame, 1);
  }));

test('several changes before an animation frame are one draw, at that frame', () =>
  world(async (w) => {
    const { h, drawn, n } = await house(w);
    const before = drawn.length;
    const renders = h.stats().renders;
    for (const v of [10, 20, 30]) h.setFrame(rgb(n, v), [[0, n - 1]], ALL);
    h.setChosen('p1');
    assert.equal(drawn.length, before, 'nothing drawn until the frame');
    assert.equal(w.waiting, 1, 'one animation frame asked for');
    w.frame();
    // A draw is three renders: the lights' cores as depth (the depth layer), the lights' colors (their layer), then the
    // picture. The house's surfaces hide no light, so they are not drawn as depth (FX13).
    assert.equal(drawn.length, before + 3);
    assert.equal(h.stats().renders, renders + 1);
  }));

test('a frame sends each light\'s colors once, three bytes a light and nothing more (FX12: no lone lights or runs before each are sent)', () =>
  world(async (w) => {
    const { h, n } = await house(w, 12);
    const a = h.stats();
    h.setFrame(rgb(n, 200), [[0, n - 1]], ALL);
    const b = h.stats();
    assert.equal(b.pointsUploaded - a.pointsUploaded, n);
    assert.equal(b.bytesUploaded - a.bytesUploaded, 3 * n, 'three bytes a light');
  }));

test('a draw call per pass and per layer of the model, never per strip: 4 strips or 60 in every state, the same calls, 40 at most (the lights take three: their depth, their colors, and their layer laid over the picture; the outlines three: their clearing, the chosen and the pointed-at, FX13)', () =>
  world(async (w) => {
    const [scene, layers] = await model();
    const calls = [];
    for (const strips of [4, 60]) {
      const { h, drawn, n } = await house(w, strips, scene, layers);
      h.setStrips(Array.from({ length: strips }, (_, i) => ({ id: `s${i}`, condition: CONDITIONS[i % 4]!, answers: i % 3 !== 0 })));
      h.setFrame(rgb(n, 200), [[0, n - 1]], ALL);
      h.setChosen('p1');
      h.setHighlight('p2');
      w.frame();
      calls.push(h.stats().drawCalls);
      h.dispose();
    }
    assert.equal(calls[0], calls[1], `draw calls with 4 strips and with 60: ${calls}`);
    assert.ok(calls[0]! > 10 && calls[0]! <= 40, `${calls[0]} draw calls a draw`);
  }));

test('a prepared site is committed or released once; one released is never shown; one committed after dispose shows nothing', () =>
  world(async (w) => {
    const { h, n } = await house(w);
    const [g, info] = site(6);
    const p = await h.prepare(g, { kind: 'none' }, info);
    h.release(p);
    h.release(p); // again: nothing
    assert.throws(() => h.commit(p), /^Error: A prepared site is committed or released once\.$/);
    assert.equal(h.stats().lights, n, 'the released site was never shown');
    const q = await h.prepare(g, { kind: 'none' }, info);
    h.commit(q);
    assert.throws(() => h.commit(q), /committed or released once/);
    assert.equal(h.stats().lights, g.count);
    const [scene, layers] = await model();
    const late = await h.prepare(site(9)[0], scene, { ...site(9)[1], layers }); // built: a model to let go
    h.dispose();
    h.commit(late); // nothing thrown, nothing shown, its model let go
    assert.equal(h.stats().lights, g.count);
    assert.equal(w.waiting, 0, 'nothing asked to draw after dispose');
  }));

test('every frame given is drawn as it comes, one after another, with no pacing (FX13: the lights are what the page is for); one whose picture is gone is not', () =>
  world(async (w) => {
    const { h, n } = await house(w, 4);
    for (const v of [200, 90, 60]) {
      h.setFrame(rgb(n, v), [[0, n - 1]], ALL);
      assert.deepEqual(h.colorAt(0), [v, v, v], `the frame of ${v} is written at once`);
    }
    assert.equal(h.stats().framesApplied, 3);
    h.setFrame(rgb(n, 70), [[0, n - 1]], () => false);
    assert.equal(h.stats().framesApplied, 3, 'a frame whose check says no is not written');
    assert.deepEqual(h.colorAt(0), [60, 60, 60]);
  }));

test('the house\'s surfaces and lines are at their own strength while the lights are dark, and step back to 0.4 of it while any is lit (FX13, the old view\'s)', () =>
  world(async (w) => {
    const { h, n } = await house(w, 4);
    h.setFrame(rgb(n, 0), [[0, n - 1]], ALL);
    w.frame();
    assert.equal(h.stats().face, 1);
    const one = rgb(n, 0);
    one.set([200, 120, 40], 3 * (n - 1));
    h.setFrame(one, [[0, n - 1]], ALL);
    w.frame();
    assert.equal(h.stats().face, 0.4, 'one light lit');
    h.setFrame(rgb(n, 0), [[0, n - 1]], ALL);
    w.frame();
    assert.equal(h.stats().face, 1);
    h.dispose();
  }));

test('FX13: the runs not wired yet hidden on this device are never picked and leave the key; shown again, both come back', () =>
  world(async (w) => {
    const { h } = await house(w, 4); // strip 1 is not wired (CONDITIONS)
    const p = h.project([[1.4, 0.5, 2]])[0]!;
    assert.equal(h.pick(p.x, p.y)?.strip, 1);
    assert.ok(h.key().includes('not_wired'));
    h.setLayers({ ':not-wired': false });
    w.frame();
    assert.notEqual(h.pick(p.x, p.y)?.strip, 1, 'not picked while hidden');
    assert.ok(!h.key().includes('not_wired'), `the key without them: ${h.key()}`);
    h.setLayers({});
    w.frame();
    assert.equal(h.pick(p.x, p.y)?.strip, 1);
    assert.ok(h.key().includes('not_wired'));
    h.dispose();
  }));

test('FX13: the camera comes to half a meter from what it looks at (keys\' zoom, to its least distance): 1 cm there spans 9 px of the stand-in canvas, where the old least distance, a twelfth of the fit, gave under 2', () =>
  world(async (w) => {
    const { h, c } = await house(w, 60); // 30 m deep: a twelfth of the fitted distance is meters off
    const span = () => {
      const [a, b] = h.project([[1.45, 14.75, 2], [1.46, 14.75, 2]]);
      return Math.hypot(a!.x - b!.x, a!.y - b!.y);
    };
    const before = span();
    for (let i = 0; i < 200; i++) key(c, '+');
    w.frame();
    assert.ok(span() > 8, `1 cm spans ${span().toFixed(1)} px, at the start ${before.toFixed(1)}`);
    h.dispose();
  }));

test('a house drawn where its tokens are not says which it needs', () =>
  world(async () => {
    assert.throws(() => createHouse(canvas(), { tolerance: 8, renderer: counting([]) }), /^Error: The house needs the token --off-dot\.$/);
  }, {}));

/** key presses a key on the canvas as a browser would: a cancelable keydown. */
function key(c: HTMLCanvasElement, name: string, shiftKey = false) {
  const e = Object.assign(new Event('keydown', { cancelable: true }), { key: name, shiftKey, altKey: false, ctrlKey: false, metaKey: false });
  c.dispatchEvent(e);
  return e.defaultPrevented;
}

test('the canvas\'s keys: each key its label names moves the view and is the canvas\'s; 0 puts it back; Tab and the rest are the page\'s', () =>
  world(async (w) => {
    const [scene, layers] = await model();
    const { h, c } = await house(w, 4, scene, layers);
    const moves: boolean[] = [];
    h.on('camera', (e) => moves.push(e.moved));
    assert.match(WORDS.houseKeys, /^Arrow keys turn it, Shift and an arrow move it, plus and minus zoom, 0 puts it back\.$/);
    for (const [name, shift] of [['ArrowLeft', false], ['ArrowRight', false], ['ArrowUp', false], ['ArrowDown', false], ['ArrowLeft', true], ['ArrowRight', true], ['ArrowUp', true], ['ArrowDown', true], ['+', false], ['-', false]] as const) {
      const n = moves.length;
      const before = h.project([[1, 1, 2]])[0]!;
      assert.equal(key(c, name, shift), true, `${shift ? 'Shift+' : ''}${name} is the canvas's`);
      assert.ok(moves.length > n && moves.slice(n).every(Boolean), `${shift ? 'Shift+' : ''}${name}: the view moved`);
      assert.notEqual(JSON.stringify(h.project([[1, 1, 2]])[0]), JSON.stringify(before), `${shift ? 'Shift+' : ''}${name}: the picture moved`);
      assert.equal(w.waiting, 1, 'and is drawn at the next frame');
      w.frame();
    }
    assert.equal(key(c, '0'), true);
    assert.equal(moves.at(-1), false, '0 puts the view back');
    assert.equal(h.moved, false);
    const n = moves.length;
    for (const name of ['Tab', 'Enter', 'a', 'Escape']) assert.equal(key(c, name), false, `${name} is left to the page`);
    assert.equal(moves.length, n, 'and moves nothing');
  }));

test('FX8: the model\'s layers a device draws: one the config hides is loaded and drawn when asked, any set off (every one too), the camera and the framing never moved, a light still picked', () =>
  world(async (w) => {
    const [scene, all] = await model();
    // The config hides one layer of each kind.
    const surf = all.find((l) => l.kind === 'surfaces')!.name;
    const line = all.find((l) => l.kind === 'lines')!.name;
    const layers = all.map((l) => (l.name === surf || l.name === line ? { ...l, visible: false } : l));
    const marked = all.map((l) => l.name).filter((n) => n !== surf && n !== line);
    const { h, drawn } = await house(w, 4, scene, layers);
    assert.deepEqual(h.stats().layers, marked, 'no choice: as the config marks them');
    const probe: [number, number, number][] = [[0, 0, 2], [1.4, 1.5, 2], [10, 5, 0]];
    const at = () => JSON.stringify(h.project(probe));
    const view0 = at();
    const calls0 = drawn.at(-1)!;
    h.setLayers({ [surf]: true });
    assert.equal(w.waiting, 1, 'drawn again at the next frame');
    w.frame();
    assert.deepEqual(h.stats().layers, all.map((l) => l.name).filter((n) => n !== line), 'the hidden surfaces drawn, nothing loaded again');
    // Its faces and nothing else: one call, no edges with them (FX13: lines come only from the lines layers).
    assert.equal(drawn.at(-1)! - calls0, 1, `a surfaces layer draws its faces alone: ${calls0} calls, then ${drawn.at(-1)}`);
    assert.equal(at(), view0, 'the camera did not move');
    assert.equal(h.moved, false);
    h.setLayers(Object.fromEntries(all.map((l) => [l.name, false])));
    w.frame();
    assert.deepEqual(h.stats().layers, [], 'every layer off');
    assert.ok(drawn.at(-1)! > 0, 'the lights still drawn');
    assert.equal(at(), view0, 'every layer off, the strips where they were');
    h.resetView();
    w.frame();
    assert.equal(at(), view0, 'and Reset view frames as before');
    // A light picked where it is drawn: strip 1's fifteenth (site: 30 a strip, 0.1 m apart, rows 0.5 m apart).
    const p = h.project([[1.4, 0.5, 2]])[0]!;
    assert.deepEqual(h.pick(p.x, p.y), { strip: 1, pixel: 44 });
    // The framing never depends on the choice: a house whose device hid everything before its first site frames as one
    // that hid nothing.
    const other = await house(w, 4, { kind: 'none' });
    other.h.setLayers(Object.fromEntries(all.map((l) => [l.name, false])));
    const [g, info] = site(4);
    await other.h.setSite(g, scene, { ...info, layers });
    w.frame();
    assert.deepEqual(other.h.stats().layers, []);
    assert.equal(JSON.stringify(other.h.project(probe)), view0, 'framed as the house that hid nothing');
    // Kept for a site committed after: a layer the choice does not name is as the config marks it.
    h.setLayers({ [surf]: true });
    await h.setSite(g, scene, { ...info, layers: layers.map((l) => (l.name === line ? { ...l, visible: true } : l)) });
    assert.deepEqual(h.stats().layers, all.map((l) => l.name));
    h.dispose();
    other.h.dispose();
  }));

test('a device that will make the lights\' layers at none of their sizes draws the house without them: one render a draw, never a black picture (FX12)', () =>
  world(async (w) => {
    const drawn: number[] = [];
    const { h, n } = await house(w, 4, { kind: 'none' }, [], { renderer: counting(drawn, true) });
    let told = 0;
    h.on('nolights', () => told++);
    h.setFrame(rgb(n, 200), [[0, n - 1]], ALL);
    const before = drawn.length;
    w.frame();
    assert.equal(h.stats().lightLayer, 0);
    assert.equal(told, 1, 'the picture told it has no lights (FX12 review 1, M2: the stage then lists the places and why)');
    assert.equal(drawn.length, before + 1, 'the picture alone is rendered');
    const withLayer = await house(w, 4);
    withLayer.h.setFrame(rgb(withLayer.n, 200), [[0, withLayer.n - 1]], ALL);
    const at = withLayer.drawn.length;
    w.frame();
    assert.equal(withLayer.h.stats().lightLayer, 1);
    assert.equal(withLayer.drawn.length - at, 3, 'with the layers: the lights\' depth, their colors, the picture');
    // Without the layers the picture has no pass of the lights (the one that lays the layer over it is gone).
    assert.equal(drawn.at(-1)!, withLayer.drawn.at(-1)! - 1, `no lights in the picture: ${drawn.at(-1)} calls against ${withLayer.drawn.at(-1)}`);
    h.dispose();
    withLayer.h.dispose();
  }));

test('a device that makes the lights\' depth layer but not their colors\' never draws on the incomplete layer, and the house is drawn (FX9 review 4, R4-M2)', () =>
  world(async (w) => {
    const drawn: number[] = [];
    const targets: { texture: { type: number }; dispose(): void }[] = [];
    const { h, n } = await house(w, 4, { kind: 'none' }, [], { renderer: counting(drawn, 'second', targets) });
    h.setFrame(rgb(n, 200), [[0, n - 1]], ALL);
    const before = drawn.length;
    w.frame();
    assert.equal(targets.length, 2, 'both layers asked for');
    assert.equal(h.stats().lightLayer, 0);
    assert.equal(drawn.length, before + 1, 'the picture alone is rendered');
    // And at every later draw: neither layer drawn to again.
    h.setFrame(rgb(n, 100), [[0, n - 1]], ALL);
    w.frame();
    assert.equal(targets.length, 2);
    assert.equal(drawn.length, before + 2);
    h.dispose();
  }));

test('a device that will not make the lights\' layers at the buffer\'s size has them at half of it, drawn the same way (FX12)', () =>
  world(async (w) => {
    const drawn: number[] = [];
    const targets: { width: number; height: number }[] = [];
    const { h, n, c: canvas } = await house(w, 4, { kind: 'none' }, [], { renderer: counting(drawn, 'full', targets) });
    h.setFrame(rgb(n, 200), [[0, n - 1]], ALL);
    const before = drawn.length;
    w.frame();
    assert.equal(h.stats().lightLayer, 0.5);
    assert.equal(drawn.length - before, 3, 'the lights\' depth, their colors, the picture');
    for (const t of targets) assert.deepEqual([t.width, t.height], [Math.round(canvas.width / 2), Math.round(canvas.height / 2)]);
    h.dispose();
  }));
