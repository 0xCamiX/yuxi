//! What a coordinate is called: the place, its municipality and department.

use crate::domain::message::AppResult;
use crate::domain::places::NamedPoint;

pub trait PlaceNames: Send + Sync {
    /// `None` where the map has no name for the point (at sea, for example).
    fn name_of(&self, lat: f64, lon: f64) -> AppResult<Option<NamedPoint>>;
}
