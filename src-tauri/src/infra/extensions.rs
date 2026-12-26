use crate::domain::{CalendarEvent, ExternalRef, NoteBlock, NotePage, TaskItem};
use crate::error::AppError;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    pub name: String,
    #[serde(default)]
    pub display_name: Option<String>,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub version: Option<String>,
    /// "readonly" | "ask_write"
    #[serde(default = "default_permission")]
    pub permission: String,
    #[serde(default)]
    pub disabled: Option<bool>,
    #[serde(default)]
    pub variables: Vec<String>,
    #[serde(default)]
    pub cli_command: Option<String>,
}

fn default_permission() -> String {
    "readonly".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredPlugin {
    pub dir: String,
    pub name: String,
    pub display_name: String,
    pub description: String,
    pub version: String,
    pub permission: String,
    pub default_disabled: bool,
    pub has_mcp: bool,
    pub mcp_servers: Vec<String>,
    pub has_skill: bool,
    pub skill_summary: Option<String>,
    pub cli_command: Option<String>,
    pub variables: Vec<String>,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionDiscoveryResult {
    pub plugins_dir: String,
    pub plugins: Vec<DiscoveredPlugin>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpToolInfo {
    pub name: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpProbeResult {
    pub ok: bool,
    pub server_name: String,
    pub transport: String,
    pub tools: Vec<McpToolInfo>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionSyncOutput {
    pub ok: bool,
    pub provider: String,
    pub tasks: Vec<TaskItem>,
    pub events: Vec<CalendarEvent>,
    pub notes: Vec<NotePage>,
    pub raw_preview: String,
    pub message: String,
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn today_iso_fallback() -> String {
    // Simple UTC date string YYYY-MM-DD for synced note updatedAt
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let days = (secs / 86_400) as i64;
    // Civil date from days since 1970-01-01 (Howard Hinnant algorithm)
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{year:04}-{m:02}-{d:02}")
}

/// Progressive disclosure: only extract name/description from SKILL.md frontmatter
fn parse_skill_summary(skill_md: &str) -> Option<String> {
    let trimmed = skill_md.trim();
    if let Some(rest) = trimmed.strip_prefix("---") {
        if let Some(end_idx) = rest.find("---") {
            let fm = &rest[..end_idx];
            for line in fm.lines() {
                let l = line.trim();
                if let Some(desc) = l.strip_prefix("description:") {
                    let clean = desc.trim().trim_matches('"').trim_matches('\'');
                    if !clean.is_empty() {
                        return Some(clean.to_string());
                    }
                }
            }
        }
    }
    trimmed
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty() && !l.starts_with('#') && *l != "---")
        .map(|s| s.chars().take(120).collect())
}

pub fn plugins_root(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("plugins")
}

/// Discover Antigravity-style plugin bundles under `<app_data_dir>/plugins/<dir>/`
pub fn discover_plugins(app_data_dir: &Path) -> Result<ExtensionDiscoveryResult, AppError> {
    let root = plugins_root(app_data_dir);
    let _ = fs::create_dir_all(&root);

    let mut plugins = Vec::new();
    let entries = fs::read_dir(&root)
        .map_err(|e| AppError::storage(format!("读取插件目录失败: {e}")))?;

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let dir_name = entry.file_name().to_string_lossy().to_string();
        let manifest_path = path.join("plugin.json");
        if !manifest_path.exists() {
            continue;
        }
        let Ok(raw) = fs::read_to_string(&manifest_path) else {
            continue;
        };
        let Ok(manifest) = serde_json::from_str::<PluginManifest>(&raw) else {
            continue;
        };

        let mcp_path = path.join("mcp_config.json");
        let mut mcp_servers = Vec::new();
        if let Ok(mcp_raw) = fs::read_to_string(&mcp_path) {
            if let Ok(v) = serde_json::from_str::<Value>(&mcp_raw) {
                if let Some(obj) = v.get("mcpServers").and_then(|m| m.as_object()) {
                    mcp_servers.extend(obj.keys().cloned());
                }
            }
        }

        let skill_path = path.join("SKILL.md");
        let skill_summary = fs::read_to_string(&skill_path)
            .ok()
            .and_then(|txt| parse_skill_summary(&txt));

        // Security rule (same as Antigravity): plugins declaring secret variables start disabled
        let default_disabled = manifest.disabled.unwrap_or(!manifest.variables.is_empty());

        plugins.push(DiscoveredPlugin {
            dir: dir_name,
            display_name: manifest
                .display_name
                .clone()
                .unwrap_or_else(|| manifest.name.clone()),
            name: manifest.name,
            description: manifest.description,
            version: manifest.version.unwrap_or_else(|| "0.1.0".into()),
            permission: manifest.permission,
            default_disabled,
            has_mcp: mcp_path.exists(),
            mcp_servers,
            has_skill: skill_path.exists(),
            skill_summary,
            cli_command: manifest.cli_command,
            variables: manifest.variables,
            path: path.to_string_lossy().to_string(),
        });
    }

    plugins.sort_by(|a, b| a.dir.cmp(&b.dir));
    Ok(ExtensionDiscoveryResult {
        plugins_dir: root.to_string_lossy().to_string(),
        plugins,
    })
}

/// Scaffold a clean Antigravity-style plugin bundle template (jira / feishu / custom)
pub fn scaffold_plugin_template(
    app_data_dir: &Path,
    template: &str,
) -> Result<DiscoveredPlugin, AppError> {
    let root = plugins_root(app_data_dir);
    let (dir, manifest, mcp_json, skill_md) = match template {
        "jira" => (
            "jira-mcp",
            json!({
                "name": "jira-mcp",
                "displayName": "Jira (MCP)",
                "description": "通过标准 MCP 协议拉取指派给我的 Jira Issue 并同步为 All Set 待办任务",
                "version": "1.0.0",
                "permission": "ask_write",
                "disabled": true,
                "variables": ["JIRA_URL", "JIRA_EMAIL", "JIRA_API_TOKEN"],
                "cliCommand": ""
            }),
            Some(json!({
                "mcpServers": {
                    "jira": {
                        "command": "npx",
                        "args": ["-y", "@sooperset/mcp-atlassian"],
                        "env": {
                            "JIRA_URL": "${JIRA_URL}",
                            "JIRA_USERNAME": "${JIRA_EMAIL}",
                            "JIRA_API_TOKEN": "${JIRA_API_TOKEN}"
                        }
                    }
                }
            })),
            "---\nname: jira-mcp\ndescription: 使用标准 MCP 拉取我的 Jira 未完成任务，写入状态前需确认。\n---\n\n# Jira MCP Skill\n\n1. 只读拉取：调用 `jira_search`（JQL: `assignee = currentUser() AND resolution = Unresolved`）。\n2. 写入确认：变更 Issue 状态前必须先征得用户确认。\n",
        ),
        "feishu" => (
            "feishu-skill",
            json!({
                "name": "feishu-skill",
                "displayName": "飞书 (MCP / CLI)",
                "description": "通过标准 MCP 或 CLI Skill 同步飞书今日日程会议与待办任务",
                "version": "1.0.0",
                "permission": "readonly",
                "disabled": true,
                "variables": ["FEISHU_APP_ID", "FEISHU_APP_SECRET"],
                "cliCommand": ""
            }),
            Some(json!({
                "mcpServers": {
                    "feishu": {
                        "command": "npx",
                        "args": ["-y", "@larksuiteoapi/lark-mcp", "mcp", "-a", "${FEISHU_APP_ID}", "-s", "${FEISHU_APP_SECRET}"]
                    }
                }
            })),
            "---\nname: feishu-skill\ndescription: 通过标准飞书 MCP / CLI 同步当日会议链接与待办任务。\n---\n\n# 飞书 Skill\n\n- 同步日程时保留飞书视频会议直达链接。\n- 默认只读模式，不主动向群聊发送消息。\n",
        ),
        "github" => (
            "github-mcp",
            json!({
                "name": "github-mcp",
                "displayName": "GitHub (MCP / gh)",
                "description": "拉取指派给我的 GitHub Issue 与待审 PR，同步为 All Set 待办任务",
                "version": "1.0.0",
                "permission": "ask_write",
                "disabled": true,
                "variables": ["GITHUB_PERSONAL_ACCESS_TOKEN"],
                "cliCommand": ""
            }),
            Some(json!({
                "mcpServers": {
                    "github": {
                        "command": "npx",
                        "args": ["-y", "@modelcontextprotocol/server-github"],
                        "env": {
                            "GITHUB_PERSONAL_ACCESS_TOKEN": "${GITHUB_PERSONAL_ACCESS_TOKEN}"
                        }
                    }
                }
            })),
            "---\nname: github-mcp\ndescription: 通过标准 GitHub MCP / gh CLI 拉取我的 Issue 和 PR Review 待办。\n---\n\n# GitHub Skill\n\n- 只读拉取：`is:open assignee:@me` 与 `review-requested:@me`。\n- 写操作（评论/关单/合并）前必须用户确认。\n",
        ),
        "linear" => (
            "linear-mcp",
            json!({
                "name": "linear-mcp",
                "displayName": "Linear (MCP)",
                "description": "同步 Linear 迭代中的指派任务与状态变更",
                "version": "1.0.0",
                "permission": "ask_write",
                "disabled": true,
                "variables": ["LINEAR_API_KEY"],
                "cliCommand": ""
            }),
            Some(json!({
                "mcpServers": {
                    "linear": {
                        "command": "npx",
                        "args": ["-y", "mcp-remote", "https://mcp.linear.app/sse"],
                        "env": {
                            "LINEAR_API_KEY": "${LINEAR_API_KEY}"
                        }
                    }
                }
            })),
            "---\nname: linear-mcp\ndescription: 连接官方 Linear MCP，拉取个人迭代任务并按需回写完成态。\n---\n\n# Linear MCP Skill\n\n- 拉取当前 Cycle 分配给自己的未完成 Issue。\n",
        ),
        "notion" => (
            "notion-mcp",
            json!({
                "name": "notion-mcp",
                "displayName": "Notion (MCP)",
                "description": "连接 Notion MCP，同步数据库任务或检索知识库文档到笔记",
                "version": "1.0.0",
                "permission": "readonly",
                "disabled": true,
                "variables": ["NOTION_TOKEN"],
                "cliCommand": ""
            }),
            Some(json!({
                "mcpServers": {
                    "notion": {
                        "command": "npx",
                        "args": ["-y", "@notionhq/notion-mcp-server"],
                        "env": {
                            "OPENAPI_MCP_HEADERS": "{\"Authorization\":\"Bearer ${NOTION_TOKEN}\",\"Notion-Version\":\"2022-06-28\"}"
                        }
                    }
                }
            })),
            "---\nname: notion-mcp\ndescription: 通过官方 Notion MCP 检索文档或拉取数据库待办。\n---\n\n# Notion MCP Skill\n\n- 默认只读检索，按需将页面摘要转为 All Set 本地 Markdown 笔记。\n",
        ),
        "dingtalk" => (
            "dingtalk-skill",
            json!({
                "name": "dingtalk-skill",
                "displayName": "钉钉 (MCP / CLI)",
                "description": "同步钉钉日程会议、审批待办与工作任务",
                "version": "1.0.0",
                "permission": "readonly",
                "disabled": true,
                "variables": ["DINGTALK_CLIENT_ID", "DINGTALK_CLIENT_SECRET"],
                "cliCommand": ""
            }),
            Some(json!({
                "mcpServers": {
                    "dingtalk": {
                        "command": "npx",
                        "args": ["-y", "dingtalk-mcp"],
                        "env": {
                            "DINGTALK_CLIENT_ID": "${DINGTALK_CLIENT_ID}",
                            "DINGTALK_CLIENT_SECRET": "${DINGTALK_CLIENT_SECRET}"
                        }
                    }
                }
            })),
            "---\nname: dingtalk-skill\ndescription: 同步钉钉当日会议与待办事项，默认只读。\n---\n\n# 钉钉 Skill\n\n- 拉取当日会议日程与待审批任务。\n",
        ),
        "slack" => (
            "slack-mcp",
            json!({
                "name": "slack-mcp",
                "displayName": "Slack (MCP)",
                "description": "把 Slack 收藏/稍后处理消息同步为 All Set 待办",
                "version": "1.0.0",
                "permission": "readonly",
                "disabled": true,
                "variables": ["SLACK_BOT_TOKEN", "SLACK_TEAM_ID"],
                "cliCommand": ""
            }),
            Some(json!({
                "mcpServers": {
                    "slack": {
                        "command": "npx",
                        "args": ["-y", "@modelcontextprotocol/server-slack"],
                        "env": {
                            "SLACK_BOT_TOKEN": "${SLACK_BOT_TOKEN}",
                            "SLACK_TEAM_ID": "${SLACK_TEAM_ID}"
                        }
                    }
                }
            })),
            "---\nname: slack-mcp\ndescription: 通过标准 Slack MCP 将重要消息转为稍后处理待办，默认只读。\n---\n\n# Slack MCP Skill\n\n- 只读拉取，不自动发送频道消息。\n",
        ),
        "gcal" => (
            "google-calendar-mcp",
            json!({
                "name": "google-calendar-mcp",
                "displayName": "Google 日历 (MCP)",
                "description": "同步 Google Calendar 日程与 Google Meet 链接到时间轴",
                "version": "1.0.0",
                "permission": "readonly",
                "disabled": true,
                "variables": ["GOOGLE_OAUTH_CREDENTIALS"],
                "cliCommand": ""
            }),
            Some(json!({
                "mcpServers": {
                    "google-calendar": {
                        "command": "npx",
                        "args": ["-y", "@cocal/google-calendar-mcp"],
                        "env": {
                            "GOOGLE_OAUTH_CREDENTIALS": "${GOOGLE_OAUTH_CREDENTIALS}"
                        }
                    }
                }
            })),
            "---\nname: google-calendar-mcp\ndescription: 通过标准 MCP 拉取 Google 日历会议并附带入会链接。\n---\n\n# Google Calendar MCP Skill\n\n- 同步今日/本周日程到 All Set 原生时间轴。\n",
        ),
        "gitlab" => (
            "gitlab-mcp",
            json!({
                "name": "gitlab-mcp",
                "displayName": "GitLab (MCP)",
                "description": "同步公司自建/云端 GitLab 指派 Issue 与 Merge Request",
                "version": "1.0.0",
                "permission": "ask_write",
                "disabled": true,
                "variables": ["GITLAB_API_URL", "GITLAB_PERSONAL_ACCESS_TOKEN"],
                "cliCommand": ""
            }),
            Some(json!({
                "mcpServers": {
                    "gitlab": {
                        "command": "npx",
                        "args": ["-y", "@modelcontextprotocol/server-gitlab"],
                        "env": {
                            "GITLAB_API_URL": "${GITLAB_API_URL}",
                            "GITLAB_PERSONAL_ACCESS_TOKEN": "${GITLAB_PERSONAL_ACCESS_TOKEN}"
                        }
                    }
                }
            })),
            "---\nname: gitlab-mcp\ndescription: 连接公司自建或官方 GitLab MCP，同步个人 Issue 与 MR 评审。\n---\n\n# GitLab MCP Skill\n\n- 支持私有化部署地址 `GITLAB_API_URL`。\n",
        ),
        _ => (
            "custom-cli-skill",
            json!({
                "name": "custom-cli-skill",
                "displayName": "自定义 CLI Skill",
                "description": "运行任意本地命令，将标准 JSON 输出 { tasks, events, notes } 同步进 All Set",
                "version": "1.0.0",
                "permission": "readonly",
                "disabled": false,
                "variables": [],
                "cliCommand": "node -e \"console.log(JSON.stringify({tasks:[{id:'ext-1',title:'来自标准 CLI Skill 的示例任务',priority:'medium',external:{provider:'custom-cli',externalId:'DEMO-1',label:'CLI-1'}}]}))\""
            }),
            None,
            "---\nname: custom-cli-skill\ndescription: 标准 CLI Skill 示例：输出标准 JSON 自动导入 All Set 原生任务、日程或笔记。\n---\n\n# Custom CLI Skill\n\n只要命令标准输出 JSON：`{\"tasks\":[...],\"events\":[...],\"notes\":[...]}`，All Set 即自动合并。\n",
        ),
    };

    let target_dir = root.join(dir);
    fs::create_dir_all(&target_dir)
        .map_err(|e| AppError::storage(format!("创建插件目录失败: {e}")))?;

    fs::write(
        target_dir.join("plugin.json"),
        serde_json::to_string_pretty(&manifest)
            .map_err(|e| AppError::storage(format!("序列化 plugin.json 失败: {e}")))?,
    )
    .map_err(|e| AppError::storage(format!("写入 plugin.json 失败: {e}")))?;

    if let Some(mcp) = mcp_json {
        fs::write(
            target_dir.join("mcp_config.json"),
            serde_json::to_string_pretty(&mcp)
                .map_err(|e| AppError::storage(format!("序列化 mcp_config.json 失败: {e}")))?,
        )
        .map_err(|e| AppError::storage(format!("写入 mcp_config.json 失败: {e}")))?;
    }

    fs::write(target_dir.join("SKILL.md"), skill_md)
        .map_err(|e| AppError::storage(format!("写入 SKILL.md 失败: {e}")))?;

    let discovered = discover_plugins(app_data_dir)?;
    discovered
        .plugins
        .into_iter()
        .find(|p| p.dir == dir)
        .ok_or_else(|| AppError::storage("插件模板创建后未能发现"))
}

/// Standard MCP Client probe (`initialize` -> `tools/list`) over HTTP or stdio
pub async fn probe_mcp_server(
    server_name: &str,
    command_or_url: &str,
    env_vars: HashMap<String, String>,
) -> Result<McpProbeResult, AppError> {
    let target = command_or_url.trim();
    if target.is_empty() {
        return Err(AppError::storage("请先填写 MCP 启动命令或 HTTP 地址"));
    }

    // Streamable HTTP MCP transport
    if target.starts_with("http://") || target.starts_with("https://") {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(12))
            .user_agent("All Set/0.2")
            .build()
            .map_err(|e| AppError::storage(format!("初始化 HTTP 客户端失败: {e}")))?;

        let init_payload = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": { "name": "all-set", "version": env!("CARGO_PKG_VERSION") }
            }
        });
        let _ = client
            .post(target)
            .header("Content-Type", "application/json")
            .body(init_payload.to_string())
            .send()
            .await;

        let list_payload = json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/list",
            "params": {}
        });
        let resp = client
            .post(target)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json, text/event-stream")
            .body(list_payload.to_string())
            .send()
            .await
            .map_err(|e| AppError::storage(format!("MCP HTTP 请求失败: {e}")))?;

        if !resp.status().is_success() {
            return Err(AppError::storage(format!(
                "MCP 服务返回错误状态 {}",
                resp.status()
            )));
        }
        let body = resp
            .text()
            .await
            .map_err(|e| AppError::storage(format!("读取 MCP 响应失败: {e}")))?;
        let tools = extract_mcp_tools_from_text(&body);
        return Ok(McpProbeResult {
            ok: true,
            server_name: server_name.to_string(),
            transport: "http".to_string(),
            message: format!("已连接 HTTP MCP，发现 {} 个工具", tools.len()),
            tools,
        });
    }

    // Local stdio MCP transport
    let mut cmd = build_shell_command(target);
    for (k, v) in env_vars {
        cmd.env(k, v);
    }
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    let mut child = cmd
        .spawn()
        .map_err(|e| AppError::storage(format!("启动本地 MCP 进程失败: {e}")))?;

    if let Some(mut stdin) = child.stdin.take() {
        let init = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": { "name": "all-set", "version": env!("CARGO_PKG_VERSION") }
            }
        });
        let initialized = json!({
            "jsonrpc": "2.0",
            "method": "notifications/initialized"
        });
        let list_tools = json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/list",
            "params": {}
        });
        let _ = writeln!(stdin, "{init}");
        let _ = writeln!(stdin, "{initialized}");
        let _ = writeln!(stdin, "{list_tools}");
        let _ = stdin.flush();
    }

    let mut tools = Vec::new();
    if let Some(stdout) = child.stdout.take() {
        let reader = BufReader::new(stdout);
        for line in reader.lines().take(20).flatten() {
            let found = extract_mcp_tools_from_text(&line);
            if !found.is_empty() {
                tools = found;
                break;
            }
        }
    }
    let _ = child.kill();
    let _ = child.wait();

    Ok(McpProbeResult {
        ok: true,
        server_name: server_name.to_string(),
        transport: "stdio".to_string(),
        message: format!("stdio MCP 握手完成，发现 {} 个工具", tools.len()),
        tools,
    })
}

fn extract_mcp_tools_from_text(text: &str) -> Vec<McpToolInfo> {
    let mut out = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim().trim_start_matches("data:").trim();
        if !trimmed.starts_with('{') {
            continue;
        }
        let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        if let Some(arr) = val
            .get("result")
            .and_then(|r| r.get("tools"))
            .and_then(|t| t.as_array())
        {
            for item in arr {
                if let Some(name) = item.get("name").and_then(|v| v.as_str()) {
                    let desc = item
                        .get("description")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    out.push(McpToolInfo {
                        name: name.to_string(),
                        description: desc,
                    });
                }
            }
        }
    }
    out
}

fn build_shell_command(command_str: &str) -> Command {
    #[cfg(target_os = "windows")]
    {
        let mut c = Command::new("cmd");
        c.args(["/C", command_str]);
        c
    }
    #[cfg(not(target_os = "windows"))]
    {
        let mut c = Command::new("sh");
        c.args(["-c", command_str]);
        c
    }
}

/// Execute a user-whitelisted CLI Skill command and map standard JSON output into native entities
pub fn run_cli_skill_command(
    provider: &str,
    command_str: &str,
    env_vars: HashMap<String, String>,
) -> Result<ExtensionSyncOutput, AppError> {
    let clean_cmd = command_str.trim();
    if clean_cmd.is_empty() {
        return Err(AppError::storage("该扩展尚未配置可执行命令"));
    }

    let mut cmd = build_shell_command(clean_cmd);
    for (k, v) in env_vars {
        cmd.env(k, v);
    }
    let output = cmd
        .output()
        .map_err(|e| AppError::storage(format!("执行 CLI Skill 失败: {e}")))?;

    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    if !output.status.success() {
        let msg = if stderr.trim().is_empty() {
            stdout.trim().to_string()
        } else {
            stderr.trim().to_string()
        };
        return Err(AppError::storage(format!(
            "CLI Skill 退出码 {:?}: {}",
            output.status.code(),
            msg.chars().take(240).collect::<String>()
        )));
    }

    parse_standard_skill_json(provider, &stdout)
}

/// Parse standard Skill JSON `{ tasks, events, notes }` into native All Set entities
pub fn parse_standard_skill_json(
    provider: &str,
    raw: &str,
) -> Result<ExtensionSyncOutput, AppError> {
    let trimmed = raw.trim();
    let json_slice = if let Some(start) = trimmed.find('{') {
        &trimmed[start..]
    } else {
        trimmed
    };

    let val: Value = serde_json::from_str(json_slice).map_err(|e| {
        AppError::storage(format!(
            "输出不是标准 JSON（需包含 tasks/events/notes）: {e}"
        ))
    })?;

    let ts = now_millis();
    let today = today_iso_fallback();

    let mut tasks = Vec::new();
    if let Some(arr) = val.get("tasks").and_then(|v| v.as_array()) {
        for (idx, item) in arr.iter().enumerate() {
            let Some(title) = item.get("title").and_then(|v| v.as_str()) else {
                continue;
            };
            let ext_id = item
                .get("external")
                .and_then(|e| e.get("externalId"))
                .and_then(|v| v.as_str())
                .or_else(|| item.get("id").and_then(|v| v.as_str()))
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("{provider}-t-{idx}"));

            let ext_url = item
                .get("external")
                .and_then(|e| e.get("url"))
                .and_then(|v| v.as_str())
                .or_else(|| item.get("url").and_then(|v| v.as_str()))
                .map(|s| s.to_string());

            let ext_label = item
                .get("external")
                .and_then(|e| e.get("label"))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| ext_id.clone());

            tasks.push(TaskItem {
                id: format!("ext-{provider}-{ext_id}"),
                title: title.to_string(),
                description: item
                    .get("description")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string()),
                status: item
                    .get("status")
                    .and_then(|v| v.as_str())
                    .unwrap_or("todo")
                    .to_string(),
                completed: item
                    .get("completed")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false),
                priority: item
                    .get("priority")
                    .and_then(|v| v.as_str())
                    .unwrap_or("medium")
                    .to_string(),
                due_date: item
                    .get("dueDate")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string()),
                scheduled_time: item
                    .get("scheduledTime")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string()),
                tags: item
                    .get("tags")
                    .and_then(|v| v.as_array())
                    .map(|a| {
                        a.iter()
                            .filter_map(|x| x.as_str().map(|s| s.to_string()))
                            .collect()
                    })
                    .unwrap_or_else(|| vec![provider.to_string()]),
                subtasks: vec![],
                linked_note_id: None,
                external: Some(ExternalRef {
                    provider: provider.to_string(),
                    external_id: ext_id,
                    url: ext_url,
                    label: Some(ext_label),
                }),
                updated_at: Some(ts),
                deleted_at: None,
                device_id: Some("extension".into()),
            });
        }
    }

    let mut events = Vec::new();
    if let Some(arr) = val.get("events").and_then(|v| v.as_array()) {
        for (idx, item) in arr.iter().enumerate() {
            let Some(title) = item.get("title").and_then(|v| v.as_str()) else {
                continue;
            };
            let ext_id = item
                .get("id")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("{provider}-e-{idx}"));
            events.push(CalendarEvent {
                id: format!("ext-{provider}-{ext_id}"),
                title: title.to_string(),
                date: item
                    .get("date")
                    .and_then(|v| v.as_str())
                    .unwrap_or(&today)
                    .to_string(),
                start_time: item
                    .get("startTime")
                    .and_then(|v| v.as_str())
                    .unwrap_or("10:00")
                    .to_string(),
                end_time: item
                    .get("endTime")
                    .and_then(|v| v.as_str())
                    .unwrap_or("11:00")
                    .to_string(),
                color: item
                    .get("color")
                    .and_then(|v| v.as_str())
                    .unwrap_or("indigo")
                    .to_string(),
                meeting_url: item
                    .get("meetingUrl")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string()),
                linked_task_ids: vec![],
                linked_note_ids: vec![],
                external: Some(ExternalRef {
                    provider: provider.to_string(),
                    external_id: ext_id,
                    url: item
                        .get("url")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string()),
                    label: Some(provider.to_string()),
                }),
                updated_at: Some(ts),
                deleted_at: None,
                device_id: Some("extension".into()),
            });
        }
    }

    let mut notes = Vec::new();
    if let Some(arr) = val.get("notes").and_then(|v| v.as_array()) {
        for (idx, item) in arr.iter().enumerate() {
            let Some(title) = item.get("title").and_then(|v| v.as_str()) else {
                continue;
            };
            let ext_id = item
                .get("id")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("{provider}-n-{idx}"));
            let content = item
                .get("content")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            notes.push(NotePage {
                id: format!("ext-{provider}-{ext_id}"),
                icon: item
                    .get("icon")
                    .and_then(|v| v.as_str())
                    .unwrap_or("🔌")
                    .to_string(),
                title: title.to_string(),
                updated_at: today.clone(),
                blocks: vec![NoteBlock {
                    id: format!("b-{ts}-{idx}"),
                    block_type: "paragraph".into(),
                    content: content.to_string(),
                    checked: None,
                    linked_entity_id: None,
                    updated_at: Some(ts),
                    deleted_at: None,
                    device_id: Some("extension".into()),
                }],
                folder_id: Some("f-work".into()),
                is_favorite: Some(false),
                last_opened_at: Some(ts),
                source_url: item
                    .get("url")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string()),
                external: Some(ExternalRef {
                    provider: provider.to_string(),
                    external_id: ext_id,
                    url: item
                        .get("url")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string()),
                    label: Some(provider.to_string()),
                }),
                deleted_at: None,
                device_id: Some("extension".into()),
            });
        }
    }

    let summary = format!(
        "已从 {} 同步 {} 条任务、{} 条日程、{} 篇笔记",
        provider,
        tasks.len(),
        events.len(),
        notes.len()
    );

    Ok(ExtensionSyncOutput {
        ok: true,
        provider: provider.to_string(),
        tasks,
        events,
        notes,
        raw_preview: trimmed.chars().take(260).collect(),
        message: summary,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_dir(name: &str) -> PathBuf {
        let base = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("test-tmp")
            .join(format!("{name}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        base
    }

    #[test]
    fn scaffolds_and_discovers_antigravity_style_plugin_bundle() {
        let dir = test_dir("ext_scaffold");
        let jira = scaffold_plugin_template(&dir, "jira").unwrap();
        assert_eq!(jira.name, "jira-mcp");
        assert!(jira.has_mcp);
        assert!(jira.has_skill);
        assert!(jira.default_disabled); // secrets -> starts disabled
        assert_eq!(jira.mcp_servers, vec!["jira".to_string()]);

        let custom = scaffold_plugin_template(&dir, "custom").unwrap();
        assert!(!custom.default_disabled);
        assert!(custom.cli_command.is_some());

        for tpl in ["feishu", "github", "gitlab", "linear", "notion", "dingtalk", "slack", "gcal"] {
            let p = scaffold_plugin_template(&dir, tpl).unwrap();
            assert!(p.default_disabled);
            assert!(p.has_mcp);
            assert!(p.has_skill);
        }

        let all = discover_plugins(&dir).unwrap();
        assert_eq!(all.plugins.len(), 10);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_standard_cli_skill_json_into_native_entities() {
        let payload = r#"{
            "tasks": [{
                "id": "PROJ-128",
                "title": "修复飞书日历时区偏移",
                "priority": "high",
                "url": "https://jira.example.com/browse/PROJ-128",
                "external": { "externalId": "PROJ-128", "label": "PROJ-128", "url": "https://jira.example.com/browse/PROJ-128" }
            }],
            "events": [{
                "id": "evt-9",
                "title": "架构评审会",
                "date": "2026-12-26",
                "startTime": "15:00",
                "endTime": "16:00",
                "meetingUrl": "https://vc.feishu.cn/j/123"
            }]
        }"#;

        let out = parse_standard_skill_json("jira", payload).unwrap();
        assert_eq!(out.tasks.len(), 1);
        assert_eq!(out.events.len(), 1);
        assert_eq!(
            out.tasks[0].external.as_ref().unwrap().label.as_deref(),
            Some("PROJ-128")
        );
        assert_eq!(
            out.events[0].meeting_url.as_deref(),
            Some("https://vc.feishu.cn/j/123")
        );
    }
}
