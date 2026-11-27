//! Custody of the credentials: the AI one and the key that publishes shared links.
//!
//! The app uses the OS keychain (macOS Keychain, Windows Credential Manager):
//! the credential is encrypted by the system and never stored in the database
//! or in project files.

use crate::domain::message::AppResult;
use crate::domain::settings::AiMode;

pub trait SecretStore: Send + Sync {
    fn get(&self, name: &str) -> AppResult<Option<String>>;
    fn set(&self, name: &str, value: &str) -> AppResult<()>;
    fn delete(&self, name: &str) -> AppResult<()>;
}

/// Keychain entry of each AI mode: switching modes never overwrites the other credential.
pub fn credential_name(mode: AiMode) -> &'static str {
    match mode {
        AiMode::Byok => "ai-credential-byok",
        AiMode::Managed => "ai-credential-managed",
    }
}

/// Keychain entry of the key that publishes shared links.
pub const SHARE_KEY: &str = "share-key";

/// Last characters of a credential: it is never shown in full.
pub fn suffix(credential: &str) -> String {
    credential.chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_mode_has_its_own_entry_and_only_the_suffix_shows() {
        assert_ne!(credential_name(AiMode::Byok), credential_name(AiMode::Managed));
        assert_eq!(suffix("sk-ant-test-credential"), "tial");
        assert_eq!(suffix("ab"), "ab");
    }
}
