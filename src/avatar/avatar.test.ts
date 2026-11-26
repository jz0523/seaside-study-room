import { readFileSync } from "node:fs";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { beforeAll, describe, expect, it } from "vitest";
import { outlineMaterial } from "../env/outline";
import { SLOTS } from "../env/palette";
import { AVATAR_BASE, DIMS } from "../layout";
import { BEND_NAMES, type BendName } from "../world/lineup";
import { AVATAR_BODY, AVATAR_OUTLINE, avatarFromScene, triangleRegions, type AvatarAssets } from "./assets";
import { createAvatar, createAvatarFigure } from "./avatar";
import { CLIP_NAMES } from "./clips";
import { ACCESSORIES, HAIR_STYLES } from "./looks";
import { DEFAULT_LOOK, FIXED_TONES, regionTone, type AvatarLook } from "./material";
import { OUTLINED_REGIONS, REGIONS, REGION_SLOT, TONE_REGIONS, regionIndex } from "./regions";
import { BONES, BONE_PARENT, applyPose, rigOf, type BoneName, type Pose } from "./rig";

/**
 * 角色资产的门（M3 批次 A）：读磁盘上的 public/assets/models/avatar.glb 和 avatar.manifest.json（npm run assets:avatar 生成）。
 * furniture.glb 的门在 world/assets.test.ts；这里只管小人：文件、骨骼、蒙皮权重、顶点色分区、身高 / 原点 / 朝向、计划 A4 的可达性，
 * 以及"three.js 里摆出来的姿势 = Blender 里摆出来的"（骨架和蒙皮导出对了才会相等）。
 */
type V3 = [number, number, number];
type Bend = Pose & { joints: Record<BoneName, V3>; box: { min: V3; max: V3 }; check: Record<string, number> };
type Manifest = {
  min: V3;
  max: V3;
  triangles: number;
  vertices: number;
  head: { y0: number; y1: number };
  regions: string[];
  bones: Array<{ name: BoneName; parent: BoneName | null; at: V3 }>;
  size: { headHeight: number; headWidth: number; shoulderWidth: number; armLength: number; upperArm: number; handLength: number; legLength: number; crotchHeight: number; legGapMin: number; neckWidth: number; neckHeight: number; foreArmRadius: number; seatDrop: number; mouth: V3; footLength: number };
  bends: Record<BendName, Bend>;
};
type GltfJson = {
  nodes: Array<{ name?: string; mesh?: number; skin?: number; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }>;
  meshes: Array<{ name?: string; primitives: Array<{ attributes: Record<string, number>; indices: number; material?: number }> }>;
  accessors: Array<{ count: number; type: string; componentType: number; normalized?: boolean }>;
  skins?: Array<{ joints: number[] }>;
  materials?: unknown[];
  animations?: unknown[];
  images?: unknown[];
  textures?: unknown[];
};

const MAX_BYTES = 600 * 1024;
const MAX_TRIANGLES = 5000;

function glbJson(buf: Uint8Array): GltfJson {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("not a GLB");
  const len = dv.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(buf.subarray(20, 20 + len))) as GltfJson;
}

const url = (file: string) => new URL(`../../public/assets/models/${file}`, import.meta.url);
const read = (file: string) => readFileSync(url(file));
const readText = (file: string) => readFileSync(url(file), "utf8");
const buf = read("avatar.glb");
const json = glbJson(buf);
const manifest = (JSON.parse(readText("avatar.manifest.json")) as { avatar: Manifest }).avatar;
const at = Object.fromEntries(manifest.bones.map((b) => [b.name, new THREE.Vector3(...b.at)])) as Record<BoneName, THREE.Vector3>;

/** 每个测试自己解析一份（摆姿势会改骨头）。 */
async function loadGltf() {
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  return await new GLTFLoader().parseAsync(ab, "");
}
async function load(): Promise<THREE.Group> {
  return (await loadGltf()).scene;
}
const bodyOf = (root: THREE.Object3D): THREE.SkinnedMesh => {
  let m: THREE.SkinnedMesh | null = null;
  root.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh && o.name === AVATAR_BODY) m = o;
  });
  if (!m) throw new Error("no body");
  return m;
};

describe("avatar.glb: the file", () => {
  it(`is at most ${MAX_BYTES / 1024} KB with its ten animation clips (batch B; their content is checked in clips.test.ts), has no images or textures; furniture.glb no longer carries the avatar candidates or the hair`, () => {
    expect(buf.byteLength).toBeLessThanOrEqual(MAX_BYTES);
    expect(json.images ?? []).toEqual([]);
    expect(json.textures ?? []).toEqual([]);
    expect((json.animations ?? []).length).toBe(CLIP_NAMES.length);
    const furniture = glbJson(read("furniture.glb"));
    expect(furniture.nodes.filter((n) => /^(avatar|hair)/.test(n.name ?? "")).map((n) => n.name)).toEqual([]);
    expect(read("furniture.glb").byteLength).toBeLessThan(1_300_000);
    const fm = JSON.parse(readText("furniture.manifest.json")) as Record<string, unknown>;
    expect(Object.keys(fm).filter((k) => /^(avatar|hair)/.test(k))).toEqual([]);
  });

  it("the body is one mesh with one primitive and one material: position, normal, colour, four joints and four weights per vertex; at most 5 000 triangles (the manifest agrees). The other meshes are the wear of batch C (six hair styles, their under-the-beanie variants, three accessories, the cup; wear.test.ts): static, not skinned, position and normal only, materials named wear.<region>", () => {
    const meshNodes = json.nodes.filter((n) => n.mesh !== undefined);
    const bodyNode = meshNodes.find((n) => n.name === AVATAR_BODY)!;
    const bodyMesh = json.meshes[bodyNode.mesh!]!;
    expect(bodyMesh.primitives.length).toBe(1);
    const p = bodyMesh.primitives[0]!;
    expect(Object.keys(p.attributes).sort()).toEqual(["COLOR_0", "JOINTS_0", "NORMAL", "POSITION", "WEIGHTS_0"]);
    const triangles = json.accessors[p.indices]!.count / 3;
    expect(triangles).toBeLessThanOrEqual(MAX_TRIANGLES);
    expect(triangles).toBe(manifest.triangles);
    const names = (json.materials ?? []).map((m) => (m as { name: string }).name);
    expect(names.filter((n) => !n.startsWith("wear."))).toEqual(["avatar.body"]);
    expect(names[p.material!]).toBe("avatar.body");
    for (const n of names) if (n.startsWith("wear.")) expect((TONE_REGIONS as readonly string[]).includes(n.slice(5)), n).toBe(true);
    const wearNodes = [...HAIR_STYLES.flatMap((_, i) => [`hair_${i}`, `hair_${i}_cap`]), ...ACCESSORIES.map((a) => `acc_${a}`), "prop_cup"];
    expect(meshNodes.map((n) => n.name).sort()).toEqual([AVATAR_BODY, ...wearNodes].sort());
    expect(meshNodes.filter((n) => n.skin !== undefined).map((n) => n.name)).toEqual([AVATAR_BODY]);
    for (const n of meshNodes) {
      if (n.name === AVATAR_BODY) continue;
      expect(n.translation ?? [0, 0, 0], n.name).toEqual([0, 0, 0]);
      for (const q of json.meshes[n.mesh!]!.primitives) {
        expect(Object.keys(q.attributes).sort(), n.name).toEqual(["NORMAL", "POSITION"]);
        expect(names[q.material!]!.startsWith("wear."), n.name).toBe(true);
      }
    }
  });

  it("has the 17 bones of the rig, parented as BONE_PARENT says, under one root node; no joint and no other node carries a rotation or a scale (every rest orientation is the identity), and the mesh node has no transform", () => {
    expect(json.skins!.length).toBe(1);
    const joints = json.skins![0]!.joints;
    expect(joints.map((i) => json.nodes[i]!.name).sort()).toEqual([...BONES].sort());
    expect(BONES.length).toBe(17);
    const parentOf = new Map<number, number>();
    json.nodes.forEach((n, i) => (n.children ?? []).forEach((c) => parentOf.set(c, i)));
    for (const j of joints) {
      const name = json.nodes[j]!.name as BoneName;
      const parent = json.nodes[parentOf.get(j)!]!.name;
      expect(parent, name).toBe(BONE_PARENT[name] ?? "avatar");
    }
    for (const n of json.nodes) {
      if (n.rotation) for (const [k, v] of [0, 0, 0, 1].entries()) expect(Math.abs(n.rotation[k]!) - v, `${n.name} rotation`).toBeLessThan(1e-6);
      if (n.scale) for (const v of n.scale) expect(v, `${n.name} scale`).toBeCloseTo(1, 6);
    }
    const mesh = json.nodes.find((n) => n.name === AVATAR_BODY)!;
    expect(mesh.translation ?? [0, 0, 0]).toEqual([0, 0, 0]);
    expect(manifest.bones.map((b) => [b.name, b.parent])).toEqual(BONES.map((b) => [b, BONE_PARENT[b]]));
  });
});

describe("avatar.glb parsed by GLTFLoader", () => {
  let root: THREE.Group;
  let body: THREE.SkinnedMesh;
  beforeAll(async () => {
    root = await load();
    root.updateMatrixWorld(true);
    body = bodyOf(root);
  });

  it("the bones stand where the manifest says (the size table in blender/build_avatar.py), upright: world rotation identity, so a bone's local quaternion is a rotation about the model's own axes", () => {
    const rig = rigOf(root);
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    for (const name of BONES) {
      expect(rig.bones[name].getWorldPosition(p).distanceTo(at[name]), name).toBeLessThan(1e-4);
      expect(Math.abs(rig.bones[name].getWorldQuaternion(q).w), name).toBeGreaterThan(1 - 1e-9);
    }
    expect(body.skeleton.bones.length).toBe(17);
    // 左右对称；L 在 +X
    for (const b of ["upperArm", "foreArm", "hand", "thigh", "shin", "foot"] as const) {
      const [l, r] = [at[`${b}L`], at[`${b}R`]];
      expect(l.x).toBeGreaterThan(0.05);
      expect(l.x + r.x).toBeCloseTo(0, 5);
      expect(l.y).toBeCloseTo(r.y, 5);
      expect(l.z).toBeCloseTo(r.z, 5);
    }
  });

  it(`is ${DIMS.avatarHeight} m tall (crown within 5 mm), three heads (head ${AVATAR_BASE.headHeight} m ± 3 cm), stands on y = 0 with the origin between the shoes, and faces +Z (toes and face on the +Z side)`, () => {
    const pos = body.geometry.getAttribute("position");
    const regions = vertexRegions(body.geometry);
    const box = new THREE.Box3().setFromBufferAttribute(pos as THREE.BufferAttribute);
    expect(Math.abs(box.max.y - DIMS.avatarHeight)).toBeLessThanOrEqual(0.005);
    expect(Math.abs(box.min.y)).toBeLessThanOrEqual(0.002);
    expect(Math.abs(box.max.y - manifest.max[1])).toBeLessThan(1e-4);
    expect(Math.abs(manifest.head.y1 - manifest.head.y0 - AVATAR_BASE.headHeight)).toBeLessThanOrEqual(0.03);
    expect(DIMS.avatarHeight / AVATAR_BASE.headHeight).toBeCloseTo(3.0, 1);
    const shoes = boxOf(pos, regions, REGIONS.indexOf("shoes"));
    expect(Math.abs(shoes.min.y)).toBeLessThanOrEqual(0.002);
    expect(shoes.max.y).toBeLessThan(0.13);
    expect(Math.abs((shoes.min.x + shoes.max.x) / 2)).toBeLessThanOrEqual(0.005);
    expect(shoes.min.z).toBeLessThan(-0.03);
    expect(shoes.max.z).toBeGreaterThan(-shoes.min.z); // 脚尖朝 +Z
    const head = manifest.head;
    for (const r of ["ink", "blush", "shine"] as const) {
      const b = boxOf(pos, regions, REGIONS.indexOf(r));
      expect(b.min.z, `${r} is on the front of the head`).toBeGreaterThan(0.1);
      expect(b.max.y, `${r} is in the lower half of the head`).toBeLessThan((head.y0 + head.y1) / 2 + 0.02);
      expect(b.min.y, `${r} is above the chin`).toBeGreaterThan(head.y0 + 0.05);
    }
    // A-pose：手在肩膀以下、两手相距 0.7–1.0 m
    expect(at.handL.y).toBeLessThan(at.upperArmL.y - 0.15);
    expect(box.max.x - box.min.x).toBeGreaterThan(0.7);
    expect(box.max.x - box.min.x).toBeLessThan(1.0);
  });

  it("vertex colours survive the export: R is a region code at its cell centre (floor(R * 8) in 0..6), G and B are 0, and the three corners of every triangle carry the same region - no blended colour across a boundary", () => {
    const color = body.geometry.getAttribute("color");
    const seen = new Set<number>();
    for (let i = 0; i < color.count; i++) {
      const r = color.getX(i);
      const k = regionIndex(r);
      expect(k, `vertex ${i}: R ${r}`).toBeGreaterThanOrEqual(0);
      expect(Math.abs(r * 8 - (k + 0.5)), `vertex ${i}: R ${r} is at the centre of cell ${k}`).toBeLessThan(0.01);
      expect(color.getY(i)).toBe(0);
      expect(color.getZ(i)).toBe(0);
      seen.add(k);
    }
    expect([...seen].sort()).toEqual(REGIONS.map((_, i) => i));
    expect(manifest.regions).toEqual([...REGIONS]);
    const tri = triangleRegions(body.geometry); // 三个顶点不一致会抛错
    expect(tri.length).toBe(manifest.triangles);
    for (const r of REGIONS) expect(typeof REGION_SLOT[r]).toBe("string");
    expect(regionIndex(0.99)).toBe(-1); // 第 8 格不是区域
    expect(regionIndex(0.126)).toBe(-1); // 两格之间的值（插值出来的）不认
  });

  it("the regions are where clothes are: shoes at the bottom, trousers from the cuff to the hem, the top above the hem and below the chin, bare forearms and hands", () => {
    const pos = body.geometry.getAttribute("position");
    const regions = vertexRegions(body.geometry);
    const [top, bottom, shoes] = (["top", "bottom", "shoes"] as const).map((r) => boxOf(pos, regions, REGIONS.indexOf(r)));
    expect(shoes!.max.y).toBeLessThan(bottom!.min.y + 0.02);
    expect(bottom!.min.y).toBeLessThan(0.13);
    expect(bottom!.max.y).toBeLessThan(top!.min.y + 0.03); // 衣摆压着裤腰
    expect(top!.max.y).toBeLessThan(manifest.head.y0);
    expect(top!.max.x - top!.min.x, "sleeves end above the elbow").toBeLessThan(2 * at.foreArmL.x + 0.02);
    // 手（handL 权重 > 0.9 的顶点）全是皮肤
    const w = boneWeights(body, "handL");
    for (let i = 0; i < pos.count; i++) if (w[i]! > 0.9) expect(regions[i]).toBe(REGIONS.indexOf("skin"));
  });

  it("skin weights: every vertex has weights that sum to 1 on valid bones; the face patches follow the head completely; each bone owns vertices and they sit around its segment; the two legs and the two arms do not share weight", () => {
    const g = body.geometry;
    const [si, sw] = [g.getAttribute("skinIndex"), g.getAttribute("skinWeight")];
    const regions = vertexRegions(g);
    const names = body.skeleton.bones.map((b) => b.name as BoneName);
    const head = names.indexOf("head");
    for (let i = 0; i < si.count; i++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const w = sw.getComponent(i, k);
        expect(w).toBeGreaterThanOrEqual(0);
        if (w > 0) expect(si.getComponent(i, k)).toBeLessThan(17);
        sum += w;
        if (regions[i]! >= 4 && w > 0) expect(si.getComponent(i, k), `face vertex ${i}`).toBe(head);
      }
      expect(Math.abs(sum - 1), `vertex ${i}`).toBeLessThan(1e-4);
    }
    const pos = g.getAttribute("position");
    const W = Object.fromEntries(BONES.map((b) => [b, boneWeights(body, b)])) as Record<BoneName, Float32Array>;
    for (const b of BONES) expect(W[b].some((w) => w > 0.9), `${b} owns some vertices outright`).toBe(true);
    for (let i = 0; i < pos.count; i++) {
      const [x, y] = [pos.getX(i), pos.getY(i)];
      const [legL, legR] = [W.thighL[i]! + W.shinL[i]! + W.footL[i]!, W.thighR[i]! + W.shinR[i]! + W.footR[i]!];
      const [armL, armR] = [W.upperArmL[i]! + W.foreArmL[i]! + W.handL[i]!, W.upperArmR[i]! + W.foreArmR[i]! + W.handR[i]!];
      // 两腿不串权重：过了中线 2 cm 就完全不归对面那条腿
      if (x > 0.02) expect(legR, `vertex ${i} at x ${x}`).toBeLessThan(1e-6);
      if (x < -0.02) expect(legL, `vertex ${i} at x ${x}`).toBeLessThan(1e-6);
      expect(Math.min(armL, armR)).toBeLessThan(1e-6);
      // 衣摆以上不归腿；膝盖以下不归躯干
      if (y > at.hips.y + 0.04) expect(legL + legR, `vertex ${i} at y ${y}`).toBeLessThan(0.02);
      if (y < at.shinL.y) expect(W.hips[i]! + W.spine[i]!).toBeLessThan(1e-6);
      if (y > manifest.head.y0 + 0.12) expect(W.head[i]!).toBeGreaterThan(0.99);
    }
  });

  it("joints blend over a few centimetres, not on a single edge: around the elbow and the knee there are vertices at several different weights between 0.1 and 0.9, on both sides of the joint", () => {
    const pos = body.geometry.getAttribute("position");
    for (const [upper, lower, joint] of [["upperArmL", "foreArmL", at.foreArmL], ["thighL", "shinL", at.shinL], ["upperArmR", "foreArmR", at.foreArmR], ["thighR", "shinR", at.shinR]] as const) {
      const [wu, wl] = [boneWeights(body, upper), boneWeights(body, lower)];
      const steps = new Set<number>();
      let near = 0;
      const p = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        if (p.fromBufferAttribute(pos, i).distanceTo(joint) > 0.1) continue;
        near++;
        if (wu[i]! > 0.1 && wl[i]! > 0.1) steps.add(Math.round(wl[i]! * 10));
      }
      expect(near, `${lower}: vertices within 10 cm of the joint`).toBeGreaterThanOrEqual(40);
      expect(steps.size, `${lower}: distinct blend levels`).toBeGreaterThanOrEqual(5);
    }
  });
});

describe("reach (plan A4): computed from the bone lengths, not judged from pictures", () => {
  const S = manifest.size;
  const d = (a: THREE.Vector3, b: THREE.Vector3) => a.distanceTo(b);
  const mouth = new THREE.Vector3(...S.mouth);

  it("the manifest's lengths are the skeleton's: arm = shoulder to wrist, upper arm = shoulder to elbow, leg = hip joint to the floor; the mouth is on the front of the face", () => {
    expect(d(at.upperArmL, at.handL)).toBeCloseTo(S.armLength, 3);
    expect(d(at.upperArmL, at.foreArmL)).toBeCloseTo(S.upperArm, 3);
    expect(at.thighL.y).toBeCloseTo(S.legLength, 3);
    expect(mouth.z).toBeGreaterThan(0.15);
    expect(mouth.y).toBeGreaterThan(manifest.head.y0 + 0.05);
    expect(Math.abs(mouth.x)).toBeLessThan(0.005);
  });

  it("a hand reaches the mouth: shoulder to wrist plus the hand is at least the shoulder-to-mouth distance plus 2 cm", () => {
    const reach = S.armLength + S.handLength;
    const need = d(at.upperArmR, mouth) + 0.02;
    expect(reach).toBeGreaterThanOrEqual(need);
    expect(S.armLength / 0.27, "the arm is about 10-20 % longer than candidate B's 0.27 m").toBeGreaterThanOrEqual(1.1);
  });

  it(`seated on a ${DIMS.seatHeight} m seat at a ${DIMS.tableHeight} m table: the shoulders are at least 10 cm above the table, and the hanging elbow is within 6 cm of the table top (the forearm can lie on it without the shoulder shrugging or the body leaning)`, () => {
    const shoulder = DIMS.seatHeight + S.seatDrop + (at.upperArmL.y - at.hips.y);
    const elbow = shoulder - S.upperArm;
    expect(shoulder).toBeGreaterThanOrEqual(DIMS.tableHeight + 0.1);
    expect(elbow - S.foreArmRadius, "the underside of the hanging elbow is not above the table").toBeLessThanOrEqual(DIMS.tableHeight + 0.02);
    expect(elbow, "nor far below it").toBeGreaterThanOrEqual(DIMS.tableHeight - 0.06);
    expect(S.seatDrop, "the hip joint sits a thigh's radius above the seat").toBeGreaterThan(0.06);
    expect(S.seatDrop).toBeLessThan(0.11);
  });

  it("a hand reaches a point 12 cm in front of the face (measured at the mouth, the part of the face farthest forward of the shoulder line): shoulder to wrist plus the hand covers the distance from the shoulder to that point", () => {
    const point = mouth.clone().add(new THREE.Vector3(0, 0, 0.12));
    expect(d(at.upperArmR, point)).toBeLessThanOrEqual(S.armLength + S.handLength);
    // 手心（手腕外半个手）够得到脸前 6 cm：举着杯子或书时手心的位置
    expect(d(at.upperArmR, mouth.clone().add(new THREE.Vector3(0, 0, 0.06)))).toBeLessThanOrEqual(S.armLength + S.handLength / 2);
  });

  it("sitting down is not climbing up: the crotch is at least as high as the seat; the legs are apart by 2.5 cm or more from below the crotch to the ankle; the neck is about 30 % of the head's width and tall enough to show", () => {
    expect(S.crotchHeight).toBeGreaterThanOrEqual(DIMS.seatHeight);
    expect(S.legGapMin).toBeGreaterThanOrEqual(0.025);
    const skull = AVATAR_BASE.headHeight; // 头是略扁的圆：不算耳朵，头宽 = 头高
    expect(S.neckWidth / skull).toBeGreaterThanOrEqual(0.28);
    expect(S.neckWidth / skull).toBeLessThanOrEqual(0.36);
    expect(S.neckHeight).toBeGreaterThanOrEqual(0.04);
  });
});

describe("the five bend poses (plan A4): three.js poses the exported rig exactly as Blender did", () => {
  it("has the five poses of the lineup, each a set of unit quaternions on known bones", () => {
    expect(Object.keys(manifest.bends)).toEqual([...BEND_NAMES]);
    for (const name of BEND_NAMES) {
      for (const [bone, q] of Object.entries(manifest.bends[name].rot)) {
        expect(BONES as readonly string[], `${name}: ${bone}`).toContain(bone);
        expect(Math.hypot(...q!), `${name}: ${bone}`).toBeCloseTo(1, 4);
      }
    }
  });

  for (const name of BEND_NAMES) {
    it(`${name}: every joint lands within 0.5 mm of where Blender's armature put it, and the skinned mesh fills the same bounding box (within 1 mm)`, async () => {
      const root = await load();
      const body = bodyOf(root);
      const rig = rigOf(root);
      const bend = manifest.bends[name];
      applyPose(rig, bend);
      root.updateMatrixWorld(true);
      const p = new THREE.Vector3();
      for (const b of BONES) expect(rig.bones[b].getWorldPosition(p).distanceTo(new THREE.Vector3(...bend.joints[b])), `${name}: ${b}`).toBeLessThan(5e-4);
      body.computeBoundingBox(); // 蒙皮网格：按当前骨骼逐顶点算（CPU 上的线性混合蒙皮，和着色器里的是同一个公式）
      const box = body.boundingBox!;
      for (const k of [0, 1, 2]) {
        expect(Math.abs(box.min.getComponent(k) - bend.box.min[k]!), `${name}: box min ${k}`).toBeLessThan(1e-3);
        expect(Math.abs(box.max.getComponent(k) - bend.box.max[k]!), `${name}: box max ${k}`).toBeLessThan(1e-3);
      }
      // 回到绑定姿势
      applyPose(rig, null);
      root.updateMatrixWorld(true);
      for (const b of BONES) expect(rig.bones[b].getWorldPosition(p).distanceTo(at[b]), `${name}: ${b} back at rest`).toBeLessThan(1e-4);
    });
  }

  it("the poses do what they are for (readings taken on the skinned mesh when the asset was built): the chin clears the chest when the head bows 30 degrees, the right hand comes within 4 cm of the mouth without entering the head, the hanging arms do not sink into the body, and the seated figure rests on the seat with its wrists at table height", () => {
    const c = (n: BendName) => manifest.bends[n].check;
    expect(c("bow").chinToChestGap).toBeGreaterThan(0.01);
    expect(c("drink").handToMouth).toBeLessThanOrEqual(0.04);
    expect(c("drink").handIntoHead).toBeLessThanOrEqual(0.005);
    expect(c("armsDown").armIntoBody).toBeLessThanOrEqual(0.005);
    const sit = manifest.bends.sit;
    expect(sit.joints.hips[1]).toBeCloseTo(DIMS.seatHeight + manifest.size.seatDrop, 3);
    expect(sit.joints.handL[1]).toBeGreaterThan(DIMS.tableHeight);
    expect(sit.joints.handL[1]).toBeLessThan(DIMS.tableHeight + 0.08);
    expect(sit.joints.shinL[1], "knees level with the hips: thighs horizontal").toBeCloseTo(sit.joints.thighL[1], 3);
    expect(sit.joints.footL[1], "feet hang clear of the floor").toBeGreaterThan(0.1);
    // 低头：头的转轴往前下方带着脸走
    const bow = manifest.bends.bow;
    expect(bow.box.max[2]).toBeGreaterThan(manifest.max[2] + 0.03);
  });
});

describe("runtime: avatarFromScene, createAvatar and createAvatarFigure", () => {
  let assets: AvatarAssets;
  beforeAll(async () => {
    const gltf = await loadGltf();
    assets = avatarFromScene(gltf.scene, gltf.animations);
  });

  it("keeps the body as one mesh with one primitive (no material groups): the region code moves into a float attribute aRegion, one value per vertex, equal to the colour's R; the template carries no outline (each avatar gets its own on its own skeleton)", () => {
    const body = bodyOf(assets.template);
    expect(body.geometry.groups).toEqual([]);
    const code = body.geometry.getAttribute("aRegion");
    const color = body.geometry.getAttribute("color");
    expect(code.itemSize).toBe(1);
    expect(code.count).toBe(color.count);
    for (let i = 0; i < code.count; i++) expect(Math.abs(code.getX(i) - color.getX(i))).toBeLessThan(1e-6);
    expect(assets.regionTriangles.length).toBe(REGIONS.length);
    expect(assets.regionTriangles.reduce((a, b) => a + b, 0)).toBe(manifest.triangles);
    for (const n of assets.regionTriangles) expect(n).toBeGreaterThan(0);
    expect(body.castShadow).toBe(false);
    expect(body.receiveShadow).toBe(false);
    expect(assets.template.getObjectByName(AVATAR_OUTLINE)).toBeUndefined();
    // 描边外壳的几何体：只有身体四个区域的三角形（脸上的小片不描边），带蒙皮权重和 outlineNormal
    const lined = OUTLINED_REGIONS.reduce((a, r) => a + assets.regionTriangles[REGIONS.indexOf(r)]!, 0);
    expect(assets.hull.getAttribute("position").count).toBe(lined * 3);
    for (const a of ["outlineNormal", "skinIndex", "skinWeight"]) expect(assets.hull.getAttribute(a).count, a).toBe(lined * 3);
    expect(assets.feet.minX).toBeLessThan(-0.1);
    expect(assets.feet.maxX).toBeGreaterThan(0.1);
    expect(assets.headOrigin.distanceTo(at.head)).toBeLessThan(1e-4);
  });

  it("an avatar is two skinned meshes on ONE skeleton (body with its own material, outline with the shared outline material), a contact patch, and a head mount whose children are placed in model coordinates", () => {
    const a = createAvatar(assets);
    const b = createAvatar(assets);
    const skinned: THREE.SkinnedMesh[] = [];
    a.group.traverse((o) => {
      if (o instanceof THREE.SkinnedMesh) skinned.push(o);
    });
    expect(skinned.map((m) => m.name).sort()).toEqual([AVATAR_BODY, AVATAR_OUTLINE].sort());
    const [body, hull] = [bodyOf(a.group), a.group.getObjectByName(AVATAR_OUTLINE) as THREE.SkinnedMesh];
    expect(hull.skeleton).toBe(body.skeleton);
    expect(hull.material).toBe(outlineMaterial());
    expect(hull.geometry).toBe(assets.hull);
    // 实例之间：几何体共享，骨架和身体材质各有各的
    expect(bodyOf(b.group).geometry).toBe(body.geometry);
    expect(bodyOf(b.group).skeleton).not.toBe(body.skeleton);
    expect(bodyOf(b.group).material).not.toBe(body.material);
    expect(Array.isArray(body.material)).toBe(false);
    expect((body.material as THREE.Material).name).toBe("avatar.body");
    expect(a.group.getObjectByName("avatar.contact")).toBeDefined();
    expect(createAvatar(assets, DEFAULT_LOOK, { contact: false }).group.getObjectByName("avatar.contact")).toBeUndefined();
    // 头上的挂点：放在模型坐标 (0, 1.3, 0) 的东西，绑定姿势下世界位置就是 (0, 1.3, 0)；低头之后跟着头走
    const hat = new THREE.Object3D();
    hat.position.set(0, 1.3, 0);
    a.headMount.add(hat);
    a.group.updateMatrixWorld(true);
    expect(hat.getWorldPosition(new THREE.Vector3()).distanceTo(new THREE.Vector3(0, 1.3, 0))).toBeLessThan(1e-5);
    a.setPose(manifest.bends.bow);
    a.group.updateMatrixWorld(true);
    expect(hat.getWorldPosition(new THREE.Vector3()).z).toBeGreaterThan(0.08);
    expect(a.headMount.parent).toBe(a.rig.bones.head);
  });

  it("the look is a set of colours per avatar: setLook changes this avatar's uniforms only, and the fixed regions (eyes and mouth, eye shine) do not follow it; the body's seven regions come first in the uniform arrays, the wear regions after them", () => {
    const a = createAvatar(assets);
    const b = createAvatar(assets);
    const uniforms = (x: typeof a) => (bodyOf(x.group).material as THREE.Material).userData.avatar.uniforms as { uAvLit: { value: THREE.Color[] }; uAvShade: { value: THREE.Color[] } };
    const hex = (c: THREE.Color) => c.getHex();
    expect(TONE_REGIONS.slice(0, REGIONS.length)).toEqual([...REGIONS]);
    expect(uniforms(a).uAvLit.value.map(hex)).toEqual(TONE_REGIONS.map((r) => regionTone(DEFAULT_LOOK, r).lit));
    expect(uniforms(a).uAvShade.value.map(hex)).toEqual(TONE_REGIONS.map((r) => regionTone(DEFAULT_LOOK, r).shade));
    expect(REGIONS.map((r) => regionTone(DEFAULT_LOOK, r).lit)).toEqual(REGIONS.map((r) => SLOTS[REGION_SLOT[r]].lit)); // 默认外观 = 批次 A 的那组槽位
    const look: AvatarLook = { ...DEFAULT_LOOK, top: { lit: 0x88aacc, shade: 0x6688aa } };
    a.setLook(look);
    expect(a.look()).toBe(look);
    const top = REGIONS.indexOf("top");
    expect(hex(uniforms(a).uAvLit.value[top]!)).toBe(0x88aacc);
    expect(hex(uniforms(a).uAvShade.value[top]!)).toBe(0x6688aa);
    expect(hex(uniforms(b).uAvLit.value[top]!)).toBe(DEFAULT_LOOK.top.lit);
    for (const r of ["ink", "shine"] as const) expect(hex(uniforms(a).uAvLit.value[REGIONS.indexOf(r)]!)).toBe(FIXED_TONES[r].lit);
    expect(hex(uniforms(a).uAvLit.value[REGIONS.indexOf("blush")]!)).toBe(DEFAULT_LOOK.blush.lit); // 腮红跟着肤色走（批次 C：每档肤色带自己的腮红），这里没换肤色
  });

  it("figures pose independently; a standing figure gets a contact patch, a seated one does not", () => {
    const a = createAvatarFigure(assets, manifest.bends.sit, { contact: false });
    const b = createAvatarFigure(assets);
    expect(a.rig.bones.thighL).not.toBe(b.rig.bones.thighL);
    expect(a.rig.bones.thighL.quaternion.w).toBeCloseTo(Math.SQRT1_2, 5);
    expect(b.rig.bones.thighL.quaternion.w).toBe(1);
    expect(bodyOf(a.group).skeleton.bones).toContain(a.rig.bones.thighL);
    expect(a.group.getObjectByName("avatar.contact")).toBeUndefined();
    expect(b.group.getObjectByName("avatar.contact")).toBeDefined();
    b.setPose(manifest.bends.bow);
    expect(b.rig.bones.head.quaternion.w).toBeLessThan(1);
    b.setPose(null);
    expect(b.rig.bones.head.quaternion.w).toBe(1);
  });
});

/** 每个顶点的区域序号。 */
function vertexRegions(g: THREE.BufferGeometry): Int8Array {
  const color = g.getAttribute("color");
  const out = new Int8Array(color.count);
  for (let i = 0; i < color.count; i++) out[i] = regionIndex(color.getX(i));
  return out;
}
function boxOf(pos: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, regions: Int8Array, region: number): THREE.Box3 {
  const b = new THREE.Box3();
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) if (regions[i] === region) b.expandByPoint(p.fromBufferAttribute(pos, i));
  return b;
}
/** 每个顶点归某根骨的权重。 */
function boneWeights(mesh: THREE.SkinnedMesh, bone: BoneName): Float32Array {
  const g = mesh.geometry;
  const [si, sw] = [g.getAttribute("skinIndex"), g.getAttribute("skinWeight")];
  const index = mesh.skeleton.bones.findIndex((b) => b.name === bone);
  const out = new Float32Array(si.count);
  for (let i = 0; i < si.count; i++) for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === index) out[i]! += sw.getComponent(i, k);
  return out;
}
