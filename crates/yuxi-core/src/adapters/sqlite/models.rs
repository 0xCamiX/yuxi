//! Versions of the building model.

use super::{enum_from_text, enum_text, from_json, to_json, SqliteStore};
use crate::clock::now;
use crate::domain::building::{BuildingModel, ModelOrigin, ModelVersion};
use crate::domain::message::{keys, AppError, AppResult};
use crate::ports::repository::ModelRepository;
use rusqlite::{params, OptionalExtension, Row};

/// Columns `version, origin, note, author, created_at`, with the origin still as text.
type MetaRow = (i64, String, String, String, String);

fn meta_row(r: &Row) -> rusqlite::Result<MetaRow> {
    Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
}

fn meta((version, origin, note, author, created_at): MetaRow) -> AppResult<ModelVersion> {
    Ok(ModelVersion { version, origin: enum_from_text(&origin)?, note, author, created_at })
}

impl SqliteStore {
    /// Inserts a version exactly as given: used when importing an archive.
    pub(super) fn insert_model_version(&self, project_id: &str, meta: &ModelVersion, model: &BuildingModel) -> AppResult<()> {
        self.conn().execute(
            "INSERT INTO models (project_id, version, origin, note, author, created_at, doc) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![project_id, meta.version, enum_text(&meta.origin)?, meta.note, meta.author, meta.created_at, to_json(model)?],
        )?;
        Ok(())
    }
}

impl ModelRepository for SqliteStore {
    fn save(&self, project_id: &str, model: &BuildingModel, origin: ModelOrigin, note: &str, author: &str) -> AppResult<i64> {
        let doc = to_json(model)?;
        let c = self.conn();
        let current: Option<(i64, String)> = c
            .query_row("SELECT version, doc FROM models WHERE project_id = ?1 ORDER BY version DESC LIMIT 1", [project_id], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?;
        if let Some((version, stored)) = &current {
            if *stored == doc {
                return Ok(*version);
            }
        }
        let version = current.map_or(1, |(v, _)| v + 1);
        c.execute(
            "INSERT INTO models (project_id, version, origin, note, author, created_at, doc) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![project_id, version, enum_text(&origin)?, note, author, now(), doc],
        )?;
        Ok(version)
    }

    fn current(&self, project_id: &str) -> AppResult<Option<(ModelVersion, BuildingModel)>> {
        let row = self
            .conn()
            .query_row("SELECT version, origin, note, author, created_at, doc FROM models WHERE project_id = ?1 ORDER BY version DESC LIMIT 1", [project_id], |r| {
                Ok((meta_row(r)?, r.get::<_, String>(5)?))
            })
            .optional()?;
        match row {
            Some((m, doc)) => Ok(Some((meta(m)?, from_json(&doc)?))),
            None => Ok(None),
        }
    }

    fn versions(&self, project_id: &str) -> AppResult<Vec<ModelVersion>> {
        let rows = {
            let c = self.conn();
            let mut s = c.prepare("SELECT version, origin, note, author, created_at FROM models WHERE project_id = ?1 ORDER BY version DESC")?;
            let rows = s.query_map([project_id], meta_row)?.collect::<Result<Vec<_>, _>>()?;
            rows
        };
        rows.into_iter().map(meta).collect()
    }

    fn version(&self, project_id: &str, version: i64) -> AppResult<BuildingModel> {
        let doc: Option<String> =
            self.conn().query_row("SELECT doc FROM models WHERE project_id = ?1 AND version = ?2", params![project_id, version], |r| r.get(0)).optional()?;
        from_json(&doc.ok_or_else(|| AppError::not_found(keys::ERROR_NOT_FOUND_MODEL_VERSION))?)
    }
}

#[cfg(test)]
mod tests {
    use crate::adapters::sqlite::open;
    use crate::domain::building::tests::sample_warehouse;
    use crate::domain::building::ModelOrigin;
    use crate::domain::message::{keys, ErrorCode};

    #[test]
    fn model_versions() {
        let dir = tempfile::tempdir().unwrap();
        let r = open(dir.path()).unwrap();
        let mut m = sample_warehouse();
        assert_eq!(r.models.save("p1", &m, ModelOrigin::Base, "", "ana").unwrap(), 1);
        // Saving without changes creates no version.
        assert_eq!(r.models.save("p1", &m, ModelOrigin::Manual, "", "ana").unwrap(), 1);
        m.envelope.ridge_height_m = 9.0;
        assert_eq!(r.models.save("p1", &m, ModelOrigin::Manual, "ridge corrected", "ana").unwrap(), 2);
        let (meta, current) = r.models.current("p1").unwrap().unwrap();
        assert_eq!((meta.version, meta.note.as_str(), current.envelope.ridge_height_m), (2, "ridge corrected", 9.0));
        assert_eq!((meta.origin, meta.author.as_str()), (ModelOrigin::Manual, "ana"));
        assert_eq!(r.models.version("p1", 1).unwrap().envelope.ridge_height_m, 8.0);
        let versions = r.models.versions("p1").unwrap();
        assert_eq!(versions.iter().map(|v| (v.version, v.origin)).collect::<Vec<_>>(), [(2, ModelOrigin::Manual), (1, ModelOrigin::Base)]);
        assert!(r.models.current("other").unwrap().is_none());
        let e = r.models.version("p1", 7).unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::NotFound, keys::ERROR_NOT_FOUND_MODEL_VERSION));
    }
}
