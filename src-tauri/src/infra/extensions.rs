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
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let z = (secs / 86_400) as i64 + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe as i64 + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

fn parse_skill_summary(skill_md: &str) -> Option<String> {
    let trimmed = skill_md.trim();
    if let Some(rest) = trimmed.strip_prefix("---") {
        if let Some(end_idx) = rest.find("---") {
            for line in rest[..end_idx].lines() {
                if let Some(desc) = line.trim().strip_prefix("description:") {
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

fn extract_primary_mcp_command(mcp_val: &Value) -> Option<String> {
    for (_, cfg) in mcp_val.get("mcpServers")?.as_object()? {
        if let Some(url) = cfg.get("url").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
            return Some(url.to_string());
        }
        if let Some(cmd) = cfg.get("command").and_then(|v| v.as_str()) {
            let mut parts = vec![cmd.trim().to_string()];
            if let Some(args) = cfg.get("args").and_then(|v| v.as_array()) {
                parts.extend(args.iter().filter_map(|a| a.as_str().map(String::from)));
            }
            let joined = parts.join(" ").trim().to_string();
            if !joined.is_empty() {
                return Some(joined);
            }
        }
    }
    None
}

/// Single-pass UTF-8-safe `${VAR_NAME}` expansion with strict missing-var rejection.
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
                if !var_name.is_empty() && var_name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
                    let resolved = env_vars
                        .get(var_name)
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                        .or_else(|| std::env::var(var_name).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()));
                    match resolved {
                        Some(val) => out.push_str(&val),
                        None if !missing.iter().any(|m| m == var_name) => missing.push(var_name.to_string()),
                        None => {}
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
        return Err(AppError::storage(format!("请先点击「密钥」填写必填项：{}", missing.join("、"))));
    }
    Ok(out)
}

pub fn plugins_root(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("plugins")
}

pub fn discover_plugins(app_data_dir: &Path) -> Result<ExtensionDiscoveryResult, AppError> {
    let root = plugins_root(app_data_dir);
    fs::create_dir_all(&root).map_err(|e| AppError::storage(format!("创建 plugins 目录失败: {e}")))?;

    let mut plugins = Vec::new();
    if let Ok(entries) = fs::read_dir(&root) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let dir_name = entry.file_name().to_string_lossy().to_string();
            let manifest: PluginManifest = fs::read_to_string(path.join("plugin.json"))
                .ok()
                .and_then(|raw| serde_json::from_str(&raw).ok())
                .unwrap_or(PluginManifest {
                    name: dir_name.clone(),
                    display_name: None,
                    description: String::new(),
                    version: None,
                    permission: default_permission(),
                    disabled: None,
                    variables: vec![],
                    cli_command: None,
                });

            let mcp_val = fs::read_to_string(path.join("mcp_config.json"))
                .ok()
                .and_then(|raw| serde_json::from_str::<Value>(&raw).ok());
            let mcp_servers: Vec<String> = mcp_val
                .as_ref()
                .and_then(|v| v.get("mcpServers").and_then(|s| s.as_object()))
                .map(|m| m.keys().cloned().collect())
                .unwrap_or_default();
            let mcp_command = mcp_val.as_ref().and_then(extract_primary_mcp_command);

            let skill_raw = fs::read_to_string(path.join("SKILL.md"))
                .or_else(|_| fs::read_to_string(path.join("skills").join("SKILL.md")))
                .ok();
            let skill_summary = skill_raw.as_deref().and_then(parse_skill_summary);

            let has_mcp = !mcp_servers.is_empty();
            let has_skill = skill_raw.is_some();
            if !path.join("plugin.json").exists() && !has_mcp && !has_skill {
                continue;
            }

            let default_disabled = manifest.disabled.unwrap_or(!manifest.variables.is_empty());
            plugins.push(DiscoveredPlugin {
                dir: dir_name,
                display_name: manifest.display_name.unwrap_or_else(|| manifest.name.clone()),
                name: manifest.name,
                description: manifest.description,
                version: manifest.version.unwrap_or_else(|| "1.0.0".into()),
                permission: manifest.permission,
                default_disabled,
                has_mcp,
                mcp_servers,
                mcp_command,
                has_skill,
                skill_summary,
                cli_command: manifest.cli_command.filter(|s| !s.trim().is_empty()),
                variables: manifest.variables,
                path: path.to_string_lossy().to_string(),
            });
        }
    }

    plugins.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(ExtensionDiscoveryResult { plugins_dir: root.to_string_lossy().to_string(), plugins })
}

struct TemplateSpec {
    dir: &'static str,
    display: &'static str,
    desc: &'static str,
    perm: &'static str,
    disabled: bool,
    vars: &'static [&'static str],
    cli: &'static str,
    server_key: Option<&'static str>,
    http_url: Option<&'static str>,
    npx_args: &'static [&'static str],
    env_vars: &'static [&'static str],
    skill_note: &'static str,
}

const TEMPLATES: &[(&str, TemplateSpec)] = &[
    ("filesystem", TemplateSpec {
        dir: "filesystem-mcp", display: "本地文件夹 (MCP)",
        desc: "免密钥即刻可用：通过官方 Filesystem MCP 读写指定目录中的文档与笔记",
        perm: "readonly", disabled: false, vars: &[], cli: "",
        server_key: Some("filesystem"), http_url: None,
        npx_args: &["-y", "@modelcontextprotocol/server-filesystem", "."], env_vars: &[],
        skill_note: "官方 Filesystem MCP，无需密钥即可直接连接测试，支持浏览与读取指定目录文件。",
    }),
    ("jira", TemplateSpec {
        dir: "jira-mcp", display: "Jira (MCP)",
        desc: "通过 @aashari/mcp-server-atlassian-jira 拉取指派给我的 Jira Issue",
        perm: "ask_write", disabled: true,
        vars: &["ATLASSIAN_SITE_NAME", "ATLASSIAN_USER_EMAIL", "ATLASSIAN_API_TOKEN"], cli: "",
        server_key: Some("jira"), http_url: None,
        npx_args: &["-y", "@aashari/mcp-server-atlassian-jira"],
        env_vars: &["ATLASSIAN_SITE_NAME", "ATLASSIAN_USER_EMAIL", "ATLASSIAN_API_TOKEN"],
        skill_note: "使用已验证的 @aashari/mcp-server-atlassian-jira 连接 Jira Cloud，查询项目与个人未完成 Issue。",
    }),
    ("feishu", TemplateSpec {
        dir: "feishu-mcp", display: "飞书 (MCP)",
        desc: "通过飞书官方 @larksuiteoapi/lark-mcp 同步日程、文档与待办",
        perm: "readonly", disabled: true, vars: &["FEISHU_APP_ID", "FEISHU_APP_SECRET"], cli: "",
        server_key: Some("feishu"), http_url: None,
        npx_args: &["-y", "@larksuiteoapi/lark-mcp", "mcp", "-a", "${FEISHU_APP_ID}", "-s", "${FEISHU_APP_SECRET}"],
        env_vars: &[],
        skill_note: "通过飞书官方 OpenAPI MCP 同步日程会议链接与待办任务。",
    }),
    ("github", TemplateSpec {
        dir: "github-mcp", display: "GitHub (MCP)",
        desc: "通过官方 @modelcontextprotocol/server-github 拉取指派的 Issue 与 PR",
        perm: "ask_write", disabled: true, vars: &["GITHUB_PERSONAL_ACCESS_TOKEN"], cli: "",
        server_key: Some("github"), http_url: None,
        npx_args: &["-y", "@modelcontextprotocol/server-github"], env_vars: &["GITHUB_PERSONAL_ACCESS_TOKEN"],
        skill_note: "官方 GitHub MCP，拉取个人 Issue、PR 评审与仓库动态。",
    }),
    ("gitlab", TemplateSpec {
        dir: "gitlab-mcp", display: "GitLab (MCP)",
        desc: "通过官方 @modelcontextprotocol/server-gitlab 同步自建或云端 Issue / MR",
        perm: "ask_write", disabled: true, vars: &["GITLAB_PERSONAL_ACCESS_TOKEN", "GITLAB_API_URL"], cli: "",
        server_key: Some("gitlab"), http_url: None,
        npx_args: &["-y", "@modelcontextprotocol/server-gitlab"],
        env_vars: &["GITLAB_PERSONAL_ACCESS_TOKEN", "GITLAB_API_URL"],
        skill_note: "官方 GitLab MCP，支持官方与自建部署地址。",
    }),
    ("linear", TemplateSpec {
        dir: "linear-mcp", display: "Linear (HTTP MCP)",
        desc: "直连 Linear 官方 Streamable HTTP MCP，同步当前迭代个人任务",
        perm: "ask_write", disabled: true, vars: &["LINEAR_API_KEY"], cli: "",
        server_key: Some("linear"), http_url: Some("https://mcp.linear.app/mcp"),
        npx_args: &[], env_vars: &[],
        skill_note: "直连官方 Streamable HTTP 端点 https://mcp.linear.app/mcp，无需本地 npx。",
    }),
    ("notion", TemplateSpec {
        dir: "notion-mcp", display: "Notion (MCP)",
        desc: "通过官方 @notionhq/notion-mcp-server 检索知识库与数据库待办",
        perm: "readonly", disabled: true, vars: &["NOTION_TOKEN"], cli: "",
        server_key: Some("notion"), http_url: None,
        npx_args: &["-y", "@notionhq/notion-mcp-server"], env_vars: &["NOTION_TOKEN"],
        skill_note: "官方 Notion MCP v2，使用 NOTION_TOKEN（ntn_...）直连。",
    }),
    ("dingtalk", TemplateSpec {
        dir: "dingtalk-mcp", display: "钉钉 (MCP)",
        desc: "通过钉钉官方 dingtalk-mcp 同步日程、通讯录与工作待办",
        perm: "readonly", disabled: true,
        vars: &["DINGTALK_Client_ID", "DINGTALK_Client_Secret", "ACTIVE_PROFILES"], cli: "",
        server_key: Some("dingtalk"), http_url: None,
        npx_args: &["-y", "dingtalk-mcp"],
        env_vars: &["DINGTALK_Client_ID", "DINGTALK_Client_Secret", "ACTIVE_PROFILES"],
        skill_note: "官方钉钉 MCP，使用 DINGTALK_Client_ID 与 DINGTALK_Client_Secret 认证。",
    }),
    ("slack", TemplateSpec {
        dir: "slack-mcp", display: "Slack (MCP)",
        desc: "通过官方 @modelcontextprotocol/server-slack 将重要消息同步为待办",
        perm: "readonly", disabled: true, vars: &["SLACK_BOT_TOKEN", "SLACK_TEAM_ID"], cli: "",
        server_key: Some("slack"), http_url: None,
        npx_args: &["-y", "@modelcontextprotocol/server-slack"],
        env_vars: &["SLACK_BOT_TOKEN", "SLACK_TEAM_ID"],
        skill_note: "官方 Slack MCP，默认只读拉取频道与收藏消息。",
    }),
    ("gcal", TemplateSpec {
        dir: "google-calendar-mcp", display: "Google 日历 (MCP)",
        desc: "通过 @cocal/google-calendar-mcp 同步 Google 日程与 Meet 会议链接",
        perm: "readonly", disabled: true, vars: &["GOOGLE_OAUTH_CREDENTIALS"], cli: "",
        server_key: Some("google-calendar"), http_url: None,
        npx_args: &["-y", "@cocal/google-calendar-mcp"], env_vars: &["GOOGLE_OAUTH_CREDENTIALS"],
        skill_note: "连接 Google Calendar MCP，同步会议与 Meet 链接。",
    }),
    ("custom", TemplateSpec {
        dir: "custom-cli-skill", display: "本地 CLI 示例",
        desc: "免密钥即刻可用：运行任意本地命令，将 JSON 输出 { tasks, events, notes } 直接同步进 All Set",
        perm: "readonly", disabled: false, vars: &[],
        cli: "node -e \"console.log(JSON.stringify({tasks:[{id:'demo-1',title:'来自本地 CLI 的同步任务',priority:'medium',external:{provider:'custom-cli',externalId:'CLI-1',label:'CLI-1'}}]}))\"",
        server_key: None, http_url: None, npx_args: &[], env_vars: &[],
        skill_note: "标准 CLI Skill 示例：免密钥即点即同步，输出标准 JSON 自动导入任务、日程或笔记。",
    }),
];

pub fn scaffold_plugin_template(app_data_dir: &Path, template: &str) -> Result<DiscoveredPlugin, AppError> {
    let spec = TEMPLATES
        .iter()
        .find(|(k, _)| *k == template)
        .map(|(_, v)| v)
        .unwrap_or(&TEMPLATES[TEMPLATES.len() - 1].1);

    let target_dir = plugins_root(app_data_dir).join(spec.dir);
    fs::create_dir_all(&target_dir).map_err(|e| AppError::storage(format!("创建插件目录失败: {e}")))?;

    let manifest = json!({
        "name": spec.dir, "displayName": spec.display, "description": spec.desc,
        "version": "1.0.0", "permission": spec.perm, "disabled": spec.disabled,
        "variables": spec.vars, "cliCommand": spec.cli
    });
    fs::write(target_dir.join("plugin.json"), serde_json::to_string_pretty(&manifest).unwrap())
        .map_err(|e| AppError::storage(format!("写入 plugin.json 失败: {e}")))?;

    if let Some(key) = spec.server_key {
        let server_cfg = if let Some(url) = spec.http_url {
            json!({ "url": url })
        } else if spec.env_vars.is_empty() {
            json!({ "command": "npx", "args": spec.npx_args })
        } else {
            let env_obj: serde_json::Map<String, Value> = spec
                .env_vars
                .iter()
                .map(|v| ((*v).to_string(), Value::String(format!("${{{v}}}"))))
                .collect();
            json!({ "command": "npx", "args": spec.npx_args, "env": env_obj })
        };
        let mcp = json!({ "mcpServers": { key: server_cfg } });
        fs::write(target_dir.join("mcp_config.json"), serde_json::to_string_pretty(&mcp).unwrap())
            .map_err(|e| AppError::storage(format!("写入 mcp_config.json 失败: {e}")))?;
    }

    let skill_md = format!("---\nname: {}\ndescription: {}\n---\n\n# {}\n\n- {}\n", spec.dir, spec.skill_note, spec.display, spec.skill_note);
    fs::write(target_dir.join("SKILL.md"), skill_md)
        .map_err(|e| AppError::storage(format!("写入 SKILL.md 失败: {e}")))?;

    discover_plugins(app_data_dir)?
        .plugins
        .into_iter()
        .find(|p| p.dir == spec.dir)
        .ok_or_else(|| AppError::storage("插件模板创建后未能发现"))
}

// --- Unified Streamable HTTP & Stdio MCP Transport ---

fn resolve_bearer_header(env_vars: &HashMap<String, String>) -> Option<String> {
    for k in ["Authorization", "AUTHORIZATION", "MCP_AUTH_TOKEN", "LINEAR_API_KEY", "NOTION_TOKEN", "GITHUB_PERSONAL_ACCESS_TOKEN", "BEARER_TOKEN", "API_TOKEN"] {
        if let Some(v) = env_vars.get(k).map(|s| s.trim()).filter(|s| !s.is_empty()) {
            return Some(if v.contains(' ') { v.to_string() } else { format!("Bearer {v}") });
        }
    }
    None
}

fn init_rpc_payload() -> Value {
    json!({
        "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": { "protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": { "name": "all-set", "version": env!("CARGO_PKG_VERSION") } }
    })
}

fn extract_jsonrpc_error(text: &str) -> Option<String> {
    for line in text.lines() {
        let t = line.trim().trim_start_matches("data:").trim();
        if let Ok(val) = serde_json::from_str::<Value>(t) {
            if let Some(err) = val.get("error") {
                return Some(err.get("message").and_then(|v| v.as_str()).map(String::from).unwrap_or_else(|| err.to_string()));
            }
        }
    }
    None
}

fn parse_mcp_payload(text: &str) -> (bool, Vec<McpToolInfo>) {
    let mut valid_rpc = false;
    let mut out = Vec::new();
    for line in text.lines() {
        let t = line.trim().trim_start_matches("data:").trim();
        let Ok(val) = serde_json::from_str::<Value>(t) else { continue };
        if val.get("jsonrpc").and_then(|v| v.as_str()) == Some("2.0") && val.get("result").is_some() {
            valid_rpc = true;
        }
        if let Some(arr) = val.get("result").and_then(|r| r.get("tools")).and_then(|t| t.as_array()) {
            valid_rpc = true;
            for item in arr {
                if let Some(name) = item.get("name").and_then(|v| v.as_str()) {
                    out.push(McpToolInfo {
                        name: name.to_string(),
                        description: item.get("description").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        input_schema: item.get("inputSchema").cloned().unwrap_or_else(|| json!({ "type": "object", "properties": {} })),
                    });
                }
            }
        }
    }
    (valid_rpc, out)
}

fn extract_mcp_call_result(text: &str) -> Option<(bool, String)> {
    for line in text.lines() {
        let t = line.trim().trim_start_matches("data:").trim();
        let Ok(val) = serde_json::from_str::<Value>(t) else { continue };
        let Some(result) = val.get("result") else { continue };
        if val.get("id").and_then(|v| v.as_i64()) != Some(2) && result.get("content").is_none() && result.get("structuredContent").is_none() {
            continue;
        }
        let is_error = result.get("isError").and_then(|v| v.as_bool()).unwrap_or(false);
        let mut parts = Vec::new();
        if let Some(arr) = result.get("content").and_then(|c| c.as_array()) {
            for item in arr {
                if let Some(s) = item.get("text").and_then(|v| v.as_str()).or_else(|| item.get("resource").and_then(|r| r.get("text")).and_then(|v| v.as_str())) {
                    parts.push(s.to_string());
                } else {
                    parts.push(item.to_string());
                }
            }
        }
        if parts.is_empty() {
            parts.push(result.get("structuredContent").unwrap_or(result).to_string());
        }
        return Some((is_error, parts.join("\n")));
    }
    None
}

async fn mcp_http_rpc(
    target: &str,
    env_vars: &HashMap<String, String>,
    method: &str,
    params: Value,
    timeout_secs: u64,
) -> Result<String, AppError> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .user_agent("All Set/0.2")
        .build()
        .map_err(|e| AppError::storage(format!("初始化 HTTP 客户端失败: {e}")))?;
    let bearer = resolve_bearer_header(env_vars);

    let send_post = |body: String, sid: Option<&str>| {
        let mut req = client
            .post(target)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json, text/event-stream")
            .body(body);
        if let Some(ref auth) = bearer {
            req = req.header("Authorization", auth);
        }
        if let Some(s) = sid {
            req = req.header("Mcp-Session-Id", s);
        }
        req.send()
    };

    let init_resp = send_post(init_rpc_payload().to_string(), None)
        .await
        .map_err(|e| AppError::storage(format!("MCP HTTP 连接失败: {e}")))?;
    if matches!(init_resp.status().as_u16(), 401 | 403) {
        return Err(AppError::storage("MCP 服务认证失败（HTTP 401/403），请先点击「密钥」填写正确的 API Key 或令牌"));
    }
    if !init_resp.status().is_success() {
        let status = init_resp.status();
        let hint: String = init_resp.text().await.unwrap_or_default().trim().chars().take(160).collect();
        return Err(AppError::storage(format!("MCP 服务握手失败（HTTP {status}）{}", if hint.is_empty() { String::new() } else { format!(": {hint}") })));
    }
    let sid = init_resp.headers().get("mcp-session-id").and_then(|v| v.to_str().ok()).map(String::from);
    let init_body = init_resp.text().await.unwrap_or_default();
    if let Some(err) = extract_jsonrpc_error(&init_body) {
        return Err(AppError::storage(format!("MCP initialize 返回错误: {err}")));
    }

    let _ = send_post(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }).to_string(), sid.as_deref()).await;

    let resp = send_post(json!({ "jsonrpc": "2.0", "id": 2, "method": method, "params": params }).to_string(), sid.as_deref())
        .await
        .map_err(|e| AppError::storage(format!("MCP {method} 请求失败: {e}")))?;
    if !resp.status().is_success() {
        return Err(AppError::storage(format!("MCP {method} 返回错误状态 {}", resp.status())));
    }
    let body = resp.text().await.map_err(|e| AppError::storage(format!("读取 MCP 响应失败: {e}")))?;
    if let Some(err) = extract_jsonrpc_error(&body) {
        return Err(AppError::storage(format!("MCP {method} 错误: {err}")));
    }
    Ok(body)
}

fn mcp_stdio_rpc<F>(
    target: &str,
    env_vars: HashMap<String, String>,
    method: &str,
    params: Value,
    timeout_secs: u64,
    mut on_line: F,
) -> Result<(), AppError>
where
    F: FnMut(&str) -> bool,
{
    let mut cmd = build_shell_command(target);
    for (k, v) in env_vars {
        if !v.trim().is_empty() {
            cmd.env(k, v);
        }
    }
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| AppError::storage(format!("启动本地 MCP 进程失败（请确认已安装 Node.js / npx）: {e}")))?;

    if let Some(mut stdin) = child.stdin.take() {
        let _ = writeln!(stdin, "{}", init_rpc_payload());
        let _ = writeln!(stdin, "{}", json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }));
        let _ = writeln!(stdin, "{}", json!({ "jsonrpc": "2.0", "id": 2, "method": method, "params": params }));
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
            for line in BufReader::new(stdout).lines().take(64).flatten() {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
    }

    let deadline = Instant::now() + Duration::from_secs(timeout_secs);
    let mut rpc_error: Option<String> = None;
    let mut completed = false;

    while Instant::now() < deadline {
        let remain = deadline.saturating_duration_since(Instant::now());
        match rx.recv_timeout(remain.min(Duration::from_millis(500))) {
            Ok(line) => {
                if let Some(err) = extract_jsonrpc_error(&line) {
                    rpc_error = Some(err);
                    break;
                }
                if on_line(&line) {
                    completed = true;
                    break;
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if let Ok(Some(_)) = child.try_wait() {
                    while let Ok(line) = rx.try_recv() {
                        if let Some(err) = extract_jsonrpc_error(&line) {
                            rpc_error = Some(err);
                        }
                        if on_line(&line) {
                            completed = true;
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
    let stderr_text = stderr_handle.and_then(|h| h.join().ok()).unwrap_or_default();

    if let Some(err) = rpc_error {
        return Err(AppError::storage(format!("MCP 服务返回错误: {err}")));
    }
    if completed {
        return Ok(());
    }
    let diag: String = stderr_text
        .lines().map(str::trim).filter(|l| !l.is_empty()).rev().take(3)
        .collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join(" | ")
        .chars().take(220).collect();
    Err(AppError::storage(if diag.is_empty() {
        format!("MCP {method} 超时或未收到响应，请检查命令参数、网络与必填密钥")
    } else {
        format!("MCP 启动失败：{diag}")
    }))
}

pub async fn probe_mcp_server(
    server_name: &str,
    command_or_url: &str,
    env_vars: HashMap<String, String>,
) -> Result<McpProbeResult, AppError> {
    let raw = command_or_url.trim();
    if raw.is_empty() {
        return Err(AppError::storage("请先填写 MCP 启动命令或 HTTP 地址"));
    }
    let target = expand_command_placeholders(raw, &env_vars)?;
    if target.starts_with("http://") || target.starts_with("https://") {
        let body = mcp_http_rpc(&target, &env_vars, "tools/list", json!({}), 15).await?;
        let (valid, tools) = parse_mcp_payload(&body);
        if !valid && tools.is_empty() {
            return Err(AppError::storage("远端接口未返回标准 MCP JSON-RPC 响应，请检查地址是否正确"));
        }
        return Ok(McpProbeResult {
            ok: true,
            server_name: server_name.to_string(),
            transport: "http".into(),
            message: format!("已连通 HTTP MCP，发现 {} 个可用工具", tools.len()),
            tools,
        });
    }
    let name = server_name.to_string();
    tauri::async_runtime::spawn_blocking(move || probe_stdio_blocking(&name, &target, env_vars))
        .await
        .map_err(|e| AppError::storage(format!("MCP 探活任务异常: {e}")))?
}

fn probe_stdio_blocking(server_name: &str, target: &str, env_vars: HashMap<String, String>) -> Result<McpProbeResult, AppError> {
    let mut saw_init = false;
    let mut tools = Vec::new();
    let res = mcp_stdio_rpc(target, env_vars, "tools/list", json!({}), 25, |line| {
        let (valid, found) = parse_mcp_payload(line);
        if valid {
            if line.contains("\"id\":1") || line.contains("\"serverInfo\"") {
                saw_init = true;
            }
            if line.contains("\"tools\"") || line.contains("\"id\":2") {
                tools = found;
                return true;
            }
        }
        false
    });
    match res {
        Ok(()) => Ok(McpProbeResult {
            ok: true,
            server_name: server_name.to_string(),
            transport: "stdio".into(),
            message: format!("已连通本地 MCP，发现 {} 个可用工具", tools.len()),
            tools,
        }),
        Err(_) if saw_init => Ok(McpProbeResult {
            ok: true,
            server_name: server_name.to_string(),
            transport: "stdio".into(),
            message: format!("已连通本地 MCP，发现 {} 个可用工具", tools.len()),
            tools,
        }),
        Err(e) => Err(e),
    }
}

pub async fn call_mcp_tool(
    server_name: &str,
    command_or_url: &str,
    env_vars: HashMap<String, String>,
    tool_name: &str,
    arguments: Value,
) -> Result<McpCallResult, AppError> {
    let raw = command_or_url.trim();
    if raw.is_empty() {
        return Err(AppError::storage("请先填写 MCP 启动命令或 HTTP 地址"));
    }
    if tool_name.trim().is_empty() {
        return Err(AppError::storage("工具名称不能为空"));
    }
    let target = expand_command_placeholders(raw, &env_vars)?;
    let args_val = if arguments.is_object() { arguments } else { json!({}) };

    if target.starts_with("http://") || target.starts_with("https://") {
        let body = mcp_http_rpc(&target, &env_vars, "tools/call", json!({ "name": tool_name, "arguments": args_val }), 30).await?;
        let (is_error, text) = extract_mcp_call_result(&body)
            .ok_or_else(|| AppError::storage("MCP 未返回有效的 tools/call 结果"))?;
        return Ok(McpCallResult {
            ok: !is_error,
            server_name: server_name.to_string(),
            tool_name: tool_name.to_string(),
            message: if is_error { format!("{server_name} · {tool_name} 执行返回错误") } else { format!("已调用 {server_name} · {tool_name}") },
            text,
            is_error,
        });
    }
    let s_name = server_name.to_string();
    let t_name = tool_name.to_string();
    tauri::async_runtime::spawn_blocking(move || call_stdio_tool_blocking(&s_name, &target, env_vars, &t_name, args_val))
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
    let mut pair: Option<(bool, String)> = None;
    mcp_stdio_rpc(target, env_vars, "tools/call", json!({ "name": tool_name, "arguments": arguments }), 30, |line| {
        if let Some(p) = extract_mcp_call_result(line) {
            pair = Some(p);
            return true;
        }
        false
    })?;
    let (is_error, text) = pair.ok_or_else(|| AppError::storage("MCP 工具调用未返回结果"))?;
    Ok(McpCallResult {
        ok: !is_error,
        server_name: server_name.to_string(),
        tool_name: tool_name.to_string(),
        message: if is_error { format!("{server_name} · {tool_name} 执行返回错误") } else { format!("已调用 {server_name} · {tool_name}") },
        text,
        is_error,
    })
}

fn build_shell_command(command_str: &str) -> Command {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut c = Command::new("cmd");
        c.arg("/C").raw_arg(command_str).creation_flags(CREATE_NO_WINDOW);
        c
    }
    #[cfg(not(target_os = "windows"))]
    {
        let mut c = Command::new("sh");
        c.args(["-c", command_str]);
        c
    }
}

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
    let output = cmd.output().map_err(|e| AppError::storage(format!("执行 CLI Skill 失败: {e}")))?;
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    if !output.status.success() {
        let msg = if stderr.trim().is_empty() { stdout.trim() } else { stderr.trim() };
        return Err(AppError::storage(format!("CLI Skill 退出码 {:?}: {}", output.status.code(), msg.chars().take(240).collect::<String>())));
    }
    parse_standard_skill_json(provider, &stdout)
}

pub fn parse_standard_skill_json(provider: &str, raw: &str) -> Result<ExtensionSyncOutput, AppError> {
    let trimmed = raw.trim();
    let json_slice = trimmed.find('{').map(|i| &trimmed[i..]).unwrap_or(trimmed);
    let val: Value = serde_json::from_str(json_slice)
        .map_err(|e| AppError::storage(format!("输出不是标准 JSON（需包含 tasks/events/notes）: {e}")))?;
    let ts = now_millis();
    let today = today_iso_fallback();
    let str_of = |v: &Value, k: &str| v.get(k).and_then(|x| x.as_str()).map(String::from);

    let tasks: Vec<TaskItem> = val.get("tasks").and_then(|v| v.as_array()).into_iter().flatten().enumerate().filter_map(|(idx, item)| {
        let title = str_of(item, "title")?;
        let ext = item.get("external");
        let ext_id = ext.and_then(|e| str_of(e, "externalId")).or_else(|| str_of(item, "id")).unwrap_or_else(|| format!("{provider}-t-{idx}"));
        let ext_url = ext.and_then(|e| str_of(e, "url")).or_else(|| str_of(item, "url"));
        let ext_label = ext.and_then(|e| str_of(e, "label")).unwrap_or_else(|| ext_id.clone());
        Some(TaskItem {
            id: format!("ext-{provider}-{ext_id}"), title,
            description: str_of(item, "description"),
            status: str_of(item, "status").unwrap_or_else(|| "todo".into()),
            completed: item.get("completed").and_then(|v| v.as_bool()).unwrap_or(false),
            priority: str_of(item, "priority").unwrap_or_else(|| "medium".into()),
            due_date: str_of(item, "dueDate"), scheduled_time: str_of(item, "scheduledTime"), repeat: None,
            tags: item.get("tags").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_else(|| vec![provider.to_string()]),
            subtasks: vec![], linked_note_id: None,
            external: Some(ExternalRef { provider: provider.to_string(), external_id: ext_id, url: ext_url, label: Some(ext_label) }),
            updated_at: Some(ts), deleted_at: None, device_id: Some("extension".into()),
        })
    }).collect();

    let events: Vec<CalendarEvent> = val.get("events").and_then(|v| v.as_array()).into_iter().flatten().enumerate().filter_map(|(idx, item)| {
        let title = str_of(item, "title")?;
        let ext_id = str_of(item, "id").unwrap_or_else(|| format!("{provider}-e-{idx}"));
        Some(CalendarEvent {
            id: format!("ext-{provider}-{ext_id}"), title,
            date: str_of(item, "date").unwrap_or_else(|| today.clone()),
            start_time: str_of(item, "startTime").unwrap_or_else(|| "10:00".into()),
            end_time: str_of(item, "endTime").unwrap_or_else(|| "11:00".into()),
            color: str_of(item, "color").unwrap_or_else(|| "indigo".into()),
            meeting_url: str_of(item, "meetingUrl"), reminder_minutes: None, repeat: None,
            linked_task_ids: vec![], linked_note_ids: vec![],
            external: Some(ExternalRef { provider: provider.to_string(), external_id: ext_id, url: str_of(item, "url"), label: Some(provider.to_string()) }),
            updated_at: Some(ts), deleted_at: None, device_id: Some("extension".into()),
        })
    }).collect();

    let notes: Vec<NotePage> = val.get("notes").and_then(|v| v.as_array()).into_iter().flatten().enumerate().filter_map(|(idx, item)| {
        let title = str_of(item, "title")?;
        let ext_id = str_of(item, "id").unwrap_or_else(|| format!("{provider}-n-{idx}"));
        let url = str_of(item, "url");
        Some(NotePage {
            id: format!("ext-{provider}-{ext_id}"),
            icon: str_of(item, "icon").unwrap_or_else(|| "🔌".into()), title, updated_at: today.clone(),
            blocks: vec![NoteBlock {
                id: format!("b-{ts}-{idx}"), block_type: "paragraph".into(),
                content: str_of(item, "content").unwrap_or_default(),
                checked: None, linked_entity_id: None, updated_at: Some(ts), deleted_at: None, device_id: Some("extension".into()),
            }],
            folder_id: Some("f-work".into()), is_favorite: Some(false), last_opened_at: Some(ts),
            source_url: url.clone(),
            external: Some(ExternalRef { provider: provider.to_string(), external_id: ext_id, url, label: Some(provider.to_string()) }),
            deleted_at: None, device_id: Some("extension".into()),
        })
    }).collect();

    let message = format!("已从 {provider} 同步 {} 条任务、{} 条日程、{} 篇笔记", tasks.len(), events.len(), notes.len());
    Ok(ExtensionSyncOutput {
        ok: true, provider: provider.to_string(), tasks, events, notes,
        raw_preview: trimmed.chars().take(260).collect(), message,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_dir(name: &str) -> PathBuf {
        let base = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target").join("test-tmp").join(format!("{name}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        base
    }

    #[test]
    fn scaffolds_and_discovers_all_verified_plugin_bundles() {
        let dir = test_dir("ext_scaffold");
        let fs_pl = scaffold_plugin_template(&dir, "filesystem").unwrap();
        assert!(!fs_pl.default_disabled && fs_pl.has_mcp);
        assert_eq!(fs_pl.mcp_command.as_deref(), Some("npx -y @modelcontextprotocol/server-filesystem ."));
        let jira = scaffold_plugin_template(&dir, "jira").unwrap();
        assert_eq!(jira.mcp_command.as_deref(), Some("npx -y @aashari/mcp-server-atlassian-jira"));
        assert!(jira.variables.contains(&"ATLASSIAN_SITE_NAME".to_string()));
        assert_eq!(scaffold_plugin_template(&dir, "linear").unwrap().mcp_command.as_deref(), Some("https://mcp.linear.app/mcp"));
        assert!(scaffold_plugin_template(&dir, "custom").unwrap().cli_command.is_some());
        for tpl in ["feishu", "github", "gitlab", "notion", "dingtalk", "slack", "gcal"] {
            let p = scaffold_plugin_template(&dir, tpl).unwrap();
            assert!(p.default_disabled && p.has_mcp && p.has_skill && p.mcp_command.is_some());
        }
        assert_eq!(discover_plugins(&dir).unwrap().plugins.len(), 11);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn expands_command_placeholders_and_rejects_missing_vars() {
        let mut env = HashMap::new();
        env.insert("FEISHU_APP_ID".into(), "cli_abc".into());
        env.insert("FEISHU_APP_SECRET".into(), "sec_123".into());
        assert_eq!(
            expand_command_placeholders("npx -y @larksuiteoapi/lark-mcp mcp -a ${FEISHU_APP_ID} -s ${FEISHU_APP_SECRET}", &env).unwrap(),
            "npx -y @larksuiteoapi/lark-mcp mcp -a cli_abc -s sec_123"
        );
        let msg = format!("{:?}", expand_command_placeholders("-a ${FEISHU_APP_ID} -s ${FEISHU_APP_SECRET}", &HashMap::new()).unwrap_err());
        assert!(msg.contains("FEISHU_APP_ID") && msg.contains("FEISHU_APP_SECRET"));
    }

    #[test]
    fn runs_real_local_cli_skill_and_stdio_mcp_probe() {
        let cmd = "node -e \"console.log(JSON.stringify({tasks:[{id:'demo-1',title:'来自本地 CLI 的同步任务',priority:'medium',external:{provider:'custom-cli',externalId:'CLI-1',label:'CLI-1'}}]}))\"";
        let sync_out = run_cli_skill_command("custom-cli", cmd, HashMap::new()).unwrap();
        assert!(sync_out.ok && sync_out.tasks.len() == 1 && sync_out.tasks[0].title == "来自本地 CLI 的同步任务");

        let mock_mcp = r#"node -e "const rl=require('readline').createInterface({input:process.stdin});rl.on('line',l=>{const m=JSON.parse(l);if(m.id===1)console.log(JSON.stringify({jsonrpc:'2.0',id:1,result:{protocolVersion:'2024-11-05',serverInfo:{name:'mock'}}}));if(m.id===2){console.log(JSON.stringify({jsonrpc:'2.0',id:2,result:{tools:[{name:'list_issues',description:'List issues'}]}}));process.exit(0);}});""#;
        let probed = probe_stdio_blocking("mock-mcp", mock_mcp, HashMap::new()).unwrap();
        assert!(probed.ok && probed.tools.len() == 1 && probed.tools[0].name == "list_issues");

        let broken = r#"node -e "console.error('MISSING_TOKEN_ERROR'); process.exit(1);""#;
        assert!(format!("{:?}", probe_stdio_blocking("broken-mcp", broken, HashMap::new()).unwrap_err()).contains("MISSING_TOKEN_ERROR"));

        let mock_call = r#"node -e "const rl=require('readline').createInterface({input:process.stdin});rl.on('line',l=>{const m=JSON.parse(l);if(m.id===1)console.log(JSON.stringify({jsonrpc:'2.0',id:1,result:{protocolVersion:'2024-11-05',serverInfo:{name:'mock'}}}));if(m.id===2){console.log(JSON.stringify({jsonrpc:'2.0',id:2,result:{content:[{type:'text',text:'ECHO:'+m.params.name+':'+(m.params.arguments.q||'')}]}}));process.exit(0);}});""#;
        let called = call_stdio_tool_blocking("mock-mcp", mock_call, HashMap::new(), "search_issues", json!({ "q": "urgent" })).unwrap();
        assert!(called.ok && !called.is_error && called.text == "ECHO:search_issues:urgent");
    }

    #[test]
    fn parses_standard_cli_skill_json_into_native_entities() {
        let payload = r#"{"tasks":[{"id":"PROJ-128","title":"修复飞书日历时区偏移","priority":"high","url":"https://jira.example.com/browse/PROJ-128","external":{"externalId":"PROJ-128","label":"PROJ-128","url":"https://jira.example.com/browse/PROJ-128"}}],"events":[{"id":"evt-9","title":"架构评审会","date":"2026-12-26","startTime":"15:00","endTime":"16:00","meetingUrl":"https://vc.feishu.cn/j/123"}]}"#;
        let out = parse_standard_skill_json("jira", payload).unwrap();
        assert_eq!(out.tasks.len(), 1);
        assert_eq!(out.events.len(), 1);
        assert_eq!(out.tasks[0].external.as_ref().unwrap().label.as_deref(), Some("PROJ-128"));
        assert_eq!(out.events[0].meeting_url.as_deref(), Some("https://vc.feishu.cn/j/123"));
    }
}
