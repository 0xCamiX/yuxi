//! Command registry: name -> typed handler + minimum role.
//!
//! Each feature registers its commands here, so the dispatcher is a lookup and
//! authorization by role lives in one place. Finer checks ("only an admin
//! changes a price") stay in the handler that knows about them.

use super::core::Ctx;
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::settings::{Role, User};
use serde::{de::DeserializeOwned, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

/// Minimum role a command requires. `Public` commands work before sign-in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MinRole {
    Public,
    Advisor,
    Engineer,
    Admin,
}

impl MinRole {
    /// Checks the signed-in user against the requirement.
    pub fn authorize(self, user: Option<&User>) -> AppResult<()> {
        let required = match self {
            MinRole::Public => return Ok(()),
            MinRole::Advisor => Role::Advisor,
            MinRole::Engineer => Role::Engineer,
            MinRole::Admin => Role::Admin,
        };
        let user = user.ok_or_else(|| AppError::forbidden(keys::ERROR_SESSION_REQUIRED))?;
        if user.role >= required {
            return Ok(());
        }
        Err(AppError::forbidden(match required {
            Role::Admin => keys::ERROR_FORBIDDEN_REQUIRES_ADMIN,
            _ => keys::ERROR_FORBIDDEN_REQUIRES_ENGINEER,
        }))
    }
}

type Handler = Box<dyn Fn(&Ctx, Value) -> AppResult<Value> + Send + Sync>;

pub struct Command {
    pub name: &'static str,
    pub min_role: MinRole,
    handler: Handler,
}

impl Command {
    pub fn call(&self, ctx: &Ctx, args: Value) -> AppResult<Value> {
        (self.handler)(ctx, args)
    }
}

#[derive(Default)]
pub struct Registry {
    commands: BTreeMap<&'static str, Command>,
}

impl Registry {
    /// Registers a typed handler: the arguments are deserialized into `A` and
    /// the result serialized from `R`, both in the shapes of `packages/ui/src/lib/commands.ts`.
    pub fn register<A, R, F>(&mut self, name: &'static str, min_role: MinRole, handler: F)
    where
        A: DeserializeOwned,
        R: Serialize,
        F: Fn(&Ctx, A) -> AppResult<R> + Send + Sync + 'static,
    {
        let wrapped = move |ctx: &Ctx, args: Value| -> AppResult<Value> {
            // A command without arguments may be called with none at all.
            let args = if args.is_null() { Value::Object(Default::default()) } else { args };
            let typed: A = serde_json::from_value(args).map_err(|e| AppError::validation(keys::ERROR_ARGS_INVALID).with("command", name).with("detail", e.to_string()))?;
            Ok(serde_json::to_value(handler(ctx, typed)?)?)
        };
        let previous = self.commands.insert(name, Command { name, min_role, handler: Box::new(wrapped) });
        assert!(previous.is_none(), "command `{name}` registered twice");
    }

    pub fn get(&self, name: &str) -> Option<&Command> {
        self.commands.get(name)
    }

    pub fn names(&self) -> Vec<&'static str> {
        self.commands.keys().copied().collect()
    }

    /// Every command of the application.
    pub fn standard() -> Self {
        let mut registry = Registry::default();
        super::commands::register_all(&mut registry);
        registry
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn user(role: Role) -> User {
        User { id: "u".into(), name: "U".into(), role, has_pin: false, active: true }
    }

    #[test]
    fn roles_are_enforced_in_one_place() {
        assert!(MinRole::Public.authorize(None).is_ok());
        assert_eq!(MinRole::Advisor.authorize(None).unwrap_err().key(), keys::ERROR_SESSION_REQUIRED);
        assert!(MinRole::Advisor.authorize(Some(&user(Role::Advisor))).is_ok());
        assert_eq!(MinRole::Engineer.authorize(Some(&user(Role::Advisor))).unwrap_err().key(), keys::ERROR_FORBIDDEN_REQUIRES_ENGINEER);
        assert!(MinRole::Engineer.authorize(Some(&user(Role::Admin))).is_ok());
        let e = MinRole::Admin.authorize(Some(&user(Role::Engineer))).unwrap_err();
        assert_eq!((e.key(), e.code), (keys::ERROR_FORBIDDEN_REQUIRES_ADMIN, crate::domain::message::ErrorCode::Forbidden));
    }

    #[test]
    fn the_standard_registry_declares_a_role_for_every_command() {
        let r = Registry::standard();
        for (name, role) in [
            ("app_info", MinRole::Public),
            ("lists_get", MinRole::Public),
            ("session_login", MinRole::Public),
            ("model_validate", MinRole::Public),
            ("turbines_layout", MinRole::Public),
            ("preferences_save", MinRole::Advisor),
            ("settings_get", MinRole::Advisor),
            ("simulate", MinRole::Advisor),
            ("supply_fans_size", MinRole::Advisor),
            ("proposal_first_phase", MinRole::Advisor),
            ("proposal_second_phase", MinRole::Advisor),
            ("fan_save", MinRole::Engineer),
            ("turbine_save", MinRole::Engineer),
            ("measurement_save", MinRole::Engineer),
            ("calibration_apply", MinRole::Engineer),
            ("base_save", MinRole::Admin),
            ("settings_save", MinRole::Admin),
            ("users_list", MinRole::Admin),
            ("ai_credential_save", MinRole::Admin),
            ("project_delete", MinRole::Admin),
        ] {
            assert_eq!(r.get(name).map(|c| c.min_role), Some(role), "{name}");
        }
        assert!(r.get("no_such_command").is_none());
    }
}
