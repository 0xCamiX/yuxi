//! Site climate: the monthly summary of an hourly series and the generation of
//! the calm, mean-wind and high-wind scenarios.
//!
//! Reanalysis wind comes from a grid tens of kilometres wide: it is a starting
//! point that the advisor must be able to correct with what is observed on site.

use super::message::{keys, AppError, AppResult};
use super::project::{Scenario, ScenarioKind};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum WeatherProviderId {
    OpenMeteo,
    /// The default: open data that a paid study may use without a key.
    #[default]
    NasaPower,
}

impl WeatherProviderId {
    /// In the order they are offered, the default first.
    pub const ALL: [WeatherProviderId; 2] = [WeatherProviderId::NasaPower, WeatherProviderId::OpenMeteo];
}

/// Where a project's climate came from.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ClimateSource {
    OpenMeteo,
    NasaPower,
    /// Offline monthly averages of a preset city.
    CityPreset,
}

impl From<WeatherProviderId> for ClimateSource {
    fn from(id: WeatherProviderId) -> Self {
        match id {
            WeatherProviderId::OpenMeteo => ClimateSource::OpenMeteo,
            WeatherProviderId::NasaPower => ClimateSource::NasaPower,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct PeriodSummary {
    pub mean_wind_kmh: f64,
    pub p10_wind_kmh: f64,
    pub p50_wind_kmh: f64,
    pub p90_wind_kmh: f64,
    /// Bearing the wind blows from most often (weighted by speed).
    pub wind_direction_deg: f64,
    pub mean_temp_c: f64,
    /// Mean of each day's highest temperature in the period (lowest at night).
    pub extreme_temp_c: f64,
    /// Mean global horizontal radiation between 11:00 and 14:59 (zero at night).
    pub solar_radiation_wm2: f64,
    pub humidity_pct: f64,
    pub hours: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ClimateMonth {
    pub month: u32,
    /// From 7:00 to 17:59, local time.
    pub day: PeriodSummary,
    /// From 19:00 to 5:59.
    pub night: PeriodSummary,
}

/// City averages to work offline.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CityClimate {
    pub city: String,
    pub calm_month_wind_kmh: f64,
    pub windy_month_wind_kmh: f64,
    pub typical_max_temp_c: f64,
    pub mean_temp_c: f64,
    pub typical_solar_wm2: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Climate {
    pub provider: ClimateSource,
    /// `true` when the data may be used commercially without a further licence:
    /// Open-Meteo called with a customer key, or NASA POWER.
    pub licensed: bool,
    pub fetched_at: String,
    /// Calendar year of the hourly series; `None` for city presets.
    pub year: Option<i32>,
    pub lat: f64,
    pub lon: f64,
    pub elevation_m: Option<f64>,
    #[serde(default)]
    pub months: Vec<ClimateMonth>,
    #[serde(default)]
    pub city: Option<CityClimate>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CityPreset {
    pub name: &'static str,
    pub lat: f64,
    pub lon: f64,
    pub altitude_m: f64,
    #[serde(skip)]
    pub calm_month_wind_kmh: f64,
    #[serde(skip)]
    pub windy_month_wind_kmh: f64,
    #[serde(skip)]
    pub typical_max_temp_c: f64,
    #[serde(skip)]
    pub mean_temp_c: f64,
}

/// Cities with wind documented in the design (monthly means at 10 m from
/// Weather Spark). Temperatures are approximate typical values.
pub fn city_presets() -> Vec<CityPreset> {
    let c = |name, lat, lon, altitude_m, calm, windy, tmax, tmean| CityPreset {
        name,
        lat,
        lon,
        altitude_m,
        calm_month_wind_kmh: calm,
        windy_month_wind_kmh: windy,
        typical_max_temp_c: tmax,
        mean_temp_c: tmean,
    };
    vec![
        c("Bogotá", 4.711, -74.072, 2600.0, 4.3, 7.8, 19.5, 14.0),
        c("Medellín", 6.244, -75.581, 1495.0, 2.4, 3.1, 28.0, 22.5),
        c("Cali", 3.452, -76.532, 1000.0, 4.2, 6.3, 30.0, 24.5),
        c("Barranquilla", 10.969, -74.781, 18.0, 11.6, 24.0, 32.5, 28.0),
    ]
}

/// Offline climate of a preset city. `fetched_at` is the timestamp to record.
pub fn city_climate(name: &str, fetched_at: &str) -> Option<Climate> {
    let c = city_presets().into_iter().find(|c| c.name.eq_ignore_ascii_case(name) || without_accents(c.name) == without_accents(name))?;
    Some(Climate {
        provider: ClimateSource::CityPreset,
        licensed: false,
        fetched_at: fetched_at.to_string(),
        year: None,
        lat: c.lat,
        lon: c.lon,
        elevation_m: Some(c.altitude_m),
        months: vec![],
        city: Some(CityClimate {
            city: c.name.into(),
            calm_month_wind_kmh: c.calm_month_wind_kmh,
            windy_month_wind_kmh: c.windy_month_wind_kmh,
            typical_max_temp_c: c.typical_max_temp_c,
            mean_temp_c: c.mean_temp_c,
            typical_solar_wm2: 750.0,
        }),
    })
}

fn without_accents(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .map(|c| match c {
            'á' => 'a',
            'é' => 'e',
            'í' => 'i',
            'ó' => 'o',
            'ú' => 'u',
            o => o,
        })
        .collect()
}

/// One hour of a weather series, in local time.
#[derive(Clone, Debug, PartialEq)]
pub struct HourlyRecord {
    /// Calendar date as `yyyymmdd`.
    pub date: u32,
    pub month: u32,
    pub hour: u32,
    pub wind_kmh: f64,
    pub temp_c: f64,
    pub humidity_pct: Option<f64>,
    pub wind_direction_deg: Option<f64>,
    pub solar_wm2: Option<f64>,
}

/// What every weather provider returns: the valid hours of one year at the
/// grid point nearest to the coordinate.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct HourlySeries {
    pub lat: f64,
    pub lon: f64,
    pub elevation_m: Option<f64>,
    pub hours: Vec<HourlyRecord>,
}

#[derive(Default)]
struct Accumulator {
    wind: Vec<f64>,
    temp: Vec<f64>,
    humidity: Vec<f64>,
    solar: Vec<f64>,
    // Vector sum of directions, weighted by speed.
    east: f64,
    north: f64,
    extreme_by_day: BTreeMap<u32, f64>,
}

fn percentile(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let pos = p * (sorted.len() - 1) as f64;
    let i = pos.floor() as usize;
    let t = pos - i as f64;
    if i + 1 < sorted.len() {
        sorted[i] + t * (sorted[i + 1] - sorted[i])
    } else {
        sorted[i]
    }
}

fn mean(v: &[f64]) -> f64 {
    if v.is_empty() {
        0.0
    } else {
        v.iter().sum::<f64>() / v.len() as f64
    }
}

impl Accumulator {
    fn summary(mut self, is_day: bool) -> PeriodSummary {
        self.wind.sort_by(|a, b| a.total_cmp(b));
        let extremes: Vec<f64> = self.extreme_by_day.values().cloned().collect();
        let direction = if self.east.abs() + self.north.abs() > 1e-9 { self.east.atan2(self.north).to_degrees().rem_euclid(360.0) } else { 0.0 };
        PeriodSummary {
            mean_wind_kmh: r1(mean(&self.wind)),
            p10_wind_kmh: r1(percentile(&self.wind, 0.10)),
            p50_wind_kmh: r1(percentile(&self.wind, 0.50)),
            p90_wind_kmh: r1(percentile(&self.wind, 0.90)),
            wind_direction_deg: direction.round(),
            mean_temp_c: r1(mean(&self.temp)),
            extreme_temp_c: r1(mean(&extremes)),
            solar_radiation_wm2: if is_day { mean(&self.solar).round() } else { 0.0 },
            humidity_pct: mean(&self.humidity).round(),
            hours: self.wind.len() as u32,
        }
    }
}

fn r1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

/// Turns an hourly series into the summary by month. Every provider feeds
/// this same summarizer, so their climates are comparable.
pub fn summarize(series: &HourlySeries, provider: WeatherProviderId, licensed: bool, year: i32, fetched_at: &str) -> AppResult<Climate> {
    let mut day: BTreeMap<u32, Accumulator> = BTreeMap::new();
    let mut night: BTreeMap<u32, Accumulator> = BTreeMap::new();
    for h in &series.hours {
        let is_day = (7..18).contains(&h.hour);
        let is_night = h.hour >= 19 || h.hour < 6;
        let group = if is_day {
            day.entry(h.month).or_default()
        } else if is_night {
            night.entry(h.month).or_default()
        } else {
            continue;
        };
        group.wind.push(h.wind_kmh);
        group.temp.push(h.temp_c);
        if let Some(hum) = h.humidity_pct {
            group.humidity.push(hum);
        }
        if let Some(d) = h.wind_direction_deg {
            group.east += h.wind_kmh * d.to_radians().sin();
            group.north += h.wind_kmh * d.to_radians().cos();
        }
        if (11..15).contains(&h.hour) {
            if let Some(rad) = h.solar_wm2 {
                group.solar.push(rad);
            }
        }
        let e = group.extreme_by_day.entry(h.date).or_insert(h.temp_c);
        // By day the maximum matters; by night, the minimum.
        *e = if is_day { e.max(h.temp_c) } else { e.min(h.temp_c) };
    }
    let mut months = vec![];
    for month in 1..=12 {
        if let Some(d) = day.remove(&month) {
            let n = night.remove(&month).unwrap_or_default();
            months.push(ClimateMonth { month, day: d.summary(true), night: n.summary(false) });
        }
    }
    if months.is_empty() {
        return Err(AppError::network(keys::ERROR_NETWORK_WEATHER_NO_VALID_HOURS));
    }
    Ok(Climate {
        provider: provider.into(),
        licensed,
        fetched_at: fetched_at.to_string(),
        year: Some(year),
        lat: series.lat,
        lon: series.lon,
        elevation_m: series.elevation_m,
        months,
        city: None,
    })
}

impl Climate {
    /// Hottest month by day: the one used for sizing if no other is chosen.
    pub fn hottest_month(&self) -> Option<u32> {
        self.months.iter().max_by(|a, b| a.day.extreme_temp_c.total_cmp(&b.day.extreme_temp_c)).map(|m| m.month)
    }
}

/// Ids of the three generated scenarios.
pub const SCENARIO_CALM: &str = "calm";
pub const SCENARIO_MEAN_WIND: &str = "mean-wind";
pub const SCENARIO_HIGH_WIND: &str = "high-wind";
/// Id of the average of the day and the night, which the advisor includes or not.
pub const SCENARIO_DAY_NIGHT: &str = "day-night";

/// Mean sun of the 24 hours over the one of 11:00 to 14:59 a climate keeps. In
/// NASA POWER's 2025 it stays between 0.31 and 0.34 for every month of Bogotá,
/// Medellín, Cali, Barranquilla, Bucaramanga and Pasto.
const DAILY_SOLAR_SHARE: f64 = 0.33;

/// The day and the night averaged: temperature, wind and sun of the 24 hours
/// of the scenarios' month. The three default scenarios are its peak, the
/// mean of each day's highest temperature.
pub fn day_night_scenario(climate: &Climate, month: Option<u32>) -> Option<Scenario> {
    let mut s = generate_scenarios(climate, month).into_iter().find(|s| s.id == SCENARIO_MEAN_WIND)?;
    if let Some(m) = climate.months.iter().find(|m| Some(m.month) == s.month) {
        let (day, night) = (m.day.hours as f64, m.night.hours as f64);
        s.wind_kmh = r1((m.day.mean_wind_kmh * day + m.night.mean_wind_kmh * night) / (day + night).max(1.0));
    }
    s.id = SCENARIO_DAY_NIGHT.into();
    s.kind = ScenarioKind::DayNight;
    s.outdoor_temp_c = s.daily_mean_temp_c.unwrap_or(s.outdoor_temp_c);
    s.solar_radiation_wm2 = (DAILY_SOLAR_SHARE * s.solar_radiation_wm2).round();
    s.is_design = false;
    Some(s)
}

/// The three default scenarios. The mean-wind one is the design scenario: the
/// proposal is sized with the site's usual wind, not with the maximum. They
/// carry no name: the UI labels them from `kind` and `month`.
pub fn generate_scenarios(climate: &Climate, month: Option<u32>) -> Vec<Scenario> {
    let create = |id: &str, kind, month: Option<u32>, wind: f64, direction: f64, temp: f64, solar: f64, daily_mean: f64, is_design| Scenario {
        id: id.into(),
        name: String::new(),
        kind,
        month,
        wind_kmh: r1(wind),
        wind_direction_deg: direction,
        outdoor_temp_c: r1(temp),
        solar_radiation_wm2: solar.round(),
        daily_mean_temp_c: Some(r1(daily_mean)),
        occupancy: 1.0,
        opening_states: BTreeMap::new(),
        is_design,
    };
    if let Some(month) = month.filter(|m| climate.months.iter().any(|x| x.month == *m)).or_else(|| climate.hottest_month()) {
        let m = climate.months.iter().find(|x| x.month == month).expect("month present");
        let d = &m.day;
        // Mean of the whole day, weighted by the hours of each period.
        let hours = (d.hours + m.night.hours).max(1) as f64;
        let daily_mean = (d.mean_temp_c * d.hours as f64 + m.night.mean_temp_c * m.night.hours as f64) / hours;
        return vec![
            create(SCENARIO_CALM, ScenarioKind::Calm, Some(month), 0.0, d.wind_direction_deg, d.extreme_temp_c, d.solar_radiation_wm2, daily_mean, false),
            create(SCENARIO_MEAN_WIND, ScenarioKind::MeanWind, Some(month), d.mean_wind_kmh, d.wind_direction_deg, d.extreme_temp_c, d.solar_radiation_wm2, daily_mean, true),
            create(SCENARIO_HIGH_WIND, ScenarioKind::HighWind, Some(month), d.p90_wind_kmh, d.wind_direction_deg, d.extreme_temp_c, d.solar_radiation_wm2, daily_mean, false),
        ];
    }
    if let Some(c) = &climate.city {
        let mean_wind = (c.calm_month_wind_kmh + c.windy_month_wind_kmh) / 2.0;
        // Without an hourly series, high wind is estimated as 1.5 times the mean of the windiest month.
        let high = 1.5 * c.windy_month_wind_kmh;
        return vec![
            create(SCENARIO_CALM, ScenarioKind::Calm, None, 0.0, 90.0, c.typical_max_temp_c, c.typical_solar_wm2, c.mean_temp_c, false),
            create(SCENARIO_MEAN_WIND, ScenarioKind::MeanWind, None, mean_wind, 90.0, c.typical_max_temp_c, c.typical_solar_wm2, c.mean_temp_c, true),
            create(SCENARIO_HIGH_WIND, ScenarioKind::HighWind, None, high, 90.0, c.typical_max_temp_c, c.typical_solar_wm2, c.mean_temp_c, false),
        ];
    }
    vec![]
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Two days of March: wind of 6 km/h by day and 2 by night, from the east.
    pub fn synthetic_series() -> HourlySeries {
        let mut hours = vec![];
        for day in 1..=2u32 {
            for h in 0..24u32 {
                let is_day = (7..18).contains(&h);
                hours.push(HourlyRecord {
                    date: 20250300 + day,
                    month: 3,
                    hour: h,
                    wind_kmh: if is_day { 6.0 } else { 2.0 },
                    temp_c: if h == 14 { 30.0 } else if is_day { 26.0 } else { 18.0 },
                    humidity_pct: Some(70.0),
                    wind_direction_deg: Some(90.0),
                    solar_wm2: Some(if (11..15).contains(&h) { 800.0 } else { 0.0 }),
                });
            }
        }
        HourlySeries { lat: 4.6, lon: -74.1, elevation_m: Some(2582.0), hours }
    }

    #[test]
    fn summarizes_by_month_and_period() {
        let c = summarize(&synthetic_series(), WeatherProviderId::OpenMeteo, false, 2025, "2026-01-01T00:00:00").unwrap();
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
        assert_eq!((c.provider, c.year, c.licensed), (ClimateSource::OpenMeteo, Some(2025), false));
        assert_eq!(summarize(&HourlySeries::default(), WeatherProviderId::NasaPower, true, 2025, "").unwrap_err().key(), keys::ERROR_NETWORK_WEATHER_NO_VALID_HOURS);
    }

    #[test]
    fn generates_three_scenarios_with_the_mean_one_as_design() {
        let c = summarize(&synthetic_series(), WeatherProviderId::OpenMeteo, false, 2025, "").unwrap();
        let s = generate_scenarios(&c, None);
        assert_eq!(s.len(), 3);
        assert_eq!(s[0].wind_kmh, 0.0);
        assert_eq!(s[1].wind_kmh, 6.0);
        assert!(s[1].is_design && !s[0].is_design && !s[2].is_design);
        assert_eq!(s[1].outdoor_temp_c, 30.0);
        // Generated scenarios carry no display name: kind and month label them.
        assert!(s.iter().all(|x| x.name.is_empty() && x.month == Some(3)));
        assert_eq!((s[0].kind, s[1].kind, s[2].kind), (ScenarioKind::Calm, ScenarioKind::MeanWind, ScenarioKind::HighWind));
        assert_eq!((s[0].id.as_str(), s[1].id.as_str(), s[2].id.as_str()), ("calm", "mean-wind", "high-wind"));
    }

    #[test]
    fn the_day_and_the_night_are_averaged_beside_the_peak() {
        let c = summarize(&synthetic_series(), WeatherProviderId::OpenMeteo, false, 2025, "").unwrap();
        let peak = generate_scenarios(&c, None).remove(1);
        let s = day_night_scenario(&c, None).unwrap();
        assert_eq!((s.id.as_str(), s.kind, s.month, s.is_design), ("day-night", ScenarioKind::DayNight, Some(3), false));
        // Eleven hours of day at 6 km/h and eleven of night at 2; a third of the midday sun.
        assert_eq!((Some(s.outdoor_temp_c), s.wind_kmh, s.solar_radiation_wm2), (peak.daily_mean_temp_c, 4.0, 264.0));
        assert!(s.outdoor_temp_c < peak.outdoor_temp_c);
        // The averages of a city are enough for it too.
        let s = day_night_scenario(&city_climate("Bogotá", "").unwrap(), None).unwrap();
        assert_eq!((s.outdoor_temp_c, s.wind_kmh, s.solar_radiation_wm2), (14.0, 6.1, 248.0));
    }

    #[test]
    fn design_cities_work_offline() {
        let c = city_climate("medellin", "").unwrap();
        let s = generate_scenarios(&c, None);
        assert_eq!(s.len(), 3);
        assert!((s[1].wind_kmh - 2.8).abs() < 0.06);
        assert!(s.iter().all(|x| x.month.is_none()));
        assert!(city_climate("Atlantis", "").is_none());
        let v = serde_json::to_value(&c).unwrap();
        assert_eq!(v["provider"], "city_preset");
        assert!(v["year"].is_null());
        assert_eq!(v["city"]["calmMonthWindKmh"], 2.4);
        assert_eq!(v["city"]["typicalSolarWm2"], 750.0);
        assert_eq!(serde_json::to_value(&city_presets()[0]).unwrap(), serde_json::json!({"name": "Bogotá", "lat": 4.711, "lon": -74.072, "altitudeM": 2600.0}));
    }
}
