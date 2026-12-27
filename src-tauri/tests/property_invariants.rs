use all_set_lib::domain::{
    HabitItem, NoteBlock, NotePage, RssArticle, RssFeed, TaskItem, WorkspaceSnapshot,
    CURRENT_SCHEMA_VERSION,
};
use all_set_lib::infra::extensions::{expand_command_placeholders, scaffold_plugin_template};
use all_set_lib::infra::network::{clip_html_document, parse_rss_or_atom};
use all_set_lib::infra::notify::escape_xml;
use all_set_lib::infra::secrets::{load_local_secrets, save_local_secret};
use all_set_lib::infra::storage::{SqliteWorkspaceRepository, WorkspaceRepository};
use all_set_lib::infra::sync::merge_snapshots;
use proptest::prelude::*;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::time::Instant;

fn arb_task() -> impl Strategy<Value = TaskItem> {
    (
        prop_oneof!["t-1", "t-2", "t-3", "t-4"],
        "[a-zA-Z0-9 _-]{1,20}",
        prop_oneof!["todo", "in_progress", "done"],
        any::<bool>(),
        prop_oneof!["high", "medium", "low"],
        prop::collection::vec(prop_oneof!["work", "proj", "urgent", "daily"], 0..4),
        0u64..4u64, // deliberately small timestamp range to trigger ties!
        prop_oneof!["dev-a", "dev-b", "dev-c"],
    )
        .prop_map(
            |(id, title, status, completed, priority, tags, ts, dev)| TaskItem {
                id,
                title,
                description: None,
                status,
                completed,
                priority,
                due_date: Some("2026-12-26".into()),
                scheduled_time: None,
                repeat: None,
                tags,
                subtasks: vec![],
                linked_note_id: None,
                external: None,
                updated_at: Some(ts),
                deleted_at: None,
                device_id: Some(dev),
            },
        )
}

fn arb_habit() -> impl Strategy<Value = HabitItem> {
    (
        prop_oneof!["h-1", "h-2"],
        "[a-zA-Z]{1,12}",
        prop::collection::vec(prop_oneof!["2026-12-24", "2026-12-25", "2026-12-26"], 0..4),
        0u64..4u64,
        prop_oneof!["dev-a", "dev-b"],
    )
        .prop_map(|(id, name, completed_dates, ts, dev)| HabitItem {
            id,
            name,
            color: "indigo".into(),
            completed_dates,
            updated_at: Some(ts),
            deleted_at: None,
            device_id: Some(dev),
        })
}

fn arb_note() -> impl Strategy<Value = NotePage> {
    (
        prop_oneof!["n-1", "n-2"],
        "[a-zA-Z0-9]{1,12}",
        0u64..4u64,
        prop_oneof!["dev-a", "dev-b"],
        prop::collection::vec(
            (
                prop_oneof!["b-1", "b-2", "b-3"],
                "[a-zA-Z0-9 ]{0,16}",
                0u64..4u64,
                prop_oneof!["dev-a", "dev-b"],
            ),
            0..4,
        ),
    )
        .prop_map(|(id, title, last_opened, dev, blocks)| NotePage {
            id,
            icon: "📝".into(),
            title,
            updated_at: "2026-12-26".into(),
            folder_id: None,
            is_favorite: None,
            last_opened_at: Some(last_opened),
            source_url: None,
            external: None,
            deleted_at: None,
            device_id: Some(dev),
            blocks: blocks
                .into_iter()
                .map(|(bid, content, bts, bdev)| NoteBlock {
                    id: bid,
                    block_type: "paragraph".into(),
                    content,
                    checked: None,
                    linked_entity_id: None,
                    updated_at: Some(bts),
                    deleted_at: None,
                    device_id: Some(bdev),
                })
                .collect(),
        })
}

fn arb_rss() -> impl Strategy<Value = RssFeed> {
    (
        prop_oneof!["f-1", "f-2"],
        "[a-zA-Z]{1,10}",
        prop::collection::vec(
            (
                prop_oneof!["a-1", "a-2", "a-3"],
                "[a-zA-Z]{1,10}",
                any::<bool>(),
                prop::option::of(prop_oneof!["n-1", "n-2"]),
            ),
            0..3,
        ),
    )
        .prop_map(|(id, title, items)| RssFeed {
            id,
            title,
            url: "https://example.com/rss".into(),
            category: "tech".into(),
            last_fetched_at: None,
            items: items
                .into_iter()
                .map(|(aid, atitle, read, saved)| RssArticle {
                    id: aid,
                    title: atitle,
                    link: "https://example.com/1".into(),
                    pub_date: "2026-12-26".into(),
                    summary: "sum".into(),
                    read,
                    saved_note_id: saved,
                })
                .collect(),
        })
}

fn arb_snapshot() -> impl Strategy<Value = WorkspaceSnapshot> {
    (
        prop_oneof!["dev-a", "dev-b", "dev-c"],
        0u64..10u64,
        prop::collection::vec(arb_task(), 0..4),
        prop::collection::vec(arb_habit(), 0..3),
        prop::collection::vec(arb_note(), 0..3),
        prop::collection::vec(arb_rss(), 0..2),
    )
        .prop_map(|(dev, lm, tasks, habits, notes, rss_feeds)| WorkspaceSnapshot {
            schema_version: Some(CURRENT_SCHEMA_VERSION),
            device_id: Some(dev),
            last_modified_at: Some(lm),
            tasks,
            events: vec![],
            habits,
            notes,
            folders: vec![],
            rss_feeds,
            bookmarks: vec![],
            prompts: vec![],
            saved_tools: vec![],
            calendar_subscriptions: vec![],
            settings: None,
        })
}

fn canonical_json(mut snap: WorkspaceSnapshot) -> serde_json::Value {
    snap.device_id = None;
    snap.tasks.sort_by(|a, b| a.id.cmp(&b.id));
    for t in &mut snap.tasks {
        t.tags.sort();
        t.tags.dedup();
    }
    snap.habits.sort_by(|a, b| a.id.cmp(&b.id));
    for h in &mut snap.habits {
        h.completed_dates.sort();
        h.completed_dates.dedup();
    }
    snap.notes.sort_by(|a, b| a.id.cmp(&b.id));
    for n in &mut snap.notes {
        n.blocks.sort_by(|a, b| a.id.cmp(&b.id));
    }
    snap.rss_feeds.sort_by(|a, b| a.id.cmp(&b.id));
    for f in &mut snap.rss_feeds {
        f.items.sort_by(|a, b| a.id.cmp(&b.id));
    }
    serde_json::to_value(snap).unwrap()
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(80))]

    /// I1 & I2: Sync Semilattice (Commutativity, Associativity, Idempotence, Monotonicity)
    #[test]
    fn prop_sync_semilattice_laws(a in arb_snapshot(), b in arb_snapshot(), c in arb_snapshot()) {
        let (ab, c1) = merge_snapshots(&a, &b, false);
        let (ba, c2) = merge_snapshots(&b, &a, false);
        prop_assert_eq!(c1, 0);
        prop_assert_eq!(c2, 0);

        // Commutativity: A ⊔ B == B ⊔ A
        prop_assert_eq!(canonical_json(ab.clone()), canonical_json(ba));

        // Idempotence: (A ⊔ A) ⊔ A == A ⊔ A
        let (aa, _) = merge_snapshots(&a, &a, false);
        let (aaa, _) = merge_snapshots(&aa, &a, false);
        prop_assert_eq!(canonical_json(aa), canonical_json(aaa));

        // Associativity: (A ⊔ B) ⊔ C == A ⊔ (B ⊔ C)
        let (ab_c, _) = merge_snapshots(&ab, &c, false);
        let (bc, _) = merge_snapshots(&b, &c, false);
        let (a_bc, _) = merge_snapshots(&a, &bc, false);
        prop_assert_eq!(canonical_json(ab_c), canonical_json(a_bc));
    }

    /// I6: XML escaping guarantees well-formed XML 1.0 text (no raw <, >, ", ', unescaped &, or illegal XML 1.0 control chars)
    #[test]
    fn prop_notify_escape_xml_safe(raw in ".*") {
        let escaped = escape_xml(&raw);
        prop_assert!(!escaped.contains('<'));
        prop_assert!(!escaped.contains('>'));
        prop_assert!(!escaped.contains('"'));
        prop_assert!(!escaped.contains('\''));
        for ch in escaped.chars() {
            let cp = ch as u32;
            let valid_xml_10 = cp == 0x09 || cp == 0x0A || cp == 0x0D || cp >= 0x20;
            prop_assert!(valid_xml_10, "illegal XML 1.0 char U+{:04X}", cp);
        }
        // Every '&' must start a known entity
        let bytes = escaped.as_bytes();
        for (i, &b) in bytes.iter().enumerate() {
            if b == b'&' {
                let tail = &escaped[i..];
                let ok = tail.starts_with("&amp;")
                    || tail.starts_with("&lt;")
                    || tail.starts_with("&gt;")
                    || tail.starts_with("&quot;")
                    || tail.starts_with("&apos;");
                prop_assert!(ok, "unescaped ampersand in: {}", tail);
            }
        }
    }

    /// I6b: Placeholder expansion is single-pass, UTF-8 safe, and never leaks missing vars
    #[test]
    fn prop_placeholder_expansion_safe(
        prefix in "[a-zA-Z0-9 _中文]{0,12}",
        key in "[A-Z][A-Z0-9_]{1,10}",
        val in "[a-zA-Z0-9_${}-]{1,16}",
        present in any::<bool>()
    ) {
        let input = format!("{prefix} --token=${{{key}}}");
        let mut env = HashMap::new();
        if present {
            env.insert(key.clone(), val.clone());
        }
        let res = expand_command_placeholders(&input, &env);
        if present {
            let expanded = res.expect("present non-empty key must succeed");
            prop_assert!(expanded.contains(val.trim()));
        } else if std::env::var(&key).is_err() {
            let err = res.expect_err("missing key must fail").message;
            prop_assert!(err.contains(&key));
        }
    }

    /// I12: RSS/Atom parser never panics on arbitrary fuzz inputs
    #[test]
    fn prop_rss_parser_never_panics(raw in ".*") {
        let parsed = parse_rss_or_atom(&raw, "Fallback");
        prop_assert!(!parsed.feed_title.is_empty());
        prop_assert!(parsed.items.len() <= 20);
    }

    /// I13: HTML clipper never panics on arbitrary UTF-8 / CJK / Turkish 'İ' case-expanding HTML
    #[test]
    fn prop_html_clipper_utf8_safe(
        pre in "[a-zA-Z0-9中文İß<>=\"' ]{0,40}",
        mid in "[a-zA-Z0-9中文İß<>=\"' ]{0,40}",
        post in "[a-zA-Z0-9中文İß<>=\"' ]{0,40}"
    ) {
        let html = format!(
            "<html><head><title>{pre}</title><meta name=\"description\" content=\"{mid}\"></head><body><p>{pre}{mid}{post}</p></body></html>"
        );
        let clipped = clip_html_document("https://example.com", &html);
        prop_assert_eq!(clipped.url, "https://example.com");
    }
}

#[test]
fn prop_all_plugin_templates_have_consistent_variables_and_dingtalk_casing() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("target")
        .join("test-tmp")
        .join(format!("prop_plugins_{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);

    let templates = [
        "filesystem", "jira", "feishu", "github", "gitlab", "linear",
        "notion", "dingtalk", "slack", "gcal", "custom",
    ];
    for tpl in templates {
        let plugin = scaffold_plugin_template(&dir, tpl).expect("scaffold ok");
        assert!(!plugin.display_name.is_empty());
        assert!(!plugin.skill_summary.as_deref().unwrap_or("").is_empty());
        // Verify every ${VAR} inside mcp_config.json is declared in plugin.variables
        let mcp_path = dir.join("plugins").join(&plugin.dir).join("mcp_config.json");
        if mcp_path.exists() {
            let raw = fs::read_to_string(&mcp_path).unwrap();
            let mut idx = 0;
            while let Some(pos) = raw[idx..].find("${") {
                let start = idx + pos + 2;
                if let Some(end) = raw[start..].find('}') {
                    let var = &raw[start..start + end];
                    assert!(
                        plugin.variables.iter().any(|v| v == var),
                        "template {tpl} uses ${{{var}}} in mcp_config.json but omitted it from variables"
                    );
                    idx = start + end + 1;
                } else {
                    break;
                }
            }
        }
        if tpl == "dingtalk" {
            assert!(plugin.variables.contains(&"DINGTALK_Client_ID".to_string()));
            assert!(plugin.variables.contains(&"DINGTALK_Client_Secret".to_string()));
        }
    }
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn prop_secrets_roundtrip_and_delete() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("target")
        .join("test-tmp")
        .join(format!("prop_secrets_{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    let _ = save_local_secret(&dir, "API_KEY", "sk-12345").unwrap();
    assert_eq!(load_local_secrets(&dir).unwrap().get("API_KEY").map(String::as_str), Some("sk-12345"));
    let _ = save_local_secret(&dir, "API_KEY", "   ").unwrap();
    assert!(!load_local_secrets(&dir).unwrap().contains_key("API_KEY"));
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn bench_sqlite_storage_and_rust_sync() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("target")
        .join("test-tmp")
        .join(format!("bench_sqlite_{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);

    let repo = SqliteWorkspaceRepository::new(dir.clone());
    let snap = WorkspaceSnapshot {
        schema_version: Some(CURRENT_SCHEMA_VERSION),
        device_id: Some("dev-bench".into()),
        last_modified_at: Some(1_000_000),
        tasks: (0..200)
            .map(|i| TaskItem {
                id: format!("t-{i}"),
                title: format!("Task {i}"),
                description: None,
                status: "todo".into(),
                completed: false,
                priority: "medium".into(),
                due_date: Some("2026-12-26".into()),
                scheduled_time: None,
                repeat: None,
                tags: vec!["work".into()],
                subtasks: vec![],
                linked_note_id: None,
                external: None,
                updated_at: Some(1000 + i),
                deleted_at: None,
                device_id: Some("dev-bench".into()),
            })
            .collect(),
        ..Default::default()
    };

    repo.save(&snap).unwrap();

    let t0 = Instant::now();
    for _ in 0..50 {
        repo.save(&snap).unwrap();
    }
    let save_ms = t0.elapsed().as_secs_f64() * 1000.0;

    let t1 = Instant::now();
    for _ in 0..100 {
        let _ = repo.load().unwrap();
    }
    let load_ms = t1.elapsed().as_secs_f64() * 1000.0;

    let t2 = Instant::now();
    for _ in 0..200 {
        let _ = repo.status();
    }
    let status_ms = t2.elapsed().as_secs_f64() * 1000.0;

    eprintln!(
        "RUST_BENCH save_50={:.2}ms load_100={:.2}ms status_200={:.2}ms",
        save_ms, load_ms, status_ms
    );

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn test_sqlite_fts5_wikilink_graph_and_stdio_mcp_server_roundtrip() {
    use all_set_lib::infra::brain::extract_wikilinks;
    use all_set_lib::infra::mcp_server::serve_mcp_io;
    use std::io::Cursor;

    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("target")
        .join("test-tmp")
        .join(format!("mcp_brain_e2e_{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);

    assert_eq!(extract_wikilinks("见 [[设计文档]] 与 [[设计文档|别名]] 和 [[API规范]]"), vec!["设计文档", "API规范"]);

    let repo = SqliteWorkspaceRepository::new(dir.clone());
    let reqs = [
        r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}"#,
        r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#,
        r#"{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}"#,
        r##"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"allset_put_note","arguments":{"title":"支付网关架构","content":"# 核心决策\n采用幂等键设计，详见 [[风控策略]]"}}}"##,
        r#"{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"allset_put_note","arguments":{"title":"风控策略","content":"大额交易触发二次验证"}}}"#,
        r#"{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"allset_create_task","arguments":{"title":"压测支付网关","priority":"high"}}}"#,
        r#"{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"allset_search_memory","arguments":{"query":"支付网关架构","limit":5}}}"#,
        r#"{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"allset_get_today","arguments":{}}}"#,
    ]
    .join("\n");

    let mut out = Vec::new();
    serve_mcp_io(&repo, Cursor::new(reqs.as_bytes()), &mut out);
    let out_str = String::from_utf8(out).unwrap();
    let resps: Vec<serde_json::Value> = out_str
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();

    // 7 requests with id (notification produces no response)
    assert_eq!(resps.len(), 7);
    assert_eq!(resps[0]["result"]["serverInfo"]["name"], "all-set");
    assert_eq!(resps[1]["result"]["tools"].as_array().unwrap().len(), 8);

    // Search for "支付网关架构" via SQLite FTS5 + 1-hop [[风控策略]] wikilink must return BOTH notes!
    let search_text = resps[5]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(search_text.contains("支付网关架构"));
    assert!(search_text.contains("风控策略"), "1-hop wikilink neighbor must be recalled: {search_text}");

    // Today tool must list the newly created task
    let today_text = resps[6]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(today_text.contains("压测支付网关"));

    let _ = fs::remove_dir_all(&dir);
}
