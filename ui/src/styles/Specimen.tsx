// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The token and type specimen, at /kit until the controls kit (slice F6)
// takes that path. It draws every text color on every surface it is used
// on, the edges and the focus ring, the six type styles, the spacing scale,
// the radii, the durations and the fonts, and prints what the browser
// computed for each: the contrast ratio from the rendered colors, and the
// size of each type style, so 130% text shows its own numbers.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { contrast, over, parseColor, type RGBA } from './color.ts';
import s from './Specimen.module.css';
import text from './type.module.css';

const SURFACES = ['bg', 's1', 's2', 's3'] as const;

const TEXTS: [token: string, role: string][] = [
  ['t1', 'Primary'],
  ['t2', 'Secondary'],
  ['t3', 'Quietest'],
  ['step-t1', 'Primary, one step down (stale, held)'],
  ['step-t2', 'Secondary, one step down (stale, held)'],
  ['dis-text', 'A disabled control’s words'],
  ['real', 'Warm: real light'],
  ['screen', 'Cool: this screen only'],
  ['warn', 'Needs you'],
  ['bad', 'Something failed'],
  ['ok', 'Fine'],
];

const PAIRS: [fg: string, bg: string, role: string][] = [
  ['dis-text', 'dis-fill', 'Disabled, filled when enabled'],
  ['dis-chosen-text', 'dis-chosen-fill', 'Chosen, in a disabled group'],
  ['on-real', 'real', 'The primary button'],
  ['on-real', 'real-busy', 'The primary button, waiting'],
  ['on-chosen', 't1', 'A chosen chip or segment'],
  ['on-warn', 'warn', 'An amber button'],
  ['screen', 'screen-bg', 'A cool tag'],
  ['warn', 'warn-bg', 'An amber tag'],
  ['t1', 'bad-bg', 'The red line'],
];

const EDGES: [token: string, role: string][] = [
  ['edge', 'A control known by its outline'],
  ['track', 'A slider’s unfilled part'],
  ['focus', 'The focus ring'],
];

const TYPES: [cls: keyof typeof text, name: string, sample: string][] = [
  ['d1', 'd1, display', '80%'],
  ['d2', 'd2, display', 'Tonight'],
  ['h', 'h, heading', 'On the house'],
  ['b', 'b, body', 'Warm white on the porch, until 11 pm'],
  ['m', 'm, secondary', 'Changed by the command line 2 min ago'],
  ['cap', 'cap, label', 'Whole house'],
];

const SPACES = [2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 32, 40, 48];
const RADII = ['4', '6', '8', '10', '12', '14', '16', '20', '24', '28', 'pill'];
const MOTION = ['--dur-sheet', '--dur-pulse', '--dur-collapse', '--dur-step', '--dur-path', '--ease-out', '--press-scale'];

/** background is the opaque color behind an element: its own and its ancestors' backgrounds, composited. */
function background(el: Element | null): RGBA {
  const layers: RGBA[] = [];
  for (let e = el; e; e = e.parentElement) {
    const c = parseColor(getComputedStyle(e).backgroundColor);
    if (c && c.a > 0) layers.push(c);
    if (c?.a === 1) break;
  }
  let out: RGBA = { r: 0, g: 0, b: 0, a: 1 };
  for (const c of layers.reverse()) out = over(c, out);
  return out;
}

interface Readouts {
  ratios: Record<string, string>;
  sizes: Record<string, string>;
  motion: [string, string][];
  fonts: string[];
}

function measure(root: HTMLElement): Readouts {
  const ratios: Record<string, string> = {};
  for (const el of root.querySelectorAll<HTMLElement>('[data-ratio]')) {
    const style = getComputedStyle(el);
    const fg = parseColor(el.dataset.ratio === 'edge' ? style.borderTopColor : style.color);
    const bg = background(el.dataset.ratio === 'edge' ? el.parentElement : el);
    if (fg && el.id) ratios[el.id] = contrast(over(fg, bg), bg).toFixed(2);
  }
  const sizes: Record<string, string> = {};
  for (const el of root.querySelectorAll<HTMLElement>('[data-type]')) {
    const st = getComputedStyle(el);
    const family = st.fontFamily.split(',')[0]?.replace(/["']/g, '') ?? '';
    sizes[el.dataset.type ?? ''] = `${parseFloat(st.fontSize)} px on ${parseFloat(st.lineHeight)} px, ${family} ${st.fontWeight}`;
  }
  const rootStyle = getComputedStyle(document.documentElement);
  const motion = MOTION.map((t): [string, string] => [t, rootStyle.getPropertyValue(t).trim()]);
  const fonts = [...document.fonts]
    .filter((f) => f.status === 'loaded')
    .map((f) => `${f.family.replace(/["']/g, '')} ${f.weight}`);
  return { ratios, sizes, motion, fonts: [...new Set(fonts)].sort() };
}

export default function Specimen() {
  const ref = useRef<HTMLElement>(null);
  const [read, setRead] = useState<Readouts>({ ratios: {}, sizes: {}, motion: [], fonts: [] });

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let stop = false;
    const update = () => {
      if (!stop) setRead(measure(root));
    };
    void document.fonts.ready.then(update);
    // The root font size can change under the page (the sweep sets 130%); a
    // type sample changes size with it.
    const sizes = new ResizeObserver(update);
    for (const el of root.querySelectorAll('[data-type]')) sizes.observe(el);
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    motion.addEventListener('change', update);
    update();
    return () => {
      stop = true;
      sizes.disconnect();
      motion.removeEventListener('change', update);
    };
  }, []);

  const ratio = (id: string) => read.ratios[id] ?? '…';
  const custom = (props: Record<string, string>) => props as CSSProperties;

  return (
    <main ref={ref} className={s.page}>
      <header className={s.head}>
        <h1 className={text.d2}>Tokens and type</h1>
        <p className={text.m}>
          The colors, type, spacing, radii and durations in src/styles/tokens.css, as this browser draws them. Each number
          is measured from the rendered page. The controls kit takes this page’s place.
        </p>
      </header>

      <section className={s.section} aria-labelledby="sp-type">
        <h2 id="sp-type" className={text.cap}>
          The six type styles
        </h2>
        {TYPES.map(([cls, name, sample]) => (
          <div key={cls} className={s.typeRow}>
            <p className={text[cls]} data-type={cls}>
              {sample}
            </p>
            <p className={text.m}>
              {name}: {read.sizes[cls] ?? '…'}
            </p>
          </div>
        ))}
        <p className={text.b}>
          Numbers are tabular: <span className={text.num}>1,111 · 8,888 · 100%</span>
        </p>
      </section>

      <section className={s.section} aria-labelledby="sp-text">
        <h2 id="sp-text" className={text.cap}>
          Text on each surface
        </h2>
        <div className={s.legend}>
          {SURFACES.map((bg) => (
            <span key={bg} className={text.m}>
              <span className={s.token}>--{bg}</span>
            </span>
          ))}
        </div>
        {TEXTS.map(([fg, role]) => (
          <div key={fg} className={s.textRow}>
            <p className={text.m}>
              <span className={s.token}>--{fg}</span>: {role}
            </p>
            <div className={s.cells}>
              {SURFACES.map((bg) => (
                <span key={bg} className={`${s.cell} ${s[`bg_${bg}`]}`}>
                  <span id={`r-${fg}-${bg}`} data-ratio="text" className={`${text.b} ${s[`fg_${fg}`]}`}>
                    Aa {ratio(`r-${fg}-${bg}`)}
                  </span>
                </span>
              ))}
            </div>
          </div>
        ))}
      </section>

      <section className={s.section} aria-labelledby="sp-pairs">
        <h2 id="sp-pairs" className={text.cap}>
          Words on fills
        </h2>
        <div className={s.pairs}>
          {PAIRS.map(([fg, bg, role]) => (
            <div key={`${fg}-${bg}`} className={s.pair}>
              <span className={`${s.fill} ${s[`bg_${bg}`]} ${bg === 'bad-bg' ? s.badLine : ''}`}>
                <span id={`p-${fg}-${bg}`} data-ratio="text" className={`${text.b} ${s.semibold} ${s[`fg_${fg}`]}`}>
                  {ratio(`p-${fg}-${bg}`)}
                </span>
              </span>
              <p className={text.m}>
                {role}: <span className={s.token}>--{fg}</span> on <span className={s.token}>--{bg}</span>
              </p>
            </div>
          ))}
        </div>
      </section>

      <section className={s.section} aria-labelledby="sp-edges">
        <h2 id="sp-edges" className={text.cap}>
          Edges, tracks and focus: 3 to 1
        </h2>
        {EDGES.map(([token, role]) => (
          <div key={token} className={s.textRow}>
            <p className={text.m}>
              <span className={s.token}>--{token}</span>: {role}
            </p>
            <div className={s.cells}>
              {SURFACES.map((bg) => (
                <span key={bg} className={`${s.cell} ${s[`bg_${bg}`]}`}>
                  <span id={`e-${token}-${bg}`} data-ratio="edge" className={`${s.edge} ${s[`edge_${token}`]}`} />
                  <span className={`${text.m} ${s.fg_t2}`}>{ratio(`e-${token}-${bg}`)}</span>
                </span>
              ))}
            </div>
          </div>
        ))}
        <div className={s.slider} role="presentation">
          <span className={s.sliderFill} />
        </div>
        <p className={text.m}>A slider: its filled part is --t1 on the --track.</p>
      </section>

      <section className={s.section} aria-labelledby="sp-space">
        <h2 id="sp-space" className={text.cap}>
          Spacing and radii
        </h2>
        <div className={s.spaces}>
          {SPACES.map((n) => (
            <div key={n} className={s.space}>
              <span className={s.spaceBar} style={custom({ '--w': `var(--space-${n})` })} />
              <span className={`${text.m} ${s.token}`}>--space-{n}</span>
            </div>
          ))}
        </div>
        <div className={s.radii}>
          {RADII.map((r) => (
            <div key={r} className={s.radius}>
              <span className={s.radiusBox} style={custom({ '--r': `var(--radius-${r})` })} />
              <span className={`${text.m} ${s.token}`}>--radius-{r}</span>
            </div>
          ))}
        </div>
      </section>

      <section className={s.section} aria-labelledby="sp-motion">
        <h2 id="sp-motion" className={text.cap}>
          Motion and fonts
        </h2>
        <dl className={s.list}>
          {read.motion.map(([k, v]) => (
            <div key={k} className={s.listRow}>
              <dt className={`${text.m} ${s.token}`}>{k}</dt>
              <dd className={text.b}>{v}</dd>
            </div>
          ))}
        </dl>
        <p className={text.m}>Loaded fonts, all from this server: {read.fonts.join(', ') || '…'}</p>
      </section>
    </main>
  );
}
