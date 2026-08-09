// Saving, loading, and downloading. A project file is plain JSON so it stays
// readable and diffable; the artwork rides along as a data URL so a single
// file is enough to reproduce a render exactly.

export const PROJECT_VERSION = 1;

export function serializeProject(state) {
  return {
    format: 'fireworks-3d-product-builder',
    version: PROJECT_VERSION,
    savedAt: new Date().toISOString(),
    title: state.title,
    unit: state.unit,
    shapeId: state.shapeId,
    params: { ...state.params },
    template: { ...state.template },
    studio: JSON.parse(JSON.stringify(state.studio)),
    output: { ...state.output },
    artworkName: state.artworkName || null,
    artworkDataUrl: state.artworkDataUrl || null,
  };
}

export function validateProject(obj) {
  if (!obj || obj.format !== 'fireworks-3d-product-builder') {
    throw new Error('Not a Product Builder project file.');
  }
  if (typeof obj.shapeId !== 'string' || !obj.params) {
    throw new Error('Project file is missing its shape data.');
  }
  return obj;
}

export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadText(text, filename, mime = 'text/plain') {
  download(new Blob([text], { type: mime }), filename);
}

export function canvasToBlob(canvas, type = 'image/png') {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode the image.'))), type);
  });
}

/** Filesystem-safe slug for generated filenames. */
export function slug(s, fallback = 'product') {
  const out = String(s || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return out || fallback;
}
