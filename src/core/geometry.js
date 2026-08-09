// Turns a layout into a THREE.BufferGeometry.
//
// There is deliberately only ONE builder for every shape. It walks each patch
// on a regular (s, t) grid, asking the patch where that point lives in 3D and
// where it lives on the template sheet. UVs are just the sheet position
// divided by the sheet size, so the texture lands exactly where the artwork
// was drawn.
//
// Object space is millimetres: the product stands on y = 0 and is centred on X/Z.

import * as THREE from 'three';

const EPS = 1e-3;

function normalFromDerivatives(patch, s, t, e) {
  const s0 = Math.max(0, s - e),
    s1 = Math.min(1, s + e);
  const t0 = Math.max(0, t - e),
    t1 = Math.min(1, t + e);
  const A = patch.to3D(s0, t),
    B = patch.to3D(s1, t);
  const C = patch.to3D(s, t0),
    D = patch.to3D(s, t1);
  const ax = B[0] - A[0],
    ay = B[1] - A[1],
    az = B[2] - A[2];
  const bx = D[0] - C[0],
    by = D[1] - C[1],
    bz = D[2] - C[2];
  // Patches are authored so this cross product points out of the product.
  const nx = ay * bz - az * by;
  const ny = az * bx - ax * bz;
  const nz = ax * by - ay * bx;
  const len = Math.hypot(nx, ny, nz);
  if (!(len > 1e-9)) return null;
  return [nx / len, ny / len, nz / len];
}

/**
 * Normal at (s,t), with a fallback for degenerate spots — most importantly the
 * apex of a sharp cone, where the surface collapses to a point and the
 * derivative vanishes.
 */
function surfaceNormal(patch, s, t) {
  let n = normalFromDerivatives(patch, s, t, EPS);
  if (n) return n;
  const si = Math.min(1 - 4 * EPS, Math.max(4 * EPS, s));
  const ti = Math.min(1 - 4 * EPS, Math.max(4 * EPS, t));
  n = normalFromDerivatives(patch, si, ti, EPS);
  return n || [0, 1, 0];
}

const sameSpot = (a, b) =>
  Math.abs(a.P[0] - b.P[0]) < 1e-6 && Math.abs(a.P[1] - b.P[1]) < 1e-6 && Math.abs(a.P[2] - b.P[2]) < 1e-6;

export function buildGeometry(layout) {
  const { wMm, hMm } = layout.canvas;
  const positions = [];
  const normals = [];
  const uvs = [];
  // Group ranges let the UI highlight or isolate individual panels later.
  const groups = [];

  const push = (v) => {
    positions.push(v.P[0], v.P[1], v.P[2]);
    normals.push(v.N[0], v.N[1], v.N[2]);
    uvs.push(v.U, v.V);
  };
  const tri = (a, b, c) => {
    if (sameSpot(a, b) || sameSpot(b, c) || sameSpot(a, c)) return; // collapsed at an apex
    push(a);
    push(b);
    push(c);
  };

  for (const patch of layout.patches) {
    const start = positions.length / 3;
    const ns = Math.max(1, patch.seg?.s ?? 1);
    const nt = Math.max(1, patch.seg?.t ?? 1);

    const rows = [];
    for (let j = 0; j <= nt; j++) {
      const row = [];
      for (let i = 0; i <= ns; i++) {
        const s = i / ns;
        const t = j / nt;
        const P = patch.to3D(s, t);
        const M = patch.toMm(s, t);
        const N = patch.normalMode === 'fixed' ? patch.fixedNormal.slice() : surfaceNormal(patch, s, t);
        row.push({ P, N, U: M[0] / wMm, V: 1 - M[1] / hMm });
      }
      rows.push(row);
    }

    for (let j = 0; j < nt; j++) {
      for (let i = 0; i < ns; i++) {
        const a = rows[j][i];
        const b = rows[j][i + 1];
        const c = rows[j + 1][i + 1];
        const d = rows[j + 1][i];
        if (patch.flip) {
          tri(a, d, b);
          tri(b, d, c);
        } else {
          tri(a, b, d);
          tri(b, c, d);
        }
      }
    }

    groups.push({ id: patch.id, label: patch.label, start, count: positions.length / 3 - start });
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  geo.userData.panels = groups;
  return geo;
}
