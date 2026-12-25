//! Supply fans: where they fit in the walls, and how many of them make up for
//! the inlets a building lacks.
//!
//! A supply fan forces a flow, so in the one-zone balance only how much air
//! all of them blow in counts: the air changes grow with each unit added.
//! That is what lets the quantity be found by bisection, like the turbines.

use super::layout::round2;
use crate::domain::building::{BuildingModel, Opening, SupplyFan, WallId};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

/// Height of the centre the fans are placed at, unless the advisor asks for another.
pub const DEFAULT_HEIGHT_M: f64 = 2.5;
/// Gap between a fan and an opening, another fan or the end of the wall.
const CLEARANCE_M: f64 = 0.3;
/// Gap kept below the eave or the ceiling and above the floor.
const MARGIN_M: f64 = 0.1;
/// Most fans one sizing places.
pub const MAX_FANS: u32 = 60;

/// Which walls the fans go to.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum FanPlacement {
    /// Over every free wall, as far apart as they can stand.
    #[default]
    Spread,
    /// The wall the design wind blows on first, then the next one: the wind
    /// helps them push, and the air crosses the building with it.
    Windward,
}

/// The unit the advisor chose: its size, its flow and where it goes.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FanSpec {
    pub diameter_cm: f64,
    /// Rated flow, at no pressure. With a catalog model, its curve decides.
    pub flow_m3h: f64,
    /// Centre above the floor; `None` takes the usual height.
    #[serde(default)]
    pub height_m: Option<f64>,
    /// Price quoted by the advisor, for a fan that is not in the catalog.
    #[serde(default)]
    pub price: Option<f64>,
    /// Labour of installing one, for a fan that is not in the catalog.
    #[serde(default)]
    pub labor_price: Option<f64>,
    /// Catalog fan; its diameter and rated flow replace the ones above.
    #[serde(default)]
    pub model_id: Option<String>,
    #[serde(default)]
    pub placement: FanPlacement,
}

/// How many fans of the chosen unit reach the target, and where they go.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SupplySizing {
    pub scenario_id: String,
    pub target_ach: f64,
    /// Air changes with the proposal's other measures and no supply fans.
    pub ach_without: f64,
    /// Air changes with the fans below.
    pub ach_with: f64,
    pub quantity: u32,
    /// Most fans of this size the free stretches of the walls take.
    pub capacity: u32,
    /// Whether the target is met (already without fans, or with them).
    pub meets: bool,
    pub fans: Vec<SupplyFan>,
}

/// Height the centre of a fan of `diameter_m` can take, near `wanted`: under
/// the eave (or the ceiling) and over the floor. `None` if the wall is too low.
pub fn centre_height(model: &BuildingModel, diameter_m: f64, wanted: f64) -> Option<f64> {
    let ceiling = &model.roof.ceiling;
    let top = if ceiling.exists && ceiling.height_m > 0.0 { ceiling.height_m.min(model.envelope.eave_height_m) } else { model.envelope.eave_height_m };
    let (low, high) = (diameter_m / 2.0 + MARGIN_M, top - diameter_m / 2.0 - MARGIN_M);
    (high >= low).then(|| round2(wanted.clamp(low, high)))
}

/// The square of wall each fan already installed takes, as an opening.
pub fn installed_footprints(model: &BuildingModel) -> Vec<Opening> {
    model
        .existing_ventilation
        .iter()
        .filter_map(|v| {
            let wall = v.fan_wall()?;
            let d = v.fan_diameter_m();
            Some(v.wall_spots(model).into_iter().map(move |s| Opening { wall, position_m: s.position_m, width_m: d, height_m: d, sill_height_m: (s.height_m - d / 2.0).max(0.0), ..SupplyFan::footprint_like() }))
        })
        .flatten()
        .collect()
}

/// Stretches of the exterior walls a fan whose ring spans `bottom` to `top`
/// can take: clear of the wall ends and of every opening at that height.
fn free_stretches(model: &BuildingModel, extra: &[Opening], bottom: f64, top: f64) -> Vec<(WallId, f64, f64)> {
    let installed = installed_footprints(model);
    let mut stretches = vec![];
    for id in WallId::ALL.into_iter().filter(|id| !model.walls.get(*id).party_wall) {
        let length = model.wall_length(id);
        let mut taken: Vec<(f64, f64)> = model
            .openings
            .iter()
            .chain(extra)
            .chain(&installed)
            .filter(|o| o.wall == id && o.sill_height_m < top + CLEARANCE_M && o.sill_height_m + o.height_m > bottom - CLEARANCE_M)
            .map(|o| (o.position_m - o.width_m / 2.0 - CLEARANCE_M, o.position_m + o.width_m / 2.0 + CLEARANCE_M))
            .collect();
        taken.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut from = CLEARANCE_M;
        for (start, end) in taken {
            if start > from {
                stretches.push((id, from, start));
            }
            from = from.max(end);
        }
        if length - CLEARANCE_M > from {
            stretches.push((id, from, length - CLEARANCE_M));
        }
    }
    stretches
}

/// Fans of `diameter_m` that fit side by side in a stretch of `length`.
fn fits(length: f64, diameter_m: f64) -> u32 {
    if diameter_m <= 0.0 {
        return 0;
    }
    ((length + CLEARANCE_M) / (diameter_m + CLEARANCE_M)).floor().max(0.0) as u32
}

/// Most fans of the chosen size the exterior walls take at its height.
pub fn capacity(model: &BuildingModel, extra: &[Opening], spec: &FanSpec) -> u32 {
    let d = spec.diameter_cm / 100.0;
    let Some(z) = centre_height(model, d, spec.height_m.unwrap_or(DEFAULT_HEIGHT_M)) else {
        return 0;
    };
    free_stretches(model, extra, z - d / 2.0, z + d / 2.0).iter().map(|(_, a, b)| fits(b - a, d)).sum::<u32>().min(MAX_FANS)
}

/// `n` fans of the chosen unit over the free stretches of the exterior walls:
/// each new one goes to the stretch where the fans would stand furthest apart.
/// With `Windward`, the walls of `wind_order` (the windward one first) are
/// filled one after the other. They dodge every opening at their height and
/// the proposal's louvers (`extra`). Fewer than `n` come back when the walls
/// take no more.
pub fn place(model: &BuildingModel, extra: &[Opening], n: u32, spec: &FanSpec, wind_order: &[WallId]) -> Vec<SupplyFan> {
    let d = spec.diameter_cm / 100.0;
    let Some(z) = centre_height(model, d, spec.height_m.unwrap_or(DEFAULT_HEIGHT_M)) else {
        return vec![];
    };
    let stretches = free_stretches(model, extra, z - d / 2.0, z + d / 2.0);
    let room: Vec<u32> = stretches.iter().map(|(_, a, b)| fits(b - a, d)).collect();
    // Lower rank is filled first; spread over every wall, they all rank the same.
    let rank: Vec<usize> = stretches
        .iter()
        .map(|(wall, _, _)| match spec.placement {
            FanPlacement::Windward => wind_order.iter().position(|w| w == wall).unwrap_or(wind_order.len()),
            FanPlacement::Spread => 0,
        })
        .collect();
    let mut count = vec![0u32; stretches.len()];
    for _ in 0..n.min(MAX_FANS) {
        let free: Vec<usize> = (0..stretches.len()).filter(|&i| count[i] < room[i]).collect();
        let first = free.iter().map(|&i| rank[i]).min();
        let best = free.into_iter().filter(|&i| Some(rank[i]) == first).max_by(|&i, &j| {
            let spread = |k: usize| (stretches[k].2 - stretches[k].1) / (count[k] + 1) as f64;
            spread(i).total_cmp(&spread(j))
        });
        match best {
            Some(i) => count[i] += 1,
            None => break,
        }
    }

    let taken: HashSet<&str> = model.openings.iter().chain(extra).map(|o| o.id.as_str()).collect();
    let mut ids = (1..).map(|k| format!("I{k}")).filter(|id| !taken.contains(id.as_str()));
    let mut fans = vec![];
    for ((wall, start, end), k) in stretches.iter().zip(&count) {
        for i in 0..*k {
            fans.push(SupplyFan {
                id: ids.next().unwrap_or_default(),
                wall: *wall,
                position_m: round2(start + (end - start) * (i as f64 + 0.5) / *k as f64),
                height_m: z,
                diameter_cm: spec.diameter_cm,
                flow_m3h: spec.flow_m3h,
                price: spec.price.filter(|_| spec.model_id.is_none()),
                labor_price: spec.labor_price.filter(|_| spec.model_id.is_none()),
                model_id: spec.model_id.clone(),
            });
        }
    }
    fans
}

/// Smallest number of fans of the chosen unit that is enough. `run` simulates
/// the design scenario with the proposal's other measures and the given fans:
/// it returns the air changes and whether they are enough (the target is met
/// and no extractor lets air in). Without a way to meet it, the walls are
/// filled and the result says so.
pub fn size(model: &BuildingModel, extra: &[Opening], spec: &FanSpec, wind_order: &[WallId], scenario_id: &str, target_ach: f64, run: impl Fn(&[SupplyFan]) -> (f64, bool)) -> SupplySizing {
    let (ach_without, enough_without) = run(&[]);
    let cap = if spec.flow_m3h > 0.0 { capacity(model, extra, spec) } else { 0 };
    let result = |fans: Vec<SupplyFan>, ach_with: f64, meets: bool| SupplySizing {
        scenario_id: scenario_id.to_string(),
        target_ach,
        ach_without,
        ach_with,
        quantity: fans.len() as u32,
        capacity: cap,
        meets,
        fans,
    };
    if enough_without || cap == 0 {
        return result(vec![], ach_without, enough_without);
    }
    let most = place(model, extra, cap, spec, wind_order);
    let (ach_most, enough) = run(&most);
    if !enough {
        return result(most, ach_most, false);
    }
    // The air changes grow with the quantity: bisection on the first that complies.
    let (mut lo, mut hi) = (0u32, cap);
    let mut best = (most, ach_most);
    while hi - lo > 1 {
        let mid = (lo + hi) / 2;
        let fans = place(model, extra, mid, spec, wind_order);
        let (reached, enough) = run(&fans);
        if enough {
            hi = mid;
            best = (fans, reached);
        } else {
            lo = mid;
        }
    }
    result(best.0, best.1, true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::building::tests::{opening, sample_warehouse};
    use crate::domain::building::{Ceiling, CeilingConnection, OpeningKind};
    use crate::domain::project::tests::test_scenario;
    use crate::domain::project::InternalLoads;
    use crate::engine::network::tests::site;
    use crate::engine::network::{simulate, SimInput};

    fn spec(diameter_cm: f64, flow_m3h: f64) -> FanSpec {
        FanSpec { diameter_cm, flow_m3h, height_m: None, price: Some(450.0), labor_price: None, model_id: None, placement: FanPlacement::Spread }
    }

    fn ach_of(m: &BuildingModel, fans: &[SupplyFan]) -> f64 {
        let mut sc = test_scenario(0.0, 28.0, 750.0);
        sc.opening_states.insert("P1".into(), 0.05);
        simulate(&SimInput { model: m, site: site(), scenario: &sc, loads: &InternalLoads::default(), turbines: &[], extra_louvers: &[], supply_fans: fans, fan_models: &[], roof_absorptance: None }).ach
    }

    #[test]
    fn fans_dodge_the_openings_and_the_party_walls() {
        let mut m = sample_warehouse();
        m.walls.b.party_wall = true;
        m.openings.push(opening("V3", OpeningKind::Window, WallId::A, 5.0, 3.0, 1.5, 1.8, 0.5));
        let fans = place(&m, &[], 12, &spec(60.0, 8000.0), &[]);
        assert_eq!(fans.len(), 12);
        for f in &fans {
            assert_ne!(f.wall, WallId::B);
            assert_eq!((f.height_m, f.diameter_cm, f.flow_m3h, f.price), (2.5, 60.0, 8000.0, Some(450.0)));
            let length = m.wall_length(f.wall);
            assert!(f.position_m - 0.3 >= 0.3 - 1e-9 && f.position_m + 0.3 <= length - 0.3 + 1e-9, "{f:?}");
            for o in m.openings.iter().filter(|o| o.wall == f.wall && o.sill_height_m < f.height_m + 0.3 && o.sill_height_m + o.height_m > f.height_m - 0.3) {
                assert!((f.position_m - o.position_m).abs() >= o.width_m / 2.0 + 0.3 + 0.3 - 1e-9, "{} hits {}", f.id, o.id);
            }
        }
        // Two fans never overlap on the same wall.
        for (i, a) in fans.iter().enumerate() {
            for b in fans.iter().skip(i + 1).filter(|b| b.wall == a.wall) {
                assert!((a.position_m - b.position_m).abs() >= 0.6 - 1e-9);
            }
        }
        let ids: HashSet<&str> = fans.iter().map(|f| f.id.as_str()).collect();
        assert_eq!(ids.len(), 12);
    }

    #[test]
    fn new_fans_dodge_the_ones_already_installed() {
        use crate::domain::building::{DataOrigin, ExistingVentKind, ExistingVentilation, WallSpot};
        let mut m = sample_warehouse();
        for id in [WallId::A, WallId::C, WallId::D] {
            m.walls.get_mut(id).party_wall = true;
        }
        let free = capacity(&m, &[], &spec(60.0, 8000.0));
        m.existing_ventilation.push(ExistingVentilation {
            id: "X1".into(),
            kind: ExistingVentKind::SupplyFan,
            quantity: 1,
            description: String::new(),
            throat_cm: None,
            area_m2: None,
            flow_m3h: Some(5000.0),
            wall: Some(WallId::B),
            spots: vec![WallSpot { position_m: 10.0, height_m: 2.5 }],
            diameter_cm: Some(60.0),
            on_roof: false,
            roof_spots: vec![],
            confidence: 1.0,
            photos: vec![],
            origin: DataOrigin::Advisor,
        });
        assert!(capacity(&m, &[], &spec(60.0, 8000.0)) < free);
        for f in place(&m, &[], 60, &spec(60.0, 8000.0), &[]) {
            assert!((f.position_m - 10.0).abs() >= 0.3 + 0.3 + 0.3 - 1e-9, "{f:?} hits X1");
        }
        // An exhaust fan at that height takes its place on the wall too; on the roof it leaves it free.
        m.existing_ventilation[0].kind = ExistingVentKind::ExhaustFan;
        assert!(capacity(&m, &[], &spec(60.0, 8000.0)) < free);
        m.existing_ventilation[0].on_roof = true;
        assert_eq!(capacity(&m, &[], &spec(60.0, 8000.0)), free);
    }

    #[test]
    fn the_walls_take_a_limited_number_of_fans() {
        let mut m = sample_warehouse();
        for id in [WallId::B, WallId::C, WallId::D] {
            m.walls.get_mut(id).party_wall = true;
        }
        // Wall A, 30 m with the 4 m gate in the middle: two stretches of 12.4 m,
        // 0.9 m per fan of 60 cm.
        let cap = capacity(&m, &[], &spec(60.0, 8000.0));
        assert_eq!(cap, 28);
        assert_eq!(place(&m, &[], 100, &spec(60.0, 8000.0), &[]).len(), 28);
        // A ceiling at 1 m leaves no room for a 1 m fan.
        m.roof.ceiling = Ceiling { exists: true, height_m: 1.0, connection: CeilingConnection::Grilles, grille_area_m2: 2.0, grilles: vec![] };
        assert_eq!(capacity(&m, &[], &spec(100.0, 20000.0)), 0);
        assert_eq!(centre_height(&m, 0.5, 2.5), Some(0.65));
    }

    #[test]
    fn windward_fills_the_wall_the_wind_blows_on_first() {
        let m = sample_warehouse();
        let windward = FanSpec { placement: FanPlacement::Windward, ..spec(60.0, 8000.0) };
        // Wall D can take 20 fans of 60 cm (its 20 m minus the ends): 5 all go there.
        let fans = place(&m, &[], 5, &windward, &[WallId::D, WallId::A, WallId::C, WallId::B]);
        assert!(fans.iter().all(|f| f.wall == WallId::D), "{fans:?}");
        // More than it takes: the rest go to the next wall in the order.
        let room_d = place(&m, &[], 60, &windward, &[WallId::D]).iter().filter(|f| f.wall == WallId::D).count();
        let fans = place(&m, &[], room_d as u32 + 3, &windward, &[WallId::D, WallId::B, WallId::A, WallId::C]);
        assert_eq!((fans.iter().filter(|f| f.wall == WallId::D).count(), fans.iter().filter(|f| f.wall == WallId::B).count()), (room_d, 3));
        // Spread ignores the order.
        let spread = place(&m, &[], 8, &spec(60.0, 8000.0), &[WallId::D]);
        assert!(spread.iter().any(|f| f.wall != WallId::D));
    }

    #[test]
    fn sizing_finds_the_fewest_fans_that_reach_the_target() {
        let m = sample_warehouse();
        let target = 6.0;
        let run = |fans: &[SupplyFan]| (ach_of(&m, fans), ach_of(&m, fans) >= target);
        let s = size(&m, &[], &spec(60.0, 8000.0), &[], "calm", target, run);
        assert!(s.ach_without < target, "{s:?}");
        assert!(s.meets && s.ach_with >= target, "{s:?}");
        assert_eq!(s.quantity as usize, s.fans.len());
        // One fan fewer falls short.
        let fewer = place(&m, &[], s.quantity - 1, &spec(60.0, 8000.0), &[]);
        assert!(ach_of(&m, &fewer) < target);
        // Already compliant: no fans.
        let none = size(&m, &[], &spec(60.0, 8000.0), &[], "calm", 0.1, |fans| (ach_of(&m, fans), ach_of(&m, fans) >= 0.1));
        assert_eq!((none.quantity, none.meets), (0, true));
        // Out of reach: the walls are filled and it says so.
        let small = size(&m, &[], &spec(30.0, 200.0), &[], "calm", target, run);
        assert_eq!((small.quantity, small.meets), (small.capacity, false));
        assert!(small.ach_with > small.ach_without);
    }
}
