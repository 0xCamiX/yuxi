//! Terrain elevation of a coordinate.

use crate::domain::message::AppResult;

pub trait ElevationProvider: Send + Sync {
    /// Metres above sea level.
    fn elevation_m(&self, lat: f64, lon: f64) -> AppResult<f64>;
}
