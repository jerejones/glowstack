// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The build writes to internal/httpapi/static/app, which `go build` embeds.
// Every URL in the built page is relative: httpapi rewrites <base href> to
// point back at the mount, so the page works at /, at a deep path and
// behind a proxy under any prefix (docs/architecture.md, F1a.1).
//
// In development (scripts/dev.sh) Vite serves the page at / and passes
// /api/ to the Glowstack named by GLOWSTACK_URL.
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// The dev server has no httpapi in front of it to rewrite <base>, so the
// page would resolve the API against a deep path. Point it at the mount.
const devBase: Plugin = {
  name: 'glowstack-dev-base',
  apply: 'serve',
  transformIndexHtml: (html) => html.replace('<base href="./">', '<base href="/">'),
};

export default defineConfig(({ command }) => ({
  base: command === 'build' ? './' : '/',
  plugins: [react(), devBase],
  build: {
    outDir: '../internal/httpapi/static/app',
    emptyOutDir: true,
    assetsDir: 'assets',
    // three.js is one lazy chunk of about 170 kB gzipped, loaded after first paint (the house).
    chunkSizeWarningLimit: 700,
  },
  server: {
    // ws: the socket goes through too. The Host header is passed unchanged,
    // as httpapi asks of any proxy. Proxy exact /api and /json paths (and their
    // descendants) so reserved backend paths match production 404s instead of
    // falling through to Vite's SPA index.html.
    proxy: { '^/(?:api|json)(?:/|$)': { target: process.env.GLOWSTACK_URL ?? 'http://127.0.0.1:8080', ws: true } },
  },
}));
