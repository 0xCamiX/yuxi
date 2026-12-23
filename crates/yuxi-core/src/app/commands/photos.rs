//! Photos: import, capture-guide assignment, deletion and previews.

use super::IdArgs;
use crate::app::core::Ctx;
use crate::app::registry::{MinRole, Registry};
use crate::domain::message::{keys, AppError, AppErrorJson, AppResult};
use crate::domain::photo::{shots, Photo, ThermalPoint, MAX_PHOTOS, SHOT_THERMAL};
use crate::domain::project::LocationSource;
use crate::services::photo_import;
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

pub fn register(r: &mut Registry) {
    r.register("photos_import", MinRole::Advisor, photos_import);
    r.register("photo_update", MinRole::Advisor, photo_update);
    r.register("photo_delete", MinRole::Advisor, photo_delete);
    r.register("photo_image", MinRole::Advisor, photo_image);
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ImportArgs {
    project_id: String,
    paths: Vec<PathBuf>,
}

#[derive(Serialize)]
struct ImportError {
    file: String,
    error: AppErrorJson,
}

#[derive(Serialize)]
struct ImportResult {
    imported: Vec<Photo>,
    errors: Vec<ImportError>,
}

fn photos_import(ctx: &Ctx, args: ImportArgs) -> AppResult<ImportResult> {
    let repos = ctx.repos();
    let id = args.project_id.as_str();
    let mut project = repos.projects.get(id)?;
    let resolution = repos.settings.settings()?.ai.photo_resolution;
    let dir = repos.photos.photos_dir(id);
    let mut existing = repos.photos.list(id)?;
    let (mut imported, mut errors) = (vec![], vec![]);
    for path in args.paths {
        let file = path.file_name().and_then(|n| n.to_str()).unwrap_or("photo").to_string();
        if existing.len() >= MAX_PHOTOS {
            errors.push(ImportError { file, error: AppError::validation(keys::ERROR_PHOTO_LIMIT_REACHED).with("max", MAX_PHOTOS).to_json() });
            continue;
        }
        let number = repos.photos.next_number(id)?;
        match photo_import::import(&path, id, &dir, number, resolution) {
            Ok(photo) => {
                if existing.iter().any(|x| x.hash == photo.hash) {
                    for f in photo.files(&dir) {
                        let _ = std::fs::remove_file(f);
                    }
                    errors.push(ImportError { file, error: AppError::validation(keys::ERROR_PHOTO_DUPLICATE).to_json() });
                    continue;
                }
                repos.photos.save(&photo)?;
                existing.push(photo.clone());
                imported.push(photo);
            }
            Err(e) => errors.push(ImportError { file, error: e.to_json() }),
        }
    }
    // The location is taken from the photos' GPS if it had not been set yet.
    if project.location.lat.is_none() {
        if let Some(g) = imported.iter().find_map(|p| p.gps.clone()) {
            project.location.lat = Some(g.lat);
            project.location.lon = Some(g.lon);
            if let Some(alt) = g.altitude_m.filter(|a| *a > -100.0 && *a < 6000.0) {
                project.location.altitude_m = alt.round();
            }
            project.location.source = LocationSource::PhotoGps;
            ctx.core.touch(&mut project)?;
        }
    }
    Ok(ImportResult { imported: imported.iter().map(|p| p.view()).collect(), errors })
}

#[derive(Deserialize)]
struct UpdateArgs {
    id: String,
    #[serde(default)]
    shot: Option<String>,
    #[serde(default)]
    included: Option<bool>,
    #[serde(default)]
    thermal: Option<ThermalPoint>,
}

fn photo_update(ctx: &Ctx, args: UpdateArgs) -> AppResult<Photo> {
    let photos = &ctx.repos().photos;
    let mut photo = photos.get(&args.id)?;
    if let Some(shot) = args.shot {
        let def = shots().into_iter().find(|s| s.id == shot);
        if !shot.is_empty() && def.is_none() {
            return Err(AppError::validation(keys::ERROR_PHOTO_UNKNOWN_SHOT));
        }
        // A single shot takes one photo only: the previous one becomes unassigned.
        if def.map_or(false, |s| !s.multiple) {
            for mut other in photos.list(&photo.project_id)?.into_iter().filter(|o| o.shot == shot && o.id != photo.id) {
                other.shot = String::new();
                photos.save(&other)?;
            }
        }
        photo.shot = shot;
    }
    if photo.shot != SHOT_THERMAL && photo.thermal.take().is_some() {
        photo.included = photo.quality.acceptable;
    }
    if let Some(included) = args.included {
        photo.included = included;
    }
    // A thermal picture would mislead the reconstruction: it is kept, with its point, and never analysed.
    if photo.shot == SHOT_THERMAL {
        photo.included = false;
        photo.thermal = Some(args.thermal.or(photo.thermal).unwrap_or_default());
    }
    photos.save(&photo)?;
    Ok(photo.view())
}

fn photo_delete(ctx: &Ctx, args: IdArgs) -> AppResult<()> {
    ctx.repos().photos.delete(&args.id)
}

#[derive(Deserialize)]
struct ImageArgs {
    id: String,
    /// The full analysis copy instead of the thumbnail.
    #[serde(default)]
    full: bool,
}

#[derive(Serialize)]
struct ImageUrl {
    url: String,
}

fn photo_image(ctx: &Ctx, args: ImageArgs) -> AppResult<ImageUrl> {
    let photo = ctx.repos().photos.get(&args.id)?;
    let path = ctx.repos().photos.photos_dir(&photo.project_id).join(if args.full { &photo.file } else { &photo.thumbnail });
    let bytes = std::fs::read(&path).map_err(|_| AppError::not_found(keys::ERROR_NOT_FOUND_PHOTO_FILE))?;
    Ok(ImageUrl { url: format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)) })
}
