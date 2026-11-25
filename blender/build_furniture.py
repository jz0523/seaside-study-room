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
from mathutils import Vector  # noqa: E402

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
    # 横档：两侧各一根前后向、中间一根左右向，圆杆直径 2.2 cm，两头插进腿里
    zs = 0.13
    lx = 0.15 + (0.34 - zs) * math.tan(math.radians(splay))
    ly = 0.14 + (0.34 - zs) * math.tan(math.radians(splay))
    for i, sx in enumerate((-1, 1)):
        parts.append(kit.cyl(f"stretcherSide{i}", 0.011, 2 * ly + 0.03, (sx * lx, 0, zs), "woodHoney", verts=8, bevel=0, rot=(90, 0, 0)))
    parts.append(kit.cyl("stretcherMid", 0.011, 2 * lx + 0.02, (0, 0, zs), "woodHoney", verts=8, bevel=0, rot=(0, 90, 0)))
    # 椅背在 +Y 一侧：一根向后弓出的顶梁 + 两根边柱 + 七根细杆（Windsor 的弓形背）
    def arc_y(x):
        return 0.17 + 0.03 * (1 - (x / 0.19) ** 2)
    pts = [(x, arc_y(x), top - 0.03) for x in [-0.19 + 0.0475 * i for i in range(9)]]
    parts.append(kit.tube("rail", pts, 0.02, 0.03, "woodHoney", seg=8, ref=(0, 0, 1)))  # 厚 4 cm、高 6 cm：0.58–0.64
    for i, x in enumerate((-0.17, 0.17)):
        parts.append(kit.cyl(f"post{i}", 0.014, top - 0.02 - 0.34, (x, arc_y(x), (top - 0.02 + 0.34) / 2), "woodHoney", verts=8, bevel=0))
    for i, x in enumerate((-0.12, -0.08, -0.04, 0.0, 0.04, 0.08, 0.12)):
        # 细杆直径 1.8 cm，比投影体的最小厚度薄：对象名以 _nocast 结尾，不投影
        parts.append(kit.cyl(kit.nocast(f"spindle{i}"), 0.009, top - 0.04 - 0.34, (x, arc_y(x), (top - 0.04 + 0.34) / 2), "woodHoney", verts=6, bevel=0))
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
    """参考图 2 的窗边长台：厚木台面 + 靠墙的背板 + 窗间墙位置成对的弧形托架。背（靠墙）朝 -Y。"""
    w, d, h = kit.obstacle("counter-window")
    if width:
        w = width  # 只给 --preview 的并排图用的截短版
    th = 0.06
    parts = [kit.rbox("top", (w, d, th), (0, 0, h - th / 2), "woodHoney", bevel=0.028, segments=3)]
    # 背板（墙裙）：5 cm 厚，从地面到 z 0.62（插进台面 2 cm），这样资产包围盒高度正好是台面高，离台面后沿 3 cm
    yb = -d / 2 + 0.03 + 0.025
    parts.append(kit.rbox("apron", (w - 0.12, 0.05, 0.62), (0, yb, 0.31), "woodHoney", bevel=0.01, segments=2))
    mids, cx = _counter_piers()
    xs = []
    for m in mids:
        xs += [m - cx - 0.16, m - cx + 0.16]
    xs += [-w / 2 + 0.35, w / 2 - 0.35] if not width else []
    xs = [x for x in xs if abs(x) < w / 2 - 0.1]
    # 弧形托架：沿一段椭圆弧（圆心在台面下方、房间一侧）扫出的 5 × 6 cm 木条，一头插进背板，一头插进台面
    yc, zc, a, b = yb + 0.43 * math.cos(math.radians(14)), 0.2, 0.43, 0.40
    arc = [(yc - a * math.cos(math.radians(t)), zc + b * math.sin(math.radians(t))) for t in (14, 24, 36, 48, 60, 72, 82, 88)]
    path = [(0, y, z) for y, z in arc] + [(0, arc[-1][0] + 0.0, 0.628)]
    for i, x in enumerate(xs):
        parts.append(kit.tube(f"bracket{i}", [(x, y, z) for _, y, z in path], 0.025, 0.03, "woodHoney", seg=6, ref=(1, 0, 0)))
    return parts


@builder("lamp_brass")
def lamp_brass():
    """参考图 1 的黄铜台灯：圆底座 + 细立柱 + 扁圆穹顶灯罩，灯罩下露出发暖光的灯泡。"""
    base = kit.lathe("base", [
        (0, 0), (0.07, 0), (0.08, 0.006), (0.08, 0.014), (0.072, 0.023), (0.04, 0.03), (0.02, 0.048),
        (0.013, 0.07), (0.013, 0.14), (0.021, 0.15), (0.021, 0.164), (0.013, 0.174), (0.013, 0.30),
        (0.021, 0.31), (0.021, 0.36), (0, 0.36),
    ], "brass", steps=16)
    zb = 0.33
    dome = kit.lathe("shade", [
        (0, zb), (0.125, zb), (0.14, zb + 0.008), (0.14, zb + 0.016), (0.122, zb + 0.044), (0.09, zb + 0.067),
        (0.045, zb + 0.084), (0, zb + 0.09),
    ], "brass", steps=20)
    bulb = kit.blob("bulb", 0.05, (0, 0, 0.325), "glow", scale=(1, 1, 0.55), subdiv=2)
    return [base, dome, bulb]


@builder("vase_hydrangea")
def vase_hydrangea():
    """白瓷瓶 + 四团绣球花（起伏的球，白/淡蓝两色按面混合）+ 一圈厚叶。"""
    vase = kit.lathe("vase", [
        (0, 0), (0.04, 0), (0.054, 0.008), (0.065, 0.05), (0.063, 0.1), (0.048, 0.134), (0.037, 0.148), (0.043, 0.16), (0, 0.16),
    ], "ceramic", steps=16)
    parts = [vase, kit.cyl("stems", 0.02, 0.2, (0, 0, 0.2), "leaf", verts=8, bevel=0)]  # z 0.10–0.30：下端埋在瓶里，上端埋在花球里
    balls = [  # (半径, 中心, 主色, 混入色, 混入比例)
        (0.062, (0.0, 0.0, 0.285), "petalBlue", "petalWhite", 0.2),
        (0.058, (0.07, -0.02, 0.24), "petalWhite", "petalBlue", 0.2),
        (0.060, (-0.06, 0.035, 0.255), "petalWhite", "petalBlue", 0.25),
        (0.056, (0.0, 0.07, 0.31), "petalBlue", "petalWhite", 0.3),
    ]
    for i, (r, c, main, other, frac) in enumerate(balls):
        parts.append(kit.blob(f"ball{i}", r, c, main, subdiv=3, bump=0.09, seed=i + 1, mix=(other, frac)))
    for i in range(6):
        phi = math.radians(i * 60 + 20)
        length = 0.085 + 0.01 * (i % 2)
        cr = 0.09
        centre = (-math.sin(phi) * cr, math.cos(phi) * cr, 0.2 + 0.03)
        parts.append(kit.blob(f"leaf{i}", 1.0, centre, "leaf", scale=(0.036, length, 0.0125), subdiv=2, rot=(28, 0, math.degrees(phi))))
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
    面是 x×高 的网格：每列按正弦褶皱在 Y 方向起伏，每行按"收腰曲线"缩放宽度，再沿 Y 方向加厚到 2.5 cm（圆角边）。"""
    H, W, tie_t = 2.32, 0.62, 0.38
    w_top, w_tie, w_bot = W, 0.18, 0.46
    cols, pleats = 15, 3
    ts = [0, 0.07, 0.15, 0.23, 0.30, 0.34, tie_t, 0.42, 0.47, 0.54, 0.62, 0.70, 0.78, 0.85, 0.91, 0.96, 1.0]
    rows = len(ts)
    th = 0.025
    rim = 0.006

    def smooth(a, b, x):
        u = min(1.0, max(0.0, (x - a) / (b - a)))
        return u * u * (3 - 2 * u)

    def width(t):
        if t >= tie_t:
            return w_tie + (w_top - w_tie) * smooth(tie_t, 0.95, t)
        return w_tie + (w_bot - w_tie) * smooth(tie_t, 0.0, t)

    def amp(t):
        return 0.026 + 0.018 * math.exp(-(((t - tie_t) / 0.2) ** 2)) + 0.014 * smooth(0.3, 0.0, t)

    def P(u, t):
        """面上一点（Blender 坐标）。u：0 = 自由内缘，1 = 贴墙外缘；t：0 = 下摆，1 = 杆。"""
        x = side * (W / 2 - width(t) * (1 - u))
        y = amp(t) * math.sin(2 * math.pi * pleats * u)
        z = rim + t * (H - 2 * rim)
        return Vector((x, y, z))

    bm = bmesh.new()
    F, B = {}, {}
    for j, t in enumerate(ts):
        for i in range(cols):
            u = i / (cols - 1)
            p = P(u, t)
            F[i, j] = bm.verts.new(p + Vector((0, th / 2, 0)))
            B[i, j] = bm.verts.new(p - Vector((0, th / 2, 0)))
    for j in range(rows - 1):
        for i in range(cols - 1):
            bm.faces.new((F[i, j], F[i + 1, j], F[i + 1, j + 1], F[i, j + 1]))
            bm.faces.new((B[i, j], B[i, j + 1], B[i + 1, j + 1], B[i + 1, j]))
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
        p = (F[i, j].co + B[i, j].co) / 2 + out.normalized() * rim
        mids.append(bm.verts.new(p))
    n = len(peri)
    for k in range(n):
        (i0, j0), (i1, j1) = peri[k], peri[(k + 1) % n]
        bm.faces.new((F[i0, j0], F[i1, j1], mids[(k + 1) % n], mids[k]))
        bm.faces.new((mids[k], mids[(k + 1) % n], B[i1, j1], B[i0, j0]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    cloth = kit.mesh_object("cloth", bm, "fabricCream", smooth=75.0)
    tie_w = w_tie + 0.03
    tie_z = rim + tie_t * (H - 2 * rim)
    strap = kit.rbox("tie", (tie_w, 2 * amp(tie_t) + th + 0.03, 0.04), (side * (W / 2 - w_tie / 2), 0, tie_z), "fabricSage", bevel=0.015, segments=2)
    return [cloth, strap]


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
