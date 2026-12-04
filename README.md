# Fairline

Paint filament regions on an STL the way you paint a picture, then export a 3MF that OrcaSlicer and Bambu Studio read as already painted.

## Run

```bash
npm install
npm run dev
```

Open the URL Vite prints. One finger or a pencil draws. Two fingers spin. Pinch zooms.

## Tools

- **Lasso** draws a loop and fills only the faces you can see.
- **Pen** drops corner points on the surface. Fill, or tap the first point to close.
- **Seam** connects points along mesh edges. Orbit to trace around a feature, select **Close seam**, then tap either side to paint the connected region, including surfaces out of view. Points snap to mesh vertices. On coarse meshes, use Pen for a precise boundary in the current view.
- **Brush** and **Eraser** stamp a circle. Eraser returns faces to filament 1.
- **Wand** grows across faces that still face the same way. Spread is the angle limit.
- **Spin** orbits. Two fingers or right-drag also orbit.

**3MF** downloads the file. On an iPad it opens the share sheet.

## What is in the file

Triangles are stored loose (no shared vertices) so a color change has a hard edge. Each triangle gets a Bambu `paint_color` code: filament 1 is `4`, filament 2 is `8`, filament 3 is `0C`, then `1C`, `2C`, and so on. The code picks the slicer slot, not the swatch hex. Swatch colors are also written to `Metadata/project_settings.config`.

STL files are treated as Z-up millimeters, shown Y-up, and written back Z-up.

## Layout

| Path | Role |
|---|---|
| `src/components/painter/PainterApp.tsx` | Screen, tools, swatches |
| `src/components/painter/engine.ts` | Viewport, picking, tools, undo |
| `src/components/painter/mascot.ts` | Sample figure |
| `src/lib/paint/mesh.ts` | STL, normals, wand flood, paint codes |
| `src/lib/paint/export3mf.ts` | 3MF zip |

`mesh.ts` does not import Three.js.

Pen Fill follows the closed path on the visible surface, subdividing triangles along the color boundary while preserving the model’s shape. Fill is one undo step and the exported 3MF uses the painted triangles shown on screen. Keep the corners in view and use a loop that does not cross itself. The guide skips empty space and Fill clips paint to the visible surface. Pen and Seam keep separate drafts and guides.

Run the geometry tests with `node --test tests/*.test.ts` on Node 22.18 or newer.
