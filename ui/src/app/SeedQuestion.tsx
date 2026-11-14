// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a link to try a look says when a try-on with work in it is open
// here (FX1, D3; useSeed.ts): what the link asks for, that what is shown
// is the try-on already open, and the two ways on, neither losing
// anything. On the phone's try-on screen and in the studio alike.

import type { SeedAsk } from './useSeed.ts';
import { useTopic } from '../api/useTopic.ts';
import { useSite } from './useSite.ts';
import { Button, ButtonRow } from '../kit/Button.tsx';
import { Notice } from '../kit/Notes.tsx';
import { seedAskWords } from './tryWords.ts';
import styles from './SeedQuestion.module.css';

export function SeedQuestion({ ask, trying }: { ask: SeedAsk; trying: readonly string[] }) {
  const library = useTopic('looks');
  const site = useSite();
  const look = library?.looks?.find((l) => l.id === ask.look)?.name ?? (ask.pattern || ask.look);
  const place = ask.on ? (site?.places?.find((p) => p.id === ask.on)?.name ?? ask.on) : null;
  const w = seedAskWords(look, place, trying);
  return (
    <div className={styles.ask} data-seed-ask>
      <Notice tone="cool" live>
        {w.line}
      </Notice>
      <ButtonRow>
        <Button tone="cool" size="sm" changesLights onPress={ask.add}>
          {w.add}
        </Button>
        <Button tone="quiet" size="sm" onPress={ask.keep}>
          {w.keep}
        </Button>
      </ButtonRow>
    </div>
  );
}
