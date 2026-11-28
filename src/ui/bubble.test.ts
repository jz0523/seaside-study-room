import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { BUBBLE, bubbleMax, charWidth, clipBubbleText, focusLine, placeBubble } from "./bubble";
import { NPC_FOCUS_TEXTS } from "../game/npcs";

describe("head bubble: the text", () => {
  it("keeps up to 12 full-width characters; half-width characters count as half", () => {
    expect(BUBBLE.maxChars).toBe(12);
    expect(charWidth("专")).toBe(1);
    expect(charWidth("a")).toBe(0.5);
    expect(charWidth("：")).toBe(1);
    expect(clipBubbleText("专注中")).toBe("专注中");
    expect(clipBubbleText("一二三四五六七八九十一二")).toBe("一二三四五六七八九十一二"); // 正好 12 个
    expect(clipBubbleText("abcdefghijklmnopqrstuvwx")).toBe("abcdefghijklmnopqrstuvwx"); // 24 个半角 = 12
    expect(clipBubbleText("专注中 25:00")).toBe("专注中 25:00");
  });

  it("cuts longer text to 11 and adds an ellipsis; trims and collapses white space; never splits a surrogate pair", () => {
    expect(clipBubbleText("一二三四五六七八九十一二三")).toBe("一二三四五六七八九十一…");
    expect(clipBubbleText("abcdefghijklmnopqrstuvwxy")).toBe("abcdefghijklmnopqrstuv…");
    expect(clipBubbleText("  背单词\n第三章  ")).toBe("背单词 第三章");
    expect(clipBubbleText("")).toBe("");
    expect(clipBubbleText("   ")).toBe("");
    const emoji = clipBubbleText("📚".repeat(20));
    expect(Array.from(emoji).length).toBe(12);
    expect(emoji.endsWith("…")).toBe(true);
    expect(emoji.startsWith("📚")).toBe(true);
  });
});

describe("head bubble: English lines (critic round 1: \"Coding assig…\")", () => {
  it("English status lines get a wider line than Chinese ones; Chinese stays at 12", () => {
    expect(bubbleMax("zh")).toBe(BUBBLE.maxChars);
    expect(bubbleMax("en")).toBeGreaterThan(BUBBLE.maxChars);
  });

  it("every English NPC focus text shows in full in its bubble (timer up to 59:59)", () => {
    for (const text of NPC_FOCUS_TEXTS.en) {
      const line = focusLine(text, 59 * 60_000 + 59_000, "-", bubbleMax("en"));
      expect(line).toBe(`🎯 ${text} · 59:59`);
      expect(clipBubbleText(line, bubbleMax("en"))).toBe(line);
    }
  });
});

describe("head bubble: where it goes on the page", () => {
  const viewport = { left: 0, top: 0, width: 1280, height: 720 };
  const camera = new THREE.PerspectiveCamera(60, 1280 / 720, 0.1, 400);
  camera.position.set(0, 1.5, 5);
  camera.lookAt(0, 1.5, 0);
  camera.updateMatrixWorld(true);
  const vp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;

  it("a point on the camera's axis lands in the middle of the canvas; a higher point lands higher on the page, a point to the right lands to the right", () => {
    const mid = placeBubble({ x: 0, y: 1.5, z: 0 }, vp, camera.position, viewport);
    expect(mid).toEqual({ visible: true, x: 640, y: 360 });
    const up = placeBubble({ x: 0, y: 1.5 + BUBBLE.lift, z: 0 }, vp, camera.position, viewport);
    expect(up.visible).toBe(true);
    expect(up.x).toBe(640);
    // 0.25 m 在 5 m 外、60° 视角、720 像素高的画面上：0.25 / (2 × 5 × tan 30°) × 720 ≈ 31.2 像素
    expect(360 - up.y).toBeCloseTo(31.2, 1);
    expect(placeBubble({ x: 1, y: 1.5, z: 0 }, vp, camera.position, viewport).x).toBeGreaterThan(640);
  });

  it("agrees with three.js's own projection and respects the canvas offset", () => {
    const p = new THREE.Vector3(0.7, 1.9, -1.2);
    const ndc = p.clone().project(camera);
    const got = placeBubble(p, vp, camera.position, { left: 30, top: 10, width: 1000, height: 500 });
    expect(got.x).toBeCloseTo(30 + (ndc.x * 0.5 + 0.5) * 1000, 1);
    expect(got.y).toBeCloseTo(10 + (-ndc.y * 0.5 + 0.5) * 500, 1);
  });

  // 规格 3.2：15 m（M3 写成了 12 m，M4 批次 B 按规格改回 15 m，常数跟着改）
  it("is hidden behind the camera, farther than 15 m, and well outside the frame", () => {
    expect(placeBubble({ x: 0, y: 1.5, z: 8 }, vp, camera.position, viewport).visible).toBe(false); // 背后
    expect(placeBubble({ x: 0, y: 1.5, z: 5 }, vp, camera.position, viewport).visible).toBe(false); // 就在镜头的位置
    expect(placeBubble({ x: 0, y: 1.5, z: -9.9 }, vp, camera.position, viewport).visible).toBe(true); // 14.9 m
    expect(placeBubble({ x: 0, y: 1.5, z: -10.1 }, vp, camera.position, viewport).visible).toBe(false); // 15.1 m
    expect(BUBBLE.maxDistance).toBe(15);
    expect(placeBubble({ x: 6, y: 1.5, z: 0 }, vp, camera.position, viewport).visible).toBe(false); // 画面右边很远
    expect(placeBubble({ x: 0, y: 1.5, z: -3 }, vp, camera.position, viewport, 5).visible).toBe(false); // 自定的上限
  });

  it("is a pure function: the same inputs give the same place", () => {
    const a = placeBubble({ x: 0.31, y: 1.72, z: 0.4 }, vp, camera.position, viewport);
    const b = placeBubble({ x: 0.31, y: 1.72, z: 0.4 }, vp, camera.position, viewport);
    expect(a).toEqual(b);
    expect(a.x * 10).toBeCloseTo(Math.round(a.x * 10), 9);
  });
});

describe("head bubble: Traditional Chinese, Japanese, Korean (2026-11-28)", () => {
  it("the three CJK languages use the Chinese line width (12); kana and hangul are full width", () => {
    for (const lang of ["zh-Hant", "ja", "ko"] as const) expect(bubbleMax(lang)).toBe(BUBBLE.maxChars);
    expect(charWidth("あ")).toBe(1);
    expect(charWidth("ア")).toBe(1);
    expect(charWidth("한")).toBe(1);
    expect(charWidth("繁")).toBe(1);
  });

  it("every Traditional / Japanese / Korean NPC focus text shows in full in its bubble (timer up to 59:59)", () => {
    for (const lang of ["zh-Hant", "ja", "ko"] as const)
      for (const text of NPC_FOCUS_TEXTS[lang]) {
        const line = focusLine(text, 59 * 60_000 + 59_000, "-", bubbleMax(lang));
        expect(line, `${lang} ${text}`).toBe(`🎯 ${text} · 59:59`);
        expect(clipBubbleText(line, bubbleMax(lang))).toBe(line);
      }
  });
});
