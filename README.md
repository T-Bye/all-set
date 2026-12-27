<div align="center">
  <img src="./public/app-icon.png" alt="All Set" width="88" height="88" style="border-radius: 22px;" />
  <h1>All Set</h1>
  <p><strong>每一天，从容就绪。</strong></p>
  <p>本地优先的跨平台一体化个人日程、待办、习惯、双链笔记、RSS 订阅与 AI 知识空间。</p>

  <p>
    <strong>简体中文</strong> · <a href="./README_EN.md">English</a>
  </p>

  <p>
    <a href="https://github.com/T-Bye/all-set/releases">
      <img src="https://img.shields.io/github/v/release/T-Bye/all-set?style=flat-square&color=d6363c" alt="Release" />
    </a>
    <a href="https://github.com/T-Bye/all-set/actions/workflows/ci.yml">
      <img src="https://img.shields.io/github/actions/workflow/status/T-Bye/all-set/ci.yml?style=flat-square&label=CI" alt="CI" />
    </a>
    <a href="./LICENSE">
      <img src="https://img.shields.io/badge/license-MITNC--1.0-c92a2a?style=flat-square" alt="License MITNC-1.0" />
    </a>
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-2c2c36?style=flat-square" alt="Platform" />
    <img src="https://img.shields.io/badge/Tauri%202-Rust%20%2B%20React%2019-e09f5a?style=flat-square" alt="Tech Stack" />
  </p>
</div>

<br />

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/screenshots/today-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/screenshots/today-light.png" />
    <img src="./docs/screenshots/today-dark.png" alt="All Set — 今天总览" width="100%" />
  </picture>
</p>

---

## 为什么选择 All Set？

多数效率工具把「日程、任务、习惯、笔记、阅读、AI」切分成五六个彼此割裂的 App，还动辄绑定云账号和会员墙。**All Set** 把它们收进一个秒开、克制、数据 100% 留在本地 SQLite 的原生桌面空间里：

- **原生轻量 · 无边框一体化桌面**：基于 Tauri 2 + Rust 构建，内置 SQLite（WAL + FTS5 全文检索），系统托盘常驻，`Alt+Space` 跨窗口随时速记，`Ctrl/Cmd+K` 毫秒级图谱检索。
- **朱砂玄墨 · 浅/深双模视觉**：统一的品牌折纸飞鸟图标与 Phosphor 圆润图标体系，兼顾日间暖宣纸与夜间玄墨炭黑的高对比阅读体验。
- **真正的实体互通**：待办拖拽进日历直接排期、笔记待办块一键转任务、`[[双链]]` 自动生成底部反向链接、RSS 好文章一键存为 Markdown 笔记。
- **本地知识大脑 & 内置 MCP Server**：无需上传隐私数据，既支持应用内「会前简报」（带可点击引用与缺口提醒），也能以 `all-set --mcp` 暴露标准 MCP 工具供外部 AI Agent 读写。
- **开放自由 · 纯开源不商用**：支持 WebDAV / 同步文件夹 / 自建 Cloudflare Workers + D1 多端自动合并，支持 Ed25519 签名验证的应用内一键更新，无广告、无会员墙、无遥测。

---

## 界面预览

### 浅色与深色双模（朱砂玄墨 · Crimson Noir）

| 玄墨深色（默认） | 暖宣浅色 |
| :---: | :---: |
| ![玄墨深色](./docs/screenshots/today-dark.png) | ![暖宣浅色](./docs/screenshots/today-light.png) |

### 核心模块一览

| 互联日历（日 / 3日 / 周 / 月 · 拖拽排期与拉伸时长） | 待办任务（清单 / 三列看板 · 重复任务 & 一键专注） |
| :---: | :---: |
| ![互联日历](./docs/screenshots/calendar-week.png) | ![待办看板](./docs/screenshots/tasks-kanban.png) |

| 双模 Markdown 笔记（`[[双链]]` & 反向链接 · 网页剪藏） | 本地 AI 助手（会前简报 · 可点击知识引用 · 外部 MCP 工具） |
| :---: | :---: |
| ![双链笔记](./docs/screenshots/notes-graph.png) | ![AI 会前简报](./docs/screenshots/ai-briefing.png) |

---

## 核心功能矩阵

| 模块 | 亮点能力 |
| --- | --- |
| **今天（Today）** | 今日待办（自动过滤未来任务）+ 自适应免滚动时间轴 + 习惯打卡 + 随手记 + 顶部专注胶囊 |
| **日历（Calendar）** | 日 / 3 日 / 周 / 月视图、迷你月历浮层、待安排待办拖拽排期、15 分钟步进拉伸时长、重复周期、`.ics` 导入导出 |
| **任务（Tasks）** | 清单 / 三列看板状态记忆、高频标签与搜索浮层、子任务、重复任务自动续期、25/45/60m 番茄钟与心流正计时 |
| **习惯（Habits）** | 预置协调配色、连胜（Streaks）统计、28 天可点击补卡热力图 |
| **笔记（Notes）** | 最爱 / 最近 / 文件夹分类、网页剪藏、块编辑 ↔ Markdown 源码双向切换、`[[双链]]` 与反向链接、`.md` 导入导出 |
| **订阅（RSS）** | 内置 20 个精选源、桌面端无跨域直拉 RSS 2.0 / Atom、未读筛选、一键存笔记 / 稍后读、OPML 导入导出 |
| **常用（Vault）** | 常用网站收藏（自动图标、置顶、浏览器书签导入）+ 常用提示语（支持 `{{变量}}` 填词一键复制，随时在 `Ctrl+K` / AI 中复用） |
| **提醒系统** | 日程提前提醒、排期任务到点提醒、习惯每日轻提醒；应用内卡片 + 轻柔提示音 + 系统原生桌面通知 |
| **多端同步 & 自动更新** | 确定性 LWW 自动合并（本机 / WebDAV / 同步文件夹 / [`cloud-sync/`](./cloud-sync) 自建服务）；Ed25519 签名验证的应用内自动更新 |

---

## 内置本地 MCP Server（让外部 AI 读取你的 All Set 记忆）

All Set 桌面端内置标准 `stdio` MCP Server，可直接接入 **Antigravity / Cursor / Codex** 等支持 MCP 的 AI 客户端（在 **「设置 → AI 与工具」** 中也可一键复制本机完整配置）：

```json
{
  "mcpServers": {
    "all-set": {
      "command": "all-set",
      "args": ["--mcp"]
    }
  }
}
```

暴露的 8 个本地工具：`allset_get_today` · `allset_search_memory` · `allset_meeting_briefing` · `allset_get_note` · `allset_create_task` · `allset_complete_task` · `allset_schedule_event` · `allset_put_note`。

---

## 下载安装与本地开发

### 下载桌面版
前往 **[GitHub Releases](https://github.com/T-Bye/all-set/releases)** 下载对应平台的安装包（Windows `.msi` / `.exe`、macOS `.dmg`、Linux `.AppImage` / `.deb`）。安装后支持在 **「设置 → 关于与更新」** 中直接检测并应用内一键重启升级。

### 从源码运行

需要 Node.js 22+ 与 Rust stable 工具链：

```bash
git clone https://github.com/T-Bye/all-set.git
cd all-set
npm install

# 仅前端开发预览（http://localhost:1420）
npm run dev

# 启动原生 Tauri 桌面端开发模式
npm run tauri dev

# 运行全量类型检查、属性测试与 Rust 测试
npm run typecheck
npm test
cargo test --manifest-path src-tauri/Cargo.toml

# 打包发布桌面端
npm run tauri build
```

---

## 项目结构与技术栈

| 层级 | 技术选型 | 目录 |
| --- | --- | --- |
| **桌面外壳与后端** | Tauri 2 · Rust · SQLite (`rusqlite` WAL + FTS5) · `tauri-plugin-updater` | [`src-tauri/`](./src-tauri) |
| **前端界面** | React 19 · TypeScript · Vite 6 · Tailwind CSS v4 · Phosphor Icons | [`src/`](./src) |
| **自建同步服务** | Cloudflare Workers + D1（可选开源部署） | [`cloud-sync/`](./cloud-sync) |
| **官网与文档** | 静态落地页 + 产品/设计规格 | [`website/`](./website) · [`docs/`](./docs) |

更多文档：[产品规格 (`docs/PRODUCT.md`)](./docs/PRODUCT.md) · [设计系统 (`docs/DESIGN.md`)](./docs/DESIGN.md) · [工程规范 (`AGENT.md`)](./AGENT.md)

---

## 开源协议

本项目采用 **[MIT + NO CLAUDE License (MITNC-1.0)](./LICENSE)** 开源发布，纯开源不商用。
