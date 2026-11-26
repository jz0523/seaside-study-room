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
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bmesh  # noqa: E402
import bpy  # noqa: E402
import kit  # noqa: E402
import build_avatar  # noqa: E402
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
    """三本错开旋转的书：粉、蓝、奶油色封面。每本 = 厚书脊（投影）+ 略小一圈的纸页（投影）+ 上下两块薄封面板（_nocast）。
    每本只绕竖轴转，底面 = 下面各本厚度之和（一本平放在另一本上，不互相沉入：M2b 第 1 轮，原来每本沉进下一本 2 cm，转过角的封面会斜着切进上面那本的书页）；
    三本的厚度之和仍是 0.116，长宽、转角、偏移不变，所以包围盒不变。"""
    parts = []
    books = [  # (长 x, 宽 y, 厚, 绕 Z 角度, (dx, dy), 封面槽位)
        (0.24, 0.18, 0.042, 0.0, (0.0, 0.0), "bookRose"),
        (0.205, 0.16, 0.039, 12.0, (0.014, 0.008), "bookBlue"),
        (0.17, 0.13, 0.035, -10.0, (-0.012, -0.006), "fabricCream"),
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
        # 纸页：左右和前口各缩进 3 mm（封面只比书页外伸 3 mm），后端插进书脊；上下各插进封面板 3 mm
        px, py = rot(0, 0.0015)
        parts.append(kit.rbox(f"pages{i}", (L - 0.006, W - 0.009, T - 2 * tb + 0.006), (px, py, z0 + T / 2), "paper", bevel=0, rot=yaw))
        for name, zc in ((f"coverTop{i}", z0 + T - tb / 2), (f"coverBottom{i}", z0 + tb / 2)):
            cx, cy = rot(0, 0)
            parts.append(kit.rbox(kit.nocast(name), (L, W, tb), (cx, cy, zc), cover, bevel=0, rot=yaw))
        z0 += T  # 下一本平放在这一本上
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
    坐垫顶 = DIMS.seatHeight，靠背顶 0.84，扶手顶 0.58；坐的人面朝 -Y，靠背在 +Y（背面是一整块，不是空壳）。
    M2b 第 1 轮：扶手一直落到座的底面、比座的前脸靠前 2.5 cm，座夹在两个扶手之间（两侧各埋进扶手 8 cm）——原来扶手的圆角下沿在侧面与座的侧面几乎相切，
    描边外壳在那条切线上时隐时现，读成裙边上一行点状的缝线；卷边比扶手的外侧面凸出 2 cm（原来两者相切，同样的一行点）。"""
    h = kit.DIMS["seatHeight"]
    parts = [kit.rbox("back", (0.70, 0.17, 0.60), (0, 0.253, 0.533), "fabricSage", bevel=0.05, segments=3, rot=(-6, 0, 0))]  # 向后仰 6°：约 0.226–0.84
    parts.append(kit.rbox("cushion", (0.48, 0.54, 0.13), (0, -0.075, h - 0.065), "fabricCream", bevel=0.045, segments=3))     # 0.27–0.40
    parts.append(kit.rbox("base", (0.60, 0.67, 0.22), (0, 0.015, 0.19), "fabricSage", bevel=0.04, segments=3))                # 0.08–0.30；y -0.32–0.35
    for i, sx in enumerate((-1, 1)):
        parts.append(kit.rbox(f"arm{i}", (0.12, 0.635, 0.44), (sx * 0.28, -0.0275, 0.30), "fabricSage", bevel=0.04, segments=2))  # x 0.22–0.34，y -0.345–0.29，z 0.08–0.52
        parts.append(kit.cyl(f"armRoll{i}", 0.08, 0.625, (sx * 0.28, -0.0375, 0.50), "fabricSage", verts=12, bevel=0.028, rot=(90, 0, 0)))  # 卷边：顶 0.58，外侧 0.36，y -0.35–0.275
    for i, (sx, sy) in enumerate([(-1, -1), (1, -1), (-1, 1), (1, 1)]):
        parts.append(kit.rod(f"foot{i}", (sx * 0.27, sy * 0.27, 0), (sx * 0.27, sy * 0.27, 0.12), 0.02, "woodHoney", verts=8, radius_top=0.032))  # 0–0.12：插进座 / 扶手 4 cm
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


# ── M2b：书架和书架上的东西 ──

SHELF_PILASTER = 0.02     # 立板正面比书架的正面平面（檐口、台口的前沿）退进多少
SHELF_SEAM = 0.005        # 相邻两跨立板之间的缝（每块立板的外侧面比跨的边界退进一半）
SHELF_BOARD_FRONT = 0.035  # 第 1–4 层层板的前沿比正面平面退进多少（比立板正面再退 1.5 cm）；第 0 层（台口）的前沿就在正面平面上


@builder("bookshelf_bay")
def bookshelf_bay():
    """一跨书架（模数、进深、总高、层板高度全部读 layout.json 的 shelf）。正面朝 -Y（朝房间），背板贴 +Y。
    两侧立板从地面到顶（外侧面是完成面：西墙那一跨转 90° 后东侧立板露在外面）；深色的背板（woodDark：格子有深处，书才读得出来）；
    board0 = 矮柜的台口（顶面 = levels[0]），board1–4 = 层板（顶面 = levels[1..4]）；下部矮柜两扇门（框 + 退进 8 mm 的芯板）+ 黄铜钮 + 退进的踢脚；顶上的檐口。
    正面平面（y = -depth / 2）上只有檐口的冠和台口的前沿；立板正面退进 2 cm，门框再退 1 cm。
    檐口和台口两端各比跨宽短 2 mm（不与立板的外侧面共面）；相邻两跨的立板之间留 SHELF_SEAM 的缝（北墙不在阳光里），拼起来读成一整面书架。"""
    S = kit.SHELF
    W, D, H = S["bay"], S["depth"], S["height"]
    side, back_t, bt, lv = S["side"], S["back"], S["board"], S["levels"]
    F, B = -D / 2, D / 2
    E = 0.02
    inner = W - 2 * side                       # 两块立板之间的净宽
    y_side = F + SHELF_PILASTER                # 立板正面
    parts = []
    for i, sx in enumerate((-1, 1)):
        # 外侧面比跨的边界退进 SHELF_SEAM / 2、不倒角（M2b 第 1 轮：跨缝上的竖线是虚线）：原来相邻两跨的立板背靠背、正面共面，
        # 一块立板的描边外壳（屏幕空间外扩）盖到邻板的正面上，深度几乎相等，时隐时现成一行点。现在两板之间有一道 5 mm 的真缝，墨线落在缝里，是一条实线。
        # 内侧面的位置不变（层板净宽、门框、书排都照旧）；包围盒的宽由檐口和台口撑着（各比跨宽短 2 mm）。
        st = side - SHELF_SEAM / 2
        parts.append(kit.rbox(f"side{i}", (st, B - y_side, H - E), (sx * (W / 2 - side + st / 2), (y_side + B) / 2, (H - E) / 2), "woodHoney", bevel=0))
    # 背板：比立板的背面靠前 2 mm（不共面），两侧各插进立板 2 cm，上端插进檐口
    y_back = B - 0.002 - back_t
    # woodDark（M2b 第 1 轮）：格子要有"深处"——背板比立板暗约 50 级，书脊才从暗处读出来
    parts.append(kit.rbox("back", (inner + 2 * E, back_t, H - 0.10), (0, y_back + back_t / 2, 0.02 + (H - 0.10) / 2), "woodDark", bevel=0))
    y_b = y_back + E                           # 层板后沿：插进背板 2 cm
    for k in range(1, len(lv)):
        y0 = F + SHELF_BOARD_FRONT
        parts.append(kit.rbox(f"board{k}", (inner + 2 * E, y_b - y0, bt), (0, (y0 + y_b) / 2, lv[k] - bt / 2), "woodHoney", bevel=0.004, segments=1))
    # 层板底面的深色衬板（一个零件、四块）：比层板底面低 3 mm、前沿退进 4 mm，不描边、不投影——从下往上看到的层板底是 woodDark
    bm = bmesh.new()
    for k in range(1, len(lv)):
        y0 = F + SHELF_BOARD_FRONT + 0.004
        zb = lv[k] - bt
        bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation((0, (y0 + y_b) / 2, zb + 0.0045)) @ Matrix.Diagonal((inner + 2 * E, y_b - y0, 0.015, 1.0)))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    parts.append(kit.mesh_object(kit.nocast(kit.noline("shelfUnder")), bm, "woodDark", 0))
    # 台口：cabinetTop – levels[0]，前沿在正面平面上（比门框挑出 3 cm）
    ct = S["cabinetTop"]
    parts.append(kit.rbox("board0", (W - 0.004, y_b - F, lv[0] - ct), (0, (F + y_b) / 2, (lv[0] + ct) / 2), "woodHoney", bevel=0.006, segments=1))
    # 矮柜：芯板一整块（两扇门共用），门框各一个（凸出芯板 8 mm、埋进 2 cm），黄铜钮在两扇门相邻的边条上，踢脚退进门框 2.8 cm
    y_frame = F + 0.03
    y_panel = y_frame + 0.008
    parts.append(kit.rbox("doorPanel", (inner + 2 * E, 0.04, ct + E - 0.08), (0, y_panel + 0.02, 0.08 + (ct + E - 0.08) / 2), "woodHoney", bevel=0))
    dw = inner / 2 - 0.0045                    # 门框外廓宽：离立板 2.5 mm，两扇之间 4 mm
    for i, sx in enumerate((-1, 1)):
        cx = sx * (0.002 + dw / 2)
        parts.append(kit.frame(kit.noline(f"doorFrame{i}"), dw, ct - 0.11, 0.07, 0.028, (cx, y_frame + 0.014, 0.10 + (ct - 0.11) / 2), "woodHoney"))
        parts.append(kit.blob(kit.nocast(f"knob{i}"), 0.014, (sx * 0.037, y_frame - 0.004, 0.52), "brass", subdiv=1))
    # 门缝和嵌板线是实体（M2b 第 1 轮）：门框只比芯板凸出 8 mm，描边外壳在这么浅的台阶上只露出零星几段，读成虚线。
    # 所以门框不描边（_noline），在门框后面垫一层 woodDark 的条（比门框正面退 4 mm、比芯板凸 4 mm、埋进芯板 1.2 cm）：
    # 门洞里沿门框内缘露出 7 mm，两扇门之间 4 mm、门与立板之间 2.5 mm、台口下 1 cm、门下 1.5 cm。一个零件、五个盒子，不描边、不投影。
    reveal = 0.007
    z_lo, z_hi = 0.085, ct + 0.01
    x_out = inner / 2 + 0.01
    x_in = 0.002 + dw - 0.07 - reveal
    yl0, yl1 = y_frame + 0.004, y_panel + 0.012
    bm = bmesh.new()
    for (x0, x1, z0, z1) in (
        (-(0.002 + 0.07 + reveal), 0.002 + 0.07 + reveal, z_lo, z_hi),
        (-x_out, -x_in, z_lo, z_hi),
        (x_in, x_out, z_lo, z_hi),
        (-x_out, x_out, ct - 0.01 - 0.07 - reveal, z_hi),
        (-x_out, x_out, z_lo, 0.10 + 0.07 + reveal),
    ):
        bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation(((x0 + x1) / 2, (yl0 + yl1) / 2, (z0 + z1) / 2)) @ Matrix.Diagonal((x1 - x0, yl1 - yl0, z1 - z0, 1.0)))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    parts.append(kit.mesh_object(kit.nocast(kit.noline("doorLines")), bm, "woodDark", 0))
    parts.append(kit.rbox("kick", (inner + 2 * E, 0.10, 0.10), (0, y_panel + E + 0.05, 0.05), "woodDark", bevel=0))
    # 檐口：(y, z) 截面沿 X 挤出——上面一条挑到正面平面的冠，下面一道凹线脚，再下面是比立板正面凸出 7 mm 的横饰；后面一直到背板（书架的顶板）
    zc = H - S["cornice"]
    poly = [(y_b, zc), (y_b, H), (F, H), (F, H - 0.04), (F + 0.006, H - 0.058), (F + 0.013, H - 0.065), (F + 0.013, zc)]
    parts.append(kit.extrude_profile("cornice", poly, W - 0.004, "woodHoney", center=0.0, bevel=0.003))
    return parts


SPINES = ["bookBlue", "bookRose", "bookOchre", "bookTeal", "bookWine", "fabricCream"]
# 书脊色的抽取权重（M2b 第 1 轮：原来六色等权，蓝 + 粉占六成，读成糖果色；参考图里奶油 / 象牙约占一半，灰蓝和砖红是点缀）。
# "相邻两本不同色"下，颜色 i 的实际占比 ∝ w(1 − w)：下面的权重给出 奶油约 40 %、蓝 / 粉各约 15 %、赭 / 酒红各约 10 %、青绿约 8 %。
SPINE_WEIGHTS = {"fabricCream": 0.62, "bookBlue": 0.10, "bookRose": 0.10, "bookOchre": 0.065, "bookWine": 0.065, "bookTeal": 0.05}
SPINE_TARGET = {"fabricCream": 0.43, "bookBlue": 0.15, "bookRose": 0.15, "bookOchre": 0.10, "bookWine": 0.10, "bookTeal": 0.07}
SPINE_TRIES = 200
BOOK_ROW_FRONT = 0.095    # 每一排书的书脊前口平面：y = -BOOK_ROW_FRONT（glTF z = +0.095）；最深的那本的后口在 +0.095


def _book_row(seed, fill, open_end=None):
    """一排书（带种子的生成器）。从左到右排，每本一个不倒角的盒子：厚 2.4–5.5 cm、高 20–32 cm、深 14–19 cm，书脊朝 -Y 对齐到前口平面再各自退进 0–1.5 cm；
    书脊六色，相邻两本不同色，同色的书合并成一个零件；1–2 处斜靠（绕 Y 倾 8–14°，靠在邻书上，留出看得见的三角形空隙），整排的另有 0–1 处平放的一摞。
    fill = 这一排占 shelf.row.width 的比例；open_end = "right" / "left"：半排，空着的那一头最后一本向书堆斜靠。书之间留 1.5 mm 的缝，书底在 z = 0。
    返回零件列表（全部 _noline + _nocast：书架在背阴里，逐本描边太密）。相邻不同色在这里断言，失败则构建中止。"""
    R = kit.SHELF["row"]
    yF = -BOOK_ROW_FRONT

    def gen(cseed):
        """用颜色种子 cseed 生成一遍：几何只由 seed 决定（每次相同），颜色由 cseed 决定。返回 (boxes, seq)。"""
        rnd = random.Random(seed)
        W = R["width"] * fill - 0.008
        yF, depth_max = -BOOK_ROW_FRONT, 2 * BOOK_ROW_FRONT
        assert depth_max <= R["depth"] + 1e-9
        GAP = 0.0015
        boxes = []   # (槽位, 4×4 矩阵)：单位立方体 → 这本书
        seq = []     # 沿排的颜色顺序（断言相邻不同色用）

        crnd = random.Random(cseed)   # 颜色用自己的随机流：几何（每本的厚、高、深、斜靠）仍由 rnd 决定，和改权重之前逐本相同

        def pick(avoid):
            pool = [s for s in SPINES if s not in avoid]
            rnd.choice(pool)                     # 只为了让 rnd 的随机流和原来一样往前走
            return crnd.choices(pool, weights=[SPINE_WEIGHTS[s] for s in pool])[0]

        def dims():
            t = rnd.triangular(0.024, 0.055, 0.038)
            hgt = rnd.uniform(0.20, 0.32)
            sb = rnd.uniform(0.0, 0.015)
            dp = min(rnd.uniform(0.14, 0.19), depth_max - sb)
            return t, hgt, sb, dp

        def add(slot, cx, cz, t, hgt, sb, dp, angle=0.0, pivot=None):
            """angle = 绕 Y 的倾角（弧度，正 = 书顶倒向 +x）；pivot = 倾斜时着地的那条底边的 x。"""
            yc = yF + sb + dp / 2
            if pivot is None:
                m = Matrix.Translation((cx, yc, cz)) @ Matrix.Diagonal((t, dp, hgt, 1.0))
            else:
                local = Matrix.Translation((-math.copysign(t / 2, angle), 0, hgt / 2))   # 着地的底边在本地原点
                m = Matrix.Translation((pivot, yc, 0)) @ Matrix.Rotation(angle, 4, "Y") @ local @ Matrix.Diagonal((t, dp, hgt, 1.0))
            boxes.append((slot, m))
            seq.append(slot)

        lean_at = sorted([rnd.uniform(0.12, 0.42) * W] + ([rnd.uniform(0.58, 0.85) * W] if rnd.random() < 0.6 and not open_end else []))
        flat_at = rnd.uniform(0.3, 0.7) * W if (not open_end and rnd.random() < 0.7) else None
        x = 0.0
        first = True
        deepest_done = False
        while True:
            prev = seq[-1:]
            t, hgt, sb, dp = dims()
            if x + t > W:
                break
            if first and open_end == "left":
                # 左端空着：第一本向右斜靠在第二本上
                a = math.radians(rnd.uniform(9, 13))
                hgt = rnd.uniform(0.24, 0.29)
                pivot = x + t * math.cos(a)
                add(pick(prev), 0, 0, t, hgt, sb, dp, angle=a, pivot=pivot)
                t2, _, sb2, dp2 = dims()
                h2 = rnd.uniform(0.27, 0.32)
                x = pivot + min(hgt * math.sin(a), h2 * math.tan(a)) + 0.001
                add(pick(seq[-1:]), x + t2 / 2, h2 / 2, t2, h2, sb2, dp2)
                x += t2 + GAP
                first = False
                continue
            first = False
            if lean_at and x >= lean_at[0] and x + 0.2 < W:
                # 一本向右斜靠在下一本（够高的）上
                lean_at.pop(0)
                a = math.radians(rnd.uniform(8, 14))
                hgt = rnd.uniform(0.23, 0.29)
                pivot = x + t * math.cos(a)
                add(pick(prev), 0, 0, t, hgt, sb, dp, angle=a, pivot=pivot)
                t2, _, sb2, dp2 = dims()
                h2 = rnd.uniform(0.27, 0.32)
                x = pivot + min(hgt * math.sin(a), h2 * math.tan(a)) + 0.001
                add(pick(seq[-1:]), x + t2 / 2, h2 / 2, t2, h2, sb2, dp2)
                x += t2 + GAP
                continue
            if flat_at is not None and x >= flat_at and x + 0.30 < W:
                # 平放的一摞：两三本，长边沿 x，一本比一本短
                flat_at = None
                n = rnd.choice((2, 3))
                length = rnd.uniform(0.21, 0.24)
                z = 0.0
                left = seq[-1:]
                stack = []
                for k in range(n):
                    tk = rnd.uniform(0.028, 0.045)
                    lk = length - 0.015 * k - rnd.uniform(0, 0.01)
                    slot = pick(seq[-1:] + left)   # 不同于下面那本，也不同于摞左边那本
                    stack.append(slot)
                    add(slot, x + length / 2 + rnd.uniform(-0.004, 0.004), z + tk / 2, lk, tk, rnd.uniform(0.0, 0.012), rnd.uniform(0.15, 0.175))
                    z += tk + 0.0005
                x += length + GAP + 0.004
                # 摞右边那本不同于摞里的任何一本
                t2, h2, sb2, dp2 = dims()
                add(pick(stack), x + t2 / 2, h2 / 2, t2, h2, sb2, dp2)
                x += t2 + GAP
                continue
            if not deepest_done:   # 每排有一本书脊贴着前口平面、顶到最深：包围盒的进深恒为 0.19，前口平面的位置对每一排都一样
                sb, dp, deepest_done = 0.0, depth_max, True
            add(pick(prev), x + t / 2, hgt / 2, t, hgt, sb, dp)
            x += t + GAP
        if open_end == "right":
            # 右端空着：先一本够高的，再一本向左斜靠在它上面的
            t2, _, sb2, dp2 = dims()
            prev_h = rnd.uniform(0.27, 0.32)
            add(pick(seq[-1:]), x + t2 / 2, prev_h / 2, t2, prev_h, sb2, dp2)
            x += t2 + GAP
            t, _, sb, dp = dims()
            a = math.radians(rnd.uniform(9, 13))
            hgt = rnd.uniform(0.24, 0.29)
            pivot = (x - GAP) + min(hgt * math.sin(a), prev_h * math.tan(a)) + 0.001
            add(pick(seq[-1:]), 0, 0, t, hgt, sb, dp, angle=-a, pivot=pivot)
        return boxes, seq

    # 一排只有二十来本，单次抽样的占比离目标可以差很远（一排里 0 本赭、6 本酒红）：试 SPINE_TRIES 个颜色种子，取各色占比离 SPINE_TARGET 最近的那一次（确定性的）
    def score(seq_):
        return sum(abs(seq_.count(s_) / len(seq_) - SPINE_TARGET[s_]) for s_ in SPINES)
    boxes, seq = min((gen(seed * 7919 + k) for k in range(SPINE_TRIES)), key=lambda bs: score(bs[1]))
    for a_, b_ in zip(seq, seq[1:]):
        assert a_ != b_, f"book row seed {seed}: two neighbouring spines share {a_}"
    assert len(boxes) <= 33, f"book row seed {seed}: {len(boxes)} books is over the 400-triangle budget"
    print(f"book row seed {seed}: " + ", ".join(f"{s_} {seq.count(s_)}" for s_ in SPINES))
    parts = []
    for slot in SPINES:
        ms = [m for s, m in boxes if s == slot]
        if not ms:
            continue
        bm = bmesh.new()
        for m in ms:
            bmesh.ops.create_cube(bm, size=1.0, matrix=m)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        parts.append(kit.mesh_object(kit.nocast(kit.noline(f"spines_{slot}")), bm, slot, 0))
    kit.centre(parts, y=False)   # x 方向按自己的包围盒居中（半排也是）；y 不动：前口平面固定在 -BOOK_ROW_FRONT
    lo, hi = kit.bounds(parts)
    assert hi.x - lo.x <= R["width"] + 1e-6 and hi.z <= 0.34 and abs(lo.y - yF) < 1e-6 and abs(hi.y + yF) < 1e-6, f"book row seed {seed}: bounds {lo} {hi}"
    return parts


for _letter, _seed, _fill, _open in (("a", 11, 1.0, None), ("b", 23, 1.0, None), ("c", 37, 1.0, None), ("d", 58, 1.0, None), ("e", 71, 0.55, "right"), ("f", 94, 0.55, "left")):
    builder(f"book_row_{_letter}")(lambda seed=_seed, fill=_fill, open_end=_open: _book_row(seed, fill, open_end))


@builder("ladder_library")
def ladder_library():
    """靠在书架上的木梯：两根 5 × 3 cm 的边梁（上下端都是水平切口）+ 7 根 3 cm 圆踏棍，约 77°；顶端两个黄铜包头。
    朝向是例外（贴墙家具）：yaw 0 摆放时梯顶靠向北墙（世界 -z = glTF -Z = Blender +Y），所以梯脚在 -Y、顶端在 +Y。占地读布局的 ladder 矩形。"""
    w, d, h = kit.obstacle("ladder")
    rw = 0.052                         # 边梁在水平方向的宽（垂直于梁身约 5 cm）
    cap = 0.004                        # 黄铜包头比边梁每面大 4 mm
    k = (d - rw - cap) / h             # 梁身中心线 y(z) 的斜率：包头的后上角正好在 (d / 2, h)
    def yc(z):
        return -d / 2 + rw / 2 + k * z
    xr = w / 2 - 0.019                 # 边梁中心的 x：包头的外侧面正好在 ±w/2
    parts = []
    zt = h - 0.01
    rail = [(yc(0) - rw / 2, 0), (yc(0) + rw / 2, 0), (yc(zt) + rw / 2, zt), (yc(zt) - rw / 2, zt)]
    capp = [(yc(h - 0.10) - rw / 2 - cap, h - 0.10), (yc(h - 0.10) + rw / 2 + cap, h - 0.10), (yc(h) + rw / 2 + cap, h), (yc(h) - rw / 2 - cap, h)]
    for i, sx in enumerate((-1, 1)):
        parts.append(kit.extrude_profile(f"rail{i}", rail, 0.03, "woodHoney", center=sx * xr, bevel=0.004))
        parts.append(kit.extrude_profile(kit.nocast(f"hook{i}"), capp, 0.038, "brass", center=sx * xr, bevel=0))
    for i in range(7):
        z = 0.30 + 0.33 * i
        parts.append(kit.cyl(f"rung{i}", 0.015, 2 * xr + 0.01, (0, yc(z), z), "woodHoney", verts=8, bevel=0, rot=(0, 90, 0)))   # 两头各插进边梁 2 cm
    return parts


SCONCE_EMBED = 0.04   # 壁灯背板在安装平面（原点，= 书架的正面平面）后面的深度：2 cm 是立板退进的量，再埋进立板 2 cm


@builder("sconce_wall")
def sconce_wall():
    """书架立板上的黄铜壁灯：背板 + 一根向外向上的弯臂 + 朝下的发光小灯罩（pal.glow）+ 灯罩下沿的黄铜圈（中空：从下面看得见发光的罩口）+ 顶上的黄铜帽。
    原点是例外：在背板中心的安装平面上（不是地面）——摆放的 y 是背板中心的高度，z 是书架的正面平面；墙在 +Y（glTF -Z），灯伸向 -Y。"""
    parts = [kit.rbox("plate", (0.07, SCONCE_EMBED - 0.008, 0.22), (0, (SCONCE_EMBED + 0.008) / 2, 0), "brass", bevel=0.012, segments=1)]
    arm = [(0, 0.02, 0.03), (0, -0.02, 0.045), (0, -0.05, 0.09), (0, -0.078, 0.135), (0, -0.10, 0.15), (0, -0.115, 0.11)]   # 鹅颈：升过灯罩再弯下来，末端埋在黄铜帽里
    parts.append(kit.tube("arm", arm, 0.011, 0.012, "brass", seg=6, ref=(1, 0, 0)))
    ax = (0, -0.115, 0)
    zb = -0.075
    parts.append(kit.lathe("shade", [(0, zb), (0.071, zb), (0.075, zb + 0.012), (0.073, zb + 0.05), (0.058, zb + 0.10), (0.03, zb + 0.14), (0, zb + 0.15)], "glow", steps=12, offset=ax))
    parts.append(kit.lathe("rim", [(0.062, zb - 0.004), (0.076, zb - 0.01), (0.08, zb + 0.004), (0.068, zb + 0.016)], "brass", steps=12, offset=ax, loop=True))
    parts.append(kit.lathe("cap", [(0, zb + 0.13), (0.024, zb + 0.13), (0.026, zb + 0.155), (0.017, zb + 0.19), (0, zb + 0.20)], "brass", steps=8, smooth=50.0, offset=ax))
    return parts


@builder("picture_frame")
def picture_frame():
    """靠着书架背板站在层板上的小画框：深色木框 + 纸色画芯 + 画芯上平涂的海和岸；整体后倾 8°。"""
    w, h = 0.30, 0.25
    parts = [kit.frame("frame", w, h, 0.028, 0.026, (0, 0, h / 2), "woodDark")]
    parts.append(kit.rbox(kit.nocast("canvas"), (w - 0.036, 0.01, h - 0.036), (0, 0.004, h / 2), "paper", bevel=0))          # 正面比框的正面退进 1.2 cm
    parts.append(kit.rbox(kit.nocast(kit.noline("sea")), (w - 0.056, 0.006, 0.075), (0, -0.001, 0.028 + 0.0375), "bookBlue", bevel=0))   # 凸出画芯 3 mm
    parts.append(kit.rbox(kit.nocast(kit.noline("shore")), (0.105, 0.006, 0.05), (0.068, -0.003, 0.118), "leaf", bevel=0))               # 再凸出 2 mm
    kit.rotate(parts, "X", -8)
    return kit.centre(parts, floor=True)


@builder("book_open")
def book_open():
    """摊开在桌上的一本书：下面露一圈的封面（薄板）+ 两叠向两侧微微拱起的纸页。书脊沿 Y，读的人在 -Y 一侧。"""
    L, Wd = 0.34, 0.24
    parts = [kit.rbox(kit.nocast("cover"), (L, Wd, 0.008), (0, 0, 0.004), "bookRose", bevel=0)]
    half = [(0.003, 0.002), (L / 2 - 0.01, 0.002), (L / 2 - 0.01, 0.014), (0.125, 0.022), (0.075, 0.029), (0.035, 0.028), (0.003, 0.016)]
    for i, sx in enumerate((-1, 1)):
        poly = [(sx * x, z) for x, z in half]
        parts.append(kit.prism_y(f"pages{i}", poly if sx > 0 else poly[::-1], -Wd / 2 + 0.008, Wd / 2 - 0.008, "paper"))
    return parts


def _small_leaf_bm(bm, base, tip_dir, normal, length, width, thick=0.008):
    """一片小叶：压扁的八面体（8 个三角面）——叶柄、叶尖、左右两个宽点、上下两个厚度点。"""
    t = Vector(tip_dir).normalized()
    n = Vector(normal)
    n = (n - t * n.dot(t)).normalized()
    s = t.cross(n)
    b = Vector(base)
    mid = b + t * (length * 0.45)
    v = [bm.verts.new(p) for p in (b, mid + s * (width / 2), b + t * length, mid - s * (width / 2), mid + n * (thick / 2), mid - n * (thick / 2))]
    for k in range(4):
        bm.faces.new((v[k], v[(k + 1) % 4], v[4]))
        bm.faces.new((v[(k + 1) % 4], v[k], v[5]))


TRAILING_DROP = 0.125   # 垂叶绿植：垂到盆底以下的藤和叶全部在 y ≤ -TRAILING_DROP（glTF z ≥ +0.125）——盆的原点离层板前沿不超过 10 cm 就不会蹭到层板


@builder("plant_trailing")
def plant_trailing():
    """层板上的垂叶绿植：一只小白瓷盆 + 盆口的一团叶 + 6 条从盆沿垂到层板前沿以外、再垂下 0.3–0.6 m 的藤，每条藤上 6–9 片小叶。
    原点是例外：在盆底中心（垂下来的部分低于 z = 0，在 -Y 一侧）。藤、叶都不投影、不描边。"""
    rnd = random.Random(5)
    pot = kit.lathe("pot", [(0, 0), (0.045, 0), (0.055, 0.008), (0.068, 0.05), (0.072, 0.085), (0.068, 0.105), (0.071, 0.112), (0.066, 0.118), (0.058, 0.112), (0, 0.105)], "ceramic", steps=12, smooth=60.0)
    parts = [pot, kit.blob(kit.nocast(kit.noline("mound")), 1.0, (0, 0, 0.118), "leaf", scale=(0.068, 0.068, 0.04), subdiv=1)]
    vines = bmesh.new()
    leaves = {"leaf": bmesh.new(), "leafLight": bmesh.new()}
    xs = [-0.155, -0.095, -0.035, 0.03, 0.09, 0.15]
    lens = [0.34, 0.55, 0.42, 0.60, 0.30, 0.47]
    for i, (xd, ln) in enumerate(zip(xs, lens)):
        phi = math.radians(-90 + 70 * (xd / 0.155))
        yd = -TRAILING_DROP - 0.012 - 0.02 * rnd.random()
        path = [Vector((0.03 * math.cos(phi), 0.03 * math.sin(phi), 0.11)), Vector((0.074 * math.cos(phi), 0.074 * math.sin(phi), 0.125)),
                Vector((xd * 0.8, yd * 0.85, 0.105)), Vector((xd, yd, 0.03))]
        n = max(2, round(ln / 0.14))
        sway = rnd.uniform(-0.02, 0.02)
        for j in range(1, n + 1):
            u = j / n
            path.append(Vector((xd + sway * math.sin(u * 2.4 + i), yd - 0.006 * math.sin(u * 3 + i), 0.03 - (ln + 0.03) * u)))
        kit.tube_bm(vines, path, 0.006, 0.006, seg=3, ref=(-math.sin(phi), math.cos(phi), 0))
        # 小叶：沿垂下的那一段每隔约 7.5 cm 一片，左右交替，叶面朝房间（-Y）
        step, dist, side = 0.075, 0.03, 1 if i % 2 else -1
        for a, b in zip(path[2:], path[3:]):
            seg = (b - a).length
            while dist < seg:
                p = a + (b - a) * (dist / seg)
                tip = Vector((side * rnd.uniform(0.5, 0.9), -0.25, -1.0 + rnd.uniform(-0.1, 0.3)))
                slot = "leafLight" if rnd.random() < 0.3 else "leaf"
                _small_leaf_bm(leaves[slot], p + Vector((0, -0.004, 0)), tip, (0.25 * side, -1, 0.15), rnd.uniform(0.05, 0.065), rnd.uniform(0.034, 0.044))
                side = -side
                dist += step * rnd.uniform(0.85, 1.15)
            dist -= seg
    bmesh.ops.recalc_face_normals(vines, faces=vines.faces)
    parts.append(kit.mesh_object(kit.nocast(kit.noline("vines")), vines, "vineStem", 60.0))
    for slot, bm in leaves.items():
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        parts.append(kit.mesh_object(kit.nocast(kit.noline(f"leaves_{slot}")), bm, slot, 0))
    # 低于盆底的东西（要从层板前沿外面垂下去）都在 y ≤ -(TRAILING_DROP - 1 cm)
    worst = max((v.co.y for o in parts[2:] for v in o.data.vertices if v.co.z < 0.005), default=-1.0)
    assert worst <= -(TRAILING_DROP - 0.01), f"plant_trailing: something below the pot reaches back to y = {worst:.3f}"
    return parts


# ── M2b：龟背竹（Blender 脚本做的，不是 Tripo）──

# 叶缘到叶柄点的距离（× 叶的半宽），按与叶尖方向的夹角（度）给：心形——叶尖最远，两侧 = 半宽，后面两个圆裂片之间收回到叶柄点
MONSTERA_R = [(0, 1.75), (20, 1.47), (45, 1.16), (70, 1.03), (90, 1.0), (120, 0.98), (150, 0.90), (168, 0.58), (180, 0.0)]


def _monstera_r(deg):
    for (a0, r0), (a1, r1) in zip(MONSTERA_R, MONSTERA_R[1:]):
        if deg <= a1:
            return r0 + (r1 - r0) * (deg - a0) / (a1 - a0)
    return 0.0


def _monstera_leaf(bm, attach, az, pitch, width, cuts, roll=0.0, droop=0.22, cup=0.12, thick=0.015):
    """一片龟背竹叶（加进 bm）：心形轮廓，每侧 cuts 道从叶缘切向中脉的深裂口（到约 60 % 处；cuts = 0 是不裂的嫩叶），
    向叶尖和两侧微微下垂的薄片；实体：中脉处厚 thick，叶缘厚约一半。
    attach = 叶柄点（世界坐标）；az = 叶尖指向的方位角（度，0 = +X，-90 = -Y 即朝房间）；pitch = 叶面下倾的角度（度）；width = 叶宽。"""
    hw = width / 2
    bounds = {4: [0, 38, 70, 102, 136, 180], 3: [0, 42, 82, 124, 180], 0: [0, 40, 80, 120, 150, 180]}[cuts]
    delta = 4.0 if cuts else 0.0   # 裂口在叶缘处的半张角（度）
    k_in = 0.42                    # 裂口的尖在叶缘距离的 42 % 处
    n_lobe = len(bounds) - 1
    Lt = _monstera_r(0) * hw

    def P(deg, k=1.0):
        r = _monstera_r(deg) * hw * k
        return (r * math.sin(math.radians(deg)), r * math.cos(math.radians(deg)))

    index, pts, tris = {}, [], []

    def vid(p):
        key = (round(p[0], 5), round(p[1], 5))
        if key not in index:
            index[key] = len(pts)
            pts.append(p)
        return index[key]

    def tri(a, b, c):
        ia, ib, ic = vid(a), vid(b), vid(c)
        if len({ia, ib, ic}) == 3:
            tris.append((ia, ib, ic))

    for side in (1, -1):
        def S(p):
            return (side * p[0], p[1])
        for j in range(n_lobe):
            first, last = j == 0, j == n_lobe - 1
            corner = 0.94 if cuts else 1.0
            a, b = S(P(bounds[j], k_in)), S(P(bounds[j + 1], k_in))
            c0 = S(P(bounds[j] + (0 if first else delta), 1.0 if first else corner))
            c1 = S(P((bounds[j] + bounds[j + 1]) / 2))
            c2 = S(P(bounds[j + 1] - (0 if last else delta), 1.0 if last else corner))
            ma, mb = (0.0, max(0.0, a[1])), (0.0, max(0.0, b[1]))   # 中脉上的点；叶柄点后面的裂片都接到叶柄点
            tri(a, c0, c1)
            tri(a, c1, b)
            tri(b, c1, c2)
            tri(ma, a, b)
            tri(ma, b, mb)
    # 叶缘 = 只属于一个三角形的边
    count = {}
    for t in tris:
        for u, v in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0])):
            count[(min(u, v), max(u, v))] = count.get((min(u, v), max(u, v)), 0) + 1
    rim = [e for e, c in count.items() if c == 1]
    on_rim = {i for e in rim for i in e}
    assert all(c <= 2 for c in count.values())

    a_, p_, r_ = math.radians(az), math.radians(pitch), math.radians(roll)
    tip = Vector((math.cos(a_) * math.cos(p_), math.sin(a_) * math.cos(p_), -math.sin(p_)))
    nor = Vector((math.cos(a_) * math.sin(p_), math.sin(a_) * math.sin(p_), math.cos(p_)))
    sid = tip.cross(nor)
    sid, nor = sid * math.cos(r_) + nor * math.sin(r_), nor * math.cos(r_) - sid * math.sin(r_)
    base = Vector(attach)

    def world(i, sign):
        x, y = pts[i]
        h = (thick * 0.27 if i in on_rim else thick / 2) * sign
        z = -droop * y * y / Lt * (1.0 if y > 0 else 0.6) - cup * x * x / hw + h
        return base + sid * x + tip * y + nor * z

    top = [bm.verts.new(world(i, 1)) for i in range(len(pts))]
    bot = [bm.verts.new(world(i, -1)) for i in range(len(pts))]
    for i, j, k in tris:
        bm.faces.new((top[i], top[j], top[k]))
        bm.faces.new((bot[k], bot[j], bot[i]))
    for u, v in rim:
        bm.faces.new((top[u], top[v], bot[v], bot[u]))
    return tip, nor


@builder("plant_monstera")
def plant_monstera():
    """阅读角西墙边的大龟背竹：圆润的白瓷盆 + 盆里的土 + 7 片带裂口的大叶 + 2 片不裂的嫩叶，叶柄从盆中央向四周和上方散开。总高约 1.25。
    最茂盛的一面朝 -Y（glTF +Z）；朝 -X 的一侧收着（摆在布局的 plant-monstera 矩形中心、yaw 0 时那边 0.4 m 外就是西墙）。
    原点在盆底中心（叶子的包围盒不以它居中）。叶片和叶柄都是薄片 / 细管：_nocast。"""
    body = _smooth_profile([(0.125, 0), (0.15, 0.012), (0.195, 0.09), (0.222, 0.19), (0.215, 0.28), (0.198, 0.345), (0.2, 0.37), (0.192, 0.38)], per_seg=[1, 2, 2, 2, 2, 1, 1])
    pot = kit.lathe("pot", [(0, 0), *body, (0.178, 0.372), (0.174, 0.31), (0, 0.31)], "ceramic", steps=20, smooth=85.0)
    soil = kit.lathe("soil", [(0, 0.29), (0.19, 0.29), (0.19, 0.338), (0.10, 0.347), (0, 0.35)], "woodDark", steps=12, smooth=50.0)
    # (方位角, 叶柄点离轴线的距离, 叶柄点高度, 下倾角, 叶宽, 每侧裂口数, 槽位, 绕中脉的滚转)
    leaves = [
        (-90, 0.24, 0.90, 48, 0.40, 4, "leaf", 0),
        (-30, 0.26, 1.04, 36, 0.38, 4, "leaf", 8),
        (-140, 0.16, 1.00, 40, 0.34, 4, "leaf", -8),
        (15, 0.26, 0.74, 46, 0.34, 3, "leafOlive", 0),
        (140, 0.08, 1.10, 26, 0.30, 3, "leaf", 0),
        (70, 0.14, 1.20, 20, 0.34, 4, "leaf", 0),
        (-110, 0.20, 0.60, 60, 0.30, 3, "leafOlive", 10),
        (-60, 0.05, 1.14, 18, 0.18, 0, "leafLight", 0),
        (110, 0.10, 0.82, 35, 0.16, 0, "leafLight", 0),
    ]
    meshes = {}
    stems = bmesh.new()
    for i, (az, r, z, pitch, width, cuts, slot, roll) in enumerate(leaves):
        a = math.radians(az)
        attach = Vector((r * math.cos(a), r * math.sin(a), z))
        tip, nor = _monstera_leaf(meshes.setdefault(slot, bmesh.new()), attach, az, pitch, width, cuts, roll=roll)
        # 叶柄：从土面到叶柄点的一条二次贝塞尔（先往上、再向外），末端沿中脉埋进叶片 3 cm
        s0 = Vector((0.06 * math.cos(a + 0.5 * i), 0.06 * math.sin(a + 0.5 * i), 0.32))
        s2 = attach + tip * 0.03 - nor * 0.002
        s1 = Vector((s0.x + 0.25 * (s2.x - s0.x), s0.y + 0.25 * (s2.y - s0.y), s0.z + 0.8 * (s2.z - s0.z)))
        path = [s0 * (1 - u) ** 2 + s1 * (2 * u * (1 - u)) + s2 * u ** 2 for u in (k / 5 for k in range(6))]
        kit.tube_bm(stems, path, 0.009, 0.009, seg=5, ref=(-math.sin(a), math.cos(a), 0))
    bmesh.ops.recalc_face_normals(stems, faces=stems.faces)
    parts = [pot, soil, kit.mesh_object(kit.nocast("stems"), stems, "vineStem", 60.0)]
    for slot, bm in meshes.items():
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        parts.append(kit.mesh_object(kit.nocast(f"leaves_{slot}"), bm, slot, 40.0))
    return parts


# ── M2c 批次 A：休息室 ──

def _splayed_legs(top_x, top_y, top_z, splay, r_bot=0.016, r_top=0.024, verts=8, slot="woodHoney"):
    """四条外撇的锥形圆腿（kit.rod：侧面平滑、每条 28 个三角面，没有车削珠节——吧台凳和茶几用）。腿顶的轴心在 (±top_x, ±top_y, top_z)，
    向下在 x、y 两个方向各外撇 splay 度；最低的边沿落在 z = 0。高度 z 处腿心离轴线的距离（每个方向）= top + (top_z - z) * tan(splay)。零件名 leg0–3。"""
    tn = math.tan(math.radians(splay))
    parts = []
    for i, (sx, sy) in enumerate([(-1, -1), (1, -1), (-1, 1), (1, 1)]):
        leg = kit.rod(f"leg{i}", (sx * (top_x + top_z * tn), sy * (top_y + top_z * tn), 0), (sx * top_x, sy * top_y, top_z), r_bot, slot, verts=verts, radius_top=r_top)
        kit.centre([leg], x=False, y=False, floor=True)
        parts.append(leg)
    return parts

@builder("sofa_two", seat_y=kit.seat_height("sofa"))
def sofa_two():
    """休息室的双人沙发（占地读布局的 sofa-a：2.0 × 0.9，高 0.75）：亚麻色的座、靠背、两个卷边扶手（和阅读角扶手椅同一种做法：扶手落到座的底面，
    座夹在两个扶手之间）+ 两块奶油色坐垫（cushion / cushionR，顶面 = 座高 0.38，中间一道 2 cm 的缝）+ 两只靠枕（海青、珊瑚）+ 六只木脚。
    坐的人面朝 -Y，靠背在 +Y；背面和侧面都是整块的面（玩家会从门口走过来看到）。"""
    w, d, h = kit.obstacle("sofa-a")
    seat = kit.seat_height("sofa")
    hw = w / 2
    xa = hw - 0.105                                    # 扶手盒中心：x 0.805–0.985；卷边的外侧到 0.99
    xb = xa - 0.09 + 0.025                             # 座 / 靠背的半宽：两侧各埋进扶手 2.5 cm
    parts = [kit.rbox("back", (2 * xb, 0.20, 0.54), (0, 0.32, h - 0.285), "linen", bevel=0.06, segments=3, rot=(-6, 0, 0))]  # 向后仰 6°：顶约 0.744
    parts.append(kit.rbox("base", (2 * xb, 0.84, 0.20), (0, 0, 0.18), "linen", bevel=0.03, segments=2))                    # 0.08–0.28
    for i, sx in enumerate((-1, 1)):
        parts.append(kit.rbox(f"arm{i}", (0.18, 0.87, 0.44), (sx * xa, -0.005, 0.30), "linen", bevel=0.045, segments=2))    # z 0.08–0.52
        parts.append(kit.cyl(f"armRoll{i}", 0.095, 0.86, (sx * xa, -0.012, 0.50), "linen", verts=12, bevel=0.03, rot=(90, 0, 0)))  # 卷边：顶 0.595
        # 坐垫：x 0.01–0.825（埋进扶手 2 cm），y -0.435–0.24（埋进靠背 ≥ 2.7 cm），z 0.24–seat（埋进座 4 cm）
        parts.append(kit.rbox("cushion" if sx < 0 else "cushionR", (0.815, 0.675, 0.14), (sx * 0.4175, -0.0975, seat - 0.07), "fabricCream", bevel=0.05, segments=3))
    # 靠枕：斜靠在靠背和扶手的夹角里，下沿沉进坐垫约 3 cm
    parts.append(kit.rbox("pillow0", (0.34, 0.13, 0.34), (-0.57, 0.14, seat + 0.15), "seaCloth", bevel=0.055, segments=3, rot=(-20, 0, 8)))
    parts.append(kit.rbox("pillow1", (0.31, 0.12, 0.31), (0.59, 0.145, seat + 0.135), "fabricCoral", bevel=0.05, segments=3, rot=(-16, 0, -11)))
    for i, (fx, fy) in enumerate([(-0.86, -0.34), (0.86, -0.34), (-0.86, 0.34), (0.86, 0.34), (0, -0.34), (0, 0.34)]):
        parts.append(kit.rod(f"foot{i}", (fx, fy, 0), (fx, fy, 0.12), 0.022, "woodHoney", verts=8, radius_top=0.034))       # 0–0.12：插进座 / 扶手 4 cm
    kit.centre(parts, x=False)
    lo, hi = kit.bounds(parts)
    assert hi.x - lo.x <= w and hi.y - lo.y <= d and hi.z <= h, f"sofa_two: bounds {lo} {hi} exceed the layout's sofa-a box"
    return parts


@builder("beanbag")
def beanbag():
    """懒人沙发：一只压扁的水滴，顶上有一个坐出来的窝（窝底 = 座高 0.25，正在原点上方）。后面（+Y）高起来当靠背（0.60），前面的沿只有 0.40。
    做法：每个方位角一条 (半径, 高度) 的截面线，从底面中心绕到窝底；前、后两条截面按方位角混合。一个零件，全部平滑着色，底面是平的。"""
    seat = kit.seat_height("bean")
    back = [(0.0, 0.0), (0.30, 0.0), (0.42, 0.05), (0.45, 0.18), (0.42, 0.36), (0.34, 0.52), (0.25, 0.60), (0.16, 0.54), (0.08, 0.34), (0.0, seat)]
    front = [(0.0, 0.0), (0.30, 0.0), (0.42, 0.05), (0.45, 0.16), (0.43, 0.27), (0.37, 0.35), (0.28, 0.40), (0.18, 0.36), (0.09, 0.28), (0.0, seat)]
    per = [1, 1, 1, 2, 2, 2, 2, 2, 1]
    pb, pf = _smooth_profile(back, per), _smooth_profile(front, per)
    assert len(pb) == len(pf)
    steps = 20
    bm = bmesh.new()
    rings = []
    for (rb, zb), (rf, zf) in zip(pb, pf):
        if rb < 1e-6 and rf < 1e-6:
            rings.append([bm.verts.new((0.0, 0.0, (zb + zf) / 2))])
            continue
        ring = []
        for i in range(steps):
            a = 2 * math.pi * i / steps
            u = 0.5 + 0.5 * math.sin(a)             # 0 = 正前（-Y），1 = 正后（+Y）
            u = u * u * (3 - 2 * u)
            r, z = rf + (rb - rf) * u, zf + (zb - zf) * u
            r *= 1.0 + 0.035 * math.cos(3 * a + 0.6)  # 不是正圆：三道很浅的鼓包（包围盒仍由最大半径 0.45 × 1.035 之内的点决定，下面再量）
            ring.append(bm.verts.new((r * math.cos(a), r * math.sin(a), max(0.0, z))))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for i in range(steps):
            j = (i + 1) % steps
            if len(a) == 1:
                bm.faces.new((a[0], b[i], b[j]))
            elif len(b) == 1:
                bm.faces.new((a[i], b[0], a[j]))
            else:
                bm.faces.new((a[i], b[i], b[j], a[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    body = kit.mesh_object("body", bm, "seaCloth", 60.0)
    # 占地缩到 0.90 × 0.90 以内（鼓包让最大半径略超过 0.45）
    lo, hi = kit.bounds([body])
    k = 0.9 / max(hi.x - lo.x, hi.y - lo.y)
    body.data.transform(Matrix.Diagonal((k, k, 1.0, 1.0)))
    body.data.update()
    return kit.centre([body])


@builder("stool_bar")
def stool_bar():
    """吧台凳：圆木座 + 海青色的薄坐垫（cushion，顶面 = 座高 0.62）+ 四条外撇的锥形腿 + 一圈黄铜脚踏。"""
    seat = kit.seat_height("stool")
    parts = [kit.lathe("cushion", [(0, seat - 0.035), (0.150, seat - 0.035), (0.165, seat - 0.025), (0.165, seat - 0.012), (0.150, seat), (0, seat)], "seaCloth", steps=16)]
    parts.append(kit.lathe("seat", [(0, seat - 0.075), (0.156, seat - 0.075), (0.172, seat - 0.062), (0.172, seat - 0.028), (0.160, seat - 0.015), (0, seat - 0.015)], "woodHoney", steps=16))
    L, splay, top = seat - 0.05, 7.0, 0.085
    parts += _splayed_legs(top, top, L, splay, r_bot=0.016, r_top=0.022)   # 腿顶 0.57：插进座板 2.5 cm
    # 脚踏圈：离地 0.22，穿过四条腿的中心（圆的半径 = 腿心到轴线的距离）；截面直径 2.2 cm
    zr = 0.22
    R = (top + (L - zr) * math.tan(math.radians(splay))) * math.sqrt(2)
    r = 0.011
    parts.append(kit.lathe("ring", [(R + r * math.cos(a), zr + r * math.sin(a)) for a in (2 * math.pi * k / 5 for k in range(5))], "brass", steps=16, smooth=80.0, loop=True))
    return parts


@builder("bar_counter")
def bar_counter():
    """面海的窄吧台（宽、深、高读布局的 bar-counter）：6 cm 厚的台面 + 两端和中间三块立板 + 靠海一侧（-Y = glTF +Z）台面下和离地 15 cm 的两根横档。
    朝凳子的一侧（+Y = glTF -Z）是敞开的：坐的人的腿伸进去。"""
    w, d, h = kit.obstacle("bar-counter")
    th = 0.06
    parts = [kit.chamfer_box("top", (w, d, th), (0, 0, h - th / 2), "woodHoney", 0.02)]
    xs = (-(w / 2 - 0.12), 0.0, w / 2 - 0.12)
    for i, x in enumerate(xs):
        parts.append(kit.rbox(f"panel{i}", (0.05, d - 0.07, h - th + 0.02), (x, -0.005, (h - th + 0.02) / 2), "woodHoney", bevel=0.006, segments=1))   # 上端插进台面 2 cm
    span = xs[2] - xs[0]
    y_rail = -(d / 2 - 0.07)
    parts.append(kit.rbox("railTop", (span, 0.03, 0.11), (0, y_rail, h - th - 0.035), "woodHoney", bevel=0.004, segments=1))   # 0.80–0.91：上沿插进台面 2 cm，两头埋在端板里
    parts.append(kit.rbox("railLow", (span, 0.03, 0.06), (0, y_rail, 0.18), "woodHoney", bevel=0.004, segments=1))
    return parts


def _cabinet_doors(n, x0, x1, z0, z1, y_frame, bar=0.07, reveal=0.007, gap=0.006, slot="woodHoney", line_slot="woodDark"):
    """一排 n 扇平开门（和书架矮柜同一种做法）：门框各一个（_noline，凸出芯板 8 mm、埋进 2 cm）+ 门框后面一层深色的实体"门缝线"（一个零件，_noline + _nocast）+
    成对的门相邻的边条上各一颗黄铜钮。门洞是 x0–x1、z0–z1，门框正面在 y_frame（芯板的正面在 y_frame + 8 mm，调用者自己建）。返回零件列表。"""
    parts = []
    y_panel = y_frame + 0.008
    pitch = (x1 - x0) / n
    dw = pitch - gap
    bm = bmesh.new()
    def box(xa, xb, za, zb):
        ya, yb = y_frame + 0.004, y_panel + 0.012
        bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation(((xa + xb) / 2, (ya + yb) / 2, (za + zb) / 2)) @ Matrix.Diagonal((xb - xa, yb - ya, zb - za, 1.0)))
    for i in range(n):
        cx = x0 + pitch * (i + 0.5)
        parts.append(kit.frame(kit.noline(f"doorFrame{i}"), dw, z1 - z0, bar, 0.028, (cx, y_frame + 0.014, (z0 + z1) / 2), slot))
        side = 1 if i % 2 == 0 else -1          # 成对开：偶数扇的钮在右边条上，奇数扇的在左边条上
        parts.append(kit.blob(kit.nocast(f"knob{i}"), 0.014, (cx + side * (dw / 2 - bar / 2), y_frame - 0.004, z0 + (z1 - z0) * 0.62), "brass", subdiv=1))
    half = gap / 2 + bar + reveal
    for i in range(n + 1):                       # 每条门缝一根竖条（两端的只有半根）
        x = x0 + pitch * i
        box(max(x - half, x0 - 0.008), min(x + half, x1 + 0.008), z0 - 0.012, z1 + 0.012)
    box(x0 - 0.008, x1 + 0.008, z1 - bar - reveal, z1 + 0.012)
    box(x0 - 0.008, x1 + 0.008, z0 - 0.012, z0 + bar + reveal)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    parts.append(kit.mesh_object(kit.nocast(kit.noline("doorLines")), bm, line_slot, 0))
    return parts


@builder("tea_counter")
def tea_counter():
    """茶水台（宽、深、高读布局的 tea-counter）：带四扇门的矮柜（门的做法同书架矮柜）+ 退进的深色踢脚 + 4.5 cm 厚、前沿挑出的蜜色台面。
    正面朝 -Y（glTF +Z，朝房间），背面贴墙（与布局矩形的后沿齐平）。"""
    w, d, h = kit.obstacle("tea-counter")
    F = -d / 2
    th = 0.045
    y_frame = F + 0.022                       # 门框正面：台面前沿挑出 2.2 cm
    y_panel = y_frame + 0.008
    parts = [kit.chamfer_box("top", (w, d, th), (0, 0, h - th / 2), "woodHoney", 0.015, max_seg=0.75)]
    zb0, zb1 = 0.06, h - th + 0.02            # 柜身：上端插进台面 2 cm
    parts.append(kit.rbox("body", (w - 0.04, d / 2 - y_panel, zb1 - zb0), (0, (y_panel + d / 2) / 2, (zb0 + zb1) / 2), "woodHoney", bevel=0))
    parts.append(kit.rbox("kick", (w - 0.12, d - 0.10, 0.10), (0, 0.03, 0.05), "woodDark", bevel=0))   # 0–0.10：比门框退进 5.8 cm，插进柜身 4 cm
    parts += _cabinet_doors(4, -(w / 2 - 0.06), w / 2 - 0.06, 0.12, h - th - 0.03, y_frame)
    return parts


def _cup_profile(k=1.0):
    """茶杯的截面（半径, 高度）：实心的旋转体，杯口里面凹下去一截（杯里的"茶面"在 0.75 高处）。k = 整体缩放。"""
    return [(r * k, z * k) for r, z in [(0, 0), (0.024, 0), (0.037, 0.05), (0.037, 0.056), (0.031, 0.05), (0, 0.042)]]


def _cup_handle(name, centre, yaw_deg, z0, slot="ceramic"):
    """杯把：一条扁带（径向厚 1 cm、宽 2.1 cm，所以包围盒最薄处 ≥ 2 cm，可以投影）弯成的环，两头埋进杯壁。centre = 杯的轴线 (x, y)，z0 = 杯底高度。"""
    a = math.radians(yaw_deg)
    c, s = math.cos(a), math.sin(a)
    path = [(0.028, 0.044), (0.047, 0.044), (0.052, 0.03), (0.044, 0.016), (0.026, 0.014)]
    return kit.tube(name, [(centre[0] + r * c, centre[1] + r * s, z0 + z) for r, z in path], 0.005, 0.0105, slot, seg=4, ref=(-s, c, 0))


@builder("tea_set")
def tea_set():
    """茶水台上的茶具：深色木托盘 + 白瓷茶壶（壶身和壶盖一个旋转体、壶嘴、扁带壶把）+ 三只白瓷杯。总高约 0.19。"""
    tz = 0.022
    parts = [kit.rbox("tray", (0.42, 0.30, tz), (0, 0, tz / 2), "woodDark", bevel=0.008, segments=1)]
    pot = [kit.lathe("pot", [(0, 0), (0.045, 0), (0.068, 0.025), (0.076, 0.06), (0.068, 0.095), (0.048, 0.112), (0.044, 0.118), (0.047, 0.124),
                             (0.03, 0.136), (0.01, 0.142), (0.014, 0.152), (0.009, 0.162), (0, 0.165)], "ceramic", steps=12, smooth=70.0)]
    pot.append(kit.tube("spout", [(-0.05, 0, 0.045), (-0.088, 0, 0.06), (-0.108, 0, 0.09), (-0.122, 0, 0.118)], 0.012, 0.012, "ceramic", seg=6, ref=(0, 1, 0)))
    pot.append(kit.tube("potHandle", [(0.055, 0, 0.102), (0.094, 0, 0.106), (0.112, 0, 0.078), (0.096, 0, 0.046), (0.06, 0, 0.036)], 0.007, 0.0105, "ceramic", seg=6, ref=(0, 1, 0)))
    kit.rotate(pot, "Z", 22)                  # 壶嘴略朝房间转
    kit.move(pot, (-0.07, 0.02, tz))
    parts += pot
    for i, (cx, cy, yaw) in enumerate([(0.10, -0.08, -40), (0.165, 0.02, 20), (0.095, 0.092, 75)]):
        parts.append(kit.lathe(f"cup{i}", _cup_profile(0.88), "ceramic", steps=10, smooth=60.0, offset=(cx, cy, tz)))
    lo, hi = kit.bounds(parts)
    assert hi.x <= 0.21 + 1e-6 and lo.x >= -0.21 - 1e-6, f"tea_set: something hangs over the tray in x ({lo.x:.3f} .. {hi.x:.3f})"
    return parts


@builder("tea_cup")
def tea_cup():
    """单只白瓷茶杯带小碟（吧台、茶几、露台边桌各一只）：碟 + 杯 + 扁带杯把。全部不描边（十来厘米的东西，墨线会糊成一团）。"""
    saucer = kit.lathe(kit.noline("saucer"), [(0, 0), (0.04, 0), (0.06, 0.017), (0.06, 0.021), (0, 0.008)], "ceramic", steps=8, smooth=60.0)
    cup = kit.lathe(kit.noline("cup"), _cup_profile(), "ceramic", steps=8, smooth=60.0, offset=(0, 0, 0.006))
    handle = _cup_handle(kit.noline("handle"), (0, 0), 0, 0.006)
    return [saucer, cup, handle]


@builder("snack_plate")
def snack_plate():
    """高脚点心盘：白瓷的脚、细颈和浅盘（一个旋转体）+ 四块马卡龙色的小点心（扁圆，各一个颜色；一块叠在上面）。全部不描边，点心不投影。"""
    parts = [kit.lathe(kit.noline("plate"), [(0, 0), (0.055, 0), (0.018, 0.02), (0.018, 0.048), (0.125, 0.06), (0.13, 0.068), (0, 0.062)], "ceramic", steps=16, smooth=60.0)]
    mac = [(0.0, 0.0), (0.024, 0.003), (0.028, 0.014), (0.024, 0.025), (0.0, 0.028)]
    spots = [(-0.05, -0.04, 0.060, "bookRose"), (0.055, -0.03, 0.060, "petalLilac"), (0.0, 0.055, 0.060, "bookOchre"), (0.004, 0.0, 0.084, "petalBlue")]
    for i, (x, y, z, slot) in enumerate(spots):
        parts.append(kit.lathe(kit.nocast(kit.noline(f"macaron{i}")), mac, slot, steps=8, smooth=70.0, offset=(x, y, z)))
    return parts


@builder("shelf_wall")
def shelf_wall():
    """茶水台上方的搁板 + 两只托架。原点是例外（规格里 origin "wall"）：在安装平面（墙面）上、背板 plate 的中心；墙在 +Y（glTF -Z），板伸向 -Y。
    板的顶面比原点高 wallShelf.rise、从墙面挑出 wallShelf.depth（layout.json）。plate 是埋在墙里的一条挂板（看不见；资产门靠它定原点），
    板和托架的后端各插进墙 2 cm。"""
    S = kit.WALL_SHELF
    rise, depth = S["rise"], S["depth"]
    E = kit.TRIM_EMBED
    bt = 0.035
    parts = [kit.rbox("plate", (1.5, 0.025, 2 * rise), (0, 0.002 + 0.0125, 0), "woodHoney", bevel=0)]            # 墙面后 2 mm–2.7 cm
    parts.append(kit.rbox("board", (1.6, depth + E, bt), (0, -(depth - E) / 2, rise - bt / 2), "woodHoney", bevel=0.006, segments=1))
    poly = [(E, -rise), (E, rise - bt + E), (-(depth - 0.04), rise - bt + E), (-(depth - 0.04), rise - bt - 0.02), (-0.03, -rise)]   # 上沿插进板 2 cm
    for i, x in enumerate((-0.6, 0.6)):
        parts.append(kit.extrude_profile(f"bracket{i}", poly, 0.03, "woodHoney", center=x, bevel=0))
    return parts


@builder("coffee_table")
def coffee_table():
    """沙发 A 前的矮茶几（宽、深、高读布局的 coffee-table）：4 cm 厚的台面 + 四条外撇的锥形腿 + 台面下一圈牙板 + 一块搁在腿之间的矮层板。"""
    w, d, h = kit.obstacle("coffee-table")
    th = 0.04
    parts = [kit.chamfer_box("top", (w, d, th), (0, 0, h - th / 2), "woodHoney", 0.012, max_seg=0.6)]
    tx, ty, L, splay = w / 2 - 0.13, d / 2 - 0.10, h - 0.015, 8.0
    parts += _splayed_legs(tx, ty, L, splay)                                               # 腿顶 0.385：插进台面 2.5 cm
    za = h - th - 0.03                                                                     # 牙板 0.33–0.38：上沿插进台面 2 cm
    for i, sy in enumerate((-1, 1)):
        parts.append(kit.rbox(f"apronLong{i}", (2 * tx, 0.022, 0.05), (0, sy * ty, za + 0.025), "woodHoney", bevel=0.003, segments=1))
    for i, sx in enumerate((-1, 1)):
        parts.append(kit.rbox(f"apronShort{i}", (0.022, 2 * ty, 0.05), (sx * tx, 0, za + 0.025), "woodHoney", bevel=0.003, segments=1))
    zs = 0.13
    k = (L - zs) * math.tan(math.radians(splay))                                          # 层板高度处腿心的外撇量：层板的四角正好落在腿心上
    parts.append(kit.rbox("shelf", (2 * (tx + k), 2 * (ty + k), 0.022), (0, 0, zs), "woodHoney", bevel=0.004, segments=1))
    return parts


@builder("rug_lounge")
def rug_lounge():
    """休息室的地毯（3.4 × 2.0，厚 2 cm）：海青色的底、奶油色的边、两端各一道奶油色细条。一个封闭的薄板：四边向上收 1.2 cm（底面比顶面大一圈），
    顶面按颜色分格（一个网格两种材质）。不投影、不描边。运行时它不进拾取索引（world/assetSpecs.ts 的 underfoot）：点它等于点它下面的地板。"""
    W, D, T, e = 3.4, 2.0, 0.02, 0.012
    border, off, stripe = 0.10, 0.14, 0.05
    xs = [-W / 2, -W / 2 + border, -W / 2 + border + off, -W / 2 + border + off + stripe]
    inner = xs[-1]
    xs = xs + [inner + (-2 * inner) * k / 4 for k in (1, 2, 3)] + [-x for x in reversed(xs)]
    ys = [-D / 2, -D / 2 + border, -D / 6 * 1.0, D / 6 * 1.0, D / 2 - border, D / 2]
    def top_xy(x, y):   # 顶面的外圈顶点向里收 e
        return (max(-W / 2 + e, min(W / 2 - e, x)), max(-D / 2 + e, min(D / 2 - e, y)))
    bm = bmesh.new()
    top = {(i, j): bm.verts.new((*top_xy(x, y), T)) for i, x in enumerate(xs) for j, y in enumerate(ys)}
    nx, ny = len(xs), len(ys)
    cream = set()
    for i in range(nx - 1):
        for j in range(ny - 1):
            f = bm.faces.new((top[i, j], top[i + 1, j], top[i + 1, j + 1], top[i, j + 1]))
            xm, ym = (xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2
            on_border = abs(xm) > W / 2 - border or abs(ym) > D / 2 - border
            on_stripe = W / 2 - border - off - stripe < abs(xm) < W / 2 - border - off
            if on_border or on_stripe:
                cream.add(f)
    peri = [(i, 0) for i in range(nx)] + [(nx - 1, j) for j in range(1, ny)] + [(i, ny - 1) for i in range(nx - 2, -1, -1)] + [(0, j) for j in range(ny - 2, 0, -1)]
    bot = [bm.verts.new((xs[i], ys[j], 0.0)) for i, j in peri]
    n = len(peri)
    for k in range(n):
        f = bm.faces.new((top[peri[(k + 1) % n]], top[peri[k]], bot[k], bot[(k + 1) % n]))
        cream.add(f)
    centre = bm.verts.new((0.0, 0.0, 0.0))     # 底面从中心扇形展开（一个 30 边形里有共线的点，三角化会出零面积的面）
    for k in range(n):
        cream.add(bm.faces.new((centre, bot[(k + 1) % n], bot[k])))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.faces.index_update()
    cream_idx = {f.index for f in cream}
    o = kit.mesh_object(kit.nocast(kit.noline("body")), bm, "seaCloth", 0)
    o.data.materials.append(kit.pal("fabricCream"))     # mesh_object 里 materials.clear() 之后再设面的材质序号
    for p in o.data.polygons:
        p.material_index = 1 if p.index in cream_idx else 0
    return [o]


@builder("lamp_floor")
def lamp_floor():
    """沙发旁的落地灯：黄铜圆底座 + 细杆（杆中间一个节）+ 和台灯同一种发光的扇贝灯罩（pal.glow，放大 1.15 倍、8 条浅棱）+ 灯罩下沿的黄铜圈 + 顶上的小帽。总高 1.6。"""
    H = 1.6
    zb = H - 0.192                                     # 灯罩下沿 1.408；小帽顶 = zb + 0.192
    base = kit.lathe("base", [(0, 0), (0.14, 0), (0.15, 0.02), (0.12, 0.04), (0.03, 0.06), (0, 0.06)], "brass", steps=12, smooth=50.0)
    pole = kit.lathe("pole", [   # 下端插进底座 3 cm，上端在灯罩里
        (0, 0.03), (0.014, 0.03), (0.014, 0.79), (0.024, 0.80), (0.014, 0.82), (0.014, zb - 0.008), (0.03, zb + 0.002), (0.03, zb + 0.042), (0, zb + 0.042),
    ], "brass", steps=6, smooth=65.0)
    rim = kit.lathe("rim", [(0, zb - 0.014), (0.19, zb - 0.014), (0.198, zb), (0.19, zb + 0.02), (0, zb + 0.02)], "brass", steps=16)
    shade = kit.lathe("shade", [
        (0, zb), (0.178, zb), (0.184, zb + 0.014), (0.176, zb + 0.05), (0.15, zb + 0.09), (0.10, zb + 0.122), (0.04, zb + 0.138), (0, zb + 0.14),
    ], "glow", steps=16, ribs=(8, 0.06))
    z0 = zb + 0.109
    finial = kit.lathe("finial", [(0, z0), (0.017, z0), (0.017, z0 + 0.035), (0.03, z0 + 0.052), (0.02, z0 + 0.072), (0, z0 + 0.083)], "brass", steps=6, smooth=65.0)
    return [base, pole, rim, shade, finial]


# ── M2c 批次 B：露台与室外 ──

@builder("lounger_deck", seat_y=kit.seat_height("lounger"))
def lounger_deck():
    """露台躺椅（占地读布局的 lounger-1：0.7 × 1.9；最高点 ≤ terrace.loungerTop）：蜜色木框（两根侧梁、一块床板、四条短腿、斜起约 33° 的靠背板和两根撑杆）+
    三段亚麻色的垫子（脚段 cushionFoot、坐段 cushion——顶面 = 躺椅座位的座高 0.30、靠背段 cushionBack；段与段之间的沟就是压线）+ 一条搭在 +X 一侧的海青色毛巾（两道奶油色条纹）。
    脚朝 -Y（glTF +Z，朝海），靠背在 +Y。布局里座位在矩形中心以北 0.15 m：坐段盖住那一点。"""
    w, d, _ = kit.obstacle("lounger-1")
    seat = kit.seat_height("lounger")
    top_max = kit.TERRACE["loungerTop"]
    xr = 0.3125                                        # 侧梁中心：x 0.29–0.335
    parts = []
    for i, sx in enumerate((-1, 1)):
        parts.append(kit.rbox(f"rail{i}", (0.045, d - 0.02, 0.07), (sx * xr, 0, 0.165), "woodHoney", bevel=0.008, segments=1))     # z 0.13–0.20
    for i, (sx, y) in enumerate([(-1, -0.80), (1, -0.80), (-1, 0.78), (1, 0.78)]):
        parts.append(kit.rbox(f"leg{i}", (0.05, 0.06, 0.16), (sx * xr, y, 0.08), "woodHoney", bevel=0.008, segments=1))             # 0–0.16：插进侧梁 3 cm
    parts.append(kit.rbox("deck", (2 * xr - 0.005, d - 0.08, 0.03), (0, 0, 0.185), "woodHoney", bevel=0.004, segments=1))           # z 0.17–0.20：两边各插进侧梁 2 cm
    # 垫子：厚 12 cm（下面 2 cm 埋在床板里），顶面 = 座高
    cz, ct = seat - 0.06, 0.12
    parts.append(kit.rbox("cushionFoot", (0.60, 0.64, ct), (0, -0.61, cz), "linen", bevel=0.04, segments=3))                         # y -0.93 … -0.29
    parts.append(kit.rbox("cushion", (0.60, 0.66, ct), (0, 0.02, cz), "linen", bevel=0.04, segments=3))                              # y -0.31 … 0.35：与脚段重叠 2 cm
    # 靠背：绕 y = yh 的铰线斜起 A 度
    A, yh, zh, bl = 33.0, 0.33, 0.19, 0.72
    ca, sa = math.cos(math.radians(A)), math.sin(math.radians(A))
    fc = Vector((0, yh + bl / 2 * ca, zh + bl / 2 * sa))                                                                              # 靠背板的中心
    parts.append(kit.rbox("backFrame", (2 * xr - 0.005, bl, 0.03), tuple(fc), "woodHoney", bevel=0.004, segments=1, rot=(A, 0, 0)))
    nrm = Vector((0, -sa, ca))
    bc = fc + nrm * (0.015 + 0.05 - 0.02) - Vector((0, ca, sa)) * 0.02                                                                # 靠背垫：埋进靠背板 2 cm，下端压进坐段
    parts.append(kit.rbox("cushionBack", (0.60, bl - 0.04, 0.10), tuple(bc), "linen", bevel=0.04, segments=3, rot=(A, 0, 0)))
    yp = 0.80
    zp = zh + (yp - yh) * sa / ca                                                                                                     # 靠背板中面在 yp 处的高度
    for i, sx in enumerate((-1, 1)):
        parts.append(kit.rbox(f"prop{i}", (0.035, 0.035, zp - 0.18 + 0.005), (sx * 0.24, yp, (zp + 0.005 + 0.18) / 2), "woodHoney", bevel=0.004, segments=1))
    # 毛巾：搭在脚段上、从 +X 一侧垂下去。截面是一个倒 L（x–z 平面），沿 Y 挤出；顶上那一段埋进垫子 1.5 cm，垂下的一段在侧梁外 2 mm
    y0, y1 = -0.78, -0.42
    zt = seat + 0.012
    towel = [(-0.02, zt), (0.349, zt), (0.349, 0.07), (0.337, 0.07), (0.337, seat - 0.015), (-0.02, seat - 0.015)]
    parts.append(kit.prism_y(kit.nocast("towel"), towel, y0, y1, "seaCloth", smooth=0))
    stripe = [(-0.0215, zt + 0.0015), (0.3505, zt + 0.0015), (0.3505, 0.0685), (0.343, 0.0685), (0.343, seat), (-0.0215, seat)]
    for i, ys in enumerate((y0 + 0.05, y1 - 0.09)):
        parts.append(kit.prism_y(kit.nocast(kit.noline(f"towelStripe{i}")), stripe, ys, ys + 0.04, "fabricCream", smooth=0))
    kit.centre(parts, y=False)
    lo, hi = kit.bounds(parts)
    assert hi.x - lo.x <= w + 1e-6 and hi.y - lo.y <= d and hi.z <= top_max - 0.003, f"lounger_deck: bounds {lo} {hi} exceed 0.7 x 1.9 x {top_max}"
    return parts


@builder("table_patio")
def table_patio():
    """露台小圆桌（直径和高读布局的 patio-table）：圆桌面 + 三条外撇的腿 + 腿之间的一圈横档。没有中柱：阳伞的杆从桌心穿过去。"""
    w, _, h = kit.obstacle("patio-table")
    R = w / 2
    parts = [kit.lathe("top", [(0, h - 0.035), (R - 0.010, h - 0.035), (R, h - 0.022), (R, h - 0.010), (R - 0.006, h), (0, h)], "woodHoney", steps=20)]
    r_top, r_bot, zt = 0.13, 0.212, h - 0.012                 # 腿顶插进桌面 2.3 cm
    for i, deg in enumerate((90, 210, 330)):
        c, s = math.cos(math.radians(deg)), math.sin(math.radians(deg))
        leg = kit.rod(f"leg{i}", (r_bot * c, r_bot * s, 0), (r_top * c, r_top * s, zt), 0.014, "woodHoney", verts=8, radius_top=0.02)
        kit.centre([leg], x=False, y=False, floor=True)
        parts.append(leg)
    zr, r = 0.16, 0.011
    Rr = r_bot + (r_top - r_bot) * zr / zt
    parts.append(kit.lathe("ring", [(Rr + r * math.cos(a), zr + r * math.sin(a)) for a in (2 * math.pi * k / 5 for k in range(5))], "woodHoney", steps=12, smooth=80.0, loop=True))
    return parts


@builder("parasol")
def parasol():
    """露台的阳伞：一根 5 cm 的木杆（穿过小圆桌的桌心立在露台板上）+ 八片伞面（亚麻 / 海青相间，一个网格两种材质，不描边）+ 伞面下的八根伞骨 + 伞毂和伞顶的小帽。
    伞面半径、下沿高度、杆径读布局的 terrace.parasol：伞面连伞骨都在 clear（2.05）以上；总高 2.45。伞面厚 3 cm，会投影。"""
    P = kit.TERRACE["parasol"]
    R, clear, pr = P["radius"], P["clear"], P["pole"] / 2
    H = 2.45
    z_apex, z_rim, th = H - 0.05, clear + 0.05, 0.03          # 伞面顶面：伞心 2.40、伞沿 2.10；底面再低 3 cm
    steps = 16                                                 # 每片两格：偶数号顶点是伞骨尖，奇数号是两根伞骨之间（略收、略抬：扇贝形的伞沿）

    def ring(f, dz):
        out = []
        for i in range(steps):
            a = 2 * math.pi * i / steps
            mid = i % 2 == 1 and f == 1.0
            r = R * f * (0.95 if mid else 1.0)
            z = z_apex - (z_apex - z_rim) * f ** 1.5 + (0.035 if mid else 0.0) + dz
            out.append((r * math.cos(a), r * math.sin(a), z))
        return out

    bm = bmesh.new()
    fs = (0.34, 0.68, 1.0)
    top = [[bm.verts.new(p) for p in ring(f, 0.0)] for f in fs]
    bot = [[bm.verts.new(p) for p in ring(f, -th)] for f in fs]
    at, ab = bm.verts.new((0, 0, z_apex)), bm.verts.new((0, 0, z_apex - th))
    sea = []

    def add(vs, i):
        f = bm.faces.new(vs)
        if ((i + 1) // 2) % 2 == 1:
            sea.append(f)

    for i in range(steps):
        j = (i + 1) % steps
        add((at, top[0][i], top[0][j]), i)
        add((ab, bot[0][j], bot[0][i]), i)
        for k in range(len(fs) - 1):
            add((top[k][i], top[k + 1][i], top[k + 1][j], top[k][j]), i)
            add((bot[k][j], bot[k + 1][j], bot[k + 1][i], bot[k][i]), i)
        add((top[-1][i], bot[-1][i], bot[-1][j], top[-1][j]), i)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.faces.index_update()
    sea_idx = {f.index for f in sea}
    canopy = kit.mesh_object(kit.noline("canopy"), bm, "linen", 40.0)
    canopy.data.materials.append(kit.pal("seaCloth"))          # mesh_object 里 materials.clear() 之后再设面的材质序号
    for p in canopy.data.polygons:
        p.material_index = 1 if p.index in sea_idx else 0
    parts = [canopy]
    parts.append(kit.cyl("pole", pr, z_apex - 0.06, (0, 0, (z_apex - 0.06) / 2), "woodHoney", verts=8, bevel=0))
    zh = z_apex - 0.14
    parts.append(kit.lathe("hub", [(0, zh), (0.05, zh), (0.065, zh + 0.03), (0.06, zh + 0.09), (0.035, zh + 0.125), (0, zh + 0.125)], "woodHoney", steps=8, smooth=60.0))
    parts.append(kit.lathe("finial", [(0, z_apex - 0.03), (0.03, z_apex - 0.03), (0.03, z_apex + 0.012), (0.042, z_apex + 0.026), (0.03, z_apex + 0.042), (0, H)], "woodHoney", steps=8, smooth=60.0))
    # 伞骨：从伞毂到每个伞骨尖的下面（细杆，不投影、不描边）
    ribs = bmesh.new()
    for i in range(0, steps, 2):
        a = 2 * math.pi * i / steps
        c, s = math.cos(a), math.sin(a)
        p0, p1 = Vector((0.04 * c, 0.04 * s, zh + 0.05)), Vector(((R - 0.02) * c, (R - 0.02) * s, z_rim - th + 0.004))
        m = Matrix.Translation((p0 + p1) / 2) @ Vector((0, 0, 1)).rotation_difference((p1 - p0).normalized()).to_matrix().to_4x4()
        bmesh.ops.create_cone(ribs, cap_ends=True, cap_tris=False, segments=4, radius1=0.009, radius2=0.007, depth=(p1 - p0).length, matrix=m)
    bmesh.ops.recalc_face_normals(ribs, faces=ribs.faces)
    parts.append(kit.mesh_object(kit.nocast(kit.noline("ribs")), ribs, "woodHoney", 0))
    low = min(v.co.z for o in parts if "pole" not in o.name for v in o.data.vertices)
    assert low >= clear, f"parasol: something other than the pole hangs below {clear} ({low:.3f})"
    return parts


def _floret_dirs(total, z_min, seed):
    """斐波那契球面上 z > z_min 的点（上半球为主）：花箱里的花头下半埋在叶子里，只铺看得见的那一半。返回 [(单位方向, 转角, 大小倍数)]。"""
    rnd = random.Random(seed)
    pts = []
    for i in range(total):
        zz = 1 - 2 * (i + 0.5) / total
        if zz <= z_min:
            break
        rr = math.sqrt(1 - zz * zz)
        ph = i * math.pi * (3 - math.sqrt(5)) + seed
        d = (Vector((rr * math.cos(ph), rr * math.sin(ph), zz)) + Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-1, 1))) * 0.07).normalized()
        pts.append((d, rnd.uniform(0, math.pi / 2), rnd.uniform(1.4, 1.6)))
    return pts


@builder("planter_hydrangea")
def planter_hydrangea():
    """露台东北角的花箱：白漆木的方箱（箱身、压顶、四只脚，照常描边）+ 土 + 一团叶子 + 四个绣球花头（和花瓶里的花同一种做法：核心球 + 四瓣小花，
    每个花头 14 朵放大的小花，只铺上半球）+ 一圈大叶。花和叶都不描边、不投影（核心球投影）。占地读布局的 planter，最高点 ≤ terrace.planterTop。"""
    w, d, _ = kit.obstacle("planter")
    top_max = kit.TERRACE["planterTop"]
    bh = 0.40
    parts = [kit.rbox("box", (w - 0.04, d - 0.04, bh - 0.05), (0, 0, 0.04 + (bh - 0.05) / 2), "woodWhite", bevel=0.01, segments=1)]   # z 0.04–0.39
    parts.append(kit.rbox("rim", (w, d, 0.06), (0, 0, bh - 0.03), "woodWhite", bevel=0.01, segments=1))                              # z 0.34–0.40
    for i, (sx, sy) in enumerate([(-1, -1), (1, -1), (-1, 1), (1, 1)]):
        parts.append(kit.rbox(f"foot{i}", (0.07, 0.07, 0.07), (sx * (w / 2 - 0.06), sy * (d / 2 - 0.06), 0.035), "woodWhite", bevel=0))  # 0–0.07：插进箱身 3 cm
    parts.append(kit.rbox("soil", (w - 0.09, d - 0.09, 0.05), (0, 0, bh - 0.005), "woodDark", bevel=0))                              # 顶 0.42：比压顶高 2 cm
    parts.append(kit.blob(kit.nocast(kit.noline("mound")), 1.0, (0, 0, bh + 0.06), "leafOlive", scale=(0.215, 0.215, 0.14), subdiv=2, bump=0.035, seed=3))
    rnd = random.Random(11)
    leaves = {"leaf": bmesh.new(), "leafLight": bmesh.new()}
    for i in range(10):
        a = 2 * math.pi * (i + 0.3 * rnd.random()) / 10
        c, s = math.cos(a), math.sin(a)
        base = Vector((0.10 * c, 0.10 * s, bh + 0.07 + 0.07 * rnd.random()))
        tip = Vector((c, s, rnd.uniform(-0.25, 0.35)))
        _small_leaf_bm(leaves["leaf" if i % 2 else "leafLight"], base, tip, (0, 0, 1), rnd.uniform(0.13, 0.148), rnd.uniform(0.10, 0.12), thick=0.016)
    for slot, bm in leaves.items():
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        parts.append(kit.mesh_object(kit.nocast(kit.noline(f"leaves_{slot}")), bm, slot, 0))
    heads = [
        ((-0.10, -0.085, 0.625), "petalBlue", {"petalBlue": 0.55, "petalLilac": 0.30, "petalWhite": 0.15}),
        ((0.11, -0.06, 0.60), "petalLilac", {"petalLilac": 0.50, "petalBlue": 0.30, "petalWhite": 0.20}),
        ((0.015, 0.09, 0.70), "petalBlue", {"petalBlue": 0.50, "petalLilac": 0.28, "petalWhite": 0.22}),
        ((-0.12, 0.10, 0.575), "petalWhite", {"petalWhite": 0.55, "petalLilac": 0.30, "petalBlue": 0.15}),
    ]
    rc, rf = 0.07, 0.084
    florets = {}
    for hi, (c, main, weights) in enumerate(heads):
        parts.append(kit.blob(kit.noline(f"head{hi}"), rc, c, main, subdiv=1))
        pts = _floret_dirs(22, -0.3, hi + 5)
        for (dv, roll, sc), slot in zip(pts, _pick_slots(pts, weights, hi + 5)):
            florets.setdefault(slot, []).append((c, (dv, roll, rf, sc)))
    for slot, ents in florets.items():
        bm = bmesh.new()
        for c, ent in ents:
            one = _floret_mesh([ent])
            bmesh.ops.translate(one, verts=one.verts, vec=c)
            tmp = bpy.data.meshes.new("tmp")
            one.to_mesh(tmp)
            one.free()
            bm.from_mesh(tmp)
            bpy.data.meshes.remove(tmp)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        parts.append(kit.mesh_object(kit.nocast(kit.noline(f"florets_{slot}")), bm, slot, 85.0))
    lo, hi = kit.bounds(parts)
    assert hi.x - lo.x <= w + 1e-6 and hi.y - lo.y <= d + 1e-6 and hi.z <= top_max - 0.003, f"planter_hydrangea: bounds {lo} {hi} exceed the layout's planter box / {top_max}"
    return parts


PALM_LEAN = kit.PALM["lean"]   # 树干顶端相对树脚向 +X 偏多少（layout.ts 的 PALM.lean）
PALM_TRUNK = 4.45    # 树干顶的高度


def _palm_frond(bm, origin, az, elev, length, bend, rnd, pairs=9, leaf_len=0.5, leaf_w=0.12):
    """一片羽状的椰子叶（加进 bm）：中脉是一条从 origin 出发、朝方位角 az（度）以仰角 elev 伸出、越往外越下垂（到叶尖共弯 bend 度）的三棱细管；
    中脉两侧各 pairs 片小叶 + 叶尖一片：每片是一个带脊的菱形片（6 个三角面），朝叶尖斜、向下垂，中段最长。"""
    a = math.radians(az)
    h = Vector((math.cos(a), math.sin(a), 0.0))
    up = Vector((0.0, 0.0, 1.0))
    side = h.cross(up)
    n = 8
    pts, tans = [Vector(origin)], []
    for i in range(n):
        e = math.radians(elev - bend * ((i + 0.5) / n) ** 1.25)
        t = h * math.cos(e) + up * math.sin(e)
        tans.append(t)
        pts.append(pts[-1] + t * (length / n))
    kit.tube_bm(bm, pts, 0.016, 0.016, seg=3, ref=side)

    def leaflet(base, D, wdir, L, wd):
        D = D.normalized()
        W = (wdir - D * wdir.dot(D)).normalized()
        Rn = D.cross(W)
        if Rn.z < 0:
            Rn = -Rn
        mid = base + D * (L * 0.4)
        v = [bm.verts.new(p) for p in (base, mid + W * (wd / 2), base + D * L, mid - W * (wd / 2), mid + Rn * 0.022)]
        for k in range(4):
            bm.faces.new((v[k], v[(k + 1) % 4], v[4]))
        bm.faces.new((v[3], v[2], v[1], v[0]))

    for j in range(pairs):
        s = 0.14 + 0.82 * (j + 0.5) / pairs
        k = min(n - 1, int(s * n))
        P = pts[k] + (pts[k + 1] - pts[k]) * (s * n - k)
        t = tans[k]
        nrm = side.cross(t)
        L = leaf_len * (0.45 + 0.55 * math.sin(math.pi * s ** 0.85))
        for sg in (1, -1):
            D = side * (sg * 0.75) + t * 0.5 - nrm * (0.3 + 0.45 * s + rnd.uniform(-0.08, 0.08))
            leaflet(P, D, t, L * rnd.uniform(0.9, 1.08), leaf_w * (0.75 + 0.25 * math.sin(math.pi * s)))
    leaflet(pts[-1] - tans[-1] * 0.02, tans[-1], side, leaf_len * 0.5, leaf_w * 0.8)


@builder("palm_tree")
def palm_tree():
    """椰子树（露台东边沙地上摆两棵）：弯的树干（13 节，每节上窄下宽成一圈圈的节，根部粗；顶端向 +X 偏 PALM_LEAN）+ 树脚的一圈根（base：原点在它的底面中心，
    规格里 origin "base"）+ 11 片羽状叶（上、中、下三层，三种绿）+ 树冠下的三只椰子。整棵不投影、不描边。总高约 5.2。"""
    segs, sides = 13, 8

    def centre(u):
        return Vector((PALM_LEAN * u ** 1.7, 0.0, PALM_TRUNK * u))

    def radius(u):
        return 0.165 - 0.065 * u + 0.07 * math.exp(-9 * u)

    rings = []
    for k in range(segs):
        rings += [(k / segs, 1.07), ((k + 0.75) / segs, 0.93)]
    rings.append((1.0, 1.0))
    bm = bmesh.new()
    loops = []
    for u, f in rings:
        c = centre(u)
        t = (centre(min(1.0, u + 0.01)) - centre(max(0.0, u - 0.01))).normalized()
        n1 = Vector((0, 1, 0))
        n2 = n1.cross(t)
        r = radius(u) * f
        loops.append([bm.verts.new(c + n2 * (r * math.cos(2 * math.pi * i / sides)) + n1 * (r * math.sin(2 * math.pi * i / sides))) for i in range(sides)])
    for a, b in zip(loops, loops[1:]):
        for i in range(sides):
            j = (i + 1) % sides
            bm.faces.new((a[i], a[j], b[j], b[i]))
    bm.faces.new(loops[0][::-1])
    bm.faces.new(loops[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    def mark(name):
        return kit.nocast(kit.noline(name))

    parts = [kit.mesh_object(mark("trunk"), bm, "palmTrunk", 40.0)]
    parts.append(kit.lathe(mark("base"), [(0, 0), (0.27, 0), (0.29, 0.06), (0.25, 0.16), (0.19, 0.24), (0, 0.24)], "palmTrunk", steps=8, smooth=50.0))
    top = centre(1.0)
    parts.append(kit.lathe(mark("crown"), [(0, -0.10), (0.11, -0.06), (0.15, 0.04), (0.10, 0.14), (0, 0.18)], "leafOlive", steps=6, smooth=60.0, offset=tuple(top)))
    nuts = bmesh.new()
    for i, deg in enumerate((200, 300, 80)):
        c = top + Vector((0.15 * math.cos(math.radians(deg)), 0.15 * math.sin(math.radians(deg)), -0.17 - 0.03 * i))
        bmesh.ops.create_uvsphere(nuts, u_segments=6, v_segments=4, radius=0.105, matrix=Matrix.Translation(c))
    bmesh.ops.recalc_face_normals(nuts, faces=nuts.faces)
    parts.append(kit.mesh_object(mark("coconuts"), nuts, "woodDark", 60.0))
    rnd = random.Random(7)
    tiers = [  # (槽位, 仰角范围, 叶长范围, 下弯范围, 方位角列表)
        ("leafLight", (50, 66), (1.45, 1.65), (70, 88), (20, 110, 200, 290)),
        ("leaf", (20, 32), (1.85, 2.0), (78, 95), (65, 155, 245, 335)),
        ("leafOlive", (-6, 6), (1.7, 1.85), (55, 68), (35, 150, 270)),
    ]
    for slot, el, ln, bd, azs in tiers:
        fb = bmesh.new()
        for az in azs:
            az += rnd.uniform(-14, 14)
            a = math.radians(az)
            origin = top + Vector((0.07 * math.cos(a), 0.07 * math.sin(a), 0.06))
            _palm_frond(fb, origin, az, rnd.uniform(*el), rnd.uniform(*ln), rnd.uniform(*bd), rnd)
        bmesh.ops.recalc_face_normals(fb, faces=fb.faces)
        parts.append(kit.mesh_object(mark(f"fronds_{slot}"), fb, slot, 0))
    # 自查（layout.ts 的 PALM；资产门再查一遍）：树干和树脚在原点周围 trunkRadius、沿 +X 到 lean + trunkRadius 的范围里；叶子、树冠和椰子都在 frondMin 以上
    R, low = kit.PALM["trunkRadius"], kit.PALM["frondMin"]
    lo, hi = kit.bounds(parts[:2])
    assert lo.x >= -R and hi.x <= PALM_LEAN + R and lo.y >= -R and hi.y <= R, f"palm_tree: trunk bounds {lo} {hi} leave the PALM box"
    assert kit.bounds(parts[2:])[0].z >= low, f"palm_tree: something of the crown hangs below {low} ({kit.bounds(parts[2:])[0].z:.3f})"
    return parts


@builder("sailboat")
def sailboat():
    """远处的小帆船（运行时不进静态批次：src/env/boat.ts 把它取出来单独成一个网格）：白船身（7 个站位放样的 U 形截面）+ 盖在船身上的一块木甲板（比船身宽出 3 cm：
    从侧面看是一道木色的舷边）+ 白色的小舱 + 桅杆、帆桁 + 一主一前两面亚麻色的帆（4 cm 厚的三角片）。船头朝 -Y（glTF +Z）；原点在船底中心，水线约在 0.35。总高 6.5。"""
    st = [(2.5, 0.38, 0.78, 0.32), (1.6, 0.64, 0.72, 0.10), (0.5, 0.77, 0.68, 0.0), (-0.6, 0.73, 0.70, 0.0), (-1.6, 0.50, 0.78, 0.10), (-2.2, 0.23, 0.86, 0.26), (-2.5, 0.03, 0.92, 0.52)]
    bm = bmesh.new()
    secs = []
    for y, hb, zs, zk in st:
        zb = zk + (zs - zk) * 0.32
        secs.append([bm.verts.new(p) for p in ((-hb, y, zs), (-hb * 0.8, y, zb), (0, y, zk), (hb * 0.8, y, zb), (hb, y, zs))])
    for a, b in zip(secs, secs[1:]):
        for i in range(4):
            bm.faces.new((a[i], a[i + 1], b[i + 1], b[i]))
        bm.faces.new((a[4], a[0], b[0], b[4]))
    bm.faces.new(secs[0])
    bm.faces.new(secs[-1][::-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    parts = [kit.mesh_object("hull", bm, "woodWhite", 50.0)]
    bm = bmesh.new()
    rows = []
    for y, hb, zs, _ in st:
        e = hb + 0.03
        rows.append([bm.verts.new(p) for p in ((-e, y, zs + 0.05), (e, y, zs + 0.05), (e, y, zs - 0.03), (-e, y, zs - 0.03))])
    for a, b in zip(rows, rows[1:]):
        for i in range(4):
            bm.faces.new((a[i], a[(i + 1) % 4], b[(i + 1) % 4], b[i]))
    bm.faces.new(rows[0])
    bm.faces.new(rows[-1][::-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    parts.append(kit.mesh_object("deck", bm, "woodHoney", 40.0))
    parts.append(kit.rbox("cabin", (0.72, 1.3, 0.42), (0, 0.75, 0.93), "woodWhite", bevel=0.05, segments=1))
    ym = -0.4
    parts.append(kit.rod("mast", (0, ym, 0.6), (0, ym, 6.5), 0.05, "woodHoney", verts=6, radius_top=0.03))
    parts.append(kit.rod("boom", (0, ym + 0.02, 1.36), (0, 2.25, 1.30), 0.04, "woodHoney", verts=5))

    def sail(name, tri):
        sb = bmesh.new()
        a = [sb.verts.new((-0.02, y, z)) for y, z in tri]
        b = [sb.verts.new((0.02, y, z)) for y, z in tri]
        sb.faces.new(a)
        sb.faces.new(b[::-1])
        for i in range(3):
            j = (i + 1) % 3
            sb.faces.new((a[j], a[i], b[i], b[j]))
        bmesh.ops.recalc_face_normals(sb, faces=sb.faces)
        return kit.mesh_object(name, sb, "linen", 0)

    parts.append(sail("sailMain", [(ym + 0.06, 1.46), (2.15, 1.42), (ym + 0.03, 6.3)]))
    parts.append(sail("sailJib", [(-2.42, 1.0), (ym - 0.12, 1.25), (ym - 0.05, 5.3)]))
    return parts


# ── 构建与预览 ──

# ── M3：小人底模的两个候选和临时头发（blender/build_avatar.py）。不进默认场景：只在排排站和 ?avatar=a / b 的机位里看 ──
builder("avatar_a")(build_avatar.avatar_a)
builder("avatar_b")(build_avatar.avatar_b)
builder("hair_short")(build_avatar.hair_short)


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
        manifest[asset_id] = {**kit.to_gltf_box(m), "triangles": m["triangles"], "slots": m["slots"], **({"seatY": seat_y} if seat_y is not None else {}), **build_avatar.META.get(asset_id, {})}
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
        floor.location.z = min(0.0, lo.z) - 0.002   # 原点不在最低点的资产（壁灯、垂叶绿植）：地面降到它的最低点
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
    if "--avatar-preview" in argv:  # 小人的转身预览图（两个候选 + 头发），不导出
        only = {"avatar_a", "avatar_b", "hair_short"}
    roots, manifest, issues = build(only)
    for k, v in manifest.items():
        size = [round(v["max"][i] - v["min"][i], 3) for i in range(3)]
        print(f"asset {k}: {v['triangles']} tris, size {size}, min {[round(x, 3) for x in v['min']]}, max {[round(x, 3) for x in v['max']]}, slots {v['slots']}")
    for s in issues:
        print("ISSUE", s)
    if "--avatar-preview" in argv:
        build_avatar.turnaround(_setup_render, _look_at)
        return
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
