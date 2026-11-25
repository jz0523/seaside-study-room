// 测试里只用 node:fs 读磁盘上的资产文件；不为这一处引入 @types/node。
declare module "node:fs" {
  export function readFileSync(path: URL): Uint8Array;
  export function readFileSync(path: URL, encoding: "utf8"): string;
}
