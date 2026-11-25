//! Record of every billed AI call. It outlives the projects: it is the
//! organization's accounting, not client data.

use super::SqliteStore;
use crate::domain::ai::{ApiUsage, MonthUsage, ProjectUsage, UsageStage};
use crate::domain::message::AppResult;
use crate::ports::repository::UsageRepository;
use rusqlite::params;

impl UsageRepository for SqliteStore {
    fn record(&self, u: &ApiUsage) -> AppResult<()> {
        self.conn().execute(
            "INSERT INTO api_usage (project_id, used_at, model, stage, input_tokens, output_tokens, cost_usd, request_id, note) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![u.project_id, u.date, u.model, u.stage.as_str(), u.input_tokens as i64, u.output_tokens as i64, u.cost_usd, u.request_id, u.note],
        )?;
        Ok(())
    }

    fn list(&self, project_id: Option<&str>) -> AppResult<Vec<ApiUsage>> {
        let c = self.conn();
        let mut s = c.prepare(
            "SELECT id, project_id, used_at, model, stage, input_tokens, output_tokens, cost_usd, request_id, note FROM api_usage
             WHERE (?1 IS NULL OR project_id = ?1) ORDER BY id DESC LIMIT 2000",
        )?;
        let v = s
            .query_map([project_id], |r| {
                Ok(ApiUsage {
                    id: r.get(0)?,
                    project_id: r.get(1)?,
                    date: r.get(2)?,
                    model: r.get(3)?,
                    stage: UsageStage::parse(&r.get::<_, String>(4)?),
                    input_tokens: r.get::<_, i64>(5)? as u64,
                    output_tokens: r.get::<_, i64>(6)? as u64,
                    cost_usd: r.get(7)?,
                    request_id: r.get(8)?,
                    note: r.get(9)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(v)
    }

    fn by_month(&self, project_id: Option<&str>) -> AppResult<Vec<MonthUsage>> {
        let c = self.conn();
        let mut s = c.prepare(
            "SELECT substr(used_at, 1, 7), SUM(cost_usd), SUM(input_tokens), SUM(output_tokens), COUNT(*) FROM api_usage
             WHERE (?1 IS NULL OR project_id = ?1) GROUP BY 1 ORDER BY 1 DESC",
        )?;
        let v = s
            .query_map([project_id], |r| {
                Ok(MonthUsage { month: r.get(0)?, cost_usd: r.get(1)?, input_tokens: r.get::<_, i64>(2)? as u64, output_tokens: r.get::<_, i64>(3)? as u64, calls: r.get(4)? })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(v)
    }

    fn by_project(&self, project_id: Option<&str>) -> AppResult<Vec<ProjectUsage>> {
        let c = self.conn();
        // The name comes from the projects table: a deleted project keeps its spend but has no name.
        let mut s = c.prepare(
            "SELECT u.project_id, p.name, SUM(u.cost_usd), COUNT(*) FROM api_usage u LEFT JOIN projects p ON p.id = u.project_id
             WHERE (?1 IS NULL OR u.project_id = ?1) GROUP BY u.project_id ORDER BY 3 DESC",
        )?;
        let v = s.query_map([project_id], |r| Ok(ProjectUsage { project_id: r.get(0)?, name: r.get(1)?, cost_usd: r.get(2)?, calls: r.get(3)? }))?.collect::<Result<Vec<_>, _>>()?;
        Ok(v)
    }

    fn project_spend(&self, project_id: &str) -> AppResult<f64> {
        Ok(self.conn().query_row("SELECT COALESCE(SUM(cost_usd), 0) FROM api_usage WHERE project_id = ?1", [project_id], |r| r.get(0))?)
    }
}

#[cfg(test)]
mod tests {
    use crate::adapters::sqlite::open;
    use crate::domain::ai::{ApiUsage, UsageStage};
    use crate::domain::project::tests::test_project;

    fn usage(project_id: &str, date: &str, stage: UsageStage, cost_usd: f64) -> ApiUsage {
        ApiUsage {
            id: 0,
            project_id: project_id.into(),
            date: date.into(),
            model: "claude-opus-5-5".into(),
            stage,
            input_tokens: 1000,
            output_tokens: 100,
            cost_usd,
            request_id: "req".into(),
            note: "F01".into(),
        }
    }

    #[test]
    fn totals_by_month_and_project_survive_the_project() {
        let dir = tempfile::tempdir().unwrap();
        let r = open(dir.path()).unwrap();
        let p1 = test_project();
        let mut p2 = test_project();
        p2.id = "p2".into();
        p2.name = "Workshop".into();
        r.projects.save(&p1).unwrap();
        r.projects.save(&p2).unwrap();
        r.usage.record(&usage("p1", "2026-10-30T09:00:00", UsageStage::PhotoAnalysis, 0.02)).unwrap();
        r.usage.record(&usage("p1", "2026-11-02T09:00:00", UsageStage::Fusion, 0.10)).unwrap();
        r.usage.record(&usage("p2", "2026-11-03T09:00:00", UsageStage::Fusion, 0.50)).unwrap();

        assert!((r.usage.project_spend("p1").unwrap() - 0.12).abs() < 1e-12);
        assert_eq!(r.usage.project_spend("nobody").unwrap(), 0.0);
        // Most recent record first, with the stage read back.
        let all = r.usage.list(None).unwrap();
        assert_eq!(all.iter().map(|u| (u.project_id.as_str(), u.stage)).collect::<Vec<_>>(), [("p2", UsageStage::Fusion), ("p1", UsageStage::Fusion), ("p1", UsageStage::PhotoAnalysis)]);
        assert!(all[0].id > all[1].id && all[0].note == "F01");
        assert_eq!(r.usage.list(Some("p1")).unwrap().len(), 2);

        let months = r.usage.by_month(None).unwrap();
        assert_eq!(months.iter().map(|m| (m.month.as_str(), m.calls, m.input_tokens, m.output_tokens)).collect::<Vec<_>>(), [("2026-11", 2, 2000, 200), ("2026-10", 1, 1000, 100)]);
        assert!((months[0].cost_usd - 0.60).abs() < 1e-12);
        assert_eq!(r.usage.by_month(Some("p1")).unwrap().len(), 2);

        // Highest spend first, with the project's name.
        let projects = r.usage.by_project(None).unwrap();
        assert_eq!(projects.iter().map(|p| (p.project_id.as_str(), p.name.as_deref(), p.calls)).collect::<Vec<_>>(), [("p2", Some("Workshop"), 1), ("p1", Some("Test warehouse"), 2)]);
        assert_eq!(r.usage.by_project(Some("p1")).unwrap().len(), 1);

        // Deleting a project keeps its usage; only the name is gone.
        r.projects.delete("p2").unwrap();
        let projects = r.usage.by_project(None).unwrap();
        assert_eq!((projects[0].project_id.as_str(), projects[0].name.clone(), projects[0].calls), ("p2", None, 1));
        assert!((projects[0].cost_usd - 0.50).abs() < 1e-12);
        assert_eq!(serde_json::to_value(&projects[0]).unwrap()["name"], serde_json::Value::Null);
        assert_eq!(r.usage.list(None).unwrap().len(), 3);
    }
}
