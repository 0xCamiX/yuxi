//! AI gateway over the Claude Messages API.
//!
//! Two modes share the same request and the same streamed answer; only the
//! address and the authentication change. `byok` sends the organization's own
//! API key straight to Anthropic. `managed` sends the request to a vendor-run
//! proxy authorised by a licence token, so usage can be metered and billed.

use crate::domain::message::{keys, AppError, AppResult};
use crate::ports::ai::{AiGateway, AiResponse};
use serde_json::{json, Value};
use std::io::BufRead;
use std::time::Duration;

pub const API_URL: &str = "https://api.anthropic.com/v1";
pub const API_VERSION: &str = "2026-10-21";
/// If the safety classifiers decline a photo, the API retries on the
/// recommended fallback model within the same call.
pub const FALLBACK_BETA: &str = "server-side-fallback-2026-07-01";

enum Auth {
    /// `x-api-key`: the organization's own key.
    ApiKey(String),
    /// `Authorization: Bearer`: licence token of the managed proxy.
    Bearer(String),
}

pub struct AnthropicGateway {
    /// Base address up to and including `/v1`.
    base_url: String,
    auth: Auth,
}

impl AnthropicGateway {
    pub fn byok(api_key: &str) -> Self {
        AnthropicGateway { base_url: API_URL.to_string(), auth: Auth::ApiKey(api_key.to_string()) }
    }

    pub fn managed(base_url: &str, licence_token: &str) -> Self {
        AnthropicGateway { base_url: format!("{}/v1", base_url.trim().trim_end_matches('/')), auth: Auth::Bearer(licence_token.to_string()) }
    }

    /// URL and headers of a request to `path` (`/messages`, `/models/<id>`).
    /// The fallback beta and the content type only travel with the Messages
    /// request; looking a model up needs just the credential and the version.
    pub fn request_parts(&self, path: &str) -> (String, Vec<(&'static str, String)>) {
        let mut headers = vec![
            match &self.auth {
                Auth::ApiKey(key) => ("x-api-key", key.clone()),
                Auth::Bearer(token) => ("Authorization", format!("Bearer {token}")),
            },
            ("anthropic-version", API_VERSION.to_string()),
        ];
        if path == "/messages" {
            headers.push(("anthropic-beta", FALLBACK_BETA.to_string()));
            headers.push(("content-type", "application/json".to_string()));
        }
        (format!("{}{path}", self.base_url), headers)
    }
}

fn agent() -> ureq::Agent {
    // No overall limit: the fusion can take minutes. The read timeout cuts the
    // connection if the stream stops arriving.
    ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(20)).timeout_read(Duration::from_secs(180)).build()
}

fn error_for_status(status: u16, body: &str) -> AppError {
    let detail = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v["error"]["message"].as_str().map(str::to_string))
        .unwrap_or_else(|| body.chars().take(300).collect());
    match status {
        401 => AppError::ai(keys::ERROR_AI_INVALID_CREDENTIAL),
        402 => AppError::ai(keys::ERROR_AI_BILLING),
        403 => AppError::ai(keys::ERROR_AI_FORBIDDEN).with("detail", detail),
        404 => AppError::ai(keys::ERROR_AI_MODEL_UNAVAILABLE).with("detail", detail),
        413 => AppError::ai(keys::ERROR_AI_REQUEST_TOO_LARGE),
        429 => AppError::ai(keys::ERROR_AI_RATE_LIMITED),
        500..=599 => AppError::ai(keys::ERROR_AI_OVERLOADED).with("status", status),
        _ => AppError::ai(keys::ERROR_AI_STATUS).with("status", status).with("detail", detail),
    }
}

fn retryable(status: u16) -> bool {
    matches!(status, 408 | 409 | 429 | 500..=599)
}

/// Reads the event stream (SSE) of a streaming response and assembles the final message.
pub fn read_sse(reader: impl BufRead) -> AppResult<AiResponse> {
    let mut r = AiResponse::default();
    let mut finished = false;
    for line in reader.lines() {
        let line = line.map_err(|e| AppError::network(keys::ERROR_NETWORK_AI_STREAM_INTERRUPTED).with("detail", e.to_string()))?;
        let Some(data) = line.strip_prefix("data:") else { continue };
        let Ok(ev) = serde_json::from_str::<Value>(data.trim()) else { continue };
        match ev["type"].as_str().unwrap_or("") {
            "message_start" => {
                let u = &ev["message"]["usage"];
                r.input_tokens = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"].iter().filter_map(|k| u[*k].as_u64()).sum();
                r.output_tokens = u["output_tokens"].as_u64().unwrap_or(0);
            }
            "content_block_start" => {
                if ev["content_block"]["type"] == "fallback" {
                    r.fallback = true;
                    // The fallback model starts the answer over.
                    r.text.clear();
                }
            }
            "content_block_delta" => {
                if ev["delta"]["type"] == "text_delta" {
                    r.text.push_str(ev["delta"]["text"].as_str().unwrap_or(""));
                }
            }
            "message_delta" => {
                if let Some(s) = ev["delta"]["stop_reason"].as_str() {
                    r.stop_reason = s.to_string();
                }
                let u = &ev["usage"];
                if let Some(o) = u["output_tokens"].as_u64() {
                    r.output_tokens = o;
                }
                if let Some(i) = u["input_tokens"].as_u64() {
                    let cache: u64 = ["cache_creation_input_tokens", "cache_read_input_tokens"].iter().filter_map(|k| u[*k].as_u64()).sum();
                    r.input_tokens = r.input_tokens.max(i + cache);
                }
            }
            "message_stop" => finished = true,
            "error" => {
                let kind = ev["error"]["type"].as_str().unwrap_or("error");
                let msg = ev["error"]["message"].as_str().unwrap_or("");
                let status = if kind == "overloaded_error" { 529 } else { 500 };
                return Err(error_for_status(status, &json!({"error": {"message": format!("{kind}: {msg}")}}).to_string()));
            }
            _ => {}
        }
    }
    if !finished {
        return Err(AppError::network(keys::ERROR_NETWORK_AI_INCOMPLETE));
    }
    Ok(r)
}

fn unreachable(e: impl std::fmt::Display) -> AppError {
    AppError::network(keys::ERROR_NETWORK_AI_UNREACHABLE).with("detail", e.to_string())
}

impl AiGateway for AnthropicGateway {
    fn send(&self, body: &Value) -> AppResult<AiResponse> {
        let text = body.to_string();
        let (url, headers) = self.request_parts("/messages");
        let mut last = AppError::network(keys::ERROR_NETWORK_NO_RESPONSE);
        for attempt in 0..3u32 {
            if attempt > 0 {
                std::thread::sleep(Duration::from_secs(2u64.pow(attempt) * 2));
            }
            let mut request = agent().post(&url);
            for (name, value) in &headers {
                request = request.set(name, value);
            }
            match request.send_string(&text) {
                Ok(resp) => {
                    let request_id = resp.header("request-id").unwrap_or("").to_string();
                    match read_sse(std::io::BufReader::new(resp.into_reader())) {
                        Ok(mut r) => {
                            r.request_id = request_id;
                            return Ok(r);
                        }
                        // A cut or an overload in the middle of the stream is retried.
                        Err(e) => last = e,
                    }
                }
                Err(ureq::Error::Status(status, resp)) => {
                    let wait = resp.header("retry-after").and_then(|s| s.parse::<u64>().ok());
                    let e = error_for_status(status, &resp.into_string().unwrap_or_default());
                    if !retryable(status) {
                        return Err(e);
                    }
                    if let Some(s) = wait {
                        std::thread::sleep(Duration::from_secs(s.min(30)));
                    }
                    last = e;
                }
                Err(e) => last = unreachable(e),
            }
        }
        Err(last)
    }

    fn test(&self, model: &str) -> AppResult<String> {
        let (url, headers) = self.request_parts(&format!("/models/{model}"));
        let mut request = agent().get(&url);
        for (name, value) in &headers {
            request = request.set(name, value);
        }
        match request.call() {
            Ok(resp) => {
                let v: Value = resp.into_json().unwrap_or(Value::Null);
                Ok(v["display_name"].as_str().unwrap_or(model).to_string())
            }
            Err(ureq::Error::Status(status, resp)) => Err(error_for_status(status, &resp.into_string().unwrap_or_default())),
            Err(e) => Err(unreachable(e)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::message::ErrorCode;

    #[test]
    fn reads_a_complete_sse_stream() {
        let stream = concat!(
            "event: message_start\n",
            "data: {\"type\":\"message_start\",\"message\":{\"id\":\"msg_1\",\"usage\":{\"input_tokens\":4100,\"output_tokens\":1}}}\n\n",
            "event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"thinking\",\"thinking\":\"\"}}\n\n",
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"thinking_delta\",\"thinking\":\"\"}}\n\n",
            "event: ping\ndata: {\"type\":\"ping\"}\n\n",
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"text_delta\",\"text\":\"{\\\"a\\\":\"}}\n\n",
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"text_delta\",\"text\":\"1}\"}}\n\n",
            "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"},\"usage\":{\"output_tokens\":820}}\n\n",
            "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
        );
        let r = read_sse(std::io::Cursor::new(stream)).unwrap();
        assert_eq!(r.text, "{\"a\":1}");
        assert_eq!((r.input_tokens, r.output_tokens), (4100, 820));
        assert_eq!(r.stop_reason, "end_turn");
        assert!(!r.fallback);
    }

    #[test]
    fn a_cut_stream_or_one_with_an_error_fails() {
        let cut = "data: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":10}}}\n\n";
        let e = read_sse(std::io::Cursor::new(cut)).unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::Network, keys::ERROR_NETWORK_AI_INCOMPLETE));
        let overload = "data: {\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"Overloaded\"}}\n\n";
        let e = read_sse(std::io::Cursor::new(overload)).unwrap_err();
        assert_eq!((e.code, e.key()), (ErrorCode::Ai, keys::ERROR_AI_OVERLOADED));
        assert_eq!(e.message.params["status"], 529);
    }

    #[test]
    fn the_fallback_model_starts_the_answer_over() {
        let stream = concat!(
            "data: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":100,\"cache_read_input_tokens\":40,\"output_tokens\":1}}}\n\n",
            "data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"discarded\"}}\n\n",
            "data: {\"type\":\"content_block_start\",\"content_block\":{\"type\":\"fallback\"}}\n\n",
            "data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"{}\"}}\n\n",
            "data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"},\"usage\":{\"input_tokens\":150,\"cache_read_input_tokens\":40,\"output_tokens\":7}}\n\n",
            "data: {\"type\":\"message_stop\"}\n\n",
        );
        let r = read_sse(std::io::Cursor::new(stream)).unwrap();
        assert!(r.fallback);
        assert_eq!(r.text, "{}");
        // Cached tokens count as input; the larger of the two reports wins.
        assert_eq!((r.input_tokens, r.output_tokens), (190, 7));
    }

    #[test]
    fn byok_sends_the_api_key_straight_to_anthropic() {
        let g = AnthropicGateway::byok("sk-ant-own-key");
        let (url, headers) = g.request_parts("/messages");
        assert_eq!(url, "https://api.anthropic.com/v1/messages");
        assert_eq!(
            headers,
            vec![
                ("x-api-key", "sk-ant-own-key".to_string()),
                ("anthropic-version", "2026-10-21".to_string()),
                ("anthropic-beta", "server-side-fallback-2026-07-01".to_string()),
                ("content-type", "application/json".to_string()),
            ]
        );
        let (url, headers) = g.request_parts("/models/claude-opus-5-5");
        assert_eq!(url, "https://api.anthropic.com/v1/models/claude-opus-5-5");
        assert_eq!(headers, vec![("x-api-key", "sk-ant-own-key".to_string()), ("anthropic-version", "2026-10-21".to_string())]);
    }

    #[test]
    fn managed_sends_the_same_request_to_the_proxy_with_a_bearer_token() {
        for base in ["https://ai.example.com", "https://ai.example.com/", "  https://ai.example.com//  "] {
            let g = AnthropicGateway::managed(base, "licence-token-123");
            let (url, headers) = g.request_parts("/messages");
            assert_eq!(url, "https://ai.example.com/v1/messages", "{base}");
            assert_eq!(headers[0], ("Authorization", "Bearer licence-token-123".to_string()));
            // The licence token never travels as an Anthropic API key.
            assert!(!headers.iter().any(|(name, _)| *name == "x-api-key"));
            // Everything else is the same as in the direct mode.
            let (_, direct) = AnthropicGateway::byok("k").request_parts("/messages");
            assert_eq!(headers[1..], direct[1..]);
        }
        let (url, headers) = AnthropicGateway::managed("https://ai.example.com", "t").request_parts("/models/claude-sonnet-5-5");
        assert_eq!(url, "https://ai.example.com/v1/models/claude-sonnet-5-5");
        assert_eq!(headers.len(), 2);
    }

    #[test]
    fn http_statuses_map_to_message_keys() {
        let body = "{\"type\":\"error\",\"error\":{\"type\":\"x\",\"message\":\"model: not found\"}}";
        for (status, key) in [
            (401, keys::ERROR_AI_INVALID_CREDENTIAL),
            (402, keys::ERROR_AI_BILLING),
            (403, keys::ERROR_AI_FORBIDDEN),
            (404, keys::ERROR_AI_MODEL_UNAVAILABLE),
            (413, keys::ERROR_AI_REQUEST_TOO_LARGE),
            (429, keys::ERROR_AI_RATE_LIMITED),
            (503, keys::ERROR_AI_OVERLOADED),
            (418, keys::ERROR_AI_STATUS),
        ] {
            let e = error_for_status(status, body);
            assert_eq!((e.code, e.key()), (ErrorCode::Ai, key), "{status}");
        }
        assert_eq!(error_for_status(404, body).message.params["detail"], "model: not found");
        // A body that is not JSON is quoted, cut to a sane length.
        let long = "x".repeat(1000);
        assert_eq!(error_for_status(418, &long).message.params["detail"].as_str().unwrap().len(), 300);
        assert!(retryable(429) && retryable(529) && retryable(408) && !retryable(401) && !retryable(404));
    }
}
