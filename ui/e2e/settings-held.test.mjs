// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The one rule for what a setting control shows (WP5 review 2): the
// server's value, except while its own gesture is in progress. When the
// gesture ends (sent, cancelled or refused) it shows the server's value
// again at once; a change from elsewhere always shows unless a gesture is
// in progress on that very control.
//
// A walk over each kind of setting control on the phone's live screens:
// start a gesture, end it by each route, change the value from elsewhere
// during and after, and compare what is shown with the server's state.
// The large fictional site, fresh; looks put on through /api/v1.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chrome, playwright, socketSwitch, startGlowstack } from './harness.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';
const PHONE = { viewport: { width: 390, height: 844 } };

let gs, browser;
before(async () => {
  if (skip) return;
  gs = await startGlowstack();
  browser = await chrome(pw);
});
after(async () => {
  await browser?.close();
  await gs?.stop();
});

const api = async (method, path, body) => {
  const r = await fetch(gs.url + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${t}`);
  return t ? JSON.parse(t) : {};
};
const params = async (id) => (await api('GET', '/api/v1/layers')).layers.find((l) => l.id === id).params;
/** elsewhere changes a look's settings as another source would. */
const elsewhere = (id, p) => api('PATCH', `/api/v1/layers/${id}`, { params: p });
const clear = async () => {
  for (const l of (await api('GET', '/api/v1/layers')).layers) await api('DELETE', `/api/v1/layers/${l.id}`);
};

async function until(fn, what, ms = 4000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last === true) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`${what} (last: ${JSON.stringify(last)})`);
}

/** shows waits until a reading of the screen equals what the server's value says it should be. */
async function shows(read, want, what) {
  await until(async () => {
    const [got, w] = [await read(), await want()];
    return got === w ? true : { shown: got, server: w };
  }, what);
}

const num = (s) => Number(/-?[\d.]+/.exec(String(s))?.[0]);

async function open(path) {
  const ctx = await browser.newContext(PHONE);
  const link = await socketSwitch(ctx);
  const page = await ctx.newPage();
  await page.goto(`${gs.url}/v2/${path}`);
  return { ctx, page, link };
}

/** A mouse gesture on a range: press at `from`, move to `to`; it returns the release. */
async function hold(page, slider, from, to) {
  const b = await slider.boundingBox();
  const y = b.y + b.height / 2;
  await page.mouse.move(b.x + b.width * from, y);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * to, y, { steps: 5 });
  await page.waitForTimeout(250); // the last move acknowledged before the release (review 2, R1, first case)
  return () => page.mouse.up();
}

async function lose(page, link) {
  await link.down();
  await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'false');
}
async function back(page, link) {
  link.up();
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true');
}

/**
 * The slider kinds on More settings: how to find each, read what it shows,
 * and say the server's value in the same terms.
 */
const SLIDERS = [
  // Brightness is Adjust's (WP6), named for the look there.
  { name: 'Brightness', label: /^Brightness of/, look: { effect: 'solid', params: { color: '#ff0000', brightness: 0.5 } }, read: (s) => s.inputValue().then(Number), server: (p) => Math.round((p.brightness ?? 1) * 100), other: { brightness: 0.2 } },
  { name: 'Speed', look: { effect: 'chase', params: { speed: '0.2 m/s' } }, read: (s) => s.inputValue().then(Number), server: (p) => num(p.speed), other: { speed: '-0.3 m/s' } },
  { name: 'Width', look: { effect: 'chase', params: { width: '0.5 m' } }, read: (s) => s.inputValue().then(Number), server: (p) => num(p.width), other: { width: '1.5 m' } },
  { name: 'Bursts', release: true, look: { effect: 'burst', params: { rate: '1.95 /s' } }, read: (s) => s.inputValue().then(Number), server: (p) => num(p.rate), other: { rate: '0.5 /s' } },
];

for (const k of SLIDERS) {
  test(`${k.name}: shows the server's value except during its own gesture, by every route (review 2, R1, R3)`, { skip }, async () => {
    await clear();
    const { id } = await api('POST', '/api/v1/layers', { ...k.look, target: 'porch' });
    // A look's main settings and its brightness are on Adjust (WP6); the rest on More settings.
    const { ctx, page, link } = await open(`look/${id}`);
    try {
      const slider = k.label ? page.getByRole('slider', { name: k.label }) : page.getByRole('slider', { name: k.name, exact: true });
      await page.getByRole('slider', { name: /^Brightness of/ }).waitFor();
      await page.waitForTimeout(300);
      if ((await slider.count()) === 0) await page.goto(`${gs.url}/v2/look/${id}/more`);
      await slider.scrollIntoViewIfNeeded();
      const server = async () => k.server(await params(id));
      const read = () => k.read(slider);
      await shows(read, server, `${k.name}: the server's value at first`);

      // Sent: a drag, the last move acknowledged, released; then a change from elsewhere shows.
      let release = await hold(page, slider, 0.5, 0.8);
      const during = await read();
      await elsewhere(id, k.other);
      await page.waitForTimeout(300);
      assert.equal(await read(), during, `${k.name}: during its own gesture, the gesture's value`);
      await release();
      await page.waitForTimeout(300);
      await shows(read, server, `${k.name}: let go, the server's value`);
      await elsewhere(id, k.other);
      await shows(read, server, `${k.name}: after the gesture, a change from elsewhere shows`);

      // Refused: the end comes back refused; the server's value shows, and the next press is sent.
      await page.route('**/do/look.change', (r) => r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'busy', text: 'Another change to this look is still being made.' } }) }));
      release = await hold(page, slider, 0.5, 0.3);
      await release();
      await page.waitForTimeout(500);
      await page.unroute('**/do/look.change');
      await shows(read, server, `${k.name}: refused, the server's value`);

      // Cancelled by the link: held, the link lost, released, the link back. Nothing was sent; the server's value shows.
      release = await hold(page, slider, 0.5, 0.9);
      await lose(page, link);
      await release();
      await back(page, link);
      await page.waitForTimeout(300);
      await shows(read, server, `${k.name}: a gesture the lost link cancelled shows the server's value after it is back`);
      await elsewhere(id, k.other);
      await shows(read, server, `${k.name}: and a later change from elsewhere`);

      // The next gesture after all that is sent.
      const before = await server();
      await slider.focus();
      await page.keyboard.press(k.name === 'Speed' ? 'ArrowLeft' : 'ArrowRight');
      await until(async () => (await server()) !== before, `${k.name}: a key after it all is sent`);
      await shows(read, server, `${k.name}: and shows`);
    } finally {
      await ctx.close();
    }
  });
}

test('Color: a swatch shows the server; a change from elsewhere shows; pressing the same swatch again is sent (review 2, R1)', { skip }, async () => {
  await clear();
  const { id } = await api('POST', '/api/v1/layers', { effect: 'solid', target: 'porch', params: { color: '#ff0000' } });
  const { ctx, page } = await open(`look/${id}/setting?name=color`);
  try {
    const checked = () => page.getByRole('radio', { checked: true }).first().getAttribute('aria-label').catch(() => null);
    await page.getByRole('radio', { name: 'Green' }).click();
    await until(async () => (await params(id)).color === '#00ff40' || (await params(id)).color, 'green');
    await elsewhere(id, { color: '#0080ff' });
    await shows(checked, async () => 'Blue', 'a change from elsewhere shows');
    await elsewhere(id, { color: '#ff0000' });
    await shows(checked, async () => 'Red', 'and another');
    await page.getByRole('radio', { name: 'Green' }).click();
    await until(async () => (await params(id)).color === '#00ff40' ? true : (await params(id)).color, 'green again is sent');
    // Warm white: a drag, a change from elsewhere after it shows.
    const warm = page.getByRole('slider', { name: 'Warm white' });
    await warm.scrollIntoViewIfNeeded();
    const release = await hold(page, warm, 0.1, 0.6);
    await release();
    await elsewhere(id, { color: '#00ff40/33' });
    await shows(() => warm.inputValue().then(Number), async () => 20, 'warm white shows the server after its gesture');
  } finally {
    await ctx.close();
  }
});

test('Bands: a handle shows the server after its gesture; a change from elsewhere shows (review 2, R1)', { skip }, async () => {
  await clear();
  const FIVE = [
    { color: '#ff6000', width: '24 px' },
    { color: '#000000', width: '6 px' },
    { color: '#ffb000', width: '18 px' },
    { color: '#000000', width: '6 px' },
    { color: '#7000ff', width: '12 px' },
  ];
  const { id } = await api('POST', '/api/v1/layers', { effect: 'bands', target: 'porch', params: { bands: FIVE } });
  const { ctx, page } = await open(`look/${id}/setting?name=bands`);
  try {
    await page.getByRole('button', { name: /^Amber/ }).click();
    const handle = page.getByRole('slider', { name: 'Right edge of band 3' });
    await handle.focus();
    await page.keyboard.press('ArrowRight');
    await until(async () => (await params(id)).bands[2].width === '19 px' || (await params(id)).bands[2].width, '19 lights');
    await elsewhere(id, { bands: FIVE.map((b, i) => (i === 2 ? { ...b, width: '10 px' } : b)) });
    await shows(() => handle.getAttribute('aria-valuenow').then(Number), async () => 10, 'the band shows its width from elsewhere');
  } finally {
    await ctx.close();
  }
});

test('See-through: after an amount step, a blend from elsewhere shows and the next step keeps it (review 2, R1)', { skip }, async () => {
  await clear();
  await api('POST', '/api/v1/layers', { effect: 'solid', target: 'porch', params: { color: '#ff0000' } });
  const { id } = await api('POST', '/api/v1/layers', { effect: 'solid', target: 'porch', params: { color: '#00ff00', blend: 'add', opacity: 0.7 } });
  const { ctx, page } = await open(`look/${id}/setting?name=see-through`);
  try {
    const amount = page.getByRole('slider', { name: 'This look' });
    await amount.focus();
    await page.keyboard.press('ArrowLeft');
    await until(async () => (await params(id)).opacity === 0.69 || (await params(id)).opacity, 'add at 69%');
    await page.waitForTimeout(300);
    await elsewhere(id, { blend: 'max', opacity: 0.4 });
    await page.getByRole('radio', { name: /^Keeps the brighter/, checked: true }).waitFor({ timeout: 4000 });
    await shows(() => amount.inputValue().then(Number), async () => 40, 'the amount from elsewhere');
    await amount.focus();
    await page.keyboard.press('ArrowLeft');
    await until(async () => {
      const p = await params(id);
      return p.blend === 'max' && p.opacity === 0.39 ? true : p;
    }, 'the next step keeps the blend from elsewhere');
  } finally {
    await ctx.close();
  }
});

test('See-through, open: Off, then replace at half strength from elsewhere reads Mixes with it with its amount; back to full reads Off (review 2, R4)', { skip }, async () => {
  await clear();
  await api('POST', '/api/v1/layers', { effect: 'solid', target: 'porch', params: { color: '#ff0000' } });
  const { id } = await api('POST', '/api/v1/layers', { effect: 'solid', target: 'porch', params: { color: '#00ff00', blend: 'replace', opacity: 1 } });
  const { ctx, page } = await open(`look/${id}/setting?name=see-through`);
  try {
    await page.getByRole('radio', { name: /^Off/, checked: true }).waitFor();
    await elsewhere(id, { opacity: 0.5 });
    await page.getByRole('radio', { name: /^Mixes with it/, checked: true }).waitFor({ timeout: 4000 });
    await shows(() => page.getByRole('slider', { name: 'This look' }).inputValue().then(Number), async () => 50, 'its amount');
    await elsewhere(id, { opacity: 1 });
    await page.getByRole('radio', { name: /^Off/, checked: true }).waitFor({ timeout: 4000 });
  } finally {
    await ctx.close();
  }
});
