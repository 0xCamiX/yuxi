//! Projects, with the last simulation and the reports of each one.

use super::{from_json, project_from_json, to_json, SqliteStore, PROJECTS_DIR};
use crate::clock::now;
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::project::{Project, ProjectSummary, ReportRecord};
use crate::ports::repository::ProjectRepository;
use rusqlite::{params, OptionalExtension};
use serde_json::Value;
use std::path::PathBuf;

impl ProjectRepository for SqliteStore {
    fn project_dir(&self, id: &str) -> PathBuf {
        self.dir.join(PROJECTS_DIR).join(id)
    }

    fn save(&self, p: &Project) -> AppResult<()> {
        self.conn().execute(
            "INSERT INTO projects (id, name, client, status, updated_at, doc) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(id) DO UPDATE SET name = ?2, client = ?3, status = ?4, updated_at = ?5, doc = ?6",
            params![p.id, p.name, p.client.name, p.status.as_str(), p.updated_at, to_json(p)?],
        )?;
        Ok(())
    }

    fn get(&self, id: &str) -> AppResult<Project> {
        let doc: Option<String> = self.conn().query_row("SELECT doc FROM projects WHERE id = ?1", [id], |r| r.get(0)).optional()?;
        project_from_json(&doc.ok_or_else(|| AppError::not_found(keys::ERROR_NOT_FOUND_PROJECT))?)
    }

    fn exists(&self, id: &str) -> AppResult<bool> {
        let n: i64 = self.conn().query_row("SELECT COUNT(*) FROM projects WHERE id = ?1", [id], |r| r.get(0))?;
        Ok(n > 0)
    }

    fn list(&self) -> AppResult<Vec<ProjectSummary>> {
        let docs: Vec<String> = {
            let c = self.conn();
            let mut s = c.prepare("SELECT doc FROM projects ORDER BY updated_at DESC")?;
            let rows = s.query_map([], |r| r.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?;
            rows
        };
        let mut v = vec![];
        for d in docs {
            let p: Project = project_from_json(&d)?;
            let c = self.conn();
            let photos: u32 = c.query_row("SELECT COUNT(*) FROM photos WHERE project_id = ?1", [&p.id], |r| r.get(0))?;
            let spent: f64 = c.query_row("SELECT COALESCE(SUM(cost_usd), 0) FROM api_usage WHERE project_id = ?1", [&p.id], |r| r.get(0))?;
            v.push(ProjectSummary {
                id: p.id,
                name: p.name,
                client: p.client.name,
                city: p.location.city,
                use_type: p.use_type,
                status: p.status,
                updated_at: p.updated_at,
                photos,
                spent_usd: spent,
            });
        }
        Ok(v)
    }

    fn delete(&self, id: &str) -> AppResult<()> {
        {
            let c = self.conn();
            c.execute("DELETE FROM projects WHERE id = ?1", [id])?;
            for table in ["simulations", "photos", "models", "reports", "shares"] {
                c.execute(&format!("DELETE FROM {table} WHERE project_id = ?1"), [id])?;
            }
        }
        let dir = self.project_dir(id);
        if dir.exists() {
            std::fs::remove_dir_all(dir)?;
        }
        Ok(())
    }

    fn save_simulation(&self, project_id: &str, engine_version: &str, doc: &Value) -> AppResult<()> {
        self.conn().execute(
            "INSERT INTO simulations (project_id, created_at, engine_version, doc) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(project_id) DO UPDATE SET created_at = ?2, engine_version = ?3, doc = ?4",
            params![project_id, now(), engine_version, doc.to_string()],
        )?;
        Ok(())
    }

    fn simulation(&self, project_id: &str) -> AppResult<Option<Value>> {
        let doc: Option<String> = self.conn().query_row("SELECT doc FROM simulations WHERE project_id = ?1", [project_id], |r| r.get(0)).optional()?;
        doc.map(|d| from_json(&d)).transpose()
    }

    fn add_report(&self, project_id: &str, file: &str, author: &str, engine_version: &str) -> AppResult<()> {
        self.conn().execute(
            "INSERT INTO reports (project_id, file, created_at, author, app_version, engine_version) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![project_id, file, now(), author, crate::APP_VERSION, engine_version],
        )?;
        Ok(())
    }

    fn reports(&self, project_id: &str) -> AppResult<Vec<ReportRecord>> {
        let c = self.conn();
        let mut s = c.prepare("SELECT id, file, created_at, author, app_version, engine_version FROM reports WHERE project_id = ?1 ORDER BY id DESC")?;
        let v = s
            .query_map([project_id], |r| {
                Ok(ReportRecord { id: r.get(0)?, file: r.get(1)?, created_at: r.get(2)?, author: r.get(3)?, app_version: r.get(4)?, engine_version: r.get(5)? })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(v)
    }
}

#[cfg(test)]
mod tests {
    use crate::adapters::sqlite::open;
    use crate::domain::message::{keys, ErrorCode};
    use crate::domain::project::tests::test_project;
    use crate::domain::project::ProjectStatus;

    #[test]
    fn projects_list_newest_first_and_report_missing_ones() {
        let dir = tempfile::tempdir().unwrap();
        let r = open(dir.path()).unwrap();
        let e = r.projects.get("nope").unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::NotFound, keys::ERROR_NOT_FOUND_PROJECT));
        assert!(!r.projects.exists("p1").unwrap());

        let mut a = test_project();
        a.updated_at = "2026-11-01T10:00:00".into();
        a.client.name = "Textiles SAS".into();
        a.location.city = "Bogotá".into();
        let mut b = test_project();
        b.id = "p2".into();
        b.name = "Workshop".into();
        b.updated_at = "2026-11-05T10:00:00".into();
        r.projects.save(&a).unwrap();
        r.projects.save(&b).unwrap();
        assert!(r.projects.exists("p1").unwrap());
        assert_eq!(r.projects.get("p1").unwrap(), a);
        let list = r.projects.list().unwrap();
        assert_eq!(list.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["p2", "p1"]);
        assert_eq!((list[1].client.as_str(), list[1].city.as_str(), list[1].status, list[1].photos, list[1].spent_usd), ("Textiles SAS", "Bogotá", ProjectStatus::Capture, 0, 0.0));

        // Saving again updates in place.
        a.status = ProjectStatus::Simulated;
        a.updated_at = "2026-11-09T10:00:00".into();
        r.projects.save(&a).unwrap();
        let list = r.projects.list().unwrap();
        assert_eq!((list.len(), list[0].id.as_str(), list[0].status), (2, "p1", ProjectStatus::Simulated));
    }

    #[test]
    fn one_simulation_per_project_and_reports_newest_first() {
        let dir = tempfile::tempdir().unwrap();
        let r = open(dir.path()).unwrap();
        assert!(r.projects.simulation("p1").unwrap().is_none());
        r.projects.save_simulation("p1", "1.0.0", &serde_json::json!({"engineVersion": "1.0.0", "current": []})).unwrap();
        r.projects.save_simulation("p1", "1.0.0", &serde_json::json!({"engineVersion": "1.0.0", "current": [1]})).unwrap();
        assert_eq!(r.projects.simulation("p1").unwrap().unwrap()["current"], serde_json::json!([1]));

        r.projects.add_report("p1", "report-1.pdf", "ana", "1.0.0").unwrap();
        r.projects.add_report("p1", "report-2.pdf", "ana", "1.0.0").unwrap();
        let reports = r.projects.reports("p1").unwrap();
        assert_eq!(reports.iter().map(|x| x.file.as_str()).collect::<Vec<_>>(), ["report-2.pdf", "report-1.pdf"]);
        assert_eq!((reports[0].author.as_str(), reports[0].app_version.as_str(), reports[0].engine_version.as_str()), ("ana", crate::APP_VERSION, "1.0.0"));
        assert!(r.projects.reports("other").unwrap().is_empty());
    }
}
