# AGENT.md — All Set 工程规范与架构约束

## 1. 规格索引
- 产品规格：[docs/PRODUCT.md](docs/PRODUCT.md)
- 设计系统与页面交互：[docs/DESIGN.md](docs/DESIGN.md)
- 许可协议：[LICENSE](LICENSE)（MITNC-1.0 / MIT + NO CLAUDE，纯开源社区向不商用）

## 2. 技术栈与分层约束
- **目标平台**：Windows / macOS / Linux（Tauri 2 + Rust + React 19 + TypeScript + Tailwind CSS v4）
- **前端单向依赖**：`src/app -> src/features -> src/shared`（禁止跨 feature 耦合内部实现、禁止 `shared` 反向引用 `features`）
- **后端三层依赖**：`src-tauri/src/commands -> state/domain -> infra/{storage,sync,rss,clipper}`
- **原生桌面能力**：内置 SQLite（`rusqlite` WAL 模式 `allset.db`）、系统托盘（关闭自动最小化驻留）、单实例防重、全局快捷键 `Alt+Space` 跨窗口唤起速记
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
