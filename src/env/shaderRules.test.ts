import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { PAINT_GLSL, injectFragment, injectVertex } from "./cel";
import { CLOUD_FRAG, CLOUD_VERT, SAND_FRAG, SEA_FRAG, SKY_FRAG, SKY_VERT } from "./outdoor";
import { injectOutlineVertex } from "./outline";
import { injectAvatarFragment, injectAvatarVertex } from "../avatar/material";

/**
 * 着色器的硬规则（README 的约定）：不用屏幕导数（dFdx / dFdy / fwidth）、不用 sin 哈希（fract(sin(x) * 43758.5453) 那种）、
 * gl_FragCoord 只许出现在下面白名单里的用途。前两样会让同一机位的两帧差几个像素（导数和大参数 sin 的末位在两次渲染之间会抖），
 * gate 的确定性检查随机失败。
 *
 * 查法：扫 src/ 下所有非测试源码（着色器都是这些文件里的模板字符串），去掉注释（// 和块注释；TS 和 GLSL 的写法一样）之后找禁用的写法。
 * 扫源码而不是逐个导出着色器字符串：新写的着色器不用登记就在检查范围内。下面另有一组测试确认"进 GPU 的字符串"确实来自被扫的文件。
 */
const sources = import.meta.glob<string>("../**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true });
const files = Object.keys(sources).filter((f) => !/\.test\.tsx?$/.test(f));

/** 去掉注释。字符串里的 "//"（比如网址）也会被当成注释截掉——对这里要找的东西没有影响。 */
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");

const DERIVATIVES = /\b(dFdx|dFdy|fwidth)\b/;
const SIN_HASH = /fract\s*\(\s*sin\b/;
/**
 * gl_FragCoord 的白名单：写法（原样）→ 为什么可以。吃进去的都是整数像素坐标（或像素中心，整数 + 0.5），在 float 里精确，同一个像素每一帧算出同一个值。
 */
const FRAG_COORD_ALLOWED: Record<string, string> = {
  "paintGrain(gl_FragCoord.xy)": "纸纹：本来就是屏幕空间的（一张纸），输入是像素中心坐标",
  "paintHash(floor(gl_FragCoord.xy))": "阴影取样圆盘按像素旋转一个角度：输入是整数像素坐标，哈希只用 fract 和乘加",
};

/** 一段代码里的违规写法（空数组 = 干净）。 */
export function shaderViolations(code: string): string[] {
  const v: string[] = [];
  const s = stripComments(code);
  const d = DERIVATIVES.exec(s);
  if (d) v.push(`screen-space derivative: ${d[0]}`);
  if (SIN_HASH.test(s)) v.push("sin hash: fract(sin(...))");
  let rest = s;
  for (const ok of Object.keys(FRAG_COORD_ALLOWED)) rest = rest.split(ok).join(" ");
  const at = rest.indexOf("gl_FragCoord");
  if (at >= 0) v.push(`gl_FragCoord outside the whitelist: ...${rest.slice(Math.max(0, at - 40), at + 30).replace(/\s+/g, " ")}...`);
  return v;
}

describe("shader rules: no screen-space derivatives, no sin hashes, gl_FragCoord only where whitelisted", () => {
  it("the scan sees the source files that hold the shaders", () => {
    expect(files.length).toBeGreaterThan(30);
    for (const f of ["./cel.ts", "./outdoor.ts", "./outline.ts", "./shore.ts", "../world/vines.ts", "../world/contact.ts"]) expect(files, f).toContain(f);
    // 被扫的文本里确实有着色器代码（注释去掉之后还在）
    expect(stripComments(sources["./cel.ts"]!)).toContain("float paintHash(vec2 p)");
    expect(stripComments(sources["./outdoor.ts"]!)).toContain("gl_Position.z = gl_Position.w;");
  });
  it("no source file under src/ breaks the rules", () => {
    const bad = files.flatMap((f) => shaderViolations(sources[f]!).map((v) => `${f}: ${v}`));
    expect(bad).toEqual([]);
  });
  it("every whitelisted gl_FragCoord use is still in use (remove the entry when its last use goes)", () => {
    const all = files.map((f) => stripComments(sources[f]!)).join("\n");
    for (const ok of Object.keys(FRAG_COORD_ALLOWED)) expect(all, ok).toContain(ok);
  });
  it("what reaches the GPU comes from the scanned files and is clean: the cel material (all variants are #ifdef branches of one string), the outline, sky, clouds, sea, sand", () => {
    const lambert = THREE.ShaderLib.lambert;
    const strings: Record<string, string> = {
      "cel fragment": injectFragment(lambert.fragmentShader),
      "cel vertex": injectVertex(lambert.vertexShader),
      "outline vertex": injectOutlineVertex(THREE.ShaderLib.basic.vertexShader),
      "avatar fragment": injectAvatarFragment(lambert.fragmentShader),
      "avatar vertex": injectAvatarVertex(lambert.vertexShader),
      PAINT_GLSL,
      SKY_VERT,
      SKY_FRAG,
      CLOUD_VERT,
      CLOUD_FRAG,
      SEA_FRAG,
      SAND_FRAG,
    };
    for (const [name, code] of Object.entries(strings)) {
      expect(code.length, name).toBeGreaterThan(100);
      expect(shaderViolations(code), name).toEqual([]);
    }
    // 注入的片元代码里有地板 / 露台板的分支（这次改的两处都在里面）
    expect(strings["cel fragment"]).toContain("#ifdef CEL_PLANKS");
  });
  it("the checker itself bites: each forbidden form is reported, comments are ignored, whitelisted forms pass", () => {
    expect(shaderViolations("float w = fwidth(vCelWorld.z);")).toEqual(["screen-space derivative: fwidth"]);
    expect(shaderViolations("vec2 g = vec2(dFdx(q.x), dFdy(q.y));")).toEqual(["screen-space derivative: dFdx"]);
    expect(shaderViolations("float h = fract(sin(row * 12.9898) * 43758.5453);")).toEqual(["sin hash: fract(sin(...))"]);
    expect(shaderViolations("float h = fract ( sin(dot(p, k)) * 43758.5453);")).toEqual(["sin hash: fract(sin(...))"]);
    expect(shaderViolations("float d = fract(gl_FragCoord.x * 0.5);")[0]).toMatch(/gl_FragCoord outside the whitelist/);
    expect(shaderViolations("// 和导数版 sqrt(|dFdx| · |dFdy|) 是同一个量\n/* fwidth, fract(sin(x)), gl_FragCoord */\nfloat a = 1.0;")).toEqual([]);
    expect(shaderViolations("float g = paintGrain(gl_FragCoord.xy); float r = paintHash(floor(gl_FragCoord.xy)); float w = 0.01 * sin(x * 3.0);")).toEqual([]);
  });
});
