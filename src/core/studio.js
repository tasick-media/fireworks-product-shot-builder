// The renderer: a small studio with softbox lighting, built around the idea
// that the only output that matters is a still image of one product.
//
// Lighting is two things working together:
//   1. an environment map baked from a scene made of glowing rectangles —
//      this is what produces the long soft highlights you see on real
//      product photography, and it drives both diffuse and specular;
//   2. RectAreaLights in the same places, which are literally softboxes,
//      adding the directional gradient across the surfaces.
// Grounding comes from a baked contact shadow, so it survives a transparent
// background.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { ContactShadows } from './contactShadows.js';

RectAreaLightUniformsLib.init();

export const FINISHES = {
  matte: { label: 'Matte paper', roughness: 0.74, clearcoat: 0, clearcoatRoughness: 0.4 },
  satin: { label: 'Satin', roughness: 0.46, clearcoat: 0.3, clearcoatRoughness: 0.3 },
  gloss: { label: 'Gloss laminate', roughness: 0.26, clearcoat: 0.9, clearcoatRoughness: 0.07 },
};

export const LIGHT_PRESETS = {
  softbox: {
    label: 'Soft Box Studio',
    hint: 'Balanced product lighting. The safe default.',
    sky: [0x2c2f36, 0x0d0e11],
    key: 1.0,
    fill: 0.3,
    rim: 0.5,
    top: 0.55,
    ambient: 1.0,
  },
  catalog: {
    label: 'Bright Catalog',
    hint: 'Flat and even, for white-background listings.',
    sky: [0x4a4d55, 0x2a2c31],
    key: 0.85,
    fill: 0.7,
    rim: 0.25,
    top: 0.8,
    ambient: 1.5,
  },
  dramatic: {
    label: 'Dramatic',
    hint: 'Deep falloff and a strong edge light.',
    sky: [0x1b1d22, 0x050506],
    key: 1.25,
    fill: 0.12,
    rim: 1.1,
    top: 0.3,
    ambient: 0.55,
  },
};

export const VIEWS = {
  hero: { label: 'Hero 3/4', az: -34, el: 16 },
  heroBack: { label: 'Hero back', az: 146, el: 16 }, // opposite corner: back + right
  front: { label: 'Front', az: 0, el: 3 },
  left: { label: 'Left', az: -90, el: 3 },
  right: { label: 'Right', az: 90, el: 3 },
  low: { label: 'Low 3/4', az: -34, el: 4 },
  top: { label: 'Top down', az: 0, el: 82 },
};

/**
 * Context attributes to try, best first. A hybrid-graphics laptop (Optimus and
 * similar) can refuse `high-performance` when the discrete GPU is parked, and
 * some drivers refuse MSAA together with a preserved buffer — so degrade
 * rather than fail outright.
 */
const RENDERER_ATTEMPTS = [
  { antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' },
  { antialias: true, alpha: true, preserveDrawingBuffer: true },
  { antialias: false, alpha: true, preserveDrawingBuffer: true },
  { antialias: false, alpha: true, preserveDrawingBuffer: true, failIfMajorPerformanceCaveat: false },
];

export function createRenderer() {
  const attempts = [];
  for (const attrs of RENDERER_ATTEMPTS) {
    let renderer = null;
    // Only the construction goes inside the try. Anything else in here would
    // be misreported as "this machine cannot do WebGL", and would leak the
    // context that was just handed to us.
    try {
      renderer = new THREE.WebGLRenderer(attrs);
    } catch (e) {
      attempts.push(`${JSON.stringify(attrs)} → ${e.message}`);
      continue;
    }
    renderer.userData = { contextAttributes: attrs, failedAttempts: attempts };
    return renderer;
  }
  const err = new Error('The browser would not give this page a WebGL context.');
  err.webglUnavailable = true;
  err.attempts = attempts;
  throw err;
}

/** Everything worth knowing when a render context will not start. */
export function webglDiagnostics() {
  const out = { userAgent: navigator.userAgent, contexts: {} };
  for (const type of ['webgl2', 'webgl']) {
    try {
      const gl = document.createElement('canvas').getContext(type);
      if (!gl) {
        out.contexts[type] = 'unavailable (getContext returned null)';
        continue;
      }
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      out.contexts[type] = {
        renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
      };
    } catch (e) {
      out.contexts[type] = `threw: ${e.message}`;
    }
  }
  return out;
}

function gradientTexture(topHex, bottomHex) {
  const cv = document.createElement('canvas');
  cv.width = 4;
  cv.height = 256;
  const ctx = cv.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, `#${topHex.toString(16).padStart(6, '0')}`);
  g.addColorStop(1, `#${bottomHex.toString(16).padStart(6, '0')}`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, 256);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function glowPanel(w, h, color, intensity, pos, lookAtY = 0) {
  const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity) });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  m.position.set(pos[0], pos[1], pos[2]);
  m.lookAt(0, lookAtY, 0);
  return m;
}

export class Studio {
  constructor(container) {
    this.container = container;

    // A stale canvas from a previous instance would quietly hold its own
    // context open, so clear the mount point first.
    container.querySelectorAll('canvas').forEach((c) => c.remove());

    this.renderer = createRenderer();
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    container.appendChild(this.renderer.domElement);

    // A GPU reset, a sleep/wake, or switching graphics adapters kills the
    // context. Without this the viewport silently freezes.
    this.onContextLost = null;
    this.onContextRestored = null;
    const canvas = this.renderer.domElement;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault(); // required, or the browser will never restore it
      this._running = false;
      this.onContextLost?.();
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.restore();
      this.onContextRestored?.();
    });

    this.maxTexture = this.renderer.capabilities.maxTextureSize || 8192;

    this.scene = new THREE.Scene();

    this.baseFov = 26;
    this.exportAspect = 1;
    this.camera = new THREE.PerspectiveCamera(this.baseFov, 1, 1, 20000);
    this.camera.position.set(300, 220, 420);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = true;
    this.controls.minDistance = 1;

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();

    this.lightRig = new THREE.Group();
    this.scene.add(this.lightRig);

    this.shadows = new ContactShadows(1024);
    this.scene.add(this.shadows.group);

    this.backdrop = new THREE.Mesh(
      new THREE.SphereGeometry(1, 48, 24),
      new THREE.MeshBasicMaterial({ side: THREE.BackSide, toneMapped: false, depthWrite: false })
    );
    this.backdrop.userData.noShadow = true;
    this.backdrop.visible = false;
    this.scene.add(this.backdrop);

    this.material = new THREE.MeshPhysicalMaterial({
      color: 0xdcdcdc,
      roughness: FINISHES.matte.roughness,
      metalness: 0,
      clearcoat: 0,
      envMapIntensity: 1,
      side: THREE.FrontSide,
    });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    this.scene.add(this.mesh);

    this.settings = {
      preset: 'softbox',
      // With the rig locked to the camera this is an OFFSET from the camera,
      // not a world angle. Zero puts the key where the rig already places it —
      // high and about 39 degrees to the camera's left, the classic hero key.
      keyAngle: 0,
      lockLightsToCamera: true,
      softness: 0.55,
      exposure: 1.0,
      envIntensity: 1.0,
      shadowOpacity: 0.62,
      shadowSoftness: 0.5,
      shadowOn: true,
      background: { mode: 'transparent', color: '#ffffff', gradient: false },
      finish: 'matte',
    };

    this.bounds = { w: 100, d: 100, h: 100 };
    this._envTex = null;
    this._running = true;
    // Smallest buffer area this GPU has been seen to refuse. Hint only.
    this._refusedPixels = null;
    this.lastExportNotice = null;
    this.lastExportSize = null;

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    const ro = new ResizeObserver(this._onResize);
    ro.observe(container);
    this._ro = ro;

    this.resize();
    this.rebuildEnvironment();
    this.rebuildLights();
    this.applyBackground();

    this.renderer.setAnimationLoop(() => this._tick());
  }

  // --- content ---------------------------------------------------------------

  setGeometry(geometry) {
    const old = this.mesh.geometry;
    this.mesh.geometry = geometry;
    if (old) old.dispose();

    geometry.computeBoundingBox();
    const bb = geometry.boundingBox;
    this.bounds = {
      w: bb.max.x - bb.min.x,
      d: bb.max.z - bb.min.z,
      h: bb.max.y - bb.min.y,
    };
    this.target = new THREE.Vector3(0, this.bounds.h * 0.5, 0);

    const size = Math.max(this.bounds.w, this.bounds.d, this.bounds.h, 1);
    this.camera.near = size / 500;
    this.camera.far = size * 200;
    this.camera.updateProjectionMatrix();
    this.backdrop.scale.setScalar(size * 60);

    this.rebuildLights();
    this.shadows.configure({
      w: this.bounds.w,
      d: this.bounds.d,
      h: this.bounds.h,
      opacity: this.settings.shadowOpacity,
      softness: this.settings.shadowSoftness,
    });
    this.shadows.needsUpdate = true;
  }

  // Disposal is the caller's job — the app keeps the template and the artwork
  // textures alive at the same time and swaps between them.
  setTexture(texture) {
    this.material.map = texture || null;
    this.material.color.set(texture ? 0xffffff : 0xdcdcdc);
    this.material.needsUpdate = true;
  }

  /** Build a THREE texture from an image/canvas with the right sampling for print art. */
  makeTexture(source) {
    const tex = new THREE.Texture(source);
    if (source instanceof HTMLCanvasElement) {
      tex.image = source;
    }
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    tex.needsUpdate = true;
    return tex;
  }

  setFinish(name) {
    const f = FINISHES[name] || FINISHES.matte;
    this.settings.finish = name;
    this.material.roughness = f.roughness;
    this.material.clearcoat = f.clearcoat;
    this.material.clearcoatRoughness = f.clearcoatRoughness;
    this.material.needsUpdate = true;
  }

  // --- lighting --------------------------------------------------------------

  rebuildEnvironment() {
    const p = LIGHT_PRESETS[this.settings.preset] || LIGHT_PRESETS.softbox;
    const soft = this.settings.softness;

    const envScene = new THREE.Scene();

    // Ambient shell — keeps shadow sides from going dead black.
    const shell = new THREE.Mesh(
      new THREE.SphereGeometry(60, 32, 16),
      new THREE.MeshBasicMaterial({ side: THREE.BackSide, map: gradientTexture(p.sky[0], p.sky[1]) })
    );
    shell.material.color.multiplyScalar(p.ambient);
    envScene.add(shell);

    // Softboxes. `softness` makes them larger and closer, which widens the
    // highlight and softens the terminator exactly like a real modifier.
    const k = 0.75 + soft * 0.9;
    const boxes = [
      { w: 9 * k, h: 7 * k, i: 5.6 * p.key, c: 0xffffff, pos: [-7, 6, 8] },
      { w: 13 * k, h: 10 * k, i: 5.6 * p.fill, c: 0xeef4ff, pos: [9.5, 2, 5] },
      { w: 16, h: 2.6 + soft * 2.6, i: 5.6 * p.top, c: 0xffffff, pos: [0, 11, 1.5] },
      { w: 3.6, h: 8, i: 5.6 * p.rim, c: 0xffffff, pos: [4.5, 5, -9.5] },
    ];
    for (const b of boxes) envScene.add(glowPanel(b.w, b.h, b.c, b.i, b.pos, 1.5));

    // Baked unrotated. Orientation is applied live via scene.environmentRotation
    // in _syncLighting, so turning the light costs a uniform rather than a
    // full PMREM re-bake.

    const prev = this._envTex;
    this._envTex = this.pmrem.fromScene(envScene, 0.015).texture;
    this.scene.environment = this._envTex;
    if (prev) prev.dispose();

    shell.geometry.dispose();
    shell.material.map.dispose();
    shell.material.dispose();
    envScene.traverse((o) => {
      if (o.isMesh && o !== shell) {
        o.geometry.dispose();
        o.material.dispose();
      }
    });
  }

  rebuildLights() {
    this.lightRig.clear();
    const p = LIGHT_PRESETS[this.settings.preset] || LIGHT_PRESETS.softbox;
    const size = Math.max(this.bounds.w, this.bounds.d, this.bounds.h, 1);
    const cy = this.bounds.h * 0.5;
    const soft = this.settings.softness;
    const k = 0.9 + soft * 1.2;

    const place = (light, dir, dist) => {
      const v = new THREE.Vector3(...dir).normalize().multiplyScalar(size * dist);
      light.position.set(v.x, v.y + cy, v.z);
      light.lookAt(0, cy, 0);
      this.lightRig.add(light);
    };

    // Intensity is scaled by distance² so the look holds whatever the product size.
    const unit = 2.6;
    const key = new THREE.RectAreaLight(0xffffff, unit * p.key, size * 2.0 * k, size * 1.6 * k);
    place(key, [-0.8, 0.78, 1.0], 1.9);

    const fill = new THREE.RectAreaLight(0xeaf1ff, unit * p.fill, size * 2.8 * k, size * 2.2 * k);
    place(fill, [1.15, 0.22, 0.75], 2.3);

    const rim = new THREE.RectAreaLight(0xffffff, unit * p.rim, size * 0.55, size * 1.5);
    place(rim, [0.7, 0.75, -1.3], 2.0);

    this._syncLighting(true);
    this.shadows.needsUpdate = true;
  }

  /** Where the camera sits around the product, in radians. */
  _cameraAzimuth() {
    const t = this.controls.target;
    const dx = this.camera.position.x - t.x;
    const dz = this.camera.position.z - t.z;
    // Directly overhead the angle is undefined — hold the last good value so
    // the lighting does not spin when the camera crosses the pole.
    if (dx * dx + dz * dz < 1e-6) return this._lastAzimuth || 0;
    this._lastAzimuth = Math.atan2(dx, dz);
    return this._lastAzimuth;
  }

  /**
   * Orient the whole rig — area lights and environment together — relative to
   * the camera, so the face being photographed is always the face getting the
   * key light. Without this, orbiting round the back leaves the subject lit by
   * the fill and rim, which is what makes turntable views look wrong.
   *
   * `keyAngle` becomes an offset from the camera rather than a world angle.
   */
  _syncLighting(force = false) {
    const base = this.settings.lockLightsToCamera ? this._cameraAzimuth() : 0;
    const y = base + THREE.MathUtils.degToRad(this.settings.keyAngle);
    if (!force && this._appliedLightY !== undefined && Math.abs(this._appliedLightY - y) < 1e-4) return;
    this._appliedLightY = y;
    this.lightRig.rotation.y = y;
    this.scene.environmentRotation.y = y;
    // Deliberately NOT touching shadows: the contact shadow is baked from
    // directly underneath and does not depend on light direction. Marking it
    // dirty here would re-bake it on every frame of an orbit.
  }

  setLighting(patch) {
    const before = { preset: this.settings.preset, softness: this.settings.softness };
    Object.assign(this.settings, patch);
    this.renderer.toneMappingExposure = this.settings.exposure;
    this.material.envMapIntensity = this.settings.envIntensity;
    // keyAngle no longer forces a re-bake — it is applied as a rotation.
    if (before.preset !== this.settings.preset || before.softness !== this.settings.softness) {
      this.rebuildEnvironment();
      this.rebuildLights();
    }
    this._syncLighting(true);
  }

  setShadow({ on, opacity, softness }) {
    if (on !== undefined) {
      this.settings.shadowOn = on;
      this.shadows.enabled = on;
      this.shadows.group.visible = on;
    }
    if (opacity !== undefined) {
      this.settings.shadowOpacity = opacity;
      this.shadows.setOpacity(opacity);
    }
    if (softness !== undefined) {
      this.settings.shadowSoftness = softness;
      this.shadows.configure({
        w: this.bounds.w,
        d: this.bounds.d,
        h: this.bounds.h,
        opacity: this.settings.shadowOpacity,
        softness,
      });
    }
  }

  // --- background ------------------------------------------------------------

  setBackground(bg) {
    Object.assign(this.settings.background, bg);
    this.applyBackground();
  }

  applyBackground(forExport = false) {
    const bg = this.settings.background;
    this.scene.background = null;
    if (bg.mode === 'transparent') {
      this.backdrop.visible = false;
      this.renderer.setClearColor(0x000000, 0);
      return;
    }
    const base = new THREE.Color(bg.color);
    if (bg.gradient) {
      const top = base.clone().lerp(new THREE.Color(0xffffff), 0.22);
      const bottom = base.clone().lerp(new THREE.Color(0x000000), 0.4);
      const tex = gradientTexture(top.getHex(), bottom.getHex());
      if (this.backdrop.material.map) this.backdrop.material.map.dispose();
      this.backdrop.material.map = tex;
      this.backdrop.material.color.set(0xffffff);
      this.backdrop.material.needsUpdate = true;
      this.backdrop.visible = true;
      this.renderer.setClearColor(base, 1);
    } else {
      this.backdrop.visible = false;
      // Clear colour bypasses tone mapping, so #ffffff exports as exactly #ffffff.
      this.renderer.setClearColor(base, 1);
    }
  }

  // --- camera ----------------------------------------------------------------

  setView(name) {
    const v = VIEWS[name] || VIEWS.hero;
    const target = this.target || new THREE.Vector3(0, this.bounds.h / 2, 0);
    const dist = this.camera.position.distanceTo(this.controls.target) || Math.max(this.bounds.h, 100) * 3;
    const az = THREE.MathUtils.degToRad(v.az);
    const el = THREE.MathUtils.degToRad(v.el);
    this.camera.position.set(
      target.x + dist * Math.cos(el) * Math.sin(az),
      target.y + dist * Math.sin(el),
      target.z + dist * Math.cos(el) * Math.cos(az)
    );
    this.controls.target.copy(target);
    this.controls.update();
    this.fit();
  }

  setFov(fov) {
    this.baseFov = fov;
    this.applyCameraFraming();
  }

  setExportAspect(a) {
    this.exportAspect = a;
    this.applyCameraFraming();
  }

  /**
   * Preview framing must match the export exactly. When the export is wider
   * than the viewport we widen the preview's vertical FOV by the same factor
   * as the letterbox, so the guide rectangle shows the true crop.
   */
  applyCameraFraming() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    const viewAspect = w / h;
    this.camera.aspect = viewAspect;
    if (this.exportAspect >= viewAspect) {
      const f = w / this.exportAspect / h;
      this.camera.fov = (2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(this.baseFov) / 2) / f) * 180) / Math.PI;
    } else {
      this.camera.fov = this.baseFov;
    }
    this.camera.updateProjectionMatrix();
  }

  /** Frame the product for the EXPORT aspect, not the viewport. */
  fit(padding = 1.22) {
    const bb = this.mesh.geometry.boundingBox;
    if (!bb) return;
    const sphere = new THREE.Sphere();
    bb.getBoundingSphere(sphere);
    const target = new THREE.Vector3(0, this.bounds.h * 0.5, 0);

    const fovV = THREE.MathUtils.degToRad(this.baseFov);
    const fovH = 2 * Math.atan(Math.tan(fovV / 2) * this.exportAspect);
    const dist = Math.max(sphere.radius / Math.sin(fovV / 2), sphere.radius / Math.sin(fovH / 2)) * padding;

    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    if (!Number.isFinite(dir.x) || dir.lengthSq() === 0) dir.set(0.55, 0.35, 0.75).normalize();
    this.camera.position.copy(target).addScaledVector(dir, dist);
    this.controls.target.copy(target);
    this.controls.minDistance = sphere.radius * 0.4;
    this.controls.maxDistance = dist * 8;
    this.controls.update();
    this.applyCameraFraming();
  }

  resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this._lastW = w;
    this._lastH = h;
    this.renderer.setSize(w, h, false);
    this.applyCameraFraming();
  }

  // --- loop / export ---------------------------------------------------------

  _tick() {
    if (!this._running) return;
    // ResizeObserver callbacks are suppressed while a tab is hidden, so the
    // canvas can be left at a stale size. Cheap belt-and-braces check.
    if (this.container.clientWidth !== this._lastW || this.container.clientHeight !== this._lastH) {
      this.resize();
    }
    this.controls.update();
    this._syncLighting();
    if (this.shadows.enabled && this.shadows.needsUpdate) {
      this.shadows.update(this.renderer, this.scene);
    }
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Hard ceiling from the driver. Note this is only an upper bound on what is
   * legal, NOT a promise that a buffer that big can be allocated — see
   * _applyRenderSize.
   */
  maxExportSize() {
    const gl = this.renderer.getContext();
    return Math.min(this.maxTexture, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 8192, 16384);
  }

  /**
   * Resize the drawing buffer and report what the GPU ACTUALLY gave us.
   *
   * This check is the whole ballgame for exporting. When a requested size is
   * too large, the browser does not throw and does not report a GL error — it
   * quietly hands back a smaller buffer while `canvas.width` keeps claiming the
   * size you asked for. The scene still renders correctly into that smaller
   * buffer, but any attempt to copy the canvas out returns a completely empty
   * image. So the invariant to protect is:
   *
   *     canvas.width === gl.drawingBufferWidth
   *
   * The real limit is driven by GPU memory (multisampled colour + depth), so it
   * varies by machine and cannot be read from a constant.
   */
  _applyRenderSize(w, h) {
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, false);
    const gl = this.renderer.getContext();
    const got = { w: gl.drawingBufferWidth, h: gl.drawingBufferHeight };
    const ok = got.w === w && got.h === h;
    if (!ok) {
      // Remember the refused AREA, not a per-side length. The limit is driven
      // by memory, so a refusal of a wide buffer says nothing about how many
      // pixels a square one may have. Recording a side length here made the
      // ceiling ratchet downward with every non-square export.
      //
      // This is only ever a hint for whether to attempt supersampling. It can
      // never shrink the exported image — the verification below does that,
      // and only when the GPU genuinely refuses.
      this._refusedPixels = Math.min(this._refusedPixels ?? Infinity, w * h);
    }
    return { ok, ...got };
  }

  /**
   * Render one frame at an exact pixel size and hand back a PNG blob.
   * Supersamples 2x when there is headroom, which cleans up silhouette edges
   * against a transparent background far better than MSAA alone.
   */
  async exportPNG(width, height) {
    const reqW = Math.max(2, Math.round(width));
    const reqH = Math.max(2, Math.round(height));

    const prev = new THREE.Vector2();
    this.renderer.getSize(prev);
    const prevPR = this.renderer.getPixelRatio();
    const prevFov = this.camera.fov;
    const prevAspect = this.camera.aspect;

    this.lastExportNotice = null;
    this._running = false;

    // Scale both axes by the SAME factor when the request exceeds the driver
    // ceiling. Clamping each axis separately would silently change the aspect
    // ratio and therefore the crop.
    const cap = this.maxExportSize();
    const capScale = Math.min(1, cap / reqW, cap / reqH);
    width = Math.max(2, Math.floor(reqW * capScale));
    height = Math.max(2, Math.floor(reqH * capScale));

    try {
      // Supersample only when the GPU will genuinely back the larger buffer.
      // Skip the attempt outright if we already watched it refuse this many
      // pixels, so a big export does not pay for a doomed allocation.
      const wantedSS = 2;
      const ssPixels = width * wantedSS * height * wantedSS;
      let ss = this._refusedPixels != null && ssPixels >= this._refusedPixels ? 1 : wantedSS;

      let got = this._applyRenderSize(width * ss, height * ss);
      if (!got.ok && ss > 1) {
        ss = 1;
        got = this._applyRenderSize(width, height);
      }

      // Even 1:1 can be refused on a memory-constrained GPU. Shrink uniformly
      // to what it will actually give us — a smaller correct image beats an
      // empty file.
      let outW = width;
      let outH = height;
      if (!got.ok) {
        const scale = Math.min(got.w / width, got.h / height, 1);
        outW = Math.max(2, Math.floor(width * scale));
        outH = Math.max(2, Math.floor(height * scale));
        const fit = this._applyRenderSize(outW, outH);
        if (!fit.ok) {
          const s2 = Math.min(fit.w / outW, fit.h / outH, 1);
          outW = Math.max(2, Math.floor(outW * s2));
          outH = Math.max(2, Math.floor(outH * s2));
          this._applyRenderSize(outW, outH);
        }
      }

      if (outW !== reqW || outH !== reqH) {
        this.lastExportNotice =
          `This GPU could not allocate ${reqW} × ${reqH} px, so the render was ` +
          `reduced to ${outW} × ${outH} px. The framing is unchanged.`;
      }

      // Framing always follows the REQUESTED aspect, so a reduced export is
      // the same picture at fewer pixels, never a different crop.
      this.camera.aspect = reqW / reqH;
      this.camera.fov = this.baseFov;
      this.camera.updateProjectionMatrix();

      // The animation loop is paused during export, so orient the rig by hand.
      this._syncLighting(true);
      if (this.shadows.enabled) this.shadows.update(this.renderer, this.scene);
      this.renderer.render(this.scene, this.camera);

      const canvas = this.renderer.domElement;
      const gl = this.renderer.getContext();
      if (canvas.width !== gl.drawingBufferWidth || canvas.height !== gl.drawingBufferHeight) {
        // Should be unreachable now, but an empty PNG is a silent, expensive
        // failure — better to say so than to hand back a blank file.
        throw new Error(
          `The graphics driver only provided a ${gl.drawingBufferWidth} × ${gl.drawingBufferHeight} buffer. Try a smaller output size.`
        );
      }

      let blob;
      if (canvas.width === outW && canvas.height === outH) {
        blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
      } else {
        const out = document.createElement('canvas');
        out.width = outW;
        out.height = outH;
        const ctx = out.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(canvas, 0, 0, outW, outH);
        blob = await new Promise((res) => out.toBlob(res, 'image/png'));
      }
      if (!blob) throw new Error('The browser could not encode the image.');
      this.lastExportSize = { w: outW, h: outH };
      return blob;
    } finally {
      this.renderer.setPixelRatio(prevPR);
      this.renderer.setSize(prev.x, prev.y, false);
      this.camera.fov = prevFov;
      this.camera.aspect = prevAspect;
      this.camera.updateProjectionMatrix();
      this.shadows.needsUpdate = true;
      this._running = true;
    }
  }

  /**
   * Rebuild everything that lived on the GPU. three re-uploads geometry and
   * textures by itself, but the environment map and the baked shadow are
   * render-target products and have to be regenerated.
   */
  restore() {
    try {
      this.rebuildEnvironment();
      this.rebuildLights();
      if (this.material.map) this.material.map.needsUpdate = true;
      this.shadows.needsUpdate = true;
      this.resize();
      this._running = true;
    } catch (err) {
      console.error('Could not restore the render context', err);
    }
  }

  dispose() {
    this._running = false;
    this.renderer.setAnimationLoop(null);
    window.removeEventListener('resize', this._onResize);
    this._ro?.disconnect();
    this.shadows.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
  }
}
