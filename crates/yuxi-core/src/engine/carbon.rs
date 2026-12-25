//! Carbon footprint of ventilating the building for a year.
//!
//! Only the electricity of the powered fans counts: wind turbines and openings
//! use none. The air renewed without them is also given as the footprint that
//! powered fans would have for moving it. Making, shipping and installing the
//! equipment is left out.

use super::network::SimInput;
use crate::domain::building::ExistingVentKind;
use crate::domain::project::Operation;
use serde::{Deserialize, Serialize};

/// Colombian grid, kg of CO2 equivalent per kWh: factor for greenhouse gas
/// inventories of Resolución UPME 085 of 2026 (figure of 2024).
pub const GRID_KG_CO2E_PER_KWH: f64 = 0.220;
/// Electric power of a wall fan per m³/h when its data sheet is not known:
/// that of the typical fans the catalog starts with (550 W for 9,000 m³/h).
pub const TYPICAL_FAN_W_PER_M3H: f64 = 550.0 / 9000.0;
const WEEKS_PER_YEAR: f64 = 52.0;

/// A year of ventilation, with the equipment of one stage.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FanEnergy {
    /// Electric power of the powered fans, installed and proposed.
    pub power_w: f64,
    pub kwh_year: f64,
    pub co2e_kg_year: f64,
    /// Some fan has no power on record: it was worked out from its flow.
    pub estimated: bool,
    /// Air renewed in the design scenario without electricity: by the wind and
    /// the warm air, through openings and wind turbines.
    pub natural_flow_m3h: f64,
    /// What powered fans would use and emit to move that air.
    pub avoided_kwh_year: f64,
    pub avoided_co2e_kg_year: f64,
}

/// Electric power and whether part of it was worked out from the flow.
fn fan_power(input: &SimInput) -> (f64, bool) {
    let installed = input
        .model
        .existing_ventilation
        .iter()
        .filter(|v| matches!(v.kind, ExistingVentKind::ExhaustFan | ExistingVentKind::SupplyFan))
        // One on a party wall has no outdoor air to move: the simulation leaves it out too.
        .filter(|v| !v.fan_wall().is_some_and(|w| input.model.walls.get(w).party_wall))
        .map(|v| (v.quantity as f64 * v.flow_m3h.unwrap_or(0.0), None));
    let proposed = input
        .supply_fans
        .iter()
        .filter(|f| f.works_in(input.model))
        .map(|f| (f.flow_m3h, f.model_id.as_ref().and_then(|id| input.fan_models.iter().find(|m| &m.id == id)).and_then(|m| m.power_w).filter(|w| *w > 0.0)));
    installed.chain(proposed).filter(|(flow, _)| *flow > 0.0).fold((0.0, false), |(power, estimated), (flow, known)| (power + known.unwrap_or(flow * TYPICAL_FAN_W_PER_M3H), estimated || known.is_none()))
}

pub fn hours_per_year(operation: &Operation) -> f64 {
    operation.hours_per_day.clamp(0.0, 24.0) * operation.days_per_week.clamp(0.0, 7.0) * WEEKS_PER_YEAR
}

/// A year of the fans of `input`; `natural_flow_m3h` is what it renews without them in the design scenario.
pub fn fan_energy(input: &SimInput, natural_flow_m3h: f64, operation: &Operation) -> FanEnergy {
    let (power_w, estimated) = fan_power(input);
    let kwh = |watts: f64| watts / 1000.0 * hours_per_year(operation);
    let avoided = kwh(natural_flow_m3h * TYPICAL_FAN_W_PER_M3H);
    FanEnergy {
        power_w,
        kwh_year: kwh(power_w),
        co2e_kg_year: kwh(power_w) * GRID_KG_CO2E_PER_KWH,
        estimated,
        natural_flow_m3h,
        avoided_kwh_year: avoided,
        avoided_co2e_kg_year: avoided * GRID_KG_CO2E_PER_KWH,
    }
}
