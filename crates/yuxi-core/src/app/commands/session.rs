//! App start, static lists, session and per-user preferences.

use super::NoArgs;
use crate::app::core::Ctx;
use crate::app::registry::{MinRole, Registry};
use crate::domain::ai::{ai_models, AiModel};
use crate::domain::building::CONFIDENCE_THRESHOLD;
use crate::domain::catalog::{ach_ranges, typical_loads, AchRange, TypicalLoad};
use crate::domain::climate::{city_presets, CityPreset, WeatherProviderId};
use crate::domain::places::{places, Place};
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::photo::{shots, ShotDef, MAX_PHOTOS};
use crate::domain::settings::{AiMode, Locale, Preferences, User};
use crate::engine::network::ENGINE_VERSION;
use crate::ports::secrets::suffix;
use serde::{Deserialize, Serialize};

pub fn register(r: &mut Registry) {
    r.register("app_info", MinRole::Public, app_info);
    r.register("lists_get", MinRole::Public, lists_get);
    r.register("session_login", MinRole::Public, session_login);
    r.register("session_logout", MinRole::Public, session_logout);
    r.register("preferences_save", MinRole::Advisor, preferences_save);
}

#[derive(Deserialize)]
struct AppInfoArgs {
    /// Only matters on first run: the language the installation is seeded in.
    #[serde(default)]
    #[allow(dead_code)]
    locale: Option<Locale>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AiCredentialInfo {
    mode: AiMode,
    configured: bool,
    suffix: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    app_version: &'static str,
    engine_version: &'static str,
    data_dir: String,
    session: Option<User>,
    /// Active users, for the sign-in screen.
    users: Vec<User>,
    ai_credential: AiCredentialInfo,
    preferences: Preferences,
    currency: String,
}

fn app_info(ctx: &Ctx, _args: AppInfoArgs) -> AppResult<AppInfo> {
    let settings = ctx.repos().settings.settings()?;
    // A keychain that cannot be read shows as "not configured" instead of blocking the start.
    let credential = ctx.core.ai_credential(&settings).unwrap_or(None);
    Ok(AppInfo {
        app_version: crate::APP_VERSION,
        engine_version: ENGINE_VERSION,
        data_dir: ctx.core.data_dir().to_string_lossy().into_owned(),
        session: ctx.session().cloned(),
        users: ctx.repos().users.list()?.into_iter().filter(|u| u.active).collect(),
        ai_credential: AiCredentialInfo { mode: settings.ai.mode, configured: credential.is_some(), suffix: credential.as_deref().map(suffix) },
        preferences: ctx.core.preferences(ctx.session())?,
        currency: settings.currency,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Lists {
    shots: Vec<ShotDef>,
    ach_ranges: Vec<AchRange>,
    typical_loads: Vec<TypicalLoad>,
    /// Cities with offline climate averages.
    cities: Vec<CityPreset>,
    /// Towns and cities of Colombia to place a project.
    places: Vec<Place>,
    ai_models: Vec<AiModel>,
    weather_providers: Vec<WeatherProviderId>,
    max_photos: usize,
    confidence_threshold: f64,
}

fn lists_get(_ctx: &Ctx, _args: NoArgs) -> AppResult<Lists> {
    Ok(Lists {
        shots: shots(),
        ach_ranges: ach_ranges(),
        typical_loads: typical_loads(),
        cities: city_presets(),
        places: places(),
        ai_models: ai_models(),
        weather_providers: WeatherProviderId::ALL.to_vec(),
        max_photos: MAX_PHOTOS,
        confidence_threshold: CONFIDENCE_THRESHOLD,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LoginArgs {
    user_id: String,
    #[serde(default)]
    pin: Option<String>,
}

fn session_login(ctx: &Ctx, args: LoginArgs) -> AppResult<User> {
    let users = &ctx.repos().users;
    if !users.pin_matches(&args.user_id, args.pin.as_deref().unwrap_or(""))? {
        return Err(AppError::forbidden(keys::ERROR_SESSION_WRONG_PIN));
    }
    let user = users.list()?.into_iter().find(|u| u.id == args.user_id && u.active).ok_or_else(|| AppError::not_found(keys::ERROR_NOT_FOUND_USER))?;
    ctx.core.set_session(Some(user.clone()));
    Ok(user)
}

fn session_logout(ctx: &Ctx, _args: NoArgs) -> AppResult<()> {
    ctx.core.set_session(None);
    Ok(())
}

#[derive(Deserialize)]
struct PreferencesArgs {
    preferences: Preferences,
}

/// Saves the caller's own preferences. Unknown locales, units or themes are
/// rejected when the arguments are read.
fn preferences_save(ctx: &Ctx, args: PreferencesArgs) -> AppResult<Preferences> {
    ctx.repos().settings.save_preferences(&ctx.user()?.id, &args.preferences)?;
    Ok(args.preferences)
}
