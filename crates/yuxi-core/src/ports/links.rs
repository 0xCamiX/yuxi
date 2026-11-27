//! Opening a link someone shared, to see where it leads.

use crate::domain::message::AppResult;

/// What a link led to.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct LinkTarget {
    /// Address after every redirection.
    pub url: String,
    /// Beginning of the page, as text.
    pub body: String,
}

pub trait LinkResolver: Send + Sync {
    /// Follows the link's redirections and reads the start of the page.
    fn open(&self, url: &str) -> AppResult<LinkTarget>;
}
