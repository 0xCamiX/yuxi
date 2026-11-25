//! In a grid over the whole roof: even extraction, fewer dead zones.

use super::{round2, Layout};
use crate::domain::building::{BuildingModel, RidgeAxis};

pub struct UniformLayout;

impl Layout for UniformLayout {
    /// Even grid over the whole roof, with cells as square as possible.
    fn place(&self, m: &BuildingModel, n: u32, _throat_cm: f64) -> Vec<[f64; 2]> {
        if n == 0 {
            return vec![];
        }
        let (span, length) = m.span_and_ridge();
        let columns = ((n as f64 * length / span.max(0.1)).sqrt().ceil() as u32).clamp(1, n);
        let rows = n.div_ceil(columns);
        let mut points = vec![];
        let mut remaining = n;
        for row in 0..rows {
            let in_row = remaining.div_ceil(rows - row);
            remaining -= in_row;
            let s = span * (row as f64 + 0.5) / rows as f64;
            for i in 0..in_row {
                let t = length * (i as f64 + 0.5) / in_row as f64;
                points.push(match m.roof.ridge_axis {
                    RidgeAxis::Length => [round2(t), round2(s)],
                    RidgeAxis::Width => [round2(s), round2(t)],
                });
            }
        }
        points
    }
}
