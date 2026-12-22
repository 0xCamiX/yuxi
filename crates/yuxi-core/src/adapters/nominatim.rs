//! Place names from OpenStreetMap, through its public Nominatim service. Its
//! terms ask for one request at a time, a signature that identifies the
//! application and the attribution shown next to the result.

use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::places::{town_named, NamedPoint};
use crate::ports::geocoding::PlaceNames;
use serde::Deserialize;
use std::collections::HashMap;
use std::time::Duration;

const REVERSE_URL: &str = "https://nominatim.openstreetmap.org/reverse";
const USER_AGENT: &str = concat!("ventilation-simulator/", env!("CARGO_PKG_VERSION"), " (desktop app)");

pub struct Nominatim;

fn unavailable(detail: String) -> AppError {
    AppError::network(keys::ERROR_NETWORK_PLACE_UNAVAILABLE).with("detail", detail)
}

/// Reads the answer for the point it was asked about. The level each name comes
/// in varies from one municipality to the next, so it is looked for from the
/// most to the least reliable, and settled with the known towns.
pub fn parse(json: &str, lat: f64, lon: f64) -> AppResult<Option<NamedPoint>> {
    #[derive(Deserialize)]
    struct Reverse {
        #[serde(default)]
        category: String,
        #[serde(default)]
        name: Option<String>,
        /// Values are strings, whatever the key.
        address: Option<HashMap<String, String>>,
        error: Option<serde_json::Value>,
    }
    let r: Reverse = serde_json::from_str(json).map_err(|e| unavailable(e.to_string()))?;
    let Some(address) = r.address else {
        // "Unable to geocode": the service works, the point has no name.
        return if r.error.as_ref().is_some_and(|e| e.is_string()) { Ok(None) } else { Err(unavailable("no address in the answer".into())) };
    };
    let part = |keys: &[&str]| keys.iter().filter_map(|k| address.get(*k)).map(|v| v.trim()).find(|v| !v.is_empty()).map(str::to_string);
    let raw = part(&["county", "city", "town", "municipality", "village"]);
    let town = raw.as_deref().and_then(|name| town_named(name, lat, lon));
    let municipality = town.as_ref().map(|t| t.name.to_string()).or(raw);
    let department = town.as_ref().map(|t| t.department.to_string()).or_else(|| part(&["state"]));
    let other = |v: &String| Some(v) != municipality.as_ref();
    let locality = part(&["industrial", "neighbourhood", "quarter", "suburb", "locality", "hamlet"])
        .filter(other)
        .or_else(|| part(&["village"]).filter(other))
        .or_else(|| part(&["town"]).filter(other));
    let road = part(&["road"]).map(|road| match part(&["house_number"]) {
        Some(number) => format!("{road} # {number}"),
        None => road,
    });
    // A road is part of the address, not the name of the place.
    let name = r.name.map(|n| n.trim().to_string()).filter(|n| !n.is_empty() && r.category != "highway" && Some(n) != municipality.as_ref());
    let address = [road, locality.clone()].into_iter().flatten().collect::<Vec<_>>().join(", ");
    Ok(Some(NamedPoint { name, locality, address, municipality, department }))
}

impl PlaceNames for Nominatim {
    fn name_of(&self, lat: f64, lon: f64) -> AppResult<Option<NamedPoint>> {
        let request = ureq::get(REVERSE_URL)
            .timeout(Duration::from_secs(20))
            .set("User-Agent", USER_AGENT)
            .query("format", "jsonv2")
            .query("lat", &format!("{lat:.6}"))
            .query("lon", &format!("{lon:.6}"))
            .query("zoom", "18")
            .query("addressdetails", "1")
            .query("accept-language", "es");
        let body = match request.call() {
            Ok(r) => r.into_string().map_err(|e| unavailable(e.to_string()))?,
            Err(ureq::Error::Status(status, _)) => return Err(unavailable(format!("HTTP {status}"))),
            Err(e) => return Err(unavailable(e.to_string())),
        };
        parse(&body, lat, lon)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(category: &str, name: &str, address: serde_json::Value, lat: f64, lon: f64) -> NamedPoint {
        parse(&serde_json::json!({"category": category, "name": name, "address": address}).to_string(), lat, lon).unwrap().unwrap()
    }

    #[test]
    fn reads_the_municipality_wherever_the_answer_puts_it() {
        // Answers of the service for real points, shortened.
        let p = read("amenity", "Institución Educativa La Merced", serde_json::json!({"house_number": "2-50", "road": "Calle 3", "neighbourhood": "Centro Mosquera", "town": "Mosquera", "state": "Cundinamarca"}), 4.706, -74.23);
        assert_eq!(
            p,
            NamedPoint {
                name: Some("Institución Educativa La Merced".into()),
                locality: Some("Centro Mosquera".into()),
                address: "Calle 3 # 2-50, Centro Mosquera".into(),
                municipality: Some("Mosquera".into()),
                department: Some("Cundinamarca".into()),
            }
        );
        // The city is a district; the county is the municipality. A road does not name the place.
        let p = read("highway", "Vía Bucaramanga - Barrancabermeja", serde_json::json!({"road": "Vía Bucaramanga - Barrancabermeja", "neighbourhood": "El Retén", "city": "Comuna 7 de Barrancabermeja", "municipality": "Perímetro Urbano de Barrancabermeja", "county": "Barrancabermeja", "state": "Santander"}), 7.0469, -73.8164);
        assert_eq!((p.name.as_deref(), p.municipality.as_deref()), (None, Some("Barrancabermeja")));
        // The town is a village of the city; the official name becomes the one in the list.
        let p = read("amenity", "Primex", serde_json::json!({"road": "Vía Mamonal", "industrial": "Ecopetrol", "town": "Pasacaballos", "city": "Cartagena de Indias", "state": "Bolívar"}), 10.32, -75.50);
        assert_eq!((p.municipality.as_deref(), p.locality.as_deref()), (Some("Cartagena"), Some("Ecopetrol")));
        let p = read("leisure", "", serde_json::json!({"road": "Carrera 81C", "neighbourhood": "Modelia", "city": "Bogotá ciudad", "state": "Bogotá, Distrito Capital"}), 4.67, -74.12);
        assert_eq!((p.name.as_deref(), p.municipality.as_deref(), p.department.as_deref()), (None, Some("Bogotá"), Some("Bogotá D. C.")));
        // A municipality out of the list keeps its own name.
        let p = read("place", "La Primavera", serde_json::json!({"locality": "La Primavera", "town": "Calima", "state": "Valle del Cauca"}), 3.95, -76.45);
        assert_eq!((p.name.as_deref(), p.municipality.as_deref(), p.department.as_deref()), (Some("La Primavera"), Some("Calima"), Some("Valle del Cauca")));
    }

    #[test]
    fn a_point_without_a_name_is_not_an_error_and_a_broken_answer_is() {
        assert_eq!(parse(r#"{"error":"Unable to geocode"}"#, 5.0, -79.5).unwrap(), None);
        for bad in ["not json", "{}", r#"{"error":{"code":500}}"#] {
            assert_eq!(parse(bad, 5.0, -79.5).unwrap_err().key(), keys::ERROR_NETWORK_PLACE_UNAVAILABLE);
        }
    }

    #[test]
    #[ignore = "asks the service over the network"]
    fn live_name_of_a_town_centre() {
        let p = Nominatim.name_of(3.585, -76.495).unwrap().unwrap();
        assert_eq!((p.municipality.as_deref(), p.department.as_deref()), (Some("Yumbo"), Some("Valle del Cauca")));
    }
}
