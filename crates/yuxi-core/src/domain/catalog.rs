//! Catalog: turbines, bases, air changes per use and typical material
//! properties. The starting values come from the design document and stay
//! editable from the app.

use super::building::{ColorTone, RoofMaterial, UseType, WallMaterial};
use super::settings::Locale;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::f64::consts::PI;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CurvePoint {
    pub wind_kmh: f64,
    pub flow_m3h: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TurbineModel {
    pub id: String,
    pub name: String,
    pub nominal_diameter_in: f64,
    pub throat_cm: f64,
    pub material: String,
    /// Free-delivery flow versus wind at turbine height.
    pub curve: Vec<CurvePoint>,
    /// `true` while the curve comes from third-party datasheets and not from own measurements.
    pub curve_provisional: bool,
    pub curve_source: String,
    pub curve_version: String,
    pub curve_date: String,
    /// Discharge coefficient of the throat with the turbine mounted.
    pub throat_cd: f64,
    /// Wind from which the turbine spins (m/s at turbine height).
    pub startup_wind_ms: f64,
    /// Measured flow / simulated flow, from field calibration.
    pub correction_factor: f64,
    /// In the organization's currency (`Settings.currency`).
    #[serde(default)]
    pub price: Option<f64>,
    /// Whether the company also quotes its installation, which a proposal
    /// quoted with labour adds.
    #[serde(default)]
    pub includes_labor: bool,
    /// Labour of installing one, with its base; `None` while it is to be defined.
    #[serde(default)]
    pub labor_price: Option<f64>,
    #[serde(default = "yes")]
    pub active: bool,
}

fn yes() -> bool {
    true
}

impl TurbineModel {
    pub fn throat_area(&self) -> f64 {
        PI * (self.throat_cm / 200.0).powi(2)
    }

    /// Flow from the curve (m³/h) by linear interpolation. Beyond the last
    /// point the last value is kept: what was not measured is not extrapolated.
    pub fn curve_flow(&self, wind_kmh: f64) -> f64 {
        let mut p: Vec<CurvePoint> = self.curve.clone();
        p.sort_by(|a, b| a.wind_kmh.total_cmp(&b.wind_kmh));
        match p.as_slice() {
            [] => 0.0,
            [u] => u.flow_m3h,
            _ => {
                if wind_kmh <= p[0].wind_kmh {
                    return p[0].flow_m3h;
                }
                for w in p.windows(2) {
                    if wind_kmh <= w[1].wind_kmh {
                        let t = (wind_kmh - w[0].wind_kmh) / (w[1].wind_kmh - w[0].wind_kmh).max(1e-9);
                        return w[0].flow_m3h + t * (w[1].flow_m3h - w[0].flow_m3h);
                    }
                }
                p[p.len() - 1].flow_m3h
            }
        }
    }

    pub fn max_curve_wind_kmh(&self) -> f64 {
        self.curve.iter().map(|p| p.wind_kmh).fold(0.0, f64::max)
    }

    /// Share of the wind suction available at that speed: zero with the turbine
    /// stopped, one once it spins. The transition is smooth, between 0.75 and
    /// 1.25 times the start-up wind, so the result does not jump.
    pub fn startup_ramp(&self, wind_ms: f64) -> f64 {
        let v0 = 0.75 * self.startup_wind_ms;
        let v1 = 1.25 * self.startup_wind_ms;
        if v1 <= v0 {
            return if wind_ms > 0.0 { 1.0 } else { 0.0 };
        }
        let t = ((wind_ms - v0) / (v1 - v0)).clamp(0.0, 1.0);
        t * t * (3.0 - 2.0 * t)
    }

    /// Flow the wind alone contributes at free delivery (m³/s).
    ///
    /// The datasheet gives the total flow; its "no wind" value is stack effect
    /// under the test conditions, which the engine computes separately with the
    /// building's physics. Because pressures add up, flows subtract in quadrature.
    pub fn wind_driven_flow(&self, wind_ms: f64) -> f64 {
        let kmh = wind_ms * 3.6;
        let q = self.curve_flow(kmh);
        let q0 = self.curve_flow(0.0);
        let qw = (q * q - q0 * q0).max(0.0).sqrt() / 3600.0;
        qw * self.startup_ramp(wind_ms)
    }

    /// Loss coefficient of the throat, referred to the velocity in it.
    pub fn throat_k(&self) -> f64 {
        1.0 / self.throat_cd.max(0.05).powi(2)
    }

    /// Equivalent suction the turbine creates with that wind (Pa), for air of
    /// density `rho`. Calibrated to reproduce the curve's wind-driven flow at
    /// free delivery.
    pub fn wind_suction(&self, wind_ms: f64, rho: f64) -> f64 {
        let v = self.wind_driven_flow(wind_ms) / self.throat_area().max(1e-9);
        0.5 * rho * self.throat_k() * v * v
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TurbineBase {
    pub id: String,
    pub name: String,
    pub roof_materials: Vec<RoofMaterial>,
    /// Throat it fits; `None` if adjustable.
    #[serde(default)]
    pub throat_cm: Option<f64>,
    #[serde(default)]
    pub price: Option<f64>,
    #[serde(default)]
    pub note: String,
    #[serde(default = "yes")]
    pub active: bool,
}

/// Reflective paint for the roof (thermal paint). It is entered as it is
/// sold: by the drop of the roof's surface temperature measured in a field
/// test. The engine turns that measurement into the share of the sun the
/// painted roof absorbs, so the effect follows the sun, the wind and the
/// roofing of each project.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RoofCoating {
    pub id: String,
    pub name: String,
    /// Drop of the outer surface temperature measured in the field test (°C).
    pub surface_reduction_c: f64,
    /// Roofing the test was made on, and its tone before painting.
    pub test_material: RoofMaterial,
    pub test_tone: ColorTone,
    /// Solar radiation at the time of the test (W/m², horizontal).
    pub test_solar_wm2: f64,
    /// Where the test was made; printed with the claim.
    #[serde(default)]
    pub test_site: String,
    /// Per square metre of roof, in the organization's currency.
    #[serde(default)]
    pub price_per_m2: Option<f64>,
    /// Whether the company also quotes applying it.
    #[serde(default)]
    pub includes_labor: bool,
    /// Labour of applying it, per square metre; `None` while it is to be defined.
    #[serde(default)]
    pub labor_price_per_m2: Option<f64>,
    #[serde(default)]
    pub note: String,
    #[serde(default = "yes")]
    pub active: bool,
}

/// One point of a fan's curve: the flow it delivers against a static pressure.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FanCurvePoint {
    pub pressure_pa: f64,
    pub flow_m3h: f64,
}

/// An industrial wall fan that blows outdoor air in. Its curve says how much
/// air it delivers against the overpressure of the building: the engine finds
/// the point where the fan and the building agree.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FanModel {
    pub id: String,
    pub name: String,
    pub diameter_cm: f64,
    /// Flow against pressure, from no pressure upwards, the flow never rising.
    pub curve: Vec<FanCurvePoint>,
    /// Taken from someone else's data sheet, not from the maker's of this fan.
    #[serde(default)]
    pub curve_provisional: bool,
    #[serde(default)]
    pub power_w: Option<f64>,
    #[serde(default)]
    pub price: Option<f64>,
    /// Whether the company also quotes its installation.
    #[serde(default)]
    pub includes_labor: bool,
    /// Labour of installing one; `None` while it is to be defined.
    #[serde(default)]
    pub labor_price: Option<f64>,
    #[serde(default)]
    pub note: String,
    #[serde(default = "yes")]
    pub active: bool,
}

impl FanModel {
    /// Flow with nothing to push against: the figure fans are sold by.
    pub fn rated_flow(&self) -> f64 {
        self.curve.first().map_or(0.0, |p| p.flow_m3h.max(0.0))
    }

    /// Flow against `pressure_pa`. Below the first point it is the first flow;
    /// beyond the last, the last stretch of the curve goes on down to zero.
    pub fn flow_at(&self, pressure_pa: f64) -> f64 {
        let c = &self.curve;
        let (Some(first), Some(last)) = (c.first(), c.last()) else { return 0.0 };
        if pressure_pa <= first.pressure_pa {
            return first.flow_m3h.max(0.0);
        }
        for w in c.windows(2) {
            let (a, b) = (w[0], w[1]);
            if pressure_pa <= b.pressure_pa {
                let t = if b.pressure_pa > a.pressure_pa { (pressure_pa - a.pressure_pa) / (b.pressure_pa - a.pressure_pa) } else { 1.0 };
                return (a.flow_m3h + t * (b.flow_m3h - a.flow_m3h)).max(0.0);
            }
        }
        let slope = match c.len() {
            n if n >= 2 => (c[n - 1].flow_m3h - c[n - 2].flow_m3h) / (c[n - 1].pressure_pa - c[n - 2].pressure_pa).max(1e-9),
            _ => 0.0,
        };
        (last.flow_m3h + slope.min(0.0) * (pressure_pa - last.pressure_pa)).max(0.0)
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub turbines: Vec<TurbineModel>,
    pub bases: Vec<TurbineBase>,
    #[serde(default)]
    pub coatings: Vec<RoofCoating>,
    /// Wall fans that blow air in.
    #[serde(default)]
    pub fans: Vec<FanModel>,
}

impl Catalog {
    pub fn turbine(&self, id: &str) -> Option<&TurbineModel> {
        self.turbines.iter().find(|t| t.id == id)
    }

    pub fn coating(&self, id: &str) -> Option<&RoofCoating> {
        self.coatings.iter().find(|c| c.id == id)
    }

    pub fn fan(&self, id: &str) -> Option<&FanModel> {
        self.fans.iter().find(|f| f.id == id)
    }

    /// Starting fans: two direct-drive axial wall fans with the shape of curve
    /// usual for their size. Provisional until the data sheet of the fan the
    /// company installs replaces them.
    pub fn initial_fans(locale: Locale) -> Vec<FanModel> {
        let es = locale == Locale::Es;
        let curve = |p: &[(f64, f64)]| p.iter().map(|&(pressure_pa, flow_m3h)| FanCurvePoint { pressure_pa, flow_m3h }).collect();
        let note = if es { "Curva típica de un ventilador axial de muro de este tamaño. Reemplácela por la de la ficha del equipo." } else { "Usual curve of an axial wall fan of this size. Replace it with the one on the fan's data sheet." };
        vec![
            FanModel {
                id: "fan-24".into(),
                name: if es { "Ventilador axial de muro 24\" (60 cm)" } else { "Axial wall fan 24\" (60 cm)" }.into(),
                diameter_cm: 60.0,
                curve: curve(&[(0.0, 9000.0), (30.0, 7800.0), (60.0, 6000.0), (90.0, 3500.0)]),
                curve_provisional: true,
                power_w: Some(550.0),
                price: None,
                includes_labor: false,
                labor_price: None,
                note: note.into(),
                active: true,
            },
            FanModel {
                id: "fan-36".into(),
                name: if es { "Ventilador axial de muro 36\" (90 cm)" } else { "Axial wall fan 36\" (90 cm)" }.into(),
                diameter_cm: 90.0,
                curve: curve(&[(0.0, 18000.0), (30.0, 15500.0), (60.0, 12000.0), (90.0, 7000.0)]),
                curve_provisional: true,
                power_w: Some(1100.0),
                price: None,
                includes_labor: false,
                labor_price: None,
                note: note.into(),
                active: true,
            },
        ]
    }

    /// Starting coating: the thermal paint the company sells, with the 30 °C
    /// it measured in Cali on corrugated fiber-cement (Eternit) roofing. The
    /// test conditions are the usual ones of that measurement: an aged, dark
    /// sheet under the midday sun.
    pub fn initial_coatings(locale: Locale) -> Vec<RoofCoating> {
        let es = locale == Locale::Es;
        vec![RoofCoating {
            id: "coating-thermal".into(),
            name: if es { "Pintura térmica para cubierta" } else { "Thermal roof paint" }.into(),
            surface_reduction_c: 30.0,
            test_material: RoofMaterial::FiberCement,
            test_tone: ColorTone::Dark,
            test_solar_wm2: 800.0,
            test_site: "Cali".into(),
            price_per_m2: None,
            includes_labor: false,
            labor_price_per_m2: None,
            note: if es { "Medida en teja ondulada de fibrocemento (Eternit)." } else { "Measured on corrugated fiber-cement (Eternit) roofing." }.into(),
            active: true,
        }]
    }

    /// Base suited to the roof material and the throat.
    pub fn base_for(&self, material: RoofMaterial, throat_cm: f64) -> Option<&TurbineBase> {
        let fits = |b: &&TurbineBase| b.active && b.roof_materials.contains(&material);
        self.bases
            .iter()
            .filter(fits)
            .find(|b| b.throat_cm.map_or(false, |g| (g - throat_cm).abs() < 0.5))
            .or_else(|| self.bases.iter().filter(fits).find(|b| b.throat_cm.is_none()))
    }

    /// Starting catalog: the two own models with the provisional curves of the
    /// design document (Salvador Escoda datasheets for 20" and 16", the latter
    /// scaled 1.10 times by area) and one base per roofing type. Names and
    /// notes are written in the language the installation starts in.
    pub fn initial(locale: Locale) -> Self {
        let es = locale == Locale::Es;
        let text = |en: &str, es_text: &str| if es { es_text.to_string() } else { en.to_string() };
        let curve = |p: [(f64, f64); 4]| p.iter().map(|&(v, q)| CurvePoint { wind_kmh: v, flow_m3h: q }).collect();
        let turbines = vec![
            TurbineModel {
                id: "turbine-31".into(),
                name: text("Wind turbine ventilator 31\" aluminum", "Extractor eólico 31\" aluminio"),
                nominal_diameter_in: 31.0,
                throat_cm: 50.0,
                material: text("aluminum", "aluminio"),
                curve: curve([(0.0, 590.0), (5.0, 1496.0), (10.0, 2430.0), (20.0, 4299.0)]),
                curve_provisional: true,
                curve_source: text(
                    "Salvador Escoda datasheet, 20\" model (500 mm throat). No own measurement.",
                    "Ficha Salvador Escoda, modelo de 20\" (garganta de 500 mm). Sin medición propia.",
                ),
                curve_version: "provisional-1".into(),
                curve_date: "2026-11-09".into(),
                throat_cd: 0.60,
                startup_wind_ms: 2.0,
                correction_factor: 1.0,
                price: None,
                includes_labor: false,
                labor_price: None,
                active: true,
            },
            TurbineModel {
                id: "turbine-24".into(),
                name: text("Wind turbine ventilator 24\" aluminum", "Extractor eólico 24\" aluminio"),
                nominal_diameter_in: 24.0,
                throat_cm: 42.0,
                material: text("aluminum", "aluminio"),
                curve: curve([(0.0, 434.0), (5.0, 1056.0), (10.0, 1714.0), (20.0, 3033.0)]),
                curve_provisional: true,
                curve_source: text(
                    "Salvador Escoda datasheet, 16\" model (400 mm) scaled 1.10 times by area. No own measurement.",
                    "Ficha Salvador Escoda, modelo de 16\" (400 mm) escalada 1,10 veces por área. Sin medición propia.",
                ),
                curve_version: "provisional-1".into(),
                curve_date: "2026-11-09".into(),
                throat_cd: 0.60,
                startup_wind_ms: 2.0,
                correction_factor: 1.0,
                price: None,
                includes_labor: false,
                labor_price: None,
                active: true,
            },
        ];
        let base = |id: &str, name: String, roof_materials: Vec<RoofMaterial>, note: String| TurbineBase { id: id.into(), name, roof_materials, throat_cm: None, price: None, note, active: true };
        use RoofMaterial::*;
        let bases = vec![
            base(
                "base-corrugated",
                text("Base for corrugated fiber-cement sheets", "Base para teja ondulada de fibrocemento"),
                vec![FiberCement],
                text("Follows the wave profile (Eternit type). Confirm the profile number on site.", "Sigue el perfil de la onda (tipo Eternit). Confirmar el número de perfil en la visita."),
            ),
            base(
                "base-metal",
                text("Base for metal or zinc sheets", "Base para teja metálica o de zinc"),
                vec![Metal, InsulatedPanel],
                text("Confirm whether the sheet is corrugated or trapezoidal.", "Confirmar si la teja es ondulada o trapezoidal."),
            ),
            base(
                "base-plastic",
                text("Base for PVC or polycarbonate sheets", "Base para teja de PVC o policarbonato"),
                vec![Pvc, Polycarbonate],
                text("Needs reinforcement: the sheet cannot carry the weight by itself.", "Requiere refuerzo: la teja no soporta el peso por sí sola."),
            ),
            base(
                "base-clay",
                text("Base with flashing for clay tiles", "Base con babero para teja de barro"),
                vec![ClayTile],
                text("Flexible flashing to seal against the tile.", "Babero flexible para sellar contra la teja."),
            ),
            base(
                "base-slab",
                text("Collar base for concrete slabs", "Base de collarín para losa de concreto"),
                vec![ConcreteSlab],
                text("Requires drilling the slab and waterproofing the collar.", "Exige perforar la losa e impermeabilizar el collarín."),
            ),
        ];
        Catalog { turbines, bases, coatings: Self::initial_coatings(locale), fans: Self::initial_fans(locale) }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CatalogEntity {
    Turbine,
    Base,
    Coating,
    Fan,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CatalogAction {
    Created,
    Updated,
}

/// One entry of the catalog's audit trail.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CatalogChange {
    pub id: i64,
    pub date: String,
    pub user: String,
    pub entity: CatalogEntity,
    pub entity_id: String,
    pub action: CatalogAction,
    pub before: Option<Value>,
    pub after: Option<Value>,
}

/// Recommended air changes per hour by use (DIN 1946, Casals guide).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AchRange {
    #[serde(rename = "use")]
    pub use_type: UseType,
    pub min: f64,
    pub max: f64,
    /// Starting target: the minimum plus a fifth of the range.
    pub suggested: f64,
}

pub fn ach_ranges() -> Vec<AchRange> {
    let r = |use_type, min: f64, max: f64| AchRange { use_type, min, max, suggested: (min + 0.2 * (max - min)).round() };
    vec![
        r(UseType::Residential, 3.0, 8.0),
        r(UseType::Office, 4.0, 8.0),
        r(UseType::AssemblyWorkshop, 4.0, 8.0),
        r(UseType::Warehouse, 5.0, 10.0),
        r(UseType::Foundry, 8.0, 15.0),
        r(UseType::Kitchen, 10.0, 15.0),
        r(UseType::PollutingWorkshop, 10.0, 20.0),
        r(UseType::WeldingWorkshop, 20.0, 30.0),
        r(UseType::Other, 4.0, 8.0),
    ]
}

pub fn ach_range(use_type: UseType) -> AchRange {
    ach_ranges().into_iter().find(|r| r.use_type == use_type).expect("every use has a range")
}

/// Thermal resistance of the roofing itself (m²·K/W), without air films.
pub fn roof_resistance(m: RoofMaterial) -> f64 {
    match m {
        RoofMaterial::Metal => 0.0,
        RoofMaterial::FiberCement => 0.015,
        RoofMaterial::Pvc => 0.02,
        RoofMaterial::ClayTile => 0.05,
        RoofMaterial::ConcreteSlab => 0.10,
        RoofMaterial::InsulatedPanel => 0.15,
        RoofMaterial::Polycarbonate => 0.15,
    }
}

/// Resistance added by insulation under the roofing (about 4 cm of fibre or foam).
pub const INSULATION_RESISTANCE: f64 = 1.0;

/// Share of the solar radiation that goes through the roofing.
pub fn solar_transmittance(m: RoofMaterial) -> f64 {
    match m {
        RoofMaterial::Polycarbonate => 0.55,
        _ => 0.0,
    }
}

/// Share of the solar radiation the roofing absorbs, by tone.
pub fn absorptance(c: ColorTone) -> f64 {
    match c {
        ColorTone::Light => 0.35,
        ColorTone::Medium => 0.60,
        ColorTone::Dark => 0.85,
    }
}

/// U-value of the walls (W/m²·K), air films included.
pub fn wall_u_value(m: WallMaterial) -> f64 {
    match m {
        WallMaterial::Masonry => 2.5,
        WallMaterial::Concrete => 3.3,
        WallMaterial::MetalSheet => 5.5,
        WallMaterial::Lightweight => 2.0,
    }
}

/// U-value of a lightweight ceiling (W/m²·K).
pub const CEILING_U_VALUE: f64 = 2.5;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TypicalLoad {
    /// Translated by the UI.
    pub id: &'static str,
    pub power_kw: f64,
    /// Usual size of the machine: along the building, across it and upwards (m).
    pub length_m: f64,
    pub width_m: f64,
    pub height_m: f64,
}

/// Typical heat loads to start from. They are orders of magnitude: replace the
/// power with the nameplate value and the size with the measured one when they
/// are known.
pub fn typical_loads() -> Vec<TypicalLoad> {
    let l = |id, power_kw, [length_m, width_m, height_m]: [f64; 3]| TypicalLoad { id, power_kw, length_m, width_m, height_m };
    vec![
        l("small_industrial_oven", 5.0, [1.2, 1.0, 1.8]),
        l("four_burner_range", 8.0, [0.8, 0.7, 0.9]),
        l("air_compressor", 2.0, [1.2, 0.6, 1.0]),
        l("welding_machine", 3.0, [0.6, 0.4, 0.7]),
        l("electric_motor_10hp", 1.0, [0.6, 0.4, 0.4]),
        l("injection_or_extrusion_machine", 6.0, [4.0, 1.2, 1.8]),
        l("commercial_refrigerator", 0.5, [1.2, 0.8, 2.0]),
        l("computer_workstation", 0.15, [0.6, 0.5, 0.5]),
    ]
}

/// Sensible heat per person (W) for the typical activity of the use.
pub fn heat_per_person(use_type: UseType) -> f64 {
    match use_type {
        UseType::Residential | UseType::Office => 75.0,
        UseType::Warehouse | UseType::AssemblyWorkshop | UseType::Kitchen | UseType::Other => 100.0,
        UseType::Foundry | UseType::PollutingWorkshop | UseType::WeldingWorkshop => 130.0,
    }
}

/// One anemometer reading at the throat of an installed turbine.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Measurement {
    pub id: String,
    pub model_id: String,
    pub date: String,
    pub site: String,
    /// Mean velocity in the throat, averaging several points of the section.
    pub throat_speed_ms: f64,
    pub points_measured: u32,
    /// Outdoor wind at the same moment, at turbine height.
    pub wind_ms: f64,
    pub indoor_temp_c: f64,
    pub outdoor_temp_c: f64,
    /// Height between the air inlets and the throat.
    pub stack_height_m: f64,
    pub altitude_m: f64,
    /// Free area of the inlets open during the reading; `None` if they did not restrict.
    #[serde(default)]
    pub inlet_area_m2: Option<f64>,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub recorded_by: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EvaluatedMeasurement {
    pub measurement: Measurement,
    pub measured_flow_m3h: f64,
    pub simulated_flow_m3h: f64,
    /// Measured / simulated; `None` if the model predicts no flow.
    pub ratio: Option<f64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelCalibration {
    pub model_id: String,
    pub name: String,
    pub current_factor: f64,
    pub suggested_factor: Option<f64>,
    pub measurements: Vec<EvaluatedMeasurement>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn curve_interpolates_and_does_not_extrapolate() {
        let c = Catalog::initial(Locale::En);
        let t = c.turbine("turbine-31").unwrap();
        assert_eq!(t.curve_flow(0.0), 590.0);
        assert_eq!(t.curve_flow(10.0), 2430.0);
        assert!((t.curve_flow(15.0) - 3364.5).abs() < 1e-6);
        assert_eq!(t.curve_flow(40.0), 4299.0);
    }

    #[test]
    fn throats_of_the_design_document() {
        // 42 cm against 40 cm: 1.10 times the area.
        let c = Catalog::initial(Locale::En);
        let a24 = c.turbine("turbine-24").unwrap().throat_area();
        let a31 = c.turbine("turbine-31").unwrap().throat_area();
        assert!((a24 / (PI * 0.2 * 0.2) - 1.1025).abs() < 1e-9);
        assert!((a31 - 0.19635).abs() < 1e-4);
    }

    #[test]
    fn suction_reproduces_the_curve_at_free_delivery() {
        let c = Catalog::initial(Locale::En);
        let t = c.turbine("turbine-31").unwrap();
        let v = 20.0 / 3.6;
        let s = t.wind_suction(v, 1.2);
        // Flow through an orifice with that suction.
        let q = t.throat_cd * t.throat_area() * (2.0 * s / 1.2).sqrt() * 3600.0;
        let expected = (4299.0f64.powi(2) - 590.0f64.powi(2)).sqrt();
        assert!((q - expected).abs() < 1.0, "{q} vs {expected}");
    }

    #[test]
    fn below_startup_there_is_no_wind_suction() {
        let c = Catalog::initial(Locale::En);
        let t = c.turbine("turbine-31").unwrap();
        assert_eq!(t.wind_driven_flow(1.0), 0.0);
        assert_eq!(t.startup_ramp(1.5), 0.0);
        assert_eq!(t.startup_ramp(2.5), 1.0);
        assert!((t.startup_ramp(2.0) - 0.5).abs() < 1e-12);
    }

    #[test]
    fn targets_by_use() {
        assert_eq!(ach_range(UseType::Warehouse).suggested, 6.0);
        assert_eq!(ach_range(UseType::WeldingWorkshop).suggested, 22.0);
    }

    #[test]
    fn base_by_roofing_type() {
        let c = Catalog::initial(Locale::En);
        assert_eq!(c.base_for(RoofMaterial::FiberCement, 50.0).unwrap().id, "base-corrugated");
        assert_eq!(c.base_for(RoofMaterial::ConcreteSlab, 42.0).unwrap().id, "base-slab");
    }

    #[test]
    fn the_starting_catalog_is_localized_but_numerically_identical() {
        let (en, es) = (Catalog::initial(Locale::En), Catalog::initial(Locale::Es));
        assert_eq!(es.turbines[0].name, "Extractor eólico 31\" aluminio");
        assert_eq!(en.turbines[0].name, "Wind turbine ventilator 31\" aluminum");
        assert_eq!(es.bases[0].name, "Base para teja ondulada de fibrocemento");
        assert_eq!((en.turbines.len(), en.bases.len(), en.coatings.len(), en.fans.len()), (2, 5, 1, 2));
        assert_eq!(es.fans[0].name, "Ventilador axial de muro 24\" (60 cm)");
        assert_eq!((en.coatings[0].surface_reduction_c, en.coatings[0].test_site.as_str(), es.coatings[0].name.as_str()), (30.0, "Cali", "Pintura térmica para cubierta"));
        for (a, b) in en.turbines.iter().zip(&es.turbines) {
            assert_eq!((&a.id, &a.curve, a.throat_cm, a.throat_cd, a.startup_wind_ms), (&b.id, &b.curve, b.throat_cm, b.throat_cd, b.startup_wind_ms));
        }
        let v = serde_json::to_value(&en).unwrap();
        assert_eq!(v["turbines"][0]["nominalDiameterIn"], 31.0);
        assert_eq!(v["turbines"][0]["curve"][1]["windKmh"], 5.0);
        assert_eq!(v["turbines"][0]["startupWindMs"], 2.0);
        assert!(v["turbines"][0]["price"].is_null());
        assert_eq!(v["bases"][1]["roofMaterials"], serde_json::json!(["metal", "insulated_panel"]));
        assert_eq!((&v["coatings"][0]["surfaceReductionC"], &v["coatings"][0]["testTone"], &v["coatings"][0]["testSolarWm2"]), (&serde_json::json!(30.0), &serde_json::json!("dark"), &serde_json::json!(800.0)));
        assert!(v["coatings"][0]["pricePerM2"].is_null());
        assert_eq!(typical_loads()[1].id, "four_burner_range");
        // Every typical machine comes with a size, so its box in the 3D view is not a guess.
        assert!(typical_loads().iter().all(|l| l.power_kw > 0.0 && l.length_m > 0.0 && l.width_m > 0.0 && l.height_m > 0.0));
        assert_eq!(serde_json::to_value(&typical_loads()[0]).unwrap(), serde_json::json!({"id": "small_industrial_oven", "powerKw": 5.0, "lengthM": 1.2, "widthM": 1.0, "heightM": 1.8}));
        assert_eq!(serde_json::to_value(&ach_ranges()[3]).unwrap(), serde_json::json!({"use": "warehouse", "min": 5.0, "max": 10.0, "suggested": 6.0}));
    }

    #[test]
    fn a_fan_curve_gives_the_flow_against_a_pressure() {
        let fan = Catalog::initial(Locale::En).fans[0].clone();
        assert_eq!(fan.rated_flow(), 9000.0);
        assert_eq!(fan.flow_at(-5.0), 9000.0);
        assert!((fan.flow_at(15.0) - 8400.0).abs() < 1e-9);
        assert_eq!(fan.flow_at(60.0), 6000.0);
        // Beyond the last point the last stretch goes on to zero: 2,500 m³/h less every 30 Pa.
        assert!((fan.flow_at(120.0) - 1000.0).abs() < 1e-9);
        assert_eq!(fan.flow_at(500.0), 0.0);
        let v = serde_json::to_value(&fan).unwrap();
        assert_eq!((&v["curve"][1]["pressurePa"], &v["diameterCm"], &v["curveProvisional"]), (&serde_json::json!(30.0), &serde_json::json!(60.0), &serde_json::json!(true)));
        // Catalogs stored before fans existed read with none.
        let old: Catalog = serde_json::from_value(serde_json::json!({"turbines": [], "bases": []})).unwrap();
        assert!(old.fans.is_empty());
    }
}
