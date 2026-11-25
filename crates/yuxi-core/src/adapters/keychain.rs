//! Secret stores: the OS keychain for the app, and one that only lives in
//! memory for tests and the development bridge.

use crate::domain::message::{keys, AppError, AppResult};
use crate::ports::secrets::SecretStore;
use std::collections::HashMap;
use std::sync::Mutex;

/// Keychain service the entries are filed under: the app's identifier.
pub const SERVICE: &str = "co.yuxi.simulador";

/// macOS Keychain or Windows Credential Manager.
pub struct Keychain;

fn keychain_error(e: keyring::Error) -> AppError {
    AppError::internal(keys::ERROR_KEYCHAIN).with("detail", e.to_string())
}

impl Keychain {
    fn entry(name: &str) -> AppResult<keyring::Entry> {
        keyring::Entry::new(SERVICE, name).map_err(keychain_error)
    }
}

impl SecretStore for Keychain {
    fn get(&self, name: &str) -> AppResult<Option<String>> {
        match Self::entry(name)?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(keychain_error(e)),
        }
    }

    fn set(&self, name: &str, value: &str) -> AppResult<()> {
        Self::entry(name)?.set_password(value).map_err(keychain_error)
    }

    fn delete(&self, name: &str) -> AppResult<()> {
        match Self::entry(name)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(keychain_error(e)),
        }
    }
}

/// Only lives while the process runs: for tests and the development bridge.
#[derive(Default)]
pub struct InMemorySecrets(Mutex<HashMap<String, String>>);

impl SecretStore for InMemorySecrets {
    fn get(&self, name: &str) -> AppResult<Option<String>> {
        Ok(self.0.lock().unwrap().get(name).cloned())
    }

    fn set(&self, name: &str, value: &str) -> AppResult<()> {
        self.0.lock().unwrap().insert(name.to_string(), value.to_string());
        Ok(())
    }

    fn delete(&self, name: &str) -> AppResult<()> {
        self.0.lock().unwrap().remove(name);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::settings::AiMode;
    use crate::ports::secrets::credential_name;

    #[test]
    fn in_memory_store_keeps_one_credential_per_mode() {
        let s = InMemorySecrets::default();
        assert_eq!(s.get(credential_name(AiMode::Byok)).unwrap(), None);
        s.set(credential_name(AiMode::Byok), "own-api-key").unwrap();
        s.set(credential_name(AiMode::Managed), "licence-token").unwrap();
        assert_eq!(s.get(credential_name(AiMode::Byok)).unwrap().as_deref(), Some("own-api-key"));
        assert_eq!(s.get(credential_name(AiMode::Managed)).unwrap().as_deref(), Some("licence-token"));
        s.delete(credential_name(AiMode::Byok)).unwrap();
        // Deleting one mode's credential leaves the other, and deleting twice is fine.
        s.delete(credential_name(AiMode::Byok)).unwrap();
        assert_eq!(s.get(credential_name(AiMode::Byok)).unwrap(), None);
        assert_eq!(s.get(credential_name(AiMode::Managed)).unwrap().as_deref(), Some("licence-token"));
    }
}
