//! Structured messages and the core's single error type.
//!
//! No display text crosses the boundary: the core emits a key from the catalogs
//! in `packages/ui/src/i18n/messages/*.json` plus raw parameters in metric units, and the UI
//! renders it in the user's language and units. Every key the core can emit is
//! declared in [`keys`]; a test keeps the declarations and both catalogs in sync.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::sync::OnceLock;

pub type Params = BTreeMap<String, Value>;

/// A translatable message: a catalog key plus raw parameters.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct Message {
    pub key: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub params: Params,
}

impl Message {
    pub fn new(key: &str) -> Self {
        Message { key: key.to_string(), params: Params::new() }
    }

    /// Adds a parameter. Names are lowerCamelCase; numbers go in metric units,
    /// unformatted, and fractions (for `pct`) as 0 to 1.
    pub fn with(mut self, name: &str, value: impl Into<Value>) -> Self {
        self.params.insert(name.to_string(), value.into());
        self
    }

    /// English rendering, for logs and tests.
    pub fn render_en(&self) -> String {
        render_en(&self.key, &self.params)
    }

    fn sort_key(&self) -> String {
        format!("{}\u{1}{}", self.key, serde_json::to_string(&self.params).unwrap_or_default())
    }
}

/// Sorts and removes duplicates, so a notice raised by several paths shows once
/// and the order does not depend on the order of evaluation.
pub fn sort_dedup(messages: &mut Vec<Message>) {
    messages.sort_by_key(|m| m.sort_key());
    messages.dedup();
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    Validation,
    NotFound,
    Forbidden,
    /// The AI budget of the project would be exceeded; an admin may authorize it.
    BudgetExceeded,
    Network,
    Ai,
    Storage,
    Io,
    Internal,
}

/// The core's error: a code the UI can react to, plus a message key and its
/// parameters. `Display` gives the English rendering.
#[derive(Debug, Clone, PartialEq)]
pub struct AppError {
    pub code: ErrorCode,
    pub message: Message,
}

impl AppError {
    pub fn new(code: ErrorCode, key: &str) -> Self {
        AppError { code, message: Message::new(key) }
    }

    pub fn validation(key: &str) -> Self {
        Self::new(ErrorCode::Validation, key)
    }

    pub fn not_found(key: &str) -> Self {
        Self::new(ErrorCode::NotFound, key)
    }

    pub fn forbidden(key: &str) -> Self {
        Self::new(ErrorCode::Forbidden, key)
    }

    pub fn budget_exceeded(key: &str) -> Self {
        Self::new(ErrorCode::BudgetExceeded, key)
    }

    pub fn network(key: &str) -> Self {
        Self::new(ErrorCode::Network, key)
    }

    pub fn ai(key: &str) -> Self {
        Self::new(ErrorCode::Ai, key)
    }

    pub fn storage(key: &str) -> Self {
        Self::new(ErrorCode::Storage, key)
    }

    pub fn io(key: &str) -> Self {
        Self::new(ErrorCode::Io, key)
    }

    pub fn internal(key: &str) -> Self {
        Self::new(ErrorCode::Internal, key)
    }

    pub fn with(mut self, name: &str, value: impl Into<Value>) -> Self {
        self.message = self.message.with(name, value);
        self
    }

    pub fn key(&self) -> &str {
        &self.message.key
    }

    pub fn to_json(&self) -> AppErrorJson {
        AppErrorJson { code: self.code, key: self.message.key.clone(), params: self.message.params.clone(), message: self.to_string() }
    }
}

impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message.render_en())
    }
}

impl std::error::Error for AppError {}

/// Wire form of [`AppError`].
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct AppErrorJson {
    pub code: ErrorCode,
    pub key: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub params: Params,
    /// English rendering, for logs and as a last-resort fallback.
    pub message: String,
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        AppError::io(keys::ERROR_IO).with("detail", e.to_string())
    }
}

impl From<serde_json::Error> for AppError {
    fn from(e: serde_json::Error) -> Self {
        AppError::validation(keys::ERROR_DATA_UNEXPECTED_FORMAT).with("detail", e.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;

// ---------------------------------------------------------------------------
// English rendering. The English catalog is compiled in so the fallback text
// of an error can never drift from what the UI shows.
// ---------------------------------------------------------------------------

const EN_CATALOG: &str = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../packages/ui/src/i18n/messages/en.json"));

/// Placeholder formats the UI renderer understands.
pub const FORMATS: [&str; 13] =
    ["num0", "num1", "num2", "pct", "length_m", "area_m2", "volume_m3", "flow_m3h", "temp_c", "temp_delta_c", "speed_ms", "speed_kmh", "usd"];

fn en_catalog() -> &'static BTreeMap<String, String> {
    static CATALOG: OnceLock<BTreeMap<String, String>> = OnceLock::new();
    CATALOG.get_or_init(|| serde_json::from_str(EN_CATALOG).unwrap_or_default())
}

/// One `{name}` or `{name:format}` placeholder of a template.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct Placeholder {
    pub name: String,
    pub format: Option<String>,
}

/// Splits a template into literal text and placeholders.
fn segments(template: &str) -> Vec<Result<String, Placeholder>> {
    let mut out = vec![];
    let mut rest = template;
    while let Some(start) = rest.find('{') {
        let Some(len) = rest[start..].find('}') else { break };
        if start > 0 {
            out.push(Ok(rest[..start].to_string()));
        }
        let inner = &rest[start + 1..start + len];
        let (name, format) = match inner.split_once(':') {
            Some((n, f)) => (n, Some(f.to_string())),
            None => (inner, None),
        };
        out.push(Err(Placeholder { name: name.to_string(), format }));
        rest = &rest[start + len + 1..];
    }
    if !rest.is_empty() {
        out.push(Ok(rest.to_string()));
    }
    out
}

pub fn placeholders(template: &str) -> Vec<Placeholder> {
    segments(template).into_iter().filter_map(Result::err).collect()
}

fn format_value(value: Option<&Value>, format: Option<&str>) -> String {
    let Some(value) = value else { return "?".to_string() };
    let Some(n) = value.as_f64() else {
        return match value {
            Value::String(s) => s.clone(),
            Value::Null => String::new(),
            other => other.to_string(),
        };
    };
    match format {
        None => format!("{n:.0}"),
        Some("num0") => format!("{n:.0}"),
        Some("num1") => format!("{n:.1}"),
        Some("num2") => format!("{n:.2}"),
        Some("pct") => format!("{:.0} %", n * 100.0),
        Some("length_m") => format!("{n:.2} m"),
        Some("area_m2") => format!("{n:.1} m²"),
        Some("volume_m3") => format!("{n:.0} m³"),
        Some("flow_m3h") => format!("{n:.0} m³/h"),
        Some("temp_c") | Some("temp_delta_c") => format!("{n:.1} °C"),
        Some("speed_ms") => format!("{n:.1} m/s"),
        Some("speed_kmh") => format!("{n:.1} km/h"),
        Some("usd") => format!("US${n:.2}"),
        Some(_) => n.to_string(),
    }
}

/// Renders a message in English with metric units.
pub fn render_en(key: &str, params: &Params) -> String {
    let Some(template) = en_catalog().get(key) else {
        return if params.is_empty() { key.to_string() } else { format!("{key} {}", serde_json::to_string(params).unwrap_or_default()) };
    };
    segments(template)
        .into_iter()
        .map(|s| match s {
            Ok(text) => text,
            Err(p) => format_value(params.get(&p.name), p.format.as_deref()),
        })
        .collect()
}

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

macro_rules! message_keys {
    ($($(#[$doc:meta])* $name:ident = $key:literal;)*) => {
        $($(#[$doc])* pub const $name: &str = $key;)*
        /// Every key the core can emit.
        pub const ALL: &[&str] = &[$($key),*];
    };
}

/// Every message key the core can emit. The comment on each key lists its
/// parameters; a parameter followed by a format is a raw metric number.
pub mod keys {
    message_keys! {
        // --- Generic errors ------------------------------------------------
        /// `detail`
        ERROR_STORAGE = "error.storage";
        /// `detail`
        ERROR_STORAGE_CORRUPT_RECORD = "error.storage.corrupt_record";
        /// `detail`
        ERROR_IO = "error.io";
        /// `detail`
        ERROR_DATA_UNEXPECTED_FORMAT = "error.data.unexpected_format";
        /// `detail`
        ERROR_INTERNAL = "error.internal";
        /// `command`
        ERROR_COMMAND_UNKNOWN = "error.command.unknown";
        /// `command`, `detail`
        ERROR_ARGS_INVALID = "error.args.invalid";
        ERROR_SESSION_REQUIRED = "error.session.required";
        ERROR_SESSION_WRONG_PIN = "error.session.wrong_pin";
        ERROR_FORBIDDEN_REQUIRES_ENGINEER = "error.forbidden.requires_engineer";
        ERROR_FORBIDDEN_REQUIRES_ADMIN = "error.forbidden.requires_admin";
        /// `detail`
        ERROR_KEYCHAIN = "error.keychain";

        // --- Not found -----------------------------------------------------
        ERROR_NOT_FOUND_PROJECT = "error.not_found.project";
        ERROR_NOT_FOUND_PHOTO = "error.not_found.photo";
        ERROR_NOT_FOUND_PHOTO_FILE = "error.not_found.photo_file";
        ERROR_NOT_FOUND_MODEL_VERSION = "error.not_found.model_version";
        ERROR_NOT_FOUND_USER = "error.not_found.user";
        ERROR_NOT_FOUND_SCENARIO = "error.not_found.scenario";
        ERROR_NOT_FOUND_REPORT = "error.not_found.report";
        ERROR_NOT_FOUND_VIDEO = "error.not_found.video";
        /// `id`
        ERROR_NOT_FOUND_TURBINE_MODEL = "error.not_found.turbine_model";
        /// `id`
        ERROR_NOT_FOUND_FAN_MODEL = "error.not_found.fan_model";
        /// `city`
        ERROR_NOT_FOUND_CITY = "error.not_found.city";
        /// `id`
        ERROR_NOT_FOUND_COATING = "error.not_found.coating";
        ERROR_NOT_FOUND_PROPOSAL = "error.not_found.proposal";
        ERROR_NOT_FOUND_SHARE = "error.not_found.share";

        // --- Users, settings and credentials -------------------------------
        ERROR_USER_NAME_REQUIRED = "error.user.name_required";
        ERROR_USER_LAST_ADMIN = "error.user.last_admin";
        ERROR_USER_PIN_INVALID = "error.user.pin_invalid";
        ERROR_SETTINGS_BUDGET_NOT_POSITIVE = "error.settings.budget_not_positive";
        ERROR_SETTINGS_ACCENT_COLOR_INVALID = "error.settings.accent_color_invalid";
        ERROR_SETTINGS_LOGO_INVALID = "error.settings.logo_invalid";
        /// `maxKb`
        ERROR_SETTINGS_LOGO_TOO_LARGE = "error.settings.logo_too_large";
        ERROR_SETTINGS_CURRENCY_INVALID = "error.settings.currency_invalid";
        ERROR_SETTINGS_MANAGED_URL_INVALID = "error.settings.managed_url_invalid";
        ERROR_SETTINGS_SHARE_URL_INVALID = "error.settings.share_url_invalid";
        ERROR_CREDENTIAL_FORMAT = "error.credential.format";
        ERROR_CREDENTIAL_MISSING = "error.credential.missing";

        // --- AI gateway ------------------------------------------------------
        /// `model`
        ERROR_AI_UNSUPPORTED_MODEL = "error.ai.unsupported_model";
        ERROR_AI_INVALID_CREDENTIAL = "error.ai.invalid_credential";
        ERROR_AI_BILLING = "error.ai.billing";
        /// `detail`
        ERROR_AI_FORBIDDEN = "error.ai.forbidden";
        /// `detail`
        ERROR_AI_MODEL_UNAVAILABLE = "error.ai.model_unavailable";
        ERROR_AI_REQUEST_TOO_LARGE = "error.ai.request_too_large";
        ERROR_AI_RATE_LIMITED = "error.ai.rate_limited";
        /// `status`
        ERROR_AI_OVERLOADED = "error.ai.overloaded";
        /// `status`, `detail`
        ERROR_AI_STATUS = "error.ai.status";
        ERROR_AI_REFUSED = "error.ai.refused";
        ERROR_AI_TRUNCATED = "error.ai.truncated";
        /// `detail`
        ERROR_AI_SCHEMA_MISMATCH = "error.ai.schema_mismatch";
        /// `photo`, `detail`
        ERROR_AI_PHOTO_ANALYSIS_FORMAT = "error.ai.photo_analysis_format";
        ERROR_AI_MANAGED_URL_MISSING = "error.ai.managed_url_missing";
        /// `detail`
        ERROR_NETWORK_AI_UNREACHABLE = "error.network.ai_unreachable";
        /// `detail`
        ERROR_NETWORK_AI_STREAM_INTERRUPTED = "error.network.ai_stream_interrupted";
        ERROR_NETWORK_AI_INCOMPLETE = "error.network.ai_incomplete";
        ERROR_NETWORK_NO_RESPONSE = "error.network.no_response";

        // --- Weather, elevation and location -------------------------------
        /// `detail`
        ERROR_NETWORK_WEATHER_UNEXPECTED = "error.network.weather_unexpected";
        ERROR_NETWORK_WEATHER_INCOMPLETE = "error.network.weather_incomplete";
        ERROR_NETWORK_WEATHER_NO_VALID_HOURS = "error.network.weather_no_valid_hours";
        /// `status`, `detail`
        ERROR_NETWORK_WEATHER_STATUS = "error.network.weather_status";
        /// `detail`
        ERROR_NETWORK_WEATHER_UNREACHABLE = "error.network.weather_unreachable";
        /// `detail`
        ERROR_NETWORK_ELEVATION_UNAVAILABLE = "error.network.elevation_unavailable";
        /// `detail`
        ERROR_NETWORK_PLACE_UNAVAILABLE = "error.network.place_unavailable";
        ERROR_LOCATION_OUT_OF_RANGE = "error.location.out_of_range";
        ERROR_LOCATION_LINK_NOT_SUPPORTED = "error.location.link_not_supported";
        /// `detail`
        ERROR_LOCATION_LINK_UNREACHABLE = "error.location.link_unreachable";
        ERROR_LOCATION_LINK_WITHOUT_COORDINATES = "error.location.link_without_coordinates";
        ERROR_CLIMATE_COORDINATES_MISSING = "error.climate.coordinates_missing";
        ERROR_CLIMATE_MISSING = "error.climate.missing";

        // --- Projects and archives -----------------------------------------
        ERROR_PROJECT_NAME_REQUIRED = "error.project.name_required";
        ERROR_PROJECT_TARGET_ACH_NOT_POSITIVE = "error.project.target_ach_not_positive";
        ERROR_PROJECT_BUDGET_ADMIN_ONLY = "error.project.budget_admin_only";
        /// `name`. The UI offers to replace the project.
        PROJECT_IMPORT_EXISTS = "project.import.exists";
        /// `detail`
        ERROR_ARCHIVE_INVALID = "error.archive.invalid";
        ERROR_ARCHIVE_NOT_YUXI = "error.archive.not_yuxi";
        ERROR_ARCHIVE_NEWER_VERSION = "error.archive.newer_version";
        ERROR_ARCHIVE_LEGACY_VERSION = "error.archive.legacy_version";
        ERROR_ARCHIVE_INVALID_PROJECT_ID = "error.archive.invalid_project_id";
        ERROR_ARCHIVE_UNSAFE_PATHS = "error.archive.unsafe_paths";
        /// `entry`
        ERROR_ARCHIVE_MISSING_ENTRY = "error.archive.missing_entry";
        /// `path`, `detail`
        ERROR_ARCHIVE_CREATE_FAILED = "error.archive.create_failed";
        /// `path`, `detail`
        ERROR_ARCHIVE_OPEN_FAILED = "error.archive.open_failed";

        // --- Photos --------------------------------------------------------
        /// `file`, `detail`
        ERROR_PHOTO_UNREADABLE = "error.photo.unreadable";
        /// `file`
        ERROR_PHOTO_NOT_AN_IMAGE = "error.photo.not_an_image";
        /// `file`
        ERROR_PHOTO_UNSUPPORTED_FORMAT = "error.photo.unsupported_format";
        /// `file`, `detail`
        ERROR_PHOTO_CORRUPT = "error.photo.corrupt";
        /// `file`, `width`, `height` (pixels)
        ERROR_PHOTO_TOO_SMALL = "error.photo.too_small";
        ERROR_PHOTO_HEIC_MACOS_ONLY = "error.photo.heic_macos_only";
        ERROR_PHOTO_HEIC_CONVERSION_FAILED = "error.photo.heic_conversion_failed";
        /// `detail`
        ERROR_PHOTO_SAVE_FAILED = "error.photo.save_failed";
        /// `max`
        ERROR_PHOTO_LIMIT_REACHED = "error.photo.limit_reached";
        ERROR_PHOTO_DUPLICATE = "error.photo.duplicate";
        ERROR_PHOTO_UNKNOWN_SHOT = "error.photo.unknown_shot";
        /// `path`, `detail`
        ERROR_PHOTO_FILE_MISSING = "error.photo.file_missing";

        // --- AI reconstruction ---------------------------------------------
        ERROR_RECON_MEASUREMENTS_MISSING = "error.recon.measurements_missing";
        ERROR_RECON_NO_PHOTOS = "error.recon.no_photos";
        ERROR_RECON_CONSENT_MISSING = "error.recon.consent_missing";
        ERROR_RECON_CREDENTIAL_MISSING = "error.recon.credential_missing";
        /// `cost:usd`, `spent:usd`, `budget:usd`. Code `budget_exceeded`.
        ERROR_RECON_BUDGET_EXCEEDED = "error.recon.budget_exceeded";
        ERROR_RECON_AUTHORIZE_ADMIN_ONLY = "error.recon.authorize_admin_only";
        ERROR_RECON_ALREADY_RUNNING = "error.recon.already_running";
        RECON_QUESTION_RIDGE_HEIGHT_UNKNOWN = "recon.question.ridge_height_unknown";
        RECON_QUESTION_CEILING_HEIGHT_UNKNOWN = "recon.question.ceiling_height_unknown";
        RECON_QUESTION_CEILING_GRILLE_AREA = "recon.question.ceiling_grille_area";
        /// `wall`
        RECON_QUESTION_WALL_NOT_PHOTOGRAPHED = "recon.question.wall_not_photographed";
        /// `opening`, `wall`
        RECON_QUESTION_OPENING_ON_PARTY_WALL = "recon.question.opening_on_party_wall";
        /// `opening`, `wall`
        RECON_QUESTION_CONFIRM_OPENING = "recon.question.confirm_opening";
        RECON_QUESTION_FACADE_BEARING = "recon.question.facade_bearing";

        // --- Building model, simulation and recommendation errors ----------
        ERROR_MODEL_MEASUREMENTS_MISSING = "error.model.measurements_missing";
        ERROR_MODEL_MEASUREMENTS_NOT_POSITIVE = "error.model.measurements_not_positive";
        ERROR_MODEL_MISSING = "error.model.missing";
        /// `count`, `element` (id of the first blocking finding)
        ERROR_SIMULATION_MODEL_HAS_ERRORS = "error.simulation.model_has_errors";
        ERROR_SIMULATION_NO_SCENARIOS = "error.simulation.no_scenarios";
        /// `count`, `element`
        ERROR_RECOMMEND_MODEL_HAS_ERRORS = "error.recommend.model_has_errors";

        // --- Catalog and calibration ---------------------------------------
        ERROR_TURBINE_NAME_OR_THROAT_MISSING = "error.turbine.name_or_throat_missing";
        ERROR_TURBINE_NOMINAL_DIAMETER_MISSING = "error.turbine.nominal_diameter_missing";
        ERROR_TURBINE_CURVE_TOO_SHORT = "error.turbine.curve_too_short";
        ERROR_TURBINE_CURVE_DUPLICATE_WIND = "error.turbine.curve_duplicate_wind";
        ERROR_TURBINE_COEFFICIENTS_OUT_OF_RANGE = "error.turbine.coefficients_out_of_range";
        ERROR_TURBINE_PRICE_ADMIN_ONLY = "error.turbine.price_admin_only";
        ERROR_BASE_NAME_OR_MATERIALS_MISSING = "error.base.name_or_materials_missing";
        ERROR_COATING_NAME_MISSING = "error.coating.name_missing";
        ERROR_FAN_NAME_OR_DIAMETER_MISSING = "error.fan.name_or_diameter_missing";
        ERROR_FAN_CURVE_INVALID = "error.fan.curve_invalid";
        /// `min:temp_delta_c`, `max:temp_delta_c`
        ERROR_COATING_REDUCTION_OUT_OF_RANGE = "error.coating.reduction_out_of_range";
        /// `min:num0`, `max:num0` (W/m²)
        ERROR_COATING_TEST_SOLAR_OUT_OF_RANGE = "error.coating.test_solar_out_of_range";

        // --- Shared links ----------------------------------------------------
        ERROR_SHARE_NOT_CONFIGURED = "error.share.not_configured";
        ERROR_SHARE_UNAUTHORIZED = "error.share.unauthorized";
        /// `detail`
        ERROR_SHARE_UNREACHABLE = "error.share.unreachable";
        /// `status`, `detail`
        ERROR_SHARE_REJECTED = "error.share.rejected";
        /// `max` (days)
        ERROR_SHARE_EXPIRY_OUT_OF_RANGE = "error.share.expiry_out_of_range";
        ERROR_SHARE_PIN_INVALID = "error.share.pin_invalid";
        /// `file`, `limit:num1` (MB)
        ERROR_SHARE_FILE_TOO_LARGE = "error.share.file_too_large";
        ERROR_SHARE_PREVIEW_INVALID = "error.share.preview_invalid";
        /// `count`
        ERROR_PROJECT_HAS_ACTIVE_LINKS = "error.project.has_active_links";
        ERROR_MEASUREMENT_SITE_OR_SPEED_MISSING = "error.measurement.site_or_speed_missing";
        ERROR_CALIBRATION_NO_MEASUREMENTS = "error.calibration.no_measurements";

        // --- Usage, report and files ---------------------------------------
        ERROR_USAGE_ALL_PROJECTS_ADMIN_ONLY = "error.usage.all_projects_admin_only";
        ERROR_REPORT_PDF_CORRUPT = "error.report.pdf_corrupt";
        ERROR_REPORT_NOT_PDF = "error.report.not_pdf";
        ERROR_VIDEO_NOT_MP4 = "error.video.not_mp4";
        ERROR_FILE_DATA_DIR_MISSING = "error.file.data_dir_missing";
        ERROR_FILE_MISSING = "error.file.missing";
        ERROR_FILE_OUTSIDE_DATA_DIR = "error.file.outside_data_dir";

        // --- Validation findings -------------------------------------------
        FINDING_ENVELOPE_LENGTH_NOT_POSITIVE = "finding.envelope.length_not_positive";
        FINDING_ENVELOPE_WIDTH_NOT_POSITIVE = "finding.envelope.width_not_positive";
        FINDING_ENVELOPE_EAVE_HEIGHT_NOT_POSITIVE = "finding.envelope.eave_height_not_positive";
        /// `limit:length_m`
        FINDING_ENVELOPE_PLAN_DIMENSION_LARGE = "finding.envelope.plan_dimension_large";
        /// `limit:length_m`
        FINDING_ENVELOPE_EAVE_HEIGHT_LARGE = "finding.envelope.eave_height_large";
        FINDING_ENVELOPE_AZIMUTH_OUT_OF_RANGE = "finding.envelope.azimuth_out_of_range";
        FINDING_ROOF_RIDGE_BELOW_EAVE = "finding.roof.ridge_below_eave";
        /// `limit` (degrees)
        FINDING_ROOF_PITCH_STEEP = "finding.roof.pitch_steep";
        FINDING_ROOF_CEILING_HEIGHT_OUT_OF_RANGE = "finding.roof.ceiling_height_out_of_range";
        FINDING_ROOF_CEILING_GRILLE_AREA_MISSING = "finding.roof.ceiling_grille_area_missing";
        FINDING_ROOF_CEILING_SEALED = "finding.roof.ceiling_sealed";
        FINDING_CEILING_GRILLE_SIZE_NOT_POSITIVE = "finding.ceiling_grille.size_not_positive";
        FINDING_CEILING_GRILLE_OUTSIDE_PLAN = "finding.ceiling_grille.outside_plan";
        FINDING_OPENING_DUPLICATE_ID = "finding.opening.duplicate_id";
        FINDING_OPENING_SIZE_NOT_POSITIVE = "finding.opening.size_not_positive";
        /// `wall`
        FINDING_OPENING_ON_PARTY_WALL = "finding.opening.on_party_wall";
        /// `wall`, `wallLength:length_m`
        FINDING_OPENING_OUTSIDE_WALL = "finding.opening.outside_wall";
        FINDING_OPENING_SILL_NEGATIVE = "finding.opening.sill_negative";
        /// `top:length_m`, `limit:length_m`
        FINDING_OPENING_TOO_TALL = "finding.opening.too_tall";
        FINDING_OPENING_OPENABLE_FRACTION_OUT_OF_RANGE = "finding.opening.openable_fraction_out_of_range";
        FINDING_OPENING_LOW_CONFIDENCE = "finding.opening.low_confidence";
        /// `other`, `wall`
        FINDING_OPENING_OVERLAP = "finding.opening.overlap";
        /// `description`
        FINDING_HEAT_SOURCE_POWER_MISSING = "finding.heat_source.power_missing";
        FINDING_HEAT_SOURCE_POWER_NEGATIVE = "finding.heat_source.power_negative";
        FINDING_HEAT_SOURCE_OUTSIDE_PLAN = "finding.heat_source.outside_plan";
        FINDING_HEAT_SOURCE_SIZE_NOT_POSITIVE = "finding.heat_source.size_not_positive";
        /// `min:temp_c`, `max:temp_c`
        FINDING_ROOF_MEASURED_TEMP_OUT_OF_RANGE = "finding.roof.measured_temp_out_of_range";
        FINDING_EXISTING_SIZE_MISSING = "finding.existing.size_missing";
        FINDING_EXISTING_SUPPLY_WALL_MISSING = "finding.existing.supply_wall_missing";
        /// `wall`
        FINDING_EXISTING_SUPPLY_ON_PARTY_WALL = "finding.existing.supply_on_party_wall";
        /// `wall`
        FINDING_EXISTING_EXHAUST_ON_PARTY_WALL = "finding.existing.exhaust_on_party_wall";
        FINDING_OPENINGS_NO_INLETS = "finding.openings.no_inlets";
        /// `count`
        FINDING_QUESTIONS_CRITICAL_OPEN = "finding.questions.critical_open";

        // --- Engine notices ------------------------------------------------
        /// `name`, `wind:speed_ms`, `startup:speed_ms`
        ENGINE_TURBINE_NOT_SPINNING = "engine.turbine_not_spinning";
        /// `throat:num0` (cm), `wind:speed_ms`, `startup:speed_ms`
        ENGINE_EXISTING_TURBINE_NOT_SPINNING = "engine.existing_turbine_not_spinning";
        /// `name`
        ENGINE_WIND_BEYOND_CURVE = "engine.wind_beyond_curve";
        /// `throat:num0` (cm)
        ENGINE_EXISTING_WIND_BEYOND_CURVE = "engine.existing_wind_beyond_curve";
        /// `name`
        ENGINE_CURVE_PROVISIONAL = "engine.curve_provisional";
        ENGINE_FAN_WITHOUT_INLET = "engine.fan_without_inlet";
        ENGINE_SUPPLY_FAN_WITHOUT_OUTLET = "engine.supply_fan_without_outlet";
        /// `name`, `pressure:num0` (Pa), `flow:flow_m3h`, `share:pct`
        ENGINE_SUPPLY_FAN_OPERATING_POINT = "engine.supply_fan_operating_point";
        /// `name`
        ENGINE_SUPPLY_FAN_CURVE_PROVISIONAL = "engine.supply_fan_curve_provisional";
        /// `pressure:num0` (Pa), `limit:num0` (Pa)
        ENGINE_SUPPLY_FAN_HIGH_PRESSURE = "engine.supply_fan_high_pressure";
        /// `cap:temp_delta_c`
        ENGINE_TEMPERATURE_CAPPED = "engine.temperature_capped";
        ENGINE_TURBINE_BACKFLOW = "engine.turbine_backflow";
        ENGINE_CEILING_SEALED = "engine.ceiling_sealed";
        ENGINE_NOT_CONVERGED = "engine.not_converged";
        ENGINE_FLOW_FIELD_NO_CIRCULATION = "engine.flow_field.no_circulation";
        /// `measured:temp_c`, `reached:temp_c`
        ENGINE_ROOF_CALIBRATION_LIMIT = "engine.roof_calibration.limit";
        ENGINE_ROOF_CALIBRATION_NO_SUN = "engine.roof_calibration.no_sun";

        // --- Recommendation ------------------------------------------------
        /// `diameter:num0` (inches), `target:num1` (ACH)
        RECOMMEND_REASON_MINIMUM = "recommend.reason.minimum";
        /// `diameter:num0`, `target:num1`, `withoutLouvers` (units needed without louvers)
        RECOMMEND_REASON_MINIMUM_WITH_LOUVERS = "recommend.reason.minimum_with_louvers";
        /// `diameter:num0`, `target:num1`
        RECOMMEND_REASON_MINIMUM_LOUVERS_REQUIRED = "recommend.reason.minimum_louvers_required";
        /// `maxUnits`, `target:num1`
        RECOMMEND_REASON_TARGET_NOT_REACHED = "recommend.reason.target_not_reached";
        /// `target:num1`
        RECOMMEND_REASON_CALM = "recommend.reason.calm";
        RECOMMEND_NOTICE_NO_BASE_FOR_ROOF = "recommend.notice.no_base_for_roof";
        RECOMMEND_NOTE_NO_SCENARIOS = "recommend.note.no_scenarios";
        RECOMMEND_NOTE_CEILING_SEALED = "recommend.note.ceiling_sealed";
        RECOMMEND_NOTE_ALREADY_MEETS_TARGET = "recommend.note.already_meets_target";
        /// `target:num1`
        RECOMMEND_NOTE_CALM_NOT_REACHABLE = "recommend.note.calm_not_reachable";
        RECOMMEND_NOTE_PRICES_MISSING = "recommend.note.prices_missing";
        RECOMMEND_NOTE_CURVES_PROVISIONAL = "recommend.note.curves_provisional";
        /// `target:num1`
        RECOMMEND_NOTE_SUPPLY_FANS_CAN_COMPENSATE = "recommend.note.supply_fans_can_compensate";

        // --- Report warnings -----------------------------------------------
        REPORT_WARNING_MODEL_LIMITS = "report.warning.model_limits";
        REPORT_WARNING_ANIMATION_ILLUSTRATIVE = "report.warning.animation_illustrative";
        REPORT_WARNING_CURVE_PROVISIONAL = "report.warning.curve_provisional";
        /// `count`
        REPORT_WARNING_LOW_CONFIDENCE_OPENINGS = "report.warning.low_confidence_openings";
        /// `count`
        REPORT_WARNING_OPEN_QUESTIONS = "report.warning.open_questions";
        /// `year`
        REPORT_WARNING_CLIMATE_OPEN_METEO = "report.warning.climate.open_meteo";
        /// `year`
        REPORT_WARNING_CLIMATE_OPEN_METEO_FREE = "report.warning.climate.open_meteo_free";
        /// `year`
        REPORT_WARNING_CLIMATE_NASA_POWER = "report.warning.climate.nasa_power";
        /// `city`
        REPORT_WARNING_CLIMATE_CITY_PRESET = "report.warning.climate.city_preset";
        /// `measured:temp_c`
        REPORT_WARNING_ROOF_MEASURED = "report.warning.roof_measured";
        /// `name`, `reduction:temp_delta_c`
        REPORT_WARNING_COATING_FIELD_TEST = "report.warning.coating_field_test";
        /// `name`, `reduction:temp_delta_c`, `site`
        REPORT_WARNING_COATING_FIELD_TEST_SITE = "report.warning.coating_field_test_site";
        /// `count`
        REPORT_WARNING_HEAT_FROM_TEMPERATURE = "report.warning.heat_from_temperature";
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    fn catalog(locale: &str) -> BTreeMap<String, String> {
        let path = format!("{}/../../packages/ui/src/i18n/messages/{locale}.json", env!("CARGO_MANIFEST_DIR"));
        let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
        serde_json::from_str(&text).unwrap_or_else(|e| panic!("{path} must be a flat object of strings: {e}"))
    }

    #[test]
    fn catalogs_match_the_declared_keys() {
        let declared: BTreeSet<&str> = keys::ALL.iter().copied().collect();
        assert_eq!(declared.len(), keys::ALL.len(), "a key is declared twice");
        let (en, es) = (catalog("en"), catalog("es"));
        for (locale, cat) in [("en", &en), ("es", &es)] {
            let present: BTreeSet<&str> = cat.keys().map(String::as_str).collect();
            let missing: Vec<&&str> = declared.difference(&present).collect();
            let unknown: Vec<&&str> = present.difference(&declared).collect();
            assert!(missing.is_empty(), "{locale}.json lacks keys the core can emit: {missing:?}");
            assert!(unknown.is_empty(), "{locale}.json has keys the core never declares: {unknown:?}");
        }
        for key in keys::ALL {
            let sorted = |t: &str| {
                let mut p = placeholders(t);
                p.sort();
                p.dedup();
                p
            };
            let (pe, ps) = (sorted(&en[*key]), sorted(&es[*key]));
            assert_eq!(pe, ps, "placeholders of {key} differ between en.json and es.json");
            for p in &pe {
                assert!(!p.name.is_empty() && p.name.chars().all(|c| c.is_ascii_alphanumeric()) && p.name.starts_with(|c: char| c.is_ascii_lowercase()), "{key}: parameter «{}» must be lowerCamelCase", p.name);
                if let Some(f) = &p.format {
                    assert!(FORMATS.contains(&f.as_str()), "{key}: unknown format «{f}»");
                }
            }
        }
    }

    #[test]
    fn renders_placeholders_with_their_formats() {
        assert_eq!(placeholders("At {wind:speed_ms} the {name} stalls"), vec![
            Placeholder { name: "wind".into(), format: Some("speed_ms".into()) },
            Placeholder { name: "name".into(), format: None },
        ]);
        let p = Message::new("x").with("share", 0.894).with("n", 3).with("who", "V1").params;
        assert_eq!(format_value(p.get("share"), Some("pct")), "89 %");
        assert_eq!(format_value(p.get("n"), None), "3");
        assert_eq!(format_value(p.get("who"), None), "V1");
        assert_eq!(format_value(p.get("share"), Some("num2")), "0.89");
        // An unknown key still says what happened.
        assert!(render_en("no.such.key", &p).starts_with("no.such.key {"));
    }

    #[test]
    fn errors_serialize_with_code_key_params_and_fallback() {
        let e = AppError::budget_exceeded(keys::ERROR_RECON_BUDGET_EXCEEDED).with("cost", 1.25).with("spent", 4.0).with("budget", 5.0);
        let json = serde_json::to_value(e.to_json()).unwrap();
        assert_eq!(json["code"], "budget_exceeded");
        assert_eq!(json["key"], "error.recon.budget_exceeded");
        assert_eq!(json["params"]["cost"], 1.25);
        assert!(json["message"].as_str().unwrap().contains("US$1.25"), "{json}");
        // No params, no `params` field.
        let plain = serde_json::to_value(AppError::forbidden(keys::ERROR_SESSION_REQUIRED).to_json()).unwrap();
        assert!(plain.get("params").is_none());
    }

    #[test]
    fn notices_sort_and_dedup() {
        let mut v = vec![Message::new("b"), Message::new("a").with("n", 1), Message::new("b"), Message::new("a").with("n", 1)];
        sort_dedup(&mut v);
        assert_eq!(v, vec![Message::new("a").with("n", 1), Message::new("b")]);
    }
}
