import { readFileSync } from "node:fs";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { beforeAll, describe, expect, it } from "vitest";
import { outlineMaterial } from "../env/outline";
import { AVATAR_PALETTE } from "../env/palette";
import { DIMS } from "../layout";
import { avatarFromScene, type AvatarAssets } from "./assets";
import { CUP_MESH, WEAR_MESH, WEAR_OUTLINE, createAvatar } from "./avatar";
import { CLIPS, drinkLift } from "./clips";
import { ACCESSORIES, DEFAULT_AVATAR, HAIR_STYLES, LINEUP_LOOKS, type Accessory } from "./looks";
import { TONE_REGIONS, WEAR_REGIONS, regionCode, type ToneRegion } from "./regions";
import { CUP_NODE, accNode, fitHeadphones, hairNode, headphoneScale, wearGeometry, wearKey } from "./wear";

/**
 * 发型、配饰、茶杯的门（M3 批次 C）：读磁盘上的 avatar.glb 和 avatar.manifest.json（npm run assets:avatar 生成；blender/lib/wear.py）。
 * 上半：文件里的东西对不对（面数预算、刘海不挡眼睛、后颈盖住、眼镜对准眼睛、六款剪影各不相同）；
 * 下半：运行时把它们并成一个网格、换装、耳机按发型放大、茶杯只在喝的时候出现。
 */
type V3 = [number, number, number];
type WearManifest = {
  regions: string[];
  hair: Array<{ index: number; name: string; triangles: number; capTriangles: number; min: V3; max: V3; bangsClear: number; poke: Record<string, { body: number; seat: number }> }>;
  acc: { glasses: { triangles: number; lens: { L: V3; R: V3 }; radius: number }; headphones: { triangles: number; ear: V3; x0: number; z0: number; cupRadius: number }; beanie: { triangles: number } };
  fit: { none: [number, number]; hair: Record<string, [number, number]>; beanie: Record<string, [number, number]> };
  eye: { x: number; y: number; rx: number; ry: number; top: number };
  cup: { triangles: number; grip: V3; tilt: number; rim: number; handAt: V3 };
};
const HAIR_TRIS = 900;
const ACC_TRIS = 400;
const CUP_TRIS = 120;
const BANGS_CLEAR = 0.015;

const url = (file: string) => new URL(`../../public/assets/models/${file}`, import.meta.url);
const buf = readFileSync(url("avatar.glb"));
const manifest = (JSON.parse(readFileSync(url("avatar.manifest.json"), "utf8")) as { avatar: { wear: WearManifest; size: { mouth: V3 }; head: { y0: number; y1: number } } }).avatar;
const W = manifest.wear;

let assets: AvatarAssets;
beforeAll(async () => {
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  const gltf = await new GLTFLoader().parseAsync(ab, "");
  assets = avatarFromScene(gltf.scene, gltf.animations);
});

const positions = (g: THREE.BufferGeometry, region?: ToneRegion): THREE.Vector3[] => {
  const p = g.getAttribute("position");
  const r = g.getAttribute("aRegion");
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < p.count; i++) if (!region || Math.abs(r.getX(i) - regionCode(region)) < 1e-6) out.push(new THREE.Vector3().fromBufferAttribute(p, i));
  return out;
};
const tris = (g: THREE.BufferGeometry) => g.index!.count / 3;
const box = (pts: THREE.Vector3[]) => new THREE.Box3().setFromPoints(pts);

describe("wear in avatar.glb: budgets and what each piece is made of", () => {
  it("six hair styles, each with an under-the-beanie variant, three accessories and a cup; every hair <= 900 triangles (the variant smaller than the full style), every accessory <= 400, the cup <= 120; the manifest agrees", () => {
    expect(HAIR_STYLES.length).toBe(6);
    expect(W.hair.map((h) => h.name)).toEqual([...HAIR_STYLES]);
    HAIR_STYLES.forEach((_, i) => {
      const [full, cap] = [assets.wear.triangles[hairNode(i)]!, assets.wear.triangles[hairNode(i, true)]!];
      expect(full, `hair ${i}`).toBeLessThanOrEqual(HAIR_TRIS);
      expect(full, `hair ${i}`).toBeGreaterThan(500); // 不是随手减到没形的
      expect(cap, `hair ${i} under the beanie`).toBeLessThan(full);
      expect([full, cap]).toEqual([W.hair[i]!.triangles, W.hair[i]!.capTriangles]);
      expect(tris(assets.wear.hair[i]!)).toBe(full);
    });
    for (const a of ACCESSORIES) {
      expect(assets.wear.triangles[accNode(a)], a).toBeLessThanOrEqual(ACC_TRIS);
      expect(assets.wear.triangles[accNode(a)], a).toBe(W.acc[a].triangles);
    }
    expect(assets.wear.triangles[CUP_NODE]).toBeLessThanOrEqual(CUP_TRIS);
    expect(Object.keys(assets.wear.triangles).length).toBe(6 * 2 + 3 + 1);
  });

  it("the wear nodes are taken off the template (an avatar clones only the skeleton and the body), and every piece carries position, normal and a region code per vertex from the wear regions", () => {
    for (const name of Object.keys(assets.wear.triangles)) expect(assets.template.getObjectByName(name), name).toBeUndefined();
    expect([...WEAR_REGIONS]).toEqual(["hair", "teal", "cream", "knit", "tea"]);
    expect(W.regions.every((r) => (TONE_REGIONS as readonly string[]).includes(r))).toBe(true);
    const regionsOf = (g: THREE.BufferGeometry) => [...new Set(Array.from(g.getAttribute("aRegion").array as Float32Array).map((c) => TONE_REGIONS[Math.floor(c * 8)]))].sort();
    for (const g of [...assets.wear.hair, ...assets.wear.hairCap, ...Object.values(assets.wear.acc), assets.wear.cup]) {
      expect(Object.keys(g.attributes).sort()).toEqual(["aRegion", "normal", "position"]);
      expect(g.index).not.toBeNull();
    }
    expect(regionsOf(assets.wear.hair[0]!)).toEqual(["hair"]);
    expect(regionsOf(assets.wear.hair[2]!)).toEqual(["hair", "teal"]); // 双马尾的发圈
    expect(regionsOf(assets.wear.hair[3]!)).toEqual(["hair", "teal"]);
    expect(regionsOf(assets.wear.acc.glasses)).toEqual(["ink"]);
    expect(regionsOf(assets.wear.acc.headphones)).toEqual(["cream", "teal"]);
    expect(regionsOf(assets.wear.acc.beanie)).toEqual(["cream", "knit"]);
    expect(regionsOf(assets.wear.cup)).toEqual(["tea", "teal"]);
  });
});

describe("the six hair styles", () => {
  it("no fringe hides the eyes: in the strip in front of the two eyes the hair stays at least 1.5 cm above the top of the eyes (measured on the mesh; the manifest agrees)", () => {
    const e = W.eye;
    HAIR_STYLES.forEach((name, i) => {
      const front = positions(assets.wear.hair[i]!, "hair").filter((p) => Math.abs(p.x) < e.x + e.rx + 0.01 && p.z > 0.12);
      expect(front.length, name).toBeGreaterThan(0);
      const clear = Math.min(...front.map((p) => p.y)) - e.top;
      expect(clear, name).toBeGreaterThanOrEqual(BANGS_CLEAR);
      expect(clear, name).toBeCloseTo(W.hair[i]!.bangsClear, 3);
    });
  });

  it("every style sits on top of the head, covers the back of the skull down to the top half of the neck (no bare crescent under the hairline), and the sides reach the top of the ears or cover them", () => {
    const chin = manifest.head.y0;
    const h = manifest.head.y1 - manifest.head.y0;
    const earTop = W.acc.headphones.ear[1] + 0.092 * 0.47;
    HAIR_STYLES.forEach((name, i) => {
      const pts = positions(assets.wear.hair[i]!, "hair");
      expect(Math.max(...pts.map((p) => p.y)), name).toBeGreaterThan(manifest.head.y1 + 0.01);
      const nape = pts.filter((p) => Math.abs(p.x) < 0.1 && p.z < -0.05);
      expect(Math.min(...nape.map((p) => p.y)), `${name}: nape`).toBeLessThan(chin + 0.16 * h);
      const side = pts.filter((p) => Math.abs(p.x) > 0.2 && Math.abs(p.z + 0.016) < 0.05);
      expect(Math.min(...side.map((p) => p.y)), `${name}: over the ears`).toBeLessThan(earTop + 0.012);
    });
  });

  it("the silhouettes differ: any two styles differ by at least 4 cm in width, in how far down they hang, in how far back they reach or in how high they stand", () => {
    const sig = HAIR_STYLES.map((_, i) => {
      const b = box(positions(assets.wear.hair[i]!));
      return [b.max.x - b.min.x, b.min.y, b.min.z, b.max.y];
    });
    for (let i = 0; i < sig.length; i++)
      for (let j = 0; j < i; j++) {
        const d = Math.max(...sig[i]!.map((v, k) => Math.abs(v - sig[j]![k]!)));
        expect(d, `${HAIR_STYLES[j]} vs ${HAIR_STYLES[i]}`).toBeGreaterThanOrEqual(0.04);
      }
    // 长发到肩、双马尾垂到下巴以下、马尾伸到后脑勺后面、卷发最宽
    const chin = manifest.head.y0;
    expect(sig[5]![1]).toBeLessThan(chin - 0.03);
    expect(sig[2]![1]).toBeLessThan(chin);
    expect(sig[3]![2]).toBeLessThan(Math.min(sig[0]![2]!, sig[1]![2]!) - 0.05);
    expect(sig[2]![0]).toBeGreaterThan(sig[0]![0]! + 0.1);
  });

  it("in the write pose and the two reclined poses no style is pushed more than 2.5 cm into the body or into the backrest (readings taken when the asset was built; the long hair is the deepest)", () => {
    for (const h of W.hair)
      for (const [pose, d] of Object.entries(h.poke)) {
        expect(d.body, `${h.name} ${pose}: into the body`).toBeLessThanOrEqual(0.025);
        expect(d.seat, `${h.name} ${pose}: into the furniture`).toBeLessThanOrEqual(0.025);
      }
    expect(Object.keys(W.hair[0]!.poke).sort()).toEqual(["recline", "reclineSofa", "write"]);
  });
});

describe("the accessories", () => {
  it("glasses: the two rims are centred on the eyes (the eye spacing and height come from the body's size table, within 3 mm), symmetric, in front of the face, ink only", () => {
    const g = W.acc.glasses;
    expect(g.lens.L[0]).toBeCloseTo(W.eye.x, 2);
    expect(g.lens.R[0]).toBeCloseTo(-W.eye.x, 2);
    for (const c of [g.lens.L, g.lens.R]) expect(Math.abs(c[1] - W.eye.y)).toBeLessThan(0.003);
    expect(g.radius).toBeGreaterThan(W.eye.ry + 0.005); // 镜框在眼睛外面一圈
    const b = box(positions(assets.wear.acc.glasses));
    expect(b.min.x + b.max.x).toBeCloseTo(0, 2);
    expect(b.max.z).toBeGreaterThan(g.lens.L[2]); // 镜框在镜片中心的前面一点
    expect(b.max.y).toBeLessThan(W.eye.y + g.radius + 0.012);
  });

  it("headphones: the ear cups sit at the ears and the band clears the bare head; worn over a hair style or the beanie they are scaled out (>= 1) by the factors stored in the GLB, never more than 1.3 x 1.2", () => {
    const hp = assets.wear.headphones;
    expect(hp.ear.toArray()).toEqual(W.acc.headphones.ear);
    const cups = positions(assets.wear.acc.headphones, "cream");
    const cb = box(cups);
    expect((cb.min.y + cb.max.y) / 2).toBeCloseTo(hp.ear.y, 2);
    expect((cb.min.z + cb.max.z) / 2).toBeCloseTo(hp.ear.z, 2);
    expect(box(positions(assets.wear.acc.headphones, "teal")).max.y).toBeGreaterThan(manifest.head.y1);
    expect(hp.none).toEqual([1, 1]);
    for (const list of [hp.hair, hp.beanie]) {
      expect(list.length).toBe(6);
      for (const [sx, sy] of list) {
        expect(sx).toBeGreaterThanOrEqual(1);
        expect(sy).toBeGreaterThanOrEqual(1);
        expect(sx).toBeLessThanOrEqual(1.3);
        expect(sy).toBeLessThanOrEqual(1.2);
      }
    }
    // 放大：x 方向整体乘 sx；耳罩不被拉高，头梁的顶被拉高 sy 倍（从耳朵的高度量）
    const fitted = fitHeadphones(assets.wear.acc.headphones, hp, 1.2, 1.1);
    const [a, b] = [box(positions(assets.wear.acc.headphones)), box(positions(fitted))];
    expect(b.max.x).toBeCloseTo(a.max.x * 1.2, 5);
    expect(b.min.y).toBeCloseTo(a.min.y, 6);
    expect(b.max.y - hp.ear.y).toBeCloseTo((a.max.y - hp.ear.y) * 1.1, 5);
    expect(box(positions(fitted, "cream")).max.y).toBeCloseTo(cb.max.y, 3);
  });

  it("beanie: covers the top of the head above the eyes, with a cream cuff and a pompom; the under-the-beanie hair keeps only what hangs below the brim", () => {
    const knit = box(positions(assets.wear.acc.beanie, "knit"));
    const cream = box(positions(assets.wear.acc.beanie, "cream"));
    expect(knit.max.y).toBeGreaterThan(manifest.head.y1 + 0.02);
    expect(cream.max.y).toBeGreaterThan(knit.max.y); // 绒球在最上面
    // 翻边不压到眼睛：两只眼睛正前方那一条（和刘海同一个取法）里的翻边在眼睛上沿 1.5 cm 以上；后面的帽檐本来就低到后脑勺下半
    const e = W.eye;
    const brimFront = positions(assets.wear.acc.beanie, "cream").filter((p) => Math.abs(p.x) < e.x + e.rx + 0.01 && p.z > 0.12);
    expect(brimFront.length).toBeGreaterThan(0);
    expect(Math.min(...brimFront.map((p) => p.y))).toBeGreaterThan(e.top + BANGS_CLEAR);
    expect(cream.min.y).toBeLessThan(knit.min.y);
    HAIR_STYLES.forEach((name, i) => {
      if (name === "ponytail" || name === "twinTails") return; // 这两款的发束从帽子里穿出来
      const top = Math.max(...positions(assets.wear.hairCap[i]!, "hair").map((p) => p.y));
      expect(top, name).toBeLessThan(knit.max.y - 0.1);
    });
  });
});

describe("runtime: what an avatar wears is one mesh and one outline", () => {
  it("the default avatar wears hair 0: one mesh and one outline hull under the head mount, sharing the avatar's colours; the same wear on two avatars is the same geometry", () => {
    const a = createAvatar(assets);
    const b = createAvatar(assets);
    const mesh = a.headMount.getObjectByName(WEAR_MESH) as THREE.Mesh;
    const hull = a.headMount.getObjectByName(WEAR_OUTLINE) as THREE.Mesh;
    expect(a.headMount.children.map((c) => c.name).sort()).toEqual([WEAR_MESH, WEAR_OUTLINE].sort());
    expect(a.wear()).toEqual({ hair: 0, acc: [] });
    expect(mesh.geometry).toBe(assets.wear.hair[0]);
    expect((b.headMount.getObjectByName(WEAR_MESH) as THREE.Mesh).geometry).toBe(mesh.geometry);
    expect(hull.material).toBe(outlineMaterial());
    expect(hull.geometry.getAttribute("outlineNormal").count).toBe(tris(mesh.geometry) * 3);
    expect(mesh.castShadow || mesh.receiveShadow || hull.castShadow).toBe(false);
    // 材质：挂件的那一份和身体的那一份共用同一组 uniform
    let body: THREE.SkinnedMesh | null = null;
    a.group.traverse((o) => {
      if (o instanceof THREE.SkinnedMesh && o.name === "avatar_body") body = o;
    });
    const mb = (body as unknown as THREE.SkinnedMesh).material as THREE.Material;
    const mw = mesh.material as THREE.Material;
    expect(mw).not.toBe(mb);
    expect(mw.userData.avatar.uniforms).toBe(mb.userData.avatar.uniforms);
    expect(mw.name).toBe("avatar.wear");
  });

  it("dress() changes the hair colour through the shared uniforms and swaps the geometry; however many accessories are worn it is still exactly two meshes on the head (accessories are merged into the hair's batch)", () => {
    const a = createAvatar(assets);
    const countHead = () => {
      let n = 0;
      a.headMount.traverse((o) => {
        if (o instanceof THREE.Mesh) n++;
      });
      return n;
    };
    expect(countHead()).toBe(2);
    const spec = { hair: 3, hairColor: 4, skin: 2, top: 1, bottom: 3, acc: ["glasses", "headphones", "beanie"] as Accessory[] };
    a.dress(spec);
    expect(countHead()).toBe(2);
    expect(a.spec()).toEqual(spec);
    expect(a.wear()).toEqual({ hair: 3, acc: ["glasses", "headphones", "beanie"] });
    const mesh = a.headMount.getObjectByName(WEAR_MESH) as THREE.Mesh;
    const u = (mesh.material as THREE.Material).userData.avatar.uniforms as { uAvLit: { value: THREE.Color[] } };
    expect(u.uAvLit.value[TONE_REGIONS.indexOf("hair")]!.getHex()).toBe(AVATAR_PALETTE.hair[4]!.lit);
    expect(u.uAvLit.value[TONE_REGIONS.indexOf("skin")]!.getHex()).toBe(AVATAR_PALETTE.skin[2]!.lit);
    expect(u.uAvLit.value[TONE_REGIONS.indexOf("blush")]!.getHex()).toBe(AVATAR_PALETTE.skin[2]!.blush.lit);
    // 戴帽：发型换成帽下的那一版；三件配饰全在这一个网格里
    const want = assets.wear.triangles[hairNode(3, true)]! + ACCESSORIES.reduce((n, x) => n + assets.wear.triangles[accNode(x)]!, 0);
    expect(tris(mesh.geometry)).toBe(want);
    // 描边外壳里没有眼镜（它本身就是一道墨线）
    const hull = a.headMount.getObjectByName(WEAR_OUTLINE) as THREE.Mesh;
    expect(hull.geometry.getAttribute("position").count / 3).toBe(want - assets.wear.triangles[accNode("glasses")]!);
    a.dress(DEFAULT_AVATAR);
    expect(mesh.geometry).toBe(assets.wear.hair[0]);
  });

  it("wearGeometry caches by hair + accessories (order and duplicates do not matter), fits the headphones to the hair they are worn over, and refuses an unknown hair style", () => {
    const g1 = wearGeometry(assets.wear, { hair: 4, acc: ["headphones", "glasses"] });
    const g2 = wearGeometry(assets.wear, { hair: 4, acc: ["glasses", "headphones", "glasses"] });
    expect(g2).toBe(g1);
    expect(wearKey({ hair: 4, acc: ["headphones", "glasses"] })).toBe("4|glasses+headphones");
    const [sx] = headphoneScale(assets.wear, { hair: 4, acc: ["headphones"] });
    expect(sx).toBeGreaterThan(1.1); // 卷发蓬：耳罩要往外让
    const cups = box(positions(g1.geometry, "cream"));
    expect(cups.max.x).toBeCloseTo(box(positions(assets.wear.acc.headphones, "cream")).max.x * sx, 4);
    expect(headphoneScale(assets.wear, { hair: 1, acc: ["headphones", "beanie"] })).toBe(assets.wear.headphones.beanie[1]);
    expect(() => wearGeometry(assets.wear, { hair: 6, acc: [] })).toThrow(/no hair style/);
    for (const l of LINEUP_LOOKS) expect(tris(wearGeometry(assets.wear, l).geometry)).toBeGreaterThan(400);
  });

  it("the head anchor for the bubble is the top of the bare head plus the lift, and follows the head when it bows", () => {
    const a = createAvatar(assets);
    a.group.updateMatrixWorld(true);
    const top = a.headTop(0.25);
    expect(top.x).toBeCloseTo(0, 5);
    expect(top.z).toBeCloseTo(0, 5);
    expect(top.y).toBeCloseTo(manifest.head.y1 + 0.25, 3);
    expect(Math.abs(manifest.head.y1 - DIMS.avatarHeight)).toBeLessThan(0.005);
    a.group.position.set(3, 0, 4);
    a.still("write");
    const bowed = a.headTop(0.25);
    expect(bowed.x).toBeCloseTo(3, 1);
    expect(bowed.z - 4).toBeGreaterThan(0.1); // 低头：头顶往前走
    expect(bowed.y).toBeLessThan(top.y);
  });
});

describe("runtime: the tea cup", () => {
  it("is hidden except while drinking; at the drink's still frame it is upright in the world apart from a 20 degree tilt toward the face, its rim within 8 cm of the mouth; turning the avatar turns the cup with it", () => {
    const a = createAvatar(assets);
    const cup = a.handMount.getObjectByName(CUP_MESH) as THREE.Mesh;
    expect(a.handMount.parent).toBe(a.rig.bones.handR);
    expect(cup.visible).toBe(false);
    a.still("idle");
    expect(cup.visible).toBe(false);
    a.still("drink");
    expect(cup.visible).toBe(true);
    expect(drinkLift(CLIPS.drink.still)).toBeCloseTo(1, 6);
    a.group.updateMatrixWorld(true);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cup.getWorldQuaternion(new THREE.Quaternion()));
    expect(THREE.MathUtils.radToDeg(Math.acos(up.y))).toBeCloseTo(W.cup.tilt, 1);
    expect(up.z).toBeLessThan(0); // 朝脸（小人面朝 +Z，脸在杯子的 −Z 一侧）
    expect(Math.abs(up.x)).toBeLessThan(1e-6);
    // 杯口中心离嘴不到 8 cm（嘴的位置：挂在头上的一个点）
    const mouth = new THREE.Object3D();
    mouth.position.set(...manifest.size.mouth);
    a.headMount.add(mouth);
    a.group.updateMatrixWorld(true);
    const rim = new THREE.Vector3(0, W.cup.rim, 0).applyMatrix4(cup.matrixWorld);
    const mouthAt = mouth.getWorldPosition(new THREE.Vector3());
    expect(rim.distanceTo(mouthAt)).toBeLessThan(0.08);
    expect(Math.abs(rim.y - mouthAt.y)).toBeLessThan(0.02); // 杯口在嘴的高度（喝的时候头略低，嘴在 1.0 m 上下）
    expect(rim.z - mouthAt.z).toBeGreaterThan(0.02); // 在嘴前面，不插进脸里
    // 转身：杯子跟着转（仍然是正的）
    a.group.rotation.y = Math.PI / 2;
    a.still("drink");
    a.group.updateMatrixWorld(true);
    const up2 = new THREE.Vector3(0, 1, 0).applyQuaternion(cup.getWorldQuaternion(new THREE.Quaternion()));
    expect(up2.y).toBeCloseTo(up.y, 5);
    expect(up2.x).toBeCloseTo(up.z, 5);
    // 坐着喝也有杯子；换回别的片段就收起来
    a.still("drinkSeated");
    expect(cup.visible).toBe(true);
    a.still("write");
    expect(cup.visible).toBe(false);
    a.setPose(null);
    expect(cup.visible).toBe(false);
  });

  it("at the start and the end of the drink the hand is down and the cup is level (the tilt follows the lift of the hand)", () => {
    expect(drinkLift(0)).toBe(0);
    expect(drinkLift(CLIPS.drink.duration)).toBe(0);
    const a = createAvatar(assets);
    const cup = a.handMount.getObjectByName(CUP_MESH) as THREE.Mesh;
    a.still("drink", 0);
    a.group.updateMatrixWorld(true);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cup.getWorldQuaternion(new THREE.Quaternion()));
    expect(up.y).toBeCloseTo(1, 6);
    expect(cup.getWorldPosition(new THREE.Vector3()).y).toBeLessThan(0.75); // 在垂着的手边
  });
});
