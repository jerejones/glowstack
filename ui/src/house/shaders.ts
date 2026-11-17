// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The house's small shaders. Colors arrive as uniforms read from the
// tokens (house.ts), or as the frame's own RGB; nothing here names a
// color. Every output is in the page's sRGB as is: these materials do not
// convert color spaces, so a token reads on the canvas as it does in CSS.
//
// Common uniforms: uGray (0 to 1) turns everything to gray, for a house
// whose connection is lost; uFaint scales the strength of what is drawn,
// 1 in front and lower for the pass that shows strips through the house.

/**
 * The lights: every light, at every zoom, as a mark of its own (FX9). A mark is a small quad on the screen, laid along
 * its strip (from the light before it to the light after it, as the screen shows them) and cut to the light's own share
 * of the strip: from halfway to the light before to halfway to the light after, each bound square to the step to that
 * neighbor, so the shares of a strip's lights meet without overlap along a run and round a corner. Inside the cut it is
 * the dot it always was: a lit light a core with a glow three dots wide, an off one a small gray disc. Where lights are
 * far apart nothing is cut and each is a round dot; as they come nearer the cuts narrow each to its share, so a strip
 * far off is an unbroken line. Nothing changes at a threshold: the cut follows the zoom.
 *
 * Where several lights share a pixel the pixel shows their mixture, weighted by their shares, and never more
 * (decisions.md, FX9 review 1). Each mark is blended over what is there with its share of the pixel as its strength,
 * divided by what the lights before it in the same run left uncovered (vBefore), so a run's lights in a pixel come out
 * as their share-weighted average however many there are. Lit and off lights are drawn in passes of their own
 * (uOnly), the off ones only where no lit one drew (house.ts, the stencil), so an off light's gray never mixes into a
 * lit pixel; where strips cross, the nearer lit one shows (a depth pass of the lit lights' cores, uPush, house.ts).
 *
 * A lone lit light, with dark lights about it for a pixel or more each way (aLone: frame.ts, loneGaps), is still seen
 * far off: within its own share its strength is at least uFloor of a whole pixel's however small the share (vLone,
 * vLen); it reaches no further than its share, so a dark stretch about a pixel long next to it stays dark, and lit and
 * dark lights in turn are not lone: they mix as they are. An off light's disc narrows to a line uLine across as the
 * lights close up, so a dark strip far off is a thin gray line. A dead light is never drawn, and the lights round it
 * stop at least uGap/2 short of it, so it stays a gap.
 *
 * aPrev, aCenter and aNext are one buffer read three ways (house.ts), as are aColorPrev, aColor and aColorNext;
 * aNear says which of the lights before and after are neighbors along the strip (geometry.ts, neighbors), and aDead how
 * many lights back and on the nearest dead ones are (prevDead, nextDead). position is the quad's corner, -1 or 1 along
 * and across. uExtent is the mark's half size across in dots (1.5 a light, more for the halos); uClip 0 draws the whole
 * disc uncut (the chosen place's passes, whose stencil keeps them to once a pixel).
 */
export const LIGHTS_VERTEX = /* glsl */ `
uniform float uSize;
uniform float uExtent;
uniform float uClip;
uniform vec2 uView;
uniform float uGap;
uniform float uTryOn;
uniform float uAnyChosen;
uniform float uMarkBit;
uniform float uOnly;
uniform float uPush;
uniform float uPushMin;
uniform float uPushCap;
attribute vec3 aPrev;
attribute vec3 aCenter;
attribute vec3 aNext;
attribute vec3 aColorPrev;
attribute vec3 aColor;
attribute vec3 aColorNext;
attribute float aNear;
attribute vec2 aDead;
attribute float aKind;
attribute float aMark;
attribute float aLone;
attribute vec2 aBack;
varying vec3 vColor;
varying float vLit;
varying float vAlpha;
varying vec2 vQ;
varying vec2 vUp;
varying vec2 vUn;
varying vec2 vB;
varying float vR;
varying float vPitch;
varying float vPrevIn;
varying float vMask;
varying float vRun;
varying float vStep;
varying float vLone;
varying float vLen;
varying vec3 vNearSide;
varying float vBoost;
float litOf(vec3 c) { return step(8.0 / 255.0, max(c.r, max(c.g, c.b))); }
vec2 onScreen(vec4 c) { return c.xy / c.w * uView * 0.5; }
void cull() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
void main() {
  float lit = litOf(aColor);
  // aKind: 0 a working strip's light; 1 a strip not wired yet (faint marks
  // only where a try-on lights it); 2 a strip drawn as a line, never a
  // light; 3 a light with no position, never drawn.
  float alpha;
  if (uMarkBit > 0.5) {
    // The halo passes: only lights with that mark, whatever their strip.
    alpha = aKind > 2.5 ? 0.0 : step(0.5, mod(floor(aMark / uMarkBit), 2.0));
  } else {
    alpha = aKind < 0.5 ? 1.0 : (aKind < 1.5 ? 0.66 * uTryOn * lit : 0.0);
    // With a place chosen, the rest steps back.
    if (uAnyChosen > 0.5 && mod(aMark, 2.0) < 0.5) alpha *= 0.35;
    // uOnly: the lit lights' passes (1) and the off lights' (2), each drawn apart (house.ts).
    if (uOnly > 0.5 && (uOnly < 1.5 ? lit < 0.5 : lit > 0.5)) alpha = 0.0;
  }
  // A dead light is a gap: never drawn.
  if (aDead.y < 0.5 || alpha <= 0.0) { cull(); return; }
  vec4 mv = modelViewMatrix * vec4(aCenter, 1.0);
  vec4 c = projectionMatrix * mv;
  if (c.w <= 0.0) { cull(); return; }
  vec2 s = onScreen(c);
  float R = uSize * uExtent;
  vec4 cp = projectionMatrix * modelViewMatrix * vec4(aPrev, 1.0);
  vec4 cn = projectionMatrix * modelViewMatrix * vec4(aNext, 1.0);
  bool hp = mod(aNear, 2.0) > 0.5 && cp.w > 0.0;
  bool hn = aNear > 1.5 && cn.w > 0.0;
  vec2 sp = hp ? onScreen(cp) : s;
  vec2 sn = hn ? onScreen(cn) : s;
  vec2 run = sn - sp;
  vec2 dir = length(run) > 1e-3 ? normalize(run) : vec2(1.0, 0.0);
  vec2 perp = vec2(-dir.y, dir.x);
  float pp = length(sp - s);
  float pn = length(sn - s);
  // The light's share is bounded on each side by the line halfway to that neighbor, square to the step to it (bp and bn:
  // how far from the light, toward the neighbor, up and un). Two neighbors bound their shares by the same line, so the
  // shares of a strip's lights meet without overlap round a corner as well as along a straight run. Below a pixel or
  // so a step's own direction follows the lights' small wiggles, not the strip: the bounds turn square to the run
  // instead, smoothly as the steps shrink from 3 px to 1.
  float turn = clamp((min(hp ? pp : 1e4, hn ? pn : 1e4) - 1.0) * 0.5, 0.0, 1.0);
  vec2 up = hp && pp > 1e-3 ? normalize(mix(-dir, (sp - s) / pp, turn)) : -dir;
  vec2 un = hn && pn > 1e-3 ? normalize(mix(dir, (sn - s) / pn, turn)) : dir;
  float bp = 1e4;
  float bn = 1e4;
  float pitch = 1e4;
  // The light before is a neighbor and not dead. Which of the lights before are drawn in this pass (aBack: frame.ts,
  // runsBack): the eight before, a bit each (set where the light is as this one, lit or off), and how many before are
  // so without a break; only as far back as a dead light. The halo passes draw a strip's marked lights as one run.
  bool prevIn = hp && aDead.x > 1.5;
  float back = max(aDead.x - 1.0, 0.0);
  float mask = aBack.x;
  float runBack = aBack.y;
  if (uMarkBit > 0.5 || uOnly < 0.5) { mask = 255.0; runBack = 255.0; }
  if (back < 8.0) mask = mod(mask, exp2(back));
  runBack = min(runBack, back);
  if (uClip > 0.5) {
    if (hp) { bp = pp * 0.5; pitch = pp; }
    if (hn) { bn = pn * 0.5; pitch = min(pitch, pn); }
    // The gap round a dead light: a light's own share, or uGap where that is less.
    float ap = hp ? pp : pn;
    float an = hn ? pn : pp;
    if (aDead.y < 65000.0 && (hp || hn)) bn = min(bn, aDead.y * an - max(an, uGap) * 0.5);
    if (aDead.x < 65000.0 && (hp || hn)) bp = min(bp, aDead.x * ap - max(ap, uGap) * 0.5);
    if (bp + bn <= 0.0) { cull(); return; }
  }
  // The quad: along dir, as far as the share reaches within the mark (a pixel more each way, for its soft ends; where
  // the strip turns, as far as the share reaches at the mark's sides), its whole width across.
  float kn = dot(un, dir);
  float kp = -dot(up, dir);
  float aHi = kn > 0.05 ? min(R, (min(bn, R) + R * sqrt(max(0.0, 1.0 - kn * kn))) / kn) : R;
  float aLo = kp > 0.05 ? min(R, (min(bp, R) + R * sqrt(max(0.0, 1.0 - kp * kp))) / kp) : R;
  float along = position.x < 0.0 ? -aLo - 1.0 : aHi + 1.0;
  float across = position.y * R;
  vec2 off = dir * along + perp * across;
  // uPush: the depth pass of the lit cores stands each a little further off along its ray, by as much as its own strip
  // goes off in depth across a pixel and a half of the screen about it (and uPushMin, for the depth buffer's steps),
  // at most uPush: so lights of one run that share a pixel never hide each other, and a strip in front of another,
  // nearer by more than that, hides it however little nearer (review 2, R2-M1).
  // vNearSide: which of its neighbors' sides is nearer the eye, how far apart the lights are that way, and how many
  // there are (to a dead one): the depth pass writes a light's depth where it and the lights of its strip on that side
  // fill the pixel. So the light that writes it is its strip's farthest there, and no light of a strip is hidden by its
  // own however far the strip goes off in depth across the pixel (end-on), whichever way along it its lights are
  // numbered, and whatever the frame (FX9 review 4, R4-M3: lights hidden so were made up for by a share that a sparse
  // frame never lost).
  vec4 cz = c;
  bool persp = projectionMatrix[2][3] != 0.0;
  float z = persp ? length(mv.xyz) : -mv.z;
  float slope = 0.0;
  vNearSide = vec3(0.0);
  if (uPush > 0.0 || uPushCap > 0.0) {
    // Nearer by the depth the depth buffer orders by (along the view's axis), not by the distance from the eye, which
    // orders a strip across the view and off to its side the other way.
    float zp = 1e9;
    float zn = 1e9;
    if (hp) { vec4 m = modelViewMatrix * vec4(aPrev, 1.0); zp = -m.z; slope = max(slope, abs((persp ? length(m.xyz) : -m.z) - z) / max(pp, 1e-3)); }
    if (hn) { vec4 m = modelViewMatrix * vec4(aNext, 1.0); zn = -m.z; slope = max(slope, abs((persp ? length(m.xyz) : -m.z) - z) / max(pn, 1e-3)); }
    // A side counted only where its neighbor is nearer: a light with none (a strip's nearest end, a corner pointing at
    // the eye) writes its depth only where its own share fills the pixel, or it would hide its strip behind it.
    float zc = -mv.z;
    bool nextIn = hn && aDead.y > 1.5;
    if (prevIn && zp <= zc && (!nextIn || zp <= zn)) vNearSide = vec3(1.0, pp, min(back, 255.0));
    else if (nextIn && zn <= zc) vNearSide = vec3(-1.0, pn, min(aDead.y - 1.0, 255.0));
  }
  // uPushCap: on a layer of bytes (and without one) a light's share of a pixel a few thousandths would be rounded away
  // at each blend, and a strip going off in depth across a pixel and a half by more than uPushCap leaves a hole there
  // (FX9 review 3, R3-M3): its lights carry that much more of the pixel (vBoost). Never on the half floats, which keep
  // every share and the half-lit mixture (review 4, R4-M3: a sparse frame was so made brighter); here a sparse frame of
  // such a strip is the brighter for it, a stated limit of the fallback.
  vBoost = uPushCap > 0.0 ? max(1.0, (uPushMin + 1.5 * slope) / uPushCap) : 1.0;
  if (uPush > 0.0) {
    float push = min(uPush, uPushMin + 1.5 * slope);
    vec4 m = mv;
    if (persp) m.xyz *= 1.0 + push / max(z, 1e-6);
    else m.z -= push;
    cz = projectionMatrix * m;
  }
  gl_Position = cz;
  gl_Position.xy += off / (uView * 0.5) * cz.w;
  vQ = vec2(along, across);
  // The bounds' directions in the quad's own frame (along, across), and their distances.
  vUp = vec2(dot(up, dir), dot(up, perp));
  vUn = vec2(dot(un, dir), dot(un, perp));
  vB = vec2(bp, bn);
  vR = R;
  vPitch = pitch;
  vPrevIn = prevIn ? 1.0 : 0.0;
  vMask = mask;
  vRun = runBack;
  vStep = pp;
  // A lone lit light: dark lights about it for a pixel or more each way (aLone of them, the fewer side, pitch apart),
  // coming in from half a pixel, so lit and dark lights in turn are never one (they mix as they are).
  vLone = lit > 0.5 && uMarkBit < 0.5 ? smoothstep(0.5, 1.0, aLone * pitch) : 0.0;
  vLen = min(bp, R) + min(bn, R);
  vColor = aColor;
  vLit = lit;
  vAlpha = alpha;
}
`;

/**
 * share() is how much of the pixel lies inside the light's own share of the strip: how far the pixel's middle is inside
 * each bound (vB, toward vUp and vUn), each counted up to half a pixel. Along a straight run that is the overlap of the
 * pixel's width with the share, so the shares of a run's lights in a pixel add up to what of it the run covers.
 * On the half-float layer (uMode 0) a mark adds its strength times its share and nothing more is needed: the layer
 * sums them (house.ts). On a layer of bytes (uMode 1) it goes under what is there, and over() makes up for the lights
 * before it: before() is how much of the pixel the lights before it in this pass cover: each of the eight before whose
 * bit is set (vMask) its step's length (vStep) of the pixel beyond the bound, in turn, and past them as far as the
 * lights so without a break reach (vRun). over(k) is then the strength to blend a mark of strength k under what is there
 * so that the lights come out as their share-weighted mixture: its share, divided by what the earlier ones left
 * uncovered. The halo, one color blended over the picture, uses it too, its marked lights one run. With no layer
 * (uMode 2) each is blended over the picture by its share alone: dimmer, never more than the mixture.
 */
const COVER = /* glsl */ `
float share() {
  return clamp(min(vB.x - dot(vQ, vUp), 0.5) + min(vB.y - dot(vQ, vUn), 0.5), 0.0, 1.0);
}
float before() {
  if (vPrevIn < 0.5) return 0.0;
  float t = dot(vQ, vUp);
  float lo = t - 0.5;
  float hi = t + 0.5;
  float p = max(vStep, 1e-4);
  float m = floor(vMask + 0.5);
  float sum = 0.0;
  for (int j = 0; j < 8; j++) {
    float a = vB.x + float(j) * p;
    float bit = mod(m, 2.0);
    m = floor(m * 0.5);
    sum += bit * clamp(min(hi, a + p) - max(lo, a), 0.0, p);
  }
  float r = floor(vRun + 0.5);
  if (r > 8.0) sum += clamp(min(hi, vB.x + r * p) - max(lo, vB.x + 8.0 * p), 0.0, 1.0);
  return clamp(sum, 0.0, 1.0);
}
float over(float k, float cov) {
  return clamp(k * cov / max(1.0 - k * before(), 1e-3), 0.0, 1.0);
}
`;

const SHARE_VARYINGS = /* glsl */ `
varying vec2 vQ;
varying vec2 vUp;
varying vec2 vUn;
varying vec2 vB;
varying float vR;
varying float vPrevIn;
varying float vMask;
varying float vRun;
varying float vStep;
varying vec3 vNearSide;
varying float vBoost;
`;

/**
 * The lights' colors. Output is premultiplied (house.ts blends it over what is there: one, one minus its strength).
 * uDepthOnly: the depth pass of the lit lights' cores, which keeps only what is wholly covered.
 */
export const LIGHTS_FRAGMENT = /* glsl */ `
uniform vec3 uOff;
uniform float uGray;
uniform float uFaint;
uniform float uGlow;
uniform float uSize;
uniform float uLine;
uniform float uFloor;
uniform float uDepthOnly;
uniform float uMode;
uniform float uUnder;
varying vec3 vColor;
varying float vLit;
varying float vAlpha;
varying float vPitch;
varying float vLone;
varying float vLen;
${SHARE_VARYINGS}
${COVER}
void main() {
  float r = length(vQ);
  float d = r / vR;
  // How far apart the lights stand: 1 at two dots apart or more (each its own dot, as near), 0 at a dot apart or less
  // (a strip of them is one line).
  float near = clamp((vPitch - uSize) / uSize, 0.0, 1.0);
  vec3 col;
  float a;
  if (vLit > 0.5) {
    // A lit light reads at a glance at the studio's zoom (FX2, S23): a full core and a glow, never weaker than a
    // try-on's preview of the same look, which draws the same way. As the lights close up into a line the glow goes, so
    // a strip far off is its lights' cores side by side, as bright as one is near.
    // Closed up into a line with the lights a pixel or more apart (from half a pixel), a core is whole along the strip within its own share
    // and round past its ends, measured from them: so the shares of a run's lights add up to the whole pixel where they
    // meet (FX9 after review 3: added, two round edges left a dip at each meeting). Under half a pixel apart it is
    // round, as before: so a dark stretch a pixel long stays dark.
    float beyond = max(0.0, max(dot(vQ, vUp) - vB.x, dot(vQ, vUn) - vB.y));
    float whole = (1.0 - near) * clamp(vPitch * 2.0 - 1.0, 0.0, 1.0);
    float core = 1.0 - smoothstep(0.28, 0.38, mix(r, length(vec2(beyond, vQ.y)), whole) / vR);
    float glow = exp(-d * d * 6.0) * 0.75 * uGlow * (1.0 - uGray) * near;
    col = vColor;
    a = max(core, glow);
  } else {
    // An off light: a small gray disc while lights stand two dots apart or more, narrowing to a line uLine across as
    // they close up to a dot apart, so a dark strip far off is a thin gray line and never a gray bar.
    float disc = 1.0 - smoothstep(0.25, 0.3, d);
    float line = clamp(uLine + 0.5 - abs(vQ.y), 0.0, 1.0);
    col = uOff;
    a = mix(line, disc, near);
  }
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, vec3(lum * 0.55), uGray);
  float cov = share();
  // A lone lit light whose share is under a pixel: at least uFloor of the pixel, within its own share only.
  if (vLone > 0.0 && vLen < 1.0) cov = mix(cov, max(cov, min(1.0, uFloor * cov / max(vLen, 1e-3))), vLone);
  if (uDepthOnly < 0.5) cov = min(1.0, cov * vBoost);
  float k = a * vAlpha * uFaint;
  // The depth pass: a core whole across the strip, where it and the lights of its strip on its nearer side (vNearSide,
  // the strip as drawn, lit or off) cover the pixel whole: so each pixel along a strip gets the depth of its farthest
  // light that fills it, never of one that only reaches into its edge (FX9 after review 3), and never one nearer than
  // others of its own strip there (review 4, R4-M3).
  if (uDepthOnly > 0.5) {
    float nb = 0.0;
    if (abs(vNearSide.x) > 0.5) {
      vec2 side = vNearSide.x > 0.0 ? vUp : vUn;
      float bound = vNearSide.x > 0.0 ? vB.x : vB.y;
      float t = dot(vQ, side);
      nb = clamp(min(t + 0.5, bound + vNearSide.z * vNearSide.y) - max(t - 0.5, bound), 0.0, 1.0);
    }
    if (k < 0.98 || cov <= 0.0 || cov + nb < 0.98) discard;
    gl_FragColor = vec4(0.0);
    return;
  }
  // Left out only where the mark's own strength across the strip is too faint to show (a glow's far edge), never for a
  // small share of the pixel: many small shares make a whole one (review 3, R3-M3).
  if (k < 0.004 || cov <= 0.0) discard;
  float alpha = abs(uMode - 1.0) < 0.5 || (uUnder > 0.5 && uMode < 0.5) ? over(k, cov) : clamp(k * cov, 0.0, 1.0);
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

/**
 * A mark around each marked light: the one under the pointer a soft disc, cut to the light's share of its strip and
 * blended as the lights are, so the discs of a strip join into one even band of strength uStrength and never pile up.
 * (The chosen place is a band beside its lights: CHOSEN_BAND_FRAGMENT, FX1c, PT4. uRing, a thin ring, is FX1b's P10
 * form, kept for a mark that wants it.) Premultiplied, as the lights.
 */
export const HALO_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uStrength;
uniform float uGray;
uniform float uRing;
varying float vAlpha;
${SHARE_VARYINGS}
${COVER}
void main() {
  float d = length(vQ) / vR;
  float disc = 1.0 - smoothstep(0.55, 1.0, d);
  float ring = smoothstep(0.6, 0.68, d) - smoothstep(0.82, 0.9, d);
  float k = mix(disc, ring, uRing) * uStrength * vAlpha * (1.0 - uGray);
  float a = over(k, share());
  if (a < 0.003) discard;
  gl_FragColor = vec4(uColor * a, a);
}
`;

/**
 * The chosen place (FX1c, PT4; the design's picture of a place): a pale translucent band along its strips, the lights
 * inside it whole, never covered. Two passes over the chosen lights, each a whole disc (uClip 0): CHOSEN_CLEAR_FRAGMENT
 * marks each light's own mark in the stencil and draws nothing; CHOSEN_BAND_FRAGMENT draws a wider disc around each
 * light, only where the stencil is still clear and once per pixel, so the discs join into one even band beside the
 * lights and none of it lies over a light. Told from light by its form (a band, not a dot) and its color (a neutral no
 * light is drawn in).
 */
export const CHOSEN_CLEAR_FRAGMENT = /* glsl */ `
varying vec2 vQ;
varying float vR;
void main() {
  if (length(vQ) > vR) discard;
  gl_FragColor = vec4(0.0);
}
`;

export const CHOSEN_BAND_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uStrength;
uniform float uGray;
varying float vAlpha;
varying vec2 vQ;
varying float vR;
void main() {
  if (length(vQ) > vR) discard;
  gl_FragColor = vec4(uColor, uStrength * vAlpha * (1.0 - uGray));
}
`;

/**
 * A strip drawn as a line: not wired yet, needs repair, to be replaced.
 * Dashes are measured along the strip on the screen: aDist is each end's
 * distance in device pixels (house.ts measures it when the view moves),
 * and uDash one dash and its gap. A varying is interpolated as if it were
 * linear in 3-D; one that is linear on the screen is passed times w and
 * divided by w again, so the dashes stay even along a segment that
 * recedes.
 */
export const DASH_VERTEX = /* glsl */ `
attribute float aDist;
attribute vec3 aColor;
uniform vec2 uShift;
varying float vDistW;
varying float vW;
varying vec3 vColor;
void main() {
  vColor = aColor;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  // A copy of the line moved by whole device pixels (uShift, in clip space per w; 0 for the line itself): the copies
  // together give the line its least width, which a GL line, one device pixel wide, cannot have (HS4).
  gl_Position.xy += uShift * gl_Position.w;
  vDistW = aDist * gl_Position.w;
  vW = gl_Position.w;
}
`;

export const DASH_FRAGMENT = /* glsl */ `
uniform float uDash;
uniform float uOn;
uniform float uGray;
uniform float uFaint;
uniform float uAlpha;
varying float vDistW;
varying float vW;
varying vec3 vColor;
void main() {
  // uOn: the share of the pattern a dash takes (0.55); less where the line's copies lengthen each dash (HS4), so the gap
  // keeps its length and the dashes stay dashes.
  if (fract(vDistW / vW / uDash) > uOn) discard;
  float lum = dot(vColor, vec3(0.2126, 0.7152, 0.0722));
  gl_FragColor = vec4(mix(vColor, vec3(lum * 0.55), uGray), uAlpha * uFaint);
}
`;

/** A mark at one point: the outline's rings (controller not answering), or a tick (repair, replace). */
/**
 * A mark (house.ts, markMaterial): a ring or a tick, drawn uSize buffer pixels across. uLift, in the mark's own sizes,
 * moves it toward the eye along its ray, so it is drawn where it was but nearer by that many of its sizes in the world
 * (uViewH, the buffer's height, gives a pixel's size there): the tick is a flat square facing the eye, and a face its
 * strip lies on, sloping toward the eye, would otherwise cut it where the face is nearer than the square's middle (FX2d:
 * the eave's roof hid a third of repair's tick, and the faint pass seen through the house drew there instead). A wall
 * truly in front still hides it.
 */
export const MARK_VERTEX = /* glsl */ `
uniform float uSize;
uniform float uLevel;
uniform float uLift;
uniform float uViewH;
attribute vec3 aColor;
attribute float aIndex;
varying vec3 vColor;
varying float vFade;
void main() {
  // uLevel (house.ts, ringLevel) thins a chain of marks so they stay about a mark apart, with no step: at level k + f
  // the marks at multiples of 2^(k+1) are whole, those at the other multiples of 2^k fade out as f goes from 0 to 1,
  // and the rest are gone. 0 keeps every mark whole.
  float k = floor(uLevel);
  float step0 = exp2(k);
  float fade = mod(aIndex, step0 * 2.0) > 0.5 ? 1.0 - (uLevel - k) : 1.0;
  if (mod(aIndex, step0) > 0.5 || fade <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  vColor = aColor;
  vFade = fade;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  if (uLift > 0.0) {
    vec4 at = projectionMatrix * mv;
    float d = uLift * uSize * 2.0 * at.w / (projectionMatrix[1][1] * max(uViewH, 1.0));
    if (projectionMatrix[2][3] != 0.0) mv.xyz *= max(0.0, 1.0 - d / max(length(mv.xyz), 1e-6));
    else mv.z += d;
  }
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uSize;
}
`;

/**
 * uShape 0: a ring, the outline drawn as a chain of them; 1: a short upright bar, the tick: 4 by 15 of the point's 18
 * (house.ts, TICK_PX), in a dark rim one wide. The rim keeps the tick's own gray apart from a lit face or line behind it,
 * so repair's and replace's ticks are told apart by their gray wherever they stand (FX2d: on a lit face the tick's
 * gray ran into the face's). Its edges are whole: an even point and whole widths cover the same pixels wherever the
 * point falls, never 3 one time and 4 the next.
 */
export const MARK_FRAGMENT = /* glsl */ `
uniform float uShape;
uniform float uGray;
uniform float uFaint;
varying vec3 vColor;
varying float vFade;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float a;
  float rim = 0.0;
  if (uShape < 0.5) {
    float d = length(c) * 2.0;
    a = smoothstep(0.62, 0.7, d) * (1.0 - smoothstep(0.86, 0.94, d)) * 0.85;
  } else {
    vec2 q = abs(c) * 18.0;
    a = step(q.x, 3.0) * step(q.y, 8.5);
    rim = 1.0 - step(q.x, 2.0) * step(q.y, 7.5);
  }
  a *= uFaint * vFade;
  if (a < 0.01) discard;
  float lum = dot(vColor, vec3(0.2126, 0.7152, 0.0722));
  gl_FragColor = vec4(mix(mix(vColor, vec3(lum * 0.55), uGray), vec3(0.02), rim), a);
}
`;

/** The house's surfaces: roofs (facing up) lighter than walls, from two tokens. */
export const FACE_VERTEX = /* glsl */ `
varying float vUp;
void main() {
  vec3 n = normalize(mat3(modelMatrix) * normal);
  vUp = abs(n.z);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const FACE_FRAGMENT = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uSide;
uniform float uGray;
uniform float uFace;
varying float vUp;
void main() {
  // uFace: 1 as always; under a view, lower, so the dark end of the view's scale clears the house (HS4).
  vec3 col = mix(uSide, uTop, smoothstep(0.3, 0.8, vUp)) * uFace;
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  gl_FragColor = vec4(mix(col, vec3(lum), uGray), 1.0);
}
`;

/** Lines of the drawing: the house's edges, and a plan's drawing as a mask. */
export const EDGE_VERTEX = /* glsl */ `
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const EDGE_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uAlpha;
void main() {
  gl_FragColor = vec4(uColor, uAlpha);
}
`;

/** A plan drawing, its own colors dropped: where it has ink, the edge token. */
export const PLAN_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const PLAN_FRAGMENT = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uColor;
uniform float uAlpha;
varying vec2 vUv;
void main() {
  float ink = texture2D(uMap, vUv).a;
  if (ink < 0.02) discard;
  gl_FragColor = vec4(uColor, ink * uAlpha);
}
`;

/** The lights' layer (house.ts, lightTarget) laid over the picture: a quad over the whole buffer, read texel for pixel. */
export const LAYER_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const LAYER_FRAGMENT = /* glsl */ `
uniform sampler2D uLayer;
uniform sampler2D uBehind;
uniform float uHasBehind;
varying vec2 vUv;
void main() {
  // The sum of the lights' colors by their shares, and of their shares: where the shares come to more than a pixel, the
  // colors divided by them (their mixture) at full coverage; a layer of bytes never holds more than one. Under it, the
  // lights through the house (their own layer, on half floats), filling what the lights in front leave.
  vec4 c = texture2D(uLayer, vUv);
  c = c.a > 1.0 ? c / c.a : c;
  if (uHasBehind > 0.5) c += texture2D(uBehind, vUv) * (1.0 - c.a);
  gl_FragColor = c;
}
`;
