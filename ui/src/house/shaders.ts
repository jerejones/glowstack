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
 * The lights: one point per light. A sprite is three dots wide, so a lit
 * light has room for its glow; an off one is a small gray disc. Dots are
 * thinned to one in every uStride along a strip, and a dot whose stretch
 * holds a dead light is left out: the gap.
 */
export const DOTS_VERTEX = /* glsl */ `
uniform float uSize;
uniform float uStride;
uniform float uTryOn;
uniform float uAnyChosen;
uniform float uMarkBit;
attribute vec3 aColor;
attribute float aIndex;
attribute float aNextDead;
attribute float aKind;
attribute float aMark;
varying vec3 vColor;
varying float vLit;
varying float vAlpha;
void main() {
  bool kept = mod(aIndex, uStride) < 0.5 && aNextDead >= uStride;
  float lit = step(8.0 / 255.0, max(aColor.r, max(aColor.g, aColor.b)));
  // aKind: 0 a working strip's light; 1 a strip not wired yet (faint dots
  // only where a try-on lights it); 2 a strip drawn as a line, never a
  // dot; 3 a light with no position, never drawn.
  float alpha;
  if (uMarkBit > 0.5) {
    // The halo pass: only lights with that mark, whatever their strip.
    alpha = aKind > 2.5 ? 0.0 : step(0.5, mod(floor(aMark / uMarkBit), 2.0));
  } else {
    alpha = aKind < 0.5 ? 1.0 : (aKind < 1.5 ? 0.66 * uTryOn * lit : 0.0);
    // With a place chosen, the rest steps back.
    if (uAnyChosen > 0.5 && mod(aMark, 2.0) < 0.5) alpha *= 0.35;
  }
  if (!kept || alpha <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  vColor = aColor;
  vLit = lit;
  vAlpha = alpha;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = uSize * 3.0;
}
`;

export const DOTS_FRAGMENT = /* glsl */ `
uniform vec3 uOff;
uniform float uGray;
uniform float uFaint;
uniform float uGlow;
varying vec3 vColor;
varying float vLit;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  vec3 col;
  float a;
  if (vLit > 0.5) {
    // A lit light reads at a glance at the studio's zoom (FX2, S23): a fuller core and a stronger glow than before,
    // never weaker than a try-on's preview of the same look, which draws the same way.
    float core = 1.0 - smoothstep(0.28, 0.38, d);
    float glow = exp(-d * d * 6.0) * 0.75 * uGlow * (1.0 - uGray);
    col = vColor;
    a = max(core, glow);
  } else {
    col = uOff;
    a = (1.0 - smoothstep(0.25, 0.3, d)) * 0.9;
  }
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, vec3(lum * 0.55), uGray);
  a *= vAlpha * uFaint;
  if (a < 0.01) discard;
  gl_FragColor = vec4(col, a);
}
`;

/**
 * A mark around each marked light: the one under the pointer a soft disc. (The chosen place is a band beside its
 * lights: CHOSEN_BAND_FRAGMENT, FX1c, PT4. uRing, a thin ring, is FX1b's P10 form, kept for a mark that wants it.)
 */
export const HALO_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uStrength;
uniform float uGray;
uniform float uRing;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float disc = 1.0 - smoothstep(0.55, 1.0, d);
  float ring = smoothstep(0.6, 0.68, d) - smoothstep(0.82, 0.9, d);
  float a = mix(disc, ring, uRing) * uStrength * vAlpha * (1.0 - uGray);
  if (a < 0.005) discard;
  gl_FragColor = vec4(uColor, a);
}
`;

/**
 * The chosen place (FX1c, PT4; the design's picture of a place): a pale translucent band along its strips, the lights
 * inside it whole, never covered. Two passes over the chosen lights: CHOSEN_CLEAR_FRAGMENT marks each light's own
 * sprite in the stencil and draws nothing; CHOSEN_BAND_FRAGMENT draws a wider disc around each light, only where the
 * stencil is still clear and once per pixel, so the discs join into one even band beside the lights and none of it
 * lies over a light. Told from light by its form (a band, not a dot) and its color (a neutral no light is drawn in).
 */
export const CHOSEN_CLEAR_FRAGMENT = /* glsl */ `
void main() {
  if (length(gl_PointCoord - 0.5) * 2.0 > 1.0) discard;
  gl_FragColor = vec4(0.0);
}
`;

export const CHOSEN_BAND_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uStrength;
uniform float uGray;
varying float vAlpha;
void main() {
  if (length(gl_PointCoord - 0.5) * 2.0 > 1.0) discard;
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
uniform float uStride;
uniform float uLift;
uniform float uViewH;
attribute vec3 aColor;
attribute float aIndex;
varying vec3 vColor;
void main() {
  if (mod(aIndex, uStride) > 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  vColor = aColor;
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
  a *= uFaint;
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
