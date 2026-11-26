"""有机造型用的隐式曲面工具（M3 的小人底模、头发）：用 numpy 算一个有向距离场，再用 surface nets 取等值面。

为什么不用基本体拼：球和圆柱相接处是一条折线；这里每个零件是一个距离函数，零件之间用"平滑并"（smin）相融，
融合半径 k 决定过渡有多软。取出来的面是一张连续的皮，顶点再沿梯度投影回等值面上（不带网格的台阶）。

坐标就是 Blender 的（Z 向上，正面朝 -Y）。所有函数吃 (N, 3) 的点阵，返回 (N,) 的距离（负 = 里面）。
距离不都是精确的（椭球是近似值），但零等值面是准的；smin 的 k 因此只是"大约这么宽"。
"""
import math

import numpy as np


def rot_xyz(rx=0.0, ry=0.0, rz=0.0):
    """绕 X、Y、Z 依次旋转（度）的 3×3 矩阵：列是局部轴在世界里的方向。"""
    ax, ay, az = (math.radians(a) for a in (rx, ry, rz))
    mx = np.array([[1, 0, 0], [0, math.cos(ax), -math.sin(ax)], [0, math.sin(ax), math.cos(ax)]])
    my = np.array([[math.cos(ay), 0, math.sin(ay)], [0, 1, 0], [-math.sin(ay), 0, math.cos(ay)]])
    mz = np.array([[math.cos(az), -math.sin(az), 0], [math.sin(az), math.cos(az), 0], [0, 0, 1]])
    return mz @ my @ mx


def frame(forward, up=(0.0, 0.0, 1.0)):
    """以 forward 为局部 Z 轴的正交基（列：side, other, forward）。up 只用来定 side 的方向。"""
    f = np.asarray(forward, float)
    f = f / np.linalg.norm(f)
    s = np.cross(np.asarray(up, float), f)
    if np.linalg.norm(s) < 1e-6:
        s = np.cross((1.0, 0.0, 0.0), f)
    s = s / np.linalg.norm(s)
    o = np.cross(f, s)
    return np.stack([s, o, f], axis=1)


def ellipsoid(p, c, r, rot=None):
    """椭球（半轴 r，中心 c；rot 的列是局部轴）。iq 的近似距离：零面准确，远处略有偏差。"""
    q = p - np.asarray(c, p.dtype)
    if rot is not None:
        q = q @ np.asarray(rot, p.dtype)
    r = np.asarray(r, p.dtype)
    k0 = np.sqrt(((q / r) ** 2).sum(axis=1))
    k1 = np.sqrt(((q / (r * r)) ** 2).sum(axis=1))
    return k0 * (k0 - 1.0) / np.maximum(k1, 1e-9)


def sphere(p, c, r):
    q = p - np.asarray(c, p.dtype)
    return np.sqrt((q * q).sum(axis=1)) - r


def round_cone(p, a, b, r1, r2):
    """两端半径不同的胶囊（a 端 r1，b 端 r2）：四肢、脖子。精确距离。"""
    a = np.asarray(a, p.dtype)
    b = np.asarray(b, p.dtype)
    ba = b - a
    l2 = float(ba @ ba)
    rr = r1 - r2
    a2 = l2 - rr * rr
    il2 = 1.0 / l2
    pa = p - a
    y = pa @ ba
    z = y - l2
    w = pa * l2 - np.outer(y, ba)
    x2 = (w * w).sum(axis=1)
    y2 = y * y * l2
    z2 = z * z * l2
    k = math.copysign(1.0, rr) * rr * rr * x2
    d_b = np.sqrt(x2 + z2) * il2 - r2
    d_a = np.sqrt(x2 + y2) * il2 - r1
    d_m = (np.sqrt(x2 * a2 * il2) + y * rr) * il2 - r1
    return np.where(np.sign(z) * a2 * z2 > k, d_b, np.where(np.sign(y) * a2 * y2 < k, d_a, d_m))


def smin(a, b, k):
    """平滑并：两个形体相融，过渡带宽约 k（米）。k = 0 就是普通的并。"""
    if k <= 0:
        return np.minimum(a, b)
    h = np.maximum(k - np.abs(a - b), 0.0) / k
    return np.minimum(a, b) - h * h * k * 0.25


def smax(a, b, k):
    """平滑交（切掉一部分时切口是圆的）。"""
    return -smin(-a, -b, k)


def union(parts, k):
    out = parts[0]
    for q in parts[1:]:
        out = smin(out, q, k)
    return out


def gradient(fn, p, eps=5e-4):
    """中心差分的梯度，归一化（= 朝外的法线）。"""
    g = np.empty_like(p)
    for i in range(3):
        d = np.zeros(3, p.dtype)
        d[i] = eps
        g[:, i] = fn(p + d) - fn(p - d)
    n = np.sqrt((g * g).sum(axis=1))
    return g / np.maximum(n, 1e-12)[:, None]


def surface_nets(fn, lo, hi, cell, project=3, chunk=400_000):
    """把 fn 的零等值面取成四边形网格：返回 (顶点 (V, 3) float64, 四边形 (Q, 4) int，绕向朝外)。
    naive surface nets：每个有变号的格子放一个顶点（它各条变号棱上交点的平均），每条变号的棱连起周围四个格子的顶点。
    之后每个顶点沿梯度做 project 次牛顿迭代落回等值面上，所以结果不带网格的台阶，也不依赖格子大小（格子只决定取样密度）。"""
    lo = np.asarray(lo, np.float64)
    hi = np.asarray(hi, np.float64)
    n = np.ceil((hi - lo) / cell).astype(int) + 1
    axes = [lo[i] + cell * np.arange(n[i]) for i in range(3)]
    f = np.empty(n[0] * n[1] * n[2], np.float32)
    # 分片求值：一次只展开一片 x 层，省内存
    per = max(1, chunk // (n[1] * n[2]))
    yy, zz = np.meshgrid(axes[1], axes[2], indexing="ij")
    for i0 in range(0, n[0], per):
        xs = axes[0][i0:i0 + per]
        pts = np.empty((len(xs), n[1], n[2], 3), np.float32)
        pts[..., 0] = xs[:, None, None]
        pts[..., 1] = yy[None]
        pts[..., 2] = zz[None]
        f[i0 * n[1] * n[2]:(i0 + len(xs)) * n[1] * n[2]] = fn(pts.reshape(-1, 3))
    f = f.reshape(n)
    if (f[0] < 0).any() or (f[-1] < 0).any() or (f[:, 0] < 0).any() or (f[:, -1] < 0).any() or (f[:, :, 0] < 0).any() or (f[:, :, -1] < 0).any():
        raise ValueError("surface_nets: the shape touches the sampling box; enlarge lo / hi")

    # 歧义面：一个格面的四个角正负相间（两个形体隔着不到一格的缝，或者只在一条棱上相碰）。照常取面的话，穿过这个面的那条网格棱会连着四个面，
    # 不是流形。把这种面上在外面的两个角按"刚好在里面"算（缝在这一格里合上），反复做到没有为止。
    for _ in range(8):
        found = 0
        for ax in range(3):
            u, v = (ax + 1) % 3, (ax + 2) % 3

            def corner(du, dv):
                sl = [slice(None)] * 3
                sl[u] = slice(du, n[u] - 1 + du)
                sl[v] = slice(dv, n[v] - 1 + dv)
                return f[tuple(sl)]
            c00, c10, c01, c11 = corner(0, 0), corner(1, 0), corner(0, 1), corner(1, 1)
            amb = np.argwhere(((c00 < 0) == (c11 < 0)) & ((c10 < 0) == (c01 < 0)) & ((c00 < 0) != (c10 < 0)))
            found += len(amb)
            for du, dv in ((0, 0), (1, 0), (0, 1), (1, 1)):
                c = amb.copy()
                c[:, u] += du
                c[:, v] += dv
                vals = f[c[:, 0], c[:, 1], c[:, 2]]
                f[c[:, 0], c[:, 1], c[:, 2]] = np.where(vals >= 0, -1e-5, vals)
        if not found:
            break

    cn = n - 1  # 格子数
    acc = np.zeros((cn[0], cn[1], cn[2], 3), np.float64)
    cnt = np.zeros((cn[0], cn[1], cn[2]), np.int32)
    edges = []
    for ax in range(3):
        u, v = (ax + 1) % 3, (ax + 2) % 3
        s0 = [slice(None)] * 3
        s1 = [slice(None)] * 3
        s0[ax] = slice(0, -1)
        s1[ax] = slice(1, None)
        f0, f1 = f[tuple(s0)], f[tuple(s1)]
        idx = np.argwhere((f0 < 0) != (f1 < 0))
        a = f0[idx[:, 0], idx[:, 1], idx[:, 2]].astype(np.float64)
        b = f1[idx[:, 0], idx[:, 1], idx[:, 2]].astype(np.float64)
        pos = lo + idx * cell
        pos[:, ax] += a / (a - b) * cell
        cells = []
        ok = np.ones(len(idx), bool)
        for du, dv in ((0, 0), (-1, 0), (-1, -1), (0, -1)):  # 从 +ax 看是逆时针
            c = idx.copy()
            c[:, u] += du
            c[:, v] += dv
            ok &= (c[:, u] >= 0) & (c[:, u] < cn[u]) & (c[:, v] >= 0) & (c[:, v] < cn[v])
            cells.append(c)
        for c in cells:
            c = c[ok]
            np.add.at(acc, (c[:, 0], c[:, 1], c[:, 2]), pos[ok])
            np.add.at(cnt, (c[:, 0], c[:, 1], c[:, 2]), 1)
        edges.append(([c[ok] for c in cells], a[ok] < 0))
    vid = -np.ones(cnt.shape, np.int64)
    used = cnt > 0
    vid[used] = np.arange(int(used.sum()))
    verts = acc[used] / cnt[used][:, None]
    quads = []
    for cells, inside_low in edges:
        q = np.stack([vid[c[:, 0], c[:, 1], c[:, 2]] for c in cells], axis=1)
        q[~inside_low] = q[~inside_low][:, ::-1]  # 低端在里面 → 面朝 +ax；否则反过来
        quads.append(q)
    quads = np.concatenate(quads)
    for _ in range(project):
        p32 = verts.astype(np.float32)
        d = fn(p32).astype(np.float64)
        g = np.empty_like(verts)
        eps = 5e-4
        for i in range(3):
            e = np.zeros(3, np.float32)
            e[i] = eps
            g[:, i] = (fn(p32 + e).astype(np.float64) - fn(p32 - e).astype(np.float64)) / (2 * eps)
        g2 = np.maximum((g * g).sum(axis=1), 1e-9)
        step = (d / g2)[:, None] * g
        # 一步最多挪半个格子：棱角处（鞋底的平面与鞋帮相交）梯度不连续，别跳飞
        ln = np.sqrt((step * step).sum(axis=1))
        step *= np.minimum(1.0, cell * 0.5 / np.maximum(ln, 1e-12))[:, None]
        verts = verts - step
    return verts, quads
