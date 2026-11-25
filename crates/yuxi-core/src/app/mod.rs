//! The application: the `Core` the shells talk to, the command registry and
//! one module of commands per feature.

pub mod commands;
pub mod core;
pub mod registry;

#[cfg(test)]
mod tests;

pub use self::core::Core;
pub use self::registry::{MinRole, Registry};
