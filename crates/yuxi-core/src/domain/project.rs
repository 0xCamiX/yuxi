//! Project: a visit to a client, with its location, climate, scenarios and proposal.

use super::building::{BuildingModel, ExistingVentKind, ExistingVentilation, Opening, SupplyFan, UseType};
use super::climate::Climate;
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::collections::BTreeMap;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Client {
    pub name: String,
    #[serde(default)]
    pub contact: String,
    #[serde(default)]
    pub phone: String,
    #[serde(default)]
    pub email: String,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Terrain {
    /// Open country, coast, airport.
    Open,
    /// Urban or industrial area of low buildings. The usual case.
    Suburban,
    /// City centre, with at least half of the buildings taller than 25 m.
    Urban,
}

/// How much the neighbouring buildings block the wind.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Shelter {
    /// No obstacles nearby.
    Exposed,
    /// Obstacles up to half the height of the building.
    SemiSheltered,
    /// Surrounded by buildings of similar height.
    Sheltered,
}

/// Where the coordinate came from.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum LocationSource {
    #[default]
    Manual,
    City,
    PhotoGps,
    Map,
    /// Read from the map link the client shared.
    MapLink,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Location {
    #[serde(default)]
    pub address: String,
    #[serde(default)]
    pub city: String,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub altitude_m: f64,
    pub terrain: Terrain,
    pub shelter: Shelter,
    #[serde(default)]
    pub source: LocationSource,
    /// Link to the site on a map (the one the client shares from Google Maps).
    /// Kept as given, to open it again and to print it on the report.
    #[serde(default)]
    pub maps_url: String,
}

impl Default for Location {
    fn default() -> Self {
        Location {
            address: String::new(),
            city: String::new(),
            lat: None,
            lon: None,
            altitude_m: 0.0,
            terrain: Terrain::Suburban,
            shelter: Shelter::SemiSheltered,
            source: LocationSource::Manual,
            maps_url: String::new(),
        }
    }
}

/// Real measurements taken on site: they give the model its scale.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SiteMeasurements {
    pub length_m: Option<f64>,
    pub width_m: Option<f64>,
    pub eave_height_m: Option<f64>,
    #[serde(default)]
    pub reference_description: String,
    #[serde(default)]
    pub reference_length_m: Option<f64>,
}

impl SiteMeasurements {
    pub fn complete(&self) -> bool {
        [self.length_m, self.width_m, self.eave_height_m].iter().all(|v| v.map_or(false, |x| x > 0.0))
    }
}

/// Client authorization to process their photos and data (Colombian Law 1581 of 2012).
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Consent {
    pub granted: bool,
    #[serde(default)]
    pub granted_by: String,
    #[serde(default)]
    pub date: String,
    #[serde(default)]
    pub method: String,
    #[serde(default)]
    pub note: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InternalLoads {
    pub people: u32,
    pub heat_per_person_w: f64,
    pub lighting_w_m2: f64,
}

impl Default for InternalLoads {
    fn default() -> Self {
        InternalLoads { people: 0, heat_per_person_w: 100.0, lighting_w_m2: 8.0 }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ScenarioKind {
    Calm,
    MeanWind,
    HighWind,
    /// The average of the 24 hours, beside the hot afternoon of the three above.
    DayNight,
    Night,
    Custom,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Scenario {
    pub id: String,
    /// User-given name. Empty for generated scenarios: the UI labels them from
    /// `kind` and `month`.
    #[serde(default)]
    pub name: String,
    pub kind: ScenarioKind,
    /// Month (1 to 12) the generated scenario was built from; `None` for city
    /// presets and custom scenarios.
    #[serde(default)]
    pub month: Option<u32>,
    /// Meteorological wind at 10 m.
    pub wind_kmh: f64,
    /// Bearing the wind blows from.
    pub wind_direction_deg: f64,
    pub outdoor_temp_c: f64,
    /// Global solar radiation on a horizontal plane.
    pub solar_radiation_wm2: f64,
    /// Mean temperature of the day: the floor tends to it and absorbs part of
    /// the afternoon heat. `None` uses the scenario's outdoor temperature.
    #[serde(default)]
    pub daily_mean_temp_c: Option<f64>,
    /// Share of people and equipment present (0 to 1).
    #[serde(default = "one")]
    pub occupancy: f64,
    /// How open each opening is in this scenario (0 closed, 1 open). Missing
    /// ids count as open.
    #[serde(default)]
    pub opening_states: BTreeMap<String, f64>,
    /// Scenario the proposal is sized with.
    #[serde(default)]
    pub is_design: bool,
}

fn one() -> f64 {
    1.0
}

impl Scenario {
    pub fn opening_state(&self, id: &str) -> f64 {
        self.opening_states.get(id).copied().unwrap_or(1.0).clamp(0.0, 1.0)
    }
}

/// Criterion used to spread the turbines over the roof.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum LayoutStrategy {
    /// In rows next to the highest part: uses the full stack height.
    #[default]
    Ridge,
    /// In a grid over the whole roof: even extraction, fewer dead zones.
    Uniform,
    /// Grouped over the heat sources: they capture the hot air where it rises.
    HeatSources,
    /// Away from the air inlets: keeps fresh air from leaving before it sweeps the room.
    AwayFromInlets,
    /// Positions moved by hand by the advisor.
    Manual,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TurbineGroup {
    pub model_id: String,
    pub quantity: u32,
    pub neck_height_m: f64,
    #[serde(default)]
    pub strategy: LayoutStrategy,
    /// Plan position (x, y) of each turbine.
    #[serde(default)]
    pub positions: Vec<[f64; 2]>,
    #[serde(default)]
    pub base_id: Option<String>,
}

/// How a proposal leaves a powered fan that is already on site.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum InstalledFanUse {
    /// Off, with its opening closed.
    Suspended,
    /// An exhaust fan in a wall turned around: it blows outdoor air in, at the
    /// flow it took out.
    BlowsIn,
}

/// What a proposal does with one group of installed fans.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InstalledFanChange {
    /// Id of the fans in the model's existing ventilation.
    pub id: String,
    pub use_as: InstalledFanUse,
}

impl InstalledFanChange {
    /// Only powered fans change. One on the roof can be stopped, but not turned
    /// around: it would bring in the air the roof has heated.
    pub fn applies_to(&self, fan: &ExistingVentilation) -> bool {
        match self.use_as {
            InstalledFanUse::Suspended => matches!(fan.kind, ExistingVentKind::ExhaustFan | ExistingVentKind::SupplyFan),
            InstalledFanUse::BlowsIn => fan.kind == ExistingVentKind::ExhaustFan && !fan.on_roof,
        }
    }
}

/// Units already on site a proposal changes.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InstalledFanUnits {
    pub suspended: u32,
    pub reversed: u32,
}

/// `model` with its installed fans working as `changes` say. The fans stay
/// where they are, so nothing new is placed over one that is off.
pub fn change_installed_fans<'a>(model: &'a BuildingModel, changes: &[InstalledFanChange]) -> Cow<'a, BuildingModel> {
    let mut building = Cow::Borrowed(model);
    for (i, fan) in model.existing_ventilation.iter().enumerate() {
        let Some(change) = changes.iter().find(|c| c.id == fan.id && c.applies_to(fan)) else { continue };
        let changed = &mut building.to_mut().existing_ventilation[i];
        match change.use_as {
            InstalledFanUse::Suspended => changed.flow_m3h = Some(0.0),
            InstalledFanUse::BlowsIn => {
                // Units nobody placed are taken at the height of an exhaust fan, and there they stay.
                changed.spots = fan.wall_spots(model);
                changed.kind = ExistingVentKind::SupplyFan;
            }
        }
    }
    building
}

/// Where a proposal stands: one of several drafts, or the one chosen for the client.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum ProposalStatus {
    #[default]
    Draft,
    Final,
}

/// Reflective coating the proposal applies on the roof.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RoofCoatingUse {
    pub coating_id: String,
    /// Share of the roof that is coated (0 to 1).
    #[serde(default = "one")]
    pub coverage: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Proposal {
    /// Unique within the project. Empty until the project is saved.
    #[serde(default)]
    pub id: String,
    /// User-given title; empty means the UI composes one from the groups.
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub status: ProposalStatus,
    #[serde(default)]
    pub groups: Vec<TurbineGroup>,
    /// Additional air inlets the proposal requires.
    #[serde(default)]
    pub inlet_louvers: Vec<Opening>,
    /// Fans in the walls that blow outdoor air in, to make up for the inlets.
    #[serde(default)]
    pub supply_fans: Vec<SupplyFan>,
    /// Powered fans already on site the proposal stops or turns around. The
    /// ones it does not name keep working as they do today.
    #[serde(default)]
    pub installed_fans: Vec<InstalledFanChange>,
    /// Thermal paint on the roof; `None` leaves the roof as it is.
    #[serde(default)]
    pub roof_coating: Option<RoofCoatingUse>,
    /// Quoted with the labour of installing it, on top of the equipment.
    #[serde(default)]
    pub includes_labor: bool,
    #[serde(default)]
    pub note: String,
    /// Set when the proposal is the first phase of a complete one: it installs
    /// part of that proposal's equipment, in the same places.
    #[serde(default)]
    pub phase: Option<ProposalPhase>,
}

/// Where a phase's equipment goes first.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum PhaseFocus {
    /// The units closest to the heat sources: the hot air is caught where it rises.
    #[default]
    HeatSources,
    /// Every other unit, spread over the whole building.
    Spread,
    /// One end of the building first: with half the units, phase 1 does one
    /// half of the building and phase 2 the other. It starts at the end with
    /// the heat sources, if any are placed.
    Half,
}

/// A proposal installed in two phases: this one holds `share` of the complete
/// proposal `of`, and the complete proposal is the second phase.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProposalPhase {
    /// Id of the complete proposal.
    pub of: String,
    /// Share of its equipment this phase installs (0 to 1).
    pub share: f64,
    #[serde(default)]
    pub focus: PhaseFocus,
}

impl Proposal {
    pub fn total_turbines(&self) -> u32 {
        self.groups.iter().map(|g| g.quantity).sum()
    }

    /// Whether the proposal changes anything in the building.
    pub fn has_measures(&self) -> bool {
        self.total_turbines() > 0 || self.roof_coating.is_some() || !self.supply_fans.is_empty() || !self.installed_fans.is_empty()
    }

    /// The building with the fans already on site working as the proposal leaves them.
    pub fn building<'a>(&self, model: &'a BuildingModel) -> Cow<'a, BuildingModel> {
        change_installed_fans(model, &self.installed_fans)
    }

    /// The changes to installed fans that do something in `model`: the fan is
    /// still there, and it can work that way.
    pub fn installed_fan_changes(&self, model: &BuildingModel) -> Vec<InstalledFanChange> {
        self.installed_fans.iter().filter(|c| model.existing_ventilation.iter().any(|v| v.id == c.id && c.applies_to(v))).cloned().collect()
    }

    /// Units already on site the proposal stops, and those it turns around to blow air in.
    pub fn installed_fan_units(&self, model: &BuildingModel) -> InstalledFanUnits {
        let units = |wanted: InstalledFanUse| {
            let changes = self.installed_fan_changes(model);
            model.existing_ventilation.iter().filter(|v| changes.iter().any(|c| c.id == v.id && c.use_as == wanted)).map(|v| v.quantity).sum()
        };
        InstalledFanUnits { suspended: units(InstalledFanUse::Suspended), reversed: units(InstalledFanUse::BlowsIn) }
    }

    /// Air the proposal's supply fans blow in, all together (m³/h).
    pub fn supply_flow_m3h(&self) -> f64 {
        self.supply_fans.iter().map(|f| f.flow_m3h.max(0.0)).sum()
    }
}

/// How much of the year the ventilation works: the electricity of the powered fans follows from it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Operation {
    pub hours_per_day: f64,
    pub days_per_week: f64,
}

impl Default for Operation {
    fn default() -> Self {
        Operation { hours_per_day: 10.0, days_per_week: 6.0 }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Parameters {
    /// Air changes per hour to reach.
    pub target_ach: f64,
    #[serde(default)]
    pub max_indoor_temp_c: Option<f64>,
    #[serde(default)]
    pub loads: InternalLoads,
    /// Month (1 to 12) the scenarios are generated from; `None` uses the hottest.
    #[serde(default)]
    pub design_month: Option<u32>,
    #[serde(default)]
    pub operation: Operation,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ProjectStatus {
    Capture,
    Model,
    Simulated,
    Reported,
}

impl ProjectStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            ProjectStatus::Capture => "capture",
            ProjectStatus::Model => "model",
            ProjectStatus::Simulated => "simulated",
            ProjectStatus::Reported => "reported",
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub client: Client,
    pub location: Location,
    #[serde(rename = "use")]
    pub use_type: UseType,
    pub status: ProjectStatus,
    #[serde(default)]
    pub measurements: SiteMeasurements,
    #[serde(default)]
    pub consent: Consent,
    pub parameters: Parameters,
    #[serde(default)]
    pub climate: Option<Climate>,
    #[serde(default)]
    pub scenarios: Vec<Scenario>,
    /// Every proposal worked on for this project: drafts and, at most, one final.
    #[serde(default)]
    pub proposals: Vec<Proposal>,
    /// Proposal open in the editor: the one the simulation and the report use.
    #[serde(default)]
    pub active_proposal_id: Option<String>,
    /// Capture-guide shots that do not apply (party wall, unreachable roof).
    #[serde(default)]
    pub skipped_shots: Vec<String>,
    /// Spending limit on the AI for this project, in US dollars.
    pub ai_budget_usd: f64,
    #[serde(default)]
    pub created_by: String,
    pub created_at: String,
    pub updated_at: String,
}

impl Project {
    /// Reads a stored project, accepting the documents written before a
    /// project could hold several proposals (a single `proposal` field).
    pub fn from_stored(mut doc: serde_json::Value) -> Result<Project, serde_json::Error> {
        if let Some(map) = doc.as_object_mut() {
            let legacy = map.remove("proposal").filter(|p| !p.is_null());
            if let (Some(legacy), false) = (legacy, map.contains_key("proposals")) {
                map.insert("proposals".into(), serde_json::Value::Array(vec![legacy]));
            }
        }
        let mut project: Project = serde_json::from_value(doc)?;
        project.normalize_proposals();
        Ok(project)
    }

    /// The proposal open in the editor.
    pub fn proposal(&self) -> Option<&Proposal> {
        let id = self.active_proposal_id.as_deref()?;
        self.proposals.iter().find(|p| p.id == id)
    }

    pub fn final_proposal(&self) -> Option<&Proposal> {
        self.proposals.iter().find(|p| p.status == ProposalStatus::Final)
    }

    /// Keeps the list coherent: every proposal has its own id, at most one is
    /// final (the active one wins a tie) and the active id names one of them.
    pub fn normalize_proposals(&mut self) {
        let mut taken = std::collections::HashSet::new();
        let mut next = 1;
        for i in 0..self.proposals.len() {
            let id = self.proposals[i].id.trim().to_string();
            if id.is_empty() || taken.contains(&id) {
                while taken.contains(&format!("P{next}")) || self.proposals.iter().any(|p| p.id == format!("P{next}")) {
                    next += 1;
                }
                self.proposals[i].id = format!("P{next}");
            } else {
                self.proposals[i].id = id;
            }
            taken.insert(self.proposals[i].id.clone());
        }
        if !self.active_proposal_id.as_ref().map_or(false, |id| taken.contains(id)) {
            self.active_proposal_id = self.proposals.first().map(|p| p.id.clone());
        }
        let finals: Vec<usize> = (0..self.proposals.len()).filter(|i| self.proposals[*i].status == ProposalStatus::Final).collect();
        if finals.len() > 1 {
            let keep = finals.iter().copied().find(|i| Some(&self.proposals[*i].id) == self.active_proposal_id.as_ref()).unwrap_or(finals[0]);
            for i in finals.into_iter().filter(|i| *i != keep) {
                self.proposals[i].status = ProposalStatus::Draft;
            }
        }
        // A phase of a proposal that is gone, or of itself, stands on its own.
        for i in 0..self.proposals.len() {
            let own = self.proposals[i].id.clone();
            if let Some(phase) = &mut self.proposals[i].phase {
                phase.share = phase.share.clamp(0.0, 1.0);
                if phase.of == own || !taken.contains(&phase.of) {
                    self.proposals[i].phase = None;
                }
            }
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub id: String,
    pub name: String,
    pub client: String,
    pub city: String,
    #[serde(rename = "use")]
    pub use_type: UseType,
    pub status: ProjectStatus,
    pub updated_at: String,
    pub photos: u32,
    pub spent_usd: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReportRecord {
    pub id: i64,
    pub file: String,
    pub created_at: String,
    pub author: String,
    pub app_version: String,
    pub engine_version: String,
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A 30 × 20 × 6 m warehouse project in the capture stage, with no climate.
    pub fn test_project() -> Project {
        Project {
            id: "p1".into(),
            name: "Test warehouse".into(),
            client: Client::default(),
            location: Location::default(),
            use_type: UseType::Warehouse,
            status: ProjectStatus::Capture,
            measurements: SiteMeasurements { length_m: Some(30.0), width_m: Some(20.0), eave_height_m: Some(6.0), reference_description: String::new(), reference_length_m: None },
            consent: Consent::default(),
            parameters: Parameters { target_ach: 6.0, max_indoor_temp_c: None, loads: InternalLoads::default(), design_month: None, operation: Operation::default() },
            climate: None,
            scenarios: vec![],
            proposals: vec![],
            active_proposal_id: None,
            skipped_shots: vec![],
            ai_budget_usd: 5.0,
            created_by: String::new(),
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    #[test]
    fn a_proposal_changes_the_fans_on_site_without_touching_the_model() {
        use crate::domain::building::tests::sample_warehouse;
        use crate::domain::building::{DataOrigin, WallId, WallSpot};
        let fan = |id: &str, kind, quantity, on_roof| ExistingVentilation {
            id: id.into(), kind, quantity, description: String::new(), throat_cm: None, area_m2: None, flow_m3h: Some(8000.0), wall: Some(WallId::B), spots: vec![], diameter_cm: None,
            on_roof, roof_spots: vec![], confidence: 1.0, photos: vec![], origin: DataOrigin::Advisor,
        };
        let mut model = sample_warehouse();
        model.existing_ventilation = vec![
            fan("X1", ExistingVentKind::ExhaustFan, 3, false),
            fan("X2", ExistingVentKind::ExhaustFan, 2, true),
            fan("X3", ExistingVentKind::SupplyFan, 1, false),
            fan("X4", ExistingVentKind::ExhaustFan, 1, false),
        ];
        let change = |id: &str, use_as| InstalledFanChange { id: id.into(), use_as };
        let p = Proposal {
            installed_fans: vec![
                change("X1", InstalledFanUse::BlowsIn),
                // On the roof it cannot be turned around, one that blows in already does, and X9 is gone.
                change("X2", InstalledFanUse::BlowsIn),
                change("X3", InstalledFanUse::BlowsIn),
                change("X9", InstalledFanUse::Suspended),
                change("X4", InstalledFanUse::Suspended),
            ],
            ..Default::default()
        };
        assert!(p.has_measures());
        assert_eq!(p.installed_fan_units(&model), InstalledFanUnits { suspended: 1, reversed: 3 });
        assert_eq!(p.installed_fan_changes(&model).iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), ["X1", "X4"]);
        let building = p.building(&model);
        let [x1, x2, x3, x4] = &building.existing_ventilation[..] else { panic!() };
        // Turned around where they are: at the height of the exhaust fans they were.
        let height_m = model.existing_ventilation[0].usual_height_m(&model);
        assert_eq!((x1.kind, x1.flow_m3h, x1.spots.len()), (ExistingVentKind::SupplyFan, Some(8000.0), 3));
        assert!(x1.spots.iter().all(|s: &WallSpot| s.height_m == height_m));
        assert_eq!((x2, x3), (&model.existing_ventilation[1], &model.existing_ventilation[2]));
        assert_eq!((x4.kind, x4.flow_m3h), (ExistingVentKind::ExhaustFan, Some(0.0)));
        // Without changes the model is used as it is; a proposal saved before them has none.
        assert!(matches!(Proposal::default().building(&model), Cow::Borrowed(_)));
        assert_eq!(serde_json::from_str::<Proposal>("{}").unwrap(), Proposal::default());
        assert_eq!(serde_json::to_value(&p.installed_fans[0]).unwrap(), serde_json::json!({ "id": "X1", "useAs": "blows_in" }));
    }

    /// Makes `proposal` the only one of the project, open in the editor.
    pub fn use_proposal(project: &mut Project, proposal: Proposal) {
        project.proposals = vec![proposal];
        project.active_proposal_id = None;
        project.normalize_proposals();
    }

    /// Custom scenario with wind from the south (bearing 180°).
    pub fn test_scenario(wind_kmh: f64, outdoor_temp_c: f64, solar_radiation_wm2: f64) -> Scenario {
        Scenario {
            id: "e".into(),
            name: "test".into(),
            kind: ScenarioKind::Custom,
            month: None,
            wind_kmh,
            wind_direction_deg: 180.0,
            outdoor_temp_c,
            solar_radiation_wm2,
            daily_mean_temp_c: None,
            occupancy: 1.0,
            opening_states: BTreeMap::new(),
            is_design: false,
        }
    }

    #[test]
    fn serializes_with_the_contract_names() {
        let mut p = test_project();
        p.scenarios.push(test_scenario(8.0, 26.0, 700.0));
        p.proposals = vec![Proposal {
            id: "P1".into(),
            status: ProposalStatus::Final,
            groups: vec![TurbineGroup { model_id: "turbine-31".into(), quantity: 2, neck_height_m: 0.3, strategy: LayoutStrategy::AwayFromInlets, positions: vec![[1.0, 2.0]], base_id: None }],
            roof_coating: Some(RoofCoatingUse { coating_id: "coating-thermal".into(), coverage: 0.8 }),
            ..Default::default()
        }];
        p.active_proposal_id = Some("P1".into());
        let v = serde_json::to_value(&p).unwrap();
        assert_eq!(v["use"], "warehouse");
        assert_eq!(v["status"], "capture");
        assert_eq!(v["location"]["shelter"], "semi_sheltered");
        assert_eq!(v["location"]["source"], "manual");
        assert_eq!(v["measurements"]["eaveHeightM"], 6.0);
        assert_eq!(v["parameters"]["loads"]["lightingWM2"], 8.0);
        assert_eq!(v["parameters"]["loads"]["heatPerPersonW"], 100.0);
        assert_eq!(v["aiBudgetUsd"], 5.0);
        assert_eq!(v["scenarios"][0]["solarRadiationWm2"], 700.0);
        assert_eq!(v["scenarios"][0]["windDirectionDeg"], 180.0);
        assert_eq!(v["scenarios"][0]["isDesign"], false);
        assert_eq!(v["location"]["mapsUrl"], "");
        assert_eq!(v["activeProposalId"], "P1");
        assert_eq!(v["proposals"][0]["status"], "final");
        assert_eq!(v["proposals"][0]["roofCoating"]["coverage"], 0.8);
        assert_eq!(v["proposals"][0]["groups"][0]["neckHeightM"], 0.3);
        assert_eq!(v["proposals"][0]["groups"][0]["strategy"], "away_from_inlets");
        assert_eq!(v["proposals"][0]["groups"][0]["positions"][0][1], 2.0);
        assert_eq!(serde_json::from_value::<Project>(v).unwrap(), p);
    }

    #[test]
    fn supply_fans_count_as_a_measure_and_serialize_with_the_contract_names() {
        let fan = SupplyFan { id: "I1".into(), wall: crate::domain::building::WallId::B, position_m: 5.0, height_m: 2.5, diameter_cm: 60.0, flow_m3h: 8000.0, price: None, labor_price: None, model_id: None };
        let mut proposal = Proposal::default();
        assert!(!proposal.has_measures());
        proposal.supply_fans = vec![fan.clone(), SupplyFan { id: "I2".into(), ..fan }];
        assert!(proposal.has_measures());
        assert_eq!(proposal.supply_flow_m3h(), 16000.0);
        let v = serde_json::to_value(&proposal).unwrap();
        assert_eq!(v["supplyFans"][0], serde_json::json!({ "id": "I1", "wall": "B", "positionM": 5.0, "heightM": 2.5, "diameterCm": 60.0, "flowM3h": 8000.0, "price": null, "laborPrice": null, "modelId": null }));
        // A fan stored without a price reads with none.
        let old: SupplyFan = serde_json::from_value(serde_json::json!({ "id": "I1", "wall": "A", "positionM": 1.0, "heightM": 2.0, "diameterCm": 50.0, "flowM3h": 5000.0 })).unwrap();
        assert_eq!((old.price, old.model_id), (None, None));
    }

    #[test]
    fn reads_projects_stored_with_a_single_proposal() {
        let mut v = serde_json::to_value(test_project()).unwrap();
        let map = v.as_object_mut().unwrap();
        map.remove("proposals");
        map.remove("activeProposalId");
        map.insert("proposal".into(), serde_json::json!({ "title": "", "groups": [{ "modelId": "turbine-31", "quantity": 4, "neckHeightM": 0.3 }], "inletLouvers": [], "note": "" }));
        let p = Project::from_stored(v).unwrap();
        assert_eq!((p.proposals.len(), p.proposals[0].id.as_str(), p.proposals[0].status), (1, "P1", ProposalStatus::Draft));
        // Proposals saved before supply fans existed open without any.
        assert!(p.proposals[0].supply_fans.is_empty());
        assert_eq!(p.active_proposal_id.as_deref(), Some("P1"));
        assert_eq!(p.proposal().unwrap().total_turbines(), 4);
        // A project that never had one stays empty.
        let mut v = serde_json::to_value(test_project()).unwrap();
        v.as_object_mut().unwrap().insert("proposal".into(), serde_json::Value::Null);
        let p = Project::from_stored(v).unwrap();
        assert!(p.proposals.is_empty() && p.active_proposal_id.is_none() && p.proposal().is_none());
    }

    #[test]
    fn a_phase_points_at_a_proposal_that_exists() {
        let phase = |of: &str| Some(ProposalPhase { of: of.into(), share: 1.5, focus: PhaseFocus::HeatSources });
        let mut p = test_project();
        p.proposals = vec![
            Proposal { id: "P1".into(), ..Default::default() },
            Proposal { id: "P2".into(), phase: phase("P1"), ..Default::default() },
            Proposal { id: "P3".into(), phase: phase("P9"), ..Default::default() },
            Proposal { id: "P4".into(), phase: phase("P4"), ..Default::default() },
        ];
        p.normalize_proposals();
        assert_eq!(p.proposals[1].phase.as_ref().map(|x| (x.of.as_str(), x.share)), Some(("P1", 1.0)));
        assert!(p.proposals[2].phase.is_none() && p.proposals[3].phase.is_none());
        // Proposals saved before phases existed open as whole proposals.
        let old: Proposal = serde_json::from_value(serde_json::json!({ "id": "P1", "groups": [] })).unwrap();
        assert!(old.phase.is_none());
        assert_eq!(serde_json::to_value(&p.proposals[1]).unwrap()["phase"], serde_json::json!({ "of": "P1", "share": 1.0, "focus": "heat_sources" }));
    }

    #[test]
    fn keeps_the_list_of_proposals_coherent() {
        let mut p = test_project();
        let draft = |id: &str, status| Proposal { id: id.into(), status, ..Default::default() };
        p.proposals = vec![draft("", ProposalStatus::Final), draft("P1", ProposalStatus::Final), draft("P1", ProposalStatus::Draft)];
        p.active_proposal_id = Some("gone".into());
        p.normalize_proposals();
        let ids: Vec<&str> = p.proposals.iter().map(|x| x.id.as_str()).collect();
        assert_eq!(ids, ["P2", "P1", "P3"]);
        assert_eq!(p.active_proposal_id.as_deref(), Some("P2"));
        // Only one stays final: the active one.
        assert_eq!(p.final_proposal().map(|x| x.id.as_str()), Some("P2"));
        assert_eq!(p.proposals.iter().filter(|x| x.status == ProposalStatus::Final).count(), 1);
        assert!(!p.proposals[0].has_measures());
    }
}
