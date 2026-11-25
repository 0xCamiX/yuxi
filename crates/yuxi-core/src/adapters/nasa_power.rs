//! NASA POWER: hourly reanalysis (MERRA-2) for any point of the globe.
//!
//! It is free for commercial use and needs no key. Its grid is coarser than
//! Open-Meteo's (about 50 km for wind and temperature), so its wind is even
//! more of a regional value: a starting point to correct with site observations.

use crate::domain::climate::{HourlyRecord, HourlySeries, WeatherProviderId};
use crate::domain::message::{keys, AppError, AppResult};
use crate::ports::weather::WeatherProvider;
use serde::Deserialize;
use std::collections::BTreeMap;
use std::time::Duration;

pub const API_URL: &str = "https://power.larc.nasa.gov/api/temporal/hourly/point";
/// Value POWER writes where it has no data.
const FILL_VALUE: f64 = -999.0;

pub struct NasaPower;

/// Request for one calendar year of hourly data in local solar time.
pub fn url(lat: f64, lon: f64, year: i32) -> String {
    format!("{API_URL}?parameters=WS10M,WD10M,T2M,RH2M,ALLSKY_SFC_SW_DWN&community=RE&longitude={lon:.4}&latitude={lat:.4}&start={year}0101&end={year}1231&format=JSON&time-standard=LST")
}

#[derive(Deserialize)]
struct Response {
    geometry: Geometry,
    properties: Properties,
}

#[derive(Deserialize)]
struct Geometry {
    /// Longitude, latitude and elevation of the grid cell.
    coordinates: Vec<Option<f64>>,
}

#[derive(Deserialize)]
struct Properties {
    parameter: Parameters,
}

/// Each parameter is an object keyed by `YYYYMMDDHH`.
#[derive(Deserialize)]
struct Parameters {
    /// Wind speed at 10 m, in m/s.
    #[serde(rename = "WS10M")]
    wind_speed: BTreeMap<String, Option<f64>>,
    /// Temperature at 2 m, in °C.
    #[serde(rename = "T2M")]
    temperature: BTreeMap<String, Option<f64>>,
    /// Wind direction at 10 m, in degrees.
    #[serde(rename = "WD10M", default)]
    wind_direction: BTreeMap<String, Option<f64>>,
    /// Relative humidity at 2 m, in %.
    #[serde(rename = "RH2M", default)]
    humidity: BTreeMap<String, Option<f64>>,
    /// All-sky surface shortwave downward irradiance, in W/m² for hourly data.
    #[serde(rename = "ALLSKY_SFC_SW_DWN", default)]
    solar: BTreeMap<String, Option<f64>>,
}

fn valid(v: Option<&Option<f64>>) -> Option<f64> {
    v.copied().flatten().filter(|x| x.is_finite() && *x > FILL_VALUE + 1.0)
}

/// Turns POWER's hourly response into the common series. Hours without wind
/// or temperature (fill value) are skipped; the other variables may be missing.
pub fn parse(json: &str) -> AppResult<HourlySeries> {
    let r: Response = serde_json::from_str(json).map_err(|e| AppError::network(keys::ERROR_NETWORK_WEATHER_UNEXPECTED).with("detail", e.to_string()))?;
    let p = &r.properties.parameter;
    let coordinate = |i: usize| valid(r.geometry.coordinates.get(i));
    let (Some(lon), Some(lat)) = (coordinate(0), coordinate(1)) else {
        return Err(AppError::network(keys::ERROR_NETWORK_WEATHER_UNEXPECTED).with("detail", "missing coordinates"));
    };
    if p.wind_speed.is_empty() || p.temperature.is_empty() {
        return Err(AppError::network(keys::ERROR_NETWORK_WEATHER_INCOMPLETE));
    }
    let mut hours = Vec::with_capacity(p.wind_speed.len());
    // Keys have a fixed width, so the map's order is chronological.
    for (stamp, wind) in &p.wind_speed {
        let (Some(date), Some(month), Some(hour)) =
            (stamp.get(0..8).and_then(|s| s.parse::<u32>().ok()), stamp.get(4..6).and_then(|s| s.parse::<u32>().ok()), stamp.get(8..10).and_then(|s| s.parse::<u32>().ok()))
        else {
            continue;
        };
        let (Some(wind_ms), Some(temp)) = (valid(Some(wind)), valid(p.temperature.get(stamp))) else { continue };
        hours.push(HourlyRecord {
            date,
            month,
            hour,
            wind_kmh: wind_ms * 3.6,
            temp_c: temp,
            humidity_pct: valid(p.humidity.get(stamp)),
            wind_direction_deg: valid(p.wind_direction.get(stamp)),
            solar_wm2: valid(p.solar.get(stamp)),
        });
    }
    Ok(HourlySeries { lat, lon, elevation_m: coordinate(2), hours })
}

impl WeatherProvider for NasaPower {
    fn id(&self) -> WeatherProviderId {
        WeatherProviderId::NasaPower
    }

    /// POWER data is free for commercial use: there is nothing to license.
    fn licensed(&self) -> bool {
        true
    }

    fn hourly(&self, lat: f64, lon: f64, year: i32) -> AppResult<HourlySeries> {
        // A year of hourly data takes POWER a while to assemble.
        let body = match ureq::get(&url(lat, lon, year)).timeout(Duration::from_secs(120)).call() {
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::climate::summarize;
    use crate::domain::message::ErrorCode;

    /// Two days of March with the same weather as the Open-Meteo test: 6 km/h
    /// by day and 2 by night (in m/s on the wire), from the east. Hour 3 of the
    /// first day has no wind, hour 4 no temperature, and hour 12 lacks the
    /// optional variables.
    fn synthetic_response() -> String {
        let (mut ws, mut wd, mut t, mut rh, mut sw) = (vec![], vec![], vec![], vec![], vec![]);
        for day in 1..=2 {
            for h in 0..24 {
                let stamp = format!("202503{day:02}{h:02}");
                let is_day = (7..18).contains(&h);
                let first = day == 1;
                let wind: f64 = if is_day { 6.0 / 3.6 } else { 2.0 / 3.6 };
                let temp = if h == 14 { 30.0 } else if is_day { 26.0 } else { 18.0 };
                let optional = |v: f64| if first && h == 12 { -999.0 } else { v };
                ws.push(format!("\"{stamp}\":{}", if first && h == 3 { -999.0 } else { wind }));
                t.push(format!("\"{stamp}\":{}", if first && h == 4 { -999.0 } else { temp }));
                wd.push(format!("\"{stamp}\":{}", optional(90.0)));
                rh.push(format!("\"{stamp}\":{}", optional(70.0)));
                sw.push(format!("\"{stamp}\":{}", optional(if (11..15).contains(&h) { 800.0 } else { 0.0 })));
            }
        }
        format!(
            "{{\"type\":\"Feature\",\"geometry\":{{\"type\":\"Point\",\"coordinates\":[-74.072,4.711,2557.0]}},\"properties\":{{\"parameter\":{{\"WS10M\":{{{}}},\"WD10M\":{{{}}},\"T2M\":{{{}}},\"RH2M\":{{{}}},\"ALLSKY_SFC_SW_DWN\":{{{}}}}}}},\"header\":{{\"fill_value\":-999.0}}}}",
            ws.join(","),
            wd.join(","),
            t.join(","),
            rh.join(","),
            sw.join(",")
        )
    }

    #[test]
    fn builds_the_documented_request() {
        assert_eq!(
            url(4.711, -74.072, 2025),
            "https://power.larc.nasa.gov/api/temporal/hourly/point?parameters=WS10M,WD10M,T2M,RH2M,ALLSKY_SFC_SW_DWN&community=RE&longitude=-74.0720&latitude=4.7110&start=20250101&end=20251231&format=JSON&time-standard=LST"
        );
    }

    #[test]
    fn parses_units_fill_values_and_the_grid_cell() {
        let s = parse(&synthetic_response()).unwrap();
        // geometry.coordinates is [longitude, latitude, elevation].
        assert_eq!((s.lat, s.lon, s.elevation_m), (4.711, -74.072, Some(2557.0)));
        // The two hours without wind or temperature are gone.
        assert_eq!(s.hours.len(), 46);
        assert!(!s.hours.iter().any(|h| h.date == 20250301 && (h.hour == 3 || h.hour == 4)));
        let noon = s.hours.iter().find(|h| h.date == 20250301 && h.hour == 12).unwrap();
        assert_eq!((noon.humidity_pct, noon.wind_direction_deg, noon.solar_wm2), (None, None, None));
        // m/s on the wire, km/h in the series.
        let h13 = s.hours.iter().find(|h| h.date == 20250302 && h.hour == 13).unwrap();
        assert!((h13.wind_kmh - 6.0).abs() < 1e-9, "{}", h13.wind_kmh);
        assert_eq!((h13.month, h13.temp_c, h13.humidity_pct, h13.wind_direction_deg, h13.solar_wm2), (3, 26.0, Some(70.0), Some(90.0), Some(800.0)));
        // Chronological order.
        assert!(s.hours.windows(2).all(|w| (w[0].date, w[0].hour) < (w[1].date, w[1].hour)));
    }

    #[test]
    fn feeds_the_same_monthly_summarizer() {
        let c = summarize(&parse(&synthetic_response()).unwrap(), WeatherProviderId::NasaPower, NasaPower.licensed(), 2025, "test").unwrap();
        assert_eq!((c.provider, c.licensed, c.year), (crate::domain::climate::ClimateSource::NasaPower, true, Some(2025)));
        assert_eq!(c.months.len(), 1);
        let m = &c.months[0];
        assert_eq!((m.month, m.day.mean_wind_kmh, m.night.mean_wind_kmh), (3, 6.0, 2.0));
        assert_eq!((m.day.wind_direction_deg, m.day.extreme_temp_c, m.day.solar_radiation_wm2, m.night.solar_radiation_wm2), (90.0, 30.0, 800.0, 0.0));
        assert_eq!(m.day.humidity_pct, 70.0);
        // 11 daytime hours a day, and the night lost the two invalid hours.
        assert_eq!((m.day.hours, m.night.hours), (22, 20));
        assert_eq!(c.elevation_m, Some(2557.0));
    }

    #[test]
    fn rejects_responses_without_the_series() {
        let e = parse("{\"header\":\"The POWER API is unavailable\"}").unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::Network, keys::ERROR_NETWORK_WEATHER_UNEXPECTED));
        let empty = r#"{"geometry":{"coordinates":[-74.0,4.7,2557.0]},"properties":{"parameter":{"WS10M":{},"T2M":{}}}}"#;
        assert_eq!(parse(empty).unwrap_err().key(), keys::ERROR_NETWORK_WEATHER_INCOMPLETE);
        let no_point = r#"{"geometry":{"coordinates":[]},"properties":{"parameter":{"WS10M":{"2025010100":1.0},"T2M":{"2025010100":20.0}}}}"#;
        assert_eq!(parse(no_point).unwrap_err().key(), keys::ERROR_NETWORK_WEATHER_UNEXPECTED);
        // Every hour is fill: a valid but empty series, which the summarizer reports.
        let all_fill = r#"{"geometry":{"coordinates":[-74.0,4.7,-999.0]},"properties":{"parameter":{"WS10M":{"2025010100":-999.0},"T2M":{"2025010100":-999.0}}}}"#;
        let s = parse(all_fill).unwrap();
        assert!(s.hours.is_empty() && s.elevation_m.is_none());
        assert_eq!(summarize(&s, WeatherProviderId::NasaPower, true, 2025, "").unwrap_err().key(), keys::ERROR_NETWORK_WEATHER_NO_VALID_HOURS);
    }

    #[test]
    #[ignore = "queries NASA POWER over the network"]
    fn live_download_of_bogota() {
        let year = crate::clock::last_full_year();
        let series = NasaPower.hourly(4.711, -74.072, year).unwrap();
        let c = summarize(&series, WeatherProviderId::NasaPower, true, year, &crate::clock::now()).unwrap();
        assert_eq!(c.months.len(), 12);
        assert!(c.elevation_m.unwrap() > 1500.0, "{:?}", c.elevation_m);
        for m in &c.months {
            assert!(m.day.mean_wind_kmh > 0.5 && m.day.mean_wind_kmh < 40.0, "{m:?}");
            assert!(m.day.mean_temp_c > 5.0 && m.day.mean_temp_c < 30.0, "{m:?}");
            assert!(m.day.solar_radiation_wm2 > 100.0 && m.day.solar_radiation_wm2 < 1200.0, "{m:?}");
        }
    }
}
