//! Sharing a project with a link: what the advisor chooses, what leaves the
//! computer and what is remembered about each link.
//!
//! The link opens a read-only page for the client. What it shows is a
//! snapshot: a self-contained copy of the results, built field by field, so
//! nothing private travels by accident and a link keeps opening whatever
//! version of the app published it.

use super::building::{BuildingModel, UseType};
use super::catalog::{AchRange, TurbineModel};
use super::message::{keys, AppError, AppResult, Message};
use super::project::{InstalledFanUnits, Proposal, ProposalStatus, Scenario};
use super::settings::{Branding, Locale};
use serde::{Deserialize, Serialize};

/// Version of the snapshot's shape. The page of the client reads this one and
/// the ones before it.
pub const SNAPSHOT_SCHEMA_VERSION: u32 = 1;
/// Longest life of a link, in days.
pub const MAX_EXPIRY_DAYS: u32 = 365;
/// Largest file the service accepts in one request.
pub const MAX_FILE_BYTES: usize = 4_000_000;

/// Names of the files that travel next to the snapshot.
pub mod files {
    pub const FIELD_CURRENT: &str = "field-current.json";
    pub const FIELD_PROPOSED: &str = "field-proposed.json";
    pub const REPORT: &str = "report.pdf";
    pub const PREVIEW: &str = "preview.jpg";
}

/// What the advisor decides when publishing a link.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ShareOptions {
    /// Days until the link stops opening.
    pub expires_in_days: u32,
    /// Digits the client must type to open the link; `None` for none.
    #[serde(default)]
    pub pin: Option<String>,
    /// Prices and the quote of the proposal.
    #[serde(default)]
    pub include_prices: bool,
    /// The other proposals of the project, side by side.
    #[serde(default)]
    pub include_options: bool,
    /// The last PDF report generated for the project.
    #[serde(default)]
    pub include_report: bool,
    /// Language the page opens in.
    pub locale: Locale,
}

impl ShareOptions {
    pub fn validate(&self) -> AppResult<()> {
        if !(1..=MAX_EXPIRY_DAYS).contains(&self.expires_in_days) {
            return Err(AppError::validation(keys::ERROR_SHARE_EXPIRY_OUT_OF_RANGE).with("max", MAX_EXPIRY_DAYS));
        }
        if let Some(pin) = &self.pin {
            if !(4..=8).contains(&pin.len()) || !pin.chars().all(|c| c.is_ascii_digit()) {
                return Err(AppError::validation(keys::ERROR_SHARE_PIN_INVALID));
            }
        }
        Ok(())
    }
}

/// The little of the project a client page needs.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SharedProject {
    pub name: String,
    /// Name of the client; never their contact details.
    pub client: String,
    pub city: String,
    #[serde(rename = "use")]
    pub use_type: UseType,
    pub altitude_m: f64,
}

/// One line of what a proposal installs.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SharedItem {
    pub name: String,
    pub quantity: u32,
}

/// One of the other proposals of the project, as it compares.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SharedOption {
    pub id: String,
    /// User-given title; empty means the page composes one from the items.
    pub title: String,
    pub status: ProposalStatus,
    pub turbines: Vec<SharedItem>,
    /// Name of the roof coating, if it applies one.
    pub coating: Option<String>,
    pub coating_area_m2: f64,
    /// Air supply fans it adds in the walls, and the air they blow in together (m³/h).
    #[serde(default)]
    pub supply_fans: u32,
    #[serde(default)]
    pub supply_flow_m3h: f64,
    /// Fans already on site it stops or turns around.
    #[serde(default)]
    pub installed_fans: InstalledFanUnits,
    pub ach: Option<f64>,
    pub indoor_temp_c: Option<f64>,
    pub roof_surface_temp_c: Option<f64>,
    pub meets_design: bool,
    /// Only with prices included.
    pub cost: Option<f64>,
    /// The cost has the labour in it.
    #[serde(default)]
    pub includes_labor: bool,
}

/// Everything the page of the client shows. `T`, `P` and `F` are the engine's
/// results, the report's view of the proposal and of its phases, kept generic
/// so this module stays free of the engine.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ShareSnapshot<T, P, F> {
    pub schema_version: u32,
    pub app_version: String,
    pub engine_version: String,
    pub generated_at: String,
    pub locale: Locale,
    pub currency: String,
    pub branding: Branding,
    pub project: SharedProject,
    pub model: BuildingModel,
    pub scenarios: Vec<Scenario>,
    pub design_scenario_id: Option<String>,
    pub target_ach: f64,
    pub ach_range: AchRange,
    pub current: Vec<T>,
    pub proposed: Option<Vec<T>>,
    /// The proposal as the 3D view draws it.
    pub proposal: Option<Proposal>,
    /// The same proposal as the report describes it.
    pub proposal_details: Option<P>,
    /// Phase 1, phase 2 and the complete project, when it is installed in two phases.
    pub phases: Option<F>,
    /// Catalog data of the turbine models the proposal uses.
    pub turbines: Vec<TurbineModel>,
    /// The building today in the design scenario, to compare the options with.
    pub options: Option<Vec<SharedOption>>,
    pub prices_included: bool,
    pub warnings: Vec<Message>,
    /// Names of the files that travel with the snapshot (see [`files`]).
    pub files: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ShareStatus {
    Active,
    Expired,
    Revoked,
}

/// A link the installation published, as it remembers it. The address is
/// only known here: the service keeps a hash of it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ShareLink {
    pub id: String,
    pub project_id: String,
    pub url: String,
    /// Proposal the link shows; `None` when it only shows the building today.
    pub proposal_id: Option<String>,
    pub created_by: String,
    pub created_at: String,
    pub updated_at: String,
    pub expires_at: String,
    /// Grows each time the content of the link is replaced.
    pub revision: u32,
    pub has_pin: bool,
    pub include_prices: bool,
    pub include_options: bool,
    pub include_report: bool,
    pub locale: Locale,
    pub status: ShareStatus,
    /// Times the client opened it and the last time; `None` until the service answers.
    #[serde(default)]
    pub views: Option<u32>,
    #[serde(default)]
    pub last_viewed_at: Option<String>,
}

impl ShareLink {
    /// The status as of `now` (`yyyy-mm-ddThh:mm:ss`): a link past its date is expired even offline.
    pub fn status_at(&self, now: &str) -> ShareStatus {
        match self.status {
            ShareStatus::Active if self.expires_at.as_str() <= now => ShareStatus::Expired,
            other => other,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn options() -> ShareOptions {
        ShareOptions { expires_in_days: 30, pin: None, include_prices: false, include_options: true, include_report: true, locale: Locale::Es }
    }

    #[test]
    fn options_validate_expiry_and_pin() {
        assert!(options().validate().is_ok());
        for days in [0, 366] {
            let e = ShareOptions { expires_in_days: days, ..options() }.validate().unwrap_err();
            assert_eq!((e.key(), e.message.params["max"].as_u64()), (keys::ERROR_SHARE_EXPIRY_OUT_OF_RANGE, Some(365)));
        }
        for pin in ["123", "123456789", "12a4", ""] {
            assert_eq!(ShareOptions { pin: Some(pin.into()), ..options() }.validate().unwrap_err().key(), keys::ERROR_SHARE_PIN_INVALID, "{pin}");
        }
        assert!(ShareOptions { pin: Some("4821".into()), ..options() }.validate().is_ok());
        let v = serde_json::to_value(options()).unwrap();
        assert_eq!((&v["expiresInDays"], &v["includeOptions"], &v["locale"]), (&serde_json::json!(30), &serde_json::json!(true), &serde_json::json!("es")));
    }

    #[test]
    fn a_link_expires_by_its_date() {
        let link = ShareLink {
            id: "s1".into(),
            project_id: "p1".into(),
            url: "https://share.test/s/abc".into(),
            proposal_id: Some("P1".into()),
            created_by: "Ana".into(),
            created_at: "2026-11-01T10:00:00".into(),
            updated_at: "2026-11-01T10:00:00".into(),
            expires_at: "2026-12-01T10:00:00".into(),
            revision: 1,
            has_pin: false,
            include_prices: false,
            include_options: false,
            include_report: true,
            locale: Locale::Es,
            status: ShareStatus::Active,
            views: None,
            last_viewed_at: None,
        };
        assert_eq!(link.status_at("2026-11-15T00:00:00"), ShareStatus::Active);
        assert_eq!(link.status_at("2026-12-01T10:00:00"), ShareStatus::Expired);
        assert_eq!(ShareLink { status: ShareStatus::Revoked, ..link.clone() }.status_at("2026-11-15T00:00:00"), ShareStatus::Revoked);
        let v = serde_json::to_value(&link).unwrap();
        assert_eq!((&v["status"], &v["hasPin"], &v["proposalId"]), (&serde_json::json!("active"), &serde_json::json!(false), &serde_json::json!("P1")));
        assert!(v["views"].is_null());
    }
}
