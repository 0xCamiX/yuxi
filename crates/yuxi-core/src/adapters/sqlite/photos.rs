//! Photo records. The image files live in the project's `photos` folder.

use super::{from_json, to_json, SqliteStore};
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::photo::PhotoRecord;
use crate::ports::repository::{PhotoRepository, ProjectRepository};
use rusqlite::{params, OptionalExtension};
use std::path::PathBuf;

impl PhotoRepository for SqliteStore {
    fn photos_dir(&self, project_id: &str) -> PathBuf {
        self.project_dir(project_id).join("photos")
    }

    fn save(&self, photo: &PhotoRecord) -> AppResult<()> {
        let c = self.conn();
        // A photo keeps the position it was imported at; a new one goes last.
        let position: i64 = c
            .query_row("SELECT position FROM photos WHERE id = ?1", [&photo.id], |r| r.get(0))
            .optional()?
            .map_or_else(|| c.query_row("SELECT COALESCE(MAX(position), 0) + 1 FROM photos WHERE project_id = ?1", [&photo.project_id], |r| r.get(0)), Ok)?;
        c.execute(
            "INSERT INTO photos (id, project_id, position, doc) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(id) DO UPDATE SET doc = ?4",
            params![photo.id, photo.project_id, position, to_json(photo)?],
        )?;
        Ok(())
    }

    fn list(&self, project_id: &str) -> AppResult<Vec<PhotoRecord>> {
        let c = self.conn();
        let mut s = c.prepare("SELECT doc FROM photos WHERE project_id = ?1 ORDER BY position")?;
        let docs = s.query_map([project_id], |r| r.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?;
        docs.iter().map(|d| from_json(d)).collect()
    }

    fn get(&self, id: &str) -> AppResult<PhotoRecord> {
        let doc: Option<String> = self.conn().query_row("SELECT doc FROM photos WHERE id = ?1", [id], |r| r.get(0)).optional()?;
        from_json(&doc.ok_or_else(|| AppError::not_found(keys::ERROR_NOT_FOUND_PHOTO))?)
    }

    fn delete(&self, id: &str) -> AppResult<()> {
        let photo = PhotoRepository::get(self, id)?;
        self.conn().execute("DELETE FROM photos WHERE id = ?1", [id])?;
        for path in photo.files(&self.photos_dir(&photo.project_id)) {
            let _ = std::fs::remove_file(path);
        }
        Ok(())
    }

    fn next_number(&self, project_id: &str) -> AppResult<usize> {
        let n: i64 = self.conn().query_row("SELECT COALESCE(MAX(position), 0) + 1 FROM photos WHERE project_id = ?1", [project_id], |r| r.get(0))?;
        Ok(n as usize)
    }
}

#[cfg(test)]
mod tests {
    use crate::adapters::sqlite::open;
    use crate::domain::message::{keys, ErrorCode};
    use crate::domain::photo::tests::test_photo;

    #[test]
    fn photos_keep_their_order_and_take_their_files_with_them() {
        let dir = tempfile::tempdir().unwrap();
        let r = open(dir.path()).unwrap();
        assert_eq!(r.photos.next_number("p1").unwrap(), 1);
        let photos_dir = r.photos.photos_dir("p1");
        std::fs::create_dir_all(&photos_dir).unwrap();
        let (a, mut b, c) = (test_photo("a", "F01", "facade_A"), test_photo("b", "F02", ""), test_photo("c", "F03", ""));
        for p in [&a, &b, &c] {
            for file in p.files(&photos_dir) {
                std::fs::write(file, b"image").unwrap();
            }
            r.photos.save(p).unwrap();
        }
        assert_eq!(r.photos.next_number("p1").unwrap(), 4);

        // Updating a photo does not move it.
        b.shot = "corner_AB".into();
        b.analysis = Some(serde_json::json!({"view": "interior"}));
        r.photos.save(&b).unwrap();
        let list = r.photos.list("p1").unwrap();
        assert_eq!(list.iter().map(|p| p.label.as_str()).collect::<Vec<_>>(), ["F01", "F02", "F03"]);
        assert_eq!(list[1], b);
        assert_eq!(r.photos.get("b").unwrap().shot, "corner_AB");

        // Deleting removes the record and its three files; the number is not reused.
        r.photos.delete("c").unwrap();
        assert!(c.files(&photos_dir).iter().all(|f| !f.exists()));
        assert!(a.files(&photos_dir).iter().all(|f| f.exists()));
        assert_eq!(r.photos.list("p1").unwrap().len(), 2);
        let e = r.photos.get("c").unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::NotFound, keys::ERROR_NOT_FOUND_PHOTO));
        assert_eq!(r.photos.delete("c").unwrap_err().key(), keys::ERROR_NOT_FOUND_PHOTO);
        assert!(r.photos.list("other").unwrap().is_empty());
    }
}
