//! Administration: users, settings and the AI credential.

use super::NoArgs;
use crate::app::core::{new_id, Ctx};
use crate::app::registry::{MinRole, Registry};
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::settings::{AiMode, Role, Settings, User};
use crate::ports::secrets::{credential_name, suffix};
use serde::{Deserialize, Serialize};

pub fn register(r: &mut Registry) {
    r.register("users_list", MinRole::Admin, users_list);
    r.register("user_save", MinRole::Admin, user_save);
    r.register("settings_get", MinRole::Advisor, settings_get);
    r.register("settings_save", MinRole::Admin, settings_save);
    r.register("ai_credential_save", MinRole::Admin, ai_credential_save);
    r.register("ai_credential_test", MinRole::Admin, ai_credential_test);
    r.register("ai_credential_delete", MinRole::Admin, ai_credential_delete);
}

fn users_list(ctx: &Ctx, _args: NoArgs) -> AppResult<Vec<User>> {
    ctx.repos().users.list()
}

#[derive(Deserialize)]
struct UserSaveArgs {
    user: User,
    /// Omitted keeps the PIN, `""` removes it, 4+ digits sets it.
    #[serde(default)]
    pin: Option<String>,
}

fn user_save(ctx: &Ctx, args: UserSaveArgs) -> AppResult<User> {
    let me = ctx.user()?;
    let users = &ctx.repos().users;
    let mut user = args.user;
    if user.name.trim().is_empty() {
        return Err(AppError::validation(keys::ERROR_USER_NAME_REQUIRED));
    }
    if user.id.is_empty() {
        user.id = new_id();
    }
    let other_admins = users.list()?.iter().filter(|x| x.id != user.id && x.active && x.role == Role::Admin).count();
    if other_admins == 0 && (user.role != Role::Admin || !user.active) {
        return Err(AppError::validation(keys::ERROR_USER_LAST_ADMIN));
    }
    // The PIN is validated before writing: an invalid one must not leave the
    // user half created.
    if args.pin.as_deref().map_or(false, |p| !p.is_empty() && (p.len() < 4 || !p.chars().all(|c| c.is_ascii_digit()))) {
        return Err(AppError::validation(keys::ERROR_USER_PIN_INVALID));
    }
    users.save(&user)?;
    if let Some(pin) = &args.pin {
        users.set_pin(&user.id, (!pin.is_empty()).then_some(pin.as_str()))?;
    }
    let saved = users.list()?.into_iter().find(|x| x.id == user.id).ok_or_else(|| AppError::not_found(keys::ERROR_NOT_FOUND_USER))?;
    if me.id == saved.id {
        ctx.core.set_session(Some(saved.clone()));
    }
    Ok(saved)
}

fn settings_get(ctx: &Ctx, _args: NoArgs) -> AppResult<Settings> {
    let settings = ctx.repos().settings.settings()?;
    // Secrets are only shown to whoever administers them.
    Ok(if ctx.user()?.role < Role::Admin { settings.masked() } else { settings })
}

#[derive(Deserialize)]
struct SettingsSaveArgs {
    settings: Settings,
}

fn settings_save(ctx: &Ctx, args: SettingsSaveArgs) -> AppResult<Settings> {
    args.settings.validate()?;
    ctx.repos().settings.save_settings(&args.settings)?;
    Ok(args.settings)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CredentialSaveArgs {
    credential: String,
    #[serde(default)]
    skip_test: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CredentialSaved {
    mode: AiMode,
    configured: bool,
    suffix: String,
    model_name: String,
}

/// Stores the credential of the active AI mode (API key in `byok`, licence
/// token in `managed`) in the OS keychain.
fn ai_credential_save(ctx: &Ctx, args: CredentialSaveArgs) -> AppResult<CredentialSaved> {
    let credential = args.credential.trim();
    if credential.len() < 20 || credential.contains(char::is_whitespace) {
        return Err(AppError::validation(keys::ERROR_CREDENTIAL_FORMAT));
    }
    let settings = ctx.repos().settings.settings()?;
    // It is tested before saving: a credential that does not work must not replace the current one.
    let model_name = if args.skip_test { String::new() } else { ctx.core.providers().ai(&settings.ai, credential)?.test(&settings.ai.model)? };
    ctx.core.secrets().set(credential_name(settings.ai.mode), credential)?;
    Ok(CredentialSaved { mode: settings.ai.mode, configured: true, suffix: suffix(credential), model_name })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CredentialTested {
    model_name: String,
}

fn ai_credential_test(ctx: &Ctx, _args: NoArgs) -> AppResult<CredentialTested> {
    let settings = ctx.repos().settings.settings()?;
    let credential = ctx.core.ai_credential(&settings)?.ok_or_else(|| AppError::validation(keys::ERROR_CREDENTIAL_MISSING))?;
    Ok(CredentialTested { model_name: ctx.core.providers().ai(&settings.ai, &credential)?.test(&settings.ai.model)? })
}

#[derive(Serialize)]
struct CredentialDeleted {
    configured: bool,
}

fn ai_credential_delete(ctx: &Ctx, _args: NoArgs) -> AppResult<CredentialDeleted> {
    let settings = ctx.repos().settings.settings()?;
    ctx.core.secrets().delete(credential_name(settings.ai.mode))?;
    Ok(CredentialDeleted { configured: false })
}
