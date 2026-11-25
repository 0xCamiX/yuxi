//! API usage and spend.

use crate::app::core::Ctx;
use crate::app::registry::{MinRole, Registry};
use crate::domain::ai::UsageSummary;
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::settings::Role;
use serde::Deserialize;

pub fn register(r: &mut Registry) {
    r.register("usage_get", MinRole::Advisor, usage_get);
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UsageArgs {
    /// `None` covers every project, which only an admin may see.
    #[serde(default)]
    project_id: Option<String>,
}

fn usage_get(ctx: &Ctx, args: UsageArgs) -> AppResult<UsageSummary> {
    let project = args.project_id.as_deref();
    if project.is_none() && ctx.user()?.role < Role::Admin {
        return Err(AppError::forbidden(keys::ERROR_USAGE_ALL_PROJECTS_ADMIN_ONLY));
    }
    let usage = &ctx.repos().usage;
    // Totals cover the whole history; the detail lists the most recent records.
    Ok(UsageSummary { records: usage.list(project)?, by_month: usage.by_month(project)?, by_project: usage.by_project(project)? })
}
