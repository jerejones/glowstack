// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Every kind of setting (WP5): the generated settings screen has a control
// for every setting of every pattern and look in the catalog; a five-band
// look is edited from end to end on a phone; See-through writes what the
// build's decision 3 says, and the house topic, the row that reads it and
// the frame agree.
//
// The large fictional site, started fresh: nothing on the house until a
// test puts it there through /api/v1.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chrome, playwright, startGlowstack, watch } from './harness.mjs';
import { covered, read, sections } from '../src/kit/settings.ts';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

let gs, browser, site;
before(async () => {
  if (skip) return;
  gs = await startGlowstack();
  browser = await chrome(pw);
  site = await (await fetch(gs.url + '/api/ui/v1/site')).json();
});
after(async () => {
  await browser?.close();
  await gs?.stop();
});

const api = async (method, path, body) => {
  const r = await fetch(gs.url + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const t = await r.text();
  const j = t ? JSON.parse(t) : {};
  if (!r.ok) throw new Error(`${method} ${path}: ${JSON.stringify(j)}`);
  return j;
};
const put = (layer) => api('POST', '/api/v1/layers', layer);
const layer = async (id) => (await api('GET', '/api/v1/layers')).layers.find((l) => l.id === id);
const clear = async () => {
  for (const l of (await api('GET', '/api/v1/layers')).layers) await api('DELETE', `/api/v1/layers/${l.id}`);
};

/** until polls fn until it returns something truthy, or fails with what it last saw. */
async function until(fn, what, ms = 5000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`${what}: never true (last ${JSON.stringify(last)})`);
}

test('the catalog: every setting of every pattern and every look has one control', { skip }, async (t) => {
  const common = site.common_settings ?? [];
  const presets = (await api('GET', '/api/v1/presets')).presets;
  await t.test('every pattern, by its schema', () => {
    for (const p of site.patterns) {
      const names = [...(p.settings ?? []), ...common].map((s) => s.name).sort();
      assert.deepEqual(covered(sections(p.name, p.settings ?? [], common)).sort(), names, p.id);
    }
  });
  await t.test('every saved look, by its own values', () => {
    let looks = 0;
    for (const l of presets) {
      const p = site.patterns.find((x) => x.id === l.effect);
      assert.ok(p, `${l.id}: no pattern ${l.effect}`);
      const schema = [...(p.settings ?? []), ...common];
      for (const k of Object.keys(l.params ?? {})) assert.ok(schema.some((s) => s.name === k), `${l.id}: ${k} has no control`);
      for (const row of sections(l.name ?? l.id, p.settings ?? [], common).flatMap((s) => s.rows)) {
        const v = read(row, l.params ?? {}, schema, 60);
        assert.notEqual(v.kind, 'unreadable', `${l.id}: ${row.key} = ${JSON.stringify(l.params?.[row.key])}`);
      }
      looks++;
    }
    assert.ok(looks >= 200, `${looks} looks`);
  });
  await t.test('the generated screen draws them, for every pattern', async () => {
    const page = await browser.newPage(PHONE);
    const seen = watch(page);
    try {
      await page.goto(`${gs.url}/v2/kit`);
      const gen = page.getByTestId('generated');
      await gen.waitFor();
      for (const p of site.patterns) {
        await gen.getByRole('button', { name: /^Pattern/ }).click();
        await page.locator('dialog[open]').getByRole('radio', { name: p.name, exact: true }).click();
        await page.waitForSelector(`[data-testid="generated"][data-pattern="${p.id}"]`);
        const keys = await gen.locator('[data-setting]').evaluateAll((els) => els.map((e) => [e.getAttribute('data-setting'), !!e.querySelector('button, input, [role="slider"]')]));
        const want = sections(p.name, p.settings ?? [], common).flatMap((s) => s.rows.map((r) => r.key));
        assert.deepEqual(keys.map((k) => k[0]).sort(), [...want].sort(), p.id);
        for (const [k, control] of keys) assert.ok(control, `${p.id}: ${k} has nothing to press`);
      }
      assert.deepEqual(seen.errors, []);
    } finally {
      await page.close();
    }
  });
});

const FIVE = [
  { color: '#ff6000', width: '24 px' },
  { color: '#000000', width: '6 px' },
  { color: '#ffb000', width: '18 px' },
  { color: '#000000', width: '6 px' },
  { color: '#7000ff', width: '12 px' },
];

test('a five-band look is edited from end to end on a phone', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'bands', target: 'porch', params: { bands: FIVE, speed: '0.1 m/s' } });
  const bands = async () => (await layer(id)).params.bands;
  const page = await browser.newPage(PHONE);
  const seen = watch(page);
  try {
    await page.goto(`${gs.url}/v2/look/${id}/more`);
    await page.getByRole('button', { name: /^Bands/ }).click();
    await page.getByText('5 bands, left to right').waitFor();
    assert.match(new URL(page.url()).search, /name=bands/);
    assert.equal(await page.locator('main h1').innerText(), 'Bands');

    // A tap on the strip chooses a band and opens its row.
    await page.locator('[data-band="2"]').tap();
    await page.getByText('Band 3 of 5').waitFor();

    // The stepper: this band only, so the repeat grows.
    await page.getByRole('button', { name: /^One more/ }).tap();
    await until(async () => (await bands())[2].width === '19 px', 'band 3 is 19 lights');
    await page.getByText('67 lights', { exact: false }).first().waitFor();

    // A handle, by its keys: the edge moves, the repeat stays.
    const right = page.getByRole('slider', { name: 'Right edge of band 3' });
    await right.focus();
    await page.keyboard.press('ArrowRight');
    await until(async () => {
      const b = await bands();
      return b[2].width === '20 px' && b[3].width === '5 px';
    }, 'the edge moved one light');

    // Move right: the band trades places with its neighbor.
    await page.getByRole('button', { name: /Move .* right/ }).tap();
    await until(async () => (await bands()).map((b) => b.color).join() === '#ff6000,#000000,#000000,#ffb000,#7000ff', 'moved right');

    // Change color opens Color for that band; a swatch recolors it on the house.
    await page.getByRole('button', { name: 'Change color' }).tap();
    await page.locator('main h1', { hasText: 'Color' }).waitFor();
    await page.getByRole('radio', { name: 'Green' }).tap();
    await until(async () => (await bands())[3].color === '#00ff40', 'recolored green');
    await page.getByRole('button', { name: 'Close' }).tap();
    await page.getByText('5 bands, left to right').waitFor();

    // Remove, then Add a band: after the open one, like it.
    await page.locator('[data-band="0"]').tap();
    await page.getByText('Band 1 of 5').waitFor();
    await page.getByRole('button', { name: 'Remove' }).tap();
    await until(async () => (await bands()).length === 4, 'four bands');
    await page.getByRole('button', { name: 'Add a band' }).tap();
    await until(async () => (await bands()).length === 5, 'five bands again');
    assert.deepEqual(seen.errors, []);
  } finally {
    await page.close();
  }
});

/** watchSocket opens a socket as a screen does and keeps the newest state and frames over a place. */
async function watchSocket(place) {
  const s = await api('POST', '/api/ui/v1/sessions', { device: 'test', name: 'Reader' });
  const ws = new WebSocket(`${gs.url.replace('http', 'ws')}/api/ui/v1/ws?session=${s.session}`);
  ws.binaryType = 'arraybuffer';
  const got = { house: null, frames: 0, rgb: null };
  ws.onmessage = (m) => {
    if (typeof m.data === 'string') {
      const msg = JSON.parse(m.data);
      if (msg.type === 'state' && msg.topics?.house) got.house = msg.topics.house;
      return;
    }
    ws.send(JSON.stringify({ type: 'ack', frame: new DataView(m.data).getUint32(4, true) }));
    got.frames++;
    got.rgb = new Uint8Array(m.data, 16);
  };
  await new Promise((ok, fail) => {
    ws.onopen = ok;
    ws.onerror = fail;
  });
  ws.send(JSON.stringify({ type: 'watch', topics: ['house'], frames: { fps: 20, show: 'house', areas: [place] } }));
  return {
    got,
    /** red is the mean red of the first frame a new socket is sent (an identical frame is never resent, so a still look sends one). */
    async red() {
      const fresh = await watchSocket(place);
      try {
        await until(() => fresh.got.frames >= 1, 'a frame arrives');
        let sum = 0;
        for (let i = 0; i < fresh.got.rgb.length; i += 3) sum += fresh.got.rgb[i];
        return sum / (fresh.got.rgb.length / 3);
      } finally {
        fresh.close();
      }
    },
    close: () => ws.close(),
  };
}

const ROW = { off: 'Off', over: 'Mixes with it', add: 'Adds its light', max: 'Keeps the brighter', multiply: 'Tints it' };
const MODE = { off: 'off', over: 'mixes', add: 'adds', max: 'brighter', multiply: 'tints' };

test('See-through: each row writes what it says, and the house, its row and the frame agree', { skip }, async (t) => {
  for (const [kind, top] of [
    ['a solid pattern', { effect: 'solid', params: { color: '#00ff00' } }],
    ['Sparkle', { effect: 'sparkle', params: { color: '#00ff00', density: '20 /m/s', lifetime: '100 ms', decay: '0 ms' } }],
  ]) {
    await t.test(kind, async () => {
      await clear();
      await put({ effect: 'solid', target: 'porch', params: { color: '#ff0000' } });
      const { id } = await put({ ...top, target: 'porch' });
      const params = async () => (await layer(id)).params;
      const sock = await watchSocket('porch');
      const list = await browser.newPage(PHONE);
      const more = await browser.newPage(PHONE);
      const seen = [watch(list), watch(more)];
      try {
        await more.goto(`${gs.url}/v2/look/${id}/more`);
        const row = more.getByRole('button', { name: /^See-through/ });
        await row.waitFor();
        await list.goto(`${gs.url}/v2/look/${id}/setting?name=see-through`);
        // As put on (over, full strength): a solid paints every light, so it reads Off; Sparkle leaves gaps, so it mixes.
        const first = kind === 'Sparkle' ? 'over' : 'off';
        await list.getByRole('radio', { name: new RegExp('^' + ROW[first]), checked: true }).waitFor();
        let from = first;
        for (const r of ['over', 'add', 'max', 'multiply', 'off']) {
          if (r === from) continue;
          await list.getByRole('radio', { name: new RegExp('^' + ROW[r]) }).tap();
          const want = r === 'off' ? { blend: 'replace', opacity: 1 } : { blend: r, opacity: from === 'off' ? (r === 'over' ? 0.5 : 1) : (await params()).opacity };
          await until(async () => {
            const p = await params();
            return p.blend === want.blend && Math.abs(p.opacity - want.opacity) < 0.01;
          }, `${ROW[r]} writes ${JSON.stringify(want)}`);
          // The house topic reads it as the row chosen, and so does More settings' row.
          await until(() => sock.got.house?.looks?.find((l) => l.id === id)?.see_through?.mode === MODE[r], `the house reads ${MODE[r]}`);
          await until(async () => /Off$/.test((await row.innerText()).trim()) === (r === 'off'), `More settings reads ${r === 'off' ? 'Off' : 'On'}`);
          // The frame: after Off nothing underneath shows; mixing, adding or keeping the brighter shows the red.
          // The change reaches the frames a frame or two after the house has it, so the check waits for it.
          if (r === 'off') await until(async () => (await sock.red()) < 8, `${kind}, Off: nothing underneath shows`, 3000);
          else if (r !== 'multiply') await until(async () => (await sock.red()) > 20, `${kind}, ${ROW[r]}: the red underneath shows`, 3000);
          from = r;
        }
        for (const s of seen) assert.deepEqual(s.errors, []);
      } finally {
        sock.close();
        await list.close();
        await more.close();
      }
    });
  }
});

test('/kit: the wheel, the dial, a band handle, the palette list and See-through, by keyboard alone', { skip }, async () => {
  const page = await browser.newPage(PHONE);
  const seen = watch(page);
  try {
    await page.goto(`${gs.url}/v2/kit`);
    const color = page.locator('section[aria-labelledby="kit-color"]');
    // The wheel is one stop: left and right go around, up and down go out and in, spoken as the color's name.
    const wheel = color.getByRole('slider', { name: 'Color wheel' }).first();
    await wheel.focus();
    assert.equal(await wheel.getAttribute('aria-valuetext'), 'Red');
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
    assert.equal(await wheel.getAttribute('aria-valuetext'), 'Orange');
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown');
    assert.equal(await wheel.getAttribute('aria-valuetext'), 'Orange, a little pale');
    await color.getByText('Orange, a little pale + 10% warm white').waitFor();
    // The palette list: the arrows move among the rows; a star is its own stop after them.
    const rows = color.getByRole('radiogroup', { name: 'Palette', exact: true });
    await rows.getByRole('radio', { name: 'Rainbow' }).focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Space');
    assert.equal(await rows.getByRole('radio', { name: 'Autumn' }).getAttribute('aria-checked'), 'true');
    const star = color.getByRole('button', { name: 'Favorite: Autumn' }).first();
    await star.focus();
    await page.keyboard.press('Enter');
    assert.equal(await star.getAttribute('aria-pressed'), 'true');
    // The dial: the arrows step by a degree.
    const dial = page.getByRole('slider', { name: 'Direction', exact: true });
    await dial.focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await dial.getAttribute('aria-valuenow'), '41');
    // A band handle: the arrows move its edge a light at a time.
    const bands = page.locator('section[aria-labelledby="kit-bands"]');
    await bands.getByRole('button', { name: /^Orange/ }).first().focus();
    await page.keyboard.press('Enter');
    const right = bands.getByRole('slider', { name: 'Right edge of band 1' }).first();
    await right.focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await right.getAttribute('aria-valuenow'), '25');
    // See-through: the arrows choose; Off hides the slider.
    const see = page.locator('section[aria-labelledby="kit-see-through"]');
    await see.getByRole('radio', { name: /^Mixes with it/ }).first().focus();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Space');
    await see.getByTestId('see-through-written').getByText('Writes blend replace, opacity 1').waitFor();
    assert.deepEqual(seen.errors, []);
  } finally {
    await page.close();
  }
});

test('lights are the renderer\'s: 60 lights typed on Porch, of mixed pitches, is what the engine reads as 60 (review 1, M6)', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'solid', target: 'porch', params: { color: '#ffffff' } });
  const sock = await watchSocket('porch');
  const pitch = await until(() => sock.got.house?.looks?.find((l) => l.id === id)?.pitch, 'the house says its pitch');
  sock.close();
  assert.equal(pitch, 1 / 96, "Porch's longest strips are 96 a meter");
  const page = await browser.newPage(PHONE);
  try {
    await page.goto(`${gs.url}/v2/look/${id}/more`);
    const offset = page.locator('[data-setting="offset"]');
    await offset.getByRole('radio', { name: /lights$/ }).tap();
    await offset.getByRole('button', { name: 'Type it in lights' }).tap();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('60');
    await page.keyboard.press('Enter');
    await until(async () => (await layer(id)).params.offset !== undefined, 'the offset is written');
    const written = (await layer(id)).params.offset;
    const m = /^([\d.]+) (m|px)/.exec(written);
    const meters = m[2] === 'px' ? Number(m[1]) * pitch : Number(m[1]);
    assert.ok(Math.abs(meters - 60 * pitch) < 1e-3, `wrote ${written}: ${meters} m, want ${60 * pitch} m (60 lights at the engine's pitch)`);
    await offset.getByText('60 lights', { exact: false }).first().waitFor();
  } finally {
    await page.close();
  }
});

test('a site document that cannot be read says so, with Try again, and the screen comes when it is back (review 1, S2)', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'solid', target: 'porch', params: { color: '#ffffff' } });
  const page = await browser.newPage(PHONE);
  try {
    await page.route('**/api/ui/v1/site*', (r) => r.fulfill({ status: 503, body: 'down' }));
    await page.goto(`${gs.url}/v2/look/${id}/more`);
    await page.getByText("The house's settings could not be read").waitFor({ timeout: 5000 });
    await page.unroute('**/api/ui/v1/site*');
    await page.getByRole('button', { name: 'Try again' }).tap();
    await page.locator('[data-setting="offset"]').waitFor({ timeout: 5000 });
  } finally {
    await page.close();
  }
});

test('one undo takes back the whole settings visit, across More settings and the screens it opens (review 1, M3)', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'solid', target: 'porch', params: { color: '#ff0000', brightness: 0.5 } });
  const page = await browser.newPage(PHONE);
  try {
    await page.goto(`${gs.url}/v2/look/${id}/more`);
    const strip = page.getByRole('slider', { name: 'Brightness' });
    await strip.focus();
    await page.keyboard.press('ArrowRight');
    await until(async () => (await layer(id)).params.brightness === 0.51, 'brightness 51%');
    await page.getByRole('button', { name: /^Color/ }).tap();
    await page.locator('main h1', { hasText: 'Color' }).waitFor();
    await page.getByRole('radio', { name: 'Green' }).tap();
    await until(async () => (await layer(id)).params.color === '#00ff40', 'green');
    await page.getByRole('button', { name: 'Close' }).tap();
    await page.locator('main h1', { hasText: 'More settings' }).waitFor();
    const undo = await page.evaluate(() => window.glowstack.send('undo', {}));
    assert.equal(undo.kind, 'done', JSON.stringify(undo));
    const p = await until(async () => {
      const q = (await layer(id)).params;
      return q.color === '#ff0000' && q.brightness === 0.5 && q;
    }, 'one undo restores the color and the brightness');
    assert.deepEqual([p.color, p.brightness], ['#ff0000', 0.5]);
    // A new visit is a new step: leave, come back, change, undo: only that.
    await page.goto(`${gs.url}/v2/`);
    await page.goto(`${gs.url}/v2/look/${id}/more`);
    await page.getByRole('slider', { name: 'Brightness' }).focus();
    await page.keyboard.press('ArrowLeft');
    await until(async () => (await layer(id)).params.brightness === 0.49, 'brightness 49%');
    assert.equal((await page.evaluate(() => window.glowstack.send('undo', {}))).kind, 'done');
    await until(async () => (await layer(id)).params.brightness === 0.5, 'back to 50%');
  } finally {
    await page.close();
  }
});
