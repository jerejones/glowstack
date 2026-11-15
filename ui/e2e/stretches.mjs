// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// FX3c review 2, R2-M3: what a timed look's panel draws of the stretches it does not run, held against the
// server's check. The page writes each stretch from the check's reply over the year it looks ahead from its own
// day (data-check-from on the editor): every stretch inside that year, in order, is written, each with its years
// where it crosses a new year or lies in a later year than that day; if any is not, nothing is claimed. These read
// the drawn sentences back into stretches, and say what must be drawn for a reply, independently of the page's code.

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const iso = (y, m, d) => `${String(y).padStart(4, '0')}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** addDays moves a date ("2026-06-15") by days. */
export function addDays(date, days) {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return iso(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate());
}

/**
 * drawnStretches reads the panel's sentence back into stretches ({from, to, why}), a date with no year written
 * being in the year of basis, the day looked from. Anything that is not one of its sentences throws.
 */
export function drawnStretches(text, basis) {
  const year = Number(basis.slice(0, 4));
  const date = (mo, d, y) => {
    const m = MONTH.indexOf(mo);
    if (m < 0) throw new Error(`not a month: ${mo}`);
    return iso(y ? Number(y) : year, m, Number(d));
  };
  return text.split(/(?<=then\.) /).map((one) => {
    const m = /^(?:From (\w{3}) (\d+)(?:, (\d{4}))? to (\w{3}) (\d+)(?:, (\d{4}))?|On (\w{3}) (\d+)(?:, (\d{4}))?) (.+), so it does not run then\.$/.exec(one);
    if (!m) throw new Error(`not a stretch in the clock's words: ${one}`);
    const from = m[1] ? date(m[1], m[2], m[3]) : date(m[7], m[8], m[9]);
    return { from, to: m[1] ? date(m[4], m[5], m[6]) : from, why: m[10] };
  });
}

/**
 * mustDraw is what the panel must draw of a reply's stretches looking days ahead from basis: all of them, as they
 * are, when every one lies inside that year with its first date not after its last, in order; else null (nothing).
 */
export function mustDraw(skips, basis, days = 365) {
  const last = addDays(basis, days - 1);
  let before = '';
  for (const k of skips) {
    if (!(k.from <= k.to && k.from >= basis && k.to <= last && k.from > before)) return null;
    before = k.to;
  }
  return skips.map((k) => ({ from: k.from, to: k.to, why: k.why }));
}

/** sameStretches says whether what was drawn is exactly what must be drawn: a reason in words, or null when it is. */
export function sameStretches(drawn, must) {
  if (JSON.stringify(drawn) === JSON.stringify(must)) return null;
  return `drawn ${JSON.stringify(drawn)}, but the reply asks for ${JSON.stringify(must)}`;
}
