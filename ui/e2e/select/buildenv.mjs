// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What Vite reads for the app's build, as Vite itself reads it, printed as
// JSON: run by buildDigestOf (digest.mjs) in a process of its own, started
// with the environment the step started with (START_ENV), so the config is
// evaluated, and the env files loaded and expanded, in that environment
// and not in whatever the step's own process holds by then.
//
//   node buildenv.mjs UI MODE
//
// Prints { root, envDir, prefixes, dependencies, env, userNodeEnv }: env is
// loadEnv's result, the variables the page is given, after Vite's dotenv
// expansion (VITE_TITLE=${BUILD_KIND} is there with BUILD_KIND's value);
// userNodeEnv is the NODE_ENV an env file sets, which the build then runs in.
import { join, resolve } from 'node:path';
import { vite } from './frontend.mjs';

const [ui, mode] = process.argv.slice(2);
const v = await vite();
const loaded = await v.loadConfigFromFile({ command: 'build', mode, isSsrBuild: false, isPreview: false }, join(ui, 'vite.config.ts'), ui, 'silent');
if (!loaded) throw new Error('no config');
const cfg = loaded.config;
const root = resolve(ui, cfg.root ?? '.');
const envDir = cfg.envDir === false ? null : resolve(root, cfg.envDir ?? '.');
const prefixes = [cfg.envPrefix ?? 'VITE_'].flat();
const env = envDir ? v.loadEnv(mode, envDir, prefixes) : {};
process.stdout.write(JSON.stringify({ root, envDir, prefixes, dependencies: [...loaded.dependencies].sort(), env, userNodeEnv: process.env.VITE_USER_NODE_ENV ?? null }));
