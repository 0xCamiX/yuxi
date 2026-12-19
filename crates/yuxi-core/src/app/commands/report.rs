//! Client report: data to render it and the archive of generated PDFs.

use super::ProjectIdArgs;
use super::simulation::simulate_project;
use crate::app::core::Ctx;
use crate::app::registry::{MinRole, Registry};
use crate::clock;
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::project::ProjectStatus;
use crate::engine::network::ENGINE_VERSION;
use crate::services::simulation::{build_report, ReportData, ReportInput};
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

pub fn register(r: &mut Registry) {
    r.register("report_data", MinRole::Advisor, report_data);
    r.register("report_save", MinRole::Advisor, report_save);
    r.register("report_path", MinRole::Advisor, report_path);
}

/// Folder of the generated PDFs inside the project's folder.
pub(crate) const REPORTS_DIR: &str = "reports";

/// Runs the simulation again and gathers everything the report shows, with the
/// organization's branding and currency.
fn report_data(ctx: &Ctx, args: ProjectIdArgs) -> AppResult<ReportData> {
    gather(ctx, &args.project_id)
}

/// What the report and a shared link are built from: the project simulated again, right now.
pub(crate) fn gather(ctx: &Ctx, id: &str) -> AppResult<ReportData> {
    let simulation = simulate_project(ctx, id)?;
    let repos = ctx.repos();
    let (model_version, model) = repos.models.current(id)?.ok_or_else(|| AppError::validation(keys::ERROR_MODEL_MISSING))?;
    let settings = repos.settings.settings()?;
    Ok(build_report(ReportInput {
        branding: settings.branding,
        currency: settings.currency,
        project: repos.projects.get(id)?,
        model,
        model_version,
        model_versions: repos.models.versions(id)?.len(),
        photos: &repos.photos.list(id)?,
        catalog: &repos.catalog.catalog()?,
        simulation,
        author: ctx.user()?.name.clone(),
        generated_at: clock::now(),
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveArgs {
    project_id: String,
    pdf_base64: String,
    /// False for a report made without any price: its file says so, and a
    /// link shared without prices attaches only such a report.
    #[serde(default = "yes")]
    prices: bool,
}

fn yes() -> bool {
    true
}

/// End of the file name of a report made without prices.
pub(crate) const NO_PRICES_SUFFIX: &str = "-no-prices.pdf";

/// Whether the report saved as `file` shows prices.
pub(crate) fn has_prices(file: &str) -> bool {
    !file.ends_with(NO_PRICES_SUFFIX)
}

#[derive(Serialize)]
struct Saved {
    path: PathBuf,
    file: String,
}

fn report_save(ctx: &Ctx, args: SaveArgs) -> AppResult<Saved> {
    let repos = ctx.repos();
    let bytes = base64::engine::general_purpose::STANDARD.decode(args.pdf_base64.as_bytes()).map_err(|_| AppError::validation(keys::ERROR_REPORT_PDF_CORRUPT))?;
    if !bytes.starts_with(b"%PDF") {
        return Err(AppError::validation(keys::ERROR_REPORT_NOT_PDF));
    }
    let mut project = repos.projects.get(&args.project_id)?;
    let dir = repos.projects.project_dir(&args.project_id).join(REPORTS_DIR);
    std::fs::create_dir_all(&dir)?;
    let file = if args.prices { format!("report-{}.pdf", clock::file_stamp()) } else { format!("report-{}{NO_PRICES_SUFFIX}", clock::file_stamp()) };
    let path = dir.join(&file);
    std::fs::write(&path, bytes)?;
    repos.projects.add_report(&args.project_id, &file, &ctx.user()?.name, ENGINE_VERSION)?;
    project.status = ProjectStatus::Reported;
    ctx.core.touch(&mut project)?;
    Ok(Saved { path, file })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PathArgs {
    project_id: String,
    file: String,
}

#[derive(Serialize)]
struct ReportPath {
    path: PathBuf,
}

fn report_path(ctx: &Ctx, args: PathArgs) -> AppResult<ReportPath> {
    if !ctx.repos().projects.reports(&args.project_id)?.iter().any(|r| r.file == args.file) {
        return Err(AppError::not_found(keys::ERROR_NOT_FOUND_REPORT));
    }
    Ok(ReportPath { path: ctx.repos().projects.project_dir(&args.project_id).join(REPORTS_DIR).join(args.file) })
}
