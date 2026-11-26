"""M3 第一步：小人底模的两个候选（avatar_a：2.5 头身；avatar_b：3 头身）和一件共用的临时头发 hair_short。
由 build_furniture.py 注册成三件资产；`-- --avatar-preview` 只出这三件的转身预览图（blender/out/preview/avatar_*.png）。

做法（两个候选同一套）：身体是一个隐式曲面（lib/sdf.py）：头、躯干、四肢各是几个椭球 / 圆台胶囊，零件之间用平滑并相融，
没有"球接圆柱"的接缝；surface nets 取出等值面，顶点投影回等值面上，再减面到预算内。
衣服不是另一层壳：减面之后在袖口 / 衣摆 / 领口 / 裤脚 / 鞋底各切两刀（相距 CUT 的两个平面），布料一侧的顶点沿法线外推一个厚度，
两刀之间的那一圈窄面就立起来成了一道台阶（布的断面）；颜色按同一套分区函数分给面。
脸（眼睛、高光、嘴、腮红）是贴着头表面的小片实体：从正前方把轮廓投到最终的网格上，前表面离皮肤 FACE_LIFT。

坐标：Blender 的 Z 向上，小人面朝 -Y（glTF +Z），原点在两脚之间的地面上。小人自己的右手在 -X。
"""
import math
import os

import bmesh
import bpy
import kit
import numpy as np
import sdf
from mathutils import Vector
from mathutils.bvhtree import BVHTree

HEIGHT = kit.DIMS["avatarHeight"]
BASE = kit.LAYOUT["avatarBase"]      # layout.ts 的 AVATAR_BASE：a / b 的头高，hairHead = 头发建模时用的头高
CUT = 0.002                          # 每条衣服分界切两刀，相距这么多：两刀之间的窄面立起来就是台阶
FACE_LIFT = 0.0015                   # 脸上的小片离皮肤表面多远（高光再高一层）
FACE_DEPTH = 0.004                   # 小片的背面埋进头里多深

# 布料厚度（米）：皮肤 = 0。上衣压在裤子外面，裤脚压在鞋外面；分界处另有一点外翻（flare，按离分界的距离指数衰减）
T_TOP = 0.011
T_BOTTOM = 0.005
SOLE = 0.007                         # 鞋底比鞋帮宽出的一圈

# ── 两个候选的尺寸（米）。左右对称的量只写 +X 一侧。 ──
SPEC = {
    # A：2.5 头身。头大、身体短圆、四肢短粗、手脚大。没有脖子：头直接坐在肩上。
    "a": dict(
        head=BASE["a"]["headHeight"],
        neck=((0, 0.004, 0.765), (0, 0.0, 0.87), 0.098, 0.07), neck_k=0.05,
        chest=((0, 0.008, 0.705), (0.118, 0.098, 0.118)),
        belly=((0, -0.012, 0.53), (0.152, 0.130, 0.168)), torso_k=0.09,
        shoulder=(0.112, 0.006, 0.762), arm_angle=38, arm_fwd=0.06, arm_len=0.215, arm_r=(0.055, 0.046), shoulder_k=0.045,
        hand_at=0.29, hand_r=(0.064, 0.052, 0.042), thumb_r=0.023, hand_k=0.035,
        hip=(0.08, 0.0, 0.40), ankle=(0.096, 0.0, 0.10), leg_r=(0.086, 0.064), hip_k=0.06, crotch_k=0.018,
        shoe_c=(0.1, -0.04, 0.05), shoe_r=(0.07, 0.112, 0.055), toe=((0.102, -0.108, 0.048), 0.054), toe_out=9, shoe_k=0.03,
        head_k=0.014,
        hem=0.428, sleeve=0.118, cuff=0.112, sole=0.02,
        tris=2950,
    ),
    # B：3 头身。头小一号、有一点脖子和肩线、四肢稍长稍细、手脚小一点。
    "b": dict(
        head=BASE["b"]["headHeight"],
        neck=((0, 0.006, 0.84), (0, 0.0, 0.955), 0.05, 0.046), neck_k=0.025,
        chest=((0, 0.012, 0.79), (0.108, 0.086, 0.098)),
        yoke=((0.092, 0.006, 0.842), 0.046),
        belly=((0, -0.012, 0.615), (0.124, 0.108, 0.148)), torso_k=0.08,
        shoulder=(0.112, 0.006, 0.838), arm_angle=37, arm_fwd=0.05, arm_len=0.27, arm_r=(0.045, 0.036), shoulder_k=0.04,
        hand_at=0.335, hand_r=(0.055, 0.044, 0.034), thumb_r=0.019, hand_k=0.028,
        hip=(0.066, 0.0, 0.50), ankle=(0.08, 0.0, 0.085), leg_r=(0.07, 0.047), hip_k=0.05, crotch_k=0.015,
        shoe_c=(0.083, -0.032, 0.041), shoe_r=(0.054, 0.09, 0.045), toe=((0.085, -0.088, 0.039), 0.042), toe_out=8, shoe_k=0.025,
        head_k=0.012,
        collar=(0.004, 0.058, 0.054, 0.8), hem=0.535, sleeve=0.135, cuff=0.092, sole=0.017,
        tris=2950,
    ),
}


# ───────────── 头（两个候选同一个形，只按头高缩放；头发按它建模） ─────────────

def head_fn(h, chin):
    """头：略扁的圆（宽 ≥ 高）。颅顶一个椭球、下半张脸一个更宽更矮的椭球，两团脸颊，两只融进去的小耳朵。h = 头高，chin = 下巴的 z。"""
    def u(x, y, z):
        return (x * h, y * h, chin + z * h)

    def fn(p):
        d = sdf.smin(sdf.ellipsoid(p, u(0, 0.0, 0.565), (0.5 * h, 0.455 * h, 0.435 * h)), sdf.ellipsoid(p, u(0, -0.015, 0.37), (0.5 * h, 0.44 * h, 0.37 * h)), 0.14 * h)
        for sx in (-1, 1):
            d = sdf.smin(d, sdf.sphere(p, u(sx * 0.25, -0.2, 0.3), 0.19 * h), 0.12 * h)                                   # 脸颊
            d = sdf.smin(d, sdf.ellipsoid(p, u(sx * 0.52, 0.035, 0.40), (0.05 * h, 0.07 * h, 0.092 * h)), 0.02 * h)        # 耳朵
        return d
    return fn


# ───────────── 身体 ─────────────

class Body:
    """一个候选的距离场和分区函数。"""

    def __init__(self, s):
        self.s = s
        self.h = s["head"]
        self.chin = HEIGHT - self.h
        self.head = head_fn(self.h, self.chin)
        a = math.radians(s["arm_angle"])
        self.arm_dir = {}
        for sx in (-1, 1):
            d = np.array([sx * math.sin(a), -s["arm_fwd"], -math.cos(a)])
            self.arm_dir[sx] = d / np.linalg.norm(d)

    def _mirror(self, c, sx):
        return (sx * c[0], c[1], c[2])

    def torso(self, p):
        s = self.s
        d = sdf.smin(sdf.ellipsoid(p, *s["chest"]), sdf.ellipsoid(p, *s["belly"]), s["torso_k"])
        if "yoke" in s:  # 肩线：两肩之间一根横着的胶囊
            (yx, yy, yz), yr = s["yoke"]
            d = sdf.smin(d, sdf.round_cone(p, (-yx, yy, yz), (yx, yy, yz), yr, yr), 0.04)
        na, nb, r1, r2 = s["neck"]
        return sdf.smin(d, sdf.round_cone(p, na, nb, r1, r2), s["neck_k"])

    def arm(self, p, sx):
        s = self.s
        sh = np.array(self._mirror(s["shoulder"], sx))
        d = self.arm_dir[sx]
        out = sdf.round_cone(p, sh, sh + d * s["arm_len"], *s["arm_r"])
        # 连指手套：一个压扁的椭球（长轴沿手臂，扁的方向在身体的左右平面里：掌心朝大腿）+ 朝前的拇指小凸起
        fwd = np.array([0.0, -1.0, 0.0])
        w = fwd - (fwd @ d) * d
        w /= np.linalg.norm(w)
        t = np.cross(d, w)
        rot = np.stack([d, w, t], axis=1)
        hc = sh + d * s["hand_at"]
        ra, rw, rt = s["hand_r"]
        out = sdf.smin(out, sdf.ellipsoid(p, hc, (ra, rw, rt), rot), s["hand_k"])
        out = sdf.smin(out, sdf.sphere(p, hc + w * (rw * 0.9) - d * (ra * 0.3), s["thumb_r"]), s["thumb_r"] * 0.9)
        return out

    def leg(self, p, sx):
        s = self.s
        out = sdf.round_cone(p, self._mirror(s["hip"], sx), self._mirror(s["ankle"], sx), *s["leg_r"])
        rot = sdf.rot_xyz(0, 0, -sx * s["toe_out"])
        c = np.array(self._mirror(s["shoe_c"], sx))
        shoe = sdf.ellipsoid(p, c, s["shoe_r"], rot)
        tc, tr = s["toe"]
        tc = c + rot @ (np.array(self._mirror(tc, sx)) - c)
        shoe = sdf.smin(shoe, sdf.sphere(p, tc, tr), 0.035)
        return sdf.smin(out, shoe, s["shoe_k"])

    def lower(self, p):
        return sdf.smin(self.leg(p, -1), self.leg(p, 1), self.s["crotch_k"])

    def trunk(self, p):
        """躯干 + 腿（分区时算一组）。"""
        return sdf.smin(self.torso(p), self.lower(p), self.s["hip_k"])

    def open(self, p):
        """整个身体，不切鞋底（法线从它取：鞋底的棱上梯度才连续）。"""
        d = self.trunk(p)
        for sx in (-1, 1):
            d = sdf.smin(d, self.arm(p, sx), self.s["shoulder_k"])
        return sdf.smin(d, self.head(p), self.s["head_k"])

    def solid(self, p):
        return np.maximum(self.open(p), -p[:, 2])  # 鞋底是平的，踩在 z = 0 上

    # ── 分区 ──
    def group(self, p):
        """每个点属于哪一组：0 头，1 躯干和腿，2 / 3 = -X / +X 的手臂。按到各组（相融之前）的距离最近的算。"""
        return np.argmin(np.stack([self.head(p), self.trunk(p), self.arm(p, -1), self.arm(p, 1)]), axis=0)

    def collar_depth(self, p):
        """到领口线的（近似）距离，> 0 = 上衣一侧。
        有 collar（B）：领口是绕脖子的一个竖直椭圆柱面（中心 y0、半轴 ax / ay，只在 z_min 以上）和肩膀的交线——肩顶的面近乎水平，用平面去切会切出一条乱线，柱面切出来是一个干净的圈。
        没有（A：没有脖子）：领口就是头和躯干相接的那道沟（到两者距离相等的面），上衣一直顶到头底下。"""
        c = self.s.get("collar")
        if c is None:
            return (self.head(p) - self.trunk(p)) * 0.5
        y0, ax, ay, z_min = c
        rho = np.sqrt((p[:, 0] / ax) ** 2 + ((p[:, 1] - y0) / ay) ** 2)
        return np.where(p[:, 2] < z_min, 1.0, (rho - 1.0) * min(ax, ay))  # 柱面只在肩膀以上算数（它往下还会穿过裆部）

    def arm_s(self, p, sx):
        return (p - np.array(self._mirror(self.s["shoulder"], sx))) @ self.arm_dir[sx]

    def region(self, p):
        """面的材质分区：0 皮肤，1 上衣，2 裤子，3 鞋。"""
        s = self.s
        g = self.group(p)
        z = p[:, 2]
        out = np.zeros(len(p), int)
        body = g == 1
        out[body & (z <= s["cuff"])] = 3
        out[body & (z > s["cuff"]) & (z <= s["hem"])] = 2
        out[body & (z > s["hem"]) & (self.collar_depth(p) > 0)] = 1
        for gi, sx in ((2, -1), (3, 1)):
            out[(g == gi) & (self.arm_s(p, sx) < s["sleeve"])] = 1
        return out

    def strips(self, p):
        """每条分界一行：点是否夹在这条分界的两刀之间（含两刀上）。三个顶点同在一行里为真的面 = 台阶面。"""
        s = self.s
        g = self.group(p)
        z = p[:, 2]
        e = 3e-4
        band = lambda d: (d > -e) & (d < CUT + e)  # noqa: E731
        rows = [band(self.collar_depth(p)) & (g <= 1), band(z - s["hem"]) & (g == 1), band(z - s["cuff"]) & (g == 1), band(s["sole"] - z)]
        for gi, sx in ((2, -1), (3, 1)):
            rows.append(band(s["sleeve"] - self.arm_s(p, sx)) & (g == gi))
        return np.array(rows)

    def thickness(self, p):
        """每个顶点沿法线外推多少（布料厚度；分界处在 CUT 的宽度里从一侧的厚度升到另一侧）。"""
        s = self.s
        g = self.group(p)
        z = p[:, 2]
        ramp = lambda x: np.clip(x / CUT, 0.0, 1.0)  # noqa: E731
        t = np.zeros(len(p))
        body = g == 1
        top = (T_TOP + 0.005 * np.exp(-np.maximum(z - s["hem"], 0) / 0.04)) * ramp(self.collar_depth(p))
        bottom = (T_BOTTOM + 0.008 * np.exp(-np.maximum(z - s["cuff"], 0) / 0.045)) * ramp(z - s["cuff"])
        t[body] = (bottom + (top - bottom) * ramp(z - s["hem"]))[body]
        for gi, sx in ((2, -1), (3, 1)):
            d = s["sleeve"] - self.arm_s(p, sx)
            sleeve = (T_TOP + 0.005 * np.exp(-np.maximum(d, 0) / 0.03)) * ramp(d)
            t[g == gi] = sleeve[g == gi]
        return t


def _mesh_from(verts, faces, name):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts.tolist(), [], faces.tolist())
    mesh.update()
    o = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(o)
    return o


def _decimate(o, tris, symmetric=True):
    """减面到 tris 个三角面左右。symmetric：按 x = 0 对称减（身体和头发现在都不用：缝上会留下折进去的面）。"""
    kit._select_only(o)
    o.data.calc_loop_triangles()
    have = len(o.data.loop_triangles)
    mod = o.modifiers.new("dec", "DECIMATE")
    mod.ratio = min(1.0, tris / have)
    mod.use_symmetry = symmetric
    mod.symmetry_axis = "X"
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=mod.name)
    return o


def _centres(bm):
    return np.array([f.calc_center_median() for f in bm.faces], np.float32)


def _cut(bm, co, no, mask):
    """沿平面（过 co、法线 no）把 mask 选中的面切开（只加边，不删东西）。"""
    faces = [f for f, m in zip(list(bm.faces), mask) if m]
    if not faces:
        return
    geom = set(faces)
    for f in faces:
        geom.update(f.edges)
        geom.update(f.verts)
    bmesh.ops.bisect_plane(bm, geom=list(geom), dist=2e-4, plane_co=Vector(co), plane_no=Vector(no), clear_inner=False, clear_outer=False)
    bm.faces.ensure_lookup_table()


def _cut_iso(bm, depth, mask, level):
    """沿标量场 depth(p) = level 的等值面把 mask 选中的面切开（_cut 的一般版：切面不是平面时用）。"""
    faces = [f for f, m in zip(list(bm.faces), mask) if m]
    if not faces:
        return
    verts = list({v for f in faces for v in f.verts})
    vals = depth(np.array([v.co for v in verts], np.float32)) - level
    val = {v: (0.0 if abs(x) < 2e-4 else float(x)) for v, x in zip(verts, vals)}
    for e in list({e for f in faces for e in f.edges}):
        a, b = e.verts
        fa, fb = val[a], val[b]
        if fa * fb < 0:
            _, nv = bmesh.utils.edge_split(e, a, fa / (fa - fb))
            val[nv] = 0.0
    for f in faces:
        on = [v for v in f.verts if val.get(v, 1.0) == 0.0]
        if len(on) == 2 and not any(set(e.verts) == set(on) for e in f.edges):
            bmesh.utils.face_split(f, on[0], on[1])
    bm.faces.ensure_lookup_table()


def _set_normals(o, vert_normals, wall):
    """自定义法线：每个顶点用距离场的梯度（和减面后的三角形怎么分无关，明暗带不跟着三角形的棱走）；
    wall 标出的面（衣服分界的台阶、鞋底的平面）用自己的面法线，是硬边。"""
    mesh = o.data
    for poly in mesh.polygons:
        poly.use_smooth = True
    normals = []
    for poly in mesh.polygons:
        flat = wall[poly.index]
        for vi in poly.vertices:
            normals.append(tuple(poly.normal) if flat else tuple(vert_normals[vi]))
    mesh.normals_split_custom_set(normals)
    mesh.update()


def _body(key):
    """一个候选的身体网格（一个对象四种材质：皮肤 / 上衣 / 裤子 / 鞋）。返回 (对象, Body)。"""
    s = SPEC[key]
    b = Body(s)
    reach = s["shoulder"][0] + (s["hand_at"] + s["hand_r"][0]) * math.sin(math.radians(s["arm_angle"])) + 0.08
    cell = 0.0065
    reach = math.ceil(reach / cell) * cell  # 取样格关于 x = 0 对称：取出来的网格左右对称
    verts, quads = sdf.surface_nets(b.solid, (-reach, -0.4, -0.0237), (reach, 0.4, HEIGHT + 0.04), cell)
    o = _mesh_from(verts, quads, "body")
    _decimate(o, s["tris"], symmetric=False)  # 对称减面在 x = 0 的缝上会留下折进去的面（实测每个候选 8–10 个），不用

    bm = bmesh.new()
    bm.from_mesh(o.data)
    bm.faces.ensure_lookup_table()
    # 分界各切两刀：第一刀在分界上，第二刀在布料一侧 CUT 处
    # 选面只按"属于哪一组"（面心），不按离分界多远：减面后腿上的三角形有二三十厘米长，按面心的距离选会漏掉跨过分界的长面，
    # 它的邻居被切开后它的棱上多出一个点，三角化时就成了一头搭在台阶上的长条
    for k in (0.0, CUT):
        _cut_iso(bm, b.collar_depth, b.group(_centres(bm)) <= 1, k)
        _cut(bm, (0, 0, s["hem"] + k), (0, 0, 1), b.group(_centres(bm)) == 1)
        _cut(bm, (0, 0, s["cuff"] + k), (0, 0, 1), b.group(_centres(bm)) == 1)
        _cut(bm, (0, 0, s["sole"] - k), (0, 0, -1), np.ones(len(bm.faces), bool))
        for gi, sx in ((2, -1), (3, 1)):
            sh = np.array(b._mirror(s["shoulder"], sx))
            d = b.arm_dir[sx]
            _cut(bm, sh + d * (s["sleeve"] - k), -d, b.group(_centres(bm)) == gi)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bmesh.ops.dissolve_degenerate(bm, dist=1e-4, edges=bm.edges)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    reg = b.region(_centres(bm))  # 分区按外推之前的位置算
    head_pts = np.array([v.co for v in bm.verts], np.float32)
    head_pts = head_pts[b.group(head_pts) == 0]
    b.head_span = (float(head_pts[:, 2].min()), float(head_pts[:, 2].max()))  # 量出来的头：属于"头"这一组的顶点的最低点（下巴 / 头底）和最高点（头顶）
    # 外推：布料沿法线，鞋底沿水平方向
    p = np.array([v.co for v in bm.verts], np.float32)
    n = sdf.gradient(b.open, p).astype(np.float64)
    t = b.thickness(p)
    hz = n.copy()
    hz[:, 2] = 0
    hl = np.sqrt((hz * hz).sum(axis=1))
    sole = SOLE * np.clip((s["sole"] - p[:, 2]) / CUT, 0.0, 1.0)
    move = n * t[:, None] + hz / np.maximum(hl, 0.35)[:, None] * sole[:, None]
    for v, m in zip(bm.verts, move):
        v.co += Vector(m)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # 台阶面：三个顶点都夹在某条分界的两刀之间（外推之前的位置）；鞋底：三个顶点都在地面上
    strips = b.strips(p)
    wall = []
    for f in bm.faces:
        idx = [v.index for v in f.verts]
        wall.append(bool(strips[:, idx].all(axis=1).any() or all(p[i, 2] < 1e-4 for i in idx)))
    bm.to_mesh(o.data)
    bm.free()

    kit._finish(o, "body", "skin", smooth=0)
    for slot in ("clothCream", "clothMist", "woodWhite"):
        o.data.materials.append(kit.pal(slot))
    # _finish 里 materials.clear() 会复位材质序号：加完槽之后重设
    for poly, r in zip(o.data.polygons, reg):
        poly.material_index = int(r)
    _set_normals(o, n, wall)
    # 自查：不是台阶的面，面法线和顶点法线（距离场梯度）的平均差得太多 = 折进去的面或坑
    bad = 0
    for poly in o.data.polygons:
        if wall[poly.index]:
            continue
        avg = Vector(np.mean([n[vi] for vi in poly.vertices], axis=0))
        if poly.area > 5e-5 and poly.normal.dot(avg.normalized()) < 0.5:  # 只报 0.5 cm² 以上的：更小的都在领口的沟、鞋底的台阶、腋下的缝里
            bad += 1
            print("FOLD", key, [round(x, 3) for x in poly.center], round(poly.area * 1e4, 3), "cm2")
    print(f"avatar_{key}: {len(o.data.polygons)} body faces, {sum(wall)} wall faces, {bad} folded")
    return o, b


# ───────────── 脸 ─────────────

def _patch(bm, bvh, normal_fn, pts, tris, rim, lift=FACE_LIFT):
    """一块贴在脸上的小片实体：pts 是正面看的 (x, z) 轮廓点，tris 是它们的三角剖分，rim 是外圈（顶点序号，首尾相接）。
    每个点从正前方投到头的网格上；前表面 = 落点 + 法线 × lift，背面 = 落点 - 法线 × FACE_DEPTH（埋在头里）。"""
    hits = []
    for x, z in pts:
        loc, _, _, _ = bvh.ray_cast(Vector((x, -2.0, z)), Vector((0, 1, 0)))
        if loc is None:
            raise RuntimeError(f"face patch point ({x:.3f}, {z:.3f}) misses the head")
        hits.append(loc)
    h = np.array(hits, np.float32)
    n = normal_fn(h).astype(np.float64)
    front = [bm.verts.new(Vector(a) + Vector(b) * lift) for a, b in zip(hits, n)]
    back = [bm.verts.new(Vector(a) - Vector(b) * FACE_DEPTH) for a, b in zip(hits, n)]
    for a, b, c in tris:
        bm.faces.new((front[a], front[b], front[c]))
        bm.faces.new((back[c], back[b], back[a]))
    for i in range(len(rim)):
        a, b = rim[i], rim[(i + 1) % len(rim)]
        bm.faces.new((front[a], back[a], back[b], front[b]))


def _disc(cx, cz, rx, rz, seg=12, rings=1, tilt=0.0):
    """椭圆片：中心一个点 + rings 圈。返回 (点, 三角形, 外圈)。tilt = 绕正面法线转的角度（度）。"""
    pts = [(cx, cz)]
    ca, sa = math.cos(math.radians(tilt)), math.sin(math.radians(tilt))
    for r in range(1, rings + 1):
        k = r / rings
        for i in range(seg):
            a = 2 * math.pi * i / seg
            x, z = rx * k * math.cos(a), rz * k * math.sin(a)
            pts.append((cx + x * ca - z * sa, cz + x * sa + z * ca))
    tris = [(0, 1 + i, 1 + (i + 1) % seg) for i in range(seg)]
    for r in range(1, rings):
        a0, b0 = 1 + (r - 1) * seg, 1 + r * seg
        for i in range(seg):
            j = (i + 1) % seg
            tris += [(a0 + i, b0 + i, b0 + j), (a0 + i, b0 + j, a0 + j)]
    rim = [1 + (rings - 1) * seg + i for i in range(seg)]
    return pts, tris, rim


def _arc(cx, cz, half, sag, thick, seg=6):
    """一道向下弯的弧（微笑的嘴）：两端细、中间粗的带子。"""
    up, lo = [], []
    for i in range(seg + 1):
        u = -1 + 2 * i / seg
        z = cz - sag * (1 - u * u)
        th = thick * (0.45 + 0.55 * (1 - u * u)) / 2
        up.append((cx + u * half, z + th))
        lo.append((cx + u * half, z - th))
    pts = up + lo
    m = seg + 1
    tris = []
    for i in range(seg):
        tris += [(i, m + i, m + i + 1), (i, m + i + 1, i + 1)]
    rim = list(range(m)) + [m + i for i in reversed(range(m))]
    return pts, tris, rim


def _face(body_obj, b):
    """脸：两只竖椭圆的眼睛（偏低、偏开）、各一点高光、一张小嘴、两团腮红。三个零件（墨色 / 白 / 腮红），都不描边、不投影。"""
    h, chin = b.h, b.chin
    bm0 = bmesh.new()
    bm0.from_mesh(body_obj.data)
    bvh = BVHTree.FromBMesh(bm0)
    normal = lambda q: sdf.gradient(b.head, q)  # noqa: E731
    ex, ez = 0.2 * h, chin + 0.40 * h
    parts = []
    ink = bmesh.new()
    for sx in (-1, 1):
        _patch(ink, bvh, normal, *_disc(sx * ex, ez, 0.05 * h, 0.077 * h, seg=12))
    _patch(ink, bvh, normal, *_arc(0.0, chin + 0.262 * h, 0.036 * h, 0.014 * h, 0.014 * h))
    bmesh.ops.recalc_face_normals(ink, faces=ink.faces)
    parts.append(kit.mesh_object(kit.nocast(kit.noline("faceInk")), ink, "faceInk", 60.0))
    shine = bmesh.new()
    for sx in (-1, 1):
        _patch(shine, bvh, normal, *_disc(sx * ex - 0.015 * h, ez + 0.032 * h, 0.019 * h, 0.022 * h, seg=8), lift=FACE_LIFT * 2)
    bmesh.ops.recalc_face_normals(shine, faces=shine.faces)
    parts.append(kit.mesh_object(kit.nocast(kit.noline("faceShine")), shine, "ceramic", 60.0))
    blush = bmesh.new()
    for sx in (-1, 1):
        _patch(blush, bvh, normal, *_disc(sx * 0.315 * h, chin + 0.285 * h, 0.07 * h, 0.04 * h, seg=12, rings=2, tilt=sx * 8))
    bmesh.ops.recalc_face_normals(blush, faces=blush.faces)
    parts.append(kit.mesh_object(kit.nocast(kit.noline("faceBlush")), blush, "blush", 60.0))
    bm0.free()
    return parts


META = {}  # 资产 id → 写进清单的额外数据（头的范围：资产门核对头高）


def _avatar(key):
    body, b = _body(key)
    parts = [body] + _face(body, b)
    # 头的范围（清单里的 head，glTF 的 y）：头和身体是一张皮，头没有自己的零件，所以在这里从最终的网格上量——
    # 离"头"的距离场比离躯干、手臂都近的那些顶点的最低点和最高点。资产门拿 y1 - y0 和 layout 的 headHeight 比。
    y0, y1 = b.head_span
    META["avatar_" + key] = {"head": {"y0": round(y0, 4), "y1": round(y1, 4)}}
    print(f"avatar_{key}: head {y0:.4f} .. {y1:.4f} = {y1 - y0:.4f} (target {b.h})")
    return parts


def avatar_a():
    return _avatar("a")


def avatar_b():
    return _avatar("b")


# ───────────── 头发 ─────────────

def _on_head(h, chin, az, el, lift=0.0):
    """头（颅顶椭球）表面上的点：az = 从正前方（-Y）向 +X 转的角度，el = 仰角（度）。返回 (点, 朝外的法线)。"""
    c = np.array([0.0, 0.0, chin + 0.565 * h])
    r = np.array([0.5 * h, 0.455 * h, 0.435 * h])
    a, e = math.radians(az), math.radians(el)
    d = np.array([math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)])
    n = d / r
    n /= np.linalg.norm(n)
    return c + d * r + n * lift, n


def _tuft(p, h, chin, path, radii, flat=0.55, sink=0.0):
    """一缕头发：沿头表面上的几个点（path：[(az, el, lift)]）串起来的圆台胶囊，朝头的法线方向压扁到 flat 倍。sink：整缕往头里沉多少。"""
    pts, ns = zip(*[_on_head(h, chin, az, el, lift - sink) for az, el, lift in path])
    n = np.mean(ns, axis=0)
    n /= np.linalg.norm(n)
    o = np.asarray(pts[len(pts) // 2])
    k = 1.0 / flat - 1.0

    def squash(q):
        return q + np.outer((q - o) @ n, n) * k
    q = squash(p.astype(np.float64)).astype(np.float32)
    qp = [squash(np.asarray(x)[None, :])[0] for x in pts]
    d = None
    for i in range(len(qp) - 1):
        seg = sdf.round_cone(q, qp[i], qp[i + 1], radii[i] * h, radii[i + 1] * h)
        d = seg if d is None else np.minimum(d, seg)
    return d * flat


def hair_fn(h, chin):
    """短发：罩住头顶和后脑勺的一层壳（比头皮厚 0.045 h），前面四缕刘海，两侧各一缕盖到耳朵上沿，后面三大缕到后颈（露出一截后颈），头顶一撮翘起的呆毛。
    发际线是一个前高后低的斜面；壳和各缕之间用平滑并相融，缕与缕之间留得出沟。每一缕都做得粗（800 面分辨不出细的）。"""
    def u(x, y, z):
        return (x * h, y * h, chin + z * h)

    def fn(p):
        scalp = sdf.smin(sdf.ellipsoid(p, u(0, 0.0, 0.565), (0.5 * h, 0.455 * h, 0.435 * h)), sdf.ellipsoid(p, u(0, -0.015, 0.37), (0.5 * h, 0.44 * h, 0.37 * h)), 0.14 * h)
        # 发际线：过前额 (y = -0.40 h, z = 0.80 h) 和后颈 (y = +0.42 h, z = 0.33 h) 的斜面，上面是头发
        a = np.array([0.0, -0.40 * h, chin + 0.80 * h])
        bq = np.array([0.0, 0.42 * h, chin + 0.40 * h])
        t = bq - a
        nrm = np.array([0.0, -t[2], t[1]])
        nrm /= np.linalg.norm(nrm)
        if nrm[2] < 0:
            nrm = -nrm
        above = (p - a.astype(p.dtype)) @ nrm.astype(p.dtype)
        cap = sdf.smax(scalp - 0.045 * h, -above, 0.035 * h)
        tufts = [
            # 刘海四缕（发梢略向 +X 甩），长短错开；发梢在眼睛上方
            _tuft(p, h, chin, [(-42, 52, 0.02), (-39, 30, 0.03), (-35, 12, 0.025)], (0.13, 0.115, 0.055)),
            _tuft(p, h, chin, [(-16, 56, 0.02), (-11, 32, 0.035), (-6, 7, 0.025)], (0.13, 0.12, 0.055)),
            _tuft(p, h, chin, [(10, 56, 0.02), (15, 33, 0.035), (20, 11, 0.025)], (0.13, 0.12, 0.055)),
            _tuft(p, h, chin, [(37, 52, 0.02), (42, 30, 0.03), (48, 14, 0.025)], (0.13, 0.11, 0.055)),
            # 两侧：盖到耳朵上沿
            _tuft(p, h, chin, [(-72, 45, 0.02), (-78, 18, 0.03), (-82, -5, 0.03)], (0.14, 0.125, 0.06)),
            _tuft(p, h, chin, [(74, 45, 0.02), (81, 18, 0.03), (86, -3, 0.03)], (0.14, 0.125, 0.06)),
            # 后面三大缕到后颈，发梢略翘
            _tuft(p, h, chin, [(-128, 30, 0.01), (-131, 2, 0.015), (-133, -22, 0.03)], (0.19, 0.18, 0.08), flat=0.4),
            _tuft(p, h, chin, [(180, 30, 0.01), (180, 0, 0.015), (180, -27, 0.03)], (0.19, 0.185, 0.08), flat=0.4),
            _tuft(p, h, chin, [(128, 30, 0.01), (131, 2, 0.015), (133, -22, 0.03)], (0.19, 0.18, 0.08), flat=0.4),
            # 头顶偏后的一小撮翘起的头发：贴着头顶向 +X 弯过去（不是直立的一根）
            _tuft(p, h, chin, [(165, 84, 0.0), (110, 80, 0.055), (82, 68, 0.085)], (0.045, 0.036, 0.02), flat=0.9),
        ]
        blend = [0.035] * 6 + [0.06] * 3 + [0.02]  # 后面三缕之间融得更开：是一片头发下沿的三个弧，不是三根香肠
        d = cap
        for tf, k in zip(tufts, blend):
            d = sdf.smin(d, tf, k * h)
        # 头的内芯（比头皮小一圈）：头发是实心的，埋在头里的一侧并到内芯上，不浪费面在看不见的里层
        core = sdf.smin(sdf.ellipsoid(p, u(0, 0.0, 0.565), (0.44 * h, 0.395 * h, 0.375 * h)), sdf.ellipsoid(p, u(0, -0.015, 0.39), (0.43 * h, 0.37 * h, 0.31 * h)), 0.1 * h)
        return np.minimum(d, core)
    return fn


def hair_short():
    """临时的默认发型。按候选 A 的头建模，原点 = 戴着它的 A 的原点（两脚之间的地面）；两个候选的头顶都在 (0, 0, HEIGHT)，
    所以戴到别的头上 = 绕头顶按头高等比缩放（src/avatar/base.ts 的 hairMatrix）。一个零件，≤ 800 三角面。"""
    h = BASE["hairHead"]
    chin = HEIGHT - h
    fn = hair_fn(h, chin)
    r = 0.5 * h + 0.09
    verts, quads = sdf.surface_nets(fn, (-r, -r, chin - 0.02), (r, r, HEIGHT + 0.12), 0.005)
    o = _mesh_from(verts, quads, "hair")
    # 埋在头里的面（内芯、各缕贴头皮的一侧）占三成多，减面时会白白分走三角形：先删掉深于 HIDE 的，
    # 洞口（一圈都在头皮下面 HIDE 处）用一个多边形封上再三角化——封口的面整个在头里，看不见，减面时几乎不花面
    HIDE = 0.012
    head = head_fn(h, chin)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    depth = head(np.array([v.co for v in bm.verts], np.float32))
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if all(depth[v.index] < -HIDE for v in f.verts)], context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    filled = bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if len(e.link_faces) == 1], sides=0)
    bmesh.ops.triangulate(bm, faces=filled["faces"])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data)
    bm.free()
    _decimate(o, 780, symmetric=False)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data)
    bm.free()
    # 法线用网格自己的平滑法线，不用距离场的梯度：800 面分辨不出每一缕的沟，梯度在一个三角形的三个角上能差 50°，插值出来是一块块的
    return [kit._finish(o, "hair", "hairBrown", smooth=75.0)]


# ───────────── 预览 ─────────────

def turnaround(setup_render, look_at):
    """三件资产建好之后调用：每个候选一张转身图（光头正面、带头发的正面 / 四分之三 / 侧面 / 背面），外加两个候选并排的远看图。"""
    out = os.path.join(kit.ROOT, "blender", "out", "preview")
    os.makedirs(out, exist_ok=True)
    sc, cam = setup_render(2600, 900)
    sc.display.shading.show_cavity = False  # 屏幕空间的 cavity 是按深度算的，会把减面后的三角形棱全勾出来；运行时用的是插值法线，看不到这些
    cam.data.type = "ORTHO"
    cam.data.clip_end = 100
    bpy.ops.mesh.primitive_plane_add(size=60, location=(0, 0, -0.002))
    floor = bpy.context.active_object
    m = bpy.data.materials.new("preview_floor")
    m.diffuse_color = (0.93, 0.85, 0.7, 1)
    floor.data.materials.append(m)
    hair = bpy.data.objects["hair_short"]
    made = []

    def figure(key, x, yaw, with_hair):
        src = [bpy.data.objects["avatar_" + key]] + ([hair] if with_hair else [])
        holder = bpy.data.objects.new(f"fig_{key}_{len(made)}", None)
        bpy.context.collection.objects.link(holder)
        for root in src:
            for part in root.children:
                c = part.copy()
                bpy.context.collection.objects.link(c)
                c.parent = holder
                if root is hair:
                    k = SPEC[key]["head"] / BASE["hairHead"]
                    c.scale = (k, k, k)
                    c.location = (0, 0, HEIGHT * (1 - k))
                made.append(c)
        holder.location = (x, 0, 0)
        holder.rotation_euler = (0, 0, math.radians(yaw))
        made.append(holder)

    for root in (bpy.data.objects["avatar_a"], bpy.data.objects["avatar_b"], hair):
        for o in [root] + list(root.children):
            o.hide_render = True
    views = [(0, False), (0, True), (40, True), (90, True), (180, True)]
    pitch = 1.0
    for row, key in enumerate(("a", "b")):
        for i, (yaw, wh) in enumerate(views):
            figure(key, i * pitch, yaw, wh)
    for o in made:
        o.hide_render = False
    for key in ("a", "b"):
        for o in made:
            if o.name.startswith("fig_"):
                show = o.name.startswith(f"fig_{key}_")
                o.hide_render = not show
                for c in o.children:
                    c.hide_render = not show
        cam.data.ortho_scale = pitch * len(views) + 0.1
        look_at(cam, Vector((pitch * (len(views) - 1) / 2, 0, 0.74)), Vector((0.0, -1.0, 0.07)), 20)
        sc.render.resolution_x, sc.render.resolution_y = 2600, 860
        sc.render.filepath = os.path.join(out, f"avatar_{key}.png")
        bpy.ops.render.render(write_still=True)
        print("preview", sc.render.filepath)
        # 头的特写：光头正面 + 带头发的正面 + 四分之三
        cam.data.ortho_scale = pitch * 3 + 0.05
        look_at(cam, Vector((pitch, 0, HEIGHT - SPEC[key]["head"] * 0.5 - 0.02)), Vector((0.0, -1.0, 0.05)), 20)
        sc.render.resolution_x, sc.render.resolution_y = 2400, 640
        sc.render.filepath = os.path.join(out, f"avatar_{key}_head.png")
        bpy.ops.render.render(write_still=True)
        print("preview", sc.render.filepath)
