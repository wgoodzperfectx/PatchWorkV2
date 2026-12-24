// Build first, then: node tools/pigs-check.mjs [--preview]. CHROME names an installed Chromium.
// Exercises the actual game, then checks ten minutes of wandering without rendering every pose.
import assert from 'node:assert/strict';
import { createReadStream, existsSync, statSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { guard } from './no-pointer-lock.mjs';
import * as making from '../src/making/land.js';
import * as country from '../src/country/land.js';

guard(chromium);
const here = resolve(fileURLToPath(import.meta.url), '..', '..'), root = join(here, 'dist');
const output = join(here, 'shots/pigs/walk-straight-preview');
const preview = process.argv.includes('--preview');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.glb': 'model/gltf-binary' };
const server = createServer((req, res) => {
  let file = normalize(join(root, decodeURIComponent(new URL(req.url, 'http://local').pathname)));
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!file.startsWith(root) || !existsSync(file)) return void res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true, args: ['--mute-audio', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--enable-gpu'] });
try {
  for (const scene of ['making', 'country']) {
    const page = await browser.newPage({ viewport: { width: 1024, height: 640 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/?capture&nopad${scene === 'country' ? '&scene=country' : ''}`);
    await page.waitForFunction(() => window.lab?.ready, null, { timeout: 90000 });
    if (preview && scene === 'making') {
      mkdirSync(join(output, 'frames'), { recursive: true });
      await page.evaluate(() => {
        const L = window.lab;
        L.teleport(-3, 12, -4, 6);
        L.view([3.6, 3.4, 18.3], [2.1, 1.8, 11.6]);
        L.step(1 / 60, 120);
      });
      for (let frame = 0; frame < 80; frame++) {
        await page.evaluate(() => window.lab.step(1 / 60, 6));
        await page.screenshot({ path: join(output, 'frames', `${String(frame).padStart(3, '0')}.png`) });
        if (frame % 20 === 0) console.log(`preview ${frame}/80`);
      }
      await page.screenshot({ path: join(output, 'walking.png') });
      console.log('preview saved');
      // Restart so the behavioural checks below always use the same initial state.
      await page.reload();
      await page.waitForFunction(() => window.lab?.ready, null, { timeout: 90000 });
    }
    const report = await page.evaluate(() => {
      const L = window.lab, pigs = L.world.pigs;
      const expect = (value, message) => { if (!value) throw new Error(message); };
      expect(pigs.length === 2, 'exactly two pigs');
      expect(pigs.every((p) => !L.shearing.flock.includes(p)), 'pigs are not registered for shearing');
      L.setInput(() => ({ move: { x: 0, y: 0 }, look: { x: 0, y: 0 }, zoom: 0, device: 'keyboard' }));
      L.step(1 / 60, 240);
      const stats = pigs.map((pig) => ({
        walked: 0, paused: 0, lifted: new Set(), contactError: 0, jointError: 0, rootError: 0, straightError: 0,
        colliderError: 0, plantedDrift: 0, previous: [], route: [],
        torsoVertices: pig.userData.torso.geometry.attributes.position.array.slice(),
        torsoMatrix: pig.userData.torso.matrix.clone(),
        torsoMaterial: pig.userData.torso.material,
        torsoShader: pig.userData.torso.material.onBeforeCompile,
      }));
      for (let frame = 100; frame <= 7300; frame++) {
        L.world.step(frame);
        L.player.world.step();
        for (let i = 0; i < pigs.length; i++) {
          const pig = pigs[i], u = pig.userData, s = stats[i], hit = u.collider.physicsCollider.translation();
          if (u.motion.walking) s.walked++; else s.paused++;
          s.colliderError = Math.max(s.colliderError, Math.hypot(hit.x - pig.position.x, hit.y - pig.position.y - u.collider.h / 2, hit.z - pig.position.z));
          pig.updateMatrixWorld(true);
          expect(u.torso.matrix.equals(s.torsoMatrix), 'torso keeps its shape and scale while walking');
          expect(u.torso.material === s.torsoMaterial && u.torso.material.onBeforeCompile === s.torsoShader && !u.torso.customDepthMaterial, 'torso has no walking deformation shader');
          for (let j = 0; j < 4; j++) {
            const foot = u.feet[j], limb = u.limbs[j], p = limb.hoof.getWorldPosition(new L.THREE.Vector3());
            s.contactError = Math.max(s.contactError, p.distanceTo(foot.world));
            const ankle = foot.local.clone(); ankle.y += limb.ankleHeight;
            pig.localToWorld(ankle);
            s.jointError = Math.max(s.jointError, limb.tip.getWorldPosition(new L.THREE.Vector3()).distanceTo(ankle));
            s.rootError = Math.max(s.rootError, limb.root.position.distanceTo(limb.hip));
            const axis = new L.THREE.Vector3(0, -1, 0).applyQuaternion(limb.root.quaternion);
            const direction = foot.local.clone().add(new L.THREE.Vector3(0, limb.ankleHeight, 0)).sub(limb.hip).normalize();
            s.straightError = Math.max(s.straightError, axis.distanceTo(direction));
            if (foot.lift > 0.02) s.lifted.add(j);
            const previous = s.previous[j];
            if (previous && !previous.swing && !foot.swinging) s.plantedDrift = Math.max(s.plantedDrift, foot.world.distanceTo(previous.at));
            s.previous[j] = { at: foot.world.clone(), swing: foot.swinging };
            expect(limb.root.quaternion.toArray().every(Number.isFinite) && Number.isFinite(limb.length), 'finite leg pose');
            expect(limb.root.scale.equals(new L.THREE.Vector3(1, 1, 1)) && limb.shaft.scale.x === 1 && limb.shaft.scale.z === 1, 'straight legs retain their width');
            expect(!limb.upper && !limb.lower, 'legs contain no bending knee');
          }
          if (frame % 6 === 0) s.route.push([pig.position.x, pig.position.z]);
        }
      }
      return pigs.map((pig, i) => {
        const u = pig.userData, s = stats[i];
        expect(s.walked > 500 && s.paused > 100, 'alternates walking and resting');
        expect(u.motion.distance > 25, 'visits multiple map locations');
        expect(s.lifted.size === 4, 'each of the four feet steps');
        expect(s.contactError < 0.0001, 'hooves follow the planted feet');
        expect(s.jointError < 0.0001, 'leg joints remain connected to their hooves');
        expect(s.rootError < 0.0001, 'leg roots remain fixed inside the body');
        expect(s.straightError < 0.0001, 'legs stay straight from root to hoof throughout the walk');
        expect(u.torso.geometry.attributes.position.array.every((v, j) => v === s.torsoVertices[j]), 'body vertices never change during walking');
        expect(s.colliderError < 0.0001, 'physics follows the moving pig');
        expect(s.plantedDrift < 0.0001, 'planted feet do not slide');
        const collar = pig.getObjectByName('pig-scarf-full-collar');
        expect(!!collar, 'complete scarf retained');
        return { pig: pig.name, metres: u.motion.distance, walked: s.walked, paused: s.paused, torsoDeformation: 0, contactError: s.contactError, jointError: s.jointError, rootError: s.rootError, straightError: s.straightError, colliderError: s.colliderError, plantedDrift: s.plantedDrift, route: s.route };
      });
    });
    const land = scene === 'making' ? making : country;
    for (const pig of report) {
      for (const [x, z] of pig.route) {
        assert(land.onQuilt(x, z), `${scene}: remains on quilt`);
        assert(land.toRiver(x, z) >= 2.24, `${scene}: avoids river`);
        if (scene === 'making') assert(!making.unsewn(x, z), 'avoids the unfinished corner');
      }
      delete pig.route;
    }
    assert.deepEqual(errors, [], `${scene}: no runtime or shader errors`);
    console.log(JSON.stringify({ scene, status: 'passed', pigs: report }));
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
