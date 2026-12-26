//! The application through its only door, `Core::dispatch`: the command
//! contract, roles, and each feature from end to end on in-memory secrets and
//! the simulated AI.

use super::Core;
use crate::adapters::keychain::InMemorySecrets;
use crate::adapters::share_memory::{MemoryShares, MEMORY_BASE_URL};
use crate::adapters::simulated_ai::{SimulatedAi, SimulatedProviders};
use crate::domain::ai::{JobStage, JobState};
use crate::domain::building::BuildingModel;
use crate::domain::catalog::TurbineModel;
use crate::domain::climate::tests::synthetic_series;
use crate::domain::climate::{HourlySeries, WeatherProviderId};
use crate::domain::message::{keys, AppError, AppResult, ErrorCode};
use crate::domain::project::{Consent, Project, SiteMeasurements};
use crate::domain::settings::{AiMode, AiSettings, Settings, ShareSettings, WeatherSettings};
use crate::ports::ai::AiGateway;
use crate::domain::places::NamedPoint;
use crate::ports::elevation::ElevationProvider;
use crate::ports::geocoding::PlaceNames;
use crate::ports::links::{LinkResolver, LinkTarget};
use crate::ports::secrets::{credential_name, SecretStore, SHARE_KEY};
use crate::ports::share::ShareService;
use crate::ports::weather::WeatherProvider;
use crate::ports::ProviderFactory;
use crate::services::photo_import;
use base64::Engine;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

struct Fixture {
    dir: tempfile::TempDir,
    core: Core,
    secrets: Arc<InMemorySecrets>,
    ai: Arc<SimulatedAi>,
    /// What reached the in-memory sharing service.
    shares: Arc<MemoryShares>,
}

/// A fresh installation, not signed in.
fn fresh() -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let secrets = Arc::new(InMemorySecrets::default());
    let providers = SimulatedProviders::new(0);
    let ai = providers.ai.clone();
    let shares = providers.shares.clone();
    let core = Core::with(dir.path(), secrets.clone(), Arc::new(providers)).unwrap();
    Fixture { dir, core, secrets, ai, shares }
}

/// Starts the installation as the UI does (in English) and signs the admin in.
fn start(core: &Core) {
    core.dispatch("app_info", json!({})).unwrap();
    core.dispatch("session_login", json!({"userId": "admin"})).unwrap();
}

/// A fresh installation in English with the admin signed in.
fn signed_in() -> Fixture {
    let f = fresh();
    start(&f.core);
    f
}

fn wait_for_job(core: &Core, id: &str) -> JobState {
    for _ in 0..400 {
        let state: Option<JobState> = serde_json::from_value(core.dispatch("recon_status", json!({"projectId": id})).unwrap()).unwrap();
        if let Some(s) = state.filter(|s| !s.active) {
            return s;
        }
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
    panic!("the reconstruction did not finish");
}

fn err(core: &Core, cmd: &str, args: Value) -> AppError {
    core.dispatch(cmd, args).expect_err(cmd)
}

// ---------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------

/// Keys of `interface Commands` in `packages/ui/src/lib/commands.ts`: the lines indented
/// exactly two spaces that start with a command name.
fn commands_in_contract() -> BTreeSet<String> {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../packages/ui/src/lib/commands.ts");
    let text = std::fs::read_to_string(path).unwrap_or_else(|e| panic!("{path}: {e}"));
    let body = text.split("export interface Commands {").nth(1).expect("interface Commands").split("\n}").next().unwrap();
    body.lines()
        .filter(|l| l.starts_with("  ") && !l.starts_with("   "))
        .filter_map(|l| l.trim().split_once(':').map(|(name, _)| name.to_string()))
        .filter(|name| !name.is_empty() && name.chars().all(|c| c.is_ascii_lowercase() || c == '_'))
        .collect()
}

#[test]
fn the_registry_implements_exactly_the_command_contract() {
    let contract = commands_in_contract();
    assert!(contract.len() > 40 && contract.contains("app_info") && contract.contains("report_path"), "{contract:?}");
    let registered: BTreeSet<String> = fresh().core.command_names().into_iter().map(String::from).collect();
    let missing: Vec<&String> = contract.difference(&registered).collect();
    let extra: Vec<&String> = registered.difference(&contract).collect();
    assert!(missing.is_empty(), "commands in commands.ts the core does not register: {missing:?}");
    assert!(extra.is_empty(), "commands the core registers that are not in commands.ts: {extra:?}");
}

#[test]
fn unknown_commands_and_bad_arguments_fail_with_structured_errors() {
    let f = signed_in();
    let e = err(&f.core, "no_such_command", json!({}));
    assert_eq!((e.code, e.key(), e.message.params["command"].as_str()), (ErrorCode::Internal, keys::ERROR_COMMAND_UNKNOWN, Some("no_such_command")));
    let e = err(&f.core, "project_get", json!({"identifier": "x"}));
    assert_eq!((e.code, e.key(), e.message.params["command"].as_str()), (ErrorCode::Validation, keys::ERROR_ARGS_INVALID, Some("project_get")));
    assert!(e.message.params["detail"].as_str().unwrap().contains("id"));
    assert_eq!(err(&f.core, "project_get", json!({"id": "nope"})).key(), keys::ERROR_NOT_FOUND_PROJECT);
    // Commands without arguments accept none at all.
    assert!(f.core.dispatch("lists_get", Value::Null).is_ok());
    // An unknown unit or locale never reaches storage.
    let bad = json!({"preferences": {"locale": "fr", "units": {"length": "m", "flow": "m3h", "temperature": "c", "wind": "kmh"}, "theme": "system"}});
    assert_eq!(err(&f.core, "preferences_save", bad).key(), keys::ERROR_ARGS_INVALID);
    let json = err(&f.core, "project_get", json!({"id": "nope"})).to_json();
    assert_eq!(serde_json::to_value(&json).unwrap()["code"], "not_found");
    assert!(!json.message.is_empty());
}

#[test]
fn the_bundle_serializes_in_the_contract_shape() {
    let f = signed_in();
    let bundle = f.core.dispatch("project_create_sample", json!({})).unwrap();
    let id = bundle["project"]["id"].as_str().unwrap().to_string();
    let rec = f.core.dispatch("recommend", json!({"projectId": id})).unwrap();
    let mut project = bundle["project"].clone();
    project["proposals"] = json!([rec["alternatives"][0]["proposal"].clone()]);
    f.core.dispatch("project_save", json!({"project": project})).unwrap();
    f.core.dispatch("simulate", json!({"projectId": id})).unwrap();
    let b = f.core.dispatch("project_get", json!({"id": id})).unwrap();

    let keys_of = |v: &Value| v.as_object().unwrap().keys().cloned().collect::<Vec<_>>();
    assert_eq!(keys_of(&b), ["guide", "job", "model", "photos", "project", "reports", "simulation", "spentUsd"]);
    let model = &b["model"]["model"];
    assert_eq!(model["envelope"]["lengthM"], 30.0);
    assert_eq!(model["envelope"]["use"], "warehouse");
    assert_eq!(model["roof"]["ridgeAxis"], "length");
    assert_eq!(model["roof"]["material"], "fiber_cement");
    assert_eq!(model["openings"][0]["sillHeightM"], 0.0);
    assert_eq!(model["openings"][0]["kind"], "gate");
    assert_eq!(model["openings"][0]["pendingFields"], json!([]));
    assert_eq!(model["walls"]["B"]["partyWall"], true);
    assert_eq!(model["heatSources"][0]["powerKw"], 12.0);
    assert!(model["questions"][0]["message"].is_null());
    assert_eq!(b["model"]["version"]["origin"], "sample");
    assert!(b["model"]["version"]["createdAt"].is_string());
    assert_eq!(b["model"]["findings"][0]["severity"], "warning");
    assert!(b["model"]["findings"][0]["message"]["key"].as_str().unwrap().starts_with("finding."));

    let p = &b["project"];
    assert_eq!((&p["activeProposalId"], &p["proposals"][0]["id"], &p["proposals"][0]["status"]), (&json!("P1"), &json!("P1"), &json!("draft")));
    assert_eq!(p["proposals"][0]["groups"][0]["neckHeightM"], 0.3);
    assert_eq!(p["proposals"][0]["groups"][0]["strategy"], "ridge");
    assert_eq!(p["proposals"][0]["title"], "");
    assert!(p["proposals"][0]["inletLouvers"].is_array() && p["proposals"][0]["roofCoating"].is_null());
    assert!(p.get("proposal").is_none());
    assert_eq!((&p["location"]["mapsUrl"], &model["heatSources"][0]["surfaceTempC"], &model["heatSources"][0]["heightM"]), (&json!(""), &Value::Null, &json!(1.8)));
    assert!(model["roof"]["measuredSurfaceTempC"].is_null());
    assert_eq!(p["status"], "simulated");
    assert_eq!(p["location"]["source"], "city");
    assert_eq!(p["climate"]["provider"], "city_preset");
    assert_eq!(p["scenarios"][1]["id"], "mean-wind");
    assert_eq!((p["scenarios"][1]["name"].as_str(), p["scenarios"][1]["kind"].as_str(), p["scenarios"][1]["isDesign"].as_bool()), (Some(""), Some("mean_wind"), Some(true)));
    assert!(p["scenarios"][1]["month"].is_null());
    assert_eq!(p["scenarios"][0]["openingStates"]["P1"], 0.1);
    assert_eq!(p["aiBudgetUsd"], 5.0);
    assert_eq!(b["guide"][0], json!({"shot": "facade_A", "required": true, "photos": 0, "skipped": false, "missing": true}));

    let sim = &b["simulation"];
    assert!(sim["proposed"][0]["turbineFlowM3h"].as_f64().unwrap() > 0.0);
    assert_eq!(sim["modelVersion"], 1);
    let path = sim["proposed"][0]["paths"].as_array().unwrap().iter().find(|t| t["kind"] == "turbine").unwrap();
    assert_eq!((path["id"].as_str(), path["quantity"].as_u64().is_some(), path["openingKind"].is_null()), (Some("turbine-31"), true, true));
    assert!(path["name"].as_str().unwrap().contains("31"));
    let gate = sim["current"][0]["paths"].as_array().unwrap().iter().find(|t| t["id"] == "P1").unwrap();
    assert_eq!((gate["kind"].as_str(), gate["openingKind"].as_str(), gate["wall"].as_str()), (Some("opening"), Some("gate"), Some("A")));
    assert!(gate.get("label").is_none());
    assert!(sim["current"][0]["assumptions"]["wallCp"]["A"].is_number());
    for notice in sim["proposed"][0]["notices"].as_array().unwrap() {
        assert!(notice["key"].as_str().unwrap().starts_with("engine."), "{notice}");
    }

    let alt = &rec["alternatives"][0];
    assert_eq!((alt["id"].as_str(), alt["modelId"].as_str(), alt["nominalDiameterIn"].as_f64()), (Some("alt-a"), Some("turbine-31"), Some(31.0)));
    assert!(alt["reason"]["key"].as_str().unwrap().starts_with("recommend.reason."));
    assert!(["louvers_added", "sufficient", "restrictive"].contains(&alt["inlets"]["status"].as_str().unwrap()));
    assert!(alt["cost"].is_null());
    assert_eq!(rec["designScenarioId"], "mean-wind");
    assert!(rec["current"][0]["meetsTarget"].is_boolean());
}

// ---------------------------------------------------------------------------
// Session, roles and administration
// ---------------------------------------------------------------------------

#[test]
fn requires_a_session_and_respects_roles() {
    let f = fresh();
    let e = err(&f.core, "projects_list", json!({}));
    assert_eq!((e.code, e.key()), (ErrorCode::Forbidden, keys::ERROR_SESSION_REQUIRED));
    // Public commands work before sign-in.
    assert_eq!(f.core.dispatch("app_info", json!({})).unwrap()["users"].as_array().unwrap().len(), 1);
    assert!(f.core.dispatch("lists_get", json!({})).is_ok());
    let model = serde_json::to_value(crate::domain::building::tests::sample_warehouse()).unwrap();
    assert_eq!(f.core.dispatch("model_validate", json!({"model": model})).unwrap()["volumeM3"], 4200.0);
    assert_eq!(f.core.dispatch("turbines_layout", json!({"model": model, "quantity": 5, "throatCm": 50.0, "strategy": "uniform"})).unwrap().as_array().unwrap().len(), 5);

    f.core.dispatch("session_login", json!({"userId": "admin"})).unwrap();
    let advisor = f.core.dispatch("user_save", json!({"user": {"id": "", "name": "Ana", "role": "advisor"}, "pin": "1234"})).unwrap();
    assert_eq!((advisor["hasPin"].as_bool(), advisor["active"].as_bool(), advisor["role"].as_str()), (Some(true), Some(true), Some("advisor")));
    // The system cannot be left without an admin.
    let e = err(&f.core, "user_save", json!({"user": {"id": "admin", "name": "Administrator", "role": "advisor"}}));
    assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::ERROR_USER_LAST_ADMIN));
    let id = advisor["id"].as_str().unwrap();
    let e = err(&f.core, "session_login", json!({"userId": id, "pin": "0000"}));
    assert_eq!((e.code, e.key()), (ErrorCode::Forbidden, keys::ERROR_SESSION_WRONG_PIN));
    assert_eq!(err(&f.core, "session_login", json!({"userId": "ghost"})).key(), keys::ERROR_NOT_FOUND_USER);
    f.core.dispatch("session_login", json!({"userId": id, "pin": "1234"})).unwrap();
    for (cmd, args) in [
        ("settings_save", json!({"settings": Settings::default()})),
        ("ai_credential_delete", json!({})),
        ("users_list", json!({})),
        ("base_save", json!({"base": {"id": "", "name": "x", "roofMaterials": ["metal"]}})),
        ("project_delete", json!({"id": "x"})),
    ] {
        let e = err(&f.core, cmd, args);
        assert_eq!((e.code, e.key()), (ErrorCode::Forbidden, keys::ERROR_FORBIDDEN_REQUIRES_ADMIN), "{cmd}");
    }
    assert_eq!(err(&f.core, "measurement_delete", json!({"id": "x"})).key(), keys::ERROR_FORBIDDEN_REQUIRES_ENGINEER);
    assert_eq!(err(&f.core, "usage_get", json!({})).key(), keys::ERROR_USAGE_ALL_PROJECTS_ADMIN_ONLY);
    assert!(f.core.dispatch("projects_list", json!({})).is_ok());
    f.core.dispatch("session_logout", json!({})).unwrap();
    assert_eq!(err(&f.core, "projects_list", json!({})).key(), keys::ERROR_SESSION_REQUIRED);
}

#[test]
fn administration_contract() {
    let f = signed_in();
    // An invalid PIN does not leave the user half created.
    let e = err(&f.core, "user_save", json!({"user": {"id": "", "name": "Luis", "role": "engineer"}, "pin": "12"}));
    assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::ERROR_USER_PIN_INVALID));
    assert_eq!(f.core.dispatch("users_list", json!({})).unwrap().as_array().unwrap().len(), 1);
    let luis = f.core.dispatch("user_save", json!({"user": {"id": "", "name": "Luis", "role": "engineer"}})).unwrap();

    // The weather plan's key does not travel to those who do not administer it.
    let mut settings = Settings::default();
    settings.weather.open_meteo_api_key = "secret-key".into();
    f.core.dispatch("settings_save", json!({"settings": settings})).unwrap();
    assert_eq!(f.core.dispatch("settings_get", json!({})).unwrap()["weather"]["openMeteoApiKey"], "secret-key");

    // The core owns the project's status: a stale copy does not turn it back.
    let bundle = f.core.dispatch("project_create_sample", json!({})).unwrap();
    let id = bundle["project"]["id"].as_str().unwrap();
    f.core.dispatch("simulate", json!({"projectId": id})).unwrap();
    let stale: Project = serde_json::from_value(bundle["project"].clone()).unwrap();
    assert_eq!(stale.status, crate::domain::project::ProjectStatus::Model);
    let saved = f.core.dispatch("project_save", json!({"project": stale})).unwrap();
    assert_eq!(saved["project"]["status"], "simulated");
    assert!(!saved["project"]["climate"].is_null());

    f.core.dispatch("session_login", json!({"userId": luis["id"]})).unwrap();
    assert_eq!(f.core.dispatch("settings_get", json!({})).unwrap()["weather"]["openMeteoApiKey"], "••••");
    // Only an admin changes a project's AI budget.
    let mut pricier = stale.clone();
    pricier.ai_budget_usd = 50.0;
    assert_eq!(err(&f.core, "project_save", json!({"project": pricier})).key(), keys::ERROR_PROJECT_BUDGET_ADMIN_ONLY);
    // The engineer edits curves, but sets no prices, not even on new models.
    let catalog = f.core.dispatch("catalog_get", json!({})).unwrap();
    let mut t: TurbineModel = serde_json::from_value(catalog["catalog"]["turbines"][0].clone()).unwrap();
    t.startup_wind_ms = 1.8;
    f.core.dispatch("turbine_save", json!({"turbine": t})).unwrap();
    t.id = String::new();
    t.name = "New turbine".into();
    t.price = Some(1.0);
    let e = err(&f.core, "turbine_save", json!({"turbine": t}));
    assert_eq!((e.code, e.key()), (ErrorCode::Forbidden, keys::ERROR_TURBINE_PRICE_ADMIN_ONLY));
    t.price = None;
    t.includes_labor = true;
    t.labor_price = Some(1.0);
    assert_eq!(err(&f.core, "turbine_save", json!({"turbine": t})).key(), keys::ERROR_TURBINE_PRICE_ADMIN_ONLY);
    t.includes_labor = false;
    t.curve[1].wind_kmh = t.curve[0].wind_kmh;
    assert_eq!(err(&f.core, "turbine_save", json!({"turbine": t})).key(), keys::ERROR_TURBINE_CURVE_DUPLICATE_WIND);
}

#[test]
fn first_run_is_seeded_in_the_language_of_the_first_app_info() {
    let f = fresh();
    let info = f.core.dispatch("app_info", json!({"locale": "es"})).unwrap();
    assert_eq!(info["users"][0]["name"], "Administrador");
    assert_eq!(info["preferences"]["locale"], "es");
    assert!(info["session"].is_null());
    assert_eq!(info["currency"], "COP");
    assert_eq!(info["aiCredential"], json!({"mode": "byok", "configured": false, "suffix": null}));
    assert_eq!(info["engineVersion"], crate::engine::network::ENGINE_VERSION);
    assert_eq!(Path::new(info["dataDir"].as_str().unwrap()), f.dir.path());
    // A later call in another language changes nothing.
    assert_eq!(f.core.dispatch("app_info", json!({"locale": "en"})).unwrap()["users"][0]["name"], "Administrador");
    f.core.dispatch("session_login", json!({"userId": "admin"})).unwrap();
    let catalog = f.core.dispatch("catalog_get", json!({})).unwrap();
    assert_eq!(catalog["catalog"]["turbines"].as_array().unwrap().len(), 2);
    assert_eq!(catalog["catalog"]["bases"].as_array().unwrap().len(), 5);
    assert!(catalog["catalog"]["bases"].as_array().unwrap().iter().any(|b| b["name"] == "Base para teja ondulada de fibrocemento"));
    assert!(catalog["history"].as_array().unwrap().is_empty());
    let sample = f.core.dispatch("project_create_sample", json!({})).unwrap();
    assert_eq!(sample["project"]["name"], "Ejemplo · Bodega de 30 × 20 m");
    assert_eq!(sample["model"]["model"]["heatSources"][0]["description"], "Horno de curado");
    assert_eq!(sample["project"]["createdBy"], "Administrador");
    // The legacy database and folder are never created by the new core.
    assert!(f.dir.path().join("yuxi-v2.db").exists() && f.dir.path().join("projects").is_dir());
    assert!(!f.dir.path().join("yuxi.db").exists() && !f.dir.path().join("proyectos").exists());

    // Only `app_info` seeds: before it there is nobody to sign in as, and
    // another command arriving first cannot fix the language by accident.
    let g = fresh();
    assert_eq!(err(&g.core, "session_login", json!({"userId": "admin"})).key(), keys::ERROR_NOT_FOUND_USER);
    assert_eq!(err(&g.core, "projects_list", json!({})).key(), keys::ERROR_SESSION_REQUIRED);
    assert!(g.core.dispatch("lists_get", json!({})).is_ok());
    assert!(g.core.repos().users.list().unwrap().is_empty() && g.core.repos().catalog.catalog().unwrap().turbines.is_empty());
    // Without a locale the installation starts in English.
    assert_eq!(g.core.dispatch("app_info", json!({})).unwrap()["users"][0]["name"], "Administrator");
    g.core.dispatch("session_login", json!({"userId": "admin"})).unwrap();
    let info = g.core.dispatch("app_info", json!({"locale": "es"})).unwrap();
    assert_eq!((info["users"][0]["name"].as_str(), info["session"]["name"].as_str(), info["preferences"]["locale"].as_str()), (Some("Administrator"), Some("Administrator"), Some("en")));
    assert_eq!(g.core.dispatch("project_create_sample", json!({})).unwrap()["project"]["name"], "Sample · 30 × 20 m warehouse");
}

#[test]
fn preferences_belong_to_each_user() {
    let f = signed_in();
    let mine = json!({"locale": "es", "units": {"length": "ft", "flow": "cfm", "temperature": "f", "wind": "mph"}, "theme": "dark"});
    assert_eq!(f.core.dispatch("preferences_save", json!({"preferences": mine})).unwrap(), mine);
    assert_eq!(f.core.dispatch("app_info", json!({})).unwrap()["preferences"], mine);
    // The demo project follows the language of whoever creates it.
    assert_eq!(f.core.dispatch("project_create_sample", json!({})).unwrap()["project"]["client"]["name"], "Cliente de ejemplo");
    let ana = f.core.dispatch("user_save", json!({"user": {"id": "", "name": "Ana", "role": "advisor"}})).unwrap();
    f.core.dispatch("session_login", json!({"userId": ana["id"]})).unwrap();
    let hers = f.core.dispatch("app_info", json!({})).unwrap()["preferences"].clone();
    assert_eq!(hers, json!({"locale": "en", "units": {"length": "m", "flow": "m3h", "temperature": "c", "wind": "kmh"}, "theme": "system"}));
    f.core.dispatch("session_logout", json!({})).unwrap();
    assert_eq!(f.core.dispatch("app_info", json!({})).unwrap()["preferences"]["units"]["length"], "m");
    assert_eq!(err(&f.core, "preferences_save", json!({"preferences": mine})).key(), keys::ERROR_SESSION_REQUIRED);
}

#[test]
fn settings_validate_branding_and_currency_and_reach_the_report() {
    let f = signed_in();
    let mut settings = Settings::default();
    settings.branding.accent_color = "blue".into();
    assert_eq!(err(&f.core, "settings_save", json!({"settings": settings})).key(), keys::ERROR_SETTINGS_ACCENT_COLOR_INVALID);
    settings.branding.accent_color = "#1d4ed8".into();
    settings.branding.logo = Some("data:image/gif;base64,R0lGODlh".into());
    assert_eq!(err(&f.core, "settings_save", json!({"settings": settings})).key(), keys::ERROR_SETTINGS_LOGO_INVALID);
    let big = vec![0u8; 401 * 1024];
    let mut png = vec![0x89, b'P', b'N', b'G'];
    png.extend(&big);
    settings.branding.logo = Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&png)));
    let e = err(&f.core, "settings_save", json!({"settings": settings}));
    assert_eq!((e.key(), e.message.params["maxKb"].as_u64()), (keys::ERROR_SETTINGS_LOGO_TOO_LARGE, Some(400)));
    settings.branding.logo = Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&png[..64])));
    settings.branding.company_name = "Vientos del Sur SAS".into();
    settings.branding.report_footer = "NIT 900.000.000-1".into();
    settings.currency = "usd".into();
    assert_eq!(err(&f.core, "settings_save", json!({"settings": settings})).key(), keys::ERROR_SETTINGS_CURRENCY_INVALID);
    settings.currency = "USD".into();
    settings.ai.model = "claude-sonnet-5-5".into();
    let saved = f.core.dispatch("settings_save", json!({"settings": settings})).unwrap();
    assert_eq!(saved["branding"]["accentColor"], "#1d4ed8");
    assert_eq!(f.core.dispatch("app_info", json!({})).unwrap()["currency"], "USD");

    let id = f.core.dispatch("project_create_sample", json!({})).unwrap()["project"]["id"].as_str().unwrap().to_string();
    let report = f.core.dispatch("report_data", json!({"projectId": id})).unwrap();
    assert_eq!(report["branding"]["companyName"], "Vientos del Sur SAS");
    assert_eq!(report["branding"]["reportFooter"], "NIT 900.000.000-1");
    assert!(report["branding"]["logo"].as_str().unwrap().starts_with("data:image/png;base64,"));
    assert_eq!(report["currency"], "USD");
    assert!(report["proposal"].is_null());
}

#[test]
fn the_ai_credential_is_kept_per_mode() {
    let f = signed_in();
    let e = err(&f.core, "ai_credential_save", json!({"credential": "too-short", "skipTest": true}));
    assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::ERROR_CREDENTIAL_FORMAT));
    assert_eq!(err(&f.core, "ai_credential_test", json!({})).key(), keys::ERROR_CREDENTIAL_MISSING);

    // Saving tests the credential first, through the gateway of the active mode.
    let saved = f.core.dispatch("ai_credential_save", json!({"credential": "sk-ant-test-0123456789-byok"})).unwrap();
    assert_eq!((saved["mode"].as_str(), saved["configured"].as_bool(), saved["suffix"].as_str()), (Some("byok"), Some(true), Some("byok")));
    assert!(saved["modelName"].as_str().unwrap().contains("claude-opus-5-5"));
    assert_eq!(f.core.dispatch("app_info", json!({})).unwrap()["aiCredential"], json!({"mode": "byok", "configured": true, "suffix": "byok"}));
    assert!(f.core.dispatch("ai_credential_test", json!({})).unwrap()["modelName"].is_string());

    // Switching to the managed mode looks at its own keychain entry.
    let mut settings = Settings::default();
    settings.ai.mode = AiMode::Managed;
    settings.ai.managed_base_url = "https://ai.example.com".into();
    f.core.dispatch("settings_save", json!({"settings": settings})).unwrap();
    assert_eq!(f.core.dispatch("app_info", json!({})).unwrap()["aiCredential"], json!({"mode": "managed", "configured": false, "suffix": null}));
    let saved = f.core.dispatch("ai_credential_save", json!({"credential": "licence-token-0123456789-mngd", "skipTest": true})).unwrap();
    assert_eq!((saved["mode"].as_str(), saved["suffix"].as_str(), saved["modelName"].as_str()), (Some("managed"), Some("mngd"), Some("")));
    assert_eq!(f.secrets.get(credential_name(AiMode::Byok)).unwrap().as_deref(), Some("sk-ant-test-0123456789-byok"));
    assert_eq!(f.secrets.get(credential_name(AiMode::Managed)).unwrap().as_deref(), Some("licence-token-0123456789-mngd"));
    assert_eq!(f.core.dispatch("ai_credential_delete", json!({})).unwrap(), json!({"configured": false}));
    assert!(f.secrets.get(credential_name(AiMode::Managed)).unwrap().is_none());
    assert!(f.secrets.get(credential_name(AiMode::Byok)).unwrap().is_some());
}

// ---------------------------------------------------------------------------
// Projects, simulation and report
// ---------------------------------------------------------------------------

#[test]
fn full_walkthrough_of_the_sample() {
    let f = signed_in();
    let bundle = f.core.dispatch("project_create_sample", json!({})).unwrap();
    let id = bundle["project"]["id"].as_str().unwrap().to_string();
    assert_eq!(bundle["project"]["scenarios"].as_array().unwrap().len(), 3);

    let sim = f.core.dispatch("simulate", json!({"projectId": id})).unwrap();
    assert_eq!(sim["current"].as_array().unwrap().len(), 3);
    assert!(sim["proposed"].is_null());

    let rec = f.core.dispatch("recommend", json!({"projectId": id})).unwrap();
    let alternatives = rec["alternatives"].as_array().unwrap();
    assert!(alternatives.len() >= 2, "{rec}");
    assert_eq!(rec["volumeM3"], 4200.0);

    // The first alternative is adopted and the project simulated again.
    let mut p: Project = serde_json::from_value(bundle["project"].clone()).unwrap();
    p.proposals = vec![serde_json::from_value(alternatives[0]["proposal"].clone()).unwrap()];
    let saved = f.core.dispatch("project_save", json!({"project": p})).unwrap();
    // The core names the proposal and opens it.
    assert_eq!((&saved["project"]["proposals"][0]["id"], &saved["project"]["activeProposalId"], &saved["project"]["proposals"][0]["status"]), (&json!("P1"), &json!("P1"), &json!("draft")));
    let sim = f.core.dispatch("simulate", json!({"projectId": id})).unwrap();
    assert_eq!(sim["proposalId"], "P1");
    let (before, after) = (&sim["current"], sim["proposed"].as_array().unwrap());
    for i in 0..3 {
        assert!(after[i]["ach"].as_f64().unwrap() > before[i]["ach"].as_f64().unwrap(), "scenario {i}");
        assert!(after[i]["indoorTempC"].as_f64().unwrap() < before[i]["indoorTempC"].as_f64().unwrap());
    }

    let field = f.core.dispatch("flow_field", json!({"projectId": id, "scenarioId": "mean-wind", "variant": "proposed", "cells": 6000})).unwrap();
    assert!(field["field"]["maxSpeedMs"].as_f64().unwrap() > 0.0);
    assert!(!field["field"]["sinks"].as_array().unwrap().is_empty());
    assert!(field["field"]["notice"].is_null());
    assert!(field["field"]["velocityB64"].as_str().unwrap().len() > 100 && field["field"]["cellSizeM"].as_f64().unwrap() > 0.0);
    assert_eq!(field["result"]["scenarioId"], "mean-wind");
    assert_eq!(err(&f.core, "flow_field", json!({"projectId": id, "scenarioId": "nope", "variant": "current"})).key(), keys::ERROR_NOT_FOUND_SCENARIO);

    let rep = f.core.dispatch("report_data", json!({"projectId": id})).unwrap();
    assert_eq!(rep["proposal"]["groups"][0]["base"]["name"], "Base for corrugated fiber-cement sheets");
    assert!(rep["warnings"].as_array().unwrap().iter().any(|w| w["key"] == keys::REPORT_WARNING_CURVE_PROVISIONAL));
    assert!(rep["proposal"]["inlets"]["ratio"].as_f64().unwrap() > 0.0);
    assert_eq!(rep["designScenarioId"], "mean-wind");
    assert_eq!(rep["author"], "Administrator");

    let pdf = base64::engine::general_purpose::STANDARD.encode(b"%PDF-1.4 test");
    let saved = f.core.dispatch("report_save", json!({"projectId": id, "pdfBase64": pdf})).unwrap();
    assert!(Path::new(saved["path"].as_str().unwrap()).exists());
    assert!(saved["file"].as_str().unwrap().starts_with("report-"));
    let bundle = f.core.dispatch("project_get", json!({"id": id})).unwrap();
    assert_eq!(bundle["project"]["status"], "reported");
    assert_eq!(bundle["reports"][0]["file"], saved["file"]);
    assert_eq!(f.core.dispatch("report_path", json!({"projectId": id, "file": saved["file"]})).unwrap()["path"], saved["path"]);
    assert_eq!(err(&f.core, "report_path", json!({"projectId": id, "file": "other.pdf"})).key(), keys::ERROR_NOT_FOUND_REPORT);
    let e = err(&f.core, "report_save", json!({"projectId": id, "pdfBase64": "aG9sYQ=="}));
    assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::ERROR_REPORT_NOT_PDF));
    // A report made without prices says so in its file name, which sharing goes by.
    let bare = f.core.dispatch("report_save", json!({"projectId": id, "pdfBase64": pdf, "prices": false})).unwrap();
    let file = bare["file"].as_str().unwrap();
    assert!(file.ends_with("-no-prices.pdf") && !crate::app::commands::report::has_prices(file), "{file}");
    assert!(crate::app::commands::report::has_prices(saved["file"].as_str().unwrap()));
}

#[test]
fn a_video_is_kept_with_its_project_and_copied_where_asked() {
    let f = signed_in();
    let bundle = f.core.dispatch("project_create_sample", json!({})).unwrap();
    let id = bundle["project"]["id"].as_str().unwrap().to_string();
    let base64 = |bytes: &[u8]| base64::engine::general_purpose::STANDARD.encode(bytes);
    let list = || f.core.dispatch("videos_list", json!({"projectId": id})).unwrap();
    assert_eq!(list(), json!([]));

    let mp4 = b"\0\0\0\x10ftypisom\0\0\0\0";
    let saved = f.core.dispatch("video_save", json!({"projectId": id, "format": "vertical", "mp4Base64": base64(mp4)})).unwrap();
    let file = saved["file"].as_str().unwrap().to_string();
    assert!(file.starts_with("video-") && file.ends_with("-vertical.mp4"), "{file}");
    assert_eq!((saved["format"].as_str(), saved["sizeBytes"].as_u64()), (Some("vertical"), Some(mp4.len() as u64)));
    assert_eq!(list(), json!([saved]));
    let path = f.core.dispatch("video_path", json!({"projectId": id, "file": file})).unwrap()["path"].as_str().unwrap().to_string();
    assert_eq!(std::fs::read(&path).unwrap(), mp4);

    // Whatever else is in the folder is not a video, and no name leads out of it.
    std::fs::write(Path::new(&path).with_file_name("notes.mp4"), b"x").unwrap();
    assert_eq!(list().as_array().unwrap().len(), 1);
    for other in ["notes.mp4", "../project.json", "video-20260101-000000-vertical.mp4", "video-../../../../x-vertical.mp4", "video-áááááááá-vertical.mp4"] {
        assert_eq!(err(&f.core, "video_path", json!({"projectId": id, "file": other})).key(), keys::ERROR_NOT_FOUND_VIDEO, "{other}");
    }
    assert_eq!(err(&f.core, "video_save", json!({"projectId": id, "format": "vertical", "mp4Base64": base64(b"%PDF-1.4 test")})).key(), keys::ERROR_VIDEO_NOT_MP4);
    assert_eq!(err(&f.core, "videos_list", json!({"projectId": "nope"})).key(), keys::ERROR_NOT_FOUND_PROJECT);

    let copy = Path::new(&path).with_file_name("for the client.mp4");
    f.core.dispatch("video_copy", json!({"projectId": id, "file": file, "path": copy})).unwrap();
    assert_eq!(std::fs::read(copy).unwrap(), mp4);
}

#[test]
fn several_proposals_with_thermal_paint_and_a_final_choice() {
    let f = signed_in();
    let bundle = f.core.dispatch("project_create_sample", json!({})).unwrap();
    let id = bundle["project"]["id"].as_str().unwrap().to_string();
    let catalog = f.core.dispatch("catalog_get", json!({})).unwrap();
    assert_eq!(catalog["catalog"]["coatings"][0]["id"], "coating-thermal");
    let absorbed = catalog["coatingAbsorptance"]["coating-thermal"].as_f64().unwrap();
    assert!((absorbed - 0.18).abs() < 0.01, "{absorbed}");

    // Three options: turbines, paint, and both. The second one is opened; the third is the final one.
    let rec = f.core.dispatch("recommend", json!({"projectId": id})).unwrap();
    let turbines = rec["alternatives"][0]["proposal"].clone();
    let paint = json!({"groups": [], "roofCoating": {"coatingId": "coating-thermal", "coverage": 1.0}});
    let mut both = turbines.clone();
    both["roofCoating"] = json!({"coatingId": "coating-thermal", "coverage": 1.0});
    both["status"] = json!("final");
    both["title"] = json!("Turbines and paint");
    let mut project = bundle["project"].clone();
    project["proposals"] = json!([turbines, paint, both]);
    project["activeProposalId"] = json!("P2");
    let saved = f.core.dispatch("project_save", json!({"project": project})).unwrap();
    let ids: Vec<&str> = saved["project"]["proposals"].as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap()).collect();
    assert_eq!((ids, saved["project"]["activeProposalId"].as_str()), (vec!["P1", "P2", "P3"], Some("P2")));

    // The simulation follows the proposal that is open: paint alone cools the roof.
    let sim = f.core.dispatch("simulate", json!({"projectId": id})).unwrap();
    assert_eq!(sim["proposalId"], "P2");
    let (before, after) = (&sim["current"][1], &sim["proposed"][1]);
    assert!(after["roof"]["outerSurfaceTempC"].as_f64().unwrap() < before["roof"]["outerSurfaceTempC"].as_f64().unwrap() - 5.0, "{} -> {}", before["roof"], after["roof"]);
    assert!(after["indoorTempC"].as_f64().unwrap() < before["indoorTempC"].as_f64().unwrap());
    assert_eq!(after["ach"].as_f64().unwrap() > 0.0, true);
    let field = f.core.dispatch("flow_field", json!({"projectId": id, "scenarioId": "mean-wind", "variant": "proposed", "cells": 4000})).unwrap();
    assert_eq!(field["result"]["roof"]["absorptance"], after["roof"]["absorptance"]);

    let comparison = f.core.dispatch("proposals_compare", json!({"projectId": id})).unwrap();
    let rows = comparison["proposals"].as_array().unwrap();
    assert_eq!(rows.len(), 3);
    let design = |row: &Value, field: &str| row["results"].as_array().unwrap().iter().find(|r| r["isDesign"] == true).unwrap()[field].as_f64().unwrap();
    assert!(design(&rows[2], "indoorTempC") < design(&rows[0], "indoorTempC") && design(&rows[2], "indoorTempC") < design(&rows[1], "indoorTempC"));
    assert!(design(&rows[0], "ach") > design(&rows[1], "ach"));
    assert!(rows[1]["coatingAreaM2"].as_f64().unwrap() > 600.0 && rows[0]["coatingAreaM2"] == 0.0 && rows[1]["turbines"] == 0);
    assert!(comparison["currentRoofSurfaceTempC"].as_f64().unwrap() > rows[1]["roofSurfaceTempC"].as_f64().unwrap());

    // The report is about the open proposal and says whether it is the final one.
    let rep = f.core.dispatch("report_data", json!({"projectId": id})).unwrap();
    assert_eq!((&rep["proposal"]["id"], &rep["proposal"]["status"], &rep["proposal"]["coating"]["name"]), (&json!("P2"), &json!("draft"), &json!("Thermal roof paint")));
    assert!(rep["proposal"]["inlets"].is_null() && rep["proposal"]["groups"].as_array().unwrap().is_empty());
    assert!(rep["warnings"].as_array().unwrap().iter().any(|w| w["key"] == keys::REPORT_WARNING_COATING_FIELD_TEST_SITE));
    let mut project = saved["project"].clone();
    project["activeProposalId"] = json!("P3");
    f.core.dispatch("project_save", json!({"project": project})).unwrap();
    let rep = f.core.dispatch("report_data", json!({"projectId": id})).unwrap();
    assert_eq!((&rep["proposal"]["id"], &rep["proposal"]["status"], &rep["proposal"]["title"]), (&json!("P3"), &json!("final"), &json!("Turbines and paint")));
    assert!(rep["proposal"]["inlets"]["ratio"].as_f64().unwrap() > 0.0);

    // The admin prices the paint; a claim out of range is refused.
    let mut coating = catalog["catalog"]["coatings"][0].clone();
    coating["pricePerM2"] = json!(18_000.0);
    let saved_coating = f.core.dispatch("coating_save", json!({"coating": coating})).unwrap();
    assert_eq!(saved_coating["coating"]["pricePerM2"], 18_000.0);
    assert!((saved_coating["absorptance"].as_f64().unwrap() - absorbed).abs() < 1e-12);
    coating["surfaceReductionC"] = json!(95.0);
    let e = err(&f.core, "coating_save", json!({"coating": coating}));
    assert_eq!((e.code, e.key(), e.message.params["max"].as_f64()), (ErrorCode::Validation, keys::ERROR_COATING_REDUCTION_OUT_OF_RANGE, Some(60.0)));
    coating["surfaceReductionC"] = json!(25.0);
    coating["name"] = json!("  ");
    assert_eq!(err(&f.core, "coating_save", json!({"coating": coating})).key(), keys::ERROR_COATING_NAME_MISSING);
}

#[test]
fn supply_fans_make_up_for_the_inlets_and_reach_the_target() {
    let f = signed_in();
    let bundle = f.core.dispatch("project_create_sample", json!({})).unwrap();
    let id = bundle["project"]["id"].as_str().unwrap().to_string();
    let target = bundle["project"]["parameters"]["targetAch"].as_f64().unwrap();
    let fan = json!({"diameterCm": 60.0, "flowM3h": 8000.0, "price": 450.0});

    // With nothing else in the proposal, the fans alone have to reach the target.
    let sizing = f.core.dispatch("supply_fans_size", json!({"projectId": id, "proposal": {}, "fan": fan})).unwrap();
    let quantity = sizing["quantity"].as_u64().unwrap();
    assert!(quantity > 0 && sizing["meets"] == true, "{sizing}");
    assert!(sizing["achWithout"].as_f64().unwrap() < target && sizing["achWith"].as_f64().unwrap() >= target);
    assert_eq!((sizing["scenarioId"].as_str(), sizing["fans"].as_array().unwrap().len() as u64), (Some("mean-wind"), quantity));
    assert_eq!(sizing["fans"][0]["id"], "I1");

    // The other measures of the proposal count: a recommended alternative already
    // meets the target, and a few turbines never ask for more fans. Fans
    // pressurize the room, so turbines add little fresh air on top of them.
    let rec = f.core.dispatch("recommend", json!({"projectId": id})).unwrap();
    let mut turbines = rec["alternatives"][0]["proposal"].clone();
    let met = f.core.dispatch("supply_fans_size", json!({"projectId": id, "proposal": turbines, "fan": fan})).unwrap();
    assert_eq!((met["quantity"].as_u64(), met["meets"].as_bool()), (Some(0), Some(true)), "{met}");
    turbines["groups"][0]["quantity"] = json!(2);
    let fewer = f.core.dispatch("supply_fans_size", json!({"projectId": id, "proposal": turbines, "fan": fan})).unwrap();
    assert!(fewer["quantity"].as_u64().unwrap() <= quantity && fewer["achWithout"].as_f64() > sizing["achWithout"].as_f64(), "{fewer}");

    // Saved, the proposal reaches the target in the design scenario, and the report lists and prices them.
    let mut project = bundle["project"].clone();
    project["proposals"] = json!([{"groups": [], "supplyFans": sizing["fans"]}]);
    f.core.dispatch("project_save", json!({"project": project})).unwrap();
    let sim = f.core.dispatch("simulate", json!({"projectId": id})).unwrap();
    let design = sim["proposed"].as_array().unwrap().iter().find(|r| r["scenarioId"] == "mean-wind").unwrap();
    assert!(design["ach"].as_f64().unwrap() >= target);
    assert!(design["paths"].as_array().unwrap().iter().any(|p| p["kind"] == "supply_fan" && p["wall"].is_string()));
    let rep = f.core.dispatch("report_data", json!({"projectId": id})).unwrap();
    assert_eq!(rep["proposal"]["supplyFans"].as_array().unwrap().len() as u64, quantity);
    assert_eq!(rep["proposal"]["cost"].as_f64(), Some(450.0 * quantity as f64));
    let comparison = f.core.dispatch("proposals_compare", json!({"projectId": id})).unwrap();
    assert_eq!(comparison["proposals"][0]["supplyFans"].as_u64(), Some(quantity));
    assert_eq!(comparison["proposals"][0]["supplyFlowM3h"].as_f64(), Some(8000.0 * quantity as f64));
    let field = f.core.dispatch("flow_field", json!({"projectId": id, "scenarioId": "mean-wind", "variant": "proposed", "cells": 4000})).unwrap();
    assert!(field["field"]["sources"].as_array().unwrap().iter().any(|s| s["id"].as_str().is_some_and(|i| i.starts_with('I'))), "{}", field["field"]["sources"]);

    // Already compliant: nothing to add.
    let mut met = bundle["project"]["parameters"].clone();
    met["targetAch"] = json!(0.1);
    let mut project = f.core.dispatch("project_get", json!({"id": id})).unwrap()["project"].clone();
    project["parameters"] = met;
    f.core.dispatch("project_save", json!({"project": project})).unwrap();
    let none = f.core.dispatch("supply_fans_size", json!({"projectId": id, "proposal": {}, "fan": fan})).unwrap();
    assert_eq!((none["quantity"].as_u64(), none["meets"].as_bool()), (Some(0), Some(true)));
}

#[test]
fn wall_fans_are_kept_in_the_catalog_and_sized_by_their_curve() {
    let f = signed_in();
    let catalog = f.core.dispatch("catalog_get", json!({})).unwrap();
    let fans = catalog["catalog"]["fans"].as_array().unwrap();
    assert_eq!((fans.len(), fans[0]["id"].as_str(), fans[0]["curve"][0]["pressurePa"].as_f64()), (2, Some("fan-24"), Some(0.0)));

    // A new fan needs a name, a diameter and a curve that starts at 0 Pa and never rises.
    let mut fan = json!({"id": "", "name": "Wall fan 30\"", "diameterCm": 75.0, "curve": [{"pressurePa": 40.0, "flowM3h": 9000.0}, {"pressurePa": 0.0, "flowM3h": 12000.0}], "price": 1_200_000.0});
    let saved = f.core.dispatch("fan_save", json!({"fan": fan})).unwrap();
    assert!(saved["id"].as_str().unwrap().starts_with("fan-") && saved["curve"][0]["pressurePa"] == 0.0 && saved["active"] == true);
    fan["curve"] = json!([{"pressurePa": 0.0, "flowM3h": 9000.0}, {"pressurePa": 40.0, "flowM3h": 9500.0}]);
    assert_eq!(err(&f.core, "fan_save", json!({"fan": fan})).key(), keys::ERROR_FAN_CURVE_INVALID);
    fan["curve"] = json!([{"pressurePa": 10.0, "flowM3h": 9000.0}, {"pressurePa": 40.0, "flowM3h": 5000.0}]);
    assert_eq!(err(&f.core, "fan_save", json!({"fan": fan})).key(), keys::ERROR_FAN_CURVE_INVALID);
    fan["name"] = json!(" ");
    assert_eq!(err(&f.core, "fan_save", json!({"fan": fan})).key(), keys::ERROR_FAN_NAME_OR_DIAMETER_MISSING);
    let history = f.core.dispatch("catalog_get", json!({})).unwrap()["history"].clone();
    assert_eq!((history[0]["entity"].as_str(), history[0]["action"].as_str()), (Some("fan"), Some("created")));

    // An engineer keeps the curve; the price is the admin's.
    let luis = f.core.dispatch("user_save", json!({"user": {"id": "", "name": "Luis", "role": "engineer"}})).unwrap();
    f.core.dispatch("session_login", json!({"userId": luis["id"]})).unwrap();
    let mut mine = saved.clone();
    mine["curve"][1]["flowM3h"] = json!(8500.0);
    f.core.dispatch("fan_save", json!({"fan": mine})).unwrap();
    mine["price"] = json!(1.0);
    assert_eq!(err(&f.core, "fan_save", json!({"fan": mine})).key(), keys::ERROR_TURBINE_PRICE_ADMIN_ONLY);
    f.core.dispatch("session_login", json!({"userId": "admin"})).unwrap();
    // The labour is the admin's too, and its price goes away when it is no longer quoted.
    let mut quoted = saved.clone();
    quoted["includesLabor"] = json!(true);
    quoted["laborPrice"] = json!(70000.0);
    assert_eq!(f.core.dispatch("fan_save", json!({"fan": quoted})).unwrap()["laborPrice"], json!(70000.0));
    quoted["includesLabor"] = json!(false);
    assert!(f.core.dispatch("fan_save", json!({"fan": quoted})).unwrap()["laborPrice"].is_null());

    // Sized with a catalog fan: its rated flow and size come from the catalog, and the windward wall fills first.
    let bundle = f.core.dispatch("project_create_sample", json!({})).unwrap();
    let id = bundle["project"]["id"].as_str().unwrap().to_string();
    let design = bundle["project"]["scenarios"].as_array().unwrap().iter().find(|s| s["isDesign"] == true).unwrap().clone();
    let spec = json!({"diameterCm": 10.0, "flowM3h": 1.0, "modelId": "fan-36", "placement": "windward"});
    let sizing = f.core.dispatch("supply_fans_size", json!({"projectId": id, "proposal": {}, "fan": spec})).unwrap();
    assert!(sizing["meets"] == true && sizing["quantity"].as_u64().unwrap() > 0, "{sizing}");
    let placed = sizing["fans"].as_array().unwrap();
    assert!(placed.iter().all(|x| x["modelId"] == "fan-36" && x["diameterCm"] == 90.0 && x["flowM3h"] == 18000.0 && x["price"].is_null()));
    let walls: std::collections::BTreeSet<&str> = placed.iter().map(|x| x["wall"].as_str().unwrap()).collect();
    assert_eq!(walls.len(), 1, "a few fans fit on the windward wall alone: {walls:?} (wind from {})", design["windDirectionDeg"]);
    // Saved and simulated, the curve holds them under their rating.
    let mut project = bundle["project"].clone();
    project["proposals"] = json!([{"groups": [], "supplyFans": placed}]);
    f.core.dispatch("project_save", json!({"project": project})).unwrap();
    let sim = f.core.dispatch("simulate", json!({"projectId": id})).unwrap();
    let r = sim["proposed"].as_array().unwrap().iter().find(|r| r["scenarioId"] == design["id"]).unwrap();
    let blown: f64 = r["paths"].as_array().unwrap().iter().filter(|p| p["kind"] == "supply_fan").map(|p| p["inflowM3h"].as_f64().unwrap()).sum();
    assert!(blown < 18000.0 * placed.len() as f64 && blown > 0.5 * 18000.0 * placed.len() as f64, "{blown}");
    // A fan that left the catalog stops the simulation with its name.
    let mut gone = project.clone();
    gone["proposals"][0]["supplyFans"][0]["modelId"] = json!("fan-gone");
    f.core.dispatch("project_save", json!({"project": gone})).unwrap();
    let e = err(&f.core, "simulate", json!({"projectId": id}));
    assert_eq!((e.key(), e.message.params["id"].as_str()), (keys::ERROR_NOT_FOUND_FAN_MODEL, Some("fan-gone")));
}

#[test]
fn the_site_is_located_from_the_shared_map_link() {
    let (_dir, core, _) = with_stubs(Some(1000.0));
    core.dispatch("session_login", json!({"userId": "admin"})).unwrap();
    // The link of the Share button is short: it is opened to find the pin.
    let located = core.dispatch("location_from_link", json!({"url": "https://maps.app.goo.gl/AbCdEf123"})).unwrap();
    assert_eq!(located, json!({"lat": 3.4516, "lon": -76.532, "url": "https://maps.app.goo.gl/AbCdEf123"}));
    let long = core.dispatch("location_from_link", json!({"url": "https://www.google.com/maps/@4.6097,-74.0817,15z"})).unwrap();
    assert_eq!((long["lat"].as_f64(), long["lon"].as_f64()), (Some(4.6097), Some(-74.0817)));
    let e = err(&core, "location_from_link", json!({"url": "https://example.com/somewhere"}));
    assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::ERROR_LOCATION_LINK_NOT_SUPPORTED));

    // The point says what it is called; one at sea has no name, and one off the map is refused.
    let named = core.dispatch("location_name", json!({"lat": 3.4516, "lon": -76.532})).unwrap();
    assert_eq!((named["municipality"].as_str(), named["department"].as_str(), named["name"].is_null()), (Some("Cali"), Some("Valle del Cauca"), true));
    assert!(core.dispatch("location_name", json!({"lat": 5.0, "lon": -79.5})).unwrap().is_null());
    assert_eq!(err(&core, "location_name", json!({"lat": 95.0, "lon": 0.0})).key(), keys::ERROR_LOCATION_OUT_OF_RANGE);

    // The link stays with the project, next to where the point came from.
    let bundle = core.dispatch("project_create", json!({"name": "Bodega", "use": "warehouse"})).unwrap();
    let mut project = bundle["project"].clone();
    project["location"]["lat"] = located["lat"].clone();
    project["location"]["lon"] = located["lon"].clone();
    project["location"]["source"] = json!("map_link");
    project["location"]["mapsUrl"] = located["url"].clone();
    let saved = core.dispatch("project_save", json!({"project": project})).unwrap();
    assert_eq!((&saved["project"]["location"]["source"], &saved["project"]["location"]["mapsUrl"]), (&json!("map_link"), &json!("https://maps.app.goo.gl/AbCdEf123")));
}

/// Sets the sharing service up as an administrator would: address, then key.
fn set_up_sharing(f: &Fixture) {
    let mut settings: Value = f.core.dispatch("settings_get", json!({})).unwrap();
    settings["share"]["baseUrl"] = json!(MEMORY_BASE_URL);
    f.core.dispatch("settings_save", json!({"settings": settings})).unwrap();
    let saved = f.core.dispatch("share_credential_save", json!({"credential": "org-key-0123456789-abcdef"})).unwrap();
    assert_eq!(saved, json!({"configured": true, "suffix": "cdef", "organization": "Test organization"}));
}

#[test]
fn a_project_is_shared_updated_and_revoked_with_a_link() {
    let f = signed_in();
    let bundle = f.core.dispatch("project_create_sample", json!({})).unwrap();
    let id = bundle["project"]["id"].as_str().unwrap().to_string();
    let options = json!({"expiresInDays": 15, "pin": null, "includePrices": false, "includeOptions": true, "includeReport": true, "locale": "es"});

    // Nothing can be published until an administrator sets the service up.
    assert_eq!(f.core.dispatch("share_status", json!({})).unwrap(), json!({"configured": false, "baseUrl": "", "keySuffix": null}));
    let e = err(&f.core, "share_publish", json!({"projectId": id, "options": options}));
    assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::ERROR_SHARE_NOT_CONFIGURED));
    let mut settings: Value = f.core.dispatch("settings_get", json!({})).unwrap();
    settings["share"]["baseUrl"] = json!("http://share.example.com/app");
    assert_eq!(err(&f.core, "settings_save", json!({"settings": settings})).key(), keys::ERROR_SETTINGS_SHARE_URL_INVALID);
    settings["share"]["baseUrl"] = json!(MEMORY_BASE_URL);
    f.core.dispatch("settings_save", json!({"settings": settings})).unwrap();
    // A key the service refuses is not stored.
    assert_eq!(err(&f.core, "share_credential_save", json!({"credential": "wrong-key-0123456789-abcdef"})).key(), keys::ERROR_SHARE_UNAUTHORIZED);
    assert_eq!(err(&f.core, "share_credential_save", json!({"credential": "short"})).key(), keys::ERROR_CREDENTIAL_FORMAT);
    assert!(f.secrets.get(SHARE_KEY).unwrap().is_none());
    set_up_sharing(&f);
    assert_eq!(f.core.dispatch("share_status", json!({})).unwrap(), json!({"configured": true, "baseUrl": MEMORY_BASE_URL, "keySuffix": "cdef"}));
    assert_eq!(f.core.dispatch("share_credential_test", json!({})).unwrap(), json!({"organization": "Test organization"}));

    // The building as it is today: no proposal, no report yet.
    let link = f.core.dispatch("share_publish", json!({"projectId": id, "options": options})).unwrap();
    assert_eq!((link["id"].as_str(), link["status"].as_str(), link["revision"].as_u64(), link["proposalId"].as_str()), (Some("share-1"), Some("active"), Some(1), None));
    assert!(link["url"].as_str().unwrap().starts_with("https://share.test/s/token"));
    assert_eq!((&link["includeReport"], &link["includeOptions"], &link["hasPin"], &link["createdBy"]), (&json!(false), &json!(false), &json!(false), &json!("Administrator")));
    {
        let stored = f.shares.shares.lock().unwrap();
        let upload = &stored[0].upload;
        assert_eq!((upload.project_id.as_str(), upload.expires_in_days, upload.pin.as_deref(), upload.client_name.as_str()), (id.as_str(), 15, None, "Sample client"));
        let names: Vec<&str> = upload.files.iter().map(|f| f.name).collect();
        assert_eq!(names, ["field-current.json"]);
        assert!(upload.files[0].bytes.len() > 50_000 && upload.files[0].bytes.len() < 1_500_000, "{} bytes", upload.files[0].bytes.len());
        assert_eq!((&upload.snapshot["schemaVersion"], &upload.snapshot["proposal"], &upload.snapshot["files"]), (&json!(1), &Value::Null, &json!(["field-current.json"])));
        assert_eq!(upload.snapshot["current"].as_array().unwrap().len(), 3);
    }

    // With two proposals, a report and a preview, the same link is replaced: its address stays.
    let rec = f.core.dispatch("recommend", json!({"projectId": id})).unwrap();
    let mut project = f.core.dispatch("project_get", json!({"id": id})).unwrap()["project"].clone();
    let mut painted = rec["alternatives"][0]["proposal"].clone();
    painted["roofCoating"] = json!({"coatingId": "coating-thermal", "coverage": 1.0});
    project["proposals"] = json!([painted, rec["alternatives"][1]["proposal"].clone()]);
    f.core.dispatch("project_save", json!({"project": project})).unwrap();
    let pdf = base64::engine::general_purpose::STANDARD.encode(b"%PDF-1.4 shared report");
    f.core.dispatch("report_save", json!({"projectId": id, "pdfBase64": pdf})).unwrap();
    let jpeg = format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode([0xFFu8, 0xD8, 0xFF, 0xE0, 0, 16]));
    let with_pin = json!({"expiresInDays": 15, "pin": "4821", "includePrices": true, "includeOptions": true, "includeReport": true, "locale": "en"});
    let updated = f.core.dispatch("share_update", json!({"shareId": "share-1", "options": with_pin, "previewJpeg": jpeg})).unwrap();
    assert_eq!((&updated["url"], updated["revision"].as_u64(), &updated["hasPin"], &updated["proposalId"]), (&link["url"], Some(2), &json!(true), &json!("P1")));
    assert_eq!((&updated["includeReport"], &updated["includeOptions"], &updated["createdAt"]), (&json!(true), &json!(true), &link["createdAt"]));
    {
        let stored = f.shares.shares.lock().unwrap();
        assert_eq!(stored.len(), 1);
        let upload = &stored[0].upload;
        let names: Vec<&str> = upload.files.iter().map(|f| f.name).collect();
        assert_eq!(names, ["field-current.json", "field-proposed.json", "report.pdf", "preview.jpg"]);
        assert_eq!((upload.pin.as_deref(), upload.snapshot["options"].as_array().map(Vec::len), &upload.snapshot["proposal"]["id"]), (Some("4821"), Some(2), &json!("P1")));
        assert_eq!(upload.snapshot["proposalDetails"]["coating"]["name"], "Thermal roof paint");
    }
    assert_eq!(err(&f.core, "share_publish", json!({"projectId": id, "options": {"expiresInDays": 0, "locale": "es"}})).key(), keys::ERROR_SHARE_EXPIRY_OUT_OF_RANGE);
    assert_eq!(err(&f.core, "share_update", json!({"shareId": "share-1", "options": with_pin, "previewJpeg": "data:image/png;base64,AAAA"})).key(), keys::ERROR_SHARE_PREVIEW_INVALID);

    // The list tells how often the client opened it; an open link keeps the project from being deleted.
    let links = f.core.dispatch("shares_list", json!({"projectId": id})).unwrap();
    assert_eq!((links.as_array().unwrap().len(), links[0]["views"].as_u64(), links[0]["status"].as_str()), (1, Some(3), Some("active")));
    let e = err(&f.core, "project_delete", json!({"id": id}));
    assert_eq!((e.key(), e.message.params["count"].as_u64()), (keys::ERROR_PROJECT_HAS_ACTIVE_LINKS, Some(1)));

    let revoked = f.core.dispatch("share_revoke", json!({"id": "share-1"})).unwrap();
    assert_eq!(revoked["status"], "revoked");
    assert!(f.shares.shares.lock().unwrap()[0].revoked);
    assert_eq!(f.core.dispatch("shares_list", json!({"projectId": id})).unwrap()[0]["status"], "revoked");
    // A revoked link cannot be brought back, and a link that never existed is not found.
    assert_eq!(err(&f.core, "share_update", json!({"shareId": "share-1", "options": with_pin})).key(), keys::ERROR_NOT_FOUND_SHARE);
    assert_eq!(err(&f.core, "share_revoke", json!({"id": "nope"})).key(), keys::ERROR_NOT_FOUND_SHARE);
    f.core.dispatch("project_delete", json!({"id": id})).unwrap();

    // Publishing belongs to any advisor; the key, to the administrator.
    f.core.dispatch("share_credential_delete", json!({})).unwrap();
    assert_eq!(f.core.dispatch("share_status", json!({})).unwrap()["configured"], false);
}

#[test]
fn critical_questions_block_the_simulation() {
    let f = signed_in();
    let bundle = f.core.dispatch("project_create_sample", json!({})).unwrap();
    let id = bundle["project"]["id"].as_str().unwrap();
    let mut m: BuildingModel = serde_json::from_value(bundle["model"]["model"].clone()).unwrap();
    m.questions[0].critical = true;
    let r = f.core.dispatch("model_save", json!({"projectId": id, "model": m, "note": "test"})).unwrap();
    assert_eq!(r["version"], 2);
    assert!(r["findings"].as_array().unwrap().iter().any(|x| x["message"]["key"] == keys::FINDING_QUESTIONS_CRITICAL_OPEN && x["severity"] == "error"));
    let e = err(&f.core, "simulate", json!({"projectId": id}));
    assert_eq!((e.code, e.key(), e.message.params["element"].as_str()), (ErrorCode::Validation, keys::ERROR_SIMULATION_MODEL_HAS_ERRORS, Some("questions")));
    assert_eq!(err(&f.core, "recommend", json!({"projectId": id})).key(), keys::ERROR_RECOMMEND_MODEL_HAS_ERRORS);
    m.questions[0].resolved = true;
    m.questions[0].answer = "It does not open".into();
    f.core.dispatch("model_save", json!({"projectId": id, "model": m})).unwrap();
    assert!(f.core.dispatch("simulate", json!({"projectId": id})).is_ok());
    let versions = f.core.dispatch("model_versions", json!({"projectId": id})).unwrap();
    assert_eq!(versions.as_array().unwrap().len(), 3);
    assert_eq!((versions[0]["version"].as_i64(), versions[0]["origin"].as_str(), versions[1]["note"].as_str()), (Some(3), Some("manual"), Some("test")));
    let first: BuildingModel = serde_json::from_value(f.core.dispatch("model_version_get", json!({"projectId": id, "version": 1})).unwrap()).unwrap();
    assert!(!first.questions[0].critical);
}

#[test]
fn reconstruction_with_consent_credential_and_budget() {
    let f = signed_in();
    let bundle = f.core.dispatch("project_create", json!({"name": "Bodega Fontibón", "use": "warehouse", "client": {"name": "Textiles SAS"}})).unwrap();
    let id = bundle["project"]["id"].as_str().unwrap().to_string();
    assert_eq!(bundle["project"]["parameters"]["targetAch"], 6.0);
    assert_eq!(bundle["project"]["status"], "capture");

    let paths: Vec<PathBuf> = (0..3)
        .map(|i| {
            let path = f.dir.path().join(format!("photo{i}.png"));
            photo_import::tests::image(&path, 1000 + 40 * i, 800, 110, true);
            path
        })
        .collect();
    let r = f.core.dispatch("photos_import", json!({"projectId": id, "paths": paths})).unwrap();
    assert_eq!(r["imported"].as_array().unwrap().len(), 3);
    assert_eq!((r["imported"][0]["label"].as_str(), r["imported"][0]["quality"]["issue"].as_str()), (Some("F01"), Some("none")));
    assert!(r["imported"][0].get("hash").is_none() && r["imported"][0].get("file").is_none());
    // Importing the same photo again does not duplicate it.
    let r2 = f.core.dispatch("photos_import", json!({"projectId": id, "paths": [paths[0]]})).unwrap();
    assert_eq!(r2["errors"].as_array().unwrap().len(), 1);
    assert_eq!((r2["errors"][0]["file"].as_str(), r2["errors"][0]["error"]["key"].as_str(), r2["errors"][0]["error"]["code"].as_str()), (Some("photo0.png"), Some(keys::ERROR_PHOTO_DUPLICATE), Some("validation")));
    let photo_id = r["imported"][0]["id"].as_str().unwrap();
    assert_eq!(f.core.dispatch("photo_update", json!({"id": photo_id, "shot": "facade_A"})).unwrap()["shot"], "facade_A");
    assert_eq!(err(&f.core, "photo_update", json!({"id": photo_id, "shot": "fachada_A"})).key(), keys::ERROR_PHOTO_UNKNOWN_SHOT);
    // A single shot takes one photo: assigning another one frees the first.
    let second = r["imported"][1]["id"].as_str().unwrap();
    f.core.dispatch("photo_update", json!({"id": second, "shot": "facade_A"})).unwrap();
    // A thermal picture keeps its point and is never analysed, even if asked to.
    let thermal = f.core.dispatch("photo_update", json!({"id": photo_id, "shot": "thermal", "included": true, "thermal": {"place": "Roof", "tempC": 52.5}})).unwrap();
    assert_eq!((&thermal["included"], &thermal["thermal"]), (&json!(false), &json!({"place": "Roof", "tempC": 52.5})));
    assert_eq!(f.core.dispatch("photo_update", json!({"id": photo_id, "included": true})).unwrap()["thermal"]["place"], "Roof");
    let back = f.core.dispatch("photo_update", json!({"id": photo_id, "shot": ""})).unwrap();
    assert_eq!((&back["included"], &back["thermal"]), (&json!(true), &Value::Null));
    let photos = f.core.dispatch("project_get", json!({"id": id})).unwrap()["photos"].clone();
    assert_eq!((photos[0]["shot"].as_str(), photos[1]["shot"].as_str()), (Some(""), Some("facade_A")));
    assert!(f.core.dispatch("photo_image", json!({"id": photo_id})).unwrap()["url"].as_str().unwrap().starts_with("data:image/jpeg;base64,"));
    assert!(f.core.dispatch("photo_image", json!({"id": photo_id, "full": true})).unwrap()["url"].as_str().unwrap().len() > 1000);

    // Nothing is sent without the client's authorization.
    let e = err(&f.core, "recon_start", json!({"projectId": id}));
    assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::ERROR_RECON_CONSENT_MISSING));
    let mut p: Project = serde_json::from_value(f.core.dispatch("project_get", json!({"id": id})).unwrap()["project"].clone()).unwrap();
    p.consent = Consent { granted: true, granted_by: "Luis Pérez".into(), date: "2026-11-09".into(), method: "signature".into(), note: String::new() };
    p.measurements = SiteMeasurements { length_m: Some(30.0), width_m: Some(20.0), eave_height_m: Some(6.0), ..Default::default() };
    f.core.dispatch("project_save", json!({"project": p})).unwrap();
    // Nor without a credential.
    let e = err(&f.core, "recon_start", json!({"projectId": id}));
    assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::ERROR_RECON_CREDENTIAL_MISSING));
    f.core.dispatch("ai_credential_save", json!({"credential": "test-key", "skipTest": true})).unwrap_err();
    f.secrets.set(credential_name(AiMode::Byok), "test-credential").unwrap();
    assert_eq!(f.core.dispatch("app_info", json!({})).unwrap()["aiCredential"]["suffix"], "tial");

    // AI budget: it blocks, and the admin can authorize.
    p.ai_budget_usd = 0.01;
    f.core.dispatch("project_save", json!({"project": p})).unwrap();
    let e = err(&f.core, "recon_start", json!({"projectId": id}));
    assert_eq!((e.code, e.key()), (ErrorCode::BudgetExceeded, keys::ERROR_RECON_BUDGET_EXCEEDED));
    assert_eq!((e.message.params["budget"].as_f64(), e.message.params["spent"].as_f64()), (Some(0.01), Some(0.0)));
    assert!(e.message.params["cost"].as_f64().unwrap() > 0.01);
    assert_eq!(e.to_json().code, ErrorCode::BudgetExceeded);
    let estimate = f.core.dispatch("recon_start", json!({"projectId": id, "authorize": true})).unwrap();
    assert_eq!(estimate["photosToAnalyze"], 3);
    assert_eq!(estimate["exceedsBudget"], true);
    let end = wait_for_job(&f.core, &id);
    assert_eq!(end.stage, JobStage::Done, "{end:?}");
    assert_eq!(end.version, Some(1));
    assert!(!end.summary.is_empty() && end.error.is_none());
    assert_eq!(f.ai.calls.lock().unwrap().iter().filter(|c| *c == "photo").count(), 3);

    let bundle = f.core.dispatch("project_get", json!({"id": id})).unwrap();
    assert_eq!(bundle["project"]["status"], "model");
    assert_eq!(bundle["model"]["version"]["origin"], "ai");
    assert_eq!(bundle["job"]["stage"], "done");
    assert!(bundle["spentUsd"].as_f64().unwrap() > 0.0);
    assert!(bundle["photos"].as_array().unwrap().iter().all(|p| p["analysis"]["view"].is_string()));
    let openings = bundle["model"]["model"]["openings"].as_array().unwrap();
    assert!(openings.iter().any(|o| !o["pendingFields"].as_array().unwrap().is_empty()), "{openings:?}");
    let questions = bundle["model"]["model"]["questions"].as_array().unwrap();
    assert!(questions.iter().any(|q| q["message"]["key"].as_str().map_or(false, |k| k.starts_with("recon.question.")) && q["text"] == ""));
    assert!(questions.iter().any(|q| q["message"].is_null() && !q["text"].as_str().unwrap().is_empty()));
    let usage = f.core.dispatch("usage_get", json!({})).unwrap();
    assert_eq!(usage["records"].as_array().unwrap().len(), 4);
    assert!(usage["records"].as_array().unwrap().iter().all(|u| u["stage"] == "photo_analysis" || u["stage"] == "fusion"));
    assert_eq!(usage["byProject"][0]["name"], "Bodega Fontibón");
    assert_eq!(usage["byMonth"].as_array().unwrap().len(), 1);
    assert_eq!(f.core.dispatch("usage_get", json!({"projectId": id})).unwrap()["byMonth"][0]["calls"], 4);
    let again = f.core.dispatch("recon_estimate", json!({"projectId": id})).unwrap();
    assert_eq!((again["photos"].as_u64(), again["photosToAnalyze"].as_u64()), (Some(3), Some(0)));

    // Deleting the project keeps the spend, with no project name.
    f.core.dispatch("project_delete", json!({"id": id})).unwrap();
    let usage = f.core.dispatch("usage_get", json!({})).unwrap();
    assert!(usage["byProject"][0]["name"].is_null());
    assert_eq!(usage["records"].as_array().unwrap().len(), 4);
    assert!(f.core.dispatch("recon_status", json!({"projectId": id})).unwrap().is_null());
}

#[test]
fn a_failed_reconstruction_reports_a_structured_error() {
    let dir = tempfile::tempdir().unwrap();
    let secrets = Arc::new(InMemorySecrets::default());
    secrets.set(credential_name(AiMode::Byok), "test-credential").unwrap();
    let mut providers = SimulatedProviders::new(0);
    providers.ai = Arc::new(SimulatedAi { fail_fusion: true, ..Default::default() });
    let core = Core::with(dir.path(), secrets, Arc::new(providers)).unwrap();
    start(&core);
    let bundle = core.dispatch("project_create", json!({"name": "Workshop", "use": "assembly_workshop"})).unwrap();
    let id = bundle["project"]["id"].as_str().unwrap().to_string();
    let path = dir.path().join("a.png");
    photo_import::tests::image(&path, 1000, 800, 110, true);
    core.dispatch("photos_import", json!({"projectId": id, "paths": [path]})).unwrap();
    let mut p: Project = serde_json::from_value(bundle["project"].clone()).unwrap();
    p.consent.granted = true;
    p.measurements = SiteMeasurements { length_m: Some(30.0), width_m: Some(20.0), eave_height_m: Some(6.0), ..Default::default() };
    core.dispatch("project_save", json!({"project": p})).unwrap();
    core.dispatch("recon_start", json!({"projectId": id})).unwrap();
    let end = wait_for_job(&core, &id);
    assert_eq!(end.stage, JobStage::Error);
    let error = end.error.unwrap();
    assert_eq!(error.code, ErrorCode::Network);
    assert!(error.key.starts_with("error.network."), "{error:?}");
    // The analysis already paid for is kept: a retry only pays for the fusion.
    assert_eq!(core.dispatch("recon_estimate", json!({"projectId": id})).unwrap()["photosToAnalyze"], 0);
    assert!(core.dispatch("project_get", json!({"id": id})).unwrap()["model"].is_null());
}

#[test]
fn catalog_calibration_and_history() {
    let f = signed_in();
    let catalog = f.core.dispatch("catalog_get", json!({})).unwrap();
    let mut t: TurbineModel = serde_json::from_value(catalog["catalog"]["turbines"][0].clone()).unwrap();
    t.price = Some(900_000.0);
    f.core.dispatch("turbine_save", json!({"turbine": t})).unwrap();
    t.curve.truncate(1);
    let e = err(&f.core, "turbine_save", json!({"turbine": t}));
    assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::ERROR_TURBINE_CURVE_TOO_SHORT));
    let measurement = |v: f64| {
        json!({"measurement": {"id": "", "modelId": "turbine-24", "date": "2026-11-09", "site": "North warehouse", "throatSpeedMs": v,
            "pointsMeasured": 5, "windMs": 0.0, "indoorTempC": 27.0, "outdoorTempC": 21.0, "stackHeightM": 6.5, "altitudeM": 2600.0}})
    };
    let saved = f.core.dispatch("measurement_save", measurement(0.9)).unwrap();
    assert_eq!(saved["recordedBy"], "Administrator");
    f.core.dispatch("measurement_save", measurement(1.1)).unwrap();
    let list = f.core.dispatch("measurements_list", json!({})).unwrap();
    let of24 = list.as_array().unwrap().iter().find(|m| m["modelId"] == "turbine-24").unwrap();
    assert_eq!(of24["measurements"].as_array().unwrap().len(), 2);
    assert!(of24["measurements"][0]["measuredFlowM3h"].as_f64().unwrap() > 0.0);
    let suggested = of24["suggestedFactor"].as_f64().unwrap();
    assert!(suggested > 0.5 && suggested < 1.5, "{suggested}");
    let applied = f.core.dispatch("calibration_apply", json!({"modelId": "turbine-24"})).unwrap();
    assert_eq!(applied["correctionFactor"].as_f64().unwrap(), suggested);
    assert_eq!(err(&f.core, "calibration_apply", json!({"modelId": "turbine-31"})).key(), keys::ERROR_CALIBRATION_NO_MEASUREMENTS);
    let history = f.core.dispatch("catalog_get", json!({})).unwrap()["history"].clone();
    assert_eq!(history.as_array().unwrap().len(), 2);
    assert_eq!((history[0]["entity"].as_str(), history[0]["action"].as_str(), history[0]["entityId"].as_str()), (Some("turbine"), Some("updated"), Some("turbine-24")));
    assert_eq!(history[1]["after"]["price"], 900_000.0);
    assert!(history[1]["before"]["price"].is_null());

    let base = f.core.dispatch("base_save", json!({"base": {"id": "", "name": "Curb base", "roofMaterials": ["concrete_slab"], "price": 120000.0}})).unwrap();
    assert!(base["id"].as_str().unwrap().starts_with("base-") && base["active"] == true);
    assert_eq!(f.core.dispatch("catalog_get", json!({})).unwrap()["history"][0]["action"], "created");
    f.core.dispatch("measurement_delete", json!({"id": saved["id"]})).unwrap();
    let list = f.core.dispatch("measurements_list", json!({})).unwrap();
    assert_eq!(list.as_array().unwrap().iter().find(|m| m["modelId"] == "turbine-24").unwrap()["measurements"].as_array().unwrap().len(), 1);
}

#[test]
fn export_and_import_through_the_api() {
    let f = signed_in();
    let id = f.core.dispatch("project_create_sample", json!({})).unwrap()["project"]["id"].as_str().unwrap().to_string();
    let path = f.dir.path().join("sample.yuxi");
    assert_eq!(f.core.dispatch("project_export", json!({"id": id, "path": path})).unwrap()["path"].as_str().map(PathBuf::from), Some(path.clone()));
    // Importing over an existing project needs an explicit replace.
    let e = err(&f.core, "project_import", json!({"path": path}));
    assert_eq!((e.code, e.key(), e.message.params["name"].as_str()), (ErrorCode::Validation, keys::PROJECT_IMPORT_EXISTS, Some("Sample · 30 × 20 m warehouse")));
    assert_eq!(f.core.dispatch("project_import", json!({"path": path, "replace": true})).unwrap()["id"], id.as_str());
    f.core.dispatch("project_delete", json!({"id": id})).unwrap();
    assert!(f.core.dispatch("projects_list", json!({})).unwrap().as_array().unwrap().is_empty());
    let r = f.core.dispatch("project_import", json!({"path": path})).unwrap();
    assert_eq!(r["id"], id.as_str());
    assert_eq!(r["name"], "Sample · 30 × 20 m warehouse");
    assert!(r["exportedWithVersion"].is_null());
    assert!(f.core.dispatch("simulate", json!({"projectId": id})).is_ok());
    let list = f.core.dispatch("projects_list", json!({})).unwrap();
    assert_eq!((list[0]["use"].as_str(), list[0]["status"].as_str(), list[0]["city"].as_str(), list[0]["photos"].as_u64()), (Some("warehouse"), Some("simulated"), Some("Bogotá"), Some(0)));

    // A file that is not an archive, and an archive of the Spanish format.
    let junk = f.dir.path().join("junk.yuxi");
    std::fs::write(&junk, b"not a zip").unwrap();
    assert_eq!(err(&f.core, "project_import", json!({"path": junk})).code, ErrorCode::Io);
    let legacy = f.dir.path().join("legacy.yuxi");
    {
        use std::io::Write;
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&legacy).unwrap());
        zip.start_file("manifiesto.json", zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(br#"{"formato":"yuxi-proyecto","version_formato":1,"version_app":"0.1.0","exportado_el":"2026-11-01T10:00:00","proyecto":"Bodega"}"#).unwrap();
        zip.start_file("proyecto.json", zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(b"{}").unwrap();
        zip.finish().unwrap();
    }
    let e = err(&f.core, "project_import", json!({"path": legacy}));
    assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::ERROR_ARCHIVE_LEGACY_VERSION));
}

// ---------------------------------------------------------------------------
// Climate, through stub providers
// ---------------------------------------------------------------------------

/// Providers that answer from memory and record what they were asked for.
#[derive(Default)]
struct StubProviders {
    /// `None` makes the elevation service fail.
    terrain_m: Option<f64>,
    weather_requests: Arc<Mutex<Vec<(WeatherProviderId, String, i32)>>>,
}

struct StubWeather {
    id: WeatherProviderId,
    key: String,
    requests: Arc<Mutex<Vec<(WeatherProviderId, String, i32)>>>,
}

impl WeatherProvider for StubWeather {
    fn id(&self) -> WeatherProviderId {
        self.id
    }
    fn licensed(&self) -> bool {
        self.id == WeatherProviderId::NasaPower || !self.key.is_empty()
    }
    fn hourly(&self, lat: f64, lon: f64, year: i32) -> AppResult<HourlySeries> {
        self.requests.lock().unwrap().push((self.id, self.key.clone(), year));
        Ok(HourlySeries { lat, lon, ..synthetic_series() })
    }
}

struct StubElevation(Option<f64>);

impl ElevationProvider for StubElevation {
    fn elevation_m(&self, _lat: f64, _lon: f64) -> AppResult<f64> {
        self.0.ok_or_else(|| AppError::network(keys::ERROR_NETWORK_ELEVATION_UNAVAILABLE).with("detail", "offline"))
    }
}

impl ProviderFactory for StubProviders {
    fn ai(&self, _settings: &AiSettings, _credential: &str) -> AppResult<Box<dyn AiGateway>> {
        Ok(Box::new(SimulatedAi::default()))
    }
    fn weather(&self, settings: &WeatherSettings) -> Box<dyn WeatherProvider> {
        Box::new(StubWeather { id: settings.provider, key: settings.open_meteo_api_key.clone(), requests: self.weather_requests.clone() })
    }
    fn elevation(&self, _settings: &WeatherSettings) -> Box<dyn ElevationProvider> {
        Box::new(StubElevation(self.terrain_m))
    }
    fn place_names(&self) -> Box<dyn PlaceNames> {
        Box::new(StubPlaces)
    }
    fn links(&self) -> Box<dyn LinkResolver> {
        Box::new(StubLinks)
    }
    fn share(&self, settings: &ShareSettings, key: &str) -> AppResult<Box<dyn ShareService>> {
        crate::adapters::share_service(settings, key)
    }
}

/// Everything is in Cali, but the sea has no name.
struct StubPlaces;

impl PlaceNames for StubPlaces {
    fn name_of(&self, _lat: f64, lon: f64) -> AppResult<Option<NamedPoint>> {
        Ok((lon > -78.0).then(|| NamedPoint {
            name: None,
            locality: Some("Salomia".into()),
            address: "Calle 44, Salomia".into(),
            municipality: Some("Cali".into()),
            department: Some("Valle del Cauca".into()),
        }))
    }
}

/// Every short link leads to the same warehouse in Cali.
struct StubLinks;

impl LinkResolver for StubLinks {
    fn open(&self, _url: &str) -> AppResult<LinkTarget> {
        Ok(LinkTarget { url: "https://www.google.com/maps/place/Bodega/@3.4520,-76.5310,17z/data=!3m1!4b1!8m2!3d3.4516!4d-76.532".into(), body: String::new() })
    }
}

fn with_stubs(terrain_m: Option<f64>) -> (tempfile::TempDir, Core, Arc<Mutex<Vec<(WeatherProviderId, String, i32)>>>) {
    let dir = tempfile::tempdir().unwrap();
    let providers = StubProviders { terrain_m, ..Default::default() };
    let requests = providers.weather_requests.clone();
    let core = Core::with(dir.path(), Arc::new(InMemorySecrets::default()), Arc::new(providers)).unwrap();
    start(&core);
    (dir, core, requests)
}

#[test]
fn offline_climate_and_base_model() {
    let f = signed_in();
    let bundle = f.core.dispatch("project_create", json!({"name": "Workshop", "use": "welding_workshop"})).unwrap();
    let id = bundle["project"]["id"].as_str().unwrap().to_string();
    assert_eq!((bundle["project"]["parameters"]["targetAch"].as_f64(), bundle["project"]["parameters"]["loads"]["heatPerPersonW"].as_f64()), (Some(22.0), Some(130.0)));
    let e = err(&f.core, "model_create_base", json!({"projectId": id}));
    assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::ERROR_MODEL_MEASUREMENTS_MISSING));
    assert_eq!(err(&f.core, "simulate", json!({"projectId": id})).key(), keys::ERROR_MODEL_MISSING);
    let mut p: Project = serde_json::from_value(bundle["project"].clone()).unwrap();
    p.measurements = SiteMeasurements { length_m: Some(12.0), width_m: Some(8.0), eave_height_m: Some(4.0), ..Default::default() };
    f.core.dispatch("project_save", json!({"project": p})).unwrap();
    let with_model = f.core.dispatch("model_create_base", json!({"projectId": id})).unwrap();
    assert_eq!(with_model["model"]["model"]["envelope"]["lengthM"], 12.0);
    assert_eq!((with_model["model"]["version"]["origin"].as_str(), with_model["project"]["status"].as_str()), (Some("base"), Some("model")));
    assert_eq!(err(&f.core, "simulate", json!({"projectId": id})).key(), keys::ERROR_SIMULATION_NO_SCENARIOS);
    assert_eq!(err(&f.core, "scenarios_generate", json!({"projectId": id, "month": null})).key(), keys::ERROR_CLIMATE_MISSING);
    assert_eq!(err(&f.core, "scenarios_day_night", json!({"projectId": id, "include": true})).key(), keys::ERROR_CLIMATE_MISSING);
    assert_eq!(err(&f.core, "climate_download", json!({"projectId": id})).key(), keys::ERROR_CLIMATE_COORDINATES_MISSING);
    let e = err(&f.core, "climate_use_city", json!({"projectId": id, "city": "Atlantis"}));
    assert_eq!((e.code, e.key(), e.message.params["city"].as_str()), (ErrorCode::NotFound, keys::ERROR_NOT_FOUND_CITY, Some("Atlantis")));
    let with_climate = f.core.dispatch("climate_use_city", json!({"projectId": id, "city": "Barranquilla"})).unwrap();
    assert_eq!(with_climate["project"]["scenarios"].as_array().unwrap().len(), 3);
    assert_eq!(with_climate["project"]["location"]["altitudeM"], 18.0);
    assert_eq!(with_climate["project"]["location"]["city"], "Barranquilla");
    assert!(f.core.dispatch("simulate", json!({"projectId": id})).is_ok());
}

#[test]
fn climate_download_uses_the_configured_provider_and_keeps_custom_scenarios() {
    let (_dir, core, requests) = with_stubs(Some(2557.0));
    let location = json!({"address": "", "city": "Bogotá", "lat": 4.65, "lon": -74.1, "altitudeM": 0.0, "terrain": "suburban", "shelter": "semi_sheltered", "source": "map"});
    let bundle = core.dispatch("project_create", json!({"name": "Plant", "use": "warehouse", "location": location})).unwrap();
    let id = bundle["project"]["id"].as_str().unwrap().to_string();

    // NASA POWER unless the settings say otherwise: the terrain elevation fills the missing altitude.
    let b = core.dispatch("climate_download", json!({"projectId": id})).unwrap();
    let climate = &b["project"]["climate"];
    assert_eq!((climate["provider"].as_str(), climate["licensed"].as_bool(), climate["year"].as_i64()), (Some("nasa_power"), Some(true), Some(crate::clock::last_full_year() as i64)));
    assert_eq!(climate["months"][0]["day"]["meanWindKmh"], 6.0);
    assert_eq!(climate["months"][0]["night"]["meanWindKmh"], 2.0);
    assert_eq!(climate["elevationM"], 2582.0);
    assert_eq!(b["project"]["location"]["altitudeM"], 2557.0, "the elevation service wins over the weather grid");
    let scenarios = b["project"]["scenarios"].as_array().unwrap();
    assert_eq!(scenarios.len(), 3);
    assert_eq!((scenarios[1]["windKmh"].as_f64(), scenarios[1]["month"].as_u64(), scenarios[1]["name"].as_str()), (Some(6.0), Some(3), Some("")));

    // The advisor closes a gate in a default scenario and adds a design scenario of their own.
    let mut p: Project = serde_json::from_value(b["project"].clone()).unwrap();
    p.scenarios[1].opening_states.insert("P1".into(), 0.25);
    let mut custom = p.scenarios[2].clone();
    custom.id = "storm".into();
    custom.name = "Storm".into();
    custom.kind = crate::domain::project::ScenarioKind::Custom;
    custom.is_design = true;
    p.scenarios[1].is_design = false;
    p.scenarios.push(custom);
    core.dispatch("project_save", json!({"project": p})).unwrap();

    // Open-Meteo, chosen in the settings: free for evaluation, licensed once a key is stored.
    let mut settings = Settings::default();
    settings.weather.provider = WeatherProviderId::OpenMeteo;
    core.dispatch("settings_save", json!({"settings": settings})).unwrap();
    let b = core.dispatch("climate_download", json!({"projectId": id})).unwrap();
    assert_eq!((b["project"]["climate"]["provider"].as_str(), b["project"]["climate"]["licensed"].as_bool()), (Some("open_meteo"), Some(false)));
    settings.weather.open_meteo_api_key = "om-key".into();
    core.dispatch("settings_save", json!({"settings": settings})).unwrap();
    let b = core.dispatch("climate_download", json!({"projectId": id})).unwrap();
    assert_eq!((b["project"]["climate"]["provider"].as_str(), b["project"]["climate"]["licensed"].as_bool()), (Some("open_meteo"), Some(true)));
    assert_eq!(b["project"]["location"]["altitudeM"], 2557.0, "an altitude already set is not overwritten");
    let scenarios = b["project"]["scenarios"].as_array().unwrap();
    assert_eq!(scenarios.iter().map(|s| s["id"].as_str().unwrap()).collect::<Vec<_>>(), ["calm", "mean-wind", "high-wind", "storm"]);
    assert_eq!(scenarios[1]["openingStates"]["P1"], 0.25);
    assert_eq!((scenarios[1]["isDesign"].as_bool(), scenarios[3]["isDesign"].as_bool(), scenarios[3]["name"].as_str()), (Some(false), Some(true), Some("Storm")));
    let year = crate::clock::last_full_year();
    assert_eq!(*requests.lock().unwrap(), vec![(WeatherProviderId::NasaPower, String::new(), year), (WeatherProviderId::OpenMeteo, String::new(), year), (WeatherProviderId::OpenMeteo, "om-key".to_string(), year)]);

    // A month with no data falls back to the hottest; the parameter is kept.
    let b = core.dispatch("scenarios_generate", json!({"projectId": id, "month": 7})).unwrap();
    assert_eq!((b["project"]["parameters"]["designMonth"].as_u64(), b["project"]["scenarios"][0]["month"].as_u64()), (Some(7), Some(3)));

    // The average of the day and the night goes in before the custom one, with the doors of the design scenario.
    // Nothing else moves: neither a value corrected by hand nor the design scenario.
    let mut p: Project = serde_json::from_value(b["project"].clone()).unwrap();
    p.scenarios[1].wind_kmh = 7.7;
    p.scenarios[3].opening_states.insert("P1".into(), 0.5);
    core.dispatch("project_save", json!({"project": p})).unwrap();
    let ids = |b: &Value| b["project"]["scenarios"].as_array().unwrap().iter().map(|s| s["id"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    let design = |b: &Value| b["project"]["scenarios"].as_array().unwrap().iter().filter(|s| s["isDesign"] == true).map(|s| s["id"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    let include = |on: bool| core.dispatch("scenarios_day_night", json!({"projectId": id, "include": on})).unwrap();
    for _ in 0..2 {
        let b = include(true);
        assert_eq!((ids(&b), design(&b)), (["calm", "mean-wind", "high-wind", "day-night", "storm"].map(String::from).to_vec(), vec!["storm".to_string()]));
        let s = &b["project"]["scenarios"];
        assert_eq!((s[1]["windKmh"].as_f64(), s[3]["openingStates"]["P1"].as_f64(), s[3]["kind"].as_str()), (Some(7.7), Some(0.5), Some("day_night")));
    }
    // It follows another month or a city, also as the design scenario; without it the design goes back to the mean wind.
    let mut p: Project = serde_json::from_value(include(true)["project"].clone()).unwrap();
    p.scenarios.iter_mut().for_each(|s| s.is_design = s.id == "day-night");
    core.dispatch("project_save", json!({"project": p})).unwrap();
    let b = core.dispatch("climate_use_city", json!({"projectId": id, "city": "Medellín"})).unwrap();
    assert_eq!((ids(&b).len(), design(&b), b["project"]["scenarios"][3]["openingStates"]["P1"].as_f64()), (5, vec!["day-night".to_string()], Some(0.5)));
    let b = include(false);
    assert_eq!((ids(&b), design(&b)), (["calm", "mean-wind", "high-wind", "storm"].map(String::from).to_vec(), vec!["mean-wind".to_string()]));

    assert_eq!(core.dispatch("location_elevation", json!({"lat": 4.65, "lon": -74.1})).unwrap(), json!({"elevationM": 2557.0}));
    let e = err(&core, "location_elevation", json!({"lat": 94.0, "lon": -74.1}));
    assert_eq!((e.code, e.key()), (ErrorCode::Validation, keys::ERROR_LOCATION_OUT_OF_RANGE));
    let mut p: Project = serde_json::from_value(b["project"].clone()).unwrap();
    p.location.lon = Some(200.0);
    core.dispatch("project_save", json!({"project": p})).unwrap();
    assert_eq!(err(&core, "climate_download", json!({"projectId": id})).key(), keys::ERROR_LOCATION_OUT_OF_RANGE);
}

#[test]
fn climate_download_falls_back_to_the_grid_elevation() {
    let (_dir, core, _) = with_stubs(None);
    let location = json!({"lat": 4.65, "lon": -74.1, "altitudeM": 0.0, "terrain": "open", "shelter": "exposed"});
    let id = core.dispatch("project_create", json!({"name": "Plant", "use": "warehouse", "location": location})).unwrap()["project"]["id"].as_str().unwrap().to_string();
    let b = core.dispatch("climate_download", json!({"projectId": id})).unwrap();
    assert_eq!(b["project"]["location"]["altitudeM"], 2582.0);
    let e = err(&core, "location_elevation", json!({"lat": 4.65, "lon": -74.1}));
    assert_eq!((e.code, e.key()), (ErrorCode::Network, keys::ERROR_NETWORK_ELEVATION_UNAVAILABLE));
}
