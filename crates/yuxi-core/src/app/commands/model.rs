//! Building model: base shell, versions and stateless validation.

use super::ProjectIdArgs;
use crate::app::core::{Ctx, ProjectBundle};
use crate::app::registry::{MinRole, Registry};
use crate::domain::building::{BuildingModel, Finding, ModelOrigin, ModelVersion};
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::project::ProjectStatus;
use serde::{Deserialize, Serialize};

pub fn register(r: &mut Registry) {
    r.register("model_create_base", MinRole::Advisor, model_create_base);
    r.register("model_save", MinRole::Advisor, model_save);
    r.register("model_validate", MinRole::Public, model_validate);
    r.register("model_versions", MinRole::Advisor, model_versions);
    r.register("model_version_get", MinRole::Advisor, model_version_get);
}

/// Empty shell from the site measurements, for working without AI.
fn model_create_base(ctx: &Ctx, args: ProjectIdArgs) -> AppResult<ProjectBundle> {
    let repos = ctx.repos();
    let id = args.project_id.as_str();
    let mut project = repos.projects.get(id)?;
    let m = &project.measurements;
    let (Some(l), Some(w), Some(h)) = (m.length_m, m.width_m, m.eave_height_m) else {
        return Err(AppError::validation(keys::ERROR_MODEL_MEASUREMENTS_MISSING));
    };
    if !(l > 0.0 && w > 0.0 && h > 0.0) {
        return Err(AppError::validation(keys::ERROR_MODEL_MEASUREMENTS_NOT_POSITIVE));
    }
    repos.models.save(id, &BuildingModel::base(project.use_type, l, w, h), ModelOrigin::Base, "", &ctx.user()?.name)?;
    if project.status == ProjectStatus::Capture {
        project.status = ProjectStatus::Model;
        ctx.core.touch(&mut project)?;
    }
    ctx.core.bundle(id)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveArgs {
    project_id: String,
    model: BuildingModel,
    #[serde(default)]
    note: Option<String>,
}

#[derive(Serialize)]
struct Saved {
    version: i64,
    findings: Vec<Finding>,
}

fn model_save(ctx: &Ctx, args: SaveArgs) -> AppResult<Saved> {
    let repos = ctx.repos();
    repos.projects.get(&args.project_id)?;
    let version = repos.models.save(&args.project_id, &args.model, ModelOrigin::Manual, args.note.as_deref().unwrap_or(""), &ctx.user()?.name)?;
    Ok(Saved { version, findings: args.model.validate() })
}

#[derive(Deserialize)]
struct ValidateArgs {
    model: BuildingModel,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Validation {
    findings: Vec<Finding>,
    /// Volume the air changes are counted on: up to the ceiling if there is one.
    volume_m3: f64,
    roof_area_m2: f64,
    pitch_deg: f64,
    max_height_m: f64,
}

/// Validation and derived geometry of a model that has not been saved: the
/// editor calls it on every change.
fn model_validate(_ctx: &Ctx, args: ValidateArgs) -> AppResult<Validation> {
    let m = args.model;
    Ok(Validation { findings: m.validate(), volume_m3: m.occupied_volume(), roof_area_m2: m.roof_area(), pitch_deg: m.pitch_deg(), max_height_m: m.max_height() })
}

fn model_versions(ctx: &Ctx, args: ProjectIdArgs) -> AppResult<Vec<ModelVersion>> {
    ctx.repos().models.versions(&args.project_id)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VersionArgs {
    project_id: String,
    version: i64,
}

fn model_version_get(ctx: &Ctx, args: VersionArgs) -> AppResult<BuildingModel> {
    ctx.repos().models.version(&args.project_id, args.version)
}
