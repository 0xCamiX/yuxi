//! A proposal installed in two phases. The first phase takes part of the
//! complete proposal's equipment, in the same places, so the second phase only
//! adds the rest: nothing installed in the first phase moves or is wasted.

use crate::domain::building::BuildingModel;
use crate::domain::project::{LayoutStrategy, PhaseFocus, Proposal, ProposalPhase, ProposalStatus, RoofCoatingUse};

/// How many of `total` units a phase with `share` installs: at least one when
/// there is any and the share is not zero, never more than all of them.
pub fn units_for(total: usize, share: f64) -> usize {
    let share = share.clamp(0.0, 1.0);
    if total == 0 || share <= 0.0 {
        return 0;
    }
    ((total as f64 * share).round() as usize).clamp(1, total)
}

/// Which of `points` a phase keeps: `keep` of them, the closest to the heat
/// sources or spread evenly in the order they were laid out.
fn pick(points: &[(f64, f64)], keep: usize, focus: PhaseFocus, sources: &[(f64, f64)]) -> Vec<bool> {
    let n = points.len();
    if keep >= n {
        return vec![true; n];
    }
    let mut chosen = vec![false; n];
    if focus == PhaseFocus::HeatSources && !sources.is_empty() {
        let distance = |&(x, y): &(f64, f64)| sources.iter().map(|&(sx, sy)| (x - sx).hypot(y - sy)).fold(f64::INFINITY, f64::min);
        let mut order: Vec<usize> = (0..n).collect();
        order.sort_by(|&a, &b| distance(&points[a]).total_cmp(&distance(&points[b])).then(a.cmp(&b)));
        for &i in order.iter().take(keep) {
            chosen[i] = true;
        }
    } else {
        // Every unit whose share of the run crosses a whole number: evenly spread.
        for (i, c) in chosen.iter_mut().enumerate() {
            *c = (i + 1) * keep / n > i * keep / n;
        }
    }
    chosen
}

/// Plan centres of the heat sources that have been placed.
fn heat_spots(model: &BuildingModel) -> Vec<(f64, f64)> {
    model.heat_sources.iter().filter_map(|h| Some((h.x_m?, h.y_m?))).collect()
}

/// The first phase of `full`: `share` of its turbines, supply fans and inlet
/// louvers, chosen by `focus`, and the same share of its roof coating. Without
/// placed heat sources, the heat-source focus spreads the units instead.
pub fn first_phase(model: &BuildingModel, full: &Proposal, share: f64, focus: PhaseFocus) -> Proposal {
    let share = share.clamp(0.0, 1.0);
    let sources = heat_spots(model);

    // Turbines of every group are chosen together: the closest to the heat wins, whatever its model.
    let turbines: Vec<(usize, [f64; 2])> = full.groups.iter().enumerate().flat_map(|(g, group)| group.positions.iter().map(move |p| (g, *p))).collect();
    let points: Vec<(f64, f64)> = turbines.iter().map(|(_, p)| (p[0], p[1])).collect();
    let kept = pick(&points, units_for(points.len(), share), focus, &sources);
    let mut groups = vec![];
    for (g, group) in full.groups.iter().enumerate() {
        let positions: Vec<[f64; 2]> = turbines.iter().zip(&kept).filter(|((owner, _), keep)| *owner == g && **keep).map(|((_, p), _)| *p).collect();
        if positions.is_empty() {
            continue;
        }
        let mut group = group.clone();
        group.quantity = positions.len() as u32;
        group.positions = positions;
        // The units stay where the complete proposal puts them.
        group.strategy = LayoutStrategy::Manual;
        groups.push(group);
    }

    let fan_points: Vec<(f64, f64)> = full.supply_fans.iter().map(|f| model.point_on_wall(f.wall, f.position_m)).collect();
    let kept = pick(&fan_points, units_for(fan_points.len(), share), focus, &sources);
    let supply_fans = full.supply_fans.iter().zip(&kept).filter(|(_, k)| **k).map(|(f, _)| f.clone()).collect();

    let louver_points: Vec<(f64, f64)> = full.inlet_louvers.iter().map(|o| model.point_on_wall(o.wall, o.position_m)).collect();
    let kept = pick(&louver_points, units_for(louver_points.len(), share), focus, &sources);
    let inlet_louvers = full.inlet_louvers.iter().zip(&kept).filter(|(_, k)| **k).map(|(o, _)| o.clone()).collect();

    let roof_coating = full.roof_coating.as_ref().filter(|_| share > 0.0).map(|c| RoofCoatingUse { coating_id: c.coating_id.clone(), coverage: c.coverage * share });

    Proposal {
        id: String::new(),
        title: String::new(),
        status: ProposalStatus::Draft,
        groups,
        inlet_louvers,
        supply_fans,
        roof_coating,
        note: String::new(),
        phase: Some(ProposalPhase { of: full.id.clone(), share, focus }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::building::tests::{opening, sample_warehouse};
    use crate::domain::building::{HeatSource, OpeningKind, SupplyFan, WallId};
    use crate::domain::project::TurbineGroup;
    use crate::engine::layout;

    fn full(model: &BuildingModel, turbines: u32) -> Proposal {
        Proposal {
            id: "P1".into(),
            title: "Complete".into(),
            groups: vec![TurbineGroup { model_id: "turbine-31".into(), quantity: turbines, neck_height_m: 0.3, strategy: LayoutStrategy::Uniform, positions: layout::place(model, turbines, 50.0, LayoutStrategy::Uniform), base_id: None }],
            inlet_louvers: (0..4).map(|i| opening(&format!("R{i}"), OpeningKind::Louver, WallId::A, 3.0 + 8.0 * i as f64, 1.0, 1.0, 1.0, 1.0)).collect(),
            supply_fans: (0..4)
                .map(|i| SupplyFan { id: format!("I{}", i + 1), wall: if i < 2 { WallId::B } else { WallId::D }, position_m: 5.0 + 10.0 * (i % 2) as f64, height_m: 2.5, diameter_cm: 60.0, flow_m3h: 8000.0, price: None, model_id: None })
                .collect(),
            roof_coating: Some(RoofCoatingUse { coating_id: "coating-thermal".into(), coverage: 1.0 }),
            ..Default::default()
        }
    }

    fn oven_at(x: f64, y: f64) -> HeatSource {
        HeatSource { x_m: Some(x), y_m: Some(y), ..HeatSource::new("F1", "Oven", Some(40.0)) }
    }

    #[test]
    fn half_of_the_equipment_in_the_same_places() {
        let m = sample_warehouse();
        let p = full(&m, 10);
        let first = first_phase(&m, &p, 0.5, PhaseFocus::Spread);
        assert_eq!((first.total_turbines(), first.supply_fans.len(), first.inlet_louvers.len()), (5, 2, 2));
        assert_eq!(first.groups[0].positions.len(), 5);
        assert_eq!(first.groups[0].strategy, LayoutStrategy::Manual);
        assert!(first.groups[0].positions.iter().all(|x| p.groups[0].positions.contains(x)), "every unit of the first phase stays for the second");
        assert_eq!(first.roof_coating.as_ref().map(|c| c.coverage), Some(0.5));
        assert_eq!(first.phase, Some(ProposalPhase { of: "P1".into(), share: 0.5, focus: PhaseFocus::Spread }));
        assert_eq!((first.id.as_str(), first.status), ("", ProposalStatus::Draft));
    }

    #[test]
    fn the_heat_focus_takes_the_units_closest_to_the_sources() {
        let mut m = sample_warehouse();
        // An oven by wall B (x = 30): the first phase gathers there.
        m.heat_sources = vec![oven_at(27.0, 5.0)];
        let p = full(&m, 10);
        let first = first_phase(&m, &p, 0.5, PhaseFocus::HeatSources);
        let mean_x = first.groups[0].positions.iter().map(|q| q[0]).sum::<f64>() / 5.0;
        let all_x = p.groups[0].positions.iter().map(|q| q[0]).sum::<f64>() / 10.0;
        assert!(mean_x > all_x + 5.0, "{mean_x} vs {all_x}");
        assert!(first.supply_fans.iter().all(|f| f.wall == WallId::B), "{:?}", first.supply_fans);
        // Without placed sources, the same focus spreads the units.
        m.heat_sources[0].x_m = None;
        assert_eq!(first_phase(&m, &p, 0.5, PhaseFocus::HeatSources).groups, first_phase(&m, &p, 0.5, PhaseFocus::Spread).groups);
    }

    #[test]
    fn a_phase_never_comes_out_empty_or_bigger_than_the_whole() {
        assert_eq!((units_for(0, 0.5), units_for(3, 0.1), units_for(3, 0.5), units_for(4, 1.0), units_for(4, 0.0)), (0, 1, 2, 4, 0));
        let m = sample_warehouse();
        let p = full(&m, 3);
        let first = first_phase(&m, &p, 2.0, PhaseFocus::Spread);
        assert_eq!(first.total_turbines(), 3);
        assert_eq!(first.phase.unwrap().share, 1.0);
    }
}
