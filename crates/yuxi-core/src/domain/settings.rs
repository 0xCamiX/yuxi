//! Users, per-user preferences and the installation's settings.

use super::ai::{ai_model, DEFAULT_AI_MODEL};
use super::climate::WeatherProviderId;
use super::message::{keys, AppError, AppResult};
use base64::Engine;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    Advisor,
    Engineer,
    Admin,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum Locale {
    #[default]
    En,
    Es,
}

impl Locale {
    pub fn code(self) -> &'static str {
        match self {
            Locale::En => "en",
            Locale::Es => "es",
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub id: String,
    pub name: String,
    pub role: Role,
    #[serde(default)]
    pub has_pin: bool,
    #[serde(default = "yes")]
    pub active: bool,
}

fn yes() -> bool {
    true
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum LengthUnit {
    #[default]
    M,
    Ft,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum FlowUnit {
    #[default]
    M3h,
    Cfm,
    Ls,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum TemperatureUnit {
    #[default]
    C,
    F,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum WindUnit {
    #[default]
    Kmh,
    Ms,
    Mph,
}

/// Units each user prefers to read and type measurements in. The core always
/// computes and stores metric values.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct UnitPrefs {
    pub length: LengthUnit,
    pub flow: FlowUnit,
    pub temperature: TemperatureUnit,
    pub wind: WindUnit,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum Theme {
    #[default]
    System,
    Light,
    Dark,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Preferences {
    pub locale: Locale,
    pub units: UnitPrefs,
    pub theme: Theme,
}

impl Preferences {
    pub fn for_locale(locale: Locale) -> Self {
        Preferences { locale, ..Default::default() }
    }
}

/// Largest logo accepted, decoded.
pub const MAX_LOGO_BYTES: usize = 400 * 1024;

/// White-label identity of the organization that runs this installation; it is
/// applied to every report.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Branding {
    pub company_name: String,
    pub tax_id: String,
    pub phone: String,
    pub email: String,
    pub city: String,
    pub website: String,
    pub tagline: String,
    /// Report accent colour as `#rrggbb`.
    pub accent_color: String,
    /// PNG or JPEG data URL, or `None`.
    pub logo: Option<String>,
    pub report_footer: String,
}

impl Default for Branding {
    fn default() -> Self {
        Branding {
            company_name: String::new(),
            tax_id: String::new(),
            phone: String::new(),
            email: String::new(),
            city: String::new(),
            website: String::new(),
            tagline: String::new(),
            accent_color: "#0f766e".into(),
            logo: None,
            report_footer: String::new(),
        }
    }
}

impl Branding {
    pub fn validate(&self) -> AppResult<()> {
        let c = self.accent_color.as_bytes();
        if c.len() != 7 || c[0] != b'#' || !c[1..].iter().all(u8::is_ascii_hexdigit) {
            return Err(AppError::validation(keys::ERROR_SETTINGS_ACCENT_COLOR_INVALID));
        }
        if let Some(logo) = &self.logo {
            let data = logo
                .strip_prefix("data:image/png;base64,")
                .or_else(|| logo.strip_prefix("data:image/jpeg;base64,"))
                .ok_or_else(|| AppError::validation(keys::ERROR_SETTINGS_LOGO_INVALID))?;
            let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|_| AppError::validation(keys::ERROR_SETTINGS_LOGO_INVALID))?;
            let is_png = bytes.starts_with(&[0x89, b'P', b'N', b'G']);
            let is_jpeg = bytes.starts_with(&[0xff, 0xd8]);
            if !(is_png || is_jpeg) {
                return Err(AppError::validation(keys::ERROR_SETTINGS_LOGO_INVALID));
            }
            if bytes.len() > MAX_LOGO_BYTES {
                return Err(AppError::validation(keys::ERROR_SETTINGS_LOGO_TOO_LARGE).with("maxKb", MAX_LOGO_BYTES / 1024));
            }
        }
        Ok(())
    }
}

/// How the installation reaches Claude.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum AiMode {
    /// The organization's own Claude API key, sent straight to Anthropic.
    #[default]
    Byok,
    /// A vendor-run proxy authorised by a licence token, so usage can be metered.
    Managed,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum PhotoResolution {
    /// 2,576 px on the long side.
    #[default]
    High,
    /// 1,568 px, about a third of the cost.
    Medium,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct AiSettings {
    pub mode: AiMode,
    pub model: String,
    pub photo_resolution: PhotoResolution,
    pub default_budget_usd: f64,
    /// Base URL of the managed proxy (without `/v1`). Only used in `managed` mode.
    pub managed_base_url: String,
}

impl Default for AiSettings {
    fn default() -> Self {
        AiSettings { mode: AiMode::Byok, model: DEFAULT_AI_MODEL.to_string(), photo_resolution: PhotoResolution::High, default_budget_usd: 5.0, managed_base_url: String::new() }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct WeatherSettings {
    pub provider: WeatherProviderId,
    /// Key of Open-Meteo's commercial plan; empty uses the free endpoint.
    pub open_meteo_api_key: String,
}

impl Default for WeatherSettings {
    fn default() -> Self {
        WeatherSettings { provider: WeatherProviderId::default(), open_meteo_api_key: String::new() }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct MapSettings {
    pub tile_url_template: String,
    pub attribution: String,
}

impl Default for MapSettings {
    fn default() -> Self {
        MapSettings { tile_url_template: "https://tile.openstreetmap.org/{z}/{x}/{y}.png".into(), attribution: "© OpenStreetMap contributors".into() }
    }
}

/// Where shared links are published. The key that authorizes it lives in the keychain.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ShareSettings {
    /// Address of the sharing service (`https://...`); empty until it is set up.
    pub base_url: String,
}

impl ShareSettings {
    /// The address without a trailing slash, or `None` while sharing is not set up.
    pub fn endpoint(&self) -> Option<&str> {
        let url = self.base_url.trim().trim_end_matches('/');
        (!url.is_empty()).then_some(url)
    }

    pub fn validate(&self) -> AppResult<()> {
        let Some(url) = self.endpoint() else { return Ok(()) };
        // Plain HTTP only reaches a service on this same machine (development).
        let local = ["http://localhost", "http://127.0.0.1"].iter().any(|p| url.strip_prefix(p).map_or(false, |rest| rest.is_empty() || rest.starts_with(':')));
        let host = url.strip_prefix("https://").unwrap_or("");
        if local || (!host.is_empty() && !host.contains(['/', ' ', '?', '#', '@'])) {
            Ok(())
        } else {
            Err(AppError::validation(keys::ERROR_SETTINGS_SHARE_URL_INVALID))
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub branding: Branding,
    pub ai: AiSettings,
    pub weather: WeatherSettings,
    pub map: MapSettings,
    pub share: ShareSettings,
    /// ISO 4217 code used for catalog prices and quotes.
    pub currency: String,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { branding: Branding::default(), ai: AiSettings::default(), weather: WeatherSettings::default(), map: MapSettings::default(), share: ShareSettings::default(), currency: "COP".into() }
    }
}

/// What non-admins see in place of a stored secret.
pub const SECRET_MASK: &str = "••••";

impl Settings {
    pub fn validate(&self) -> AppResult<()> {
        self.branding.validate()?;
        self.share.validate()?;
        ai_model(&self.ai.model)?;
        if !(self.ai.default_budget_usd > 0.0) {
            return Err(AppError::validation(keys::ERROR_SETTINGS_BUDGET_NOT_POSITIVE));
        }
        let url = self.ai.managed_base_url.trim();
        let url_ok = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://")).map_or(false, |rest| !rest.is_empty() && !rest.contains(char::is_whitespace));
        // An empty URL is accepted here; using the managed mode without one fails when the gateway is built.
        if !url.is_empty() && !url_ok {
            return Err(AppError::validation(keys::ERROR_SETTINGS_MANAGED_URL_INVALID));
        }
        if self.currency.len() != 3 || !self.currency.chars().all(|c| c.is_ascii_uppercase()) {
            return Err(AppError::validation(keys::ERROR_SETTINGS_CURRENCY_INVALID));
        }
        Ok(())
    }

    /// Copy safe to show to someone who does not administer the installation.
    pub fn masked(mut self) -> Self {
        if !self.weather.open_meteo_api_key.is_empty() {
            self.weather.open_meteo_api_key = SECRET_MASK.into();
        }
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roles_are_ordered() {
        assert!(Role::Admin > Role::Engineer && Role::Engineer > Role::Advisor);
    }

    #[test]
    fn defaults_are_valid_and_serialize_with_the_contract_names() {
        let s = Settings::default();
        s.validate().unwrap();
        let v = serde_json::to_value(&s).unwrap();
        assert_eq!(v["currency"], "COP");
        assert_eq!(v["ai"]["mode"], "byok");
        assert_eq!(v["ai"]["photoResolution"], "high");
        assert_eq!(v["ai"]["defaultBudgetUsd"], 5.0);
        assert_eq!(v["ai"]["managedBaseUrl"], "");
        assert_eq!(v["weather"]["provider"], "nasa_power");
        assert_eq!(v["weather"]["openMeteoApiKey"], "");
        assert!(v["map"]["tileUrlTemplate"].as_str().unwrap().contains("{z}"));
        assert!(v["branding"]["logo"].is_null());
        assert_eq!(v["branding"]["accentColor"], "#0f766e");
        let p = serde_json::to_value(Preferences::default()).unwrap();
        assert_eq!(p, serde_json::json!({"locale": "en", "units": {"length": "m", "flow": "m3h", "temperature": "c", "wind": "kmh"}, "theme": "system"}));
        // A settings document saved by an older build still loads.
        assert_eq!(serde_json::from_str::<Settings>("{\"currency\":\"USD\"}").unwrap().ai, AiSettings::default());
    }

    #[test]
    fn branding_validates_colour_and_logo() {
        let mut b = Branding::default();
        for bad in ["teal", "#12345", "#12345g", "0f766e0"] {
            b.accent_color = bad.into();
            assert_eq!(b.validate().unwrap_err().key(), keys::ERROR_SETTINGS_ACCENT_COLOR_INVALID, "{bad}");
        }
        b.accent_color = "#AA00ff".into();
        b.validate().unwrap();

        let b64 = base64::engine::general_purpose::STANDARD;
        let png = |extra: usize| {
            let mut bytes = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
            bytes.resize(8 + extra, 0);
            format!("data:image/png;base64,{}", b64.encode(bytes))
        };
        b.logo = Some(png(1000));
        b.validate().unwrap();
        b.logo = Some(format!("data:image/jpeg;base64,{}", b64.encode([0xff, 0xd8, 0xff, 0xe0, 0, 0])));
        b.validate().unwrap();
        b.logo = Some(png(MAX_LOGO_BYTES));
        assert_eq!(b.validate().unwrap_err().key(), keys::ERROR_SETTINGS_LOGO_TOO_LARGE);
        for bad in ["https://example.com/logo.png".to_string(), "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=".to_string(), "data:image/png;base64,!!!".to_string(), format!("data:image/png;base64,{}", b64.encode(b"GIF89a"))] {
            b.logo = Some(bad.clone());
            assert_eq!(b.validate().unwrap_err().key(), keys::ERROR_SETTINGS_LOGO_INVALID, "{bad}");
        }
    }

    #[test]
    fn settings_validate_model_budget_url_and_currency() {
        let mut s = Settings::default();
        s.ai.model = "gpt-9".into();
        assert_eq!(s.validate().unwrap_err().key(), keys::ERROR_AI_UNSUPPORTED_MODEL);
        s = Settings::default();
        s.ai.default_budget_usd = 0.0;
        assert_eq!(s.validate().unwrap_err().key(), keys::ERROR_SETTINGS_BUDGET_NOT_POSITIVE);
        s = Settings::default();
        s.ai.managed_base_url = "ftp://proxy".into();
        assert_eq!(s.validate().unwrap_err().key(), keys::ERROR_SETTINGS_MANAGED_URL_INVALID);
        s.ai.managed_base_url = "https://ai.example.com".into();
        s.ai.mode = AiMode::Managed;
        s.validate().unwrap();
        s.currency = "pesos".into();
        assert_eq!(s.validate().unwrap_err().key(), keys::ERROR_SETTINGS_CURRENCY_INVALID);
        // The sharing service: empty until it is set up, then HTTPS and only the site (plain HTTP on this machine, for development).
        s = Settings::default();
        assert_eq!((s.share.endpoint(), s.validate().is_ok()), (None, true));
        for ok in ["https://share.example.com", "https://share.example.com/", "http://localhost:4321", "http://127.0.0.1:4321/"] {
            s.share.base_url = ok.into();
            assert!(s.validate().is_ok(), "{ok}");
        }
        assert_eq!(s.share.endpoint(), Some("http://127.0.0.1:4321"));
        for bad in ["http://share.example.com", "https://share.example.com/app", "share.example.com", "https://user@evil.example", "http://localhost.evil.example"] {
            s.share.base_url = bad.into();
            assert_eq!(s.validate().unwrap_err().key(), keys::ERROR_SETTINGS_SHARE_URL_INVALID, "{bad}");
        }
    }

    #[test]
    fn masking_hides_the_weather_key_only_when_set() {
        let mut s = Settings::default();
        assert_eq!(s.clone().masked().weather.open_meteo_api_key, "");
        s.weather.open_meteo_api_key = "secret-key".into();
        assert_eq!(s.masked().weather.open_meteo_api_key, SECRET_MASK);
    }
}
