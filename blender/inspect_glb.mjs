// 检查导出的 GLB：节点树、材质名、属性、图片/贴图、每个根节点的世界包围盒。
// 用法：node blender/inspect_glb.mjs <file.glb> [--nodes] [--part <名字片段>]
import { readFileSync } from "node:fs";

export function readGlb(path) {
  const buf = readFileSync(path);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error("not a GLB");
  let off = 12;
  let json, bin;
  while (off < buf.length) {
    const len = buf.readUInt32LE(off);
    const type = buf.readUInt32LE(off + 4);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(data.toString("utf8"));
    else if (type === 0x004e4942) bin = data;
    off += 8 + len;
  }
  return { json, bin };
}

const COMP = { 5126: [Float32Array, 4], 5123: [Uint16Array, 2], 5125: [Uint32Array, 4] };
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

export function readAccessor(g, idx) {
  const a = g.json.accessors[idx];
  const bv = g.json.bufferViews[a.bufferView];
  const [Ctor, size] = COMP[a.componentType];
  const n = NCOMP[a.type];
  const stride = bv.byteStride ?? size * n;
  const base = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const out = new Float64Array(a.count * n);
  const dv = new DataView(g.bin.buffer, g.bin.byteOffset, g.bin.byteLength);
  for (let i = 0; i < a.count; i++)
    for (let k = 0; k < n; k++) {
      const p = base + i * stride + k * size;
      out[i * n + k] = a.componentType === 5126 ? dv.getFloat32(p, true) : a.componentType === 5123 ? dv.getUint16(p, true) : dv.getUint32(p, true);
    }
  return { data: out, n, count: a.count };
}

function mul(a, b) {
  const r = new Array(16).fill(0);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) r[j * 4 + i] += a[k * 4 + i] * b[j * 4 + k];
  return r;
}
function local(n) {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

/** 遍历所有带网格的节点：回调 (节点, 世界矩阵, 路径)。 */
export function walk(g, idx, parent, path, cb) {
  const n = g.json.nodes[idx];
  const m = mul(parent, local(n));
  const p = [...path, n.name];
  cb(n, m, p, idx);
  for (const c of n.children ?? []) walk(g, c, m, p, cb);
}

export function worldBounds(g, rootIdx) {
  const lo = [1e9, 1e9, 1e9];
  const hi = [-1e9, -1e9, -1e9];
  let tris = 0;
  walk(g, rootIdx, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], [], (n, m) => {
    if (n.mesh === undefined) return;
    for (const prim of g.json.meshes[n.mesh].primitives) {
      const pos = readAccessor(g, prim.attributes.POSITION);
      tris += g.json.accessors[prim.indices].count / 3;
      for (let i = 0; i < pos.count; i++) {
        const [x, y, z] = [pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]];
        const w = [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
        for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], w[k]); hi[k] = Math.max(hi[k], w[k]); }
      }
    }
  });
  return { lo, hi, tris };
}

if (process.argv[1] && process.argv[1].endsWith("inspect_glb.mjs")) {
  const file = process.argv[2];
  const g = readGlb(file);
  const j = g.json;
  console.log("images", j.images?.length ?? 0, "textures", j.textures?.length ?? 0, "samplers", j.samplers?.length ?? 0);
  console.log("extensionsUsed", j.extensionsUsed ?? []);
  const attrs = new Set();
  for (const m of j.meshes) for (const p of m.primitives) for (const k of Object.keys(p.attributes)) attrs.add(k);
  console.log("attributes", [...attrs].join(","));
  console.log("materials", j.materials.map((m) => m.name).join(", "));
  console.log("scene roots", j.scenes[j.scene ?? 0].nodes.map((i) => j.nodes[i].name).join(", "));
  const showNodes = process.argv.includes("--nodes");
  for (const r of j.scenes[j.scene ?? 0].nodes) {
    const rn = j.nodes[r];
    const b = worldBounds(g, r);
    console.log(`root ${rn.name} T=${JSON.stringify(rn.translation ?? [0, 0, 0])} R=${JSON.stringify(rn.rotation ?? [0, 0, 0, 1])} S=${JSON.stringify(rn.scale ?? [1, 1, 1])} tris=${b.tris} lo=${b.lo.map((v) => v.toFixed(3))} hi=${b.hi.map((v) => v.toFixed(3))}`);
    if (showNodes) walk(g, r, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], [], (n) => { if (n.mesh !== undefined) console.log("   node", JSON.stringify(n.name), "mesh", JSON.stringify(j.meshes[n.mesh].name), "mat", j.materials[j.meshes[n.mesh].primitives[0].material]?.name); });
  }
  const pi = process.argv.indexOf("--part");
  if (pi > 0) {
    const frag = process.argv[pi + 1];
    for (const r of j.scenes[j.scene ?? 0].nodes)
      walk(g, r, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], [], (n, m) => {
        if (n.mesh === undefined || !n.name.includes(frag)) return;
        const prim = j.meshes[n.mesh].primitives[0];
        const pos = readAccessor(g, prim.attributes.POSITION);
        const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
        for (let i = 0; i < pos.count; i++) for (let k = 0; k < 3; k++) { const v = pos.data[i * 3 + k]; lo[k] = Math.min(lo[k], v); hi[k] = Math.max(hi[k], v); }
        const nrm = readAccessor(g, prim.attributes.NORMAL);
        const distinct = new Set();
        for (let i = 0; i < nrm.count; i++) distinct.add([0, 1, 2].map((k) => nrm.data[i * 3 + k].toFixed(3)).join(","));
        console.log(n.name, "bounds", lo.map((v) => v.toFixed(3)), hi.map((v) => v.toFixed(3)), "distinct normals", distinct.size, "verts", pos.count);
      });
  }
}
