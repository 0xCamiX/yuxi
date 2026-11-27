//! Physics of air and wind shared by the two levels of the engine.

use crate::domain::project::{Shelter, Terrain};

pub const GRAVITY: f64 = 9.80665;
/// Specific heat of air (J/kg·K).
pub const AIR_CP: f64 = 1006.0;
/// Gas constant of dry air (J/kg·K).
pub const AIR_R: f64 = 287.05;

/// Standard atmospheric pressure at that altitude (Pa).
pub fn atmospheric_pressure(altitude_m: f64) -> f64 {
    101_325.0 * (1.0 - 2.25577e-5 * altitude_m.clamp(-400.0, 6000.0)).powf(5.25588)
}

/// Air density (kg/m³) at that altitude and temperature.
pub fn air_density(altitude_m: f64, temp_c: f64) -> f64 {
    atmospheric_pressure(altitude_m) / (AIR_R * (temp_c + 273.15))
}

/// Takes the meteorological wind (measured at 10 m over open terrain) to the
/// height `z` above the site's terrain. Power-law profile of ASHRAE Fundamentals.
pub fn wind_at_height(wind_10m: f64, terrain: Terrain, z: f64) -> f64 {
    let (exponent, boundary_layer) = match terrain {
        Terrain::Open => (0.14, 270.0),
        Terrain::Suburban => (0.22, 370.0),
        Terrain::Urban => (0.33, 460.0),
    };
    let z = z.max(2.0);
    wind_10m.max(0.0) * (270.0f64 / 10.0).powf(0.14) * (z / boundary_layer).powf(exponent)
}

/// Difference between two bearings, folded to 0..180°.
pub fn incidence_angle(wind_direction: f64, normal_azimuth: f64) -> f64 {
    let d = (wind_direction - normal_azimuth).rem_euclid(360.0);
    if d > 180.0 {
        360.0 - d
    } else {
        d
    }
}

fn interpolate(table: &[f64; 5], angle: f64) -> f64 {
    // The table goes from 0° to 180° in steps of 45°.
    let a = angle.clamp(0.0, 180.0) / 45.0;
    let i = (a.floor() as usize).min(3);
    let t = a - i as f64;
    table[i] + t * (table[i + 1] - table[i])
}

/// Pressure coefficient of a wall for a wind that hits it at that angle from
/// its normal (0° = head on).
///
/// Values from the AIVC guide (Liddament, 1996) for low-rise buildings of
/// roughly square plan, referred to the wind at building height. They are
/// facade averages: good for ventilation, not for loads.
pub fn wall_cp(angle: f64, shelter: Shelter) -> f64 {
    let table = match shelter {
        Shelter::Exposed => [0.7, 0.35, -0.5, -0.4, -0.2],
        Shelter::SemiSheltered => [0.4, 0.1, -0.3, -0.35, -0.2],
        Shelter::Sheltered => [0.2, 0.05, -0.25, -0.3, -0.25],
    };
    interpolate(&table, angle)
}

/// Pressure coefficient of the roof by its pitch (same source).
pub fn roof_cp(angle: f64, pitch_deg: f64, shelter: Shelter) -> f64 {
    let table = match (shelter, pitch_deg) {
        (Shelter::Exposed, p) if p < 10.0 => [-0.8, -0.7, -0.6, -0.5, -0.4],
        (Shelter::Exposed, p) if p <= 30.0 => [-0.4, -0.5, -0.6, -0.5, -0.4],
        (Shelter::Exposed, _) => [0.3, -0.4, -0.6, -0.4, -0.5],
        (Shelter::SemiSheltered, p) if p < 10.0 => [-0.6, -0.5, -0.4, -0.5, -0.6],
        (Shelter::SemiSheltered, p) if p <= 30.0 => [-0.35, -0.45, -0.55, -0.45, -0.35],
        (Shelter::SemiSheltered, _) => [0.3, -0.5, -0.6, -0.5, -0.5],
        (Shelter::Sheltered, p) if p < 10.0 => [-0.5, -0.5, -0.4, -0.5, -0.5],
        (Shelter::Sheltered, p) if p <= 30.0 => [-0.3, -0.4, -0.5, -0.4, -0.3],
        (Shelter::Sheltered, _) => [0.25, -0.3, -0.5, -0.3, -0.4],
    };
    interpolate(&table, angle)
}

/// Long-wave radiation exchange between the roof and the sky (W/m²·K).
pub const EXTERIOR_RADIATION: f64 = 5.0;

/// Exterior surface coefficient of the roof (W/m²·K): convection by wind
/// (McAdams) plus radiation to the sky. Without the radiation term, the
/// sol-air temperature in calm would come out unrealistically high.
pub fn exterior_coefficient(wind_ms: f64) -> f64 {
    5.7 + 3.8 * wind_ms.max(0.0) + EXTERIOR_RADIATION
}

/// Emissivity of the surfaces of machines and ovens (painted or oxidized metal).
pub const SURFACE_EMISSIVITY: f64 = 0.9;
const STEFAN_BOLTZMANN: f64 = 5.670_374e-8;

/// Heat a hot surface gives to the room (W): natural convection in still air
/// plus long-wave radiation to its surroundings, taken at the air temperature.
/// A surface colder than the air gives nothing.
pub fn surface_heat_w(area_m2: f64, surface_temp_c: f64, air_temp_c: f64) -> f64 {
    let dt = surface_temp_c - air_temp_c;
    if !(dt > 0.0 && area_m2 > 0.0) {
        return 0.0;
    }
    // Simplified correlation for air in the turbulent range, between a
    // vertical plate (1.31) and a horizontal one facing up (1.52).
    let convection = 1.4 * dt.cbrt() * dt;
    let (ts, ta) = (surface_temp_c + 273.15, air_temp_c + 273.15);
    let radiation = SURFACE_EMISSIVITY * STEFAN_BOLTZMANN * (ts.powi(4) - ta.powi(4));
    area_m2 * (convection + radiation)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn heat_of_a_hot_surface() {
        // A 1 m box on the floor (5 m² exposed) at 90 °C in air at 30 °C: about 4 kW.
        let q = surface_heat_w(5.0, 90.0, 30.0);
        assert!(q > 3500.0 && q < 4300.0, "{q}");
        // It grows faster than the temperature difference, and never goes negative.
        assert!(surface_heat_w(5.0, 150.0, 30.0) > 2.2 * q);
        assert_eq!(surface_heat_w(5.0, 25.0, 30.0), 0.0);
        assert_eq!(surface_heat_w(0.0, 90.0, 30.0), 0.0);
    }

    #[test]
    fn density_by_altitude_as_in_the_design() {
        // "In Bogotá, at 2,600 m, air is about 24 % less dense than in
        // Barranquilla; in Medellín, 15 % less."
        let barranquilla = air_density(18.0, 28.0);
        let bogota = air_density(2600.0, 14.0);
        let medellin = air_density(1495.0, 22.0);
        assert!(((1.0 - bogota / barranquilla) - 0.24).abs() < 0.015);
        assert!(((1.0 - medellin / barranquilla) - 0.15).abs() < 0.015);
    }

    #[test]
    fn pressures_of_the_design() {
        // "about 4.6 Pa with a wind of 10 km/h"
        let v: f64 = 10.0 / 3.6;
        assert!((0.5 * 1.2 * v * v - 4.63).abs() < 0.01);
        // "close to 1.3 Pa of stack effect with 6.5 m of height and 5 °C"
        let dp = 1.2 * GRAVITY * 6.5 * 5.0 / 298.15;
        assert!((dp - 1.28).abs() < 0.02);
    }

    #[test]
    fn wind_profile() {
        assert!((wind_at_height(5.0, Terrain::Open, 10.0) - 5.0).abs() < 1e-9);
        let urban = wind_at_height(5.0, Terrain::Urban, 8.0);
        assert!(urban > 1.9 && urban < 2.3, "{urban}");
        assert!(wind_at_height(5.0, Terrain::Suburban, 8.0) > urban);
    }

    #[test]
    fn pressure_coefficients() {
        assert_eq!(incidence_angle(350.0, 10.0), 20.0);
        assert_eq!(incidence_angle(90.0, 270.0), 180.0);
        assert_eq!(wall_cp(0.0, Shelter::Exposed), 0.7);
        assert_eq!(wall_cp(180.0, Shelter::Exposed), -0.2);
        assert!((wall_cp(22.5, Shelter::Exposed) - 0.525).abs() < 1e-9);
        assert!(roof_cp(0.0, 11.0, Shelter::Exposed) < 0.0);
    }
}
