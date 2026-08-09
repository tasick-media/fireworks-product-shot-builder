// Shape catalogue. Each entry declares its numeric parameters (always in mm)
// and the UI builds itself from this — adding a shape means adding an entry
// here plus a layout builder in layout.js.

export const SHAPES = {
  box: {
    id: 'box',
    name: 'Box / Cake',
    blurb: 'Straight-sided rectangular device. Most repeaters and cakes.',
    // 24 x 24 x 32 grid glyph, drawn by the UI
    glyph: 'box',
    params: [
      { key: 'L', label: 'Length', hint: 'front panel width', def: 152.4, min: 5, max: 2000 },
      { key: 'W', label: 'Width', hint: 'depth, front to back', def: 101.6, min: 5, max: 2000 },
      { key: 'H', label: 'Height', def: 139.7, min: 5, max: 2000 },
    ],
  },

  taperedBox: {
    id: 'taperedBox',
    name: 'Tapered Box',
    blurb: 'Rectangular device with a smaller (or larger) top. Four flat panels.',
    glyph: 'tapered',
    params: [
      { key: 'L1', label: 'Bottom length', def: 152.4, min: 5, max: 2000 },
      { key: 'W1', label: 'Bottom width', def: 152.4, min: 5, max: 2000 },
      { key: 'L2', label: 'Top length', def: 101.6, min: 1, max: 2000 },
      { key: 'W2', label: 'Top width', def: 101.6, min: 1, max: 2000 },
      { key: 'H', label: 'Height', def: 177.8, min: 5, max: 2000 },
    ],
  },

  cylinder: {
    id: 'cylinder',
    name: 'Cylinder / Tube',
    blurb: 'Roman candles, tubes, straight fountains.',
    glyph: 'cylinder',
    params: [
      { key: 'D', label: 'Diameter', def: 76.2, min: 2, max: 2000 },
      { key: 'H', label: 'Height', def: 203.2, min: 5, max: 2000 },
    ],
  },

  cone: {
    id: 'cone',
    name: 'Cone / Tapered Tube',
    blurb: 'Cone fountains. Set the top diameter to 0 for a sharp point.',
    glyph: 'cone',
    params: [
      { key: 'D1', label: 'Bottom diameter', def: 127, min: 2, max: 2000 },
      { key: 'D2', label: 'Top diameter', hint: '0 = sharp point', def: 25.4, min: 0, max: 2000 },
      { key: 'H', label: 'Height', def: 152.4, min: 5, max: 2000 },
    ],
  },
};

export const SHAPE_LIST = Object.values(SHAPES);

/** Defaults for a shape, as a plain {key: mm} object. */
export function defaultParams(shapeId) {
  const out = {};
  for (const p of SHAPES[shapeId].params) out[p.key] = p.def;
  return out;
}

// Starting points sized from real consumer-fireworks classes. These are
// deliberately round numbers in inches — that is how they get spec'd.
export const PRESETS = [
  { name: '500g cake — 6 × 4 × 5.5 in', shape: 'box', params: { L: 152.4, W: 101.6, H: 139.7 } },
  { name: '500g cake — 8 × 8 × 6 in', shape: 'box', params: { L: 203.2, W: 203.2, H: 152.4 } },
  { name: '200g cake — 4 × 4 × 4.5 in', shape: 'box', params: { L: 101.6, W: 101.6, H: 114.3 } },
  { name: 'Tall cake — 6 × 6 × 12 in', shape: 'box', params: { L: 152.4, W: 152.4, H: 304.8 } },
  {
    name: 'Tapered cake — 6 → 4 sq, 7 in tall',
    shape: 'taperedBox',
    params: { L1: 152.4, W1: 152.4, L2: 101.6, W2: 101.6, H: 177.8 },
  },
  { name: 'Roman candle — 0.8 × 15 in', shape: 'cylinder', params: { D: 20.3, H: 381 } },
  { name: 'Tube fountain — 3 × 8 in', shape: 'cylinder', params: { D: 76.2, H: 203.2 } },
  { name: 'Cone fountain — 5 → 1 in, 6 in tall', shape: 'cone', params: { D1: 127, D2: 25.4, H: 152.4 } },
  { name: 'Cone fountain — 3 in, sharp point', shape: 'cone', params: { D1: 76.2, D2: 0, H: 127 } },
];
