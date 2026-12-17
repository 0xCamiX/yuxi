//! Thermal behaviour of the roof: how much of the sun it absorbs, the
//! temperature of its two faces and what a reflective coating changes.
//!
//! The roof is the largest heat source of a low building under the tropical
//! sun. Two readings describe it and can be checked on site with an infrared
//! thermometer: the outer face (on top of the roof) and the inner face (from
//! below, at the highest part).

use super::network::{self, SimInput, Site, INTERIOR_H};
use super::physics;
use crate::domain::building::BuildingModel;
use crate::domain::catalog::{self, RoofCoating};
use crate::domain::message::{keys, Message};
use crate::domain::project::{InternalLoads, Scenario};
use serde::{Deserialize, Serialize};

/// Lowest share of the sun a coated roof is given: no coating in the field
/// stays cleaner than this.
pub const MIN_ABSORPTANCE: f64 = 0.10;
/// Range the calibration to a measured temperature may move in. Above 1 the
/// value is no longer a property of the roofing: it makes up for a sun or a
/// calm the climate data underestimates.
pub const CALIBRATION_RANGE: (f64, f64) = (0.05, 1.5);
/// Below this radiation a roof temperature says nothing about its absorption.
pub const CALIBRATION_MIN_SOLAR_WM2: f64 = 100.0;
/// Tolerance of the calibration (°C).
const CALIBRATION_TOLERANCE_C: f64 = 0.5;

/// The roof in one simulated scenario.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct RoofThermal {
    /// Share of the solar radiation the roof absorbs in this run.
    pub absorptance: f64,
    /// Outer face: what a thermometer reads on top of the roof.
    pub outer_surface_temp_c: f64,
    /// Inner face: what it reads from below, at the highest part.
    pub inner_surface_temp_c: f64,
    /// Air right under the roof: the attic, or the room when there is no ceiling.
    pub air_below_temp_c: f64,
    /// Heat the roof gives to the air below it, per square metre of roof.
    /// Negative when the roof cools it.
    pub heat_flux_wm2: f64,
    pub heat_kw: f64,
}

/// Share of the sun a roof absorbs once coated, derived from the coating's
/// field test.
///
/// The test gives a drop of the surface temperature on a known roofing, tone
/// and sun, in calm. The surface of a roof rises above the air in proportion
/// to what it absorbs, so the drop is a drop of absorptance; subtracting it
/// from the absorptance of the tested roof gives that of the coating itself,
/// which then applies to any roof.
pub fn coating_absorptance(c: &RoofCoating) -> f64 {
    let h_o = physics::exterior_coefficient(0.0);
    let u = 1.0 / (1.0 / INTERIOR_H + catalog::roof_resistance(c.test_material) + 1.0 / h_o);
    // Rise of the outer face per unit of absorptance in the test.
    let per_unit = c.test_solar_wm2.max(1.0) / h_o * (1.0 - u / h_o);
    let before = catalog::absorptance(c.test_tone);
    (before - c.surface_reduction_c.max(0.0) / per_unit).clamp(MIN_ABSORPTANCE, before)
}

/// Absorptance of a roof of which the share `coverage` is coated. A coating
/// never makes a roof absorb more than it did.
pub fn coated(base: f64, coating: &RoofCoating, coverage: f64) -> f64 {
    let c = coverage.clamp(0.0, 1.0);
    (1.0 - c) * base + c * base.min(coating_absorptance(coating))
}

/// Result of fitting the roof to the temperature measured on site.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RoofCalibration {
    pub measured_temp_c: f64,
    /// Absorptance every run of the project uses instead of the one of the tone.
    pub absorptance: f64,
    /// Outer-face temperature the design scenario reaches with it.
    pub reached_temp_c: f64,
    /// Set when the measurement could not be used or reproduced.
    pub notice: Option<Message>,
}

/// Looks for the absorptance with which the building as it is today
/// reproduces, in the design scenario, the temperature measured on top of the
/// roof. `None` when nothing was measured.
pub fn calibrate(model: &BuildingModel, site: Site, loads: &InternalLoads, design: &Scenario) -> Option<RoofCalibration> {
    let measured = model.roof.measured_surface_temp_c?;
    let surface = |absorptance: f64| {
        network::simulate(&SimInput { model, site, scenario: design, loads, turbines: &[], extra_louvers: &[], supply_fans: &[], fan_models: &[], roof_absorptance: Some(absorptance) }).roof.outer_surface_temp_c
    };
    let by_tone = catalog::absorptance(model.roof.tone);
    if design.solar_radiation_wm2 < CALIBRATION_MIN_SOLAR_WM2 {
        return Some(RoofCalibration { measured_temp_c: measured, absorptance: by_tone, reached_temp_c: surface(by_tone), notice: Some(Message::new(keys::ENGINE_ROOF_CALIBRATION_NO_SUN)) });
    }
    let (mut lo, mut hi) = CALIBRATION_RANGE;
    let limit = |absorptance: f64, reached: f64| RoofCalibration {
        measured_temp_c: measured,
        absorptance,
        reached_temp_c: reached,
        notice: Some(Message::new(keys::ENGINE_ROOF_CALIBRATION_LIMIT).with("measured", measured).with("reached", reached)),
    };
    // The surface temperature grows with the absorptance: bisection.
    let (at_lo, at_hi) = (surface(lo), surface(hi));
    if measured > at_hi + CALIBRATION_TOLERANCE_C {
        return Some(limit(hi, at_hi));
    }
    if measured < at_lo - CALIBRATION_TOLERANCE_C {
        return Some(limit(lo, at_lo));
    }
    let mut reached = at_lo;
    for _ in 0..16 {
        let mid = 0.5 * (lo + hi);
        reached = surface(mid);
        if reached < measured {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    let absorptance = ((lo + hi) / 2.0 * 1000.0).round() / 1000.0;
    Some(RoofCalibration { measured_temp_c: measured, absorptance, reached_temp_c: reached, notice: None })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::building::tests::sample_warehouse;
    use crate::domain::building::{ColorTone, RoofMaterial};
    use crate::domain::catalog::Catalog;
    use crate::domain::project::tests::test_scenario;
    use crate::domain::settings::Locale;
    use crate::engine::network::tests::site;

    fn paint() -> RoofCoating {
        Catalog::initial(Locale::En).coatings[0].clone()
    }

    fn run(m: &BuildingModel, sc: &Scenario, absorptance: Option<f64>) -> network::SimResult {
        network::simulate(&SimInput { model: m, site: site(), scenario: sc, loads: &InternalLoads::default(), turbines: &[], extra_louvers: &[], supply_fans: &[], fan_models: &[], roof_absorptance: absorptance })
    }

    #[test]
    fn the_paint_absorbs_what_its_field_test_says() {
        // 30 °C less on a dark fiber-cement sheet under 800 W/m² in calm: the
        // painted roof keeps about a fifth of the sun.
        let a = coating_absorptance(&paint());
        assert!((a - 0.18).abs() < 0.01, "{a}");
        // A test that claims more than the sun gives stops at the floor; one that claims nothing changes nothing.
        let mut c = paint();
        c.surface_reduction_c = 90.0;
        assert_eq!(coating_absorptance(&c), MIN_ABSORPTANCE);
        c.surface_reduction_c = 0.0;
        assert_eq!(coating_absorptance(&c), catalog::absorptance(ColorTone::Dark));
    }

    #[test]
    fn on_the_tested_roof_the_simulation_gives_back_the_measured_drop() {
        // Cali at midday, calm, on the roofing of the test.
        let mut m = sample_warehouse();
        m.roof.material = RoofMaterial::FiberCement;
        m.roof.tone = ColorTone::Dark;
        let sc = test_scenario(0.0, 30.0, 800.0);
        let before = run(&m, &sc, None);
        let after = run(&m, &sc, Some(coated(catalog::absorptance(m.roof.tone), &paint(), 1.0)));
        let drop = before.roof.outer_surface_temp_c - after.roof.outer_surface_temp_c;
        // A little more than the 30 °C of the test: this building is barely
        // ventilated, so its air cools along with the roof and the roof follows it.
        assert!(drop > 28.0 && drop < 36.0, "drop of {drop} °C: {} -> {}", before.roof.outer_surface_temp_c, after.roof.outer_surface_temp_c);
        // The roof is hotter above than below, and both are hotter than the air under it.
        let r = &before.roof;
        assert!(r.outer_surface_temp_c > r.inner_surface_temp_c && r.inner_surface_temp_c > r.air_below_temp_c, "{r:?}");
        assert!(r.heat_flux_wm2 > 50.0 && (r.heat_kw - r.heat_flux_wm2 * m.roof_area() / 1000.0).abs() < 1e-9);
        // Less heat comes down, so the building is cooler too.
        assert!(after.roof.heat_kw < 0.5 * before.roof.heat_kw);
        assert!(after.indoor_temp_c < before.indoor_temp_c - 1.0, "{} vs {}", after.indoor_temp_c, before.indoor_temp_c);
        // Half the roof coated: half the way.
        let half = coated(0.85, &paint(), 0.5);
        assert!((half - (0.85 + coating_absorptance(&paint())) / 2.0).abs() < 1e-12);
        // A roof that is already light gains little; it never gets worse.
        assert_eq!(coated(0.12, &paint(), 1.0), 0.12);
    }

    #[test]
    fn calibrates_the_roof_to_the_temperature_measured_on_site() {
        let mut m = sample_warehouse();
        let sc = test_scenario(5.0, 30.0, 800.0);
        assert!(calibrate(&m, site(), &InternalLoads::default(), &sc).is_none());
        m.roof.measured_surface_temp_c = Some(58.0);
        let c = calibrate(&m, site(), &InternalLoads::default(), &sc).unwrap();
        assert!(c.notice.is_none(), "{c:?}");
        assert!((c.reached_temp_c - 58.0).abs() < 0.2, "{c:?}");
        assert!((run(&m, &sc, Some(c.absorptance)).roof.outer_surface_temp_c - 58.0).abs() < 0.2);
        // A hotter reading means a roof that takes more sun.
        m.roof.measured_surface_temp_c = Some(64.0);
        assert!(calibrate(&m, site(), &InternalLoads::default(), &sc).unwrap().absorptance > c.absorptance);
        // A reading the sun of the scenario cannot give is reported, not forced.
        m.roof.measured_surface_temp_c = Some(110.0);
        let c = calibrate(&m, site(), &InternalLoads::default(), &sc).unwrap();
        assert_eq!((c.absorptance, c.notice.as_ref().map(|n| n.key.as_str())), (CALIBRATION_RANGE.1, Some(keys::ENGINE_ROOF_CALIBRATION_LIMIT)));
        assert_eq!(c.notice.unwrap().params["measured"], 110.0);
        // At night the reading is not used.
        let c = calibrate(&m, site(), &InternalLoads::default(), &test_scenario(5.0, 22.0, 0.0)).unwrap();
        assert_eq!((c.absorptance, c.notice.map(|n| n.key)), (catalog::absorptance(m.roof.tone), Some(keys::ENGINE_ROOF_CALIBRATION_NO_SUN.to_string())));
    }
}
