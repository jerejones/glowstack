// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Put on's question (FX2 review 1, M2): Put on puts on everything waiting
// (decision 30), and a person sees all of it before it goes. A press by any
// route (its button, Enter, Ctrl Enter, the command bar's Enter) while no
// list of it is wholly in view (sendsSeen.ts) opens this, the list whole,
// and only its own Put on sends: the try-on it shows, the version Put on
// names, so what it lists is what goes. Cancel sends nothing.

import type { Site, TryOn } from '../api/types.gen.ts';
import { ConfirmDialog } from '../kit/Overlays.tsx';
import { Sends } from './Sends.tsx';
import { WORDS } from './words.ts';

export function SendsAsk({ tryon, site, held, putOnWords, onPutOn, onCancel }: {
  tryon: TryOn;
  site: Site;
  /** Why Put on cannot be pressed now (its one rule, putOnReady), or null. */
  held: string | null;
  /** Put on's own words ("Put on the house"). */
  putOnWords: string;
  onPutOn: () => void;
  onCancel: () => void;
}) {
  return (
    <ConfirmDialog open title={WORDS.sendsAskTitle} confirm={putOnWords} sends held={held} onConfirm={onPutOn} onCancel={onCancel}>
      <div data-sends-ask>
        <Sends tryon={tryon} site={site} />
      </div>
    </ConfirmDialog>
  );
}
