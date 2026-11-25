//! AI reconstruction: cost estimate, background job and its progress.

use super::ProjectIdArgs;
use crate::app::core::{Core, Ctx};
use crate::app::registry::{MinRole, Registry};
use crate::clock;
use crate::domain::ai::{ApiUsage, Estimate, JobStage, JobState};
use crate::domain::building::ModelOrigin;
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::photo::PhotoRecord;
use crate::domain::project::ProjectStatus;
use crate::domain::settings::Role;
use crate::services::reconstruction::{self, ProgressSink, ReconInput};
use serde::Deserialize;

pub fn register(r: &mut Registry) {
    r.register("recon_estimate", MinRole::Advisor, recon_estimate);
    r.register("recon_start", MinRole::Advisor, recon_start);
    r.register("recon_status", MinRole::Advisor, recon_status);
}

fn recon_estimate(ctx: &Ctx, args: ProjectIdArgs) -> AppResult<Estimate> {
    let repos = ctx.repos();
    let project = repos.projects.get(&args.project_id)?;
    Ok(reconstruction::estimate(&repos.photos.list(&args.project_id)?, &repos.settings.settings()?.ai.model, repos.usage.project_spend(&args.project_id)?, project.ai_budget_usd))
}

/// Observer of the running reconstruction: stores each analysis and each
/// charge as soon as it happens and keeps the job state the UI polls.
struct JobSink {
    core: Core,
    project_id: String,
}

impl ProgressSink for JobSink {
    fn progress(&self, stage: JobStage, done: u32, total: u32, last_photo: &str) {
        let mut jobs = self.core.jobs();
        let job = jobs.entry(self.project_id.clone()).or_default();
        job.stage = stage;
        job.done = done;
        job.total = total;
        job.last_photo = last_photo.to_string();
    }

    fn photo_analyzed(&self, photo: &PhotoRecord) {
        let _ = self.core.repos().photos.save(photo);
    }

    fn usage(&self, usage: &ApiUsage) {
        let _ = self.core.repos().usage.record(usage);
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StartArgs {
    project_id: String,
    /// Go ahead although the estimate exceeds the project's AI budget (admin only).
    #[serde(default)]
    authorize: bool,
}

fn recon_start(ctx: &Ctx, args: StartArgs) -> AppResult<Estimate> {
    let user = ctx.user()?;
    let repos = ctx.repos();
    let id = args.project_id;
    let project = repos.projects.get(&id)?;
    if !project.consent.granted {
        return Err(AppError::validation(keys::ERROR_RECON_CONSENT_MISSING));
    }
    let settings = repos.settings.settings()?;
    let credential = ctx.core.ai_credential(&settings)?.ok_or_else(|| AppError::validation(keys::ERROR_RECON_CREDENTIAL_MISSING))?;
    let gateway = ctx.core.providers().ai(&settings.ai, &credential)?;
    let photos = repos.photos.list(&id)?;
    let spent = repos.usage.project_spend(&id)?;
    let estimate = reconstruction::estimate(&photos, &settings.ai.model, spent, project.ai_budget_usd);
    if estimate.exceeds_budget {
        if !args.authorize {
            return Err(AppError::budget_exceeded(keys::ERROR_RECON_BUDGET_EXCEEDED).with("cost", estimate.cost_usd).with("spent", spent).with("budget", project.ai_budget_usd));
        }
        if user.role < Role::Admin {
            return Err(AppError::forbidden(keys::ERROR_RECON_AUTHORIZE_ADMIN_ONLY));
        }
    }
    {
        let mut jobs = ctx.core.jobs();
        if jobs.get(&id).map_or(false, |j| j.active) {
            return Err(AppError::validation(keys::ERROR_RECON_ALREADY_RUNNING));
        }
        jobs.insert(id.clone(), JobState { active: true, stage: JobStage::Analysis, ..Default::default() });
    }
    let core = ctx.core.clone();
    let model = settings.ai.model.clone();
    let author = user.name.clone();
    // Claude writes its questions and summaries in the language of whoever asked for the analysis.
    let locale = ctx.core.preferences(Some(user))?.locale;
    std::thread::spawn(move || {
        let repos = core.repos();
        let dir = repos.photos.photos_dir(&id);
        let previous = repos.models.current(&id).ok().flatten().map(|(_, m)| m);
        let sink = JobSink { core: core.clone(), project_id: id.clone() };
        let input = ReconInput { project: &project, photos: &photos, photos_dir: &dir, model: &model, locale, previous: previous.as_ref() };
        let result = reconstruction::reconstruct(&input, gateway.as_ref(), &sink).and_then(|(building, summary)| {
            let version = repos.models.save(&id, &building, ModelOrigin::Ai, &summary, &author)?;
            let mut p = repos.projects.get(&id)?;
            if p.status == ProjectStatus::Capture {
                p.status = ProjectStatus::Model;
            }
            p.updated_at = clock::now();
            repos.projects.save(&p)?;
            Ok((version, summary))
        });
        let mut jobs = core.jobs();
        let job = jobs.entry(id).or_default();
        job.active = false;
        match result {
            Ok((version, summary)) => {
                job.stage = JobStage::Done;
                job.version = Some(version);
                job.summary = summary;
            }
            Err(e) => {
                job.stage = JobStage::Error;
                job.error = Some(e.to_json());
            }
        }
    });
    Ok(estimate)
}

fn recon_status(ctx: &Ctx, args: ProjectIdArgs) -> AppResult<Option<JobState>> {
    Ok(ctx.core.jobs().get(&args.project_id).cloned())
}
