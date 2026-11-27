//! Links the installation published. The address of a link is only known
//! here: the service keeps a hash of it.

use super::{from_json, to_json, SqliteStore};
use crate::domain::message::AppResult;
use crate::domain::share::ShareLink;
use crate::ports::repository::ShareRepository;
use rusqlite::{params, OptionalExtension};

impl ShareRepository for SqliteStore {
    fn save(&self, link: &ShareLink) -> AppResult<()> {
        self.conn().execute(
            "INSERT INTO shares (id, project_id, created_at, doc) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(id) DO UPDATE SET project_id = ?2, doc = ?4",
            params![link.id, link.project_id, link.created_at, to_json(link)?],
        )?;
        Ok(())
    }

    fn get(&self, id: &str) -> AppResult<Option<ShareLink>> {
        let doc: Option<String> = self.conn().query_row("SELECT doc FROM shares WHERE id = ?1", [id], |r| r.get(0)).optional()?;
        doc.map(|d| from_json(&d)).transpose()
    }

    fn list(&self, project_id: &str) -> AppResult<Vec<ShareLink>> {
        let docs: Vec<String> = {
            let c = self.conn();
            let mut s = c.prepare("SELECT doc FROM shares WHERE project_id = ?1 ORDER BY created_at DESC, id DESC")?;
            let rows = s.query_map([project_id], |r| r.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?;
            rows
        };
        docs.iter().map(|d| from_json(d)).collect()
    }
}

#[cfg(test)]
mod tests {
    use crate::adapters::sqlite::open;
    use crate::domain::project::tests::test_project;
    use crate::domain::settings::Locale;
    use crate::domain::share::{ShareLink, ShareStatus};

    fn link(id: &str, project_id: &str, created_at: &str) -> ShareLink {
        ShareLink {
            id: id.into(),
            project_id: project_id.into(),
            url: format!("https://share.test/s/{id}"),
            proposal_id: None,
            created_by: "Ana".into(),
            created_at: created_at.into(),
            updated_at: created_at.into(),
            expires_at: "2099-01-01T00:00:00".into(),
            revision: 1,
            has_pin: false,
            include_prices: false,
            include_options: false,
            include_report: false,
            locale: Locale::Es,
            status: ShareStatus::Active,
            views: None,
            last_viewed_at: None,
        }
    }

    #[test]
    fn links_are_kept_per_project_newest_first_and_go_with_it() {
        let dir = tempfile::tempdir().unwrap();
        let r = open(dir.path()).unwrap();
        let p = test_project();
        r.projects.save(&p).unwrap();
        r.shares.save(&link("a", &p.id, "2026-11-01T10:00:00")).unwrap();
        r.shares.save(&link("b", &p.id, "2026-11-02T10:00:00")).unwrap();
        r.shares.save(&link("c", "another", "2026-11-03T10:00:00")).unwrap();
        let ids: Vec<String> = r.shares.list(&p.id).unwrap().into_iter().map(|l| l.id).collect();
        assert_eq!(ids, ["b", "a"]);
        // Saving again updates the record.
        let mut revoked = link("a", &p.id, "2026-11-01T10:00:00");
        revoked.status = ShareStatus::Revoked;
        revoked.views = Some(4);
        r.shares.save(&revoked).unwrap();
        assert_eq!(r.shares.get("a").unwrap(), Some(revoked));
        assert_eq!(r.shares.get("nope").unwrap(), None);
        // Deleting the project takes its links with it, and only its own.
        r.projects.delete(&p.id).unwrap();
        assert!(r.shares.list(&p.id).unwrap().is_empty());
        assert_eq!(r.shares.list("another").unwrap().len(), 1);
    }
}
