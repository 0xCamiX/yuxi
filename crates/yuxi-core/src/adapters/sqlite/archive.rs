//! Project archive: a `.yuxi` file (a zip) with the project, its photos, its
//! model versions and its last simulation, to move a project between
//! installations or keep a copy.

use super::{from_json, project_from_json, to_json, SqliteStore};
use crate::clock::now;
use crate::domain::building::{BuildingModel, ModelVersion};
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::photo::PhotoRecord;
use crate::domain::project::Project;
use crate::ports::repository::{Manifest, ModelRepository, PhotoRepository, ProjectArchive, ProjectRepository, ARCHIVE_FORMAT, ARCHIVE_FORMAT_VERSION};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::{Read, Seek, Write};
use std::path::Path;

const MANIFEST_ENTRY: &str = "manifest.json";
/// Manifest of format version 1, written by builds whose archives used Spanish names.
const LEGACY_MANIFEST_ENTRY: &str = "manifiesto.json";
const PROJECT_ENTRY: &str = "project.json";
const PHOTOS_ENTRY: &str = "photos.json";
const MODELS_ENTRY: &str = "models.json";
const SIMULATION_ENTRY: &str = "simulation.json";
const PHOTOS_DIR_ENTRY: &str = "photos";

#[derive(Serialize, Deserialize)]
struct ExportedVersion {
    meta: ModelVersion,
    model: BuildingModel,
}

fn zip_error(e: zip::result::ZipError) -> AppError {
    AppError::io(keys::ERROR_ARCHIVE_INVALID).with("detail", e.to_string())
}

fn read_text<R: Read + Seek>(zip: &mut zip::ZipArchive<R>, name: &str) -> AppResult<String> {
    let mut entry = zip.by_name(name).map_err(|_| AppError::validation(keys::ERROR_ARCHIVE_MISSING_ENTRY).with("entry", name))?;
    let mut s = String::new();
    entry.read_to_string(&mut s)?;
    Ok(s)
}

fn open_archive(src: &Path) -> AppResult<zip::ZipArchive<std::fs::File>> {
    let file = std::fs::File::open(src).map_err(|e| AppError::io(keys::ERROR_ARCHIVE_OPEN_FAILED).with("path", src.display().to_string()).with("detail", e.to_string()))?;
    zip::ZipArchive::new(file).map_err(zip_error)
}

/// Reads and checks the manifest without importing anything.
fn read_manifest<R: Read + Seek>(zip: &mut zip::ZipArchive<R>) -> AppResult<Manifest> {
    if zip.by_name(MANIFEST_ENTRY).is_err() && zip.by_name(LEGACY_MANIFEST_ENTRY).is_ok() {
        return Err(AppError::validation(keys::ERROR_ARCHIVE_LEGACY_VERSION));
    }
    // The format and its version are checked on the raw JSON, so an archive of
    // another version is reported as such and not as a damaged file.
    let raw: Value = from_json(&read_text(zip, MANIFEST_ENTRY)?)?;
    if raw["format"] != ARCHIVE_FORMAT {
        return Err(AppError::validation(keys::ERROR_ARCHIVE_NOT_YUXI));
    }
    let version = raw["formatVersion"].as_u64().unwrap_or(0);
    if version > ARCHIVE_FORMAT_VERSION as u64 {
        return Err(AppError::validation(keys::ERROR_ARCHIVE_NEWER_VERSION));
    }
    if version < ARCHIVE_FORMAT_VERSION as u64 {
        return Err(AppError::validation(keys::ERROR_ARCHIVE_LEGACY_VERSION));
    }
    serde_json::from_value(raw).map_err(|e| AppError::storage(keys::ERROR_STORAGE_CORRUPT_RECORD).with("detail", e.to_string()))
}

impl ProjectArchive for SqliteStore {
    fn export(&self, project_id: &str, dest: &Path) -> AppResult<Manifest> {
        let project = ProjectRepository::get(self, project_id)?;
        let photos = PhotoRepository::list(self, project_id)?;
        let mut versions = vec![];
        for meta in ModelRepository::versions(self, project_id)?.into_iter().rev() {
            let model = ModelRepository::version(self, project_id, meta.version)?;
            versions.push(ExportedVersion { meta, model });
        }
        let manifest = Manifest {
            format: ARCHIVE_FORMAT.into(),
            format_version: ARCHIVE_FORMAT_VERSION,
            app_version: crate::APP_VERSION.into(),
            exported_at: now(),
            project: project.name.clone(),
        };
        let file = std::fs::File::create(dest).map_err(|e| AppError::io(keys::ERROR_ARCHIVE_CREATE_FAILED).with("path", dest.display().to_string()).with("detail", e.to_string()))?;
        let mut zip = zip::ZipWriter::new(file);
        let compressed = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        // Photos are already JPEG: compressing them again only costs time.
        let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        let mut write = |name: &str, bytes: &[u8], options| -> AppResult<()> {
            zip.start_file(name, options).map_err(zip_error)?;
            zip.write_all(bytes)?;
            Ok(())
        };
        write(MANIFEST_ENTRY, to_json(&manifest)?.as_bytes(), compressed)?;
        write(PROJECT_ENTRY, to_json(&project)?.as_bytes(), compressed)?;
        write(PHOTOS_ENTRY, to_json(&photos)?.as_bytes(), compressed)?;
        write(MODELS_ENTRY, to_json(&versions)?.as_bytes(), compressed)?;
        if let Some(sim) = self.simulation(project_id)? {
            write(SIMULATION_ENTRY, sim.to_string().as_bytes(), compressed)?;
        }
        let dir = self.photos_dir(project_id);
        for p in &photos {
            for name in [&p.file, &p.thumbnail, &p.original] {
                if let Ok(bytes) = std::fs::read(dir.join(name)) {
                    write(&format!("{PHOTOS_DIR_ENTRY}/{name}"), &bytes, stored)?;
                }
            }
        }
        zip.finish().map_err(zip_error)?;
        Ok(manifest)
    }

    fn import(&self, src: &Path, replace: bool) -> AppResult<(Project, Manifest)> {
        let mut zip = open_archive(src)?;
        let manifest = read_manifest(&mut zip)?;
        let project: Project = project_from_json(&read_text(&mut zip, PROJECT_ENTRY)?)?;
        if !project.id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') || project.id.is_empty() {
            return Err(AppError::validation(keys::ERROR_ARCHIVE_INVALID_PROJECT_ID));
        }
        if self.exists(&project.id)? {
            if !replace {
                return Err(AppError::validation(keys::PROJECT_IMPORT_EXISTS).with("name", project.name.as_str()));
            }
            ProjectRepository::delete(self, &project.id)?;
        }
        let photos: Vec<PhotoRecord> = from_json(&read_text(&mut zip, PHOTOS_ENTRY)?)?;
        let versions: Vec<ExportedVersion> = from_json(&read_text(&mut zip, MODELS_ENTRY)?)?;
        let simulation: Option<Value> = read_text(&mut zip, SIMULATION_ENTRY).ok().and_then(|s| serde_json::from_str(&s).ok());

        let dir = self.photos_dir(&project.id);
        std::fs::create_dir_all(&dir)?;
        // Only the files the photos declare are extracted, with a flat name.
        for p in &photos {
            for name in [&p.file, &p.thumbnail, &p.original] {
                if name.contains('/') || name.contains('\\') || name.contains("..") {
                    return Err(AppError::validation(keys::ERROR_ARCHIVE_UNSAFE_PATHS));
                }
                if let Ok(mut entry) = zip.by_name(&format!("{PHOTOS_DIR_ENTRY}/{name}")) {
                    let mut bytes = vec![];
                    entry.read_to_end(&mut bytes)?;
                    std::fs::write(dir.join(name), bytes)?;
                }
            }
        }
        ProjectRepository::save(self, &project)?;
        for p in &photos {
            let mut p = p.clone();
            p.project_id = project.id.clone();
            PhotoRepository::save(self, &p)?;
        }
        for v in &versions {
            self.insert_model_version(&project.id, &v.meta, &v.model)?;
        }
        if let Some(s) = simulation {
            let engine = s["engineVersion"].as_str().unwrap_or("").to_string();
            self.save_simulation(&project.id, &engine, &s)?;
        }
        Ok((project, manifest))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::adapters::sqlite::open;
    use crate::domain::ai::{ApiUsage, UsageStage};
    use crate::domain::building::tests::sample_warehouse;
    use crate::domain::building::ModelOrigin;
    use crate::domain::message::ErrorCode;
    use crate::domain::photo::tests::test_photo;
    use crate::domain::project::tests::test_project;
    use crate::ports::repository::Repositories;

    /// Stores the test project with two photos (and their files), a model, a simulation and one usage record.
    fn store_project(r: &Repositories) -> Project {
        let p = test_project();
        r.projects.save(&p).unwrap();
        let photos_dir = r.photos.photos_dir(&p.id);
        std::fs::create_dir_all(&photos_dir).unwrap();
        for photo in [test_photo("a", "F01", "facade_A"), test_photo("b", "F02", "corner_CD")] {
            for (i, file) in photo.files(&photos_dir).iter().enumerate() {
                std::fs::write(file, format!("{}-{i}", photo.id)).unwrap();
            }
            r.photos.save(&photo).unwrap();
        }
        r.models.save(&p.id, &sample_warehouse(), ModelOrigin::Base, "", "ana").unwrap();
        r.projects.save_simulation(&p.id, "1.0.0", &serde_json::json!({"engineVersion": "1.0.0", "current": []})).unwrap();
        r.usage
            .record(&ApiUsage {
                id: 0,
                project_id: p.id.clone(),
                date: now(),
                model: "claude-opus-5-5".into(),
                stage: UsageStage::Fusion,
                input_tokens: 1000,
                output_tokens: 100,
                cost_usd: 0.006,
                request_id: "r".into(),
                note: String::new(),
            })
            .unwrap();
        p
    }

    /// Writes a zip with the given text entries.
    fn write_zip(path: &Path, entries: &[(&str, String)]) {
        let mut zip = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
        for (name, text) in entries {
            zip.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(text.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
    }

    fn manifest_json(format: &str, version: u32) -> String {
        serde_json::json!({"format": format, "formatVersion": version, "appVersion": "9.9.9", "exportedAt": "2026-11-09T10:00:00", "project": "X"}).to_string()
    }

    #[test]
    fn exports_and_imports_a_complete_project() {
        let origin = tempfile::tempdir().unwrap();
        let a = open(origin.path()).unwrap();
        let p = store_project(&a);
        assert!((a.usage.project_spend(&p.id).unwrap() - 0.006).abs() < 1e-12);

        let package = origin.path().join("warehouse.yuxi");
        let m = a.archive.export(&p.id, &package).unwrap();
        assert_eq!(m.format, ARCHIVE_FORMAT);
        assert_eq!((m.format_version, m.app_version.as_str(), m.project.as_str()), (2, crate::APP_VERSION, "Test warehouse"));

        let dest = tempfile::tempdir().unwrap();
        let b = open(dest.path()).unwrap();
        let (imported, manifest) = b.archive.import(&package, false).unwrap();
        assert_eq!(imported, p);
        assert_eq!(manifest, m);
        let photos = b.photos.list(&p.id).unwrap();
        assert_eq!(photos.len(), 2);
        for photo in &photos {
            assert!(b.photos.photos_dir(&p.id).join(&photo.file).exists());
        }
        // Every file travels byte for byte: analysis copy, thumbnail and original.
        assert_eq!(std::fs::read_to_string(b.photos.photos_dir(&p.id).join("b_orig.jpg")).unwrap(), "b-2");
        assert_eq!(photos.iter().map(|x| (x.label.as_str(), x.shot.as_str())).collect::<Vec<_>>(), [("F01", "facade_A"), ("F02", "corner_CD")]);
        let (meta, model) = b.models.current(&p.id).unwrap().unwrap();
        assert_eq!(model, sample_warehouse());
        assert_eq!((meta.version, meta.origin, meta.author.as_str()), (1, ModelOrigin::Base, "ana"));
        assert!(b.projects.simulation(&p.id).unwrap().is_some());
        assert_eq!(b.projects.list().unwrap()[0].photos, 2);
        // Importing twice requires confirmation.
        let e = b.archive.import(&package, false).unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::PROJECT_IMPORT_EXISTS));
        assert_eq!(e.message.params["name"], "Test warehouse");
        b.archive.import(&package, true).unwrap();
        assert_eq!(b.photos.list(&p.id).unwrap().len(), 2);
        assert_eq!(b.models.versions(&p.id).unwrap().len(), 1);

        // Deleting the project removes photos and models, but keeps the spend.
        a.projects.delete(&p.id).unwrap();
        assert!(a.projects.get(&p.id).is_err());
        assert!(!a.projects.project_dir(&p.id).exists());
        assert!(a.photos.list(&p.id).unwrap().is_empty());
        assert!(a.models.current(&p.id).unwrap().is_none());
        assert!(a.projects.simulation(&p.id).unwrap().is_none());
        assert_eq!(a.usage.list(None).unwrap().len(), 1);
    }

    #[test]
    fn the_archive_uses_format_version_2_with_english_entries() {
        let dir = tempfile::tempdir().unwrap();
        let r = open(dir.path()).unwrap();
        let p = store_project(&r);
        let package = dir.path().join("p.yuxi");
        r.archive.export(&p.id, &package).unwrap();
        let mut zip = zip::ZipArchive::new(std::fs::File::open(&package).unwrap()).unwrap();
        let mut names: Vec<String> = zip.file_names().map(str::to_string).collect();
        names.sort();
        assert_eq!(
            names,
            ["manifest.json", "models.json", "photos.json", "photos/a.jpg", "photos/a_orig.jpg", "photos/a_t.jpg", "photos/b.jpg", "photos/b_orig.jpg", "photos/b_t.jpg", "project.json", "simulation.json"]
        );
        let manifest: Value = serde_json::from_str(&read_text(&mut zip, "manifest.json").unwrap()).unwrap();
        assert_eq!((manifest["format"].as_str(), manifest["formatVersion"].as_u64()), (Some("yuxi-project"), Some(2)));
        assert!(manifest["exportedAt"].is_string() && manifest["appVersion"].is_string());
        let project: Value = serde_json::from_str(&read_text(&mut zip, "project.json").unwrap()).unwrap();
        assert_eq!(project["measurements"]["eaveHeightM"], 6.0);
        let models: Value = serde_json::from_str(&read_text(&mut zip, "models.json").unwrap()).unwrap();
        assert_eq!(models[0]["meta"]["origin"], "base");
        assert_eq!(models[0]["model"]["envelope"]["lengthM"], 30.0);
        // Exporting a project that does not exist says so.
        assert_eq!(r.archive.export("nope", &dir.path().join("x.yuxi")).unwrap_err().key(), keys::ERROR_NOT_FOUND_PROJECT);
    }

    #[test]
    fn rejects_files_that_are_not_projects() {
        let dir = tempfile::tempdir().unwrap();
        let r = open(dir.path()).unwrap();
        let fake = dir.path().join("x.yuxi");
        std::fs::write(&fake, b"not a zip").unwrap();
        let e = r.archive.import(&fake, false).unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::Io, keys::ERROR_ARCHIVE_INVALID));
        let e = r.archive.import(&dir.path().join("missing.yuxi"), false).unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::Io, keys::ERROR_ARCHIVE_OPEN_FAILED));

        // A zip that is something else.
        write_zip(&fake, &[("readme.txt", "hello".into())]);
        let e = r.archive.import(&fake, false).unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::ERROR_ARCHIVE_MISSING_ENTRY));
        assert_eq!(e.message.params["entry"], "manifest.json");
        write_zip(&fake, &[("manifest.json", manifest_json("other-app", 2))]);
        assert_eq!(r.archive.import(&fake, false).unwrap_err().key(), keys::ERROR_ARCHIVE_NOT_YUXI);
        // From a newer build.
        write_zip(&fake, &[("manifest.json", manifest_json(ARCHIVE_FORMAT, 3))]);
        let e = r.archive.import(&fake, false).unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::ERROR_ARCHIVE_NEWER_VERSION));
        // A manifest without the rest of the project.
        write_zip(&fake, &[("manifest.json", manifest_json(ARCHIVE_FORMAT, 2))]);
        let e = r.archive.import(&fake, false).unwrap_err();
        assert_eq!((e.key(), e.message.params["entry"].as_str()), (keys::ERROR_ARCHIVE_MISSING_ENTRY, Some("project.json")));
        assert!(r.projects.list().unwrap().is_empty());
    }

    #[test]
    fn rejects_version_1_archives_with_a_clear_error() {
        let dir = tempfile::tempdir().unwrap();
        let r = open(dir.path()).unwrap();
        // As written by the builds before the English store: Spanish entry and field names.
        let v1 = dir.path().join("bodega.yuxi");
        write_zip(
            &v1,
            &[
                ("manifiesto.json", serde_json::json!({"formato": "yuxi-proyecto", "version_formato": 1, "version_app": "0.1.0", "exportado_el": "2026-11-01T10:00:00", "proyecto": "Bodega"}).to_string()),
                ("proyecto.json", serde_json::json!({"id": "abc", "nombre": "Bodega"}).to_string()),
                ("fotos.json", "[]".into()),
                ("modelos.json", "[]".into()),
            ],
        );
        let e = r.archive.import(&v1, false).unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::ERROR_ARCHIVE_LEGACY_VERSION));
        // Replacing does not get around it.
        assert_eq!(r.archive.import(&v1, true).unwrap_err().key(), keys::ERROR_ARCHIVE_LEGACY_VERSION);
        // Nor does an English manifest that declares version 1.
        write_zip(&v1, &[("manifest.json", manifest_json(ARCHIVE_FORMAT, 1))]);
        assert_eq!(r.archive.import(&v1, false).unwrap_err().key(), keys::ERROR_ARCHIVE_LEGACY_VERSION);
        assert!(r.projects.list().unwrap().is_empty());
    }

    #[test]
    fn rejects_unsafe_project_ids_and_photo_paths() {
        let dir = tempfile::tempdir().unwrap();
        let r = open(dir.path()).unwrap();
        let package = dir.path().join("evil.yuxi");
        let mut project = test_project();
        project.id = "../outside".into();
        let entries = |project: &Project, photos: &[PhotoRecord]| {
            vec![
                ("manifest.json", manifest_json(ARCHIVE_FORMAT, 2)),
                ("project.json", serde_json::to_string(project).unwrap()),
                ("photos.json", serde_json::to_string(photos).unwrap()),
                ("models.json", "[]".to_string()),
                ("photos/../../escaped.jpg", "payload".to_string()),
            ]
        };
        write_zip(&package, &entries(&project, &[]));
        let e = r.archive.import(&package, false).unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::ERROR_ARCHIVE_INVALID_PROJECT_ID));

        project.id = "p1".into();
        let mut photo = test_photo("a", "F01", "");
        photo.thumbnail = "../../escaped.jpg".into();
        write_zip(&package, &entries(&project, &[photo]));
        let e = r.archive.import(&package, false).unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::ERROR_ARCHIVE_UNSAFE_PATHS));
        assert!(!dir.path().join("escaped.jpg").exists() && !dir.path().join("projects").join("escaped.jpg").exists());
        assert!(r.projects.list().unwrap().is_empty());
    }

    #[test]
    fn imported_photos_belong_to_the_imported_project() {
        let dir = tempfile::tempdir().unwrap();
        let r = open(dir.path()).unwrap();
        let package = dir.path().join("p.yuxi");
        let mut project = test_project();
        project.id = "copy-7".into();
        // The photo record still names the project it was exported from.
        let photo = test_photo("a", "F01", "facade_A");
        assert_eq!(photo.project_id, "p1");
        write_zip(
            &package,
            &[
                ("manifest.json", manifest_json(ARCHIVE_FORMAT, 2)),
                ("project.json", serde_json::to_string(&project).unwrap()),
                ("photos.json", serde_json::to_string(&[photo]).unwrap()),
                ("models.json", "[]".to_string()),
                ("photos/a.jpg", "image".to_string()),
            ],
        );
        let (imported, manifest) = r.archive.import(&package, false).unwrap();
        assert_eq!((imported.id.as_str(), manifest.app_version.as_str()), ("copy-7", "9.9.9"));
        let photos = r.photos.list("copy-7").unwrap();
        assert_eq!((photos.len(), photos[0].project_id.as_str()), (1, "copy-7"));
        assert!(r.photos.photos_dir("copy-7").join("a.jpg").is_file());
        // No simulation entry: none is stored.
        assert!(r.projects.simulation("copy-7").unwrap().is_none());
    }
}
