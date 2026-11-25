//! Access to Claude. The application builds the Messages request; the gateway
//! only knows where to send it and how to authenticate.

use crate::domain::message::AppResult;
use serde_json::Value;

/// The assembled answer of one streamed Messages request.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct AiResponse {
    pub text: String,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub stop_reason: String,
    pub request_id: String,
    /// The fallback model produced the answer.
    pub fallback: bool,
}

pub trait AiGateway: Send + Sync {
    /// Sends one Messages request body and returns the complete answer.
    fn send(&self, body: &Value) -> AppResult<AiResponse>;

    /// Checks the credential without spending tokens by looking the model up;
    /// returns the model's display name.
    fn test(&self, model: &str) -> AppResult<String>;
}
