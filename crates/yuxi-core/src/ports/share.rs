//! The service that hosts the links clients open.

use crate::domain::message::AppResult;
use crate::domain::settings::Locale;
use serde_json::Value;

/// One file that travels next to the snapshot.
#[derive(Clone, Debug, PartialEq)]
pub struct ShareFile {
    pub name: &'static str,
    pub content_type: &'static str,
    pub bytes: Vec<u8>,
}

/// Everything one publication sends.
#[derive(Clone, Debug, PartialEq)]
pub struct ShareUpload {
    pub project_id: String,
    pub project_name: String,
    pub client_name: String,
    pub created_by: String,
    pub expires_in_days: u32,
    pub pin: Option<String>,
    pub locale: Locale,
    pub app_version: String,
    pub engine_version: String,
    /// The snapshot, already serialized in the contract's shape.
    pub snapshot: Value,
    pub files: Vec<ShareFile>,
}

/// What the service answers once a link is live.
#[derive(Clone, Debug, PartialEq)]
pub struct Published {
    pub id: String,
    /// Address of the link. The service only gives it when it creates the
    /// link: afterwards it keeps a hash of it.
    pub url: Option<String>,
    pub expires_at: String,
    pub revision: u32,
}

/// What the service knows about a link.
#[derive(Clone, Debug, PartialEq)]
pub struct RemoteShare {
    pub id: String,
    /// `active`, `expired` or `revoked`.
    pub status: String,
    pub expires_at: String,
    pub revision: u32,
    pub views: u32,
    pub last_viewed_at: Option<String>,
}

pub trait ShareService: Send + Sync {
    /// Checks the key; returns the name of the organization it belongs to.
    fn test(&self) -> AppResult<String>;
    /// Creates a link and makes it live once every file is up.
    fn publish(&self, upload: &ShareUpload) -> AppResult<Published>;
    /// Replaces the content of a link; its address stays.
    fn replace(&self, id: &str, upload: &ShareUpload) -> AppResult<Published>;
    fn list(&self, project_id: &str) -> AppResult<Vec<RemoteShare>>;
    /// The link stops opening and its files are deleted.
    fn revoke(&self, id: &str) -> AppResult<()>;
}
