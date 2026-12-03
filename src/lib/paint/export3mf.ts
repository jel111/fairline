import { zipSync } from "fflate";
import { paintColorCode } from "@/lib/paint/mesh";

export type ExportMesh = {
  /** Display-space triangle corners, 9 floats per face. */
  positions: Float32Array;
  /** Filament slot per face, 0-based. */
  slots: Uint8Array;
  /** How many swatches exist. */
  colors: readonly string[];
  name: string;
  /**
   * Map a display point into file space (Z-up millimeters).
   * STL imports reverse the view transform. The sample mascot maps Y-up to Z-up.
   */
  toFile: (x: number, y: number, z: number) => [number, number, number];
};

function xmlEscape(value: string): string {
  return value
    .replaceAll("&", "&" + "amp;")
    .replaceAll("<", "&" + "lt;")
    .replaceAll(">", "&" + "gt;")
    .replaceAll('"', "&" + "quot;");
}

export function build3mf(mesh: ExportMesh): Uint8Array {
  const faceCount = mesh.slots.length;
  const chunks: string[] = [];
  chunks.push(`<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021">
  <metadata name="Application">BambuStudio-02.07.01.62</metadata>
  <metadata name="BambuStudio:3mfVersion">1</metadata>
  <metadata name="Title">${xmlEscape(mesh.name)}</metadata>
  <resources>
    <object id="1" type="model" name="${xmlEscape(mesh.name)}">
      <mesh>
        <vertices>`);
  const pos = mesh.positions;
  for (let f = 0; f < faceCount; f++) {
    const o = f * 9;
    for (let k = 0; k < 3; k++) {
      const [x, y, z] = mesh.toFile(pos[o + k * 3], pos[o + k * 3 + 1], pos[o + k * 3 + 2]);
      chunks.push(
        `<vertex x="${x.toFixed(4)}" y="${y.toFixed(4)}" z="${z.toFixed(4)}"/>`,
      );
    }
  }
  chunks.push(`</vertices><triangles>`);
  for (let f = 0; f < faceCount; f++) {
    const code = paintColorCode(mesh.slots[f] + 1);
    const v = f * 3;
    chunks.push(
      `<triangle v1="${v}" v2="${v + 1}" v3="${v + 2}" paint_color="${code}"/>`,
    );
  }
  chunks.push(`</triangles></mesh></object></resources>
  <build>
    <item objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>
  </build>
</model>`);

  const colours = mesh.colors.map((hex) => hex.toUpperCase());
  const project = JSON.stringify(
    {
      version: "2.3.5",
      from: "project",
      filament_colour: colours,
      filament_type: colours.map(() => "PLA"),
    },
    null,
    2,
  );

  const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
  <Default Extension="config" ContentType="text/plain"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;

  const enc = new TextEncoder();
  return zipSync(
    {
      "[Content_Types].xml": enc.encode(contentTypes),
      "_rels/.rels": enc.encode(rels),
      "3D/3dmodel.model": enc.encode(chunks.join("")),
      "Metadata/project_settings.config": enc.encode(project),
    },
    { level: 1 },
  );
}
