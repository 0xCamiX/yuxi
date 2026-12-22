//! Implementations of the ports, and the factory that picks the active ones
//! from the settings.

pub mod anthropic;
pub mod http_links;
pub mod keychain;
pub mod nasa_power;
pub mod nominatim;
pub mod open_meteo;
pub mod share_http;
#[cfg(any(test, feature = "simulated-ai"))]
pub mod share_memory;
#[cfg(any(test, feature = "simulated-ai"))]
pub mod simulated_ai;
pub mod sqlite;

use crate::domain::climate::WeatherProviderId;
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::settings::{AiMode, AiSettings, ShareSettings, WeatherSettings};
use crate::ports::ai::AiGateway;
use crate::ports::elevation::ElevationProvider;
use crate::ports::geocoding::PlaceNames;
use crate::ports::links::LinkResolver;
use crate::ports::share::ShareService;
use crate::ports::weather::WeatherProvider;
use crate::ports::ProviderFactory;

/// Gateway for the configured AI mode. `credential` is the organization's API
/// key in `byok` mode and the licence token in `managed` mode.
pub fn ai_gateway(settings: &AiSettings, credential: &str) -> AppResult<Box<dyn AiGateway>> {
    match settings.mode {
        AiMode::Byok => Ok(Box::new(anthropic::AnthropicGateway::byok(credential))),
        AiMode::Managed => {
            let base_url = settings.managed_base_url.trim();
            if base_url.is_empty() {
                return Err(AppError::validation(keys::ERROR_AI_MANAGED_URL_MISSING));
            }
            Ok(Box::new(anthropic::AnthropicGateway::managed(base_url, credential)))
        }
    }
}

pub fn weather_provider(settings: &WeatherSettings) -> Box<dyn WeatherProvider> {
    match settings.provider {
        WeatherProviderId::OpenMeteo => Box::new(open_meteo::OpenMeteo::new(&settings.open_meteo_api_key)),
        WeatherProviderId::NasaPower => Box::new(nasa_power::NasaPower),
    }
}

/// Terrain elevation always comes from Open-Meteo's elevation API, whatever
/// the weather provider: NASA POWER only knows the mean height of its grid cell.
pub fn elevation_provider(settings: &WeatherSettings) -> Box<dyn ElevationProvider> {
    Box::new(open_meteo::OpenMeteo::new(&settings.open_meteo_api_key))
}

/// The sharing service at the configured address, authenticated with the organization's key.
pub fn share_service(settings: &ShareSettings, key: &str) -> AppResult<Box<dyn ShareService>> {
    let base = settings.endpoint().ok_or_else(|| AppError::validation(keys::ERROR_SHARE_NOT_CONFIGURED))?;
    Ok(Box::new(share_http::HttpShares::new(base, key)))
}

/// The real services.
#[derive(Default)]
pub struct LiveProviders;

impl ProviderFactory for LiveProviders {
    fn ai(&self, settings: &AiSettings, credential: &str) -> AppResult<Box<dyn AiGateway>> {
        ai_gateway(settings, credential)
    }

    fn weather(&self, settings: &WeatherSettings) -> Box<dyn WeatherProvider> {
        weather_provider(settings)
    }

    fn elevation(&self, settings: &WeatherSettings) -> Box<dyn ElevationProvider> {
        elevation_provider(settings)
    }

    fn place_names(&self) -> Box<dyn PlaceNames> {
        Box::new(nominatim::Nominatim)
    }

    fn links(&self) -> Box<dyn LinkResolver> {
        Box::new(http_links::HttpLinks)
    }

    fn share(&self, settings: &ShareSettings, key: &str) -> AppResult<Box<dyn ShareService>> {
        share_service(settings, key)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_weather_setting_selects_the_provider() {
        // The default is the source a paid study may use without a key.
        let mut s = WeatherSettings::default();
        let p = LiveProviders.weather(&s);
        assert_eq!((p.id(), p.licensed()), (WeatherProviderId::NasaPower, true));
        s.provider = WeatherProviderId::OpenMeteo;
        let p = weather_provider(&s);
        assert_eq!((p.id(), p.licensed()), (WeatherProviderId::OpenMeteo, false));
        s.open_meteo_api_key = "customer-key".into();
        assert!(weather_provider(&s).licensed());
    }

    #[test]
    fn the_ai_mode_selects_the_gateway() {
        let mut s = AiSettings::default();
        assert!(ai_gateway(&s, "sk-ant-key").is_ok());
        // The managed mode needs the address of the proxy.
        s.mode = AiMode::Managed;
        let e = ai_gateway(&s, "licence").err().unwrap();
        assert_eq!((e.code, e.key()), (crate::domain::message::ErrorCode::Validation, keys::ERROR_AI_MANAGED_URL_MISSING));
        s.managed_base_url = "https://ai.example.com".into();
        assert!(LiveProviders.ai(&s, "licence").is_ok());
    }
}
