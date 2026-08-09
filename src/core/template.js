// Draws the artwork template from a layout.
//
// The same draw routine feeds two backends — a bitmap canvas (for Photoshop /
// GIMP / Affinity) and an SVG string sized in real millimetres (for
// Illustrator). Writing it once means the two can never disagree.

import { mmToPx, formatSize, formatLen, trim, mmToIn } from './units.js';

export const INK = {
  sheet: '#ffffff',
  bleed: '#ece7f2',
  panel: '#ffffff',
  cut: '#111111',
  fold: '#1f6feb',
  safe: '#1a9e5c',
  bleedEdge: '#e0457b',
  label: '#a9a3b2',
  sublabel: '#c3bdcc',
  info: '#3a3542',
  infoDim: '#7d7689',
  rule: '#ded8e6',
};

// --- backends ---------------------------------------------------------------

class CanvasBackend {
  constructor(ctx, k) {
    this.ctx = ctx;
    this.k = k; // px per mm
  }
  _dash(dash) {
    this.ctx.setLineDash((dash || []).map((d) => d * this.k));
  }
  poly(pts, o = {}) {
    if (!pts || pts.length < 2) return;
    const { ctx, k } = this;
    ctx.beginPath();
    ctx.moveTo(pts[0][0] * k, pts[0][1] * k);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0] * k, pts[i][1] * k);
    if (o.close !== false) ctx.closePath();
    if (o.fill) {
      ctx.fillStyle = o.fill;
      ctx.fill();
    }
    if (o.stroke) {
      ctx.strokeStyle = o.stroke;
      ctx.lineWidth = Math.max(1, (o.width || 0.3) * k);
      this._dash(o.dash);
      ctx.stroke();
      this._dash(null);
    }
  }
  line(a, b, o = {}) {
    this.poly([a, b], { ...o, close: false, fill: null });
  }
  text(str, x, y, o = {}) {
    const { ctx, k } = this;
    ctx.fillStyle = o.color || INK.info;
    ctx.font = `${o.weight || 400} ${o.size * k}px ui-sans-serif, "Segoe UI", Helvetica, Arial, sans-serif`;
    ctx.textAlign = o.align || 'center';
    ctx.textBaseline = o.baseline || 'middle';
    ctx.fillText(str, x * k, y * k);
  }
}

class SvgBackend {
  constructor() {
    this.parts = [];
  }
  _attrs(o) {
    let a = '';
    if (o.fill) a += ` fill="${o.fill}"`;
    else a += ' fill="none"';
    if (o.stroke) {
      a += ` stroke="${o.stroke}" stroke-width="${o.width || 0.3}"`;
      if (o.dash) a += ` stroke-dasharray="${o.dash.join(' ')}"`;
    }
    return a;
  }
  poly(pts, o = {}) {
    if (!pts || pts.length < 2) return;
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(3)},${p[1].toFixed(3)}`).join(' ');
    this.parts.push(`<path d="${d}${o.close === false ? '' : ' Z'}"${this._attrs(o)}/>`);
  }
  line(a, b, o = {}) {
    this.poly([a, b], { ...o, close: false, fill: null });
  }
  text(str, x, y, o = {}) {
    const anchor = o.align === 'left' ? 'start' : o.align === 'right' ? 'end' : 'middle';
    const esc = String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    this.parts.push(
      `<text x="${x.toFixed(3)}" y="${y.toFixed(3)}" font-family="Helvetica, Arial, sans-serif" ` +
        `font-size="${o.size}" font-weight="${o.weight || 400}" fill="${o.color || INK.info}" ` +
        `text-anchor="${anchor}" dominant-baseline="${o.baseline === 'top' ? 'hanging' : 'middle'}">${esc}</text>`
    );
  }
  toString(wMm, hMm, bg) {
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${wMm.toFixed(3)}mm" height="${hMm.toFixed(3)}mm" ` +
      `viewBox="0 0 ${wMm.toFixed(3)} ${hMm.toFixed(3)}">\n` +
      (bg ? `<rect x="0" y="0" width="${wMm.toFixed(3)}" height="${hMm.toFixed(3)}" fill="${bg}"/>\n` : '') +
      this.parts.join('\n') +
      `\n</svg>\n`
    );
  }
}

// --- the drawing itself -----------------------------------------------------

/** Rough text width so labels can shrink to fit their panel. */
const estWidth = (str, size) => String(str).length * size * 0.56;

function drawPanelLabel(g, patch, unit) {
  const [cx, cy] = patch.anchor;
  const d = patch.dims;
  let sub = '';
  let box = { w: 40, h: 20 };
  if (d.kind === 'rect') {
    sub = formatSize(d.w, d.h, unit);
    box = { w: d.w, h: d.h };
  } else if (d.kind === 'trapezoid') {
    sub = `${formatLen(d.b, unit)} → ${formatLen(d.a, unit)} · slant ${formatLen(d.ht, unit)}`;
    box = { w: Math.min(d.b, d.a), h: d.ht };
  } else if (d.kind === 'disc') {
    sub = `⌀ ${formatLen(d.d, unit)}`;
    box = { w: d.d * 0.9, h: d.d * 0.9 };
  } else if (d.kind === 'sector') {
    sub = `slant ${formatLen(d.slant, unit)} · ${trim((d.theta * 180) / Math.PI, 1)}°`;
    box = { w: (d.rOut - d.rIn) * 1.4, h: (d.rOut - d.rIn) * 1.4 };
  }

  let size = Math.min(box.h / 4.5, 11);
  size = Math.max(2.2, size);
  while (estWidth(patch.label, size) > box.w * 0.85 && size > 2.2) size *= 0.9;

  g.text(patch.label, cx, cy - size * 0.35, { size, color: INK.label, weight: 700, align: 'center' });

  let subSize = size * 0.42;
  while (estWidth(sub, subSize) > box.w * 0.92 && subSize > 1.6) subSize *= 0.9;
  if (subSize > 1.8) {
    g.text(sub, cx, cy + size * 0.62, { size: subSize, color: INK.sublabel, align: 'center' });
  }
}

/** Draw text at `size`, shrinking it until it fits `maxW`. Skipped if hopeless. */
function fitText(g, str, x, y, maxW, size, o = {}) {
  let s = size;
  while (estWidth(str, s) > maxW && s > 1.5) s *= 0.92;
  if (s <= 1.5 && estWidth(str, s) > maxW) return 0;
  g.text(str, x, y, { ...o, size: s });
  return s;
}

function drawInfoBand(g, layout, opts) {
  const { wMm, hMm } = layout.canvas;
  const band = layout.settings.infoBandMm;
  const top = hMm - band;
  const m = layout.settings.marginMm;
  const unit = opts.unit || 'mm';
  const usable = wMm - 2 * m;

  g.line([m, top + 1], [wMm - m, top + 1], { stroke: INK.rule, width: 0.25 });

  const dimText = Object.entries(layout.params)
    .map(([k, v]) => `${k} ${formatLen(v, unit)}`)
    .join('   ');

  const legend = [
    ['Cut / panel edge', INK.cut, null],
    ['Fold', INK.fold, [2, 1.4]],
    ['Safe area', INK.safe, [1.6, 1.4]],
    ['Bleed edge', INK.bleedEdge, [1.2, 1.2]],
  ];
  // On a wide sheet the legend sits to the right of the spec text; on a narrow
  // one it drops to its own row underneath.
  const legendAside = usable > 165;
  const textW = legendAside ? usable - 70 : usable;

  let y = top + 6;
  fitText(g, opts.title || 'Untitled product', m, y, textW, 4.2, {
    weight: 700,
    color: INK.info,
    align: 'left',
  });
  fitText(g, `${opts.shapeName || ''} · ${dimText}`.replace(/^ · /, ''), m, y + 5.6, textW, 3.1, {
    color: INK.infoDim,
    align: 'left',
  });
  fitText(
    g,
    `Sheet ${trim(wMm, 1)} × ${trim(hMm, 1)} mm (${trim(mmToIn(wMm), 2)} × ${trim(mmToIn(hMm), 2)} in) · ` +
      `${layout.canvas.wPx} × ${layout.canvas.hPx} px @ ${layout.settings.dpi} DPI · ` +
      `bleed ${trim(layout.settings.bleedMm, 1)} mm · safe ${trim(layout.settings.safeMm, 1)} mm`,
    m,
    y + 10.4,
    textW,
    2.7,
    { color: INK.infoDim, align: 'left' }
  );
  fitText(g, 'Paint on layers ABOVE this template, then hide it. Do not resize or crop the canvas.', m, y + 14.8, textW, 2.7, {
    color: INK.infoDim,
    align: 'left',
  });

  if (legendAside) {
    const lx = wMm - m - 62;
    legend.forEach(([label, color, dash], i) => {
      const yy = top + 6 + i * 4.2;
      g.line([lx, yy], [lx + 8, yy], { stroke: color, width: 0.45, dash });
      g.text(label, lx + 10, yy, { size: 2.7, color: INK.infoDim, align: 'left' });
    });
  } else if (usable > 80) {
    const cell = usable / 4;
    legend.forEach(([label, color, dash], i) => {
      const lx = m + i * cell;
      const yy = top + 21.5;
      g.line([lx, yy], [lx + 5, yy], { stroke: color, width: 0.45, dash });
      fitText(g, label, lx + 6.5, yy, cell - 8, 2.4, { color: INK.infoDim, align: 'left' });
    });
  }

  // A real 100 mm bar, so anyone can confirm the file opened at true scale.
  const barLen = 100;
  const by = top + band - 4.5;
  if (usable >= barLen + 4) {
    const bx = wMm - m - barLen;
    g.line([bx, by], [bx + barLen, by], { stroke: INK.info, width: 0.4 });
    for (let i = 0; i <= 10; i++) {
      const tx = bx + (barLen * i) / 10;
      g.line([tx, by], [tx, by - (i % 5 === 0 ? 2.2 : 1.2)], { stroke: INK.info, width: 0.3 });
    }
    g.text('100 mm', bx + barLen / 2, by + 2.8, { size: 2.4, color: INK.infoDim });
  }
}

/**
 * Mark where the two ends of a wrap meet on the product. Only meaningful for
 * rectangular wraps — a cone's wrap is a fan whose seam is its straight edges,
 * which the layout note explains instead.
 */
function drawSeamMarks(g, piece) {
  if (piece.id !== 'wrap' || piece.outline.length !== 4) return;
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  for (const p of piece.outline) {
    x0 = Math.min(x0, p[0]);
    x1 = Math.max(x1, p[0]);
    y0 = Math.min(y0, p[1]);
    y1 = Math.max(y1, p[1]);
  }
  const size = Math.min(3, (y1 - y0) / 12, (x1 - x0) / 22);
  if (size < 1.3) return;
  const y = y0 + size * 1.5;
  g.text('◀ seam', x0 + size * 0.6, y, { size, color: INK.bleedEdge, align: 'left' });
  g.text('seam ▶', x1 - size * 0.6, y, { size, color: INK.bleedEdge, align: 'right' });
}

/**
 * Shared draw routine.
 * @param g backend
 * @param layout
 * @param opts { unit, title, shapeName, guides, background }
 */
function drawTemplate(g, layout, opts) {
  const { wMm, hMm } = layout.canvas;
  const showGuides = opts.guides !== false;

  if (opts.background) {
    g.poly(
      [
        [0, 0],
        [wMm, 0],
        [wMm, hMm],
        [0, hMm],
      ],
      { fill: opts.background }
    );
  }

  // Bleed area first, then the panel itself, so the bleed reads as a border.
  for (const piece of layout.pieces) {
    if (piece.bleedOutline) g.poly(piece.bleedOutline, { fill: INK.bleed });
  }
  for (const piece of layout.pieces) {
    g.poly(piece.outline, { fill: INK.panel });
  }

  if (!showGuides) return;

  for (const piece of layout.pieces) {
    if (piece.bleedOutline) g.poly(piece.bleedOutline, { stroke: INK.bleedEdge, width: 0.25, dash: [1.2, 1.2] });
  }
  for (const patch of layout.patches) {
    if (patch.safeOutline) g.poly(patch.safeOutline, { stroke: INK.safe, width: 0.25, dash: [1.6, 1.4] });
  }
  for (const piece of layout.pieces) {
    for (const f of piece.folds) g.line(f[0], f[1], { stroke: INK.fold, width: 0.35, dash: [2, 1.4] });
    g.poly(piece.outline, { stroke: INK.cut, width: 0.35 });
    drawSeamMarks(g, piece);
  }
  for (const patch of layout.patches) drawPanelLabel(g, patch, opts.unit || 'mm');

  // Corner registration marks
  const m = layout.settings.marginMm;
  const r = Math.min(4, m * 0.8);
  const corners = [
    [m, m, 1, 1],
    [wMm - m, m, -1, 1],
    [m, hMm - layout.settings.infoBandMm - m, 1, -1],
    [wMm - m, hMm - layout.settings.infoBandMm - m, -1, -1],
  ];
  for (const [x, y, sx, sy] of corners) {
    g.line([x, y], [x + r * sx, y], { stroke: INK.infoDim, width: 0.25 });
    g.line([x, y], [x, y + r * sy], { stroke: INK.infoDim, width: 0.25 });
  }

  drawInfoBand(g, layout, opts);
}

// --- public API -------------------------------------------------------------

/**
 * Full-resolution template bitmap.
 * @returns {HTMLCanvasElement}
 */
export function renderTemplateCanvas(layout, opts = {}) {
  const dpi = layout.settings.dpi;
  const cv = document.createElement('canvas');
  cv.width = layout.canvas.wPx;
  cv.height = layout.canvas.hPx;
  const ctx = cv.getContext('2d');
  const k = mmToPx(1, dpi);
  if (opts.background !== null) {
    ctx.fillStyle = opts.background || INK.sheet;
    ctx.fillRect(0, 0, cv.width, cv.height);
  }
  drawTemplate(new CanvasBackend(ctx, k), layout, { ...opts, background: null });
  return cv;
}

/**
 * A size-capped copy of the template for use as a preview texture on the model.
 * Full print resolution would be wasteful (and sometimes too large) on the GPU.
 */
export function renderTemplatePreviewCanvas(layout, maxPx = 2048) {
  const { wPx, hPx } = layout.canvas;
  const scale = Math.min(1, maxPx / Math.max(wPx, hPx));
  const cv = document.createElement('canvas');
  cv.width = Math.max(2, Math.round(wPx * scale));
  cv.height = Math.max(2, Math.round(hPx * scale));
  const ctx = cv.getContext('2d');
  ctx.fillStyle = INK.sheet;
  ctx.fillRect(0, 0, cv.width, cv.height);
  const k = mmToPx(1, layout.settings.dpi) * scale;
  drawTemplate(new CanvasBackend(ctx, k), layout, { unit: 'mm', guides: true, shapeName: '', background: null });
  return cv;
}

/** True-scale SVG (1 user unit = 1 mm, page sized in mm). */
export function renderTemplateSVG(layout, opts = {}) {
  const g = new SvgBackend();
  drawTemplate(g, layout, { ...opts, background: null });
  return g.toString(layout.canvas.wMm, layout.canvas.hMm, opts.background || INK.sheet);
}
