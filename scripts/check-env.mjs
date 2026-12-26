import { execSync } from "node:child_process";

const checks = [
  { name: "Node.js", cmd: "node --version", requiredFor: "前端开发与构建" },
  { name: "npm", cmd: "npm --version", requiredFor: "前端依赖管理" },
  { name: "rustc", cmd: "rustc --version", requiredFor: "Tauri 桌面端编译" },
  { name: "cargo", cmd: "cargo --version", requiredFor: "Rust 后端构建" },
];

console.log("=== All Set 开发环境自检 ===");
for (const item of checks) {
  try {
    const out = execSync(item.cmd, { stdio: ["ignore", "pipe", "pipe"] })
      .toString()
      .trim()
      .split(/\r?\n/)[0];
    console.log(`[OK]   ${item.name.padEnd(8)} ${out} (${item.requiredFor})`);
  } catch {
    console.log(`[MISS] ${item.name.padEnd(8)} 未安装 (${item.requiredFor})`);
  }
}
