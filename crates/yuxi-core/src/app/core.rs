//! `Core`: the single entry point the desktop app and the development bridge
//! expose to the UI. It holds the repositories, the provider factory, the
//! session and the background jobs, and dispatches commands through the
//! registry.

use super::registry::Registry;
use crate::adapters::keychain::Keychain;
use crate::adapters::{sqlite, LiveProviders};
use crate::clock;
use crate::domain::ai::JobState;
use crate::domain::building::{BuildingModel, Finding, ModelVersion};
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::photo::{review_guide, Photo, ShotStatus};
use crate::domain::project::{Project, ReportRecord};
use crate::domain::settings::{Locale, Preferences, Settings, User};
use crate::engine::network::ENGINE_VERSION;
use crate::ports::repository::Repositories;
use crate::ports::secrets::{credential_name, SecretStore};
use crate::ports::ProviderFactory;
use crate::services::seeding;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

struct Inner {
    repos: Repositories,
    secrets: Arc<dyn SecretStore>,
    providers: Arc<dyn ProviderFactory>,
    registry: Registry,
    session: Mutex<Option<User>>,
    jobs: Mutex<HashMap<String, JobState>>,
    seeded: AtomicBool,
    seeding: Mutex<()>,
}

#[derive(Clone)]
pub struct Core {
    inner: Arc<Inner>,
}

/// What a command handler receives besides its arguments.
pub struct Ctx<'a> {
    pub core: &'a Core,
    session: Option<User>,
}

impl Ctx<'_> {
    /// The signed-in user. The registry guarantees there is one for every
    /// command that is not public.
    pub fn user(&self) -> AppResult<&User> {
        self.session.as_ref().ok_or_else(|| AppError::forbidden(keys::ERROR_SESSION_REQUIRED))
    }

    pub fn session(&self) -> Option<&User> {
        self.session.as_ref()
    }

    pub fn repos(&self) -> &Repositories {
        &self.core.inner.repos
    }
}

/// Everything the project screen needs, in one call.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProjectBundle {
    pub project: Project,
    pub photos: Vec<Photo>,
    pub guide: Vec<ShotStatus>,
    pub model: Option<ModelBundle>,
    pub simulation: Option<Value>,
    pub spent_usd: f64,
    pub reports: Vec<ReportRecord>,
    pub job: Option<JobState>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ModelBundle {
    pub version: ModelVersion,
    pub model: BuildingModel,
    pub findings: Vec<Finding>,
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Core {
    /// Production core: OS keychain and live providers.
    pub fn open(data_dir: &Path) -> AppResult<Self> {
        Self::with(data_dir, Arc::new(Keychain), Arc::new(LiveProviders))
    }

    /// Core over the given secret store and provider factory; tests and the
    /// development bridge use in-memory secrets and the simulated AI.
    pub fn with(data_dir: &Path, secrets: Arc<dyn SecretStore>, providers: Arc<dyn ProviderFactory>) -> AppResult<Self> {
        Ok(Core {
            inner: Arc::new(Inner {
                repos: sqlite::open(data_dir)?,
                secrets,
                providers,
                registry: Registry::standard(),
                session: Mutex::new(None),
                jobs: Mutex::new(HashMap::new()),
                seeded: AtomicBool::new(false),
                seeding: Mutex::new(()),
            }),
        })
    }

    /// Runs a command of the UI: looks it up, checks the caller's role and
    /// hands the arguments to its typed handler.
    pub fn dispatch(&self, name: &str, args: Value) -> AppResult<Value> {
        let command = self.inner.registry.get(name).ok_or_else(|| AppError::internal(keys::ERROR_COMMAND_UNKNOWN).with("command", name))?;
        if name == "app_info" {
            self.ensure_seeded(&args)?;
        }
        let session = lock(&self.inner.session).clone();
        command.min_role.authorize(session.as_ref())?;
        command.call(&Ctx { core: self, session }, args)
    }

    /// An empty installation is seeded by its first `app_info`, the first call
    /// of every page of the UI, in the language that call asks for. Until then
    /// there is no user to sign in as, so nothing else can write.
    fn ensure_seeded(&self, args: &Value) -> AppResult<()> {
        if self.inner.seeded.load(Ordering::Acquire) {
            return Ok(());
        }
        // Two pages may start at once: only one of them seeds.
        let _guard = lock(&self.inner.seeding);
        let locale = args.get("locale").and_then(|v| serde_json::from_value::<Locale>(v.clone()).ok());
        seeding::ensure_seeded(&self.inner.repos, locale)?;
        self.inner.seeded.store(true, Ordering::Release);
        Ok(())
    }

    pub fn command_names(&self) -> Vec<&'static str> {
        self.inner.registry.names()
    }

    pub fn repos(&self) -> &Repositories {
        &self.inner.repos
    }

    pub fn data_dir(&self) -> &Path {
        &self.inner.repos.data_dir
    }

    pub fn secrets(&self) -> &dyn SecretStore {
        self.inner.secrets.as_ref()
    }

    pub fn providers(&self) -> &dyn ProviderFactory {
        self.inner.providers.as_ref()
    }

    pub(crate) fn set_session(&self, user: Option<User>) {
        *lock(&self.inner.session) = user;
    }

    pub(crate) fn jobs(&self) -> MutexGuard<'_, HashMap<String, JobState>> {
        lock(&self.inner.jobs)
    }

    /// Credential of the active AI mode, if one is stored.
    pub(crate) fn ai_credential(&self, settings: &Settings) -> AppResult<Option<String>> {
        Ok(self.inner.secrets.get(credential_name(settings.ai.mode))?.filter(|c| !c.trim().is_empty()))
    }

    /// Preferences of a user; until they save their own, the defaults in the
    /// language the installation started in.
    pub(crate) fn preferences(&self, user: Option<&User>) -> AppResult<Preferences> {
        let settings = &self.inner.repos.settings;
        if let Some(saved) = user.map(|u| settings.preferences(&u.id)).transpose()?.flatten() {
            return Ok(saved);
        }
        Ok(Preferences::for_locale(settings.install_locale()?.unwrap_or_default()))
    }

    /// Stamps the project as just modified and saves it.
    pub(crate) fn touch(&self, project: &mut Project) -> AppResult<()> {
        project.updated_at = clock::now();
        self.inner.repos.projects.save(project)
    }

    pub(crate) fn bundle(&self, id: &str) -> AppResult<ProjectBundle> {
        let repos = &self.inner.repos;
        let project = repos.projects.get(id)?;
        let photos = repos.photos.list(id)?;
        let model = repos.models.current(id)?.map(|(version, model)| ModelBundle { findings: model.validate(), version, model });
        Ok(ProjectBundle {
            guide: review_guide(&photos, &project.skipped_shots),
            photos: photos.iter().map(|p| p.view()).collect(),
            model,
            // Results of another engine version lack what this one reports: the UI simulates again.
            simulation: repos.projects.simulation(id)?.filter(|s| s.get("engineVersion").and_then(Value::as_str) == Some(ENGINE_VERSION)),
            spent_usd: repos.usage.project_spend(id)?,
            reports: repos.projects.reports(id)?,
            job: self.jobs().get(id).cloned(),
            project,
        })
    }
}
