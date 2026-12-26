use crate::domain::{StorageStatus, WorkspaceSnapshot, CURRENT_SCHEMA_VERSION};
use crate::error::AppError;
use rusqlite::{params, Connection};
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

pub trait WorkspaceRepository: Send + Sync {
    fn load(&self) -> Result<Option<WorkspaceSnapshot>, AppError>;
    fn save(&self, snapshot: &WorkspaceSnapshot) -> Result<(), AppError>;
    fn status(&self) -> StorageStatus;
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 内嵌 SQLite 本地仓储，自动兼容并迁移旧版 JSON 工作区（含升级前自动备份）。
pub struct SqliteWorkspaceRepository {
    app_data_dir: PathBuf,
    db_path: PathBuf,
    legacy_json_paths: Vec<PathBuf>,
}

impl SqliteWorkspaceRepository {
    pub fn new(app_data_dir: PathBuf) -> Self {
        Self {
            db_path: app_data_dir.join("allset.db"),
            legacy_json_paths: vec![
                app_data_dir.join("workspace.v3.json"),
                app_data_dir.join("workspace.v2.json"),
                app_data_dir.join("workspace.v1.json"),
            ],
            app_data_dir,
        }
    }

    fn backup_dir(&self) -> PathBuf {
        self.app_data_dir.join("backups")
    }

    fn open_conn(&self) -> Result<Connection, AppError> {
        fs::create_dir_all(&self.app_data_dir)
            .map_err(|e| AppError::storage(format!("创建应用数据目录失败: {e}")))?;
        let conn = Connection::open(&self.db_path)
            .map_err(|e| AppError::storage(format!("打开 SQLite 数据库失败: {e}")))?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            CREATE TABLE IF NOT EXISTS workspace_store (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                schema_version INTEGER NOT NULL,
                device_id TEXT NOT NULL,
                updated_at INTEGER NOT NULL,
                payload_json TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sync_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                channel TEXT NOT NULL,
                synced_at INTEGER NOT NULL,
                summary TEXT NOT NULL
            );
            ",
        )
        .map_err(|e| AppError::storage(format!("初始化 SQLite 表结构失败: {e}")))?;
        Ok(conn)
    }

    fn create_migration_backup(&self, label: &str, raw: &str) -> Result<(), AppError> {
        let dir = self.backup_dir();
        fs::create_dir_all(&dir)
            .map_err(|e| AppError::storage(format!("创建备份目录失败: {e}")))?;
        let name = format!("workspace.{label}.{}.bak.json", now_millis());
        fs::write(dir.join(name), raw)
            .map_err(|e| AppError::storage(format!("写入迁移备份失败: {e}")))?;
        Ok(())
    }

    pub fn normalize_snapshot(mut snapshot: WorkspaceSnapshot) -> WorkspaceSnapshot {
        let ts = now_millis();
        let dev_id = snapshot
            .device_id
            .clone()
            .unwrap_or_else(|| format!("desktop-{}", std::env::consts::OS));

        snapshot.schema_version = Some(CURRENT_SCHEMA_VERSION);
        snapshot.device_id = Some(dev_id.clone());
        if snapshot.last_modified_at.is_none() {
            snapshot.last_modified_at = Some(ts);
        }

        for t in &mut snapshot.tasks {
            if t.updated_at.is_none() {
                t.updated_at = Some(ts);
            }
            if t.device_id.is_none() {
                t.device_id = Some(dev_id.clone());
            }
        }
        for e in &mut snapshot.events {
            if e.updated_at.is_none() {
                e.updated_at = Some(ts);
            }
            if e.device_id.is_none() {
                e.device_id = Some(dev_id.clone());
            }
        }
        for h in &mut snapshot.habits {
            if h.updated_at.is_none() {
                h.updated_at = Some(ts);
            }
            if h.device_id.is_none() {
                h.device_id = Some(dev_id.clone());
            }
        }
        for n in &mut snapshot.notes {
            if n.device_id.is_none() {
                n.device_id = Some(dev_id.clone());
            }
            for b in &mut n.blocks {
                if b.updated_at.is_none() {
                    b.updated_at = Some(ts);
                }
                if b.device_id.is_none() {
                    b.device_id = Some(dev_id.clone());
                }
            }
        }

        snapshot
    }
}

impl WorkspaceRepository for SqliteWorkspaceRepository {
    fn load(&self) -> Result<Option<WorkspaceSnapshot>, AppError> {
        let conn = self.open_conn()?;
        let mut stmt = conn
            .prepare("SELECT payload_json FROM workspace_store WHERE id = 1")
            .map_err(|e| AppError::storage(format!("查询 SQLite 失败: {e}")))?;

        let existing: Option<String> = stmt
            .query_row([], |row| row.get(0))
            .ok();

        if let Some(raw) = existing {
            let parsed: WorkspaceSnapshot = serde_json::from_str(&raw)
                .map_err(|e| AppError::storage(format!("反序列化工作区失败: {e}")))?;
            return Ok(Some(parsed));
        }

        // 若 SQLite 尚无记录，检查是否存在旧版 JSON 文件并自动备份迁移
        if let Some(legacy) = self.legacy_json_paths.iter().find(|p| p.exists()) {
            let raw = fs::read_to_string(legacy)
                .map_err(|e| AppError::storage(format!("读取旧版工作区失败: {e}")))?;
            let parsed: WorkspaceSnapshot = serde_json::from_str(&raw)
                .map_err(|e| AppError::storage(format!("解析旧版 JSON 失败: {e}")))?;
            let ver = parsed.schema_version.unwrap_or(1);
            self.create_migration_backup(&format!("v{ver}-to-sqlite"), &raw)?;
            let normalized = Self::normalize_snapshot(parsed);
            self.save(&normalized)?;
            return Ok(Some(normalized));
        }

        Ok(None)
    }

    fn save(&self, snapshot: &WorkspaceSnapshot) -> Result<(), AppError> {
        let conn = self.open_conn()?;
        let mut normalized = Self::normalize_snapshot(snapshot.clone());
        let ts = now_millis();
        normalized.last_modified_at = Some(ts);
        let device_id = normalized
            .device_id
            .clone()
            .unwrap_or_else(|| format!("desktop-{}", std::env::consts::OS));

        let serialized = serde_json::to_string(&normalized)
            .map_err(|e| AppError::storage(format!("序列化工作区失败: {e}")))?;

        conn.execute(
            "INSERT INTO workspace_store (id, schema_version, device_id, updated_at, payload_json)
             VALUES (1, ?1, ?2, ?3, ?4)
             ON CONFLICT(id) DO UPDATE SET
               schema_version = excluded.schema_version,
               device_id = excluded.device_id,
               updated_at = excluded.updated_at,
               payload_json = excluded.payload_json",
            params![CURRENT_SCHEMA_VERSION, device_id, ts as i64, serialized],
        )
        .map_err(|e| AppError::storage(format!("写入 SQLite 失败: {e}")))?;

        Ok(())
    }

    fn status(&self) -> StorageStatus {
        let backup_count = fs::read_dir(self.backup_dir())
            .map(|entries| entries.filter_map(Result::ok).count())
            .unwrap_or(0);
        let device_id = self
            .load()
            .ok()
            .flatten()
            .and_then(|s| s.device_id)
            .unwrap_or_else(|| format!("desktop-{}", std::env::consts::OS));

        StorageStatus {
            schema_version: CURRENT_SCHEMA_VERSION,
            device_id,
            backup_count,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::TaskItem;

    fn test_temp_dir(name: &str) -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("test-tmp")
            .join(format!("{name}_{}", std::process::id()))
    }

    #[test]
    fn roundtrip_save_and_load_sqlite_workspace() {
        let dir = test_temp_dir("all_set_sqlite_test");
        let _ = fs::remove_dir_all(&dir);
        let repo = SqliteWorkspaceRepository::new(dir.clone());
        let snapshot = WorkspaceSnapshot {
            schema_version: Some(CURRENT_SCHEMA_VERSION),
            device_id: Some("dev-unit".into()),
            last_modified_at: Some(123456),
            tasks: vec![TaskItem {
                id: "t-test".into(),
                title: "SQLite 持久化自测".into(),
                description: None,
                status: "todo".into(),
                completed: false,
                priority: "high".into(),
                due_date: None,
                scheduled_time: Some("10:00".into()),
                repeat: Some("weekly".into()),
                tags: vec!["test".into()],
                subtasks: vec![],
                linked_note_id: None,
                external: None,
                updated_at: Some(123456),
                deleted_at: None,
                device_id: Some("dev-unit".into()),
            }],
            events: vec![],
            habits: vec![],
            notes: vec![],
            folders: vec![],
            rss_feeds: vec![],
            bookmarks: vec![],
            prompts: vec![],
            settings: Some(serde_json::json!({ "theme": "dark" })),
        };

        repo.save(&snapshot).expect("save should succeed");
        let loaded = repo.load().expect("load should succeed").expect("should exist");
        assert!(dir.join("allset.db").exists());
        assert_eq!(loaded.schema_version, Some(CURRENT_SCHEMA_VERSION));
        assert_eq!(loaded.tasks.len(), 1);
        assert_eq!(loaded.tasks[0].title, "SQLite 持久化自测");
        assert_eq!(loaded.settings.unwrap()["theme"], "dark");

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn migrates_legacy_json_to_sqlite_with_automatic_backup() {
        let dir = test_temp_dir("all_set_migrate_sqlite_test");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let v1_json = r#"{
          "tasks": [{
            "id": "t-legacy",
            "title": "旧版 v1 任务",
            "status": "todo",
            "completed": false,
            "priority": "medium",
            "tags": [],
            "subtasks": []
          }],
          "events": [],
          "habits": [],
          "notes": []
        }"#;
        fs::write(dir.join("workspace.v1.json"), v1_json).unwrap();

        let repo = SqliteWorkspaceRepository::new(dir.clone());
        let migrated = repo.load().expect("migrate load should succeed").expect("exists");
        assert_eq!(migrated.schema_version, Some(CURRENT_SCHEMA_VERSION));
        assert!(migrated.tasks[0].updated_at.is_some());
        assert!(dir.join("allset.db").exists());
        assert_eq!(repo.status().backup_count, 1);

        let _ = fs::remove_dir_all(dir);
    }
}
