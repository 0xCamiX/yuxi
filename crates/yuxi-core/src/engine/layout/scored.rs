//! Placement by score, shared by the layouts that weigh each point of the roof.

use super::{round2, spacing, Layout, RidgeLayout};
use crate::domain::building::BuildingModel;

/// Picks the `n` best points of a grid of candidates by `score(x, y, relative
/// height)`, respecting the minimum spacing between turbines.
pub(super) fn place_by_score(m: &BuildingModel, n: u32, throat_cm: f64, score: impl Fn(f64, f64, f64) -> f64) -> Vec<[f64; 2]> {
    if n == 0 {
        return vec![];
    }
    let spacing = spacing(throat_cm);
    let mut candidates: Vec<(f64, f64, f64)> = grid(m, (spacing / 2.0).max(0.4)).into_iter().map(|(x, y, height)| (score(x, y, height), x, y)).collect();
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

/// Points of the roof every `step` metres, clear of its edges, each with its
/// height relative to the eave (0) and the top (1).
fn grid(m: &BuildingModel, step: f64) -> Vec<(f64, f64, f64)> {
    let (l, w) = (m.envelope.length_m, m.envelope.width_m);
    let margin = 0.6_f64.min(l / 4.0).min(w / 4.0);
    let (eave, top) = (m.envelope.eave_height_m, m.max_height());
    let mut points = vec![];
    let (nx, ny) = ((((l - 2.0 * margin) / step).floor() as usize).max(1), (((w - 2.0 * margin) / step).floor() as usize).max(1));
    for i in 0..=nx {
        for j in 0..=ny {
            let (x, y) = (margin + (l - 2.0 * margin) * i as f64 / nx as f64, margin + (w - 2.0 * margin) * j as f64 / ny as f64);
            let height = if top > eave { (m.roof_height_at(x, y) - eave) / (top - eave) } else { 0.5 };
            points.push((x, y, height));
        }
    }
    points
}

/// The highest spot of the roof with the spacing of that throat from every
/// turbine in `taken`, or the one furthest from them when none has it.
pub(super) fn free_spot(m: &BuildingModel, throat_cm: f64, taken: &[[f64; 2]]) -> [f64; 2] {
    let enough = spacing(throat_cm);
    let (l, w) = (m.envelope.length_m, m.envelope.width_m);
    let mut best = ([l / 2.0, w / 2.0], (f64::NEG_INFINITY, f64::NEG_INFINITY));
    for (x, y, height) in grid(m, 0.25_f64.max(l.max(w) / 200.0)) {
        let clear = taken.iter().map(|t| (t[0] - x).hypot(t[1] - y)).fold(f64::INFINITY, f64::min);
        // Past the spacing, more room is no better: the height decides, then the middle of the roof.
        let rank = (clear.min(enough), height - 1e-3 * (x - l / 2.0).hypot(y - w / 2.0));
        if rank.0 > best.1 .0 + 1e-9 || (rank.0 > best.1 .0 - 1e-9 && rank.1 > best.1 .1) {
            best = ([round2(x), round2(y)], rank);
        }
    }
    best.0
}
