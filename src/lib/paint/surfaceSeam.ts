type Point = readonly number[];
type Edge = { a: number; b: number; faces: number[] };
type Visit = { vertex: number; score: number; distance: number };

function edgeKey(a: number, b: number) {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function distance(a: Point, b: Point) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

class Frontier {
  private items: Visit[] = [];

  push(item: Visit) {
    let i = this.items.length;
    this.items.push(item);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.items[parent].score <= item.score) break;
      this.items[i] = this.items[parent];
      i = parent;
    }
    this.items[i] = item;
  }

  pop() {
    const first = this.items[0];
    const last = this.items.pop();
    if (!last || !this.items.length) return first;
    let i = 0;
    while (i * 2 + 1 < this.items.length) {
      let child = i * 2 + 1;
      if (child + 1 < this.items.length && this.items[child + 1].score < this.items[child].score) child++;
      if (last.score <= this.items[child].score) break;
      this.items[i] = this.items[child];
      i = child;
    }
    this.items[i] = last;
    return first;
  }
}

/** An edge loop on the existing surface. All coordinates stay in the source mesh. */
export class SurfaceSeam {
  readonly vertices: Point[] = [];
  private readonly neighbors: number[][] = [];
  private readonly faceVertices: Uint32Array;
  private readonly edges = new Map<string, Edge>();

  constructor(positions: Float32Array) {
    this.faceVertices = new Uint32Array(positions.length / 3);
    const ids = new Map<string, number>();
    for (let i = 0; i < positions.length; i += 3) {
      const point = [positions[i], positions[i+1], positions[i+2]];
      const key = point.join(",");
      let vertex = ids.get(key);
      if (vertex === undefined) {
        vertex = this.vertices.length;
        ids.set(key, vertex);
        this.vertices.push(point);
        this.neighbors.push([]);
      }
      this.faceVertices[i / 3] = vertex;
    }
    for (let i = 0; i < this.faceVertices.length; i += 3) {
      for (let j = 0; j < 3; j++) {
        const a = this.faceVertices[i + j], b = this.faceVertices[i + (j + 1) % 3];
        if (a === b) continue;
        const key = edgeKey(a, b);
        let edge = this.edges.get(key);
        if (!edge) {
          edge = { a, b, faces: [] };
          this.edges.set(key, edge);
          this.neighbors[a].push(b);
          this.neighbors[b].push(a);
        }
        if (edge.faces.at(-1) !== i / 3) edge.faces.push(i / 3);
      }
    }
    // Open and nonmanifold edges cannot form a barrier between two sides.
    for (const { a, b, faces } of this.edges.values()) {
      if (faces.length !== 2) {
        this.neighbors[a] = this.neighbors[a].filter(vertex => vertex !== b);
        this.neighbors[b] = this.neighbors[b].filter(vertex => vertex !== a);
      }
    }
  }

  anchor(face: number, point: Point) {
    const corners = this.faceVertices.subarray(face * 3, face * 3 + 3);
    return corners.reduce((best, vertex) =>
      distance(this.vertices[vertex], point) < distance(this.vertices[best], point) ? vertex : best);
  }

  route(start: number, end: number, used: ReadonlySet<number>, blockedEdges: ReadonlySet<string> = new Set()) {
    if (start === end) return null;
    const frontier = new Frontier();
    const distances = new Map([[start, 0]]);
    const parents = new Map<number, number>();
    const goal = this.vertices[end];
    frontier.push({ vertex: start, score: distance(this.vertices[start], goal), distance: 0 });
    for (let current = frontier.pop(); current; current = frontier.pop()) {
      if (current.distance !== distances.get(current.vertex)) continue;
      if (current.vertex === end) {
        const path = [end];
        while (path.at(-1) !== start) path.push(parents.get(path.at(-1)!)!);
        return path.reverse();
      }
      for (const vertex of this.neighbors[current.vertex]) {
        if ((vertex !== end && used.has(vertex)) || blockedEdges.has(edgeKey(current.vertex, vertex))) continue;
        const cost = current.distance + distance(this.vertices[current.vertex], this.vertices[vertex]);
        if (cost >= (distances.get(vertex) ?? Infinity)) continue;
        parents.set(vertex, current.vertex);
        distances.set(vertex, cost);
        frontier.push({ vertex, distance: cost, score: cost + distance(this.vertices[vertex], goal) });
      }
    }
    return null;
  }

  extend(path: number[], end: number) {
    const edges = new Set(path.slice(1).map((vertex, i) => edgeKey(path[i], vertex)));
    return this.route(path.at(-1)!, end, new Set(path), edges);
  }

  sides(loop: number[]) {
    if (loop.length < 4 || loop[0] !== loop.at(-1)
      || new Set(loop.slice(0, -1)).size !== loop.length - 1) return null;
    const keys = loop.slice(1).map((vertex, i) => edgeKey(loop[i], vertex));
    const barrier = new Set(keys);
    const sides = new Uint8Array(this.faceVertices.length / 3);
    const seed = this.edges.get(keys[0])?.faces;
    if (seed?.length !== 2) return null;
    const fill = (start: number, side: number) => {
      const queue = [start];
      sides[start] = side;
      for (let i = 0; i < queue.length; i++) {
        const o = queue[i] * 3;
        for (let j = 0; j < 3; j++) {
          const key = edgeKey(this.faceVertices[o + j], this.faceVertices[o + (j + 1) % 3]);
          if (barrier.has(key)) continue;
          for (const face of this.edges.get(key)?.faces ?? []) {
            if (sides[face]) continue;
            sides[face] = side;
            queue.push(face);
          }
        }
      }
    };
    fill(seed[0], 1);
    if (sides[seed[1]]) return null;
    fill(seed[1], 2);
    // Every segment must separate the same two regions.
    return keys.every(key => {
      const faces = this.edges.get(key)?.faces;
      return faces?.length === 2 && sides[faces[0]] + sides[faces[1]] === 3;
    }) ? sides : null;
  }
}
