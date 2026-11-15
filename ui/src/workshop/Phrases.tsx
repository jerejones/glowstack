// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A line of a row in its parts, each kept whole (FX5a, WR15): "Answering,
// nothing lit", "5 outputs", "4 strips" never break in their middle; the
// line breaks only between parts, after the separator.

import { Fragment } from 'react';
import { PART } from './health.ts';
import styles from './Phrases.module.css';

export function Phrases({ parts }: { parts: readonly string[] | string }) {
  const list = typeof parts === 'string' ? parts.split(PART) : parts;
  return (
    <>
      {list.map((p, i) => (
        <Fragment key={i}>
          <span className={styles.part} data-phrase>{p}</span>
          {i < list.length - 1 && PART}
        </Fragment>
      ))}
    </>
  );
}
