//! Photos: the stored record, what the UI sees of it, the capture guide and the
//! size limits of Claude's vision input.

use super::settings::PhotoResolution;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

/// Limits of the API's high-resolution tier (Claude 4.7 and later): longest
/// side and visual tokens per image. Each token is a 28 × 28 px patch.
pub const MAX_SIDE_HIGH: u32 = 2576;
pub const MAX_TOKENS_HIGH: u32 = 4784;
/// Reduced resolution that brings the cost down to about a third.
pub const MAX_SIDE_MEDIUM: u32 = 1568;
pub const MAX_TOKENS_MEDIUM: u32 = 1568;
pub const PATCH_PX: u32 = 28;
pub const MAX_PHOTOS: usize = 40;

/// One shot of the capture guide. Names and help texts live in the UI.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ShotDef {
    pub id: &'static str,
    pub required: bool,
    /// Accepts several photos (one per opening, one per heat source).
    pub multiple: bool,
}

/// Shot of the main facade: its GPS heading gives the building's orientation.
pub const SHOT_FACADE_A: &str = "facade_A";
/// Pictures of a thermal camera: a record of where the heat is, never sent to the AI.
pub const SHOT_THERMAL: &str = "thermal";

/// Minimum capture guide of a project.
pub fn shots() -> Vec<ShotDef> {
    let s = |id, required, multiple| ShotDef { id, required, multiple };
    vec![
        s("facade_A", true, false),
        s("facade_B", true, false),
        s("facade_C", true, false),
        s("facade_D", true, false),
        s("corner_AB", true, false),
        s("corner_BC", true, false),
        s("corner_CD", true, false),
        s("corner_DA", true, false),
        s("roof_inside", true, false),
        s("roof_outside", false, false),
        s("opening", false, true),
        s("heat_source", false, true),
        s(SHOT_THERMAL, false, true),
        s("other", false, true),
    ]
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PhotoIssue {
    None,
    Dark,
    Overexposed,
    Blurry,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PhotoQuality {
    pub sharpness: f64,
    pub brightness: f64,
    pub acceptable: bool,
    /// Why the photo was rejected.
    pub issue: PhotoIssue,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Gps {
    pub lat: f64,
    pub lon: f64,
    pub altitude_m: Option<f64>,
    /// Bearing the camera pointed at, if the phone recorded it.
    pub heading_deg: Option<f64>,
}

/// What a thermal picture shows: the point of the building and its reading.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ThermalPoint {
    pub place: String,
    pub temp_c: Option<f64>,
}

/// A photo as stored: what the UI sees plus the files on disk and the cached
/// per-photo analysis.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PhotoRecord {
    pub id: String,
    pub project_id: String,
    /// Short name the AI and the advisor use to refer to the photo.
    pub label: String,
    pub original_name: String,
    /// Files inside the project's photo folder: the copy sent to the API, the
    /// thumbnail and the untouched original.
    pub file: String,
    pub thumbnail: String,
    pub original: String,
    pub width: u32,
    pub height: u32,
    pub tokens: u32,
    pub hash: String,
    /// Capture-guide shot it belongs to; empty if unassigned.
    pub shot: String,
    pub quality: PhotoQuality,
    /// The advisor can include a rejected photo, or exclude an accepted one.
    pub included: bool,
    pub gps: Option<Gps>,
    pub captured_at: Option<String>,
    /// Only on pictures of a thermal camera.
    #[serde(default)]
    pub thermal: Option<ThermalPoint>,
    /// Per-photo analysis Claude returned; kept so it is not paid for twice.
    #[serde(default)]
    pub analysis: Option<Value>,
    /// Model and prompt version the analysis was made with.
    #[serde(default)]
    pub analysis_signature: Option<String>,
    pub created_at: String,
}

impl PhotoRecord {
    pub fn files(&self, dir: &Path) -> [PathBuf; 3] {
        [dir.join(&self.file), dir.join(&self.thumbnail), dir.join(&self.original)]
    }

    /// The photo as the UI sees it.
    pub fn view(&self) -> Photo {
        let text = |a: &Value, field: &str| a[field].as_str().unwrap_or("").to_string();
        Photo {
            id: self.id.clone(),
            project_id: self.project_id.clone(),
            label: self.label.clone(),
            original_name: self.original_name.clone(),
            width: self.width,
            height: self.height,
            tokens: self.tokens,
            shot: self.shot.clone(),
            quality: self.quality.clone(),
            included: self.included,
            gps: self.gps.clone(),
            captured_at: self.captured_at.clone(),
            thermal: self.thermal.clone(),
            analysis: self.analysis.as_ref().map(|a| PhotoAnalysisSummary { view: text(a, "view"), description: text(a, "description"), usefulness: text(a, "usefulness") }),
            created_at: self.created_at.clone(),
        }
    }
}

/// What the UI shows of a per-photo analysis.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PhotoAnalysisSummary {
    pub view: String,
    pub description: String,
    pub usefulness: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Photo {
    pub id: String,
    pub project_id: String,
    pub label: String,
    pub original_name: String,
    pub width: u32,
    pub height: u32,
    pub tokens: u32,
    pub shot: String,
    pub quality: PhotoQuality,
    pub included: bool,
    pub gps: Option<Gps>,
    pub captured_at: Option<String>,
    pub thermal: Option<ThermalPoint>,
    pub analysis: Option<PhotoAnalysisSummary>,
    pub created_at: String,
}

/// Visual tokens the API charges for an image of that size.
pub fn image_tokens(width: u32, height: u32) -> u32 {
    width.div_ceil(PATCH_PX) * height.div_ceil(PATCH_PX)
}

/// Largest size that fits both API limits keeping the aspect ratio. Reducing
/// only the longest side is not enough: a 4:3 photo 2,576 px wide exceeds
/// 4,784 tokens and the API would shrink it again.
pub fn fit_dimensions(width: u32, height: u32, max_side: u32, max_tokens: u32) -> (u32, u32) {
    let (w, h) = (width.max(1) as f64, height.max(1) as f64);
    let mut scale = (max_side as f64 / w.max(h)).min(1.0);
    let by_tokens = ((max_tokens * PATCH_PX * PATCH_PX) as f64 / (w * h)).sqrt();
    scale = scale.min(by_tokens);
    loop {
        let (a, b) = (((w * scale).floor() as u32).max(1), ((h * scale).floor() as u32).max(1));
        if image_tokens(a, b) <= max_tokens || scale < 0.01 {
            return (a, b);
        }
        scale *= 0.995;
    }
}

/// Longest side and token limit for a resolution setting.
pub fn limits(resolution: PhotoResolution) -> (u32, u32) {
    match resolution {
        PhotoResolution::Medium => (MAX_SIDE_MEDIUM, MAX_TOKENS_MEDIUM),
        PhotoResolution::High => (MAX_SIDE_HIGH, MAX_TOKENS_HIGH),
    }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ShotStatus {
    pub shot: String,
    pub required: bool,
    pub photos: usize,
    /// Marked "not applicable" by the advisor.
    pub skipped: bool,
    pub missing: bool,
}

/// Review of the capture guide: which required shots are missing.
pub fn review_guide(photos: &[PhotoRecord], skipped: &[String]) -> Vec<ShotStatus> {
    shots()
        .into_iter()
        .map(|s| {
            // Thermal pictures are never analysed, so being left out does not discount them.
            let count = photos.iter().filter(|p| p.shot == s.id && (p.included || s.id == SHOT_THERMAL)).count();
            let is_skipped = skipped.iter().any(|x| x == s.id);
            ShotStatus { shot: s.id.to_string(), required: s.required, photos: count, skipped: is_skipped, missing: s.required && count == 0 && !is_skipped }
        })
        .collect()
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A stored photo with no files behind it.
    pub fn test_photo(id: &str, label: &str, shot: &str) -> PhotoRecord {
        PhotoRecord {
            id: id.into(),
            project_id: "p1".into(),
            label: label.into(),
            original_name: format!("{id}.jpg"),
            file: format!("{id}.jpg"),
            thumbnail: format!("{id}_t.jpg"),
            original: format!("{id}_orig.jpg"),
            width: 1200,
            height: 900,
            tokens: image_tokens(1200, 900),
            hash: format!("hash-{id}"),
            shot: shot.into(),
            quality: PhotoQuality { sharpness: 120.0, brightness: 128.0, acceptable: true, issue: PhotoIssue::None },
            included: true,
            gps: None,
            captured_at: None,
            thermal: None,
            analysis: None,
            analysis_signature: None,
            created_at: String::new(),
        }
    }

    #[test]
    fn dimensions_within_both_limits() {
        // 12 MP 4:3 photo: the token limit rules, not the longest side.
        let (w, h) = fit_dimensions(4032, 3024, MAX_SIDE_HIGH, MAX_TOKENS_HIGH);
        assert!(w.max(h) <= MAX_SIDE_HIGH);
        assert!(image_tokens(w, h) <= MAX_TOKENS_HIGH);
        assert!(w < 2400 && w > 2150, "{w}x{h}");
        assert!((w as f64 / h as f64 - 4.0 / 3.0).abs() < 0.01);
        // Cases from the table in the vision documentation.
        assert_eq!(image_tokens(2000, 1500), 3888);
        assert_eq!(image_tokens(1000, 1000), 1296);
        assert_eq!(fit_dimensions(3840, 2160, MAX_SIDE_HIGH, MAX_TOKENS_HIGH), (2576, 1449));
        assert_eq!(image_tokens(2576, 1449), 4784);
        // Small photos are not enlarged.
        assert_eq!(fit_dimensions(800, 600, MAX_SIDE_HIGH, MAX_TOKENS_HIGH), (800, 600));
        let (w, h) = fit_dimensions(4032, 3024, MAX_SIDE_MEDIUM, MAX_TOKENS_MEDIUM);
        assert!(image_tokens(w, h) <= MAX_TOKENS_MEDIUM && w.max(h) <= 1568);
        assert_eq!(limits(PhotoResolution::Medium), (1568, 1568));
    }

    #[test]
    fn the_view_hides_storage_details_and_summarizes_the_analysis() {
        let mut p = test_photo("a", "F01", "facade_A");
        p.analysis = Some(serde_json::json!({"view": "exterior_facade", "description": "Facade with a gate.", "usefulness": "high", "elements": []}));
        p.analysis_signature = Some("claude-opus-5-5/p2".into());
        let v = serde_json::to_value(p.view()).unwrap();
        for hidden in ["file", "thumbnail", "original", "hash", "analysisSignature"] {
            assert!(v.get(hidden).is_none(), "{hidden}");
        }
        assert_eq!(v["projectId"], "p1");
        assert_eq!(v["originalName"], "a.jpg");
        assert_eq!(v["quality"]["issue"], "none");
        assert_eq!(v["analysis"], serde_json::json!({"view": "exterior_facade", "description": "Facade with a gate.", "usefulness": "high"}));
        assert!(v["capturedAt"].is_null() && v["gps"].is_null());
    }

    #[test]
    fn the_guide_lists_ids_only_and_flags_what_is_missing() {
        let ids: Vec<&str> = shots().iter().map(|s| s.id).collect();
        assert_eq!(ids, ["facade_A", "facade_B", "facade_C", "facade_D", "corner_AB", "corner_BC", "corner_CD", "corner_DA", "roof_inside", "roof_outside", "opening", "heat_source", "thermal", "other"]);
        assert_eq!(serde_json::to_value(&shots()[10]).unwrap(), serde_json::json!({"id": "opening", "required": false, "multiple": true}));
        let mut excluded = test_photo("b", "F02", "facade_B");
        excluded.included = false;
        let mut thermal = test_photo("c", "F03", SHOT_THERMAL);
        thermal.included = false;
        let status = review_guide(&[test_photo("a", "F01", "facade_A"), excluded, thermal], &["facade_C".to_string()]);
        let of = |id: &str| status.iter().find(|s| s.shot == id).unwrap().clone();
        assert!(!of("facade_A").missing && of("facade_A").photos == 1);
        assert!(of("facade_B").missing);
        assert!(!of("facade_C").missing && of("facade_C").skipped);
        assert!(!of("roof_outside").missing);
        assert_eq!(of("thermal").photos, 1);
        assert_eq!(status.iter().filter(|s| s.missing).count(), 7);
    }
}
