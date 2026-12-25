//! Engine level 1: flow network with mass and energy balance.
//!
//! The building is one zone of well-mixed air (two if there is a ceiling: room
//! and attic). Each opening, each turbine and each grille is a path that joins
//! a zone with the outside or with the other zone. The engine looks for the
//! indoor pressure at which the mass that enters equals the mass that leaves,
//! and the temperature at which the heat that enters equals the heat that
//! leaves; it repeats until it converges.
//!
//! Conventions:
//! - The pressure of each zone is expressed at floor level, relative to the
//!   outdoor pressure at that same level. With height it changes with the
//!   density of its air.
//! - A path is positive from its zone towards the other end.
//! - Tall openings are split into horizontal strips, so a door can let air in
//!   at the bottom and out at the top when there is only stack effect.

use super::physics::{self, AIR_CP, AIR_R, GRAVITY};
use super::roof::RoofThermal;
use crate::domain::building::{BuildingModel, CeilingConnection, ExistingVentKind, Opening, OpeningKind, RidgeAxis, SupplyFan, WallId};
use crate::domain::catalog::{self, Catalog, CurvePoint, FanModel, TurbineModel};
use crate::domain::message::{self, keys, Message};
use crate::domain::project::{InternalLoads, Scenario, Shelter, Terrain};
use crate::domain::settings::Locale;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const ENGINE_VERSION: &str = "1.2.0";

/// Discharge coefficient of windows, doors and gates.
pub const OPENING_CD: f64 = 0.65;
/// Free-area share of a louver or lattice relative to its opening.
pub const LOUVER_FREE_AREA: f64 = 0.5;
/// Flow reduction by an insect screen.
pub const INSECT_SCREEN_FACTOR: f64 = 0.6;
/// Flow reduction by security bars.
pub const SECURITY_BARS_FACTOR: f64 = 0.9;
/// Discharge coefficient of a roof opening without a turbine.
pub const ROOF_OPENING_CD: f64 = 0.6;
/// Convection plus radiation on the inner face of the roof (W/m²·K).
pub const INTERIOR_H: f64 = 8.0;
/// Coupling of the air with the floor mass (W/m²·K): admittance of a concrete
/// slab in series with its air film. The floor absorbs heat by day.
pub const FLOOR_H: f64 = 3.5;
/// Friction factor of the turbine's neck or duct.
pub const DUCT_FRICTION: f64 = 0.02;
/// Entry loss of a duct that starts at the ceiling.
pub const DUCT_ENTRY_K: f64 = 0.5;
/// Overpressure above which supply fans no longer deliver their rated flow (Pa).
pub const SUPPLY_FAN_PRESSURE_LIMIT_PA: f64 = 25.0;
/// Share of its rated flow below which a catalog fan's operating point is reported.
pub const SUPPLY_FAN_LOW_SHARE: f64 = 0.8;
const STRIP_HEIGHT: f64 = 0.5;
const MAX_TEMP_RISE: f64 = 45.0;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Site {
    pub altitude_m: f64,
    pub terrain: Terrain,
    pub shelter: Shelter,
}

#[derive(Clone, Debug)]
pub struct InstalledTurbine {
    pub model: TurbineModel,
    pub quantity: u32,
    pub neck_height_m: f64,
    /// Plan position of each unit. With it, each turbine works at the real
    /// height of the roof at its place; empty, all are assumed at the top.
    pub positions: Vec<[f64; 2]>,
}

pub struct SimInput<'a> {
    pub model: &'a BuildingModel,
    pub site: Site,
    pub scenario: &'a Scenario,
    pub loads: &'a InternalLoads,
    /// Turbines of the proposal. Empty for the current situation.
    pub turbines: &'a [InstalledTurbine],
    /// Air inlets the proposal adds.
    pub extra_louvers: &'a [Opening],
    /// Fans in the walls that blow outdoor air in.
    pub supply_fans: &'a [SupplyFan],
    /// Catalog models of those fans that name one; a fan whose model is not
    /// here blows its rated flow whatever the pressure.
    pub fan_models: &'a [FanModel],
    /// Share of the sun the roof absorbs: calibrated to a measurement or
    /// lowered by a coating. `None` takes it from the tone of the roofing.
    pub roof_absorptance: Option<f64>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PathKind {
    Opening,
    ProposedLouver,
    Turbine,
    Existing,
    Ceiling,
    SupplyFan,
}

/// Id of the path that stands for the ceiling grilles.
pub const CEILING_PATH_ID: &str = "ceiling";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PathResult {
    /// Opening id, turbine model id, existing-ventilation id, supply-fan id, or `ceiling`.
    pub id: String,
    pub kind: PathKind,
    /// Set for wall openings, proposed louvers and supply fans.
    pub opening_kind: Option<OpeningKind>,
    pub wall: Option<WallId>,
    /// Set for turbines and existing ventilation.
    pub quantity: Option<u32>,
    /// Catalog model name, or the description of an existing element.
    pub name: Option<String>,
    pub existing_kind: Option<ExistingVentKind>,
    /// Air that enters the building through this element (m³/h).
    pub inflow_m3h: f64,
    /// Air that leaves the building through this element (m³/h).
    pub outflow_m3h: f64,
    pub effective_area_m2: f64,
    pub height_m: f64,
    pub cp: Option<f64>,
    /// Net flow of each turbine that has its place on the roof, in the order of
    /// its positions (m³/h, positive enters): the ones lower on the slope can
    /// let air in while the others take it out.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub unit_flows_m3h: Vec<f64>,
}

/// Coefficients and intermediate values, to be able to defend each result.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Assumptions {
    pub outdoor_density: f64,
    pub indoor_density: f64,
    /// Wind at the mean height of the roof: the reference of the pressure coefficients.
    pub roof_wind_ms: f64,
    pub turbine_wind_ms: f64,
    pub dynamic_pressure_pa: f64,
    pub wall_cp: BTreeMap<String, f64>,
    pub opening_cd: f64,
    pub roof_u_value: f64,
    pub exterior_film_coefficient: f64,
    pub sol_air_temp_c: f64,
    pub floor_mass_temp_c: f64,
    pub turbine_suction_pa: BTreeMap<String, f64>,
    pub spin_fraction: BTreeMap<String, f64>,
}

/// Heat one source of the model releases in a scenario.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HeatSourceResult {
    pub id: String,
    /// With everything running; the balance scales it by the occupancy.
    pub power_kw: f64,
    /// Derived from the temperature measured on its surface, not from a nameplate.
    pub from_temperature: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SimResult {
    pub scenario_id: String,
    pub outdoor_temp_c: f64,
    pub indoor_temp_c: f64,
    pub attic_temp_c: Option<f64>,
    /// Outdoor air that enters the occupied space through the openings and the
    /// supply fans. What comes in backwards through an extractor is left out.
    pub fresh_air_m3h: f64,
    /// Outdoor air that comes in through the wind turbines, which then work
    /// backwards: the building is asked for more air than its inlets let in.
    #[serde(default)]
    pub reversed_m3h: f64,
    pub ach: f64,
    pub minutes_per_air_change: Option<f64>,
    /// Air that leaves through the proposal's turbines.
    pub turbine_flow_m3h: f64,
    pub indoor_pressure_pa: f64,
    pub solar_gain_kw: f64,
    pub internal_gain_kw: f64,
    /// The roof as a heat source: its two faces and what it gives to the air.
    #[serde(default)]
    pub roof: RoofThermal,
    /// Heat of each source of the model that counts in the balance.
    #[serde(default)]
    pub heat_sources: Vec<HeatSourceResult>,
    pub volume_m3: f64,
    /// Sum of effective areas (Cd·A) of the open wall inlets.
    pub inlet_area_m2: f64,
    /// Sum of effective areas of the proposal's turbines.
    pub turbine_area_m2: f64,
    pub paths: Vec<PathResult>,
    pub assumptions: Assumptions,
    pub notices: Vec<Message>,
    pub converged: bool,
    pub iterations: u32,
    pub engine_version: String,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Node {
    Outside,
    Zone(usize),
}

struct Path {
    from: usize,
    to: Node,
    z: f64,
    /// Effective area: Cd·A, or A/√K in turbines.
    cda: f64,
    cp: f64,
    /// Additional pressure that pushes from the zone towards the other end (Pa).
    suction: f64,
    /// Flow forced by a mechanical fan (m³/s).
    fixed_flow: f64,
    /// A catalog supply fan: its flow follows its curve against the pressure
    /// of the room over the outside.
    fan: Option<FanModel>,
    group: usize,
}

/// What a set of paths stands for in the results: one opening, one turbine
/// model, one existing element or the ceiling grilles.
struct Group {
    id: String,
    kind: PathKind,
    opening_kind: Option<OpeningKind>,
    wall: Option<WallId>,
    quantity: Option<u32>,
    name: Option<String>,
    existing_kind: Option<ExistingVentKind>,
    area: f64,
    z: f64,
    cp: Option<f64>,
}

impl Group {
    fn new(id: String, kind: PathKind, area: f64, z: f64, cp: Option<f64>) -> Self {
        Group { id, kind, opening_kind: None, wall: None, quantity: None, name: None, existing_kind: None, area, z, cp }
    }
}

struct Network {
    paths: Vec<Path>,
    groups: Vec<Group>,
    two_zones: bool,
}

/// Effective area of a wall opening with the given degree of opening.
pub fn effective_area(o: &Opening, state: f64) -> f64 {
    let free = match o.kind {
        OpeningKind::Louver | OpeningKind::Lattice => LOUVER_FREE_AREA,
        _ => 1.0,
    };
    let mut cd = OPENING_CD * free;
    if o.insect_screen {
        cd *= INSECT_SCREEN_FACTOR;
    }
    if o.security_bars {
        cd *= SECURITY_BARS_FACTOR;
    }
    cd * o.width_m * o.height_m * o.openable_fraction.clamp(0.0, 1.0) * state.clamp(0.0, 1.0)
}

/// Generic turbine for the ones already on the roof: the curve of the 31"
/// model scaled by throat area.
fn generic_turbine(throat_cm: f64) -> TurbineModel {
    let catalog = Catalog::initial(Locale::En);
    let mut m = catalog.turbines[0].clone();
    let scale = (throat_cm / m.throat_cm).powi(2);
    m.id = format!("existing-{throat_cm:.0}");
    m.name = String::new();
    m.curve = m.curve.iter().map(|p| CurvePoint { wind_kmh: p.wind_kmh, flow_m3h: p.flow_m3h * scale }).collect();
    m.throat_cm = throat_cm;
    m
}

/// How a group of turbines appears in the results and in the notices.
struct TurbineEntry {
    id: String,
    kind: PathKind,
    /// Catalog model name, or the description of the existing element.
    name: Option<String>,
    existing_kind: Option<ExistingVentKind>,
}

fn build(input: &SimInput, rho_o: f64, v_turbine: f64, assumptions: &mut Assumptions, notices: &mut Vec<Message>) -> Network {
    let m = input.model;
    let ceiling = &m.roof.ceiling;
    let two_zones = ceiling.exists && ceiling.height_m > 0.0;
    let roof_zone = if two_zones { 1 } else { 0 };
    let mut paths = vec![];
    let mut groups: Vec<Group> = vec![];
    let dir = input.scenario.wind_direction_deg;

    let mut cp_of = BTreeMap::new();
    for id in WallId::ALL {
        let angle = physics::incidence_angle(dir, id.azimuth(m.envelope.wall_a_azimuth_deg));
        let cp = physics::wall_cp(angle, input.site.shelter);
        cp_of.insert(id, cp);
        assumptions.wall_cp.insert(id.letter().to_string(), cp);
    }

    // Wall openings, existing and proposed, split into strips.
    let existing = m.openings.iter().map(|o| (o, PathKind::Opening));
    let proposed = input.extra_louvers.iter().map(|o| (o, PathKind::ProposedLouver));
    for (o, kind) in existing.chain(proposed) {
        if m.walls.get(o.wall).party_wall {
            continue;
        }
        let state = if kind == PathKind::Opening { input.scenario.opening_state(&o.id) } else { 1.0 };
        let area = effective_area(o, state);
        let cp = cp_of[&o.wall];
        let g = groups.len();
        groups.push(Group { opening_kind: Some(o.kind), wall: Some(o.wall), ..Group::new(o.id.clone(), kind, area, o.sill_height_m + o.height_m / 2.0, Some(cp)) });
        if area <= 0.0 {
            continue;
        }
        let n = ((o.height_m / STRIP_HEIGHT).ceil() as usize).clamp(1, 12);
        for i in 0..n {
            paths.push(Path { fan: None,
                from: 0,
                to: Node::Outside,
                z: o.sill_height_m + o.height_m * (i as f64 + 0.5) / n as f64,
                cda: area / n as f64,
                cp,
                suction: 0.0,
                fixed_flow: 0.0,
                group: g,
            });
        }
    }

    // Ceiling with grilles: connects the room with the attic.
    if two_zones && ceiling.connection == CeilingConnection::Grilles && ceiling.grille_area() > 0.0 {
        let area = OPENING_CD * LOUVER_FREE_AREA * ceiling.grille_area();
        let g = groups.len();
        groups.push(Group::new(CEILING_PATH_ID.into(), PathKind::Ceiling, area, ceiling.height_m, None));
        paths.push(Path { fan: None, from: 0, to: Node::Zone(1), z: ceiling.height_m, cda: area, cp: 0.0, suction: 0.0, fixed_flow: 0.0, group: g });
    }

    let z_roof = m.max_height();
    let mut add_turbine = |model: &TurbineModel, quantity: u32, neck: f64, heights: &[f64], entry: TurbineEntry, paths: &mut Vec<Path>, groups: &mut Vec<Group>, notices: &mut Vec<Message>| {
        if quantity == 0 {
            return;
        }
        let proposed = entry.kind == PathKind::Turbine;
        let with_duct = two_zones && ceiling.connection == CeilingConnection::Ducts && proposed;
        let d = model.throat_cm / 100.0;
        let length = neck.max(0.0) + if with_duct { (z_roof - ceiling.height_m).max(0.0) } else { 0.0 };
        let k = model.throat_k() + DUCT_FRICTION * length / d.max(0.05) + if with_duct { DUCT_ENTRY_K } else { 0.0 };
        let unit = model.correction_factor.max(0.0) * model.throat_area() / k.sqrt();
        let suction = model.wind_suction(v_turbine, rho_o);
        assumptions.turbine_suction_pa.insert(model.id.clone(), suction);
        assumptions.spin_fraction.insert(model.id.clone(), model.startup_ramp(v_turbine));
        if model.startup_ramp(v_turbine) <= 0.0 {
            // Existing turbines have no catalog name: the notice names them by their throat.
            let notice = if proposed {
                Message::new(keys::ENGINE_TURBINE_NOT_SPINNING).with("name", model.name.as_str())
            } else {
                Message::new(keys::ENGINE_EXISTING_TURBINE_NOT_SPINNING).with("throat", model.throat_cm)
            };
            notices.push(notice.with("wind", v_turbine).with("startup", model.startup_wind_ms));
        }
        if v_turbine * 3.6 > model.max_curve_wind_kmh() + 0.5 {
            notices.push(if proposed {
                Message::new(keys::ENGINE_WIND_BEYOND_CURVE).with("name", model.name.as_str())
            } else {
                Message::new(keys::ENGINE_EXISTING_WIND_BEYOND_CURVE).with("throat", model.throat_cm)
            });
        }
        if model.curve_provisional && proposed {
            notices.push(Message::new(keys::ENGINE_CURVE_PROVISIONAL).with("name", model.name.as_str()));
        }
        let g = groups.len();
        // With positions, one path per unit at the height of the roof at its place:
        // a turbine lower on the slope has less draught.
        let per_unit = heights.len() == quantity as usize;
        let bases: Vec<f64> = if per_unit { heights.to_vec() } else { vec![z_roof] };
        let z_mean = bases.iter().sum::<f64>() / bases.len() as f64 + neck.max(0.0);
        groups.push(Group {
            quantity: Some(quantity),
            name: entry.name,
            existing_kind: entry.existing_kind,
            ..Group::new(entry.id, entry.kind, unit * quantity as f64, z_mean, None)
        });
        for base in bases {
            paths.push(Path { fan: None,
                from: if with_duct { 0 } else { roof_zone },
                to: Node::Outside,
                z: base + neck.max(0.0),
                cda: if per_unit { unit } else { unit * quantity as f64 },
                cp: 0.0,
                suction,
                fixed_flow: 0.0,
                group: g,
            });
        }
    };

    for x in input.turbines {
        let heights: Vec<f64> = x.positions.iter().map(|p| m.roof_height_at(p[0], p[1])).collect();
        add_turbine(
            &x.model,
            x.quantity,
            x.neck_height_m,
            &heights,
            TurbineEntry { id: x.model.id.clone(), kind: PathKind::Turbine, name: Some(x.model.name.clone()), existing_kind: None },
            &mut paths,
            &mut groups,
            notices,
        );
    }

    // Ventilation that already exists on the roof or in the walls.
    let description = |v: &crate::domain::building::ExistingVentilation| (!v.description.is_empty()).then(|| v.description.clone());
    for v in &m.existing_ventilation {
        if v.quantity == 0 {
            continue;
        }
        match v.kind {
            ExistingVentKind::WindTurbine => {
                if let Some(d) = v.throat_cm.filter(|d| *d > 0.0) {
                    let generic = generic_turbine(d);
                    // Each at the height of the roof where it was placed; at the top when nobody said where.
                    let heights: Vec<f64> = if v.roof_spots.is_empty() { vec![] } else { v.roof_positions(m).iter().map(|p| m.roof_height_at(p[0], p[1])).collect() };
                    add_turbine(
                        &generic,
                        v.quantity,
                        0.3,
                        &heights,
                        TurbineEntry { id: v.id.clone(), kind: PathKind::Existing, name: description(v), existing_kind: Some(v.kind) },
                        &mut paths,
                        &mut groups,
                        notices,
                    );
                }
            }
            ExistingVentKind::RoofOpening => {
                if let Some(a) = v.area_m2.filter(|a| *a > 0.0) {
                    let normal = match m.roof.ridge_axis {
                        RidgeAxis::Length => WallId::A,
                        RidgeAxis::Width => WallId::B,
                    };
                    let angle = physics::incidence_angle(dir, normal.azimuth(m.envelope.wall_a_azimuth_deg));
                    let cp = physics::roof_cp(angle, m.pitch_deg(), input.site.shelter);
                    let area = ROOF_OPENING_CD * a * v.quantity as f64;
                    let g = groups.len();
                    groups.push(Group {
                        quantity: Some(v.quantity),
                        name: description(v),
                        existing_kind: Some(v.kind),
                        ..Group::new(v.id.clone(), PathKind::Existing, area, z_roof, Some(cp))
                    });
                    paths.push(Path { fan: None, from: roof_zone, to: Node::Outside, z: z_roof, cda: area, cp, suction: 0.0, fixed_flow: 0.0, group: g });
                }
            }
            ExistingVentKind::ExhaustFan => {
                // On a party wall it has nowhere to blow the air out: it does not count, and a finding says so.
                let wall = v.fan_wall();
                if wall.is_some_and(|w| m.walls.get(w).party_wall) {
                    continue;
                }
                if let Some(q) = v.flow_m3h.filter(|q| *q > 0.0) {
                    let cp = wall.map(|w| cp_of[&w]);
                    let z = if v.is_roof_fan() {
                        v.roof_height_m(m)
                    } else if wall.is_some() {
                        v.wall_height_m(m)
                    } else {
                        m.envelope.eave_height_m * 0.8
                    };
                    // One on the roof draws the air right under it: the attic's, unless it comes down with a duct.
                    let from = if v.is_roof_fan() && ceiling.connection != CeilingConnection::Ducts { roof_zone } else { 0 };
                    let g = groups.len();
                    groups.push(Group {
                        wall,
                        quantity: Some(v.quantity),
                        name: description(v),
                        existing_kind: Some(v.kind),
                        ..Group::new(v.id.clone(), PathKind::Existing, 0.0, z, cp)
                    });
                    paths.push(Path { fan: None,
                        from,
                        to: Node::Outside,
                        z,
                        cda: 0.0,
                        cp: cp.unwrap_or(0.0),
                        suction: 0.0,
                        fixed_flow: q * v.quantity as f64 / 3600.0,
                        group: g,
                    });
                }
            }
            ExistingVentKind::SupplyFan => {
                // On a party wall it cannot take outdoor air: it does not count, and a finding says so.
                let wall = v.wall.filter(|w| !m.walls.get(*w).party_wall);
                if v.wall.is_some() && wall.is_none() {
                    continue;
                }
                if let Some(q) = v.flow_m3h.filter(|q| *q > 0.0) {
                    // At the mean height of its units: where they were placed, or the usual height.
                    let z = v.wall_height_m(m);
                    // Without a known wall it blows in all the same, with no wind on it.
                    let cp = wall.map_or(0.0, |w| cp_of[&w]);
                    let g = groups.len();
                    groups.push(Group {
                        wall,
                        quantity: Some(v.quantity),
                        name: description(v),
                        existing_kind: Some(v.kind),
                        ..Group::new(v.id.clone(), PathKind::Existing, 0.0, z, wall.map(|_| cp))
                    });
                    paths.push(Path { fan: None, from: 0, to: Node::Outside, z, cda: 0.0, cp, suction: 0.0, fixed_flow: -q * v.quantity as f64 / 3600.0, group: g });
                }
            }
        }
    }

    // Supply fans of the proposal: a flow forced inwards at their height, or
    // the flow of their curve against the room's overpressure.
    for fan in input.supply_fans.iter().filter(|f| f.works_in(m)) {
        let cp = cp_of[&fan.wall];
        let model = fan.model_id.as_ref().and_then(|id| input.fan_models.iter().find(|x| &x.id == id)).filter(|x| x.rated_flow() > 0.0);
        if let Some(x) = model.filter(|x| x.curve_provisional) {
            notices.push(Message::new(keys::ENGINE_SUPPLY_FAN_CURVE_PROVISIONAL).with("name", x.name.as_str()));
        }
        let g = groups.len();
        groups.push(Group { wall: Some(fan.wall), quantity: Some(1), name: model.map(|x| x.name.clone()), ..Group::new(fan.id.clone(), PathKind::SupplyFan, 0.0, fan.height_m, Some(cp)) });
        let fixed_flow = if model.is_some() { 0.0 } else { -fan.flow_m3h / 3600.0 };
        paths.push(Path { fan: model.cloned(), from: 0, to: Node::Outside, z: fan.height_m, cda: 0.0, cp, suction: 0.0, fixed_flow, group: g });
    }

    // A fan cannot move air into or out of a room that has no other way for it:
    // an exhaust fan with no inlet, a supply fan with no outlet.
    // Through the grilles of the ceiling, the room and the attic share their openings.
    let joined = paths.iter().any(|p| p.to == Node::Zone(1) && p.cda > 0.0);
    let open_to_outside = [0, 1].map(|zone| paths.iter().any(|p| p.to == Node::Outside && p.cda > 0.0 && (joined || p.from == zone)));
    let mut supply_blocked = false;
    for p in paths.iter_mut().filter(|p| (p.fixed_flow != 0.0 || p.fan.is_some()) && !open_to_outside[p.from]) {
        if p.fixed_flow > 0.0 {
            notices.push(Message::new(keys::ENGINE_FAN_WITHOUT_INLET));
        } else {
            supply_blocked = true;
        }
        p.fixed_flow = 0.0;
        p.fan = None;
    }
    if supply_blocked {
        notices.push(Message::new(keys::ENGINE_SUPPLY_FAN_WITHOUT_OUTLET));
    }
    Network { paths, groups, two_zones }
}

/// Mass flow through the path (kg/s), positive from its zone towards the other end.
fn flow(t: &Path, p: &[f64; 2], rho: &[f64; 2], rho_o: f64, q_dyn: f64) -> f64 {
    let p_from = p[t.from] - rho[t.from] * GRAVITY * t.z;
    let (p_to, rho_to) = match t.to {
        Node::Outside => (t.cp * q_dyn - rho_o * GRAVITY * t.z, rho_o),
        Node::Zone(n) => (p[n] - rho[n] * GRAVITY * t.z, rho[n]),
    };
    let dp = p_from - p_to + t.suction;
    let by_pressure = if dp >= 0.0 { t.cda * (2.0 * rho[t.from] * dp).sqrt() } else { -t.cda * (2.0 * rho_to * -dp).sqrt() };
    // A fan moves the air of the side it takes it from.
    let rho_fan = if t.fixed_flow >= 0.0 { rho[t.from] } else { rho_to };
    // A catalog supply fan pushes outdoor air in against the room's overpressure at its height.
    let by_curve = t.fan.as_ref().map_or(0.0, |fan| -rho_to * fan.flow_at(p_from - p_to) / 3600.0);
    by_pressure + rho_fan * t.fixed_flow + by_curve
}

/// Net mass that leaves the zone (kg/s). It grows with the zone's pressure.
fn balance(net: &Network, zone: usize, p: &[f64; 2], rho: &[f64; 2], rho_o: f64, q_dyn: f64) -> f64 {
    let mut sum = 0.0;
    for t in &net.paths {
        if t.from == zone {
            sum += flow(t, p, rho, rho_o, q_dyn);
        } else if t.to == Node::Zone(zone) {
            sum -= flow(t, p, rho, rho_o, q_dyn);
        }
    }
    sum
}

/// Root of an increasing function by bisection, widening the interval if needed.
fn root(mut f: impl FnMut(f64) -> f64, half_width: f64, steps: u32) -> f64 {
    let (mut lo, mut hi) = (-half_width, half_width);
    let mut k = 0;
    while f(lo) > 0.0 && k < 24 {
        lo -= 2.0 * (hi - lo);
        k += 1;
    }
    k = 0;
    while f(hi) < 0.0 && k < 24 {
        hi += 2.0 * (hi - lo);
        k += 1;
    }
    for _ in 0..steps {
        let mid = 0.5 * (lo + hi);
        if f(mid) > 0.0 {
            hi = mid;
        } else {
            lo = mid;
        }
    }
    0.5 * (lo + hi)
}

fn solve_pressures(net: &Network, rho: &[f64; 2], rho_o: f64, q_dyn: f64, half_width: f64) -> [f64; 2] {
    let zone1_active = net.two_zones && net.paths.iter().any(|t| t.from == 1 || t.to == Node::Zone(1));
    if !zone1_active {
        let p0 = root(|x| balance(net, 0, &[x, 0.0], rho, rho_o, q_dyn), half_width, 60);
        return [p0, 0.0];
    }
    let p1_of = |p0: f64| root(|x| balance(net, 1, &[p0, x], rho, rho_o, q_dyn), half_width, 48);
    let zone0_active = net.paths.iter().any(|t| t.from == 0 || t.to == Node::Zone(0));
    if !zone0_active {
        return [0.0, p1_of(0.0)];
    }
    let p0 = root(|x| balance(net, 0, &[x, p1_of(x)], rho, rho_o, q_dyn), half_width, 52);
    [p0, p1_of(p0)]
}

/// Simulates one scenario and returns flows, air changes and temperature.
pub fn simulate(input: &SimInput) -> SimResult {
    let m = input.model;
    let sc = input.scenario;
    let mut notices = vec![];
    let mut assumptions = Assumptions { opening_cd: OPENING_CD, ..Default::default() };

    let t_o = sc.outdoor_temp_c;
    let p_atm = physics::atmospheric_pressure(input.site.altitude_m);
    let rho_of = |t_c: f64| p_atm / (AIR_R * (t_c + 273.15));
    let rho_o = rho_of(t_o);

    let v10 = sc.wind_kmh.max(0.0) / 3.6;
    let h_ref = (m.envelope.eave_height_m + m.max_height()) / 2.0;
    let v_ref = physics::wind_at_height(v10, input.site.terrain, h_ref);
    let neck = input.turbines.first().map_or(0.3, |x| x.neck_height_m);
    let v_turbine = physics::wind_at_height(v10, input.site.terrain, m.max_height() + neck + 0.3);
    let q_dyn = 0.5 * rho_o * v_ref * v_ref;
    assumptions.outdoor_density = rho_o;
    assumptions.roof_wind_ms = v_ref;
    assumptions.turbine_wind_ms = v_turbine;
    assumptions.dynamic_pressure_pa = q_dyn;

    let net = build(input, rho_o, v_turbine, &mut assumptions, &mut notices);
    let ceiling = &m.roof.ceiling;

    // Envelope and gains.
    let h_o = physics::exterior_coefficient(v_turbine);
    let r_roof = catalog::roof_resistance(m.roof.material) + if m.roof.insulated { catalog::INSULATION_RESISTANCE } else { 0.0 };
    let u_roof = 1.0 / (1.0 / INTERIOR_H + r_roof + 1.0 / h_o);
    let roof_area = m.roof_area();
    let solar = sc.solar_radiation_wm2.max(0.0);
    let absorptance = input.roof_absorptance.unwrap_or_else(|| catalog::absorptance(m.roof.tone)).max(0.0);
    let t_sol_air = t_o + absorptance * solar / h_o;
    let direct_solar = catalog::solar_transmittance(m.roof.material) * solar * m.floor_area();
    assumptions.roof_u_value = u_roof;
    assumptions.exterior_film_coefficient = h_o;
    assumptions.sol_air_temp_c = t_sol_air;

    let mut ua_walls = 0.0;
    for id in WallId::ALL {
        if m.walls.get(id).party_wall {
            continue;
        }
        let height = if net.two_zones { ceiling.height_m } else { m.mean_wall_height(id) };
        ua_walls += catalog::wall_u_value(m.walls.get(id).material) * m.wall_length(id) * height;
    }
    let ua_roof = u_roof * roof_area;
    let ua_ceiling = catalog::CEILING_U_VALUE * m.floor_area();
    let ua_floor = FLOOR_H * m.floor_area();
    // The floor is never hotter than the outdoor air of the afternoon.
    let t_mass = sc.daily_mean_temp_c.map_or(t_o, |t| t.min(t_o));
    assumptions.floor_mass_temp_c = t_mass;

    let occupancy = sc.occupancy.clamp(0.0, 1.0);
    let equipment: f64 = m.heat_sources.iter().filter_map(|f| f.power_kw).map(|p| p.max(0.0) * 1000.0).sum();
    let known = occupancy * (input.loads.people as f64 * input.loads.heat_per_person_w.max(0.0) + input.loads.lighting_w_m2.max(0.0) * m.floor_area() + equipment);
    // Sources known by the temperature measured on their surface: their heat
    // depends on the air around them, so it is found with the indoor temperature.
    let by_temperature = |air_c: f64| -> Vec<(&str, f64)> {
        m.heat_sources.iter().filter(|f| f.by_temperature()).map(|f| (f.id.as_str(), physics::surface_heat_w(f.exposed_area_m2(), f.surface_temp_c.unwrap_or(air_c), air_c))).collect()
    };

    // Coupled iteration of pressures and temperatures.
    // It starts from equilibrium with the outside: without heat or wind the result is exactly zero flow.
    let mut t = [t_o, t_o];
    let mut p = [0.0, 0.0];
    let mut flows = vec![0.0; net.paths.len()];
    let mut converged = false;
    let mut iterations = 0;
    let mut capped = false;
    let half_width = 20.0 + 2.0 * q_dyn + 2.0 * assumptions.turbine_suction_pa.values().cloned().fold(0.0, f64::max);

    for it in 1..=80 {
        iterations = it;
        let internal = known + occupancy * by_temperature(t[0]).iter().map(|(_, w)| w).sum::<f64>();
        let rho = [rho_of(t[0]), rho_of(t[1])];
        p = solve_pressures(&net, &rho, rho_o, q_dyn, half_width);
        for (i, path) in net.paths.iter().enumerate() {
            flows[i] = flow(path, &p, &rho, rho_o, q_dyn);
        }

        // Energy balance per zone: (Σ ṁ·cp·T of what enters + Σ UA·T neighbour + G) / (Σ ṁ·cp + Σ UA).
        let mut num = [0.0, 0.0];
        let mut den = [0.0, 0.0];
        for (path, &mf) in net.paths.iter().zip(&flows) {
            let c = mf.abs() * AIR_CP;
            match (path.to, mf >= 0.0) {
                (Node::Outside, false) => {
                    num[path.from] += c * t_o;
                    den[path.from] += c;
                }
                (Node::Zone(n), true) => {
                    num[n] += c * t[path.from];
                    den[n] += c;
                }
                (Node::Zone(n), false) => {
                    num[path.from] += c * t[n];
                    den[path.from] += c;
                }
                (Node::Outside, true) => {}
            }
        }
        if net.two_zones {
            num[0] += ua_walls * t_o + ua_ceiling * t[1] + ua_floor * t_mass + internal;
            den[0] += ua_walls + ua_ceiling + ua_floor;
            num[1] += ua_roof * t_sol_air + ua_ceiling * t[0] + direct_solar;
            den[1] += ua_roof + ua_ceiling;
        } else {
            num[0] += ua_walls * t_o + ua_roof * t_sol_air + ua_floor * t_mass + internal + direct_solar;
            den[0] += ua_walls + ua_roof + ua_floor;
        }
        let mut change: f64 = 0.0;
        capped = false;
        let zones = if net.two_zones { 2 } else { 1 };
        for z in 0..zones {
            let mut new = if den[z] > 1e-9 { num[z] / den[z] } else { t_o };
            if new > t_o + MAX_TEMP_RISE {
                new = t_o + MAX_TEMP_RISE;
                capped = true;
            }
            new = new.max(t_o - 15.0);
            let relaxed = t[z] + 0.6 * (new - t[z]);
            change = change.max((relaxed - t[z]).abs());
            t[z] = relaxed;
        }
        if !net.two_zones {
            t[1] = t[0];
        }
        if change < 0.0005 {
            converged = true;
            break;
        }
    }
    if capped {
        notices.push(Message::new(keys::ENGINE_TEMPERATURE_CAPPED).with("cap", MAX_TEMP_RISE));
    }

    // Results per element, in volume of air at the density of its origin.
    let rho = [rho_of(t[0]), rho_of(t[1])];
    let mut inflow = vec![0.0; net.groups.len()];
    let mut outflow = vec![0.0; net.groups.len()];
    let mut units: Vec<Vec<f64>> = vec![vec![]; net.groups.len()];
    let mut fresh_air = 0.0;
    let mut through_turbines = 0.0;
    let mut reversed = 0.0;
    let mut turbine_backflow = false;
    for (path, &mf) in net.paths.iter().zip(&flows) {
        let kind = net.groups[path.group].kind;
        let extractor = kind == PathKind::Turbine || net.groups[path.group].existing_kind == Some(ExistingVentKind::WindTurbine);
        if extractor {
            units[path.group].push(if mf >= 0.0 { -mf / rho[path.from] } else { -mf / rho_o } * 3600.0);
        }
        match path.to {
            Node::Outside => {
                if mf >= 0.0 {
                    let q = mf / rho[path.from] * 3600.0;
                    outflow[path.group] += q;
                    if kind == PathKind::Turbine {
                        through_turbines += q;
                    }
                } else {
                    let q = -mf / rho_o * 3600.0;
                    inflow[path.group] += q;
                    // A turbine that lets air in is not renewing the building: with
                    // powered fans pulling, that air goes from the roof straight to them.
                    if extractor {
                        reversed += q;
                        turbine_backflow |= q > 1.0;
                    } else if path.from == 0 {
                        fresh_air += q;
                    }
                }
            }
            Node::Zone(n) => {
                // Seen from the occupied space: what rises to the attic "leaves".
                if mf >= 0.0 {
                    outflow[path.group] += mf / rho[path.from] * 3600.0;
                } else {
                    inflow[path.group] += -mf / rho[n] * 3600.0;
                }
            }
        }
    }
    if turbine_backflow {
        notices.push(Message::new(keys::ENGINE_TURBINE_BACKFLOW));
    }
    // The pressure the supply fans blow against: the room over the outside, at their height.
    let fan_pressure = net
        .paths
        .iter()
        .filter(|t| t.fixed_flow < 0.0)
        .map(|t| (p[t.from] - rho[t.from] * GRAVITY * t.z) - (t.cp * q_dyn - rho_o * GRAVITY * t.z))
        .fold(f64::NEG_INFINITY, f64::max);
    if fan_pressure > SUPPLY_FAN_PRESSURE_LIMIT_PA {
        notices.push(Message::new(keys::ENGINE_SUPPLY_FAN_HIGH_PRESSURE).with("pressure", fan_pressure).with("limit", SUPPLY_FAN_PRESSURE_LIMIT_PA));
    }
    // Catalog fans follow their curve: say so when the building holds them well below their rating.
    for (t, &mf) in net.paths.iter().zip(&flows) {
        let Some(fan) = &t.fan else { continue };
        let against = (p[t.from] - rho[t.from] * GRAVITY * t.z) - (t.cp * q_dyn - rho_o * GRAVITY * t.z);
        let delivered = -mf / rho_o * 3600.0;
        let share = delivered / fan.rated_flow();
        if share < SUPPLY_FAN_LOW_SHARE {
            notices.push(Message::new(keys::ENGINE_SUPPLY_FAN_OPERATING_POINT).with("name", fan.name.as_str()).with("pressure", against.max(0.0)).with("flow", delivered.max(0.0)).with("share", share.max(0.0)));
        }
    }
    if net.two_zones && ceiling.connection == CeilingConnection::None && !input.turbines.is_empty() {
        notices.push(Message::new(keys::ENGINE_CEILING_SEALED));
    }

    let volume = m.occupied_volume();
    let ach = if volume > 0.0 { fresh_air / volume } else { 0.0 };
    let inlet_area = net.groups.iter().filter(|g| g.kind == PathKind::Opening || g.kind == PathKind::ProposedLouver).map(|g| g.area).sum();
    let turbine_area = net.groups.iter().filter(|g| g.kind == PathKind::Turbine).map(|g| g.area).sum();
    let paths = net
        .groups
        .into_iter()
        .enumerate()
        .map(|(i, g)| PathResult {
            id: g.id,
            kind: g.kind,
            opening_kind: g.opening_kind,
            wall: g.wall,
            quantity: g.quantity,
            name: g.name,
            existing_kind: g.existing_kind,
            inflow_m3h: inflow[i],
            outflow_m3h: outflow[i],
            effective_area_m2: g.area,
            height_m: g.z,
            cp: g.cp,
            // One path for all of them when nobody placed them: there is nothing to tell apart.
            unit_flows_m3h: if g.quantity.is_some_and(|n| n as usize == units[i].len()) { std::mem::take(&mut units[i]) } else { vec![] },
        })
        .collect();
    assumptions.indoor_density = rho[0];

    // The roof, seen as the heat source it is.
    let t_below = t[if net.two_zones { 1 } else { 0 }];
    let flux = u_roof * (t_sol_air - t_below);
    let roof = RoofThermal {
        absorptance,
        outer_surface_temp_c: t_sol_air - flux / h_o,
        inner_surface_temp_c: t_below + flux / INTERIOR_H,
        air_below_temp_c: t_below,
        heat_flux_wm2: flux,
        heat_kw: flux * roof_area / 1000.0,
    };
    let measured = by_temperature(t[0]);
    let internal = known + occupancy * measured.iter().map(|(_, w)| w).sum::<f64>();
    let heat_sources = m
        .heat_sources
        .iter()
        .filter_map(|f| match f.power_kw {
            Some(p) => Some(HeatSourceResult { id: f.id.clone(), power_kw: p.max(0.0), from_temperature: false }),
            None => measured.iter().find(|(id, _)| *id == f.id).map(|(_, w)| HeatSourceResult { id: f.id.clone(), power_kw: w / 1000.0, from_temperature: true }),
        })
        .collect();
    if !converged {
        notices.push(Message::new(keys::ENGINE_NOT_CONVERGED));
    }
    message::sort_dedup(&mut notices);

    SimResult {
        scenario_id: sc.id.clone(),
        outdoor_temp_c: t_o,
        indoor_temp_c: t[0],
        attic_temp_c: net.two_zones.then_some(t[1]),
        fresh_air_m3h: fresh_air,
        reversed_m3h: reversed,
        ach,
        minutes_per_air_change: (ach > 1e-6).then(|| 60.0 / ach),
        turbine_flow_m3h: through_turbines,
        indoor_pressure_pa: p[0],
        solar_gain_kw: (ua_roof * (t_sol_air - t_o) + direct_solar) / 1000.0,
        internal_gain_kw: internal / 1000.0,
        roof,
        heat_sources,
        volume_m3: volume,
        inlet_area_m2: inlet_area,
        turbine_area_m2: turbine_area,
        paths,
        assumptions,
        notices,
        converged,
        iterations,
        engine_version: ENGINE_VERSION.to_string(),
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::domain::building::tests::{opening, sample_warehouse};
    use crate::domain::building::*;
    use crate::domain::project::tests::test_scenario;

    pub fn site() -> Site {
        Site { altitude_m: 0.0, terrain: Terrain::Open, shelter: Shelter::Exposed }
    }

    pub fn install(id: &str, quantity: u32) -> Vec<InstalledTurbine> {
        let c = Catalog::initial(Locale::En);
        vec![InstalledTurbine { model: c.turbine(id).unwrap().clone(), quantity, neck_height_m: 0.3, positions: vec![] }]
    }

    fn run(m: &BuildingModel, sc: &Scenario, turbines: &[InstalledTurbine]) -> SimResult {
        let loads = InternalLoads { people: 0, heat_per_person_w: 100.0, lighting_w_m2: 0.0 };
        simulate(&SimInput { model: m, site: site(), scenario: sc, loads: &loads, turbines, extra_louvers: &[], supply_fans: &[], fan_models: &[], roof_absorptance: None })
    }

    /// A building with a huge inlet at floor level and nothing else.
    fn box_with_free_inlet() -> BuildingModel {
        let mut m = BuildingModel::base(UseType::Warehouse, 30.0, 20.0, 6.0);
        m.envelope.ridge_height_m = 6.5;
        m.roof.insulated = true;
        m.openings = vec![opening("E", OpeningKind::Gate, WallId::A, 15.0, 28.0, 0.2, 0.0, 1.0)];
        m
    }

    fn oven(power_kw: f64) -> HeatSource {
        HeatSource::new("H", "oven", Some(power_kw))
    }

    fn has(r: &SimResult, key: &str) -> bool {
        r.notices.iter().any(|n| n.key == key)
    }

    #[test]
    fn conserves_mass() {
        let m = sample_warehouse();
        for wind in [0.0, 8.0, 25.0] {
            let r = run(&m, &test_scenario(wind, 26.0, 700.0), &install("turbine-31", 6));
            assert!(r.converged, "wind {wind}: {:?}", r.notices);
            let inflow: f64 = r.paths.iter().map(|t| t.inflow_m3h * r.assumptions.outdoor_density).sum();
            let outflow: f64 = r.paths.iter().map(|t| t.outflow_m3h * r.assumptions.indoor_density).sum();
            assert!((inflow - outflow).abs() < 1e-3 * inflow.max(1.0), "wind {wind}: in {inflow} out {outflow}");
        }
    }

    #[test]
    fn without_wind_or_heat_there_is_no_flow() {
        let m = sample_warehouse();
        let r = run(&m, &test_scenario(0.0, 20.0, 0.0), &install("turbine-31", 4));
        assert!(r.fresh_air_m3h < 1.0, "{}", r.fresh_air_m3h);
        assert!((r.indoor_temp_c - 20.0).abs() < 0.01);
    }

    #[test]
    fn stack_effect_matches_the_design_equation() {
        // Q = Cd·A·√(2·g·h·ΔT/Ti) with an inlet that does not restrict.
        let mut m = box_with_free_inlet();
        m.heat_sources = vec![oven(30.0)];
        let turbines = install("turbine-31", 2);
        let r = run(&m, &test_scenario(0.0, 20.0, 0.0), &turbines);
        let dt = r.indoor_temp_c - 20.0;
        assert!(dt > 1.0, "the oven must heat the building: {dt}");
        let model = &turbines[0].model;
        let h = m.max_height() + 0.3 - 0.1;
        let theoretical = 2.0 * model.throat_cd * model.throat_area() * (2.0 * GRAVITY * h * dt / (r.indoor_temp_c + 273.15)).sqrt() * 3600.0;
        let error = (r.turbine_flow_m3h - theoretical).abs() / theoretical;
        assert!(error < 0.05, "engine {} vs equation {} ({:.1} %)", r.turbine_flow_m3h, theoretical, error * 100.0);
    }

    #[test]
    fn with_strong_wind_and_a_free_inlet_it_approaches_the_curve() {
        // On the lee side and without heat, the flow per unit is the datasheet's wind flow.
        let mut m = box_with_free_inlet();
        m.openings[0].wall = WallId::B; // side wall: Cp of −0.5
        m.openings[0].position_m = 10.0;
        m.openings[0].width_m = 18.0;
        let turbines = install("turbine-31", 1);
        let mut sc = test_scenario(20.0, 20.0, 0.0);
        sc.wind_direction_deg = 180.0;
        let r = run(&m, &sc, &turbines);
        let v = r.assumptions.turbine_wind_ms;
        let free = turbines[0].model.wind_driven_flow(v) * 3600.0;
        // The suction of the side wall takes something away; it must stay between 70 % and 100 %.
        assert!(r.turbine_flow_m3h > 0.7 * free && r.turbine_flow_m3h <= free * 1.001, "{} vs {}", r.turbine_flow_m3h, free);
    }

    #[test]
    fn inlets_equal_to_the_throats_let_71_percent_through() {
        // "If the inlet area equals the sum of throats, 71 % of the unrestricted
        // flow passes; with twice as much, 89 %." Orifices in series.
        let turbines = install("turbine-31", 8);
        let outlet = 8.0 * turbines[0].model.throat_cd * turbines[0].model.throat_area() / (1.0f64 + 0.02 * 0.3 / 0.5 * 0.36).sqrt();
        let flow_with = |inlet_area: f64| {
            let mut m = box_with_free_inlet();
            m.heat_sources = vec![oven(40.0)];
            m.openings[0].width_m = inlet_area / (OPENING_CD * 0.2);
            let r = run(&m, &test_scenario(0.0, 20.0, 0.0), &turbines);
            // Normalized by the root of the temperature rise, which changes with the flow.
            r.turbine_flow_m3h / ((r.indoor_temp_c - 20.0) / (r.indoor_temp_c + 273.15)).sqrt()
        };
        let free = flow_with(outlet * 200.0);
        let equal = flow_with(outlet) / free;
        let double = flow_with(2.0 * outlet) / free;
        assert!((equal - 0.707).abs() < 0.03, "equal: {equal}");
        assert!((double - 0.894).abs() < 0.03, "double: {double}");
    }

    #[test]
    fn more_turbines_renew_more_and_cool() {
        let m = sample_warehouse();
        let mut sc = test_scenario(0.0, 28.0, 800.0);
        sc.opening_states.insert("P1".into(), 0.15);
        let none = run(&m, &sc, &[]);
        let with6 = run(&m, &sc, &install("turbine-31", 6));
        let with12 = run(&m, &sc, &install("turbine-31", 12));
        assert!(with6.ach > none.ach && with12.ach > with6.ach, "{} {} {}", none.ach, with6.ach, with12.ach);
        assert!(with12.indoor_temp_c < with6.indoor_temp_c && with6.indoor_temp_c < none.indoor_temp_c);
    }

    #[test]
    fn wind_below_startup_adds_nothing() {
        let m = box_with_free_inlet();
        let turbines = install("turbine-31", 4);
        let calm = run(&m, &test_scenario(0.0, 25.0, 600.0), &turbines);
        let breeze = run(&m, &test_scenario(4.0, 25.0, 600.0), &turbines);
        assert!(breeze.assumptions.turbine_wind_ms < 1.5);
        let notice = breeze.notices.iter().find(|n| n.key == keys::ENGINE_TURBINE_NOT_SPINNING).expect("stalled turbine notice");
        assert_eq!(notice.params["name"], turbines[0].model.name.as_str());
        assert_eq!(notice.params["wind"], breeze.assumptions.turbine_wind_ms);
        assert_eq!(notice.params["startup"], 2.0);
        // Only the pressure on the inlet changes; the turbine keeps working by stack effect.
        assert!((breeze.turbine_flow_m3h - calm.turbine_flow_m3h).abs() < 0.35 * calm.turbine_flow_m3h);
    }

    #[test]
    fn a_source_known_by_its_temperature_heats_like_its_power() {
        // A 1 m box at 90 °C releases about 4 kW; the building warms as with that power.
        let mut m = box_with_free_inlet();
        let mut hot = HeatSource::new("H", "oven", None);
        hot.surface_temp_c = Some(90.0);
        m.heat_sources = vec![hot];
        let turbines = install("turbine-31", 2);
        let sc = test_scenario(0.0, 25.0, 0.0);
        let by_temperature = run(&m, &sc, &turbines);
        let source = &by_temperature.heat_sources[0];
        assert!(source.from_temperature && source.power_kw > 3.0 && source.power_kw < 4.6, "{source:?}");
        assert!((by_temperature.internal_gain_kw - source.power_kw).abs() < 1e-9);
        m.heat_sources = vec![oven(source.power_kw)];
        let by_power = run(&m, &sc, &turbines);
        assert!((by_power.indoor_temp_c - by_temperature.indoor_temp_c).abs() < 0.02, "{} vs {}", by_power.indoor_temp_c, by_temperature.indoor_temp_c);
        assert!(!by_power.heat_sources[0].from_temperature);
        // A source with neither power nor temperature does not count, and one colder than the air gives nothing.
        m.heat_sources = vec![HeatSource::new("H", "unknown", None)];
        assert!(run(&m, &sc, &turbines).heat_sources.is_empty());
        let mut cold = HeatSource::new("C", "cold room", None);
        cold.surface_temp_c = Some(5.0);
        m.heat_sources = vec![cold];
        let r = run(&m, &sc, &turbines);
        assert_eq!((r.heat_sources[0].power_kw, r.internal_gain_kw), (0.0, 0.0));
    }

    #[test]
    fn the_roof_reports_its_two_faces() {
        let mut m = sample_warehouse();
        let sc = test_scenario(0.0, 30.0, 800.0);
        let r = run(&m, &sc, &[]);
        // A medium-tone sheet in calm: some 25 °C above the air on top, a little less below.
        assert_eq!(r.roof.absorptance, 0.60);
        assert!(r.roof.outer_surface_temp_c > 50.0 && r.roof.outer_surface_temp_c < 65.0, "{:?}", r.roof);
        assert!(r.roof.inner_surface_temp_c < r.roof.outer_surface_temp_c && r.roof.inner_surface_temp_c > r.indoor_temp_c);
        assert_eq!((r.roof.air_below_temp_c, r.attic_temp_c), (r.indoor_temp_c, None));
        // With a ceiling the air under the roof is the attic's.
        m.roof.ceiling = Ceiling { exists: true, height_m: 5.0, connection: CeilingConnection::None, grille_area_m2: 0.0, grilles: vec![] };
        let r = run(&m, &sc, &[]);
        assert_eq!(Some(r.roof.air_below_temp_c), r.attic_temp_c);
        // Without sun the roof gives nothing by itself.
        let night = run(&sample_warehouse(), &test_scenario(0.0, 22.0, 0.0), &[]);
        assert!(night.roof.heat_flux_wm2.abs() < 1.0 && (night.roof.outer_surface_temp_c - 22.0).abs() < 0.5, "{:?}", night.roof);
        let json = serde_json::to_value(&r).unwrap();
        assert!(json["roof"]["outerSurfaceTempC"].is_number() && json["roof"]["heatFluxWm2"].is_number() && json["heatSources"].is_array());
    }

    #[test]
    fn altitude_reduces_mass_but_not_volume() {
        let m = box_with_free_inlet();
        let turbines = install("turbine-31", 4);
        let sc = test_scenario(20.0, 20.0, 0.0);
        let loads = InternalLoads::default();
        let mut s = site();
        let sea = simulate(&SimInput { model: &m, site: s, scenario: &sc, loads: &loads, turbines: &turbines, extra_louvers: &[], supply_fans: &[], fan_models: &[], roof_absorptance: None });
        s.altitude_m = 2600.0;
        let bogota = simulate(&SimInput { model: &m, site: s, scenario: &sc, loads: &loads, turbines: &turbines, extra_louvers: &[], supply_fans: &[], fan_models: &[], roof_absorptance: None });
        assert!(bogota.assumptions.outdoor_density < 0.78 * sea.assumptions.outdoor_density);
        assert!((bogota.turbine_flow_m3h - sea.turbine_flow_m3h).abs() < 0.08 * sea.turbine_flow_m3h);
    }

    #[test]
    fn a_continuous_ceiling_isolates_the_room() {
        let mut m = sample_warehouse();
        m.roof.ceiling = Ceiling { exists: true, height_m: 5.0, connection: CeilingConnection::None, grille_area_m2: 0.0, grilles: vec![] };
        let sc = test_scenario(0.0, 26.0, 700.0);
        let turbines = install("turbine-31", 8);
        let sealed = run(&m, &sc, &turbines);
        assert!(sealed.turbine_flow_m3h < 1.0);
        assert!(has(&sealed, keys::ENGINE_CEILING_SEALED));
        assert!(sealed.attic_temp_c.unwrap() > sealed.indoor_temp_c);

        m.roof.ceiling.connection = CeilingConnection::Grilles;
        m.roof.ceiling.grille_area_m2 = 6.0;
        let grilles = run(&m, &sc, &turbines);
        assert!(grilles.converged);
        assert!(grilles.turbine_flow_m3h > 500.0, "{}", grilles.turbine_flow_m3h);
        let ceiling = grilles.paths.iter().find(|p| p.kind == PathKind::Ceiling).expect("ceiling path");
        assert_eq!(ceiling.id, CEILING_PATH_ID);
        assert_eq!((ceiling.opening_kind, ceiling.wall, ceiling.quantity, ceiling.name.as_deref(), ceiling.existing_kind, ceiling.cp), (None, None, None, None, None, None));
        assert!(!has(&grilles, keys::ENGINE_CEILING_SEALED));

        // Grilles drawn one by one give the area with their sizes: six of 1 m² are the 6 m² typed before.
        m.roof.ceiling.grilles = (0..6).map(|i| CeilingGrille { id: format!("C{}", i + 1), x_m: 3.0 + 4.0 * i as f64, y_m: 10.0, length_m: 1.0, width_m: 1.0 }).collect();
        m.roof.ceiling.grille_area_m2 = 0.0;
        let drawn = run(&m, &sc, &turbines);
        assert!((drawn.turbine_flow_m3h - grilles.turbine_flow_m3h).abs() < 1e-6, "{} vs {}", drawn.turbine_flow_m3h, grilles.turbine_flow_m3h);
        // With a single grille less air reaches the turbines.
        m.roof.ceiling.grilles.truncate(1);
        let one = run(&m, &sc, &turbines);
        assert!(one.turbine_flow_m3h < drawn.turbine_flow_m3h, "{} vs {}", one.turbine_flow_m3h, drawn.turbine_flow_m3h);
        m.roof.ceiling.grilles.clear();

        m.roof.ceiling.connection = CeilingConnection::Ducts;
        let ducts = run(&m, &sc, &turbines);
        assert!(ducts.turbine_flow_m3h > 500.0);
        assert!(ducts.ach > sealed.ach);
    }

    #[test]
    fn a_party_wall_does_not_ventilate() {
        let mut m = sample_warehouse();
        let sc = test_scenario(15.0, 24.0, 500.0);
        let before = run(&m, &sc, &[]);
        m.walls.c.party_wall = true;
        let after = run(&m, &sc, &[]);
        assert!(after.ach < before.ach);
        assert!(!after.paths.iter().any(|t| t.id == "V1"));
    }

    #[test]
    fn a_mechanical_fan_extracts_its_flow() {
        let mut m = sample_warehouse();
        m.existing_ventilation = vec![ExistingVentilation {
            id: "F1".into(),
            kind: ExistingVentKind::ExhaustFan,
            quantity: 2,
            description: String::new(),
            wall: None,
            spots: vec![],
            diameter_cm: None,
            on_roof: false,
            roof_spots: vec![],
            throat_cm: None,
            area_m2: None,
            flow_m3h: Some(5000.0),
            confidence: 1.0,
            photos: vec![],
            origin: DataOrigin::Advisor,
        }];
        let r = run(&m, &test_scenario(0.0, 20.0, 0.0), &[]);
        let f = r.paths.iter().find(|t| t.id == "F1").unwrap();
        assert!((f.outflow_m3h - 10000.0).abs() < 1.0);
        assert!((r.fresh_air_m3h - 10000.0).abs() < 60.0, "{}", r.fresh_air_m3h);
    }

    #[test]
    fn air_that_comes_in_through_an_extractor_is_not_a_renewal() {
        // Powered fans pull more than the openings let in: the turbines work backwards.
        let mut m = sample_warehouse();
        m.existing_ventilation = vec![existing("F1", ExistingVentKind::ExhaustFan, "", None, None, Some(20000.0))];
        let mut sc = test_scenario(8.0, 28.0, 750.0);
        for id in ["P1", "V1", "V2"] {
            sc.opening_states.insert(id.into(), 0.1);
        }
        let turbines = install("turbine-31", 10);
        let r = run_with_fans(&m, &sc, &turbines, &[]);
        let turbine = r.paths.iter().find(|p| p.kind == PathKind::Turbine).unwrap();
        assert!(turbine.inflow_m3h > 1000.0 && has(&r, keys::ENGINE_TURBINE_BACKFLOW), "{turbine:?}");
        assert!((r.reversed_m3h - turbine.inflow_m3h).abs() < 1e-6);
        // Only what the openings let in counts, and the turbines take some of it away from them.
        let openings: f64 = r.paths.iter().filter(|p| p.kind == PathKind::Opening).map(|p| p.inflow_m3h).sum();
        assert!((r.fresh_air_m3h - openings).abs() < 1e-6 && (r.ach - openings / m.occupied_volume()).abs() < 1e-9);
        assert!(r.ach < run_with_fans(&m, &sc, &[], &[]).ach);
        // Turbines that were already there are told apart in the same way.
        m.existing_ventilation.push(ExistingVentilation { quantity: 10, ..existing("X1", ExistingVentKind::WindTurbine, "", Some(50.0), None, None) });
        let old = run_with_fans(&m, &sc, &[], &[]);
        assert!(old.reversed_m3h > 1000.0 && has(&old, keys::ENGINE_TURBINE_BACKFLOW));
        // With enough air blown in, they extract again.
        let fed = run_with_fans(&m, &sc, &turbines, &[fan("I1", WallId::B, 10.0, 60000.0)]);
        assert!(fed.reversed_m3h < 1.0 && !has(&fed, keys::ENGINE_TURBINE_BACKFLOW) && fed.turbine_flow_m3h > 5000.0);
    }

    fn existing(id: &str, kind: ExistingVentKind, description: &str, throat_cm: Option<f64>, area_m2: Option<f64>, flow_m3h: Option<f64>) -> ExistingVentilation {
        ExistingVentilation { id: id.into(), kind, quantity: 2, description: description.into(), throat_cm, area_m2, flow_m3h, wall: None, spots: vec![], diameter_cm: None, on_roof: false, roof_spots: vec![], confidence: 1.0, photos: vec![], origin: DataOrigin::Advisor }
    }

    #[test]
    fn paths_describe_each_element_without_display_text() {
        let mut m = sample_warehouse();
        m.existing_ventilation = vec![
            existing("X1", ExistingVentKind::WindTurbine, "Old turbines", Some(40.0), None, None),
            existing("X2", ExistingVentKind::RoofOpening, "", None, Some(0.5), None),
            existing("X3", ExistingVentKind::ExhaustFan, "Wall fan", None, None, Some(1500.0)),
        ];
        let louver = opening("R1", OpeningKind::Louver, WallId::D, 5.0, 2.0, 0.6, 0.3, 1.0);
        let turbines = install("turbine-24", 3);
        let loads = InternalLoads::default();
        let sc = test_scenario(3.0, 26.0, 700.0);
        let r = simulate(&SimInput { model: &m, site: site(), scenario: &sc, loads: &loads, turbines: &turbines, extra_louvers: std::slice::from_ref(&louver), supply_fans: &[], fan_models: &[], roof_absorptance: None });
        let path = |id: &str| r.paths.iter().find(|p| p.id == id).unwrap_or_else(|| panic!("no path {id}"));

        let gate = path("P1");
        assert_eq!((gate.kind, gate.opening_kind, gate.wall), (PathKind::Opening, Some(OpeningKind::Gate), Some(WallId::A)));
        assert_eq!((gate.quantity, gate.name.as_deref(), gate.existing_kind), (None, None, None));
        assert!(gate.cp.is_some());
        let proposed = path("R1");
        assert_eq!((proposed.kind, proposed.opening_kind, proposed.wall), (PathKind::ProposedLouver, Some(OpeningKind::Louver), Some(WallId::D)));
        let turbine = path("turbine-24");
        assert_eq!((turbine.kind, turbine.quantity, turbine.name.as_deref()), (PathKind::Turbine, Some(3), Some(turbines[0].model.name.as_str())));
        assert_eq!((turbine.opening_kind, turbine.wall, turbine.existing_kind, turbine.cp), (None, None, None, None));
        let old = path("X1");
        assert_eq!((old.kind, old.existing_kind, old.quantity, old.name.as_deref()), (PathKind::Existing, Some(ExistingVentKind::WindTurbine), Some(2), Some("Old turbines")));
        let vent = path("X2");
        assert_eq!((vent.existing_kind, vent.name.as_deref()), (Some(ExistingVentKind::RoofOpening), None));
        assert!(vent.cp.is_some());
        assert_eq!((path("X3").existing_kind, path("X3").name.as_deref()), (Some(ExistingVentKind::ExhaustFan), Some("Wall fan")));

        // Existing turbines are named by their throat; the provisional-curve notice is only for proposed ones.
        let stalled = r.notices.iter().find(|n| n.key == keys::ENGINE_EXISTING_TURBINE_NOT_SPINNING).expect("existing turbine stalled");
        assert_eq!(stalled.params["throat"], 40.0);
        assert!(stalled.params.get("name").is_none());
        let provisional: Vec<&Message> = r.notices.iter().filter(|n| n.key == keys::ENGINE_CURVE_PROVISIONAL).collect();
        assert_eq!(provisional.len(), 1);
        assert_eq!(provisional[0].params["name"], turbines[0].model.name.as_str());
        assert!(r.assumptions.turbine_suction_pa.contains_key("existing-40") && r.assumptions.turbine_suction_pa.contains_key("turbine-24"));

        let json = serde_json::to_value(&r).unwrap();
        assert_eq!(json["paths"][0]["openingKind"], "gate");
        assert_eq!(json["paths"][0]["kind"], "opening");
        assert!(json["paths"][0]["inflowM3h"].is_number() && json["paths"][0]["effectiveAreaM2"].is_number());
        assert!(json["assumptions"]["roofWindMs"].is_number() && json["assumptions"]["wallCp"]["A"].is_number());
        assert_eq!(json["engineVersion"], ENGINE_VERSION);
        assert_eq!(serde_json::to_value(PathKind::ProposedLouver).unwrap(), "proposed_louver");
        assert_eq!(serde_json::from_value::<SimResult>(json).unwrap(), r);
    }

    #[test]
    fn notices_are_structured_and_deduplicated() {
        // Beyond the last point of the curve, and a fan with nowhere to take air from.
        let m = sample_warehouse();
        let r = run(&m, &test_scenario(120.0, 24.0, 0.0), &install("turbine-31", 2));
        let beyond: Vec<&Message> = r.notices.iter().filter(|n| n.key == keys::ENGINE_WIND_BEYOND_CURVE).collect();
        assert_eq!(beyond.len(), 1);
        assert_eq!(beyond[0].params["name"], "Wind turbine ventilator 31\" aluminum");

        let mut sealed = BuildingModel::base(UseType::Warehouse, 30.0, 20.0, 6.0);
        sealed.existing_ventilation = vec![
            existing("F1", ExistingVentKind::ExhaustFan, "", None, None, Some(1000.0)),
            existing("F2", ExistingVentKind::ExhaustFan, "", None, None, Some(1000.0)),
        ];
        let r = run(&sealed, &test_scenario(0.0, 20.0, 0.0), &[]);
        assert_eq!(r.notices.iter().filter(|n| n.key == keys::ENGINE_FAN_WITHOUT_INLET).count(), 1);
        assert!(r.fresh_air_m3h < 1e-9);
    }

    fn fan(id: &str, wall: WallId, position_m: f64, flow_m3h: f64) -> SupplyFan {
        SupplyFan { id: id.into(), wall, position_m, height_m: 2.5, diameter_cm: 60.0, flow_m3h, price: None, labor_price: None, model_id: None }
    }

    fn run_with_fans(m: &BuildingModel, sc: &Scenario, turbines: &[InstalledTurbine], fans: &[SupplyFan]) -> SimResult {
        let loads = InternalLoads { people: 0, heat_per_person_w: 100.0, lighting_w_m2: 0.0 };
        simulate(&SimInput { model: m, site: site(), scenario: sc, loads: &loads, turbines, extra_louvers: &[], supply_fans: fans, fan_models: &[], roof_absorptance: None })
    }

    #[test]
    fn supply_fans_blow_in_their_flow_and_it_leaves_through_the_openings() {
        let m = sample_warehouse();
        let sc = test_scenario(0.0, 28.0, 750.0);
        let before = run_with_fans(&m, &sc, &[], &[]);
        let fans = [fan("I1", WallId::B, 10.0, 8000.0), fan("I2", WallId::D, 10.0, 8000.0)];
        let after = run_with_fans(&m, &sc, &[], &fans);
        assert!(after.converged, "{:?}", after.notices);
        // Each fan lets in exactly its flow, as outdoor air.
        for f in &fans {
            let p = after.paths.iter().find(|p| p.id == f.id).unwrap();
            assert_eq!((p.kind, p.wall, p.quantity, p.outflow_m3h), (PathKind::SupplyFan, Some(f.wall), Some(1), 0.0));
            assert!((p.inflow_m3h - 8000.0).abs() < 1e-6, "{}", p.inflow_m3h);
        }
        // The room is pressurized: the air leaves through the openings.
        assert!(after.indoor_pressure_pa > before.indoor_pressure_pa);
        assert!(after.fresh_air_m3h >= 16000.0 - 1e-6 && after.fresh_air_m3h > before.fresh_air_m3h);
        assert!((after.ach - after.fresh_air_m3h / m.occupied_volume()).abs() < 1e-9);
        // Cooler with outdoor air blown in.
        assert!(after.indoor_temp_c < before.indoor_temp_c);
        // Mass balance with the fans.
        let inflow: f64 = after.paths.iter().map(|t| t.inflow_m3h * after.assumptions.outdoor_density).sum();
        let outflow: f64 = after.paths.iter().map(|t| t.outflow_m3h * after.assumptions.indoor_density).sum();
        assert!((inflow - outflow).abs() < 1e-3 * inflow, "in {inflow} out {outflow}");
        assert_eq!(serde_json::to_value(PathKind::SupplyFan).unwrap(), "supply_fan");
    }

    #[test]
    fn supply_fans_add_to_the_turbines() {
        let m = sample_warehouse();
        let mut sc = test_scenario(8.0, 28.0, 750.0);
        sc.opening_states.insert("P1".into(), 0.05);
        let turbines = install("turbine-31", 6);
        let alone = run_with_fans(&m, &sc, &turbines, &[]);
        let with = run_with_fans(&m, &sc, &turbines, &[fan("I1", WallId::B, 10.0, 10000.0)]);
        assert!(with.fresh_air_m3h > alone.fresh_air_m3h + 1000.0, "{} vs {}", with.fresh_air_m3h, alone.fresh_air_m3h);
        // Pressurized, the turbines take more air out.
        assert!(with.turbine_flow_m3h >= alone.turbine_flow_m3h);
    }

    #[test]
    fn supply_fans_need_an_outlet_and_a_free_wall() {
        let sealed = BuildingModel::base(UseType::Warehouse, 30.0, 20.0, 6.0);
        let sc = test_scenario(0.0, 20.0, 0.0);
        let r = run_with_fans(&sealed, &sc, &[], &[fan("I1", WallId::A, 10.0, 8000.0), fan("I2", WallId::C, 10.0, 8000.0)]);
        assert_eq!(r.notices.iter().filter(|n| n.key == keys::ENGINE_SUPPLY_FAN_WITHOUT_OUTLET).count(), 1);
        assert!(!has(&r, keys::ENGINE_FAN_WITHOUT_INLET));
        assert!(r.fresh_air_m3h < 1e-9);

        // A fan on a party wall, or without a flow, does not count.
        let mut m = sample_warehouse();
        m.walls.b.party_wall = true;
        let r = run_with_fans(&m, &sc, &[], &[fan("I1", WallId::B, 10.0, 8000.0), fan("I2", WallId::D, 10.0, 0.0)]);
        assert!(r.paths.iter().all(|p| p.kind != PathKind::SupplyFan));
    }

    #[test]
    fn too_much_supply_through_small_outlets_is_flagged() {
        let mut m = BuildingModel::base(UseType::Warehouse, 30.0, 20.0, 6.0);
        m.openings = vec![opening("V1", OpeningKind::Window, WallId::C, 15.0, 1.0, 1.0, 1.5, 1.0)];
        let sc = test_scenario(0.0, 20.0, 0.0);
        let small = run_with_fans(&m, &sc, &[], &[fan("I1", WallId::A, 10.0, 1000.0)]);
        assert!(!has(&small, keys::ENGINE_SUPPLY_FAN_HIGH_PRESSURE), "{:?}", small.notices);
        let big = run_with_fans(&m, &sc, &[], &[fan("I1", WallId::A, 10.0, 20000.0)]);
        let notice = big.notices.iter().find(|n| n.key == keys::ENGINE_SUPPLY_FAN_HIGH_PRESSURE).expect("high pressure");
        assert!(notice.params["pressure"].as_f64().unwrap() > SUPPLY_FAN_PRESSURE_LIMIT_PA);
        // The flow still enters: the model takes the rated flow and warns.
        assert!((big.fresh_air_m3h - 20000.0).abs() < 1.0, "{}", big.fresh_air_m3h);
    }

    #[test]
    fn a_catalog_fan_follows_its_curve_against_the_room() {
        let fan24 = Catalog::initial(Locale::En).fan("fan-24").unwrap().clone();
        let mut m = BuildingModel::base(UseType::Warehouse, 30.0, 20.0, 6.0);
        m.openings = vec![opening("V1", OpeningKind::Window, WallId::C, 15.0, 1.0, 1.0, 1.5, 1.0)];
        let sc = test_scenario(0.0, 20.0, 0.0);
        let loads = InternalLoads { people: 0, heat_per_person_w: 100.0, lighting_w_m2: 0.0 };
        let fans: Vec<SupplyFan> = (0..3).map(|i| SupplyFan { model_id: Some("fan-24".into()), ..fan(&format!("I{}", i + 1), WallId::A, 5.0 + 8.0 * i as f64, fan24.rated_flow()) }).collect();
        let run = |models: &[FanModel]| simulate(&SimInput { model: &m, site: site(), scenario: &sc, loads: &loads, turbines: &[], extra_louvers: &[], supply_fans: &fans, fan_models: models, roof_absorptance: None });
        let rated = run(&[]);
        let curved = run(std::slice::from_ref(&fan24));
        assert!(curved.converged, "{:?}", curved.notices);
        // Through one small window three fans cannot blow their rating: the curve and the building meet lower.
        assert!((rated.fresh_air_m3h - 27000.0).abs() < 1.0);
        assert!(curved.fresh_air_m3h < 0.8 * rated.fresh_air_m3h && curved.fresh_air_m3h > 1000.0, "{}", curved.fresh_air_m3h);
        // Each one delivers what its curve gives at the overpressure it meets.
        let p = curved.paths.iter().find(|p| p.id == "I1").unwrap();
        let against = curved.indoor_pressure_pa - p.height_m * GRAVITY * (curved.assumptions.indoor_density - curved.assumptions.outdoor_density);
        assert!((p.inflow_m3h - fan24.flow_at(against)).abs() < 0.02 * p.inflow_m3h, "{} vs {}", p.inflow_m3h, fan24.flow_at(against));
        assert_eq!(p.name.as_deref(), Some(fan24.name.as_str()));
        let point = curved.notices.iter().find(|n| n.key == keys::ENGINE_SUPPLY_FAN_OPERATING_POINT).expect("operating point");
        assert!(point.params["share"].as_f64().unwrap() < SUPPLY_FAN_LOW_SHARE);
        assert!(has(&curved, keys::ENGINE_SUPPLY_FAN_CURVE_PROVISIONAL) && !has(&curved, keys::ENGINE_SUPPLY_FAN_HIGH_PRESSURE));
        // Wide open, a curve fan blows almost its rating and says nothing.
        let mut open = m.clone();
        open.openings.push(opening("P1", OpeningKind::Gate, WallId::C, 5.0, 4.0, 4.0, 0.0, 1.0));
        let r = simulate(&SimInput { model: &open, site: site(), scenario: &sc, loads: &loads, turbines: &[], extra_louvers: &[], supply_fans: &fans[..1], fan_models: std::slice::from_ref(&fan24), roof_absorptance: None });
        assert!(r.fresh_air_m3h > 0.97 * fan24.rated_flow() && !has(&r, keys::ENGINE_SUPPLY_FAN_OPERATING_POINT), "{}", r.fresh_air_m3h);
    }

    #[test]
    fn supply_fans_already_in_the_walls_blow_in_their_flow() {
        let mut m = sample_warehouse();
        let mut x = existing("X1", ExistingVentKind::SupplyFan, "Old wall fans", None, None, Some(5000.0));
        x.wall = Some(WallId::B);
        m.existing_ventilation = vec![x];
        let sc = test_scenario(0.0, 28.0, 750.0);
        let r = run(&m, &sc, &[]);
        let p = r.paths.iter().find(|p| p.id == "X1").unwrap();
        assert_eq!((p.kind, p.existing_kind, p.wall, p.quantity), (PathKind::Existing, Some(ExistingVentKind::SupplyFan), Some(WallId::B), Some(2)));
        assert!((p.inflow_m3h - 10000.0).abs() < 1e-6 && r.fresh_air_m3h >= 10000.0);
        assert!(m.validate().iter().all(|f| f.element != "X1"));
        // On a party wall it does not count, and the model says so; without a wall it counts, with a warning.
        m.walls.b.party_wall = true;
        assert!(!run(&m, &sc, &[]).paths.iter().any(|p| p.id == "X1"));
        assert!(m.validate().iter().any(|f| f.element == "X1" && f.message.key == keys::FINDING_EXISTING_SUPPLY_ON_PARTY_WALL));
        m.existing_ventilation[0].wall = None;
        assert!(run(&m, &sc, &[]).paths.iter().any(|p| p.id == "X1" && p.inflow_m3h > 9999.0));
        assert!(m.validate().iter().any(|f| f.element == "X1" && f.message.key == keys::FINDING_EXISTING_SUPPLY_WALL_MISSING));
        m.existing_ventilation[0].flow_m3h = None;
        assert!(m.validate().iter().any(|f| f.element == "X1" && f.message.key == keys::FINDING_EXISTING_SIZE_MISSING));
        assert_eq!(serde_json::to_value(ExistingVentKind::SupplyFan).unwrap(), "supply_fan");
    }

    #[test]
    fn installed_supply_fans_blow_in_where_each_one_was_placed() {
        use crate::domain::building::WallSpot;
        let mut m = sample_warehouse();
        let mut x = existing("X1", ExistingVentKind::SupplyFan, "Old wall fans", None, None, Some(5000.0));
        x.wall = Some(WallId::B);
        // Without recorded spots: spread along the wall at the usual height.
        let usual = x.usual_height_m(&m);
        let spread = x.wall_spots(&m);
        let length = m.wall_length(WallId::B);
        assert_eq!(spread, vec![WallSpot { position_m: length * 0.25, height_m: usual }, WallSpot { position_m: length * 0.75, height_m: usual }]);
        // One recorded, the other spread; a spot past the end of the wall is pulled back to it.
        x.spots = vec![WallSpot { position_m: length + 5.0, height_m: 4.0 }];
        assert_eq!(x.wall_spots(&m), vec![WallSpot { position_m: length, height_m: 4.0 }, WallSpot { position_m: length * 0.5, height_m: usual }]);
        // Both recorded: the path is at their mean height and still blows in all their flow.
        x.spots = vec![WallSpot { position_m: 3.0, height_m: 3.0 }, WallSpot { position_m: 9.0, height_m: 4.0 }];
        m.existing_ventilation = vec![x];
        let r = run(&m, &test_scenario(0.0, 28.0, 750.0), &[]);
        let p = r.paths.iter().find(|p| p.id == "X1").unwrap();
        assert!((p.height_m - 3.5).abs() < 1e-9 && (p.inflow_m3h - 10000.0).abs() < 1e-6, "{p:?}");
        // Models saved before read with no spots and no diameter.
        let old: ExistingVentilation = serde_json::from_value(serde_json::json!({ "id": "X2", "kind": "supply_fan", "quantity": 1, "flowM3h": 4000.0, "wall": "A" })).unwrap();
        assert_eq!((old.spots.len(), old.diameter_cm, old.fan_diameter_m(), old.on_roof, old.roof_spots.len()), (0, None, 0.6, false, 0));
        assert_eq!(serde_json::to_value(WallSpot { position_m: 1.0, height_m: 2.0 }).unwrap(), serde_json::json!({ "positionM": 1.0, "heightM": 2.0 }));
    }

    #[test]
    fn installed_exhaust_fans_go_in_a_wall_or_on_the_roof() {
        use crate::domain::building::WallSpot;
        let mut m = sample_warehouse();
        m.existing_ventilation = vec![existing("X1", ExistingVentKind::ExhaustFan, "", None, None, Some(5000.0))];
        let sc = test_scenario(2.0, 28.0, 750.0);
        let path = |m: &BuildingModel| run(m, &sc, &[]).paths.into_iter().find(|p| p.id == "X1");
        // Nobody said where it is: it counts as it always did, with nothing to correct.
        let unplaced = path(&m).unwrap();
        assert_eq!((unplaced.wall, unplaced.height_m, unplaced.cp), (None, m.envelope.eave_height_m * 0.8, None));
        assert!(m.validate().iter().all(|f| f.element != "X1"));

        // In a wall: high on it until placed, then where its units are.
        m.existing_ventilation[0].wall = Some(WallId::B);
        let spread = m.existing_ventilation[0].wall_spots(&m);
        assert!(spread.len() == 2 && spread.iter().all(|s| s.height_m == m.envelope.eave_height_m * 0.8));
        m.existing_ventilation[0].spots = vec![WallSpot { position_m: 3.0, height_m: 4.0 }, WallSpot { position_m: 9.0, height_m: 5.0 }];
        let placed = path(&m).unwrap();
        assert_eq!((placed.wall, placed.height_m), (Some(WallId::B), 4.5));
        assert!(placed.cp.is_some() && (placed.outflow_m3h - unplaced.outflow_m3h).abs() < 1e-6 && (placed.outflow_m3h - 10000.0).abs() < 1.0);

        // On a party wall it cannot blow out.
        m.walls.b.party_wall = true;
        assert!(path(&m).is_none());
        assert!(m.validate().iter().any(|f| f.element == "X1" && f.message.key == keys::FINDING_EXISTING_EXHAUST_ON_PARTY_WALL && f.message.params["wall"] == "B"));

        // On the roof the wall no longer matters: at the height of the roof under each unit.
        m.existing_ventilation[0].on_roof = true;
        m.existing_ventilation[0].roof_spots = vec![[5.0, 2.0], [25.0, 10.0]];
        let above = path(&m).unwrap();
        assert_eq!(above.wall, None);
        assert!((above.height_m - (m.roof_height_at(5.0, 2.0) + m.roof_height_at(25.0, 10.0)) / 2.0).abs() < 1e-9);
        assert!((above.outflow_m3h - 10000.0).abs() < 1.0);
        assert!(m.validate().iter().all(|f| f.element != "X1"));
        let json = serde_json::to_value(&m.existing_ventilation[0]).unwrap();
        assert_eq!((&json["onRoof"], &json["roofSpots"][0][0]), (&serde_json::json!(true), &serde_json::json!(5.0)));
    }

    #[test]
    fn an_exhaust_fan_on_the_roof_draws_from_the_attic_unless_it_has_a_duct() {
        use crate::domain::building::Ceiling;
        let mut m = sample_warehouse();
        let mut x = existing("X1", ExistingVentKind::ExhaustFan, "", None, None, Some(5000.0));
        x.on_roof = true;
        m.existing_ventilation = vec![x];
        let sc = test_scenario(0.0, 28.0, 0.0);
        let with = |connection: CeilingConnection, grille_area_m2: f64, m: &BuildingModel| {
            let mut m = m.clone();
            m.roof.ceiling = Ceiling { exists: true, height_m: 4.0, connection, grille_area_m2, grilles: vec![] };
            run(&m, &sc, &[])
        };
        // With a duct, or through the grilles, the room renews its air.
        for r in [with(CeilingConnection::Ducts, 0.0, &m), with(CeilingConnection::Grilles, 4.0, &m)] {
            assert!((r.fresh_air_m3h - 10000.0).abs() < 150.0, "{}", r.fresh_air_m3h);
            assert!(!r.notices.iter().any(|n| n.key == keys::ENGINE_FAN_WITHOUT_INLET));
        }
        // A closed attic gives it no air, and neither does a building with no opening at all.
        m.openings.clear();
        for connection in [CeilingConnection::Ducts, CeilingConnection::Grilles] {
            let r = with(connection, 4.0, &m);
            assert_eq!(r.notices.iter().filter(|n| n.key == keys::ENGINE_FAN_WITHOUT_INLET).count(), 1);
            assert!(r.fresh_air_m3h < 1e-6 && r.paths.iter().find(|p| p.id == "X1").unwrap().outflow_m3h < 1e-6);
        }
    }

    #[test]
    fn existing_turbines_work_at_the_height_of_the_roof_where_they_are() {
        let mut m = sample_warehouse();
        m.existing_ventilation = vec![existing("X1", ExistingVentKind::WindTurbine, "", Some(60.0), None, None)];
        let sc = test_scenario(0.0, 24.0, 700.0);
        let path = |m: &BuildingModel| run(m, &sc, &[]).paths.into_iter().find(|p| p.id == "X1").unwrap();
        let at_the_top = path(&m);
        assert!((at_the_top.height_m - m.max_height() - 0.3).abs() < 1e-9);
        m.existing_ventilation[0].roof_spots = vec![[10.0, 1.0], [20.0, 1.0]];
        let by_the_eave = path(&m);
        assert!(by_the_eave.height_m < at_the_top.height_m && by_the_eave.outflow_m3h < at_the_top.outflow_m3h);
    }
}
