//! Local store: one SQLite database and one folder per project for its files.
//!
//! Documents (project, model, photo) are stored as JSON; the loose columns
//! only exist to list and filter. `SqliteStore` implements every repository
//! trait; each trait lives in its own file.

mod archive;
mod catalog;
mod models;
mod photos;
mod projects;
mod settings;
mod shares;
mod usage;
mod users;

use crate::domain::message::{keys, AppError, AppResult};
use crate::ports::repository::Repositories;
use rusqlite::Connection;
use serde::{de::DeserializeOwned, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

/// Database file. Version 2 of the store uses English table and field names;
/// a `yuxi.db` left by an older build in the same folder is never touched.
pub const DATABASE_FILE: &str = "yuxi-v2.db";
/// Folder with one sub-folder per project.
pub const PROJECTS_DIR: &str = "projects";

/// Schema changes, in order. `PRAGMA user_version` records how many have been
/// applied; a new change is appended here, never edited in place.
const MIGRATIONS: &[&str] = &["
CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, client TEXT NOT NULL, status TEXT NOT NULL, updated_at TEXT NOT NULL, doc TEXT NOT NULL);
CREATE TABLE photos (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, position INTEGER NOT NULL, doc TEXT NOT NULL);
CREATE INDEX photos_by_project ON photos(project_id, position);
CREATE TABLE models (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, version INTEGER NOT NULL, origin TEXT NOT NULL, note TEXT NOT NULL, author TEXT NOT NULL, created_at TEXT NOT NULL, doc TEXT NOT NULL, UNIQUE(project_id, version));
CREATE TABLE simulations (project_id TEXT PRIMARY KEY, created_at TEXT NOT NULL, engine_version TEXT NOT NULL, doc TEXT NOT NULL);
CREATE TABLE reports (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, file TEXT NOT NULL, created_at TEXT NOT NULL, author TEXT NOT NULL, app_version TEXT NOT NULL, engine_version TEXT NOT NULL);
CREATE TABLE turbines (id TEXT PRIMARY KEY, doc TEXT NOT NULL);
CREATE TABLE bases (id TEXT PRIMARY KEY, doc TEXT NOT NULL);
CREATE TABLE catalog_history (id INTEGER PRIMARY KEY AUTOINCREMENT, changed_at TEXT NOT NULL, user_name TEXT NOT NULL, entity TEXT NOT NULL, entity_id TEXT NOT NULL, action TEXT NOT NULL, before_doc TEXT, after_doc TEXT);
CREATE TABLE measurements (id TEXT PRIMARY KEY, model_id TEXT NOT NULL, doc TEXT NOT NULL);
CREATE TABLE api_usage (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, used_at TEXT NOT NULL, model TEXT NOT NULL, stage TEXT NOT NULL, input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, cost_usd REAL NOT NULL, request_id TEXT NOT NULL, note TEXT NOT NULL);
CREATE INDEX usage_by_project ON api_usage(project_id);
CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, pin_hash TEXT, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
", "
CREATE TABLE coatings (id TEXT PRIMARY KEY, doc TEXT NOT NULL);
", "
CREATE TABLE shares (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, created_at TEXT NOT NULL, doc TEXT NOT NULL);
CREATE INDEX shares_by_project ON shares(project_id, created_at);
", "
CREATE TABLE fans (id TEXT PRIMARY KEY, doc TEXT NOT NULL);
"];

pub struct SqliteStore {
    conn: Mutex<Connection>,
    dir: PathBuf,
}

impl From<rusqlite::Error> for AppError {
    fn from(e: rusqlite::Error) -> Self {
        AppError::storage(keys::ERROR_STORAGE).with("detail", e.to_string())
    }
}

fn to_json<T: Serialize>(v: &T) -> AppResult<String> {
    Ok(serde_json::to_string(v)?)
}

fn from_json<T: DeserializeOwned>(s: &str) -> AppResult<T> {
    serde_json::from_str(s).map_err(|e| AppError::storage(keys::ERROR_STORAGE_CORRUPT_RECORD).with("detail", e.to_string()))
}

/// A stored project, whatever version of the app wrote it.
fn project_from_json(s: &str) -> AppResult<crate::domain::project::Project> {
    let corrupt = |e: serde_json::Error| AppError::storage(keys::ERROR_STORAGE_CORRUPT_RECORD).with("detail", e.to_string());
    crate::domain::project::Project::from_stored(serde_json::from_str(s).map_err(corrupt)?).map_err(corrupt)
}

/// Text of an enum that serializes as a plain string (`"admin"`, `"manual"`), for its own column.
fn enum_text<T: Serialize>(v: &T) -> AppResult<String> {
    Ok(serde_json::to_value(v)?.as_str().unwrap_or_default().to_string())
}

fn enum_from_text<T: DeserializeOwned>(s: &str) -> AppResult<T> {
    serde_json::from_value(serde_json::Value::String(s.to_string())).map_err(|e| AppError::storage(keys::ERROR_STORAGE_CORRUPT_RECORD).with("detail", e.to_string()))
}

fn migrate(conn: &Connection) -> AppResult<()> {
    let applied: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(applied.max(0) as usize) {
        // The version moves in the same transaction as the change it records.
        conn.execute_batch(&format!("BEGIN;\n{sql}\nPRAGMA user_version = {};\nCOMMIT;", i + 1))?;
    }
    Ok(())
}

impl SqliteStore {
    pub fn new(data_dir: &Path) -> AppResult<Self> {
        std::fs::create_dir_all(data_dir.join(PROJECTS_DIR))?;
        let conn = Connection::open(data_dir.join(DATABASE_FILE))?;
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")?;
        migrate(&conn)?;
        Ok(SqliteStore { conn: Mutex::new(conn), dir: data_dir.to_path_buf() })
    }

    fn conn(&self) -> MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// `doc` column of every row of a table, by id.
    fn docs<T: DeserializeOwned>(&self, table: &str) -> AppResult<Vec<T>> {
        let c = self.conn();
        let mut s = c.prepare(&format!("SELECT doc FROM {table} ORDER BY id"))?;
        let docs = s.query_map([], |r| r.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?;
        docs.iter().map(|d| from_json(d)).collect()
    }
}

/// Opens (creating it if needed) the store in `data_dir` and returns it behind
/// the repository traits. It does not seed anything: the first-run service does.
pub fn open(data_dir: &Path) -> AppResult<Repositories> {
    let store = Arc::new(SqliteStore::new(data_dir)?);
    Ok(Repositories {
        data_dir: data_dir.to_path_buf(),
        projects: store.clone(),
        photos: store.clone(),
        models: store.clone(),
        catalog: store.clone(),
        usage: store.clone(),
        users: store.clone(),
        settings: store.clone(),
        shares: store.clone(),
        archive: store,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uses_a_new_database_and_leaves_the_legacy_one_alone() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("yuxi.db"), b"legacy database").unwrap();
        std::fs::create_dir_all(dir.path().join("proyectos/abc")).unwrap();
        let repos = open(dir.path()).unwrap();
        assert_eq!(repos.data_dir, dir.path());
        assert!(dir.path().join("yuxi-v2.db").is_file());
        assert!(dir.path().join("projects").is_dir());
        assert_eq!(repos.projects.project_dir("abc"), dir.path().join("projects").join("abc"));
        assert_eq!(repos.photos.photos_dir("abc"), dir.path().join("projects").join("abc").join("photos"));
        assert_eq!(std::fs::read(dir.path().join("yuxi.db")).unwrap(), b"legacy database");
        assert!(dir.path().join("proyectos/abc").is_dir());
        // Nothing is seeded on open.
        assert!(repos.users.list().unwrap().is_empty());
        assert!(repos.catalog.catalog().unwrap().turbines.is_empty());
    }

    #[test]
    fn migrations_run_once_and_record_their_version() {
        let dir = tempfile::tempdir().unwrap();
        let store = SqliteStore::new(dir.path()).unwrap();
        let version = |s: &SqliteStore| s.conn().pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0)).unwrap();
        assert_eq!(version(&store), MIGRATIONS.len() as i64);
        store.conn().execute("INSERT INTO settings (key, value) VALUES ('probe', '1')", []).unwrap();
        drop(store);
        // Reopening applies nothing again and keeps the data.
        let store = SqliteStore::new(dir.path()).unwrap();
        assert_eq!(version(&store), MIGRATIONS.len() as i64);
        let kept: String = store.conn().query_row("SELECT value FROM settings WHERE key = 'probe'", [], |r| r.get(0)).unwrap();
        assert_eq!(kept, "1");
        // English schema.
        let tables: Vec<String> = {
            let c = store.conn();
            let mut s = c.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").unwrap();
            let v = s.query_map([], |r| r.get(0)).unwrap().collect::<Result<Vec<String>, _>>().unwrap();
            v
        };
        assert_eq!(tables, ["api_usage", "bases", "catalog_history", "coatings", "fans", "measurements", "models", "photos", "projects", "reports", "settings", "shares", "simulations", "turbines", "users"]);
    }

    #[test]
    fn enum_columns_round_trip_and_reject_unknown_text() {
        use crate::domain::building::ModelOrigin;
        use crate::domain::settings::Role;
        assert_eq!(enum_text(&Role::Admin).unwrap(), "admin");
        assert_eq!(enum_text(&ModelOrigin::Imported).unwrap(), "imported");
        assert_eq!(enum_from_text::<Role>("engineer").unwrap(), Role::Engineer);
        let e = enum_from_text::<Role>("administrador").unwrap_err();
        assert_eq!((e.code, e.key()), (crate::domain::message::ErrorCode::Storage, keys::ERROR_STORAGE_CORRUPT_RECORD));
    }
}
