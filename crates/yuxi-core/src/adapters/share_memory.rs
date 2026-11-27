//! Sharing service kept in memory, for tests and the development bridge. It
//! behaves like the real one: the address is only given at creation, a
//! replacement keeps it, a revoked link stays revoked.

use crate::domain::message::{keys, AppError, AppResult};
use crate::ports::share::{Published, RemoteShare, ShareService, ShareUpload};
use std::sync::{Arc, Mutex};

/// Address the in-memory service answers for.
pub const MEMORY_BASE_URL: &str = "https://share.test";
/// Keys that start like this are refused, to exercise a wrong key.
pub const REFUSED_KEY_PREFIX: &str = "wrong-";

#[derive(Clone, Debug)]
pub struct StoredShare {
    pub id: String,
    pub token: String,
    pub revoked: bool,
    pub revision: u32,
    pub upload: ShareUpload,
}

#[derive(Default)]
pub struct MemoryShares {
    pub shares: Mutex<Vec<StoredShare>>,
}

pub struct MemoryShareService {
    pub store: Arc<MemoryShares>,
    pub key: String,
}

impl MemoryShareService {
    fn authorized(&self) -> AppResult<()> {
        if self.key.starts_with(REFUSED_KEY_PREFIX) {
            return Err(AppError::forbidden(keys::ERROR_SHARE_UNAUTHORIZED));
        }
        Ok(())
    }
}

/// A fixed far date: nothing here depends on the clock.
fn expiry(days: u32) -> String {
    format!("2099-01-{:02}T00:00:00", days.clamp(1, 28))
}

impl ShareService for MemoryShareService {
    fn test(&self) -> AppResult<String> {
        self.authorized()?;
        Ok("Test organization".into())
    }

    fn publish(&self, upload: &ShareUpload) -> AppResult<Published> {
        self.authorized()?;
        let mut shares = self.store.shares.lock().unwrap_or_else(|e| e.into_inner());
        let n = shares.len() + 1;
        let stored = StoredShare { id: format!("share-{n}"), token: format!("token{n:018}"), revoked: false, revision: 1, upload: upload.clone() };
        let published = Published { id: stored.id.clone(), url: Some(format!("{MEMORY_BASE_URL}/s/{}", stored.token)), expires_at: expiry(upload.expires_in_days), revision: 1 };
        shares.push(stored);
        Ok(published)
    }

    fn replace(&self, id: &str, upload: &ShareUpload) -> AppResult<Published> {
        self.authorized()?;
        let mut shares = self.store.shares.lock().unwrap_or_else(|e| e.into_inner());
        let stored = shares.iter_mut().find(|s| s.id == id && !s.revoked).ok_or_else(|| AppError::not_found(keys::ERROR_NOT_FOUND_SHARE))?;
        stored.revision += 1;
        stored.upload = upload.clone();
        Ok(Published { id: stored.id.clone(), url: None, expires_at: expiry(upload.expires_in_days), revision: stored.revision })
    }

    fn list(&self, project_id: &str) -> AppResult<Vec<RemoteShare>> {
        self.authorized()?;
        let shares = self.store.shares.lock().unwrap_or_else(|e| e.into_inner());
        Ok(shares
            .iter()
            .filter(|s| s.upload.project_id == project_id)
            .map(|s| RemoteShare {
                id: s.id.clone(),
                status: if s.revoked { "revoked" } else { "active" }.into(),
                expires_at: expiry(s.upload.expires_in_days),
                revision: s.revision,
                views: 3,
                last_viewed_at: Some("2026-11-26T09:30:00".into()),
            })
            .collect())
    }

    fn revoke(&self, id: &str) -> AppResult<()> {
        self.authorized()?;
        let mut shares = self.store.shares.lock().unwrap_or_else(|e| e.into_inner());
        let stored = shares.iter_mut().find(|s| s.id == id).ok_or_else(|| AppError::not_found(keys::ERROR_NOT_FOUND_SHARE))?;
        stored.revoked = true;
        Ok(())
    }
}
