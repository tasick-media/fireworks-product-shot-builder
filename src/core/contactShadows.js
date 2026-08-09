// Soft contact shadow under the product.
//
// Renders the product from directly underneath with an orthographic camera,
// writing "how close is this surface to the floor" into an alpha channel, then
// blurs it and pastes it onto a ground plane. This is what gives product shots
// their grounded look without needing a shadow-mapped light, and it composites
// correctly over a transparent background.

import * as THREE from 'three';
import { HorizontalBlurShader } from 'three/addons/shaders/HorizontalBlurShader.js';
import { VerticalBlurShader } from 'three/addons/shaders/VerticalBlurShader.js';

const DEPTH_VERT = /* glsl */ `
  varying float vDist;
  void main() {
    vec4 mv = modelViewMatrix * vec4( position, 1.0 );
    vDist = -mv.z;                       // distance from the floor camera
    gl_Position = projectionMatrix * mv;
  }
`;

const DEPTH_FRAG = /* glsl */ `
  uniform float uFar;
  uniform float uDarkness;
  varying float vDist;
  void main() {
    float d = clamp( vDist / uFar, 0.0, 1.0 );
    // Squared falloff reads closer to a real occlusion gradient than linear.
    float a = ( 1.0 - d );
    gl_FragColor = vec4( 0.0, 0.0, 0.0, a * a * uDarkness );
  }
`;

export class ContactShadows {
  constructor(resolution = 1024) {
    this.resolution = resolution;
    this.group = new THREE.Group();
    this.group.name = 'contactShadows';

    const rtOpts = { depthBuffer: false, stencilBuffer: false };
    this.rt = new THREE.WebGLRenderTarget(resolution, resolution, rtOpts);
    this.rt.texture.generateMipmaps = false;
    this.rtBlur = new THREE.WebGLRenderTarget(resolution, resolution, rtOpts);
    this.rtBlur.texture.generateMipmaps = false;

    this.depthMaterial = new THREE.ShaderMaterial({
      uniforms: { uFar: { value: 1 }, uDarkness: { value: 1 } },
      vertexShader: DEPTH_VERT,
      fragmentShader: DEPTH_FRAG,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
      // MAX blending keeps the silhouette flat instead of stacking up darkness
      // wherever the product happens to be thick.
      blending: THREE.CustomBlending,
      blendEquation: THREE.MaxEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
    });

    this.planeMaterial = new THREE.MeshBasicMaterial({
      map: this.rt.texture,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.plane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(Math.PI / 2), this.planeMaterial);
    this.plane.userData.noShadow = true;
    this.plane.position.y = -0.05;
    this.group.add(this.plane);

    // Looks straight up from the floor.
    this.camera = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0, 1);
    this.camera.rotation.x = Math.PI / 2;
    this.group.add(this.camera);

    this.hBlur = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(HorizontalBlurShader.uniforms),
      vertexShader: HorizontalBlurShader.vertexShader,
      fragmentShader: HorizontalBlurShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this.vBlur = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(VerticalBlurShader.uniforms),
      vertexShader: VerticalBlurShader.vertexShader,
      fragmentShader: VerticalBlurShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });

    this.fsScene = new THREE.Scene();
    this.fsQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.hBlur);
    this.fsScene.add(this.fsQuad);
    this.fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.blurPx = 6;
    this.enabled = true;
    this.needsUpdate = true;
  }

  /** Size the catcher to the product. `w`/`d` are the footprint, `h` the height. */
  configure({ w, d, h, opacity = 0.7, darkness = 1, softness = 0.5 }) {
    const foot = Math.max(w, d, 1);
    const size = foot * 2.8;
    const far = Math.max(1, Math.min(h, foot * 0.55));

    this.plane.geometry.dispose();
    this.plane.geometry = new THREE.PlaneGeometry(size, size).rotateX(Math.PI / 2);

    this.camera.left = -size / 2;
    this.camera.right = size / 2;
    this.camera.top = size / 2;
    this.camera.bottom = -size / 2;
    this.camera.near = 0;
    this.camera.far = far;
    this.camera.updateProjectionMatrix();

    this.depthMaterial.uniforms.uFar.value = far;
    this.depthMaterial.uniforms.uDarkness.value = darkness;
    this.planeMaterial.opacity = opacity;
    this.blurPx = 1 + softness * 16;
    this.needsUpdate = true;
  }

  setOpacity(v) {
    this.planeMaterial.opacity = v;
  }

  _blurPass(renderer, amount) {
    this.fsQuad.material = this.hBlur;
    this.hBlur.uniforms.tDiffuse.value = this.rt.texture;
    this.hBlur.uniforms.h.value = amount / this.resolution;
    renderer.setRenderTarget(this.rtBlur);
    renderer.clear();
    renderer.render(this.fsScene, this.fsCam);

    this.fsQuad.material = this.vBlur;
    this.vBlur.uniforms.tDiffuse.value = this.rtBlur.texture;
    this.vBlur.uniforms.v.value = amount / this.resolution;
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(this.fsScene, this.fsCam);
  }

  /** Re-bake the shadow. Only needs calling when the product or settings change. */
  update(renderer, scene) {
    if (!this.enabled) return;

    const hidden = [];
    scene.traverse((o) => {
      if (o.userData?.noShadow && o.visible) {
        o.visible = false;
        hidden.push(o);
      }
    });

    const prevBg = scene.background;
    const prevRT = renderer.getRenderTarget();
    const prevTone = renderer.toneMapping;
    const prevClear = new THREE.Color();
    renderer.getClearColor(prevClear);
    const prevClearAlpha = renderer.getClearAlpha();

    scene.background = null;
    scene.overrideMaterial = this.depthMaterial;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setClearColor(0x000000, 0);

    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(scene, this.camera);

    scene.overrideMaterial = null;
    this._blurPass(renderer, this.blurPx);
    this._blurPass(renderer, this.blurPx * 0.4);

    renderer.setRenderTarget(prevRT);
    renderer.setClearColor(prevClear, prevClearAlpha);
    renderer.toneMapping = prevTone;
    scene.background = prevBg;
    for (const o of hidden) o.visible = true;

    this.needsUpdate = false;
  }

  dispose() {
    this.rt.dispose();
    this.rtBlur.dispose();
    this.plane.geometry.dispose();
    this.planeMaterial.dispose();
    this.depthMaterial.dispose();
    this.hBlur.dispose();
    this.vBlur.dispose();
    this.fsQuad.geometry.dispose();
  }
}
