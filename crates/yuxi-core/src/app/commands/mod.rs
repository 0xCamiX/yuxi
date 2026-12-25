//! Commands of the UI, one module per feature. Each module exposes
//! `register(&mut Registry)`; adding a feature means adding a module here, not
//! editing a dispatcher. Names, arguments and results follow
//! `packages/ui/src/lib/commands.ts`.

pub mod admin;
pub mod catalog;
pub mod climate;
pub mod model;
pub mod photos;
pub mod projects;
pub mod reconstruction;
pub mod report;
pub mod session;
pub mod share;
pub mod simulation;
pub mod usage;
pub mod video;

use super::registry::Registry;
use serde::Deserialize;

pub fn register_all(r: &mut Registry) {
    session::register(r);
    admin::register(r);
    projects::register(r);
    photos::register(r);
    reconstruction::register(r);
    model::register(r);
    climate::register(r);
    simulation::register(r);
    catalog::register(r);
    usage::register(r);
    report::register(r);
    video::register(r);
    share::register(r);
}

/// Commands that take no arguments.
#[derive(Deserialize)]
pub struct NoArgs {}

#[derive(Deserialize)]
pub struct IdArgs {
    pub id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectIdArgs {
    pub project_id: String,
}
