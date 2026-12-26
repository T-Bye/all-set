use crate::domain::{CalendarEvent, ExternalRef, NoteBlock, NotePage, TaskItem};
use crate::error::AppError;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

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
    pub mcp_command: Option<String>,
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
    #[serde(default)]
    pub input_schema: Value,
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
pub struct McpCallResult {
    pub ok: bool,
    pub server_name: String,
    pub tool_name: String,
    pub text: String,
    pub is_error: bool,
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
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let days = (secs / 86_400) as i64;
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

/// Progressive disclosure: extract description from SKILL.md frontmatter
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

/// Extract runnable command or HTTP URL from standard `mcp_config.json`
fn extract_primary_mcp_command(mcp_val: &Value) -> Option<String> {
    let servers = mcp_val.get("mcpServers")?.as_object()?;
    for (_, cfg) in servers {
        if let Some(url) = cfg.get("url").and_then(|v| v.as_str()) {
            let clean = url.trim();
            if !clean.is_empty() {
                return Some(clean.to_string());
            }
        }
        if let Some(cmd) = cfg.get("command").and_then(|v| v.as_str()) {
            let mut parts = vec![cmd.trim().to_string()];
            if let Some(args) = cfg.get("args").and_then(|v| v.as_array()) {
                for a in args {
                    if let Some(s) = a.as_str() {
                        parts.push(s.to_string());
                    }
                }
            }
            let joined = parts.join(" ").trim().to_string();
            if !joined.is_empty() {
                return Some(joined);
            }
        }
    }
    None
}

/// Expand `${VAR_NAME}` placeholders in command/URL using local secrets (or OS env)
/// so cross-platform commands work identically on Windows `cmd /C` and Unix `sh -c`.
pub fn expand_command_placeholders(
    input: &str,
    env_vars: &HashMap<String, String>,
) -> Result<String, AppError> {
    let mut out = String::with_capacity(input.len());
    let mut missing: Vec<String> = Vec::new();
    let bytes = input.as_bytes();
    let mut i = 0;

    while i < bytes.len() {
        if bytes[i] == b'$' && i + 1 < bytes.len() && bytes[i + 1] == b'{' {
            if let Some(rel_end) = input[i + 2..].find('}') {
                let var_name = input[i + 2..i + 2 + rel_end].trim();
                if !var_name.is_empty()
                    && var_name
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || c == '_')
                {
                    let resolved = env_vars
                        .get(var_name)
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                        .or_else(|| {
                            std::env::var(var_name)
                                .ok()
                                .map(|s| s.trim().to_string())
                                .filter(|s| !s.is_empty())
                        });
                    match resolved {
                        Some(val) => out.push_str(&val),
                        None => {
                            if !missing.iter().any(|m| m == var_name) {
                                missing.push(var_name.to_string());
                            }
                        }
                    }
                    i = i + 2 + rel_end + 1;
                    continue;
                }
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }

    if !missing.is_empty() {
        return Err(AppError::storage(format!(
            "请先点击「密钥」填写必填项：{}",
            missing.join("、")
        )));
    }
    Ok(out)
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
        let mut mcp_command = None;
        if let Ok(mcp_raw) = fs::read_to_string(&mcp_path) {
            if let Ok(v) = serde_json::from_str::<Value>(&mcp_raw) {
                if let Some(obj) = v.get("mcpServers").and_then(|m| m.as_object()) {
                    mcp_servers.extend(obj.keys().cloned());
                }
                mcp_command = extract_primary_mcp_command(&v);
            }
        }

        let skill_path = path.join("SKILL.md");
        let skill_summary = fs::read_to_string(&skill_path)
            .ok()
            .and_then(|txt| parse_skill_summary(&txt));

        let default_disabled = manifest.disabled.unwrap_or(!manifest.variables.is_empty());

        plugins.push(DiscoveredPlugin {
            dir: dir_name,
            display_name: manifest
                .display_name
                .clone()
                .unwrap_or_else(|| manifest.name.clone()),
            name: manifest.name,
            description: manifest.description,
            version: manifest.version.unwrap_or_else(|| "1.0.0".into()),
            permission: manifest.permission,
            default_disabled,
            has_mcp: mcp_path.exists(),
            mcp_servers,
            mcp_command,
            has_skill: skill_path.exists(),
            skill_summary,
            cli_command: manifest
                .cli_command
                .filter(|s| !s.trim().is_empty()),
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

/// Scaffold verified, real, directly usable MCP / CLI Skill plugin templates
pub fn scaffold_plugin_template(
    app_data_dir: &Path,
    template: &str,
) -> Result<DiscoveredPlugin, AppError> {
    let root = plugins_root(app_data_dir);
    let (dir, manifest, mcp_json, skill_md) = match template {
        "filesystem" => (
            "filesystem-mcp",
            json!({
                "name": "filesystem-mcp",
                "displayName": "本地文件夹 (MCP)",
                "description": "免密钥即刻可用：通过官方 Filesystem MCP 读写指定目录中的文档与笔记",
                "version": "1.0.0",
                "permission": "readonly",
                "disabled": false,
                "variables": [],
                "cliCommand": ""
            }),
            Some(json!({
                "mcpServers": {
                    "filesystem": {
                        "command": "npx",
                        "args": ["-y", "@modelcontextprotocol/server-filesystem", "."]
                    }
                }
            })),
            "---\nname: filesystem-mcp\ndescription: 官方 Filesystem MCP，无需密钥即可直接连接测试，支持浏览与读取指定目录文件。\n---\n\n# 本地文件夹 MCP\n\n- 无需任何 API Key，点击「测试连接」即可直接握手并返回 18 个文件工具。\n",
        ),
        "jira" => (
            "jira-mcp",
            json!({
                "name": "jira-mcp",
                "displayName": "Jira (MCP)",
                "description": "通过 @aashari/mcp-server-atlassian-jira 拉取指派给我的 Jira Issue",
                "version": "1.0.0",
                "permission": "ask_write",
                "disabled": true,
                "variables": ["ATLASSIAN_SITE_NAME", "ATLASSIAN_USER_EMAIL", "ATLASSIAN_API_TOKEN"],
                "cliCommand": ""
            }),
            Some(json!({
                "mcpServers": {
                    "jira": {
                        "command": "npx",
                        "args": ["-y", "@aashari/mcp-server-atlassian-jira"],
                        "env": {
                            "ATLASSIAN_SITE_NAME": "${ATLASSIAN_SITE_NAME}",
                            "ATLASSIAN_USER_EMAIL": "${ATLASSIAN_USER_EMAIL}",
                            "ATLASSIAN_API_TOKEN": "${ATLASSIAN_API_TOKEN}"
                        }
                    }
                }
            })),
            "---\nname: jira-mcp\ndescription: 使用已验证的 @aashari/mcp-server-atlassian-jira 连接 Jira Cloud，查询项目与个人未完成 Issue。\n---\n\n# Jira MCP\n\n- `ATLASSIAN_SITE_NAME` 填域名子前缀（如 `https://mycompany.atlassian.net` 填 `mycompany`）。\n- 写入变更前需经用户确认。\n",
        ),
        "feishu" => (
            "feishu-mcp",
            json!({
                "name": "feishu-mcp",
                "displayName": "飞书 (MCP)",
                "description": "通过飞书官方 @larksuiteoapi/lark-mcp 同步日程、文档与待办",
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
            "---\nname: feishu-mcp\ndescription: 通过飞书官方 OpenAPI MCP 同步日程会议链接与待办任务。\n---\n\n# 飞书 MCP\n\n- 请在「密钥」中填写飞书自建应用的 `FEISHU_APP_ID` 与 `FEISHU_APP_SECRET`。\n",
        ),
        "github" => (
            "github-mcp",
            json!({
                "name": "github-mcp",
                "displayName": "GitHub (MCP)",
                "description": "通过官方 @modelcontextprotocol/server-github 拉取指派的 Issue 与 PR",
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
            "---\nname: github-mcp\ndescription: 官方 GitHub MCP，拉取个人 Issue、PR 评审与仓库动态。\n---\n\n# GitHub MCP\n\n- 请在「密钥」中填写 `GITHUB_PERSONAL_ACCESS_TOKEN`。\n",
        ),
        "gitlab" => (
            "gitlab-mcp",
            json!({
                "name": "gitlab-mcp",
                "displayName": "GitLab (MCP)",
                "description": "通过官方 @modelcontextprotocol/server-gitlab 同步自建或云端 Issue / MR",
                "version": "1.0.0",
                "permission": "ask_write",
                "disabled": true,
                "variables": ["GITLAB_PERSONAL_ACCESS_TOKEN", "GITLAB_API_URL"],
                "cliCommand": ""
            }),
            Some(json!({
                "mcpServers": {
                    "gitlab": {
                        "command": "npx",
                        "args": ["-y", "@modelcontextprotocol/server-gitlab"],
                        "env": {
                            "GITLAB_PERSONAL_ACCESS_TOKEN": "${GITLAB_PERSONAL_ACCESS_TOKEN}",
                            "GITLAB_API_URL": "${GITLAB_API_URL}"
                        }
                    }
                }
            })),
            "---\nname: gitlab-mcp\ndescription: 官方 GitLab MCP，支持官方与自建部署地址。\n---\n\n# GitLab MCP\n\n- 填写 `GITLAB_PERSONAL_ACCESS_TOKEN`，自建实例填 `GITLAB_API_URL`（如 `https://gitlab.company.com/api/v4`）。\n",
        ),
        "linear" => (
            "linear-mcp",
            json!({
                "name": "linear-mcp",
                "displayName": "Linear (HTTP MCP)",
                "description": "直连 Linear 官方 Streamable HTTP MCP，同步当前迭代个人任务",
                "version": "1.0.0",
                "permission": "ask_write",
                "disabled": true,
                "variables": ["LINEAR_API_KEY"],
                "cliCommand": ""
            }),
            Some(json!({
                "mcpServers": {
                    "linear": {
                        "url": "https://mcp.linear.app/mcp"
                    }
                }
            })),
            "---\nname: linear-mcp\ndescription: 直连官方 Streamable HTTP 端点 https://mcp.linear.app/mcp，无需本地 npx。\n---\n\n# Linear HTTP MCP\n\n- 在「密钥」中填写 `LINEAR_API_KEY`（All Set 会自动附带 Bearer 认证头）。\n",
        ),
        "notion" => (
            "notion-mcp",
            json!({
                "name": "notion-mcp",
                "displayName": "Notion (MCP)",
                "description": "通过官方 @notionhq/notion-mcp-server 检索知识库与数据库待办",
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
                            "NOTION_TOKEN": "${NOTION_TOKEN}"
                        }
                    }
                }
            })),
            "---\nname: notion-mcp\ndescription: 官方 Notion MCP v2，使用 NOTION_TOKEN（ntn_...）直连。\n---\n\n# Notion MCP\n\n- 请在「密钥」中填写 `NOTION_TOKEN`，并在 Notion 页面中将目标页面授权给该 Integration。\n",
        ),
        "dingtalk" => (
            "dingtalk-mcp",
            json!({
                "name": "dingtalk-mcp",
                "displayName": "钉钉 (MCP)",
                "description": "通过钉钉官方 dingtalk-mcp 同步日程、通讯录与工作待办",
                "version": "1.0.0",
                "permission": "readonly",
                "disabled": true,
                "variables": ["DINGTALK_Client_ID", "DINGTALK_Client_Secret", "ACTIVE_PROFILES"],
                "cliCommand": ""
            }),
            Some(json!({
                "mcpServers": {
                    "dingtalk": {
                        "command": "npx",
                        "args": ["-y", "dingtalk-mcp"],
                        "env": {
                            "DINGTALK_Client_ID": "${DINGTALK_Client_ID}",
                            "DINGTALK_Client_Secret": "${DINGTALK_Client_Secret}",
                            "ACTIVE_PROFILES": "${ACTIVE_PROFILES}"
                        }
                    }
                }
            })),
            "---\nname: dingtalk-mcp\ndescription: 官方钉钉 MCP，使用 DINGTALK_Client_ID 与 DINGTALK_Client_Secret 认证。\n---\n\n# 钉钉 MCP\n\n- 注意大小写：`DINGTALK_Client_ID` 与 `DINGTALK_Client_Secret`，可选 `ACTIVE_PROFILES=dingtalk-calendar,dingtalk-tasks`。\n",
        ),
        "slack" => (
            "slack-mcp",
            json!({
                "name": "slack-mcp",
                "displayName": "Slack (MCP)",
                "description": "通过官方 @modelcontextprotocol/server-slack 将重要消息同步为待办",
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
            "---\nname: slack-mcp\ndescription: 官方 Slack MCP，默认只读拉取频道与收藏消息。\n---\n\n# Slack MCP\n\n- 填写 `SLACK_BOT_TOKEN`（`xoxb-...`）与 `SLACK_TEAM_ID`（`T...`）。\n",
        ),
        "gcal" => (
            "google-calendar-mcp",
            json!({
                "name": "google-calendar-mcp",
                "displayName": "Google 日历 (MCP)",
                "description": "通过 @cocal/google-calendar-mcp 同步 Google 日程与 Meet 会议链接",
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
            "---\nname: google-calendar-mcp\ndescription: 连接 Google Calendar MCP，同步会议与 Meet 链接。\n---\n\n# Google Calendar MCP\n\n- 在「密钥」中填写 `GOOGLE_OAUTH_CREDENTIALS` 指向本机 OAuth JSON 文件路径。\n",
        ),
        _ => (
            "custom-cli-skill",
            json!({
                "name": "custom-cli-skill",
                "displayName": "本地 CLI 示例",
                "description": "免密钥即刻可用：运行任意本地命令，将 JSON 输出 { tasks, events, notes } 直接同步进 All Set",
                "version": "1.0.0",
                "permission": "readonly",
                "disabled": false,
                "variables": [],
                "cliCommand": "node -e \"console.log(JSON.stringify({tasks:[{id:'demo-1',title:'来自本地 CLI 的同步任务',priority:'medium',external:{provider:'custom-cli',externalId:'CLI-1',label:'CLI-1'}}]}))\""
            }),
            None,
            "---\nname: custom-cli-skill\ndescription: 标准 CLI Skill 示例：免密钥即点即同步，输出标准 JSON 自动导入任务、日程或笔记。\n---\n\n# 本地 CLI Skill\n\n只要命令标准输出 JSON：`{\"tasks\":[...],\"events\":[...],\"notes\":[...]}`，All Set 即自动合并。\n",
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

fn resolve_bearer_header(env_vars: &HashMap<String, String>) -> Option<String> {
    if let Some(auth) = env_vars.get("Authorization").or_else(|| env_vars.get("AUTHORIZATION")) {
        let trimmed = auth.trim();
        if !trimmed.is_empty() {
            return Some(if trimmed.contains(' ') {
                trimmed.to_string()
            } else {
                format!("Bearer {trimmed}")
            });
        }
    }
    for key in [
        "MCP_AUTH_TOKEN",
        "LINEAR_API_KEY",
        "BEARER_TOKEN",
        "API_TOKEN",
        "NOTION_TOKEN",
    ] {
        if let Some(val) = env_vars.get(key) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return Some(format!("Bearer {trimmed}"));
            }
        }
    }
    None
}

/// Standard MCP Client probe (`initialize` -> `notifications/initialized` -> `tools/list`)
/// over Streamable HTTP or stdio with strict timeout, stderr diagnostics, and honest error reporting.
pub async fn probe_mcp_server(
    server_name: &str,
    command_or_url: &str,
    env_vars: HashMap<String, String>,
) -> Result<McpProbeResult, AppError> {
    let raw_target = command_or_url.trim();
    if raw_target.is_empty() {
        return Err(AppError::storage("请先填写 MCP 启动命令或 HTTP 地址"));
    }

    let target = expand_command_placeholders(raw_target, &env_vars)?;

    // Streamable HTTP MCP transport
    if target.starts_with("http://") || target.starts_with("https://") {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .user_agent("All Set/0.2")
            .build()
            .map_err(|e| AppError::storage(format!("初始化 HTTP 客户端失败: {e}")))?;

        let bearer = resolve_bearer_header(&env_vars);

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

        let mut init_req = client
            .post(&target)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json, text/event-stream")
            .body(init_payload.to_string());
        if let Some(ref auth) = bearer {
            init_req = init_req.header("Authorization", auth);
        }

        let init_resp = init_req
            .send()
            .await
            .map_err(|e| AppError::storage(format!("MCP HTTP 连接失败: {e}")))?;

        if init_resp.status().as_u16() == 401 || init_resp.status().as_u16() == 403 {
            return Err(AppError::storage(
                "MCP 服务认证失败（HTTP 401/403），请先点击「密钥」填写正确的 API Key 或令牌",
            ));
        }
        if !init_resp.status().is_success() {
            let status = init_resp.status();
            let err_body = init_resp.text().await.unwrap_or_default();
            let hint: String = err_body.trim().chars().take(160).collect();
            return Err(AppError::storage(format!(
                "MCP 服务握手失败（HTTP {status}）{}",
                if hint.is_empty() {
                    String::new()
                } else {
                    format!(": {hint}")
                }
            )));
        }

        let session_id = init_resp
            .headers()
            .get("mcp-session-id")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_string());
        let init_body = init_resp.text().await.unwrap_or_default();
        if let Some(err_msg) = extract_jsonrpc_error(&init_body) {
            return Err(AppError::storage(format!("MCP initialize 返回错误: {err_msg}")));
        }

        // Send notifications/initialized (best-effort)
        let mut notif_req = client
            .post(&target)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json, text/event-stream")
            .body(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }).to_string());
        if let Some(ref auth) = bearer {
            notif_req = notif_req.header("Authorization", auth);
        }
        if let Some(ref sid) = session_id {
            notif_req = notif_req.header("Mcp-Session-Id", sid);
        }
        let _ = notif_req.send().await;

        let list_payload = json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/list",
            "params": {}
        });
        let mut list_req = client
            .post(&target)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json, text/event-stream")
            .body(list_payload.to_string());
        if let Some(ref auth) = bearer {
            list_req = list_req.header("Authorization", auth);
        }
        if let Some(ref sid) = session_id {
            list_req = list_req.header("Mcp-Session-Id", sid);
        }

        let resp = list_req
            .send()
            .await
            .map_err(|e| AppError::storage(format!("MCP tools/list 请求失败: {e}")))?;

        if !resp.status().is_success() {
            return Err(AppError::storage(format!(
                "MCP tools/list 返回错误状态 {}",
                resp.status()
            )));
        }
        let body = resp
            .text()
            .await
            .map_err(|e| AppError::storage(format!("读取 MCP 响应失败: {e}")))?;
        if let Some(err_msg) = extract_jsonrpc_error(&body) {
            return Err(AppError::storage(format!("MCP tools/list 错误: {err_msg}")));
        }
        let (has_valid_rpc, tools) = parse_mcp_payload(&body);
        if !has_valid_rpc && tools.is_empty() {
            return Err(AppError::storage(
                "远端接口未返回标准 MCP JSON-RPC 响应，请检查地址是否正确",
            ));
        }
        return Ok(McpProbeResult {
            ok: true,
            server_name: server_name.to_string(),
            transport: "http".to_string(),
            message: format!("已连通 HTTP MCP，发现 {} 个可用工具", tools.len()),
            tools,
        });
    }

    // Local stdio MCP transport (with real timeout & stderr diagnostics)
    let server_name_owned = server_name.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        probe_stdio_blocking(&server_name_owned, &target, env_vars)
    })
    .await
    .map_err(|e| AppError::storage(format!("MCP 探活任务异常: {e}")))?
}

fn probe_stdio_blocking(
    server_name: &str,
    target: &str,
    env_vars: HashMap<String, String>,
) -> Result<McpProbeResult, AppError> {
    let mut cmd = build_shell_command(target);
    for (k, v) in env_vars {
        if !v.trim().is_empty() {
            cmd.env(k, v);
        }
    }
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| AppError::storage(format!("启动本地 MCP 进程失败（请确认已安装 Node.js / npx）: {e}")))?;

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

    let stderr_handle = child.stderr.take().map(|mut stderr| {
        thread::spawn(move || {
            let mut buf = String::new();
            let _ = stderr.read_to_string(&mut buf);
            buf
        })
    });

    let (tx, rx) = mpsc::channel::<String>();
    if let Some(stdout) = child.stdout.take() {
        thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines().take(64).flatten() {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
    }

    let deadline = Instant::now() + Duration::from_secs(25);
    let mut saw_initialize_ok = false;
    let mut saw_tools_list = false;
    let mut tools: Vec<McpToolInfo> = Vec::new();
    let mut rpc_error: Option<String> = None;

    while Instant::now() < deadline {
        let remain = deadline.saturating_duration_since(Instant::now());
        match rx.recv_timeout(remain.min(Duration::from_millis(500))) {
            Ok(line) => {
                if let Some(err) = extract_jsonrpc_error(&line) {
                    rpc_error = Some(err);
                    break;
                }
                let (valid_rpc, found_tools) = parse_mcp_payload(&line);
                if valid_rpc {
                    if line.contains("\"id\":1") || line.contains("\"serverInfo\"") {
                        saw_initialize_ok = true;
                    }
                    if line.contains("\"tools\"") || line.contains("\"id\":2") {
                        saw_tools_list = true;
                        tools = found_tools;
                        break;
                    }
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if let Ok(Some(_)) = child.try_wait() {
                    // Drain any final buffered stdout lines
                    while let Ok(line) = rx.try_recv() {
                        if let Some(err) = extract_jsonrpc_error(&line) {
                            rpc_error = Some(err);
                        }
                        let (valid_rpc, found_tools) = parse_mcp_payload(&line);
                        if valid_rpc && (line.contains("\"tools\"") || line.contains("\"id\":2")) {
                            saw_tools_list = true;
                            tools = found_tools;
                        }
                    }
                    break;
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }

    let _ = child.kill();
    let _ = child.wait();

    let stderr_text = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();

    if let Some(err) = rpc_error {
        return Err(AppError::storage(format!("MCP 服务返回错误: {err}")));
    }

    if saw_tools_list || saw_initialize_ok {
        return Ok(McpProbeResult {
            ok: true,
            server_name: server_name.to_string(),
            transport: "stdio".to_string(),
            message: format!("已连通本地 MCP，发现 {} 个可用工具", tools.len()),
            tools,
        });
    }

    let diag: String = stderr_text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .rev()
        .take(3)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect::<Vec<_>>()
        .join(" | ");
    let diag_short: String = diag.chars().take(220).collect();

    if diag_short.is_empty() {
        Err(AppError::storage(
            "MCP 连接超时或未收到握手响应，请检查命令参数、网络与必填密钥是否正确",
        ))
    } else {
        Err(AppError::storage(format!("MCP 启动失败：{diag_short}")))
    }
}

fn extract_jsonrpc_error(text: &str) -> Option<String> {
    for line in text.lines() {
        let trimmed = line.trim().trim_start_matches("data:").trim();
        if !trimmed.starts_with('{') {
            continue;
        }
        let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        if let Some(err) = val.get("error") {
            if let Some(msg) = err.get("message").and_then(|v| v.as_str()) {
                return Some(msg.to_string());
            }
            return Some(err.to_string());
        }
    }
    None
}

fn parse_mcp_payload(text: &str) -> (bool, Vec<McpToolInfo>) {
    let mut valid_rpc = false;
    let mut out = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim().trim_start_matches("data:").trim();
        if !trimmed.starts_with('{') {
            continue;
        }
        let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        if val.get("jsonrpc").and_then(|v| v.as_str()) == Some("2.0") && val.get("result").is_some()
        {
            valid_rpc = true;
        }
        if let Some(arr) = val
            .get("result")
            .and_then(|r| r.get("tools"))
            .and_then(|t| t.as_array())
        {
            valid_rpc = true;
            for item in arr {
                if let Some(name) = item.get("name").and_then(|v| v.as_str()) {
                    let desc = item
                        .get("description")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let input_schema = item
                        .get("inputSchema")
                        .cloned()
                        .unwrap_or_else(|| json!({ "type": "object", "properties": {} }));
                    out.push(McpToolInfo {
                        name: name.to_string(),
                        description: desc,
                        input_schema,
                    });
                }
            }
        }
    }
    (valid_rpc, out)
}

fn extract_mcp_call_result(text: &str) -> Option<(bool, String)> {
    for line in text.lines() {
        let trimmed = line.trim().trim_start_matches("data:").trim();
        if !trimmed.starts_with('{') {
            continue;
        }
        let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        let is_call_id = val.get("id").and_then(|v| v.as_i64()) == Some(2);
        let Some(result) = val.get("result") else {
            continue;
        };
        if !is_call_id && result.get("content").is_none() && result.get("structuredContent").is_none()
        {
            continue;
        }
        let is_error = result
            .get("isError")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let mut parts: Vec<String> = Vec::new();
        if let Some(content_arr) = result.get("content").and_then(|c| c.as_array()) {
            for item in content_arr {
                if let Some(t) = item.get("text").and_then(|v| v.as_str()) {
                    parts.push(t.to_string());
                } else if let Some(res_text) = item
                    .get("resource")
                    .and_then(|r| r.get("text"))
                    .and_then(|v| v.as_str())
                {
                    parts.push(res_text.to_string());
                } else {
                    parts.push(item.to_string());
                }
            }
        }
        if parts.is_empty() {
            if let Some(sc) = result.get("structuredContent") {
                parts.push(sc.to_string());
            } else {
                parts.push(result.to_string());
            }
        }
        return Some((is_error, parts.join("\n")));
    }
    None
}

/// Real MCP `tools/call` invocation over Streamable HTTP or local stdio
pub async fn call_mcp_tool(
    server_name: &str,
    command_or_url: &str,
    env_vars: HashMap<String, String>,
    tool_name: &str,
    arguments: Value,
) -> Result<McpCallResult, AppError> {
    let raw_target = command_or_url.trim();
    if raw_target.is_empty() {
        return Err(AppError::storage("请先填写 MCP 启动命令或 HTTP 地址"));
    }
    if tool_name.trim().is_empty() {
        return Err(AppError::storage("工具名称不能为空"));
    }
    let target = expand_command_placeholders(raw_target, &env_vars)?;
    let args_val = if arguments.is_object() {
        arguments
    } else {
        json!({})
    };

    if target.starts_with("http://") || target.starts_with("https://") {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .user_agent("All Set/0.2")
            .build()
            .map_err(|e| AppError::storage(format!("初始化 HTTP 客户端失败: {e}")))?;

        let bearer = resolve_bearer_header(&env_vars);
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
        let mut init_req = client
            .post(&target)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json, text/event-stream")
            .body(init_payload.to_string());
        if let Some(ref auth) = bearer {
            init_req = init_req.header("Authorization", auth);
        }
        let init_resp = init_req
            .send()
            .await
            .map_err(|e| AppError::storage(format!("MCP HTTP 连接失败: {e}")))?;
        if init_resp.status().as_u16() == 401 || init_resp.status().as_u16() == 403 {
            return Err(AppError::storage("MCP 认证失败（401/403），请检查密钥"));
        }
        let session_id = init_resp
            .headers()
            .get("mcp-session-id")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_string());

        let mut notif_req = client
            .post(&target)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json, text/event-stream")
            .body(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }).to_string());
        if let Some(ref auth) = bearer {
            notif_req = notif_req.header("Authorization", auth);
        }
        if let Some(ref sid) = session_id {
            notif_req = notif_req.header("Mcp-Session-Id", sid);
        }
        let _ = notif_req.send().await;

        let call_payload = json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {
                "name": tool_name,
                "arguments": args_val
            }
        });
        let mut call_req = client
            .post(&target)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json, text/event-stream")
            .body(call_payload.to_string());
        if let Some(ref auth) = bearer {
            call_req = call_req.header("Authorization", auth);
        }
        if let Some(ref sid) = session_id {
            call_req = call_req.header("Mcp-Session-Id", sid);
        }

        let resp = call_req
            .send()
            .await
            .map_err(|e| AppError::storage(format!("MCP tools/call 请求失败: {e}")))?;
        if !resp.status().is_success() {
            return Err(AppError::storage(format!(
                "MCP tools/call 返回错误状态 {}",
                resp.status()
            )));
        }
        let body = resp
            .text()
            .await
            .map_err(|e| AppError::storage(format!("读取 MCP 响应失败: {e}")))?;
        if let Some(err) = extract_jsonrpc_error(&body) {
            return Err(AppError::storage(format!("MCP 工具返回错误: {err}")));
        }
        let (is_error, out_text) = extract_mcp_call_result(&body)
            .ok_or_else(|| AppError::storage("MCP 未返回有效的 tools/call 结果"))?;
        return Ok(McpCallResult {
            ok: !is_error,
            server_name: server_name.to_string(),
            tool_name: tool_name.to_string(),
            message: if is_error {
                format!("{} · {} 执行返回错误", server_name, tool_name)
            } else {
                format!("已调用 {} · {}", server_name, tool_name)
            },
            text: out_text,
            is_error,
        });
    }

    let server_name_owned = server_name.to_string();
    let tool_name_owned = tool_name.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        call_stdio_tool_blocking(
            &server_name_owned,
            &target,
            env_vars,
            &tool_name_owned,
            args_val,
        )
    })
    .await
    .map_err(|e| AppError::storage(format!("MCP 调用任务异常: {e}")))?
}

fn call_stdio_tool_blocking(
    server_name: &str,
    target: &str,
    env_vars: HashMap<String, String>,
    tool_name: &str,
    arguments: Value,
) -> Result<McpCallResult, AppError> {
    let mut cmd = build_shell_command(target);
    for (k, v) in env_vars {
        if !v.trim().is_empty() {
            cmd.env(k, v);
        }
    }
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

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
        let call_req = json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {
                "name": tool_name,
                "arguments": arguments
            }
        });
        let _ = writeln!(stdin, "{init}");
        let _ = writeln!(stdin, "{initialized}");
        let _ = writeln!(stdin, "{call_req}");
        let _ = stdin.flush();
    }

    let stderr_handle = child.stderr.take().map(|mut stderr| {
        thread::spawn(move || {
            let mut buf = String::new();
            let _ = stderr.read_to_string(&mut buf);
            buf
        })
    });

    let (tx, rx) = mpsc::channel::<String>();
    if let Some(stdout) = child.stdout.take() {
        thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines().take(64).flatten() {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
    }

    let deadline = Instant::now() + Duration::from_secs(30);
    let mut result_pair: Option<(bool, String)> = None;
    let mut rpc_error: Option<String> = None;

    while Instant::now() < deadline {
        let remain = deadline.saturating_duration_since(Instant::now());
        match rx.recv_timeout(remain.min(Duration::from_millis(500))) {
            Ok(line) => {
                if let Some(err) = extract_jsonrpc_error(&line) {
                    rpc_error = Some(err);
                    break;
                }
                if let Some(pair) = extract_mcp_call_result(&line) {
                    result_pair = Some(pair);
                    break;
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if let Ok(Some(_)) = child.try_wait() {
                    while let Ok(line) = rx.try_recv() {
                        if let Some(err) = extract_jsonrpc_error(&line) {
                            rpc_error = Some(err);
                        }
                        if let Some(pair) = extract_mcp_call_result(&line) {
                            result_pair = Some(pair);
                        }
                    }
                    break;
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }

    let _ = child.kill();
    let _ = child.wait();

    let stderr_text = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();

    if let Some(err) = rpc_error {
        return Err(AppError::storage(format!("MCP 工具返回错误: {err}")));
    }

    if let Some((is_error, text)) = result_pair {
        return Ok(McpCallResult {
            ok: !is_error,
            server_name: server_name.to_string(),
            tool_name: tool_name.to_string(),
            message: if is_error {
                format!("{} · {} 执行返回错误", server_name, tool_name)
            } else {
                format!("已调用 {} · {}", server_name, tool_name)
            },
            text,
            is_error,
        });
    }

    let diag: String = stderr_text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .rev()
        .take(3)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect::<Vec<_>>()
        .join(" | ");
    let diag_short: String = diag.chars().take(220).collect();

    if diag_short.is_empty() {
        Err(AppError::storage("MCP 工具调用超时或未返回结果"))
    } else {
        Err(AppError::storage(format!("MCP 工具调用失败：{diag_short}")))
    }
}

fn build_shell_command(command_str: &str) -> Command {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut c = Command::new("cmd");
        c.arg("/C");
        c.raw_arg(command_str);
        c.creation_flags(CREATE_NO_WINDOW);
        c
    }
    #[cfg(not(target_os = "windows"))]
    {
        let mut c = Command::new("sh");
        c.args(["-c", command_str]);
        c
    }
}

/// Execute a user-connected CLI Skill command and map standard JSON output into native entities
pub fn run_cli_skill_command(
    provider: &str,
    command_str: &str,
    env_vars: HashMap<String, String>,
) -> Result<ExtensionSyncOutput, AppError> {
    let raw_cmd = command_str.trim();
    if raw_cmd.is_empty() {
        return Err(AppError::storage("该工具尚未填写可执行命令"));
    }

    let clean_cmd = expand_command_placeholders(raw_cmd, &env_vars)?;

    let mut cmd = build_shell_command(&clean_cmd);
    for (k, v) in env_vars {
        if !v.trim().is_empty() {
            cmd.env(k, v);
        }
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
                repeat: None,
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
                reminder_minutes: None,
                repeat: None,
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
    fn scaffolds_and_discovers_all_verified_plugin_bundles() {
        let dir = test_dir("ext_scaffold");
        let fs_pl = scaffold_plugin_template(&dir, "filesystem").unwrap();
        assert!(!fs_pl.default_disabled);
        assert!(fs_pl.has_mcp);
        assert_eq!(
            fs_pl.mcp_command.as_deref(),
            Some("npx -y @modelcontextprotocol/server-filesystem .")
        );

        let jira = scaffold_plugin_template(&dir, "jira").unwrap();
        assert_eq!(jira.name, "jira-mcp");
        assert!(jira.default_disabled);
        assert_eq!(
            jira.mcp_command.as_deref(),
            Some("npx -y @aashari/mcp-server-atlassian-jira")
        );
        assert!(jira.variables.contains(&"ATLASSIAN_SITE_NAME".to_string()));

        let linear = scaffold_plugin_template(&dir, "linear").unwrap();
        assert_eq!(
            linear.mcp_command.as_deref(),
            Some("https://mcp.linear.app/mcp")
        );

        let custom = scaffold_plugin_template(&dir, "custom").unwrap();
        assert!(!custom.default_disabled);
        assert!(custom.cli_command.is_some());

        for tpl in ["feishu", "github", "gitlab", "notion", "dingtalk", "slack", "gcal"] {
            let p = scaffold_plugin_template(&dir, tpl).unwrap();
            assert!(p.default_disabled);
            assert!(p.has_mcp);
            assert!(p.has_skill);
            assert!(p.mcp_command.is_some(), "template {tpl} must expose mcp_command");
        }

        let all = discover_plugins(&dir).unwrap();
        assert_eq!(all.plugins.len(), 11);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn expands_command_placeholders_and_rejects_missing_vars() {
        let mut env = HashMap::new();
        env.insert("FEISHU_APP_ID".into(), "cli_abc".into());
        env.insert("FEISHU_APP_SECRET".into(), "sec_123".into());
        let expanded = expand_command_placeholders(
            "npx -y @larksuiteoapi/lark-mcp mcp -a ${FEISHU_APP_ID} -s ${FEISHU_APP_SECRET}",
            &env,
        )
        .unwrap();
        assert_eq!(
            expanded,
            "npx -y @larksuiteoapi/lark-mcp mcp -a cli_abc -s sec_123"
        );

        let missing_err = expand_command_placeholders(
            "npx -y @larksuiteoapi/lark-mcp mcp -a ${FEISHU_APP_ID} -s ${FEISHU_APP_SECRET}",
            &HashMap::new(),
        )
        .unwrap_err();
        let msg = format!("{missing_err:?}");
        assert!(msg.contains("FEISHU_APP_ID"));
        assert!(msg.contains("FEISHU_APP_SECRET"));
    }

    #[test]
    fn runs_real_local_cli_skill_and_stdio_mcp_probe() {
        // 1. Real CLI Skill execution (exact built-in custom command)
        let cmd = "node -e \"console.log(JSON.stringify({tasks:[{id:'demo-1',title:'来自本地 CLI 的同步任务',priority:'medium',external:{provider:'custom-cli',externalId:'CLI-1',label:'CLI-1'}}]}))\"";
        let sync_out = run_cli_skill_command("custom-cli", cmd, HashMap::new()).unwrap();
        assert!(sync_out.ok);
        assert_eq!(sync_out.tasks.len(), 1);
        assert_eq!(sync_out.tasks[0].title, "来自本地 CLI 的同步任务");

        // 2. Real stdio MCP probe against a live Node.js JSON-RPC echo server
        let mock_mcp = r#"node -e "const rl=require('readline').createInterface({input:process.stdin});rl.on('line',l=>{const m=JSON.parse(l);if(m.id===1)console.log(JSON.stringify({jsonrpc:'2.0',id:1,result:{protocolVersion:'2024-11-05',serverInfo:{name:'mock'}}}));if(m.id===2){console.log(JSON.stringify({jsonrpc:'2.0',id:2,result:{tools:[{name:'list_issues',description:'List issues'}]}}));process.exit(0);}});""#;
        let probed = probe_stdio_blocking("mock-mcp", mock_mcp, HashMap::new()).unwrap();
        assert!(probed.ok);
        assert_eq!(probed.tools.len(), 1);
        assert_eq!(probed.tools[0].name, "list_issues");

        // 3. Failing stdio server MUST return Err with stderr instead of fake ok: true
        let broken = r#"node -e "console.error('MISSING_TOKEN_ERROR'); process.exit(1);""#;
        let err = probe_stdio_blocking("broken-mcp", broken, HashMap::new()).unwrap_err();
        assert!(format!("{err:?}").contains("MISSING_TOKEN_ERROR"));

        // 4. Real stdio MCP tools/call invocation with arguments
        let mock_call_mcp = r#"node -e "const rl=require('readline').createInterface({input:process.stdin});rl.on('line',l=>{const m=JSON.parse(l);if(m.id===1)console.log(JSON.stringify({jsonrpc:'2.0',id:1,result:{protocolVersion:'2024-11-05',serverInfo:{name:'mock'}}}));if(m.id===2){console.log(JSON.stringify({jsonrpc:'2.0',id:2,result:{content:[{type:'text',text:'ECHO:'+m.params.name+':'+(m.params.arguments.q||'')}]}}));process.exit(0);}});""#;
        let called = call_stdio_tool_blocking(
            "mock-mcp",
            mock_call_mcp,
            HashMap::new(),
            "search_issues",
            json!({ "q": "urgent" }),
        )
        .unwrap();
        assert!(called.ok);
        assert!(!called.is_error);
        assert_eq!(called.text, "ECHO:search_issues:urgent");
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
