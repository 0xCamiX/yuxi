//! Traits the application needs from the outside world.

pub mod ai;
pub mod elevation;
pub mod geocoding;
pub mod links;
pub mod repository;
pub mod secrets;
pub mod share;
pub mod weather;

use crate::domain::message::AppResult;
use crate::domain::settings::{AiSettings, ShareSettings, WeatherSettings};

/// Builds the active providers from the settings. The application asks for one
/// each time it needs it, so a change of settings applies to the next call.
pub trait ProviderFactory: Send + Sync {
    /// Gateway for the configured AI mode, authenticated with `credential`.
    fn ai(&self, settings: &AiSettings, credential: &str) -> AppResult<Box<dyn ai::AiGateway>>;
    fn weather(&self, settings: &WeatherSettings) -> Box<dyn weather::WeatherProvider>;
    fn elevation(&self, settings: &WeatherSettings) -> Box<dyn elevation::ElevationProvider>;
    /// Names a coordinate: place, municipality and department.
    fn place_names(&self) -> Box<dyn geocoding::PlaceNames>;
    /// Opens the map links clients share to locate the site.
    fn links(&self) -> Box<dyn links::LinkResolver>;
    /// The service that hosts shared links, authenticated with the organization's `key`.
    fn share(&self, settings: &ShareSettings, key: &str) -> AppResult<Box<dyn share::ShareService>>;
}
