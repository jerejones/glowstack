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
 * A pixel shows one light: the closest (FX12; the owner, 2026-11-17: "Far off color mixing: Show the closest color for
 * that pixel."). Every mark that reaches a pixel offers its own color there, at its own strength, and the pixel keeps
 * the one whose light's center on the screen is nearest the pixel's center (the depth of the lights' layer holds that
 * distance: LIGHTS_FRAGMENT, house.ts), never a blend of two. Lit or off, as it is: an off light's gray line where it is
 * closest, even beside a lit one. Where strips stand at different depths the nearer strip's lights come first (a depth
 * pass of every light's core, uPush: those behind it by more than its allowance are seen as through the house), and the
 * lights through the house come after every light in front. A dead light is never drawn, and the lights round it stop
 * at least uGap/2 short of it, so it stays a gap. An off light's disc narrows to a line uLine across as the lights close
 * up, so a dark strip far off is a thin gray line.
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
uniform float uPush;
uniform float uPushMin;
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
attribute float aStrip;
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
varying vec3 vNearSide;
flat varying vec2 vC;
flat varying float vZ;
flat varying vec2 vDir;
flat varying vec2 vUpS;
flat varying vec2 vUnS;
varying float vStrip;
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
  // The light before is a neighbor and not dead; how many lights back the strip runs so (to a dead one, at most 255).
  // The halo passes draw a strip's marked lights as one run (HALO_FRAGMENT, before()).
  bool prevIn = hp && aDead.x > 1.5;
  float back = max(aDead.x - 1.0, 0.0);
  float mask = back < 8.0 ? exp2(back) - 1.0 : 255.0;
  float runBack = min(255.0, back);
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
  // uPush: the depth pass of the lights' cores stands each a little further off along its ray, by as much as its own
  // strip goes off in depth across a pixel and a half of the screen about it (and uPushMin, for the depth buffer's
  // steps), at most uPush: so lights of one run that share a pixel are all in front, and a strip in front of another,
  // nearer by more than that, hides it however little nearer (review 2, R2-M1).
  // vNearSide: which of its neighbors' sides is nearer the eye, how far apart the lights are that way, and how many
  // there are (to a dead one): the depth pass writes a light's depth where it and the lights of its strip on that side
  // fill the pixel. So the light that writes it is its strip's farthest there, and no light of a strip is put behind
  // its own however far the strip goes off in depth across the pixel (end-on), whichever way along it its lights are
  // numbered (FX9 review 4, R4-M3).
  vec4 cz = c;
  bool persp = projectionMatrix[2][3] != 0.0;
  float z = persp ? length(mv.xyz) : -mv.z;
  float slope = 0.0;
  vNearSide = vec3(0.0);
  if (uPush > 0.0) {
    // Nearer by the depth the depth buffer orders by (along the view's axis), not by the distance from the eye, which
    // orders a strip across the view and off to its side the other way.
    float zp = 1e9;
    float zn = 1e9;
    if (hp) { vec4 m = modelViewMatrix * vec4(aPrev, 1.0); zp = -m.z; slope = max(slope, abs((persp ? length(m.xyz) : -m.z) - z) / max(pp, 1e-3)); }
    if (hn) { vec4 m = modelViewMatrix * vec4(aNext, 1.0); zn = -m.z; slope = max(slope, abs((persp ? length(m.xyz) : -m.z) - z) / max(pn, 1e-3)); }
    // A side counted only where its neighbor is nearer: a light with none (a strip's nearest end, a corner pointing at
    // the eye) writes its depth only where its own share fills the pixel, or it would put its strip behind it.
    float zc = -mv.z;
    bool nextIn = hn && aDead.y > 1.5;
    if (prevIn && zp <= zc && (!nextIn || zp <= zn)) vNearSide = vec3(1.0, pp, min(back, 255.0));
    else if (nextIn && zn <= zc) vNearSide = vec3(-1.0, pn, min(aDead.y - 1.0, 255.0));
    float push = min(uPush, uPushMin + 1.5 * slope);
    vec4 m = mv;
    if (persp) m.xyz *= 1.0 + push / max(z, 1e-6);
    else m.z -= push;
    cz = projectionMatrix * m;
  }
  gl_Position = cz;
  gl_Position.xy += off / (uView * 0.5) * cz.w;
  vQ = vec2(along, across);
  // The light's center on the screen, in the buffer's pixels as gl_FragCoord counts them (LIGHTS_FRAGMENT: which light
  // is closest). Not interpolated (flat), so it is the same at every pixel and however the quad is laid.
  vC = s + uView * 0.5;
  // And its strip's way there and its share's bounds' directions, on the screen: LIGHTS_FRAGMENT works out where the
  // pixel is in the light's own frame from these and gl_FragCoord, so the same light gives the same answer at a pixel
  // whichever way its strip is numbered (an interpolated offset rounds as the quad is laid).
  vZ = -mv.z;
  vDir = dir;
  vUpS = up;
  vUnS = un;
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
  vColor = aColor;
  vLit = lit;
  vAlpha = alpha;
  vStrip = aStrip;
}
`;

/**
 * share() is how much of the pixel lies inside the light's own share of the strip: how far the pixel's middle is inside
 * each bound (vB, toward vUp and vUn), each counted up to half a pixel (LIGHTS_FRAGMENT works out the same from
 * gl_FragCoord).
 * The hover halo, one color blended over the picture, is drawn so its discs join into one even band and never pile
 * up: over(k) is the strength to blend a mark of strength k so that a strip's marked lights in a pixel come out as
 * one band: its share, divided by what the lights before it in the strip left uncovered (before(): each of the eight
 * before (vMask) its step's length (vStep) of the pixel beyond the bound, in turn, and past them as far as the strip
 * runs so (vRun)).
 */
const COVER = /* glsl */ `
float share() {
  return clamp(min(vB.x - dot(vQ, vUp), 0.5) + min(vB.y - dot(vQ, vUn), 0.5), 0.0, 1.0);
}
`;

const HALO_COVER = /* glsl */ `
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
flat varying vec2 vC;
`;

/**
 * The lights' colors, premultiplied, on the lights' layer (house.ts), drawn with no blending: each pixel keeps the
 * fragment that passes the depth test last, and the depth each writes says how close its light is (uKey), so the pixel
 * keeps the closest light's color at that light's strength, whatever order they come in (FX12).
 *
 * The depth a fragment writes: the distance on the screen from the pixel's center to its light's center, in buffer
 * pixels, over KEY_PX, put in the first half of the depth's range for a light in front and in the second for one seen
 * through the house (behind what uFront holds there, the house's surfaces or the cores of the nearest strip, and not of
 * its own strip: uFrontStrip), so a light in front is always kept over one through the house. The pixel's center is taken a
 * small fixed step off (uTie), so two lights the same distance from it, as on a regular grid, are told apart by where
 * they are and not by the order they are drawn in; a light further off stands a hundredth of a pixel further for each
 * meter, so lights at one point on the screen (many far off, to the float's last place) go by their depth, the nearer
 * kept; and two at one place go by their colors. The depth is a 32-bit float (house.ts), fine enough to tell them apart.
 *
 * uDepthOnly: the depth pass of the lights' cores (in front of the house's surfaces), which keeps only what is wholly
 * covered, and writes which strip is nearest there (uFrontStrip).
 */
export const LIGHTS_FRAGMENT = /* glsl */ `
uniform vec3 uOff;
uniform float uGray;
uniform float uFaint;
uniform float uBehindFaint;
uniform float uBehindOn;
uniform float uGlow;
uniform float uSize;
uniform float uLine;
uniform float uDepthOnly;
uniform sampler2D uFront;
uniform sampler2D uFrontStrip;
uniform vec2 uView;
uniform vec2 uTie;
uniform float uKey;
varying float vStrip;
flat varying float vZ;
flat varying vec2 vDir;
flat varying vec2 vUpS;
flat varying vec2 vUnS;
varying vec3 vColor;
varying float vLit;
varying float vAlpha;
varying float vPitch;
${SHARE_VARYINGS}
void main() {
  // Where the pixel is from the light: along its strip and across, and toward each bound of its share.
  vec2 dp = gl_FragCoord.xy - vC;
  vec2 q = vec2(dot(dp, vDir), dot(dp, vec2(-vDir.y, vDir.x)));
  float tUp = dot(dp, vUpS);
  float tUn = dot(dp, vUnS);
  float r = length(q);
  float d = r / vR;
  // Behind what is nearest there (the house's surfaces, or another strip's cores): seen as through the house. Never
  // behind its own strip's: a strip's lights are all at one place in depth for this (a strip end-on, or lying over
  // itself), and its closest light shows.
  float behind = 0.0;
  if (uDepthOnly < 0.5) {
    vec2 at = gl_FragCoord.xy / uView;
    vec2 id = floor(texture2D(uFrontStrip, at).rg * 255.0 + 0.5);
    float own = abs(id.x + id.y * 256.0 - vStrip - 1.0) < 0.5 ? 1.0 : 0.0;
    behind = step(texture2D(uFront, at).r + 1e-7, gl_FragCoord.z) * (1.0 - own);
    if (behind > 0.5 && uBehindOn < 0.5) discard;
  }
  // How far apart the lights stand: 1 at two dots apart or more (each its own dot, as near), 0 at a dot apart or less
  // (a strip of them is one line).
  float near = clamp((vPitch - uSize) / uSize, 0.0, 1.0);
  vec3 col;
  float a;
  if (vLit > 0.5) {
    // A lit light reads at a glance at the studio's zoom (FX2, S23): a full core and a glow, never weaker than a
    // try-on's preview of the same look, which draws the same way. As the lights close up into a line the glow goes, so
    // a strip far off is its lights' cores side by side, as bright as one is near.
    // Closed up into a line with the lights a pixel or more apart (from half a pixel), a core is whole along the strip
    // within its own share and round past its ends, measured from them; under half a pixel apart it is round.
    float beyond = max(0.0, max(tUp - vB.x, tUn - vB.y));
    float whole = (1.0 - near) * clamp(vPitch * 2.0 - 1.0, 0.0, 1.0);
    float core = 1.0 - smoothstep(0.28, 0.38, mix(r, length(vec2(beyond, q.y)), whole) / vR);
    float glow = exp(-d * d * 6.0) * 0.75 * mix(uGlow, 0.5, behind) * (1.0 - uGray) * near;
    col = vColor;
    a = max(core, glow);
  } else {
    // An off light: a small gray disc while lights stand two dots apart or more, narrowing to a line uLine across as
    // they close up to a dot apart, so a dark strip far off is a thin gray line and never a gray bar.
    float disc = 1.0 - smoothstep(0.25, 0.3, d);
    float line = clamp(uLine + 0.5 - abs(q.y), 0.0, 1.0);
    col = uOff;
    a = mix(line, disc, near);
  }
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, vec3(lum * 0.55), uGray);
  // How much of the pixel the light's own share of its strip covers: a light is drawn only where its share reaches the
  // pixel, so a lit light's glow stops where its neighbor's share begins, and of the lights whose shares reach a pixel
  // the closest is kept (uKey).
  float cov = clamp(min(vB.x - tUp, 0.5) + min(vB.y - tUn, 0.5), 0.0, 1.0);
  float k = a * vAlpha * mix(uFaint, uBehindFaint, behind);
  // The depth pass: a core whole across the strip, where it and the lights of its strip on its nearer side (vNearSide,
  // the strip as drawn, lit or off) cover the pixel whole: so each pixel along a strip gets the depth of its farthest
  // light that fills it, never of one that only reaches into its edge (FX9 after review 3), and never one nearer than
  // others of its own strip there (review 4, R4-M3).
  if (uDepthOnly > 0.5) {
    float nb = 0.0;
    if (abs(vNearSide.x) > 0.5) {
      float bound = vNearSide.x > 0.0 ? vB.x : vB.y;
      float t = vNearSide.x > 0.0 ? tUp : tUn;
      nb = clamp(min(t + 0.5, bound + vNearSide.z * vNearSide.y) - max(t - 0.5, bound), 0.0, 1.0);
    }
    if (k < 0.98 || cov <= 0.0 || cov + nb < 0.98) discard;
    // Which strip is nearest there, one more than its number (none: 0, the house's surfaces), in two bytes.
    float id = vStrip + 1.0;
    gl_FragColor = vec4(mod(id, 256.0) / 255.0, floor(id / 256.0) / 255.0, 0.0, 1.0);
    // Its own depth, written: a shader that writes gl_FragDepth anywhere must on every path, or the depth is undefined.
    gl_FragDepth = gl_FragCoord.z;
    return;
  }
  // Left out only where the mark's own strength is too faint to show (a glow's far edge, a disc's outside).
  if (k < 0.004 || cov <= 0.0) discard;
  float alpha = clamp(k, 0.0, 1.0);
  // A hundredth of a pixel a meter further for a light further off: lights the same distance on the screen (many far
  // off fall on one point, to the float's last place) go by their depth, the nearer kept. And two lights at one place
  // (a strip out and back over itself) go by their colors, never by their numbers: lit before off, then by red, green
  // and blue weighed 3, 2, 1, under a hundred-thousandth of a pixel.
  float hue = vLit > 0.5 ? 0.5 + dot(vColor, vec3(3.0, 2.0, 1.0)) / 12.0 : 0.0;
  float dist = length(gl_FragCoord.xy + uTie - vC) + vZ * 1e-2 + (1.0 - hue) * 1e-5;
  gl_FragDepth = 0.5 * behind + 0.5 * min(max(dist, 0.0) / uKey, 1.0);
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
${HALO_COVER}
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
varying vec2 vUv;
void main() {
  // Each pixel one light's color at its strength, premultiplied (LIGHTS_FRAGMENT): laid over the picture as it is.
  gl_FragColor = texture2D(uLayer, vUv);
}
`;
