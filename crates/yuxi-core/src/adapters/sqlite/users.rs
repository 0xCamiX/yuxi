//! Users and their PINs.

use super::{enum_from_text, enum_text, SqliteStore};
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::settings::User;
use crate::ports::repository::UserRepository;
use rusqlite::{params, OptionalExtension};
use sha2::{Digest, Sha256};

/// The PIN keeps casual hands off another user's session; it is not a
/// password. It is stored hashed, salted with the user's id.
pub fn hash_pin(user_id: &str, pin: &str) -> String {
    Sha256::digest(format!("yuxi:{user_id}:{pin}").as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

impl UserRepository for SqliteStore {
    fn list(&self) -> AppResult<Vec<User>> {
        let rows = {
            let c = self.conn();
            let mut s = c.prepare("SELECT id, name, role, pin_hash IS NOT NULL, active FROM users ORDER BY name")?;
            let rows = s
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, bool>(3)?, r.get::<_, bool>(4)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        };
        rows.into_iter().map(|(id, name, role, has_pin, active)| Ok(User { id, name, role: enum_from_text(&role)?, has_pin, active })).collect()
    }

    fn save(&self, u: &User) -> AppResult<()> {
        self.conn().execute(
            "INSERT INTO users (id, name, role, active) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(id) DO UPDATE SET name = ?2, role = ?3, active = ?4",
            params![u.id, u.name, enum_text(&u.role)?, u.active],
        )?;
        Ok(())
    }

    fn set_pin(&self, id: &str, pin: Option<&str>) -> AppResult<()> {
        let hash = pin.map(|p| hash_pin(id, p));
        self.conn().execute("UPDATE users SET pin_hash = ?2 WHERE id = ?1", params![id, hash])?;
        Ok(())
    }

    fn pin_matches(&self, id: &str, pin: &str) -> AppResult<bool> {
        let hash: Option<Option<String>> = self.conn().query_row("SELECT pin_hash FROM users WHERE id = ?1 AND active = 1", [id], |r| r.get(0)).optional()?;
        match hash {
            None => Err(AppError::not_found(keys::ERROR_NOT_FOUND_USER)),
            Some(None) => Ok(true),
            Some(Some(h)) => Ok(h == hash_pin(id, pin)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::hash_pin;
    use crate::adapters::sqlite::open;
    use crate::domain::message::{keys, ErrorCode};
    use crate::domain::settings::{Role, User};

    #[test]
    fn pin_and_roles() {
        let dir = tempfile::tempdir().unwrap();
        let r = open(dir.path()).unwrap();
        r.users.save(&User { id: "admin".into(), name: "Administrator".into(), role: Role::Admin, has_pin: false, active: true }).unwrap();
        assert!(r.users.pin_matches("admin", "").unwrap());
        r.users.set_pin("admin", Some("4821")).unwrap();
        assert!(r.users.pin_matches("admin", "4821").unwrap());
        assert!(!r.users.pin_matches("admin", "0000").unwrap());
        assert!(r.users.list().unwrap()[0].has_pin);
        r.users.save(&User { id: "u2".into(), name: "Ana".into(), role: Role::Advisor, has_pin: false, active: true }).unwrap();
        assert_eq!(r.users.list().unwrap().len(), 2);
        assert!(Role::Admin > Role::Engineer && Role::Engineer > Role::Advisor);

        // Saving a user again (rename, new role) never touches the PIN.
        r.users.save(&User { id: "admin".into(), name: "Zoe".into(), role: Role::Admin, has_pin: false, active: true }).unwrap();
        let users = r.users.list().unwrap();
        assert_eq!(users.iter().map(|u| (u.name.as_str(), u.role, u.has_pin)).collect::<Vec<_>>(), [("Ana", Role::Advisor, false), ("Zoe", Role::Admin, true)]);
        r.users.set_pin("admin", None).unwrap();
        assert!(r.users.pin_matches("admin", "anything").unwrap());

        // Unknown and inactive users cannot sign in.
        let e = r.users.pin_matches("ghost", "").unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::NotFound, keys::ERROR_NOT_FOUND_USER));
        r.users.save(&User { id: "u2".into(), name: "Ana".into(), role: Role::Advisor, has_pin: false, active: false }).unwrap();
        assert_eq!(r.users.pin_matches("u2", "").unwrap_err().key(), keys::ERROR_NOT_FOUND_USER);
        // The hash depends on the user, so equal PINs do not look equal.
        assert_ne!(hash_pin("admin", "4821"), hash_pin("u2", "4821"));
        assert_eq!(hash_pin("admin", "4821").len(), 64);
    }
}
