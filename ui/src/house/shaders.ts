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
 * of the strip: from halfway to the light before to halfway to the light after. Inside the cut it is today's dot: a lit
 * light a core with a glow three dots wide, an off one a small gray disc. Where lights are far apart on the screen
 * nothing is cut and each is a round dot; as they come nearer the cuts narrow each one to its share, so a strip far off
 * is an unbroken line in which every light still has its own color, and no pixel is covered by two lights of a straight
 * strip (nothing piles up). Nothing changes at a threshold: the cut follows the zoom. In front, lit lights are drawn
 * in a pass of their own blended by the brighter of what is there and the light (house.ts), so where marks still meet
 * (a strip crossing itself on the screen, two strips side by side far off) the brightest light shows and none add up.
 *
 * Three things keep what is true near true far. A lit light beside a dark one reaches at least uLitLeast along the
 * strip, so one lit light among dark ones is still seen when its share is less than a pixel. An off light's disc
 * narrows to a line uLine across as the lights close up, so a dark strip far off is a thin gray line, not a gray bar.
 * A dead light is never drawn, and the lights round it stop at least uGap/2 short of it, so it stays a gap.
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
uniform float uLitLeast;
uniform float uGap;
uniform float uTryOn;
uniform float uAnyChosen;
uniform float uMarkBit;
uniform float uOnly;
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
varying vec3 vColor;
varying float vLit;
varying float vAlpha;
varying vec2 vQ;
varying vec2 vWin;
varying float vR;
varying float vPitch;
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
  }
  // uOnly: the lights' own pass draws lit lights (1) and off ones (2) apart, each blended its own way (house.ts).
  if (uMarkBit < 0.5 && uOnly > 0.5 && (uOnly < 1.5 ? lit < 0.5 : lit > 0.5)) alpha = 0.0;
  // A dead light is a gap: never drawn.
  if (aDead.y < 0.5 || alpha <= 0.0) { cull(); return; }
  vec4 c = projectionMatrix * modelViewMatrix * vec4(aCenter, 1.0);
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
  float pp = length(sp - s);
  float pn = length(sn - s);
  float lo = -1e4;
  float hi = 1e4;
  float pitch = 1e4;
  if (uClip > 0.5) {
    // The light's share: halfway to each neighbor.
    if (hp) { lo = min(0.0, dot(sp - s, dir)) * 0.5; pitch = pp; }
    if (hn) { hi = max(0.0, dot(sn - s, dir)) * 0.5; pitch = min(pitch, pn); }
    // A lit light beside a dark one reaches uLitLeast along the strip at least. In the pass that takes the brighter
    // (uOnly 1), one beside a lit one reaches half a pixel past the halfway point, so every pixel along the strip is
    // wholly some light's: a share of a pixel would be taken alone there, not added to its neighbor's.
    if (lit > 0.5 && uMarkBit < 0.5) {
      float seam = abs(uOnly - 1.0) < 0.5 ? 0.5 : 0.0;
      if (hp) lo = litOf(aColorPrev) < 0.5 ? min(lo, -uLitLeast * 0.5) : lo - seam;
      if (hn) hi = litOf(aColorNext) < 0.5 ? max(hi, uLitLeast * 0.5) : hi + seam;
    }
    // The gap round a dead light: a light's own share, or uGap where that is less.
    float ap = hp ? pp : pn;
    float an = hn ? pn : pp;
    if (aDead.y < 65000.0 && (hp || hn)) hi = min(hi, aDead.y * an - max(an, uGap) * 0.5);
    if (aDead.x < 65000.0 && (hp || hn)) lo = max(lo, -(aDead.x * ap - max(ap, uGap) * 0.5));
    if (hi - lo <= 0.0) { cull(); return; }
  }
  // The quad: the mark's share along (a pixel more each way, for its soft ends), its whole width across.
  float along = position.x < 0.0 ? max(lo, -R) - 1.0 : min(hi, R) + 1.0;
  float across = position.y * R;
  vec2 off = dir * along + vec2(-dir.y, dir.x) * across;
  gl_Position = c;
  gl_Position.xy += off / (uView * 0.5) * c.w;
  vQ = vec2(along, across);
  vWin = vec2(lo, hi);
  vR = R;
  vPitch = pitch;
  vColor = aColor;
  vLit = lit;
  vAlpha = alpha;
}
`;

/** The share of a pixel inside the light's own share of the strip (vWin, along), for the fragment shaders. */
const COVER = /* glsl */ `
float cover() {
  return clamp(vWin.y - vQ.x + 0.5, 0.0, 1.0) * clamp(vQ.x - vWin.x + 0.5, 0.0, 1.0);
}
`;

export const LIGHTS_FRAGMENT = /* glsl */ `
uniform vec3 uOff;
uniform float uGray;
uniform float uFaint;
uniform float uGlow;
uniform float uSize;
uniform float uLine;
uniform float uMax;
varying vec3 vColor;
varying float vLit;
varying float vAlpha;
varying vec2 vQ;
varying vec2 vWin;
varying float vR;
varying float vPitch;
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
    // A lit light reads at a glance at the studio's zoom (FX2, S23): a fuller core and a stronger glow than before,
    // never weaker than a try-on's preview of the same look, which draws the same way. As the lights close up into a
    // line the glow goes, so a strip far off is its lights' cores side by side, as bright as one is near, and the
    // glows of a crowd of strips do not add up to a white haze.
    float core = 1.0 - smoothstep(0.28, 0.38, d);
    float glow = exp(-d * d * 6.0) * 0.75 * uGlow * (1.0 - uGray) * near;
    col = vColor;
    a = max(core, glow);
  } else {
    // An off light: a small gray disc while lights stand two dots apart or more, narrowing to a line uLine across as
    // they close up to a dot apart, so a dark strip far off is a thin gray line and never a gray bar.
    float disc = 1.0 - smoothstep(0.25, 0.3, d);
    float line = clamp(uLine + 0.5 - abs(vQ.y), 0.0, 1.0);
    col = uOff;
    a = mix(line, disc, near) * 0.9;
  }
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, vec3(lum * 0.55), uGray);
  a *= vAlpha * uFaint * cover();
  if (a < 0.004) discard;
  // uMax: blended by taking the brighter (house.ts), which reads the color as already weighted by its strength.
  gl_FragColor = uMax > 0.5 ? vec4(col * a, a) : vec4(col, a);
}
`;

/**
 * A mark around each marked light: the one under the pointer a soft disc, cut to the light's share of its strip as the
 * light is, so the discs of a strip far off join into one even band and never pile up. (The chosen place is a band
 * beside its lights: CHOSEN_BAND_FRAGMENT, FX1c, PT4. uRing, a thin ring, is FX1b's P10 form, kept for a mark that
 * wants it.)
 */
export const HALO_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uStrength;
uniform float uGray;
uniform float uRing;
varying float vAlpha;
varying vec2 vQ;
varying vec2 vWin;
varying float vR;
${COVER}
void main() {
  float d = length(vQ) / vR;
  float disc = 1.0 - smoothstep(0.55, 1.0, d);
  float ring = smoothstep(0.6, 0.68, d) - smoothstep(0.82, 0.9, d);
  float a = mix(disc, ring, uRing) * uStrength * vAlpha * (1.0 - uGray) * cover();
  if (a < 0.005) discard;
  gl_FragColor = vec4(uColor, a);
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
