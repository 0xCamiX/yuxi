//! Parametric model of the building.
//!
//! This is the product's central contract: Claude produces it from the photos,
//! the advisor corrects it in the editor and the engine consumes it. All lengths
//! are in metres.
//!
//! Local frame (seen from above, Z up):
//!
//! ```text
//!        y = width ┌──────── wall C ────────┐
//!                  │                        │
//!           wall D │                        │ wall B
//!                  │                        │
//!            y = 0 └──────── wall A ────────┘
//!                x = 0                x = length
//! ```
//!
//! Wall A is the main facade. Standing outside facing it, wall B is to the
//! right, C at the back and D to the left. `wall_a_azimuth_deg` is the compass
//! bearing (degrees clockwise from north) the facade A faces. An opening's
//! `position_m` is the distance from the wall's left end, seen from outside, to
//! the centre of the opening.

use super::message::{keys, Message};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum UseType {
    Residential,
    Office,
    AssemblyWorkshop,
    Warehouse,
    Foundry,
    Kitchen,
    PollutingWorkshop,
    WeldingWorkshop,
    Other,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum WallId {
    A,
    B,
    C,
    D,
}

impl WallId {
    pub const ALL: [WallId; 4] = [WallId::A, WallId::B, WallId::C, WallId::D];

    /// Bearing of the wall's outward normal, given the bearing of facade A.
    pub fn azimuth(self, wall_a_azimuth_deg: f64) -> f64 {
        let d = match self {
            WallId::A => 0.0,
            WallId::B => -90.0,
            WallId::C => 180.0,
            WallId::D => 90.0,
        };
        (wall_a_azimuth_deg + d).rem_euclid(360.0)
    }

    pub fn letter(self) -> &'static str {
        match self {
            WallId::A => "A",
            WallId::B => "B",
            WallId::C => "C",
            WallId::D => "D",
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RoofShape {
    Flat,
    MonoPitch,
    Gable,
    Arched,
    /// Three slopes ("tres aguas"): a gable roof whose far end, past the ridge
    /// (wall B along the length, wall C along the width), slopes down too.
    HalfHip,
    /// Four slopes ("cuatro aguas"): both ends slope down to the eaves.
    Hip,
}

impl RoofShape {
    /// Hipped roofs: slopes at the ends too, all with the pitch of the sides.
    pub fn is_hipped(self) -> bool {
        matches!(self, RoofShape::HalfHip | RoofShape::Hip)
    }
}

/// Direction of the ridge: parallel to the length (walls A and C) or to the width.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RidgeAxis {
    Length,
    Width,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum RoofMaterial {
    FiberCement,
    Metal,
    Pvc,
    InsulatedPanel,
    Polycarbonate,
    ClayTile,
    ConcreteSlab,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ColorTone {
    Light,
    Medium,
    Dark,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum WallMaterial {
    Masonry,
    Concrete,
    MetalSheet,
    Lightweight,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CeilingConnection {
    /// The ceiling is continuous: a turbine only ventilates the attic.
    None,
    /// Grilles in the ceiling connect the room with the attic.
    Grilles,
    /// Each turbine has a duct down to the ceiling.
    Ducts,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum OpeningKind {
    Window,
    Door,
    Gate,
    Louver,
    Lattice,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DataOrigin {
    Ai,
    Advisor,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ExistingVentKind {
    WindTurbine,
    RoofOpening,
    ExhaustFan,
    /// A fan already in a wall that blows outdoor air in.
    SupplyFan,
}

/// Opening fields the AI could not estimate and that hold a typical value. The
/// missing-data assistant asks for them one by one. Serialized as the name of
/// the field in the JSON contract.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PendingField {
    PositionM,
    WidthM,
    HeightM,
    SillHeightM,
    OpenableFraction,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Envelope {
    #[serde(rename = "use")]
    pub use_type: UseType,
    /// Length of walls A and C.
    pub length_m: f64,
    /// Length of walls B and D.
    pub width_m: f64,
    pub eave_height_m: f64,
    pub ridge_height_m: f64,
    /// Compass bearing wall A faces, in degrees clockwise from north.
    pub wall_a_azimuth_deg: f64,
    #[serde(default = "one")]
    pub confidence: f64,
}

/// One grille in the ceiling, drawn where it is: the air of the room rises
/// through it to the attic.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CeilingGrille {
    pub id: String,
    /// Plan position of the centre.
    pub x_m: f64,
    pub y_m: f64,
    /// Size along the building's length (x) and its width (y).
    pub length_m: f64,
    pub width_m: f64,
}

impl CeilingGrille {
    /// Gross area of the grille.
    pub fn area_m2(&self) -> f64 {
        self.length_m.max(0.0) * self.width_m.max(0.0)
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Ceiling {
    pub exists: bool,
    pub height_m: f64,
    pub connection: CeilingConnection,
    /// Gross grille area typed as one total (only with `connection = grilles`).
    /// It counts while no grille is drawn.
    pub grille_area_m2: f64,
    /// Grilles drawn one by one, each with its size and its place. When there
    /// are any, their sizes give the area.
    #[serde(default)]
    pub grilles: Vec<CeilingGrille>,
}

impl Default for Ceiling {
    fn default() -> Self {
        Ceiling { exists: false, height_m: 0.0, connection: CeilingConnection::None, grille_area_m2: 0.0, grilles: vec![] }
    }
}

impl Ceiling {
    /// Gross grille area that joins the room with the attic: the sum of the
    /// drawn grilles, or the total typed by hand when none is drawn.
    pub fn grille_area(&self) -> f64 {
        if self.grilles.is_empty() {
            self.grille_area_m2.max(0.0)
        } else {
            self.grilles.iter().map(CeilingGrille::area_m2).sum()
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Roof {
    pub shape: RoofShape,
    pub ridge_axis: RidgeAxis,
    pub material: RoofMaterial,
    pub tone: ColorTone,
    #[serde(default)]
    pub insulated: bool,
    #[serde(default)]
    pub ceiling: Ceiling,
    /// Temperature measured on the outer face of the roof under the sun (°C).
    /// With it the engine no longer guesses how much sun the roof takes from
    /// its tone: it calibrates the absorption to reproduce the measurement.
    #[serde(default)]
    pub measured_surface_temp_c: Option<f64>,
    /// Temperature measured right under the roof at its highest part (°C).
    /// It is not an input of the engine: it is shown next to the simulated one.
    #[serde(default)]
    pub measured_underside_temp_c: Option<f64>,
    #[serde(default = "one")]
    pub confidence: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Wall {
    /// Wall shared with the neighbour: no openings and no wind.
    pub party_wall: bool,
    pub material: WallMaterial,
}

impl Default for Wall {
    fn default() -> Self {
        Wall { party_wall: false, material: WallMaterial::Masonry }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct Walls {
    #[serde(rename = "A")]
    pub a: Wall,
    #[serde(rename = "B")]
    pub b: Wall,
    #[serde(rename = "C")]
    pub c: Wall,
    #[serde(rename = "D")]
    pub d: Wall,
}

impl Walls {
    pub fn get(&self, id: WallId) -> &Wall {
        match id {
            WallId::A => &self.a,
            WallId::B => &self.b,
            WallId::C => &self.c,
            WallId::D => &self.d,
        }
    }

    pub fn get_mut(&mut self, id: WallId) -> &mut Wall {
        match id {
            WallId::A => &mut self.a,
            WallId::B => &mut self.b,
            WallId::C => &mut self.c,
            WallId::D => &mut self.d,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Opening {
    pub id: String,
    pub kind: OpeningKind,
    pub wall: WallId,
    pub position_m: f64,
    pub width_m: f64,
    pub height_m: f64,
    /// Height of the lower edge above the floor.
    pub sill_height_m: f64,
    /// Share of the opening that actually lets air through when open (0 to 1).
    pub openable_fraction: f64,
    #[serde(default)]
    pub insect_screen: bool,
    #[serde(default)]
    pub security_bars: bool,
    #[serde(default = "one")]
    pub confidence: f64,
    /// Labels of the photos that support this element.
    #[serde(default)]
    pub photos: Vec<String>,
    #[serde(default = "origin_advisor")]
    pub origin: DataOrigin,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub pending_fields: Vec<PendingField>,
}

/// An industrial fan in an exterior wall that blows outdoor air into the
/// building at a known flow. Proposals add them where the openings alone do
/// not let in the air the target needs.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SupplyFan {
    pub id: String,
    pub wall: WallId,
    /// Distance from the wall's left end, seen from outside, to the centre.
    pub position_m: f64,
    /// Height of the centre above the floor.
    pub height_m: f64,
    /// Diameter of the fan's ring. It only decides where the fan fits.
    pub diameter_cm: f64,
    /// Air it blows in at the small overpressure of a ventilated building (m³/h).
    pub flow_m3h: f64,
    /// Price per unit quoted by the advisor, for a fan that is not in the catalog.
    #[serde(default)]
    pub price: Option<f64>,
    /// Labour of installing it, quoted by the advisor for a fan that is not in the catalog.
    #[serde(default)]
    pub labor_price: Option<f64>,
    /// Catalog fan it is: with one, its flow follows the fan's pressure curve
    /// and its price is the catalog's.
    #[serde(default)]
    pub model_id: Option<String>,
}

impl SupplyFan {
    pub fn diameter_m(&self) -> f64 {
        self.diameter_cm.max(0.0) / 100.0
    }

    /// Whether it blows air: a positive flow in a wall open to the outside.
    pub fn works_in(&self, model: &BuildingModel) -> bool {
        self.flow_m3h > 0.0 && !model.walls.get(self.wall).party_wall
    }

    /// The square of wall it takes, as an opening: the flow field uses it to
    /// find the cells the air enters through.
    pub fn footprint(&self) -> Opening {
        let d = self.diameter_m();
        Opening { id: self.id.clone(), wall: self.wall, position_m: self.position_m, width_m: d, height_m: d, sill_height_m: (self.height_m - d / 2.0).max(0.0), ..Self::footprint_like() }
    }

    /// An always-open louver on wall A: the base of a fan's footprint.
    pub fn footprint_like() -> Opening {
        Opening {
            id: String::new(),
            kind: OpeningKind::Louver,
            wall: WallId::A,
            position_m: 0.0,
            width_m: 0.0,
            height_m: 0.0,
            sill_height_m: 0.0,
            openable_fraction: 1.0,
            insect_screen: false,
            security_bars: false,
            confidence: 1.0,
            photos: vec![],
            origin: DataOrigin::Advisor,
            note: String::new(),
            pending_fields: vec![],
        }
    }
}

/// A source of heat inside the building, drawn as a box that can be moved:
/// a machine, an oven, a hot zone. Its heat comes from the nameplate power or,
/// when that is unknown, from the temperature measured on its surface.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HeatSource {
    pub id: String,
    pub description: String,
    /// Heat the source releases to the air, in kW. `None` until confirmed.
    pub power_kw: Option<f64>,
    /// Mean temperature measured on the surface of the source (°C). Used when
    /// there is no power: the engine derives the heat from it and from the
    /// size of the box.
    #[serde(default)]
    pub surface_temp_c: Option<f64>,
    /// Plan position of the centre of the box.
    #[serde(default)]
    pub x_m: Option<f64>,
    #[serde(default)]
    pub y_m: Option<f64>,
    /// Height of the base of the box above the floor.
    #[serde(default)]
    pub z_m: f64,
    /// Size of the box along the building's length (x), its width (y) and upwards.
    #[serde(default = "one")]
    pub length_m: f64,
    #[serde(default = "one")]
    pub width_m: f64,
    #[serde(default = "one")]
    pub height_m: f64,
    #[serde(default = "one")]
    pub confidence: f64,
    #[serde(default)]
    pub photos: Vec<String>,
    #[serde(default = "origin_advisor")]
    pub origin: DataOrigin,
}

impl HeatSource {
    /// A 1 m box with no position, as the AI or a quick entry leaves it.
    pub fn new(id: &str, description: &str, power_kw: Option<f64>) -> Self {
        HeatSource {
            id: id.into(),
            description: description.into(),
            power_kw,
            surface_temp_c: None,
            x_m: None,
            y_m: None,
            z_m: 0.0,
            length_m: 1.0,
            width_m: 1.0,
            height_m: 1.0,
            confidence: 1.0,
            photos: vec![],
            origin: DataOrigin::Advisor,
        }
    }

    /// Surface that gives heat to the air: the top and the four sides, plus
    /// the bottom when the box does not rest on the floor.
    pub fn exposed_area_m2(&self) -> f64 {
        let (l, w, h) = (self.length_m.max(0.0), self.width_m.max(0.0), self.height_m.max(0.0));
        let faces = if self.z_m > 0.05 { 2.0 } else { 1.0 };
        faces * l * w + 2.0 * h * (l + w)
    }

    /// Whether the heat is derived from the measured surface temperature.
    pub fn by_temperature(&self) -> bool {
        self.power_kw.is_none() && self.surface_temp_c.is_some()
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExistingVentilation {
    pub id: String,
    pub kind: ExistingVentKind,
    pub quantity: u32,
    #[serde(default)]
    pub description: String,
    /// Existing wind turbines: throat diameter.
    #[serde(default)]
    pub throat_cm: Option<f64>,
    /// Roof openings (ventilated ridge, open skylight): free area per unit.
    #[serde(default)]
    pub area_m2: Option<f64>,
    /// Mechanical exhaust and supply fans: flow per unit.
    #[serde(default)]
    pub flow_m3h: Option<f64>,
    /// Supply and exhaust fans: the wall they are in.
    #[serde(default)]
    pub wall: Option<WallId>,
    /// Fans in a wall: where each unit is on it. Empty when it was never
    /// recorded (models saved before, or read from the photos): the units are
    /// then taken as spread along the wall at the usual height.
    #[serde(default)]
    pub spots: Vec<WallSpot>,
    /// Supply and exhaust fans: diameter of the ring, to draw them and find where the air crosses.
    #[serde(default)]
    pub diameter_cm: Option<f64>,
    /// Exhaust fans: they are on the roof instead of in a wall.
    #[serde(default)]
    pub on_roof: bool,
    /// Wind turbines, and exhaust fans on the roof: where each unit is on the
    /// plan. Empty when it was never recorded: the units are then taken as
    /// spread along the ridge.
    #[serde(default)]
    pub roof_spots: Vec<[f64; 2]>,
    #[serde(default = "one")]
    pub confidence: f64,
    #[serde(default)]
    pub photos: Vec<String>,
    #[serde(default = "origin_advisor")]
    pub origin: DataOrigin,
}

/// Where the centre of one fan is on its wall.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WallSpot {
    /// Distance from the wall's left end, seen from outside, to the centre.
    pub position_m: f64,
    /// Height of the centre above the floor.
    pub height_m: f64,
}

/// Diameter taken for an installed fan whose size was not recorded.
pub const EXISTING_FAN_DIAMETER_CM: f64 = 60.0;

/// Mean of some heights; 0 without any.
fn mean(heights: impl ExactSizeIterator<Item = f64>) -> f64 {
    let n = heights.len().max(1) as f64;
    heights.sum::<f64>() / n
}

impl ExistingVentilation {
    /// The wall a fan is in: `None` when it is on the roof, when nobody said
    /// where it is, and for what is never in a wall.
    pub fn fan_wall(&self) -> Option<WallId> {
        match self.kind {
            ExistingVentKind::SupplyFan => self.wall,
            ExistingVentKind::ExhaustFan if !self.on_roof => self.wall,
            _ => None,
        }
    }

    /// An exhaust fan mounted on the roof.
    pub fn is_roof_fan(&self) -> bool {
        self.kind == ExistingVentKind::ExhaustFan && self.on_roof
    }

    /// Height a fan in a wall is taken to be at when it was not recorded:
    /// supply fans blow in low, over the people; exhaust fans draw the warm
    /// air from under the eave (or the ceiling).
    pub fn usual_height_m(&self, model: &BuildingModel) -> f64 {
        let ceiling = &model.roof.ceiling;
        let top = if ceiling.exists && ceiling.height_m > 0.0 { ceiling.height_m } else { model.envelope.eave_height_m };
        if self.kind == ExistingVentKind::ExhaustFan { top * 0.8 } else { 2.5_f64.min(top * 0.6) }
    }

    /// Where each unit of a fan in a wall is: the recorded spots, and for the
    /// units without one, an even spread along the wall at the usual height.
    pub fn wall_spots(&self, model: &BuildingModel) -> Vec<WallSpot> {
        let n = self.quantity as usize;
        let length = model.wall_length(self.wall.unwrap_or(WallId::A));
        let mut spots: Vec<WallSpot> = self.spots.iter().take(n).map(|s| WallSpot { position_m: s.position_m.clamp(0.0, length), height_m: s.height_m.max(0.0) }).collect();
        let missing = n - spots.len();
        let height_m = self.usual_height_m(model);
        spots.extend((0..missing).map(|i| WallSpot { position_m: length * (i as f64 + 0.5) / missing as f64, height_m }));
        spots
    }

    /// Mean height of the units of a fan in a wall.
    pub fn wall_height_m(&self, model: &BuildingModel) -> f64 {
        mean(self.wall_spots(model).iter().map(|s| s.height_m))
    }

    /// Where each unit on the roof is, in plan: the recorded places, and for
    /// the units without one, an even spread along the ridge.
    pub fn roof_positions(&self, model: &BuildingModel) -> Vec<[f64; 2]> {
        let n = self.quantity as usize;
        let e = &model.envelope;
        let mut places: Vec<[f64; 2]> = self.roof_spots.iter().take(n).map(|p| [p[0].clamp(0.0, e.length_m), p[1].clamp(0.0, e.width_m)]).collect();
        places.extend(model.spread_along_ridge(n - places.len()));
        places
    }

    /// The places taken on the roof, once the advisor has said where the units are.
    pub fn recorded_on_roof(&self, model: &BuildingModel) -> Vec<[f64; 2]> {
        let on_roof = self.is_roof_fan() || self.kind == ExistingVentKind::WindTurbine;
        if on_roof && !self.roof_spots.is_empty() { self.roof_positions(model) } else { vec![] }
    }

    /// Mean height of the roof under the units on it.
    pub fn roof_height_m(&self, model: &BuildingModel) -> f64 {
        mean(self.roof_positions(model).iter().map(|p| model.roof_height_at(p[0], p[1])))
    }

    pub fn fan_diameter_m(&self) -> f64 {
        self.diameter_cm.filter(|d| *d > 0.0).unwrap_or(EXISTING_FAN_DIAMETER_CM) / 100.0
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Question {
    pub id: String,
    /// Text written by the AI or the advisor. Empty when `message` is set.
    pub text: String,
    /// Critical questions block the simulation until answered.
    pub critical: bool,
    #[serde(default)]
    pub answer: String,
    #[serde(default)]
    pub resolved: bool,
    /// Set for questions the core itself raises, so the UI can translate them.
    #[serde(default)]
    pub message: Option<Message>,
    /// The advisor's own notes, like the ones of the site visit: never printed for the client.
    #[serde(default)]
    pub internal: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BuildingModel {
    pub envelope: Envelope,
    pub roof: Roof,
    #[serde(default)]
    pub walls: Walls,
    #[serde(default)]
    pub openings: Vec<Opening>,
    #[serde(default)]
    pub heat_sources: Vec<HeatSource>,
    #[serde(default)]
    pub existing_ventilation: Vec<ExistingVentilation>,
    #[serde(default)]
    pub questions: Vec<Question>,
}

fn one() -> f64 {
    1.0
}

fn origin_advisor() -> DataOrigin {
    DataOrigin::Advisor
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Severity {
    /// Blocks the simulation.
    Error,
    /// Only informs.
    Warning,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Finding {
    pub severity: Severity,
    /// `envelope`, `roof`, `openings`, `questions`, or the id of the affected element.
    pub element: String,
    pub message: Message,
}

impl Finding {
    fn error(element: &str, message: Message) -> Self {
        Finding { severity: Severity::Error, element: element.into(), message }
    }

    fn warning(element: &str, message: Message) -> Self {
        Finding { severity: Severity::Warning, element: element.into(), message }
    }

    pub fn is_error(&self) -> bool {
        self.severity == Severity::Error
    }
}

/// Where a model version came from.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ModelOrigin {
    Ai,
    Manual,
    Base,
    Sample,
    Imported,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelVersion {
    pub version: i64,
    pub origin: ModelOrigin,
    pub note: String,
    pub author: String,
    pub created_at: String,
}

/// Confidence below which an AI value is highlighted for review.
pub const CONFIDENCE_THRESHOLD: f64 = 0.6;

impl BuildingModel {
    /// Empty shell from the advisor's measurements: the starting point when
    /// working without AI.
    pub fn base(use_type: UseType, length_m: f64, width_m: f64, eave_height_m: f64) -> Self {
        let span = width_m.min(length_m);
        BuildingModel {
            envelope: Envelope {
                use_type,
                length_m,
                width_m,
                eave_height_m,
                // Starting pitch of 20 %, usual for corrugated sheets.
                ridge_height_m: round_to(eave_height_m + 0.10 * span, 2),
                wall_a_azimuth_deg: 180.0,
                confidence: 1.0,
            },
            roof: Roof {
                shape: RoofShape::Gable,
                ridge_axis: if length_m >= width_m { RidgeAxis::Length } else { RidgeAxis::Width },
                material: RoofMaterial::FiberCement,
                tone: ColorTone::Medium,
                insulated: false,
                ceiling: Ceiling::default(),
                measured_surface_temp_c: None,
                measured_underside_temp_c: None,
                confidence: 1.0,
            },
            walls: Walls::default(),
            openings: vec![],
            heat_sources: vec![],
            existing_ventilation: vec![],
            questions: vec![],
        }
    }

    pub fn wall_length(&self, wall: WallId) -> f64 {
        match wall {
            WallId::A | WallId::C => self.envelope.length_m,
            WallId::B | WallId::D => self.envelope.width_m,
        }
    }

    /// Span the roof covers (perpendicular to the ridge) and length of the ridge.
    pub fn span_and_ridge(&self) -> (f64, f64) {
        match self.roof.ridge_axis {
            RidgeAxis::Length => (self.envelope.width_m, self.envelope.length_m),
            RidgeAxis::Width => (self.envelope.length_m, self.envelope.width_m),
        }
    }

    fn rise(&self) -> f64 {
        match self.roof.shape {
            RoofShape::Flat => 0.0,
            _ => (self.envelope.ridge_height_m - self.envelope.eave_height_m).max(0.0),
        }
    }

    /// Height of the roof above the plan point (x, y).
    pub fn roof_height_at(&self, x: f64, y: f64) -> f64 {
        let (span, ridge) = self.span_and_ridge();
        // Across the span and along the ridge.
        let (s, a) = match self.roof.ridge_axis {
            RidgeAxis::Length => (y, x),
            RidgeAxis::Width => (x, y),
        };
        let t = if span > 0.0 { (s / span).clamp(0.0, 1.0) } else { 0.5 };
        let f = match self.roof.shape {
            RoofShape::Flat => 0.0,
            RoofShape::MonoPitch => t,
            RoofShape::Gable => 1.0 - (2.0 * t - 1.0).abs(),
            RoofShape::Arched => 1.0 - (2.0 * t - 1.0).powi(2),
            RoofShape::HalfHip | RoofShape::Hip => {
                // The ends slope over half the span (the pitch of the sides), or over
                // half the ridge when it is the shorter: the roof is as high as the
                // nearest eave lets it, up to the ridge.
                let end = (span / 2.0).min(ridge / 2.0).max(1e-9);
                let across = (2.0 * s.min(span - s) / span.max(1e-9)).clamp(0.0, 1.0);
                let far_end = (ridge - a) / end;
                let near_end = if self.roof.shape == RoofShape::Hip { a / end } else { f64::INFINITY };
                across.min(far_end.max(0.0)).min(near_end.max(0.0)).min(1.0)
            }
        };
        self.envelope.eave_height_m + self.rise() * f
    }

    /// Where the ridge of a hipped roof starts and ends along it (m from the
    /// start of the ridge axis): the ends slope down over half the span.
    pub fn ridge_extent(&self) -> (f64, f64) {
        let (span, ridge) = self.span_and_ridge();
        let end = (span / 2.0).min(ridge / 2.0);
        match self.roof.shape {
            RoofShape::Hip => (end, ridge - end),
            RoofShape::HalfHip => (0.0, ridge - end),
            _ => (0.0, ridge),
        }
    }

    /// `n` places evenly spread along the ridge, for what is on the roof at an
    /// unknown place. The 3D view draws them with the same rule.
    pub fn spread_along_ridge(&self, n: usize) -> Vec<[f64; 2]> {
        let (span, _) = self.span_and_ridge();
        let across = match self.roof.shape {
            RoofShape::MonoPitch => span - 0.8,
            RoofShape::Gable | RoofShape::HalfHip | RoofShape::Hip => span / 2.0 + 0.7,
            RoofShape::Arched | RoofShape::Flat => span / 2.0,
        };
        let (lo, hi) = self.ridge_extent();
        (0..n)
            .map(|i| {
                let along = lo + (hi - lo) * (i as f64 + 0.5) / n as f64;
                match self.roof.ridge_axis {
                    RidgeAxis::Length => [along, across],
                    RidgeAxis::Width => [across, along],
                }
            })
            .collect()
    }

    /// Highest point of the roof.
    pub fn max_height(&self) -> f64 {
        self.envelope.eave_height_m + self.rise()
    }

    /// Height of the wall under the roof at position `pos` along the wall.
    pub fn wall_height_at(&self, wall: WallId, pos: f64) -> f64 {
        let (x, y) = self.point_on_wall(wall, pos);
        self.roof_height_at(x, y)
    }

    /// Plan coordinates of the point `pos` metres from the wall's left end,
    /// seen from outside.
    pub fn point_on_wall(&self, wall: WallId, pos: f64) -> (f64, f64) {
        let (l, w) = (self.envelope.length_m, self.envelope.width_m);
        match wall {
            WallId::A => (pos, 0.0),
            WallId::B => (l, pos),
            WallId::C => (l - pos, w),
            WallId::D => (0.0, w - pos),
        }
    }

    pub fn floor_area(&self) -> f64 {
        self.envelope.length_m * self.envelope.width_m
    }

    /// Total volume under the roof.
    pub fn total_volume(&self) -> f64 {
        let k = match self.roof.shape {
            RoofShape::Flat => 0.0,
            RoofShape::MonoPitch | RoofShape::Gable => 0.5,
            RoofShape::Arched => 2.0 / 3.0,
            // Hipped ends hold less: the mean height over the plan, summed on a grid.
            RoofShape::HalfHip | RoofShape::Hip => {
                let rise = self.rise();
                if rise <= 0.0 {
                    0.0
                } else {
                    let (l, w, n) = (self.envelope.length_m, self.envelope.width_m, 80);
                    let mut sum = 0.0;
                    for i in 0..n {
                        for j in 0..n {
                            let (x, y) = (l * (i as f64 + 0.5) / n as f64, w * (j as f64 + 0.5) / n as f64);
                            sum += self.roof_height_at(x, y) - self.envelope.eave_height_m;
                        }
                    }
                    sum / (n * n) as f64 / rise
                }
            }
        };
        self.floor_area() * (self.envelope.eave_height_m + k * self.rise())
    }

    /// Volume people occupy: up to the ceiling if there is one.
    pub fn occupied_volume(&self) -> f64 {
        let c = &self.roof.ceiling;
        if c.exists && c.height_m > 0.0 {
            self.floor_area() * c.height_m.min(self.envelope.eave_height_m)
        } else {
            self.total_volume()
        }
    }

    pub fn roof_area(&self) -> f64 {
        let (span, ridge) = self.span_and_ridge();
        let dh = self.rise();
        match self.roof.shape {
            RoofShape::Flat => span * ridge,
            RoofShape::MonoPitch => ridge * (span * span + dh * dh).sqrt(),
            RoofShape::Gable => 2.0 * ridge * ((span / 2.0).powi(2) + dh * dh).sqrt(),
            // Flat faces: the plan of the sides and of the ends, each stretched by its pitch.
            RoofShape::HalfHip | RoofShape::Hip => {
                let end = (span / 2.0).min(ridge / 2.0).max(1e-9);
                let ends = if self.roof.shape == RoofShape::Hip { 2.0 } else { 1.0 } * span * end / 2.0;
                let stretch = |run: f64| (1.0 + (dh / run).powi(2)).sqrt();
                (span * ridge - ends) * stretch((span / 2.0).max(1e-9)) + ends * stretch(end)
            }
            RoofShape::Arched => {
                // Length of the parabola by numerical integration.
                let n = 64;
                let mut length = 0.0;
                let mut previous = 0.0;
                for i in 1..=n {
                    let t = i as f64 / n as f64;
                    let z = dh * (1.0 - (2.0 * t - 1.0).powi(2));
                    length += ((span / n as f64).powi(2) + (z - previous).powi(2)).sqrt();
                    previous = z;
                }
                ridge * length
            }
        }
    }

    /// Representative pitch of the roof, in degrees.
    pub fn pitch_deg(&self) -> f64 {
        let (span, _) = self.span_and_ridge();
        let dh = self.rise();
        if span <= 0.0 {
            return 0.0;
        }
        match self.roof.shape {
            RoofShape::Flat => 0.0,
            RoofShape::MonoPitch => (dh / span).atan().to_degrees(),
            RoofShape::Gable | RoofShape::Arched => (dh / (span / 2.0)).atan().to_degrees(),
            // The steeper of the sides and the ends.
            RoofShape::HalfHip | RoofShape::Hip => {
                let (_, ridge) = self.span_and_ridge();
                (dh / (span / 2.0).min(ridge / 2.0).max(1e-9)).atan().to_degrees()
            }
        }
    }

    /// Mean height of the wall, including the gable if the roof rises over it.
    pub fn mean_wall_height(&self, id: WallId) -> f64 {
        let length = self.wall_length(id);
        let n = 16;
        (0..n).map(|i| self.wall_height_at(id, length * (i as f64 + 0.5) / n as f64)).sum::<f64>() / n as f64
    }

    /// Area of walls exposed to the outside (no party walls, openings removed).
    pub fn exterior_wall_area(&self) -> f64 {
        let area: f64 = WallId::ALL
            .into_iter()
            .filter(|id| !self.walls.get(*id).party_wall)
            .map(|id| self.wall_length(id) * self.mean_wall_height(id))
            .sum();
        let openings: f64 = self.openings.iter().map(|o| o.width_m * o.height_m).sum();
        (area - openings).max(0.0)
    }

    pub fn open_critical_questions(&self) -> usize {
        self.questions.iter().filter(|q| q.critical && !q.resolved).count()
    }

    /// Deterministic geometric validation (step 5 of the reconstruction process).
    pub fn validate(&self) -> Vec<Finding> {
        let mut f = vec![];
        let e = &self.envelope;
        for (key, v) in [
            (keys::FINDING_ENVELOPE_LENGTH_NOT_POSITIVE, e.length_m),
            (keys::FINDING_ENVELOPE_WIDTH_NOT_POSITIVE, e.width_m),
            (keys::FINDING_ENVELOPE_EAVE_HEIGHT_NOT_POSITIVE, e.eave_height_m),
        ] {
            if !(v.is_finite() && v > 0.0) {
                f.push(Finding::error("envelope", Message::new(key)));
            }
        }
        if e.length_m > 300.0 || e.width_m > 300.0 {
            f.push(Finding::warning("envelope", Message::new(keys::FINDING_ENVELOPE_PLAN_DIMENSION_LARGE).with("limit", 300.0)));
        }
        if e.eave_height_m > 30.0 {
            f.push(Finding::warning("envelope", Message::new(keys::FINDING_ENVELOPE_EAVE_HEIGHT_LARGE).with("limit", 30.0)));
        }
        if self.roof.shape != RoofShape::Flat && e.ridge_height_m < e.eave_height_m {
            f.push(Finding::error("roof", Message::new(keys::FINDING_ROOF_RIDGE_BELOW_EAVE)));
        }
        if self.pitch_deg() > 60.0 {
            f.push(Finding::warning("roof", Message::new(keys::FINDING_ROOF_PITCH_STEEP).with("limit", 60)));
        }
        if !(0.0..360.0).contains(&e.wall_a_azimuth_deg) {
            f.push(Finding::error("envelope", Message::new(keys::FINDING_ENVELOPE_AZIMUTH_OUT_OF_RANGE)));
        }
        let c = &self.roof.ceiling;
        if c.exists {
            if c.height_m <= 0.0 || c.height_m > e.eave_height_m + 1e-6 {
                f.push(Finding::error("roof", Message::new(keys::FINDING_ROOF_CEILING_HEIGHT_OUT_OF_RANGE)));
            }
            if c.connection == CeilingConnection::Grilles && c.grille_area() <= 0.0 {
                f.push(Finding::error("roof", Message::new(keys::FINDING_ROOF_CEILING_GRILLE_AREA_MISSING)));
            }
            for g in &c.grilles {
                if !(g.length_m > 0.0 && g.width_m > 0.0) {
                    f.push(Finding::error(&g.id, Message::new(keys::FINDING_CEILING_GRILLE_SIZE_NOT_POSITIVE)));
                } else if g.x_m - g.length_m / 2.0 < -0.01 || g.x_m + g.length_m / 2.0 > e.length_m + 0.01 || g.y_m - g.width_m / 2.0 < -0.01 || g.y_m + g.width_m / 2.0 > e.width_m + 0.01 {
                    f.push(Finding::warning(&g.id, Message::new(keys::FINDING_CEILING_GRILLE_OUTSIDE_PLAN)));
                }
            }
            if c.connection == CeilingConnection::None {
                f.push(Finding::warning("roof", Message::new(keys::FINDING_ROOF_CEILING_SEALED)));
            }
        }

        let mut ids = std::collections::HashSet::new();
        for o in &self.openings {
            let el = o.id.as_str();
            if !ids.insert(el) {
                f.push(Finding::error(el, Message::new(keys::FINDING_OPENING_DUPLICATE_ID)));
            }
            if !(o.width_m > 0.0 && o.height_m > 0.0) {
                f.push(Finding::error(el, Message::new(keys::FINDING_OPENING_SIZE_NOT_POSITIVE)));
                continue;
            }
            if self.walls.get(o.wall).party_wall {
                f.push(Finding::error(el, Message::new(keys::FINDING_OPENING_ON_PARTY_WALL).with("wall", o.wall.letter())));
            }
            let length = self.wall_length(o.wall);
            if o.position_m - o.width_m / 2.0 < -0.01 || o.position_m + o.width_m / 2.0 > length + 0.01 {
                f.push(Finding::error(el, Message::new(keys::FINDING_OPENING_OUTSIDE_WALL).with("wall", o.wall.letter()).with("wallLength", length)));
            }
            if o.sill_height_m < 0.0 {
                f.push(Finding::error(el, Message::new(keys::FINDING_OPENING_SILL_NEGATIVE)));
            }
            let limit = if c.exists { c.height_m } else { self.wall_height_at(o.wall, o.position_m.clamp(0.0, length)) };
            if o.sill_height_m + o.height_m > limit + 0.05 {
                f.push(Finding::error(el, Message::new(keys::FINDING_OPENING_TOO_TALL).with("top", o.sill_height_m + o.height_m).with("limit", limit)));
            }
            if !(0.0..=1.0).contains(&o.openable_fraction) {
                f.push(Finding::error(el, Message::new(keys::FINDING_OPENING_OPENABLE_FRACTION_OUT_OF_RANGE)));
            }
            if o.confidence < CONFIDENCE_THRESHOLD && o.origin == DataOrigin::Ai {
                f.push(Finding::warning(el, Message::new(keys::FINDING_OPENING_LOW_CONFIDENCE)));
            }
        }
        // Overlaps between openings on the same wall.
        for (i, a) in self.openings.iter().enumerate() {
            for b in self.openings.iter().skip(i + 1) {
                if a.wall != b.wall {
                    continue;
                }
                let overlap_h = (a.position_m - b.position_m).abs() < (a.width_m + b.width_m) / 2.0 - 0.01;
                let overlap_v = a.sill_height_m < b.sill_height_m + b.height_m - 0.01 && b.sill_height_m < a.sill_height_m + a.height_m - 0.01;
                if overlap_h && overlap_v {
                    f.push(Finding::warning(&a.id, Message::new(keys::FINDING_OPENING_OVERLAP).with("other", b.id.as_str()).with("wall", a.wall.letter())));
                }
            }
        }

        for h in &self.heat_sources {
            match h.power_kw {
                None if h.surface_temp_c.is_none() => f.push(Finding::warning(&h.id, Message::new(keys::FINDING_HEAT_SOURCE_POWER_MISSING).with("description", h.description.as_str()))),
                Some(p) if p < 0.0 => f.push(Finding::error(&h.id, Message::new(keys::FINDING_HEAT_SOURCE_POWER_NEGATIVE))),
                _ => {}
            }
            if !(h.length_m > 0.0 && h.width_m > 0.0 && h.height_m > 0.0) || h.z_m < 0.0 {
                f.push(Finding::error(&h.id, Message::new(keys::FINDING_HEAT_SOURCE_SIZE_NOT_POSITIVE)));
            }
            if let (Some(x), Some(y)) = (h.x_m, h.y_m) {
                if x < 0.0 || x > e.length_m || y < 0.0 || y > e.width_m {
                    f.push(Finding::warning(&h.id, Message::new(keys::FINDING_HEAT_SOURCE_OUTSIDE_PLAN)));
                }
            }
        }
        if let Some(t) = self.roof.measured_surface_temp_c {
            if !(-20.0..=120.0).contains(&t) {
                f.push(Finding::error("roof", Message::new(keys::FINDING_ROOF_MEASURED_TEMP_OUT_OF_RANGE).with("min", -20.0).with("max", 120.0)));
            }
        }
        for v in &self.existing_ventilation {
            let missing = match v.kind {
                ExistingVentKind::WindTurbine => v.throat_cm.map_or(true, |d| d <= 0.0),
                ExistingVentKind::RoofOpening => v.area_m2.map_or(true, |a| a <= 0.0),
                ExistingVentKind::ExhaustFan | ExistingVentKind::SupplyFan => v.flow_m3h.map_or(true, |q| q <= 0.0),
            };
            if missing {
                f.push(Finding::warning(&v.id, Message::new(keys::FINDING_EXISTING_SIZE_MISSING)));
            }
            match v.fan_wall() {
                None if v.kind == ExistingVentKind::SupplyFan => f.push(Finding::warning(&v.id, Message::new(keys::FINDING_EXISTING_SUPPLY_WALL_MISSING))),
                Some(w) if self.walls.get(w).party_wall => {
                    let key = if v.kind == ExistingVentKind::SupplyFan { keys::FINDING_EXISTING_SUPPLY_ON_PARTY_WALL } else { keys::FINDING_EXISTING_EXHAUST_ON_PARTY_WALL };
                    f.push(Finding::warning(&v.id, Message::new(key).with("wall", w.letter())));
                }
                _ => {}
            }
            // An exhaust fan nobody placed counts all the same: its flow does not depend on where it is.
        }
        if self.openings.iter().filter(|o| o.openable_fraction > 0.0).count() == 0 {
            f.push(Finding::warning("openings", Message::new(keys::FINDING_OPENINGS_NO_INLETS)));
        }
        let open = self.open_critical_questions();
        if open > 0 {
            f.push(Finding::error("questions", Message::new(keys::FINDING_QUESTIONS_CRITICAL_OPEN).with("count", open)));
        }
        f
    }

    pub fn has_errors(&self) -> bool {
        self.validate().iter().any(Finding::is_error)
    }
}

pub fn round_to(v: f64, decimals: i32) -> f64 {
    let f = 10f64.powi(decimals);
    (v * f).round() / f
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub fn opening(id: &str, kind: OpeningKind, wall: WallId, position_m: f64, width_m: f64, height_m: f64, sill_height_m: f64, openable_fraction: f64) -> Opening {
        Opening {
            id: id.into(),
            kind,
            wall,
            position_m,
            width_m,
            height_m,
            sill_height_m,
            openable_fraction,
            insect_screen: false,
            security_bars: false,
            confidence: 1.0,
            photos: vec![],
            origin: DataOrigin::Advisor,
            note: String::new(),
            pending_fields: vec![],
        }
    }

    #[test]
    fn hipped_roofs_slope_down_at_their_ends_with_the_pitch_of_the_sides() {
        // 30 × 20 m, ridge along the length, 6 m to the eave and 8 m to the ridge: the ends take 10 m each.
        let mut m = sample_warehouse();
        m.roof.ridge_axis = RidgeAxis::Length;
        let gable = m.clone();
        m.roof.shape = RoofShape::Hip;
        let near = |a: f64, b: f64| (a - b).abs() < 1e-9;
        assert!(near(m.roof_height_at(15.0, 10.0), 8.0) && near(m.roof_height_at(10.0, 10.0), 8.0));
        assert!(near(m.roof_height_at(5.0, 10.0), 7.0) && near(m.roof_height_at(0.0, 10.0), 6.0) && near(m.roof_height_at(30.0, 10.0), 6.0));
        // Every wall is at the eave: no gable left.
        assert!(near(m.mean_wall_height(WallId::B), 6.0) && near(m.mean_wall_height(WallId::D), 6.0));
        assert_eq!(m.ridge_extent(), (10.0, 20.0));
        assert!(near(m.pitch_deg(), gable.pitch_deg()));
        // Same pitch everywhere: the same area per square metre of plan as the gable, less volume.
        assert!(near(m.roof_area(), gable.roof_area()));
        assert!(m.total_volume() < gable.total_volume() && m.total_volume() > m.floor_area() * 6.0);
        // Three slopes: only the end over wall B comes down.
        m.roof.shape = RoofShape::HalfHip;
        assert!(near(m.roof_height_at(0.0, 10.0), 8.0) && near(m.roof_height_at(30.0, 10.0), 6.0));
        assert!(m.mean_wall_height(WallId::D) > 6.5 && near(m.mean_wall_height(WallId::B), 6.0));
        assert_eq!(m.ridge_extent(), (0.0, 20.0));
        // The turbines go between the ends of the ridge.
        m.roof.shape = RoofShape::Hip;
        let points = crate::engine::layout::place(&m, 8, 50.0, crate::domain::project::LayoutStrategy::Ridge);
        assert!(points.iter().all(|p| (10.0..=20.0).contains(&p[0])), "{points:?}");
        assert_eq!(serde_json::to_value(RoofShape::HalfHip).unwrap(), "half_hip");
        // The ridge along the short side: a pyramid, its ends steeper than its sides.
        m.roof.ridge_axis = RidgeAxis::Width;
        assert!(near(m.roof_height_at(15.0, 10.0), 8.0) && (m.total_volume() - (600.0 * 6.0 + 600.0 * 2.0 / 3.0)).abs() < 1.0);
        assert!(near(m.pitch_deg(), (2.0_f64 / 10.0).atan().to_degrees()));
        let faces = 2.0 * 150.0 * (1.0 + (2.0_f64 / 15.0).powi(2)).sqrt() + 2.0 * 150.0 * (1.0 + (2.0_f64 / 10.0).powi(2)).sqrt();
        assert!(near(m.roof_area(), faces));
    }

    /// Warehouse of the design document's example: 30 × 20 m, 6 m to the eave and 8 m to the ridge.
    pub fn sample_warehouse() -> BuildingModel {
        let mut m = BuildingModel::base(UseType::Warehouse, 30.0, 20.0, 6.0);
        m.envelope.ridge_height_m = 8.0;
        m.openings = vec![
            opening("P1", OpeningKind::Gate, WallId::A, 15.0, 4.0, 4.5, 0.0, 1.0),
            opening("V1", OpeningKind::Window, WallId::C, 8.0, 2.0, 1.0, 1.5, 0.5),
            opening("V2", OpeningKind::Window, WallId::C, 22.0, 2.0, 1.0, 1.5, 0.5),
        ];
        m
    }

    #[test]
    fn volume_of_the_design_example() {
        // "A 20 × 30 m warehouse with a mean height of 7 m: 4,200 m³."
        let m = sample_warehouse();
        assert!((m.total_volume() - 4200.0).abs() < 1e-6);
        assert!((m.roof_height_at(15.0, 10.0) - 8.0).abs() < 1e-9);
        assert!((m.roof_height_at(15.0, 0.0) - 6.0).abs() < 1e-9);
        assert!((m.pitch_deg() - 11.31).abs() < 0.01);
    }

    #[test]
    fn walls_go_around_the_plan_in_order() {
        let m = sample_warehouse();
        assert_eq!(m.point_on_wall(WallId::A, 5.0), (5.0, 0.0));
        assert_eq!(m.point_on_wall(WallId::B, 5.0), (30.0, 5.0));
        assert_eq!(m.point_on_wall(WallId::C, 5.0), (25.0, 20.0));
        assert_eq!(m.point_on_wall(WallId::D, 5.0), (0.0, 15.0));
        // Facade A facing south: B faces east, C north, D west.
        assert_eq!(WallId::B.azimuth(180.0), 90.0);
        assert_eq!(WallId::C.azimuth(180.0), 0.0);
        assert_eq!(WallId::D.azimuth(180.0), 270.0);
    }

    #[test]
    fn validation_catches_openings_outside_the_wall() {
        let mut m = sample_warehouse();
        assert!(!m.has_errors(), "{:?}", m.validate());
        m.openings[1].position_m = 29.8;
        assert!(m.validate().iter().any(|f| f.element == "V1" && f.is_error()));
        m.openings[1].position_m = 8.0;
        m.openings[1].height_m = 6.0;
        assert!(m.has_errors());
        m.openings[1].height_m = 1.0;
        m.walls.c.party_wall = true;
        assert!(m.validate().iter().any(|f| f.message.key == keys::FINDING_OPENING_ON_PARTY_WALL && f.message.params["wall"] == "C"));
    }

    #[test]
    fn ceiling_grilles_give_the_area_and_are_checked_against_the_plan() {
        let mut m = sample_warehouse();
        m.roof.ceiling = Ceiling { exists: true, height_m: 4.0, connection: CeilingConnection::Grilles, grille_area_m2: 3.0, grilles: vec![] };
        // A total typed by hand counts while no grille is drawn.
        assert_eq!(m.roof.ceiling.grille_area(), 3.0);
        let grille = |id: &str, x_m: f64, y_m: f64, length_m: f64, width_m: f64| CeilingGrille { id: id.into(), x_m, y_m, length_m, width_m };
        m.roof.ceiling.grilles = vec![grille("C1", 5.0, 5.0, 0.6, 0.6), grille("C2", 15.0, 5.0, 1.2, 0.6)];
        assert!((m.roof.ceiling.grille_area() - 1.08).abs() < 1e-9);
        assert!(!m.validate().iter().any(|f| f.element == "C1" || f.element == "C2"));
        // One that sticks out of the plan is a warning; one without a size is an error.
        m.roof.ceiling.grilles[0].x_m = 29.9;
        m.roof.ceiling.grilles[1].width_m = 0.0;
        let findings = m.validate();
        assert!(findings.iter().any(|f| f.element == "C1" && f.message.key == keys::FINDING_CEILING_GRILLE_OUTSIDE_PLAN && !f.is_error()));
        assert!(findings.iter().any(|f| f.element == "C2" && f.message.key == keys::FINDING_CEILING_GRILLE_SIZE_NOT_POSITIVE && f.is_error()));
        // Models saved before grilles could be drawn still open.
        let old: Ceiling = serde_json::from_value(serde_json::json!({"exists": true, "heightM": 4.0, "connection": "grilles", "grilleAreaM2": 2.0})).unwrap();
        assert_eq!((old.grilles.len(), old.grille_area()), (0, 2.0));
        assert_eq!(serde_json::to_value(&m.roof.ceiling).unwrap()["grilles"][0], serde_json::json!({"id": "C1", "xM": 29.9, "yM": 5.0, "lengthM": 0.6, "widthM": 0.6}));
    }

    #[test]
    fn heat_sources_are_boxes_with_power_or_a_measured_temperature() {
        let mut m = sample_warehouse();
        let mut oven = HeatSource::new("H1", "Oven", None);
        // On the floor: the top and the four sides. Raised, the bottom too.
        assert!((oven.exposed_area_m2() - 5.0).abs() < 1e-12);
        oven.z_m = 1.0;
        assert!((oven.exposed_area_m2() - 6.0).abs() < 1e-12);
        m.heat_sources = vec![oven];
        assert!(m.validate().iter().any(|f| f.message.key == keys::FINDING_HEAT_SOURCE_POWER_MISSING));
        // A measured temperature is enough: the engine derives the heat.
        m.heat_sources[0].surface_temp_c = Some(90.0);
        assert!(m.heat_sources[0].by_temperature());
        assert!(!m.validate().iter().any(|f| f.message.key == keys::FINDING_HEAT_SOURCE_POWER_MISSING));
        m.heat_sources[0].height_m = 0.0;
        assert!(m.validate().iter().any(|f| f.message.key == keys::FINDING_HEAT_SOURCE_SIZE_NOT_POSITIVE && f.is_error()));
        m.heat_sources[0].height_m = 1.0;
        m.roof.measured_surface_temp_c = Some(400.0);
        assert!(m.validate().iter().any(|f| f.message.key == keys::FINDING_ROOF_MEASURED_TEMP_OUT_OF_RANGE));
        // Models saved before the boxes existed read with a 1 m cube on the floor.
        let old: HeatSource = serde_json::from_value(serde_json::json!({ "id": "H1", "description": "Oven", "powerKw": 5.0 })).unwrap();
        assert_eq!((old.length_m, old.width_m, old.height_m, old.z_m, old.surface_temp_c), (1.0, 1.0, 1.0, 0.0, None));
        let v = serde_json::to_value(&m).unwrap();
        assert_eq!(v["heatSources"][0]["surfaceTempC"], 90.0);
        assert_eq!(v["heatSources"][0]["zM"], 1.0);
        assert!(v["roof"]["measuredUndersideTempC"].is_null());
    }

    #[test]
    fn critical_questions_block() {
        let mut m = sample_warehouse();
        m.questions.push(Question { id: "Q1".into(), text: "Does the gate stay open?".into(), critical: true, answer: String::new(), resolved: false, message: None, internal: false });
        assert!(m.has_errors());
        m.questions[0].resolved = true;
        assert!(!m.has_errors());
    }

    #[test]
    fn serializes_with_the_contract_names() {
        let v = serde_json::to_value(sample_warehouse()).unwrap();
        assert_eq!(v["envelope"]["use"], "warehouse");
        assert_eq!(v["envelope"]["wallAAzimuthDeg"], 180.0);
        assert_eq!(v["roof"]["ridgeAxis"], "length");
        assert_eq!(v["roof"]["material"], "fiber_cement");
        assert_eq!(v["walls"]["B"]["partyWall"], false);
        assert_eq!(v["openings"][0]["sillHeightM"], 0.0);
        assert_eq!(v["openings"][0]["kind"], "gate");
        assert_eq!(serde_json::to_value(PendingField::SillHeightM).unwrap(), "sillHeightM");
        assert_eq!(serde_json::to_value(vec![PendingField::PositionM, PendingField::OpenableFraction]).unwrap(), serde_json::json!(["positionM", "openableFraction"]));
    }
}
