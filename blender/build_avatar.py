"""M3 批次 A：小人的底模（定稿）、骨骼和蒙皮 → public/assets/models/avatar.glb + avatar.manifest.json。

用法（tools/assets.mjs --avatar 启动，见 blender/README.md 的"小人"一节）：
  npm run assets:avatar                    完整构建、自查、导出
  npm run assets:avatar -- -- --preview    只出预览图（blender/out/preview/avatar_turn.png、avatar_wire.png、avatar_detail_*.png、avatar_bends*.png），不导出
  npm run assets:avatar -- -- --check      只建、只打印读数（三角面、各处边长、每个弯曲姿势的自查），不出图、不导出
  npm run assets:avatar -- -- --preview-clips   只出动作片段的连拍图（blender/out/preview/clip_*.png），不导出
  环境变量 AVATAR_SPEC='{"tris": 3600}' 临时改尺寸表里的几项；AVATAR_DEBUG=1 多打印减面和翻面的细节

做法：
1. 身体是一个隐式曲面（lib/sdf.py）：头、脖子、躯干、四肢各是几个椭球 / 圆台胶囊，零件之间用平滑并相融；surface nets 取等值面，
   再按一个尺寸场减面（Body.importance：关节两侧最密，头顶和躯干最疏；三角形各向同性，关节的过渡带里有几排顶点）。
2. 衣服不是另一层壳：在袖口 / 衣摆 / 领口 / 裤脚各切一刀，分界上的顶点分成里外两份，布料的一份沿法线外推一个厚度，两份之间补一圈窄面（台阶）。
3. 脸（眼睛、嘴、腮红、高光）是贴着头表面的小片，并进同一个网格。整个身体一个网格、一个材质，顶点色的 R 通道 = 区域（REGIONS）。
4. 骨骼 17 根（BONES），位置从同一张尺寸表（SPEC）推出；每根骨的静止朝向在 glTF 里都是单位旋转（见 _armature），
   所以"骨的局部旋转"在 Blender 和 three.js 里是同一组数。
5. 蒙皮权重解析地算（Body.weights）：顶点到各组基本体（相融之前）的距离做 softmax 得到"属于哪一组"，组内再沿骨的方向分给上下两根骨；
   每顶点最多 4 根骨、归一化。不用 Blender 的自动权重。
7. 动作片段（批次 B）在 lib/clips.py：每个片段是 t → 姿势的函数，这里按各自的时间网格取样、写成线性插值的关键帧、每个片段一条 NLA 轨，导进同一个 GLB（make_actions）。
6. 五个弯曲姿势（BENDS）在这里解出来（手臂用两段骨的解析 IK），写进清单；运行时的 avatar-bends 机位读同一组四元数，
   清单里另有 Blender 算出的摆姿势后的关节位置和包围盒，测试拿它和 three.js 的结果对。

坐标：Blender 的 Z 向上，小人面朝 -Y（glTF +Z），原点在两脚之间的地面上。小人自己的右手在 -X，左手（骨名带 L）在 +X。
"""
import json
import math
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib"))
import bmesh  # noqa: E402
import bpy  # noqa: E402
import clips  # noqa: E402
import kit  # noqa: E402
import numpy as np  # noqa: E402
import sdf  # noqa: E402
import wear  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402

HEIGHT = kit.DIMS["avatarHeight"]
SEAT = kit.DIMS["seatHeight"]
TABLE = kit.DIMS["tableHeight"]
BASE = kit.LAYOUT["avatarBase"]      # layout.ts 的 AVATAR_BASE：headHeight、armAngle
FACE_LIFT = 0.0015                   # 脸上的小片离皮肤表面多远（高光再高一层）
# 坐在桌前时桌沿在髋关节前面多远（模型坐标）：布局里椅子的座位点离桌沿 0.40，运行时把小人摆在座位点前面 0.16（src/avatar/clips.ts 的 SEAT_FIT.chair.forward：
# 坐在椅子的前半边，手才够得到桌面——臂长 0.32，上身只前倾十来度），0.40 - 0.16 = 0.24。write 片段按它把手放到桌面上；写进清单（motion.tableEdge），测试核对两边的数对得上。
TABLE_EDGE = 0.24

# 布料厚度（米）：皮肤 = 0。上衣压在裤子外面，裤脚压在鞋外面；分界处另有一点外翻（按离分界的距离指数衰减）
T_TOP = 0.011
T_BOTTOM = 0.005

# 顶点色 R 通道的区域编码：R = (序号 + 0.5) / 8（运行时 floor(R * 8)；src/avatar/regions.ts 是同一张表）
REGIONS = ["skin", "top", "bottom", "shoes", "ink", "blush", "shine"]
REGION_SLOT = {"skin": "skin", "top": "clothCream", "bottom": "clothMist", "shoes": "woodWhite", "ink": "faceInk", "blush": "blush", "shine": "ceramic"}  # 预览用的默认配色

# 骨骼：名字、父骨。L = 小人自己的左手边（+X）。
BONES = [
    ("hips", None), ("spine", "hips"), ("chest", "spine"), ("neck", "chest"), ("head", "neck"),
    ("upperArmL", "chest"), ("foreArmL", "upperArmL"), ("handL", "foreArmL"),
    ("upperArmR", "chest"), ("foreArmR", "upperArmR"), ("handR", "foreArmR"),
    ("thighL", "hips"), ("shinL", "thighL"), ("footL", "shinL"),
    ("thighR", "hips"), ("shinR", "thighR"), ("footR", "shinR"),
]
BONE_INDEX = {name: i for i, (name, _) in enumerate(BONES)}
SIDE = {1: "L", -1: "R"}

# ── 尺寸表（米；左右对称的量只写 +X 一侧）。候选 B 的 3 头身骨架长度，四肢和躯干往候选 A 的圆润靠。 ──
SPEC = dict(
    head=BASE["headHeight"],
    # 脖子：一根圆台，底在胸腔里、顶在头里；直径约头宽的 30 %
    neck=((0, 0.008, 0.80), (0, 0.004, 0.955), 0.072, 0.067), neck_k=0.045,
    chest=((0, 0.012, 0.772), (0.120, 0.097, 0.100)),
    yoke=((0.094, 0.006, 0.822), 0.048),                 # 肩线：两肩之间一根横着的胶囊
    belly=((0, -0.016, 0.600), (0.138, 0.122, 0.150)), torso_k=0.08,
    butt=((0.064, 0.058, 0.500), (0.082, 0.076, 0.076)), butt_k=0.05,
    # 手臂：肩 → 肘 → 腕两段圆台（半径：肩、肘、腕），手是比手腕略大的连指手，拇指朝前内侧
    shoulder=(0.120, 0.006, 0.820), arm_angle=BASE["armAngle"], arm_fwd=0.05,
    elbow_at=0.160, arm_len=0.320, arm_r=(0.054, 0.046, 0.038), shoulder_k=0.028,
    hand_at=0.382, hand_r=(0.062, 0.052, 0.040), hand_twist=50, thumb_r=0.022, hand_k=0.03,
    # 腿：髋 → 膝 → 踝两段圆台（半径：髋、膝、踝）；两条腿从裆下起就分开
    hip=(0.096, 0.0, 0.490), knee=(0.099, 0.0, 0.290), ankle=(0.102, 0.0, 0.085), leg_r=(0.080, 0.062, 0.046), hip_k=0.05, crotch_k=0.012,
    shoe_c=(0.104, -0.036, 0.047), shoe_r=(0.064, 0.104, 0.052), toe=((0.106, -0.098, 0.045), 0.050), toe_out=8, shoe_k=0.028,
    head_k=0.014,
    # 衣服的分界：领口（一个球：球心在脖子的轴上，球里面是露出来的皮肤）、衣摆、袖口（沿手臂量）、裤脚
    collar=((0, 0.006, 0.905), 0.100), hem=0.525, sleeve=0.105, cuff=0.108,
    # 躯干那串骨的关节高度、头的转轴
    spine_z=0.600, chest_z=0.710, neck_pivot=(0, 0.008, 0.850), head_pivot=(0, 0.010, 0.940),
    eye_x=0.185,
    tau=0.012, tau_arm=0.016, tau_leg=0.014,        # 权重 softmax 的"温度"：过渡带约 ±3 τ
    blend=dict(elbow=0.04, knee=0.05),   # 肘、膝两侧各多宽的过渡带（沿骨的方向）
    # 减面：目标三角面数，和各处"留多密"的相对值（Body.importance；边长大致和它成反比）
    tris=3800, keep_factor=1.0, keep=dict(joint=0.9, hand=0.7, limb=0.7, foot=0.55, torso=0.5, face=0.42, head=0.3),
)
ARGV = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
# --hair 0,3：只做这几款发型（调造型时省时间；不导出）
HAIR_ONLY = [int(x) for x in ARGV[ARGV.index("--hair") + 1].split(",")] if "--hair" in ARGV else None
if os.environ.get("AVATAR_SPEC"):   # 调参用：环境变量 AVATAR_SPEC 是一段 JSON，临时改尺寸表里的几项，不用改文件
    SPEC.update(json.loads(os.environ["AVATAR_SPEC"]))


def _unit(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v)


def _smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


# ───────────── 头（发型按它建模） ─────────────

def head_fn(h, chin, ears=True):
    """头：略扁的圆（宽 ≥ 高）。颅顶一个椭球、下半张脸一个更宽更矮的椭球，两团脸颊，两只融进去的小耳朵。h = 头高，chin = 下巴的 z。
    ears = False：不带耳朵的颅骨（发型和帽子从它外扩一层，lib/wear.py；耳朵的位置和大小在 wear.Styler 里另抄了一份，改这里要改那里）。"""
    def u(x, y, z):
        return (x * h, y * h, chin + z * h)

    def fn(p):
        d = sdf.smin(sdf.ellipsoid(p, u(0, 0.0, 0.565), (0.5 * h, 0.455 * h, 0.435 * h)), sdf.ellipsoid(p, u(0, -0.015, 0.37), (0.5 * h, 0.44 * h, 0.37 * h)), 0.14 * h)
        for sx in (-1, 1):
            d = sdf.smin(d, sdf.sphere(p, u(sx * 0.25, -0.2, 0.3), 0.19 * h), 0.12 * h)                                   # 脸颊
            if ears:
                d = sdf.smin(d, sdf.ellipsoid(p, u(sx * 0.52, 0.035, 0.40), (0.05 * h, 0.07 * h, 0.092 * h)), 0.02 * h)    # 耳朵
        return d
    return fn


# ───────────── 身体 ─────────────

class Body:
    """距离场、衣服分区、骨骼的关节位置和蒙皮权重：全部出自 SPEC 这一张表。"""

    def __init__(self, s):
        self.s = s
        self.h = s["head"]
        self.chin = HEIGHT - self.h
        self.head = head_fn(self.h, self.chin)
        a = math.radians(s["arm_angle"])
        self.arm_dir, self.hand_frame, self.sh, self.el, self.wr, self.hip, self.knee, self.ankle, self.leg_dir = {}, {}, {}, {}, {}, {}, {}, {}, {}
        fwd = np.array([0.0, -1.0, 0.0])
        for sx in (-1, 1):
            d = _unit([sx * math.sin(a), -s["arm_fwd"], -math.cos(a)])
            self.arm_dir[sx] = d
            self.sh[sx] = np.array(self._mirror(s["shoulder"], sx))
            self.el[sx] = self.sh[sx] + d * s["elbow_at"]
            self.wr[sx] = self.sh[sx] + d * s["arm_len"]
            # 手的局部轴：d 沿手臂，f 朝前，o 朝身体外侧；手掌绕手臂转 hand_twist 度（0 = 掌心贴大腿、拇指朝前；90 = 掌心朝后、拇指朝内）
            f = _unit(fwd - (fwd @ d) * d)
            o = np.array([float(sx), 0.0, 0.0])
            o = _unit(o - (o @ d) * d - (o @ f) * f)
            tw = math.radians(s["hand_twist"])
            w = f * math.cos(tw) - o * math.sin(tw)        # 手掌宽的方向（拇指一侧）
            nrm = -o * math.cos(tw) - f * math.sin(tw)     # 掌心的朝向
            self.hand_frame[sx] = (w, nrm)
            self.hip[sx] = np.array(self._mirror(s["hip"], sx))
            self.knee[sx] = np.array(self._mirror(s["knee"], sx))
            self.ankle[sx] = np.array(self._mirror(s["ankle"], sx))
            self.leg_dir[sx] = _unit(self.knee[sx] - self.hip[sx])
        self.thigh_len = float(np.linalg.norm(self.knee[1] - self.hip[1]))

    def _mirror(self, c, sx):
        return (sx * c[0], c[1], c[2])

    def eye(self):
        """眼睛（正面看的椭圆）：(离中线多远, 高度, 横半轴, 竖半轴)。脸上的小片和眼镜都读它。"""
        return (self.s["eye_x"] * self.h, self.chin + 0.40 * self.h, 0.05 * self.h, 0.077 * self.h)

    # ── 各组基本体（相融之前） ──
    def neck(self, p):
        na, nb, r1, r2 = self.s["neck"]
        return sdf.round_cone(p, na, nb, r1, r2)

    def core(self, p):
        """躯干（不含脖子）：胸、肚子、肩线、两瓣臀。"""
        s = self.s
        d = sdf.smin(sdf.ellipsoid(p, *s["chest"]), sdf.ellipsoid(p, *s["belly"]), s["torso_k"])
        (yx, yy, yz), yr = s["yoke"]
        d = sdf.smin(d, sdf.round_cone(p, (-yx, yy, yz), (yx, yy, yz), yr, yr), 0.04)
        bc, br = s["butt"]
        for sx in (-1, 1):
            d = sdf.smin(d, sdf.ellipsoid(p, self._mirror(bc, sx), br), s["butt_k"])
        return d

    def torso(self, p):
        return sdf.smin(self.core(p), self.neck(p), self.s["neck_k"])

    def arm(self, p, sx):
        s = self.s
        d = self.arm_dir[sx]
        r0, r1, r2 = s["arm_r"]
        out = np.minimum(sdf.round_cone(p, self.sh[sx], self.el[sx], r0, r1), sdf.round_cone(p, self.el[sx], self.wr[sx], r1, r2))
        w, nrm = self.hand_frame[sx]
        rot = np.stack([d, w, nrm], axis=1)
        hc = self.sh[sx] + d * s["hand_at"]
        ra, rw, rt = s["hand_r"]
        out = sdf.smin(out, sdf.ellipsoid(p, hc, (ra, rw, rt), rot), s["hand_k"])
        # 拇指：手掌宽的一侧斜着伸出去的一小段圆台
        tr = s["thumb_r"]
        ta = hc - d * (ra * 0.40) + w * (rw * 0.55)
        tb = hc + d * (ra * 0.10) + w * (rw * 1.02)
        return sdf.smin(out, sdf.round_cone(p, ta, tb, tr, tr * 0.86), 0.012)

    def leg(self, p, sx):
        s = self.s
        r0, r1, r2 = s["leg_r"]
        out = np.minimum(sdf.round_cone(p, self.hip[sx], self.knee[sx], r0, r1), sdf.round_cone(p, self.knee[sx], self.ankle[sx], r1, r2))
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
        """躯干 + 腿（衣服分区时算一组）。"""
        return sdf.smin(self.torso(p), self.lower(p), self.s["hip_k"])

    def open(self, p):
        """整个身体，不切鞋底（法线从它取：鞋底的棱上梯度才连续）。"""
        d = self.trunk(p)
        for sx in (-1, 1):
            d = sdf.smin(d, self.arm(p, sx), self.s["shoulder_k"])
        return sdf.smin(d, self.head(p), self.s["head_k"])

    def solid(self, p):
        return np.maximum(self.open(p), -p[:, 2])  # 鞋底是平的，踩在 z = 0 上

    # ── 衣服分区 ──
    def group(self, p):
        """每个点属于哪一组：0 头，1 躯干和腿，2 / 3 = -X / +X 的手臂。按到各组（相融之前）的距离最近的算。"""
        return np.argmin(np.stack([self.head(p), self.trunk(p), self.arm(p, -1), self.arm(p, 1)]), axis=0)

    def collar_depth(self, p):
        """到领口线的距离，> 0 = 上衣一侧。领口是一个球和肩膀的交线：肩顶近乎水平、前胸和后背又很陡，用平面或竖直的柱面去切都会有一段切得很斜、切出锯齿；球面和这几处都是斜着相交的，交线是一个干净的圈。"""
        c, r = self.s["collar"]
        q = p - np.asarray(c, p.dtype)
        return np.sqrt((q * q).sum(axis=1)) - r

    def arm_s(self, p, sx):
        return (p - self.sh[sx]) @ self.arm_dir[sx]

    def leg_s(self, p, sx):
        return (p - self.hip[sx]) @ self.leg_dir[sx]

    def region(self, p):
        """面的区域（REGIONS 的序号）：0 皮肤，1 上衣，2 裤子，3 鞋。"""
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

    def cloth(self, p, r):
        """区域 r 的布在 p 处有多厚（沿法线外推多少）。皮肤和鞋 = 0；上衣压在裤子外面，裤脚压在鞋外面，分界处另有一点外翻；
        领口薄一些（领口线落在脖子根的凹沟里，外推得多会自己折进去）。"""
        s = self.s
        z = p[:, 2]
        if r == 1:
            g = self.group(p)
            t = T_TOP + 0.005 * np.exp(-np.maximum(z - s["hem"], 0) / 0.04)
            t = np.minimum(t, 0.005 + 0.006 * _smoothstep(0.0, 0.035, self.collar_depth(p)))
            for gi, sx in ((2, -1), (3, 1)):
                d = s["sleeve"] - self.arm_s(p, sx)
                t = np.where(g == gi, T_TOP + 0.004 * np.exp(-np.maximum(d, 0) / 0.03), t)
            return t
        if r == 2:
            return T_BOTTOM + 0.003 * np.exp(-np.maximum(z - s["cuff"], 0) / 0.045)
        return np.zeros(len(p))

    # ── 骨骼 ──
    def joints(self):
        """每根骨的关节（骨头的起点）在绑定姿势里的位置（Blender 坐标）。"""
        s = self.s
        j = {
            "hips": np.array([0.0, 0.0, s["hip"][2]]),
            "spine": np.array([0.0, 0.0, s["spine_z"]]),
            "chest": np.array([0.0, 0.004, s["chest_z"]]),
            "neck": np.array(s["neck_pivot"], float),
            "head": np.array(s["head_pivot"], float),
        }
        for sx, tag in SIDE.items():
            j["upperArm" + tag] = self.sh[sx]
            j["foreArm" + tag] = self.el[sx]
            j["hand" + tag] = self.wr[sx]
            j["thigh" + tag] = self.hip[sx]
            j["shin" + tag] = self.knee[sx]
            j["foot" + tag] = self.ankle[sx]
        return j

    def importance(self, p):
        """减面的尺寸场：每个顶点 0–1 的"留多密"（SPEC 的 keep_*）。减到最后边长大致和它成反比：关节两侧最密（弯的时候过渡带里要有几排顶点），
        手脚和四肢次之，躯干再疏一些，头是一个大而平缓的曲面，最疏；耳朵和脸颊（脸上的小片要贴着它）比头顶密一档。"""
        s = self.s
        z = p[:, 2]
        k = s["keep"]
        out = np.full(len(p), k["torso"])
        tor = self.torso(p)
        head = self.head(p) < np.minimum(self.trunk(p), 0.02)
        out[head] = k["head"]
        hz = (z - self.chin) / self.h
        out[head & (p[:, 1] < -0.05) & (hz > 0.1) & (hz < 0.7)] = k["face"]
        out[head & (np.abs(p[:, 0]) > 0.44 * self.h) & (hz > 0.25) & (hz < 0.55)] = k["joint"]    # 耳朵
        for sx in (-1, 1):
            da, dl = self.arm(p, sx), self.leg(p, sx)
            t = self.arm_s(p, sx)
            arm = da < 0.012
            out[arm] = np.maximum(out[arm], k["limb"])
            out[arm & (np.abs(t - s["elbow_at"]) < s["blend"]["elbow"] + 0.01)] = k["joint"]
            out[arm & (t > s["arm_len"] - 0.03)] = k["hand"]
            sh = (np.abs(da - tor) < 0.03) & (z > s["shoulder"][2] - 0.14)
            out[sh] = np.maximum(out[sh], k["joint"])                    # 肩和腋下
            leg = dl < 0.012
            ls = self.leg_s(p, sx)
            out[leg] = np.maximum(out[leg], k["limb"])
            out[leg & (np.abs(ls - self.thigh_len) < s["blend"]["knee"] + 0.01)] = k["joint"]
            out[leg & (z < s["cuff"] + 0.02)] = k["foot"]
            hipzone = (np.abs(dl - tor) < 0.035) & (z < s["hem"] + 0.02) & (z > s["hip"][2] - 0.12)
            out[hipzone] = np.maximum(out[hipzone], k["joint"])          # 髋
        nk = (self.neck(p) < 0.02) & (z > s["neck_pivot"][2]) & (z < self.chin + 0.02)
        out[nk] = np.maximum(out[nk], k["limb"])
        return out

    def weights(self, p):
        """蒙皮权重（N × 骨数，每行和为 1，没有 4 根的上限——那一步在 _top4）。p 是外推衣服之前、落在等值面上的位置。
        第一步，分组：到头 / 脖子 / 躯干 / 左右臂 / 左右腿各组基本体的距离 d → exp(-d / τ) 归一化（softmax）。贴着某一组表面的点 d ≈ 0，
        离它 3 τ 远的点只剩约 5 %：分界落在两组之间的那道沟上，过渡带约 ±3–4 cm。腿另乘两个限制：左右各管各的一半（两腿不串权重）、
        衣摆以上不归腿（大腿根的球头有一半在衣摆上面，跟着大腿转的话衣摆会被拧走）。
        第二步，组内沿骨的方向分给一串骨：躯干按高度分给 hips / spine / chest，手臂按沿臂的距离分给上臂 / 前臂 / 手，腿分给大腿 / 小腿 / 脚。"""
        s = self.s
        x, z = p[:, 0], p[:, 2]
        tau = s["tau"]
        e = {
            "head": np.exp(-self.head(p) / tau),
            "neck": np.exp(-self.neck(p) / tau),
            "core": np.exp(-self.core(p) / tau),
        }
        for sx, tag in SIDE.items():
            e["arm" + tag] = np.exp(-self.arm(p, sx) / s["tau_arm"])
            e["leg" + tag] = np.exp(-self.leg(p, sx) / s["tau_leg"]) * _smoothstep(-0.012, 0.012, sx * x)   # 左右各管各的一半：这是去掉一个竞争者，乘在归一化之前
        total = sum(e.values())
        m = {k: v / total for k, v in e.items()}
        # 下面两个限制是在归一化之后做的（把一部分份额让给躯干），不是去乘 softmax 的输入：离躯干远的点上躯干的份额本来就接近 0，乘输入等于没限制，权重会在限制的边上突变
        def give(name, keep):
            m["core"] = m["core"] + m[name] * (1.0 - keep)
            m[name] = m[name] * keep
        give("neck", _smoothstep(s["neck_pivot"][2] - 0.035, s["neck_pivot"][2] + 0.015, z))
        for sx, tag in SIDE.items():
            give("leg" + tag, 1.0 - _smoothstep(s["hem"] - 0.07, s["hem"] - 0.005, z))
        w = np.zeros((len(p), len(BONES)))
        chest = _smoothstep(s["chest_z"] - 0.05, s["chest_z"] + 0.05, z)
        low = 1.0 - _smoothstep(s["spine_z"] - 0.05, s["spine_z"] + 0.05, z)
        w[:, BONE_INDEX["hips"]] = m["core"] * low
        w[:, BONE_INDEX["chest"]] = m["core"] * chest
        w[:, BONE_INDEX["spine"]] = m["core"] * (1.0 - low - chest)
        w[:, BONE_INDEX["neck"]] = m["neck"]
        w[:, BONE_INDEX["head"]] = m["head"]
        for sx, tag in SIDE.items():
            t = self.arm_s(p, sx)
            fore = _smoothstep(s["elbow_at"] - s["blend"]["elbow"], s["elbow_at"] + s["blend"]["elbow"], t)
            hand = _smoothstep(s["arm_len"] - 0.025, s["arm_len"] + 0.02, t)
            w[:, BONE_INDEX["upperArm" + tag]] = m["arm" + tag] * (1.0 - fore)
            w[:, BONE_INDEX["foreArm" + tag]] = m["arm" + tag] * fore * (1.0 - hand)
            w[:, BONE_INDEX["hand" + tag]] = m["arm" + tag] * fore * hand
            ls = self.leg_s(p, sx)
            shin = _smoothstep(self.thigh_len - s["blend"]["knee"], self.thigh_len + s["blend"]["knee"], ls)
            foot = 1.0 - _smoothstep(s["ankle"][2] - 0.012, s["ankle"][2] + 0.02, z)
            w[:, BONE_INDEX["thigh" + tag]] = m["leg" + tag] * (1.0 - shin)
            w[:, BONE_INDEX["shin" + tag]] = m["leg" + tag] * shin * (1.0 - foot)
            w[:, BONE_INDEX["foot" + tag]] = m["leg" + tag] * shin * foot
        return w


def _top4(w):
    """每个顶点只留最大的 4 个权重，再归一化。返回 (N × 骨数) 的稀疏权重。"""
    out = np.zeros_like(w)
    idx = np.argsort(-w, axis=1)[:, :4]
    rows = np.arange(len(w))[:, None]
    out[rows, idx] = w[rows, idx]
    out[out < 0.004] = 0.0
    return out / out.sum(axis=1, keepdims=True)


# ───────────── 取面、减面、切线 ─────────────

def _mesh_from(verts, faces, name):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts.tolist(), [], faces.tolist())
    mesh.update()
    o = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(o)
    return o


def _decimate(o, tris, keep=None, factor=0.0):
    """减面到 tris 个三角面左右。keep：每个顶点 0–1 的"留多密"。Decimate 的顶点组是反的（权重 1 = 随便减，0 = 一条边都不许并），所以写进去的是 1 - keep；
    它给每条边的代价加上"边长 × 两端的 keep 之和 × factor"：factor 取 1 时这一项远大于曲面误差那一项，减面就成了"先并短边"，
    结果是各向同性的三角形、边长和 keep 成反比。不加这一项的话，四肢会被减成沿肢体方向十来厘米长的细条（圆截面留得很密、沿轴向一排顶点都没有），一弯就折。
    不开对称：对称减面在 x = 0 的缝上会留下折进去的面。"""
    kit._select_only(o)
    o.data.calc_loop_triangles()
    have = len(o.data.loop_triangles)
    mod = o.modifiers.new("dec", "DECIMATE")
    mod.ratio = min(1.0, tris / have)
    mod.use_symmetry = False
    mod.use_collapse_triangulate = True
    if keep is not None and factor > 0:
        vg = o.vertex_groups.new(name="melt")
        for i, k in enumerate(keep):
            vg.add([i], float(1.0 - k), "REPLACE")
        mod.vertex_group = vg.name
        mod.vertex_group_factor = factor
    bpy.ops.object.modifier_apply(modifier=mod.name)
    for vg in list(o.vertex_groups):
        o.vertex_groups.remove(vg)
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


def _disc(cx, cz, rx, rz, seg=12, tilt=0.0):
    """椭圆片：中心一个点 + 一圈。返回 (点, 三角形)。tilt = 绕正面法线转的角度（度）。"""
    pts = [(cx, cz)]
    ca, sa = math.cos(math.radians(tilt)), math.sin(math.radians(tilt))
    for i in range(seg):
        a = 2 * math.pi * i / seg
        x, z = rx * math.cos(a), rz * math.sin(a)
        pts.append((cx + x * ca - z * sa, cz + x * sa + z * ca))
    return pts, [(0, 1 + i, 1 + (i + 1) % seg) for i in range(seg)]


def _arc(cx, cz, half, sag, thick, seg=6):
    """一道向下弯的弧（微笑的嘴）：两端细、中间粗的带子。"""
    up, lo = [], []
    for i in range(seg + 1):
        u = -1 + 2 * i / seg
        z = cz - sag * (1 - u * u)
        th = thick * (0.45 + 0.55 * (1 - u * u)) / 2
        up.append((cx + u * half, z + th))
        lo.append((cx + u * half, z - th))
    m = seg + 1
    tris = []
    for i in range(seg):
        tris += [(i, m + i, m + i + 1), (i, m + i + 1, i + 1)]
    return up + lo, tris


def _face_patches(b):
    """脸上的小片（正面看的 (x, z) 轮廓）：[(区域, 点, 三角形, 离皮肤多高)]。两只竖椭圆的眼睛、各一点高光、一张小嘴、两团腮红。"""
    h, chin = b.h, b.chin
    ex, ez, erx, erz = b.eye()
    out = []
    for sx in (-1, 1):
        out.append(("ink", *_disc(sx * ex, ez, erx, erz, seg=12), FACE_LIFT))
        out.append(("shine", *_disc(sx * ex - 0.015 * h, ez + 0.032 * h, 0.019 * h, 0.022 * h, seg=8), FACE_LIFT * 2))
        out.append(("blush", *_disc(sx * 0.30 * h, chin + 0.285 * h, 0.07 * h, 0.04 * h, seg=10, tilt=sx * 8), FACE_LIFT))
    out.append(("ink", *_arc(0.0, chin + 0.262 * h, 0.036 * h, 0.014 * h, 0.014 * h), FACE_LIFT))
    return out


def build_mesh(b):
    """身体的网格数据（还不是 Blender 对象）：位置、三角形、每个面的区域、每个顶点的法线和权重、哪些面是硬边的台阶。"""
    s = b.s
    reach = s["shoulder"][0] + (s["hand_at"] + s["hand_r"][0]) * math.sin(math.radians(s["arm_angle"])) + 0.08
    cell = 0.0065
    # 取样格相对身体转一个角度（在转过的坐标系里取面，再转回来）：腿是竖直的，格子也是竖直的话，腿上的顶点正好排成一列一列，
    # 沿腿方向并边的曲面误差恰好是 0，减面时总是先并这个方向，腿上剩下一批十几厘米长的竖条
    grid = sdf.rot_xyz(11.0, 17.0, 0.0)
    corners = np.array([[sx * reach, sy * 0.4, z] for sx in (-1, 1) for sy in (-1, 1) for z in (-0.03, HEIGHT + 0.04)]) @ grid   # 行向量 @ grid = 转到格子的坐标系
    verts, quads = sdf.surface_nets(lambda q: b.solid((q.astype(np.float64) @ grid.T).astype(np.float32)), corners.min(axis=0) - 0.02, corners.max(axis=0) + 0.02, cell)
    verts = verts @ grid.T
    o = _mesh_from(verts, quads, "body")
    keep = b.importance(verts.astype(np.float32))
    _decimate(o, s["tris"], keep, factor=float(s.get("keep_factor", 0.0)))

    bm = bmesh.new()
    bm.from_mesh(o.data)
    bpy.data.objects.remove(o)
    if os.environ.get("AVATAR_DEBUG"):
        bm.verts.ensure_lookup_table()
        vv = np.array([v.co for v in bm.verts], np.float32)
        kk = b.importance(vv)
        ee = np.array([[e.verts[0].index, e.verts[1].index] for e in bm.edges])
        ln = np.linalg.norm(vv[ee[:, 0]] - vv[ee[:, 1]], axis=1)
        km = (kk[ee[:, 0]] + kk[ee[:, 1]]) / 2
        zmid = (vv[ee[:, 0], 2] + vv[ee[:, 1], 2]) / 2
        for lo, hi in ((0.0, 0.2), (0.2, 0.4), (0.4, 0.6), (0.6, 0.8), (0.8, 1.0)):
            m = (km >= lo) & (km < hi + 1e-9)
            if m.any():
                print(f"  DECIMATED keep {lo:.1f}-{hi:.1f}: {int(m.sum())} edges, mean {ln[m].mean() * 100:.1f} cm, p90 {np.percentile(ln[m], 90) * 100:.1f}, max {ln[m].max() * 100:.1f}")
        legs = (zmid > 0.12) & (zmid < 0.42)
        for i in np.argsort(-ln)[:5]:
            print("  LONG", round(float(ln[i]) * 100, 1), [round(float(x), 3) for x in vv[ee[i, 0]]], [round(float(x), 3) for x in vv[ee[i, 1]]])
        print(f"  DECIMATED legs: {int(legs.sum())} edges, mean {ln[legs].mean() * 100:.1f}, p90 {np.percentile(ln[legs], 90) * 100:.1f}, max {ln[legs].max() * 100:.1f}; keep there min {kk[(vv[:, 2] > 0.12) & (vv[:, 2] < 0.42)].min():.2f}")
    bm.faces.ensure_lookup_table()
    base_tris = len(bm.faces)
    # 衣服的分界各切一刀（面不跨分界）。选面只按"属于哪一组"（面心），不按离分界多远：减面后的三角形可以很长，按面心的距离选会漏掉跨过分界的长面
    _cut_iso(bm, b.collar_depth, b.group(_centres(bm)) <= 1, 0.0)
    _cut(bm, (0, 0, s["hem"]), (0, 0, 1), b.group(_centres(bm)) == 1)
    _cut(bm, (0, 0, s["cuff"]), (0, 0, 1), b.group(_centres(bm)) == 1)
    for gi, sx in ((2, -1), (3, 1)):
        d = b.arm_dir[sx]
        _cut(bm, b.sh[sx] + d * s["sleeve"], -d, b.group(_centres(bm)) == gi)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bmesh.ops.dissolve_degenerate(bm, dist=1e-4, edges=bm.edges)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    bm.verts.index_update()
    cut_tris = len(bm.faces)

    base = np.array([v.co for v in bm.verts], np.float64)      # 落在等值面上的位置（外推衣服之前）：法线、权重、分区都按它算
    p32 = base.astype(np.float32)
    freg = b.region(_centres(bm))
    ftris = np.array([[v.index for v in f.verts] for f in bm.faces])
    head_pts = base[b.group(p32) == 0]
    b.head_span = (float(head_pts[:, 2].min()), float(head_pts[:, 2].max()))
    b.head_width = float(head_pts[:, 0].max() - head_pts[:, 0].min())
    grad = sdf.gradient(b.open, p32).astype(np.float64)
    # 每个顶点按它挨着的区域各有一份：同一个位置上，上衣的那一份外推一个上衣的厚度，皮肤的那一份不动——分界上的顶点就此分成里外两圈，
    # 两圈之间补一圈竖着的窄面（台阶 = 布的断面，硬边），颜色也就不会在分界上插值
    thick = [b.cloth(p32, r) for r in range(4)]
    copy = {}
    pos, rest, nrm = [], [], []

    def vert(i, r):
        k = (int(i), int(r))
        if k not in copy:
            copy[k] = len(pos)
            pos.append(base[i] + grad[i] * thick[r][i])
            rest.append(base[i])
            nrm.append(grad[i])
        return copy[k]
    tris = [[vert(i, r) for i in t] for t, r in zip(ftris, freg)]
    reg = [int(r) for r in freg]
    wall = [bool(all(base[i, 2] < 1e-4 for i in t)) for t in ftris]   # 鞋底的平面也是硬边
    edge_faces = {}
    for fi, t in enumerate(ftris):
        for a, c in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0])):
            edge_faces.setdefault((min(a, c), max(a, c)), []).append(fi)
    centre = base[ftris].mean(axis=1)
    for (a, c), fs in edge_faces.items():
        if len(fs) != 2 or freg[fs[0]] == freg[fs[1]]:
            continue
        hi, lo = (fs[0], fs[1]) if (thick[freg[fs[0]]][a] + thick[freg[fs[0]]][c]) >= (thick[freg[fs[1]]][a] + thick[freg[fs[1]]][c]) else (fs[1], fs[0])
        rh, rl = freg[hi], freg[lo]
        if max(abs(thick[rh][a] - thick[rl][a]), abs(thick[rh][c] - thick[rl][c])) < 1e-5:
            continue                                               # 两边一样厚（都贴着皮肤）：没有台阶
        quad = [vert(a, rh), vert(c, rh), vert(c, rl), vert(a, rl)]
        fn = np.cross(pos[quad[1]] - pos[quad[0]], pos[quad[3]] - pos[quad[0]])
        if fn @ (centre[lo] - centre[hi]) < 0:                     # 台阶面朝薄的那一侧
            quad = quad[::-1]
        for t in ((quad[0], quad[1], quad[2]), (quad[0], quad[2], quad[3])):
            tris.append(list(t))
            reg.append(int(rh))
            wall.append(True)
    body_tris = len(tris)
    n_body_verts = len(pos)

    # 脸：每个轮廓点从正前方投到头的网格上，小片的顶点 = 落点 + 法线 × lift（只有朝外的一面：背面在头里，看不见）
    bvh = BVHTree.FromBMesh(bm)
    for name, pts, ptris, lift in _face_patches(b):
        hits = []
        for x, z in pts:
            loc, _, _, _ = bvh.ray_cast(Vector((x, -2.0, z)), Vector((0, 1, 0)))
            if loc is None:
                raise RuntimeError(f"face patch point ({x:.3f}, {z:.3f}) misses the head")
            hits.append(np.array(loc))
        hn = sdf.gradient(b.head, np.array(hits, np.float32)).astype(np.float64)
        first = len(pos)
        for hp, nn in zip(hits, hn):
            pos.append(hp + nn * lift)
            rest.append(hp)
            nrm.append(nn)
        for a, c, d in ptris:
            tri = [first + a, first + c, first + d]
            fn = np.cross(pos[tri[1]] - pos[tri[0]], pos[tri[2]] - pos[tri[0]])
            if fn @ hn[a] < 0:
                tri = [tri[0], tri[2], tri[1]]
            tris.append(tri)
            reg.append(REGIONS.index(name))
            wall.append(False)
    bm.free()
    rest = np.array(rest)
    w = b.weights(rest.astype(np.float32))
    w[n_body_verts:] = 0.0
    w[n_body_verts:, BONE_INDEX["head"]] = 1.0                    # 脸上的小片 100 % 跟头
    data = dict(pos=np.array(pos), tris=np.array(tris), region=np.array(reg), normal=np.array(nrm), weight=_top4(w), wall=np.array(wall), rest=rest, n_body=n_body_verts)
    print(f"avatar: decimated {base_tris}, +cloth cuts {cut_tris - base_tris}, +steps {body_tris - cut_tris}, +face {len(tris) - body_tris} = {len(tris)} triangles; {len(pos)} vertices")
    # 各处的平均边长（厘米）：关节过渡带里要有几排顶点，弯的时候靠它们
    ea, eb = base[ftris], base[np.roll(ftris, -1, axis=1)]
    elen = np.linalg.norm(ea - eb, axis=2).mean(axis=1)
    c32 = centre.astype(np.float32)
    zones = {"head": b.head(c32) < 0.005, "torso": (b.core(c32) < 0.005) & (b.arm(c32, 1) > 0.03) & (b.arm(c32, -1) > 0.03)}
    for sx, tag in SIDE.items():
        zones["elbow" + tag] = (np.abs(b.arm_s(c32, sx) - s["elbow_at"]) < 0.035) & (b.arm(c32, sx) < 0.01)
        zones["knee" + tag] = (np.abs(b.leg_s(c32, sx) - b.thigh_len) < 0.035) & (b.leg(c32, sx) < 0.01)
        zones["hand" + tag] = (b.arm_s(c32, sx) > s["arm_len"]) & (b.arm(c32, sx) < 0.01)
    el3 = np.linalg.norm(ea - eb, axis=2)
    aspect = el3.max(axis=1) / np.maximum(el3.min(axis=1), 1e-6)
    print("  mean edge (cm) / triangles / median aspect:", ", ".join(f"{k} {elen[v].mean() * 100:.1f} / {int(v.sum())} / {np.median(aspect[v]):.1f}" for k, v in zones.items()))
    return data


# ───────────── 姿势：线性混合蒙皮（numpy）和五个弯曲姿势 ─────────────

def _rot(axis, deg):
    """绕 axis（Blender 世界轴）转 deg 度的 3×3 矩阵。"""
    return np.array(Matrix.Rotation(math.radians(deg), 3, Vector(axis)))


def _arc_rot(a, c):
    """把方向 a 转到方向 c 的最短弧旋转。"""
    a, c = _unit(a), _unit(c)
    ax = np.cross(a, c)
    sn = np.linalg.norm(ax)
    if sn < 1e-9:
        return np.eye(3)
    return np.array(Matrix.Rotation(math.atan2(sn, float(a @ c)), 3, Vector(ax / sn)))


def pose_globals(joints, pose):
    """pose = {"rot": {骨: 3×3（在父骨的坐标系里、按绑定姿势的世界轴表示的旋转）}, "hips": 根骨的平移}。
    返回每根骨的 (全局旋转 G, 关节的位置 P)：顶点 v 跟着这根骨走到 P + G (v - 绑定姿势的关节)。"""
    g, pos = {}, {}
    for name, parent in BONES:
        d = pose.get("rot", {}).get(name, np.eye(3))
        if parent is None:
            g[name] = d
            pos[name] = joints[name] + np.asarray(pose.get("hips", (0, 0, 0)), float)
        else:
            g[name] = g[parent] @ d
            pos[name] = pos[parent] + g[parent] @ (joints[name] - joints[parent])
    return g, pos


def skin(data, joints, pose):
    """线性混合蒙皮后的顶点位置和法线。"""
    g, pos = pose_globals(joints, pose)
    out = np.zeros_like(data["pos"])
    nrm = np.zeros_like(data["normal"])
    for name, i in BONE_INDEX.items():
        wi = data["weight"][:, i:i + 1]
        if not wi.any():
            continue
        out += wi * (pos[name] + (data["pos"] - joints[name]) @ g[name].T)
        nrm += wi * (data["normal"] @ g[name].T)
    return out, nrm / np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-9)


def arm_ik(b, joints, pose, sx, wrist, pole):
    """两段骨的解析 IK：让 sx 一侧的手腕到 wrist（世界坐标；够不着就伸到最远），手肘朝 pole 的方向拐。把上臂和前臂的旋转写进 pose。"""
    tag = SIDE[sx]
    g, pos = pose_globals(joints, pose)
    gp = g["chest"]
    sh = pos["upperArm" + tag]
    la = float(np.linalg.norm(joints["foreArm" + tag] - joints["upperArm" + tag]))
    lb = float(np.linalg.norm(joints["hand" + tag] - joints["foreArm" + tag]))
    v = np.asarray(wrist, float) - sh
    dist = float(np.clip(np.linalg.norm(v), abs(la - lb) + 1e-4, la + lb - 1e-4))
    u = _unit(v)
    pp = np.asarray(pole, float)
    pp = _unit(pp - (pp @ u) * u)
    ca = (la * la + dist * dist - lb * lb) / (2 * la * dist)
    elbow = sh + la * (ca * u + math.sqrt(max(0.0, 1 - ca * ca)) * pp)
    target = sh + dist * u
    d0 = b.arm_dir[sx]
    g_upper = _arc_rot(gp @ d0, elbow - sh) @ gp
    g_fore = _arc_rot(g_upper @ d0, target - elbow) @ g_upper
    pose.setdefault("rot", {})["upperArm" + tag] = gp.T @ g_upper
    pose["rot"]["foreArm" + tag] = g_upper.T @ g_fore
    return target


def bend_poses(b, data, joints):
    """计划 A4 的五个弯曲姿势。前 = -Y，上 = +Z；绕 X 轴转正角 = 低头 / 向后踢，负角 = 向前抬。"""
    X, Y = (1, 0, 0), (0, 1, 0)
    mouth = np.array(b.mouth)
    poses = {}

    # 坐姿：髋、膝各 90°，髋部落在 0.40 的座面上；两只前臂搭在 0.66 高的桌面上（手腕在桌面上方一个前臂的半径）
    sit = {"rot": {}}
    for tag in ("L", "R"):
        sit["rot"]["thigh" + tag] = _rot(X, -90)
        sit["rot"]["shin" + tag] = _rot(X, 90)
    low = skin(data, joints, sit)[0]
    under = low[(np.abs(low[:, 0]) < 0.16) & (low[:, 1] > -0.10) & (low[:, 1] < 0.02)][:, 2].min()   # 坐骨下面那一段大腿的底
    sit["hips"] = (0.0, 0.0, SEAT - float(under))
    b.seat_drop = float(joints["hips"][2] - under)        # 坐下时髋关节比座面高多少
    for sx in (-1, 1):
        arm_ik(b, joints, sit, sx, (sx * 0.125, -0.25, TABLE + b.s["arm_r"][2] + 0.008), (sx * 0.9, 0.25, -1.0))
    poses["sit"] = sit

    poses["bow"] = {"rot": {"neck": _rot(X, 10), "head": _rot(X, 20)}}

    # 右手举到嘴边：手心（离手腕约一个手的半长）在嘴前下方
    drink = {"rot": {}}
    palm = mouth + np.array([-0.015, -0.055, -0.03])
    wrist = palm + np.array([-0.03, -0.01, -0.06])
    for _ in range(6):   # 手心跟着前臂的方向走：迭代几次，让"手腕 + 前臂方向 × 手心到手腕的距离"落在嘴前
        arm_ik(b, joints, drink, -1, wrist, (-0.75, 0.05, -1.0))
        g, _ = pose_globals(joints, drink)
        wrist = palm - (g["foreArmR"] @ b.arm_dir[-1]) * (b.s["hand_at"] - b.s["arm_len"])
    poses["drink"] = drink

    # 手臂垂到身侧
    down = b.s["arm_angle"] - 22   # 垂到离竖直 22°：再往里手就插进大腿了（胯和肩一样宽）
    poses["armsDown"] = {"rot": {"upperArmL": _rot(Y, down), "upperArmR": _rot(Y, -down)}}

    # 走路的跨步：左腿在前（髋 -30°）、右腿在后（髋 +30°、膝 40°），手臂反着摆
    flex = {sx: _unit(np.cross(b.arm_dir[sx], (0, -1, 0))) for sx in (-1, 1)}
    poses["stride"] = {"rot": {
        "thighL": _rot(X, -30), "shinL": _rot(X, 8), "footL": _rot(X, -10),
        "thighR": _rot(X, 30), "shinR": _rot(X, 40), "footR": _rot(X, 12),
        "upperArmR": _rot(X, -26) @ _rot(Y, -(down - 2)), "foreArmR": _rot(flex[-1], 28),
        "upperArmL": _rot(X, 24) @ _rot(Y, down - 2), "foreArmL": _rot(flex[1], 12),
    }}
    return poses


def bend_report(b, data, joints, poses):
    """每个姿势的自查读数（不靠看图的那部分）：翻面的三角形、下巴插进胸口多深、手离嘴多远、垂下的手臂插进身体多深、坐姿的肩 / 肘高。"""
    out = {}
    tris = data["tris"][: None]
    body = tris[data["region"] < 4]
    rest_n = np.cross(data["pos"][body[:, 1]] - data["pos"][body[:, 0]], data["pos"][body[:, 2]] - data["pos"][body[:, 0]])
    w = data["weight"]
    for name, pose in poses.items():
        p, n = skin(data, joints, pose)
        fn = np.cross(p[body[:, 1]] - p[body[:, 0]], p[body[:, 2]] - p[body[:, 0]])
        avg = n[body].mean(axis=1)
        area0 = np.linalg.norm(rest_n, axis=1)
        area = np.linalg.norm(fn, axis=1)
        flipped = int((((fn * avg).sum(axis=1) < 0) & (area0 > 2e-5) & ~data["wall"][data["region"] < 4]).sum())
        ratio = np.where(area0 > 2e-5, area / np.maximum(area0, 1e-9), 1.0)
        r = {"flipped": flipped, "maxStretch": round(float(ratio.max()), 2)}
        if os.environ.get("AVATAR_DEBUG"):
            bad = ((fn * avg).sum(axis=1) < 0) & (area0 > 2e-5) & ~data["wall"][data["region"] < 4]
            near = {}
            for i in np.nonzero(bad)[0]:
                c = data["pos"][body[i]].mean(axis=0)
                k = min(joints, key=lambda j: float(np.linalg.norm(joints[j] - c)))
                near[k] = near.get(k, 0) + 1
            print("  FLIPPED", name, near)
            for i in np.argsort(-ratio)[:4]:
                names = [f"{BONES[k][0]}:{w[v, k]:.2f}" for v in body[i] for k in np.nonzero(w[v])[0]]
                print("  STRETCH", name, round(float(ratio[i]), 1), [round(float(c), 3) for c in data["pos"][body[i]].mean(axis=0)], " ".join(names))
        p32 = p.astype(np.float32)
        if name == "bow":
            sel = w[:, BONE_INDEX["head"]] > 0.85
            r["chinIntoChest"] = round(float(max(0.0, -(b.core(p32[sel]) - T_TOP).min())), 4)
            r["chinToChestGap"] = round(float((b.core(p32[sel]) - T_TOP).min()), 4)
        if name == "drink":
            sel = w[:, BONE_INDEX["handR"]] > 0.6
            r["handToMouth"] = round(float(np.linalg.norm(p[sel] - np.array(b.mouth), axis=1).min()), 4)
            r["handIntoHead"] = round(float(max(0.0, -b.head(p32[sel]).min())), 4)
        if name == "armsDown":
            sel = (w[:, [BONE_INDEX[k] for k in ("foreArmL", "foreArmR", "handL", "handR")]].sum(axis=1) > 0.9)
            depth = np.minimum(b.core(p32[sel]) - T_TOP, np.minimum(b.leg(p32[sel], 1), b.leg(p32[sel], -1)) - T_BOTTOM)
            r["armIntoBody"] = round(float(max(0.0, -depth.min())), 4)
            r["handToThighGap"] = round(float(depth.min()), 4)
        if name == "sit":
            _, pos = pose_globals(joints, pose)
            r["shoulderY"] = round(float(pos["upperArmL"][2]), 4)
            r["elbowY"] = round(float(pos["foreArmL"][2]), 4)
            r["wristY"] = round(float(pos["handL"][2]), 4)
            r["footClear"] = round(float(p[:, 2].min()), 4)
        out[name] = r
    return out


# ───────────── Blender 对象：网格、骨架、姿势 ─────────────

def _linear(c):
    return [kit._srgb_to_linear(v) for v in c]


def make_object(data, joints):
    """网格对象 avatar_body（一个材质、顶点色 Color = 区域编码、Preview = 预览用的默认配色、自定义法线、每根骨一个顶点组）
    和骨架对象 avatar。返回 (骨架, 网格)。"""
    mesh = bpy.data.meshes.new("avatar_body")
    mesh.from_pydata(data["pos"].tolist(), [], data["tris"].tolist())
    mesh.update()
    mat = bpy.data.materials.new("avatar.body")
    mesh.materials.append(mat)
    for poly in mesh.polygons:
        poly.use_smooth = True
    normals = []
    for poly in mesh.polygons:
        flat = bool(data["wall"][poly.index])
        for vi in poly.vertices:
            normals.append(tuple(poly.normal) if flat else tuple(data["normal"][vi]))
    mesh.normals_split_custom_set(normals)
    code = mesh.color_attributes.new("Color", "FLOAT_COLOR", "CORNER")
    view = mesh.color_attributes.new("Preview", "FLOAT_COLOR", "CORNER")
    lit = [_linear(kit.PALETTE["slots"][REGION_SLOT[r]]["lit"]) for r in REGIONS]
    for poly in mesh.polygons:
        r = int(data["region"][poly.index])
        for li in poly.loop_indices:
            code.data[li].color = ((r + 0.5) / 8.0, 0.0, 0.0, 1.0)
            view.data[li].color = (*lit[r], 1.0)
    mesh.update()
    body = bpy.data.objects.new("avatar_body", mesh)
    bpy.context.collection.objects.link(body)
    for name, i in BONE_INDEX.items():
        vg = body.vertex_groups.new(name=name)
        col = data["weight"][:, i]
        for vi in np.nonzero(col)[0]:
            vg.add([int(vi)], float(col[vi]), "REPLACE")

    # 骨架：每根骨都竖直朝上（Blender +Z）、骨的 Z 轴朝 -Y——这样骨的局部坐标轴 = (X, Z, -Y)，正好是 glTF 的 (X, Y, Z)：
    # 导出后每个关节的静止旋转都是单位旋转，骨的局部四元数在 Blender 的 pose bone 和 three.js 的 bone.quaternion 里是同一组数
    arm = bpy.data.armatures.new("avatar")
    rig = bpy.data.objects.new("avatar", arm)
    bpy.context.collection.objects.link(rig)
    kit._select_only(rig)
    rig.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    for name, parent in BONES:
        eb = arm.edit_bones.new(name)
        eb.head = Vector(joints[name])
        eb.tail = Vector(joints[name]) + Vector((0, 0, 0.05))
        eb.align_roll(Vector((0, -1, 0)))
        if parent:
            eb.parent = arm.edit_bones[parent]
            eb.use_connect = False
    bpy.ops.object.mode_set(mode="OBJECT")
    for bone in arm.bones:
        m = bone.matrix_local.to_3x3()
        want = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0)))
        if max(abs(m[i][j] - want[i][j]) for i in range(3) for j in range(3)) > 1e-6:
            raise RuntimeError(f"bone {bone.name}: rest axes are not (X, Z, -Y): {m}")
    body.parent = rig
    mod = body.modifiers.new("rig", "ARMATURE")
    mod.object = rig
    return rig, body


def _local_quat(d):
    """父骨坐标系里的旋转（Blender 世界轴的 3×3）→ 骨的局部四元数 (x, y, z, w)（= glTF / three.js 的坐标：(x, y, z) ← (x, z, -y)）。"""
    q = Matrix(d.tolist()).to_quaternion()
    return [q.x, q.z, -q.y, q.w]


def set_pose(rig, pose):
    for pb in rig.pose.bones:
        pb.rotation_mode = "QUATERNION"
        x, y, z, w = _local_quat(pose.get("rot", {}).get(pb.name, np.eye(3))) if pose else (0, 0, 0, 1)
        pb.rotation_quaternion = (w, x, y, z)
        pb.location = (0, 0, 0)
    if pose and "hips" in pose:
        hx, hy, hz = pose["hips"]
        rig.pose.bones["hips"].location = (hx, hz, -hy)   # 骨的局部轴 = (X, Z, -Y)
    bpy.context.view_layer.update()


def posed_positions(body):
    deps = bpy.context.evaluated_depsgraph_get()
    ev = body.evaluated_get(deps)
    mesh = ev.to_mesh()
    out = np.array([v.co for v in mesh.vertices])
    ev.to_mesh_clear()
    return out


def _gltf(v):
    """Blender (x, y, z) → glTF (x, z, -y)。"""
    return [round(float(v[0]), 5), round(float(v[2]), 5), round(float(-v[1]), 5)]


# ───────────── 动作片段（批次 B）：取样、写关键帧、自查 ─────────────

class _Tools:
    """递给 clips.Animator 的工具箱。"""
    BONES, BONE_INDEX, SIDE = BONES, BONE_INDEX, SIDE
    SEAT, TABLE, TABLE_EDGE = SEAT, TABLE, TABLE_EDGE
    pose_globals = staticmethod(pose_globals)
    skin = staticmethod(skin)
    arc_rot = staticmethod(_arc_rot)

    def __init__(self, b, data, joints):
        self.b, self.data, self.joints = b, data, joints


def _quat(d):
    """3×3 → 骨的局部四元数 (w, x, y, z)，Blender pose bone 的写法（局部轴 = (X, Z, -Y)）。"""
    x, y, z, w = _local_quat(d)
    return np.array([w, x, y, z])


def walk_report(anim):
    """走路的自查（不靠看图）：支撑相里前脚掌着地点相对身体的速度、离地高度。直接算姿势函数（不经过关键帧插值；插值后的读数在 src/avatar/clips.test.ts）。"""
    W = clips.WALK
    T, s = W["period"], W["stance"]
    out = {}
    for sx, off in ((1, 0.0), (-1, 0.5)):
        ts = np.linspace(off * T + 1e-4, (off + s) * T - 1e-4, 25)
        pts = np.array([anim.walk_ball(anim.pose("walk", float(t % T)), sx) for t in ts])
        v = (pts[1:, 1] - pts[:-1, 1]) / (ts[1:] - ts[:-1])         # 着地点相对身体向后（+Y）走的速度
        out[SIDE[sx]] = {"speedMin": round(float(v.min()), 4), "speedMax": round(float(v.max()), 4), "heightMax": round(float(np.abs(pts[:, 2]).max()), 5), "sideDrift": round(float(np.ptp(pts[:, 0])), 5)}
    return out


def make_actions(rig, anim):
    """每个片段一个 Action（关键帧线性插值：骨的旋转 + 根骨的平移；一个片段里不动的骨只留首尾两个关键帧），各推到自己的一条 NLA 轨上。
    返回 (清单里的 clips, 清单里的 motion, 问题列表)。清单里每个片段带三个时刻的姿势和关节位置（numpy 算的）：
    Blender 这边用 frame_set 核对一遍（关键帧写对了），three.js 那边的测试再核对一遍（导出对了）。"""
    sc = bpy.context.scene
    sc.render.fps = clips.KEY_FPS
    sc.render.fps_base = 1.0
    rig.animation_data_create()
    info, issues = {}, []
    joints = anim.j
    eye = np.eye(3)
    for name, (dur, loop, step, only) in clips.CLIPS.items():
        keys = anim.keys(name)
        n = len(keys) - 1
        bones = list(only) if only else [bn for bn, _ in BONES]
        act = bpy.data.actions.new(name)
        rig.animation_data.action = act
        set_pose(rig, None)
        animated = 0
        for bone in bones:
            pb = rig.pose.bones[bone]
            qs = []
            for _, _, pose in keys:
                q = _quat(pose.get("rot", {}).get(bone, eye))
                if qs and float(q @ qs[-1]) < 0:
                    q = -q                                          # 相邻两个关键帧的四元数取同一半球
                qs.append(q)
            if loop:
                qs[-1] = qs[0]
            static = max(float(np.abs(q - qs[0]).max()) for q in qs) < 1e-6
            animated += 0 if static else 1
            for i in ((0, n) if static else range(n + 1)):
                pb.rotation_quaternion = tuple(float(v) for v in (qs[0] if static else qs[i]))
                pb.keyframe_insert("rotation_quaternion", frame=keys[i][0])
        if "hips" in bones:
            pb = rig.pose.bones["hips"]
            hs = [np.asarray(pose.get("hips", (0, 0, 0)), float) for _, _, pose in keys]
            static = max(float(np.abs(h - hs[0]).max()) for h in hs) < 1e-7
            for i in ((0, n) if static else range(n + 1)):
                hx, hy, hz = hs[0] if static else hs[i]
                pb.location = (hx, hz, -hy)                         # 骨的局部轴 = (X, Z, -Y)
                pb.keyframe_insert("location", frame=keys[i][0])
        # 关键帧一律线性插值（缺省是贝塞尔：导出器会写成 CUBICSPLINE，每个关键帧多带两条切线，文件大两倍，运行时的曲线也不是这里取样的那条）
        curves = [fc for layer in act.layers for strip in layer.strips for bag in strip.channelbags for fc in bag.fcurves]
        if not curves:
            issues.append(f"clip {name}: the action has no F-curves")
        for fc in curves:
            for kp in fc.keyframe_points:
                kp.interpolation = "LINEAR"
            fc.update()
        # 取样时刻：首帧、代表帧（clips.STILL）所在的关键帧、三分之二处的关键帧
        picks = sorted({0, min(n, round(clips.STILL[name] * clips.KEY_FPS / step)), (2 * n) // 3})
        samples = []
        for i in picks:
            frame, t, pose = keys[i]
            _, jp = pose_globals(joints, pose)
            if only is None:
                sc.frame_set(frame)
                bpy.context.view_layer.update()
                err = max(float(np.linalg.norm(np.array(rig.pose.bones[bn].head) - jp[bn])) for bn in bones)
                if err > 2e-4:
                    issues.append(f"clip {name} at frame {frame}: Blender's evaluated action and the numpy pose differ by {err * 1000:.2f} mm")
            samples.append({
                "t": round(t, 6), "hips": _gltf(pose.get("hips", (0, 0, 0))),
                "rot": {bn: [round(v, 6) for v in _local_quat(pose.get("rot", {}).get(bn, eye))] for bn in bones},
                "joints": {bn: _gltf(jp[bn]) for bn, _ in BONES} if only is None else None,
            })
        info[name] = {"duration": dur, "loop": loop, "keys": n + 1, "keyStep": round(step / clips.KEY_FPS, 6), "still": clips.STILL[name], "bones": bones if only else None, "animatedBones": animated, "samples": samples}
        if loop:
            a, z = keys[0][2], keys[-1][2]
            gap = max(float(np.abs(a["rot"].get(bn, eye) - z["rot"].get(bn, eye)).max()) for bn in bones)
            if gap > 1e-9:
                issues.append(f"clip {name}: the loop does not close ({gap})")
        track = rig.animation_data.nla_tracks.new()
        track.name = name
        strip = track.strips.new(name, 0, act)
        strip.name = name
        if hasattr(strip, "action_slot") and strip.action_slot is None and len(act.slots):
            strip.action_slot = act.slots[0]
        rig.animation_data.action = None
        print(f"clip {name}: {dur} s, {n + 1} keys every {step}/{clips.KEY_FPS} s, {animated} of {len(bones)} bones animated")

    # sit 的末帧 = sitIdle 的首帧；stand 的首帧 = sitIdle 的首帧、末帧 = idle 的首帧（片段之间接得上，不只靠交叉淡入）
    def same(pa, pb, what):
        gap = max(float(np.abs(pa["rot"].get(bn, eye) - pb["rot"].get(bn, eye)).max()) for bn, _ in BONES)
        gap = max(gap, float(np.abs(np.asarray(pa.get("hips", (0, 0, 0))) - np.asarray(pb.get("hips", (0, 0, 0)))).max()))
        if gap > 1e-6:
            issues.append(f"clips do not join: {what} ({gap:.5f})")
    same(anim.pose("sit", clips.CLIPS["sit"][0]), anim.pose("sitIdle", 0.0), "end of sit vs start of sitIdle")
    same(anim.pose("stand", 0.0), anim.pose("sitIdle", 0.0), "start of stand vs start of sitIdle")
    same(anim.pose("stand", clips.CLIPS["stand"][0]), anim.pose("idle", 0.0), "end of stand vs start of idle")
    same(anim.pose("sit", 0.0), anim.pose("idle", 0.0), "start of sit vs start of idle")
    walk = walk_report(anim)
    W = clips.WALK
    for side, r in walk.items():
        print(f"walk {side}: stance ball speed {r['speedMin']:.3f} .. {r['speedMax']:.3f} m/s (design {W['speed']}), off the floor by at most {r['heightMax'] * 1000:.2f} mm, sideways drift {r['sideDrift'] * 1000:.2f} mm")
        if abs(r["speedMin"] - W["speed"]) > 0.02 or abs(r["speedMax"] - W["speed"]) > 0.02 or r["heightMax"] > 0.001:
            issues.append(f"walk {side}: the stance foot slides ({r})")
    set_pose(rig, None)
    sc.frame_set(0)
    meta = {
        "keyFps": clips.KEY_FPS, "seat": SEAT, "tableEdge": TABLE_EDGE, "table": TABLE,
        "walk": {"speed": W["speed"], "period": W["period"], "stance": W["stance"], "stride": round(W["speed"] * W["stance"] * W["period"], 4), "ball": [0.0, round(-anim.ankle_h, 5), W["ball"]], "check": walk},
        "recline": {k: {"lean": v["lean"], "hips": _gltf(anim.pose(k, 0.0)["hips"])} for k, v in clips.RECLINE.items()},
    }
    return info, meta, issues


# ───────────── 量取与清单 ─────────────

def measure(b, data, joints):
    s = b.s
    pos, reg = data["pos"], data["region"]
    tris = data["tris"]
    vreg = np.zeros(len(pos), int)
    for r in range(len(REGIONS)):
        vreg[np.unique(tris[reg == r])] = r
    bm = bmesh.new()
    for v in pos:
        bm.verts.new(Vector(v))
    bm.verts.ensure_lookup_table()
    for t in tris:
        try:
            bm.faces.new([bm.verts[int(i)] for i in t])
        except ValueError:
            pass
    bvh = BVHTree.FromBMesh(bm)
    # 裆高：x = 0 的竖直面里，从地面往上打到的最低点
    crotch = min(float(bvh.ray_cast(Vector((0, y, -0.05)), Vector((0, 0, 1)))[0].z) for y in np.linspace(-0.06, 0.09, 16))
    # 两腿之间的净距：裆下 2 cm 到脚踝，每个高度上两条腿内侧面之间最窄多少
    gaps = []
    for z in np.linspace(crotch - 0.02, s["ankle"][2] + 0.03, 24):
        row = []
        for y in np.linspace(-0.05, 0.05, 11):
            hit = bvh.ray_cast(Vector((0, y, z)), Vector((1, 0, 0)))[0]
            if hit is not None:
                row.append(2 * float(hit.x))
        gaps.append(min(row))
    bm.free()
    head_pts = pos[: data["n_body"]][b.group(data["rest"][: data["n_body"]].astype(np.float32)) == 0]
    top = pos[np.unique(tris[reg == 1])]
    neck_sel = (np.abs(pos[:, 2] - (s["neck_pivot"][2] + 0.055)) < 0.012) & (data["weight"][:, BONE_INDEX["neck"]] + data["weight"][:, BONE_INDEX["head"]] > 0.6)
    near_axis = np.hypot(head_pts[:, 0], head_pts[:, 1] - s["neck_pivot"][1]) < 0.09
    collar_top = float(top[np.hypot(top[:, 0], top[:, 1]) < 0.13][:, 2].max())
    sh_band = pos[(pos[:, 2] > s["shoulder"][2] - 0.005) & (pos[:, 2] < s["shoulder"][2] + 0.06)]
    hand = pos[data["weight"][:, BONE_INDEX["handL"]] > 0.5]
    tip = float(((hand - joints["handL"]) @ b.arm_dir[1]).max())
    return {
        "headHeight": round(b.head_span[1] - b.head_span[0], 4),
        "headWidth": round(b.head_width, 4),
        "shoulderWidth": round(float(2 * np.abs(sh_band[:, 0]).max()), 4),
        "armLength": round(float(np.linalg.norm(joints["handL"] - joints["upperArmL"])), 4),
        "upperArm": round(float(np.linalg.norm(joints["foreArmL"] - joints["upperArmL"])), 4),
        "handLength": round(tip, 4),
        "legLength": round(float(joints["thighL"][2]), 4),
        "crotchHeight": round(crotch, 4),
        "legGapMin": round(float(min(gaps)), 4),
        "neckWidth": round(float(2 * np.abs(pos[neck_sel][:, 0]).max()), 4),
        "neckHeight": round(float(head_pts[near_axis][:, 2].min()) - collar_top, 4),
        "foreArmRadius": s["arm_r"][2],
        "seatDrop": round(b.seat_drop, 4),
        "mouth": _gltf(b.mouth),
        "footLength": round(float(pos[vreg == 3][:, 1].max() - pos[vreg == 3][:, 1].min()), 4),
    }


# ───────────── 批次 C：发型、配饰、茶杯（lib/wear.py）─────────────

WEAR_POSES = ("write", "recline", "reclineSofa")     # 这几个片段的代表帧里量头发穿进身体 / 家具多深
CUP_TILT = 20.0      # 喝的时候杯子朝脸斜多少度
CUP_RIM = wear.CUP_RIM


def _box_depth(p, lo, hi, tilt=None):
    """点进到盒子里多深（米；不在里面 = 0）。盒子的写法同 _box（预览用的家具替身）。"""
    q = np.asarray(p, float)
    if tilt:
        m = np.array(Matrix.Rotation(math.radians(tilt[0]), 3, "X"))
        q = (q - np.asarray(tilt[1], float)) @ m + np.asarray(tilt[1], float)      # 行向量 @ m = 乘 m 的逆
    lo, hi = np.asarray(lo, float), np.asarray(hi, float)
    d = np.minimum(q - lo, hi - q).min(axis=1)
    return np.maximum(d, 0.0)


def clip_boxes(name):
    """片段预览里的家具替身的盒子（clip_props 里的同一组数）：[(lo, hi, tilt)]。只列头发可能碰到的（靠背、靠枕）。"""
    if name == "recline":
        hinge = 0.06
        return [((-0.3, hinge, 0.28), (0.3, hinge + 0.68, SEAT), (33.0, (0, hinge, SEAT)))]
    if name == "reclineSofa":
        hip = 0.18
        return [((-0.17, 0.022 + hip, SEAT - 0.016), (0.17, 0.26 + hip, SEAT + 0.316), None), ((-0.4, 0.199 + hip, 0.21), (0.4, 0.44 + hip, 0.758), None)]
    return []


def head_matrix(joints, pose):
    """姿势里 head 骨把模型坐标的点带到哪：返回 (G, P)，点 v → P + G (v - 关节)。"""
    g, pos = pose_globals(joints, pose or {})
    return g["head"], pos["head"]


def wear_poke(data, joints, anim, verts):
    """一件挂在头上的东西（点云 verts，模型坐标）在 WEAR_POSES 的代表帧里穿进身体 / 家具替身多深（米）。"""
    out = {}
    body_tris = data["tris"][data["region"] < 4]
    head_w = data["weight"][:, BONE_INDEX["head"]]
    for name in WEAR_POSES:
        pose = anim.pose(name, clips.STILL[name])
        g, p0 = head_matrix(joints, pose)
        v = p0 + (verts - joints["head"]) @ g.T
        posed, _ = skin(data, joints, pose)
        bvh = BVHTree.FromPolygons([Vector(x) for x in posed], body_tris.tolist())
        deep = 0.0
        for q in v:
            loc, nrm, idx, dist = bvh.find_nearest(Vector(q))
            if loc is None or idx is None:
                continue
            if max(head_w[i] for i in body_tris[idx]) > 0.5:
                continue                                               # 头和它自己的头发不算
            if (Vector(q) - loc).dot(nrm) < 0:
                deep = max(deep, float(dist))
        seat = 0.0
        for lo, hi, tilt in clip_boxes(name):
            seat = max(seat, float(_box_depth(v, lo, hi, tilt).max()))
        out[name] = {"body": round(deep, 4), "seat": round(seat, 4)}
    return out


def build_wear(b, data, joints, anim, only=None):
    """发型 ×6（各带"帽下"版）、眼镜、耳机、毛线帽、茶杯：返回 ({节点名: 零件}, 清单里的 wear, 问题列表)。
    only = 只做这几款发型（调造型时用；帽子、配饰照做）。"""
    S = wear.Styler(b, head_fn)
    items, issues = {}, []
    beanie, cap = wear.build_beanie(S)
    glasses, ginfo = wear.build_glasses(S)
    phones, D = wear.build_headphones(S)
    cup = wear.build_cup()
    items["acc_beanie"], items["acc_glasses"], items["acc_headphones"], items["prop_cup"] = beanie, glasses, phones, cup
    for name, parts, limit in (("acc_beanie", beanie, wear.ACC_TRIS), ("acc_glasses", glasses, wear.ACC_TRIS), ("acc_headphones", phones, wear.ACC_TRIS), ("prop_cup", cup, wear.CUP_TRIS)):
        if wear.count(parts) > limit:
            issues.append(f"{name}: {wear.count(parts)} triangles > {limit}")
    beanie_cloud = wear.all_verts(beanie)
    hair_info = []
    fit = {"none": list(wear.headphone_fit(S, D, [])), "beanie": {}, "hair": {}}
    for i, name in enumerate(wear.HAIR_NAMES):
        if only is not None and i not in only:
            continue
        parts = wear.build_hair(S, i)
        under = wear.build_hair(S, i, cap)
        items[f"hair_{i}"] = parts
        items[f"hair_{i}_cap"] = under
        clear = wear.bangs_clear(S, parts)
        cloud = wear.all_verts(parts)
        poke = wear_poke(data, joints, anim, cloud)
        fit["hair"][str(i)] = list(wear.headphone_fit(S, D, [cloud]))
        fit["beanie"][str(i)] = list(wear.headphone_fit(S, D, [wear.all_verts(under), beanie_cloud]))
        hair_info.append({
            "index": i, "name": name, "triangles": wear.count(parts), "capTriangles": wear.count(under),
            "min": _gltf((cloud[:, 0].min(), cloud[:, 1].max(), cloud[:, 2].min())), "max": _gltf((cloud[:, 0].max(), cloud[:, 1].min(), cloud[:, 2].max())),
            "bangsClear": round(clear, 4), "poke": poke,
        })
        print(f"hair {i} {name}: {wear.count(parts)} triangles (under the beanie {wear.count(under)}); bangs {clear * 100:.1f} cm above the eyes; "
              f"z {cloud[:, 2].min():.3f} .. {cloud[:, 2].max():.3f}; poke {poke}; headphones x{fit['hair'][str(i)]}, with beanie x{fit['beanie'][str(i)]}")
        if wear.count(parts) > wear.HAIR_TRIS or wear.count(under) > wear.HAIR_TRIS:
            issues.append(f"hair {i}: {wear.count(parts)} / {wear.count(under)} triangles > {wear.HAIR_TRIS}")
        if clear < wear.BANGS_CLEAR:
            issues.append(f"hair {i}: the fringe is only {clear * 100:.1f} cm above the eyes (need {wear.BANGS_CLEAR * 100:.1f})")
    # 茶杯：drink 的代表帧里杯口在嘴前，杯子朝脸斜 CUP_TILT 度；换算成"相对 handR 骨的关节、在手骨的坐标系里"的位置（杯底中心）
    pose = anim.pose("drink", clips.STILL["drink"])
    g, pos = pose_globals(joints, pose)
    mouth = pos["head"] + g["head"] @ (np.array(b.mouth) - joints["head"])
    tilt = math.radians(CUP_TILT)
    up = np.array([0.0, math.sin(tilt), math.cos(tilt)])
    rim = mouth + g["head"] @ np.array([-0.004, -0.050, 0.004])
    base = rim - up * CUP_RIM
    grip = g["handR"].T @ (base - pos["handR"])
    ex, ez, erx, erz = b.eye()
    info = {
        "regions": list(wear.WEAR_SLOT),
        "hair": hair_info,
        "acc": {
            "glasses": {"triangles": wear.count(glasses), "lens": {k: _gltf(v) for k, v in ginfo["lens"].items()}, "radius": round(ginfo["radius"], 4)},
            "headphones": {"triangles": wear.count(phones), "ear": _gltf(D["ear"]), "x0": round(D["x0"], 4), "z0": round(D["z0"], 4), "cupRadius": wear.HP_CUP_R},
            "beanie": {"triangles": wear.count(beanie)},
        },
        "fit": fit,
        "eye": {"x": round(ex, 5), "y": round(ez, 5), "rx": round(erx, 5), "ry": round(erz, 5), "top": round(ez + erz, 5)},
        "cup": {"triangles": wear.count(cup), "grip": _gltf(grip), "tilt": CUP_TILT, "rim": CUP_RIM, "handAt": _gltf(joints["handR"])},
    }
    for name, parts in items.items():
        if not name.startswith("hair_"):
            print(f"{name}: {wear.count(parts)} triangles")
    return items, info, issues



def build():
    """建网格和骨架，解出弯曲姿势，自查。返回 (骨架, 网格, 清单, 问题列表, 上下文)。"""
    kit.reset()
    b = Body(SPEC)
    data = build_mesh(b)
    joints = b.joints()
    # 嘴的位置：嘴的小片（最后一个 ink 小片）的顶点的中心
    ink = np.unique(data["tris"][data["region"] == REGIONS.index("ink")])
    mouth_pts = data["pos"][ink][np.abs(data["pos"][ink][:, 0]) < 0.04 * b.h * 1.2]
    b.mouth = tuple(float(x) for x in mouth_pts.mean(axis=0))
    poses = bend_poses(b, data, joints)
    report = bend_report(b, data, joints, poses)
    rig, body = make_object(data, joints)
    issues = []

    # 自查 1：绑定姿势下，不是台阶的面的面法线和顶点法线（距离场梯度）差得太多 = 折进去的面
    folded = 0
    tri_n = np.cross(data["pos"][data["tris"][:, 1]] - data["pos"][data["tris"][:, 0]], data["pos"][data["tris"][:, 2]] - data["pos"][data["tris"][:, 0]])
    area = np.linalg.norm(tri_n, axis=1) / 2
    avg = data["normal"][data["tris"]].mean(axis=1)
    cosv = (tri_n * avg).sum(axis=1) / np.maximum(np.linalg.norm(tri_n, axis=1) * np.linalg.norm(avg, axis=1), 1e-12)
    for i in np.nonzero((cosv < 0.5) & (area > 5e-5) & ~data["wall"])[0]:
        folded += 1
        print("FOLD", [round(float(x), 3) for x in data["pos"][data["tris"][i]].mean(axis=0)], round(float(area[i]) * 1e4, 3), "cm2")
    # 自查 1b：没有顶点离身体的等值面超过 2.5 cm（布最厚 1.6 cm；再远就是一根刺）
    off = b.open(data["pos"][: data["n_body"]].astype(np.float32))
    for i in np.nonzero((off > 0.025) | (off < -0.004))[0]:
        issues.append(f"vertex {i} at {[round(float(x), 3) for x in data['pos'][i]]} is {off[i] * 1000:.1f} mm off the surface (rest {[round(float(x), 3) for x in data['rest'][i]]})")
    # 自查 2：每个顶点的权重和为 1、最多 4 根骨
    wsum = data["weight"].sum(axis=1)
    if np.abs(wsum - 1).max() > 1e-6 or ((data["weight"] > 0).sum(axis=1) > 4).any():
        issues.append("weights are not normalised to 4 influences")
    # 自查 3：Blender 的骨架修改器摆出来的姿势 = 这里 numpy 算的线性混合蒙皮（骨的朝向、四元数的换轴、权重都对才会相等）
    bends = {}
    for name, pose in poses.items():
        set_pose(rig, pose)
        got = posed_positions(body)
        want, _ = skin(data, joints, pose)
        err = float(np.abs(got - want).max())
        if err > 2e-4:
            issues.append(f"pose {name}: Blender's armature and the numpy skinning differ by {err * 1000:.2f} mm")
        _, jp = pose_globals(joints, pose)
        bends[name] = {
            "hips": _gltf(pose.get("hips", (0, 0, 0))),
            "rot": {k: [round(x, 6) for x in _local_quat(v)] for k, v in pose.get("rot", {}).items()},
            "joints": {k: _gltf(v) for k, v in jp.items()},
            "box": {"min": _gltf((got[:, 0].min(), got[:, 1].max(), got[:, 2].min())), "max": _gltf((got[:, 0].max(), got[:, 1].min(), got[:, 2].max()))},
            "check": report[name],
        }
        print(f"bend {name}: {report[name]} (armature vs numpy {err * 1000:.3f} mm)")
    set_pose(rig, None)
    pos = data["pos"]
    m = measure(b, data, joints)
    manifest = {"avatar": {
        "min": _gltf((pos[:, 0].min(), pos[:, 1].max(), pos[:, 2].min())), "max": _gltf((pos[:, 0].max(), pos[:, 1].min(), pos[:, 2].max())),
        "triangles": int(len(data["tris"])), "vertices": int(len(pos)),
        "head": {"y0": round(b.head_span[0], 4), "y1": round(b.head_span[1], 4)},
        "regions": REGIONS,
        "bones": [{"name": n, "parent": p, "at": _gltf(joints[n])} for n, p in BONES],
        "size": m,
        "bends": bends,
    }}
    anim = clips.Animator(_Tools(b, data, joints))
    clip_info, clip_meta, clip_issues = make_actions(rig, anim)
    issues += clip_issues
    manifest["avatar"]["clips"] = clip_info
    manifest["avatar"]["motion"] = clip_meta
    wear_items, wear_info, wear_issues = build_wear(b, data, joints, anim, only=HAIR_ONLY)
    issues += wear_issues
    manifest["avatar"]["wear"] = wear_info
    wear_objs = {}
    for name, parts in wear_items.items():
        o = wear.make_object(name, parts, kit.PALETTE, linear=_linear)
        o.parent = rig
        wear_objs[name] = o
    # 运行时要的几个数写在节点的 extras 里（对象的自定义属性，JSON 字符串；运行时不读清单）：耳机怎么配各款发型、茶杯在手里的位置
    hp = wear_info["acc"]["headphones"]
    wear_objs["acc_headphones"]["fit"] = json.dumps({"ear": hp["ear"], "cupRadius": hp["cupRadius"], **wear_info["fit"]})
    wear_objs["prop_cup"]["grip"] = json.dumps({"at": wear_info["cup"]["grip"], "tilt": wear_info["cup"]["tilt"]})
    counts = {r: int((data["region"] == i).sum()) for i, r in enumerate(REGIONS)}
    print(f"avatar: {len(data['tris'])} triangles {counts}, {folded} folded; head {b.head_span[0]:.4f} .. {b.head_span[1]:.4f}")
    print("avatar size:", json.dumps(m))
    if len(data["tris"]) > 5000:
        issues.append(f"{len(data['tris'])} triangles > 5000")
    return rig, body, manifest, issues, (b, data, joints, poses, anim, wear_objs)


def export(rig, body, manifest, wear_objs):
    out = os.path.join(kit.ROOT, "public", "assets", "models")
    os.makedirs(out, exist_ok=True)
    body.data.color_attributes.active_color = body.data.color_attributes["Color"]
    body.data.color_attributes.render_color_index = body.data.color_attributes.find("Color")
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    body.select_set(True)
    for o in wear_objs.values():
        o.hide_render = False
        o.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(out, "avatar.glb"),
        export_format="GLB",
        use_selection=True,
        export_apply=False,
        export_yup=True,
        export_texcoords=False,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_image_format="NONE",
        export_vertex_color="NAME",
        export_vertex_color_name="Color",
        export_all_vertex_colors=False,
        export_active_vertex_color_when_no_material=True,
        export_cameras=False,
        export_lights=False,
        # 动作：每条 NLA 轨一个动画（轨名 = 片段名）。关键帧原样导出（线性插值），不让导出器重新取样：
        # 默认的 export_force_sampling 会按每帧取样（60 fps，文件大四五倍），export_optimize_animation_size 会删掉它认为多余的关键帧。
        # 导出后 src/avatar/clips.test.ts 逐个片段核对名单、时长、关键帧数、首尾帧和三个时刻的关节位置。
        export_animations=True,
        export_animation_mode="ACTIONS",
        export_nla_strips=True,
        export_force_sampling=False,
        export_optimize_animation_size=False,
        export_optimize_animation_keep_anim_armature=True,
        export_anim_single_armature=True,
        export_reset_pose_bones=True,
        export_current_frame=False,
        export_anim_slide_to_zero=False,
        export_frame_range=False,
        export_bake_animation=False,
        export_skins=True,
        export_all_influences=False,
        export_influence_nb=4,
        export_def_bones=False,
        export_rest_position_armature=True,
        export_armature_object_remove=False,
        export_hierarchy_flatten_bones=False,
        export_leaf_bone=False,
        export_morph=False,
        export_extras=True,          # 只有 acc_headphones.fit 和 prop_cup.grip 两个自定义属性（见 build）
    )
    with open(os.path.join(out, "avatar.manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")
    print("exported", os.path.join(out, "avatar.glb"), os.path.getsize(os.path.join(out, "avatar.glb")), "bytes")


# ───────────── 预览（Workbench，正交相机） ─────────────

def _look_at(cam, target, direction, dist):
    cam.location = Vector(target) + Vector(direction).normalized() * dist
    cam.rotation_euler = (-Vector(direction)).to_track_quat("-Z", "Y").to_euler()


def _box(lo, hi, colour, tilt=None):
    """预览用的家具替身：一个盒子（Blender 坐标），顶点色 Preview = colour。tilt = (绕 X 转多少度, 转轴上的点)。"""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    lo, hi = Vector(lo), Vector(hi)
    for v in bm.verts:
        v.co = Vector(((lo.x + hi.x) / 2 + v.co.x * (hi.x - lo.x), (lo.y + hi.y) / 2 + v.co.y * (hi.y - lo.y), (lo.z + hi.z) / 2 + v.co.z * (hi.z - lo.z)))
    if tilt:
        m = Matrix.Translation(Vector(tilt[1])) @ Matrix.Rotation(math.radians(tilt[0]), 4, "X") @ Matrix.Translation(-Vector(tilt[1]))
        bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    mesh = bpy.data.meshes.new("prop")
    bm.to_mesh(mesh)
    bm.free()
    col = mesh.color_attributes.new("Preview", "FLOAT_COLOR", "CORNER")
    for c in col.data:
        c.color = (*colour, 1.0)
    mesh.color_attributes.active_color = col
    mesh.color_attributes.render_color_index = mesh.color_attributes.find("Preview")
    o = bpy.data.objects.new("prop", mesh)
    bpy.context.collection.objects.link(o)
    return o


WOOD, CLOTH = (0.75, 0.5, 0.25), (0.85, 0.8, 0.7)


def clip_props(name):
    """片段预览里的家具替身（模型坐标，小人的髋在原点上方、座面 0.40）：尺寸取自 furniture.glb 里对应的家具和运行时的摆放（src/avatar/clips.ts 的 SEAT_FIT）。"""
    if name in ("sit", "sitIdle", "stand", "write"):
        fwd = 0.40 - TABLE_EDGE                                     # 小人在座位点前面多远
        out = [_box((-0.19, -(0.219 - fwd), 0.35), (0.19, 0.141 + fwd, SEAT), CLOTH)]    # 长桌椅的坐垫
        if name == "write":
            out.append(_box((-0.6, -(TABLE_EDGE + 0.5), TABLE - 0.05), (0.6, -TABLE_EDGE, TABLE), WOOD))
            out.append(_box((-0.6, -(TABLE_EDGE + 0.085), 0.52), (0.6, -(TABLE_EDGE + 0.06), 0.63), WOOD))   # 牙板
        return out
    if name == "recline":                                           # 躺椅：坐段 + 脚段在 0.40（运行时整体降到 0.30），靠背从铰链往后斜起 33°
        hinge = 0.06                                                # 铰链在髋后面多远（躺椅本地 z = -0.30，髋在 -0.24）
        return [_box((-0.3, -0.95, 0.28), (0.3, hinge, SEAT), CLOTH), _box((-0.3, hinge, 0.28), (0.3, hinge + 0.68, SEAT), CLOTH, tilt=(33.0, (0, hinge, SEAT)))]
    if name == "reclineSofa":                                       # 沙发：坐垫（前沿在座位点前 0.335）、靠枕的正面、靠背
        hip = 0.18                                                  # 髋在沙发本地 z 多少（沙发 B：座位点 0 + 0.18）
        return [_box((-0.4, -(0.435 - hip), 0.26), (0.4, 0.24 + hip, SEAT), CLOTH), _box((-0.17, 0.022 + hip, SEAT - 0.016), (0.17, 0.26 + hip, SEAT + 0.316), (0.45, 0.7, 0.75)),
                _box((-0.4, 0.199 + hip, 0.21), (0.4, 0.44 + hip, 0.758), CLOTH)]
    return []


def preview(rig, body, ctx, mode="all", wear_info=None):
    b, data, joints, poses, anim, wear_objs = ctx
    sheets_only = mode == "clips"
    out = os.path.join(kit.ROOT, "blender", "out", "preview")
    os.makedirs(out, exist_ok=True)
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_WORKBENCH"
    sc.render.image_settings.file_format = "PNG"
    sh = sc.display.shading
    sh.light = "STUDIO"
    sh.color_type = "VERTEX"
    sh.show_cavity = False
    sh.show_object_outline = True
    sh.show_shadows = False
    world = bpy.data.worlds.new("w")
    world.color = (0.74, 0.86, 0.95)
    sc.world = world
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    bpy.context.collection.objects.link(cam)
    sc.camera = cam
    cam.data.type = "ORTHO"
    cam.data.clip_end = 100
    body.data.color_attributes.active_color = body.data.color_attributes["Preview"]
    body.data.color_attributes.render_color_index = body.data.color_attributes.find("Preview")
    made = []

    def figure(pose, x, yaw, row=0.0):
        set_pose(rig, pose)
        deps = bpy.context.evaluated_depsgraph_get()
        mesh = bpy.data.meshes.new_from_object(body.evaluated_get(deps), preserve_all_data_layers=True, depsgraph=deps)
        mesh.color_attributes.active_color = mesh.color_attributes["Preview"]
        mesh.color_attributes.render_color_index = mesh.color_attributes.find("Preview")
        o = bpy.data.objects.new("fig", mesh)
        bpy.context.collection.objects.link(o)
        o.location = (x, row, 0)
        o.rotation_euler = (0, 0, math.radians(yaw))
        made.append(o)
        return o

    def wire(o):
        """o 的线框（看三角形怎么分布）：一份带 Wireframe 修改器的拷贝，烘成深色的细管。"""
        w = bpy.data.objects.new("wire", o.data.copy())
        bpy.context.collection.objects.link(w)
        mod = w.modifiers.new("w", "WIREFRAME")
        mod.thickness = 0.0016
        deps = bpy.context.evaluated_depsgraph_get()
        mesh = bpy.data.meshes.new_from_object(w.evaluated_get(deps), depsgraph=deps)
        bpy.data.objects.remove(w)
        col = mesh.color_attributes.new("Preview", "FLOAT_COLOR", "CORNER")
        for c in col.data:
            c.color = (0.05, 0.03, 0.02, 1.0)
        mesh.color_attributes.active_color = col
        mesh.color_attributes.render_color_index = mesh.color_attributes.find("Preview")
        w = bpy.data.objects.new("wire", mesh)
        bpy.context.collection.objects.link(w)
        w.location, w.rotation_euler = o.location, o.rotation_euler
        made.append(w)

    def shoot(name, centre, width, res, direction=(0.0, -1.0, 0.05)):
        cam.data.ortho_scale = width
        _look_at(cam, centre, direction, 20)
        sc.render.resolution_x, sc.render.resolution_y = res
        sc.render.filepath = os.path.join(out, name + ".png")
        bpy.ops.render.render(write_still=True)
        print("preview", sc.render.filepath)

    def clear():
        for o in made:
            bpy.data.objects.remove(o)
        made.clear()

    body.hide_render = True
    for o in wear_objs.values():
        o.hide_render = True
    if mode == "wear":
        preview_wear(b, joints, anim, wear_objs, wear_info, figure, shoot, clear, made)
        set_pose(rig, None)
        body.hide_render = False
        return
    # 动作片段的连拍：每张一排，每格 = (片段, 时刻, 转多少度)；坐姿 / 躺姿的格子里带家具的替身
    def sheet(tag, cells, height=1.0, pitch=0.9, centre_z=0.72, direction=(0.0, -1.0, 0.05)):
        for i, (clip, t, yaw) in enumerate(cells):
            fig = figure(anim.pose(clip, t), i * pitch, yaw)
            for prop in clip_props(clip):
                prop.location, prop.rotation_euler = fig.location, fig.rotation_euler
                made.append(prop)
        width = pitch * len(cells) + 0.1
        shoot(tag, (pitch * (len(cells) - 1) / 2, 0, centre_z), width, (round(width * 250), round(height * 250 * 1.5)), direction)
        clear()

    T = {k: v[0] for k, v in clips.CLIPS.items()}
    sheet("clip_walk", [("walk", T["walk"] * i / 8, 90) for i in range(8)])
    sheet("clip_walk_front", [("walk", T["walk"] * i / 4, 20) for i in range(4)] + [("idle", T["idle"] * i / 4, 20) for i in range(4)])
    sheet("clip_sit", [("sit", T["sit"] * i / 7, 60) for i in range(8)])
    sheet("clip_stand", [("stand", T["stand"] * i / 7, 60) for i in range(8)])
    sheet("clip_seated", [("sitIdle", 0.0, 30), ("sitIdle", 1.0, 90), ("sitIdle", 2.5, 0), ("write", 0.0, 30), ("write", 0.6, 90), ("write", 1.4, 150), ("write", 2.1, 0), ("write", 2.2, -60)])
    sheet("clip_drink", [("drink", T["drink"] * k, yaw) for k, yaw in ((0.0, 20), (0.15, 20), (0.25, 20), (0.36, 20), (0.36, 80), (0.47, 20), (0.47, -40), (0.8, 20))])
    sheet("clip_recline", [(n, t, yaw) for n in ("recline", "reclineSofa", "reclineBean") for t, yaw in ((0.0, 90), (1.25, 35), (2.5, 0))], pitch=1.25)
    if sheets_only:
        set_pose(rig, None)
        body.hide_render = False
        return
    # 转身图：正面、四分之三、纯侧面、背面（正交相机：侧面就是纯侧面）
    for i, yaw in enumerate((0, 40, 90, 180)):
        figure(None, i * 0.95, yaw)
    shoot("avatar_turn", (0.95 * 1.5, 0, 0.72), 0.95 * 4 + 0.1, (2600, 1000))
    clear()
    for i, (pose, yaw) in enumerate(((None, 0), (None, 90), (poses["sit"], 60), (poses["drink"], 20))):
        wire(figure(pose, i * 0.95, yaw))
    shoot("avatar_wire", (0.95 * 1.5, 0, 0.72), 0.95 * 4 + 0.1, (2600, 1000))
    clear()
    # 细节：头和脖子（正面、侧面）、手（正面看的右手、左手）、腿和脚（正面、侧面）
    figure(None, 0.0, 0)
    figure(None, 0.75, 90)
    shoot("avatar_detail_head", (0.375, 0, 1.0), 1.45, (2000, 1000))
    shoot("avatar_detail_legs", (0.375, 0, 0.36), 1.45, (2000, 1000))
    clear()
    # 弯曲图：五个姿势，上面一张是四分之三正面，下面一张是纯侧面
    names = list(poses)
    for tag, yaw in (("avatar_bends", 35), ("avatar_bends_side", 90), ("avatar_bends_back", 205)):
        for i, n in enumerate(names):
            figure(poses[n], i * 1.0, yaw)
        shoot(tag, (2.0, 0, 0.72), 5.1, (3000, 950))
        clear()
    # 关节特写：坐姿的髋和膝（侧面、背面）、举手的肘（正面）、低头的脖子（侧面）
    figure(poses["sit"], 0.0, 90)
    figure(poses["sit"], 0.8, 150)
    figure(poses["sit"], 1.6, 0)
    shoot("avatar_bends_sit", (0.8, 0, 0.62), 2.5, (2500, 1000))
    clear()
    figure(poses["drink"], 0.0, 0)
    figure(poses["drink"], 0.8, 60)
    figure(poses["bow"], 1.6, 90)
    figure(poses["bow"], 2.4, 30)
    shoot("avatar_bends_upper", (1.2, 0, 0.95), 3.3, (3000, 900))
    clear()
    set_pose(rig, None)
    body.hide_render = False


def fit_headphones(o, info, sx, sy):
    """预览用：把耳机按 (sx, sy) 放大（和运行时 src/avatar/wear.ts 的 fitHeadphones 同一个式子），返回新的网格。"""
    mesh = o.data.copy()
    hp = info["acc"]["headphones"]
    ez = hp["ear"][1]
    r = hp["cupRadius"]
    for v in mesh.vertices:
        w = float(_smoothstep(ez + r * 1.0, ez + r * 1.6, v.co.z))
        v.co.x *= sx
        v.co.z += (sy - 1.0) * (v.co.z - ez) * w
    return mesh


def preview_wear(b, joints, anim, wear_objs, info, figure, shoot, clear, made):
    """发型和配饰的预览图（blender/out/preview/wear_*.png）：每款发型一张转身图（正面、四分之三、侧面、四分之三背面、背面）和一张俯视一点的；
    六款并排的正面 / 背面 / 侧面；写字和躺坐的姿势下的侧面；配饰配每款发型、叠戴；茶杯。"""
    hairs = sorted(int(k.split("_")[1]) for k in wear_objs if k.startswith("hair_") and not k.endswith("_cap"))

    def put(fig, pose, names, hp=None):
        g, p0 = head_matrix(joints, pose)
        m = Matrix.Translation(Vector(p0)) @ Matrix(g.tolist()).to_4x4() @ Matrix.Translation(-Vector(joints["head"]))
        for n in names:
            src = wear_objs[n]
            mesh = fit_headphones(src, info, *hp) if (n == "acc_headphones" and hp) else src.data
            o = bpy.data.objects.new("w", mesh)
            bpy.context.collection.objects.link(o)
            o.matrix_world = fig.matrix_world @ m
            made.append(o)

    def dressed(pose, x, yaw, hair, acc=()):
        fig = figure(pose, x, yaw)
        bpy.context.view_layer.update()
        names = []
        cap = "beanie" in acc
        if hair is not None:
            names.append(f"hair_{hair}_cap" if cap else f"hair_{hair}")
        names += ["acc_" + a for a in acc]
        hp = None
        if "headphones" in acc:
            hp = info["fit"]["beanie"][str(hair)] if cap else (info["fit"]["hair"][str(hair)] if hair is not None else info["fit"]["none"])
        put(fig, pose, names, hp)
        return fig

    P = 0.72
    for i in hairs:
        for j, yaw in enumerate((0, 35, 90, 145, 180)):
            dressed(None, j * P, yaw, i)
        shoot(f"wear_hair_{i}", (P * 2, 0, 1.13), P * 5 + 0.05, (2600, 500))
        shoot(f"wear_hair_{i}_above", (P * 2, 0, 1.13), P * 5 + 0.05, (2600, 520), direction=(0.0, -1.0, 0.42))
        clear()
    for tag, yaw in (("front", 0), ("back", 180), ("side", 90)):
        for j, i in enumerate(hairs):
            dressed(None, j * 0.8, yaw, i)
        w = 0.8 * len(hairs) + 0.1
        shoot(f"wear_all_{tag}", (0.8 * (len(hairs) - 1) / 2, 0, 0.72), w, (round(w * 420), 640))
        clear()
    # 写字（低头）和躺坐：每款发型的侧面和四分之三背面
    for clip in WEAR_POSES:
        pose = anim.pose(clip, clips.STILL[clip])
        cells = [(i, yaw) for i in hairs for yaw in (90, 150)]
        for j, (i, yaw) in enumerate(cells):
            fig = dressed(pose, j * 1.15, yaw, i)
            for prop in clip_props(clip):
                prop.location, prop.rotation_euler = fig.location, fig.rotation_euler
                made.append(prop)
        w = 1.15 * len(cells) + 0.1
        shoot(f"wear_pose_{clip}", (1.15 * (len(cells) - 1) / 2, 0, 0.75), w, (round(w * 300), 420))
        clear()
    # 配饰：眼镜、耳机、帽子各配每款发型；再叠戴
    for tag, acc in (("glasses", ("glasses",)), ("headphones", ("headphones",)), ("beanie", ("beanie",)), ("stack", ("glasses", "headphones")), ("stack_beanie", ("beanie", "headphones", "glasses"))):
        for yaw in (20, 150):
            for j, i in enumerate(hairs):
                dressed(None, j * 0.66, yaw, i, acc)
            w = 0.66 * len(hairs) + 0.05
            shoot(f"wear_acc_{tag}_{yaw}", (0.66 * (len(hairs) - 1) / 2, 0, 1.15), w, (round(w * 500), 300))
            clear()
    # 茶杯：drink 的代表帧（正面、侧面、另一侧）
    pose = anim.pose("drink", clips.STILL["drink"])
    g, pos = pose_globals(joints, pose)
    cup = info["cup"]
    grip = np.array([cup["grip"][0], -cup["grip"][2], cup["grip"][1]])
    at = pos["handR"] + g["handR"] @ grip
    for j, yaw in enumerate((20, 90, -40)):
        fig = dressed(pose, j * 0.8, yaw, hairs[0])
        o = bpy.data.objects.new("cup", wear_objs["prop_cup"].data)
        bpy.context.collection.objects.link(o)
        o.matrix_world = fig.matrix_world @ Matrix.Translation(Vector(at)) @ Matrix.Rotation(-math.radians(cup["tilt"]), 4, "X")
        made.append(o)
    shoot("wear_cup", (0.8, 0, 1.0), 2.5, (2000, 800))
    clear()



def main():
    rig, body, manifest, issues, ctx = build()
    for s in issues:
        print("ISSUE", s)
    if "--preview-wear" in ARGV:
        preview(rig, body, ctx, mode="wear", wear_info=manifest["avatar"]["wear"])
        return
    if "--preview" in ARGV or "--preview-clips" in ARGV:
        preview(rig, body, ctx, mode="clips" if "--preview-clips" in ARGV else "all")
        return
    if "--check" in ARGV:   # 只建、只打印读数，不出图、不导出
        return
    if issues:
        raise SystemExit("avatar checks failed")
    if HAIR_ONLY is not None:
        raise SystemExit("--hair builds only some styles: nothing exported")
    export(rig, body, manifest, ctx[5])


main()
