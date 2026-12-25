//! Sharing a project with a link the client opens in a browser.

use super::report::{gather, has_prices, REPORTS_DIR};
use super::{IdArgs, NoArgs, ProjectIdArgs};
use crate::app::core::Ctx;
use crate::app::registry::{MinRole, Registry};
use crate::clock;
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::project::Proposal;
use crate::domain::share::{files, ShareLink, ShareOptions, ShareStatus};
use crate::engine::flow_field;
use crate::engine::network::{SimResult, ENGINE_VERSION};
use crate::ports::secrets::{suffix, SHARE_KEY};
use crate::ports::share::{ShareService, ShareUpload};
use crate::services::share::{self, FIELD_CELLS};
use crate::services::simulation;
use serde::{Deserialize, Serialize};
use std::borrow::Cow;

pub fn register(r: &mut Registry) {
    r.register("share_status", MinRole::Advisor, share_status);
    r.register("share_credential_save", MinRole::Admin, share_credential_save);
    r.register("share_credential_test", MinRole::Admin, share_credential_test);
    r.register("share_credential_delete", MinRole::Admin, share_credential_delete);
    r.register("share_publish", MinRole::Advisor, share_publish);
    r.register("share_update", MinRole::Advisor, share_update);
    r.register("shares_list", MinRole::Advisor, shares_list);
    r.register("share_revoke", MinRole::Advisor, share_revoke);
}

fn stored_key(ctx: &Ctx) -> AppResult<Option<String>> {
    Ok(ctx.core.secrets().get(SHARE_KEY)?.filter(|k| !k.trim().is_empty()))
}

/// The sharing service, or why it cannot be used yet.
fn service(ctx: &Ctx) -> AppResult<Box<dyn ShareService>> {
    let settings = ctx.repos().settings.settings()?.share;
    match (settings.endpoint(), stored_key(ctx)?) {
        (Some(_), Some(key)) => ctx.core.providers().share(&settings, &key),
        _ => Err(AppError::validation(keys::ERROR_SHARE_NOT_CONFIGURED)),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Status {
    /// The service has an address and a key: links can be published.
    configured: bool,
    base_url: String,
    key_suffix: Option<String>,
}

fn share_status(ctx: &Ctx, _args: NoArgs) -> AppResult<Status> {
    let settings = ctx.repos().settings.settings()?.share;
    let key = stored_key(ctx)?;
    Ok(Status { configured: settings.endpoint().is_some() && key.is_some(), base_url: settings.endpoint().unwrap_or_default().to_string(), key_suffix: key.as_deref().map(suffix) })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CredentialArgs {
    credential: String,
    #[serde(default)]
    skip_test: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CredentialSaved {
    configured: bool,
    suffix: String,
    /// Organization the key belongs to; empty when it was not tested.
    organization: String,
}

/// Stores the organization's key in the OS keychain, after trying it against the service.
fn share_credential_save(ctx: &Ctx, args: CredentialArgs) -> AppResult<CredentialSaved> {
    let key = args.credential.trim();
    if key.len() < 20 || key.contains(char::is_whitespace) {
        return Err(AppError::validation(keys::ERROR_CREDENTIAL_FORMAT));
    }
    let settings = ctx.repos().settings.settings()?.share;
    // A key that does not work must not replace the current one.
    let organization = if args.skip_test { String::new() } else { ctx.core.providers().share(&settings, key)?.test()? };
    ctx.core.secrets().set(SHARE_KEY, key)?;
    Ok(CredentialSaved { configured: settings.endpoint().is_some(), suffix: suffix(key), organization })
}

#[derive(Serialize)]
struct Tested {
    organization: String,
}

fn share_credential_test(ctx: &Ctx, _args: NoArgs) -> AppResult<Tested> {
    Ok(Tested { organization: service(ctx)?.test()? })
}

#[derive(Serialize)]
struct Deleted {
    configured: bool,
}

fn share_credential_delete(ctx: &Ctx, _args: NoArgs) -> AppResult<Deleted> {
    ctx.core.secrets().delete(SHARE_KEY)?;
    Ok(Deleted { configured: false })
}

/// Simulates the project again, builds its snapshot with the files that go
/// with it and sends it: as a new link, or as the new content of `existing`.
fn send(ctx: &Ctx, project_id: &str, options: ShareOptions, preview: Option<String>, existing: Option<ShareLink>) -> AppResult<ShareLink> {
    options.validate()?;
    let service = service(ctx)?;
    let report = gather(ctx, project_id)?;
    let repos = ctx.repos();
    let catalog = repos.catalog.catalog()?;
    let project = &report.project;
    let proposal = simulation::active_proposal(project);
    let comparison = if options.include_options && project.proposals.len() > 1 { Some(simulation::compare(project, &report.model, &catalog)?) } else { None };

    // The air path of the design scenario, today and with the proposal.
    let mut attached = vec![];
    if let Some(design) = report.design_scenario_id.as_deref() {
        let field = |results: &[SimResult], proposal: Option<&Proposal>| results.iter().find(|r| r.scenario_id == design).map(|r| {
            let building = proposal.map_or(Cow::Borrowed(&report.model), |p| p.building(&report.model));
            flow_field::compute(&building, r, proposal, FIELD_CELLS)
        });
        if let Some(f) = field(&report.simulation.current, None) {
            attached.push(share::file(files::FIELD_CURRENT, "application/json", serde_json::to_vec(&f)?)?);
        }
        if let (Some(results), Some(p)) = (&report.simulation.proposed, proposal) {
            if let Some(f) = field(results, Some(p)) {
                attached.push(share::file(files::FIELD_PROPOSED, "application/json", serde_json::to_vec(&f)?)?);
            }
        }
    }
    if options.include_report {
        // The last PDF generated for the project that shows prices as the link does; without one the link simply offers none.
        if let Some(latest) = repos.projects.reports(project_id)?.iter().find(|r| has_prices(&r.file) == options.include_prices) {
            if let Ok(bytes) = std::fs::read(repos.projects.project_dir(project_id).join(REPORTS_DIR).join(&latest.file)) {
                attached.push(share::file(files::REPORT, "application/pdf", bytes)?);
            }
        }
    }
    if let Some(data_url) = preview.as_deref().filter(|p| !p.is_empty()) {
        attached.push(share::preview(data_url)?);
    }

    let snapshot = share::snapshot(&report, comparison.as_ref(), &catalog, &options, attached.iter().map(|f| f.name.to_string()).collect());
    let author = ctx.user()?.name.clone();
    let upload = ShareUpload {
        project_id: project_id.to_string(),
        project_name: project.name.clone(),
        client_name: project.client.name.clone(),
        created_by: author.clone(),
        expires_in_days: options.expires_in_days,
        pin: options.pin.clone(),
        locale: options.locale,
        app_version: crate::APP_VERSION.to_string(),
        engine_version: ENGINE_VERSION.to_string(),
        snapshot: serde_json::to_value(&snapshot)?,
        files: attached,
    };
    let now = clock::now();
    let (id, url, published, created_by, created_at) = match existing {
        Some(link) => {
            let published = service.replace(&link.id, &upload)?;
            (link.id, link.url, published, link.created_by, link.created_at)
        }
        None => {
            let published = service.publish(&upload)?;
            let url = published.url.clone().ok_or_else(|| AppError::internal(keys::ERROR_INTERNAL).with("detail", "the sharing service returned no address"))?;
            (published.id.clone(), url, published, author, now.clone())
        }
    };
    let link = ShareLink {
        id,
        project_id: project_id.to_string(),
        url,
        proposal_id: proposal.map(|p| p.id.clone()),
        created_by,
        created_at,
        updated_at: now,
        expires_at: published.expires_at,
        revision: published.revision,
        has_pin: options.pin.is_some(),
        include_prices: options.include_prices,
        include_options: snapshot.options.is_some(),
        include_report: snapshot.files.iter().any(|f| f == files::REPORT),
        locale: options.locale,
        status: ShareStatus::Active,
        views: None,
        last_viewed_at: None,
    };
    repos.shares.save(&link)?;
    Ok(link)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PublishArgs {
    project_id: String,
    options: ShareOptions,
    /// JPEG data URL of the 3D view, shown as the preview of the link.
    #[serde(default)]
    preview_jpeg: Option<String>,
}

fn share_publish(ctx: &Ctx, args: PublishArgs) -> AppResult<ShareLink> {
    send(ctx, &args.project_id, args.options, args.preview_jpeg, None)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateArgs {
    share_id: String,
    options: ShareOptions,
    #[serde(default)]
    preview_jpeg: Option<String>,
}

/// Replaces what a link shows with the project as it is now; the address stays.
fn share_update(ctx: &Ctx, args: UpdateArgs) -> AppResult<ShareLink> {
    let link = ctx.repos().shares.get(&args.share_id)?.filter(|l| l.status != ShareStatus::Revoked).ok_or_else(|| AppError::not_found(keys::ERROR_NOT_FOUND_SHARE))?;
    let project_id = link.project_id.clone();
    send(ctx, &project_id, args.options, args.preview_jpeg, Some(link))
}

/// Links of the project. With the service reachable they come with how often
/// the client opened them; offline, as they were last known.
fn shares_list(ctx: &Ctx, args: ProjectIdArgs) -> AppResult<Vec<ShareLink>> {
    let repos = ctx.repos();
    let mut links = repos.shares.list(&args.project_id)?;
    if !links.is_empty() {
        if let Ok(remote) = service(ctx).and_then(|s| s.list(&args.project_id)) {
            for link in &mut links {
                let Some(r) = remote.iter().find(|r| r.id == link.id) else { continue };
                link.views = Some(r.views);
                link.last_viewed_at = r.last_viewed_at.clone();
                link.expires_at = r.expires_at.clone();
                link.status = match r.status.as_str() {
                    "revoked" => ShareStatus::Revoked,
                    "expired" => ShareStatus::Expired,
                    _ => ShareStatus::Active,
                };
                repos.shares.save(link)?;
            }
        }
    }
    let now = clock::now();
    for link in &mut links {
        link.status = link.status_at(&now);
    }
    Ok(links)
}

/// The link stops opening. It needs the service: a link cannot be revoked offline.
fn share_revoke(ctx: &Ctx, args: IdArgs) -> AppResult<ShareLink> {
    let repos = ctx.repos();
    let mut link = repos.shares.get(&args.id)?.ok_or_else(|| AppError::not_found(keys::ERROR_NOT_FOUND_SHARE))?;
    match service(ctx)?.revoke(&link.id) {
        Ok(()) => {}
        // Already gone from the service: it is as revoked as it can be.
        Err(e) if e.key() == keys::ERROR_NOT_FOUND_SHARE => {}
        Err(e) => return Err(e),
    }
    link.status = ShareStatus::Revoked;
    link.updated_at = clock::now();
    repos.shares.save(&link)?;
    Ok(link)
}
