"""M3 批次 B：小人的动作片段。每个片段是一个函数 t（秒）→ 姿势；build_avatar.py 按各自的时间网格取样、写成关键帧、导进 avatar.glb。

姿势的格式和 build_avatar.py 的弯曲姿势相同：{"rot": {骨: 3×3（在父骨的坐标系里、按绑定姿势的世界轴表示的旋转）}, "hips": 根骨的平移}。
坐标是 Blender 的：+X = 小人自己的左手边，-Y = 前，+Z = 上。绕 X 转正角 = 向前倒 / 低头 / 腿向后踢 / 脚尖向下；负角 = 向后仰 / 腿向前抬。
绕 Z 转正角 = 向左转；绕 Y 转正角 = 向左歪。

做法：
- 腿和（多数时候的）手臂用两段骨的解析 IK：脚踝 / 手腕给世界坐标的目标，膝 / 肘朝一个给定的方向拐。站着时两只脚钉在地上，身体怎么晃脚都不动。
- 走路按"前脚掌的着地点"设计：支撑相里着地点以 WALK.speed 匀速向后（相对身体），所以播放速度 = 实际速度 / WALK.speed 时脚不滑。
  支撑相的后半段脚跟抬起（脚绕前脚掌转），腿才够得着。
- 坐姿片段的髋部按"座面 0.40"摆（SEAT）；别的座高由运行时整体平移。躺坐有三个变体：躺椅（靠背斜起 33°）、沙发 / 扶手椅（腿伸直搁在坐垫上）、懒人沙发（窝在里面，小腿搭在前沿上）。
- 循环片段只用以片段长度为周期的函数，首尾自动相接；sit 的末帧 = sitIdle 的首帧，stand 的首帧 = sitIdle 的首帧、末帧 = idle 的首帧。
- drink 只有上半身（脊柱、头、右臂）的轨道：下半身和左臂由运行时从 idle / sitIdle 的首帧补上（站着喝和坐着喝共用）。
"""
import math

import numpy as np
from mathutils import Matrix, Quaternion, Vector

X, Y, Z = (1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)
TAU = 2.0 * math.pi

# 走路：片段长 0.8 s（两步），按 1.6 m/s 设计（计划 B1）。stance = 每只脚的支撑相占一个周期的比例；
# 支撑相里前脚掌相对身体走过 speed × stance × period = 0.32 m。两只脚的支撑相之间是腾空（这个身高、这个速度本来就是小跑）。
WALK = dict(period=0.8, speed=1.6, stance=0.25, ahead=0.02, drop=0.016, bounce=0.010, ball=0.09)

# 片段表：名字 → (长度秒, 循环, 每多少帧一个关键帧（KEY_FPS = 60）, 只导哪些骨（None = 全部）)
KEY_FPS = 60
DRINK_BONES = ("spine", "chest", "neck", "head", "upperArmR", "foreArmR", "handR")
CLIPS = {
    "idle": (3.0, True, 9, None),
    "walk": (WALK["period"], True, 2, None),
    "sit": (0.7, False, 2, None),
    "sitIdle": (4.0, True, 8, None),
    "write": (2.4, True, 3, None),
    "stand": (0.6, False, 2, None),
    "drink": (2.6, False, 4, DRINK_BONES),
    "recline": (5.0, True, 10, None),
    "reclineSofa": (5.0, True, 10, None),
    "reclineBean": (5.0, True, 10, None),
}
# 每个片段的"代表帧"（秒）：截图 / 帧哈希把 mixer 冻结在这个时刻；也是三边对比的取样时刻之一
STILL = {"idle": 0.75, "walk": 0.1, "sit": 0.35, "sitIdle": 1.0, "write": 0.6, "stand": 0.3, "drink": 1.2, "recline": 1.25, "reclineSofa": 1.25, "reclineBean": 1.25}

# 三种躺坐：lean = 上身后仰（离竖直多少度），raise = 大腿比水平抬高多少度，knee = 膝盖弯多少度，head = 头相对躯干往回抬多少度（看海），
# rest = 让哪一部分落在"座面 0.40"上（butt = 屁股；懒人沙发另加 sink：陷进去多少）
RECLINE = {
    "recline": dict(lean=55.0, raise_=-2.0, knee=4.0, head=30.0, splay=5.0, sink=0.0),
    "reclineSofa": dict(lean=26.0, raise_=-2.0, knee=4.0, head=12.0, splay=4.0, sink=0.0),
    "reclineBean": dict(lean=32.0, raise_=22.0, knee=58.0, head=16.0, splay=7.0, sink=0.0),
}


def R(axis, deg):
    return np.array(Matrix.Rotation(math.radians(deg), 3, Vector(axis)))


def unit(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v)


def ss(a, b, x):
    """smoothstep(a, b, x)，标量。"""
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3.0 - 2.0 * t)


def pulse(x, a, b, c, d):
    """a→b 升到 1，c→d 降回 0。"""
    return ss(a, b, x) * (1.0 - ss(c, d, x))


def slerp(ra, rb, k):
    qa, qb = Matrix(ra.tolist()).to_quaternion(), Matrix(rb.tolist()).to_quaternion()
    return np.array(qa.slerp(qb, k).to_matrix())


def blend(pa, pb, k, bones):
    """两个姿势按 k 混合（每根骨的旋转球面插值，根骨的平移线性插值）。"""
    out = {"rot": {}}
    eye = np.eye(3)
    for name in bones:
        out["rot"][name] = slerp(pa["rot"].get(name, eye), pb["rot"].get(name, eye), k)
    ha, hb = np.asarray(pa.get("hips", (0, 0, 0)), float), np.asarray(pb.get("hips", (0, 0, 0)), float)
    out["hips"] = tuple(ha + (hb - ha) * k)
    return out


class Animator:
    """h = build_avatar.py 递进来的工具：b（Body）、data（网格）、joints、BONES、BONE_INDEX、SIDE、pose_globals、skin、arc_rot、SEAT、TABLE。"""

    def __init__(self, h):
        self.h = h
        self.b, self.j = h.b, h.joints
        self.names = [n for n, _ in h.BONES]
        self.down = self.b.s["arm_angle"] - 22.0       # 手臂垂到离竖直 22°（再往里手进大腿）
        self.flex = {sx: unit(np.cross(self.b.arm_dir[sx], (0, -1, 0))) for sx in (-1, 1)}   # 绕它转正角 = 前臂向前弯
        self.seat_z = h.SEAT + self.b.seat_drop - float(self.j["hips"][2])      # 坐在 0.40 的座面上时根骨的 z 平移
        self.ankle_h = float(self.j["footL"][2])
        self.ball = np.array([0.0, -WALK["ball"], -self.ankle_h])               # 前脚掌的着地点相对脚踝（绑定姿势）
        w = h.data["weight"]
        bi = h.BONE_INDEX
        self._butt = (w[:, [bi["hips"], bi["spine"], bi["thighL"], bi["thighR"]]].sum(axis=1) > 0.5)
        self._rest_cache = {}

    # ── 小工具 ──
    def fk(self, pose):
        return self.h.pose_globals(self.j, pose)

    def two_bone(self, pose, parent, upper, lower, end, target, pole):
        """两段骨的解析 IK：让 end 关节到 target（够不着就伸到最远），中间的关节朝 pole 拐。写进 pose 的 upper / lower。"""
        g, pos = self.fk(pose)
        gp = g[parent]
        a = pos[upper]
        d1 = self.j[lower] - self.j[upper]
        d2 = self.j[end] - self.j[lower]
        la, lb = float(np.linalg.norm(d1)), float(np.linalg.norm(d2))
        v = np.asarray(target, float) - a
        dist = float(np.clip(np.linalg.norm(v), abs(la - lb) + 1e-4, la + lb - 1e-4))
        u = unit(v)
        pp = np.asarray(pole, float)
        pp = unit(pp - (pp @ u) * u)
        ca = (la * la + dist * dist - lb * lb) / (2 * la * dist)
        mid = a + la * (ca * u + math.sqrt(max(0.0, 1 - ca * ca)) * pp)
        g_up = self.h.arc_rot(gp @ d1, mid - a) @ gp
        g_lo = self.h.arc_rot(g_up @ d2, a + dist * u - mid) @ g_up
        pose["rot"][upper] = gp.T @ g_up
        pose["rot"][lower] = g_up.T @ g_lo

    def leg(self, pose, sx, ankle, pole=(0.0, -1.0, 0.0)):
        t = self.h.SIDE[sx]
        self.two_bone(pose, "hips", "thigh" + t, "shin" + t, "foot" + t, ankle, (pole[0] + sx * 0.08, pole[1], pole[2]))

    def foot(self, pose, sx, rg):
        """让脚的全局朝向 = rg（脚不跟着小腿歪）。"""
        t = self.h.SIDE[sx]
        g, _ = self.fk(pose)
        pose["rot"]["foot" + t] = g["shin" + t].T @ rg

    def arm(self, pose, sx, wrist, pole):
        t = self.h.SIDE[sx]
        self.two_bone(pose, "chest", "upperArm" + t, "foreArm" + t, "hand" + t, wrist, pole)

    def hand(self, pose, sx, direction, palm=None, share=0.5):
        """手的朝向：手指朝 direction；给了 palm 就绕手指的方向拧到掌心尽量朝 palm（拧的角度分 share 给前臂：只拧手腕会把手腕拧成麻花）。"""
        t = self.h.SIDE[sx]
        d0 = self.b.arm_dir[sx]
        n0 = self.b.hand_frame[sx][1]
        d = unit(direction)
        g, _ = self.fk(pose)
        gf = g["foreArm" + t]
        if palm is not None and share > 0:
            # 先看不拧前臂时要拧多少，把其中 share 的份额绕前臂自己的轴加到前臂上
            gh = self.h.arc_rot(gf @ d0, d) @ gf
            ang = self._twist(gh @ n0, palm, d)
            axis = gf @ d0
            gf2 = np.array(Matrix.Rotation(ang * share, 3, Vector(axis))) @ gf
            pose["rot"]["foreArm" + t] = g["upperArm" + t].T @ gf2
            gf = gf2
        gh = self.h.arc_rot(gf @ d0, d) @ gf
        if palm is not None:
            gh = np.array(Matrix.Rotation(self._twist(gh @ n0, palm, d), 3, Vector(d))) @ gh
        pose["rot"]["hand" + t] = gf.T @ gh

    @staticmethod
    def _twist(cur, want, axis):
        """绕 axis 把 cur 拧到尽量朝 want 的有符号角（弧度）。"""
        a = cur - (cur @ axis) * axis
        w = np.asarray(want, float)
        w = w - (w @ axis) * axis
        if np.linalg.norm(a) < 1e-6 or np.linalg.norm(w) < 1e-6:
            return 0.0
        a, w = unit(a), unit(w)
        return math.atan2(float(np.cross(a, w) @ axis), float(a @ w))

    def torso_point(self, pose, bone, p):
        """绑定姿势里的点 p 跟着 bone 走到了哪里。"""
        g, pos = self.fk(pose)
        return pos[bone] + g[bone] @ (np.asarray(p, float) - self.j[bone])

    def rest_on(self, pose, z, key):
        """把根骨上下挪到"屁股和大腿根的最低点正好在 z"。同一个 key（同一种躺法）只算一次：呼吸不该让屁股跟着起伏。"""
        if key not in self._rest_cache:
            base = dict(pose)
            base["hips"] = (0.0, 0.0, 0.0)
            p, _ = self.h.skin(self.h.data, self.j, base)
            self._rest_cache[key] = z - float(p[self._butt][:, 2].min())
        return self._rest_cache[key]

    # ── 站 ──
    def hang(self, pose, sx, swing=0.0, bend=12.0, tuck=0.0):
        """手臂垂在身侧（正运动学）：swing = 绕 X 前后摆（负 = 向前），bend = 肘弯多少度，tuck = 再往里收多少度。"""
        t = self.h.SIDE[sx]
        pose["rot"]["upperArm" + t] = R(X, swing) @ R(Y, sx * (self.down + tuck))
        pose["rot"]["foreArm" + t] = R(self.flex[sx], bend)

    def p_stand(self, drop=0.002, shift=0.0, lean=0.0, breath=0.0, arms=0.0, forward=0.0):
        """站姿：两只脚钉在绑定姿势的位置，根骨下沉 drop、左右移 shift、向前移 forward；lean = 上身前倾；breath = 呼吸（-1..1）；arms = 手臂前后摆。"""
        pose = {"rot": {}, "hips": (shift, -forward, -drop)}
        pose["rot"]["hips"] = R(Y, -shift * 110.0)                    # 重心移到哪边，胯就往那边顶一点
        pose["rot"]["spine"] = R(X, lean * 0.5 + 0.6 * breath) @ R(Y, shift * 90.0)
        pose["rot"]["chest"] = R(X, lean * 0.5 - 1.2 * breath)
        pose["rot"]["neck"] = R(X, -lean * 0.35 + 0.4 * breath)
        pose["rot"]["head"] = R(X, -lean * 0.35)
        for sx in (-1, 1):
            t = self.h.SIDE[sx]
            self.leg(pose, sx, self.j["foot" + t])
            self.foot(pose, sx, np.eye(3))
            self.hang(pose, sx, swing=arms, bend=12.0 + 2.0 * breath + abs(arms) * 0.4)
        return pose

    def c_idle(self, t):
        T = CLIPS["idle"][0]
        s1 = math.sin(TAU * t / T)
        pose = self.p_stand(drop=0.002 + 0.0012 * (1 - math.cos(TAU * t / T)), shift=0.007 * s1, breath=s1)
        # 偶尔歪一下头（一个片段里一次，升降都很缓）
        tilt = pulse(t / T, 0.45, 0.62, 0.78, 0.97)
        pose["rot"]["head"] = R(Y, 4.0 * tilt) @ R(Z, -3.0 * tilt) @ pose["rot"]["head"]
        return pose

    # ── 走 ──
    def c_walk(self, t):
        W = WALK
        T, s = W["period"], W["stance"]
        p = (t / T) % 1.0
        stride = W["speed"] * s * T
        m = -0.5 * (1.0 - s) / s                                    # 摆动相两端的速度（接到支撑相速度的一半，单位：步长 / 摆动相）
        pose = {"rot": {}}
        mid = p - s / 2                                             # 左脚支撑相的中点在 mid = 0，右脚的在 0.5
        pose["hips"] = (0.010 * math.cos(TAU * mid), 0.0, -W["drop"] - W["bounce"] * math.cos(2 * TAU * mid))
        yaw = -3.0 * math.cos(TAU * (p - 0.03))                     # 左脚落地时左胯在前
        pose["rot"]["hips"] = R(Z, yaw) @ R(Y, -1.5 * math.cos(TAU * mid))
        pose["rot"]["spine"] = R(Z, -0.6 * yaw) @ R(X, 5.0)
        pose["rot"]["chest"] = R(Z, -0.9 * yaw) @ R(X, 3.0)
        nod = 1.5 * math.cos(2 * TAU * mid)
        pose["rot"]["neck"] = R(Z, 0.25 * yaw) @ R(X, -3.0 + nod)
        pose["rot"]["head"] = R(Z, 0.25 * yaw) @ R(X, -4.0)
        for sx, off in ((1, 0.0), (-1, 0.5)):
            q = (p - off) % 1.0
            if q < s:
                u = q / s
                f = W["ahead"] + stride * (0.5 - u)
                lift = 0.0
                pitch = 28.0 * ss(0.5, 1.0, u)
            else:
                w = (q - s) / (1.0 - s)
                hm = (2 * w**3 - 3 * w**2 + 1) * -0.5 + (w**3 - 2 * w**2 + w) * m + (-2 * w**3 + 3 * w**2) * 0.5 + (w**3 - w**2) * m
                f = W["ahead"] + stride * hm
                lift = 0.065 * math.sin(math.pi * w) ** 1.2
                pitch = 28.0 * (1.0 - ss(0.0, 0.4, w)) + 14.0 * math.sin(math.pi * w) ** 2 - 5.0 * pulse(w, 0.6, 0.85, 0.9, 1.0)
            rf = R(X, pitch)
            ball = np.array([sx * 0.090, -f, lift])
            self.leg(pose, sx, ball - rf @ self.ball)
            self.foot(pose, sx, rf)
        # 手臂对摆：左腿在前时右臂在前；在前的那只肘弯得多一些
        c = math.cos(TAU * (p - 0.03))
        self.hang(pose, -1, swing=6.0 - 27.0 * c, bend=42.0 + 14.0 * c, tuck=2.0)
        self.hang(pose, 1, swing=6.0 + 27.0 * c, bend=42.0 - 14.0 * c, tuck=2.0)
        return pose

    def walk_ball(self, pose, sx):
        """这个姿势下 sx 一侧前脚掌着地点的位置（自查用）。"""
        t = self.h.SIDE[sx]
        g, pos = self.fk(pose)
        return pos["foot" + t] + g["foot" + t] @ self.ball

    # ── 坐 ──
    def seated_legs(self, pose, swing_l=0.0, swing_r=0.0, knee=82.0):
        for sx, sw in ((1, swing_l), (-1, swing_r)):
            t = self.h.SIDE[sx]
            pose["rot"]["thigh" + t] = R(Z, sx * 4.0) @ R(X, -90.0)
            pose["rot"]["shin" + t] = R(X, knee + sw)
            pose["rot"]["foot" + t] = R(X, 10.0 - sw * 0.5)

    def hands_on_thighs(self, pose, lift=0.0):
        g, pos = self.fk(pose)
        for sx in (-1, 1):
            t = self.h.SIDE[sx]
            hip, knee = pos["thigh" + t], pos["shin" + t]
            along = unit(knee - hip)
            wrist = hip + (knee - hip) * 0.42 + np.array([-sx * 0.004, 0.0, 0.108 + lift])
            self.arm(pose, sx, wrist, (sx * 0.8, 0.6, -0.15))
            self.hand(pose, sx, along + np.array([-sx * 0.12, 0.0, -0.10]), palm=(0.0, 0.0, -1.0))

    def p_seated(self, lean=2.0, squash=0.0, breath=0.0, swing_l=0.0, swing_r=0.0, turn=0.0, hands=True):
        """坐姿（座面 0.40）：大腿水平、小腿垂着（脚悬空），双手搭在大腿上。squash = 落座时往下压多少米。"""
        pose = {"rot": {}, "hips": (0.0, 0.0, self.seat_z - squash)}
        pose["rot"]["hips"] = np.eye(3)
        pose["rot"]["spine"] = R(X, lean * 0.6 + 0.6 * breath + squash * 220.0)
        pose["rot"]["chest"] = R(X, lean * 0.4 - 1.2 * breath + squash * 120.0)
        pose["rot"]["neck"] = R(Z, turn * 0.4) @ R(X, -lean * 0.3 + 0.4 * breath)
        pose["rot"]["head"] = R(Z, turn * 0.6) @ R(X, -lean * 0.3 + squash * 150.0)
        self.seated_legs(pose, swing_l, swing_r)
        if hands:
            self.hands_on_thighs(pose)
        return pose

    def sit_idle_args(self, t):
        """sitIdle 在 t 时刻的参数（sit 的末帧、stand 的首帧取 t = 0 的这一组）。两只脚轮流轻晃：一个片段里各两次，相位错开。"""
        a = TAU * t / CLIPS["sitIdle"][0]
        return dict(breath=math.sin(a), swing_l=9.0 * math.sin(2 * a), swing_r=9.0 * math.sin(2 * a - 1.9), turn=5.0 * math.sin(a))

    def c_sit_idle(self, t):
        return self.p_seated(**self.sit_idle_args(t))

    def c_sit(self, t):
        """从站到坐（0.7 s）：下蹲蓄力 → 小跳、收腿 → 落座、回弹。末帧 = sitIdle 的首帧。"""
        u = t / CLIPS["sit"][0]
        crouch = pulse(u, 0.0, 0.2, 0.22, 0.42)
        tuck = ss(0.18, 0.55, u)
        hop = math.sin(math.pi * min(1.0, max(0.0, (u - 0.18) / 0.5))) ** 1.3
        land = pulse(u, 0.6, 0.74, 0.76, 1.0)
        a = self.p_stand(drop=0.002 + 0.04 * crouch, lean=14.0 * crouch, arms=14.0 * crouch)
        b = self.p_seated(squash=0.016 * land, **self.sit_idle_args(0.0))
        out = b if tuck >= 1.0 else blend(a, b, tuck, self.names)
        hx, hy, hz = out["hips"]
        out["hips"] = (hx, hy, hz + 0.06 * hop)
        return out

    def c_stand(self, t):
        """从坐到站（0.6 s）：前倾、手一撑 → 腿伸下去 → 落地微蹲、站直。首帧 = sitIdle 的首帧，末帧 = idle 的首帧。"""
        u = t / CLIPS["stand"][0]
        lean = pulse(u, 0.0, 0.25, 0.3, 0.6)
        k = ss(0.15, 0.62, u)
        land = pulse(u, 0.5, 0.68, 0.7, 1.0)
        hop = math.sin(math.pi * min(1.0, max(0.0, (u - 0.1) / 0.5)))
        a = self.p_seated(lean=2.0 + 12.0 * lean, **self.sit_idle_args(0.0))
        b = self.p_stand(drop=0.002 + 0.03 * land, lean=8.0 * land)
        out = a if k <= 0.0 else b if k >= 1.0 else blend(a, b, k, self.names)
        hx, hy, hz = out["hips"]
        out["hips"] = (hx, hy, hz + 0.025 * hop)
        return out

    def c_write(self, t):
        """坐着写字（2.4 s）：上身前倾、低头，右手在桌面上一行一行地写（8 个小来回，写完一行回到行首），左手压着纸。
        桌沿在身前 TABLE_EDGE（运行时把小人摆到离桌沿这么远），桌面高 TABLE。"""
        T = CLIPS["write"][0]
        a = TAU * t / T
        h = self.h
        pose = self.p_seated(lean=0.0, breath=0.0, swing_l=4.0 * math.sin(a), swing_r=-4.0 * math.sin(a), hands=False)
        br = math.sin(a)
        pose["rot"]["spine"] = R(X, 6.0 + 0.5 * br)
        pose["rot"]["chest"] = R(X, 5.0 - 0.9 * br)
        nod = 1.5 * math.sin(a)
        pose["rot"]["neck"] = R(X, 9.0 + 0.4 * nod) @ R(Z, -3.0)
        pose["rot"]["head"] = R(X, 15.0 + nod) @ R(Z, -5.0) @ R(Y, -2.0)
        top = h.TABLE
        edge = h.TABLE_EDGE
        # 右手：沿一行从左写到右（占 85 % 的时间），再回到行首；叠 8 个小来回（笔画）
        u = (t / T) % 1.0
        line = ss(0.0, 0.85, u) - ss(0.85, 1.0, u)
        scrib = math.sin(8 * a)
        scrib2 = math.sin(8 * a + 1.3)
        wr = np.array([-0.085 - 0.04 * line + 0.004 * scrib2, -(edge + 0.055 + 0.006 * scrib), top + 0.041 + 0.003 * pulse(u, 0.84, 0.9, 0.94, 1.0)])
        self.arm(pose, -1, wr, (-1.0, 0.25, 0.25))
        self.hand(pose, -1, (0.35, -1.0, -0.08), palm=(0.75, 0.0, -0.65), share=0.5)
        wl = np.array([0.125, -(edge + 0.045), top + 0.040])
        self.arm(pose, 1, wl, (1.0, 0.25, 0.25))
        self.hand(pose, 1, (-0.55, -1.0, -0.04), palm=(0.0, 0.0, -1.0), share=0.5)
        return pose

    # ── 喝 ──
    def c_drink(self, t):
        """右手举到嘴边、停一下（抿两口：头微微后仰，手跟着嘴走）、放下。只有上半身的轨道（DRINK_BONES）。
        配合低头、前倾和向举手的一侧转一点：嘴离肩近了，肘才弯得起来，不像伸直了手去够脸。"""
        T = CLIPS["drink"][0]
        up = ss(0.05, 0.3, t / T) * (1.0 - ss(0.68, 0.92, t / T))
        sip = pulse(t / T, 0.3, 0.42, 0.52, 0.66)
        pose = self.p_stand()
        pose["rot"]["spine"] = R(X, 3.0 * up)
        pose["rot"]["chest"] = R(Z, 7.0 * up) @ R(Y, 3.0 * up) @ R(X, 4.0 * up)
        pose["rot"]["neck"] = R(X, (9.0 - 6.0 * sip) * up)
        pose["rot"]["head"] = R(X, (13.0 - 11.0 * sip) * up) @ R(Z, -4.0 * up)
        # 手心（离手腕约半个手长）贴到嘴前下方；手腕的目标跟着前臂的方向迭代几次
        b = self.b
        mouth = self.torso_point(pose, "head", b.mouth)
        g, _ = self.fk(pose)
        gh = g["head"]
        palm = mouth + gh @ np.array([-0.015, -0.066, -0.045])
        half = b.s["hand_at"] - b.s["arm_len"]
        top = {"rot": dict(pose["rot"]), "hips": pose["hips"]}
        wrist = palm + np.array([-0.03, 0.0, -0.06])
        for _ in range(6):
            self.arm(top, -1, wrist, (-0.3, 0.1, -1.0))
            gt, _ = self.fk(top)
            wrist = palm - (gt["foreArmR"] @ b.arm_dir[-1]) * half
        # 垂着的手腕 → 嘴边的手腕：沿一条略向外鼓的弧线走（直线会擦过肚子）
        _, pos = self.fk(pose)
        low = pos["handR"]
        arc = low + (wrist - low) * up + np.array([-0.04, -0.10, 0.0]) * math.sin(math.pi * up)
        pole = unit(np.array([-0.3, 1.0, 0.0]) * (1 - up) + np.array([-0.3, 0.1, -1.0]) * up)
        hang = (pose["rot"]["upperArmR"], pose["rot"]["foreArmR"])
        self.arm(pose, -1, arc, pole)
        k = ss(0.0, 0.2, up)                                        # 刚抬手 / 快放下时接回垂臂的正运动学姿势（片段首尾 = idle 的手臂）
        pose["rot"]["upperArmR"] = slerp(hang[0], pose["rot"]["upperArmR"], k)
        pose["rot"]["foreArmR"] = slerp(hang[1], pose["rot"]["foreArmR"], k)
        g2, _ = self.fk(pose)
        fore = g2["foreArmR"] @ b.arm_dir[-1]
        self.hand(pose, -1, unit(fore + np.array([0.25, 0.0, 0.1]) * up), palm=None)
        if up <= 0.0:
            pose["rot"]["handR"] = np.eye(3)
        return pose

    # ── 躺坐 ──
    def c_recline(self, t, name):
        """向后靠着坐（5 s）：整个骨盆后仰 lean，大腿再转回去（伸直搁着，或抬起来搭在懒人沙发的前沿上），双手叠在肚子上，脚尖轻轻地动。"""
        P = RECLINE[name]
        T = CLIPS[name][0]
        a = TAU * t / T
        br = math.sin(a)
        lean, raise_, knee = P["lean"], P["raise_"], P["knee"]
        pose = {"rot": {}}
        pose["rot"]["hips"] = R(X, -lean)
        pose["rot"]["spine"] = R(X, 3.0 + 0.5 * br)
        pose["rot"]["chest"] = R(X, 3.0 - 1.4 * br)
        look = 3.0 * math.sin(a - 0.8)
        pose["rot"]["neck"] = R(Z, look * 0.4) @ R(X, P["head"] * 0.45)
        pose["rot"]["head"] = R(Z, look * 0.6) @ R(X, P["head"] * 0.55 - 6.0)
        for sx, ph in ((1, 0.0), (-1, 2.1)):
            tg = self.h.SIDE[sx]
            w = math.sin(2 * a - ph) if name != "reclineBean" else math.sin(a - ph)
            sw = 7.0 * w if name == "reclineBean" else 0.0
            pose["rot"]["thigh" + tg] = R(X, lean) @ R(Z, sx * P["splay"]) @ R(X, -(90.0 + raise_))
            pose["rot"]["shin" + tg] = R(X, knee + sw)
            pose["rot"]["foot" + tg] = R(X, (18.0 if name == "reclineBean" else -6.0) + (0.0 if name == "reclineBean" else 6.0 * w))
        pose["hips"] = (0.0, 0.0, 0.0)
        pose["hips"] = (0.0, 0.0, self.rest_on(pose, self.h.SEAT - P["sink"], name))
        # 双手叠在肚子上（右手在下、左手在上），随呼吸起伏
        for sx, (px, pz, out) in ((-1, (-0.045, 0.590, 0.0)), (1, (0.055, 0.560, 0.012))):
            belly = np.array([px, -(0.016 + 0.122 + 0.048 + out + 0.004 * br), pz])
            wrist = self.torso_point(pose, "spine", belly + np.array([sx * 0.085, 0.006, 0.012]))
            g, _ = self.fk(pose)
            gs = g["spine"]
            self.arm(pose, sx, wrist, gs @ np.array([sx * 1.0, 0.5, -0.6]))
            self.hand(pose, sx, gs @ np.array([-sx * 1.0, -0.10, -0.12]), palm=gs @ np.array([0.0, 1.0, 0.0]), share=0.5)
        return pose

    def pose(self, name, t):
        if name == "idle":
            return self.c_idle(t)
        if name == "walk":
            return self.c_walk(t)
        if name == "sit":
            return self.c_sit(t)
        if name == "sitIdle":
            return self.c_sit_idle(t)
        if name == "write":
            return self.c_write(t)
        if name == "stand":
            return self.c_stand(t)
        if name == "drink":
            return self.c_drink(t)
        return self.c_recline(t, name)

    def keys(self, name):
        """片段的关键帧：[(帧号, 秒, 姿势)]。循环片段的最后一个关键帧就是第一个的姿势。"""
        dur, loop, step, _ = CLIPS[name]
        n = round(dur * KEY_FPS / step)
        if abs(n * step - dur * KEY_FPS) > 1e-6:
            raise RuntimeError(f"clip {name}: {dur} s is not a whole number of {step}-frame steps at {KEY_FPS} fps")
        out = []
        for i in range(n + 1):
            t = i * step / KEY_FPS
            out.append((i * step, t, self.pose(name, 0.0 if (loop and i == n) else t)))
        return out
