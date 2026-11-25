//! The only place that reads the system clock, so the domain stays pure.

use chrono::Datelike;

/// Local timestamp as stored everywhere: `2026-11-09T14:03:27`.
pub fn now() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

/// Last complete calendar year: the period weather series are downloaded for.
pub fn last_full_year() -> i32 {
    chrono::Local::now().year() - 1
}

/// Compact local timestamp for file names: `20261109-140327`.
pub fn file_stamp() -> String {
    chrono::Local::now().format("%Y%m%d-%H%M%S").to_string()
}
