//! Away from the air inlets: keeps fresh air from leaving before it sweeps the room.

use super::scored::place_by_score;
use super::{Layout, RidgeLayout};
use crate::domain::building::BuildingModel;

pub struct AwayFromInletsLayout;

impl Layout for AwayFromInletsLayout {
    /// Falls back to the ridge layout when the building has no inlets.
    fn place(&self, m: &BuildingModel, n: u32, throat_cm: f64) -> Vec<[f64; 2]> {
        let inlets: Vec<(f64, f64)> =
            m.openings.iter().filter(|o| o.openable_fraction > 0.0 && !m.walls.get(o.wall).party_wall).map(|o| m.point_on_wall(o.wall, o.position_m)).collect();
        if inlets.is_empty() {
            return RidgeLayout.place(m, n, throat_cm);
        }
        let scale = 0.5 * m.envelope.length_m.max(m.envelope.width_m);
        place_by_score(m, n, throat_cm, |x, y, height| {
            let far = inlets.iter().map(|(ex, ey)| ((x - ex).powi(2) + (y - ey).powi(2)).sqrt()).fold(f64::INFINITY, f64::min);
            0.6 * (far / scale).min(1.0) + 0.4 * height
        })
    }
}
