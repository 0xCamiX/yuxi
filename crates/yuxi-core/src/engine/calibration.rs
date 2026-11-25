//! Calibration with measurements of real installations.
//!
//! Each anemometer reading at the throat is compared with what the turbine
//! model predicts under those same conditions. The median of the measured /
//! simulated ratios is the correction factor proposed for the model.

use super::network::{DUCT_FRICTION, OPENING_CD};
use super::physics::{air_density, GRAVITY};
use crate::domain::catalog::{EvaluatedMeasurement, Measurement, TurbineModel};

/// Flow the uncorrected model predicts for one turbine under those conditions.
pub fn simulated_flow(model: &TurbineModel, m: &Measurement) -> f64 {
    let rho_o = air_density(m.altitude_m, m.outdoor_temp_c);
    let rho_i = air_density(m.altitude_m, m.indoor_temp_c);
    let pressure = model.wind_suction(m.wind_ms.max(0.0), rho_o) + (rho_o - rho_i) * GRAVITY * m.stack_height_m.max(0.0);
    let k = model.throat_k() + DUCT_FRICTION * 0.3 / (model.throat_cm / 100.0).max(0.05);
    let outlet = model.throat_area() / k.sqrt();
    let conductance = match m.inlet_area_m2.filter(|a| *a > 0.0) {
        Some(a) => {
            let inlet = OPENING_CD * a;
            outlet * inlet / (outlet * outlet + inlet * inlet).sqrt()
        }
        None => outlet,
    };
    pressure.signum() * conductance * (2.0 * pressure.abs() / rho_i).sqrt() * 3600.0
}

pub fn evaluate(model: &TurbineModel, m: &Measurement) -> EvaluatedMeasurement {
    let measured = m.throat_speed_ms * model.throat_area() * 3600.0;
    let simulated = simulated_flow(model, m);
    EvaluatedMeasurement { measurement: m.clone(), measured_flow_m3h: measured, simulated_flow_m3h: simulated, ratio: (simulated > 1.0).then(|| measured / simulated) }
}

/// Median of the measured / simulated ratios: it resists outlier readings.
pub fn suggested_factor(evaluated: &[EvaluatedMeasurement]) -> Option<f64> {
    let mut r: Vec<f64> = evaluated.iter().filter_map(|e| e.ratio).filter(|x| x.is_finite() && *x > 0.0).collect();
    if r.is_empty() {
        return None;
    }
    r.sort_by(|a, b| a.total_cmp(b));
    let n = r.len();
    let median = if n % 2 == 1 { r[n / 2] } else { (r[n / 2 - 1] + r[n / 2]) / 2.0 };
    Some((median * 100.0).round() / 100.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::catalog::Catalog;
    use crate::domain::settings::Locale;

    fn measurement(speed: f64, wind: f64) -> Measurement {
        Measurement {
            id: "m".into(),
            model_id: "turbine-31".into(),
            date: "2026-11-09".into(),
            site: "Warehouse".into(),
            throat_speed_ms: speed,
            points_measured: 5,
            wind_ms: wind,
            indoor_temp_c: 27.0,
            outdoor_temp_c: 22.0,
            stack_height_m: 6.5,
            altitude_m: 1000.0,
            inlet_area_m2: None,
            note: String::new(),
            recorded_by: String::new(),
        }
    }

    #[test]
    fn readings_of_the_document_as_flow() {
        // "1.1 to 3 m/s at the throat are between 780 and 2,120 m³/h in the 31" model".
        let c = Catalog::initial(Locale::En);
        let t = c.turbine("turbine-31").unwrap();
        assert!((evaluate(t, &measurement(1.1, 0.0)).measured_flow_m3h - 778.0).abs() < 2.0);
        assert!((evaluate(t, &measurement(3.0, 0.0)).measured_flow_m3h - 2121.0).abs() < 2.0);
    }

    #[test]
    fn simulated_grows_with_wind_and_drops_with_small_inlets() {
        let c = Catalog::initial(Locale::En);
        let t = c.turbine("turbine-31").unwrap();
        let calm = simulated_flow(t, &measurement(1.0, 0.0));
        let windy = simulated_flow(t, &measurement(1.0, 4.0));
        assert!(calm > 400.0 && calm < 900.0, "{calm}");
        assert!(windy > calm);
        let mut restricted = measurement(1.0, 0.0);
        restricted.inlet_area_m2 = Some(0.1);
        assert!(simulated_flow(t, &restricted) < 0.6 * calm);
    }

    #[test]
    fn the_factor_is_the_median() {
        let c = Catalog::initial(Locale::En);
        let t = c.turbine("turbine-31").unwrap();
        let base = simulated_flow(t, &measurement(1.0, 0.0)) / (t.throat_area() * 3600.0);
        let readings: Vec<EvaluatedMeasurement> = [0.8, 0.9, 2.0].iter().map(|f| evaluate(t, &measurement(base * f, 0.0))).collect();
        assert_eq!(suggested_factor(&readings), Some(0.9));
        assert_eq!(suggested_factor(&[]), None);
    }
}
