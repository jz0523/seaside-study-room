import { readFileSync } from "node:fs";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { beforeAll, describe, expect, it } from "vitest";
import { DIMS, LAYOUT, forward, seatById, type Fixture } from "../layout";
import { buildNav } from "../nav/nav";
import { PlayerController, WALK_SPEED } from "../player/controller";
import { RUNTIME_CLIPS, avatarFromScene, type AvatarAssets, type RuntimeClip } from "./assets";
import { createAvatar } from "./avatar";
import { CLIPS, CLIP_NAMES, DRINK_BONES, FADE, SEAT_CLIP_HEIGHT, SEAT_FIT, WALK_CLIP_SPEED, WALK_MIN_SPEED, avatarClip, isClipName, seatPlacement, seatPlacementById, seatWeight, unsmooth, type AvatarDrive, type ClipName } from "./clips";
import { createPlayerAvatar, createPoseStage } from "./player";
import { BONES, type BoneName } from "./rig";
import { POSE_SHOTS } from "../app/shots";

/**
 * 动作片段的门（M3 批次 B）。三部分：
 * 1. avatar.glb 里的动画就是 blender/lib/clips.py 写的那些：名单、长度、关键帧数、线性插值、循环片段首尾相接、片段之间接得上，
 *    以及"三边对比"——清单里 Blender 那边 numpy 算的关节位置（Blender 自己用 frame_set 核对过）= three.js 的 mixer 在同一时刻摆出来的。
 * 2. 状态 → 动作的规则（avatarClip）、座位的摆法、走路不滑步（在 three.js 里按运行时的插值量）。
 * 3. 运行时：交叉淡入的权重和恒为 1、冻结是确定的、玩家的小人跟着真的 PlayerController 走完"走 → 坐 → 起身"并且乱点也回得来。
 */
type V3 = [number, number, number];
type Sample = { t: number; hips: V3; rot: Partial<Record<BoneName, [number, number, number, number]>>; joints: Record<BoneName, V3> | null };
type ClipInfo = { duration: number; loop: boolean; keys: number; keyStep: number; still: number; bones: BoneName[] | null; animatedBones: number; samples: Sample[] };
type Motion = {
  keyFps: number;
  seat: number;
  tableEdge: number;
  table: number;
  walk: { speed: number; period: number; stance: number; stride: number; ball: V3; check: Record<"L" | "R", { speedMin: number; speedMax: number; heightMax: number }> };
  recline: Record<string, { lean: number; hips: V3 }>;
};
type GltfJson = {
  nodes: Array<{ name?: string }>;
  accessors: Array<{ count: number; min?: number[]; max?: number[] }>;
  animations: Array<{ name: string; channels: Array<{ sampler: number; target: { node: number; path: string } }>; samplers: Array<{ input: number; output: number; interpolation?: string }> }>;
};

const url = (file: string) => new URL(`../../public/assets/models/${file}`, import.meta.url);
const buf = readFileSync(url("avatar.glb"));
const json = JSON.parse(new TextDecoder().decode(buf.subarray(20, 20 + new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getUint32(12, true)))) as GltfJson;
const manifest = (JSON.parse(readFileSync(url("avatar.manifest.json"), "utf8")) as { avatar: { clips: Record<ClipName, ClipInfo>; motion: Motion; size: { seatDrop: number; foreArmRadius: number }; bones: Array<{ name: BoneName; at: V3 }> } }).avatar;
const M = manifest.motion;

async function loadGltf() {
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  return await new GLTFLoader().parseAsync(ab, "");
}
let assets: AvatarAssets;
let raw: THREE.AnimationClip[];
beforeAll(async () => {
  const gltf = await loadGltf();
  raw = gltf.animations.map((a) => a.clone());
  assets = avatarFromScene(gltf.scene, gltf.animations);
});

/** 一个小人定在某片段的某时刻，返回每根骨的世界位置（小人在原点、不坐在家具上）。 */
function jointsAt(clip: RuntimeClip, t: number): { at: Record<BoneName, THREE.Vector3>; avatar: ReturnType<typeof createAvatar> } {
  const avatar = createAvatar(assets);
  avatar.still(clip, t);
  avatar.group.updateMatrixWorld(true);
  const at = {} as Record<BoneName, THREE.Vector3>;
  for (const b of BONES) at[b] = avatar.rig.bones[b].getWorldPosition(new THREE.Vector3());
  return { at, avatar };
}
const maxGap = (a: Record<BoneName, THREE.Vector3>, b: Record<BoneName, THREE.Vector3>) => Math.max(...BONES.map((k) => a[k].distanceTo(b[k])));

describe("avatar.glb: the animation clips are the ones blender/lib/clips.py wrote", () => {
  it("has exactly the clips of CLIP_NAMES, each as long as the table says (and as the manifest says), looping or not as the table says; the still times are inside the clips", () => {
    expect(json.animations.map((a) => a.name).sort()).toEqual([...CLIP_NAMES].sort());
    expect(Object.keys(manifest.clips).sort()).toEqual([...CLIP_NAMES].sort());
    for (const name of CLIP_NAMES) {
      const info = manifest.clips[name];
      expect(info.duration, name).toBe(CLIPS[name].duration);
      expect(info.loop, name).toBe(CLIPS[name].loop);
      expect(info.still, name).toBe(CLIPS[name].still);
      expect(CLIPS[name].still, name).toBeLessThan(CLIPS[name].duration);
      expect(raw.find((c) => c.name === name)!.duration, name).toBeCloseTo(CLIPS[name].duration, 5);
      expect(isClipName(name)).toBe(true);
    }
    expect(isClipName("dance")).toBe(false);
    expect(M.walk.speed).toBe(WALK_CLIP_SPEED);
    expect(M.walk.period).toBe(CLIPS.walk.duration);
    expect(M.seat).toBe(SEAT_CLIP_HEIGHT);
    expect(manifest.clips.drink.bones).toEqual([...DRINK_BONES]);
  });

  it("keyframes are exported as written, not resampled: linear interpolation, every channel starts at 0, an animated channel has the manifest's key count at the clip's own key step and a still one just two keys; only bones are animated, only the root is translated", () => {
    for (const anim of json.animations) {
      const info = manifest.clips[anim.name as ClipName];
      const bones = new Set<string>();
      let full = 0;
      for (const ch of anim.channels) {
        const s = anim.samplers[ch.sampler]!;
        const input = json.accessors[s.input]!;
        const bone = json.nodes[ch.target.node]!.name!;
        expect(BONES as readonly string[], `${anim.name}: ${bone}`).toContain(bone);
        expect(s.interpolation ?? "LINEAR", `${anim.name}: ${bone}`).toBe("LINEAR");
        expect(input.min![0], `${anim.name}: ${bone} first key`).toBe(0);
        expect([2, info.keys], `${anim.name}: ${bone} key count ${input.count}`).toContain(input.count);
        expect(input.max![0], `${anim.name}: ${bone} last key`).toBeCloseTo(info.duration, 5);
        expect(json.accessors[s.output]!.count).toBe(input.count);
        if (ch.target.path === "translation") expect(bone, anim.name).toBe("hips");
        else expect(ch.target.path, `${anim.name}: ${bone}`).toBe("rotation");
        if (ch.target.path === "rotation") {
          bones.add(bone);
          if (input.count === info.keys) full++;
        }
      }
      expect([...bones].sort(), anim.name).toEqual([...(info.bones ?? BONES)].sort());
      expect(full, `${anim.name}: animated bones`).toBe(info.animatedBones);
      expect(info.keys - 1, anim.name).toBe(Math.round(info.duration / info.keyStep));
    }
    // 关键帧的时间是均匀的（每 keyStep 一个）：取 walk 的一根动的骨看
    const walk = raw.find((c) => c.name === "walk")!;
    const track = walk.tracks.find((t) => t.name === "thighL.quaternion")!;
    expect(track.times.length).toBe(manifest.clips.walk.keys);
    for (let i = 0; i < track.times.length; i++) expect(track.times[i]!).toBeCloseTo((i * CLIPS.walk.duration) / (track.times.length - 1), 5);
    expect(track.getInterpolation()).toBe(THREE.InterpolateLinear);
  });

  it("looping clips close: on every track the last key equals the first", () => {
    for (const clip of raw) {
      if (!CLIPS[clip.name as ClipName].loop) continue;
      for (const t of clip.tracks) {
        const n = t.getValueSize();
        for (let k = 0; k < n; k++) expect(Math.abs(t.values[k]! - t.values[t.values.length - n + k]!), `${clip.name}: ${t.name}`).toBeLessThan(1e-6);
      }
    }
  });

  for (const name of CLIP_NAMES) {
    it(`${name}: at the three sampled times three.js poses the rig as Blender did (every joint within 0.5 mm of the manifest; local rotations equal)`, () => {
      const info = manifest.clips[name];
      expect(info.samples.length).toBeGreaterThanOrEqual(2);
      expect(info.samples.map((s) => s.t)).toContain(0);
      for (const s of info.samples) {
        const { at, avatar } = jointsAt(name, s.t);
        expect(avatar.time(), `${name} at ${s.t}`).toBeCloseTo(s.t, 6);
        for (const [bone, q] of Object.entries(s.rot)) {
          const got = avatar.rig.bones[bone as BoneName].quaternion;
          expect(Math.abs(got.dot(new THREE.Quaternion(...q!))), `${name} at ${s.t}: ${bone}`).toBeGreaterThan(1 - 1e-6);
        }
        if (s.joints) for (const b of BONES) expect(at[b].distanceTo(new THREE.Vector3(...s.joints[b])), `${name} at ${s.t}: ${b}`).toBeLessThan(5e-4);
        else expect(name).toBe("drink"); // 只有上半身轨道的片段没有"整个人"的关节位置
      }
    });
  }

  it("the clips join: sit ends where sitIdle starts, stand starts there and ends where idle starts, sit starts where idle starts", () => {
    const start = (c: ClipName) => jointsAt(c, 0).at;
    const end = (c: ClipName) => jointsAt(c, CLIPS[c].duration).at;
    expect(maxGap(end("sit"), start("sitIdle"))).toBeLessThan(1e-4);
    expect(maxGap(start("stand"), start("sitIdle"))).toBeLessThan(1e-4);
    expect(maxGap(end("stand"), start("idle"))).toBeLessThan(1e-4);
    expect(maxGap(start("sit"), start("idle"))).toBeLessThan(1e-4);
    // 喝水的首尾 = 站姿（片段播完切回 idle 时手臂不跳）
    expect(maxGap(start("drink"), start("idle"))).toBeLessThan(2e-3);
    expect(maxGap(end("drink"), start("idle"))).toBeLessThan(2e-3);
  });

  it("drink is an upper-body clip completed at load time: standing it borrows idle's first frame for the legs, the root and the left arm; drinkSeated borrows sitIdle's", () => {
    expect(raw.find((c) => c.name === "drink")!.tracks.map((t) => t.name).sort()).toEqual(DRINK_BONES.map((b) => `${b}.quaternion`).sort());
    for (const [name, base] of [["drink", "idle"], ["drinkSeated", "sitIdle"]] as const) {
      const clip = assets.clips[name];
      expect(clip.duration).toBeCloseTo(CLIPS.drink.duration, 5);
      expect(clip.tracks.length).toBe(BONES.length + 1);
      const mid = jointsAt(name, CLIPS.drink.still).at;
      const rest = jointsAt(base, 0).at;
      for (const b of ["hips", "thighL", "shinL", "footL", "thighR", "shinR", "footR"] as const) expect(mid[b].distanceTo(rest[b]), `${name}: ${b}`).toBeLessThan(1e-5);
      expect(mid.handR.y, `${name}: the right hand is up`).toBeGreaterThan(rest.handR.y + 0.25);
    }
    expect(RUNTIME_CLIPS.length).toBe(CLIP_NAMES.length + 1);
  });
});

describe("what the poses are for (measured on the rig in three.js)", () => {
  it("seated clips sit on a 0.40 seat: the hip joint is the seat height plus the manifest's seat drop; feet hang clear of the floor", () => {
    for (const name of ["sitIdle", "write"] as const) {
      const { at } = jointsAt(name, CLIPS[name].still);
      expect(at.hips.y, name).toBeCloseTo(SEAT_CLIP_HEIGHT + manifest.size.seatDrop, 3);
      expect(Math.min(at.footL.y, at.footR.y), name).toBeGreaterThan(0.15);
    }
  });

  it("write: through the whole clip both wrists rest on the table top (a forearm's radius above it, within 1.5 cm) and are past the table edge by 3 cm or more; the head is bowed; the right hand moves, the left stays", () => {
    const top = DIMS.tableHeight;
    const r = manifest.size.foreArmRadius;
    let minX = Infinity;
    let maxX = -Infinity;
    const left: THREE.Vector3[] = [];
    for (let i = 0; i <= 48; i++) {
      const { at } = jointsAt("write", (CLIPS.write.duration * i) / 48 - (i === 48 ? 1e-6 : 0));
      for (const h of [at.handL, at.handR]) {
        expect(h.y - top, `wrist height at step ${i}`).toBeGreaterThan(r - 0.002);
        expect(h.y - top, `wrist height at step ${i}`).toBeLessThan(r + 0.015);
        expect(h.z, `wrist past the table edge at step ${i}`).toBeGreaterThan(M.tableEdge + 0.03);
      }
      expect(at.foreArmL.z, "the elbows stay on the near side of the table edge").toBeLessThan(M.tableEdge);
      expect(at.foreArmR.z).toBeLessThan(M.tableEdge);
      minX = Math.min(minX, at.handR.x);
      maxX = Math.max(maxX, at.handR.x);
      left.push(at.handL);
      expect(at.head.z, "the head leans forward of the hips").toBeGreaterThan(at.hips.z + 0.03);
    }
    expect(maxX - minX, "the writing hand travels along the line").toBeGreaterThan(0.03);
    expect(Math.max(...left.map((p) => p.distanceTo(left[0]!))), "the left hand holds the paper").toBeLessThan(0.004);
  });

  it("the table edge the write clip was authored for is where the runtime puts it: every chair seat is 0.40 from its table or counter edge, and SEAT_FIT moves the avatar forward so that the edge is tableEdge ahead of the hips", () => {
    expect(M.table).toBe(DIMS.tableHeight);
    const edges: number[] = [];
    for (const s of LAYOUT.seats) {
      if (s.fixture !== "chair" && s.fixture !== "chairLow") continue;
      const f = forward(s.yaw);
      // 沿座位的朝向往前找最近的桌子 / 台面的边
      const ahead = LAYOUT.obstacles
        .filter((o) => (o.kind === "table" || o.kind === "counter") && o.height === DIMS.tableHeight)
        .map((o) => (Math.abs(f.z) > 0.5 ? (s.pos.x > o.rect.x0 && s.pos.x < o.rect.x1 ? (f.z > 0 ? o.rect.z0 - s.pos.z : s.pos.z - o.rect.z1) : Infinity) : Infinity))
        .filter((d) => d > 0);
      const d = Math.min(...ahead);
      edges.push(d);
      expect(d, s.id).toBeCloseTo(0.4, 6);
      expect(seatPlacementById(s.id).clip, s.id).toBe("write");
      expect(d - seatPlacementById(s.id).forward, s.id).toBeCloseTo(M.tableEdge, 6);
    }
    expect(edges.length).toBe(20);
  });

  it("recline: the lounger variant leans back about 55 degrees with straight legs, the sofa variant about 26, the beanbag variant keeps the knees up and bent; hands rest on the belly in all three", () => {
    const lean = (name: ClipName) => {
      const { at } = jointsAt(name, CLIPS[name].still);
      return { at, deg: THREE.MathUtils.radToDeg(Math.atan2(at.hips.z - at.chest.z, at.chest.y - at.hips.y)) };
    };
    const [lounger, sofa, bean] = [lean("recline"), lean("reclineSofa"), lean("reclineBean")];
    expect(lounger.deg).toBeGreaterThan(48);
    expect(lounger.deg).toBeLessThan(60);
    expect(sofa.deg).toBeGreaterThan(20);
    expect(sofa.deg).toBeLessThan(32);
    expect(bean.deg).toBeGreaterThan(26);
    expect(bean.deg).toBeLessThan(40);
    for (const r of [lounger, sofa]) {
      expect(r.at.footL.z - r.at.hips.z, "legs stretched forward").toBeGreaterThan(0.38);
      expect(Math.abs(r.at.footL.y - r.at.thighL.y), "legs about level").toBeLessThan(0.05);
    }
    expect(bean.at.shinL.y - bean.at.thighL.y, "knees above the hips").toBeGreaterThan(0.05);
    expect(bean.at.footL.y, "shins hang over the lip").toBeLessThan(bean.at.shinL.y - 0.08);
    for (const r of [lounger, sofa, bean]) {
      expect(Math.abs(r.at.handL.x)).toBeLessThan(0.17);
      expect(Math.abs(r.at.handR.x)).toBeLessThan(0.17);
      expect(r.at.handL.distanceTo(r.at.spine)).toBeLessThan(0.27);
    }
  });

  it("walk does not slide: with the mixer's own interpolation between keys, the ball of the stance foot moves backward at the clip's design speed (within 4 %) and stays on the floor (within 3 mm), for both feet", () => {
    const W = M.walk;
    const ball = new THREE.Vector3(...W.ball);
    const avatar = createAvatar(assets);
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const readings: Record<string, { min: number; max: number; lift: number }> = {};
    for (const [side, offset] of [["L", 0], ["R", 0.5]] as const) {
      const pts: Array<{ t: number; z: number; y: number }> = [];
      const n = 48;
      for (let i = 0; i <= n; i++) {
        const t = (offset + (W.stance * i) / n) * W.period;
        avatar.still("walk", Math.min(t, W.period - 1e-9));
        avatar.group.updateMatrixWorld(true);
        const foot = avatar.rig.bones[`foot${side}`];
        const at = ball.clone().applyQuaternion(foot.getWorldQuaternion(q)).add(foot.getWorldPosition(p));
        pts.push({ t, z: at.z, y: at.y });
      }
      const speeds: number[] = [];
      // 速度按 1 / 60 s 的窗口量（一帧里脚相对地面走了多少）
      const win = Math.round(n / (W.stance * W.period * 60));
      for (let i = 0; i + win <= n; i++) speeds.push((pts[i]!.z - pts[i + win]!.z) / (pts[i + win]!.t - pts[i]!.t));
      readings[side] = { min: Math.min(...speeds), max: Math.max(...speeds), lift: Math.max(...pts.map((a) => Math.abs(a.y))) };
      expect(readings[side]!.min, `${side}: slowest`).toBeGreaterThan(W.speed * 0.96);
      expect(readings[side]!.max, `${side}: fastest`).toBeLessThan(W.speed * 1.04);
      expect(readings[side]!.lift, `${side}: off the floor`).toBeLessThan(0.003);
      expect(pts[0]!.z - pts[n]!.z, `${side}: stance travel`).toBeCloseTo(W.stride, 2);
    }
    expect(W.stride).toBeCloseTo(W.speed * W.stance * W.period, 6);
    // 读数留在测试输出里（报告用）
    console.info("walk stance readings (m/s, m):", JSON.stringify(readings), "play rate at the player's speed:", (WALK_SPEED / WALK_CLIP_SPEED).toFixed(3));
  });
});

describe("state to clip (avatarClip), a pure function of the current state", () => {
  const d = (over: Partial<AvatarDrive>): AvatarDrive => ({ phase: "free", seatId: null, moving: false, speed: 0, sit: 0, ...over });

  it("standing still is idle; moving is walk at speed / 1.6 (the player's 2.2 m/s plays it 1.375 times faster), clamped to 0.5-2; creeping along a wall below the threshold is idle", () => {
    expect(avatarClip(d({}))).toEqual({ clip: "idle", rate: 1, at: null });
    expect(avatarClip(d({ phase: "path", moving: true, speed: WALK_SPEED }))).toEqual({ clip: "walk", rate: WALK_SPEED / WALK_CLIP_SPEED, at: null });
    expect(WALK_SPEED / WALK_CLIP_SPEED).toBeCloseTo(1.375, 6);
    expect(avatarClip(d({ moving: true, speed: 0.4 })).rate).toBe(0.5);
    expect(avatarClip(d({ moving: true, speed: 9 })).rate).toBe(2);
    expect(avatarClip(d({ moving: true, speed: WALK_MIN_SPEED / 2 })).clip).toBe("idle");
    expect(avatarClip(d({ moving: false, speed: 2 })).clip).toBe("idle");
  });

  it("sitting scrubs sit and standing scrubs stand by the controller's progress (undoing its smoothstep), from the first frame to the last, monotonically", () => {
    const smooth = (t: number) => t * t * (3 - 2 * t);
    for (let i = 0; i <= 20; i++) expect(unsmooth(smooth(i / 20))).toBeCloseTo(i / 20, 9);
    expect(unsmooth(-1)).toBeCloseTo(0, 12);
    expect(unsmooth(-1)).toBeGreaterThanOrEqual(0);
    expect(unsmooth(2)).toBeCloseTo(1, 12);
    let last = -1;
    for (let i = 0; i <= 20; i++) {
      const c = avatarClip(d({ phase: "sitting", seatId: "win-1", sit: smooth(i / 20) }));
      expect(c.clip).toBe("sit");
      expect(c.at!).toBeCloseTo((i / 20) * CLIPS.sit.duration, 9);
      expect(c.at!).toBeGreaterThan(last);
      last = c.at!;
    }
    last = -1;
    for (let i = 0; i <= 20; i++) {
      const c = avatarClip(d({ phase: "standing", seatId: "win-1", sit: 1 - smooth(i / 20) }));
      expect(c.clip).toBe("stand");
      expect(c.at!).toBeCloseTo((i / 20) * CLIPS.stand.duration, 9);
      expect(c.at!).toBeGreaterThan(last);
      last = c.at!;
    }
  });

  it("seated plays the seat's own loop: chairs at a table or the window counter write, bar stools sit idle, sofas and armchairs lean back with the legs out, beanbags nest, loungers recline", () => {
    const want: Record<Fixture, ClipName> = { chair: "write", chairLow: "write", armchair: "reclineSofa", stool: "sitIdle", sofa: "reclineSofa", bean: "reclineBean", lounger: "recline" };
    const seen = new Set<Fixture>();
    for (const s of LAYOUT.seats) {
      expect(avatarClip(d({ phase: "seated", seatId: s.id, sit: 1 })), s.id).toEqual({ clip: want[s.fixture], rate: 1, at: null });
      expect(CLIPS[want[s.fixture]].loop).toBe(true);
      seen.add(s.fixture);
    }
    expect([...seen].sort()).toEqual(Object.keys(SEAT_FIT).sort());
  });

  it("writes into the object it is given (called every frame: no allocation) and never returns a time outside the clip", () => {
    const out = { clip: "idle" as ClipName, rate: 1, at: null as number | null };
    expect(avatarClip(d({ phase: "sitting", seatId: "win-1", sit: 0.5 }), out)).toBe(out);
    expect(out.clip).toBe("sit");
    expect(avatarClip(d({}), out)).toEqual({ clip: "idle", rate: 1, at: null });
    for (const sit of [-0.2, 0, 0.3, 1, 1.4]) {
      const a = avatarClip(d({ phase: "sitting", seatId: "win-1", sit }));
      expect(a.at!).toBeGreaterThanOrEqual(0);
      expect(a.at!).toBeLessThanOrEqual(CLIPS.sit.duration + 1e-9);
    }
  });

  it("seat placement: the offset is the seat's own height minus the clip's 0.40 (plus the beanbag's lift); sofa B gets the extra 0.1 forward that sofa A's seat points already have; the offset fades in with the hop of the sit clip and out with the stand clip", () => {
    expect(seatPlacement(seatById("stool-1")).y).toBeCloseTo(0.22, 9);
    expect(seatPlacement(seatById("lounger-1")).y).toBeCloseTo(-0.1, 9);
    expect(seatPlacement(seatById("bean-1")).y).toBeCloseTo(0.25 - 0.4 + SEAT_FIT.bean.lift, 9);
    expect(seatPlacement(seatById("tblA-n-1"))).toEqual({ clip: "write", forward: SEAT_FIT.chair.forward, y: 0 });
    // 两张沙发：小人的髋到沙发靠背那一侧的边一样远
    const back = (id: string, obstacle: string) => {
      const s = seatById(id);
      const r = LAYOUT.obstacles.find((o) => o.id === obstacle)!.rect;
      const f = forward(s.yaw);
      const hip = { x: s.pos.x + f.x * seatPlacementById(id).forward, z: s.pos.z + f.z * seatPlacementById(id).forward };
      return Math.abs(f.z) > 0.5 ? hip.z - r.z0 : hip.x - r.x0;
    };
    expect(back("sofaA-1", "sofa-a")).toBeCloseTo(back("sofaB-1", "sofa-b"), 6);
    expect(seatPlacementById("sofaA-1")).toBe(seatPlacementById("sofaA-1")); // 预先算好的同一个对象
    expect(() => seatPlacementById("nope")).toThrow(/unknown seat/);
    expect(seatWeight("free", 0)).toBe(0);
    expect(seatWeight("path", 0)).toBe(0);
    expect(seatWeight("seated", 1)).toBe(1);
    expect(seatWeight("sitting", 0)).toBe(0);
    expect(seatWeight("sitting", 1)).toBe(1);
    expect(seatWeight("standing", 1)).toBe(1);
    expect(seatWeight("standing", 0)).toBe(0);
    let last = 0;
    for (let i = 0; i <= 20; i++) {
      const w = seatWeight("sitting", i / 20);
      expect(w).toBeGreaterThanOrEqual(last);
      last = w;
    }
  });
});

describe("runtime: the mixer behind createAvatar", () => {
  const sumWeights = (a: ReturnType<typeof createAvatar>) => RUNTIME_CLIPS.reduce((s, c) => s + a.weightOf(c), 0);

  it("cross-fades over FADE seconds with weights that always sum to 1: half-way through the old and the new clip share the pose, at the end only the new one is left", () => {
    const a = createAvatar(assets);
    expect(a.clip()).toBeNull();
    a.play("idle");
    a.update(0);
    expect(a.weightOf("idle")).toBe(1); // 第一个片段直接到位
    expect(a.weightOf("walk")).toBe(0);
    a.play("walk", { rate: 1.375 });
    a.update(FADE / 2);
    expect(a.weightOf("walk")).toBeCloseTo(0.5, 6);
    expect(a.weightOf("idle")).toBeCloseTo(0.5, 6);
    expect(sumWeights(a)).toBeCloseTo(1, 9);
    a.update(FADE / 2 + 1e-6);
    expect(a.weightOf("walk")).toBe(1);
    expect(a.weightOf("idle")).toBe(0);
    expect(a.clip()).toBe("walk");
  });

  it("switching again in the middle of a fade (and again, and again) keeps the weights the mixer uses summing to 1, so the bind pose never leaks in", () => {
    const a = createAvatar(assets);
    const order: RuntimeClip[] = ["idle", "walk", "sit", "write", "stand", "walk", "idle", "recline", "drink", "reclineBean", "sitIdle", "idle"];
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let i = 0; i < 400; i++) {
      const clip = order[Math.floor(rnd() * order.length)]!;
      a.play(clip, clip === "sit" || clip === "stand" ? { at: rnd() * 0.6 } : {});
      a.update(rnd() * 0.05); // 比淡入时间短得多：每次都在半截上换
      // weightOf 读的是 mixer 这一帧实际用的权重：和不到 1 的话，差的那一份 three 会拿绑定姿势（A-pose）补上
      expect(sumWeights(a), `step ${i}`).toBeCloseTo(1, 6);
      expect(a.weightOf(clip), `step ${i}: the clip just asked for is fading in`).toBeGreaterThan(0);
      for (const b of BONES) expect(Number.isFinite(a.rig.bones[b].quaternion.x)).toBe(true);
    }
  });

  it("scrubbed clips stay where they are put; a one-shot clip that plays through holds its last frame and can be restarted", () => {
    const a = createAvatar(assets);
    a.play("sit", { at: 0.35 });
    for (let i = 0; i < 10; i++) a.update(0.05);
    expect(a.time()).toBe(0.35);
    a.play("sit", { at: 99 });
    a.update(0.016);
    expect(a.time()).toBeCloseTo(CLIPS.sit.duration, 6);
    a.play("drink");
    for (let i = 0; i < 200; i++) a.update(0.02);
    expect(a.time()).toBeCloseTo(CLIPS.drink.duration, 6);
    const held = a.rig.bones.upperArmR.quaternion.clone();
    a.update(1);
    expect(a.rig.bones.upperArmR.quaternion.toArray()).toEqual(held.toArray());
    a.play("drink", { restart: true });
    a.update(0.5);
    expect(a.time()).toBeCloseTo(0.5, 6);
    // 循环片段：走 → 站 → 又走，接着原来的相位播（没淡出完的不从头来）
    a.play("walk");
    a.update(0.3);
    const phase = a.time();
    a.play("idle");
    a.update(0.05);
    a.play("walk");
    a.update(0.01);
    expect(a.time()).toBeGreaterThan(phase);
  });

  it("still() is deterministic: whatever was playing before, the same clip at the same time gives the same bone matrices (frame hashes depend on it), and updating afterwards with dt 0 changes nothing", () => {
    const fresh = createAvatar(assets);
    fresh.still("idle");
    fresh.group.updateMatrixWorld(true);
    const busy = createAvatar(assets);
    busy.play("walk");
    for (let i = 0; i < 37; i++) busy.update(0.013);
    busy.play("write");
    busy.update(0.07);
    busy.still("idle");
    busy.group.updateMatrixWorld(true);
    expect(fresh.time()).toBe(CLIPS.idle.still);
    for (const b of BONES) expect(busy.rig.bones[b].matrixWorld.elements, b).toEqual(fresh.rig.bones[b].matrixWorld.elements);
    const before = busy.rig.bones.handL.matrixWorld.clone();
    busy.update(0);
    busy.group.updateMatrixWorld(true);
    expect(busy.rig.bones.handL.matrixWorld.elements).toEqual(before.elements);
    expect(busy.weightOf("idle")).toBe(1);
  });
});

describe("the player's avatar follows the real PlayerController", () => {
  const nav = buildNav(LAYOUT);
  const DT = 1 / 60;
  const make = () => {
    const player = new PlayerController(nav, LAYOUT);
    const avatar = createPlayerAvatar(assets);
    const tick = (n = 1) => {
      for (let i = 0; i < n; i++) {
        player.update(DT);
        avatar.update(player.state, 0, true, DT);
      }
    };
    avatar.update(player.state, 0, true, 0);
    return { player, avatar, tick };
  };
  const until = (t: ReturnType<typeof make>, done: () => boolean, max = 3000) => {
    const clips: string[] = [];
    for (let i = 0; i < max && !done(); i++) {
      t.tick();
      const c = t.avatar.info().clip!;
      if (clips.at(-1) !== c) clips.push(c);
    }
    return clips;
  };

  it("idle at the spawn; walking a path plays walk; arriving plays idle again; the group stands on the floor at the player's position and yaw", () => {
    const t = make();
    expect(t.avatar.real).toBe(true);
    expect(t.avatar.info().clip).toBe("idle");
    expect(t.player.walkTo({ x: 7, z: 7.2 })).toBe(true);
    t.tick(20);
    expect(t.avatar.info().clip).toBe("walk");
    expect(until(t, () => t.player.state.phase === "free")).toEqual(["walk", "idle"]);
    expect(t.avatar.group.position.x).toBeCloseTo(t.player.state.pos.x, 9);
    expect(t.avatar.group.position.y).toBe(0);
    expect(t.avatar.group.rotation.y).toBe(t.player.state.yaw);
  });

  it("sitting at a long-table seat goes walk > sit > write, the avatar ends up 0.16 m in front of the seat point at floor level; standing goes stand > idle and puts it back", () => {
    const t = make();
    const seat = seatById("tblA-n-2");
    expect(t.player.sitAt(seat.id)).toBe(true);
    expect(until(t, () => t.player.state.phase === "seated")).toEqual(["walk", "sit", "write"]);
    const figure = t.avatar.group.getObjectByName("avatar.figure")!;
    expect(t.avatar.group.position.x).toBeCloseTo(seat.pos.x, 9);
    expect(t.avatar.group.position.z).toBeCloseTo(seat.pos.z, 9);
    expect(figure.position.z).toBeCloseTo(SEAT_FIT.chair.forward, 9);
    expect(figure.position.y).toBe(0);
    expect(t.avatar.group.getObjectByName("avatar.contact")!.visible).toBe(false);
    t.tick(30);
    expect(t.avatar.info().clip).toBe("write");
    expect(t.player.stand()).toBe(true);
    expect(until(t, () => t.player.state.phase === "free")).toEqual(["stand", "idle"]);
    expect(figure.position.z).toBe(0);
    expect(t.avatar.group.getObjectByName("avatar.contact")!.visible).toBe(true);
  });

  it("a lounger ends in recline 0.1 m lower, a bar stool in sitIdle 0.22 m higher, a beanbag in reclineBean, a sofa in reclineSofa", () => {
    for (const [id, clip, y] of [["lounger-2", "recline", -0.1], ["stool-2", "sitIdle", 0.22], ["bean-1", "reclineBean", -0.09], ["sofaA-1", "reclineSofa", -0.02]] as const) {
      const t = make();
      expect(t.player.sitAt(id), id).toBe(true);
      const seen = until(t, () => t.player.state.phase === "seated");
      expect(seen.at(-1), id).toBe(clip);
      expect(seen, id).toContain("sit");
      expect(t.avatar.group.getObjectByName("avatar.figure")!.position.y, id).toBeCloseTo(y, 9);
    }
  });

  it("cannot get stuck: 6000 frames of random clicks, seat picks, stand requests and key presses always leave the clip the pure function names for the current phase, with weights summing to 1; when the input stops the avatar settles in idle or in the seat's loop", () => {
    const t = make();
    let seed = 99;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const seats = LAYOUT.seats;
    for (let i = 0; i < 6000; i++) {
      const r = rnd();
      if (r < 0.02) t.player.walkTo({ x: 1 + rnd() * 21, z: 1 + rnd() * 8 });
      else if (r < 0.04) t.player.sitAt(seats[Math.floor(rnd() * seats.length)]!.id);
      else if (r < 0.07) t.player.stand();
      else if (r < 0.09) t.player.setMoveInput(rnd() * 2 - 1, rnd() * 2 - 1);
      else if (r < 0.11) t.player.setMoveInput(0, 0);
      t.tick();
      const s = t.player.state;
      const clip = t.avatar.info().clip!;
      if (s.phase === "sitting") expect(clip, `frame ${i}`).toBe("sit");
      else if (s.phase === "standing") expect(clip, `frame ${i}`).toBe("stand");
      else if (s.phase === "seated") expect(clip, `frame ${i}`).toBe(seatPlacementById(s.seatId!).clip);
      else expect(["idle", "walk"], `frame ${i}`).toContain(clip);
      expect(Number.isFinite(t.avatar.info().time)).toBe(true);
    }
    t.player.setMoveInput(0, 0);
    until(t, () => t.player.state.phase === "free" || t.player.state.phase === "seated");
    t.tick(30);
    const s = t.player.state;
    expect(t.avatar.info().clip).toBe(s.phase === "seated" ? seatPlacementById(s.seatId!).clip : "idle");
  });

  it("freeze() pins the animation to the still frame of the current state's clip, the same after any history; ?pose= forces a clip; without assets the player is the placeholder", () => {
    const a = make();
    const b = make();
    b.player.walkTo({ x: 6, z: 7 });
    b.tick(45);
    b.player.setMoveInput(0, 0);
    until(b, () => b.player.state.phase === "free");
    b.tick(17);
    // 两个玩家站在不同的地方；动画的时刻相同
    a.avatar.freeze(a.player.state, 0, true);
    b.avatar.freeze(b.player.state, 0, true);
    expect(a.avatar.info()).toMatchObject({ clip: "idle", time: CLIPS.idle.still });
    expect(b.avatar.info()).toMatchObject({ clip: "idle", time: CLIPS.idle.still });
    const bone = (x: typeof a, n: BoneName) => (x.avatar.group.getObjectByName(n) as THREE.Bone).quaternion.toArray();
    for (const n of BONES) expect(bone(b, n), n).toEqual(bone(a, n));
    a.avatar.freeze(a.player.state, 0, false);
    expect(a.avatar.group.visible).toBe(false);
    // 坐着时冻结在那个座位片段的代表帧
    a.player.sitAt("win-4");
    until(a, () => a.player.state.phase === "seated");
    a.avatar.freeze(a.player.state, 0, true);
    expect(a.avatar.info()).toMatchObject({ clip: "write", time: CLIPS.write.still });

    const forced = createPlayerAvatar(assets, { pose: "drink" });
    const p = new PlayerController(nav, LAYOUT);
    forced.update(p.state, 0, true, 0);
    for (let i = 0; i < 60; i++) forced.update(p.state, 0, true, DT);
    expect(forced.info().clip).toBe("drink");
    for (let i = 0; i < 200; i++) forced.update(p.state, 0, true, DT); // 播完停半秒，再来一遍
    expect(forced.info().time).toBeLessThan(CLIPS.drink.duration);
    forced.freeze(p.state, 0, true);
    expect(forced.info()).toMatchObject({ clip: "drink", time: CLIPS.drink.still });

    const fallback = createPlayerAvatar(null);
    expect(fallback.real).toBe(false);
    fallback.update(p.state, DIMS.eyeStand, true, DT);
    expect(fallback.group.position.x).toBe(p.state.pos.x);
    expect(fallback.info()).toEqual({ real: false, clip: null, time: 0, look: null, spec: null, cup: false, drinking: false });
    fallback.freeze(p.state, DIMS.eyeStand, false);
    expect(fallback.group.visible).toBe(false);
  });

  it("drink() at the tea counter plays drink once with the cup, then goes back to idle; walking away stops it (M4 batch D)", () => {
    const t = make();
    t.tick(5);
    t.avatar.drink();
    t.tick(1);
    expect(t.avatar.info()).toMatchObject({ clip: "drink", cup: true, drinking: true });
    t.tick(Math.ceil(CLIPS.drink.duration / DT) + 30);
    expect(t.avatar.info()).toMatchObject({ clip: "idle", drinking: false, cup: false });
    t.avatar.drink();
    t.tick(10);
    t.player.setMoveInput(0, 1);
    t.tick(10);
    expect(t.avatar.info().drinking).toBe(false);
    expect(t.avatar.info().clip).toBe("walk");
  });
});

describe("the avatar-pose shots", () => {
  it("cover every kind of seat with the clip the player would get there, plus a standing drink and two walk frames; seated figures are placed by the same table as the player", () => {
    const seen = new Set<Fixture>();
    const stage = createPoseStage(assets);
    for (const [name, shot] of Object.entries(POSE_SHOTS)) {
      stage.show(shot.figures);
      const visible = stage.group.children.filter((c) => c.visible);
      expect(visible.length, name).toBe(shot.figures.length);
      shot.figures.forEach((f, i) => {
        expect(CLIPS[f.clip], `${name}: ${f.clip}`).toBeDefined();
        if (!("seatId" in f)) return;
        const seat = seatById(f.seatId);
        seen.add(seat.fixture);
        const fit = seatPlacementById(f.seatId);
        expect(f.clip, `${name}: ${f.seatId}`).toBe(fit.clip);
        expect(visible[i]!.position.x).toBe(seat.pos.x);
        expect(visible[i]!.rotation.y).toBe(seat.yaw);
        expect(visible[i]!.getObjectByName("avatar.figure")!.position.toArray()).toEqual([0, fit.y, fit.forward]);
      });
    }
    expect([...seen].sort()).toEqual(Object.keys(SEAT_FIT).sort());
    stage.show(null);
    expect(stage.group.children.filter((c) => c.visible).length).toBe(0);
    const clips = Object.values(POSE_SHOTS).flatMap((s) => s.figures.map((f) => f.clip));
    expect(clips).toContain("drink");
    expect(clips.filter((c) => c === "walk").length).toBe(2);
  });
});
