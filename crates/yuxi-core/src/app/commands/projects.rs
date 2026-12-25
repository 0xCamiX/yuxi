//! Projects: list, create, edit, delete, export and import.

use super::{IdArgs, NoArgs};
use crate::app::core::{new_id, Ctx, ProjectBundle};
use crate::app::registry::{MinRole, Registry};
use crate::clock;
use crate::domain::building::{ModelOrigin, UseType};
use crate::domain::catalog::{ach_range, heat_per_person};
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::project::{Client, Consent, InternalLoads, Location, Operation, Parameters, Project, ProjectStatus, ProjectSummary, SiteMeasurements};
use crate::domain::settings::Role;
use crate::domain::share::ShareStatus;
use crate::services::seeding;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

pub fn register(r: &mut Registry) {
    r.register("projects_list", MinRole::Advisor, projects_list);
    r.register("project_create", MinRole::Advisor, project_create);
    r.register("project_create_sample", MinRole::Advisor, project_create_sample);
    r.register("project_get", MinRole::Advisor, project_get);
    r.register("project_save", MinRole::Advisor, project_save);
    r.register("project_delete", MinRole::Admin, project_delete);
    r.register("project_export", MinRole::Advisor, project_export);
    r.register("project_import", MinRole::Advisor, project_import);
}

fn projects_list(ctx: &Ctx, _args: NoArgs) -> AppResult<Vec<ProjectSummary>> {
    ctx.repos().projects.list()
}

#[derive(Deserialize)]
struct CreateArgs {
    name: String,
    #[serde(rename = "use")]
    use_type: UseType,
    #[serde(default)]
    client: Option<Client>,
    #[serde(default)]
    location: Option<Location>,
}

fn project_create(ctx: &Ctx, args: CreateArgs) -> AppResult<ProjectBundle> {
    if args.name.trim().is_empty() {
        return Err(AppError::validation(keys::ERROR_PROJECT_NAME_REQUIRED));
    }
    let now = clock::now();
    let project = Project {
        id: new_id(),
        name: args.name.trim().to_string(),
        client: args.client.unwrap_or_default(),
        location: args.location.unwrap_or_default(),
        use_type: args.use_type,
        status: ProjectStatus::Capture,
        measurements: SiteMeasurements::default(),
        consent: Consent::default(),
        parameters: Parameters {
            target_ach: ach_range(args.use_type).suggested,
            max_indoor_temp_c: None,
            loads: InternalLoads { people: 0, heat_per_person_w: heat_per_person(args.use_type), lighting_w_m2: 8.0 },
            design_month: None,
            operation: Operation::default(),
        },
        climate: None,
        scenarios: vec![],
        proposals: vec![],
        active_proposal_id: None,
        skipped_shots: vec![],
        ai_budget_usd: ctx.repos().settings.settings()?.ai.default_budget_usd,
        created_by: ctx.user()?.name.clone(),
        created_at: now.clone(),
        updated_at: now,
    };
    ctx.repos().projects.save(&project)?;
    ctx.core.bundle(&project.id)
}

/// Demo project in the language of whoever creates it.
fn project_create_sample(ctx: &Ctx, _args: NoArgs) -> AppResult<ProjectBundle> {
    let user = ctx.user()?;
    let locale = ctx.core.preferences(Some(user))?.locale;
    let budget = ctx.repos().settings.settings()?.ai.default_budget_usd;
    let (project, model, note) = seeding::sample_project(locale, &new_id(), &user.name, budget, &clock::now());
    ctx.repos().projects.save(&project)?;
    ctx.repos().models.save(&project.id, &model, ModelOrigin::Sample, &note, &user.name)?;
    ctx.core.bundle(&project.id)
}

fn project_get(ctx: &Ctx, args: IdArgs) -> AppResult<ProjectBundle> {
    ctx.core.bundle(&args.id)
}

#[derive(Deserialize)]
struct SaveArgs {
    project: Project,
}

fn project_save(ctx: &Ctx, args: SaveArgs) -> AppResult<ProjectBundle> {
    let mut project = args.project;
    let previous = ctx.repos().projects.get(&project.id)?;
    if project.name.trim().is_empty() {
        return Err(AppError::validation(keys::ERROR_PROJECT_NAME_REQUIRED));
    }
    if !(project.parameters.target_ach > 0.0) {
        return Err(AppError::validation(keys::ERROR_PROJECT_TARGET_ACH_NOT_POSITIVE));
    }
    if (project.ai_budget_usd - previous.ai_budget_usd).abs() > 1e-9 && ctx.user()?.role < Role::Admin {
        return Err(AppError::forbidden(keys::ERROR_PROJECT_BUDGET_ADMIN_ONLY));
    }
    // Status and climate are only changed by the core: a stale copy held by
    // the UI must not turn them back.
    project.status = previous.status;
    project.climate = previous.climate;
    project.created_at = previous.created_at;
    project.created_by = previous.created_by;
    project.normalize_proposals();
    ctx.core.touch(&mut project)?;
    ctx.core.bundle(&project.id)
}

fn project_delete(ctx: &Ctx, args: IdArgs) -> AppResult<()> {
    ctx.repos().projects.get(&args.id)?;
    // Deleting the project would leave its links open with nobody able to revoke them.
    let now = clock::now();
    let open = ctx.repos().shares.list(&args.id)?.iter().filter(|l| l.status_at(&now) == ShareStatus::Active).count();
    if open > 0 {
        return Err(AppError::validation(keys::ERROR_PROJECT_HAS_ACTIVE_LINKS).with("count", open));
    }
    ctx.repos().projects.delete(&args.id)?;
    ctx.core.jobs().remove(&args.id);
    Ok(())
}

#[derive(Deserialize)]
struct ExportArgs {
    id: String,
    path: PathBuf,
}

#[derive(Serialize)]
struct PathResult {
    path: PathBuf,
}

fn project_export(ctx: &Ctx, args: ExportArgs) -> AppResult<PathResult> {
    ctx.repos().archive.export(&args.id, &args.path)?;
    Ok(PathResult { path: args.path })
}

#[derive(Deserialize)]
struct ImportArgs {
    path: PathBuf,
    #[serde(default)]
    replace: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Imported {
    id: String,
    name: String,
    /// Set when the archive was exported by another version of the app: the
    /// results should be simulated again before they are used.
    exported_with_version: Option<String>,
}

fn project_import(ctx: &Ctx, args: ImportArgs) -> AppResult<Imported> {
    let (project, manifest) = ctx.repos().archive.import(&args.path, args.replace)?;
    Ok(Imported { id: project.id, name: project.name, exported_with_version: (manifest.app_version != crate::APP_VERSION).then_some(manifest.app_version) })
}
