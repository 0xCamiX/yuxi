//! Videos of a proposal for the client. The UI draws and encodes them; here
//! they are kept in the project's folder. What there is comes from the folder
//! itself, so a video deleted by hand is simply gone.

use super::ProjectIdArgs;
use crate::app::core::Ctx;
use crate::app::registry::{MinRole, Registry};
use crate::clock;
use crate::domain::message::{keys, AppError, AppResult};
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

pub fn register(r: &mut Registry) {
    r.register("video_save", MinRole::Advisor, video_save);
    r.register("videos_list", MinRole::Advisor, videos_list);
    r.register("video_path", MinRole::Advisor, video_path);
    r.register("video_copy", MinRole::Advisor, video_copy);
}

/// Folder of the videos inside the project's folder.
const VIDEOS_DIR: &str = "videos";

#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum VideoFormat {
    Horizontal,
    Vertical,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Video {
    file: String,
    format: VideoFormat,
    created_at: String,
    size_bytes: u64,
}

fn file_name(format: VideoFormat) -> String {
    let suffix = match format {
        VideoFormat::Horizontal => "horizontal",
        VideoFormat::Vertical => "vertical",
    };
    format!("video-{}-{suffix}.mp4", clock::file_stamp())
}

/// Format and date a file name tells. Only a name this module gives is one, so
/// nothing outside the folder can be asked for.
fn read_name(file: &str) -> Option<(VideoFormat, String)> {
    let rest = file.strip_prefix("video-")?.strip_suffix(".mp4")?;
    let (stamp, format) = rest.split_at_checked(15)?;
    let format = match format {
        "-horizontal" => VideoFormat::Horizontal,
        "-vertical" => VideoFormat::Vertical,
        _ => return None,
    };
    let at = chrono::NaiveDateTime::parse_from_str(stamp, "%Y%m%d-%H%M%S").ok()?;
    Some((format, at.format("%Y-%m-%dT%H:%M:%S").to_string()))
}

fn folder(ctx: &Ctx, project_id: &str) -> AppResult<PathBuf> {
    let repos = ctx.repos();
    let project = repos.projects.get(project_id)?;
    Ok(repos.projects.project_dir(&project.id).join(VIDEOS_DIR))
}

/// Path of a video the project has.
fn existing(ctx: &Ctx, project_id: &str, file: &str) -> AppResult<PathBuf> {
    let path = folder(ctx, project_id)?.join(file);
    if read_name(file).is_none() || !path.is_file() {
        return Err(AppError::not_found(keys::ERROR_NOT_FOUND_VIDEO));
    }
    Ok(path)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveArgs {
    project_id: String,
    format: VideoFormat,
    mp4_base64: String,
}

fn video_save(ctx: &Ctx, args: SaveArgs) -> AppResult<Video> {
    let not_mp4 = || AppError::validation(keys::ERROR_VIDEO_NOT_MP4);
    let bytes = base64::engine::general_purpose::STANDARD.decode(args.mp4_base64.as_bytes()).map_err(|_| not_mp4())?;
    if bytes.get(4..8) != Some(b"ftyp") {
        return Err(not_mp4());
    }
    let dir = folder(ctx, &args.project_id)?;
    std::fs::create_dir_all(&dir)?;
    let file = file_name(args.format);
    std::fs::write(dir.join(&file), &bytes)?;
    let (format, created_at) = read_name(&file).ok_or_else(not_mp4)?;
    Ok(Video { file, format, created_at, size_bytes: bytes.len() as u64 })
}

/// The project's videos, the newest first.
fn videos_list(ctx: &Ctx, args: ProjectIdArgs) -> AppResult<Vec<Video>> {
    let dir = folder(ctx, &args.project_id)?;
    if !dir.is_dir() {
        return Ok(vec![]);
    }
    let mut videos = vec![];
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let file = entry.file_name().to_string_lossy().into_owned();
        if let Some((format, created_at)) = read_name(&file) {
            videos.push(Video { file, format, created_at, size_bytes: entry.metadata()?.len() });
        }
    }
    videos.sort_by(|a, b| b.file.cmp(&a.file));
    Ok(videos)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PathArgs {
    project_id: String,
    file: String,
}

#[derive(Serialize)]
struct VideoPath {
    path: PathBuf,
}

fn video_path(ctx: &Ctx, args: PathArgs) -> AppResult<VideoPath> {
    Ok(VideoPath { path: existing(ctx, &args.project_id, &args.file)? })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CopyArgs {
    project_id: String,
    file: String,
    /// Where the user chose to save it.
    path: PathBuf,
}

/// Leaves a copy where the user asked, ready to be sent.
fn video_copy(ctx: &Ctx, args: CopyArgs) -> AppResult<VideoPath> {
    let source = existing(ctx, &args.project_id, &args.file)?;
    std::fs::copy(source, &args.path)?;
    Ok(VideoPath { path: args.path })
}
