//! Recommendation of quantity, model and placement of turbines.
//!
//! There is no rule of turbines per square metre: for each model the building
//! is simulated with a growing quantity until the target is met in the design
//! scenario, which is the site's mean wind. If the air inlets limit the flow,
//! the alternative includes the louvers that are missing.

use super::layout::{self, round2};
use super::network::{self, InstalledTurbine, SimInput, SimResult, Site, LOUVER_FREE_AREA, OPENING_CD};
use crate::domain::building::{BuildingModel, CeilingConnection, DataOrigin, Opening, OpeningKind, WallId};
use crate::domain::catalog::{Catalog, TurbineModel};
use crate::domain::message::{self, keys, Message};
use crate::domain::project::{InternalLoads, LayoutStrategy, Proposal, Scenario, ScenarioKind, TurbineGroup};
use serde::{Deserialize, Serialize};

/// Neck height quoted by default.
pub const NECK_M: f64 = 0.3;
/// Ratio between inlets and throats aimed for: with twice as much, 89 % of the flow passes.
pub const INLET_RATIO: f64 = 2.0;
const LOUVER_HEIGHT: f64 = 0.6;
const LOUVER_SILL: f64 = 0.3;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScenarioSummary {
    pub scenario_id: String,
    pub kind: ScenarioKind,
    pub is_design: bool,
    pub wind_kmh: f64,
    pub ach: f64,
    pub flow_m3h: f64,
    pub indoor_temp_c: f64,
    pub outdoor_temp_c: f64,
    pub meets_target: bool,
}

/// What the inlet check concluded, for the UI to word it.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum InletStatus {
    /// The alternative adds low louvers to reach the inlet ratio.
    LouversAdded,
    /// The current inlets are enough.
    Sufficient,
    /// The inlets limit the flow; louvers should be added.
    Restrictive,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InletCheck {
    /// Effective area (Cd·A) of the inlets open in the design scenario.
    pub inlet_area_m2: f64,
    /// Effective area of the alternative's throats.
    pub throat_area_m2: f64,
    pub ratio: f64,
    /// Share of the unrestricted flow the inlets let through (orifices in series).
    pub pass_through: f64,
    /// Gross louver opening area the alternative adds (m²).
    pub louver_area_m2: f64,
    pub sufficient: bool,
    pub status: InletStatus,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Alternative {
    pub id: String,
    pub model_id: String,
    pub model_name: String,
    pub nominal_diameter_in: f64,
    pub quantity: u32,
    /// Why this quantity: the smallest that meets the target, the target
    /// cannot be met, it holds in calm...
    pub reason: Message,
    pub proposal: Proposal,
    pub results: Vec<ScenarioSummary>,
    pub meets_design: bool,
    pub meets_calm: bool,
    pub inlets: InletCheck,
    pub base_name: Option<String>,
    pub base_note: Option<String>,
    /// `None` while a catalog price is missing.
    pub cost: Option<f64>,
    pub notices: Vec<Message>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Recommendation {
    pub target_ach: f64,
    pub volume_m3: f64,
    pub required_flow_m3h: f64,
    pub design_scenario_id: String,
    pub current: Vec<ScenarioSummary>,
    pub alternatives: Vec<Alternative>,
    pub notes: Vec<Message>,
}

pub fn summarize(result: &SimResult, scenario: &Scenario, target_ach: f64) -> ScenarioSummary {
    ScenarioSummary {
        scenario_id: scenario.id.clone(),
        kind: scenario.kind,
        is_design: scenario.is_design,
        wind_kmh: scenario.wind_kmh,
        ach: result.ach,
        flow_m3h: result.fresh_air_m3h,
        indoor_temp_c: result.indoor_temp_c,
        outdoor_temp_c: result.outdoor_temp_c,
        meets_target: result.ach >= target_ach - 1e-9,
    }
}

/// Scenario the proposal is sized with: the one marked as design, or the
/// mean-wind one, or the first.
pub fn design_scenario(scenarios: &[Scenario]) -> Option<&Scenario> {
    scenarios.iter().find(|s| s.is_design).or_else(|| scenarios.iter().find(|s| s.kind == ScenarioKind::MeanWind)).or_else(|| scenarios.first())
}

/// Low louvers spread over the free stretches of the exterior walls, to add
/// `effective_area` (Cd·A) of inlet. They dodge doors, gates and any opening
/// that reaches their height. The placement is indicative: the advisor adjusts
/// it on site.
pub fn louvers_for(m: &BuildingModel, effective_area: f64) -> Vec<Opening> {
    if effective_area <= 0.01 {
        return vec![];
    }
    let height = LOUVER_HEIGHT.min(m.envelope.eave_height_m * 0.3);
    let louver_top = LOUVER_SILL + height;
    const CLEARANCE: f64 = 0.4;
    const MIN_STRETCH: f64 = 1.5;

    // Free stretches of each wall, at the height of the louver.
    let mut stretches: Vec<(WallId, f64, f64)> = vec![];
    for id in WallId::ALL.into_iter().filter(|id| !m.walls.get(*id).party_wall) {
        let length = m.wall_length(id);
        let mut taken: Vec<(f64, f64)> = m
            .openings
            .iter()
            .filter(|o| o.wall == id && o.sill_height_m < louver_top + 0.1)
            .map(|o| (o.position_m - o.width_m / 2.0 - CLEARANCE, o.position_m + o.width_m / 2.0 + CLEARANCE))
            .collect();
        taken.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut from = CLEARANCE;
        for (start, end) in taken {
            if start - from >= MIN_STRETCH {
                stretches.push((id, from, start));
            }
            from = from.max(end);
        }
        if length - CLEARANCE - from >= MIN_STRETCH {
            stretches.push((id, from, length - CLEARANCE));
        }
    }
    let free: f64 = stretches.iter().map(|t| t.2 - t.1).sum();
    if free <= 0.0 {
        return vec![];
    }
    // The width needed is shared in proportion to the length of each free stretch.
    let total_width = (effective_area / (OPENING_CD * LOUVER_FREE_AREA) / height).min(0.95 * free);
    stretches
        .iter()
        .enumerate()
        .map(|(i, (wall, start, end))| Opening {
            id: format!("R{}", i + 1),
            kind: OpeningKind::Louver,
            wall: *wall,
            position_m: round2((start + end) / 2.0),
            width_m: round2(total_width * (end - start) / free),
            height_m: round2(height),
            sill_height_m: LOUVER_SILL,
            openable_fraction: 1.0,
            insect_screen: false,
            security_bars: false,
            confidence: 1.0,
            photos: vec![],
            origin: DataOrigin::Advisor,
            note: String::new(),
            pending_fields: vec![],
        })
        .filter(|o| o.width_m > 0.05)
        .collect()
}

struct Context<'a> {
    model: &'a BuildingModel,
    site: Site,
    loads: &'a InternalLoads,
    scenarios: &'a [Scenario],
    target: f64,
    /// Roof calibrated to a temperature measured on site; `None` uses its tone.
    roof_absorptance: Option<f64>,
}

impl Context<'_> {
    fn simulate(&self, scenario: &Scenario, turbines: &[InstalledTurbine], louvers: &[Opening]) -> SimResult {
        network::simulate(&SimInput { model: self.model, site: self.site, scenario, loads: self.loads, turbines, extra_louvers: louvers, supply_fans: &[], fan_models: &[], roof_absorptance: self.roof_absorptance })
    }

    fn inlet_area(&self, scenario: &Scenario) -> f64 {
        self.model.openings.iter().filter(|o| !self.model.walls.get(o.wall).party_wall).map(|o| network::effective_area(o, scenario.opening_state(&o.id))).sum()
    }

    fn ridge(&self, turbine: &TurbineModel, n: u32) -> Vec<[f64; 2]> {
        layout::place_around(self.model, n, turbine.throat_cm, LayoutStrategy::Ridge, &[])
    }

    /// Louvers needed for the inlets to double the throat area.
    fn louvers(&self, scenario: &Scenario, turbine: &TurbineModel, n: u32) -> Vec<Opening> {
        let throats = n as f64 * turbine.throat_cd * turbine.throat_area();
        let missing = INLET_RATIO * throats - self.inlet_area(scenario);
        louvers_for(self.model, missing)
    }

    fn ach(&self, scenario: &Scenario, turbine: &TurbineModel, n: u32, with_louvers: bool) -> f64 {
        let turbines = [InstalledTurbine { model: turbine.clone(), quantity: n, neck_height_m: NECK_M, positions: self.ridge(turbine, n) }];
        let louvers = if with_louvers { self.louvers(scenario, turbine, n) } else { vec![] };
        self.simulate(scenario, &turbines, &louvers).ach
    }

    /// Smallest quantity that meets the target in that scenario, if there is one within the cap.
    fn minimum_quantity(&self, scenario: &Scenario, turbine: &TurbineModel, with_louvers: bool, cap: u32) -> Option<u32> {
        if self.ach(scenario, turbine, cap, with_louvers) < self.target {
            return None;
        }
        let (mut lo, mut hi) = (0u32, cap);
        // ACH grows with the quantity: bisection on the first value that complies.
        while hi - lo > 1 {
            let mid = (lo + hi) / 2;
            if self.ach(scenario, turbine, mid, with_louvers) >= self.target {
                hi = mid;
            } else {
                lo = mid;
            }
        }
        Some(hi)
    }
}

/// Share of the unrestricted flow that passes when inlets and outlets are in series.
pub fn pass_through(inlet_area: f64, outlet_area: f64) -> f64 {
    if outlet_area <= 0.0 {
        return 1.0;
    }
    if inlet_area <= 0.0 {
        return 0.0;
    }
    1.0 / (1.0 + (outlet_area / inlet_area).powi(2)).sqrt()
}

fn inlet_status(louvers: &[Opening], sufficient: bool) -> InletStatus {
    if !louvers.is_empty() {
        InletStatus::LouversAdded
    } else if sufficient {
        InletStatus::Sufficient
    } else {
        InletStatus::Restrictive
    }
}

/// Inlet check of an adopted proposal in a scenario, for the report.
pub fn inlet_check(model: &BuildingModel, scenario: &Scenario, proposal: &Proposal, catalog: &Catalog) -> InletCheck {
    let inlets: f64 = model.openings.iter().filter(|o| !model.walls.get(o.wall).party_wall).map(|o| network::effective_area(o, scenario.opening_state(&o.id))).sum::<f64>()
        + proposal.inlet_louvers.iter().map(|o| network::effective_area(o, 1.0)).sum::<f64>();
    let throats: f64 = proposal.groups.iter().filter_map(|g| catalog.turbine(&g.model_id).map(|m| g.quantity as f64 * m.throat_cd * m.throat_area())).sum();
    let ratio = if throats > 0.0 { inlets / throats } else { 0.0 };
    let sufficient = ratio >= INLET_RATIO - 0.05;
    InletCheck {
        inlet_area_m2: inlets,
        throat_area_m2: throats,
        ratio,
        pass_through: pass_through(inlets, throats),
        louver_area_m2: proposal.inlet_louvers.iter().map(|o| o.width_m * o.height_m).sum::<f64>(),
        sufficient,
        status: inlet_status(&proposal.inlet_louvers, sufficient),
    }
}

#[allow(clippy::too_many_arguments)]
fn assemble(ctx: &Context, catalog: &Catalog, design: &Scenario, turbine: &TurbineModel, n: u32, with_louvers: bool, id: &str, reason: Message) -> Alternative {
    let louvers = if with_louvers { ctx.louvers(design, turbine, n) } else { vec![] };
    let positions = ctx.ridge(turbine, n);
    let turbines = [InstalledTurbine { model: turbine.clone(), quantity: n, neck_height_m: NECK_M, positions: positions.clone() }];
    let mut notices: Vec<Message> = vec![];
    let mut results = vec![];
    for s in ctx.scenarios {
        let r = ctx.simulate(s, &turbines, &louvers);
        if s.id == design.id {
            notices.extend(r.notices.iter().cloned());
        }
        results.push(summarize(&r, s, ctx.target));
    }
    let meets_design = results.iter().find(|r| r.scenario_id == design.id).map_or(false, |r| r.meets_target);
    let calms: Vec<&ScenarioSummary> = results.iter().filter(|r| r.kind == ScenarioKind::Calm).collect();
    let meets_calm = !calms.is_empty() && calms.iter().all(|r| r.meets_target);

    let louver_effective: f64 = louvers.iter().map(|o| network::effective_area(o, 1.0)).sum();
    let inlet_area = ctx.inlet_area(design) + louver_effective;
    let throat_area = n as f64 * turbine.throat_cd * turbine.throat_area();
    let ratio = if throat_area > 0.0 { inlet_area / throat_area } else { f64::INFINITY };
    let pass = pass_through(inlet_area, throat_area);
    let louver_area: f64 = louvers.iter().map(|o| o.width_m * o.height_m).sum();
    let sufficient = ratio >= INLET_RATIO - 0.05;
    let status = inlet_status(&louvers, sufficient);

    let base = catalog.base_for(ctx.model.roof.material, turbine.throat_cm);
    let cost = match (turbine.price, base.and_then(|b| b.price)) {
        (Some(pt), Some(pb)) => Some(n as f64 * (pt + pb)),
        _ => None,
    };
    if base.is_none() {
        notices.push(Message::new(keys::RECOMMEND_NOTICE_NO_BASE_FOR_ROOF));
    }
    message::sort_dedup(&mut notices);

    Alternative {
        id: id.to_string(),
        model_id: turbine.id.clone(),
        model_name: turbine.name.clone(),
        nominal_diameter_in: turbine.nominal_diameter_in,
        quantity: n,
        reason,
        proposal: Proposal {
            groups: vec![TurbineGroup {
                model_id: turbine.id.clone(),
                quantity: n,
                neck_height_m: NECK_M,
                strategy: LayoutStrategy::Ridge,
                positions,
                base_id: base.map(|b| b.id.clone()),
            }],
            inlet_louvers: louvers,
            ..Default::default()
        },
        results,
        meets_design,
        meets_calm,
        inlets: InletCheck { inlet_area_m2: inlet_area, throat_area_m2: throat_area, ratio, pass_through: pass, louver_area_m2: louver_area, sufficient, status },
        base_name: base.map(|b| b.name.clone()),
        base_note: base.map(|b| b.note.clone()).filter(|n| !n.is_empty()),
        cost,
        notices,
    }
}

pub fn recommend(model: &BuildingModel, site: Site, loads: &InternalLoads, scenarios: &[Scenario], catalog: &Catalog, target_ach: f64) -> Recommendation {
    let volume = model.occupied_volume();
    let mut notes = vec![];
    let roof_absorptance = design_scenario(scenarios).and_then(|s| super::roof::calibrate(model, site, loads, s)).map(|c| c.absorptance);
    let ctx = Context { model, site, loads, scenarios, target: target_ach, roof_absorptance };
    let current: Vec<ScenarioSummary> = scenarios.iter().map(|s| summarize(&ctx.simulate(s, &[], &[]), s, target_ach)).collect();
    let Some(design) = design_scenario(scenarios) else {
        return Recommendation {
            target_ach,
            volume_m3: volume,
            required_flow_m3h: volume * target_ach,
            design_scenario_id: String::new(),
            current,
            alternatives: vec![],
            notes: vec![Message::new(keys::RECOMMEND_NOTE_NO_SCENARIOS)],
        };
    };

    let mut models: Vec<&TurbineModel> = catalog.turbines.iter().filter(|t| t.active).collect();
    models.sort_by(|a, b| b.throat_cm.total_cmp(&a.throat_cm));
    let ceiling = &model.roof.ceiling;
    if ceiling.exists && ceiling.connection == CeilingConnection::None {
        notes.push(Message::new(keys::RECOMMEND_NOTE_CEILING_SEALED));
    }
    if current.iter().find(|r| r.scenario_id == design.id).map_or(false, |r| r.meets_target) {
        notes.push(Message::new(keys::RECOMMEND_NOTE_ALREADY_MEETS_TARGET));
    }

    let alternative_id = |index: usize| format!("alt-{}", (b'a' + index as u8) as char);
    let mut alternatives = vec![];
    for (i, turbine) in models.iter().enumerate() {
        let cap = layout::roof_capacity(model, turbine.throat_cm);
        let without = ctx.minimum_quantity(design, turbine, false, cap);
        let with = ctx.minimum_quantity(design, turbine, true, cap);
        // Louvers are preferred when they save turbines or are the only way to comply.
        let (n, with_louvers, meets) = match (without, with) {
            (Some(a), Some(b)) if b < a => (b, true, true),
            (Some(a), _) => (a, false, true),
            (None, Some(b)) => (b, true, true),
            (None, None) => (cap, true, false),
        };
        let reason = if meets {
            match (without, with_louvers) {
                (Some(a), true) => Message::new(keys::RECOMMEND_REASON_MINIMUM_WITH_LOUVERS).with("diameter", turbine.nominal_diameter_in).with("target", target_ach).with("withoutLouvers", a),
                (None, true) => Message::new(keys::RECOMMEND_REASON_MINIMUM_LOUVERS_REQUIRED).with("diameter", turbine.nominal_diameter_in).with("target", target_ach),
                _ => Message::new(keys::RECOMMEND_REASON_MINIMUM).with("diameter", turbine.nominal_diameter_in).with("target", target_ach),
            }
        } else {
            Message::new(keys::RECOMMEND_REASON_TARGET_NOT_REACHED).with("maxUnits", cap).with("target", target_ach)
        };
        alternatives.push(assemble(&ctx, catalog, design, turbine, n, with_louvers, &alternative_id(i), reason));
    }

    // Alternative that also complies without wind, with the largest model.
    if let (Some(turbine), Some(calm)) = (models.first(), scenarios.iter().find(|s| s.kind == ScenarioKind::Calm)) {
        let cap = layout::roof_capacity(model, turbine.throat_cm);
        let already = alternatives.first().map_or(0, |a: &Alternative| a.proposal.total_turbines());
        if let Some(n) = ctx.minimum_quantity(calm, turbine, true, cap) {
            if n > already {
                let id = alternative_id(alternatives.len());
                alternatives.push(assemble(&ctx, catalog, design, turbine, n, true, &id, Message::new(keys::RECOMMEND_REASON_CALM).with("target", target_ach)));
            }
        } else {
            notes.push(Message::new(keys::RECOMMEND_NOTE_CALM_NOT_REACHABLE).with("target", target_ach));
        }
    }
    if alternatives.iter().any(|a| !a.meets_design) {
        notes.push(Message::new(keys::RECOMMEND_NOTE_SUPPLY_FANS_CAN_COMPENSATE).with("target", target_ach));
    }
    if alternatives.iter().any(|a| a.cost.is_none()) {
        notes.push(Message::new(keys::RECOMMEND_NOTE_PRICES_MISSING));
    }
    if models.iter().any(|m| m.curve_provisional) {
        notes.push(Message::new(keys::RECOMMEND_NOTE_CURVES_PROVISIONAL));
    }

    Recommendation { target_ach, volume_m3: volume, required_flow_m3h: volume * target_ach, design_scenario_id: design.id.clone(), current, alternatives, notes }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::building::tests::sample_warehouse;
    use crate::domain::building::{Ceiling, RoofMaterial};
    use crate::domain::project::tests::test_scenario;
    use crate::domain::settings::Locale;
    use crate::engine::network::tests::site;

    fn scenarios(mean_wind: f64) -> Vec<Scenario> {
        let mut calm = test_scenario(0.0, 28.0, 750.0);
        calm.id = "calm".into();
        calm.kind = ScenarioKind::Calm;
        let mut mean = test_scenario(mean_wind, 28.0, 750.0);
        mean.id = "mean-wind".into();
        mean.kind = ScenarioKind::MeanWind;
        mean.is_design = true;
        let mut high = test_scenario(mean_wind * 1.8, 28.0, 750.0);
        high.id = "high-wind".into();
        high.kind = ScenarioKind::HighWind;
        let mut v = vec![calm, mean, high];
        // The gate stays almost closed: it is the problem to be solved.
        for s in &mut v {
            s.opening_states.insert("P1".into(), 0.05);
            s.opening_states.insert("V1".into(), 0.5);
            s.opening_states.insert("V2".into(), 0.5);
        }
        v
    }

    #[test]
    fn pass_through_of_orifices_in_series() {
        assert!((pass_through(1.0, 1.0) - 0.707).abs() < 0.001);
        assert!((pass_through(2.0, 1.0) - 0.894).abs() < 0.001);
        assert_eq!(pass_through(0.0, 1.0), 0.0);
    }

    #[test]
    fn more_wind_needs_fewer_turbines() {
        let m = sample_warehouse();
        let cat = Catalog::initial(Locale::En);
        let loads = InternalLoads::default();
        let count = |wind: f64| {
            let r = recommend(&m, site(), &loads, &scenarios(wind), &cat, 6.0);
            let a = r.alternatives.iter().find(|a| a.id == "alt-a").unwrap().clone();
            assert!(a.meets_design, "wind {wind}: {:?}", a.reason);
            a.proposal.total_turbines()
        };
        let (breeze, strong) = (count(12.0), count(25.0));
        assert!(strong < breeze, "with 25 km/h: {strong}; with 12 km/h: {breeze}");
        assert!(strong >= 4 && breeze <= 60, "{strong} {breeze}");
    }

    #[test]
    fn alternatives_are_complete_and_add_louvers_when_inlets_are_short() {
        let m = sample_warehouse();
        let cat = Catalog::initial(Locale::En);
        let r = recommend(&m, site(), &InternalLoads::default(), &scenarios(15.0), &cat, 6.0);
        assert!((r.required_flow_m3h - 25200.0).abs() < 1e-6);
        assert!(r.alternatives.len() >= 2);
        let a = &r.alternatives[0];
        let b = &r.alternatives[1];
        assert!(a.nominal_diameter_in == 31.0 && b.nominal_diameter_in == 24.0);
        assert_eq!((a.id.as_str(), a.model_id.as_str(), b.id.as_str(), b.model_id.as_str()), ("alt-a", "turbine-31", "alt-b", "turbine-24"));
        // The smaller model needs at least as many units as the large one.
        assert!(b.proposal.total_turbines() >= a.proposal.total_turbines());
        for alt in &r.alternatives {
            assert_eq!(alt.results.len(), 3);
            assert_eq!(alt.proposal.groups[0].positions.len() as u32, alt.proposal.total_turbines());
            assert_eq!(alt.quantity, alt.proposal.total_turbines());
            assert_eq!(alt.base_name.as_deref(), Some("Base for corrugated fiber-cement sheets"));
            assert!(alt.cost.is_none());
            // Generated proposals carry no display text: the UI composes the title.
            assert!(alt.proposal.title.is_empty() && alt.proposal.inlet_louvers.iter().all(|l| l.note.is_empty()));
        }
        // With the gate almost closed the inlets fall short: it must propose louvers.
        assert!(a.inlets.louver_area_m2 > 0.0, "{:?}", a.inlets);
        assert!(a.inlets.ratio >= 1.9);
        assert_eq!(a.inlets.status, InletStatus::LouversAdded);
        assert!(r.notes.iter().any(|n| n.key == keys::RECOMMEND_NOTE_CURVES_PROVISIONAL));
        assert!(r.notes.iter().any(|n| n.key == keys::RECOMMEND_NOTE_PRICES_MISSING));
        assert_eq!(r.design_scenario_id, "mean-wind");
    }

    #[test]
    fn reasons_are_messages_with_raw_parameters() {
        let m = sample_warehouse();
        let cat = Catalog::initial(Locale::En);
        let r = recommend(&m, site(), &InternalLoads::default(), &scenarios(15.0), &cat, 6.0);
        let a = &r.alternatives[0];
        // Louvers were chosen: either they save units or nothing complies without them.
        assert!([keys::RECOMMEND_REASON_MINIMUM_WITH_LOUVERS, keys::RECOMMEND_REASON_MINIMUM_LOUVERS_REQUIRED].contains(&a.reason.key.as_str()), "{:?}", a.reason);
        assert_eq!(a.reason.params["diameter"], 31.0);
        assert_eq!(a.reason.params["target"], 6.0);
        if a.reason.key == keys::RECOMMEND_REASON_MINIMUM_WITH_LOUVERS {
            assert!(a.reason.params["withoutLouvers"].as_u64().unwrap() > a.quantity as u64);
        }
        // The engine's notices of the design scenario come along, already structured.
        assert!(a.notices.iter().any(|n| n.key == keys::ENGINE_CURVE_PROVISIONAL && n.params["name"] == a.model_name.as_str()));
        if let Some(calm) = r.alternatives.iter().find(|x| x.reason.key == keys::RECOMMEND_REASON_CALM) {
            assert!(calm.meets_calm && calm.quantity > a.quantity);
            assert_eq!(calm.reason.params["target"], 6.0);
        }

        // An unreachable target says how many units fit.
        let impossible = recommend(&m, site(), &InternalLoads::default(), &scenarios(2.0), &cat, 400.0);
        let x = &impossible.alternatives[0];
        assert_eq!(x.reason.key, keys::RECOMMEND_REASON_TARGET_NOT_REACHED);
        assert_eq!(x.reason.params["maxUnits"], layout::roof_capacity(&m, 50.0));
        assert!(!x.meets_design && x.quantity == layout::roof_capacity(&m, 50.0));
        // ...and points to the supply fans to make up the rest.
        let compensate = impossible.notes.iter().find(|n| n.key == keys::RECOMMEND_NOTE_SUPPLY_FANS_CAN_COMPENSATE).expect("supply fans note");
        assert_eq!(compensate.params["target"], 400.0);
        assert!(!r.notes.iter().any(|n| n.key == keys::RECOMMEND_NOTE_SUPPLY_FANS_CAN_COMPENSATE));

        // Wide-open building: the current openings already comply and no louvers are needed.
        let mut open = scenarios(25.0);
        for s in &mut open {
            s.opening_states.clear();
        }
        let easy = recommend(&m, site(), &InternalLoads::default(), &open, &cat, 2.0);
        assert!(easy.notes.iter().any(|n| n.key == keys::RECOMMEND_NOTE_ALREADY_MEETS_TARGET));
        let e = &easy.alternatives[0];
        assert_eq!(e.reason.key, keys::RECOMMEND_REASON_MINIMUM);
        assert_eq!(e.inlets.status, InletStatus::Sufficient);
        assert!(e.proposal.inlet_louvers.is_empty() && e.inlets.sufficient);

        let json = serde_json::to_value(&r).unwrap();
        assert_eq!(json["alternatives"][0]["inlets"]["status"], "louvers_added");
        assert!(json["alternatives"][0]["reason"]["key"].as_str().unwrap().starts_with("recommend.reason."));
        assert!(json["alternatives"][0]["nominalDiameterIn"].is_number() && json["alternatives"][0]["inlets"]["passThrough"].is_number());
        assert!(json["current"][0]["meetsTarget"].is_boolean() && json["requiredFlowM3h"].is_number());
        assert_eq!(json["current"][1]["kind"], "mean_wind");
        assert_eq!(serde_json::from_value::<Recommendation>(json).unwrap(), r);
    }

    #[test]
    fn notes_flag_a_sealed_ceiling_and_a_roof_without_base() {
        let mut m = sample_warehouse();
        m.roof.ceiling = Ceiling { exists: true, height_m: 5.0, connection: CeilingConnection::None, grille_area_m2: 0.0, grilles: vec![] };
        let mut cat = Catalog::initial(Locale::En);
        cat.bases.retain(|b| !b.roof_materials.contains(&RoofMaterial::FiberCement));
        let r = recommend(&m, site(), &InternalLoads::default(), &scenarios(15.0), &cat, 6.0);
        assert!(r.notes.iter().any(|n| n.key == keys::RECOMMEND_NOTE_CEILING_SEALED));
        let a = &r.alternatives[0];
        assert!(a.base_name.is_none() && a.proposal.groups[0].base_id.is_none());
        assert!(a.notices.iter().any(|n| n.key == keys::RECOMMEND_NOTICE_NO_BASE_FOR_ROOF));
        assert!(a.notices.iter().any(|n| n.key == keys::ENGINE_CEILING_SEALED));
    }

    #[test]
    fn the_report_inlet_check_matches_the_alternative() {
        let m = sample_warehouse();
        let cat = Catalog::initial(Locale::En);
        let sc = scenarios(15.0);
        let r = recommend(&m, site(), &InternalLoads::default(), &sc, &cat, 6.0);
        let a = &r.alternatives[0];
        let check = inlet_check(&m, &sc[1], &a.proposal, &cat);
        assert_eq!(check, a.inlets);
        // A proposal whose model left the catalog has no throats to compare with.
        let mut orphan = a.proposal.clone();
        orphan.groups[0].model_id = "gone".into();
        orphan.inlet_louvers.clear();
        let check = inlet_check(&m, &sc[1], &orphan, &cat);
        assert_eq!((check.throat_area_m2, check.ratio, check.pass_through), (0.0, 0.0, 1.0));
        assert_eq!((check.sufficient, check.status), (false, InletStatus::Restrictive));
    }

    #[test]
    fn louvers_dodge_doors_and_party_walls() {
        let mut m = sample_warehouse();
        m.walls.b.party_wall = true;
        let louvers = louvers_for(&m, 4.0);
        let area: f64 = louvers.iter().map(|r| r.width_m * r.height_m).sum();
        assert!((area * OPENING_CD * LOUVER_FREE_AREA - 4.0).abs() < 0.05, "{area}");
        assert!(louvers.iter().all(|r| r.wall != WallId::B));
        // The gate P1 takes 13 to 17 m of wall A: no louver steps on it.
        for r in louvers.iter().filter(|r| r.wall == WallId::A) {
            let (start, end) = (r.position_m - r.width_m / 2.0, r.position_m + r.width_m / 2.0);
            assert!(end <= 13.0 || start >= 17.0, "{start} to {end}");
        }
        // The high windows of wall C are not in the way: a single stretch is left.
        assert_eq!(louvers.iter().filter(|r| r.wall == WallId::C).count(), 1);
        for r in &louvers {
            assert!(r.position_m - r.width_m / 2.0 >= 0.0 && r.position_m + r.width_m / 2.0 <= m.wall_length(r.wall));
        }
        assert!(louvers.iter().all(|r| r.kind == OpeningKind::Louver && r.note.is_empty()));
        assert!(louvers_for(&m, 0.0).is_empty());
    }

    #[test]
    fn without_scenarios_it_does_not_recommend() {
        let m = sample_warehouse();
        let r = recommend(&m, site(), &InternalLoads::default(), &[], &Catalog::initial(Locale::En), 6.0);
        assert!(r.alternatives.is_empty());
        assert_eq!(r.notes, vec![Message::new(keys::RECOMMEND_NOTE_NO_SCENARIOS)]);
        assert!(r.design_scenario_id.is_empty());
    }
}
