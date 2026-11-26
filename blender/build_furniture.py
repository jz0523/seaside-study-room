"""构建全部家具资产 → public/assets/models/furniture.glb 和 furniture.manifest.json。（资产清单和各自的例外见 blender/README.md）
用法：
  blender -b -P blender/build_furniture.py [-- --only id1,id2]      构建并导出（--only 时不写 GLB，只打印数字）
  blender -b -P blender/build_furniture.py -- --preview [--only ..]  只渲染预览图到 blender/out/preview/（不导出）

坐标：Blender 的 Z 向上，资产正面朝 -Y，原点在底面中心。导出器转成 glTF 的 Y 向上、正面朝 +Z。
例外：counter_window 是贴墙家具，"背"（靠墙一侧）朝 -Y，也就是 glTF 的 +Z（海那一侧的墙），人坐的一侧朝 glTF 的 -Z。
"""
import json
import math
import os
import random
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib"))
import bmesh  # noqa: E402
import bpy  # noqa: E402
import kit  # noqa: E402
from mathutils import Euler, Matrix, Vector  # noqa: E402

BUILDERS = {}


def builder(asset_id, seat_y=None):
    def wrap(fn):
        BUILDERS[asset_id] = (fn, seat_y)
        return fn
    return wrap


# ── 资产 ──（每个函数返回零件列表；坐标是 Blender 的：Z 向上，正面朝 -Y，原点在底面中心）

def _chair_legs(top_x, top_y, length, splay, verts=10, r_bot=0.02, r_top=0.026, bevel=0.004, bead_z=0.19, bead=None, bead_steps=10, slot="woodHoney"):
    """Windsor 椅的四条外撇锥形腿 + 每条腿上一个车削珠节（车床体，腿心位置按外撇推算，两端埋在腿里）。
    腿顶端的轴心在 (±top_x, ±top_y)，向下各外撇 splay 度；外撇后最低的边沿刚好落在 z = 0。零件名 leg0–3 / bead0–3。"""
    parts = []
    sn, cs, tn = (f(math.radians(splay)) for f in (math.sin, math.cos, math.tan))
    for i, (sx, sy) in enumerate([(-1, -1), (1, -1), (-1, 1), (1, 1)]):
        run = length / 2 * sn
        cx, cy = sx * (top_x + run), sy * (top_y + run)
        cz = length / 2 * cs + r_bot * sn
        parts.append(kit.cyl(f"leg{i}", r_bot, length, (cx, cy, cz), slot, verts=verts, bevel=bevel, radius_top=r_top, rot=(splay * sy, -splay * sx, 0)))
        if bead:
            bx = sx * (top_x + (length - bead_z) * tn)
            by = sy * (top_y + (length - bead_z) * tn)
            parts.append(kit.lathe(f"bead{i}", bead, slot, steps=bead_steps, offset=(bx, by, bead_z)))
    return parts


def _chair_stretchers(top_x, top_y, length, splay, z, radius=0.011, verts=8, slot="woodHoney"):
    """腿之间的横档：两侧各一根前后向、中间一根左右向的圆杆，两头插进腿里。零件名 stretcherSide0/1、stretcherMid。"""
    tn = math.tan(math.radians(splay))
    lx = top_x + (length - z) * tn
    ly = top_y + (length - z) * tn
    parts = [kit.cyl(f"stretcherSide{i}", radius, 2 * ly + 0.03, (sx * lx, 0, z), slot, verts=verts, bevel=0, rot=(90, 0, 0)) for i, sx in enumerate((-1, 1))]
    parts.append(kit.cyl("stretcherMid", radius, 2 * lx + 0.02, (0, 0, z), slot, verts=verts, bevel=0, rot=(0, 90, 0)))
    return parts


@builder("chair_spindle_low", seat_y=kit.DIMS["seatHeight"])
def chair_spindle_low():
    """窗边矮背细杆椅（参考图 2 里那一排）。椅背顶不得高过窗边台面（DIMS.tableHeight），否则切掉后排看海的视线。
    坐的人面朝 -Y（glTF +Z），椅背在 +Y。"""
    h = kit.DIMS["seatHeight"]            # 0.40：坐垫顶
    top = kit.DIMS["tableHeight"] - 0.02  # 椅背顶 0.64
    parts = [kit.rbox("cushion", (0.36, 0.34, 0.04), (0, -0.01, h - 0.02), "fabricCream", bevel=0.018, segments=3)]  # 0.36–0.40
    parts.append(kit.rbox("seat", (0.42, 0.40, 0.07), (0, 0, h - 0.055), "woodHoney", bevel=0.022, segments=3))      # 0.31–0.38：坐垫插进它 2 cm
    # 四条略外撇的锥形腿：顶端 (±0.15, ±0.14)，向下各外撇 6°；顶端插进座板 ≥ 2.5 cm。每条腿一个车削的珠节（参考图里 Windsor 椅腿上的那一圈）
    parts += _chair_legs(0.15, 0.14, 0.34, 6.0, verts=10, bead_z=0.19, bead_steps=10,
                         bead=[(0, -0.026), (0.022, -0.026), (0.031, -0.012), (0.031, 0.012), (0.022, 0.026), (0, 0.026)])
    # 横档：两侧各一根前后向、中间一根左右向，圆杆直径 2.2 cm，两头插进腿里
    parts += _chair_stretchers(0.15, 0.14, 0.34, 6.0, 0.13)
    # 椅背在 +Y 一侧：一根向后弓出的顶梁（两端是圆润的"耳朵"）+ 两根边柱 + 五根粗杆（Windsor 的弓形背）
    def arc_y(x):
        return 0.17 + 0.03 * (1 - (x / 0.19) ** 2)
    pts = [(x, arc_y(x), top - 0.03) for x in [-0.19 + 0.0475 * i for i in range(9)]]
    parts.append(kit.tube("rail", pts, 0.02, 0.03, "woodHoney", seg=8, ref=(0, 0, 1)))  # 厚 4 cm、高 6 cm：0.58–0.64
    for i, sx in enumerate((-1, 1)):
        parts.append(kit.blob(f"ear{i}", 1.0, (sx * 0.183, arc_y(0.183), top - 0.03), "woodHoney", scale=(0.032, 0.03, 0.033), subdiv=2))
    for i, x in enumerate((-0.17, 0.17)):
        parts.append(kit.cyl(f"post{i}", 0.014, top - 0.02 - 0.34, (x, arc_y(x), (top - 0.02 + 0.34) / 2), "woodHoney", verts=8, bevel=0))
    for i, x in enumerate((-0.12, -0.06, 0.0, 0.06, 0.12)):
        # 细杆直径 2.2 cm（八棱柱，包围盒两个方向都是 2.2 cm ≥ 2 cm）：会投影
        parts.append(kit.cyl(f"spindle{i}", 0.011, top - 0.04 - 0.34, (x, arc_y(x), (top - 0.04 + 0.34) / 2), "woodHoney", verts=8, bevel=0))
    return parts


def _counter_piers():
    """南墙相邻窗洞之间的窗间墙中点（世界 x）和台面矩形中心 x。"""
    wall = next(w for w in kit.LAYOUT["walls"] if w["id"] == "lib-s")
    ops = sorted((o["from"], o["to"]) for o in wall["openings"])
    mids = [(a[1] + b[0]) / 2 for a, b in zip(ops, ops[1:])]
    o = next(o for o in kit.LAYOUT["obstacles"] if o["id"] == "counter-window")
    return mids, (o["rect"]["x0"] + o["rect"]["x1"]) / 2


@builder("counter_window")
def counter_window(width=None):
    """参考图 2 的窗边长台：厚木台面 + 靠墙的深色背板 + 窗间墙位置成对的 S 形（ogee）托架。背（靠墙）朝 -Y。
    原点在布局矩形的中心；后沿（-Y）比矩形多伸出 TRIM.embed = 2 cm，插进墙里（不留缝，守阴影规则），前沿与矩形齐平。"""
    w, d, h = kit.obstacle("counter-window")
    if width:
        w = width  # 只给 --preview 的并排图用的截短版
    th = 0.06
    E = kit.TRIM_EMBED
    back = -d / 2 - E                      # 后沿（插进墙 2 cm）
    top_d = d + E
    # 台面：棱边全是 2.8 cm 的单段 45° 倒角（平直着色）。原来的 3 段圆角每段约 1 cm，远看一个像素里挤着几段，明暗带落在亚像素上，前沿读成一排点（第 6 轮验收）
    parts = [kit.chamfer_box("top", (w, top_d, th), (0, back + top_d / 2, h - th / 2), "woodCounter", 0.028)]
    # 背板（墙裙）：浅一档的木（woodPanel），前面离台面后沿 8 cm（居中 y_pf），后面与台面同样插进墙 2 cm；从地面到 z 0.62（插进台面 2 cm）
    y_pf = -d / 2 + 0.08                   # 背板前面
    pw = w - 0.12
    parts.append(kit.rbox("apron", (pw, y_pf - back, 0.62), (0, (y_pf + back) / 2, 0.31), "woodPanel", bevel=0.01, segments=2))
    # 台面正下方的一条深色压条（woodDark）：可见高 13 cm（z 0.47–0.60），前面比背板前面凸出 1.5 cm、向里埋进背板 5 cm；两端各缩进 1 cm（不与背板端面共面）。
    # 顶端插进台面 3 cm（到 0.63）：比背板顶（0.62）高 1 cm——两者在埋进去的那 5 cm 里上下重叠，顶面同高就是共面的两个面，谁盖住谁只看绘制先后
    strip_h, strip_top = 0.16, h - th + E + 0.01  # 0.16：0.47–0.63
    parts.append(kit.rbox("apronStrip", (pw - 0.02, 0.065, strip_h), (0, y_pf - 0.05 + 0.065 / 2, strip_top - strip_h / 2), "woodDark", bevel=0.006, segments=2))
    # 竖向板缝：每 0.30 m 一根 1.2 cm 宽的深色细压条（凸出背板面 5 mm、埋进背板 2 cm），从地面到压条里面（顶端埋进压条）。
    # 全部压条是同一个对象里互不相连的封闭盒；宽 1.2 cm < 2 cm → 不投影，也不描边（描边会把细条勾成两条线）。
    bm = bmesh.new()
    n_bat = int(round(pw / 0.30))          # 12.28 / 0.30 → 41 块板之间的 40 条缝
    for k in range(1, n_bat):
        x = -pw / 2 + 0.30 * k
        if x > pw / 2 - 0.05:
            break
        bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation((x, y_pf - 0.0075, 0.255)) @ Matrix.Diagonal((0.012, 0.025, 0.51, 1.0)))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    parts.append(kit.mesh_object(kit.nocast(kit.noline("battens")), bm, "woodDark", 0))
    mids, cx = _counter_piers()
    xs = []
    for m in mids:
        xs += [m - cx - 0.16, m - cx + 0.16]
    xs += [-w / 2 + 0.35, w / 2 - 0.35] if not width else []
    xs = [x for x in xs if abs(x) < w / 2 - 0.1]
    # 托架（corbel）：8 cm 宽，侧面是 S 形（上端一小段垂直，随后 ogee 曲线收回到背板），实心腹板。
    # 一头插进背板 2 cm，上沿插进台面底 4 cm（台面底 z = h - th = 0.60，托架顶 0.64）：背板顶 0.62、压条顶 0.63、托架顶 0.64，
    # 三者在互相插进去的那几厘米里上下重叠，顶面各差 1 cm，没有共面的面（都埋在台面里；离台面顶 0.66 还有 2 cm）
    reach, z_top, z_bot = 0.20, h - th + 2 * E, 0.36
    y_b = y_pf - E                          # 插进背板
    y_tip = y_pf + reach
    z_drop = h - th - 0.03                  # 前端垂直小段的下沿（台面底以下 3 cm）
    poly = [(y_b, z_top), (y_tip, z_top), (y_tip, z_drop)]
    n = 10
    for i in range(1, n + 1):
        u = i / n
        sm = u * u * (3 - 2 * u)            # smoothstep：两端切线垂直，中间斜 → 上凹下凸的 S 形
        poly.append((y_pf + reach * (1 - sm), z_drop + (z_bot - z_drop) * u))
    poly.append((y_b, z_bot))
    for i, x in enumerate(xs):
        parts.append(kit.extrude_profile(f"bracket{i}", poly, 0.08, "woodHoney", center=x, bevel=0.007))
    return parts


@builder("lamp_brass")
def lamp_brass():
    """参考图的台灯：黄铜圆底座 + 立柱 + 发光的奶黄色灯罩（pal.glow，运行时不受光）+ 灯罩下沿的黄铜圈 + 顶上的小黄铜帽。总高 0.48。"""
    base = kit.lathe("base", [
        (0, 0), (0.08, 0), (0.092, 0.008), (0.092, 0.017), (0.082, 0.028), (0.045, 0.036), (0.026, 0.056),
        (0.017, 0.08), (0.017, 0.15), (0.027, 0.16), (0.027, 0.176), (0.017, 0.188), (0.017, 0.33),
        (0.03, 0.34), (0.03, 0.372), (0, 0.372),
    ], "brass", steps=16)
    zb = 0.322
    rim = kit.lathe("rim", [  # 灯罩下沿的黄铜圈：实心圆盘，半径 17 cm，厚 3 cm，比灯罩宽 1 cm
        (0, zb - 0.012), (0.164, zb - 0.012), (0.172, zb - 0.004), (0.172, zb + 0.012), (0.16, zb + 0.02), (0, zb + 0.02),
    ], "brass", steps=20)
    shade = kit.lathe("shade", [  # 灯罩：半径 16 cm、高 12 cm 的钟形，8 条浅棱，下端插进黄铜圈
        (0, zb), (0.155, zb), (0.16, zb + 0.012), (0.156, zb + 0.04), (0.14, zb + 0.07), (0.112, zb + 0.095),
        (0.07, zb + 0.112), (0.03, zb + 0.12), (0, zb + 0.122),
    ], "glow", steps=32, ribs=(8, 0.06))  # 8 条浅棱（向内收 6 %）：参考图 2 的扇贝灯罩
    z0 = zb + 0.095
    finial = kit.lathe("finial", [  # 顶上的黄铜帽，下端埋进灯罩 2.7 cm
        (0, z0), (0.015, z0), (0.015, z0 + 0.03), (0.024, z0 + 0.038), (0.026, z0 + 0.05), (0.02, z0 + 0.062), (0.01, z0 + 0.07), (0, z0 + 0.072),
    ], "brass", steps=12)
    return [base, rim, shade, finial]


def _smooth_profile(pts, per_seg=2):
    """过控制点的 Catmull-Rom 样条采样（端点各复制一次）；返回 [(半径, 高度)]，含原控制点。per_seg 可以是整数或每段一个整数的列表。"""
    p = [pts[0], *pts, pts[-1]]
    out = []
    for i in range(1, len(p) - 2):
        p0, p1, p2, p3 = p[i - 1], p[i], p[i + 1], p[i + 2]
        n = per_seg[i - 1] if isinstance(per_seg, (list, tuple)) else per_seg
        for j in range(n):
            t = j / n
            out.append(tuple(0.5 * ((2 * p1[c]) + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t * t + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t ** 3) for c in (0, 1)))
    out.append(pts[-1])
    return out


def _floret_mesh(entries):
    """一组小花的 bmesh（一个对象里若干个互不相连的封闭实体）。entries = [(法线方向 n, 绕自身法线的转角, 核心球半径, 大小倍数)]。
    每朵小花是一个"四瓣星"：基环 8 个顶点（四个瓣尖半径 3.6 cm、四个凹口半径 2.1 cm，乘大小倍数）贴着核心球面（环上每点沿球面下沉 r²/2rc，
    所以瓣尖不会悬空），中心顶点高出切平面 1.3 cm，底顶点埋进球里——整朵约 7 cm 宽，16 个三角面。"""
    bm = bmesh.new()
    for n, roll, rc, sc in entries:
        n = Vector(n).normalized()
        q = Vector((0, 0, 1)).rotation_difference(n)
        def at(x, y, z):
            v = q @ (Matrix.Rotation(roll, 3, "Z") @ Vector((x, y, z)))
            return bm.verts.new(v + n * rc)
        ring = []
        for k in range(8):
            r = (0.036 if k % 2 == 0 else 0.027) * sc   # 凹口 2.1 → 2.7 cm：瓣更圆、更像花瓣而不是折纸的星
            a = k * math.pi / 4
            ring.append(at(r * math.cos(a), r * math.sin(a), -(r * r) / (2 * rc)))
        top, bot = at(0, 0, 0.013 * sc), at(0, 0, -0.03)
        for k in range(8):
            j = (k + 1) % 8
            bm.faces.new((ring[k], ring[j], top))
            bm.faces.new((ring[j], ring[k], bot))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def _leaf(name, base, yaw_deg, droop_deg, slot, length=0.12, width=0.07, thick=0.012):
    """尖叶：一个沿长轴拉伸的 UV 球（8 瓣 × 8 环），宽度按 sin(pi t^0.75) 取，叶尖收成一个点，叶柄一端圆钝；
    厚 1.2 cm（< 2 cm → 调用处必须用 nocast 命名）。base 是叶柄位置；叶子沿 yaw 向外伸，向下垂 droop_deg 度。"""
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=8, v_segments=8, radius=1.0)
    for v in bm.verts:
        t = (v.co.z + 1) / 2
        w = math.sin(math.pi * t ** 0.75)
        v.co = Vector((v.co.x * width / 2 * w, v.co.y * thick / 2 * w, t * length))
    # 长轴 +Z → 水平向外：绕 X 转 -90°，Z → +Y（Y 轴 = 向外，正的 droop 往下压）
    rot = Euler((math.radians(-90 - droop_deg), 0, math.radians(yaw_deg)), "XYZ").to_matrix()
    bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=rot)
    bmesh.ops.translate(bm, verts=bm.verts, vec=base)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return kit.mesh_object(name, bm, slot, 40.0)


def _floret_points(n_keep, seed):
    """斐波那契球面点，去掉最下面的（被花梗和别的花头遮住），每点加一点固定的随机抖动；返回 [(单位方向, 转角, 大小倍数)]。"""
    rnd = random.Random(seed)
    pts = []
    for i in range(40):
        zz = 1 - 2 * (i + 0.5) / 40
        rr = math.sqrt(1 - zz * zz)
        ph = i * math.pi * (3 - math.sqrt(5)) + seed
        d = Vector((rr * math.cos(ph), rr * math.sin(ph), zz))
        d = (d + Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-1, 1))) * 0.09).normalized()
        pts.append((d, rnd.uniform(0, math.pi / 2), rnd.uniform(0.88, 1.12)))
    pts = [p for p in pts if p[0].z > -0.62]
    return pts[:n_keep]


def _pick_slots(pts, weights, seed):
    """按权重给每朵小花选槽位（petalBlue / petalWhite / petalLilac），与已选的近邻同槽的权重 × 0.2（近邻对比）；
    朝下的小花（法线 z < -0.15）蓝色权重 × 2.4、白色 × 0.5：它们落在花头下半的暗带里，成为"第二种更深的蓝"。"""
    rnd = random.Random(seed * 31 + 7)
    out = []
    for i, (d, _, _) in enumerate(pts):
        w = dict(weights)
        if d.z < -0.15:
            w["petalBlue"] *= 2.4
            w["petalWhite"] *= 0.5
        for j in range(i):
            if d.dot(pts[j][0]) > 0.57:
                w[out[j]] *= 0.2
        tot = sum(w.values())
        r = rnd.random() * tot
        for slot, ww in w.items():
            r -= ww
            if r <= 0:
                break
        out.append(slot)
    return out


@builder("vase_hydrangea")
def vase_hydrangea():
    """白瓷瓶 + 三团大绣球花头 + 六片大叶。总高约 0.50。
    每个花头：核心球（半径 6.5 cm，_noline；小花的基环落在半径 7.8 cm 的壳上）+ 26 朵 7 cm 宽的"四瓣"小花（按槽位 petalBlue / petalWhite / petalLilac 分成几个对象，
    每朵由带近邻对比的种子随机选槽，朝下的偏蓝）+ 一个"轮廓球"（带起伏的球，比小花壳的平均半径小约 0.5 cm，藏在花瓣里，
    只有它的描边外壳从花瓣之间凸出来，给花头一条凹凸不平的墨线；同花头的主色槽位，_nocast）。"""
    k = 1.2
    # 瓶身：控制点（半径, 高度）过 Catmull-Rom 样条每段加 2 个点，28 个角向分段 + 平滑法线：6 倍放大时轮廓是一条圆滑的曲线，不再是折线（第 4 轮评审）
    body = _smooth_profile([(0.04, 0), (0.054, 0.008), (0.065, 0.05), (0.063, 0.1), (0.048, 0.134), (0.037, 0.148), (0.043, 0.16)], per_seg=[1, 2, 2, 2, 1, 1])
    vase = kit.lathe("vase", [(r * k, z * k) for r, z in [(0, 0), *body, (0, 0.16)]], "ceramic", steps=28, smooth=85.0)
    mouth = 0.17
    parts = [vase]
    # 三个花头：(中心, 主色槽位, 槽位权重)；中间最高的一团以白为主带淡紫，两侧两团以蓝为主带淡紫
    heads = [
        ((0.0, 0.01, 0.41), "petalWhite", {"petalWhite": 0.55, "petalLilac": 0.33, "petalBlue": 0.12}),
        ((0.095, -0.02, 0.325), "petalBlue", {"petalBlue": 0.52, "petalLilac": 0.30, "petalWhite": 0.18}),
        ((-0.09, 0.03, 0.335), "petalBlue", {"petalBlue": 0.52, "petalLilac": 0.30, "petalWhite": 0.18}),
    ]
    rc = 0.065  # 核心球半径
    rf = 0.078  # 小花基环所在的壳半径；小花中心顶点再高出 1.3 cm → 花头半径约 9 cm
    for hi, (c, main, weights) in enumerate(heads):
        # 花梗：从瓶口到花头中心（直径 2.4 cm 的八棱柱），两端各埋进瓶口和花头 ≥ 2 cm
        a0, a1 = Vector((c[0] * 0.15, c[1] * 0.15, mouth - 0.05)), Vector(c)
        d = a1 - a0
        mid = (a0 + a1) / 2
        rot = tuple(math.degrees(x) for x in Vector((0, 0, 1)).rotation_difference(d.normalized()).to_euler())
        parts.append(kit.cyl(f"stem{hi}", 0.012, d.length, tuple(mid), "leaf", verts=8, bevel=0, rot=rot))
        parts.append(kit.blob(kit.noline(f"head{hi}"), rc, c, main, subdiv=1))
        parts.append(kit.blob(kit.nocast(f"head{hi}_silhouette"), 0.076, c, main, subdiv=2, bump=0.05, seed=hi + 1))
        pts = _floret_points(26, hi + 1)
        slots = _pick_slots(pts, weights, hi + 1)
        groups = {}
        for (dv, roll, sc), slot in zip(pts, slots):
            groups.setdefault(slot, []).append((dv, roll, rf, sc))
        for slot, ents in groups.items():
            bm = _floret_mesh(ents)
            bmesh.ops.translate(bm, verts=bm.verts, vec=c)
            parts.append(kit.mesh_object(kit.nocast(kit.noline(f"head{hi}_florets_{slot}")), bm, slot, 85.0))  # 平滑法线：近看是软花瓣，不是折纸片
    # 六片大叶：长 14 cm、宽 8 cm，下垂 22–42°，两种绿；朝房间一侧（Blender −Y）的三片垂得更低、更靠前
    for i, (yaw, droop, slot) in enumerate([(165, 30, "leaf"), (215, 38, "leafOlive"), (115, 24, "leaf"), (265, 34, "leafOlive"), (20, 42, "leaf"), (320, 28, "leafOlive")]):
        parts.append(_leaf(kit.nocast(f"leaf{i}"), (0, 0, 0.262), yaw, droop, slot, length=0.14, width=0.08))
    return parts


@builder("book_stack")
def book_stack():
    """三本错开旋转的书：粉、蓝、奶油色封面。每本 = 厚书脊（投影）+ 略小一圈的纸页（投影）+ 上下两块薄封面板（_nocast）。"""
    parts = []
    books = [  # (长 x, 宽 y, 厚, 绕 Z 角度, (dx, dy), 封面槽位)
        (0.24, 0.18, 0.058, 0.0, (0.0, 0.0), "bookRose"),
        (0.205, 0.16, 0.052, 12.0, (0.014, 0.008), "bookBlue"),
        (0.17, 0.13, 0.046, -10.0, (-0.012, -0.006), "fabricCream"),
    ]
    z0 = 0.0
    tb = 0.008
    for i, (L, W, T, yaw, (dx, dy), cover) in enumerate(books):
        def rot(x, y):  # 书自己的坐标 → 绕书中心转 yaw → 加偏移
            a = math.radians(yaw)
            return (x * math.cos(a) - y * math.sin(a) + dx, x * math.sin(a) + y * math.cos(a) + dy)
        # 书脊在 -Y 一侧（朝坐着的人），厚 3 cm，纸页插进它 2.2 cm
        sx, sy = rot(0, -W / 2 + 0.015)
        parts.append(kit.rbox(f"spine{i}", (L, 0.03, T), (sx, sy, z0 + T / 2), cover, bevel=0.012, segments=1, rot=yaw))
        # 纸页：左右和前口各缩进 8 mm（露出封面板之间的纸边），后端插进书脊 2.2 cm
        parts.append(kit.rbox(f"pages{i}", (L - 0.016, W - 0.016, T - 2 * tb + 0.006), (*rot(0, 0), z0 + T / 2), "paper", bevel=0, rot=yaw))
        for name, zc in ((f"coverTop{i}", z0 + T - tb / 2), (f"coverBottom{i}", z0 + tb / 2)):
            cx, cy = rot(0, 0)
            parts.append(kit.rbox(kit.nocast(name), (L, W, tb), (cx, cy, zc), cover, bevel=0, rot=yaw))
        z0 += T - 0.02  # 上一本沉进下一本 2 cm
    return parts


def _curtain(side):
    """白纱窗帘。side = +1（curtain_l）：贴窗间墙的外缘在 +X，系带把中段束向 +X；side = -1 是它在 Blender 里的镜像。
    形状（从下往上量，t = 0 下摆，1 = 杆）：t > 0.55 几乎全宽直直垂下；0.55 → 0.30 内缘收向系带；系带在 t = 0.30；
    系带以下向下摆散开到约 0.34 宽，下摆是起伏的扇形边。
    褶（第 3 轮评审第 2 版）：杆以下 15 cm 几乎是平的（像挂在环上），再往下渐深，到系带处最深；系带以上 4 道褶，宽度 10–18 cm 不等、
    深度不等（两道谷明显更深），系带以下 3 道褶。每道褶是一个对称的余弦轮廓（脊 → 谷 → 脊），所以镜像后左右两幅的"背光面积"相同
    （上一版的缓波里带 u 的项会让轮廓偏向一侧，右幅比左幅暗得多）；Φ 里只叠了随高度变化的缓波，使褶线微微倾斜而不是直尺。
    网格比上一版粗一半（24 列 × 20 行）：褶影由着色器按平滑法线算，不再依赖面的边界，只要轮廓（下摆扇形、收向系带的扫线）仍然光滑。
    整块布只用 fabricSheer 一个材质槽、全部平滑着色（75° 内的棱不拆法线）；再沿 Y 方向加厚到 2.5 cm（圆角边）。"""
    H = 2.32
    B = 0.6650                    # 包围盒总宽（含圆角）；布局里 CURTAIN.innerHalf = 0.333（略大于 B / 2，所以窗洞里的深度恒 ≤ 0.30）；第 4 轮：从 0.6558 加宽 0.9 cm（全部落在贴窗间墙的外缘），相邻两幅在窗间墙中线重叠约 1 cm
    rim = 0.006
    W = B - 2 * rim               # 杆处布的宽度
    tie_t, w_tie, w_hem = 0.30, 0.20, 0.34
    cols = 24
    ts = [0, 0.02, 0.04, 0.065, 0.10, 0.15, 0.20, 0.25, 0.285, 0.30, 0.32, 0.36, 0.42, 0.50, 0.58, 0.66, 0.74, 0.82, 0.91, 1.0]
    rows = len(ts)
    th = 0.025
    n_scallop = 3
    amp_max = 0.032

    def smooth(a, b, x):
        u = min(1.0, max(0.0, (x - a) / (b - a)))
        return u * u * (3 - 2 * u)

    def width(t):
        """布的宽度：外缘（贴墙一侧）固定在 W/2，内缘由这个宽度决定。"""
        if t >= 0.55:
            return W
        if t >= tie_t:
            return w_tie + (W - w_tie) * smooth(tie_t, 0.55, t)
        return w_tie + (w_hem - w_tie) * (1 - t / tie_t) ** 1.3

    def env(t):
        """褶皱振幅（米）的包络：往下渐深，系带处最大 3.2 cm，系带以下约 2.8 cm。第 4 轮：杆下 15 cm（t > 0.935）以上不再归零，
        两道深褶以约 40 % 的深度一直走到杆下 15 cm 处（0.80 → 0.935 只降到 0.40），再在最后 15 cm 里收到 0（杆处仍是挂环的平整），上半不再是一块平板。"""
        top = 0.40 * (1 - smooth(0.935, 1.0, t)) + 0.60 * (1 - smooth(0.80, 0.935, t))
        if t >= tie_t:
            return amp_max * (0.45 + 0.55 * math.exp(-(((t - tie_t) / 0.35) ** 2))) * top
        return 0.028

    def bounds(widths):
        tot = sum(widths)
        acc, out = 0.0, [0.0]
        for w_ in widths:
            acc += w_ / tot
            out.append(acc)
        return out

    B_UP = bounds([0.18, 0.10, 0.18, 0.18])   # 4 道褶，宽 10–18 cm（杆处），深度倍数见 M_UP
    M_UP = [1.0, 0.5, 0.95, 0.55]             # 每道褶"谷"的深度倍数：第 1、3 道明显更深
    B_LOW = bounds([0.36, 0.30, 0.34])        # 系带以下 3 道褶
    M_LOW = [1.0, 0.7, 0.9]

    def phase_of(u, bs):
        n = len(bs) - 1
        for k in range(n):
            if u <= bs[k + 1] + 1e-12:
                return k + (u - bs[k]) / (bs[k + 1] - bs[k])
        return float(n)

    def mult(phi, ms):
        """谷（Φ = k + 0.5）处取 ms[k]，脊（整数 Φ）处取相邻两谷的平均，中间余弦插值。"""
        n = len(ms)
        x = min(max(phi - 0.5, 0.0), n - 1.0)
        k = min(int(x), n - 2) if n > 1 else 0
        f = x - k
        f = (1 - math.cos(math.pi * f)) / 2
        return ms[k] * (1 - f) + ms[k + 1] * f

    def PHI(u, t):
        """褶相位（只随高度叠缓波，不含 u 的项，保证每道褶对称）。"""
        s_ = smooth(tie_t - 0.025, tie_t + 0.025, t)
        return (1 - s_) * phase_of(u, B_LOW) + s_ * phase_of(u, B_UP) + 0.10 * math.sin(2 * math.pi * (1.1 * t + 0.2))

    def lift(u, t):
        """下摆的扇形：拱朝下、尖角朝上，t < 0.06 内渐隐；u = 0 在尖角（抬高）上，拱心处正好是 0。"""
        if t >= 0.065:
            return 0.0
        sc = 1 - abs(math.sin(math.pi * n_scallop * u)) ** 0.8
        return 0.032 * sc * (1 - t / 0.065) ** 2

    def P(u, t):
        """面上一点（Blender 坐标）。u：0 = 自由内缘，1 = 贴墙外缘；t：0 = 下摆，1 = 杆。"""
        x = side * (W / 2 - width(t) * (1 - u))
        s_ = smooth(tie_t - 0.025, tie_t + 0.025, t)
        phi = PHI(u, t)
        m = (1 - s_) * mult(phase_of(u, B_LOW), M_LOW) + s_ * mult(phase_of(u, B_UP), M_UP)
        y = env(t) * m * math.cos(2 * math.pi * phi)
        z = rim + t * (H - 2 * rim) + lift(u, t)
        return Vector((x, y, z))

    bm = bmesh.new()
    F, Bk = {}, {}
    for j, t in enumerate(ts):
        for i in range(cols):
            u = i / (cols - 1)
            p = P(u, t)
            F[i, j] = bm.verts.new(p + Vector((0, th / 2, 0)))
            Bk[i, j] = bm.verts.new(p - Vector((0, th / 2, 0)))
    for j in range(rows - 1):
        for i in range(cols - 1):
            bm.faces.new((F[i, j], F[i + 1, j], F[i + 1, j + 1], F[i, j + 1]))
            bm.faces.new((Bk[i, j], Bk[i, j + 1], Bk[i + 1, j + 1], Bk[i + 1, j]))
    # 圆角边：沿周边加一圈中间顶点，向面内平面的外侧推出 rim
    peri = [(i, 0) for i in range(cols)] + [(cols - 1, j) for j in range(1, rows)] + [(i, rows - 1) for i in range(cols - 2, -1, -1)] + [(0, j) for j in range(rows - 2, 0, -1)]
    mids = []
    for (i, j) in peri:
        out = Vector((0, 0, 0))
        if j == 0:
            out += Vector((0, 0, -1))
        if j == rows - 1:
            out += Vector((0, 0, 1))
        if i == 0:
            out += Vector((-side, 0, 0))
        if i == cols - 1:
            out += Vector((side, 0, 0))
        p = (F[i, j].co + Bk[i, j].co) / 2 + out.normalized() * rim
        mids.append(bm.verts.new(p))
    n = len(peri)
    for k in range(n):
        (i0, j0), (i1, j1) = peri[k], peri[(k + 1) % n]
        bm.faces.new((F[i0, j0], F[i1, j1], mids[(k + 1) % n], mids[k]))
        bm.faces.new((mids[k], mids[(k + 1) % n], Bk[i1, j1], Bk[i0, j0]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.faces.index_update()
    cloth = kit.mesh_object("cloth", bm, "fabricSheer", smooth=75.0)  # 单一材质槽 + 平滑法线（kit.smooth_by_angle）
    # 系带：一条沿弧线下垂 6 cm 的布带，横束在布上（椭圆截面：Y 方向 5.6 cm、Z 方向 5 cm），颜色是更深一档的纱，不描边
    tie_z = rim + tie_t * (H - 2 * rim)
    x_in = side * (W / 2 - w_tie) - side * 0.012
    x_end = side * (W / 2 - 0.018)
    pts = []
    for k in range(9):
        s_ = k / 8
        pts.append((x_in + (x_end - x_in) * s_, 0.0, tie_z + 0.03 - 0.06 * 4 * s_ * (1 - s_)))
    ry_tie = amp_max + th / 2 + 0.012
    strap = kit.tube(kit.noline("tie"), pts, ry_tie, 0.025, "fabricSheerFold", seg=8, ref=(0, 0, 1))
    # 黄铜挂钩：系带靠墙一端的球头，后面一根短柱伸向墙（不碰墙，不超出布的包围盒）
    hz = pts[-1][2]
    ball = kit.blob(kit.nocast("hookBall"), 0.022, (x_end, 0.0, hz), "brass", subdiv=1)
    stem = kit.cyl(kit.nocast("hookStem"), 0.011, 0.05, (x_end, -0.025, hz), "brass", verts=10, bevel=0, rot=(90, 0, 0))
    return [cloth, strap, ball, stem]


@builder("curtain_l")
def curtain_l():
    return _curtain(+1)


@builder("curtain_r")
def curtain_r():
    return _curtain(-1)


# ── M2b：图书馆的家具 ──

@builder("chair_windsor", seat_y=kit.DIMS["seatHeight"])
def chair_windsor():
    """长桌边的高背 Windsor 椅（参考图 1）：座板 + 外撇的车削腿 + 一道连续的弓形背框，框里 7 根细杆从座板呈扇形散到弓上；奶油色坐垫。
    没有顶梁和圆耳（那是窗边矮椅的特征）。椅背顶 ≤ CHAIR_WINDSOR_TOP：对面座位看海的视线从它上面过。坐的人面朝 -Y，椅背在 +Y。"""
    h = kit.DIMS["seatHeight"]             # 0.40：坐垫顶
    top = kit.CHAIR_WINDSOR_TOP - 0.003    # 弓顶留 3 mm（float32 的包围盒不许越过上限）
    parts = [kit.rbox("cushion", (0.38, 0.36, 0.05), (0, -0.02, h - 0.025), "fabricCream", bevel=0.022, segments=3)]  # 0.35–0.40，四角更圆
    parts.append(kit.rbox("seat", (0.45, 0.42, 0.07), (0, 0, h - 0.065), "woodHoney", bevel=0.022, segments=2))       # 0.30–0.37：坐垫插进它 2 cm
    parts += _chair_legs(0.16, 0.145, 0.335, 7.0, verts=8, bead_z=0.18, bead_steps=8,
                         bead=[(0, -0.026), (0.024, -0.021), (0.031, 0), (0.024, 0.021), (0, 0.026)])
    parts += _chair_stretchers(0.16, 0.145, 0.335, 7.0, 0.12, verts=6, radius=0.012)
    # 弓形背框：从座板后缘两侧（埋在座板里）升起，在顶上合拢；整体向后仰 6.5 cm，俯视略向后弓 2 cm
    a, z0, y0 = 0.19, 0.33, 0.15
    rb = 0.013
    H = top - rb - z0
    def bow(t):
        c, sn = math.cos(t), math.sin(t)
        x = -a * math.copysign(abs(c) ** 0.75, c)
        u = sn ** 0.75
        return Vector((x, y0 + 0.065 * u + 0.02 * u * (1 - (x / a) ** 2), z0 + H * u))
    n = 14
    parts.append(kit.tube("bow", [bow(math.pi * i / n) for i in range(n + 1)], rb, 0.014, "woodHoney", seg=6, ref=(0, 1, 0)))
    # 7 根细杆：六棱柱，对边 2.1 cm（会投影）；下端埋进座板，上端伸到弓的中心线再过 4 mm
    for i in range(7):
        x0 = (i - 3) * 0.045
        xt = x0 * 1.3
        t = math.acos(max(-1.0, min(1.0, -math.copysign((abs(xt) / a) ** (1 / 0.75), xt))))
        p0, p1 = Vector((x0, 0.165, 0.33)), bow(t)
        p1 = p1 + (p1 - p0).normalized() * 0.004
        parts.append(kit.rod(f"spindle{i}", p0, p1, 0.0125, "woodHoney", verts=6))
    return kit.centre(parts, x=False)


@builder("table_long")
def table_long():
    """图书馆的长桌（3.6 × 1.1 × 0.66，尺寸读布局的 table-a）：5 cm 厚的桌面（woodTable：运行时画 5 条通长的板）+ 一圈退进的牙板 +
    四条车削腿（上段方、中段鼓、下段收细、小球脚）；长边牙板正中各一个抽屉面和黄铜钮。两条长边之间没有横撑（坐的人腿要伸进去）。"""
    w, d, h = kit.obstacle("table-a")
    th = 0.05
    # 桌面：棱边 2 cm 的单段 45° 倒角（5 cm 厚的板，倒角宽要 < 厚度的一半），长边每 0.5 m 一刀
    parts = [kit.chamfer_box("top", (w, d, th), (0, 0, h - th / 2), "woodTable", 0.02)]
    E = 0.02
    ah, at, inset = 0.09, 0.025, 0.06      # 牙板：高 9 cm、厚 2.5 cm，退进桌沿 6 cm
    z_a = h - th - ah                       # 牙板底 0.52：桌下净高
    blk, leg_in = 0.085, 0.10               # 腿上段的方块边长；腿心退进桌角 10 cm
    lx, ly = w / 2 - leg_in, d / 2 - leg_in
    leg = [(0, 0), (0.020, 0), (0.031, 0.010), (0.034, 0.026), (0.027, 0.045), (0.022, 0.058), (0.026, 0.075), (0.033, 0.20),
           (0.040, 0.36), (0.043, 0.42), (0.036, 0.455), (0.030, 0.47), (0.040, 0.482), (0.040, 0.51), (0, 0.51)]
    for i, (sx, sy) in enumerate([(-1, -1), (1, -1), (-1, 1), (1, 1)]):
        # 方块 0.49–0.63：上端插进桌面 2 cm，比牙板底低 3 cm；车削段 0–0.51 插进方块 2 cm
        parts.append(kit.rbox(f"legBlock{i}", (blk, blk, 0.14), (sx * lx, sy * ly, 0.56), "woodHoney", bevel=0.008, segments=1))
        parts.append(kit.lathe(f"leg{i}", leg, "woodHoney", steps=8, smooth=50.0, offset=(sx * lx, sy * ly, 0)))
    # 牙板在腿与腿之间，两头各插进方块 2 cm，上沿插进桌面 2 cm；外表面比方块外表面退进 2.5 mm（不共面）
    for i, sy in enumerate((-1, 1)):
        parts.append(kit.rbox(f"apronLong{i}", (2 * lx - blk + 2 * E, at, ah + E), (0, sy * (d / 2 - inset - at / 2), z_a + (ah + E) / 2), "woodHoney", bevel=0.004, segments=1))
        # 抽屉面：凸出牙板 8 mm 的板 + 黄铜圆钮
        yf = sy * (d / 2 - inset + 0.008)
        parts.append(kit.rbox(kit.nocast(f"drawer{i}"), (0.62, 0.02, 0.062), (0, yf - sy * 0.01, z_a + 0.045), "woodHoney", bevel=0.004, segments=1))
        parts.append(kit.blob(kit.nocast(f"knob{i}"), 0.013, (0, yf + sy * 0.004, z_a + 0.045), "brass", subdiv=1))
    for i, sx in enumerate((-1, 1)):
        parts.append(kit.rbox(f"apronShort{i}", (at, 2 * ly - blk + 2 * E, ah + E), (sx * (w / 2 - inset - at / 2), 0, z_a + (ah + E) / 2), "woodHoney", bevel=0.004, segments=1))
    return parts


@builder("armchair_reading", seat_y=kit.DIMS["seatHeight"])
def armchair_reading():
    """阅读角的扶手椅（参考图里没有，按同一位画师的手法：矮胖、圆润、软）：鼠尾草绿的软包座 / 靠背 / 两个卷边扶手 + 一块奶油色坐垫 + 四只短木脚。
    坐垫顶 = DIMS.seatHeight，靠背顶 0.84，扶手顶 0.58；坐的人面朝 -Y，靠背在 +Y（背面是一整块，不是空壳）。"""
    h = kit.DIMS["seatHeight"]
    parts = [kit.rbox("back", (0.70, 0.17, 0.60), (0, 0.253, 0.533), "fabricSage", bevel=0.05, segments=3, rot=(-6, 0, 0))]  # 向后仰 6°：约 0.226–0.84
    parts.append(kit.rbox("cushion", (0.48, 0.54, 0.13), (0, -0.075, h - 0.065), "fabricCream", bevel=0.045, segments=3))     # 0.27–0.40
    parts.append(kit.rbox("base", (0.70, 0.70, 0.22), (0, 0, 0.19), "fabricSage", bevel=0.04, segments=3))                    # 0.08–0.30
    for i, sx in enumerate((-1, 1)):
        parts.append(kit.rbox(f"arm{i}", (0.14, 0.62, 0.30), (sx * 0.29, -0.02, 0.37), "fabricSage", bevel=0.04, segments=2))  # 0.22–0.52
        parts.append(kit.cyl(f"armRoll{i}", 0.08, 0.61, (sx * 0.28, -0.03, 0.50), "fabricSage", verts=12, bevel=0.028, rot=(90, 0, 0)))  # 卷边：顶 0.58
    for i, (sx, sy) in enumerate([(-1, -1), (1, -1), (-1, 1), (1, 1)]):
        parts.append(kit.rod(f"foot{i}", (sx * 0.27, sy * 0.27, 0), (sx * 0.27, sy * 0.27, 0.12), 0.02, "woodHoney", verts=8, radius_top=0.032))  # 0–0.12：插进座 4 cm
    return kit.centre(parts, x=False)


@builder("side_table_round")
def side_table_round():
    """阅读角的小圆桌：圆桌面（直径和高读布局的 side-table）+ 一根车削的独柱 + 三只外撇的弯脚。"""
    w, _, h = kit.obstacle("side-table")
    R = w / 2
    # 桌面：上下沿的倒角比 40° 陡（与顶面 / 底面之间是硬边），否则顶面的法线会被边缘拉歪，整块桌面带一圈径向的明暗
    parts = [kit.lathe("top", [(0, h - 0.035), (R - 0.010, h - 0.035), (R, h - 0.022), (R, h - 0.010), (R - 0.006, h), (0, h)], "woodHoney", steps=24)]
    parts.append(kit.lathe("column", [
        (0, 0.13), (0.045, 0.13), (0.05, 0.15), (0.045, 0.17), (0.03, 0.20), (0.024, 0.26), (0.03, 0.33), (0.036, 0.37),
        (0.028, 0.40), (0.024, 0.42), (0.05, 0.455), (0.05, 0.485), (0, 0.485),
    ], "woodHoney", steps=10))  # 上端插进桌面 2 cm
    for i, deg in enumerate((-90, 30, 150)):
        c, s = math.cos(math.radians(deg)), math.sin(math.radians(deg))
        path = [(0.0, 0.165), (0.06, 0.17), (0.12, 0.15), (0.18, 0.10), (0.235, 0.048), (0.262, 0.018)]
        foot = kit.tube(f"foot{i}", [(r * c, r * s, z) for r, z in path], 0.016, 0.02, "woodHoney", seg=6, ref=(-s, c, 0))
        kit.centre([foot], x=False, y=False, floor=True)   # 弯脚末端的最低点落到地面
        parts.append(foot)
    return parts


# ── 构建与预览 ──

def build(only=None):
    kit.reset()
    roots, manifest, issues = [], {}, []
    for asset_id, (fn, seat_y) in BUILDERS.items():
        if only and asset_id not in only:
            continue
        kit.begin(asset_id)
        root = kit.asset(asset_id, fn())
        m = kit.measure(root)
        issues += [f"{asset_id}: {s}" for s in kit.check(root)]
        manifest[asset_id] = {**kit.to_gltf_box(m), "triangles": m["triangles"], "slots": m["slots"], **({"seatY": seat_y} if seat_y is not None else {})}
        roots.append(root)
    return roots, manifest, issues


def _look_at(cam, target, direction, dist):
    cam.location = target + direction.normalized() * dist
    cam.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()


def _setup_render(w, h):
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_WORKBENCH"
    sc.render.resolution_x, sc.render.resolution_y = w, h
    sc.render.image_settings.file_format = "PNG"
    sh = sc.display.shading
    sh.light = "STUDIO"
    sh.color_type = "MATERIAL"
    sh.show_cavity = True
    sh.show_object_outline = True
    sh.show_shadows = True
    world = bpy.data.worlds.new("w")
    world.color = (0.74, 0.86, 0.95)
    sc.world = world
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    bpy.context.collection.objects.link(cam)
    sc.camera = cam
    return sc, cam


def _floor(size, centre):
    bpy.ops.mesh.primitive_plane_add(size=size, location=(centre[0], centre[1], -0.002))
    f = bpy.context.active_object
    f.name = "preview_floor"
    m = bpy.data.materials.new("preview_floor")
    m.diffuse_color = (0.93, 0.85, 0.7, 1)
    f.data.materials.append(m)
    return f


def preview(roots):
    out = os.path.join(kit.ROOT, "blender", "out", "preview")
    os.makedirs(out, exist_ok=True)
    sc, cam = _setup_render(640, 640)
    cam.data.lens = 50
    floor = _floor(40, (0, 0))
    meshes = {r.name: [r] + list(r.children_recursive) for r in roots}
    for r in roots:
        m = kit.measure(r)
        lo, hi = Vector(m["min"]), Vector(m["max"])
        target = (lo + hi) / 2
        radius = (hi - lo).length / 2
        if r.name == "counter_window":  # 12 m 长：只看中间一小段
            target = Vector((0, 0, 0.45))
            radius = 1.5
        for other, objs in meshes.items():
            for o in objs:
                o.hide_render = other != r.name
        dist = radius / math.sin(cam.data.angle / 2) * 0.98
        floor.hide_render = False
        views = [("", Vector((-0.65, -1.0, 0.55))), ("_back", Vector((0.7, 1.0, 0.5)))]
        if r.name == "counter_window":  # 人坐的一侧是 +Y（glTF -Z），主图从那边看
            views = [("", Vector((-0.55, 1.0, 0.18))), ("_back", Vector((0.7, -1.0, 0.4)))]
            target = Vector((0, 0, 0.35))
            radius = 1.1
        for tag, direction in views:
            _look_at(cam, target, direction, dist)
            sc.render.filepath = os.path.join(out, r.name + tag + ".png")
            bpy.ops.render.render(write_still=True)
            print("preview", sc.render.filepath)


def lineup():
    """全部资产并排、真实相对尺寸：正交相机，前方三象限视角。counter_window 用截短到 2.4 m 的版本；原点不在最低点的（壁灯、垂叶绿植）抬到地面上。"""
    out = os.path.join(kit.ROOT, "blender", "out", "preview")
    os.makedirs(out, exist_ok=True)
    kit.reset()
    roots, x = [], 0.0
    for aid in BUILDERS:
        fn = BUILDERS[aid][0]
        kit.begin(aid)
        parts = fn(width=2.4) if aid == "counter_window" else fn()
        root = kit.asset(aid, parts)
        m = kit.measure(root)
        w = m["max"][0] - m["min"][0]
        root.location = (x - m["min"][0] + 0.0, 0, max(0.0, -m["min"][2]))
        x += w + 0.3
        roots.append(root)
    sc, cam = _setup_render(2400, 1000)
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = x * 1.02
    cam.data.clip_end = 200
    floor = _floor(60, (x / 2, 0))
    target = Vector((x / 2, 0, 1.0))
    _look_at(cam, target, Vector((-0.45, -1.0, 0.38)), 30)
    cam.data.shift_y = 0.0
    sc.render.filepath = os.path.join(out, "_lineup.png")
    bpy.ops.render.render(write_still=True)
    print("lineup", sc.render.filepath, "width", round(x, 2))


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    only = set(argv[argv.index("--only") + 1].split(",")) if "--only" in argv else None
    roots, manifest, issues = build(only)
    for k, v in manifest.items():
        size = [round(v["max"][i] - v["min"][i], 3) for i in range(3)]
        print(f"asset {k}: {v['triangles']} tris, size {size}, min {[round(x, 3) for x in v['min']]}, max {[round(x, 3) for x in v['max']]}, slots {v['slots']}")
    for s in issues:
        print("ISSUE", s)
    if "--preview" in argv:
        preview(roots)
        if not only:
            lineup()
        return
    if issues:
        raise SystemExit("asset checks failed")
    if only:  # 单件迭代：写到 blender/out，不碰要提交的完整 GLB
        out = os.path.join(kit.ROOT, "blender", "out")
        name = "furniture.partial"
    else:
        out = os.path.join(kit.ROOT, "public", "assets", "models")
        name = "furniture"
    kit.export_glb(os.path.join(out, name + ".glb"), roots)
    with open(os.path.join(out, name + ".manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")


main()
