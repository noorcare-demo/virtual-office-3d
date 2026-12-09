import * as THREE from 'three';

let renderer = null;
let scene = null;
let camera = null;
let raycaster = null;
let canvasEl = null;
let containerEl = null;
let pickTargets = [];
let avatars = [];
let running = false;
let raf = null;
let handlers = {};
let orbit = { theta: 0, phi: 1.0, radius: 30, target: new THREE.Vector3(0, 0, 2) };
let dragState = null;
let clock = null;
let selectedId = null;

const COLOR = {
  floor: '#e6e3d9',
  wall: '#cfcabc',
  desk: '#b9a887',
  shadow: '#000000',
};

function makeLabel(text, { size = 46, color = '#1d2421', bg = 'rgba(255,255,255,0.88)', pad = 12 } = {}) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  const font = `600 ${size}px "Segoe UI", Tahoma, Arial, sans-serif`;
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + pad * 2;
  c.width = w;
  c.height = size + pad * 2;
  const ctx2 = c.getContext('2d');
  ctx2.font = font;
  ctx2.fillStyle = bg;
  const r = 14;
  ctx2.beginPath();
  ctx2.moveTo(r, 0);
  ctx2.lineTo(c.width - r, 0);
  ctx2.quadraticCurveTo(c.width, 0, c.width, r);
  ctx2.lineTo(c.width, c.height - r);
  ctx2.quadraticCurveTo(c.width, c.height, c.width - r, c.height);
  ctx2.lineTo(r, c.height);
  ctx2.quadraticCurveTo(0, c.height, 0, c.height - r);
  ctx2.lineTo(0, r);
  ctx2.quadraticCurveTo(0, 0, r, 0);
  ctx2.fill();
  ctx2.fillStyle = color;
  ctx2.textBaseline = 'middle';
  ctx2.textAlign = 'center';
  ctx2.direction = 'rtl';
  ctx2.fillText(text, c.width / 2, c.height / 2 + 2);
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  const scale = 0.011 * size;
  sprite.scale.set((c.width / c.height) * scale * 1.6, scale * 1.6, 1);
  sprite.renderOrder = 10;
  return sprite;
}

function boardTexture(data) {
  const counts = { new: 0, in_progress: 0, review: 0, done: 0 };
  (data.tasks || []).forEach((t) => {
    if (counts[t.status] !== undefined) counts[t.status] += 1;
  });
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = '#dcd7c9';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, c.width - 8, c.height - 8);
  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#1d2421';
  ctx.font = '600 34px "Segoe UI", Tahoma, Arial';
  ctx.fillText('لوحة المهام', c.width / 2, 48);
  const cols = [
    ['جديدة', counts.new, '#46525c'],
    ['قيد التنفيذ', counts.in_progress, '#2c5d8f'],
    ['مراجعة', counts.review, '#8a6410'],
    ['مكتملة', counts.done, '#26663f'],
  ];
  const w = (c.width - 60) / 4;
  cols.forEach((col, i) => {
    const x = 30 + i * w + w / 2;
    ctx.fillStyle = '#f6f4ee';
    ctx.fillRect(30 + i * w + 6, 76, w - 12, 150);
    ctx.fillStyle = col[2];
    ctx.font = '700 44px "Segoe UI", Tahoma, Arial';
    ctx.fillText(String(col[1]), x, 150);
    ctx.font = '500 22px "Segoe UI", Tahoma, Arial';
    ctx.fillText(col[0], x, 196);
  });
  return new THREE.CanvasTexture(c);
}

function disposeScene() {
  if (!scene) return;
  scene.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => {
        if (m.map) m.map.dispose();
        m.dispose();
      });
    }
  });
  scene.clear();
  pickTargets = [];
  avatars = [];
}

function buildScene(data) {
  disposeScene();
  const depts = data.departments || [];
  const people = data.people || [];

  scene.add(new THREE.HemisphereLight(0xffffff, 0xcfd4c9, 1.05));
  const dir = new THREE.DirectionalLight(0xffffff, 1.1);
  dir.position.set(12, 26, 14);
  scene.add(dir);
  const fill = new THREE.DirectionalLight(0xffffff, 0.35);
  fill.position.set(-16, 14, -10);
  scene.add(fill);

  // bounds
  let minX = -14, maxX = 14, minZ = -10, maxZ = 16;
  if (depts.length) {
    minX = Math.min(...depts.map((d) => d.x - d.w / 2)) - 2;
    maxX = Math.max(...depts.map((d) => d.x + d.w / 2)) + 2;
    minZ = Math.min(...depts.map((d) => d.z - d.d / 2)) - 2;
    maxZ = Math.max(...depts.map((d) => d.z + d.d / 2)) + 2;
  }
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const width = maxX - minX;
  const depth = maxZ - minZ;

  const floorMat = new THREE.MeshLambertMaterial({ color: COLOR.floor });
  const floor = new THREE.Mesh(new THREE.BoxGeometry(width, 0.2, depth), floorMat);
  floor.position.set(cx, -0.1, cz);
  scene.add(floor);

  // outer walls
  const wallMat = new THREE.MeshLambertMaterial({ color: COLOR.wall });
  const wallH = 1.6;
  const walls = [
    [width, wallH, 0.25, cx, wallH / 2, minZ],
    [width, wallH, 0.25, cx, wallH / 2, maxZ],
    [0.25, wallH, depth, minX, wallH / 2, cz],
    [0.25, wallH, depth, maxX, wallH / 2, cz],
  ];
  walls.forEach((w) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w[0], w[1], w[2]), wallMat);
    m.position.set(w[3], w[4], w[5]);
    scene.add(m);
  });

  // rooms
  depts.forEach((d) => {
    const base = new THREE.Color(d.color || '#2f6f4f');
    const slabColor = base.clone().lerp(new THREE.Color('#ffffff'), 0.78);
    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(d.w, 0.08, d.d),
      new THREE.MeshLambertMaterial({ color: slabColor })
    );
    slab.position.set(d.x, 0.05, d.z);
    scene.add(slab);
    slab.userData.pick = { kind: 'department', id: d.id };
    pickTargets.push(slab);

    const borderMat = new THREE.MeshLambertMaterial({ color: base.clone().lerp(new THREE.Color('#ffffff'), 0.35) });
    const t = 0.14;
    const h = 0.55;
    const segs = [
      [d.w, h, t, d.x, h / 2, d.z - d.d / 2],
      [d.w, h, t, d.x, h / 2, d.z + d.d / 2],
      [t, h, d.d * 0.6, d.x - d.w / 2, h / 2, d.z - d.d * 0.2],
      [t, h, d.d * 0.6, d.x + d.w / 2, h / 2, d.z - d.d * 0.2],
    ];
    segs.forEach((s) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(s[0], s[1], s[2]), borderMat);
      m.position.set(s[3], s[4], s[5]);
      m.userData.pick = { kind: 'department', id: d.id };
      scene.add(m);
      pickTargets.push(m);
    });

    const label = makeLabel(d.name, { size: 40 });
    label.position.set(d.x, 1.85, d.z - d.d / 2 + 0.3);
    scene.add(label);

    if (d.kind === 'board') {
      const tex = boardTexture(data);
      const board = new THREE.Mesh(
        new THREE.PlaneGeometry(Math.min(d.w - 0.6, 4.4), Math.min(d.w - 0.6, 4.4) / 2),
        new THREE.MeshBasicMaterial({ map: tex })
      );
      board.position.set(d.x, 1.25, d.z - 0.05);
      board.userData.pick = { kind: 'department', id: d.id };
      scene.add(board);
      pickTargets.push(board);
    } else if (d.kind === 'meeting') {
      const table = new THREE.Mesh(
        new THREE.BoxGeometry(Math.min(d.w * 0.55, 4.5), 0.3, Math.min(d.d * 0.5, 1.8)),
        new THREE.MeshLambertMaterial({ color: '#a99372' })
      );
      table.position.set(d.x, 0.5, d.z);
      scene.add(table);
      const legs = new THREE.Mesh(
        new THREE.BoxGeometry(0.3, 0.4, 0.3),
        new THREE.MeshLambertMaterial({ color: '#8d7a5c' })
      );
      legs.position.set(d.x, 0.25, d.z);
      scene.add(legs);
    } else if (d.kind === 'reception') {
      const desk = new THREE.Mesh(
        new THREE.BoxGeometry(Math.min(d.w * 0.6, 3), 0.75, 0.7),
        new THREE.MeshLambertMaterial({ color: COLOR.desk })
      );
      desk.position.set(d.x, 0.4, d.z - 0.6);
      scene.add(desk);
    } else {
      // desks
      const deskMat = new THREE.MeshLambertMaterial({ color: COLOR.desk });
      const n = 2;
      for (let i = 0; i < n; i++) {
        const desk = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.5, 0.6), deskMat);
        desk.position.set(d.x - d.w / 4 + (i * d.w) / 2.4, 0.3, d.z + d.d / 2 - 0.9);
        scene.add(desk);
      }
    }
  });

  // avatars
  people.forEach((p, idx) => {
    const dept = depts.find((d) => d.id === p.dept_id);
    let px = p.x;
    let pz = p.z;
    if (px == null || pz == null) {
      const base = dept || { x: 0, z: 0, w: 4, d: 4 };
      const angle = (idx * 1.9) % (Math.PI * 2);
      px = base.x + Math.cos(angle) * Math.min(base.w, base.d) * 0.26;
      pz = base.z + Math.sin(angle) * Math.min(base.w, base.d) * 0.26;
    }
    const g = new THREE.Group();
    g.position.set(px, 0, pz);
    const color = new THREE.Color(p.color || '#3b6ea5');
    const bodyMat = new THREE.MeshLambertMaterial({ color });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.27, 0.62, 12), bodyMat);
    body.position.y = 0.5;
    g.add(body);
    const headMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#f0d3b4') });
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 12), headMat);
    head.position.y = 0.94;
    g.add(head);
    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(0.175, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshLambertMaterial({ color: color.clone().lerp(new THREE.Color('#2b2118'), 0.6) })
    );
    hair.position.y = 0.96;
    g.add(hair);
    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.3, 16),
      new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.12 })
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.012;
    g.add(shadow);

    const availDot = new THREE.Mesh(
      new THREE.SphereGeometry(0.07, 10, 8),
      new THREE.MeshBasicMaterial({
        color: p.availability === 'busy' ? '#b3402f' : p.availability === 'away' ? '#8a8f8b' : '#2f9e5f',
      })
    );
    availDot.position.set(0.24, 1.12, 0);
    g.add(availDot);

    const label = makeLabel(p.name, { size: 34, bg: 'rgba(255,255,255,0.92)' });
    label.position.set(0, 1.45, 0);
    g.add(label);

    g.userData.pick = { kind: 'person', id: p.id };
    body.userData.pick = { kind: 'person', id: p.id };
    head.userData.pick = { kind: 'person', id: p.id };
    hair.userData.pick = { kind: 'person', id: p.id };
    pickTargets.push(body, head, hair);
    g.userData.baseY = 0;
    g.userData.phase = idx * 0.7;
    avatars.push(g);
    scene.add(g);
  });

  orbit.target.set(cx, 0, cz);
  if (!camera) camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
  orbit.radius = Math.max(width, depth) * 1.25;
}

function applyCamera() {
  if (!camera) return;
  const { theta, phi, radius, target } = orbit;
  const x = target.x + radius * Math.sin(phi) * Math.sin(theta);
  const y = target.y + radius * Math.cos(phi);
  const z = target.z + radius * Math.sin(phi) * Math.cos(theta);
  camera.position.set(x, y, z);
  camera.lookAt(target);
}

function resize() {
  if (!renderer || !containerEl) return;
  const w = containerEl.clientWidth || 800;
  const h = containerEl.clientHeight || 500;
  renderer.setSize(w, h, false);
  if (camera) {
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
}

function loop() {
  if (!running) return;
  raf = requestAnimationFrame(loop);
  const t = clock ? clock.getElapsedTime() : 0;
  avatars.forEach((a) => {
    a.position.y = Math.sin(t * 1.4 + a.userData.phase) * 0.035;
  });
  applyCamera();
  renderer.render(scene, camera);
}

function pick(ev) {
  if (!renderer || !camera) return null;
  const rect = canvasEl.getBoundingClientRect();
  const nx = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
  const ny = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera({ x: nx, y: ny }, camera);
  const hits = raycaster.intersectObjects(pickTargets, false);
  for (const hit of hits) {
    const info = hit.object.userData.pick;
    if (info) return info;
  }
  return null;
}

function bindEvents() {
  const onDown = (ev) => {
    dragState = { x: ev.clientX, y: ev.clientY, moved: 0, theta: orbit.theta, phi: orbit.phi };
    canvasEl.setPointerCapture?.(ev.pointerId);
  };
  const onMove = (ev) => {
    if (!dragState) return;
    const dx = ev.clientX - dragState.x;
    const dy = ev.clientY - dragState.y;
    dragState.moved = Math.max(dragState.moved, Math.abs(dx) + Math.abs(dy));
    orbit.theta = dragState.theta - dx * 0.006;
    orbit.phi = Math.min(1.45, Math.max(0.25, dragState.phi - dy * 0.005));
  };
  const onUp = (ev) => {
    const wasDrag = dragState && dragState.moved > 6;
    dragState = null;
    if (wasDrag) return;
    const hit = pick(ev);
    if (hit && handlers.onPick) handlers.onPick(hit);
  };
  const onWheel = (ev) => {
    ev.preventDefault();
    orbit.radius = Math.min(120, Math.max(8, orbit.radius + ev.deltaY * 0.02));
  };
  canvasEl.addEventListener('pointerdown', onDown);
  canvasEl.addEventListener('pointermove', onMove);
  canvasEl.addEventListener('pointerup', onUp);
  canvasEl.addEventListener('pointercancel', () => (dragState = null));
  canvasEl.addEventListener('wheel', onWheel, { passive: false });
  canvasEl.addEventListener('dblclick', (ev) => {
    const hit = pick(ev);
    if (hit && handlers.onOpen) handlers.onOpen(hit);
  });
}

export function mountOffice(canvas, data, h) {
  unmountOffice();
  canvasEl = canvas;
  containerEl = canvas.parentElement;
  handlers = h || {};
  raycaster = new THREE.Raycaster();
  clock = new THREE.Clock();
  scene = new THREE.Scene();
  scene.background = new THREE.Color('#dfe4de');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
  buildScene(data);
  resize();
  bindEvents();
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => resize()).observe(containerEl);
  }
  running = true;
  loop();
}

export function updateOffice(data) {
  if (!scene) return;
  buildScene(data);
}

export function unmountOffice() {
  running = false;
  if (raf) cancelAnimationFrame(raf);
  raf = null;
  disposeScene();
  if (renderer) {
    renderer.dispose();
    renderer = null;
  }
  scene = null;
  canvasEl = null;
}

export function zoomBy(delta) {
  orbit.radius = Math.min(120, Math.max(8, orbit.radius + delta));
}

export function resetCamera() {
  orbit.theta = 0;
  orbit.phi = 1.0;
  orbit.radius = orbit.radius;
}

export function focusAt(x, z) {
  orbit.target.set(x, 0, z);
}
