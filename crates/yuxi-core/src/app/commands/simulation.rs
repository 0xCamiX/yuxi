//! Simulation, flow field, recommendation and turbine layout.

use super::ProjectIdArgs;
use crate::app::core::Ctx;
use crate::app::registry::{MinRole, Registry};
use crate::clock;
use crate::domain::building::BuildingModel;
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::project::{LayoutStrategy, PhaseFocus, ProjectStatus, Proposal};
use crate::engine::air_balance::AirFlows;
use crate::engine::flow_field::{self, FlowField};
use crate::engine::network::{self, SimInput, SimResult, ENGINE_VERSION};
use crate::engine::phases;
use crate::engine::recommend::{self, Recommendation};
use crate::engine::layout;
use crate::engine::supply::{self, FanSpec, SupplySizing};
use crate::services::simulation::{self as service, AirBalance, Comparison, Measures, Simulation};
use serde::{Deserialize, Serialize};

pub fn register(r: &mut Registry) {
    r.register("simulate", MinRole::Advisor, simulate);
    r.register("flow_field", MinRole::Advisor, flow_field_cmd);
    r.register("recommend", MinRole::Advisor, recommend_cmd);
    r.register("proposals_compare", MinRole::Advisor, proposals_compare);
    r.register("turbines_layout", MinRole::Public, turbines_layout);
    r.register("supply_fans_size", MinRole::Advisor, supply_fans_size);
    r.register("air_balance", MinRole::Advisor, air_balance);
    r.register("proposal_first_phase", MinRole::Advisor, proposal_first_phase);
    r.register("proposal_second_phase", MinRole::Advisor, proposal_second_phase);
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
    /// With variant proposed: this proposal instead of the open one.
    #[serde(default)]
    proposal: Option<Proposal>,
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
    // A proposal sent with the call (a stage of a proposal in two phases) is drawn instead of the open one.
    let proposal = args.proposal.as_ref().or_else(|| service::active_proposal(&project)).filter(|_| args.variant == Variant::Proposed);
    let base = service::roof_calibration(&project, &model).map(|c| c.absorptance);
    let measures = match proposal {
        Some(p) => service::measures(&repos.catalog.catalog()?, &model, base, p)?,
        None => Measures::none(&model, base),
    };
    let result = network::simulate(&SimInput {
        model: &measures.building,
        site: service::site_of(&project),
        scenario,
        loads: &project.parameters.loads,
        turbines: &measures.turbines,
        extra_louvers: measures.louvers,
        supply_fans: measures.supply_fans,
        fan_models: &measures.fan_models,
        roof_absorptance: measures.roof_absorptance,
    });
    let cells = args.cells.unwrap_or(40_000).clamp(2_000, 150_000);
    Ok(FlowFieldResult { field: flow_field::compute(&measures.building, &result, proposal, cells), result })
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
    /// Turbines already on the roof (phase 1, or placed by hand): the new ones keep their spacing from them.
    #[serde(default)]
    avoid: Vec<[f64; 2]>,
}

/// Plan positions for `quantity` turbines under a layout strategy, always as many as asked. Stateless:
/// the proposal editor calls it while the advisor changes quantities.
fn turbines_layout(_ctx: &Ctx, args: LayoutArgs) -> AppResult<Vec<[f64; 2]>> {
    Ok(layout::place_around(&args.model, args.quantity.min(300), args.throat_cm, args.strategy.unwrap_or_default(), &args.avoid))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PhaseArgs {
    project_id: String,
    /// The complete proposal, as it stands in the editor.
    proposal: Proposal,
    /// Share of its equipment the first phase installs (0 to 1).
    share: f64,
    #[serde(default)]
    focus: PhaseFocus,
}

/// The first phase of a proposal: part of its equipment, in the same places,
/// chosen over the heat sources or spread over the building. The editor adds
/// it to the project as a new proposal; the complete one is the second phase.
fn proposal_first_phase(ctx: &Ctx, args: PhaseArgs) -> AppResult<Proposal> {
    let (_, model) = ctx.repos().models.current(&args.project_id)?.ok_or_else(|| AppError::validation(keys::ERROR_MODEL_MISSING))?;
    Ok(phases::first_phase(&model, &args.proposal, args.share, args.focus))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SecondPhaseArgs {
    first: Proposal,
    complete: Proposal,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SecondPhase {
    /// What the complete proposal adds to phase 1.
    proposal: Proposal,
    /// Both phases installed: the complete proposal plus the units of phase 1 it lacks.
    complete: Proposal,
    /// Units of phase 1 that the complete proposal does not have in the same place.
    stray_units: usize,
}

/// Phase 2 of a proposal in two phases, as both stand in the editor.
fn proposal_second_phase(_ctx: &Ctx, args: SecondPhaseArgs) -> AppResult<SecondPhase> {
    let complete = phases::complete_stage(&args.first, &args.complete);
    Ok(SecondPhase { proposal: phases::second_phase(&args.first, &complete), stray_units: phases::stray_units(&args.first, &args.complete), complete })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AirBalanceArgs {
    project_id: String,
    /// The proposal as it stands in the editor; without one, the building as it is.
    #[serde(default)]
    proposal: Option<Proposal>,
    /// The model as it stands in the editor, instead of the saved one.
    #[serde(default)]
    model: Option<BuildingModel>,
}

/// How much air has to be renewed in the design scenario, what comes in and
/// goes out, and for a proposal what to do about what is missing.
fn air_balance(ctx: &Ctx, args: AirBalanceArgs) -> AppResult<AirBalance> {
    let repos = ctx.repos();
    let project = repos.projects.get(&args.project_id)?;
    let model = match args.model {
        Some(model) => model,
        None => repos.models.current(&args.project_id)?.ok_or_else(|| AppError::validation(keys::ERROR_MODEL_MISSING))?.1,
    };
    service::air_balance(&project, &model, &repos.catalog.catalog()?, args.proposal.as_ref())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SupplySizeArgs {
    project_id: String,
    /// The proposal as it stands in the editor, saved or not: its turbines,
    /// louvers and coating count; its supply fans are the ones being replaced.
    proposal: Proposal,
    fan: FanSpec,
}

/// Fewest supply fans of the chosen unit that bring the proposal to the
/// project's target in the design scenario, placed on the free walls.
fn supply_fans_size(ctx: &Ctx, args: SupplySizeArgs) -> AppResult<SupplySizing> {
    let repos = ctx.repos();
    let project = repos.projects.get(&args.project_id)?;
    let (_, model) = repos.models.current(&args.project_id)?.ok_or_else(|| AppError::validation(keys::ERROR_MODEL_MISSING))?;
    service::require_valid(&model.validate(), keys::ERROR_SIMULATION_MODEL_HAS_ERRORS)?;
    let design = recommend::design_scenario(&project.scenarios).ok_or_else(|| AppError::validation(keys::ERROR_SIMULATION_NO_SCENARIOS))?;
    let base = service::roof_calibration(&project, &model).map(|c| c.absorptance);
    let catalog = repos.catalog.catalog()?;
    // The fans being sized replace the proposal's own.
    let others = Proposal { supply_fans: vec![], ..args.proposal };
    let measures = service::measures(&catalog, &model, base, &others)?;
    let site = service::site_of(&project);
    // A catalog unit brings its own size and rated flow.
    let mut spec = args.fan;
    let mut fan_models = measures.fan_models.clone();
    if let Some(id) = &spec.model_id {
        let x = catalog.fan(id).ok_or_else(|| AppError::not_found(keys::ERROR_NOT_FOUND_FAN_MODEL).with("id", id.as_str()))?;
        spec.diameter_cm = x.diameter_cm;
        spec.flow_m3h = x.rated_flow();
        fan_models.push(x.clone());
    }
    let wind_order = service::wind_order(&project, &model, design);
    let target = project.parameters.target_ach;
    let run = |fans: &[crate::domain::building::SupplyFan]| {
        let result = network::simulate(&SimInput {
            model: &measures.building,
            site,
            scenario: design,
            loads: &project.parameters.loads,
            turbines: &measures.turbines,
            extra_louvers: measures.louvers,
            supply_fans: fans,
            fan_models: &fan_models,
            roof_absorptance: measures.roof_absorptance,
        });
        (result.ach, AirFlows::of(&result, target).balanced())
    };
    Ok(supply::size(&model, measures.louvers, &spec, &wind_order, &design.id, target, run))
}
