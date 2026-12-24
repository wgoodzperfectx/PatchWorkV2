// 他给羊剪毛：走近一只还没剪过的羊，按 E。羊的动静和世界上别的东西一样，按定格动画的节拍走——
// 蹦一下、转过身看他、身子瘦下去；剪下的羊毛球一团团抛起来，落进他手里，右上角记着剪了多少。
import * as THREE from 'three';
import { lump } from './country/nature.js';

const NEAR = 2.0; // 走近到多近才能下剪子（米，水平距离）
const REACH = 0.45; // 伸手的时长（秒）
const HOLD = 0.6; // 剪毛、顺毛的时长
const BACK = 0.4; // 收手的时长

const clamp01 = (t) => Math.min(1, Math.max(0, t));
const smooth = (t) => t * t * (3 - 2 * t); // 0..1 的缓入缓出

export class Shearing {
  /**
   * sheep: 世界里登记过的羊（见 nature.js）；
   * onPrompt(text|null): 底部按 E 的提示；onCount(n): 已经剪下的羊毛数。
   */
  constructor({ sheep = [], scene, man, animator, onPrompt = () => {}, onCount = () => {} }) {
    this.flock = sheep;
    this.scene = scene;
    this.man = man;
    this.anim = animator;
    this.onPrompt = onPrompt;
    this.onCount = onCount;
    this.job = null; // 正在剪的那只羊
    this.tufts = []; // 飞在空中的羊毛球
    this.count = 0;
    this.prompt = null;
  }

  /** 离他最近、还没剪过毛的一只羊，够不着就返回 null。 */
  nearest(player) {
    let best = null, bestD = NEAR;
    for (const s of this.flock) {
      if (s.userData.shorn) continue;
      const d = Math.hypot(s.position.x - player.feet.x, s.position.z - player.feet.z);
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  }

  /** 每帧调用：靠近时提示，按下时开剪，羊毛球自己飞。 */
  update(dt, { player, press, moving }) {
    const near = this.nearest(player);
    // 走开或者正在剪，就不再提示
    this.say(this.job || !near || moving ? null : 'E · shear the sheep');
    if (this.job) this.advance(dt, player, moving);
    else if (near && press && !moving) this.begin(near, player);
    this.fly(dt); // 毛已经剪下的，人走开也不会丢
  }

  say(text) {
    if (text === this.prompt) return;
    this.prompt = text;
    this.onPrompt(text);
  }

  /** 记下要剪的羊，还有该伸哪只手（羊在哪边就用哪只）。 */
  begin(sheep, player) {
    const dx = sheep.position.x - player.feet.x, dz = sheep.position.z - player.feet.z;
    // 他的左手边是 +X：把 (dx, dz) 转到他的身架里，看羊在左还是在右
    const lx = dx * Math.cos(player.yaw) - dz * Math.sin(player.yaw);
    this.job = { sheep, t: 0, side: lx >= 0 ? 'l' : 'r', cut: false, shrink: 0 };
  }

  advance(dt, player, moving) {
    const job = this.job;
    job.t += dt;
    // 还没下剪子就走开：收手，羊没被剪
    if (moving && job.t < REACH) return this.end();
    // 站着时慢慢转过身面对羊，手跟着伸过去
    if (!moving) this.face(player, job.sheep, dt);
    if (!job.cut && job.t >= REACH) this.cut(job, player);
    if (job.cut) this.shrink(job, dt);
    // 手：伸出、按住、收回（一进一出都是缓的）
    const out = smooth(clamp01(job.t / REACH));
    const back = smooth(clamp01((job.t - REACH - HOLD) / BACK));
    this.pose(job, out * (1 - back));
    if (job.t >= REACH + HOLD + BACK) this.end();
  }

  end() { this.job = null; }

  /** 站着不动时，让他缓缓转向羊（不瞬移），羊也一直看着他。 */
  face(player, sheep, dt) {
    const want = Math.atan2(sheep.position.x - player.feet.x, sheep.position.z - player.feet.z);
    player.yaw = player.turnToward(player.yaw, want, 6, dt);
    // 这一帧的动画已经按旧朝向摆好了：把整个人连同骨头一起转过来
    this.man.object.rotation.y = player.yaw;
    this.man.object.updateMatrixWorld(true);
  }

  /** 下剪子：羊蹦一下、转过身看他、绒毛收起来，剪下的羊毛抛出来。 */
  cut(job, player) {
    job.cut = true;
    const s = job.sheep, u = s.userData;
    u.shorn = true;
    u.hop = 4;
    u.turn = Math.atan2(player.feet.x - s.position.x, player.feet.z - s.position.z);
    u.fleece.children.forEach((c) => (c.visible = false)); // 绒毛（fuzz）收起来，像刚剪过
    for (let i = 0; i < 3; i++) this.tuft(s, job.side, i);
  }

  /** 整只羊一点点小下去，像羊毛被剪走了（头、腿一起缩，再把落脚点压回地面，才不像被拆开）。 */
  shrink(job, dt) {
    if (job.shrink >= 1) return;
    job.shrink = Math.min(1, job.shrink + dt * 2.5);
    const s = job.sheep, u = s.userData;
    const k = 1 - 0.2 * smooth(job.shrink);
    s.scale.setScalar(u.k * k);
    u.y = u.baseY + 0.71 * u.k * (1 - k); // 腿短了多少，身子就压低多少
  }

  /**
   * 伸手的姿势：弯腰、低头，把那只手往前下方伸到羊背上。
   * 都绕「他的右手轴」转（-X）：正值把下垂的手臂往前抬，负值让向上的脊背往前倾。
   */
  pose(job, amount) {
    if (amount <= 1e-3) return;
    const b = this.man.bones, o = this.man.object, A = this.anim;
    const right = new THREE.Vector3(-1, 0, 0).applyQuaternion(o.quaternion);
    A.rotateWorld(b.spine_02, right, -0.12 * amount);
    A.rotateWorld(b.spine_03, right, -0.08 * amount);
    A.rotateWorld(b.Head, right, -0.2 * amount);
    A.rotateWorld(b[`upperarm_${job.side}`], right, 0.62 * amount);
    A.rotateWorld(b[`lowerarm_${job.side}`], right, 0.5 * amount);
  }

  /** 一团羊毛：从羊背上抛起来，沿弧线落进他手里。i 让三团错开一点。 */
  tuft(s, side, i) {
    this.wool ??= lump(31.7, 3); // 羊毛球的形状只做一次，三团共用
    const mesh = new THREE.Mesh(this.wool, s.userData.fleece.material);
    mesh.castShadow = true;
    mesh.scale.setScalar(0.09);
    const from = s.position.clone().add(new THREE.Vector3((i - 1) * 0.14, 0.3, 0));
    mesh.position.copy(from);
    this.scene.add(mesh);
    this.tufts.push({ mesh, from, side, t: -0.08 * i, dur: 0.6 });
  }

  /** 羊毛球追着手飞（手一直在动），进到手边才算到手，计数加一。 */
  fly(dt) {
    if (!this.tufts.length) return;
    const hand = new THREE.Vector3();
    for (const f of this.tufts) {
      f.t += dt;
      if (f.t < 0) continue;
      const u = clamp01(f.t / f.dur);
      this.man.bones[`hand_${f.side}`].getWorldPosition(hand);
      f.mesh.position.lerpVectors(f.from, hand, smooth(u));
      f.mesh.position.y += Math.sin(Math.PI * u) * 0.5; // 抛起一点的弧线
      f.mesh.scale.setScalar(0.09 * (1 - 0.45 * u));
      if (u < 1) continue;
      this.scene.remove(f.mesh);
      f.mesh = null;
      this.onCount(++this.count);
    }
    this.tufts = this.tufts.filter((f) => f.mesh);
  }
}
