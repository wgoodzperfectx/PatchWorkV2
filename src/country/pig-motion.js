// A slow four-beat walk, planted feet and short, unhurried trips across the quilt.
import * as THREE from 'three';
import { rng } from '../fabric.js';

const TAU = Math.PI * 2, BEATS = [0, 0.5, 0.25, 0.75];
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp;
const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

const DOWN = V(0, -1, 0);
const ankle = V(), direction = V();

// A single straight leg swings at its root; the torso never participates in the pose.
function poseLeg(limb, foot) {
  ankle.copy(foot.local); ankle.y += limb.ankleHeight;
  direction.subVectors(ankle, limb.hip);
  limb.length = direction.length();
  direction.divideScalar(Math.max(limb.length, 0.0001));
  limb.root.position.copy(limb.hip);
  limb.root.quaternion.setFromUnitVectors(DOWN, direction);
  limb.shaft.scale.set(1, limb.length, 1);
  limb.end.position.set(0, -limb.length, 0);
  limb.tip.position.copy(limb.end.position);
}

/** The river, map edge and other objects all leave room for the pig's whole body. */
function clear(kit, pig, x, z) {
  const k = pig.userData.k, radius = 0.60 * k, edge = 0.79 * k;
  const walkable = kit.walkable ?? kit.onQuilt;
  if (!walkable(x, z) || kit.toRiver(x, z) < (kit.pigRiverGap ?? 2.25)) return false;
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * TAU;
    if (!walkable(x + Math.sin(a) * edge, z + Math.cos(a) * edge)) return false;
  }
  const h = kit.mound(x, z), slope = 0.7;
  if (Math.abs(kit.mound(x + slope, z) - kit.mound(x - slope, z)) > 0.75 || Math.abs(kit.mound(x, z + slope) - kit.mound(x, z - slope)) > 0.75) return false;
  for (const c of kit.colliders) {
    if (c.object === pig) continue;
    const distance = Math.hypot(x - c.x, z - c.z), gap = c.r + radius + 0.06;
    // If another animal approaches while stopped, allow this pig to step away from it.
    if (distance < gap && distance < Math.hypot(pig.position.x - c.x, pig.position.z - c.z) + 1e-5) return false;
  }
  for (const b of kit.boxes) {
    const dx = x - b.x, dz = z - b.z, c = Math.cos(b.turn), s = Math.sin(b.turn);
    const lx = dx * c - dz * s, lz = dx * s + dz * c;
    if (Math.abs(lx) < b.hx + radius && Math.abs(lz) < b.hz + radius) return false;
  }
  if (kit.visitor && Math.abs(kit.visitor.y - h) < 2.5 && Math.hypot(x - kit.visitor.x, z - kit.visitor.z) < radius + 0.44) return false;
  return true;
}

function destination(kit, pig) {
  const m = pig.userData.motion, p = pig.position;
  for (let attempt = 0; attempt < 28; attempt++) {
    const yaw = attempt < 12 ? pig.rotation.y + (m.rand() - 0.5) * 2.8 : m.rand() * TAU;
    const distance = 1.5 + m.rand() * 2.5, x = p.x + Math.sin(yaw) * distance, z = p.z + Math.cos(yaw) * distance;
    let allowed = true;
    for (let j = 1, n = Math.ceil(distance / 0.22); j <= n; j++) {
      if (!clear(kit, pig, p.x + (x - p.x) * j / n, p.z + (z - p.z) * j / n)) { allowed = false; break; }
    }
    if (allowed) { m.target = V(x, 0, z); m.tripTime = 0; return; }
  }
  m.wait = 1.2 + m.rand() * 1.5;
}

function wander(kit, pig, dt) {
  const m = pig.userData.motion, before = pig.position.clone(), yaw = pig.rotation.y;
  if (!m.target) {
    m.wait -= dt;
    if (m.wait <= 0) destination(kit, pig);
  }
  let speed = 0;
  if (m.target) {
    m.tripTime += dt;
    const dx = m.target.x - pig.position.x, dz = m.target.z - pig.position.z, distance = Math.hypot(dx, dz);
    if (distance < 0.16 || m.tripTime > 28) {
      m.target = null;
      m.wait = 2.0 + m.rand() * 3.4;
    } else {
      const turn = angle(Math.atan2(dx, dz) - pig.rotation.y);
      pig.rotation.y += clamp(turn, -0.52 * dt, 0.52 * dt);
      speed = m.cruise * clamp(distance / 0.45, 0.25, 1) * Math.max(0, Math.cos(turn));
    }
  }
  m.speed += clamp(speed - m.speed, -0.45 * dt, 0.18 * dt);
  const x = pig.position.x + Math.sin(pig.rotation.y) * m.speed * dt, z = pig.position.z + Math.cos(pig.rotation.y) * m.speed * dt;
  if (m.speed > 0.002 && clear(kit, pig, x, z)) {
    pig.position.x = x; pig.position.z = z;
  } else if (m.speed > 0.002) {
    m.speed = 0; m.target = null; m.wait = 0.6 + m.rand() * 0.9;
  }
  const travelled = Math.hypot(pig.position.x - before.x, pig.position.z - before.z);
  m.distance += travelled;
  m.gait += (travelled + Math.abs(angle(pig.rotation.y - yaw)) * 0.14) / (0.26 * pig.userData.k);
  m.walking = travelled > 0.0005 || Math.abs(angle(pig.rotation.y - yaw)) > 0.003;
}

function nominal(pig, foot, out, forward = 0) {
  const k = pig.userData.k, c = Math.cos(pig.rotation.y), s = Math.sin(pig.rotation.y);
  const z = foot.z + forward;
  return out.set(pig.position.x + k * (foot.x * c + z * s), 0, pig.position.z + k * (-foot.x * s + z * c));
}

function plant(pig, height, dt) {
  const u = pig.userData, m = u.motion, ground = [];
  for (const foot of u.feet) {
    nominal(pig, foot, foot.nominal);
    ground.push(height(foot.nominal.x, foot.nominal.z) + 0.005);
  }
  const base = ground.reduce((sum, y) => sum + y, 0) / 4;
  const pitch = clamp(-Math.atan2((ground[0] + ground[1] - ground[2] - ground[3]) / 2, 0.66 * u.k), -0.34, 0.34);
  const roll = clamp(Math.atan2((ground[1] + ground[3] - ground[0] - ground[2]) / 2, 0.40 * u.k), -0.28, 0.28);
  const follow = m.initial ? 1 : 1 - Math.exp(-dt * 5);
  pig.position.y += (base - pig.position.y) * follow;
  pig.rotation.x += (pitch - pig.rotation.x) * follow;
  pig.rotation.z += (roll - pig.rotation.z) * follow;
  u.baseY = pig.position.y;
  pig.updateMatrixWorld(true);
  let swinging = u.feet.filter((foot) => foot.swinging).length;

  for (let i = 0; i < 4; i++) {
    const foot = u.feet[i], phase = (m.gait + BEATS[i]) % 1;
    if (m.initial) {
      foot.world.copy(foot.nominal);
      foot.world.y = height(foot.world.x, foot.world.z) + 0.005;
      foot.lastPhase = phase;
    }
    const drift = Math.hypot(foot.world.x - foot.nominal.x, foot.world.z - foot.nominal.z);
    const beat = m.walking && phase < 0.24 && (foot.lastPhase >= 0.24 || !m.wasWalking);
    if (!foot.swinging && !m.initial && swinging < 2 && (beat || drift > (m.walking ? 0.10 : 0.06) * u.k)) {
      foot.from.copy(foot.world);
      nominal(pig, foot, foot.to, m.walking ? 0.04 : 0);
      foot.to.y = height(foot.to.x, foot.to.z) + 0.005;
      foot.swinging = true; foot.progress = 0; swinging++;
    }
    if (foot.swinging) {
      foot.progress = Math.min(1, foot.progress + dt / 0.30);
      const t = foot.progress, blend = t * t * (3 - 2 * t);
      foot.world.lerpVectors(foot.from, foot.to, blend);
      foot.lift = Math.sin(t * Math.PI) * 0.045 * u.k;
      foot.world.y = Math.max(foot.world.y, height(foot.world.x, foot.world.z) + 0.005) + foot.lift;
      if (t >= 1) { foot.swinging = false; foot.lift = 0; swinging--; }
    }
    foot.lastPhase = phase;
    pig.worldToLocal(foot.local.copy(foot.world));
    poseLeg(u.limbs[i], foot);
    u.legs[i].position.copy(foot.local);
    // Hooves stay level with the cloth while the pig's shoulders follow the slope.
    u.legs[i].rotation.set(-pig.rotation.x, 0, -pig.rotation.z);
    foot.y = foot.world.y;
    foot.localY = foot.local.y;
  }
  m.initial = false; m.wasWalking = m.walking;
  u.collider.x = pig.position.x; u.collider.z = pig.position.z;
  u.collider.sync?.();
}

/** Returns a twelve-poses-a-second world callback. Random choices never disturb the scenery's seed. */
export function createPigMotion(kit, pair, height) {
  pair.forEach((pig, i) => {
    const u = pig.userData;
    pig.rotation.order = 'YXZ';
    u.motion = { rand: rng(1701 + i * 991), wait: 2.2 + i * 1.3, target: null, speed: 0, cruise: 0.22 + i * 0.025, distance: 0, gait: 0, walking: false, wasWalking: false, initial: true };
    u.feet.forEach((foot) => Object.assign(foot, { nominal: V(), world: V(), from: V(), to: V(), local: V(), swinging: false, progress: 0, lift: 0 }));
    plant(pig, height, 1 / 12);
  });
  let previous = 0;
  return (frame) => {
    const dt = clamp((frame - previous) / 12, 0, 0.25);
    previous = frame;
    for (const pig of pair) {
      wander(kit, pig, dt);
      plant(pig, height, dt);
    }
  };
}
