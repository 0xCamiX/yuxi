//! Source of hourly weather for a coordinate.

use crate::domain::climate::{HourlySeries, WeatherProviderId};
use crate::domain::message::AppResult;

pub trait WeatherProvider: Send + Sync {
    fn id(&self) -> WeatherProviderId;

    /// Whether the data may be used commercially as fetched (a customer key, or
    /// a source that is free for commercial use).
    fn licensed(&self) -> bool;

    /// Valid hours of one calendar year, in local time.
    fn hourly(&self, lat: f64, lon: f64, year: i32) -> AppResult<HourlySeries>;
}
