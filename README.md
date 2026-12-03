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

The color still stops on the mesh’s existing triangles. A smooth pen line is not cut into the surface yet.
