//! Placement by score, shared by the layouts that weigh each point of the roof.

use super::{round2, spacing, Layout, RidgeLayout};
use crate::domain::building::BuildingModel;

/// Picks the `n` best points of a grid of candidates by `score(x, y, relative
/// height)`, respecting the minimum spacing between turbines.
pub(super) fn place_by_score(m: &BuildingModel, n: u32, throat_cm: f64, score: impl Fn(f64, f64, f64) -> f64) -> Vec<[f64; 2]> {
    if n == 0 {
        return vec![];
    }
    let (l, w) = (m.envelope.length_m, m.envelope.width_m);
    let spacing = spacing(throat_cm);
    let step = (spacing / 2.0).max(0.4);
    let margin = 0.6_f64.min(l / 4.0).min(w / 4.0);
    let (eave, top) = (m.envelope.eave_height_m, m.max_height());
    let mut candidates: Vec<(f64, f64, f64)> = vec![];
    let (nx, ny) = ((((l - 2.0 * margin) / step).floor() as usize).max(1), (((w - 2.0 * margin) / step).floor() as usize).max(1));
    for i in 0..=nx {
        for j in 0..=ny {
            let (x, y) = (margin + (l - 2.0 * margin) * i as f64 / nx as f64, margin + (w - 2.0 * margin) * j as f64 / ny as f64);
            let height = if top > eave { (m.roof_height_at(x, y) - eave) / (top - eave) } else { 0.5 };
            candidates.push((score(x, y, height), x, y));
        }
    }
    candidates.sort_by(|a, b| b.0.total_cmp(&a.0));
    // If they do not fit with the desired spacing, it gives way 15 % at a time.
    let mut minimum = spacing;
    for _ in 0..12 {
        let mut chosen: Vec<[f64; 2]> = vec![];
        for (_, x, y) in &candidates {
            if chosen.iter().all(|e| ((e[0] - x).powi(2) + (e[1] - y).powi(2)).sqrt() >= minimum - 1e-9) {
                chosen.push([round2(*x), round2(*y)]);
                if chosen.len() == n as usize {
                    return chosen;
                }
            }
        }
        minimum *= 0.85;
    }
    RidgeLayout.place(m, n, throat_cm)
}
