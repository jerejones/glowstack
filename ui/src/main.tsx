// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Boot. For now this only proves the page and the API reach each other
// through relative URLs: it asks the server who it is and says so. At
// /kit it shows the token and type specimen (slice F1b), which the controls
// kit replaces (F6). The session, the socket, the router and the shells come
// in later slices.
import './styles/tokens.css';
import './styles/fonts.css';
import './styles/base.css';
import { lazy, StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { apiURL, pageAPIBase, pagePath } from './api/base.ts';
import type { ServerInfo } from './api/types.gen.ts';
import styles from './main.module.css';
import text from './styles/type.module.css';

const Specimen = lazy(() => import('./styles/Specimen.tsx'));

type Load = { kind: 'loading' } | { kind: 'ready'; info: ServerInfo } | { kind: 'failed'; text: string };

function Scaffold() {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  useEffect(() => {
    const stop = new AbortController();
    fetch(apiURL(pageAPIBase(document), 'server'), { signal: stop.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`The server answered ${res.status}.`);
        return res.json() as Promise<ServerInfo>;
      })
      .then((info) => setLoad({ kind: 'ready', info }))
      .catch((err: unknown) => {
        if (!stop.signal.aborted) setLoad({ kind: 'failed', text: err instanceof Error ? err.message : String(err) });
      });
    return () => stop.abort();
  }, []);

  return (
    <main className={styles.page}>
      <h1 className={text.d1}>Glowstack</h1>
      <p className={text.b}>The new interface is being built. The lights are controlled from the current page for now.</p>
      {load.kind === 'loading' && <p className={text.m} role="status">Asking the server…</p>}
      {load.kind === 'failed' && <p className={`${text.b} ${styles.bad}`} role="alert">Couldn't reach the server. {load.text}</p>}
      {load.kind === 'ready' && (
        <p className={text.m} role="status" data-boot={load.info.boot}>
          Connected to Glowstack {load.info.version}
          {load.info.practice ? ', in practice: nothing is sent to the lights.' : '.'}
        </p>
      )}
    </main>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('index.html has no #root');
createRoot(root).render(
  <StrictMode>
    {pagePath(location.href, document.baseURI) === 'kit' ? (
      <Suspense>
        <Specimen />
      </Suspense>
    ) : (
      <Scaffold />
    )}
  </StrictMode>,
);
