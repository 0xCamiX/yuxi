//! Simulation, flow field, recommendation and turbine layout.

use super::ProjectIdArgs;
use crate::app::core::Ctx;
use crate::app::registry::{MinRole, Registry};
use crate::clock;
use crate::domain::building::BuildingModel;
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::project::{LayoutStrategy, ProjectStatus};
use crate::engine::flow_field::{self, FlowField};
use crate::engine::network::{self, SimInput, SimResult, ENGINE_VERSION};
use crate::engine::recommend::{self, Recommendation};
use crate::engine::layout;
use crate::services::simulation::{self as service, Comparison, Measures, Simulation};
use serde::{Deserialize, Serialize};

pub fn register(r: &mut Registry) {
    r.register("simulate", MinRole::Advisor, simulate);
    r.register("flow_field", MinRole::Advisor, flow_field_cmd);
    r.register("recommend", MinRole::Advisor, recommend_cmd);
    r.register("proposals_compare", MinRole::Advisor, proposals_compare);
    r.register("turbines_layout", MinRole::Public, turbines_layout);
}

/// Simulates every scenario of the project, stores the result and moves the
/// project to the `simulated` stage. The report runs it again before gathering.
pub(crate) fn simulate_project(ctx: &Ctx, id: &str) -> AppResult<Simulation> {
    let repos = ctx.repos();
    let project = repos.projects.get(id)?;
    let (meta, model) = repos.models.current(id)?.ok_or_else(|| AppError::validation(keys::ERROR_MODEL_MISSING))?;
    let simulation = service::run(&project, &model, meta.version, &repos.catalog.catalog()?, &clock::now())?;
    repos.projects.save_simulation(id, ENGINE_VERSION, &serde_json::to_value(&simulation)?)?;
    if matches!(project.status, ProjectStatus::Capture | ProjectStatus::Model) {
        let mut project = project;
        project.status = ProjectStatus::Simulated;
        ctx.core.touch(&mut project)?;
    }
    Ok(simulation)
}

fn simulate(ctx: &Ctx, args: ProjectIdArgs) -> AppResult<Simulation> {
    simulate_project(ctx, &args.project_id)
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Variant {
    Current,
    Proposed,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FlowFieldArgs {
    project_id: String,
    scenario_id: String,
    variant: Variant,
    /// Target number of cells; about 40,000 solve in tenths of a second.
    #[serde(default)]
    cells: Option<usize>,
}

#[derive(Serialize)]
struct FlowFieldResult {
    field: FlowField,
    result: SimResult,
}

fn flow_field_cmd(ctx: &Ctx, args: FlowFieldArgs) -> AppResult<FlowFieldResult> {
    let repos = ctx.repos();
    let project = repos.projects.get(&args.project_id)?;
    let (_, model) = repos.models.current(&args.project_id)?.ok_or_else(|| AppError::validation(keys::ERROR_MODEL_MISSING))?;
    let scenario = project.scenarios.iter().find(|s| s.id == args.scenario_id).ok_or_else(|| AppError::not_found(keys::ERROR_NOT_FOUND_SCENARIO))?;
    let proposal = service::active_proposal(&project).filter(|_| args.variant == Variant::Proposed);
    let base = service::roof_calibration(&project, &model).map(|c| c.absorptance);
    let measures = match proposal {
        Some(p) => service::measures(&repos.catalog.catalog()?, &model, base, p)?,
        None => Measures::none(base),
    };
    let result = network::simulate(&SimInput {
        model: &model,
        site: service::site_of(&project),
        scenario,
        loads: &project.parameters.loads,
        turbines: &measures.turbines,
        extra_louvers: measures.louvers,
        roof_absorptance: measures.roof_absorptance,
    });
    let cells = args.cells.unwrap_or(40_000).clamp(2_000, 150_000);
    Ok(FlowFieldResult { field: flow_field::compute(&model, &result, proposal, cells), result })
}

/// Every proposal of the project simulated side by side.
fn proposals_compare(ctx: &Ctx, args: ProjectIdArgs) -> AppResult<Comparison> {
    let repos = ctx.repos();
    let project = repos.projects.get(&args.project_id)?;
    let (_, model) = repos.models.current(&args.project_id)?.ok_or_else(|| AppError::validation(keys::ERROR_MODEL_MISSING))?;
    service::compare(&project, &model, &repos.catalog.catalog()?)
}

fn recommend_cmd(ctx: &Ctx, args: ProjectIdArgs) -> AppResult<Recommendation> {
    let repos = ctx.repos();
    let project = repos.projects.get(&args.project_id)?;
    let (_, model) = repos.models.current(&args.project_id)?.ok_or_else(|| AppError::validation(keys::ERROR_MODEL_MISSING))?;
    service::require_valid(&model.validate(), keys::ERROR_RECOMMEND_MODEL_HAS_ERRORS)?;
    Ok(recommend::recommend(&model, service::site_of(&project), &project.parameters.loads, &project.scenarios, &repos.catalog.catalog()?, project.parameters.target_ach))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LayoutArgs {
    model: BuildingModel,
    quantity: u32,
    throat_cm: f64,
    #[serde(default)]
    strategy: Option<LayoutStrategy>,
}

/// Plan positions for `quantity` turbines under a layout strategy. Stateless:
/// the proposal editor calls it while the advisor changes quantities.
fn turbines_layout(_ctx: &Ctx, args: LayoutArgs) -> AppResult<Vec<[f64; 2]>> {
    Ok(layout::place(&args.model, args.quantity.min(300), args.throat_cm, args.strategy.unwrap_or_default()))
}
