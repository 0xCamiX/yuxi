//! The site's map link. Clients rarely know coordinates: they share the place
//! from Google Maps. This reads the point out of that link, following the
//! short links the Share button gives.

use crate::domain::message::{keys, AppError, AppResult};
use crate::ports::links::LinkResolver;
use serde::Serialize;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Located {
    pub lat: f64,
    pub lon: f64,
    /// The link as given, to keep with the project.
    pub url: String,
}

/// Reads a decimal number at the start of `s`; returns it and how many bytes it took.
fn number(s: &str) -> Option<(f64, usize)> {
    let bytes = s.as_bytes();
    let mut i = usize::from(bytes.first() == Some(&b'-'));
    let digits_from = i;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
    }
    if i == digits_from {
        return None;
    }
    if i + 1 < bytes.len() && bytes[i] == b'.' && bytes[i + 1].is_ascii_digit() {
        i += 1;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
    }
    s[..i].parse().ok().map(|v| (v, i))
}

fn valid(lat: f64, lon: f64) -> Option<(f64, f64)> {
    ((-90.0..=90.0).contains(&lat) && (-180.0..=180.0).contains(&lon) && (lat != 0.0 || lon != 0.0)).then_some((lat, lon))
}

/// "lat,lon" at the start of `s`; the comma may be written `%2C` and followed by a space.
fn pair(s: &str) -> Option<(f64, f64)> {
    let (lat, used) = number(s)?;
    let rest = &s[used..];
    let rest = rest.strip_prefix(',').or_else(|| rest.strip_prefix("%2C")).or_else(|| rest.strip_prefix("%2c"))?;
    let rest = rest.trim_start_matches([' ', '+']).trim_start_matches("%20");
    let (lon, _) = number(rest)?;
    valid(lat, lon)
}

/// First "lat,lon" that follows any occurrence of `marker`.
fn pair_after(text: &str, marker: &str) -> Option<(f64, f64)> {
    text.match_indices(marker).find_map(|(i, _)| pair(&text[i + marker.len()..]))
}

/// The pin of a place: `!3d<lat>!4d<lon>`.
fn pin(text: &str) -> Option<(f64, f64)> {
    text.match_indices("!3d").find_map(|(i, _)| {
        let (lat, used) = number(&text[i + 3..])?;
        let (lon, _) = number(text[i + 3 + used..].strip_prefix("!4d")?)?;
        valid(lat, lon)
    })
}

/// Coordinates written in a map address. The pin of the place comes first;
/// the `@lat,lon` of a Google Maps address is only the centre of the view,
/// which can be hundreds of metres away from the place.
pub fn coordinates_in_url(url: &str) -> Option<(f64, f64)> {
    pin(url)
        .or_else(|| ["?q=", "&q=", "?query=", "&query=", "?ll=", "&ll=", "?destination=", "&destination=", "?daddr=", "&daddr=", "?center=", "&center=", "?q=loc:", "&q=loc:"].iter().find_map(|m| pair_after(url, m)))
        .or_else(|| pair_after(url, "/@"))
        .or_else(|| pair_after(url, "/search/"))
        .or_else(|| pair_after(url, "/place/"))
}

/// Coordinates in the page of a place: its pin, or the centre of the preview
/// image the page declares.
pub fn coordinates_in_page(body: &str) -> Option<(f64, f64)> {
    pin(body).or_else(|| ["markers=", "center="].iter().find_map(|m| pair_after(body, m)))
}

fn host_of(url: &str) -> Option<&str> {
    let rest = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://"))?;
    let authority = rest.split(['/', '?', '#']).next()?;
    let host = authority.rsplit('@').next()?.split(':').next()?;
    (!host.is_empty()).then_some(host)
}

/// Whether the address belongs to Google Maps (or to its link shorteners).
/// Nothing else is ever requested.
pub fn is_maps_link(url: &str) -> bool {
    let Some(host) = host_of(url).map(str::to_ascii_lowercase) else { return false };
    let host = host.strip_prefix("www.").unwrap_or(&host);
    let labels: Vec<&str> = host.split('.').collect();
    // google.com, google.com.co, google.es... with or without the `maps.` prefix.
    let google = |l: &[&str]| l.first() == Some(&"google") && (2..=3).contains(&l.len()) && l[1..].iter().all(|x| (2..=3).contains(&x.len()) && x.chars().all(|c| c.is_ascii_lowercase()));
    matches!(host, "maps.app.goo.gl" | "goo.gl" | "g.co" | "maps.apple.com") || google(&labels) || (labels.first() == Some(&"maps") && google(&labels[1..]))
}

fn percent_decoded(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%' && i + 2 < bytes.len()).then(|| s.get(i + 1..i + 3)).flatten().and_then(|h| u8::from_str_radix(h, 16).ok());
        match hex {
            Some(b) => {
                out.push(b);
                i += 3;
            }
            None => {
                out.push(bytes[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Finds the point a shared map link stands for. Links that already carry
/// the coordinates need no network.
pub fn locate(link: &str, resolver: &dyn LinkResolver) -> AppResult<Located> {
    let link = link.trim();
    if !is_maps_link(link) {
        return Err(AppError::validation(keys::ERROR_LOCATION_LINK_NOT_SUPPORTED));
    }
    let found = |(lat, lon): (f64, f64)| Located { lat, lon, url: link.to_string() };
    if let Some(point) = coordinates_in_url(link) {
        return Ok(found(point));
    }
    let target = resolver.open(link)?;
    // A consent or sign-in page keeps the real address, encoded, in its own.
    let address = percent_decoded(&target.url);
    coordinates_in_url(&target.url)
        .or_else(|| coordinates_in_url(&address))
        .or_else(|| coordinates_in_page(&target.body))
        .map(found)
        .ok_or_else(|| AppError::validation(keys::ERROR_LOCATION_LINK_WITHOUT_COORDINATES))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ports::links::LinkTarget;
    use std::sync::Mutex;

    #[derive(Default)]
    struct Stub {
        target: LinkTarget,
        opened: Mutex<Vec<String>>,
    }

    impl LinkResolver for Stub {
        fn open(&self, url: &str) -> AppResult<LinkTarget> {
            self.opened.lock().unwrap().push(url.to_string());
            Ok(self.target.clone())
        }
    }

    #[test]
    fn reads_the_point_out_of_google_maps_addresses() {
        // A place: the pin wins over the centre of the view.
        let place = "https://www.google.com/maps/place/Bodega+Norte/@3.4520,-76.5310,17z/data=!3m1!4b1!4m6!3m5!1s0x8e30a6f0cc4bb3f1:0x1f0fb5e952ae6168!8m2!3d3.4516105!4d-76.5319854!16s";
        assert_eq!(coordinates_in_url(place), Some((3.4516105, -76.5319854)));
        // A dropped pin, a search, a query and a bare view.
        assert_eq!(coordinates_in_url("https://www.google.com/maps/place/3%C2%B027'06.0%22N/@3.4516667,-76.5341554,17z"), Some((3.4516667, -76.5341554)));
        assert_eq!(coordinates_in_url("https://www.google.com/maps/search/3.4516,+-76.5320?entry=tts"), Some((3.4516, -76.532)));
        assert_eq!(coordinates_in_url("https://maps.google.com/?q=3.4516,-76.5320"), Some((3.4516, -76.532)));
        assert_eq!(coordinates_in_url("https://www.google.com/maps/search/?api=1&query=4.6097%2C-74.0817"), Some((4.6097, -74.0817)));
        assert_eq!(coordinates_in_url("https://www.google.com/maps/@4.6097,-74.0817,15z"), Some((4.6097, -74.0817)));
        assert_eq!(coordinates_in_url("https://maps.google.com/maps?ll=-33.45,-70.66&z=12"), Some((-33.45, -70.66)));
        // A place by name says nothing, and neither do numbers out of range or the 0,0 of an empty link.
        assert_eq!(coordinates_in_url("https://www.google.com/maps/place/Bodega+Norte/data=!4m2!3m1!1s0x8e30a6f0:0x1f0f"), None);
        assert_eq!(coordinates_in_url("https://www.google.com/maps/@95.0,-74.0,15z"), None);
        assert_eq!(coordinates_in_url("https://www.google.com/maps/@0,0,2z"), None);
    }

    #[test]
    fn only_map_links_are_followed() {
        for ok in ["https://maps.app.goo.gl/AbCdEf123", "https://goo.gl/maps/xyz", "https://www.google.com/maps/place/x", "https://maps.google.com.co/?q=x", "https://google.es/maps", "http://g.co/kgs/abc"] {
            assert!(is_maps_link(ok), "{ok}");
        }
        for no in ["https://example.com/maps/@3.45,-76.53", "https://google.com.evil.example/maps", "https://maps.app.goo.gl.example.org/x", "ftp://maps.google.com/x", "maps.app.goo.gl/abc", "https://user@evil.example/?https://google.com", ""] {
            assert!(!is_maps_link(no), "{no}");
        }
        let stub = Stub::default();
        assert_eq!(locate("https://example.com/@3.45,-76.53", &stub).unwrap_err().key(), keys::ERROR_LOCATION_LINK_NOT_SUPPORTED);
        assert!(stub.opened.lock().unwrap().is_empty());
    }

    #[test]
    fn short_links_are_opened_and_long_ones_are_not() {
        let long = "https://www.google.com/maps/place/X/@3.45,-76.53,17z/data=!8m2!3d3.4516!4d-76.532";
        let stub = Stub { target: LinkTarget { url: long.into(), body: String::new() }, ..Default::default() };
        let direct = locate(&format!("  {long} "), &stub).unwrap();
        assert_eq!((direct.lat, direct.lon, direct.url.as_str()), (3.4516, -76.532, long));
        assert!(stub.opened.lock().unwrap().is_empty(), "a link with coordinates needs no network");

        // The Share button gives a short link: the redirection carries the point.
        let short = "https://maps.app.goo.gl/AbCdEf123";
        let located = locate(short, &stub).unwrap();
        assert_eq!((located.lat, located.lon, located.url.as_str()), (3.4516, -76.532, short));
        assert_eq!(*stub.opened.lock().unwrap(), [short]);

        // A consent page keeps the address encoded; a place by name only shows the point in its page.
        let consent = Stub { target: LinkTarget { url: "https://consent.google.com/m?continue=https%3A%2F%2Fwww.google.com%2Fmaps%2F%404.6097%2C-74.0817%2C15z".into(), body: String::new() }, ..Default::default() };
        assert_eq!(locate(short, &consent).map(|l| (l.lat, l.lon)).unwrap(), (4.6097, -74.0817));
        let by_name = Stub {
            target: LinkTarget {
                url: "https://www.google.com/maps/place/Bodega/data=!4m2!3m1!1s0x8e30:0x1f".into(),
                body: r#"<meta content="https://maps.google.com/maps/api/staticmap?center=6.2442%2C-75.5812&amp;zoom=16" property="og:image">"#.into(),
            },
            ..Default::default()
        };
        assert_eq!(locate(short, &by_name).map(|l| (l.lat, l.lon)).unwrap(), (6.2442, -75.5812));
        let nothing = Stub { target: LinkTarget { url: "https://www.google.com/maps/place/Bodega".into(), body: "<html></html>".into() }, ..Default::default() };
        assert_eq!(locate(short, &nothing).unwrap_err().key(), keys::ERROR_LOCATION_LINK_WITHOUT_COORDINATES);
    }
}
