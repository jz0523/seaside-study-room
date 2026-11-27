/**
 * 这个浏览器能不能建 WebGL 2 上下文（three.js r187 只支持 WebGL 2）。用一块临时画布试，试完主动丢掉上下文；
 * 不在场景的画布上试：同一块画布第一次 getContext 时定下的属性（抗锯齿等）之后改不了。
 */
export function hasWebGL2(): boolean {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    if (!gl) return false;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
}
