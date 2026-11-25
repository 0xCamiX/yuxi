//! Core of Yuxi, the natural ventilation simulator for wind turbine ventilators.
//!
//! All calculation, storage and network calls live here; the desktop app
//! (Tauri) and the development bridge only expose [`app::Core::dispatch`] to
//! the UI. See `docs/ARCHITECTURE.md` for the layers.

pub mod adapters;
pub mod app;
pub mod clock;
pub mod domain;
pub mod engine;
pub mod ports;
pub mod services;

pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
