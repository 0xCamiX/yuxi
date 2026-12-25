//! Air balance of a building in one scenario: how much air has to be renewed,
//! what comes in and goes out, and how to get what is missing.
//!
//! The advice follows the order an advisor follows on site: first the openings
//! the building has, opened all the way, then more of them in the free walls,
//! and only then fans that blow air in: the less a building depends on them,
//! the less electricity it uses. Before all that comes what the powered fans
//! already on site do: the ones that take air out ask for more of it to come in,
//! so stopping them or turning them around may be enough. Some are too closed to do without, and those
//! are told how much air has to be blown in, on top of what they already plan.

use super::network::{self, effective_area, InstalledTurbine, PathKind, SimInput, SimResult, Site, SUPPLY_FAN_PRESSURE_LIMIT_PA};
use super::recommend::louvers_for;
use super::supply::{self, FanSpec};
use crate::domain::building::{BuildingModel, ExistingVentKind, ExistingVentilation, Opening, SupplyFan, WallId};
use crate::domain::catalog::FanModel;
use crate::domain::project::{change_installed_fans, InstalledFanChange, InstalledFanUse, InternalLoads, Scenario};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

/// Share of the needed flow that may still come in backwards through the extractors.
const REVERSED_TOLERANCE: f64 = 0.01;

/// What a scenario moves, element by element, against what the target needs.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AirFlows {
    pub scenario_id: String,
    /// Air of the occupied space: what one air change renews.
    pub volume_m3: f64,
    pub target_ach: f64,
    /// Volume times target: what has to come in every hour.
    pub required_flow_m3h: f64,
    /// What comes in and counts as renewed air.
    pub fresh_air_m3h: f64,
    pub ach: f64,
    /// What is left to reach the target; 0 when it is met.
    pub missing_flow_m3h: f64,
    pub openings_in_m3h: f64,
    pub openings_out_m3h: f64,
    /// Blown in by fans, installed or proposed.
    pub supply_in_m3h: f64,
    /// Taken out by powered fans.
    pub exhaust_out_m3h: f64,
    /// Taken out by wind turbines, installed or proposed.
    pub extractors_out_m3h: f64,
    /// Comes in through wind turbines working backwards: it does not count.
    pub extractors_in_m3h: f64,
}

impl AirFlows {
    pub fn of(result: &SimResult, target_ach: f64) -> Self {
        let required = result.volume_m3 * target_ach;
        let mut flows = AirFlows {
            scenario_id: result.scenario_id.clone(),
            volume_m3: result.volume_m3,
            target_ach,
            required_flow_m3h: required,
            fresh_air_m3h: result.fresh_air_m3h,
            ach: result.ach,
            missing_flow_m3h: if result.ach >= target_ach - 1e-9 { 0.0 } else { required - result.fresh_air_m3h },
            openings_in_m3h: 0.0,
            openings_out_m3h: 0.0,
            supply_in_m3h: 0.0,
            exhaust_out_m3h: 0.0,
            extractors_out_m3h: 0.0,
            extractors_in_m3h: result.reversed_m3h,
        };
        for p in &result.paths {
            match (p.kind, p.existing_kind) {
                // Between the room and the attic: nothing comes in or goes out.
                (PathKind::Ceiling, _) => {}
                (PathKind::Turbine, _) | (_, Some(ExistingVentKind::WindTurbine)) => flows.extractors_out_m3h += p.outflow_m3h,
                (PathKind::SupplyFan, _) | (_, Some(ExistingVentKind::SupplyFan)) => flows.supply_in_m3h += p.inflow_m3h,
                (_, Some(ExistingVentKind::ExhaustFan)) => flows.exhaust_out_m3h += p.outflow_m3h,
                _ => {
                    flows.openings_in_m3h += p.inflow_m3h;
                    flows.openings_out_m3h += p.outflow_m3h;
                }
            }
        }
        flows
    }

    /// Renewed air that no powered fan moves. What the fans blow in leaves
    /// through the openings and the wind turbines, and what they take out comes
    /// in through the openings: that is their air, not the wind's.
    pub fn natural_flow_m3h(&self) -> f64 {
        (self.fresh_air_m3h - self.supply_in_m3h.max(self.exhaust_out_m3h)).max(0.0)
    }

    /// The target is reached and the extractors take air out, as they should.
    pub fn balanced(&self) -> bool {
        self.missing_flow_m3h <= 0.0 && self.extractors_in_m3h <= REVERSED_TOLERANCE * self.required_flow_m3h
    }
}

/// What to do first about the air that is missing.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AirAction {
    /// Enough comes in and every extractor takes air out.
    None,
    /// Opening more of the walls is enough.
    Open,
    /// Air has to be blown in, or more of it than the proposal does.
    Supply,
}

/// The building with its walls opened further.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OpeningPlan {
    /// Openings of the building that are not used fully open in the scenario.
    pub open_fully: Vec<String>,
    /// Louvers to add when opening those is not enough, ready for the proposal.
    pub louvers: Vec<Opening>,
    pub louver_area_m2: f64,
    /// Air changes once it is done.
    pub ach: f64,
    pub meets: bool,
}

/// The building with more air blown in.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SupplyPlan {
    /// What the proposal already blows in.
    pub proposed_flow_m3h: f64,
    /// Least flow to add.
    pub missing_flow_m3h: f64,
    /// Units that give it, over free stretches of the walls, ready for the proposal.
    pub fans: Vec<SupplyFan>,
    /// Catalog name of the unit; `None` for one without a model.
    pub unit_name: Option<String>,
    pub unit_flow_m3h: f64,
    pub ach: f64,
    pub meets: bool,
    /// The air would not find enough ways out: the fans would work against
    /// more pressure than an axial fan can take.
    pub needs_outlets: bool,
}

/// The building with some of its installed fans working another way.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InstalledFansPlan {
    /// Ready for the proposal.
    pub changes: Vec<InstalledFanChange>,
    /// What comes in and counts as renewed air once it is done.
    pub fresh_air_m3h: f64,
    pub ach: f64,
    pub missing_flow_m3h: f64,
    pub extractors_in_m3h: f64,
    pub meets: bool,
    /// The air blown in would not find enough ways out.
    pub needs_outlets: bool,
}

/// What to do with the powered fans already on site.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InstalledFansAdvice {
    /// Units it is about, and what they move all together.
    pub units: u32,
    pub flow_m3h: f64,
    pub recommended: InstalledFanUse,
    pub suspend: InstalledFansPlan,
    /// Turning around the ones in the walls that take air out, with those on
    /// the roof off. `None` when nothing is missing or none can be turned around.
    pub reverse: Option<InstalledFansPlan>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AirAdvice {
    pub action: AirAction,
    /// `None` when changing the fans on site brings nothing.
    pub installed: Option<InstalledFansAdvice>,
    /// `None` when nothing is missing.
    pub open: Option<OpeningPlan>,
    pub supply: Option<SupplyPlan>,
    /// For a proposal that blows air in: the building opened up instead, without those fans.
    pub without_fans: Option<OpeningPlan>,
    /// However much the walls open, the target is out of reach without blowing air in.
    pub fans_needed: bool,
}

/// A building with a proposal, in the scenario it is sized with.
pub struct AdviceInput<'a> {
    pub model: &'a BuildingModel,
    pub site: Site,
    pub scenario: &'a Scenario,
    pub loads: &'a InternalLoads,
    pub target_ach: f64,
    pub turbines: &'a [InstalledTurbine],
    pub louvers: &'a [Opening],
    pub supply_fans: &'a [SupplyFan],
    /// Catalog models of those fans and of `unit`.
    pub fan_models: &'a [FanModel],
    pub roof_absorptance: Option<f64>,
    /// The fan to add when air has to be blown in.
    pub unit: &'a FanSpec,
    /// Walls from the one the wind blows on most to the most sheltered.
    pub wind_order: &'a [WallId],
}

impl AdviceInput<'_> {
    fn run(&self, scenario: &Scenario, more_louvers: &[Opening], more_fans: &[SupplyFan]) -> SimResult {
        let louvers = [self.louvers, more_louvers].concat();
        let fans = [self.supply_fans, more_fans].concat();
        network::simulate(&SimInput {
            model: self.model,
            site: self.site,
            scenario,
            loads: self.loads,
            turbines: self.turbines,
            extra_louvers: &louvers,
            supply_fans: &fans,
            fan_models: self.fan_models,
            roof_absorptance: self.roof_absorptance,
        })
    }

    fn balanced(&self, result: &SimResult) -> bool {
        AirFlows::of(result, self.target_ach).balanced()
    }

    /// The installed fans `which` picks, among those that move air today.
    fn working_fans(&self, which: impl Fn(ExistingVentKind) -> bool) -> Vec<&ExistingVentilation> {
        let m = self.model;
        m.existing_ventilation
            .iter()
            .filter(|v| matches!(v.kind, ExistingVentKind::ExhaustFan | ExistingVentKind::SupplyFan) && which(v.kind))
            .filter(|v| v.quantity > 0 && v.flow_m3h.is_some_and(|q| q > 0.0) && !v.wall.is_some_and(|w| !v.on_roof && m.walls.get(w).party_wall))
            .collect()
    }

    /// What the building does with `fans` stopped, or turned around where they can be.
    fn installed_plan(&self, fans: &[&ExistingVentilation], wanted: InstalledFanUse) -> InstalledFansPlan {
        let change = |fan: &&ExistingVentilation| {
            let turned = InstalledFanChange { id: fan.id.clone(), use_as: wanted };
            if turned.applies_to(fan) { turned } else { InstalledFanChange { use_as: InstalledFanUse::Suspended, ..turned } }
        };
        let changes: Vec<InstalledFanChange> = fans.iter().map(change).collect();
        let building = change_installed_fans(self.model, &changes);
        let result = AdviceInput { model: &building, ..*self }.run(self.scenario, &[], &[]);
        let flows = AirFlows::of(&result, self.target_ach);
        InstalledFansPlan {
            fresh_air_m3h: flows.fresh_air_m3h,
            ach: flows.ach,
            missing_flow_m3h: flows.missing_flow_m3h,
            extractors_in_m3h: flows.extractors_in_m3h,
            meets: flows.balanced(),
            needs_outlets: flows.supply_in_m3h > 0.0 && result.indoor_pressure_pa > SUPPLY_FAN_PRESSURE_LIMIT_PA,
            changes,
        }
    }

    /// What to do with the powered fans on site, before buying anything.
    ///
    /// With the target met, stopping the ones that are not needed saves their
    /// electricity. With air missing or coming in through the extractors, the
    /// ones that take air out are stopped if that is enough, as it spends
    /// nothing, and turned around if not.
    fn installed_advice(&self, today: &AirFlows) -> Option<InstalledFansAdvice> {
        let advice = |fans: &[&ExistingVentilation], recommended: InstalledFanUse, suspend: InstalledFansPlan, reverse: Option<InstalledFansPlan>| InstalledFansAdvice {
            units: fans.iter().map(|v| v.quantity).sum(),
            flow_m3h: fans.iter().map(|v| v.quantity as f64 * v.flow_m3h.unwrap_or(0.0)).sum(),
            recommended,
            suspend,
            reverse,
        };
        let exhaust = self.working_fans(|k| k == ExistingVentKind::ExhaustFan);
        if today.balanced() {
            let all = self.working_fans(|_| true);
            return [all, exhaust].into_iter().filter(|fans| !fans.is_empty()).find_map(|fans| {
                let plan = self.installed_plan(&fans, InstalledFanUse::Suspended);
                plan.meets.then(|| advice(&fans, InstalledFanUse::Suspended, plan, None))
            });
        }
        if exhaust.is_empty() {
            return None;
        }
        let suspend = self.installed_plan(&exhaust, InstalledFanUse::Suspended);
        let turns = exhaust.iter().any(|v| InstalledFanChange { id: v.id.clone(), use_as: InstalledFanUse::BlowsIn }.applies_to(v));
        let reverse = turns.then(|| self.installed_plan(&exhaust, InstalledFanUse::BlowsIn));
        // What is left to solve: the air that is missing and the one that comes in where it should go out.
        let pending = |missing: f64, backwards: f64| missing + backwards;
        let left = |plan: &InstalledFansPlan| pending(plan.missing_flow_m3h, plan.extractors_in_m3h);
        let better = reverse.as_ref().filter(|r| !suspend.meets && (r.meets || left(r) < left(&suspend)));
        let (recommended, best) = match better {
            Some(r) => (InstalledFanUse::BlowsIn, r),
            None => (InstalledFanUse::Suspended, &suspend),
        };
        let helps = best.meets || left(best) < 0.99 * pending(today.missing_flow_m3h, today.extractors_in_m3h);
        helps.then(|| advice(&exhaust, recommended, suspend.clone(), reverse.clone()))
    }

    /// Everything the proposal puts in the walls, as the openings it takes.
    fn taken(&self) -> Vec<Opening> {
        self.louvers.iter().cloned().chain(self.supply_fans.iter().map(SupplyFan::footprint)).collect()
    }

    fn opening_plan(&self) -> OpeningPlan {
        let m = self.model;
        let open_fully: Vec<String> =
            m.openings.iter().filter(|o| !m.walls.get(o.wall).party_wall && self.scenario.opening_state(&o.id) < 0.995 && effective_area(o, 1.0) > 0.0).map(|o| o.id.clone()).collect();
        let mut open = self.scenario.clone();
        open.opening_states.clear();
        let plan = |louvers: Vec<Opening>, result: &SimResult| OpeningPlan {
            open_fully: open_fully.clone(),
            louver_area_m2: louvers.iter().map(|l| l.width_m * l.height_m).sum(),
            ach: result.ach,
            meets: self.balanced(result),
            louvers,
        };
        let as_they_are = self.run(&open, &[], &[]);
        if self.balanced(&as_they_are) {
            return plan(vec![], &as_they_are);
        }
        // The free stretches of the walls, clear of what the proposal and the installed fans take.
        let mut busy = m.clone();
        busy.openings.extend(self.taken());
        busy.openings.extend(supply::installed_footprints(m));
        let ids: HashSet<&str> = m.openings.iter().chain(self.louvers).map(|o| o.id.as_str()).collect();
        let louvers_of = |area: f64| -> Vec<Opening> {
            let mut free = (1..).map(|k| format!("L{k}")).filter(|id| !ids.contains(id.as_str()));
            louvers_for(&busy, area).into_iter().map(|l| Opening { id: free.next().unwrap_or_default(), ..l }).collect()
        };
        let all = louvers_of(f64::MAX);
        let most: f64 = all.iter().map(|l| effective_area(l, 1.0)).sum();
        let widest = self.run(&open, &all, &[]);
        if all.is_empty() || !self.balanced(&widest) {
            return plan(all, &widest);
        }
        // The more the walls open, the more comes in: bisection on the area.
        let (mut lo, mut hi) = (0.0, most);
        let mut best = (all, widest);
        for _ in 0..9 {
            let mid = 0.5 * (lo + hi);
            let louvers = louvers_of(mid);
            let result = self.run(&open, &louvers, &[]);
            if self.balanced(&result) {
                hi = mid;
                best = (louvers, result);
            } else {
                lo = mid;
            }
        }
        plan(best.0, &best.1)
    }

    fn supply_plan(&self, today: &AirFlows) -> SupplyPlan {
        // Blown in at the rated flow by one fan of any size: the least that is missing.
        let wall = WallId::ALL.into_iter().find(|w| !self.model.walls.get(*w).party_wall);
        let with_flow = |flow: f64| {
            let fan = wall.map(|wall| SupplyFan { id: String::new(), wall, position_m: self.model.wall_length(wall) / 2.0, height_m: supply::DEFAULT_HEIGHT_M, diameter_cm: 0.0, flow_m3h: flow, price: None, labor_price: None, model_id: None });
            self.run(self.scenario, &[], fan.as_slice())
        };
        // With all of it blown in and what the powered fans take on top, nothing is left to ask of the extractors.
        let mut hi = today.required_flow_m3h + today.exhaust_out_m3h;
        let mut lo = 0.0;
        let reachable = wall.is_some() && self.balanced(&with_flow(hi));
        if reachable {
            while hi - lo > (0.002 * today.required_flow_m3h).max(1.0) {
                let mid = 0.5 * (lo + hi);
                if self.balanced(&with_flow(mid)) {
                    hi = mid;
                } else {
                    lo = mid;
                }
            }
        }

        let taken = self.taken();
        let sizing = supply::size(self.model, &taken, self.unit, self.wind_order, &self.scenario.id, self.target_ach, |fans| {
            let result = self.run(self.scenario, &[], fans);
            (result.ach, self.balanced(&result))
        });
        let after = self.run(self.scenario, &[], &sizing.fans);
        SupplyPlan {
            proposed_flow_m3h: self.supply_fans.iter().filter(|f| f.works_in(self.model)).map(|f| f.flow_m3h).sum(),
            missing_flow_m3h: if reachable { hi } else { today.missing_flow_m3h },
            unit_name: self.unit.model_id.as_ref().and_then(|id| self.fan_models.iter().find(|x| &x.id == id)).map(|x| x.name.clone()),
            unit_flow_m3h: self.unit.flow_m3h,
            ach: after.ach,
            meets: sizing.meets,
            needs_outlets: !sizing.fans.is_empty() && after.indoor_pressure_pa > SUPPLY_FAN_PRESSURE_LIMIT_PA,
            fans: sizing.fans,
        }
    }
}

/// What to do so that the proposal reaches the target with every extractor taking air out.
pub fn advise(input: &AdviceInput) -> AirAdvice {
    let today = AirFlows::of(&input.run(input.scenario, &[], &[]), input.target_ach);
    let blows_in = input.supply_fans.iter().any(|f| f.works_in(input.model));
    let without_fans = blows_in.then(|| AdviceInput { supply_fans: &[], ..*input }.opening_plan());
    let installed = input.installed_advice(&today);
    if today.balanced() {
        return AirAdvice { action: AirAction::None, installed, open: None, supply: None, fans_needed: without_fans.as_ref().is_some_and(|p| !p.meets), without_fans };
    }
    let open = input.opening_plan();
    AirAdvice {
        action: if open.meets { AirAction::Open } else { AirAction::Supply },
        installed,
        fans_needed: !without_fans.as_ref().unwrap_or(&open).meets,
        supply: Some(input.supply_plan(&today)),
        open: Some(open),
        without_fans,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::building::tests::sample_warehouse;
    use crate::domain::building::DataOrigin;
    use crate::domain::project::tests::test_scenario;
    use crate::engine::network::tests::{install, site};
    use crate::engine::supply::FanPlacement;

    const TARGET: f64 = 6.0;

    /// The 4,200 m³ warehouse with powered fans that take `exhaust` m³/h out, all in all.
    fn warehouse(exhaust: f64) -> BuildingModel {
        let mut m = sample_warehouse();
        if exhaust > 0.0 {
            m.existing_ventilation = vec![ExistingVentilation {
                id: "X1".into(), kind: ExistingVentKind::ExhaustFan, quantity: 2, description: String::new(), throat_cm: None, area_m2: None, flow_m3h: Some(exhaust / 2.0),
                wall: Some(WallId::B), spots: vec![], diameter_cm: Some(60.0), on_roof: false, roof_spots: vec![], confidence: 1.0, photos: vec![], origin: DataOrigin::Advisor,
            }];
        }
        m
    }

    /// Some wind, with every opening used at `state`.
    fn scenario(m: &BuildingModel, state: f64) -> Scenario {
        let mut sc = test_scenario(8.0, 28.0, 750.0);
        for o in &m.openings {
            sc.opening_states.insert(o.id.clone(), state);
        }
        sc
    }

    fn fan(id: &str, flow_m3h: f64) -> SupplyFan {
        SupplyFan { id: id.into(), wall: WallId::D, position_m: 3.0, height_m: 2.5, diameter_cm: 60.0, flow_m3h, price: None, labor_price: None, model_id: None }
    }

    struct Case {
        model: BuildingModel,
        scenario: Scenario,
        turbines: Vec<InstalledTurbine>,
        fans: Vec<SupplyFan>,
    }

    impl Case {
        fn with<T>(&self, f: impl Fn(&AdviceInput) -> T) -> T {
            let unit = FanSpec { diameter_cm: 60.0, flow_m3h: 8000.0, height_m: None, price: None, labor_price: None, model_id: None, placement: FanPlacement::Spread };
            f(&AdviceInput {
                model: &self.model, site: site(), scenario: &self.scenario, loads: &InternalLoads::default(), target_ach: TARGET, turbines: &self.turbines, louvers: &[],
                supply_fans: &self.fans, fan_models: &[], roof_absorptance: None, unit: &unit, wind_order: &WallId::ALL,
            })
        }
        fn flows(&self) -> AirFlows {
            self.with(|i| AirFlows::of(&i.run(i.scenario, &[], &[]), TARGET))
        }
        fn advice(&self) -> AirAdvice {
            self.with(advise)
        }
        /// The building once the fans of the advice are in.
        fn after_fans(&self, fans: &[SupplyFan]) -> AirFlows {
            self.with(|i| AirFlows::of(&i.run(i.scenario, &[], fans), TARGET))
        }
    }

    #[test]
    fn flows_say_what_has_to_be_renewed_and_where_the_air_goes() {
        let model = warehouse(20000.0);
        let case = Case { scenario: scenario(&model, 0.02), model, turbines: install("turbine-31", 10), fans: vec![fan("I1", 5000.0)] };
        let f = case.flows();
        assert_eq!((f.volume_m3, f.required_flow_m3h), (4200.0, 25200.0));
        assert!((f.supply_in_m3h - 5000.0).abs() < 1e-6 && (f.exhaust_out_m3h - 20000.0).abs() < 1.0);
        // The powered fans ask for more than comes in: the turbines let the rest in, and it does not count.
        assert!(f.extractors_in_m3h > 1000.0 && f.extractors_out_m3h < 1.0, "{f:?}");
        assert!((f.fresh_air_m3h - f.openings_in_m3h - f.supply_in_m3h).abs() < 1e-6);
        assert!((f.missing_flow_m3h - (f.required_flow_m3h - f.fresh_air_m3h)).abs() < 1e-6 && !f.balanced());
        // Whatever is renewed here, the powered fans move it.
        assert_eq!(f.natural_flow_m3h(), 0.0);
        let json = serde_json::to_value(&f).unwrap();
        assert!(json["requiredFlowM3h"].is_number() && json["extractorsInM3h"].is_number());
    }

    #[test]
    fn opening_the_walls_comes_first() {
        // Every opening nearly closed: used fully open they let in what is needed.
        let model = warehouse(0.0);
        let case = Case { scenario: scenario(&model, 0.02), model, turbines: install("turbine-31", 20), fans: vec![] };
        let advice = case.advice();
        let open = advice.open.as_ref().unwrap();
        assert_eq!(advice.action, AirAction::Open, "{advice:?}");
        assert!(open.meets && open.ach >= TARGET && open.louvers.is_empty());
        assert_eq!(open.open_fully, ["P1", "V1", "V2"]);
        // The other way is offered too, with what it takes.
        assert!(advice.supply.as_ref().unwrap().missing_flow_m3h > 0.0);
    }

    #[test]
    fn louvers_are_added_when_the_openings_are_too_few() {
        let mut model = warehouse(0.0);
        model.openings.retain(|o| o.id == "V1");
        let case = Case { scenario: scenario(&model, 1.0), model, turbines: install("turbine-31", 20), fans: vec![] };
        let advice = case.advice();
        let open = advice.open.as_ref().unwrap();
        assert_eq!((advice.action, open.meets, open.open_fully.len()), (AirAction::Open, true, 0), "{advice:?}");
        assert!(open.louver_area_m2 > 0.5 && open.louvers.iter().all(|l| l.id.starts_with('L')));
        // They are what is missing: with half of them the target is out of reach.
        let half: Vec<Opening> = open.louvers.iter().map(|l| Opening { width_m: l.width_m / 2.0, ..l.clone() }).collect();
        assert!(!case.with(|i| i.balanced(&i.run(i.scenario, &half, &[]))));
        assert!(case.with(|i| i.balanced(&i.run(i.scenario, &open.louvers, &[]))));
    }

    #[test]
    fn a_proposal_that_blows_air_in_is_told_how_much_more_it_needs() {
        let model = warehouse(20000.0);
        let case = Case { scenario: scenario(&model, 0.02), model, turbines: install("turbine-31", 10), fans: vec![fan("I1", 12000.0)] };
        assert!(case.flows().extractors_in_m3h > 0.0);
        let advice = case.advice();
        let supply = advice.supply.as_ref().unwrap();
        assert_eq!((supply.proposed_flow_m3h, supply.meets), (12000.0, true), "{advice:?}");
        // It is the second choice while opening the walls is enough, even without the fan it plans.
        assert!(advice.action == AirAction::Open && advice.without_fans.as_ref().unwrap().meets && !advice.fans_needed);
        // One fan of that flow is enough, and a little less is not.
        let just = case.after_fans(&[fan("I9", supply.missing_flow_m3h)]);
        assert!(just.balanced() && just.extractors_in_m3h <= 0.01 * just.required_flow_m3h, "{just:?}");
        assert!(!case.after_fans(&[fan("I9", supply.missing_flow_m3h * 0.95)]).balanced());
        // In units of 8,000 m³/h: the fewest that give it, with ids of their own.
        assert_eq!(supply.fans.len(), (supply.missing_flow_m3h / 8000.0).ceil() as usize);
        assert!(supply.fans.iter().all(|f| f.id != "I1"));
        let after = case.after_fans(&supply.fans);
        assert!(after.balanced() && (after.ach - supply.ach).abs() < 1e-9);
    }

    #[test]
    fn the_fans_on_site_are_stopped_or_turned_around_before_buying_more() {
        // Nearly closed, and two fans on site that take out more than comes in.
        let model = warehouse(30000.0);
        let case = Case { scenario: scenario(&model, 0.02), model, turbines: install("turbine-31", 10), fans: vec![] };
        assert!(case.flows().extractors_in_m3h > 1000.0);
        let advice = case.advice().installed.unwrap();
        let reverse = advice.reverse.as_ref().unwrap();
        assert_eq!((advice.units, advice.flow_m3h, advice.recommended), (2, 30000.0, InstalledFanUse::BlowsIn), "{advice:?}");
        assert_eq!(reverse.changes, [InstalledFanChange { id: "X1".into(), use_as: InstalledFanUse::BlowsIn }]);
        // Turned around they blow in what they took out; stopped, no air comes in backwards but too little is renewed.
        assert!(reverse.meets && reverse.fresh_air_m3h >= 30000.0 - 1.0 && reverse.extractors_in_m3h < 1.0);
        assert!(!advice.suspend.meets && advice.suspend.extractors_in_m3h < 1.0 && advice.suspend.missing_flow_m3h > 0.0);
        // Once it is done, as the plan said it would be, there is nothing left to say about them.
        let done = Case { model: change_installed_fans(&case.model, &reverse.changes).into_owned(), ..case };
        assert!((done.flows().ach - reverse.ach).abs() < 1e-9 && done.advice().installed.is_none());

        // With the walls open, the wind and the extractors are enough: the fans only spend electricity.
        let model = warehouse(4000.0);
        let open = Case { scenario: scenario(&model, 1.0), model, turbines: install("turbine-31", 20), fans: vec![] };
        let advice = open.advice();
        let installed = advice.installed.unwrap();
        assert_eq!((advice.action, installed.recommended, installed.suspend.meets, installed.reverse), (AirAction::None, InstalledFanUse::Suspended, true, None));

        // One on the roof is only stopped.
        let mut model = warehouse(30000.0);
        model.existing_ventilation[0].on_roof = true;
        let roof = Case { scenario: scenario(&model, 0.02), model, turbines: install("turbine-31", 10), fans: vec![] };
        let installed = roof.advice().installed.unwrap();
        assert_eq!((installed.recommended, installed.reverse), (InstalledFanUse::Suspended, None));
    }

    #[test]
    fn enough_air_needs_no_advice_and_a_closed_building_needs_fans() {
        let model = warehouse(0.0);
        let open = Case { scenario: scenario(&model, 1.0), model, turbines: install("turbine-31", 20), fans: vec![] };
        assert!(open.flows().balanced() && open.flows().natural_flow_m3h() == open.flows().fresh_air_m3h);
        assert_eq!(open.advice(), AirAdvice { action: AirAction::None, installed: None, open: None, supply: None, without_fans: None, fans_needed: false });
        // One narrow facade to the outside and the target far away: louvers do not reach, fans do.
        let mut model = warehouse(0.0);
        for id in [WallId::A, WallId::B, WallId::C] {
            model.walls.get_mut(id).party_wall = true;
        }
        model.openings.clear();
        let shut = Case { scenario: scenario(&model, 1.0), model, turbines: install("turbine-31", 3), fans: vec![] };
        let advice = shut.advice();
        assert_eq!((advice.action, advice.open.as_ref().unwrap().meets, advice.supply.as_ref().unwrap().meets), (AirAction::Supply, false, true), "{advice:?}");
        assert!(advice.fans_needed && advice.without_fans.is_none());
        // Three throats for all that air: the fans would push against too much pressure.
        assert!(advice.supply.as_ref().unwrap().needs_outlets);
        // Once the fans are in, nothing is missing and they are still what makes it work.
        let fed = Case { fans: advice.supply.unwrap().fans, ..shut };
        let advice = fed.advice();
        assert!(advice.action == AirAction::None && advice.fans_needed && !advice.without_fans.unwrap().meets);
    }
}
