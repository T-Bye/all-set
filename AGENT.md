# AGENT.md — All Set 工程规范与架构约束

## 1. 规格索引
- 产品规格：[docs/PRODUCT.md](docs/PRODUCT.md)
- 设计系统与页面交互：[docs/DESIGN.md](docs/DESIGN.md)
- 许可协议：[LICENSE](LICENSE)（MITNC-1.0 / MIT + NO CLAUDE，纯开源社区向不商用）

## 2. 技术栈与分层约束
- **目标平台**：Windows / macOS / Linux（Tauri 2 + Rust + React 19 + TypeScript + Tailwind CSS v4）
- **前端单向依赖**：`src/app -> src/features -> src/shared`（禁止跨 feature 耦合内部实现、禁止 `shared` 反向引用 `features`）
- **后端三层依赖**：`src-tauri/src/commands -> state/domain -> infra/{storage,sync,network,extensions,secrets}`
- **原生桌面能力**：内置 SQLite（`rusqlite` WAL 模式 `allset.db`）、本机独占密钥库（`local-secrets.json`，绝不进入同步/导出）、系统托盘（关闭自动最小化驻留）、单实例防重、全局快捷键 `Alt+Space` 跨窗口唤起速记
- **标准协议扩展**：仅接受标准协议（`MCP` 与 `CLI Skill` / `plugins/<dir>/` 插件包），接入白名单与权限（只读 / 写入前确认）完全由用户决定
- **周边服务与官网**：`cloud-sync/`（开源自建 Cloudflare Workers + D1 同步服务）、`website/`（开源项目静态官网）
- **契约一致性**：Rust `domain` 全部使用 `#[serde(rename_all = "camelCase")]`，与 `src/shared/types/workspace.ts` 1:1 对齐。

## 3. 数据存储、迁移与多端同步约束
1. **Schema 版本与幂等迁移**：`WorkspaceSnapshot` 必须携带 `schemaVersion`（当前 `v3`）。桌面端默认落盘 SQLite（`allset.db`），首次升级检测到旧版 `workspace.v{1,2,3}.json` 时自动备份至 `backups/` 并无损导入。
2. **同步元数据**：所有可同步实体（Task / Event / Habit / NotePage / NoteBlock）均携带 `updatedAt`、`deletedAt`（软删除墓碑）、`deviceId`，为 WebDAV / 文件夹增量日志 / 云同步提供统一合并依据。
3. **冲突策略**：任务/日程/习惯采用字段级 LWW + 集合并集（标签与打卡日期）；笔记按块粒度合并，同块并发冲突保留副本块。
4. **双模运行**：所有 Tauri IPC 收敛在 `src/shared/api/tauriBridge.ts`，Web 预览降级 `localStorage`。

## 4. 校验门槛
- 前端修改后必须通过：`npm run build`（`tsc --noEmit && vite build`）
- Rust 修改后必须通过：`cargo test --manifest-path src-tauri/Cargo.toml` 与 `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
- 桌面发版打包：`npm run tauri build`

## 5. 缺陷排查与修复原则（第一性原则）
1. **先证根因，再动代码**：修复任何 Bug 必须从第一性原则出发，先通过可观测证据（真实报错栈、崩溃日志、网络/IPC 报文、最小复现步骤、源码调用链）定位根本原因，**禁止靠猜、禁止盲目加 try-catch 吞错或打表面补丁掩盖症状**。
2. **还原真实触发链路**：逐层拆解现象背后的必要条件（输入状态 → 控制流/异步时序 → 底层系统/运行时边界），确认“为什么必然发生”，直到根因可被逻辑与实验双重证伪。
3. **从根因处最小闭环修复**：直接在根因所在层修复，同步检查同类边界与回归风险，并补充针对该根因的单元测试或端到端验证。
4. **未实测不宣称已修**：没有在真实目标环境或对应测试中复现并验证修复通过前，必须如实说明验证边界，不得含糊宣称“已彻底修复”。
