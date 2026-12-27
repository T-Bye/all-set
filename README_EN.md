<div align="center">
  <img src="./public/app-icon.png" alt="All Set" width="88" height="88" style="border-radius: 22px;" />
  <h1>All Set</h1>
  <p><strong>Every Day, Calmly All Set.</strong></p>
  <p>A local-first, cross-platform desktop planner uniting Calendar, Tasks, Habits, Bidirectional Markdown Notes, RSS Feeds, Prompt Vault, and Local AI Memory.</p>

  <p>
    <a href="./README.md">简体中文</a> · <strong>English</strong>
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
    <img src="./docs/screenshots/today-dark.png" alt="All Set — Today Overview" width="100%" />
  </picture>
</p>

---

## Why All Set?

Most productivity stacks fragment your day across five separate cloud apps locked behind subscriptions. **All Set** brings everything into one instant, quiet, local-first SQLite desktop app:

- **Native Speed & Frameless Craft**: Built with Tauri 2 + Rust + SQLite (WAL + FTS5 full-text search), system tray residency, `Alt+Space` global capture, and `Ctrl/Cmd+K` graph search.
- **Unified Crimson Noir Identity**: Cohesive PaperSwift origami emblem, 100% Phosphor Icons, and WCAG AA verified Light (warm parchment) & Dark (obsidian charcoal) modes.
- **Truly Connected Entities**: Drag tasks straight onto calendar time slots, convert note checkboxes to tasks, link notes with `[[wikilinks]]` and automatic backlinks, and clip web pages or RSS posts into Markdown.
- **Local Knowledge Brain & Built-in MCP Server**: Grounded meeting briefings with clickable citations inside the app, plus a headless stdio MCP server (`all-set --mcp`) so external AI agents can safely read and update your local planner.
- **100% Open Source & Non-Commercial**: Built-in WebDAV, sync folder, and self-hostable Cloudflare Workers + D1 sync (`cloud-sync/`), plus Ed25519-signed in-app auto-updates. No ads, no accounts, no telemetry.

---

## Screenshots

### Light & Dark Modes (Crimson Noir)

| Dark Mode (Default) | Light Mode |
| :---: | :---: |
| ![Dark Mode](./docs/screenshots/today-dark.png) | ![Light Mode](./docs/screenshots/today-light.png) |

### Feature Tour

| Connected Calendar (Day / 3-Day / Week / Month · Drag & Resize) | Tasks (List & 3-Column Kanban · Recurrence & Focus Timer) |
| :---: | :---: |
| ![Calendar Week](./docs/screenshots/calendar-week.png) | ![Tasks Kanban](./docs/screenshots/tasks-kanban.png) |

| Dual-Mode Markdown Notes (`[[Wikilinks]]`, Backlinks & Web Clipper) | Local AI Assistant (Meeting Briefings, Citations & MCP Tools) |
| :---: | :---: |
| ![Notes Graph](./docs/screenshots/notes-graph.png) | ![AI Briefing](./docs/screenshots/ai-briefing.png) |

---

## Built-in Local MCP Server (`all-set --mcp`)

Connect external MCP-compatible AI tools directly to your local All Set SQLite FTS5 memory (one-click JSON copy is also available in **Settings → AI & Tools**):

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

Exposes 8 local tools: `allset_get_today`, `allset_search_memory`, `allset_meeting_briefing`, `allset_get_note`, `allset_create_task`, `allset_complete_task`, `allset_schedule_event`, and `allset_put_note`.

---

## Download & Build from Source

Grab prebuilt installers for **Windows**, **macOS**, and **Linux** from **[GitHub Releases](https://github.com/T-Bye/all-set/releases)** (with signed in-app auto-updates under **Settings → About & Updates**).

```bash
git clone https://github.com/T-Bye/all-set.git
cd all-set
npm install

# Web preview (http://localhost:1420)
npm run dev

# Native Tauri desktop dev mode
npm run tauri dev

# Typecheck, property-based tests & Rust tests
npm run typecheck
npm test
cargo test --manifest-path src-tauri/Cargo.toml

# Production desktop build
npm run tauri build
```

---

## Architecture & Docs

- [`src/`](./src) — React 19 + TypeScript + Tailwind CSS v4 + Phosphor Icons
- [`src-tauri/`](./src-tauri) — Tauri 2 + Rust + SQLite (WAL / FTS5 / Graph) + MCP Server + Signed Updater
- [`cloud-sync/`](./cloud-sync) — Optional self-hosted Cloudflare Workers + D1 sync backend
- [`website/`](./website) — Static landing page
- [`docs/PRODUCT.md`](./docs/PRODUCT.md) · [`docs/DESIGN.md`](./docs/DESIGN.md) · [`AGENT.md`](./AGENT.md)

## License

Released under the **[MIT + NO CLAUDE License (MITNC-1.0)](./LICENSE)**.
