"""M3 批次 C：挂在头上的东西（发型 ×6 和各自的"帽下"版、眼镜、耳机、毛线帽）和手里的茶杯。build_avatar.py 调用，导进同一个 avatar.glb。

全部是静态网格（不蒙皮），按模型坐标建模（Blender：Z 向上，脸朝 -Y，原点在两脚之间的地面上）；运行时挂到 head 骨（茶杯挂到 handR 骨）上的一个组里，
那个组把"骨的关节在绑定姿势里的位置"减掉，所以这里的坐标原样可用。

发型的做法（和身体同一套：lib/sdf.py 的距离场 + surface nets）：
  头发 = { 颅骨的距离场外扩一层 T(p) } ∩ { 在发际线 L(az) 以上 }，再和几缕"发束"（压扁的圆台链：马尾、双马尾）平滑并。
  - 颅骨 = 头去掉耳朵（build_avatar.head_fn(ears=False)）。垂下来的发型（波波头、卷发、长发）在头最宽的高度以下不再跟着下巴收进去：
    取样点的 z 夹在那个高度上（= 把最宽的那一圈截面竖直拉下来），再按高度缩放一点（发尾内扣 / 外翘）。
  - T(p)：头皮以上多厚。发束的起伏、后脑的"上层压下层"的一道台阶都写在 T 里（平滑的鼓包，不是一根根的刺）。
  - L(az)：绕头一圈的发际线高度（az = 方位角，0 = 正前方，正 = 小人自己的左手边 +X）。刘海的弧、鬓角、露不露耳朵、后颈盖到哪，都是这条线。
    脸的开口是这条线上很陡的一段。切口用平滑交，发梢是圆的。
  取面之后：埋在头和脖子里的面删掉、洞口封上，减到几百面；法线用网格自己的平滑法线（按夹角分硬边）。

毛线帽：戴帽时发型换成它的"帽下"版（节点 hair_<i>_cap）——同一个距离场在帽檐线以下的那一部分（鬓角、发尾、帽檐下露出的刘海），
由这里切出来；马尾、双马尾的发束从帽子里穿出来（只切掉帽壳里面的那一段）。

三角面上限：每款发型 ≤ 900，每件配饰 ≤ 400，茶杯 ≤ 120（HAIR_TRIS / ACC_TRIS / CUP_TRIS；build 时核对）。
"""
import math

import bmesh
import bpy
import numpy as np
import sdf
from mathutils import Vector

HAIR_TRIS = 900
ACC_TRIS = 400
CUP_TRIS = 120
HAIR_NAMES = ["short", "bob", "twinTails", "ponytail", "curly", "long"]
# 刘海离眼睛上沿至少这么远（米）
BANGS_CLEAR = 0.015
# 网格里的"区域"（材质名 wear.<区域>；运行时 src/avatar/regions.ts 的 WEAR_REGIONS 是同一张表）→ 预览用的调色板槽位
WEAR_SLOT = {"hair": "hairBrown", "ink": "faceInk", "cream": "clothCream", "teal": "seaCloth", "knit": "fabricCoral", "shine": "ceramic", "tea": "bookOchre"}


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def ring(points):
    """绕头一圈的周期曲线：过 (方位角°, 值) 这些点，点与点之间余弦插值（每个控制点处切线水平：相邻的高点和低点之间是一段圆润的 S 弯）。
    返回 f(az 数组, 度) → 值。控制点只写 0–180 的一半时用 mirror()。"""
    pts = sorted((float(a), float(v)) for a, v in points)
    if pts[0][0] > -180.0:
        pts = [(pts[-1][0] - 360.0, pts[-1][1])] + pts
    if pts[-1][0] < 180.0:
        pts = pts + [(pts[1][0] + 360.0, pts[1][1])]
    xs = np.array([p[0] for p in pts])
    vs = np.array([p[1] for p in pts])

    def f(az):
        i = np.clip(np.searchsorted(xs, az, side="right") - 1, 0, len(xs) - 2)
        t = np.clip((az - xs[i]) / (xs[i + 1] - xs[i]), 0.0, 1.0)
        return vs[i] + (vs[i + 1] - vs[i]) * (0.5 - 0.5 * np.cos(np.pi * t))
    return f


def mirror(points):
    """左右对称的一圈：只写 az ≥ 0 的控制点。"""
    out = list(points)
    out += [(-a, v) for a, v in points if 0.0 < a < 180.0]
    return out


class Styler:
    """发型和帽子共用的量：颅骨的距离场、方位角、头表面上的点。b = build_avatar.Body，head_fn = build_avatar.head_fn。"""

    def __init__(self, b, head_fn):
        self.b = b
        self.h, self.chin = b.h, b.chin
        self.skull = head_fn(self.h, self.chin, ears=False)
        self.head = b.head
        self.c = np.array([0.0, 0.0, self.chin + 0.52 * self.h])     # 方位角 / 仰角从这一点量
        ex, ez, erx, erz = b.eye()
        self.eye = (ex, ez, erx, erz)
        self.eye_top = ez + erz
        # 耳朵（head_fn 里的那只椭球）：中心和半轴
        self.ear_c = np.array([0.52 * self.h, 0.035 * self.h, self.chin + 0.40 * self.h])
        self.ear_r = np.array([0.05 * self.h, 0.07 * self.h, 0.092 * self.h])

    def Z(self, k):
        """头高的 k 倍处的高度（k = 0 下巴，1 头顶）。"""
        return self.chin + k * self.h

    def k(self, p):
        return (p[:, 2] - self.chin) / self.h

    def az(self, p):
        return np.degrees(np.arctan2(p[:, 0], -(p[:, 1] - self.c[1])))

    def dir(self, az, el):
        a, e = math.radians(az), math.radians(el)
        return np.array([math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)])

    def on(self, az, el, lift=0.0):
        """颅骨表面上方位角 az、仰角 el 处的点，沿法线抬高 lift。返回 (点, 法线)。"""
        d = self.dir(az, el)
        lo, hi = 0.0, 0.6
        for _ in range(40):
            mid = (lo + hi) / 2
            if float(self.skull((self.c + d * mid)[None, :].astype(np.float32))[0]) < 0:
                lo = mid
            else:
                hi = mid
        p = self.c + d * hi
        n = sdf.gradient(self.skull, p[None, :].astype(np.float32))[0].astype(np.float64)
        return p + n * lift, n

    def dropped(self, p, zeq_k, scale=None):
        """垂下来的发型用的颅骨：最宽的高度（zeq_k）以下，截面不再收进去（z 夹住），再按高度缩放（scale(k) < 1 = 往里收）。"""
        q = p.copy()
        if scale is not None:
            s = scale(self.k(p))
            sx, sy = s if isinstance(s, tuple) else (s, s)                 # 横向和前后可以各缩各的
            q[:, 0] = q[:, 0] / sx.astype(p.dtype)
            q[:, 1] = (q[:, 1] - self.c[1]) / sy.astype(p.dtype) + self.c[1]
        q[:, 2] = np.maximum(q[:, 2], self.Z(zeq_k))
        return self.skull(q)

    def lock(self, p, pts, radii, flat=0.7, normal=None):
        """一缕发束：过 pts 的圆台链（半径 radii），沿 normal 方向压扁到 flat 倍（normal 缺省 = 从头的中心指向发束中点）。"""
        pts = [np.asarray(x, float) for x in pts]
        o = pts[len(pts) // 2]
        n = np.asarray(normal, float) if normal is not None else o - self.c
        n = n / np.linalg.norm(n)
        kq = 1.0 / flat - 1.0

        def squash(q):
            return q + np.outer((q - o) @ n, n) * kq
        q = squash(p.astype(np.float64)).astype(np.float32)
        qp = [squash(x[None, :])[0] for x in pts]
        d = None
        for i in range(len(qp) - 1):
            seg = sdf.round_cone(q, qp[i], qp[i + 1], radii[i], radii[i + 1])
            d = seg if d is None else np.minimum(d, seg)
        return d * flat

    def cut(self, d, p, line, k=0.012):
        """把发际线 line(az)（头高的倍数）以下的部分切掉（平滑交：发梢是圆的）。"""
        return sdf.smax(d, (line(self.az(p)) - self.k(p)) * self.h, k)


# ───────────── 六款发型：每款返回 {"base": 贴头的那一层, "outer": 伸出去的发束（没有 = None）, "edge": 到最近的"造型线"多远（减面时那里留密）,
#                 "ties": [(区域, 中心, 半轴, 转角)], "box": 取样盒} ─────────────

def _box(S, lo_k=-0.05, r=0.07, back=0.07):
    w = 0.5 * S.h + r
    return (-w, -w, S.Z(lo_k)), (w, 0.5 * S.h + back, S.Z(1.0) + r)


def _edge(S, lines):
    """到这些线（每条是 (line(az), 只在哪里算的权重函数或 None)）的竖直距离里最小的一个（米）。"""
    def fn(p):
        az, k = S.az(p), S.k(p)
        out = np.full(len(p), 1.0)
        for line, where in lines:
            e = np.abs(k - line(az)) * S.h
            if where is not None:
                e = np.where(where(az) > 0.5, e, 1.0)
            out = np.minimum(out, e)
        return out
    return fn


def _bump(x, c, w):
    """以 c 为中心、半宽 w 的一个圆润的鼓包（0–1）。"""
    return 1.0 - ss(0.0, 1.0, np.abs(x - c) / w)


def style_short(S):
    """0 短发（默认）：偏分的刘海分成三大片向两边扫，鬓角是耳朵前面一小片圆角，耳朵露着；后脑两层——上层在后脑勺下半压出一道两个弧的台阶，
    下层盖到后颈，发尾三个圆弧略微外翘。"""
    line = ring([
        (-180, 0.05), (-159, 0.085), (-140, 0.055), (-122, 0.25), (-108, 0.46), (-97, 0.505), (-90, 0.495), (-80, 0.43), (-70, 0.435), (-62, 0.50),
        (-52, 0.538), (-35, 0.60), (-13, 0.552), (9, 0.61), (22, 0.715), (33, 0.625), (46, 0.562), (58, 0.52), (62, 0.50), (70, 0.435), (80, 0.43),
        (90, 0.495), (97, 0.505), (108, 0.46), (122, 0.25), (140, 0.055), (159, 0.085), (180, 0.05),
    ])
    ledge = ring(mirror([(0, 0.70), (80, 0.62), (100, 0.50), (122, 0.385), (143, 0.435), (163, 0.37), (180, 0.415)]))

    def back(az):
        return ss(96.0, 112.0, np.abs(az))

    def base(p):
        az, k = S.az(p), S.k(p)
        t = 0.024 + 0.010 * ss(0.5, 0.95, k)                                                  # 头顶蓬一点
        t = t + 0.010 * (1.0 - ss(40.0, 75.0, np.abs(az))) * (1.0 - ss(0.62, 0.9, k))         # 刘海压在额头上有厚度
        t = t + 0.005 * (_bump(az, -13.0, 22.0) + _bump(az, 46.0, 16.0) + _bump(az, -52.0, 14.0)) * (1.0 - ss(0.6, 0.78, k))   # 三片刘海各鼓一下
        t = t + 0.015 * back(az) * ss(-0.007, 0.0, k - ledge(az))                             # 后脑的上层：一道台阶
        t = t + 0.010 * ss(100.0, 125.0, np.abs(az)) * (1.0 - ss(0.05, 0.24, k))              # 发尾外翘
        return S.cut(S.skull(p) - t, p, line, k=0.014)
    return dict(base=base, outer=None, edge=_edge(S, [(line, None), (ledge, back)]), ties=[], box=_box(S, 0.0))


def style_bob(S):
    """1 波波头：齐刘海（中间略高的一道弧，分成三片），两侧和后面垂到下巴上面一点、盖住耳朵，发尾往里扣；整体是一个下宽的钟形。"""
    line = ring(mirror([(0, 0.555), (14, 0.535), (27, 0.56), (40, 0.53), (50, 0.52), (57, 0.13), (72, 0.085), (110, 0.10), (150, 0.115), (180, 0.125)]))

    def scale(k):
        return 1.0 - 0.11 * (1.0 - ss(0.08, 0.34, k))                         # 发尾内扣

    def base(p):
        az, k = S.az(p), S.k(p)
        side = ss(48.0, 60.0, np.abs(az))
        t = 0.028 + 0.007 * ss(0.6, 0.95, k)
        t = t + side * (0.016 + 0.012 * _bump(k, 0.26, 0.26))                                  # 两侧和后面厚，腮帮的高度最鼓
        t = t + 0.006 * (1.0 - side) * (1.0 - ss(0.62, 0.9, k))
        t = t + 0.004 * (_bump(az, 0.0, 14.0) + _bump(az, 40.0, 13.0) + _bump(az, -40.0, 13.0)) * (1.0 - ss(0.6, 0.78, k))
        return S.cut(S.dropped(p, 0.50, scale) - t, p, line, k=0.016)
    return dict(base=base, outer=None, edge=_edge(S, [(line, None)]), ties=[], box=_box(S, 0.02, r=0.09, back=0.09))


def style_twin(S):
    """2 双马尾：中分的刘海向两边分开，耳朵露着；耳后各扎一束，往外往下垂到下巴的高度，发梢略往外翘。发圈是海青色的小珠子。"""
    line = ring(mirror([(0, 0.76), (12, 0.69), (28, 0.60), (44, 0.558), (58, 0.52), (63, 0.50), (71, 0.41), (79, 0.405), (89, 0.49), (97, 0.505), (108, 0.47), (126, 0.30), (150, 0.14), (180, 0.10)]))

    def base(p):
        az, k = S.az(p), S.k(p)
        t = 0.023 + 0.008 * ss(0.55, 0.95, k)
        t = t + 0.011 * _bump(np.abs(az), 36.0, 30.0) * (1.0 - ss(0.62, 0.9, k))               # 两片刘海各鼓一下
        t = t + 0.008 * ss(100.0, 130.0, np.abs(az)) * (1.0 - ss(0.12, 0.3, k))
        return S.cut(S.skull(p) - t, p, line, k=0.014)

    roots = {}
    for sx in (-1, 1):
        roots[sx] = [(sx * 0.218, 0.070, S.Z(0.375)), (sx * 0.282, 0.086, S.Z(0.25)), (sx * 0.318, 0.086, S.Z(0.10)), (sx * 0.338, 0.076, S.Z(-0.01))]

    def outer(p):
        d = None
        for sx in (-1, 1):
            tail = S.lock(p, roots[sx], (0.034, 0.068, 0.070, 0.042), flat=0.82, normal=(sx * 1.0, 0.25, 0.1))
            d = tail if d is None else np.minimum(d, tail)
        return d
    ties = [("teal", (sx * 0.226, 0.072, S.Z(0.358)), (0.050, 0.050, 0.019), (0.0, sx * 135.0, 0.0)) for sx in (-1, 1)]
    return dict(base=base, outer=outer, edge=_edge(S, [(line, None)]), ties=ties, box=((-0.43, -0.305, S.Z(-0.14)), (0.43, 0.31, S.Z(1.0) + 0.06)))


def style_pony(S):
    """3 高马尾：头发向后梳紧（薄），前面两片斜刘海，耳前各一缕鬓角，耳朵露着；后脑勺上方扎一束，先向后上方拱起再垂到后脑勺下沿，发梢略翘。"""
    line = ring([
        (-180, 0.10), (-150, 0.16), (-126, 0.34), (-108, 0.49), (-97, 0.51), (-89, 0.48), (-80, 0.35), (-72, 0.36), (-64, 0.50), (-50, 0.565), (-28, 0.59),
        (-6, 0.635), (11, 0.70), (21, 0.745), (33, 0.64), (50, 0.572), (64, 0.50), (72, 0.36), (80, 0.35), (89, 0.48), (97, 0.51), (108, 0.49), (126, 0.34), (150, 0.16), (180, 0.10),
    ])
    root, _ = S.on(180.0, 64.0, 0.014)
    path = [root, (0.0, 0.212, S.Z(0.995)), (0.0, 0.283, S.Z(0.85)), (0.0, 0.306, S.Z(0.62)), (0.0, 0.296, S.Z(0.38))]

    def base(p):
        az, k = S.az(p), S.k(p)
        t = 0.017 + 0.004 * ss(0.55, 0.95, k)
        t = t + 0.011 * (1.0 - ss(35.0, 68.0, np.abs(az - 2.0))) * (1.0 - ss(0.62, 0.9, k))
        t = t + 0.004 * (_bump(az, -22.0, 22.0) + _bump(az, 46.0, 16.0)) * (1.0 - ss(0.62, 0.8, k))
        return S.cut(S.skull(p) - t, p, line, k=0.012)

    def outer(p):
        return S.lock(p, path, (0.040, 0.070, 0.088, 0.082, 0.044), flat=0.85, normal=(0.0, 1.0, 0.1))
    ties = [("teal", tuple(root + np.array([0.0, 0.012, 0.016])), (0.052, 0.052, 0.020), (38.0, 0.0, 0.0))]
    return dict(base=base, outer=outer, edge=_edge(S, [(line, None)]), ties=ties, box=((-0.31, -0.30, S.Z(0.02)), (0.31, 0.47, S.Z(1.0) + 0.17)))


def style_curly(S):
    """4 蓬松卷发：一朵云——厚厚的一层上面鼓出一团一团的卷（球，彼此平滑相融），垂到腮帮下面，盖住耳朵；刘海是额头上的一排小卷。"""
    line = ring(mirror([(0, 0.545), (25, 0.535), (44, 0.53), (53, 0.50), (59, 0.20), (80, 0.15), (120, 0.14), (180, 0.14)]))
    rng = np.random.default_rng(4)
    clumps = []
    rows = [  # (仰角, 个数, 方位角范围, 半径, 抬高, 往下挪)
        (70.0, 3, (-180.0, 180.0), 0.090, 0.004, 0.0),
        (40.0, 6, (-180.0, 180.0), 0.090, 0.012, 0.0),
        (17.0, 3, (-40.0, 40.0), 0.052, 0.008, 0.0),
        (10.0, 6, (66.0, 294.0), 0.090, 0.018, 0.0),
        (-8.0, 6, (72.0, 288.0), 0.080, 0.026, 0.075),
    ]
    for ri, (el, n, (a0, a1), r, lift, down) in enumerate(rows):
        full = a1 - a0 >= 359.0
        for i in range(n):
            az = a0 + (a1 - a0) * ((i + 0.5 * (ri % 2)) / n if full else (i / (n - 1)))
            az += float(rng.uniform(-3.0, 3.0))
            c, _ = S.on(az, el + float(rng.uniform(-2.0, 2.0)), lift)
            c = c - np.array([0.0, 0.0, down])
            clumps.append((c, r * float(rng.uniform(0.95, 1.05))))

    def base(p):
        k = S.k(p)
        t = 0.030 + 0.004 * ss(0.5, 0.9, k)
        d = S.cut(S.dropped(p, 0.50) - t, p, line, k=0.016)
        for c, r in clumps:
            d = sdf.smin(d, sdf.sphere(p, c, r), 0.036)
        return d
    return dict(base=base, outer=None, edge=lambda p: np.full(len(p), 0.02), ties=[], box=_box(S, 0.0, r=0.13, back=0.13))


def style_long(S):
    """5 长直发：中分，刘海向两边分开；两缕搭在脸旁边到下巴，后面的头发收向后颈再垂到肩，发尾略外翘、下沿是几道弧。盖住耳朵。"""
    line = ring(mirror([
        (0, 0.86), (10, 0.75), (25, 0.625), (41, 0.565), (50, 0.52), (56, 0.07), (68, 0.0), (79, 0.04), (90, 0.16), (100, 0.10),
        (110, -0.07), (124, -0.115), (138, -0.06), (152, -0.115), (166, -0.06), (180, -0.115),
    ]))

    def scale(k):
        low = 1.0 - ss(0.0, 0.36, k)
        # 横向几乎不收（正面和背面看是一挂宽的头发），前后收向后颈（侧面看贴着后背垂下去，靠在椅背上时不往里戳太深），发尾再放开一点
        return 1.0 - 0.05 * low, 1.0 - 0.24 * low + 0.06 * (1.0 - ss(-0.11, 0.0, k))

    def base(p):
        az, k = S.az(p), S.k(p)
        a = np.abs(az)
        t = 0.022 + 0.007 * ss(0.55, 0.95, k)
        t = t + 0.011 * _bump(a, 36.0, 30.0) * (1.0 - ss(0.62, 0.9, k))                                    # 两片刘海
        t = t + 0.011 * _bump(a, 67.0, 13.0) * (1.0 - ss(0.45, 0.6, k))                                    # 脸旁的两缕更厚
        t = t + 0.012 * ss(50.0, 62.0, a) * (1.0 - ss(0.3, 0.5, k))                                        # 盖住耳朵
        t = t + 0.008 * np.cos(np.radians((a - 124.0) * 360.0 / 28.0)) * ss(108.0, 120.0, a) * (1.0 - ss(0.1, 0.4, k))   # 后面几缕的起伏（和下沿的弧对齐）
        return S.cut(S.dropped(p, 0.50, scale) - t, p, line, k=0.012)
    return dict(base=base, outer=None, edge=_edge(S, [(line, None)]), ties=[], box=((-0.33, -0.33, S.Z(-0.17)), (0.33, 0.34, S.Z(1.0) + 0.07)))


STYLES = [style_short, style_bob, style_twin, style_pony, style_curly, style_long]


# ───────────── 毛线帽 ─────────────

def beanie_brim(S):
    """帽檐线（头高的倍数）：前面在额头上（眼睛上沿以上），两侧压住耳朵尖，后面低到后脑勺下半。"""
    return ring(mirror([(0, 0.615), (45, 0.585), (80, 0.50), (95, 0.47), (125, 0.39), (180, 0.345)]))


BEANIE_T = 0.027          # 帽身离头皮
BEANIE_CUFF_T = 0.041     # 翻边离头皮
BEANIE_CUFF_H = 0.115     # 翻边的高度（头高的倍数）


def beanie_parts(S):
    """帽身（knit）的距离场、翻边（cream，一圈扫出来的网格，见 build_beanie）的距离场近似、绒球，和"帽壳"（帽下的发型用它切）。"""
    brim = beanie_brim(S)
    top = np.array([0.0, 0.035, S.Z(1.0) - 0.035])

    def dome(p):
        k = S.k(p)
        d = S.skull(p) - BEANIE_T
        d = sdf.smin(d, sdf.ellipsoid(p, top, (0.15, 0.15, 0.072)), 0.09)         # 帽顶比头顶高一点、略往后：戴得松
        return sdf.smax(d, (brim(S.az(p)) + BEANIE_CUFF_H * 0.5 - k) * S.h, 0.008)

    def cuff(p):
        k = S.k(p)
        b = brim(S.az(p))
        d = S.skull(p) - BEANIE_CUFF_T
        d = sdf.smax(d, (b - k) * S.h, 0.014)
        return sdf.smax(d, (k - b - BEANIE_CUFF_H) * S.h, 0.014)

    pom_c = np.array([0.0, 0.105, S.Z(1.0) + 0.052])

    def shell(p):
        return np.minimum(dome(p), cuff(p))
    return dict(dome=dome, cuff=cuff, shell=shell, brim=brim, pom_c=pom_c)


# ───────────── 取面、减面 ─────────────

def _mesh_from(verts, faces, name):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(np.asarray(verts).tolist(), [], np.asarray(faces).tolist())
    mesh.update()
    o = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(o)
    return o


def _select_only(o):
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o


def sdf_mesh(fn, box, tris, hide=None, cell=0.005, name="wear", hide_depth=0.010, keep=None):
    """距离场 → 减好面的三角网格 (verts (V, 3), faces (F, 3))。hide(p) < -hide_depth 的面（埋在头 / 脖子 / 帽子里）先删掉、洞口封上：
    封口的面整个在里面，看不见，减面时几乎不花面。keep(p)：0–1 的"留多密"（做法同身体：Decimate 的顶点组 + factor 1 = 先并短边，边长和 keep 成反比）；
    缺省按曲面误差减。"""
    verts, quads = sdf.surface_nets(fn, box[0], box[1], cell)
    o = _mesh_from(verts, quads, name)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    if hide is not None:
        depth = hide(np.array([v.co for v in bm.verts], np.float32))
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if all(depth[v.index] < -hide_depth for v in f.verts)], context="FACES")
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
        filled = bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if len(e.link_faces) == 1], sides=0)
        bmesh.ops.triangulate(bm, faces=filled["faces"])
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data)
    bm.free()
    _select_only(o)
    o.data.calc_loop_triangles()
    have = len(o.data.loop_triangles)
    if have > tris:
        mod = o.modifiers.new("dec", "DECIMATE")
        mod.ratio = tris / have
        mod.use_collapse_triangulate = True
        if keep is not None:
            pts = np.array([v.co for v in o.data.vertices], np.float32)
            kk = np.clip(keep(pts), 0.02, 0.98)
            if hide is not None:
                kk = np.where(hide(pts) < -hide_depth * 0.6, 0.05, kk)       # 封口和埋着的面：随便减
            vg = o.vertex_groups.new(name="melt")
            for i, x in enumerate(kk):
                vg.add([i], float(1.0 - x), "REPLACE")
            mod.vertex_group = vg.name
            mod.vertex_group_factor = 1.0
        bpy.ops.object.modifier_apply(modifier=mod.name)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bmesh.ops.dissolve_degenerate(bm, dist=1e-5, edges=bm.edges)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    v = np.array([x.co for x in bm.verts], np.float64)
    f = np.array([[x.index for x in face.verts] for face in bm.faces], np.int64)
    bm.free()
    bpy.data.objects.remove(o)
    return v, f


def _ellipsoid_mesh(c, r, rot=(0.0, 0.0, 0.0), seg=8, rings=5):
    """小椭球（发圈的珠子）：UV 球。"""
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=1.0)
    m = sdf.rot_xyz(*rot)
    v = np.array([x.co for x in bm.verts], np.float64) * np.asarray(r, float)
    v = v @ m.T + np.asarray(c, float)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    f = np.array([[x.index for x in face.verts] for face in bm.faces], np.int64)
    bm.free()
    return v, f


def _tube(path, radius, sides=4, twist=45.0, closed=False, ry=None, up=(0.0, 0.0, 1.0)):
    """沿 path 的管子（截面 sides 边形，半径 radius；ry ≠ None 时截面是椭圆：up 方向 ry、另一个方向 radius）。closed = 首尾相接的环。返回 (verts, faces)。"""
    pts = [np.asarray(p, float) for p in path]
    n = len(pts)
    verts, faces = [], []
    upv = np.asarray(up, float)
    for i, p in enumerate(pts):
        a = pts[(i - 1) % n] if (closed or i > 0) else pts[i]
        c = pts[(i + 1) % n] if (closed or i < n - 1) else pts[i]
        t = c - a
        t = t / np.linalg.norm(t)
        u = upv - (upv @ t) * t
        if np.linalg.norm(u) < 1e-6:
            u = np.array([1.0, 0.0, 0.0]) - t[0] * t
        u = u / np.linalg.norm(u)
        w = np.cross(t, u)
        for j in range(sides):
            ang = math.radians(twist) + 2 * math.pi * j / sides
            verts.append(p + w * math.cos(ang) * radius + u * math.sin(ang) * (ry if ry is not None else radius))
    segs = n if closed else n - 1
    for i in range(segs):
        i2 = (i + 1) % n
        for j in range(sides):
            j2 = (j + 1) % sides
            faces.append((i * sides + j, i2 * sides + j, i2 * sides + j2))
            faces.append((i * sides + j, i2 * sides + j2, i * sides + j2))
    if not closed:
        first = len(verts)
        verts.append(pts[0])
        verts.append(pts[-1])
        for j in range(sides):
            j2 = (j + 1) % sides
            faces.append((first, j, j2))
            faces.append((first + 1, (n - 1) * sides + j2, (n - 1) * sides + j))
    return np.array(verts), np.array(faces, np.int64)


def _orient(verts, faces):
    """让三角形的绕向朝外（有向体积为正）。"""
    v, f = np.asarray(verts, float), np.asarray(faces, np.int64)
    vol = float(np.einsum("ij,ij->i", v[f[:, 0]], np.cross(v[f[:, 1]], v[f[:, 2]])).sum())
    return v, (f if vol >= 0 else f[:, ::-1].copy())


def _join(parts):
    """[(区域, verts, faces)]：去掉退化的三角形（有重复顶点）和重复的面，去掉空的零件。"""
    out = []
    for r, v, f in parts:
        f = np.asarray(f, np.int64)
        f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
        _, first = np.unique(np.sort(f, axis=1), axis=0, return_index=True)
        f = f[np.sort(first)]
        if len(f):
            out.append((r, np.asarray(v, float), f))
    return out


# ───────────── 各件东西 ─────────────

def build_hair(S, i, cap=None):
    """第 i 款发型的零件 [(区域, verts, faces)]。cap = beanie_parts(S) 时做"帽下"版。"""
    st = STYLES[i](S)
    base, outer = st["base"], st["outer"]
    body = S.b

    def hide(p):
        return np.minimum(S.head(p), body.torso(p))
    if cap is None:
        def fn(p):
            d = base(p)
            return d if outer is None else sdf.smin(d, outer(p), 0.022)
        hidden = hide
        budget = HAIR_TRIS - _tie_tris() * len(st["ties"])
    else:
        brim, shell = cap["brim"], cap["shell"]

        def fn(p):
            d = sdf.smax(base(p), (S.k(p) - brim(S.az(p)) - 0.012) * S.h, 0.012)       # 贴头的那一层：只留帽檐线以下的
            if outer is not None:
                d = sdf.smin(d, sdf.smax(outer(p), -(shell(p) - 0.006), 0.008), 0.018)  # 发束：只切掉帽壳里面的那一段
            return d

        def hidden(p):
            return np.minimum(hide(p), shell(p))
        budget = int(HAIR_TRIS * 0.5) - _tie_tris() * len(st["ties"])
    edge = st["edge"]

    def keep(p):
        w = 0.30 + 0.55 * (1.0 - ss(0.004, 0.04, edge(p)))
        if outer is not None:
            w = np.maximum(w, np.where(outer(p) < 0.012, 0.62, 0.0))
        return w
    v, f = sdf_mesh(fn, st["box"], budget, hide=hidden, name="tmp", keep=keep)
    parts = [("hair", v, f)]
    for region, c, r, rot in st["ties"]:
        tv, tf = _orient(*_ellipsoid_mesh(c, r, rot))
        parts.append((region, tv, tf))
    return _join(parts)


def _tie_tris():
    return 8 * 2 + 8 * 3 * 2     # _ellipsoid_mesh(seg=8, rings=5)：两圈扇形 + 三圈四边形


def build_beanie(S):
    """毛线帽：帽身（knit，距离场）+ 翻边（cream：沿帽檐线扫一圈的卷边，截面 5 个点）+ 绒球（cream）。"""
    cap = beanie_parts(S)
    brim = cap["brim"]
    lo, hi = (-0.31, -0.30, S.Z(0.28)), (0.31, 0.33, S.Z(1.0) + 0.12)
    dv, df = sdf_mesh(cap["dome"], (lo, hi), 190, hide=lambda p: np.minimum(S.head(p), cap["cuff"](p) + 0.004), name="tmp")
    # 翻边：每个方位角一条截面（头皮上的点沿法线抬高）：内下 → 外下 → 外中 → 外上 → 内上
    seg = 20
    prof = [(0.0, 0.018), (0.012, BEANIE_CUFF_T - 0.004), (0.5, BEANIE_CUFF_T + 0.003), (0.988, BEANIE_CUFF_T - 0.004), (1.0, BEANIE_T - 0.004)]
    cv, cf = [], []
    for j in range(seg):
        az = -180.0 + 360.0 * j / seg
        b0 = float(brim(np.array([az]))[0])
        for u, lift in prof:
            kq = b0 + BEANIE_CUFF_H * u
            el = math.degrees(math.asin(np.clip((S.Z(kq) - S.c[2]) / 0.24, -1.0, 1.0)))
            for _ in range(6):                                       # 仰角迭代几次，让点正好落在这个高度上
                q, n = S.on(az, el, 0.0)
                el += math.degrees((S.Z(kq) - q[2]) / 0.24)
            cv.append(q + n * lift)
    m = len(prof)
    for j in range(seg):
        j2 = (j + 1) % seg
        for i in range(m - 1):
            cf.append((j * m + i, j2 * m + i, j2 * m + i + 1))
            cf.append((j * m + i, j2 * m + i + 1, j * m + i + 1))
    cv, cf = np.array(cv), np.array(cf, np.int64)
    ctr = cv.mean(axis=0)
    n0 = np.cross(cv[cf[:, 1]] - cv[cf[:, 0]], cv[cf[:, 2]] - cv[cf[:, 0]])
    if float((n0 * (cv[cf].mean(axis=1) - ctr)).sum()) < 0:
        cf = cf[:, ::-1].copy()
    pv, pf = _orient(*_ellipsoid_mesh(cap["pom_c"], (0.05, 0.05, 0.048), seg=8, rings=4))
    return _join([("knit", dv, df), ("cream", cv, cf), ("cream", pv, pf)]), cap


def build_glasses(S):
    """圆框眼镜（深棕细框，无镜片）：两个圆环对准两只眼睛（眼距、眼高读 Body.eye()），中间一道鼻梁，两条镜腿贴着头的两侧到耳朵上方。"""
    ex, ez, erx, erz = S.eye
    R = erz + 0.012               # 镜框中线的半径：眼睛的半高 + 一圈留白
    tube = 0.0052
    parts = []
    centres = {}
    for sx in (-1, 1):
        # 眼睛正前方脸的表面，和那里的法线；镜片的朝向取 "正前方" 和 "脸的法线" 之间（跟着脸往外转一点）
        y = -0.4
        lo, hi = -0.4, 0.0
        for _ in range(40):
            y = (lo + hi) / 2
            if float(S.head(np.array([[sx * ex, y, ez]], np.float32))[0]) > 0:
                lo = y
            else:
                hi = y
        surf = np.array([sx * ex, lo, ez])
        n = sdf.gradient(S.head, surf[None, :].astype(np.float32))[0].astype(np.float64)
        axis = np.array([0.0, -1.0, 0.0]) * 0.5 + np.array([n[0], n[1], 0.0]) * 0.5
        axis = axis / np.linalg.norm(axis)
        side = np.cross((0.0, 0.0, 1.0), axis)
        side = side / np.linalg.norm(side)
        c = surf + axis * 0.017
        centres[sx] = c
        ring_pts = []
        for j in range(14):
            a = 2 * math.pi * j / 14
            q = c + side * math.cos(a) * R + np.array([0.0, 0.0, 1.0]) * math.sin(a) * R
            d = float(S.head(q[None, :].astype(np.float32))[0])
            if d < 0.009:                                    # 镜框不许陷进腮帮：沿法线推出来
                g = sdf.gradient(S.head, q[None, :].astype(np.float32))[0].astype(np.float64)
                q = q + g * (0.009 - d)
            ring_pts.append(q)
        v, f = _orient(*_tube(ring_pts, tube, sides=4, closed=True, up=axis))
        parts.append(("ink", v, f))
        # 镜腿：从镜框外侧贴着头到耳朵上方
        outer = max(ring_pts, key=lambda q: sx * q[0])
        el = math.degrees(math.asin((ez + 0.012 - S.c[2]) / 0.25))
        path = [outer]
        for az in (52.0, 68.0, 84.0):
            q, _ = S.on(sx * az, el * 0.9, 0.010)
            path.append(q)
        path.append(S.ear_c * np.array([sx, 1.0, 1.0]) + np.array([sx * 0.012, 0.004, S.ear_r[2] + 0.006]))
        v, f = _orient(*_tube(path, tube * 0.85, sides=4, up=(0.0, 0.0, 1.0)))
        parts.append(("ink", v, f))
    # 鼻梁：两个镜框内侧之间一道略往上拱的弧
    a = centres[-1] + np.array([R * 0.94, 0.0, R * 0.22])
    bq = centres[1] + np.array([-R * 0.94, 0.0, R * 0.22])
    a[1] = bq[1] = min(centres[-1][1], centres[1][1]) - 0.004
    mid = (a + bq) / 2 + np.array([0.0, -0.004, 0.006])
    v, f = _orient(*_tube([a, (a + mid) / 2 + np.array([0, -0.002, 0.003]), mid, (bq + mid) / 2 + np.array([0, -0.002, 0.003]), bq], tube * 0.9, sides=4, up=(0.0, -1.0, 0.0)))
    parts.append(("ink", v, f))
    info = {"lens": {("L" if sx > 0 else "R"): [float(x) for x in centres[sx]] for sx in (-1, 1)}, "radius": R}
    return _join(parts), info


# 耳机的基准尺寸（戴在光头上）：耳罩内侧面离中线 HP_X0，头梁内侧的顶离耳朵中心 HP_Z0。运行时按发型把它在 x 方向放大 sx 倍、
# 耳罩以上的部分在竖直方向拉高 sy 倍（src/avatar/wear.ts 的 fitHeadphones；倍数在清单的 wear.fit 里）。
HP_CUP_R = 0.062
HP_CUP_T = 0.036
HP_BAND_W = 0.024        # 头梁截面（菱形摆成的矩形）前后方向的半对角：实际半宽 = 0.707 倍
HP_BAND_T = 0.007        # 头梁的半厚
HP_MAX = (1.3, 1.2)      # 耳机最多放大这么多（横、竖）：再蓬的头发（卷发）也只撑到这里，头梁压进头发里一点
HP_N = 3.0               # 头梁是一条超椭圆弧 |x/A|^n + |z/B|^n = 1：比椭圆方，两端近乎竖直地落到耳罩上（头的截面也是方的）


def headphone_dims(S):
    ear_x = float(S.ear_c[0] + S.ear_r[0])
    return dict(x0=ear_x - 0.008, z0=float(S.Z(1.0) + 0.012 - S.ear_c[2]), ear=[0.0, float(S.ear_c[1]), float(S.ear_c[2])])


def build_headphones(S):
    """头戴式耳机：两只奶油色的耳罩（圆饼，外侧一圈海青色的盖），一条海青色的头梁从一只耳罩的顶绕过头顶到另一只。"""
    D = headphone_dims(S)
    x0, z0 = D["x0"], D["z0"]
    ey, ez = D["ear"][1], D["ear"][2]
    parts = []
    for sx in (-1, 1):
        prof = [(0.0, 0.0), (HP_CUP_R * 0.86, 0.0), (HP_CUP_R, 0.010), (HP_CUP_R, HP_CUP_T * 0.62), (HP_CUP_R * 0.80, HP_CUP_T * 0.74)]   # (半径, 离内侧面多远)
        cap = [(HP_CUP_R * 0.80, HP_CUP_T * 0.70), (HP_CUP_R * 0.74, HP_CUP_T * 0.95), (HP_CUP_R * 0.40, HP_CUP_T), (0.0, HP_CUP_T)]
        for region, pr, close in (("cream", prof, True), ("teal", cap, True)):
            seg = 10
            v, f = [], []
            for r, t in pr:
                for j in range(seg):
                    a = 2 * math.pi * j / seg
                    v.append((sx * (x0 + t), ey + r * math.cos(a), ez + r * math.sin(a)))
            for i in range(len(pr) - 1):
                for j in range(seg):
                    j2 = (j + 1) % seg
                    q = (i * seg + j, (i + 1) * seg + j, (i + 1) * seg + j2, i * seg + j2)
                    f.append((q[0], q[1], q[2]))
                    f.append((q[0], q[2], q[3]))
            if region == "cream":      # 朝外的一端盖上（被海青色的盖压住；封上才是闭合的壳）
                c = len(v)
                v.append((sx * (x0 + pr[-1][1]), ey, ez))
                for j in range(seg):
                    f.append((c, (len(pr) - 1) * seg + j, (len(pr) - 1) * seg + (j + 1) % seg))
            else:                      # 盖的里端（埋在耳罩里）
                c = len(v)
                v.append((sx * (x0 + pr[0][1] - 0.004), ey, ez))
                for j in range(seg):
                    f.append((c, (j + 1) % seg, j))
            v = np.array(v)
            f = np.array(f, np.int64)
            f = f[np.linalg.norm(np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]), axis=1) > 1e-12]
            parts.append((region, *_orient(v, f)))
    # 头梁：超椭圆弧，两端插进耳罩
    A = x0 + HP_CUP_T * 0.45
    path = []
    n = 13
    for i in range(n):
        a = math.radians(-12.0 + 204.0 * i / (n - 1))
        ca, sa = math.cos(a), math.sin(a)
        path.append((A * math.copysign(abs(ca) ** (2.0 / HP_N), ca), ey, ez + (z0 + HP_BAND_T * 1.2) * math.copysign(abs(sa) ** (2.0 / HP_N), sa)))
    v, f = _orient(*_tube(path, HP_BAND_T * 1.6, sides=4, twist=45.0, ry=HP_BAND_W, up=(0.0, 1.0, 0.0)))
    parts.append(("teal", v, f))
    return _join(parts), D


CUP_SCALE = 1.2
CUP_RIM = 0.056 * CUP_SCALE      # 杯口比杯底高多少


def build_cup():
    """喝茶时右手里的小茶杯（海青色的马克杯：白瓷杯贴在脸和手前面读不出来）：一个旋转体（杯身 + 杯里的茶面）加一只小把手。
    原点在杯底中心，杯口朝 +Z；把手朝 -X（小人的右手边）。"""
    seg = 8
    k = CUP_SCALE
    prof = [(0.0, 0.0), (0.022 * k, 0.0), (0.033 * k, 0.030 * k), (0.036 * k, 0.056 * k), (0.0315 * k, 0.056 * k), (0.0295 * k, 0.046 * k)]
    v, f = [], []
    for r, z in prof[1:]:
        for j in range(seg):
            a = 2 * math.pi * j / seg
            v.append((r * math.cos(a), r * math.sin(a), z))
    rows = len(prof) - 1
    for i in range(rows - 1):
        for j in range(seg):
            j2 = (j + 1) % seg
            f.append((i * seg + j, i * seg + j2, (i + 1) * seg + j2))
            f.append((i * seg + j, (i + 1) * seg + j2, (i + 1) * seg + j))
    c = len(v)
    v.append((0.0, 0.0, 0.0))
    for j in range(seg):
        f.append((c, (j + 1) % seg, j))
    cup_v, cup_f = np.array(v), np.array(f, np.int64)
    tr, tz = 0.0295 * k, 0.046 * k
    tea_v = [(tr * math.cos(2 * math.pi * j / seg), tr * math.sin(2 * math.pi * j / seg), tz) for j in range(seg)] + [(0.0, 0.0, tz)]
    tea_f = [(seg, j, (j + 1) % seg) for j in range(seg)]
    hv, hf = _tube([(-0.030 * k, 0.0, 0.046 * k), (-0.050 * k, 0.0, 0.043 * k), (-0.052 * k, 0.0, 0.026 * k), (-0.034 * k, 0.0, 0.016 * k)], 0.0055 * k, sides=4, up=(0.0, 1.0, 0.0))
    return _join([("teal", cup_v, cup_f), ("tea", np.array(tea_v), np.array(tea_f, np.int64)), ("teal", *_orient(hv, hf))])


# ───────────── Blender 对象 ─────────────

_materials = {}


def _material(region):
    if region not in _materials:
        _materials[region] = bpy.data.materials.new("wear." + region)
    return _materials[region]


def make_object(name, parts, palette, smooth=62.0, linear=None):
    """一件东西 → 一个网格对象：每个区域一个材质槽（wear.<区域>）；预览色写在顶点色 Preview 里（不导出）。"""
    verts, faces, mats = [], [], []
    regions = []
    for region, v, f in parts:
        if region not in regions:
            regions.append(region)
        off = len(verts)
        verts += np.asarray(v).tolist()
        faces += (np.asarray(f) + off).tolist()
        mats += [regions.index(region)] * len(f)
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    if mesh.validate():
        raise RuntimeError(f"{name}: the mesh was not valid (validate() changed it)")
    for region in regions:
        mesh.materials.append(_material(region))
    col = mesh.color_attributes.new("Preview", "FLOAT_COLOR", "CORNER")
    lim = math.radians(smooth)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    for face, mi in zip(bm.faces, mats):
        face.material_index = mi
        face.smooth = True
    for e in bm.edges:
        e.smooth = len(e.link_faces) == 2 and e.calc_face_angle(0.0) <= lim
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        c = linear(palette["slots"][WEAR_SLOT[regions[poly.material_index]]]["lit"])
        for li in poly.loop_indices:
            col.data[li].color = (*c, 1.0)
    mesh.color_attributes.active_color = col
    mesh.color_attributes.render_color_index = mesh.color_attributes.find("Preview")
    o = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(o)
    return o


def count(parts):
    return int(sum(len(f) for _, _, f in parts))


def all_verts(parts):
    return np.concatenate([v for _, v, _ in parts])


# ───────────── 量取：刘海离眼睛多远、耳机怎么配各款发型 ─────────────

def bangs_clear(S, parts):
    """刘海的最低点比眼睛上沿高多少（米）：只看两只眼睛正前方那一条（|x| ≤ 眼睛外沿、头的前半边）里的头发。"""
    ex, ez, erx, erz = S.eye
    v = np.concatenate([vv for r, vv, _ in parts if r == "hair"])
    sel = (np.abs(v[:, 0]) < ex + erx + 0.01) & (v[:, 1] < -0.12)
    if not sel.any():
        return 1.0
    return float(v[sel][:, 2].min() - S.eye_top)


def headphone_fit(S, D, clouds):
    """耳机戴在这些东西（点云：发型、帽子）外面要放大多少：返回 (sx, sy)。
    sx：耳罩内侧面贴到"耳罩范围里最靠外的点"上（至少贴着耳朵）；sy：头梁内侧的椭圆弧罩住头梁正下方所有的点。"""
    ey, ez = D["ear"][1], D["ear"][2]
    v = np.concatenate(clouds) if clouds else np.zeros((0, 3))
    cupzone = (np.abs(v[:, 1] - ey) < HP_CUP_R * 0.8) & (v[:, 2] > ez - HP_CUP_R * 0.8) & (v[:, 2] < ez + HP_CUP_R * 1.3)
    side = float(np.abs(v[cupzone][:, 0]).max()) if cupzone.any() else 0.0
    x_in = max(D["x0"], side - 0.004)
    sx = x_in / D["x0"]
    A = (D["x0"] + HP_CUP_T * 0.45) * sx - HP_BAND_T * 1.2     # 头梁内侧椭圆的横半轴
    band = (np.abs(v[:, 1] - ey) < HP_BAND_W * 0.75 + 0.012) & (v[:, 2] > ez + HP_CUP_R) & (np.abs(v[:, 0]) < A * 0.92)
    need = D["z0"]
    if band.any():
        q = v[band]
        need = max(need, float(((q[:, 2] - ez) / (1.0 - np.abs(q[:, 0] / A) ** HP_N) ** (1.0 / HP_N)).max()) + 0.003)
    return round(min(sx, HP_MAX[0]), 4), round(min(need / D["z0"], HP_MAX[1]), 4)
