//! In rows next to the highest part of the roof: uses the full stack height.

use super::{round2, spacing, Layout};
use crate::domain::building::{BuildingModel, RidgeAxis, RoofShape};

pub struct RidgeLayout;

impl Layout for RidgeLayout {
    /// Spreads `n` turbines near the highest part of the roof, in rows
    /// parallel to the ridge and spaced along it.
    fn place(&self, m: &BuildingModel, n: u32, throat_cm: f64) -> Vec<[f64; 2]> {
        if n == 0 {
            return vec![];
        }
        let (span, length) = m.span_and_ridge();
        let spacing = spacing(throat_cm);
        let margin = (spacing / 2.0).min(length / 4.0);
        let per_row = (((length - 2.0 * margin) / spacing).floor() as u32 + 1).max(1);
        let rows = n.div_ceil(per_row);
        // Position of each row across the span, starting with the highest.
        let d = (0.08 * span).clamp(0.4, 0.9);
        let step = spacing.max(1.5);
        let s_of = |row: u32| -> f64 {
            let k = (row / 2) as f64;
            let s = match m.roof.shape {
                RoofShape::MonoPitch => span - d - row as f64 * step,
                RoofShape::Gable | RoofShape::HalfHip | RoofShape::Hip => {
                    if row % 2 == 0 {
                        span / 2.0 - d - k * step
                    } else {
                        span / 2.0 + d + k * step
                    }
                }
                RoofShape::Arched | RoofShape::Flat => {
                    if row == 0 {
                        span / 2.0
                    } else if row % 2 == 1 {
                        span / 2.0 - (k + 1.0) * step
                    } else {
                        span / 2.0 + k * step
                    }
                }
            };
            s.clamp(0.4_f64.min(span / 2.0), (span - 0.4).max(span / 2.0))
        };
        let mut points = vec![];
        let mut remaining = n;
        for row in 0..rows {
            let in_row = remaining.div_ceil(rows - row);
            remaining -= in_row;
            // Odd rows are shifted so the turbines do not line up.
            let shift = if row % 2 == 1 && in_row > 1 { 0.25 } else { 0.0 };
            // A hipped roof is only high between the ends of its ridge: the turbines stay there,
            // over at least a third of the length so they do not pile up on a pyramid.
            let (mut lo, mut hi) = m.ridge_extent();
            if hi - lo < length / 3.0 {
                let centre = (lo + hi) / 2.0;
                (lo, hi) = ((centre - length / 6.0).max(0.0), (centre + length / 6.0).min(length));
            }
            for i in 0..in_row {
                let t = lo + (hi - lo) * (i as f64 + 0.5 + shift) / in_row as f64;
                let t = t.clamp(margin.min(length / 2.0), (length - margin).max(length / 2.0));
                let s = s_of(row);
                points.push(match m.roof.ridge_axis {
                    RidgeAxis::Length => [round2(t), round2(s)],
                    RidgeAxis::Width => [round2(s), round2(t)],
                });
            }
        }
        points
    }
}
