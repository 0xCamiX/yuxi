//! Desktop app. It is a thin wrapper: it opens the core in the user's data
//! folder and passes it the commands of the UI. Commands run off the main
//! thread so the window does not freeze.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde_json::Value;
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;
use yuxi_core::app::Core;
use yuxi_core::domain::message::{keys, AppError, AppErrorJson};

#[tauri::command]
async fn api(core: tauri::State<'_, Core>, cmd: String, args: Value) -> Result<Value, AppErrorJson> {
    let core = core.inner().clone();
    tauri::async_runtime::spawn_blocking(move || core.dispatch(&cmd, args).map_err(|e| e.to_json()))
        .await
        .map_err(|e| AppError::internal(keys::ERROR_INTERNAL).with("detail", e.to_string()).to_json())?
}

/// Opens a report or an exported project with the system's application. Only
/// accepts files that exist inside Yuxi's data folder.
#[tauri::command]
fn open_file(app: tauri::AppHandle, path: String) -> Result<(), AppErrorJson> {
    let deny = |key: &str| AppError::forbidden(key).to_json();
    let base = app.path().app_data_dir().ok().and_then(|d| d.canonicalize().ok()).ok_or_else(|| deny(keys::ERROR_FILE_DATA_DIR_MISSING))?;
    let target = std::path::Path::new(&path).canonicalize().map_err(|_| deny(keys::ERROR_FILE_MISSING))?;
    if !target.starts_with(&base) {
        return Err(deny(keys::ERROR_FILE_OUTSIDE_DATA_DIR));
    }
    app.opener().open_path(target.to_string_lossy(), None::<&str>).map_err(|e| AppError::io(keys::ERROR_IO).with("detail", e.to_string()).to_json())
}

/// Opens the site's map link in the system browser. Only map links are opened.
#[tauri::command]
fn open_map_link(app: tauri::AppHandle, url: String) -> Result<(), AppErrorJson> {
    if !yuxi_core::services::map_link::is_maps_link(&url) {
        return Err(AppError::validation(keys::ERROR_LOCATION_LINK_NOT_SUPPORTED).to_json());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| AppError::io(keys::ERROR_IO).with("detail", e.to_string()).to_json())
}

/// Opens a shared link in the system browser. Only an address shaped like the
/// links the sharing service gives is opened: `https://<site>/s/<token>`, or
/// plain HTTP on this machine during development.
#[tauri::command]
fn open_share_link(app: tauri::AppHandle, url: String) -> Result<(), AppErrorJson> {
    let site = url.strip_prefix("https://").or_else(|| ["http://localhost", "http://127.0.0.1"].iter().find(|local| url.starts_with(*local)).map(|_| &url["http://".len()..]));
    let shaped = site.and_then(|rest| rest.split_once("/s/")).map_or(false, |(host, token)| {
        !host.is_empty() && !host.contains(['/', '?', '#', '@', ' ']) && token.len() == 22 && token.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    });
    if !shaped {
        return Err(AppError::validation(keys::ERROR_NOT_FOUND_SHARE).to_json());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| AppError::io(keys::ERROR_IO).with("detail", e.to_string()).to_json())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let core = Core::open(&data_dir).map_err(|e| e.to_string())?;
            app.manage(core);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![api, open_file, open_map_link, open_share_link])
        .run(tauri::generate_context!())
        .expect("could not start Yuxi");
}
