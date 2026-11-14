// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// /kit's demos of decision 31 (one subject per instance), read by
// kit.test.mjs: a subject boundary whose id changes (its children are a
// new instance, the old one's elements gone), and the bands list whose
// membership changes under a held stepper (review 8's harness: the hold
// ends with its band, and the next band's stepper is a new instance).

import { useState } from 'react';
import { Bands } from './Bands.tsx';
import type { Band } from './bands.ts';
import { Button } from './Button.tsx';
import { Section } from './KitParts.tsx';
import { led } from './ledColor.ts';
import { Subject, useSubject } from './subject.ts';
import { useSetting } from './useSetting.ts';

let made = 0;

/** One instance under a subject: its number, made once, and the subject it was made under. */
function Instance() {
  const [n] = useState(() => ++made);
  const path = useSubject('Instance').map((f) => f.id).join('/');
  return (
    <p data-k2-instance={n} data-k2-path={path}>
      Instance {n}, made under {path}
    </p>
  );
}

const START: Band[] = [
  { color: led(255, 0, 0), width: 10 },
  { color: led(0, 255, 0), width: 70 },
  { color: led(0, 0, 255), width: 40 },
];

/** The bands list, its every completed change kept (window.__k2Bands) and shown at once, as a server would answer. */
function BandsHarness() {
  const [bands, setBands] = useState<Band[]>(START);
  const h = useSetting<Band[]>(bands, {
    send: (v, phase) => {
      if (phase !== true) return;
      const w = window as unknown as { __k2Bands?: Band[][] };
      (w.__k2Bands ??= []).push(v);
      setBands(v);
    },
  });
  return (
    <div data-k2-bands>
      <Bands bands={h.value} perMeter={60} setting={h} initialOpen={0} changesLights />
      <Button size="md" tone="quiet" onPress={() => setBands(START)}>
        Start the bands again
      </Button>
    </div>
  );
}

export function SubjectKinds() {
  const [which, setWhich] = useState('a');
  return (
    <Section id="kit-subjects" title="One subject per instance" intro="Another subject is another instance: what one held ends with it (decision 31).">
      <div data-k2-subject>
        <Subject kind="demo-part" id={which}>
          <Instance />
        </Subject>
        <Button size="md" tone="gray" onPress={() => setWhich((w) => (w === 'a' ? 'b' : 'a'))}>
          Change the subject
        </Button>
      </div>
      <BandsHarness />
    </Section>
  );
}
