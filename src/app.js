import './styles.css';
import { SHAPES, SHAPE_LIST, PRESETS, defaultParams } from './core/shapes.js';
import { buildLayout, DEFAULT_TEMPLATE_SETTINGS } from './core/layout.js';
import { buildGeometry } from './core/geometry.js';
import { renderTemplateCanvas, renderTemplatePreviewCanvas, renderTemplateSVG } from './core/template.js';
import { Studio, FINISHES, LIGHT_PRESETS, VIEWS, webglDiagnostics } from './core/studio.js';
import { serializeProject, validateProject, download, downloadText, canvasToBlob, slug } from './core/project.js';
import { fromMm, toMm, trim, clamp, mmToIn } from './core/units.js';
import { Library } from './ui/library.js';

const $ = (id) => document.getElementById(id);

const GLYPHS = {
  box: '<path d="M16 3 28 9.5v13L16 29 4 22.5v-13z"/><path d="M4 9.5 16 16l12-6.5M16 16v13"/>',
  tapered: '<path d="M11 8h10l4 18H7z"/><path d="M11 8 14 5h10l-3 3"/><path d="M21 8 24.6 25"/>',
  cylinder: '<ellipse cx="16" cy="8" rx="9" ry="3.6"/><path d="M7 8v15c0 2 4 3.6 9 3.6s9-1.6 9-3.6V8"/>',
  cone: '<ellipse cx="16" cy="24" rx="10" ry="4"/><path d="M6 24 16 4l10 20"/>',
};

const SIZE_PRESETS = [
  { label: 'Square — 2048 × 2048', w: 2048, h: 2048 },
  { label: 'Square — 4096 × 4096', w: 4096, h: 4096 },
  { label: 'Square — 1024 × 1024', w: 1024, h: 1024 },
  { label: 'Portrait 4:5 — 1600 × 2000', w: 1600, h: 2000 },
  { label: 'HD 16:9 — 1920 × 1080', w: 1920, h: 1080 },
  { label: '4K 16:9 — 3840 × 2160', w: 3840, h: 2160 },
  { label: 'Custom…', custom: true },
];

const state = {
  title: '',
  unit: 'mm',
  shapeId: 'box',
  params: defaultParams('box'),
  template: { ...DEFAULT_TEMPLATE_SETTINGS },
  studio: {
    preset: 'softbox',
    // Offset from the camera while the rig is locked to it.
    keyAngle: 0,
    lockLightsToCamera: true,
    softness: 0.55,
    exposure: 1.0,
    shadowOn: true,
    shadowOpacity: 0.62,
    shadowSoftness: 0.5,
    background: { mode: 'transparent', color: '#ffffff', gradient: false },
    finish: 'matte',
    view: 'hero',
  },
  output: { w: 2048, h: 2048 },
  artworkName: null,
  artworkDataUrl: null,
};

let studio = null;
let layout = null;
let templateTexture = null;
let artworkTexture = null;
let artworkImage = null;
let showTemplate = true;
let rebuildTimer = null;
let library = null;

// ---------------------------------------------------------------- utilities

let toastTimer = null;
function toast(msg, { busy = false, ms = 2600 } = {}) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.toggle('busy', busy);
  el.classList.add('show');
  clearTimeout(toastTimer);
  if (!busy) toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}
const hideToast = () => $('toast').classList.remove('show');

function setWarnings(list) {
  const box = $('warnings');
  box.innerHTML = '';
  for (const w of list) {
    const d = document.createElement('div');
    d.className = `note ${w.kind || 'warn'}`;
    d.textContent = w.text;
    box.appendChild(d);
  }
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

// ---------------------------------------------------------------- step 1

function buildShapePicker() {
  const host = $('shape-picker');
  host.innerHTML = '';
  for (const s of SHAPE_LIST) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'shape-btn' + (s.id === state.shapeId ? ' on' : '');
    b.dataset.shape = s.id;
    b.innerHTML =
      `<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.6" ` +
      `stroke-linejoin="round" stroke-linecap="round">${GLYPHS[s.glyph]}</svg><span>${s.name}</span>`;
    b.addEventListener('click', () => selectShape(s.id));
    host.appendChild(b);
  }
  $('shape-blurb').textContent = SHAPES[state.shapeId].blurb;
}

function selectShape(id) {
  if (id === state.shapeId) return;
  state.shapeId = id;
  state.params = defaultParams(id);
  buildShapePicker();
  buildParams();
  $('preset').value = '';
  rebuild(true);
}

function buildParams() {
  const host = $('params');
  host.innerHTML = '';
  for (const p of SHAPES[state.shapeId].params) {
    const wrap = document.createElement('div');
    wrap.className = 'field';
    const id = `param-${p.key}`;
    wrap.innerHTML =
      `<label for="${id}">${p.label}${p.hint ? ` <span class="u">(${p.hint})</span>` : ''}</label>` +
      `<input id="${id}" type="number" inputmode="decimal">`;
    const input = wrap.querySelector('input');
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      if (!Number.isFinite(v)) return;
      state.params[p.key] = clamp(toMm(v, state.unit), p.min, p.max);
      scheduleRebuild();
    });
    input.addEventListener('blur', () => {
      renderParamValues();
      rebuild();
    });
    host.appendChild(wrap);
  }
  renderParamValues();
}

function renderParamValues() {
  const dec = state.unit === 'in' ? 3 : 1;
  for (const p of SHAPES[state.shapeId].params) {
    const el = $(`param-${p.key}`);
    if (el) {
      el.value = trim(fromMm(state.params[p.key], state.unit), dec);
      el.step = state.unit === 'in' ? 0.05 : 1;
    }
  }
  document.querySelectorAll('label .u').forEach((el) => {
    if (el.dataset.unitLabel) el.textContent = `(${state.unit})`;
  });
  for (const [id, key] of [
    ['bleed', 'bleedMm'],
    ['safe', 'safeMm'],
    ['gutter', 'gutterMm'],
  ]) {
    const el = $(id);
    el.value = trim(fromMm(state.template[key], state.unit), dec);
    el.step = state.unit === 'in' ? 0.05 : 0.5;
    const lab = document.querySelector(`label[for="${id}"] .u`);
    if (lab) lab.textContent = `(${state.unit})`;
  }
}

function buildPresetSelect() {
  const sel = $('preset');
  sel.innerHTML = '<option value="">—</option>';
  PRESETS.forEach((p, i) => {
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = p.name;
    sel.appendChild(o);
  });
  sel.addEventListener('change', () => {
    const p = PRESETS[Number(sel.value)];
    if (!p) return;
    state.shapeId = p.shape;
    state.params = { ...defaultParams(p.shape), ...p.params };
    buildShapePicker();
    buildParams();
    rebuild(true);
  });
}

// ---------------------------------------------------------------- rebuild

function scheduleRebuild() {
  clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(() => rebuild(), 130);
}

function rebuild(refit = false) {
  clearTimeout(rebuildTimer);
  try {
    layout = buildLayout(state.shapeId, state.params, state.template);
  } catch (err) {
    setWarnings([{ text: `Could not build that shape: ${err.message}`, kind: 'warn' }]);
    return;
  }

  const geo = buildGeometry(layout);
  studio.setGeometry(geo);
  studio.fit();

  refreshTemplateTexture();
  updateSheetInfo();
  updateWarnings();
  if (refit) studio.setView(state.studio.view);
}

function updateSheetInfo() {
  const c = layout.canvas;
  const mp = (c.wPx * c.hPx) / 1e6;
  $('sheet-info').innerHTML =
    `<div>Sheet <b>${trim(c.wMm, 1)} × ${trim(c.hMm, 1)} mm</b> · ${trim(mmToIn(c.wMm), 2)} × ${trim(
      mmToIn(c.hMm),
      2
    )} in</div>` +
    `<div>Bitmap <b>${c.wPx} × ${c.hPx} px</b> · ${trim(mp, 1)} MP @ ${layout.settings.dpi} DPI</div>` +
    `<div>${layout.pieces.length} piece${layout.pieces.length === 1 ? '' : 's'} · ${
      layout.patches.length
    } panels</div>`;

  const notes = $('layout-notes');
  notes.innerHTML = '';
  for (const n of layout.notes) {
    const d = document.createElement('div');
    d.className = 'note';
    d.textContent = n;
    notes.appendChild(d);
  }
  if (mp > 180) {
    const d = document.createElement('div');
    d.className = 'note warn';
    d.textContent = 'That sheet is very large. Drop to 150 DPI if the download fails or your editor struggles.';
    notes.appendChild(d);
  }
}

function updateWarnings() {
  const list = layout.warnings.map((t) => ({ text: t, kind: 'warn' }));
  if (artworkImage && layout) {
    const want = layout.canvas.wPx / layout.canvas.hPx;
    const got = artworkImage.naturalWidth / artworkImage.naturalHeight;
    if (Math.abs(want - got) / want > 0.005) {
      list.push({
        kind: 'warn',
        text:
          `Artwork aspect (${got.toFixed(3)}) does not match the template (${want.toFixed(3)}). ` +
          `It will be stretched. Re-export the artwork at ${layout.canvas.wPx} × ${layout.canvas.hPx} px.`,
      });
    }
  }
  setWarnings(list);
}

function refreshTemplateTexture() {
  const cv = renderTemplatePreviewCanvas(layout, 2048);
  const old = templateTexture;
  templateTexture = studio.makeTexture(cv);
  applyTexture();
  if (old) old.dispose();
}

function applyTexture() {
  const useTemplate = showTemplate || !artworkTexture;
  studio.setTexture(useTemplate ? templateTexture : artworkTexture);
}

// ---------------------------------------------------------------- step 2

function wireTemplateControls() {
  $('dpi').addEventListener('change', (e) => {
    state.template.dpi = Number(e.target.value);
    rebuild();
  });
  for (const [id, key] of [
    ['bleed', 'bleedMm'],
    ['safe', 'safeMm'],
    ['gutter', 'gutterMm'],
  ]) {
    $(id).addEventListener('input', (e) => {
      const v = parseFloat(e.target.value);
      if (!Number.isFinite(v)) return;
      state.template[key] = clamp(toMm(v, state.unit), 0, 60);
      scheduleRebuild();
    });
  }

  $('dl-png').addEventListener('click', async () => {
    const c = layout.canvas;
    if (c.wPx * c.hPx > 260e6) {
      toast('Sheet is too large to encode. Lower the DPI and try again.', { ms: 4200 });
      return;
    }
    toast('Rendering template…', { busy: true });
    await nextFrame();
    try {
      const cv = renderTemplateCanvas(layout, templateOpts());
      const blob = await canvasToBlob(cv);
      download(blob, `${baseName()}-template-${layout.settings.dpi}dpi.png`);
      cv.width = cv.height = 0;
      toast(`Template saved · ${c.wPx} × ${c.hPx} px`);
    } catch (err) {
      toast(`Template failed: ${err.message}`, { ms: 5000 });
    }
  });

  $('dl-svg').addEventListener('click', () => {
    const svg = renderTemplateSVG(layout, templateOpts());
    downloadText(svg, `${baseName()}-template.svg`, 'image/svg+xml');
    toast('Vector template saved (true scale, millimetres)');
  });
}

const templateOpts = () => ({
  unit: state.unit,
  title: state.title || 'Untitled product',
  shapeName: SHAPES[state.shapeId].name,
  guides: true,
});

const baseName = () => slug(state.title || SHAPES[state.shapeId].name);

// ---------------------------------------------------------------- step 3

function wireArtwork() {
  const drop = $('drop');
  const file = $('file');

  drop.addEventListener('click', () => file.click());
  drop.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      file.click();
    }
  });
  file.addEventListener('change', () => file.files[0] && loadArtworkFile(file.files[0]));

  ['dragenter', 'dragover'].forEach((t) =>
    drop.addEventListener(t, (e) => {
      e.preventDefault();
      drop.classList.add('over');
    })
  );
  ['dragleave', 'drop'].forEach((t) =>
    drop.addEventListener(t, (e) => {
      e.preventDefault();
      drop.classList.remove('over');
    })
  );
  drop.addEventListener('drop', (e) => {
    const f = e.dataTransfer?.files?.[0];
    if (f) loadArtworkFile(f);
  });

  $('show-template').addEventListener('change', (e) => {
    showTemplate = e.target.checked;
    applyTexture();
  });

  const fin = $('finish');
  for (const [k, v] of Object.entries(FINISHES)) {
    const o = document.createElement('option');
    o.value = k;
    o.textContent = v.label;
    fin.appendChild(o);
  }
  fin.value = state.studio.finish;
  fin.addEventListener('change', (e) => {
    state.studio.finish = e.target.value;
    studio.setFinish(e.target.value);
  });
}

function loadArtworkFile(f) {
  if (!f.type.startsWith('image/')) {
    toast('That file is not an image.');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => applyArtworkDataUrl(String(reader.result), f.name);
  reader.onerror = () => toast('Could not read that file.');
  reader.readAsDataURL(f);
}

function applyArtworkDataUrl(dataUrl, name) {
  const img = new Image();
  img.onload = () => {
    const old = artworkTexture;
    artworkImage = img;
    artworkTexture = studio.makeTexture(img);
    state.artworkDataUrl = dataUrl;
    state.artworkName = name;
    if (old) old.dispose();

    showTemplate = false;
    $('show-template').checked = false;
    applyTexture();

    $('art-status').innerHTML = `<div class="note ok">${name} · ${img.naturalWidth} × ${img.naturalHeight} px</div>`;
    updateWarnings();
    toast('Artwork applied');
  };
  img.onerror = () => toast('That image could not be decoded.');
  img.src = dataUrl;
}

// ---------------------------------------------------------------- step 4

function wireStudio() {
  const lp = $('light-preset');
  for (const [k, v] of Object.entries(LIGHT_PRESETS)) {
    const o = document.createElement('option');
    o.value = k;
    o.textContent = v.label;
    lp.appendChild(o);
  }
  lp.value = state.studio.preset;
  $('light-hint').textContent = LIGHT_PRESETS[state.studio.preset].hint;
  lp.addEventListener('change', (e) => {
    state.studio.preset = e.target.value;
    $('light-hint').textContent = LIGHT_PRESETS[e.target.value].hint;
    studio.setLighting({ preset: e.target.value });
  });

  const slider = (id, get, set, fmt) => {
    const el = $(id);
    const out = $(`${id}-v`);
    el.value = get();
    out.textContent = fmt(get());
    el.addEventListener('input', () => {
      const v = parseFloat(el.value);
      out.textContent = fmt(v);
      set(v);
    });
  };

  $('lock-lights').addEventListener('change', (e) => {
    state.studio.lockLightsToCamera = e.target.checked;
    studio.setLighting({ lockLightsToCamera: e.target.checked });
  });

  slider(
    'key-angle',
    () => state.studio.keyAngle,
    (v) => {
      state.studio.keyAngle = v;
      studio.setLighting({ keyAngle: v });
    },
    (v) => `${Math.round(v)}°`
  );
  slider(
    'softness',
    () => state.studio.softness,
    (v) => {
      state.studio.softness = v;
      studio.setLighting({ softness: v });
    },
    (v) => `${Math.round(v * 100)}%`
  );
  slider(
    'exposure',
    () => state.studio.exposure,
    (v) => {
      state.studio.exposure = v;
      studio.setLighting({ exposure: v });
    },
    (v) => v.toFixed(2)
  );
  slider(
    'shadow-strength',
    () => state.studio.shadowOpacity,
    (v) => {
      state.studio.shadowOpacity = v;
      studio.setShadow({ opacity: v });
    },
    (v) => `${Math.round(v * 100)}%`
  );
  slider(
    'shadow-soft',
    () => state.studio.shadowSoftness,
    (v) => {
      state.studio.shadowSoftness = v;
      studio.setShadow({ softness: v });
    },
    (v) => `${Math.round(v * 100)}%`
  );

  $('shadow-on').addEventListener('change', (e) => {
    state.studio.shadowOn = e.target.checked;
    studio.setShadow({ on: e.target.checked });
  });

  $('bg-seg').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    setBackgroundMode(b.dataset.bg);
  });
  $('bg-color').addEventListener('input', (e) => {
    state.studio.background.color = e.target.value;
    studio.setBackground({ color: e.target.value });
  });

  // View presets
  const seg = $('view-seg');
  for (const [k, v] of Object.entries(VIEWS)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.view = k;
    b.textContent = v.label;
    if (k === state.studio.view) b.classList.add('on');
    b.addEventListener('click', () => {
      state.studio.view = k;
      seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.view === k));
      studio.setView(k);
    });
    seg.appendChild(b);
  }
  $('fit').addEventListener('click', () => studio.fit());
}

function setBackgroundMode(mode) {
  state.studio.background.mode = mode === 'transparent' ? 'transparent' : 'solid';
  state.studio.background.gradient = mode === 'gradient';
  document.querySelectorAll('#bg-seg button').forEach((b) => b.classList.toggle('on', b.dataset.bg === mode));
  $('bg-color-row').hidden = mode === 'transparent';
  $('stage').style.backgroundImage = mode === 'transparent' ? '' : 'none';
  studio.setBackground({ ...state.studio.background });
}

// ---------------------------------------------------------------- export

function wireExport() {
  const sel = $('size-preset');
  SIZE_PRESETS.forEach((p, i) => {
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = p.label;
    sel.appendChild(o);
  });
  sel.value = '0';

  const sync = () => {
    $('out-w').value = state.output.w;
    $('out-h').value = state.output.h;
    studio.setExportAspect(state.output.w / state.output.h);
    updateFrameGuide();
  };

  sel.addEventListener('change', () => {
    const p = SIZE_PRESETS[Number(sel.value)];
    if (p && !p.custom) {
      state.output = { w: p.w, h: p.h };
      sync();
    }
  });

  for (const id of ['out-w', 'out-h']) {
    $(id).addEventListener('input', (e) => {
      const v = Math.round(parseFloat(e.target.value));
      if (!Number.isFinite(v) || v < 16) return;
      state.output[id === 'out-w' ? 'w' : 'h'] = Math.min(v, 16384);
      sel.value = String(SIZE_PRESETS.length - 1);
      studio.setExportAspect(state.output.w / state.output.h);
      updateFrameGuide();
    });
  }

  sync();

  $('export').addEventListener('click', async () => {
    toast('Rendering…', { busy: true });
    await nextFrame();
    try {
      const blob = await studio.exportPNG(state.output.w, state.output.h);
      const size = studio.lastExportSize || { w: state.output.w, h: state.output.h };
      const bg = state.studio.background.mode === 'transparent' ? 'alpha' : 'bg';
      download(blob, `${baseName()}-${state.studio.view}-${size.w}x${size.h}-${bg}.png`);

      if (studio.lastExportNotice) {
        toast(studio.lastExportNotice, { ms: 7000 });
        setWarnings([{ kind: 'warn', text: studio.lastExportNotice }]);
      } else {
        toast(`Rendering saved · ${size.w} × ${size.h} px`);
        updateWarnings();
      }
    } catch (err) {
      toast(`Render failed: ${err.message}`, { ms: 6000 });
    }
  });
}

function updateFrameGuide() {
  const stage = $('stage');
  const g = $('frame-guide');
  const w = stage.clientWidth;
  const h = stage.clientHeight;
  if (!w || !h) return;
  const a = state.output.w / state.output.h;
  let gw, gh;
  if (a >= w / h) {
    gw = w;
    gh = w / a;
  } else {
    gh = h;
    gw = h * a;
  }
  g.style.width = `${Math.round(gw)}px`;
  g.style.height = `${Math.round(gh)}px`;
  g.style.left = `${Math.round((w - gw) / 2)}px`;
  g.style.top = `${Math.round((h - gh) / 2)}px`;
  g.style.opacity = Math.abs(gw - w) < 2 && Math.abs(gh - h) < 2 ? '0' : '1';
}

// ---------------------------------------------------------------- project io

/** The saveable product profile, minus binaries (those go to the blob store). */
function snapshotRecord() {
  return {
    title: state.title || 'Untitled',
    shapeId: state.shapeId,
    params: { ...state.params },
    template: { ...state.template },
    studio: JSON.parse(JSON.stringify(state.studio)),
    output: { ...state.output },
  };
}

async function applyRecord(rec, artworkDataUrl) {
  loadProject({
    title: rec.title,
    unit: state.unit,
    shapeId: rec.shapeId,
    params: rec.params,
    template: rec.template,
    studio: rec.studio,
    output: rec.output,
    artworkName: rec.artworkName,
    artworkDataUrl,
  });
}

/** Small square preview stored on the record so the catalog can render fast. */
async function makeThumbnail() {
  try {
    return await studio.exportPNG(320, 320);
  } catch {
    return null;
  }
}

function wireProjectIO() {
  library = new Library({
    snapshot: snapshotRecord,
    apply: applyRecord,
    thumbnail: makeThumbnail,
    artwork: () => ({ dataUrl: state.artworkDataUrl, name: state.artworkName }),
    toast,
    exportFile: () => {
      const json = JSON.stringify(serializeProject(state), null, 2);
      downloadText(json, `${baseName()}.fw3d`, 'application/json');
      toast('Project file downloaded');
    },
    importFile: () => $('project-file').click(),
  });

  // A backend problem must never stop the builder from working.
  library.init().catch((err) => {
    console.error('Product library unavailable', err);
    toast('Saved products are unavailable right now', { ms: 5000 });
  });

  $('project-file').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        loadProject(validateProject(JSON.parse(String(r.result))));
        toast('Project loaded');
      } catch (err) {
        toast(`Could not open that project: ${err.message}`, { ms: 5000 });
      }
    };
    r.readAsText(f);
    e.target.value = '';
  });
}

function loadProject(p) {
  state.title = p.title || '';
  state.unit = p.unit === 'in' ? 'in' : 'mm';
  state.shapeId = SHAPES[p.shapeId] ? p.shapeId : 'box';
  state.params = { ...defaultParams(state.shapeId), ...p.params };
  state.template = { ...DEFAULT_TEMPLATE_SETTINGS, ...(p.template || {}) };
  state.studio = { ...state.studio, ...(p.studio || {}) };
  state.output = { ...state.output, ...(p.output || {}) };

  $('title').value = state.title;
  document.querySelectorAll('#unit-seg button').forEach((b) => b.classList.toggle('on', b.dataset.unit === state.unit));
  $('dpi').value = String(state.template.dpi);
  buildShapePicker();
  buildParams();

  $('light-preset').value = state.studio.preset;
  $('light-hint').textContent = LIGHT_PRESETS[state.studio.preset]?.hint || '';
  $('lock-lights').checked = state.studio.lockLightsToCamera !== false;
  $('key-angle').value = state.studio.keyAngle;
  $('softness').value = state.studio.softness;
  $('exposure').value = state.studio.exposure;
  $('shadow-strength').value = state.studio.shadowOpacity;
  $('shadow-soft').value = state.studio.shadowSoftness;
  $('shadow-on').checked = state.studio.shadowOn;
  $('finish').value = state.studio.finish;
  $('bg-color').value = state.studio.background.color;
  $('out-w').value = state.output.w;
  $('out-h').value = state.output.h;

  studio.setFinish(state.studio.finish);
  studio.setLighting({
    preset: state.studio.preset,
    keyAngle: state.studio.keyAngle,
    lockLightsToCamera: state.studio.lockLightsToCamera !== false,
    softness: state.studio.softness,
    exposure: state.studio.exposure,
  });
  studio.setShadow({
    on: state.studio.shadowOn,
    opacity: state.studio.shadowOpacity,
    softness: state.studio.shadowSoftness,
  });
  setBackgroundMode(state.studio.background.gradient ? 'gradient' : state.studio.background.mode);
  studio.setExportAspect(state.output.w / state.output.h);

  rebuild(true);
  if (p.artworkDataUrl) applyArtworkDataUrl(p.artworkDataUrl, p.artworkName || 'artwork');
  updateFrameGuide();
}

// ---------------------------------------------------------------- boot

function wireGeneral() {
  $('title').addEventListener('input', (e) => {
    state.title = e.target.value;
  });

  $('unit-seg').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    state.unit = b.dataset.unit;
    document.querySelectorAll('#unit-seg button').forEach((x) => x.classList.toggle('on', x === b));
    renderParamValues();
  });

  window.addEventListener('resize', updateFrameGuide);
  new ResizeObserver(updateFrameGuide).observe($('stage'));
}

/**
 * Report a startup failure honestly. A crash inside the app is a different
 * problem from a machine without 3D acceleration, and telling someone to go
 * change their browser settings when the real fault is ours wastes their time.
 */
function showStartupError(err, duringRenderInit) {
  console.error(err);
  const diag = webglDiagnostics();
  const noGl = !!err.webglUnavailable;

  $('gl-error').hidden = false;
  $('gl-error-title').textContent = noGl ? 'No 3D acceleration available' : 'The 3D view could not start';
  $('gl-error-msg').textContent = noGl
    ? 'The browser refused to give this page a WebGL context.'
    : `${err.message}`;
  $('gl-error-help').innerHTML = noGl
    ? 'Usually this means hardware acceleration is switched off, or the graphics driver needs a restart. ' +
      'Close other 3D or video tabs and try again — browsers cap how many 3D contexts can be open at once.'
    : duringRenderInit
      ? 'This looks like a fault in the app rather than your machine. The details below are worth reporting.'
      : 'The 3D view started, but setting up the product failed. The details below are worth reporting.';

  $('gl-error-detail').textContent = [
    `message: ${err.message}`,
    err.attempts?.length ? `context attempts:\n  ${err.attempts.join('\n  ')}` : '',
    `webgl: ${JSON.stringify(diag.contexts, null, 2)}`,
    `ua: ${diag.userAgent}`,
    err.stack ? `\n${err.stack}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  $('gl-retry').onclick = () => location.reload();
  $('gl-details').onclick = () => {
    const pre = $('gl-error-detail');
    pre.hidden = !pre.hidden;
    $('gl-details').textContent = pre.hidden ? 'Show details' : 'Hide details';
  };
}

function main() {
  try {
    studio = new Studio($('viewport'));
  } catch (err) {
    showStartupError(err, true);
    return;
  }

  studio.onContextLost = () =>
    setWarnings([{ kind: 'warn', text: 'The graphics context was lost. Waiting for the browser to restore it…' }]);
  studio.onContextRestored = () => {
    setWarnings([]);
    rebuild();
    toast('Graphics context restored');
  };

  try {
    buildShapePicker();
    buildParams();
    buildPresetSelect();
    wireGeneral();
    wireTemplateControls();
    wireArtwork();
    wireStudio();
    wireExport();
    wireProjectIO();

    studio.setFinish(state.studio.finish);
    studio.setLighting({
      preset: state.studio.preset,
      keyAngle: state.studio.keyAngle,
      lockLightsToCamera: state.studio.lockLightsToCamera,
      softness: state.studio.softness,
      exposure: state.studio.exposure,
    });
    studio.setShadow({
      on: state.studio.shadowOn,
      opacity: state.studio.shadowOpacity,
      softness: state.studio.shadowSoftness,
    });

    rebuild(true);
    updateFrameGuide();
    hideToast();
  } catch (err) {
    showStartupError(err, false);
    return;
  }

  // Debug handle: lets you drive the studio from the browser console.
  window.__pb = { state, studio, rebuild, get layout() { return layout; } };
}

main();
