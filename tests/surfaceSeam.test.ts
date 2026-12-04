import assert from "node:assert/strict";
import { test } from "node:test";
import { SurfaceSeam } from "../src/lib/paint/surfaceSeam.ts";

test("closed surface seam separates one side of a connected mesh without changing positions", () => {
  const p = [0, 0, 0], q = [4, 0, 0], r = [0, 4, 0], s = [0, 0, 4];
  const positions = new Float32Array([p,q,r, p,s,q, q,s,r, r,s,p].flat());
  const seam = new SurfaceSeam(positions);
  const [a,b,c] = [0,1,2].map(i => seam.anchor(0, [p,q,r][i]));
  assert.deepEqual(seam.route(a,b,new Set()), [a,b]);
  assert.deepEqual(seam.route(a,b,new Set([a,b,c])), [a,b]);
  assert.equal(seam.sides([a,b]), null);
  const sides = seam.sides([a,b,c,a]);
  assert.ok(sides);
  assert.notEqual(sides[0], sides[1]);
  assert.equal(sides[1], sides[2]);
  assert.equal(sides[2], sides[3]);
  assert.deepEqual([...positions], [p,q,r, p,s,q, q,s,r, r,s,p].flat());
});
