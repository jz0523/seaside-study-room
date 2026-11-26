// 资产构建启动器：找到 Blender 5.2 的可执行文件，无界面地跑 blender/build_furniture.py，额外参数原样透传。
// 用法：npm run assets [-- -- --only id,id | -- --preview]（第二个 -- 是 Blender 自己的参数分隔符）
// Blender 位置：环境变量 BLENDER，否则默认安装路径。
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exe = process.env.BLENDER || "C:/Program Files/Blender Foundation/Blender 5.2/blender.exe";
if (!fs.existsSync(exe)) {
  console.error(`blender not found at "${exe}"; set the BLENDER environment variable to the executable`);
  process.exit(1);
}
const args = process.argv.slice(2);
const avatar = args[0] === "--avatar";
const script = avatar ? "build_avatar.py" : "build_furniture.py";
const r = spawnSync(exe, ["-b", "-P", path.join(root, "blender", script), ...(avatar ? args.slice(1) : args)], { stdio: "inherit", cwd: root });
if (r.error) {
  console.error(r.error.message);
  process.exit(1);
}
process.exit(r.status ?? 1);
