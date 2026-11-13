// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// scripts/routes.sh, which the sweep's CLI and shots.sh both start from,
// works on the data shapes a real installation sends (F4c review 1, M1):
// presets with no name, an empty or a duplicate one, ids with spaces,
// slashes and letters outside ASCII, and a site with no show, no saved
// look and nothing on. A stub server answers the four documents it reads,
// with fictional names. Runs without a browser, from scripts/check.sh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import http from 'node:http';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { listRoutes } from '../../tools/routes.ts';

const ROOT = join(import.meta.dirname, '../../..');

async function stub(docs) {
  const server = http.createServer((req, res) => {
    const body = docs[req.url];
    if (!body) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((ok) => server.close(ok)) };
}

const routes = (url, ...args) => promisify(execFile)(join(ROOT, 'scripts/routes.sh'), [url, ...args], { encoding: 'utf8' });

test('routes.sh lists every screen on a site whose presets have no names, odd ids and nothing on', async () => {
  const s = await stub({
    '/api/ui/v1/site': {
      places: [{ id: 'everything', name: 'Everything' }, { id: 'porch/rail', name: 'Porch rail, east' }],
      strips: [{ id: 'porch-rail-ä' }],
    },
    '/api/v1/layers': { layers: [] },
    '/api/v1/presets': { presets: [{ id: 'warm' }, { id: 'warm two', name: '' }, { id: 'dup-a', name: 'Glow' }, { id: 'dup-b', name: 'Glow' }] },
    '/api/v1/effects': { effects: [{ id: 'solid', name: 'Solid' }] },
  });
  try {
    const { stdout } = await routes(s.url);
    const paths = stdout.trim().split('\n');
    assert.deepEqual(paths, await listRoutes(s.url), 'the lister\'s paths, one per line');
    assert.ok(paths.includes('/v2/place/porch%2Frail'));
    assert.ok(paths.includes('/v2/why/strip/porch-rail-%C3%A4'));
    assert.ok(paths.includes('/v2/look/not-on'));
    assert.ok(paths.includes('/v2/shows/no-such-show'));
    assert.ok(paths.includes('/v2/try?look=warm+two&on=porch%2Frail'), 'an unnamed saved look is called by its id');
    const { stdout: csv } = await routes(s.url, '--csv');
    assert.deepEqual(csv.trim().split(','), paths);
  } finally {
    await s.close();
  }
});

test('routes.sh with a server missing a document fails with the document named', async () => {
  const s = await stub({ '/api/ui/v1/site': { places: [], strips: [] } });
  try {
    await assert.rejects(routes(s.url), (e) => /GET \/api\/v1\/\w+ answered 404/.test(e.stderr) && e.code === 1);
  } finally {
    await s.close();
  }
});
