# 3D Product Builder — Plan

A single-purpose tool for turning a fireworks device's dimensions and its flat artwork
into finished product renderings.

---

## 1. The one idea the whole thing rests on

A 3D texture-mapping tool normally has two separate, drifting sources of truth: the UV
layout inside the 3D app, and the artwork file the designer paints. Keeping them aligned
is the part that goes wrong, and it is the part a non-3D user cannot debug.

So this tool has **one** source of truth. `src/core/layout.js` flattens a shape into a set
of patches on a sheet measured in millimetres. Each patch carries two functions:

```
toMm(s, t)  ->  where this point sits on the printed template
to3D(s, t)  ->  where this point sits on the product
```

The template exporter draws with `toMm`. The geometry builder assigns UVs with `toMm` and
positions with `to3D`. They read the same object, so they cannot disagree. Add a shape by
writing one layout builder; the template, the UVs, the 3D mesh, and the labelled net all
follow for free.

The flattening is a true **isometry** — distances on the sheet equal distances on the
product surface. That is what makes the template *dimensioned*: 30 mm of artwork prints as
30 mm on the device. `tools/verify-geometry.mjs` measures this directly (it compares the
first fundamental forms of the two maps) across 11 shape configurations. Currently 110/110
checks pass, with agreement to ~1e-7 relative.

---

## 2. Why not Blender

You suggested paring down an existing open-source modeller, and Blender is the obvious
candidate. I went the other way for the core tool, deliberately:

- **The modelling isn't the hard part.** Four analytic primitives is a few hundred lines.
  Blender's value is in what we would not use.
- **Blender's unwrapper is the wrong tool.** It produces UV islands optimised for low
  distortion — not a dimensioned, labelled, bleed-marked net with fold lines and a scale
  bar. We would be writing that addon regardless, so Blender contributes nothing to the
  step that actually matters.
- **The UI goal is incompatible.** "Obvious for users who know little about 3D art" and
  "Blender with panels hidden" pull in opposite directions. Users still land in Blender's
  interaction model, and a hidden feature is one keystroke from reappearing.
- **Distribution.** This runs from a folder with no install. Blender is a ~400 MB
  dependency plus a Python addon to version and maintain.

**But Blender is still the right answer for Phase 3.** Because geometry and UVs are
generated analytically, exporting a `.blend`/glTF plus a headless Cycles scene is
straightforward — see the roadmap. The plan is to use it as an optional high-quality
render backend, not as the authoring environment.

---

## 3. What the prototype does today

Working, end to end:

| Step | Status |
|---|---|
| **1. Shape & size** | Box, tapered box, cylinder, cone/truncated cone. Numeric entry in mm or inches, with presets sized from real device classes. |
| **2. Template** | Downloads a dimensioned sheet as PNG (150/300/600 DPI) or true-scale SVG. Cut lines, fold lines, safe area, bleed, panel names, per-panel dimensions, seam markers, registration marks, a 100 mm scale bar, and a spec block. |
| **3. Artwork** | Drag-and-drop PNG/JPG. Resolution-independent — only the aspect has to match, and a mismatch is reported with the exact pixel size to re-export at. A toggle flips back to the template guides to check alignment on the model. Matte / satin / gloss finishes. |
| **4. Studio & export** | Softbox environment lighting, three presets, light rotation, softness, exposure, soft contact shadow, transparent / solid / gradient background. Six camera views plus free orbit. PNG export at any size up to the GPU limit, 2× supersampled, with a live frame guide showing the exact crop. |
| **Project files** | `.fw3d` JSON holding dimensions, studio settings, and the embedded artwork. |

### Lighting approach

Two things working together, which is what makes it read as photography rather than as a
3D viewport:

1. An **environment map baked from glowing rectangles** — actual softboxes, key/fill/top
   strip/rim. This drives both diffuse and specular, and it is what produces the long soft
   highlights along an edge.
2. **RectAreaLights** in the same positions for the directional gradient across surfaces.

Grounding is a **baked contact shadow**: the product is rendered from underneath into an
alpha mask, blurred, and laid on the floor. Unlike a shadow-mapped light this composites
correctly over a transparent background, which matters because transparent PNG is the
main deliverable.

### Conventions worth knowing

- **Box:** the four walls print as one continuous strip (FRONT → RIGHT → BACK → LEFT), so
  artwork can run unbroken across the corners. The seam falls at the front-left corner.
- **Cylinder / cone:** the seam is at the **back**, which puts the front of the device at
  the centre of the wrap. Strip width is π × diameter.
- **Cone:** the wrap is a fan (a ring sector), not a rectangle — the same shape as a
  lampshade pattern.
- **Tapered box:** the four walls cannot be unrolled as one flat strip, so they print as
  four separate panels. Panel height is the **true slant height**, not the vertical height.
- **Top panel:** its "up" points toward the back of the device, so the label reads
  correctly when you stand in front of the product.

---

## 4. Roadmap

### Phase 2 — coverage and workflow (next)
- **More shapes:** N-sided prism (hex/octagon cakes), cylinder-with-cone-top (rockets,
  missiles), stepped/multi-tier cakes, sphere via equirectangular mapping (shells).
- **Fuse and hardware.** Real devices have a visible fuse, sometimes a plastic base or a
  cap. Right now we render a clean prism. This is probably the biggest realism gap — see
  the open questions.
- **True joined unroll** for tapered walls, as an option, for single-piece wraps.
- **Glue tabs** on the net, if these templates ever drive physical prototypes.
- **Batch view export** — one click for hero / front / three-quarter / top.
- **Turntable** MP4 or frame sequence for video use.

### Phase 3 — render quality
- **Headless Blender/Cycles backend.** Export the generated mesh + UVs + a studio scene,
  render with path tracing and denoising, return a PNG. Same UI, a "Hero render" button.
- Or **in-browser path tracing** via `three-gpu-pathtracer`, which keeps the zero-install
  property at some quality cost.
- Either way the current realtime renderer stays as the interactive preview.

### Phase 4 — catalogue scale
- Batch mode: a CSV of SKUs and artwork files in, a folder of renders out.
- Shared studio presets so a whole catalogue looks consistent.
- Optional: hook into the existing product catalogue so renders attach to SKUs directly.

---

## 5. Open questions — where your feedback matters most

1. **Fuse and hardware.** Do the renders need a visible fuse, base, or cap to be usable,
   or is the clean device body enough? This drives a lot of Phase 2.
2. **Panel order and seam placement.** I chose FRONT-first for boxes and a back seam for
   tubes. If your artwork files already follow a house convention, I should match it
   instead — this is cheap to change now and expensive later.
3. **Tapered walls.** Four separate panels (current) or one joined fan? Depends on how
   your printer actually produces the wraps.
4. **Print spec.** Defaults are 300 DPI, 3 mm bleed, 4 mm safe. Are those your house
   values? Is CMYK output ever required, or is RGB fine since these are renders?
5. **Group shots.** Is one device per image always the deliverable, or do you need
   multiple devices arranged in one scene?
6. **Where renders go.** Print, web, and video have different needs (CMYK-safe colour,
   transparent PNG, alpha video). Knowing the dominant use sharpens Phase 3.

---

## 6. Layout of the code

```
index.html              UI shell
src/app.js              state, wiring, the four steps
src/styles.css
src/core/
  units.js              mm is the internal unit; inches only at the edges
  shapes.js             shape catalogue + presets (add a shape here)
  layout.js             THE SOURCE OF TRUTH — flattening, patches, pieces
  geometry.js           one builder for every shape: patches -> mesh + UVs
  template.js           the printed sheet, PNG and SVG from one draw routine
  studio.js             renderer, softbox environment, camera, PNG export
  contactShadows.js     baked soft ground shadow
  project.js            save / load / download
tools/
  verify-geometry.mjs   headless correctness suite (npm run verify)
  dev-capture.js        dev-only: lets the page write renders to disk
```
