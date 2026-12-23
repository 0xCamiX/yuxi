//! Photo import: copy into the project, orientation fix, GPS reading, reduction
//! to the size Claude accepts, and a sharpness and exposure check before any
//! credit is spent.

use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::photo::{fit_dimensions, image_tokens, limits, Gps, PhotoIssue, PhotoQuality, PhotoRecord};
use crate::domain::settings::PhotoResolution;
use image::{imageops::FilterType, DynamicImage, GenericImageView};
use sha2::{Digest, Sha256};
use std::path::Path;

/// Variance of the Laplacian below which the photo counts as blurry, measured
/// on the image reduced to 512 px.
const SHARPNESS_THRESHOLD: f64 = 30.0;
const MIN_BRIGHTNESS: f64 = 35.0;
const MAX_BRIGHTNESS: f64 = 235.0;

/// Sharpness (variance of the Laplacian) and mean brightness on a reduced version.
pub fn assess_quality(img: &DynamicImage) -> PhotoQuality {
    let gray = img.resize(512, 512, FilterType::Triangle).to_luma8();
    let (w, h) = gray.dimensions();
    let px = |x: u32, y: u32| gray.get_pixel(x, y).0[0] as f64;
    let mut brightness = 0.0;
    for p in gray.pixels() {
        brightness += p.0[0] as f64;
    }
    brightness /= (w * h).max(1) as f64;
    let (mut sum, mut sum2, mut n) = (0.0, 0.0, 0.0);
    if w > 2 && h > 2 {
        for y in 1..h - 1 {
            for x in 1..w - 1 {
                let l = px(x - 1, y) + px(x + 1, y) + px(x, y - 1) + px(x, y + 1) - 4.0 * px(x, y);
                sum += l;
                sum2 += l * l;
                n += 1.0;
            }
        }
    }
    let sharpness = if n > 0.0 { sum2 / n - (sum / n).powi(2) } else { 0.0 };
    let issue = if brightness < MIN_BRIGHTNESS {
        PhotoIssue::Dark
    } else if brightness > MAX_BRIGHTNESS {
        PhotoIssue::Overexposed
    } else if sharpness < SHARPNESS_THRESHOLD {
        PhotoIssue::Blurry
    } else {
        PhotoIssue::None
    };
    PhotoQuality { sharpness: (sharpness * 10.0).round() / 10.0, brightness: brightness.round(), acceptable: issue == PhotoIssue::None, issue }
}

struct ExifData {
    orientation: u32,
    gps: Option<Gps>,
    captured_at: Option<String>,
}

fn read_exif(bytes: &[u8]) -> ExifData {
    let mut data = ExifData { orientation: 1, gps: None, captured_at: None };
    let mut cursor = std::io::Cursor::new(bytes);
    let Ok(e) = exif::Reader::new().read_from_container(&mut cursor) else {
        return data;
    };
    let primary = exif::In::PRIMARY;
    if let Some(f) = e.get_field(exif::Tag::Orientation, primary) {
        data.orientation = f.value.get_uint(0).unwrap_or(1);
    }
    if let Some(f) = e.get_field(exif::Tag::DateTimeOriginal, primary) {
        data.captured_at = Some(f.display_value().to_string());
    }
    let degrees = |tag| -> Option<f64> {
        match &e.get_field(tag, primary)?.value {
            exif::Value::Rational(v) if v.len() >= 3 => Some(v[0].to_f64() + v[1].to_f64() / 60.0 + v[2].to_f64() / 3600.0),
            _ => None,
        }
    };
    let rational = |tag| -> Option<f64> {
        match &e.get_field(tag, primary)?.value {
            exif::Value::Rational(v) if !v.is_empty() => Some(v[0].to_f64()),
            _ => None,
        }
    };
    let letter = |tag| -> Option<String> { Some(e.get_field(tag, primary)?.display_value().to_string()) };
    if let (Some(lat), Some(lon)) = (degrees(exif::Tag::GPSLatitude), degrees(exif::Tag::GPSLongitude)) {
        let south = letter(exif::Tag::GPSLatitudeRef).is_some_and(|s| s.contains('S'));
        let west = letter(exif::Tag::GPSLongitudeRef).is_some_and(|s| s.contains('W'));
        let (lat, lon) = (if south { -lat } else { lat }, if west { -lon } else { lon });
        if lat.is_finite() && lon.is_finite() && (lat.abs() > 1e-6 || lon.abs() > 1e-6) {
            data.gps = Some(Gps {
                lat,
                lon,
                altitude_m: rational(exif::Tag::GPSAltitude).filter(|a| a.is_finite()),
                heading_deg: rational(exif::Tag::GPSImgDirection).filter(|r| r.is_finite()).map(|r| r.rem_euclid(360.0)),
            });
        }
    }
    data
}

fn orient(img: DynamicImage, orientation: u32) -> DynamicImage {
    match orientation {
        2 => img.fliph(),
        3 => img.rotate180(),
        4 => img.flipv(),
        5 => img.rotate90().fliph(),
        6 => img.rotate90(),
        7 => img.rotate270().fliph(),
        8 => img.rotate270(),
        _ => img,
    }
}

fn is_heic(path: &Path, bytes: &[u8]) -> bool {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let brand = bytes.len() > 12 && &bytes[4..8] == b"ftyp" && matches!(&bytes[8..12], b"heic" | b"heix" | b"hevc" | b"mif1" | b"msf1" | b"heim" | b"heis");
    ext == "heic" || ext == "heif" || brand
}

/// Converts an iPhone HEIC photo to JPEG. On macOS it uses `sips`, which ships
/// with the system; Windows has no built-in decoder.
fn convert_heic(path: &Path) -> AppResult<Vec<u8>> {
    if !cfg!(target_os = "macos") {
        return Err(AppError::validation(keys::ERROR_PHOTO_HEIC_MACOS_ONLY));
    }
    let output = std::env::temp_dir().join(format!("yuxi-{}.jpg", uuid::Uuid::new_v4()));
    let status = std::process::Command::new("/usr/bin/sips")
        .args(["-s", "format", "jpeg", "-s", "formatOptions", "92"])
        .arg(path)
        .arg("--out")
        .arg(&output)
        .output()
        .map_err(|_| AppError::io(keys::ERROR_PHOTO_HEIC_CONVERSION_FAILED))?;
    let bytes = std::fs::read(&output);
    let _ = std::fs::remove_file(&output);
    match (status.status.success(), bytes) {
        (true, Ok(b)) if !b.is_empty() => Ok(b),
        _ => Err(AppError::io(keys::ERROR_PHOTO_HEIC_CONVERSION_FAILED)),
    }
}

fn save_jpeg(img: &DynamicImage, path: &Path, quality: u8) -> AppResult<()> {
    let file = std::fs::File::create(path)?;
    let mut writer = std::io::BufWriter::new(file);
    let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut writer, quality);
    img.to_rgb8().write_with_encoder(encoder).map_err(|e| AppError::io(keys::ERROR_PHOTO_SAVE_FAILED).with("detail", e.to_string()))
}

pub fn hash_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// Imports a photo into the project's `dest` folder. It does not touch the
/// database: it returns the record for the repository to save.
pub fn import(path: &Path, project_id: &str, dest: &Path, number: usize, resolution: PhotoResolution) -> AppResult<PhotoRecord> {
    let original_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("photo").to_string();
    let raw = std::fs::read(path).map_err(|e| AppError::io(keys::ERROR_PHOTO_UNREADABLE).with("file", original_name.as_str()).with("detail", e.to_string()))?;
    let hash = hash_hex(&raw);
    let bytes = if is_heic(path, &raw) { convert_heic(path)? } else { raw.clone() };
    let format = image::guess_format(&bytes).map_err(|_| AppError::validation(keys::ERROR_PHOTO_NOT_AN_IMAGE).with("file", original_name.as_str()))?;
    if !matches!(format, image::ImageFormat::Jpeg | image::ImageFormat::Png | image::ImageFormat::WebP) {
        return Err(AppError::validation(keys::ERROR_PHOTO_UNSUPPORTED_FORMAT).with("file", original_name.as_str()));
    }
    let exif = read_exif(&bytes);
    let img = image::load_from_memory_with_format(&bytes, format)
        .map_err(|e| AppError::validation(keys::ERROR_PHOTO_CORRUPT).with("file", original_name.as_str()).with("detail", e.to_string()))?;
    let img = orient(img, exif.orientation);
    let (w0, h0) = img.dimensions();
    if w0 < 200 || h0 < 200 {
        return Err(AppError::validation(keys::ERROR_PHOTO_TOO_SMALL).with("file", original_name.as_str()).with("width", w0).with("height", h0));
    }
    let (side, max_tokens) = limits(resolution);
    let (w, h) = fit_dimensions(w0, h0, side, max_tokens);
    let reduced = if (w, h) == (w0, h0) { img } else { img.resize_exact(w, h, FilterType::CatmullRom) };
    let quality = assess_quality(&reduced);

    std::fs::create_dir_all(dest)?;
    let id = uuid::Uuid::new_v4().simple().to_string();
    let file = format!("{id}.jpg");
    let thumbnail = format!("{id}_t.jpg");
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("bin").to_lowercase();
    let original = format!("{id}_orig.{ext}");
    save_jpeg(&reduced, &dest.join(&file), 88)?;
    save_jpeg(&reduced.resize(480, 480, FilterType::Triangle), &dest.join(&thumbnail), 78)?;
    std::fs::write(dest.join(&original), &raw)?;

    Ok(PhotoRecord {
        id,
        project_id: project_id.to_string(),
        label: format!("F{number:02}"),
        original_name,
        file,
        thumbnail,
        original,
        width: w,
        height: h,
        tokens: image_tokens(w, h),
        hash,
        shot: String::new(),
        included: quality.acceptable,
        quality,
        gps: exif.gps,
        captured_at: exif.captured_at,
        thermal: None,
        analysis: None,
        analysis_signature: None,
        created_at: crate::clock::now(),
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::domain::message::ErrorCode;
    use crate::domain::photo::{review_guide, MAX_SIDE_HIGH, MAX_TOKENS_HIGH};
    use image::{Rgb, RgbImage};

    /// Synthetic image: `detail` draws a sharp checkerboard; without it the image is plain.
    pub fn image(path: &Path, width: u32, height: u32, tone: u8, detail: bool) {
        let img = RgbImage::from_fn(width, height, |x, y| {
            let v = if detail && ((x / 24) + (y / 24)) % 2 == 0 { tone.saturating_add(90) } else { tone };
            Rgb([v, v.saturating_sub(10), v.saturating_sub(20)])
        });
        img.save(path).unwrap();
    }

    /// Two acceptable photos of project `p1`, imported into `dir/photos` and
    /// assigned to the shots `facade_A` and `corner_CD`.
    pub fn two_photos(dir: &Path) -> Vec<PhotoRecord> {
        let mut v = vec![];
        for (i, shot) in ["facade_A", "corner_CD"].iter().enumerate() {
            let source = dir.join(format!("f{i}.png"));
            image(&source, 1200, 900, 110, true);
            let mut p = import(&source, "p1", &dir.join("photos"), i + 1, PhotoResolution::High).unwrap();
            p.shot = shot.to_string();
            v.push(p);
        }
        v
    }

    #[test]
    fn imports_reduces_and_grades() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("facade.png");
        image(&source, 3200, 2400, 110, true);
        let p = import(&source, "p1", &dir.path().join("photos"), 1, PhotoResolution::High).unwrap();
        assert_eq!(p.label, "F01");
        assert!(p.quality.acceptable, "{:?}", p.quality);
        assert_eq!(p.quality.issue, PhotoIssue::None);
        assert!(p.included);
        assert!(p.tokens <= MAX_TOKENS_HIGH && p.width <= MAX_SIDE_HIGH);
        for path in p.files(&dir.path().join("photos")) {
            assert!(path.exists(), "{path:?}");
        }
        assert_eq!((p.file.clone(), p.thumbnail.clone(), p.original.clone()), (format!("{}.jpg", p.id), format!("{}_t.jpg", p.id), format!("{}_orig.png", p.id)));
        assert_eq!(p.original_name, "facade.png");
        // The copy for the API is a valid JPEG with the declared size.
        let copy = image::open(dir.path().join("photos").join(&p.file)).unwrap();
        assert_eq!(copy.dimensions(), (p.width, p.height));
        // The medium resolution lowers the token cost.
        let medium = import(&source, "p1", &dir.path().join("photos"), 2, PhotoResolution::Medium).unwrap();
        assert!(medium.tokens <= 1568 && medium.tokens < p.tokens && medium.width.max(medium.height) <= 1568);
    }

    #[test]
    fn rejects_plain_and_dark_photos_with_their_cause() {
        let dir = tempfile::tempdir().unwrap();
        let plain = dir.path().join("plain.png");
        image(&plain, 1200, 900, 120, false);
        let p = import(&plain, "p1", dir.path(), 1, PhotoResolution::High).unwrap();
        assert!(!p.quality.acceptable && !p.included);
        assert_eq!(p.quality.issue, PhotoIssue::Blurry);

        let dark = dir.path().join("dark.png");
        image(&dark, 1200, 900, 4, false);
        let p = import(&dark, "p1", dir.path(), 2, PhotoResolution::High).unwrap();
        assert_eq!(p.quality.issue, PhotoIssue::Dark, "{:?}", p.quality);

        let bright = dir.path().join("bright.png");
        image(&bright, 1200, 900, 250, false);
        let p = import(&bright, "p1", dir.path(), 3, PhotoResolution::High).unwrap();
        assert_eq!(p.quality.issue, PhotoIssue::Overexposed, "{:?}", p.quality);
        assert_eq!(serde_json::to_value(&p.quality).unwrap()["issue"], "overexposed");
    }

    #[test]
    fn rejects_files_that_are_not_photos() {
        let dir = tempfile::tempdir().unwrap();
        let text = dir.path().join("notes.jpg");
        std::fs::write(&text, b"this is not an image").unwrap();
        let e = import(&text, "p1", dir.path(), 1, PhotoResolution::High).unwrap_err();
        assert_eq!(e.code, ErrorCode::Validation);
        assert_eq!(e.key(), keys::ERROR_PHOTO_NOT_AN_IMAGE);
        assert_eq!(e.message.params["file"], "notes.jpg");

        // Structured causes for the other rejections: no display text, raw values.
        let tiny = dir.path().join("tiny.png");
        image(&tiny, 150, 300, 110, true);
        let e = import(&tiny, "p1", dir.path(), 1, PhotoResolution::High).unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::ERROR_PHOTO_TOO_SMALL));
        assert_eq!((&e.message.params["file"], &e.message.params["width"], &e.message.params["height"]), (&serde_json::json!("tiny.png"), &serde_json::json!(150), &serde_json::json!(300)));
        let e = import(&dir.path().join("missing.jpg"), "p1", dir.path(), 1, PhotoResolution::High).unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::Io, keys::ERROR_PHOTO_UNREADABLE));
    }

    #[test]
    fn the_guide_flags_what_is_missing() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("a.png");
        image(&source, 1200, 900, 110, true);
        let mut p = import(&source, "p1", dir.path(), 1, PhotoResolution::High).unwrap();
        p.shot = "facade_A".into();
        let status = review_guide(&[p], &["facade_C".to_string()]);
        let of = |id: &str| status.iter().find(|s| s.shot == id).unwrap().clone();
        assert!(!of("facade_A").missing);
        assert!(of("facade_B").missing);
        assert!(!of("facade_C").missing && of("facade_C").skipped);
        assert!(!of("roof_outside").missing);
        assert_eq!(status.iter().filter(|s| s.missing).count(), 7);
    }

    #[test]
    fn two_photos_helper_gives_distinct_included_photos() {
        let dir = tempfile::tempdir().unwrap();
        let photos = two_photos(dir.path());
        assert_eq!((photos[0].label.as_str(), photos[0].shot.as_str()), ("F01", "facade_A"));
        assert_eq!((photos[1].label.as_str(), photos[1].shot.as_str()), ("F02", "corner_CD"));
        assert!(photos.iter().all(|p| p.included && p.project_id == "p1" && p.files(&dir.path().join("photos")).iter().all(|f| f.exists())));
        assert_eq!(hash_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
}
