// Headless correctness check for the flattening.
//
// The whole tool rests on one claim: the template sheet is a TRUE unrolling of
// the product surface. If that holds, artwork drawn at a measured size on the
// sheet appears at exactly that size on the product.
//
// Mathematically the claim is that toMm and to3D have the same first
// fundamental form (E, F, G) at every point — i.e. the map between them is an
// isometry. That is what this script measures, along with UV bounds, outward
// normals, and triangle winding.
//
//   node tools/verify-geometry.mjs

import { buildLayout, DEFAULT_TEMPLATE_SETTINGS } from '../src/core/layout.js';
import { buildGeometry } from '../src/core/geometry.js';

const CASES = [
  ['box', { L: 152.4, W: 101.6, H: 139.7 }],
  ['box', { L: 20, W: 300, H: 45 }],
  ['taperedBox', { L1: 152.4, W1: 152.4, L2: 101.6, W2: 101.6, H: 177.8 }],
  ['taperedBox', { L1: 90, W1: 200, L2: 160, W2: 60, H: 120 }], // flares one way, tapers the other
  ['taperedBox', { L1: 100, W1: 100, L2: 100, W2: 40, H: 150 }], // taper on one axis only
  ['cylinder', { D: 76.2, H: 203.2 }],
  ['cylinder', { D: 20.3, H: 381 }],
  ['cone', { D1: 127, D2: 25.4, H: 152.4 }],
  ['cone', { D1: 76.2, D2: 0, H: 127 }], // sharp point
  ['cone', { D1: 40, D2: 120, H: 100 }], // flared / inverted
  ['cone', { D1: 200, D2: 10, H: 25 }], // very shallow: sector angle near a full turn
];

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len3 = (a) => Math.hypot(a[0], a[1], a[2]);

function pointInPoly(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function distToSeg(p, a, b) {
  const vx = b[0] - a[0],
    vy = b[1] - a[1];
  const L2 = vx * vx + vy * vy;
  let t = L2 ? ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / L2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * vx), p[1] - (a[1] + t * vy));
}

const distToPoly = (p, poly) =>
  Math.min(...poly.map((_, i) => distToSeg(p, poly[i], poly[(i + 1) % poly.length])));

function segsCross(a, b, c, d) {
  const s = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return s(a, b, c) !== s(a, b, d) && s(c, d, a) !== s(c, d, b);
}

/** Overlap test good enough for the convex pieces this tool produces. */
function polysOverlap(A, B) {
  for (const p of A) if (pointInPoly(p, B)) return true;
  for (const p of B) if (pointInPoly(p, A)) return true;
  for (let i = 0; i < A.length; i++)
    for (let j = 0; j < B.length; j++)
      if (segsCross(A[i], A[(i + 1) % A.length], B[j], B[(j + 1) % B.length])) return true;
  return false;
}

const results = [];
let failures = 0;

function check(name, ok, detail) {
  results.push({ name, ok, detail });
  if (!ok) failures++;
}

for (const [shapeId, params] of CASES) {
  const label = `${shapeId} ${JSON.stringify(params)}`;
  const layout = buildLayout(shapeId, params, DEFAULT_TEMPLATE_SETTINGS);

  // ---- 1. isometry: first fundamental form matches on the sheet and in 3D ----
  let worstRel = 0;
  let worstAt = '';
  let area3 = 0;
  let area2 = 0;

  for (const patch of layout.patches) {
    const e = 1e-4;
    const N = 9;
    for (let i = 1; i < N; i++) {
      for (let j = 1; j < N; j++) {
        const s = i / N;
        const t = j / N;

        const P3s = sub(patch.to3D(s + e, t), patch.to3D(s - e, t)).map((v) => v / (2 * e));
        const P3t = sub(patch.to3D(s, t + e), patch.to3D(s, t - e)).map((v) => v / (2 * e));
        const m1 = patch.toMm(s + e, t);
        const m0 = patch.toMm(s - e, t);
        const n1 = patch.toMm(s, t + e);
        const n0 = patch.toMm(s, t - e);
        const P2s = [(m1[0] - m0[0]) / (2 * e), (m1[1] - m0[1]) / (2 * e), 0];
        const P2t = [(n1[0] - n0[0]) / (2 * e), (n1[1] - n0[1]) / (2 * e), 0];

        const forms = [
          ['E', dot3(P3s, P3s), dot3(P2s, P2s)],
          ['F', dot3(P3s, P3t), dot3(P2s, P2t)],
          ['G', dot3(P3t, P3t), dot3(P2t, P2t)],
        ];
        const scale = Math.max(dot3(P3s, P3s), dot3(P3t, P3t), 1);
        for (const [k, a, b] of forms) {
          const rel = Math.abs(a - b) / scale;
          if (rel > worstRel) {
            worstRel = rel;
            worstAt = `${patch.id}.${k} s=${s.toFixed(2)} t=${t.toFixed(2)} 3d=${a.toFixed(4)} sheet=${b.toFixed(4)}`;
          }
        }

        const w = 1 / (N * N);
        area3 += len3(cross3(P3s, P3t)) * w;
        area2 += Math.abs(P2s[0] * P2t[1] - P2s[1] * P2t[0]) * w;
      }
    }
  }
  check(`${label} · isometric flattening`, worstRel < 1e-5, `worst ${worstRel.toExponential(2)} @ ${worstAt}`);
  check(
    `${label} · surface area matches sheet area`,
    Math.abs(area3 - area2) / Math.max(area3, 1) < 1e-6,
    `3D ${area3.toFixed(2)} mm² vs sheet ${area2.toFixed(2)} mm²`
  );

  // ---- 2. every patch stays inside the sheet ----
  let inside = true;
  for (const patch of layout.patches) {
    for (let i = 0; i <= 12; i++)
      for (let j = 0; j <= 12; j++) {
        const [x, y] = patch.toMm(i / 12, j / 12);
        if (x < -1e-6 || y < -1e-6 || x > layout.canvas.wMm + 1e-6 || y > layout.canvas.hMm + 1e-6) inside = false;
      }
  }
  check(`${label} · patches inside the sheet`, inside, `sheet ${layout.canvas.wMm.toFixed(1)} × ${layout.canvas.hMm.toFixed(1)} mm`);

  // ---- 3. guide outlines sit inside the panels they belong to ----
  let safeOut = 0;
  let safeDist = 0;
  let checked = 0;
  for (const patch of layout.patches) {
    if (!patch.safeOutline) continue;
    for (const p of patch.safeOutline) {
      checked++;
      if (!pointInPoly(p, patch.outline)) safeOut++;
      const d = distToPoly(p, patch.outline);
      if (d < layout.settings.safeMm * 0.7 || d > layout.settings.safeMm * 1.45) safeDist++;
    }
  }
  check(`${label} · safe area inside its panel`, safeOut === 0, `${safeOut} of ${checked} vertices outside`);
  check(`${label} · safe area inset by ~${layout.settings.safeMm} mm`, safeDist === 0, `${safeDist} of ${checked} off`);

  // Pieces must not have their bleed areas run into each other.
  let bleedClash = '';
  for (let i = 0; i < layout.pieces.length && !bleedClash; i++) {
    for (let j = i + 1; j < layout.pieces.length; j++) {
      const a = layout.pieces[i];
      const b = layout.pieces[j];
      if (!a.bleedOutline || !b.bleedOutline) continue;
      if (polysOverlap(a.bleedOutline, b.bleedOutline)) {
        bleedClash = `${a.id} ↔ ${b.id}`;
        break;
      }
    }
  }
  check(`${label} · bleed areas do not collide`, !bleedClash, bleedClash || 'clear');

  // ---- 4. geometry: UVs in range, normals outward, winding consistent ----
  const geo = buildGeometry(layout);
  const pos = geo.getAttribute('position').array;
  const nor = geo.getAttribute('normal').array;
  const uv = geo.getAttribute('uv').array;
  const triCount = pos.length / 9;

  let uvBad = 0;
  for (let i = 0; i < uv.length; i++) if (uv[i] < -1e-6 || uv[i] > 1 + 1e-6) uvBad++;
  check(`${label} · UVs within 0..1`, uvBad === 0, `${uvBad} of ${uv.length} components out of range`);

  // All four shapes are convex, so an outward normal must point away from the
  // centroid of the bounding box.
  const cy = params.H / 2;
  let outwardBad = 0;
  let windBad = 0;
  let degenerate = 0;
  for (let t = 0; t < triCount; t++) {
    const o = t * 9;
    const a = [pos[o], pos[o + 1], pos[o + 2]];
    const b = [pos[o + 3], pos[o + 4], pos[o + 5]];
    const c = [pos[o + 6], pos[o + 7], pos[o + 8]];
    const fn = cross3(sub(b, a), sub(c, a));
    const fl = len3(fn);
    if (fl < 1e-9) {
      degenerate++;
      continue;
    }
    const fnn = fn.map((v) => v / fl);
    for (let k = 0; k < 3; k++) {
      const p = [pos[o + k * 3], pos[o + k * 3 + 1], pos[o + k * 3 + 2]];
      const n = [nor[o + k * 3], nor[o + k * 3 + 1], nor[o + k * 3 + 2]];
      if (dot3(n, sub(p, [0, cy, 0])) <= 1e-9) outwardBad++;
    }
    // Winding must agree with the shading normal, or the surface renders inside out.
    const vn = [nor[o], nor[o + 1], nor[o + 2]];
    if (dot3(fnn, vn) < 0.5) windBad++;
  }
  check(`${label} · normals point outward`, outwardBad === 0, `${outwardBad} bad of ${triCount * 3} vertices`);
  check(`${label} · winding matches normals`, windBad === 0, `${windBad} bad of ${triCount} triangles`);
  check(`${label} · no degenerate triangles`, degenerate === 0, `${degenerate} degenerate`);
}

const pad = Math.max(...results.map((r) => r.name.length));
for (const r of results) {
  console.log(`${r.ok ? ' ok ' : 'FAIL'}  ${r.name.padEnd(pad)}  ${r.detail}`);
}
console.log(`\n${results.length - failures}/${results.length} checks passed`);
process.exit(failures ? 1 : 0);
