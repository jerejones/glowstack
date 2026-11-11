// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// WP5 review 3: when a gesture ends, by any route, nothing from it
// survives. Its three reproductions, each as the reviewer made it:
//
//   M1  a band handle dragged, the link lost, released; the bands restored
//       from elsewhere while the link is down; the link back; one key on
//       the handle is sent
//   M2  a Seed typed, its change refused, Tab out: the field shows the
//       server's seed
//   M3  Bursts dragged, the pointer capture lost, released outside; a
//       change from elsewhere shows, and the next key sends from it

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
/** waitEqual waits until read() gives want, and says what it last gave if it never does. */
async function waitEqual(read, want, what, ms = 4000) {
  await until(async () => {
    const got = await read();
    return got === want ? true : { got, want };
  }, what, ms);
}
function changes(page) {
  const out = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/do/look.change')) out.push(JSON.parse(r.postData() ?? '{}').settings ?? {});
  });
  return out;
}
async function open(path) {
  const ctx = await browser.newContext(PHONE);
  const link = await socketSwitch(ctx);
  const page = await ctx.newPage();
  const sent = changes(page);
  await page.goto(`${gs.url}/v2/${path}`);
  const lose = async () => {
    await link.down();
    await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'false');
  };
  const back = async () => {
    link.up();
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true');
  };
  return { ctx, page, sent, lose, back };
}

const FIVE = [
  { color: '#ff6000', width: '24 px' },
  { color: '#000000', width: '6 px' },
  { color: '#ffb000', width: '18 px' },
  { color: '#000000', width: '6 px' },
  { color: '#7000ff', width: '12 px' },
];
const widths = async (id) => (await params(id)).bands.map((b) => b.width).join();

test('M1: a handle drag cut by the lost link, the bands restored elsewhere meanwhile, then one key: the key is sent', { skip }, async () => {
  await clear();
  const { id } = await api('POST', '/api/v1/layers', { effect: 'bands', target: 'porch', params: { bands: FIVE } });
  const { ctx, page, sent, lose, back } = await open(`look/${id}/setting?name=bands`);
  try {
    await page.locator('[data-band="0"]').click();
    const handle = page.getByRole('slider', { name: 'Right edge of band 1' });
    const b = await handle.boundingBox();
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    const box = await page.locator('[data-band="0"]').boundingBox();
    const per = box.width / 24;
    await page.mouse.move(x + per * 1.2, y, { steps: 4 });
    await waitEqual(async () => await widths(id), '25 px,5 px,18 px,6 px,12 px', 'dragged one light');
    await lose();
    await page.mouse.up();
    await elsewhere(id, { bands: FIVE });
    await back();
    await waitEqual(async () => await handle.getAttribute('aria-valuenow'), '24', 'shows 24 from elsewhere');
    const before = sent.length;
    await handle.focus();
    await page.keyboard.press('ArrowRight');
    await until(() => sent.length > before || { sent: sent.length, before }, 'the key is sent');
    await waitEqual(async () => await widths(id), '25 px,5 px,18 px,6 px,12 px', 'and the house has it');
  } finally {
    await ctx.close();
  }
});

test('M2: a Seed typed and refused shows the server seed once the typing ends; a fresh edit is sent', { skip }, async () => {
  await clear();
  const { id } = await api('POST', '/api/v1/layers', { effect: 'sparkle', target: 'porch', params: { seed: 1234 } });
  const { ctx, page, sent } = await open(`look/${id}/more`);
  try {
    const seed = page.getByRole('textbox', { name: 'Seed' });
    await seed.waitFor();
    await page.route('**/do/look.change', (r) => r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'busy', text: 'Another change to this look is still being made.' } }) }));
    await seed.fill('');
    await seed.pressSequentially('5678');
    await page.keyboard.press('Tab');
    await page.waitForTimeout(400);
    await page.unroute('**/do/look.change');
    assert.equal(await seed.inputValue(), '1234', 'the server seed shows once the typing ended');
    assert.equal((await params(id)).seed, 1234);
    await elsewhere(id, { seed: 4321 });
    await waitEqual(async () => await seed.inputValue(), '4321', 'a change from elsewhere shows');
    const before = sent.length;
    await seed.fill('');
    await seed.pressSequentially('777');
    await page.keyboard.press('Tab');
    await waitEqual(async () => (await params(id)).seed, 777, 'a fresh edit is sent');
    assert.ok(sent.length > before);
    await waitEqual(async () => await seed.inputValue(), '777', 'and shows');
  } finally {
    await ctx.close();
  }
});

test('M3: Bursts dragged, its pointer capture lost and released outside: the server value shows, and the next key sends from it', { skip }, async () => {
  await clear();
  const { id } = await api('POST', '/api/v1/layers', { effect: 'burst', target: 'porch', params: { rate: '0.5 /s' } });
  const { ctx, page, sent } = await open(`look/${id}/more`);
  try {
    const bursts = page.getByRole('slider', { name: 'Bursts' });
    await bursts.scrollIntoViewIfNeeded();
    const b = await bursts.boundingBox();
    const y = b.y + b.height / 2;
    await page.mouse.move(b.x + b.width * 0.2, y);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.8, y, { steps: 5 });
    // The capture lost, as Chrome does when something else takes it; then the release, outside.
    await page.evaluate(() => {
      for (const e of document.querySelectorAll('*')) if (e.hasPointerCapture?.(1)) e.releasePointerCapture(1);
    });
    await page.mouse.move(5, 5, { steps: 3 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    assert.deepEqual(sent.filter((s) => 'rate' in s), [], 'an abandoned release-only drag sends nothing');
    await elsewhere(id, { rate: '0.7 /s' });
    await waitEqual(async () => await bursts.inputValue(), '0.7', 'the change from elsewhere shows');
    await bursts.focus();
    await page.keyboard.press('ArrowRight');
    await waitEqual(async () => (await params(id)).rate, '0.75 /s', 'the next key sends from what is shown: 0.75');
  } finally {
    await ctx.close();
  }
});
