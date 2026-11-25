//! Grouped over the heat sources: they capture the hot air where it rises.

use super::scored::place_by_score;
use super::{Layout, RidgeLayout};
use crate::domain::building::BuildingModel;

pub struct HeatSourcesLayout;

impl Layout for HeatSourcesLayout {
    /// Falls back to the ridge layout when no heat source has a position.
    fn place(&self, m: &BuildingModel, n: u32, throat_cm: f64) -> Vec<[f64; 2]> {
        let sources: Vec<(f64, f64, f64)> = m.heat_sources.iter().filter_map(|f| Some((f.x_m?, f.y_m?, f.power_kw.unwrap_or(1.0).max(0.1)))).collect();
        if sources.is_empty() {
            return RidgeLayout.place(m, n, throat_cm);
        }
        let total: f64 = sources.iter().map(|f| f.2).sum();
        let reach = (0.18 * m.envelope.length_m.max(m.envelope.width_m)).max(2.5);
        place_by_score(m, n, throat_cm, |x, y, height| {
            let near: f64 = sources.iter().map(|(fx, fy, kw)| kw / total * (-((x - fx).powi(2) + (y - fy).powi(2)) / (2.0 * reach * reach)).exp()).sum();
            0.65 * near + 0.35 * height
        })
    }
}
