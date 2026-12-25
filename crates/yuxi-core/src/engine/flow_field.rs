//! Simplified flow field for the viewer (level 2 of the first version).
//!
//! A potential flow is solved on a voxel grid: air enters and leaves exactly
//! where and in the amount level 1 computed, and inside the building it
//! spreads without creating or losing mass. It models neither turbulence nor
//! buoyancy: it shows the path, it does not replace a CFD study.

use super::layout;
use super::network::{PathKind, PathResult, SimResult};
use super::physics::AIR_CP;
use crate::domain::building::{BuildingModel, CeilingConnection, CeilingGrille, ExistingVentKind, Opening, SupplyFan, WallId};
use crate::domain::message::{keys, Message};
use crate::domain::project::{LayoutStrategy, Proposal, TurbineGroup};
use base64::Engine;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FlowPoint {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    /// Flow through this point (m³/s), always positive.
    pub flow_m3s: f64,
    /// What it crosses the roof through, to draw the air coming down from the
    /// outside. Missing for the walls, the ceiling and in fields stored before.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub roof: Option<RoofPassage>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RoofPassage {
    Turbine,
    Opening,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FlowField {
    pub nx: usize,
    pub ny: usize,
    pub nz: usize,
    /// Side of the voxel (m).
    pub cell_size_m: f64,
    /// Velocity per cell, three little-endian `f32` (x, y, z) in base64. The
    /// index of cell (i, j, k) is `i + nx·(j + ny·k)`.
    pub velocity_b64: String,
    /// One byte per cell: 1 if it is air, 0 if it lies outside the building.
    pub fluid_b64: String,
    /// Temperature per cell (°C), one little-endian `f32` in base64, with the
    /// same index as the velocity.
    pub temperature_b64: String,
    pub sources: Vec<FlowPoint>,
    pub sinks: Vec<FlowPoint>,
    pub max_speed_ms: f64,
    pub mean_speed_ms: f64,
    /// Total flow that crosses the building in the field (m³/h).
    pub flow_m3h: f64,
    pub domain_height_m: f64,
    pub iterations: u32,
    /// Set when there is no circulation to show.
    pub notice: Option<Message>,
    pub outdoor_temp_c: f64,
    /// Mean temperature of the air that leaves: the indoor one of level 1.
    pub indoor_temp_c: f64,
    /// Hottest zone: temperature exceeded by only 5 % of the air. An isolated
    /// cell (the oven's, a corner without flow) is not representative.
    pub hot_zone_temp_c: f64,
}

struct Grid {
    nx: usize,
    ny: usize,
    nz: usize,
    dx: f64,
    fluid: Vec<bool>,
}

impl Grid {
    fn idx(&self, i: usize, j: usize, k: usize) -> usize {
        i + self.nx * (j + self.ny * k)
    }

    fn cell(&self, x: f64, y: f64, z: f64) -> (usize, usize, usize) {
        let c = |v: f64, n: usize| ((v / self.dx).floor().max(0.0) as usize).min(n - 1);
        (c(x, self.nx), c(y, self.ny), c(z, self.nz))
    }

    /// Highest air cell of column (i, j).
    fn top(&self, i: usize, j: usize) -> Option<usize> {
        (0..self.nz).rev().find(|&k| self.fluid[self.idx(i, j, k)])
    }

    /// Air cell closest to (i, j, k) going down the column.
    fn down_to_air(&self, i: usize, j: usize, k: usize) -> Option<usize> {
        (0..=k.min(self.nz - 1)).rev().find(|&kk| self.fluid[self.idx(i, j, kk)])
    }
}

/// Source or sink applied to a boundary cell: signed flow (positive enters)
/// and direction towards the inside, to draw the velocity on the face right.
struct Boundary {
    cell: usize,
    flow: f64,
    normal: [f64; 3],
    point: FlowPoint,
}

/// Boundary cell with its inward normal and the point it stands for.
type BoundaryCell = (usize, [f64; 3], [f64; 3]);

/// Solves the field for a level 1 result.
///
/// `proposal` gives the position of the turbines; `target_cells` sets the
/// resolution (about 40,000 cells solve in tenths of a second).
pub fn compute(model: &BuildingModel, result: &SimResult, proposal: Option<&Proposal>, target_cells: usize) -> FlowField {
    let e = &model.envelope;
    let ceiling = &model.roof.ceiling;
    let with_ceiling = ceiling.exists && ceiling.height_m > 0.0;
    let height = if with_ceiling { ceiling.height_m } else { model.max_height() };
    let box_volume = e.length_m * e.width_m * height;
    let smallest = e.length_m.min(e.width_m).min(height);
    let dx = (box_volume / target_cells.max(1000) as f64).cbrt().clamp(0.15, 1.5).min(smallest / 5.0).max(0.05);
    let n = |v: f64| ((v / dx).ceil() as usize).max(2);
    let (nx, ny, nz) = (n(e.length_m), n(e.width_m), n(height));
    let mut grid = Grid { nx, ny, nz, dx, fluid: vec![false; nx * ny * nz] };
    for k in 0..nz {
        for j in 0..ny {
            for i in 0..nx {
                let (x, y, z) = ((i as f64 + 0.5) * dx, (j as f64 + 0.5) * dx, (k as f64 + 0.5) * dx);
                let roof = if with_ceiling { ceiling.height_m } else { model.roof_height_at(x.min(e.length_m), y.min(e.width_m)) };
                // The first layer is always air so that no column is left empty.
                let id = grid.idx(i, j, k);
                grid.fluid[id] = k == 0 || z < roof;
            }
        }
    }

    let mut boundaries: Vec<Boundary> = vec![];

    // Wall openings and supply fans: the cells next to the wall inside the
    // opening, or inside the square the fan's ring takes.
    // Each footprint carries the share of its path's flow it lets through.
    let mut fans: Vec<(Opening, f64)> = proposal.into_iter().flat_map(|p| p.supply_fans.iter()).map(|f| (f.footprint(), 1.0)).collect();
    // Fans already in the walls: each unit where it is on its wall (spread
    // along it when not recorded), sharing the flow of their one path. A supply
    // fan nobody placed blows in through wall A.
    for v in &model.existing_ventilation {
        let Some(wall) = v.fan_wall().or((v.kind == ExistingVentKind::SupplyFan).then_some(WallId::A)) else { continue };
        let d = v.fan_diameter_m();
        let spots = v.wall_spots(model);
        let share = 1.0 / spots.len().max(1) as f64;
        for s in spots {
            fans.push((Opening { id: v.id.clone(), wall, position_m: s.position_m, width_m: d, height_m: d, sill_height_m: (s.height_m - d / 2.0).max(0.0), ..SupplyFan::footprint_like() }, share));
        }
    }
    let all = model.openings.iter().chain(proposal.into_iter().flat_map(|p| p.inlet_louvers.iter())).map(|o| (o, 1.0)).chain(fans.iter().map(|(o, share)| (o, *share)));
    for (o, share) in all {
        let wall_fan = |t: &&PathResult| t.kind == PathKind::Existing && matches!(t.existing_kind, Some(ExistingVentKind::SupplyFan | ExistingVentKind::ExhaustFan));
        let Some(t) = result.paths.iter().find(|t| t.id == o.id && (matches!(t.kind, PathKind::Opening | PathKind::ProposedLouver | PathKind::SupplyFan) || wall_fan(t))) else {
            continue;
        };
        let (inflow, outflow) = (share * t.inflow_m3h / 3600.0, share * t.outflow_m3h / 3600.0);
        if inflow + outflow < 1e-9 {
            continue;
        }
        let normal: [f64; 3] = match o.wall {
            WallId::A => [0.0, 1.0, 0.0],
            WallId::B => [-1.0, 0.0, 0.0],
            WallId::C => [0.0, -1.0, 0.0],
            WallId::D => [1.0, 0.0, 0.0],
        };
        let steps_h = ((o.width_m / dx).ceil() as usize).max(1);
        let steps_v = ((o.height_m / dx).ceil() as usize).max(1);
        let mut lower = vec![];
        let mut upper = vec![];
        let mut seen = std::collections::HashSet::new();
        for iv in 0..steps_v {
            let z = (o.sill_height_m + o.height_m * (iv as f64 + 0.5) / steps_v as f64).min(height - 0.01);
            for ih in 0..steps_h {
                let pos = o.position_m - o.width_m / 2.0 + o.width_m * (ih as f64 + 0.5) / steps_h as f64;
                let (x, y) = model.point_on_wall(o.wall, pos.clamp(0.0, model.wall_length(o.wall)));
                // Half a voxel inwards to land in the cell next to the wall.
                let (i, j, k) = grid.cell(x + normal[0] * dx * 0.5, y + normal[1] * dx * 0.5, z);
                let Some(k) = grid.down_to_air(i, j, k) else { continue };
                let cell = grid.idx(i, j, k);
                if !seen.insert(cell) {
                    continue;
                }
                let item = (cell, normal, [x, y, z]);
                if iv * 2 < steps_v {
                    lower.push(item);
                } else {
                    upper.push(item);
                }
            }
        }
        if inflow > 1e-9 && outflow > 1e-9 && !lower.is_empty() && !upper.is_empty() {
            // Flow in both directions: it enters at the bottom and leaves at the top.
            add(&o.id, lower, inflow, None, &mut boundaries);
            add(&o.id, upper, -outflow, None, &mut boundaries);
        } else {
            let mut joined = lower;
            joined.extend(upper);
            add(&o.id, joined, inflow - outflow, None, &mut boundaries);
        }
    }

    // Outlets through the top: turbines, existing ventilation and ceiling.
    let downwards = [0.0, 0.0, -1.0];
    let on_roof = |grid: &Grid, points: &[[f64; 2]]| -> Vec<BoundaryCell> {
        points
            .iter()
            .filter_map(|p| {
                let (i, j, _) = grid.cell(p[0], p[1], 0.0);
                let k = grid.top(i, j)?;
                Some((grid.idx(i, j, k), downwards, [p[0], p[1], (k as f64 + 1.0) * grid.dx]))
            })
            .collect()
    };
    let ridge = |n: u32, throat_cm: f64| layout::place(model, n, throat_cm, LayoutStrategy::Ridge);
    // Turbines one by one when the network knows the flow of each: some can let
    // air in while others of the same model take it out.
    let turbines = |t: &PathResult, positions: &[[f64; 2]], net: f64, boundaries: &mut Vec<Boundary>| {
        if t.unit_flows_m3h.len() == positions.len() {
            for (position, flow) in positions.iter().zip(&t.unit_flows_m3h) {
                add(&t.id, on_roof(&grid, &[*position]), flow / 3600.0, Some(RoofPassage::Turbine), boundaries);
            }
        } else {
            add(&t.id, on_roof(&grid, positions), net, Some(RoofPassage::Turbine), boundaries);
        }
    };
    // Groups of the same model come in the order of the proposal.
    let mut groups: Vec<&TurbineGroup> = proposal.into_iter().flat_map(|p| p.groups.iter()).filter(|g| g.quantity > 0).collect();
    for t in &result.paths {
        let group = (t.kind == PathKind::Turbine).then(|| groups.iter().position(|g| g.model_id == t.id)).flatten().map(|i| groups.remove(i));
        let net = (t.inflow_m3h - t.outflow_m3h) / 3600.0;
        if net.abs() < 1e-9 && t.unit_flows_m3h.is_empty() {
            continue;
        }
        match t.kind {
            PathKind::Turbine => {
                // With a ceiling they only reach the occupied space if they come down with a duct.
                if with_ceiling && ceiling.connection != CeilingConnection::Ducts {
                    continue;
                }
                let positions: Vec<[f64; 2]> = group.map(|g| g.positions.clone()).filter(|p| !p.is_empty()).unwrap_or_else(|| ridge(4, 50.0));
                turbines(t, &positions, net, &mut boundaries);
            }
            PathKind::Existing => {
                let item = model.existing_ventilation.iter().find(|v| v.id == t.id);
                // Fans in the walls go with the openings.
                if t.existing_kind == Some(ExistingVentKind::SupplyFan) || item.is_some_and(|v| v.fan_wall().is_some()) {
                    continue;
                }
                // Under a ceiling, only a fan with a duct reaches the occupied space.
                let ducted = ceiling.connection == CeilingConnection::Ducts && item.is_some_and(|v| v.is_roof_fan());
                if with_ceiling && !ducted {
                    continue;
                }
                let positions = match item {
                    Some(v) if !v.roof_spots.is_empty() => v.roof_positions(model),
                    _ => ridge(item.map_or(1, |v| v.quantity.max(1)).min(40), 50.0),
                };
                if t.existing_kind == Some(ExistingVentKind::WindTurbine) {
                    turbines(t, &positions, net, &mut boundaries);
                } else {
                    add(&t.id, on_roof(&grid, &positions), net, Some(RoofPassage::Opening), &mut boundaries);
                }
            }
            PathKind::Ceiling => {
                // Drawn grilles take the air where they are; a total typed by hand is spread over the ceiling.
                let positions = if ceiling.grilles.is_empty() { ridge(6, 100.0) } else { grille_points(&ceiling.grilles, e.length_m, e.width_m, grid.dx) };
                add(&t.id, on_roof(&grid, &positions), net, None, &mut boundaries);
            }
            PathKind::Opening | PathKind::ProposedLouver | PathKind::SupplyFan => {}
        }
    }

    // The field must conserve volume: the outlets are adjusted to the inlets.
    let inflow: f64 = boundaries.iter().filter(|b| b.flow > 0.0).map(|b| b.flow).sum();
    let outflow: f64 = -boundaries.iter().filter(|b| b.flow < 0.0).map(|b| b.flow).sum::<f64>();
    let total = grid.fluid.len();
    let mut vel = vec![0f32; total * 3];
    let mut iterations = 0;
    let mut notice = None;
    let mut temp = vec![result.outdoor_temp_c as f32; total];
    if inflow > 1e-9 && outflow > 1e-9 {
        let scale = inflow / outflow;
        for b in boundaries.iter_mut().filter(|b| b.flow < 0.0) {
            b.flow *= scale;
            b.point.flow_m3s *= scale;
        }
        let mut source = vec![0f64; total];
        for b in &boundaries {
            source[b.cell] += b.flow / dx;
        }
        let (phi, its) = solve_potential(&grid, &source);
        iterations = its;
        velocities(&grid, &phi, &boundaries, &mut vel);
        temp = temperatures(&grid, &phi, &boundaries, model, result);
    } else {
        notice = Some(Message::new(keys::ENGINE_FLOW_FIELD_NO_CIRCULATION));
    }

    let mut max_speed = 0f64;
    let mut sum = 0f64;
    let mut air_cells = 0usize;
    for c in 0..total {
        if grid.fluid[c] {
            let v = ((vel[3 * c] as f64).powi(2) + (vel[3 * c + 1] as f64).powi(2) + (vel[3 * c + 2] as f64).powi(2)).sqrt();
            max_speed = max_speed.max(v);
            sum += v;
            air_cells += 1;
        }
    }
    let b64 = base64::engine::general_purpose::STANDARD;
    let bytes: Vec<u8> = vel.iter().flat_map(|v| v.to_le_bytes()).collect();
    let mask: Vec<u8> = grid.fluid.iter().map(|&f| f as u8).collect();
    FlowField {
        nx,
        ny,
        nz,
        cell_size_m: dx,
        velocity_b64: b64.encode(bytes),
        fluid_b64: b64.encode(mask),
        sources: boundaries.iter().filter(|b| b.flow > 0.0).map(|b| b.point.clone()).collect(),
        sinks: boundaries.iter().filter(|b| b.flow < 0.0).map(|b| b.point.clone()).collect(),
        max_speed_ms: max_speed,
        mean_speed_ms: if air_cells > 0 { sum / air_cells as f64 } else { 0.0 },
        flow_m3h: inflow * 3600.0,
        domain_height_m: height,
        iterations,
        notice,
        hot_zone_temp_c: {
            let mut air: Vec<f32> = (0..total).filter(|c| grid.fluid[*c]).map(|c| temp[c]).collect();
            air.sort_by(|a, b| a.total_cmp(b));
            air.get(air.len().saturating_sub(1) * 95 / 100).map_or(result.outdoor_temp_c, |t| *t as f64)
        },
        temperature_b64: b64.encode(temp.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>()),
        outdoor_temp_c: result.outdoor_temp_c,
        indoor_temp_c: result.indoor_temp_c,
    }
}

/// Spreads a flow (positive enters, negative leaves) over the boundary cells.
/// Most points one grille is sampled with along each side.
const GRILLE_POINTS_PER_SIDE: usize = 6;

/// Points that stand for the drawn ceiling grilles: a lattice over each one,
/// about one point per cell, so a larger grille takes a larger share of the air.
fn grille_points(grilles: &[CeilingGrille], length_m: f64, width_m: f64, dx: f64) -> Vec<[f64; 2]> {
    let count = |side: f64| ((side / dx).round() as usize).clamp(1, GRILLE_POINTS_PER_SIDE);
    let mut points = vec![];
    for g in grilles.iter().filter(|g| g.area_m2() > 0.0) {
        let (nx, ny) = (count(g.length_m), count(g.width_m));
        for i in 0..nx {
            for j in 0..ny {
                let x = g.x_m - g.length_m / 2.0 + (i as f64 + 0.5) * g.length_m / nx as f64;
                let y = g.y_m - g.width_m / 2.0 + (j as f64 + 0.5) * g.width_m / ny as f64;
                points.push([x.clamp(0.0, length_m), y.clamp(0.0, width_m)]);
            }
        }
    }
    points
}

fn add(id: &str, cells: Vec<BoundaryCell>, flow: f64, roof: Option<RoofPassage>, boundaries: &mut Vec<Boundary>) {
    if cells.is_empty() || flow.abs() < 1e-9 {
        return;
    }
    let share = flow / cells.len() as f64;
    for (cell, normal, point) in cells {
        boundaries.push(Boundary { cell, flow: share, normal, point: FlowPoint { id: id.to_string(), x: point[0], y: point[1], z: point[2], flow_m3s: share.abs(), roof } });
    }
}

const NEIGHBOURS: [(i64, i64, i64); 6] = [(-1, 0, 0), (1, 0, 0), (0, -1, 0), (0, 1, 0), (0, 0, -1), (0, 0, 1)];

fn neighbour(g: &Grid, i: usize, j: usize, k: usize, d: (i64, i64, i64)) -> Option<usize> {
    let (a, b, c) = (i as i64 + d.0, j as i64 + d.1, k as i64 + d.2);
    if a < 0 || b < 0 || c < 0 || a >= g.nx as i64 || b >= g.ny as i64 || c >= g.nz as i64 {
        return None;
    }
    let id = g.idx(a as usize, b as usize, c as usize);
    g.fluid[id].then_some(id)
}

/// Conjugate gradient with a diagonal preconditioner on the grid's Laplacian.
/// The system is singular (the potential admits a constant), but it is
/// consistent because the sources add up to zero.
fn solve_potential(g: &Grid, source: &[f64]) -> (Vec<f64>, u32) {
    let total = g.fluid.len();
    // List of air neighbours per cell, so indices are not recomputed in every product.
    let mut neighbours: Vec<[u32; 6]> = vec![[u32::MAX; 6]; total];
    let mut degree = vec![0f64; total];
    for k in 0..g.nz {
        for j in 0..g.ny {
            for i in 0..g.nx {
                let c = g.idx(i, j, k);
                if !g.fluid[c] {
                    continue;
                }
                for (n, d) in NEIGHBOURS.iter().enumerate() {
                    if let Some(v) = neighbour(g, i, j, k, *d) {
                        neighbours[c][n] = v as u32;
                        degree[c] += 1.0;
                    }
                }
            }
        }
    }
    let apply = |x: &[f64], y: &mut [f64]| {
        for c in 0..total {
            if degree[c] == 0.0 {
                y[c] = 0.0;
                continue;
            }
            let mut s = degree[c] * x[c];
            for &v in &neighbours[c] {
                if v != u32::MAX {
                    s -= x[v as usize];
                }
            }
            y[c] = s;
        }
    };
    let dot = |a: &[f64], b: &[f64]| a.iter().zip(b).map(|(x, y)| x * y).sum::<f64>();

    let mut x = vec![0f64; total];
    let mut r: Vec<f64> = (0..total).map(|c| if degree[c] > 0.0 { source[c] } else { 0.0 }).collect();
    let norm_b = dot(&r, &r).sqrt();
    if norm_b < 1e-14 {
        return (x, 0);
    }
    let mut z: Vec<f64> = (0..total).map(|c| if degree[c] > 0.0 { r[c] / degree[c] } else { 0.0 }).collect();
    let mut p = z.clone();
    let mut ap = vec![0f64; total];
    let mut rz = dot(&r, &z);
    let mut its = 0;
    for it in 1..=800 {
        its = it;
        apply(&p, &mut ap);
        let pap = dot(&p, &ap);
        if pap.abs() < 1e-30 {
            break;
        }
        let alpha = rz / pap;
        for c in 0..total {
            x[c] += alpha * p[c];
            r[c] -= alpha * ap[c];
        }
        if dot(&r, &r).sqrt() < 1e-5 * norm_b {
            break;
        }
        for c in 0..total {
            z[c] = if degree[c] > 0.0 { r[c] / degree[c] } else { 0.0 };
        }
        let rz_new = dot(&r, &z);
        let beta = rz_new / rz;
        rz = rz_new;
        for c in 0..total {
            p[c] = z[c] + beta * p[c];
        }
    }
    (x, its)
}

/// Illustrative temperature field: air enters at the outdoor temperature and
/// warms up as it travels through the building, carried by the same flow the
/// viewer shows.
///
/// Heat is released where it arises: the sun's under the roof, each source's
/// at its place and that of people and lighting in the occupied band. The
/// transport is solved in steady state (upwind scheme with a slight diffusion)
/// and the result is anchored to level 1: the air that leaves has, on average,
/// the indoor temperature the flow network computed.
fn temperatures(g: &Grid, phi: &[f64], boundaries: &[Boundary], model: &BuildingModel, r: &SimResult) -> Vec<f32> {
    let total = g.fluid.len();
    let t_out = r.outdoor_temp_c;
    let rise = r.indoor_temp_c - t_out;
    let mut output = vec![t_out as f32; total];
    if rise <= 0.05 {
        return output;
    }

    // Heat each cell receives (W).
    let mut heat = vec![0f64; total];
    let solar = (r.solar_gain_kw * 1000.0).max(0.0) / (g.nx * g.ny) as f64;
    for j in 0..g.ny {
        for i in 0..g.nx {
            if let Some(k) = g.top(i, j) {
                heat[g.idx(i, j, k)] += solar;
            }
        }
    }
    let mut point_sources = 0.0;
    for f in &model.heat_sources {
        // The power level 1 counted for it: the nameplate one, or the one
        // derived from its measured temperature.
        let Some(kw) = r.heat_sources.iter().find(|h| h.id == f.id).map(|h| h.power_kw).or(f.power_kw) else { continue };
        if let (Some(x), Some(y)) = (f.x_m, f.y_m) {
            let (i, j, k) = g.cell(x, y, f.z_m.max(0.0) + f.height_m.max(0.0) / 2.0);
            if let Some(k) = g.down_to_air(i, j, k) {
                heat[g.idx(i, j, k)] += kw.max(0.0) * 1000.0;
                point_sources += kw.max(0.0) * 1000.0;
            }
        }
    }
    let layers = ((2.0 / g.dx).ceil() as usize).clamp(1, g.nz);
    let low: Vec<usize> = (0..layers * g.nx * g.ny).filter(|c| g.fluid[*c]).collect();
    let spread = (r.internal_gain_kw * 1000.0 - point_sources).max(0.0) / low.len().max(1) as f64;
    for c in &low {
        heat[*c] += spread;
    }

    // Flows per face (from the potential) and through the boundary openings.
    let mut neighbours: Vec<[u32; 6]> = vec![[u32::MAX; 6]; total];
    for k in 0..g.nz {
        for j in 0..g.ny {
            for i in 0..g.nx {
                let c = g.idx(i, j, k);
                if g.fluid[c] {
                    for (n, d) in NEIGHBOURS.iter().enumerate() {
                        if let Some(v) = neighbour(g, i, j, k, *d) {
                            neighbours[c][n] = v as u32;
                        }
                    }
                }
            }
        }
    }
    let mut boundary_out = vec![0f64; total];
    let mut flow = 0.0;
    for b in boundaries {
        if b.flow < 0.0 {
            boundary_out[b.cell] -= b.flow;
        } else {
            flow += b.flow;
        }
    }
    // Equivalent turbulent mixing: it avoids unreal peaks where air hardly moves.
    let mixing = 0.15 * flow / (total as f64).powf(2.0 / 3.0);
    let capacity = 1.1 * AIR_CP;

    let mut theta = vec![0f64; total];
    for sweep in 0..300 {
        let mut change: f64 = 0.0;
        let mut maximum: f64 = 0.0;
        for step in 0..total {
            // Alternate sweeps in both directions to follow the flow wherever it comes from.
            let c = if sweep % 2 == 0 { step } else { total - 1 - step };
            if !g.fluid[c] {
                continue;
            }
            let mut incoming = heat[c] / capacity;
            let mut outgoing = boundary_out[c];
            for &v in &neighbours[c] {
                if v == u32::MAX {
                    continue;
                }
                let v = v as usize;
                let f = (phi[c] - phi[v]) * g.dx;
                if f > 0.0 {
                    outgoing += f;
                } else {
                    incoming -= f * theta[v];
                }
                incoming += mixing * theta[v];
                outgoing += mixing;
            }
            if outgoing > 1e-15 {
                let new = incoming / outgoing;
                change = change.max((new - theta[c]).abs());
                theta[c] = new;
                maximum = maximum.max(new);
            }
        }
        if sweep > 8 && change < 2e-4 * maximum.max(1e-12) {
            break;
        }
    }

    let weights: f64 = boundary_out.iter().sum();
    let outlet_mean = if weights > 0.0 { (0..total).map(|c| boundary_out[c] * theta[c]).sum::<f64>() / weights } else { 0.0 };
    for c in 0..total {
        if g.fluid[c] {
            // Without spread heat, all the air stays at the mean indoor temperature.
            let above = if outlet_mean > 1e-12 { (theta[c] / outlet_mean * rise).min(3.0 * rise) } else { rise };
            output[c] = (t_out + above) as f32;
        }
    }
    output
}

/// Velocity at the centre of each cell: mean of the velocities of its faces.
fn velocities(g: &Grid, phi: &[f64], boundaries: &[Boundary], vel: &mut [f32]) {
    let dx = g.dx;
    for k in 0..g.nz {
        for j in 0..g.ny {
            for i in 0..g.nx {
                let c = g.idx(i, j, k);
                if !g.fluid[c] {
                    continue;
                }
                let mut u = [0f64; 3];
                for (n, d) in NEIGHBOURS.iter().enumerate() {
                    if let Some(v) = neighbour(g, i, j, k, *d) {
                        // u = −∇φ: towards the neighbour if φ drops in that direction.
                        let face = (phi[c] - phi[v]) / dx;
                        let axis = n / 2;
                        let sign = if n % 2 == 0 { -1.0 } else { 1.0 };
                        u[axis] += 0.5 * sign * face;
                    }
                }
                for e in 0..3 {
                    vel[3 * c + e] = u[e] as f32;
                }
            }
        }
    }
    // Boundary faces: air crosses the wall or the roof with the imposed flow.
    for b in boundaries {
        let v = b.flow / (dx * dx);
        for e in 0..3 {
            vel[3 * b.cell + e] += (0.5 * v * b.normal[e]) as f32;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::building::tests::sample_warehouse;
    use crate::domain::catalog::Catalog;
    use crate::domain::project::tests::test_scenario;
    use crate::domain::project::InternalLoads;
    use crate::domain::settings::Locale;
    use crate::engine::network::tests::site;
    use crate::domain::building::Ceiling;
    use crate::engine::network::{simulate, InstalledTurbine, SimInput, CEILING_PATH_ID};

    fn decode(c: &FlowField) -> (Vec<f32>, Vec<u8>) {
        let b64 = base64::engine::general_purpose::STANDARD;
        let bytes = b64.decode(&c.velocity_b64).unwrap();
        let vel = bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
        (vel, b64.decode(&c.fluid_b64).unwrap())
    }

    fn case() -> (BuildingModel, SimResult, Proposal) {
        let m = sample_warehouse();
        let cat = Catalog::initial(Locale::En);
        let turbines = vec![InstalledTurbine { model: cat.turbine("turbine-31").unwrap().clone(), quantity: 6, neck_height_m: 0.3, positions: vec![] }];
        let sc = test_scenario(0.0, 27.0, 750.0);
        let r = simulate(&SimInput { model: &m, site: site(), scenario: &sc, loads: &InternalLoads::default(), turbines: &turbines, extra_louvers: &[], supply_fans: &[], fan_models: &[], roof_absorptance: None });
        let p = Proposal {
            groups: vec![TurbineGroup {
                model_id: "turbine-31".into(),
                quantity: 6,
                neck_height_m: 0.3,
                strategy: Default::default(),
                positions: layout::place(&m, 6, 50.0, LayoutStrategy::Ridge),
                base_id: None,
            }],
            ..Default::default()
        };
        (m, r, p)
    }

    #[test]
    fn the_field_conserves_volume_and_respects_the_roof() {
        let (m, r, p) = case();
        let c = compute(&m, &r, Some(&p), 12_000);
        assert!(c.notice.is_none(), "{:?}", c.notice);
        let (vel, fluid) = decode(&c);
        assert_eq!(vel.len(), c.nx * c.ny * c.nz * 3);
        assert_eq!(fluid.len(), c.nx * c.ny * c.nz);
        let inflow: f64 = c.sources.iter().map(|f| f.flow_m3s).sum();
        let outflow: f64 = c.sinks.iter().map(|f| f.flow_m3s).sum();
        assert!((inflow - outflow).abs() < 1e-6 * inflow, "{inflow} vs {outflow}");
        assert!(inflow > 0.1);
        // Cells above the roof are not air: at the eave (y≈0) the roof is at 6 m.
        let k_top = c.nz - 1;
        assert_eq!(fluid[c.nx * c.ny * k_top], 0);
        let j_mid = c.ny / 2;
        assert_eq!(fluid[c.nx / 2 + c.nx * (j_mid + c.ny * k_top)], 1);
        // There is movement and it is finite.
        assert!(c.max_speed_ms > 0.01 && c.max_speed_ms.is_finite());
        assert!(vel.iter().all(|v| v.is_finite()));
        assert!(c.iterations > 0 && c.iterations < 800, "{}", c.iterations);

        // Temperature: air enters fresh, leaves on average at the indoor
        // temperature of level 1 and the hottest stays at the top, under the roof.
        let b64 = base64::engine::general_purpose::STANDARD;
        let temp: Vec<f32> = b64.decode(&c.temperature_b64).unwrap().chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
        assert_eq!(temp.len(), fluid.len());
        assert!(r.indoor_temp_c > r.outdoor_temp_c + 1.0);
        assert!(temp.iter().all(|t| *t as f64 >= r.outdoor_temp_c - 1e-3 && t.is_finite()));
        let at = |x: f64, y: f64, z: f64| temp[(x / c.cell_size_m) as usize + c.nx * ((y / c.cell_size_m) as usize + c.ny * (z / c.cell_size_m) as usize)] as f64;
        let inlet = &c.sources[0];
        assert!(at(inlet.x.min(29.5), inlet.y.max(0.3), inlet.z) < r.outdoor_temp_c + 0.5 * (r.indoor_temp_c - r.outdoor_temp_c));
        let layer = |k: usize| {
            let v: Vec<f64> = (0..c.nx * c.ny).filter(|i| fluid[i + c.nx * c.ny * k] == 1).map(|i| temp[i + c.nx * c.ny * k] as f64).collect();
            v.iter().sum::<f64>() / v.len() as f64
        };
        assert!(layer(c.nz - 2) > layer(1), "top {} vs bottom {}", layer(c.nz - 2), layer(1));
        assert!(c.hot_zone_temp_c >= r.indoor_temp_c);
        assert_eq!(c.indoor_temp_c, r.indoor_temp_c);
    }

    #[test]
    fn air_rises_towards_the_turbines() {
        let (m, r, p) = case();
        let c = compute(&m, &r, Some(&p), 12_000);
        let (vel, fluid) = decode(&c);
        // Under a turbine, the mean vertical component points up.
        let [x, y] = p.groups[0].positions[0];
        let (i, j) = ((x / c.cell_size_m) as usize, (y / c.cell_size_m) as usize);
        let mut sum = 0.0;
        for k in 0..c.nz {
            let id = i + c.nx * (j + c.ny * k);
            if fluid[id] == 1 {
                sum += vel[3 * id + 2] as f64;
            }
        }
        assert!(sum > 0.0, "{sum}");
    }

    #[test]
    fn air_comes_in_through_the_turbines_when_too_much_is_taken_out() {
        use crate::domain::building::{DataOrigin, ExistingVentilation};
        // Powered fans that pull more than the openings let in, and turbines on the ridge and near the eave.
        let mut m = sample_warehouse();
        m.existing_ventilation = vec![ExistingVentilation {
            id: "F1".into(), kind: ExistingVentKind::ExhaustFan, quantity: 2, description: String::new(), throat_cm: None, area_m2: None, flow_m3h: Some(20_000.0),
            wall: Some(WallId::B), spots: vec![], diameter_cm: None, on_roof: false, roof_spots: vec![], confidence: 1.0, photos: vec![], origin: DataOrigin::Advisor,
        }];
        let ridge = m.envelope.width_m / 2.0;
        let positions = vec![[8.0, ridge], [22.0, ridge], [8.0, 1.0], [22.0, 1.0]];
        let turbines = vec![InstalledTurbine { model: Catalog::initial(Locale::En).turbine("turbine-31").unwrap().clone(), quantity: 4, neck_height_m: 0.3, positions: positions.clone() }];
        let p = Proposal { groups: vec![TurbineGroup { model_id: "turbine-31".into(), quantity: 4, neck_height_m: 0.3, strategy: Default::default(), positions: positions.clone(), base_id: None }], ..Default::default() };
        let run = |m: &BuildingModel, opening: f64| {
            let mut sc = test_scenario(0.0, 27.0, 750.0);
            for o in &m.openings {
                sc.opening_states.insert(o.id.clone(), opening);
            }
            let r = simulate(&SimInput { model: m, site: site(), scenario: &sc, loads: &InternalLoads::default(), turbines: &turbines, extra_louvers: &[], supply_fans: &[], fan_models: &[], roof_absorptance: None });
            let c = compute(m, &r, Some(&p), 12_000);
            (r, c)
        };
        let at = |points: &[FlowPoint]| points.iter().filter(|s| s.id == "turbine-31").map(|s| (s.x, s.y)).collect::<Vec<_>>();
        let (r, c) = run(&m, 0.1);
        assert!(r.reversed_m3h > 1000.0);
        // Every turbine lets air in from above, the same amount the result says, and none takes it out.
        let entering: Vec<&FlowPoint> = c.sources.iter().filter(|s| s.id == "turbine-31").collect();
        assert_eq!(at(&c.sources), positions.iter().map(|q| (q[0], q[1])).collect::<Vec<_>>());
        assert!(at(&c.sinks).is_empty() && entering.iter().all(|s| s.roof == Some(RoofPassage::Turbine)));
        assert!((entering.iter().map(|s| s.flow_m3s).sum::<f64>() * 3600.0 - r.reversed_m3h).abs() < 1.0);
        // Under one of them the air comes down.
        let (vel, fluid) = decode(&c);
        let (i, j) = ((8.0 / c.cell_size_m) as usize, (ridge / c.cell_size_m) as usize);
        let k = (0..c.nz).rev().find(|k| fluid[i + c.nx * (j + c.ny * k)] == 1).unwrap();
        assert!(vel[3 * (i + c.nx * (j + c.ny * k)) + 2] < 0.0);
        // In between, the ones on the ridge still take air out while the low ones let it in: each is drawn as it works.
        let mixed = (1..100).map(|s| run(&m, s as f64 / 100.0)).find(|(_, c)| !at(&c.sources).is_empty() && !at(&c.sinks).is_empty()).expect("some opening gives both");
        assert_eq!((at(&mixed.1.sources), at(&mixed.1.sinks)), (vec![(8.0, 1.0), (22.0, 1.0)], vec![(8.0, ridge), (22.0, ridge)]));
        // Without the powered fans they all take air out.
        m.existing_ventilation.clear();
        let (_, c) = run(&m, 1.0);
        assert!(at(&c.sources).is_empty() && at(&c.sinks).len() == 4);
    }

    #[test]
    fn without_circulation_it_says_so() {
        let (m, mut r, p) = case();
        for t in &mut r.paths {
            t.inflow_m3h = 0.0;
            t.outflow_m3h = 0.0;
            t.unit_flows_m3h.clear();
        }
        let c = compute(&m, &r, Some(&p), 8_000);
        assert_eq!(c.notice, Some(Message::new(keys::ENGINE_FLOW_FIELD_NO_CIRCULATION)));
        assert_eq!(c.max_speed_ms, 0.0);
    }

    #[test]
    fn air_leaves_the_room_through_the_drawn_ceiling_grilles() {
        let mut m = sample_warehouse();
        let grille = |id: &str, x_m: f64, y_m: f64, length_m: f64, width_m: f64| CeilingGrille { id: id.into(), x_m, y_m, length_m, width_m };
        m.roof.ceiling = Ceiling { exists: true, height_m: 5.0, connection: CeilingConnection::Grilles, grille_area_m2: 0.0, grilles: vec![grille("C1", 6.0, 5.0, 1.2, 0.6), grille("C2", 24.0, 15.0, 2.4, 1.2)] };
        let cat = Catalog::initial(Locale::En);
        let turbines = vec![InstalledTurbine { model: cat.turbine("turbine-31").unwrap().clone(), quantity: 6, neck_height_m: 0.3, positions: vec![] }];
        let sc = test_scenario(15.0, 27.0, 750.0);
        let r = simulate(&SimInput { model: &m, site: site(), scenario: &sc, loads: &InternalLoads::default(), turbines: &turbines, extra_louvers: &[], supply_fans: &[], fan_models: &[], roof_absorptance: None });
        let c = compute(&m, &r, None, 12_000);
        assert!(c.notice.is_none(), "{:?}", c.notice);
        // The room ends at the ceiling, and the air that rises to the attic leaves through the grilles, where they are.
        assert_eq!(c.domain_height_m, 5.0);
        let rising: Vec<&FlowPoint> = c.sinks.iter().filter(|s| s.id == CEILING_PATH_ID).collect();
        assert!(!rising.is_empty());
        let within = |s: &FlowPoint, g: &CeilingGrille| (s.x - g.x_m).abs() <= g.length_m / 2.0 + 1e-9 && (s.y - g.y_m).abs() <= g.width_m / 2.0 + 1e-9;
        let [small, large] = [&m.roof.ceiling.grilles[0], &m.roof.ceiling.grilles[1]];
        assert!(rising.iter().all(|s| (within(s, small) || within(s, large)) && (s.z - 5.0).abs() <= c.cell_size_m));
        // A grille four times larger takes more of the air.
        let through = |g: &CeilingGrille| rising.iter().filter(|s| within(s, g)).map(|s| s.flow_m3s).sum::<f64>();
        assert!(through(small) > 0.0 && through(large) > 2.0 * through(small), "{} vs {}", through(large), through(small));
        // The turbines are above the ceiling: they are not outlets of the room.
        assert!(!c.sinks.iter().any(|s| s.id == "turbine-31"));
    }

    #[test]
    fn installed_exhaust_fans_take_the_air_out_where_they_are() {
        use crate::domain::building::{DataOrigin, ExistingVentilation, WallSpot};
        let mut m = sample_warehouse();
        m.existing_ventilation = vec![ExistingVentilation {
            id: "X1".into(), kind: ExistingVentKind::ExhaustFan, quantity: 2, description: String::new(), throat_cm: None, area_m2: None, flow_m3h: Some(8000.0),
            wall: Some(WallId::B), spots: vec![WallSpot { position_m: 4.0, height_m: 3.0 }, WallSpot { position_m: 14.0, height_m: 3.0 }], diameter_cm: None,
            on_roof: false, roof_spots: vec![[6.0, 4.0], [24.0, 15.0]], confidence: 1.0, photos: vec![], origin: DataOrigin::Advisor,
        }];
        let sinks = |m: &BuildingModel| {
            let sc = test_scenario(0.0, 27.0, 750.0);
            let r = simulate(&SimInput { model: m, site: site(), scenario: &sc, loads: &InternalLoads::default(), turbines: &[], extra_louvers: &[], supply_fans: &[], fan_models: &[], roof_absorptance: None });
            let sinks: Vec<FlowPoint> = compute(m, &r, None, 12_000).sinks.into_iter().filter(|s| s.id == "X1").collect();
            assert!(!sinks.is_empty());
            sinks
        };
        // In wall B (x = length), around both units.
        let in_wall = sinks(&m);
        assert!(in_wall.iter().all(|s| (s.x - m.envelope.length_m).abs() < 1e-9 && [4.0, 14.0].iter().any(|y| (s.y - y).abs() <= 0.31)));
        assert!([4.0, 14.0].iter().all(|y| in_wall.iter().any(|s| (s.y - y).abs() <= 0.31)));
        // On the roof, at both places of the plan.
        m.existing_ventilation[0].on_roof = true;
        let above: Vec<(f64, f64)> = sinks(&m).iter().map(|s| (s.x, s.y)).collect();
        assert_eq!(above, vec![(6.0, 4.0), (24.0, 15.0)]);
    }

    #[test]
    fn serializes_with_the_contract_names() {
        let (m, r, p) = case();
        let c = compute(&m, &r, Some(&p), 3_000);
        let v = serde_json::to_value(&c).unwrap();
        for field in ["nx", "ny", "nz", "cellSizeM", "velocityB64", "fluidB64", "temperatureB64", "sources", "sinks", "maxSpeedMs", "meanSpeedMs", "flowM3h", "domainHeightM", "iterations", "notice", "outdoorTempC", "indoorTempC", "hotZoneTempC"] {
            assert!(v.get(field).is_some(), "{field}");
        }
        assert_eq!(v.as_object().unwrap().len(), 18);
        assert!(v["notice"].is_null());
        assert!(v["sinks"][0]["flowM3s"].as_f64().unwrap() > 0.0);
        // The turbines' outlets are found by the model id of the proposal's group.
        assert_eq!(c.sinks.iter().filter(|s| s.id == "turbine-31").count(), 6);
    }
}
