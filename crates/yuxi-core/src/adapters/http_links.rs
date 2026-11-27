//! Follows shared links over HTTP.

use crate::domain::message::{keys, AppError, AppResult};
use crate::ports::links::{LinkResolver, LinkTarget};
use std::io::Read;
use std::time::Duration;

/// How much of the page is read: the preview data of a map page sits in its head.
const MAX_BODY_BYTES: u64 = 600_000;

pub struct HttpLinks;

impl LinkResolver for HttpLinks {
    fn open(&self, url: &str) -> AppResult<LinkTarget> {
        let unreachable = |detail: String| AppError::network(keys::ERROR_LOCATION_LINK_UNREACHABLE).with("detail", detail);
        // A plain browser signature: some link shorteners answer scripts with a page instead of the redirection.
        let response = match ureq::get(url).timeout(Duration::from_secs(20)).set("User-Agent", "Mozilla/5.0").set("Accept-Language", "en").call() {
            Ok(r) => r,
            Err(ureq::Error::Status(status, _)) => return Err(unreachable(format!("HTTP {status}"))),
            Err(e) => return Err(unreachable(e.to_string())),
        };
        let url = response.get_url().to_string();
        let mut bytes = Vec::new();
        // A page cut short or unreadable still leaves the final address to work with.
        let _ = response.into_reader().take(MAX_BODY_BYTES).read_to_end(&mut bytes);
        Ok(LinkTarget { url, body: String::from_utf8_lossy(&bytes).into_owned() })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::map_link;

    #[test]
    #[ignore = "opens a Google Maps page over the network"]
    fn live_place_without_coordinates_in_its_address() {
        // A place given by name: the point is only in the page.
        let located = map_link::locate("https://www.google.com/maps/place/Cali,+Valle+del+Cauca,+Colombia", &HttpLinks).unwrap();
        assert!((3.2..3.7).contains(&located.lat) && (-76.8..-76.2).contains(&located.lon), "{located:?}");
    }
}
