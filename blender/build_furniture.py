"""构建全部家具资产 → public/assets/models/furniture.glb 和 furniture.manifest.json。
用法：
  blender -b -P blender/build_furniture.py [-- --only id1,id2]      构建并导出（--only 时不写 GLB，只打印数字）
  blender -b -P blender/build_furniture.py -- --preview [--only ..]  只渲染预览图到 blender/out/preview/（不导出）

坐标：Blender 的 Z 向上，资产正面朝 -Y，原点在底面中心。导出器转成 glTF 的 Y 向上、正面朝 +Z。
例外：counter_window 是贴墙家具，"背"（靠墙一侧）朝 -Y，也就是 glTF 的 +Z（海那一侧的墙），人坐的一侧朝 glTF 的 -Z。
"""
import json
import math
import os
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

@builder("chair_spindle_low", seat_y=kit.DIMS["seatHeight"])
def chair_spindle_low():
    """窗边矮背细杆椅（参考图 2 里那一排）。椅背顶不得高过窗边台面（DIMS.tableHeight），否则切掉后排看海的视线。
    坐的人面朝 -Y（glTF +Z），椅背在 +Y。"""
    h = kit.DIMS["seatHeight"]            # 0.40：坐垫顶
    top = kit.DIMS["tableHeight"] - 0.02  # 椅背顶 0.64
    parts = [kit.rbox("cushion", (0.36, 0.34, 0.04), (0, -0.01, h - 0.02), "fabricCream", bevel=0.018, segments=3)]  # 0.36–0.40
    parts.append(kit.rbox("seat", (0.42, 0.40, 0.07), (0, 0, h - 0.055), "woodHoney", bevel=0.022, segments=3))      # 0.31–0.38：坐垫插进它 2 cm
    # 四条略外撇的锥形腿：顶端 (±0.15, ±0.14)，向下各外撇 6°；顶端插进座板 ≥ 2.5 cm
    splay = 6.0
    for i, (sx, sy) in enumerate([(-1, -1), (1, -1), (-1, 1), (1, 1)]):
        length = 0.34
        run = length / 2 * math.sin(math.radians(splay))
        cx, cy = sx * (0.15 + run), sy * (0.14 + run)
        cz = length / 2 * math.cos(math.radians(splay)) + 0.02 * math.sin(math.radians(splay))  # 外撇后最低的边沿刚好落在 z = 0
        parts.append(kit.cyl(f"leg{i}", 0.02, length, (cx, cy, cz), "woodHoney", verts=10, bevel=0.004, radius_top=0.026, rot=(splay * sy, -splay * sx, 0)))
        # 车削的珠节（参考图里 Windsor 椅腿上的那一圈）：车床体，半径 3.1 cm，腿心位置按外撇推算，两端埋在腿里
        zb = 0.19
        bx = sx * (0.15 + (0.34 - zb) * math.tan(math.radians(splay)))
        by = sy * (0.14 + (0.34 - zb) * math.tan(math.radians(splay)))
        parts.append(kit.lathe(f"bead{i}", [(0, -0.026), (0.022, -0.026), (0.031, -0.012), (0.031, 0.012), (0.022, 0.026), (0, 0.026)], "woodHoney", steps=10, offset=(bx, by, zb)))
    # 横档：两侧各一根前后向、中间一根左右向，圆杆直径 2.2 cm，两头插进腿里
    zs = 0.13
    lx = 0.15 + (0.34 - zs) * math.tan(math.radians(splay))
    ly = 0.14 + (0.34 - zs) * math.tan(math.radians(splay))
    for i, sx in enumerate((-1, 1)):
        parts.append(kit.cyl(f"stretcherSide{i}", 0.011, 2 * ly + 0.03, (sx * lx, 0, zs), "woodHoney", verts=8, bevel=0, rot=(90, 0, 0)))
    parts.append(kit.cyl("stretcherMid", 0.011, 2 * lx + 0.02, (0, 0, zs), "woodHoney", verts=8, bevel=0, rot=(0, 90, 0)))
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
    parts = [kit.rbox("top", (w, top_d, th), (0, back + top_d / 2, h - th / 2), "woodHoney", bevel=0.028, segments=3)]
    # 背板（墙裙）：浅一档的木（woodPanel），前面离台面后沿 8 cm（居中 y_pf），后面与台面同样插进墙 2 cm；从地面到 z 0.62（插进台面 2 cm）
    y_pf = -d / 2 + 0.08                   # 背板前面
    pw = w - 0.12
    parts.append(kit.rbox("apron", (pw, y_pf - back, 0.62), (0, (y_pf + back) / 2, 0.31), "woodPanel", bevel=0.01, segments=2))
    # 台面正下方的一条深色压条（woodDark）：可见高 13 cm（z 0.47–0.60，顶端插进台面 2 cm），前面比背板前面凸出 1.5 cm、向里埋进背板 5 cm；两端各缩进 1 cm（不与背板端面共面）
    strip_h, strip_top = 0.15, h - th + E  # 0.15：0.47–0.62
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
    # 一头插进背板 2 cm，上沿插进台面底 2 cm（台面底 z = h - th = 0.60，托架顶 0.62）
    reach, z_top, z_bot = 0.20, h - th + E, 0.36
    y_b = y_pf - E                          # 插进背板
    y_tip = y_pf + reach
    z_drop = z_top - 0.05                   # 前端垂直小段的下沿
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


def _floret_mesh(entries):
    """一组小花的 bmesh（一个对象里若干个互不相连的封闭实体）。entries = [(法线方向 n, 绕自身法线的转角, 核心球半径)]。
    每朵小花是一个"四瓣星"：基环 8 个顶点（四个瓣尖半径 1.8 cm、四个凹口半径 0.85 cm）在核心球的切平面上，
    上顶点高出切平面 0.75 cm，下顶点埋进球里 1.2 cm——整朵约 3.6 cm 宽，16 个三角面。"""
    bm = bmesh.new()
    for n, roll, rc in entries:
        n = Vector(n).normalized()
        q = Vector((0, 0, 1)).rotation_difference(n)
        def at(x, y, z):
            v = q @ (Matrix.Rotation(roll, 3, "Z") @ Vector((x, y, z)))
            return bm.verts.new(v + n * rc)
        ring = []
        for k in range(8):
            r = 0.018 if k % 2 == 0 else 0.0085
            a = k * math.pi / 4
            ring.append(at(r * math.cos(a), r * math.sin(a), 0.0))
        top, bot = at(0, 0, 0.0075), at(0, 0, -0.012)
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


@builder("vase_hydrangea")
def vase_hydrangea():
    """白瓷瓶 + 三团大绣球花头（核心球 + 每团 34 朵"四瓣"小花，每朵只取蓝或白一种色）+ 五片尖叶。总高约 0.50。"""
    k = 1.2
    vase = kit.lathe("vase", [(r * k, z * k) for r, z in [
        (0, 0), (0.04, 0), (0.054, 0.008), (0.065, 0.05), (0.063, 0.1), (0.048, 0.134), (0.037, 0.148), (0.043, 0.16), (0, 0.16),
    ]], "ceramic", steps=16)
    mouth = 0.17
    parts = [vase]
    # 三个花头：(中心, 主色, 少数色)；中间最高的一团以白为主，两侧两团以蓝为主
    heads = [
        ((0.0, 0.01, 0.41), "petalWhite", "petalBlue"),
        ((0.095, -0.02, 0.325), "petalBlue", "petalWhite"),
        ((-0.09, 0.03, 0.335), "petalBlue", "petalWhite"),
    ]
    rc = 0.08  # 核心球半径；小花上顶点再高出 0.75 cm → 花头半径 8.75 cm
    for hi, (c, main, other) in enumerate(heads):
        # 花梗：从瓶口到花头中心下方 2 cm（直径 2.4 cm 的八棱柱），两端各埋进瓶口和花头 ≥ 2 cm
        a0, a1 = Vector((c[0] * 0.15, c[1] * 0.15, mouth - 0.05)), Vector(c) - Vector((0, 0, 0.0))
        d = a1 - a0
        mid = (a0 + a1) / 2
        rot = tuple(math.degrees(x) for x in Vector((0, 0, 1)).rotation_difference(d.normalized()).to_euler())
        parts.append(kit.cyl(f"stem{hi}", 0.012, d.length, tuple(mid), "leaf", verts=8, bevel=0, rot=rot))
        parts.append(kit.blob(f"head{hi}", rc, c, main, subdiv=2))
        # 斐波那契球面点：40 个点去掉最下面的 6 个（被花梗和别的花头遮住的底部）→ 34 朵
        pts = []
        for i in range(40):
            zz = 1 - 2 * (i + 0.5) / 40
            rr = math.sqrt(1 - zz * zz)
            ph = i * math.pi * (3 - math.sqrt(5))
            pts.append((rr * math.cos(ph), rr * math.sin(ph), zz))
        pts = [p for p in pts if p[2] > -0.7][:34]
        groups = {main: [], other: []}
        for i, p in enumerate(pts):
            roll = (i * 0.9 + hi) % (math.pi / 2)
            minority = (i * 5 + hi * 3) % 11 < 3  # 约 27 % 换成另一色，确定性
            groups[other if minority else main].append((p, roll, rc))
        for slot, ents in groups.items():
            ents = [(Vector(p) , roll, rc_) for p, roll, rc_ in ents]
            # 把单位球上的点平移到花头中心：基环相对中心定位，所以先在原点建，再平移
            bm = _floret_mesh(ents)
            bmesh.ops.translate(bm, verts=bm.verts, vec=c)
            parts.append(kit.mesh_object(kit.nocast(kit.noline(f"head{hi}_florets_{slot}")), bm, slot, 40.0))
    # 五片尖叶：长 12 cm、宽 7 cm，下垂 20–40°，从瓶口上方的花梗丛里伸出
    for i, (droop, slot) in enumerate([(24, "leaf"), (34, "leafOlive"), (40, "leaf"), (28, "leafOlive"), (36, "leaf")]):
        yaw = i * 72 + 18
        parts.append(_leaf(kit.nocast(f"leaf{i}"), (0, 0, 0.255), yaw, droop, slot))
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
    褶：每列按"褶相位 Φ"在 Y 方向起伏（脊朝一侧、谷朝另一侧），褶宽不等（杆到系带 6 道，系带以下 4 道，在系带处渐变），
    Φ 里叠了随高度和位置变化的缓波，使褶线不是直尺。谷（cos 小于一个随高度起伏的阈值的面）用 fabricSheerFold 槽位，脊用 fabricSheer：
    颜色就是褶。两面（前、后层）用同一套分配。再沿 Y 方向加厚到 2.5 cm（圆角边）。"""
    H = 2.32
    B = 0.6558                    # 包围盒总宽（含圆角）；布局里 CURTAIN.innerHalf = 0.328（略大于 B / 2，所以窗洞里的深度恒 ≤ 0.30）
    rim = 0.006
    W = B - 2 * rim               # 杆处布的宽度
    tie_t, w_tie, w_hem = 0.30, 0.20, 0.34
    cols = 40
    ts = [0, 0.02, 0.04, 0.065, 0.10, 0.14, 0.18, 0.22, 0.255, 0.28, 0.30, 0.32, 0.345, 0.375, 0.41, 0.45, 0.49, 0.53, 0.57, 0.61, 0.65, 0.69, 0.73, 0.77, 0.81, 0.85, 0.89, 0.93, 0.965, 1.0]
    rows = len(ts)
    th = 0.025
    n_scallop = 3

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

    def amp(t):
        """褶皱振幅（米）：杆处浅（1.2 cm），越靠近系带越深（3.2 cm），系带以下约 2.8 cm。"""
        if t >= tie_t:
            return 0.012 + 0.020 * math.exp(-(((t - tie_t) / 0.2) ** 2))
        return 0.028

    def bounds(widths):
        tot = sum(widths)
        acc, out = 0.0, [0.0]
        for w_ in widths:
            acc += w_ / tot
            out.append(acc)
        return out

    B_UP = bounds([0.19, 0.135, 0.20, 0.15, 0.18, 0.145])   # 6 道褶，宽度不等
    B_LOW = bounds([0.30, 0.20, 0.27, 0.23])                  # 4 道褶

    def phase_of(u, bs):
        n = len(bs) - 1
        for k in range(n):
            if u <= bs[k + 1] + 1e-12:
                return k + (u - bs[k]) / (bs[k + 1] - bs[k])
        return float(n)

    def PHI(u, t):
        s_ = smooth(tie_t - 0.025, tie_t + 0.025, t)
        phi = (1 - s_) * phase_of(u, B_LOW) + s_ * phase_of(u, B_UP)
        return phi + 0.06 * math.sin(2 * math.pi * (2.7 * t + 1.3 * u)) + 0.04 * math.sin(2 * math.pi * (5.1 * t - 2.0 * u + 0.3))

    def is_valley(u, t):
        thr = -0.15 + 0.12 * math.sin(2 * math.pi * (3.3 * t + 2.1 * u + 0.2))
        return math.cos(2 * math.pi * PHI(u, t)) < thr

    def lift(u, t):
        """下摆的扇形：拱朝下、尖角朝上，t < 0.06 内渐隐；u = 0 在尖角（抬高）上，拱心处正好是 0。"""
        if t >= 0.065:
            return 0.0
        sc = 1 - abs(math.sin(math.pi * n_scallop * u)) ** 0.8
        return 0.032 * sc * (1 - t / 0.065) ** 2

    def P(u, t):
        """面上一点（Blender 坐标）。u：0 = 自由内缘，1 = 贴墙外缘；t：0 = 下摆，1 = 杆。"""
        x = side * (W / 2 - width(t) * (1 - u))
        y = amp(t) * math.cos(2 * math.pi * PHI(u, t))
        z = rim + t * (H - 2 * rim) + lift(u, t)
        return Vector((x, y, z))

    bm = bmesh.new()
    F, Bk = {}, {}
    valley = []
    for j, t in enumerate(ts):
        for i in range(cols):
            u = i / (cols - 1)
            p = P(u, t)
            F[i, j] = bm.verts.new(p + Vector((0, th / 2, 0)))
            Bk[i, j] = bm.verts.new(p - Vector((0, th / 2, 0)))
    for j in range(rows - 1):
        for i in range(cols - 1):
            uc, tc = (i + 0.5) / (cols - 1), (ts[j] + ts[j + 1]) / 2
            v = is_valley(uc, tc)
            f1 = bm.faces.new((F[i, j], F[i + 1, j], F[i + 1, j + 1], F[i, j + 1]))
            f2 = bm.faces.new((Bk[i, j], Bk[i, j + 1], Bk[i + 1, j + 1], Bk[i + 1, j]))
            if v:
                valley.extend((f1, f2))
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
    valley_idx = [f.index for f in valley]
    cloth = kit.mesh_object("cloth", bm, "fabricSheer", smooth=75.0)
    cloth.data.materials.append(kit.pal("fabricSheerFold"))  # 第二个材质槽（序号 1）：谷底的面
    for i in valley_idx:  # 注意：_finish 里 materials.clear() 会把所有面的材质序号复位，所以要在加完槽之后再设
        cloth.data.polygons[i].material_index = 1
    # 系带：一条沿弧线下垂 6 cm 的布带，横束在布上（椭圆截面：Y 方向 5.6 cm、Z 方向 5 cm），颜色是更深一档的纱，不描边
    tie_z = rim + tie_t * (H - 2 * rim)
    x_in = side * (W / 2 - w_tie) - side * 0.012
    x_end = side * (W / 2 - 0.018)
    pts = []
    for k in range(9):
        s_ = k / 8
        pts.append((x_in + (x_end - x_in) * s_, 0.0, tie_z + 0.03 - 0.06 * 4 * s_ * (1 - s_)))
    ry_tie = amp(tie_t) + th / 2 + 0.012
    strap = kit.tube(kit.noline("tie"), pts, ry_tie, 0.025, "fabricSheerFold", seg=8, ref=(0, 0, 1))
    # 黄铜挂钩：系带靠墙一端的球头，后面一根短柱伸向墙（不碰墙，不超出布的包围盒）
    hz = pts[-1][2]
    ball = kit.blob(kit.nocast("hookBall"), 0.022, (x_end, 0.0, hz), "brass", subdiv=2)
    stem = kit.cyl(kit.nocast("hookStem"), 0.011, 0.05, (x_end, -0.025, hz), "brass", verts=10, bevel=0, rot=(90, 0, 0))
    return [cloth, strap, ball, stem]


@builder("curtain_l")
def curtain_l():
    return _curtain(+1)


@builder("curtain_r")
def curtain_r():
    return _curtain(-1)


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
    """七件资产并排、真实相对尺寸：正交相机，前方三象限视角。counter_window 用截短到 2.4 m 的版本。"""
    out = os.path.join(kit.ROOT, "blender", "out", "preview")
    os.makedirs(out, exist_ok=True)
    kit.reset()
    order = ["chair_spindle_low", "lamp_brass", "vase_hydrangea", "book_stack", "curtain_l", "curtain_r", "counter_window"]
    roots, x = [], 0.0
    for aid in order:
        fn = BUILDERS[aid][0]
        kit.begin(aid)
        parts = fn(width=2.4) if aid == "counter_window" else fn()
        root = kit.asset(aid, parts)
        m = kit.measure(root)
        w = m["max"][0] - m["min"][0]
        root.location = (x - m["min"][0] + 0.0, 0, 0)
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
        print(f"asset {k}: {v['triangles']} tris, slots {v['slots']}")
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
