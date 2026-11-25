//! Open-Meteo: hourly historical weather (reanalysis) and terrain elevation.
//!
//! The wind comes from a grid of about 30 km: it is a starting point and must
//! remain correctable by hand with what is observed on site.

use crate::domain::climate::{HourlyRecord, HourlySeries, WeatherProviderId};
use crate::domain::message::{keys, AppError, AppResult};
use crate::ports::elevation::ElevationProvider;
use crate::ports::weather::WeatherProvider;
use serde::Deserialize;
use std::time::Duration;

/// Free Open-Meteo endpoint: evaluation and non-commercial use only.
pub const FREE_ARCHIVE_URL: &str = "https://archive-api.open-meteo.com/v1/archive";
/// Endpoint of the commercial plan; requires a key.
pub const CUSTOMER_ARCHIVE_URL: &str = "https://customer-archive-api.open-meteo.com/v1/archive";
/// Elevation from a 90 m digital elevation model.
pub const FREE_ELEVATION_URL: &str = "https://api.open-meteo.com/v1/elevation";
pub const CUSTOMER_ELEVATION_URL: &str = "https://customer-api.open-meteo.com/v1/elevation";

pub struct OpenMeteo {
    /// Key of the commercial plan; `None` uses the free endpoints.
    api_key: Option<String>,
}

impl OpenMeteo {
    pub fn new(api_key: &str) -> Self {
        let key = api_key.trim();
        OpenMeteo { api_key: (!key.is_empty()).then(|| key.to_string()) }
    }

    fn archive_url(&self) -> &'static str {
        if self.api_key.is_some() {
            CUSTOMER_ARCHIVE_URL
        } else {
            FREE_ARCHIVE_URL
        }
    }

    fn elevation_url(&self) -> &'static str {
        if self.api_key.is_some() {
            CUSTOMER_ELEVATION_URL
        } else {
            FREE_ELEVATION_URL
        }
    }
}

#[derive(Deserialize)]
struct ArchiveResponse {
    latitude: f64,
    longitude: f64,
    elevation: Option<f64>,
    hourly: Hourly,
}

#[derive(Deserialize)]
struct Hourly {
    time: Vec<String>,
    temperature_2m: Vec<Option<f64>>,
    relative_humidity_2m: Vec<Option<f64>>,
    wind_speed_10m: Vec<Option<f64>>,
    wind_direction_10m: Vec<Option<f64>>,
    shortwave_radiation: Vec<Option<f64>>,
}

/// Turns Open-Meteo's hourly response (with `timezone=auto`, that is, local
/// hours) into the common series. Hours without wind or temperature are skipped.
pub fn parse(json: &str) -> AppResult<HourlySeries> {
    let r: ArchiveResponse = serde_json::from_str(json).map_err(|e| AppError::network(keys::ERROR_NETWORK_WEATHER_UNEXPECTED).with("detail", e.to_string()))?;
    let h = &r.hourly;
    let n = h.time.len();
    if n == 0 || [h.temperature_2m.len(), h.wind_speed_10m.len(), h.wind_direction_10m.len(), h.shortwave_radiation.len(), h.relative_humidity_2m.len()].iter().any(|&l| l != n) {
        return Err(AppError::network(keys::ERROR_NETWORK_WEATHER_INCOMPLETE));
    }
    let mut hours = Vec::with_capacity(n);
    for i in 0..n {
        // Format "2025-03-14T13:00".
        let t = &h.time[i];
        let (Some(month), Some(hour)) = (t.get(5..7).and_then(|s| s.parse::<u32>().ok()), t.get(11..13).and_then(|s| s.parse::<u32>().ok())) else {
            continue;
        };
        let (Some(wind), Some(temp)) = (h.wind_speed_10m[i], h.temperature_2m[i]) else { continue };
        let date = t.get(0..10).and_then(|d| d.replace('-', "").parse::<u32>().ok()).unwrap_or(0);
        hours.push(HourlyRecord {
            date,
            month,
            hour,
            wind_kmh: wind,
            temp_c: temp,
            humidity_pct: h.relative_humidity_2m[i],
            wind_direction_deg: h.wind_direction_10m[i],
            solar_wm2: h.shortwave_radiation[i],
        });
    }
    Ok(HourlySeries { lat: r.latitude, lon: r.longitude, elevation_m: r.elevation, hours })
}

/// Reads `{"elevation":[2557.0]}`.
pub fn parse_elevation(json: &str) -> AppResult<f64> {
    #[derive(Deserialize)]
    struct ElevationResponse {
        elevation: Vec<Option<f64>>,
    }
    let unavailable = |detail: String| AppError::network(keys::ERROR_NETWORK_ELEVATION_UNAVAILABLE).with("detail", detail);
    let r: ElevationResponse = serde_json::from_str(json).map_err(|e| unavailable(e.to_string()))?;
    r.elevation.first().copied().flatten().filter(|e| e.is_finite()).ok_or_else(|| unavailable("no elevation for this point".to_string()))
}

impl WeatherProvider for OpenMeteo {
    fn id(&self) -> WeatherProviderId {
        WeatherProviderId::OpenMeteo
    }

    fn licensed(&self) -> bool {
        self.api_key.is_some()
    }

    fn hourly(&self, lat: f64, lon: f64, year: i32) -> AppResult<HourlySeries> {
        let mut request = ureq::get(self.archive_url())
            .timeout(Duration::from_secs(45))
            .query("latitude", &format!("{lat:.4}"))
            .query("longitude", &format!("{lon:.4}"))
            .query("start_date", &format!("{year}-01-01"))
            .query("end_date", &format!("{year}-12-31"))
            .query("hourly", "temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,shortwave_radiation")
            .query("wind_speed_unit", "kmh")
            .query("timezone", "auto");
        if let Some(key) = &self.api_key {
            request = request.query("apikey", key);
        }
        let body = match request.call() {
            Ok(r) => r.into_string().map_err(|e| AppError::network(keys::ERROR_NETWORK_WEATHER_UNREACHABLE).with("detail", e.to_string()))?,
            Err(ureq::Error::Status(status, r)) => {
                let detail = r.into_string().unwrap_or_default();
                return Err(AppError::network(keys::ERROR_NETWORK_WEATHER_STATUS).with("status", status).with("detail", detail.chars().take(200).collect::<String>()));
            }
            Err(e) => return Err(AppError::network(keys::ERROR_NETWORK_WEATHER_UNREACHABLE).with("detail", e.to_string())),
        };
        parse(&body)
    }
}

impl ElevationProvider for OpenMeteo {
    fn elevation_m(&self, lat: f64, lon: f64) -> AppResult<f64> {
        let mut request = ureq::get(self.elevation_url()).timeout(Duration::from_secs(20)).query("latitude", &format!("{lat:.5}")).query("longitude", &format!("{lon:.5}"));
        if let Some(key) = &self.api_key {
            request = request.query("apikey", key);
        }
        let unavailable = |detail: String| AppError::network(keys::ERROR_NETWORK_ELEVATION_UNAVAILABLE).with("detail", detail);
        let body = match request.call() {
            Ok(r) => r.into_string().map_err(|e| unavailable(e.to_string()))?,
            Err(ureq::Error::Status(status, r)) => return Err(unavailable(format!("{status}: {}", r.into_string().unwrap_or_default().chars().take(200).collect::<String>()))),
            Err(e) => return Err(unavailable(e.to_string())),
        };
        parse_elevation(&body)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::climate::summarize;
    use crate::domain::message::ErrorCode;

    fn synthetic_response() -> String {
        // Two days of March: wind of 6 km/h by day and 2 by night, from the east.
        let mut time = vec![];
        let (mut t, mut hr, mut v, mut d, mut rad) = (vec![], vec![], vec![], vec![], vec![]);
        for day in 1..=2 {
            for h in 0..24 {
                time.push(format!("\"2025-03-{day:02}T{h:02}:00\""));
                let is_day = (7..18).contains(&h);
                t.push(if h == 14 { 30.0 } else if is_day { 26.0 } else { 18.0 });
                hr.push(70.0);
                v.push(if is_day { 6.0 } else { 2.0 });
                d.push(90.0);
                rad.push(if (11..15).contains(&h) { 800.0 } else { 0.0 });
            }
        }
        let list = |x: &[f64]| x.iter().map(|n| n.to_string()).collect::<Vec<_>>().join(",");
        format!(
            "{{\"latitude\":4.6,\"longitude\":-74.1,\"elevation\":2582.0,\"hourly\":{{\"time\":[{}],\"temperature_2m\":[{}],\"relative_humidity_2m\":[{}],\"wind_speed_10m\":[{}],\"wind_direction_10m\":[{}],\"shortwave_radiation\":[{}]}}}}",
            time.join(","),
            list(&t),
            list(&hr),
            list(&v),
            list(&d),
            list(&rad)
        )
    }

    #[test]
    fn summarizes_by_month_and_period() {
        let series = parse(&synthetic_response()).unwrap();
        assert_eq!(series.hours.len(), 48);
        assert_eq!((series.hours[0].date, series.hours[0].month, series.hours[0].hour), (20250301, 3, 0));
        // The parsed response is exactly the series the domain summarizer is tested with.
        assert_eq!(series, crate::domain::climate::tests::synthetic_series());
        let c = summarize(&series, WeatherProviderId::OpenMeteo, false, 2025, "test").unwrap();
        assert_eq!(c.months.len(), 1);
        let m = &c.months[0];
        assert_eq!(m.month, 3);
        assert_eq!(m.day.mean_wind_kmh, 6.0);
        assert_eq!(m.night.mean_wind_kmh, 2.0);
        assert_eq!(m.day.wind_direction_deg, 90.0);
        assert_eq!(m.day.extreme_temp_c, 30.0);
        assert_eq!(m.day.solar_radiation_wm2, 800.0);
        assert_eq!(m.night.solar_radiation_wm2, 0.0);
        assert_eq!(c.elevation_m, Some(2582.0));
    }

    #[test]
    fn skips_hours_without_wind_or_temperature_and_rejects_broken_responses() {
        let json = r#"{"latitude":4.6,"longitude":-74.1,"elevation":null,"hourly":{
            "time":["2025-03-01T12:00","2025-03-01T13:00","2025-03-01T14:00","garbage"],
            "temperature_2m":[25.0,null,27.0,20.0],"relative_humidity_2m":[null,60.0,61.0,62.0],
            "wind_speed_10m":[5.0,6.0,null,7.0],"wind_direction_10m":[null,90.0,90.0,90.0],"shortwave_radiation":[700.0,null,710.0,0.0]}}"#;
        let s = parse(json).unwrap();
        assert_eq!(s.hours.len(), 1);
        assert_eq!((s.hours[0].hour, s.hours[0].humidity_pct, s.hours[0].wind_direction_deg, s.hours[0].solar_wm2), (12, None, None, Some(700.0)));
        assert_eq!(s.elevation_m, None);

        let e = parse("{\"error\":true,\"reason\":\"Invalid date\"}").unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::Network, keys::ERROR_NETWORK_WEATHER_UNEXPECTED));
        let uneven = r#"{"latitude":1.0,"longitude":1.0,"hourly":{"time":["2025-03-01T12:00"],"temperature_2m":[],"relative_humidity_2m":[],"wind_speed_10m":[],"wind_direction_10m":[],"shortwave_radiation":[]}}"#;
        assert_eq!(parse(uneven).unwrap_err().key(), keys::ERROR_NETWORK_WEATHER_INCOMPLETE);
    }

    #[test]
    fn a_key_switches_to_the_customer_endpoints() {
        let free = OpenMeteo::new("  ");
        assert!(!free.licensed());
        assert_eq!((free.archive_url(), free.elevation_url()), (FREE_ARCHIVE_URL, FREE_ELEVATION_URL));
        let paid = OpenMeteo::new(" key-123 ");
        assert!(paid.licensed());
        assert_eq!((paid.archive_url(), paid.elevation_url()), (CUSTOMER_ARCHIVE_URL, CUSTOMER_ELEVATION_URL));
        assert_eq!(paid.api_key.as_deref(), Some("key-123"));
        assert_eq!(WeatherProvider::id(&paid), WeatherProviderId::OpenMeteo);
    }

    #[test]
    fn reads_the_elevation_response() {
        assert_eq!(parse_elevation("{\"elevation\":[2557.0]}").unwrap(), 2557.0);
        for bad in ["{\"elevation\":[]}", "{\"elevation\":[null]}", "{\"error\":true}", "not json"] {
            let e = parse_elevation(bad).unwrap_err();
            assert_eq!((e.code, e.key()), (ErrorCode::Network, keys::ERROR_NETWORK_ELEVATION_UNAVAILABLE), "{bad}");
        }
    }

    #[test]
    #[ignore = "queries Open-Meteo over the network"]
    fn live_download_of_bogota() {
        let series = OpenMeteo::new("").hourly(4.711, -74.072, crate::clock::last_full_year()).unwrap();
        let c = summarize(&series, WeatherProviderId::OpenMeteo, false, crate::clock::last_full_year(), &crate::clock::now()).unwrap();
        assert_eq!(c.months.len(), 12);
        assert!(c.elevation_m.unwrap() > 2000.0);
        for m in &c.months {
            assert!(m.day.mean_wind_kmh > 0.5 && m.day.mean_wind_kmh < 40.0);
        }
    }

    #[test]
    #[ignore = "queries the Open-Meteo elevation API over the network"]
    fn live_elevation_of_bogota() {
        let e = OpenMeteo::new("").elevation_m(4.711, -74.072).unwrap();
        assert!(e > 2400.0 && e < 2800.0, "{e}");
    }
}
