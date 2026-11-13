// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What Vite reads for the app's build, as Vite itself resolves it for a
// build, printed as JSON: run by buildDigestOf (digest.mjs) in a process
// of its own, started with the environment the step started with
// (START_ENV), so the config is evaluated, and the env files loaded and
// expanded, in that environment and not in whatever the step's own
// process holds by then.
//
//   node buildenv.mjs UI MODE
//
// It asks Vite's resolveConfig with the build's command, default mode and
// default NODE_ENV (production, as vite build's resolveConfigToBuild does),
// not a piece of it: Vite sets NODE_ENV before it evaluates the config, so
// a config that branches on it is evaluated on the build's branch (review
// 3, finding 3: loadConfigFromFile alone evaluated the other one).
//
// Prints, on file descriptor 3 (so a plugin's own output cannot spoil it),
// { root, envDir, prefixes, dependencies, env, nodeEnv, userNodeEnv,
// configReads, configListed }: env is the resolved config's env, the
// variables the page is given after Vite's dotenv expansion (VITE_TITLE=
// ${BUILD_KIND} is there with BUILD_KIND's value); nodeEnv the NODE_ENV the
// build runs in; userNodeEnv the NODE_ENV an env file sets; configReads,
// every variable asked for while the config was evaluated and its plugins'
// config hooks ran, however it was asked (a name, loadEnv); configListed,
// whether the environment was listed then (all of it counts). Vite's own
// loadEnv, which lists the environment for the prefixes, runs after those
// hooks and is not counted: its result is env. Once the result is written
// it exits: a plugin that leaves a handle open (an interval set in its
// configResolved) would otherwise keep it alive for ever (review 4,
// finding 8). A process that ends without writing it is a failure the
// caller names (viteRead).
import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { vite } from './frontend.mjs';

const [ui, mode] = process.argv.slice(2);
const v = await vite();
// What evaluating the config reads of the environment, however it reads it (by name, through a
// function such as loadEnv(mode, dir, ''), or by listing it): each name asked for, and whether the
// environment was listed, which makes all of it the build's input. Recorded until the last config
// hook (the one below, last of all), before Vite reads the environment for itself.
const real = process.env;
const names = new Set();
let listed = false;
let recording = true;
process.env = new Proxy(real, {
  get: (t, k) => { if (recording && typeof k === 'string') names.add(k); return Reflect.get(t, k); },
  has: (t, k) => { if (recording && typeof k === 'string') names.add(k); return Reflect.has(t, k); },
  getOwnPropertyDescriptor: (t, k) => { if (recording && typeof k === 'string') names.add(k); return Reflect.getOwnPropertyDescriptor(t, k); },
  ownKeys: (t) => { if (recording) listed = true; return Reflect.ownKeys(t); },
});
const stop = { name: 'glowstack-buildenv-stop', enforce: 'post', config: { order: 'post', handler: () => { recording = false; } } };
let cfg;
try {
  cfg = await v.resolveConfig({ root: ui, configFile: join(ui, 'vite.config.ts'), mode, logLevel: 'silent', plugins: [stop] }, 'build', 'production', 'production');
} finally {
  process.env = real;
}
if (recording) throw new Error('the last config hook did not run');
const result = createWriteStream(null, { fd: 3 });
result.end(JSON.stringify({
  root: cfg.root,
  envDir: cfg.envDir === false ? null : cfg.envDir,
  prefixes: [cfg.envPrefix ?? 'VITE_'].flat(), // the resolved config keeps the user's value; VITE_ is Vite's default
  dependencies: [...cfg.configFileDependencies].sort(),
  env: cfg.env,
  nodeEnv: process.env.NODE_ENV ?? null,
  userNodeEnv: process.env.VITE_USER_NODE_ENV ?? null,
  configReads: [...names].sort(),
  configListed: listed,
}), () => process.exit(0));
