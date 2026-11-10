// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Boot: pin the page to its mount, start the router and the connection,
// and draw the app (app/App.tsx picks the shell). The session and the
// socket arrive with slice F3b, in place of watchServer (api/connection.ts).
import './styles/tokens.css';
import './styles/fonts.css';
import './styles/base.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { apiURL, pageAPIBase } from './api/base.ts';
import { watchServer } from './api/connection.ts';
import { App } from './app/App.tsx';
import { startRouter } from './app/router.ts';

startRouter(document);
watchServer(apiURL(pageAPIBase(document), 'server'));

const root = document.getElementById('root');
if (!root) throw new Error('index.html has no #root');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
