//! Project: a visit to a client, with its location, climate, scenarios and proposal.

use super::building::{Opening, UseType};
use super::climate::Climate;
use serde::{Deserialize, Serialize};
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

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Proposal {
    /// User-given title; empty means the UI composes one from the groups.
    #[serde(default)]
    pub title: String,
    pub groups: Vec<TurbineGroup>,
    /// Additional air inlets the proposal requires.
    #[serde(default)]
    pub inlet_louvers: Vec<Opening>,
    #[serde(default)]
    pub note: String,
}

impl Proposal {
    pub fn total_turbines(&self) -> u32 {
        self.groups.iter().map(|g| g.quantity).sum()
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
    #[serde(default)]
    pub proposal: Option<Proposal>,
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
            parameters: Parameters { target_ach: 6.0, max_indoor_temp_c: None, loads: InternalLoads::default(), design_month: None },
            climate: None,
            scenarios: vec![],
            proposal: None,
            skipped_shots: vec![],
            ai_budget_usd: 5.0,
            created_by: String::new(),
            created_at: String::new(),
            updated_at: String::new(),
        }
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
        p.proposal = Some(Proposal {
            title: String::new(),
            groups: vec![TurbineGroup { model_id: "turbine-31".into(), quantity: 2, neck_height_m: 0.3, strategy: LayoutStrategy::AwayFromInlets, positions: vec![[1.0, 2.0]], base_id: None }],
            inlet_louvers: vec![],
            note: String::new(),
        });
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
        assert_eq!(v["proposal"]["groups"][0]["neckHeightM"], 0.3);
        assert_eq!(v["proposal"]["groups"][0]["strategy"], "away_from_inlets");
        assert_eq!(v["proposal"]["groups"][0]["positions"][0][1], 2.0);
        assert_eq!(serde_json::from_value::<Project>(v).unwrap(), p);
    }
}
