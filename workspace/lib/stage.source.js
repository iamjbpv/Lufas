// Builds workspace/lib/three.js: three.js, a few extras and THREE.show().
import * as Core from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Metal looks black with nothing to reflect, so every scene gets a soft room unless it has its own.
class LitRenderer extends Core.WebGLRenderer {
  constructor(options) {
    super(options);
    const draw = this.render;
    let room = null, making = false;
    this.render = (scene, camera) => {
      if (!making && scene.isScene && !scene.environment) {
        if (!room) {
          making = true;
          const pmrem = new Core.PMREMGenerator(this);
          room = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
          pmrem.dispose();
          making = false;
        }
        scene.environment = room;
        scene.environmentIntensity = 0.6;
      }
      draw.call(this, scene, camera);
    };
  }
}

// Describes the model in words, so mistakes that are hard to see can be found.
function check(object) {
  object.updateWorldMatrix(true, true);
  const size = box => box.getSize(new Core.Vector3());
  const text = v => [v.x, v.y, v.z].map(n => +n.toFixed(2)).join(' x ');
  const all = new Core.Box3().setFromObject(object);
  const parts = [];
  object.traverse(mesh => {
    if (!mesh.isMesh) return;
    const box = new Core.Box3().setFromObject(mesh);
    const s = size(box);
    const p = box.getCenter(new Core.Vector3());
    parts.push({ box, s, volume: s.x * s.y * s.z, name: `${mesh.name || mesh.parent?.name || mesh.geometry.type} at (${[p.x, p.y, p.z].map(n => +n.toFixed(1)).join(', ')}) size ${text(s)}` });
  });
  const lines = [`Whole model: ${text(size(all))} (wide x tall x deep), ${parts.length} parts.`,
    'Largest parts: ' + [...parts].sort((a, b) => b.s.length() - a.s.length()).slice(0, 5).map(p => p.name).join('; ')];
  const gap = size(all).length() * 0.004;
  const loose = parts.filter(p => parts.length > 1 && !parts.some(q => q !== p && q.box.clone().expandByScalar(gap).intersectsBox(p.box)));
  const hidden = parts.filter(p => parts.some(q => q !== p && q.volume > p.volume * 1.5 && q.box.containsBox(p.box)));
  const list = found => `${found.slice(0, 12).map(p => p.name).join('; ')}${found.length > 12 ? `; and ${found.length - 12} more` : ''}`;
  lines.push(loose.length ? `Touching nothing: ${list(loose)}` : 'Every part touches another part.');
  if (hidden.length) lines.push(`Possibly buried inside a bigger part, fine only if that part is open: ${list(hidden)}`);
  return lines.join('\n');
}

// Shows a model on a lit stage that the user can turn, zoom and move.
function show(object, { background = '#e9e7e1', spin = false, ground = true, onFrame, container } = {}) {
  const box = new Core.Box3().setFromObject(object);
  if (box.isEmpty()) throw new Error('THREE.show: the model has no visible parts.');
  const center = box.getCenter(new Core.Vector3());
  const radius = Math.max(box.getBoundingSphere(new Core.Sphere()).radius, 0.001);

  const renderer = new LitRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = Core.ACESFilmicToneMapping;
  const canvas = renderer.domElement;
  canvas.style.display = 'block';
  const holder = container || document.body;
  if (!container) {
    document.body.style.margin = '0';
    Object.assign(canvas.style, { position: 'fixed', top: 0, left: 0 });
  }
  holder.prepend(canvas);

  const scene = new Core.Scene();
  scene.background = new Core.Color(background);

  const sun = new Core.DirectionalLight('#fff4e2', 2.6);
  sun.position.copy(center).add(new Core.Vector3(1.2, 2, 1.4).multiplyScalar(radius * 1.5));
  sun.target.position.copy(center);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.normalBias = radius * 0.004;
  Object.assign(sun.shadow.camera, { left: -radius * 1.6, right: radius * 1.6, top: radius * 1.6, bottom: -radius * 1.6, near: radius * 0.1, far: radius * 8 });
  scene.add(sun, sun.target);

  object.traverse(part => { if (part.isMesh) part.castShadow = part.receiveShadow = true; });
  // A model coloured from a photo keeps the colours of the photo.
  let photo = false;
  object.traverse(part => { if (part.material?.map) photo = true; });
  if (photo) { renderer.toneMapping = Core.NeutralToneMapping; sun.intensity = 1.6; }
  scene.add(object);
  if (ground) {
    const floor = new Core.Mesh(new Core.CircleGeometry(radius * 12, 64), new Core.ShadowMaterial({ opacity: 0.28 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(center.x, box.min.y - radius * 0.001, center.z);
    floor.receiveShadow = true;
    scene.add(floor);
  }

  const camera = new Core.PerspectiveCamera(35, 1, radius / 100, radius * 100);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.autoRotate = Boolean(spin);
  controls.autoRotateSpeed = 1.2;
  controls.minDistance = radius * 0.3;
  controls.maxDistance = radius * 15;
  controls.mouseButtons.MIDDLE = null; // the canvas around the artifact uses it to move

  const SIDES = { front: [0, 0.15, 1], back: [0, 0.15, -1], left: [-1, 0.15, 0], right: [1, 0.15, 0], top: [0, 1, 0.001], corner: [1, 0.6, 1.2] };
  function view(name = 'corner') {
    const tall = Math.tan(Core.MathUtils.degToRad(camera.fov / 2));
    const distance = radius * 1.1 / Math.sin(Math.atan(tall * Math.min(1, camera.aspect)));
    controls.target.copy(center);
    camera.position.copy(center).add(new Core.Vector3(...(SIDES[name] || SIDES.corner)).normalize().multiplyScalar(distance));
    controls.update();
  }

  let moved = false;
  controls.addEventListener('start', () => { moved = true; });
  let wide = 0, high = 0;
  function resize() {
    const width = container ? container.clientWidth : innerWidth;
    const height = container ? container.clientHeight || 400 : innerHeight;
    if (!width || !height || (width === wide && height === high)) return;
    wide = width; high = height;
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    if (!moved) view();
  }
  if (container) new ResizeObserver(resize).observe(container);
  addEventListener('resize', resize);
  resize();
  view();

  let before = null, time = 0;
  renderer.setAnimationLoop(stamp => {
    const step = before === null ? 0 : Math.min(0.1, (stamp - before) / 1000);
    before = stamp;
    time += step;
    resize(); // the resize event can be missed while a big model is loading
    if (onFrame) onFrame(time, step);
    controls.update();
    renderer.render(scene, camera);
  });
  return globalThis.stage = { scene, camera, renderer, controls, sun, check: () => check(object), view: name => { moved = true; view(name); } };
}

globalThis.THREE = { ...Core, WebGLRenderer: LitRenderer, OrbitControls, RoomEnvironment, RoundedBoxGeometry, mergeGeometries, show };
