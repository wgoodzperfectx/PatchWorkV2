// Four short legs under a plump body, soft felt faces and two different winter scarves.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MarchingCubes } from 'three/addons/objects/MarchingCubes.js';
import { cast, clothUV, fuzz } from '../sew.js';
import { createPigMotion } from './pig-motion.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;
const SKIN = '#f8c6ca', NOSE = '#efa9b1';
const HEAD_Y = 0.82, HEAD_Z = 0.255;

function smoothUnion(a, b, radius) {
  const h = Math.max(radius - Math.abs(a - b), 0) / radius;
  return Math.min(a, b) - h * h * radius * 0.25;
}

function ellipsoid(x, y, z, rx, ry, rz) {
  const k0 = Math.hypot(x / rx, y / ry, z / rz);
  const k1 = Math.hypot(x / (rx * rx), y / (ry * ry), z / (rz * rz));
  return k1 > 1e-8 ? k0 * (k0 - 1) / k1 : -Math.min(rx, ry, rz);
}

/** A low, round belly and a padded chest. The fixed shape keeps the walking roots buried inside. */
function bodyShape() {
  const resolution = 84, sculpt = new MarchingCubes(resolution, undefined, false, false, 50000);
  const span = [1.16, 1.22, 1.36], centre = [0, 0.36, -0.11];
  sculpt.isolation = 0;
  const distance = (x, y, z) => {
    // Give the belly its fullness below the shoulders, keeping the back clear of the scarf.
    let d = ellipsoid(x, y - 0.43, z + 0.14, 0.42, 0.37, 0.445);
    d = smoothUnion(d, ellipsoid(x, y - 0.52, z - 0.17, 0.285, 0.275, 0.245), 0.115);
    return d;
  };
  for (let iz = 0; iz < resolution; iz++) for (let iy = 0; iy < resolution; iy++) for (let ix = 0; ix < resolution; ix++) {
    const x = centre[0] + (ix / resolution - 0.5) * span[0];
    const y = centre[1] + (iy / resolution - 0.5) * span[1];
    const z = centre[2] + (iz / resolution - 0.5) * span[2];
    sculpt.field[ix + resolution * (iy + resolution * iz)] = -distance(x, y, z);
  }
  sculpt.update();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(sculpt.positionArray.slice(0, sculpt.count * 3), 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(sculpt.normalArray.slice(0, sculpt.count * 3), 3));
  geometry.scale(span[0] / 2, span[1] / 2, span[2] / 2).translate(...centre);
  sculpt.geometry.dispose();
  return geometry;
}

// Fine translucent ribbons catch the light without the dark, prickly edges of thick wool fibres.
const strand = new THREE.BufferGeometry();
{
  const positions = [], indices = [];
  for (let i = 0; i <= 3; i++) {
    const t = i / 3, bend = 0.008 * t * t, width = 0.0022 * (1 - t * 0.88);
    positions.push(bend - width, t, 0, bend + width, t, 0);
    if (i) { const j = i * 2; indices.push(j - 2, j - 1, j, j - 1, j + 1, j); }
  }
  strand.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  strand.setIndex(indices);
  strand.computeVertexNormals();
}
const fibre = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.40, depthWrite: false, side: THREE.DoubleSide });

function oval(x, y, z, rx, ry, rz) {
  return new THREE.SphereGeometry(1, 40, 28).scale(rx, ry, rz).translate(x, y, z);
}

function plush(parent, pieces, material, nap) {
  const geometry = clothUV(mergeGeometries(pieces));
  pieces.forEach((piece) => piece.dispose());
  const mesh = cast(new THREE.Mesh(geometry, material));
  parent.add(mesh);
  if (nap) {
    const fibres = fuzz(geometry, nap.density ?? 7000, { long: 0.017, thick: 0.17, lean: 0.5, ...nap });
    fibres.geometry = strand;
    fibres.material = fibre;
    mesh.add(fibres);
  }
  return mesh;
}

function straightLeg(parent, foot, skin, hoofMaterial, seed) {
  const root = new THREE.Group(), hoof = new THREE.Group();
  const name = `pig-${foot.front ? 'front' : 'hind'}-${foot.side < 0 ? 'left' : 'right'}-leg`;
  root.name = `${name}-straight`; hoof.name = `${name}-hoof`;
  const hip = V(foot.side * (foot.front ? 0.17 : 0.20), 0.43, foot.front ? 0.20 : -0.36);
  const ankleHeight = 0.065;
  // One unbent shaft runs from the hidden root to the hoof. Its round ends keep their width
  // as its visible length adjusts to the quilt, so no knee can fold out of the body.
  const shaft = plush(root, [new THREE.CylinderGeometry(0.102, 0.082, 1, 32, 1, true).translate(0, -0.5, 0)], skin,
    { colour: SKIN, seed, density: 7000, long: 0.012 });
  shaft.name = `${name}-shaft`;
  plush(root, [oval(0, 0, 0, 0.105, 0.105, 0.105)], skin,
    { colour: SKIN, seed: seed + 1, density: 7000, long: 0.012 });
  const end = plush(root, [oval(0, 0, 0, 0.082, 0.061, 0.082)], skin,
    { colour: SKIN, seed: seed + 2, density: 7000, long: 0.012 });
  plush(hoof, [-1, 1].map((side) => oval(side * 0.033, 0.017, 0.026, 0.042, 0.025, 0.065)), hoofMaterial);
  const tip = new THREE.Object3D();
  root.add(tip);
  parent.add(root, hoof);
  return { hip, root, shaft, end, hoof, tip, ankleHeight, front: foot.front, length: 0 };
}

function thread(points, radius = 0.004) {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => V(...p))), 32, radius, 6, false);
}

function faceZ(x, y, lift = 0.004) {
  const up = (y - 0.015) / 0.325, wide = 0.38 * (1 + 0.08 * (1 - up));
  return 0.30 * Math.sqrt(Math.max(0, 1 - up * up - (x / wide) ** 2)) + lift;
}

function headShape() {
  const geometry = new THREE.SphereGeometry(1, 64, 48), p = geometry.attributes.position;
  const colours = [], white = new THREE.Color('#ffffff'), rose = new THREE.Color('#e97585');
  const tint = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const sy = p.getY(i), x = p.getX(i) * 0.38 * (1 + 0.08 * (1 - sy)), y = sy * 0.325 + 0.015, z = p.getZ(i) * 0.30;
    p.setXYZ(i, x, y, z);
    // Cheek colour fades into the skin itself, so there are no raised circles on the face.
    const cheek = Math.exp(-(((Math.abs(x) - 0.245) / 0.077) ** 2 + ((y + 0.055) / 0.064) ** 2));
    const front = THREE.MathUtils.smoothstep(z, 0.10, 0.23);
    tint.copy(white).lerp(rose, cheek * front * 0.30);
    colours.push(tint.r, tint.g, tint.b);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function earShape(side) {
  const geometry = new THREE.SphereGeometry(1, 36, 28), p = geometry.attributes.position, colours = [];
  const tint = new THREE.Color(), white = new THREE.Color('#ffffff'), rose = new THREE.Color('#dd8591');
  for (let i = 0; i < p.count; i++) {
    const sx = p.getX(i), sy = p.getY(i), sz = p.getZ(i), t = (1 - sy) / 2;
    // Short, thick pig ears: a padded fold at the crown with a rounded tip beside the cheek.
    const x = side * (0.10 * t + 0.025 * Math.sin(t * Math.PI)) + sx * 0.115 * (0.84 + 0.18 * t);
    p.setXYZ(i, x, -0.32 * t, 0.055 * t + sz * 0.078);
    const inside = Math.exp(-((sx / 0.72) ** 2)) * Math.sin(t * Math.PI) * Math.max(0, sz);
    tint.copy(white).lerp(rose, inside * 0.42);
    colours.push(tint.r, tint.g, tint.b);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function facePatch(geometry, lift = 0.005) {
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, faceZ(p.getX(i), p.getY(i), lift));
  geometry.computeVertexNormals();
  return geometry;
}

function openSmile() {
  const geometry = new THREE.PlaneGeometry(1, 1, 24, 12), p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) * 2, v = 0.5 - p.getY(i), x = u * 0.068;
    const top = -0.108 - 0.012 * (1 - u * u), depth = 0.081 * Math.sqrt(Math.max(0, 1 - u * u));
    p.setXYZ(i, x, top - v * depth, 0);
  }
  return facePatch(geometry);
}

function star() {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 0.016 : 0.035;
    if (i) shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    else shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, { depth: 0.002, bevelEnabled: true, bevelSize: 0.001, bevelThickness: 0.001, bevelSegments: 2 });
}

// The neck sits above the shoulders at the back. A level torus disappears into the pig's back.
function collarPoint(a, b) {
  const across = Math.cos(b) * 0.073;
  return V(
    Math.sin(a) * (0.326 + across),
    0.56 + 0.12 * (1 - Math.cos(a)) + Math.sin(b) * 0.086,
    0.195 + Math.cos(a) * (0.285 + across),
  );
}

function fullCollar() {
  const around = 128, cross = 28, positions = [], indices = [];
  for (let i = 0; i < around; i++) for (let j = 0; j < cross; j++) {
    positions.push(...collarPoint(i / around * TAU, j / cross * TAU).toArray());
    const a = i * cross + j, b = ((i + 1) % around) * cross + j;
    const c = i * cross + (j + 1) % cross, d = ((i + 1) % around) * cross + (j + 1) % cross;
    indices.push(a, b, c, b, d, c);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function scarf(parent, fabrics, starred, seed) {
  const wrap = new THREE.Group();
  wrap.name = 'pig-scarf-wrap';
  parent.add(wrap);
  const colour = starred ? '#fff0d6' : '#aaa9dc';
  const nap = fabrics.weaves.felt.clone();
  nap.repeat.set(5, 5);
  const wool = fabrics.wool(colour, { map: null, normalMap: nap, normalScale: new THREE.Vector2(0.23, 0.23) });
  const collar = plush(wrap, [fullCollar()], wool, { colour, seed, density: 10000, long: 0.019, thick: 0.18 });
  collar.name = 'pig-scarf-full-collar';
  const tail = new THREE.CapsuleGeometry(0.068, 0.205, 10, 24).scale(1, 1, 0.53);
  const angle = starred ? 0.10 : -0.22, tx = starred ? 0.185 : -0.205;
  const tailMatrix = new THREE.Matrix4().makeRotationZ(angle).setPosition(tx, 0.345, 0.495);
  tail.applyMatrix4(tailMatrix);
  const tip = V(0, -0.18, 0).applyMatrix4(tailMatrix);
  const pieces = [tail, oval(tip.x, tip.y, tip.z, 0.081, 0.079, 0.075)];
  plush(wrap, pieces, wool, { colour, seed: seed + 1, density: 10000, long: 0.019, thick: 0.18 });
  if (starred) {
    const patches = [], patch = star();
    for (const a of [-2.8, -2.05, -1.35, -0.73, -0.13, 0.49, 1.12, 1.79, 2.49]) {
      const point = collarPoint(a, 0).add(V(Math.sin(a) * 0.002, 0, Math.cos(a) * 0.002));
      patches.push(patch.clone().rotateY(a).translate(point.x, point.y, point.z));
    }
    for (const y of [-0.09, 0.035]) patches.push(patch.clone().translate(0, y, 0.038).applyMatrix4(tailMatrix));
    patch.dispose();
    plush(wrap, patches, fabrics.felt('#e7bd60', { map: null, normalMap: null }));
  }
  return wrap;
}

/** Four independently grounded legs, a horizontal body and a big friendly head, at the sheep's scale. */
export function pigs(kit, x, z, turn = 0.48) {
  const { fabrics } = kit;
  const nap = fabrics.weaves.felt.clone();
  nap.repeat.set(5, 5);
  const skin = fabrics.felt(SKIN, { map: null, normalMap: nap, normalScale: new THREE.Vector2(0.12, 0.12), sheenRoughness: 0.85 });
  const faceMaterial = skin.clone();
  faceMaterial.vertexColors = true;
  const pink = fabrics.felt(NOSE, { map: null, normalMap: nap, normalScale: new THREE.Vector2(0.13, 0.13) });
  const hoof = fabrics.felt('#dda0a3', { map: null, normalScale: new THREE.Vector2(0.12, 0.12) });
  const nostril = fabrics.felt('#b56872', { map: null, normalMap: null });
  const smile = fabrics.felt('#92534f', { map: null, normalMap: null });
  const mouth = fabrics.felt('#80453f', { map: null, normalMap: null });
  const tongue = fabrics.felt('#d98b89', { map: null, normalMap: null });
  const eyeMaterial = new THREE.MeshPhysicalMaterial({ color: '#241a1b', roughness: 0.17, clearcoat: 1, clearcoatRoughness: 0.10 });
  const glint = new THREE.MeshBasicMaterial({ color: '#fff8f1' });
  const height = kit.surface ?? ((sx, sz) => kit.mound(sx, sz) + 0.15);
  const pair = [];

  for (let i = 0; i < 2; i++) {
    const one = new THREE.Group(), body = new THREE.Group(), head = new THREE.Group();
    const starred = i === 1, k = starred ? 1.08 : 1.12, px = x + i * 1.36, pz = z - i * 0.15;
    const facing = turn - i * 0.85, seed = 310 + i * 17;
    const feet = [];
    for (const front of [true, false]) for (const side of [-1, 1]) {
      const lx = side * (front ? 0.185 : 0.218), lz = front ? 0.23 : -0.43;
      const wx = px + k * (lx * Math.cos(facing) + lz * Math.sin(facing));
      const wz = pz + k * (-lx * Math.sin(facing) + lz * Math.cos(facing));
      feet.push({ x: lx, z: lz, y: height(wx, wz) + 0.006, front, side });
    }
    const baseY = feet.reduce((sum, f) => sum + f.y, 0) / feet.length;
    for (const foot of feet) foot.localY = (foot.y - baseY) / k;
    one.name = starred ? 'pig-star-scarf' : 'pig-lavender-scarf';
    one.scale.setScalar(k);
    one.position.set(px, baseY, pz);
    one.rotation.y = facing;
    one.add(body, head);

    // A pig's back runs horizontally to its rump. All four legs sit under its body.
    const torso = plush(body, [bodyShape()], skin, { colour: SKIN, seed, density: 10000, long: 0.016 });
    torso.name = 'pig-rigid-torso';
    const limbs = feet.map((foot, j) => straightLeg(one, foot, skin, hoof, seed + 20 + j * 3));
    const legs = limbs.map((limb) => limb.hoof);

    const tail = new THREE.Group();
    tail.position.set(0.12, 0.49, -0.55);
    const curl = Array.from({ length: 48 }, (_, j) => {
      const t = j / 47, a = t * TAU * 1.25, r = 0.008 + 0.037 * Math.sin(t * Math.PI * 0.75);
      return [r * Math.sin(a), t * 0.13 + r * Math.cos(a), -t * 0.13];
    });
    plush(tail, [thread(curl, 0.014)], skin, { colour: SKIN, seed: seed + 6, density: 7000, long: 0.012 });
    body.add(tail);

    head.position.set(0, HEAD_Y, HEAD_Z);
    const headTilt = starred ? -0.065 : 0.105;
    head.rotation.z = headTilt;
    plush(head, [headShape()], faceMaterial, { colour: SKIN, seed: seed + 7, density: 14000, long: 0.020, thick: 0.14 });
    const ears = [];
    for (const side of [-1, 1]) {
      const ear = new THREE.Group();
      ear.position.set(side * 0.285, 0.265, -0.02);
      plush(ear, [earShape(side)], faceMaterial, { colour: SKIN, seed: seed + (side < 0 ? 8 : 9), density: 10000, long: 0.016, thick: 0.14 });
      head.add(ear);
      ears.push(ear);
    }

    const snout = plush(head, [oval(0, -0.005, 0.298, 0.12, 0.084, 0.066)], pink, { colour: NOSE, seed: seed + 10, density: 6000, long: 0.007, thick: 0.11 });
    snout.name = 'pig-snout';
    plush(head, [-1, 1].map((side) => oval(side * 0.045, -0.002, 0.36, 0.013, 0.020, 0.005).rotateZ(side * 0.08)), nostril);

    const eyes = [];
    for (const side of [-1, 1]) {
      const eye = new THREE.Group(), ex = side * 0.16, ey = 0.088;
      eye.position.set(ex, ey, faceZ(ex, ey, 0.003));
      eye.rotation.y = side * 0.28;
      plush(eye, [oval(0, 0, 0, 0.038, 0.042, 0.026)], eyeMaterial);
      plush(eye, [oval(-0.010, 0.013, 0.023, 0.0075, 0.008, 0.003), oval(0.009, -0.010, 0.025, 0.003, 0.003, 0.002)], glint);
      head.add(eye);
      eyes.push(eye);
    }
    if (starred) {
      const points = Array.from({ length: 9 }, (_, j) => {
        const x = (j / 8 - 0.5) * 0.122, y = -0.143 + 0.025 * (x / 0.061) ** 2;
        return [x, y, faceZ(x, y, 0.006)];
      });
      plush(head, [thread(points, 0.004)], smile);
    } else {
      plush(head, [openSmile()], mouth);
      plush(head, [facePatch(new THREE.CircleGeometry(0.032, 32).scale(1, 0.40, 1).translate(0, -0.178, 0), 0.007)], tongue);
    }
    const scarfWrap = scarf(body, fabrics, starred, seed + 11);

    one.userData = { kind: 'pig', posture: 'quadruped', scarf: starred ? 'cream-stars' : 'lavender', k, head, headTilt, body, torso, legs, limbs, feet, tail, eyes, ears, baseY, scarfWrap };
    kit.group.add(one);
    // This footprint travels with the pig, including its physics body.
    one.userData.collider = { x: px, z: pz, r: 0.54 * k, h: 1.15 * k, object: one };
    kit.colliders.push(one.userData.collider);
    (kit.pigs ??= []).push(one);
    pair.push(one);
  }

  const roam = createPigMotion(kit, pair, height);
  kit.onStep.push(roam);
  // The slow walk and the little idle movements share the scene's stop-motion rhythm.
  kit.onStep.push((n) => pair.forEach((one, i) => {
    const { head, headTilt, tail, eyes, ears } = one.userData, t = n / 12, phase = t * 1.5 + i * 2.1;
    // Breathing stays above the leg roots, so the planted feet keep their contact with the cloth.
    head.position.y = HEAD_Y + 0.003 * Math.sin(phase);
    head.rotation.set(0.012 + 0.014 * Math.sin(t * 0.8 + i), 0.025 * Math.sin(t * 0.45 + i * 1.6), headTilt + 0.010 * Math.sin(phase * 0.65));
    tail.rotation.y = 0.10 * Math.sin(t * 1.7 + i);
    ears.forEach((ear, j) => { ear.rotation.x = 0.025 * Math.sin(t * 1.2 + i * 2 + j); });
    const blink = (n + i * 31) % 101;
    eyes.forEach((eye) => { eye.scale.y = blink > 97 ? 0.16 : 1; });
  }));
  return pair;
}
