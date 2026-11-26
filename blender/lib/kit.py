"""海景自习室的 Blender 建模工具。只在命令行无界面模式下用：blender -b -P blender/build_furniture.py

坐标：Blender 是 Z 向上、资产正面朝 -Y；导出器转成 glTF 的 Y 向上、正面朝 +Z（(x, y, z) → (x, z, -y)）。
"""
import json
import math
import os

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))

# 不投影零件的对象名后缀。不能用 ".nocast"：three.js 的 GLTFLoader 会把节点名里的 "." 删掉（PropertyBinding.sanitizeNodeName）。
NOCAST = "_nocast"
# 不描边零件的对象名标记（同样不能用点号）：零件照常渲染和投影，只是不进运行时的描边外壳。可以和 _nocast 同时出现，顺序不限。
NOLINE = "_noline"


def _load(name):
    with open(os.path.join(ROOT, "blender", name), encoding="utf-8") as f:
        return json.load(f)


PALETTE = _load("palette.json")
LAYOUT = _load("layout.json")
DIMS = LAYOUT["dims"]
SHELF = LAYOUT["shelf"]                        # 书架模数（layout.ts 的 SHELF）：bay / depth / height / side / back / board / cabinetTop / levels / cornice / row
CHAIR_WINDSOR_TOP = LAYOUT["chairWindsorTop"]  # 长桌椅椅背顶的上限（看海规则）
TRIM_EMBED = 0.02  # 与 layout.ts 的 TRIM.embed 相同（贴墙的东西插进墙里的深度）；资产门 src/world/assets.test.ts 断言台面后沿插进墙正好这么深，改一边忘了另一边会失败
WALL_SHELF = LAYOUT["wallShelf"]               # 休息室茶水台上方的搁板（layout.ts 的 WALL_SHELF）：y / rise / depth
TERRACE = LAYOUT["terrace"]                    # 露台（layout.ts 的 TERRACE）：loungerTop / planterTop / parasol { radius, clear, pole }
PALM = LAYOUT["palm"]                          # 椰子树的形（layout.ts 的 PALM）：lean / trunkRadius / frondMin

_scope = ""  # 当前资产 id：零件名都以它开头，避免多件资产同名零件被 Blender 加上 ".001"（点号会被运行时吃掉）


def obstacle(obstacle_id):
    """布局里的一个障碍物：返回 (宽 x, 深 z, 高)。"""
    o = next(o for o in LAYOUT["obstacles"] if o["id"] == obstacle_id)
    r = o["rect"]
    return (r["x1"] - r["x0"], r["z1"] - r["z0"], o["height"])


def seat_height(fixture):
    """布局里某一类座位（fixture：sofa / bean / stool ……）的座面高度。"""
    return next(s for s in LAYOUT["seats"] if s["fixture"] == fixture)["seatHeight"]


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def begin(asset_id):
    global _scope
    _scope = asset_id


def _srgb_to_linear(c):
    c = c / 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def pal(slot):
    """色板槽位对应的材质。材质名 pal.<slot> 就是运行时认的全部信息；视口颜色只为预览。"""
    if slot != "glow" and slot not in PALETTE["slots"]:
        raise KeyError(f"unknown palette slot: {slot}")
    name = "pal." + slot
    m = bpy.data.materials.get(name)
    if m is None:
        m = bpy.data.materials.new(name)
        src = PALETTE["flat"]["lampGlow"] if slot == "glow" else PALETTE["slots"][slot]["lit"]
        r, g, b = (_srgb_to_linear(v) for v in src)
        m.diffuse_color = (r, g, b, 1.0)
    return m


# ───────────── 网格收尾：材质、命名、平滑 ─────────────

def smooth_by_angle(mesh, degrees=40.0):
    """全部面平滑，夹角大于阈值的棱保持硬边。用 bmesh 自己做，不依赖某个版本的算子名。"""
    bm = bmesh.new()
    bm.from_mesh(mesh)
    lim = math.radians(degrees)
    for f in bm.faces:
        f.smooth = True
    for e in bm.edges:
        if len(e.link_faces) == 2:
            e.smooth = e.calc_face_angle(0.0) <= lim
        else:
            e.smooth = False
    bm.to_mesh(mesh)
    bm.free()


def _finish(o, name, slot, smooth=40.0):
    o.name = f"{_scope}_{name}" if _scope else name
    o.data.name = o.name
    o.data.materials.clear()
    o.data.materials.append(pal(slot))
    if smooth:
        smooth_by_angle(o.data, smooth)
    return o


def mesh_object(name, bm, slot, smooth=40.0):
    """把 bmesh 变成一个挂在场景里的对象（调用者负责让 bm 的法线朝外）。"""
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    o = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(o)
    return _finish(o, name, slot, smooth)


def _select_only(o):
    for ob in bpy.context.selected_objects:
        ob.select_set(False)
    bpy.context.view_layer.objects.active = o
    o.select_set(True)


def _apply_bevel(o, width, segments, harden=True, angle=50):
    """倒角修改器 + 应用。harden_normals 让大平面的法线保持平整，只有倒角带是圆滑的。"""
    if width <= 0:
        return
    _select_only(o)
    for p in o.data.polygons:
        p.use_smooth = True
    mod = o.modifiers.new("bevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(angle)
    mod.harden_normals = harden
    bpy.ops.object.modifier_apply(modifier=mod.name)


def _place(o, center, rot=(0.0, 0.0, 0.0)):
    """先在原点旋转（度），再平移到 center，并把变换烘进网格。"""
    _select_only(o)
    o.rotation_euler = tuple(math.radians(a) for a in rot)
    o.location = center
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=False)


def _name_only(o, name, slot):
    """倒角修改器已经写好了法线，这里只命名和换材质，不再重算平滑。"""
    return _finish(o, name, slot, smooth=0)


def rbox(name, size, center, slot, bevel=0.015, segments=2, rot=(0.0, 0.0, 0.0)):
    """倒角盒。size = (x, y, z) 米，center 是盒子中心（Blender 坐标）；rot = 绕 X/Y/Z 的角度（度，传单个数表示绕 Z）。"""
    if isinstance(rot, (int, float)):
        rot = (0.0, 0.0, rot)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0))
    o = bpy.context.active_object
    o.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    _apply_bevel(o, min(bevel, min(size) * 0.45), segments)
    _place(o, center, rot)
    return _name_only(o, name, slot)


def chamfer_box(name, size, center, slot, width, max_seg=0.5):
    """棱边全是单段 45° 倒角的盒子：每个倒角面是一整块平面（平直着色，不插值法线），宽 width * √2。
    和 rbox 的区别：rbox 的圆角由 2–3 段 1 cm 宽的窄面组成、法线平滑过渡，远看一个像素里挤着几段，明暗带（受光 → 背光）落在亚像素的一条上，读成一排点；
    单段倒角每面 4 cm 左右，在 10 m 处约 2–3 个像素，颜色稳定。用于台面（第 6 轮验收：台面前沿的点状亮线）。size 的最小边要 > 2 × width。"""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation(center) @ Matrix.Diagonal((size[0], size[1], size[2], 1.0)))
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=width, offset_type="OFFSET", segments=1, profile=0.5, affect="EDGES")
    # 长边每 max_seg 一刀：台面 12.4 m 长，一个四边形要跨半个画面，三角形插值的世界坐标 / 阴影坐标误差大，受光边缘上有个别像素的帧哈希每隔几帧差 1 级
    long_edges = [e for e in bm.edges if abs(e.verts[0].co.x - e.verts[1].co.x) > max_seg]
    if long_edges:
        longest = max(abs(e.verts[0].co.x - e.verts[1].co.x) for e in long_edges)
        bmesh.ops.subdivide_edges(bm, edges=long_edges, cuts=int(longest // max_seg), use_grid_fill=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return mesh_object(name, bm, slot, 40.0)


def cyl(name, radius, height, center, slot, verts=20, bevel=0.01, radius_top=None, rot=(0.0, 0.0, 0.0)):
    """圆柱或圆台（radius_top 不同于 radius 时），轴沿 Z；rot = 绕中心的欧拉角（度）。"""
    bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=radius, radius2=radius if radius_top is None else radius_top, depth=height, location=(0, 0, 0))
    o = bpy.context.active_object
    _apply_bevel(o, min(bevel, radius * 0.45), 2, angle=50)
    _place(o, center, rot)
    return _name_only(o, name, slot)


def lathe(name, profile, slot, steps=20, smooth=40.0, offset=(0.0, 0.0, 0.0), ribs=None, loop=False):
    """旋转体。profile 是 (半径, 高度) 的点列，从下到上；首尾半径为 0 时自动封口。offset 平移整个旋转体（轴仍沿 Z）。
    ribs = (条数, 深度)：沿圆周的浅棱（只向内收，θ = 0 处半径不变，所以包围盒半径等于 profile 的最大半径）；steps 要是条数的整数倍。
    loop = True：截面是一个闭合的环（所有半径 > 0），最后一圈接回第一圈——一个圆环（灯罩下沿的黄铜圈：中间是空的，从下面看得见发光的灯罩）。"""
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        if r <= 1e-6:
            rings.append([bm.verts.new((0.0, 0.0, z))])
        else:
            def rr(i):
                if not ribs:
                    return r
                return r * (1 - ribs[1] * (1 - math.cos(ribs[0] * 2 * math.pi * i / steps)) / 2)
            rings.append([bm.verts.new((rr(i) * math.cos(2 * math.pi * i / steps), rr(i) * math.sin(2 * math.pi * i / steps), z)) for i in range(steps)])
    for a, b in zip(rings, rings[1:] + (rings[:1] if loop else [])):
        for i in range(steps):
            j = (i + 1) % steps
            if len(a) == 1 and len(b) == 1:
                continue
            if len(a) == 1:
                bm.faces.new((a[0], b[i], b[j]))
            elif len(b) == 1:
                bm.faces.new((a[i], b[0], a[j]))
            else:
                bm.faces.new((a[i], b[i], b[j], a[j]))
    if any(offset):
        bmesh.ops.translate(bm, verts=bm.verts, vec=offset)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return mesh_object(name, bm, slot, smooth)


def blob(name, radius, center, slot, scale=(1, 1, 1), subdiv=2, bump=0.0, seed=0, rot=(0, 0, 0), mix=None, smooth=60.0):
    """球体（icosphere）。scale 压扁/拉长；bump 是顶点沿半径的伪随机起伏（占半径的比例，函数固定→每次构建一样）；
    mix = (槽位, 比例) 时按面哈希把一部分面换成另一种材质。rot = 欧拉角（度）。"""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=radius)
    if bump:
        for i, v in enumerate(bm.verts):  # 每个顶点一个固定的伪随机起伏：团簇的"小花"感
            h = math.modf(abs(math.sin(i * 12.9898 + seed * 78.233) * 43758.5453))[0] - 0.5
            v.co *= 1.0 + bump * 2 * h
    for v in bm.verts:
        v.co = Vector((v.co.x * scale[0], v.co.y * scale[1], v.co.z * scale[2]))
    bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Euler(tuple(math.radians(a) for a in rot)).to_matrix())
    bmesh.ops.translate(bm, verts=bm.verts, vec=center)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = mesh_object(name, bm, slot, smooth)
    if mix:
        # 按面心沿一个固定方向的位置分区：该方向一侧的面换成另一种材质（比例 mix[1]），得到整片的颜色渐变而不是碎斑
        o.data.materials.append(pal(mix[0]))
        d = Vector((0.5, -0.4, 0.8)).normalized()
        cs = sorted(((p.center - Vector(center)).dot(d), p.index) for p in o.data.polygons)
        for _, idx in cs[int(len(cs) * (1 - mix[1])):]:
            o.data.polygons[idx].material_index = 1
    return o


def tube_bm(bm, pts, rx, ry, seg=8, caps=True, ref=(0, 0, 1)):
    """往一个 bmesh 里加一根管（见 tube）；一个对象里放很多根互不相连的管时用（藤、叶柄）。"""
    pts = [Vector(p) for p in pts]
    rings = []
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        n = t.cross(Vector(ref)).normalized()
        b = n.cross(t).normalized()
        rings.append([bm.verts.new(p + n * (rx * math.cos(2 * math.pi * k / seg)) + b * (ry * math.sin(2 * math.pi * k / seg))) for k in range(seg)])
    for a, b in zip(rings, rings[1:]):
        for k in range(seg):
            bm.faces.new((a[k], a[(k + 1) % seg], b[(k + 1) % seg], b[k]))
    if caps:
        bm.faces.new(rings[0][::-1])
        bm.faces.new(rings[-1])


def tube(name, pts, rx, ry, slot, seg=8, smooth=50.0, caps=True, ref=(0, 0, 1)):
    """沿折线 pts 扫出的圆（椭圆）截面管，用于弯的细长零件（椅背横梁、托架）。
    n = 切线 × ref，b = n × 切线；rx 沿 n，ry 沿 b。ref 要选成永远不与路径平行的方向，否则截面会翻转。"""
    bm = bmesh.new()
    tube_bm(bm, pts, rx, ry, seg, caps, ref)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return mesh_object(name, bm, slot, smooth)


def rod(name, a, b, radius, slot, verts=8, radius_top=None, smooth=60.0):
    """两点之间的直杆（圆柱 / 圆台，a 端半径 radius，b 端 radius_top），侧面平滑、端面是硬边。"""
    a, b = Vector(a), Vector(b)
    d = b - a
    bm = bmesh.new()
    m = Matrix.Translation((a + b) / 2) @ Vector((0, 0, 1)).rotation_difference(d.normalized()).to_matrix().to_4x4()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=verts, radius1=radius, radius2=radius if radius_top is None else radius_top, depth=d.length, matrix=m)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return mesh_object(name, bm, slot, smooth)


def frame(name, w, h, bar, thick, center, slot):
    """x–z 平面里的矩形框（外廓 w × h，边条宽 bar，沿 Y 厚 thick），一个封闭实体：门框、画框。平直着色。"""
    bm = bmesh.new()
    cx, cy, cz = center
    def ring(hw, hh, y):
        return [bm.verts.new((cx + sx * hw, cy + y, cz + sz * hh)) for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    of, ob = ring(w / 2, h / 2, -thick / 2), ring(w / 2, h / 2, thick / 2)
    nf, nb = ring(w / 2 - bar, h / 2 - bar, -thick / 2), ring(w / 2 - bar, h / 2 - bar, thick / 2)
    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new((of[i], of[j], nf[j], nf[i]))   # 正面的一条边
        bm.faces.new((ob[j], ob[i], nb[i], nb[j]))   # 背面
        bm.faces.new((of[j], of[i], ob[i], ob[j]))   # 外侧
        bm.faces.new((nf[i], nf[j], nb[j], nb[i]))   # 内侧
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return mesh_object(name, bm, slot, 0)


def prism_y(name, poly, y0, y1, slot, smooth=40.0):
    """把 (x, z) 平面里的多边形沿 Y 从 y0 挤到 y1 的实体（摊开的书的纸页）。"""
    bm = bmesh.new()
    a = [bm.verts.new((x, y0, z)) for x, z in poly]
    b = [bm.verts.new((x, y1, z)) for x, z in poly]
    n = len(poly)
    bm.faces.new(a)
    bm.faces.new(b[::-1])
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((a[j], a[i], b[i], b[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return mesh_object(name, bm, slot, smooth)


def bounds(parts):
    """一组零件的包围盒 (min, max)（Blender 坐标；变换都已烘进顶点）。"""
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for o in parts:
        for v in o.data.vertices:
            lo = Vector((min(lo.x, v.co.x), min(lo.y, v.co.y), min(lo.z, v.co.z)))
            hi = Vector((max(hi.x, v.co.x), max(hi.y, v.co.y), max(hi.z, v.co.z)))
    return lo, hi


def move(parts, vec):
    """整组零件平移（烘进顶点）。"""
    m = Matrix.Translation(vec)
    for o in parts:
        o.data.transform(m)
        o.data.update()
    return parts


def rotate(parts, axis, degrees):
    """整组零件绕过原点的轴旋转（烘进顶点）。只给没有自定义法线的零件用（bmesh 建的、不带倒角修改器的）。"""
    m = Matrix.Rotation(math.radians(degrees), 4, axis)
    for o in parts:
        o.data.transform(m)
        o.data.update()
    return parts


def centre(parts, x=True, y=True, floor=False):
    """把整组零件的包围盒在 x / y 上居中到原点（资产门要求占地中心在原点 ±1 cm）；floor = True 时最低点落到 z = 0。"""
    lo, hi = bounds(parts)
    return move(parts, (-(lo.x + hi.x) / 2 if x else 0.0, -(lo.y + hi.y) / 2 if y else 0.0, -lo.z if floor else 0.0))


def extrude_profile(name, poly, thickness, slot, center=0.0, bevel=0.008):
    """把 (y, z) 平面里的多边形（顶点按逆时针给）沿 X 挤出成厚 thickness 的实体，中心在 x = center；用于托架。"""
    bm = bmesh.new()
    lo, hi = center - thickness / 2, center + thickness / 2
    a = [bm.verts.new((lo, y, z)) for y, z in poly]
    b = [bm.verts.new((hi, y, z)) for y, z in poly]
    n = len(poly)
    bm.faces.new(a[::-1])
    bm.faces.new(b)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((a[i], a[j], b[j], b[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    o = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(o)
    _apply_bevel(o, bevel, 2, angle=50)
    return _name_only(o, name, slot)


def nocast(name):
    """薄零件（厚度 < 2 cm）的对象名：以 _nocast 结尾，运行时不投影。"""
    return name + NOCAST


def noline(name):
    """不描边零件的对象名：含 _noline，运行时不进描边外壳（仍然渲染、仍然按 _nocast 决定是否投影）。"""
    return name + NOLINE


def asset(asset_id, parts):
    """把零件挂到一个以资产 id 命名的空物体下（它在 GLB 里就是这件资产的根节点，位于原点）。"""
    root = bpy.data.objects.new(asset_id, None)
    bpy.context.collection.objects.link(root)
    for p in parts:
        p.parent = root
    return root


# ───────────── 量取 ─────────────

def measure(root):
    """资产的包围盒（Blender 坐标）、三角面数、用到的槽位。"""
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    tris = 0
    slots = set()
    deps = bpy.context.evaluated_depsgraph_get()
    for o in root.children_recursive:
        if o.type != "MESH":
            continue
        ev = o.evaluated_get(deps)
        mesh = ev.to_mesh()
        mesh.calc_loop_triangles()
        tris += len(mesh.loop_triangles)
        for v in mesh.vertices:
            w = o.matrix_world @ v.co
            lo = Vector((min(lo.x, w.x), min(lo.y, w.y), min(lo.z, w.z)))
            hi = Vector((max(hi.x, w.x), max(hi.y, w.y), max(hi.z, w.z)))
        for m in o.data.materials:
            slots.add(m.name.removeprefix("pal."))
        ev.to_mesh_clear()
    return {"min": list(lo), "max": list(hi), "triangles": tris, "slots": sorted(slots)}


def signed_volume(o):
    """网格有向体积（Blender 坐标）。> 0 表示三角面绕向朝外。"""
    mesh = o.data
    mesh.calc_loop_triangles()
    vol = 0.0
    for t in mesh.loop_triangles:
        a, b, c = (o.matrix_world @ mesh.vertices[i].co for i in t.vertices)
        vol += a.dot(b.cross(c)) / 6.0
    return vol


def check(root):
    """逐零件的自检，返回问题列表：非流形边（零件必须是封闭实体）、有向体积 ≤ 0（法线朝内）、
    包围盒最薄处 < 2 cm 却没有 _nocast 后缀、材质不是 pal.*。"""
    issues = []
    for o in root.children_recursive:
        if o.type != "MESH":
            continue
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bad = sum(1 for e in bm.edges if len(e.link_faces) != 2)
        bm.free()
        if bad:
            issues.append(f"{o.name}: {bad} non-manifold edges")
        if signed_volume(o) <= 0:
            issues.append(f"{o.name}: signed volume <= 0 (normals inward?)")
        d = o.dimensions
        if min(d) < 0.0199 and not o.name.endswith(NOCAST):
            issues.append(f"{o.name}: thinner than 2 cm ({min(d) * 100:.1f} cm) but not {NOCAST}")
        for m in o.data.materials:
            if not m.name.startswith("pal."):
                issues.append(f"{o.name}: material {m.name} is not pal.*")
    return issues


def to_gltf_box(m):
    """Blender (x, y, z；Z 向上，正面 -Y) → glTF (x, y, z；Y 向上，正面 +Z)：(x, z, -y)。"""
    (x0, y0, z0), (x1, y1, z1) = m["min"], m["max"]
    return {"min": [x0, z0, -y1], "max": [x1, z1, -y0]}


def export_glb(path, roots):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for r in roots:
        r.select_set(True)
        for o in r.children_recursive:
            o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_texcoords=False,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="NONE",
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_skins=False,
        export_morph=False,
    )
