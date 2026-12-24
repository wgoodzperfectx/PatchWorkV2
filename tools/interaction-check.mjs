import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const browserPath = process.env.BROWSER_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const url = process.env.PATCHWORK_URL ?? 'http://127.0.0.1:5412/?capture';
const screenshot = process.env.PATCHWORK_SCREENSHOT ?? process.argv[2];
const browser = await chromium.launch({ executablePath: browserPath, headless: true, args: ['--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });

try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  await page.waitForFunction(() => window.lab?.ready, null, { timeout: 120_000 });

  const initial = await page.evaluate(() => ({
    itemTypes: lab.interactions.items.map((item) => item.type),
    sheep: lab.interactions.targets.filter((target) => target.type === 'sheep').length,
    trees: lab.interactions.targets.filter((target) => target.type === 'tree').length,
    hasHand: !!lab.doll.man.bones.hand_r,
  }));
  assert.deepEqual(initial.itemTypes, ['shears', 'wateringCan', 'cloth']);
  assert(initial.sheep > 0 && initial.trees > 0 && initial.hasHand);

  const clickAt = await page.evaluate(() => {
    const item = lab.interactions.items.find((entry) => entry.type === 'shears');
    const p = item.root.getWorldPosition(new lab.THREE.Vector3());
    lab.teleport(p.x, p.z + 2.1, p.x, p.z);
    lab.view([p.x, p.y + 1.5, p.z + 2.3], [p.x, p.y + 0.08, p.z]);
    lab.step();
    const projected = item.root.getWorldPosition(new lab.THREE.Vector3()).project(lab.camera);
    return { x: (projected.x + 1) * innerWidth / 2, y: (1 - projected.y) * innerHeight / 2 };
  });
  await page.mouse.click(clickAt.x, clickAt.y);
  await page.evaluate(() => lab.step());
  assert.equal(await page.evaluate(() => lab.interactions.held?.type), 'shears');

  const exclusive = await page.evaluate(() => {
    const wateringCan = lab.interactions.items.find((item) => item.type === 'wateringCan');
    lab.interactions.pickup(wateringCan);
    return lab.interactions.held?.type;
  });
  assert.equal(exclusive, 'shears');

  const placed = await page.evaluate(() => {
    const I = lab.interactions;
    let point = null;
    for (let r = 1.2; r < 3.8 && !point; r += 0.3) for (let a = 0; a < Math.PI * 2 && !point; a += Math.PI / 8) {
      const p = new lab.THREE.Vector3(I.feet.x + Math.cos(a) * r, 0, I.feet.z + Math.sin(a) * r);
      p.y = lab.ground(p.x, p.z);
      if (I.validPlacement(p)) point = p;
    }
    if (!point) return null;
    lab.view([point.x, point.y + 4, point.z + 3], point.toArray());
    lab.step();
    I.interact({ locked: true, x: 0, y: 0 });
    return { held: I.held?.type ?? null, position: I.items[0].root.getWorldPosition(new lab.THREE.Vector3()).toArray(), point: point.toArray() };
  });
  assert(placed && placed.held === null);
  assert(Math.hypot(placed.position[0] - placed.point[0], placed.position[2] - placed.point[2]) < 0.25);

  const sheared = await page.evaluate(() => {
    const I = lab.interactions, shears = I.items.find((item) => item.type === 'shears');
    const sheep = I.targets.find((target) => target.type === 'sheep');
    const p = sheep.root.getWorldPosition(new lab.THREE.Vector3());
    lab.teleport(p.x, p.z + 2.2, p.x, p.z);
    lab.view([p.x, p.y + 1.3, p.z + 2.5], [p.x, p.y, p.z]);
    lab.step();
    I.interact({ locked: true, x: 0, y: 0 });
    const afterEmpty = I.items.filter((item) => item.type === 'wool').length;
    I.pickup(shears);
    I.interact({ locked: true, x: 0, y: 0 });
    const once = I.items.filter((item) => item.type === 'wool').length;
    I.interact({ locked: true, x: 0, y: 0 });
    return { afterEmpty, state: sheep.sheared, once, afterSecond: I.items.filter((item) => item.type === 'wool').length, fibresHidden: sheep.fleece.children.every((child) => !child.visible) };
  });
  assert.deepEqual(sheared, { afterEmpty: 0, state: true, once: 1, afterSecond: 1, fibresHidden: true });

  const woolClick = await page.evaluate(() => {
    const I = lab.interactions, held = I.held;
    I.scene.attach(held.root); held.held = false; I.held = null;
    const wool = I.items.find((item) => item.type === 'wool');
    const p = wool.root.getWorldPosition(new lab.THREE.Vector3());
    lab.teleport(p.x, p.z + 2, p.x, p.z);
    lab.view([p.x, p.y + 1.2, p.z + 2.2], [p.x, p.y, p.z]);
    lab.step();
    const projected = p.clone().project(lab.camera);
    return { x: (projected.x + 1) * innerWidth / 2, y: (1 - projected.y) * innerHeight / 2 };
  });
  await page.mouse.click(woolClick.x, woolClick.y);
  await page.evaluate(() => lab.step());
  assert.equal(await page.evaluate(() => lab.interactions.held?.type), 'wool');

  const restricted = await page.evaluate(() => {
    const I = lab.interactions, held = I.held, can = I.items.find((item) => item.type === 'wateringCan');
    I.scene.attach(held.root); held.held = false; I.held = null;
    I.pickup(can);
    const sheep = I.targets.find((target) => target.type === 'sheep');
    const p = sheep.root.getWorldPosition(new lab.THREE.Vector3());
    lab.teleport(p.x, p.z + 2.2, p.x, p.z);
    lab.view([p.x, p.y + 1.3, p.z + 2.5], [p.x, p.y, p.z]);
    lab.step();
    const before = I.items.filter((item) => item.type === 'wool').length;
    I.interact({ locked: true, x: 0, y: 0 });
    return { held: I.held?.type, before, after: I.items.filter((item) => item.type === 'wool').length, sheepWatered: !!sheep.watered };
  });
  assert.deepEqual(restricted, { held: 'wateringCan', before: 1, after: 1, sheepWatered: false });

  const watered = await page.evaluate(() => {
    const I = lab.interactions, tree = I.targets.find((target) => target.type === 'tree');
    const p = tree.root.getWorldPosition(new lab.THREE.Vector3());
    lab.teleport(p.x, p.z + 2.3, p.x, p.z);
    lab.view([p.x, p.y + 1.6, p.z + 2.7], [p.x, p.y, p.z]);
    lab.step();
    I.setRay({ locked: true, x: 0, y: 0 });
    const raw = I.raycaster.intersectObject(tree.root, true);
    const aimed = I.firstTarget();
    I.interact({ locked: true, x: 0, y: 0 });
    lab.step(1 / 30, 2);
    return {
      state: tree.watered, visible: tree.wet.visible, effects: I.effects.length,
      aimed: aimed?.target.type ?? null, distance: aimed?.hit.point.distanceTo(I.feet) ?? null,
      rawHits: raw.length, rawDistance: raw[0]?.point.distanceTo(I.feet) ?? null,
      feet: I.feet.toArray(), target: p.toArray(), camera: lab.camera.position.toArray(),
      direction: lab.camera.getWorldDirection(new lab.THREE.Vector3()).toArray(),
    };
  });
  assert(watered.state && watered.visible && watered.effects > 0, JSON.stringify(watered));

  if (screenshot) await page.screenshot({ path: screenshot });
  await page.evaluate(() => { lab.post.render = () => {}; });

  await page.evaluate(() => { lab.view(); lab.teleport(lab.world.start.x, lab.world.start.z, lab.world.start.x, lab.world.start.z - 2); });
  const start = await page.evaluate(() => lab.player.feet.toArray());
  await page.keyboard.down('KeyW');
  await page.keyboard.down('ShiftLeft');
  await page.evaluate(() => lab.step(1 / 60, 90));
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.up('KeyW');
  const sprint = await page.evaluate(() => ({ feet: lab.player.feet.toArray(), speed: lab.player.speed }));
  assert(Math.hypot(sprint.feet[0] - start[0], sprint.feet[2] - start[2]) > 1);

  await page.keyboard.press('Space');
  const jump = await page.evaluate(() => {
    let airborne = false, peak = lab.player.feet.y;
    for (let i = 0; i < 90; i++) { lab.step(1 / 60); airborne ||= !lab.player.grounded; peak = Math.max(peak, lab.player.feet.y); }
    return { airborne, peak, finalGrounded: lab.player.grounded };
  });
  assert(jump.airborne && jump.finalGrounded);

  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ initial, placed, sheared, restricted, watered, sprint, jump, consoleErrors: errors }, null, 2));
} finally {
  await browser.close();
}
