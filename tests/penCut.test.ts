import assert from "node:assert/strict";
import { test } from "node:test";
import { cutPen, isSimpleLoop } from "../src/lib/paint/penCut.ts";

test("a closed loop cuts across a shared edge without changing the surface", () => {
  const positions = new Float32Array([0,0,0, 4,0,0, 4,4,0, 0,0,0, 4,4,0, 0,4,0]);
  const loop = [{x:1,y:1}, {x:3,y:1}, {x:3,y:3}, {x:1,y:3}];
  const result = cutPen(positions, new Uint8Array([0, 0]), new Set([0, 1]), loop, 1,
    (x,y) => ({x,y,w:1}));
  assert.ok(result);
  const areas = [0, 0];
  const edges = new Map<string, number>();
  for (let i = 0; i < result.slots.length; i++) {
    const [ax,ay,az,bx,by,bz,cx,cy,cz] = result.positions.subarray(i*9,i*9+9);
    assert.equal(az+bz+cz, 0);
    const area = ((bx-ax)*(cy-ay)-(by-ay)*(cx-ax))/2;
    assert.ok(area > 0);
    areas[result.slots[i]] += area;
    const points = [[ax,ay],[bx,by],[cx,cy]];
    for (let j = 0; j < 3; j++) {
      const a = points[j], b = points[(j+1)%3];
      if ([0,1].some(k => a[k] === b[k] && (a[k] === 0 || a[k] === 4))) continue;
      const key = [a.join(),b.join()].sort().join("|");
      edges.set(key,(edges.get(key)??0)+1);
    }
  }
  assert.ok(Math.abs(areas[0]-12) < 1e-6);
  assert.ok(Math.abs(areas[1]-4) < 1e-6);
  assert.ok([...edges.values()].every(count => count === 2));
  assert.equal(isSimpleLoop([loop[0], loop[2], loop[1], loop[3]]), false);
});

test("perspective cuts stay on the parent and share vertices with an unpainted neighbor", () => {
  const vertices = [0,0,1, 4,0,2, 4,4,2, 0,0,1, 4,4,2, 0,4,1];
  const project = (x: number, y: number, z: number) => ({x:x/z,y:y/z,w:z});
  const loop = [{x:0.4,y:0.3}, {x:1.3,y:0.3}, {x:1.3,y:1.6}, {x:0.4,y:1.6}];
  const result = cutPen(new Float32Array(vertices), new Uint8Array([0, 2]), new Set([0]), loop, 1, project);
  assert.ok(result);
  const diagonal = [new Set<string>(), new Set<string>(), new Set<string>()];
  for (let i = 0; i < result.slots.length; i++) {
    for (let j = 0; j < 3; j++) {
      const o = i * 9 + j * 3;
      const [x,y,z] = result.positions.subarray(o,o+3);
      assert.ok(Math.abs(z - (1 + x/4)) < 1e-6);
      if (x === y) diagonal[result.slots[i]].add([x,y,z].join());
      if (result.slots[i] === 1) {
        const p = project(x,y,z);
        assert.ok(p.x >= 0.4 - 1e-6 && p.x <= 1.3 + 1e-6);
        assert.ok(p.y >= 0.3 - 1e-6 && p.y <= 1.6 + 1e-6);
      }
    }
  }
  const front = new Set([...diagonal[0], ...diagonal[1]]);
  assert.ok(front.size > 2);
  assert.deepEqual(front, diagonal[2]);
});

test("a foreground face clips the fill instead of cancelling it", () => {
  const positions = new Float32Array([0,0,0, 8,0,0, 0,8,0]);
  const loop = [{x:1,y:1}, {x:5,y:1}, {x:1,y:5}];
  const front = [{x:2,y:2,z:-1,w:1}, {x:3,y:2,z:-1,w:1}, {x:2,y:3,z:-1,w:1}];
  const result = cutPen(positions, new Uint8Array([0]), new Set([0]), loop, 1,
    (x,y,z) => ({x,y,z,w:1}), () => [front]);
  assert.ok(result);
  let area = 0;
  for (let i = 0; i < result.slots.length; i++) {
    if (!result.slots[i]) continue;
    const [ax,ay,,bx,by,,cx,cy] = result.positions.subarray(i*9,i*9+9);
    area += ((bx-ax)*(cy-ay)-(by-ay)*(cx-ax))/2;
  }
  assert.ok(Math.abs(area - 7.5) < 1e-6);
  assert.ok(result.parents.every(parent => parent === 0));
});
