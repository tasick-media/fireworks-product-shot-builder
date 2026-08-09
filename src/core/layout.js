// ---------------------------------------------------------------------------
// THE SINGLE SOURCE OF TRUTH
//
// buildLayout() flattens a shape into a set of 2D "patches" laid out on a
// template sheet, measured in millimetres. Every patch carries two functions:
//
//     toMm(s, t)  -> [x, y]      where it sits on the template sheet
//     to3D(s, t)  -> [x, y, z]   where it sits on the product
//
// The template exporter draws using toMm. The geometry builder assigns UVs
// using toMm and positions using to3D. Because both read the same object,
// the printed artwork and the 3D texture can never drift out of alignment.
//
// Conventions
//   * Sheet space: origin top-left, +x right, +y DOWN (like a bitmap).
//   * Object space: Y up, the product sits on y = 0, centred on X/Z.
//     +Z faces the camera (the "front" of the product).
//   * Patch params s,t are both 0..1. s runs left-to-right across the patch
//     on the sheet; t runs BOTTOM-to-top (t=0 is the bottom of the patch).
//   * Patches are written so that cross(dP/ds, dP/dt) points OUT of the
//     product. The geometry builder relies on this for correct winding.
// ---------------------------------------------------------------------------

import { mmToPx, pxToMm } from './units.js';

const TAU = Math.PI * 2;
const ARC_SEGMENTS = 160;

export const DEFAULT_TEMPLATE_SETTINGS = {
  dpi: 300,
  bleedMm: 3, // artwork extends this far past the cut line
  safeMm: 4, // keep text inside this
  gutterMm: 6, // gap between separate pieces
  marginMm: 6, // gap between artwork and the sheet edge
  infoBandMm: 30, // strip along the bottom for the spec block and legend
};

// --- small polygon helpers --------------------------------------------------

function centroid(pts) {
  let x = 0,
    y = 0;
  for (const p of pts) {
    x += p[0];
    y += p[1];
  }
  return [x / pts.length, y / pts.length];
}

function lineIntersect(a, b) {
  const det = a.dx * -b.dy - a.dy * -b.dx;
  if (Math.abs(det) < 1e-9) return null;
  const rx = b.px - a.px,
    ry = b.py - a.py;
  const u = (rx * -b.dy - ry * -b.dx) / det;
  return [a.px + a.dx * u, a.py + a.dy * u];
}

/** Offset a convex polygon. d > 0 moves edges toward the centroid (inward). */
function offsetPolygon(pts, d) {
  if (d === 0) return pts.map((p) => p.slice());
  const c = centroid(pts);
  const n = pts.length;
  const lines = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i],
      b = pts[(i + 1) % n];
    let ex = b[0] - a[0],
      ey = b[1] - a[1];
    const len = Math.hypot(ex, ey) || 1;
    ex /= len;
    ey /= len;
    let nx = -ey,
      ny = ex;
    if ((c[0] - a[0]) * nx + (c[1] - a[1]) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    lines.push({ px: a[0] + nx * d, py: a[1] + ny * d, dx: ex, dy: ey });
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = lineIntersect(lines[(i - 1 + n) % n], lines[i]);
    out.push(p || pts[i].slice());
  }
  return out;
}

const rectPoly = (x, y, w, h) => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];

function circlePoly(cx, cy, r, segs = ARC_SEGMENTS) {
  const pts = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * TAU;
    pts.push([cx + r * Math.sin(a), cy + r * Math.cos(a)]);
  }
  return pts;
}

/** Ring sector between two radii over an angle range. Angle 0 points +y (down). */
function sectorPoly(cx, cy, rA, rB, a0, a1, segs = ARC_SEGMENTS) {
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const a = a0 + ((a1 - a0) * i) / segs;
    pts.push([cx + rA * Math.sin(a), cy + rA * Math.cos(a)]);
  }
  for (let i = segs; i >= 0; i--) {
    const a = a0 + ((a1 - a0) * i) / segs;
    pts.push([cx + rB * Math.sin(a), cy + rB * Math.cos(a)]);
  }
  return pts;
}

/** Sector inset by `d` on all four sides. Straight edges follow a = a0 + d/r. */
function sectorInset(cx, cy, rOut, rIn, a0, a1, d, segs = ARC_SEGMENTS) {
  const ro = Math.max(rIn + 0.01, rOut - d);
  const ri = Math.min(ro - 0.01, rIn + d);
  const pts = [];
  const push = (r, a) => pts.push([cx + r * Math.sin(a), cy + r * Math.cos(a)]);
  const lo = (r) => a0 + d / Math.max(r, 0.01);
  const hi = (r) => a1 - d / Math.max(r, 0.01);
  if (hi(ro) <= lo(ro)) return null; // inset swallowed the patch
  for (let i = 0; i <= segs; i++) push(ro, lo(ro) + ((hi(ro) - lo(ro)) * i) / segs);
  for (let i = segs; i >= 0; i--) push(ri, lo(ri) + ((hi(ri) - lo(ri)) * i) / segs);
  return pts;
}

function bboxOf(listOfPolys) {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const poly of listOfPolys) {
    for (const p of poly) {
      if (p[0] < x0) x0 = p[0];
      if (p[1] < y0) y0 = p[1];
      if (p[0] > x1) x1 = p[0];
      if (p[1] > y1) y1 = p[1];
    }
  }
  return { x0, y0, x1, y1 };
}

// --- patch factories --------------------------------------------------------
// Each returns a patch whose toMm covers the region it draws on the sheet.

function rectPatch({ id, label, piece, x, y, w, h, to3D, seg = { s: 1, t: 1 }, note }) {
  return {
    id,
    label,
    piece,
    kind: 'rect',
    seg,
    note,
    normalMode: 'cross',
    flip: false,
    outline: rectPoly(x, y, w, h),
    anchor: [x + w / 2, y + h / 2],
    dims: { kind: 'rect', w, h },
    // t=0 is the BOTTOM of the panel, which is the larger y on the sheet.
    toMm: (s, t) => [x + s * w, y + (1 - t) * h],
    to3D,
    _inset: (d) => rectPoly(x + d, y + d, Math.max(0.01, w - 2 * d), Math.max(0.01, h - 2 * d)),
  };
}

/** Isosceles trapezoid standing on a baseline: bottom edge `b`, top edge `a`, height `ht`. */
function trapezoidPatch({ id, label, piece, cx, yBase, b, a, ht, to3D, seg = { s: 1, t: 1 }, note }) {
  const toMm = (s, t) => {
    const w = b + t * (a - b);
    return [cx - w / 2 + s * w, yBase - t * ht];
  };
  const outline = [toMm(0, 0), toMm(1, 0), toMm(1, 1), toMm(0, 1)];
  // finalize() translates `outline` in place, so the inset must work from an
  // untouched copy — otherwise the safe area picks up the shift twice.
  const pristine = outline.map((p) => p.slice());
  return {
    id,
    label,
    piece,
    kind: 'quad',
    seg,
    note,
    normalMode: 'cross',
    flip: false,
    outline,
    anchor: [cx, yBase - ht * 0.5],
    dims: { kind: 'trapezoid', b, a, ht },
    toMm,
    to3D,
    _inset: (d) => offsetPolygon(pristine, d),
  };
}

/**
 * A circular cap. Parameterised polar so it shares the seam angle with the
 * curved body: s runs around the circle starting at the back, t is radius.
 * `sign` is +1 for the top cap and -1 for the bottom (mirrors the sheet Y).
 */
function discPatch({ id, label, piece, cx, cy, r, y3, sign, seg = { s: 128, t: 3 }, note }) {
  return {
    id,
    label,
    piece,
    kind: 'disc',
    seg,
    note,
    normalMode: 'fixed',
    fixedNormal: [0, sign, 0],
    // Top cap winds the other way round once viewed from above.
    flip: sign > 0,
    outline: circlePoly(cx, cy, r),
    anchor: [cx, cy],
    dims: { kind: 'disc', d: r * 2 },
    toMm: (s, t) => {
      const a = Math.PI + TAU * s;
      const rr = t * r;
      return [cx + rr * Math.sin(a), cy - sign * rr * Math.cos(a)];
    },
    to3D: (s, t) => {
      const a = Math.PI + TAU * s;
      const rr = t * r;
      return [rr * Math.sin(a), y3, rr * Math.cos(a)];
    },
    _inset: (d) => (r - d > 0.05 ? circlePoly(cx, cy, r - d) : null),
  };
}

// --- shape layout builders --------------------------------------------------
// Each builds pieces + patches anywhere in sheet space; finalize() then
// normalises the whole thing against the sheet margin.

function boxLayout(p, st) {
  const { L, W, H } = p;
  const g = st.gutterMm;
  const patches = [];
  const pieces = [];

  // The four sides print as one continuous strip — that is how a real wrap
  // label is produced, and it keeps artwork unbroken across the corners.
  const sides = [
    { id: 'front', label: 'FRONT', w: L, to3D: (s, t) => [-L / 2 + s * L, t * H, W / 2] },
    { id: 'right', label: 'RIGHT', w: W, to3D: (s, t) => [L / 2, t * H, W / 2 - s * W] },
    { id: 'back', label: 'BACK', w: L, to3D: (s, t) => [L / 2 - s * L, t * H, -W / 2] },
    { id: 'left', label: 'LEFT', w: W, to3D: (s, t) => [-L / 2, t * H, -W / 2 + s * W] },
  ];

  const stripW = 2 * (L + W);
  const folds = [];
  let x = 0;
  for (let i = 0; i < sides.length; i++) {
    const f = sides[i];
    patches.push(rectPatch({ ...f, piece: 'wrap', x, y: 0, h: H }));
    x += f.w;
    if (i < sides.length - 1) folds.push([[x, 0], [x, H]]);
  }
  pieces.push({
    id: 'wrap',
    label: 'Wrap — 4 sides',
    outline: rectPoly(0, 0, stripW, H),
    bleedOutline: rectPoly(-st.bleedMm, -st.bleedMm, stripW + 2 * st.bleedMm, H + 2 * st.bleedMm),
    folds,
  });

  // Caps sit on a second row.
  const capY = H + g;
  const caps = [
    {
      id: 'top',
      label: 'TOP',
      x: 0,
      to3D: (s, t) => [-L / 2 + s * L, H, W / 2 - t * W],
    },
    {
      id: 'bottom',
      label: 'BOTTOM',
      x: L + g,
      to3D: (s, t) => [-L / 2 + s * L, 0, -W / 2 + t * W],
    },
  ];
  for (const c of caps) {
    patches.push(rectPatch({ id: c.id, label: c.label, piece: c.id, x: c.x, y: capY, w: L, h: W, to3D: c.to3D }));
    pieces.push({
      id: c.id,
      label: c.label,
      outline: rectPoly(c.x, capY, L, W),
      bleedOutline: rectPoly(c.x - st.bleedMm, capY - st.bleedMm, L + 2 * st.bleedMm, W + 2 * st.bleedMm),
      folds: [],
    });
  }

  return {
    pieces,
    patches,
    notes: ['The four side panels print as one continuous strip. Artwork may run straight across the fold lines.'],
    warnings: [],
  };
}

function taperedBoxLayout(p, st) {
  const { L1, W1, L2, W2, H } = p;
  const g = st.gutterMm;
  const patches = [];
  const pieces = [];
  const warnings = [];

  // A tapered box cannot be unrolled into one flat strip, so each wall is its
  // own panel. Panel height is the true slant height of that wall.
  const htLR = Math.hypot(H, (W1 - W2) / 2); // front/back lean in the W direction
  const htFB = Math.hypot(H, (L1 - L2) / 2); // left/right lean in the L direction

  const Lt = (t) => L1 + t * (L2 - L1);
  const Wt = (t) => W1 + t * (W2 - W1);

  const walls = [
    { id: 'front', label: 'FRONT', b: L1, a: L2, ht: htLR, to3D: (s, t) => [-Lt(t) / 2 + s * Lt(t), t * H, Wt(t) / 2] },
    { id: 'right', label: 'RIGHT', b: W1, a: W2, ht: htFB, to3D: (s, t) => [Lt(t) / 2, t * H, Wt(t) / 2 - s * Wt(t)] },
    { id: 'back', label: 'BACK', b: L1, a: L2, ht: htLR, to3D: (s, t) => [Lt(t) / 2 - s * Lt(t), t * H, -Wt(t) / 2] },
    { id: 'left', label: 'LEFT', b: W1, a: W2, ht: htFB, to3D: (s, t) => [-Lt(t) / 2, t * H, -Wt(t) / 2 + s * Wt(t)] },
  ];

  const baseline = Math.max(htLR, htFB);
  let x = 0;
  for (const w of walls) {
    const slot = Math.max(w.b, w.a);
    const patch = trapezoidPatch({
      id: w.id,
      label: w.label,
      piece: w.id,
      cx: x + slot / 2,
      yBase: baseline,
      b: w.b,
      a: w.a,
      ht: w.ht,
      to3D: w.to3D,
      seg: { s: 1, t: 1 },
    });
    patches.push(patch);
    pieces.push({
      id: w.id,
      label: w.label,
      outline: patch.outline.map((q) => q.slice()),
      bleedOutline: offsetPolygon(patch.outline, -st.bleedMm),
      folds: [],
    });
    x += slot + g;
  }

  const capY = baseline + g;
  const caps = [
    { id: 'top', label: 'TOP', L: L2, W: W2, x: 0, to3D: (s, t) => [-L2 / 2 + s * L2, H, W2 / 2 - t * W2] },
    { id: 'bottom', label: 'BOTTOM', L: L1, W: W1, x: L2 + g, to3D: (s, t) => [-L1 / 2 + s * L1, 0, -W1 / 2 + t * W1] },
  ];
  for (const c of caps) {
    if (c.L < 0.05 || c.W < 0.05) continue;
    patches.push(rectPatch({ id: c.id, label: c.label, piece: c.id, x: c.x, y: capY, w: c.L, h: c.W, to3D: c.to3D }));
    pieces.push({
      id: c.id,
      label: c.label,
      outline: rectPoly(c.x, capY, c.L, c.W),
      bleedOutline: rectPoly(c.x - st.bleedMm, capY - st.bleedMm, c.L + 2 * st.bleedMm, c.W + 2 * st.bleedMm),
      folds: [],
    });
  }

  if (Math.abs(L1 - L2) < 0.01 && Math.abs(W1 - W2) < 0.01) {
    warnings.push('Top and bottom are the same size — the Box shape gives a cleaner single-strip template.');
  }

  return {
    pieces,
    patches,
    notes: ['Tapered walls print as four separate panels. Panel height is the true slant height, not the vertical height.'],
    warnings,
  };
}

function cylinderLayout(p, st) {
  const { D, H } = p;
  const R = D / 2;
  const g = st.gutterMm;
  const wrapW = Math.PI * D;
  const patches = [];
  const pieces = [];

  // Seam sits at the back, so the front of the tube lands dead centre of the
  // strip — the natural place for the main artwork.
  patches.push(
    rectPatch({
      id: 'side',
      label: 'WRAP',
      piece: 'wrap',
      x: 0,
      y: 0,
      w: wrapW,
      h: H,
      seg: { s: 192, t: 1 },
      to3D: (s, t) => {
        const a = Math.PI + TAU * s;
        return [R * Math.sin(a), t * H, R * Math.cos(a)];
      },
    })
  );
  pieces.push({
    id: 'wrap',
    label: 'Wrap',
    outline: rectPoly(0, 0, wrapW, H),
    bleedOutline: rectPoly(-st.bleedMm, -st.bleedMm, wrapW + 2 * st.bleedMm, H + 2 * st.bleedMm),
    folds: [],
  });

  const capY = H + g + R;
  const caps = [
    { id: 'top', label: 'TOP', cx: R, y3: H, sign: 1 },
    { id: 'bottom', label: 'BOTTOM', cx: R + 2 * R + g, y3: 0, sign: -1 },
  ];
  for (const c of caps) {
    patches.push(discPatch({ id: c.id, label: c.label, piece: c.id, cx: c.cx, cy: capY, r: R, y3: c.y3, sign: c.sign }));
    pieces.push({
      id: c.id,
      label: c.label,
      outline: circlePoly(c.cx, capY, R),
      bleedOutline: circlePoly(c.cx, capY, R + st.bleedMm),
      folds: [],
    });
  }

  return {
    pieces,
    patches,
    notes: [
      `Wrap width is π × diameter. The seam is at the BACK, so the front of the tube is at the centre of the strip.`,
    ],
    warnings: [],
  };
}

function coneLayout(p, st) {
  const { D1, D2, H } = p;
  const R1 = D1 / 2;
  const R2 = D2 / 2;
  const g = st.gutterMm;
  const warnings = [];
  const dR = R1 - R2;

  if (Math.abs(dR) < 0.05) {
    // Degenerate: it is a cylinder. Nudge so the maths stays finite and warn.
    warnings.push('Top and bottom diameters are equal — use the Cylinder shape instead.');
    return cylinderLayout({ D: D1, H }, st);
  }

  const slant = Math.hypot(H, dR);
  const absR = Math.abs(dR);
  const Lb = (slant * R1) / absR; // sheet radius of the bottom edge
  const Lt = (slant * R2) / absR; // sheet radius of the top edge
  const theta = (TAU * absR) / slant; // how much of a full circle the sector covers

  const a0 = -theta / 2;
  const a1 = theta / 2;
  const rOut = Math.max(Lb, Lt);
  const rIn = Math.min(Lb, Lt);

  const Rt = (t) => R1 + t * (R2 - R1);
  const patches = [];
  const pieces = [];

  const side = {
    id: 'side',
    label: 'WRAP',
    piece: 'wrap',
    kind: 'sector',
    seg: { s: 192, t: 4 },
    normalMode: 'cross',
    flip: false,
    outline: sectorPoly(0, 0, Lb, Lt, a0, a1),
    anchor: [
      ((Lb + Lt) / 2) * Math.sin((a0 + a1) / 2),
      ((Lb + Lt) / 2) * Math.cos((a0 + a1) / 2),
    ],
    dims: { kind: 'sector', rOut, rIn, theta, slant, d1: D1, d2: D2 },
    toMm: (s, t) => {
      const a = a0 + s * theta;
      const r = Lb + t * (Lt - Lb);
      return [r * Math.sin(a), r * Math.cos(a)];
    },
    to3D: (s, t) => {
      const a = Math.PI + TAU * s;
      const r = Rt(t);
      return [r * Math.sin(a), t * H, r * Math.cos(a)];
    },
    _inset: (d) => sectorInset(0, 0, rOut, rIn, a0, a1, d),
  };
  patches.push(side);
  pieces.push({
    id: 'wrap',
    label: 'Wrap',
    outline: side.outline.map((q) => q.slice()),
    bleedOutline: sectorPoly(
      0,
      0,
      Lb + st.bleedMm * Math.sign(Lb - Lt || 1),
      Lt - st.bleedMm * Math.sign(Lb - Lt || 1),
      a0 - st.bleedMm / rOut,
      a1 + st.bleedMm / rOut
    ),
    folds: [],
  });

  // Caps below the sector, both centred on one row. The row has to clear the
  // LARGER of the two discs — on a flared cone that is the top one.
  const bb = bboxOf([side.outline]);
  const capY = bb.y1 + g + Math.max(R1, R2) + st.bleedMm;
  patches.push(discPatch({ id: 'bottom', label: 'BOTTOM', piece: 'bottom', cx: bb.x0 + R1, cy: capY, r: R1, y3: 0, sign: -1 }));
  pieces.push({
    id: 'bottom',
    label: 'BOTTOM',
    outline: circlePoly(bb.x0 + R1, capY, R1),
    bleedOutline: circlePoly(bb.x0 + R1, capY, R1 + st.bleedMm),
    folds: [],
  });

  if (R2 > 0.05) {
    const cx = bb.x0 + 2 * R1 + g + R2;
    patches.push(discPatch({ id: 'top', label: 'TOP', piece: 'top', cx, cy: capY, r: R2, y3: H, sign: 1 }));
    pieces.push({
      id: 'top',
      label: 'TOP',
      outline: circlePoly(cx, capY, R2),
      bleedOutline: circlePoly(cx, capY, R2 + st.bleedMm),
      folds: [],
    });
  }

  return {
    pieces,
    patches,
    notes: [
      'The cone wrap is a fan (a slice of a ring), not a rectangle. Its straight edges join at the BACK of the cone.',
    ],
    warnings,
  };
}

const BUILDERS = {
  box: boxLayout,
  taperedBox: taperedBoxLayout,
  cylinder: cylinderLayout,
  cone: coneLayout,
};

// --- normalisation ----------------------------------------------------------

function translatePoly(poly, dx, dy) {
  for (const p of poly) {
    p[0] += dx;
    p[1] += dy;
  }
}

/**
 * Shift everything so the artwork sits `margin` in from the top-left, then
 * size the sheet. The sheet is grown to land on whole pixels at the chosen
 * DPI so that mm -> px -> UV stays exact.
 */
function finalize(spec, shapeId, params, st) {
  const margin = Math.max(st.marginMm, st.bleedMm + 1);
  const polys = [];
  for (const pc of spec.pieces) {
    polys.push(pc.outline);
    if (pc.bleedOutline) polys.push(pc.bleedOutline);
  }
  const bb = bboxOf(polys);
  const dx = margin - bb.x0;
  const dy = margin - bb.y0;

  for (const pc of spec.pieces) {
    translatePoly(pc.outline, dx, dy);
    if (pc.bleedOutline) translatePoly(pc.bleedOutline, dx, dy);
    for (const f of pc.folds) translatePoly(f, dx, dy);
  }
  for (const pa of spec.patches) {
    translatePoly(pa.outline, dx, dy);
    pa.anchor = [pa.anchor[0] + dx, pa.anchor[1] + dy];
    const rawToMm = pa.toMm;
    pa.toMm = (s, t) => {
      const q = rawToMm(s, t);
      return [q[0] + dx, q[1] + dy];
    };
    const rawInset = pa._inset;
    pa.safeOutline = (() => {
      const poly = rawInset ? rawInset(st.safeMm) : null;
      if (!poly) return null;
      translatePoly(poly, dx, dy);
      return poly;
    })();
    delete pa._inset;
  }

  let wMm = bb.x1 - bb.x0 + 2 * margin;
  // The spec block lives in a reserved strip below every patch, so nothing in
  // it is ever mapped onto the product even if the artist forgets to hide it.
  let hMm = bb.y1 - bb.y0 + 2 * margin + st.infoBandMm;
  const wPx = Math.max(2, Math.round(mmToPx(wMm, st.dpi)));
  const hPx = Math.max(2, Math.round(mmToPx(hMm, st.dpi)));
  // Snap the sheet to those exact pixel counts so UVs are pixel-true.
  wMm = pxToMm(wPx, st.dpi);
  hMm = pxToMm(hPx, st.dpi);

  return {
    shapeId,
    params: { ...params },
    settings: { ...st },
    canvas: { wMm, hMm, wPx, hPx },
    pieces: spec.pieces,
    patches: spec.patches,
    notes: spec.notes || [],
    warnings: spec.warnings || [],
  };
}

/**
 * Build the full layout for a shape.
 * @param {string} shapeId
 * @param {Object} params  dimensions in mm
 * @param {Object} settings  template settings (dpi, bleed, safe, gutter, margin)
 */
export function buildLayout(shapeId, params, settings = DEFAULT_TEMPLATE_SETTINGS) {
  const st = { ...DEFAULT_TEMPLATE_SETTINGS, ...settings };
  const builder = BUILDERS[shapeId];
  if (!builder) throw new Error(`Unknown shape: ${shapeId}`);

  // Neighbouring pieces each grow by the bleed amount, so the gap between cut
  // lines has to clear two bleeds or the bleed areas merge into each other.
  const minGutter = 2 * st.bleedMm + 1.5;
  const raised = st.gutterMm < minGutter;
  if (raised) st.gutterMm = minGutter;

  const layout = finalize(builder(params, st), shapeId, params, st);
  if (raised) {
    layout.notes.push(
      `Gutter widened to ${st.gutterMm.toFixed(1)} mm so the bleed areas of neighbouring pieces stay separate.`
    );
  }
  return layout;
}

/** Object-space bounding height, used to frame the camera. */
export function layoutHeight(layout) {
  const p = layout.params;
  return p.H ?? 100;
}
