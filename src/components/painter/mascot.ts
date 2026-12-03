import * as THREE from "three";

function append(
  target: number[],
  geometry: THREE.BufferGeometry,
  position: [number, number, number],
  scale: [number, number, number] = [1, 1, 1],
  rotation: [number, number, number] = [0, 0, 0],
) {
  const baked = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(...position),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)),
    new THREE.Vector3(...scale),
  );
  baked.applyMatrix4(matrix);
  const array = baked.getAttribute("position").array;
  for (let i = 0; i < array.length; i++) target.push(array[i]);
  geometry.dispose();
  baked.dispose();
}

/** A small shop mascot, Y-up, standing on y = 0, about 96 mm tall. */
export function createMascot(): Float32Array {
  const points: number[] = [];
  append(points, new THREE.SphereGeometry(22, 36, 28), [0, 74, 0]);
  append(points, new THREE.SphereGeometry(3.3, 16, 12), [-8, 78, 16]);
  append(points, new THREE.SphereGeometry(3.3, 16, 12), [8, 78, 16]);
  append(points, new THREE.CylinderGeometry(7, 8, 12, 20), [0, 52, 0]);
  append(points, new THREE.SphereGeometry(24, 32, 24), [0, 30, 0], [1, 1.05, 0.86]);
  append(points, new THREE.BoxGeometry(16, 14, 3), [0, 32, 20]);
  append(points, new THREE.CylinderGeometry(34, 36, 8, 40), [0, 4, 0]);
  append(
    points,
    new THREE.TorusGeometry(16, 2.1, 10, 28, Math.PI),
    [0, 78, 10],
    [1, 1, 1],
    [Math.PI / 2.15, 0, 0],
  );
  return Float32Array.from(points);
}
