import { pointInPolygon } from "./mesh.ts";

type Point = { x: number; y: number };
type Projected = Point & { w: number; z?: number };
type Weights = [number, number, number];
type Cell = { corners: Weights[]; slot: number };
type Edge = { key: string; reversed: boolean };

const EPS = 1e-9;
const CORNERS: Weights[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

function cross(a: Point, b: Point, p: Point) {
  return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
}

export function isSimpleLoop(loop: Point[]) {
  if (loop.length < 3) return false;
  let area = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    if (Math.hypot(a.x - b.x, a.y - b.y) < EPS) return false;
    area += a.x * b.y - a.y * b.x;
    for (let j = i + 2; j < loop.length; j++) {
      if (i === 0 && j === loop.length - 1) continue;
      const c = loop[j];
      const d = loop[(j + 1) % loop.length];
      const overlaps = Math.max(a.x, b.x) >= Math.min(c.x, d.x)
        && Math.max(c.x, d.x) >= Math.min(a.x, b.x)
        && Math.max(a.y, b.y) >= Math.min(c.y, d.y)
        && Math.max(c.y, d.y) >= Math.min(a.y, b.y);
      if (overlaps && cross(a, b, c) * cross(a, b, d) <= 0
        && cross(c, d, a) * cross(c, d, b) <= 0) return false;
    }
  }
  return Math.abs(area) > EPS;
}

function split(corners: Weights[], distances: number[]): Weights[][] {
  const values = corners.map(([a, b, c]) => a * distances[0] + b * distances[1] + c * distances[2]);
  if (!values.some(d => d > EPS) || !values.some(d => d < -EPS)) return [corners];
  const positive: Weights[] = [];
  const negative: Weights[] = [];
  for (let i = 0; i < corners.length; i++) {
    const j = (i + 1) % corners.length;
    const d = values[i];
    const next = values[j];
    if (d >= -EPS) positive.push(corners[i]);
    if (d <= EPS) negative.push(corners[i]);
    if ((d > EPS && next < -EPS) || (d < -EPS && next > EPS)) {
      const t = d / (d - next);
      const a = corners[i], b = corners[j];
      const intersection: Weights = [
        a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2]),
      ];
      positive.push(intersection);
      negative.push(intersection);
    }
  }
  return [positive, negative];
}

function center(corners: Weights[]): Weights {
  const result: Weights = [0, 0, 0];
  for (const point of corners) {
    for (let i = 0; i < 3; i++) result[i] += point[i] / corners.length;
  }
  return result;
}

function projectPoint(point: Weights, triangle: Projected[]) {
  let x = 0, y = 0, z = 0, w = 0;
  for (let i = 0; i < 3; i++) {
    const weight = point[i] * triangle[i].w;
    x += weight * triangle[i].x;
    y += weight * triangle[i].y;
    z += weight * (triangle[i].z ?? 0);
    w += weight;
  }
  return { x: x / w, y: y / w, z: z / w };
}

function edgeAt(positions: Float32Array, face: number, edge: number): Edge {
  const a = face * 9 + edge * 3;
  const b = face * 9 + ((edge + 1) % 3) * 3;
  const first = `${positions[a]},${positions[a + 1]},${positions[a + 2]}`;
  const second = `${positions[b]},${positions[b + 1]},${positions[b + 2]}`;
  return first < second
    ? { key: `${first}|${second}`, reversed: false }
    : { key: `${second}|${first}`, reversed: true };
}

function edgeParam(t: number, reversed: boolean) {
  return Math.round((reversed ? 1 - t : t) / EPS) * EPS;
}

/** Subdivide in parent-triangle coordinates so every new vertex stays on its surface. */
export function cutPen(
  positions: Float32Array,
  slots: Uint8Array,
  visible: ReadonlySet<number>,
  loop: Point[],
  slot: number,
  project: (x: number, y: number, z: number) => Projected,
  foreground: (face: number, triangle: Projected[]) => Projected[][] = () => [],
  shading?: Float32Array,
) {
  if (!isSimpleLoop(loop)) return null;
  const cellsByFace = new Map<number, Cell[]>();
  const edgeCuts = new Map<string, Set<number>>();
  for (const face of visible) {
    if (slots[face] === slot) continue;
    const triangle = CORNERS.map((_, i) => {
      const o = face * 9 + i * 3;
      return project(positions[o], positions[o + 1], positions[o + 2]);
    });
    if (triangle.some(p => p.w <= 0)) continue;
    let polygons = [CORNERS];
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length];
      if ((["x", "y"] as const).some(axis =>
        triangle.every(p => p[axis] < Math.min(a[axis], b[axis]))
        || triangle.every(p => p[axis] > Math.max(a[axis], b[axis])))) continue;
      // Multiplying by clip W makes the projected line linear in surface coordinates.
      const distance = triangle.map(p => cross(a, b, p) * p.w);
      polygons = polygons.flatMap(corners => split(corners, distance));
    }
    const occluders = foreground(face, triangle).flatMap(points => {
      const [a, b, c] = points;
      const area = cross(a, b, c);
      if (Math.abs(area) < EPS || points.some(p => p.w <= 0)) return [];
      const depth = (p: Point) => ((a.z ?? 0) * cross(b, c, p)
        + (b.z ?? 0) * cross(c, a, p) + (c.z ?? 0) * cross(a, b, p)) / area;
      for (let i = 0; i < 3; i++) {
        const distances = triangle.map(p => cross(points[i], points[(i + 1) % 3], p) * p.w);
        polygons = polygons.flatMap(corners => split(corners, distances));
      }
      const distances = triangle.map(p => ((p.z ?? 0) - depth(p)) * p.w);
      polygons = polygons.flatMap(corners => split(corners, distances));
      return [{ points, depth }];
    });
    const cells = polygons.map(corners => {
      const p = projectPoint(center(corners), triangle);
      const painted = pointInPolygon(p.x, p.y, loop) && !occluders.some(({ points, depth }) =>
        depth(p) < p.z - EPS && pointInPolygon(p.x, p.y, points));
      return { corners, slot: painted ? slot : slots[face] };
    });
    if (!cells.some(cell => cell.slot === slot)) continue;
    const painted = cells.every(cell => cell.slot === slot) ? [{ corners: CORNERS, slot }] : cells;
    cellsByFace.set(face, painted);
    if (painted.length === 1) continue;
    for (let e = 0; e < 3; e++) {
      const next = (e + 1) % 3, opposite = (e + 2) % 3;
      const edge = edgeAt(positions, face, e);
      for (const { corners } of painted) {
        for (const point of corners) {
          if (Math.abs(point[opposite]) > EPS || point[next] <= EPS || point[next] >= 1 - EPS) continue;
          let cuts = edgeCuts.get(edge.key);
          if (!cuts) edgeCuts.set(edge.key, cuts = new Set());
          cuts.add(edgeParam(point[next], edge.reversed));
        }
      }
    }
  }
  if (!cellsByFace.size) return null;

  const out: number[] = [];
  const colors: number[] = [];
  const normals: number[] = [];
  const parents: number[] = [];
  for (let face = 0; face < slots.length; face++) {
    const edges = edgeCuts.size ? CORNERS.map((_, i) => edgeAt(positions, face, i)) : [];
    const cuts = edges.map(edge => edgeCuts.get(edge.key));
    const cells = cellsByFace.get(face);
    const offset = face * 9;
    if ((!cells || cells.length === 1) && !cuts.some(Boolean)) {
      out.push(...positions.subarray(offset, offset + 9));
      if (shading) normals.push(...shading.subarray(offset, offset + 9));
      colors.push(cells?.[0].slot ?? slots[face]);
      parents.push(face);
      continue;
    }
    function vertex(point: Weights) {
      const edgeIndex = point.findIndex((_, i) => Math.abs(point[(i + 2) % 3]) <= EPS);
      const next = (edgeIndex + 1) % 3;
      const edge = edges[edgeIndex];
      if (edge && point[next] > EPS && point[next] < 1 - EPS) {
        const t = edgeParam(point[next], edge.reversed);
        const a = edge.reversed ? next : edgeIndex;
        const b = edge.reversed ? edgeIndex : next;
        point = [0, 0, 0];
        point[a] = 1 - t;
        point[b] = t;
        for (let axis = 0; axis < 3; axis++) {
          out.push(positions[offset + a * 3 + axis] * (1 - t) + positions[offset + b * 3 + axis] * t);
        }
      } else {
        for (let axis = 0; axis < 3; axis++) {
          out.push(point.reduce((sum, weight, i) => sum + weight * positions[offset + i * 3 + axis], 0));
        }
      }
      if (shading) {
        for (let axis = 0; axis < 3; axis++) {
          normals.push(point.reduce((sum, weight, i) => sum + weight * shading[offset + i * 3 + axis], 0));
        }
      }
    }
    for (const cell of cells ?? [{ corners: CORNERS, slot: slots[face] }]) {
      const ring: Weights[] = [];
      for (let i = 0; i < cell.corners.length; i++) {
        const a = cell.corners[i], b = cell.corners[(i + 1) % cell.corners.length];
        ring.push(a);
        for (let e = 0; e < 3; e++) {
          const next = (e + 1) % 3, opposite = (e + 2) % 3;
          if (!cuts[e] || Math.abs(a[opposite]) > EPS || Math.abs(b[opposite]) > EPS) continue;
          const parameters = [...cuts[e]!].map(t => edges[e].reversed ? 1 - t : t)
            .filter(t => t > Math.min(a[next], b[next]) + EPS && t < Math.max(a[next], b[next]) - EPS)
            .sort((x, y) => a[next] < b[next] ? x - y : y - x);
          for (const t of parameters) {
            const point: Weights = [0, 0, 0];
            point[e] = 1 - t;
            point[next] = t;
            ring.push(point);
          }
        }
      }
      if (ring.length === 3) {
        ring.forEach(vertex);
        colors.push(cell.slot);
        parents.push(face);
      } else {
        const middle = center(ring);
        for (let i = 0; i < ring.length; i++) {
          vertex(middle);
          vertex(ring[i]);
          vertex(ring[(i + 1) % ring.length]);
          colors.push(cell.slot);
        parents.push(face);
        }
      }
    }
  }
  return {
    positions: new Float32Array(out),
    slots: new Uint8Array(colors),
    parents: new Uint32Array(parents),
    shading: shading ? new Float32Array(normals) : undefined,
  };
}
