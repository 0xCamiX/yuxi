//! Recorded answers to exercise the whole reconstruction without spending
//! credits: the tests and the development bridge (`--simulated-ai`) use them.

use crate::domain::message::{keys, AppError, AppResult};
use crate::adapters::share_memory::{MemoryShareService, MemoryShares, MEMORY_BASE_URL};
use crate::domain::settings::{AiSettings, ShareSettings, WeatherSettings};
use crate::ports::ai::{AiGateway, AiResponse};
use crate::ports::elevation::ElevationProvider;
use crate::ports::share::ShareService;
use crate::ports::weather::WeatherProvider;
use crate::ports::ProviderFactory;
use serde_json::Value;
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Answer to the analysis of one photo.
pub const ANALYSIS: &str = r#"{"view":"exterior_facade","description":"Facade with a gate.","usefulness":"high","roof":{"visible":true,"shape":"gable","material":"fiber_cement","tone":"medium","ceiling":false,"confidence":0.8},"elements":[{"kind":"gate","description":"Roll-up gate","quantity":1,"widthM":4.0,"heightM":4.5,"heightAboveFloorM":0,"openable":true,"insectScreen":false,"securityBars":false,"confidence":0.8}],"scaleReferences":["pedestrian door"],"notes":""}"#;

/// Answer to the fusion. It is deliberately imperfect, to exercise the
/// conversion: a photo that does not exist (F99), a window with missing
/// measurements, a repeated id with a position and a height beyond the wall, an
/// opening on a party wall and two walls no photo shows.
pub const FUSION: &str = r#"{"envelope":{"ridgeHeightM":8.0,"confidence":0.8},"roof":{"shape":"gable","ridgeAxis":"length","material":"fiber_cement","tone":"medium","insulated":false,"ceiling":{"exists":false,"heightM":null,"hasGrilles":false},"confidence":0.85},"walls":[{"wall":"A","partyWall":false,"material":"masonry","photographed":true},{"wall":"B","partyWall":true,"material":"masonry","photographed":false},{"wall":"C","partyWall":false,"material":"masonry","photographed":true},{"wall":"D","partyWall":false,"material":"masonry","photographed":false}],"openings":[{"id":"P1","kind":"gate","wall":"A","positionM":15.0,"widthM":4.0,"heightM":4.5,"sillHeightM":0,"openableFraction":1,"insectScreen":false,"securityBars":false,"confidence":0.85,"photos":["F01","F99"],"note":""},{"id":"V1","kind":"window","wall":"C","positionM":null,"widthM":null,"heightM":1.0,"sillHeightM":1.5,"openableFraction":null,"insectScreen":true,"securityBars":false,"confidence":0.7,"photos":["F02"],"note":"Partially visible."},{"id":"V1","kind":"window","wall":"C","positionM":40.0,"widthM":2.0,"heightM":9.0,"sillHeightM":1.5,"openableFraction":0.5,"insectScreen":false,"securityBars":true,"confidence":0.5,"photos":[],"note":""},{"id":"V9","kind":"window","wall":"B","positionM":3.0,"widthM":1.0,"heightM":1.0,"sillHeightM":1.0,"openableFraction":0.5,"insectScreen":false,"securityBars":false,"confidence":0.4,"photos":[],"note":""}],"heatSources":[{"id":"H1","description":"Oven","powerKw":null,"confidence":0.6,"photos":["F02"]}],"existingVentilation":[{"id":"X1","kind":"wind_turbine","quantity":2,"description":"Old turbines","throatCm":40,"areaM2":null,"confidence":0.6,"photos":[]}],"questions":[{"text":"Does the gate stay open during the working day?","critical":true}],"summary":"Gable-roof warehouse with a front gate."}"#;

/// Answers according to the schema requested and counts the calls.
#[derive(Default)]
pub struct SimulatedAi {
    /// One entry per request: `"photo"` or `"fusion"`.
    pub calls: Mutex<Vec<String>>,
    pub fail_fusion: bool,
    /// Delay per call, to see the progress in the UI.
    pub delay_ms: u64,
}

impl AiGateway for SimulatedAi {
    fn send(&self, body: &Value) -> AppResult<AiResponse> {
        let is_photo = body["output_config"]["format"]["schema"]["properties"].get("view").is_some();
        self.calls.lock().unwrap().push(if is_photo { "photo".into() } else { "fusion".into() });
        if self.delay_ms > 0 {
            std::thread::sleep(Duration::from_millis(if is_photo { self.delay_ms } else { 3 * self.delay_ms }));
        }
        if !is_photo && self.fail_fusion {
            return Err(AppError::network(keys::ERROR_NETWORK_AI_UNREACHABLE).with("detail", "simulated outage"));
        }
        Ok(AiResponse {
            text: if is_photo { ANALYSIS.into() } else { FUSION.into() },
            input_tokens: if is_photo { 4_000 } else { 9_000 },
            output_tokens: if is_photo { 600 } else { 3_000 },
            stop_reason: "end_turn".into(),
            request_id: "req_simulated".into(),
            fallback: false,
        })
    }

    fn test(&self, model: &str) -> AppResult<String> {
        Ok(format!("Simulated {model}"))
    }
}

/// Gateway handed out by the factory: every one of them talks to the same
/// simulated AI, so its call log covers the whole session.
struct Shared(Arc<SimulatedAi>);

impl AiGateway for Shared {
    fn send(&self, body: &Value) -> AppResult<AiResponse> {
        self.0.send(body)
    }

    fn test(&self, model: &str) -> AppResult<String> {
        self.0.test(model)
    }
}

/// Factory for tests and the development bridge: simulated AI whatever the
/// settings say, live weather and elevation.
pub struct SimulatedProviders {
    pub ai: Arc<SimulatedAi>,
    /// Links published to the in-memory sharing service (address [`MEMORY_BASE_URL`]).
    pub shares: Arc<MemoryShares>,
}

impl SimulatedProviders {
    pub fn new(delay_ms: u64) -> Self {
        SimulatedProviders { ai: Arc::new(SimulatedAi { delay_ms, ..Default::default() }), shares: Arc::default() }
    }
}

impl Default for SimulatedProviders {
    fn default() -> Self {
        Self::new(0)
    }
}

impl ProviderFactory for SimulatedProviders {
    fn ai(&self, _settings: &AiSettings, _credential: &str) -> AppResult<Box<dyn AiGateway>> {
        Ok(Box::new(Shared(self.ai.clone())))
    }

    fn weather(&self, settings: &WeatherSettings) -> Box<dyn WeatherProvider> {
        crate::adapters::weather_provider(settings)
    }

    fn elevation(&self, settings: &WeatherSettings) -> Box<dyn ElevationProvider> {
        crate::adapters::elevation_provider(settings)
    }

    fn place_names(&self) -> Box<dyn crate::ports::geocoding::PlaceNames> {
        Box::new(crate::adapters::nominatim::Nominatim)
    }

    fn links(&self) -> Box<dyn crate::ports::links::LinkResolver> {
        Box::new(crate::adapters::http_links::HttpLinks)
    }

    /// The in-memory service at its own address; any other address is a real service.
    fn share(&self, settings: &ShareSettings, key: &str) -> AppResult<Box<dyn ShareService>> {
        if settings.endpoint() == Some(MEMORY_BASE_URL) {
            return Ok(Box::new(MemoryShareService { store: self.shares.clone(), key: key.to_string() }));
        }
        crate::adapters::share_service(settings, key)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::message::ErrorCode;
    use crate::domain::settings::AiMode;
    use serde_json::json;

    fn request(photo: bool) -> Value {
        let properties = if photo { json!({"view": {"type": "string"}}) } else { json!({"envelope": {"type": "object"}}) };
        json!({"output_config": {"format": {"type": "json_schema", "schema": {"properties": properties}}}})
    }

    #[test]
    fn answers_by_schema_with_recorded_text_and_tokens() {
        let ai = SimulatedAi::default();
        let photo = ai.send(&request(true)).unwrap();
        assert_eq!((photo.text.as_str(), photo.input_tokens, photo.output_tokens), (ANALYSIS, 4_000, 600));
        let fusion = ai.send(&request(false)).unwrap();
        assert_eq!((fusion.text.as_str(), fusion.input_tokens, fusion.output_tokens), (FUSION, 9_000, 3_000));
        assert_eq!((fusion.stop_reason.as_str(), fusion.request_id.as_str(), fusion.fallback), ("end_turn", "req_simulated", false));
        assert_eq!(*ai.calls.lock().unwrap(), ["photo", "fusion"]);
        assert_eq!(ai.test("claude-opus-5-5").unwrap(), "Simulated claude-opus-5-5");
        // Both recorded answers are JSON.
        assert!(serde_json::from_str::<Value>(ANALYSIS).unwrap()["view"].is_string());
        assert_eq!(serde_json::from_str::<Value>(FUSION).unwrap()["openings"].as_array().unwrap().len(), 4);

        let failing = SimulatedAi { fail_fusion: true, ..Default::default() };
        assert!(failing.send(&request(true)).is_ok());
        let e = failing.send(&request(false)).unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::Network, keys::ERROR_NETWORK_AI_UNREACHABLE));
        assert_eq!(failing.calls.lock().unwrap().len(), 2);
    }

    #[test]
    fn every_gateway_of_the_factory_shares_the_call_log() {
        let providers = SimulatedProviders::new(0);
        // The mode and the credential do not matter: the AI is always the simulated one.
        let byok = providers.ai(&AiSettings::default(), "any-credential").unwrap();
        let managed = providers.ai(&AiSettings { mode: AiMode::Managed, ..Default::default() }, "").unwrap();
        byok.send(&request(true)).unwrap();
        managed.send(&request(true)).unwrap();
        byok.send(&request(false)).unwrap();
        assert_eq!(*providers.ai.calls.lock().unwrap(), ["photo", "photo", "fusion"]);
        assert_eq!(managed.test("claude-sonnet-5-5").unwrap(), "Simulated claude-sonnet-5-5");
        assert_eq!(SimulatedProviders::default().ai.delay_ms, 0);
        assert_eq!(SimulatedProviders::new(350).ai.delay_ms, 350);
    }
}
