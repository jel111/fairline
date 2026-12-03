/** Pure mesh helpers: STL, region flood, screen polygon, filament codes. */

export function paintColorCode(extruder: number): string {
  const slot = Math.max(1, Math.min(16, extruder));
  if (slot === 1) return "4";
  if (slot === 2) return "8";
  const z = slot - 3;
  return z.toString(16).toUpperCase() + "C";
}

export function parseSTL(buffer: ArrayBuffer): Float32Array {
  if (buffer.byteLength < 15) throw new Error("That file is not an STL.");
  const view = new DataView(buffer);
  const declared = view.getUint32(80, true);
  const expected = 84 + declared * 50;
  const head = new TextDecoder()
    .decode(new Uint8Array(buffer, 0, Math.min(80, buffer.byteLength)))
    .trimStart()
    .toLowerCase();
  const lengthMatches = declared > 0 && Math.abs(buffer.byteLength - expected) < 16;
  if (lengthMatches && !(head.startsWith("solid") && buffer.byteLength !== expected)) {
    const positions = new Float32Array(declared * 9);
    let offset = 84;
    let p = 0;
    for (let i = 0; i < declared; i++) {
      offset += 12;
      for (let k = 0; k < 9; k++) {
        positions[p++] = view.getFloat32(offset, true);
        offset += 4;
      }
      offset += 2;
    }
    return positions;
  }
  const text = new TextDecoder().decode(buffer);
  if (!/facet/i.test(text)) throw new Error("That file is not an STL.");
  const matches = text.matchAll(
    /vertex\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/g,
  );
  const nums: number[] = [];
  for (const match of matches) {
    nums.push(Number(match[1]), Number(match[2]), Number(match[3]));
  }
  if (nums.length < 9 || nums.length % 9 !== 0) {
    throw new Error("The STL has no triangles.");
  }
  return Float32Array.from(nums);
}

export function pointInPolygon(
  x: number,
  y: number,
  poly: readonly { x: number; y: number }[],
): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const yi = poly[i].y;
    const yj = poly[j].y;
    const xi = poly[i].x;
    const xj = poly[j].x;
    const crosses = yi > y !== yj > y;
    if (crosses) {
      const xCross = ((xj - xi) * (y - yi)) / (yj - yi) + xi;
      if (x < xCross) inside = !inside;
    }
  }
  return inside;
}

function quantKey(x: number, y: number, z: number): string {
  return `${Math.round(x * 100)},${Math.round(y * 100)},${Math.round(z * 100)}`;
}

/** Area-weighted smooth vertex normals, one vec3 per corner (non-indexed). */
export function smoothVertexNormals(positions: Float32Array): Float32Array {
  const corners = positions.length / 3;
  const faceCount = corners / 3;
  const normals = new Float32Array(positions.length);
  const acc = new Map<string, [number, number, number]>();
  const keys = new Array<string>(corners);
  for (let f = 0; f < faceCount; f++) {
    const o = f * 9;
    const ax = positions[o];
    const ay = positions[o + 1];
    const az = positions[o + 2];
    const bx = positions[o + 3];
    const by = positions[o + 4];
    const bz = positions[o + 5];
    const cx = positions[o + 6];
    const cy = positions[o + 7];
    const cz = positions[o + 8];
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    for (let k = 0; k < 3; k++) {
      const key = quantKey(positions[o + k * 3], positions[o + k * 3 + 1], positions[o + k * 3 + 2]);
      keys[f * 3 + k] = key;
      const bucket = acc.get(key) ?? [0, 0, 0];
      bucket[0] += nx;
      bucket[1] += ny;
      bucket[2] += nz;
      acc.set(key, bucket);
    }
  }
  for (let c = 0; c < corners; c++) {
    const bucket = acc.get(keys[c]) ?? [0, 1, 0];
    const len = Math.hypot(bucket[0], bucket[1], bucket[2]) || 1;
    normals[c * 3] = bucket[0] / len;
    normals[c * 3 + 1] = bucket[1] / len;
    normals[c * 3 + 2] = bucket[2] / len;
  }
  return normals;
}

export function faceNormals(positions: Float32Array): Float32Array {
  const faceCount = positions.length / 9;
  const out = new Float32Array(faceCount * 3);
  for (let f = 0; f < faceCount; f++) {
    const o = f * 9;
    const ax = positions[o];
    const ay = positions[o + 1];
    const az = positions[o + 2];
    const bx = positions[o + 3];
    const by = positions[o + 4];
    const bz = positions[o + 5];
    const cx = positions[o + 6];
    const cy = positions[o + 7];
    const cz = positions[o + 8];
    let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    out[f * 3] = nx;
    out[f * 3 + 1] = ny;
    out[f * 3 + 2] = nz;
  }
  return out;
}

export function buildAdjacency(positions: Float32Array): number[][] {
  const faceCount = positions.length / 9;
  const adj: number[][] = Array.from({ length: faceCount }, () => []);
  const edges = new Map<string, number>();
  for (let f = 0; f < faceCount; f++) {
    const o = f * 9;
    for (let e = 0; e < 3; e++) {
      const a = e * 3;
      const b = ((e + 1) % 3) * 3;
      const ka = quantKey(positions[o + a], positions[o + a + 1], positions[o + a + 2]);
      const kb = quantKey(positions[o + b], positions[o + b + 1], positions[o + b + 2]);
      const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const prev = edges.get(key);
      if (prev === undefined) {
        edges.set(key, f);
      } else if (prev !== f) {
        adj[f].push(prev);
        adj[prev].push(f);
      }
    }
  }
  return adj;
}

/** Grow from a seed while the surface still faces roughly the same way. */
export function floodFacing(
  start: number,
  adj: readonly number[][],
  normals: Float32Array,
  minDot: number,
): number[] {
  const seen = new Uint8Array(adj.length);
  const stack = [start];
  const out: number[] = [];
  seen[start] = 1;
  const sx = normals[start * 3];
  const sy = normals[start * 3 + 1];
  const sz = normals[start * 3 + 2];
  while (stack.length > 0) {
    const face = stack.pop() as number;
    out.push(face);
    const neighbors = adj[face];
    for (let i = 0; i < neighbors.length; i++) {
      const next = neighbors[i];
      if (seen[next]) continue;
      const dot =
        normals[next * 3] * sx + normals[next * 3 + 1] * sy + normals[next * 3 + 2] * sz;
      if (dot >= minDot) {
        seen[next] = 1;
        stack.push(next);
      }
    }
  }
  return out;
}

export function seatOnFloor(positions: Float32Array): {
  positions: Float32Array;
  offset: [number, number, number];
} {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    out[i] = positions[i] - cx;
    out[i + 1] = positions[i + 1] - minY;
    out[i + 2] = positions[i + 2] - cz;
  }
  return { positions: out, offset: [cx, minY, cz] };
}

/** Rotate Z-up file coordinates into a Y-up view. */
export function zUpToYUp(positions: Float32Array): Float32Array {
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    out[i] = x;
    out[i + 1] = z;
    out[i + 2] = -y;
  }
  return out;
}
