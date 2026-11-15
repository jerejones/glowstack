// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Workshop on the phone (slice W1; p-health, p-health-down): what
// needs the owner, four tiles that open their detail, the views, and
// "Hide owner tools on this phone". Health is state, not prose. Nothing
// here changes the lights.
//
// When Glowstack cannot be reached it says so in red, says it cannot tell
// what the lights are doing, tries again by itself (and now, on "Try
// now"), shows the last known numbers with their age, and lists three
// things to check.

import { type ReactNode } from 'react';
import { Button } from 'react-aria-components';
import { useLink } from '../api/connection.ts';
import { useCal } from './calibrate/useCal.ts';
import { workshopLine } from './calibrate/cal.ts';
import { tryNow } from '../api/retry.ts';
import { hideTools } from '../app/device.ts';
import { WORDS } from '../words.ts';
import { Link } from '../app/Link.tsx';
import { navigate } from '../app/router.ts';
import { Heading } from '../app/Screens.tsx';
import { VIEWS } from '../app/routes.ts';
import { lastView } from './views/remember.ts';
import { Shape } from '../app/Shape.tsx';
import { useSite } from '../app/useSite.ts';
import { Icon } from '../kit/Icon.tsx';
import { MARKS } from '../kit/marks.ts';
import { ListRow } from '../kit/ListRow.tsx';
import { age, amps, clock, controllersTile, framesTile, needCard, powerTile, rowFor, setupLine, stripsTile, type Health } from './health.ts';
import type { MinuteFrames } from '../api/types.gen.ts';
import { StateMark } from './Marks.tsx';
import { useHealth } from './useHealth.ts';
import styles from './Workshop.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';
import { vars } from '../styles/vars.ts';

export const SAY = {
  needs: (n: number) => `Needs you · ${n}`,
  nothing: 'Nothing needs you.',
  now: 'Right now',
  tools: 'Tools',
  views: 'Views',
  viewsSays: 'Wiring, travel, stretch, measured, places and power, on the house',
  atDesk: 'At a desk',
  /** The Workshop's desk pages (W6a, W7, W6b): what each is, and that it is done at a desk, with no way in that ends nowhere. */
  desk: [
    ['places', 'Places', 'What each part of the house is called, their order, and your groups.'],
    ['cal', 'Schedule', 'Looks that go on and come off by themselves, at a time or at sunset.'],
    ['travel-route', 'Travel paths', 'The saved ways a pattern travels across the house, and the looks that use each.'],
  ] as const,
  deskSays: 'Open Glowstack on a computer to change these.',
  thisPhone: 'This phone',
  hide: 'Hide owner tools on this phone',
  // Where This phone is, from the one phrase Tonight's header is named by (FX1b, WS47).
  hideSays: `Only this phone. Tonight and Looks stay; This phone, ${WORDS.thisPhoneWhere}, brings the Workshop back.`,
  cant: 'Can’t reach Glowstack',
  cantSays: (at: string) => `This phone lost it at ${at}, so it can’t tell what the lights are doing now. They normally keep showing the last thing they were sent.`,
  retrying: 'Trying again by itself',
  tryNow: 'Try now',
  lastKnown: (at: string) => `Last known · ${at}`,
  old: (ms: number) => `${age(ms)} old`,
  check: 'Things to check',
  checks: [
    ['Is this phone on the home Wi-Fi?', 'Glowstack only answers on the home network.'],
    ['Is Glowstack running?', 'After a restart it puts back what was on, and this screen connects again by itself.'],
    ['Other screens', 'If another screen still shows the house, the problem is this phone.'],
  ] as const,
};

/** The frames tile's line: the last hour a minute a point, a dip at each minute with late frames. */
export function HourLine({ hour, className }: { hour: readonly MinuteFrames[]; className?: string | undefined }) {
  const w = 120;
  const pts = hour.length > 1 ? hour : [{ late: 0 }, { late: 0 }];
  const step = w / (pts.length - 1);
  const d = pts.map((m, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)} ${m.late > 0 ? 9 : 2}`).join(' ');
  return (
    <svg className={cx(styles.hour, className)} viewBox={`0 0 ${w} 11`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <path d={d} />
    </svg>
  );
}

/** A tile: its name, a number with its words, a small picture, and the line that says what the picture's parts mean. */
function Tile({ to, name, figure, of, picture, line }: { to: string | null; name: string; figure: string; of: string; picture: ReactNode; line: string }) {
  const body = (
    <>
      <span className={cx(text.b, styles.tileName)}>{name}</span>
      <span className={styles.figure}>
        <span className={cx(text.d1, text.num)}>{figure}</span> <span className={cx(text.h, styles.of)}>{of}</span>
      </span>
      <span className={styles.picture}>{picture}</span>
      <span className={cx(text.m, styles.tileLine)}>{line}</span>
    </>
  );
  return to ? (
    <Link to={to} className={cx(styles.tile)} aria-label={`${name}: ${figure} ${of}. ${line}`}>
      {body}
    </Link>
  ) : (
    <div className={styles.tile}>{body}</div>
  );
}

/** Bar: a share drawn, held back or not; or parts of strips by condition. */
function Bar({ share, held }: { share: number; held: boolean }) {
  return (
    <span className={styles.bar}>
      <span className={cx(styles.fill, held && styles.held)} style={vars({ '--share': `${Math.round(share * 1000) / 10}%` })} />
    </span>
  );
}

function StripsBar({ health }: { health: Health }) {
  const t = stripsTile(health);
  return (
    <span className={styles.bar}>
      {t.parts.map((p) => (
        <span key={p.condition} className={cx(styles.part, styles[p.condition])} style={vars({ '--share': `${t.of ? (p.strips / t.of) * 100 : 0}%` })} />
      ))}
    </span>
  );
}

/** The four tiles. `to` false draws them as figures that open nothing (last known, while the link is lost). */
export function Tiles({ health, open, old }: { health: Health; open: boolean; old?: string | undefined }) {
  const c = controllersTile(health);
  const f = framesTile(health);
  const p = powerTile(health);
  const s = stripsTile(health);
  const to = (tile: Parameters<typeof rowFor>[0]) => (open ? rowFor(tile, null) : null);
  return (
    <div className={styles.tiles}>
      <Tile to={to('controllers')} name="Controllers" figure={`${c.lighting}`} of={`of ${c.of} lighting`}
        picture={<span className={styles.marks}>{c.marks.map((m, i) => <StateMark key={i} state={m} size={18} />)}</span>} line={old ?? c.line} />
      <Tile to={to('frames')} name="Frames" figure={`${f.fps}`} of="a second" picture={<HourLine hour={f.hour} />} line={old ?? f.line} />
      <Tile to={to('power')} name="Power" figure={p.known ? amps(p.drawnMA).replace(' A', '') : '—'} of={p.known ? `of ${amps(p.maxMA)}` : 'amps'}
        picture={<Bar share={p.share} held={p.held > 0} />} line={old ?? p.line} />
      <Tile to={to('strips')} name="Strips" figure={`${s.working}`} of={`of ${s.of} working`} picture={<StripsBar health={health} />} line={old ?? s.line} />
    </div>
  );
}

function CantReach({ since, health, now }: { since: number | null; health: Health | null; now: number }) {
  const at = since !== null ? clock(since) : 'a moment ago';
  return (
    <>
      <section className={styles.cant} role="alert">
        <h2 className={cx(text.d2, styles.cantTitle)}>
          <Icon name="alert" />
          {SAY.cant}
        </h2>
        <p className={cx(text.b, styles.cantSays)}>{SAY.cantSays(at)}</p>
        <div className={styles.cantActions}>
          <span className={cx(text.b, styles.retrying)}>
            <Icon name="retry" size={18} />
            {SAY.retrying}
          </span>
          <Button className={cx(text.b, styles.tryNow)} onPress={() => tryNow()}>
            {SAY.tryNow}
          </Button>
        </div>
      </section>
      {health && (
        <section className={styles.section} aria-label={SAY.lastKnown(at)}>
          <h2 className={cx(text.cap, styles.label)}>{SAY.lastKnown(at)}</h2>
          <Tiles health={health} open={false} old={since !== null ? SAY.old(now - since) : undefined} />
        </section>
      )}
      <section className={styles.section}>
        <h2 className={cx(text.cap, styles.label)}>{SAY.check}</h2>
        <ol className={styles.checks}>
          {SAY.checks.map(([q, a], i) => (
            <li key={q} className={styles.check}>
              <span className={cx(text.b, styles.num)} aria-hidden="true">{i + 1}</span>
              <span>
                <span className={cx(text.h, styles.q)}>{q}</span>
                <span className={cx(text.b, styles.a)}>{a}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}

export function NeedCards({ health, now, site }: { health: Health; now: number; site: ReturnType<typeof useSite> }) {
  if (health.needs.length === 0) {
    // The design's line, and under it, quiet, what is still to set up: not a need, never amber (FX3a, WS26).
    const setup = setupLine(health);
    return (
      <>
        {/* The screen's verdict, one line (FX5a, WR30): at a heading's weight, with the mark the app uses for fine, said once. */}
        <p className={cx(text.h, styles.nothing)} data-needs="0" role="status">
          <Icon name="check" size={22} className={styles.fine} />
          {SAY.nothing}
        </p>
        {setup && (
          <Link to={setup.to} className={cx(text.m, styles.setup)} data-setup>
            {setup.text}
          </Link>
        )}
      </>
    );
  }
  return (
    <ul className={styles.needs} data-needs={health.needs.length}>
      {health.needs.map((nd, i) => {
        const c = needCard(nd, health, site, now);
        return (
          <li key={`${nd.kind}:${nd.controller ?? nd.strip ?? i}`}>
            <Link to={c.to} className={cx(styles.need)} data-need={c.kind}>
              <span className={styles.needIcon}>
                {c.kind === 'not_answering' ? <StateMark state="not_answering" /> : <Icon name={c.kind === 'at_limit' ? 'bolt' : c.kind === 'light_out' ? MARKS.lightOut.icon : 'alert'} size={22} />}
              </span>
              <span className={styles.needWords}>
                <span className={cx(text.h, styles.needTitle)}>{c.title}</span>
                <span className={cx(text.b, styles.needDetail)}>{c.detail}</span>
              </span>
              <Icon name="right" size={18} className={styles.arrow} />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** The Calibrate row (W1's three forms): corners measured and the walk's next strip, or the gaps left, or that everything that can light is measured. Opening it lights nothing. */
function CalibrateRow() {
  const cal = useCal().s; // the one source Calibrate's screens read (FX3b review 2, M1)
  const site = useSite();
  return <ListRow name="Calibrate" sub={cal ? workshopLine(cal, site) : 'Where each corner of the strips really is'} picture={<Icon name="ruler" />} to="workshop/calibrate" />;
}

export function Workshop() {
  const { health, now } = useHealth();
  const link = useLink();
  const site = useSite();
  return (
    <div className={styles.screen}>
      <header className={styles.head}>
        <Heading className={cx(text.d1, styles.title)}>Workshop</Heading>
        <p className={cx(text.b, styles.subtitle)}>The owner’s tools</p>
      </header>
      {link.kind === 'lost' ? (
        <CantReach since={link.since} health={health} now={now} />
      ) : !health ? (
        <Shape kind="list" />
      ) : (
        <>
          {/* "Nothing needs you." is said once: the line itself, with no hidden heading repeating it (WS55). */}
          <section className={styles.section} aria-labelledby={health.needs.length > 0 ? 'needs' : undefined}>
            {health.needs.length > 0 && (
              <h2 id="needs" className={cx(text.cap, styles.label)}>
                {SAY.needs(health.needs.length)}
              </h2>
            )}
            <NeedCards health={health} now={now} site={site} />
          </section>
          <section className={styles.section}>
            <h2 className={cx(text.cap, styles.label)}>{SAY.now}</h2>
            <Tiles health={health} open />
          </section>
        </>
      )}
      <section className={styles.section}>
        <h2 className={cx(text.cap, styles.label)}>{SAY.tools}</h2>
        <CalibrateRow />
        <ListRow name={SAY.views} sub={SAY.viewsSays} picture={<Icon name="view" />} to={`workshop/views/${lastView(VIEWS)}`} />
      </section>
      <section className={styles.section} aria-labelledby="at-desk">
        <h2 id="at-desk" className={cx(text.cap, styles.label)}>{SAY.atDesk}</h2>
        <ul className={styles.deskPages}>
          {SAY.desk.map(([icon, name, says]) => (
            <li key={name} className={styles.deskPage} data-desk-page={name}>
              <Icon name={icon} />
              <span className={styles.deskWords}>
                <span className={cx(text.b, styles.deskName)}>{name}</span>
                <span className={cx(text.m, styles.deskSays)}>{says}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className={cx(text.m, styles.deskSays, styles.deskFoot)}>{SAY.deskSays}</p>
      </section>
      <section className={styles.section}>
        <h2 className={cx(text.cap, styles.label)}>{SAY.thisPhone}</h2>
        <ListRow
          name={SAY.hide}
          sub={SAY.hideSays}
          picture={<Icon name="eye" />}
          arrow={false}
          onPress={() => {
            // One tap, then Tonight says what happened and where to bring them back, with an Undo (FX1b, WS48).
            hideTools();
            navigate('', { replace: true });
          }}
        />
      </section>
    </div>
  );
}
