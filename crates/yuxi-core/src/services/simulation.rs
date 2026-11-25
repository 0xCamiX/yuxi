//! Use cases around the engine: run every scenario of a project, with and
//! without the proposal, and gather everything the client report shows.

use crate::domain::building::{BuildingModel, DataOrigin, Finding, ModelVersion, Opening, CONFIDENCE_THRESHOLD};
use crate::domain::catalog::{ach_range, AchRange, Catalog};
use crate::domain::climate::ClimateSource;
use crate::domain::message::{keys, AppError, AppResult, Message};
use crate::domain::photo::PhotoRecord;
use crate::domain::project::{Project, Proposal};
use crate::domain::settings::Branding;
use crate::engine::network::{self, InstalledTurbine, SimInput, SimResult, Site, ENGINE_VERSION};
use crate::engine::recommend::{self, InletCheck};
use serde::{Deserialize, Serialize};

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

/// The adopted proposal, if it has any turbine.
pub fn active_proposal(project: &Project) -> Option<&Proposal> {
    project.proposal.as_ref().filter(|p| p.total_turbines() > 0)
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

/// Simulates every scenario of the project.
pub fn run(project: &Project, model: &BuildingModel, model_version: i64, catalog: &Catalog, created_at: &str) -> AppResult<Simulation> {
    let findings = model.validate();
    require_valid(&findings, keys::ERROR_SIMULATION_MODEL_HAS_ERRORS)?;
    if project.scenarios.is_empty() {
        return Err(AppError::validation(keys::ERROR_SIMULATION_NO_SCENARIOS));
    }
    let site = site_of(project);
    let run_all = |turbines: &[InstalledTurbine], louvers: &[Opening]| -> Vec<SimResult> {
        project
            .scenarios
            .iter()
            .map(|s| network::simulate(&SimInput { model, site, scenario: s, loads: &project.parameters.loads, turbines, extra_louvers: louvers }))
            .collect()
    };
    let current = run_all(&[], &[]);
    let proposed = match active_proposal(project) {
        Some(p) => Some(run_all(&installed(catalog, p)?, &p.inlet_louvers)),
        None => None,
    };
    Ok(Simulation {
        created_at: created_at.to_string(),
        engine_version: ENGINE_VERSION.to_string(),
        model_version,
        target_ach: project.parameters.target_ach,
        current,
        proposed,
        findings,
    })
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

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReportProposal {
    pub title: String,
    pub note: String,
    pub groups: Vec<ReportGroup>,
    pub inlet_louvers: Vec<Opening>,
    /// Inlet check in the design scenario; `None` without scenarios.
    pub inlets: Option<InletCheck>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ReportVersions {
    pub app: String,
    pub engine: String,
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
    pub ach_range: AchRange,
    pub simulation: Simulation,
    pub design_scenario_id: Option<String>,
    pub proposal: Option<ReportProposal>,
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
    let in_proposal = |id: &str| project.proposal.as_ref().map_or(false, |p| p.groups.iter().any(|g| g.model_id == id));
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
    w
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
        ReportProposal {
            title: p.title.clone(),
            note: p.note.clone(),
            groups,
            inlet_louvers: p.inlet_louvers.clone(),
            inlets: design.as_ref().map(|s| recommend::inlet_check(&model, s, p, catalog)),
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
            resolved_questions: model.questions.iter().filter(|q| q.resolved).map(|q| ResolvedQuestion { text: q.text.clone(), message: q.message.clone(), answer: q.answer.clone() }).collect(),
            model_versions,
        },
        photos: photos.iter().filter(|p| p.included).map(|p| ReportPhoto { id: p.id.clone(), label: p.label.clone(), shot: p.shot.clone(), name: p.original_name.clone() }).collect(),
        ach_range: ach_range(project.use_type),
        warnings: warnings(&project, &model, catalog),
        design_scenario_id: design.map(|s| s.id),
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
    use crate::domain::building::Question;
    use crate::domain::climate::{city_climate, generate_scenarios};
    use crate::domain::project::tests::test_project;
    use crate::domain::project::{LayoutStrategy, TurbineGroup};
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
            title: String::new(),
            groups: vec![TurbineGroup {
                model_id: "turbine-31".into(),
                quantity,
                neck_height_m: 0.3,
                strategy: LayoutStrategy::Ridge,
                positions: layout::place(model, quantity, 50.0, LayoutStrategy::Ridge),
                base_id: None,
            }],
            inlet_louvers: vec![],
            note: String::new(),
        }
    }

    #[test]
    fn runs_current_and_proposed_and_blocks_invalid_models() {
        let catalog = Catalog::initial(Locale::En);
        let mut model = sample_warehouse();
        let mut p = project_with_scenarios();
        let sim = run(&p, &model, 3, &catalog, "now").unwrap();
        assert_eq!((sim.current.len(), sim.proposed.is_none(), sim.model_version, sim.target_ach), (3, true, 3, 6.0));
        p.proposal = Some(proposal(&model, 6));
        let sim = run(&p, &model, 3, &catalog, "now").unwrap();
        let proposed = sim.proposed.as_ref().unwrap();
        for i in 0..3 {
            assert!(proposed[i].ach > sim.current[i].ach, "scenario {i}");
        }
        let v = serde_json::to_value(&sim).unwrap();
        assert_eq!(v["engineVersion"], ENGINE_VERSION);
        assert!(v["current"][0]["indoorTempC"].is_number() && v["current"][0]["paths"][0]["inflowM3h"].is_number());
        assert_eq!(serde_json::from_value::<Simulation>(v).unwrap(), sim);

        // A turbine that left the catalog cannot be simulated.
        p.proposal.as_mut().unwrap().groups[0].model_id = "gone".into();
        assert_eq!(run(&p, &model, 3, &catalog, "now").unwrap_err().key(), keys::ERROR_NOT_FOUND_TURBINE_MODEL);
        p.proposal = None;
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
            Question { id: "Q1".into(), text: "Does the gate stay open?".into(), critical: false, answer: "Only for loading".into(), resolved: true, message: None },
            Question { id: "Q2".into(), text: String::new(), critical: false, answer: String::new(), resolved: false, message: Some(Message::new(keys::RECON_QUESTION_FACADE_BEARING)) },
        ];
        let mut p = project_with_scenarios();
        p.proposal = Some(proposal(&model, 4));
        let simulation = run(&p, &model, 2, &catalog, "now").unwrap();
        let branding = Branding { company_name: "Vientos SAS".into(), ..Default::default() };
        let version = ModelVersion { version: 2, origin: crate::domain::building::ModelOrigin::Manual, note: String::new(), author: "ana".into(), created_at: "now".into() };
        let r = build_report(ReportInput {
            branding,
            currency: "COP".into(),
            project: p,
            model,
            model_version: version,
            model_versions: 2,
            photos: &[],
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
        assert_eq!(v["achRange"]["suggested"], 6.0);
        let group = &v["proposal"]["groups"][0];
        assert_eq!(group["base"]["name"], "Base for corrugated fiber-cement sheets");
        assert_eq!((group["quantity"].as_u64(), group["throatCm"].as_f64(), group["curveProvisional"].as_bool()), (Some(4), Some(50.0), Some(true)));
        assert!(group["price"].is_null());
        assert!(v["proposal"]["inlets"]["ratio"].as_f64().unwrap() > 0.0);
        assert!(v["proposal"]["inlets"]["status"].is_string());
        assert_eq!(v["versions"]["engine"], ENGINE_VERSION);
        assert_eq!(v["modelVersion"]["version"], 2);
    }
}
