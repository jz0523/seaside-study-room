import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

export default defineConfig({
  plugins: [preact()],
  // 相对路径（M5 批次 C2）：构建出的 dist/ 放在任意静态托管的任意子路径下都能直接打开（import.meta.env.BASE_URL = "./"）
  base: "./",
  build: { target: "es2022" },
});
