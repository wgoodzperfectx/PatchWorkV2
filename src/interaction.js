import * as THREE from 'three';
import { createShears } from './making/room.js';
import { lump } from './country/nature.js';

const UP = new THREE.Vector3(0, 1, 0);

function shadows(root) {
  root.traverse((o) => {
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
  });
  return root;
}

function wateringCan(fabrics) {
  const can = new THREE.Group();
  const felt = fabrics.felt('#4a8a90', { side: THREE.DoubleSide });
  const trim = fabrics.felt('#e3b54a', { side: THREE.DoubleSide });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.32, 0.48, 14), felt);
  body.position.y = 0.24;
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 0.07, 14), trim);
  top.position.y = 0.515;
  const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.12, 0.58, 10), felt);
  spout.rotation.z = -Math.PI / 3;
  spout.position.set(0.39, 0.28, 0);
  const rose = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.09, 0.08, 12), trim);
  rose.rotation.z = -Math.PI / 3;
  rose.position.set(0.64, 0.14, 0);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.045, 8, 20, Math.PI), trim);
  handle.rotation.set(Math.PI / 2, 0, Math.PI / 2);
  handle.position.set(-0.24, 0.36, 0);
  can.add(body, top, spout, rose, handle);
  return shadows(can);
}

function clothBundle(fabrics) {
  const bundle = new THREE.Group();
  const cloth = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.22, 0.38, 3, 2, 3), fabrics.felt('#b9482f'));
  cloth.rotation.y = 0.18;
  const tie = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.025, 6, 18), fabrics.thread('#f0dc9c'));
  tie.rotation.x = Math.PI / 2;
  bundle.add(cloth, tie);
  return shadows(bundle);
}

export class InteractionManager {
  constructor({ scene, camera, element, man, world, ground, fabrics }) {
    this.scene = scene; this.camera = camera; this.element = element; this.man = man;
    this.world = world; this.ground = ground;
    this.raycaster = new THREE.Raycaster();
    this.raycaster.far = 40;
    this.items = [];
    this.targets = world.interactions ?? [];
    this.effects = [];
    this.held = null;
    this.feet = new THREE.Vector3();
    this.time = 0;
    this.addItem('shears', createShears(), this.spawnOffset(-1.2, 1.7), { toolFor: 'sheep', groundOffset: 0.05, scale: 0.105 });
    this.addItem('wateringCan', wateringCan(fabrics), this.spawnOffset(1.15, 1.9), { toolFor: 'tree', groundOffset: 0.02 });
    this.addItem('cloth', clothBundle(fabrics), this.spawnOffset(0.15, 2.55), { groundOffset: 0.12 });
  }

  spawnOffset(side, ahead) {
    const yaw = this.world.start.yaw, forward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const right = new THREE.Vector3(-forward.z, 0, forward.x);
    const p = new THREE.Vector3(this.world.start.x, 0, this.world.start.z).addScaledVector(forward, ahead).addScaledVector(right, side);
    p.y = this.ground(p.x, p.z);
    return p;
  }

  addItem(type, root, position, options = {}) {
    const item = { type, root: shadows(root), toolFor: options.toolFor ?? null, held: false, groundOffset: options.groundOffset ?? 0.1 };
    if (options.scale) root.scale.setScalar(options.scale);
    root.position.copy(position); root.position.y += item.groundOffset;
    root.userData.interactionItem = item;
    this.scene.add(root);
    this.items.push(item);
    return item;
  }

  update(dt, feet, actions = []) {
    this.time += dt;
    this.feet.copy(feet);
    for (const action of actions) this.interact(action);
    for (let i = this.effects.length - 1; i >= 0; i--) if (!this.effects[i](dt)) this.effects.splice(i, 1);
    if (this.held?.pulse) {
      this.held.pulse = Math.max(0, this.held.pulse - dt * 4);
      this.held.root.rotation.z = this.held.holdRotation.z - Math.sin(this.held.pulse * Math.PI) * 0.55;
    }
  }

  setRay(action) {
    const locked = action.locked;
    const rect = this.element.getBoundingClientRect();
    const pointer = locked ? new THREE.Vector2(0, 0) : new THREE.Vector2(((action.x - rect.left) / rect.width) * 2 - 1, -((action.y - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(pointer, this.camera);
  }

  interact(action) {
    this.setRay(action);
    const targetHit = this.firstTarget();
    if (this.held?.toolFor && targetHit && this.held.toolFor === targetHit.target.type) {
      if (targetHit.target.type === 'sheep') this.shear(targetHit.target);
      else this.water(targetHit.target);
      return;
    }
    if (targetHit) return;
    if (this.held) {
      const point = this.groundHit();
      if (point && this.validPlacement(point)) this.drop(point);
      return;
    }
    const roots = this.items.filter((item) => !item.held).map((item) => item.root);
    const hit = this.raycaster.intersectObjects(roots, true)[0];
    if (!hit) return;
    let object = hit.object;
    while (object && !object.userData.interactionItem) object = object.parent;
    const item = object?.userData.interactionItem;
    if (item && hit.point.distanceTo(this.feet) <= 3.2) this.pickup(item);
  }

  firstTarget() {
    const hits = this.raycaster.intersectObjects(this.targets.map((target) => target.root), true);
    for (const hit of hits) {
      let root = hit.object;
      while (root.parent && !this.targets.some((target) => target.root === root)) root = root.parent;
      const target = this.targets.find((entry) => entry.root === root);
      const planarDistance = Math.hypot(hit.point.x - this.feet.x, hit.point.z - this.feet.z);
      if (target && planarDistance <= 3.4) return { target, hit };
    }
    return null;
  }

  pickup(item) {
    if (this.held) return;
    const hand = this.man.bones.hand_r;
    if (!hand) return;
    hand.attach(item.root);
    item.held = true;
    this.held = item;
    const positions = {
      shears: [0.02, 0.08, 0.08], wateringCan: [0.05, 0.12, 0.08], cloth: [0.03, 0.09, 0.08], wool: [0.02, 0.09, 0.07],
    };
    const rotations = {
      shears: [Math.PI / 2, 0, Math.PI], wateringCan: [0, 0, -0.3], cloth: [0.2, 0.3, 0], wool: [0, 0, 0],
    };
    item.root.position.fromArray(positions[item.type] ?? positions.cloth);
    item.root.rotation.fromArray(rotations[item.type] ?? rotations.cloth);
    item.holdRotation = item.root.rotation.clone();
  }

  groundHit() {
    const ray = this.raycaster.ray;
    let previous = null;
    for (let d = 0.3; d <= 40; d += 0.12) {
      const p = ray.at(d, new THREE.Vector3());
      const y = this.ground(p.x, p.z);
      if (!Number.isFinite(y) || y < -20) { previous = null; continue; }
      const delta = p.y - y;
      if (previous && delta <= 0 && previous.delta > 0) {
        const t = previous.delta / (previous.delta - delta);
        const hit = previous.point.clone().lerp(p, t);
        hit.y = this.ground(hit.x, hit.z);
        return hit;
      }
      previous = { point: p, delta };
    }
    return null;
  }

  validPlacement(point) {
    if (point.distanceTo(this.feet) > 4.2) return false;
    const h = 0.32;
    const slope = Math.max(Math.abs(this.ground(point.x + h, point.z) - this.ground(point.x - h, point.z)), Math.abs(this.ground(point.x, point.z + h) - this.ground(point.x, point.z - h)));
    if (slope > 0.55) return false;
    if (this.world.colliders.some((c) => Math.hypot(point.x - c.x, point.z - c.z) < c.r + 0.35)) return false;
    return !this.world.boxes.some((b) => {
      const dx = point.x - b.x, dz = point.z - b.z, c = Math.cos(-b.turn), s = Math.sin(-b.turn);
      return Math.abs(dx * c - dz * s) < b.hx + 0.35 && Math.abs(dx * s + dz * c) < b.hz + 0.35 && point.y < b.y + b.hy;
    });
  }

  drop(point) {
    const item = this.held;
    this.scene.attach(item.root);
    item.root.position.copy(point).addScaledVector(UP, item.groundOffset);
    item.root.rotation.set(0, this.feet.x * 0.37 + this.feet.z * 0.19, 0);
    item.held = false;
    item.pulse = 0;
    this.held = null;
  }

  shear(target) {
    if (target.sheared || target.root.userData.shorn) return;
    target.sheared = true;
    target.root.userData.shorn = true;
    this.held.pulse = 1;
    target.fleece.material.color.set('#d8c8ad');
    target.fleece.material.roughness = 0.72;
    target.fleece.scale.set(0.72, 0.58, 0.7);
    for (const child of target.fleece.children) child.visible = false;
    const at = target.root.getWorldPosition(new THREE.Vector3());
    const wool = shadows(new THREE.Mesh(lump(91 + this.items.length, 2).scale(0.3, 0.22, 0.27), target.fleece.material.clone()));
    const place = at.clone().add(new THREE.Vector3(0.65, 0, 0.2));
    place.y = this.ground(place.x, place.z);
    this.addItem('wool', wool, place, { groundOffset: 0.2 });
  }

  water(target) {
    if (this.time - (target.wateredAt ?? -10) < 0.8) return;
    target.wateredAt = this.time;
    target.watered = true;
    this.held.pulse = 1;
    target.wet.visible = true;
    const start = target.centre.clone();
    if (target.root.parent) target.root.parent.localToWorld(start);
    const drops = new THREE.Group();
    const material = new THREE.MeshPhysicalMaterial({ color: '#79cbea', transparent: true, opacity: 0.78, roughness: 0.15, transmission: 0.15 });
    for (let i = 0; i < 10; i++) {
      const drop = new THREE.Mesh(new THREE.SphereGeometry(0.045 + (i % 3) * 0.01, 8, 6), material);
      drop.position.copy(start).add(new THREE.Vector3((i % 5 - 2) * 0.12, 0.8 + (i % 2) * 0.16, (Math.floor(i / 5) - 0.5) * 0.25));
      drop.userData.velocity = new THREE.Vector3((i % 5 - 2) * 0.08, -1.2 - i * 0.035, (i % 2 - 0.5) * 0.08);
      drops.add(drop);
    }
    this.scene.add(drops);
    let life = 1.1;
    this.effects.push((dt) => {
      life -= dt;
      for (const drop of drops.children) { drop.position.addScaledVector(drop.userData.velocity, dt); drop.userData.velocity.y -= 2.2 * dt; }
      material.opacity = Math.max(0, life) * 0.78;
      if (life > 0) return true;
      this.scene.remove(drops);
      drops.traverse((o) => o.geometry?.dispose());
      material.dispose();
      return false;
    });
  }
}
