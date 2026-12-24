//! Reconstruction of the building with Claude.
//!
//! Two passes: an analysis per photo (in parallel, and stored so it is not paid
//! for twice) and a fusion with all the photos, the analyses and the advisor's
//! measurements. Both answers are forced with structured outputs
//! (`output_config.format` of type `json_schema`). Claude describes; the
//! geometry is built here, and the advisor's measurements rule over estimates.

use crate::domain::ai::{ai_model, cost_usd, ApiUsage, Estimate, JobStage, UsageStage};
use crate::domain::building::*;
use crate::domain::message::{keys, AppError, AppResult, Message};
use crate::domain::photo::{PhotoRecord, SHOT_FACADE_A};
use crate::domain::project::Project;
use crate::domain::settings::Locale;
use crate::ports::ai::{AiGateway, AiResponse};
use base64::Engine;
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};

/// Changes when the prompts or the schemas change: it invalidates stored analyses.
pub const PROMPT_VERSION: &str = "p2";
const ANALYSIS_THREADS: usize = 4;

// ---------------------------------------------------------------------------
// Output schemas. Structured outputs require `additionalProperties: false` and
// every property in `required`; what is optional is expressed with null.
// Field names mirror the JSON contract of the building model.
// ---------------------------------------------------------------------------

fn optional(kind: &str) -> Value {
    json!({"anyOf": [{"type": kind}, {"type": "null"}]})
}

/// A number the AI may not know, without a union: `-1` stands for "not known".
/// Unions (`anyOf` with null) are the costliest part of the compiled grammar;
/// with ten of them nested in arrays, the fusion schema exceeded the API's
/// internal grammar size limit ("The compiled grammar is too large").
fn unknown_number() -> Value {
    json!({"type": "number", "description": "-1 when it is not known."})
}

fn object(properties: Value) -> Value {
    let required: Vec<String> = properties.as_object().map(|o| o.keys().cloned().collect()).unwrap_or_default();
    json!({"type": "object", "additionalProperties": false, "required": required, "properties": properties})
}

const SHAPES: [&str; 6] = ["flat", "mono_pitch", "gable", "arched", "half_hip", "hip"];
const ROOF_MATERIALS: [&str; 7] = ["fiber_cement", "metal", "pvc", "insulated_panel", "polycarbonate", "clay_tile", "concrete_slab"];
const TONES: [&str; 3] = ["light", "medium", "dark"];
const WALL_MATERIALS: [&str; 4] = ["masonry", "concrete", "metal_sheet", "lightweight"];
const OPENING_KINDS: [&str; 5] = ["window", "door", "gate", "louver", "lattice"];
const VENT_KINDS: [&str; 4] = ["wind_turbine", "roof_opening", "exhaust_fan", "supply_fan"];

pub fn photo_schema() -> Value {
    object(json!({
        "view": {"type": "string", "enum": ["exterior_facade", "interior", "roof_inside", "roof_outside", "opening_detail", "heat_source", "other"]},
        "description": {"type": "string", "description": "What the photo shows, in one or two sentences."},
        "usefulness": {"type": "string", "enum": ["high", "medium", "low"]},
        "roof": object(json!({
            "visible": {"type": "boolean"},
            "shape": {"anyOf": [{"type": "string", "enum": SHAPES}, {"type": "null"}]},
            "material": {"anyOf": [{"type": "string", "enum": ROOF_MATERIALS}, {"type": "null"}]},
            "tone": {"anyOf": [{"type": "string", "enum": TONES}, {"type": "null"}]},
            "ceiling": optional("boolean"),
            "confidence": {"type": "number"}
        })),
        "elements": {"type": "array", "items": object(json!({
            "kind": {"type": "string", "enum": ["window", "door", "gate", "louver", "lattice", "wind_turbine", "roof_opening", "exhaust_fan", "supply_fan", "heat_source", "other"]},
            "description": {"type": "string"},
            "quantity": {"type": "integer"},
            "widthM": optional("number"),
            "heightM": optional("number"),
            "heightAboveFloorM": optional("number"),
            "openable": optional("boolean"),
            "insectScreen": optional("boolean"),
            "securityBars": optional("boolean"),
            "confidence": {"type": "number"}
        }))},
        "scaleReferences": {"type": "array", "items": {"type": "string"}},
        "notes": {"type": "string"}
    }))
}

pub fn fusion_schema() -> Value {
    let photos = json!({"type": "array", "items": {"type": "string"}, "description": "Labels of the photos that support the value."});
    object(json!({
        "envelope": object(json!({
            "ridgeHeightM": unknown_number(),
            "confidence": {"type": "number"}
        })),
        "roof": object(json!({
            "shape": {"type": "string", "enum": SHAPES},
            "ridgeAxis": {"type": "string", "enum": ["length", "width"]},
            "material": {"type": "string", "enum": ROOF_MATERIALS},
            "tone": {"type": "string", "enum": TONES},
            "insulated": {"type": "boolean"},
            "ceiling": object(json!({
                "exists": {"type": "boolean"},
                "heightM": unknown_number(),
                "hasGrilles": {"type": "boolean"}
            })),
            "confidence": {"type": "number"}
        })),
        "walls": {"type": "array", "items": object(json!({
            "wall": {"type": "string", "enum": ["A", "B", "C", "D"]},
            "partyWall": {"type": "boolean"},
            "material": {"type": "string", "enum": WALL_MATERIALS},
            "photographed": {"type": "boolean"}
        }))},
        "openings": {"type": "array", "items": object(json!({
            "id": {"type": "string"},
            "kind": {"type": "string", "enum": OPENING_KINDS},
            "wall": {"type": "string", "enum": ["A", "B", "C", "D"]},
            "positionM": unknown_number(),
            "widthM": unknown_number(),
            "heightM": unknown_number(),
            "sillHeightM": unknown_number(),
            "openableFraction": unknown_number(),
            "insectScreen": {"type": "boolean"},
            "securityBars": {"type": "boolean"},
            "confidence": {"type": "number"},
            "photos": photos,
            "note": {"type": "string"}
        }))},
        "heatSources": {"type": "array", "items": object(json!({
            "id": {"type": "string"},
            "description": {"type": "string"},
            "powerKw": unknown_number(),
            "confidence": {"type": "number"},
            "photos": photos
        }))},
        "existingVentilation": {"type": "array", "items": object(json!({
            "id": {"type": "string"},
            "kind": {"type": "string", "enum": VENT_KINDS},
            "quantity": {"type": "integer"},
            "description": {"type": "string"},
            "throatCm": unknown_number(),
            "areaM2": unknown_number(),
            "confidence": {"type": "number"},
            "photos": photos
        }))},
        "questions": {"type": "array", "items": object(json!({
            "text": {"type": "string"},
            "critical": {"type": "boolean"}
        }))},
        "summary": {"type": "string"}
    }))
}

const SYSTEM_COMMON: &str = "You work inside a natural ventilation simulator that a Colombian company uses to propose roof wind turbine ventilators. A technical advisor photographed a building (warehouse, workshop, shop or dwelling) during a visit and recorded its main measurements. Your description feeds a parametric 3D model that the advisor reviews before simulating, so an invented value is worse than a missing one.\n\nRules:\n- Describe only what is visible in the photos. What is not visible is returned as null or becomes a question for the advisor; never fill it in by assumption.\n- The advisor's measurements are exact and give the scale. Estimate the other dimensions against them or against visible references of known size (a pedestrian door is about 2.0 m tall; a concrete block, about 0.20 m by 0.40 m).\n- Confidence goes from 0 to 1 and expresses how sure you are of that value with these photos: 0.9 if it is fully visible with a good scale reference, 0.5 if it is partially visible or has no reference, 0.3 if it is almost a guess.\n- Count repeated elements carefully; if you cannot count them with certainty, say so in the note and lower the confidence.\n- Do not identify or describe any people who appear.";

const SYSTEM_PHOTO: &str = "Task: analyse ONE photo of the building. Classify the view and list the elements that matter for ventilation: windows, doors, gates, louvers, lattices, turbines or openings on the roof, fans and heat sources. State which scale references are visible.";

const SYSTEM_FUSION: &str = "Task: merge all the photos and their analyses into a single model of the building.\n\nWall convention: wall A is the main facade. Standing outside facing it, wall B is to the right, C at the back and D to the left. The length is the length of walls A and C; the width, that of B and D. Each photo arrives labelled with its capture-guide shot (for example \"facade_B\" or \"corner_CD\"): use it to know which wall it shows.\n\nFor each opening: `positionM` is the distance from the left end of its wall, seen from outside, to the centre of the opening; `sillHeightM` is the height of the lower edge above the floor; `openableFraction` is the share of the opening that lets air through when it is open (a two-leaf sliding window opens 0.5; a roll-up gate, 1). The same opening usually appears in several photos, from inside and from outside: report it only once and cite every photo that shows it.\n\n`ridgeAxis` says whether the ridge runs parallel to the length or to the width. `ridgeHeightM` is the height of the highest point of the roof above the floor.\n\nSet `partyWall: true` on a wall that is attached to the neighbouring building. Set `photographed: false` on the walls that no photo shows.\n\nQuestions: write one for each piece of data that changes the ventilation and that the photos do not settle (whether a window opens, whether a gate stays open during the working day, the power of an oven, whether the ceiling has grilles). Set `critical: true` only when the simulation would not be reliable without that answer.\n\nIn this model a number that the photos do not settle is -1, never 0 or a guess.";

/// The advisor reads the questions, notes and summaries: Claude writes them in
/// the language of whoever started the analysis.
fn language_rule(locale: Locale) -> &'static str {
    match locale {
        Locale::En => "- Write all free text (questions, notes, summaries and descriptions) in English. Field names and enumerated values stay exactly as the schema defines them.",
        Locale::Es => "- Write all free text (questions, notes, summaries and descriptions) in Spanish. Field names and enumerated values stay exactly as the schema defines them.",
    }
}

fn image_block(path: &Path) -> AppResult<Value> {
    let bytes = std::fs::read(path).map_err(|e| AppError::io(keys::ERROR_PHOTO_FILE_MISSING).with("path", path.display().to_string()).with("detail", e.to_string()))?;
    Ok(json!({"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": base64::engine::general_purpose::STANDARD.encode(bytes)}}))
}

fn measurements_text(p: &Project) -> String {
    let m = &p.measurements;
    let v = |x: Option<f64>| x.map_or("not measured".to_string(), |v| format!("{v:.2} m"));
    let mut s = format!(
        "Building use: {}. Advisor's measurements: length (walls A and C) {}, width (walls B and D) {}, eave height {}.",
        serde_json::to_value(p.use_type).ok().and_then(|v| v.as_str().map(str::to_string)).unwrap_or_default(),
        v(m.length_m),
        v(m.width_m),
        v(m.eave_height_m)
    );
    if let Some(r) = m.reference_length_m {
        s.push_str(&format!(" Additional reference: {} measures {r:.2} m.", m.reference_description));
    }
    s
}

fn body(model: &str, max_tokens: u32, effort: &str, system: &str, schema: Value, content: Vec<Value>, locale: Locale) -> Value {
    json!({
        "model": model,
        "max_tokens": max_tokens,
        "stream": true,
        "fallbacks": "default",
        "system": format!("{SYSTEM_COMMON}\n{}\n\n{system}", language_rule(locale)),
        "output_config": {"effort": effort, "format": {"type": "json_schema", "schema": schema}},
        "messages": [{"role": "user", "content": content}]
    })
}

pub fn photo_body(model: &str, project: &Project, photo: &PhotoRecord, dir: &Path, locale: Locale) -> AppResult<Value> {
    let shot = if photo.shot.is_empty() { "unassigned".to_string() } else { photo.shot.clone() };
    Ok(body(
        model,
        8000,
        "medium",
        SYSTEM_PHOTO,
        photo_schema(),
        vec![image_block(&dir.join(&photo.file))?, json!({"type": "text", "text": format!("Photo {} · capture-guide shot: {}.\n{}", photo.label, shot, measurements_text(project))})],
        locale,
    ))
}

pub fn fusion_body(model: &str, project: &Project, photos: &[PhotoRecord], dir: &Path, locale: Locale) -> AppResult<Value> {
    let mut content = vec![];
    let mut analyses = vec![];
    for p in photos {
        let shot = if p.shot.is_empty() { "unassigned" } else { p.shot.as_str() };
        content.push(json!({"type": "text", "text": format!("Photo {} · shot: {}", p.label, shot)}));
        content.push(image_block(&dir.join(&p.file))?);
        if let Some(a) = &p.analysis {
            analyses.push(json!({"photo": p.label, "shot": shot, "analysis": a}));
        }
    }
    let skipped = if project.skipped_shots.is_empty() { "none".to_string() } else { project.skipped_shots.join(", ") };
    content.push(json!({"type": "text", "text": format!(
        "{}\nShots the advisor marked as \"not applicable\" (party wall or unreachable roof): {}.\n\nPrevious analysis of each photo:\n{}\n\nReturn the model of the building.",
        measurements_text(project),
        skipped,
        serde_json::to_string(&analyses).unwrap_or_default()
    )}));
    Ok(body(model, 32000, "high", SYSTEM_FUSION, fusion_schema(), content, locale))
}

// ---------------------------------------------------------------------------
// Fusion answer and its conversion to the building model.
// ---------------------------------------------------------------------------

/// Reads a number of the fusion answer: `-1` (any negative) or null mean "not known".
fn known<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<f64>, D::Error> {
    Ok(Option::<f64>::deserialize(d)?.filter(|v| *v >= 0.0))
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct AiEnvelope {
    #[serde(deserialize_with = "known")]
    ridge_height_m: Option<f64>,
    confidence: f64,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct AiCeiling {
    exists: bool,
    #[serde(deserialize_with = "known")]
    height_m: Option<f64>,
    has_grilles: bool,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct AiRoof {
    shape: RoofShape,
    ridge_axis: RidgeAxis,
    material: RoofMaterial,
    tone: ColorTone,
    insulated: bool,
    ceiling: AiCeiling,
    confidence: f64,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct AiWall {
    wall: WallId,
    party_wall: bool,
    material: WallMaterial,
    photographed: bool,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct AiOpening {
    id: String,
    kind: OpeningKind,
    wall: WallId,
    #[serde(deserialize_with = "known")]
    position_m: Option<f64>,
    #[serde(deserialize_with = "known")]
    width_m: Option<f64>,
    #[serde(deserialize_with = "known")]
    height_m: Option<f64>,
    #[serde(deserialize_with = "known")]
    sill_height_m: Option<f64>,
    #[serde(deserialize_with = "known")]
    openable_fraction: Option<f64>,
    insect_screen: bool,
    security_bars: bool,
    confidence: f64,
    photos: Vec<String>,
    note: String,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct AiHeatSource {
    id: String,
    description: String,
    #[serde(deserialize_with = "known")]
    power_kw: Option<f64>,
    confidence: f64,
    photos: Vec<String>,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct AiVentilation {
    id: String,
    kind: ExistingVentKind,
    quantity: i64,
    description: String,
    #[serde(deserialize_with = "known")]
    throat_cm: Option<f64>,
    #[serde(deserialize_with = "known")]
    area_m2: Option<f64>,
    confidence: f64,
    photos: Vec<String>,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct AiQuestion {
    text: String,
    critical: bool,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct AiFusion {
    envelope: AiEnvelope,
    roof: AiRoof,
    walls: Vec<AiWall>,
    openings: Vec<AiOpening>,
    heat_sources: Vec<AiHeatSource>,
    existing_ventilation: Vec<AiVentilation>,
    questions: Vec<AiQuestion>,
    summary: String,
}

fn confidence(v: f64) -> f64 {
    if v.is_finite() {
        v.clamp(0.0, 1.0)
    } else {
        0.3
    }
}

/// Default width, height and sill of an opening whose dimension could not be estimated.
fn typical_size(kind: OpeningKind) -> (f64, f64, f64) {
    match kind {
        OpeningKind::Window => (1.2, 1.0, 1.1),
        OpeningKind::Door => (1.0, 2.1, 0.0),
        OpeningKind::Gate => (3.0, 3.5, 0.0),
        OpeningKind::Louver | OpeningKind::Lattice => (0.6, 0.4, 2.0),
    }
}

/// A question on its way into the model: written by the AI (`text`) or raised
/// by the conversion itself (`message`, which the UI translates).
struct Draft {
    text: String,
    message: Option<Message>,
    critical: bool,
}

impl Draft {
    fn core(message: Message, critical: bool) -> Self {
        Draft { text: String::new(), message: Some(message), critical }
    }

    fn identity(&self) -> String {
        format!("{}\u{1}{}", self.text, self.message.as_ref().map(|m| serde_json::to_string(m).unwrap_or_default()).unwrap_or_default())
    }
}

/// Turns the fusion answer into a model the editor can open.
///
/// The advisor's measurements are imposed, what is missing is filled with
/// typical low-confidence values and every fill raises a question. Elements the
/// advisor had added by hand in `previous` are kept.
pub fn convert(text: &str, project: &Project, photos: &[PhotoRecord], previous: Option<&BuildingModel>) -> AppResult<(BuildingModel, String)> {
    let ai: AiFusion = serde_json::from_str(text).map_err(|e| AppError::ai(keys::ERROR_AI_SCHEMA_MISMATCH).with("detail", e.to_string()))?;
    let (Some(length), Some(width), Some(eave)) = (project.measurements.length_m, project.measurements.width_m, project.measurements.eave_height_m) else {
        return Err(AppError::validation(keys::ERROR_RECON_MEASUREMENTS_MISSING));
    };
    let mut m = BuildingModel::base(project.use_type, length, width, eave);
    let mut questions: Vec<Draft> = ai
        .questions
        .iter()
        .map(|q| Draft { text: q.text.trim().to_string(), message: None, critical: q.critical })
        .filter(|q| !q.text.is_empty())
        .collect();

    m.envelope.confidence = confidence(ai.envelope.confidence);
    m.roof.shape = ai.roof.shape;
    m.roof.ridge_axis = ai.roof.ridge_axis;
    m.roof.material = ai.roof.material;
    m.roof.tone = ai.roof.tone;
    m.roof.insulated = ai.roof.insulated;
    m.roof.confidence = confidence(ai.roof.confidence);
    let (span, _) = m.span_and_ridge();
    m.envelope.ridge_height_m = match (ai.roof.shape, ai.envelope.ridge_height_m) {
        (RoofShape::Flat, _) => eave,
        (_, Some(h)) if h.is_finite() && h >= eave && h <= eave + span => round_to(h, 2),
        _ => {
            // A 20 % pitch is assumed until the advisor gives the real height.
            questions.push(Draft::core(Message::new(keys::RECON_QUESTION_RIDGE_HEIGHT_UNKNOWN), false));
            m.roof.confidence = m.roof.confidence.min(0.4);
            round_to(eave + 0.1 * span, 2)
        }
    };
    if ai.roof.ceiling.exists {
        let height = ai.roof.ceiling.height_m.filter(|h| h.is_finite() && *h > 1.8 && *h <= eave);
        if height.is_none() {
            questions.push(Draft::core(Message::new(keys::RECON_QUESTION_CEILING_HEIGHT_UNKNOWN), true));
        }
        m.roof.ceiling = Ceiling {
            exists: true,
            height_m: round_to(height.unwrap_or(eave.min(eave * 0.9).max(2.2).min(eave)), 2),
            connection: if ai.roof.ceiling.has_grilles { CeilingConnection::Grilles } else { CeilingConnection::None },
            grille_area_m2: 0.0,
            grilles: vec![],
        };
        if ai.roof.ceiling.has_grilles {
            questions.push(Draft::core(Message::new(keys::RECON_QUESTION_CEILING_GRILLE_AREA), true));
        }
    }

    for w in &ai.walls {
        *m.walls.get_mut(w.wall) = Wall { party_wall: w.party_wall, material: w.material };
        if !w.photographed && !w.party_wall {
            questions.push(Draft::core(Message::new(keys::RECON_QUESTION_WALL_NOT_PHOTOGRAPHED).with("wall", w.wall.letter()), true));
        }
    }

    let labels: std::collections::HashSet<&str> = photos.iter().map(|p| p.label.as_str()).collect();
    let only_real = |v: &[String]| -> Vec<String> { v.iter().filter(|e| labels.contains(e.as_str())).cloned().collect() };
    let mut counter = std::collections::HashMap::new();
    let mut used = std::collections::HashSet::new();
    let mut unique_id = |proposed: &str, prefix: &str, used: &mut std::collections::HashSet<String>| -> String {
        let clean: String = proposed.trim().chars().filter(|c| c.is_alphanumeric() || *c == '-').take(12).collect();
        if !clean.is_empty() && used.insert(clean.clone()) {
            return clean;
        }
        loop {
            let n = counter.entry(prefix.to_string()).or_insert(0);
            *n += 1;
            let id = format!("{prefix}{n}");
            if used.insert(id.clone()) {
                return id;
            }
        }
    };

    for a in &ai.openings {
        if m.walls.get(a.wall).party_wall {
            questions.push(Draft::core(Message::new(keys::RECON_QUESTION_OPENING_ON_PARTY_WALL).with("opening", a.id.as_str()).with("wall", a.wall.letter()), true));
            continue;
        }
        let wall_length = m.wall_length(a.wall);
        let (typical_width, typical_height, typical_sill) = typical_size(a.kind);
        let positive = |v: Option<f64>| v.filter(|x| x.is_finite() && *x > 0.0);
        let mut conf = confidence(a.confidence);
        // Which fields the AI could not estimate: the assistant asks for them one by one.
        let mut pending_fields: Vec<PendingField> = vec![];
        for (field, missing) in [
            (PendingField::PositionM, a.position_m.is_none_or(|x| !x.is_finite())),
            (PendingField::WidthM, positive(a.width_m).is_none()),
            (PendingField::HeightM, positive(a.height_m).is_none()),
            (PendingField::SillHeightM, a.sill_height_m.is_none_or(|x| !x.is_finite() || x < 0.0)),
            (PendingField::OpenableFraction, a.openable_fraction.is_none_or(|x| !x.is_finite())),
        ] {
            if missing {
                pending_fields.push(field);
            }
        }
        let assumed = positive(a.width_m).is_none() || positive(a.height_m).is_none() || a.position_m.is_none_or(|x| !x.is_finite());
        let width = positive(a.width_m).unwrap_or(typical_width).min(wall_length);
        let position = a.position_m.filter(|x| x.is_finite()).unwrap_or(wall_length / 2.0).clamp(width / 2.0, wall_length - width / 2.0);
        let top = if m.roof.ceiling.exists { m.roof.ceiling.height_m } else { m.wall_height_at(a.wall, position) };
        let sill = a.sill_height_m.filter(|x| x.is_finite() && *x >= 0.0).unwrap_or(typical_sill).min((top - 0.3).max(0.0));
        let height = positive(a.height_m).unwrap_or(typical_height).min((top - sill).max(0.2));
        let prefix = match a.kind {
            OpeningKind::Window => "V",
            OpeningKind::Door | OpeningKind::Gate => "P",
            OpeningKind::Louver | OpeningKind::Lattice => "R",
        };
        let id = unique_id(&a.id, prefix, &mut used);
        if assumed {
            // The pending fields and the low confidence mark the value as assumed.
            conf = conf.min(0.4);
            questions.push(Draft::core(Message::new(keys::RECON_QUESTION_CONFIRM_OPENING).with("opening", id.as_str()).with("wall", a.wall.letter()), false));
        }
        m.openings.push(Opening {
            id,
            kind: a.kind,
            wall: a.wall,
            position_m: round_to(position, 2),
            width_m: round_to(width, 2),
            height_m: round_to(height, 2),
            sill_height_m: round_to(sill, 2),
            openable_fraction: a
                .openable_fraction
                .filter(|x| x.is_finite())
                .unwrap_or(match a.kind {
                    OpeningKind::Window => 0.5,
                    _ => 1.0,
                })
                .clamp(0.0, 1.0),
            insect_screen: a.insect_screen,
            security_bars: a.security_bars,
            confidence: conf,
            photos: only_real(&a.photos),
            origin: DataOrigin::Ai,
            note: a.note.trim().to_string(),
            pending_fields,
        });
    }

    for h in &ai.heat_sources {
        m.heat_sources.push(HeatSource {
            confidence: confidence(h.confidence),
            photos: only_real(&h.photos),
            origin: DataOrigin::Ai,
            ..HeatSource::new(&unique_id(&h.id, "H", &mut used), h.description.trim(), h.power_kw.filter(|x| x.is_finite() && *x >= 0.0))
        });
    }
    for v in &ai.existing_ventilation {
        m.existing_ventilation.push(ExistingVentilation {
            id: unique_id(&v.id, "X", &mut used),
            kind: v.kind,
            quantity: v.quantity.clamp(1, 500) as u32,
            description: v.description.trim().to_string(),
            throat_cm: v.throat_cm.filter(|x| x.is_finite() && *x > 0.0),
            area_m2: v.area_m2.filter(|x| x.is_finite() && *x > 0.0),
            flow_m3h: None,
            wall: None,
            spots: vec![],
            diameter_cm: None,
            on_roof: false,
            roof_spots: vec![],
            confidence: confidence(v.confidence),
            photos: only_real(&v.photos),
            origin: DataOrigin::Ai,
        });
    }

    // Orientation: from the heading the phone recorded when photographing facade A.
    let heading = photos.iter().find(|p| p.shot == SHOT_FACADE_A).and_then(|p| p.gps.as_ref()).and_then(|g| g.heading_deg);
    match (previous, heading) {
        (Some(prev), _) => m.envelope.wall_a_azimuth_deg = prev.envelope.wall_a_azimuth_deg,
        (None, Some(h)) => m.envelope.wall_a_azimuth_deg = (h + 180.0).rem_euclid(360.0).round(),
        (None, None) => questions.push(Draft::core(Message::new(keys::RECON_QUESTION_FACADE_BEARING), true)),
    }

    // What the advisor added by hand survives a new run.
    if let Some(prev) = previous {
        for o in prev.openings.iter().filter(|o| o.origin == DataOrigin::Advisor) {
            let mut o = o.clone();
            o.id = unique_id(&o.id, "V", &mut used);
            m.openings.push(o);
        }
        for h in prev.heat_sources.iter().filter(|h| h.origin == DataOrigin::Advisor) {
            let mut h = h.clone();
            h.id = unique_id(&h.id, "H", &mut used);
            m.heat_sources.push(h);
        }
        for v in prev.existing_ventilation.iter().filter(|v| v.origin == DataOrigin::Advisor) {
            let mut v = v.clone();
            v.id = unique_id(&v.id, "X", &mut used);
            m.existing_ventilation.push(v);
        }
    }

    let mut seen = std::collections::HashSet::new();
    m.questions = questions
        .into_iter()
        .filter(|q| seen.insert(q.identity()))
        .enumerate()
        .map(|(i, q)| Question { id: format!("Q{}", i + 1), text: q.text, critical: q.critical, answer: String::new(), resolved: false, message: q.message, internal: false })
        .collect();
    Ok((m, ai.summary.trim().to_string()))
}

// ---------------------------------------------------------------------------
// Cost estimate and execution.
// ---------------------------------------------------------------------------

/// Expected output per call, reasoning included (it is billed as output).
const PHOTO_OUTPUT: u64 = 1_500;
const FUSION_OUTPUT: u64 = 12_000;
const PHOTO_TEXT: u64 = 1_400;
const FUSION_TEXT: u64 = 3_000;
const ANALYSIS_PER_PHOTO: u64 = 500;

/// Model and prompt version an analysis was made with.
pub fn analysis_signature(model: &str) -> String {
    format!("{model}/{PROMPT_VERSION}")
}

fn needs_analysis(p: &PhotoRecord, model: &str) -> bool {
    p.analysis.is_none() || p.analysis_signature.as_deref() != Some(analysis_signature(model).as_str())
}

pub fn estimate(photos: &[PhotoRecord], model: &str, spent_usd: f64, budget_usd: f64) -> Estimate {
    let included: Vec<&PhotoRecord> = photos.iter().filter(|p| p.included).collect();
    let new: Vec<&&PhotoRecord> = included.iter().filter(|p| needs_analysis(p, model)).collect();
    let photo_input: u64 = new.iter().map(|p| p.tokens as u64 + PHOTO_TEXT).sum();
    let fusion_input: u64 = included.iter().map(|p| p.tokens as u64 + ANALYSIS_PER_PHOTO).sum::<u64>() + FUSION_TEXT;
    let input_tokens = photo_input + fusion_input;
    let output_tokens = new.len() as u64 * PHOTO_OUTPUT + FUSION_OUTPUT;
    let cost = cost_usd(model, input_tokens, output_tokens);
    Estimate {
        model: model.to_string(),
        photos: included.len() as u32,
        photos_to_analyze: new.len() as u32,
        input_tokens,
        output_tokens,
        cost_usd: cost,
        spent_usd,
        budget_usd,
        exceeds_budget: spent_usd + cost > budget_usd + 1e-9,
    }
}

/// What the reconstruction tells the rest of the application as it goes.
pub trait ProgressSink: Sync {
    /// `last_photo` is the label of the photo just analysed; empty outside the analysis.
    fn progress(&self, stage: JobStage, done: u32, total: u32, last_photo: &str);
    /// Called as soon as each photo finishes, to store the analysis already paid for.
    fn photo_analyzed(&self, photo: &PhotoRecord);
    fn usage(&self, usage: &ApiUsage);
}

fn verify(r: &AiResponse) -> AppResult<()> {
    match r.stop_reason.as_str() {
        "refusal" => Err(AppError::ai(keys::ERROR_AI_REFUSED)),
        "max_tokens" => Err(AppError::ai(keys::ERROR_AI_TRUNCATED)),
        _ => Ok(()),
    }
}

/// `note` is the photo label or the number of photos; `fallback` is appended
/// when the fallback model answered, because the cost is then approximate.
fn record(sink: &dyn ProgressSink, project_id: &str, model: &str, stage: UsageStage, r: &AiResponse, note: &str) {
    let mut note = note.to_string();
    if r.fallback {
        note = format!("{note} fallback").trim().to_string();
    }
    sink.usage(&ApiUsage {
        id: 0,
        project_id: project_id.to_string(),
        date: crate::clock::now(),
        model: model.to_string(),
        stage,
        input_tokens: r.input_tokens,
        output_tokens: r.output_tokens,
        cost_usd: cost_usd(model, r.input_tokens, r.output_tokens),
        request_id: r.request_id.clone(),
        note,
    });
}

pub struct ReconInput<'a> {
    pub project: &'a Project,
    pub photos: &'a [PhotoRecord],
    /// Folder that holds the photo files.
    pub photos_dir: &'a Path,
    /// AI model id.
    pub model: &'a str,
    /// Language Claude writes free text in.
    pub locale: Locale,
    /// Current model, whose advisor-made elements and orientation are kept.
    pub previous: Option<&'a BuildingModel>,
}

/// Runs the whole reconstruction and returns the model and the AI's summary.
pub fn reconstruct(input: &ReconInput, gateway: &dyn AiGateway, sink: &dyn ProgressSink) -> AppResult<(BuildingModel, String)> {
    let (project, model, dir, locale) = (input.project, input.model, input.photos_dir, input.locale);
    ai_model(model)?;
    if !project.measurements.complete() {
        return Err(AppError::validation(keys::ERROR_RECON_MEASUREMENTS_MISSING));
    }
    let mut included: Vec<PhotoRecord> = input.photos.iter().filter(|p| p.included).cloned().collect();
    if included.is_empty() {
        return Err(AppError::validation(keys::ERROR_RECON_NO_PHOTOS));
    }

    // Pass 1: analysis per photo, only of those that lack it with this model.
    let pending: Vec<usize> = included.iter().enumerate().filter(|(_, p)| needs_analysis(p, model)).map(|(i, _)| i).collect();
    let total = pending.len() as u32;
    sink.progress(JobStage::Analysis, 0, total, "");
    let next = AtomicUsize::new(0);
    let done = AtomicUsize::new(0);
    let results: std::sync::Mutex<Vec<(usize, AppResult<Value>)>> = std::sync::Mutex::new(vec![]);
    std::thread::scope(|s| {
        for _ in 0..ANALYSIS_THREADS.min(pending.len()) {
            s.spawn(|| loop {
                let n = next.fetch_add(1, Ordering::SeqCst);
                let Some(&i) = pending.get(n) else { break };
                let photo = &included[i];
                let r = photo_body(model, project, photo, dir, locale).and_then(|b| gateway.send(&b)).and_then(|r| {
                    record(sink, &project.id, model, UsageStage::PhotoAnalysis, &r, &photo.label);
                    verify(&r)?;
                    serde_json::from_str::<Value>(&r.text).map_err(|e| AppError::ai(keys::ERROR_AI_PHOTO_ANALYSIS_FORMAT).with("photo", photo.label.as_str()).with("detail", e.to_string()))
                });
                let finished = done.fetch_add(1, Ordering::SeqCst) as u32 + 1;
                sink.progress(JobStage::Analysis, finished, total, &photo.label);
                results.lock().unwrap().push((i, r));
            });
        }
    });
    let mut first_error = None;
    for (i, r) in results.into_inner().unwrap() {
        match r {
            Ok(v) => {
                included[i].analysis = Some(v);
                included[i].analysis_signature = Some(analysis_signature(model));
                sink.photo_analyzed(&included[i]);
            }
            Err(e) => first_error = first_error.or(Some(e)),
        }
    }
    if let Some(e) = first_error {
        // What was analysed is already stored: a retry only pays for what is missing.
        return Err(e);
    }

    // Pass 2: fusion.
    sink.progress(JobStage::Fusion, 0, 1, "");
    let r = gateway.send(&fusion_body(model, project, &included, dir, locale)?)?;
    record(sink, &project.id, model, UsageStage::Fusion, &r, &included.len().to_string());
    verify(&r)?;
    sink.progress(JobStage::Validation, 1, 1, "");
    convert(&r.text, project, &included, input.previous)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::adapters::simulated_ai::{SimulatedAi, ANALYSIS, FUSION};
    use crate::domain::building::tests::opening;
    use crate::domain::message::ErrorCode;
    use crate::domain::photo::Gps;
    use crate::domain::project::tests::test_project;
    use crate::services::photo_import::tests::two_photos;
    use std::sync::Mutex;

    const MODEL: &str = "claude-opus-5-5";

    /// Sink that keeps everything it is told, to assert on it afterwards.
    #[derive(Default)]
    pub struct MemorySink {
        pub usages: Mutex<Vec<ApiUsage>>,
        pub photos: Mutex<Vec<PhotoRecord>>,
        /// One `"<stage> <done>/<total> <last photo>"` entry per progress call.
        pub steps: Mutex<Vec<String>>,
    }

    impl ProgressSink for MemorySink {
        fn progress(&self, stage: JobStage, done: u32, total: u32, last_photo: &str) {
            let stage = serde_json::to_value(stage).ok().and_then(|v| v.as_str().map(str::to_string)).unwrap_or_default();
            self.steps.lock().unwrap().push(format!("{stage} {done}/{total} {last_photo}").trim().to_string());
        }
        fn photo_analyzed(&self, photo: &PhotoRecord) {
            self.photos.lock().unwrap().push(photo.clone());
        }
        fn usage(&self, usage: &ApiUsage) {
            self.usages.lock().unwrap().push(usage.clone());
        }
    }

    fn run(project: &Project, photos: &[PhotoRecord], dir: &Path, previous: Option<&BuildingModel>, gateway: &dyn AiGateway, sink: &MemorySink) -> AppResult<(BuildingModel, String)> {
        reconstruct(&ReconInput { project, photos, photos_dir: dir, model: MODEL, locale: Locale::En, previous }, gateway, sink)
    }

    fn has_question(m: &BuildingModel, key: &str) -> bool {
        m.questions.iter().any(|q| q.message.as_ref().is_some_and(|msg| msg.key == key))
    }

    #[test]
    fn the_body_follows_the_api_contract() {
        let dir = tempfile::tempdir().unwrap();
        let photos = two_photos(dir.path());
        let b = fusion_body(MODEL, &test_project(), &photos, &dir.path().join("photos"), Locale::En).unwrap();
        assert_eq!(b["model"], "claude-opus-5-5");
        assert_eq!(b["stream"], true);
        assert_eq!(b["fallbacks"], "default");
        assert_eq!(b["output_config"]["format"]["type"], "json_schema");
        assert_eq!(b["output_config"]["effort"], "high");
        assert_eq!(b["max_tokens"], 32000);
        // No parameters that version 2026-10-21 of the API rejects.
        for forbidden in ["temperature", "top_p", "top_k", "thinking"] {
            assert!(b.get(forbidden).is_none(), "{forbidden}");
        }
        let content = b["messages"][0]["content"].as_array().unwrap();
        assert_eq!(content.iter().filter(|c| c["type"] == "image").count(), 2);
        assert_eq!(content[1]["source"]["media_type"], "image/jpeg");
        assert!(content.last().unwrap()["text"].as_str().unwrap().contains("30.00 m"));
        assert_eq!(content[0]["text"], "Photo F01 · shot: facade_A");

        let p = photo_body(MODEL, &test_project(), &photos[0], &dir.path().join("photos"), Locale::En).unwrap();
        assert_eq!((&p["max_tokens"], &p["output_config"]["effort"], &p["stream"], &p["fallbacks"]), (&json!(8000), &json!("medium"), &json!(true), &json!("default")));
        assert_eq!(p["output_config"]["format"]["schema"], photo_schema());
        let content = p["messages"][0]["content"].as_array().unwrap();
        assert_eq!(content[0]["type"], "image");
        assert!(content[1]["text"].as_str().unwrap().starts_with("Photo F01 · capture-guide shot: facade_A.\nBuilding use: warehouse."));
        // Exactly the top-level fields of the wire format, nothing more.
        let mut fields: Vec<&String> = p.as_object().unwrap().keys().collect();
        fields.sort();
        assert_eq!(fields, ["fallbacks", "max_tokens", "messages", "model", "output_config", "stream", "system"]);
    }

    #[test]
    fn the_system_prompt_asks_for_the_users_language() {
        let dir = tempfile::tempdir().unwrap();
        let photos = two_photos(dir.path());
        let folder = dir.path().join("photos");
        let system = |locale| fusion_body(MODEL, &test_project(), &photos, &folder, locale).unwrap()["system"].as_str().unwrap().to_string();
        let (en, es) = (system(Locale::En), system(Locale::Es));
        assert!(en.contains("free text (questions, notes, summaries and descriptions) in English") && !en.contains("in Spanish"));
        assert!(es.contains("free text (questions, notes, summaries and descriptions) in Spanish") && !es.contains("in English"));
        // Only the language rule differs; the task follows the common rules.
        assert_eq!(en.replace("in English", "in Spanish"), es);
        assert!(en.starts_with(SYSTEM_COMMON) && en.ends_with(SYSTEM_FUSION));
        let photo = photo_body(MODEL, &test_project(), &photos[0], &folder, Locale::Es).unwrap();
        let photo_system = photo["system"].as_str().unwrap();
        assert!(photo_system.contains("in Spanish") && photo_system.ends_with(SYSTEM_PHOTO));
    }

    fn check_schema(s: &Value, path: &str) {
        if let Some(o) = s.as_object() {
            if o.get("type").is_some_and(|t| t == "object") {
                assert_eq!(o["additionalProperties"], false, "{path}");
                let props: Vec<&String> = o["properties"].as_object().unwrap().keys().collect();
                let req: Vec<&str> = o["required"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
                assert_eq!(props.len(), req.len(), "{path}");
            }
            for word in ["minimum", "maximum", "minLength", "maxLength", "multipleOf", "minItems", "maxItems"] {
                assert!(!o.contains_key(word), "{path}: {word} is not supported in structured outputs");
            }
            for (k, v) in o {
                check_schema(v, &format!("{path}/{k}"));
            }
        } else if let Some(a) = s.as_array() {
            for v in a {
                check_schema(v, path);
            }
        }
    }

    #[test]
    fn schemas_meet_the_structured_output_restrictions() {
        check_schema(&photo_schema(), "photo");
        check_schema(&fusion_schema(), "fusion");
        // The recorded answers are valid against the internal structures.
        serde_json::from_str::<AiFusion>(FUSION).unwrap();
        // And they carry exactly the fields their schema requires.
        fn conforms(value: &Value, schema: &Value, path: &str) {
            if let (Some(obj), Some(props)) = (value.as_object(), schema.get("properties").and_then(Value::as_object)) {
                let (mut have, mut want): (Vec<&String>, Vec<&String>) = (obj.keys().collect(), props.keys().collect());
                have.sort();
                want.sort();
                assert_eq!(have, want, "{path}");
                for (k, v) in obj {
                    conforms(v, &props[k], &format!("{path}/{k}"));
                }
            } else if let (Some(items), Some(item_schema)) = (value.as_array(), schema.get("items")) {
                for v in items {
                    conforms(v, item_schema, path);
                }
            }
        }
        conforms(&serde_json::from_str(ANALYSIS).unwrap(), &photo_schema(), "analysis");
        conforms(&serde_json::from_str(FUSION).unwrap(), &fusion_schema(), "fusion");
    }

    #[test]
    fn the_fusion_schema_has_no_unions_and_minus_one_means_unknown() {
        // The API rejected the fusion schema with nullable unions: "The
        // compiled grammar is too large". The union-free one compiles.
        fn unions(v: &Value) -> usize {
            match v {
                Value::Object(o) => usize::from(o.contains_key("anyOf")) + o.values().map(unions).sum::<usize>(),
                Value::Array(a) => a.iter().map(unions).sum(),
                _ => 0,
            }
        }
        assert_eq!(unions(&fusion_schema()), 0);
        assert!(SYSTEM_FUSION.contains("-1"));
        let mut v: Value = serde_json::from_str(FUSION).unwrap();
        let o = &mut v["openings"][0];
        o["positionM"] = json!(-1);
        o["widthM"] = json!(-1.0);
        o["heightM"] = Value::Null;
        o["sillHeightM"] = json!(0.0);
        let ai: AiFusion = serde_json::from_value(v).unwrap();
        let o = &ai.openings[0];
        // -1 and an older null are unknown; 0 is a real value (a gate at floor level).
        assert_eq!((o.position_m, o.width_m, o.height_m, o.sill_height_m), (None, None, None, Some(0.0)));
    }

    #[test]
    fn the_fusion_schema_mirrors_the_model_field_names() {
        let schema = fusion_schema();
        let props = |path: &[&str]| -> Vec<String> {
            let mut s = &schema;
            for p in path {
                s = &s["properties"][*p];
                if s.get("items").is_some() {
                    s = &s["items"];
                }
            }
            s["properties"].as_object().unwrap().keys().cloned().collect()
        };
        let mut m = BuildingModel::base(UseType::Warehouse, 30.0, 20.0, 6.0);
        m.openings.push(opening("V1", OpeningKind::Window, WallId::A, 5.0, 1.0, 1.0, 1.0, 0.5));
        m.heat_sources.push(HeatSource { origin: DataOrigin::Ai, ..HeatSource::new("H1", "", None) });
        m.existing_ventilation.push(ExistingVentilation {
            id: "X1".into(), kind: ExistingVentKind::WindTurbine, quantity: 1, description: String::new(), throat_cm: None, area_m2: None, flow_m3h: None, wall: None, spots: vec![], diameter_cm: None, on_roof: false, roof_spots: vec![], confidence: 1.0,
            photos: vec![], origin: DataOrigin::Ai,
        });
        let model = serde_json::to_value(&m).unwrap();
        // Every schema field is the field of the same name in the model's JSON,
        // except the few that only exist in the conversation with the AI.
        let only_ai = ["hasGrilles", "photographed", "wall"];
        for (schema_path, model_part) in [
            (vec!["envelope"], &model["envelope"]),
            (vec!["roof"], &model["roof"]),
            (vec!["roof", "ceiling"], &model["roof"]["ceiling"]),
            (vec!["walls"], &model["walls"]["A"]),
            (vec!["openings"], &model["openings"][0]),
            (vec!["heatSources"], &model["heatSources"][0]),
            (vec!["existingVentilation"], &model["existingVentilation"][0]),
        ] {
            for field in props(&schema_path) {
                assert!(model_part.get(&field).is_some() || only_ai.contains(&field.as_str()), "{schema_path:?}: {field} is not a field of the model");
            }
        }
        for top in ["envelope", "roof", "walls", "openings", "heatSources", "existingVentilation", "questions"] {
            assert!(model.get(top).is_some() && schema["properties"].get(top).is_some(), "{top}");
        }
        assert_eq!(props(&["questions"]), ["critical", "text"]);
        // The pending fields are named after the schema fields the AI may leave unknown (-1).
        for field in [PendingField::PositionM, PendingField::WidthM, PendingField::HeightM, PendingField::SillHeightM, PendingField::OpenableFraction] {
            let name = serde_json::to_value(field).unwrap();
            assert_eq!(schema["properties"]["openings"]["items"]["properties"][name.as_str().unwrap()], unknown_number());
        }
        // Enumerated values are the ones the domain deserializes.
        let values = |v: &Value| v["enum"].as_array().unwrap().clone();
        let roof = &schema["properties"]["roof"]["properties"];
        for v in values(&roof["shape"]) {
            serde_json::from_value::<RoofShape>(v).unwrap();
        }
        for v in values(&roof["ridgeAxis"]) {
            serde_json::from_value::<RidgeAxis>(v).unwrap();
        }
        for v in values(&roof["material"]) {
            serde_json::from_value::<RoofMaterial>(v).unwrap();
        }
        for v in values(&roof["tone"]) {
            serde_json::from_value::<ColorTone>(v).unwrap();
        }
        for v in values(&schema["properties"]["walls"]["items"]["properties"]["material"]) {
            serde_json::from_value::<WallMaterial>(v).unwrap();
        }
        for v in values(&schema["properties"]["walls"]["items"]["properties"]["wall"]) {
            serde_json::from_value::<WallId>(v).unwrap();
        }
        for v in values(&schema["properties"]["openings"]["items"]["properties"]["kind"]) {
            serde_json::from_value::<OpeningKind>(v).unwrap();
        }
        for v in values(&schema["properties"]["existingVentilation"]["items"]["properties"]["kind"]) {
            serde_json::from_value::<ExistingVentKind>(v).unwrap();
        }
        // The photo analysis keeps the three fields the photo view reads.
        for field in ["view", "description", "usefulness"] {
            assert!(photo_schema()["properties"].get(field).is_some(), "{field}");
        }
    }

    #[test]
    fn reconstructs_records_usage_and_does_not_repeat_analyses() {
        let dir = tempfile::tempdir().unwrap();
        let photos = two_photos(dir.path());
        let folder = dir.path().join("photos");
        let (g, s) = (SimulatedAi::default(), MemorySink::default());
        let (m, summary) = run(&test_project(), &photos, &folder, None, &g, &s).unwrap();
        assert_eq!(summary, "Gable-roof warehouse with a front gate.");
        assert_eq!(g.calls.lock().unwrap().iter().filter(|c| *c == "photo").count(), 2);
        assert_eq!(s.usages.lock().unwrap().len(), 3);
        let total: f64 = s.usages.lock().unwrap().iter().map(|u| u.cost_usd).sum();
        assert!((total - cost_usd("claude-opus-5-5", 17_000, 4_200)).abs() < 1e-9);
        assert_eq!(s.photos.lock().unwrap().len(), 2);

        // The advisor's measurements rule; the ridge comes from the AI.
        assert_eq!((m.envelope.length_m, m.envelope.width_m, m.envelope.eave_height_m, m.envelope.ridge_height_m), (30.0, 20.0, 6.0, 8.0));
        assert!(m.walls.b.party_wall);
        // The opening on the party wall is dropped and raises a critical question.
        assert_eq!(m.openings.len(), 3);
        assert!(m.questions.iter().any(|q| q.critical && q.message.as_ref().is_some_and(|msg| msg.key == keys::RECON_QUESTION_OPENING_ON_PARTY_WALL && msg.params["wall"] == "B" && msg.params["opening"] == "V9")));
        // Only photos that exist are cited.
        assert_eq!(m.openings[0].photos, vec!["F01".to_string()]);
        // Missing measurements: typical values with low confidence.
        let v1 = &m.openings[1];
        assert_eq!((v1.width_m, v1.position_m, v1.openable_fraction), (1.2, 15.0, 0.5));
        assert!(v1.confidence <= 0.4);
        // The note stays as the AI wrote it: the pending fields say what was assumed.
        assert_eq!(v1.note, "Partially visible.");
        assert_eq!(v1.pending_fields, vec![PendingField::PositionM, PendingField::WidthM, PendingField::OpenableFraction]);
        assert_eq!(serde_json::to_value(&v1.pending_fields).unwrap(), json!(["positionM", "widthM", "openableFraction"]));
        assert!(m.openings[0].pending_fields.is_empty());
        // Repeated id renamed and geometry trimmed to the wall.
        let v2 = &m.openings[2];
        assert_ne!(v2.id, "V1");
        assert!(v2.position_m + v2.width_m / 2.0 <= 30.0 && v2.sill_height_m + v2.height_m <= 6.0 + 1e-9);
        // Wall D without a photo, unknown orientation and the AI's own question.
        assert!(m.questions.iter().any(|q| q.message.as_ref().is_some_and(|msg| msg.key == keys::RECON_QUESTION_WALL_NOT_PHOTOGRAPHED && msg.params["wall"] == "D")));
        assert!(has_question(&m, keys::RECON_QUESTION_FACADE_BEARING));
        assert!(m.questions.iter().any(|q| q.text.contains("gate") && q.message.is_none()));
        assert!(m.validate().iter().all(|f| !f.is_error() || f.element == "questions"), "{:?}", m.validate());

        // Second run with the stored analyses: only the fusion is paid for.
        let stored = s.photos.lock().unwrap().clone();
        let g2 = SimulatedAi::default();
        run(&test_project(), &stored, &folder, Some(&m), &g2, &MemorySink::default()).unwrap();
        assert_eq!(*g2.calls.lock().unwrap(), vec!["fusion".to_string()]);
        // With another model the analyses are redone.
        assert_eq!(estimate(&stored, "claude-sonnet-5-5", 0.0, 5.0).photos_to_analyze, 2);
        assert_eq!(estimate(&stored, "claude-opus-5-5", 0.0, 5.0).photos_to_analyze, 0);
        assert_eq!(stored[0].analysis_signature.as_deref(), Some("claude-opus-5-5/p2"));
    }

    #[test]
    fn if_fusion_fails_the_analyses_stay_saved() {
        let dir = tempfile::tempdir().unwrap();
        let photos = two_photos(dir.path());
        let g = SimulatedAi { fail_fusion: true, ..Default::default() };
        let s = MemorySink::default();
        let e = run(&test_project(), &photos, &dir.path().join("photos"), None, &g, &s).unwrap_err();
        assert_eq!(e.code, ErrorCode::Network);
        assert_eq!(s.photos.lock().unwrap().len(), 2);
        assert_eq!(s.usages.lock().unwrap().len(), 2);
    }

    #[test]
    fn the_estimate_respects_the_budget() {
        let dir = tempfile::tempdir().unwrap();
        let photos = two_photos(dir.path());
        let e = estimate(&photos, "claude-opus-5-5", 0.0, 5.0);
        assert_eq!((e.photos, e.photos_to_analyze), (2, 2));
        assert!(e.cost_usd > 0.2 && e.cost_usd < 1.0, "{}", e.cost_usd);
        assert!(!e.exceeds_budget);
        assert!(estimate(&photos, "claude-opus-5-5", 4.9, 5.0).exceeds_budget);
        // Two analyses plus the fusion: tokens of each 1200 × 900 photo counted in both passes.
        let tokens = photos[0].tokens as u64;
        assert_eq!(e.input_tokens, 2 * (tokens + 1_400) + 2 * (tokens + 500) + 3_000);
        assert_eq!(e.output_tokens, 2 * 1_500 + 12_000);
        assert_eq!((e.spent_usd, e.budget_usd, e.model.as_str()), (0.0, 5.0, "claude-opus-5-5"));
    }

    #[test]
    fn keeps_what_the_advisor_added() {
        let dir = tempfile::tempdir().unwrap();
        let photos = two_photos(dir.path());
        let p = test_project();
        let (mut previous, _) = convert(FUSION, &p, &photos, None).unwrap();
        previous.envelope.wall_a_azimuth_deg = 135.0;
        let mut manual = opening("V1", OpeningKind::Window, WallId::D, 5.0, 1.0, 1.0, 1.0, 1.0);
        manual.note = "manual".into();
        previous.openings.push(manual);
        let (new, _) = convert(FUSION, &p, &photos, Some(&previous)).unwrap();
        assert_eq!(new.envelope.wall_a_azimuth_deg, 135.0);
        assert!(!has_question(&new, keys::RECON_QUESTION_FACADE_BEARING));
        let manual = new.openings.iter().find(|o| o.note == "manual").unwrap();
        assert_eq!(manual.wall, WallId::D);
        assert_eq!(new.openings.iter().filter(|o| o.id == manual.id).count(), 1);
    }

    #[test]
    fn questions_the_core_raises_carry_message_keys() {
        let dir = tempfile::tempdir().unwrap();
        let mut photos = two_photos(dir.path());
        // A ceiling with grilles and no height, an unknown ridge and the same AI question twice.
        let mut answer: Value = serde_json::from_str(FUSION).unwrap();
        answer["envelope"]["ridgeHeightM"] = Value::Null;
        answer["roof"]["ceiling"] = json!({"exists": true, "heightM": null, "hasGrilles": true});
        answer["questions"] = json!([{"text": " Is the oven on all day? ", "critical": false}, {"text": "Is the oven on all day?", "critical": true}, {"text": "  ", "critical": true}]);
        let (m, _) = convert(&answer.to_string(), &test_project(), &photos, None).unwrap();

        let of = |key: &str| m.questions.iter().find(|q| q.message.as_ref().is_some_and(|msg| msg.key == key)).unwrap_or_else(|| panic!("{key}"));
        assert!(!of(keys::RECON_QUESTION_RIDGE_HEIGHT_UNKNOWN).critical);
        assert!(of(keys::RECON_QUESTION_CEILING_HEIGHT_UNKNOWN).critical);
        assert!(of(keys::RECON_QUESTION_CEILING_GRILLE_AREA).critical);
        assert!(of(keys::RECON_QUESTION_FACADE_BEARING).critical);
        let confirm = of(keys::RECON_QUESTION_CONFIRM_OPENING);
        assert!(!confirm.critical);
        assert_eq!(confirm.message.as_ref().unwrap().params, Message::new("").with("opening", "V1").with("wall", "C").params);
        // The assumed ridge keeps the 20 % starting pitch and lowers the roof's confidence.
        assert_eq!(m.envelope.ridge_height_m, 8.0);
        assert!(m.roof.confidence <= 0.4);
        assert_eq!((m.roof.ceiling.exists, m.roof.ceiling.height_m, m.roof.ceiling.connection), (true, 5.4, CeilingConnection::Grilles));
        // Core questions have no text; AI questions have no message. Ids are consecutive and nothing repeats.
        for (i, q) in m.questions.iter().enumerate() {
            assert_eq!(q.id, format!("Q{}", i + 1));
            assert!(q.text.is_empty() != q.message.is_none(), "{q:?}");
            assert!(!q.resolved && q.answer.is_empty());
        }
        let ai: Vec<&Question> = m.questions.iter().filter(|q| q.message.is_none()).collect();
        assert_eq!(ai.len(), 1);
        assert_eq!((ai[0].text.as_str(), ai[0].critical, ai[0].id.as_str()), ("Is the oven on all day?", false, "Q1"));
        assert_eq!(m.questions.iter().filter(|q| q.message.as_ref().is_some_and(|msg| msg.key == keys::RECON_QUESTION_WALL_NOT_PHOTOGRAPHED)).count(), 1);
        // Every key raised is declared, and the JSON carries `message` next to `text`.
        for q in m.questions.iter().filter_map(|q| q.message.as_ref()) {
            assert!(keys::ALL.contains(&q.key.as_str()), "{}", q.key);
        }
        let json = serde_json::to_value(&m.questions).unwrap();
        assert!(json[0]["message"].is_null());
        assert_eq!(json.as_array().unwrap().iter().filter(|q| q["message"]["key"] == "recon.question.facade_bearing" && q["text"] == "").count(), 1);

        // With the phone's heading on the facade A shot there is nothing to ask.
        photos[0].gps = Some(Gps { lat: 4.7, lon: -74.1, altitude_m: None, heading_deg: Some(20.0) });
        let (oriented, _) = convert(FUSION, &test_project(), &photos, None).unwrap();
        assert_eq!(oriented.envelope.wall_a_azimuth_deg, 200.0);
        assert!(!has_question(&oriented, keys::RECON_QUESTION_FACADE_BEARING));
    }

    /// Gateway that always answers with the fallback model, or with a fixed stop reason.
    struct Scripted {
        fallback: bool,
        stop_reason: &'static str,
        text: Option<&'static str>,
    }

    impl AiGateway for Scripted {
        fn send(&self, body: &Value) -> AppResult<AiResponse> {
            let is_photo = body["output_config"]["format"]["schema"]["properties"].get("view").is_some();
            Ok(AiResponse {
                text: self.text.unwrap_or(if is_photo { ANALYSIS } else { FUSION }).to_string(),
                input_tokens: 1_000,
                output_tokens: 100,
                stop_reason: self.stop_reason.to_string(),
                request_id: "req_scripted".into(),
                fallback: self.fallback,
            })
        }
        fn test(&self, model: &str) -> AppResult<String> {
            Ok(model.to_string())
        }
    }

    #[test]
    fn usage_notes_and_progress_carry_no_display_text() {
        let dir = tempfile::tempdir().unwrap();
        let photos = two_photos(dir.path());
        let folder = dir.path().join("photos");
        let s = MemorySink::default();
        run(&test_project(), &photos, &folder, None, &SimulatedAi::default(), &s).unwrap();
        let usages = s.usages.lock().unwrap().clone();
        let mut notes: Vec<(UsageStage, &str)> = usages.iter().map(|u| (u.stage, u.note.as_str())).collect();
        notes.sort_by_key(|(stage, note)| (stage.as_str(), *note));
        assert_eq!(notes, vec![(UsageStage::Fusion, "2"), (UsageStage::PhotoAnalysis, "F01"), (UsageStage::PhotoAnalysis, "F02")]);
        assert!(usages.iter().all(|u| u.project_id == "p1" && u.model == MODEL && u.request_id == "req_simulated" && !u.date.is_empty()));
        // Progress: stage and counters, plus the label of the photo just analysed.
        let steps = s.steps.lock().unwrap().clone();
        assert_eq!(steps[0], "analysis 0/2");
        assert_eq!(&steps[steps.len() - 2..], ["fusion 0/1", "validation 1/1"]);
        let mut analysed: Vec<&str> = steps[1..steps.len() - 2].iter().map(String::as_str).collect();
        analysed.sort();
        assert!(analysed == ["analysis 1/2 F01", "analysis 2/2 F02"] || analysed == ["analysis 1/2 F02", "analysis 2/2 F01"], "{analysed:?}");

        // When the fallback model answers, the note says so with a plain marker.
        let s = MemorySink::default();
        run(&test_project(), &photos, &folder, None, &Scripted { fallback: true, stop_reason: "end_turn", text: None }, &s).unwrap();
        let mut notes: Vec<String> = s.usages.lock().unwrap().iter().map(|u| u.note.clone()).collect();
        notes.sort();
        assert_eq!(notes, ["2 fallback", "F01 fallback", "F02 fallback"]);
    }

    #[test]
    fn failures_are_structured_errors() {
        let dir = tempfile::tempdir().unwrap();
        let photos = two_photos(dir.path());
        let folder = dir.path().join("photos");
        let fail = |gateway: &dyn AiGateway| run(&test_project(), &photos, &folder, None, gateway, &MemorySink::default()).unwrap_err();
        let e = fail(&Scripted { fallback: false, stop_reason: "refusal", text: None });
        assert_eq!((e.code, e.key()), (ErrorCode::Ai, keys::ERROR_AI_REFUSED));
        let e = fail(&Scripted { fallback: false, stop_reason: "max_tokens", text: None });
        assert_eq!((e.code, e.key()), (ErrorCode::Ai, keys::ERROR_AI_TRUNCATED));
        let e = fail(&Scripted { fallback: false, stop_reason: "end_turn", text: Some("not json") });
        assert_eq!((e.code, e.key()), (ErrorCode::Ai, keys::ERROR_AI_PHOTO_ANALYSIS_FORMAT));
        assert!(e.message.params["photo"] == "F01" || e.message.params["photo"] == "F02");
        let e = convert("{\"envelope\":{}}", &test_project(), &photos, None).unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::Ai, keys::ERROR_AI_SCHEMA_MISMATCH));

        // Preconditions: a supported model, the three measurements, at least one included photo, the files on disk.
        let g = SimulatedAi::default();
        let s = MemorySink::default();
        let mut p = test_project();
        let e = reconstruct(&ReconInput { project: &p, photos: &photos, photos_dir: &folder, model: "gpt-9", locale: Locale::En, previous: None }, &g, &s).unwrap_err();
        assert_eq!(e.key(), keys::ERROR_AI_UNSUPPORTED_MODEL);
        p.measurements.eave_height_m = None;
        let e = run(&p, &photos, &folder, None, &g, &s).unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::ERROR_RECON_MEASUREMENTS_MISSING));
        assert_eq!(convert(FUSION, &p, &photos, None).unwrap_err().key(), keys::ERROR_RECON_MEASUREMENTS_MISSING);
        let mut excluded = photos.clone();
        excluded.iter_mut().for_each(|x| x.included = false);
        let e = run(&test_project(), &excluded, &folder, None, &g, &s).unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::ERROR_RECON_NO_PHOTOS));
        assert!(g.calls.lock().unwrap().is_empty(), "nothing is sent when a precondition fails");
        let e = run(&test_project(), &photos, &dir.path().join("elsewhere"), None, &g, &s).unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::Io, keys::ERROR_PHOTO_FILE_MISSING));
    }
}
