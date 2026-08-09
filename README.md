# 3D Product Builder

Turns a consumer fireworks device's dimensions plus its flat artwork into finished product
renderings. Nothing else — no scene building, no 3D concepts to learn.

![sample](.captures/final-artwork-hero.png)

## Run it

```bash
npm install
```

```bash
npm run dev
```

Then open <http://localhost:5173>. On Windows you can also double-click `start.bat`.

To check the geometry and flattening maths at any time:

```bash
npm run verify
```

## The workflow

**1 — Shape & size.** Pick box, tapered box, cylinder, or cone. Type the dimensions in
millimetres or inches, or start from a preset sized like a real device class.

**2 — Template.** Download the flattened sheet — PNG for Photoshop, or SVG for
Illustrator (opens at true physical scale). It arrives with every panel named and
measured, plus cut lines, fold lines, safe area, bleed, and a 100 mm reference bar.

**3 — Artwork.** Paint on layers *above* the template, hide the template layer, export a
flat image, and drop it back in. Do not resize or crop the canvas. Any resolution works as
long as the proportions match — if they don't, the tool tells you the exact pixel size to
re-export at. Tick *Show template guides* at any time to check that artwork is landing
where you intended.

**4 — Studio & export.** Choose lighting, rotate the key light, set exposure and shadow,
pick a background (transparent, solid, or gradient), frame the shot, and export a PNG at
whatever size you need. The dashed rectangle in the viewport is the exact crop you'll get.

Save the whole thing — dimensions, studio setup, and artwork — as a `.fw3d` project file.

## Things worth knowing

- **The template is dimensioned.** 30 mm of artwork on the sheet is 30 mm on the finished
  device. This is verified mathematically, not by eye.
- **Box walls print as one strip** (FRONT → RIGHT → BACK → LEFT), so artwork can run
  unbroken around the corners. The seam is at the front-left corner.
- **Tubes and cones seam at the back**, which puts the front of the device at the centre
  of the wrap.
- **A cone's wrap is a fan**, not a rectangle — like a lampshade pattern.
- **A tapered box prints as four separate panels**, because tapered walls can't be
  unrolled as one flat strip. Panel height is the true slant height, not the vertical
  height.
- **Transparent backgrounds keep their shadow.** The ground shadow is composited with
  alpha, so it survives into a transparent PNG.

## Sample output

`.captures/` holds output generated while building and testing this: printed templates for
each shape, plus renders. `template-box.png` and `template-cone.png` are the clearest
examples of what step 2 produces.

## Documentation

See [PLAN.md](PLAN.md) for the architecture, why this isn't a Blender addon, the roadmap,
and the open questions I'd like feedback on.
