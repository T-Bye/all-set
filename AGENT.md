# AGENT.md — All Set 工程规范与架构约束

## 1. 规格索引
- 项目主页：[README.md](README.md) / [README_EN.md](README_EN.md)
- 产品规格：[docs/PRODUCT.md](docs/PRODUCT.md)
- 设计系统与页面交互：[docs/DESIGN.md](docs/DESIGN.md)
- 许可协议：[LICENSE](LICENSE)（MITNC-1.0 / MIT + NO CLAUDE，纯开源不商用）

## 2. 技术栈与分层约束
- **目标平台**：Windows / macOS / Linux（Tauri 2 + Rust + React 19 + TypeScript + Tailwind CSS v4）
- **视觉与图标约束**：单一品牌色 **朱砂玄墨（Crimson Noir）** 浅/深双模（[index.css](src/app/styles/index.css)），应用内图标 100% 统一使用 `@phosphor-icons/react` 与自定义 `AiSpriteIcon`（禁止重新引入 `lucide-react`）；桌面端采用无边框一体化顶栏（`decorations: false` + `shadow: true`）。
- **前端单向依赖**：`src/app -> src/features -> src/shared`（禁止跨 feature 耦合内部实现、禁止 `shared` 反向引用 `features`），路由级懒加载与 150ms 防抖合批落盘。
- **后端三层依赖**：`src-tauri/src/commands -> state/domain -> infra/{storage,brain,mcp_server,sync,network,notify,extensions,secrets}`
- **原生桌面能力**：
  - 内置 SQLite（`rusqlite` WAL 连接池 + 内存 `RwLock` 缓存 `allset.db` + `brain_fts` FTS5 索引 + `brain_edges` 知识图谱表）；
  - 无头标准 MCP Server（`all-set --mcp [--data-dir ...]` 暴露 8 个本地工具）；
  - 本机独占密钥库（`local-secrets.json`，绝不进入同步/导出）；
  - 系统托盘常驻、单实例防重、全局快捷键 `Alt+Space`、WebView2 弹性目录探测与无闪烁启动；
  - `tauri-plugin-updater` + `tauri-plugin-process`（Ed25519 签名校验应用内自动更新）；
  - `src-tauri/build.rs` 显式监听 `icons/*` 变更，确保 Windows `resource.lib` 图标始终同步重编。
- **标准协议扩展**：仅接受标准协议（`MCP` 与 `CLI Skill` / `plugins/<dir>/` 插件包），接入白名单与权限（只读 / 写入前确认）完全由用户控制。
- **周边服务与官网**：`cloud-sync/`（开源自建 Cloudflare Workers + D1 同步服务）、`website/`（项目静态官网）。
- **契约一致性**：Rust `domain` 全部使用 `#[serde(rename_all = "camelCase")]`，与 `src/shared/types/workspace.ts` 1:1 对齐。

## 3. 数据存储、迁移与多端同步约束
1. **Schema 版本与幂等迁移**：`WorkspaceSnapshot` 携带 `schemaVersion`（当前 `v3`）。桌面端默认落盘 SQLite（`allset.db`），首次检测到旧版 JSON 时自动备份至 `backups/` 并无损导入；旧存档中的废弃主题色字段自动归并为 `crimson`。
2. **同步元数据与确定性合并**：所有可同步实体携带 `updatedAt`、`deletedAt`、`deviceId`。合并算法满足结合律、交换律与幂等律（半格 LWW + 全序确定性决胜 + 标签/打卡日期集合并集），无需用户手动解冲突。
3. **纯整数日期算法**：日历与习惯连胜采用 Howard Hinnant 纯整数历法运算，严禁在热路径中大量构造 `Date` 对象。
4. **双模运行**：所有 Tauri IPC 收敛在 `src/shared/api/tauriBridge.ts`，Web 预览平滑降级 `localStorage`。

## 4. 校验门槛
- 前端类型与构建：`npm run typecheck && npm run build`
- 前端属性测试与性能基准：`npm test`（`vitest run`）
- Rust 单元测试、属性测试与静态检查：`cargo test --manifest-path src-tauri/Cargo.toml` 与 `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
- 桌面端构建：`npm run tauri build`（本地快速验证可用 `-- --no-bundle`）

## 5. 缺陷排查与修复原则（第一性原则）
1. **先证根因，再动代码**：修复任何 Bug 必须从第一性原则出发，先通过可观测证据（真实报错栈、崩溃日志、网络/IPC 报文、最小复现步骤、源码调用链）定位根本原因，**禁止靠猜、禁止盲目加 try-catch 吞错或打表面补丁掩盖症状**。
2. **还原真实触发链路**：逐层拆解现象背后的必要条件（输入状态 → 控制流/异步时序 → 底层系统/运行时边界），确认“为什么必然发生”，直到根因可被逻辑与实验双重证伪。
3. **从根因处最小闭环修复**：直接在根因所在层修复，同步检查同类边界与回归风险，并补充针对该根因的单元测试或属性测试。
4. **未实测不宣称已修**：没有在真实目标环境或对应测试中复现并验证修复通过前，必须如实说明验证边界，不得含糊宣称“已彻底修复”。
