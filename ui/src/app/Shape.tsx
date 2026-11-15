// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The gray shapes a screen loads as (the design's "Loading and empty":
// screens load as their own shapes in gray: cards, tiles, the outline of
// the house). Never a blank page, never a spinner. A shape is a picture,
// hidden from assistive technology; the screen around it says what is
// happening in words.
//
// The house's outline is a generic house, the icon set's, drawn large.
// The picture of the house replaces it where a screen has one (picture,
// app/HouseStage.tsx), and draws this outline itself while it loads.

import { useLayoutEffect, type ReactNode } from 'react';
import { shapeShown } from './ready.ts';
import { SiteWait } from './SiteWait.tsx';
import type { Shape as Kind } from './routes.ts';
import styles from './Shape.module.css';
import { cx } from '../styles/cx.ts';

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

/** HouseOutline is the gray outline of a house: what a picture of the house loads as. */
export function HouseOutline({ className }: { className?: string | undefined }) {
  return (
    <svg className={className} viewBox="0 0 240 150" fill="none" aria-hidden="true" focusable="false">
      <path d="M20 78L120 18l100 60M40 66v66h160V66M104 132V96h32v36M58 86h28v20H58zM154 86h28v20h-28z" />
    </svg>
  );
}

function House() {
  return (
    <div className={styles.stage}>
      <HouseOutline className={styles.house} />
    </div>
  );
}

function Line({ w = 'm' }: { w?: 's' | 'm' | 'l' }) {
  return <i className={cx(styles.line, styles[w])} />;
}

function Rows({ n }: { n: number }) {
  return (
    <div className={styles.rows}>
      {range(n).map((i) => (
        <div key={i} className={styles.row}>
          <i className={styles.dot} />
          <Line w={i % 3 === 1 ? 'l' : 'm'} />
        </div>
      ))}
    </div>
  );
}

function Cards({ n }: { n: number }) {
  return (
    <div className={styles.cards}>
      {range(n).map((i) => (
        <div key={i} className={styles.card}>
          <Line w={i === 1 ? 'l' : 'm'} />
          <i className={styles.strip} />
        </div>
      ))}
    </div>
  );
}

function Pills({ n, tall }: { n: number; tall?: boolean }) {
  return (
    <div className={styles.pills}>
      {range(n).map((i) => (
        <i key={i} className={tall ? styles.pillTall : styles.pill} />
      ))}
    </div>
  );
}

function Tiles({ n }: { n: number }) {
  return (
    <div className={styles.tiles}>
      {range(n).map((i) => (
        <div key={i} className={styles.tile}>
          <i className={styles.thumb} />
          <Line w="m" />
          <Line w="s" />
        </div>
      ))}
    </div>
  );
}

/**
 * Shape is a screen's shape in gray. picture, where given, takes the
 * house's place: the live picture of the house on a screen that has one,
 * with the rest of the screen still in gray around it.
 */
/**
 * Shape is a screen's gray shape while it loads. With site, the screen waits for the site document: its trouble (not
 * answered in time, failed) is said above the shape with Try again (SiteWait, HS review 1, M1).
 */
export function Shape({ kind, picture, still = false, site = false }: { kind: Kind; picture?: ReactNode; still?: boolean; site?: boolean }) {
  return (
    <>
      {site && <SiteWait />}
      <Gray kind={kind} picture={picture} still={still} />
    </>
  );
}

function Gray({ kind, picture, still }: { kind: Kind; picture: ReactNode; still: boolean }) {
  // A loading shape counts itself while on screen, so nothing takes the screen for ready (ready.ts); a still one
  // is a screen's own picture (Placeholder's), and does not.
  useLayoutEffect(() => (still ? undefined : shapeShown()), [still]);
  const house = picture ?? <House />;
  return (
    <div className={styles.shape} data-shape={kind} aria-hidden={picture ? undefined : true}>
      {kind === 'tonight' && (
        <>
          {house}
          <div className={styles.between}>
            <Line w="s" />
            <i className={styles.pill} />
          </div>
          <Cards n={3} />
          <Pills n={3} tall />
        </>
      )}
      {kind === 'looks' && (
        <>
          <i className={styles.search} />
          <Pills n={4} />
          <Tiles n={4} />
        </>
      )}
      {kind === 'list' && <Rows n={6} />}
      {kind === 'task' && (
        <>
          <i className={styles.block} />
          <Pills n={3} tall />
          <Rows n={3} />
        </>
      )}
      {kind === 'picture' && (
        <>
          <House />
          <Rows n={4} />
        </>
      )}
      {kind === 'card' && (
        <div className={styles.panel}>
          <Line w="s" />
          <Cards n={2} />
          <Pills n={3} tall />
        </div>
      )}
      {kind === 'studio' && (
        <div className={styles.studio}>
          <div className={cx(styles.panel, styles.side)}>
            <Line w="s" />
            <Pills n={3} />
            <Rows n={5} />
          </div>
          {house}
          <div className={styles.stack}>
            {range(4).map((i) => (
              <div key={i} className={styles.stackRow}>
                <Line w={i === 2 ? 'l' : 'm'} />
                <i className={styles.cells} />
              </div>
            ))}
          </div>
        </div>
      )}
      {kind === 'editor' && (
        <div className={styles.editor}>
          <House />
          <div className={cx(styles.panel, styles.inspector)}>
            <Line w="m" />
            <Rows n={5} />
          </div>
          <div className={styles.stack}>
            {range(5).map((i) => (
              <div key={i} className={styles.stackRow}>
                <Line w="s" />
                <i className={styles.cells} />
              </div>
            ))}
          </div>
        </div>
      )}
      {kind === 'workshop' && (
        // The side list, at its width (d-health), and the page as one quiet
        // block: each Workshop page (W1 to W8) brings its own shape.
        <div className={styles.workshop}>
          <div className={styles.sideList}>
            {range(6).map((i) => (
              <div key={i} className={styles.sideItem}>
                <i className={styles.icon} />
                <Line w={i % 2 ? 'l' : 'm'} />
              </div>
            ))}
          </div>
          <i className={styles.page} />
        </div>
      )}
    </div>
  );
}

/** HouseLoading is the house's place while its picture's code loads: the gray outline, at the height the picture takes. */
export function HouseLoading({ desk = false }: { desk?: boolean }) {
  return (
    <div className={cx(styles.houseLoading, desk && styles.houseDesk)} role="img" aria-label="Drawing the house…">
      <HouseOutline className={styles.house} />
    </div>
  );
}

/**
 * Waiting is a Suspense fallback that draws nothing (a sheet's frame, a
 * dialog, a button that comes a moment later) and still counts as loading
 * while shown, so the screen is not taken for ready (ready.ts; review 2,
 * R1). Every Suspense boundary's fallback is a Shape or this.
 */
export function Waiting() {
  useLayoutEffect(() => shapeShown(), []);
  return null;
}
