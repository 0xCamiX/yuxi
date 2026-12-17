//! Storage, as the use cases see it. The SQLite adapter implements these
//! traits today; a sync backend can implement the same ones later.

use crate::domain::ai::{ApiUsage, MonthUsage, ProjectUsage};
use crate::domain::building::{BuildingModel, ModelOrigin, ModelVersion};
use crate::domain::share::ShareLink;
use crate::domain::catalog::{Catalog, CatalogChange, FanModel, Measurement, RoofCoating, TurbineBase, TurbineModel};
use crate::domain::message::AppResult;
use crate::domain::photo::PhotoRecord;
use crate::domain::project::{Project, ProjectSummary, ReportRecord};
use crate::domain::settings::{Locale, Preferences, Settings, User};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::Arc;

pub trait ProjectRepository: Send + Sync {
    /// Folder that holds the project's files (photos, reports).
    fn project_dir(&self, id: &str) -> PathBuf;
    fn save(&self, project: &Project) -> AppResult<()>;
    /// Fails with `not_found` if there is no such project.
    fn get(&self, id: &str) -> AppResult<Project>;
    fn exists(&self, id: &str) -> AppResult<bool>;
    /// Most recently updated first.
    fn list(&self) -> AppResult<Vec<ProjectSummary>>;
    /// Deletes the project with its photos, models, simulation and reports,
    /// and its folder. API usage records are kept: they are the organization's
    /// accounting, not client data.
    fn delete(&self, id: &str) -> AppResult<()>;

    /// Stores the last simulation of the project (one per project).
    fn save_simulation(&self, project_id: &str, engine_version: &str, doc: &Value) -> AppResult<()>;
    fn simulation(&self, project_id: &str) -> AppResult<Option<Value>>;

    fn add_report(&self, project_id: &str, file: &str, author: &str, engine_version: &str) -> AppResult<()>;
    /// Newest first.
    fn reports(&self, project_id: &str) -> AppResult<Vec<ReportRecord>>;
}

pub trait PhotoRepository: Send + Sync {
    fn photos_dir(&self, project_id: &str) -> PathBuf;
    fn save(&self, photo: &PhotoRecord) -> AppResult<()>;
    /// In import order.
    fn list(&self, project_id: &str) -> AppResult<Vec<PhotoRecord>>;
    fn get(&self, id: &str) -> AppResult<PhotoRecord>;
    /// Deletes the record and its files.
    fn delete(&self, id: &str) -> AppResult<()>;
    /// Next number for the label (F01, F02...): numbers are not reused after a delete.
    fn next_number(&self, project_id: &str) -> AppResult<usize>;
}

pub trait ModelRepository: Send + Sync {
    /// Saves a new version and returns its number. A model identical to the
    /// current one creates no version.
    fn save(&self, project_id: &str, model: &BuildingModel, origin: ModelOrigin, note: &str, author: &str) -> AppResult<i64>;
    fn current(&self, project_id: &str) -> AppResult<Option<(ModelVersion, BuildingModel)>>;
    /// Newest first.
    fn versions(&self, project_id: &str) -> AppResult<Vec<ModelVersion>>;
    fn version(&self, project_id: &str, version: i64) -> AppResult<BuildingModel>;
}

pub trait CatalogRepository: Send + Sync {
    fn catalog(&self) -> AppResult<Catalog>;
    /// Inserts the starting catalog without leaving history. Only meant for an empty catalog.
    fn seed(&self, catalog: &Catalog) -> AppResult<()>;
    /// Saves and records the change in the history; saving without changes leaves no trace.
    fn save_turbine(&self, turbine: &TurbineModel, user: &str) -> AppResult<()>;
    fn save_base(&self, base: &TurbineBase, user: &str) -> AppResult<()>;
    fn save_coating(&self, coating: &RoofCoating, user: &str) -> AppResult<()>;
    fn save_fan(&self, fan: &FanModel, user: &str) -> AppResult<()>;
    /// Newest first.
    fn history(&self, limit: u32) -> AppResult<Vec<CatalogChange>>;

    fn save_measurement(&self, measurement: &Measurement) -> AppResult<()>;
    fn measurements(&self) -> AppResult<Vec<Measurement>>;
    fn delete_measurement(&self, id: &str) -> AppResult<()>;
}

pub trait UsageRepository: Send + Sync {
    fn record(&self, usage: &ApiUsage) -> AppResult<()>;
    /// Most recent records first (capped); `None` lists all projects.
    fn list(&self, project_id: Option<&str>) -> AppResult<Vec<ApiUsage>>;
    /// Totals by month over the whole history, most recent first.
    fn by_month(&self, project_id: Option<&str>) -> AppResult<Vec<MonthUsage>>;
    /// Totals by project, highest spend first. `name` is `None` for deleted projects.
    fn by_project(&self, project_id: Option<&str>) -> AppResult<Vec<ProjectUsage>>;
    fn project_spend(&self, project_id: &str) -> AppResult<f64>;
}

pub trait UserRepository: Send + Sync {
    /// By name.
    fn list(&self) -> AppResult<Vec<User>>;
    /// Creates or updates; never touches the PIN.
    fn save(&self, user: &User) -> AppResult<()>;
    /// `None` removes the PIN.
    fn set_pin(&self, id: &str, pin: Option<&str>) -> AppResult<()>;
    /// `true` if the PIN matches or the user has none. Fails with `not_found`
    /// if there is no active user with that id.
    fn pin_matches(&self, id: &str, pin: &str) -> AppResult<bool>;
}

pub trait SettingsRepository: Send + Sync {
    /// Defaults until something is saved.
    fn settings(&self) -> AppResult<Settings>;
    fn save_settings(&self, settings: &Settings) -> AppResult<()>;
    fn preferences(&self, user_id: &str) -> AppResult<Option<Preferences>>;
    fn save_preferences(&self, user_id: &str, preferences: &Preferences) -> AppResult<()>;
    /// Language the installation was first started in; the default for new users.
    fn install_locale(&self) -> AppResult<Option<Locale>>;
    fn set_install_locale(&self, locale: Locale) -> AppResult<()>;
}

pub const ARCHIVE_FORMAT: &str = "yuxi-project";
/// Version 2 uses English entry and field names; version 1 archives (Spanish) are not readable.
pub const ARCHIVE_FORMAT_VERSION: u32 = 2;

/// First entry of a `.yuxi` archive.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub format: String,
    pub format_version: u32,
    pub app_version: String,
    pub exported_at: String,
    /// Project name, to show before importing.
    pub project: String,
}

/// Packs a project with its photos, models and results into one `.yuxi` file,
/// and brings one back.
pub trait ProjectArchive: Send + Sync {
    fn export(&self, project_id: &str, dest: &Path) -> AppResult<Manifest>;
    /// Imports an exported project. If one with the same id exists it is only
    /// replaced when `replace` is true; otherwise it fails with `validation`
    /// and key `project.import.exists`.
    fn import(&self, src: &Path, replace: bool) -> AppResult<(Project, Manifest)>;
}

/// Everything the application stores, behind its traits.
/// Links published by this installation, with their address.
pub trait ShareRepository: Send + Sync {
    fn save(&self, link: &ShareLink) -> AppResult<()>;
    fn get(&self, id: &str) -> AppResult<Option<ShareLink>>;
    /// Links of a project, newest first.
    fn list(&self, project_id: &str) -> AppResult<Vec<ShareLink>>;
}

#[derive(Clone)]
pub struct Repositories {
    pub data_dir: PathBuf,
    pub projects: Arc<dyn ProjectRepository>,
    pub photos: Arc<dyn PhotoRepository>,
    pub models: Arc<dyn ModelRepository>,
    pub catalog: Arc<dyn CatalogRepository>,
    pub usage: Arc<dyn UsageRepository>,
    pub users: Arc<dyn UserRepository>,
    pub settings: Arc<dyn SettingsRepository>,
    pub shares: Arc<dyn ShareRepository>,
    pub archive: Arc<dyn ProjectArchive>,
}
