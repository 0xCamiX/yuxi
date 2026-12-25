//! A proposal installed in two phases. The first phase takes part of the
//! complete proposal's equipment, in the same places, so the second phase only
//! adds the rest: nothing installed in the first phase moves or is wasted.

use crate::domain::building::{BuildingModel, RidgeAxis};
use crate::domain::project::{LayoutStrategy, PhaseFocus, Project, Proposal, ProposalPhase, ProposalStatus, RoofCoatingUse, TurbineGroup};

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
/// sources, those of one end of the building (along `along`, 0 for x and 1
/// for y), or spread evenly in the order they were laid out.
fn pick(points: &[(f64, f64)], keep: usize, focus: PhaseFocus, sources: &[(f64, f64)], along: usize) -> Vec<bool> {
    let n = points.len();
    if keep >= n {
        return vec![true; n];
    }
    let mut chosen = vec![false; n];
    if focus == PhaseFocus::Half {
        let at = |&(x, y): &(f64, f64)| if along == 0 { x } else { y };
        let mut order: Vec<usize> = (0..n).collect();
        order.sort_by(|&a, &b| at(&points[a]).total_cmp(&at(&points[b])).then(a.cmp(&b)));
        // The end nearest the heat sources goes first; without them, the start of the axis.
        if !sources.is_empty() {
            let heat = sources.iter().map(at).sum::<f64>() / sources.len() as f64;
            let low = order.iter().take(keep).map(|&i| at(&points[i])).sum::<f64>() / keep.max(1) as f64;
            let high = order.iter().rev().take(keep).map(|&i| at(&points[i])).sum::<f64>() / keep.max(1) as f64;
            if (high - heat).abs() < (low - heat).abs() {
                order.reverse();
            }
        }
        for &i in order.iter().take(keep) {
            chosen[i] = true;
        }
    } else if focus == PhaseFocus::HeatSources && !sources.is_empty() {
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
    let along = if model.roof.ridge_axis == RidgeAxis::Width { 1 } else { 0 };

    // Turbines of every group are chosen together: the closest to the heat wins, whatever its model.
    let turbines: Vec<(usize, [f64; 2])> = full.groups.iter().enumerate().flat_map(|(g, group)| group.positions.iter().map(move |p| (g, *p))).collect();
    let points: Vec<(f64, f64)> = turbines.iter().map(|(_, p)| (p[0], p[1])).collect();
    let kept = pick(&points, units_for(points.len(), share), focus, &sources, along);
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
    let kept = pick(&fan_points, units_for(fan_points.len(), share), focus, &sources, along);
    let supply_fans = full.supply_fans.iter().zip(&kept).filter(|(_, k)| **k).map(|(f, _)| f.clone()).collect();

    let louver_points: Vec<(f64, f64)> = full.inlet_louvers.iter().map(|o| model.point_on_wall(o.wall, o.position_m)).collect();
    let kept = pick(&louver_points, units_for(louver_points.len(), share), focus, &sources, along);
    let inlet_louvers = full.inlet_louvers.iter().zip(&kept).filter(|(_, k)| **k).map(|(o, _)| o.clone()).collect();

    let roof_coating = full.roof_coating.as_ref().filter(|_| share > 0.0).map(|c| RoofCoatingUse { coating_id: c.coating_id.clone(), coverage: c.coverage * share });

    Proposal {
        id: String::new(),
        title: String::new(),
        status: ProposalStatus::Draft,
        groups,
        inlet_louvers,
        supply_fans,
        // Changing what is on site needs no equipment: it is done from the first phase.
        installed_fans: full.installed_fans.clone(),
        roof_coating,
        includes_labor: full.includes_labor,
        note: String::new(),
        phase: Some(ProposalPhase { of: full.id.clone(), share, focus }),
    }
}

/// Two units closer than this (in plan, along the wall or in height) are the same unit.
const SAME_SPOT_M: f64 = 0.25;

/// The phases of the project that `active` belongs to: its first phase and the
/// complete proposal, whether `active` is one or the other.
pub fn pair<'a>(project: &'a Project, active: &Proposal) -> Option<(&'a Proposal, &'a Proposal)> {
    match &active.phase {
        Some(phase) => {
            let first = project.proposals.iter().find(|p| p.id == active.id)?;
            let complete = project.proposals.iter().find(|p| p.id == phase.of)?;
            Some((first, complete))
        }
        None => {
            let first = project.proposals.iter().find(|p| p.phase.as_ref().is_some_and(|x| x.of == active.id))?;
            let complete = project.proposals.iter().find(|p| p.id == active.id)?;
            Some((first, complete))
        }
    }
}

/// Which of `all` are not matched, one to one, by a unit of `taken`.
fn unmatched<T>(all: &[T], taken: &[T], same: impl Fn(&T, &T) -> bool) -> Vec<bool> {
    let mut used = vec![false; taken.len()];
    all.iter()
        .map(|unit| match taken.iter().enumerate().position(|(i, t)| !used[i] && same(unit, t)) {
            Some(i) => {
                used[i] = true;
                false
            }
            None => true,
        })
        .collect()
}

fn turbines_of(p: &Proposal) -> Vec<(&str, [f64; 2])> {
    p.groups.iter().flat_map(|g| g.positions.iter().map(move |q| (g.model_id.as_str(), *q))).collect()
}

fn same_turbine(a: &(&str, [f64; 2]), b: &(&str, [f64; 2])) -> bool {
    a.0 == b.0 && (a.1[0] - b.1[0]).hypot(a.1[1] - b.1[1]) < SAME_SPOT_M
}

/// The second phase: what `complete` adds to `first`. Units of the complete
/// proposal that phase 1 already installs in the same place are left out.
pub fn second_phase(first: &Proposal, complete: &Proposal) -> Proposal {
    let all = turbines_of(complete);
    let rest = unmatched(&all, &turbines_of(first), same_turbine);
    // `all` lists the units group after group, so each group takes its own slice.
    let mut groups = vec![];
    let mut offset = 0;
    for group in &complete.groups {
        let n = group.positions.len();
        let positions: Vec<[f64; 2]> = group.positions.iter().zip(&rest[offset..offset + n]).filter(|(_, r)| **r).map(|(q, _)| *q).collect();
        offset += n;
        if !positions.is_empty() {
            groups.push(TurbineGroup { quantity: positions.len() as u32, positions, strategy: LayoutStrategy::Manual, ..group.clone() });
        }
    }
    let fans = unmatched(&complete.supply_fans, &first.supply_fans, |a, b| a.wall == b.wall && (a.position_m - b.position_m).abs() < SAME_SPOT_M && (a.height_m - b.height_m).abs() < SAME_SPOT_M);
    let louvers = unmatched(&complete.inlet_louvers, &first.inlet_louvers, |a, b| a.wall == b.wall && (a.position_m - b.position_m).abs() < SAME_SPOT_M);
    let coverage = |p: &Proposal| p.roof_coating.as_ref().map_or(0.0, |c| c.coverage.clamp(0.0, 1.0));
    let paint = coverage(complete) - coverage(first);
    Proposal {
        id: String::new(),
        title: String::new(),
        status: ProposalStatus::Draft,
        groups,
        inlet_louvers: complete.inlet_louvers.iter().zip(&louvers).filter(|(_, r)| **r).map(|(o, _)| o.clone()).collect(),
        supply_fans: complete.supply_fans.iter().zip(&fans).filter(|(_, r)| **r).map(|(f, _)| f.clone()).collect(),
        installed_fans: complete.installed_fans.iter().filter(|c| !first.installed_fans.contains(c)).cloned().collect(),
        roof_coating: complete.roof_coating.as_ref().filter(|_| paint > 1e-6).map(|c| RoofCoatingUse { coating_id: c.coating_id.clone(), coverage: paint }),
        includes_labor: complete.includes_labor,
        note: String::new(),
        phase: None,
    }
}

/// Units of phase 1 that the complete proposal does not have in the same
/// place: moved or added by hand. Phase 2 does not account for them.
pub fn stray_units(first: &Proposal, complete: &Proposal) -> usize {
    let turbines = unmatched(&turbines_of(first), &turbines_of(complete), same_turbine).into_iter().filter(|x| *x).count();
    let fans = unmatched(&first.supply_fans, &complete.supply_fans, |a, b| a.wall == b.wall && (a.position_m - b.position_m).abs() < SAME_SPOT_M && (a.height_m - b.height_m).abs() < SAME_SPOT_M).into_iter().filter(|x| *x).count();
    let louvers = unmatched(&first.inlet_louvers, &complete.inlet_louvers, |a, b| a.wall == b.wall && (a.position_m - b.position_m).abs() < SAME_SPOT_M).into_iter().filter(|x| *x).count();
    turbines + fans + louvers
}

/// The building once both phases are in: the complete proposal plus whatever
/// phase 1 installs where the complete proposal has nothing (moved or added by
/// hand), since nothing of phase 1 is taken down.
pub fn complete_stage(first: &Proposal, complete: &Proposal) -> Proposal {
    let extra = second_phase(complete, first);
    let mut out = complete.clone();
    out.installed_fans.extend(extra.installed_fans.into_iter().filter(|c| !complete.installed_fans.iter().any(|x| x.id == c.id)));
    for group in extra.groups {
        match out.groups.iter_mut().find(|g| g.model_id == group.model_id && g.neck_height_m == group.neck_height_m && g.base_id == group.base_id) {
            Some(g) => {
                g.positions.extend(group.positions);
                g.quantity = g.positions.len() as u32;
                g.strategy = LayoutStrategy::Manual;
            }
            None => out.groups.push(group),
        }
    }
    // Ids stay unique: a fan or louver moved in phase 1 keeps the id of the one it came from.
    let unique = |id: &str, taken: &dyn Fn(&str) -> bool| (1..).map(|n| format!("{id}-{n}")).find(|c| !taken(c)).unwrap_or_default();
    for mut fan in extra.supply_fans {
        if out.supply_fans.iter().any(|f| f.id == fan.id) {
            fan.id = unique(&fan.id, &|c| out.supply_fans.iter().any(|f| f.id == c));
        }
        out.supply_fans.push(fan);
    }
    for mut louver in extra.inlet_louvers {
        if out.inlet_louvers.iter().any(|o| o.id == louver.id) {
            louver.id = unique(&louver.id, &|c| out.inlet_louvers.iter().any(|o| o.id == c));
        }
        out.inlet_louvers.push(louver);
    }
    if let Some(paint) = extra.roof_coating {
        match out.roof_coating.as_mut() {
            Some(c) => c.coverage = (c.coverage + paint.coverage).min(1.0),
            None => out.roof_coating = Some(paint),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::building::tests::{opening, sample_warehouse};
    use crate::domain::building::{HeatSource, OpeningKind, SupplyFan, WallId};
    use crate::domain::project::{InstalledFanChange, InstalledFanUse};
    use crate::engine::layout;

    fn full(model: &BuildingModel, turbines: u32) -> Proposal {
        Proposal {
            id: "P1".into(),
            title: "Complete".into(),
            groups: vec![TurbineGroup { model_id: "turbine-31".into(), quantity: turbines, neck_height_m: 0.3, strategy: LayoutStrategy::Uniform, positions: layout::place(model, turbines, 50.0, LayoutStrategy::Uniform), base_id: None }],
            inlet_louvers: (0..4).map(|i| opening(&format!("R{i}"), OpeningKind::Louver, WallId::A, 3.0 + 8.0 * i as f64, 1.0, 1.0, 1.0, 1.0)).collect(),
            supply_fans: (0..4)
                .map(|i| SupplyFan { id: format!("I{}", i + 1), wall: if i < 2 { WallId::B } else { WallId::D }, position_m: 5.0 + 10.0 * (i % 2) as f64, height_m: 2.5, diameter_cm: 60.0, flow_m3h: 8000.0, price: None, labor_price: None, model_id: None })
                .collect(),
            roof_coating: Some(RoofCoatingUse { coating_id: "coating-thermal".into(), coverage: 1.0 }),
            ..Default::default()
        }
    }

    fn oven_at(x: f64, y: f64) -> HeatSource {
        HeatSource { x_m: Some(x), y_m: Some(y), ..HeatSource::new("F1", "Oven", Some(40.0)) }
    }

    #[test]
    fn the_fans_on_site_change_with_the_first_phase() {
        let m = sample_warehouse();
        let change = |id: &str, use_as| InstalledFanChange { id: id.into(), use_as };
        let complete = Proposal { installed_fans: vec![change("X1", InstalledFanUse::BlowsIn), change("X2", InstalledFanUse::Suspended)], ..full(&m, 8) };
        let mut first = first_phase(&m, &complete, 0.5, PhaseFocus::Spread);
        assert_eq!(first.installed_fans, complete.installed_fans);
        // Phase 2 has nothing left to do with them, and the finished project keeps them as phase 1 left them.
        assert!(second_phase(&first, &complete).installed_fans.is_empty());
        first.installed_fans.push(change("X3", InstalledFanUse::Suspended));
        assert_eq!(complete_stage(&first, &complete).installed_fans, first.installed_fans);
        first.installed_fans.clear();
        assert_eq!(second_phase(&first, &complete).installed_fans, complete.installed_fans);
    }

    #[test]
    fn half_of_the_units_is_one_half_of_the_building() {
        let m = sample_warehouse();
        let full = Proposal { id: "P1".into(), groups: vec![TurbineGroup { model_id: "turbine-31".into(), quantity: 8, neck_height_m: 0.3, strategy: LayoutStrategy::Uniform, positions: layout::place(&m, 8, 50.0, LayoutStrategy::Uniform), base_id: None }], ..Default::default() };
        let first = first_phase(&m, &full, 0.5, PhaseFocus::Half);
        let xs: Vec<f64> = first.groups[0].positions.iter().map(|p| p[0]).collect();
        let rest: Vec<f64> = second_phase(&first, &full).groups[0].positions.iter().map(|p| p[0]).collect();
        assert_eq!((xs.len(), rest.len()), (4, 4));
        // One side of the building each: every unit of one phase is past every unit of the other.
        let (a, b) = (xs.iter().cloned().fold(f64::MIN, f64::max), rest.iter().cloned().fold(f64::MAX, f64::min));
        let (c, d) = (rest.iter().cloned().fold(f64::MIN, f64::max), xs.iter().cloned().fold(f64::MAX, f64::min));
        assert!(a <= b || c <= d, "{xs:?} {rest:?}");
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

    #[test]
    fn the_complete_stage_keeps_every_unit_of_phase_one() {
        let m = sample_warehouse();
        let p = full(&m, 10);
        let mut first = first_phase(&m, &p, 0.5, PhaseFocus::Spread);
        // Untouched, the complete stage is the complete proposal.
        assert_eq!(complete_stage(&first, &p), p);
        // Two turbines and a fan of phase 1 moved by hand: they are added on top.
        first.groups[0].positions[0][0] += 3.0;
        first.groups[0].positions[1][1] += 2.0;
        first.supply_fans[0].position_m += 4.0;
        let both = complete_stage(&first, &p);
        assert_eq!((both.total_turbines(), both.supply_fans.len(), stray_units(&first, &p)), (12, 5, 3));
        assert!(first.groups[0].positions.iter().all(|q| both.groups[0].positions.contains(q)));
        let mut ids: Vec<&str> = both.supply_fans.iter().map(|f| f.id.as_str()).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), 5, "fan ids stay unique");
        // What phase 2 adds still goes on top of phase 1 to make the complete stage.
        assert_eq!(second_phase(&first, &both).total_turbines() + first.total_turbines(), 12);
    }

    #[test]
    fn phase_two_is_what_the_complete_proposal_adds() {
        let mut m = sample_warehouse();
        m.heat_sources = vec![oven_at(27.0, 5.0)];
        let complete = full(&m, 10);
        let mut first = first_phase(&m, &complete, 0.5, PhaseFocus::HeatSources);
        first.id = "P2".into();
        let second = second_phase(&first, &complete);
        assert_eq!((second.total_turbines(), second.supply_fans.len(), second.inlet_louvers.len()), (5, 2, 2));
        assert!(second.groups[0].positions.iter().all(|q| !first.groups[0].positions.contains(q)));
        assert_eq!(second.roof_coating.as_ref().map(|c| c.coverage), Some(0.5));
        assert_eq!(stray_units(&first, &complete), 0);
        // A unit of phase 1 moved by hand is not in the complete proposal: phase 2 still installs its original.
        first.groups[0].positions[0][0] += 3.0;
        assert_eq!(stray_units(&first, &complete), 1);
        assert_eq!(second_phase(&first, &complete).total_turbines(), 6);
        // The pair is found from either proposal.
        let mut project = crate::domain::project::tests::test_project();
        project.proposals = vec![complete.clone(), first.clone()];
        assert_eq!(pair(&project, &complete).map(|(a, b)| (a.id.as_str(), b.id.as_str())), Some(("P2", "P1")));
        assert_eq!(pair(&project, &first).map(|(a, b)| (a.id.as_str(), b.id.as_str())), Some(("P2", "P1")));
        assert!(pair(&project, &Proposal { id: "P9".into(), ..Default::default() }).is_none());
    }
}
