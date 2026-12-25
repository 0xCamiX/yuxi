//! Use cases around the engine: run every scenario of a project, with and
//! without the proposal, and gather everything the client report shows.

use crate::domain::building::{BuildingModel, DataOrigin, Finding, ModelVersion, Opening, SupplyFan, WallId, CONFIDENCE_THRESHOLD};
use crate::domain::catalog::{absorptance, ach_range, AchRange, Catalog, FanModel};
use crate::domain::climate::ClimateSource;
use crate::domain::message::{keys, AppError, AppResult, Message};
use crate::domain::photo::{PhotoRecord, SHOT_THERMAL};
use crate::domain::project::{change_installed_fans, InstalledFanChange, InstalledFanUnits, PhaseFocus, Project, Proposal, ProposalStatus, RoofCoatingUse, Scenario};
use crate::domain::settings::Branding;
use crate::engine::air_balance::{self, AdviceInput, AirAdvice, AirFlows};
use crate::engine::carbon::{self, FanEnergy, GRID_KG_CO2E_PER_KWH, TYPICAL_FAN_W_PER_M3H};
use crate::engine::network::{self, InstalledTurbine, SimInput, SimResult, Site, ENGINE_VERSION};
use crate::engine::phases;
use crate::engine::physics;
use crate::engine::recommend::{self, InletCheck, ScenarioSummary};
use crate::engine::roof::{self, RoofCalibration};
use crate::engine::supply::{FanPlacement, FanSpec, DEFAULT_HEIGHT_M};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;

/// Last simulation of a project: every scenario in the current state and,
/// if a proposal was adopted, with it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Simulation {
    pub created_at: String,
    pub engine_version: String,
    pub model_version: i64,
    pub target_ach: f64,
    pub current: Vec<SimResult>,
    pub proposed: Option<Vec<SimResult>>,
    /// Proposal `proposed` was simulated with: the one open in the editor.
    #[serde(default)]
    pub proposal_id: Option<String>,
    /// Set when the roof was fitted to a temperature measured on site.
    #[serde(default)]
    pub roof_calibration: Option<RoofCalibration>,
    pub findings: Vec<Finding>,
}

pub fn site_of(project: &Project) -> Site {
    Site { altitude_m: project.location.altitude_m, terrain: project.location.terrain, shelter: project.location.shelter }
}

/// The proposal's turbines with their catalog data, ready for the engine.
pub fn installed(catalog: &Catalog, proposal: &Proposal) -> AppResult<Vec<InstalledTurbine>> {
    proposal
        .groups
        .iter()
        .filter(|g| g.quantity > 0)
        .map(|g| {
            let model = catalog.turbine(&g.model_id).cloned().ok_or_else(|| AppError::not_found(keys::ERROR_NOT_FOUND_TURBINE_MODEL).with("id", g.model_id.as_str()))?;
            Ok(InstalledTurbine { model, quantity: g.quantity, neck_height_m: g.neck_height_m, positions: g.positions.clone() })
        })
        .collect()
}

/// The proposal the simulation, the report and a shared link present: the one
/// open in the editor, if it changes anything in the building. With phase 1 of
/// a proposal in two phases open, it is the complete proposal: the report
/// always shows the whole project, and each phase in its own section.
pub fn active_proposal(project: &Project) -> Option<&Proposal> {
    let open = project.proposal()?;
    let shown = match &open.phase {
        Some(phase) => project.proposals.iter().find(|p| p.id == phase.of).unwrap_or(open),
        None => open,
    };
    shown.has_measures().then_some(shown)
}

/// What a proposal changes in the building, ready for the engine.
#[derive(Clone)]
pub struct Measures<'a> {
    /// The building with the fans already on site working as the proposal leaves them.
    pub building: Cow<'a, BuildingModel>,
    pub turbines: Vec<InstalledTurbine>,
    pub louvers: &'a [Opening],
    pub supply_fans: &'a [SupplyFan],
    /// Catalog models of the supply fans that name one.
    pub fan_models: Vec<FanModel>,
    /// `None` leaves the roof with the absorptance of its tone.
    pub roof_absorptance: Option<f64>,
}

impl<'a> Measures<'a> {
    /// The building as it is today. `base` is the roof's absorptance when it
    /// was calibrated to a measurement.
    pub fn none(model: &'a BuildingModel, base: Option<f64>) -> Self {
        Measures { building: Cow::Borrowed(model), turbines: vec![], louvers: &[], supply_fans: &[], fan_models: vec![], roof_absorptance: base }
    }
}

/// Catalog models of the proposal's supply fans; an error names one that left the catalog.
pub fn fan_models(catalog: &Catalog, proposal: &Proposal) -> AppResult<Vec<FanModel>> {
    let mut models: Vec<FanModel> = vec![];
    for id in proposal.supply_fans.iter().filter_map(|f| f.model_id.as_deref()) {
        if models.iter().any(|m| m.id == id) {
            continue;
        }
        models.push(catalog.fan(id).cloned().ok_or_else(|| AppError::not_found(keys::ERROR_NOT_FOUND_FAN_MODEL).with("id", id))?);
    }
    Ok(models)
}

/// Roof area the proposal coats.
pub fn coating_area(model: &BuildingModel, coating: &RoofCoatingUse) -> f64 {
    model.roof_area() * coating.coverage.clamp(0.0, 1.0)
}

/// The proposal's turbines, louvers and coating with their catalog data, and
/// the building it leaves them in.
pub fn measures<'a>(catalog: &Catalog, model: &'a BuildingModel, base: Option<f64>, proposal: &'a Proposal) -> AppResult<Measures<'a>> {
    let roof_absorptance = match &proposal.roof_coating {
        Some(applied) => {
            let coating = catalog.coating(&applied.coating_id).ok_or_else(|| AppError::not_found(keys::ERROR_NOT_FOUND_COATING).with("id", applied.coating_id.as_str()))?;
            Some(roof::coated(base.unwrap_or_else(|| absorptance(model.roof.tone)), coating, applied.coverage))
        }
        None => base,
    };
    Ok(Measures { building: proposal.building(model), turbines: installed(catalog, proposal)?, louvers: &proposal.inlet_louvers, supply_fans: &proposal.supply_fans, fan_models: fan_models(catalog, proposal)?, roof_absorptance })
}

/// Turbines with their bases and the coating at catalog prices, the supply
/// fans at the price the advisor quoted, and the labour if the proposal is
/// quoted with it; `None` while an item or a price is missing.
pub fn proposal_cost(model: &BuildingModel, catalog: &Catalog, proposal: &Proposal) -> Option<f64> {
    let mut total = 0.0;
    for g in proposal.groups.iter().filter(|g| g.quantity > 0) {
        let turbine = catalog.turbine(&g.model_id)?;
        let base = g.base_id.as_ref().and_then(|b| catalog.bases.iter().find(|x| &x.id == b)).or_else(|| catalog.base_for(model.roof.material, turbine.throat_cm))?;
        total += g.quantity as f64 * (turbine.price? + base.price?);
    }
    if let Some(applied) = &proposal.roof_coating {
        total += catalog.coating(&applied.coating_id)?.price_per_m2? * coating_area(model, applied);
    }
    for fan in &proposal.supply_fans {
        total += match &fan.model_id {
            Some(id) => catalog.fan(id)?.price?,
            None => fan.price?,
        };
    }
    if let Some(labor) = labor_quote(model, catalog, proposal) {
        total += labor.total()?;
    }
    Some(total)
}

/// Fails with `key` if the model has blocking findings; the parameters tell how
/// many and which element comes first, and the UI shows the findings themselves.
pub fn require_valid(findings: &[Finding], key: &str) -> AppResult<()> {
    let errors: Vec<&Finding> = findings.iter().filter(|f| f.is_error()).collect();
    match errors.first() {
        Some(first) => Err(AppError::validation(key).with("count", errors.len()).with("element", first.element.as_str())),
        None => Ok(()),
    }
}

/// Every scenario of the project with the given measures.
fn run_all(project: &Project, measures: &Measures) -> Vec<SimResult> {
    let site = site_of(project);
    project
        .scenarios
        .iter()
        .map(|s| {
            network::simulate(&SimInput {
                model: &measures.building,
                site,
                scenario: s,
                loads: &project.parameters.loads,
                turbines: &measures.turbines,
                extra_louvers: measures.louvers,
                supply_fans: measures.supply_fans,
                fan_models: &measures.fan_models,
                roof_absorptance: measures.roof_absorptance,
            })
        })
        .collect()
}

/// The roof fitted to the temperature measured on site, in the design scenario.
pub fn roof_calibration(project: &Project, model: &BuildingModel) -> Option<RoofCalibration> {
    let design = recommend::design_scenario(&project.scenarios)?;
    roof::calibrate(model, site_of(project), &project.parameters.loads, design)
}

/// Simulates every scenario of the project.
pub fn run(project: &Project, model: &BuildingModel, model_version: i64, catalog: &Catalog, created_at: &str) -> AppResult<Simulation> {
    let findings = model.validate();
    require_valid(&findings, keys::ERROR_SIMULATION_MODEL_HAS_ERRORS)?;
    if project.scenarios.is_empty() {
        return Err(AppError::validation(keys::ERROR_SIMULATION_NO_SCENARIOS));
    }
    let roof_calibration = roof_calibration(project, model);
    let base = roof_calibration.as_ref().map(|c| c.absorptance);
    let current = run_all(project, &Measures::none(model, base));
    let active = active_proposal(project);
    let proposed = match active {
        Some(p) => Some(run_all(project, &measures(catalog, model, base, p)?)),
        None => None,
    };
    Ok(Simulation {
        created_at: created_at.to_string(),
        engine_version: ENGINE_VERSION.to_string(),
        model_version,
        target_ach: project.parameters.target_ach,
        current,
        proposed,
        proposal_id: active.map(|p| p.id.clone()),
        roof_calibration,
        findings,
    })
}

/// Exterior walls from the one the wind of `scenario` blows on most to the most sheltered.
pub fn wind_order(project: &Project, model: &BuildingModel, scenario: &Scenario) -> Vec<WallId> {
    let pressure = |w: WallId| physics::wall_cp(physics::incidence_angle(scenario.wind_direction_deg, w.azimuth(model.envelope.wall_a_azimuth_deg)), project.location.shelter);
    let mut walls: Vec<WallId> = WallId::ALL.into_iter().filter(|w| !model.walls.get(*w).party_wall).collect();
    walls.sort_by(|a, b| pressure(*b).total_cmp(&pressure(*a)));
    walls
}

/// The fan to add to a proposal: one more like its last, or the first the
/// catalog offers, or the usual 24" wall fan.
fn fan_unit(catalog: &Catalog, proposal: &Proposal) -> FanSpec {
    if let Some(like) = proposal.supply_fans.last() {
        let rated = like.model_id.as_ref().and_then(|id| catalog.fan(id)).map(|m| m.rated_flow());
        return FanSpec { diameter_cm: like.diameter_cm, flow_m3h: rated.unwrap_or(like.flow_m3h), height_m: Some(like.height_m), price: like.price, labor_price: like.labor_price, model_id: like.model_id.clone(), placement: FanPlacement::Spread };
    }
    match catalog.fans.iter().find(|m| m.active && m.rated_flow() > 0.0) {
        Some(m) => FanSpec { diameter_cm: m.diameter_cm, flow_m3h: m.rated_flow(), height_m: None, price: None, labor_price: None, model_id: Some(m.id.clone()), placement: FanPlacement::Spread },
        None => FanSpec { diameter_cm: 60.0, flow_m3h: 8000.0, height_m: Some(DEFAULT_HEIGHT_M), price: None, labor_price: None, model_id: None, placement: FanPlacement::Spread },
    }
}

/// The air of the building in the design scenario against what the target
/// needs, and what to do about what is missing.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AirBalance {
    #[serde(flatten)]
    pub flows: AirFlows,
    /// Electricity and footprint of a year of ventilation.
    pub energy: FanEnergy,
    /// Only for a proposal: the building as it is has nothing to change yet.
    pub advice: Option<AirAdvice>,
    /// What the fans of the advice would add to the footprint.
    pub supply_co2e_kg_year: Option<f64>,
    /// What stopping the installed fans the advice names would take off it.
    pub suspended_co2e_kg_year: Option<f64>,
}

/// Air balance of the building as it is today, or with `proposal`, saved or not.
pub fn air_balance(project: &Project, model: &BuildingModel, catalog: &Catalog, proposal: Option<&Proposal>) -> AppResult<AirBalance> {
    require_valid(&model.validate(), keys::ERROR_SIMULATION_MODEL_HAS_ERRORS)?;
    let scenario = recommend::design_scenario(&project.scenarios).ok_or_else(|| AppError::validation(keys::ERROR_SIMULATION_NO_SCENARIOS))?;
    let base = roof_calibration(project, model).map(|c| c.absorptance);
    let measures = match proposal {
        Some(p) => measures(catalog, model, base, p)?,
        None => Measures::none(model, base),
    };
    let target_ach = project.parameters.target_ach;
    let (flows, energy) = balance_in(project, scenario, &measures);
    let advice = proposal.map(|p| {
        let unit = fan_unit(catalog, p);
        let mut fan_models = measures.fan_models.clone();
        if let Some(m) = unit.model_id.as_ref().filter(|id| !fan_models.iter().any(|m| &m.id == *id)).and_then(|id| catalog.fan(id)) {
            fan_models.push(m.clone());
        }
        air_balance::advise(&AdviceInput {
            model: &measures.building,
            site: site_of(project),
            scenario,
            loads: &project.parameters.loads,
            target_ach,
            turbines: &measures.turbines,
            louvers: measures.louvers,
            supply_fans: measures.supply_fans,
            fan_models: &fan_models,
            roof_absorptance: measures.roof_absorptance,
            unit: &unit,
            wind_order: &wind_order(project, model, scenario),
        })
    });
    let supply_co2e_kg_year = advice.as_ref().and_then(|a| a.supply.as_ref()).map(|plan| {
        let unit = plan.fans.first().and_then(|f| f.model_id.as_ref()).and_then(|id| catalog.fan(id)).and_then(|m| m.power_w);
        let power_w: f64 = plan.fans.iter().map(|f| unit.unwrap_or(f.flow_m3h * TYPICAL_FAN_W_PER_M3H)).sum();
        power_w / 1000.0 * carbon::hours_per_year(&project.parameters.operation) * GRID_KG_CO2E_PER_KWH
    });
    let suspended_co2e_kg_year = advice.as_ref().and_then(|a| a.installed.as_ref()).map(|plan| {
        let stopped = Measures { building: Cow::Owned(change_installed_fans(&measures.building, &plan.suspend.changes).into_owned()), ..measures.clone() };
        energy.co2e_kg_year - balance_in(project, scenario, &stopped).1.co2e_kg_year
    });
    Ok(AirBalance { flows, energy, advice, supply_co2e_kg_year, suspended_co2e_kg_year })
}

/// Where the air goes in `scenario` with `measures` applied, and a year of its electricity.
fn balance_in(project: &Project, scenario: &Scenario, measures: &Measures) -> (AirFlows, FanEnergy) {
    let input = SimInput {
        model: &measures.building,
        site: site_of(project),
        scenario,
        loads: &project.parameters.loads,
        turbines: &measures.turbines,
        extra_louvers: measures.louvers,
        supply_fans: measures.supply_fans,
        fan_models: &measures.fan_models,
        roof_absorptance: measures.roof_absorptance,
    };
    let flows = AirFlows::of(&network::simulate(&input), project.parameters.target_ach);
    let energy = carbon::fan_energy(&input, flows.natural_flow_m3h(), &project.parameters.operation);
    (flows, energy)
}

/// One proposal of the project next to the others.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProposalComparison {
    pub id: String,
    /// Empty when the proposal cannot be simulated.
    pub results: Vec<ScenarioSummary>,
    pub meets_design: bool,
    /// Outer face of the roof in the design scenario.
    pub roof_surface_temp_c: Option<f64>,
    pub turbines: u32,
    pub coating_area_m2: f64,
    pub supply_fans: u32,
    /// Air the supply fans blow in, all together (m³/h).
    pub supply_flow_m3h: f64,
    pub installed_fans: InstalledFanUnits,
    /// Equipment and coating at catalog prices; `None` while a price is missing.
    pub cost: Option<f64>,
    /// Why it could not be simulated (an item left the catalog).
    pub error: Option<Message>,
}

/// Every proposal of the project simulated side by side, to choose the final one.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Comparison {
    pub target_ach: f64,
    pub design_scenario_id: Option<String>,
    pub current: Vec<ScenarioSummary>,
    pub current_roof_surface_temp_c: Option<f64>,
    pub proposals: Vec<ProposalComparison>,
}

pub fn compare(project: &Project, model: &BuildingModel, catalog: &Catalog) -> AppResult<Comparison> {
    require_valid(&model.validate(), keys::ERROR_SIMULATION_MODEL_HAS_ERRORS)?;
    if project.scenarios.is_empty() {
        return Err(AppError::validation(keys::ERROR_SIMULATION_NO_SCENARIOS));
    }
    let target = project.parameters.target_ach;
    let design = recommend::design_scenario(&project.scenarios).map(|s| s.id.clone());
    let base = roof_calibration(project, model).map(|c| c.absorptance);
    let summarize = |results: &[SimResult]| -> (Vec<ScenarioSummary>, Option<f64>) {
        let summaries = results.iter().zip(&project.scenarios).map(|(r, s)| recommend::summarize(r, s, target)).collect();
        let roof = results.iter().find(|r| Some(&r.scenario_id) == design.as_ref()).map(|r| r.roof.outer_surface_temp_c);
        (summaries, roof)
    };
    let (current, current_roof_surface_temp_c) = summarize(&run_all(project, &Measures::none(model, base)));
    let proposals = project
        .proposals
        .iter()
        .map(|p| {
            let (results, roof_surface_temp_c, error) = match measures(catalog, model, base, p) {
                Ok(m) => {
                    let (results, roof) = summarize(&run_all(project, &m));
                    (results, roof, None)
                }
                Err(e) => (vec![], None, Some(e.message)),
            };
            ProposalComparison {
                id: p.id.clone(),
                meets_design: results.iter().find(|r| Some(&r.scenario_id) == design.as_ref()).map_or(false, |r| r.meets_target),
                results,
                roof_surface_temp_c,
                turbines: p.total_turbines(),
                coating_area_m2: p.roof_coating.as_ref().map_or(0.0, |c| coating_area(model, c)),
                supply_fans: p.supply_fans.len() as u32,
                supply_flow_m3h: p.supply_flow_m3h(),
                installed_fans: p.installed_fan_units(model),
                cost: proposal_cost(model, catalog, p),
                error,
            }
        })
        .collect();
    Ok(Comparison { target_ach: target, design_scenario_id: design, current, current_roof_surface_temp_c, proposals })
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReportGeometry {
    pub volume_m3: f64,
    pub occupied_volume_m3: f64,
    pub floor_area_m2: f64,
    pub roof_area_m2: f64,
    pub pitch_deg: f64,
    pub max_height_m: f64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedQuestion {
    pub text: String,
    /// Set instead of `text` for questions the core raised.
    pub message: Option<Message>,
    pub answer: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReportDataOrigin {
    pub ai_openings: usize,
    pub advisor_openings: usize,
    pub resolved_questions: Vec<ResolvedQuestion>,
    pub model_versions: usize,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReportPhoto {
    pub id: String,
    pub label: String,
    pub shot: String,
    pub name: String,
}

/// A picture of a thermal camera, with the point it shows and its reading.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReportThermalPhoto {
    pub id: String,
    pub label: String,
    pub place: String,
    pub temp_c: Option<f64>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReportBase {
    pub name: String,
    pub note: String,
    pub price: Option<f64>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReportGroup {
    pub model_id: String,
    /// Catalog data of the model; `None` if it is no longer in the catalog.
    pub name: Option<String>,
    pub throat_cm: Option<f64>,
    pub curve_provisional: Option<bool>,
    pub curve_version: Option<String>,
    pub correction_factor: Option<f64>,
    pub price: Option<f64>,
    pub quantity: u32,
    pub neck_height_m: f64,
    pub positions: Vec<[f64; 2]>,
    pub base: Option<ReportBase>,
}

/// The coating the proposal applies, with the catalog data behind its effect.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReportCoating {
    pub coating_id: String,
    /// Catalog data; `None` if the coating is no longer in the catalog.
    pub name: Option<String>,
    pub surface_reduction_c: Option<f64>,
    pub test_site: Option<String>,
    /// Share of the sun the coated roof absorbs.
    pub absorptance: Option<f64>,
    pub price_per_m2: Option<f64>,
    pub coverage: f64,
    pub area_m2: f64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReportProposal {
    pub id: String,
    pub status: ProposalStatus,
    pub title: String,
    pub note: String,
    pub groups: Vec<ReportGroup>,
    pub inlet_louvers: Vec<Opening>,
    /// With the catalog price of the ones that name a model.
    pub supply_fans: Vec<SupplyFan>,
    /// Names of the catalog fans they name, by model id.
    pub fan_names: std::collections::BTreeMap<String, String>,
    /// Fans already on site it stops or turns around.
    pub installed_fans: Vec<InstalledFanChange>,
    pub coating: Option<ReportCoating>,
    /// Inlet check in the design scenario; `None` without scenarios or turbines.
    pub inlets: Option<InletCheck>,
    /// Labour of installing it; `None` when it is quoted without labour.
    pub labor: Option<LaborQuote>,
    /// At catalog prices, with the labour if it is quoted; `None` while a price is missing.
    pub cost: Option<f64>,
}

/// One stage of a proposal installed in two phases.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReportPhase {
    /// Proposal it is; empty for phase 2, which is what the complete one adds.
    pub id: String,
    pub turbines: u32,
    pub supply_fans: u32,
    pub installed_fans: InstalledFanUnits,
    pub louvers: u32,
    pub coating_area_m2: f64,
    /// At catalog prices; `None` while a price is missing.
    pub cost: Option<f64>,
    /// The building once this stage is installed, in the design scenario.
    /// Phase 2 leaves it as the complete proposal does, so it has none of its own.
    pub design: Option<ScenarioSummary>,
    pub roof_surface_temp_c: Option<f64>,
    /// Plan position of each turbine of the stage.
    pub positions: Vec<[f64; 2]>,
    /// The building with this stage installed, scenario by scenario; empty for phase 2.
    pub scenarios: Vec<StageScenario>,
    /// What the stage installs, line by line at catalog prices.
    pub items: Vec<StageItem>,
    /// Labour of the stage; `None` when the proposal is quoted without labour.
    pub labor: Option<LaborQuote>,
}

/// One scenario with a stage installed.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StageScenario {
    pub scenario_id: String,
    pub ach: f64,
    pub fresh_air_m3h: f64,
    pub indoor_temp_c: f64,
    pub roof_above_c: f64,
    pub roof_below_c: f64,
    pub meets_target: bool,
}

/// What a stage installs, by kind.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum StageItemKind {
    Turbine,
    Base,
    SupplyFan,
    Louver,
    Coating,
}

/// A line of what a stage installs. `quantity` is in m2 for the coating.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StageItem {
    pub kind: StageItemKind,
    /// Catalog name; empty when the catalog no longer has it or it has none (a louver).
    pub name: String,
    pub quantity: f64,
    pub unit_price: Option<f64>,
}

/// Adds a line, or its quantity to the line of the same product at the same price.
fn add_line(lines: &mut Vec<StageItem>, kind: StageItemKind, name: String, quantity: f64, unit_price: Option<f64>) {
    match lines.iter_mut().find(|i| i.kind == kind && i.name == name && i.unit_price == unit_price) {
        Some(i) => i.quantity += quantity,
        None => lines.push(StageItem { kind, name, quantity, unit_price }),
    }
}

/// Labour of installing a proposal, by product.
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct LaborQuote {
    /// At the labour price of the catalog, or the one the advisor quoted.
    pub items: Vec<StageItem>,
    /// Products without a labour price of their own: the quote does not cover installing them.
    pub missing: Vec<StageItem>,
}

impl LaborQuote {
    fn total(&self) -> Option<f64> {
        self.items.iter().map(|i| i.unit_price.map(|price| price * i.quantity)).sum()
    }
}

/// The labour of `p`, or `None` when it is quoted without it. Installing a
/// turbine covers its base; louvers are built on site and are not quoted.
fn labor_quote(model: &BuildingModel, catalog: &Catalog, p: &Proposal) -> Option<LaborQuote> {
    if !p.includes_labor {
        return None;
    }
    let mut quote = LaborQuote::default();
    let mut add = |kind: StageItemKind, name: Option<&String>, quantity: f64, included: bool, price: Option<f64>| {
        let lines = if included { &mut quote.items } else { &mut quote.missing };
        add_line(lines, kind, name.cloned().unwrap_or_default(), quantity, price);
    };
    for g in p.groups.iter().filter(|g| g.quantity > 0) {
        let turbine = catalog.turbine(&g.model_id);
        add(StageItemKind::Turbine, Some(turbine.map_or(&g.model_id, |t| &t.name)), g.quantity as f64, turbine.is_some_and(|t| t.includes_labor), turbine.and_then(|t| t.labor_price));
    }
    if let Some(applied) = &p.roof_coating {
        let coating = catalog.coating(&applied.coating_id);
        add(StageItemKind::Coating, coating.map(|c| &c.name), coating_area(model, applied), coating.is_some_and(|c| c.includes_labor), coating.and_then(|c| c.labor_price_per_m2));
    }
    for fan in &p.supply_fans {
        match fan.model_id.as_ref().map(|id| catalog.fan(id)) {
            Some(named) => add(StageItemKind::SupplyFan, named.map(|f| &f.name), 1.0, named.is_some_and(|f| f.includes_labor), named.and_then(|f| f.labor_price)),
            None => add(StageItemKind::SupplyFan, None, 1.0, fan.labor_price.is_some(), fan.labor_price),
        }
    }
    Some(quote)
}

/// The lines of what `p` installs: turbines and their bases by model, supply fans, louvers and paint.
fn stage_items(model: &BuildingModel, catalog: &Catalog, p: &Proposal) -> Vec<StageItem> {
    let mut items: Vec<StageItem> = vec![];
    let mut add = |kind: StageItemKind, name: String, quantity: f64, unit_price: Option<f64>| add_line(&mut items, kind, name, quantity, unit_price);
    for g in p.groups.iter().filter(|g| g.quantity > 0) {
        let turbine = catalog.turbine(&g.model_id);
        add(StageItemKind::Turbine, turbine.map_or_else(|| g.model_id.clone(), |t| t.name.clone()), g.quantity as f64, turbine.and_then(|t| t.price));
        let base = g.base_id.as_ref().and_then(|b| catalog.bases.iter().find(|x| &x.id == b)).or_else(|| turbine.and_then(|t| catalog.base_for(model.roof.material, t.throat_cm)));
        if let Some(base) = base {
            add(StageItemKind::Base, base.name.clone(), g.quantity as f64, base.price);
        }
    }
    for fan in &p.supply_fans {
        let named = fan.model_id.as_ref().and_then(|id| catalog.fan(id));
        add(StageItemKind::SupplyFan, named.map(|f| f.name.clone()).unwrap_or_default(), 1.0, named.map_or(fan.price, |f| f.price));
    }
    for _ in &p.inlet_louvers {
        add(StageItemKind::Louver, String::new(), 1.0, None);
    }
    if let Some(applied) = &p.roof_coating {
        let coating = catalog.coating(&applied.coating_id);
        add(StageItemKind::Coating, coating.map(|c| c.name.clone()).unwrap_or_default(), coating_area(model, applied), coating.and_then(|c| c.price_per_m2));
    }
    items
}

/// Phase 1, phase 2 (what the complete proposal adds) and the complete proposal.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReportPhases {
    pub share: f64,
    pub focus: PhaseFocus,
    pub first: ReportPhase,
    pub second: ReportPhase,
    pub complete: ReportPhase,
    /// Units of phase 1 that are not in the complete proposal in the same place.
    pub stray_units: usize,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ReportVersions {
    pub app: String,
    pub engine: String,
}

/// The air one stage of the project renews in the design scenario, and what it costs in electricity.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StageAir {
    #[serde(flatten)]
    pub flows: AirFlows,
    pub energy: FanEnergy,
}

/// The air to renew and the footprint of doing it: today, once phase 1 is in and with the proposal.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReportAir {
    pub current: StageAir,
    /// Only for a proposal installed in two phases.
    pub first: Option<StageAir>,
    pub proposed: Option<StageAir>,
    /// The building is too closed: the target is out of reach without the fans the proposal blows air in with.
    pub fans_needed: bool,
    pub hours_per_day: f64,
    pub days_per_week: f64,
    pub grid_kg_co2e_per_kwh: f64,
}

fn report_air(project: &Project, model: &BuildingModel, catalog: &Catalog) -> Option<ReportAir> {
    let scenario = recommend::design_scenario(&project.scenarios)?;
    let base = roof_calibration(project, model).map(|c| c.absorptance);
    let stage = |measures: &Measures| {
        let (flows, energy) = balance_in(project, scenario, measures);
        StageAir { flows, energy }
    };
    let with = |p: &Proposal| measures(catalog, model, base, p).ok().map(|m| stage(&m));
    let proposal = active_proposal(project);
    let operation = &project.parameters.operation;
    Some(ReportAir {
        current: stage(&Measures::none(model, base)),
        first: proposal.and_then(|p| phases::pair(project, p)).and_then(|(first, _)| with(first)),
        proposed: proposal.and_then(with),
        fans_needed: proposal.filter(|p| !p.supply_fans.is_empty()).and_then(|p| air_balance(project, model, catalog, Some(p)).ok()).and_then(|b| b.advice).is_some_and(|a| a.fans_needed),
        hours_per_day: operation.hours_per_day,
        days_per_week: operation.days_per_week,
        grid_kg_co2e_per_kwh: GRID_KG_CO2E_PER_KWH,
    })
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReportData {
    pub branding: Branding,
    pub currency: String,
    pub project: Project,
    pub model: BuildingModel,
    pub model_version: ModelVersion,
    pub geometry: ReportGeometry,
    pub data_origin: ReportDataOrigin,
    pub photos: Vec<ReportPhoto>,
    pub thermal_photos: Vec<ReportThermalPhoto>,
    pub ach_range: AchRange,
    pub simulation: Simulation,
    /// `None` without scenarios.
    pub air: Option<ReportAir>,
    pub design_scenario_id: Option<String>,
    pub proposal: Option<ReportProposal>,
    /// Set when the proposal is installed in two phases.
    pub phases: Option<ReportPhases>,
    pub warnings: Vec<Message>,
    pub versions: ReportVersions,
    pub generated_at: String,
    pub author: String,
}

/// What the report needs besides the simulation itself.
pub struct ReportInput<'a> {
    pub branding: Branding,
    pub currency: String,
    pub project: Project,
    pub model: BuildingModel,
    pub model_version: ModelVersion,
    pub model_versions: usize,
    pub photos: &'a [PhotoRecord],
    pub catalog: &'a Catalog,
    pub simulation: Simulation,
    pub author: String,
    pub generated_at: String,
}

/// Warnings every report carries, plus the ones this project earns.
fn warnings(project: &Project, model: &BuildingModel, catalog: &Catalog) -> Vec<Message> {
    let mut w = vec![Message::new(keys::REPORT_WARNING_MODEL_LIMITS), Message::new(keys::REPORT_WARNING_ANIMATION_ILLUSTRATIVE)];
    let proposal = active_proposal(project);
    let in_proposal = |id: &str| proposal.map_or(false, |p| p.groups.iter().any(|g| g.model_id == id));
    if catalog.turbines.iter().any(|t| t.curve_provisional && in_proposal(&t.id)) {
        w.push(Message::new(keys::REPORT_WARNING_CURVE_PROVISIONAL));
    }
    let low = model.openings.iter().filter(|o| o.origin == DataOrigin::Ai && o.confidence < CONFIDENCE_THRESHOLD).count();
    if low > 0 {
        w.push(Message::new(keys::REPORT_WARNING_LOW_CONFIDENCE_OPENINGS).with("count", low));
    }
    let open = model.questions.iter().filter(|q| !q.resolved).count();
    if open > 0 {
        w.push(Message::new(keys::REPORT_WARNING_OPEN_QUESTIONS).with("count", open));
    }
    if let Some(c) = &project.climate {
        let year = c.year.unwrap_or(0);
        w.push(match c.provider {
            ClimateSource::OpenMeteo if c.licensed => Message::new(keys::REPORT_WARNING_CLIMATE_OPEN_METEO).with("year", year),
            ClimateSource::OpenMeteo => Message::new(keys::REPORT_WARNING_CLIMATE_OPEN_METEO_FREE).with("year", year),
            ClimateSource::NasaPower => Message::new(keys::REPORT_WARNING_CLIMATE_NASA_POWER).with("year", year),
            ClimateSource::CityPreset => Message::new(keys::REPORT_WARNING_CLIMATE_CITY_PRESET).with("city", c.city.as_ref().map_or("", |x| x.city.as_str())),
        });
    }
    if let Some(measured) = model.roof.measured_surface_temp_c {
        w.push(Message::new(keys::REPORT_WARNING_ROOF_MEASURED).with("measured", measured));
    }
    let by_temperature = model.heat_sources.iter().filter(|h| h.by_temperature()).count();
    if by_temperature > 0 {
        w.push(Message::new(keys::REPORT_WARNING_HEAT_FROM_TEMPERATURE).with("count", by_temperature));
    }
    if let Some(c) = proposal.and_then(|p| p.roof_coating.as_ref()).and_then(|applied| catalog.coating(&applied.coating_id)) {
        let site = c.test_site.trim();
        let key = if site.is_empty() { keys::REPORT_WARNING_COATING_FIELD_TEST } else { keys::REPORT_WARNING_COATING_FIELD_TEST_SITE };
        let mut message = Message::new(key).with("name", c.name.as_str()).with("reduction", c.surface_reduction_c);
        if !site.is_empty() {
            message = message.with("site", site);
        }
        w.push(message);
    }
    w
}

/// The stages of a proposal in two phases, each one with what it installs, what it costs and how the building ends up.
fn report_phases(project: &Project, model: &BuildingModel, catalog: &Catalog, first: &Proposal, complete: &Proposal) -> ReportPhases {
    let design = recommend::design_scenario(&project.scenarios).map(|s| s.id.clone());
    let base = roof_calibration(project, model).map(|c| c.absorptance);
    let target = project.parameters.target_ach;
    type Simulated = (Option<ScenarioSummary>, Option<f64>, Vec<StageScenario>);
    let simulated = |p: &Proposal| -> Simulated {
        let Ok(m) = measures(catalog, model, base, p) else { return (None, None, vec![]) };
        let results = run_all(project, &m);
        let found = results.iter().zip(&project.scenarios).find(|(r, _)| Some(&r.scenario_id) == design.as_ref());
        let scenarios = results
            .iter()
            .map(|r| StageScenario { scenario_id: r.scenario_id.clone(), ach: r.ach, fresh_air_m3h: r.fresh_air_m3h, indoor_temp_c: r.indoor_temp_c, roof_above_c: r.roof.outer_surface_temp_c, roof_below_c: r.roof.inner_surface_temp_c, meets_target: r.ach >= target })
            .collect();
        (found.map(|(r, s)| recommend::summarize(r, s, target)), found.map(|(r, _)| r.roof.outer_surface_temp_c), scenarios)
    };
    let stage = |p: &Proposal, id: &str, result: Simulated| ReportPhase {
        id: id.to_string(),
        turbines: p.total_turbines(),
        supply_fans: p.supply_fans.len() as u32,
        installed_fans: p.installed_fan_units(model),
        louvers: p.inlet_louvers.len() as u32,
        coating_area_m2: p.roof_coating.as_ref().map_or(0.0, |c| coating_area(model, c)),
        cost: proposal_cost(model, catalog, p),
        design: result.0,
        roof_surface_temp_c: result.1,
        positions: p.groups.iter().flat_map(|g| g.positions.iter().copied()).collect(),
        scenarios: result.2,
        items: stage_items(model, catalog, p),
        labor: labor_quote(model, catalog, p),
    };
    // Units moved or added by hand in phase 1 stay: the complete stage has them too.
    let stray_units = phases::stray_units(first, complete);
    let complete = &phases::complete_stage(first, complete);
    // Both phases are quoted as the complete proposal is, so that they add up to it.
    let first = &Proposal { includes_labor: complete.includes_labor, ..first.clone() };
    let second = phases::second_phase(first, complete);
    let phase = first.phase.clone().unwrap_or(crate::domain::project::ProposalPhase { of: complete.id.clone(), share: 0.0, focus: PhaseFocus::default() });
    ReportPhases {
        share: phase.share,
        focus: phase.focus,
        first: stage(first, &first.id, simulated(first)),
        second: stage(&second, "", (None, None, vec![])),
        complete: stage(complete, &complete.id, simulated(complete)),
        stray_units,
    }
}

pub fn build_report(input: ReportInput) -> ReportData {
    let ReportInput { branding, currency, project, model, model_version, model_versions, photos, catalog, simulation, author, generated_at } = input;
    let design = recommend::design_scenario(&project.scenarios).cloned();
    let proposal = active_proposal(&project).map(|p| {
        let groups = p
            .groups
            .iter()
            .map(|g| {
                let m = catalog.turbine(&g.model_id);
                let base = g.base_id.as_ref().and_then(|b| catalog.bases.iter().find(|x| &x.id == b)).or_else(|| m.and_then(|m| catalog.base_for(model.roof.material, m.throat_cm)));
                ReportGroup {
                    model_id: g.model_id.clone(),
                    name: m.map(|m| m.name.clone()),
                    throat_cm: m.map(|m| m.throat_cm),
                    curve_provisional: m.map(|m| m.curve_provisional),
                    curve_version: m.map(|m| m.curve_version.clone()),
                    correction_factor: m.map(|m| m.correction_factor),
                    price: m.and_then(|m| m.price),
                    quantity: g.quantity,
                    neck_height_m: g.neck_height_m,
                    positions: g.positions.clone(),
                    base: base.map(|b| ReportBase { name: b.name.clone(), note: b.note.clone(), price: b.price }),
                }
            })
            .collect();
        let coating = p.roof_coating.as_ref().map(|applied| {
            let c = catalog.coating(&applied.coating_id);
            ReportCoating {
                coating_id: applied.coating_id.clone(),
                name: c.map(|c| c.name.clone()),
                surface_reduction_c: c.map(|c| c.surface_reduction_c),
                test_site: c.map(|c| c.test_site.clone()).filter(|s| !s.trim().is_empty()),
                absorptance: c.map(roof::coating_absorptance),
                price_per_m2: c.and_then(|c| c.price_per_m2),
                coverage: applied.coverage.clamp(0.0, 1.0),
                area_m2: coating_area(&model, applied),
            }
        });
        ReportProposal {
            id: p.id.clone(),
            status: p.status,
            title: p.title.clone(),
            note: p.note.clone(),
            groups,
            inlet_louvers: p.inlet_louvers.clone(),
            supply_fans: p
                .supply_fans
                .iter()
                .map(|fan| match fan.model_id.as_deref().and_then(|id| catalog.fan(id)) {
                    Some(model) => SupplyFan { price: model.price, ..fan.clone() },
                    None => fan.clone(),
                })
                .collect(),
            installed_fans: p.installed_fan_changes(&model),
            fan_names: p.supply_fans.iter().filter_map(|fan| fan.model_id.as_deref().and_then(|id| catalog.fan(id))).map(|m| (m.id.clone(), m.name.clone())).collect(),
            coating,
            inlets: design.as_ref().filter(|_| p.total_turbines() > 0).map(|s| recommend::inlet_check(&model, s, p, catalog)),
            labor: labor_quote(&model, catalog, p),
            cost: proposal_cost(&model, catalog, p),
        }
    });
    ReportData {
        branding,
        currency,
        geometry: ReportGeometry {
            volume_m3: model.total_volume(),
            occupied_volume_m3: model.occupied_volume(),
            floor_area_m2: model.floor_area(),
            roof_area_m2: model.roof_area(),
            pitch_deg: model.pitch_deg(),
            max_height_m: model.max_height(),
        },
        data_origin: ReportDataOrigin {
            ai_openings: model.openings.iter().filter(|o| o.origin == DataOrigin::Ai).count(),
            advisor_openings: model.openings.iter().filter(|o| o.origin == DataOrigin::Advisor).count(),
            resolved_questions: model.questions.iter().filter(|q| q.resolved && !q.internal).map(|q| ResolvedQuestion { text: q.text.clone(), message: q.message.clone(), answer: q.answer.clone() }).collect(),
            model_versions,
        },
        photos: photos.iter().filter(|p| p.included).map(|p| ReportPhoto { id: p.id.clone(), label: p.label.clone(), shot: p.shot.clone(), name: p.original_name.clone() }).collect(),
        thermal_photos: photos
            .iter()
            .filter(|p| p.shot == SHOT_THERMAL)
            .map(|p| {
                let point = p.thermal.clone().unwrap_or_default();
                ReportThermalPhoto { id: p.id.clone(), label: p.label.clone(), place: point.place, temp_c: point.temp_c }
            })
            .collect(),
        ach_range: ach_range(project.use_type),
        warnings: warnings(&project, &model, catalog),
        air: report_air(&project, &model, catalog),
        design_scenario_id: design.map(|s| s.id),
        phases: active_proposal(&project).and_then(|a| phases::pair(&project, a)).map(|(first, complete)| report_phases(&project, &model, catalog, first, complete)),
        proposal,
        versions: ReportVersions { app: crate::APP_VERSION.to_string(), engine: ENGINE_VERSION.to_string() },
        simulation,
        model_version,
        model,
        project,
        generated_at,
        author,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::building::tests::sample_warehouse;
    use crate::domain::building::{ExistingVentKind, ExistingVentilation, Question};
    use crate::domain::climate::{city_climate, generate_scenarios};
    use crate::domain::photo::{tests::test_photo, ThermalPoint};
    use crate::domain::project::tests::{test_project, use_proposal};
    use crate::domain::project::{InstalledFanUse, LayoutStrategy, TurbineGroup};
    use crate::domain::settings::Locale;
    use crate::engine::layout;

    fn project_with_scenarios() -> Project {
        let mut p = test_project();
        let climate = city_climate("Cali", "2026-11-09T10:00:00").unwrap();
        p.scenarios = generate_scenarios(&climate, None);
        p.climate = Some(climate);
        p
    }

    fn proposal(model: &BuildingModel, quantity: u32) -> Proposal {
        Proposal {
            groups: vec![TurbineGroup {
                model_id: "turbine-31".into(),
                quantity,
                neck_height_m: 0.3,
                strategy: LayoutStrategy::Ridge,
                positions: layout::place(model, quantity, 50.0, LayoutStrategy::Ridge),
                base_id: None,
            }],
            ..Default::default()
        }
    }

    #[test]
    fn runs_current_and_proposed_and_blocks_invalid_models() {
        let catalog = Catalog::initial(Locale::En);
        let mut model = sample_warehouse();
        let mut p = project_with_scenarios();
        let sim = run(&p, &model, 3, &catalog, "now").unwrap();
        assert_eq!((sim.current.len(), sim.proposed.is_none(), sim.model_version, sim.target_ach), (3, true, 3, 6.0));
        use_proposal(&mut p, proposal(&model, 6));
        let sim = run(&p, &model, 3, &catalog, "now").unwrap();
        assert_eq!((sim.proposal_id.as_deref(), sim.roof_calibration.is_none()), (Some("P1"), true));
        let proposed = sim.proposed.as_ref().unwrap();
        for i in 0..3 {
            assert!(proposed[i].ach > sim.current[i].ach, "scenario {i}");
        }
        let v = serde_json::to_value(&sim).unwrap();
        assert_eq!(v["engineVersion"], ENGINE_VERSION);
        assert!(v["current"][0]["indoorTempC"].is_number() && v["current"][0]["paths"][0]["inflowM3h"].is_number());
        assert_eq!(serde_json::from_value::<Simulation>(v).unwrap(), sim);

        // A turbine that left the catalog cannot be simulated.
        p.proposals[0].groups[0].model_id = "gone".into();
        assert_eq!(run(&p, &model, 3, &catalog, "now").unwrap_err().key(), keys::ERROR_NOT_FOUND_TURBINE_MODEL);
        p.proposals.clear();
        p.normalize_proposals();
        p.scenarios.clear();
        assert_eq!(run(&p, &model, 3, &catalog, "now").unwrap_err().key(), keys::ERROR_SIMULATION_NO_SCENARIOS);
        model.openings[1].position_m = 29.8;
        let e = run(&project_with_scenarios(), &model, 3, &catalog, "now").unwrap_err();
        assert_eq!((e.key(), e.message.params["count"].as_u64(), e.message.params["element"].as_str()), (keys::ERROR_SIMULATION_MODEL_HAS_ERRORS, Some(1), Some("V1")));
    }

    #[test]
    fn report_gathers_proposal_warnings_and_branding() {
        let catalog = Catalog::initial(Locale::En);
        let mut model = sample_warehouse();
        model.openings[1].origin = DataOrigin::Ai;
        model.openings[1].confidence = 0.4;
        model.questions = vec![
            Question { id: "Q1".into(), text: "Does the gate stay open?".into(), critical: false, answer: "Only for loading".into(), resolved: true, message: None, internal: false },
            Question { id: "Q2".into(), text: String::new(), critical: false, answer: String::new(), resolved: false, message: Some(Message::new(keys::RECON_QUESTION_FACADE_BEARING)), internal: false },
            Question { id: "Q3".into(), text: "Notes of the visit".into(), critical: false, answer: "The owner is in a hurry".into(), resolved: true, message: None, internal: true },
        ];
        let mut p = project_with_scenarios();
        use_proposal(&mut p, proposal(&model, 4));
        let simulation = run(&p, &model, 2, &catalog, "now").unwrap();
        let branding = Branding { company_name: "Vientos SAS".into(), ..Default::default() };
        let version = ModelVersion { version: 2, origin: crate::domain::building::ModelOrigin::Manual, note: String::new(), author: "ana".into(), created_at: "now".into() };
        let mut thermal = test_photo("b", "F02", SHOT_THERMAL);
        thermal.included = false;
        thermal.thermal = Some(ThermalPoint { place: "Roof".into(), temp_c: Some(52.4) });
        let r = build_report(ReportInput {
            branding,
            currency: "COP".into(),
            project: p,
            model,
            model_version: version,
            model_versions: 2,
            photos: &[test_photo("a", "F01", "facade_A"), thermal],
            catalog: &catalog,
            simulation,
            author: "Ana".into(),
            generated_at: "now".into(),
        });
        assert_eq!(r.design_scenario_id.as_deref(), Some("mean-wind"));
        let keys_of: Vec<&str> = r.warnings.iter().map(|m| m.key.as_str()).collect();
        assert_eq!(keys_of, [
            keys::REPORT_WARNING_MODEL_LIMITS,
            keys::REPORT_WARNING_ANIMATION_ILLUSTRATIVE,
            keys::REPORT_WARNING_CURVE_PROVISIONAL,
            keys::REPORT_WARNING_LOW_CONFIDENCE_OPENINGS,
            keys::REPORT_WARNING_OPEN_QUESTIONS,
            keys::REPORT_WARNING_CLIMATE_CITY_PRESET,
        ]);
        assert_eq!(r.warnings[3].params["count"], 1);
        assert_eq!(r.warnings[5].params["city"], "Cali");
        let v = serde_json::to_value(&r).unwrap();
        assert_eq!(v["branding"]["companyName"], "Vientos SAS");
        assert_eq!(v["currency"], "COP");
        assert_eq!(v["geometry"]["volumeM3"], 4200.0);
        assert_eq!(v["geometry"]["floorAreaM2"], 600.0);
        assert_eq!(v["dataOrigin"]["aiOpenings"], 1);
        assert_eq!(v["dataOrigin"]["resolvedQuestions"][0]["answer"], "Only for loading");
        // The notes of the visit are the advisor's, and a thermal picture is not one of those the AI used.
        assert_eq!(v["dataOrigin"]["resolvedQuestions"].as_array().unwrap().len(), 1);
        assert_eq!((v["photos"].as_array().unwrap().len(), &v["thermalPhotos"]), (1, &serde_json::json!([{"id": "b", "label": "F02", "place": "Roof", "tempC": 52.4}])));
        assert_eq!(v["achRange"]["suggested"], 6.0);
        let group = &v["proposal"]["groups"][0];
        assert_eq!(group["base"]["name"], "Base for corrugated fiber-cement sheets");
        assert_eq!((group["quantity"].as_u64(), group["throatCm"].as_f64(), group["curveProvisional"].as_bool()), (Some(4), Some(50.0), Some(true)));
        assert!(group["price"].is_null());
        assert!(v["proposal"]["inlets"]["ratio"].as_f64().unwrap() > 0.0);
        assert!(v["proposal"]["inlets"]["status"].is_string());
        assert_eq!(v["versions"]["engine"], ENGINE_VERSION);
        assert_eq!(v["modelVersion"]["version"], 2);
        assert_eq!((&v["proposal"]["id"], &v["proposal"]["status"]), (&serde_json::json!("P1"), &serde_json::json!("draft")));
        assert!(v["proposal"]["coating"].is_null() && v["proposal"]["cost"].is_null());
    }

    #[test]
    fn a_proposal_with_only_paint_cools_the_roof_and_the_building() {
        let catalog = Catalog::initial(Locale::En);
        let model = sample_warehouse();
        let mut p = project_with_scenarios();
        let paint = Proposal { roof_coating: Some(RoofCoatingUse { coating_id: "coating-thermal".into(), coverage: 1.0 }), ..Default::default() };
        use_proposal(&mut p, paint);
        let sim = run(&p, &model, 1, &catalog, "now").unwrap();
        let proposed = sim.proposed.as_ref().expect("paint alone is a proposal");
        for (before, after) in sim.current.iter().zip(proposed) {
            assert!(after.roof.outer_surface_temp_c < before.roof.outer_surface_temp_c - 8.0, "{} -> {}", before.roof.outer_surface_temp_c, after.roof.outer_surface_temp_c);
            assert!(after.indoor_temp_c < before.indoor_temp_c);
            assert!(after.roof.absorptance < 0.2 && before.roof.absorptance == 0.6);
        }
        // The report describes the coating, prices it by roof area and says where its effect comes from.
        let mut priced = catalog.clone();
        priced.coatings[0].price_per_m2 = Some(20_000.0);
        let version = ModelVersion { version: 1, origin: crate::domain::building::ModelOrigin::Manual, note: String::new(), author: "ana".into(), created_at: "now".into() };
        let r = build_report(ReportInput {
            branding: Branding::default(),
            currency: "COP".into(),
            project: p.clone(),
            model: model.clone(),
            model_version: version,
            model_versions: 1,
            photos: &[],
            catalog: &priced,
            simulation: sim,
            author: "Ana".into(),
            generated_at: "now".into(),
        });
        let proposal = r.proposal.as_ref().unwrap();
        let coating = proposal.coating.as_ref().unwrap();
        assert_eq!((coating.name.as_deref(), coating.surface_reduction_c, coating.test_site.as_deref()), (Some("Thermal roof paint"), Some(30.0), Some("Cali")));
        assert!((coating.area_m2 - model.roof_area()).abs() < 1e-9 && proposal.inlets.is_none());
        assert!((proposal.cost.unwrap() - 20_000.0 * model.roof_area()).abs() < 1e-6);
        let coating_warning = r.warnings.iter().find(|m| m.key == keys::REPORT_WARNING_COATING_FIELD_TEST_SITE).expect("coating warning");
        assert_eq!((coating_warning.params["site"].as_str(), coating_warning.params["reduction"].as_f64()), (Some("Cali"), Some(30.0)));
        // A coating that left the catalog cannot be simulated.
        p.proposals[0].roof_coating.as_mut().unwrap().coating_id = "gone".into();
        assert_eq!(run(&p, &model, 1, &catalog, "now").unwrap_err().key(), keys::ERROR_NOT_FOUND_COATING);
    }

    #[test]
    fn the_measured_roof_temperature_anchors_every_run() {
        let catalog = Catalog::initial(Locale::En);
        let mut model = sample_warehouse();
        let mut p = project_with_scenarios();
        let by_tone = run(&p, &model, 1, &catalog, "now").unwrap();
        let design = by_tone.current.iter().find(|r| r.scenario_id == "mean-wind").unwrap().roof.outer_surface_temp_c;
        // The advisor measured a roof 8 °C hotter than the tone suggests.
        model.roof.measured_surface_temp_c = Some(design + 8.0);
        use_proposal(&mut p, Proposal { roof_coating: Some(RoofCoatingUse { coating_id: "coating-thermal".into(), coverage: 1.0 }), ..Default::default() });
        let sim = run(&p, &model, 1, &catalog, "now").unwrap();
        let calibration = sim.roof_calibration.as_ref().unwrap();
        assert!(calibration.notice.is_none() && calibration.absorptance > 0.6, "{calibration:?}");
        let measured = sim.current.iter().find(|r| r.scenario_id == "mean-wind").unwrap();
        assert!((measured.roof.outer_surface_temp_c - (design + 8.0)).abs() < 0.3);
        assert!(measured.indoor_temp_c > by_tone.current[1].indoor_temp_c);
        // The paint starts from the calibrated roof and ends at its own absorptance.
        assert!(sim.proposed.as_ref().unwrap()[1].roof.absorptance < 0.2);
    }

    #[test]
    fn the_air_balance_comes_with_advice_and_the_footprint_of_its_fans() {
        let mut catalog = Catalog::initial(Locale::En);
        let mut model = sample_warehouse();
        // A closed building: one opening, and walls that cannot take more.
        model.openings.truncate(1);
        for w in [WallId::A, WallId::B, WallId::C, WallId::D] {
            model.walls.get_mut(w).party_wall = w != model.openings[0].wall;
        }
        let mut p = project_with_scenarios();
        p.parameters.target_ach = 40.0;
        let today = air_balance(&p, &model, &catalog, None).unwrap();
        assert!(today.advice.is_none() && today.supply_co2e_kg_year.is_none());
        assert_eq!((today.flows.volume_m3, today.flows.required_flow_m3h), (4200.0, 168_000.0));
        // Nothing uses electricity yet.
        assert_eq!((today.energy.power_w, today.energy.co2e_kg_year, today.energy.natural_flow_m3h, today.energy.estimated), (0.0, 0.0, today.flows.fresh_air_m3h, false));

        let mut with_turbines = proposal(&model, 40);
        let plan = air_balance(&p, &model, &catalog, Some(&with_turbines)).unwrap();
        let advice = plan.advice.unwrap();
        let supply = advice.supply.unwrap();
        assert!(advice.action == air_balance::AirAction::Supply && advice.fans_needed && !supply.fans.is_empty(), "{:?}", advice.open);
        // The first fan of the catalog is the unit, with its own power: 550 W, 10 h a day, 6 days a week.
        assert_eq!((supply.fans[0].model_id.as_deref(), supply.unit_name.as_deref()), (Some("fan-24"), Some(catalog.fans[0].name.as_str())));
        let per_fan = 0.55 * 10.0 * 6.0 * 52.0 * 0.22;
        assert!((plan.supply_co2e_kg_year.unwrap() - per_fan * supply.fans.len() as f64).abs() < 1e-6);
        // The turbines move their air for nothing: that is the footprint they avoid.
        assert!(plan.energy.power_w == 0.0 && plan.energy.natural_flow_m3h > 1000.0 && plan.energy.avoided_co2e_kg_year > 0.0);

        with_turbines.supply_fans = supply.fans[..2].to_vec();
        let fed = air_balance(&p, &model, &catalog, Some(&with_turbines)).unwrap();
        assert!((fed.energy.co2e_kg_year - 2.0 * per_fan).abs() < 1e-6 && !fed.energy.estimated);
        // What the fans blow in is theirs, even though it leaves through the turbines.
        assert!((fed.energy.natural_flow_m3h - (fed.flows.fresh_air_m3h - fed.flows.supply_in_m3h)).abs() < 1e-6 && fed.flows.extractors_out_m3h > fed.energy.natural_flow_m3h);
        // Without its power on record it is worked out from the flow, and the balance says so.
        catalog.fans[0].power_w = None;
        let guessed = air_balance(&p, &model, &catalog, Some(&with_turbines)).unwrap().energy;
        assert!(guessed.estimated && (guessed.power_w - 1100.0).abs() < 1e-6);
        // Half the hours, half the footprint.
        p.parameters.operation.hours_per_day = 5.0;
        assert!((air_balance(&p, &model, &catalog, Some(&with_turbines)).unwrap().energy.co2e_kg_year - per_fan).abs() < 1e-6);
        use_proposal(&mut p, with_turbines);
        let air = report_air(&p, &model, &catalog).unwrap();
        assert!(air.fans_needed && air.first.is_none() && air.proposed.is_some() && (air.hours_per_day, air.grid_kg_co2e_per_kwh) == (5.0, 0.22));
    }

    #[test]
    fn compares_every_proposal_of_the_project() {
        let mut catalog = Catalog::initial(Locale::En);
        let model = sample_warehouse();
        let mut p = project_with_scenarios();
        p.proposals = vec![
            Proposal { id: "P1".into(), ..proposal(&model, 4) },
            Proposal { id: "P2".into(), roof_coating: Some(RoofCoatingUse { coating_id: "coating-thermal".into(), coverage: 0.5 }), ..proposal(&model, 8) },
            Proposal { id: "P3".into(), ..proposal(&model, 2) },
        ];
        p.proposals[2].groups[0].model_id = "gone".into();
        p.normalize_proposals();
        let c = compare(&p, &model, &catalog).unwrap();
        assert_eq!((c.design_scenario_id.as_deref(), c.current.len(), c.proposals.len()), (Some("mean-wind"), 3, 3));
        let (a, b, gone) = (&c.proposals[0], &c.proposals[1], &c.proposals[2]);
        assert_eq!((a.turbines, b.turbines, a.coating_area_m2), (4, 8, 0.0));
        assert!((b.coating_area_m2 - 0.5 * model.roof_area()).abs() < 1e-9);
        let design = |x: &ProposalComparison| x.results.iter().find(|r| r.is_design).unwrap().clone();
        assert!(design(a).ach > c.current[1].ach);
        // More turbines and half the roof painted: cooler, even though a cooler building draws less air by itself.
        assert!(design(b).indoor_temp_c < design(a).indoor_temp_c);
        // Turbines alone hardly change the roof; the paint does.
        let (today, with_a, with_b) = (c.current_roof_surface_temp_c.unwrap(), a.roof_surface_temp_c.unwrap(), b.roof_surface_temp_c.unwrap());
        assert!((today - with_a).abs() < 2.0 && with_b < with_a - 4.0, "{today} {with_a} {with_b}");
        // No prices yet: no cost. With all of them, turbines, bases and paint add up.
        assert_eq!((a.cost, b.cost), (None, None));
        assert_eq!((gone.error.as_ref().map(|m| m.key.as_str()), gone.results.len(), gone.meets_design), (Some(keys::ERROR_NOT_FOUND_TURBINE_MODEL), 0, false));
        catalog.turbines[0].price = Some(900_000.0);
        catalog.bases[0].price = Some(100_000.0);
        catalog.coatings[0].price_per_m2 = Some(10_000.0);
        let c = compare(&p, &model, &catalog).unwrap();
        assert_eq!(c.proposals[0].cost, Some(4_000_000.0));
        assert!((c.proposals[1].cost.unwrap() - (8_000_000.0 + 5_000.0 * model.roof_area())).abs() < 1e-6);
        let v = serde_json::to_value(&c).unwrap();
        assert!(v["proposals"][0]["roofSurfaceTempC"].is_number() && v["proposals"][0]["results"][0]["ach"].is_number());
        assert_eq!(v["proposals"][2]["error"]["key"], keys::ERROR_NOT_FOUND_TURBINE_MODEL);
    }

    #[test]
    fn a_proposal_can_only_change_the_fans_on_site() {
        let catalog = Catalog::initial(Locale::En);
        let mut model = sample_warehouse();
        model.existing_ventilation = vec![ExistingVentilation {
            id: "X1".into(), kind: ExistingVentKind::ExhaustFan, quantity: 2, description: String::new(), throat_cm: None, area_m2: None, flow_m3h: Some(15000.0), wall: Some(WallId::B), spots: vec![],
            diameter_cm: None, on_roof: false, roof_spots: vec![], confidence: 1.0, photos: vec![], origin: DataOrigin::Advisor,
        }];
        let mut project = project_with_scenarios();
        for s in &mut project.scenarios {
            s.opening_states = model.openings.iter().map(|o| (o.id.clone(), 0.02)).collect();
        }
        let with = |use_as| Proposal { installed_fans: vec![InstalledFanChange { id: "X1".into(), use_as }], ..Default::default() };
        let design = recommend::design_scenario(&project.scenarios).unwrap().id.clone();
        let balance = |p: Option<&Proposal>| air_balance(&project, &model, &catalog, p).unwrap();
        let (today, reversed, stopped) = (balance(None), balance(Some(&with(InstalledFanUse::BlowsIn))), balance(Some(&with(InstalledFanUse::Suspended))));
        assert!(today.flows.exhaust_out_m3h > 29_999.0 && today.advice.is_none());
        // The same motors run the other way round: the same electricity, and the air blown in instead of taken out.
        assert!((reversed.flows.supply_in_m3h - 30_000.0).abs() < 1.0 && reversed.flows.exhaust_out_m3h == 0.0);
        assert!((reversed.energy.power_w - today.energy.power_w).abs() < 1e-6 && stopped.energy.power_w == 0.0 && stopped.flows.exhaust_out_m3h == 0.0);
        // With turbines they pull air in through, the proposal is told what to do with them, and what stopping them saves.
        let advised = balance(Some(&proposal(&model, 10)));
        assert_eq!(advised.advice.unwrap().installed.map(|a| (a.units, a.recommended)), Some((2, InstalledFanUse::BlowsIn)));
        assert!((advised.suspended_co2e_kg_year.unwrap() - today.energy.co2e_kg_year).abs() < 1e-6);

        // It is a proposal like any other: simulated, compared and in the report, at no cost of equipment.
        use_proposal(&mut project, with(InstalledFanUse::BlowsIn));
        let simulation = run(&project, &model, 1, &catalog, "now").unwrap();
        let ach = |results: &[SimResult]| results.iter().find(|r| r.scenario_id == design).unwrap().ach;
        assert!((ach(simulation.proposed.as_ref().unwrap()) - reversed.flows.ach).abs() < 1e-9 && ach(&simulation.current) == today.flows.ach);
        let row = compare(&project, &model, &catalog).unwrap().proposals.remove(0);
        assert_eq!((row.installed_fans, row.cost, row.turbines), (InstalledFanUnits { suspended: 0, reversed: 2 }, Some(0.0), 0));
    }

    #[test]
    fn labour_is_added_only_to_the_proposals_quoted_with_it() {
        let mut catalog = Catalog::initial(Locale::En);
        catalog.turbines[0].price = Some(900_000.0);
        catalog.bases[0].price = Some(100_000.0);
        catalog.coatings[0].price_per_m2 = Some(10_000.0);
        let model = sample_warehouse();
        let paint = Some(RoofCoatingUse { coating_id: "coating-thermal".into(), coverage: 1.0 });
        let mut p = Proposal { roof_coating: paint, ..proposal(&model, 4) };
        let area = model.roof_area();
        let equipment = 4_000_000.0 + 10_000.0 * area;
        let cost = |catalog: &Catalog, p: &Proposal| proposal_cost(&model, catalog, p);
        assert!((cost(&catalog, &p).unwrap() - equipment).abs() < 1e-6 && labor_quote(&model, &catalog, &p).is_none());
        // Ticked, but the catalog quotes no labour: nothing is added and both products are named.
        p.includes_labor = true;
        let quote = labor_quote(&model, &catalog, &p).unwrap();
        assert_eq!((quote.items.len(), quote.missing.iter().map(|i| i.kind).collect::<Vec<_>>()), (0, vec![StageItemKind::Turbine, StageItemKind::Coating]));
        assert!((cost(&catalog, &p).unwrap() - equipment).abs() < 1e-6);
        // Quoted, with one price to be defined: so is the total.
        catalog.turbines[0].includes_labor = true;
        catalog.turbines[0].labor_price = Some(150_000.0);
        catalog.coatings[0].includes_labor = true;
        assert_eq!(cost(&catalog, &p), None);
        // Per turbine, base included, and per square metre of paint.
        catalog.coatings[0].labor_price_per_m2 = Some(4_000.0);
        assert!((cost(&catalog, &p).unwrap() - (equipment + 600_000.0 + 4_000.0 * area)).abs() < 1e-6);
        // A supply fan of the catalog brings its labour; one typed by hand, the one the advisor quoted.
        let fan = |model_id: Option<&str>, labor_price| SupplyFan { id: "I1".into(), wall: WallId::D, position_m: 5.0, height_m: 2.5, diameter_cm: 60.0, flow_m3h: 8000.0, price: Some(1_000.0), labor_price, model_id: model_id.map(Into::into) };
        catalog.fans[0].includes_labor = true;
        catalog.fans[0].labor_price = Some(70_000.0);
        p.supply_fans = vec![fan(Some("fan-24"), None), fan(None, Some(50_000.0)), fan(None, None)];
        let quote = labor_quote(&model, &catalog, &p).unwrap();
        let fans: Vec<_> = quote.items.iter().filter(|i| i.kind == StageItemKind::SupplyFan).map(|i| (i.quantity, i.unit_price)).collect();
        assert_eq!(fans, vec![(1.0, Some(70_000.0)), (1.0, Some(50_000.0))]);
        assert_eq!(quote.missing.iter().map(|i| (i.kind, i.quantity)).collect::<Vec<_>>(), vec![(StageItemKind::SupplyFan, 1.0)]);
        // Without the tick, no labour whatever the catalog says.
        p.supply_fans.clear();
        p.includes_labor = false;
        assert!((cost(&catalog, &p).unwrap() - equipment).abs() < 1e-6);
    }

    #[test]
    fn the_report_presents_phase_one_phase_two_and_the_complete_proposal() {
        let mut catalog = Catalog::initial(Locale::En);
        catalog.turbines[0].price = Some(900_000.0);
        catalog.bases[0].price = Some(100_000.0);
        let model = sample_warehouse();
        let mut p = project_with_scenarios();
        let complete = Proposal { id: "P1".into(), ..proposal(&model, 8) };
        let mut first = phases::first_phase(&model, &complete, 0.5, PhaseFocus::Spread);
        first.id = "P2".into();
        p.proposals = vec![complete, first];
        p.active_proposal_id = Some("P1".into());
        p.normalize_proposals();
        let simulation = run(&p, &model, 1, &catalog, "now").unwrap();
        let version = ModelVersion { version: 1, origin: crate::domain::building::ModelOrigin::Manual, note: String::new(), author: "ana".into(), created_at: "now".into() };
        let input = |p: Project, simulation| ReportInput { branding: Branding::default(), currency: "COP".into(), project: p, model: model.clone(), model_version: version.clone(), model_versions: 1, photos: &[], catalog: &catalog, simulation, author: "Ana".into(), generated_at: "now".into() };
        let r = build_report(input(p.clone(), simulation.clone()));
        let phases = r.phases.as_ref().expect("phases");
        assert_eq!((phases.first.id.as_str(), phases.second.id.as_str(), phases.complete.id.as_str()), ("P2", "", "P1"));
        assert_eq!((phases.first.turbines, phases.second.turbines, phases.complete.turbines), (4, 4, 8));
        assert_eq!((phases.first.cost, phases.second.cost, phases.complete.cost), (Some(4_000_000.0), Some(4_000_000.0), Some(8_000_000.0)));
        assert!(phases.first.design.is_some() && phases.second.design.is_none() && phases.complete.design.is_some());
        assert!(phases.complete.design.as_ref().unwrap().ach > phases.first.design.as_ref().unwrap().ach);
        assert_eq!((phases.share, phases.stray_units), (0.5, 0));
        assert_eq!((phases.first.scenarios.len(), phases.second.scenarios.len(), phases.complete.scenarios.len()), (p.scenarios.len(), 0, p.scenarios.len()));
        let lines = |stage: &ReportPhase| stage.items.iter().map(|i| (i.kind, i.quantity, i.unit_price)).collect::<Vec<_>>();
        assert_eq!(lines(&phases.second), vec![(StageItemKind::Turbine, 4.0, Some(900_000.0)), (StageItemKind::Base, 4.0, Some(100_000.0))]);
        // With labour, the phases still add up to the complete one, even if only that one has it ticked.
        let mut quoted = catalog.clone();
        quoted.turbines[0].includes_labor = true;
        quoted.turbines[0].labor_price = Some(150_000.0);
        let mut with_labor = p.clone();
        with_labor.proposals[0].includes_labor = true;
        let r = build_report(ReportInput { catalog: &quoted, ..input(with_labor, simulation.clone()) });
        let stages = r.phases.as_ref().unwrap();
        assert_eq!((stages.first.cost, stages.second.cost, stages.complete.cost), (Some(4_600_000.0), Some(4_600_000.0), Some(9_200_000.0)));
        assert_eq!(stages.second.labor.as_ref().unwrap().items[0].quantity, 4.0);
        assert_eq!((r.proposal.as_ref().unwrap().cost, r.proposal.as_ref().unwrap().labor.as_ref().unwrap().items.len()), (Some(9_200_000.0), 1));
        // The same stages whichever of the two is open.
        p.active_proposal_id = Some("P2".into());
        assert_eq!(build_report(input(p.clone(), simulation.clone())).phases.map(|x| x.first.id), Some("P2".to_string()));
        // With phase 1 open, the report, the simulation and a shared link present the whole project.
        assert_eq!(active_proposal(&p).map(|x| x.id.as_str()), Some("P1"));
        // So does the air balance: today, once phase 1 is in and complete.
        let air = build_report(input(p.clone(), simulation.clone())).air.unwrap();
        let (first, complete) = (air.first.unwrap(), air.proposed.unwrap());
        assert!(air.current.flows.ach < first.flows.ach && first.flows.ach < complete.flows.ach);
        // A proposal that is not split has none.
        p.proposals.truncate(1);
        p.active_proposal_id = Some("P1".into());
        assert!(build_report(input(p, simulation)).phases.is_none());
    }
}
