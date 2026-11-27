//! The sharing service over HTTP (the `apps/share` app of this repository).

use crate::domain::message::{keys, AppError, AppResult};
use crate::ports::share::{Published, RemoteShare, ShareService, ShareUpload};
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;

pub struct HttpShares {
    /// Address of the service, without a trailing slash.
    base: String,
    key: String,
}

impl HttpShares {
    pub fn new(base: &str, key: &str) -> Self {
        HttpShares { base: base.trim_end_matches('/').to_string(), key: key.to_string() }
    }

    fn request(&self, method: &str, path: &str) -> ureq::Request {
        ureq::request(method, &format!("{}/api/v1{path}", self.base)).timeout(Duration::from_secs(60)).set("Authorization", &format!("Bearer {}", self.key))
    }
}

/// Turns a failed call into the error the UI explains.
fn failure(e: ureq::Error) -> AppError {
    match e {
        ureq::Error::Status(401 | 403, _) => AppError::forbidden(keys::ERROR_SHARE_UNAUTHORIZED),
        ureq::Error::Status(404, _) => AppError::not_found(keys::ERROR_NOT_FOUND_SHARE),
        ureq::Error::Status(status, response) => {
            let detail: String = response.into_string().unwrap_or_default().chars().take(200).collect();
            AppError::network(keys::ERROR_SHARE_REJECTED).with("status", status).with("detail", detail)
        }
        other => AppError::network(keys::ERROR_SHARE_UNREACHABLE).with("detail", other.to_string()),
    }
}

fn read<T: for<'de> Deserialize<'de>>(response: ureq::Response) -> AppResult<T> {
    response.into_json().map_err(|e| AppError::network(keys::ERROR_SHARE_REJECTED).with("status", 200).with("detail", e.to_string()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Created {
    id: String,
    #[serde(default)]
    url: Option<String>,
    expires_at: String,
    revision: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Listed {
    id: String,
    status: String,
    expires_at: String,
    revision: u32,
    #[serde(default)]
    views: u32,
    #[serde(default)]
    last_viewed_at: Option<String>,
}

/// Body of a creation or a replacement.
pub fn body(upload: &ShareUpload) -> Value {
    json!({
        "projectId": upload.project_id,
        "projectName": upload.project_name,
        "clientName": upload.client_name,
        "createdBy": upload.created_by,
        "expiresInDays": upload.expires_in_days,
        "pin": upload.pin,
        "locale": upload.locale,
        "appVersion": upload.app_version,
        "engineVersion": upload.engine_version,
        "snapshot": upload.snapshot,
    })
}

impl HttpShares {
    /// Sends the files of a revision and makes it the live one.
    fn complete(&self, created: Created, upload: &ShareUpload) -> AppResult<Published> {
        for f in &upload.files {
            self.request("PUT", &format!("/shares/{}/files/{}?revision={}", created.id, f.name, created.revision)).set("Content-Type", f.content_type).send_bytes(&f.bytes).map_err(failure)?;
        }
        let live: Created = read(self.request("POST", &format!("/shares/{}/publish", created.id)).send_json(json!({ "revision": created.revision })).map_err(failure)?)?;
        Ok(Published { id: live.id, url: created.url, expires_at: live.expires_at, revision: live.revision })
    }
}

impl ShareService for HttpShares {
    fn test(&self) -> AppResult<String> {
        #[derive(Deserialize)]
        struct Pong {
            organization: String,
        }
        Ok(read::<Pong>(self.request("GET", "/ping").call().map_err(failure)?)?.organization)
    }

    fn publish(&self, upload: &ShareUpload) -> AppResult<Published> {
        let created: Created = read(self.request("POST", "/shares").send_json(body(upload)).map_err(failure)?)?;
        self.complete(created, upload)
    }

    fn replace(&self, id: &str, upload: &ShareUpload) -> AppResult<Published> {
        let created: Created = read(self.request("PUT", &format!("/shares/{id}")).send_json(body(upload)).map_err(failure)?)?;
        self.complete(created, upload)
    }

    fn list(&self, project_id: &str) -> AppResult<Vec<RemoteShare>> {
        #[derive(Deserialize)]
        struct Page {
            shares: Vec<Listed>,
        }
        let page: Page = read(self.request("GET", "/shares").query("projectId", project_id).call().map_err(failure)?)?;
        Ok(page.shares.into_iter().map(|s| RemoteShare { id: s.id, status: s.status, expires_at: s.expires_at, revision: s.revision, views: s.views, last_viewed_at: s.last_viewed_at }).collect())
    }

    fn revoke(&self, id: &str) -> AppResult<()> {
        self.request("DELETE", &format!("/shares/{id}")).call().map_err(failure)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::settings::Locale;

    #[test]
    fn the_body_follows_the_service_contract() {
        let upload = ShareUpload {
            project_id: "p1".into(),
            project_name: "Bodega".into(),
            client_name: "Textiles".into(),
            created_by: "Ana".into(),
            expires_in_days: 30,
            pin: Some("4821".into()),
            locale: Locale::Es,
            app_version: "0.3.0".into(),
            engine_version: "1.1.0".into(),
            snapshot: json!({ "schemaVersion": 1 }),
            files: vec![],
        };
        assert_eq!(
            body(&upload),
            json!({ "projectId": "p1", "projectName": "Bodega", "clientName": "Textiles", "createdBy": "Ana", "expiresInDays": 30, "pin": "4821", "locale": "es", "appVersion": "0.3.0", "engineVersion": "1.1.0", "snapshot": { "schemaVersion": 1 } })
        );
        assert!(body(&ShareUpload { pin: None, ..upload })["pin"].is_null());
        let service = HttpShares::new("https://share.example.com/", "key");
        assert_eq!(service.base, "https://share.example.com");
    }

    #[test]
    fn failures_become_errors_the_ui_can_explain() {
        let status = |code: u16| failure(ureq::Error::Status(code, ureq::Response::new(code, "x", "the service said no").unwrap()));
        assert_eq!(status(401).key(), keys::ERROR_SHARE_UNAUTHORIZED);
        assert_eq!(status(404).key(), keys::ERROR_NOT_FOUND_SHARE);
        let e = status(413);
        assert_eq!((e.key(), e.message.params["status"].as_u64(), e.message.params["detail"].as_str()), (keys::ERROR_SHARE_REJECTED, Some(413), Some("the service said no")));
    }
}
