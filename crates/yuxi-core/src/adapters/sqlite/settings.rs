//! Installation settings and per-user preferences, in one key-value table.

use super::{enum_from_text, enum_text, to_json, SqliteStore};
use crate::domain::message::AppResult;
use crate::domain::settings::{Locale, Preferences, Settings};
use crate::ports::repository::SettingsRepository;
use rusqlite::{params, OptionalExtension};

const GENERAL: &str = "general";
const INSTALL_LOCALE: &str = "install_locale";

fn preferences_key(user_id: &str) -> String {
    format!("preferences:{user_id}")
}

impl SqliteStore {
    fn setting(&self, key: &str) -> AppResult<Option<String>> {
        Ok(self.conn().query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0)).optional()?)
    }

    fn set_setting(&self, key: &str, value: &str) -> AppResult<()> {
        self.conn().execute("INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2", params![key, value])?;
        Ok(())
    }
}

impl SettingsRepository for SqliteStore {
    fn settings(&self) -> AppResult<Settings> {
        Ok(self.setting(GENERAL)?.and_then(|d| serde_json::from_str(&d).ok()).unwrap_or_default())
    }

    fn save_settings(&self, settings: &Settings) -> AppResult<()> {
        self.set_setting(GENERAL, &to_json(settings)?)
    }

    fn preferences(&self, user_id: &str) -> AppResult<Option<Preferences>> {
        // Preferences that no longer parse (a unit that was removed) count as not set.
        Ok(self.setting(&preferences_key(user_id))?.and_then(|d| serde_json::from_str(&d).ok()))
    }

    fn save_preferences(&self, user_id: &str, preferences: &Preferences) -> AppResult<()> {
        self.set_setting(&preferences_key(user_id), &to_json(preferences)?)
    }

    fn install_locale(&self) -> AppResult<Option<Locale>> {
        Ok(self.setting(INSTALL_LOCALE)?.and_then(|l| enum_from_text(&l).ok()))
    }

    fn set_install_locale(&self, locale: Locale) -> AppResult<()> {
        self.set_setting(INSTALL_LOCALE, &enum_text(&locale)?)
    }
}

#[cfg(test)]
mod tests {
    use crate::adapters::sqlite::{open, SqliteStore};
    use crate::domain::climate::WeatherProviderId;
    use crate::domain::settings::{AiMode, FlowUnit, LengthUnit, Locale, Preferences, Settings, Theme};

    #[test]
    fn settings_default_until_saved() {
        let dir = tempfile::tempdir().unwrap();
        let r = open(dir.path()).unwrap();
        assert_eq!(r.settings.settings().unwrap(), Settings::default());
        let mut s = Settings::default();
        s.branding.company_name = "Ventilación Andina".into();
        s.ai.mode = AiMode::Managed;
        s.ai.managed_base_url = "https://ai.example.com".into();
        s.weather.provider = WeatherProviderId::NasaPower;
        s.currency = "USD".into();
        r.settings.save_settings(&s).unwrap();
        drop(r);
        assert_eq!(open(dir.path()).unwrap().settings.settings().unwrap(), s);
    }

    #[test]
    fn preferences_per_user_and_install_locale_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let r = open(dir.path()).unwrap();
        assert_eq!(r.settings.preferences("admin").unwrap(), None);
        assert_eq!(r.settings.install_locale().unwrap(), None);

        let mut p = Preferences::for_locale(Locale::Es);
        p.units.length = LengthUnit::Ft;
        p.units.flow = FlowUnit::Cfm;
        p.theme = Theme::Dark;
        r.settings.save_preferences("admin", &p).unwrap();
        r.settings.set_install_locale(Locale::Es).unwrap();
        assert_eq!(r.settings.preferences("admin").unwrap(), Some(p));
        // Each user has their own.
        assert_eq!(r.settings.preferences("u2").unwrap(), None);
        r.settings.save_preferences("u2", &Preferences::default()).unwrap();
        assert_eq!(r.settings.preferences("u2").unwrap(), Some(Preferences::default()));
        assert_eq!(r.settings.preferences("admin").unwrap(), Some(p));
        assert_eq!(r.settings.install_locale().unwrap(), Some(Locale::Es));
        r.settings.set_install_locale(Locale::En).unwrap();
        assert_eq!(r.settings.install_locale().unwrap(), Some(Locale::En));
        // Preferences do not leak into the general settings.
        assert_eq!(r.settings.settings().unwrap(), Settings::default());
    }

    #[test]
    fn unreadable_preferences_count_as_not_set() {
        let dir = tempfile::tempdir().unwrap();
        let store = SqliteStore::new(dir.path()).unwrap();
        store.set_setting("preferences:admin", "{\"locale\":\"fr\"}").unwrap();
        store.set_setting("install_locale", "fr").unwrap();
        use crate::ports::repository::SettingsRepository;
        assert_eq!(store.preferences("admin").unwrap(), None);
        assert_eq!(store.install_locale().unwrap(), None);
    }
}
