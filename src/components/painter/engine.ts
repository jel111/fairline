import * as THREE from "three";
import { build3mf } from "@/lib/paint/export3mf";
import {
  buildAdjacency,
  faceNormals,
  floodFacing,
  parseSTL,
  pointInPolygon,
  seatOnFloor,
  smoothVertexNormals,
  zUpToYUp,
} from "@/lib/paint/mesh";
import { createMascot } from "@/components/painter/mascot";

export type Tool = "brush" | "eraser" | "lasso" | "pen" | "wand" | "orbit";

export type PainterInfo = {
  faces: number;
  undo: number;
  redo: number;
  penPoints: number;
  name: string;
  status: string;
};

type Stroke = Map<number, number>;

const ID_VERT = `
precision highp float;
attribute float aFace;
varying float vFace;
void main() {
  vFace = aFace;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const ID_FRAG = `
precision highp float;
varying float vFace;
void main() {
  float id = floor(vFace + 0.5);
  float r = mod(id, 256.0);
  float g = mod(floor(id / 256.0), 256.0);
  float b = floor(id / 65536.0);
  gl_FragColor = vec4(r / 255.0, g / 255.0, b / 255.0, 1.0);
}
`;

export class PainterEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private idScene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(35, 1, 0.1, 5000);
  private raycaster = new THREE.Raycaster();
  private mesh: THREE.Mesh | null = null;
  private idMesh: THREE.Mesh | null = null;
  private grid: THREE.GridHelper;
  private positions: Float32Array<ArrayBufferLike> = new Float32Array();
  private faceSlot = new Uint8Array();
  private adjacency: number[][] = [];
  private normals: Float32Array<ArrayBufferLike> = new Float32Array();
  private colorAttr: THREE.BufferAttribute | null = null;
  private palette = ["#f4f1ea", "#2a2a2a", "#c23b3b", "#2f6f9f"];
  private linear: THREE.Color[] = [];
  private tool: Tool = "lasso";
  private filament = 2;
  private brushPx = 28;
  private wandDegrees = 32;
  private undoStack: { faces: Uint32Array; prev: Uint8Array }[] = [];
  private redoStack: { faces: Uint32Array; prev: Uint8Array }[] = [];
  private stroke: Stroke | null = null;
  private pointers = new Map<number, { x: number; y: number }>();
  private gesture: "idle" | "tool" | "orbit" = "idle";
  private lastX = 0;
  private lastY = 0;
  private pinchDist = 0;
  private theta = 0.55;
  private phi = 1.12;
  private radius = 220;
  private target = new THREE.Vector3(0, 40, 0);
  private radiusMin = 40;
  private radiusMax = 900;
  private lasso: { x: number; y: number }[] = [];
  private pen: THREE.Vector3[] = [];
  private dragPen = -1;
  private pointer = { x: 0, y: 0, inside: false };
  private name = "Mascot";
  private status = "Draw around a region. Release to fill it.";
  private toFile: (x: number, y: number, z: number) => [number, number, number] = (x, y, z) => [
    x,
    -z,
    y,
  ];
  private idTarget: THREE.WebGLRenderTarget | null = null;
  private idPixels = new Uint8Array();
  private idDirty = true;
  private raf = 0;
  private resizeObserver: ResizeObserver;
  private onInfo: (info: PainterInfo) => void;

  constructor(
    private view: HTMLCanvasElement,
    private overlay: HTMLCanvasElement,
    onInfo: (info: PainterInfo) => void,
  ) {
    this.onInfo = onInfo;
    this.renderer = new THREE.WebGLRenderer({
      canvas: view,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x0e0e10, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.scene.background = new THREE.Color(0x0e0e10);
    this.scene.add(new THREE.HemisphereLight(0xf4f2ec, 0x22242c, 0.92));
    const key = new THREE.DirectionalLight(0xffffff, 1.25);
    key.position.set(50, 140, 90);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xd5dbe8, 0.4);
    fill.position.set(-90, 50, -40);
    this.scene.add(fill);
    this.grid = new THREE.GridHelper(280, 14, 0x3a3a40, 0x242428);
    this.grid.position.y = 0;
    this.scene.add(this.grid);
    this.setPalette(this.palette);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(view.parentElement ?? view);
    view.addEventListener("pointerdown", this.onPointerDown);
    view.addEventListener("pointermove", this.onPointerMove);
    view.addEventListener("pointerup", this.onPointerUp);
    view.addEventListener("pointercancel", this.onPointerUp);
    view.addEventListener("pointerleave", this.onLeave);
    view.addEventListener("wheel", this.onWheel, { passive: false });
    view.addEventListener("contextmenu", this.onContext);
    window.addEventListener("keydown", this.onKey);
    this.resize();
    this.loadDisplay(createMascot(), "Mascot", (x, y, z) => [x, -z, y]);
    this.requestRender();
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.view.removeEventListener("pointerdown", this.onPointerDown);
    this.view.removeEventListener("pointermove", this.onPointerMove);
    this.view.removeEventListener("pointerup", this.onPointerUp);
    this.view.removeEventListener("pointercancel", this.onPointerUp);
    this.view.removeEventListener("pointerleave", this.onLeave);
    this.view.removeEventListener("wheel", this.onWheel);
    this.view.removeEventListener("contextmenu", this.onContext);
    window.removeEventListener("keydown", this.onKey);
    this.clearMeshes();
    this.idTarget?.dispose();
    this.grid.geometry.dispose();
    const mat = this.grid.material;
    if (Array.isArray(mat)) mat.forEach((item) => item.dispose());
    else mat.dispose();
    this.renderer.dispose();
  }

  setTool(tool: Tool) {
    this.tool = tool;
    this.lasso = [];
    this.dragPen = -1;
    if (tool !== "pen") {
      /* keep the pen path so it can be edited after a quick orbit */
    }
    this.statusForTool();
    this.emit();
    this.requestRender();
  }

  setFilament(index: number) {
    this.filament = index;
  }

  setBrush(px: number) {
    this.brushPx = px;
    this.requestRender();
  }

  setWand(degrees: number) {
    this.wandDegrees = degrees;
  }

  setPalette(colors: string[]) {
    this.palette = colors.slice();
    this.linear = colors.map((hex) => new THREE.Color(hex));
    if (this.colorAttr && this.faceSlot.length) {
      for (let f = 0; f < this.faceSlot.length; f++) this.writeFaceColor(f);
      this.colorAttr.needsUpdate = true;
      this.requestRender();
    }
  }

  undo() {
    this.swapHistory(this.undoStack, this.redoStack);
  }

  redo() {
    this.swapHistory(this.redoStack, this.undoStack);
  }

  fillPen() {
    if (this.pen.length < 3) return;
    const poly = this.pen.map((point) => this.project(point));
    if (poly.some((p) => p.z > 1)) {
      this.status = "Part of the path is behind the view. Orbit until the loop is facing you.";
      this.emit();
      return;
    }
    this.applyPolygon(poly.map((p) => ({ x: p.x, y: p.y })));
  }

  clearPen() {
    this.pen = [];
    this.status = "Path cleared.";
    this.emit();
    this.requestRender();
  }

  private dragMoved = false;

  async openSTL(buffer: ArrayBuffer, filename: string) {
    const file = parseSTL(buffer);
    const upright = zUpToYUp(file);
    const seated = seatOnFloor(upright);
    const [cx, minY, cz] = seated.offset;
    const base = filename.replace(/\.stl$/i, "") || "Model";
    this.loadDisplay(seated.positions, base, (x, y, z) => {
      const dx = x + cx;
      const dy = y + minY;
      const dz = z + cz;
      return [dx, -dz, dy];
    });
  }

  exportBlob(): Blob {
    const zipped = build3mf({
      positions: this.positions,
      slots: this.faceSlot,
      colors: this.palette,
      name: this.name,
      toFile: this.toFile,
    });
    return new Blob([new Uint8Array(zipped)], {
      type: "application/vnd.ms-package.3dmanufacturing-3dmodel+xml",
    });
  }

  resetSample() {
    this.loadDisplay(createMascot(), "Mascot", (x, y, z) => [x, -z, y]);
  }

  private loadDisplay(
    positions: Float32Array,
    name: string,
    toFile: (x: number, y: number, z: number) => [number, number, number],
  ) {
    this.clearMeshes();
    this.positions = positions;
    this.toFile = toFile;
    this.name = name;
    const faceCount = positions.length / 9;
    this.faceSlot = new Uint8Array(faceCount);
    this.adjacency = buildAdjacency(positions);
    this.normals = faceNormals(positions);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(smoothVertexNormals(positions), 3));
    const colors = new Float32Array(faceCount * 9);
    this.colorAttr = new THREE.BufferAttribute(colors, 3);
    geometry.setAttribute("color", this.colorAttr);
    const ids = new Float32Array(faceCount * 3);
    for (let f = 0; f < faceCount; f++) {
      ids[f * 3] = ids[f * 3 + 1] = ids[f * 3 + 2] = f + 1;
      this.writeFaceColor(f);
    }
    const idGeometry = geometry.clone();
    idGeometry.setAttribute("aFace", new THREE.BufferAttribute(ids, 1));
    const material = new THREE.MeshLambertMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.scene.add(this.mesh);
    const idMaterial = new THREE.ShaderMaterial({
      vertexShader: ID_VERT,
      fragmentShader: ID_FRAG,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.idMesh = new THREE.Mesh(idGeometry, idMaterial);
    this.idScene.add(this.idMesh);
    this.pen = [];
    this.lasso = [];
    this.undoStack = [];
    this.redoStack = [];
    this.frame(positions);
    this.idDirty = true;
    this.status = `${name} · ${faceCount.toLocaleString()} faces`;
    this.emit();
    this.requestRender();
  }

  private clearMeshes() {
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
      (this.mesh.material as THREE.Material).dispose();
      this.mesh = null;
    }
    if (this.idMesh) {
      this.idScene.remove(this.idMesh);
      this.idMesh.geometry.dispose();
      (this.idMesh.material as THREE.Material).dispose();
      this.idMesh = null;
    }
    this.colorAttr = null;
  }

  private frame(positions: Float32Array) {
    const box = new THREE.Box3().setFromArray(positions);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    this.target.copy(center);
    const span = Math.max(size.x, size.y, size.z, 1);
    this.radius = span * 2.15;
    this.radiusMin = span * 0.45;
    this.radiusMax = span * 8;
    this.camera.near = Math.max(0.1, span / 200);
    this.camera.far = span * 40;
    this.grid.scale.setScalar(Math.max(1, span / 80));
    this.placeCamera();
  }

  private placeCamera() {
    const phi = Math.min(Math.PI - 0.08, Math.max(0.08, this.phi));
    this.phi = phi;
    const sin = Math.sin(phi);
    this.camera.position.set(
      this.target.x + this.radius * sin * Math.sin(this.theta),
      this.target.y + this.radius * Math.cos(phi),
      this.target.z + this.radius * sin * Math.cos(this.theta),
    );
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
  }

  private resize = () => {
    const parent = this.view.parentElement;
    if (!parent) return;
    const width = parent.clientWidth;
    const height = parent.clientHeight;
    if (width < 2 || height < 2) return;
    this.renderer.setSize(width, height, false);
    this.overlay.width = width;
    this.overlay.height = height;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.idDirty = true;
    this.requestRender();
  };

  private requestRender() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.draw();
    });
  }

  private draw() {
    this.placeCamera();
    this.renderer.setRenderTarget(null);
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.render(this.scene, this.camera);
    this.drawOverlay();
  }

  private drawOverlay() {
    const ctx = this.overlay.getContext("2d");
    if (!ctx) return;
    const width = this.overlay.width;
    const height = this.overlay.height;
    ctx.clearRect(0, 0, width, height);
    if ((this.tool === "brush" || this.tool === "eraser") && this.pointer.inside) {
      ctx.beginPath();
      ctx.arc(this.pointer.x, this.pointer.y, this.brushPx, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(243,242,239,0.9)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    if (this.lasso.length > 1) {
      this.strokeScreen(ctx, this.lasso, false);
    }
    if (this.pen.length > 0) {
      const projected = this.pen.map((point) => this.project(point));
      const visible = projected.filter((point) => point.z < 1);
      if (visible.length > 1) this.strokeScreen(ctx, visible, true);
      for (const point of projected) {
        if (point.z > 1) continue;
        ctx.beginPath();
        ctx.arc(point.x, point.y, 6, 0, Math.PI * 2);
        ctx.fillStyle = "#f3f2ef";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#141416";
        ctx.stroke();
      }
    }
  }

  private strokeScreen(
    ctx: CanvasRenderingContext2D,
    points: { x: number; y: number }[],
    closed: boolean,
  ) {
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    if (closed && points.length > 2) ctx.closePath();
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(14,14,16,0.85)";
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.lineWidth = 1.75;
    ctx.strokeStyle = "#f3f2ef";
    ctx.stroke();
  }

  private project(point: THREE.Vector3): { x: number; y: number; z: number } {
    const vector = point.clone().project(this.camera);
    const width = this.overlay.width || 1;
    const height = this.overlay.height || 1;
    return {
      x: (vector.x * 0.5 + 0.5) * width,
      y: (-vector.y * 0.5 + 0.5) * height,
      z: vector.z,
    };
  }

  private localPoint(event: PointerEvent): { x: number; y: number } {
    const rect = this.view.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private onContext = (event: Event) => {
    event.preventDefault();
  };

  private onWheel = (event: WheelEvent) => {
    event.preventDefault();
    const factor = Math.exp(event.deltaY * 0.0012);
    this.radius = Math.min(this.radiusMax, Math.max(this.radiusMin, this.radius * factor));
    this.idDirty = true;
    this.requestRender();
  };

  private onLeave = () => {
    this.pointer.inside = false;
    this.requestRender();
  };

  private onPointerDown = (event: PointerEvent) => {
    this.view.setPointerCapture(event.pointerId);
    const point = this.localPoint(event);
    this.pointers.set(event.pointerId, point);
    this.lastX = point.x;
    this.lastY = point.y;
    this.pointer = { ...point, inside: true };
    if (this.pointers.size >= 2) {
      this.gesture = "orbit";
      this.endStroke();
      this.lasso = [];
      this.pinchDist = this.span();
      return;
    }
    if (event.button === 2 || event.button === 1 || this.tool === "orbit") {
      this.gesture = "orbit";
      return;
    }
    this.gesture = "tool";
    if (this.tool === "brush" || this.tool === "eraser") {
      this.stroke = new Map();
      this.dab(point.x, point.y);
    } else if (this.tool === "lasso") {
      this.lasso = [point];
    } else if (this.tool === "pen") {
      this.penDown(point);
    } else if (this.tool === "wand") {
      this.wandAt(point);
    }
    this.requestRender();
  };

  private onPointerMove = (event: PointerEvent) => {
    const point = this.localPoint(event);
    this.pointers.set(event.pointerId, point);
    this.pointer = { ...point, inside: true };
    if (this.pointers.size >= 2 && this.gesture === "orbit") {
      this.orbitBy(point.x - this.lastX, point.y - this.lastY);
      const dist = this.span();
      if (this.pinchDist > 0) {
        this.radius = Math.min(
          this.radiusMax,
          Math.max(this.radiusMin, this.radius * (this.pinchDist / dist)),
        );
        this.pinchDist = dist;
      }
      this.lastX = this.mid().x;
      this.lastY = this.mid().y;
      this.idDirty = true;
      this.requestRender();
      return;
    }
    if (this.gesture === "orbit") {
      this.orbitBy(point.x - this.lastX, point.y - this.lastY);
      this.lastX = point.x;
      this.lastY = point.y;
      this.idDirty = true;
      this.requestRender();
      return;
    }
    if (this.gesture !== "tool") {
      this.requestRender();
      return;
    }
    if ((this.tool === "brush" || this.tool === "eraser") && this.stroke) {
      this.stampSegment(this.lastX, this.lastY, point.x, point.y);
      this.lastX = point.x;
      this.lastY = point.y;
    } else if (this.tool === "lasso" && this.lasso.length) {
      const prev = this.lasso[this.lasso.length - 1];
      if (Math.hypot(point.x - prev.x, point.y - prev.y) > 3) this.lasso.push(point);
      this.requestRender();
    } else if (this.tool === "pen" && this.dragPen >= 0) {
      if (Math.hypot(point.x - this.lastX, point.y - this.lastY) > 3) this.dragMoved = true;
      const hit = this.hit(point.x, point.y);
      if (hit) this.pen[this.dragPen].copy(hit);
      this.requestRender();
    } else {
      this.requestRender();
    }
  };

  private onPointerUp = (event: PointerEvent) => {
    const point = this.localPoint(event);
    this.pointers.delete(event.pointerId);
    if (this.gesture === "tool") {
      if (this.tool === "brush" || this.tool === "eraser") this.endStroke();
      if (this.tool === "lasso") this.finishLasso();
      if (this.tool === "pen") this.penUp(point);
    }
    if (this.pointers.size === 0) this.gesture = "idle";
    this.idDirty = true;
    this.requestRender();
  };

  private span(): number {
    const pts = [...this.pointers.values()];
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
  }

  private mid(): { x: number; y: number } {
    const pts = [...this.pointers.values()];
    if (!pts.length) return { x: this.lastX, y: this.lastY };
    const sum = pts.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
    return { x: sum.x / pts.length, y: sum.y / pts.length };
  }

  private orbitBy(dx: number, dy: number) {
    this.theta -= dx * 0.007;
    this.phi = Math.min(Math.PI - 0.08, Math.max(0.08, this.phi + dy * 0.007));
  }

  private penDown(point: { x: number; y: number }) {
    const near = this.nearestPen(point);
    if (near >= 0) {
      this.dragPen = near;
      this.dragMoved = false;
      return;
    }
    this.dragPen = -1;
  }

  private penUp(point: { x: number; y: number }) {
    if (this.dragPen >= 0) {
      const index = this.dragPen;
      const moved = this.dragMoved;
      this.dragPen = -1;
      if (!moved && index === 0 && this.pen.length >= 3) this.fillPen();
      return;
    }
    if (this.pen.length >= 3) {
      const first = this.project(this.pen[0]);
      if (Math.hypot(first.x - point.x, first.y - point.y) < 18) {
        this.fillPen();
        return;
      }
    }
    const hit = this.hit(point.x, point.y);
    if (!hit) {
      this.status = "Tap the model to drop a point.";
      this.emit();
      return;
    }
    this.pen.push(hit);
    this.status = `${this.pen.length} points. Tap the first point to fill.`;
    this.emit();
  }

  private nearestPen(point: { x: number; y: number }): number {
    let best = -1;
    let dist = 18;
    for (let i = 0; i < this.pen.length; i++) {
      const projected = this.project(this.pen[i]);
      const d = Math.hypot(projected.x - point.x, projected.y - point.y);
      if (d < dist) {
        dist = d;
        best = i;
      }
    }
    return best;
  }

  private finishLasso() {
    const poly = this.lasso;
    this.lasso = [];
    if (poly.length < 3) return;
    this.applyPolygon(poly);
  }

  private applyPolygon(poly: { x: number; y: number }[]) {
    this.ensureId();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of poly) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
    const width = this.overlay.width;
    const height = this.overlay.height;
    const x0 = Math.max(0, Math.floor(minX));
    const y0 = Math.max(0, Math.floor(minY));
    const x1 = Math.min(width - 1, Math.ceil(maxX));
    const y1 = Math.min(height - 1, Math.ceil(maxY));
    const faces = new Set<number>();
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        if (!pointInPolygon(x + 0.5, y + 0.5, poly)) continue;
        const id = this.sample(x, y);
        if (id > 0) faces.add(id - 1);
      }
    }
    this.stroke = new Map();
    this.assign(faces);
    this.endStroke();
  }

  private wandAt(point: { x: number; y: number }) {
    this.ensureId();
    const id = this.sample(Math.round(point.x), Math.round(point.y));
    if (id <= 0) {
      this.status = "Tap the model.";
      this.emit();
      return;
    }
    const minDot = Math.cos((this.wandDegrees * Math.PI) / 180);
    const faces = floodFacing(id - 1, this.adjacency, this.normals, minDot);
    this.stroke = new Map();
    this.assign(faces);
    this.endStroke();
  }

  private stampSegment(x0: number, y0: number, x1: number, y1: number) {
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.ceil(dist / Math.max(4, this.brushPx * 0.35)));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      this.dab(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
    }
  }

  private dab(cx: number, cy: number) {
    this.ensureId();
    const r = this.brushPx;
    const r2 = r * r;
    const faces = new Set<number>();
    const width = this.overlay.width;
    const height = this.overlay.height;
    const x0 = Math.max(0, Math.floor(cx - r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const x1 = Math.min(width - 1, Math.ceil(cx + r));
    const y1 = Math.min(height - 1, Math.ceil(cy + r));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy > r2) continue;
        const id = this.sample(x, y);
        if (id > 0) faces.add(id - 1);
      }
    }
    this.assign(faces);
  }

  private assign(faces: Iterable<number>) {
    if (!this.stroke || !this.colorAttr) return;
    const slot = this.tool === "eraser" ? 0 : this.filament;
    let changed = false;
    for (const face of faces) {
      if (!this.stroke.has(face)) this.stroke.set(face, this.faceSlot[face]);
      if (this.faceSlot[face] === slot) continue;
      this.faceSlot[face] = slot;
      this.writeFaceColor(face);
      changed = true;
    }
    if (changed) {
      this.colorAttr.needsUpdate = true;
      this.requestRender();
    }
  }

  private endStroke() {
    if (!this.stroke) return;
    const faces: number[] = [];
    const prev: number[] = [];
    for (const [face, before] of this.stroke) {
      if (this.faceSlot[face] !== before) {
        faces.push(face);
        prev.push(before);
      }
    }
    this.stroke = null;
    if (!faces.length) return;
    this.undoStack.push({ faces: Uint32Array.from(faces), prev: Uint8Array.from(prev) });
    if (this.undoStack.length > 40) this.undoStack.shift();
    this.redoStack = [];
    this.status = `Painted ${faces.length.toLocaleString()} faces.`;
    this.emit();
  }

  private swapHistory(
    from: { faces: Uint32Array; prev: Uint8Array }[],
    to: { faces: Uint32Array; prev: Uint8Array }[],
  ) {
    const patch = from.pop();
    if (!patch || !this.colorAttr) return;
    const next = new Uint8Array(patch.faces.length);
    for (let i = 0; i < patch.faces.length; i++) {
      const face = patch.faces[i];
      next[i] = this.faceSlot[face];
      this.faceSlot[face] = patch.prev[i];
      this.writeFaceColor(face);
    }
    to.push({ faces: patch.faces, prev: next });
    this.colorAttr.needsUpdate = true;
    this.status = from === this.undoStack ? "Undid a stroke." : "Redid a stroke.";
    this.emit();
    this.requestRender();
  }

  private writeFaceColor(face: number) {
    if (!this.colorAttr) return;
    const color = this.linear[this.faceSlot[face]] ?? this.linear[0];
    const array = this.colorAttr.array as Float32Array;
    const o = face * 9;
    for (let k = 0; k < 3; k++) {
      array[o + k * 3] = color.r;
      array[o + k * 3 + 1] = color.g;
      array[o + k * 3 + 2] = color.b;
    }
  }

  private ensureId() {
    if (!this.idDirty && this.idPixels.length) return;
    const width = this.overlay.width;
    const height = this.overlay.height;
    if (width < 2 || height < 2 || !this.idMesh) return;
    if (!this.idTarget || this.idTarget.width !== width || this.idTarget.height !== height) {
      this.idTarget?.dispose();
      this.idTarget = new THREE.WebGLRenderTarget(width, height, {
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
        depthBuffer: true,
        stencilBuffer: false,
      });
      this.idPixels = new Uint8Array(width * height * 4);
    }
    const previousTarget = this.renderer.getRenderTarget();
    const previousClear = this.renderer.getClearColor(new THREE.Color());
    this.renderer.setRenderTarget(this.idTarget);
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.clear();
    this.renderer.render(this.idScene, this.camera);
    this.renderer.readRenderTargetPixels(this.idTarget, 0, 0, width, height, this.idPixels);
    this.renderer.setRenderTarget(previousTarget);
    this.renderer.setClearColor(previousClear, 1);
    this.idDirty = false;
  }

  private sample(x: number, y: number): number {
    const width = this.overlay.width;
    const height = this.overlay.height;
    const sx = Math.round(x);
    const sy = Math.round(y);
    if (sx < 0 || sy < 0 || sx >= width || sy >= height) return 0;
    const gy = height - 1 - sy;
    const i = (gy * width + sx) * 4;
    return this.idPixels[i] + this.idPixels[i + 1] * 256 + this.idPixels[i + 2] * 65536;
  }

  private hit(x: number, y: number): THREE.Vector3 | null {
    if (!this.mesh) return null;
    const width = this.overlay.width || 1;
    const height = this.overlay.height || 1;
    this.raycaster.setFromCamera(new THREE.Vector2((x / width) * 2 - 1, -(y / height) * 2 + 1), this.camera);
    const hits = this.raycaster.intersectObject(this.mesh, false);
    return hits[0]?.point.clone() ?? null;
  }

  private onKey = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
    const key = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && key === "z") {
      event.preventDefault();
      if (event.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if (key === "escape") {
      this.lasso = [];
      this.clearPen();
    } else if (key === "enter" && this.tool === "pen") {
      this.fillPen();
    } else if (key === "[") {
      this.brushPx = Math.max(4, this.brushPx - 4);
      this.requestRender();
    } else if (key === "]") {
      this.brushPx = Math.min(120, this.brushPx + 4);
      this.requestRender();
    }
  };

  private statusForTool() {
    const hints: Record<Tool, string> = {
      brush: "Drag to paint what you see.",
      eraser: "Drag to put faces back on the first filament.",
      lasso: "Draw around a region. Release to fill it.",
      pen: "Tap corners on the model. Tap the first point to fill.",
      wand: "Tap a region. It stops where the surface turns away.",
      orbit: "Drag to spin. Pinch or scroll to zoom.",
    };
    this.status = hints[this.tool];
  }

  private emit() {
    this.onInfo({
      faces: this.faceSlot.length,
      undo: this.undoStack.length,
      redo: this.redoStack.length,
      penPoints: this.pen.length,
      name: this.name,
      status: this.status,
    });
  }
}
