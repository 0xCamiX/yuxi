//! Where the turbines go on the roof. Each criterion is a [`Layout`]
//! implementation in its own file, chosen by the proposal's [`LayoutStrategy`].

pub mod away_from_inlets;
pub mod heat_sources;
pub mod ridge;
mod scored;
pub mod uniform;

use crate::domain::building::BuildingModel;
use crate::domain::project::LayoutStrategy;

pub use away_from_inlets::AwayFromInletsLayout;
pub use heat_sources::HeatSourcesLayout;
pub use ridge::RidgeLayout;
pub use uniform::UniformLayout;

/// Minimum spacing between turbines, in throat diameters.
pub const SPACING_DIAMETERS: f64 = 4.0;

/// A criterion to spread `n` turbines over the roof.
pub trait Layout: Sync {
    /// Plan position (x, y) of each turbine.
    fn place(&self, model: &BuildingModel, n: u32, throat_cm: f64) -> Vec<[f64; 2]>;
}

/// The layout behind each strategy. Positions moved by hand have no rule of
/// their own: when they must be regenerated they start from the ridge layout.
pub fn for_strategy(strategy: LayoutStrategy) -> &'static dyn Layout {
    match strategy {
        LayoutStrategy::Ridge | LayoutStrategy::Manual => &RidgeLayout,
        LayoutStrategy::Uniform => &UniformLayout,
        LayoutStrategy::HeatSources => &HeatSourcesLayout,
        LayoutStrategy::AwayFromInlets => &AwayFromInletsLayout,
    }
}

/// Spreads `n` turbines by the strategy. Those that depend on data the model
/// lacks (heat sources without position, building without inlets) fall back
/// to the ridge layout.
pub fn place(model: &BuildingModel, n: u32, throat_cm: f64, strategy: LayoutStrategy) -> Vec<[f64; 2]> {
    for_strategy(strategy).place(model, n, throat_cm)
}

/// Like [`place`], leaving out spots too close to the turbines in `taken`
/// (those of an earlier phase): the layout is asked for more units until `n`
/// fall clear of them, or the roof runs out.
pub fn place_around(model: &BuildingModel, n: u32, throat_cm: f64, strategy: LayoutStrategy, taken: &[[f64; 2]]) -> Vec<[f64; 2]> {
    if taken.is_empty() || n == 0 {
        return place(model, n, throat_cm, strategy);
    }
    let clear = spacing(throat_cm) * 0.75;
    let free = |p: &[f64; 2]| taken.iter().all(|t| (t[0] - p[0]).hypot(t[1] - p[1]) >= clear);
    let most = roof_capacity(model, throat_cm).max(n);
    let mut best = vec![];
    for ask in n..=(n + taken.len() as u32).min(most.max(n) + taken.len() as u32) {
        let found: Vec<[f64; 2]> = place(model, ask, throat_cm, strategy).into_iter().filter(free).collect();
        if found.len() >= n as usize {
            return found.into_iter().take(n as usize).collect();
        }
        if found.len() > best.len() {
            best = found;
        }
    }
    best
}

/// Spacing between turbines of that throat (m).
fn spacing(throat_cm: f64) -> f64 {
    (SPACING_DIAMETERS * throat_cm / 100.0).max(1.5)
}

/// Most turbines that fit on the roof with the minimum spacing.
pub fn roof_capacity(model: &BuildingModel, throat_cm: f64) -> u32 {
    let (span, length) = model.span_and_ridge();
    let spacing = spacing(throat_cm);
    let per_row = ((length / spacing).floor() as u32).max(1);
    let rows = ((span / spacing).floor() as u32).max(1);
    (per_row * rows).clamp(1, 150)
}

/// Positions are given to the centimetre.
pub(crate) fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::building::tests::sample_warehouse;
    use crate::domain::building::HeatSource;

    #[test]
    fn a_later_phase_keeps_clear_of_the_turbines_already_there() {
        let m = sample_warehouse();
        let first = place(&m, 4, 50.0, LayoutStrategy::Ridge);
        let second = place_around(&m, 4, 50.0, LayoutStrategy::Ridge, &first);
        assert_eq!(second.len(), 4);
        for p in &second {
            assert!(first.iter().all(|t| (t[0] - p[0]).hypot(t[1] - p[1]) >= 1.5 * 0.75 - 1e-9), "{p:?} near {first:?}");
        }
    }

    #[test]
    fn spreads_inside_the_roof_and_near_the_ridge() {
        let m = sample_warehouse();
        for n in [1, 5, 12, 30] {
            let p = place(&m, n, 50.0, LayoutStrategy::Ridge);
            assert_eq!(p.len(), n as usize);
            for [x, y] in &p {
                assert!(*x > 0.0 && *x < 30.0 && *y > 0.0 && *y < 20.0, "{x},{y}");
            }
            // No repeated positions.
            for (i, a) in p.iter().enumerate() {
                for b in p.iter().skip(i + 1) {
                    assert!((a[0] - b[0]).abs() + (a[1] - b[1]).abs() > 0.5, "n={n}: {a:?} {b:?}");
                }
            }
        }
        let p = place(&m, 5, 50.0, LayoutStrategy::Ridge);
        assert!(p.iter().all(|[_, y]| (y - 10.0).abs() < 2.0), "{p:?}");
    }

    #[test]
    fn layout_strategies() {
        let mut m = sample_warehouse();
        m.heat_sources = vec![HeatSource { x_m: Some(24.0), y_m: Some(5.0), ..HeatSource::new("H1", "Oven", Some(12.0)) }];
        let mean = |p: &[[f64; 2]], f: &dyn Fn(&[f64; 2]) -> f64| p.iter().map(f).sum::<f64>() / p.len() as f64;
        let to_the_oven = |q: &[f64; 2]| ((q[0] - 24.0).powi(2) + (q[1] - 5.0).powi(2)).sqrt();
        let to_the_ridge = |q: &[f64; 2]| (q[1] - 10.0).abs();
        // The gate P1 is at (15, 0) and the windows on wall C (y = 20).
        let to_the_inlets = |q: &[f64; 2]| [(15.0, 0.0), (22.0, 20.0), (8.0, 20.0)].iter().map(|(x, y)| ((q[0] - x).powi(2) + (q[1] - y).powi(2)).sqrt()).fold(f64::INFINITY, f64::min);
        for strategy in [LayoutStrategy::Ridge, LayoutStrategy::Uniform, LayoutStrategy::HeatSources, LayoutStrategy::AwayFromInlets, LayoutStrategy::Manual] {
            for n in [1, 8, 20] {
                let p = place(&m, n, 50.0, strategy);
                assert_eq!(p.len(), n as usize, "{strategy:?} with {n}");
                assert!(p.iter().all(|q| q[0] > 0.0 && q[0] < 30.0 && q[1] > 0.0 && q[1] < 20.0), "{strategy:?}: {p:?}");
                for (i, a) in p.iter().enumerate() {
                    for b in p.iter().skip(i + 1) {
                        assert!((a[0] - b[0]).abs() + (a[1] - b[1]).abs() > 0.5, "{strategy:?} repeats a position");
                    }
                }
            }
        }
        let ridge = place(&m, 8, 50.0, LayoutStrategy::Ridge);
        let uniform = place(&m, 8, 50.0, LayoutStrategy::Uniform);
        let heat = place(&m, 8, 50.0, LayoutStrategy::HeatSources);
        let away = place(&m, 8, 50.0, LayoutStrategy::AwayFromInlets);
        // Each strategy does what its name says.
        assert!(mean(&ridge, &to_the_ridge) < mean(&uniform, &to_the_ridge));
        assert!(mean(&heat, &to_the_oven) < 0.6 * mean(&ridge, &to_the_oven));
        assert!(mean(&away, &to_the_inlets) > mean(&uniform, &to_the_inlets));
        // Without located heat sources, that strategy falls back to the ridge one.
        m.heat_sources.clear();
        assert_eq!(place(&m, 8, 50.0, LayoutStrategy::HeatSources), ridge);
    }

    #[test]
    fn each_strategy_selects_its_layout_and_manual_falls_back_to_ridge() {
        let mut m = sample_warehouse();
        m.heat_sources = vec![HeatSource { x_m: Some(5.0), y_m: Some(15.0), ..HeatSource::new("H1", "Oven", None) }];
        let ridge = RidgeLayout.place(&m, 6, 50.0);
        assert_eq!(for_strategy(LayoutStrategy::Ridge).place(&m, 6, 50.0), ridge);
        assert_eq!(for_strategy(LayoutStrategy::Manual).place(&m, 6, 50.0), ridge);
        assert_eq!(place(&m, 6, 50.0, LayoutStrategy::Manual), ridge);
        assert_eq!(for_strategy(LayoutStrategy::Uniform).place(&m, 6, 50.0), UniformLayout.place(&m, 6, 50.0));
        assert_eq!(for_strategy(LayoutStrategy::HeatSources).place(&m, 6, 50.0), HeatSourcesLayout.place(&m, 6, 50.0));
        assert_eq!(for_strategy(LayoutStrategy::AwayFromInlets).place(&m, 6, 50.0), AwayFromInletsLayout.place(&m, 6, 50.0));
        assert_ne!(UniformLayout.place(&m, 6, 50.0), ridge);
        assert_ne!(HeatSourcesLayout.place(&m, 6, 50.0), ridge);
        assert_ne!(AwayFromInletsLayout.place(&m, 6, 50.0), ridge);
        // A building without inlets has nothing to stay away from.
        m.openings.clear();
        assert_eq!(AwayFromInletsLayout.place(&m, 6, 50.0), ridge);
        for strategy in [LayoutStrategy::Ridge, LayoutStrategy::Uniform, LayoutStrategy::HeatSources, LayoutStrategy::AwayFromInlets, LayoutStrategy::Manual] {
            assert!(place(&m, 0, 50.0, strategy).is_empty());
        }
    }

    #[test]
    fn roof_capacity_follows_the_spacing() {
        // 31" model: 2 m between turbines on a 30 × 20 m roof.
        let m = sample_warehouse();
        assert_eq!(roof_capacity(&m, 50.0), 150);
        assert_eq!(roof_capacity(&m, 100.0), 7 * 5);
        assert_eq!(roof_capacity(&m, 2000.0), 1);
    }
}
